import type { TeamMember } from "@/lib/types";
import {
  MONTH_NAMES,
  SHORT_MONTH_NAMES,
  daysInMonth,
  isValidDateForMonth,
  monthKey,
  round1,
  round2,
  type DailyProductionEntry,
  type MonthlySummaryInput,
  type MonthlyTeamPercentageOverrides,
  type UserMonthlyMetric,
} from "@/lib/monthly-summary-rules";

/** Parses CSV or Google Sheets TSV text into a clean 2D matrix of trimmed strings. */
export function parseDelimitedRows(rawText: string): string[][] {
  const text = rawText
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  if (!text.trim()) return [];

  const delimiter = text.includes("\t") ? "\t" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.trim() === "") {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function parseWholeInt(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[,%\s]/g, "").trim();
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return 0;
  const n = Math.floor(Number(cleaned));
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** Parses a percentage cell (e.g. "94.6%", "-5.4%", "92.5") into a non-negative magnitude rounded to 1 decimal. */
export function parsePercentageCell(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.replace(/\u00A0/g, " ").trim();
  if (!trimmed || /^(-|n\/a|na|null|—)$/i.test(trimmed)) return null;
  const cleaned = trimmed.replace(/[,%\s]/g, "");
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Math.abs(Number(cleaned));
  if (!Number.isFinite(num)) return null;
  return round1(Math.min(999.9, Math.max(0, num)));
}

/** Parses an Overall Quality percentage cell preserving 2-decimal precision (e.g. "100%", "98.83%", "97.87%", "97.67%"). */
export function parseQualityPercentageCell(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.replace(/\u00A0/g, " ").trim();
  if (!trimmed || /^(-|n\/a|na|null|—)$/i.test(trimmed)) return null;
  const cleaned = trimmed.replace(/[,%\s]/g, "");
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Math.abs(Number(cleaned));
  if (!Number.isFinite(num)) return null;
  return round2(Math.min(100, Math.max(0, num)));
}

function normalizeHeader(cell: string): string {
  return cell
    .replace(/\u00A0/g, " ")
    .toLowerCase()
    .replace(/%/g, " pct ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function stripScaleToken(normalized: string): string {
  return normalized
    .replace(/\bmin(?:imum)?\s*criteria\s*\d+(?:\.\d+)?\s*(?:pct|percent|percentage)?\b/g, " ")
    .replace(
      /\b(?:target|criteria|threshold|benchmark)\s*\d+(?:\.\d+)?\s*(?:pct|percent|percentage)?\b/g,
      " ",
    )
    .replace(/\b100\s*(?:pct|percent|percentage)?\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isInternalOrExternalQualityHeader(normalized: string): boolean {
  return /\b(internal|external|int|ext)\b/.test(normalized) && /\b(quality|qc)\b/.test(normalized);
}

function isEmployeeHeader(h: string): boolean {
  if (
    [
      "member",
      "member name",
      "team member",
      "team member name",
      "user",
      "username",
      "name",
      "full name",
      "associate",
      "associate name",
      "associates name",
      "employee",
      "employee name",
      "employees name",
      "emp name",
      "staff",
      "staff name",
      "agent",
      "agent name",
      "operator",
      "operator name",
      "worker",
      "analyst",
      "analyst name",
      "resource",
    ].includes(h)
  ) {
    return true;
  }
  if (/\b(project|sheet|file|client|company|team)\s+name\b/.test(h)) return false;
  return /\b(?:employee|analyst|associate|member|staff|agent)\b.*\bname\b|\bname\b.*\b(?:employee|analyst|associate|member|staff|agent)\b/.test(
    h,
  );
}

function isProductivityPctHeader(rawNormalized: string): boolean {
  const h = stripScaleToken(rawNormalized);
  if (/\b(minus|deficit|shortfall|gap)\b/.test(h)) return false;
  return (
    h === "productivity" ||
    h === "productivity pct" ||
    h === "productivity percentage" ||
    h === "productivity percent" ||
    h === "production pct" ||
    h === "production percentage" ||
    h === "production percent" ||
    h === "overall productivity" ||
    h === "overall productivity pct" ||
    h === "overall production pct" ||
    h === "overall team production" ||
    h === "overall team production pct" ||
    h === "completion pct" ||
    h === "completion percentage" ||
    h === "prod pct" ||
    h === "achievement pct" ||
    h === "achievement"
  );
}

function isMinusPctHeader(rawNormalized: string): boolean {
  const h = stripScaleToken(rawNormalized);
  if (/\bquality\b/.test(h)) return false;
  return (
    h === "minus" ||
    h === "minus pct" ||
    h === "minus percentage" ||
    h === "minus percent" ||
    h === "deficit" ||
    h === "deficit pct" ||
    h === "deficit percentage" ||
    h === "minus deficit" ||
    h === "minus deficit pct" ||
    h === "production minus" ||
    h === "production minus pct" ||
    h === "productivity minus" ||
    h === "productivity minus pct" ||
    h === "production deficit" ||
    h === "production deficit pct" ||
    h === "shortfall" ||
    h === "shortfall pct"
  );
}

function isExplicitOverallQualityHeader(rawNormalized: string): boolean {
  if (isInternalOrExternalQualityHeader(rawNormalized)) return false;
  if (
    /\b(minus|deficit|shortfall|gap|error|errors|checked|count|rank|status|remark|remarks)\b/.test(
      rawNormalized,
    )
  ) {
    return false;
  }
  return (
    /\boverall\b.*\bquality\b/.test(rawNormalized) || /\bquality\b.*\boverall\b/.test(rawNormalized)
  );
}

function isOverallQualityPctHeader(rawNormalized: string): boolean {
  if (isExplicitOverallQualityHeader(rawNormalized)) return true;
  if (isInternalOrExternalQualityHeader(rawNormalized)) return false;
  const h = stripScaleToken(rawNormalized);
  if (
    /\b(minus|deficit|shortfall|gap|error|errors|checked|count|status|remark|remarks)\b/.test(h)
  ) {
    return false;
  }
  return (
    h === "quality" ||
    h === "quality pct" ||
    h === "quality percentage" ||
    h === "quality percent" ||
    h === "qc quality" ||
    h === "qc quality pct" ||
    h === "qc pct" ||
    h === "accuracy" ||
    h === "accuracy pct" ||
    h === "final quality" ||
    h === "final quality pct"
  );
}

/** Parses common spreadsheet date formats into YYYY-MM-DD when inside the selected month/year. */
export function normalizeSheetDate(raw: string, year: number, month: number): string | null {
  const value = raw.trim();
  if (!value) return null;

  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const formatted = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return isValidDateForMonth(formatted, year, month) ? formatted : null;
  }

  const slashMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/.exec(value);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    let y = Number(slashMatch[3]);
    if (y < 100) y += 2000;
    if (y !== year) return null;

    const maxDay = daysInMonth(year, month);
    if (second === month && first >= 1 && first <= maxDay) {
      return `${year}-${String(month).padStart(2, "0")}-${String(first).padStart(2, "0")}`;
    }
    if (first === month && second >= 1 && second <= maxDay) {
      return `${year}-${String(month).padStart(2, "0")}-${String(second).padStart(2, "0")}`;
    }
    return null;
  }

  const monthPattern = [...SHORT_MONTH_NAMES, ...MONTH_NAMES].map((m) => m.toLowerCase()).join("|");
  const namedRe = new RegExp(`(\\d{1,2})?\\s*(${monthPattern})[a-z]*\\s*(\\d{1,2})?`, "i");
  const namedMatch = namedRe.exec(value);
  if (namedMatch) {
    const token = (namedMatch[2] ?? "").toLowerCase();
    const matchedMonthIndex = SHORT_MONTH_NAMES.findIndex((s) => token.startsWith(s.toLowerCase()));
    const dayNum = Number(namedMatch[1] ?? namedMatch[3] ?? 0);
    if (matchedMonthIndex + 1 === month && dayNum >= 1 && dayNum <= daysInMonth(year, month)) {
      return `${monthKey(year, month)}-${String(dayNum).padStart(2, "0")}`;
    }
  }

  if (/^\d{1,2}$/.test(value)) {
    const dayNum = Number(value);
    if (dayNum >= 1 && dayNum <= daysInMonth(year, month)) {
      return `${monthKey(year, month)}-${String(dayNum).padStart(2, "0")}`;
    }
  }

  return null;
}

export interface ParsedGoogleSheetImport {
  dailyProduction: DailyProductionEntry[];
  userMetrics: UserMonthlyMetric[];
  totals: Partial<
    Pick<
      MonthlySummaryInput,
      | "totalProduction"
      | "completedProduction"
      | "productionTarget"
      | "qcTotalChecked"
      | "qcCorrectMatch"
      | "qcWrongMatch"
      | "qcSkipCount"
      | "qcErrors"
      | "notes"
    >
  >;
  teamPercentages: MonthlyTeamPercentageOverrides;
  dailyRowsParsed: number;
  userRowsParsed: number;
}

type TableSectionKind = "daily" | "users" | "none";

export function parseSpreadsheetTextToMonthlyData(
  rawText: string,
  year: number,
  month: number,
  team: ReadonlyArray<TeamMember> = [],
): ParsedGoogleSheetImport {
  const rows = parseDelimitedRows(rawText);
  if (rows.length === 0) {
    throw new Error("The pasted data or Google Sheet has no rows.");
  }

  const teamByKey = new Map<string, TeamMember>();
  for (const m of team) {
    teamByKey.set(m.username.toLowerCase(), m);
    if (m.name.trim()) teamByKey.set(m.name.trim().toLowerCase(), m);
  }

  const dailyMap = new Map<string, DailyProductionEntry>();
  const userMap = new Map<string, UserMonthlyMetric>();
  const totals: ParsedGoogleSheetImport["totals"] = {};
  const teamPercentages: MonthlyTeamPercentageOverrides = {};

  let activeSection: TableSectionKind = "none";
  let dailyCols = { date: 0, produced: 1, completed: 2, notes: 3 };
  let userCols = {
    name: 0,
    assigned: -1,
    produced: -1,
    completed: -1,
    qcChecked: -1,
    correctMatch: -1,
    wrongMatch: -1,
    skipCount: -1,
    qcErrors: -1,
    productivityPct: -1,
    minusPct: -1,
    overallQualityPct: -1,
  };

  for (const rawRow of rows) {
    const headers = rawRow.map(normalizeHeader);
    const firstNonEmptyIdx = headers.findIndex((h) => h.length > 0);
    const first = firstNonEmptyIdx >= 0 ? (headers[firstNonEmptyIdx] ?? "") : "";
    const secondVal = firstNonEmptyIdx >= 0 ? (rawRow[firstNonEmptyIdx + 1] ?? "") : "";

    // 1. Check for Daily table header
    const dateCol = headers.findIndex((h) => h === "date" || h === "day");
    const prodCol = headers.findIndex(
      (h) => h === "produced" || h === "production" || h === "total produced",
    );
    const hasUserCol = headers.some(isEmployeeHeader);

    if (dateCol !== -1 && prodCol !== -1 && !hasUserCol) {
      activeSection = "daily";
      dailyCols = {
        date: dateCol,
        produced: prodCol,
        completed: headers.findIndex((h) => h === "completed" || h === "done"),
        notes: headers.findIndex((h) => h === "notes" || h === "note" || h === "remarks"),
      };
      continue;
    }

    // 2. Check for User-wise table header (supports both count columns AND direct percentage columns;
    // explicitly excludes Internal Quality and External Quality columns)
    const nameCol = headers.findIndex(isEmployeeHeader);
    if (nameCol !== -1 && rawRow.length >= 2) {
      activeSection = "users";
      const explicitOverallQualCol = headers.findIndex(isExplicitOverallQualityHeader);
      const fallbackQualityCol = headers.findIndex(isOverallQualityPctHeader);
      userCols = {
        name: nameCol,
        assigned: headers.findIndex((h) => h === "assigned" || h === "target"),
        produced: headers.findIndex((h) => h === "produced" || h === "production"),
        completed: headers.findIndex((h) => h === "completed" || h === "done"),
        qcChecked: headers.findIndex(
          (h) => h === "qc checked" || h === "checked" || h === "total qc checked",
        ),
        correctMatch: headers.findIndex(
          (h) => h === "correct" || h === "correct match" || h === "correct matches",
        ),
        wrongMatch: headers.findIndex(
          (h) => h === "wrong" || h === "wrong match" || h === "wrong matches",
        ),
        skipCount: headers.findIndex((h) => h === "skip" || h === "skip count" || h === "skipped"),
        qcErrors: headers.findIndex(
          (h) => h === "qc errors" || h === "errors" || h === "error count",
        ),
        productivityPct: headers.findIndex(isProductivityPctHeader),
        minusPct: headers.findIndex(isMinusPctHeader),
        overallQualityPct:
          explicitOverallQualCol !== -1 ? explicitOverallQualCol : fallbackQualityCol,
      };
      continue;
    }

    // 3. Key-Value Monthly Totals & Team Percentage Summary rows
    if (firstNonEmptyIdx >= 0 && rawRow.length > firstNonEmptyIdx + 1) {
      const val = secondVal;
      if (
        first === "overall team production pct" ||
        first === "overall team production percentage" ||
        first === "overall team production" ||
        first === "overall production pct" ||
        first === "overall production percentage" ||
        first === "team production pct" ||
        first === "team productivity pct" ||
        first === "overall team productivity"
      ) {
        const pct = parsePercentageCell(val);
        if (pct !== null) teamPercentages.overallProductionPercentage = pct;
        activeSection = "none";
        continue;
      }
      if (
        first === "overall team minus pct" ||
        first === "overall team minus deficit pct" ||
        first === "overall team minus" ||
        first === "overall team deficit" ||
        first === "team minus pct" ||
        first === "production minus pct" ||
        first === "production deficit pct" ||
        first === "productivity minus pct"
      ) {
        const pct = parsePercentageCell(val);
        if (pct !== null) teamPercentages.overallProductionMinusPercentage = pct;
        activeSection = "none";
        continue;
      }
      if (
        !isInternalOrExternalQualityHeader(first) &&
        (first === "overall team quality pct" ||
          first === "overall team quality percentage" ||
          first === "overall team quality" ||
          first === "overall quality pct" ||
          first === "overall quality percentage" ||
          first === "overall quality" ||
          first === "team quality pct")
      ) {
        const pct = parseQualityPercentageCell(val);
        if (pct !== null) teamPercentages.overallQualityPercentage = pct;
        activeSection = "none";
        continue;
      }
      if (
        !isInternalOrExternalQualityHeader(first) &&
        (first === "overall quality minus pct" ||
          first === "overall quality minus deficit pct" ||
          first === "overall quality minus" ||
          first === "overall quality deficit" ||
          first === "quality minus pct" ||
          first === "quality deficit pct")
      ) {
        const pct = parseQualityPercentageCell(val);
        if (pct !== null) teamPercentages.overallQualityMinusPercentage = pct;
        activeSection = "none";
        continue;
      }
      if (first === "total monthly production" || first === "total production") {
        totals.totalProduction = parseWholeInt(val);
        activeSection = "none";
        continue;
      }
      if (first === "completed production" || first === "total completed") {
        totals.completedProduction = parseWholeInt(val);
        activeSection = "none";
        continue;
      }
      if (first === "monthly target" || first === "production target") {
        totals.productionTarget = parseWholeInt(val);
        activeSection = "none";
        continue;
      }
      if (first === "total qc checked" || first === "qc checked") {
        totals.qcTotalChecked = parseWholeInt(val);
        activeSection = "none";
        continue;
      }
      if (first === "correct match" || first === "correct matches") {
        totals.qcCorrectMatch = parseWholeInt(val);
        activeSection = "none";
        continue;
      }
      if (first === "wrong match" || first === "wrong matches") {
        totals.qcWrongMatch = parseWholeInt(val);
        activeSection = "none";
        continue;
      }
      if (first === "skip count" || first === "skip") {
        totals.qcSkipCount = parseWholeInt(val);
        activeSection = "none";
        continue;
      }
      if (first === "qc errors" || first === "total qc errors") {
        totals.qcErrors = parseWholeInt(val);
        activeSection = "none";
        continue;
      }
      if (first === "notes" || first === "summary notes" || first === "team notes") {
        if (val) totals.notes = val.slice(0, 1800);
        activeSection = "none";
        continue;
      }
    }

    // Capture "Total / Overall / Average" summary footer row inside employee or daily tables
    const labelCell =
      activeSection === "users" ? normalizeHeader(rawRow[userCols.name] ?? "") : first;
    if (
      /^(total|daily totals|team total|overall|overall team|average|avg|sum|grand total)\b/i.test(
        labelCell,
      )
    ) {
      if (activeSection === "users") {
        if (userCols.productivityPct >= 0) {
          const pct = parsePercentageCell(rawRow[userCols.productivityPct]);
          if (pct !== null) teamPercentages.overallProductionPercentage = pct;
        }
        if (userCols.minusPct >= 0) {
          const pct = parsePercentageCell(rawRow[userCols.minusPct]);
          if (pct !== null) teamPercentages.overallProductionMinusPercentage = pct;
        }
        if (userCols.overallQualityPct >= 0) {
          const pct = parseQualityPercentageCell(rawRow[userCols.overallQualityPct]);
          if (pct !== null) teamPercentages.overallQualityPercentage = pct;
        }
      }
      continue;
    }

    // 4. Parse Daily rows
    const candidateDate = normalizeSheetDate(
      rawRow[dailyCols.date] ?? rawRow[0] ?? "",
      year,
      month,
    );
    if (activeSection === "daily" || (activeSection === "none" && candidateDate)) {
      if (!candidateDate) continue;
      const produced = parseWholeInt(rawRow[dailyCols.produced]);
      const completed =
        dailyCols.completed >= 0
          ? parseWholeInt(rawRow[dailyCols.completed])
          : parseWholeInt(rawRow[2]);
      const notes =
        dailyCols.notes >= 0
          ? (rawRow[dailyCols.notes] ?? "").slice(0, 240)
          : (rawRow[3] ?? "").slice(0, 240);
      dailyMap.set(candidateDate, {
        date: candidateDate,
        produced,
        completed,
        notes,
      });
      continue;
    }

    // 5. Parse User-Wise rows
    if (activeSection === "users") {
      const rawName = (rawRow[userCols.name] ?? "")
        .replace(/\u00A0/g, " ")
        .replace(/^@/, "")
        .trim();
      if (!rawName || /^(min\.?\s*criteria|criteria|target|-|—)$/i.test(rawName)) continue;
      const matched = teamByKey.get(rawName.toLowerCase());
      const username = matched?.username ?? rawName.slice(0, 60);
      const displayName = matched?.name || rawName.slice(0, 80);

      const prodPct =
        userCols.productivityPct >= 0
          ? parsePercentageCell(rawRow[userCols.productivityPct])
          : null;
      const minusPct =
        userCols.minusPct >= 0 ? parsePercentageCell(rawRow[userCols.minusPct]) : null;
      const qualPct =
        userCols.overallQualityPct >= 0
          ? parseQualityPercentageCell(rawRow[userCols.overallQualityPct])
          : null;

      const userKey = username.toLowerCase();
      const prevUser = userMap.get(userKey);
      const assigned =
        userCols.assigned >= 0
          ? parseWholeInt(rawRow[userCols.assigned])
          : (prevUser?.assigned ?? 0);
      const produced =
        userCols.produced >= 0
          ? parseWholeInt(rawRow[userCols.produced])
          : (prevUser?.produced ?? 0);
      const completed =
        userCols.completed >= 0
          ? parseWholeInt(rawRow[userCols.completed])
          : (prevUser?.completed ?? 0);
      const qcChecked =
        userCols.qcChecked >= 0
          ? parseWholeInt(rawRow[userCols.qcChecked])
          : (prevUser?.qcChecked ?? 0);
      const correctMatch =
        userCols.correctMatch >= 0
          ? parseWholeInt(rawRow[userCols.correctMatch])
          : (prevUser?.correctMatch ?? 0);
      const wrongMatch =
        userCols.wrongMatch >= 0
          ? parseWholeInt(rawRow[userCols.wrongMatch])
          : (prevUser?.wrongMatch ?? 0);
      const skipCount =
        userCols.skipCount >= 0
          ? parseWholeInt(rawRow[userCols.skipCount])
          : (prevUser?.skipCount ?? 0);
      const qcErrors =
        userCols.qcErrors >= 0
          ? parseWholeInt(rawRow[userCols.qcErrors])
          : (prevUser?.qcErrors ?? 0);

      const finalProdPct = prodPct ?? prevUser?.productivityPercentage ?? null;
      const finalMinusPct = minusPct ?? prevUser?.minusPercentage ?? null;
      const finalQualPct = qualPct ?? prevUser?.overallQualityPercentage ?? null;

      userMap.set(userKey, {
        ...(matched ? { userId: matched.id } : prevUser?.userId ? { userId: prevUser.userId } : {}),
        username,
        displayName,
        assigned,
        produced,
        completed,
        qcChecked,
        correctMatch,
        wrongMatch,
        skipCount,
        qcErrors,
        ...(finalProdPct !== null ? { productivityPercentage: finalProdPct } : {}),
        ...(finalMinusPct !== null ? { minusPercentage: finalMinusPct } : {}),
        ...(finalQualPct !== null ? { overallQualityPercentage: finalQualPct } : {}),
      });
    }
  }

  const dailyProduction = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const userMetrics = [...userMap.values()].sort((a, b) =>
    a.displayName.localeCompare(b.displayName),
  );

  if (
    dailyProduction.length === 0 &&
    userMetrics.length === 0 &&
    Object.keys(totals).length === 0 &&
    Object.keys(teamPercentages).length === 0
  ) {
    throw new Error(
      "Could not detect Daily Production, Employee Productivity / Overall Quality, or Summary columns. Include column headers like Employee, Productivity %, Minus %, Overall Quality % (or Produced, Completed, QC Checked, QC Errors).",
    );
  }

  return {
    dailyProduction,
    userMetrics,
    totals,
    teamPercentages,
    dailyRowsParsed: dailyProduction.length,
    userRowsParsed: userMetrics.length,
  };
}

/** Generates a Google-Sheets-ready TSV template (pasteable directly into Google Sheets) from current month data. */
export function serializeMonthlySummaryToTsv(input: MonthlySummaryInput): string {
  const lines: string[] = [
    ["Metric", "Value"].join("\t"),
    ["Total Monthly Production", String(input.totalProduction)].join("\t"),
    ["Completed Production", String(input.completedProduction)].join("\t"),
    ["Monthly Target", String(input.productionTarget)].join("\t"),
    ["Total QC Checked", String(input.qcTotalChecked)].join("\t"),
    ["Correct Match", String(input.qcCorrectMatch)].join("\t"),
    ["Wrong Match", String(input.qcWrongMatch)].join("\t"),
    ["Skip Count", String(input.qcSkipCount)].join("\t"),
    ["QC Errors", String(input.qcErrors)].join("\t"),
    ["Notes", input.notes.replace(/\s+/g, " ")].join("\t"),
    "",
    [
      "Employee",
      "Assigned",
      "Produced",
      "Completed",
      "Productivity %",
      "Minus %",
      "QC Checked",
      "Correct Match",
      "Wrong Match",
      "Skip Count",
      "QC Errors",
      "Overall Quality %",
    ].join("\t"),
    ...input.userMetrics.map((u) =>
      [
        u.displayName || u.username,
        String(u.assigned),
        String(u.produced),
        String(u.completed),
        u.productivityPercentage !== null && u.productivityPercentage !== undefined
          ? `${u.productivityPercentage}%`
          : "",
        u.minusPercentage !== null && u.minusPercentage !== undefined
          ? `${u.minusPercentage}%`
          : "",
        String(u.qcChecked),
        String(u.correctMatch),
        String(u.wrongMatch),
        String(u.skipCount),
        String(u.qcErrors),
        u.overallQualityPercentage !== null && u.overallQualityPercentage !== undefined
          ? `${u.overallQualityPercentage}%`
          : "",
      ].join("\t"),
    ),
  ];
  return lines.join("\n");
}

export function mergeParsedSheetIntoInput(
  prev: MonthlySummaryInput,
  parsed: ParsedGoogleSheetImport,
  options?: { replaceFromSheet?: boolean },
): MonthlySummaryInput {
  const replaceFromSheet = options?.replaceFromSheet ?? false;
  const nextDaily =
    parsed.dailyProduction.length > 0
      ? parsed.dailyProduction
      : replaceFromSheet
        ? []
        : prev.dailyProduction;
  const prevVisibilityByUser = new Map(
    prev.userMetrics.map((u) => [
      u.username.toLowerCase(),
      {
        ...(u.hideProductivity ? { hideProductivity: true } : {}),
        ...(u.hideQuality ? { hideQuality: true } : {}),
      },
    ]),
  );

  const nextUsers = (
    parsed.userMetrics.length > 0 ? parsed.userMetrics : replaceFromSheet ? [] : prev.userMetrics
  ).map((u) => {
    const prevVis = prevVisibilityByUser.get(u.username.toLowerCase());
    if (!prevVis || (!prevVis.hideProductivity && !prevVis.hideQuality)) return u;
    return {
      ...u,
      ...(prevVis.hideProductivity ? { hideProductivity: true } : {}),
      ...(prevVis.hideQuality ? { hideQuality: true } : {}),
    };
  });

  const summedDailyProduced = nextDaily.reduce((s, d) => s + d.produced, 0);
  const summedDailyCompleted = nextDaily.reduce((s, d) => s + d.completed, 0);
  const summedUserProduced = nextUsers.reduce((s, u) => s + u.produced, 0);
  const summedUserCompleted = nextUsers.reduce((s, u) => s + u.completed, 0);
  const summedQcChecked = nextUsers.reduce((s, u) => s + u.qcChecked, 0);
  const summedCorrect = nextUsers.reduce((s, u) => s + u.correctMatch, 0);
  const summedWrong = nextUsers.reduce((s, u) => s + u.wrongMatch, 0);
  const summedSkip = nextUsers.reduce((s, u) => s + u.skipCount, 0);
  const summedErrors = nextUsers.reduce((s, u) => s + u.qcErrors, 0);

  const mergedTeamPct = replaceFromSheet
    ? { ...parsed.teamPercentages }
    : {
        ...(prev.teamPercentages ?? {}),
        ...parsed.teamPercentages,
      };

  const { teamPercentages: _droppedTeamPct, ...restPrev } = prev;
  void _droppedTeamPct;

  return {
    ...restPrev,
    totalProduction:
      parsed.totals.totalProduction ??
      (summedUserProduced > 0
        ? summedUserProduced
        : summedDailyProduced > 0
          ? summedDailyProduced
          : replaceFromSheet
            ? 0
            : prev.totalProduction),
    completedProduction:
      parsed.totals.completedProduction ??
      (summedUserCompleted > 0
        ? summedUserCompleted
        : summedDailyCompleted > 0
          ? summedDailyCompleted
          : replaceFromSheet
            ? 0
            : prev.completedProduction),
    productionTarget:
      parsed.totals.productionTarget ?? (replaceFromSheet ? 0 : prev.productionTarget),
    qcTotalChecked:
      parsed.totals.qcTotalChecked ??
      (summedQcChecked > 0 ? summedQcChecked : replaceFromSheet ? 0 : prev.qcTotalChecked),
    qcCorrectMatch:
      parsed.totals.qcCorrectMatch ??
      (summedCorrect > 0 ? summedCorrect : replaceFromSheet ? 0 : prev.qcCorrectMatch),
    qcWrongMatch:
      parsed.totals.qcWrongMatch ??
      (summedWrong > 0 ? summedWrong : replaceFromSheet ? 0 : prev.qcWrongMatch),
    qcSkipCount:
      parsed.totals.qcSkipCount ??
      (summedSkip > 0 ? summedSkip : replaceFromSheet ? 0 : prev.qcSkipCount),
    qcErrors:
      parsed.totals.qcErrors ??
      (summedErrors > 0 ? summedErrors : replaceFromSheet ? 0 : prev.qcErrors),
    notes: parsed.totals.notes ?? prev.notes,
    dailyProduction: nextDaily,
    userMetrics: nextUsers,
    ...(Object.keys(mergedTeamPct).length > 0 ? { teamPercentages: mergedTeamPct } : {}),
  };
}
