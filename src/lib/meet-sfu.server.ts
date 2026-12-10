import crypto from "node:crypto";
import type {
  MediaStreamTrack as WeriftMediaStreamTrack,
  RTCPeerConnection as WeriftRTCPeerConnection,
  RTCRtpTransceiver,
} from "werift";
import {
  deduplicateInvitees,
  MAX_MEET_PARTICIPANTS,
  MEET_HOST_STALE_MS,
  MEET_PARTICIPANT_STALE_MS,
  parseIceServersEnv,
  validateMeetRoomName,
  type MeetIceServerConfig,
  type MeetIncomingCall,
  type MeetInviteeInput,
  type MeetInviteRecord,
  type MeetJoinResult,
  type MeetParticipantSummary,
  type MeetPeerSignal,
  type MeetPeerSignalPayload,
  type MeetRole,
  type MeetRoomSnapshot,
  type MeetRoomStatus,
  type MeetSfuMode,
  type MeetSyncResult,
} from "@/lib/meet-rules";

interface ParticipantSlot {
  userId: string;
  displayName: string;
  joinedAt: number;
  lastSeenAt: number;
  micEnabled: boolean;
  isSharing: boolean;
  subscriberPc: WeriftRTCPeerConnection | null;
  videoTrack: WeriftMediaStreamTrack | null;
  audioTrack: WeriftMediaStreamTrack | null;
}

interface InternalMeetRoom {
  roomId: string;
  roomName: string;
  hostUserId: string;
  hostName: string;
  status: MeetRoomStatus;
  endedReason: "host-ended" | "host-disconnected" | null;
  createdAt: number;
  endedAt: number | null;
  hostLastSeenAt: number;
  isSharing: boolean;
  sharingUserId: string | null;
  sharingUserName: string | null;
  micEnabled: boolean;
  hostPc: WeriftRTCPeerConnection | null;
  hostVideoReceiverSsrc: number | null;
  hostVideoTransceiver: RTCRtpTransceiver | null;
  participants: Map<string, ParticipantSlot>;
  invites: Map<string, MeetInviteRecord>;
  signalQueues: Map<string, MeetPeerSignal[]>;
}

const ENDED_RETENTION_MS = 10 * 60 * 1000;
const MAX_QUEUED_SIGNALS_PER_PEER = 250;

type GlobalWithMeetRooms = typeof globalThis & {
  __matchqaMeetRooms?: Map<string, InternalMeetRoom>;
};

function getRoomRegistry(): Map<string, InternalMeetRoom> {
  const g = globalThis as GlobalWithMeetRooms;
  if (!g.__matchqaMeetRooms) {
    g.__matchqaMeetRooms = new Map();
  }
  return g.__matchqaMeetRooms;
}

function getLiveKitConfig(): { url: string; apiKey: string; apiSecret: string } | null {
  if (typeof process === "undefined") return null;
  const url = process.env["LIVEKIT_URL"]?.trim();
  const apiKey = process.env["LIVEKIT_API_KEY"]?.trim();
  const apiSecret = process.env["LIVEKIT_API_SECRET"]?.trim();
  if (!url || !apiKey || !apiSecret) return null;
  return { url, apiKey, apiSecret };
}

export function getConfiguredIceServers(): MeetIceServerConfig[] {
  const raw = typeof process !== "undefined" ? process.env["MEET_ICE_SERVERS_JSON"] : undefined;
  return parseIceServersEnv(raw);
}

export function getActiveSfuMode(): MeetSfuMode {
  return getLiveKitConfig() ? "livekit" : "webrtc-mesh";
}

function closePeerQuietly(pc: WeriftRTCPeerConnection | null) {
  if (!pc) return;
  try {
    void pc.close().catch(() => undefined);
  } catch {
    // ignore close error
  }
}

