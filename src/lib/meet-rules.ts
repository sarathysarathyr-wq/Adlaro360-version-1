export const MAX_MEET_PARTICIPANTS = 20;
export const MEET_HEARTBEAT_INTERVAL_MS = 5_000;
export const MEET_SIGNAL_POLL_INTERVAL_MS = 1_200;
export const MEET_INVITE_POLL_INTERVAL_MS = 2_500;
export const MEET_PARTICIPANT_STALE_MS = 120_000;
export const MEET_HOST_STALE_MS = 120_000;

export type MeetSfuMode = "livekit" | "webrtc-mesh" | "webrtc-sfu";

export type MeetRole = "host" | "participant";

export type MeetRoomStatus = "active" | "ended";

export type MeetInviteStatus = "ringing" | "accepted" | "declined";

export type MeetConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "failed";

export interface MeetInviteeInput {
  userId: string;
  username: string;
  displayName: string;
}

export interface MeetInviteRecord {
  userId: string;
  username: string;
  displayName: string;
  status: MeetInviteStatus;
  invitedAt: string;
  respondedAt: string | null;
}

export interface MeetIncomingCall {
  roomId: string;
  roomName: string;
  hostUserId: string;
  hostName: string;
  invitedAt: string;
  status: MeetInviteStatus;
}

export interface MeetParticipantSummary {
  userId: string;
  displayName: string;
  joinedAt: string;
  micEnabled: boolean;
  isSharing: boolean;
}

export interface MeetRoomSnapshot {
  roomId: string;
  roomName: string;
  hostUserId: string;
  hostName: string;
  status: MeetRoomStatus;
  endedReason: "host-ended" | "host-disconnected" | null;
  createdAt: string;
  isSharing: boolean;
  sharingUserId: string | null;
  sharingUserName: string | null;
  micEnabled: boolean;
  hostConnected: boolean;
  participantCount: number;
  maxParticipants: number;
  participants: MeetParticipantSummary[];
  invites: MeetInviteRecord[];
  sfuMode: MeetSfuMode;
}

export interface MeetIceServerConfig {
  urls: string | string[];
  username?: string | undefined;
  credential?: string | undefined;
}

export interface MeetJoinResult {
  room: MeetRoomSnapshot;
  role: MeetRole;
  sfuMode: MeetSfuMode;
  livekit?: {
    url: string;
    token: string;
    roomName: string;
  } | undefined;
  iceServers: MeetIceServerConfig[];
}

export type MeetPeerSignalPayload =
  | { kind: "offer"; sdp: string }
  | { kind: "answer"; sdp: string }
  | {
      kind: "ice";
      candidate: {
        candidate: string;
        sdpMid?: string | null | undefined;
        sdpMLineIndex?: number | null | undefined;
        usernameFragment?: string | null | undefined;
      };
    };

export interface MeetPeerSignal {
  id: string;
  fromUserId: string;
  toUserId: string;
  payload: MeetPeerSignalPayload;
  createdAt: number;
}

export interface MeetSyncResult {
  room: MeetRoomSnapshot;
  signals: MeetPeerSignal[];
}

export const DEFAULT_ICE_SERVERS: MeetIceServerConfig[] = [
  {
    urls: [
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
    ],
  },
];

export function validateMeetRoomName(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return "Meeting name must be at least 2 characters.";
  if (trimmed.length > 80) return "Meeting name must be 80 characters or fewer.";
  return null;
}

/**
 * Accepts a room ID (`meet-a1b2c3d4`), short code, or full Meet Space invite URL
 * (`/meet?room=meet-a1b2c3d4` or `https://host/meet?room=meet-a1b2c3d4`).
 */
export function extractMeetRoomId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/")) {
    try {
      const parsed = new URL(trimmed, "https://matchqa.local");
      const fromParam = parsed.searchParams.get("room")?.trim();
      if (fromParam && /^[a-zA-Z0-9_-]{4,48}$/.test(fromParam)) {
        return fromParam;
      }
      const segments = parsed.pathname.split("/").filter(Boolean);
      const last = segments[segments.length - 1];
      if (last && last !== "meet" && /^[a-zA-Z0-9_-]{4,48}$/.test(last)) {
        return last;
      }
      return null;
    } catch {
      return null;
    }
  }

  if (/^[a-zA-Z0-9_-]{4,48}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function buildMeetInviteUrl(origin: string, roomId: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return `${cleanOrigin}/meet?room=${encodeURIComponent(roomId)}`;
}

export function parseIceServersEnv(rawJson?: string): MeetIceServerConfig[] {
  if (!rawJson || !rawJson.trim()) return DEFAULT_ICE_SERVERS;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_ICE_SERVERS;
    if (parsed.length === 0) return [];
    const valid = parsed.filter((item): item is MeetIceServerConfig => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as { urls?: unknown };
      return (
        typeof candidate.urls === "string" ||
        (Array.isArray(candidate.urls) && candidate.urls.every((u) => typeof u === "string"))
      );
    });
    return valid.length > 0 ? valid : DEFAULT_ICE_SERVERS;
  } catch {
    return DEFAULT_ICE_SERVERS;
  }
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  const msg = (err as { message?: unknown }).message;
  if (name === "NotAllowedError" || name === "PermissionDeniedError") return true;
  if (typeof msg === "string" && /permission denied|not allowed|denied by/i.test(msg)) return true;
  return false;
}

