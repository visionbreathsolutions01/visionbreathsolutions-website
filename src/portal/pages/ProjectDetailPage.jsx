import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Plus } from "lucide-react";
import { api } from "../lib/api";
import { formatDateIst, formatInr, formatInrInput, parseInrInput } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import {
  ErrorState,
  LoadingState,
  Modal,
  PageHeader,
  StatCard,
  StatusBadge,
} from "../components/ui/PortalPrimitives";

const ProjectDetailPage = () => {
  const { id } = useParams();
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("projects.write");

  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [msOpen, setMsOpen] = useState(false);
  const [msForm, setMsForm] = useState({ title: "", dueDate: "", amount: "", description: "" });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get(`/projects/${id}`);
      setProject(data);
    } catch (err) {
      setError(err.message || "Unable to load project");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const addMilestone = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post(`/projects/${id}/milestones`, {
        title: msForm.title,
        dueDate: msForm.dueDate || undefined,
        amount: msForm.amount ? parseInrInput(msForm.amount) : undefined,
        description: msForm.description || undefined,
      });
      setMsOpen(false);
      setMsForm({ title: "", dueDate: "", amount: "", description: "" });
      load();
    } finally {
      setSaving(false);
    }
  };

  const toggleMilestone = async (m) => {
    const next = m.status === "COMPLETED" ? "PENDING" : "COMPLETED";
    await api.patch(`/projects/${id}/milestones/${m.id}`, { status: next });
    load();
  };

  if (loading) return <LoadingState />;
  if (error || !project) return <ErrorState message={error || "Not found"} onRetry={load} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/admin/projects" className="btn-outline !py-1.5 !px-2.5 text-xs">
          <ArrowLeft size={14} /> All Projects
        </Link>
        <span className="font-mono text-xs text-brand-300">{project.projectCode}</span>
        <StatusBadge value={project.status} />
      </div>

      <PageHeader
        title={project.title}
        subtitle={`Client: ${project.client?.name} · Service: ${project.service?.name} · Lead: ${project.assignedPartner?.name || "Unassigned"}`}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Contracted Value" value={formatInr(project.projectValue)} />
        <StatCard label="Collected" value={formatInr(project.amountCollected)} accent="success" />
        <StatCard
          label="Outstanding"
          value={formatInr(project.outstandingBalance)}
          accent={project.outstandingBalance > 0 ? "warn" : "default"}
        />
        <StatCard label="Expected Delivery" value={formatDateIst(project.expectedDeliveryDate)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="portal-card p-4 sm:p-5 space-y-3 text-xs min-w-0">
          <h2 className="font-display text-base font-semibold text-white">Scope & Deliverables</h2>
          <p className="text-ink-300 whitespace-pre-wrap break-words">{project.description || "No description."}</p>
          <div className="border-t border-ink-800 pt-3">
            <p className="font-mono uppercase text-ink-400">Deliverables</p>
            <p className="mt-1 text-ink-200 whitespace-pre-wrap break-words">{project.deliverables || "—"}</p>
          </div>
          <div className="border-t border-ink-800 pt-3">
            <p className="font-mono uppercase text-ink-400">Payment Schedule</p>
            <p className="mt-1 text-ink-200 whitespace-pre-wrap break-words">{project.paymentSchedule || "—"}</p>
          </div>
        </div>

        <div className="portal-card p-4 sm:p-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-white">Milestones</h2>
            {canWrite && (
              <button type="button" onClick={() => setMsOpen(true)} className="btn-outline !py-1.5 !px-3 text-xs">
                <Plus size={13} /> Add Milestone
              </button>
            )}
          </div>
          <div className="mt-4 divide-y divide-ink-800">
            {(project.milestones || []).length === 0 ? (
              <p className="py-6 text-center text-xs text-ink-500">No milestones added yet.</p>
            ) : (
              project.milestones.map((m) => (
                <div key={m.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 py-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-white break-words">{m.title}</p>
                    <p className="text-ink-400">
                      Due {formatDateIst(m.dueDate)} {m.amount ? `· ${formatInr(m.amount)}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <StatusBadge value={m.status} />
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => toggleMilestone(m)}
                        className="btn-outline !py-1.5 !px-2.5 text-xs"
                      >
                        {m.status === "COMPLETED" ? "Reopen" : "Complete"}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Payments Ledger */}
      <div className="portal-card p-4 sm:p-5">
        <h2 className="mb-4 font-display text-base font-semibold text-white">Payment Ledger</h2>
        {(project.payments || []).length === 0 ? (
          <p className="py-6 text-center text-xs text-ink-500">No payments recorded for this project.</p>
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {project.payments.map((p) => (
                <div key={p.id} className="rounded-lg border border-ink-800 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-brand-300">{p.paymentCode}</span>
                    <StatusBadge value={p.status} />
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-ink-400">{p.entryType} · {p.paymentMethod}</span>
                    <span className={`font-mono font-medium tabular-nums ${p.entryType === "REVERSAL" ? "text-red-300" : "text-emerald-300"}`}>
                      {p.entryType === "REVERSAL" ? "-" : ""}{formatInr(p.amount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-ink-400">
                    <span>{formatDateIst(p.paymentDate)}</span>
                    <span className="font-mono truncate">{p.transactionRef || "—"}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="hidden md:block portal-table-wrap">
              <table className="portal-table">
                <thead>
                  <tr><th>Payment ID</th><th>Type</th><th>Date</th><th>Method</th><th>Ref</th><th>Amount</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {project.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="font-mono text-xs">{p.paymentCode}</td>
                      <td className="font-mono text-xs">{p.entryType}</td>
                      <td className="text-xs">{formatDateIst(p.paymentDate)}</td>
                      <td className="text-xs">{p.paymentMethod}</td>
                      <td className="font-mono text-xs">{p.transactionRef || "—"}</td>
                      <td className={`font-mono text-xs tabular-nums ${p.entryType === "REVERSAL" ? "text-red-300" : "text-emerald-300"}`}>
                        {p.entryType === "REVERSAL" ? "-" : ""}{formatInr(p.amount)}
                      </td>
                      <td><StatusBadge value={p.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <Modal open={msOpen} onClose={() => setMsOpen(false)} title="Add Project Milestone" maxWidth="max-w-md">
        <form onSubmit={addMilestone} className="space-y-4">
          <div>
            <label className="portal-label">Title *</label>
            <input required className="portal-input" value={msForm.title} onChange={(e) => setMsForm({ ...msForm, title: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Due Date</label>
            <input type="date" className="portal-input" value={msForm.dueDate} onChange={(e) => setMsForm({ ...msForm, dueDate: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Target Amount (INR)</label>
            <input type="text" inputMode="decimal" className="portal-input" value={msForm.amount} onChange={(e) => setMsForm({ ...msForm, amount: formatInrInput(e.target.value) })} placeholder="e.g. 30,000" />
          </div>
          <div>
            <label className="portal-label">Description</label>
            <textarea rows={2} className="portal-input" value={msForm.description} onChange={(e) => setMsForm({ ...msForm, description: e.target.value })} />
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button type="button" onClick={() => setMsOpen(false)} className="btn-outline w-full sm:w-auto justify-center">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent w-full sm:w-auto justify-center">{saving ? "Adding..." : "Add Milestone"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default ProjectDetailPage;
