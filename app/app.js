"use strict";
const DATA = "https://raw.githubusercontent.com/605Chaser/605-intercept/data/targets.json";
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } }
};
const state = {
  mode: store.get("mode", "tornado"), day: 0, range: store.get("range", 600),
  me: store.get("me", null), data: null, map: null, nav: store.get("nav", "google")
};
const isApple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
const NAMES = { tornado: "tornado", hail: "hail", wind: "wind", winter: "winter storm" };

function miles(a, b, c, d) {
  const r = Math.PI / 180, h = Math.sin((c - a) * r / 2) ** 2 +
    Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 7917.6 * Math.asin(Math.sqrt(h));
}
// Same Albers projection the map outline was drawn with.
function xy(lat, lon) {
  const r = Math.PI / 180, s0 = Math.sin(29.5 * r), n = (s0 + Math.sin(45.5 * r)) / 2,
    c = 1 + s0 * (2 * n - s0), rho = p => Math.sqrt(c - 2 * n * Math.sin(p * r)) / n,
    f = (la, lo) => { const t = n * (lo + 96) * r; return [rho(la) * Math.sin(t), -rho(la) * Math.cos(t)]; };
  const o = f(38.7, -96.6), p = f(lat, lon);
  return [487.5 + 1300 * (p[0] - o[0]), 305 - 1300 * (p[1] - o[1])];
}
const clock = d => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function when(d) {
  const same = d.toDateString() === new Date().toDateString();
  return (same ? "" : d.toLocaleDateString([], { weekday: "short" }) + " ") + clock(d);
}
function driveTime(p) {
  if (p.hours < 1.25) return `${Math.round(p.quick * 12) * 5} to ${Math.round(p.hours * 12) * 5} min`;
  const a = Math.round(p.quick * 2) / 2, b = Math.max(Math.round(p.hours * 2) / 2, a + 0.5);
  return `${a} to ${b} hr`;
}
function plan(t) {
  const start = new Date(t.start), end = new Date(t.end), now = new Date();
  const p = { t, start, end, over: end < now, dist: null, fit: t.score };
  if (state.me) {
    p.dist = miles(state.me.lat, state.me.lon, t.staging.lat, t.staging.lon) * 1.2; // roads run longer than a straight line
    // Quick is close to Google's times. Slow comes from 5,759 real road routes. Plan by the slow one.
    p.quick = 0.2 + p.dist / 1.2 * 0.0183;
    p.hours = 0.25 + p.dist / 1.2 * 0.0221;
    p.arrive = new Date(+now + p.hours * 36e5);
    p.leave = new Date(+start - 45 * 6e4 - p.hours * 36e5);
    const late = (p.arrive - start) / Math.max(end - start, 36e5);
    p.late = p.arrive > end ? "missed" : p.arrive > start ? "tight" : "";
    p.fit = t.score * (late <= 0 ? 1 : late < 1 ? 1 - 0.6 * late : 0.1) * (1 - 0.25 * Math.min(p.dist / 1000, 1));
  }
  return p;
}
function navUrl(s) {
  return isApple && state.nav === "apple"
    ? `https://maps.apple.com/?daddr=${s.lat},${s.lon}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}&travelmode=driving&dir_action=navigate`;
}
// Top national target on past days picked by the calendar: [hits, days] by score band.
// Severe: 212 days in every season, hit = a report within 50 miles at about the right time.
// Winter: hit = 6 inches of snow within about 30 miles. 69 picks, October to December 2026, with the snow
// ensemble. winterAlone is the older 65-day record, for when only HRRR is available. See README.
const RECORD = {
  tornado: { high: [12, 19], mid: [9, 44], low: [7, 62] },
  hail: { high: [30, 43], mid: [26, 78], low: [9, 29] },
  wind: { high: [33, 41], mid: [50, 83], low: [10, 38] },
  winter: { high: [42, 44], mid: [15, 20], low: [1, 5] },
  winterAlone: { high: [23, 26], mid: [16, 27], low: [4, 10] }
};
// Words follow the record: Strong 80% or more, Good 50, Fair 35, Long shot below that.
const LABEL = {
  tornado: { high: "Good", mid: "Long shot", low: "Long shot" },
  hail: { high: "Good", mid: "Long shot", low: "Long shot" },
  wind: { high: "Strong", mid: "Good", low: "Long shot" },
  winter: { high: "Strong", mid: "Good", low: "Weak" }
};
// On 86 past tornado days the top pick hit 26 times from the 12Z run and 35 times from the 18Z run,
// which is ready at about 20Z. So morning cards say to look again.
function recheck(day) {
  const at = new Date(`${day.date}T20:00:00Z`);
  return state.mode === "tornado" && new Date(day.run) < new Date(`${day.date}T17:00:00Z`) && at > new Date()
    ? `<p class="again"><b>Check again after ${when(at)}.</b> Afternoon tornado targets hit about a third more often than morning ones.</p>` : "";
}
const band = s => s >= 60 ? "high" : s >= 35 ? "mid" : "low";
function record(mode, score) {
  const day = state.data.days[state.day], set = RECORD[mode === "winter" && !day.ensemble ? "winterAlone" : mode];
  const r = set && set[band(score)];
  return r ? `${mode === "winter" ? "6+ in of snow" : "Hit"} ${r[0]} of ${r[1]} days${mode === "winter" ? "" : ""}` : "Not tested enough yet";
}
const SPC = { NONE: "no thunder outlook", TSTM: "general thunder", MRGL: "Marginal", SLGT: "Slight", ENH: "Enhanced", MDT: "Moderate", HIGH: "High" };

