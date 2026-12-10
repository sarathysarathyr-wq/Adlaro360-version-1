import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  LayoutGrid,
  Link2,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useShell } from "@/components/matchqa/shell-context";
import {
  IndividualProductivityChart,
  IndividualQualityChart,
  OverallProductionChart,
  OverallQualityChart,
} from "@/components/monthly-summary/MonthlySummaryCharts";
import {
  MonthlySummaryEditorModal,
  type EditorTab,
} from "@/components/monthly-summary/MonthlySummaryEditorModal";
import {
  mergeParsedSheetIntoInput,
  parseSpreadsheetTextToMonthlyData,
} from "@/lib/google-sheet-parser";
import { fetchMonthlyGoogleSheetCsv } from "@/lib/monthly-sheet-sync.functions";
import { teamQuery } from "@/lib/matchqa-data";
import {
  monthlySummariesQuery,
  saveMonthlySummary,
  useLiveMonthlySummaries,
} from "@/lib/monthly-summary";
import {
  MONTH_NAMES,
  computeMonthlySummaryStats,
  createEmptyMonthlyInput,
  defaultMonthYear,
  filterAndRankUsersForSection,
  formatMonthLabel,
  type MonthlySummaryInput,
  type MonthlySummaryRecord,
  type StandingTier,
  type UserMonthlyComputed,
} from "@/lib/monthly-summary-rules";
import { parseSheetUrl, sheetEmbedUrl } from "@/lib/sheets-rules";
import type { Me, TeamMember } from "@/lib/types";

const AUTO_REFRESH_INTERVAL_MS = 15_000;

function formatPct(value: number | null): string {
  if (value === null) return "—";
  const rounded2 = Math.round(value * 100) / 100;
  return Math.abs(rounded2 * 10 - Math.round(rounded2 * 10)) > 1e-6
    ? `${rounded2.toFixed(2)}%`
    : `${rounded2.toFixed(1)}%`;
}

