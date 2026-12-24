import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Edit2, Plus, Search } from "lucide-react";
import { api } from "../lib/api";
import { formatDateIst, formatInr, formatInrInput, parseInrInput, toInputDate } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  PageHeader,
  StatusBadge,
} from "../components/ui/PortalPrimitives";

const PROJECT_STATUSES = [
  "ENQUIRY",
  "PROPOSAL",
  "CONFIRMED",
  "IN_PROGRESS",
  "CLIENT_REVIEW",
  "ON_HOLD",
  "COMPLETED",
  "CLOSED",
  "CANCELLED",
];

const emptyForm = {
  title: "",
  clientId: "",
  serviceId: "",
  description: "",
  startDate: "",
  expectedDeliveryDate: "",
  actualCompletionDate: "",
  projectValue: "",
  assignedPartnerId: "",
  status: "ENQUIRY",
  deliverables: "",
  paymentSchedule: "",
  internalNotes: "",
};

const ProjectsPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("projects.write");

  const [projects, setProjects] = useState([]);
  const [clients, setClients] = useState([]);
  const [services, setServices] = useState([]);
  const [team, setTeam] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [serviceId, setServiceId] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (search) qs.set("search", search);
      if (status !== "ALL") qs.set("status", status);
      if (serviceId) qs.set("serviceId", serviceId);

      const [projRows, clientRows, svcRows, teamRows] = await Promise.all([
        api.get(`/projects?${qs.toString()}`),
        api.get("/clients").catch(() => []),
        api.get("/services").catch(() => []),
        api.get("/team").catch(() => []),
      ]);
      setProjects(projRows || []);
      setClients(clientRows || []);
      setServices(svcRows || []);
      setTeam(teamRows || []);
    } catch (err) {
      setError(err.message || "Failed to load projects");
    } finally {
      setLoading(false);
    }
  }, [search, status, serviceId]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      ...emptyForm,
      clientId: clients[0]?.id ? String(clients[0].id) : "",
      serviceId: services[0]?.id ? String(services[0].id) : "",
    });
    setFormErr("");
    setModalOpen(true);
  };

  const openEdit = (p) => {
    setEditing(p);
    setForm({
      title: p.title || "",
      clientId: String(p.clientId || ""),
      serviceId: String(p.serviceId || ""),
      description: p.description || "",
      startDate: toInputDate(p.startDate),
      expectedDeliveryDate: toInputDate(p.expectedDeliveryDate),
      actualCompletionDate: toInputDate(p.actualCompletionDate),
      projectValue: p.projectValue != null ? formatInrInput(p.projectValue) : "",
      assignedPartnerId: p.assignedPartnerId ? String(p.assignedPartnerId) : "",
      status: p.status || "ENQUIRY",
      deliverables: p.deliverables || "",
      paymentSchedule: p.paymentSchedule || "",
      internalNotes: p.internalNotes || "",
    });
    setFormErr("");
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormErr("");
    try {
      const payload = {
        title: form.title,
        clientId: Number(form.clientId),
        serviceId: Number(form.serviceId),
        description: form.description || undefined,
        startDate: form.startDate || undefined,
        expectedDeliveryDate: form.expectedDeliveryDate || undefined,
        actualCompletionDate: form.actualCompletionDate || undefined,
        projectValue: parseInrInput(form.projectValue),
        assignedPartnerId: form.assignedPartnerId ? Number(form.assignedPartnerId) : undefined,
        status: form.status,
        deliverables: form.deliverables || undefined,
        paymentSchedule: form.paymentSchedule || undefined,
        internalNotes: form.internalNotes || undefined,
      };
      if (editing) {
        await api.patch(`/projects/${editing.id}`, payload);
      } else {
        await api.post("/projects", payload);
      }
      setModalOpen(false);
      load();
    } catch (err) {
      setFormErr(err.message || "Unable to save project");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Projects"
        subtitle="Track service engagements across AI, Web, Mobile, Cloud, SEO/AEO and UI/UX Design."
        actions={
          canWrite && (
            <button type="button" onClick={openCreate} className="btn-accent w-full sm:w-auto justify-center text-xs">
              <Plus size={14} /> New Project
            </button>
          )
        }
      />

      <div className="portal-card p-3 sm:p-4 grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        <div className="relative min-w-0 sm:col-span-2 lg:col-span-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search code, title, client..."
            className="portal-input pl-8"
          />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="portal-input min-w-0" aria-label="Status">
          <option value="ALL">All statuses</option>
          {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </select>
        <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className="portal-input min-w-0" aria-label="Service">
          <option value="">All service categories</option>
          {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : projects.length === 0 ? (
        <EmptyState title="No projects yet" description="Create a project to begin tracking milestones and payments." />
      ) : (
        <>
          {/* Mobile Card View (< md) */}
          <div className="space-y-3 md:hidden">
            {projects.map((p) => (
              <div key={p.id} className="portal-card p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-xs text-brand-300">{p.projectCode}</span>
                    <Link
                      to={`/admin/projects/${p.id}`}
                      className="mt-0.5 block font-display text-sm font-semibold text-white hover:text-brand-300 break-words"
                    >
                      {p.title}
                    </Link>
                    <p className="mt-0.5 text-xs text-ink-400 break-words">{p.client?.name || "—"}</p>
                  </div>
                  <StatusBadge value={p.status} />
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-ink-800 pt-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-mono text-[0.65rem] uppercase tracking-wider text-ink-400">Service</p>
                    <p className="mt-0.5 text-ink-200 break-words">{p.service?.name || "—"}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="font-mono text-[0.65rem] uppercase tracking-wider text-ink-400">Partner</p>
                    <p className="mt-0.5 text-ink-200 break-words">{p.assignedPartner?.name || "—"}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="font-mono text-[0.65rem] uppercase tracking-wider text-ink-400">Deadline</p>
                    <p className="mt-0.5 text-ink-200">{formatDateIst(p.expectedDeliveryDate)}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="font-mono text-[0.65rem] uppercase tracking-wider text-ink-400">Value</p>
                    <p className="mt-0.5 font-mono text-white tabular-nums">{formatInr(p.projectValue)}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="font-mono text-[0.65rem] uppercase tracking-wider text-ink-400">Collected</p>
                    <p className="mt-0.5 font-mono text-emerald-300 tabular-nums">{formatInr(p.amountCollected)}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="font-mono text-[0.65rem] uppercase tracking-wider text-ink-400">Outstanding</p>
                    <p className="mt-0.5 font-mono text-amber-300 tabular-nums">{formatInr(p.outstandingBalance)}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 border-t border-ink-800 pt-3">
                  <Link
                    to={`/admin/projects/${p.id}`}
                    className="btn-outline flex-1 justify-center !py-2 text-xs font-medium"
                  >
                    View Details
                  </Link>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="btn-outline flex-1 justify-center !py-2 text-xs font-medium"
                      aria-label={`Edit ${p.projectCode}`}
                    >
                      <Edit2 size={13} /> Edit
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Tablet & Desktop Table View (>= md) */}
          <div className="hidden md:block portal-table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>Project ID</th>
                  <th>Project & Client</th>
                  <th>Service</th>
                  <th>Partner</th>
                  <th>Deadline</th>
                  <th>Value</th>
                  <th>Collected</th>
                  <th>Outstanding</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono text-xs text-brand-300 whitespace-nowrap">{p.projectCode}</td>
                    <td>
                      <Link to={`/admin/projects/${p.id}`} className="font-medium text-white hover:text-brand-300">
                        {p.title}
                      </Link>
                      <p className="text-xs text-ink-400">{p.client?.name}</p>
                    </td>
                    <td className="text-xs">{p.service?.name}</td>
                    <td className="text-xs">{p.assignedPartner?.name || "—"}</td>
                    <td className="text-xs whitespace-nowrap">{formatDateIst(p.expectedDeliveryDate)}</td>
                    <td className="font-mono text-xs tabular-nums whitespace-nowrap">{formatInr(p.projectValue)}</td>
                    <td className="font-mono text-xs text-emerald-300 tabular-nums whitespace-nowrap">{formatInr(p.amountCollected)}</td>
                    <td className="font-mono text-xs text-amber-300 tabular-nums whitespace-nowrap">{formatInr(p.outstandingBalance)}</td>
                    <td><StatusBadge value={p.status} /></td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link to={`/admin/projects/${p.id}`} className="btn-outline !py-1.5 !px-2.5 text-xs">View</Link>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="btn-outline !py-1.5 !px-2.5 text-xs"
                            aria-label={`Edit ${p.projectCode}`}
                          >
                            <Edit2 size={13} />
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

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.projectCode}` : "Create New Project"}
      >
        {formErr && (
          <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">{formErr}</div>
        )}
        <form onSubmit={handleSave} className="grid gap-4 grid-cols-1 sm:grid-cols-2">
          <div className="sm:col-span-2 min-w-0">
            <label className="portal-label">Project Title *</label>
            <input required className="portal-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div className="min-w-0">
            <label className="portal-label">Client *</label>
            <select required className="portal-input" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })}>
              <option value="">Select client</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.clientCode} — {c.name}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label className="portal-label">Service Category *</label>
            <select required className="portal-input" value={form.serviceId} onChange={(e) => setForm({ ...form, serviceId: e.target.value })}>
              <option value="">Select service</option>
              {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label className="portal-label">Contracted Project Value (INR) *</label>
            <input type="text" inputMode="decimal" required className="portal-input" value={form.projectValue} onChange={(e) => setForm({ ...form, projectValue: formatInrInput(e.target.value) })} placeholder="e.g. 30,000" />
          </div>
          <div className="min-w-0">
            <label className="portal-label">Assigned Partner</label>
            <select className="portal-input" value={form.assignedPartnerId} onChange={(e) => setForm({ ...form, assignedPartnerId: e.target.value })}>
              <option value="">Unassigned</option>
              {team.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.designation})</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label className="portal-label">Status</label>
            <select className="portal-input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label className="portal-label">Start Date</label>
            <input type="date" className="portal-input" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </div>
          <div className="min-w-0">
            <label className="portal-label">Expected Delivery Date</label>
            <input type="date" className="portal-input" value={form.expectedDeliveryDate} onChange={(e) => setForm({ ...form, expectedDeliveryDate: e.target.value })} />
          </div>
          <div className="min-w-0">
            <label className="portal-label">Actual Completion Date</label>
            <input type="date" className="portal-input" value={form.actualCompletionDate} onChange={(e) => setForm({ ...form, actualCompletionDate: e.target.value })} />
          </div>
          <div className="sm:col-span-2 min-w-0">
            <label className="portal-label">Description</label>
            <textarea rows={2} className="portal-input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="sm:col-span-2 min-w-0">
            <label className="portal-label">Deliverables</label>
            <textarea rows={2} className="portal-input" value={form.deliverables} onChange={(e) => setForm({ ...form, deliverables: e.target.value })} />
          </div>
          <div className="sm:col-span-2 min-w-0">
            <label className="portal-label">Payment Schedule</label>
            <textarea rows={2} className="portal-input" value={form.paymentSchedule} onChange={(e) => setForm({ ...form, paymentSchedule: e.target.value })} placeholder="e.g. 30% advance, 40% staging, 30% handover" />
          </div>
          <div className="sm:col-span-2 min-w-0">
            <label className="portal-label">Internal Notes</label>
            <textarea rows={2} className="portal-input" value={form.internalNotes} onChange={(e) => setForm({ ...form, internalNotes: e.target.value })} />
          </div>
          <div className="sm:col-span-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline w-full sm:w-auto justify-center">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent w-full sm:w-auto justify-center">
              {saving ? "Saving..." : editing ? "Save Project" : "Create Project"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default ProjectsPage;
