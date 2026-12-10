import { useEffect, useState } from "react";
import { fetchQueryDeskFileUrl, type QueryDeskMessage } from "@/lib/queryDesk";
import ScreenshotPreview from "@/components/query-desk/ScreenshotPreview";

export default function ReplyScreenshot({ message }: { message: QueryDeskMessage }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setUrl(null); setError("");
    fetchQueryDeskFileUrl(message.id).then((value) => { if (!cancelled) setUrl(value); }).catch(() => { if (!cancelled) setError("Screenshot could not be loaded."); });
    return () => { cancelled = true; };
  }, [message.id]);
  const name = message.attachment?.name ?? "Original screenshot";
  return <div className="qd-reply-screenshot">
    {url ? (
      <button
        type="button"
        className="qd-reply-image"
        aria-label={`Preview original ${name}`}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          setOpen(true);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          setOpen(true);
        }}
      >
        <img src={url} alt={`Original screenshot: ${name}`} />
      </button>
    ) : (
      <span>{error || "Loading original screenshot…"}</span>
    )}
    {open && url && <ScreenshotPreview url={url} name={name} onClose={() => setOpen(false)} />}
  </div>;
}