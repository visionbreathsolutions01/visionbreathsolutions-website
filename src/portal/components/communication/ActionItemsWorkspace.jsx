import React, { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { api } from "../../lib/api";
import { formatDateIst } from "../../lib/format";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatCard,
  StatusBadge,
} from "../ui/PortalPrimitives";

const ACTION_STATUSES = ["PENDING", "IN_PROGRESS", "COMPLETED", "OVERDUE"];

const ActionItemsWorkspace = ({ directory, onOpenMeeting }) => {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("ALL");
  const [assignedToId, setAssignedToId] = useState("");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (status !== "ALL") qs.set("status", status);
      if (assignedToId) qs.set("assignedToId", assignedToId);
      const rows = await api.get(`/communication/action-items?${qs.toString()}`);
      setItems(rows || []);
    } catch (err) {
      setError(err.message || "Failed to load action items");
    } finally {
      setLoading(false);
    }
  }, [status, assignedToId]);

  useEffect(() => {
    load();
  }, [load]);

  const updateStatus = async (id, nextStatus) => {
    await api.patch(`/communication/action-items/${id}`, { status: nextStatus });
    load();
  };

  const filtered = items.filter((i) => {
    if (!search.trim()) return true;
    const s = search.toLowerCase();
    return (
      String(i.description || "").toLowerCase().includes(s) ||
      String(i.meetingCode || "").toLowerCase().includes(s) ||
      String(i.meetingTitle || "").toLowerCase().includes(s) ||
      String(i.assignedToName || "").toLowerCase().includes(s)
    );
  });

  const overdueCount = items.filter((i) => (i.computedStatus || i.status) === "OVERDUE").length;
  const completedCount = items.filter((i) => i.status === "COMPLETED").length;
  const openCount = items.length - completedCount;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total Action Items" value={items.length} />
        <StatCard label="Open / Active" value={openCount} accent="brand" />
        <StatCard label="Completed" value={completedCount} accent="success" />
        <StatCard label="Overdue" value={overdueCount} accent={overdueCount > 0 ? "danger" : "default"} />
      </div>

      <div className="portal-card p-3 sm:p-4 grid gap-3 grid-cols-1 sm:grid-cols-3">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search action item or meeting..."
            className="portal-input pl-8"
          />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="portal-input">
          <option value="ALL">All statuses</option>
          {ACTION_STATUSES.map((s) => (
            <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
          ))}
        </select>
        <select
          value={assignedToId}
          onChange={(e) => setAssignedToId(e.target.value)}
          className="portal-input"
        >
          <option value="">All assignees</option>
          {directory.map((u) => (
            <option key={u.id} value={u.id}>{u.name}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <LoadingState label="Loading action items..." />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No meeting action items yet"
          description="Approved Minutes of Meeting automatically sync assigned action items here and into the portal Task Tracker."
        />
      ) : (
        <>
          {/* Mobile cards */}
          <div className="space-y-3 md:hidden">
            {filtered.map((item) => {
              const effectiveStatus = item.computedStatus || item.status;
              return (
                <div key={item.id} className="portal-card p-4 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenMeeting?.(item.meetingId)}
                      className="font-mono text-brand-300 hover:underline text-left"
                    >
                      {item.meetingCode} — {item.meetingTitle}
                    </button>
                    <StatusBadge value={item.priority} />
                  </div>
                  <p className="font-medium text-white break-words">{item.description}</p>
                  <div className="grid grid-cols-2 gap-2 border-t border-ink-800 pt-2">
                    <div>
                      <p className="font-mono text-[0.625rem] uppercase text-ink-400">Assignee</p>
                      <p className="text-ink-200">{item.assignedToName || "Not Specified"}</p>
                    </div>
                    <div>
                      <p className="font-mono text-[0.625rem] uppercase text-ink-400">Deadline</p>
                      <p className="text-ink-200">
                        {item.dueDate ? formatDateIst(item.dueDate) : item.deadline || "Not Specified"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <StatusBadge value={effectiveStatus} />
                    <select
                      value={item.status}
                      onChange={(e) => updateStatus(item.id, e.target.value)}
                      className="portal-input !w-auto !py-1 !text-xs"
                    >
                      {ACTION_STATUSES.map((s) => (
                        <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block portal-table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>Meeting</th>
                  <th>Action Item</th>
                  <th>Assigned To</th>
                  <th>Priority</th>
                  <th>Deadline</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const effectiveStatus = item.computedStatus || item.status;
                  return (
                    <tr key={item.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => onOpenMeeting?.(item.meetingId)}
                          className="font-mono text-xs text-brand-300 hover:underline text-left"
                        >
                          {item.meetingCode}
                        </button>
                        <p className="text-[0.7rem] text-ink-400 truncate max-w-[180px]">
                          {item.meetingTitle}
                        </p>
                      </td>
                      <td className="text-xs font-medium text-white max-w-md">{item.description}</td>
                      <td className="text-xs">{item.assignedToName || "Not Specified"}</td>
                      <td><StatusBadge value={item.priority} /></td>
                      <td className="text-xs">
                        {item.dueDate ? formatDateIst(item.dueDate) : item.deadline || "Not Specified"}
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          {effectiveStatus === "OVERDUE" && <StatusBadge value="OVERDUE" />}
                          <select
                            value={item.status}
                            onChange={(e) => updateStatus(item.id, e.target.value)}
                            className="portal-input !w-auto !py-1 !text-xs"
                          >
                            {ACTION_STATUSES.map((s) => (
                              <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                            ))}
                          </select>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

export default ActionItemsWorkspace;
