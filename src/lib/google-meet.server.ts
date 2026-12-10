import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  deduplicateInvitees,
  normalizeGoogleMeetTitle,
  validateGoogleMeetUrl,
  type GoogleMeetCallStatus,
  type GoogleMeetParticipantResponse,
  type GoogleMeetRecipientRecord,
  type GoogleMeetSessionSnapshot,
  type GoogleMeetTargetMode,
  type MeetInviteeInput,
} from "@/lib/meet-rules";

interface InternalGoogleMeetState {
  meetUrl: string | null;
  title: string;
  status: GoogleMeetCallStatus;
  callId: string | null;
  callerUserId: string | null;
  callerName: string | null;
  callerUsername: string | null;
  targetMode: GoogleMeetTargetMode;
  recipients: GoogleMeetRecipientRecord[];
  updatedAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

type GlobalWithGoogleMeet = typeof globalThis & {
  __matchqaGoogleMeetState?: InternalGoogleMeetState;
  __matchqaGoogleMeetCloudHydrated?: boolean;
};

const DATA_FILE = path.resolve(process.cwd(), ".data", "google-meet-state.json");
const CLOUD_MEET_PATH = "state/google-meet-state.json";

function createInitialState(): InternalGoogleMeetState {
  return {
    meetUrl: null,
    title: "Team Google Meet",
    status: "upcoming",
    callId: null,
    callerUserId: null,
    callerName: null,
    callerUsername: null,
    targetMode: "all",
    recipients: [],
    updatedAt: new Date().toISOString(),
    startedAt: null,
    endedAt: null,
  };
}

function shouldPersistToDisk(): boolean {
  return (
    typeof process !== "undefined" &&
    process.env["VITEST"] !== "true" &&
    process.env["NODE_ENV"] !== "test"
  );
}

function normalizeLoadedState(parsed: Partial<InternalGoogleMeetState>): InternalGoogleMeetState {
  const base = createInitialState();
  const validStatus: GoogleMeetCallStatus =
    parsed.status === "upcoming" ||
    parsed.status === "calling" ||
    parsed.status === "live" ||
    parsed.status === "ended"
      ? parsed.status
      : "upcoming";
  const validatedUrl =
    typeof parsed.meetUrl === "string" ? validateGoogleMeetUrl(parsed.meetUrl) : null;
  return {
    ...base,
    meetUrl: validatedUrl && validatedUrl.ok ? validatedUrl.url : null,
    title: normalizeGoogleMeetTitle(typeof parsed.title === "string" ? parsed.title : undefined),
    status: validStatus,
    callId: typeof parsed.callId === "string" ? parsed.callId : null,
    callerUserId: typeof parsed.callerUserId === "string" ? parsed.callerUserId : null,
    callerName: typeof parsed.callerName === "string" ? parsed.callerName : null,
    callerUsername: typeof parsed.callerUsername === "string" ? parsed.callerUsername : null,
    targetMode: parsed.targetMode === "selected" ? "selected" : "all",
    recipients: Array.isArray(parsed.recipients) ? parsed.recipients : [],
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : base.updatedAt,
    startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : null,
    endedAt: typeof parsed.endedAt === "string" ? parsed.endedAt : null,
  };
}

function readDiskState(): InternalGoogleMeetState | null {
  if (!shouldPersistToDisk()) return null;
  try {
    if (!fs.existsSync(DATA_FILE)) return null;
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<InternalGoogleMeetState>;
    return normalizeLoadedState(parsed);
  } catch {
    return null;
  }
}

function persistState(state: InternalGoogleMeetState): void {
  if (!shouldPersistToDisk()) return;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), "utf8");
  } catch {
    // Keep serving from in-memory state if filesystem persistence is unavailable.
  }
}

function getState(): InternalGoogleMeetState {
  const g = globalThis as GlobalWithGoogleMeet;
  if (!g.__matchqaGoogleMeetState) {
    g.__matchqaGoogleMeetState = readDiskState() ?? createInitialState();
  }
  return g.__matchqaGoogleMeetState;
}

export async function hydrateGoogleMeetFromCloud(client?: SupabaseClient<Database>): Promise<void> {
  if (!shouldPersistToDisk()) return;
  const g = globalThis as GlobalWithGoogleMeet;
  if (g.__matchqaGoogleMeetCloudHydrated) return;
  try {
    const { readCloudJsonFile } = await import("@/lib/backup.server");
    const parsed = await readCloudJsonFile<Partial<InternalGoogleMeetState>>(
      CLOUD_MEET_PATH,
      client,
    );
    if (parsed && typeof parsed === "object") {
      const current = getState();
      if (!current.meetUrl || (parsed.updatedAt && parsed.updatedAt > current.updatedAt)) {
        g.__matchqaGoogleMeetState = normalizeLoadedState(parsed);
        persistState(g.__matchqaGoogleMeetState);
      }
    }
    g.__matchqaGoogleMeetCloudHydrated = true;
  } catch {
    // Keep local disk/memory state if cloud storage is not available.
  }
}

