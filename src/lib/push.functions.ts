import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  bytesToBase64Url,
  buildQueryMessageNotification,
  isAllowedPushEndpoint,
  isMessageFreshForPush,
  pickRecipients,
  pushTopic,
} from "@/lib/push-rules";
import { buildStatusNotification, mentionedUserIds } from "@/lib/query-features-rules";
import type { VerificationChoice } from "@/lib/verification";

const PUSH_SUBJECT = "mailto:alerts@matchqa.app";
const PUSH_TTL_SECONDS = 24 * 3600;

declare global {
  var __matchqaVapidFallbackSeed: string | undefined;
}

function readSeed(): string {
  const configured =
    typeof process !== "undefined" ? process.env["WEB_PUSH_VAPID_SEED"]?.trim() : undefined;
  if (configured) return configured;
  if (!globalThis.__matchqaVapidFallbackSeed) {
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    globalThis.__matchqaVapidFallbackSeed = Array.from(bytes, (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  }
  return globalThis.__matchqaVapidFallbackSeed;
}

async function requireTeamMember(supabase: SupabaseClient<Database>, userId: string) {
  const { data } = await supabase.from("user_roles").select("role").eq("user_id", userId).limit(1);
  if (!data || data.length === 0)
    throw new Error("Your account isn't part of this MatchQA workspace.");
}

/** Public VAPID key the browser needs to create a push subscription. */
export const getPushPublicKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { vapidKeysFromSeed } = await import("@/lib/push/web-push.server");
    const keys = await vapidKeysFromSeed(readSeed());
    return { publicKey: bytesToBase64Url(keys.publicKey) };
  });

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2000),
  p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/),
  auth: z.string().regex(/^[A-Za-z0-9_-]{16,30}$/),
  userAgent: z.string().max(300).optional(),
});

/** Saves (or re-assigns to the signed-in person) this device's push subscription. */
export const savePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => subscriptionSchema.parse(input))
  .handler(async ({ data, context }) => {
    if (!isAllowedPushEndpoint(data.endpoint))
      throw new Error("This browser's notification service isn't supported.");
    await requireTeamMember(context.supabase, context.userId);
    const { hasSupabaseAdminKey, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    if (!hasSupabaseAdminKey()) {
      return { ok: false };
    }
    const { error } = await supabaseAdmin.from("push_subscriptions").upsert(
      {
        endpoint: data.endpoint,
        p256dh: data.p256dh,
        auth: data.auth,
        user_id: context.userId,
        user_agent: data.userAgent ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "endpoint" },
    );
    if (error) throw new Error("Could not turn on notifications. Please try again.");
    return { ok: true };
  });

/** Forgets this device for the signed-in person (turn off, or sign out). */
export const removePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ endpoint: z.string().max(2000) }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("push_subscriptions")
      .delete()
      .eq("endpoint", data.endpoint)
      .eq("user_id", context.userId);
    if (error) throw new Error("Could not turn off notifications.");
    return { ok: true };
  });

/**
 * Sends system notifications for a Queries message the caller just posted.
 * Each message alerts at most once (recorded in push_message_deliveries).
 */
export const notifyNewQueryMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ messageId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: message } = await context.supabase
      .from("qd_messages")
      .select(
        "id, author_id, author_username, body, reply_to, attachment_name, attachment_type, created_at",
      )
      .eq("id", data.messageId)
      .maybeSingle();
    if (!message) return { sent: 0, skipped: "not-found" as const };
    if (message.author_id !== context.userId) throw new Error("Forbidden");
    if (!isMessageFreshForPush(message.created_at)) return { sent: 0, skipped: "too-old" as const };

    const { hasSupabaseAdminKey, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    if (!hasSupabaseAdminKey()) return { sent: 0 };
    const { error: claimError } = await supabaseAdmin
      .from("push_message_deliveries")
      .insert({ message_id: message.id });
    if (claimError) return { sent: 0, skipped: "duplicate" as const };

    const [{ data: roles }, { data: subs }, { data: profiles }] = await Promise.all([
      supabaseAdmin.from("user_roles").select("user_id"),
      supabaseAdmin
        .from("push_subscriptions")
        .select("id, user_id, endpoint, p256dh, auth")
        .neq("user_id", message.author_id),
      supabaseAdmin.from("profiles").select("id, username"),
    ]);
    const recipients = pickRecipients(
      subs ?? [],
      (roles ?? []).map((r) => r.user_id),
      message.author_id,
    ).filter((s) => isAllowedPushEndpoint(s.endpoint));
    if (recipients.length === 0) return { sent: 0 };

    const mentions = new Set(mentionedUserIds(message.body, profiles ?? []));
    const notification = buildQueryMessageNotification({
      id: message.id,
      author: message.author_username,
      body: message.body,
      isReply: !!message.reply_to,
      attachmentName: message.attachment_name,
      attachmentType: message.attachment_type,
      createdAt: message.created_at,
    });
    const { sendWebPush, vapidKeysFromSeed } = await import("@/lib/push/web-push.server");
    const keys = await vapidKeysFromSeed(readSeed());
    const topic = pushTopic(message.id);

    const results = await Promise.allSettled(
      recipients.map((s) =>
        sendWebPush(
          s,
          JSON.stringify({
            ...notification,
            title: mentions.has(s.user_id)
              ? `${message.author_username} mentioned you in Queries`
              : notification.title,
          }),
          keys,
          { subject: PUSH_SUBJECT, ttlSeconds: PUSH_TTL_SECONDS, topic },
        ),
      ),
    );
    const goneIds: string[] = [];
    let sent = 0;
    results.forEach((r, i) => {
      if (r.status === "fulfilled") {
        if (r.value.status >= 200 && r.value.status < 300) sent++;
        else if (r.value.gone && recipients[i]) goneIds.push(recipients[i].id);
        else console.error(`[push] delivery failed with status ${r.value.status}`);
      } else {
        console.error("[push] delivery error", r.reason);
      }
    });
    if (goneIds.length > 0)
      await supabaseAdmin.from("push_subscriptions").delete().in("id", goneIds);
    return { sent, removed: goneIds.length };
  });

