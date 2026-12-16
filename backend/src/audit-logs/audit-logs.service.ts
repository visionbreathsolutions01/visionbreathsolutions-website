import { Injectable } from '@nestjs/common';
import { Transaction } from 'firebase-admin/firestore';
import { FirebaseService } from '../common/firebase/firebase.service';
import { serializeDoc } from '../common/utils/firestore.util';

export interface LogActionParams {
  userId?: number | null;
  userName?: string | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  summary: string;
  beforeData?: unknown;
  afterData?: unknown;
  ipAddress?: string | null;
}

@Injectable()
export class AuditLogsService {
  constructor(private readonly firebase: FirebaseService) {}

  async log(params: LogActionParams, tx?: Transaction) {
    const ref = this.firebase.db.collection('activity_logs').doc();
    const payload = {
      userId: params.userId ?? null,
      userName: params.userName ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId:
        params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
      summary: params.summary.slice(0, 255),
      beforeData: params.beforeData ?? null,
      afterData: params.afterData ?? null,
      ipAddress: params.ipAddress ?? null,
      createdAt: new Date(),
    };

    if (tx) {
      tx.set(ref, payload);
      return { id: ref.id, ...payload };
    }
    await ref.set(payload);
    return { id: ref.id, ...payload };
  }

  async findAll(query: {
    entityType?: string;
    userId?: number;
    action?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));

    const fetchCap = Math.min(500, page * limit + 150);
    const snap = await this.firebase.db
      .collection('activity_logs')
      .orderBy('createdAt', 'desc')
      .limit(fetchCap)
      .get();

    const usersSnap = await this.firebase.db.collection('users').limit(50).get();
    const userMap = new Map<number, { id: number; name: string; email: string; designation: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), {
        id: Number(d.id),
        name: d.name,
        email: d.email,
        designation: d.designation,
      });
    }

    let items = snap.docs.map((doc) => {
      const d = serializeDoc(doc.data());
      const uid = d.userId ? Number(d.userId) : null;
      return {
        id: doc.id,
        ...d,
        user: uid ? userMap.get(uid) || (d.userName ? { id: uid, name: String(d.userName) } : null) : null,
      };
    });

    if (query.entityType) {
      items = items.filter((i: Record<string, unknown>) => i.entityType === query.entityType);
    }
    if (query.userId) {
      items = items.filter((i: Record<string, unknown>) => Number(i.userId) === Number(query.userId));
    }
    if (query.action) {
      const needle = query.action.toLowerCase();
      items = items.filter((i: Record<string, unknown>) =>
        String(i.action || '').toLowerCase().includes(needle),
      );
    }
    if (query.search) {
      const s = query.search.toLowerCase();
      items = items.filter(
        (i: Record<string, unknown>) =>
          String(i.summary || '').toLowerCase().includes(s) ||
          String(i.action || '').toLowerCase().includes(s) ||
          String(i.entityType || '').toLowerCase().includes(s),
      );
    }

    const total = items.length;
    const paged = items.slice((page - 1) * limit, page * limit);
    return { items: paged, total, page, limit };
  }
}
