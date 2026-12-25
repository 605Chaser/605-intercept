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

// ---------- warnings along your drive ----------
function driveBtn(p, i) {
  if (p.dist == null || p.dist < 15 || p.late === "missed") return "";
  return `<div class="warn"><button type="button" class="btn leave" data-i="${i}">Leaving now? Warn me on the way</button><p class="sub small">Shares your route with the alert service until you should be there, then deletes it.</p></div>`;
}
const gpsNow = () => new Promise((ok, no) => navigator.geolocation.getCurrentPosition(
  p => ok({ lat: p.coords.latitude, lon: p.coords.longitude, gps: true }), () => no(new Error("Could not get your location. Turn on location for this app, then try again.")), { timeout: 15000, maximumAge: 6e4 }));
// Blizzard, ice and wind warnings go by NWS zone, so look up the zone at each point.
async function zoneAt(p) {
  for (let i = 0; i < 2; i++) try {
    const r = await fetch(`https://api.weather.gov/points/${+p[0].toFixed(3)},${+p[1].toFixed(3)}`, { headers: { Accept: "application/geo+json" }, signal: AbortSignal.timeout(12000) });
    if (r.ok) return ((await r.json()).properties.forecastZone || "").split("/").pop() || null;
    if (r.status === 404) return null;
  } catch { /* try once more */ }
  return null;
}
async function startDrive(to, fresh) {
  const sub = await subscribe();                       // first, because iPhone only allows the question straight after a tap
  const me = fresh || state.me.gps ? await gpsNow() : state.me;
  await Promise.all([loadRoads(), loadTowns()]).catch(() => { throw new Error("Could not load the road map. Try again."); });
  const r = findRoute(me, to);
  if (!r || !towns) throw new Error("Could not find a route there.");
  const pts = everyMiles(r, Math.max(10, r.miles / 70)).map(p => {
    let name = "", best = Infinity;
    for (const t of towns) {
      if (Math.abs(t[2] - p[0]) > 1.5) continue;
      const d = miles(p[0], p[1], t[2], t[3]) + (t[4] < 1000 ? 6 : 0);
      if (d < best) { best = d; name = `${t[0]}, ${t[1]}`; }
    }
    return [+p[0].toFixed(3), +p[1].toFixed(3), +p[2].toFixed(1), name || to.name];
  });
  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { while (next < pts.length) { const p = pts[next++]; p.push(await zoneAt(p)); } }));
  const st = await api("drive", { sub, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, drive: { to: to.name, hours: +r.hours.toFixed(2), pts } });
  store.set("driveTo", { name: to.name, lat: to.lat, lon: to.lon });
  return st;
}
function stopDrive() { store.set("driveTo", null); return api("undrive", { endpoint: push.sub.endpoint }); }
const showAlerts = () => { if (push.error) $("alerts").scrollIntoView({ behavior: "smooth", block: "center" }); };

const ago = ms => { const m = Math.round((Date.now() - ms) / 6e4); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} hr ago`; };
function paintAlerts() {
  const st = push.status, list = st?.watching || [], on = canPush && Notification.permission === "granted" && push.sub;
  document.querySelectorAll(".watch").forEach(b => {
    const t = state.shown?.[b.dataset.i], w = t && list.some(x => x.id === idOf(t));
    b.setAttribute("aria-pressed", !!w); b.disabled = push.busy;
    b.textContent = push.busy ? "Working" : w ? "Watching. Tap to stop" : "Watch this target";
  });
  const drive = st?.drive, back = store.get("driveTo", null);
  document.querySelectorAll(".leave").forEach(b => {
    const t = state.shown?.[b.dataset.i], on = t && drive && drive.to === t.staging.name;
    b.setAttribute("aria-pressed", !!on); b.disabled = push.busy;
    b.textContent = push.busy ? "Working" : on ? "Watching your drive. Tap to stop" : "Leaving now? Warn me on the way";
  });
  let msg;
  if (push.error) msg = push.error;
  else if (!canPush) msg = iPhone ? "Alerts only work from the home screen icon. In Safari, tap Share, then Add to Home Screen." : "This browser cannot receive alerts.";
  else if (Notification.permission === "denied") msg = "Notifications are off for this app. Turn them on in your phone's Settings.";
  else if (push.offline) msg = "Could not reach the alert service. You may not be getting alerts.";
  else if (!list.length && !drive) msg = "Tap Watch this target on a card. You will hear about warnings near it, and if it moves, weakens or drops, even with the app closed.";
  else if (!st.lastNws) msg = "Watching. The first warning check is on its way.";
  else if (Date.now() - st.lastNws > 6e5) msg = `Problem: warnings were last checked ${ago(st.lastNws)}. Do not count on alerts right now.`;
  else if (drive && Date.now() - Math.max(st.lastRoad || 0, drive.start) > 15 * 6e4) msg = "Problem: blizzard, ice and wind warnings on your drive have not been checked lately. Check road reports yourself.";
  else msg = `On. Warnings last checked ${ago(st.lastNws)}.`;
  $("alertmsg").textContent = msg;
  $("alertmsg").classList.toggle("late", !!push.error || /^(Problem|Could not)/.test(msg));
  $("watching").innerHTML = (drive ? `<li class="trip"><span>Drive to ${esc(drive.to)}<br><small class="sub">Until ${when(new Date(drive.end))}, then your route is deleted</small></span><span class="two">${back && back.name === drive.to ? `<button type="button" data-redo="1">Restart from here</button>` : ""}<button type="button" data-end="1">Stop</button></span></li>` : "") + list.map(w => `<li><span>${esc(w.mode[0].toUpperCase() + w.mode.slice(1))} near ${esc(w.near)}${w.own ? ", your spot" : w.score ? `, ${w.score}` : ", dropped"}<br><small class="sub">Until ${when(new Date(w.end))}</small></span><button type="button" data-id="${esc(w.id)}">Stop</button></li>`).join("");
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
$("list").addEventListener("click", e => {
  const b = e.target.closest(".leave"); if (!b) return;
  if (b.getAttribute("aria-pressed") === "true") return act(stopDrive);
  act(() => startDrive(state.shown[b.dataset.i].staging)).then(showAlerts);
});
$("watching").onclick = e => {
  if (e.target.dataset.end) return act(stopDrive);
  if (e.target.dataset.redo) return act(() => startDrive(store.get("driveTo", null), true));
  const id = e.target.dataset.id; if (id) act(() => api("unwatch", { endpoint: push.sub.endpoint, id }));
};
$("test").onclick = () => act(async () => { const s = await api("test", { sub: await subscribe() }); setTimeout(refresh, 14000); return s; });
refresh();
setInterval(refresh, 6e4);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
