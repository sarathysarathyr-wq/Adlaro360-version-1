import { parseSheetUrl } from "@/lib/sheets-rules";

export interface DailyProductionEntry {
  date: string;
  produced: number;
  completed: number;
  notes: string;
}

export interface UserMonthlyMetric {
  userId?: string;
  username: string;
  displayName: string;
  assigned: number;
  produced: number;
  completed: number;
  qcChecked: number;
  correctMatch: number;
  wrongMatch: number;
  skipCount: number;
  qcErrors: number;
  productivityPercentage?: number | null;
  minusPercentage?: number | null;
  overallQualityPercentage?: number | null;
  hideProductivity?: boolean;
  hideQuality?: boolean;
}

export interface MonthlyTeamPercentageOverrides {
  overallProductionPercentage?: number | null;
  overallProductionMinusPercentage?: number | null;
  overallQualityPercentage?: number | null;
  overallQualityMinusPercentage?: number | null;
}

export interface MonthlySummaryInput {
  year: number;
  month: number;
  totalProduction: number;
  completedProduction: number;
  productionTarget: number;
  qcTotalChecked: number;
  qcCorrectMatch: number;
  qcWrongMatch: number;
  qcSkipCount: number;
  qcErrors: number;
  dailyProduction: DailyProductionEntry[];
  userMetrics: UserMonthlyMetric[];
  notes: string;
  sheetUrl?: string;
  teamPercentages?: MonthlyTeamPercentageOverrides;
}

export interface MonthlySummaryRecord extends MonthlySummaryInput {
  id: string;
  sheetUrl: string;
  updatedBy: string | null;
  updatedByUsername: string;
  createdAt: string;
  updatedAt: string;
}

export type StandingTier = "highest" | "lowest" | "normal";

export const MIN_QUALITY_CRITERION = 98;

export interface UserMonthlyComputed extends UserMonthlyMetric {
  completionPercentage: number | null;
  minusPercentage: number | null;
  qualityPercentage: number | null;
  qualityMinusPercentage: number | null;
  correctMatchPercentage: number | null;
  errorRatePercentage: number | null;
  productivityStanding: StandingTier;
  qualityStanding: StandingTier;
}

export interface MonthlyComputedStats {
  totalProduction: number;
  completedProduction: number;
  productionTarget: number;
  remainingProduction: number;
  completionPercentage: number | null;
  overallProductionMinusPercentage: number | null;
  dailyTotalProduced: number;
  dailyTotalCompleted: number;
  activeDaysCount: number;
  avgDailyProduction: number | null;
  userTotalAssigned: number;
  userTotalProduced: number;
  userTotalCompleted: number;
  qcTotalChecked: number;
  qcCorrectMatch: number;
  qcWrongMatch: number;
  qcSkipCount: number;
  qcErrors: number;
  overallQualityPercentage: number | null;
  overallQualityMinusPercentage: number | null;
  correctMatchPercentage: number | null;
  errorRatePercentage: number | null;
  userBreakdown: UserMonthlyComputed[];
}

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export const SHORT_MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function formatMonthLabel(year: number, month: number): string {
  const name = MONTH_NAMES[month - 1] ?? `Month ${month}`;
  return `${name} ${year}`;
}

export function formatShortMonthLabel(year: number, month: number): string {
  const name = SHORT_MONTH_NAMES[month - 1] ?? `M${month}`;
  return `${name} ${year}`;
}

export function defaultMonthYear(now: Date = new Date()): { year: number; month: number } {
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
  };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function monthDateBounds(year: number, month: number): { min: string; max: string } {
  const ym = monthKey(year, month);
  const lastDay = String(daysInMonth(year, month)).padStart(2, "0");
  return { min: `${ym}-01`, max: `${ym}-${lastDay}` };
}

export function isValidDateForMonth(dateStr: string, year: number, month: number): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y !== year || m !== month) return false;
  const maxDay = daysInMonth(year, month);
  return d >= 1 && d <= maxDay;
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeOptionalPct(val: unknown, max = 999.9): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return round1(clamp(n, 0, max));
}

function normalizeOptionalQualityPct(val: unknown, max = 100): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return round2(clamp(n, 0, max));
}

