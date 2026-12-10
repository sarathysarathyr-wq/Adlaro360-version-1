import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { selectUserProfile } from "@/lib/profile-query";
import {
  encodePinNoteMeta,
  MAX_PINNED_MESSAGES,
  MAX_PINNED_NOTE_LENGTH,
  normalizePinnedHeader,
  parsePinNoteMeta,
  PINNED_SCOPE_USER_ID,
  type PinnedQueryItem,
} from "@/lib/query-pins-rules";

interface ActiveActor {
  userId: string;
  username: string;
  displayName: string;
  isAdmin: boolean;
}

interface PinnedMessageRow {
  id: string;
  author_username: string;
  body: string;
  attachment_path: string | null;
  attachment_name: string | null;
  attachment_type: string | null;
  attachment_size: number | null;
  created_at: string;
}

async function requireActiveActor(
  admin: SupabaseClient<Database>,
  userId: string,
): Promise<ActiveActor> {
  const [{ data: roles, error: roleError }, { data: profile, error: profileError }] =
    await Promise.all([
      admin.from("user_roles").select("role").eq("user_id", userId),
      selectUserProfile(admin, userId),
    ]);

  if (
    roleError ||
    profileError ||
    !roles ||
    roles.length === 0 ||
    !profile ||
    profile.is_active === false
  ) {
    throw new Error("Only active team members can access pinned messages.");
  }

  const displayName = profile.full_name?.trim() || profile.username;
  return {
    userId,
    username: profile.username,
    displayName,
    isAdmin: roles.some((r) => r.role === "admin"),
  };
}

export async function listPinnedQueryItemsServer(
  admin: SupabaseClient<Database>,
  userId: string,
): Promise<PinnedQueryItem[]> {
  await requireActiveActor(admin, userId);

  const { data: pinRows, error: pinError } = await admin
    .from("qd_saved_items")
    .select("id, message_id, username, note, created_at")
    .eq("user_id", PINNED_SCOPE_USER_ID)
    .order("created_at", { ascending: true })
    .limit(MAX_PINNED_MESSAGES);

  if (pinError) throw new Error("Could not load pinned messages.");
  if (!pinRows || pinRows.length === 0) return [];

  const messageIds = pinRows.map((row) => row.message_id);
  const { data: msgRows, error: msgError } = await admin
    .from("qd_messages")
    .select(
      "id, author_username, body, attachment_path, attachment_name, attachment_type, attachment_size, created_at",
    )
    .in("id", messageIds);

  if (msgError) throw new Error("Could not load pinned message details.");

  const byId = new Map<string, PinnedMessageRow>(
    ((msgRows ?? []) as PinnedMessageRow[]).map((m) => [m.id, m]),
  );

  const items: PinnedQueryItem[] = [];
  for (const pin of pinRows) {
    const msg = byId.get(pin.message_id);
    if (!msg) continue;
    const meta = parsePinNoteMeta(pin.note, pin.username, pin.created_at);
    items.push({
      id: pin.id,
      messageId: pin.message_id,
      header: meta.header,
      author: msg.author_username,
      body: msg.body,
      attachment: msg.attachment_path
        ? {
            name: msg.attachment_name ?? "file",
            type: msg.attachment_type ?? "application/octet-stream",
            size: msg.attachment_size ?? 0,
          }
        : null,
      messageCreatedAt: msg.created_at,
      pinnedBy: meta.pinnedBy,
      pinnedById: meta.pinnedById,
      pinnedAt: meta.pinnedAt,
      kind: meta.kind,
    });
  }
  return items;
}

export async function pinQueryMessageServer(
  admin: SupabaseClient<Database>,
  userId: string,
  messageId: string,
  rawHeader = "",
): Promise<PinnedQueryItem[]> {
  const actor = await requireActiveActor(admin, userId);

  const { data: targetMsg, error: targetError } = await admin
    .from("qd_messages")
    .select("id")
    .eq("id", messageId)
    .maybeSingle();

  if (targetError || !targetMsg) {
    throw new Error("That message could not be found.");
  }

  const { data: existingPins, error: existingError } = await admin
    .from("qd_saved_items")
    .select("id, message_id")
    .eq("user_id", PINNED_SCOPE_USER_ID);

  if (existingError) throw new Error("Could not check existing pinned messages.");

  if ((existingPins ?? []).some((p) => p.message_id === messageId)) {
    return listPinnedQueryItemsServer(admin, userId);
  }

  if ((existingPins ?? []).length >= MAX_PINNED_MESSAGES) {
    throw new Error(
      `You can pin up to ${MAX_PINNED_MESSAGES} messages or notes. Unpin one to add another.`,
    );
  }

  const now = new Date().toISOString();
  const header = normalizePinnedHeader(rawHeader);
  const { error: insertError } = await admin.from("qd_saved_items").insert({
    message_id: messageId,
    user_id: PINNED_SCOPE_USER_ID,
    username: actor.username,
    note: encodePinNoteMeta({
      kind: "message",
      header,
      pinnedBy: actor.displayName,
      pinnedById: actor.userId,
      pinnedAt: now,
    }),
  });

  if (insertError) throw new Error("Could not pin this message.");
  return listPinnedQueryItemsServer(admin, userId);
}

