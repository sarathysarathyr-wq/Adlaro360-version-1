import { isScreenshot, optionFor, type VerificationChoice } from "@/lib/verification";
import type { PushNotificationPayload } from "@/lib/push-rules";
import type { Role } from "@/lib/types";

export interface MentionMember {
  id: string;
  username: string;
  name?: string;
  role?: Role;
}
export interface MentionToken {
  start: number;
  end: number;
  member: MentionMember;
}

/** Match actual team names, longest first; never confuse @ann with @anna or an email. */
export function mentionTokens(text: string, members: MentionMember[]): MentionToken[] {
  const sorted = [...members].sort((a, b) => b.username.length - a.username.length);
  const result: MentionToken[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "@" || (i > 0 && !/[\s([{]/.test(text[i - 1] ?? ""))) continue;
    const member = sorted.find((m) => {
      const end = i + m.username.length + 1;
      return (
        text.slice(i + 1, end).toLowerCase() === m.username.toLowerCase() &&
        (end === text.length || /[\s.,!?;:)\]}]/.test(text[end] ?? ""))
      );
    });
    if (member) {
      const end = i + member.username.length + 1;
      result.push({ start: i, end, member });
      i = end - 1;
    }
  }
  return result;
}

export function mentionedUserIds(text: string, members: MentionMember[]): string[] {
  return [...new Set(mentionTokens(text, members).map((t) => t.member.id))];
}

export function activeMention(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const prefix = text.slice(0, caret);
  const start = prefix.lastIndexOf("@");
  if (start < 0 || (start > 0 && !/[\s([{]/.test(prefix[start - 1] ?? ""))) return null;
  const query = prefix.slice(start + 1);
  if (/[\n@]/.test(query) || query.length > 40) return null;
  return { start, query };
}

export function buildStatusNotification(event: {
  id: string;
  screenshotId: string;
  choice: VerificationChoice;
  author: string;
  screenshotName: string;
  createdAt: string;
}): PushNotificationPayload {
  const option = optionFor(event.choice);
  return {
    title: `${event.author} — ${option.label}`,
    body: `${option.emoji} ${option.label} · ${event.screenshotName}`.slice(0, 180),
    icon: "/notification-icon.png",
    badge: "/notification-badge.png",
    tag: `qd-status-${event.id}`,
    url: `/queries?message=${event.screenshotId}`,
    timestamp: Date.parse(event.createdAt),
    messageId: event.screenshotId,
  };
}

export function clampScreenshotZoom(value: number): number {
  return Math.min(4, Math.max(1, value));
}

export function computeRepliedDoubtIds(
  messages: ReadonlyArray<{ id: string; author: string; replyTo: string | null }>,
  verifications?: ReadonlyMap<string, unknown>,
): Set<string> {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const ids = new Set<string>();

  const resolveRoot = (startId: string) => {
    let current = byId.get(startId);
    const seen = new Set<string>();
    while (current?.replyTo && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.replyTo);
    }
    return current;
  };

  for (const m of messages) {
    if (!m.replyTo) continue;
    const directParent = byId.get(m.replyTo);
    if (
      directParent &&
      directParent.author.trim().toLowerCase() !== m.author.trim().toLowerCase()
    ) {
      ids.add(directParent.id);
    }
    const parent = resolveRoot(m.replyTo);
    if (parent && parent.author.trim().toLowerCase() !== m.author.trim().toLowerCase()) {
      ids.add(parent.id);
    }
  }

  if (verifications) {
    for (const screenshotId of verifications.keys()) {
      ids.add(screenshotId);
      const root = resolveRoot(screenshotId);
      if (root) ids.add(root.id);
    }
  }

  return ids;
}

export function isPendingScreenshotMessage(
  message: { id: string; attachment: { type: string; name?: string } | null },
  repliedIds: ReadonlySet<string>,
  verifications?: ReadonlyMap<string, unknown>,
): boolean {
  if (!isScreenshot(message)) return false;
  if (repliedIds.has(message.id)) return false;
  if (verifications?.has(message.id)) return false;
  return true;
}
