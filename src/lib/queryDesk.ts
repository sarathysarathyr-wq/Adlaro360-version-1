import { supabase } from "@/integrations/supabase/client";
import { archiveDeletedRecords } from "@/lib/backup.functions";
import { notifyNewQueryMessage } from "@/lib/push.functions";
import {
  buildDashboard,
  type QueryDeskDashboard,
  type ScreenshotLogRow,
  type StatsMessageRow,
} from "@/lib/queryDeskStats";

export type {
  QueryDeskDashboard,
  QueryDeskMemberStats,
  ScreenshotDayTotal,
  ScreenshotStats,
  ScreenshotUserTotal,
} from "@/lib/queryDeskStats";

const BUCKET = "query-desk-files";
export const QUERY_DESK_BODY_MAX_LENGTH = 4000;
const HISTORY_LIMIT = 300;
export const QUERY_DESK_HISTORY_LIMIT = HISTORY_LIMIT;
const SEARCH_LIMIT = 100;
const SEARCH_MAX_QUERY_LENGTH = 100;
const SIGNED_URL_SECONDS = 300;
const LOGO_SIGNED_URL_SECONDS = 3600;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_DELETE_BATCH = 500;
const ID_CHUNK = 100;
const PAGE_SIZE = 1000;

export const QUERY_DESK_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const QUERY_DESK_ALLOWED_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
export const QUERY_DESK_FILE_ACCEPT = QUERY_DESK_ALLOWED_TYPES.join(",");
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

export const QUERY_DESK_EMOJIS = [
  "\u{1F44D}",
  "\u{1F44E}",
  "\u{1F495}",
  "\u{1F606}",
  "\u{1F62E}",
  "\u{1F622}",
  "\u{1F44F}",
  "\u{1F525}",
  "\u{1F44C}",
  "\u{1F389}",
  "\u{1F600}",
  "\u{1F642}",
];

export interface QueryDeskAttachment {
  name: string;
  type: string;
  size: number;
}
export interface QueryDeskReactionGroup {
  emoji: string;
  usernames: string[];
}
export interface QueryDeskMessage {
  id: string;
  author: string;
  body: string;
  replyTo: string | null;
  attachment: QueryDeskAttachment | null;
  createdAt: string;
  reactions: QueryDeskReactionGroup[];
}

export class QueryDeskError extends Error {}

const COLUMNS =
  "id, author_username, body, reply_to, attachment_path, attachment_name, attachment_type, attachment_size, created_at";

interface MessageRow {
  id: string;
  author_username: string;
  body: string;
  reply_to: string | null;
  attachment_path: string | null;
  attachment_name: string | null;
  attachment_type: string | null;
  attachment_size: number | null;
  created_at: string;
  qd_reactions?: { username: string; emoji: string }[] | null;
}

function groupReactions(
  rows: { username: string; emoji: string }[] | null | undefined,
): QueryDeskReactionGroup[] {
  const groups = new Map<string, string[]>();
  for (const r of rows ?? []) {
    const list = groups.get(r.emoji) ?? [];
    list.push(r.username);
    groups.set(r.emoji, list);
  }
  return [...groups.entries()].map(([emoji, usernames]) => ({ emoji, usernames }));
}

function toMessage(row: MessageRow): QueryDeskMessage {
  return {
    id: row.id,
    author: row.author_username,
    body: row.body,
    replyTo: row.reply_to,
    attachment: row.attachment_path
      ? {
          name: row.attachment_name ?? "file",
          type: row.attachment_type ?? "application/octet-stream",
          size: row.attachment_size ?? 0,
        }
      : null,
    createdAt: row.created_at,
    reactions: groupReactions(row.qd_reactions),
  };
}

function fail(
  error: { message?: string } | null | undefined,
  fallback = "Something went wrong. Please try again.",
): never {
  const message = error?.message ?? "";
  if (/replied to no longer exists/i.test(message))
    throw new QueryDeskError("The message you replied to no longer exists.");
  if (/row-level security|permission denied/i.test(message)) {
    throw new QueryDeskError("You don't have permission to do that.");
  }
  throw new QueryDeskError(fallback);
}

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new QueryDeskError("Please sign in again.");
  return id;
}

function sanitizeFileName(name: string, fallback = "file"): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+/, "")
    .slice(0, 120);
  return cleaned || fallback;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function fetchQueryDeskMessages(): Promise<QueryDeskMessage[]> {
  const { data, error } = await supabase
    .from("qd_messages")
    .select(`${COLUMNS}, qd_reactions(username, emoji)`)
    .order("created_at", { ascending: false })
    .limit(HISTORY_LIMIT);
  if (error) fail(error, "Could not load messages.");
  return (data as MessageRow[]).reverse().map(toMessage);
}

