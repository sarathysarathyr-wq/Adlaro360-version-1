import { useSyncExternalStore } from "react";
import type { PushPlatform, PushSupportKind } from "@/lib/push-rules";
import {
  currentPermission,
  currentPushSupport,
  disablePushNotifications,
  enablePushNotifications,
  hasActiveSubscription,
  syncPushSubscription,
  type PushPermission,
} from "@/lib/push";

export interface PushState {
  ready: boolean;
  kind: PushSupportKind;
  platform: PushPlatform;
  permission: PushPermission;
  subscribed: boolean;
  busy: boolean;
  error: string;
}

const initial: PushState = {
  ready: false,
  kind: "unsupported",
  platform: "other",
  permission: "unsupported",
  subscribed: false,
  busy: false,
  error: "",
};

let state = initial;
const listeners = new Set<() => void>();

function set(patch: Partial<PushState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function friendly(err: unknown): string {
  const msg = err instanceof Error ? err.message : "";
  if (/push service|registration failed|AbortError/i.test(msg)) {
    return "This browser couldn't reach its notification service. Check your connection, or try Chrome or Edge.";
  }
  return msg || "Could not change notifications. Please try again.";
}

async function refreshPushState() {
  const support = currentPushSupport();
  let subscribed = false;
  try {
    subscribed = await hasActiveSubscription();
  } catch {
    subscribed = false;
  }
  set({ ready: true, kind: support.kind, platform: support.platform, permission: currentPermission(), subscribed });
}

/** Runs once when the signed-in app opens. */
export async function startPushNotifications() {
  await refreshPushState();
  try {
    if (await syncPushSubscription()) set({ subscribed: true });
  } catch (err) {
    console.warn("[push] could not refresh this device's subscription", err);
  }
}

export async function turnOnPushNotifications() {
  set({ busy: true, error: "" });
  try {
    const permission = await enablePushNotifications();
    set({ permission });
  } catch (err) {
    set({ error: friendly(err) });
  } finally {
    await refreshPushState();
    set({ busy: false });
  }
}

export async function turnOffPushNotifications() {
  set({ busy: true, error: "" });
  try {
    await disablePushNotifications();
  } catch (err) {
    set({ error: friendly(err) });
  } finally {
    await refreshPushState();
    set({ busy: false });
  }
}

export function usePushNotifications(): PushState {
  return useSyncExternalStore(subscribe, () => state, () => initial);
}
