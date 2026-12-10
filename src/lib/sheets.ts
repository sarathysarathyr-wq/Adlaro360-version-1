import { useEffect } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { archiveDeletedRecords } from "@/lib/backup.functions";

export interface Sheet {
  id: string;
  name: string;
  url: string;
  description: string;
  created_at: string;
  updated_at: string;
}

const SHEETS_UPDATED_EVENT = "matchqa:sheets-updated";
const SHEETS_CHANNEL_NAME = "matchqa-sheets";

export function notifySheetsUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SHEETS_UPDATED_EVENT));
  }
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const bc = new BroadcastChannel(SHEETS_CHANNEL_NAME);
      bc.postMessage({ type: "updated" });
      bc.close();
    } catch {
      // Ignore BroadcastChannel errors in restricted contexts
    }
  }
}

export const sheetsQuery = () =>
  queryOptions({
    queryKey: ["sheets"],
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
    queryFn: async (): Promise<Sheet[]> => {
      const { data, error } = await supabase
        .from("sheets")
        .select("id, name, url, description, created_at, updated_at")
        .order("created_at", { ascending: false });
      if (error) throw new Error("Could not load sheets.");
      return data ?? [];
    },
  });

export async function saveSheet(
  id: string | null,
  values: { name: string; url: string; description: string },
): Promise<void> {
  const { error } = id
    ? await supabase.from("sheets").update(values).eq("id", id)
    : await supabase.from("sheets").insert(values);
  if (error) throw new Error("Could not save the sheet.");
  notifySheetsUpdated();
}

export async function deleteSheet(id: string): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (userId) {
    const { data: isAdmin } = await supabase.rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Only administrators can remove sheets.");
  }
  try {
    await archiveDeletedRecords({ data: { entityType: "sheet", ids: [id] } });
  } catch {
    // Best-effort recovery archive before confirmed Admin deletion.
  }
  const { error } = await supabase.from("sheets").delete().eq("id", id);
  if (error) throw new Error("Could not remove the sheet.");
  notifySheetsUpdated();
}

/** Refreshes the sheets list globally as soon as an admin adds, edits or removes one. */
export function useLiveSheets() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["sheets"] });
    };

    const channel = supabase
      .channel(`sheets-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "sheets" }, refresh)
      .subscribe();

    if (typeof window !== "undefined") {
      window.addEventListener(SHEETS_UPDATED_EVENT, refresh);
    }

    const onVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        refresh();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        bc = new BroadcastChannel(SHEETS_CHANNEL_NAME);
        bc.addEventListener("message", refresh);
      } catch {
        bc = null;
      }
    }

    return () => {
      void supabase.removeChannel(channel);
      if (typeof window !== "undefined") {
        window.removeEventListener(SHEETS_UPDATED_EVENT, refresh);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      if (bc) {
        bc.removeEventListener("message", refresh);
        bc.close();
      }
    };
  }, [queryClient]);
}