function pruneRoomsAndStaleParticipants(now = Date.now()) {
  const registry = getRoomRegistry();
  for (const [id, room] of registry.entries()) {
    if (room.status === "ended" && room.endedAt && now - room.endedAt > ENDED_RETENTION_MS) {
      registry.delete(id);
      continue;
    }
    if (room.status === "active") {
      for (const [uid, slot] of room.participants.entries()) {
        if (now - slot.lastSeenAt > MEET_PARTICIPANT_STALE_MS) {
          closePeerQuietly(slot.subscriberPc);
          room.participants.delete(uid);
          room.signalQueues.delete(uid);
          if (room.sharingUserId === uid) {
            room.sharingUserId = null;
            room.sharingUserName = null;
            room.isSharing = false;
          }
        }
      }
    }
  }
}

function toRoomSnapshot(room: InternalMeetRoom, now = Date.now()): MeetRoomSnapshot {
  const participants: MeetParticipantSummary[] = Array.from(room.participants.values()).map((p) => ({
    userId: p.userId,
    displayName: p.displayName,
    joinedAt: new Date(p.joinedAt).toISOString(),
    micEnabled: room.status === "active" && p.micEnabled,
    isSharing: room.status === "active" && p.isSharing,
  }));
  const invites: MeetInviteRecord[] = Array.from(room.invites.values());
  const hostConnected =
    room.status === "active" && now - room.hostLastSeenAt <= MEET_HOST_STALE_MS;

  return {
    roomId: room.roomId,
    roomName: room.roomName,
    hostUserId: room.hostUserId,
    hostName: room.hostName,
    status: room.status,
    endedReason: room.endedReason,
    createdAt: new Date(room.createdAt).toISOString(),
    isSharing: room.status === "active" && room.isSharing,
    sharingUserId: room.status === "active" ? room.sharingUserId : null,
    sharingUserName: room.status === "active" ? room.sharingUserName : null,
    micEnabled: room.status === "active" && room.micEnabled,
    hostConnected,
    participantCount: participants.length,
    maxParticipants: MAX_MEET_PARTICIPANTS,
    participants,
    invites,
    sfuMode: getActiveSfuMode(),
  };
}

function isRoomMember(room: InternalMeetRoom, userId: string): boolean {
  return room.hostUserId === userId || room.participants.has(userId);
}

async function mintLiveKitToken(params: {
  roomId: string;
  userId: string;
  displayName: string;
  role: MeetRole;
}): Promise<{ url: string; token: string; roomName: string } | undefined> {
  const cfg = getLiveKitConfig();
  if (!cfg) return undefined;

  const { AccessToken, TrackSource } = await import("livekit-server-sdk");
  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
    identity: params.userId,
    name: params.displayName,
    ttl: "2h",
  });

  // Explicitly omit CAMERA so only microphone audio + screen share are ever publishable.
  at.addGrant({
    roomJoin: true,
    room: params.roomId,
    roomAdmin: params.role === "host",
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
    canPublishSources: [
      TrackSource.SCREEN_SHARE,
      TrackSource.SCREEN_SHARE_AUDIO,
      TrackSource.MICROPHONE,
    ],
  });

  return {
    url: cfg.url,
    token: await at.toJwt(),
    roomName: params.roomId,
  };
}

