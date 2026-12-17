import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Archive, Download, Edit2, Plus, RotateCcw, Search } from "lucide-react";
import { api } from "../lib/api";
import { formatDateIst, formatInr, formatInrInput, toInputDate } from "../lib/format";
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

const CLIENT_STATUSES = ["LEAD", "ACTIVE", "INACTIVE", "ARCHIVED"];

const emptyForm = {
  name: "",
  contactPerson: "",
  email: "",
  phone: "",
  alternatePhone: "",
  address: "",
  industry: "",
  onboardingDate: new Date().toISOString().slice(0, 10),
  status: "ACTIVE",
  enquirySource: "",
  servicesSummary: "",
  totalProjectValue: "",
  totalCollected: "",
  outstandingBalance: "",
  internalNotes: "",
};

const ClientsPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("clients.write");
  const canArchive = hasPermission("clients.archive");
  const canSeeFinancials =
    hasPermission("dashboard.financials") || hasPermission("payments.read");

  const [clients, setClients] = useState([]);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [serviceId, setServiceId] = useState("");
  const [year, setYear] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [sortBy, setSortBy] = useState("date");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [archiveTarget, setArchiveTarget] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (search) qs.set("search", search);
      if (status !== "ALL") qs.set("status", status);
      if (serviceId) qs.set("serviceId", serviceId);
      if (year) qs.set("year", year);
      if (includeArchived) qs.set("includeArchived", "true");
      qs.set("sortBy", sortBy);
      qs.set("sortDir", sortBy === "name" ? "asc" : "desc");
      const [rows, svcs] = await Promise.all([
        api.get(`/clients?${qs.toString()}`),
        api.get("/services").catch(() => []),
      ]);
      setClients(rows || []);
      setServices(svcs || []);
    } catch (err) {
      setError(err.message || "Failed to load clients");
    } finally {
      setLoading(false);
    }
  }, [search, status, serviceId, year, includeArchived, sortBy]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setFormErr("");
    setModalOpen(true);
  };

  const openEdit = (c) => {
    setEditing(c);
    setForm({
      name: c.name || "",
      contactPerson: c.contactPerson || "",
      email: c.email || "",
      phone: c.phone || "",
      alternatePhone: c.alternatePhone || "",
      address: c.address || "",
      industry: c.industry || "",
      onboardingDate: toInputDate(c.onboardingDate),
      status: c.status || "ACTIVE",
      enquirySource: c.enquirySource || "",
      servicesSummary: c.servicesSummary || "",
      totalProjectValue: c.totalProjectValue != null ? formatInrInput(c.totalProjectValue) : "",
      totalCollected: c.totalCollected != null ? formatInrInput(c.totalCollected) : "",
      outstandingBalance: c.outstandingBalance != null ? formatInrInput(c.outstandingBalance) : "",
      internalNotes: c.internalNotes || "",
    });
    setFormErr("");
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormErr("");
    try {
      const payload = { ...form };
      if (!payload.email) delete payload.email;
      for (const k of ["totalProjectValue", "totalCollected", "outstandingBalance"]) {
        const raw = String(payload[k] ?? "").replace(/,/g, "").trim();
        if (!raw) {
          delete payload[k];
        } else {
          payload[k] = Number(raw);
        }
      }
      if (editing) {
        await api.patch(`/clients/${editing.id}`, payload);
      } else {
        await api.post("/clients", payload);
      }
      setModalOpen(false);
      load();
    } catch (err) {
      setFormErr(err.message || "Unable to save client");
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveToggle = async () => {
    if (!archiveTarget) return;
    setSaving(true);
    try {
      if (archiveTarget.isArchived) {
        await api.post(`/clients/${archiveTarget.id}/restore`);
      } else {
        await api.post(`/clients/${archiveTarget.id}/archive`);
      }
      setArchiveTarget(null);
      load();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Clients — CRM"
        subtitle="Manage client organisations, contacts, project value, collections and archival."
        actions={
          <>
            <button
              type="button"
              onClick={() => api.download(`/clients/export?includeArchived=${includeArchived}`, "vbs-clients.csv")}
              className="btn-outline text-xs"
            >
              <Download size={14} /> Export CSV
            </button>
            {canWrite && (
              <button type="button" onClick={openCreate} className="btn-accent text-xs">
                <Plus size={14} /> Add Client
              </button>
            )}
          </>
        }
      />

      {/* Filters */}
      <div className="portal-card p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, company, contact, phone..."
            className="portal-input pl-8"
          />
        </div>

        <select value={status} onChange={(e) => setStatus(e.target.value)} className="portal-input" aria-label="Status">
          <option value="ALL">All statuses</option>
          {CLIENT_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>

        <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className="portal-input" aria-label="Service">
          <option value="">All services</option>
          {services.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>

        <input
          type="number"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          placeholder="Year (e.g. 2026)"
          className="portal-input"
          aria-label="Onboarding year"
        />

        <div className="flex items-center justify-between gap-2">
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="portal-input" aria-label="Sort by">
            <option value="date">Sort: Date</option>
            <option value="name">Sort: Name</option>
          </select>
          <label className="flex items-center gap-1.5 text-xs text-ink-400 shrink-0 cursor-pointer">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            Archived
          </label>
        </div>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : clients.length === 0 ? (
        <EmptyState
          title="No clients found"
          description="Add your first client or adjust your search filters."
          action={
            canWrite && (
              <button type="button" onClick={openCreate} className="btn-accent text-xs">
                <Plus size={14} /> Add Client
              </button>
            )
          }
        />
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {clients.map((c) => (
              <div key={c.id} className="portal-card p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-xs text-brand-300">{c.clientCode}</span>
                    <Link to={`/admin/clients/${c.id}`} className="mt-0.5 block font-display text-sm font-semibold text-white hover:text-brand-300 break-words">
                      {c.name}
                    </Link>
                    <p className="mt-0.5 text-xs text-ink-400 break-words">
                      {c.contactPerson} · {c.phone}
                    </p>
                  </div>
                  <StatusBadge value={c.status} />
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-ink-800 pt-3 text-xs">
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Onboarded</p>
                    <p className="mt-0.5 text-ink-200">{formatDateIst(c.onboardingDate)}</p>
                  </div>
                  {canSeeFinancials && (
                    <>
                      <div>
                        <p className="font-mono text-[0.65rem] uppercase text-ink-400">Project Value</p>
                        <p className="mt-0.5 font-mono text-white tabular-nums">{formatInr(c.totalProjectValue)}</p>
                      </div>
                      <div>
                        <p className="font-mono text-[0.65rem] uppercase text-ink-400">Collected</p>
                        <p className="mt-0.5 font-mono text-emerald-300 tabular-nums">{formatInr(c.totalCollected)}</p>
                      </div>
                      <div>
                        <p className="font-mono text-[0.65rem] uppercase text-ink-400">Outstanding</p>
                        <p className="mt-0.5 font-mono text-amber-300 tabular-nums">{formatInr(c.outstandingBalance)}</p>
                      </div>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-ink-800 pt-3">
                  <Link to={`/admin/clients/${c.id}`} className="btn-outline flex-1 justify-center !py-2 text-xs">
                    Profile
                  </Link>
                  {canWrite && (
                    <button type="button" onClick={() => openEdit(c)} className="btn-outline flex-1 justify-center !py-2 text-xs">
                      <Edit2 size={13} /> Edit
                    </button>
                  )}
                  {canArchive && (
                    <button
                      type="button"
                      onClick={() => setArchiveTarget(c)}
                      className="btn-outline !py-2 !px-3 text-xs"
                      aria-label={c.isArchived ? "Restore client" : "Archive client"}
                    >
                      {c.isArchived ? <RotateCcw size={13} /> : <Archive size={13} />}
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
                  <th>Client ID</th>
                  <th>Client / Contact</th>
                  <th>Status</th>
                  <th>Onboarded</th>
                  {canSeeFinancials && <th>Project Value</th>}
                  {canSeeFinancials && <th>Collected</th>}
                  {canSeeFinancials && <th>Outstanding</th>}
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((c) => (
                  <tr key={c.id}>
                    <td className="font-mono text-xs text-brand-300">{c.clientCode}</td>
                    <td>
                      <Link to={`/admin/clients/${c.id}`} className="font-medium text-white hover:text-brand-300">
                        {c.name}
                      </Link>
                      <p className="text-xs text-ink-400">
                        {c.contactPerson} · {c.phone}
                      </p>
                    </td>
                    <td><StatusBadge value={c.status} /></td>
                    <td className="text-xs text-ink-300">{formatDateIst(c.onboardingDate)}</td>
                    {canSeeFinancials && <td className="font-mono text-xs tabular-nums">{formatInr(c.totalProjectValue)}</td>}
                    {canSeeFinancials && <td className="font-mono text-xs text-emerald-300 tabular-nums">{formatInr(c.totalCollected)}</td>}
                    {canSeeFinancials && <td className="font-mono text-xs text-amber-300 tabular-nums">{formatInr(c.outstandingBalance)}</td>}
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link to={`/admin/clients/${c.id}`} className="btn-outline !py-1.5 !px-2.5 text-xs">
                          Profile
                        </Link>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            className="btn-outline !py-1.5 !px-2.5 text-xs"
                            title="Edit client"
                          >
                            <Edit2 size={13} />
                          </button>
                        )}
                        {canArchive && (
                          <button
                            type="button"
                            onClick={() => setArchiveTarget(c)}
                            className="btn-outline !py-1.5 !px-2.5 text-xs"
                            title={c.isArchived ? "Restore client" : "Archive client"}
                          >
                            {c.isArchived ? <RotateCcw size={13} /> : <Archive size={13} />}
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

      {/* Create/Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.clientCode}` : "Add New Client"}
        subtitle="Client ID is generated automatically in VBS-CL-001 format."
      >
        {formErr && (
          <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
            {formErr}
          </div>
        )}
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="portal-label">Company / Client Name *</label>
            <input required className="portal-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Contact Person *</label>
            <input required className="portal-input" value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Email</label>
            <input type="email" className="portal-input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Phone Number *</label>
            <input required className="portal-input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Alternate Phone</label>
            <input className="portal-input" value={form.alternatePhone} onChange={(e) => setForm({ ...form, alternatePhone: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Industry</label>
            <input className="portal-input" value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Onboarding Date *</label>
            <input type="date" required className="portal-input" value={form.onboardingDate} onChange={(e) => setForm({ ...form, onboardingDate: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Status</label>
            <select className="portal-input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Source of Enquiry</label>
            <input className="portal-input" value={form.enquirySource} onChange={(e) => setForm({ ...form, enquirySource: e.target.value })} placeholder="Referral, Website, LinkedIn..." />
          </div>
          <div>
            <label className="portal-label">Services Summary</label>
            <input className="portal-input" value={form.servicesSummary} onChange={(e) => setForm({ ...form, servicesSummary: e.target.value })} />
          </div>
          {canSeeFinancials && (
            <div className="sm:col-span-2 grid gap-3 grid-cols-1 sm:grid-cols-3">
              <div>
                <label className="portal-label">Project Value (₹)</label>
                <input type="text" inputMode="decimal" className="portal-input" value={form.totalProjectValue} onChange={(e) => setForm({ ...form, totalProjectValue: formatInrInput(e.target.value) })} placeholder="e.g. 30,000" />
              </div>
              <div>
                <label className="portal-label">Collected (₹)</label>
                <input type="text" inputMode="decimal" className="portal-input" value={form.totalCollected} onChange={(e) => setForm({ ...form, totalCollected: formatInrInput(e.target.value) })} placeholder="e.g. 30,000" />
              </div>
              <div>
                <label className="portal-label">Outstanding (₹)</label>
                <input type="text" inputMode="decimal" className="portal-input" value={form.outstandingBalance} onChange={(e) => setForm({ ...form, outstandingBalance: formatInrInput(e.target.value) })} placeholder="e.g. 30,000" />
              </div>
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="portal-label">Business Address</label>
            <textarea rows={2} className="portal-input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Internal Notes</label>
            <textarea rows={3} className="portal-input" value={form.internalNotes} onChange={(e) => setForm({ ...form, internalNotes: e.target.value })} />
          </div>
          <div className="sm:col-span-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline w-full sm:w-auto justify-center">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent w-full sm:w-auto justify-center">
              {saving ? "Saving..." : editing ? "Save Changes" : "Create Client"}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleArchiveToggle}
        busy={saving}
        danger={!archiveTarget?.isArchived}
        title={archiveTarget?.isArchived ? "Restore Client" : "Archive Client"}
        message={
          archiveTarget?.isArchived
            ? `Restore ${archiveTarget?.name} (${archiveTarget?.clientCode}) to active status?`
            : `Archive ${archiveTarget?.name} (${archiveTarget?.clientCode})? All projects, invoices, and payment history will be preserved.`
        }
        confirmLabel={archiveTarget?.isArchived ? "Restore" : "Archive Client"}
      />
    </div>
  );
};

export default ClientsPage;
