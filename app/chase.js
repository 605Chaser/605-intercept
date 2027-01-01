"use strict";
// The helper on each card (what to do now, what changed, tornado watch status) and your own locked target.
const HR = 36e5;
const WAYS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
function heading(a, b, c, d) {
  const x = (d - b) * Math.cos((a + c) * Math.PI / 360), y = c - a;
  return WAYS[Math.round((Math.atan2(x, y) * 180 / Math.PI + 360) / 45) % 8];
}

// Long drives to a target that starts tomorrow or later: drive part of the way today and sleep there, instead of
// driving all night. Morning drives start at 6 AM and stay under 8 hours. Evening drives end by 10 PM.
function overnight(p) {
  const t = p.t, six = new Date(nowMs()), ten = new Date(nowMs());
  six.setDate(six.getDate() + (six.getHours() >= 6 ? 1 : 0)); six.setHours(6, 0, 0, 0);
  ten.setHours(22, 0, 0, 0);
  if (!state.me || p.late || p.hours < 7 || p.start <= six || p.leave >= six) return null;
  const morning = Math.max(0, Math.min((p.start - six) / HR - 0.75, 8)), first = Math.max(p.hours - morning, 1.5);
  const f = Math.min(first / p.hours, 0.9), lat = state.me.lat + f * (t.staging.lat - state.me.lat), lon = state.me.lon + f * (t.staging.lon - state.me.lon);
  const o = { leave: new Date(+ten - first * HR), first, rest: p.hours - first };
  if (!towns) loadTowns().then(() => towns && render());
  else {
    const near = towns.map(x => ({ x, c: miles(lat, lon, x[2], x[3]) + (x[4] < 8000 ? 40 : 0) + (x[4] > 400000 ? 25 : 0) })).sort((a, b) => a.c - b.c)[0];
    if (near.c < 90) o.town = { name: `${near.x[0]}, ${near.x[1]}`, lat: near.x[2], lon: near.x[3] };
  }
  return o;
}
const hoursText = h => `about ${Math.max(1, Math.round(h))} hr`;

