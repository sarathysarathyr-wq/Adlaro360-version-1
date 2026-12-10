import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  deduplicateInvitees,
  extractMeetRoomId,
  normalizeGoogleMeetTitle,
  validateGoogleMeetUrl,
  validateMeetRoomName,
  type GoogleMeetCallStatus,
  type GoogleMeetTargetMode,
  type MeetInviteeInput,
  type MeetPeerSignalPayload,
} from "@/lib/meet-rules";
import { dispatchMeetInvitePush } from "@/lib/push.functions";
import { selectAllProfiles, selectProfilesByIds, selectUserProfile } from "@/lib/profile-query";

async function requireActiveMember(context: {
  supabase: SupabaseClient<Database>;
  userId: string;
}): Promise<{ userId: string; username: string; displayName: string }> {
  const { data: profile, error } = await selectUserProfile(context.supabase, context.userId);

  if (error || !profile || !profile.is_active) {
    throw new Error("Your active MatchQA account is required to access Meet Space.");
  }

  return {
    userId: context.userId,
    username: profile.username || "member",
    displayName: profile.full_name?.trim() || profile.username || "Team member",
  };
}

function readRoomId(raw: unknown): string {
  const str = typeof raw === "string" ? raw : "";
  const id = extractMeetRoomId(str);
  if (!id) throw new Error("Enter a valid meeting code or invitation link.");
  return id;
}

function readSdp(raw: unknown): string {
  const sdp = typeof raw === "string" ? raw.trim() : "";
  if (!sdp || sdp.length > 64_000 || !sdp.includes("v=0")) {
    throw new Error("Invalid WebRTC session description.");
  }
  return sdp;
}

function readInvitees(raw: unknown): MeetInviteeInput[] {
  if (!Array.isArray(raw)) return [];
  const parsed: MeetInviteeInput[] = [];
  for (const item of raw.slice(0, 50)) {
    if (!item || typeof item !== "object") continue;
    const obj = item as { userId?: unknown; username?: unknown; displayName?: unknown };
    const userId = typeof obj.userId === "string" ? obj.userId.trim() : "";
    if (!userId) continue;
    const username = typeof obj.username === "string" ? obj.username.trim() : "";
    const displayName = typeof obj.displayName === "string" ? obj.displayName.trim() : "";
    parsed.push({
      userId,
      username: username || displayName || "member",
      displayName: displayName || username || "Team member",
    });
  }
  return deduplicateInvitees(parsed);
}

function readSignalPayload(raw: unknown): MeetPeerSignalPayload {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid WebRTC signal payload.");
  }
  const obj = raw as { kind?: unknown; sdp?: unknown; candidate?: unknown };
  if (obj.kind === "offer" || obj.kind === "answer") {
    return { kind: obj.kind, sdp: readSdp(obj.sdp) };
  }
  if (obj.kind === "ice" && obj.candidate && typeof obj.candidate === "object") {
    const c = obj.candidate as {
      candidate?: unknown;
      sdpMid?: unknown;
      sdpMLineIndex?: unknown;
      usernameFragment?: unknown;
    };
    const candidate = typeof c.candidate === "string" ? c.candidate : "";
    if (candidate.length > 4000) {
      throw new Error("Invalid ICE candidate.");
    }
    return {
      kind: "ice",
      candidate: {
        candidate,
        sdpMid: typeof c.sdpMid === "string" || c.sdpMid === null ? c.sdpMid : null,
        sdpMLineIndex:
          typeof c.sdpMLineIndex === "number" || c.sdpMLineIndex === null ? c.sdpMLineIndex : null,
        usernameFragment:
          typeof c.usernameFragment === "string" || c.usernameFragment === null
            ? c.usernameFragment
            : null,
      },
    };
  }
  throw new Error("Unsupported WebRTC signal payload.");
}

