"use strict";
// The Ahead tab: days 3 to 7. General areas only, with how often areas like them worked out. No town and no score.
// Severe: SPC's areas on 700 days, every third day from March 2021 to November 2026: [days with a report in the area, days].
const SEVERE_AHEAD = {
  tornado: { 3: { 5: [218, 394], 15: [112, 167], 30: [19, 22] }, 4: { 15: [79, 120], 30: [5, 6] }, 5: { 15: [52, 69] }, 6: { 15: [29, 36] }, 7: { 15: [10, 12] } },
  hail: { 3: { 5: [309, 394], 15: [146, 167], 30: [20, 22] }, 4: { 15: [96, 120], 30: [5, 6] }, 5: { 15: [55, 69] }, 6: { 15: [27, 36] }, 7: { 15: [10, 12] } },
  wind: { 3: { 5: [353, 394], 15: [160, 167], 30: [22, 22] }, 4: { 15: [111, 120], 30: [6, 6] }, 5: { 15: [65, 69] }, 6: { 15: [34, 36] }, 7: { 15: [11, 12] } }
};
// Winter: hits in 10 on 288 days, ordinary days weighted up to their real share, by side of the Rockies, then day, then peak.
const every = (...rows) => Object.fromEntries(rows.map((r, i) => [i + 3, r]));
const WINTER_AHEAD = {
  snow: { east: every({ 3: 8, 5: 9 }, { 3: 6, 5: 9 }, { 3: 6, 5: 8 }, { 3: 6, 5: 9 }, { 3: 6, 5: 9 }),
    west: every({ 3: 9 }, { 3: 9 }, { 3: 8, 5: 9 }, { 3: 8 }, { 3: 7, 5: 8 }) },
  blizzard: { east: every({ 60: 5, 80: 8 }, { 60: 5, 80: 8 }, { 60: 5, 80: 7 }, { 60: 5, 80: 7 }, { 60: 5, 80: 7 }),
    west: every({ 60: 3, 80: 5 }, { 60: 3, 80: 5 }, { 60: 3, 80: 4 }, { 60: 3, 80: 4 }, { 60: 3 }) }
};
WINTER_AHEAD.ice = { east: every({ 0.05: 4, 0.1: 7 }, { 0.05: 5, 0.1: 8 }, { 0.05: 5, 0.1: 8 }, { 0.05: 5, 0.1: 7 }, { 0.05: 5, 0.1: 7 }) };
WINTER_AHEAD.ice.west = WINTER_AHEAD.ice.east;
const tier = (row, v) => { const k = Object.keys(row || {}).map(Number).filter(x => v >= x).sort((a, b) => b - a)[0]; return k == null ? null : row[k]; };
const isAhead = () => state.day === "ahead";
const dayOf = d => new Date(d.date + "T12:00");
const shortDay = d => dayOf(d).toLocaleDateString([], { weekday: "short" });

