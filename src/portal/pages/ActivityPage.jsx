import React, { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { api } from "../lib/api";
import { formatDateTimeIst } from "../lib/format";
import { EmptyState, ErrorState, LoadingState, PageHeader } from "../components/ui/PortalPrimitives";

const ActivityPage = () => {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [entityType, setEntityType] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: "60" });
      if (search) qs.set("search", search);
      if (entityType) qs.set("entityType", entityType);
      const data = await api.get(`/activity-logs?${qs.toString()}`);
      setLogs(data?.items || []);
    } catch (err) {
      setError(err.message || "Failed to load audit logs");
    } finally {
      setLoading(false);
    }
  }, [search, entityType]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Activity & Audit Logs"
        subtitle="Immutable audit trail of logins, financial entries, permission changes and record updates."
      />

      <div className="portal-card p-3 sm:p-4 grid gap-3 grid-cols-1 sm:grid-cols-2">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search summary or action..." className="portal-input pl-8" />
        </div>
        <select value={entityType} onChange={(e) => setEntityType(e.target.value)} className="portal-input">
          <option value="">All entities</option>
          {["user", "role", "client", "project", "payment", "invoice", "amc", "expense", "task", "document", "portfolio", "settings"].map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : logs.length === 0 ? (
        <EmptyState title="No audit logs matched" />
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {logs.map((l) => (
              <div key={l.id} className="portal-card p-4 space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-mono text-brand-300 break-all">{l.action}</span>
                  <span className="font-mono text-[0.7rem] text-ink-400 shrink-0">{l.entityType}{l.entityId ? `#${l.entityId}` : ""}</span>
                </div>
                <p className="text-ink-200 break-words">{l.summary}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-800 pt-2 text-[0.7rem] text-ink-400">
                  <span>{l.user?.name || "System"}</span>
                  <span className="font-mono">{formatDateTimeIst(l.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block portal-table-wrap">
            <table className="portal-table">
              <thead>
                <tr><th>Timestamp (IST)</th><th>User</th><th>Action</th><th>Entity</th><th>Summary</th><th>IP</th></tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="font-mono text-xs text-ink-400 whitespace-nowrap">{formatDateTimeIst(l.createdAt)}</td>
                    <td className="text-xs text-white">{l.user?.name || "System"}</td>
                    <td className="font-mono text-xs text-brand-300">{l.action}</td>
                    <td className="font-mono text-xs text-ink-400">{l.entityType}{l.entityId ? `#${l.entityId}` : ""}</td>
                    <td className="text-xs text-ink-200">{l.summary}</td>
                    <td className="font-mono text-[0.7rem] text-ink-500">{l.ipAddress || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

export default ActivityPage;