async function createWeriftPeer(iceServers: MeetIceServerConfig[]) {
  const { RTCPeerConnection, RTCRtpCodecParameters } = await import("werift");
  return new RTCPeerConnection({
    iceServers: iceServers.map((entry) => ({
      urls: Array.isArray(entry.urls) ? (entry.urls[0] ?? "stun:stun.l.google.com:19302") : entry.urls,
      ...(entry.username ? { username: entry.username } : {}),
      ...(entry.credential ? { credential: entry.credential } : {}),
    })),
    iceUseDefaultStunServer: iceServers.length > 0,
    iceStunGatherTimeout: 1200,
    codecs: {
      audio: [
        new RTCRtpCodecParameters({
          mimeType: "audio/opus",
          clockRate: 48000,
          channels: 2,
        }),
      ],
      video: [
        new RTCRtpCodecParameters({
          mimeType: "video/VP8",
          clockRate: 90000,
          rtcpFeedback: [
            { type: "nack" },
            { type: "nack", parameter: "pli" },
            { type: "ccm", parameter: "fir" },
            { type: "goog-remb" },
          ],
        }),
        new RTCRtpCodecParameters({
          mimeType: "video/VP9",
          clockRate: 90000,
          rtcpFeedback: [
            { type: "nack" },
            { type: "nack", parameter: "pli" },
            { type: "ccm", parameter: "fir" },
          ],
        }),
        new RTCRtpCodecParameters({
          mimeType: "video/H264",
          clockRate: 90000,
          parameters: "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
          rtcpFeedback: [
            { type: "nack" },
            { type: "nack", parameter: "pli" },
            { type: "ccm", parameter: "fir" },
          ],
        }),
      ],
    },
  });
}

async function waitForIceGathering(pc: WeriftRTCPeerConnection, timeoutMs = 1500): Promise<void> {
  if (pc.iceGatheringState === "complete") return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      sub.unSubscribe();
      resolve();
    }, timeoutMs);
    const sub = pc.iceGatheringStateChange.subscribe((state) => {
      if (state === "complete") {
        clearTimeout(timer);
        sub.unSubscribe();
        resolve();
      }
    });
  });
}

function requestHostKeyframe(room: InternalMeetRoom) {
  const transceiver = room.hostVideoTransceiver;
  const ssrc = room.hostVideoReceiverSsrc;
  if (!transceiver || !ssrc) return;
  try {
    void transceiver.receiver.sendRtcpPLI(ssrc);
  } catch {
    // ignore PLI send error if track already closed
  }
}

export async function createMeetRoomRecord(params: {
  hostUserId: string;
  hostName: string;
  roomName: string;
  invitees?: MeetInviteeInput[] | undefined;
}): Promise<MeetJoinResult> {
  pruneRoomsAndStaleParticipants();
  const validationError = validateMeetRoomName(params.roomName);
  if (validationError) throw new Error(validationError);

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const roomId = `meet-${crypto.randomBytes(4).toString("hex")}`;
  const invites = new Map<string, MeetInviteRecord>();
  for (const person of deduplicateInvitees(params.invitees ?? [], params.hostUserId)) {
    invites.set(person.userId, {
      userId: person.userId,
      username: person.username,
      displayName: person.displayName,
      status: "ringing",
      invitedAt: nowIso,
      respondedAt: null,
    });
  }

  const room: InternalMeetRoom = {
    roomId,
    roomName: params.roomName.trim(),
    hostUserId: params.hostUserId,
    hostName: params.hostName.trim() || "Host",
    status: "active",
    endedReason: null,
    createdAt: now,
    endedAt: null,
    hostLastSeenAt: now,
    isSharing: false,
    sharingUserId: null,
    sharingUserName: null,
    micEnabled: false,
    hostPc: null,
    hostVideoReceiverSsrc: null,
    hostVideoTransceiver: null,
    participants: new Map(),
    invites,
    signalQueues: new Map(),
  };

  getRoomRegistry().set(roomId, room);
  const livekit = await mintLiveKitToken({
    roomId,
    userId: params.hostUserId,
    displayName: room.hostName,
    role: "host",
  });

  return {
    room: toRoomSnapshot(room, now),
    role: "host",
    sfuMode: getActiveSfuMode(),
    ...(livekit ? { livekit } : {}),
    iceServers: getConfiguredIceServers(),
  };
}