export async function addPinnedQueryNoteServer(
  admin: SupabaseClient<Database>,
  userId: string,
  rawBody: string,
  rawHeader = "",
): Promise<{ items: PinnedQueryItem[]; messageId: string }> {
  const actor = await requireActiveActor(admin, userId);

  if (!rawBody.trim()) {
    throw new Error("Write a note to pin.");
  }
  if (rawBody.length > MAX_PINNED_NOTE_LENGTH) {
    throw new Error(`Pinned notes can be up to ${MAX_PINNED_NOTE_LENGTH} characters.`);
  }

  const { data: existingPins, error: existingError } = await admin
    .from("qd_saved_items")
    .select("id")
    .eq("user_id", PINNED_SCOPE_USER_ID);

  if (existingError) throw new Error("Could not check existing pinned messages.");
  if ((existingPins ?? []).length >= MAX_PINNED_MESSAGES) {
    throw new Error(
      `You can pin up to ${MAX_PINNED_MESSAGES} messages or notes. Unpin one to add another.`,
    );
  }

  const { data: createdMsg, error: msgError } = await admin
    .from("qd_messages")
    .insert({
      author_id: actor.userId,
      author_username: actor.username,
      body: rawBody,
      reply_to: null,
      attachment_path: null,
      attachment_name: null,
      attachment_type: null,
      attachment_size: null,
    })
    .select("id")
    .single();

  if (msgError || !createdMsg) {
    throw new Error("Could not save pinned note.");
  }

  const now = new Date().toISOString();
  const header = normalizePinnedHeader(rawHeader);
  const { error: pinError } = await admin.from("qd_saved_items").insert({
    message_id: createdMsg.id,
    user_id: PINNED_SCOPE_USER_ID,
    username: actor.username,
    note: encodePinNoteMeta({
      kind: "note",
      header,
      pinnedBy: actor.displayName,
      pinnedById: actor.userId,
      pinnedAt: now,
    }),
  });

  if (pinError) {
    await admin.from("qd_messages").delete().eq("id", createdMsg.id);
    throw new Error("Could not pin this note.");
  }

  const items = await listPinnedQueryItemsServer(admin, userId);
  return { items, messageId: createdMsg.id };
}

export async function updatePinnedQueryHeaderServer(
  admin: SupabaseClient<Database>,
  userId: string,
  messageId: string,
  rawHeader: string,
): Promise<PinnedQueryItem[]> {
  const actor = await requireActiveActor(admin, userId);

  const { data: pinRow, error: fetchError } = await admin
    .from("qd_saved_items")
    .select("id, message_id, username, note, created_at")
    .eq("user_id", PINNED_SCOPE_USER_ID)
    .eq("message_id", messageId)
    .maybeSingle();

  if (fetchError || !pinRow) {
    throw new Error("Pinned message not found.");
  }

  const meta = parsePinNoteMeta(pinRow.note, pinRow.username, pinRow.created_at);
  if (!actor.isAdmin && meta.pinnedById !== actor.userId) {
    throw new Error("You can only edit headers for messages you pinned, or ask an administrator.");
  }

  const { error: updateError } = await admin
    .from("qd_saved_items")
    .update({
      note: encodePinNoteMeta({
        kind: meta.kind,
        header: normalizePinnedHeader(rawHeader),
        pinnedBy: meta.pinnedBy,
        pinnedById: meta.pinnedById,
        pinnedAt: meta.pinnedAt,
      }),
    })
    .eq("user_id", PINNED_SCOPE_USER_ID)
    .eq("message_id", messageId);

  if (updateError) throw new Error("Could not update pinned header.");
  return listPinnedQueryItemsServer(admin, userId);
}

export async function unpinQueryMessageServer(
  admin: SupabaseClient<Database>,
  userId: string,
  messageId: string,
): Promise<PinnedQueryItem[]> {
  const actor = await requireActiveActor(admin, userId);

  const { data: pinRow, error: fetchError } = await admin
    .from("qd_saved_items")
    .select("id, message_id, username, note, created_at")
    .eq("user_id", PINNED_SCOPE_USER_ID)
    .eq("message_id", messageId)
    .maybeSingle();

  if (fetchError) throw new Error("Could not unpin this message.");
  if (!pinRow) return listPinnedQueryItemsServer(admin, userId);

  const meta = parsePinNoteMeta(pinRow.note, pinRow.username, pinRow.created_at);
  if (!actor.isAdmin && meta.pinnedById !== actor.userId) {
    throw new Error("You can only unpin messages you pinned, or ask an administrator.");
  }

  const { error: deleteError } = await admin
    .from("qd_saved_items")
    .delete()
    .eq("user_id", PINNED_SCOPE_USER_ID)
    .eq("message_id", messageId);

  if (deleteError) throw new Error("Could not unpin this message.");
  return listPinnedQueryItemsServer(admin, userId);
}
