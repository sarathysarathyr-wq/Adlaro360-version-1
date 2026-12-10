import { useEffect } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json } from "@/integrations/supabase/types";
import {
  sortMonthlySummaries,
  validateAndSanitizeMonthlySummaryInput,
  type DailyProductionEntry,
  type MonthlySummaryInput,
  type MonthlySummaryRecord,
  type MonthlyTeamPercentageOverrides,
  type UserMonthlyMetric,
} from "@/lib/monthly-summary-rules";

const MONTHLY_UPDATED_EVENT = "matchqa:monthly-summaries-updated";
const MONTHLY_CHANNEL_NAME = "matchqa-monthly-summaries";

type MonthlySummaryRow = Database["public"]["Tables"]["monthly_summaries"]["Row"];

function asNonNegativeInt(val: unknown): number {
  const n = typeof val === "number" ? val : typeof val === "string" ? Number(val) : 0;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function asOptionalPct(val: unknown, max = 999.9): number | undefined {
  if (val === null || val === undefined || val === "") return undefined;
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(Math.min(max, Math.max(0, n)) * 10) / 10;
}

function asOptionalQualityPct(val: unknown, max = 100): number | undefined {
  if (val === null || val === undefined || val === "") return undefined;
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(Math.min(max, Math.max(0, n)) * 100) / 100;
}

function parseDailyProduction(raw: Json | unknown): DailyProductionEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: DailyProductionEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const date = typeof obj["date"] === "string" ? obj["date"].trim() : "";
    if (!date) continue;
    entries.push({
      date,
      produced: asNonNegativeInt(obj["produced"]),
      completed: asNonNegativeInt(obj["completed"]),
      notes: typeof obj["notes"] === "string" ? obj["notes"] : "",
    });
  }
  return entries.sort((a, b) => a.date.localeCompare(b.date));
}

function parseUserMetrics(raw: Json | unknown): UserMonthlyMetric[] {
  if (!Array.isArray(raw)) return [];
  const list: UserMonthlyMetric[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const username = typeof obj["username"] === "string" ? obj["username"].trim() : "";
    if (!username) continue;
    const displayName =
      typeof obj["displayName"] === "string" && obj["displayName"].trim()
        ? obj["displayName"].trim()
        : username;
    const userId =
      typeof obj["userId"] === "string" && obj["userId"].trim() ? obj["userId"].trim() : undefined;
    const productivityPercentage = asOptionalPct(obj["productivityPercentage"], 999.9);
    const minusPercentage = asOptionalPct(obj["minusPercentage"], 999.9);
    const overallQualityPercentage = asOptionalQualityPct(obj["overallQualityPercentage"], 100);
    const hideProductivity = obj["hideProductivity"] === true;
    const hideQuality = obj["hideQuality"] === true;
    list.push({
      ...(userId ? { userId } : {}),
      username,
      displayName,
      assigned: asNonNegativeInt(obj["assigned"]),
      produced: asNonNegativeInt(obj["produced"]),
      completed: asNonNegativeInt(obj["completed"]),
      qcChecked: asNonNegativeInt(obj["qcChecked"]),
      correctMatch: asNonNegativeInt(obj["correctMatch"]),
      wrongMatch: asNonNegativeInt(obj["wrongMatch"]),
      skipCount: asNonNegativeInt(obj["skipCount"]),
      qcErrors: asNonNegativeInt(obj["qcErrors"]),
      ...(productivityPercentage !== undefined ? { productivityPercentage } : {}),
      ...(minusPercentage !== undefined ? { minusPercentage } : {}),
      ...(overallQualityPercentage !== undefined ? { overallQualityPercentage } : {}),
      ...(hideProductivity ? { hideProductivity: true } : {}),
      ...(hideQuality ? { hideQuality: true } : {}),
    });
  }
  return list.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

const SHEET_NOTE_TAG =
  /\n?\[sheet_url:(https:\/\/docs\.google\.com\/spreadsheets\/d\/[^\]]+)\]\s*$/i;
const TEAM_KPIS_TAG = /\n?\[sheet_kpis:(\{[^\]\n]+\})\]/i;

