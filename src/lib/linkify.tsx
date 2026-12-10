import type { ReactNode } from "react";

const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+)/gi;

/** Splits text into plain strings and clickable links for any http(s)/www URL. */
export function linkify(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    let url = match[0];
    const trail = url.match(/[.,!?;:)\]]+$/)?.[0] ?? "";
    if (trail) url = url.slice(0, -trail.length);
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const href = url.startsWith("http") ? url : `https://${url}`;
    out.push(
      <a key={start} href={href} target="_blank" rel="noopener noreferrer" className="qd-link" onClick={(e) => e.stopPropagation()}>
        {url}
      </a>,
    );
    last = start + url.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
