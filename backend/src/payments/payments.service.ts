import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Transaction } from 'firebase-admin/firestore';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import {
  InvoiceStatus,
  PaymentEntryType,
  PaymentMethod,
  PaymentStatus,
} from '../common/types/domain.enums';
import { DatePreset, resolveDateRange } from '../common/utils/date.util';
import { serializeDoc, sha256Hex, toDate } from '../common/utils/firestore.util';
import { formatCode, paiseToRupees, rupeesToPaise, toMoney } from '../common/utils/money.util';
import { CreatePaymentDto, ReversePaymentDto } from './dto/payment.dto';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
  ) {}

  private paymentRefLockId(clientId: number, method: PaymentMethod, ref: string): string {
    return `${clientId}_${method}_${sha256Hex(ref.trim().toLowerCase()).slice(0, 32)}`;
  }

  /**
   * Recomputes invoice amountPaidPaise, balanceDuePaise, and status from
   * non-reversed payments inside an active Firestore transaction.
   */
  async recalculateInvoiceInTx(
    tx: Transaction,
    invoiceId: number,
    additionalEntry?: { entryType: PaymentEntryType; amountPaise: number },
  ) {
    const db = this.firebase.db;
    const invRef = db.collection('invoices').doc(String(invoiceId));
    const [invSnap, paySnap] = await Promise.all([
      tx.get(invRef),
      tx.get(db.collection('payments').where('invoiceId', '==', invoiceId).limit(300)),
    ]);

    if (!invSnap.exists) return;
    const invoice = invSnap.data()!;
    if (invoice.status === InvoiceStatus.CANCELLED) return;

    let netPaidPaise = paySnap.docs.reduce((acc, doc) => {
      const p = doc.data();
      if (p.status !== PaymentStatus.COMPLETED && p.status !== PaymentStatus.REVERSED) return acc;
      const amt = Number(p.amountPaise || 0);
      return p.entryType === PaymentEntryType.REVERSAL ? acc - amt : acc + amt;
    }, 0);

    if (additionalEntry) {
      netPaidPaise +=
        additionalEntry.entryType === PaymentEntryType.REVERSAL
          ? -additionalEntry.amountPaise
          : additionalEntry.amountPaise;
    }

    netPaidPaise = Math.max(0, netPaidPaise);
    const totalPaise = Number(invoice.totalAmountPaise || 0);
    const balanceDuePaise = Math.max(0, totalPaise - netPaidPaise);

    let nextStatus: InvoiceStatus = invoice.status as InvoiceStatus;
    if (balanceDuePaise <= 0) {
      nextStatus = InvoiceStatus.PAID;
    } else if (netPaidPaise > 0) {
      nextStatus = InvoiceStatus.PARTIALLY_PAID;
    } else {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const due = toDate(invoice.dueDate);
      nextStatus = due < today ? InvoiceStatus.OVERDUE : InvoiceStatus.ISSUED;
    }

    tx.update(invRef, {
      amountPaidPaise: netPaidPaise,
      balanceDuePaise,
      status: nextStatus,
      updatedAt: new Date(),
    });
  }

  async findAll(query: {
    search?: string;
    clientId?: number;
    projectId?: number;
    method?: string;
    preset?: DatePreset;
    from?: string;
    to?: string;
  }) {
    const db = this.firebase.db;
    let q: FirebaseFirestore.Query = db.collection('payments');
    if (query.preset || query.from || query.to) {
      const { start, end } = resolveDateRange(query.preset || 'all_time', query.from, query.to);
      if (start) q = q.where('paymentDate', '>=', start);
      if (end) q = q.where('paymentDate', '<=', end);
    }

    const [paySnap, clientsSnap, projSnap, invSnap, usersSnap] = await Promise.all([
      q.orderBy('paymentDate', 'desc').limit(400).get(),
      db.collection('clients').limit(300).get(),
      db.collection('projects').limit(500).get(),
      db.collection('invoices').limit(500).get(),
      db.collection('users').limit(50).get(),
    ]);

    const clientMap = new Map<number, { id: number; clientCode: string; name: string }>();
    for (const c of clientsSnap.docs) {
      const d = c.data();
      clientMap.set(Number(d.id), { id: Number(d.id), clientCode: String(d.clientCode), name: String(d.name) });
    }
    const projMap = new Map<number, { id: number; projectCode: string; title: string; projectValue: number }>();
    for (const p of projSnap.docs) {
      const d = p.data();
      projMap.set(Number(d.id), {
        id: Number(d.id),
        projectCode: String(d.projectCode),
        title: String(d.title),
        projectValue: paiseToRupees(d.projectValuePaise),
      });
    }
    const invMap = new Map<number, { id: number; invoiceNumber: string }>();
    for (const i of invSnap.docs) {
      const d = i.data();
      invMap.set(Number(d.id), { id: Number(d.id), invoiceNumber: String(d.invoiceNumber) });
    }
    const userMap = new Map<number, { id: number; name: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), { id: Number(d.id), name: String(d.name) });
    }

    let items = paySnap.docs
      .map((doc) => serializeDoc(doc.data()))
      .filter((d) => (!query.clientId ? true : Number(d.clientId) === Number(query.clientId)))
      .filter((d) => (!query.projectId ? true : Number(d.projectId) === Number(query.projectId)))
      .filter((d) => (!query.method || query.method === 'ALL' ? true : d.paymentMethod === query.method))
      .map((d) => {
      return {
        ...d,
        id: Number(d.id),
        amount: paiseToRupees(d.amountPaise),
        client: clientMap.get(Number(d.clientId)) || null,
        project: d.projectId ? projMap.get(Number(d.projectId)) || null : null,
        invoice: d.invoiceId ? invMap.get(Number(d.invoiceId)) || null : null,
        recordedBy: userMap.get(Number(d.recordedById)) || null,
      };
    });

    if (query.search) {
      const s = query.search.toLowerCase();
      items = items.filter(
        (p: Record<string, unknown>) =>
          String(p.paymentCode || '').toLowerCase().includes(s) ||
          String(p.transactionRef || '').toLowerCase().includes(s) ||
          String((p.client as { name?: string })?.name || '').toLowerCase().includes(s) ||
          String((p.project as { title?: string })?.title || '').toLowerCase().includes(s),
      );
    }

    items.sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
      const dt = toDate(b.paymentDate).getTime() - toDate(a.paymentDate).getTime();
      return dt !== 0 ? dt : Number(b.id) - Number(a.id);
    });

    const netCollectedPaise = items.reduce((acc, p: Record<string, unknown>) => {
      const paise = Number(p.amountPaise || 0);
      return p.entryType === PaymentEntryType.REVERSAL ? acc - paise : acc + paise;
    }, 0);

    return { items, netCollected: paiseToRupees(netCollectedPaise) };
  }

  async getReceivablesSummary() {
    const db = this.firebase.db;
    const [projSnap, clientsSnap, servicesSnap, paySnap] = await Promise.all([
      db.collection('projects').where('isArchived', '==', false).limit(500).get(),
      db.collection('clients').limit(300).get(),
      db.collection('services').limit(50).get(),
      db.collection('payments').limit(500).get(),
    ]);

    const clientMap = new Map<number, { id: number; clientCode: string; name: string }>();
    for (const c of clientsSnap.docs) {
      const d = c.data();
      clientMap.set(Number(d.id), { id: Number(d.id), clientCode: String(d.clientCode), name: String(d.name) });
    }
    const serviceMap = new Map<number, string>();
    for (const s of servicesSnap.docs) {
      const d = s.data();
      serviceMap.set(Number(d.id), String(d.name));
    }

    const collectedByProjectPaise = new Map<number, number>();
    for (const p of paySnap.docs) {
      const pd = p.data();
      const pid = Number(pd.projectId);
      if (!pid) continue;
      const amt = Number(pd.amountPaise || 0);
      const delta = pd.entryType === PaymentEntryType.REVERSAL ? -amt : amt;
      collectedByProjectPaise.set(pid, (collectedByProjectPaise.get(pid) ?? 0) + delta);
    }

    const projectReceivables = projSnap.docs
      .map((doc) => serializeDoc(doc.data()))
      .filter((p) => p.status !== 'CANCELLED')
      .map((p) => {
        const pid = Number(p.id);
        const contractedPaise = Number(p.projectValuePaise || 0);
        const collectedPaise = collectedByProjectPaise.get(pid) ?? 0;
        const outstandingPaise = Math.max(0, contractedPaise - collectedPaise);
        return {
          projectId: pid,
          projectCode: p.projectCode,
          title: p.title,
          client: clientMap.get(Number(p.clientId)) || null,
          service: serviceMap.get(Number(p.serviceId)) || '',
          status: p.status,
          contractedValue: paiseToRupees(contractedPaise),
          collectedAmount: paiseToRupees(collectedPaise),
          outstandingBalance: paiseToRupees(outstandingPaise),
          _contractedPaise: contractedPaise,
          _collectedPaise: collectedPaise,
          _outstandingPaise: outstandingPaise,
        };
      });

    const totalContractedPaise = projectReceivables.reduce((a, r) => a + r._contractedPaise, 0);
    const totalCollectedPaise = projectReceivables.reduce((a, r) => a + r._collectedPaise, 0);
    const totalOutstandingPaise = projectReceivables.reduce((a, r) => a + r._outstandingPaise, 0);

    return {
      projectReceivables: projectReceivables.map(
        ({ _contractedPaise, _collectedPaise, _outstandingPaise, ...rest }) => rest,
      ),
      totalContracted: paiseToRupees(totalContractedPaise),
      totalCollected: paiseToRupees(totalCollectedPaise),
      totalOutstanding: paiseToRupees(totalOutstandingPaise),
    };
  }

  async create(dto: CreatePaymentDto, actor: AuthUser, ip?: string) {
    const amountPaise = rupeesToPaise(dto.amount);
    if (amountPaise <= 0) throw new BadRequestException('Amount must be greater than zero');

    const db = this.firebase.db;
    const trimmedRef = dto.transactionRef?.trim() || null;
    const trimmedIdem = dto.idempotencyKey?.trim() || null;

    return this.firebase.runTransaction(async (tx) => {
      // 1. Transactional idempotency guard
      let idemRef: FirebaseFirestore.DocumentReference | null = null;
      if (trimmedIdem) {
        idemRef = db.collection('payment_idempotency').doc(sha256Hex(trimmedIdem));
        const idemSnap = await tx.get(idemRef);
        if (idemSnap.exists) {
          throw new ConflictException('Duplicate submission detected (idempotency key matched)');
        }
      }

      // 2. Transactional duplicate transaction-reference guard
      let refLockDoc: FirebaseFirestore.DocumentReference | null = null;
      if (trimmedRef) {
        const lockId = this.paymentRefLockId(dto.clientId, dto.paymentMethod, trimmedRef);
        refLockDoc = db.collection('payment_refs').doc(lockId);
        const refSnap = await tx.get(refLockDoc);
        if (refSnap.exists && refSnap.data()?.active !== false) {
          throw new ConflictException(
            `Duplicate transaction reference "${trimmedRef}" already recorded as ${refSnap.data()?.paymentCode}`,
          );
        }
      }

      // 3. Validate client, optional invoice, optional project inside transaction
      const clientSnap = await tx.get(db.collection('clients').doc(String(dto.clientId)));
      if (!clientSnap.exists) throw new NotFoundException('Client not found');
      const clientData = clientSnap.data()!;

      let projectId = dto.projectId ?? null;
      let projectData: Record<string, unknown> | null = null;

      if (dto.invoiceId) {
        const invSnap = await tx.get(db.collection('invoices').doc(String(dto.invoiceId)));
        if (!invSnap.exists) throw new NotFoundException('Invoice not found');
        const inv = invSnap.data()!;
        if (Number(inv.clientId) !== dto.clientId) {
          throw new BadRequestException('Invoice does not belong to selected client');
        }
        if (inv.status === InvoiceStatus.CANCELLED) {
          throw new BadRequestException('Cannot record payment against a cancelled invoice');
        }
        const balanceDuePaise = Number(inv.balanceDuePaise || 0);
        if (amountPaise > balanceDuePaise) {
          throw new BadRequestException(
            `Payment exceeds invoice balance due (₹${paiseToRupees(balanceDuePaise).toFixed(2)})`,
          );
        }
        if (!projectId && inv.projectId) projectId = Number(inv.projectId);
      }

      if (projectId) {
        const projSnap = await tx.get(db.collection('projects').doc(String(projectId)));
        if (!projSnap.exists) throw new NotFoundException('Project not found');
        const proj = projSnap.data()!;
        if (Number(proj.clientId) !== dto.clientId) {
          throw new BadRequestException('Project does not belong to selected client');
        }
        projectData = { id: projectId, title: proj.title, projectCode: proj.projectCode };
      }

      // Perform any invoice recalculation reads BEFORE writing
      if (dto.invoiceId) {
        await this.recalculateInvoiceInTx(tx, dto.invoiceId, {
          entryType: PaymentEntryType.PAYMENT,
          amountPaise,
        });
      }

      const id = await this.firebase.nextSequence('payments', tx);
      const paymentCode = formatCode('VBS-PAY', id);
      const now = new Date();

      const record = {
        id,
        paymentCode,
        clientId: dto.clientId,
        projectId,
        invoiceId: dto.invoiceId ?? null,
        entryType: PaymentEntryType.PAYMENT,
        reversedPaymentId: null,
        amountPaise,
        paymentDate: new Date(dto.paymentDate),
        paymentMethod: dto.paymentMethod,
        transactionRef: trimmedRef,
        idempotencyKey: trimmedIdem,
        status: PaymentStatus.COMPLETED,
        notes: dto.notes?.trim() || null,
        recordedById: actor.id,
        createdAt: now,
      };

      tx.set(db.collection('payments').doc(String(id)), record);

      if (idemRef) {
        tx.set(idemRef, { paymentId: id, paymentCode, createdAt: now });
      }
      if (refLockDoc) {
        tx.set(refLockDoc, { paymentId: id, paymentCode, active: true, createdAt: now });
      }

      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'PAYMENT_RECORDED',
          entityType: 'payment',
          entityId: id,
          summary: `Recorded payment ${paymentCode} of ₹${paiseToRupees(amountPaise).toFixed(2)} for ${clientData.name}`,
          afterData: record,
          ipAddress: ip,
        },
        tx,
      );

      return {
        ...record,
        amount: paiseToRupees(amountPaise),
        client: { name: String(clientData.name), clientCode: String(clientData.clientCode) },
        project: projectData,
      };
    });
  }

  /**
   * Immutable ledger reversal: never edits amounts or deletes rows; marks original
   * REVERSED and appends a linked REVERSAL entry inside the same transaction.
   */
  async reverse(id: number, dto: ReversePaymentDto, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;

    return this.firebase.runTransaction(async (tx) => {
      const origRef = db.collection('payments').doc(String(id));
      const origSnap = await tx.get(origRef);
      if (!origSnap.exists) throw new NotFoundException('Payment not found');

      const original = origSnap.data()!;
      if (original.entryType === PaymentEntryType.REVERSAL) {
        throw new BadRequestException('Cannot reverse a reversal entry');
      }
      if (original.status === PaymentStatus.REVERSED) {
        throw new ConflictException('This payment has already been reversed');
      }

      const existingRevSnap = await tx.get(
        db.collection('payments').where('reversedPaymentId', '==', id).limit(1),
      );
      if (!existingRevSnap.empty) {
        throw new ConflictException('Reversal entry already exists');
      }

      const amountPaise = Number(original.amountPaise || 0);
      if (original.invoiceId) {
        await this.recalculateInvoiceInTx(tx, Number(original.invoiceId), {
          entryType: PaymentEntryType.REVERSAL,
          amountPaise,
        });
      }

      const reversalId = await this.firebase.nextSequence('payments', tx);
      const reversalCode = formatCode('VBS-PAY', reversalId);
      const now = new Date();

      tx.update(origRef, { status: PaymentStatus.REVERSED });

      const reversalRecord = {
        id: reversalId,
        paymentCode: reversalCode,
        clientId: Number(original.clientId),
        projectId: original.projectId ? Number(original.projectId) : null,
        invoiceId: original.invoiceId ? Number(original.invoiceId) : null,
        entryType: PaymentEntryType.REVERSAL,
        reversedPaymentId: id,
        amountPaise,
        paymentDate: dto.reversalDate ? new Date(dto.reversalDate) : now,
        paymentMethod: original.paymentMethod,
        transactionRef: original.transactionRef ?? null,
        idempotencyKey: null,
        status: PaymentStatus.COMPLETED,
        notes: `Reversal of ${original.paymentCode}: ${dto.reason.trim()}`,
        recordedById: actor.id,
        createdAt: now,
      };

      tx.set(db.collection('payments').doc(String(reversalId)), reversalRecord);

      if (original.transactionRef) {
        const lockId = this.paymentRefLockId(
          Number(original.clientId),
          original.paymentMethod as PaymentMethod,
          String(original.transactionRef),
        );
        tx.set(
          db.collection('payment_refs').doc(lockId),
          { active: false, reversedByPaymentId: reversalId, updatedAt: now },
          { merge: true },
        );
      }

      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'PAYMENT_REVERSED',
          entityType: 'payment',
          entityId: id,
          summary: `Reversed ${original.paymentCode} (₹${paiseToRupees(amountPaise).toFixed(2)}) via ${reversalCode}: ${dto.reason.trim()}`,
          beforeData: original,
          afterData: reversalRecord,
          ipAddress: ip,
        },
        tx,
      );

      return {
        originalId: id,
        reversal: { ...reversalRecord, amount: paiseToRupees(amountPaise) },
      };
    });
  }

  async exportCsv(query: { preset?: DatePreset; from?: string; to?: string }) {
    const { items } = await this.findAll(query);
    const header = [
      'Payment ID',
      'Entry Type',
      'Date',
      'Client',
      'Project',
      'Invoice',
      'Method',
      'Transaction Ref',
      'Amount (INR)',
      'Status',
      'Recorded By',
      'Notes',
    ];
    const escape = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = items.map((p: Record<string, unknown>) => {
      const signedAmount =
        p.entryType === PaymentEntryType.REVERSAL ? -toMoney(p.amount) : toMoney(p.amount);
      const proj = p.project as { projectCode?: string; title?: string } | null;
      return [
        p.paymentCode,
        p.entryType,
        toDate(p.paymentDate).toISOString().slice(0, 10),
        (p.client as { name?: string })?.name ?? '',
        proj ? `${proj.projectCode} - ${proj.title}` : '',
        (p.invoice as { invoiceNumber?: string })?.invoiceNumber ?? '',
        p.paymentMethod,
        p.transactionRef ?? '',
        signedAmount.toFixed(2),
        p.status,
        (p.recordedBy as { name?: string })?.name ?? '',
        p.notes ?? '',
      ];
    });
    return [header, ...rows].map((r) => r.map(escape).join(',')).join('\n');
  }
}
