/**
 * Screenshot verification in the Queries chat. A verification is an ordinary
 * chat reply whose text carries the exact screenshot it belongs to, so it can
 * never attach to the wrong screenshot (even when the screenshot is itself a
 * reply inside a thread).
 */

export type VerificationChoice = "correct" | "wrong" | "skip";

export const VERIFICATION_OPTIONS: { choice: VerificationChoice; label: string; emoji: string }[] =
  [
    { choice: "correct", label: "Correct Match", emoji: "\u2705" },
    { choice: "wrong", label: "Wrong Match", emoji: "\u274C" },
    { choice: "skip", label: "Skip", emoji: "\u23ED\uFE0F" },
  ];

export const QC_BUTTON_OPTIONS: {
  choice: VerificationChoice;
  label: string;
  dot: string;
  statusIcon: string;
}[] = [
  { choice: "correct", label: "Correct Match", dot: "\u{1F7E2}", statusIcon: "\u2713" },
  { choice: "wrong", label: "Wrong Match", dot: "\u{1F534}", statusIcon: "\u2717" },
  { choice: "skip", label: "Skip", dot: "\u{1F7E3}", statusIcon: "\u23ED" },
];

export interface ParsedVerification {
  choice: VerificationChoice;
  screenshotId: string;
}

export interface VerificationResult {
  choice: VerificationChoice;
  author: string;
  userId?: string;
  createdAt: string;
  messageId: string;
}

interface MessageLike {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  attachment: { type: string } | null;
}

const MARKER =
  /(?:\n|\s+)\[screenshot:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]$/i;

export function optionFor(choice: VerificationChoice) {
  const option = VERIFICATION_OPTIONS.find((o) => o.choice === choice);
  if (!option) throw new Error("Invalid screenshot action.");
  return option;
}

export function qcOptionFor(choice: VerificationChoice) {
  const option = QC_BUTTON_OPTIONS.find((o) => o.choice === choice);
  if (!option) throw new Error("Invalid screenshot action.");
  return option;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i;

export function isScreenshot(message: {
  attachment: { type: string; name?: string } | null;
}): boolean {
  if (!message.attachment) return false;
  const mime = message.attachment.type.trim().toLowerCase();
  if (mime.startsWith("image/")) return true;
  if ((!mime || mime === "application/octet-stream") && message.attachment.name) {
    return IMAGE_EXT_RE.test(message.attachment.name.trim());
  }
  return false;
}

/** Only people other than the sender may verify a screenshot. */
export function canVerify(screenshot: MessageLike, username: string, permitted = true): boolean {
  return permitted && isScreenshot(screenshot) && screenshot.author !== username;
}

export function buildVerificationBody(choice: VerificationChoice, screenshotId: string): string {
  const option = optionFor(choice);
  return `${option.emoji} ${option.label}\n[screenshot:${screenshotId}]`;
}

export function parseVerification(body: string): ParsedVerification | null {
  const marker = MARKER.exec(body);
  if (!marker?.[1]) return null;
  const head = body.slice(0, marker.index);
  const option = VERIFICATION_OPTIONS.find((o) => head === `${o.emoji} ${o.label}`);
  if (!option) return null;
  return { choice: option.choice, screenshotId: marker[1].toLowerCase() };
}

/** Message text as people should read it (hides the screenshot reference). */
export function displayBody(body: string): string {
  return parseVerification(body) ? body.replace(MARKER, "") : body;
}

/**
 * Latest verification for each screenshot. Ignores verifications pointing at
 * something that isn't a screenshot, and any by the screenshot's own sender.
 */
export function latestVerifications(messages: MessageLike[]): Map<string, VerificationResult> {
  const byId = new Map(messages.map((m) => [m.id.toLowerCase(), m]));
  const result = new Map<string, VerificationResult>();
  const ordered = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const m of ordered) {
    const parsed = parseVerification(m.body);
    if (!parsed) continue;
    const target = byId.get(parsed.screenshotId);
    if (!target || !isScreenshot(target) || target.author === m.author) continue;
    result.set(target.id, {
      choice: parsed.choice,
      author: m.author,
      createdAt: m.createdAt,
      messageId: m.id,
    });
  }
  return result;
}
