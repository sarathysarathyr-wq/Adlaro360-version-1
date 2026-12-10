import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, FileSpreadsheet } from "lucide-react";
import type { Sheet } from "@/lib/sheets";

export function TopChromeTabBar({
  sheets,
  activeSheetId,
  isSheetsRoute,
  reorderMode = false,
  onMoveSheet,
  onReorderSheet,
  actions,
  actionsRef,
}: {
  sheets: Sheet[];
  activeSheetId?: string | null;
  isSheetsRoute: boolean;
  reorderMode?: boolean;
  onMoveSheet?: (sheetId: string, delta: -1 | 1) => void;
  onReorderSheet?: (sourceId: string, targetId: string) => void;
  actions?: ReactNode;
  actionsRef?: (el: HTMLDivElement | null) => void;
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  return (
    <header className="chrome-topbar">
      <Link
        to="/dashboard"
        className={`chrome-brand-tab ${!isSheetsRoute ? "active" : ""}`}
        aria-current={!isSheetsRoute ? "page" : undefined}
      >
        <span className="dot" aria-hidden="true" />
        <span>Match QA</span>
      </Link>

      <div className="chrome-tab-sep" aria-hidden="true" />

      <nav className="sheets-tab-strip" aria-label="Sheets">
        {sheets.length === 0 ? (
          <span className="sheets-empty-pill">No sheets yet</span>
        ) : (
          sheets.map((s, index) => {
            const isActive = isSheetsRoute && activeSheetId === s.id;
            const isDropTarget = dragOverId === s.id && draggingId !== s.id;
            return (
              <div
                key={s.id}
                className={`chrome-tab-item ${isActive ? "active" : ""} ${reorderMode ? "is-reordering" : ""}`}
              >
                {reorderMode && onMoveSheet && (
                  <button
                    type="button"
                    className="tab-order-btn"
                    disabled={index === 0}
                    onClick={() => onMoveSheet(s.id, -1)}
                    aria-label={`Move ${s.name} higher priority`}
                    title="Move higher priority"
                  >
                    <ChevronLeft size={12} />
                  </button>
                )}
                <Link
                  to="/sheets/$sheetId"
                  params={{ sheetId: s.id }}
                  className={`sheet-tab ${isActive ? "active" : ""} ${isDropTarget ? "drag-over" : ""}`}
                  title={s.description ? `${s.name} — ${s.description}` : s.name}
                  aria-current={isActive ? "page" : undefined}
                  draggable={Boolean(onReorderSheet)}
                  onDragStart={(e) => {
                    if (!onReorderSheet) return;
                    setDraggingId(s.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", s.id);
                  }}
                  onDragOver={(e) => {
                    if (!onReorderSheet || !draggingId || draggingId === s.id) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDragOverId(s.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverId === s.id) setDragOverId(null);
                  }}
                  onDrop={(e) => {
                    if (!onReorderSheet) return;
                    e.preventDefault();
                    const sourceId = draggingId || e.dataTransfer.getData("text/plain");
                    if (sourceId && sourceId !== s.id) {
                      onReorderSheet(sourceId, s.id);
                    }
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                >
                  <FileSpreadsheet className="sheet-tab-ic" size={13} aria-hidden="true" />
                  <span className="sheet-tab-name">{s.name}</span>
                </Link>
                {reorderMode && onMoveSheet && (
                  <button
                    type="button"
                    className="tab-order-btn"
                    disabled={index === sheets.length - 1}
                    onClick={() => onMoveSheet(s.id, 1)}
                    aria-label={`Move ${s.name} lower priority`}
                    title="Move lower priority"
                  >
                    <ChevronRight size={12} />
                  </button>
                )}
              </div>
            );
          })
        )}
      </nav>

      {(actions || actionsRef) && (
        <div ref={actionsRef} className="chrome-topbar-actions">
          {actions}
        </div>
      )}
    </header>
  );
}
