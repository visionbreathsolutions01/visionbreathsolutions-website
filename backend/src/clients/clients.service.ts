import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { ClientStatus, NotificationType } from '../common/types/domain.enums';
import { serializeDoc, toDate } from '../common/utils/firestore.util';
import { formatCode, paiseToRupees, rupeesToPaise, toMoney } from '../common/utils/money.util';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateClientDto, UpdateClientDto } from './dto/client.dto';

@Injectable()
export class ClientsService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {}

  private hasPerm(actor: AuthUser | undefined, code: string): boolean {
    if (!actor) return true;
    return actor.roleCode === 'SUPER_ADMIN' || actor.permissions.includes(code);
  }

  private canSeeFinancials(actor: AuthUser | undefined): boolean {
    return this.hasPerm(actor, 'dashboard.financials') || this.hasPerm(actor, 'payments.read');
  }

  private computeClientFinancials(
    projects: Array<{ projectValuePaise?: number; status?: string }>,
    invoices: Array<{ totalAmountPaise?: number; status?: string }>,
    payments: Array<{ amountPaise?: number; entryType?: string; status?: string }>,
    clientDoc?: {
      manualProjectValuePaise?: number;
      manualCollectedPaise?: number;
      manualOutstandingPaise?: number;
    },
  ) {
    const projValuePaise = projects
      .filter((p) => p.status !== 'CANCELLED')
      .reduce((acc, p) => acc + Number(p.projectValuePaise || 0), 0);

    const totalInvoicedPaise = invoices
      .filter((i) => i.status !== 'CANCELLED' && i.status !== 'DRAFT')
      .reduce((acc, i) => acc + Number(i.totalAmountPaise || 0), 0);

    const payCollectedPaise = payments
      .filter((p) => p.status === 'COMPLETED' || p.status === 'REVERSED')
      .reduce((acc, p) => {
        const amt = Number(p.amountPaise || 0);
        return p.entryType === 'REVERSAL' ? acc - amt : acc + amt;
      }, 0);

    const totalProjectValuePaise =
      clientDoc?.manualProjectValuePaise !== undefined && projValuePaise === 0
        ? Number(clientDoc.manualProjectValuePaise)
        : projValuePaise;
    const totalCollectedPaise =
      clientDoc?.manualCollectedPaise !== undefined && payCollectedPaise === 0
        ? Number(clientDoc.manualCollectedPaise)
        : payCollectedPaise;
    const outstandingPaise =
      clientDoc?.manualOutstandingPaise !== undefined && payCollectedPaise === 0
        ? Number(clientDoc.manualOutstandingPaise)
        : Math.max(0, totalProjectValuePaise - totalCollectedPaise);

    return {
      totalProjectValue: paiseToRupees(totalProjectValuePaise),
      totalInvoiced: paiseToRupees(totalInvoicedPaise),
      totalCollected: paiseToRupees(totalCollectedPaise),
      outstandingBalance: paiseToRupees(outstandingPaise),
    };
  }

  async findAll(query: {
    search?: string;
    status?: string;
    serviceId?: number;
    year?: number;
    includeArchived?: boolean;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
  }, actor?: AuthUser) {
    const db = this.firebase.db;

    const [clientsSnap, projectsSnap, invoicesSnap, paymentsSnap, amcsSnap, servicesSnap] =
      await Promise.all([
        db.collection('clients').orderBy('onboardingDate', 'desc').limit(300).get(),
        db.collection('projects').limit(500).get(),
        db.collection('invoices').limit(500).get(),
        db.collection('payments').limit(500).get(),
        db.collection('amc_contracts').limit(300).get(),
        db.collection('services').limit(50).get(),
      ]);

    const serviceNameById = new Map<number, string>();
    for (const s of servicesSnap.docs) {
      const sd = s.data();
      serviceNameById.set(Number(sd.id), String(sd.name));
    }

    const projectsByClient = new Map<number, Array<Record<string, unknown>>>();
    for (const p of projectsSnap.docs) {
      const pd = serializeDoc(p.data());
      const cid = Number(pd.clientId);
      const list = projectsByClient.get(cid) || [];
      list.push({ ...pd, serviceName: serviceNameById.get(Number(pd.serviceId)) || '' });
      projectsByClient.set(cid, list);
    }

    const invoicesByClient = new Map<number, Array<Record<string, unknown>>>();
    for (const inv of invoicesSnap.docs) {
      const d = inv.data();
      const cid = Number(d.clientId);
      const list = invoicesByClient.get(cid) || [];
      list.push(d);
      invoicesByClient.set(cid, list);
    }

    const paymentsByClient = new Map<number, Array<Record<string, unknown>>>();
    for (const pay of paymentsSnap.docs) {
      const d = pay.data();
      const cid = Number(d.clientId);
      const list = paymentsByClient.get(cid) || [];
      list.push(d);
      paymentsByClient.set(cid, list);
    }

    const amcsByClient = new Map<number, Array<Record<string, unknown>>>();
    for (const a of amcsSnap.docs) {
      const d = a.data();
      const cid = Number(d.clientId);
      const list = amcsByClient.get(cid) || [];
      list.push(d);
      amcsByClient.set(cid, list);
    }

    let rows: Array<Record<string, any>> = clientsSnap.docs
      .map((doc): Record<string, any> => serializeDoc(doc.data()))
      .filter((c) => (query.includeArchived ? true : !c.isArchived))
      .filter((c) => (!query.status || query.status === 'ALL' ? true : c.status === query.status))
      .map((c): Record<string, any> => {
        const cid = Number(c.id);
        const projs = (projectsByClient.get(cid) || []).filter((p) => !p.isArchived);
        const invs = invoicesByClient.get(cid) || [];
        const pays = paymentsByClient.get(cid) || [];
        const amcs = amcsByClient.get(cid) || [];

        const canFin = this.canSeeFinancials(actor);
        return {
          ...c,
          id: cid,
          servicesPurchased: Array.from(
            new Set(projs.map((p) => String(p.serviceName || '')).filter(Boolean)),
          ),
          activeAmcCount: amcs.filter(
            (a) => a.status === 'ACTIVE' || a.status === 'EXPIRING_SOON',
          ).length,
          projectCount: projs.length,
          _projectServiceIds: projs.map((p) => Number(p.serviceId)),
          ...(canFin ? this.computeClientFinancials(projs, invs, pays, c) : {}),
        };
      });

    if (query.year) {
      const targetYear = Number(query.year);
      rows = rows.filter((c) => toDate(c.onboardingDate).getUTCFullYear() === targetYear);
    }
    if (query.serviceId) {
      const sid = Number(query.serviceId);
      rows = rows.filter((c) => c._projectServiceIds.includes(sid));
    }
    if (query.search) {
      const s = query.search.toLowerCase();
      rows = rows.filter(
        (c: Record<string, unknown>) =>
          String(c.clientCode || '').toLowerCase().includes(s) ||
          String(c.name || '').toLowerCase().includes(s) ||
          String(c.contactPerson || '').toLowerCase().includes(s) ||
          String(c.email || '').toLowerCase().includes(s) ||
          String(c.phone || '').toLowerCase().includes(s),
      );
    }

    if (query.sortBy === 'name') {
      const dir = query.sortDir === 'desc' ? -1 : 1;
      rows.sort((a: Record<string, unknown>, b: Record<string, unknown>) =>
        String(a.name || '').localeCompare(String(b.name || '')) * dir,
      );
    } else {
      const dir = query.sortDir === 'asc' ? 1 : -1;
      rows.sort(
        (a: Record<string, unknown>, b: Record<string, unknown>) =>
          (toDate(a.onboardingDate).getTime() - toDate(b.onboardingDate).getTime()) * dir,
      );
    }

    return rows.map(({ _projectServiceIds, ...rest }) => rest);
  }

  async findOne(id: number, actor?: AuthUser) {
    const db = this.firebase.db;
    const snap = await db.collection('clients').doc(String(id)).get();
    if (!snap.exists) throw new NotFoundException('Client not found');

    const client = serializeDoc(snap.data()!);

    const [
      projectsSnap,
      paymentsSnap,
      invoicesSnap,
      amcSnap,
      docsSnap,
      servicesSnap,
      usersSnap,
      activitySnap,
    ] = await Promise.all([
      db.collection('projects').where('clientId', '==', id).limit(200).get(),
      db.collection('payments').where('clientId', '==', id).limit(200).get(),
      db.collection('invoices').where('clientId', '==', id).limit(200).get(),
      db.collection('amc_contracts').where('clientId', '==', id).limit(100).get(),
      db.collection('documents').where('clientId', '==', id).limit(200).get(),
      db.collection('services').limit(50).get(),
      db.collection('users').limit(50).get(),
      db.collection('activity_logs').where('entityId', '==', String(id)).limit(100).get(),
    ]);

    const serviceMap = new Map<number, Record<string, unknown>>();
    for (const s of servicesSnap.docs) {
      const d = serializeDoc(s.data());
      serviceMap.set(Number(d.id), d);
    }
    const userMap = new Map<number, { id: number; name: string; designation: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), {
        id: Number(d.id),
        name: String(d.name),
        designation: String(d.designation),
      });
    }

    const projMap = new Map<number, { id: number; projectCode: string; title: string }>();
    const projects: Array<Record<string, any>> = projectsSnap.docs.map((p): Record<string, any> => {
      const pd = serializeDoc(p.data());
      const pid = Number(pd.id);
      projMap.set(pid, { id: pid, projectCode: String(pd.projectCode), title: String(pd.title) });
      return {
        ...pd,
        id: pid,
        projectValue: paiseToRupees(pd.projectValuePaise),
        service: serviceMap.get(Number(pd.serviceId)) || null,
        assignedPartner: pd.assignedPartnerId ? userMap.get(Number(pd.assignedPartnerId)) || null : null,
      };
    });

    const invMap = new Map<number, { id: number; invoiceNumber: string }>();
    const invoices: Array<Record<string, any>> = invoicesSnap.docs.map((inv): Record<string, any> => {
      const d = serializeDoc(inv.data());
      const iid = Number(d.id);
      invMap.set(iid, { id: iid, invoiceNumber: String(d.invoiceNumber) });
      return {
        ...d,
        id: iid,
        subtotal: paiseToRupees(d.subtotalPaise),
        taxAmount: paiseToRupees(d.taxAmountPaise),
        totalAmount: paiseToRupees(d.totalAmountPaise),
        amountPaid: paiseToRupees(d.amountPaidPaise),
        balanceDue: paiseToRupees(d.balanceDuePaise),
        project: d.projectId ? projMap.get(Number(d.projectId)) || null : null,
      };
    });

    const payments: Array<Record<string, any>> = paymentsSnap.docs.map((pay): Record<string, any> => {
      const d = serializeDoc(pay.data());
      return {
        ...d,
        id: Number(d.id),
        amount: paiseToRupees(d.amountPaise),
        project: d.projectId ? projMap.get(Number(d.projectId)) || null : null,
        invoice: d.invoiceId ? invMap.get(Number(d.invoiceId)) || null : null,
        recordedBy: userMap.get(Number(d.recordedById)) || null,
      };
    });

    const amcContracts = amcSnap.docs.map((a) => {
      const d = serializeDoc(a.data());
      return {
        ...d,
        id: Number(d.id),
        amount: paiseToRupees(d.amountPaise),
        project: d.projectId ? projMap.get(Number(d.projectId)) || null : null,
      };
    });

    const documents = docsSnap.docs.map((doc) => {
      const d = serializeDoc(doc.data());
      return {
        ...d,
        id: Number(d.id),
        project: d.projectId ? projMap.get(Number(d.projectId)) || null : null,
        uploadedBy: userMap.get(Number(d.uploadedById)) || null,
      };
    });

    const activityHistory = activitySnap.docs
      .map((doc) => {
        const d = serializeDoc(doc.data());
        return {
          id: doc.id,
          ...d,
          user: d.userId ? userMap.get(Number(d.userId)) || null : null,
        };
      })
      .filter((a: Record<string, unknown>) => a.entityType === 'client')
      .sort((a: Record<string, unknown>, b: Record<string, unknown>) =>
        toDate(b.createdAt).getTime() - toDate(a.createdAt).getTime(),
      )
      .slice(0, 60);

    const canFin = this.canSeeFinancials(actor);
    const canPayments = this.hasPerm(actor, 'payments.read');
    const canInvoices = this.hasPerm(actor, 'invoices.read');
    const canAmc = this.hasPerm(actor, 'amc.read');
    const canActivity = this.hasPerm(actor, 'activity.read');

    return {
      ...client,
      id,
      projects,
      payments: canPayments ? payments : [],
      invoices: canInvoices ? invoices : [],
      amcContracts: canAmc ? amcContracts : [],
      documents: [],
      servicesPurchased: Array.from(
        new Set(projects.map((p) => String((p.service as { name?: string })?.name || '')).filter(Boolean)),
      ),
      financials: canFin ? this.computeClientFinancials(projects, invoices, payments, client) : null,
      activityHistory: canActivity ? activityHistory : [],
    };
  }

  async create(dto: CreateClientDto, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;
    const onboarding = new Date(dto.onboardingDate);

    const client = await this.firebase.runTransaction(async (tx) => {
      const id = await this.firebase.nextSequence('clients', tx);
      const clientCode = formatCode('VBS-CL', id);
      const now = new Date();
      const record = {
        id,
        clientCode,
        name: dto.name.trim(),
        nameLower: dto.name.trim().toLowerCase(),
        contactPerson: dto.contactPerson.trim(),
        email: dto.email?.trim() || null,
        phone: dto.phone.trim(),
        alternatePhone: dto.alternatePhone?.trim() || null,
        address: dto.address?.trim() || null,
        industry: dto.industry?.trim() || null,
        onboardingDate: onboarding,
        onboardingYear: onboarding.getUTCFullYear(),
        status: dto.status ?? ClientStatus.ACTIVE,
        enquirySource: dto.enquirySource?.trim() || null,
        servicesSummary: dto.servicesSummary?.trim() || null,
        internalNotes: dto.internalNotes?.trim() || null,
        isArchived: false,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(db.collection('clients').doc(String(id)), record);
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'CLIENT_CREATED',
          entityType: 'client',
          entityId: id,
          summary: `Added client ${clientCode} — ${record.name}`,
          afterData: record,
          ipAddress: ip,
        },
        tx,
      );
      return record;
    });

    await this.notifications.notifyUsersWithPermission('clients.read', {
      type: NotificationType.NEW_CLIENT,
      title: `New client added: ${client.name}`,
      message: `${client.clientCode} (${client.contactPerson}) onboarded by ${actor.name}.`,
      entityType: 'client',
      entityId: client.id,
      dedupeKeyPrefix: `new-client:${client.id}`,
    });

    return client;
  }

  async update(id: number, dto: UpdateClientDto, actor: AuthUser, ip?: string) {
    const ref = this.firebase.db.collection('clients').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Client not found');

    const existing = serializeDoc(snap.data()!);
    return this.firebase.runTransaction(async (tx) => {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (dto.name !== undefined) {
        updates.name = dto.name.trim();
        updates.nameLower = dto.name.trim().toLowerCase();
      }
      if (dto.contactPerson !== undefined) updates.contactPerson = dto.contactPerson.trim();
      if (dto.email !== undefined) updates.email = dto.email?.trim() || null;
      if (dto.phone !== undefined) updates.phone = dto.phone.trim();
      if (dto.alternatePhone !== undefined) updates.alternatePhone = dto.alternatePhone?.trim() || null;
      if (dto.address !== undefined) updates.address = dto.address?.trim() || null;
      if (dto.industry !== undefined) updates.industry = dto.industry?.trim() || null;
      if (dto.onboardingDate !== undefined) {
        const d = new Date(dto.onboardingDate);
        updates.onboardingDate = d;
        updates.onboardingYear = d.getUTCFullYear();
      }
      if (dto.status !== undefined) updates.status = dto.status;
      if (dto.enquirySource !== undefined) updates.enquirySource = dto.enquirySource?.trim() || null;
      if (dto.servicesSummary !== undefined) updates.servicesSummary = dto.servicesSummary?.trim() || null;
      if (dto.internalNotes !== undefined) updates.internalNotes = dto.internalNotes?.trim() || null;
      if (this.canSeeFinancials(actor)) {
        if (dto.totalProjectValue !== undefined) {
          updates.manualProjectValuePaise = rupeesToPaise(dto.totalProjectValue);
        }
        if (dto.totalCollected !== undefined) {
          updates.manualCollectedPaise = rupeesToPaise(dto.totalCollected);
        }
        if (dto.outstandingBalance !== undefined) {
          updates.manualOutstandingPaise = rupeesToPaise(dto.outstandingBalance);
        }
      }

      tx.update(ref, updates);
      const updated = { ...existing, ...updates };
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'CLIENT_UPDATED',
          entityType: 'client',
          entityId: id,
          summary: `Updated client ${existing.clientCode} — ${updated.name}`,
          beforeData: existing,
          afterData: updated,
          ipAddress: ip,
        },
        tx,
      );
      return updated;
    });
  }

  async archive(id: number, actor: AuthUser, ip?: string) {
    const ref = this.firebase.db.collection('clients').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Client not found');

    const existing = serializeDoc(snap.data()!);
    return this.firebase.runTransaction(async (tx) => {
      const updates = {
        isArchived: true,
        archivedAt: new Date(),
        status: ClientStatus.ARCHIVED,
        updatedAt: new Date(),
      };
      tx.update(ref, updates);
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'CLIENT_ARCHIVED',
          entityType: 'client',
          entityId: id,
          summary: `Archived client ${existing.clientCode} (financial history preserved)`,
          beforeData: { status: existing.status, isArchived: existing.isArchived },
          afterData: { status: updates.status, isArchived: true },
          ipAddress: ip,
        },
        tx,
      );
      return { ...existing, ...updates };
    });
  }

  async restore(id: number, actor: AuthUser, ip?: string) {
    const ref = this.firebase.db.collection('clients').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Client not found');

    const existing = serializeDoc(snap.data()!);
    return this.firebase.runTransaction(async (tx) => {
      const updates = {
        isArchived: false,
        archivedAt: null,
        status: ClientStatus.ACTIVE,
        updatedAt: new Date(),
      };
      tx.update(ref, updates);
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'CLIENT_RESTORED',
          entityType: 'client',
          entityId: id,
          summary: `Restored client ${existing.clientCode}`,
          ipAddress: ip,
        },
        tx,
      );
      return { ...existing, ...updates };
    });
  }

  async exportCsv(query: { status?: string; includeArchived?: boolean }, actor?: AuthUser) {
    const clients = await this.findAll(query, actor);
    const canFin = this.canSeeFinancials(actor);
    const header = [
      'Client ID',
      'Company Name',
      'Contact Person',
      'Email',
      'Phone',
      'Industry',
      'Status',
      'Onboarding Date',
      ...(canFin
        ? ['Project Value (INR)', 'Invoiced (INR)', 'Collected (INR)', 'Outstanding (INR)']
        : []),
    ];
    const escape = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = clients.map((c: Record<string, unknown>) => [
      c.clientCode,
      c.name,
      c.contactPerson,
      c.email ?? '',
      c.phone,
      c.industry ?? '',
      c.status,
      toDate(c.onboardingDate).toISOString().slice(0, 10),
      ...(canFin
        ? [
            toMoney(c.totalProjectValue).toFixed(2),
            toMoney(c.totalInvoiced).toFixed(2),
            toMoney(c.totalCollected).toFixed(2),
            toMoney(c.outstandingBalance).toFixed(2),
          ]
        : []),
    ]);
    return [header, ...rows].map((r) => r.map(escape).join(',')).join('\n');
  }
}
