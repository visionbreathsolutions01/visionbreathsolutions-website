import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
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

    const NAVY = '#0B2A7B';
    const TINT = '#EEF2FA';
    const BORDER = '#CBD5E1';
    const TEXT_DARK = '#111827';
    const TEXT_MUTED = '#64748B';

    const formatInr = (val: unknown) =>
      `INR ${toMoney(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const formatLongDate = (val: unknown) => {
      const d = toDate(val);
      return d.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      });
    };

    const companyName = String(company?.companyName || 'Vision Breath Solutions Pvt. Ltd.');
    const companyEmail = String(company?.email || 'contact@visionbreathsolutions.com');
    const companyPhone = String(company?.phone || '+91 9963416422');
    const companyWebsite = 'visionbreathsolutions.com';

    const pageLeft = 48;
    const pageRight = 547;
    const contentWidth = pageRight - pageLeft; // 499

    const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));

    const done = new Promise<Buffer>((resolve) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
    });

    // Helper: draw footer matching proposal design
    const drawFooter = (pageNum: number, totalPages: number) => {
      const prevBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;

      const footerRuleY = 778;
      doc
        .strokeColor(NAVY)
        .lineWidth(1)
        .moveTo(pageLeft, footerRuleY)
        .lineTo(pageRight, footerRuleY)
        .stroke();

      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(NAVY)
        .text(companyName, pageLeft, footerRuleY + 7, { lineBreak: false });

      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(TEXT_MUTED)
        .text(`Page ${pageNum} of ${totalPages}`, pageRight - 80, footerRuleY + 7, {
          width: 80,
          align: 'right',
          lineBreak: false,
        });

      const footerMeta = [
        companyPhone,
        companyEmail,
        companyWebsite,
        client?.name ? `Invoice for ${String(client.name)}` : '',
      ]
        .filter(Boolean)
        .join('  |  ');

      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(TEXT_MUTED)
        .text(footerMeta, pageLeft, footerRuleY + 19, {
          width: contentWidth,
          lineBreak: false,
        });

      doc.page.margins.bottom = prevBottom;
    };

    // --- Centered Logo ---
    const logoCandidates = [
      path.resolve(__dirname, '../../assets/vbs-logo.png'),
      path.resolve(process.cwd(), 'assets/vbs-logo.png'),
      path.resolve(process.cwd(), 'backend/assets/vbs-logo.png'),
      path.resolve(process.cwd(), 'src/assests/vbs-logo.png'),
    ];
    const logoPath = logoCandidates.find((p) => fs.existsSync(p));

    let cursorY = 36;
    if (logoPath) {
      const logoWidth = 128;
      const logoX = pageLeft + (contentWidth - logoWidth) / 2;
      doc.image(logoPath, logoX, cursorY, { width: logoWidth });
      cursorY += 72;
    }

    // --- Main Title ---
    const docTitle = invoice.taxEnabled ? 'TAX INVOICE' : 'INVOICE';
    doc
      .font('Helvetica-Bold')
      .fontSize(15.5)
      .fillColor(NAVY)
      .text(companyName.toUpperCase(), pageLeft, cursorY, {
        width: contentWidth,
        align: 'center',
      });
    cursorY = doc.y + 3;

    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor(NAVY)
      .text(docTitle, pageLeft, cursorY, {
        width: contentWidth,
        align: 'center',
      });
    cursorY = doc.y + 8;

    // Thick Navy divider rule beneath title
    doc
      .strokeColor(NAVY)
      .lineWidth(1.75)
      .moveTo(pageLeft, cursorY)
      .lineTo(pageRight, cursorY)
      .stroke();
    cursorY += 14;

    // --- Key-Value Metadata & Billing Table ---
    const labelColW = 145;
    const valueColW = contentWidth - labelColW;

    const billToLines = [
      String(client?.name || ''),
      client?.contactPerson ? `Attn: ${String(client.contactPerson)}` : '',
      client?.address ? String(client.address) : '',
      [client?.email, client?.phone].filter(Boolean).join('  |  '),
    ].filter(Boolean);

    const metaRows: Array<{ label: string; value: string }> = [
      { label: 'Invoice Number', value: String(invoice.invoiceNumber) },
      { label: 'Invoice Date', value: formatLongDate(invoice.invoiceDate) },
      { label: 'Due Date', value: formatLongDate(invoice.dueDate) },
      { label: 'Status', value: String(invoice.status) },
      { label: 'Billed To', value: billToLines.join('\n') },
    ];
    if (project) {
      metaRows.push({
        label: 'Project',
        value: `${String(project.projectCode)} — ${String(project.title)}`,
      });
    }
    if (company?.gstRegistered && company?.gstin) {
      metaRows.push({ label: 'GSTIN', value: String(company.gstin) });
    }

    for (const row of metaRows) {
      doc.font('Helvetica').fontSize(9.5);
      const valHeight = doc.heightOfString(row.value, { width: valueColW - 20 });
      const rowH = Math.max(24, valHeight + 12);

      // Left label cell
      doc.rect(pageLeft, cursorY, labelColW, rowH).fillAndStroke(TINT, BORDER);
      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor(TEXT_DARK)
        .text(row.label, pageLeft + 10, cursorY + 7, { width: labelColW - 20 });

      // Right value cell
      doc.rect(pageLeft + labelColW, cursorY, valueColW, rowH).fillAndStroke('#FFFFFF', BORDER);
      doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor(TEXT_DARK)
        .text(row.value, pageLeft + labelColW + 10, cursorY + 7, { width: valueColW - 20 });

      cursorY += rowH;
    }

    cursorY += 22;

    // --- Section Heading Helper ---
    const drawSectionHeading = (title: string) => {
      if (cursorY > 680) {
        doc.addPage();
        cursorY = 52;
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(12.5)
        .fillColor(NAVY)
        .text(title, pageLeft, cursorY);
      cursorY = doc.y + 4;
      doc
        .strokeColor(BORDER)
        .lineWidth(0.75)
        .moveTo(pageLeft, cursorY)
        .lineTo(pageRight, cursorY)
        .stroke();
      cursorY += 12;
    };

    // --- Section 1: Invoice Line Items ---
    drawSectionHeading('1. Invoice Summary & Line Items');

    const descW = 249;
    const qtyW = 50;
    const unitW = 100;
    const totalW = 100;

    // Table Header (Solid Navy)
    const headerH = 26;
    doc.rect(pageLeft, cursorY, contentWidth, headerH).fillAndStroke(NAVY, NAVY);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#FFFFFF');
    doc.text('Description', pageLeft + 10, cursorY + 8, { width: descW - 14 });
    doc.text('Qty', pageLeft + descW, cursorY + 8, { width: qtyW - 8, align: 'right' });
    doc.text('Unit Price', pageLeft + descW + qtyW, cursorY + 8, { width: unitW - 10, align: 'right' });
    doc.text('Amount (INR)', pageLeft + descW + qtyW + unitW, cursorY + 8, {
      width: totalW - 10,
      align: 'right',
    });
    cursorY += headerH;

    // Line Item Rows
    for (const item of invoice.items) {
      const descText = String(item.description || '');
      doc.font('Helvetica').fontSize(9.5);
      const descH = doc.heightOfString(descText, { width: descW - 18 });
      const rowH = Math.max(24, descH + 12);

      if (cursorY + rowH > 740) {
        doc.addPage();
        cursorY = 52;
      }

      doc.rect(pageLeft, cursorY, contentWidth, rowH).fillAndStroke('#FFFFFF', BORDER);
      doc.font('Helvetica').fontSize(9.5).fillColor(TEXT_DARK);
      doc.text(descText, pageLeft + 10, cursorY + 7, { width: descW - 18 });
      doc.text(String(Number(item.quantity)), pageLeft + descW, cursorY + 7, {
        width: qtyW - 8,
        align: 'right',
      });
      doc.text(formatInr(item.unitPrice), pageLeft + descW + qtyW, cursorY + 7, {
        width: unitW - 10,
        align: 'right',
      });
      doc.text(formatInr(item.lineTotal), pageLeft + descW + qtyW + unitW, cursorY + 7, {
        width: totalW - 10,
        align: 'right',
      });

      // Vertical column dividers
      doc
        .strokeColor(BORDER)
        .lineWidth(0.5)
        .moveTo(pageLeft + descW, cursorY)
        .lineTo(pageLeft + descW, cursorY + rowH)
        .moveTo(pageLeft + descW + qtyW, cursorY)
        .lineTo(pageLeft + descW + qtyW, cursorY + rowH)
        .moveTo(pageLeft + descW + qtyW + unitW, cursorY)
        .lineTo(pageLeft + descW + qtyW + unitW, cursorY + rowH)
        .stroke();

      cursorY += rowH;
    }

    // Summary Rows inside the table
    const summaryRow = (label: string, value: string, highlight = false, bold = false) => {
      const rowH = 24;
      if (cursorY + rowH > 740) {
        doc.addPage();
        cursorY = 52;
      }
      const bg = highlight ? TINT : '#FFFFFF';
      doc.rect(pageLeft, cursorY, contentWidth, rowH).fillAndStroke(bg, BORDER);
      doc
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(9.5)
        .fillColor(bold ? NAVY : TEXT_DARK);
      doc.text(label, pageLeft + 10, cursorY + 7, { width: descW + qtyW + unitW - 18 });
      doc.text(value, pageLeft + descW + qtyW + unitW, cursorY + 7, {
        width: totalW - 10,
        align: 'right',
      });
      doc
        .strokeColor(BORDER)
        .lineWidth(0.5)
        .moveTo(pageLeft + descW + qtyW + unitW, cursorY)
        .lineTo(pageLeft + descW + qtyW + unitW, cursorY + rowH)
        .stroke();
      cursorY += rowH;
    };

    summaryRow('Subtotal', formatInr(invoice.subtotal));
    if (invoice.taxEnabled) {
      summaryRow(
        `${invoice.taxLabel || 'GST'} (${Number(invoice.taxRatePercent)}%)`,
        formatInr(invoice.taxAmount),
      );
    }
    summaryRow('Total Amount', formatInr(invoice.totalAmount), true, true);
    summaryRow('Amount Paid', formatInr(invoice.amountPaid));
    summaryRow('Balance Due', formatInr(invoice.balanceDue), true, true);

    cursorY += 20;

    // --- Section 2: Payment Terms ---
    let sectionNum = 2;
    if (invoice.paymentTerms) {
      drawSectionHeading(`${sectionNum}. Payment Terms`);
      sectionNum += 1;
      doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor(TEXT_DARK)
        .text(String(invoice.paymentTerms), pageLeft, cursorY, { width: contentWidth });
      cursorY = doc.y + 18;
    }

    // --- Section 3: Bank / Payment Details ---
    if (company?.bankDetails) {
      drawSectionHeading(`${sectionNum}. Bank / Payment Details`);
      sectionNum += 1;
      doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor(TEXT_DARK)
        .text(String(company.bankDetails), pageLeft, cursorY, { width: contentWidth });
      cursorY = doc.y + 18;
    }

    // --- Notes ---
    if (invoice.notes) {
      drawSectionHeading(`${sectionNum}. Notes`);
      doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor(TEXT_DARK)
        .text(String(invoice.notes), pageLeft, cursorY, { width: contentWidth });
      cursorY = doc.y + 18;
    }

    // --- Render Footer on all pages ---
    const pageRange = doc.bufferedPageRange();
    for (let i = 0; i < pageRange.count; i += 1) {
      doc.switchToPage(pageRange.start + i);
      drawFooter(i + 1, pageRange.count);
    }

    doc.end();
    const buffer = await done;
    return { filename: `${invoice.invoiceNumber}.pdf`, buffer };
  }
}