export function isDeviceNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  const msg = (err as { message?: unknown }).message;
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return true;
  if (typeof msg === "string" && /requested device not found|no microphone|no audio input/i.test(msg)) {
    return true;
  }
  return false;
}

export function isDeviceBusyError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "NotReadableError" || name === "TrackStartError" || name === "AbortError";
}

export function formatMeetErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

export function deduplicateInvitees(
  invitees: MeetInviteeInput[],
  hostUserId?: string,
): MeetInviteeInput[] {
  const seen = new Set<string>();
  const out: MeetInviteeInput[] = [];
  for (const person of invitees) {
    const uid = person.userId.trim();
    if (!uid || (hostUserId && uid === hostUserId) || seen.has(uid)) continue;
    seen.add(uid);
    out.push({
      userId: uid,
      username: person.username.trim() || person.displayName.trim() || "user",
      displayName: person.displayName.trim() || person.username.trim() || "Team member",
    });
  }
  return out;
}

// ---------- Google Meet Integration Rules ----------

export const GOOGLE_MEET_POLL_ACTIVE_MS = 1_500;
export const GOOGLE_MEET_POLL_IDLE_MS = 3_000;

export type GoogleMeetCallStatus = "upcoming" | "calling" | "live" | "ended";
export type GoogleMeetTargetMode = "all" | "selected";
export type GoogleMeetParticipantResponse = "ringing" | "accepted" | "rejected";

export interface GoogleMeetRecipientRecord {
  userId: string;
  username: string;
  displayName: string;
  status: GoogleMeetParticipantResponse;
  notifiedAt: string;
  respondedAt: string | null;
}

export interface GoogleMeetSessionSnapshot {
  configured: boolean;
  meetUrl: string | null;
  title: string;
  status: GoogleMeetCallStatus;
  callId: string | null;
  callerUserId: string | null;
  callerName: string | null;
  callerUsername: string | null;
  targetMode: GoogleMeetTargetMode;
  recipients: GoogleMeetRecipientRecord[];
  myCallState: GoogleMeetParticipantResponse | null;
  isTargeted: boolean;
  embedSupported: false;
  updatedAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export type GoogleMeetUrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

const GOOGLE_MEET_CODE_RE = /^[a-zA-Z0-9]{3,4}-[a-zA-Z0-9]{3,5}-[a-zA-Z0-9]{3,4}$/;
const GOOGLE_MEET_PATH_RE = /^\/([a-zA-Z0-9][a-zA-Z0-9._-]{2,80}|lookup\/[a-zA-Z0-9._-]{2,80})\/?$/;

/**
 * Strictly validates and normalizes an official Google Meet room URL (`https://meet.google.com/...`)
 * or a standard Google Meet code (`abc-defg-hij`), blocking non-HTTPS schemes, credentials,
 * external domains, and `/new` (which would send participants to different rooms).
 */
export function validateGoogleMeetUrl(raw: string): GoogleMeetUrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: "Enter a Google Meet link (for example https://meet.google.com/abc-defg-hij).",
    };
  }

  let candidate = trimmed;
  if (GOOGLE_MEET_CODE_RE.test(trimmed)) {
    candidate = `https://meet.google.com/${trimmed.toLowerCase()}`;
  } else if (/^meet\.google\.com\//i.test(trimmed)) {
    candidate = `https://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      error: "Enter a valid Google Meet link (for example https://meet.google.com/abc-defg-hij).",
    };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Google Meet links must use https://." };
  }
  if (parsed.username || parsed.password || parsed.port !== "") {
    return { ok: false, error: "Enter a standard https://meet.google.com/ room link." };
  }
  if (parsed.hostname.toLowerCase() !== "meet.google.com") {
    return { ok: false, error: "Only official https://meet.google.com/ links are allowed." };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (!cleanPath || cleanPath === "/" || cleanPath.toLowerCase() === "/new") {
    return {
      ok: false,
      error:
        "Use a specific Google Meet room URL (not meet.google.com/new) so every participant joins the same session.",
    };
  }
  if (!GOOGLE_MEET_PATH_RE.test(cleanPath)) {
    return {
      ok: false,
      error: "Enter a valid Google Meet room path (for example https://meet.google.com/abc-defg-hij).",
    };
  }

  const normalized = `https://meet.google.com${cleanPath}${parsed.search}`;
  return { ok: true, url: normalized };
}

export function normalizeGoogleMeetTitle(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return "Team Google Meet";
  return trimmed.slice(0, 80);
}

export function googleMeetStatusLabel(status: GoogleMeetCallStatus): string {
  if (status === "calling") return "Calling";
  if (status === "live") return "Live";
  if (status === "ended") return "Ended";
  return "Upcoming";
}

export function shouldShowGoogleMeetIncomingCall(
  session: GoogleMeetSessionSnapshot | null | undefined,
  dismissedCallIds: ReadonlySet<string>,
): boolean {
  if (!session || !session.callId || !session.meetUrl) return false;
  if (session.status !== "calling" && session.status !== "live") return false;
  if (!session.isTargeted || session.myCallState !== "ringing") return false;
  if (dismissedCallIds.has(session.callId)) return false;
  return true;
}

