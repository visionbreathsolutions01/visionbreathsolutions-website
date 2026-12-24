import React, { useCallback, useEffect, useState } from "react";
import { Download, Plus, Search, Trash2, XCircle } from "lucide-react";
import { api } from "../lib/api";
import { formatDateIst, formatInr, formatInrInput, parseInrInput } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  PageHeader,
  StatusBadge,
} from "../components/ui/PortalPrimitives";

const INVOICE_STATUSES = ["ALL", "ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE", "CANCELLED"];

const InvoicesPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("invoices.write");

  const [invoices, setInvoices] = useState([]);
  const [clients, setClients] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [cancelTarget, setCancelTarget] = useState(null);

  const [form, setForm] = useState({
    clientId: "",
    projectId: "",
    invoiceDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
    serviceSummary: "",
    applyTax: false,
    paymentTerms: "",
    notes: "",
    items: [{ description: "", quantity: 1, unitPrice: "" }],
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (search) qs.set("search", search);
      if (status !== "ALL") qs.set("status", status);
      const [invRows, cRows, pRows] = await Promise.all([
        api.get(`/invoices?${qs.toString()}`),
        api.get("/clients").catch(() => []),
        api.get("/projects").catch(() => []),
      ]);
      setInvoices(invRows || []);
      setClients(cRows || []);
      setProjects(pRows || []);
    } catch (err) {
      setError(err.message || "Failed to load invoices");
    } finally {
      setLoading(false);
    }
  }, [search, status]);

  useEffect(() => {
    load();
  }, [load]);

  const subtotal = form.items.reduce(
    (a, i) => a + Number(i.quantity || 0) * parseInrInput(i.unitPrice),
    0,
  );

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormErr("");
    try {
      await api.post("/invoices", {
        clientId: Number(form.clientId),
        projectId: form.projectId ? Number(form.projectId) : undefined,
        invoiceDate: form.invoiceDate,
        dueDate: form.dueDate,
        serviceSummary: form.serviceSummary || undefined,
        applyTax: form.applyTax,
        paymentTerms: form.paymentTerms || undefined,
        notes: form.notes || undefined,
        items: form.items.map((i) => ({
          description: i.description,
          quantity: Number(i.quantity),
          unitPrice: parseInrInput(i.unitPrice),
        })),
      });
      setModalOpen(false);
      load();
    } catch (err) {
      setFormErr(err.message || "Unable to create invoice");
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    setSaving(true);
    try {
      await api.post(`/invoices/${cancelTarget.id}/cancel`);
      setCancelTarget(null);
      load();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Invoices"
        subtitle="VBS-branded invoices with PDF export, payment tracking, and optional GST configuration."
        actions={
          canWrite && (
            <button type="button" onClick={() => { setFormErr(""); setModalOpen(true); }} className="btn-accent w-full sm:w-auto justify-center text-xs">
              <Plus size={14} /> Create Invoice
            </button>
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
            placeholder="Search invoice #, client, service..."
            className="portal-input pl-8"
          />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="portal-input">
          {INVOICE_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : invoices.length === 0 ? (
        <EmptyState title="No invoices yet" description="Create an invoice to generate a VBS PDF and track receivables." />
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {invoices.map((inv) => (
              <div key={inv.id} className="portal-card p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-brand-300">{inv.invoiceNumber}</span>
                    <p className="mt-0.5 font-medium text-white break-words">{inv.client?.name}</p>
                    <p className="text-ink-400 break-words">{inv.project?.title || inv.serviceSummary || "—"}</p>
                  </div>
                  <StatusBadge value={inv.status} />
                </div>
                <div className="grid grid-cols-2 gap-2 border-t border-ink-800 pt-2.5">
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Issued / Due</p>
                    <p className="text-ink-200">{formatDateIst(inv.invoiceDate)} · {formatDateIst(inv.dueDate)}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Total</p>
                    <p className="font-mono text-white tabular-nums">{formatInr(inv.totalAmount)}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Paid</p>
                    <p className="font-mono text-emerald-300 tabular-nums">{formatInr(inv.amountPaid)}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Balance</p>
                    <p className="font-mono text-amber-300 tabular-nums">{formatInr(inv.balanceDue)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 border-t border-ink-800 pt-2.5">
                  <button
                    type="button"
                    onClick={() => api.download(`/invoices/${inv.id}/pdf`, `${inv.invoiceNumber}.pdf`)}
                    className="btn-outline flex-1 justify-center !py-2 text-xs"
                  >
                    <Download size={12} /> Download PDF
                  </button>
                  {canWrite && inv.status !== "CANCELLED" && Number(inv.amountPaid) === 0 && (
                    <button
                      type="button"
                      onClick={() => setCancelTarget(inv)}
                      className="btn-outline !py-2 !px-3 text-xs text-red-300 border-red-500/30 hover:bg-red-500/10"
                      title="Cancel invoice"
                    >
                      <XCircle size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block portal-table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Client & Project</th>
                  <th>Issued</th>
                  <th>Due</th>
                  <th>Total</th>
                  <th>Paid</th>
                  <th>Balance</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="font-mono text-xs text-brand-300">{inv.invoiceNumber}</td>
                    <td>
                      <p className="text-xs font-medium text-white">{inv.client?.name}</p>
                      <p className="text-xs text-ink-400">{inv.project?.title || inv.serviceSummary || "—"}</p>
                    </td>
                    <td className="text-xs">{formatDateIst(inv.invoiceDate)}</td>
                    <td className="text-xs">{formatDateIst(inv.dueDate)}</td>
                    <td className="font-mono text-xs tabular-nums">{formatInr(inv.totalAmount)}</td>
                    <td className="font-mono text-xs text-emerald-300 tabular-nums">{formatInr(inv.amountPaid)}</td>
                    <td className="font-mono text-xs text-amber-300 tabular-nums">{formatInr(inv.balanceDue)}</td>
                    <td><StatusBadge value={inv.status} /></td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => api.download(`/invoices/${inv.id}/pdf`, `${inv.invoiceNumber}.pdf`)}
                          className="btn-outline !py-1.5 !px-2.5 text-xs"
                        >
                          <Download size={12} /> PDF
                        </button>
                        {canWrite && inv.status !== "CANCELLED" && Number(inv.amountPaid) === 0 && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(inv)}
                            className="btn-outline !py-1.5 !px-2 text-red-300 border-red-500/30 hover:bg-red-500/10"
                            title="Cancel invoice"
                          >
                            <XCircle size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Create Invoice" maxWidth="max-w-3xl">
        {formErr && <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">{formErr}</div>}
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="portal-label">Client *</label>
              <select required className="portal-input" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value, projectId: "" })}>
                <option value="">Select client</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.clientCode} — {c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="portal-label">Project (Optional)</label>
              <select className="portal-input" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
                <option value="">None</option>
                {projects.filter((p) => !form.clientId || String(p.clientId) === String(form.clientId)).map((p) => (
                  <option key={p.id} value={p.id}>{p.projectCode} — {p.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="portal-label">Invoice Date *</label>
              <input type="date" required className="portal-input" value={form.invoiceDate} onChange={(e) => setForm({ ...form, invoiceDate: e.target.value })} />
            </div>
            <div>
              <label className="portal-label">Due Date *</label>
              <input type="date" required className="portal-input" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="portal-label !mb-0">Line Items *</span>
              <button
                type="button"
                onClick={() => setForm({ ...form, items: [...form.items, { description: "", quantity: 1, unitPrice: "" }] })}
                className="font-mono text-xs text-brand-400 hover:underline"
              >
                + Add item
              </button>
            </div>
            <div className="space-y-2">
              {form.items.map((item, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12 items-center">
                  <input
                    required
                    placeholder="Service / milestone description"
                    className="portal-input sm:col-span-6"
                    value={item.description}
                    onChange={(e) => {
                      const items = [...form.items];
                      items[idx].description = e.target.value;
                      setForm({ ...form, items });
                    }}
                  />
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    placeholder="Qty"
                    className="portal-input sm:col-span-2"
                    value={item.quantity}
                    onChange={(e) => {
                      const items = [...form.items];
                      items[idx].quantity = e.target.value;
                      setForm({ ...form, items });
                    }}
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="Unit INR (e.g. 30,000)"
                    className="portal-input sm:col-span-3"
                    value={item.unitPrice}
                    onChange={(e) => {
                      const items = [...form.items];
                      items[idx].unitPrice = formatInrInput(e.target.value);
                      setForm({ ...form, items });
                    }}
                  />
                  <button
                    type="button"
                    disabled={form.items.length === 1}
                    onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== idx) })}
                    className="sm:col-span-1 grid place-items-center p-2 text-ink-400 hover:text-red-300 disabled:opacity-30"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-ink-800 pt-3">
            <label className="flex items-center gap-2 text-xs text-ink-300 cursor-pointer">
              <input type="checkbox" checked={form.applyTax} onChange={(e) => setForm({ ...form, applyTax: e.target.checked })} />
              Apply configured GST (only active if GST registration is enabled in Settings)
            </label>
            <p className="font-mono text-sm text-white">Subtotal: {formatInr(subtotal)}</p>
          </div>

          <div>
            <label className="portal-label">Payment Terms</label>
            <input className="portal-input" value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} placeholder="Leave blank to use default company terms" />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline w-full sm:w-auto justify-center">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent w-full sm:w-auto justify-center">{saving ? "Issuing..." : "Issue Invoice"}</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancel}
        busy={saving}
        danger
        title="Cancel Invoice"
        message={`Cancel invoice ${cancelTarget?.invoiceNumber}? Cancelled invoices remain in audit history.`}
        confirmLabel="Cancel Invoice"
      />
    </div>
  );
};

export default InvoicesPage;
