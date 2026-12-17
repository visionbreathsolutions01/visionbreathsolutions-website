import React, { useCallback, useEffect, useState } from "react";
import { Download, Plus, RotateCcw, Search } from "lucide-react";
import { api } from "../lib/api";
import { DATE_PRESETS, formatDateIst, formatInr, formatInrInput, parseInrInput } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  PageHeader,
  StatCard,
  StatusBadge,
} from "../components/ui/PortalPrimitives";

const METHODS = ["UPI", "BANK_TRANSFER", "CASH", "OTHER"];

const PaymentsPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("payments.write");

  const [tab, setTab] = useState("ledger");
  const [payments, setPayments] = useState([]);
  const [netCollected, setNetCollected] = useState(0);
  const [receivables, setReceivables] = useState(null);
  const [clients, setClients] = useState([]);
  const [projects, setProjects] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [method, setMethod] = useState("ALL");
  const [preset, setPreset] = useState("all_time");

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    clientId: "",
    projectId: "",
    invoiceId: "",
    amount: "",
    paymentDate: new Date().toISOString().slice(0, 10),
    paymentMethod: "UPI",
    transactionRef: "",
    notes: "",
  });
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");

  const [revTarget, setRevTarget] = useState(null);
  const [revReason, setRevReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ preset });
      if (search) qs.set("search", search);
      if (method !== "ALL") qs.set("method", method);

      const [payRes, recRes, cRows, pRows, invRows] = await Promise.all([
        api.get(`/payments?${qs.toString()}`),
        api.get("/payments/receivables"),
        api.get("/clients").catch(() => []),
        api.get("/projects").catch(() => []),
        api.get("/invoices").catch(() => []),
      ]);
      setPayments(payRes?.items || []);
      setNetCollected(payRes?.netCollected || 0);
      setReceivables(recRes);
      setClients(cRows || []);
      setProjects(pRows || []);
      setInvoices(invRows || []);
    } catch (err) {
      setError(err.message || "Failed to load payments");
    } finally {
      setLoading(false);
    }
  }, [search, method, preset]);

  useEffect(() => {
    load();
  }, [load]);

  const clientProjects = projects.filter((p) => !form.clientId || String(p.clientId) === String(form.clientId));
  const clientInvoices = invoices.filter(
    (i) => (!form.clientId || String(i.clientId) === String(form.clientId)) && Number(i.balanceDue) > 0 && i.status !== "CANCELLED",
  );

  const handleRecord = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormErr("");
    try {
      await api.post("/payments", {
        clientId: Number(form.clientId),
        projectId: form.projectId ? Number(form.projectId) : undefined,
        invoiceId: form.invoiceId ? Number(form.invoiceId) : undefined,
        amount: parseInrInput(form.amount),
        paymentDate: form.paymentDate,
        paymentMethod: form.paymentMethod,
        transactionRef: form.transactionRef || undefined,
        notes: form.notes || undefined,
        idempotencyKey: crypto.randomUUID(),
      });
      setModalOpen(false);
      setForm({
        clientId: "",
        projectId: "",
        invoiceId: "",
        amount: "",
        paymentDate: new Date().toISOString().slice(0, 10),
        paymentMethod: "UPI",
        transactionRef: "",
        notes: "",
      });
      load();
    } catch (err) {
      setFormErr(err.message || "Failed to record payment");
    } finally {
      setSaving(false);
    }
  };

  const handleReverse = async (e) => {
    e.preventDefault();
    if (!revTarget) return;
    setSaving(true);
    setFormErr("");
    try {
      await api.post(`/payments/${revTarget.id}/reverse`, { reason: revReason });
      setRevTarget(null);
      setRevReason("");
      load();
    } catch (err) {
      setFormErr(err.message || "Unable to reverse payment");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Payments & Receivables"
        subtitle="Balances are computed strictly from recorded non-reversed transactions. Historical payments cannot be silently edited."
        actions={
          <div className="flex w-full sm:w-auto flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => api.download(`/payments/export?preset=${preset}`, "vbs-payments.csv")}
              className="btn-outline flex-1 sm:flex-initial justify-center text-xs"
            >
              <Download size={14} /> Export CSV
            </button>
            {canWrite && (
              <button type="button" onClick={() => { setFormErr(""); setModalOpen(true); }} className="btn-accent flex-1 sm:flex-initial justify-center text-xs">
                <Plus size={14} /> Record Payment
              </button>
            )}
          </div>
        }
      />

      {receivables && (
        <div className="grid gap-3 sm:gap-4 grid-cols-2 lg:grid-cols-4">
          <StatCard label="Filtered Net Collected" value={formatInr(netCollected)} accent="success" />
          <StatCard label="Total Contracted (All)" value={formatInr(receivables.totalContracted)} />
          <StatCard label="Total Collected (Projects)" value={formatInr(receivables.totalCollected)} />
          <StatCard
            label="Outstanding Receivables"
            value={formatInr(receivables.totalOutstanding)}
            accent={receivables.totalOutstanding > 0 ? "warn" : "default"}
          />
        </div>
      )}

      <div className="flex gap-2 border-b border-ink-800 pb-px">
        <button
          type="button"
          onClick={() => setTab("ledger")}
          className={`border-b-2 px-4 py-2 text-xs font-medium ${tab === "ledger" ? "border-brand-500 text-white" : "border-transparent text-ink-400"}`}
        >
          Payment Ledger ({payments.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("receivables")}
          className={`border-b-2 px-4 py-2 text-xs font-medium ${tab === "receivables" ? "border-brand-500 text-white" : "border-transparent text-ink-400"}`}
        >
          Project-wise Balances
        </button>
      </div>

      {tab === "ledger" ? (
        <>
          <div className="portal-card p-3 sm:p-4 grid gap-3 grid-cols-1 sm:grid-cols-3">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, client, project, UTR ref..."
                className="portal-input pl-8"
              />
            </div>
            <select value={method} onChange={(e) => setMethod(e.target.value)} className="portal-input">
              <option value="ALL">All payment methods</option>
              {METHODS.map((m) => <option key={m} value={m}>{m.replace(/_/g, " ")}</option>)}
            </select>
            <select value={preset} onChange={(e) => setPreset(e.target.value)} className="portal-input">
              {DATE_PRESETS.filter((d) => d.value !== "custom").map((d) => (
                <option key={d.value} value={d.value}>{d.label}</option>
              ))}
            </select>
          </div>

          {loading ? (
            <LoadingState />
          ) : error ? (
            <ErrorState message={error} onRetry={load} />
          ) : payments.length === 0 ? (
            <EmptyState title="No payments recorded" description="Record a client payment to track collections and balances." />
          ) : (
            <>
              <div className="space-y-3 md:hidden">
                {payments.map((p) => (
                  <div key={p.id} className="portal-card p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono text-brand-300">{p.paymentCode}</span>
                        <p className="mt-0.5 font-medium text-white break-words">{p.client?.name}</p>
                        <p className="text-ink-400 break-words">{p.project?.title || "—"}</p>
                      </div>
                      <StatusBadge value={p.status} />
                    </div>
                    <div className="grid grid-cols-2 gap-2 border-t border-ink-800 pt-2.5">
                      <div>
                        <p className="font-mono text-[0.65rem] uppercase text-ink-400">Amount</p>
                        <p className={`font-mono font-medium tabular-nums ${p.entryType === "REVERSAL" ? "text-red-300" : "text-emerald-300"}`}>
                          {p.entryType === "REVERSAL" ? "-" : ""}{formatInr(p.amount)}
                        </p>
                      </div>
                      <div>
                        <p className="font-mono text-[0.65rem] uppercase text-ink-400">Date</p>
                        <p className="text-ink-200">{formatDateIst(p.paymentDate)}</p>
                      </div>
                      <div>
                        <p className="font-mono text-[0.65rem] uppercase text-ink-400">Method / Ref</p>
                        <p className="text-ink-200 break-all">{p.paymentMethod}{p.transactionRef ? ` · ${p.transactionRef}` : ""}</p>
                      </div>
                      <div>
                        <p className="font-mono text-[0.65rem] uppercase text-ink-400">Invoice</p>
                        <p className="font-mono text-ink-200">{p.invoice?.invoiceNumber || "—"}</p>
                      </div>
                    </div>
                    {canWrite && p.entryType === "PAYMENT" && p.status !== "REVERSED" && (
                      <div className="border-t border-ink-800 pt-2.5">
                        <button
                          type="button"
                          onClick={() => { setRevTarget(p); setRevReason(""); setFormErr(""); }}
                          className="btn-outline w-full justify-center !py-2 text-xs text-red-300 border-red-500/30 hover:bg-red-500/10"
                        >
                          <RotateCcw size={12} /> Reverse Payment
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="hidden md:block portal-table-wrap">
                <table className="portal-table">
                  <thead>
                    <tr>
                      <th>Payment ID</th>
                      <th>Type</th>
                      <th>Date</th>
                      <th>Client & Project</th>
                      <th>Invoice</th>
                      <th>Method / Ref</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="font-mono text-xs text-brand-300">{p.paymentCode}</td>
                        <td className="font-mono text-xs">{p.entryType}</td>
                        <td className="text-xs">{formatDateIst(p.paymentDate)}</td>
                        <td>
                          <p className="font-medium text-white text-xs">{p.client?.name}</p>
                          <p className="text-xs text-ink-400">{p.project?.title || "—"}</p>
                        </td>
                        <td className="font-mono text-xs">{p.invoice?.invoiceNumber || "—"}</td>
                        <td className="text-xs">
                          <span>{p.paymentMethod}</span>
                          {p.transactionRef && <p className="font-mono text-[0.7rem] text-ink-400">{p.transactionRef}</p>}
                        </td>
                        <td className={`font-mono text-xs tabular-nums ${p.entryType === "REVERSAL" ? "text-red-300" : "text-emerald-300"}`}>
                          {p.entryType === "REVERSAL" ? "-" : ""}{formatInr(p.amount)}
                        </td>
                        <td><StatusBadge value={p.status} /></td>
                        <td className="text-right">
                          {canWrite && p.entryType === "PAYMENT" && p.status !== "REVERSED" && (
                            <button
                              type="button"
                              onClick={() => { setRevTarget(p); setRevReason(""); setFormErr(""); }}
                              className="btn-outline !py-1.5 !px-2.5 text-xs text-red-300 border-red-500/30 hover:bg-red-500/10"
                            >
                              <RotateCcw size={12} /> Reverse
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      ) : (
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr><th>Project</th><th>Client</th><th>Service</th><th>Contracted Value</th><th>Collected</th><th>Outstanding</th></tr>
            </thead>
            <tbody>
              {(receivables?.projectReceivables || []).map((r) => (
                <tr key={r.projectId}>
                  <td>
                    <span className="font-mono text-xs text-brand-300">{r.projectCode}</span>
                    <p className="text-xs text-white">{r.title}</p>
                  </td>
                  <td className="text-xs">{r.client?.name}</td>
                  <td className="text-xs">{r.service}</td>
                  <td className="font-mono text-xs tabular-nums">{formatInr(r.contractedValue)}</td>
                  <td className="font-mono text-xs text-emerald-300 tabular-nums">{formatInr(r.collectedAmount)}</td>
                  <td className="font-mono text-xs text-amber-300 tabular-nums">{formatInr(r.outstandingBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Record Client Payment">
        {formErr && <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">{formErr}</div>}
        <form onSubmit={handleRecord} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="portal-label">Client *</label>
            <select required className="portal-input" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value, projectId: "", invoiceId: "" })}>
              <option value="">Select client</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.clientCode} — {c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Project</label>
            <select className="portal-input" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
              <option value="">Optional / General</option>
              {clientProjects.map((p) => <option key={p.id} value={p.id}>{p.projectCode} — {p.title}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Link Invoice (Optional)</label>
            <select className="portal-input" value={form.invoiceId} onChange={(e) => setForm({ ...form, invoiceId: e.target.value })}>
              <option value="">None</option>
              {clientInvoices.map((inv) => (
                <option key={inv.id} value={inv.id}>{inv.invoiceNumber} (Due {formatInr(inv.balanceDue)})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="portal-label">Amount (INR) *</label>
            <input type="text" inputMode="decimal" required className="portal-input" value={form.amount} onChange={(e) => setForm({ ...form, amount: formatInrInput(e.target.value) })} placeholder="e.g. 30,000" />
          </div>
          <div>
            <label className="portal-label">Payment Date *</label>
            <input type="date" required className="portal-input" value={form.paymentDate} onChange={(e) => setForm({ ...form, paymentDate: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Method *</label>
            <select className="portal-input" value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}>
              {METHODS.map((m) => <option key={m} value={m}>{m.replace(/_/g, " ")}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Transaction / UTR Reference</label>
            <input className="portal-input" value={form.transactionRef} onChange={(e) => setForm({ ...form, transactionRef: e.target.value })} placeholder="Duplicate reference numbers are blocked automatically" />
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Notes</label>
            <textarea rows={2} className="portal-input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="sm:col-span-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline w-full sm:w-auto justify-center">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent w-full sm:w-auto justify-center">{saving ? "Recording..." : "Record Payment"}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(revTarget)} onClose={() => setRevTarget(null)} title={`Reverse ${revTarget?.paymentCode}`} maxWidth="max-w-md">
        {formErr && <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">{formErr}</div>}
        <p className="text-xs text-ink-300">
          This creates a formal reversal ledger entry for {formatInr(revTarget?.amount)} and updates linked balances. Historical entries remain auditable.
        </p>
        <form onSubmit={handleReverse} className="mt-4 space-y-4">
          <div>
            <label className="portal-label">Reversal Reason *</label>
            <textarea required rows={3} className="portal-input" value={revReason} onChange={(e) => setRevReason(e.target.value)} placeholder="e.g. Cheque bounced / duplicate entry" />
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button type="button" onClick={() => setRevTarget(null)} className="btn-outline w-full sm:w-auto justify-center">Cancel</button>
            <button type="submit" disabled={saving} className="btn w-full sm:w-auto justify-center bg-red-600 text-white hover:bg-red-700">
              {saving ? "Reversing..." : "Issue Reversal"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default PaymentsPage;
