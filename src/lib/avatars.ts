import { useSyncExternalStore } from "react";
import {
  getUserAvatars,
  removeMyAvatar,
  uploadMyAvatar,
} from "@/lib/avatar.functions";
import {
  ALLOWED_AVATAR_MIME_TYPES,
  MAX_AVATAR_BYTES,
  isAllowedAvatarMime,
  isSafeStoredAvatarDataUrl,
} from "@/lib/avatar-rules";

const AVATAR_SIZE_PX = 256;
const CHANNEL_NAME = "matchqa:avatars";

let avatarSnapshot: Record<string, string> = {};
let loadPromise: Promise<Record<string, string>> | null = null;
const listeners = new Set<() => void>();
let broadcastChannel: BroadcastChannel | null = null;

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function sanitizeAvatarMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const next: Record<string, string> = {};
  for (const [userId, url] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof userId === "string" && userId.trim() && isSafeStoredAvatarDataUrl(url)) {
      next[userId] = url;
    }
  }
  return next;
}

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return null;
  }
  if (!broadcastChannel) {
    broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
    broadcastChannel.onmessage = (event: MessageEvent) => {
      const payload = event.data as { type?: string; avatars?: Record<string, string> } | null;
      if (payload?.type === "avatars:sync" && payload.avatars) {
        avatarSnapshot = sanitizeAvatarMap(payload.avatars);
        notifyListeners();
      }
    };
  }
  return broadcastChannel;
}

export function setAvatarSnapshot(next: Record<string, string>, broadcast = false): void {
  avatarSnapshot = sanitizeAvatarMap(next);
  notifyListeners();
  if (broadcast) {
    ensureBroadcastChannel()?.postMessage({ type: "avatars:sync", avatars: avatarSnapshot });
  }
}

export function __resetClientAvatarsForTests(): void {
  avatarSnapshot = {};
  loadPromise = null;
  notifyListeners();
}

export function getAvatarSnapshot(): Record<string, string> {
  return avatarSnapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  ensureBroadcastChannel();
  return () => {
    listeners.delete(listener);
  };
}

export function useUserAvatars(): Record<string, string> {
  return useSyncExternalStore(subscribe, getAvatarSnapshot, getAvatarSnapshot);
}

export function useUserAvatar(userId: string | undefined | null): string | null {
  const map = useUserAvatars();
  if (!userId) return null;
  return map[userId] ?? null;
}

export async function loadUserAvatars(force = false): Promise<Record<string, string>> {
  if (!force && loadPromise) return loadPromise;
  loadPromise = getUserAvatars()
    .then((map) => {
      setAvatarSnapshot(map);
      return avatarSnapshot;
    })
    .catch(() => avatarSnapshot)
    .finally(() => {
      loadPromise = null;
    });
  return loadPromise;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read the selected image."));
      }
    };
    reader.onerror = () => reject(new Error("Could not read the selected image."));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
      reject(new Error("Canvas image decode skipped in JSDOM."));
      return;
    }
    const img = new Image();
    const timer = setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      reject(new Error("Image decode timed out."));
    }, 1500);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error("Could not process this image file."));
    };
    img.src = src;
  });
}

/**
 * Resize and center-crop standard raster images to 256x256 when browser canvas
 * rendering is available; animated GIFs (and canvas-free test environments)
 * preserve the validated original image data URL.
 */
export async function prepareAvatarDataUrl(file: File): Promise<string> {
  if (!isAllowedAvatarMime(file.type)) {
    throw new Error("Choose a PNG, JPG, WebP, or GIF image.");
  }
  if (file.size === 0) {
    throw new Error("The selected image file is empty.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Choose an image smaller than 5 MB.");
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  if (file.type === "image/gif") {
    if (file.size > MAX_AVATAR_BYTES) {
      throw new Error("GIF profile pictures must be 1 MB or smaller.");
    }
    return rawDataUrl;
  }

  if (typeof document === "undefined") {
    return rawDataUrl;
  }

  try {
    const img = await loadHtmlImage(rawDataUrl);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      return rawDataUrl;
    }

    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE_PX;
    canvas.height = AVATAR_SIZE_PX;
    const ctx = canvas.getContext("2d");
    if (!ctx) return rawDataUrl;

    const side = Math.min(width, height);
    const sx = Math.floor((width - side) / 2);
    const sy = Math.floor((height - side) / 2);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE_PX, AVATAR_SIZE_PX);

    const outMime = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
    const resized =
      outMime === "image/jpeg"
        ? canvas.toDataURL("image/jpeg", 0.9)
        : canvas.toDataURL("image/png");

    if (resized && resized.startsWith("data:image/")) {
      return resized;
    }
  } catch {
    // Fall back to raw data URL if canvas rendering isn't supported in the environment.
  }

  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error("Profile picture must be 1 MB or smaller.");
  }
  return rawDataUrl;
}

export async function saveMyProfileAvatar(file: File): Promise<Record<string, string>> {
  const dataUrl = await prepareAvatarDataUrl(file);
  const updated = await uploadMyAvatar({ data: { dataUrl } });
  setAvatarSnapshot(updated, true);
  return avatarSnapshot;
}

export async function saveMyProfileAvatarDataUrl(dataUrl: string): Promise<Record<string, string>> {
  const updated = await uploadMyAvatar({ data: { dataUrl } });
  setAvatarSnapshot(updated, true);
  return avatarSnapshot;
}

export async function clearMyProfileAvatar(): Promise<Record<string, string>> {
  const updated = await removeMyAvatar();
  setAvatarSnapshot(updated, true);
  return avatarSnapshot;
}

export const AVATAR_ACCEPT_STRING = ALLOWED_AVATAR_MIME_TYPES.join(",");
