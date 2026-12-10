import { useEffect, useState, type KeyboardEvent } from "react";
import {
  ArrowUpRight,
  Check,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  X,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import ScreenshotPreview from "@/components/query-desk/ScreenshotPreview";
import ChatMentions from "@/components/query-desk/ChatMentions";
import { fetchQueryDeskFileUrl, formatFileSize, type QueryDeskMessage } from "@/lib/queryDesk";
import type { MentionMember } from "@/lib/query-features-rules";
import {
  canUserUnpinItem,
  MAX_PINNED_HEADER_LENGTH,
  MAX_PINNED_MESSAGES,
  MAX_PINNED_NOTE_LENGTH,
  pinnedItemText,
  pinnedItemTitle,
  type PinnedQueryItem,
} from "@/lib/query-pins-rules";
import { displayBody, isScreenshot } from "@/lib/verification";

interface PinnedMessagesBarProps {
  items: PinnedQueryItem[];
  currentUserId?: string | undefined;
  isAdmin: boolean;
  team: MentionMember[];
  busyIds?: ReadonlySet<string> | undefined;
  pendingPinMessage?: QueryDeskMessage | null | undefined;
  onCancelPendingPin?: (() => void) | undefined;
  onConfirmPinMessage?: ((messageId: string, header: string) => Promise<void>) | undefined;
  canJumpToMessage?: ((messageId: string) => boolean) | undefined;
  onJumpToMessage: (messageId: string) => void;
  onUnpin: (messageId: string) => Promise<void>;
  onAddNote: (body: string, header: string) => Promise<void>;
  onUpdateHeader?: ((messageId: string, header: string) => Promise<void>) | undefined;
}

function formatPinnedTimestamp(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function PinnedMessagesBar({
  items,
  currentUserId,
  isAdmin,
  team,
  busyIds,
  pendingPinMessage,
  onCancelPendingPin,
  onConfirmPinMessage,
  canJumpToMessage,
  onJumpToMessage,
  onUnpin,
  onAddNote,
  onUpdateHeader,
}: PinnedMessagesBarProps) {
  const [selectedItem, setSelectedItem] = useState<PinnedQueryItem | null>(null);
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);

  const [editingHeader, setEditingHeader] = useState(false);
  const [editHeaderValue, setEditHeaderValue] = useState("");
  const [savingHeader, setSavingHeader] = useState(false);
  const [headerError, setHeaderError] = useState("");

  const [addOpen, setAddOpen] = useState(false);
  const [noteHeader, setNoteHeader] = useState("");
  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState("");

  const [pinMsgHeader, setPinMsgHeader] = useState("");
  const [pinMsgSaving, setPinMsgSaving] = useState(false);
  const [pinMsgError, setPinMsgError] = useState("");

  useEffect(() => {
    if (pendingPinMessage) {
      setPinMsgHeader("");
      setPinMsgError("");
      setPinMsgSaving(false);
    }
  }, [pendingPinMessage]);

  useEffect(() => {
    if (!selectedItem) return;
    const latest = items.find((i) => i.messageId === selectedItem.messageId);
    if (!latest) {
      setSelectedItem(null);
      setPreviewOpen(false);
      setEditingHeader(false);
    } else if (latest !== selectedItem) {
      setSelectedItem(latest);
    }
  }, [items, selectedItem]);

  useEffect(() => {
    setAttachmentUrl(null);
    setAttachmentError("");
    setPreviewOpen(false);
    setEditingHeader(false);
    setHeaderError("");
    if (!selectedItem?.attachment) return;
    if (!isScreenshot({ attachment: selectedItem.attachment })) return;
    let cancelled = false;
    fetchQueryDeskFileUrl(selectedItem.messageId)
      .then((url) => {
        if (!cancelled) setAttachmentUrl(url);
      })
      .catch(() => {
        if (!cancelled) setAttachmentError("Attachment could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [selectedItem]);

  const handleCardKeyDown = (e: KeyboardEvent<HTMLDivElement>, item: PinnedQueryItem) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSelectedItem(item);
    }
  };

  const handleSaveNote = async () => {
    if (savingNote) return;
    if (!noteText.trim()) {
      setNoteError("Write a note before pinning.");
      return;
    }
    setSavingNote(true);
    setNoteError("");
    try {
      await onAddNote(noteText, noteHeader);
      setNoteHeader("");
      setNoteText("");
      setAddOpen(false);
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : "Could not pin this note.");
    } finally {
      setSavingNote(false);
    }
  };

  const handleConfirmPin = async () => {
    if (!pendingPinMessage || !onConfirmPinMessage || pinMsgSaving) return;
    setPinMsgSaving(true);
    setPinMsgError("");
    try {
      await onConfirmPinMessage(pendingPinMessage.id, pinMsgHeader);
      setPinMsgHeader("");
    } catch (err) {
      setPinMsgError(err instanceof Error ? err.message : "Could not pin this message.");
    } finally {
      setPinMsgSaving(false);
    }
  };

  const handleSaveEditedHeader = async () => {
    if (!selectedItem || !onUpdateHeader || savingHeader) return;
    setSavingHeader(true);
    setHeaderError("");
    try {
      await onUpdateHeader(selectedItem.messageId, editHeaderValue);
      setEditingHeader(false);
    } catch (err) {
      setHeaderError(err instanceof Error ? err.message : "Could not update header.");
    } finally {
      setSavingHeader(false);
    }
  };

  const openNonImageAttachment = async (item: PinnedQueryItem) => {
    const tab = window.open("", "_blank", "noopener,noreferrer");
    try {
      const url = await fetchQueryDeskFileUrl(item.messageId);
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch {
      tab?.close();
      setAttachmentError("File could not be opened.");
    }
  };

  const selectedText = selectedItem ? pinnedItemText(selectedItem) : "";
  const selectedTitle = selectedItem ? pinnedItemTitle(selectedItem) : "";
  const selectedIsImage = selectedItem?.attachment
    ? isScreenshot({ attachment: selectedItem.attachment })
    : false;
  const selectedCanUnpin = selectedItem
    ? canUserUnpinItem(selectedItem, currentUserId, isAdmin)
    : false;
  const inRecentHistory = selectedItem
    ? canJumpToMessage
      ? canJumpToMessage(selectedItem.messageId)
      : true
    : false;
  const limitReached = items.length >= MAX_PINNED_MESSAGES;
  const pendingPreviewBody = pendingPinMessage ? displayBody(pendingPinMessage.body) : "";

  return (
    <section className="qd-pinned-section" aria-label="Pinned messages">
      <div className="qd-pinned-header">
        <div className="qd-pinned-heading">
          <Pin size={14} className="qd-pinned-icon" aria-hidden="true" />
          <span className="qd-pinned-label">Pinned Messages</span>
          <span className="qd-pinned-count" data-testid="pinned-count">
            {items.length}/{MAX_PINNED_MESSAGES}
          </span>
          {items.length === 0 && (
            <span className="qd-pinned-hint">
              Pin up to {MAX_PINNED_MESSAGES} important messages or notes
            </span>
          )}
        </div>
        <div className="qd-pinned-actions">
          {!limitReached ? (
            <button
              type="button"
              className="qd-pinned-add-btn"
              onClick={() => {
                setNoteHeader("");
                setNoteError("");
                setAddOpen(true);
              }}
            >
              <Plus size={13} aria-hidden="true" />
              <span>Pin note</span>
            </button>
          ) : (
            <span className="qd-pinned-limit-badge">Max {MAX_PINNED_MESSAGES} pinned</span>
          )}
        </div>
      </div>

      {items.length > 0 && (
        <div className="qd-pinned-grid" role="list">
          {items.map((item, idx) => {
            const text = pinnedItemText(item);
            const title = pinnedItemTitle(item);
            const canUnpin = canUserUnpinItem(item, currentUserId, isAdmin);
            const busy = busyIds?.has(item.messageId) ?? false;
            const hasImage = item.attachment
              ? isScreenshot({ attachment: item.attachment })
              : false;
            return (
              <div
                key={item.id || item.messageId}
                role="listitem"
                className="qd-pinned-card"
                data-pinned-message-id={item.messageId}
              >
                <div
                  className="qd-pinned-card-hit"
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedItem(item)}
                  onKeyDown={(e) => handleCardKeyDown(e, item)}
                  aria-label={`Open pinned ${item.kind} #${idx + 1} ${title} from ${item.author}`}
                >
                  <div className="qd-pinned-card-top">
                    <span className="qd-pinned-card-id">
                      <Pin size={11} aria-hidden="true" />
                      <span>#{idx + 1}</span>
                      <span className="qd-pinned-card-title">{title}</span>
                    </span>
                    <span className="qd-pinned-card-tag">
                      {item.kind === "note" ? "Note" : "Pinned"}
                    </span>
                  </div>
                  <div className="qd-pinned-card-meta">
                    <span>{item.author}</span>
                  </div>
                  <div className="qd-pinned-card-body">
                    {item.attachment && (
                      <div className="qd-pinned-card-file">
                        {hasImage ? (
                          <ImageIcon size={12} aria-hidden="true" />
                        ) : (
                          <FileText size={12} aria-hidden="true" />
                        )}
                        <span>{item.attachment.name}</span>
                      </div>
                    )}
                    {text && <p className="qd-pinned-card-text">{text}</p>}
                  </div>
                </div>
                {canUnpin && (
                  <button
                    type="button"
                    className="qd-pinned-unpin-btn"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      void onUnpin(item.messageId);
                    }}
                    aria-label={`Unpin ${title} from ${item.author}`}
                    title="Unpin"
                  >
                    {busy ? <Loader2 size={12} className="qd-spin" /> : <X size={12} />}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={!!selectedItem} onOpenChange={(open) => !open && setSelectedItem(null)}>
        <DialogContent className="qd-feature-dialog qd-pinned-dialog">
          {selectedItem && (
            <>
              <div className="qd-pinned-modal-head-row">
                <DialogTitle className="qd-pinned-modal-title">
                  <Pin size={16} aria-hidden="true" />
                  <span>{selectedTitle}</span>
                </DialogTitle>
                {selectedCanUnpin && onUpdateHeader && !editingHeader && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm qd-pinned-edit-hdr-btn"
                    onClick={() => {
                      setEditHeaderValue(selectedItem.header);
                      setHeaderError("");
                      setEditingHeader(true);
                    }}
                    aria-label="Edit header"
                  >
                    <Pencil size={12} />
                    <span>Edit header</span>
                  </button>
                )}
              </div>
              <DialogDescription>
                {selectedItem.kind === "note" ? "Pinned note" : "Pinned message"} by{" "}
                {selectedItem.author} · Pinned by {selectedItem.pinnedBy}
                {selectedItem.messageCreatedAt
                  ? ` · Sent ${formatPinnedTimestamp(selectedItem.messageCreatedAt)}`
                  : ""}
              </DialogDescription>

              {editingHeader && (
                <div className="qd-pinned-edit-header-box">
                  <input
                    type="text"
                    className="qd-pinned-header-input"
                    maxLength={MAX_PINNED_HEADER_LENGTH}
                    value={editHeaderValue}
                    onChange={(e) => setEditHeaderValue(e.target.value)}
                    placeholder="Enter a header for this pinned message..."
                    aria-label="Edit pinned message header"
                  />
                  <div className="qd-pinned-edit-header-btns">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={savingHeader}
                      onClick={() => void handleSaveEditedHeader()}
                    >
                      {savingHeader ? (
                        <Loader2 size={13} className="qd-spin" />
                      ) : (
                        <Check size={13} />
                      )}
                      Save header
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={savingHeader}
                      onClick={() => setEditingHeader(false)}
                    >
                      Cancel
                    </button>
                  </div>
                  {headerError && (
                    <div className="qd-inline-error" role="alert">
                      {headerError}
                    </div>
                  )}
                </div>
              )}

              {selectedItem.attachment && (
                <div className="qd-pinned-modal-attachment">
                  {selectedIsImage ? (
                    attachmentUrl ? (
                      <button
                        type="button"
                        className="qd-pinned-modal-img-btn"
                        onClick={() => setPreviewOpen(true)}
                        aria-label={`Preview ${selectedItem.attachment.name}`}
                      >
                        <img src={attachmentUrl} alt={selectedItem.attachment.name} />
                      </button>
                    ) : (
                      <div className="qd-pinned-modal-file-row">
                        <ImageIcon size={15} aria-hidden="true" />
                        <span>{attachmentError || selectedItem.attachment.name}</span>
                      </div>
                    )
                  ) : (
                    <div className="qd-pinned-modal-file-row">
                      <FileText size={15} aria-hidden="true" />
                      <span>
                        {selectedItem.attachment.name} (
                        {formatFileSize(selectedItem.attachment.size)})
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void openNonImageAttachment(selectedItem)}
                      >
                        <Download size={13} /> Open
                      </button>
                    </div>
                  )}
                </div>
              )}

              {selectedText && (
                <div className="qd-pinned-modal-body" data-testid="pinned-detail-body">
                  <ChatMentions text={selectedText} members={team} />
                </div>
              )}

              <div className="qd-pinned-modal-actions">
                {inRecentHistory && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const targetId = selectedItem.messageId;
                      setSelectedItem(null);
                      onJumpToMessage(targetId);
                    }}
                  >
                    <ArrowUpRight size={14} /> Open in chat
                  </button>
                )}
                {selectedCanUnpin && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busyIds?.has(selectedItem.messageId)}
                    onClick={() => void onUnpin(selectedItem.messageId)}
                  >
                    <PinOff size={14} /> Unpin
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setSelectedItem(null)}
                >
                  Close
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {previewOpen && attachmentUrl && selectedItem?.attachment && (
        <ScreenshotPreview
          url={attachmentUrl}
          name={selectedItem.attachment.name}
          onClose={() => setPreviewOpen(false)}
        />
      )}

      <Dialog
        open={!!pendingPinMessage}
        onOpenChange={(open) => {
          if (!open) onCancelPendingPin?.();
        }}
      >
        <DialogContent className="qd-feature-dialog qd-pinned-dialog">
          {pendingPinMessage && (
            <>
              <DialogTitle className="qd-pinned-modal-title">
                <Pin size={16} aria-hidden="true" />
                <span>Pin Message</span>
              </DialogTitle>
              <DialogDescription>
                Add a short header to clearly identify this pinned message from{" "}
                {pendingPinMessage.author}.
              </DialogDescription>
              <label className="qd-pinned-field">
                <span className="qd-pinned-field-label">Header</span>
                <input
                  type="text"
                  className="qd-pinned-header-input"
                  maxLength={MAX_PINNED_HEADER_LENGTH}
                  value={pinMsgHeader}
                  onChange={(e) => setPinMsgHeader(e.target.value)}
                  placeholder="e.g. SKU Rule, QC Update, Today Reminder..."
                  aria-label="Pinned message header"
                />
              </label>
              {(pendingPreviewBody || pendingPinMessage.attachment) && (
                <div className="qd-pinned-modal-body qd-pinned-preview-snippet">
                  {pendingPinMessage.attachment
                    ? `[${pendingPinMessage.attachment.name}]${pendingPreviewBody ? `\n${pendingPreviewBody}` : ""}`
                    : pendingPreviewBody}
                </div>
              )}
              {pinMsgError && (
                <div className="qd-inline-error" role="alert">
                  {pinMsgError}
                </div>
              )}
              <div className="qd-pinned-modal-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={pinMsgSaving}
                  onClick={() => onCancelPendingPin?.()}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={pinMsgSaving}
                  onClick={() => void handleConfirmPin()}
                >
                  {pinMsgSaving ? <Loader2 size={14} className="qd-spin" /> : <Pin size={14} />}
                  Confirm pin
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="qd-feature-dialog qd-pinned-dialog">
          <DialogTitle className="qd-pinned-modal-title">
            <Pin size={16} aria-hidden="true" />
            <span>Pin a Note</span>
          </DialogTitle>
          <DialogDescription>
            Save an important note with a header at the top of Query Chat (up to{" "}
            {MAX_PINNED_MESSAGES} pinned items).
          </DialogDescription>
          <label className="qd-pinned-field">
            <span className="qd-pinned-field-label">Header</span>
            <input
              type="text"
              className="qd-pinned-header-input"
              maxLength={MAX_PINNED_HEADER_LENGTH}
              value={noteHeader}
              onChange={(e) => setNoteHeader(e.target.value)}
              placeholder="e.g. Daily Instruction, SKU Check..."
              aria-label="Pinned note header"
            />
          </label>
          <label className="qd-pinned-field">
            <span className="qd-pinned-field-label">Message / Note</span>
            <textarea
              className="qd-pinned-note-input"
              rows={4}
              maxLength={MAX_PINNED_NOTE_LENGTH}
              value={noteText}
              onChange={(e) => {
                setNoteText(e.target.value);
                if (noteError) setNoteError("");
              }}
              placeholder="Write an important note or reminder for the team..."
              aria-label="Pinned note text"
            />
          </label>
          {noteError && (
            <div className="qd-inline-error" role="alert">
              {noteError}
            </div>
          )}
          <div className="qd-pinned-modal-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={savingNote}
              onClick={() => setAddOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={savingNote}
              onClick={() => void handleSaveNote()}
            >
              {savingNote ? <Loader2 size={14} className="qd-spin" /> : <Pin size={14} />}
              Pin note
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
