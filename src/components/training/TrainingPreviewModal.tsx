import { useEffect, useState } from "react";
import { Download, ExternalLink, FileSpreadsheet, FileText, X } from "lucide-react";
import { TrainingMediaPlayer } from "@/components/training/TrainingMediaPlayer";
import {
  formatTrainingFileSize,
  trainingKindLabel,
  type TrainingMaterial,
} from "@/lib/training-rules";

interface TrainingPreviewModalProps {
  material: TrainingMaterial;
  url: string;
  onClose: () => void;
  onDownload: (material: TrainingMaterial) => void;
}

interface ParsedSheetPreview {
  sheetName: string;
  rows: string[][];
  truncated: boolean;
}

function parseCsvRows(text: string, maxRows = 200): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && next === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      if (rows.length >= maxRows) {
        return { rows, truncated: i < text.length - 1 };
      }
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return { rows, truncated: false };
}

export function TrainingPreviewModal({
  material,
  url,
  onClose,
  onDownload,
}: TrainingPreviewModalProps) {
  const [textContent, setTextContent] = useState<string | null>(null);
  const [sheetsPreview, setSheetsPreview] = useState<ParsedSheetPreview[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setTextContent(null);
    setSheetsPreview([]);
    setActiveSheetIdx(0);
    setPreviewError(null);

    const needsTextFetch = material.fileExt === "txt" || material.fileKind === "excel";
    if (!needsTextFetch) return undefined;

    setPreviewLoading(true);
    (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`Could not load preview (${res.status}).`);
        }

        if (material.fileExt === "txt") {
          const text = await res.text();
          if (!cancelled) setTextContent(text);
          return;
        }

        if (material.fileExt === "csv") {
          const text = await res.text();
          const parsed = parseCsvRows(text, 200);
          if (!cancelled) {
            setSheetsPreview([
              {
                sheetName: material.fileName,
                rows: parsed.rows,
                truncated: parsed.truncated,
              },
            ]);
          }
          return;
        }

        const xlsxLib = (
          window as unknown as {
            XLSX?: {
              read: (
                data: ArrayBuffer,
                opts: { type: "array" },
              ) => {
                SheetNames: string[];
                Sheets: Record<string, unknown>;
              };
              utils: {
                sheet_to_json: (sheet: unknown, opts: { header: 1; raw: false }) => unknown[][];
              };
            };
          }
        ).XLSX;

        if (!xlsxLib) {
          if (!cancelled) {
            setPreviewError(
              "Inline Excel preview engine is unavailable. Download the file to open it in Excel.",
            );
          }
          return;
        }

        const buffer = await res.arrayBuffer();
        const workbook = xlsxLib.read(buffer, { type: "array" });
        const sheets: ParsedSheetPreview[] = workbook.SheetNames.map((name) => {
          const sheet = workbook.Sheets[name];
          const rawRows = xlsxLib.utils.sheet_to_json(sheet, { header: 1, raw: false });
          const truncated = rawRows.length > 200;
          const rows = rawRows
            .slice(0, 200)
            .map((r) => (Array.isArray(r) ? r.map((v) => String(v ?? "")) : []));
          return { sheetName: name, rows, truncated };
        });

        if (!cancelled) setSheetsPreview(sheets);
      } catch (err) {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : "Could not load file preview.");
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [material, url]);

  const currentSheet = sheetsPreview[activeSheetIdx];

  return (
    <div
      className="modal-backdrop training-preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${material.title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal training-preview-modal">
        <div className="training-preview-head">
          <div className="training-preview-title-wrap">
            <h2>{material.title}</h2>
            <div className="training-preview-meta">
              <span>{material.fileExt.toUpperCase()}</span>
              <span aria-hidden="true">·</span>
              <span>{trainingKindLabel(material.fileKind)}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatTrainingFileSize(material.fileSize)}</span>
              <span aria-hidden="true">·</span>
              <span>{material.category}</span>
            </div>
          </div>
          <div className="training-preview-actions">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-ghost btn-sm"
            >
              <ExternalLink size={14} /> Open in new tab
            </a>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onDownload(material)}
            >
              <Download size={14} /> Download
            </button>
            <button
              type="button"
              className="training-close-btn"
              onClick={onClose}
              aria-label="Close preview"
              title="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {material.description && <p className="training-preview-desc">{material.description}</p>}

        <div className="training-preview-body">
          {(material.fileKind === "video" || material.fileKind === "audio") && (
            <TrainingMediaPlayer
              kind={material.fileKind}
              src={url}
              title={material.title}
              mimeType={material.mimeType}
              fileName={material.fileName}
              onDownload={() => onDownload(material)}
            />
          )}

          {material.fileKind === "pdf" && (
            <div className="training-pdf-wrap">
              <iframe src={url} title={material.title} className="training-pdf-frame" />
            </div>
          )}

          {material.fileKind === "excel" && (
            <div className="training-sheet-preview">
              {previewLoading && (
                <div className="training-preview-status">Loading spreadsheet…</div>
              )}
              {previewError && (
                <div className="training-doc-fallback">
                  <FileSpreadsheet size={32} />
                  <p>{previewError}</p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onDownload(material)}
                  >
                    <Download size={15} /> Download {material.fileName}
                  </button>
                </div>
              )}
              {!previewLoading && !previewError && sheetsPreview.length > 0 && (
                <>
                  {sheetsPreview.length > 1 && (
                    <div className="training-sheet-tabs" role="tablist">
                      {sheetsPreview.map((s, idx) => (
                        <button
                          key={s.sheetName}
                          type="button"
                          role="tab"
                          aria-selected={idx === activeSheetIdx}
                          className={`training-sheet-tab ${idx === activeSheetIdx ? "active" : ""}`}
                          onClick={() => setActiveSheetIdx(idx)}
                        >
                          {s.sheetName}
                        </button>
                      ))}
                    </div>
                  )}
                  {currentSheet && currentSheet.rows.length > 0 ? (
                    <div className="training-table-scroll">
                      <table className="training-preview-table">
                        <thead>
                          <tr>
                            <th className="training-rownum">#</th>
                            {(currentSheet.rows[0] ?? []).map((cell, cIdx) => (
                              <th key={cIdx}>{cell || `Col ${cIdx + 1}`}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {currentSheet.rows.slice(1).map((r, rIdx) => (
                            <tr key={rIdx}>
                              <td className="training-rownum">{rIdx + 2}</td>
                              {(currentSheet.rows[0] ?? []).map((_, cIdx) => (
                                <td key={cIdx}>{r[cIdx] ?? ""}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {currentSheet.truncated && (
                        <div className="training-preview-note">
                          Showing first 200 rows. Download the file to view the complete
                          spreadsheet.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="training-preview-status">This sheet has no rows.</div>
                  )}
                </>
              )}
            </div>
          )}

          {material.fileKind === "document" && material.fileExt === "txt" && (
            <div className="training-text-wrap">
              {previewLoading && <div className="training-preview-status">Loading text file…</div>}
              {previewError && <div className="training-preview-status">{previewError}</div>}
              {!previewLoading && !previewError && (
                <pre className="training-text-preview">{textContent ?? ""}</pre>
              )}
            </div>
          )}

          {material.fileKind === "document" && material.fileExt !== "txt" && (
            <div className="training-doc-fallback">
              <FileText size={36} />
              <h3>{material.fileName}</h3>
              <p>
                Inline browser preview is not supported for {material.fileExt.toUpperCase()} files.
                Download the document to open it in Word or PowerPoint.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onDownload(material)}
              >
                <Download size={15} /> Download {material.fileName}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
