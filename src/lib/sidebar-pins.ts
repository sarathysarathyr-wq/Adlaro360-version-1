import { supabase } from "@/integrations/supabase/client";

export type MatchingQaPins = Record<string, boolean>;

function storageKey(userId: string): string {
  return `matchqa:matching-qa-pins:${userId}`;
}

export function isMatchingQaPinned(pins: MatchingQaPins, projectId: string): boolean {
  return pins[projectId] !== false;
}

export function normalizeMatchingQaPins(raw: unknown): MatchingQaPins {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result: MatchingQaPins = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key && typeof value === "boolean") {
      result[key] = value;
    }
  }
  return result;
}

export function readLocalMatchingQaPins(userId?: string): MatchingQaPins {
  if (!userId || typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return {};
    return normalizeMatchingQaPins(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeLocalMatchingQaPins(userId: string, pins: MatchingQaPins): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(pins));
  } catch {
    // ignore storage quota errors
  }
}

export async function loadUserMatchingQaPins(userId: string): Promise<MatchingQaPins> {
  const local = readLocalMatchingQaPins(userId);
  try {
    const { data } = await supabase.auth.getUser();
    if (data.user?.id === userId) {
      const metaPins = (data.user.user_metadata as Record<string, unknown> | undefined)?.["matching_qa_pins"];
      if (metaPins && typeof metaPins === "object") {
        const normalized = normalizeMatchingQaPins(metaPins);
        writeLocalMatchingQaPins(userId, normalized);
        return normalized;
      }
    }
  } catch {
    // fall back to local preference
  }
  return local;
}

export async function saveUserMatchingQaPins(userId: string, pins: MatchingQaPins): Promise<void> {
  if (!userId) return;
  const normalized = normalizeMatchingQaPins(pins);
  writeLocalMatchingQaPins(userId, normalized);
  try {
    await supabase.auth.updateUser({
      data: { matching_qa_pins: normalized },
    });
  } catch {
    // localStorage copy remains saved even if network update fails
  }
}
