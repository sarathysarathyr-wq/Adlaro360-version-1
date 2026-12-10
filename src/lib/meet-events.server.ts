import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { createMockSupabaseClient } from "@/integrations/supabase/mock-client";
import { decodeMockJwt, getMockStore } from "@/integrations/supabase/mock-store";
import { isMockDatabaseAllowed } from "@/integrations/supabase/config";
import { selectUserProfile } from "@/lib/profile-query";

export type MeetRealtimeEventKind =
  | "meet-invite"
  | "meet-invite-responded"
  | "meet-room-ended"
  | "google-meet-calling"
  | "google-meet-updated"
  | "google-meet-responded"
  | "google-meet-ended";

export interface MeetServerRealtimeEvent {
  eventId: string;
  kind: MeetRealtimeEventKind;
  targetUserIds: string[] | "all";
  actorUserId: string;
  roomId?: string;
  callId?: string;
  ts: number;
}

type GlobalWithMeetEvents = typeof globalThis & {
  __matchqaMeetEventBus?: EventEmitter;
};

const MEET_BUS_EVENT = "meet:realtime";
const SSE_KEEPALIVE_MS = 20_000;

function getEventBus(): EventEmitter {
  const g = globalThis as GlobalWithMeetEvents;
  if (!g.__matchqaMeetEventBus) {
    const bus = new EventEmitter();
    bus.setMaxListeners(500);
    g.__matchqaMeetEventBus = bus;
  }
  return g.__matchqaMeetEventBus;
}

export function publishMeetRealtimeEvent(
  input: Omit<MeetServerRealtimeEvent, "eventId" | "ts"> & { eventId?: string; ts?: number },
): MeetServerRealtimeEvent {
  const event: MeetServerRealtimeEvent = {
    eventId: input.eventId ?? crypto.randomUUID(),
    kind: input.kind,
    targetUserIds:
      input.targetUserIds === "all"
        ? "all"
        : Array.from(new Set(input.targetUserIds.map((id) => id.trim()).filter(Boolean))),
    actorUserId: input.actorUserId,
    ...(input.roomId ? { roomId: input.roomId } : {}),
    ...(input.callId ? { callId: input.callId } : {}),
    ts: input.ts ?? Date.now(),
  };
  getEventBus().emit(MEET_BUS_EVENT, event);
  return event;
}

export function subscribeUserMeetRealtimeEvents(
  userId: string,
  onEvent: (event: MeetServerRealtimeEvent) => void,
): () => void {
  const bus = getEventBus();
  const handler = (event: MeetServerRealtimeEvent) => {
    if (event.targetUserIds === "all" || event.targetUserIds.includes(userId)) {
      onEvent(event);
    }
  };
  bus.on(MEET_BUS_EVENT, handler);
  return () => {
    bus.off(MEET_BUS_EVENT, handler);
  };
}

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (
      isNewSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

export async function verifyMeetStreamBearerToken(token: string): Promise<string | null> {
  const clean = token.trim();
  if (!clean || clean.split(".").length !== 3) return null;

  const SUPABASE_URL =
    typeof process !== "undefined"
      ? process.env["SUPABASE_URL"]?.trim() || process.env["VITE_SUPABASE_URL"]?.trim()
      : undefined;
  const SUPABASE_PUBLISHABLE_KEY =
    typeof process !== "undefined"
      ? process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
        process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim()
      : undefined;

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    if (!isMockDatabaseAllowed()) return null;
    const decoded = decodeMockJwt(clean);
    if (!decoded?.sub) return null;
    const mock = getMockStore();
    const user = mock.authUsers.find((u) => u.id === decoded.sub);
    if (!user) return null;
    const client = createMockSupabaseClient({ userId: decoded.sub });
    const { data: profile } = await selectUserProfile(client, decoded.sub);
    if (!profile || profile.is_active === false) return null;
    return decoded.sub;
  }

  try {
    const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      global: {
        fetch: createSupabaseFetch(SUPABASE_PUBLISHABLE_KEY),
        headers: {
          Authorization: `Bearer ${clean}`,
        },
      },
      auth: {
        storage: undefined,
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    const { data, error } = await supabase.auth.getClaims(clean);
    const userId = data?.claims?.sub;
    if (error || !userId) return null;

    const { data: profile } = await selectUserProfile(supabase, userId);
    if (!profile || profile.is_active === false) return null;
    return userId;
  } catch {
    return null;
  }
}

export async function handleMeetEventsStreamRequest(request: Request): Promise<Response> {
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const userId = await verifyMeetStreamBearerToken(token);
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const encoder = new TextEncoder();
  let cleanupStream = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const sendRaw = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanupStream();
        }
      };

      const unsub = subscribeUserMeetRealtimeEvents(userId, (event) => {
        sendRaw(`id: ${event.eventId}\nevent: meet\ndata: ${JSON.stringify(event)}\n\n`);
      });

      const keepAliveTimer = setInterval(() => {
        sendRaw(`: ping ${Date.now()}\n\n`);
      }, SSE_KEEPALIVE_MS);

      const onAbort = () => {
        cleanupStream();
      };

      cleanupStream = () => {
        if (closed) return;
        closed = true;
        clearInterval(keepAliveTimer);
        unsub();
        request.signal.removeEventListener("abort", onAbort);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      request.signal.addEventListener("abort", onAbort);
      sendRaw(`event: ready\ndata: ${JSON.stringify({ ok: true, userId })}\n\n`);
    },
    cancel() {
      cleanupStream();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export function __resetMeetEventsForTests(): void {
  const g = globalThis as GlobalWithMeetEvents;
  g.__matchqaMeetEventBus?.removeAllListeners();
}
