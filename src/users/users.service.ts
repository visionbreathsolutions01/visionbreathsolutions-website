import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { ProvisioningStatus } from '../common/types/domain.enums';
import { serializeDoc, sha256Hex } from '../common/utils/firestore.util';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
  ) {}

  async findAll() {
    const [usersSnap, rolesSnap] = await Promise.all([
      this.firebase.db.collection('users').orderBy('id', 'asc').limit(100).get(),
      this.firebase.db.collection('roles').limit(20).get(),
    ]);
    const roleMap = new Map<number, { id: number; code: string; name: string }>();
    for (const r of rolesSnap.docs) {
      const d = r.data();
      roleMap.set(Number(d.id), { id: Number(d.id), code: String(d.code), name: String(d.name) });
    }

    return usersSnap.docs.map((doc) => {
      const d = serializeDoc(doc.data());
      return {
        id: Number(d.id),
        name: d.name,
        email: d.email,
        designation: d.designation,
        isActive: Boolean(d.isActive),
        provisioningStatus: d.provisioningStatus || ProvisioningStatus.ACTIVE,
        lastLoginAt: d.lastLoginAt ?? null,
        createdAt: d.createdAt ?? null,
        role: roleMap.get(Number(d.roleId)) || null,
      };
    });
  }

  /**
   * Recoverable 3-step user provisioning across Firestore and Firebase Auth:
   * 1. Reserve email + create Firestore user in PROVISIONING state (transactional).
   * 2. Provision user in Firebase Auth (compensate Firestore reservation on failure).
   * 3. Link firebaseUid + user_uids lookup + set ACTIVE (compensate Auth user or mark SYNC_FAILED on failure).
   */
  async create(
    dto: { name: string; email: string; designation: string; password: string; roleId: number },
    actor: AuthUser,
    ip?: string,
  ) {
    const email = dto.email.trim().toLowerCase();
    const emailKey = sha256Hex(email);
    const db = this.firebase.db;

    const roleSnap = await db.collection('roles').doc(String(dto.roleId)).get();
    if (!roleSnap.exists) {
      throw new BadRequestException('Selected role does not exist');
    }
    const role = roleSnap.data()!;

    // Step 1: Transactional reservation in Firestore
    const reservedUserId = await this.firebase.runTransaction(async (tx) => {
      const emailRef = db.collection('user_emails').doc(emailKey);
      const emailSnap = await tx.get(emailRef);
      if (emailSnap.exists) {
        throw new ConflictException('Email already exists');
      }

      const id = await this.firebase.nextSequence('users', tx);
      const now = new Date();
      const userRef = db.collection('users').doc(String(id));

      tx.set(userRef, {
        id,
        firebaseUid: null,
        name: dto.name.trim(),
        email,
        designation: dto.designation.trim(),
        roleId: Number(dto.roleId),
        roleCode: String(role.code),
        isActive: true,
        provisioningStatus: ProvisioningStatus.PROVISIONING,
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: null,
        passwordChangedAt: null,
        createdAt: now,
        updatedAt: now,
      });

      tx.set(emailRef, {
        userId: id,
        firebaseUid: null,
        email,
        provisioningStatus: ProvisioningStatus.PROVISIONING,
        createdAt: now,
      });

      return id;
    });

    // Step 2: Create account in Firebase Authentication
    let authUserUid: string;
    try {
      const createdAuth = await this.firebase.auth.createUser({
        email,
        password: dto.password,
        displayName: dto.name.trim(),
        disabled: false,
      });
      authUserUid = createdAuth.uid;
    } catch (err) {
      // Compensate Step 1 Firestore reservation
      await this.firebase
        .runTransaction(async (tx) => {
          tx.delete(db.collection('users').doc(String(reservedUserId)));
          tx.delete(db.collection('user_emails').doc(emailKey));
        })
        .catch((compErr) => {
          this.logger.error(`Compensation cleanup failed for user ${reservedUserId}`, compErr);
        });
      const code = (err as { code?: string })?.code;
      if (code === 'auth/email-already-exists') {
        throw new ConflictException('Email already exists in authentication provider');
      }
      throw new InternalServerErrorException('Failed to provision authentication account');
    }

    // Step 3: Link Firebase UID & mark ACTIVE
    try {
      await this.firebase.runTransaction(async (tx) => {
        const now = new Date();
        tx.update(db.collection('users').doc(String(reservedUserId)), {
          firebaseUid: authUserUid,
          provisioningStatus: ProvisioningStatus.ACTIVE,
          updatedAt: now,
        });
        tx.update(db.collection('user_emails').doc(emailKey), {
          firebaseUid: authUserUid,
          provisioningStatus: ProvisioningStatus.ACTIVE,
        });
        tx.set(db.collection('user_uids').doc(authUserUid), {
          userId: reservedUserId,
          email,
          createdAt: now,
        });
        await this.audit.log(
          {
            userId: actor.id,
            userName: actor.name,
            action: 'USER_CREATED',
            entityType: 'user',
            entityId: reservedUserId,
            summary: `Created portal account for ${dto.name.trim()} (${email})`,
            afterData: { id: reservedUserId, email, roleId: dto.roleId, firebaseUid: authUserUid },
            ipAddress: ip,
          },
          tx,
        );
      });
    } catch (err) {
      // Try deleting orphaned Auth user; if that fails, preserve SYNC_FAILED state for recovery
      try {
        await this.firebase.auth.deleteUser(authUserUid);
        await db.collection('users').doc(String(reservedUserId)).delete();
        await db.collection('user_emails').doc(emailKey).delete();
      } catch (rollbackErr) {
        this.logger.error(`Manual reconciliation needed for user ${reservedUserId}`, rollbackErr);
        await db
          .collection('users')
          .doc(String(reservedUserId))
          .update({
            firebaseUid: authUserUid,
            provisioningStatus: ProvisioningStatus.SYNC_FAILED,
            updatedAt: new Date(),
          })
          .catch(() => undefined);
      }
      throw err;
    }

    return {
      id: reservedUserId,
      name: dto.name.trim(),
      email,
      designation: dto.designation.trim(),
      isActive: true,
      provisioningStatus: ProvisioningStatus.ACTIVE,
      role: { id: Number(role.id), code: String(role.code), name: String(role.name) },
    };
  }

  /**
   * Recovers a user stuck in PROVISIONING or SYNC_FAILED state.
   */
  async reconcileProvisioning(id: number, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;
    const userRef = db.collection('users').doc(String(id));
    const snap = await userRef.get();
    if (!snap.exists) throw new NotFoundException('User not found');

    const user = snap.data()!;
    const email = String(user.email);
    const authUser = await this.firebase.auth.getUserByEmail(email);

    await this.firebase.runTransaction(async (tx) => {
      tx.update(userRef, {
        firebaseUid: authUser.uid,
        provisioningStatus: ProvisioningStatus.ACTIVE,
        updatedAt: new Date(),
      });
      tx.set(
        db.collection('user_emails').doc(sha256Hex(email)),
        { userId: id, firebaseUid: authUser.uid, email, provisioningStatus: ProvisioningStatus.ACTIVE },
        { merge: true },
      );
      tx.set(
        db.collection('user_uids').doc(authUser.uid),
        { userId: id, email, updatedAt: new Date() },
        { merge: true },
      );
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'USER_PROVISIONING_RECONCILED',
          entityType: 'user',
          entityId: id,
          summary: `Reconciled Firebase Auth linkage for ${email}`,
          ipAddress: ip,
        },
        tx,
      );
    });

    return { id, email, firebaseUid: authUser.uid, provisioningStatus: ProvisioningStatus.ACTIVE };
  }

  async update(
    id: number,
    dto: {
      name?: string;
      email?: string;
      designation?: string;
      roleId?: number;
      isActive?: boolean;
      resetPassword?: string;
    },
    actor: AuthUser,
    ip?: string,
  ) {
    const db = this.firebase.db;
    const userRef = db.collection('users').doc(String(id));
    const existingSnap = await userRef.get();
    if (!existingSnap.exists) throw new NotFoundException('User not found');

    const existing = existingSnap.data()!;
    if (id === actor.id && dto.isActive === false) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    const oldEmail = String(existing.email);
    const newEmail = dto.email !== undefined ? dto.email.trim().toLowerCase() : oldEmail;

    if (newEmail !== oldEmail) {
      const dup = await db.collection('user_emails').doc(sha256Hex(newEmail)).get();
      if (dup.exists) throw new ConflictException('Email already in use');
    }

    let roleMeta: { id: number; code: string; name: string } | null = null;
    if (dto.roleId !== undefined) {
      const roleSnap = await db.collection('roles').doc(String(dto.roleId)).get();
      if (!roleSnap.exists) throw new BadRequestException('Role not found');
      const rd = roleSnap.data()!;
      roleMeta = { id: Number(rd.id), code: String(rd.code), name: String(rd.name) };
    }

    // Update Firebase Auth first if uid is linked
    const firebaseUid = existing.firebaseUid ? String(existing.firebaseUid) : null;
    if (firebaseUid) {
      const authUpdate: {
        email?: string;
        displayName?: string;
        disabled?: boolean;
        password?: string;
      } = {};
      if (newEmail !== oldEmail) authUpdate.email = newEmail;
      if (dto.name !== undefined) authUpdate.displayName = dto.name.trim();
      if (dto.isActive !== undefined) authUpdate.disabled = !dto.isActive;
      if (dto.resetPassword) authUpdate.password = dto.resetPassword;

      if (Object.keys(authUpdate).length > 0) {
        await this.firebase.auth.updateUser(firebaseUid, authUpdate);
      }
      if (dto.isActive === false || dto.resetPassword || newEmail !== oldEmail) {
        await this.firebase.auth.revokeRefreshTokens(firebaseUid);
      }
    }

    const updated = await this.firebase.runTransaction(async (tx) => {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (dto.name !== undefined) updates.name = dto.name.trim();
      if (newEmail !== oldEmail) updates.email = newEmail;
      if (dto.designation !== undefined) updates.designation = dto.designation.trim();
      if (roleMeta) {
        updates.roleId = roleMeta.id;
        updates.roleCode = roleMeta.code;
      }
      if (dto.isActive !== undefined) updates.isActive = dto.isActive;
      if (dto.resetPassword) updates.passwordChangedAt = new Date();

      tx.update(userRef, updates);

      if (newEmail !== oldEmail) {
        tx.delete(db.collection('user_emails').doc(sha256Hex(oldEmail)));
        tx.set(db.collection('user_emails').doc(sha256Hex(newEmail)), {
          userId: id,
          firebaseUid,
          email: newEmail,
          provisioningStatus: existing.provisioningStatus || ProvisioningStatus.ACTIVE,
        });
        if (firebaseUid) {
          tx.update(db.collection('user_uids').doc(firebaseUid), { email: newEmail });
        }
      }

      const nextView = { ...existing, ...updates };
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'USER_UPDATED',
          entityType: 'user',
          entityId: id,
          summary: `Updated account ${nextView.name} (${nextView.email})`,
          beforeData: {
            name: existing.name,
            email: existing.email,
            designation: existing.designation,
            roleId: existing.roleId,
            isActive: existing.isActive,
          },
          afterData: {
            name: nextView.name,
            email: nextView.email,
            designation: nextView.designation,
            roleId: nextView.roleId,
            isActive: nextView.isActive,
          },
          ipAddress: ip,
        },
        tx,
      );

      return nextView;
    });

    if (!roleMeta) {
      const rSnap = await db.collection('roles').doc(String(updated.roleId)).get();
      if (rSnap.exists) {
        const rd = rSnap.data()!;
        roleMeta = { id: Number(rd.id), code: String(rd.code), name: String(rd.name) };
      }
    }

    return {
      id,
      name: updated.name,
      email: updated.email,
      designation: updated.designation,
      isActive: Boolean(updated.isActive),
      role: roleMeta,
    };
  }
}
