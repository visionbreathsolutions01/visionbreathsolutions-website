import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { ExpenseCategory, PaymentMethod } from '../common/types/domain.enums';
import { DatePreset, resolveDateRange } from '../common/utils/date.util';
import { serializeDoc, toDate } from '../common/utils/firestore.util';
import { formatCode, paiseToRupees, rupeesToPaise } from '../common/utils/money.util';

@Injectable()
export class ExpensesService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
  ) {}

  async findAll(query: {
    category?: string;
    search?: string;
    preset?: DatePreset;
    from?: string;
    to?: string;
  }) {
    const db = this.firebase.db;
    let q: FirebaseFirestore.Query = db.collection('expenses');

    if (query.preset || query.from || query.to) {
      const { start, end } = resolveDateRange(query.preset || 'all_time', query.from, query.to);
      if (start) q = q.where('expenseDate', '>=', start);
      if (end) q = q.where('expenseDate', '<=', end);
    }

    const [expSnap, usersSnap, docsSnap] = await Promise.all([
      q.orderBy('expenseDate', 'desc').limit(400).get(),
      db.collection('users').limit(50).get(),
      db.collection('documents').limit(300).get(),
    ]);

    const userMap = new Map<number, { id: number; name: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), { id: Number(d.id), name: String(d.name) });
    }
    const docMap = new Map<number, { id: number; documentCode: string; originalName: string }>();
    for (const doc of docsSnap.docs) {
      const d = doc.data();
      docMap.set(Number(d.id), {
        id: Number(d.id),
        documentCode: String(d.documentCode),
        originalName: String(d.originalName),
      });
    }

    let items = expSnap.docs
      .map((doc) => serializeDoc(doc.data()))
      .filter((d) => (!query.category || query.category === 'ALL' ? true : d.category === query.category))
      .map((d) => {
      return {
        ...d,
        id: Number(d.id),
        amount: paiseToRupees(d.amountPaise),
        recordedBy: userMap.get(Number(d.recordedById)) || null,
        receiptDocument: d.receiptDocumentId ? docMap.get(Number(d.receiptDocumentId)) || null : null,
      };
    });

    if (query.search) {
      const s = query.search.toLowerCase();
      items = items.filter(
        (e: Record<string, unknown>) =>
          String(e.expenseCode || '').toLowerCase().includes(s) ||
          String(e.description || '').toLowerCase().includes(s) ||
          String(e.vendor || '').toLowerCase().includes(s),
      );
    }

    items.sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
      const dt = toDate(b.expenseDate).getTime() - toDate(a.expenseDate).getTime();
      return dt !== 0 ? dt : Number(b.id) - Number(a.id);
    });

    const totalPaise = items.reduce((a, e: Record<string, unknown>) => a + Number(e.amountPaise || 0), 0);
    return { items, totalAmount: paiseToRupees(totalPaise) };
  }

  async create(
    dto: {
      category: ExpenseCategory;
      description: string;
      amount: number;
      expenseDate: string;
      paymentMethod: PaymentMethod;
      vendor?: string;
      receiptDocumentId?: number;
      notes?: string;
    },
    actor: AuthUser,
    ip?: string,
  ) {
    const db = this.firebase.db;
    const amountPaise = rupeesToPaise(dto.amount);

    return this.firebase.runTransaction(async (tx) => {
      const id = await this.firebase.nextSequence('expenses', tx);
      const expenseCode = formatCode('VBS-EXP', id);
      const now = new Date();
      const record = {
        id,
        expenseCode,
        category: dto.category,
        description: dto.description.trim(),
        amountPaise,
        expenseDate: new Date(dto.expenseDate),
        paymentMethod: dto.paymentMethod,
        vendor: dto.vendor?.trim() || null,
        receiptDocumentId: dto.receiptDocumentId ?? null,
        notes: dto.notes?.trim() || null,
        recordedById: actor.id,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(db.collection('expenses').doc(String(id)), record);
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'EXPENSE_CREATED',
          entityType: 'expense',
          entityId: id,
          summary: `Recorded expense ${expenseCode} (₹${paiseToRupees(amountPaise).toFixed(2)}) — ${record.description}`,
          afterData: record,
          ipAddress: ip,
        },
        tx,
      );
      return { ...record, amount: paiseToRupees(amountPaise) };
    });
  }

  async update(
    id: number,
    dto: Partial<{
      category: ExpenseCategory;
      description: string;
      amount: number;
      expenseDate: string;
      paymentMethod: PaymentMethod;
      vendor: string;
      receiptDocumentId: number | null;
      notes: string;
    }>,
    actor: AuthUser,
    ip?: string,
  ) {
    const ref = this.firebase.db.collection('expenses').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Expense not found');

    const existing = serializeDoc(snap.data()!);
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.category !== undefined) updates.category = dto.category;
    if (dto.description !== undefined) updates.description = dto.description.trim();
    if (dto.amount !== undefined) updates.amountPaise = rupeesToPaise(dto.amount);
    if (dto.expenseDate !== undefined) updates.expenseDate = new Date(dto.expenseDate);
    if (dto.paymentMethod !== undefined) updates.paymentMethod = dto.paymentMethod;
    if (dto.vendor !== undefined) updates.vendor = dto.vendor?.trim() || null;
    if (dto.receiptDocumentId !== undefined) updates.receiptDocumentId = dto.receiptDocumentId;
    if (dto.notes !== undefined) updates.notes = dto.notes?.trim() || null;

    await ref.update(updates);
    const merged = { ...existing, ...updates };
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'EXPENSE_UPDATED',
      entityType: 'expense',
      entityId: id,
      summary: `Updated expense ${existing.expenseCode}`,
      beforeData: existing,
      afterData: merged,
      ipAddress: ip,
    });
    return { ...merged, amount: paiseToRupees(merged.amountPaise) };
  }
}