async function resolveVerifiedInvitees(
  supabase: SupabaseClient<Database>,
  requested: MeetInviteeInput[],
  hostUserId: string,
): Promise<MeetInviteeInput[]> {
  const deduped = deduplicateInvitees(requested, hostUserId);
  if (deduped.length === 0) return [];

  const ids = deduped.map((d) => d.userId);
  const { data: profiles } = await selectProfilesByIds(supabase, ids);

  if (!profiles || profiles.length === 0) {
    return deduped;
  }

  const byId = new Map(profiles.map((p) => [p.id, p]));
  const verified: MeetInviteeInput[] = [];
  for (const item of deduped) {
    const prof = byId.get(item.userId);
    if (prof) {
      if (prof.is_active === false) continue;
      verified.push({
        userId: prof.id,
        username: prof.username,
        displayName: prof.full_name?.trim() || prof.username,
      });
    } else {
      verified.push(item);
    }
  }
  return verified;
}

export const createMeetRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as { roomName?: unknown; invitees?: unknown };
    const rawName = obj.roomName;
    const roomName = typeof rawName === "string" ? rawName.trim() : "";
    const err = validateMeetRoomName(roomName);
    if (err) throw new Error(err);
    return {
      roomName,
      invitees: readInvitees(obj.invitees),
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const verifiedInvitees = await resolveVerifiedInvitees(
      context.supabase,
      data.invitees,
      member.userId,
    );
    const sfu = await import("@/lib/meet-sfu.server");
    const result = await sfu.createMeetRoomRecord({
      hostUserId: member.userId,
      hostName: member.displayName,
      roomName: data.roomName,
      invitees: verifiedInvitees,
    });
    if (result.room.invites.length > 0) {
      const inviteeUserIds = result.room.invites.map((inv) => inv.userId);
      const { publishMeetRealtimeEvent } = await import("@/lib/meet-events.server");
      publishMeetRealtimeEvent({
        kind: "meet-invite",
        targetUserIds: [...inviteeUserIds, member.userId],
        actorUserId: member.userId,
        roomId: result.room.roomId,
      });
      void dispatchMeetInvitePush({
        roomId: result.room.roomId,
        roomName: result.room.roomName,
        hostUserId: member.userId,
        hostName: member.displayName,
        invitedAt: result.room.createdAt,
        inviteeUserIds,
      }).catch(() => undefined);
    }
    return result;
  });

export const inviteToMeetRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as { roomId?: unknown; invitees?: unknown };
    return {
      roomId: readRoomId(obj.roomId),
      invitees: readInvitees(obj.invitees),
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const verifiedInvitees = await resolveVerifiedInvitees(
      context.supabase,
      data.invitees,
      member.userId,
    );
    const sfu = await import("@/lib/meet-sfu.server");
    const res = sfu.inviteMeetUsersRecord({
      roomId: data.roomId,
      hostUserId: member.userId,
      invitees: verifiedInvitees,
    });
    if (res.newlyInvitedUserIds.length > 0) {
      const { publishMeetRealtimeEvent } = await import("@/lib/meet-events.server");
      publishMeetRealtimeEvent({
        kind: "meet-invite",
        targetUserIds: [...res.newlyInvitedUserIds, member.userId],
        actorUserId: member.userId,
        roomId: res.room.roomId,
      });
      void dispatchMeetInvitePush({
        roomId: res.room.roomId,
        roomName: res.room.roomName,
        hostUserId: member.userId,
        hostName: member.displayName,
        invitedAt: new Date().toISOString(),
        inviteeUserIds: res.newlyInvitedUserIds,
      }).catch(() => undefined);
    }
    return res.room;
  });

export const getIncomingMeetCalls = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return sfu.getIncomingMeetCallsForUser(member.userId);
  });

export const respondToMeetInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as { roomId?: unknown; response?: unknown };
    const response: "accepted" | "declined" | null =
      obj.response === "accepted" || obj.response === "declined" ? obj.response : null;
    if (!response) throw new Error("Invalid invitation response.");
    return {
      roomId: readRoomId(obj.roomId),
      response,
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    const room = sfu.respondToMeetInviteRecord({
      roomId: data.roomId,
      userId: member.userId,
      username: member.username,
      displayName: member.displayName,
      response: data.response === "declined" ? "declined" : "accepted",
    });
    const { publishMeetRealtimeEvent } = await import("@/lib/meet-events.server");
    publishMeetRealtimeEvent({
      kind: "meet-invite-responded",
      targetUserIds: [member.userId, room.hostUserId],
      actorUserId: member.userId,
      roomId: room.roomId,
    });
    return room;
  });