export async function fetchOlderQueryDeskMessages(
  beforeCreatedAt: string,
): Promise<QueryDeskMessage[]> {
  const { data, error } = await supabase
    .from("qd_messages")
    .select(`${COLUMNS}, qd_reactions(username, emoji)`)
    .lt("created_at", beforeCreatedAt)
    .order("created_at", { ascending: false })
    .limit(HISTORY_LIMIT);
  if (error) fail(error, "Could not load older messages.");
  return (data as MessageRow[]).reverse().map(toMessage);
}

export async function searchQueryDeskMessageById(id: string): Promise<QueryDeskMessage | null> {
  const { data, error } = await supabase
    .from("qd_messages")
    .select(`${COLUMNS}, qd_reactions(username, emoji)`)
    .eq("id", id)
    .maybeSingle();
  if (error) fail(error, "Could not open this message.");
  return data ? toMessage(data as MessageRow) : null;
}

export async function searchQueryDeskMessages(query: string): Promise<QueryDeskMessage[]> {
  const term = query.trim();
  if (!term) return [];
  if (term.length > SEARCH_MAX_QUERY_LENGTH) {
    throw new QueryDeskError(`Search can be up to ${SEARCH_MAX_QUERY_LENGTH} characters.`);
  }
  const pattern = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const [byBody, byFile] = await Promise.all([
    supabase
      .from("qd_messages")
      .select(COLUMNS)
      .ilike("body", pattern)
      .order("created_at", { ascending: false })
      .limit(SEARCH_LIMIT),
    supabase
      .from("qd_messages")
      .select(COLUMNS)
      .ilike("attachment_name", pattern)
      .order("created_at", { ascending: false })
      .limit(SEARCH_LIMIT),
  ]);
  if (byBody.error) fail(byBody.error, "Search failed.");
  if (byFile.error) fail(byFile.error, "Search failed.");
  const merged = new Map<string, MessageRow>();
  for (const row of [...(byBody.data as MessageRow[]), ...(byFile.data as MessageRow[])])
    merged.set(row.id, row);
  return [...merged.values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, SEARCH_LIMIT)
    .map(toMessage);
}

export async function sendQueryDeskMessage(input: {
  body: string;
  replyTo: string | null;
  file: File | null;
}): Promise<QueryDeskMessage> {
  const body = input.body.trim();
  if (body.length > QUERY_DESK_BODY_MAX_LENGTH) {
    throw new QueryDeskError(`Messages can be up to ${QUERY_DESK_BODY_MAX_LENGTH} characters.`);
  }
  if (!body && !input.file) throw new QueryDeskError("Write a message or attach a file.");
  const userId = await currentUserId();

  let attachment: { path: string; name: string; type: string; size: number } | null = null;
  if (input.file) {
    const problem = validateQueryDeskFile(input.file);
    if (problem) throw new QueryDeskError(problem);
    const name = sanitizeFileName(input.file.name);
    const path = `${userId}/${crypto.randomUUID()}-${name}`;
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(path, input.file, { contentType: input.file.type, upsert: false });
    if (error) fail(error, "Could not upload the file.");
    attachment = { path, name, type: input.file.type, size: input.file.size };
  }

  const { data, error } = await supabase
    .from("qd_messages")
    .insert({
      author_id: userId,
      author_username: "",
      body,
      reply_to: input.replyTo || null,
      attachment_path: attachment?.path ?? null,
      attachment_name: attachment?.name ?? null,
      attachment_type: attachment?.type ?? null,
      attachment_size: attachment?.size ?? null,
    })
    .select(COLUMNS)
    .single();
  if (error || !data) {
    if (attachment) await supabase.storage.from(BUCKET).remove([attachment.path]);
    fail(error, "Could not send the message.");
  }
  const sent = toMessage(data as MessageRow);
  // System notifications for the rest of the team; never blocks or fails the send.
  void notifyNewQueryMessage({ data: { messageId: sent.id } }).catch((err) => {
    console.warn("[push] could not send notifications", err);
  });
  return sent;
}

export async function fetchQueryDeskFileUrl(messageId: string): Promise<string> {
  const { data, error } = await supabase
    .from("qd_messages")
    .select("attachment_path")
    .eq("id", messageId)
    .maybeSingle();
  if (error) fail(error);
  if (!data?.attachment_path) throw new QueryDeskError("File not found.");
  const { data: signed, error: signError } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(data.attachment_path, SIGNED_URL_SECONDS);
  if (signError || !signed?.signedUrl) fail(signError, "File not found.");
  return signed.signedUrl;
}

