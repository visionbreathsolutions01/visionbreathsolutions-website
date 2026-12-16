import React, { useCallback, useEffect, useState } from "react";
import { Download, Plus, Search } from "lucide-react";
import { api } from "../lib/api";
import { formatDateIst } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import { EmptyState, ErrorState, LoadingState, Modal, PageHeader, StatusBadge } from "../components/ui/PortalPrimitives";

const CATEGORIES = [
  "QUOTATIONS",
  "PROPOSALS",
  "CONTRACTS",
  "NDAS",
  "INVOICES",
  "PAYMENT_RECEIPTS",
  "AMC_AGREEMENTS",
  "DELIVERY_DOCUMENTS",
  "OTHER",
];

const DocumentsPage = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("documents.write");

  const [docs, setDocs] = useState([]);
  const [clients, setClients] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("ALL");
  const [search, setSearch] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [form, setForm] = useState({
    title: "",
    category: "CONTRACTS",
    clientId: "",
    projectId: "",
    notes: "",
    file: null,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (category !== "ALL") qs.set("category", category);
      if (search) qs.set("search", search);
      const [dRows, cRows, pRows] = await Promise.all([
        api.get(`/documents?${qs.toString()}`),
        api.get("/clients").catch(() => []),
        api.get("/projects").catch(() => []),
      ]);
      setDocs(dRows || []);
      setClients(cRows || []);
      setProjects(pRows || []);
    } catch (err) {
      setError(err.message || "Failed to load documents");
    } finally {
      setLoading(false);
    }
  }, [category, search]);

  useEffect(() => {
    load();
  }, [load]);

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!form.file) {
      setFormErr("Please choose a file");
      return;
    }
    setSaving(true);
    setFormErr("");
    try {
      const fd = new FormData();
      fd.append("file", form.file);
      fd.append("title", form.title);
      fd.append("category", form.category);
      if (form.clientId) fd.append("clientId", form.clientId);
      if (form.projectId) fd.append("projectId", form.projectId);
      if (form.notes) fd.append("notes", form.notes);

      await api.post("/documents", fd);
      setModalOpen(false);
      setForm({ title: "", category: "CONTRACTS", clientId: "", projectId: "", notes: "", file: null });
      load();
    } catch (err) {
      setFormErr(err.message || "Upload failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Private Documents"
        subtitle="Authenticated private storage for NDAs, contracts, proposals, receipts and delivery docs. Never exposed publicly."
        actions={
          canWrite && (
            <button type="button" onClick={() => { setFormErr(""); setModalOpen(true); }} className="btn-accent text-xs">
              <Plus size={14} /> Upload Document
            </button>
          )
        }
      />

      <div className="portal-card p-4 grid gap-3 sm:grid-cols-2">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, filename, doc ID..." className="portal-input pl-8" />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="portal-input">
          <option value="ALL">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : docs.length === 0 ? (
        <EmptyState title="No private documents uploaded" description="Upload client contracts, NDAs, proposals or payment receipts." />
      ) : (
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr><th>Doc ID</th><th>Title</th><th>Category</th><th>Client / Project</th><th>Size</th><th>Uploaded</th><th className="text-right">Access</th></tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td className="font-mono text-xs text-brand-300">{d.documentCode}</td>
                  <td>
                    <p className="text-xs font-medium text-white">{d.title}</p>
                    <p className="text-[0.7rem] text-ink-400">{d.originalName}</p>
                  </td>
                  <td><StatusBadge value={d.category} /></td>
                  <td className="text-xs">
                    {d.client?.name || "—"}
                    {d.project && <p className="text-ink-400">{d.project.title}</p>}
                  </td>
                  <td className="font-mono text-xs text-ink-400">{Math.max(1, Math.round(d.sizeBytes / 1024))} KB</td>
                  <td className="text-xs">{formatDateIst(d.createdAt)}</td>
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={() => api.download(`/documents/${d.id}/download`, d.originalName)}
                      className="btn-outline !py-1 !px-2 text-xs"
                    >
                      <Download size={12} /> Download
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Upload Private Document">
        {formErr && <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">{formErr}</div>}
        <form onSubmit={handleUpload} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="portal-label">Document Title *</label>
            <input required className="portal-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Category *</label>
            <select className="portal-input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Client (Optional)</label>
            <select className="portal-input" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })}>
              <option value="">None</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">Project (Optional)</label>
            <select className="portal-input" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
              <option value="">None</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.projectCode} — {p.title}</option>)}
            </select>
          </div>
          <div>
            <label className="portal-label">File (PDF, Image, Office, max 10MB) *</label>
            <input
              type="file"
              required
              onChange={(e) => setForm({ ...form, file: e.target.files?.[0] || null })}
              className="portal-input text-xs"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-accent">{saving ? "Uploading..." : "Upload"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default DocumentsPage;
