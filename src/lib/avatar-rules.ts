export const MAX_AVATAR_BYTES = 1024 * 1024; // 1 MB

export const ALLOWED_AVATAR_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export type AllowedAvatarMime = (typeof ALLOWED_AVATAR_MIME_TYPES)[number];

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i;

/**
 * Inspect the binary file header (magic bytes) so spoofed MIME types or active
 * content (SVG, HTML, scripts) are always rejected.
 */
export function detectSafeImageMime(bytes: Uint8Array): AllowedAvatarMime | null {
  if (bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export function isAllowedAvatarMime(mime: string): mime is AllowedAvatarMime {
  return (ALLOWED_AVATAR_MIME_TYPES as readonly string[]).includes(mime.toLowerCase());
}

export function decodeBase64Bytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, "");
  if (!cleaned || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
    throw new Error("Invalid image data.");
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(cleaned, "base64"));
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeBase64Bytes(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * Validate and normalize an uploaded image into a safe canonical raster data URL.
 */
export function validateAndNormalizeAvatarDataUrl(rawDataUrl: string): string {
  const trimmed = rawDataUrl.trim();
  const match = DATA_URL_RE.exec(trimmed);
  if (!match) {
    throw new Error("Choose a PNG, JPG, WebP, or GIF image.");
  }

  const declaredMime = match[1]!.toLowerCase();
  const base64 = match[2]!;
  // Quick upper bound check before decoding
  if (base64.length > Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 16) {
    throw new Error("Profile picture must be 1 MB or smaller.");
  }

  const bytes = decodeBase64Bytes(base64);
  if (bytes.length === 0 || bytes.length > MAX_AVATAR_BYTES) {
    throw new Error("Profile picture must be 1 MB or smaller.");
  }

  const detectedMime = detectSafeImageMime(bytes);
  if (!detectedMime || !isAllowedAvatarMime(declaredMime)) {
    throw new Error("Invalid image file. Upload a valid PNG, JPG, WebP, or GIF.");
  }

  // Always serialize using the verified magic-byte MIME type.
  return `data:${detectedMime};base64,${encodeBase64Bytes(bytes)}`;
}

export function isSafeStoredAvatarDataUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    validateAndNormalizeAvatarDataUrl(value);
    return true;
  } catch {
    return false;
  }
}

export function avatarInitialOf(name: string): string {
  const clean = name.trim();
  return clean ? clean.slice(0, 1).toUpperCase() : "?";
}
