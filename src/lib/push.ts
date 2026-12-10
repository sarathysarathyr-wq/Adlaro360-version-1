// Browser side of system notifications: permission, service worker and push subscription.
import {
  PUSH_SERVICE_WORKER_URL,
  base64UrlToBytes,
  detectPushSupport,
  type PushNotificationPayload,
  type PushPlatform,
  type PushSupportKind,
} from "@/lib/push-rules";
import { getPushPublicKey, removePushSubscription, savePushSubscription } from "@/lib/push.functions";

export type PushPermission = NotificationPermission | "unsupported";

// Set when someone turns notifications off on this device, so start-up sync doesn't switch them back on.
const TURNED_OFF_KEY = "matchqa:push-turned-off";

function turnedOffHere(): boolean {
  try {
    return localStorage.getItem(TURNED_OFF_KEY) === "1";
  } catch {
    return false;
  }
}

function setTurnedOffHere(off: boolean) {
  try {
    if (off) localStorage.setItem(TURNED_OFF_KEY, "1");
    else localStorage.removeItem(TURNED_OFF_KEY);
  } catch {
    /* storage unavailable: nothing to remember */
  }
}

export function currentPushSupport(): { kind: PushSupportKind; platform: PushPlatform } {
  if (typeof window === "undefined") return { kind: "unsupported", platform: "other" };
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }
  const nav = navigator as Navigator & { standalone?: boolean };
  return detectPushSupport({
    hasServiceWorker: "serviceWorker" in navigator,
    hasPushManager: "PushManager" in window,
    hasNotification: "Notification" in window,
    isSecureContext: window.isSecureContext,
    inIframe,
    standalone: nav.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true,
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
  });
}

export function currentPermission(): PushPermission {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

async function existingRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  if (!("serviceWorker" in navigator)) return undefined;
  return navigator.serviceWorker.getRegistration("/");
}

export async function hasActiveSubscription(): Promise<boolean> {
  if (currentPushSupport().kind !== "supported") return false;
  const reg = await existingRegistration();
  if (!reg?.active || !reg.active.scriptURL.endsWith(PUSH_SERVICE_WORKER_URL)) return false;
  return !!(await reg.pushManager.getSubscription());
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

async function subscribeAndSave(): Promise<void> {
  const reg = await navigator.serviceWorker.register(PUSH_SERVICE_WORKER_URL, { scope: "/" });
  await navigator.serviceWorker.ready;
  const { publicKey } = await getPushPublicKey();
  const key = base64UrlToBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const json = sub.toJSON();
  if (!json.keys?.["p256dh"] || !json.keys["auth"]) throw new Error("This browser didn't provide notification keys.");
  await savePushSubscription({
    data: {
      endpoint: sub.endpoint,
      p256dh: json.keys["p256dh"],
      auth: json.keys["auth"],
      userAgent: navigator.userAgent.slice(0, 300),
    },
  });
}

/** Must be called from a click: asks for permission, then subscribes this device. */
export async function enablePushNotifications(): Promise<PushPermission> {
  if (currentPushSupport().kind !== "supported") return currentPermission();
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;
  await subscribeAndSave();
  setTurnedOffHere(false);
  return permission;
}

/** On app start: if this device already allowed notifications, keep its subscription saved and current. */
export async function syncPushSubscription(): Promise<boolean> {
  if (currentPushSupport().kind !== "supported" || currentPermission() !== "granted" || turnedOffHere()) return false;
  await subscribeAndSave();
  return true;
}

/**
 * Turns notifications off for this device. `remember: false` (sign-out) lets them
 * come back automatically the next time someone signs in here.
 */
export async function disablePushNotifications({ remember = true }: { remember?: boolean } = {}): Promise<void> {
  if (currentPushSupport().kind !== "supported") return;
  if (remember) setTurnedOffHere(true);
  const reg = await existingRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  try {
    await removePushSubscription({ data: { endpoint: sub.endpoint } });
  } finally {
    await sub.unsubscribe();
  }
}

/**
 * Shows a native OS notification for an event detected while the tab is hidden/backgrounded,
 * skipping if the service worker has already displayed a notification with the same tag.
 */
export async function showLocalOsNotification(
  payload: PushNotificationPayload,
  onClick?: () => void,
): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") {
    return false;
  }
  try {
    const reg = await existingRegistration();
    if (reg?.active) {
      const existing = await reg.getNotifications({ tag: payload.tag });
      if (existing.length > 0) return false;
      await reg.showNotification(payload.title, {
        body: payload.body,
        icon: payload.icon,
        badge: payload.badge,
        tag: payload.tag,
        ...( { timestamp: payload.timestamp, renotify: false } as NotificationOptions ),
        data: { url: payload.url, messageId: payload.messageId },
      });
      return true;
    }
    const notif = new Notification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      tag: payload.tag,
    });
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus error
      }
      notif.close();
      onClick?.();
    };
    return true;
  } catch {
    return false;
  }
}