/** One status event, one dispatch claim. No chat message is created. */
export const notifyScreenshotStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ eventId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requireTeamMember(context.supabase, context.userId);
    const { data: event } = await context.supabase
      .from("qd_verification_events")
      .select("id,screenshot_id,choice,actor_id,actor_username,screenshot_name,created_at")
      .eq("id", data.eventId)
      .maybeSingle();
    if (!event) return { sent: 0 };
    if (event.actor_id !== context.userId) throw new Error("Forbidden");
    if (!isMessageFreshForPush(event.created_at)) return { sent: 0 };
    const { hasSupabaseAdminKey, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    if (!hasSupabaseAdminKey()) return { sent: 0 };
    const { data: claim, error } = await supabaseAdmin
      .from("qd_verification_events")
      .update({ push_claimed_at: new Date().toISOString() })
      .eq("id", event.id)
      .is("push_claimed_at", null)
      .select("id");
    if (error) throw new Error("Could not send the screenshot notification.");
    if (!claim?.length) return { sent: 0 };
    const [{ data: roles }, { data: subs }] = await Promise.all([
      supabaseAdmin.from("user_roles").select("user_id"),
      supabaseAdmin
        .from("push_subscriptions")
        .select("id,user_id,endpoint,p256dh,auth")
        .neq("user_id", context.userId),
    ]);
    const recipients = pickRecipients(
      subs ?? [],
      (roles ?? []).map((r) => r.user_id),
      context.userId,
    ).filter((s) => isAllowedPushEndpoint(s.endpoint));
    if (!recipients.length) return { sent: 0 };
    const payload = JSON.stringify(
      buildStatusNotification({
        id: event.id,
        screenshotId: event.screenshot_id,
        choice: event.choice as VerificationChoice,
        author: event.actor_username,
        screenshotName: event.screenshot_name,
        createdAt: event.created_at,
      }),
    );
    const { sendWebPush, vapidKeysFromSeed } = await import("@/lib/push/web-push.server");
    const keys = await vapidKeysFromSeed(readSeed());
    const results = await Promise.allSettled(
      recipients.map((s) =>
        sendWebPush(s, payload, keys, {
          subject: PUSH_SUBJECT,
          ttlSeconds: PUSH_TTL_SECONDS,
          topic: pushTopic(event.id),
        }),
      ),
    );
    const gone: string[] = [];
    let sent = 0;
    results.forEach((r, index) => {
      if (r.status === "fulfilled") {
        if (r.value.status >= 200 && r.value.status < 300) sent++;
        else if (r.value.gone && recipients[index]) gone.push(recipients[index].id);
        else console.error("[push] screenshot delivery failed", r.value.status);
      } else console.error("[push] screenshot delivery error", r.reason);
    });
    if (gone.length) await supabaseAdmin.from("push_subscriptions").delete().in("id", gone);
    return { sent };
  });

export async function dispatchMeetInvitePush(params: {
  roomId: string;
  roomName: string;
  hostUserId: string;
  hostName: string;
  invitedAt: string;
  inviteeUserIds: string[];
}): Promise<{ sent: number }> {
  if (params.inviteeUserIds.length === 0) return { sent: 0 };
  const seed = readSeed();

  const targetIds = Array.from(
    new Set(params.inviteeUserIds.filter((id) => id !== params.hostUserId)),
  );
  if (targetIds.length === 0) return { sent: 0 };

  try {
    const [
      { hasSupabaseAdminKey, supabaseAdmin },
      { buildMeetInviteNotification },
      { sendWebPush, vapidKeysFromSeed },
    ] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/lib/push-rules"),
      import("@/lib/push/web-push.server"),
    ]);
    if (!hasSupabaseAdminKey()) return { sent: 0 };

    const [{ data: roles }, { data: subs }] = await Promise.all([
      supabaseAdmin.from("user_roles").select("user_id").in("user_id", targetIds),
      supabaseAdmin
        .from("push_subscriptions")
        .select("id, user_id, endpoint, p256dh, auth")
        .in("user_id", targetIds),
    ]);

    const recipients = pickRecipients(
      subs ?? [],
      (roles ?? []).map((r) => r.user_id),
      params.hostUserId,
    ).filter((s) => isAllowedPushEndpoint(s.endpoint));
    if (recipients.length === 0) return { sent: 0 };

    const notification = buildMeetInviteNotification({
      roomId: params.roomId,
      roomName: params.roomName,
      hostName: params.hostName,
      invitedAt: params.invitedAt,
    });
    const keys = await vapidKeysFromSeed(seed);
    const topic = pushTopic(`meet-${params.roomId}`);
    const payload = JSON.stringify(notification);

    const results = await Promise.allSettled(
      recipients.map((s) =>
        sendWebPush(s, payload, keys, {
          subject: PUSH_SUBJECT,
          ttlSeconds: 300,
          topic,
        }),
      ),
    );

    const goneIds: string[] = [];
    let sent = 0;
    results.forEach((r, i) => {
      if (r.status === "fulfilled") {
        if (r.value.status >= 200 && r.value.status < 300) sent += 1;
        else if (r.value.gone && recipients[i]) goneIds.push(recipients[i].id);
      }
    });
    if (goneIds.length > 0) {
      await supabaseAdmin.from("push_subscriptions").delete().in("id", goneIds);
    }
    return { sent };
  } catch {
    return { sent: 0 };
  }
}
