// Only cache the public offline editor. Never cache API responses or account pages.
const version = "kanbrix-offline-editor-2";
const assets = ["/offline.html", "/offline.js", "/kanbrix.svg"];

self.addEventListener("install", (event) =>
  event.waitUntil(caches.open(version).then((cache) => cache.addAll(assets))),
);

self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("kanbrix-offline-editor-") && name !== version) {
          await caches.delete(name);
        }
      }
      await self.clients.claim();
    })(),
  ),
);

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (assets.includes(url.pathname)) {
    event.respondWith(
      caches
        .open(version)
        .then(async (cache) => (await cache.match(url.pathname)) || fetch(event.request)),
    );
  } else if (
    event.request.mode === "navigate" &&
    ["/", "/portfolio", "/dashboard"].includes(url.pathname)
  ) {
    event.respondWith(
      fetch(event.request).catch(async () =>
        (await caches.open(version)).match("/offline.html"),
      ),
    );
  }
});

// PWA Web Push notifications (mentions, SLA breaches, approvals, on-call alerts)
self.addEventListener("push", (event) => {
  let payload = {
    title: "Kanbrix notification",
    body: "You have a new update in Kanbrix.",
    url: "/dashboard",
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: typeof parsed.url === "string" && parsed.url.startsWith("/") ? parsed.url : "/dashboard",
      };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/apple-touch-icon.png",
      badge: "/kanbrix.svg",
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/dashboard");
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client && client.url.includes(self.location.origin)) {
          client.focus();
          if ("navigate" in client) client.navigate(targetUrl);
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
