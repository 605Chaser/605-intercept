"use strict";
// Watching targets and receiving alerts while the app is closed.
const push = { sub: null, status: null, error: "", busy: false };
const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const iPhone = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const idOf = t => `${state.mode}-${state.data.days[state.day].date}-${t.lat.toFixed(1)}-${t.lon.toFixed(1)}`;

async function api(path, body) {
  const r = await fetch(`/api/${path}`, body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }
    : { signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "The alert service did not answer. Try again.");
  return j;
}
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

async function subscribe() {
  if (!canPush) throw new Error(iPhone ? "Open this from its home screen icon to use alerts." : "This browser cannot receive alerts.");
  // Ask first: iPhone only allows the question straight after a tap.
  if (await Notification.requestPermission() !== "granted")
    throw new Error("Notifications are off for this app. Turn them on in your phone's Settings, then try again.");
  const reg = await navigator.serviceWorker.ready, { key } = await api("key");
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options.applicationServerKey) {
    const have = new Uint8Array(sub.options.applicationServerKey), want = bytes(key);
    if (have.length !== want.length || have.some((v, i) => v !== want[i])) { await sub.unsubscribe(); sub = null; }
  }
  push.sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  return push.sub.toJSON();
}
async function act(fn) {
  if (push.busy) return;
  push.busy = true; push.error = ""; paintAlerts();
  try { push.status = await fn(); } catch (e) { push.error = e.name === "TimeoutError" || e instanceof TypeError ? "No connection. Try again." : e.message; }
  push.busy = false; paintAlerts();
}
async function refresh() {
  if (!canPush || push.busy) { paintAlerts(); return; }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    push.sub = reg && await reg.pushManager.getSubscription();
    if (push.sub) push.status = await api("status", { endpoint: push.sub.endpoint });
    push.offline = false;
  } catch { push.offline = true; }
  paintAlerts();
}

const ago = ms => { const m = Math.round((Date.now() - ms) / 6e4); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} hr ago`; };
function paintAlerts() {
  const st = push.status, list = st?.watching || [], on = canPush && Notification.permission === "granted" && push.sub;
  document.querySelectorAll(".watch").forEach(b => {
    const t = state.shown?.[b.dataset.i], w = t && list.some(x => x.id === idOf(t));
    b.setAttribute("aria-pressed", !!w); b.disabled = push.busy;
    b.textContent = push.busy ? "Working" : w ? "Watching. Tap to stop" : "Watch this target";
  });
  let msg;
  if (push.error) msg = push.error;
  else if (!canPush) msg = iPhone ? "Alerts only work from the home screen icon. In Safari, tap Share, then Add to Home Screen." : "This browser cannot receive alerts.";
  else if (Notification.permission === "denied") msg = "Notifications are off for this app. Turn them on in your phone's Settings.";
  else if (push.offline) msg = "Could not reach the alert service. You may not be getting alerts.";
  else if (!list.length) msg = "Tap Watch this target on a card. You will hear about warnings near it, and if it moves, weakens or drops, even with the app closed.";
  else if (!st.lastNws) msg = "Watching. The first warning check is on its way.";
  else if (Date.now() - st.lastNws > 6e5) msg = `Problem: warnings were last checked ${ago(st.lastNws)}. Do not count on alerts right now.`;
  else msg = `On. Warnings last checked ${ago(st.lastNws)}.`;
  $("alertmsg").textContent = msg;
  $("alertmsg").classList.toggle("late", !!push.error || /^(Problem|Could not)/.test(msg));
  $("watching").innerHTML = list.map(w => `<li><span>${esc(w.mode[0].toUpperCase() + w.mode.slice(1))} near ${esc(w.near)}${w.own ? ", your spot" : w.score ? `, ${w.score}` : ", dropped"}<br><small class="sub">Until ${when(new Date(w.end))}</small></span><button type="button" data-id="${esc(w.id)}">Stop</button></li>`).join("");
  $("test").hidden = !canPush || Notification.permission === "denied"; $("test").disabled = push.busy;
  const t = st?.test;
  $("testmsg").textContent = !t || Date.now() - t.due > 6e5 ? "" : t.result === "ok" ? "Test sent. If it did not show up, check notification settings for 605 Intercept."
    : t.result ? "The test could not be delivered. Try again." : "Test on its way in 10 seconds. Close the app and lock your phone now.";
}
window.paintAlerts = paintAlerts;

const watchBody = (t, mode, day) => ({ mode, date: day.date, run: day.run, near: t.near, lat: t.lat, lon: t.lon, end: t.end, score: t.score, staging: t.staging, fixed: !!t.fixed });
// Locking or clearing a target you already watch tells the alert service whether to follow it or stay put.
window.syncLock = (old, now) => {
  const day = state.data.days[state.day], list = push.status?.watching || [];
  for (const [t, fixed] of [[old, false], [now, true]]) {
    if (!t || t.mode !== state.mode || t.date !== day.date || !push.sub || !list.some(x => x.id === idOf(t))) continue;
    act(() => api("watch", { sub: push.sub.toJSON(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, target: watchBody({ ...t, fixed }, t.mode, day) }));
  }
};
$("list").addEventListener("click", e => {
  const b = e.target.closest(".watch"); if (!b) return;
  const t = state.shown[b.dataset.i], day = state.data.days[state.day], id = idOf(t), mode = state.mode;
  if (b.getAttribute("aria-pressed") === "true") return act(() => api("unwatch", { endpoint: push.sub.endpoint, id }));
  act(async () => api("watch", {
    sub: await subscribe(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    target: watchBody({ ...t, fixed: t.fixed || isMine(t) }, mode, day)
  })).then(() => { if (push.error) $("alerts").scrollIntoView({ behavior: "smooth", block: "center" }); });
});
$("watching").onclick = e => { const id = e.target.dataset.id; if (id) act(() => api("unwatch", { endpoint: push.sub.endpoint, id })); };
$("test").onclick = () => act(async () => { const s = await api("test", { sub: await subscribe() }); setTimeout(refresh, 14000); return s; });
refresh();
setInterval(refresh, 6e4);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
