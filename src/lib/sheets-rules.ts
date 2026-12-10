import { formatSheetRangeA1, type SheetPosition } from "@/lib/sheet-user-state";

/** Pure rules for Google Sheets links shown in the Sheets section. */

export interface SheetLink {
  id: string;
  gid: string | null;
}

const SHEET_URL = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/;

/** Accepts a normal Google Sheets link; returns null for anything else. */
export function parseSheetUrl(raw: string): SheetLink | null {
  const url = raw.trim();
  const match = SHEET_URL.exec(url);
  if (!match?.[1] || match[1] === "e") return null;
  const gid = /[#?&]gid=(\d+)/.exec(url)?.[1] ?? null;
  return { id: match[1], gid };
}

export type SheetViewMode = "view" | "edit";

/**
 * Address loaded inside the app. All team members get Google Sheets'
 * directly editable embed URL by default so sheet content can be edited
 * without exposing or changing the saved link in MatchQA.
 */
export function sheetEmbedUrl(
  raw: string,
  _role?: "admin" | "qc" | "user",
  mode: SheetViewMode = "edit",
  position?: SheetPosition | null,
): string | null {
  const link = parseSheetUrl(raw);
  if (!link) return null;
  const base = `https://docs.google.com/spreadsheets/d/${link.id}`;
  const range = formatSheetRangeA1(position);
  if (mode === "view") {
    return `${base}/preview${link.gid ? `?gid=${link.gid}` : ""}`;
  }
  const hashParts: string[] = [];
  if (link.gid) hashParts.push(`gid=${link.gid}`);
  if (range) hashParts.push(`range=${range}`);
  return `${base}/edit${hashParts.length > 0 ? `#${hashParts.join("&")}` : ""}`;
}

export function validateSheet(name: string, url: string): string | null {
  if (!name.trim()) return "Give the sheet a name.";
  if (!parseSheetUrl(url)) return "Paste a Google Sheets link, like https://docs.google.com/spreadsheets/d/…";
  return null;
}
