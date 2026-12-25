import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { AmcStatus, NotificationType } from '../common/types/domain.enums';
import { serializeDoc, toDate } from '../common/utils/firestore.util';
import { formatCode, paiseToRupees, rupeesToPaise } from '../common/utils/money.util';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateAmcDto, RecordAmcPaymentDto, UpdateAmcDto } from './dto/amc.dto';

@Injectable()
export class AmcService {
  private readonly logger = new Logger(AmcService.name);

  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_9AM, { timeZone: 'Asia/Kolkata' })
  async evaluateAmcStatusesAndReminders() {
    try {
      const db = this.firebase.db;
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const dayMs = 86400000;

      const [contractsSnap, clientsSnap] = await Promise.all([
        db
          .collection('amc_contracts')
          .where('status', 'in', [
            AmcStatus.UPCOMING,
            AmcStatus.ACTIVE,
            AmcStatus.PAYMENT_DUE,
            AmcStatus.OVERDUE,
            AmcStatus.EXPIRING_SOON,
            AmcStatus.EXPIRED,
          ])
          .limit(300)
          .get(),
        db.collection('clients').limit(300).get(),
      ]);

      const clientMap = new Map<number, string>();
      for (const c of clientsSnap.docs) {
        const d = c.data();
        clientMap.set(Number(d.id), String(d.name));
      }

      for (const doc of contractsSnap.docs) {
        const c = serializeDoc(doc.data());
        const clientName = clientMap.get(Number(c.clientId)) || 'Client';
        const end = toDate(c.endDate);
        end.setUTCHours(0, 0, 0, 0);
        const daysToExpiry = Math.ceil((end.getTime() - today.getTime()) / dayMs);

        const nextDue = c.nextDueDate ? toDate(c.nextDueDate) : null;
        if (nextDue) nextDue.setUTCHours(0, 0, 0, 0);
        const daysToDue = nextDue ? Math.ceil((nextDue.getTime() - today.getTime()) / dayMs) : null;

        let newStatus = c.status as AmcStatus;
        if (daysToExpiry < 0) newStatus = AmcStatus.EXPIRED;
        else if (daysToDue !== null && daysToDue < 0) newStatus = AmcStatus.OVERDUE;
        else if (daysToDue !== null && daysToDue <= 7) newStatus = AmcStatus.PAYMENT_DUE;
        else if (daysToExpiry <= 30) newStatus = AmcStatus.EXPIRING_SOON;
        else if (toDate(c.startDate) > today) newStatus = AmcStatus.UPCOMING;
        else newStatus = AmcStatus.ACTIVE;

        const updates: Record<string, unknown> = {};
        if (newStatus !== c.status) updates.status = newStatus;

        const sendReminder = async (
          field: 'reminded30dAt' | 'reminded15dAt' | 'reminded7dAt' | 'remindedExpiryAt' | 'remindedOverdueAt',
          title: string,
          message: string,
          type: NotificationType,
        ) => {
          if (c[field]) return;
          updates[field] = new Date();
          await this.notifications.notifyUsersWithPermission('amc.read', {
            type,
            title,
            message,
            entityType: 'amc',
            entityId: Number(c.id),
            dedupeKeyPrefix: `amc:${c.id}:${field}:${end.toISOString().slice(0, 10)}`,
          });
        };

        if (daysToExpiry <= 30 && daysToExpiry > 15) {
          await sendReminder(
            'reminded30dAt',
            `AMC expiring in ${daysToExpiry} days: ${clientName}`,
            `${c.amcCode} expires on ${end.toISOString().slice(0, 10)}.`,
            NotificationType.AMC_RENEWAL,
          );
        } else if (daysToExpiry <= 15 && daysToExpiry > 7) {
          await sendReminder(
            'reminded15dAt',
            `AMC expiring in ${daysToExpiry} days: ${clientName}`,
            `${c.amcCode} expires on ${end.toISOString().slice(0, 10)}.`,
            NotificationType.AMC_RENEWAL,
          );
        } else if (daysToExpiry <= 7 && daysToExpiry > 0) {
          await sendReminder(
            'reminded7dAt',
            `Urgent AMC renewal (${daysToExpiry}d): ${clientName}`,
            `${c.amcCode} expires on ${end.toISOString().slice(0, 10)}.`,
            NotificationType.AMC_RENEWAL,
          );
        } else if (daysToExpiry === 0) {
          await sendReminder(
            'remindedExpiryAt',
            `AMC expires today: ${clientName}`,
            `${c.amcCode} reaches end of contract today.`,
            NotificationType.AMC_RENEWAL,
          );
        }

        if (daysToDue !== null && daysToDue < 0) {
          await sendReminder(
            'remindedOverdueAt',
            `AMC payment overdue: ${clientName}`,
            `${c.amcCode} payment was due on ${nextDue!.toISOString().slice(0, 10)}.`,
            NotificationType.OVERDUE_PAYMENT,
          );
        }

        if (Object.keys(updates).length > 0) {
          updates.updatedAt = new Date();
          await doc.ref.update(updates);
        }
      }
    } catch (err) {
      this.logger.error('AMC reminder job failed', err);
    }
  }

  async findAll(query: { status?: string; clientId?: number; search?: string }) {
    const db = this.firebase.db;

    const [amcSnap, paySnap, clientsSnap, projSnap, docsSnap, usersSnap] = await Promise.all([
      db.collection('amc_contracts').orderBy('endDate', 'asc').limit(300).get(),
      db.collection('amc_payments').orderBy('paymentDate', 'desc').limit(400).get(),
      db.collection('clients').limit(300).get(),
      db.collection('projects').limit(500).get(),
      db.collection('documents').limit(300).get(),
      db.collection('users').limit(50).get(),
    ]);

    const clientMap = new Map<number, { id: number; clientCode: string; name: string; phone: string }>();
    for (const c of clientsSnap.docs) {
      const d = c.data();
      clientMap.set(Number(d.id), {
        id: Number(d.id),
        clientCode: String(d.clientCode),
        name: String(d.name),
        phone: String(d.phone),
      });
    }
    const projMap = new Map<number, { id: number; projectCode: string; title: string }>();
    for (const p of projSnap.docs) {
      const d = p.data();
      projMap.set(Number(d.id), { id: Number(d.id), projectCode: String(d.projectCode), title: String(d.title) });
    }
    const docMap = new Map<number, { id: number; documentCode: string; title: string }>();
    for (const doc of docsSnap.docs) {
      const d = doc.data();
      docMap.set(Number(d.id), { id: Number(d.id), documentCode: String(d.documentCode), title: String(d.title) });
    }
    const userMap = new Map<number, { id: number; name: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), { id: Number(d.id), name: String(d.name) });
    }

    const paymentsByAmc = new Map<number, Array<Record<string, unknown>>>();
    for (const p of paySnap.docs) {
      const pd = serializeDoc(p.data());
      const aid = Number(pd.amcContractId);
      const list = paymentsByAmc.get(aid) || [];
      list.push({
        ...pd,
        id: Number(pd.id),
        amount: paiseToRupees(pd.amountPaise),
        recordedBy: userMap.get(Number(pd.recordedById)) || null,
      });
      paymentsByAmc.set(aid, list);
    }

    let rows = amcSnap.docs
      .map((doc) => serializeDoc(doc.data()))
      .filter((d) => (!query.status || query.status === 'ALL' ? true : d.status === query.status))
      .filter((d) => (!query.clientId ? true : Number(d.clientId) === Number(query.clientId)))
      .map((d) => {
      const aid = Number(d.id);
      return {
        ...d,
        id: aid,
        amount: paiseToRupees(d.amountPaise),
        client: clientMap.get(Number(d.clientId)) || null,
        project: d.projectId ? projMap.get(Number(d.projectId)) || null : null,
        contractDocument: d.contractDocumentId ? docMap.get(Number(d.contractDocumentId)) || null : null,
        amcPayments: paymentsByAmc.get(aid) || [],
      };
    });

    if (query.search) {
      const s = query.search.toLowerCase();
      rows = rows.filter(
        (a: Record<string, unknown>) =>
          String(a.amcCode || '').toLowerCase().includes(s) ||
          String(a.serviceDescription || '').toLowerCase().includes(s) ||
          String((a.client as { name?: string })?.name || '').toLowerCase().includes(s),
      );
    }

    return rows;
  }

  async create(dto: CreateAmcDto, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;
    const clientSnap = await db.collection('clients').doc(String(dto.clientId)).get();
    if (!clientSnap.exists) throw new NotFoundException('Client not found');
    const client = clientSnap.data()!;

    const start = new Date(dto.startDate);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const amountPaise = rupeesToPaise(dto.amount);

    return this.firebase.runTransaction(async (tx) => {
      const id = await this.firebase.nextSequence('amc_contracts', tx);
      const amcCode = formatCode('VBS-AMC', id);
      const now = new Date();
      const record = {
        id,
        amcCode,
        clientId: dto.clientId,
        projectId: dto.projectId ?? null,
        serviceDescription: dto.serviceDescription.trim(),
        startDate: start,
        endDate: new Date(dto.endDate),
        amountPaise,
        billingFrequency: dto.billingFrequency,
        paymentTerms: dto.paymentTerms?.trim() || null,
        lastPaymentDate: null,
        nextDueDate: dto.nextDueDate ? new Date(dto.nextDueDate) : start,
        status: dto.status ?? (start > today ? AmcStatus.UPCOMING : AmcStatus.ACTIVE),
        contractDocumentId: dto.contractDocumentId ?? null,
        maintenanceHistory: dto.maintenanceHistory?.trim() || null,
        reminded30dAt: null,
        reminded15dAt: null,
        reminded7dAt: null,
        remindedExpiryAt: null,
        remindedOverdueAt: null,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(db.collection('amc_contracts').doc(String(id)), record);
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'AMC_CREATED',
          entityType: 'amc',
          entityId: id,
          summary: `Created AMC ${amcCode} for ${client.name}`,
          afterData: record,
          ipAddress: ip,
        },
        tx,
      );

      return { ...record, amount: paiseToRupees(amountPaise), client: { name: client.name } };
    });
  }

  async update(id: number, dto: UpdateAmcDto, actor: AuthUser, ip?: string) {
    const ref = this.firebase.db.collection('amc_contracts').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('AMC contract not found');

    const existing = serializeDoc(snap.data()!);
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.serviceDescription !== undefined) updates.serviceDescription = dto.serviceDescription.trim();
    if (dto.startDate !== undefined) updates.startDate = new Date(dto.startDate);
    if (dto.endDate !== undefined) updates.endDate = new Date(dto.endDate);
    if (dto.amount !== undefined) updates.amountPaise = rupeesToPaise(dto.amount);
    if (dto.billingFrequency !== undefined) updates.billingFrequency = dto.billingFrequency;
    if (dto.paymentTerms !== undefined) updates.paymentTerms = dto.paymentTerms?.trim() || null;
    if (dto.nextDueDate !== undefined) updates.nextDueDate = dto.nextDueDate ? new Date(dto.nextDueDate) : null;
    if (dto.status !== undefined) updates.status = dto.status;
    if (dto.contractDocumentId !== undefined) updates.contractDocumentId = dto.contractDocumentId;
    if (dto.maintenanceHistory !== undefined) updates.maintenanceHistory = dto.maintenanceHistory?.trim() || null;

    await ref.update(updates);
    const merged = { ...existing, ...updates };
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'AMC_UPDATED',
      entityType: 'amc',
      entityId: id,
      summary: `Updated AMC ${existing.amcCode}`,
      beforeData: existing,
      afterData: merged,
      ipAddress: ip,
    });
    return { ...merged, amount: paiseToRupees(merged.amountPaise) };
  }

  async recordPayment(amcId: number, dto: RecordAmcPaymentDto, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;
    const amcRef = db.collection('amc_contracts').doc(String(amcId));
    const amcSnap = await amcRef.get();
    if (!amcSnap.exists) throw new NotFoundException('AMC contract not found');

    const contract = amcSnap.data()!;
    const clientSnap = await db.collection('clients').doc(String(contract.clientId)).get();
    const clientName = clientSnap.exists ? String(clientSnap.data()!.name) : 'Client';
    const amountPaise = rupeesToPaise(dto.amount);

    return this.firebase.runTransaction(async (tx) => {
      const id = await this.firebase.nextSequence('amc_payments', tx);
      const paymentCode = formatCode('VBS-AMCPAY', id);
      const now = new Date();
      const pay = {
        id,
        paymentCode,
        amcContractId: amcId,
        amountPaise,
        paymentDate: new Date(dto.paymentDate),
        paymentMethod: dto.paymentMethod,
        transactionRef: dto.transactionRef?.trim() || null,
        periodStart: dto.periodStart ? new Date(dto.periodStart) : null,
        periodEnd: dto.periodEnd ? new Date(dto.periodEnd) : null,
        notes: dto.notes?.trim() || null,
        recordedById: actor.id,
        createdAt: now,
      };

      tx.set(db.collection('amc_payments').doc(String(id)), pay);
      tx.update(amcRef, {
        lastPaymentDate: new Date(dto.paymentDate),
        ...(dto.nextDueDate ? { nextDueDate: new Date(dto.nextDueDate) } : {}),
        status: AmcStatus.ACTIVE,
        remindedOverdueAt: null,
        updatedAt: now,
      });

      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'AMC_PAYMENT_RECORDED',
          entityType: 'amc',
          entityId: amcId,
          summary: `Recorded AMC payment ${paymentCode} (₹${paiseToRupees(amountPaise).toFixed(2)}) for ${clientName}`,
          afterData: pay,
          ipAddress: ip,
        },
        tx,
      );

      return { ...pay, amount: paiseToRupees(amountPaise) };
    });
  }
}
