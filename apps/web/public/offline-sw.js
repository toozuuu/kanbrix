// Only cache the public offline editor. Never cache API responses or account pages.
const version = "kanbrix-offline-editor-1";
const assets = ["/offline.html", "/offline.js", "/kanbrix.svg"];
self.addEventListener("install", event => event.waitUntil(
  caches.open(version).then(cache => cache.addAll(assets))
));
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith("kanbrix-offline-editor-") && name !== version) await caches.delete(name);
  }
  await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (assets.includes(url.pathname)) {
    event.respondWith(caches.open(version).then(async cache => (await cache.match(url.pathname)) || fetch(event.request)));
  } else if (event.request.mode === "navigate" && ["/", "/portfolio", "/dashboard"].includes(url.pathname)) {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(version)).match("/offline.html")));
  }
});
