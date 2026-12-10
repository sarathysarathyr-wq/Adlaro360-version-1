import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Crosshair,
  ExternalLink,
  FileSpreadsheet,
  Pencil,
  Sparkles,
  Trash2,
} from "lucide-react";
import { BulkMatch, RulesView, SingleMatch } from "@/components/matchqa/Matching";
import { TopChromeTabBar } from "@/components/matchqa/TopChromeTabBar";
import { useShell } from "@/components/matchqa/shell-context";
import { useSheetEditor } from "@/components/matchqa/useSheetEditor";
import { projectsQuery } from "@/lib/matchqa-data";
import { sheetsQuery, useLiveSheets } from "@/lib/sheets";
import { sheetEmbedUrl } from "@/lib/sheets-rules";
import { applySheetPriorityOrder } from "@/lib/sheet-order";
import {
  formatSheetRangeA1,
  normalizeSheetColumn,
  normalizeSheetRow,
} from "@/lib/sheet-user-state";
import type { Me } from "@/lib/types";

export function SheetsHorizontalView({
  me,
  activeSheetId,
}: {
  me: Me | null | undefined;
  activeSheetId?: string;
}) {
  const isAdmin = me?.role === "admin";
  const navigate = useNavigate();
  const { data: sheets } = useSuspenseQuery(sheetsQuery());
  const {
    sheetOrder,
    moveSheetPriority,
    reorderSheetPriority,
    sheetViewState,
    setActiveSheet,
    getSheetPosition,
    saveSheetPosition,
    showToast,
    hasGlobalTopBar,
    topBarActionsEl,
    globalReorderMode,
    setGlobalReorderMode,
  } = useShell();
  const { openEditor, handleDelete, modal } = useSheetEditor();
  useLiveSheets();

  const [localReorderMode, setLocalReorderMode] = useState(false);
  const reorderMode = hasGlobalTopBar ? globalReorderMode : localReorderMode;
  const setReorderMode = hasGlobalTopBar ? setGlobalReorderMode : setLocalReorderMode;

  useEffect(() => {
    if (!hasGlobalTopBar) return;
    return () => setGlobalReorderMode(false);
  }, [hasGlobalTopBar, setGlobalReorderMode]);
  const [posOpen, setPosOpen] = useState(false);
  const [colDraft, setColDraft] = useState("");
  const [rowDraft, setRowDraft] = useState("");
  const [qcViewMode, setQcViewMode] = useState<"matching" | "sheet">("matching");
  const [matchingTab, setMatchingTab] = useState<"bulk" | "single" | "rules">("bulk");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const restoringScrollRef = useRef(false);

  const orderedSheets = useMemo(
    () => applySheetPriorityOrder(sheets, sheetOrder),
    [sheets, sheetOrder],
  );

  const activeSheet = useMemo(() => {
    if (activeSheetId) {
      return orderedSheets.find((s) => s.id === activeSheetId) ?? null;
    }
    if (sheetViewState.activeSheetId) {
      const remembered = orderedSheets.find((s) => s.id === sheetViewState.activeSheetId);
      if (remembered) return remembered;
    }
    return orderedSheets[0] ?? null;
  }, [activeSheetId, orderedSheets, sheetViewState.activeSheetId]);

  const isAiQcSheet = useMemo(
    () => /\b(?:ai[\s_-]*qc(?:\s*sheet)?|qc[\s_-]*sheet)\b/i.test(activeSheet?.name ?? ""),
    [activeSheet?.name],
  );

  const { data: projects = [] } = useQuery({
    ...projectsQuery(),
    enabled: isAiQcSheet,
  });

  const selectedProject = useMemo(() => {
    if (projects.length === 0) return null;
    if (selectedProjectId) {
      const found = projects.find((p) => p.id === selectedProjectId);
      if (found) return found;
    }
    return projects.find((p) => /\b(?:ai[\s_-]*qc|qc)\b/i.test(p.name)) ?? projects[0]!;
  }, [projects, selectedProjectId]);

  const activePosition = activeSheet ? getSheetPosition(activeSheet.id) : null;
  const savedRangeLabel = formatSheetRangeA1(activePosition);

  // Remember the active sheet per user as soon as it resolves.
  useEffect(() => {
    if (activeSheet && sheetViewState.activeSheetId !== activeSheet.id) {
      setActiveSheet(activeSheet.id);
    }
  }, [activeSheet, setActiveSheet, sheetViewState.activeSheetId]);

  // Sync draft Row / Col inputs when switching sheets or opening position popover.
  useEffect(() => {
    setColDraft(activePosition?.col ?? "");
    setRowDraft(activePosition?.row ? String(activePosition.row) : "");
    setPosOpen(false);
  }, [activeSheet?.id, activePosition?.col, activePosition?.row]);

  const activeId = activeSheet?.id ?? null;
  const getSheetPositionRef = useRef(getSheetPosition);
  getSheetPositionRef.current = getSheetPosition;

  // Restore user's saved scroll position for this specific sheet.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || !activeId) return;
    const saved = getSheetPositionRef.current(activeId);
    const targetX = saved?.scrollX ?? 0;
    const targetY = saved?.scrollY ?? 0;
    if (targetX === 0 && targetY === 0) {
      restoringScrollRef.current = false;
      return;
    }
    restoringScrollRef.current = true;
    const raf = window.requestAnimationFrame(() => {
      if (typeof el.scrollTo === "function") {
        el.scrollTo(targetX, targetY);
      } else {
        el.scrollLeft = targetX;
        el.scrollTop = targetY;
      }
      restoringScrollRef.current = false;
    });
    return () => {
      window.cancelAnimationFrame(raf);
      restoringScrollRef.current = false;
    };
  }, [activeId]);

  if (activeSheetId && !activeSheet) {
    return (
      <div className="sheets-workspace">
        {!hasGlobalTopBar && (
          <TopChromeTabBar
            sheets={orderedSheets}
            activeSheetId={null}
            isSheetsRoute={true}
            onMoveSheet={(id, delta) => moveSheetPriority(orderedSheets, id, delta)}
            onReorderSheet={(src, dst) => reorderSheetPriority(orderedSheets, src, dst)}
          />
        )}
        <div className="empty-state">
          <div className="big">Sheet not found</div>
          It may have been removed. <Link to="/sheets">Back to Sheets</Link>
        </div>
      </div>
    );
  }

  const src = activeSheet
    ? sheetEmbedUrl(activeSheet.url, me?.role ?? "user", "edit", activePosition)
    : null;

  const handleSavePosition = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSheet) return;
    const col = colDraft.trim() ? normalizeSheetColumn(colDraft) : null;
    const row = rowDraft.trim() ? normalizeSheetRow(rowDraft) : null;
    if (colDraft.trim() && !col) {
      showToast("Enter a column letter (A-Z) or number (1+).");
      return;
    }
    if (rowDraft.trim() && !row) {
      showToast("Enter a valid row number (1+).");
      return;
    }
    saveSheetPosition(activeSheet.id, { col, row }, { syncRemote: true });
    setPosOpen(false);
    const label = formatSheetRangeA1({ col, row });
    showToast(
      label ? `Saved position ${label} for ${activeSheet.name}.` : "Cleared saved cell position.",
    );
  };

  const actions = (
    <>
      {activeSheet && (
        <div className="sheet-pos-wrap">
          <button
            type="button"
            className={`chrome-action-btn ${posOpen || savedRangeLabel ? "is-active" : ""}`}
            onClick={() => setPosOpen((open) => !open)}
            aria-expanded={posOpen}
            aria-label="Row and column position"
            title={
              savedRangeLabel
                ? `Saved position: ${savedRangeLabel} (click to change)`
                : "Set row & column position"
            }
          >
            <Crosshair size={13} aria-hidden="true" />
            <span>{savedRangeLabel ?? "Position"}</span>
          </button>

          {posOpen && (
            <form className="sheet-pos-popover" onSubmit={handleSavePosition}>
              <div className="sheet-pos-title">Remember cell position</div>
              <div className="sheet-pos-fields">
                <label className="sheet-pos-field">
                  <span>Col</span>
                  <input
                    type="text"
                    value={colDraft}
                    onChange={(e) => setColDraft(e.target.value)}
                    placeholder="A or 1"
                    aria-label="Column"
                  />
                </label>
                <label className="sheet-pos-field">
                  <span>Row</span>
                  <input
                    type="number"
                    min={1}
                    value={rowDraft}
                    onChange={(e) => setRowDraft(e.target.value)}
                    placeholder="1"
                    aria-label="Row"
                  />
                </label>
              </div>
              <div className="sheet-pos-actions">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => {
                    if (!activeSheet) return;
                    setColDraft("");
                    setRowDraft("");
                    saveSheetPosition(
                      activeSheet.id,
                      { col: null, row: null },
                      { syncRemote: true },
                    );
                    setPosOpen(false);
                  }}
                >
                  Clear
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Save
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {orderedSheets.length > 1 && (
        <button
          type="button"
          className={`chrome-action-btn ${reorderMode ? "is-active" : ""}`}
          onClick={() => setReorderMode((v) => !v)}
          aria-pressed={reorderMode}
          title="Change sheet tab priority order"
        >
          <ArrowLeftRight size={13} aria-hidden="true" />
          <span>{reorderMode ? "Done" : "Order"}</span>
        </button>
      )}

      {activeSheet && (
        <a
          className="chrome-action-btn"
          href={activeSheet.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open in Google Sheets"
          title="Open in Google Sheets"
        >
          <ExternalLink size={13} aria-hidden="true" />
          <span className="chrome-action-label">Open in Google Sheets</span>
        </a>
      )}

      {isAdmin && activeSheet && (
        <>
          <button
            type="button"
            className="chrome-action-btn"
            onClick={() => openEditor(activeSheet)}
            aria-label="Edit details"
            title="Edit details"
          >
            <Pencil size={13} aria-hidden="true" />
            <span className="chrome-action-label">Edit details</span>
          </button>
          <button
            type="button"
            className="chrome-action-btn"
            onClick={async () => {
              if (await handleDelete(activeSheet)) await navigate({ to: "/sheets" });
            }}
            aria-label="Remove"
            title="Remove"
          >
            <Trash2 size={13} aria-hidden="true" />
            <span className="chrome-action-label">Remove</span>
          </button>
        </>
      )}

      {isAdmin && (
        <button type="button" className="btn btn-primary btn-xs" onClick={() => openEditor(null)}>
          + Add sheet
        </button>
      )}
    </>
  );

  return (
    <div className="sheets-workspace">
      {!hasGlobalTopBar && (
        <TopChromeTabBar
          sheets={orderedSheets}
          activeSheetId={activeSheet?.id ?? null}
          isSheetsRoute={true}
          reorderMode={reorderMode}
          onMoveSheet={(id, delta) => moveSheetPriority(orderedSheets, id, delta)}
          onReorderSheet={(srcId, dstId) => reorderSheetPriority(orderedSheets, srcId, dstId)}
          actions={actions}
        />
      )}
      {hasGlobalTopBar && topBarActionsEl && createPortal(actions, topBarActionsEl)}

      {isAiQcSheet && activeSheet && (
        <div className="ai-qc-bar">
          <div className="ai-qc-bar-left">
            <div
              className="ai-qc-mode-group"
              role="tablist"
              aria-label="AI QC Sheet workspace mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={qcViewMode === "matching"}
                className={`ai-qc-mode-btn ${qcViewMode === "matching" ? "is-active" : ""}`}
                onClick={() => setQcViewMode("matching")}
              >
                <Sparkles size={13} aria-hidden="true" />
                <span>Matching Tool</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={qcViewMode === "sheet"}
                className={`ai-qc-mode-btn ${qcViewMode === "sheet" ? "is-active" : ""}`}
                onClick={() => setQcViewMode("sheet")}
              >
                <FileSpreadsheet size={13} aria-hidden="true" />
                <span>Google Sheet</span>
              </button>
            </div>

            {qcViewMode === "matching" && (
              <div className="ai-qc-subtabs" role="tablist" aria-label="Matching Tool views">
                <button
                  type="button"
                  role="tab"
                  aria-selected={matchingTab === "bulk"}
                  className={`ai-qc-subtab ${matchingTab === "bulk" ? "is-active" : ""}`}
                  onClick={() => setMatchingTab("bulk")}
                >
                  Excel / CSV Bulk Match
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={matchingTab === "single"}
                  className={`ai-qc-subtab ${matchingTab === "single" ? "is-active" : ""}`}
                  onClick={() => setMatchingTab("single")}
                >
                  Single Match
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={matchingTab === "rules"}
                  className={`ai-qc-subtab ${matchingTab === "rules" ? "is-active" : ""}`}
                  onClick={() => setMatchingTab("rules")}
                >
                  Matching instructions
                </button>
              </div>
            )}
          </div>

          {qcViewMode === "matching" && projects.length > 0 && selectedProject && (
            <label className="ai-qc-project-picker">
              <span>Project Rules:</span>
              <select
                aria-label="Project Rules"
                value={selectedProject.id}
                onChange={(e) => setSelectedProjectId(e.target.value)}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      <div
        ref={bodyRef}
        className="sheets-body"
        onScroll={(e) => {
          if (restoringScrollRef.current || !activeSheet) return;
          const el = e.currentTarget;
          saveSheetPosition(activeSheet.id, {
            scrollX: el.scrollLeft,
            scrollY: el.scrollTop,
          });
        }}
      >
        {orderedSheets.length === 0 ? (
          <div className="card empty-state">
            <div className="big">No sheets yet</div>
            {isAdmin
              ? "Add a Google Sheets link to share it with your team."
              : "Your administrator hasn't shared any sheets yet."}
          </div>
        ) : isAiQcSheet && qcViewMode === "matching" ? (
          <div className="ai-qc-matching-pane">
            {selectedProject ? (
              <>
                {matchingTab === "bulk" && (
                  <BulkMatch key={selectedProject.id} project={selectedProject} />
                )}
                {matchingTab === "single" && (
                  <SingleMatch
                    key={selectedProject.id}
                    project={selectedProject}
                    showToast={showToast}
                  />
                )}
                {matchingTab === "rules" && (
                  <RulesView
                    project={selectedProject}
                    onEdit={
                      isAdmin
                        ? () =>
                            void navigate({
                              to: "/ai-verification",
                              search: { projectId: selectedProject.id, tab: "rules" },
                            })
                        : null
                    }
                  />
                )}
              </>
            ) : (
              <div className="card empty-state">
                <div className="big">No project rules configured yet</div>
                {isAdmin
                  ? "Create a project in AI Verification to configure Seed website and matching instructions."
                  : "Ask your administrator to create a project before running QC matching."}
              </div>
            )}
          </div>
        ) : src ? (
          <iframe
            key={src}
            className="sheet-frame"
            src={src}
            title={activeSheet!.name}
            allow="clipboard-read; clipboard-write"
          />
        ) : (
          <div className="card empty-state">
            This sheet's link isn't a valid Google Sheets link.
          </div>
        )}
      </div>

      {modal}
    </div>
  );
}
