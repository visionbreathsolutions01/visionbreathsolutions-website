import { Injectable } from '@nestjs/common';
import { FirebaseService } from '../common/firebase/firebase.service';
import { InvoiceStatus, PaymentEntryType } from '../common/types/domain.enums';
import { DatePreset, getIndianFyLabel, resolveDateRange } from '../common/utils/date.util';
import { serializeDoc, toDate } from '../common/utils/firestore.util';
import { paiseToRupees } from '../common/utils/money.util';

@Injectable()
export class ReportsService {
  constructor(private readonly firebase: FirebaseService) {}

  async generateSummary(preset: DatePreset = 'this_fy', from?: string, to?: string) {
    const { start, end, label } = resolveDateRange(preset, from, to);
    const db = this.firebase.db;

    const rangeSnap = (collection: string, dateField: string) => {
      let q: FirebaseFirestore.Query = db.collection(collection);
      if (start) q = q.where(dateField, '>=', start);
      if (end) q = q.where(dateField, '<=', end);
      return q.orderBy(dateField, 'asc').limit(500).get();
    };

    const [
      paymentsSnap,
      amcPaymentsSnap,
      invoicesSnap,
      expensesSnap,
      clientsRangeSnap,
      allClientsSnap,
      projectsSnap,
      allPaymentsSnap,
      servicesSnap,
      amcsSnap,
      usersSnap,
      tasksSnap,
    ] = await Promise.all([
      rangeSnap('payments', 'paymentDate'),
      rangeSnap('amc_payments', 'paymentDate'),
      rangeSnap('invoices', 'invoiceDate'),
      rangeSnap('expenses', 'expenseDate'),
      rangeSnap('clients', 'onboardingDate'),
      db.collection('clients').limit(400).get(),
      db.collection('projects').where('isArchived', '==', false).limit(500).get(),
      db.collection('payments').limit(500).get(),
      db.collection('services').limit(50).get(),
      db.collection('amc_contracts').orderBy('endDate', 'asc').limit(300).get(),
      db.collection('users').limit(50).get(),
      db.collection('tasks').limit(500).get(),
    ]);

    const clientNameMap = new Map<number, string>();
    for (const c of allClientsSnap.docs) {
      const d = c.data();
      clientNameMap.set(Number(d.id), String(d.name));
    }
    const serviceNameMap = new Map<number, string>();
    for (const s of servicesSnap.docs) {
      const d = s.data();
      serviceNameMap.set(Number(d.id), String(d.name));
    }

    const payments = paymentsSnap.docs.map((d) => serializeDoc(d.data()));
    const amcPayments = amcPaymentsSnap.docs.map((d) => serializeDoc(d.data()));
    const invoices = invoicesSnap.docs
      .map((d) => serializeDoc(d.data()))
      .filter((i) => i.status !== InvoiceStatus.CANCELLED && i.status !== InvoiceStatus.DRAFT);
    const expenses = expensesSnap.docs.map((d) => serializeDoc(d.data()));
    const clientsInRange = clientsRangeSnap.docs
      .map((d) => serializeDoc(d.data()))
      .filter((c) => !c.isArchived);

    const projectCashPaise = payments.reduce((a, p) => {
      const amt = Number(p.amountPaise || 0);
      return p.entryType === PaymentEntryType.REVERSAL ? a - amt : a + amt;
    }, 0);
    const amcCashPaise = amcPayments.reduce((a, p) => a + Number(p.amountPaise || 0), 0);
    const totalCashPaise = projectCashPaise + amcCashPaise;
    const totalInvoicedPaise = invoices.reduce((a, i) => a + Number(i.totalAmountPaise || 0), 0);
    const totalExpensesPaise = expenses.reduce((a, e) => a + Number(e.amountPaise || 0), 0);
    const netOperatingPaise = totalCashPaise - totalExpensesPaise;

    const fyMap = new Map<
      string,
      { fy: string; cashPaise: number; expensesPaise: number }
    >();
    const monthMap = new Map<
      string,
      { month: string; projPaise: number; amcPaise: number; expPaise: number }
    >();

    const touchFy = (d: Date) => {
      const fy = getIndianFyLabel(d);
      if (!fyMap.has(fy)) fyMap.set(fy, { fy, cashPaise: 0, expensesPaise: 0 });
      return fyMap.get(fy)!;
    };
    const touchMonth = (d: Date) => {
      const m = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
      }).format(d);
      if (!monthMap.has(m)) monthMap.set(m, { month: m, projPaise: 0, amcPaise: 0, expPaise: 0 });
      return monthMap.get(m)!;
    };

    for (const p of payments) {
      const dt = toDate(p.paymentDate);
      const amt = p.entryType === PaymentEntryType.REVERSAL ? -Number(p.amountPaise || 0) : Number(p.amountPaise || 0);
      touchFy(dt).cashPaise += amt;
      touchMonth(dt).projPaise += amt;
    }
    for (const a of amcPayments) {
      const dt = toDate(a.paymentDate);
      const amt = Number(a.amountPaise || 0);
      touchFy(dt).cashPaise += amt;
      touchMonth(dt).amcPaise += amt;
    }
    for (const e of expenses) {
      const dt = toDate(e.expenseDate);
      const amt = Number(e.amountPaise || 0);
      touchFy(dt).expensesPaise += amt;
      touchMonth(dt).expPaise += amt;
    }

    const collectedByProjectPaise = new Map<number, number>();
    for (const p of allPaymentsSnap.docs) {
      const pd = p.data();
      const pid = Number(pd.projectId);
      if (!pid) continue;
      const amt = Number(pd.amountPaise || 0);
      const delta = pd.entryType === PaymentEntryType.REVERSAL ? -amt : amt;
      collectedByProjectPaise.set(pid, (collectedByProjectPaise.get(pid) ?? 0) + delta);
    }

    const projects = projectsSnap.docs
      .map((d) => serializeDoc(d.data()))
      .filter((p) => p.status !== 'CANCELLED');

    const byServiceMap = new Map<
      string,
      { service: string; projects: number; contractedPaise: number; collectedPaise: number }
    >();
    for (const pr of projects) {
      const key = serviceNameMap.get(Number(pr.serviceId)) || 'Other';
      if (!byServiceMap.has(key)) {
        byServiceMap.set(key, { service: key, projects: 0, contractedPaise: 0, collectedPaise: 0 });
      }
      const entry = byServiceMap.get(key)!;
      entry.projects += 1;
      entry.contractedPaise += Number(pr.projectValuePaise || 0);
      entry.collectedPaise += collectedByProjectPaise.get(Number(pr.id)) ?? 0;
    }

    const outstandingProjects = projects
      .map((pr) => {
        const pid = Number(pr.id);
        const contractedPaise = Number(pr.projectValuePaise || 0);
        const collectedPaise = collectedByProjectPaise.get(pid) ?? 0;
        const outstandingPaise = Math.max(0, contractedPaise - collectedPaise);
        return {
          projectCode: pr.projectCode,
          title: pr.title,
          client: clientNameMap.get(Number(pr.clientId)) || 'Client',
          service: serviceNameMap.get(Number(pr.serviceId)) || '',
          status: pr.status,
          contractedValue: paiseToRupees(contractedPaise),
          collected: paiseToRupees(collectedPaise),
          outstanding: paiseToRupees(outstandingPaise),
          _outstandingPaise: outstandingPaise,
        };
      })
      .filter((p) => p._outstandingPaise > 0);

    const totalOutstandingPaise = outstandingProjects.reduce((a, p) => a + p._outstandingPaise, 0);

    const today = new Date();
    const in60Days = new Date(today.getTime() + 60 * 86400000);
    const upcomingAmcs = amcsSnap.docs
      .map((d) => serializeDoc(d.data()))
      .filter(
        (a) =>
          ['ACTIVE', 'EXPIRING_SOON', 'PAYMENT_DUE', 'OVERDUE'].includes(String(a.status)) &&
          toDate(a.endDate) <= in60Days,
      )
      .map((a) => ({
        ...a,
        id: Number(a.id),
        amount: paiseToRupees(a.amountPaise),
        client: { name: clientNameMap.get(Number(a.clientId)) || 'Client' },
      }));

    const tasks = tasksSnap.docs.map((t) => serializeDoc(t.data()));
    const users = usersSnap.docs.map((u) => serializeDoc(u.data()));

    return {
      definitions: {
        cashCollectionsNote:
          'Cash collections reflect actual non-reversed payments received (project + AMC). They are distinct from invoiced amounts and accounting profit.',
        netOperatingNote:
          'Net operating result = Total cash collections minus recorded company expenses for the selected period.',
        financialYearConvention: 'Indian Financial Year (April 1 to March 31, Asia/Kolkata)',
      },
      range: { preset, label },
      headline: {
        projectCashCollected: paiseToRupees(projectCashPaise),
        amcCashCollected: paiseToRupees(amcCashPaise),
        totalCashCollected: paiseToRupees(totalCashPaise),
        totalInvoiced: paiseToRupees(totalInvoicedPaise),
        totalExpenses: paiseToRupees(totalExpensesPaise),
        netOperatingCashResult: paiseToRupees(netOperatingPaise),
        newClientsAcquired: clientsInRange.length,
        totalOutstandingReceivables: paiseToRupees(totalOutstandingPaise),
      },
      monthlyBreakdown: Array.from(monthMap.values())
        .sort((a, b) => a.month.localeCompare(b.month))
        .map((m) => ({
          month: m.month,
          projectCollections: paiseToRupees(m.projPaise),
          amcCollections: paiseToRupees(m.amcPaise),
          expenses: paiseToRupees(m.expPaise),
        })),
      financialYearBreakdown: Array.from(fyMap.values()).map((r) => ({
        fy: r.fy,
        cashCollected: paiseToRupees(r.cashPaise),
        expenses: paiseToRupees(r.expensesPaise),
        netOperatingResult: paiseToRupees(r.cashPaise - r.expensesPaise),
      })),
      byService: Array.from(byServiceMap.values()).map((s) => ({
        service: s.service,
        projects: s.projects,
        contractedValue: paiseToRupees(s.contractedPaise),
        collected: paiseToRupees(s.collectedPaise),
      })),
      outstandingProjects: outstandingProjects.map(({ _outstandingPaise, ...rest }) => rest),
      upcomingAmcs,
      partnerPerformance: users.map((u) => {
        const uid = Number(u.id);
        const uTasks = tasks.filter((t) => Number(t.assignedToId) === uid);
        const uProjects = projects.filter((p) => Number(p.assignedPartnerId) === uid);
        return {
          id: uid,
          name: u.name,
          designation: u.designation,
          assignedProjects: uProjects.length,
          totalTasks: uTasks.length,
          completedTasks: uTasks.filter((t) => t.status === 'COMPLETED').length,
          pendingTasks: uTasks.filter((t) =>
            ['TODO', 'IN_PROGRESS', 'REVIEW'].includes(String(t.status)),
          ).length,
        };
      }),
    };
  }

  async exportSummaryCsv(preset: DatePreset = 'this_fy', from?: string, to?: string) {
    const report = await this.generateSummary(preset, from, to);
    const lines = [
      ['Metric', 'Value (INR / Count)'],
      ['Period', report.range.label],
      ['Project Cash Collected', report.headline.projectCashCollected.toFixed(2)],
      ['AMC Cash Collected', report.headline.amcCashCollected.toFixed(2)],
      ['Total Cash Collected', report.headline.totalCashCollected.toFixed(2)],
      ['Total Invoiced (Excl. Draft/Cancelled)', report.headline.totalInvoiced.toFixed(2)],
      ['Total Company Expenses', report.headline.totalExpenses.toFixed(2)],
      ['Net Operating Result (Cash Collected - Expenses)', report.headline.netOperatingCashResult.toFixed(2)],
      ['Outstanding Project Receivables', report.headline.totalOutstandingReceivables.toFixed(2)],
      ['New Clients Acquired', String(report.headline.newClientsAcquired)],
      [],
      ['Service Category', 'Projects', 'Contracted Value (INR)', 'Collected (INR)'],
      ...report.byService.map((s) => [
        s.service,
        String(s.projects),
        s.contractedValue.toFixed(2),
        s.collected.toFixed(2),
      ]),
    ];
    return lines
      .map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
  }
}
