import { useMemo, useState } from "react";
import {
  Calculator,
  ClipboardPaste,
  Copy,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { TeamMember } from "@/lib/types";
import {
  mergeParsedSheetIntoInput,
  parseSpreadsheetTextToMonthlyData,
  serializeMonthlySummaryToTsv,
} from "@/lib/google-sheet-parser";
import { fetchMonthlyGoogleSheetCsv } from "@/lib/monthly-sheet-sync.functions";
import {
  MONTH_NAMES,
  computeQualityMetrics,
  createEmptyMonthlyInput,
  formatMonthLabel,
  monthKey,
  round1,
  round2,
  type MonthlySummaryInput,
  type MonthlySummaryRecord,
  type UserMonthlyMetric,
  validateAndSanitizeMonthlySummaryInput,
} from "@/lib/monthly-summary-rules";
import { parseSheetUrl } from "@/lib/sheets-rules";

export type EditorTab = "sheet" | "overview" | "users";

interface MonthlySummaryEditorModalProps {
  initialYear: number;
  initialMonth: number;
  initialTab?: EditorTab;
  existingRecords: ReadonlyArray<MonthlySummaryRecord>;
  team: ReadonlyArray<TeamMember>;
  onSave: (input: MonthlySummaryInput) => Promise<void>;
  onCancel: () => void;
}

function toEditorInput(
  year: number,
  month: number,
  records: ReadonlyArray<MonthlySummaryRecord>,
): MonthlySummaryInput {
  const existing = records.find((r) => r.year === year && r.month === month);
  if (!existing) return createEmptyMonthlyInput(year, month);
  return {
    year: existing.year,
    month: existing.month,
    totalProduction: existing.totalProduction,
    completedProduction: existing.completedProduction,
    productionTarget: existing.productionTarget,
    qcTotalChecked: existing.qcTotalChecked,
    qcCorrectMatch: existing.qcCorrectMatch,
    qcWrongMatch: existing.qcWrongMatch,
    qcSkipCount: existing.qcSkipCount,
    qcErrors: existing.qcErrors,
    dailyProduction: existing.dailyProduction.map((d) => ({ ...d })),
    userMetrics: existing.userMetrics.map((u) => ({ ...u })),
    notes: existing.notes,
    sheetUrl: existing.sheetUrl ?? "",
    ...(existing.teamPercentages ? { teamPercentages: { ...existing.teamPercentages } } : {}),
  };
}

function parseIntField(raw: string): number {
  if (raw.trim() === "") return 0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

function parseOptionalPctField(raw: string, max = 999.9): number | undefined {
  if (raw.trim() === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return round1(Math.min(max, Math.max(0, parsed)));
}

function parseOptionalQualityPctField(raw: string, max = 100): number | undefined {
  if (raw.trim() === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return round2(Math.min(max, Math.max(0, parsed)));
}

export function MonthlySummaryEditorModal({
  initialYear,
  initialMonth,
  initialTab = "sheet",
  existingRecords,
  team,
  onSave,
  onCancel,
}: MonthlySummaryEditorModalProps) {
  const [form, setForm] = useState<MonthlySummaryInput>(() =>
    toEditorInput(initialYear, initialMonth, existingRecords),
  );
  const [tab, setTab] = useState<EditorTab>(initialTab);
  const [busy, setBusy] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [error, setError] = useState("");
  const [syncStatus, setSyncStatus] = useState("");
  const [pastedText, setPastedText] = useState("");
  const [customUsername, setCustomUsername] = useState("");

  const currentYearNow = new Date().getFullYear();
  const yearOptions = useMemo(() => {
    const set = new Set<number>([
      currentYearNow - 2,
      currentYearNow - 1,
      currentYearNow,
      currentYearNow + 1,
      form.year,
    ]);
    for (const rec of existingRecords) set.add(rec.year);
    return [...set].sort((a, b) => b - a);
  }, [currentYearNow, existingRecords, form.year]);

  const isEditingExisting = existingRecords.some(
    (r) => r.year === form.year && r.month === form.month,
  );

  const userTotals = useMemo(
    () => ({
      assigned: form.userMetrics.reduce((s, u) => s + u.assigned, 0),
      produced: form.userMetrics.reduce((s, u) => s + u.produced, 0),
      completed: form.userMetrics.reduce((s, u) => s + u.completed, 0),
      qcChecked: form.userMetrics.reduce((s, u) => s + u.qcChecked, 0),
      correctMatch: form.userMetrics.reduce((s, u) => s + u.correctMatch, 0),
      wrongMatch: form.userMetrics.reduce((s, u) => s + u.wrongMatch, 0),
      skipCount: form.userMetrics.reduce((s, u) => s + u.skipCount, 0),
      qcErrors: form.userMetrics.reduce((s, u) => s + u.qcErrors, 0),
    }),
    [form.userMetrics],
  );

  const previewQuality = useMemo(
    () =>
      computeQualityMetrics({
        totalChecked: form.qcTotalChecked,
        correctMatch: form.qcCorrectMatch,
        wrongMatch: form.qcWrongMatch,
        skipCount: form.qcSkipCount,
        qcErrors: form.qcErrors,
      }),
    [form.qcTotalChecked, form.qcCorrectMatch, form.qcWrongMatch, form.qcSkipCount, form.qcErrors],
  );

  const handlePeriodChange = (nextYear: number, nextMonth: number) => {
    setError("");
    setSyncStatus("");
    setForm(toEditorInput(nextYear, nextMonth, existingRecords));
  };

  const applyDelimitedText = (raw: string, sourceLabel: string, replaceFromSheet = false) => {
    setError("");
    setSyncStatus("");
    const parsed = parseSpreadsheetTextToMonthlyData(raw, form.year, form.month, team);
    setForm((prev) => mergeParsedSheetIntoInput(prev, parsed, { replaceFromSheet }));
    const parts: string[] = [];
    if (parsed.userRowsParsed > 0) parts.push(`${parsed.userRowsParsed} employee rows`);
    if (Object.keys(parsed.totals).length > 0 || Object.keys(parsed.teamPercentages).length > 0) {
      parts.push("team totals");
    }
    if (parsed.dailyRowsParsed > 0) parts.push(`${parsed.dailyRowsParsed} daily entries`);
    setSyncStatus(
      `Imported ${parts.join(", ")} from ${sourceLabel}. Review values and click Save.`,
    );
  };

  const handleSyncFromGoogleSheet = async () => {
    const url = (form.sheetUrl ?? "").trim();
    if (!parseSheetUrl(url)) {
      setError(
        "Enter a valid Google Sheets link (https://docs.google.com/spreadsheets/d/...) before syncing.",
      );
      return;
    }
    setError("");
    setSyncStatus("");
    setSyncingSheet(true);
    try {
      const { csvText } = await fetchMonthlyGoogleSheetCsv({
        data: { sheetUrl: url, year: form.year, month: form.month },
      });
      applyDelimitedText(csvText, "Google Sheet", true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sync data from the Google Sheet.");
    } finally {
      setSyncingSheet(false);
    }
  };

  const handleImportPasted = () => {
    if (!pastedText.trim()) {
      setError("Paste cells copied from Google Sheets or CSV first.");
      return;
    }
    try {
      applyDelimitedText(pastedText, "pasted Google Sheet rows");
      setPastedText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not parse pasted spreadsheet data.");
    }
  };

  const handleCopyTemplate = async () => {
    const tsv = serializeMonthlySummaryToTsv(form);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(tsv);
        setSyncStatus(
          "Copied Google Sheets template to clipboard. Paste directly into Google Sheets.",
        );
      } else {
        setPastedText(tsv);
        setSyncStatus("Template placed in the paste box below for copying.");
      }
    } catch {
      setPastedText(tsv);
      setSyncStatus("Template placed in the paste box below for copying.");
    }
  };

  const handleGridPaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!text.includes("\t") && !text.includes("\n")) return;
    e.preventDefault();
    try {
      applyDelimitedText(text, "clipboard spreadsheet paste");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not parse pasted spreadsheet cells.");
    }
  };

  const populateTeamRows = () => {
    setForm((prev) => {
      const existingByUsername = new Map(
        prev.userMetrics.map((u) => [u.username.toLowerCase(), u]),
      );
      const merged: UserMonthlyMetric[] = [...prev.userMetrics];
      for (const member of team) {
        if (!member.isActive) continue;
        if (!existingByUsername.has(member.username.toLowerCase())) {
          merged.push({
            userId: member.id,
            username: member.username,
            displayName: member.name || member.username,
            assigned: 0,
            produced: 0,
            completed: 0,
            qcChecked: 0,
            correctMatch: 0,
            wrongMatch: 0,
            skipCount: 0,
            qcErrors: 0,
          });
        }
      }
      return { ...prev, userMetrics: merged };
    });
  };

  const addCustomUserRow = () => {
    const trimmed = customUsername.trim();
    if (!trimmed) return;
    const exists = form.userMetrics.some((u) => u.username.toLowerCase() === trimmed.toLowerCase());
    if (exists) {
      setError(`"${trimmed}" is already in the employee list for this month.`);
      return;
    }
    const matchedMember = team.find(
      (m) =>
        m.username.toLowerCase() === trimmed.toLowerCase() ||
        m.name.toLowerCase() === trimmed.toLowerCase(),
    );
    setError("");
    setForm((prev) => ({
      ...prev,
      userMetrics: [
        ...prev.userMetrics,
        {
          ...(matchedMember ? { userId: matchedMember.id } : {}),
          username: matchedMember?.username ?? trimmed,
          displayName: matchedMember?.name || trimmed,
          assigned: 0,
          produced: 0,
          completed: 0,
          qcChecked: 0,
          correctMatch: 0,
          wrongMatch: 0,
          skipCount: 0,
          qcErrors: 0,
        },
      ],
    }));
    setCustomUsername("");
  };

  const updateUserRow = (idx: number, patch: Partial<UserMonthlyMetric>) => {
    setForm((prev) => ({
      ...prev,
      userMetrics: prev.userMetrics.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    }));
  };

  const removeUserRow = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      userMetrics: prev.userMetrics.filter((_, i) => i !== idx),
    }));
  };

  const syncProductionFromUsers = () => {
    setForm((prev) => ({
      ...prev,
      totalProduction: userTotals.produced,
      completedProduction: userTotals.completed,
    }));
  };

  const syncQcFromUsers = () => {
    setForm((prev) => ({
      ...prev,
      qcTotalChecked:
        userTotals.qcChecked > 0
          ? userTotals.qcChecked
          : userTotals.correctMatch + userTotals.wrongMatch + userTotals.skipCount,
      qcCorrectMatch: userTotals.correctMatch,
      qcWrongMatch: userTotals.wrongMatch,
      qcSkipCount: userTotals.skipCount,
      qcErrors: userTotals.qcErrors,
    }));
  };

  const handleSubmit = async () => {
    if (busy) return;
    setError("");
    let validated: MonthlySummaryInput;
    try {
      validated = validateAndSanitizeMonthlySummaryInput(form);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Please check your inputs.");
      return;
    }

    setBusy(true);
    try {
      await onSave(validated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save monthly summary.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop ms-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="modal ms-editor-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ms-editor-title"
      >
        <div className="ms-editor-head">
          <div>
            <h2 id="ms-editor-title">
              {isEditingExisting ? "Manage Monthly Summary & Sheet" : "Connect Google Sheet & Data"}
            </h2>
            <p className="muted" style={{ margin: "2px 0 0", fontSize: "12.5px" }}>
              {formatMonthLabel(form.year, form.month)} · Google Sheet connection &amp; team
              performance metrics
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onCancel}
            aria-label="Close editor"
            disabled={busy}
          >
            <X size={16} />
          </button>
        </div>

        <div className="ms-editor-period">
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="ms-edit-month">Month</label>
            <select
              id="ms-edit-month"
              value={form.month}
              onChange={(e) => handlePeriodChange(form.year, Number(e.target.value))}
            >
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="ms-edit-year">Year</label>
            <select
              id="ms-edit-year"
              value={form.year}
              onChange={(e) => handlePeriodChange(Number(e.target.value), form.month)}
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="tabs ms-editor-tabs" role="tablist" aria-label="Editor sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "sheet"}
            className={`tab ${tab === "sheet" ? "active" : ""}`}
            onClick={() => setTab("sheet")}
          >
            Google Sheet Link &amp; Paste
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "overview"}
            className={`tab ${tab === "overview" ? "active" : ""}`}
            onClick={() => setTab("overview")}
          >
            Overall Team Totals
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "users"}
            className={`tab ${tab === "users" ? "active" : ""}`}
            onClick={() => setTab("users")}
          >
            Employee Grid ({form.userMetrics.length})
          </button>
        </div>

        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}
        {syncStatus && (
          <div className="ms-success-box" role="status">
            {syncStatus}
          </div>
        )}

        {tab === "sheet" && (
          <div className="ms-editor-section">
            <div className="ms-sheet-connect-card">
              <div className="ms-editor-subhead">
                <h3>
                  <FileSpreadsheet size={15} style={{ verticalAlign: "-3px", marginRight: 6 }} />
                  Connected Google Sheet
                </h3>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void handleCopyTemplate()}
                >
                  <Copy size={13} /> Copy Google Sheet template
                </button>
              </div>
              <div className="field" style={{ marginBottom: 8 }}>
                <label htmlFor="ms-sheet-url">
                  Google Sheets URL for {formatMonthLabel(form.year, form.month)}
                </label>
                <div className="ms-sheet-url-row">
                  <input
                    id="ms-sheet-url"
                    type="text"
                    value={form.sheetUrl ?? ""}
                    onChange={(e) => setForm((p) => ({ ...p, sheetUrl: e.target.value }))}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void handleSyncFromGoogleSheet()}
                    disabled={syncingSheet || !(form.sheetUrl ?? "").trim()}
                  >
                    {syncingSheet ? (
                      <Loader2 size={13} className="qd-spin" />
                    ) : (
                      <RefreshCw size={13} />
                    )}
                    <span>Sync from Sheet</span>
                  </button>
                </div>
                <div className="field-hint">
                  Automatically detects Employee, Productivity %, Minus %, Overall Quality %, and
                  production/QC counts from your Google Sheet (Internal/External Quality columns are
                  excluded). Set Google Sheet Share to &ldquo;Anyone with the link&rdquo; so the
                  dashboard auto-refreshes whenever the sheet updates.
                </div>
              </div>
            </div>

            <div className="ms-sheet-connect-card">
              <div className="ms-editor-subhead">
                <h3>
                  <ClipboardPaste size={15} style={{ verticalAlign: "-3px", marginRight: 6 }} />
                  Copy &amp; Paste from Google Sheets
                </h3>
                <button type="button" className="btn btn-ghost btn-sm" onClick={handleImportPasted}>
                  Import pasted rows
                </button>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="ms-paste-box">
                  Paste copied Google Sheet cells (Summary totals or Employee table)
                </label>
                <textarea
                  id="ms-paste-box"
                  rows={5}
                  className="ms-mono-textarea"
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  placeholder={`Employee\tProductivity %\tMinus %\tOverall Quality %\nAsha\t94.5%\t5.5%\t98.0%\n\nOr: Employee\tAssigned\tProduced\tCompleted\tQC Checked\tCorrect\tWrong\tSkip\tQC Errors`}
                />
              </div>
            </div>
          </div>
        )}

        {tab === "overview" && (
          <div className="ms-editor-section">
            <div className="ms-editor-subhead">
              <h3>Overall Team Production</h3>
              <div className="ms-sync-actions">
                {form.userMetrics.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={syncProductionFromUsers}
                  >
                    <Calculator size={13} /> Sum from employees ({userTotals.produced})
                  </button>
                )}
              </div>
            </div>

            <div className="ms-form-grid-3">
              <div className="field">
                <label htmlFor="ms-total-prod">Total monthly production</label>
                <input
                  id="ms-total-prod"
                  type="number"
                  min={0}
                  step={1}
                  value={form.totalProduction}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, totalProduction: parseIntField(e.target.value) }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="ms-completed-prod">Completed production</label>
                <input
                  id="ms-completed-prod"
                  type="number"
                  min={0}
                  step={1}
                  value={form.completedProduction}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, completedProduction: parseIntField(e.target.value) }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="ms-target-prod">Monthly target</label>
                <input
                  id="ms-target-prod"
                  type="number"
                  min={0}
                  step={1}
                  value={form.productionTarget}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, productionTarget: parseIntField(e.target.value) }))
                  }
                />
              </div>
            </div>

            <div className="ms-editor-subhead" style={{ marginTop: 4 }}>
              <h3>Overall Team Quality (Overall Quality Only)</h3>
              <div className="ms-sync-actions">
                {form.userMetrics.length > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={syncQcFromUsers}>
                    <Calculator size={13} /> Sum from employee QC rows
                  </button>
                )}
              </div>
            </div>

            <div className="ms-form-grid-3">
              <div className="field">
                <label htmlFor="ms-qc-checked">Total QC checked</label>
                <input
                  id="ms-qc-checked"
                  type="number"
                  min={0}
                  step={1}
                  value={form.qcTotalChecked}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, qcTotalChecked: parseIntField(e.target.value) }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="ms-qc-correct">Correct Match</label>
                <input
                  id="ms-qc-correct"
                  type="number"
                  min={0}
                  step={1}
                  value={form.qcCorrectMatch}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, qcCorrectMatch: parseIntField(e.target.value) }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="ms-qc-wrong">Wrong Match</label>
                <input
                  id="ms-qc-wrong"
                  type="number"
                  min={0}
                  step={1}
                  value={form.qcWrongMatch}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, qcWrongMatch: parseIntField(e.target.value) }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="ms-qc-skip">Skip count</label>
                <input
                  id="ms-qc-skip"
                  type="number"
                  min={0}
                  step={1}
                  value={form.qcSkipCount}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, qcSkipCount: parseIntField(e.target.value) }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="ms-qc-errors">QC errors</label>
                <input
                  id="ms-qc-errors"
                  type="number"
                  min={0}
                  step={1}
                  value={form.qcErrors}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, qcErrors: parseIntField(e.target.value) }))
                  }
                />
              </div>
              <div className="field">
                <label>Calculated Overall Quality %</label>
                <div className="ms-readonly-stat">
                  {previewQuality.overallQualityPercentage !== null
                    ? `${previewQuality.overallQualityPercentage}%`
                    : form.teamPercentages?.overallQualityPercentage !== undefined &&
                        form.teamPercentages.overallQualityPercentage !== null
                      ? `${form.teamPercentages.overallQualityPercentage}%`
                      : "—"}
                </div>
              </div>
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="ms-notes">Notes (optional)</label>
              <textarea
                id="ms-notes"
                rows={2}
                value={form.notes}
                onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                placeholder="Optional summary note..."
              />
            </div>
          </div>
        )}

        {tab === "users" && (
          <div className="ms-editor-section" onPaste={handleGridPaste}>
            <div className="ms-editor-subhead">
              <h3>Individual Productivity &amp; Overall Quality</h3>
              <div className="ms-sync-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={populateTeamRows}>
                  <Users size={13} /> Load team members
                </button>
              </div>
            </div>

            <div className="ms-add-user-row">
              <input
                type="text"
                className="ms-cell-input"
                placeholder="Add employee name or username... (or Ctrl+V rows from Google Sheets)"
                value={customUsername}
                onChange={(e) => setCustomUsername(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustomUserRow();
                  }
                }}
              />
              <button type="button" className="btn btn-ghost btn-sm" onClick={addCustomUserRow}>
                <Plus size={13} /> Add employee
              </button>
            </div>

            {form.userMetrics.length === 0 ? (
              <div className="empty-state" style={{ padding: "28px 12px" }}>
                <div className="big">No employee records yet</div>
                <p style={{ margin: "4px 0 0", fontSize: "13px" }}>
                  Click &ldquo;Load team members&rdquo;, add an employee above, or sync from Google
                  Sheets.
                </p>
              </div>
            ) : (
              <div className="qd-table-wrap ms-editor-table-wrap ms-sheet-grid-wrap">
                <table className="ms-sheet-grid">
                  <thead>
                    <tr className="ms-sheet-col-letters" aria-hidden="true">
                      <th className="ms-sheet-rownum" />
                      <th>A</th>
                      <th>B</th>
                      <th>C</th>
                      <th>D</th>
                      <th>E</th>
                      <th>F</th>
                      <th>G</th>
                      <th>H</th>
                      <th>I</th>
                      <th />
                    </tr>
                    <tr>
                      <th className="ms-sheet-rownum">#</th>
                      <th>Employee</th>
                      <th>Prod %</th>
                      <th>Minus %</th>
                      <th>Overall Quality %</th>
                      <th>Assigned</th>
                      <th>Produced</th>
                      <th>Completed</th>
                      <th>QC Checked</th>
                      <th>QC Errors</th>
                      <th style={{ width: 44 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {form.userMetrics.map((u, idx) => (
                      <tr key={u.username}>
                        <td className="ms-sheet-rownum">{idx + 1}</td>
                        <td>
                          <strong>{u.displayName}</strong>
                          <div className="muted" style={{ fontSize: "11px" }}>
                            @{u.username}
                          </div>
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            step="0.1"
                            placeholder="Auto"
                            className="ms-cell-input ms-sheet-cell ms-num-input"
                            aria-label={`${u.displayName} productivity percentage`}
                            value={u.productivityPercentage ?? ""}
                            onChange={(e) => {
                              const pct = parseOptionalPctField(e.target.value, 999.9);
                              updateUserRow(
                                idx,
                                pct !== undefined
                                  ? { productivityPercentage: pct }
                                  : { productivityPercentage: null },
                              );
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            step="0.1"
                            placeholder="Auto"
                            className="ms-cell-input ms-sheet-cell ms-num-input"
                            aria-label={`${u.displayName} minus percentage`}
                            value={u.minusPercentage ?? ""}
                            onChange={(e) => {
                              const pct = parseOptionalPctField(e.target.value, 999.9);
                              updateUserRow(
                                idx,
                                pct !== undefined
                                  ? { minusPercentage: pct }
                                  : { minusPercentage: null },
                              );
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="0.01"
                            placeholder="Auto"
                            className="ms-cell-input ms-sheet-cell ms-num-input"
                            aria-label={`${u.displayName} overall quality percentage`}
                            value={u.overallQualityPercentage ?? ""}
                            onChange={(e) => {
                              const pct = parseOptionalQualityPctField(e.target.value, 100);
                              updateUserRow(
                                idx,
                                pct !== undefined
                                  ? { overallQualityPercentage: pct }
                                  : { overallQualityPercentage: null },
                              );
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            className="ms-cell-input ms-sheet-cell ms-num-input"
                            aria-label={`${u.displayName} assigned`}
                            value={u.assigned}
                            onChange={(e) =>
                              updateUserRow(idx, { assigned: parseIntField(e.target.value) })
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            className="ms-cell-input ms-sheet-cell ms-num-input"
                            aria-label={`${u.displayName} produced`}
                            value={u.produced}
                            onChange={(e) =>
                              updateUserRow(idx, { produced: parseIntField(e.target.value) })
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            className="ms-cell-input ms-sheet-cell ms-num-input"
                            aria-label={`${u.displayName} completed`}
                            value={u.completed}
                            onChange={(e) =>
                              updateUserRow(idx, { completed: parseIntField(e.target.value) })
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            className="ms-cell-input ms-sheet-cell ms-num-input"
                            aria-label={`${u.displayName} QC checked`}
                            value={u.qcChecked}
                            onChange={(e) =>
                              updateUserRow(idx, { qcChecked: parseIntField(e.target.value) })
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            className="ms-cell-input ms-sheet-cell ms-num-input"
                            aria-label={`${u.displayName} QC errors`}
                            value={u.qcErrors}
                            onChange={(e) =>
                              updateUserRow(idx, { qcErrors: parseIntField(e.target.value) })
                            }
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => removeUserRow(idx)}
                            aria-label={`Remove ${u.displayName}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleSubmit()}
            disabled={busy}
          >
            {busy && <Loader2 size={14} className="qd-spin" />}
            {isEditingExisting ? "Save Monthly Updates" : "Save Monthly Data"}
          </button>
        </div>
      </div>
    </div>
  );
}
