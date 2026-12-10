import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export interface CompatibleProfileRow {
  id: string;
  username: string;
  full_name: string;
  source_user_id: string | null;
  is_active: boolean;
}

type PostgrestLikeError = {
  code?: unknown;
  message?: unknown;
};

export function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as PostgrestLikeError;
  const code = typeof err.code === "string" ? err.code : "";
  const message = typeof err.message === "string" ? err.message : "";
  if (code === "42703" || code === "PGRST204") return true;
  return (
    /column\s+["\w.]+\s+does\s+not\s+exist/i.test(message) ||
    /could not find the '[^']+' column/i.test(message)
  );
}

function normalizeProfileRow(raw: {
  id: string;
  username: string;
  full_name?: string | null;
  source_user_id?: string | null;
  is_active?: boolean | null;
}): CompatibleProfileRow {
  return {
    id: raw.id,
    username: raw.username,
    full_name: typeof raw.full_name === "string" ? raw.full_name : "",
    source_user_id: typeof raw.source_user_id === "string" ? raw.source_user_id : null,
    is_active: raw.is_active !== false,
  };
}

export async function selectUserProfile(
  client: SupabaseClient<Database>,
  userId: string,
): Promise<{ data: CompatibleProfileRow | null; error: unknown }> {
  const fullRes = await client
    .from("profiles")
    .select("id, username, full_name, source_user_id, is_active")
    .eq("id", userId)
    .maybeSingle();

  if (!fullRes.error) {
    return {
      data: fullRes.data ? normalizeProfileRow(fullRes.data) : null,
      error: null,
    };
  }

  if (!isMissingColumnError(fullRes.error)) {
    return { data: null, error: fullRes.error };
  }

  const coreRes = await client
    .from("profiles")
    .select("id, username, source_user_id")
    .eq("id", userId)
    .maybeSingle();

  if (coreRes.error) {
    return { data: null, error: coreRes.error };
  }

  return {
    data: coreRes.data ? normalizeProfileRow(coreRes.data) : null,
    error: null,
  };
}

export async function selectAllProfiles(
  client: SupabaseClient<Database>,
): Promise<{ data: CompatibleProfileRow[]; error: unknown }> {
  const fullRes = await client
    .from("profiles")
    .select("id, username, full_name, source_user_id, is_active")
    .order("created_at");

  if (!fullRes.error) {
    return {
      data: (fullRes.data ?? []).map(normalizeProfileRow),
      error: null,
    };
  }

  if (!isMissingColumnError(fullRes.error)) {
    return { data: [], error: fullRes.error };
  }

  const coreRes = await client
    .from("profiles")
    .select("id, username, source_user_id")
    .order("created_at");

  if (coreRes.error) {
    return { data: [], error: coreRes.error };
  }

  return {
    data: (coreRes.data ?? []).map(normalizeProfileRow),
    error: null,
  };
}

export async function selectProfilesByIds(
  client: SupabaseClient<Database>,
  ids: string[],
): Promise<{ data: CompatibleProfileRow[]; error: unknown }> {
  if (ids.length === 0) return { data: [], error: null };

  const fullRes = await client
    .from("profiles")
    .select("id, username, full_name, source_user_id, is_active")
    .in("id", ids);

  if (!fullRes.error) {
    return {
      data: (fullRes.data ?? []).map(normalizeProfileRow),
      error: null,
    };
  }

  if (!isMissingColumnError(fullRes.error)) {
    return { data: [], error: fullRes.error };
  }

  const coreRes = await client
    .from("profiles")
    .select("id, username, source_user_id")
    .in("id", ids);

  if (coreRes.error) {
    return { data: [], error: coreRes.error };
  }

  return {
    data: (coreRes.data ?? []).map(normalizeProfileRow),
    error: null,
  };
}
