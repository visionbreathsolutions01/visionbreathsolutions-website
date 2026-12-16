import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { serializeDoc } from '../common/utils/firestore.util';
import { paiseToRupees } from '../common/utils/money.util';

@Injectable()
export class ServicesService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
  ) {}

  async findAll() {
    const db = this.firebase.db;
    const [svcSnap, projSnap, paySnap] = await Promise.all([
      db.collection('services').orderBy('sortOrder', 'asc').limit(100).get(),
      db.collection('projects').where('isArchived', '==', false).limit(500).get(),
      db.collection('payments').limit(500).get(),
    ]);

    const collectedByProject = new Map<number, number>();
    for (const p of paySnap.docs) {
      const pd = p.data();
      if (pd.status !== 'COMPLETED' && pd.status !== 'REVERSED') continue;
      const pid = Number(pd.projectId);
      if (!pid) continue;
      const delta = pd.entryType === 'REVERSAL' ? -Number(pd.amountPaise || 0) : Number(pd.amountPaise || 0);
      collectedByProject.set(pid, (collectedByProject.get(pid) ?? 0) + delta);
    }

    const projectsByService = new Map<number, Array<Record<string, unknown>>>();
    for (const pr of projSnap.docs) {
      const d = pr.data();
      const sid = Number(d.serviceId);
      const list = projectsByService.get(sid) || [];
      list.push(d);
      projectsByService.set(sid, list);
    }

    return svcSnap.docs.map((doc) => {
      const s = serializeDoc(doc.data());
      const sid = Number(s.id);
      const projs = projectsByService.get(sid) || [];
      const contractedPaise = projs
        .filter((p) => p.status !== 'CANCELLED')
        .reduce((a, p) => a + Number(p.projectValuePaise || 0), 0);
      const collectedPaise = projs.reduce(
        (acc, p) => acc + (collectedByProject.get(Number(p.id)) ?? 0),
        0,
      );

      return {
        id: sid,
        code: s.code,
        name: s.name,
        description: s.description ?? null,
        isActive: Boolean(s.isActive),
        sortOrder: Number(s.sortOrder || 0),
        projectCount: projs.length,
        activeProjects: projs.filter((p) =>
          ['CONFIRMED', 'IN_PROGRESS', 'CLIENT_REVIEW'].includes(String(p.status)),
        ).length,
        contractedValue: paiseToRupees(contractedPaise),
        collectedRevenue: paiseToRupees(collectedPaise),
      };
    });
  }

  async create(
    dto: { code: string; name: string; description?: string; sortOrder?: number },
    actor: AuthUser,
    ip?: string,
  ) {
    const db = this.firebase.db;
    const code = dto.code.trim().toUpperCase();
    const dup = await db.collection('services').where('code', '==', code).limit(1).get();
    if (!dup.empty) throw new ConflictException('Service code already exists');

    const created = await this.firebase.runTransaction(async (tx) => {
      const id = await this.firebase.nextSequence('services', tx);
      const now = new Date();
      const docData = {
        id,
        code,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        isActive: true,
        sortOrder: dto.sortOrder ?? 10,
        createdAt: now,
        updatedAt: now,
      };
      tx.set(db.collection('services').doc(String(id)), docData);
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'SERVICE_CREATED',
          entityType: 'service',
          entityId: id,
          summary: `Created service ${docData.name}`,
          afterData: docData,
          ipAddress: ip,
        },
        tx,
      );
      return docData;
    });

    return created;
  }

  async update(
    id: number,
    dto: { name?: string; description?: string; isActive?: boolean; sortOrder?: number },
    actor: AuthUser,
    ip?: string,
  ) {
    const ref = this.firebase.db.collection('services').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Service not found');

    const existing = serializeDoc(snap.data()!);
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.name !== undefined) updates.name = dto.name.trim();
    if (dto.description !== undefined) updates.description = dto.description?.trim() || null;
    if (dto.isActive !== undefined) updates.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) updates.sortOrder = dto.sortOrder;

    await ref.update(updates);
    const updated = { ...existing, ...updates };
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'SERVICE_UPDATED',
      entityType: 'service',
      entityId: id,
      summary: `Updated service ${updated.name}`,
      beforeData: existing,
      afterData: updated,
      ipAddress: ip,
    });
    return updated;
  }
}