// A suggestion from the score, the timing and how far away you are. here = NWS alerts at the target.
function doNow(p, here = []) {
  const t = p.t, m = state.mode, b = band(t.score), now = nowMs(), town = t.staging.name;
  const bz = t.kind === "blizzard", good = /Good|Strong/.test(labelOf(t));
  const [hit, n] = bz ? [`about ${blizzardOf(t)[0]}`, 10] : recordOf(m, t.score);
  const nights = !bz && lateRecord(m, t.score) ? "evenings" : "days";
  const lifted = !good && m === "tornado" && t.score >= 35 && here.includes("Tornado Watch");
  const say = (act, word, text) => ({ act, word, text });
  if (now - new Date(state.data.generated) > 3 * HR) return say("hold", "Hold", "This data is old. Wait for an update before you decide.");
  if (p.late === "missed") return say("stay", "Too late", "You would arrive after it ends.");
  if (whiteout(t) && t.score >= 35 && p.dist != null) {
    if (p.dist <= 30) return say("hold", "Stay put", "You are close. Stay in town with fuel, food and warm gear. Do not drive once visibility drops.");
    if (p.late) return say("stay", "Stay home", "It would already be going when you got there. Do not drive into a blizzard.");
  }
  if (part() === "short") return say("hold", "Almost over", "Under 6 hours are left in this period, too few to have a track record. Go by radar, and check the next tab for a new target.");
  if (t.none) return say("hold", "Your call", "The app has no target within 60 miles of here, so it can't say if this is worth the drive.");
  if (!good && !lifted) return t.score < 35
    ? say("stay", "Stay home", `Low score. Top targets like this hit only ${hit} of ${n} ${nights}.`)
    : nights === "evenings" ? say("hold", "Hold", `Not good odds this late. Top targets like this hit ${hit} of ${n} evenings.`)
    : say("hold", "Hold", `Long shot so far. Top targets like this hit ${hit} of ${n} days. Wait for a later update before you drive far.`);
  if (m === "tornado" && t.dark) return say("hold", "Hold", "It peaks after dark, when tornadoes are hard to see. A daylight target is safer.");
  if (p.dist == null) return say("go", "Worth a chase", "Set your starting town to see when to leave.");
  if (p.dist <= 30) return say("hold", "Hold", "You are close. Stay near town with a way out, and go by live radar.");
  const night = overnight(p);
  if (night) {
    const where = night.town ? `near ${night.town.name}` : "on the way";
    if (night.leave < now - HR / 2) return say("stay", "Too far now", `To be there by ${when(p.start)} you would have to drive through the night. That is not safe before a chase.`);
    return { ...say("go", "Leave today", `Leave by ${when(night.leave)} and stop overnight ${where}, ${hoursText(night.first)} in. That leaves ${hoursText(night.rest)} in the morning. Check again before you go.`), stop: night.town };
  }
  if (p.leave - now > HR) return p.start - now > 18 * HR
    ? say("plan", "Plan for it", "Early pick. Expect it to shift, so check again before you leave.")
    : say("wait", `Leave by ${when(p.leave)}`, `Worth the drive, and you still have time. Check ${whiteout(t) ? "the forecast and roads" : "for an update"} before you go.`);
  if (p.late === "tight" && p.arrive - p.start > 0.6 * (p.end - p.start)) return say("stay", "Too late", `You would arrive about ${when(p.arrive)} and only catch the end.`);
  if (p.late === "tight") return say("go", "Go now", `You are running late. You would arrive about ${when(p.arrive)}.`);
  if (lifted || (m !== "winter" && p.start - now > 3 * HR))
    return say("closer", "Get closer", `Start toward ${town}, but stay flexible. The target can still shift.`);
  if (whiteout(t)) return say("go", "Go now", `Be in ${town} before it starts, and plan to stay until roads reopen.`);
  return say("go", "Go now", `Head for ${town}.`);
}
// When nothing on this tab is worth a drive, point to a tab that has something. Best past record first.
const WORTH = ["go", "closer", "wait"];
function betterTab(day) {
  const here = state.mode, found = [];
  try {
    for (const m of ["tornado", "hail", "wind", "winter"]) {
      state.mode = m;
      const p = (day.modes[m] || []).map(plan).filter(x => !x.over && (x.dist == null || x.dist <= state.range)).sort((a, b) => b.fit - a.fit)
        .slice(0, 3).find(x => WORTH.includes(doNow(x).act));
      if (!p) continue;
      if (m === here) return null;
      const r = p.t.kind === "blizzard" ? [blizzardOf(p.t)[0], 10] : recordOf(m, p.t.score);
      found.push({ m, p, act: doNow(p), label: labelOf(p.t), rate: r[0] / r[1] });
    }
  } finally { state.mode = here; }
  return found.sort((a, b) => b.rate - a.rate)[0] || null;
}
const betterHtml = b => `<div class="better"><p><b>${esc(NAMES[b.m][0].toUpperCase() + NAMES[b.m].slice(1))} has a better shot.</b> Near ${esc(b.p.t.near)}, ${b.p.t.score}, ${b.label}. ${esc(b.act.word)}.</p><button type="button" class="btn" data-tab="${b.m}">See ${NAMES[b.m]}</button></div>`;
document.addEventListener("click", e => {
  const m = e.target.dataset && e.target.dataset.tab;
  if (m) { state.mode = m; if (!practice.on) store.set("mode", m); render(); scrollTo(0, 0); }
});
const doHtml = a => `<p class="do" data-act="${a.act}"><b>${a.word}</b> ${esc(a.text)}${a.stop
  ? ` <a href="${navUrl(a.stop)}" target="_blank" rel="noopener">Directions to ${esc(a.stop.name)}</a>` : ""}</p>`;

// What changed since a model run at least three hours older.
function changed(t) {
  const s = t.since;
  if (!s) return "";
  const at = `the ${when(new Date(s.run))} model run`;
  if (s.fresh) return `<p class="again"><b>New</b> since ${at}.</p>`;
  const sc = Math.abs(t.score - s.score) >= 5 ? ` Score ${s.score} to ${t.score}.` : "";
  const diff = t.score - s.score, trend = diff <= -10 ? "Same area, but weaker" : diff >= 10 ? "Same area, and stronger" : "Holding steady";
  if (s.mi < 25) return `<p class="again"><b>${trend}</b> since ${at}.${sc}</p>`;
  return `<p class="again"><b>Moved ${s.mi} mi ${esc(s.dir)}</b> since ${at}.${sc}${s.mi >= 50 && state.mode === "tornado" && t.score >= 35 && !part()
    ? " On past afternoons, the new spot hit twice as often as the old one after a move this big." : ""}</p>`;
}

