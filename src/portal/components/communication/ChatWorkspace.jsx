import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Download,
  Edit3,
  Eye,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Paperclip,
  Plus,
  Reply,
  Search,
  Send,
  Settings2,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { api } from "../../lib/api";
import { formatDateTimeIst } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { EmptyState, LoadingState, Modal } from "../ui/PortalPrimitives";

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function getInitials(name) {
  return String(name || "V")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0].toUpperCase())
    .join("");
}

function isImageAttachment(att) {
  const mime = String(att?.mimeType || "").toLowerCase();
  const name = String(att?.originalName || "").toLowerCase();
  return mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(name);
}

function isPdfAttachment(att) {
  const mime = String(att?.mimeType || "").toLowerCase();
  const name = String(att?.originalName || "").toLowerCase();
  return mime === "application/pdf" || mime.includes("/pdf") || name.endsWith(".pdf");
}

const AttachmentPreviewModal = ({ attachment, onClose }) => {
  const [blobUrl, setBlobUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!attachment) return undefined;
    let activeUrl = "";
    let cancelled = false;
    setLoading(true);
    setError("");
    setBlobUrl("");

    fetch(`${api.baseUrl}/communication/attachments/${attachment.attachmentId || attachment.id}/download?inline=true`, {
      credentials: "include",
    })
      .then((res) => {
        if (!res.ok) throw new Error("Unable to preview file");
        return res.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        const typedBlob = isPdfAttachment(attachment)
          ? new Blob([blob], { type: "application/pdf" })
          : blob;
        activeUrl = URL.createObjectURL(typedBlob);
        setBlobUrl(activeUrl);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Preview unavailable");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [attachment]);

  if (!attachment) return null;
  const isImage = isImageAttachment(attachment);
  const isPdf = isPdfAttachment(attachment);

  return (
    <Modal
      open={Boolean(attachment)}
      onClose={onClose}
      title={attachment.originalName}
      subtitle={`${formatBytes(attachment.sizeBytes)} · Private authenticated preview`}
      maxWidth="max-w-4xl"
    >
      {loading ? (
        <LoadingState label="Decrypting private file preview..." />
      ) : error ? (
        <p className="text-xs text-red-300">{error}</p>
      ) : isImage ? (
        <div className="flex justify-center rounded-lg border border-ink-800 bg-ink-900 p-3">
          <img src={blobUrl} alt={attachment.originalName} className="max-h-[65vh] rounded object-contain" />
        </div>
      ) : isPdf ? (
        <iframe
          title={attachment.originalName}
          src={blobUrl}
          className="h-[68vh] w-full rounded-lg border border-ink-800 bg-white"
        />
      ) : (
        <div className="rounded-lg border border-ink-800 bg-ink-900 p-6 text-center text-xs text-ink-300">
          Inline preview is available for images and PDFs. Use Download to open this file locally.
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={() =>
            api.download(
              `/communication/attachments/${attachment.attachmentId || attachment.id}/download`,
              attachment.originalName,
            )
          }
          className="btn-accent text-xs"
        >
          <Download size={14} /> Download
        </button>
      </div>
    </Modal>
  );
};

const ChatWorkspace = ({ socket, directory }) => {
  const { user } = useAuth();
  const [conversations, setConversations] = useState([]);
  const [activeConv, setActiveConv] = useState(null);
  const [messages, setMessages] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [search, setSearch] = useState("");
  const [composerText, setComposerText] = useState("");
  const [stagedAttachments, setStagedAttachments] = useState([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [editingMsg, setEditingMsg] = useState(null);
  const [editText, setEditText] = useState("");
  const [typingUsers, setTypingUsers] = useState([]);
  const [viewMode, setViewMode] = useState("messages"); // 'messages' | 'documents'
  const [convDocs, setConvDocs] = useState([]);
  const [previewAttachment, setPreviewAttachment] = useState(null);
  const [error, setError] = useState("");

  // New conversation modal
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newType, setNewType] = useState("DIRECT");
  const [groupName, setGroupName] = useState("");
  const [groupDesc, setGroupDesc] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState([]);
  const [creatingConv, setCreatingConv] = useState(false);

  // Group manage modal
  const [manageModalOpen, setManageModalOpen] = useState(false);
  const [manageName, setManageName] = useState("");
  const [manageDesc, setManageDesc] = useState("");
  const [manageAddIds, setManageAddIds] = useState([]);

  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const typingTimerRef = useRef(null);

  const loadConversations = useCallback(async () => {
    try {
      const qs = search ? `?search=${encodeURIComponent(search)}` : "";
      const list = await api.get(`/communication/conversations${qs}`);
      setConversations(list || []);
      setActiveConv((prev) => {
        if (!prev) return null;
        return (list || []).find((c) => c.id === prev.id) || prev;
      });
    } catch (err) {
      setError(err.message || "Failed to load conversations");
    } finally {
      setLoadingConvs(false);
    }
  }, [search]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  const loadMessages = useCallback(async (convId) => {
    setLoadingMsgs(true);
    setError("");
    try {
      const res = await api.get(`/communication/conversations/${convId}/messages?limit=30`);
      setMessages(res?.items || []);
      setNextCursor(res?.nextCursor || null);
      setHasMore(Boolean(res?.hasMore));
      await api.patch(`/communication/conversations/${convId}/read`).catch(() => undefined);
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c)),
      );
    } catch (err) {
      setError(err.message || "Failed to load messages");
    } finally {
      setLoadingMsgs(false);
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  }, []);

  const loadConversationDocs = useCallback(async (convId) => {
    try {
      const rows = await api.get(`/communication/conversations/${convId}/documents`);
      setConvDocs(rows || []);
    } catch {
      setConvDocs([]);
    }
  }, []);

  const selectConversation = (conv) => {
    setActiveConv(conv);
    setViewMode("messages");
    setReplyTo(null);
    setEditingMsg(null);
    setStagedAttachments([]);
    setTypingUsers([]);
    loadMessages(conv.id);
    loadConversationDocs(conv.id);
  };

  // Real-time Socket.IO room subscription & events
  useEffect(() => {
    if (!socket || !activeConv) return undefined;
    socket.emit("conversation:join", { conversationId: activeConv.id });

    const onMessage = (msg) => {
      if (msg.conversationId !== activeConv.id) return;
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 40);
      if (msg.senderId !== user?.id) {
        api.patch(`/communication/conversations/${activeConv.id}/read`).catch(() => undefined);
      }
      if (msg.attachments?.length) {
        loadConversationDocs(activeConv.id);
      }
    };

    const onMsgUpdated = (msg) => {
      if (msg.conversationId !== activeConv.id) return;
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, ...msg } : m)));
    };

    const onMsgDeleted = (payload) => {
      if (payload.conversationId !== activeConv.id) return;
      setMessages((prev) => prev.map((m) => (m.id === payload.id ? { ...m, ...payload } : m)));
    };

    const onRead = (payload) => {
      if (payload.conversationId !== activeConv.id) return;
      setMessages((prev) =>
        prev.map((m) => {
          const readBy = Array.isArray(m.readByIds) ? m.readByIds : [];
          return readBy.includes(payload.userId)
            ? m
            : { ...m, readByIds: [...readBy, payload.userId] };
        }),
      );
    };

    const onTyping = (payload) => {
      if (payload.conversationId !== activeConv.id || payload.userId === user?.id) return;
      setTypingUsers((prev) => {
        if (payload.isTyping) {
          return prev.some((u) => u.userId === payload.userId) ? prev : [...prev, payload];
        }
        return prev.filter((u) => u.userId !== payload.userId);
      });
    };

    socket.on("chat:message", onMessage);
    socket.on("chat:message-updated", onMsgUpdated);
    socket.on("chat:message-deleted", onMsgDeleted);
    socket.on("chat:read", onRead);
    socket.on("chat:typing", onTyping);

    return () => {
      socket.off("chat:message", onMessage);
      socket.off("chat:message-updated", onMsgUpdated);
      socket.off("chat:message-deleted", onMsgDeleted);
      socket.off("chat:read", onRead);
      socket.off("chat:typing", onTyping);
    };
  }, [socket, activeConv, user?.id, loadConversationDocs]);

  useEffect(() => {
    if (!socket) return undefined;
    const onConvUpdated = () => loadConversations();
    socket.on("chat:conversation", onConvUpdated);
    socket.on("chat:conversation-updated", onConvUpdated);
    socket.on("chat:unread-cleared", onConvUpdated);
    return () => {
      socket.off("chat:conversation", onConvUpdated);
      socket.off("chat:conversation-updated", onConvUpdated);
      socket.off("chat:unread-cleared", onConvUpdated);
    };
  }, [socket, loadConversations]);

  const loadOlderMessages = async () => {
    if (!activeConv || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.get(
        `/communication/conversations/${activeConv.id}/messages?limit=30&cursor=${encodeURIComponent(nextCursor)}`,
      );
      setMessages((prev) => [...(res?.items || []), ...prev]);
      setNextCursor(res?.nextCursor || null);
      setHasMore(Boolean(res?.hasMore));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleFileUpload = (file) => {
    if (!file || !activeConv) return;
    setUploadingFile(true);
    setUploadPct(0);
    setError("");

    const fd = new FormData();
    fd.append("file", file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${api.baseUrl}/communication/conversations/${activeConv.id}/attachments`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-Requested-With", "XMLHttpRequest");

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        setUploadPct(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      setUploadingFile(false);
      setUploadPct(0);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const att = JSON.parse(xhr.responseText);
          setStagedAttachments((prev) => [...prev, att]);
        } catch {
          setError("Unexpected response during upload");
        }
      } else {
        try {
          const errObj = JSON.parse(xhr.responseText);
          setError(errObj.message || "Attachment upload failed");
        } catch {
          setError("Attachment upload failed");
        }
      }
    };
    xhr.onerror = () => {
      setUploadingFile(false);
      setError("Network error uploading attachment");
    };
    xhr.send(fd);
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!activeConv || sending) return;
    if (!composerText.trim() && stagedAttachments.length === 0) return;

    setSending(true);
    setError("");
    try {
      const msg = await api.post(`/communication/conversations/${activeConv.id}/messages`, {
        body: composerText.trim(),
        replyToId: replyTo?.id || undefined,
        attachmentIds: stagedAttachments.map((a) => a.id),
      });
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      setComposerText("");
      setReplyTo(null);
      setStagedAttachments([]);
      loadConversations();
      if (msg.attachments?.length) loadConversationDocs(activeConv.id);
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 40);
    } catch (err) {
      setError(err.message || "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  const handleComposerChange = (val) => {
    setComposerText(val);
    if (!socket || !activeConv) return;
    socket.emit("conversation:typing", { conversationId: activeConv.id, isTyping: true });
    clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      socket.emit("conversation:typing", { conversationId: activeConv.id, isTyping: false });
    }, 1500);
  };

  const handleSaveEdit = async (msgId) => {
    if (!editText.trim() || !activeConv) return;
    const updated = await api.patch(
      `/communication/conversations/${activeConv.id}/messages/${msgId}`,
      { body: editText.trim() },
    );
    setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, ...updated } : m)));
    setEditingMsg(null);
    setEditText("");
  };

  const handleDeleteMsg = async (msgId) => {
    if (!activeConv) return;
    await api.delete(`/communication/conversations/${activeConv.id}/messages/${msgId}`);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, body: "[Message deleted]", attachments: [], deletedAt: new Date().toISOString() } : m,
      ),
    );
  };

  const handleCreateConversation = async (e) => {
    e.preventDefault();
    if (selectedUserIds.length === 0) return;
    setCreatingConv(true);
    setError("");
    try {
      const conv = await api.post("/communication/conversations", {
        type: newType,
        name: newType === "GROUP" ? groupName : undefined,
        description: newType === "GROUP" ? groupDesc : undefined,
        participantIds: selectedUserIds,
      });
      setNewModalOpen(false);
      setGroupName("");
      setGroupDesc("");
      setSelectedUserIds([]);
      await loadConversations();
      selectConversation(conv);
    } catch (err) {
      setError(err.message || "Failed to create conversation");
    } finally {
      setCreatingConv(false);
    }
  };

  const handleUpdateGroup = async (e) => {
    e.preventDefault();
    if (!activeConv) return;
    const updated = await api.patch(`/communication/conversations/${activeConv.id}`, {
      name: manageName,
      description: manageDesc,
      addParticipantIds: manageAddIds,
    });
    setActiveConv(updated);
    setManageModalOpen(false);
    setManageAddIds([]);
    loadConversations();
  };

  const removeGroupMember = async (memberId) => {
    if (!activeConv) return;
    const updated = await api.patch(`/communication/conversations/${activeConv.id}`, {
      removeParticipantIds: [memberId],
    });
    setActiveConv(updated);
    loadConversations();
  };

  const otherUsers = directory.filter((u) => u.id !== user?.id);
  const isGroupAdmin =
    activeConv?.type === "GROUP" &&
    ((activeConv.adminIds || []).includes(user?.id) || user?.roleCode === "SUPER_ADMIN");

  return (
    <div className="portal-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 h-[calc(100dvh-14rem)] min-h-[460px] max-h-[820px]">
      {/* Left Panel — Conversations */}
      <aside
        className={`lg:col-span-4 border-b lg:border-b-0 lg:border-r border-ink-800 flex flex-col min-h-0 ${
          activeConv ? "hidden lg:flex" : "flex"
        }`}
      >
        <div className="p-3 sm:p-4 border-b border-ink-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-white">Conversations</h2>
            <button
              type="button"
              onClick={() => {
                setNewType("DIRECT");
                setSelectedUserIds([]);
                setNewModalOpen(true);
              }}
              className="btn-accent !py-1.5 !px-2.5 text-xs"
            >
              <Plus size={14} /> New Chat
            </button>
          </div>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search people or groups..."
              className="portal-input pl-8 !min-h-[38px] text-xs"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-ink-800/70">
          {loadingConvs ? (
            <div className="p-4 text-xs text-ink-400">Loading conversations...</div>
          ) : conversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-ink-400">
              No conversations yet. Start a direct chat or group conversation.
            </div>
          ) : (
            conversations.map((c) => {
              const isSelected = activeConv?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => selectConversation(c)}
                  className={`w-full text-left px-4 py-3 transition-colors flex items-start gap-3 ${
                    isSelected ? "bg-brand-600/15 border-l-2 border-l-brand-500" : "hover:bg-violet-500/15"
                  }`}
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-600/20 font-mono text-xs font-semibold text-brand-300">
                    {c.type === "GROUP" ? <Users size={15} /> : getInitials(c.displayName)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-medium text-white">{c.displayName}</p>
                      <span className="shrink-0 font-mono text-[0.625rem] text-ink-500">
                        {c.lastMessageAt ? formatDateTimeIst(c.lastMessageAt).split(",")[0] : ""}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p className="truncate text-[0.72rem] text-ink-400">
                        {c.lastMessageText || (c.type === "GROUP" ? `${c.participants?.length || 0} members` : "Start messaging")}
                      </p>
                      {c.unreadCount > 0 && (
                        <span className="grid h-4 min-w-[16px] shrink-0 place-items-center rounded-full bg-brand-600 px-1 font-mono text-[0.6rem] font-semibold text-white">
                          {c.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Panel — Active Conversation */}
      <section
        className={`lg:col-span-8 flex flex-col min-h-0 ${
          activeConv ? "flex" : "hidden lg:flex"
        }`}
      >
        {!activeConv ? (
          <div className="flex-1 grid place-items-center p-6">
            <EmptyState
              title="Select a conversation"
              description="Choose an existing thread or click New Chat to message teammates privately or in a group."
            />
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-ink-800 px-4 py-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveConv(null)}
                  className="lg:hidden rounded p-1.5 text-ink-300 hover:bg-ink-800 hover:text-white"
                  aria-label="Back to conversations"
                >
                  <ArrowLeft size={16} />
                </button>
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-600/20 font-mono text-xs font-semibold text-brand-300">
                  {activeConv.type === "GROUP" ? <Users size={14} /> : getInitials(activeConv.displayName)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">{activeConv.displayName}</p>
                  <p className="truncate text-[0.7rem] text-ink-400">
                    {activeConv.participants?.map((p) => p.name).join(", ")}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode((v) => (v === "messages" ? "documents" : "messages"))}
                  className={`btn-outline !py-1 !px-2.5 text-xs ${
                    viewMode === "documents" ? "!border-brand-500 !text-brand-300" : ""
                  }`}
                >
                  <FolderOpen size={13} />
                  <span className="hidden sm:inline">Files ({convDocs.length})</span>
                </button>
                {isGroupAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setManageName(activeConv.name || "");
                      setManageDesc(activeConv.description || "");
                      setManageAddIds([]);
                      setManageModalOpen(true);
                    }}
                    className="btn-outline !py-1 !px-2.5 text-xs"
                    title="Manage group participants"
                  >
                    <Settings2 size={13} />
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div className="border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-300">
                {error}
              </div>
            )}

            {viewMode === "documents" ? (
              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {convDocs.length === 0 ? (
                  <EmptyState
                    title="No shared files in this chat"
                    description="Use the paperclip icon below to share PDFs, Office docs, or images securely."
                  />
                ) : (
                  convDocs.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-ink-800 bg-ink-900/50 p-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-white truncate">{doc.originalName}</p>
                        <p className="mt-0.5 text-[0.7rem] text-ink-400">
                          {formatBytes(doc.sizeBytes)} · Shared by {doc.uploadedByName} · {formatDateTimeIst(doc.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(isImageAttachment(doc) || isPdfAttachment(doc)) && (
                          <button
                            type="button"
                            onClick={() => setPreviewAttachment(doc)}
                            className="btn-outline !py-1 !px-2 text-xs"
                          >
                            <Eye size={12} /> Preview
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            api.download(
                              `/communication/attachments/${doc.id}/download`,
                              doc.originalName,
                            )
                          }
                          className="btn-outline !py-1 !px-2 text-xs"
                        >
                          <Download size={12} /> Download
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <>
                {/* Messages */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {hasMore && (
                    <div className="text-center">
                      <button
                        type="button"
                        onClick={loadOlderMessages}
                        disabled={loadingMore}
                        className="btn-outline !py-1 !px-3 text-xs"
                      >
                        {loadingMore ? "Loading..." : "Load older messages"}
                      </button>
                    </div>
                  )}

                  {loadingMsgs ? (
                    <LoadingState label="Loading messages..." />
                  ) : messages.length === 0 ? (
                    <div className="py-10 text-center text-xs text-ink-500">
                      No messages yet. Say hello!
                    </div>
                  ) : (
                    messages.map((m) => {
                      const isMine = Number(m.senderId) === user?.id;
                      const isDeleted = Boolean(m.deletedAt);
                      const readByOthers = (m.readByIds || []).some((id) => Number(id) !== user?.id);

                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
                        >
                          <div
                            className={`group max-w-[88%] sm:max-w-[75%] rounded-xl px-3.5 py-2.5 text-xs ${
                              isMine
                                ? "bg-brand-600/25 border border-brand-500/35 text-white"
                                : "bg-ink-900 border border-ink-800 text-ink-100"
                            }`}
                          >
                            {!isMine && (
                              <p className="mb-1 font-mono text-[0.65rem] font-semibold text-brand-300">
                                {m.senderName}
                              </p>
                            )}

                            {m.replyToPreview && !isDeleted && (
                              <div className="mb-2 rounded border-l-2 border-brand-400 bg-black/25 px-2.5 py-1.5 text-[0.7rem]">
                                <p className="font-semibold text-brand-300">{m.replyToPreview.senderName}</p>
                                <p className="truncate text-ink-300">{m.replyToPreview.body}</p>
                              </div>
                            )}

                            {editingMsg === m.id ? (
                              <div className="space-y-2">
                                <textarea
                                  rows={2}
                                  className="portal-input !text-xs"
                                  value={editText}
                                  onChange={(e) => setEditText(e.target.value)}
                                />
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingMsg(null)}
                                    className="btn-outline !py-1 !px-2 text-[0.7rem]"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveEdit(m.id)}
                                    className="btn-accent !py-1 !px-2 text-[0.7rem]"
                                  >
                                    Save
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                {m.body && (
                                  <p className={`whitespace-pre-wrap break-words ${isDeleted ? "italic text-ink-400" : ""}`}>
                                    {m.body}
                                  </p>
                                )}

                                {Array.isArray(m.attachments) && m.attachments.length > 0 && !isDeleted && (
                                  <div className="mt-2 space-y-1.5">
                                    {m.attachments.map((att) => {
                                      const isImg = isImageAttachment(att);
                                      const isPdf = isPdfAttachment(att);
                                      return (
                                        <div
                                          key={att.attachmentId}
                                          className="flex items-center justify-between gap-2 rounded-md border border-ink-700/80 bg-black/25 px-2.5 py-2"
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            {isImg ? <ImageIcon size={14} className="shrink-0 text-brand-300" /> : <FileText size={14} className="shrink-0 text-brand-300" />}
                                            <div className="min-w-0">
                                              <p className="truncate font-medium text-white">{att.originalName}</p>
                                              <p className="font-mono text-[0.625rem] text-ink-400">{formatBytes(att.sizeBytes)}</p>
                                            </div>
                                          </div>
                                          <div className="flex items-center gap-1 shrink-0">
                                            {(isImg || isPdf) && (
                                              <button
                                                type="button"
                                                onClick={() => setPreviewAttachment(att)}
                                                className="rounded p-1 text-ink-300 hover:bg-ink-800 hover:text-white"
                                                title="Preview"
                                              >
                                                <Eye size={13} />
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() =>
                                                api.download(
                                                  `/communication/attachments/${att.attachmentId}/download`,
                                                  att.originalName,
                                                )
                                              }
                                              className="rounded p-1 text-ink-300 hover:bg-ink-800 hover:text-white"
                                              title="Download"
                                            >
                                              <Download size={13} />
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </>
                            )}

                            <div className="mt-1.5 flex items-center justify-between gap-3 text-[0.625rem] text-ink-400">
                              <span className="font-mono">
                                {formatDateTimeIst(m.createdAt)}
                                {m.editedAt && !isDeleted ? " · edited" : ""}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {!isDeleted && (
                                  <button
                                    type="button"
                                    onClick={() => setReplyTo(m)}
                                    className="opacity-80 hover:opacity-100 hover:text-white"
                                    title="Reply"
                                  >
                                    <Reply size={12} />
                                  </button>
                                )}
                                {isMine && !isDeleted && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingMsg(m.id);
                                      setEditText(m.body || "");
                                    }}
                                    className="opacity-80 hover:opacity-100 hover:text-white"
                                    title="Edit"
                                  >
                                    <Edit3 size={12} />
                                  </button>
                                )}
                                {(isMine || isGroupAdmin) && !isDeleted && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMsg(m.id)}
                                    className="opacity-80 hover:opacity-100 hover:text-red-300"
                                    title="Delete"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                )}
                                {isMine && (
                                  <span title={readByOthers ? "Read" : "Delivered"}>
                                    {readByOthers ? (
                                      <CheckCheck size={13} className="text-brand-300" />
                                    ) : (
                                      <Check size={13} />
                                    )}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {typingUsers.length > 0 && (
                  <p className="px-4 py-1 text-[0.7rem] italic text-ink-400">
                    {typingUsers.map((t) => t.userName).join(", ")} typing...
                  </p>
                )}

                {/* Composer */}
                <form onSubmit={handleSend} className="border-t border-ink-800 p-3 space-y-2">
                  {replyTo && (
                    <div className="flex items-center justify-between gap-2 rounded border border-ink-800 bg-ink-900 px-3 py-1.5 text-xs">
                      <div className="min-w-0">
                        <span className="font-mono text-[0.65rem] text-brand-300">
                          Replying to {replyTo.senderName}:{" "}
                        </span>
                        <span className="truncate text-ink-300">{replyTo.body || "[Attachment]"}</span>
                      </div>
                      <button type="button" onClick={() => setReplyTo(null)} className="text-ink-400 hover:text-white">
                        <X size={14} />
                      </button>
                    </div>
                  )}

                  {uploadingFile && (
                    <div className="rounded border border-brand-500/30 bg-brand-500/10 px-3 py-1.5 text-xs text-brand-300">
                      Uploading attachment... {uploadPct}%
                    </div>
                  )}

                  {stagedAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {stagedAttachments.map((att) => (
                        <span
                          key={att.id}
                          className="inline-flex items-center gap-1.5 rounded border border-ink-700 bg-ink-900 px-2.5 py-1 text-xs text-white"
                        >
                          <FileText size={12} className="text-brand-300" />
                          <span className="max-w-[160px] truncate">{att.originalName}</span>
                          <button
                            type="button"
                            onClick={() => setStagedAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                            className="text-ink-400 hover:text-red-300"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-end gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.csv,.txt"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleFileUpload(f);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploadingFile}
                      className="btn-outline !px-2.5 !py-2.5 shrink-0"
                      title="Attach PDF, Office doc, or image (max 25MB)"
                      aria-label="Attach document"
                    >
                      <Paperclip size={16} />
                    </button>
                    <input
                      type="text"
                      value={composerText}
                      onChange={(e) => handleComposerChange(e.target.value)}
                      placeholder="Write a message..."
                      className="portal-input flex-1 !min-h-[42px]"
                    />
                    <button
                      type="submit"
                      disabled={sending || uploadingFile || (!composerText.trim() && stagedAttachments.length === 0)}
                      className="btn-accent !px-3.5 !py-2.5 shrink-0"
                      aria-label="Send message"
                    >
                      <Send size={15} />
                    </button>
                  </div>
                </form>
              </>
            )}
          </>
        )}
      </section>

      {/* New Chat / Group Modal */}
      <Modal
        open={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        title="Start Conversation"
        subtitle="Create a private 1:1 chat or a team group conversation."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreateConversation} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setNewType("DIRECT");
                setSelectedUserIds([]);
              }}
              className={`rounded-md border px-3 py-2 text-xs font-medium ${
                newType === "DIRECT"
                  ? "border-brand-500 bg-brand-600/20 text-white"
                  : "border-ink-800 bg-ink-900 text-ink-300"
              }`}
            >
              Direct Chat
            </button>
            <button
              type="button"
              onClick={() => {
                setNewType("GROUP");
                setSelectedUserIds([]);
              }}
              className={`rounded-md border px-3 py-2 text-xs font-medium ${
                newType === "GROUP"
                  ? "border-brand-500 bg-brand-600/20 text-white"
                  : "border-ink-800 bg-ink-900 text-ink-300"
              }`}
            >
              Group Conversation
            </button>
          </div>

          {newType === "GROUP" && (
            <>
              <div>
                <label className="portal-label">Group Name *</label>
                <input
                  required
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g. Delivery & Architecture Sync"
                  className="portal-input"
                />
              </div>
              <div>
                <label className="portal-label">Description</label>
                <input
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="Optional channel topic"
                  className="portal-input"
                />
              </div>
            </>
          )}

          <div>
            <label className="portal-label">
              {newType === "DIRECT" ? "Select Team Member *" : "Select Group Participants *"}
            </label>
            <div className="max-h-52 overflow-y-auto rounded-lg border border-ink-800 divide-y divide-ink-800">
              {otherUsers.map((u) => {
                const checked = selectedUserIds.includes(u.id);
                return (
                  <label
                    key={u.id}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs cursor-pointer hover:bg-ink-900"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-white truncate">{u.name}</p>
                      <p className="text-[0.7rem] text-ink-400 truncate">{u.designation}</p>
                    </div>
                    <input
                      type={newType === "DIRECT" ? "radio" : "checkbox"}
                      name="conv-participant"
                      checked={checked}
                      onChange={() => {
                        if (newType === "DIRECT") {
                          setSelectedUserIds([u.id]);
                        } else {
                          setSelectedUserIds((prev) =>
                            checked ? prev.filter((id) => id !== u.id) : [...prev, u.id],
                          );
                        }
                      }}
                    />
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setNewModalOpen(false)} className="btn-outline">
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingConv || selectedUserIds.length === 0}
              className="btn-accent"
            >
              {creatingConv ? "Starting..." : "Create"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Group Management Modal */}
      <Modal
        open={manageModalOpen}
        onClose={() => setManageModalOpen(false)}
        title="Manage Group Conversation"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleUpdateGroup} className="space-y-4">
          <div>
            <label className="portal-label">Group Name *</label>
            <input
              required
              value={manageName}
              onChange={(e) => setManageName(e.target.value)}
              className="portal-input"
            />
          </div>
          <div>
            <label className="portal-label">Description</label>
            <input
              value={manageDesc}
              onChange={(e) => setManageDesc(e.target.value)}
              className="portal-input"
            />
          </div>

          <div>
            <label className="portal-label">Current Participants</label>
            <div className="space-y-1.5">
              {(activeConv?.participants || []).map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded border border-ink-800 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-medium text-white">{p.name}</span>
                    <span className="ml-2 text-ink-400">{p.designation}</span>
                  </div>
                  {p.id !== activeConv?.createdById && (activeConv?.participants?.length || 0) > 2 && (
                    <button
                      type="button"
                      onClick={() => removeGroupMember(p.id)}
                      className="text-red-300 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {otherUsers.filter((u) => !(activeConv?.participantIds || []).includes(u.id)).length > 0 && (
            <div>
              <label className="portal-label">Add Members</label>
              <div className="max-h-36 overflow-y-auto rounded border border-ink-800 divide-y divide-ink-800">
                {otherUsers
                  .filter((u) => !(activeConv?.participantIds || []).includes(u.id))
                  .map((u) => (
                    <label key={u.id} className="flex items-center justify-between px-3 py-2 text-xs cursor-pointer">
                      <span className="text-white">{u.name}</span>
                      <input
                        type="checkbox"
                        checked={manageAddIds.includes(u.id)}
                        onChange={(e) =>
                          setManageAddIds((prev) =>
                            e.target.checked ? [...prev, u.id] : prev.filter((x) => x !== u.id),
                          )
                        }
                      />
                    </label>
                  ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setManageModalOpen(false)} className="btn-outline">
              Close
            </button>
            <button type="submit" className="btn-accent">Save Changes</button>
          </div>
        </form>
      </Modal>

      <AttachmentPreviewModal
        attachment={previewAttachment}
        onClose={() => setPreviewAttachment(null)}
      />
    </div>
  );
};

export default ChatWorkspace;
