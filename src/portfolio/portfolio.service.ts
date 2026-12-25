import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { serializeDoc } from '../common/utils/firestore.util';

@Injectable()
export class PortfolioService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
  ) {}

  async findAllAdmin() {
    const db = this.firebase.db;
    const [portSnap, clientsSnap, projSnap] = await Promise.all([
      db.collection('portfolio').orderBy('displayOrder', 'asc').limit(100).get(),
      db.collection('clients').limit(300).get(),
      db.collection('projects').limit(500).get(),
    ]);

    const clientMap = new Map<number, { id: number; clientCode: string; name: string }>();
    for (const c of clientsSnap.docs) {
      const d = c.data();
      clientMap.set(Number(d.id), { id: Number(d.id), clientCode: String(d.clientCode), name: String(d.name) });
    }
    const projMap = new Map<number, { id: number; projectCode: string; title: string }>();
    for (const p of projSnap.docs) {
      const d = p.data();
      projMap.set(Number(d.id), { id: Number(d.id), projectCode: String(d.projectCode), title: String(d.title) });
    }

    return portSnap.docs.map((doc) => {
      const d = serializeDoc(doc.data());
      return {
        ...d,
        id: Number(d.id),
        stackJson: Array.isArray(d.stack) ? d.stack : [],
        scopeJson: Array.isArray(d.scope) ? d.scope : [],
        client: d.clientId ? clientMap.get(Number(d.clientId)) || null : null,
        project: d.projectId ? projMap.get(Number(d.projectId)) || null : null,
      };
    });
  }

  /**
   * Public API — strictly returns ONLY entries explicitly approved via
   * `showOnPublicWebsite === true`, stripping all private/client/financial fields.
   */
  async findPublicApproved() {
    const snap = await this.firebase.db
      .collection('portfolio')
      .where('showOnPublicWebsite', '==', true)
      .limit(50)
      .get();

    return snap.docs
      .map((doc) => doc.data())
      .sort((a, b) => Number(a.displayOrder ?? 0) - Number(b.displayOrder ?? 0))
      .map((r) => ({
        slug: r.slug,
        client: r.clientName,
        clientLogoUrl: r.clientLogoUrl ?? null,
        industry: r.industry ?? null,
        title: r.projectTitle,
        serviceProvided: r.serviceProvided,
        summary: r.description,
        scope: Array.isArray(r.scope) ? r.scope : [r.serviceProvided],
        stack: Array.isArray(r.stack) ? r.stack : [],
        month: r.completionMonth ?? null,
        year: String(r.completionYear),
        url: r.projectUrl ?? null,
        displayImageUrl: r.displayImageUrl ?? null,
      }));
  }

  async create(
    dto: {
      slug: string;
      clientId?: number;
      projectId?: number;
      clientName: string;
      clientLogoUrl?: string;
      industry?: string;
      projectTitle: string;
      serviceProvided: string;
      stack?: string[];
      scope?: string[];
      description: string;
      completionMonth?: number;
      completionYear: number;
      projectUrl?: string;
      displayImageUrl?: string;
      showOnPublicWebsite?: boolean;
      displayOrder?: number;
    },
    actor: AuthUser,
    ip?: string,
  ) {
    const db = this.firebase.db;
    const slug = dto.slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const dup = await db.collection('portfolio').where('slug', '==', slug).limit(1).get();
    if (!dup.empty) throw new ConflictException('Portfolio slug already exists');

    return this.firebase.runTransaction(async (tx) => {
      const id = await this.firebase.nextSequence('portfolio', tx);
      const now = new Date();
      const record = {
        id,
        slug,
        clientId: dto.clientId ?? null,
        projectId: dto.projectId ?? null,
        clientName: dto.clientName.trim(),
        clientLogoUrl: dto.clientLogoUrl?.trim() || null,
        industry: dto.industry?.trim() || null,
        projectTitle: dto.projectTitle.trim(),
        serviceProvided: dto.serviceProvided.trim(),
        stack: dto.stack ?? [],
        scope: dto.scope ?? [dto.serviceProvided.trim()],
        description: dto.description.trim(),
        completionMonth: dto.completionMonth ?? null,
        completionYear: dto.completionYear,
        projectUrl: dto.projectUrl?.trim() || null,
        displayImageUrl: dto.displayImageUrl?.trim() || null,
        showOnPublicWebsite: Boolean(dto.showOnPublicWebsite),
        displayOrder: dto.displayOrder ?? 0,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(db.collection('portfolio').doc(String(id)), record);
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'PORTFOLIO_CREATED',
          entityType: 'portfolio',
          entityId: id,
          summary: `Created portfolio item "${record.projectTitle}" (public: ${record.showOnPublicWebsite})`,
          afterData: record,
          ipAddress: ip,
        },
        tx,
      );
      return { ...record, stackJson: record.stack, scopeJson: record.scope };
    });
  }

  async update(
    id: number,
    dto: Partial<{
      clientName: string;
      clientLogoUrl: string;
      industry: string;
      projectTitle: string;
      serviceProvided: string;
      stack: string[];
      scope: string[];
      description: string;
      completionMonth: number | null;
      completionYear: number;
      projectUrl: string;
      displayImageUrl: string;
      showOnPublicWebsite: boolean;
      displayOrder: number;
    }>,
    actor: AuthUser,
    ip?: string,
  ) {
    const ref = this.firebase.db.collection('portfolio').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Portfolio entry not found');

    const existing = serializeDoc(snap.data()!);
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.clientName !== undefined) updates.clientName = dto.clientName.trim();
    if (dto.clientLogoUrl !== undefined) updates.clientLogoUrl = dto.clientLogoUrl?.trim() || null;
    if (dto.industry !== undefined) updates.industry = dto.industry?.trim() || null;
    if (dto.projectTitle !== undefined) updates.projectTitle = dto.projectTitle.trim();
    if (dto.serviceProvided !== undefined) updates.serviceProvided = dto.serviceProvided.trim();
    if (dto.stack !== undefined) updates.stack = dto.stack;
    if (dto.scope !== undefined) updates.scope = dto.scope;
    if (dto.description !== undefined) updates.description = dto.description.trim();
    if (dto.completionMonth !== undefined) updates.completionMonth = dto.completionMonth;
    if (dto.completionYear !== undefined) updates.completionYear = dto.completionYear;
    if (dto.projectUrl !== undefined) updates.projectUrl = dto.projectUrl?.trim() || null;
    if (dto.displayImageUrl !== undefined) updates.displayImageUrl = dto.displayImageUrl?.trim() || null;
    if (dto.showOnPublicWebsite !== undefined) updates.showOnPublicWebsite = dto.showOnPublicWebsite;
    if (dto.displayOrder !== undefined) updates.displayOrder = dto.displayOrder;

    await ref.update(updates);
    const updated = { ...existing, ...updates };
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'PORTFOLIO_UPDATED',
      entityType: 'portfolio',
      entityId: id,
      summary: `Updated portfolio "${updated.projectTitle}" (public: ${updated.showOnPublicWebsite})`,
      beforeData: existing,
      afterData: updated,
      ipAddress: ip,
    });
    return {
      ...updated,
      stackJson: Array.isArray(updated.stack) ? updated.stack : [],
      scopeJson: Array.isArray(updated.scope) ? updated.scope : [],
    };
  }
}
