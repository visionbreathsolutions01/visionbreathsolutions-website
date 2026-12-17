import React, { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { api } from "../lib/api";
import { DATE_PRESETS, formatDateIst, formatInr } from "../lib/format";
import { ErrorState, LoadingState, PageHeader, StatCard } from "../components/ui/PortalPrimitives";

const ReportsPage = () => {
  const [preset, setPreset] = useState("this_fy");
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get(`/reports?preset=${preset}`);
      setReport(data);
    } catch (err) {
      setError(err.message || "Failed to load reports");
    } finally {
      setLoading(false);
    }
  }, [preset]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !report) return <LoadingState label="Generating reports..." />;
  if (error && !report) return <ErrorState message={error} onRetry={load} />;

  const h = report?.headline || {};

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Analytics"
        subtitle={report?.definitions?.financialYearConvention}
        actions={
          <div className="flex w-full sm:w-auto flex-wrap items-center gap-2">
            <select value={preset} onChange={(e) => setPreset(e.target.value)} className="portal-input !w-full sm:!w-auto flex-1">
              {DATE_PRESETS.filter((d) => d.value !== "custom").map((d) => (
                <option key={d.value} value={d.value}>{d.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => api.download(`/reports/export?preset=${preset}`, "vbs-business-report.csv")}
              className="btn-accent w-full sm:w-auto justify-center text-xs"
            >
              <Download size={14} /> Export CSV
            </button>
          </div>
        }
      />

      <div className="portal-card border-brand-500/30 p-4 text-xs text-ink-300 space-y-1">
        <p><strong className="text-white">Cash vs. Accounting Definition:</strong> {report?.definitions?.cashCollectionsNote}</p>
        <p><strong className="text-white">Operating Result:</strong> {report?.definitions?.netOperatingNote}</p>
      </div>

      <div className="grid gap-3 sm:gap-4 grid-cols-2 lg:grid-cols-4">
        <StatCard label="Project Cash Collected" value={formatInr(h.projectCashCollected)} accent="success" />
        <StatCard label="AMC Cash Collected" value={formatInr(h.amcCashCollected)} />
        <StatCard label="Total Invoiced" value={formatInr(h.totalInvoiced)} />
        <StatCard label="Company Expenses" value={formatInr(h.totalExpenses)} accent="danger" />
        <StatCard label="Net Operating Result" value={formatInr(h.netOperatingCashResult)} accent="brand" />
        <StatCard label="Outstanding Receivables" value={formatInr(h.totalOutstandingReceivables)} accent="warn" />
        <StatCard label="New Clients Acquired" value={h.newClientsAcquired ?? 0} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="portal-card p-4 sm:p-5 min-w-0">
          <h2 className="mb-4 font-display text-base font-semibold text-white">Indian Financial Year Summary</h2>
          <div className="portal-table-wrap">
            <table className="portal-table">
              <thead><tr><th>FY</th><th>Cash Collected</th><th>Expenses</th><th>Operating Result</th></tr></thead>
              <tbody>
                {(report?.financialYearBreakdown || []).length === 0 ? (
                  <tr><td colSpan={4} className="text-center text-xs text-ink-500 py-6">No FY data</td></tr>
                ) : (
                  report.financialYearBreakdown.map((r) => (
                    <tr key={r.fy}>
                      <td className="font-mono text-xs text-brand-300">{r.fy}</td>
                      <td className="font-mono text-xs text-emerald-300 tabular-nums">{formatInr(r.cashCollected)}</td>
                      <td className="font-mono text-xs text-red-300 tabular-nums">{formatInr(r.expenses)}</td>
                      <td className="font-mono text-xs text-white tabular-nums">{formatInr(r.netOperatingResult)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="portal-card p-4 sm:p-5 min-w-0">
          <h2 className="mb-4 font-display text-base font-semibold text-white">Performance by Service Category</h2>
          <div className="portal-table-wrap">
            <table className="portal-table">
              <thead><tr><th>Service</th><th>Projects</th><th>Contracted</th><th>Collected</th></tr></thead>
              <tbody>
                {(report?.byService || []).map((s) => (
                  <tr key={s.service}>
                    <td className="text-xs text-white">{s.service}</td>
                    <td className="font-mono text-xs">{s.projects}</td>
                    <td className="font-mono text-xs tabular-nums">{formatInr(s.contractedValue)}</td>
                    <td className="font-mono text-xs text-emerald-300 tabular-nums">{formatInr(s.collected)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="portal-card p-4 sm:p-5 min-w-0">
          <h2 className="mb-4 font-display text-base font-semibold text-white">Partner Task Performance</h2>
          <div className="portal-table-wrap">
            <table className="portal-table">
              <thead><tr><th>Partner</th><th>Projects</th><th>Completed Tasks</th><th>Pending Tasks</th></tr></thead>
              <tbody>
                {(report?.partnerPerformance || []).map((p) => (
                  <tr key={p.id}>
                    <td className="text-xs text-white">{p.name}</td>
                    <td className="font-mono text-xs">{p.assignedProjects}</td>
                    <td className="font-mono text-xs text-emerald-300">{p.completedTasks}</td>
                    <td className="font-mono text-xs text-amber-300">{p.pendingTasks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="portal-card p-4 sm:p-5 min-w-0">
          <h2 className="mb-4 font-display text-base font-semibold text-white">Upcoming AMC Renewals (60 Days)</h2>
          <div className="portal-table-wrap">
            <table className="portal-table">
              <thead><tr><th>AMC</th><th>Client</th><th>End Date</th><th>Amount</th></tr></thead>
              <tbody>
                {(report?.upcomingAmcs || []).length === 0 ? (
                  <tr><td colSpan={4} className="text-center text-xs text-ink-500 py-6">No renewals in window</td></tr>
                ) : (
                  report.upcomingAmcs.map((a) => (
                    <tr key={a.id}>
                      <td className="font-mono text-xs">{a.amcCode}</td>
                      <td className="text-xs">{a.client?.name}</td>
                      <td className="text-xs">{formatDateIst(a.endDate)}</td>
                      <td className="font-mono text-xs tabular-nums">{formatInr(a.amount)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReportsPage;
