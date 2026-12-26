// App shell: newest version when online, last saved copy when there is no signal.
// Target data is kept by the page itself, which always shows how old it is.
const CACHE = "605-intercept-v33";
const SHELL = ["./", "app.css?v=33", "app.js?v=33", "chase.js?v=33", "ahead.js?v=33", "roads.js?v=33", "practice.js?v=33", "alerts.js?v=33", "map.json", "manifest.json", "gold-icon-192.png", "badge-96.png"];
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

// Samsung shows only about ten letters of the title but two lines of the message, so on Android a longer
// title is repeated there: the kind of warning must always be readable. Android fills
// the picture spot with a gray letter if no icon is sent, so always send the logo.
const ANDROID = /Android/.test(navigator.userAgent);
self.addEventListener("push", e => {
  let m = {};
  try { m = e.data.json(); } catch { /* still show something: iPhone drops silent pushes */ }
  const title = m.title || "605 Intercept", body = m.body || "Open the app for details.";
  e.waitUntil(self.registration.showNotification(title, {
    body: ANDROID && title.length > 11 ? `${title}. ${body}` : body, tag: m.tag, renotify: !!m.tag, icon: "gold-icon-192.png", badge: "badge-96.png", data: { url: m.url || "./" }
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then(l => l[0] ? l[0].focus() : self.clients.openWindow(e.notification.data?.url || "./")));
});