function card(p, i) {
  const t = p.t, s = t.staging, label = LABEL[state.mode][band(t.score)], weak = label === "Weak" || label === "Long shot";
  let drive = "";
  if (p.dist != null) {
    drive = `<dt>Drive</dt><dd>About ${Math.round(p.dist).toLocaleString()} mi, ${driveTime(p)}</dd>`;
    drive += p.late === "missed" ? `<dt>Timing</dt><dd class="late">You would arrive after it ends</dd>`
      : p.late === "tight" ? `<dt>Timing</dt><dd class="late">Already late. Arrive about ${when(p.arrive)}</dd>`
      : `<dt>Leave by</dt><dd>${p.leave < new Date() ? "Now" : when(p.leave)}</dd>`;
  }
  const spc = t.spc ? `<dt>SPC</dt><dd>${SPC[t.spc.cat] || esc(t.spc.cat)}${t.spc.prob ? `, ${t.spc.prob}% ${state.mode}` : ""}</dd>`
    : state.mode === "winter" ? "" : `<dt>SPC</dt><dd class="late">Not available. Ranked by the model alone</dd>`;
  const link = `https://radar.weather.gov/?settings=v1_${btoa(JSON.stringify({ agenda: { id: "weather", center: [t.lon, t.lat], zoom: 7 } }))}`;
  return `<article class="card${weak ? " weak" : ""}" data-i="${i}" data-lat="${t.lat}" data-lon="${t.lon}">
  <div class="top"><div><h2><span>${i + 1}</span> Near ${esc(t.near)}</h2>
  <p class="sub">${when(p.start)} to ${when(p.end)}, best near ${clock(new Date(t.peak))}${t.dark ? ". After dark" : ""}</p></div>
  <div class="score"><b>${t.score}</b><small>${label}</small></div></div>
  <dl>${drive}<dt>Stage in</dt><dd>${esc(s.name)}</dd><dt>Track record</dt><dd>${record(state.mode, t.score)}</dd>${spc}
  ${t.motion ? `<dt>Storms move</dt><dd>${t.motion.toward} at ${t.motion.mph} mph</dd>` : ""}</dl>
  <div class="nws quiet">Checking NWS warnings</div>
  <div class="nws drive" hidden></div>
  ${t.dark && state.mode !== "winter" ? `<p class="late" style="margin-bottom:12px">Peaks after dark. Storms and tornadoes are hard to see at night.</p>` : ""}
  ${recheck(state.data.days[state.day])}
  ${state.mode === "tornado" && t.score < 60 ? `<p class="late" style="margin-bottom:12px">Not worth a drive for tornadoes. Targets under 60 hit only 16 of 106 days.</p>` : ""}
  <div class="acts"><a class="go" href="${navUrl(s)}" target="_blank" rel="noopener">Navigate to ${esc(s.name)}</a>
  <button type="button" class="btn watch" data-i="${i}">Watch this target</button></div>
  <details><summary>Why this spot</summary><ul>${t.why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>
  <a href="${esc(link)}" target="_blank" rel="noopener">Radar here</a>
  ${state.mode === "winter" ? `<a href="https://www.google.com/search?q=511+road+conditions+${esc(s.name.slice(-2))}" target="_blank" rel="noopener">Road conditions</a>` : `<a href="https://www.spc.noaa.gov/products/outlook/" target="_blank" rel="noopener">SPC outlooks</a><a href="https://www.spc.noaa.gov/exper/mesoanalysis/" target="_blank" rel="noopener">SPC mesoanalysis</a>`}</details></article>`;
}

