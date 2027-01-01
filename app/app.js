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
// Practice mode sets the clock back to a past day. See practice.js.
const practice = { on: false };
const nowMs = () => practice.on ? Date.parse(practice.file.stops[practice.i].at) : Date.now();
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
const clock = d => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "\u00a0");   // keeps "PM" with its time
function when(d) {
  const same = d.toDateString() === new Date(nowMs()).toDateString();
  return (same ? "" : d.toLocaleDateString([], { weekday: "short" }) + " ") + clock(d);
}
function driveTime(p) {
  if (p.hours < 1.25) return `${Math.round(p.quick * 12) * 5} to ${Math.round(p.hours * 12) * 5} min`;
  const a = Math.round(p.quick * 2) / 2, b = Math.max(Math.round(p.hours * 2) / 2, a + 0.5);
  return `${a} to ${b} hr`;
}
function plan(t) {
  const start = new Date(t.start), end = new Date(t.end), now = new Date(nowMs());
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
// Late in the period only the hours left are scored. Same past days frozen at 00Z (evening) and 03Z (late), judged on
// what happened afterwards. Tornado and winter did about the same at both times, so those are combined.
const LATE = {
  evening: {
    tornado: { high: [18, 31], mid: [17, 98], low: [8, 128] }, hail: { high: [35, 56], mid: [21, 69], low: [9, 36] },
    wind: { high: [38, 49], mid: [39, 76], low: [14, 45] }, winter: { high: [31, 34], mid: [17, 28], low: [3, 17] }
  },
  late: { hail: { high: [12, 31], mid: [19, 86], low: [3, 40] }, wind: { high: [27, 37], mid: [21, 82], low: [5, 40] } }
};
// Which part of the 6 AM to 6 AM period is left: "" for most of the day, then evening, late, and short (under 6 hours).
function part() {
  const day = state.data.days[state.day];
  if (!day) return "";
  const h = (new Date(day.start) - new Date(`${day.date}T12:00:00Z`)) / 36e5;
  return h >= 19 ? "short" : h >= 15 ? "late" : h >= 12 ? "evening" : "";
}
const lateRecord = (mode, score) => {
  const p = part(), t = p === "late" && LATE.late[mode] || (p && p !== "short" && LATE.evening[mode]);
  return t && !(mode === "winter" && !state.data.days[state.day].ensemble) ? t[band(score)] : null;
};
const wordFor = ([a, b]) => a / b >= 0.8 ? "Strong" : a / b >= 0.5 ? "Good" : a / b >= 0.35 ? "Fair" : "Long shot";
// Later tornado targets hit more often: 26 of 86 from the 12Z run and 35 of 86 from the 18Z run, which is ready
// at about 20Z. On other past days, targets updated by 22Z beat staying put, 33 to 23 of 74.
function recheck(day, p) {
  if (state.mode !== "tornado") return "";
  const run = new Date(day.run), at = h => new Date(`${day.date}T${h}:00:00Z`);
  const due = run < at(17) && at(20) > nowMs() ? at(20) : run < at(20) && at(22) > nowMs() ? at(22) : null;
  if (!due) return "";
  // A good target can be too far away to wait for the next update.
  if (p.leave && p.leave < due && /Good|Strong/.test(labelOf(p.t)) && !p.t.dark && p.late !== "missed") return `<p class="again"><b>Check again on the way, after ${when(due)}.</b> Later updates are better, but this one is too far to wait for.</p>`;
  if (due - at(20) === 0) return `<p class="again"><b>Check again after ${when(due)}.</b> Afternoon tornado targets hit about a third more often than morning ones.</p>`;
  return `<p class="again"><b>Check again after ${when(due)}.</b> Late updates kept helping on past days.</p>`;
}
const band = s => s >= 60 ? "high" : s >= 35 ? "mid" : "low";
// Blizzard targets: hits per 10 days, hit = an airport within 50 miles with 2 or more hours of 30+ mph wind and half a
// mile or less in snow. Weighted so ordinary winter days count fairly. Few mountain airports, so less is proven there.
const BLIZZARD = {
  plains: { high: [8, "Strong"], mid: [6, "Good"], low: [2, "Weak"] },
  other: { high: [4, "Fair"], mid: [3, "Long shot"], low: [1, "Weak"] }
};
const blizzardOf = t => BLIZZARD[t.lon > -106 && t.lon < -86 && t.lat > 36 ? "plains" : "other"][band(t.score)];
const labelOf = t => {
  if (part() === "short") return "Untested";
  if (t.kind === "blizzard") return blizzardOf(t)[1];
  const l = lateRecord(state.mode, t.score), w = l && wordFor(l);
  return w ? (state.mode === "winter" && w === "Long shot" ? "Weak" : w) : LABEL[state.mode][band(t.score)];
};
const KIND = { snow: "Heavy snow", blizzard: "Blizzard", ice: "Ice" };
function kindLine(t) {
  if (!t.kind) return "";
  const both = t.kind === "snow" && (t.values || {}).blizzard >= 60;
  return `<p class="kind">${KIND[t.kind]}${both ? " with blizzard conditions" : ""}</p>`;
}
const whiteout = t => t.kind === "blizzard" || (t.values || {}).blizzard >= 60;
const danger = t => whiteout(t) ? `<p class="late" style="margin-bottom:12px">Whiteouts, closed roads and deadly cold are the danger here. Never drive into a blizzard.</p>` : "";
const recordOf = (mode, score) => lateRecord(mode, score) || RECORD[mode === "winter" && !state.data.days[state.day].ensemble ? "winterAlone" : mode]?.[band(score)];
function record(mode, score, t) {
  if (part() === "short") return "None yet for the last few hours";
  if (t.kind === "blizzard") return `Blizzard conditions on about ${blizzardOf(t)[0]} of 10 days like this`;
  if (t.kind === "ice") return `Ice nearby on ${{ high: "24 of 26", mid: "26 of 30", low: "11 of 20" }[band(score)]} ice storm days`;
  const r = recordOf(mode, score);
  return r ? `${mode === "winter" ? "6+ in of snow" : "Hit"} ${r[0]} of ${r[1]} ${lateRecord(mode, score) ? "evenings" : "days"}` : "Not tested enough yet";
}
const SPC = { NONE: "no thunder outlook", TSTM: "general thunder", MRGL: "Marginal", SLGT: "Slight", ENH: "Enhanced", MDT: "Moderate", HIGH: "High" };

function driveRows(p) {
  if (p.dist == null) return "";
  return `<dt>Drive</dt><dd>About ${Math.round(p.dist).toLocaleString()} mi, ${driveTime(p)}</dd>`
    + (p.late === "missed" ? `<dt>Timing</dt><dd class="late">You would arrive after it ends</dd>`
      : p.late === "tight" ? `<dt>Timing</dt><dd class="late">Already late. Arrive about ${when(p.arrive)}</dd>`
      : `<dt>Leave by</dt><dd>${p.leave < nowMs() ? "Now" : when(p.leave)}</dd>`);
}
function card(p, i) {
  const t = p.t, s = t.staging, label = labelOf(t), weak = label === "Weak" || label === "Long shot" || label === "Untested";
  const spc = t.spc ? `<dt>SPC</dt><dd>${SPC[t.spc.cat] || esc(t.spc.cat)}${t.spc.prob ? `, ${t.spc.prob}% ${state.mode}` : ""}</dd>`
    : state.mode === "winter" ? "" : `<dt>SPC</dt><dd class="late">Not available. Ranked by the model alone</dd>`;
  const link = `https://radar.weather.gov/?settings=v1_${btoa(JSON.stringify({ agenda: { id: "weather", center: [t.lon, t.lat], zoom: 7 } }))}`;
  return `<article class="card${weak ? " weak" : ""}" data-i="${i}" data-lat="${t.lat}" data-lon="${t.lon}">
  <div class="top"><div><h2><span>${i + 1}</span> Near ${esc(t.near)}</h2>${kindLine(t)}
  <p class="sub">${when(p.start)} to ${when(p.end)}, best near ${clock(new Date(t.peak))}${t.dark ? ". After dark" : ""}</p></div>
  <div class="score"><b>${t.score}</b><small>${label}</small></div></div>
  ${doHtml(doNow(p))}${changed(t)}
  <dl>${driveRows(p)}<dt>Stage in</dt><dd>${esc(s.name)}</dd><dt>Track record</dt><dd>${record(state.mode, t.score, t)}</dd>${spc}
  ${t.motion ? `<dt>Storms move</dt><dd>${t.motion.toward} at ${t.motion.mph} mph</dd>` : ""}</dl>
  <p class="tw" hidden></p>
  <div class="nws quiet">Checking NWS warnings</div>
  <div class="nws drive" hidden></div>
  ${t.dark && state.mode !== "winter" ? `<p class="late" style="margin-bottom:12px">Peaks after dark. Storms and tornadoes are hard to see at night.</p>` : ""}
  ${danger(t)}
  ${recheck(state.data.days[state.day], p)}
  ${practice.on ? `<div class="acts">${pickBtn(i)}</div>` : `<div class="acts"><a class="go" href="${navUrl(s)}" target="_blank" rel="noopener">Navigate to ${esc(s.name)}</a>
  <a class="btn radar" href="${esc(radarUrl(t))}">Radar (test)</a>
  ${driveBtn(p, i)}<button type="button" class="btn watch" data-i="${i}">Watch this target</button>
  ${isMine(t) ? `<p class="sub">This is your target</p>` : `<button type="button" class="btn" data-lock="${i}">Lock as my target</button>`}</div>`}
  <details><summary>Why this spot</summary><ul>${t.why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>${practice.on ? "" : `
  <a href="${esc(link)}" target="_blank" rel="noopener">Radar here</a>
  ${state.mode === "winter" ? `<a href="https://www.google.com/search?q=511+road+conditions+${esc(s.name.slice(-2))}" target="_blank" rel="noopener">Road conditions</a>` : `<a href="https://www.spc.noaa.gov/products/outlook/" target="_blank" rel="noopener">SPC outlooks</a><a href="https://www.spc.noaa.gov/exper/mesoanalysis/" target="_blank" rel="noopener">SPC mesoanalysis</a>`}`}</details></article>`;
}

// The hazard and day go along so a target set on the radar lands on the right tab.
function radarUrl(t) { const d = state.data.days[state.day]; return `radar.html?${new URLSearchParams({ lat: t.lat, lon: t.lon, name: t.near, m: state.mode, date: d.date, day: dayName(d) })}`; }
function dayName(d) {
  const today = new Date(nowMs()), k = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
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
  if (!isAhead()) state.day = Math.min(state.day, days.length - 1);
  $("days").innerHTML = days.map((d, i) => `<button type="button" data-d="${i}" aria-pressed="${i === state.day}">${dayName(d)}</button>`).join("")
    + `<button type="button" data-d="ahead" aria-pressed="${isAhead()}">Ahead</button>`;
  document.body.classList.toggle("ahead", isAhead());
  if (isAhead()) { state.shown = []; state.plans = []; paintMine(); return renderAhead(); }
  const day = days[state.day], all = day.modes[state.mode].map(plan).filter(p => !p.over);
  const near = all.filter(p => p.dist == null || p.dist <= state.range).sort((a, b) => b.fit - a.fit).slice(0, 3);
  const own = minePlan(day);
  paintMine();
  if (practice.on && practice.result) { $("list").innerHTML = ""; state.plans = state.shown = []; freshness(); return paintPractice(near); }
  drawMap(all, near, own);
  const what = NAMES[state.mode];
  if (near.length) $("list").innerHTML = near.map(card).join("");
  else if (all.length) {
    const b = all[0];
    $("list").innerHTML = `<div class="empty"><h2>No ${what} target within ${Number(state.range).toLocaleString()} miles</h2><p>The best in the country is near ${esc(b.t.near)}${b.dist ? `, about ${Math.round(b.dist).toLocaleString()} miles away` : ""}. It scores ${b.t.score} of 100.</p><button type="button" id="any">Show any distance</button></div>`;
    $("any").onclick = () => setRange(9999);
  } else $("list").innerHTML = `<div class="empty"><h2>No ${what} target</h2><p>${day.spc_top && day.spc_top[state.mode] === 0 ? `The Storm Prediction Center has no ${what} odds anywhere for this period.` : "Nothing in the country scores high enough to be worth a drive for this period."} This updates through the day.</p></div>`;
  const better = betterTab(day);
  if (better) $("list").insertAdjacentHTML("afterbegin", betterHtml(better));
  if (practice.on) (practice.better = practice.better || [])[practice.i] = better;
  state.plans = [...near];
  if (own) { state.plans.push(own); $("list").insertAdjacentHTML("afterbegin", mineCard(own, near, near.length)); }
  const gen = new Date(state.data.generated), run = new Date(day.run);
  $("src").textContent = `Scored ${when(gen)} from the ${String(run.getUTCHours()).padStart(2, "0")}Z HRRR run${day.fill ? `, with the ${day.fill.run.slice(11, 13)}Z run for after ${when(new Date(day.fill.start))}` : ""}${state.mode === "winter" ? (day.ensemble ? ` and the ${day.ens_run.slice(11, 13)}Z snow ensemble` :  new Date(day.end) - new Date(day.start) < 6 * 36e5 ? " alone, since under 6 hours are left in this period" : " alone. The snow ensemble was not available") : ""}. Covers ${when(new Date(day.start))} to ${when(new Date(day.end))}. Drive times are a range and Leave by uses the slow end, plus 45 minutes to spare. Your maps app gives the real ETA.`;
  freshness();
  paintPractice(near);
  state.shown = state.plans.map(p => p.t);
  document.querySelectorAll("#list .card").forEach(el => { checkWarnings(el); checkDrive(el); });
  if (window.paintAlerts) paintAlerts();
}

// Keeps your own dot from covering a number.
function clearOf(p, m) {
  const dx = p.x - m[0] || 0.1, dy = p.y - m[1] || 0.1, d = Math.hypot(dx, dy);
  if (d < 38) { p.x = m[0] + dx / d * 38; p.y = m[1] + dy / d * 38; }
}
function drawMap(all, near, own) {
  if (!state.map) return;
  let g = `<path class="land" d="${state.map.land}"/><path class="lines" d="${state.map.lines}"/>`;
  const m = state.me && xy(state.me.lat, state.me.lon);
  if (m && near[0]) { const q = xy(near[0].t.lat, near[0].t.lon); g += `<path class="path" d="M${m}L${q}"/>`; }
  all.filter(p => !near.includes(p)).forEach(p => { const q = xy(p.t.lat, p.t.lon); g += `<circle class="pin far" cx="${q[0]}" cy="${q[1]}" r="9"/>`; });
  const spots = near.map(p => { const [x, y] = xy(p.t.lat, p.t.lon); return { x, y, x0: x, y0: y }; });
  for (let n = 0; n < 60; n++) for (let i = 0; i < spots.length; i++) { if (m) clearOf(spots[i], m); for (let j = 0; j < i; j++) {
    const a = spots[i], b = spots[j], dx = a.x - b.x || 0.1, dy = a.y - b.y || 0.1, d = Math.hypot(dx, dy), need = 50 - d;
    if (need > 0) { const k = need / d / 2; a.x += dx * k; a.y += dy * k; b.x -= dx * k; b.y -= dy * k; }
  } }
  spots.forEach(p => {
    p.x = Math.max(26, Math.min(949, p.x)); p.y = Math.max(26, Math.min(584, p.y));
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > 6) g += `<path class="lead" d="M${p.x0},${p.y0}L${p.x},${p.y}"/><circle class="dot" cx="${p.x0}" cy="${p.y0}" r="6"/>`;
  });
  [...near].reverse().forEach(p => {
    const s = spots[near.indexOf(p)], q = [s.x, s.y];
    g += `<circle class="pin" cx="${q[0]}" cy="${q[1]}" r="23"/><text class="num" x="${q[0]}" y="${q[1] + 11}">${near.indexOf(p) + 1}</text>`;
  });
  if (own) { const q = xy(own.t.lat, own.t.lon); g += `<circle class="own" cx="${q[0]}" cy="${q[1]}" r="31"/>`; }
  if (m) g += `<circle class="me" cx="${m[0]}" cy="${m[1]}" r="12"/>`;
  $("map").innerHTML = g;
}

