import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  ExternalLink,
  PhoneIncoming,
  PhoneOff,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AvatarBadge } from "@/components/matchqa/AvatarBadge";
import {
  getGoogleMeetState,
  getIncomingMeetCalls,
  respondToGoogleMeetCall,
  respondToMeetInvite,
} from "@/lib/meet.functions";
import {
  broadcastGoogleMeetChange,
  broadcastMeetSpaceChange,
  openGoogleMeetSessionTab,
  subscribeMeetRealtimeStream,
} from "@/lib/google-meet-realtime";
import {
  installRingtoneGestureUnlock,
  setRingtoneMuted,
  subscribeRingtoneState,
  syncActiveRingtoneKeys,
} from "@/lib/meet-ringtone";
import {
  GOOGLE_MEET_POLL_ACTIVE_MS,
  googleMeetStatusLabel,
  MEET_INVITE_POLL_INTERVAL_MS,
  shouldShowGoogleMeetIncomingCall,
  type GoogleMeetSessionSnapshot,
  type MeetIncomingCall,
} from "@/lib/meet-rules";
import { buildMeetInviteNotification } from "@/lib/push-rules";
import { showLocalOsNotification } from "@/lib/push";
import type { Me } from "@/lib/types";

interface GoogleMeetEndedNotice {
  callId: string;
  title: string;
  callerName: string;
}

