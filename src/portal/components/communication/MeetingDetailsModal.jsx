import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Edit3,
  FileAudio,
  FileText,
  Paperclip,
  Plus,
  Sparkles,
  Trash2,
  Video,
  XCircle,
} from "lucide-react";
import { api } from "../../lib/api";
import { formatDateTimeIst } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  StatusBadge,
} from "../ui/PortalPrimitives";

const RecordingPlayer = ({ meetingId, recording }) => {
  const [srcUrl, setSrcUrl] = useState("");
  const [loading, setLoading] = useState(false);

  const loadPreview = async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `${api.baseUrl}/communication/meetings/${meetingId}/recordings/${recording.id}/stream`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error("Unable to load recording stream");
      const blob = await res.blob();
      setSrcUrl(URL.createObjectURL(blob));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    return () => {
      if (srcUrl) URL.revokeObjectURL(srcUrl);
    };
  }, [srcUrl]);

  const isAudioOnly = String(recording.mimeType || "").startsWith("audio/");

  return (
    <div className="space-y-2">
      {!srcUrl ? (
        <button
          type="button"
          onClick={loadPreview}
          disabled={loading}
          className="btn-outline !py-1 !px-2.5 text-xs"
        >
          <FileAudio size={13} /> {loading ? "Loading..." : "Play Recording"}
        </button>
      ) : isAudioOnly ? (
        <audio controls src={srcUrl} className="w-full" />
      ) : (
        <video controls src={srcUrl} className="max-h-64 w-full rounded border border-ink-800 bg-black" />
      )}
    </div>
  );
};

