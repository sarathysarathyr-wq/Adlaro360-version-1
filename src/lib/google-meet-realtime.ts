import { supabase } from "@/integrations/supabase/client";
import { validateGoogleMeetUrl } from "@/lib/meet-rules";

export const GOOGLE_MEET_CHANNEL = "matchqa-google-meet";
export const MEET_SPACE_CHANNEL = "matchqa-meet-realtime";
export const GOOGLE_MEET_WINDOW_EVENT = "matchqa:google-meet-updated";
export const MEET_SPACE_WINDOW_EVENT = "matchqa:meet-space-updated";

export interface MeetClientRealtimeMessage {
  eventId?: string;
  kind?: string;
  roomId?: string;
  callId?: string;
  dismissKey?: string;
  userId?: string;
  ts?: number;
}

const seenEventIds = new Set<string>();
const MAX_SEEN_EVENT_IDS = 300;

function rememberEventId(eventId: string | undefined): boolean {
  if (!eventId) return true;
  if (seenEventIds.has(eventId)) return false;
  seenEventIds.add(eventId);
  if (seenEventIds.size > MAX_SEEN_EVENT_IDS) {
    const first = seenEventIds.values().next().value;
    if (first) seenEventIds.delete(first);
  }
  return true;
}

export function broadcastGoogleMeetChange(detail?: {
  callId?: string;
  dismissKey?: string;
  userId?: string;
}): void {
  if (typeof window === "undefined") return;
  const msg: MeetClientRealtimeMessage = {
    kind: "google-meet",
    ...(detail?.callId ? { callId: detail.callId } : {}),
    ...(detail?.dismissKey ? { dismissKey: detail.dismissKey } : {}),
    ...(detail?.userId ? { userId: detail.userId } : {}),
    ts: Date.now(),
  };
  window.dispatchEvent(new CustomEvent(GOOGLE_MEET_WINDOW_EVENT, { detail: msg }));

  try {
    if (typeof BroadcastChannel !== "undefined") {
      const bc = new BroadcastChannel(GOOGLE_MEET_CHANNEL);
      bc.postMessage(msg);
      bc.close();
    }
  } catch {
    // BroadcastChannel may be unavailable in restricted contexts.
  }

  try {
    const channel = supabase.channel(GOOGLE_MEET_CHANNEL) as {
      send?: (payload: {
        type: string;
        event: string;
        payload: Record<string, unknown>;
      }) => Promise<unknown>;
    };
    if (typeof channel.send === "function") {
      void channel
        .send({ type: "broadcast", event: "changed", payload: { ...msg } })
        .catch(() => undefined);
    }
  } catch {
    // Offline/mock clients rely on SSE + BroadcastChannel + polling.
  }
}

export function broadcastMeetSpaceChange(detail?: {
  roomId?: string;
  dismissKey?: string;
  userId?: string;
}): void {
  if (typeof window === "undefined") return;
  const msg: MeetClientRealtimeMessage = {
    kind: "meet-space",
    ...(detail?.roomId ? { roomId: detail.roomId } : {}),
    ...(detail?.dismissKey ? { dismissKey: detail.dismissKey } : {}),
    ...(detail?.userId ? { userId: detail.userId } : {}),
    ts: Date.now(),
  };
  window.dispatchEvent(new CustomEvent(MEET_SPACE_WINDOW_EVENT, { detail: msg }));

  try {
    if (typeof BroadcastChannel !== "undefined") {
      const bc = new BroadcastChannel(MEET_SPACE_CHANNEL);
      bc.postMessage(msg);
      bc.close();
    }
  } catch {
    // ignore
  }
}

export function subscribeGoogleMeetChanges(
  onChanged: (msg?: MeetClientRealtimeMessage) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;

  const onWindowEvent = (ev: Event) => {
    const custom = ev as CustomEvent<MeetClientRealtimeMessage | undefined>;
    onChanged(custom.detail);
  };
  window.addEventListener(GOOGLE_MEET_WINDOW_EVENT, onWindowEvent);

  let bc: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      bc = new BroadcastChannel(GOOGLE_MEET_CHANNEL);
      bc.onmessage = (ev) =>
        onChanged((ev.data ?? undefined) as MeetClientRealtimeMessage | undefined);
    }
  } catch {
    bc = null;
  }

  let channel: { unsubscribe?: () => Promise<unknown> } | null = null;
  try {
    const ch = supabase
      .channel(GOOGLE_MEET_CHANNEL)
      .on("broadcast", { event: "changed" }, () => onChanged());
    ch.subscribe();
    channel = ch;
  } catch {
    channel = null;
  }

  return () => {
    window.removeEventListener(GOOGLE_MEET_WINDOW_EVENT, onWindowEvent);
    try {
      bc?.close();
    } catch {
      // ignore
    }
    if (channel) {
      void supabase.removeChannel(channel as never);
    }
  };
}

