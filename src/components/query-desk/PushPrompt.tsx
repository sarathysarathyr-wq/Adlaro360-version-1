import { useEffect, useState } from "react";
import { Bell, X } from "lucide-react";
import { pushFallbackMessage } from "@/lib/push-rules";
import { turnOnPushNotifications, usePushNotifications } from "@/lib/usePushNotifications";

const DISMISSED_KEY = "matchqa:push-prompt-dismissed";

/** One-line invitation above the chat to turn on system notifications for this device. */
export default function PushPrompt() {
  const push = usePushNotifications();
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISSED_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  if (!push.ready || dismissed || push.subscribed) return null;
  const canAsk = push.kind === "supported" && push.permission === "default";
  if (!canAsk && push.kind !== "iframe") return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="qd-push-banner" role="status">
      <Bell size={16} className="qd-push-banner-icon" aria-hidden="true" />
      <span className="qd-push-banner-text">
        {canAsk
          ? "Get alerts for new messages on this computer or phone, even when MatchQA is closed."
          : pushFallbackMessage(push.kind, push.permission)}
        {push.error && <span className="qd-push-banner-error"> {push.error}</span>}
      </span>
      {canAsk && (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={push.busy}
          onClick={() => void turnOnPushNotifications()}
        >
          {push.busy ? "Turning on…" : "Enable notifications"}
        </button>
      )}
      <button type="button" className="qd-push-banner-close" onClick={dismiss} aria-label="Hide this message" title="Not now">
        <X size={14} />
      </button>
    </div>
  );
}