export function computeMinusPercentage(pct: number | null): number | null {
  if (pct === null) return null;
  return round1(Math.max(0, 100 - pct));
}

export function computeQualityMinusPercentage(
  pct: number | null,
  minCriterion = MIN_QUALITY_CRITERION,
): number | null {
  if (pct === null) return null;
  return round2(Math.max(0, minCriterion - pct));
}

export function computeOverallQualityMinusPercentage(pct: number | null): number | null {
  if (pct === null) return null;
  return round2(Math.max(0, 100 - pct));
}

export function computeQualityMetrics(input: {
  totalChecked: number;
  correctMatch: number;
  wrongMatch: number;
  skipCount: number;
  qcErrors: number;
}): {
  effectiveChecked: number;
  overallQualityPercentage: number | null;
  correctMatchPercentage: number | null;
  errorRatePercentage: number | null;
} {
  const verdictSum = input.correctMatch + input.wrongMatch + input.skipCount;
  const effectiveChecked = input.totalChecked > 0 ? input.totalChecked : verdictSum;
  if (effectiveChecked <= 0) {
    return {
      effectiveChecked: 0,
      overallQualityPercentage: null,
      correctMatchPercentage: null,
      errorRatePercentage: null,
    };
  }

  const correctMatchPercentage = round1(
    clamp((input.correctMatch / effectiveChecked) * 100, 0, 100),
  );
  const errorRatePercentage = round1(clamp((input.qcErrors / effectiveChecked) * 100, 0, 100));

  let overallQualityPercentage: number;
  if (input.qcErrors > 0) {
    overallQualityPercentage = round1(
      clamp(((effectiveChecked - input.qcErrors) / effectiveChecked) * 100, 0, 100),
    );
  } else if (input.correctMatch > 0 || input.wrongMatch > 0) {
    overallQualityPercentage = correctMatchPercentage;
  } else {
    overallQualityPercentage = 100;
  }

  return {
    effectiveChecked,
    overallQualityPercentage,
    correctMatchPercentage,
    errorRatePercentage,
  };
}

export function computeCompletionPercentage(input: {
  totalProduction: number;
  completedProduction: number;
  productionTarget: number;
}): number | null {
  if (input.productionTarget > 0) {
    const achieved =
      input.completedProduction > 0 ? input.completedProduction : input.totalProduction;
    return round1(clamp((achieved / input.productionTarget) * 100, 0, 999.9));
  }
  if (input.totalProduction > 0 && input.completedProduction > 0) {
    return round1(clamp((input.completedProduction / input.totalProduction) * 100, 0, 100));
  }
  return null;
}

function assignStandingTiers(values: ReadonlyArray<number | null>): StandingTier[] {
  const numeric = values.filter((v): v is number => v !== null);
  if (numeric.length === 0) {
    return values.map(() => "normal");
  }
  const maxVal = Math.max(...numeric);
  const minVal = Math.min(...numeric);
  return values.map((v) => {
    if (v === null) return "normal";
    if (numeric.length === 1) return "highest";
    if (maxVal === minVal) return "normal";
    if (v === maxVal) return "highest";
    if (v === minVal) return "lowest";
    return "normal";
  });
}

export function filterAndRankUsersForSection(
  rows: ReadonlyArray<UserMonthlyComputed>,
  section: "productivity" | "quality",
): UserMonthlyComputed[] {
  const visible =
    section === "productivity"
      ? rows.filter((u) => !u.hideProductivity)
      : rows.filter((u) => !u.hideQuality);

  if (section === "productivity") {
    const tiers = assignStandingTiers(visible.map((u) => u.completionPercentage));
    return visible.map((u, idx) => ({
      ...u,
      productivityStanding: tiers[idx] ?? "normal",
    }));
  }

  const tiers = assignStandingTiers(visible.map((u) => u.qualityPercentage));
  return visible.map((u, idx) => ({
    ...u,
    qualityStanding: tiers[idx] ?? "normal",
  }));
}

function simpleAverage2(values: ReadonlyArray<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null);
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, v) => acc + v, 0);
  return round2(sum / valid.length);
}

