import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Calendar, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { DATE_PRESETS, formatDateIst, formatDateTimeIst, formatInr } from "../lib/format";
import {
  ErrorState,
  LoadingState,
  PageHeader,
  SimpleBarChart,
  StatCard,
  StatusBadge,
} from "../components/ui/PortalPrimitives";

const DashboardPage = () => {
  const { hasPermission } = useAuth();
  const [preset, setPreset] = useState("this_fy");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ preset });
      if (preset === "custom" && from) qs.set("from", from);
      if (preset === "custom" && to) qs.set("to", to);
      if (forceRefresh) qs.set("refresh", "true");
      const res = await api.get(`/dashboard?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err.message || "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  }, [preset, from, to]);

  useEffect(() => {
    if (preset === "custom" && (!from || !to)) return;
    load();
  }, [load, preset, from, to]);

  if (loading && !data) return <LoadingState label="Loading executive metrics..." />;
  if (error && !data) return <ErrorState message={error} onRetry={load} />;

  const m = data?.metrics || {};
  const charts = data?.charts || {};
  const sec = data?.sections || {};
  const canFin = Boolean(data?.canSeeFinancials);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Executive Dashboard"
        subtitle={`Period: ${data?.range?.label || ""} · Timezone: Asia/Kolkata · Currency: INR`}
        actions={
          <div className="flex w-full sm:w-auto flex-wrap items-center gap-2">
            <div className="flex flex-1 sm:flex-initial items-center gap-2 rounded-md border border-ink-800 bg-ink-900 px-3 py-2 text-xs">
              <Calendar size={14} className="text-ink-400 shrink-0" />
              <select
                aria-label="Date range filter"
                value={preset}
                onChange={(e) => setPreset(e.target.value)}
                className="w-full sm:w-auto bg-transparent text-xs text-white outline-none"
              >
                {DATE_PRESETS.map((p) => (
                  <option key={p.value} value={p.value} className="bg-ink-950">
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {preset === "custom" && (
              <div className="flex w-full sm:w-auto flex-wrap items-center gap-1.5">
                <input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className="portal-input !w-full sm:!w-auto !py-1.5 !text-xs flex-1"
                  aria-label="Start date"
                />
                <span className="text-xs text-ink-500">to</span>
                <input
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="portal-input !w-full sm:!w-auto !py-1.5 !text-xs flex-1"
                  aria-label="End date"
                />
              </div>
            )}

            <button type="button" onClick={() => load(true)} className="btn-outline w-full sm:w-auto justify-center !py-1.5 !px-3 text-xs">
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        }
      />

      {/* Operational KPIs */}
      <div className="grid gap-3 sm:gap-4 grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
        <StatCard label="Total Clients" value={m.totalClients ?? 0} />
        <StatCard label="Active Clients" value={m.activeClients ?? 0} accent="success" />
        <StatCard label="Total Projects" value={m.totalProjects ?? 0} />
        <StatCard label="Active Projects" value={m.activeProjects ?? 0} accent="brand" />
        <StatCard label="Completed" value={m.completedProjects ?? 0} />
        <StatCard label="On Hold" value={m.projectsOnHold ?? 0} accent="warn" />
        <StatCard label="Active AMC" value={m.activeAmcContracts ?? 0} />
      </div>

      {/* Financial KPIs — kept strictly distinct */}
      {canFin && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Contracted Project Value"
            value={formatInr(m.totalContractedProjectValue)}
            hint="Sum of contracted non-cancelled projects"
          />
          <StatCard
            label="Total Invoiced Revenue"
            value={formatInr(m.totalInvoicedRevenue)}
            hint="Issued invoices (excl. drafts/cancelled)"
          />
          <StatCard
            label="Payments Collected"
            value={formatInr(m.totalPaymentsCollected)}
            hint={`Projects ${formatInr(m.projectCollections)} + AMC ${formatInr(m.amcRevenue)}`}
            accent="success"
          />
          <StatCard
            label="Outstanding Receivables"
            value={formatInr(m.outstandingReceivables)}
            hint="Contracted value minus collected payments"
            accent={m.outstandingReceivables > 0 ? "warn" : "default"}
          />
          <StatCard label="AMC Revenue Collected" value={formatInr(m.amcRevenue)} />
          <StatCard label="Company Expenses" value={formatInr(m.totalCompanyExpenses)} accent="danger" />
          <StatCard
            label="Net Operating Result"
            value={formatInr(m.netOperatingResult)}
            hint="Cash collected minus recorded expenses"
            accent={m.netOperatingResult >= 0 ? "brand" : "danger"}
          />
        </div>
      )}

      {/* Charts */}
      <div className="grid gap-5 lg:grid-cols-2">
        {canFin && (
          <div className="portal-card p-5">
            <h2 className="font-display text-base font-semibold text-white">
              Monthly Cash Collections & Expenses
            </h2>
            <p className="mt-0.5 text-xs text-ink-400">Actual collections (Projects + AMC) vs expenses</p>
            <div className="mt-5">
              {(charts.monthlyRevenue || []).length === 0 ? (
                <p className="py-6 text-center font-mono text-xs text-ink-500">No monthly transactions in range</p>
              ) : (
                <div className="space-y-3">
                  {charts.monthlyRevenue.map((row) => {
                    const collected = Number(row.projectCollections || 0) + Number(row.amcRevenue || 0);
                    return (
                      <div key={row.month} className="rounded border border-ink-800 bg-ink-950/60 p-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono text-ink-200">{row.month}</span>
                          <span className="font-mono text-emerald-300 tabular-nums">
                            Collected: {formatInr(collected)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[0.7rem] text-ink-400">
                          <span>Projects: {formatInr(row.projectCollections)} · AMC: {formatInr(row.amcRevenue)}</span>
                          <span className="text-red-300 tabular-nums">Expenses: {formatInr(row.expenses)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {canFin && (
          <div className="portal-card p-5">
            <h2 className="font-display text-base font-semibold text-white">Revenue by Service Category</h2>
            <p className="mt-0.5 text-xs text-ink-400">Collections grouped by VBS discipline</p>
            <div className="mt-5">
              <SimpleBarChart
                items={charts.revenueByService || []}
                labelKey="name"
                valueKey="value"
                formatter={formatInr}
              />
            </div>
          </div>
        )}

        <div className="portal-card p-5">
          <h2 className="font-display text-base font-semibold text-white">Project Status Distribution</h2>
          <div className="mt-5">
            <SimpleBarChart
              items={(charts.projectStatusDistribution || []).map((x) => ({
                label: x.status.replace(/_/g, " "),
                value: x.count,
              }))}
              labelKey="label"
              valueKey="value"
              colorClass="bg-sky-500"
            />
          </div>
        </div>

        <div className="portal-card p-5">
          <h2 className="font-display text-base font-semibold text-white">Monthly Client Acquisition</h2>
          <div className="mt-5">
            <SimpleBarChart
              items={charts.clientAcquisition || []}
              labelKey="month"
              valueKey="count"
              colorClass="bg-emerald-500"
            />
          </div>
        </div>

        {hasPermission("amc.read") && (
          <div className="portal-card p-4 sm:p-5 min-w-0">
            <h2 className="font-display text-base font-semibold text-white">AMC Renewal Overview</h2>
            <div className="mt-5">
              <SimpleBarChart
                items={(charts.amcRenewalOverview || []).map((x) => ({
                  label: x.status.replace(/_/g, " "),
                  value: x.count,
                }))}
                labelKey="label"
                valueKey="value"
                colorClass="bg-violet-500"
              />
            </div>
          </div>
        )}

        {canFin && (
          <div className="portal-card p-5">
            <h2 className="font-display text-base font-semibold text-white">Expense Breakdown</h2>
            <div className="mt-5">
              <SimpleBarChart
                items={(charts.expenseBreakdown || []).map((x) => ({
                  label: x.category.replace(/_/g, " "),
                  value: x.amount,
                }))}
                labelKey="label"
                valueKey="value"
                formatter={formatInr}
                colorClass="bg-amber-500"
              />
            </div>
          </div>
        )}
      </div>

      {/* Action Queues & Recent Activity */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Recently Added Clients */}
        <div className="portal-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-white">Recently Added Clients</h2>
            <Link to="/admin/clients" className="font-mono text-xs text-brand-400 hover:underline">
              View all
            </Link>
          </div>
          <div className="mt-4 divide-y divide-ink-800">
            {(sec.recentClients || []).length === 0 ? (
              <p className="py-4 text-xs text-ink-500">No clients recorded yet.</p>
            ) : (
              sec.recentClients.map((c) => (
                <Link
                  key={c.id}
                  to={`/admin/clients/${c.id}`}
                  className="flex items-center justify-between py-2.5 text-xs hover:text-white"
                >
                  <div>
                    <p className="font-medium text-white">{c.name}</p>
                    <p className="text-ink-400">{c.clientCode} · {c.contactPerson}</p>
                  </div>
                  <StatusBadge value={c.status} />
                </Link>
              ))
            )}
          </div>
        </div>

        {/* Recently Updated Projects */}
        <div className="portal-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-white">Recently Updated Projects</h2>
            <Link to="/admin/projects" className="font-mono text-xs text-brand-400 hover:underline">
              View all
            </Link>
          </div>
          <div className="mt-4 divide-y divide-ink-800">
            {(sec.recentProjects || []).length === 0 ? (
              <p className="py-4 text-xs text-ink-500">No projects yet.</p>
            ) : (
              sec.recentProjects.map((p) => (
                <Link
                  key={p.id}
                  to={`/admin/projects/${p.id}`}
                  className="flex items-center justify-between py-2.5 text-xs hover:text-white"
                >
                  <div className="min-w-0 pr-3">
                    <p className="truncate font-medium text-white">{p.title}</p>
                    <p className="text-ink-400">{p.projectCode} · {p.client?.name}</p>
                  </div>
                  <StatusBadge value={p.status} />
                </Link>
              ))
            )}
          </div>
        </div>

        {/* Pending Client Payments */}
        {canFin && (
          <div className="portal-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-white">Pending Client Payments</h2>
              <Link to="/admin/payments" className="font-mono text-xs text-brand-400 hover:underline">
                Payments
              </Link>
            </div>
            <div className="mt-4 divide-y divide-ink-800">
              {(sec.pendingPayments || []).length === 0 ? (
                <p className="py-4 text-xs text-ink-500">No outstanding project balances.</p>
              ) : (
                sec.pendingPayments.map((p) => (
                  <div key={p.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div className="min-w-0 pr-3">
                      <p className="truncate font-medium text-white">{p.clientName} — {p.title}</p>
                      <p className="text-ink-400">
                        Contracted {formatInr(p.projectValue)} · Paid {formatInr(p.collected)}
                      </p>
                    </div>
                    <span className="font-mono font-medium text-amber-300 tabular-nums shrink-0">
                      {formatInr(p.outstanding)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Upcoming AMC Renewals */}
        {hasPermission("amc.read") && (
          <div className="portal-card p-4 sm:p-5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-white">Upcoming AMC Renewals</h2>
              <Link to="/admin/amc" className="font-mono text-xs text-brand-400 hover:underline shrink-0">
                AMC module
              </Link>
            </div>
            <div className="mt-4 divide-y divide-ink-800">
              {(sec.upcomingAmcRenewals || []).length === 0 ? (
                <p className="py-4 text-xs text-ink-500">No AMC contracts due within 30 days.</p>
              ) : (
                sec.upcomingAmcRenewals.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-white truncate">{a.client?.name} ({a.amcCode})</p>
                      <p className="text-ink-400">Ends {formatDateIst(a.endDate)} · {formatInr(a.amount)}</p>
                    </div>
                    <StatusBadge value={a.status} />
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Overdue Invoices */}
        {canFin && (
          <div className="portal-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-white">Overdue Invoices</h2>
              <Link to="/admin/invoices" className="font-mono text-xs text-brand-400 hover:underline">
                Invoices
              </Link>
            </div>
            <div className="mt-4 divide-y divide-ink-800">
              {(sec.overdueInvoices || []).length === 0 ? (
                <p className="py-4 text-xs text-ink-500">No overdue invoices.</p>
              ) : (
                sec.overdueInvoices.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div>
                      <p className="font-medium text-white">{inv.invoiceNumber} — {inv.client?.name}</p>
                      <p className="text-ink-400">Due {formatDateIst(inv.dueDate)}</p>
                    </div>
                    <span className="font-mono text-red-300 tabular-nums">{formatInr(inv.balanceDue)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Upcoming Project Deadlines */}
        <div className="portal-card p-5">
          <h2 className="font-display text-base font-semibold text-white">Upcoming Project Deadlines</h2>
          <div className="mt-4 divide-y divide-ink-800">
            {(sec.upcomingDeadlines || []).length === 0 ? (
              <p className="py-4 text-xs text-ink-500">No upcoming deadlines in next 30 days.</p>
            ) : (
              sec.upcomingDeadlines.map((p) => (
                <Link
                  key={p.id}
                  to={`/admin/projects/${p.id}`}
                  className="flex items-center justify-between py-2.5 text-xs"
                >
                  <div>
                    <p className="font-medium text-white">{p.title}</p>
                    <p className="text-ink-400">{p.client?.name} · Due {formatDateIst(p.expectedDeliveryDate)}</p>
                  </div>
                  <StatusBadge value={p.status} />
                </Link>
              ))
            )}
          </div>
        </div>

        {/* Recent Transactions */}
        {canFin && (
          <div className="portal-card p-5">
            <h2 className="font-display text-base font-semibold text-white">Recent Transactions</h2>
            <div className="mt-4 divide-y divide-ink-800">
              {(sec.recentTransactions || []).length === 0 ? (
                <p className="py-4 text-xs text-ink-500">No transactions recorded yet.</p>
              ) : (
                sec.recentTransactions.map((t) => (
                  <div key={t.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div>
                      <p className="font-medium text-white">{t.party}</p>
                      <p className="text-ink-400">{t.code} · {t.method} · {formatDateIst(t.date)}</p>
                    </div>
                    <span className={`font-mono tabular-nums ${t.amount < 0 ? "text-red-300" : "text-emerald-300"}`}>
                      {formatInr(t.amount)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Recent Team Activities */}
        {hasPermission("activity.read") && (
          <div className="portal-card p-4 sm:p-5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-white">Recent Team Activities</h2>
              <Link to="/admin/activity" className="font-mono text-xs text-brand-400 hover:underline shrink-0">
                Audit log
              </Link>
            </div>
            <div className="mt-4 divide-y divide-ink-800">
              {(sec.recentActivities || []).length === 0 ? (
                <p className="py-4 text-xs text-ink-500">No recorded activity yet.</p>
              ) : (
                sec.recentActivities.map((a) => (
                  <div key={a.id} className="py-2.5 text-xs">
                    <p className="text-ink-200 break-words">{a.summary}</p>
                    <p className="mt-0.5 font-mono text-[0.65rem] text-ink-400">
                      {a.user?.name || "System"} · {formatDateTimeIst(a.createdAt)}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default DashboardPage;