const MeetingDetailsModal = ({
  meetingId,
  directory,
  socket,
  onClose,
  onJoinRoom,
  onUpdated,
}) => {
  const { user } = useAuth();
  const isAdmin =
    user?.roleCode === "SUPER_ADMIN" ||
    (user?.permissions || []).includes("mom.approve");

  const [tab, setTab] = useState("overview"); // overview | transcripts | mom
  const [meeting, setMeeting] = useState(null);
  const [transcripts, setTranscripts] = useState([]);
  const [moms, setMoms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionMsg, setActionMsg] = useState("");
  const [busy, setBusy] = useState(false);

  // Manual transcript form
  const [manualText, setManualText] = useState("");
  const [uploadingFile, setUploadingFile] = useState(false);
  const fileRef = useRef(null);

  // Admin MOM edit state
  const [editingMomId, setEditingMomId] = useState(null);
  const [momDraft, setMomDraft] = useState(null);

  const loadAll = useCallback(async () => {
    if (!meetingId) return;
    setLoading(true);
    setError("");
    try {
      const [mData, tRows, momRows] = await Promise.all([
        api.get(`/communication/meetings/${meetingId}`),
        api.get(`/communication/meetings/${meetingId}/transcripts`).catch(() => []),
        api.get(`/communication/meetings/${meetingId}/mom`).catch(() => []),
      ]);
      setMeeting(mData);
      setTranscripts(tRows || []);
      setMoms(momRows || []);
    } catch (err) {
      setError(err.message || "Failed to load meeting details");
    } finally {
      setLoading(false);
    }
  }, [meetingId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!socket || !meetingId) return undefined;
    const onRefresh = (p) => {
      if (Number(p?.meetingId) === Number(meetingId)) loadAll();
    };
    socket.on("meeting:transcript-ready", onRefresh);
    socket.on("meeting:mom-updated", onRefresh);
    socket.on("meeting:updated", onRefresh);
    return () => {
      socket.off("meeting:transcript-ready", onRefresh);
      socket.off("meeting:mom-updated", onRefresh);
      socket.off("meeting:updated", onRefresh);
    };
  }, [socket, meetingId, loadAll]);

  if (!meetingId) return null;

  const canManageHost =
    Number(meeting?.organizerId) === user?.id || isAdmin;

  const handleSaveManualTranscript = async (e) => {
    e.preventDefault();
    if (!manualText.trim()) return;
    setBusy(true);
    setError("");
    setActionMsg("");
    try {
      const lines = manualText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      const segments = lines.map((line, idx) => {
        const colonIdx = line.indexOf(":");
        if (colonIdx > 0 && colonIdx < 40) {
          return {
            speakerName: line.slice(0, colonIdx).trim(),
            timestampLabel: `#${idx + 1}`,
            text: line.slice(colonIdx + 1).trim(),
          };
        }
        return {
          speakerName: user?.name || "Participant",
          speakerId: user?.id,
          timestampLabel: `#${idx + 1}`,
          text: line,
        };
      });
      await api.post(`/communication/meetings/${meetingId}/transcripts`, {
        language: "en",
        segments,
      });
      setManualText("");
      setActionMsg("Transcript saved.");
      loadAll();
    } catch (err) {
      setError(err.message || "Unable to save transcript");
    } finally {
      setBusy(false);
    }
  };

  const handleTranscribeRecording = async (recordingId) => {
    setBusy(true);
    setError("");
    setActionMsg("");
    try {
      await api.post(`/communication/meetings/${meetingId}/recordings/${recordingId}/transcribe`);
      setActionMsg("AI transcription completed.");
      setTab("transcripts");
      loadAll();
    } catch (err) {
      setError(err.message || "Transcription failed");
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateMom = async (transcriptId) => {
    setBusy(true);
    setError("");
    setActionMsg("");
    try {
      await api.post(`/communication/meetings/${meetingId}/mom/generate`, {
        transcriptId,
      });
      setActionMsg("AI MOM draft generated and queued for Admin review.");
      setTab("mom");
      loadAll();
    } catch (err) {
      setError(err.message || "Failed to generate MOM");
    } finally {
      setBusy(false);
    }
  };

  const startEditingMom = (mom) => {
    setEditingMomId(mom.id);
    setMomDraft({
      summary: mom.summary || "",
      discussionPointsText: (mom.discussionPoints || []).join("\n"),
      decisions: mom.decisions || [],
      actionItems: mom.actionItems || [],
      unresolvedIssuesText: (mom.unresolvedIssues || []).join("\n"),
      nextMeetingDate: mom.nextMeeting?.suggestedDate || "Not Specified",
      nextMeetingAgenda: mom.nextMeeting?.followUpAgenda || "Not Specified",
      reviewNotes: mom.reviewNotes || "",
    });
  };

  const submitMomReview = async (momId, approvalStatus) => {
    setBusy(true);
    setError("");
    setActionMsg("");
    try {
      const payload = momDraft && editingMomId === momId
        ? {
            summary: momDraft.summary,
            discussionPoints: momDraft.discussionPointsText
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
            decisions: momDraft.decisions,
            actionItems: momDraft.actionItems,
            unresolvedIssues: momDraft.unresolvedIssuesText
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
            nextMeetingDate: momDraft.nextMeetingDate,
            nextMeetingAgenda: momDraft.nextMeetingAgenda,
            reviewNotes: momDraft.reviewNotes,
            approvalStatus,
          }
        : { approvalStatus };

      await api.patch(`/communication/meetings/${meetingId}/mom/${momId}`, payload);
      setEditingMomId(null);
      setMomDraft(null);
      setActionMsg(`MOM updated (${approvalStatus.replace(/_/g, " ")}).`);
      loadAll();
      onUpdated?.();
    } catch (err) {
      setError(err.message || "Failed to update MOM");
    } finally {
      setBusy(false);
    }
  };

  const handleUploadAttachment = async (file) => {
    if (!file) return;
    setUploadingFile(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      await api.post(`/communication/meetings/${meetingId}/attachments`, fd);
      loadAll();
    } catch (err) {
      setError(err.message || "Upload failed");
    } finally {
      setUploadingFile(false);
    }
  };

  return (
    <Modal
      open={Boolean(meetingId)}
      onClose={onClose}
      title={meeting ? `${meeting.meetingCode} — ${meeting.title}` : "Meeting Details"}
      subtitle={
        meeting
          ? `${formatDateTimeIst(meeting.scheduledStart)} · Organizer: ${meeting.organizer?.name}`
          : ""
      }
      maxWidth="max-w-4xl"
    >
      {loading ? (
        <LoadingState label="Loading meeting workspace..." />
      ) : error && !meeting ? (
        <ErrorState message={error} onRetry={loadAll} />
      ) : (
        <div className="space-y-4 text-xs">
          {error && (
            <div className="rounded border border-red-500/40 bg-red-500/10 p-3 text-red-300">
              {error}
            </div>
          )}
          {actionMsg && (
            <div className="rounded border border-emerald-500/40 bg-emerald-500/10 p-3 text-emerald-300">
              {actionMsg}
            </div>
          )}

          {/* Header actions + tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-800 pb-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: "overview", label: "Overview & Recordings" },
                { id: "transcripts", label: `Transcripts (${transcripts.length})` },
                { id: "mom", label: `Minutes of Meeting (${moms.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`rounded-md px-3 py-1.5 font-medium ${
                    tab === t.id
                      ? "bg-brand-600 text-white"
                      : "border border-ink-800 bg-ink-900 text-ink-300 hover:text-white"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {meeting && meeting.meetingStatus !== "CANCELLED" && meeting.meetingStatus !== "COMPLETED" && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJoinRoom?.(meeting);
                }}
                className="btn-accent !py-1.5 !px-3 text-xs"
              >
                <Video size={13} /> Join Room
              </button>
            )}
          </div>

          {tab === "overview" && meeting && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-ink-800 bg-ink-900/50 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="portal-label !mb-0">Status & Privacy</span>
                    <div className="flex gap-1.5">
                      <StatusBadge value={meeting.privacy} />
                      <StatusBadge value={meeting.meetingStatus} />
                    </div>
                  </div>
                  <p className="text-ink-300">
                    <strong className="text-white">Time Zone:</strong> {meeting.timeZone}
                  </p>
                  <p className="text-ink-300">
                    <strong className="text-white">Start:</strong> {formatDateTimeIst(meeting.scheduledStart)}
                  </p>
                  <p className="text-ink-300">
                    <strong className="text-white">End:</strong> {formatDateTimeIst(meeting.scheduledEnd)}
                  </p>
                  <p className="text-ink-300">
                    <strong className="text-white">Recording Policy:</strong>{" "}
                    {meeting.recordingPreference?.replace(/_/g, " ")}
                  </p>
                </div>

                <div className="rounded-lg border border-ink-800 bg-ink-900/50 p-3.5 space-y-2">
                  <span className="portal-label !mb-0">Participants ({meeting.participants?.length || 0})</span>
                  <div className="space-y-1 max-h-36 overflow-y-auto">
                    {(meeting.participants || []).map((p) => {
                      const c = (meeting.consentRecords || {})[String(p.id)];
                      return (
                        <div key={p.id} className="flex items-center justify-between">
                          <span className="text-white">{p.name}</span>
                          <span
                            className={`font-mono text-[0.65rem] ${
                              c?.consented === true
                                ? "text-emerald-300"
                                : c?.consented === false
                                ? "text-red-300"
                                : "text-ink-500"
                            }`}
                          >
                            {c?.consented === true
                              ? "Consent Granted"
                              : c?.consented === false
                              ? "Consent Declined"
                              : "Pending"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-ink-800 bg-ink-900/50 p-3.5 space-y-2">
                <span className="portal-label !mb-0">Agenda & Description</span>
                <p className="text-white whitespace-pre-wrap">{meeting.agenda || "Not Specified"}</p>
                {meeting.description && (
                  <p className="text-ink-300 whitespace-pre-wrap pt-1 border-t border-ink-800">
                    {meeting.description}
                  </p>
                )}
              </div>

              {/* Meeting Attachments */}
              <div className="rounded-lg border border-ink-800 bg-ink-900/50 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="portal-label !mb-0">Meeting Documents ({meeting.attachments?.length || 0})</span>
                  <div>
                    <input
                      ref={fileRef}
                      type="file"
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.csv,.txt"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadAttachment(f);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      disabled={uploadingFile}
                      className="btn-outline !py-1 !px-2.5 text-xs"
                    >
                      <Paperclip size={12} /> {uploadingFile ? "Uploading..." : "Attach File"}
                    </button>
                  </div>
                </div>
                {(meeting.attachments || []).length === 0 ? (
                  <p className="text-ink-500">No documents attached to this meeting.</p>
                ) : (
                  <div className="space-y-1.5">
                    {meeting.attachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 rounded border border-ink-800 bg-ink-950/60 px-3 py-2"
                      >
                        <span className="truncate text-white">{att.originalName}</span>
                        <button
                          type="button"
                          onClick={() =>
                            api.download(
                              `/communication/attachments/${att.id}/download`,
                              att.originalName,
                            )
                          }
                          className="btn-outline !py-1 !px-2 text-xs shrink-0"
                        >
                          <Download size={12} /> Download
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recordings */}
              <div className="rounded-lg border border-ink-800 bg-ink-900/50 p-3.5 space-y-3">
                <span className="portal-label !mb-0">
                  Private Meeting Recordings ({meeting.recordings?.length || 0})
                </span>
                {(meeting.recordings || []).length === 0 ? (
                  <p className="text-ink-500">
                    No recordings archived yet. Recordings are only captured and stored with explicit participant consent.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {meeting.recordings.map((rec) => (
                      <div
                        key={rec.id}
                        className="rounded border border-ink-800 bg-ink-950/60 p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-medium text-white">{rec.originalName}</p>
                            <p className="text-[0.68rem] text-ink-400">
                              Recorded by {rec.uploadedByName} · {formatDateTimeIst(rec.createdAt)} · Retention: {rec.retentionDays || 90} days
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleTranscribeRecording(rec.id)}
                              className="btn-accent !py-1 !px-2.5 text-xs"
                            >
                              <Sparkles size={12} /> Transcribe Audio
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                api.download(
                                  `/communication/meetings/${meetingId}/recordings/${rec.id}/stream`,
                                  rec.originalName,
                                )
                              }
                              className="btn-outline !py-1 !px-2 text-xs"
                            >
                              <Download size={12} />
                            </button>
                            {canManageHost && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await api.delete(
                                    `/communication/meetings/${meetingId}/recordings/${rec.id}`,
                                  );
                                  loadAll();
                                }}
                                className="btn-outline !py-1 !px-2 text-xs text-red-300"
                                title="Delete recording"
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                        <RecordingPlayer meetingId={meetingId} recording={rec} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "transcripts" && (
            <div className="space-y-4">
              {transcripts.length === 0 ? (
                <EmptyState
                  title="No meeting transcripts yet"
                  description="Capture live speech during the meeting, transcribe an approved recording, or paste authorized speaker notes below."
                />
              ) : (
                transcripts.map((t) => (
                  <div key={t.id} className="rounded-lg border border-ink-800 bg-ink-900/50 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-white">
                          Transcript ({t.source}) · {t.segments?.length || 0} segments
                        </p>
                        <p className="text-[0.68rem] text-ink-400">
                          Created by {t.createdByName} · {formatDateTimeIst(t.createdAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleGenerateMom(t.id)}
                        className="btn-accent !py-1.5 !px-3 text-xs"
                      >
                        <Sparkles size={13} /> {busy ? "Generating..." : "Generate AI MOM"}
                      </button>
                    </div>
                    <div className="max-h-64 overflow-y-auto space-y-1.5 rounded border border-ink-800 bg-ink-950/70 p-3">
                      {(t.segments || []).map((seg, i) => (
                        <p key={i} className="leading-relaxed">
                          <span className="font-mono text-[0.68rem] text-ink-500 mr-2">
                            [{seg.timestampLabel}]
                          </span>
                          <span className="font-semibold text-brand-300 mr-1.5">
                            {seg.speakerName}:
                          </span>
                          <span className="text-ink-200">{seg.text}</span>
                        </p>
                      ))}
                    </div>
                  </div>
                ))
              )}

              {meeting?.transcriptionEnabled && (
                <form
                  onSubmit={handleSaveManualTranscript}
                  className="rounded-lg border border-ink-800 bg-ink-900/50 p-4 space-y-3"
                >
                  <label className="portal-label !mb-0">
                    Add / Save Authorized Transcript Lines (requires your consent)
                  </label>
                  <p className="text-[0.7rem] text-ink-400">
                    Format optional speaker prefixes as <code className="text-ink-200">Name: spoken statement</code>, one line per turn.
                  </p>
                  <textarea
                    rows={4}
                    value={manualText}
                    onChange={(e) => setManualText(e.target.value)}
                    placeholder="Joy Nicholas: Let us finalize the Q3 delivery milestones by Friday."
                    className="portal-input"
                  />
                  <div className="flex justify-end">
                    <button type="submit" disabled={busy || !manualText.trim()} className="btn-outline text-xs">
                      <Plus size={13} /> Save Transcript
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {tab === "mom" && (
            <div className="space-y-4">
              {moms.length === 0 ? (
                <EmptyState
                  title="No Minutes of Meeting available"
                  description={
                    isAdmin
                      ? "Generate AI MOM from the Transcripts tab, then review and publish the official record."
                      : "Official MOMs appear here once generated and approved by the Super Admin."
                  }
                />
              ) : (
                moms.map((mom) => {
                  const isEditingThis = editingMomId === mom.id;
                  const isOfficial =
                    mom.approvalStatus === "APPROVED" || mom.approvalStatus === "PUBLISHED";

                  return (
                    <div
                      key={mom.id}
                      className="rounded-lg border border-ink-800 bg-ink-900/50 p-4 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-800 pb-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-display text-sm font-semibold text-white">
                              Minutes of Meeting v{mom.version}
                            </span>
                            <StatusBadge value={mom.approvalStatus} />
                          </div>
                          <p className="mt-0.5 text-[0.7rem] text-ink-400">
                            Generated {formatDateTimeIst(mom.generatedAt)}
                            {mom.approvedByName ? ` · Approved by ${mom.approvedByName}` : ""}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              api.download(
                                `/communication/meetings/${meetingId}/mom/${mom.id}/pdf`,
                                `${meeting?.meetingCode}-MOM-v${mom.version}.pdf`,
                              )
                            }
                            className="btn-outline !py-1 !px-2.5 text-xs"
                          >
                            <Download size={12} /> PDF
                          </button>

                          {isAdmin && !isEditingThis && (
                            <button
                              type="button"
                              onClick={() => startEditingMom(mom)}
                              className="btn-outline !py-1 !px-2.5 text-xs"
                            >
                              <Edit3 size={12} /> Review / Edit
                            </button>
                          )}
                        </div>
                      </div>

                      {!isOfficial && (
                        <div className="rounded border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-amber-200">
                          AI-generated draft pending Admin verification. Not yet an official approved company record.
                        </div>
                      )}

                      {Array.isArray(mom.aiWarnings) && mom.aiWarnings.length > 0 && (
                        <div className="rounded border border-amber-500/30 bg-ink-950/60 p-3">
                          <p className="font-mono text-[0.65rem] uppercase text-amber-300">
                            AI Uncertainty / Verification Notes
                          </p>
                          <ul className="mt-1 list-disc pl-4 space-y-0.5 text-ink-300">
                            {mom.aiWarnings.map((w, idx) => (
                              <li key={idx}>{w}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {isEditingThis && momDraft ? (
                        <div className="space-y-4">
                          <div>
                            <label className="portal-label">Summary</label>
                            <textarea
                              rows={3}
                              className="portal-input"
                              value={momDraft.summary}
                              onChange={(e) => setMomDraft({ ...momDraft, summary: e.target.value })}
                            />
                          </div>
                          <div>
                            <label className="portal-label">Discussion Points (one per line)</label>
                            <textarea
                              rows={3}
                              className="portal-input"
                              value={momDraft.discussionPointsText}
                              onChange={(e) =>
                                setMomDraft({ ...momDraft, discussionPointsText: e.target.value })
                              }
                            />
                          </div>
                          <div>
                            <label className="portal-label">Action Items</label>
                            <div className="space-y-2">
                              {momDraft.actionItems.map((ai, idx) => (
                                <div
                                  key={ai.id || idx}
                                  className="grid gap-2 sm:grid-cols-4 rounded border border-ink-800 bg-ink-950/60 p-2.5"
                                >
                                  <input
                                    className="portal-input sm:col-span-2 !text-xs"
                                    value={ai.description}
                                    onChange={(e) => {
                                      const next = [...momDraft.actionItems];
                                      next[idx] = { ...ai, description: e.target.value };
                                      setMomDraft({ ...momDraft, actionItems: next });
                                    }}
                                  />
                                  <select
                                    className="portal-input !text-xs"
                                    value={ai.assignedToId || ""}
                                    onChange={(e) => {
                                      const uid = e.target.value ? Number(e.target.value) : null;
                                      const matched = directory.find((u) => u.id === uid);
                                      const next = [...momDraft.actionItems];
                                      next[idx] = {
                                        ...ai,
                                        assignedToId: uid,
                                        assignedToName: matched ? matched.name : "Not Specified",
                                      };
                                      setMomDraft({ ...momDraft, actionItems: next });
                                    }}
                                  >
                                    <option value="">Not Specified</option>
                                    {directory.map((u) => (
                                      <option key={u.id} value={u.id}>{u.name}</option>
                                    ))}
                                  </select>
                                  <input
                                    className="portal-input !text-xs"
                                    value={ai.deadline}
                                    placeholder="YYYY-MM-DD or Not Specified"
                                    onChange={(e) => {
                                      const next = [...momDraft.actionItems];
                                      next[idx] = { ...ai, deadline: e.target.value };
                                      setMomDraft({ ...momDraft, actionItems: next });
                                    }}
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                          <div>
                            <label className="portal-label">Pending Issues (one per line)</label>
                            <textarea
                              rows={2}
                              className="portal-input"
                              value={momDraft.unresolvedIssuesText}
                              onChange={(e) =>
                                setMomDraft({ ...momDraft, unresolvedIssuesText: e.target.value })
                              }
                            />
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <label className="portal-label">Next Meeting Suggested Date</label>
                              <input
                                className="portal-input"
                                value={momDraft.nextMeetingDate}
                                onChange={(e) =>
                                  setMomDraft({ ...momDraft, nextMeetingDate: e.target.value })
                                }
                              />
                            </div>
                            <div>
                              <label className="portal-label">Follow-up Agenda</label>
                              <input
                                className="portal-input"
                                value={momDraft.nextMeetingAgenda}
                                onChange={(e) =>
                                  setMomDraft({ ...momDraft, nextMeetingAgenda: e.target.value })
                                }
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingMomId(null)}
                              className="btn-outline"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => submitMomReview(mom.id, "REJECTED")}
                              className="btn-outline text-red-300"
                            >
                              <XCircle size={13} /> Reject
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => submitMomReview(mom.id, "APPROVED")}
                              className="btn-outline text-emerald-300"
                            >
                              <CheckCircle2 size={13} /> Approve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => submitMomReview(mom.id, "PUBLISHED")}
                              className="btn-accent"
                            >
                              <FileText size={13} /> Approve & Publish
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <div>
                            <p className="portal-label">Meeting Summary</p>
                            <p className="text-ink-200 whitespace-pre-wrap">{mom.summary}</p>
                          </div>

                          <div>
                            <p className="portal-label">Discussion Points</p>
                            {(mom.discussionPoints || []).length === 0 ? (
                              <p className="text-ink-400">Not Specified</p>
                            ) : (
                              <ul className="list-disc pl-4 space-y-1 text-ink-200">
                                {mom.discussionPoints.map((pt, idx) => (
                                  <li key={idx}>{pt}</li>
                                ))}
                              </ul>
                            )}
                          </div>

                          <div>
                            <p className="portal-label">Decisions Taken</p>
                            {(mom.decisions || []).length === 0 ? (
                              <p className="text-ink-400">Not Specified</p>
                            ) : (
                              <div className="space-y-1.5">
                                {mom.decisions.map((d, idx) => (
                                  <div key={idx} className="flex items-start gap-2">
                                    <StatusBadge value={d.status} />
                                    <span className="text-ink-200">{d.text}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div>
                            <p className="portal-label">Action Items</p>
                            {(mom.actionItems || []).length === 0 ? (
                              <p className="text-ink-400">Not Specified</p>
                            ) : (
                              <div className="space-y-1.5">
                                {mom.actionItems.map((a, idx) => (
                                  <div
                                    key={a.id || idx}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-ink-800 bg-ink-950/60 px-3 py-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="font-medium text-white">{a.description}</p>
                                      <p className="text-[0.68rem] text-ink-400">
                                        Assignee: {a.assignedToName} · Deadline: {a.deadline}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <StatusBadge value={a.priority} />
                                      <StatusBadge value={a.status} />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <p className="portal-label">Pending Issues</p>
                              {(mom.unresolvedIssues || []).length === 0 ? (
                                <p className="text-ink-400">Not Specified</p>
                              ) : (
                                <ul className="list-disc pl-4 space-y-1 text-ink-300">
                                  {mom.unresolvedIssues.map((iss, idx) => (
                                    <li key={idx}>{iss}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                            <div>
                              <p className="portal-label">Next Meeting</p>
                              <p className="text-ink-200">
                                Suggested Date: {mom.nextMeeting?.suggestedDate || "Not Specified"}
                              </p>
                              <p className="text-ink-300 mt-0.5">
                                Agenda: {mom.nextMeeting?.followUpAgenda || "Not Specified"}
                              </p>
                            </div>
                          </div>

                          {isAdmin && (
                            <div className="flex flex-wrap justify-end gap-2 border-t border-ink-800 pt-3">
                              {mom.approvalStatus !== "REJECTED" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => submitMomReview(mom.id, "REJECTED")}
                                  className="btn-outline !py-1.5 !px-3 text-xs text-red-300"
                                >
                                  <XCircle size={13} /> Reject
                                </button>
                              )}
                              {mom.approvalStatus !== "APPROVED" && mom.approvalStatus !== "PUBLISHED" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => submitMomReview(mom.id, "APPROVED")}
                                  className="btn-outline !py-1.5 !px-3 text-xs text-emerald-300"
                                >
                                  <CheckCircle2 size={13} /> Approve
                                </button>
                              )}
                              {mom.approvalStatus !== "PUBLISHED" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => submitMomReview(mom.id, "PUBLISHED")}
                                  className="btn-accent !py-1.5 !px-3 text-xs"
                                >
                                  <FileText size={13} /> Publish Official MOM
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};

export default MeetingDetailsModal;
