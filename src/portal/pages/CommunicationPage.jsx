import React, { useEffect, useState } from "react";
import { Calendar, CheckSquare, MessageSquare, Wifi, WifiOff } from "lucide-react";
import { api } from "../lib/api";
import { useCommSocket } from "../lib/commSocket";
import { PageHeader } from "../components/ui/PortalPrimitives";
import ChatWorkspace from "../components/communication/ChatWorkspace";
import MeetingsWorkspace from "../components/communication/MeetingsWorkspace";
import ActionItemsWorkspace from "../components/communication/ActionItemsWorkspace";
import MeetingRoomModal from "../components/communication/MeetingRoomModal";
import MeetingDetailsModal from "../components/communication/MeetingDetailsModal";

const SECTIONS = [
  { id: "chat", label: "Internal Chat & Files", icon: MessageSquare },
  { id: "meetings", label: "Meetings & Video Rooms", icon: Calendar },
  { id: "action-items", label: "Action Item Tracker", icon: CheckSquare },
];

const CommunicationPage = () => {
  const [section, setSection] = useState("chat");
  const [directory, setDirectory] = useState([]);
  const [activeRoomMeeting, setActiveRoomMeeting] = useState(null);
  const [detailsMeetingId, setDetailsMeetingId] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const { socket, connected } = useCommSocket(true);

  useEffect(() => {
    api
      .get("/communication/directory")
      .then((rows) => setDirectory(rows || []))
      .catch(() => setDirectory([]));
  }, []);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Communication & Meetings"
        subtitle="Real-time team messaging, secure document sharing, WebRTC/LiveKit meetings, consent-based recording, and AI MOM."
        actions={
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-[0.6875rem] ${
              connected
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-ink-700 bg-ink-900 text-ink-400"
            }`}
          >
            {connected ? <Wifi size={12} /> : <WifiOff size={12} />}
            {connected ? "Real-time Connected" : "API Mode"}
          </span>
        }
      />

      {/* Sub-navigation */}
      <div className="flex gap-1.5 overflow-x-auto border-b border-ink-800 pb-px">
        {SECTIONS.map((s) => {
          const Icon = s.icon;
          const active = section === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setSection(s.id)}
              className={`inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-xs font-medium transition-colors ${
                active
                  ? "border-brand-500 text-white"
                  : "border-transparent text-ink-400 hover:text-ink-200"
              }`}
            >
              <Icon size={14} />
              {s.label}
            </button>
          );
        })}
      </div>

      {section === "chat" && (
        <ChatWorkspace socket={socket} directory={directory} />
      )}

      {section === "meetings" && (
        <MeetingsWorkspace
          key={refreshTick}
          socket={socket}
          directory={directory}
          onJoinRoom={(m) => setActiveRoomMeeting(m)}
          onOpenDetails={(id) => setDetailsMeetingId(id)}
        />
      )}

      {section === "action-items" && (
        <ActionItemsWorkspace
          directory={directory}
          onOpenMeeting={(id) => setDetailsMeetingId(id)}
        />
      )}

      {activeRoomMeeting && (
        <MeetingRoomModal
          meeting={activeRoomMeeting}
          socket={socket}
          onClose={() => setActiveRoomMeeting(null)}
          onMeetingEnded={() => setRefreshTick((x) => x + 1)}
        />
      )}

      {detailsMeetingId && (
        <MeetingDetailsModal
          meetingId={detailsMeetingId}
          directory={directory}
          socket={socket}
          onClose={() => setDetailsMeetingId(null)}
          onJoinRoom={(m) => setActiveRoomMeeting(m)}
          onUpdated={() => setRefreshTick((x) => x + 1)}
        />
      )}
    </div>
  );
};

export default CommunicationPage;
