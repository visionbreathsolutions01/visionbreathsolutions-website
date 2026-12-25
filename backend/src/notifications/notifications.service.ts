import { Injectable } from '@nestjs/common';
import { FirebaseService } from '../common/firebase/firebase.service';
import { NotificationType } from '../common/types/domain.enums';
import { serializeDoc, sha256Hex } from '../common/utils/firestore.util';

@Injectable()
export class NotificationsService {
  private realtimeEmitter?: (userId: number, payload: Record<string, unknown>) => void;

  constructor(private readonly firebase: FirebaseService) {}

  registerRealtimeEmitter(
    emitter: (userId: number, payload: Record<string, unknown>) => void,
  ) {
    this.realtimeEmitter = emitter;
  }

  async notifyUser(params: {
    userId: number;
    type: NotificationType;
    title: string;
    message: string;
    entityType?: string;
    entityId?: string | number;
    dedupeKey?: string;
  }) {
    const col = this.firebase.db.collection('notifications');
    if (params.dedupeKey) {
      const docId = `dedupe_${sha256Hex(params.dedupeKey).slice(0, 32)}`;
      const ref = col.doc(docId);
      const snap = await ref.get();
      if (snap.exists) return { id: snap.id, ...serializeDoc(snap.data()!) };

      const payload = {
        userId: params.userId,
        type: params.type,
        title: params.title,
        message: params.message,
        entityType: params.entityType ?? null,
        entityId: params.entityId !== undefined ? String(params.entityId) : null,
        dedupeKey: params.dedupeKey,
        isRead: false,
        readAt: null,
        createdAt: new Date(),
      };
      await ref.set(payload);
      const res = { id: docId, ...payload };
      this.realtimeEmitter?.(params.userId, res);
      return res;
    }

    const ref = col.doc();
    const payload = {
      userId: params.userId,
      type: params.type,
      title: params.title,
      message: params.message,
      entityType: params.entityType ?? null,
      entityId: params.entityId !== undefined ? String(params.entityId) : null,
      dedupeKey: null,
      isRead: false,
      readAt: null,
      createdAt: new Date(),
    };
    await ref.set(payload);
    const res = { id: ref.id, ...payload };
    this.realtimeEmitter?.(params.userId, res);
    return res;
  }

  async notifyUsersWithPermission(
    permissionCode: string,
    params: {
      type: NotificationType;
      title: string;
      message: string;
      entityType?: string;
      entityId?: string | number;
      dedupeKeyPrefix?: string;
    },
  ) {
    const [rolesSnap, usersSnap] = await Promise.all([
      this.firebase.db.collection('roles').limit(20).get(),
      this.firebase.db.collection('users').where('isActive', '==', true).limit(100).get(),
    ]);

    const allowedRoleIds = new Set<number>();
    for (const r of rolesSnap.docs) {
      const data = r.data();
      const perms = Array.isArray(data.permissionCodes) ? (data.permissionCodes as string[]) : [];
      if (data.code === 'SUPER_ADMIN' || perms.includes(permissionCode)) {
        allowedRoleIds.add(Number(data.id));
      }
    }

    const targetUserIds = usersSnap.docs
      .map((d) => d.data())
      .filter((u) => allowedRoleIds.has(Number(u.roleId)))
      .map((u) => Number(u.id));

    await Promise.all(
      targetUserIds.map((uid) =>
        this.notifyUser({
          userId: uid,
          type: params.type,
          title: params.title,
          message: params.message,
          entityType: params.entityType,
          entityId: params.entityId,
          dedupeKey: params.dedupeKeyPrefix ? `${params.dedupeKeyPrefix}:u${uid}` : undefined,
        }),
      ),
    );
  }

  async listForUser(userId: number, unreadOnly = false, limit = 40) {
    const snap = await this.firebase.db
      .collection('notifications')
      .where('userId', '==', userId)
      .limit(200)
      .get();

    const all = snap.docs
      .map((d) => ({ id: d.id, ...serializeDoc(d.data()) }))
      .sort((a: Record<string, any>, b: Record<string, any>) => {
        const at = a.createdAt instanceof Date ? a.createdAt.getTime() : 0;
        const bt = b.createdAt instanceof Date ? b.createdAt.getTime() : 0;
        return bt - at;
      });

    const unreadCount = all.filter((n: Record<string, any>) => !n.isRead).length;
    const items = (unreadOnly ? all.filter((n: Record<string, any>) => !n.isRead) : all).slice(
      0,
      Math.min(100, limit),
    );

    return { items, unreadCount };
  }

  async markRead(userId: number, id: string) {
    const ref = this.firebase.db.collection('notifications').doc(String(id));
    const snap = await ref.get();
    if (snap.exists && Number(snap.data()?.userId) === userId) {
      await ref.update({ isRead: true, readAt: new Date() });
    }
    return { success: true };
  }

  async markAllRead(userId: number) {
    const snap = await this.firebase.db
      .collection('notifications')
      .where('userId', '==', userId)
      .where('isRead', '==', false)
      .limit(200)
      .get();

    if (!snap.empty) {
      const batch = this.firebase.db.batch();
      const now = new Date();
      for (const doc of snap.docs) {
        batch.update(doc.ref, { isRead: true, readAt: now });
      }
      await batch.commit();
    }
    return { success: true };
  }
}