function freshness() {
  if (!state.data) return;
  const h = (nowMs() - new Date(state.data.generated)) / 36e5;
  $("age").textContent = h < 1 / 60 ? "Updated now" : h < 1 ? `Updated ${Math.round(h * 60)} min ago` : `Updated ${Math.floor(h)} hr ago`;
  if (practice.on) $("age").textContent = "Not live";
  const old = h > 3;
  $("stale").hidden = !old;
  if (old) $("stale").textContent = `This data is ${Math.floor(h)} hours old. Do not pick a target from it.`;
}

const seen = new Map();
async function nws(lat, lon) {
  if (practice.on) return pastWarnings(lat, lon);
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
    box.textContent = l.length ? `NWS alerts there: ${l.join(", ")}` : practice.on && practice.winter ? "Winter warnings are not saved in practice" : "No NWS alerts there right now";
    const p = state.plans[el.dataset.i], d = el.querySelector(".do");
    if (p && d && !d.dataset.held) d.outerHTML = doHtml(doNow(p, l));
    if (p) watchLine(el, p.t, l);
  } catch {
    box.classList.remove("quiet");
    box.textContent = "Could not check NWS alerts for this spot";
  }
}
// Storm warnings drawn as polygons, nationwide, in one request shared by all cards.
const STORM = ["Tornado Warning", "Severe Thunderstorm Warning", "Snow Squall Warning", "Flash Flood Warning"];
let storms = { at: 0, list: null };
async function stormWarnings() {
  if (practice.on) return stopNow().warnings;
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
    let way = [], road = "the straight line there";
    if (state.me) {
      const far = miles(state.me.lat, state.me.lon, s.lat, s.lon), n = Math.max(1, Math.ceil(far / 10));
      const line = Array.from({ length: n + 1 }, (_, i) => i / n).map(f => [state.me.lat + f * (s.lat - state.me.lat), state.me.lon + f * (s.lon - state.me.lon)]);
      const by = (pts, reach) => all.filter(w => !town.includes(w) && pts.some(q => dist(q[0], q[1], w) <= reach));
      way = by(line, 15);
      // Only bother with real roads when a storm is anywhere near the way there.
      if (by(line, 20 + far * 0.25).length) try {
        await loadRoads();
        const r = findRoute(state.me, s);
        if (r) { way = by(everyMiles(r, 8), 15); road = "your route"; }
      } catch { /* the straight line still works */ }
    }
    const d = el.querySelector(".do");
    if (town.length && d) d.outerHTML = doHtml({ act: "stay", word: "Stay clear", text: `${tally(town)} at or near ${s.name} right now.` }).replace("<p ", '<p data-held="1" ');
    box.hidden = !town.length && !way.length;
    box.innerHTML = (town.length ? `<b>Do not head into ${esc(s.name)} right now.</b> ${tally(town)} at or near town. ` : "")
      + (way.length ? `<b>Storms on the way.</b> ${tally(way)} near ${road}. Check radar before you go.` : "");
  } catch {
    box.hidden = false;
    box.textContent = "Could not check storm warnings on the way. Check radar before you go.";
  }
}
async function checkHere() {
  if (practice.on) { $("here").hidden = true; return; }
  if (!state.me || !state.me.gps) { $("here").hidden = true; return; }
  try {
    const l = (await nws(state.me.lat, state.me.lon)).filter(e => /Warning|Tornado Watch/.test(e));
    $("here").hidden = !l.length;
    $("here").textContent = `Where you are now: ${l.join(", ")}`;
  } catch { $("here").hidden = false; $("here").textContent = "Could not check warnings where you are."; }
}

