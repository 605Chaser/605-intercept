// App shell: newest version when online, last saved copy when there is no signal.
// Target data is kept by the page itself, which always shows how old it is.
const CACHE = "605-intercept-v31";
const SHELL = ["./", "app.css?v=31", "app.js?v=31", "chase.js?v=31", "ahead.js?v=31", "roads.js?v=31", "practice.js?v=31", "alerts.js?v=31", "map.json", "manifest.json", "gold-icon-192.png", "badge-96.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" }))))); self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  // no-cache: always ask the server, so a new page never runs with an old script.
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(() => caches.match(e.request)));
});

// Android already shows the app logo. A second one takes the room the warning needs.
self.addEventListener("push", e => {
  let m = {};
  try { m = e.data.json(); } catch { /* still show something: iPhone drops silent pushes */ }
  e.waitUntil(self.registration.showNotification(m.title || "605 Intercept", {
    body: m.body || "Open the app for details.", tag: m.tag, renotify: !!m.tag, ...(/Android/.test(navigator.userAgent) ? {} : { icon: "gold-icon-192.png" }), badge: "badge-96.png", data: { url: m.url || "./" }
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then(l => l[0] ? l[0].focus() : self.clients.openWindow(e.notification.data?.url || "./")));
});
