import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit2,
  FileText,
  List,
  Play,
  Plus,
  Search,
  Shield,
  Users,
  Video,
  XCircle,
} from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  StatusBadge,
} from "../ui/PortalPrimitives";

const MEETING_TABS = [
  { id: "upcoming", label: "Upcoming" },
  { id: "today", label: "Today" },
  { id: "ongoing", label: "Ongoing" },
  { id: "past", label: "Past" },
  { id: "mine", label: "Created by Me" },
  { id: "invited", label: "Invited to" },
  { id: "cancelled", label: "Cancelled" },
  { id: "all", label: "All" },
];

const TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
];

function formatInTimezone(iso, tz = "Asia/Kolkata") {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: tz,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

function getLocalDateInput(d = new Date()) {
  const yr = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const dy = String(d.getDate()).padStart(2, "0");
  return `${yr}-${mo}-${dy}`;
}

const MeetingsWorkspace = ({ socket, directory, onJoinRoom, onOpenDetails }) => {
  const { user } = useAuth();
  const isAdmin =
    user?.roleCode === "SUPER_ADMIN" ||
    (user?.permissions || []).includes("meetings.manage_all");

  const [tab, setTab] = useState("upcoming");
  const [viewMode, setViewMode] = useState("list"); // 'list' | 'calendar'
  const [search, setSearch] = useState("");
  const [meetings, setMeetings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Calendar month navigation
  const [calCursor, setCalCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  // Schedule / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const [form, setForm] = useState({
    title: "",
    description: "",
    agenda: "",
    date: getLocalDateInput(),
    startTime: "10:00",
    endTime: "11:00",
    timeZone: "Asia/Kolkata",
    participantIds: [],
    privacy: "PRIVATE",
    recordingPreference: "OPTIONAL_WITH_CONSENT",
    transcriptionEnabled: true,
    recurrenceFreq: "NONE",
    recurrenceCount: 4,
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      qs.set("tab", viewMode === "calendar" ? "all" : tab);
      if (search) qs.set("search", search);
      const rows = await api.get(`/communication/meetings?${qs.toString()}`);
      setMeetings(rows || []);
    } catch (err) {
      setError(err.message || "Failed to load meetings");
    } finally {
      setLoading(false);
    }
  }, [tab, search, viewMode]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!socket) return undefined;
    const refresh = () => load();
    socket.on("meeting:list-updated", refresh);
    socket.on("meeting:status", refresh);
    return () => {
      socket.off("meeting:list-updated", refresh);
      socket.off("meeting:status", refresh);
    };
  }, [socket, load]);

  const openSchedule = () => {
    setEditing(null);
    setFormErr("");
    setForm({
      title: "",
      description: "",
      agenda: "",
      date: getLocalDateInput(),
      startTime: "10:00",
      endTime: "11:00",
      timeZone: "Asia/Kolkata",
      participantIds: directory.filter((u) => u.id !== user?.id).map((u) => u.id),
      privacy: "PRIVATE",
      recordingPreference: "OPTIONAL_WITH_CONSENT",
      transcriptionEnabled: true,
      recurrenceFreq: "NONE",
      recurrenceCount: 4,
    });
    setModalOpen(true);
  };

  const openEdit = (m) => {
    const startDt = new Date(m.scheduledStart);
    const endDt = new Date(m.scheduledEnd);
    const pad2 = (n) => String(n).padStart(2, "0");
    setEditing(m);
    setFormErr("");
    setForm({
      title: m.title || "",
      description: m.description || "",
      agenda: m.agenda || "",
      date: `${startDt.getFullYear()}-${pad2(startDt.getMonth() + 1)}-${pad2(startDt.getDate())}`,
      startTime: `${pad2(startDt.getHours())}:${pad2(startDt.getMinutes())}`,
      endTime: `${pad2(endDt.getHours())}:${pad2(endDt.getMinutes())}`,
      timeZone: m.timeZone || "Asia/Kolkata",
      participantIds: m.participantIds || [],
      privacy: m.privacy || "PRIVATE",
      recordingPreference: m.recordingPreference || "OPTIONAL_WITH_CONSENT",
      transcriptionEnabled: Boolean(m.transcriptionEnabled),
      recurrenceFreq: "NONE",
      recurrenceCount: 1,
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormErr("");
    try {
      const startIso = new Date(`${form.date}T${form.startTime}:00`).toISOString();
      const endIso = new Date(`${form.date}T${form.endTime}:00`).toISOString();
      if (new Date(endIso) <= new Date(startIso)) {
        setFormErr("End time must be after start time");
        setSaving(false);
        return;
      }

      if (editing) {
        await api.patch(`/communication/meetings/${editing.id}`, {
          title: form.title,
          description: form.description || undefined,
          agenda: form.agenda || undefined,
          scheduledStart: startIso,
          scheduledEnd: endIso,
          timeZone: form.timeZone,
          participantIds: form.participantIds,
          privacy: form.privacy,
          recordingPreference: form.recordingPreference,
          transcriptionEnabled: form.transcriptionEnabled,
        });
      } else {
        await api.post("/communication/meetings", {
          title: form.title,
          description: form.description || undefined,
          agenda: form.agenda || undefined,
          scheduledStart: startIso,
          scheduledEnd: endIso,
          timeZone: form.timeZone,
          participantIds: form.participantIds,
          privacy: form.privacy,
          recordingPreference: form.recordingPreference,
          transcriptionEnabled: form.transcriptionEnabled,
          recurrence:
            form.recurrenceFreq === "NONE"
              ? { frequency: "NONE" }
              : {
                  frequency: form.recurrenceFreq,
                  interval: 1,
                  count: Number(form.recurrenceCount || 4),
                },
        });
      }
      setModalOpen(false);
      load();
    } catch (err) {
      setFormErr(err.message || "Failed to save meeting");
    } finally {
      setSaving(false);
    }
  };

  const handleCancelMeeting = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await api.post(`/communication/meetings/${cancelTarget.id}/cancel`, {
        reason: cancelReason || undefined,
      });
      setCancelTarget(null);
      setCancelReason("");
      load();
    } finally {
      setCancelling(false);
    }
  };

  const calendarDays = useMemo(() => {
    const year = calCursor.getFullYear();
    const month = calCursor.getMonth();
    const firstDayIdx = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDayIdx; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const dayMeetings = meetings.filter((m) => {
        const dt = new Date(m.scheduledStart);
        const mk = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
        return mk === key;
      });
      cells.push({ day: d, key, dayMeetings });
    }
    return cells;
  }, [calCursor, meetings]);

  return (
    <div className="space-y-4">
      {/* Controls Bar */}
      <div className="portal-card p-3 sm:p-4 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search meeting ID, title, agenda, or organizer..."
              className="portal-input pl-8"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-ink-800 bg-ink-900 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs ${
                  viewMode === "list" ? "bg-brand-600 text-white" : "text-ink-300 hover:text-white"
                }`}
              >
                <List size={13} /> List
              </button>
              <button
                type="button"
                onClick={() => setViewMode("calendar")}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs ${
                  viewMode === "calendar" ? "bg-brand-600 text-white" : "text-ink-300 hover:text-white"
                }`}
              >
                <CalendarIcon size={13} /> Calendar
              </button>
            </div>

            <button
              type="button"
              onClick={openSchedule}
              className="btn-accent w-full sm:w-auto justify-center text-xs"
            >
              <Plus size={14} /> Schedule Meeting
            </button>
          </div>
        </div>

        {viewMode === "list" && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {MEETING_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  tab === t.id
                    ? "bg-brand-600/20 text-brand-300 border border-brand-500/40"
                    : "border border-ink-800 bg-ink-900/60 text-ink-300 hover:text-white"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <LoadingState label="Loading meetings..." />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : viewMode === "calendar" ? (
        <div className="portal-card p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-white">
              {calCursor.toLocaleString("en-IN", { month: "long", year: "numeric" })}
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setCalCursor((c) => new Date(c.getFullYear(), c.getMonth() - 1, 1))
                }
                className="btn-outline !p-1.5"
                aria-label="Previous month"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                onClick={() =>
                  setCalCursor((c) => new Date(c.getFullYear(), c.getMonth() + 1, 1))
                }
                className="btn-outline !p-1.5"
                aria-label="Next month"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto -mx-1 px-1">
            <div className="min-w-[560px] space-y-1.5">
              <div className="grid grid-cols-7 gap-1.5 text-center font-mono text-[0.65rem] uppercase text-ink-400">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <div key={d} className="py-1">{d}</div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1.5">
                {calendarDays.map((cell, idx) =>
                  !cell ? (
                    <div key={`empty-${idx}`} className="min-h-[78px] rounded border border-ink-800/40 bg-ink-950/30" />
                  ) : (
                    <div
                      key={cell.key}
                      className="min-h-[78px] rounded border border-ink-800 bg-ink-950/60 p-1.5 text-left"
                    >
                      <p className="font-mono text-[0.6875rem] text-ink-400">{cell.day}</p>
                      <div className="mt-1 space-y-1">
                        {cell.dayMeetings.slice(0, 3).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => onOpenDetails(m.id)}
                            className="block w-full truncate rounded bg-brand-600/20 px-1.5 py-0.5 text-left text-[0.65rem] text-brand-200 hover:bg-brand-600/35"
                            title={m.title}
                          >
                            {m.title}
                          </button>
                        ))}
                        {cell.dayMeetings.length > 3 && (
                          <p className="font-mono text-[0.6rem] text-ink-500">
                            +{cell.dayMeetings.length - 3} more
                          </p>
                        )}
                      </div>
                    </div>
                  ),
                )}
              </div>
            </div>
          </div>
        </div>
      ) : meetings.length === 0 ? (
        <EmptyState
          title="No meetings in this view"
          description="Any authenticated portal team member can schedule internal meetings and invite participants."
          action={
            <button type="button" onClick={openSchedule} className="btn-accent text-xs">
              <Plus size={14} /> Schedule Meeting
            </button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {meetings.map((m) => {
            const canManage = Number(m.organizerId) === user?.id || isAdmin;
            const isCancelled = m.meetingStatus === "CANCELLED";
            return (
              <div key={m.id} className="portal-card p-4 sm:p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-xs text-brand-300">{m.meetingCode}</span>
                      <h3 className="mt-0.5 font-display text-base font-semibold text-white break-words">
                        {m.title}
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge value={m.privacy} />
                      <StatusBadge value={m.meetingStatus} />
                    </div>
                  </div>

                  {m.agenda && (
                    <p className="text-xs text-ink-300 line-clamp-2">{m.agenda}</p>
                  )}

                  <div className="grid gap-1.5 text-xs text-ink-400">
                    <p className="flex items-center gap-1.5">
                      <Clock size={13} className="shrink-0 text-ink-500" />
                      <span>
                        {formatInTimezone(m.scheduledStart, m.timeZone)} ({m.durationMinutes} min · {m.timeZone})
                      </span>
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Users size={13} className="shrink-0 text-ink-500" />
                      <span className="truncate">
                        Host: {m.organizer?.name} · {m.participants?.length || 0} participants
                      </span>
                    </p>
                    {m.recordingPreference !== "DISABLED" && (
                      <p className="flex items-center gap-1.5 text-[0.7rem] text-ink-400">
                        <Shield size={12} className="shrink-0 text-brand-300" />
                        <span>
                          Recording: {m.recordingPreference.replace(/_/g, " ")}
                          {m.transcriptionEnabled ? " · AI Transcription Enabled" : ""}
                        </span>
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-800 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!isCancelled && m.meetingStatus !== "COMPLETED" && (
                      <button
                        type="button"
                        onClick={() => onJoinRoom(m)}
                        className="btn-accent !py-1.5 !px-3 text-xs"
                      >
                        <Video size={13} /> Join Meeting
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenDetails(m.id)}
                      className="btn-outline !py-1.5 !px-2.5 text-xs"
                    >
                      <FileText size={13} /> Details & MOM
                    </button>
                  </div>

                  {canManage && !isCancelled && m.meetingStatus !== "COMPLETED" && (
                    <div className="flex items-center gap-1">
                      {m.meetingStatus === "SCHEDULED" && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.post(`/communication/meetings/${m.id}/start`);
                            load();
                          }}
                          className="btn-outline !py-1 !px-2 text-xs text-emerald-300"
                          title="Start meeting"
                        >
                          <Play size={12} /> Start
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEdit(m)}
                        className="rounded border border-ink-700 p-1.5 text-ink-300 hover:bg-ink-800 hover:text-white"
                        title="Edit meeting"
                      >
                        <Edit2 size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCancelTarget(m);
                          setCancelReason("");
                        }}
                        className="rounded border border-red-500/30 p-1.5 text-red-300 hover:bg-red-500/10"
                        title="Cancel meeting"
                      >
                        <XCircle size={13} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Schedule / Edit Meeting Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Meeting ${editing.meetingCode}` : "Schedule Meeting"}
        subtitle="All authenticated portal users can schedule meetings and invite participants."
        maxWidth="max-w-2xl"
      >
        {formErr && (
          <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
            {formErr}
          </div>
        )}
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="portal-label">Meeting Title *</label>
            <input
              required
              className="portal-input"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Weekly Sprint & Client Delivery Review"
            />
          </div>

          <div>
            <label className="portal-label">Date *</label>
            <input
              type="date"
              required
              className="portal-input"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          </div>

          <div>
            <label className="portal-label">Time Zone *</label>
            <select
              className="portal-input"
              value={form.timeZone}
              onChange={(e) => setForm({ ...form, timeZone: e.target.value })}
            >
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>{tz}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="portal-label">Start Time *</label>
            <input
              type="time"
              required
              className="portal-input"
              value={form.startTime}
              onChange={(e) => setForm({ ...form, startTime: e.target.value })}
            />
          </div>

          <div>
            <label className="portal-label">End Time *</label>
            <input
              type="time"
              required
              className="portal-input"
              value={form.endTime}
              onChange={(e) => setForm({ ...form, endTime: e.target.value })}
            />
          </div>

          <div>
            <label className="portal-label">Privacy</label>
            <select
              className="portal-input"
              value={form.privacy}
              onChange={(e) => setForm({ ...form, privacy: e.target.value })}
            >
              <option value="PRIVATE">Private (Invited Participants Only)</option>
              <option value="TEAM_INTERNAL">Team Internal (All Active Portal Staff)</option>
            </select>
          </div>

          <div>
            <label className="portal-label">Recording Preference (Consent Required)</label>
            <select
              className="portal-input"
              value={form.recordingPreference}
              onChange={(e) => setForm({ ...form, recordingPreference: e.target.value })}
            >
              <option value="OPTIONAL_WITH_CONSENT">Optional (With Participant Consent)</option>
              <option value="REQUIRED_WITH_CONSENT">Required (With Explicit Consent)</option>
              <option value="DISABLED">Recording Disabled</option>
            </select>
          </div>

          {!editing && (
            <>
              <div>
                <label className="portal-label">Recurrence</label>
                <select
                  className="portal-input"
                  value={form.recurrenceFreq}
                  onChange={(e) => setForm({ ...form, recurrenceFreq: e.target.value })}
                >
                  <option value="NONE">One-time Meeting</option>
                  <option value="DAILY">Daily</option>
                  <option value="WEEKLY">Weekly</option>
                  <option value="MONTHLY">Monthly</option>
                </select>
              </div>
              {form.recurrenceFreq !== "NONE" && (
                <div>
                  <label className="portal-label">Occurrences (max 12)</label>
                  <input
                    type="number"
                    min={2}
                    max={12}
                    className="portal-input"
                    value={form.recurrenceCount}
                    onChange={(e) => setForm({ ...form, recurrenceCount: e.target.value })}
                  />
                </div>
              )}
            </>
          )}

          <div className="sm:col-span-2">
            <label className="flex items-center gap-2 text-xs text-ink-200 cursor-pointer">
              <input
                type="checkbox"
                checked={form.transcriptionEnabled}
                onChange={(e) => setForm({ ...form, transcriptionEnabled: e.target.checked })}
              />
              Enable automatic transcription & AI MOM preparation (requires participant consent)
            </label>
          </div>

          <div className="sm:col-span-2">
            <label className="portal-label">Agenda</label>
            <textarea
              rows={2}
              className="portal-input"
              value={form.agenda}
              onChange={(e) => setForm({ ...form, agenda: e.target.value })}
              placeholder="Key discussion topics and goals..."
            />
          </div>

          <div className="sm:col-span-2">
            <label className="portal-label">Description</label>
            <textarea
              rows={2}
              className="portal-input"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Additional notes for attendees..."
            />
          </div>

          <div className="sm:col-span-2">
            <label className="portal-label">Participants</label>
            <div className="max-h-40 overflow-y-auto rounded-lg border border-ink-800 divide-y divide-ink-800">
              {directory.map((u) => {
                const isSelf = u.id === user?.id;
                const checked = isSelf || form.participantIds.includes(u.id);
                return (
                  <label
                    key={u.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer"
                  >
                    <span className="text-white">
                      {u.name} <span className="text-ink-400">({u.designation})</span>
                    </span>
                    <input
                      type="checkbox"
                      disabled={isSelf}
                      checked={checked}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          participantIds: e.target.checked
                            ? Array.from(new Set([...prev.participantIds, u.id]))
                            : prev.participantIds.filter((id) => id !== u.id),
                        }))
                      }
                    />
                  </label>
                );
              })}
            </div>
          </div>

          <div className="sm:col-span-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="btn-outline w-full sm:w-auto justify-center"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-accent w-full sm:w-auto justify-center"
            >
              {saving ? "Saving..." : editing ? "Save Changes" : "Schedule Meeting"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Cancel Meeting Confirm */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelMeeting}
        title={`Cancel ${cancelTarget?.meetingCode || "Meeting"}?`}
        message="Participants will be notified of the cancellation."
        confirmLabel="Cancel Meeting"
        danger
        busy={cancelling}
      />
    </div>
  );
};

export default MeetingsWorkspace;
