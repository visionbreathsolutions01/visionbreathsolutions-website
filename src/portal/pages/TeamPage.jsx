import React, { useCallback, useEffect, useState } from "react";
import { Edit2, Plus } from "lucide-react";
import { api } from "../lib/api";
import { formatDateTimeIst } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import { ErrorState, LoadingState, Modal, PageHeader, StatusBadge } from "../components/ui/PortalPrimitives";

const TeamPage = () => {
  const { user: currentUser, hasPermission } = useAuth();
  const canManageUsers = hasPermission("users.manage");

  const [team, setTeam] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [form, setForm] = useState({
    name: "",
    email: "",
    designation: "",
    roleId: "2",
    isActive: true,
    password: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, roleRows] = await Promise.all([
        api.get("/team"),
        canManageUsers ? api.get("/roles").catch(() => []) : Promise.resolve([]),
      ]);
      setTeam(rows || []);
      setRoles(roleRows || []);
    } catch (err) {
      setError(err.message || "Failed to load team");
    } finally {
      setLoading(false);
    }
  }, [canManageUsers]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: "",
      email: "",
      designation: "",
      roleId: roles[1]?.id ? String(roles[1].id) : "2",
      isActive: true,
      password: "",
    });
    setFormErr("");
    setModalOpen(true);
  };

  const openEdit = (u) => {
    setEditing(u);
    setForm({
      name: u.name || "",
      email: u.email || "",
      designation: u.designation || "",
      roleId: u.role?.id ? String(u.role.id) : "1",
      isActive: Boolean(u.isActive),
      password: "",
    });
    setFormErr("");
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormErr("");
    try {
      if (editing) {
        const payload = {
          name: form.name,
          email: form.email,
          designation: form.designation,
          roleId: Number(form.roleId),
          isActive: form.isActive,
        };
        if (form.password) payload.resetPassword = form.password;
        await api.patch(`/users/${editing.id}`, payload);
      } else {
        await api.post("/users", {
          name: form.name,
          email: form.email,
          designation: form.designation,
          roleId: Number(form.roleId),
          password: form.password,
        });
      }
      setModalOpen(false);
      load();
    } catch (err) {
      setFormErr(err.message || "Unable to save team member");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Team & Partners"
        subtitle="Partner responsibilities, assigned projects, task progress, and recent activity."
        actions={
          canManageUsers && (
            <button type="button" onClick={openCreate} className="btn-accent text-xs">
              <Plus size={14} /> Add Member
            </button>
          )
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        {team.map((u) => (
          <div key={u.id} className="portal-card p-5 flex flex-col justify-between space-y-4">
            <div>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-semibold text-white truncate">{u.name}</h2>
                  <p className="text-xs text-brand-300">{u.designation}</p>
                  <p className="mt-1 font-mono text-[0.7rem] text-ink-400 truncate">{u.email}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <StatusBadge value={u.isActive ? "ACTIVE" : "INACTIVE"} />
                  {canManageUsers && (
                    <button
                      type="button"
                      onClick={() => openEdit(u)}
                      className="rounded border border-ink-700 p-1.5 text-ink-300 hover:bg-ink-800 hover:text-white"
                      title="Edit member details"
                    >
                      <Edit2 size={13} />
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 rounded border border-ink-800 bg-ink-950/60 p-3 text-center text-xs">
                <div>
                  <p className="font-mono text-base font-semibold text-white">{u.assignedProjects?.length || 0}</p>
                  <p className="text-[0.65rem] text-ink-400">Projects</p>
                </div>
                <div>
                  <p className="font-mono text-base font-semibold text-emerald-300">{u.taskStats?.completed || 0}</p>
                  <p className="text-[0.65rem] text-ink-400">Completed</p>
                </div>
                <div>
                  <p className="font-mono text-base font-semibold text-amber-300">{u.taskStats?.pending || 0}</p>
                  <p className="text-[0.65rem] text-ink-400">Pending</p>
                </div>
              </div>

              <div className="mt-4">
                <p className="font-mono text-[0.65rem] uppercase text-ink-400">Assigned Projects</p>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {(u.assignedProjects || []).length === 0 ? (
                    <li className="text-ink-500">None assigned</li>
                  ) : (
                    u.assignedProjects.slice(0, 4).map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-2 text-ink-200">
                        <span className="truncate">{p.projectCode} — {p.title}</span>
                        <StatusBadge value={p.status} />
                      </li>
                    ))
                  )}
                </ul>
              </div>
            </div>

            <div className="border-t border-ink-800 pt-3 flex items-center justify-between gap-2">
              <p className="font-mono text-[0.65rem] text-ink-500">
                Role: {u.role?.name || "—"}
              </p>
              <p className="font-mono text-[0.65rem] text-ink-500">
                {formatDateTimeIst(u.lastLoginAt)}
              </p>
            </div>
          </div>
        ))}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.name}` : "Add Team Member"}
        maxWidth="max-w-lg"
      >
        {formErr && (
          <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
            {formErr}
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="portal-label">Full Name *</label>
            <input required className="portal-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Email *</label>
            <input type="email" required className="portal-input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Designation *</label>
            <input required className="portal-input" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Role *</label>
            <select className="portal-input" value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })}>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="portal-label">
              {editing ? "Reset Password (leave blank to keep current)" : "Initial Password (min 10 chars) *"}
            </label>
            <input
              type="password"
              minLength={10}
              required={!editing}
              className="portal-input"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder={editing ? "••••••••••" : "Min 10 characters"}
            />
          </div>
          {editing && editing.id !== currentUser?.id && (
            <label className="flex items-center gap-2 text-xs text-ink-200 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              Account is active
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent">
              {saving ? "Saving..." : editing ? "Save Changes" : "Create Account"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default TeamPage;
