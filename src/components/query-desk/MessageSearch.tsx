import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, Download, FileText, Loader2, Search, X } from "lucide-react";
import {
  fetchQueryDeskFileUrl,
  formatFileSize,
  searchQueryDeskMessages,
  type QueryDeskMessage,
} from "@/lib/queryDesk";
import { formatTime } from "@/components/query-desk/MessageBubble";
import { displayBody } from "@/lib/verification";

const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_MAX_LENGTH = 100;

export function useMessageSearch(query: string) {
  const [results, setResults] = useState<QueryDeskMessage[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const term = query.trim();
    if (!term) {
      setResults([]);
      setSearching(false);
      setError("");
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchQueryDeskMessages(term)
        .then((found) => {
          if (cancelled) return;
          setResults(found);
          setError("");
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setResults([]);
          setError(err instanceof Error ? err.message : "Search could not be completed.");
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  return { results, searching, error };
}

export function MessageSearchBar({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="qd-search">
      <Search size={15} className="qd-search-icon" aria-hidden="true" />
      <input
        type="search"
        className="qd-search-input"
        value={value}
        maxLength={SEARCH_MAX_LENGTH}
        placeholder="Search messages and file names"
        aria-label="Search messages and file names"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onChange("");
        }}
      />
      {value && (
        <button type="button" className="qd-search-clear" onClick={() => onChange("")} aria-label="Clear search">
          <X size={14} />
        </button>
      )}
    </div>
  );
}

function highlightMatches(text: string, term: string): ReactNode {
  const needle = term.trim();
  if (!needle) return text;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.split(new RegExp(`(${escaped})`, "gi")).map((part, i) =>
    i % 2 === 1 ? <mark key={i} className="qd-mark">{part}</mark> : <span key={i}>{part}</span>,
  );
}

function AttachmentRow({ messageId, name, size, term }: { messageId: string; name: string; size: number; term: string }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");

  const openFile = async () => {
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    setOpening(true);
    setError("");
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

  return (
    <div className="qd-result-file">
      <FileText size={15} aria-hidden="true" />
      <span className="qd-result-file-name">{highlightMatches(name, term)}</span>
      <span className="qd-attachment-size">{formatFileSize(size)}</span>
      <button type="button" className="qd-attachment-btn" onClick={openFile} disabled={opening} aria-label={`Open ${name}`}>
        {opening ? <Loader2 size={15} className="qd-spin" /> : <Download size={15} />}
      </button>
      {error && <span className="qd-inline-error">{error}</span>}
    </div>
  );
}

interface MessageSearchResultsProps {
  query: string;
  results: QueryDeskMessage[];
  searching: boolean;
  error: string;
  loadedMessages: Map<string, QueryDeskMessage>;
  onShowInChat: (id: string) => void;
}

export function MessageSearchResults({
  query,
  results,
  searching,
  error,
  loadedMessages,
  onShowInChat,
}: MessageSearchResultsProps) {
  const term = query.trim();

  let body: ReactNode;
  if (error) {
    body = <div className="qd-inline-error qd-banner-error" role="alert">{error}</div>;
  } else if (searching && results.length === 0) {
    body = <div className="qd-empty"><Loader2 size={16} className="qd-spin" /> Searching…</div>;
  } else if (results.length === 0) {
    body = <div className="qd-empty">No messages or files match &ldquo;{term}&rdquo;.</div>;
  } else {
    body = results.map((m) => (
      <article key={m.id} className="qd-result">
        <div className="qd-result-head">
          <span className="qd-result-author">{m.author}</span>
          <time dateTime={m.createdAt}>{formatTime(m.createdAt)}</time>
        </div>
        {m.body && <p className="qd-result-body">{highlightMatches(displayBody(m.body), term)}</p>}
        {m.attachment && (
          <AttachmentRow messageId={m.id} name={m.attachment.name} size={m.attachment.size} term={term} />
        )}
        <div className="qd-result-actions">
          {loadedMessages.has(m.id) ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onShowInChat(m.id)}>
              <ArrowUpRight size={14} /> Show in chat
            </button>
          ) : (
            <span className="qd-result-note">Older than the recent chat history</span>
          )}
        </div>
      </article>
    ));
  }

  return (
    <div className="qd-messages qd-results" aria-live="polite">
      {!error && results.length > 0 && (
        <div className="qd-results-count">
          {results.length} {results.length === 1 ? "result" : "results"} for &ldquo;{term}&rdquo;
        </div>
      )}
      {body}
    </div>
  );
}
