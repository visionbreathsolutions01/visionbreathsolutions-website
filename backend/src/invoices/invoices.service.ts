import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as PDFDocument from 'pdfkit';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { InvoiceStatus } from '../common/types/domain.enums';
import { serializeDoc, toDate } from '../common/utils/firestore.util';
import {
  bpsToPercent,
  paiseToRupees,
  percentToBps,
  rupeesToPaise,
  toMoney,
} from '../common/utils/money.util';
import { CreateInvoiceDto } from './dto/invoice.dto';

@Injectable()
export class InvoicesService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
  ) {}

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private hydrateInvoice(raw: Record<string, any>): Record<string, any> {
    const items = Array.isArray(raw.items)
      ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (raw.items as Array<Record<string, any>>).map((it) => ({
          ...it,
          quantity: Number(it.quantityScaled ?? it.quantity ?? 1),
          unitPrice: paiseToRupees(it.unitPricePaise),
          lineTotal: paiseToRupees(it.lineTotalPaise),
        }))
      : [];

    return {
      ...raw,
      id: Number(raw.id),
      subtotal: paiseToRupees(raw.subtotalPaise),
      taxRatePercent: bpsToPercent(raw.taxRateBps),
      taxAmount: paiseToRupees(raw.taxAmountPaise),
      totalAmount: paiseToRupees(raw.totalAmountPaise),
      amountPaid: paiseToRupees(raw.amountPaidPaise),
      balanceDue: paiseToRupees(raw.balanceDuePaise),
      items,
    };
  }

  async findAll(query: { search?: string; status?: string; clientId?: number }) {
    const db = this.firebase.db;
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    // Flag overdue issued/partially-paid invoices cleanly in bounded batches
    const candidateOverdue = await db
      .collection('invoices')
      .where('dueDate', '<', today)
      .limit(100)
      .get();

    if (!candidateOverdue.empty) {
      const batch = db.batch();
      let dirty = false;
      for (const doc of candidateOverdue.docs) {
        const d = doc.data();
        if (
          [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID].includes(d.status as InvoiceStatus) &&
          Number(d.balanceDuePaise || 0) > 0
        ) {
          batch.update(doc.ref, { status: InvoiceStatus.OVERDUE, updatedAt: new Date() });
          dirty = true;
        }
      }
      if (dirty) await batch.commit();
    }

    const [invSnap, clientsSnap, projSnap] = await Promise.all([
      db.collection('invoices').orderBy('invoiceDate', 'desc').limit(300).get(),
      db.collection('clients').limit(300).get(),
      db.collection('projects').limit(500).get(),
    ]);

    const clientMap = new Map<
      number,
      { id: number; clientCode: string; name: string; email: string | null; phone: string }
    >();
    for (const c of clientsSnap.docs) {
      const d = c.data();
      clientMap.set(Number(d.id), {
        id: Number(d.id),
        clientCode: String(d.clientCode),
        name: String(d.name),
        email: d.email ? String(d.email) : null,
        phone: String(d.phone),
      });
    }
    const projMap = new Map<number, { id: number; projectCode: string; title: string }>();
    for (const p of projSnap.docs) {
      const d = p.data();
      projMap.set(Number(d.id), {
        id: Number(d.id),
        projectCode: String(d.projectCode),
        title: String(d.title),
      });
    }

    let rows = invSnap.docs
      .map((doc) => this.hydrateInvoice(serializeDoc(doc.data())))
      .filter((i) => (!query.status || query.status === 'ALL' ? true : i.status === query.status))
      .filter((i) => (!query.clientId ? true : Number(i.clientId) === Number(query.clientId)))
      .map((hydrated) => {
      return {
        ...hydrated,
        client: clientMap.get(Number(hydrated.clientId)) || null,
        project: hydrated.projectId ? projMap.get(Number(hydrated.projectId)) || null : null,
      };
    });

    if (query.search) {
      const s = query.search.toLowerCase();
      rows = rows.filter(
        (i: Record<string, unknown>) =>
          String(i.invoiceNumber || '').toLowerCase().includes(s) ||
          String((i.client as { name?: string })?.name || '').toLowerCase().includes(s) ||
          String(i.serviceSummary || '').toLowerCase().includes(s),
      );
    }

    return rows;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async findOne(id: number): Promise<Record<string, any>> {
    const db = this.firebase.db;
    const snap = await db.collection('invoices').doc(String(id)).get();
    if (!snap.exists) throw new NotFoundException('Invoice not found');

    const inv = this.hydrateInvoice(serializeDoc(snap.data()!));
    const [clientSnap, projSnap, paySnap, usersSnap, settingsSnap] = await Promise.all([
      db.collection('clients').doc(String(inv.clientId)).get(),
      inv.projectId ? db.collection('projects').doc(String(inv.projectId)).get() : Promise.resolve(null),
      db.collection('payments').where('invoiceId', '==', id).limit(100).get(),
      db.collection('users').limit(50).get(),
      db.collection('settings').doc('company').get(),
    ]);

    const userMap = new Map<number, { id: number; name: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), { id: Number(d.id), name: String(d.name) });
    }

    return {
      ...inv,
      client: clientSnap.exists ? serializeDoc(clientSnap.data()!) : null,
      project: projSnap && projSnap.exists ? serializeDoc(projSnap.data()!) : null,
      payments: paySnap.docs.map((p) => {
        const pd = serializeDoc(p.data());
        return {
          ...pd,
          id: Number(pd.id),
          amount: paiseToRupees(pd.amountPaise),
          recordedBy: userMap.get(Number(pd.recordedById)) || null,
        };
      }),
      createdBy: userMap.get(Number(inv.createdById)) || null,
      companySettings: settingsSnap.exists ? serializeDoc(settingsSnap.data()!) : null,
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async create(dto: CreateInvoiceDto, actor: AuthUser, ip?: string): Promise<Record<string, any>> {
    const db = this.firebase.db;

    return this.firebase.runTransaction(async (tx) => {
      const [settingsSnap, clientSnap] = await Promise.all([
        tx.get(db.collection('settings').doc('company')),
        tx.get(db.collection('clients').doc(String(dto.clientId))),
      ]);
      if (!clientSnap.exists) throw new NotFoundException('Client not found');
      const clientData = serializeDoc(clientSnap.data()!);
      const settings = settingsSnap.exists ? settingsSnap.data()! : null;

      const id = await this.firebase.nextSequence('invoices', tx);
      const prefix = String(settings?.invoicePrefix || 'VBS-INV');
      const year = new Date().getUTCFullYear();
      const invoiceNumber = `${prefix}-${year}-${String(id).padStart(4, '0')}`;

      const computedItems = dto.items.map((item, idx) => {
        const qty = Number(item.quantity);
        const unitPricePaise = rupeesToPaise(item.unitPrice);
        const lineTotalPaise = Math.round(qty * unitPricePaise);
        return {
          id: idx + 1,
          description: item.description.trim(),
          quantityScaled: qty,
          unitPricePaise,
          lineTotalPaise,
          sortOrder: idx + 1,
        };
      });

      const subtotalPaise = computedItems.reduce((a, i) => a + i.lineTotalPaise, 0);

      // Respect actual company GST configuration — never assume VBS is GST-registered
      const gstAllowed = Boolean(settings?.gstRegistered);
      const taxEnabled = Boolean(dto.applyTax && gstAllowed);
      const taxRateBps = taxEnabled
        ? dto.taxRatePercent !== undefined
          ? percentToBps(dto.taxRatePercent)
          : Number(settings?.defaultTaxRateBps ?? 0)
        : 0;
      const taxLabel = taxEnabled
        ? dto.taxLabel?.trim() || String(settings?.defaultTaxLabel || 'GST')
        : null;
      const taxAmountPaise = taxEnabled ? Math.round((subtotalPaise * taxRateBps) / 10000) : 0;
      const totalAmountPaise = subtotalPaise + taxAmountPaise;

      const due = new Date(dto.dueDate);
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const now = new Date();

      const record = {
        id,
        invoiceNumber,
        clientId: dto.clientId,
        projectId: dto.projectId ?? null,
        invoiceDate: new Date(dto.invoiceDate),
        dueDate: due,
        serviceSummary: dto.serviceSummary?.trim() || null,
        subtotalPaise,
        taxEnabled,
        taxLabel,
        taxRateBps,
        taxAmountPaise,
        totalAmountPaise,
        amountPaidPaise: 0,
        balanceDuePaise: totalAmountPaise,
        status: due < today ? InvoiceStatus.OVERDUE : InvoiceStatus.ISSUED,
        paymentTerms: dto.paymentTerms?.trim() || String(settings?.defaultPayTerms || '') || null,
        notes: dto.notes?.trim() || null,
        items: computedItems,
        createdById: actor.id,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(db.collection('invoices').doc(String(id)), record);

      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'INVOICE_CREATED',
          entityType: 'invoice',
          entityId: id,
          summary: `Created invoice ${invoiceNumber} (₹${paiseToRupees(totalAmountPaise).toFixed(2)}) for ${clientData.name}`,
          afterData: record,
          ipAddress: ip,
        },
        tx,
      );

      return {
        ...this.hydrateInvoice(record),
        client: clientData,
      };
    });
  }

  async cancel(id: number, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;
    const ref = db.collection('invoices').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Invoice not found');

    const existing = serializeDoc(snap.data()!);
    if (Number(existing.amountPaidPaise || 0) > 0) {
      throw new BadRequestException('Reverse linked payments before cancelling this invoice');
    }

    const updates = {
      status: InvoiceStatus.CANCELLED,
      balanceDuePaise: 0,
      updatedAt: new Date(),
    };
    await ref.update(updates);
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'INVOICE_CANCELLED',
      entityType: 'invoice',
      entityId: id,
      summary: `Cancelled invoice ${existing.invoiceNumber}`,
      beforeData: existing,
      afterData: { ...existing, ...updates },
      ipAddress: ip,
    });
    return this.hydrateInvoice({ ...existing, ...updates });
  }

  async generatePdfBuffer(id: number): Promise<{ filename: string; buffer: Buffer }> {
    const invoice = await this.findOne(id);
    const company = invoice.companySettings as Record<string, unknown> | null;
    const client = invoice.client as Record<string, unknown> | null;
    const project = invoice.project as Record<string, unknown> | null;

    const formatInr = (val: unknown) =>
      `INR ${toMoney(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));

    const done = new Promise<Buffer>((resolve) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
    });

    doc
      .fillColor('#0A0A0B')
      .fontSize(18)
      .font('Helvetica-Bold')
      .text(String(company?.companyName || 'Vision Breath Solutions Pvt. Ltd.'));
    doc
      .fontSize(9)
      .font('Helvetica')
      .fillColor('#52525B')
      .text(String(company?.addressLine1 || 'Pathuru Cross Road, Kunchanapalli'))
      .text(String(company?.addressLine2 || 'Vijayawada, Andhra Pradesh, India'))
      .text(
        `${company?.email || 'contact@visionbreathsolutions.com'}  |  ${company?.phone || '+91 9963416422'}`,
      );
    if (company?.gstRegistered && company?.gstin) {
      doc.text(`GSTIN: ${company.gstin}`);
    }

    doc.moveUp(4);
    doc.fontSize(20).font('Helvetica-Bold').fillColor('#4F46E5').text('INVOICE', { align: 'right' });
    doc
      .fontSize(10)
      .font('Helvetica')
      .fillColor('#18181B')
      .text(String(invoice.invoiceNumber), { align: 'right' })
      .text(`Date: ${toDate(invoice.invoiceDate).toISOString().slice(0, 10)}`, { align: 'right' })
      .text(`Due: ${toDate(invoice.dueDate).toISOString().slice(0, 10)}`, { align: 'right' })
      .text(`Status: ${invoice.status}`, { align: 'right' });

    doc.moveDown(2);
    doc.strokeColor('#E4E4E7').lineWidth(1).moveTo(48, doc.y).lineTo(547, doc.y).stroke();
    doc.moveDown(1);

    doc.fontSize(9).font('Helvetica-Bold').fillColor('#71717A').text('BILL TO');
    doc.fontSize(11).font('Helvetica-Bold').fillColor('#0A0A0B').text(String(client?.name || ''));
    doc
      .fontSize(9.5)
      .font('Helvetica')
      .fillColor('#3F3F46')
      .text(`Attn: ${client?.contactPerson || ''}`)
      .text(String(client?.address || ''))
      .text([client?.email, client?.phone].filter(Boolean).join('  |  '));

    if (project) {
      doc.moveDown(0.5);
      doc
        .fontSize(9)
        .font('Helvetica-Bold')
        .fillColor('#52525B')
        .text(`Project: ${project.projectCode} — ${project.title}`);
    }

    doc.moveDown(1.5);

    const yStart = doc.y;
    doc.rect(48, yStart, 499, 24).fill('#F4F4F5');
    doc.fillColor('#18181B').fontSize(9).font('Helvetica-Bold');
    doc.text('Description', 56, yStart + 7, { width: 260 });
    doc.text('Qty', 320, yStart + 7, { width: 45, align: 'right' });
    doc.text('Unit Price', 370, yStart + 7, { width: 85, align: 'right' });
    doc.text('Total', 460, yStart + 7, { width: 80, align: 'right' });

    let y = yStart + 32;
    doc.font('Helvetica').fontSize(9.5).fillColor('#27272A');
    for (const item of invoice.items) {
      doc.text(String(item.description), 56, y, { width: 260 });
      doc.text(String(Number(item.quantity)), 320, y, { width: 45, align: 'right' });
      doc.text(formatInr(item.unitPrice), 370, y, { width: 85, align: 'right' });
      doc.text(formatInr(item.lineTotal), 460, y, { width: 80, align: 'right' });
      y += 22;
      doc.strokeColor('#ECECEF').lineWidth(0.5).moveTo(48, y - 4).lineTo(547, y - 4).stroke();
    }

    y += 12;
    const summaryRow = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9.5).fillColor('#18181B');
      doc.text(label, 350, y, { width: 105, align: 'right' });
      doc.text(value, 460, y, { width: 80, align: 'right' });
      y += 18;
    };

    summaryRow('Subtotal', formatInr(invoice.subtotal));
    if (invoice.taxEnabled) {
      summaryRow(`${invoice.taxLabel || 'GST'} (${Number(invoice.taxRatePercent)}%)`, formatInr(invoice.taxAmount));
    }
    summaryRow('Total', formatInr(invoice.totalAmount), true);
    summaryRow('Amount Paid', formatInr(invoice.amountPaid));
    summaryRow('Balance Due', formatInr(invoice.balanceDue), true);

    doc.moveDown(2);
    if (invoice.paymentTerms) {
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#52525B').text('PAYMENT TERMS', 48);
      doc.font('Helvetica').fontSize(9).fillColor('#3F3F46').text(String(invoice.paymentTerms), 48, doc.y + 4, { width: 499 });
    }
    if (company?.bankDetails) {
      doc.moveDown(1);
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#52525B').text('BANK / PAYMENT DETAILS', 48);
      doc.font('Helvetica').fontSize(9).fillColor('#3F3F46').text(String(company.bankDetails), 48, doc.y + 4, { width: 499 });
    }

    doc.end();
    const buffer = await done;
    return { filename: `${invoice.invoiceNumber}.pdf`, buffer };
  }
}
