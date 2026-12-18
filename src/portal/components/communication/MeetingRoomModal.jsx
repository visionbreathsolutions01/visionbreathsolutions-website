import React, { useCallback, useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track } from "livekit-client";
import {
  CheckCircle2,
  Download,
  FileText,
  Info,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Paperclip,
  PhoneOff,
  Radio,
  Send,
  ShieldAlert,
  Square,
  Users,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { StatusBadge } from "../ui/PortalPrimitives";

const VideoTile = ({ stream, label, subtitle, isMuted, isLocal, isSpeaking, isScreen }) => {
  const videoRef = useRef(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream) {
      el.srcObject = stream;
    } else {
      el.srcObject = null;
    }
  }, [stream]);

  const hasVideo = Boolean(stream && stream.getVideoTracks().some((t) => t.enabled && t.readyState === "live"));

  return (
    <div
      className={`relative overflow-hidden rounded-xl border bg-ink-900 transition-all ${
        isSpeaking ? "border-brand-400 ring-2 ring-brand-500/40" : "border-ink-800"
      } ${isScreen ? "col-span-full aspect-video max-h-[55vh]" : "aspect-video min-h-[160px]"}`}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className={`h-full w-full ${isScreen ? "object-contain bg-black" : "object-cover"}`}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-ink-950 p-4">
          {stream && !isLocal && (
            <audio
              ref={(node) => {
                if (node && stream && node.srcObject !== stream) node.srcObject = stream;
              }}
              autoPlay
            />
          )}
          <span className="grid h-14 w-14 place-items-center rounded-full bg-brand-600/20 font-display text-lg font-semibold text-brand-300">
            {String(label || "U")
              .split(" ")
              .filter(Boolean)
              .slice(0, 2)
              .map((s) => s[0].toUpperCase())
              .join("")}
          </span>
          <p className="mt-2 text-xs font-medium text-white">{label}</p>
          {subtitle && <p className="text-[0.65rem] text-ink-400">{subtitle}</p>}
        </div>
      )}

      <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 rounded-md bg-black/65 px-2.5 py-1 text-[0.7rem] text-white backdrop-blur-sm">
        <span className="truncate font-medium">
          {label} {isLocal ? "(You)" : ""} {isScreen ? "· Screen" : ""}
        </span>
        {isMuted && <MicOff size={12} className="shrink-0 text-red-400" />}
      </div>
    </div>
  );
};

