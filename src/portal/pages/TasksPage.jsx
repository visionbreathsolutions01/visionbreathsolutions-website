import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import { api } from "../lib/api";
import { formatDateIst } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import { EmptyState, ErrorState, LoadingState, Modal, PageHeader, StatusBadge } from "../components/ui/PortalPrimitives";

const TASK_STATUSES = ["TODO", "IN_PROGRESS", "REVIEW", "COMPLETED", "CANCELLED"];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"];

const TasksPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("tasks.write");

  const [tasks, setTasks] = useState([]);
  const [projects, setProjects] = useState([]);
  const [team, setTeam] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("ALL");
  const [search, setSearch] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: "",
    description: "",
    projectId: "",
    assignedToId: "",
    priority: "MEDIUM",
    startDate: "",
    dueDate: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (status !== "ALL") qs.set("status", status);
      if (search) qs.set("search", search);
      const [tRows, pRows, uRows] = await Promise.all([
        api.get(`/tasks?${qs.toString()}`),
        api.get("/projects").catch(() => []),
        api.get("/team").catch(() => []),
      ]);
      setTasks(tRows || []);
      setProjects(pRows || []);
      setTeam(uRows || []);
    } catch (err) {
      setError(err.message || "Failed to load tasks");
    } finally {
      setLoading(false);
    }
  }, [status, search]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/tasks", {
        title: form.title,
        description: form.description || undefined,
        projectId: form.projectId ? Number(form.projectId) : undefined,
        assignedToId: form.assignedToId ? Number(form.assignedToId) : undefined,
        priority: form.priority,
        startDate: form.startDate || undefined,
        dueDate: form.dueDate || undefined,
      });
      setModalOpen(false);
      setForm({ title: "", description: "", projectId: "", assignedToId: "", priority: "MEDIUM", startDate: "", dueDate: "" });
      load();
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (taskId, nextStatus) => {
    await api.patch(`/tasks/${taskId}`, { status: nextStatus });
    load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Task Tracker"
        subtitle="Simple operational task tracker linked to VBS projects and partners."
        actions={
          canWrite && (
            <button type="button" onClick={() => setModalOpen(true)} className="btn-accent w-full sm:w-auto justify-center text-xs">
              <Plus size={14} /> New Task
            </button>
          )
        }
      />

      <div className="portal-card p-3 sm:p-4 grid gap-3 grid-cols-1 sm:grid-cols-2">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search task code or title..." className="portal-input pl-8" />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="portal-input">
          <option value="ALL">All statuses</option>
          {TASK_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : tasks.length === 0 ? (
        <EmptyState title="No tasks found" description="Create a task and assign it to a partner." />
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {tasks.map((t) => (
              <div key={t.id} className="portal-card p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-brand-300">{t.taskCode}</span>
                    <p className="mt-0.5 font-medium text-white break-words">{t.title}</p>
                    {t.description && <p className="mt-0.5 text-ink-400 break-words">{t.description}</p>}
                  </div>
                  <StatusBadge value={t.priority} />
                </div>
                <div className="grid grid-cols-2 gap-2 border-t border-ink-800 pt-2.5">
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Project</p>
                    <p className="text-ink-200 break-words">{t.project ? `${t.project.projectCode} — ${t.project.title}` : "—"}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Assigned To</p>
                    <p className="text-ink-200 break-words">{t.assignedTo?.name || "Unassigned"}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Due Date</p>
                    <p className="text-ink-200">{formatDateIst(t.dueDate)}</p>
                  </div>
                  <div>
                    <p className="font-mono text-[0.65rem] uppercase text-ink-400">Status</p>
                    {canWrite ? (
                      <select
                        value={t.status}
                        onChange={(e) => updateStatus(t.id, e.target.value)}
                        className="portal-input mt-1 !py-1.5 !text-xs"
                        aria-label={`Status for ${t.taskCode}`}
                      >
                        {TASK_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                      </select>
                    ) : (
                      <div className="mt-1"><StatusBadge value={t.status} /></div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block portal-table-wrap">
            <table className="portal-table">
              <thead>
                <tr><th>Task ID</th><th>Title</th><th>Project</th><th>Assigned To</th><th>Priority</th><th>Due Date</th><th>Status</th></tr>
              </thead>
              <tbody>
                {tasks.map((t) => (
                  <tr key={t.id}>
                    <td className="font-mono text-xs text-brand-300">{t.taskCode}</td>
                    <td>
                      <p className="text-xs font-medium text-white">{t.title}</p>
                      {t.description && <p className="text-xs text-ink-400 truncate max-w-xs">{t.description}</p>}
                    </td>
                    <td className="text-xs">{t.project ? `${t.project.projectCode} — ${t.project.title}` : "—"}</td>
                    <td className="text-xs">{t.assignedTo?.name || "Unassigned"}</td>
                    <td><StatusBadge value={t.priority} /></td>
                    <td className="text-xs">{formatDateIst(t.dueDate)}</td>
                    <td>
                      {canWrite ? (
                        <select
                          value={t.status}
                          onChange={(e) => updateStatus(t.id, e.target.value)}
                          className="portal-input !w-auto !py-1 !text-xs"
                        >
                          {TASK_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                        </select>
                      ) : (
                        <StatusBadge value={t.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Create Task">
        <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="portal-label">Title *</label>
            <input required className="portal-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Project</label>
            <select className="portal-input" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
              <option value="">General</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.projectCode} — {p.title}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Assign Partner</label>
            <select className="portal-input" value={form.assignedToId} onChange={(e) => setForm({ ...form, assignedToId: e.target.value })}>
              <option value="">Unassigned</option>
              {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Priority</label>
            <select className="portal-input" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Due Date</label>
            <input type="date" className="portal-input" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Description</label>
            <textarea rows={3} className="portal-input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="sm:col-span-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline w-full sm:w-auto justify-center">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent w-full sm:w-auto justify-center">{saving ? "Saving..." : "Create Task"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default TasksPage;