async function load() {
  if (practice.on) return;
  try {
    const r = await fetch(DATA, { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    store.set("data", d);
    if (practice.on) { practice.keep.data = d; return; }
    state.data = d;
  } catch {
    if (practice.on) return;
    state.data = state.data || store.get("data", null);
    if (!state.data) { $("age").textContent = "Offline"; $("list").innerHTML = `<div class="empty"><h2>Could not load targets</h2><p>Check your signal, then tap the button.</p><button type="button" id="again">Try again</button></div>`; $("again").onclick = load; return; }
  }
  render();
  takePick();
}
function setRange(v) { state.range = +v; store.set("range", state.range); render(); }
function setMe(me) { if (practice.on) { store.set("me", me); practice.keep.me = me; return; } state.me = me; store.set("me", me); $("locform").hidden = true; render(); checkHere(); }
function locate() {
  if (!navigator.geolocation) { $("locform").hidden = false; return; }
  $("loctext").textContent = "Finding your location";
  navigator.geolocation.getCurrentPosition(
    p => setMe({ lat: p.coords.latitude, lon: p.coords.longitude, gps: true }),
    () => { if (!state.me) openForm(); render(); }, { timeout: 12000, maximumAge: 3e5 });
}
let towns;
async function loadTowns() { try { towns = towns || await (await fetch("places.json")).json(); } catch { /* offline: GPS still works */ } }
function openForm() { $("locform").hidden = false; return loadTowns(); }
function findTown(text) {
  const q = text.trim().toLowerCase();
  return q && (towns || []).find(t => `${t[0]}, ${t[1]}`.toLowerCase().startsWith(q));
}
$("town").oninput = $("minetown").oninput = e => {
  const q = e.target.value.toLowerCase();
  if (!towns || q.length < 2) return;
  $("towns").innerHTML = towns.filter(t => `${t[0]}, ${t[1]}`.toLowerCase().startsWith(q)).slice(0, 8).map(t => `<option value="${esc(t[0])}, ${t[1]}">`).join("");
};
$("locform").onsubmit = e => {
  e.preventDefault();
  const t = findTown($("town").value);
  if (t) setMe({ lat: t[2], lon: t[3], name: `${t[0]}, ${t[1]}` });
  else $("loctext").textContent = "Town not found. Try Town, ST";
};
$("gps").onclick = locate;
$("locbtn").onclick = () => $("locform").hidden ? openForm() : ($("locform").hidden = true);
document.querySelector(".modes").onclick = e => { const m = e.target.dataset.m; if (m) { state.mode = m; if (!practice.on) store.set("mode", m); render(); } };
$("days").onclick = e => { if (e.target.dataset.d) { state.day = e.target.dataset.d === "ahead" ? "ahead" : +e.target.dataset.d; render(); } };
$("range").onchange = e => setRange(e.target.value);
$("age").onclick = load;
$("navpick").hidden = !isApple;
$("navapp").value = state.nav;
$("navapp").onchange = e => { state.nav = e.target.value; store.set("nav", state.nav); render(); };

// Quick start: four swipeable cards, shown once per phone, reopened with the ? button.
const INTRO = 1;   // raise to show a rewritten quick start to everyone again
const intro = { back: null };
function introAt() { const el = $("slides"); return Math.round(el.scrollLeft / Math.max(el.clientWidth, 1)); }
function introPaint() {
  const i = introAt(), n = $("slides").children.length;
  document.querySelectorAll("#dots i").forEach((d, k) => d.classList.toggle("on", k === i));
  $("inext").textContent = i >= n - 1 ? "Got it" : "Next";
}
function openIntro() {
  intro.back = document.activeElement;
  $("intro").hidden = false;
  document.body.classList.add("intro-open");
  $("slides").scrollLeft = 0;
  introPaint();
  $("intro").focus();
}
function closeIntro() {
  $("intro").hidden = true;
  document.body.classList.remove("intro-open");
  store.set("intro", INTRO);
  if (intro.back && intro.back.focus) intro.back.focus();
}
$("help").onclick = openIntro;
$("iskip").onclick = closeIntro;
$("slides").addEventListener("scroll", introPaint, { passive: true });
$("inext").onclick = () => {
  const el = $("slides"), i = introAt();
  if (i >= el.children.length - 1) return closeIntro();
  el.scrollTo({ left: (i + 1) * el.clientWidth, behavior: "smooth" });
};
$("intro").addEventListener("keydown", e => {
  if (e.key === "Escape") closeIntro();
  else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    const el = $("slides"); el.scrollTo({ left: (introAt() + (e.key === "ArrowRight" ? 1 : -1)) * el.clientWidth, behavior: "smooth" });
  }
});

function start() {
render();
fetch("map.json").then(r => r.json()).then(m => { state.map = m; render(); }).catch(() => {});
load();
locate();
setInterval(freshness, 3e4);
setInterval(() => { load(); checkHere(); }, 3e5);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { load(); checkHere(); } });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
if (store.get("intro", 0) < INTRO) openIntro();
}
