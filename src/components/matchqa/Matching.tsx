import { useCallback, useRef, useState } from "react";
import { runProductMatch } from "@/lib/match.functions";
import {
  buildResultsWorkbookSheets,
  buildShortReason,
  computeBulkMatchSummary,
  createStyledResultsWorkbookBlob,
  identifyWebsite,
  parseCompetitorSheetGrid,
  parseCsvGrid,
  type BulkProcessedRow,
  type CompetitorPair,
  type ParsedCompetitorSheet,
} from "@/lib/match/website";
import { verdictClass, verdictDisplayLabel } from "@/lib/verdict";
import type {
  ComparisonMethod,
  MatchResult,
  MatchStatusLabel,
  ProductAttributes,
  Project,
  Verdict,
} from "@/lib/types";

async function matchProducts(
  projectId: string,
  url1: string,
  url2: string,
  title1?: string,
  title2?: string,
): Promise<MatchResult> {
  try {
    const result = await runProductMatch({
      data: {
        projectId,
        url1,
        url2,
        title1: title1?.trim() || undefined,
        title2: title2?.trim() || undefined,
      },
    });
    const verdict: Verdict = (["Correct", "Wrong", "Not Verified"] as const).includes(
      result.verdict,
    )
      ? result.verdict
      : "Not Verified";
    const statusLabel: MatchStatusLabel =
      result.statusLabel ??
      (verdict === "Correct"
        ? "CORRECT MATCH"
        : verdict === "Wrong"
          ? "WRONG MATCH"
          : "UNABLE TO VERIFY");
    const comparisonMethod: ComparisonMethod = result.comparisonMethod ?? "URL";
    return {
      verdict,
      statusLabel,
      comparisonMethod,
      reason: result.reason || "",
      feedback: result.feedback || result.reason || "",
      attributes: result.attributes || null,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : "network error";
    return {
      verdict: "Not Verified",
      statusLabel: "UNABLE TO VERIFY",
      comparisonMethod: "Title",
      reason: "Could not reach the matching service: " + message,
      feedback:
        "Marked UNABLE TO VERIFY because the matching service could not be reached (" +
        message +
        ").",
      attributes: null,
    };
  }
}

function AttributesTable({ attributes }: { attributes: MatchResult["attributes"] }) {
  if (!attributes || !attributes.url1 || !attributes.url2) return null;
  const fields: [keyof ProductAttributes, string][] = [
    ["type", "Type"],
    ["name", "Name"],
    ["brand", "Brand"],
    ["model", "Mfr Model"],
    ["upc", "UPC/GTIN"],
    ["retailerSku", "Retailer SKU"],
    ["capacity", "Capacity"],
    ["color", "Color"],
    ["material", "Material"],
    ["wheels", "Wheels"],
    ["pack", "Pack"],
    ["size", "Size"],
    ["gender", "Gender/Age"],
    ["key_specs", "Key specs"],
  ];
  return (
    <table style={{ marginTop: "14px" }}>
      <thead>
        <tr>
          <th></th>
          <th>Product 1</th>
          <th>Product 2</th>
        </tr>
      </thead>
      <tbody>
        {fields.map(([key, label]) => {
          const v1 = String(attributes.url1[key] ?? "—");
          const v2 = String(attributes.url2[key] ?? "—");
          const differs = v1.toLowerCase() !== v2.toLowerCase() && v1 !== "—" && v2 !== "—";
          const style = differs ? { color: "var(--bad)" } : {};
          return (
            <tr key={key}>
              <td className="muted">{label}</td>
              <td className="mono" style={style}>
                {v1}
              </td>
              <td className="mono" style={style}>
                {v2}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function VerdictBox({ result, loading }: { result: MatchResult | null; loading: boolean }) {
  if (loading) {
    return (
      <div className="verdict-box show">
        <div style={{ color: "var(--text-dim)", fontSize: "13.5px" }}>
          Researching both listings and checking against this project's matching instructions…
        </div>
      </div>
    );
  }
  if (!result) return null;
  const icon =
    result.verdict === "Correct" ? "\u2713" : result.verdict === "Wrong" ? "\u2715" : "?";
  const statusLabel = verdictDisplayLabel(result);
  const method = result.comparisonMethod ?? "URL";
  return (
    <div className={`verdict-box show ${verdictClass(result.verdict)}`}>
      <div className="verdict-head-row">
        <div className="verdict-label">
          <span>
            {icon} {statusLabel}
          </span>
        </div>
        <span className="match-method-tag">Comparison Method: {method}</span>
      </div>
      {result.reason && (
        <div className="verdict-reason">
          <strong>Matching Reason:</strong> {result.reason}
        </div>
      )}
      {result.feedback && (
        <div className="verdict-feedback">
          <strong>Feedback:</strong> {result.feedback}
        </div>
      )}
      <AttributesTable attributes={result.attributes} />
      <div className="verdict-meta">Compared just now</div>
    </div>
  );
}

export function SingleMatch({
  project,
  showToast,
}: {
  project: Project;
  showToast: (m: string) => void;
}) {
  const [url1, setUrl1] = useState("");
  const [url2, setUrl2] = useState("");
  const [title1, setTitle1] = useState("");
  const [title2, setTitle2] = useState("");
  const [result, setResult] = useState<MatchResult | null>(null);
  const [loading, setLoading] = useState(false);

  const handleCompare = async () => {
    const hasSide1 = Boolean(url1.trim() || title1.trim());
    const hasSide2 = Boolean(url2.trim() || title2.trim());
    if (!hasSide1 || !hasSide2) {
      showToast("Enter URLs or product titles for both products.");
      return;
    }
    setLoading(true);
    setResult(null);
    setResult(
      await matchProducts(project.id, url1.trim(), url2.trim(), title1.trim(), title2.trim()),
    );
    setLoading(false);
  };

  return (
    <div className="card">
      <div className="url-row">
        <div className="field" style={{ marginBottom: 0 }}>
          <label>URL 1 (reference)</label>
          <input
            type="text"
            value={url1}
            onChange={(e) => setUrl1(e.target.value)}
            placeholder="https://…"
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>URL 2 (comparison)</label>
          <input
            type="text"
            value={url2}
            onChange={(e) => setUrl2(e.target.value)}
            placeholder="https://…"
          />
        </div>
        <button className="btn btn-primary" onClick={handleCompare} disabled={loading}>
          {loading ? (
            <>
              <span className="spin"></span> Comparing…
            </>
          ) : (
            "Compare"
          )}
        </button>
      </div>
      <div className="grid-2" style={{ marginTop: "12px" }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>Product Title 1 (fallback if URL is blocked)</label>
          <input
            type="text"
            value={title1}
            onChange={(e) => setTitle1(e.target.value)}
            placeholder="Optional product title for Product 1"
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>Product Title 2 (fallback if URL is blocked)</label>
          <input
            type="text"
            value={title2}
            onChange={(e) => setTitle2(e.target.value)}
            placeholder="Optional product title for Product 2"
          />
        </div>
      </div>
      <VerdictBox result={result} loading={loading} />
    </div>
  );
}

interface BulkState {
  parsed: ParsedCompetitorSheet;
  pairs: CompetitorPair[];
  index: number;
  paused: boolean;
  cancelled: boolean;
  running: boolean;
  projectId: string;
  fileBaseName: string;
  processedRows: BulkProcessedRow[];
}

type SheetLib = {
  read: (
    d: ArrayBuffer,
    o: { type: string },
  ) => { SheetNames: string[]; Sheets: Record<string, unknown> };
  writeFile?: (wb: unknown, filename: string) => void;
  utils: {
    sheet_to_json: (s: unknown, o: { header: number; defval?: string }) => unknown[][];
    aoa_to_sheet?: (data: Array<Array<string | number>>) => unknown;
    book_new?: () => unknown;
    book_append_sheet?: (wb: unknown, ws: unknown, name: string) => void;
  };
};

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("Could not read text file"));
    reader.readAsText(file);
  });
}

function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error("Could not read spreadsheet file"));
    reader.readAsArrayBuffer(file);
  });
}