// 129 past days frozen at 3 PM Central: top tornado targets scoring 35 or more.
let watches = { at: 0, any: null };
async function tornadoWatchAnywhere() {
  if (practice.on) return stopNow().watches.some(w => w.event === "Tornado Watch");
  if (Date.now() - watches.at < 12e4) return watches.any;
  const r = await fetch("https://api.weather.gov/alerts/active?status=actual&event=Tornado%20Watch", { headers: { Accept: "application/geo+json" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(r.status);
  watches = { at: Date.now(), any: (await r.json()).features.length > 0 };
  return watches.any;
}
async function watchLine(el, t, here) {
  const box = el.querySelector(".tw"), day = state.data.days[state.day], from = Date.parse(`${day.date}T17:00:00Z`);
  if (!box || state.mode !== "tornado" || t.none || t.score < 35 || nowMs() < from || nowMs() > from + 19 * HR) return;
  let s;
  if (here.includes("Tornado Watch")) s = "<b>Tornado watch in effect here.</b> At 3 PM, targets inside one hit on 19 of 33 past days.";
  else try {
    s = await tornadoWatchAnywhere() ? "<b>A tornado watch is out, but not here.</b>"
      : "<b>No tornado watch out yet.</b> At 3 PM, targets with none out hit on 7 of 33 past days. One may still come.";
  } catch { return; }
  box.hidden = false; box.innerHTML = s;
}

// ---------- your own target ----------
state.mine = store.get("mine", null);
function setMine(m) { state.mine = m; store.set("mine", m); render(); }
const spotKey = t => `${t.lat.toFixed(2)},${t.lon.toFixed(2)}`;
const isMine = t => state.mine && state.mine.mode === state.mode && state.mine.date === state.data.days[state.day].date && spotKey(state.mine) === spotKey(t);

function minePlan(day) {
  const m = state.mine;
  if (practice.on) return null;
  if (m && new Date(m.end) < Date.now() - 2 * HR) { state.mine = null; store.set("mine", null); return null; }
  if (!m || m.mode !== state.mode || m.date !== day.date) return null;
  const cur = day.modes[m.mode].map(t => ({ t, d: miles(m.lat, m.lon, t.lat, t.lon) })).filter(x => x.d <= 60).sort((a, b) => a.d - b.d)[0];
  const c = cur && cur.t;
  return plan({ ...m, score: c ? c.score : 0, none: !c, kind: c ? c.kind : null, values: c ? c.values : null, start: c ? c.start : day.start, end: c ? c.end : day.end, dark: !!(c && c.dark), fixed: true });
}
function mineCard(p, near, i) {
  const t = p.t, m = state.mine, best = near[0], far = best && miles(t.lat, t.lon, best.t.lat, best.t.lon);
  let note = "The app has no other target in range.", sw = "";
  if (best && far <= 50) note = far < 5 ? "This is still the app's top pick for you." : `The app's top pick is close by, near ${esc(best.t.near)}.`;
  else if (best && best.t.score >= t.score + 10) {
    note = `<b>The best area is now ${Math.round(far)} mi ${heading(t.lat, t.lon, best.t.lat, best.t.lon)}</b>, near ${esc(best.t.near)}. It scores ${best.t.score}. ${t.none ? "The app shows nothing here." : `Yours scores ${t.score}.`} Keep yours or switch?`;
    sw = `<button type="button" class="btn" data-lock="0">Switch to ${esc(best.t.near)}</button>`;
  } else if (best && t.score > best.t.score) note = `Yours still scores higher than the app's top pick for you, near ${esc(best.t.near)} (${best.t.score}).`;
  else if (best) note = `The app's top pick for you, near ${esc(best.t.near)}, is not clearly better. It scores ${best.t.score}.`;
  const was = m.score && !t.none && Math.abs(m.score - t.score) >= 10 ? `<dt>Score here</dt><dd>Was ${m.score} when you locked it, now ${t.score}</dd>` : "";
  return `<article class="card mine" data-i="${i}" data-lat="${t.lat}" data-lon="${t.lon}">
  <div class="top"><div><h2>Your target: ${esc(t.near)}</h2>${kindLine(t)}<p class="sub">Locked. It stays here until you change it.</p></div>
  <div class="score"><b>${t.none ? "–" : t.score}</b><small>${t.none ? "No score" : labelOf(t)}</small></div></div>
  ${doHtml(doNow(p))}<p class="again">${note}</p>
  <dl>${driveRows(p)}${was}</dl>
  <p class="tw" hidden></p><div class="nws quiet">Checking NWS warnings</div><div class="nws drive" hidden></div>${danger(t)}
  <div class="acts"><a class="go" href="${navUrl(t.staging)}" target="_blank" rel="noopener">Navigate to ${esc(t.staging.name)}</a>${sw}
  <a class="btn radar" href="${esc(radarUrl(t))}">Radar (test)</a>
  ${driveBtn(p, i)}<button type="button" class="btn watch" data-i="${i}">Watch this target</button><button type="button" class="btn" data-unlock="1">Clear my target</button></div></article>`;
}
function lockShown(i) {
  const t = state.shown[i], day = state.data.days[state.day], old = state.mine;
  setMine({ mode: state.mode, date: day.date, near: t.near, lat: t.lat, lon: t.lon, staging: t.staging, score: t.score, end: t.end });
  if (window.syncLock) syncLock(old, state.mine);
  $("list").scrollIntoView({ behavior: "smooth", block: "start" });
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-lock],[data-unlock]");
  if (!b) return;
  if (b.dataset.lock) return lockShown(+b.dataset.lock);
  const old = state.mine;
  setMine(null);
  if (window.syncLock) syncLock(old, null);
});
// A target set by pressing and holding on the radar page, which leaves it here for this page to save.
function takePick() {
  const k = store.get("pick", null);
  if (!k || practice.on) return;
  store.set("pick", null);
  if (!(Date.now() - k.made < 6e5) || !Number.isFinite(k.lat) || !Number.isFinite(k.lon) || !k.staging) return;
  const days = state.data.days, i = k.date ? days.findIndex(d => d.date === k.date) : 0, day = days[i];
  if (!day) { $("minetext").textContent = "That day is over. Set your target again."; return; }
  if (NAMES[k.mode]) { state.mode = k.mode; store.set("mode", k.mode); }
  state.day = i;
  const old = state.mine;
  setMine({ mode: state.mode, date: day.date, near: k.near, lat: k.lat, lon: k.lon, staging: k.staging, score: 0, end: day.end });
  // The alert service has to answer first, or it isn't known which targets are being watched.
  if (window.syncLock) refresh().then(() => syncLock(old, state.mine)).catch(() => {});
  $("list").scrollIntoView({ block: "start" });
}
function paintMine() {
  const m = state.mine;
  $("minetext").textContent = m ? `Your target: ${m.near} (${NAMES[m.mode]})` : "Have your own spot in mind?";
  $("minebtn").textContent = m ? "Change target" : "Set my own target";
}
$("minebtn").onclick = () => { const f = $("mineform"); f.hidden = !f.hidden; if (!f.hidden) loadTowns(); };
$("mineform").onsubmit = async e => {
  e.preventDefault();
  await loadTowns();
  const t = findTown($("minetown").value), day = state.data && state.data.days[state.day];
  if (!t || !day) { $("minetext").textContent = "Town not found. Try Town, ST"; return; }
  const name = `${t[0]}, ${t[1]}`, lat = +(+t[2]).toFixed(3), lon = +(+t[3]).toFixed(3), old = state.mine;
  $("mineform").hidden = true; $("minetown").value = "";
  setMine({ mode: state.mode, date: day.date, near: name, lat, lon, staging: { name, lat, lon }, score: 0, end: day.end });
  if (window.syncLock) syncLock(old, state.mine);
};
