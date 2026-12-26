// The View spot card and map drawing. TEST ONLY. The rules are in radar-spot.js.
// It never says a place is safe, and it shows nothing at all when its information is old.
import { advise, along, buildRoads, milesApart, readMotion, room, stormAt, RULES } from "./radar-spot.js?r=18";

const MIN = 60000, RAD = Math.PI / 180, WAY = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
const way = (a, b) => WAY[Math.round(((Math.atan2((b.lon - a.lon) * Math.cos(a.lat * RAD), b.lat - a.lat) / RAD + 360) % 360) / 45) % 8];
const miles = d => d < 1 ? "under 1 mi" : `${Math.round(d)} mi`, time = t => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dist = (a, b) => milesApart(a.lat, a.lon, b.lat, b.lon);
export const OLD_WARN = 3 * MIN, OLD_FIX = 1.5 * MIN;

let roads; export const getRoads = () => roads = roads || fetch("roads.json").then(r => { if (!r.ok) throw 0; return r.json(); }).then(buildRoads).catch(e => { roads = null; throw e; });
let past; export const getPast = () => past = past || fetch("practice-storms.json?r=15").then(r => { if (!r.ok) throw 0; return r.json(); }).catch(e => { past = null; throw e; });

/** Live tornado warnings in the form the rules need. unknown: warned areas with no storm track. */
export function liveStorms(features, now) {
  const last = new Map(), storms = [], unknown = [];
  for (const f of features) {
    const p = f.properties; if (p.event !== "Tornado Warning" || p.messageType === "Cancel" || Date.parse(p.ends || p.expires) < now) continue;
    const v = String(p.parameters?.VTEC?.[0] || "").match(/\.(NEW|CON|EXT|EXA|EXB|COR|CAN|EXP|UPG)\.(\w{4})\.TO\.W\.(\d{4})/), id = v ? v[2] + v[3] : p.id || f.id, sent = Date.parse(p.sent) || 0;
    if (!last.has(id) || last.get(id).sent < sent) last.set(id, { id, sent, act: v?.[1], f });
  }
  for (const { id, act, f } of last.values()) {
    if (act === "CAN" || act === "EXP") continue;
    const m = readMotion(f.properties.parameters?.eventMotionDescription), r = (f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.coordinates[0])[0];
    if (m && now - m.fix < 60 * MIN) storms.push({ id, ...m }); else unknown.push({ lat: r[0][1], lon: r[0][0] });
  }
  return { storms, unknown };
}

/** Match the plan to where the phone really is. Off the planned road by over 1.5 miles: start over. */
export function catchUp(plan, p, t) {
  if (!plan?.route) return plan;
  let best = [1e9, 0]; const c = plan.route.pts;
  if (c.length === 1) best = [milesApart(p.lat, p.lon, c[0][1], c[0][2]), 0];
  for (let i = 1; i < c.length; i++) {
    const k = Math.cos(p.lat * RAD), ax = (c[i - 1][2] - p.lon) * k, ay = c[i - 1][1] - p.lat, bx = (c[i][2] - p.lon) * k, by = c[i][1] - p.lat, dx = bx - ax, dy = by - ay;
    const f = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(ax + dx * f, ay + dy * f) * 69;
    if (d < best[0] - .05) best = [d, c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f];
  }
  return best[0] > 1.5 ? null : { ...plan, start: t - best[1] * MIN };
}

/** Words for the card. */
export function words(a, p, t) {
  const s = a.storms?.[0], near = s && stormAt(s, t), storm = near ? `Nearest tornado-warned storm: ${miles(dist(p, near))} ${way(p, near)}.` : "";
  if (a.act === "clear") return ["clear", "No tornado-warned storms close by", `None within ${RULES.near} miles.`];
  if (a.act === "none" && near && dist(p, near) < 6) return ["move", "Too close to this storm", `No good spot here. Get farther away, or into a sturdy building. ${storm}`];
  if (a.act === "none" && near && dist(p, near) < RULES.apart && room(RULES, s, t, p).ahead > 0) return ["none", "This storm is still coming", `${storm} Have your way out ready. New storms can form right beside it.`];
  if (a.act === "none" && near && dist(p, near) < RULES.apart) return ["none", "Let this storm go", `${storm} Don't follow it. New storms can form right beside it.`];
  if (a.act === "none") return ["none", "No good spot", `${storm} Keep your distance.`];
  if (a.act === "move") return a.route ? ["move", `Move now: ${miles(a.route.mi)} ${way(p, a.route.end)}`, `You could end up too close where you are. ${storm}`]
    : ["move", "Move now", `No highway found that keeps enough distance. If the storm is close, get into a sturdy building. ${storm}`];
  const end = a.route.end, look = way(end, stormAt(a.storm, a.view)), there = dist(p, end) < 1, go = Math.max(1, Math.round(a.left));
  return ["view", there ? "You're at the view spot" : `View spot: ${miles(dist(p, end))} ${way(p, end)}`, `${there ? "" : `About ${go} min on the blue line. `}Look ${look} about ${time(a.view)}. ${storm}`];
}

