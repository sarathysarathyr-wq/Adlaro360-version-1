import type { QueryDeskAttachment } from "@/lib/queryDesk";
import { displayBody } from "@/lib/verification";

export const MAX_PINNED_MESSAGES = 4;
export const MAX_PINNED_HEADER_LENGTH = 80;
export const MAX_PINNED_NOTE_LENGTH = 4000;
export const PINNED_SCOPE_USER_ID = "00000000-0000-4000-8000-000000000001";

export type PinnedItemKind = "message" | "note";

export interface PinnedQueryItem {
  id: string;
  messageId: string;
  header: string;
  author: string;
  body: string;
  attachment: QueryDeskAttachment | null;
  messageCreatedAt: string;
  pinnedBy: string;
  pinnedById: string;
  pinnedAt: string;
  kind: PinnedItemKind;
}

interface EncodedPinMeta {
  k?: string;
  h?: string;
  by?: string;
  byId?: string;
  at?: string;
}

export function normalizePinnedHeader(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_PINNED_HEADER_LENGTH);
}

export function encodePinNoteMeta(meta: {
  kind: PinnedItemKind;
  header?: string;
  pinnedBy: string;
  pinnedById: string;
  pinnedAt: string;
}): string {
  const header = normalizePinnedHeader(meta.header);
  const payload: EncodedPinMeta = {
    k: meta.kind,
    ...(header ? { h: header } : {}),
    by: meta.pinnedBy.trim().slice(0, 60),
    byId: meta.pinnedById.trim().slice(0, 40),
    at: meta.pinnedAt.slice(0, 32),
  };
  const json = JSON.stringify(payload);
  if (json.length <= 500) return json;
  const trimmed: EncodedPinMeta = {
    k: meta.kind,
    by: payload.by?.slice(0, 32) ?? "",
    byId: payload.byId ?? "",
    at: payload.at ?? "",
  };
  return JSON.stringify(trimmed).slice(0, 500);
}

export function parsePinNoteMeta(
  raw: string | null | undefined,
  fallbackUsername = "",
  fallbackCreatedAt = "",
): {
  kind: PinnedItemKind;
  header: string;
  pinnedBy: string;
  pinnedById: string;
  pinnedAt: string;
} {
  if (typeof raw === "string" && raw.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as EncodedPinMeta;
      return {
        kind: parsed.k === "note" ? "note" : "message",
        header: normalizePinnedHeader(parsed.h),
        pinnedBy:
          typeof parsed.by === "string" && parsed.by.trim()
            ? parsed.by.trim()
            : fallbackUsername || "Team member",
        pinnedById: typeof parsed.byId === "string" ? parsed.byId.trim() : "",
        pinnedAt:
          typeof parsed.at === "string" && parsed.at.trim() ? parsed.at.trim() : fallbackCreatedAt,
      };
    } catch {
      // fall through to defaults
    }
  }
  return {
    kind: "message",
    header: "",
    pinnedBy: fallbackUsername || "Team member",
    pinnedById: "",
    pinnedAt: fallbackCreatedAt,
  };
}

export function canUserUnpinItem(
  item: Pick<PinnedQueryItem, "pinnedById">,
  currentUserId: string | undefined,
  isAdmin: boolean,
): boolean {
  if (isAdmin) return true;
  return Boolean(currentUserId && item.pinnedById && item.pinnedById === currentUserId);
}

export function pinnedItemTitle(item: Pick<PinnedQueryItem, "header" | "kind" | "author">): string {
  const cleanHeader = normalizePinnedHeader(item.header);
  if (cleanHeader) return cleanHeader;
  return item.kind === "note" ? `Note · ${item.author}` : `Message · ${item.author}`;
}

export function pinnedItemText(item: Pick<PinnedQueryItem, "body">): string {
  return displayBody(item.body);
}

export function pinnedItemSummaryText(item: Pick<PinnedQueryItem, "body" | "attachment">): string {
  const exact = pinnedItemText(item);
  if (exact) return exact;
  if (item.attachment) return item.attachment.name;
  return "Pinned message";
}