export async function syncGoogleMeetToCloud(client?: SupabaseClient<Database>): Promise<void> {
  if (!shouldPersistToDisk()) return;
  try {
    const { writeCloudJsonFile } = await import("@/lib/backup.server");
    await writeCloudJsonFile(CLOUD_MEET_PATH, getState(), client);
    (globalThis as GlobalWithGoogleMeet).__matchqaGoogleMeetCloudHydrated = true;
  } catch {
    // Retain local disk persistence if cloud sync fails transiently.
  }
}

export function __resetGoogleMeetForTests(): void {
  const g = globalThis as GlobalWithGoogleMeet;
  g.__matchqaGoogleMeetState = createInitialState();
  g.__matchqaGoogleMeetCloudHydrated = false;
}

export function toGoogleMeetSnapshotForUser(
  state: InternalGoogleMeetState,
  viewer: { userId: string; isAdmin: boolean },
): GoogleMeetSessionSnapshot {
  const myRecipient = state.recipients.find((r) => r.userId === viewer.userId) ?? null;
  const isCaller = state.callerUserId === viewer.userId;
  const isTargeted = Boolean(myRecipient);
  const callOpen = state.status === "calling" || state.status === "live";
  const canSeeMeetUrl =
    Boolean(state.meetUrl) &&
    (viewer.isAdmin ||
      isCaller ||
      (callOpen && myRecipient !== null && myRecipient.status !== "rejected"));

  return {
    configured: Boolean(state.meetUrl),
    meetUrl: canSeeMeetUrl ? state.meetUrl : null,
    title: state.title,
    status: state.status,
    callId: state.callId,
    callerUserId: state.callerUserId,
    callerName: state.callerName,
    callerUsername: state.callerUsername,
    targetMode: state.targetMode,
    recipients: viewer.isAdmin
      ? state.recipients.map((r) => ({ ...r }))
      : myRecipient
        ? [{ ...myRecipient }]
        : [],
    myCallState: myRecipient ? myRecipient.status : null,
    isTargeted,
    embedSupported: false,
    updatedAt: state.updatedAt,
    startedAt: state.startedAt,
    endedAt: state.endedAt,
  };
}

export function getGoogleMeetStateRecord(viewer: {
  userId: string;
  isAdmin: boolean;
}): GoogleMeetSessionSnapshot {
  return toGoogleMeetSnapshotForUser(getState(), viewer);
}

export function saveGoogleMeetConfigRecord(params: {
  meetUrl: string;
  title?: string | undefined;
  actorUserId: string;
  actorName: string;
  actorUsername: string;
  isAdmin: boolean;
  targetMode?: GoogleMeetTargetMode | undefined;
  recipients?: MeetInviteeInput[] | undefined;
  triggerIncomingCall?: boolean | undefined;
}): GoogleMeetSessionSnapshot {
  if (!params.isAdmin) {
    throw new Error("Only administrators can save or update the Google Meet link.");
  }

  const checked = validateGoogleMeetUrl(params.meetUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }

  const state = getState();
  const previousUrl = state.meetUrl;
  const now = new Date().toISOString();
  state.meetUrl = checked.url;
  if (params.title !== undefined) {
    state.title = normalizeGoogleMeetTitle(params.title);
  }

  const shouldRingMidCallUpdate =
    (state.status === "calling" || state.status === "live") &&
    previousUrl !== checked.url &&
    state.recipients.length > 0;

  const dedupedIncoming = params.recipients
    ? deduplicateInvitees(params.recipients, params.actorUserId)
    : [];

  const recipientsToRing: MeetInviteeInput[] =
    dedupedIncoming.length > 0
      ? dedupedIncoming
      : shouldRingMidCallUpdate
        ? state.recipients.map((r) => ({
            userId: r.userId,
            username: r.username,
            displayName: r.displayName,
          }))
        : [];

  if ((params.triggerIncomingCall || shouldRingMidCallUpdate) && recipientsToRing.length > 0) {
    state.callId = `gm-${crypto.randomUUID()}`;
    state.status = "calling";
    state.callerUserId = params.actorUserId;
    state.callerName = params.actorName;
    state.callerUsername = params.actorUsername;
    if (params.targetMode) {
      state.targetMode = params.targetMode;
    }
    state.startedAt = now;
    state.endedAt = null;
    state.recipients = recipientsToRing.map((person) => ({
      userId: person.userId,
      username: person.username,
      displayName: person.displayName,
      status: "ringing" as const,
      notifiedAt: now,
      respondedAt: null,
    }));
  } else if (state.status === "ended") {
    state.status = "upcoming";
    state.callId = null;
    state.recipients = [];
    state.startedAt = null;
    state.endedAt = null;
  }

  state.updatedAt = now;
  persistState(state);
  return toGoogleMeetSnapshotForUser(state, { userId: params.actorUserId, isAdmin: true });
}