function validateEmoji(emoji: string): string {
  const trimmed = emoji.trim();
  if (!QUERY_DESK_EMOJIS.includes(trimmed))
    throw new QueryDeskError("This emoji is not available for reactions.");
  return trimmed;
}

export async function toggleQueryDeskReaction(messageId: string, emoji: string): Promise<void> {
  const userId = await currentUserId();
  const { error } = await supabase
    .from("qd_reactions")
    .upsert(
      { message_id: messageId, user_id: userId, emoji: validateEmoji(emoji) },
      { onConflict: "message_id,user_id,emoji", ignoreDuplicates: true },
    );
  if (error) fail(error, "That message could not be found.");
}

export async function removeQueryDeskReaction(messageId: string, emoji: string): Promise<void> {
  const userId = await currentUserId();
  const { error } = await supabase
    .from("qd_reactions")
    .delete()
    .eq("message_id", messageId)
    .eq("user_id", userId)
    .eq("emoji", validateEmoji(emoji));
  if (error) fail(error);
}

export async function saveQueryDeskItem(messageId: string, note = ""): Promise<void> {
  const userId = await currentUserId();
  const { error } = await supabase
    .from("qd_saved_items")
    .upsert(
      { message_id: messageId, user_id: userId, note: note.trim().slice(0, 500) },
      { onConflict: "message_id,user_id" },
    );
  if (error) fail(error, "That message could not be found.");
}

export async function unsaveQueryDeskItem(messageId: string): Promise<void> {
  const userId = await currentUserId();
  const { error } = await supabase
    .from("qd_saved_items")
    .delete()
    .eq("message_id", messageId)
    .eq("user_id", userId);
  if (error) fail(error);
}

async function assertCurrentUserIsAdmin(): Promise<void> {
  const userId = await currentUserId();
  const { data: isAdmin, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (error || !isAdmin) {
    throw new QueryDeskError("Only administrators can delete messages or files.");
  }
}

export async function deleteQueryDeskMessages(messageIds: string[]): Promise<{ deleted: number }> {
  if (messageIds.length === 0) throw new QueryDeskError("Select at least one message to delete.");
  if (messageIds.length > MAX_DELETE_BATCH) {
    throw new QueryDeskError(`You can delete up to ${MAX_DELETE_BATCH} messages at once.`);
  }
  await assertCurrentUserIsAdmin();

  for (const ids of chunk(messageIds, ID_CHUNK)) {
    try {
      await archiveDeletedRecords({ data: { entityType: "qd_message", ids } });
    } catch {
      // Best-effort archive snapshot should not block a confirmed Admin delete in test/legacy environments.
    }
    const { data: files, error: fetchError } = await supabase
      .from("qd_messages")
      .select("attachment_path")
      .in("id", ids)
      .not("attachment_path", "is", null);
    if (fetchError) fail(fetchError);
    const paths = (files ?? []).map((f) => f.attachment_path).filter((p): p is string => !!p);
    const { error } = await supabase.from("qd_messages").delete().in("id", ids);
    if (error) fail(error, "Only administrators can delete messages.");
    if (paths.length > 0) await supabase.storage.from(BUCKET).remove(paths);
  }
  return { deleted: messageIds.length };
}

export async function fetchQueryDeskLogo(): Promise<string | null> {
  const { data, error } = await supabase
    .from("qd_chat_logo")
    .select("storage_path")
    .eq("id", "current")
    .maybeSingle();
  if (error) fail(error);
  if (!data?.storage_path) return null;
  const { data: signed } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(data.storage_path, LOGO_SIGNED_URL_SECONDS);
  return signed?.signedUrl ?? null;
}

export async function uploadQueryDeskLogo(file: File): Promise<string> {
  if (file.size <= 0 || file.size > MAX_LOGO_BYTES)
    throw new QueryDeskError("Logo must be between 1 byte and 2 MB.");
  if (!LOGO_TYPES.includes(file.type))
    throw new QueryDeskError("Logo must be a PNG, JPEG, WebP, or GIF image.");
  const userId = await currentUserId();
  const { data: profile } = await supabase
    .from("profiles")
    .select("username")
    .eq("id", userId)
    .maybeSingle();

  const path = `logo/${crypto.randomUUID()}-${sanitizeFileName(file.name, "logo")}`;
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) fail(uploadError, "Only administrators can change the company logo.");

  const { data: existing } = await supabase
    .from("qd_chat_logo")
    .select("storage_path")
    .eq("id", "current")
    .maybeSingle();
  const { error } = await supabase.from("qd_chat_logo").upsert(
    {
      id: "current",
      storage_path: path,
      updated_by: profile?.username ?? "admin",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  );
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]);
    fail(error, "Only administrators can change the company logo.");
  }
  if (existing?.storage_path) await supabase.storage.from(BUCKET).remove([existing.storage_path]);

  const { data: signed, error: signError } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(path, LOGO_SIGNED_URL_SECONDS);
  if (signError || !signed?.signedUrl) fail(signError);
  return signed.signedUrl;
}

