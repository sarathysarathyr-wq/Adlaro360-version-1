import { useCallback, useEffect, useRef, useState } from "react";
import type { Room as LiveKitRoom, RemoteTrack } from "livekit-client";
import { supabase } from "@/integrations/supabase/client";
import {
  createMeetRoom,
  endMeetRoom,
  inviteToMeetRoom,
  joinMeetRoom,
  leaveMeetRoom,
  pollMeetRoom,
  sendMeetPeerSignal,
  syncMeetRoom,
  updateMeetMedia,
} from "@/lib/meet.functions";
import {
  formatMeetErrorMessage,
  isDeviceBusyError,
  isDeviceNotFoundError,
  isPermissionDeniedError,
  MEET_SIGNAL_POLL_INTERVAL_MS,
  type MeetConnectionState,
  type MeetIceServerConfig,
  type MeetInviteeInput,
  type MeetJoinResult,
  type MeetPeerSignal,
  type MeetPeerSignalPayload,
  type MeetRole,
  type MeetRoomSnapshot,
  type MeetSfuMode,
} from "@/lib/meet-rules";

export interface MeetClientNotice {
  tone: "error" | "warn" | "info";
  message: string;
  recoverableAction?:
    | "retry-share"
    | "retry-mic"
    | "reconnect"
    | "enable-audio"
    | "open-new-tab"
    | "open-new-tab-mic"
    | undefined;
}

export interface MeetAudioDeviceOption {
  deviceId: string;
  label: string;
}

export interface MeetRemoteAudioStream {
  userId: string;
  displayName: string;
  stream: MediaStream;
  trackKey?: string | undefined;
}

export type MeetMicPermissionState = "prompt" | "granted" | "denied" | "unsupported";

interface MeshPeerEntry {
  peerId: string;
  pc: RTCPeerConnection;
  audioTransceiver: RTCRtpTransceiver | null;
  videoTransceiver: RTCRtpTransceiver | null;
  micSender: RTCRtpSender | null;
  screenVideoSender: RTCRtpSender | null;
  screenAudioSender: RTCRtpSender | null;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingNegotiation: boolean;
  pendingIce: RTCIceCandidateInit[];
  negotiatedOnce: boolean;
}