function dayName(d) {
  const today = new Date(), k = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  if (d.date === k(today)) return today.getHours() >= 18 ? "Tonight" : "Today";
  if (d.date < k(today)) return "Overnight";
  return new Date(d.date + "T12:00").toLocaleDateString([], { weekday: "long" });
}

function render() {
  document.body.dataset.mode = state.mode;
  document.querySelectorAll(".modes button").forEach(b => b.setAttribute("aria-pressed", b.dataset.m === state.mode));
  $("range").value = state.range;
  $("loctext").textContent = state.me ? `From ${state.me.name || "your location"}` : "No location set";
  if (!state.data) return;
  const days = state.data.days;
  state.day = Math.min(state.day, days.length - 1);
  $("days").innerHTML = days.map((d, i) => `<button type="button" data-d="${i}" aria-pressed="${i === state.day}">${dayName(d)}</button>`).join("");
  const day = days[state.day], all = day.modes[state.mode].map(plan).filter(p => !p.over);
  const near = all.filter(p => p.dist == null || p.dist <= state.range).sort((a, b) => b.fit - a.fit).slice(0, 3);
  drawMap(all, near);
  const what = NAMES[state.mode];
  if (near.length) $("list").innerHTML = near.map(card).join("");
  else if (all.length) {
    const b = all[0];
    $("list").innerHTML = `<div class="empty"><h2>No ${what} target within ${Number(state.range).toLocaleString()} miles</h2><p>The best in the country is near ${esc(b.t.near)}${b.dist ? `, about ${Math.round(b.dist).toLocaleString()} miles away` : ""}. It scores ${b.t.score} of 100.</p><button type="button" id="any">Show any distance</button></div>`;
    $("any").onclick = () => setRange(9999);
  } else $("list").innerHTML = `<div class="empty"><h2>No ${what} target</h2><p>${day.spc_top && day.spc_top[state.mode] === 0 ? `The Storm Prediction Center has no ${what} odds anywhere for this period.` : "Nothing in the country scores high enough to be worth a drive for this period."} This updates through the day.</p></div>`;
  const gen = new Date(state.data.generated), run = new Date(day.run);
  $("src").textContent = `Scored ${when(gen)} from the ${String(run.getUTCHours()).padStart(2, "0")}Z HRRR run${state.mode === "winter" ? (day.ensemble ? ` and the ${day.ens_run.slice(11, 13)}Z snow ensemble` : " alone. The snow ensemble was not available") : ""}. Covers ${when(new Date(day.start))} to ${when(new Date(day.end))}. Drive times are a range and Leave by uses the slow end, plus 45 minutes to spare. Your maps app gives the real ETA.`;
  freshness();
  state.shown = near.map(p => p.t);
  document.querySelectorAll("#list .card").forEach(el => { checkWarnings(el); checkDrive(el); });
  if (window.paintAlerts) paintAlerts();
}

function drawMap(all, near) {
  if (!state.map) return;
  let g = `<path class="land" d="${state.map.land}"/><path class="lines" d="${state.map.lines}"/>`;
  const m = state.me && xy(state.me.lat, state.me.lon);
  if (m && near[0]) { const q = xy(near[0].t.lat, near[0].t.lon); g += `<path class="path" d="M${m}L${q}"/>`; }
  all.filter(p => !near.includes(p)).forEach(p => { const q = xy(p.t.lat, p.t.lon); g += `<circle class="pin far" cx="${q[0]}" cy="${q[1]}" r="9"/>`; });
  const spots = near.map(p => { const [x, y] = xy(p.t.lat, p.t.lon); return { x, y, x0: x, y0: y }; });
  for (let n = 0; n < 60; n++) for (let i = 0; i < spots.length; i++) for (let j = 0; j < i; j++) {
    const a = spots[i], b = spots[j], dx = a.x - b.x || 0.1, dy = a.y - b.y || 0.1, d = Math.hypot(dx, dy), need = 50 - d;
    if (need > 0) { const k = need / d / 2; a.x += dx * k; a.y += dy * k; b.x -= dx * k; b.y -= dy * k; }
  }
  spots.forEach(p => {
    p.x = Math.max(26, Math.min(949, p.x)); p.y = Math.max(26, Math.min(584, p.y));
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > 6) g += `<path class="lead" d="M${p.x0},${p.y0}L${p.x},${p.y}"/><circle class="dot" cx="${p.x0}" cy="${p.y0}" r="6"/>`;
  });
  [...near].reverse().forEach(p => {
    const s = spots[near.indexOf(p)], q = [s.x, s.y];
    g += `<circle class="pin" cx="${q[0]}" cy="${q[1]}" r="23"/><text class="num" x="${q[0]}" y="${q[1] + 11}">${near.indexOf(p) + 1}</text>`;
  });
  if (m) g += `<circle class="me" cx="${m[0]}" cy="${m[1]}" r="12"/>`;
  $("map").innerHTML = g;
}

