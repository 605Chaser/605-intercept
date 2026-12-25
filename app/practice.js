"use strict";
// Practice: chase a real past storm day. The normal screens run on a saved day with the clock set back to it.
// Nothing here is live. Live targets, alerts, your saved location and your locked target are left alone.
const DAYS_PAST = {
  severe: ["2022-04-23", "2022-05-12", "2022-05-15", "2022-05-29", "2022-07-05", "2022-10-23", "2023-04-04", "2023-06-15", "2023-06-24", "2023-07-12", "2024-03-24", "2024-04-26", "2024-05-06", "2024-05-15", "2024-05-21", "2024-06-20", "2024-07-29", "2025-04-27", "2025-05-24", "2025-06-20", "2025-06-28", "2025-07-28"],
  winter: ["2026-11-12", "2026-11-25", "2026-11-27", "2026-12-04", "2026-12-06", "2026-12-16", "2026-12-19", "2026-12-23"]
};
const GRADE = { tornado: "tornado", hail: "hail", wind: "wind" };
const inRing = (lat, lon, w) => w.rings.some(r => ringMiles(lat, lon, r) === 0);
const stopNow = () => practice.file.stops[practice.i];
const hourOf = s => clock(new Date(s.at));
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

const pastWarnings = (lat, lon) => [...stopNow().watches, ...stopNow().warnings].filter(w => inRing(lat, lon, w)).map(w => w.event).filter((e, i, a) => a.indexOf(e) === i);

function paintPracticeCard() {
  const done = store.get("practiced", {});
  const opts = (list, name) => list.length ? `<optgroup label="${name}">${[...list].sort().reverse().map(d => `<option value="${d}">${new Date(d + "T12:00").toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}${done[d] ? " (done)" : ""}</option>`).join("")}</optgroup>` : "";
  $("pday").innerHTML = `<option value="severe">Surprise me: storms</option><option value="winter">Surprise me: winter</option>${opts(DAYS_PAST.severe, "Storm days")}${opts(DAYS_PAST.winter, "Winter days")}`;
}

async function startPractice() {
  let d = $("pday").value;
  const mystery = !!DAYS_PAST[d], msg = $("pmsg");
  if (mystery) {
    const done = store.get("practiced", {}), fresh = DAYS_PAST[d].filter(x => !done[x]), pool = fresh.length ? fresh : DAYS_PAST[d];
    d = pool[Math.floor(Math.random() * pool.length)];
  }
  msg.textContent = "Loading"; $("pgo").disabled = true;
  try {
    const r = await fetch(`practice/${d}.json`);
    if (!r.ok) throw new Error(r.status);
    const file = await r.json(), winter = DAYS_PAST.winter.includes(d);
    await loadTowns();
    const keep = { data: state.data, me: state.me, mode: state.mode, day: state.day };
    Object.assign(practice, { on: true, file, i: 0, winter, mystery, picks: [], tops: [], better: [], keep, result: false });
    state.mode = winter ? "winter" : "tornado";               // the same start every day, so it gives nothing away
    if ($("pfrom").value === "area") state.me = nearby(file, winter ? "winter" : "tornado") || state.me;
    msg.textContent = "";
    document.body.classList.add("practice");
    showStop();
  } catch { msg.textContent = "Could not load that day. Check your signal and try again."; }
  $("pgo").disabled = false;
}
// Chasers often reposition the day before. This starts you in a town 150 to 250 miles from the morning's best area.
function nearby(file, m) {
  const modes = file.stops[0].day.modes, t = (modes[m][0] || modes.hail[0] || modes.wind[0] || modes.winter[0]);
  if (!t || !towns) return null;
  const me = state.me || { lat: 43.43, lon: -96.7 }, far = miles(me.lat, me.lon, t.lat, t.lon);
  if (state.me && far <= 300) return null;
  const f = Math.min(200 / Math.max(far, 1), 1), lat = t.lat + f * (me.lat - t.lat), lon = t.lon + f * (me.lon - t.lon);
  const best = towns.filter(x => x[4] >= 8000 && x[4] < 400000).map(x => [miles(lat, lon, x[2], x[3]), x]).sort((a, b) => a[0] - b[0])[0];
  return best && best[0] < 150 ? { lat: best[1][2], lon: best[1][3], name: `${best[1][0]}, ${best[1][1]}` } : null;
}
function showStop() {
  const s = stopNow();
  state.data = { generated: s.at, days: [s.day], ahead: null }; state.day = 0;
  render();
  scrollTo(0, 0);
}
function endPractice() {
  if (!practice.on) return;
  const k = practice.keep;
  practice.on = false; practice.file = null;
  Object.assign(state, { data: k.data, me: k.me, mode: k.mode, day: k.day });
  document.body.classList.remove("practice", "presult");
  $("presult").hidden = true; $("pstep").hidden = true;
  paintPracticeCard();
  render(); load(); checkHere();
  scrollTo(0, 0);
}