function formatUpdatedTimestamp(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString([], {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTimeOnly(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function buildRecordFingerprint(input: MonthlySummaryInput): string {
  return JSON.stringify({
    year: input.year,
    month: input.month,
    totalProduction: input.totalProduction,
    completedProduction: input.completedProduction,
    productionTarget: input.productionTarget,
    qcTotalChecked: input.qcTotalChecked,
    qcCorrectMatch: input.qcCorrectMatch,
    qcWrongMatch: input.qcWrongMatch,
    qcSkipCount: input.qcSkipCount,
    qcErrors: input.qcErrors,
    teamPercentages: input.teamPercentages ?? null,
    userMetrics: input.userMetrics,
    sheetUrl: input.sheetUrl ?? "",
  });
}

function sortByProductivity(rows: ReadonlyArray<UserMonthlyComputed>): UserMonthlyComputed[] {
  return [...rows].sort((a, b) => {
    const av = a.completionPercentage ?? -1;
    const bv = b.completionPercentage ?? -1;
    if (bv !== av) return bv - av;
    return a.displayName.localeCompare(b.displayName);
  });
}

function sortByQuality(rows: ReadonlyArray<UserMonthlyComputed>): UserMonthlyComputed[] {
  return [...rows].sort((a, b) => {
    const av = a.qualityPercentage ?? -1;
    const bv = b.qualityPercentage ?? -1;
    if (bv !== av) return bv - av;
    return a.displayName.localeCompare(b.displayName);
  });
}

function standingLabel(standing: StandingTier, rankNumber?: number): string {
  const prefix = rankNumber ? `#${rankNumber}` : "";
  if (standing === "highest") return prefix ? `${prefix} · Highest` : "Highest";
  if (standing === "lowest") return prefix ? `${prefix} · Lowest` : "Lowest";
  return prefix || "—";
}

function rowHighlightClass(standing: StandingTier): string | undefined {
  if (standing === "highest") return "ms-row-highest";
  if (standing === "lowest") return "ms-row-lowest";
  return undefined;
}

function qualityToneClass(pct: number | null): string {
  if (pct === null) return "";
  if (pct >= 98) return "qd-good";
  if (pct >= 95) return "qd-warn";
  return "ms-bad";
}

export interface MonthlySummaryViewProps {
  me: Me;
  summaries: MonthlySummaryRecord[];
  team: TeamMember[];
  onRefresh?: () => Promise<void>;
  refreshing?: boolean;
  loadError?: string;
}

type PageViewMode = "summary" | "sheet";

export function MonthlySummaryView({
  me,
  summaries,
  team,
  onRefresh,
  refreshing = false,
  loadError = "",
}: MonthlySummaryViewProps) {
  const isAdmin = me.role === "admin";
  const fallbackPeriod = useMemo(() => defaultMonthYear(), []);
  const [manualPeriod, setManualPeriod] = useState<{
    year: number;
    month: number;
  } | null>(null);
  const [viewMode, setViewMode] = useState<PageViewMode>("summary");
  const [showSheetConfig, setShowSheetConfig] = useState(false);
  const [editorState, setEditorState] = useState<{ open: boolean; tab: EditorTab }>({
    open: false,
    tab: "sheet",
  });
  const [quickSheetUrl, setQuickSheetUrl] = useState("");
  const [quickSheetBusy, setQuickSheetBusy] = useState(false);
  const [quickSheetError, setQuickSheetError] = useState("");
  const [liveSheetOverride, setLiveSheetOverride] = useState<{
    key: string;
    input: MonthlySummaryInput;
    syncedAt: string;
  } | null>(null);
  const [autoSyncing, setAutoSyncing] = useState(false);
  const [openVisPanel, setOpenVisPanel] = useState<"productivity" | "quality" | null>(null);
  const [visibilityOverride, setVisibilityOverride] = useState<{
    key: string;
    hiddenProd: Record<string, boolean>;
    hiddenQual: Record<string, boolean>;
  } | null>(null);

  const selectedYear = manualPeriod?.year ?? summaries[0]?.year ?? fallbackPeriod.year;
  const selectedMonth = manualPeriod?.month ?? summaries[0]?.month ?? fallbackPeriod.month;
  const periodKey = `${selectedYear}-${selectedMonth}`;

  const queryClient = useQueryClient();
  const { showToast } = useShell();

  const currentYearNow = new Date().getFullYear();
  const yearOptions = useMemo(() => {
    const years = new Set<number>([
      currentYearNow - 2,
      currentYearNow - 1,
      currentYearNow,
      currentYearNow + 1,
      selectedYear,
    ]);
    for (const s of summaries) years.add(s.year);
    return [...years].sort((a, b) => b - a);
  }, [currentYearNow, selectedYear, summaries]);

  const savedRecord = useMemo(
    () => summaries.find((s) => s.year === selectedYear && s.month === selectedMonth) ?? null,
    [summaries, selectedYear, selectedMonth],
  );

  const baseInput: MonthlySummaryInput | null = useMemo(() => {
    if (liveSheetOverride && liveSheetOverride.key === periodKey) {
      return liveSheetOverride.input;
    }
    return savedRecord;
  }, [liveSheetOverride, periodKey, savedRecord]);

  const activeInput: MonthlySummaryInput | null = useMemo(() => {
    if (!baseInput) return null;
    if (!visibilityOverride || visibilityOverride.key !== periodKey) {
      return baseInput;
    }
    const nextUsers = baseInput.userMetrics.map((u) => {
      const key = u.username.toLowerCase();
      const hideProd = visibilityOverride.hiddenProd[key] ?? false;
      const hideQual = visibilityOverride.hiddenQual[key] ?? false;
      const copy = { ...u };
      if (hideProd) copy.hideProductivity = true;
      else delete copy.hideProductivity;
      if (hideQual) copy.hideQuality = true;
      else delete copy.hideQuality;
      return copy;
    });
    return { ...baseInput, userMetrics: nextUsers };
  }, [baseInput, periodKey, visibilityOverride]);

  const stats = useMemo(() => computeMonthlySummaryStats(activeInput), [activeInput]);
  const allProductivityRows = useMemo(
    () => sortByProductivity(stats.userBreakdown),
    [stats.userBreakdown],
  );
  const allQualityRows = useMemo(() => sortByQuality(stats.userBreakdown), [stats.userBreakdown]);
  const productivityRows = useMemo(
    () => filterAndRankUsersForSection(allProductivityRows, "productivity"),
    [allProductivityRows],
  );
  const qualityRows = useMemo(
    () => filterAndRankUsersForSection(allQualityRows, "quality"),
    [allQualityRows],
  );

  const linkedSheetUrl = savedRecord?.sheetUrl ?? "";
  const embeddedSheetSrc = linkedSheetUrl
    ? sheetEmbedUrl(linkedSheetUrl, me.role, isAdmin ? "edit" : "view")
    : null;

  const savedFingerprintRef = useRef<string>("");
  useEffect(() => {
    savedFingerprintRef.current = savedRecord ? buildRecordFingerprint(savedRecord) : "";
  }, [savedRecord]);

  const syncInFlightRef = useRef(false);

  const syncLinkedSheet = useCallback(
    async (options?: { manual?: boolean; persistIfAdmin?: boolean }) => {
      if (!savedRecord?.sheetUrl || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      if (options?.manual) setAutoSyncing(true);
      try {
        const result = await fetchMonthlyGoogleSheetCsv({
          data: {
            sheetUrl: savedRecord.sheetUrl,
            year: savedRecord.year,
            month: savedRecord.month,
          },
        });
        if (!result?.csvText) return;

        const parsed = parseSpreadsheetTextToMonthlyData(
          result.csvText,
          savedRecord.year,
          savedRecord.month,
          team,
        );
        const rawMerged = mergeParsedSheetIntoInput(savedRecord, parsed, {
          replaceFromSheet: true,
        });
        const merged =
          visibilityOverride &&
          visibilityOverride.key === `${savedRecord.year}-${savedRecord.month}`
            ? {
                ...rawMerged,
                userMetrics: rawMerged.userMetrics.map((u) => {
                  const key = u.username.toLowerCase();
                  const hideProd = visibilityOverride.hiddenProd[key] ?? false;
                  const hideQual = visibilityOverride.hiddenQual[key] ?? false;
                  const copy = { ...u };
                  if (hideProd) copy.hideProductivity = true;
                  else delete copy.hideProductivity;
                  if (hideQual) copy.hideQuality = true;
                  else delete copy.hideQuality;
                  return copy;
                }),
              }
            : rawMerged;
        const syncedAt = new Date().toISOString();

        setLiveSheetOverride({
          key: `${savedRecord.year}-${savedRecord.month}`,
          input: merged,
          syncedAt,
        });

        const nextFingerprint = buildRecordFingerprint(merged);
        if (
          options?.persistIfAdmin !== false &&
          isAdmin &&
          nextFingerprint !== savedFingerprintRef.current
        ) {
          savedFingerprintRef.current = nextFingerprint;
          await saveMonthlySummary(merged, {
            userId: me.id,
            actorName: me.name || me.username,
          });
          await queryClient.invalidateQueries({ queryKey: ["monthly-summaries"] });
        }
        if (options?.manual) {
          setQuickSheetError("");
        }
      } catch (err) {
        if (options?.manual) {
          const msg =
            err instanceof Error ? err.message : "Could not refresh data from Google Sheet.";
          setQuickSheetError(msg);
          showToast(msg);
        }
      } finally {
        syncInFlightRef.current = false;
        if (options?.manual) setAutoSyncing(false);
      }
    },
    [isAdmin, me.id, me.name, me.username, queryClient, savedRecord, showToast, team],
  );

  // Automatically refresh dashboard whenever the connected Google Sheet changes
  useEffect(() => {
    if (!savedRecord?.sheetUrl) return;

    void syncLinkedSheet({ manual: false, persistIfAdmin: true });

    const intervalId = window.setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void syncLinkedSheet({ manual: false, persistIfAdmin: true });
      }
    }, AUTO_REFRESH_INTERVAL_MS);

    const onVisibleOrFocus = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void syncLinkedSheet({ manual: false, persistIfAdmin: true });
      }
    };

    window.addEventListener("focus", onVisibleOrFocus);
    document.addEventListener("visibilitychange", onVisibleOrFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onVisibleOrFocus);
      document.removeEventListener("visibilitychange", onVisibleOrFocus);
    };
  }, [savedRecord?.sheetUrl, savedRecord?.year, savedRecord?.month, syncLinkedSheet]);

  const persistVisibilityMaps = useCallback(
    async (nextProdMap: Record<string, boolean>, nextQualMap: Record<string, boolean>) => {
      if (!isAdmin || !activeInput) return;
      setVisibilityOverride({
        key: periodKey,
        hiddenProd: nextProdMap,
        hiddenQual: nextQualMap,
      });

      const nextUsers = activeInput.userMetrics.map((u) => {
        const key = u.username.toLowerCase();
        const hideProd = nextProdMap[key] ?? false;
        const hideQual = nextQualMap[key] ?? false;
        const copy = { ...u };
        if (hideProd) copy.hideProductivity = true;
        else delete copy.hideProductivity;
        if (hideQual) copy.hideQuality = true;
        else delete copy.hideQuality;
        return copy;
      });
      const updatedInput: MonthlySummaryInput = { ...activeInput, userMetrics: nextUsers };
      if (liveSheetOverride && liveSheetOverride.key === periodKey) {
        setLiveSheetOverride({
          key: periodKey,
          input: updatedInput,
          syncedAt: liveSheetOverride.syncedAt,
        });
      }

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) return;
        await saveMonthlySummary(updatedInput, {
          userId: me.id,
          actorName: me.name || me.username,
        });
        await queryClient.invalidateQueries({ queryKey: ["monthly-summaries"] });
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not save visibility settings.");
      }
    },
    [
      activeInput,
      isAdmin,
      liveSheetOverride,
      me.id,
      me.name,
      me.username,
      periodKey,
      queryClient,
      showToast,
    ],
  );

  const buildCurrentVisibilityMaps = useCallback(() => {
    const hiddenProd: Record<string, boolean> = {};
    const hiddenQual: Record<string, boolean> = {};
    for (const u of activeInput?.userMetrics ?? []) {
      const key = u.username.toLowerCase();
      if (u.hideProductivity) hiddenProd[key] = true;
      if (u.hideQuality) hiddenQual[key] = true;
    }
    return { hiddenProd, hiddenQual };
  }, [activeInput]);

  const handleToggleEmployeeVisibility = (
    section: "productivity" | "quality",
    username: string,
  ) => {
    const key = username.toLowerCase();
    const { hiddenProd, hiddenQual } = buildCurrentVisibilityMaps();
    if (section === "productivity") {
      const nextProd = { ...hiddenProd };
      if (nextProd[key]) delete nextProd[key];
      else nextProd[key] = true;
      void persistVisibilityMaps(nextProd, hiddenQual);
    } else {
      const nextQual = { ...hiddenQual };
      if (nextQual[key]) delete nextQual[key];
      else nextQual[key] = true;
      void persistVisibilityMaps(hiddenProd, nextQual);
    }
  };

  const handleBulkVisibility = (section: "productivity" | "quality", visible: boolean) => {
    const { hiddenProd, hiddenQual } = buildCurrentVisibilityMaps();
    if (section === "productivity") {
      const nextProd: Record<string, boolean> = {};
      if (!visible) {
        for (const u of activeInput?.userMetrics ?? []) {
          nextProd[u.username.toLowerCase()] = true;
        }
      }
      void persistVisibilityMaps(nextProd, hiddenQual);
    } else {
      const nextQual: Record<string, boolean> = {};
      if (!visible) {
        for (const u of activeInput?.userMetrics ?? []) {
          nextQual[u.username.toLowerCase()] = true;
        }
      }
      void persistVisibilityMaps(hiddenProd, nextQual);
    }
  };

  const stepMonth = (delta: number) => {
    const totalMonths = selectedYear * 12 + (selectedMonth - 1) + delta;
    const nextYear = Math.floor(totalMonths / 12);
    const nextMonth = (totalMonths % 12) + 1;
    if (nextYear < 2000 || nextYear > 2100) return;
    setQuickSheetError("");
    setOpenVisPanel(null);
    setManualPeriod({ year: nextYear, month: nextMonth });
  };

  const handleSave = async (input: MonthlySummaryInput) => {
    if (!isAdmin) {
      throw new Error("Only administrators can update monthly summary records.");
    }
    const saved = await saveMonthlySummary(input, {
      userId: me.id,
      actorName: me.name || me.username,
    });
    setManualPeriod({ year: saved.year, month: saved.month });
    setLiveSheetOverride(null);
    setVisibilityOverride(null);
    setEditorState((prev) => ({ ...prev, open: false }));
    setShowSheetConfig(false);
    await queryClient.invalidateQueries({ queryKey: ["monthly-summaries"] });
    showToast(`Saved Monthly Summary for ${formatMonthLabel(saved.year, saved.month)}.`);
  };

  const handleQuickConnectSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || quickSheetBusy) return;
    const candidate = quickSheetUrl.trim();
    if (!parseSheetUrl(candidate)) {
      setQuickSheetError(
        "Paste a valid Google Sheets link like https://docs.google.com/spreadsheets/d/...",
      );
      return;
    }
    setQuickSheetError("");
    setQuickSheetBusy(true);
    try {
      const base: MonthlySummaryInput = savedRecord
        ? {
            year: savedRecord.year,
            month: savedRecord.month,
            totalProduction: savedRecord.totalProduction,
            completedProduction: savedRecord.completedProduction,
            productionTarget: savedRecord.productionTarget,
            qcTotalChecked: savedRecord.qcTotalChecked,
            qcCorrectMatch: savedRecord.qcCorrectMatch,
            qcWrongMatch: savedRecord.qcWrongMatch,
            qcSkipCount: savedRecord.qcSkipCount,
            qcErrors: savedRecord.qcErrors,
            dailyProduction: savedRecord.dailyProduction,
            userMetrics: savedRecord.userMetrics,
            notes: savedRecord.notes,
            sheetUrl: candidate,
            ...(savedRecord.teamPercentages
              ? { teamPercentages: savedRecord.teamPercentages }
              : {}),
          }
        : {
            ...createEmptyMonthlyInput(selectedYear, selectedMonth),
            sheetUrl: candidate,
          };

      let nextInput = base;
      try {
        const res = await fetchMonthlyGoogleSheetCsv({
          data: { sheetUrl: candidate, year: selectedYear, month: selectedMonth },
        });
        if (res?.csvText) {
          const parsed = parseSpreadsheetTextToMonthlyData(
            res.csvText,
            selectedYear,
            selectedMonth,
            team,
          );
          nextInput = {
            ...mergeParsedSheetIntoInput(base, parsed, { replaceFromSheet: true }),
            sheetUrl: candidate,
          };
        }
      } catch (syncErr) {
        const msg =
          syncErr instanceof Error
            ? syncErr.message
            : "Connected Google Sheet link, but could not auto-read CSV right now.";
        setQuickSheetError(msg);
      }

      await handleSave(nextInput);
      setQuickSheetUrl("");
    } catch (err) {
      setQuickSheetError(err instanceof Error ? err.message : "Could not link Google Sheet.");
    } finally {
      setQuickSheetBusy(false);
    }
  };

  const handleCombinedRefresh = async () => {
    if (savedRecord?.sheetUrl) {
      await syncLinkedSheet({ manual: true, persistIfAdmin: true });
    }
    if (onRefresh) {
      await onRefresh();
    }
  };

  const lastSyncedTime =
    liveSheetOverride?.key === periodKey ? formatTimeOnly(liveSheetOverride.syncedAt) : "";
  const loggedInUserName = me.name?.trim() || me.username?.trim() || "Team Member";

  return (
    <div className="ms-page">
      <section className="ms-adlaro-hero" aria-label="Adlaro 360 header">
        <span className="ms-adlaro-float f1" aria-hidden="true">
          🛒
        </span>
        <span className="ms-adlaro-float f2" aria-hidden="true">
          🏷️
        </span>
        <span className="ms-adlaro-float f3" aria-hidden="true">
          📦
        </span>
        <span className="ms-adlaro-float f4" aria-hidden="true">
          💳
        </span>
        <div className="ms-adlaro-logo">
          <img src="/assets/adlaro-365-logo.jpg" alt="Adlaro 360 logo" />
        </div>
        <div className="ms-adlaro-brand">Adlaro 360</div>
        <div className="ms-adlaro-hello">
          <span className="ms-adlaro-hello-gradient">Hello</span>{" "}
          <span className="ms-adlaro-sparkle" aria-hidden="true">
            ✨
          </span>{" "}
          <strong className="ms-adlaro-hello-gradient ms-adlaro-hello-name">
            {loggedInUserName}!
          </strong>
        </div>
      </section>

      <div className="page-head ms-page-head">
        <div>
          <h1>Monthly Summary</h1>
          <p>
            Team production, overall quality, and individual performance for{" "}
            {formatMonthLabel(selectedYear, selectedMonth)}.
          </p>
          <div className="ms-meta-line">
            <span>{isAdmin ? "Administrator access" : "Read-only team view"}</span>
            {linkedSheetUrl && (
              <>
                <span aria-hidden="true">·</span>
                <span>Google Sheet connected</span>
                {lastSyncedTime && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="ms-tabular">Live sync {lastSyncedTime}</span>
                  </>
                )}
              </>
            )}
            {savedRecord?.updatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Updated {formatUpdatedTimestamp(savedRecord.updatedAt)}
                  {savedRecord.updatedByUsername ? ` by ${savedRecord.updatedByUsername}` : ""}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="ms-head-actions">
          <div className="ms-period-controls" aria-label="Select month and year">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => stepMonth(-1)}
              aria-label="Previous month"
              title="Previous month"
            >
              <ChevronLeft size={15} />
            </button>
            <select
              aria-label="Select month"
              className="ms-select"
              value={selectedMonth}
              onChange={(e) =>
                setManualPeriod({
                  year: selectedYear,
                  month: Number(e.target.value),
                })
              }
            >
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label="Select year"
              className="ms-select"
              value={selectedYear}
              onChange={(e) =>
                setManualPeriod({
                  year: Number(e.target.value),
                  month: selectedMonth,
                })
              }
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => stepMonth(1)}
              aria-label="Next month"
              title="Next month"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleCombinedRefresh()}
            disabled={refreshing || autoSyncing}
          >
            {refreshing || autoSyncing ? (
              <Loader2 size={14} className="qd-spin" />
            ) : (
              <RefreshCw size={14} />
            )}
            <span>Refresh</span>
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setQuickSheetUrl(linkedSheetUrl);
                  setShowSheetConfig((prev) => !prev);
                }}
              >
                <Link2 size={14} />
                <span>{linkedSheetUrl ? "Google Sheet Link" : "Connect Google Sheet"}</span>
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() =>
                  setEditorState({ open: true, tab: savedRecord ? "overview" : "sheet" })
                }
              >
                <Edit3 size={14} />
                <span>{savedRecord ? "Edit Data" : "Configure & Sync"}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* View Switcher: 2x2 Dashboard vs Linked Google Sheet */}
      <div className="ms-view-bar" role="tablist" aria-label="Monthly Summary view mode">
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === "summary"}
          className={`ms-view-tab ${viewMode === "summary" ? "active" : ""}`}
          onClick={() => setViewMode("summary")}
        >
          <LayoutGrid size={15} />
          <span>Performance Dashboard</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === "sheet"}
          className={`ms-view-tab ${viewMode === "sheet" ? "active" : ""}`}
          onClick={() => setViewMode("sheet")}
        >
          <FileSpreadsheet size={15} />
          <span>Google Sheet{linkedSheetUrl ? " (Connected)" : ""}</span>
        </button>
      </div>

      {/* Admin-only Google Sheet connection panel */}
      {isAdmin && showSheetConfig && viewMode === "summary" && (
        <section
          className="card ms-sheet-config-bar"
          aria-label="Configure Google Sheet Connection"
        >
          <form className="ms-connect-inline" onSubmit={(e) => void handleQuickConnectSheet(e)}>
            <div className="ms-connect-inline-label">
              <label htmlFor="ms-inline-sheet-url">
                Google Sheet Link for {formatMonthLabel(selectedYear, selectedMonth)}
              </label>
              <span className="muted" style={{ fontSize: "12px" }}>
                Share as &ldquo;Anyone with the link&rdquo; so metrics auto-refresh when the sheet
                updates.
              </span>
            </div>
            <div className="ms-sheet-url-row">
              <input
                id="ms-inline-sheet-url"
                type="text"
                value={quickSheetUrl}
                onChange={(e) => setQuickSheetUrl(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/..."
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={quickSheetBusy}>
                {quickSheetBusy ? (
                  <Loader2 size={14} className="qd-spin" />
                ) : (
                  <RefreshCw size={14} />
                )}
                <span>Save &amp; Sync Sheet</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {(loadError || quickSheetError) && (
        <div className="error-box" role="alert">
          {loadError || quickSheetError}
        </div>
      )}

      {viewMode === "sheet" ? (
        <section className="card ms-sheet-panel" aria-label="Monthly Google Sheet Workspace">
          <div className="ms-sheet-toolbar">
            <div>
              <h2 className="qd-card-title" style={{ margin: 0 }}>
                {formatMonthLabel(selectedYear, selectedMonth)} · Google Sheet
              </h2>
              <p className="ms-card-sub">
                {isAdmin
                  ? linkedSheetUrl
                    ? "Edit the connected Google Sheet directly or sync updates into the 2×2 dashboard."
                    : "Connect a Google Sheet URL for this month to automatically populate and refresh the dashboard."
                  : linkedSheetUrl
                    ? "Read-only Google Sheet preview configured by your administrator."
                    : "Your administrator has not connected a Google Sheet for this month yet."}
              </p>
            </div>

            <div className="ms-head-actions">
              {linkedSheetUrl && isAdmin && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void syncLinkedSheet({ manual: true, persistIfAdmin: true })}
                    disabled={autoSyncing}
                  >
                    {autoSyncing ? (
                      <Loader2 size={14} className="qd-spin" />
                    ) : (
                      <RefreshCw size={14} />
                    )}
                    <span>Sync Now</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setEditorState({ open: true, tab: "sheet" })}
                  >
                    <Edit3 size={14} />
                    <span>Change Link / Paste</span>
                  </button>
                  <a
                    className="btn btn-ghost btn-sm"
                    href={linkedSheetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink size={14} />
                    <span>Open in Google Sheets</span>
                  </a>
                </>
              )}
            </div>
          </div>

          {embeddedSheetSrc ? (
            <div className="ms-sheet-frame-wrap">
              <iframe
                key={`${embeddedSheetSrc}-${isAdmin ? "edit" : "view"}`}
                className="ms-sheet-iframe"
                src={embeddedSheetSrc}
                title={`Monthly Summary Google Sheet - ${formatMonthLabel(selectedYear, selectedMonth)}`}
                allow="clipboard-read; clipboard-write"
              />
            </div>
          ) : (
            <div className="ms-sheet-empty">
              {isAdmin ? (
                <form className="ms-connect-form" onSubmit={(e) => void handleQuickConnectSheet(e)}>
                  <label htmlFor="ms-quick-sheet-url">
                    Paste Google Sheet URL for {formatMonthLabel(selectedYear, selectedMonth)}
                  </label>
                  <div className="ms-sheet-url-row">
                    <input
                      id="ms-quick-sheet-url"
                      type="text"
                      value={quickSheetUrl}
                      onChange={(e) => setQuickSheetUrl(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                    />
                    <button
                      type="submit"
                      className="btn btn-primary btn-sm"
                      disabled={quickSheetBusy}
                    >
                      {quickSheetBusy ? (
                        <Loader2 size={14} className="qd-spin" />
                      ) : (
                        <FileSpreadsheet size={14} />
                      )}
                      <span>Connect Google Sheet</span>
                    </button>
                  </div>
                </form>
              ) : (
                <div className="empty-state" style={{ padding: "36px 16px" }}>
                  <div className="big">
                    No Google Sheet connected for {formatMonthLabel(selectedYear, selectedMonth)}
                  </div>
                  <p style={{ margin: "6px auto 0", maxWidth: 420, fontSize: "13px" }}>
                    Switch to &ldquo;Performance Dashboard&rdquo; or check back once your
                    administrator connects a Google Sheet.
                  </p>
                </div>
              )}
            </div>
          )}
        </section>
      ) : !activeInput ? (
        <div className="card ms-empty-card">
          <div className="empty-state">
            <div className="big">
              No monthly summary data for {formatMonthLabel(selectedYear, selectedMonth)}
            </div>
            <p style={{ margin: "6px auto 0", maxWidth: 480, fontSize: "13.5px" }}>
              {isAdmin
                ? "Connect a Google Sheet link to automatically load team production, overall quality, and individual performance."
                : "Your administrator has not connected a Google Sheet or published monthly data yet."}
            </p>
            {isAdmin && (
              <div className="ms-empty-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setEditorState({ open: true, tab: "sheet" })}
                >
                  <FileSpreadsheet size={15} />
                  <span>Connect Google Sheet</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setEditorState({ open: true, tab: "overview" })}
                >
                  <Edit3 size={15} />
                  <span>Enter Data Manually</span>
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* 2×2 Dashboard Layout: 4 Sections */
        <div className="ms-quad-grid" data-testid="monthly-summary-quad-grid">
          {/* 1. Overall Team Production (Top-Left) */}
          <section className="card ms-quad-card" aria-labelledby="ms-quad-production-heading">
            <div className="ms-card-head">
              <div>
                <h2 id="ms-quad-production-heading" className="qd-card-title">
                  Overall Team Production
                </h2>
                <p className="ms-card-sub">
                  Team production achievement and deficit for{" "}
                  {formatMonthLabel(selectedYear, selectedMonth)}
                </p>
              </div>
            </div>

            <div className="ms-kpi-pair">
              <div className="ms-summary-box ms-summary-prod">
                <span className="ms-summary-lbl">Overall Team Production Percentage</span>
                <strong className="ms-summary-val ms-tabular ms-val-prod">
                  {formatPct(stats.completionPercentage)}
                </strong>
              </div>
              <div className="ms-summary-box ms-summary-deficit">
                <span className="ms-summary-lbl">Overall Team Minus / Deficit Percentage</span>
                <strong
                  className={`ms-summary-val ms-tabular ${
                    (stats.overallProductionMinusPercentage ?? 0) > 0 ? "ms-bad" : ""
                  }`}
                >
                  {formatPct(stats.overallProductionMinusPercentage)}
                </strong>
              </div>
            </div>

            <OverallProductionChart stats={stats} />
          </section>

          {/* 2. Overall Team Quality (Top-Right) */}
          <section className="card ms-quad-card" aria-labelledby="ms-quad-quality-heading">
            <div className="ms-card-head">
              <div>
                <h2 id="ms-quad-quality-heading" className="qd-card-title">
                  Overall Team Quality
                </h2>
                <p className="ms-card-sub">
                  Overall team quality achievement and deficit for{" "}
                  {formatMonthLabel(selectedYear, selectedMonth)}
                </p>
              </div>
            </div>

            <div className="ms-kpi-pair">
              <div className="ms-summary-box ms-summary-qual">
                <span className="ms-summary-lbl">Overall Team Quality Percentage</span>
                <strong
                  className={`ms-summary-val ms-tabular ${qualityToneClass(stats.overallQualityPercentage)}`}
                >
                  {formatPct(stats.overallQualityPercentage)}
                </strong>
              </div>
              <div className="ms-summary-box ms-summary-qual-deficit">
                <span className="ms-summary-lbl">Overall Quality Minus / Deficit Percentage</span>
                <strong
                  className={`ms-summary-val ms-tabular ${
                    (stats.overallQualityMinusPercentage ?? 0) > 0 ? "ms-warn-bad" : ""
                  }`}
                >
                  {formatPct(stats.overallQualityMinusPercentage)}
                </strong>
              </div>
            </div>

            <OverallQualityChart stats={stats} />
          </section>

          {/* 3. Individual Productivity (Bottom-Left) */}
          <section className="card ms-quad-card" aria-labelledby="ms-quad-indiv-prod-heading">
            <div className="ms-card-head">
              <div>
                <h2 id="ms-quad-indiv-prod-heading" className="qd-card-title">
                  Individual Productivity
                </h2>
                <p className="ms-card-sub">
                  Employee productivity and minus percentage with highest &amp; lowest highlights
                </p>
              </div>
              <div className="ms-card-head-tools">
                <span className="ms-inline-metric ms-tabular">
                  {productivityRows.length === allProductivityRows.length
                    ? `${productivityRows.length} ${productivityRows.length === 1 ? "employee" : "employees"}`
                    : `${productivityRows.length} of ${allProductivityRows.length} shown`}
                </span>
                {isAdmin && allProductivityRows.length > 0 && (
                  <button
                    type="button"
                    className={`btn btn-ghost btn-sm ms-vis-trigger ${openVisPanel === "productivity" ? "active" : ""}`}
                    onClick={() =>
                      setOpenVisPanel((prev) => (prev === "productivity" ? null : "productivity"))
                    }
                    aria-expanded={openVisPanel === "productivity"}
                    aria-label="Filter Individual Productivity employees"
                  >
                    <Eye size={14} />
                    <span>Filter Employees</span>
                  </button>
                )}
              </div>
            </div>

            {isAdmin && openVisPanel === "productivity" && allProductivityRows.length > 0 && (
              <div
                className="ms-vis-panel"
                role="region"
                aria-label="Individual Productivity employee visibility"
              >
                <div className="ms-vis-panel-head">
                  <span className="ms-vis-title">
                    Productivity Visibility ({productivityRows.length} of{" "}
                    {allProductivityRows.length} visible)
                  </span>
                  <div className="ms-vis-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleBulkVisibility("productivity", true)}
                    >
                      Show All
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleBulkVisibility("productivity", false)}
                    >
                      Hide All
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setOpenVisPanel(null)}
                    >
                      Done
                    </button>
                  </div>
                </div>
                <div className="ms-vis-grid">
                  {allProductivityRows.map((u) => {
                    const checked = !u.hideProductivity;
                    return (
                      <label
                        key={u.username}
                        className={`ms-vis-item ${checked ? "checked" : "hidden"}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            handleToggleEmployeeVisibility("productivity", u.username)
                          }
                          aria-label={`Show ${u.displayName} in Individual Productivity`}
                        />
                        <span className="ms-vis-name">{u.displayName}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {productivityRows.length > 0 ? (
              <div className="qd-table-wrap ms-quad-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th className="ms-num-col">Productivity %</th>
                      <th className="ms-num-col">Minus %</th>
                      <th className="ms-num-col">Rank</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productivityRows.map((u, idx) => (
                      <tr key={u.username} className={rowHighlightClass(u.productivityStanding)}>
                        <td>
                          <strong>{u.displayName}</strong>
                        </td>
                        <td className="ms-num-col ms-tabular qd-good">
                          <div className="ms-cell-meter-wrap">
                            <strong>{formatPct(u.completionPercentage)}</strong>
                            {u.completionPercentage !== null && (
                              <span className="ms-table-bar-track" aria-hidden="true">
                                <span
                                  className={`ms-table-bar-fill ms-bar-${u.productivityStanding}`}
                                  style={{
                                    width: `${Math.min(100, Math.max(0, u.completionPercentage))}%`,
                                  }}
                                />
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          className={`ms-num-col ms-tabular ${
                            (u.minusPercentage ?? 0) > 0 ? "ms-bad" : ""
                          }`}
                        >
                          {formatPct(u.minusPercentage)}
                        </td>
                        <td className="ms-num-col ms-tabular">
                          <span className={`ms-standing ms-standing-${u.productivityStanding}`}>
                            {standingLabel(u.productivityStanding, idx + 1)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : allProductivityRows.length > 0 ? (
              <div className="ms-chart-empty" style={{ marginBottom: 14 }}>
                <p style={{ margin: 0 }}>
                  All employees are currently hidden from Individual Productivity.
                </p>
                {isAdmin && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ marginTop: 8 }}
                    onClick={() => handleBulkVisibility("productivity", true)}
                  >
                    Show All Employees
                  </button>
                )}
              </div>
            ) : (
              <div className="ms-chart-empty" style={{ marginBottom: 14 }}>
                No employee productivity records found yet.
              </div>
            )}

            <IndividualProductivityChart rows={productivityRows} />
          </section>

          {/* 4. Individual Quality (Bottom-Right) */}
          <section className="card ms-quad-card" aria-labelledby="ms-quad-indiv-qual-heading">
            <div className="ms-card-head">
              <div>
                <h2 id="ms-quad-indiv-qual-heading" className="qd-card-title">
                  Individual Quality
                </h2>
                <p className="ms-card-sub">
                  Employee overall quality &amp; minus vs. 98% minimum with highest &amp; lowest
                  highlights
                </p>
              </div>
              <div className="ms-card-head-tools">
                <span className="ms-inline-metric ms-tabular">
                  {qualityRows.length === allQualityRows.length
                    ? `${qualityRows.length} ${qualityRows.length === 1 ? "employee" : "employees"}`
                    : `${qualityRows.length} of ${allQualityRows.length} shown`}
                </span>
                {isAdmin && allQualityRows.some((u) => u.qualityPercentage !== null) && (
                  <button
                    type="button"
                    className={`btn btn-ghost btn-sm ms-vis-trigger ${openVisPanel === "quality" ? "active" : ""}`}
                    onClick={() =>
                      setOpenVisPanel((prev) => (prev === "quality" ? null : "quality"))
                    }
                    aria-expanded={openVisPanel === "quality"}
                    aria-label="Filter Individual Quality employees"
                  >
                    <Eye size={14} />
                    <span>Filter Employees</span>
                  </button>
                )}
              </div>
            </div>

            {isAdmin && openVisPanel === "quality" && allQualityRows.length > 0 && (
              <div
                className="ms-vis-panel"
                role="region"
                aria-label="Individual Quality employee visibility"
              >
                <div className="ms-vis-panel-head">
                  <span className="ms-vis-title">
                    Quality Visibility ({qualityRows.length} of {allQualityRows.length} visible)
                  </span>
                  <div className="ms-vis-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleBulkVisibility("quality", true)}
                    >
                      Show All
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleBulkVisibility("quality", false)}
                    >
                      Hide All
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setOpenVisPanel(null)}
                    >
                      Done
                    </button>
                  </div>
                </div>
                <div className="ms-vis-grid">
                  {allQualityRows.map((u) => {
                    const checked = !u.hideQuality;
                    return (
                      <label
                        key={u.username}
                        className={`ms-vis-item ${checked ? "checked" : "hidden"}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleEmployeeVisibility("quality", u.username)}
                          aria-label={`Show ${u.displayName} in Individual Quality`}
                        />
                        <span className="ms-vis-name">{u.displayName}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {qualityRows.some((u) => u.qualityPercentage !== null) ? (
              <div className="qd-table-wrap ms-quad-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th className="ms-num-col">Overall Quality %</th>
                      <th className="ms-num-col">Minus % (98% Min)</th>
                      <th className="ms-num-col">Rank</th>
                    </tr>
                  </thead>
                  <tbody>
                    {qualityRows.map((u, idx) => (
                      <tr key={u.username} className={rowHighlightClass(u.qualityStanding)}>
                        <td>
                          <strong>{u.displayName}</strong>
                        </td>
                        <td
                          className={`ms-num-col ms-tabular ${qualityToneClass(u.qualityPercentage)}`}
                        >
                          <div className="ms-cell-meter-wrap">
                            <strong>{formatPct(u.qualityPercentage)}</strong>
                            {u.qualityPercentage !== null && (
                              <span className="ms-table-bar-track" aria-hidden="true">
                                <span
                                  className={`ms-table-bar-fill ms-qual-bar-${u.qualityStanding}`}
                                  style={{
                                    width: `${Math.min(100, Math.max(0, u.qualityPercentage))}%`,
                                  }}
                                />
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          className={`ms-num-col ms-tabular ${
                            (u.qualityMinusPercentage ?? 0) > 0 ? "ms-bad" : ""
                          }`}
                        >
                          {formatPct(u.qualityMinusPercentage)}
                        </td>
                        <td className="ms-num-col ms-tabular">
                          <span className={`ms-standing ms-standing-${u.qualityStanding}`}>
                            {standingLabel(u.qualityStanding, idx + 1)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : allQualityRows.some((u) => u.qualityPercentage !== null) ? (
              <div className="ms-chart-empty" style={{ marginBottom: 14 }}>
                <p style={{ margin: 0 }}>
                  All employees are currently hidden from Individual Quality.
                </p>
                {isAdmin && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ marginTop: 8 }}
                    onClick={() => handleBulkVisibility("quality", true)}
                  >
                    Show All Employees
                  </button>
                )}
              </div>
            ) : (
              <div className="ms-chart-empty" style={{ marginBottom: 14 }}>
                No employee overall quality records found yet.
              </div>
            )}

            <IndividualQualityChart rows={qualityRows} />
          </section>
        </div>
      )}

      {isAdmin && editorState.open && (
        <MonthlySummaryEditorModal
          initialYear={selectedYear}
          initialMonth={selectedMonth}
          initialTab={editorState.tab}
          existingRecords={summaries}
          team={team}
          onSave={handleSave}
          onCancel={() => setEditorState((prev) => ({ ...prev, open: false }))}
        />
      )}
    </div>
  );
}

export default function MonthlySummaryPage({ me }: { me: Me }) {
  useLiveMonthlySummaries();
  const queryClient = useQueryClient();
  const summariesQuery = useQuery(monthlySummariesQuery());
  const teamResult = useQuery(teamQuery());
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");

  const handleRefresh = async () => {
    setRefreshing(true);
    setRefreshError("");
    try {
      await queryClient.refetchQueries({ queryKey: ["monthly-summaries"] });
    } catch (err) {
      setRefreshError(err instanceof Error ? err.message : "Could not refresh monthly summaries.");
    } finally {
      setRefreshing(false);
    }
  };

  const queryError = summariesQuery.error instanceof Error ? summariesQuery.error.message : "";

  return (
    <MonthlySummaryView
      me={me}
      summaries={summariesQuery.data ?? []}
      team={teamResult.data ?? []}
      onRefresh={handleRefresh}
      refreshing={refreshing || summariesQuery.isFetching}
      loadError={refreshError || queryError}
    />
  );
}