function freshness() {
  if (!state.data) return;
  const h = (Date.now() - new Date(state.data.generated)) / 36e5;
  $("age").textContent = h < 1 / 60 ? "Updated now" : h < 1 ? `Updated ${Math.round(h * 60)} min ago` : `Updated ${Math.floor(h)} hr ago`;
  const old = h > 3;
  $("stale").hidden = !old;
  if (old) $("stale").textContent = `This data is ${Math.floor(h)} hours old. Do not pick a target from it.`;
}

const seen = new Map();
async function nws(lat, lon) {
  const k = `${lat.toFixed(2)},${lon.toFixed(2)}`, c = seen.get(k);
  if (c && Date.now() - c.at < 6e4) return c.list;
  const r = await fetch(`https://api.weather.gov/alerts/active?point=${k}`, { headers: { Accept: "application/geo+json" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(r.status);
  const list = [...new Set((await r.json()).features.map(f => f.properties.event))];
  seen.set(k, { at: Date.now(), list });
  return list;
}
async function checkWarnings(el) {
  const box = el.querySelector(".nws:not(.drive)");
  try {
    const l = await nws(+el.dataset.lat, +el.dataset.lon);
    box.classList.toggle("quiet", !l.length);
    box.textContent = l.length ? `NWS alerts there: ${l.join(", ")}` : "No NWS alerts there right now";
  } catch {
    box.classList.remove("quiet");
    box.textContent = "Could not check NWS alerts for this spot";
  }
}
// Storm warnings drawn as polygons, nationwide, in one request shared by all cards.
const STORM = ["Tornado Warning", "Severe Thunderstorm Warning", "Snow Squall Warning", "Flash Flood Warning"];
let storms = { at: 0, list: null };
async function stormWarnings() {
  if (Date.now() - storms.at < 6e4) return storms.list;
  const list = fetch(`https://api.weather.gov/alerts/active?status=actual&event=${encodeURIComponent(STORM.join(","))}`,
    { headers: { Accept: "application/geo+json" }, signal: AbortSignal.timeout(20000) })
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(j => j.features.filter(f => f.geometry && f.properties.messageType !== "Cancel").map(f => ({
      event: f.properties.event, rings: f.geometry.type === "Polygon" ? [f.geometry.coordinates[0]] : f.geometry.coordinates.map(c => c[0]) })));
  storms = { at: Date.now(), list };
  list.catch(() => { storms.at = 0; });
  return list;
}
function ringMiles(lat, lon, ring) {
  const kx = 69.17 * Math.cos(lat * Math.PI / 180), p = ring.map(([x, y]) => [(x - lon) * kx, (y - lat) * 69.05]);
  let inside = false, best = Infinity;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [x1, y1] = p[j], [x2, y2] = p[i], dx = x2 - x1, dy = y2 - y1;
    if ((y1 > 0) !== (y2 > 0) && 0 < dx * -y1 / dy + x1) inside = !inside;
    const t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy));
  }
  return inside ? 0 : best;
}
const tally = l => STORM.map(e => [e, l.filter(w => w.event === e).length]).filter(x => x[1]).map(([e, n]) => n > 1 ? `${n} ${e}s` : e).join(", ");
async function checkDrive(el) {
  const box = el.querySelector(".drive"), t = state.shown[el.dataset.i];
  if (!t) return;
  try {
    const all = await stormWarnings(), s = t.staging;
    const dist = (la, lo, w) => Math.min(...w.rings.map(r => ringMiles(la, lo, r)));
    const town = all.filter(w => dist(s.lat, s.lon, w) <= 10);
    let way = [];
    if (state.me) {
      const n = Math.max(1, Math.ceil(miles(state.me.lat, state.me.lon, s.lat, s.lon) / 10));
      way = all.filter(w => !town.includes(w) && Array.from({ length: n + 1 }, (_, i) => i / n)
        .some(f => dist(state.me.lat + f * (s.lat - state.me.lat), state.me.lon + f * (s.lon - state.me.lon), w) <= 15));
    }
    box.hidden = !town.length && !way.length;
    box.innerHTML = (town.length ? `<b>Do not head into ${esc(s.name)} right now.</b> ${tally(town)} at or near town. ` : "")
      + (way.length ? `<b>Storms on the way.</b> ${tally(way)} near the straight line there. Check radar before you go.` : "");
  } catch {
    box.hidden = false;
    box.textContent = "Could not check storm warnings on the way. Check radar before you go.";
  }
}
async function checkHere() {
  if (!state.me || !state.me.gps) { $("here").hidden = true; return; }
  try {
    const l = (await nws(state.me.lat, state.me.lon)).filter(e => /Warning|Tornado Watch/.test(e));
    $("here").hidden = !l.length;
    $("here").textContent = `Where you are now: ${l.join(", ")}`;
  } catch { $("here").hidden = false; $("here").textContent = "Could not check warnings where you are."; }
}