// ---------- making a call ----------
const lastPick = () => practice.picks[practice.picks.length - 1];
function pickBtn(i) {
  const l = lastPick(), t = state.shown?.[i], mine = l && l.t && t && l.mode === state.mode && miles(l.t.lat, l.t.lon, t.lat, t.lon) < 5;
  return `<button type="button" class="btn pick" data-pick="${i}" aria-pressed="${!!mine}">${mine ? "Your pick" : "Pick this target"}</button>`;
}
function setPick(i) {
  const p = i == null ? null : state.plans[i], at = Date.parse(stopNow().at);
  practice.picks = practice.picks.filter(x => x.i !== practice.i);
  practice.picks.push(p ? { i: practice.i, mode: state.mode, t: p.t, at, hours: p.hours || 0, from: state.me, score: p.t.score, said: doNow(p, pastWarnings(p.t.lat, p.t.lon)).word } : { i: practice.i, t: null, at });
  render();
}
// You start driving when you pick, so by the next stop you are part of the way there.
function drive(to) {
  const l = lastPick(), at = Date.parse(stopNow().at);
  if (!l || !l.t || !l.from) return;
  const f = Math.min(1, (to - at) / 36e5 / Math.max(l.left ?? l.hours, 0.01)), s = l.t.staging, a = state.me;
  l.left = (l.left ?? l.hours) * (1 - f);
  state.me = f >= 1 ? { lat: s.lat, lon: s.lon, name: s.name } : { lat: a.lat + f * (s.lat - a.lat), lon: a.lon + f * (s.lon - a.lon), name: `the road to ${s.name}` };
}
// How an earlier pick looks in the newest update.
function holding(l) {
  const c = stopNow().day.modes[l.mode].map(t => ({ t, d: miles(l.t.lat, l.t.lon, t.lat, t.lon) })).filter(x => x.d <= 60).sort((a, b) => a.d - b.d)[0];
  if (!c) return "The app no longer has a target near it.";
  const n = c.t.score - l.score;
  const moved = c.d >= 25 ? `The target shifted ${Math.round(c.d)} mi ${heading(l.t.lat, l.t.lon, c.t.lat, c.t.lon)}. ` : "";
  return `${moved}${n >= 5 ? "Stronger" : n <= -5 ? "Weaker" : "About as strong"}: score ${l.score} then, ${c.t.score} now.`;
}
function nextStop() {
  if (!practice.picks.length) setPick(null);
  if (practice.i < practice.file.stops.length - 1) {
    drive(Date.parse(practice.file.stops[practice.i + 1].at));
    practice.i++;
    return showStop();
  }
  showResult();
}
function paintPractice(near) {
  const on = practice.on, s = on && stopNow(), last = on && practice.i === practice.file.stops.length - 1, l = on && lastPick();
  if (!on) document.querySelectorAll(".modes button").forEach(b => { b.disabled = false; });
  $("pbar").hidden = !on; $("pstep").hidden = !on || practice.result;
  if (!on) return;
  const d = new Date(practice.file.date + "T12:00");
  $("ptitle").innerHTML = `<b>Practice</b> ${practice.mystery && !practice.result ? "Mystery day" : d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}${practice.result ? "" : `, ${hourOf(s)}`}`;
  document.querySelectorAll(".modes button").forEach(b => { b.disabled = practice.result ? b.dataset.m !== state.mode : practice.winter !== (b.dataset.m === "winter"); });
  if (practice.result) return;
  practice.tops[practice.i] = practice.tops[practice.i] || {};
  practice.tops[practice.i][state.mode] = near[0] ? { t: near[0].t, hours: near[0].hours, act: doNow(near[0], pastWarnings(near[0].t.lat, near[0].t.lon)) } : null;
  $("pnow").innerHTML = !l ? "<b>No pick yet.</b> Pick a target, or stay home." : !l.t ? "<b>You are staying home.</b> You can still pick a target."
    : `<b>Your pick:</b> ${NAMES[l.mode]} near ${esc(l.t.near)}.${l.i < practice.i ? ` ${holding(l)}` : ""}`;
  // The next stop can be hours away. Say so when a good target can't wait that long.
  const soon = !last && !(l && l.t) && near.find(p => p.leave && p.leave < Date.parse(practice.file.stops[practice.i + 1].at) && WORTH.includes(doNow(p, pastWarnings(p.t.lat, p.t.lon)).act));
  if (soon) $("pnow").innerHTML = `${l ? "<b>You are staying home.</b>" : "<b>No pick yet.</b>"} ${esc(soon.t.near)} can't wait until ${hourOf(practice.file.stops[practice.i + 1])}. You would have to leave ${soon.leave <= nowMs() ? "now" : `by ${when(soon.leave)}`}.`;
  $("phome").hidden = !!l && !l.t; $("pstep").classList.toggle("one", !!l && !l.t); $("phome").textContent = l && l.t ? "Go home" : "Stay home";
  $("pnext").textContent = last ? "See what happened" : `Go to ${hourOf(practice.file.stops[practice.i + 1])}`;
}

