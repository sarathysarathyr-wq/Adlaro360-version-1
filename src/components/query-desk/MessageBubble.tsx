import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Download,
  FileText,
  Loader2,
  Reply,
  Smile,
  MoreVertical,
  Pin,
  PinOff,
  Plus,
  Trash2,
  ZoomIn,
} from "lucide-react";
import ScreenshotPreview from "@/components/query-desk/ScreenshotPreview";
import ReplyScreenshot from "@/components/query-desk/ReplyScreenshot";
import ChatMentions from "@/components/query-desk/ChatMentions";
import { AvatarBadge } from "@/components/matchqa/AvatarBadge";
import type { MentionMember } from "@/lib/query-features-rules";
import {
  fetchQueryDeskFileUrl,
  formatFileSize,
  toggleQueryDeskReaction,
  removeQueryDeskReaction,
  saveQueryDeskItem,
  unsaveQueryDeskItem,
  type QueryDeskMessage,
  type QueryDeskReactionGroup,
} from "@/lib/queryDesk";
import {
  displayBody,
  isScreenshot,
  optionFor,
  parseVerification,
  QC_BUTTON_OPTIONS,
  qcOptionFor,
  type VerificationChoice,
  type VerificationResult,
} from "@/lib/verification";

interface MessageBubbleProps {
  message: QueryDeskMessage;
  parent: QueryDeskMessage | null;
  isMine: boolean;
  isDoubt: boolean;
  isReplied: boolean;
  currentUsername: string;
  team: MentionMember[];
  isAdmin: boolean;
  selectMode: boolean;
  selected: boolean;
  onSelectToggle: (id: string) => void;
  onReply: (message: QueryDeskMessage) => void;
  onReactionsChanged: (messageId: string, reactions: QueryDeskReactionGroup[]) => void;
  onDeleteOne: (id: string) => void;
  /** Latest verification of this screenshot, if any. */
  verification?: VerificationResult | null;
  /** Set when the current person may verify this screenshot. */
  onVerify?: ((message: QueryDeskMessage, choice: VerificationChoice) => Promise<void>) | undefined;
  isPinned?: boolean;
  canUnpin?: boolean;
  pinBusy?: boolean;
  onTogglePin?: ((message: QueryDeskMessage) => void) | undefined;
}

const REACTION_EMOJIS = [
  "\u{1F44D}",
  "\u{1F495}",
  "\u{1F606}",
  "\u{1F62E}",
  "\u{1F622}",
  "\u{1F44F}",
  "\u{1F525}",
  "\u{1F44C}",
];

