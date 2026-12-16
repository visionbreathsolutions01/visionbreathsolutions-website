import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { serializeDoc, sha256Hex, toDateOrNull } from '../common/utils/firestore.util';
import { ChangePasswordDto, LoginDto } from './dto/auth.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogsService,
  ) {}

  private async recordLoginHistory(entry: {
    userId?: number | null;
    firebaseUid?: string | null;
    email: string;
    success: boolean;
    ipAddress?: string;
    userAgent?: string;
    failureReason?: string;
  }) {
    await this.firebase.db.collection('login_history').doc().set({
      userId: entry.userId ?? null,
      firebaseUid: entry.firebaseUid ?? null,
      email: entry.email,
      success: entry.success,
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent?.slice(0, 250) ?? null,
      failureReason: entry.failureReason ?? null,
      createdAt: new Date(),
    });
  }

  async login(dto: LoginDto, ipAddress?: string, userAgent?: string) {
    const email = dto.email.trim().toLowerCase();
    const maxFailed = Number(this.config.get('MAX_FAILED_LOGINS') || 5);
    const lockoutMinutes = Number(this.config.get('LOCKOUT_MINUTES') || 15);
    const db = this.firebase.db;

    const emailSnap = await db.collection('user_emails').doc(sha256Hex(email)).get();
    if (!emailSnap.exists) {
      await this.recordLoginHistory({
        email,
        success: false,
        ipAddress,
        userAgent,
        failureReason: 'Unknown email',
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    const userId = Number(emailSnap.data()!.userId);
    const userRef = db.collection('users').doc(String(userId));
    const userSnap = await userRef.get();
    if (!userSnap.exists) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const user = userSnap.data()!;
    if (!user.isActive) {
      await this.recordLoginHistory({
        userId,
        firebaseUid: user.firebaseUid ?? null,
        email,
        success: false,
        ipAddress,
        userAgent,
        failureReason: 'Account deactivated',
      });
      throw new ForbiddenException('Your account has been deactivated');
    }

    const lockedUntil = toDateOrNull(user.lockedUntil);
    if (lockedUntil && lockedUntil > new Date()) {
      await this.recordLoginHistory({
        userId,
        firebaseUid: user.firebaseUid ?? null,
        email,
        success: false,
        ipAddress,
        userAgent,
        failureReason: 'Account temporarily locked',
      });
      throw new ForbiddenException('Too many failed attempts. Try again later.');
    }

    let verified: { uid: string; idToken: string; email: string };
    try {
      verified = await this.firebase.verifyPassword(email, dto.password);
    } catch {
      const nextFailures = Number(user.failedLoginCount || 0) + 1;
      const shouldLock = nextFailures >= maxFailed;
      await userRef.update({
        failedLoginCount: shouldLock ? 0 : nextFailures,
        lockedUntil: shouldLock
          ? new Date(Date.now() + lockoutMinutes * 60 * 1000)
          : null,
        updatedAt: new Date(),
      });
      await this.recordLoginHistory({
        userId,
        firebaseUid: user.firebaseUid ?? null,
        email,
        success: false,
        ipAddress,
        userAgent,
        failureReason: shouldLock ? 'Locked due to failed attempts' : 'Invalid password',
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    const ttlHours = Math.min(24 * 14, Math.max(1, Number(this.config.get('SESSION_TTL_HOURS') || 12)));
    const expiresInMs = ttlHours * 60 * 60 * 1000;
    const expiresAt = new Date(Date.now() + expiresInMs);
    const sessionCookie = await this.firebase.auth.createSessionCookie(verified.idToken, {
      expiresIn: expiresInMs,
    });

    const roleSnap = await db.collection('roles').doc(String(user.roleId)).get();
    const role = roleSnap.exists ? roleSnap.data()! : { code: 'UNKNOWN', name: 'Unknown', permissionCodes: [] };

    await this.firebase.runTransaction(async (tx) => {
      tx.update(userRef, {
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        ...(user.firebaseUid ? {} : { firebaseUid: verified.uid }),
        updatedAt: new Date(),
      });
      if (!user.firebaseUid) {
        tx.set(db.collection('user_uids').doc(verified.uid), { userId, email, createdAt: new Date() });
      }
      await this.audit.log(
        {
          userId,
          userName: String(user.name),
          action: 'AUTH_LOGIN',
          entityType: 'user',
          entityId: userId,
          summary: `${user.name} logged into the portal`,
          ipAddress,
        },
        tx,
      );
    });

    await this.recordLoginHistory({
      userId,
      firebaseUid: verified.uid,
      email,
      success: true,
      ipAddress,
      userAgent,
    });

    return {
      rawToken: sessionCookie,
      expiresAt,
      user: {
        id: userId,
        firebaseUid: verified.uid,
        name: String(user.name),
        email: String(user.email),
        designation: String(user.designation),
        roleId: Number(user.roleId),
        roleCode: String(role.code),
        roleName: String(role.name),
        permissions: Array.isArray(role.permissionCodes) ? (role.permissionCodes as string[]) : [],
      },
    };
  }

  async logout(user: AuthUser, ipAddress?: string) {
    if (user.firebaseUid) {
      await this.firebase.auth.revokeRefreshTokens(user.firebaseUid);
    }
    await this.audit.log({
      userId: user.id,
      userName: user.name,
      action: 'AUTH_LOGOUT',
      entityType: 'user',
      entityId: user.id,
      summary: `${user.name} logged out (sessions revoked)`,
      ipAddress,
    });
    return { success: true };
  }

  async changePassword(user: AuthUser, dto: ChangePasswordDto, ipAddress?: string) {
    try {
      await this.firebase.verifyPassword(user.email, dto.currentPassword);
    } catch {
      throw new UnauthorizedException('Current password is incorrect');
    }

    await this.firebase.auth.updateUser(user.firebaseUid, { password: dto.newPassword });
    await this.firebase.auth.revokeRefreshTokens(user.firebaseUid);

    // Re-issue a fresh session cookie for the current caller so other sessions stay revoked
    const verified = await this.firebase.verifyPassword(user.email, dto.newPassword);
    const ttlHours = Math.min(24 * 14, Math.max(1, Number(this.config.get('SESSION_TTL_HOURS') || 12)));
    const expiresInMs = ttlHours * 60 * 60 * 1000;
    const sessionCookie = await this.firebase.auth.createSessionCookie(verified.idToken, {
      expiresIn: expiresInMs,
    });

    await this.firebase.db.collection('users').doc(String(user.id)).update({
      passwordChangedAt: new Date(),
      updatedAt: new Date(),
    });

    await this.audit.log({
      userId: user.id,
      userName: user.name,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'user',
      entityId: user.id,
      summary: `${user.name} updated their password`,
      ipAddress,
    });

    return {
      success: true,
      rawToken: sessionCookie,
      expiresAt: new Date(Date.now() + expiresInMs),
    };
  }

  async getLoginHistory(user: AuthUser) {
    const isAdmin = user.roleCode === 'SUPER_ADMIN' || user.permissions.includes('activity.read');
    const snap = await this.firebase.db
      .collection('login_history')
      .orderBy('createdAt', 'desc')
      .limit(isAdmin ? 50 : 200)
      .get();
    const rows = snap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) }));
    return isAdmin
      ? rows
      : rows.filter((r: Record<string, unknown>) => Number(r.userId) === user.id).slice(0, 50);
  }
}
