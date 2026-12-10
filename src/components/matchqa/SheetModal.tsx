import { useState } from "react";
import type { Sheet } from "@/lib/sheets";
import { validateSheet } from "@/lib/sheets-rules";

export function SheetModal({
  sheet,
  onSave,
  onCancel,
}: {
  sheet: Sheet | null;
  onSave: (values: { name: string; url: string; description: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(sheet?.name ?? "");
  const [url, setUrl] = useState(sheet?.url ?? "");
  const [description, setDescription] = useState(sheet?.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const invalid = validateSheet(name, url);
    if (invalid) return setError(invalid);
    setError(null);
    setBusy(true);
    try {
      await onSave({ name: name.trim(), url: url.trim(), description: description.trim() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the sheet.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="modal">
        <h2>{sheet ? "Edit sheet" : "Add Google Sheet"}</h2>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div className="field">
            <label>Sheet name</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Staples QA tracker" autoFocus />
          </div>
          <div className="field">
            <label>Google Sheets link</label>
            <input type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
            <div className="field-hint">In Google Sheets, click Share and set "Anyone with the link" to Editor so your team can edit it directly here.</div>
          </div>
          <div className="field">
            <label>Note (optional)</label>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this sheet is for" />
          </div>
          {error && <div className="field-hint" style={{ color: "var(--bad, #e5484d)" }} role="alert">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? (<><span className="spin"></span> Saving…</>) : sheet ? "Save changes" : "Add sheet"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