const MeetingRoomModal = ({ meeting, socket, onClose, onMeetingEnded }) => {
  const { user } = useAuth();
  const isHost =
    Number(meeting?.organizerId) === user?.id ||
    user?.roleCode === "SUPER_ADMIN" ||
    (user?.permissions || []).includes("meetings.manage_all");

  const [connStatus, setConnStatus] = useState("connecting"); // connecting | connected | reconnecting | error
  const [connError, setConnError] = useState("");
  const [mode, setMode] = useState("webrtc_mesh");
  const [meetingState, setMeetingState] = useState(meeting);

  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [screenOn, setScreenOn] = useState(false);

  const [audioDevices, setAudioDevices] = useState([]);
  const [videoDevices, setVideoDevices] = useState([]);
  const [selectedAudioId, setSelectedAudioId] = useState("");
  const [selectedVideoId, setSelectedVideoId] = useState("");

  const [localStream, setLocalStream] = useState(null);
  const [screenStream, setScreenStream] = useState(null);
  const [remoteTiles, setRemoteTiles] = useState([]); // { id, label, subtitle, stream, isScreen, isSpeaking, isMuted }
  const [activeSpeakers, setActiveSpeakers] = useState([]);
  const [participants, setParticipants] = useState([]);

  const [sideTab, setSideTab] = useState(null); // null | 'participants' | 'chat' | 'files' | 'details'
  const [chatMsgs, setChatMsgs] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [sharedFiles, setSharedFiles] = useState(meeting?.attachments || []);
  const [uploadingFile, setUploadingFile] = useState(false);

  const [recordingActive, setRecordingActive] = useState(Boolean(meeting?.recordingActive));
  const [consentRecords, setConsentRecords] = useState(meeting?.consentRecords || {});
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [recError, setRecError] = useState("");
  const [transcriptSegments, setTranscriptSegments] = useState([]);

  const livekitRoomRef = useRef(null);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const peersRef = useRef(new Map());
  const recorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const recordingStartTsRef = useRef(0);
  const speechRecRef = useRef(null);
  const fileRef = useRef(null);

  const myConsent = consentRecords[String(user?.id)]?.consented;

  // Enumerate local media devices
  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((devs) => {
        const audios = devs.filter((d) => d.kind === "audioinput");
        const videos = devs.filter((d) => d.kind === "videoinput");
        setAudioDevices(audios);
        setVideoDevices(videos);
        if (!selectedAudioId && audios[0]?.deviceId) setSelectedAudioId(audios[0].deviceId);
        if (!selectedVideoId && videos[0]?.deviceId) setSelectedVideoId(videos[0].deviceId);
      })
      .catch(() => undefined);
  }, [selectedAudioId, selectedVideoId]);

  const stopAllMedia = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (livekitRoomRef.current) {
      livekitRoomRef.current.disconnect();
      livekitRoomRef.current = null;
    }
    for (const pc of peersRef.current.values()) {
      pc.close();
    }
    peersRef.current.clear();
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
  }, []);

  // Join room (LiveKit or WebRTC Mesh fallback)
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      setConnStatus("connecting");
      setConnError("");
      try {
        const joinRes = await api.post(`/communication/meetings/${meeting.id}/join-token`);
        if (cancelled) return;
        setMode(joinRes.mode);
        setMeetingState(joinRes.meeting);
        setSharedFiles(joinRes.meeting?.attachments || []);
        setConsentRecords(joinRes.meeting?.consentRecords || {});
        setRecordingActive(Boolean(joinRes.meeting?.recordingActive));

        // Request local media cleanly (allow audio-only if camera absent)
        let stream = null;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
        } catch {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            setCamOn(false);
          } catch {
            setMicOn(false);
            setCamOn(false);
          }
        }
        if (cancelled) {
          stream?.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        setLocalStream(stream);

        if (joinRes.mode === "livekit" && joinRes.livekitUrl && joinRes.token) {
          const room = new Room({ adaptiveStream: true, dynacast: true });
          livekitRoomRef.current = room;

          const syncLkTiles = () => {
            const tiles = [];
            for (const rp of room.remoteParticipants.values()) {
              const camPub = rp.getTrackPublication(Track.Source.Camera);
              const micPub = rp.getTrackPublication(Track.Source.Microphone);
              const scrPub = rp.getTrackPublication(Track.Source.ScreenShare);

              const mediaStream = new MediaStream();
              if (camPub?.track?.mediaStreamTrack) mediaStream.addTrack(camPub.track.mediaStreamTrack);
              if (micPub?.track?.mediaStreamTrack) mediaStream.addTrack(micPub.track.mediaStreamTrack);

              tiles.push({
                id: rp.identity,
                label: rp.name || rp.identity,
                stream: mediaStream,
                isMuted: Boolean(micPub?.isMuted),
                isSpeaking: rp.isSpeaking,
                isScreen: false,
              });

              if (scrPub?.track?.mediaStreamTrack) {
                tiles.push({
                  id: `${rp.identity}-screen`,
                  label: rp.name || rp.identity,
                  stream: new MediaStream([scrPub.track.mediaStreamTrack]),
                  isMuted: false,
                  isSpeaking: false,
                  isScreen: true,
                });
              }
            }
            setRemoteTiles(tiles);
          };

          room
            .on(RoomEvent.TrackSubscribed, syncLkTiles)
            .on(RoomEvent.TrackUnsubscribed, syncLkTiles)
            .on(RoomEvent.ParticipantConnected, syncLkTiles)
            .on(RoomEvent.ParticipantDisconnected, syncLkTiles)
            .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
              setActiveSpeakers(speakers.map((s) => s.identity));
              syncLkTiles();
            })
            .on(RoomEvent.Reconnecting, () => setConnStatus("reconnecting"))
            .on(RoomEvent.Reconnected, () => setConnStatus("connected"))
            .on(RoomEvent.Disconnected, () => setConnStatus("error"));

          await room.connect(joinRes.livekitUrl, joinRes.token);
          if (stream) {
            for (const track of stream.getTracks()) {
              await room.localParticipant.publishTrack(track);
            }
          }
          setConnStatus("connected");
        } else {
          // Authenticated WebRTC mesh via Socket.IO
          setConnStatus("connected");
        }

        if (socket) {
          socket.emit("meeting:join", { meetingId: meeting.id }, (ack) => {
            if (ack?.participants) setParticipants(ack.participants);
          });
        }
      } catch (err) {
        if (!cancelled) {
          setConnStatus("error");
          setConnError(err.message || "Unable to connect to meeting room");
        }
      }
    };

    init();

    return () => {
      cancelled = true;
      if (socket) socket.emit("meeting:leave", { meetingId: meeting.id });
      stopAllMedia();
    };
  }, [meeting.id, socket, stopAllMedia]);

  // Socket.IO signaling & meeting state sync
  useEffect(() => {
    if (!socket) return undefined;

    const createPeer = (targetUserId, targetName, targetDesig, isInitiator) => {
      let pc = peersRef.current.get(targetUserId);
      if (pc) return pc;

      pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });
      peersRef.current.set(targetUserId, pc);

      if (localStreamRef.current) {
        for (const t of localStreamRef.current.getTracks()) {
          pc.addTrack(t, localStreamRef.current);
        }
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          socket.emit("rtc:signal", {
            meetingId: meeting.id,
            targetUserId,
            type: "ice-candidate",
            data: ev.candidate,
          });
        }
      };

      pc.ontrack = (ev) => {
        const [remoteStream] = ev.streams;
        if (!remoteStream) return;
        setRemoteTiles((prev) => {
          const others = prev.filter((t) => t.id !== `u-${targetUserId}`);
          return [
            ...others,
            {
              id: `u-${targetUserId}`,
              label: targetName || `Participant #${targetUserId}`,
              subtitle: targetDesig || "",
              stream: remoteStream,
              isMuted: false,
              isSpeaking: false,
              isScreen: false,
            },
          ];
        });
      };

      if (isInitiator) {
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer).then(() => offer))
          .then((offer) => {
            socket.emit("rtc:signal", {
              meetingId: meeting.id,
              targetUserId,
              type: "offer",
              data: offer,
            });
          })
          .catch(() => undefined);
      }

      return pc;
    };

    const onPresence = (payload) => {
      if (Number(payload.meetingId) !== Number(meeting.id)) return;
      setParticipants(payload.participants || []);

      if (mode === "webrtc_mesh") {
        if (payload.joinedUserId && payload.joinedUserId !== user?.id) {
          const joined = (payload.participants || []).find((p) => p.userId === payload.joinedUserId);
          if (joined) createPeer(joined.userId, joined.name, joined.designation, true);
        }
        if (payload.leftUserId) {
          const pc = peersRef.current.get(payload.leftUserId);
          if (pc) {
            pc.close();
            peersRef.current.delete(payload.leftUserId);
          }
          setRemoteTiles((prev) => prev.filter((t) => t.id !== `u-${payload.leftUserId}`));
        }
      }
    };

    const onSignal = async (payload) => {
      if (mode !== "webrtc_mesh" || Number(payload.meetingId) !== Number(meeting.id)) return;
      const pc = createPeer(
        payload.fromUserId,
        payload.fromUserName,
        payload.fromDesignation,
        false,
      );
      if (payload.type === "offer") {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.data));
        const ans = await pc.createAnswer();
        await pc.setLocalDescription(ans);
        socket.emit("rtc:signal", {
          meetingId: meeting.id,
          targetUserId: payload.fromUserId,
          type: "answer",
          data: ans,
        });
      } else if (payload.type === "answer") {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.data));
      } else if (payload.type === "ice-candidate") {
        await pc.addIceCandidate(new RTCIceCandidate(payload.data)).catch(() => undefined);
      }
    };

    const onConsent = (payload) => {
      if (Number(payload.meetingId) !== Number(meeting.id)) return;
      setConsentRecords(payload.consentRecords || {});
      if (typeof payload.recordingActive === "boolean") {
        setRecordingActive(payload.recordingActive);
      }
    };

    const onRecording = (payload) => {
      if (Number(payload.meetingId) !== Number(meeting.id)) return;
      setRecordingActive(Boolean(payload.recordingActive));
    };

    const onAttachment = (att) => {
      setSharedFiles((prev) => (prev.some((x) => x.id === att.id) ? prev : [att, ...prev]));
    };

    const onStatus = (payload) => {
      if (Number(payload.meetingId) !== Number(meeting.id)) return;
      if (payload.meetingStatus === "COMPLETED" || payload.meetingStatus === "CANCELLED") {
        onMeetingEnded?.();
        onClose();
      }
    };

    socket.on("meeting:presence", onPresence);
    socket.on("rtc:signal", onSignal);
    socket.on("meeting:consent-updated", onConsent);
    socket.on("meeting:recording", onRecording);
    socket.on("meeting:attachment", onAttachment);
    socket.on("meeting:status", onStatus);

    return () => {
      socket.off("meeting:presence", onPresence);
      socket.off("rtc:signal", onSignal);
      socket.off("meeting:consent-updated", onConsent);
      socket.off("meeting:recording", onRecording);
      socket.off("meeting:attachment", onAttachment);
      socket.off("meeting:status", onStatus);
    };
  }, [socket, meeting.id, mode, user?.id, onClose, onMeetingEnded]);

  const toggleMic = async () => {
    const next = !micOn;
    setMicOn(next);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = next;
      });
    }
    if (livekitRoomRef.current) {
      await livekitRoomRef.current.localParticipant.setMicrophoneEnabled(next).catch(() => undefined);
    }
  };

  const toggleCam = async () => {
    const next = !camOn;
    setCamOn(next);
    if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = next;
      });
    }
    if (livekitRoomRef.current) {
      await livekitRoomRef.current.localParticipant.setCameraEnabled(next).catch(() => undefined);
    }
  };

  const switchMediaDevice = async (kind, deviceId) => {
    if (kind === "audio") setSelectedAudioId(deviceId);
    else setSelectedVideoId(deviceId);

    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia(
        kind === "audio"
          ? { audio: { deviceId: { exact: deviceId } } }
          : { video: { deviceId: { exact: deviceId } } },
      );
      const newTrack =
        kind === "audio" ? nextStream.getAudioTracks()[0] : nextStream.getVideoTracks()[0];
      if (!newTrack) return;

      if (localStreamRef.current) {
        const oldTracks =
          kind === "audio"
            ? localStreamRef.current.getAudioTracks()
            : localStreamRef.current.getVideoTracks();
        for (const ot of oldTracks) {
          localStreamRef.current.removeTrack(ot);
          ot.stop();
        }
        localStreamRef.current.addTrack(newTrack);
        setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
      }

      for (const pc of peersRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === newTrack.kind);
        if (sender) await sender.replaceTrack(newTrack).catch(() => undefined);
      }
    } catch {
      // ignore device switch failure
    }
  };

  const toggleScreenShare = async () => {
    if (screenOn) {
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      setScreenStream(null);
      setScreenOn(false);
      if (livekitRoomRef.current) {
        await livekitRoomRef.current.localParticipant.setScreenShareEnabled(false).catch(() => undefined);
      }
      return;
    }

    try {
      if (livekitRoomRef.current) {
        await livekitRoomRef.current.localParticipant.setScreenShareEnabled(true);
        setScreenOn(true);
      } else {
        const disp = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        screenStreamRef.current = disp;
        setScreenStream(disp);
        setScreenOn(true);
        const videoTrack = disp.getVideoTracks()[0];
        videoTrack.onended = () => {
          setScreenOn(false);
          setScreenStream(null);
        };
        for (const pc of peersRef.current.values()) {
          const sender = pc.getSenders().find((s) => s.track?.kind === "video");
          if (sender) await sender.replaceTrack(videoTrack).catch(() => undefined);
        }
      }
    } catch {
      // user cancelled screen picker
    }
  };

  const submitConsent = async (consented) => {
    setRecError("");
    try {
      const res = await api.post(`/communication/meetings/${meeting.id}/consent`, { consented });
      setConsentRecords(res.consentRecords || {});
      setRecordingActive(Boolean(res.recordingActive));
    } catch (err) {
      setRecError(err.message || "Unable to update consent");
    }
  };

  const startLiveSpeechCapture = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec || !meetingState?.transcriptionEnabled) return;
    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = "en-IN";
      rec.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = event.results[i][0]?.transcript?.trim();
          if (text) {
            const elapsedSec = Math.max(0, Math.round((Date.now() - recordingStartTsRef.current) / 1000));
            const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
            const ss = String(elapsedSec % 60).padStart(2, "0");
            setTranscriptSegments((prev) => [
              ...prev,
              {
                speakerName: user?.name || "Participant",
                speakerId: user?.id,
                timestampLabel: `${mm}:${ss}`,
                text,
              },
            ]);
          }
        }
      };
      rec.start();
      speechRecRef.current = rec;
    } catch {
      // browser speech API optional
    }
  };

  const handleToggleRecording = async () => {
    setRecError("");
    if (recordingActive) {
      setRecordingBusy(true);
      try {
        await api.post(`/communication/meetings/${meeting.id}/recording/stop`);
        if (recorderRef.current && recorderRef.current.state !== "inactive") {
          recorderRef.current.stop();
        }
        if (speechRecRef.current) {
          try {
            speechRecRef.current.stop();
          } catch {
            // ignore
          }
        }
        if (transcriptSegments.length > 0) {
          await api
            .post(`/communication/meetings/${meeting.id}/transcripts`, {
              language: "en",
              segments: transcriptSegments,
            })
            .catch(() => undefined);
        }
      } catch (err) {
        setRecError(err.message || "Failed to stop recording");
      } finally {
        setRecordingBusy(false);
      }
      return;
    }

    setRecordingBusy(true);
    try {
      await api.post(`/communication/meetings/${meeting.id}/recording/start`);
      recordingStartTsRef.current = Date.now();
      recordedChunksRef.current = [];
      setTranscriptSegments([]);

      const streamToRecord = screenStreamRef.current || localStreamRef.current;
      if (streamToRecord && typeof MediaRecorder !== "undefined") {
        const mimeType = MediaRecorder.isTypeSupported("video/webm") ? "video/webm" : "audio/webm";
        const mr = new MediaRecorder(streamToRecord, { mimeType });
        mr.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) recordedChunksRef.current.push(ev.data);
        };
        mr.onstop = async () => {
          if (recordedChunksRef.current.length === 0) return;
          const blob = new Blob(recordedChunksRef.current, { type: mimeType });
          const durationSeconds = Math.max(
            1,
            Math.round((Date.now() - recordingStartTsRef.current) / 1000),
          );
          const fd = new FormData();
          fd.append("file", blob, `meeting-${meeting.id}-${Date.now()}.webm`);
          fd.append("durationSeconds", String(durationSeconds));
          await api.post(`/communication/meetings/${meeting.id}/recordings`, fd).catch(() => undefined);
        };
        mr.start(2000);
        recorderRef.current = mr;
      }

      if (myConsent) {
        startLiveSpeechCapture();
      }
    } catch (err) {
      setRecError(err.message || "Cannot start recording without participant consent");
    } finally {
      setRecordingBusy(false);
    }
  };

  const handleUploadMeetingFile = async (file) => {
    if (!file) return;
    setUploadingFile(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const att = await api.post(`/communication/meetings/${meeting.id}/attachments`, fd);
      setSharedFiles((prev) => [att, ...prev]);
    } finally {
      setUploadingFile(false);
    }
  };

  const sendInMeetingChat = (e) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    setChatMsgs((prev) => [
      ...prev,
      {
        id: `${Date.now()}`,
        sender: user?.name || "You",
        text: chatInput.trim(),
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    ]);
    setChatInput("");
  };

  const handleEndMeetingForAll = async () => {
    if (recordingActive) {
      await handleToggleRecording().catch(() => undefined);
    }
    await api.post(`/communication/meetings/${meeting.id}/end`);
    onMeetingEnded?.();
    onClose();
  };

  return (
    <div className="vbs-meeting-room fixed inset-0 z-[90] flex flex-col bg-ink-950 text-white">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-800 bg-ink-950 px-3 py-2.5 sm:px-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-mono text-xs text-brand-300 shrink-0">{meetingState?.meetingCode}</span>
          <h2 className="truncate font-display text-sm sm:text-base font-semibold text-white">
            {meetingState?.title}
          </h2>
          <StatusBadge
            value={connStatus === "connected" ? "ACTIVE" : connStatus === "reconnecting" ? "PENDING" : "FAILED"}
            label={connStatus === "connected" ? (mode === "livekit" ? "LiveKit HD" : "WebRTC Live") : connStatus}
          />
          {recordingActive && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-500/20 px-2.5 py-0.5 font-mono text-[0.65rem] font-semibold text-red-300 animate-pulse">
              <Radio size={11} /> REC
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isHost && (
            <button
              type="button"
              onClick={handleEndMeetingForAll}
              className="btn bg-red-600/20 border border-red-500/40 text-red-200 hover:bg-red-600 hover:text-white !py-1.5 !px-3 text-xs"
            >
              End Meeting
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="btn-outline !py-1.5 !px-2.5 text-xs"
            aria-label="Leave room"
          >
            <X size={15} />
          </button>
        </div>
      </header>

      {/* Consent & Recording Notice Banner */}
      {meetingState?.recordingPreference !== "DISABLED" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-800 bg-ink-900/90 px-4 py-2 text-xs">
          <div className="flex items-center gap-2 text-ink-200">
            <ShieldAlert size={14} className="shrink-0 text-amber-300" />
            <span>
              {recordingActive
                ? "Recording & transcription are ACTIVE with participant consent."
                : myConsent === true
                ? "You consented to meeting recording & AI transcription."
                : myConsent === false
                ? "You declined recording & transcription."
                : "This meeting allows recording/transcription with participant consent."}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {myConsent !== true && (
              <button
                type="button"
                onClick={() => submitConsent(true)}
                className="btn-accent !py-1 !px-2.5 text-[0.7rem]"
              >
                <CheckCircle2 size={12} /> Grant Consent
              </button>
            )}
            {myConsent !== false && (
              <button
                type="button"
                onClick={() => submitConsent(false)}
                className="btn-outline !py-1 !px-2.5 text-[0.7rem]"
              >
                Decline
              </button>
            )}
          </div>
        </div>
      )}

      {(connError || recError) && (
        <div className="border-b border-red-500/35 bg-red-500/10 px-4 py-2 text-xs text-red-300">
          {connError || recError}
        </div>
      )}

      {/* Main Stage + Side Panel */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex-1 overflow-y-auto p-3 sm:p-5">
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
            {screenStream && (
              <VideoTile
                stream={screenStream}
                label={user?.name}
                subtitle="Your shared screen"
                isLocal
                isScreen
              />
            )}

            <VideoTile
              stream={localStream}
              label={user?.name || "You"}
              subtitle={user?.designation}
              isMuted={!micOn}
              isLocal
              isSpeaking={activeSpeakers.includes(`vbs-user-${user?.id}`)}
            />

            {remoteTiles.map((tile) => (
              <VideoTile
                key={tile.id}
                stream={tile.stream}
                label={tile.label}
                subtitle={tile.subtitle}
                isMuted={tile.isMuted}
                isSpeaking={tile.isSpeaking || activeSpeakers.includes(tile.id)}
                isScreen={tile.isScreen}
              />
            ))}
          </div>
        </div>

        {/* Side Drawer */}
        {sideTab && (
          <aside className="fixed inset-y-0 right-0 z-[95] w-80 max-w-full border-l border-ink-800 bg-ink-950 flex flex-col md:static md:w-80">
            <div className="flex items-center justify-between border-b border-ink-800 px-4 py-3">
              <span className="font-mono text-xs uppercase text-ink-300">
                {sideTab === "participants"
                  ? `Participants (${participants.length || 1})`
                  : sideTab === "chat"
                  ? "Meeting Chat"
                  : sideTab === "files"
                  ? `Shared Files (${sharedFiles.length})`
                  : "Meeting Details"}
              </span>
              <button
                type="button"
                onClick={() => setSideTab(null)}
                className="rounded p-1 text-ink-400 hover:bg-ink-800 hover:text-white"
              >
                <X size={15} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 text-xs space-y-3">
              {sideTab === "participants" && (
                <div className="space-y-2">
                  {(participants.length > 0
                    ? participants
                    : [{ userId: user?.id, name: user?.name, designation: user?.designation }]
                  ).map((p) => {
                    const c = consentRecords[String(p.userId)];
                    return (
                      <div
                        key={p.userId}
                        className="flex items-center justify-between rounded-md border border-ink-800 bg-ink-900/60 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-white truncate">
                            {p.name} {p.userId === user?.id ? "(You)" : ""}
                          </p>
                          <p className="text-[0.65rem] text-ink-400 truncate">{p.designation}</p>
                        </div>
                        {c && (
                          <span
                            className={`font-mono text-[0.6rem] ${
                              c.consented ? "text-emerald-300" : "text-red-300"
                            }`}
                          >
                            {c.consented ? "Consent OK" : "Declined"}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {sideTab === "chat" && (
                <div className="flex h-full flex-col justify-between gap-3">
                  <div className="space-y-2">
                    {chatMsgs.length === 0 ? (
                      <p className="text-ink-500">No session messages yet.</p>
                    ) : (
                      chatMsgs.map((cm) => (
                        <div key={cm.id} className="rounded border border-ink-800 bg-ink-900 p-2.5">
                          <div className="flex justify-between text-[0.65rem] text-brand-300">
                            <span className="font-semibold">{cm.sender}</span>
                            <span className="font-mono text-ink-500">{cm.time}</span>
                          </div>
                          <p className="mt-1 text-ink-100">{cm.text}</p>
                        </div>
                      ))
                    )}
                  </div>
                  <form onSubmit={sendInMeetingChat} className="flex gap-1.5">
                    <input
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Message room..."
                      className="portal-input !min-h-[36px] !text-xs flex-1"
                    />
                    <button type="submit" className="btn-accent !px-2.5 !py-1.5">
                      <Send size={13} />
                    </button>
                  </form>
                </div>
              )}

              {sideTab === "files" && (
                <div className="space-y-3">
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.csv,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadMeetingFile(f);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploadingFile}
                    className="btn-accent w-full justify-center text-xs"
                  >
                    <Paperclip size={13} /> {uploadingFile ? "Uploading..." : "Share File in Meeting"}
                  </button>
                  {sharedFiles.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 rounded border border-ink-800 bg-ink-900 p-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-white">{f.originalName}</p>
                        <p className="text-[0.65rem] text-ink-400">By {f.uploadedByName}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          api.download(`/communication/attachments/${f.id}/download`, f.originalName)
                        }
                        className="btn-outline !p-1.5"
                        title="Download"
                      >
                        <Download size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {sideTab === "details" && (
                <div className="space-y-3">
                  <div>
                    <p className="portal-label">Agenda</p>
                    <p className="text-ink-200 whitespace-pre-wrap">
                      {meetingState?.agenda || "Not Specified"}
                    </p>
                  </div>
                  <div>
                    <p className="portal-label">Description</p>
                    <p className="text-ink-300 whitespace-pre-wrap">
                      {meetingState?.description || "Not Specified"}
                    </p>
                  </div>
                  <div>
                    <p className="portal-label">Microphone Device</p>
                    <select
                      value={selectedAudioId}
                      onChange={(e) => switchMediaDevice("audio", e.target.value)}
                      className="portal-input !text-xs"
                    >
                      {audioDevices.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || "Microphone"}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <p className="portal-label">Camera Device</p>
                    <select
                      value={selectedVideoId}
                      onChange={(e) => switchMediaDevice("video", e.target.value)}
                      className="portal-input !text-xs"
                    >
                      {videoDevices.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || "Camera"}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Controls */}
      <footer className="border-t border-ink-800 bg-ink-950 px-3 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={toggleMic}
            className={`btn !px-3.5 !py-2.5 text-xs ${
              micOn ? "btn-outline" : "bg-red-600/20 border border-red-500/40 text-red-200"
            }`}
            aria-label={micOn ? "Mute microphone" : "Unmute microphone"}
          >
            {micOn ? <Mic size={16} /> : <MicOff size={16} />}
            <span className="hidden sm:inline">{micOn ? "Mic On" : "Muted"}</span>
          </button>

          <button
            type="button"
            onClick={toggleCam}
            className={`btn !px-3.5 !py-2.5 text-xs ${
              camOn ? "btn-outline" : "bg-red-600/20 border border-red-500/40 text-red-200"
            }`}
            aria-label={camOn ? "Turn camera off" : "Turn camera on"}
          >
            {camOn ? <Video size={16} /> : <VideoOff size={16} />}
            <span className="hidden sm:inline">{camOn ? "Cam On" : "Cam Off"}</span>
          </button>

          <button
            type="button"
            onClick={toggleScreenShare}
            className={`btn !px-3.5 !py-2.5 text-xs ${
              screenOn ? "btn-accent" : "btn-outline"
            }`}
            aria-label="Toggle screen sharing"
          >
            {screenOn ? <MonitorOff size={16} /> : <Monitor size={16} />}
            <span className="hidden sm:inline">{screenOn ? "Stop Share" : "Share Screen"}</span>
          </button>

          {isHost && meetingState?.recordingPreference !== "DISABLED" && (
            <button
              type="button"
              disabled={recordingBusy}
              onClick={handleToggleRecording}
              className={`btn !px-3.5 !py-2.5 text-xs ${
                recordingActive
                  ? "bg-red-600 text-white hover:bg-red-700"
                  : "btn-outline"
              }`}
            >
              {recordingActive ? <Square size={14} /> : <Radio size={15} />}
              <span className="hidden sm:inline">
                {recordingActive ? "Stop Rec" : "Record"}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSideTab((t) => (t === "participants" ? null : "participants"))}
            className={`btn !px-3 !py-2.5 text-xs ${
              sideTab === "participants" ? "btn-accent" : "btn-outline"
            }`}
          >
            <Users size={15} />
          </button>

          <button
            type="button"
            onClick={() => setSideTab((t) => (t === "chat" ? null : "chat"))}
            className={`btn !px-3 !py-2.5 text-xs ${
              sideTab === "chat" ? "btn-accent" : "btn-outline"
            }`}
          >
            <MessageSquare size={15} />
          </button>

          <button
            type="button"
            onClick={() => setSideTab((t) => (t === "files" ? null : "files"))}
            className={`btn !px-3 !py-2.5 text-xs ${
              sideTab === "files" ? "btn-accent" : "btn-outline"
            }`}
          >
            <FileText size={15} />
          </button>

          <button
            type="button"
            onClick={() => setSideTab((t) => (t === "details" ? null : "details"))}
            className={`btn !px-3 !py-2.5 text-xs ${
              sideTab === "details" ? "btn-accent" : "btn-outline"
            }`}
          >
            <Info size={15} />
          </button>

          <button
            type="button"
            onClick={onClose}
            className="btn bg-red-600 text-white hover:bg-red-700 !px-4 !py-2.5 text-xs"
          >
            <PhoneOff size={15} />
            <span>Leave</span>
          </button>
        </div>
      </footer>
    </div>
  );
};

export default MeetingRoomModal;
