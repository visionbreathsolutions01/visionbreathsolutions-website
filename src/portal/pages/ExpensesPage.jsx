import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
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

const CATEGORIES = [
  "SOFTWARE_SUBSCRIPTIONS",
  "HOSTING_INFRASTRUCTURE",
  "DEVELOPER_PAYMENTS",
  "EMPLOYEE_CONTRACTOR_PAYMENTS",
  "MARKETING",
  "HARDWARE",
  "OFFICE_EXPENSES",
  "OTHER",
];

const ExpensesPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("expenses.write");

  const [items, setItems] = useState([]);
  const [totalAmount, setTotalAmount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("ALL");
  const [preset, setPreset] = useState("this_fy");
  const [search, setSearch] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    category: "HOSTING_INFRASTRUCTURE",
    description: "",
    amount: "",
    expenseDate: new Date().toISOString().slice(0, 10),
    paymentMethod: "BANK_TRANSFER",
    vendor: "",
    notes: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ preset });
      if (category !== "ALL") qs.set("category", category);
      if (search) qs.set("search", search);
      const res = await api.get(`/expenses?${qs.toString()}`);
      setItems(res?.items || []);
      setTotalAmount(res?.totalAmount || 0);
    } catch (err) {
      setError(err.message || "Failed to load expenses");
    } finally {
      setLoading(false);
    }
  }, [category, preset, search]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/expenses", {
        ...form,
        amount: parseInrInput(form.amount),
      });
      setModalOpen(false);
      setForm({
        category: "HOSTING_INFRASTRUCTURE",
        description: "",
        amount: "",
        expenseDate: new Date().toISOString().slice(0, 10),
        paymentMethod: "BANK_TRANSFER",
        vendor: "",
        notes: "",
      });
      load();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Company Expenses"
        subtitle="Track operational, hosting, subscription, contractor and office expenditure."
        actions={
          canWrite && (
            <button type="button" onClick={() => setModalOpen(true)} className="btn-accent w-full sm:w-auto justify-center text-xs">
              <Plus size={14} /> Record Expense
            </button>
          )
        }
      />

      <div className="grid gap-3 sm:gap-4 grid-cols-2 lg:grid-cols-3">
        <StatCard label="Filtered Expenditure" value={formatInr(totalAmount)} accent="danger" />
        <StatCard label="Recorded Entries" value={items.length} />
      </div>

      <div className="portal-card p-3 sm:p-4 grid gap-3 grid-cols-1 sm:grid-cols-3">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ID, description, vendor..." className="portal-input pl-8" />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="portal-input">
          <option value="ALL">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
        </select>
        <select value={preset} onChange={(e) => setPreset(e.target.value)} className="portal-input">
          {DATE_PRESETS.filter((d) => d.value !== "custom").map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState title="No expenses recorded" description="Record company expenses to monitor net operating results." />
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {items.map((e) => (
              <div key={e.id} className="portal-card p-4 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-brand-300">{e.expenseCode}</span>
                    <p className="mt-0.5 font-medium text-white break-words">{e.description}</p>
                  </div>
                  <StatusBadge value={e.category} />
                </div>
                <div className="grid grid-cols-2 gap-2 border-t border-ink-800 pt-2.5">
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Amount</p>
                    <p className="font-mono text-red-300 tabular-nums">{formatInr(e.amount)}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Date</p>
                    <p className="text-ink-200">{formatDateIst(e.expenseDate)}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Vendor</p>
                    <p className="text-ink-200 break-words">{e.vendor || "—"}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Method</p>
                    <p className="text-ink-200">{e.paymentMethod}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block portal-table-wrap">
            <table className="portal-table">
              <thead>
                <tr><th>Expense ID</th><th>Date</th><th>Category</th><th>Description</th><th>Vendor</th><th>Method</th><th>Amount</th></tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.id}>
                    <td className="font-mono text-xs text-brand-300">{e.expenseCode}</td>
                    <td className="text-xs">{formatDateIst(e.expenseDate)}</td>
                    <td><StatusBadge value={e.category} /></td>
                    <td className="text-xs text-white">{e.description}</td>
                    <td className="text-xs text-ink-300">{e.vendor || "—"}</td>
                    <td className="text-xs">{e.paymentMethod}</td>
                    <td className="font-mono text-xs text-red-300 tabular-nums">{formatInr(e.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Record Company Expense">
        <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="portal-label">Category *</label>
            <select className="portal-input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Amount (INR) *</label>
            <input type="text" inputMode="decimal" required className="portal-input" value={form.amount} onChange={(e) => setForm({ ...form, amount: formatInrInput(e.target.value) })} placeholder="e.g. 30,000" />
          </div>
          <div>
            <label className="portal-label">Date *</label>
            <input type="date" required className="portal-input" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Payment Method *</label>
            <select className="portal-input" value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}>
              <option value="UPI">UPI</option>
              <option value="BANK_TRANSFER">BANK TRANSFER</option>
              <option value="CASH">CASH</option>
              <option value="OTHER">OTHER</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Description *</label>
            <input required className="portal-input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Vendor / Payee</label>
            <input className="portal-input" value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} />
          </div>
          <div className="sm:col-span-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline w-full sm:w-auto justify-center">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent w-full sm:w-auto justify-center">{saving ? "Saving..." : "Record Expense"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default ExpensesPage;
