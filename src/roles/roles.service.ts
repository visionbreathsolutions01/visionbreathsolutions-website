import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { serializeDoc } from '../common/utils/firestore.util';

@Injectable()
export class RolesService {
  private readonly rolePermCache = new Map<number, { perms: string[]; expiresAt: number }>();

  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
  ) {}

  invalidateRoleCache(roleId?: number) {
    if (roleId !== undefined) this.rolePermCache.delete(roleId);
    else this.rolePermCache.clear();
  }

  async getPermissionsForRole(roleId: number): Promise<string[]> {
    const cached = this.rolePermCache.get(roleId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.perms;
    }
    const snap = await this.firebase.db.collection('roles').doc(String(roleId)).get();
    if (!snap.exists) return [];
    const perms = Array.isArray(snap.data()?.permissionCodes)
      ? (snap.data()!.permissionCodes as string[])
      : [];
    this.rolePermCache.set(roleId, { perms, expiresAt: Date.now() + 30_000 });
    return perms;
  }

  async findAll() {
    const [rolesSnap, usersSnap] = await Promise.all([
      this.firebase.db.collection('roles').orderBy('id', 'asc').limit(20).get(),
      this.firebase.db.collection('users').limit(100).get(),
    ]);

    const userCounts = new Map<number, number>();
    for (const u of usersSnap.docs) {
      const rid = Number(u.data().roleId);
      userCounts.set(rid, (userCounts.get(rid) ?? 0) + 1);
    }

    return rolesSnap.docs.map((doc) => {
      const d = serializeDoc(doc.data());
      const perms = Array.isArray(d.permissionCodes) ? (d.permissionCodes as string[]) : [];
      return {
        id: Number(d.id),
        code: d.code,
        name: d.name,
        description: d.description ?? null,
        isSystem: Boolean(d.isSystem),
        rolePermissions: perms.map((code) => ({ permission: { code } })),
        _count: { users: userCounts.get(Number(d.id)) ?? 0 },
      };
    });
  }

  async updatePermissions(
    roleId: number,
    permissionCodes: string[],
    actor: AuthUser,
    ip?: string,
  ) {
    const roleRef = this.firebase.db.collection('roles').doc(String(roleId));
    const roleSnap = await roleRef.get();
    if (!roleSnap.exists) throw new NotFoundException('Role not found');

    const role = roleSnap.data()!;
    if (role.code === 'SUPER_ADMIN') {
      throw new BadRequestException('Super Admin permissions cannot be restricted');
    }

    const permsSnap = await this.firebase.db.collection('permissions').limit(100).get();
    const validCodes = new Set(permsSnap.docs.map((d) => String(d.data().code)));
    const filtered = Array.from(new Set(permissionCodes.filter((c) => validCodes.has(c))));

    const beforePerms = Array.isArray(role.permissionCodes) ? role.permissionCodes : [];

    await this.firebase.runTransaction(async (tx) => {
      tx.update(roleRef, { permissionCodes: filtered, updatedAt: new Date() });
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'ROLE_PERMISSIONS_UPDATED',
          entityType: 'role',
          entityId: roleId,
          summary: `Updated permissions for role ${role.name}`,
          beforeData: beforePerms,
          afterData: filtered,
          ipAddress: ip,
        },
        tx,
      );
    });

    this.invalidateRoleCache(roleId);

    const updated = (await roleRef.get()).data()!;
    return {
      id: Number(updated.id),
      code: updated.code,
      name: updated.name,
      description: updated.description ?? null,
      rolePermissions: filtered.map((code) => ({ permission: { code } })),
    };
  }
}
