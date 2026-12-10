// Pure rules for system (OS-level) push notifications. Shared by the browser
// and the server, so nothing here may touch window, process.env or the database.
import { displayBody } from "@/lib/verification";

export const PUSH_SERVICE_WORKER_URL = "/push-sw.js";
export const PUSH_ICON_URL = "/notification-icon.png";
export const PUSH_BADGE_URL = "/notification-badge.png";
export const PUSH_BODY_MAX_CHARS = 180;
/** Messages older than this never trigger alerts (stops replays of old messages). */
export const PUSH_MAX_MESSAGE_AGE_MS = 10 * 60 * 1000;

// ---------- base64url ----------
export function bytesToBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const norm = value.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(norm + "===".slice((norm.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- Allowed push services ----------
// Subscriptions are only accepted for real browser push services, so the
// server never posts to an arbitrary address someone typed in.
const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com", // Chrome, Edge (Android), Opera, Samsung Internet
  "android.googleapis.com",
  "push.services.mozilla.com", // Firefox
  "notify.windows.com", // Edge on Windows
  "push.apple.com", // Safari
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "") return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

// ---------- Notification content ----------
export interface PushMessageInput {
  id: string;
  author: string;
  body: string;
  isReply: boolean;
  attachmentName: string | null;
  attachmentType: string | null;
  createdAt: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  icon: string;
  badge: string;
  tag: string;
  url: string;
  timestamp: number;
  messageId: string;
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function buildQueryMessageNotification(m: PushMessageInput): PushNotificationPayload {
  const text = displayBody(m.body).trim();
  let body = text;
  if (!body && m.attachmentName) {
    body = m.attachmentType?.startsWith("image/") ? "📷 Sent a screenshot" : `📎 ${m.attachmentName}`;
  } else if (body && m.attachmentName) {
    body = `${m.attachmentType?.startsWith("image/") ? "📷" : "📎"} ${body}`;
  }
  const time = Date.parse(m.createdAt);
  return {
    title: m.isReply ? `${m.author} replied in Queries` : `${m.author} in Queries`,
    body: truncate(body || "New message", PUSH_BODY_MAX_CHARS),
    icon: PUSH_ICON_URL,
    badge: PUSH_BADGE_URL,
    tag: `qd-${m.id}`,
    url: `/queries?message=${encodeURIComponent(m.id)}`,
    timestamp: Number.isFinite(time) ? time : Date.now(),
    messageId: m.id,
  };
}

export function buildMeetInviteNotification(input: {
  roomId: string;
  roomName: string;
  hostName: string;
  invitedAt: string;
}): PushNotificationPayload {
  const time = Date.parse(input.invitedAt);
  return {
    title: `${input.hostName} started a meeting`,
    body: truncate(`Join "${input.roomName}" in Meet Space`, PUSH_BODY_MAX_CHARS),
    icon: PUSH_ICON_URL,
    badge: PUSH_BADGE_URL,
    tag: `meet-invite-${input.roomId}`,
    url: `/meet?room=${encodeURIComponent(input.roomId)}`,
    timestamp: Number.isFinite(time) ? time : Date.now(),
    messageId: input.roomId,
  };
}

/** Push-service "Topic" header: lets the service replace an undelivered duplicate (max 32 URL-safe chars). */
export function pushTopic(messageId: string): string {
  return messageId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
}

/** Everyone on the team except the sender, and nobody who has left the team. */
export function pickRecipients<T extends { user_id: string }>(
  subscriptions: T[],
  teamMemberIds: Iterable<string>,
  authorId: string,
): T[] {
  const team = new Set(teamMemberIds);
  return subscriptions.filter((s) => s.user_id !== authorId && team.has(s.user_id));
}

export function isMessageFreshForPush(createdAt: string, now = Date.now()): boolean {
  const t = Date.parse(createdAt);
  return Number.isFinite(t) && now - t <= PUSH_MAX_MESSAGE_AGE_MS;
}

// ---------- Browser / platform support ----------
export type PushPlatform = "windows" | "android" | "ios" | "mac" | "linux" | "other";
export type PushSupportKind =
  | "supported" // system notifications can be turned on here
  | "iframe" // inside an embedded preview: must open in its own tab
  | "insecure" // not https
  | "ios-install" // iPhone/iPad: needs Add to Home Screen first
  | "unsupported"; // browser has no Push API

export interface PushEnvironment {
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  isSecureContext: boolean;
  inIframe: boolean;
  standalone: boolean;
  userAgent: string;
  maxTouchPoints: number;
}

export function detectPlatform(userAgent: string, maxTouchPoints = 0): PushPlatform {
  const ua = userAgent.toLowerCase();
  if (/android/.test(ua)) return "android";
  if (/iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && maxTouchPoints > 1)) return "ios";
  if (/windows/.test(ua)) return "windows";
  if (/macintosh|mac os x/.test(ua)) return "mac";
  if (/linux|cros/.test(ua)) return "linux";
  return "other";
}

export function detectPushSupport(env: PushEnvironment): { kind: PushSupportKind; platform: PushPlatform } {
  const platform = detectPlatform(env.userAgent, env.maxTouchPoints);
  if (env.inIframe) return { kind: "iframe", platform };
  if (!env.isSecureContext) return { kind: "insecure", platform };
  const full = env.hasServiceWorker && env.hasPushManager && env.hasNotification;
  if (platform === "ios" && !env.standalone) return { kind: "ios-install", platform };
  return { kind: full ? "supported" : "unsupported", platform };
}

/** Short, plain-language explanation shown when system notifications can't be used. */
export function pushFallbackMessage(kind: PushSupportKind, permission: NotificationPermission | "unsupported"): string {
  if (kind === "iframe") return "Open MatchQA in its own browser tab to turn on notifications.";
  if (kind === "insecure") return "Notifications need the secure (https) address of MatchQA.";
  if (kind === "ios-install") return "On iPhone or iPad, add MatchQA to your Home Screen first, then turn on notifications there.";
  if (kind === "unsupported") return "This browser can't show system notifications. You'll still see alerts inside MatchQA.";
  if (permission === "denied") {
    return "Notifications are blocked for this site. Allow them in your browser's site settings (the lock icon next to the address), then try again.";
  }
  return "";
}