export default function MeetCallMonitor({ me }: { me: Me }) {
  const navigate = useNavigate();
  const location = useRouterState({ select: (s) => s.location });
  const [calls, setCalls] = useState<MeetIncomingCall[]>([]);
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);

  const [googleCall, setGoogleCall] = useState<GoogleMeetSessionSnapshot | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [endedNotice, setEndedNotice] = useState<GoogleMeetEndedNotice | null>(null);
  const [ringtoneMuted, setRingtoneMutedState] = useState(false);

  const dismissedKeysRef = useRef<Set<string>>(new Set());
  const osNotifiedKeysRef = useRef<Set<string>>(new Set());
  const dismissedGoogleCallIdsRef = useRef<Set<string>>(new Set());
  const seenGoogleCallIdsRef = useRef<Set<string>>(new Set());
  const endedNoticeCallIdsRef = useRef<Set<string>>(new Set());
  const osNotifiedGoogleCallIdsRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef(false);
  const googleInFlightRef = useRef(false);

  const currentSearchRoom =
    typeof location.search === "object" && location.search !== null
      ? (location.search as { room?: unknown }).room
      : undefined;

  const checkIncomingCalls = useCallback(async () => {
    if (!me.id || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const incoming = await getIncomingMeetCalls();
      // Deduplicate by roomId so a user never sees duplicate notifications for the same meeting.
      const dedupedByRoom = new Map<string, MeetIncomingCall>();
      for (const call of incoming) {
        const key = `${call.roomId}:${call.invitedAt}`;
        if (dismissedKeysRef.current.has(key)) continue;
        if (location.pathname === "/meet" && currentSearchRoom === call.roomId) continue;
        const prev = dedupedByRoom.get(call.roomId);
        if (!prev || Date.parse(call.invitedAt) > Date.parse(prev.invitedAt)) {
          dedupedByRoom.set(call.roomId, call);
        }
      }
      const filtered = Array.from(dedupedByRoom.values());
      setCalls(filtered);

      if (typeof document !== "undefined" && document.hidden) {
        for (const call of filtered) {
          const key = `${call.roomId}:${call.invitedAt}`;
          if (osNotifiedKeysRef.current.has(key)) continue;
          osNotifiedKeysRef.current.add(key);
          const payload = buildMeetInviteNotification({
            roomId: call.roomId,
            roomName: call.roomName,
            hostName: call.hostName,
            invitedAt: call.invitedAt,
          });
          void showLocalOsNotification(payload, () => {
            void navigate({ to: "/meet", search: { room: call.roomId } });
          });
        }
      }
    } catch {
      // Transient polling errors should not interrupt other workspace views.
    } finally {
      inFlightRef.current = false;
    }
  }, [currentSearchRoom, location.pathname, me.id, navigate]);

  const checkGoogleMeetCall = useCallback(async () => {
    if (!me.id || googleInFlightRef.current) return;
    googleInFlightRef.current = true;
    try {
      const gm = await getGoogleMeetState();
      if (!gm) return;

      if (gm.callId && gm.isTargeted && (gm.status === "calling" || gm.status === "live")) {
        seenGoogleCallIdsRef.current.add(gm.callId);
      }

      if (shouldShowGoogleMeetIncomingCall(gm, dismissedGoogleCallIdsRef.current)) {
        setGoogleCall(gm);
        if (
          typeof document !== "undefined" &&
          document.hidden &&
          gm.callId &&
          !osNotifiedGoogleCallIdsRef.current.has(gm.callId)
        ) {
          osNotifiedGoogleCallIdsRef.current.add(gm.callId);
          const payload = buildMeetInviteNotification({
            roomId: gm.callId,
            roomName: `${gm.title} (Google Meet)`,
            hostName: gm.callerName ?? "Admin",
            invitedAt: gm.startedAt ?? gm.updatedAt,
          });
          void showLocalOsNotification(
            {
              ...payload,
              url: "/meet",
            },
            () => {
              void navigate({ to: "/meet" });
            },
          );
        }
      } else {
        setGoogleCall(null);
      }

      if (
        gm.status === "ended" &&
        gm.callId &&
        gm.callerUserId !== me.id &&
        (seenGoogleCallIdsRef.current.has(gm.callId) || gm.isTargeted) &&
        gm.myCallState !== "rejected" &&
        !endedNoticeCallIdsRef.current.has(gm.callId)
      ) {
        endedNoticeCallIdsRef.current.add(gm.callId);
        setEndedNotice({
          callId: gm.callId,
          title: gm.title,
          callerName: gm.callerName ?? "Admin",
        });
      }
    } catch {
      // Ignore transient errors cleanly.
    } finally {
      googleInFlightRef.current = false;
    }
  }, [me.id, navigate]);

  useEffect(() => {
    dismissedKeysRef.current.clear();
    osNotifiedKeysRef.current.clear();
    dismissedGoogleCallIdsRef.current.clear();
    seenGoogleCallIdsRef.current.clear();
    endedNoticeCallIdsRef.current.clear();
    osNotifiedGoogleCallIdsRef.current.clear();
    setCalls([]);
    setGoogleCall(null);
    setEndedNotice(null);
    syncActiveRingtoneKeys([]);
  }, [me.id]);

  // Install passive user-gesture audio unlock and keep ringtone mute toggle synced.
  useEffect(() => {
    const uninstallUnlock = installRingtoneGestureUnlock();
    const unsubRingtone = subscribeRingtoneState((state) => {
      setRingtoneMutedState(state.muted);
    });
    return () => {
      uninstallUnlock();
      unsubRingtone();
      syncActiveRingtoneKeys([]);
    };
  }, []);

  // Keep Teams-style ringtone playing if and only if at least one active call is ringing.
  const activeRingtoneKeys = useMemo(() => {
    const keys: string[] = [];
    if (googleCall?.callId) {
      keys.push(`gm:${googleCall.callId}`);
    }
    for (const call of calls) {
      keys.push(`meet:${call.roomId}:${call.invitedAt}`);
    }
    return keys;
  }, [calls, googleCall?.callId]);

  useEffect(() => {
    syncActiveRingtoneKeys(activeRingtoneKeys);
  }, [activeRingtoneKeys]);

  useEffect(() => {
    void checkIncomingCalls();
    void checkGoogleMeetCall();

    const timer = window.setInterval(() => {
      if (!document.hidden) void checkIncomingCalls();
    }, MEET_INVITE_POLL_INTERVAL_MS);

    const gmTimer = window.setInterval(() => {
      if (!document.hidden) void checkGoogleMeetCall();
    }, GOOGLE_MEET_POLL_ACTIVE_MS);

    const onVisibility = () => {
      if (!document.hidden) {
        void checkIncomingCalls();
        void checkGoogleMeetCall();
      }
    };
    const onFocus = () => {
      void checkIncomingCalls();
      void checkGoogleMeetCall();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);

    const unsubRealtime = subscribeMeetRealtimeStream(me.id, (msg) => {
      // Cross-tab instant dismissal for the same signed-in user without waiting for round-trip.
      if (msg.dismissKey && (!msg.userId || msg.userId === me.id)) {
        if (msg.dismissKey.startsWith("gm:")) {
          const callId = msg.dismissKey.slice(3);
          if (callId) {
            dismissedGoogleCallIdsRef.current.add(callId);
            setGoogleCall((prev) => (prev?.callId === callId ? null : prev));
          }
        } else if (msg.dismissKey.startsWith("meet:")) {
          const key = msg.dismissKey.slice(5);
          if (key) {
            dismissedKeysRef.current.add(key);
            setCalls((prev) => prev.filter((c) => `${c.roomId}:${c.invitedAt}` !== key));
          }
        }
      }

      if (
        msg.kind === "meet-invite" ||
        msg.kind === "meet-invite-responded" ||
        msg.kind === "meet-room-ended" ||
        msg.kind === "meet-space"
      ) {
        void checkIncomingCalls();
        return;
      }

      if (
        msg.kind === "google-meet-calling" ||
        msg.kind === "google-meet-updated" ||
        msg.kind === "google-meet-responded" ||
        msg.kind === "google-meet-ended" ||
        msg.kind === "google-meet"
      ) {
        void checkGoogleMeetCall();
        return;
      }

      void checkIncomingCalls();
      void checkGoogleMeetCall();
    });

    return () => {
      window.clearInterval(timer);
      window.clearInterval(gmTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      unsubRealtime();
    };
  }, [checkGoogleMeetCall, checkIncomingCalls, me.id]);

  const handleAccept = async (call: MeetIncomingCall) => {
    const key = `${call.roomId}:${call.invitedAt}`;
    dismissedKeysRef.current.add(key);
    setBusyRoomId(call.roomId);
    setCalls((prev) => prev.filter((c) => c.roomId !== call.roomId));
    broadcastMeetSpaceChange({
      roomId: call.roomId,
      dismissKey: `meet:${key}`,
      userId: me.id,
    });
    try {
      await respondToMeetInvite({
        data: { roomId: call.roomId, response: "accepted" },
      });
    } catch {
      // Even if respond call races, navigating to /meet?room=... joins directly.
    } finally {
      setBusyRoomId(null);
    }
    void navigate({ to: "/meet", search: { room: call.roomId } });
  };

  const handleDecline = async (call: MeetIncomingCall) => {
    const key = `${call.roomId}:${call.invitedAt}`;
    dismissedKeysRef.current.add(key);
    setBusyRoomId(call.roomId);
    setCalls((prev) => prev.filter((c) => c.roomId !== call.roomId));
    broadcastMeetSpaceChange({
      roomId: call.roomId,
      dismissKey: `meet:${key}`,
      userId: me.id,
    });
    try {
      await respondToMeetInvite({
        data: { roomId: call.roomId, response: "declined" },
      });
    } catch {
      // Dismiss locally even if room already ended
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleAcceptGoogleMeet = async (gm: GoogleMeetSessionSnapshot) => {
    if (!gm.callId) return;
    const callId = gm.callId;
    dismissedGoogleCallIdsRef.current.add(callId);
    setGoogleBusy(true);
    setGoogleCall(null);
    broadcastGoogleMeetChange({
      callId,
      dismissKey: `gm:${callId}`,
      userId: me.id,
    });

    // Open the shared Google Meet link immediately within the click gesture without leaving this session.
    openGoogleMeetSessionTab(gm.meetUrl);

    try {
      await respondToGoogleMeetCall({
        data: { callId, response: "accepted" },
      });
      broadcastGoogleMeetChange({ callId, userId: me.id });
    } catch {
      // Fall back to Meet Space view so user can see current session state / link.
    } finally {
      setGoogleBusy(false);
    }
    void navigate({ to: "/meet" });
  };

  const handleRejectGoogleMeet = async (gm: GoogleMeetSessionSnapshot) => {
    if (!gm.callId) return;
    const callId = gm.callId;
    dismissedGoogleCallIdsRef.current.add(callId);
    endedNoticeCallIdsRef.current.add(callId);
    setGoogleBusy(true);
    setGoogleCall(null);
    broadcastGoogleMeetChange({
      callId,
      dismissKey: `gm:${callId}`,
      userId: me.id,
    });
    try {
      await respondToGoogleMeetCall({
        data: { callId, response: "rejected" },
      });
      broadcastGoogleMeetChange({ callId, userId: me.id });
    } catch {
      // Dismiss locally even if already ended.
    } finally {
      setGoogleBusy(false);
    }
  };

  if (calls.length === 0 && !googleCall && !endedNotice) return null;

  return (
    <div className="meet-call-stack" role="region" aria-label="Incoming meeting invitations">
      {googleCall && (
        <div
          key={`gm-${googleCall.callId}`}
          className="meet-call-card meet-call-card-teams meet-call-card-google"
          role="alertdialog"
          aria-label={`Incoming Google Meet call from ${googleCall.callerName ?? "Admin"}`}
        >
          <div className="meet-call-teams-bar">
            <span className="meet-call-teams-pill">
              <Video size={12} aria-hidden="true" />
              <span>Google Meet · {googleMeetStatusLabel(googleCall.status)}</span>
            </span>
            <button
              type="button"
              className="meet-ringtone-mute-btn"
              onClick={() => setRingtoneMuted(!ringtoneMuted)}
              aria-label={ringtoneMuted ? "Unmute ringtone" : "Mute ringtone"}
              title={ringtoneMuted ? "Unmute ringtone" : "Mute ringtone"}
            >
              {ringtoneMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
          </div>
          <div className="meet-call-header">
            <div className="meet-teams-avatar-ring">
              <AvatarBadge
                userId={googleCall.callerUserId ?? undefined}
                name={googleCall.callerName ?? "Admin"}
              />
            </div>
            <div className="meet-call-meta">
              <div className="meet-call-title">{googleCall.title}</div>
              <div className="meet-call-host">
                <Users size={13} aria-hidden="true" />
                <span>
                  Caller: {googleCall.callerName ?? "Admin"}
                  {googleCall.callerUsername ? ` (@${googleCall.callerUsername})` : ""}
                </span>
              </div>
              <div className="meet-call-subnote">
                <ExternalLink size={12} aria-hidden="true" />
                <span>Ringing all devices · Opens shared Google Meet</span>
              </div>
            </div>
          </div>
          <div className="meet-call-actions">
            <button
              type="button"
              className="btn btn-teams-reject btn-sm"
              disabled={googleBusy}
              onClick={() => void handleRejectGoogleMeet(googleCall)}
            >
              <PhoneOff size={14} />
              <span>Reject</span>
            </button>
            <button
              type="button"
              className="btn btn-teams-accept btn-sm"
              disabled={googleBusy}
              onClick={() => void handleAcceptGoogleMeet(googleCall)}
            >
              <PhoneIncoming size={14} />
              <span>Accept</span>
            </button>
          </div>
        </div>
      )}

      {endedNotice && (
        <div
          key={`gm-ended-${endedNotice.callId}`}
          className="meet-call-card meet-call-card-ended"
          role="status"
          aria-label="Google Meet ended notification"
        >
          <div className="meet-call-header">
            <div className="meet-call-ended-badge" aria-hidden="true">
              <PhoneOff size={17} />
            </div>
            <div className="meet-call-meta">
              <div className="meet-call-kicker is-ended">Google Meet Ended</div>
              <div className="meet-call-title">{endedNotice.title}</div>
              <div className="meet-call-host">
                <span>{endedNotice.callerName} ended the Google Meet session.</span>
              </div>
            </div>
          </div>
          <div className="meet-call-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEndedNotice(null)}
            >
              <X size={14} />
              <span>Dismiss</span>
            </button>
          </div>
        </div>
      )}

      {calls.map((call) => {
        const isBusy = busyRoomId === call.roomId;
        return (
          <div
            key={`${call.roomId}:${call.invitedAt}`}
            className="meet-call-card meet-call-card-teams"
            role="alertdialog"
            aria-label={`Incoming meeting from ${call.hostName}`}
          >
            <div className="meet-call-teams-bar">
              <span className="meet-call-teams-pill">
                <PhoneIncoming size={12} aria-hidden="true" />
                <span>Incoming Meeting</span>
              </span>
              <button
                type="button"
                className="meet-ringtone-mute-btn"
                onClick={() => setRingtoneMuted(!ringtoneMuted)}
                aria-label={ringtoneMuted ? "Unmute ringtone" : "Mute ringtone"}
                title={ringtoneMuted ? "Unmute ringtone" : "Mute ringtone"}
              >
                {ringtoneMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </div>
            <div className="meet-call-header">
              <div className="meet-teams-avatar-ring">
                <AvatarBadge userId={call.hostUserId} name={call.hostName} />
              </div>
              <div className="meet-call-meta">
                <div className="meet-call-title">{call.roomName}</div>
                <div className="meet-call-host">
                  <Users size={13} aria-hidden="true" />
                  <span>Hosted by {call.hostName}</span>
                </div>
                <div className="meet-call-subnote">
                  <span>Meet Space voice &amp; screen room</span>
                </div>
              </div>
            </div>
            <div className="meet-call-actions">
              <button
                type="button"
                className="btn btn-teams-reject btn-sm"
                disabled={isBusy}
                onClick={() => void handleDecline(call)}
              >
                <PhoneOff size={14} />
                <span>Decline</span>
              </button>
              <button
                type="button"
                className="btn btn-teams-accept btn-sm"
                disabled={isBusy}
                onClick={() => void handleAccept(call)}
              >
                <PhoneIncoming size={14} />
                <span>Accept</span>
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