// ---------- what happened ----------
// Same yardstick as the track record: a report within 50 miles, no more than an hour outside the target's times,
// or 6 inches of snow within 30 miles.
function judge(mode, t, arrive) {
  const T = practice.file.truth, zero = Date.parse(practice.file.date + "T12:00:00Z");
  if (mode === "winter") {
    const near = T.snow.filter(r => miles(t.lat, t.lon, r[0], r[1]) <= 30), most = Math.max(0, ...near.map(r => r[2]));
    return { hit: most >= 6, most };
  }
  const all = T[mode].map(r => ({ d: miles(t.lat, t.lon, r[0], r[1]), at: zero + r[2] * 6e4 })).filter(r => r.at >= practice.from);
  const a = Date.parse(t.start) - 36e5, b = Date.parse(t.end) + 36e5, close = all.filter(r => r.d <= 50), near = close.filter(r => r.at >= a && r.at <= b), after = near.filter(r => r.at >= arrive);
  const best = (after.length ? after : near.length ? near : close.length ? close : all).reduce((a, b) => b.d < a.d ? b : a, { d: Infinity });
  return { hit: near.length > 0, near: near.length, after: after.length, off: close.length - near.length, best };
}
function verdict(l) {
  if (!l || !l.t) return null;
  const t = l.t, what = GRADE[l.mode], arrive = l.at + l.hours * 36e5;
  practice.from = l.at;
  const j = judge(l.mode, t, arrive), by = `You would have reached ${esc(t.staging.name)} about ${when(new Date(arrive))}.`;
  if (arrive > Date.parse(t.end)) return { ok: false, head: "Too far", text: `${by} That was after the app expected it to end.` };
  if (l.mode === "winter") {
    const bz = t.kind === "blizzard" ? " This only checks snowfall, not wind and visibility, so it can't fully grade a blizzard." : "";
    return j.hit ? { ok: true, head: "You found the snow", text: `Up to ${j.most} in fell within 30 miles in those 24 hours. ${by}${bz}` }
      : { ok: false, head: "Bust", text: `${j.most >= 3 ? `Only ${j.most} in` : "Under 3 in"} fell within 30 miles. ${by}${bz}` };
  }
  if (j.after) return { ok: true, head: "In position", text: `${plural(j.after, `${what} report`)} within 50 miles after you got there. The closest was ${Math.round(j.best.d)} mi away at ${clock(new Date(j.best.at))}. ${by}` };
  if (j.near) return { ok: false, head: "Right area, too late", text: `${plural(j.near, `${what} report`)} within 50 miles, but all before you got there. ${by}` };
  if (j.off) return { ok: false, head: "Bust", text: `No ${what} reports within 50 miles while the app expected it. ${plural(j.off, "report")} came at another time, the closest at ${when(new Date(j.best.at))}. ${by}` };
  return { ok: false, head: "Bust", text: `No ${what} reports within 50 miles.${isFinite(j.best.d) ? ` The nearest was ${Math.round(j.best.d)} mi ${heading(t.lat, t.lon, ...nearestReport(l))}.` : ` There were none in the country after you left.`}` };
}
function nearestReport(l) {
  const zero = Date.parse(practice.file.date + "T12:00:00Z");
  return practice.file.truth[l.mode].filter(r => zero + r[2] * 6e4 >= l.at).reduce((a, b) => miles(l.t.lat, l.t.lon, b[0], b[1]) < miles(l.t.lat, l.t.lon, a[0], a[1]) ? b : a).slice(0, 2);
}
// Was staying home the right call? Judged by the app's top picks for this kind of storm, the odds it gave, and whether
// you could have been there in time.
function homeCall(mode) {
  const weigh = (x, m, i) => {
    const at = Date.parse(practice.file.stops[i].at), arrive = at + (x.hours || 0) * 36e5;
    practice.from = at;
    const j = judge(m, x.t, arrive);
    return { ...x, j, made: j.hit && arrive <= Date.parse(x.t.end) && (m === "winter" || j.after > 0) };
  };
  const tops = practice.file.stops.map((s, i) => (practice.tops[i] || {})[mode] && weigh(practice.tops[i][mode], mode, i)).filter(Boolean);
  const other = practice.better.map((b, i) => b && { m: b.m, ...weigh({ t: b.p.t, hours: b.p.hours, act: b.act }, b.m, i) }).filter(b => b && b.made)[0];
  const also = other ? ` You did have a ${NAMES[other.m]} chase: the app said "${other.act.word}" for its target near ${esc(other.t.near)}, and that hit.` : "";
  const what = NAMES[mode], last = tops[tops.length - 1], hits = tops.filter(x => x.j.hit), made = hits.filter(x => x.made);
  if (!last) return { head: "Good call", tone: "yes", text: `You stayed home. The app never had a ${what} target in your range.${also}` };
  if (!hits.length) return { head: "Good call", tone: "yes", t: last.t, text: `You stayed home, and the app's top ${what} picks for you all missed.${also}` };
  if (!made.length) { const h = hits[hits.length - 1]; return { head: "Good call", tone: "yes", t: h.t, text: `You stayed home. The app's pick near ${esc(h.t.near)} did hit, but you could not have been there in time.${also}` }; }
  const go = made.find(x => WORTH.includes(x.act.act)), hit = go || made[made.length - 1];
  const got = mode === "winter" ? `up to ${hit.j.most} in of snow fell within 30 miles` : `it had ${plural(hit.j.after, `${what} report`)} within 50 miles after you could have been there, the closest ${Math.round(hit.j.best.d)} mi away at ${clock(new Date(hit.j.best.at))}`;
  if (go) return { head: "You missed one", tone: "no", t: hit.t, text: `You stayed home, but the app said "${go.act.word}" and its pick near ${esc(hit.t.near)} hit: ${got}.` };
  const r = hit.t.kind === "blizzard" ? null : recordOf(mode, hit.t.score);
  return { head: "Fair call, but it hit", tone: "", t: hit.t, text: `The app never told you to go, so staying home made sense. This time its pick near ${esc(hit.t.near)} hit anyway: ${got}.${r && r[0] / r[1] < 0.4 ? ` Targets like that hit only ${r[0]} of ${r[1]} times, so most of the time it would not have paid off.` : ` Its last word there was "${hit.act.word}."`}${also}` };
}
function showResult() {
  practice.result = true;
  const l = lastPick(), v = verdict(l), T = practice.file.truth, mode = l && l.t ? l.mode : state.mode;
  state.mode = mode;
  const date = new Date(practice.file.date + "T12:00").toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const rows = practice.file.stops.map((s, i) => {
    const top = (practice.tops[i] || {})[mode], mine = practice.picks.find(x => x.i === i);
    let app = "No target in your range";
    if (top) { practice.from = Date.parse(s.at); app = `Near ${esc(top.t.near)}, ${top.t.score}. <b class="${judge(mode, top.t, 0).hit ? "yes" : "no"}">${judge(mode, top.t, 0).hit ? "Hit" : "Miss"}</b>`; }
    const you = mine ? mine.t ? `${mine.mode !== mode ? `${NAMES[mine.mode]} ` : ""}near ${esc(mine.t.near)}. The app said: ${mine.said}` : "Home" : i ? (practice.picks.filter(x => x.i < i).pop() || {}).t ? "Same as before" : "Home" : "Home";
    return `<dt>${hourOf(s)}</dt><dd>App: ${app}<br><span class="sub">You: ${you}</span></dd>`;
  }).join("");
  const n = practice.winter ? null : T[mode].length;
  const total = practice.winter ? `The most snow measured anywhere was ${Math.max(0, ...T.snow.map(r => r[2]))} in.`
    : `The country had ${plural(T.tornado.length, "tornado report")}, ${T.hail.length.toLocaleString()} for hail and ${T.wind.length.toLocaleString()} for wind.`;
  // Point out when a different kind of storm was the story of the day.
  const big = !practice.winter && mode !== "tornado" && T.tornado.length >= 20 ? " <b>This was a big tornado day.</b> Try it again and look at the Tornado tab." : "";
  const h = v ? null : homeCall(mode);
  $("presult").innerHTML = `<h2 class="${v ? v.ok ? "yes" : "no" : h.tone}">${v ? v.head : h.head}</h2><p>${v ? v.text : h.text}</p>${resultMap(h && h.t)}
  <p class="sub">Dots: ${practice.winter ? "6 inches of snow or more" : `${NAMES[mode]} reports, all day`}.${v ? ` White circle: ${practice.winter ? 30 : 50} miles around your pick. Gold: where you started.` : h.t ? ` White circle: ${practice.winter ? 30 : 50} miles around the app's top pick. Gold: you.` : ""}</p>
  <p class="sub">${esc(date)}. ${total}${big}</p><dl>${rows}</dl>
  <p class="sub">A hit is ${practice.winter ? "6 inches within 30 miles" : "a report within 50 miles, no more than an hour outside the target's times"}, the same as the track record. Reports can be missing or a little off, and this can't tell what you would have seen.</p>
  <button type="button" class="btn" id="pagain">Try another day</button><button type="button" class="btn" id="pexit2">Back to live</button>`;
  $("presult").hidden = false; document.body.classList.add("presult");
  const done = store.get("practiced", {}); done[practice.file.date] = v ? v.ok ? "hit" : "miss" : "home"; store.set("practiced", done);
  render(); scrollTo(0, 0);
}
// Zoomed to your drive and your pick, or the whole country if you stayed home.
function resultMap(alt) {
  if (!state.map) return "";
  const T = practice.file.truth, l = alt ? { t: alt } : lastPick(), R = practice.winter ? T.snow.filter(r => r[2] >= 6) : T[state.mode], reach = practice.winter ? 30 : 50;
  const way = (alt ? [] : practice.picks.filter(p => p.from).map(p => p.from)).concat(alt ? (state.me ? [state.me] : []) : l && l.t ? [l.t.staging] : []).map(p => xy(p.lat, p.lon));
  let box = [0, 0, 975, 610], ring = "";
  if (l && l.t) {
    const q = xy(l.t.lat, l.t.lon), e = xy(l.t.lat + reach / 69, l.t.lon), rad = Math.hypot(e[0] - q[0], e[1] - q[1]);
    const xs = [q[0] - rad, q[0] + rad, ...way.map(p => p[0])], ys = [q[1] - rad, q[1] + rad, ...way.map(p => p[1])];
    const w = Math.max((Math.max(...xs) - Math.min(...xs)) * 1.25, (Math.max(...ys) - Math.min(...ys)) * 1.25 * 1.5, 190), h = w / 1.5;
    box = [(Math.max(...xs) + Math.min(...xs)) / 2 - w / 2, (Math.max(...ys) + Math.min(...ys)) / 2 - h / 2, w, h];
    ring = `<circle cx="${q[0]}" cy="${q[1]}" r="${rad}" fill="none" stroke="#fff" stroke-width="${w / 200}"/><circle cx="${q[0]}" cy="${q[1]}" r="${w / 110}" fill="#fff"/>`;
  }
  const u = box[2] / 200;
  const dots = R.map(r => { const q = xy(r[0], r[1]); return `<circle class="rep" cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${(box[2] === 975 ? 5 : 2 * u).toFixed(2)}"/>`; }).join("");
  const line = way.length > 1 ? `<path d="M${way.map(q => q.join(",")).join("L")}" fill="none" stroke="#fff" stroke-width="${u}" stroke-dasharray="${u} ${3 * u}" stroke-linecap="round"/>` : "";
  const start = way[0] && l && l.t ? `<circle cx="${way[0][0]}" cy="${way[0][1]}" r="${3 * u}" fill="#e8b723"/>` : "";
  return `<svg class="pmap" viewBox="${box.map(x => x.toFixed(1)).join(" ")}" role="img" aria-label="Map of what happened"><path class="land" style="stroke-width:${1.5 * Math.min(u, 1)}" d="${state.map.land}"/><path class="lines" style="stroke-width:${1.5 * Math.min(u, 1)};stroke:#46515d" d="${state.map.lines}"/>${dots}${line}${ring}${start}</svg>`;
}

$("pgo").onclick = startPractice;
$("pexit").onclick = endPractice;
$("pnext").onclick = nextStop;
$("phome").onclick = () => setPick(null);
document.addEventListener("click", e => {
  const b = e.target.closest("[data-pick]");
  if (b) return setPick(+b.dataset.pick);
  if (e.target.id === "pexit2") endPractice();
  if (e.target.id === "pagain") { endPractice(); $("practice").scrollIntoView({ block: "center" }); }
});
// If the phone sat a while, come back to live targets, so an old day is never mistaken for today.
let leftAt = 0;
document.addEventListener("visibilitychange", () => { if (document.hidden) leftAt = Date.now(); else if (practice.on && Date.now() - leftAt > 20 * 6e4) endPractice(); });
paintPracticeCard();
