import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { MatchStatusLabel } from "@/lib/types";

export interface MatchLogEntry {
  id: string;
  project_id: string | null;
  project_name: string | null;
  user_id: string | null;
  url1: string | null;
  url2: string | null;
  verdict: string | null;
  reason: string | null;
  created_at: string;
}

export function normalizeLogStatusLabel(verdict: string | null | undefined): MatchStatusLabel {
  if (verdict === "Correct") return "CORRECT MATCH";
  if (verdict === "Wrong") return "WRONG MATCH";
  return "UNABLE TO VERIFY";
}

export const matchLogsQuery = (enabled: boolean) =>
  queryOptions({
    queryKey: ["match_logs"],
    enabled,
    queryFn: async (): Promise<MatchLogEntry[]> => {
      const { data, error } = await supabase
        .from("match_logs")
        .select("id, project_id, project_name, user_id, url1, url2, verdict, reason, created_at")
        .order("created_at", { ascending: false })
        .limit(250);
      if (error) throw new Error("Could not load AI verification history.");
      return (data ?? []) as MatchLogEntry[];
    },
  });

export async function deleteMatchLog(id: string): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (userId) {
    const { data: isAdmin } = await supabase.rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Only administrators can delete verification history records.");
  }
  const { error } = await supabase.from("match_logs").delete().eq("id", id);
  if (error) throw new Error("Could not delete verification record.");
}