function createSignalId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `sig-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function stopMediaStreamTracks(stream: MediaStream | null) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // ignore stop error
    }
  }
}

function toRtcIceServers(servers: MeetIceServerConfig[]): RTCIceServer[] {
  return servers.map((s) => ({
    urls: s.urls,
    ...(s.username !== undefined ? { username: s.username } : {}),
    ...(s.credential !== undefined ? { credential: s.credential } : {}),
  }));
}

function toRtcIceCandidate(c: {
  candidate: string;
  sdpMid?: string | null | undefined;
  sdpMLineIndex?: number | null | undefined;
  usernameFragment?: string | null | undefined;
}): RTCIceCandidateInit {
  return {
    candidate: c.candidate,
    ...(c.sdpMid !== undefined ? { sdpMid: c.sdpMid } : {}),
    ...(c.sdpMLineIndex !== undefined ? { sdpMLineIndex: c.sdpMLineIndex } : {}),
    ...(c.usernameFragment !== undefined ? { usernameFragment: c.usernameFragment } : {}),
  };
}

function isEmbeddedFrame(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function isFeaturePolicyBlocked(feature: "display-capture" | "microphone"): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as Document & {
    permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
    featurePolicy?: { allowsFeature?: (feature: string) => boolean };
  };
  try {
    if (doc.permissionsPolicy?.allowsFeature?.(feature) === false) {
      return true;
    }
    if (doc.featurePolicy?.allowsFeature?.(feature) === false) {
      return true;
    }
  } catch {
    // ignore policy inspection error
  }
  return false;
}

function isDisplayCapturePolicyBlocked(): boolean {
  return isFeaturePolicyBlocked("display-capture");
}

function isMicrophonePolicyBlocked(): boolean {
  return isFeaturePolicyBlocked("microphone");
}

function isDisplayCapturePolicyError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const msg = (err as { message?: unknown }).message;
  return (
    typeof msg === "string" &&
    /permissions policy|feature policy|disallowed by.*policy|display-capture/i.test(msg)
  );
}

function isMicrophonePolicyError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const msg = (err as { message?: unknown }).message;
  return (
    typeof msg === "string" &&
    /permissions policy|feature policy|disallowed by.*policy|feature "microphone"/i.test(msg)
  );
}

function classifyMicError(
  err: unknown,
  policyBlocked = false,
): {
  permission: MeetMicPermissionState;
  message: string;
  policyBlocked: boolean;
} {
  if (policyBlocked || isMicrophonePolicyError(err)) {
    return {
      permission: "denied",
      policyBlocked: true,
      message:
        "Microphone access is blocked inside this embedded preview window. Click Open in New Tab to allow microphone access in a standalone HTTPS tab.",
    };
  }
  if (isPermissionDeniedError(err)) {
    const embedded = isEmbeddedFrame();
    return {
      permission: "denied",
      policyBlocked: embedded,
      message: embedded
        ? "Microphone access was blocked in this embedded frame or browser settings. Click Open in New Tab, allow microphone access, and click Retry mic."
        : "Microphone permission was denied. Allow microphone access in your browser settings and click Retry mic.",
    };
  }
  if (isDeviceNotFoundError(err)) {
    return {
      permission: "prompt",
      policyBlocked: false,
      message: "No microphone device was found. Connect a microphone and try again.",
    };
  }
  if (isDeviceBusyError(err)) {
    return {
      permission: "granted",
      policyBlocked: false,
      message:
        "Your microphone is busy or blocked by another application. Close other audio apps and retry.",
    };
  }
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia ||
    (err instanceof Error && /not supported|secure https/i.test(err.message))
  ) {
    return {
      permission: "unsupported",
      policyBlocked: false,
      message: formatMeetErrorMessage(err, "Microphone capture is not supported in this browser."),
    };
  }
  return {
    permission: "prompt",
    policyBlocked: false,
    message: formatMeetErrorMessage(err, "Could not access microphone."),
  };
}

function classifyScreenError(err: unknown, policyBlocked = false): string {
  if (policyBlocked || isDisplayCapturePolicyError(err)) {
    return "Screen sharing is blocked inside this embedded preview window. Click Open in New Tab to share your screen in a standalone HTTPS tab.";
  }
  if (isPermissionDeniedError(err)) {
    return isEmbeddedFrame()
      ? "Screen-sharing permission was denied or blocked in this embedded frame. Click Open in New Tab or Retry sharing to choose a screen, window, or tab."
      : "Screen-sharing permission was denied or cancelled. Click Start Screen Share to choose a screen, window, or tab.";
  }
  if (isDeviceBusyError(err)) {
    return "Could not capture your screen. Ensure screen recording permission is enabled for your browser in your OS Privacy settings and the selected window is available, then click Retry sharing.";
  }
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "Screen sharing requires a secure HTTPS connection.";
  }
  return formatMeetErrorMessage(err, "Could not start screen sharing.");
}

export function useMeetClient(options?: { currentUserId?: string | undefined }) {
  const [room, setRoom] = useState<MeetRoomSnapshot | null>(null);
  const [role, setRole] = useState<MeetRole | null>(null);
  const [sfuMode, setSfuMode] = useState<MeetSfuMode>("webrtc-mesh");
  const [connectionState, setConnectionState] = useState<MeetConnectionState>("idle");
  const [busy, setBusy] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [notice, setNotice] = useState<MeetClientNotice | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [remoteAudioStreams, setRemoteAudioStreams] = useState<MeetRemoteAudioStream[]>([]);
  const [micEnabled, setMicEnabled] = useState(false);
  const [micPermission, setMicPermission] = useState<MeetMicPermissionState>("prompt");
  const [audioDevices, setAudioDevices] = useState<MeetAudioDeviceOption[]>([]);
  const [selectedMicDeviceId, setSelectedMicDeviceId] = useState<string>("");
  const [micLevel, setMicLevel] = useState(0);
  const [isSharing, setIsSharing] = useState(false);
  const [screenSharePolicyBlocked, setScreenSharePolicyBlocked] = useState(false);
  const [micPolicyBlocked, setMicPolicyBlocked] = useState(false);

  const livekitRoomRef = useRef<LiveKitRoom | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const localMicStreamRef = useRef<MediaStream | null>(null);
  const joinResultRef = useRef<MeetJoinResult | null>(null);
  const roomRef = useRef<MeetRoomSnapshot | null>(null);
  const roleRef = useRef<MeetRole | null>(null);
  const currentUserIdRef = useRef<string>(options?.currentUserId ?? "");
  const selectedMicDeviceIdRef = useRef<string>(selectedMicDeviceId);
  const micEnabledRef = useRef<boolean>(micEnabled);
  const isSharingRef = useRef<boolean>(isSharing);
  const isStartingShareRef = useRef<boolean>(false);
  const isTogglingMicRef = useRef<boolean>(false);
  const shareGenerationRef = useRef<number>(0);

  const peersRef = useRef<Map<string, MeshPeerEntry>>(new Map());
  const remoteVideoByPeerRef = useRef<Map<string, MediaStreamTrack>>(new Map());
  const remoteAudioByPeerRef = useRef<Map<string, Map<string, MediaStreamTrack>>>(new Map());
  const remoteAudioStreamsMapRef = useRef<Map<string, MediaStream>>(new Map());
  const remoteAudioMetaRef = useRef<MeetRemoteAudioStream[]>([]);
  const remoteScreenTrackIdRef = useRef<string | null>(null);
  const remoteScreenStreamRef = useRef<MediaStream | null>(null);
  const processedSignalIdsRef = useRef<Set<string>>(new Set());
  const peerSignalQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const realtimeChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const renegotiateTimersRef = useRef<Map<string, number>>(new Map());
  const micMeterCleanupRef = useRef<(() => void) | null>(null);

  roomRef.current = room;
  roleRef.current = role;
  selectedMicDeviceIdRef.current = selectedMicDeviceId;
  micEnabledRef.current = micEnabled;
  isSharingRef.current = isSharing;
  if (options?.currentUserId) {
    currentUserIdRef.current = options.currentUserId;
  }

  const resolveSelfUserId = useCallback(
    async (joined?: MeetJoinResult): Promise<string> => {
      if (currentUserIdRef.current) return currentUserIdRef.current;
      if (options?.currentUserId) {
        currentUserIdRef.current = options.currentUserId;
        return options.currentUserId;
      }
      if (joined?.role === "host") {
        currentUserIdRef.current = joined.room.hostUserId;
        return joined.room.hostUserId;
      }
      try {
        const { data } = await supabase.auth.getSession();
        const uid = data.session?.user?.id;
        if (uid) {
          currentUserIdRef.current = uid;
          return uid;
        }
      } catch {
        // ignore auth fallback error
      }
      return "";
    },
    [options?.currentUserId],
  );

  const refreshAudioDevices = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list
        .filter((d) => d.kind === "audioinput" && d.deviceId)
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label?.trim() || `Microphone ${idx + 1}`,
        }));
      setAudioDevices(inputs);
      if (
        selectedMicDeviceIdRef.current &&
        inputs.length > 0 &&
        !inputs.some((d) => d.deviceId === selectedMicDeviceIdRef.current)
      ) {
        setSelectedMicDeviceId(inputs[0]?.deviceId ?? "");
      }
    } catch {
      // ignore enumerateDevices failure
    }
  }, []);

  useEffect(() => {
    setScreenSharePolicyBlocked(isEmbeddedFrame() && isDisplayCapturePolicyBlocked());
    setMicPolicyBlocked(isEmbeddedFrame() && isMicrophonePolicyBlocked());
    void refreshAudioDevices();
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    const onDeviceChange = () => {
      void refreshAudioDevices();
    };
    md?.addEventListener?.("devicechange", onDeviceChange);

    let permStatus: PermissionStatus | null = null;
    const onPermChange = () => {
      if (!permStatus) return;
      if (
        permStatus.state === "granted" ||
        permStatus.state === "denied" ||
        permStatus.state === "prompt"
      ) {
        setMicPermission(permStatus.state);
      }
    };
    if (typeof navigator !== "undefined" && navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          permStatus = status;
          onPermChange();
          status.addEventListener?.("change", onPermChange);
        })
        .catch(() => undefined);
    }

    return () => {
      md?.removeEventListener?.("devicechange", onDeviceChange);
      permStatus?.removeEventListener?.("change", onPermChange);
    };
  }, [refreshAudioDevices]);

  const stopMicMeter = useCallback(() => {
    if (micMeterCleanupRef.current) {
      try {
        micMeterCleanupRef.current();
      } catch {
        // ignore audio context cleanup error
      }
      micMeterCleanupRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const startMicMeter = useCallback(
    (stream: MediaStream | null) => {
      stopMicMeter();
      if (!stream || typeof window === "undefined") return;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        const ctx = new AudioCtx();
        if (ctx.state === "suspended") {
          void ctx.resume().catch(() => undefined);
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        // Connect ONLY to analyser (never destination) to monitor mic input without speaker echo.
        source.connect(analyser);
        const samples = new Uint8Array(analyser.frequencyBinCount);
        const intervalId = window.setInterval(() => {
          if (!micEnabledRef.current) {
            setMicLevel(0);
            return;
          }
          analyser.getByteTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i += 1) {
            const centered = ((samples[i] ?? 128) - 128) / 128;
            sumSq += centered * centered;
          }
          const rms = Math.sqrt(sumSq / samples.length);
          const next = Math.min(100, Math.round(rms * 320));
          setMicLevel(next);
        }, 120);

        micMeterCleanupRef.current = () => {
          window.clearInterval(intervalId);
          try {
            source.disconnect();
            analyser.disconnect();
          } catch {
            // ignore disconnect errors
          }
          void ctx.close().catch(() => undefined);
        };
      } catch {
        setMicLevel(0);
      }
    },
    [stopMicMeter],
  );

  const rebuildRemoteMediaState = useCallback(() => {
    const activeRoom = roomRef.current;
    const participantNames = new Map<string, string>();
    if (activeRoom) {
      participantNames.set(activeRoom.hostUserId, activeRoom.hostName);
      for (const p of activeRoom.participants) {
        participantNames.set(p.userId, p.displayName);
      }
    }

    // Remote screen stream: keep stable MediaStream reference unless active screen track changed
    let preferredScreenTrack: MediaStreamTrack | null = null;
    if (activeRoom?.isSharing) {
      if (activeRoom.sharingUserId) {
        if (activeRoom.sharingUserId !== currentUserIdRef.current) {
          const preferred = remoteVideoByPeerRef.current.get(activeRoom.sharingUserId);
          if (preferred && preferred.readyState === "live") {
            preferredScreenTrack = preferred;
          }
        }
      } else {
        for (const [peerId, track] of remoteVideoByPeerRef.current.entries()) {
          if (peerId !== currentUserIdRef.current && track.readyState === "live") {
            preferredScreenTrack = track;
            break;
          }
        }
      }
    }
    const nextScreenId = preferredScreenTrack?.id ?? null;
    if (nextScreenId !== remoteScreenTrackIdRef.current) {
      remoteScreenTrackIdRef.current = nextScreenId;
      const nextScreenStream = preferredScreenTrack
        ? new MediaStream([preferredScreenTrack])
        : null;
      remoteScreenStreamRef.current = nextScreenStream;
      setRemoteScreenStream(nextScreenStream);
    }

    // Remote audio streams: keep one persistent MediaStream per remote peer so 1.2s sync polls never chop playback
    const activeAudioPeerIds = new Set<string>();
    let audioListChanged = false;
    const nextAudioList: MeetRemoteAudioStream[] = [];

    for (const [peerId, tracksMap] of remoteAudioByPeerRef.current.entries()) {
      const liveTracks = Array.from(tracksMap.values()).filter((t) => t.readyState === "live");
      if (liveTracks.length === 0) continue;
      activeAudioPeerIds.add(peerId);
      const trackKey = liveTracks
        .map((t) => t.id)
        .sort()
        .join(",");

      let persistentStream = remoteAudioStreamsMapRef.current.get(peerId);
      if (!persistentStream) {
        persistentStream = new MediaStream(liveTracks);
        remoteAudioStreamsMapRef.current.set(peerId, persistentStream);
        audioListChanged = true;
      } else {
        const existingTracks = persistentStream.getAudioTracks();
        const existingIds = new Set(existingTracks.map((t) => t.id));
        const liveIds = new Set(liveTracks.map((t) => t.id));
        for (const t of existingTracks) {
          if (!liveIds.has(t.id)) {
            persistentStream.removeTrack(t);
            audioListChanged = true;
          }
        }
        for (const t of liveTracks) {
          if (!existingIds.has(t.id)) {
            persistentStream.addTrack(t);
            audioListChanged = true;
          }
        }
      }

      nextAudioList.push({
        userId: peerId,
        displayName: participantNames.get(peerId) ?? "Participant",
        stream: persistentStream,
        trackKey,
      });
    }

    for (const stalePeerId of Array.from(remoteAudioStreamsMapRef.current.keys())) {
      if (!activeAudioPeerIds.has(stalePeerId)) {
        remoteAudioStreamsMapRef.current.delete(stalePeerId);
        audioListChanged = true;
      }
    }

    const prevList = remoteAudioMetaRef.current;
    if (
      audioListChanged ||
      prevList.length !== nextAudioList.length ||
      prevList.some(
        (prev, idx) =>
          prev.userId !== nextAudioList[idx]?.userId ||
          prev.displayName !== nextAudioList[idx]?.displayName ||
          prev.stream !== nextAudioList[idx]?.stream ||
          prev.trackKey !== nextAudioList[idx]?.trackKey,
      )
    ) {
      remoteAudioMetaRef.current = nextAudioList;
      setRemoteAudioStreams(nextAudioList);
    }
  }, []);

  const closeMeshPeer = useCallback(
    (peerId: string) => {
      const timer = renegotiateTimersRef.current.get(peerId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        renegotiateTimersRef.current.delete(peerId);
      }
      const entry = peersRef.current.get(peerId);
      if (entry) {
        try {
          entry.pc.close();
        } catch {
          // ignore
        }
        peersRef.current.delete(peerId);
      }
      remoteVideoByPeerRef.current.delete(peerId);
      remoteAudioByPeerRef.current.delete(peerId);
      peerSignalQueuesRef.current.delete(peerId);
      rebuildRemoteMediaState();
    },
    [rebuildRemoteMediaState],
  );

  const cleanupMediaAndConnections = useCallback(async () => {
    stopMicMeter();
    for (const peerId of Array.from(peersRef.current.keys())) {
      closeMeshPeer(peerId);
    }
    peersRef.current.clear();
    remoteVideoByPeerRef.current.clear();
    remoteAudioByPeerRef.current.clear();
    remoteAudioStreamsMapRef.current.clear();
    remoteAudioMetaRef.current = [];
    remoteScreenTrackIdRef.current = null;
    remoteScreenStreamRef.current = null;
    processedSignalIdsRef.current.clear();
    peerSignalQueuesRef.current.clear();

    if (realtimeChannelRef.current) {
      const ch = realtimeChannelRef.current;
      realtimeChannelRef.current = null;
      await supabase.removeChannel(ch).catch(() => undefined);
    }

    if (livekitRoomRef.current) {
      try {
        await livekitRoomRef.current.disconnect();
      } catch {
        // ignore disconnect error
      }
      livekitRoomRef.current = null;
    }

    stopMediaStreamTracks(localScreenStreamRef.current);
    localScreenStreamRef.current = null;
    stopMediaStreamTracks(localMicStreamRef.current);
    localMicStreamRef.current = null;

    roomRef.current = null;
    roleRef.current = null;
    setLocalScreenStream(null);
    setRemoteScreenStream(null);
    setRemoteAudioStreams([]);
    setMicEnabled(false);
    isStartingShareRef.current = false;
    setIsSharing(false);
  }, [closeMeshPeer, stopMicMeter]);

  const sendSignalToPeer = useCallback(
    async (roomId: string, toUserId: string, payload: MeetPeerSignalPayload) => {
      const signalId = createSignalId();
      try {
        await sendMeetPeerSignal({ data: { roomId, toUserId, payload, signalId } });
      } catch {
        // Fallback already attempted; server poll keeps state moving.
      }
      const ch = realtimeChannelRef.current as {
        send?: (msg: { type: "broadcast"; event: string; payload: unknown }) => Promise<unknown>;
      } | null;
      const fromUserId = currentUserIdRef.current;
      if (ch?.send && fromUserId) {
        void ch
          .send({
            type: "broadcast",
            event: "signal",
            payload: {
              id: signalId,
              fromUserId,
              toUserId,
              payload,
              createdAt: Date.now(),
            } satisfies MeetPeerSignal,
          })
          .catch(() => undefined);
      }
    },
    [],
  );

  const broadcastMediaChange = useCallback(() => {
    const ch = realtimeChannelRef.current as {
      send?: (msg: { type: "broadcast"; event: string; payload: unknown }) => Promise<unknown>;
    } | null;
    if (ch?.send) {
      void ch
        .send({
          type: "broadcast",
          event: "media",
          payload: { userId: currentUserIdRef.current },
        })
        .catch(() => undefined);
    }
  }, []);

  const scheduleRenegotiateRef = useRef<(peerId: string) => void>(() => undefined);

  const renegotiatePeer = useCallback(
    async (peerId: string) => {
      const activeRoom = roomRef.current;
      const entry = peersRef.current.get(peerId);
      if (!activeRoom || !entry || entry.pc.connectionState === "closed") return;
      if (entry.makingOffer || entry.pc.signalingState !== "stable") {
        entry.pendingNegotiation = true;
        return;
      }

      entry.pendingNegotiation = false;
      try {
        entry.makingOffer = true;
        entry.negotiatedOnce = true;
        const offer = await entry.pc.createOffer();
        if (entry.pc.signalingState !== "stable") {
          entry.pendingNegotiation = true;
          return;
        }
        await entry.pc.setLocalDescription(offer);
        const sdp = entry.pc.localDescription?.sdp ?? offer.sdp;
        if (sdp) {
          await sendSignalToPeer(activeRoom.roomId, peerId, { kind: "offer", sdp });
        }
      } catch {
        // Ignore transient glare / negotiation race
      } finally {
        entry.makingOffer = false;
        const latest = peersRef.current.get(peerId);
        if (
          latest &&
          latest.pendingNegotiation &&
          latest.pc.connectionState !== "closed" &&
          latest.pc.signalingState === "stable"
        ) {
          latest.pendingNegotiation = false;
          scheduleRenegotiateRef.current(peerId);
        }
      }
    },
    [sendSignalToPeer],
  );

  const scheduleRenegotiate = useCallback(
    (peerId: string) => {
      if (renegotiateTimersRef.current.has(peerId)) return;
      const timer = window.setTimeout(() => {
        renegotiateTimersRef.current.delete(peerId);
        void renegotiatePeer(peerId);
      }, 40);
      renegotiateTimersRef.current.set(peerId, timer);
    },
    [renegotiatePeer],
  );
  scheduleRenegotiateRef.current = scheduleRenegotiate;

  const updateConnectionAggregateState = useCallback(() => {
    const activeRoom = roomRef.current;
    if (!activeRoom || activeRoom.status !== "active") return;
    const entries = Array.from(peersRef.current.values());
    if (entries.length === 0) {
      setConnectionState("connected");
      return;
    }
    const states = entries.map((e) => {
      const cs = e.pc.connectionState;
      const ics = e.pc.iceConnectionState;
      if (cs === "connected" || ics === "connected" || ics === "completed") return "connected";
      if (cs === "failed" || ics === "failed") return "failed";
      if (cs === "disconnected" || ics === "disconnected") return "disconnected";
      return cs ?? "connecting";
    });
    if (states.some((s) => s === "connected")) {
      setConnectionState("connected");
      setNotice((prev) => (prev?.recoverableAction === "reconnect" ? null : prev));
    } else if (states.some((s) => s === "connecting" || s === "new")) {
      setConnectionState("connecting");
    } else if (states.some((s) => s === "disconnected")) {
      setConnectionState("reconnecting");
    } else if (states.every((s) => s === "failed" || s === "closed")) {
      setConnectionState("failed");
    }
  }, []);

  const registerRemoteTrack = useCallback(
    (peerId: string, track: MediaStreamTrack) => {
      if (track.kind === "video") {
        if (remoteVideoByPeerRef.current.get(peerId) !== track) {
          remoteVideoByPeerRef.current.set(peerId, track);
          track.onended = () => {
            if (remoteVideoByPeerRef.current.get(peerId) === track) {
              remoteVideoByPeerRef.current.delete(peerId);
              rebuildRemoteMediaState();
            }
          };
          track.onunmute = () => {
            rebuildRemoteMediaState();
          };
          track.onmute = () => {
            rebuildRemoteMediaState();
          };
        }
        rebuildRemoteMediaState();
      } else if (track.kind === "audio") {
        let map = remoteAudioByPeerRef.current.get(peerId);
        if (!map) {
          map = new Map();
          remoteAudioByPeerRef.current.set(peerId, map);
        }
        if (!map.has(track.id)) {
          map.set(track.id, track);
          track.onended = () => {
            remoteAudioByPeerRef.current.get(peerId)?.delete(track.id);
            rebuildRemoteMediaState();
          };
          track.onunmute = () => {
            rebuildRemoteMediaState();
          };
        }
        rebuildRemoteMediaState();
      }
    },
    [rebuildRemoteMediaState],
  );

  const syncPeerTracksFromConnection = useCallback(
    (peerId: string, pc: RTCPeerConnection) => {
      if (typeof pc.getReceivers !== "function") return;
      const receivers = pc.getReceivers();
      if (!Array.isArray(receivers)) return;
      for (const receiver of receivers) {
        if (receiver?.track) {
          registerRemoteTrack(peerId, receiver.track);
        }
      }
    },
    [registerRemoteTrack],
  );

  const reconcilePeerTransceivers = useCallback((entry: MeshPeerEntry) => {
    const pc = entry.pc;
    if (typeof pc.getTransceivers !== "function") return;
    const transceivers = pc.getTransceivers();
    if (!Array.isArray(transceivers) || transceivers.length === 0) return;

    const findByKind = (kind: "audio" | "video") =>
      transceivers.find(
        (tr) =>
          (tr.receiver?.track?.kind === kind || tr.sender?.track?.kind === kind) && tr.mid !== null,
      ) ??
      transceivers.find(
        (tr) => tr.receiver?.track?.kind === kind || tr.sender?.track?.kind === kind,
      ) ??
      null;

    if (!entry.audioTransceiver || !transceivers.includes(entry.audioTransceiver)) {
      const audioTr = findByKind("audio");
      if (audioTr) {
        entry.audioTransceiver = audioTr;
        if (audioTr.sender) {
          entry.micSender = audioTr.sender;
        }
      }
    } else if (entry.audioTransceiver.sender) {
      entry.micSender = entry.audioTransceiver.sender;
    }

    if (!entry.videoTransceiver || !transceivers.includes(entry.videoTransceiver)) {
      const videoTr = findByKind("video");
      if (videoTr) {
        entry.videoTransceiver = videoTr;
        if (videoTr.sender) {
          entry.screenVideoSender = videoTr.sender;
        }
      }
    } else if (entry.videoTransceiver.sender) {
      entry.screenVideoSender = entry.videoTransceiver.sender;
    }
  }, []);

  const attachLocalTracksToPeer = useCallback(
    async (entry: MeshPeerEntry): Promise<boolean> => {
      reconcilePeerTransceivers(entry);
      const pc = entry.pc;
      const selfId = currentUserIdRef.current;
      const isInitiator = Boolean(selfId && entry.peerId && selfId > entry.peerId);
      const canMutateTransceivers = isInitiator || Boolean(pc.remoteDescription);
      let needsRenegotiation = false;

      const micTrack =
        localMicStreamRef.current?.getAudioTracks().find((t) => t.readyState === "live") ?? null;

      if (entry.audioTransceiver) {
        if (
          "direction" in entry.audioTransceiver &&
          entry.audioTransceiver.direction !== "sendrecv"
        ) {
          try {
            entry.audioTransceiver.direction = "sendrecv";
            needsRenegotiation = true;
          } catch {
            // ignore readonly direction in mocks
          }
        }
        entry.micSender = entry.audioTransceiver.sender;
        if (micTrack && entry.micSender && entry.micSender.track !== micTrack) {
          await entry.micSender.replaceTrack(micTrack).catch(() => undefined);
        }
        if (
          micTrack &&
          entry.audioTransceiver.currentDirection &&
          entry.audioTransceiver.currentDirection !== "sendrecv" &&
          entry.audioTransceiver.currentDirection !== "sendonly"
        ) {
          needsRenegotiation = true;
        }
      } else if (micTrack && canMutateTransceivers) {
        if (entry.micSender) {
          if (entry.micSender.track !== micTrack) {
            await entry.micSender.replaceTrack(micTrack).catch(() => undefined);
          }
        } else if (typeof pc.addTrack === "function") {
          entry.micSender = pc.addTrack(micTrack, localMicStreamRef.current!);
          needsRenegotiation = true;
        }
      }

      const screenStream = localScreenStreamRef.current;
      const screenVideo =
        screenStream?.getVideoTracks().find((t) => t.readyState === "live") ?? null;
      const screenAudio =
        screenStream?.getAudioTracks().find((t) => t.readyState === "live") ?? null;

      if (
        !entry.videoTransceiver &&
        screenVideo &&
        canMutateTransceivers &&
        typeof pc.addTransceiver === "function"
      ) {
        try {
          const videoTr = pc.addTransceiver("video", { direction: "sendrecv" });
          if (videoTr) {
            entry.videoTransceiver = videoTr;
            if (videoTr.sender) {
              entry.screenVideoSender = videoTr.sender;
            }
            needsRenegotiation = true;
          }
        } catch {
          // Fallback to addTrack below
        }
      }

      if (entry.videoTransceiver) {
        entry.screenVideoSender = entry.videoTransceiver.sender;
        if (screenVideo) {
          if (
            "direction" in entry.videoTransceiver &&
            entry.videoTransceiver.direction !== "sendrecv"
          ) {
            try {
              entry.videoTransceiver.direction = "sendrecv";
              needsRenegotiation = true;
            } catch {
              // ignore readonly direction in mocks
            }
          }
          if (entry.screenVideoSender && entry.screenVideoSender.track !== screenVideo) {
            await entry.screenVideoSender.replaceTrack(screenVideo).catch(() => undefined);
          }
          if (
            entry.videoTransceiver.currentDirection &&
            entry.videoTransceiver.currentDirection !== "sendrecv" &&
            entry.videoTransceiver.currentDirection !== "sendonly"
          ) {
            needsRenegotiation = true;
          }
        } else {
          if (
            "direction" in entry.videoTransceiver &&
            entry.videoTransceiver.direction !== "recvonly"
          ) {
            try {
              entry.videoTransceiver.direction = "recvonly";
              needsRenegotiation = true;
            } catch {
              // ignore readonly direction in mocks
            }
          }
          if (entry.screenVideoSender?.track) {
            await entry.screenVideoSender.replaceTrack(null).catch(() => undefined);
          }
        }
      } else if (screenVideo && canMutateTransceivers) {
        if (entry.screenVideoSender) {
          if (entry.screenVideoSender.track !== screenVideo) {
            await entry.screenVideoSender.replaceTrack(screenVideo).catch(() => undefined);
          }
        } else if (typeof pc.addTrack === "function") {
          entry.screenVideoSender = pc.addTrack(screenVideo, screenStream!);
          needsRenegotiation = true;
        }
      } else if (entry.screenVideoSender) {
        if (typeof pc.removeTrack === "function") {
          try {
            pc.removeTrack(entry.screenVideoSender);
          } catch {
            await entry.screenVideoSender.replaceTrack(null).catch(() => undefined);
          }
          entry.screenVideoSender = null;
          needsRenegotiation = true;
        } else {
          await entry.screenVideoSender.replaceTrack(null).catch(() => undefined);
        }
      }

      if (screenAudio && screenStream && canMutateTransceivers) {
        if (entry.screenAudioSender) {
          if (entry.screenAudioSender.track !== screenAudio) {
            await entry.screenAudioSender.replaceTrack(screenAudio).catch(() => undefined);
          }
        } else if (typeof pc.addTrack === "function") {
          entry.screenAudioSender = pc.addTrack(screenAudio, screenStream);
          needsRenegotiation = true;
        }
      } else if (entry.screenAudioSender) {
        if (typeof pc.removeTrack === "function") {
          try {
            pc.removeTrack(entry.screenAudioSender);
          } catch {
            await entry.screenAudioSender.replaceTrack(null).catch(() => undefined);
          }
          entry.screenAudioSender = null;
          needsRenegotiation = true;
        } else {
          await entry.screenAudioSender.replaceTrack(null).catch(() => undefined);
        }
      }

      return needsRenegotiation;
    },
    [reconcilePeerTransceivers],
  );

  const createMeshPeer = useCallback(
    async (peerId: string, iceServers: MeetIceServerConfig[]) => {
      if (typeof RTCPeerConnection === "undefined") return;
      if (peersRef.current.has(peerId)) return;

      const activeRoom = roomRef.current;
      if (!activeRoom) return;

      const pc = new RTCPeerConnection({ iceServers: toRtcIceServers(iceServers) });
      const entry: MeshPeerEntry = {
        peerId,
        pc,
        audioTransceiver: null,
        videoTransceiver: null,
        micSender: null,
        screenVideoSender: null,
        screenAudioSender: null,
        makingOffer: false,
        ignoreOffer: false,
        isSettingRemoteAnswerPending: false,
        pendingNegotiation: false,
        pendingIce: [],
        negotiatedOnce: false,
      };
      peersRef.current.set(peerId, entry);

      pc.onicecandidate = (event) => {
        if (event.candidate && event.candidate.candidate) {
          const currentRoom = roomRef.current;
          if (!currentRoom) return;
          void sendSignalToPeer(currentRoom.roomId, peerId, {
            kind: "ice",
            candidate: {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid,
              sdpMLineIndex: event.candidate.sdpMLineIndex,
              usernameFragment: event.candidate.usernameFragment ?? null,
            },
          });
        }
      };

      pc.onnegotiationneeded = () => {
        const selfId = currentUserIdRef.current;
        if (selfId && selfId < peerId && !pc.remoteDescription && !entry.negotiatedOnce) {
          return;
        }
        scheduleRenegotiate(peerId);
      };

      pc.ontrack = (event) => {
        registerRemoteTrack(peerId, event.track);
      };

      const handlePeerFailure = () => {
        updateConnectionAggregateState();
        const failed = pc.connectionState === "failed" || pc.iceConnectionState === "failed";
        if (failed && roomRef.current?.status === "active") {
          try {
            pc.restartIce?.();
          } catch {
            // ignore
          }
          const currentSelfId = currentUserIdRef.current;
          if (!currentSelfId || currentSelfId > peerId) {
            scheduleRenegotiate(peerId);
          }
        }
      };

      pc.onconnectionstatechange = handlePeerFailure;
      pc.oniceconnectionstatechange = handlePeerFailure;

      const selfId = currentUserIdRef.current;
      const isInitiator = Boolean(selfId && peerId && selfId > peerId);

      // Only the deterministic initiator pre-allocates transceivers before the initial offer.
      // The polite answerer waits for setRemoteDescription(offer) so it binds onto the exact
      // mid-matched transceivers rather than creating orphan mid: null transceivers.
      let addedTracks = false;
      if (isInitiator || pc.remoteDescription) {
        if (typeof pc.addTransceiver === "function") {
          try {
            const audioTr = pc.addTransceiver("audio", { direction: "sendrecv" });
            if (audioTr) {
              entry.audioTransceiver = audioTr;
              if (audioTr.sender) {
                entry.micSender = audioTr.sender;
              }
              addedTracks = true;
            }
          } catch {
            // Fallback to addTrack below
          }
          try {
            const hasLocalScreen = Boolean(
              localScreenStreamRef.current?.getVideoTracks().some((t) => t.readyState === "live"),
            );
            const videoTr = pc.addTransceiver("video", {
              direction: hasLocalScreen ? "sendrecv" : "recvonly",
            });
            if (videoTr) {
              entry.videoTransceiver = videoTr;
              if (videoTr.sender) {
                entry.screenVideoSender = videoTr.sender;
              }
              addedTracks = true;
            }
          } catch {
            // Fallback below
          }
        }

        if (await attachLocalTracksToPeer(entry)) {
          addedTracks = true;
        }
      }

      if (isInitiator && (addedTracks || !entry.negotiatedOnce)) {
        scheduleRenegotiate(peerId);
      }
    },
    [
      attachLocalTracksToPeer,
      registerRemoteTrack,
      scheduleRenegotiate,
      sendSignalToPeer,
      updateConnectionAggregateState,
    ],
  );

  const syncMeshPeers = useCallback(
    async (snapshot: MeetRoomSnapshot) => {
      const join = joinResultRef.current;
      if (!join || join.sfuMode === "livekit" || snapshot.status !== "active") return;

      const selfId = await resolveSelfUserId(join);
      const expectedPeers = new Set<string>();
      if (snapshot.hostUserId && snapshot.hostUserId !== selfId) {
        const existingHostPeer = peersRef.current.get(snapshot.hostUserId);
        const hostWebRtcAlive =
          Boolean(existingHostPeer) &&
          existingHostPeer!.pc.connectionState !== "failed" &&
          existingHostPeer!.pc.connectionState !== "closed";
        if (snapshot.hostConnected || hostWebRtcAlive) {
          expectedPeers.add(snapshot.hostUserId);
        }
      }
      for (const p of snapshot.participants) {
        if (p.userId && p.userId !== selfId) {
          expectedPeers.add(p.userId);
        }
      }

      for (const existingPeerId of Array.from(peersRef.current.keys())) {
        if (!expectedPeers.has(existingPeerId)) {
          closeMeshPeer(existingPeerId);
        }
      }

      for (const peerId of expectedPeers) {
        if (!peersRef.current.has(peerId)) {
          await createMeshPeer(peerId, join.iceServers);
        }
      }

      updateConnectionAggregateState();
    },
    [closeMeshPeer, createMeshPeer, resolveSelfUserId, updateConnectionAggregateState],
  );

  const processIncomingSignal = useCallback(
    async (signal: MeetPeerSignal) => {
      if (processedSignalIdsRef.current.has(signal.id)) return;
      processedSignalIdsRef.current.add(signal.id);
      if (processedSignalIdsRef.current.size > 500) {
        const first = processedSignalIdsRef.current.values().next().value;
        if (first) processedSignalIdsRef.current.delete(first);
      }

      const activeRoom = roomRef.current;
      const join = joinResultRef.current;
      if (!activeRoom || !join || activeRoom.status !== "active") return;

      const selfId = await resolveSelfUserId(join);
      if (signal.toUserId !== selfId || signal.fromUserId === selfId) return;

      if (!peersRef.current.has(signal.fromUserId)) {
        await createMeshPeer(signal.fromUserId, join.iceServers);
      }
      let entry = peersRef.current.get(signal.fromUserId);
      if (!entry || entry.pc.connectionState === "closed") return;

      let pc = entry.pc;
      const polite = selfId < signal.fromUserId;

      try {
        if (signal.payload.kind === "offer" || signal.payload.kind === "answer") {
          const description: RTCSessionDescriptionInit = {
            type: signal.payload.kind,
            sdp: signal.payload.sdp,
          };
          const readyForOffer =
            !entry.makingOffer &&
            (pc.signalingState === "stable" || entry.isSettingRemoteAnswerPending);
          const offerCollision = description.type === "offer" && !readyForOffer;

          entry.ignoreOffer = !polite && offerCollision;
          if (entry.ignoreOffer) return;

          entry.isSettingRemoteAnswerPending = description.type === "answer";
          try {
            await pc.setRemoteDescription(description);
          } catch (sdpErr) {
            entry.isSettingRemoteAnswerPending = false;
            if (description.type === "offer") {
              // Recover cleanly if peer rejoined quickly with different m-lines
              closeMeshPeer(signal.fromUserId);
              await createMeshPeer(signal.fromUserId, join.iceServers);
              entry = peersRef.current.get(signal.fromUserId);
              if (!entry) return;
              pc = entry.pc;
              await pc.setRemoteDescription(description);
            } else {
              throw sdpErr;
            }
          }
          entry.isSettingRemoteAnswerPending = false;
          entry.negotiatedOnce = true;

          reconcilePeerTransceivers(entry);
          syncPeerTracksFromConnection(signal.fromUserId, pc);

          if (entry.pendingIce.length > 0 && typeof pc.addIceCandidate === "function") {
            const buffered = entry.pendingIce.splice(0, entry.pendingIce.length);
            for (const cand of buffered) {
              await pc.addIceCandidate(cand).catch(() => undefined);
            }
          }

          if (description.type === "offer") {
            const hadScreenAudio = Boolean(entry.screenAudioSender);
            await attachLocalTracksToPeer(entry);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            const hasUnnegotiatedTransceiver =
              typeof pc.getTransceivers === "function" &&
              pc.getTransceivers().some((tr) => tr.mid === null);
            const liveScreenVideo = localScreenStreamRef.current
              ?.getVideoTracks()
              .find((t) => t.readyState === "live");
            const liveMicTrack = localMicStreamRef.current
              ?.getAudioTracks()
              .find((t) => t.readyState === "live");
            const videoCannotSendYet = Boolean(
              liveScreenVideo &&
              entry.videoTransceiver &&
              entry.videoTransceiver.currentDirection &&
              entry.videoTransceiver.currentDirection !== "sendrecv" &&
              entry.videoTransceiver.currentDirection !== "sendonly",
            );
            const audioCannotSendYet = Boolean(
              liveMicTrack &&
              entry.audioTransceiver &&
              entry.audioTransceiver.currentDirection &&
              entry.audioTransceiver.currentDirection !== "sendrecv" &&
              entry.audioTransceiver.currentDirection !== "sendonly",
            );
            if (
              hasUnnegotiatedTransceiver ||
              (!hadScreenAudio && Boolean(entry.screenAudioSender)) ||
              videoCannotSendYet ||
              audioCannotSendYet
            ) {
              entry.pendingNegotiation = true;
            }
            const sdp = pc.localDescription?.sdp ?? answer.sdp;
            if (sdp) {
              await sendSignalToPeer(activeRoom.roomId, signal.fromUserId, {
                kind: "answer",
                sdp,
              });
            }
          }

          if (
            entry.pendingNegotiation &&
            pc.connectionState !== "closed" &&
            pc.signalingState === "stable"
          ) {
            entry.pendingNegotiation = false;
            scheduleRenegotiate(signal.fromUserId);
          }
        } else if (signal.payload.kind === "ice") {
          if (entry.ignoreOffer) return;
          const rtcCandidate = toRtcIceCandidate(signal.payload.candidate);
          if (!pc.remoteDescription) {
            entry.pendingIce.push(rtcCandidate);
          } else if (typeof pc.addIceCandidate === "function") {
            await pc.addIceCandidate(rtcCandidate).catch(() => undefined);
          }
        }
      } catch {
        if (entry) entry.isSettingRemoteAnswerPending = false;
      }
    },
    [
      attachLocalTracksToPeer,
      closeMeshPeer,
      createMeshPeer,
      reconcilePeerTransceivers,
      resolveSelfUserId,
      scheduleRenegotiate,
      sendSignalToPeer,
      syncPeerTracksFromConnection,
    ],
  );

  const handleIncomingSignal = useCallback(
    (signal: MeetPeerSignal): Promise<void> => {
      const peerKey = signal.fromUserId || "__unknown__";
      const prev = peerSignalQueuesRef.current.get(peerKey) ?? Promise.resolve();
      const next = prev.catch(() => undefined).then(() => processIncomingSignal(signal));
      peerSignalQueuesRef.current.set(peerKey, next);
      return next;
    },
    [processIncomingSignal],
  );

  const connectLiveKitRoom = useCallback(
    async (join: MeetJoinResult) => {
      if (!join.livekit) {
        throw new Error("LiveKit connection parameters were missing.");
      }
      const { Room, RoomEvent, Track } = await import("livekit-client");
      const lkRoom = new Room({
        adaptiveStream: true,
        dynacast: true,
      });
      livekitRoomRef.current = lkRoom;

      const syncLiveKitTracks = () => {
        const currentRoom = roomRef.current;
        remoteVideoByPeerRef.current.clear();
        remoteAudioByPeerRef.current.clear();

        for (const remoteParticipant of lkRoom.remoteParticipants.values()) {
          const peerId = remoteParticipant.identity;
          for (const pub of remoteParticipant.trackPublications.values()) {
            const track = pub.track as RemoteTrack | undefined;
            if (!track?.mediaStreamTrack) continue;
            if (track.kind === Track.Kind.Video) {
              remoteVideoByPeerRef.current.set(peerId, track.mediaStreamTrack);
            } else if (track.kind === Track.Kind.Audio) {
              let map = remoteAudioByPeerRef.current.get(peerId);
              if (!map) {
                map = new Map();
                remoteAudioByPeerRef.current.set(peerId, map);
              }
              map.set(track.mediaStreamTrack.id, track.mediaStreamTrack);
            }
          }
        }

        if (currentRoom) {
          rebuildRemoteMediaState();
        }
      };

      lkRoom.on(RoomEvent.TrackSubscribed, syncLiveKitTracks);
      lkRoom.on(RoomEvent.TrackUnsubscribed, syncLiveKitTracks);
      lkRoom.on(RoomEvent.TrackUnmuted, syncLiveKitTracks);
      lkRoom.on(RoomEvent.TrackMuted, syncLiveKitTracks);
      lkRoom.on(RoomEvent.ParticipantDisconnected, syncLiveKitTracks);

      lkRoom.on(RoomEvent.Reconnecting, () => {
        setConnectionState("reconnecting");
        setNotice({ tone: "warn", message: "Connection interrupted. Reconnecting to meeting..." });
      });

      lkRoom.on(RoomEvent.Reconnected, () => {
        setConnectionState("connected");
        setNotice(null);
      });

      lkRoom.on(RoomEvent.Disconnected, () => {
        if (roomRef.current?.status === "active") {
          setConnectionState("disconnected");
          setNotice({
            tone: "error",
            message: "Disconnected from the meeting stream. Check your network connection.",
            recoverableAction: "reconnect",
          });
        }
      });

      setConnectionState("connecting");
      await lkRoom.connect(join.livekit.url, join.livekit.token);
      setConnectionState("connected");
      setNotice(null);
      syncLiveKitTracks();
    },
    [rebuildRemoteMediaState],
  );

  const acquireMicrophoneTrack = useCallback(
    async (deviceIdOverride?: string): Promise<MediaStreamTrack> => {
      if (typeof window !== "undefined" && window.isSecureContext === false) {
        throw new Error("Microphone access requires a secure HTTPS connection.");
      }
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setMicPermission("unsupported");
        throw new Error("Microphone capture is not supported in this browser.");
      }

      const targetDevice = deviceIdOverride ?? selectedMicDeviceIdRef.current;
      const specificDevice = targetDevice && targetDevice !== "default" ? targetDevice : "";
      const baseAudio: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // Strictly audio-only: video MUST remain false (no camera access ever).
          audio: specificDevice ? { ...baseAudio, deviceId: { exact: specificDevice } } : baseAudio,
          video: false,
        });
      } catch (err) {
        const name = (err as { name?: string } | null)?.name;
        const canRetryConstraints =
          name === "OverconstrainedError" ||
          name === "NotFoundError" ||
          name === "ConstraintNotSatisfiedError" ||
          name === "TypeError" ||
          name === "NotSupportedError";
        if (!canRetryConstraints) {
          throw err;
        }
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: specificDevice ? { deviceId: { ideal: specificDevice } } : baseAudio,
            video: false,
          });
        } catch (secondErr) {
          const secondName = (secondErr as { name?: string } | null)?.name;
          if (
            secondName === "OverconstrainedError" ||
            secondName === "NotFoundError" ||
            secondName === "ConstraintNotSatisfiedError" ||
            secondName === "TypeError" ||
            secondName === "NotSupportedError"
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: true,
              video: false,
            });
          } else {
            throw secondErr;
          }
        }
      }

      const track = stream.getAudioTracks()[0] ?? null;
      if (!track) {
        stopMediaStreamTracks(stream);
        throw new Error("No microphone input device was found.");
      }

      const prevStream = localMicStreamRef.current;
      localMicStreamRef.current = stream;
      if (prevStream && prevStream !== stream) {
        stopMediaStreamTracks(prevStream);
      }

      track.onended = () => {
        if (localMicStreamRef.current !== stream) return;
        localMicStreamRef.current = null;
        stopMicMeter();
        setMicEnabled(false);
        const currentRoom = roomRef.current;
        if (currentRoom && currentRoom.status === "active") {
          void updateMeetMedia({
            data: { roomId: currentRoom.roomId, micEnabled: false },
          }).catch(() => undefined);
          setNotice({
            tone: "warn",
            message:
              "Your microphone input stopped or was disconnected. Click Retry mic to reconnect it.",
            recoverableAction: "retry-mic",
          });
        }
      };

      setMicPermission("granted");
      const settingsDeviceId = track.getSettings?.().deviceId;
      if (settingsDeviceId && !selectedMicDeviceIdRef.current) {
        setSelectedMicDeviceId(settingsDeviceId);
      }
      startMicMeter(stream);
      void refreshAudioDevices();
      return track;
    },
    [refreshAudioDevices, startMicMeter, stopMicMeter],
  );

  const publishMicrophoneToPeers = useCallback(
    async (track: MediaStreamTrack) => {
      const join = joinResultRef.current;
      if (!join) return;

      if (join.sfuMode === "livekit" && livekitRoomRef.current) {
        const { Track } = await import("livekit-client");
        const existing = livekitRoomRef.current.localParticipant.getTrackPublication(
          Track.Source.Microphone,
        );
        if (existing?.track) {
          const lkTrack = existing.track as unknown as {
            replaceTrack?: (t: MediaStreamTrack) => Promise<void>;
          };
          if (lkTrack.replaceTrack && existing.track.mediaStreamTrack !== track) {
            await lkTrack.replaceTrack(track).catch(() => undefined);
          }
          await existing.unmute().catch(() => undefined);
        } else {
          await livekitRoomRef.current.localParticipant.publishTrack(track, {
            source: Track.Source.Microphone,
          });
        }
        return;
      }

      for (const entry of peersRef.current.values()) {
        const added = await attachLocalTracksToPeer(entry);
        if (added) {
          scheduleRenegotiate(entry.peerId);
        }
      }
    },
    [attachLocalTracksToPeer, scheduleRenegotiate],
  );

  const requestInitialMicrophoneOnJoin = useCallback(
    async (roomId: string) => {
      try {
        const track = await acquireMicrophoneTrack();
        track.enabled = true;
        micEnabledRef.current = true;
        setMicEnabled(true);
        await publishMicrophoneToPeers(track);
        const updated = await updateMeetMedia({
          data: { roomId, micEnabled: true },
        }).catch(() => null);
        if (updated) {
          roomRef.current = updated;
          setRoom(updated);
        }
        broadcastMediaChange();
      } catch (err) {
        const policyBlocked = isMicrophonePolicyBlocked() || isMicrophonePolicyError(err);
        const classified = classifyMicError(err, policyBlocked);
        if (classified.policyBlocked) {
          setMicPolicyBlocked(true);
        }
        setMicPermission(classified.permission);
        micEnabledRef.current = false;
        setMicEnabled(false);
        stopMicMeter();
        setNotice({
          tone: classified.permission === "denied" ? "warn" : "error",
          message: classified.message,
          recoverableAction: classified.policyBlocked ? "open-new-tab-mic" : "retry-mic",
        });
      }
    },
    [acquireMicrophoneTrack, broadcastMediaChange, publishMicrophoneToPeers, stopMicMeter],
  );

  const stopLocalScreenCaptureOnly = useCallback(
    async (infoMessage?: string) => {
      const currentScreen = localScreenStreamRef.current;
      localScreenStreamRef.current = null;
      isSharingRef.current = false;
      setLocalScreenStream(null);
      setIsSharing(false);

      if (livekitRoomRef.current) {
        const lp = livekitRoomRef.current.localParticipant;
        for (const pub of lp.trackPublications.values()) {
          if (pub.source === "screen_share" || pub.source === "screen_share_audio") {
            if (pub.track) await lp.unpublishTrack(pub.track).catch(() => undefined);
          }
        }
      }

      // Stop ONLY the screen share stream tracks — keep localMicStreamRef active & untouched!
      stopMediaStreamTracks(currentScreen);

      for (const entry of peersRef.current.values()) {
        const changed = await attachLocalTracksToPeer(entry);
        if (changed) {
          scheduleRenegotiate(entry.peerId);
        }
      }

      if (infoMessage) {
        setNotice({ tone: "info", message: infoMessage });
      }
    },
    [attachLocalTracksToPeer, scheduleRenegotiate],
  );

  const applyRoomSyncResult = useCallback(
    async (snapshot: MeetRoomSnapshot, signals: MeetPeerSignal[] = [], syncShareGen?: number) => {
      const shareStateIsStale =
        isStartingShareRef.current ||
        (syncShareGen !== undefined && syncShareGen !== shareGenerationRef.current);
      const prevRoom = roomRef.current;
      const effectiveSnapshot =
        shareStateIsStale && prevRoom && prevRoom.roomId === snapshot.roomId
          ? {
              ...snapshot,
              isSharing: prevRoom.isSharing,
              sharingUserId: prevRoom.sharingUserId,
              sharingUserName: prevRoom.sharingUserName,
            }
          : snapshot;

      roomRef.current = effectiveSnapshot;
      setRoom(effectiveSnapshot);

      if (effectiveSnapshot.status === "ended") {
        setConnectionState("disconnected");
        await cleanupMediaAndConnections();
        setNotice({
          tone: "warn",
          message: "The host has ended this meeting.",
        });
        return;
      }

      const selfId = currentUserIdRef.current;
      if (
        !shareStateIsStale &&
        isSharingRef.current &&
        effectiveSnapshot.isSharing &&
        effectiveSnapshot.sharingUserId &&
        selfId &&
        effectiveSnapshot.sharingUserId !== selfId
      ) {
        await stopLocalScreenCaptureOnly(
          `${effectiveSnapshot.sharingUserName ?? "Another participant"} started sharing their screen.`,
        );
      }

      if (joinResultRef.current?.sfuMode !== "livekit") {
        await syncMeshPeers(effectiveSnapshot);
        for (const sig of signals) {
          await handleIncomingSignal(sig);
        }
        rebuildRemoteMediaState();
      }

      if (roleRef.current === "participant" && !effectiveSnapshot.hostConnected) {
        setNotice((prev) =>
          prev?.recoverableAction
            ? prev
            : {
                tone: "warn",
                message: "Host appears disconnected. Waiting for the host to reconnect...",
              },
        );
      }
    },
    [
      cleanupMediaAndConnections,
      handleIncomingSignal,
      rebuildRemoteMediaState,
      stopLocalScreenCaptureOnly,
      syncMeshPeers,
    ],
  );

  const applyRoomSyncResultRef = useRef(applyRoomSyncResult);
  applyRoomSyncResultRef.current = applyRoomSyncResult;

  const setupRealtimeChannel = useCallback(
    (roomId: string) => {
      if (realtimeChannelRef.current) {
        void supabase.removeChannel(realtimeChannelRef.current).catch(() => undefined);
        realtimeChannelRef.current = null;
      }
      const ch = supabase
        .channel(`meet-room:${roomId}`)
        .on("broadcast", { event: "signal" }, (msg: { payload?: unknown }) => {
          const signal = msg?.payload as MeetPeerSignal | undefined;
          if (signal && signal.id && signal.fromUserId && signal.toUserId && signal.payload) {
            void handleIncomingSignal(signal);
          }
        })
        .on("broadcast", { event: "media" }, () => {
          const current = roomRef.current;
          if (!current) return;
          const syncShareGen = shareGenerationRef.current;
          void syncMeetRoom({ data: { roomId: current.roomId } })
            .then((res) => {
              if (roomRef.current?.roomId !== current.roomId) return;
              return applyRoomSyncResultRef.current(res.room, res.signals ?? [], syncShareGen);
            })
            .catch(() => undefined);
        })
        .subscribe();
      realtimeChannelRef.current = ch;
    },
    [handleIncomingSignal],
  );

  const applyJoinedSession = useCallback(
    async (joined: MeetJoinResult) => {
      joinResultRef.current = joined;
      roomRef.current = joined.room;
      roleRef.current = joined.role;
      setRoom(joined.room);
      setRole(joined.role);
      setSfuMode(joined.sfuMode);
      setNotice(null);

      await resolveSelfUserId(joined);

      if (joined.sfuMode === "livekit") {
        await connectLiveKitRoom(joined);
        await requestInitialMicrophoneOnJoin(joined.room.roomId);
      } else {
        setupRealtimeChannel(joined.room.roomId);
        // Acquire mic BEFORE initial WebRTC peer offers so audio is included in the first SDP negotiation
        await requestInitialMicrophoneOnJoin(joined.room.roomId);
        await syncMeshPeers(joined.room);
        setConnectionState("connected");
        if (typeof syncMeetRoom === "function") {
          const syncShareGen = shareGenerationRef.current;
          void syncMeetRoom({ data: { roomId: joined.room.roomId } })
            .then((res) => {
              if (roomRef.current?.roomId !== joined.room.roomId) return;
              return applyRoomSyncResultRef.current(res.room, res.signals ?? [], syncShareGen);
            })
            .catch(() => undefined);
        }
      }
    },
    [
      connectLiveKitRoom,
      requestInitialMicrophoneOnJoin,
      resolveSelfUserId,
      setupRealtimeChannel,
      syncMeshPeers,
    ],
  );

  const createMeeting = useCallback(
    async (roomName: string, invitees: MeetInviteeInput[] = []) => {
      setBusy(true);
      setNotice(null);
      try {
        await cleanupMediaAndConnections();
        const joined = await createMeetRoom({ data: { roomName, invitees } });
        await applyJoinedSession(joined);
        return joined.room;
      } catch (err) {
        setNotice({
          tone: "error",
          message: formatMeetErrorMessage(err, "Could not create meeting room."),
        });
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [applyJoinedSession, cleanupMediaAndConnections],
  );

  const joinMeeting = useCallback(
    async (roomIdOrUrl: string) => {
      setBusy(true);
      setNotice(null);
      try {
        await cleanupMediaAndConnections();
        const joined = await joinMeetRoom({ data: { roomId: roomIdOrUrl } });
        await applyJoinedSession(joined);
        return joined.room;
      } catch (err) {
        setRoom(null);
        setRole(null);
        setConnectionState("idle");
        setNotice({
          tone: "error",
          message: formatMeetErrorMessage(err, "Could not join meeting room."),
        });
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [applyJoinedSession, cleanupMediaAndConnections],
  );

  const inviteMorePeople = useCallback(async (invitees: MeetInviteeInput[]) => {
    const activeRoom = roomRef.current;
    if (!activeRoom || roleRef.current !== "host" || invitees.length === 0) return;
    try {
      const updated = await inviteToMeetRoom({
        data: { roomId: activeRoom.roomId, invitees },
      });
      setRoom(updated);
    } catch (err) {
      setNotice({
        tone: "error",
        message: formatMeetErrorMessage(err, "Could not send meeting invitations."),
      });
    }
  }, []);

  const stopSharing = useCallback(
    async (browserStoppedMessage?: string) => {
      const activeRoom = roomRef.current;
      if (!activeRoom) return;

      shareGenerationRef.current += 1;
      await stopLocalScreenCaptureOnly(browserStoppedMessage);

      const updated = await updateMeetMedia({
        data: { roomId: activeRoom.roomId, isSharing: false },
      }).catch(() => null);
      if (updated) {
        roomRef.current = updated;
        setRoom(updated);
      }
      broadcastMediaChange();
    },
    [broadcastMediaChange, stopLocalScreenCaptureOnly],
  );

  const startSharing = useCallback(async () => {
    const activeRoom = roomRef.current;
    const join = joinResultRef.current;
    if (!activeRoom || !join || isStartingShareRef.current) return;

    if (typeof window !== "undefined" && window.isSecureContext === false) {
      setNotice({
        tone: "error",
        message: "Screen sharing requires a secure HTTPS connection.",
        recoverableAction: "retry-share",
      });
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getDisplayMedia) {
      setNotice({
        tone: "error",
        message: "Screen sharing is not supported in this browser.",
      });
      return;
    }

    shareGenerationRef.current += 1;
    isStartingShareRef.current = true;
    setShareBusy(true);
    setNotice(null);
    let captured: MediaStream | null = null;
    try {
      try {
        captured = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 60 } },
          audio: true,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        const policyBlocked = isDisplayCapturePolicyBlocked() || isDisplayCapturePolicyError(err);
        const userOrPolicyDenied =
          policyBlocked || (isPermissionDeniedError(err) && !/audio|system/i.test(msg));
        if (userOrPolicyDenied) throw err;
        captured = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      }

      const videoTrack = captured.getVideoTracks()[0];
      if (!videoTrack) {
        stopMediaStreamTracks(captured);
        throw new Error("No screen video track was selected.");
      }

      stopMediaStreamTracks(localScreenStreamRef.current);
      localScreenStreamRef.current = captured;
      isSharingRef.current = true;
      setLocalScreenStream(new MediaStream([videoTrack]));
      setIsSharing(true);

      videoTrack.onended = () => {
        if (localScreenStreamRef.current === captured) {
          void stopSharing("Screen sharing was stopped from your browser.");
        }
      };

      if (join.sfuMode === "livekit" && livekitRoomRef.current) {
        const lkRoom = livekitRoomRef.current;
        const { Track } = await import("livekit-client");
        for (const pub of lkRoom.localParticipant.trackPublications.values()) {
          if (
            pub.source === Track.Source.ScreenShare ||
            pub.source === Track.Source.ScreenShareAudio
          ) {
            if (pub.track) {
              await lkRoom.localParticipant.unpublishTrack(pub.track).catch(() => undefined);
            }
          }
        }
        await lkRoom.localParticipant.publishTrack(videoTrack, {
          source: Track.Source.ScreenShare,
        });
        const systemAudio = captured.getAudioTracks()[0];
        if (systemAudio) {
          await lkRoom.localParticipant.publishTrack(systemAudio, {
            source: Track.Source.ScreenShareAudio,
          });
        }
      } else {
        for (const entry of peersRef.current.values()) {
          const changed = await attachLocalTracksToPeer(entry);
          if (changed) {
            scheduleRenegotiate(entry.peerId);
          }
        }
      }

      const updated = await updateMeetMedia({
        data: { roomId: activeRoom.roomId, isSharing: true },
      });
      roomRef.current = updated;
      setRoom(updated);
      broadcastMediaChange();
    } catch (err) {
      if (captured && localScreenStreamRef.current === captured) {
        localScreenStreamRef.current = null;
        isSharingRef.current = false;
        setLocalScreenStream(null);
        setIsSharing(false);
        for (const entry of peersRef.current.values()) {
          const changed = await attachLocalTracksToPeer(entry);
          if (changed) scheduleRenegotiate(entry.peerId);
        }
      }
      stopMediaStreamTracks(captured);
      const policyBlocked =
        isDisplayCapturePolicyBlocked() ||
        isDisplayCapturePolicyError(err) ||
        (isEmbeddedFrame() && isPermissionDeniedError(err));
      if (policyBlocked) {
        setScreenSharePolicyBlocked(true);
      }
      setNotice({
        tone: "error",
        message: classifyScreenError(err, policyBlocked),
        recoverableAction: policyBlocked ? "open-new-tab" : "retry-share",
      });
    } finally {
      isStartingShareRef.current = false;
      setShareBusy(false);
    }
  }, [attachLocalTracksToPeer, broadcastMediaChange, scheduleRenegotiate, stopSharing]);

  const toggleMicrophone = useCallback(async () => {
    const activeRoom = roomRef.current;
    const join = joinResultRef.current;
    if (!activeRoom || !join || isTogglingMicRef.current) return;

    isTogglingMicRef.current = true;
    setMicBusy(true);
    setNotice(null);

    try {
      if (micEnabledRef.current) {
        for (const track of localMicStreamRef.current?.getAudioTracks() ?? []) {
          track.enabled = false;
        }
        if (livekitRoomRef.current) {
          const { Track } = await import("livekit-client");
          const pub = livekitRoomRef.current.localParticipant.getTrackPublication(
            Track.Source.Microphone,
          );
          if (pub?.track) await pub.mute().catch(() => undefined);
        }
        micEnabledRef.current = false;
        setMicEnabled(false);
        setMicLevel(0);
        const updated = await updateMeetMedia({
          data: { roomId: activeRoom.roomId, micEnabled: false },
        }).catch(() => null);
        if (updated) {
          roomRef.current = updated;
          setRoom(updated);
        }
        broadcastMediaChange();
        return;
      }

      let micTrack =
        localMicStreamRef.current?.getAudioTracks().find((t) => t.readyState === "live") ?? null;
      if (!micTrack) {
        micTrack = await acquireMicrophoneTrack();
      }
      micTrack.enabled = true;
      micEnabledRef.current = true;
      await publishMicrophoneToPeers(micTrack);
      startMicMeter(localMicStreamRef.current);

      setMicEnabled(true);
      const updated = await updateMeetMedia({
        data: { roomId: activeRoom.roomId, micEnabled: true },
      }).catch(() => null);
      if (updated) {
        roomRef.current = updated;
        setRoom(updated);
      }
      broadcastMediaChange();
    } catch (err) {
      const policyBlocked = isMicrophonePolicyBlocked() || isMicrophonePolicyError(err);
      const classified = classifyMicError(err, policyBlocked);
      if (classified.policyBlocked) {
        setMicPolicyBlocked(true);
      }
      setMicPermission(classified.permission);
      micEnabledRef.current = false;
      setMicEnabled(false);
      stopMicMeter();
      setNotice({
        tone: "error",
        message: classified.message,
        recoverableAction: classified.policyBlocked ? "open-new-tab-mic" : "retry-mic",
      });
    } finally {
      isTogglingMicRef.current = false;
      setMicBusy(false);
    }
  }, [
    acquireMicrophoneTrack,
    broadcastMediaChange,
    publishMicrophoneToPeers,
    startMicMeter,
    stopMicMeter,
  ]);

  const selectMicDevice = useCallback(
    async (deviceId: string) => {
      setSelectedMicDeviceId(deviceId);
      selectedMicDeviceIdRef.current = deviceId;
      const activeRoom = roomRef.current;
      if (!activeRoom || activeRoom.status !== "active") return;
      if (!localMicStreamRef.current && !micEnabledRef.current) return;

      setMicBusy(true);
      setNotice(null);
      try {
        const nextTrack = await acquireMicrophoneTrack(deviceId);
        nextTrack.enabled = micEnabledRef.current;
        await publishMicrophoneToPeers(nextTrack);
      } catch (err) {
        const policyBlocked = isMicrophonePolicyBlocked() || isMicrophonePolicyError(err);
        const classified = classifyMicError(err, policyBlocked);
        if (classified.policyBlocked) {
          setMicPolicyBlocked(true);
        }
        setNotice({
          tone: "error",
          message: classified.message,
          recoverableAction: classified.policyBlocked ? "open-new-tab-mic" : "retry-mic",
        });
      } finally {
        setMicBusy(false);
      }
    },
    [acquireMicrophoneTrack, publishMicrophoneToPeers],
  );

  const reconnect = useCallback(async () => {
    const activeRoom = roomRef.current;
    if (!activeRoom) return;
    setBusy(true);
    setNotice(null);
    try {
      const refreshed = await joinMeetRoom({ data: { roomId: activeRoom.roomId } });
      joinResultRef.current = refreshed;
      roomRef.current = refreshed.room;
      setRoom(refreshed.room);

      if (micEnabledRef.current) {
        const liveMic =
          localMicStreamRef.current?.getAudioTracks().find((t) => t.readyState === "live") ?? null;
        if (!liveMic) {
          const reacquired = await acquireMicrophoneTrack().catch(() => null);
          if (reacquired) {
            reacquired.enabled = true;
          }
        }
      }

      if (refreshed.sfuMode === "livekit") {
        if (livekitRoomRef.current) {
          await livekitRoomRef.current.disconnect().catch(() => undefined);
          livekitRoomRef.current = null;
        }
        await connectLiveKitRoom(refreshed);
        const lkRoom = livekitRoomRef.current;
        if (lkRoom) {
          const { Track } = await import("livekit-client");
          const screenTrack =
            localScreenStreamRef.current?.getVideoTracks().find((t) => t.readyState === "live") ??
            null;
          const micTrack =
            localMicStreamRef.current?.getAudioTracks().find((t) => t.readyState === "live") ??
            null;
          if (screenTrack) {
            await (lkRoom as LiveKitRoom).localParticipant.publishTrack(screenTrack, {
              source: Track.Source.ScreenShare,
            });
          }
          if (micTrack) {
            await (lkRoom as LiveKitRoom).localParticipant.publishTrack(micTrack, {
              source: Track.Source.Microphone,
            });
            if (!micEnabledRef.current) {
              const pub = (lkRoom as LiveKitRoom).localParticipant.getTrackPublication(
                Track.Source.Microphone,
              );
              await pub?.mute().catch(() => undefined);
            }
          }
        }
      } else {
        processedSignalIdsRef.current.clear();
        for (const peerId of Array.from(peersRef.current.keys())) {
          closeMeshPeer(peerId);
        }
        setupRealtimeChannel(refreshed.room.roomId);
        await syncMeshPeers(refreshed.room);
        setConnectionState("connected");
        if (typeof syncMeetRoom === "function") {
          const syncShareGen = shareGenerationRef.current;
          void syncMeetRoom({ data: { roomId: refreshed.room.roomId } })
            .then((res) => {
              if (roomRef.current?.roomId !== refreshed.room.roomId) return;
              return applyRoomSyncResultRef.current(res.room, res.signals ?? [], syncShareGen);
            })
            .catch(() => undefined);
        }
      }
    } catch (err) {
      setConnectionState("failed");
      setNotice({
        tone: "error",
        message: formatMeetErrorMessage(err, "Reconnection failed. Try again in a moment."),
        recoverableAction: "reconnect",
      });
    } finally {
      setBusy(false);
    }
  }, [
    acquireMicrophoneTrack,
    closeMeshPeer,
    connectLiveKitRoom,
    setupRealtimeChannel,
    syncMeshPeers,
  ]);

  const leaveMeeting = useCallback(async () => {
    const activeRoom = roomRef.current;
    await cleanupMediaAndConnections();
    joinResultRef.current = null;
    setRoom(null);
    setRole(null);
    setConnectionState("idle");
    setNotice(null);
    if (activeRoom) {
      await leaveMeetRoom({ data: { roomId: activeRoom.roomId } }).catch(() => undefined);
    }
  }, [cleanupMediaAndConnections]);

  const endMeeting = useCallback(async () => {
    const activeRoom = roomRef.current;
    if (!activeRoom || roleRef.current !== "host") return;
    setBusy(true);
    try {
      await cleanupMediaAndConnections();
      await endMeetRoom({ data: { roomId: activeRoom.roomId } }).catch(() => undefined);
      joinResultRef.current = null;
      setRoom(null);
      setRole(null);
      setConnectionState("idle");
      setNotice({
        tone: "info",
        message: "Meeting ended for all participants.",
      });
    } finally {
      setBusy(false);
    }
  }, [cleanupMediaAndConnections]);

  const activeRoomId = room?.roomId;
  const activeRoomStatus = room?.status;

  // Poll server for live room snapshot, invite statuses, participant presence, and WebRTC signaling queue.
  useEffect(() => {
    if (!activeRoomId || activeRoomStatus === "ended") return;
    let cancelled = false;
    const roomId = activeRoomId;

    const runSync = async () => {
      const syncShareGen = shareGenerationRef.current;
      try {
        let snapshot: MeetRoomSnapshot;
        let signals: MeetPeerSignal[] = [];
        if (typeof syncMeetRoom === "function") {
          const synced = await syncMeetRoom({ data: { roomId } });
          snapshot = synced.room;
          signals = synced.signals ?? [];
        } else {
          snapshot = await pollMeetRoom({ data: { roomId } });
        }
        if (cancelled) return;
        await applyRoomSyncResultRef.current(snapshot, signals, syncShareGen);
      } catch {
        if (cancelled) return;
        setNotice(
          (prev) =>
            prev ?? {
              tone: "warn",
              message: "Unable to reach meeting server. Check your network connection.",
              recoverableAction: "reconnect",
            },
        );
      }
    };

    const timer = window.setInterval(() => {
      void runSync();
    }, MEET_SIGNAL_POLL_INTERVAL_MS);

    const onVisibilityOrFocus = () => {
      if (typeof document === "undefined" || !document.hidden) {
        void runSync();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityOrFocus);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onVisibilityOrFocus);
    }

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onVisibilityOrFocus);
      }
    };
  }, [activeRoomId, activeRoomStatus]);

  // Browser online/offline status handling
  useEffect(() => {
    if (!activeRoomId || activeRoomStatus !== "active") return;
    const onOffline = () => {
      setConnectionState("disconnected");
      setNotice({
        tone: "error",
        message: "You are offline. Waiting for network connection to return...",
        recoverableAction: "reconnect",
      });
    };
    const onOnline = () => {
      setNotice({
        tone: "info",
        message: "Network restored. Click Reconnect if stream does not resume automatically.",
        recoverableAction: "reconnect",
      });
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [activeRoomId, activeRoomStatus]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      const activeRoom = roomRef.current;
      const activeRole = roleRef.current;
      void cleanupMediaAndConnections();
      if (activeRoom && activeRole === "participant") {
        void leaveMeetRoom({ data: { roomId: activeRoom.roomId } }).catch(() => undefined);
      }
    };
  }, [cleanupMediaAndConnections]);

  const unlockRemoteAudio = useCallback(async () => {
    if (livekitRoomRef.current) {
      const lk = livekitRoomRef.current as unknown as { startAudio?: () => Promise<void> };
      await lk.startAudio?.().catch(() => undefined);
    }
    if (typeof document === "undefined") return;
    const els = Array.from(
      document.querySelectorAll<HTMLAudioElement>("audio[data-remote-audio-user]"),
    );
    await Promise.all(
      els.map(async (el) => {
        el.muted = false;
        el.volume = 1;
        await el.play();
      }),
    );
  }, []);

  const screenStream = isSharing ? localScreenStream : remoteScreenStream;

  return {
    room,
    role,
    sfuMode,
    connectionState,
    busy,
    micBusy,
    shareBusy,
    screenSharePolicyBlocked,
    micPolicyBlocked,
    notice,
    setNotice,
    screenStream,
    remoteAudioStreams,
    micEnabled,
    micPermission,
    micLevel,
    audioDevices,
    selectedMicDeviceId,
    isSharing,
    createMeeting,
    joinMeeting,
    inviteMorePeople,
    startSharing,
    stopSharing,
    toggleMicrophone,
    selectMicDevice,
    unlockRemoteAudio,
    reconnect,
    leaveMeeting,
    endMeeting,
  };
}
