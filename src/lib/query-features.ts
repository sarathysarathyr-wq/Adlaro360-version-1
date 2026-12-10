import { supabase } from "@/integrations/supabase/client";
import type { VerificationChoice, VerificationResult } from "@/lib/verification";

export interface StatusEvent {
  id: string; screenshotId: string; choice: VerificationChoice; author: string;
  screenshotName: string; createdAt: string;
}
export interface QueryFeatures {
  statuses: Map<string, VerificationResult>;
  events: StatusEvent[];
}

export async function fetchQueryFeatures(screenshotIds: string[]): Promise<QueryFeatures> {
  const [statuses, events] = await Promise.all([
    screenshotIds.length ? supabase.from("qd_verifications").select("*").in("screenshot_id", screenshotIds) : Promise.resolve({ data: [], error: null }),
    supabase.from("qd_verification_events").select("id,screenshot_id,choice,actor_username,screenshot_name,created_at")
      .order("created_at", { ascending: false }).limit(300),
  ]);
  if (statuses.error || events.error) throw new Error("Could not load screenshot feedback.");
  return {
    statuses: new Map((statuses.data ?? []).map((s) => [s.screenshot_id, {
      choice: s.choice as VerificationChoice, author: s.actor_username, userId: s.actor_id, createdAt: s.updated_at, messageId: s.event_id,
    }])),
    events: (events.data ?? []).map((e) => ({ id: e.id, screenshotId: e.screenshot_id, choice: e.choice as VerificationChoice,
      author: e.actor_username, screenshotName: e.screenshot_name, createdAt: e.created_at })),
  };
}

export async function verifyScreenshot(screenshotId: string, choice: VerificationChoice, requestId: string) {
  const { data, error } = await supabase.rpc("qd_verify_screenshot", {
    p_screenshot_id: screenshotId, p_choice: choice, p_request_id: requestId,
  });
  if (error) throw new Error(error.code === "42501" ? "Only QC users can submit or update QC feedback." : "Could not update this screenshot. Please try again.");
  const row = data?.[0];
  if (!row) throw new Error("Screenshot not found.");
  return { changed: row.changed, eventId: row.event_id, status: {
    choice: row.choice as VerificationChoice, author: row.actor_username, createdAt: row.updated_at, messageId: row.event_id,
  } };
}

export async function fetchMessageById(id: string) {
  // Reuse the normal history projection and conversion for notification links outside recent history.
  const { searchQueryDeskMessageById } = await import("@/lib/queryDesk");
  return searchQueryDeskMessageById(id);
}