import { describe, expect, it } from "vitest";
import { parseSheetUrl, sheetEmbedUrl, validateSheet } from "@/lib/sheets-rules";
import { applySheetPriorityOrder, moveSheetInOrder, reorderSheetByTarget } from "@/lib/sheet-order";
import { formatSheetRangeA1, normalizeSheetColumn, normalizeSheetRow } from "@/lib/sheet-user-state";
import type { Sheet } from "@/lib/sheets";

const LINK = "https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#gid=42";

const SAMPLE_SHEETS: Sheet[] = [
  { id: "s1", name: "Sheet 1", url: LINK, description: "", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
  { id: "s2", name: "Sheet 2", url: LINK, description: "", created_at: "2026-01-02T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" },
  { id: "s3", name: "Sheet 3", url: LINK, description: "", created_at: "2026-01-03T00:00:00Z", updated_at: "2026-01-03T00:00:00Z" },
];

describe("Sheets", () => {
  it("reads the sheet and tab from a normal Google Sheets link", () => {
    expect(parseSheetUrl(LINK)).toEqual({ id: "abc_123-XYZ", gid: "42" });
  });

  it("rejects links that are not Google Sheets", () => {
    expect(parseSheetUrl("https://example.com/spreadsheets/d/abc")).toBeNull();
    expect(validateSheet("Tracker", "https://drive.google.com/file/d/abc")).not.toBeNull();
  });

  it("requires a sheet name", () => {
    expect(validateSheet("  ", LINK)).not.toBeNull();
  });

  it("all team members open the editable Google Sheet directly by default", () => {
    expect(sheetEmbedUrl(LINK, "user", "edit")).toBe("https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#gid=42");
    expect(sheetEmbedUrl(LINK, "qc", "edit")).toBe("https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#gid=42");
    expect(sheetEmbedUrl(LINK, "admin", "edit")).toBe("https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#gid=42");
  });

  it("appends saved row and column range when restoring a user's position", () => {
    expect(normalizeSheetColumn("c")).toBe("C");
    expect(normalizeSheetColumn("27")).toBe("AA");
    expect(normalizeSheetRow("85")).toBe(85);
    expect(formatSheetRangeA1({ col: "D", row: 85 })).toBe("D85");
    expect(formatSheetRangeA1({ row: 40 })).toBe("A40");

    expect(sheetEmbedUrl(LINK, "user", "edit", { col: "D", row: 85 })).toBe(
      "https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#gid=42&range=D85",
    );
    expect(
      sheetEmbedUrl("https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit", "user", "edit", { col: "2", row: 12 }),
    ).toBe("https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#range=B12");
  });

  it("still builds preview URLs only if view mode is explicitly requested", () => {
    expect(sheetEmbedUrl(LINK, "user", "view")).toBe("https://docs.google.com/spreadsheets/d/abc_123-XYZ/preview?gid=42");
    expect(sheetEmbedUrl(LINK, "admin", "view")).toBe("https://docs.google.com/spreadsheets/d/abc_123-XYZ/preview?gid=42");
  });

  it("reorders sheets by user priority order and supports move and drag-target swaps", () => {
    expect(applySheetPriorityOrder(SAMPLE_SHEETS, ["s3", "s1"]).map((s) => s.id)).toEqual(["s3", "s1", "s2"]);
    expect(moveSheetInOrder(SAMPLE_SHEETS, [], "s3", -1)).toEqual(["s1", "s3", "s2"]);
    expect(reorderSheetByTarget(SAMPLE_SHEETS, [], "s3", "s1")).toEqual(["s3", "s1", "s2"]);
  });
});
