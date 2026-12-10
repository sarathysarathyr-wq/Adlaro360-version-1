import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Paperclip, Send, X, FileText, Loader2 } from "lucide-react";
import {
  QUERY_DESK_FILE_ACCEPT,
  formatFileSize,
  sendQueryDeskMessage,
  validateQueryDeskFile,
  type QueryDeskMessage,
} from "@/lib/queryDesk";
import { activeMention, type MentionMember } from "@/lib/query-features-rules";
import { displayBody, isScreenshot } from "@/lib/verification";
import ReplyScreenshot from "@/components/query-desk/ReplyScreenshot";

const BODY_MAX_LENGTH = 4000;

interface MessageComposerProps {
  replyTo: QueryDeskMessage | null;
  team?: MentionMember[];
  onCancelReply: () => void;
  onSent: (message: QueryDeskMessage) => void;
}

export default function MessageComposer({ replyTo, team = [], onCancelReply, onSent }: MessageComposerProps) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const mention = useMemo(() => activeMention(text, caret), [text, caret]);
  const mentionSuggestions = useMemo(() => {
    if (!mention || dismissedAt === mention.start || team.length === 0) return [];
    const q = mention.query.trim().toLowerCase();
    return team
      .filter((m) => !q || m.username.toLowerCase().includes(q))
      .slice(0, 8);
  }, [mention, dismissedAt, team]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mention?.start, mention?.query]);

  useEffect(() => {
    if (replyTo) {
      textareaRef.current?.focus();
    }
  }, [replyTo]);

  const insertMention = (member: MentionMember) => {
    if (!mention) return;
    const before = text.slice(0, mention.start);
    const after = text.slice(caret);
    const inserted = `@${member.username} `;
    const nextText = `${before}${inserted}${after}`;
    const nextCaret = before.length + inserted.length;
    setText(nextText);
    setCaret(nextCaret);
    setDismissedAt(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const attachFile = (picked: File | undefined) => {
    if (!picked) return;
    const problem = validateQueryDeskFile(picked);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setFile(picked);
  };

  const clearFile = () => {
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const submit = async () => {
    if (sending) return;
    const body = text.trim();
    if (!body && !file) {
      setError("Write a message or attach a file.");
      return;
    }
    setSending(true);
    setError("");
    try {
      const message = await sendQueryDeskMessage({ body, replyTo: replyTo?.id ?? null, file });
      onSent(message);
      setText("");
      setCaret(0);
      setDismissedAt(null);
      clearFile();
      onCancelReply();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Your message could not be sent. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionSuggestions.length > 0 && mention) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIndex((idx) => (idx + 1) % mentionSuggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIndex((idx) => (idx - 1 + mentionSuggestions.length) % mentionSuggestions.length);
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.nativeEvent.isComposing) {
        const picked = mentionSuggestions[mentionIndex] ?? mentionSuggestions[0];
        if (picked) {
          e.preventDefault();
          insertMention(picked);
          return;
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedAt(mention.start);
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.files[0];
    if (pasted) {
      e.preventDefault();
      attachFile(pasted);
    }
  };

  const replyIsImage = replyTo ? isScreenshot(replyTo) : false;
  const replyPreviewText = replyTo
    ? displayBody(replyTo.body) || (replyIsImage ? "" : replyTo.attachment?.name || "Message")
    : "";

  return (
    <div className="qd-composer">
      {replyTo && (
        <div className="qd-banner">
          {replyIsImage && <ReplyScreenshot message={replyTo} />}
          <div className="qd-banner-text">
            <strong>Replying to {replyTo.author}</strong>
            {replyPreviewText && <span>{replyPreviewText}</span>}
          </div>
          <button type="button" className="qd-icon-btn small" onClick={onCancelReply} aria-label="Cancel reply">
            <X size={14} />
          </button>
        </div>
      )}
      {file && (
        <div className="qd-file-chip">
          <FileText size={15} />
          <span className="qd-file-chip-name">{file.name}</span>
          <span className="qd-file-chip-size">{formatFileSize(file.size)}</span>
          <button type="button" className="qd-icon-btn small" onClick={clearFile} aria-label="Remove file">
            <X size={14} />
          </button>
        </div>
      )}
      {error && <div className="qd-inline-error" role="alert">{error}</div>}
      {mentionSuggestions.length > 0 && (
        <div className="qd-mention-menu" role="listbox" aria-label="Mention a team member">
          {mentionSuggestions.map((member, idx) => (
            <button
              key={member.id}
              type="button"
              role="option"
              aria-selected={idx === mentionIndex}
              className={`qd-mention-option ${idx === mentionIndex ? "active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(member);
              }}
            >
              <span className="qd-mention-at">@</span>
              <span className="qd-mention-name">{member.username}</span>
              {member.role && (
                <span className="qd-mention-role">
                  {member.role === "admin" ? "Admin" : member.role === "qc" ? "QC" : "Member"}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      <div className="qd-composer-row">
        <label className="qd-icon-btn" title="Attach a screenshot or file">
          <Paperclip size={18} />
          <input
            ref={fileInputRef}
            type="file"
            accept={QUERY_DESK_FILE_ACCEPT}
            className="qd-hidden-input"
            onChange={(e) => attachFile(e.target.files?.[0])}
          />
          <span className="qd-sr-only">Attach file</span>
        </label>
        <textarea
          ref={textareaRef}
          className="qd-input"
          rows={1}
          value={text}
          maxLength={BODY_MAX_LENGTH}
          placeholder="Type a doubt or @mention a teammate… (Enter to send, Shift+Enter for new line)"
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setDismissedAt(null);
          }}
          onClick={(e) => setCaret(e.currentTarget.selectionStart ?? text.length)}
          onKeyUp={(e) => setCaret(e.currentTarget.selectionStart ?? text.length)}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? text.length)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          aria-label="Message"
        />
        <button type="button" className="qd-send-btn" onClick={() => void submit()} disabled={sending} aria-label="Send message">
          {sending ? <Loader2 size={18} className="qd-spin" /> : <Send size={18} />}
        </button>
      </div>
    </div>
  );
}
