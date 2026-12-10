import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { parseSheetUrl } from "@/lib/sheets-rules";

const SHEET_NOTE_TAG =
  /\n?\[sheet_url:(https:\/\/docs\.google\.com\/spreadsheets\/d\/[^\]]+)\]\s*$/i;

/**
 * Fetches live CSV data from the connected Google Sheet (shared as "Anyone with the link").
 * - Administrators may fetch/test any valid `docs.google.com/spreadsheets/d/...` URL.
 * - Authorized team members (user / qc) may fetch the saved Google Sheet for a recorded month
 *   so their dashboard automatically stays in sync whenever the Google Sheet changes.
 */
export const fetchMonthlyGoogleSheetCsv = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (
      input: unknown,
    ): {
      sheetUrl: string;
      year?: number;
      month?: number;
    } => {
      const raw = (input ?? {}) as { sheetUrl?: unknown; year?: unknown; month?: unknown };
      const sheetUrl = typeof raw.sheetUrl === "string" ? raw.sheetUrl.trim().slice(0, 1000) : "";
      if (!sheetUrl || !parseSheetUrl(sheetUrl)) {
        throw new Error(
          "Paste a valid Google Sheets URL like https://docs.google.com/spreadsheets/d/...",
        );
      }
      const year =
        typeof raw.year === "number" && Number.isInteger(raw.year) ? raw.year : undefined;
      const month =
        typeof raw.month === "number" && Number.isInteger(raw.month) ? raw.month : undefined;
      return {
        sheetUrl,
        ...(year !== undefined ? { year } : {}),
        ...(month !== undefined ? { month } : {}),
      };
    },
  )
  .handler(async ({ data, context }): Promise<{ csvText: string }> => {
    const { data: roles } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);

    if (!roles || roles.length === 0) {
      throw new Error("Only authorized team members can view Google Sheet metrics.");
    }

    const isAdmin = roles.some((r) => r.role === "admin");
    let targetSheetUrl = data.sheetUrl;

    if (!isAdmin) {
      if (data.year === undefined || data.month === undefined) {
        throw new Error("Only administrators can configure or sync arbitrary Google Sheet URLs.");
      }
      const { data: savedRow, error: savedError } = await context.supabase
        .from("monthly_summaries")
        .select("sheet_url, notes")
        .eq("year", data.year)
        .eq("month", data.month)
        .maybeSingle();

      if (savedError || !savedRow) {
        throw new Error("No Google Sheet is configured for this month.");
      }
      const rowUrl =
        (typeof (savedRow as { sheet_url?: unknown }).sheet_url === "string"
          ? ((savedRow as { sheet_url?: string }).sheet_url ?? "").trim()
          : "") ||
        (SHEET_NOTE_TAG.exec(savedRow.notes ?? "")?.[1]?.trim() ?? "");

      const savedParsed = rowUrl ? parseSheetUrl(rowUrl) : null;
      const requestedParsed = parseSheetUrl(data.sheetUrl);
      if (!savedParsed || !requestedParsed || savedParsed.id !== requestedParsed.id) {
        throw new Error("Only administrators can configure a different Google Sheet link.");
      }
      targetSheetUrl = rowUrl;
    }

    const parsed = parseSheetUrl(targetSheetUrl);
    if (!parsed) {
      throw new Error("Invalid Google Sheets link.");
    }

    const exportUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(parsed.id)}/export?format=csv${parsed.gid ? `&gid=${encodeURIComponent(parsed.gid)}` : ""}`;

    const res = await fetch(exportUrl, {
      method: "GET",
      cache: "no-store",
      headers: {
        Accept: "text/csv,text/plain;q=0.9,*/*;q=0.8",
        "Cache-Control": "no-cache",
      },
      redirect: "follow",
    });

    if (!res.ok) {
      throw new Error(
        'Could not read the Google Sheet. Make sure Share is set to "Anyone with the link", or copy & paste cells directly into the Spreadsheet Grid.',
      );
    }

    const csvText = await res.text();
    const contentType = res.headers.get("content-type") ?? "";
    if (
      contentType.includes("text/html") ||
      /^\s*<!doctype html|accounts\.google\.com\/ServiceLogin/i.test(csvText.slice(0, 600))
    ) {
      throw new Error(
        'This Google Sheet is private. Set Share → "Anyone with the link" to Viewer/Editor, or copy & paste rows from Google Sheets into the Spreadsheet Grid.',
      );
    }

    return { csvText };
  });
