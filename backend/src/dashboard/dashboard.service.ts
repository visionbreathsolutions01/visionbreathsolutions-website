import { Injectable } from '@nestjs/common';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { InvoiceStatus, PaymentEntryType } from '../common/types/domain.enums';
import { DatePreset, resolveDateRange } from '../common/utils/date.util';
import { serializeDoc, toDate } from '../common/utils/firestore.util';
import { paiseToRupees } from '../common/utils/money.util';

@Injectable()
export class DashboardService {
  private readonly cache = new Map<string, { expiresAt: number; payload: unknown }>();
  private readonly cacheTtlMs = 30_000;

  constructor(private readonly firebase: FirebaseService) {}

  private monthKey(d: Date): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
    }).format(d);
  }

  async getOverview(
    user: AuthUser,
    preset: DatePreset = 'this_fy',
    from?: string,
    to?: string,
    forceRefresh = false,
  ) {
    const cacheKey = `${user.id}:${user.roleCode}:${preset}:${from || ''}:${to || ''}`;
    if (!forceRefresh) {
      const hit = this.cache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        return hit.payload;
      }
    }
    const canSeeFinancials =
      user.roleCode === 'SUPER_ADMIN' || user.permissions.includes('dashboard.financials');
    const canSeeAllProjects =
      user.roleCode === 'SUPER_ADMIN' || user.permissions.includes('projects.read_all');
    const canSeeAmc = user.roleCode === 'SUPER_ADMIN' || user.permissions.includes('amc.read');
    const canSeeActivities =
      user.roleCode === 'SUPER_ADMIN' || user.permissions.includes('activity.read');

    const { start, end, label } = resolveDateRange(preset, from, to);
    const db = this.firebase.db;

    const projectQuery = canSeeAllProjects
      ? db.collection('projects').limit(500)
      : db
          .collection('projects')
          .where('memberIds', 'array-contains', user.id)
          .limit(300);

    const buildRangeQuery = (collection: string, dateField: string) => {
      let q: FirebaseFirestore.Query = db.collection(collection);
      if (start) q = q.where(dateField, '>=', start);
      if (end) q = q.where(dateField, '<=', end);
      return q.orderBy(dateField, 'desc').limit(500).get();
    };

    const [
      clientsSnap,
      projectsSnap,
      servicesSnap,
      allProjectPaymentsSnap,
      rangePaymentsSnap,
      rangeAmcPaymentsSnap,
      rangeInvoicesSnap,
      amcContractsSnap,
      rangeExpensesSnap,
      recentActivitiesSnap,
      usersSnap,
    ] = await Promise.all([
      db.collection('clients').orderBy('createdAt', 'desc').limit(400).get(),
      projectQuery.get(),
      db.collection('services').limit(50).get(),
      db.collection('payments').limit(500).get(),
      canSeeFinancials ? buildRangeQuery('payments', 'paymentDate') : Promise.resolve(null),
      canSeeFinancials ? buildRangeQuery('amc_payments', 'paymentDate') : Promise.resolve(null),
      canSeeFinancials ? buildRangeQuery('invoices', 'invoiceDate') : Promise.resolve(null),
      db.collection('amc_contracts').orderBy('endDate', 'asc').limit(300).get(),
      canSeeFinancials ? buildRangeQuery('expenses', 'expenseDate') : Promise.resolve(null),
      db.collection('activity_logs').orderBy('createdAt', 'desc').limit(8).get(),
      db.collection('users').limit(50).get(),
    ]);

    const clientMap = new Map<number, Record<string, unknown>>();
    const clients = clientsSnap.docs
      .map((d) => serializeDoc(d.data()))
      .filter((c) => !c.isArchived);
    for (const c of clients) {
      clientMap.set(Number(c.id), c);
    }

    const serviceMap = new Map<number, string>();
    for (const s of servicesSnap.docs) {
      const sd = s.data();
      serviceMap.set(Number(sd.id), String(sd.name));
    }
    const userMap = new Map<number, string>();
    for (const u of usersSnap.docs) {
      const ud = u.data();
      userMap.set(Number(ud.id), String(ud.name));
    }

    const paymentsByProjectPaise = new Map<number, number>();
    for (const p of allProjectPaymentsSnap.docs) {
      const pd = p.data();
      const pid = Number(pd.projectId);
      if (!pid) continue;
      const amt = Number(pd.amountPaise || 0);
      const delta = pd.entryType === PaymentEntryType.REVERSAL ? -amt : amt;
      paymentsByProjectPaise.set(pid, (paymentsByProjectPaise.get(pid) ?? 0) + delta);
    }

    const projectById = new Map<number, Record<string, unknown>>();
    const projects: Array<Record<string, any>> = projectsSnap.docs
      .map((d): Record<string, any> => serializeDoc(d.data()))
      .filter((p) => !p.isArchived)
      .map((p): Record<string, any> => {
        projectById.set(Number(p.id), p);
        return {
          ...p,
          service: { name: serviceMap.get(Number(p.serviceId)) || 'Other' },
          client: clientMap.get(Number(p.clientId)) || { id: p.clientId, name: 'Client', clientCode: '' },
        };
      });

    const nonCancelledProjects = projects.filter((p) => p.status !== 'CANCELLED');
    const projectsInRange =
      start || end
        ? nonCancelledProjects.filter((p) => {
            const refDate = toDate(p.startDate ?? p.createdAt);
            return (!start || refDate >= start) && (!end || refDate <= end);
          })
        : nonCancelledProjects;

    const totalContractedPaise = projectsInRange.reduce(
      (a, p) => a + Number(p.projectValuePaise || 0),
      0,
    );

    const invoices = rangeInvoicesSnap
      ? rangeInvoicesSnap.docs
          .map((d) => serializeDoc(d.data()))
          .filter((i) => i.status !== InvoiceStatus.CANCELLED)
      : [];

    const totalInvoicedPaise = invoices
      .filter((i) => i.status !== InvoiceStatus.DRAFT)
      .reduce((a, i) => a + Number(i.totalAmountPaise || 0), 0);

    const payments = rangePaymentsSnap
      ? rangePaymentsSnap.docs.map((d) => serializeDoc(d.data()))
      : [];
    const amcPayments = rangeAmcPaymentsSnap
      ? rangeAmcPaymentsSnap.docs.map((d) => serializeDoc(d.data()))
      : [];
    const expenses = rangeExpensesSnap
      ? rangeExpensesSnap.docs.map((d) => serializeDoc(d.data()))
      : [];

    const projectCollectionsPaise = payments.reduce((a, p) => {
      const amt = Number(p.amountPaise || 0);
      return p.entryType === PaymentEntryType.REVERSAL ? a - amt : a + amt;
    }, 0);
    const amcRevenuePaise = amcPayments.reduce((a, p) => a + Number(p.amountPaise || 0), 0);
    const totalPaymentsCollectedPaise = projectCollectionsPaise + amcRevenuePaise;
    const totalExpensesPaise = expenses.reduce((a, e) => a + Number(e.amountPaise || 0), 0);
    const netOperatingResultPaise = totalPaymentsCollectedPaise - totalExpensesPaise;

    const pendingProjectReceivables = nonCancelledProjects
      .map((p) => {
        const valPaise = Number(p.projectValuePaise || 0);
        const colPaise = paymentsByProjectPaise.get(Number(p.id)) ?? 0;
        const outstandingPaise = Math.max(0, valPaise - colPaise);
        return {
          id: Number(p.id),
          projectCode: p.projectCode,
          title: p.title,
          clientName: (p.client as { name?: string })?.name || '',
          projectValue: paiseToRupees(valPaise),
          collected: paiseToRupees(colPaise),
          outstanding: paiseToRupees(outstandingPaise),
          _outstandingPaise: outstandingPaise,
        };
      })
      .filter((p) => p._outstandingPaise > 0);

    const outstandingReceivablesPaise = pendingProjectReceivables.reduce(
      (a, p) => a + p._outstandingPaise,
      0,
    );

    const amcContracts: Array<Record<string, any>> = amcContractsSnap.docs.map((d): Record<string, any> => {
      const a = serializeDoc(d.data());
      return {
        ...a,
        id: Number(a.id),
        amount: paiseToRupees(a.amountPaise),
        client: clientMap.get(Number(a.clientId)) || { id: a.clientId, name: 'Client' },
      };
    });

    const amcById = new Map(amcContracts.map((a) => [a.id, a]));

    // Charts (aggregated in paise, emitted in INR)
    const monthlyRevMap = new Map<
      string,
      { month: string; projectPaise: number; amcPaise: number; expensePaise: number }
    >();
    const ensureMonth = (m: string) => {
      if (!monthlyRevMap.has(m)) {
        monthlyRevMap.set(m, { month: m, projectPaise: 0, amcPaise: 0, expensePaise: 0 });
      }
      return monthlyRevMap.get(m)!;
    };
    for (const p of payments) {
      const row = ensureMonth(this.monthKey(toDate(p.paymentDate)));
      const amt = Number(p.amountPaise || 0);
      row.projectPaise += p.entryType === PaymentEntryType.REVERSAL ? -amt : amt;
    }
    for (const a of amcPayments) {
      ensureMonth(this.monthKey(toDate(a.paymentDate))).amcPaise += Number(a.amountPaise || 0);
    }
    for (const e of expenses) {
      ensureMonth(this.monthKey(toDate(e.expenseDate))).expensePaise += Number(e.amountPaise || 0);
    }
    const monthlySeries = Array.from(monthlyRevMap.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((r) => ({
        month: r.month,
        projectCollections: paiseToRupees(r.projectPaise),
        amcRevenue: paiseToRupees(r.amcPaise),
        expenses: paiseToRupees(r.expensePaise),
      }));

    const serviceRevPaise = new Map<string, number>();
    for (const p of payments) {
      const proj = p.projectId ? projectById.get(Number(p.projectId)) : null;
      const svcName = proj ? serviceMap.get(Number(proj.serviceId)) || 'Other' : 'Other / Retainer';
      const amt = p.entryType === PaymentEntryType.REVERSAL ? -Number(p.amountPaise || 0) : Number(p.amountPaise || 0);
      serviceRevPaise.set(svcName, (serviceRevPaise.get(svcName) ?? 0) + amt);
    }
    if (amcRevenuePaise > 0) {
      serviceRevPaise.set('AMC Contracts', amcRevenuePaise);
    }

    const projectStatusCounts = new Map<string, number>();
    for (const p of projects) {
      const st = String(p.status);
      projectStatusCounts.set(st, (projectStatusCounts.get(st) ?? 0) + 1);
    }

    const clientAcqMap = new Map<string, number>();
    for (const c of clients) {
      const ob = toDate(c.onboardingDate);
      if (start && ob < start) continue;
      if (end && ob > end) continue;
      const m = this.monthKey(ob);
      clientAcqMap.set(m, (clientAcqMap.get(m) ?? 0) + 1);
    }

    const expenseByCatPaise = new Map<string, number>();
    for (const e of expenses) {
      const cat = String(e.category);
      expenseByCatPaise.set(cat, (expenseByCatPaise.get(cat) ?? 0) + Number(e.amountPaise || 0));
    }

    const amcStatusCounts = new Map<string, number>();
    for (const a of amcContracts) {
      const st = String(a.status);
      amcStatusCounts.set(st, (amcStatusCounts.get(st) ?? 0) + 1);
    }

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const in30Days = new Date(today.getTime() + 30 * 86400000);

    const overdueInvoices = canSeeFinancials
      ? (
          await db
            .collection('invoices')
            .where('dueDate', '<', today)
            .orderBy('dueDate', 'asc')
            .limit(50)
            .get()
        ).docs
          .map((d) => serializeDoc(d.data()))
          .filter(
            (i) =>
              [InvoiceStatus.OVERDUE, InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID].includes(
                i.status as InvoiceStatus,
              ) && Number(i.balanceDuePaise || 0) > 0,
          )
          .slice(0, 6)
          .map((i) => ({
            ...i,
            id: Number(i.id),
            balanceDue: paiseToRupees(i.balanceDuePaise),
            client: clientMap.get(Number(i.clientId)) || { name: 'Client' },
          }))
      : [];

    const upcomingDeadlines = projects
      .filter(
        (p) =>
          ['CONFIRMED', 'IN_PROGRESS', 'CLIENT_REVIEW'].includes(String(p.status)) &&
          p.expectedDeliveryDate &&
          toDate(p.expectedDeliveryDate) <= in30Days,
      )
      .sort(
        (a, b) => toDate(a.expectedDeliveryDate).getTime() - toDate(b.expectedDeliveryDate).getTime(),
      )
      .slice(0, 6);

    const upcomingAmcRenewals = canSeeAmc
      ? amcContracts
          .filter(
            (a) =>
              ['EXPIRING_SOON', 'PAYMENT_DUE', 'OVERDUE', 'ACTIVE'].includes(String(a.status)) &&
              toDate(a.endDate) <= in30Days,
          )
          .slice(0, 6)
      : [];

    const recentTransactions = canSeeFinancials
      ? [
          ...payments.slice(0, 6).map((p) => ({
            id: `pay-${p.id}`,
            code: p.paymentCode,
            type: p.entryType === PaymentEntryType.REVERSAL ? 'REVERSAL' : 'PROJECT_PAYMENT',
            party: (clientMap.get(Number(p.clientId))?.name as string) || 'Client',
            amount: paiseToRupees(
              p.entryType === PaymentEntryType.REVERSAL ? -Number(p.amountPaise || 0) : Number(p.amountPaise || 0),
            ),
            date: p.paymentDate,
            method: p.paymentMethod,
          })),
          ...amcPayments.slice(0, 4).map((a) => {
            const amc = amcById.get(Number(a.amcContractId));
            return {
              id: `amc-${a.id}`,
              code: a.paymentCode,
              type: 'AMC_PAYMENT',
              party: (amc?.client as { name?: string })?.name || 'Client',
              amount: paiseToRupees(a.amountPaise),
              date: a.paymentDate,
              method: a.paymentMethod,
            };
          }),
        ]
          .sort((a, b) => toDate(b.date).getTime() - toDate(a.date).getTime())
          .slice(0, 8)
      : [];

    const recentProjects = [...projects]
      .sort((a, b) => toDate(b.updatedAt).getTime() - toDate(a.updatedAt).getTime())
      .slice(0, 5);

    const recentActivities = canSeeActivities
      ? recentActivitiesSnap.docs.map((d) => {
          const ad = serializeDoc(d.data());
          return {
            id: d.id,
            ...ad,
            user: ad.userId ? { name: userMap.get(Number(ad.userId)) || ad.userName || 'User' } : null,
          };
        })
      : [];

    const payload = {
      range: { preset, label, timezone: 'Asia/Kolkata', currency: 'INR' },
      canSeeFinancials,
      metrics: {
        totalClients: clients.length,
        activeClients: clients.filter((c) => c.status === 'ACTIVE').length,
        totalProjects: projects.length,
        activeProjects: projects.filter((p) =>
          ['CONFIRMED', 'IN_PROGRESS', 'CLIENT_REVIEW'].includes(String(p.status)),
        ).length,
        completedProjects: projects.filter((p) => ['COMPLETED', 'CLOSED'].includes(String(p.status))).length,
        projectsOnHold: projects.filter((p) => p.status === 'ON_HOLD').length,
        activeAmcContracts: amcContracts.filter((a) =>
          ['ACTIVE', 'EXPIRING_SOON', 'PAYMENT_DUE', 'OVERDUE'].includes(String(a.status)),
        ).length,
        ...(canSeeFinancials
          ? {
              totalContractedProjectValue: paiseToRupees(totalContractedPaise),
              totalInvoicedRevenue: paiseToRupees(totalInvoicedPaise),
              totalPaymentsCollected: paiseToRupees(totalPaymentsCollectedPaise),
              projectCollections: paiseToRupees(projectCollectionsPaise),
              amcRevenue: paiseToRupees(amcRevenuePaise),
              outstandingReceivables: paiseToRupees(outstandingReceivablesPaise),
              totalCompanyExpenses: paiseToRupees(totalExpensesPaise),
              netOperatingResult: paiseToRupees(netOperatingResultPaise),
            }
          : {}),
      },
      charts: {
        monthlyRevenue: monthlySeries,
        revenueByService: Array.from(serviceRevPaise.entries()).map(([name, p]) => ({
          name,
          value: paiseToRupees(p),
        })),
        projectStatusDistribution: Array.from(projectStatusCounts.entries()).map(([status, count]) => ({
          status,
          count,
        })),
        clientAcquisition: Array.from(clientAcqMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, count]) => ({ month, count })),
        amcRenewalOverview: canSeeAmc
          ? Array.from(amcStatusCounts.entries()).map(([status, count]) => ({
              status,
              count,
            }))
          : [],
        expenseBreakdown: Array.from(expenseByCatPaise.entries()).map(([category, p]) => ({
          category,
          amount: paiseToRupees(p),
        })),
      },
      sections: {
        recentClients: clients.slice(0, 5),
        recentProjects,
        pendingPayments: canSeeFinancials
          ? pendingProjectReceivables.slice(0, 6).map(({ _outstandingPaise, ...rest }) => rest)
          : [],
        upcomingAmcRenewals,
        overdueInvoices,
        upcomingDeadlines,
        recentTransactions,
        recentActivities,
      },
    };

    this.cache.set(cacheKey, {
      expiresAt: Date.now() + this.cacheTtlMs,
      payload,
    });
    return payload;
  }
}