export const joinMeetRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const rawRoom = (input as { roomId?: unknown } | null)?.roomId;
    return { roomId: readRoomId(rawRoom) };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return await sfu.joinMeetRoomRecord({
      roomId: data.roomId,
      userId: member.userId,
      displayName: member.displayName,
    });
  });

export const pollMeetRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const rawRoom = (input as { roomId?: unknown } | null)?.roomId;
    return { roomId: readRoomId(rawRoom) };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return sfu.pollMeetRoomRecord({
      roomId: data.roomId,
      userId: member.userId,
      displayName: member.displayName,
    });
  });

export const syncMeetRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const rawRoom = (input as { roomId?: unknown } | null)?.roomId;
    return { roomId: readRoomId(rawRoom) };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return sfu.drainMeetPeerSignalsRecord({
      roomId: data.roomId,
      userId: member.userId,
      displayName: member.displayName,
    });
  });

export const sendMeetPeerSignal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as {
      roomId?: unknown;
      toUserId?: unknown;
      payload?: unknown;
      signalId?: unknown;
    };
    const toUserId = typeof obj.toUserId === "string" ? obj.toUserId.trim() : "";
    if (!toUserId) throw new Error("Missing target participant.");
    const rawSignalId = typeof obj.signalId === "string" ? obj.signalId.trim() : "";
    const signalId = rawSignalId && rawSignalId.length <= 80 ? rawSignalId : undefined;
    return {
      roomId: readRoomId(obj.roomId),
      toUserId,
      payload: readSignalPayload(obj.payload),
      ...(signalId ? { signalId } : {}),
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return sfu.sendMeetPeerSignalRecord({
      roomId: data.roomId,
      fromUserId: member.userId,
      toUserId: data.toUserId,
      payload: data.payload,
      signalId: data.signalId,
    });
  });

export const updateMeetHostMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as { roomId?: unknown; isSharing?: unknown; micEnabled?: unknown };
    return {
      roomId: readRoomId(obj.roomId),
      isSharing: typeof obj.isSharing === "boolean" ? obj.isSharing : undefined,
      micEnabled: typeof obj.micEnabled === "boolean" ? obj.micEnabled : undefined,
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return sfu.updateMeetHostMediaRecord({
      roomId: data.roomId,
      userId: member.userId,
      isSharing: data.isSharing,
      micEnabled: data.micEnabled,
    });
  });

export const updateMeetMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as { roomId?: unknown; isSharing?: unknown; micEnabled?: unknown };
    return {
      roomId: readRoomId(obj.roomId),
      isSharing: typeof obj.isSharing === "boolean" ? obj.isSharing : undefined,
      micEnabled: typeof obj.micEnabled === "boolean" ? obj.micEnabled : undefined,
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return sfu.updateMeetParticipantMediaRecord({
      roomId: data.roomId,
      userId: member.userId,
      displayName: member.displayName,
      isSharing: data.isSharing,
      micEnabled: data.micEnabled,
    });
  });

export const leaveMeetRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const rawRoom = (input as { roomId?: unknown } | null)?.roomId;
    return { roomId: readRoomId(rawRoom) };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return sfu.leaveMeetRoomRecord({
      roomId: data.roomId,
      userId: member.userId,
    });
  });

export const endMeetRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const rawRoom = (input as { roomId?: unknown } | null)?.roomId;
    return { roomId: readRoomId(rawRoom) };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    const room = sfu.endMeetRoomRecord({
      roomId: data.roomId,
      userId: member.userId,
    });
    const { publishMeetRealtimeEvent } = await import("@/lib/meet-events.server");
    publishMeetRealtimeEvent({
      kind: "meet-room-ended",
      targetUserIds: [
        room.hostUserId,
        ...room.invites.map((i) => i.userId),
        ...room.participants.map((p) => p.userId),
      ],
      actorUserId: member.userId,
      roomId: room.roomId,
    });
    return room;
  });