export function startGoogleMeetCallRecord(params: {
  callerUserId: string;
  callerName: string;
  callerUsername: string;
  isAdmin: boolean;
  targetMode: GoogleMeetTargetMode;
  recipients: MeetInviteeInput[];
  meetUrl?: string | undefined;
  title?: string | undefined;
}): GoogleMeetSessionSnapshot {
  if (!params.isAdmin) {
    throw new Error("Only administrators can start a Google Meet call.");
  }

  const state = getState();
  if (params.meetUrl !== undefined && params.meetUrl.trim()) {
    const checked = validateGoogleMeetUrl(params.meetUrl);
    if (!checked.ok) throw new Error(checked.error);
    state.meetUrl = checked.url;
  }
  if (!state.meetUrl) {
    throw new Error("Save a Google Meet link first before starting a call.");
  }
  if (params.title !== undefined) {
    state.title = normalizeGoogleMeetTitle(params.title);
  }

  const deduped = deduplicateInvitees(params.recipients, params.callerUserId);
  if (deduped.length === 0) {
    throw new Error(
      params.targetMode === "all"
        ? "No other active team members are available to call."
        : "Select at least one active user to start the call.",
    );
  }

  const now = new Date().toISOString();
  state.callId = `gm-${crypto.randomUUID()}`;
  state.status = "calling";
  state.callerUserId = params.callerUserId;
  state.callerName = params.callerName;
  state.callerUsername = params.callerUsername;
  state.targetMode = params.targetMode;
  state.startedAt = now;
  state.endedAt = null;
  state.updatedAt = now;
  state.recipients = deduped.map((person) => ({
    userId: person.userId,
    username: person.username,
    displayName: person.displayName,
    status: "ringing" as const,
    notifiedAt: now,
    respondedAt: null,
  }));

  persistState(state);
  return toGoogleMeetSnapshotForUser(state, { userId: params.callerUserId, isAdmin: true });
}

export function respondToGoogleMeetCallRecord(params: {
  callId: string;
  userId: string;
  isAdmin: boolean;
  response: Exclude<GoogleMeetParticipantResponse, "ringing">;
}): GoogleMeetSessionSnapshot {
  const state = getState();
  if (!state.callId || state.callId !== params.callId) {
    throw new Error("This Google Meet call is no longer active.");
  }
  if (state.status === "ended") {
    throw new Error("This Google Meet call has already ended.");
  }

  const recipient = state.recipients.find((r) => r.userId === params.userId);
  if (!recipient) {
    throw new Error("You were not invited to this Google Meet call.");
  }

  // Idempotent: if already accepted/rejected, return current snapshot without duplicating events.
  if (recipient.status === params.response) {
    return toGoogleMeetSnapshotForUser(state, {
      userId: params.userId,
      isAdmin: params.isAdmin,
    });
  }

  const now = new Date().toISOString();
  recipient.status = params.response;
  recipient.respondedAt = now;
  if (params.response === "accepted" && state.status === "calling") {
    state.status = "live";
  }
  state.updatedAt = now;
  persistState(state);

  return toGoogleMeetSnapshotForUser(state, {
    userId: params.userId,
    isAdmin: params.isAdmin,
  });
}

export function updateGoogleMeetStatusRecord(params: {
  status: Extract<GoogleMeetCallStatus, "upcoming" | "live" | "ended">;
  actorUserId: string;
  isAdmin: boolean;
}): GoogleMeetSessionSnapshot {
  if (!params.isAdmin) {
    throw new Error("Only administrators can update Google Meet call status.");
  }

  const state = getState();
  const now = new Date().toISOString();

  if (params.status === "ended") {
    state.status = "ended";
    state.endedAt = now;
    state.updatedAt = now;
    persistState(state);
    return toGoogleMeetSnapshotForUser(state, { userId: params.actorUserId, isAdmin: true });
  }

  if (params.status === "upcoming") {
    state.status = "upcoming";
    state.callId = null;
    state.recipients = [];
    state.startedAt = null;
    state.endedAt = null;
    state.updatedAt = now;
    persistState(state);
    return toGoogleMeetSnapshotForUser(state, { userId: params.actorUserId, isAdmin: true });
  }

  // Mark live
  if (!state.meetUrl) {
    throw new Error("Save a Google Meet link before marking the session live.");
  }
  state.status = "live";
  if (!state.startedAt) {
    state.startedAt = now;
  }
  state.endedAt = null;
  state.updatedAt = now;
  persistState(state);
  return toGoogleMeetSnapshotForUser(state, { userId: params.actorUserId, isAdmin: true });
}