async function readSheetGrid(file: File): Promise<unknown[][] | null> {
  const isCsv = /\.csv$/i.test(file.name);
  const XLSX = (window as unknown as { XLSX?: SheetLib }).XLSX;

  if (isCsv) {
    const text = await readFileAsText(file);
    const grid = parseCsvGrid(text);
    return grid.length > 0 ? grid : null;
  }

  if (!XLSX) {
    throw new Error(
      "Excel parser is still loading. Please wait a moment and re-upload, or upload a .csv file.",
    );
  }

  const data = await readFileAsArrayBuffer(file);
  const wb = XLSX.read(data, { type: "array" });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return null;
  const grid = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: "" });
  return grid.length > 0 ? grid : null;
}

function renderCellUrl(url: string) {
  if (!url) return <span className="muted">—</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="bulk-url-link mono"
      title={url}
    >
      {url}
    </a>
  );
}

export function BulkMatch({ project }: { project: Project }) {
  const [fileInfo, setFileInfo] = useState<{
    name: string;
    rows: number;
    layoutLabel: string;
  } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [showControls, setShowControls] = useState(false);
  const [bulkState, setBulkState] = useState<BulkState | null>(null);
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState("0 / 0 products");
  const [progressStatus, setProgressStatus] = useState("Idle");
  const [showDownload, setShowDownload] = useState(false);
  const [showStart, setShowStart] = useState(true);
  const [showPause, setShowPause] = useState(false);
  const [showResume, setShowResume] = useState(false);
  const [showCancelBtn, setShowCancelBtn] = useState(false);
  const dragRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bulkStateRef = useRef<BulkState | null>(null);

  bulkStateRef.current = bulkState;

  const projectSite = identifyWebsite(project.website);

  const handleFile = async (file: File) => {
    try {
      const grid = await readSheetGrid(file);
      if (!grid) {
        setFileError("The uploaded file appears to be empty or unreadable.");
        setFileInfo(null);
        setShowControls(false);
        return;
      }

      const parsed = parseCompetitorSheetGrid(grid, project.website);
      if (!parsed) {
        setFileError(
          'Could not detect product columns. Upload an Excel/CSV sheet with Seed/Competitor columns, "CD URL" & "Cluster URL", or grouped Website / Product Title / Product URL rows.',
        );
        setFileInfo(null);
        setShowControls(false);
        return;
      }

      const layoutLabel =
        parsed.layout === "landscape-sectioned"
          ? "Dynamic Landscape Seed-to-Cluster sheet"
          : parsed.layout === "grouped"
            ? "Website-grouped Seed vs Competitor pairs"
            : parsed.layout === "legacy"
              ? "CD URL / Cluster URL paired sheet"
              : "Paired Seed vs Competitor sheet";

      setBulkState({
        parsed,
        pairs: parsed.pairs,
        index: 0,
        paused: false,
        cancelled: false,
        running: false,
        projectId: project.id,
        fileBaseName: file.name.replace(/\.[^.]+$/, ""),
        processedRows: [],
      });
      setFileInfo({ name: file.name, rows: parsed.pairs.length, layoutLabel });
      setFileError(null);
      setShowControls(true);
      setShowStart(true);
      setShowPause(false);
      setShowResume(false);
      setShowCancelBtn(false);
      setShowDownload(false);
      setProgress(0);
      setProgressText(`0 / ${parsed.pairs.length} products`);
      setProgressStatus("Idle");
    } catch (err) {
      setFileError(
        "Could not read this file: " + (err instanceof Error ? err.message : "unknown error"),
      );
      setFileInfo(null);
      setShowControls(false);
    }
  };

  const runBulk = useCallback(async () => {
    const s = bulkStateRef.current;
    if (!s) return;
    s.running = true;
    s.paused = false;
    setShowStart(false);
    setShowPause(true);
    setShowResume(false);
    setShowCancelBtn(true);
    setProgressStatus("Running");

    while (s.index < s.pairs.length && !s.paused && !s.cancelled) {
      const pair = s.pairs[s.index];
      if (!pair) break;
      setProgressStatus(`Comparing pair ${s.index + 1} of ${s.pairs.length}…`);

      let result: MatchResult;
      if (pair.precheckUnverifiedReason) {
        result = {
          verdict: "Not Verified",
          statusLabel: "UNABLE TO VERIFY",
          comparisonMethod: "Title",
          reason: pair.precheckUnverifiedReason,
          feedback: `Marked UNABLE TO VERIFY because ${pair.precheckUnverifiedReason}`,
          attributes: null,
        };
      } else {
        result = await matchProducts(
          s.projectId,
          pair.seedUrl,
          pair.competitorUrl,
          pair.seedTitle,
          pair.competitorTitle,
        );
      }

      const resolvedSeedTitle = pair.seedTitle || result.attributes?.url1?.name || "";
      const resolvedCompTitle = pair.competitorTitle || result.attributes?.url2?.name || "";
      const shortReason = buildShortReason(result.verdict, result.reason);

      const statusLabel = verdictDisplayLabel(result);
      const comparisonMethod = result.comparisonMethod ?? "URL";
      const feedback =
        result.feedback?.trim() ||
        result.reason?.trim() ||
        `Marked ${statusLabel} via ${comparisonMethod} comparison.`;

      const processed: BulkProcessedRow = {
        pair: {
          ...pair,
          seedTitle: resolvedSeedTitle,
          competitorTitle: resolvedCompTitle,
        },
        verdict: result.verdict,
        statusLabel,
        comparisonMethod,
        shortReason,
        reason: result.reason,
        feedback,
        result,
      };

      s.processedRows = [...s.processedRows, processed];
      s.index++;
      setProgress(s.pairs.length ? Math.round((s.index / s.pairs.length) * 100) : 0);
      setProgressText(`${s.index} / ${s.pairs.length} products`);
      setBulkState({ ...s });
    }
    s.running = false;

    if (s.processedRows.length > 0) {
      setShowDownload(true);
    }
    if (s.index >= s.pairs.length) {
      setShowPause(false);
      setShowCancelBtn(false);
      setProgressStatus("Done");
    }
  }, []);

  const handlePause = () => {
    const s = bulkStateRef.current;
    if (!s) return;
    s.paused = true;
    setShowPause(false);
    setShowResume(true);
    setProgressStatus("Paused");
  };

  const handleResume = () => {
    const s = bulkStateRef.current;
    if (!s) return;
    s.paused = false;
    setShowPause(true);
    setShowResume(false);
    void runBulk();
  };

  const handleCancel = () => {
    const s = bulkStateRef.current;
    if (!s) return;
    s.cancelled = true;
    setShowPause(false);
    setShowCancelBtn(false);
    setProgressStatus("Cancelled");
  };

  const handleDownload = async () => {
    const s = bulkStateRef.current;
    if (!s) return;

    try {
      const blob = await createStyledResultsWorkbookBlob(s.parsed, s.processedRows, project.name);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${s.fileBaseName} - matched results.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    } catch {
      const { resultsHeaders, resultsRows } = buildResultsWorkbookSheets(
        s.parsed,
        s.processedRows,
        project.name,
      );
      const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;
      const csvRows = [
        resultsHeaders.map(quote).join(","),
        ...resultsRows.map((row) => row.map(quote).join(",")),
      ];
      const blob = new Blob([csvRows.join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${s.fileBaseName} - matched results.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const processedRows = bulkState?.processedRows ?? [];
  const summary = computeBulkMatchSummary(processedRows);

  return (
    <div className="card">
      <div className="seed-banner">
        <div>
          <span className="seed-banner-label">Project Seed Website:</span>{" "}
          <strong>{projectSite.displayName || project.website || "Not configured"}</strong>
          {projectSite.domain && <span className="muted mono"> ({projectSite.domain})</span>}
        </div>
        <span className="muted" style={{ fontSize: "12px" }}>
          Products matching this website are treated as Seed and paired against Competitor products
          row-by-row or by Account ID.
        </span>
      </div>

      <div
        className="dropzone"
        ref={dragRef}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          dragRef.current?.classList.add("drag");
        }}
        onDragLeave={() => dragRef.current?.classList.remove("drag")}
        onDrop={(e) => {
          e.preventDefault();
          dragRef.current?.classList.remove("drag");
          const file = e.dataTransfer.files[0];
          if (file) void handleFile(file);
        }}
      >
        <div className="big">Drop an Excel or CSV competitor sheet here, or click to upload</div>
        <div className="small">
          Supports .xlsx, .xls, and .csv (Seed/Competitor sheets, Account ID grouped sheets, or CD
          URL / Cluster URL columns).
        </div>
        <input
          type="file"
          ref={fileInputRef}
          accept=".xlsx,.xls,.csv"
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void handleFile(file);
          }}
        />
      </div>

      <div style={{ marginTop: "12px", fontSize: "13px", color: "var(--text-dim)" }}>
        {fileInfo && (
          <span>
            <strong>{fileInfo.name}</strong> — {fileInfo.rows} comparison pairs detected (
            {fileInfo.layoutLabel}).
          </span>
        )}
        {fileError && <span style={{ color: "var(--bad)" }}>{fileError}</span>}
      </div>

      {showControls && (
        <div style={{ marginTop: "16px" }}>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {showStart && (
              <button className="btn btn-primary" onClick={() => void runBulk()}>
                Start matching
              </button>
            )}
            {showPause && (
              <button className="btn btn-ghost" onClick={handlePause}>
                Pause
              </button>
            )}
            {showResume && (
              <button className="btn btn-ghost" onClick={handleResume}>
                Resume
              </button>
            )}
            {showCancelBtn && (
              <button className="btn btn-danger" onClick={handleCancel}>
                Cancel
              </button>
            )}
            {showDownload && (
              <button className="btn btn-ghost" onClick={() => void handleDownload()}>
                Download Results
              </button>
            )}
          </div>

          <div className="progress-wrap" style={{ display: "block" }}>
            <div className="progress-bar-bg">
              <div className="progress-bar-fill" style={{ width: progress + "%" }}></div>
            </div>
            <div className="progress-meta">
              <span>{progressText}</span>
              <span>{progressStatus}</span>
            </div>
          </div>

          {processedRows.length > 0 && (
            <>
              <div className="bulk-summary-dashboard" aria-label="Matching summary dashboard">
                <div className="bulk-kpi-card">
                  <div className="num">{summary.totalProcessed}</div>
                  <div className="lbl">Total Products Processed</div>
                </div>
                <div className="bulk-kpi-card kpi-good">
                  <div className="num">{summary.correctCount}</div>
                  <div className="lbl">Correct Matches ({summary.correctPct}%)</div>
                </div>
                <div className="bulk-kpi-card kpi-bad">
                  <div className="num">{summary.wrongCount}</div>
                  <div className="lbl">Wrong Matches ({summary.wrongPct}%)</div>
                </div>
                <div className="bulk-kpi-card kpi-warn">
                  <div className="num">{summary.unverifiedCount}</div>
                  <div className="lbl">Unable to Verify ({summary.unverifiedPct}%)</div>
                </div>
                <div className="bulk-kpi-card kpi-accent">
                  <div className="num">{summary.qualityPct}%</div>
                  <div className="lbl">Matching Accuracy Percentage</div>
                </div>
              </div>

              <div className="bulk-results-table-wrap">
                <table className="bulk-results-table">
                  <thead>
                    <tr>
                      <th>Account ID</th>
                      <th>Seed Website</th>
                      <th>Seed Product Title</th>
                      <th>Seed Product URL</th>
                      <th>Competitor Website</th>
                      <th>Competitor Product Title</th>
                      <th>Competitor Product URL</th>
                      <th className="bulk-status-col-head is-correct">CORRECT MATCH</th>
                      <th className="bulk-status-col-head is-wrong">WRONG MATCH</th>
                      <th className="bulk-status-col-head is-unable">UNABLE TO VERIFY</th>
                      <th>Comparison Method</th>
                      <th>Short Reason</th>
                      <th>Matching Reason</th>
                      <th>Feedback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {processedRows.map((row) => {
                      const isCorrect = row.verdict === "Correct";
                      const isWrong = row.verdict === "Wrong";
                      const isUnable = row.verdict === "Not Verified";
                      const shortReason = isCorrect
                        ? ""
                        : row.shortReason || buildShortReason(row.verdict, row.reason);
                      return (
                        <tr key={row.pair.id}>
                          <td className="mono">{row.pair.accountId}</td>
                          <td>{row.pair.seedWebsite || "—"}</td>
                          <td>{row.pair.seedTitle || <span className="muted">—</span>}</td>
                          <td>{renderCellUrl(row.pair.seedUrl)}</td>
                          <td>{row.pair.competitorWebsite || "—"}</td>
                          <td>{row.pair.competitorTitle || <span className="muted">—</span>}</td>
                          <td>{renderCellUrl(row.pair.competitorUrl)}</td>
                          <td
                            className={`bulk-status-col ${isCorrect ? "bulk-status-cell-correct" : ""}`}
                          >
                            {isCorrect ? (
                              <span className="match-status-badge correct">CORRECT MATCH</span>
                            ) : null}
                          </td>
                          <td
                            className={`bulk-status-col ${isWrong ? "bulk-status-cell-wrong" : ""}`}
                          >
                            {isWrong ? (
                              <span className="match-status-badge wrong">WRONG MATCH</span>
                            ) : null}
                          </td>
                          <td
                            className={`bulk-status-col ${isUnable ? "bulk-status-cell-unable" : ""}`}
                          >
                            {isUnable ? (
                              <span className="match-status-badge notverified">
                                UNABLE TO VERIFY
                              </span>
                            ) : null}
                          </td>
                          <td>
                            <span className="match-method-tag">{row.comparisonMethod}</span>
                          </td>
                          <td
                            className={`bulk-short-reason-cell ${
                              isWrong ? "is-wrong" : isUnable ? "is-unable" : ""
                            }`}
                          >
                            {shortReason || <span className="muted">—</span>}
                          </td>
                          <td className="bulk-reason-cell">{row.reason}</td>
                          <td className="bulk-reason-cell">{row.feedback || row.reason || "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function RulesView({ project, onEdit }: { project: Project; onEdit: (() => void) | null }) {
  return (
    <div className="card">
      <h2 style={{ fontSize: "14.5px", margin: "0 0 12px" }}>Matching instructions</h2>
      <div
        style={{
          whiteSpace: "pre-wrap",
          fontSize: "13.5px",
          lineHeight: 1.6,
          color: "var(--text-dim)",
        }}
      >
        {project.instructions || "No instructions set for this project yet."}
      </div>
      {onEdit && (
        <div style={{ marginTop: "16px" }}>
          <button className="btn btn-ghost btn-sm" onClick={onEdit}>
            Edit in Projects
          </button>
        </div>
      )}
    </div>
  );
}