function weightedOrSimpleAverage(
  items: ReadonlyArray<{ value: number | null; weight: number }>,
): number | null {
  const valid = items.filter(
    (item): item is { value: number; weight: number } => item.value !== null,
  );
  if (valid.length === 0) return null;
  const totalWeight = valid.reduce((sum, item) => sum + (item.weight > 0 ? item.weight : 0), 0);
  if (totalWeight > 0) {
    const weightedSum = valid.reduce(
      (sum, item) => sum + item.value * (item.weight > 0 ? item.weight : 0),
      0,
    );
    return round1(weightedSum / totalWeight);
  }
  const simpleSum = valid.reduce((sum, item) => sum + item.value, 0);
  return round1(simpleSum / valid.length);
}

export function computeMonthlySummaryStats(
  record: MonthlySummaryInput | null,
): MonthlyComputedStats {
  if (!record) {
    return {
      totalProduction: 0,
      completedProduction: 0,
      productionTarget: 0,
      remainingProduction: 0,
      completionPercentage: null,
      overallProductionMinusPercentage: null,
      dailyTotalProduced: 0,
      dailyTotalCompleted: 0,
      activeDaysCount: 0,
      avgDailyProduction: null,
      userTotalAssigned: 0,
      userTotalProduced: 0,
      userTotalCompleted: 0,
      qcTotalChecked: 0,
      qcCorrectMatch: 0,
      qcWrongMatch: 0,
      qcSkipCount: 0,
      qcErrors: 0,
      overallQualityPercentage: null,
      overallQualityMinusPercentage: null,
      correctMatchPercentage: null,
      errorRatePercentage: null,
      userBreakdown: [],
    };
  }

  const dailyTotalProduced = record.dailyProduction.reduce((sum, d) => sum + d.produced, 0);
  const dailyTotalCompleted = record.dailyProduction.reduce((sum, d) => sum + d.completed, 0);
  const activeDaysCount = record.dailyProduction.filter(
    (d) => d.produced > 0 || d.completed > 0,
  ).length;

  const userTotalAssigned = record.userMetrics.reduce((sum, u) => sum + u.assigned, 0);
  const userTotalProduced = record.userMetrics.reduce((sum, u) => sum + u.produced, 0);
  const userTotalCompleted = record.userMetrics.reduce((sum, u) => sum + u.completed, 0);

  const totalProduction =
    record.totalProduction > 0
      ? record.totalProduction
      : dailyTotalProduced > 0
        ? dailyTotalProduced
        : userTotalProduced;

  const completedProduction =
    record.completedProduction > 0
      ? record.completedProduction
      : dailyTotalCompleted > 0
        ? dailyTotalCompleted
        : userTotalCompleted;

  const productionTarget = record.productionTarget;
  const remainingTargetBase = productionTarget > 0 ? productionTarget : totalProduction;
  const remainingProduction = Math.max(0, remainingTargetBase - completedProduction);

  const avgDailyProduction =
    activeDaysCount > 0 ? round1(dailyTotalProduced / activeDaysCount) : null;

  const userQcCheckedSum = record.userMetrics.reduce((sum, u) => sum + u.qcChecked, 0);
  const userCorrectSum = record.userMetrics.reduce((sum, u) => sum + u.correctMatch, 0);
  const userWrongSum = record.userMetrics.reduce((sum, u) => sum + u.wrongMatch, 0);
  const userSkipSum = record.userMetrics.reduce((sum, u) => sum + u.skipCount, 0);
  const userErrorsSum = record.userMetrics.reduce((sum, u) => sum + u.qcErrors, 0);

  const qcCorrectMatch = record.qcCorrectMatch > 0 ? record.qcCorrectMatch : userCorrectSum;
  const qcWrongMatch = record.qcWrongMatch > 0 ? record.qcWrongMatch : userWrongSum;
  const qcSkipCount = record.qcSkipCount > 0 ? record.qcSkipCount : userSkipSum;
  const qcErrors = record.qcErrors > 0 ? record.qcErrors : userErrorsSum;
  const qcTotalChecked =
    record.qcTotalChecked > 0
      ? record.qcTotalChecked
      : userQcCheckedSum > 0
        ? userQcCheckedSum
        : qcCorrectMatch + qcWrongMatch + qcSkipCount;

  const quality = computeQualityMetrics({
    totalChecked: qcTotalChecked,
    correctMatch: qcCorrectMatch,
    wrongMatch: qcWrongMatch,
    skipCount: qcSkipCount,
    qcErrors,
  });

  const rawUsers = record.userMetrics.map((u) => {
    const uQuality = computeQualityMetrics({
      totalChecked: u.qcChecked,
      correctMatch: u.correctMatch,
      wrongMatch: u.wrongMatch,
      skipCount: u.skipCount,
      qcErrors: u.qcErrors,
    });
    const computedCompletion =
      u.assigned > 0
        ? round1(clamp(((u.completed > 0 ? u.completed : u.produced) / u.assigned) * 100, 0, 999.9))
        : u.produced > 0 && u.completed > 0
          ? round1(clamp((u.completed / u.produced) * 100, 0, 100))
          : null;

    const explicitProd = normalizeOptionalPct(u.productivityPercentage, 999.9);
    const completionPercentage = explicitProd ?? computedCompletion;

    const explicitMinus = normalizeOptionalPct(u.minusPercentage, 999.9);
    const minusPercentage = explicitMinus ?? computeMinusPercentage(completionPercentage);

    const explicitQuality = normalizeOptionalQualityPct(u.overallQualityPercentage, 100);
    const qualityPercentage = explicitQuality ?? uQuality.overallQualityPercentage;
    const qualityMinusPercentage = computeQualityMinusPercentage(qualityPercentage);

    return {
      ...u,
      completionPercentage,
      minusPercentage,
      qualityPercentage,
      qualityMinusPercentage,
      correctMatchPercentage: uQuality.correctMatchPercentage,
      errorRatePercentage:
        uQuality.errorRatePercentage ??
        (qualityPercentage !== null ? computeMinusPercentage(qualityPercentage) : null),
    };
  });

  const prodTiers = assignStandingTiers(rawUsers.map((u) => u.completionPercentage));
  const qualTiers = assignStandingTiers(rawUsers.map((u) => u.qualityPercentage));

  const userBreakdown: UserMonthlyComputed[] = rawUsers.map((u, idx) => ({
    ...u,
    productivityStanding: prodTiers[idx] ?? "normal",
    qualityStanding: qualTiers[idx] ?? "normal",
  }));

  const teamOverride = record.teamPercentages;
  const computedTeamProd = computeCompletionPercentage({
    totalProduction,
    completedProduction,
    productionTarget,
  });
  const avgUserProd = weightedOrSimpleAverage(
    userBreakdown.map((u) => ({
      value: u.completionPercentage,
      weight: u.assigned > 0 ? u.assigned : u.produced,
    })),
  );
  const completionPercentage =
    normalizeOptionalPct(teamOverride?.overallProductionPercentage, 999.9) ??
    computedTeamProd ??
    avgUserProd;

  const avgUserProdMinus = weightedOrSimpleAverage(
    userBreakdown.map((u) => ({
      value: u.minusPercentage,
      weight: u.assigned > 0 ? u.assigned : u.produced,
    })),
  );
  const overallProductionMinusPercentage =
    normalizeOptionalPct(teamOverride?.overallProductionMinusPercentage, 999.9) ??
    computeMinusPercentage(completionPercentage) ??
    avgUserProdMinus;

  const hasExplicitUserQuality = record.userMetrics.some(
    (u) => u.overallQualityPercentage !== null && u.overallQualityPercentage !== undefined,
  );
  const hasCountBasedTeamQuality = qcCorrectMatch > 0 || qcWrongMatch > 0 || qcErrors > 0;
  const avgUserQuality = hasExplicitUserQuality
    ? simpleAverage2(userBreakdown.map((u) => u.qualityPercentage))
    : weightedOrSimpleAverage(
        userBreakdown.map((u) => ({
          value: u.qualityPercentage,
          weight: u.qcChecked,
        })),
      );
  const overallQualityPercentage =
    normalizeOptionalQualityPct(teamOverride?.overallQualityPercentage, 100) ??
    (hasExplicitUserQuality || !hasCountBasedTeamQuality
      ? avgUserQuality
      : quality.overallQualityPercentage) ??
    quality.overallQualityPercentage ??
    avgUserQuality;

  const overallQualityMinusPercentage =
    normalizeOptionalQualityPct(teamOverride?.overallQualityMinusPercentage, 100) ??
    computeOverallQualityMinusPercentage(overallQualityPercentage);

  return {
    totalProduction,
    completedProduction,
    productionTarget,
    remainingProduction,
    completionPercentage,
    overallProductionMinusPercentage,
    dailyTotalProduced,
    dailyTotalCompleted,
    activeDaysCount,
    avgDailyProduction,
    userTotalAssigned,
    userTotalProduced,
    userTotalCompleted,
    qcTotalChecked: quality.effectiveChecked,
    qcCorrectMatch,
    qcWrongMatch,
    qcSkipCount,
    qcErrors,
    overallQualityPercentage,
    overallQualityMinusPercentage,
    correctMatchPercentage: quality.correctMatchPercentage,
    errorRatePercentage:
      quality.errorRatePercentage ??
      (overallQualityPercentage !== null ? computeMinusPercentage(overallQualityPercentage) : null),
    userBreakdown,
  };
}