/**
 * Opens an authenticated Server-Sent Events (`/api/meet-events`) stream plus cross-tab
 * `BroadcastChannel` listeners so all signed-in devices (laptop, desktop, other tabs)
 * receive incoming Meet Space and Google Meet calls immediately without duplicates.
 */
export function subscribeMeetRealtimeStream(
  userId: string,
  onEvent: (msg: MeetClientRealtimeMessage) => void,
): () => void {
  if (typeof window === "undefined" || !userId) return () => undefined;

  let disposed = false;
  let retryDelayMs = 1500;
  let retryTimer: number | null = null;
  let activeController: AbortController | null = null;

  const dispatchDeduped = (msg: MeetClientRealtimeMessage) => {
    if (disposed) return;
    if (!rememberEventId(msg.eventId)) return;
    onEvent(msg);
  };

  const unsubGoogle = subscribeGoogleMeetChanges((msg) => {
    dispatchDeduped(msg ?? { kind: "google-meet-updated", ts: Date.now() });
  });

  const onMeetWindow = (ev: Event) => {
    const custom = ev as CustomEvent<MeetClientRealtimeMessage | undefined>;
    dispatchDeduped(custom.detail ?? { kind: "meet-invite", ts: Date.now() });
  };
  window.addEventListener(MEET_SPACE_WINDOW_EVENT, onMeetWindow);

  let meetBc: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      meetBc = new BroadcastChannel(MEET_SPACE_CHANNEL);
      meetBc.onmessage = (ev) => {
        dispatchDeduped((ev.data as MeetClientRealtimeMessage) ?? { kind: "meet-invite" });
      };
    }
  } catch {
    meetBc = null;
  }

  const connectSse = async () => {
    if (disposed || typeof fetch !== "function") return;
    let token = "";
    try {
      const { data } = await supabase.auth.getSession();
      token = data.session?.access_token ?? "";
    } catch {
      token = "";
    }
    if (!token || disposed) return;

    const controller = new AbortController();
    activeController = controller;

    try {
      const res = await fetch("/api/meet-events", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "text/event-stream",
        },
        cache: "no-store",
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(`SSE HTTP ${res.status}`);
      }

      retryDelayMs = 1500;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (!disposed && !controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;

        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");

          let eventName = "message";
          const dataLines: string[] = [];
          for (const rawLine of frame.split(/\r?\n/)) {
            if (!rawLine || rawLine.startsWith(":")) continue;
            if (rawLine.startsWith("event:")) {
              eventName = rawLine.slice(6).trim();
            } else if (rawLine.startsWith("data:")) {
              dataLines.push(rawLine.slice(5).trim());
            }
          }

          if (eventName === "meet" && dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join("\n")) as MeetClientRealtimeMessage;
              dispatchDeduped(parsed);
            } catch {
              // ignore malformed SSE frame
            }
          }
        }
      }
    } catch {
      // Transient drop falls through to scheduled reconnect; polling continues seamlessly.
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
      if (!disposed) {
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          void connectSse();
        }, retryDelayMs);
        retryDelayMs = Math.min(retryDelayMs * 2, 10_000);
      }
    }
  };

  void connectSse();

  return () => {
    disposed = true;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    activeController?.abort();
    activeController = null;
    unsubGoogle();
    window.removeEventListener(MEET_SPACE_WINDOW_EVENT, onMeetWindow);
    try {
      meetBc?.close();
    } catch {
      // ignore
    }
  };
}

/**
 * Safely opens an already-validated official Google Meet URL in a new browser tab
 * without disrupting the existing website session. Uses a temporary `<a target="_blank">`
 * rather than `window.open` so popup blockers honor the user click gesture cleanly.
 */
export function openGoogleMeetSessionTab(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof document === "undefined") return false;
  const checked = validateGoogleMeetUrl(rawUrl);
  if (!checked.ok) return false;
  try {
    const anchor = document.createElement("a");
    anchor.href = checked.url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } catch {
    return false;
  }
}