function extractSheetMeta(
  rowSheetUrl: unknown,
  rawNotes: unknown,
): { sheetUrl: string; notes: string; teamPercentages?: MonthlyTeamPercentageOverrides } {
  let workingNotes = typeof rawNotes === "string" ? rawNotes : "";
  const directUrl = typeof rowSheetUrl === "string" ? rowSheetUrl.trim() : "";

  const urlMatch = SHEET_NOTE_TAG.exec(workingNotes);
  const tagUrl = urlMatch?.[1]?.trim() ?? "";
  if (urlMatch) {
    workingNotes = workingNotes.replace(SHEET_NOTE_TAG, "").trimEnd();
  }

  let teamPercentages: MonthlyTeamPercentageOverrides | undefined;
  const kpiMatch = TEAM_KPIS_TAG.exec(workingNotes);
  if (kpiMatch?.[1]) {
    try {
      const parsed = JSON.parse(kpiMatch[1]) as Record<string, unknown>;
      const p = asOptionalPct(parsed["prod"], 999.9);
      const pm = asOptionalPct(parsed["prodMinus"], 999.9);
      const q = asOptionalQualityPct(parsed["qual"], 100);
      const qm = asOptionalQualityPct(parsed["qualMinus"], 100);
      if (p !== undefined || pm !== undefined || q !== undefined || qm !== undefined) {
        teamPercentages = {
          ...(p !== undefined ? { overallProductionPercentage: p } : {}),
          ...(pm !== undefined ? { overallProductionMinusPercentage: pm } : {}),
          ...(q !== undefined ? { overallQualityPercentage: q } : {}),
          ...(qm !== undefined ? { overallQualityMinusPercentage: qm } : {}),
        };
      }
    } catch {
      // Ignore malformed tag
    }
    workingNotes = workingNotes.replace(TEAM_KPIS_TAG, "").trimEnd();
  }

  return {
    sheetUrl: directUrl || tagUrl,
    notes: workingNotes,
    ...(teamPercentages ? { teamPercentages } : {}),
  };
}

function encodeNotesWithTags(
  notes: string,
  teamPercentages?: MonthlyTeamPercentageOverrides,
  fallbackSheetUrl?: string,
): string {
  const parts: string[] = [];
  if (notes.trim()) parts.push(notes.trim());
  if (teamPercentages) {
    const compact: Record<string, number> = {};
    if (
      teamPercentages.overallProductionPercentage !== null &&
      teamPercentages.overallProductionPercentage !== undefined
    ) {
      compact["prod"] = teamPercentages.overallProductionPercentage;
    }
    if (
      teamPercentages.overallProductionMinusPercentage !== null &&
      teamPercentages.overallProductionMinusPercentage !== undefined
    ) {
      compact["prodMinus"] = teamPercentages.overallProductionMinusPercentage;
    }
    if (
      teamPercentages.overallQualityPercentage !== null &&
      teamPercentages.overallQualityPercentage !== undefined
    ) {
      compact["qual"] = teamPercentages.overallQualityPercentage;
    }
    if (
      teamPercentages.overallQualityMinusPercentage !== null &&
      teamPercentages.overallQualityMinusPercentage !== undefined
    ) {
      compact["qualMinus"] = teamPercentages.overallQualityMinusPercentage;
    }
    if (Object.keys(compact).length > 0) {
      parts.push(`[sheet_kpis:${JSON.stringify(compact)}]`);
    }
  }
  if (fallbackSheetUrl) {
    parts.push(`[sheet_url:${fallbackSheetUrl}]`);
  }
  return parts.join("\n").slice(0, 2000);
}

export function mapMonthlySummaryRow(row: MonthlySummaryRow): MonthlySummaryRecord {
  const { sheetUrl, notes, teamPercentages } = extractSheetMeta(
    (row as { sheet_url?: unknown }).sheet_url,
    row.notes,
  );
  return {
    id: row.id,
    year: row.year,
    month: row.month,
    totalProduction: asNonNegativeInt(row.total_production),
    completedProduction: asNonNegativeInt(row.completed_production),
    productionTarget: asNonNegativeInt(row.production_target),
    qcTotalChecked: asNonNegativeInt(row.qc_total_checked),
    qcCorrectMatch: asNonNegativeInt(row.qc_correct_match),
    qcWrongMatch: asNonNegativeInt(row.qc_wrong_match),
    qcSkipCount: asNonNegativeInt(row.qc_skip_count),
    qcErrors: asNonNegativeInt(row.qc_errors),
    dailyProduction: parseDailyProduction(row.daily_production),
    userMetrics: parseUserMetrics(row.user_metrics),
    notes,
    sheetUrl,
    ...(teamPercentages ? { teamPercentages } : {}),
    updatedBy: row.updated_by ?? null,
    updatedByUsername: row.updated_by_username ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function notifyMonthlySummariesUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(MONTHLY_UPDATED_EVENT));
  }
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const bc = new BroadcastChannel(MONTHLY_CHANNEL_NAME);
      bc.postMessage({ type: "updated" });
      bc.close();
    } catch {
      // Ignore BroadcastChannel errors in restricted contexts
    }
  }
}

