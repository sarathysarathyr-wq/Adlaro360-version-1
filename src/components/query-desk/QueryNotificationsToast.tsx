import { Reply, X } from "lucide-react";
import { avatarColor, initialsOf, type QueryNotificationItem } from "@/lib/query-notifications";

interface QueryNotificationsToastProps {
  notifications: QueryNotificationItem[];
  onOpen: (notif: QueryNotificationItem) => void;
  onDismiss: (id: string) => void;
  onQuickReply?: ((notif: QueryNotificationItem) => void) | undefined;
  canQuickReply?: ((notif: QueryNotificationItem) => boolean) | undefined;
  subtitle?: string | undefined;
}

export default function QueryNotificationsToast({
  notifications,
  onOpen,
  onDismiss,
  onQuickReply,
  canQuickReply,
  subtitle,
}: QueryNotificationsToastProps) {
  if (notifications.length === 0) return null;

  return (
    <div className="qd-notif-container" role="region" aria-label="Queries Chat notifications" aria-live="polite">
      {notifications.map((notif) => (
        <div
          key={notif.id}
          role="button"
          tabIndex={0}
          className={`qd-notif ${notif.mentioned ? "mentioned" : ""}`}
          aria-label={`Open Queries Chat message from ${notif.author}: ${notif.preview}`}
          onClick={() => onOpen(notif)}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onOpen(notif);
            }
          }}
        >
          <span
            className="qd-notif-avatar"
            style={{ background: avatarColor(notif.author) }}
            aria-hidden="true"
          >
            {initialsOf(notif.author)}
          </span>
          <div className="qd-notif-body">
            <div className="qd-notif-author">{notif.senderName}</div>
            <div className="qd-notif-preview">{notif.preview}</div>
            {subtitle && <div className="qd-notif-kicker">{subtitle}</div>}
            {notif.mentioned && onQuickReply && (!canQuickReply || canQuickReply(notif)) && (
              <button
                type="button"
                className="qd-notif-reply-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickReply(notif);
                }}
              >
                <Reply size={12} /> Reply
              </button>
            )}
          </div>
          <button
            type="button"
            className="qd-notif-close"
            onClick={(e) => {
              e.stopPropagation();
              onDismiss(notif.id);
            }}
            aria-label="Dismiss notification"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
