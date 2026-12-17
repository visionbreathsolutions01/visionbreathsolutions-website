import React, { useCallback, useEffect, useState } from "react";
import { BellRing, CreditCard, Plus, Search } from "lucide-react";
import { api } from "../lib/api";
import { formatDateIst, formatInr, formatInrInput, parseInrInput } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  PageHeader,
  StatusBadge,
} from "../components/ui/PortalPrimitives";

const FREQUENCIES = ["MONTHLY", "QUARTERLY", "HALF_YEARLY", "ANNUAL", "CUSTOM"];
const STATUSES = ["ALL", "UPCOMING", "ACTIVE", "PAYMENT_DUE", "OVERDUE", "EXPIRING_SOON", "EXPIRED", "RENEWED", "CANCELLED"];

const AmcPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("amc.write");

  const [contracts, setContracts] = useState([]);
  const [clients, setClients] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");

  const [createOpen, setCreateOpen] = useState(false);
  const [payTarget, setPayTarget] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");

  const [form, setForm] = useState({
    clientId: "",
    projectId: "",
    serviceDescription: "",
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
    amount: "",
    billingFrequency: "ANNUAL",
    nextDueDate: new Date().toISOString().slice(0, 10),
    paymentTerms: "",
  });

  const [payForm, setPayForm] = useState({
    amount: "",
    paymentDate: new Date().toISOString().slice(0, 10),
    paymentMethod: "BANK_TRANSFER",
    transactionRef: "",
    nextDueDate: "",
    notes: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (search) qs.set("search", search);
      if (status !== "ALL") qs.set("status", status);
      const [rows, cRows, pRows] = await Promise.all([
        api.get(`/amc?${qs.toString()}`),
        api.get("/clients").catch(() => []),
        api.get("/projects").catch(() => []),
      ]);
      setContracts(rows || []);
      setClients(cRows || []);
      setProjects(pRows || []);
    } catch (err) {
      setError(err.message || "Failed to load AMC contracts");
    } finally {
      setLoading(false);
    }
  }, [search, status]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormErr("");
    try {
      await api.post("/amc", {
        clientId: Number(form.clientId),
        projectId: form.projectId ? Number(form.projectId) : undefined,
        serviceDescription: form.serviceDescription,
        startDate: form.startDate,
        endDate: form.endDate,
        amount: parseInrInput(form.amount),
        billingFrequency: form.billingFrequency,
        nextDueDate: form.nextDueDate || undefined,
        paymentTerms: form.paymentTerms || undefined,
      });
      setCreateOpen(false);
      load();
    } catch (err) {
      setFormErr(err.message || "Unable to create AMC contract");
    } finally {
      setSaving(false);
    }
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (!payTarget) return;
    setSaving(true);
    setFormErr("");
    try {
      await api.post(`/amc/${payTarget.id}/payments`, {
        amount: parseInrInput(payForm.amount),
        paymentDate: payForm.paymentDate,
        paymentMethod: payForm.paymentMethod,
        transactionRef: payForm.transactionRef || undefined,
        nextDueDate: payForm.nextDueDate || undefined,
        notes: payForm.notes || undefined,
      });
      setPayTarget(null);
      load();
    } catch (err) {
      setFormErr(err.message || "Failed to record AMC payment");
    } finally {
      setSaving(false);
    }
  };

  const runReminderCheck = async () => {
    await api.post("/amc/check-reminders");
    load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="AMC Management"
        subtitle="Annual & recurring maintenance contracts with separate payment ledger and 30/15/7/0-day renewal reminders."
        actions={
          canWrite && (
            <div className="flex w-full sm:w-auto flex-wrap items-center gap-2">
              <button type="button" onClick={runReminderCheck} className="btn-outline flex-1 sm:flex-initial justify-center text-xs">
                <BellRing size={14} /> Evaluate Reminders
              </button>
              <button type="button" onClick={() => { setFormErr(""); setCreateOpen(true); }} className="btn-accent flex-1 sm:flex-initial justify-center text-xs">
                <Plus size={14} /> New AMC Contract
              </button>
            </div>
          )
        }
      />

      <div className="portal-card p-3 sm:p-4 grid gap-3 grid-cols-1 sm:grid-cols-2">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search AMC ID, client, service..."
            className="portal-input pl-8"
          />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="portal-input">
          {STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : contracts.length === 0 ? (
        <EmptyState title="No AMC contracts yet" description="Create an AMC contract to track maintenance renewals and collections." />
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {contracts.map((a) => (
              <div key={a.id} className="portal-card p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-brand-300">{a.amcCode}</span>
                    <p className="mt-0.5 font-medium text-white break-words">{a.client?.name}</p>
                    <p className="text-ink-400 break-words">{a.serviceDescription}</p>
                  </div>
                  <StatusBadge value={a.status} />
                </div>
                <div className="grid grid-cols-2 gap-2 border-t border-ink-800 pt-2.5">
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Amount</p>
                    <p className="font-mono text-white tabular-nums">{formatInr(a.amount)}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Frequency</p>
                    <p className="text-ink-200">{a.billingFrequency.replace(/_/g, " ")}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Period</p>
                    <p className="text-ink-200">{formatDateIst(a.startDate)} – {formatDateIst(a.endDate)}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Next Due</p>
                    <p className="text-ink-200">{formatDateIst(a.nextDueDate)}</p>
                  </div>
                </div>
                {canWrite && (
                  <div className="border-t border-ink-800 pt-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPayTarget(a);
                        setPayForm({
                          amount: String(a.amount),
                          paymentDate: new Date().toISOString().slice(0, 10),
                          paymentMethod: "BANK_TRANSFER",
                          transactionRef: "",
                          nextDueDate: "",
                          notes: "",
                        });
                        setFormErr("");
                      }}
                      className="btn-outline w-full justify-center !py-2 text-xs"
                    >
                      <CreditCard size={12} /> Record AMC Payment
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
                  <th>AMC ID</th>
                  <th>Client & Scope</th>
                  <th>Frequency</th>
                  <th>Period</th>
                  <th>Amount</th>
                  <th>Next Due</th>
                  <th>Payments</th>
                  <th>Status</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {contracts.map((a) => (
                  <tr key={a.id}>
                    <td className="font-mono text-xs text-brand-300">{a.amcCode}</td>
                    <td>
                      <p className="text-xs font-medium text-white">{a.client?.name}</p>
                      <p className="text-xs text-ink-400 truncate max-w-xs">{a.serviceDescription}</p>
                    </td>
                    <td className="text-xs">{a.billingFrequency.replace(/_/g, " ")}</td>
                    <td className="text-xs">{formatDateIst(a.startDate)} – {formatDateIst(a.endDate)}</td>
                    <td className="font-mono text-xs tabular-nums">{formatInr(a.amount)}</td>
                    <td className="text-xs">{formatDateIst(a.nextDueDate)}</td>
                    <td className="font-mono text-xs text-emerald-300">
                      {a.amcPayments?.length || 0} ({formatInr((a.amcPayments || []).reduce((acc, p) => acc + Number(p.amount), 0))})
                    </td>
                    <td><StatusBadge value={a.status} /></td>
                    <td className="text-right">
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayTarget(a);
                            setPayForm({
                              amount: formatInrInput(a.amount),
                              paymentDate: new Date().toISOString().slice(0, 10),
                              paymentMethod: "BANK_TRANSFER",
                              transactionRef: "",
                              nextDueDate: "",
                              notes: "",
                            });
                            setFormErr("");
                          }}
                          className="btn-outline !py-1.5 !px-2.5 text-xs"
                        >
                          <CreditCard size={12} /> Pay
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

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create AMC Contract">
        {formErr && <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">{formErr}</div>}
        <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="portal-label">Client *</label>
            <select required className="portal-input" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value, projectId: "" })}>
              <option value="">Select client</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.clientCode} — {c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Related Project</label>
            <select className="portal-input" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
              <option value="">Optional</option>
              {projects.filter((p) => !form.clientId || String(p.clientId) === String(form.clientId)).map((p) => (
                <option key={p.id} value={p.id}>{p.projectCode} — {p.title}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="portal-label">Billing Frequency *</label>
            <select className="portal-input" value={form.billingFrequency} onChange={(e) => setForm({ ...form, billingFrequency: e.target.value })}>
              {FREQUENCIES.map((f) => <option key={f} value={f}>{f.replace(/_/g, " ")}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Contract Amount (INR) *</label>
            <input type="text" inputMode="decimal" required className="portal-input" value={form.amount} onChange={(e) => setForm({ ...form, amount: formatInrInput(e.target.value) })} placeholder="e.g. 30,000" />
          </div>
          <div>
            <label className="portal-label">Start Date *</label>
            <input type="date" required className="portal-input" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">End Date *</label>
            <input type="date" required className="portal-input" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Next Due Date</label>
            <input type="date" className="portal-input" value={form.nextDueDate} onChange={(e) => setForm({ ...form, nextDueDate: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Payment Terms</label>
            <input className="portal-input" value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Service Description *</label>
            <textarea required rows={3} className="portal-input" value={form.serviceDescription} onChange={(e) => setForm({ ...form, serviceDescription: e.target.value })} />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent">{saving ? "Saving..." : "Create AMC"}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(payTarget)} onClose={() => setPayTarget(null)} title={`Record AMC Payment — ${payTarget?.amcCode}`} maxWidth="max-w-md">
        {formErr && <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">{formErr}</div>}
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <div>
            <label className="portal-label">Amount (INR) *</label>
            <input type="text" inputMode="decimal" required className="portal-input" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: formatInrInput(e.target.value) })} placeholder="e.g. 30,000" />
          </div>
          <div>
            <label className="portal-label">Payment Date *</label>
            <input type="date" required className="portal-input" value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Method *</label>
            <select className="portal-input" value={payForm.paymentMethod} onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}>
              <option value="UPI">UPI</option>
              <option value="BANK_TRANSFER">BANK TRANSFER</option>
              <option value="CASH">CASH</option>
              <option value="OTHER">OTHER</option>
            </select>
          </div>
          <div>
            <label className="portal-label">Transaction Ref</label>
            <input className="portal-input" value={payForm.transactionRef} onChange={(e) => setPayForm({ ...payForm, transactionRef: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Next Due Date (Optional)</label>
            <input type="date" className="portal-input" value={payForm.nextDueDate} onChange={(e) => setPayForm({ ...payForm, nextDueDate: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPayTarget(null)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent">{saving ? "Recording..." : "Record AMC Payment"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default AmcPage;