export function sortMonthlySummaries(
  records: ReadonlyArray<MonthlySummaryRecord>,
): MonthlySummaryRecord[] {
  return [...records].sort((a, b) => (b.year !== a.year ? b.year - a.year : b.month - a.month));
}

function toNonNegativeInt(val: unknown, label: string): number {
  const num =
    typeof val === "number" ? val : typeof val === "string" && val.trim() !== "" ? Number(val) : 0;
  if (!Number.isFinite(num) || num < 0 || !Number.isInteger(num) || num > 1_000_000_000) {
    throw new Error(`${label} must be a non-negative whole number.`);
  }
  return num;
}

export function validateAndSanitizeMonthlySummaryInput(
  raw: MonthlySummaryInput,
): MonthlySummaryInput {
  const year = Number(raw.year);
  const month = Number(raw.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error("Select a valid year between 2000 and 2100.");
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("Select a valid month between January and December.");
  }

  const dailyMap = new Map<string, DailyProductionEntry>();
  for (const entry of raw.dailyProduction ?? []) {
    const date = typeof entry.date === "string" ? entry.date.trim() : "";
    if (!date) continue;
    if (!isValidDateForMonth(date, year, month)) {
      throw new Error(
        `Daily entry date "${date}" does not belong to ${formatMonthLabel(year, month)}.`,
      );
    }
    const produced = toNonNegativeInt(entry.produced, `Produced count for ${date}`);
    const completed = toNonNegativeInt(entry.completed, `Completed count for ${date}`);
    const notes = typeof entry.notes === "string" ? entry.notes.trim().slice(0, 240) : "";
    dailyMap.set(date, { date, produced, completed, notes });
  }
  const dailyProduction = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));

  const userMap = new Map<string, UserMonthlyMetric>();
  for (const item of raw.userMetrics ?? []) {
    const username = typeof item.username === "string" ? item.username.trim().slice(0, 60) : "";
    const displayName =
      typeof item.displayName === "string" && item.displayName.trim()
        ? item.displayName.trim().slice(0, 80)
        : username;
    if (!username) {
      throw new Error("Each user row must have a username or member selected.");
    }
    const prodPct = normalizeOptionalPct(item.productivityPercentage, 999.9);
    const minusPct = normalizeOptionalPct(item.minusPercentage, 999.9);
    const qualPct = normalizeOptionalQualityPct(item.overallQualityPercentage, 100);

    const key = username.toLowerCase();
    userMap.set(key, {
      ...(typeof item.userId === "string" && item.userId.trim()
        ? { userId: item.userId.trim() }
        : {}),
      username,
      displayName,
      assigned: toNonNegativeInt(item.assigned, `Assigned count for ${displayName}`),
      produced: toNonNegativeInt(item.produced, `Produced count for ${displayName}`),
      completed: toNonNegativeInt(item.completed, `Completed count for ${displayName}`),
      qcChecked: toNonNegativeInt(item.qcChecked, `QC checked count for ${displayName}`),
      correctMatch: toNonNegativeInt(item.correctMatch, `Correct Match count for ${displayName}`),
      wrongMatch: toNonNegativeInt(item.wrongMatch, `Wrong Match count for ${displayName}`),
      skipCount: toNonNegativeInt(item.skipCount, `Skip count for ${displayName}`),
      qcErrors: toNonNegativeInt(item.qcErrors, `QC errors count for ${displayName}`),
      ...(prodPct !== null ? { productivityPercentage: prodPct } : {}),
      ...(minusPct !== null ? { minusPercentage: minusPct } : {}),
      ...(qualPct !== null ? { overallQualityPercentage: qualPct } : {}),
      ...(item.hideProductivity === true ? { hideProductivity: true } : {}),
      ...(item.hideQuality === true ? { hideQuality: true } : {}),
    });
  }
  const userMetrics = [...userMap.values()].sort((a, b) =>
    a.displayName.localeCompare(b.displayName),
  );

  const tp = raw.teamPercentages;
  const cleanTeamPercentages: MonthlyTeamPercentageOverrides | undefined = tp
    ? {
        ...(normalizeOptionalPct(tp.overallProductionPercentage, 999.9) !== null
          ? {
              overallProductionPercentage: normalizeOptionalPct(
                tp.overallProductionPercentage,
                999.9,
              ),
            }
          : {}),
        ...(normalizeOptionalPct(tp.overallProductionMinusPercentage, 999.9) !== null
          ? {
              overallProductionMinusPercentage: normalizeOptionalPct(
                tp.overallProductionMinusPercentage,
                999.9,
              ),
            }
          : {}),
        ...(normalizeOptionalQualityPct(tp.overallQualityPercentage, 100) !== null
          ? {
              overallQualityPercentage: normalizeOptionalQualityPct(
                tp.overallQualityPercentage,
                100,
              ),
            }
          : {}),
        ...(normalizeOptionalQualityPct(tp.overallQualityMinusPercentage, 100) !== null
          ? {
              overallQualityMinusPercentage: normalizeOptionalQualityPct(
                tp.overallQualityMinusPercentage,
                100,
              ),
            }
          : {}),
      }
    : undefined;

  return {
    year,
    month,
    totalProduction: toNonNegativeInt(raw.totalProduction, "Total monthly production"),
    completedProduction: toNonNegativeInt(raw.completedProduction, "Completed production"),
    productionTarget: toNonNegativeInt(raw.productionTarget, "Monthly production target"),
    qcTotalChecked: toNonNegativeInt(raw.qcTotalChecked, "Total QC checked"),
    qcCorrectMatch: toNonNegativeInt(raw.qcCorrectMatch, "Correct Match count"),
    qcWrongMatch: toNonNegativeInt(raw.qcWrongMatch, "Wrong Match count"),
    qcSkipCount: toNonNegativeInt(raw.qcSkipCount, "Skip count"),
    qcErrors: toNonNegativeInt(raw.qcErrors, "QC errors count"),
    dailyProduction,
    userMetrics,
    notes: typeof raw.notes === "string" ? raw.notes.trim().slice(0, 1800) : "",
    sheetUrl: (() => {
      const candidate = typeof raw.sheetUrl === "string" ? raw.sheetUrl.trim().slice(0, 1000) : "";
      if (!candidate) return "";
      if (!parseSheetUrl(candidate)) {
        throw new Error(
          "Google Sheet link must be a valid URL like https://docs.google.com/spreadsheets/d/...",
        );
      }
      return candidate;
    })(),
    ...(cleanTeamPercentages && Object.keys(cleanTeamPercentages).length > 0
      ? { teamPercentages: cleanTeamPercentages }
      : {}),
  };
}

export function createEmptyMonthlyInput(year: number, month: number): MonthlySummaryInput {
  return {
    year,
    month,
    totalProduction: 0,
    completedProduction: 0,
    productionTarget: 0,
    qcTotalChecked: 0,
    qcCorrectMatch: 0,
    qcWrongMatch: 0,
    qcSkipCount: 0,
    qcErrors: 0,
    dailyProduction: [],
    userMetrics: [],
    notes: "",
    sheetUrl: "",
  };
}