export const publishMeetSfuOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as { roomId?: unknown; sdpOffer?: unknown };
    return {
      roomId: readRoomId(obj.roomId),
      sdpOffer: readSdp(obj.sdpOffer),
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return await sfu.publishMeetSfuOfferRecord({
      roomId: data.roomId,
      userId: member.userId,
      sdpOffer: data.sdpOffer,
    });
  });

export const subscribeMeetSfuOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as { roomId?: unknown; sdpOffer?: unknown };
    return {
      roomId: readRoomId(obj.roomId),
      sdpOffer: readSdp(obj.sdpOffer),
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return await sfu.subscribeMeetSfuOfferRecord({
      roomId: data.roomId,
      userId: member.userId,
      displayName: member.displayName,
      sdpOffer: data.sdpOffer,
    });
  });

export const stopMeetHostPublish = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const rawRoom = (input as { roomId?: unknown } | null)?.roomId;
    return { roomId: readRoomId(rawRoom) };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const sfu = await import("@/lib/meet-sfu.server");
    return sfu.stopMeetHostPublishRecord({
      roomId: data.roomId,
      userId: member.userId,
    });
  });

// ---------- Google Meet Integration Server Functions ----------

async function isUserAdminRole(context: {
  supabase: SupabaseClient<Database>;
  userId: string;
}): Promise<boolean> {
  const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  return !error && Boolean(isAdmin);
}

async function requireMeetAdmin(context: {
  supabase: SupabaseClient<Database>;
  userId: string;
}): Promise<void> {
  const isAdmin = await isUserAdminRole(context);
  if (!isAdmin) {
    throw new Error("Only administrators can manage Google Meet links and calls.");
  }
}

async function resolveActiveTeamRecipients(
  supabase: SupabaseClient<Database>,
  callerUserId: string,
  targetMode: GoogleMeetTargetMode,
  selectedUserIds: string[],
): Promise<MeetInviteeInput[]> {
  const [{ data: profiles }, { data: roles }] = await Promise.all([
    selectAllProfiles(supabase),
    supabase.from("user_roles").select("user_id"),
  ]);

  const activeRoleUserIds = new Set((roles ?? []).map((r) => r.user_id));
  const selectedSet = new Set(selectedUserIds);

  const candidates: MeetInviteeInput[] = [];
  for (const prof of profiles ?? []) {
    if (prof.id === callerUserId) continue;
    if (prof.is_active === false) continue;
    if (!activeRoleUserIds.has(prof.id)) continue;
    if (targetMode === "selected" && !selectedSet.has(prof.id)) continue;
    candidates.push({
      userId: prof.id,
      username: prof.username,
      displayName: prof.full_name?.trim() || prof.username,
    });
  }

  return deduplicateInvitees(candidates, callerUserId);
}

export const getGoogleMeetState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const member = await requireActiveMember(context);
    const isAdmin = await isUserAdminRole(context);
    const gm = await import("@/lib/google-meet.server");
    await gm.hydrateGoogleMeetFromCloud(context.supabase);
    return gm.getGoogleMeetStateRecord({ userId: member.userId, isAdmin });
  });