/** Strongest echo on the next 20 minutes of the drive and at the spot. look(lat, lon) gives dBZ or null. */
export function worstEcho(a, t, look) {
  let w = 0; if (!a?.route) return w; const u = Math.max(0, (t - a.start) / MIN), end = Math.min(a.route.min, u + 20);
  for (let m = u + 1; m <= end; m += 1) { const q = along(a.route, m); w = Math.max(w, look(q.lat, q.lon) ?? 0); }
  return w;
}
/** Map shapes: the area to stay out of now, the drive, the spot, and in practice you and the real tornadoes. */
export function shapes(a, p, t, extra = {}) {
  const o = [], add = (kind, type, coordinates) => o.push({ type: "Feature", properties: { kind }, geometry: { type, coordinates } });
  for (const s of a?.storms || []) {
    const c = stormAt(s, t), h = (s.deg + 180) * RAD, L = Math.max(0, (t - s.fix) / MIN), ring = [];
    for (let i = 0; i <= 48; i++) {
      const g = i / 48 * 2 * Math.PI, A = Math.cos(g) > 0 ? RULES.front + RULES.gf * L : RULES.back + RULES.gb * L, C = (Math.sin(g) > 0 ? RULES.right : RULES.left) + RULES.gr * L, f = A * Math.cos(g), r = C * Math.sin(g);
      ring.push([c.lon + (f * Math.sin(h) + r * Math.cos(h)) / (69.17 * Math.cos(c.lat * RAD)), c.lat + (f * Math.cos(h) - r * Math.sin(h)) / 69]);
    }
    ring[48] = ring[0]; add("close", "Polygon", [ring]);
  }
  if (a?.route && a.route.pts.length > 1) add("route", "LineString", a.route.pts.map(q => [q[2], q[1]]));
  if (a?.route) add(a.act === "move" ? "away" : "spot", "Point", [a.route.end.lon, a.route.end.lat]);
  for (const T of extra.tor || []) { if (T[0] > t) continue; const f = Math.min(1, Math.max(0, (t - T[0]) / (T[1] - T[0] || 1))), e = [T[3] + (T[5] - T[3]) * f, T[2] + (T[4] - T[2]) * f]; add("track", "LineString", [[T[3], T[2]], e]); if (t <= T[1] + MIN) add("tornado", "Point", e); }
  if (extra.you) add("you", "Point", [p.lon, p.lat]);
  return { type: "FeatureCollection", features: o };
}
export const LAYERS = [
  { id: "spot-close", type: "fill", filter: ["==", ["get", "kind"], "close"], paint: { "fill-color": "#ff3b3b", "fill-opacity": .06 } },
  { id: "spot-close-edge", type: "line", filter: ["==", ["get", "kind"], "close"], paint: { "line-color": "#ff6b6b", "line-width": 2, "line-dasharray": [3, 2] } },
  { id: "spot-track", type: "line", filter: ["==", ["get", "kind"], "track"], paint: { "line-color": "#ff4fd8", "line-width": 4 } },
  { id: "spot-route-edge", type: "line", filter: ["==", ["get", "kind"], "route"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 8 } },
  { id: "spot-route", type: "line", filter: ["==", ["get", "kind"], "route"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1f6fff", "line-width": 5 } },
  { id: "spot-dot", type: "circle", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": ["match", ["get", "kind"], "tornado", 9, 10], "circle-color": ["match", ["get", "kind"], "spot", "#e8b723", "away", "#ff7a1a", "tornado", "#ff4fd8", "#2d8cff"], "circle-stroke-color": "#fff", "circle-stroke-width": 3 } }
];

const lastWord = (P, t) => { const m = new Map(); for (const w of P.warn) if (w.t <= t) m.set(w.id, w); return [...m.values()].filter(w => w.exp >= t && w.act !== "CAN" && w.act !== "EXP"); };
/** Tornado warnings as they stood at a time in a past storm. */
export const boxes = (P, t) => lastWord(P, t).filter(w => w.poly?.length > 2).map(w => ({ type: "Feature", properties: { event: "Tornado Warning" }, geometry: { type: "Polygon", coordinates: [[...w.poly, w.poly[0]]] } }));
/** Replays a past storm from a starting place, two minutes at a time, as if the advice were followed. */
export function replay(R, P, from) {
  const steps = [], known = t => lastWord(P, t - MIN).filter(w => w.exp >= t);
  let p = from, plan = null;
  for (let t = P.from; t <= P.to; t += 2 * MIN) { plan = advise(R, known(t), p, t, plan); steps.push({ t, p, plan }); p = plan.route ? along(plan.route, (t + 2 * MIN - plan.start) / MIN) : p; }
  return steps;
}
export function replayAt(steps, t) { let s = steps[0]; for (const x of steps) if (x.t <= t) s = x; return { ...s, p: s.plan.route ? along(s.plan.route, (Math.max(s.t, t) - s.plan.start) / MIN) : s.p }; }
/** Miles to the nearest tornado that was really on the ground then. */
export function realTornado(tor, p, t) {
  let b = null; for (const T of tor) { if (t < T[0] - MIN || t > T[1] + MIN) continue; const f = Math.min(1, Math.max(0, (t - T[0]) / (T[1] - T[0] || 1))), d = Math.max(0, milesApart(p.lat, p.lon, T[2] + (T[4] - T[2]) * f, T[3] + (T[5] - T[3]) * f) - (T[7] || 0) / 3520); if (b == null || d < b) b = d; }
  return b;
}
export { advise };