function aheadAreas(d) {
  if (state.mode === "winter") return d.winter && d.winter.map(a => ({ ...a, chip: KIND[a.kind], level: a.peak }));
  return d.severe && d.severe.map(a => ({ ...a, chip: `SPC ${a.prob}% severe area`, level: a.prob }));
}
function aheadOdds(d, a) {
  if (state.mode === "winter") {
    const r = tier(WINTER_AHEAD[a.kind][a.lon < -104 ? "west" : "east"][d.lead], a.level), what = { snow: "6 or more inches of snow", ice: "a quarter inch of ice or more", blizzard: "blizzard or near-blizzard conditions" }[a.kind];
    const amount = a.kind === "snow" ? `The forecast blend peaks near ${Math.round(a.peak)} in. ` : a.kind === "ice" ? `The forecast blend peaks near ${a.peak.toFixed(2)} in of ice. ` : "";
    return amount + (r == null ? "Not tested enough yet." : `Areas like this had ${what} somewhere in or near them about ${r} of 10 times.`);
  }
  const r = tier(SEVERE_AHEAD[state.mode][d.lead], a.level), what = { tornado: "a tornado", hail: "large hail", wind: "damaging wind" }[state.mode];
  return r ? `Areas like this had ${what} reported somewhere in them on ${r[0]} of ${r[1]} past days. They are large, so most of the area sees nothing.` : "Not tested enough yet.";
}
// Road miles to the nearest edge of an area, so a big area that reaches you counts as close.
function edgeMiles(a) {
  if (!state.me) return 0;
  return Math.min(miles(state.me.lat, state.me.lon, a.lat, a.lon), ...a.shape.flat().map(p => miles(state.me.lat, state.me.lon, p[1], p[0]))) * 1.2;
}
function aheadDrive(a) {
  if (!state.me) return "";
  const m = miles(state.me.lat, state.me.lon, a.lat, a.lon), h = 0.25 + m * 0.0221;
  return `<dt>To the middle</dt><dd>About ${Math.round(m * 1.2).toLocaleString()} mi${h >= 2 ? `, up to ${Math.round(h)} hr` : ""}</dd>`;
}
function aheadPlan(d, a) {
  const far = state.me && miles(state.me.lat, state.me.lon, a.lat, a.lon) > 380;
  if (d.lead > 3) return ["watch", "Heads-up", "Nothing to do yet. Keep the day open and check back."];
  return far ? ["plan", "Start planning", "This is a long drive. Think about time off, a room and leaving tomorrow. A town and score show up tomorrow."]
    : ["plan", "Keep the day open", "A town and score show up tomorrow."];
}
function renderAhead() {
  const A = state.data.ahead, what = NAMES[state.mode];
  document.body.classList.add("ahead");
  if (!A) { $("list").innerHTML = `<div class="empty"><h2>Days 3 to 7 are not ready</h2><p>They fill in with the next update.</p></div>`; drawAhead([]); return; }
  const shown = [], quiet = [], missing = [], far = [];
  for (const d of A.days) {
    const every = aheadAreas(d), l = (every || []).map(a => ({ ...a, edge: edgeMiles(a) })).filter(a => a.edge <= state.range)
      .sort((a, b) => (state.me ? a.edge - b.edge : 0) || b.level - a.level);
    if (!every) missing.push(shortDay(d)); else if (l.length) shown.push({ d, l }); else (every.length ? far : quiet).push(shortDay(d));
  }
  const line = (l, t) => l.length ? `<p class="again"><b>${l.join(", ")}:</b> ${t}</p>` : "";
  $("list").innerHTML = shown.map(({ d, l }) => {
    const [act, word, text] = aheadPlan(d, l[0]);
    return `<article class="card"><h2>${dayOf(d).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })}</h2><p class="sub">Day ${d.lead}. ${d.lead === 3 ? "General area" : "Early look"}</p>
  <p class="do" data-act="${act}"><b>${word}</b> ${text}</p>${l.map(a => `<div class="area"><p class="kind">${esc(a.chip)}</p><h3>${esc(a.where[0].toUpperCase() + a.where.slice(1))}</h3>
  <p>${aheadOdds(d, a)}</p><dl>${aheadDrive(a)}</dl></div>`).join("")}</article>`;
  }).join("") + `<div class="empty"><h2>${shown.length ? "Other days" : `No ${what} areas ${state.range < 9999 && state.me ? "near you " : ""}on days 3 to 7`}</h2>${line(far, `only areas farther than ${Number(state.range).toLocaleString()} miles. Change the distance to see them.`)}${line(quiet, state.mode === "winter" ? "nothing stands out." : "no severe area from SPC.")}${line(missing, "outlook not available right now.")}
  <p>${state.mode === "winter" ? "From NOAA's National Blend of Models." : "SPC does not split tornado, hail and wind this far out, so all three tabs show the same areas."} These are areas, not targets.</p></div>`;
  drawAhead(shown);
  $("src").textContent = `Days 3 to 7 checked ${when(new Date(A.made))}.`;
  freshness();
  if (window.paintAlerts) paintAlerts();
}
function drawAhead(shown) {
  if (!state.map) return;
  let g = `<path class="land" d="${state.map.land}"/><path class="lines" d="${state.map.lines}"/>`, tags = "";
  const used = [];
  for (const { d, l } of [...shown].reverse()) for (const a of l) {
    g += `<path class="zone z${Math.min(d.lead, 5)}" d="${a.shape.map(r => "M" + r.map(p => xy(p[1], p[0]).map(v => v.toFixed(0)).join(",")).join("L") + "Z").join("")}"/>`;
    let [x, y] = xy(a.lat, a.lon);
    if (used.some(u => u[2] === d.lead && Math.hypot(u[0] - x, u[1] - y) < 110)) continue;   // one label per day and place
    while (used.some(u => Math.abs(u[0] - x) < 58 && Math.abs(u[1] - y) < 30)) y += 32;
    used.push([x, y, d.lead]);
    tags += `<text class="tag" x="${x.toFixed(0)}" y="${(y + 9).toFixed(0)}">${shortDay(d)}</text>`;
  }
  if (state.me) { const m = xy(state.me.lat, state.me.lon); tags += `<circle class="me" cx="${m[0]}" cy="${m[1]}" r="12"/>`; }
  $("map").innerHTML = g + tags;
}