export const saveGoogleMeetConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as {
      meetUrl?: unknown;
      title?: unknown;
      targetMode?: unknown;
      selectedUserIds?: unknown;
    };
    const rawUrl = typeof obj.meetUrl === "string" ? obj.meetUrl : "";
    const checked = validateGoogleMeetUrl(rawUrl);
    if (!checked.ok) {
      throw new Error(checked.error);
    }
    const title = typeof obj.title === "string" ? normalizeGoogleMeetTitle(obj.title) : undefined;
    const targetMode: GoogleMeetTargetMode = obj.targetMode === "selected" ? "selected" : "all";
    const selectedUserIds = Array.isArray(obj.selectedUserIds)
      ? obj.selectedUserIds
          .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          .map((id) => id.trim())
          .slice(0, 100)
      : [];
    return {
      meetUrl: checked.url,
      ...(title !== undefined ? { title } : {}),
      targetMode,
      selectedUserIds,
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    await requireMeetAdmin(context);
    const recipients = await resolveActiveTeamRecipients(
      context.supabase,
      member.userId,
      data.targetMode,
      data.selectedUserIds,
    );
    const gm = await import("@/lib/google-meet.server");
    await gm.hydrateGoogleMeetFromCloud(context.supabase);
    const snapshot = gm.saveGoogleMeetConfigRecord({
      meetUrl: data.meetUrl,
      title: data.title,
      actorUserId: member.userId,
      actorName: member.displayName,
      actorUsername: member.username,
      isAdmin: true,
      targetMode: data.targetMode,
      recipients,
      triggerIncomingCall: true,
    });
    await gm.syncGoogleMeetToCloud(context.supabase);

    const { publishMeetRealtimeEvent } = await import("@/lib/meet-events.server");
    if (snapshot.callId && snapshot.status === "calling" && snapshot.recipients.length > 0) {
      const recipientIds = snapshot.recipients.map((r) => r.userId);
      publishMeetRealtimeEvent({
        kind: "google-meet-calling",
        targetUserIds: [...recipientIds, member.userId],
        actorUserId: member.userId,
        callId: snapshot.callId,
      });
      void dispatchMeetInvitePush({
        roomId: snapshot.callId,
        roomName: snapshot.title,
        hostUserId: member.userId,
        hostName: member.displayName,
        invitedAt: snapshot.startedAt ?? snapshot.updatedAt,
        inviteeUserIds: recipientIds,
      }).catch(() => undefined);
    } else {
      publishMeetRealtimeEvent({
        kind: "google-meet-updated",
        targetUserIds: "all",
        actorUserId: member.userId,
        ...(snapshot.callId ? { callId: snapshot.callId } : {}),
      });
    }

    return snapshot;
  });

export const startGoogleMeetCall = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as {
      targetMode?: unknown;
      selectedUserIds?: unknown;
      meetUrl?: unknown;
      title?: unknown;
    };
    const targetMode: GoogleMeetTargetMode = obj.targetMode === "selected" ? "selected" : "all";
    const selectedUserIds = Array.isArray(obj.selectedUserIds)
      ? obj.selectedUserIds
          .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          .map((id) => id.trim())
          .slice(0, 100)
      : [];
    let meetUrl: string | undefined;
    if (typeof obj.meetUrl === "string" && obj.meetUrl.trim()) {
      const checked = validateGoogleMeetUrl(obj.meetUrl);
      if (!checked.ok) throw new Error(checked.error);
      meetUrl = checked.url;
    }
    const title = typeof obj.title === "string" ? normalizeGoogleMeetTitle(obj.title) : undefined;
    return {
      targetMode,
      selectedUserIds,
      ...(meetUrl !== undefined ? { meetUrl } : {}),
      ...(title !== undefined ? { title } : {}),
    };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    await requireMeetAdmin(context);
    const recipients = await resolveActiveTeamRecipients(
      context.supabase,
      member.userId,
      data.targetMode,
      data.selectedUserIds,
    );
    const gm = await import("@/lib/google-meet.server");
    await gm.hydrateGoogleMeetFromCloud(context.supabase);
    const snapshot = gm.startGoogleMeetCallRecord({
      callerUserId: member.userId,
      callerName: member.displayName,
      callerUsername: member.username,
      isAdmin: true,
      targetMode: data.targetMode,
      recipients,
      meetUrl: data.meetUrl,
      title: data.title,
    });
    await gm.syncGoogleMeetToCloud(context.supabase);

    if (snapshot.callId && snapshot.recipients.length > 0) {
      const recipientIds = snapshot.recipients.map((r) => r.userId);
      const { publishMeetRealtimeEvent } = await import("@/lib/meet-events.server");
      publishMeetRealtimeEvent({
        kind: "google-meet-calling",
        targetUserIds: [...recipientIds, member.userId],
        actorUserId: member.userId,
        callId: snapshot.callId,
      });
      void dispatchMeetInvitePush({
        roomId: snapshot.callId,
        roomName: snapshot.title,
        hostUserId: member.userId,
        hostName: member.displayName,
        invitedAt: snapshot.startedAt ?? snapshot.updatedAt,
        inviteeUserIds: recipientIds,
      }).catch(() => undefined);
    }

    return snapshot;
  });