export function inviteMeetUsersRecord(params: {
  roomId: string;
  hostUserId: string;
  invitees: MeetInviteeInput[];
}): { room: MeetRoomSnapshot; newlyInvitedUserIds: string[] } {
  pruneRoomsAndStaleParticipants();
  const room = getRoomRegistry().get(params.roomId);
  if (!room) throw new Error("Meeting room not found.");
  if (room.hostUserId !== params.hostUserId) {
    throw new Error("Only the meeting host can invite participants.");
  }
  if (room.status === "ended") {
    throw new Error("This meeting has already ended.");
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const newlyInvitedUserIds: string[] = [];

  for (const person of deduplicateInvitees(params.invitees, room.hostUserId)) {
    const existing = room.invites.get(person.userId);
    if (existing) {
      // Allow re-inviting only if previously declined and not already joined; prevent duplicate active invites.
      if (existing.status === "declined" && !room.participants.has(person.userId)) {
        existing.status = "ringing";
        existing.invitedAt = nowIso;
        existing.respondedAt = null;
        newlyInvitedUserIds.push(person.userId);
      }
      continue;
    }
    room.invites.set(person.userId, {
      userId: person.userId,
      username: person.username,
      displayName: person.displayName,
      status: room.participants.has(person.userId) ? "accepted" : "ringing",
      invitedAt: nowIso,
      respondedAt: room.participants.has(person.userId) ? nowIso : null,
    });
    if (!room.participants.has(person.userId)) {
      newlyInvitedUserIds.push(person.userId);
    }
  }

  return {
    room: toRoomSnapshot(room, now),
    newlyInvitedUserIds,
  };
}

export function getIncomingMeetCallsForUser(userId: string): MeetIncomingCall[] {
  const now = Date.now();
  pruneRoomsAndStaleParticipants(now);
  const calls: MeetIncomingCall[] = [];
  for (const room of getRoomRegistry().values()) {
    if (room.status !== "active") continue;
    if (room.hostUserId === userId) continue;
    const invite = room.invites.get(userId);
    if (!invite || invite.status !== "ringing") continue;
    calls.push({
      roomId: room.roomId,
      roomName: room.roomName,
      hostUserId: room.hostUserId,
      hostName: room.hostName,
      invitedAt: invite.invitedAt,
      status: invite.status,
    });
  }
  calls.sort((a, b) => Date.parse(b.invitedAt) - Date.parse(a.invitedAt));
  return calls;
}

export function respondToMeetInviteRecord(params: {
  roomId: string;
  userId: string;
  username: string;
  displayName: string;
  response: "accepted" | "declined";
}): MeetRoomSnapshot {
  const now = Date.now();
  pruneRoomsAndStaleParticipants(now);
  const room = getRoomRegistry().get(params.roomId);
  if (!room) throw new Error("Meeting room not found.");
  if (room.status === "ended") {
    throw new Error("This meeting has already ended.");
  }

  const nowIso = new Date(now).toISOString();
  const existing = room.invites.get(params.userId);
  if (existing) {
    existing.status = params.response;
    existing.respondedAt = nowIso;
  } else {
    room.invites.set(params.userId, {
      userId: params.userId,
      username: params.username.trim() || params.displayName.trim() || "user",
      displayName: params.displayName.trim() || "Participant",
      status: params.response,
      invitedAt: nowIso,
      respondedAt: nowIso,
    });
  }

  return toRoomSnapshot(room, now);
}

export async function joinMeetRoomRecord(params: {
  roomId: string;
  userId: string;
  displayName: string;
}): Promise<MeetJoinResult> {
  pruneRoomsAndStaleParticipants();
  const room = getRoomRegistry().get(params.roomId);
  if (!room) {
    throw new Error("Meeting room not found. Check the invitation link or room code.");
  }
  if (room.status === "ended") {
    throw new Error("This meeting has already ended.");
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const role: MeetRole = params.userId === room.hostUserId ? "host" : "participant";

  if (role === "host") {
    room.hostLastSeenAt = now;
  } else {
    const existing = room.participants.get(params.userId);
    if (!existing && room.participants.size >= MAX_MEET_PARTICIPANTS) {
      throw new Error(`This meeting is full (maximum ${MAX_MEET_PARTICIPANTS} participants reached).`);
    }
    room.participants.set(params.userId, {
      userId: params.userId,
      displayName: params.displayName.trim() || "Participant",
      joinedAt: existing?.joinedAt ?? now,
      lastSeenAt: now,
      micEnabled: existing?.micEnabled ?? false,
      isSharing: existing?.isSharing ?? false,
      subscriberPc: existing?.subscriberPc ?? null,
      videoTrack: existing?.videoTrack ?? null,
      audioTrack: existing?.audioTrack ?? null,
    });
    const invite = room.invites.get(params.userId);
    if (invite && invite.status !== "accepted") {
      invite.status = "accepted";
      invite.respondedAt = nowIso;
    }
  }

  const livekit = await mintLiveKitToken({
    roomId: room.roomId,
    userId: params.userId,
    displayName: params.displayName.trim() || "Participant",
    role,
  });

  return {
    room: toRoomSnapshot(room, now),
    role,
    sfuMode: getActiveSfuMode(),
    ...(livekit ? { livekit } : {}),
    iceServers: getConfiguredIceServers(),
  };
}

export function pollMeetRoomRecord(params: {
  roomId: string;
  userId: string;
  displayName: string;
}): MeetRoomSnapshot {
  const now = Date.now();
  pruneRoomsAndStaleParticipants(now);
  const room = getRoomRegistry().get(params.roomId);
  if (!room) {
    throw new Error("Meeting room not found.");
  }

  if (room.status === "active") {
    if (params.userId === room.hostUserId) {
      room.hostLastSeenAt = now;
    } else {
      const slot = room.participants.get(params.userId);
      if (slot) {
        slot.lastSeenAt = now;
      } else if (room.participants.size < MAX_MEET_PARTICIPANTS) {
        room.participants.set(params.userId, {
          userId: params.userId,
          displayName: params.displayName.trim() || "Participant",
          joinedAt: now,
          lastSeenAt: now,
          micEnabled: false,
          isSharing: false,
          subscriberPc: null,
          videoTrack: null,
          audioTrack: null,
        });
      }
    }
  }

  return toRoomSnapshot(room, now);
}

export function updateMeetHostMediaRecord(params: {
  roomId: string;
  userId: string;
  isSharing?: boolean | undefined;
  micEnabled?: boolean | undefined;
}): MeetRoomSnapshot {
  const room = getRoomRegistry().get(params.roomId);
  if (!room) throw new Error("Meeting room not found.");
  if (room.hostUserId !== params.userId) {
    throw new Error("Only the meeting host can control screen sharing or microphone.");
  }
  if (room.status === "ended") {
    throw new Error("This meeting has ended.");
  }

  const now = Date.now();
  room.hostLastSeenAt = now;
  if (typeof params.isSharing === "boolean") {
    if (params.isSharing) {
      for (const slot of room.participants.values()) slot.isSharing = false;
      room.sharingUserId = room.hostUserId;
      room.sharingUserName = room.hostName;
      room.isSharing = true;
    } else if (room.sharingUserId === room.hostUserId || room.sharingUserId === null) {
      room.sharingUserId = null;
      room.sharingUserName = null;
      room.isSharing = false;
    }
  }
  if (typeof params.micEnabled === "boolean") room.micEnabled = params.micEnabled;
  return toRoomSnapshot(room, now);
}

export function updateMeetParticipantMediaRecord(params: {
  roomId: string;
  userId: string;
  displayName: string;
  isSharing?: boolean | undefined;
  micEnabled?: boolean | undefined;
}): MeetRoomSnapshot {
  const room = getRoomRegistry().get(params.roomId);
  if (!room) throw new Error("Meeting room not found.");
  if (room.status === "ended") throw new Error("This meeting has ended.");

  const now = Date.now();
  if (params.userId === room.hostUserId) {
    room.hostLastSeenAt = now;
    if (typeof params.micEnabled === "boolean") room.micEnabled = params.micEnabled;
    if (typeof params.isSharing === "boolean") {
      if (params.isSharing) {
        for (const p of room.participants.values()) p.isSharing = false;
        room.sharingUserId = room.hostUserId;
        room.sharingUserName = room.hostName;
        room.isSharing = true;
      } else if (room.sharingUserId === room.hostUserId) {
        room.sharingUserId = null;
        room.sharingUserName = null;
        room.isSharing = false;
      }
    }
    return toRoomSnapshot(room, now);
  }

  let slot = room.participants.get(params.userId);
  if (!slot) {
    if (room.participants.size >= MAX_MEET_PARTICIPANTS) {
      throw new Error(`This meeting is full (maximum ${MAX_MEET_PARTICIPANTS} participants reached).`);
    }
    slot = {
      userId: params.userId,
      displayName: params.displayName.trim() || "Participant",
      joinedAt: now,
      lastSeenAt: now,
      micEnabled: false,
      isSharing: false,
      subscriberPc: null,
      videoTrack: null,
      audioTrack: null,
    };
    room.participants.set(params.userId, slot);
  }
  slot.lastSeenAt = now;
  if (typeof params.micEnabled === "boolean") slot.micEnabled = params.micEnabled;
  if (typeof params.isSharing === "boolean") {
    if (params.isSharing) {
      for (const p of room.participants.values()) {
        p.isSharing = p.userId === params.userId;
      }
      room.sharingUserId = params.userId;
      room.sharingUserName = slot.displayName;
      room.isSharing = true;
    } else {
      slot.isSharing = false;
      if (room.sharingUserId === params.userId) {
        room.sharingUserId = null;
        room.sharingUserName = null;
        room.isSharing = false;
      }
    }
  }
  return toRoomSnapshot(room, now);
}

export function sendMeetPeerSignalRecord(params: {
  roomId: string;
  fromUserId: string;
  toUserId: string;
  payload: MeetPeerSignalPayload;
  signalId?: string | undefined;
}): { ok: true } {
  const now = Date.now();
  pruneRoomsAndStaleParticipants(now);
  const room = getRoomRegistry().get(params.roomId);
  if (!room) throw new Error("Meeting room not found.");
  if (room.status === "ended") throw new Error("This meeting has already ended.");
  if (!isRoomMember(room, params.fromUserId)) {
    throw new Error("Join the meeting before exchanging media signals.");
  }
  if (!isRoomMember(room, params.toUserId)) {
    return { ok: true };
  }
  if (params.fromUserId === params.toUserId) {
    return { ok: true };
  }

  let queue = room.signalQueues.get(params.toUserId);
  if (!queue) {
    queue = [];
    room.signalQueues.set(params.toUserId, queue);
  }
  queue.push({
    id: params.signalId?.trim() || crypto.randomUUID(),
    fromUserId: params.fromUserId,
    toUserId: params.toUserId,
    payload: params.payload,
    createdAt: now,
  });
  if (queue.length > MAX_QUEUED_SIGNALS_PER_PEER) {
    queue.splice(0, queue.length - MAX_QUEUED_SIGNALS_PER_PEER);
  }
  return { ok: true };
}

export function drainMeetPeerSignalsRecord(params: {
  roomId: string;
  userId: string;
  displayName: string;
}): MeetSyncResult {
  const snapshot = pollMeetRoomRecord(params);
  const room = getRoomRegistry().get(params.roomId);
  if (!room) {
    return { room: snapshot, signals: [] };
  }
  const queued = room.signalQueues.get(params.userId) ?? [];
  if (queued.length > 0) {
    room.signalQueues.set(params.userId, []);
  }
  return {
    room: snapshot,
    signals: queued,
  };
}

export function leaveMeetRoomRecord(params: { roomId: string; userId: string }): { ok: true } {
  const room = getRoomRegistry().get(params.roomId);
  if (!room) return { ok: true };

  if (params.userId !== room.hostUserId) {
    const slot = room.participants.get(params.userId);
    if (slot) {
      closePeerQuietly(slot.subscriberPc);
      room.participants.delete(params.userId);
    }
    room.signalQueues.delete(params.userId);
    if (room.sharingUserId === params.userId) {
      room.sharingUserId = null;
      room.sharingUserName = null;
      room.isSharing = false;
    }
  }
  return { ok: true };
}

export function endMeetRoomRecord(params: { roomId: string; userId: string }): MeetRoomSnapshot {
  const room = getRoomRegistry().get(params.roomId);
  if (!room) throw new Error("Meeting room not found.");
  if (room.hostUserId !== params.userId) {
    throw new Error("Only the meeting host can end the meeting.");
  }

  const now = Date.now();
  room.status = "ended";
  room.endedReason = "host-ended";
  room.endedAt = now;
  room.isSharing = false;
  room.sharingUserId = null;
  room.sharingUserName = null;
  room.micEnabled = false;
  closePeerQuietly(room.hostPc);
  room.hostPc = null;
  room.hostVideoReceiverSsrc = null;
  room.hostVideoTransceiver = null;
  room.signalQueues.clear();

  for (const slot of room.participants.values()) {
    closePeerQuietly(slot.subscriberPc);
    slot.subscriberPc = null;
    slot.videoTrack = null;
    slot.audioTrack = null;
    slot.micEnabled = false;
    slot.isSharing = false;
  }

  return toRoomSnapshot(room, now);
}

export function stopMeetHostPublishRecord(params: { roomId: string; userId: string }): MeetRoomSnapshot {
  const room = getRoomRegistry().get(params.roomId);
  if (!room) throw new Error("Meeting room not found.");
  if (room.hostUserId !== params.userId) {
    throw new Error("Only the meeting host can stop broadcasting.");
  }

  closePeerQuietly(room.hostPc);
  room.hostPc = null;
  room.hostVideoReceiverSsrc = null;
  room.hostVideoTransceiver = null;
  if (room.sharingUserId === room.hostUserId) {
    room.sharingUserId = null;
    room.sharingUserName = null;
  }
  room.isSharing = Boolean(room.sharingUserId);
  room.micEnabled = false;
  room.hostLastSeenAt = Date.now();
  return toRoomSnapshot(room);
}

export async function publishMeetSfuOfferRecord(params: {
  roomId: string;
  userId: string;
  sdpOffer: string;
}): Promise<{ sdpAnswer: string; iceServers: MeetIceServerConfig[] }> {
  const room = getRoomRegistry().get(params.roomId);
  if (!room) throw new Error("Meeting room not found.");
  if (room.status === "ended") throw new Error("This meeting has ended.");
  if (room.hostUserId !== params.userId) {
    throw new Error("Participants cannot share their screen or microphone in Meet Space.");
  }

  const iceServers = getConfiguredIceServers();
  closePeerQuietly(room.hostPc);
  room.hostVideoReceiverSsrc = null;
  room.hostVideoTransceiver = null;

  const hostPc = await createWeriftPeer(iceServers);
  room.hostPc = hostPc;
  room.hostLastSeenAt = Date.now();

  hostPc.onTrack.subscribe((remoteTrack) => {
    if (remoteTrack.kind === "video") {
      const matchedTransceiver = hostPc
        .getTransceivers()
        .find((tr) => tr.receiver.track === remoteTrack || tr.kind === "video");
      if (matchedTransceiver) {
        room.hostVideoTransceiver = matchedTransceiver;
      }
      remoteTrack.onReceiveRtp.subscribe((rtp) => {
        if (!room.hostVideoReceiverSsrc && typeof remoteTrack.ssrc === "number") {
          room.hostVideoReceiverSsrc = remoteTrack.ssrc;
        }
        for (const sub of room.participants.values()) {
          if (sub.videoTrack && !sub.videoTrack.stopped) {
            try {
              sub.videoTrack.writeRtp(rtp);
            } catch {
              // ignore transient write error
            }
          }
        }
      });
    } else if (remoteTrack.kind === "audio") {
      remoteTrack.onReceiveRtp.subscribe((rtp) => {
        for (const sub of room.participants.values()) {
          if (sub.audioTrack && !sub.audioTrack.stopped) {
            try {
              sub.audioTrack.writeRtp(rtp);
            } catch {
              // ignore transient write error
            }
          }
        }
      });
    }
  });

  await hostPc.setRemoteDescription({ type: "offer", sdp: params.sdpOffer });
  const answer = await hostPc.createAnswer();
  await hostPc.setLocalDescription(answer);
  await waitForIceGathering(hostPc);

  const sdpAnswer = hostPc.localDescription?.sdp ?? answer.sdp;
  return { sdpAnswer, iceServers };
}

export async function subscribeMeetSfuOfferRecord(params: {
  roomId: string;
  userId: string;
  displayName: string;
  sdpOffer: string;
}): Promise<{ sdpAnswer: string; iceServers: MeetIceServerConfig[] }> {
  const now = Date.now();
  pruneRoomsAndStaleParticipants(now);
  const room = getRoomRegistry().get(params.roomId);
  if (!room) throw new Error("Meeting room not found.");
  if (room.status === "ended") throw new Error("This meeting has ended.");
  if (params.userId === room.hostUserId) {
    throw new Error("Host does not subscribe as a participant.");
  }

  let slot = room.participants.get(params.userId);
  if (!slot) {
    if (room.participants.size >= MAX_MEET_PARTICIPANTS) {
      throw new Error(`This meeting is full (maximum ${MAX_MEET_PARTICIPANTS} participants reached).`);
    }
    slot = {
      userId: params.userId,
      displayName: params.displayName.trim() || "Participant",
      joinedAt: now,
      lastSeenAt: now,
      micEnabled: false,
      isSharing: false,
      subscriberPc: null,
      videoTrack: null,
      audioTrack: null,
    };
    room.participants.set(params.userId, slot);
  }
  slot.lastSeenAt = now;
  closePeerQuietly(slot.subscriberPc);

  const { MediaStreamTrack } = await import("werift");
  const iceServers = getConfiguredIceServers();
  const subPc = await createWeriftPeer(iceServers);
  const outVideo = new MediaStreamTrack({ kind: "video", streamId: "meet-host-stream" });
  const outAudio = new MediaStreamTrack({ kind: "audio", streamId: "meet-host-stream" });

  const videoSender = subPc.addTrack(outVideo);
  subPc.addTrack(outAudio);

  videoSender.onPictureLossIndication.subscribe(() => requestHostKeyframe(room));
  videoSender.onKeyFrameRequest.subscribe(() => requestHostKeyframe(room));
  subPc.connectionStateChange.subscribe((state) => {
    if (state === "connected") {
      requestHostKeyframe(room);
    }
  });

  slot.subscriberPc = subPc;
  slot.videoTrack = outVideo;
  slot.audioTrack = outAudio;

  await subPc.setRemoteDescription({ type: "offer", sdp: params.sdpOffer });
  const answer = await subPc.createAnswer();
  await subPc.setLocalDescription(answer);
  await waitForIceGathering(subPc);

  const sdpAnswer = subPc.localDescription?.sdp ?? answer.sdp;
  return { sdpAnswer, iceServers };
}

/** Test-only helper to clear in-memory Meet Space rooms between test runs. */
export function __resetMeetRoomsForTests() {
  const registry = getRoomRegistry();
  for (const room of registry.values()) {
    closePeerQuietly(room.hostPc);
    for (const slot of room.participants.values()) {
      closePeerQuietly(slot.subscriberPc);
    }
  }
  registry.clear();
}