export function formatTime(iso: string): string {
  const date = new Date(iso);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString([], {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
}

const AVATAR_COLORS = [
  "#2563EB",
  "#15803D",
  "#B45309",
  "#0F766E",
  "#B91C1C",
  "#1D4ED8",
  "#9A3412",
  "#0E7490",
];

function avatarColor(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] ?? "#2563EB";
}

function initialsOf(name: string): string {
  const parts = name.split(/[\s._-]+/).filter(Boolean);
  const letters = parts
    .slice(0, 2)
    .map((p) => (p[0] ?? "").toUpperCase())
    .join("");
  return letters || name.slice(0, 1).toUpperCase();
}

type ConfirmAction = { type: "save" } | { type: "delete" } | null;

function AttachmentView({
  messageId,
  name,
  type,
  size,
  isAdmin,
  selectMode,
  onDeleteOne,
  footer,
}: {
  messageId: string;
  name: string;
  type: string;
  size: number;
  isAdmin: boolean;
  selectMode: boolean;
  onDeleteOne: (id: string) => void;
  footer?: ReactNode;
}) {
  const isImage = isScreenshot({ attachment: { type, name } });
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmAction>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const actionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isImage) return;
    let cancelled = false;
    fetchQueryDeskFileUrl(messageId)
      .then((url) => {
        if (!cancelled) setImageUrl(url);
      })
      .catch(() => {
        if (!cancelled) setError("Image could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [messageId, isImage]);

  useEffect(() => {
    if (!showActions) return;
    const handler = (e: MouseEvent) => {
      if (actionRef.current && !actionRef.current.contains(e.target as Node)) {
        setShowActions(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showActions]);

  const openFile = async () => {
    const tab = window.open("", "_blank", "noopener,noreferrer");
    setOpening(true);
    setError(null);
    try {
      const url = await fetchQueryDeskFileUrl(messageId);
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (err) {
      tab?.close();
      setError(err instanceof Error ? err.message : "File could not be opened.");
    } finally {
      setOpening(false);
    }
  };

  const handleConfirm = async () => {
    if (!confirm) return;
    if (confirm.type === "save") {
      setSaving(true);
      try {
        await saveQueryDeskItem(messageId);
      } catch {
        // ignore
      } finally {
        setSaving(false);
        setConfirm(null);
        setShowActions(false);
      }
    } else {
      setDeleting(true);
      try {
        await unsaveQueryDeskItem(messageId);
      } catch {
        // ignore
      } finally {
        setDeleting(false);
        setConfirm(null);
        setShowActions(false);
      }
    }
  };

  const handleAdminDelete = () => {
    setShowActions(false);
    onDeleteOne(messageId);
  };

  if (isImage) {
    return (
      <div className="qd-attachment-image">
        {imageUrl ? (
          <div className="qd-image-actions-wrap" ref={actionRef}>
            <button
              type="button"
              className="qd-image-open"
              onClick={(e) => {
                if (selectMode) return;
                e.stopPropagation();
                e.preventDefault();
                setPreview(true);
              }}
              onDoubleClick={(e) => {
                if (selectMode) return;
                e.stopPropagation();
                e.preventDefault();
                setPreview(true);
              }}
              aria-label={`View ${name} full screen`}
              title="Click or double-click to view full screen"
            >
              <img src={imageUrl} alt={name} loading="lazy" />
            </button>
            <button
              type="button"
              className="qd-image-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                setShowActions((s) => !s);
              }}
              aria-label="Image actions"
            >
              <MoreVertical size={16} />
            </button>
            {showActions && (
              <div className="qd-image-popup" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => {
                    setShowActions(false);
                    setPreview(true);
                  }}
                >
                  <ZoomIn size={15} /> ZOOM
                </button>
                <button type="button" onClick={() => setConfirm({ type: "save" })}>
                  <Plus size={15} /> ADD
                </button>
                {isAdmin && (
                  <button type="button" className="danger" onClick={handleAdminDelete}>
                    <Trash2 size={15} /> DELETE
                  </button>
                )}
                {!isAdmin && (
                  <button
                    type="button"
                    className="danger"
                    onClick={() => setConfirm({ type: "delete" })}
                  >
                    <Trash2 size={15} /> REMOVE SAVED
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="qd-image-placeholder">{error ?? "Loading image…"}</div>
        )}
        {footer}
        {preview && imageUrl && (
          <ScreenshotPreview url={imageUrl} name={name} onClose={() => setPreview(false)} />
        )}
        {confirm && (
          <div
            className="qd-confirm-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) setConfirm(null);
            }}
          >
            <div className="qd-confirm-dialog">
              <h3>
                {confirm.type === "save" ? "Add to saved items?" : "Remove from saved items?"}
              </h3>
              <p>
                {confirm.type === "save"
                  ? "This image will be bookmarked for quick access later."
                  : "This image will be removed from your saved items. The original message will not be deleted."}
              </p>
              <div className="qd-confirm-actions">
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => setConfirm(null)}
                  disabled={saving || deleting}
                >
                  Cancel
                </button>
                <button
                  className={`btn btn-sm ${confirm.type === "delete" ? "btn-danger" : "btn-primary"}`}
                  onClick={() => void handleConfirm()}
                  disabled={saving || deleting}
                >
                  {saving || deleting ? <Loader2 size={14} className="qd-spin" /> : null}
                  {confirm.type === "save" ? "Add" : "Remove"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="qd-attachment">
      <div className="qd-attachment-icon">
        <FileText size={18} />
      </div>
      <div className="qd-attachment-meta">
        <div className="qd-attachment-name">{name}</div>
        <div className="qd-attachment-size">{formatFileSize(size)}</div>
      </div>
      <button
        type="button"
        className="qd-attachment-btn"
        onClick={openFile}
        disabled={opening}
        aria-label={`Open ${name}`}
      >
        {opening ? <Loader2 size={16} className="qd-spin" /> : <Download size={16} />}
      </button>
      {error && <div className="qd-inline-error">{error}</div>}
    </div>
  );
}

function VerificationBar({
  message,
  verification,
  onVerify,
}: {
  message: QueryDeskMessage;
  verification: VerificationResult | null;
  onVerify: ((message: QueryDeskMessage, choice: VerificationChoice) => Promise<void>) | undefined;
}) {
  const [sending, setSending] = useState<VerificationChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  if (!onVerify && !verification) return null;

  const pick = async (choice: VerificationChoice) => {
    if (!onVerify || inFlightRef.current || sending || verification?.choice === choice) return;
    inFlightRef.current = true;
    setSending(choice);
    setError(null);
    try {
      await onVerify(message, choice);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save QC feedback.");
    } finally {
      inFlightRef.current = false;
      setSending(null);
    }
  };

  const resultOption = verification ? qcOptionFor(verification.choice) : null;

  return (
    <div
      className="qd-verify"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {onVerify && (
        <div className="qd-verify-buttons" role="group" aria-label="QC product feedback">
          {QC_BUTTON_OPTIONS.map((o) => {
            const active = verification?.choice === o.choice;
            return (
              <button
                key={o.choice}
                type="button"
                className={`qd-verify-btn ${o.choice} ${active ? "active" : ""}`}
                aria-pressed={active}
                disabled={!!sending || active}
                onClick={(e) => {
                  e.stopPropagation();
                  void pick(o.choice);
                }}
              >
                {sending === o.choice ? (
                  <Loader2 size={13} className="qd-spin" />
                ) : (
                  <span className="qd-verify-emoji" aria-hidden="true">
                    {o.dot}
                  </span>
                )}
                <span>{o.label}</span>
              </button>
            );
          })}
        </div>
      )}
      {verification && resultOption && (
        <div className={`qd-verify-result ${verification.choice}`}>
          {resultOption.statusIcon} {resultOption.label}
          <span> - by {verification.author}</span>
        </div>
      )}
      {error && (
        <div className="qd-inline-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

function ReactionPicker({
  onPick,
  onClose,
}: {
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="qd-reaction-picker" onMouseLeave={onClose}>
      {REACTION_EMOJIS.map((emoji) => (
        <button key={emoji} type="button" onClick={() => onPick(emoji)}>
          {emoji}
        </button>
      ))}
    </div>
  );
}

function ReactionDisplay({
  reactions,
  currentUsername,
  onToggle,
}: {
  reactions: QueryDeskReactionGroup[];
  currentUsername: string;
  onToggle: (emoji: string) => void;
}) {
  if (reactions.length === 0) return null;
  return (
    <div className="qd-reactions">
      {reactions.map((group) => {
        const mine = group.usernames.includes(currentUsername);
        return (
          <button
            key={group.emoji}
            type="button"
            className={`qd-reaction-chip ${mine ? "mine" : ""}`}
            onClick={() => onToggle(group.emoji)}
          >
            <span>{group.emoji}</span>
            <span className="qd-reaction-count">{group.usernames.length}</span>
          </button>
        );
      })}
    </div>
  );
}

export default function MessageBubble({
  message,
  parent,
  isMine,
  isDoubt,
  isReplied,
  currentUsername,
  team,
  isAdmin,
  selectMode,
  selected,
  onSelectToggle,
  onReply,
  onReactionsChanged,
  onDeleteOne,
  verification = null,
  onVerify,
  isPinned = false,
  canUnpin = false,
  pinBusy = false,
  onTogglePin,
}: MessageBubbleProps) {
  const parentIsScreenshot = parent ? isScreenshot(parent) : false;
  const quoteText = parent
    ? displayBody(parent.body) ||
      (!parentIsScreenshot && parent.attachment ? parent.attachment.name : "")
    : "";
  const verified = parseVerification(message.body);
  const [showPicker, setShowPicker] = useState(false);
  const [reacting, setReacting] = useState(false);

  const handleReact = async (emoji: string) => {
    setShowPicker(false);
    if (reacting) return;
    setReacting(true);
    const wasMine = message.reactions
      .find((r) => r.emoji === emoji)
      ?.usernames.includes(currentUsername);
    try {
      if (wasMine) {
        await removeQueryDeskReaction(message.id, emoji);
      } else {
        await toggleQueryDeskReaction(message.id, emoji);
      }
      const updated = message.reactions.map((r) => ({ ...r, usernames: [...r.usernames] }));
      if (wasMine) {
        const group = updated.find((r) => r.emoji === emoji);
        if (group) {
          group.usernames = group.usernames.filter((u) => u !== currentUsername);
          if (group.usernames.length === 0) {
            const idx = updated.findIndex((r) => r.emoji === emoji);
            updated.splice(idx, 1);
          }
        }
      } else {
        const existing = updated.find((r) => r.emoji === emoji);
        if (existing) {
          existing.usernames.push(currentUsername);
        } else {
          updated.push({ emoji, usernames: [currentUsername] });
        }
      }
      onReactionsChanged(message.id, updated);
    } catch {
      // ignore
    } finally {
      setReacting(false);
    }
  };

  const handleRowClick = () => {
    if (selectMode) onSelectToggle(message.id);
  };

  const isImageMessage = isScreenshot(message);
  const completed = isImageMessage && (isReplied || !!verification);
  const bubbleStateClass = verification
    ? `qd-state-${verification.choice}`
    : isImageMessage
      ? completed
        ? "qd-state-replied"
        : "qd-state-pending"
      : "";

  const authorMember = team.find((m) => m.username === message.author);

  return (
    <div
      className={`qd-row ${isMine ? "mine" : "theirs"} ${selectMode ? "selectable" : ""} ${selected ? "selected" : ""}`}
      onClick={handleRowClick}
    >
      {!selectMode && (
        <AvatarBadge
          userId={authorMember?.id}
          name={message.author}
          fallbackLabel={initialsOf(message.author)}
          className="qd-avatar"
          fallbackBackground={avatarColor(message.author)}
        />
      )}
      {selectMode && (
        <div
          className="qd-msg-checkbox-wrap"
          onClick={(e) => {
            e.stopPropagation();
            onSelectToggle(message.id);
          }}
        >
          <input type="checkbox" className="qd-msg-checkbox" checked={selected} readOnly />
        </div>
      )}
      <div className="qd-msg-col">
        <div
          className={`qd-bubble ${bubbleStateClass} ${isPinned ? "qd-pinned" : ""}`}
          onClick={(e) => {
            if (selectMode) {
              e.stopPropagation();
              onSelectToggle(message.id);
            }
          }}
        >
          {message.replyTo && (
            <div className="qd-quote">
              <span>{parent ? parent.author : "Earlier message"}</span>
              {parent && parentIsScreenshot && <ReplyScreenshot message={parent} />}
              {parent && (quoteText || !parentIsScreenshot) && <p>{quoteText || "Message"}</p>}
            </div>
          )}
          <div className="qd-author">
            {isMine ? "You" : message.author}
            <time className="qd-author-time" dateTime={message.createdAt}>
              {formatTime(message.createdAt)}
            </time>
            {isPinned && (
              <span className="qd-bubble-pin-badge">
                <Pin size={10} aria-hidden="true" />
                <span>Pinned</span>
              </span>
            )}
          </div>
          {isImageMessage && (
            <span className={`qd-status ${completed ? "replied" : "pending"}`}>
              {completed ? "Replied" : "Pending Reply"}
            </span>
          )}
          {message.attachment && (
            <AttachmentView
              messageId={message.id}
              name={message.attachment.name}
              type={message.attachment.type}
              size={message.attachment.size}
              isAdmin={isAdmin}
              selectMode={selectMode}
              onDeleteOne={onDeleteOne}
              footer={
                isImageMessage && !selectMode ? (
                  <VerificationBar
                    message={message}
                    verification={verification}
                    onVerify={onVerify}
                  />
                ) : null
              }
            />
          )}
          {verified ? (
            <p className={`qd-verify-reply ${verified.choice}`}>
              {optionFor(verified.choice).emoji} {optionFor(verified.choice).label}
            </p>
          ) : (
            message.body && (
              <div className="qd-text">
                <ChatMentions text={message.body} members={team} />
              </div>
            )
          )}
          <ReactionDisplay
            reactions={message.reactions}
            currentUsername={currentUsername}
            onToggle={handleReact}
          />
          <div className="qd-meta" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="qd-reply-btn"
              onClick={() => onReply(message)}
              aria-label="Reply"
              title="Reply"
            >
              <Reply size={13} /> <span className="qd-btn-label">Reply</span>
            </button>
            <button
              type="button"
              className="qd-react-btn"
              onClick={() => setShowPicker((s) => !s)}
              aria-label="Add reaction"
              title="React"
            >
              <Smile size={14} /> <span className="qd-btn-label">React</span>
            </button>
            {onTogglePin && !selectMode && (!isPinned || canUnpin) && (
              <button
                type="button"
                className={`qd-react-btn qd-pin-msg-btn ${isPinned ? "is-pinned" : ""}`}
                disabled={pinBusy}
                onClick={() => onTogglePin(message)}
                aria-label={isPinned ? "Unpin message" : "Pin message"}
                title={isPinned ? "Unpin message" : "Pin message"}
              >
                {pinBusy ? (
                  <Loader2 size={13} className="qd-spin" />
                ) : isPinned ? (
                  <PinOff size={13} />
                ) : (
                  <Pin size={13} />
                )}{" "}
                <span className="qd-btn-label">{isPinned ? "Unpin" : "Pin"}</span>
              </button>
            )}
            {isAdmin && !selectMode && (
              <button
                type="button"
                className="qd-react-btn"
                onClick={() => onDeleteOne(message.id)}
                aria-label="Delete message"
                title="Delete message"
              >
                <Trash2 size={13} /> <span className="qd-btn-label">Delete</span>
              </button>
            )}
            {showPicker && (
              <ReactionPicker onPick={handleReact} onClose={() => setShowPicker(false)} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