export async function deleteQueryDeskLogo(): Promise<void> {
  await assertCurrentUserIsAdmin();
  const { data: existing } = await supabase
    .from("qd_chat_logo")
    .select("storage_path")
    .eq("id", "current")
    .maybeSingle();
  if (!existing) throw new QueryDeskError("No logo to delete.");
  const { error } = await supabase.from("qd_chat_logo").delete().eq("id", "current");
  if (error) fail(error, "Only administrators can delete the company logo.");
  await supabase.storage.from(BUCKET).remove([existing.storage_path]);
}

async function fetchAll<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await load(from, from + PAGE_SIZE - 1);
    if (error) fail(error as { message?: string });
    out.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return out;
  }
}

export async function fetchQueryDeskDashboard(): Promise<QueryDeskDashboard> {
  const [rows, logs, verifiedRows, roles, profiles] = await Promise.all([
    fetchAll<StatsMessageRow>((a, b) =>
      supabase
        .from("qd_messages")
        .select("id, author_username, reply_to")
        .order("created_at")
        .range(a, b),
    ),
    fetchAll<ScreenshotLogRow>((a, b) =>
      supabase
        .from("qd_screenshot_logs")
        .select("upload_date, author_username")
        .order("upload_date", { ascending: false })
        .range(a, b),
    ),
    fetchAll<{ screenshot_id: string }>((a, b) =>
      supabase.from("qd_verifications").select("screenshot_id").order("screenshot_id").range(a, b),
    ).catch(() => []),
    supabase.from("user_roles").select("user_id, role"),
    supabase.from("profiles").select("id, username"),
  ]);
  const memberIds = new Set(
    (roles.data ?? []).filter((r) => r.role === "user" || r.role === "qc").map((r) => r.user_id),
  );
  const members = (profiles.data ?? []).filter((p) => memberIds.has(p.id)).map((p) => p.username);
  return buildDashboard(
    rows,
    members,
    logs,
    undefined,
    verifiedRows.map((v) => v.screenshot_id),
  );
}

export function validateQueryDeskFile(file: File): string | null {
  if (file.size <= 0 || file.size > QUERY_DESK_MAX_FILE_BYTES)
    return "Files must be between 1 byte and 10 MB.";
  if (!QUERY_DESK_ALLOWED_TYPES.includes(file.type)) {
    return "This file type is not allowed. Use an image, PDF, text, CSV, or Office document.";
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface ScreenshotRecord {
  id: string;
  author: string;
  name: string;
  path: string;
  createdAt: string;
  messageDeleted: boolean;
}

/** Admin-only (enforced by the database): every screenshot record stamped with this IST date. */
export async function fetchScreenshotRecords(date: string): Promise<ScreenshotRecord[]> {
  const rows = await fetchAll<{
    id: string;
    author_username: string;
    attachment_name: string;
    attachment_path: string;
    created_at: string;
    message_id: string | null;
  }>((a, b) =>
    supabase
      .from("qd_screenshot_logs")
      .select("id, author_username, attachment_name, attachment_path, created_at, message_id")
      .eq("upload_date", date)
      .order("created_at", { ascending: true })
      .range(a, b),
  );
  return rows.map((r) => ({
    id: r.id,
    author: r.author_username,
    name: r.attachment_name,
    path: r.attachment_path,
    createdAt: r.created_at,
    messageDeleted: !r.message_id,
  }));
}

export async function fetchScreenshotImageUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
  return data?.signedUrl ?? null;
}

/** Removes screenshot count records for one date. Only admins pass the database rule. */
export async function deleteScreenshotRecords(date: string): Promise<number> {
  await assertCurrentUserIsAdmin();
  try {
    await archiveDeletedRecords({ data: { entityType: "screenshot_logs", date } });
  } catch {
    // Best-effort archive snapshot before deletion.
  }
  const { data, error } = await supabase
    .from("qd_screenshot_logs")
    .delete()
    .eq("upload_date", date)
    .select("id");
  if (error) fail(error, "Only administrators can delete screenshot records.");
  return data?.length ?? 0;
}

export async function countScreenshotsOn(date: string): Promise<number> {
  const { count, error } = await supabase
    .from("qd_screenshot_logs")
    .select("id", { count: "exact", head: true })
    .eq("upload_date", date);
  if (error) fail(error);
  return count ?? 0;
}