export const respondToGoogleMeetCall = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const obj = (input ?? {}) as { callId?: unknown; response?: unknown };
    const callId = typeof obj.callId === "string" ? obj.callId.trim() : "";
    if (!callId || callId.length > 100) {
      throw new Error("Invalid Google Meet call ID.");
    }
    const response: "accepted" | "rejected" | null =
      obj.response === "accepted" || obj.response === "rejected" ? obj.response : null;
    if (!response) {
      throw new Error("Invalid Google Meet call response.");
    }
    return { callId, response };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    const isAdmin = await isUserAdminRole(context);
    const gm = await import("@/lib/google-meet.server");
    await gm.hydrateGoogleMeetFromCloud(context.supabase);
    const snapshot = gm.respondToGoogleMeetCallRecord({
      callId: data.callId,
      userId: member.userId,
      isAdmin,
      response: data.response,
    });
    await gm.syncGoogleMeetToCloud(context.supabase);
    const { publishMeetRealtimeEvent } = await import("@/lib/meet-events.server");
    publishMeetRealtimeEvent({
      kind: "google-meet-responded",
      targetUserIds: snapshot.callerUserId
        ? [member.userId, snapshot.callerUserId]
        : [member.userId],
      actorUserId: member.userId,
      ...(snapshot.callId ? { callId: snapshot.callId } : {}),
    });
    return snapshot;
  });

export const updateGoogleMeetStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input as { status?: unknown } | null)?.status;
    const status: Extract<GoogleMeetCallStatus, "upcoming" | "live" | "ended"> | null =
      raw === "upcoming" || raw === "live" || raw === "ended" ? raw : null;
    if (!status) {
      throw new Error("Invalid Google Meet status.");
    }
    return { status };
  })
  .handler(async ({ data, context }) => {
    const member = await requireActiveMember(context);
    await requireMeetAdmin(context);
    const gm = await import("@/lib/google-meet.server");
    await gm.hydrateGoogleMeetFromCloud(context.supabase);
    const snapshot = gm.updateGoogleMeetStatusRecord({
      status: data.status,
      actorUserId: member.userId,
      isAdmin: true,
    });
    await gm.syncGoogleMeetToCloud(context.supabase);
    const { publishMeetRealtimeEvent } = await import("@/lib/meet-events.server");
    publishMeetRealtimeEvent({
      kind: data.status === "ended" ? "google-meet-ended" : "google-meet-updated",
      targetUserIds: "all",
      actorUserId: member.userId,
      ...(snapshot.callId ? { callId: snapshot.callId } : {}),
    });
    return snapshot;
  });

export const endGoogleMeetCall = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const member = await requireActiveMember(context);
    await requireMeetAdmin(context);
    const gm = await import("@/lib/google-meet.server");
    await gm.hydrateGoogleMeetFromCloud(context.supabase);
    const snapshot = gm.updateGoogleMeetStatusRecord({
      status: "ended",
      actorUserId: member.userId,
      isAdmin: true,
    });
    await gm.syncGoogleMeetToCloud(context.supabase);
    const { publishMeetRealtimeEvent } = await import("@/lib/meet-events.server");
    publishMeetRealtimeEvent({
      kind: "google-meet-ended",
      targetUserIds: "all",
      actorUserId: member.userId,
      ...(snapshot.callId ? { callId: snapshot.callId } : {}),
    });
    return snapshot;
  });