export const monthlySummariesQuery = () =>
  queryOptions({
    queryKey: ["monthly-summaries"],
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
    queryFn: async (): Promise<MonthlySummaryRecord[]> => {
      const { data, error } = await supabase
        .from("monthly_summaries")
        .select("*")
        .order("year", { ascending: false })
        .order("month", { ascending: false });
      if (error) {
        if (/does not exist|42P01|schema cache/i.test(error.message)) {
          throw new Error(
            "Monthly Summary database table is not initialized yet. Apply additive migration 0007_monthly_summary.sql to your Supabase project.",
          );
        }
        throw new Error("Could not load monthly summaries.");
      }
      return sortMonthlySummaries((data ?? []).map(mapMonthlySummaryRow));
    },
  });

export async function saveMonthlySummary(
  input: MonthlySummaryInput,
  actor?: { userId?: string; actorName?: string },
): Promise<MonthlySummaryRecord> {
  const clean = validateAndSanitizeMonthlySummaryInput(input);
  const cleanSheetUrl = clean.sheetUrl ?? "";
  const encodedNotes = encodeNotesWithTags(clean.notes, clean.teamPercentages);
  const payload: Database["public"]["Tables"]["monthly_summaries"]["Insert"] = {
    year: clean.year,
    month: clean.month,
    total_production: clean.totalProduction,
    completed_production: clean.completedProduction,
    production_target: clean.productionTarget,
    qc_total_checked: clean.qcTotalChecked,
    qc_correct_match: clean.qcCorrectMatch,
    qc_wrong_match: clean.qcWrongMatch,
    qc_skip_count: clean.qcSkipCount,
    qc_errors: clean.qcErrors,
    daily_production: clean.dailyProduction as unknown as Json,
    user_metrics: clean.userMetrics as unknown as Json,
    notes: encodedNotes,
    sheet_url: cleanSheetUrl,
    ...(actor?.userId ? { updated_by: actor.userId } : {}),
    ...(actor?.actorName ? { updated_by_username: actor.actorName } : {}),
  };

  let { data, error } = await supabase
    .from("monthly_summaries")
    .upsert(payload, { onConflict: "year,month" })
    .select("*")
    .single();

  if (error && /sheet_url|42703|schema cache/i.test(error.message)) {
    const fallbackNotes = encodeNotesWithTags(
      clean.notes,
      clean.teamPercentages,
      cleanSheetUrl || undefined,
    );
    const { sheet_url: _omitted, ...legacyPayload } = payload;
    void _omitted;
    ({ data, error } = await supabase
      .from("monthly_summaries")
      .upsert({ ...legacyPayload, notes: fallbackNotes }, { onConflict: "year,month" })
      .select("*")
      .single());
  }

  if (error || !data) {
    if (
      error?.code === "42501" ||
      /permission denied|row-level security/i.test(error?.message ?? "")
    ) {
      throw new Error("Only administrators can add or edit monthly summary records.");
    }
    throw new Error(error?.message || "Could not save monthly summary data.");
  }

  notifyMonthlySummariesUpdated();
  return mapMonthlySummaryRow(data);
}

/** Keeps Monthly Summary synchronized in real time across tabs and users when an Admin saves updates. */
export function useLiveMonthlySummaries(): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["monthly-summaries"] });
    };

    const channel = supabase
      .channel(`monthly-summaries-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "monthly_summaries" }, refresh)
      .subscribe();

    if (typeof window !== "undefined") {
      window.addEventListener(MONTHLY_UPDATED_EVENT, refresh);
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
        bc = new BroadcastChannel(MONTHLY_CHANNEL_NAME);
        bc.addEventListener("message", refresh);
      } catch {
        bc = null;
      }
    }

    return () => {
      void supabase.removeChannel(channel);
      if (typeof window !== "undefined") {
        window.removeEventListener(MONTHLY_UPDATED_EVENT, refresh);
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