async function load() {
  try {
    const r = await fetch(DATA, { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    state.data = await r.json();
    store.set("data", state.data);
  } catch {
    state.data = state.data || store.get("data", null);
    if (!state.data) { $("age").textContent = "Offline"; $("list").innerHTML = `<div class="empty"><h2>Could not load targets</h2><p>Check your signal, then tap the button.</p><button type="button" id="again">Try again</button></div>`; $("again").onclick = load; return; }
  }
  render();
}
function setRange(v) { state.range = +v; store.set("range", state.range); render(); }
function setMe(me) { state.me = me; store.set("me", me); $("locform").hidden = true; render(); checkHere(); }
function locate() {
  if (!navigator.geolocation) { $("locform").hidden = false; return; }
  $("loctext").textContent = "Finding your location";
  navigator.geolocation.getCurrentPosition(
    p => setMe({ lat: p.coords.latitude, lon: p.coords.longitude, gps: true }),
    () => { if (!state.me) openForm(); render(); }, { timeout: 12000, maximumAge: 3e5 });
}
let towns;
async function openForm() {
  $("locform").hidden = false;
  try { towns = towns || await (await fetch("places.json")).json(); } catch { /* offline: GPS still works */ }
}
$("town").oninput = e => {
  const q = e.target.value.toLowerCase();
  if (!towns || q.length < 2) return;
  $("towns").innerHTML = towns.filter(t => `${t[0]}, ${t[1]}`.toLowerCase().startsWith(q)).slice(0, 8).map(t => `<option value="${esc(t[0])}, ${t[1]}">`).join("");
};
$("locform").onsubmit = e => {
  e.preventDefault();
  const q = $("town").value.trim().toLowerCase();
  const t = q && (towns || []).find(t => `${t[0]}, ${t[1]}`.toLowerCase().startsWith(q));
  if (t) setMe({ lat: t[2], lon: t[3], name: `${t[0]}, ${t[1]}` });
  else $("loctext").textContent = "Town not found. Try Town, ST";
};
$("gps").onclick = locate;
$("locbtn").onclick = () => $("locform").hidden ? openForm() : ($("locform").hidden = true);
document.querySelector(".modes").onclick = e => { const m = e.target.dataset.m; if (m) { state.mode = m; store.set("mode", m); render(); } };
$("days").onclick = e => { if (e.target.dataset.d) { state.day = +e.target.dataset.d; render(); } };
$("range").onchange = e => setRange(e.target.value);
$("age").onclick = load;
$("navpick").hidden = !isApple;
$("navapp").value = state.nav;
$("navapp").onchange = e => { state.nav = e.target.value; store.set("nav", state.nav); render(); };

render();
fetch("map.json").then(r => r.json()).then(m => { state.map = m; render(); }).catch(() => {});
load();
locate();
setInterval(freshness, 3e4);
setInterval(() => { load(); checkHere(); }, 3e5);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { load(); checkHere(); } });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
