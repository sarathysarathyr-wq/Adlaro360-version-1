import type { QueryDeskMessage } from "@/lib/queryDesk";
import { mentionedUserIds, type MentionMember } from "@/lib/query-features-rules";
import { displayBody } from "@/lib/verification";

export const QUERIES_POLL_INTERVAL_MS = 3000;
export const QUERIES_NOTIF_DISPLAY_MS = 6000;
export const QUERIES_MAX_VISIBLE_NOTIFS = 4;
const LAST_READ_KEY_PREFIX = "matchqa:qd-last-read:";
const MAX_SEEN_IDS = 2000;

export interface QueryNotificationItem {
  id: string;
  messageId: string;
  author: string;
  senderName: string;
  preview: string;
  createdAt: string;
  mentioned?: boolean;
}

const AVATAR_COLORS = [
  "#2563EB",
  "#15803D",
  "#B45309",
  "#0F766E",
  "#B91C1C",
  "#1D4ED8",
  "#9A3412",
  "#0E7490",
];

export function avatarColor(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] ?? "#2563EB";
}

export function initialsOf(name: string): string {
  const parts = name.split(/[\s._-]+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((p) => (p[0] ?? "").toUpperCase()).join("");
  return letters || name.slice(0, 1).toUpperCase() || "?";
}

export function isOwnQueryMessage(author: string, currentUsername: string): boolean {
  const a = author.trim().toLowerCase();
  const u = currentUsername.trim().toLowerCase();
  return Boolean(a && u && a === u);
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  if (maxLength <= 1) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

export function formatQueryMessagePreview(
  message: Pick<QueryDeskMessage, "body" | "attachment">,
  maxLength = 90,
): string {
  const cleanBody = displayBody(message.body).replace(/\s+/g, " ").trim();
  if (cleanBody) {
    return truncateText(cleanBody, maxLength);
  }
  if (message.attachment) {
    if (message.attachment.type.startsWith("image/")) {
      return message.attachment.name
        ? truncateText(`Sent a screenshot (${message.attachment.name})`, maxLength)
        : "Sent a screenshot";
    }
    return message.attachment.name
      ? truncateText(`Attachment: ${message.attachment.name}`, maxLength)
      : "Sent an attachment";
  }
  return "Sent a new message";
}

export function isUserMentionedInMessage(
  body: string,
  currentUsername: string,
  currentUserId?: string | undefined,
  team?: MentionMember[] | undefined,
): boolean {
  const members: MentionMember[] =
    team && team.length > 0
      ? team
      : currentUsername
        ? [{ id: currentUserId ?? currentUsername, username: currentUsername }]
        : [];
  if (members.length === 0) return false;
  const ids = mentionedUserIds(body, members);
  if (currentUserId && ids.includes(currentUserId)) return true;
  const normalized = currentUsername.trim().toLowerCase();
  return ids.some((id) => members.find((m) => m.id === id)?.username.trim().toLowerCase() === normalized);
}

export function buildQueryNotificationItem(
  message: QueryDeskMessage,
  opts: {
    currentUsername: string;
    currentUserId?: string | undefined;
    team?: MentionMember[] | undefined;
  },
): QueryNotificationItem {
  const mentioned = isUserMentionedInMessage(
    message.body,
    opts.currentUsername,
    opts.currentUserId,
    opts.team,
  );
  return {
    id: message.id,
    messageId: message.id,
    author: message.author,
    senderName: mentioned ? `${message.author} mentioned you` : message.author,
    preview: formatQueryMessagePreview(message),
    createdAt: message.createdAt,
    mentioned,
  };
}

export function latestQueryMessageTimestamp(
  messages: readonly Pick<QueryDeskMessage, "createdAt">[],
): string | null {
  let latestMs = -Infinity;
  let latestIso: string | null = null;
  for (const m of messages) {
    const ms = Date.parse(m.createdAt);
    if (Number.isFinite(ms)) {
      if (ms > latestMs) {
        latestMs = ms;
        latestIso = m.createdAt;
      }
    } else if (!latestIso || m.createdAt > latestIso) {
      latestIso = m.createdAt;
    }
  }
  return latestIso;
}

export function readQueriesLastReadAt(userId: string): string | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const val = window.localStorage.getItem(`${LAST_READ_KEY_PREFIX}${userId}`);
    return val && val.trim() ? val : null;
  } catch {
    return null;
  }
}

export function writeQueriesLastReadAt(userId: string, isoTimestamp: string): void {
  if (typeof window === "undefined" || !userId || !isoTimestamp) return;
  try {
    const existing = readQueriesLastReadAt(userId);
    if (existing) {
      const existingMs = Date.parse(existing);
      const nextMs = Date.parse(isoTimestamp);
      if (Number.isFinite(existingMs) && Number.isFinite(nextMs) && nextMs <= existingMs) {
        return;
      }
    }
    window.localStorage.setItem(`${LAST_READ_KEY_PREFIX}${userId}`, isoTimestamp);
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

export function countUnreadQueryMessages(
  messages: readonly Pick<QueryDeskMessage, "author" | "createdAt">[],
  currentUsername: string,
  lastReadAt: string | null,
): number {
  if (!lastReadAt) return 0;
  const lastReadMs = Date.parse(lastReadAt);
  let count = 0;
  for (const m of messages) {
    if (isOwnQueryMessage(m.author, currentUsername)) continue;
    const msgMs = Date.parse(m.createdAt);
    if (Number.isFinite(lastReadMs) && Number.isFinite(msgMs)) {
      if (msgMs > lastReadMs) count += 1;
    } else if (m.createdAt > lastReadAt) {
      count += 1;
    }
  }
  return count;
}

export function pruneSeenMessageIds(seenIds: Set<string>, latestIds: readonly string[]): void {
  if (seenIds.size <= MAX_SEEN_IDS) return;
  const keep = new Set(latestIds);
  for (const id of seenIds) {
    if (seenIds.size <= MAX_SEEN_IDS) break;
    if (!keep.has(id)) seenIds.delete(id);
  }
}

export function collectNewQueryNotifications(
  messages: readonly QueryDeskMessage[],
  seenIds: Set<string>,
  opts: {
    currentUsername: string;
    currentUserId?: string | undefined;
    team?: MentionMember[] | undefined;
    maxCount?: number | undefined;
  },
): QueryNotificationItem[] {
  const items: QueryNotificationItem[] = [];
  for (const m of messages) {
    if (seenIds.has(m.id)) continue;
    seenIds.add(m.id);
    if (isOwnQueryMessage(m.author, opts.currentUsername)) continue;
    items.push(buildQueryNotificationItem(m, opts));
  }
  pruneSeenMessageIds(
    seenIds,
    messages.map((m) => m.id),
  );
  const limit = opts.maxCount ?? QUERIES_MAX_VISIBLE_NOTIFS;
  return items.length > limit ? items.slice(-limit) : items;
}
