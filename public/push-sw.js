/*
 * MatchQA system notifications worker.
 * Only shows push notifications and handles clicks on them. It never caches
 * pages or intercepts requests, so it can't serve an outdated version of the app.
 */
const recentlyShown = new Set();

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function readPayload(event) {
  if (!event.data) return {};
  try {
    return event.data.json();
  } catch {
    return { body: event.data.text() };
  }
}

async function windowClients() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true });
}

async function handlePush(event) {
  const data = readPayload(event);
  const tag = typeof data.tag === "string" ? data.tag : undefined;

  // Duplicate protection: the same message never shows twice on this device.
  if (tag) {
    if (recentlyShown.has(tag)) return;
    const existing = await self.registration.getNotifications({ tag });
    if (existing.length > 0) return;
  }

  // Someone already looking at the destination page gets the in-app alert instead.
  const targetPath = new URL(data.url || "/queries", self.location.origin).pathname;
  const clients = await windowClients();
  const watchingTarget = clients.some((c) => {
    try {
      const currentPath = new URL(c.url).pathname;
      if (targetPath === "/meet") {
        return c.focused && c.visibilityState === "visible" && currentPath === "/meet";
      }
      return c.focused && c.visibilityState === "visible" && currentPath === "/queries";
    } catch {
      return false;
    }
  });
  if (watchingTarget) return;

  if (tag) {
    recentlyShown.add(tag);
    if (recentlyShown.size > 200) recentlyShown.delete(recentlyShown.values().next().value);
  }

  await self.registration.showNotification(data.title || "MatchQA", {
    body: data.body || "",
    icon: data.icon || "/notification-icon.png",
    badge: data.badge || "/notification-badge.png",
    tag,
    timestamp: typeof data.timestamp === "number" ? data.timestamp : Date.now(),
    renotify: false,
    data: { url: data.url || "/queries", messageId: data.messageId || null },
  });
}

self.addEventListener("push", (event) => {
  event.waitUntil(handlePush(event));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/queries", self.location.origin);
  if (target.origin !== self.location.origin) return;

  event.waitUntil(
    (async () => {
      const clients = await windowClients();
      const existing = clients.find((c) => {
        try {
          return new URL(c.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });
      if (existing) {
        await existing.focus();
        existing.postMessage({ type: "matchqa:open", url: target.pathname + target.search });
        return;
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});

// The browser replaced this device's subscription: ask an open MatchQA tab to save the new one.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const clients = await windowClients();
      clients.forEach((c) => c.postMessage({ type: "matchqa:resubscribe" }));
    })(),
  );
});
