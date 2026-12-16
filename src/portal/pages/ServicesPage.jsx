import React, { useCallback, useEffect, useState } from "react";
import { Edit2, Plus } from "lucide-react";
import { api } from "../lib/api";
import { formatInr } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import { ErrorState, LoadingState, Modal, PageHeader, StatusBadge } from "../components/ui/PortalPrimitives";

const emptyForm = { code: "", name: "", description: "", isActive: true, sortOrder: 1 };

const ServicesPortalPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("services.write");

  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get("/services");
      setServices(data || []);
    } catch (err) {
      setError(err.message || "Failed to load services");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm, sortOrder: services.length + 1 });
    setModalOpen(true);
  };

  const openEdit = (s) => {
    setEditing(s);
    setForm({
      code: s.code || "",
      name: s.name || "",
      description: s.description || "",
      isActive: Boolean(s.isActive),
      sortOrder: s.sortOrder ?? 1,
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/services/${editing.id}`, {
          name: form.name,
          description: form.description,
          isActive: form.isActive,
          sortOrder: Number(form.sortOrder || 1),
        });
      } else {
        await api.post("/services", {
          code: form.code,
          name: form.name,
          description: form.description,
          sortOrder: Number(form.sortOrder || 1),
        });
      }
      setModalOpen(false);
      setForm(emptyForm);
      load();
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Service Categories"
        subtitle="VBS service lines including standalone UI/UX Design, AI, Web, Mobile, Cloud and SEO/AEO."
        actions={
          canWrite && (
            <button type="button" onClick={openCreate} className="btn-accent text-xs">
              <Plus size={14} /> Add Service
            </button>
          )
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {services.map((s) => (
          <div key={s.id} className="portal-card p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-brand-300">{s.code}</span>
                <div className="flex items-center gap-1.5">
                  <StatusBadge value={s.isActive ? "ACTIVE" : "INACTIVE"} />
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => openEdit(s)}
                      className="rounded border border-ink-700 p-1.5 text-ink-300 hover:bg-ink-800 hover:text-white"
                      title="Edit service"
                    >
                      <Edit2 size={13} />
                    </button>
                  )}
                </div>
              </div>
              <h2 className="mt-3 font-display text-lg font-semibold text-white">{s.name}</h2>
              <p className="mt-2 text-xs text-ink-400">{s.description}</p>
            </div>
            <dl className="mt-5 grid grid-cols-3 gap-2 border-t border-ink-800 pt-4 text-xs">
              <div><dt className="text-ink-500">Projects</dt><dd className="mt-0.5 font-mono text-white">{s.projectCount}</dd></div>
              <div><dt className="text-ink-500">Contracted</dt><dd className="mt-0.5 font-mono text-ink-200">{formatInr(s.contractedValue)}</dd></div>
              <div><dt className="text-ink-500">Collected</dt><dd className="mt-0.5 font-mono text-emerald-300">{formatInr(s.collectedRevenue)}</dd></div>
            </dl>
          </div>
        ))}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.code}` : "Add Service Category"}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {!editing && (
            <div>
              <label className="portal-label">Code *</label>
              <input required className="portal-input" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="e.g. DATA_ENGINEERING" />
            </div>
          )}
          <div>
            <label className="portal-label">Service Name *</label>
            <input required className="portal-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Description</label>
            <textarea rows={3} className="portal-input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Sort Order</label>
            <input type="number" className="portal-input" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} />
          </div>
          {editing && (
            <label className="flex items-center gap-2 text-xs text-ink-200 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              Service is active
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent">
              {saving ? "Saving..." : editing ? "Save Changes" : "Create"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default ServicesPortalPage;
