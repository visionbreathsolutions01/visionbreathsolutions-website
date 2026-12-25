import React, { useCallback, useEffect, useState } from "react";
import { Edit2, Eye, EyeOff, Plus } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { EmptyState, ErrorState, LoadingState, Modal, PageHeader, StatusBadge } from "../components/ui/PortalPrimitives";

const PortfolioPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("portfolio.write");

  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");

  const [form, setForm] = useState({
    slug: "",
    clientName: "",
    industry: "",
    projectTitle: "",
    serviceProvided: "Web Platforms",
    stackText: "React, Node.js, PostgreSQL",
    description: "",
    completionMonth: String(new Date().getMonth() + 1),
    completionYear: String(new Date().getFullYear()),
    projectUrl: "",
    showOnPublicWebsite: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await api.get("/portfolio");
      setEntries(rows || []);
    } catch (err) {
      setError(err.message || "Failed to load portfolio");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const togglePublic = async (item) => {
    await api.patch(`/portfolio/${item.id}`, {
      showOnPublicWebsite: !item.showOnPublicWebsite,
    });
    load();
  };

  const openEdit = (item) => {
    setEditing(item);
    setForm({
      clientName: item.clientName || "",
      slug: item.slug || "",
      industry: item.industry || "",
      projectTitle: item.projectTitle || "",
      serviceProvided: item.serviceProvided || "",
      stackText: Array.isArray(item.stackJson) ? item.stackJson.join(", ") : "",
      description: item.description || item.projectDescription || "",
      completionMonth: item.completionMonth ? String(item.completionMonth) : "",
      completionYear: item.completionYear ? String(item.completionYear) : String(new Date().getFullYear()),
      projectUrl: item.projectUrl || "",
      showOnPublicWebsite: Boolean(item.showOnPublicWebsite),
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
        slug: form.slug || form.projectTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        clientName: form.clientName,
        industry: form.industry || undefined,
        projectTitle: form.projectTitle,
        serviceProvided: form.serviceProvided,
        stack: form.stackText.split(",").map((s) => s.trim()).filter(Boolean),
        description: form.description,
        completionMonth: form.completionMonth ? Number(form.completionMonth) : undefined,
        completionYear: Number(form.completionYear),
        projectUrl: form.projectUrl || undefined,
        showOnPublicWebsite: form.showOnPublicWebsite,
      };
      if (editing) {
        await api.patch(`/portfolio/${editing.id}`, payload);
      } else {
        await api.post("/portfolio", payload);
      }
      setModalOpen(false);
      setEditing(null);
      load();
    } catch (err) {
      setFormErr(err.message || "Failed to create portfolio entry");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Public Client Portfolio"
        subtitle="Only entries explicitly toggled 'Show on Public Website' are exposed on the public API. Never exposes contacts, payments, or internal notes."
        actions={
          canWrite && (
            <button type="button" onClick={() => { setFormErr(""); setModalOpen(true); }} className="btn-accent text-xs">
              <Plus size={14} /> Add Portfolio Entry
            </button>
          )
        }
      />

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : entries.length === 0 ? (
        <EmptyState
          title="No database portfolio entries yet"
          description="Until approved entries are added here, the public website continues displaying its verified static portfolio."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {entries.map((item) => (
            <div key={item.id} className="portal-card p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs text-brand-300">
                      {item.clientName} · {item.completionMonth ? `${item.completionMonth}/` : ""}{item.completionYear}
                    </p>
                    <h2 className="mt-1 font-display text-base font-semibold text-white">{item.projectTitle}</h2>
                  </div>
                  <StatusBadge
                    value={item.showOnPublicWebsite ? "ACTIVE" : "INACTIVE"}
                    label={item.showOnPublicWebsite ? "Public" : "Private"}
                  />
                </div>
                <p className="mt-2 text-xs text-ink-300">{item.description}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="tag">{item.serviceProvided}</span>
                  {Array.isArray(item.stackJson) && item.stackJson.map((s) => <span key={s} className="tag">{s}</span>)}
                </div>
              </div>

              {canWrite && (
                <div className="flex items-center justify-between gap-2 border-t border-ink-800 pt-3">
                  <button
                    type="button"
                    onClick={() => openEdit(item)}
                    className="btn-outline !py-1.5 !px-3 text-xs"
                  >
                    <Edit2 size={13} /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => togglePublic(item)}
                    className={`btn !py-1.5 !px-3 text-xs ${item.showOnPublicWebsite ? "bg-emerald-600/20 text-emerald-300 border border-emerald-500/30" : "btn-outline"}`}
                  >
                    {item.showOnPublicWebsite ? <Eye size={13} /> : <EyeOff size={13} />}
                    {item.showOnPublicWebsite ? "Approved & Visible" : "Hidden (Approve)"}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => { setModalOpen(false); setEditing(null); }} title={editing ? "Edit Portfolio Entry" : "Add Public Portfolio Entry"}>
        {formErr && <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">{formErr}</div>}
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="portal-label">Client / Company Name *</label>
            <input required className="portal-input" value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Slug *</label>
            <input required className="portal-input" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="e.g. zionic-arc" />
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Project Title *</label>
            <input required className="portal-input" value={form.projectTitle} onChange={(e) => setForm({ ...form, projectTitle: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Service Provided *</label>
            <input required className="portal-input" value={form.serviceProvided} onChange={(e) => setForm({ ...form, serviceProvided: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Industry</label>
            <input className="portal-input" value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Completion Year *</label>
            <input type="number" required className="portal-input" value={form.completionYear} onChange={(e) => setForm({ ...form, completionYear: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Project URL</label>
            <input className="portal-input" value={form.projectUrl} onChange={(e) => setForm({ ...form, projectUrl: e.target.value })} placeholder="https://..." />
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Tech Stack (comma separated)</label>
            <input className="portal-input" value={form.stackText} onChange={(e) => setForm({ ...form, stackText: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Public Description *</label>
            <textarea required rows={3} className="portal-input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="flex items-center gap-2 text-xs text-ink-200 cursor-pointer">
              <input type="checkbox" checked={form.showOnPublicWebsite} onChange={(e) => setForm({ ...form, showOnPublicWebsite: e.target.checked })} />
              Show on Public Website (requires client approval)
            </label>
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent">{saving ? "Saving..." : "Save Entry"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default PortfolioPage;
