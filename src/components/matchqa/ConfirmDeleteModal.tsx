import { useEffect, useId, useRef } from "react";

export interface ConfirmDeleteModalProps {
  open: boolean;
  title: string;
  description: string;
  detail?: string | undefined;
  confirmLabel?: string | undefined;
  cancelLabel?: string | undefined;
  busy?: boolean | undefined;
  error?: string | null | undefined;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDeleteModal({
  open,
  title,
  description,
  detail,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: ConfirmDeleteModalProps) {
  const titleId = useId();
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="modal">
        <h2 id={titleId}>{title}</h2>
        <p id={descId} className="muted" style={{ marginTop: 6, marginBottom: detail ? 8 : 0 }}>
          {description}
        </p>
        {detail && (
          <div
            className="muted"
            style={{
              fontSize: "12.5px",
              padding: "8px 10px",
              borderRadius: "6px",
              background: "var(--surface-2, rgba(255,255,255,0.04))",
              border: "1px solid var(--border)",
              wordBreak: "break-word",
            }}
          >
            {detail}
          </div>
        )}
        {error && (
          <div className="error-box" role="alert" style={{ marginTop: 10 }}>
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => void onConfirm()}
          >
            {busy ? (
              <>
                <span className="spin" /> Deleting…
              </>
            ) : (
              confirmLabel
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
