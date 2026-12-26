// Where to be near a tornado-warned storm. TEST ONLY: it never says a place is safe.
// The rules came from replaying real warnings and tornado tracks from 2019 to 2025.
const MIN = 60000, RAD = Math.PI / 180, MPH = [54.5, 52, 46.5, 43.8];
const hav = (a, b, c, d) => { const x = (d - b) * 69.17 * Math.cos((a + c) / 2 * RAD), y = (c - a) * 69; return Math.sqrt(x * x + y * y); };
export const milesApart = hav;

// Miles to keep from where a storm should be. It grows with the minutes since its last known
// position, because storms turn and speed up, most often to the right of the expected path.
export const RULES = { front: 10, gf: .2, back: 2, gb: .03, right: 6, gr: .12, left: 8, look: 12, stay: 10, plan: [12, 18, 25, 35, 45, 60], early: 2, near: 130, apart: 12 };

/** Highway map with a point at least every 3 miles. */
export function buildRoads(g) {
  const la = [], lo = [], from = [], to = [], cost = []; let y = 0, x = 0;
  for (let i = 0; i < g.n.length; i += 2) { y += g.n[i]; x += g.n[i + 1]; la.push(y / 100); lo.push(x / 100); }
  for (const e of g.e) {
    const pts = [[la[e[0]], lo[e[0]]]]; let py = Math.round(la[e[0]] * 100), px = Math.round(lo[e[0]] * 100);
    for (let k = 4; k < e.length; k += 2) { py += e[k]; px += e[k + 1]; pts.push([py / 100, px / 100]); }
    pts.push([la[e[1]], lo[e[1]]]);
    const seg = pts.slice(1).map((p, i) => hav(...pts[i], ...p)), sum = seg.reduce((a, b) => a + b, 0) || 1, all = e[2] / 10 / MPH[e[3]] * 60;
    let last = e[0];
    seg.forEach((d, i) => { const n = Math.max(1, Math.ceil(d / 3)); for (let j = 1; j <= n; j++) {
      const end = i === seg.length - 1 && j === n; let id = e[1];
      if (!end) { id = la.length; la.push(pts[i][0] + (pts[i + 1][0] - pts[i][0]) * j / n); lo.push(pts[i][1] + (pts[i + 1][1] - pts[i][1]) * j / n); }
      const c = all * d / n / sum; from.push(last, id); to.push(id, last); cost.push(c, c); last = id; } });
  }
  const N = la.length, head = new Int32Array(N + 1), adj = new Int32Array(to.length), w = new Float32Array(to.length);
  for (const f of from) head[f + 1]++; for (let i = 0; i < N; i++) head[i + 1] += head[i];
  const at = head.slice(); from.forEach((f, i) => { const k = at[f]++; adj[k] = to[i]; w[k] = cost[i]; });
  const cells = new Map(); for (let i = 0; i < N; i++) { const k = Math.floor(la[i] * 4) * 10000 + Math.floor(lo[i] * 4); let c = cells.get(k); if (!c) cells.set(k, c = []); c.push(i); }
  return { la: Float64Array.from(la), lo: Float64Array.from(lo), head, adj, w, cells };
}
export function nearRoad(R, p, r = 12) {
  const o = [], a = Math.floor(p.lat * 4), b = Math.floor(p.lon * 4);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const n of R.cells.get((a + i) * 10000 + b + j) || []) { const d = hav(p.lat, p.lon, R.la[n], R.lo[n]); if (d <= r) o.push([n, d]); }
  return o.sort((x, y) => x[1] - y[1]);
}
/** Everywhere you could drive to within so many minutes, and how. */
export function reach(R, p, max) {
  const T = new Map(), prev = new Map(), done = [], heap = [], seen = new Set();
  const push = (t, v) => { let i = heap.push([t, v]) - 1; while (i) { const q = (i - 1) >> 1; if (heap[q][0] <= heap[i][0]) break; [heap[q], heap[i]] = [heap[i], heap[q]]; i = q; } };
  const pop = () => { const top = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; for (let i = 0; ;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[i], heap[c]] = [heap[c], heap[i]]; i = c; } } return top; };
  for (const [n, d] of nearRoad(R, p).slice(0, 4)) { const t = d * 1.25 / 35 * 60; T.set(n, t); prev.set(n, -1); push(t, n); }
  while (heap.length) { const [t, v] = pop(); if (seen.has(v)) continue; if (t > max) break; seen.add(v); done.push(v);
    for (let k = R.head[v]; k < R.head[v + 1]; k++) { const u = R.adj[k], c = t + R.w[k]; if (c < (T.get(u) ?? 1e9)) { T.set(u, c); prev.set(u, v); push(c, u); } } }
  return { done, T, prev };
}
export function pathTo(R, reached, p, n) {
  const c = []; for (let v = n; v !== -1; v = reached.prev.get(v)) c.push([reached.T.get(v), R.la[v], R.lo[v]]);
  c.push([0, p.lat, p.lon]); c.reverse(); let mi = 0; for (let i = 1; i < c.length; i++) mi += hav(c[i - 1][1], c[i - 1][2], c[i][1], c[i][2]);
  return { pts: c, min: c.at(-1)[0], mi, end: { lat: c.at(-1)[1], lon: c.at(-1)[2] } };
}
export const stay = p => ({ pts: [[0, p.lat, p.lon]], min: 0, mi: 0, end: p });
export function along(route, m) {
  const p = route.pts; if (m >= route.min) return { lat: p.at(-1)[1], lon: p.at(-1)[2] };
  let a = 0, b = p.length - 1; while (b - a > 1) { const k = (a + b) >> 1; if (p[k][0] <= m) a = k; else b = k; }
  const f = p[b][0] > p[a][0] ? (m - p[a][0]) / (p[b][0] - p[a][0]) : 0; return { lat: p[a][1] + (p[b][1] - p[a][1]) * f, lon: p[a][2] + (p[b][2] - p[a][2]) * f };
}

/** "2026-05-21T20:36:00-00:00...storm...239DEG...41KT...41.93,-94.91" -> storm positions and motion. */
export function readMotion(text) {
  const m = String(Array.isArray(text) ? text[0] : text || "").match(/^(.+?)\.\.\.(.*?)\.\.\.(\d{1,3})DEG\.\.\.(\d{1,3})KT\.\.\.(.+)$/i); if (!m) return null;
  const fix = Date.parse(m[1]), pts = m[5].trim().split(/\s+/).map(p => p.split(",").map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180);
  return pts.length && Number.isFinite(fix) ? { fix, deg: +m[3], kt: +m[4], pts } : null;
}
/** Where a storm should be at a time. */
export function stormAt(s, t) {
  const d = s.kt * 1.15078 * (t - s.fix) / 3600000, h = (s.deg + 180) * RAD, lat = s.lat + d * Math.cos(h) / 69;
  return { lat, lon: s.lon + d * Math.sin(h) / (69.17 * Math.cos((s.lat + lat) / 2 * RAD)) };
}
/** Miles to spare: below zero is too close. ahead/right are miles in front of and right of the storm. */
export function room(P, s, t, p) {
  const c = stormAt(s, t), x = (p.lon - c.lon) * 69.17 * Math.cos(c.lat * RAD), y = (p.lat - c.lat) * 69, h = (s.deg + 180) * RAD;
  const ahead = x * Math.sin(h) + y * Math.cos(h), right = x * Math.cos(h) - y * Math.sin(h), L = Math.max(0, (t - s.fix) / MIN);
  const A = ahead > 0 ? P.front + P.gf * L : P.back + P.gb * L, C = (right > 0 ? P.right : P.left) + P.gr * L;
  return { spare: (Math.hypot(ahead / A, right / C) - 1) * Math.min(A, C), ahead, right, dist: Math.hypot(x, y) };
}
/** The least room along a drive and while parked, and which storm and minute. */
export function leastRoom(P, storms, route, t, used, until) {
  let w = { spare: 99 }; for (const s of storms) for (let m = 0; m <= until; m += 3) { const v = room(P, s, t + m * MIN, along(route, m + used)); if (v.spare < w.spare) { w = { ...v, storm: s, min: m }; if (w.spare < -6) return w; } }
  return w;
}
/** Closest warned point of each storm, nearest storm first. */
export function nearStorms(list, p, t, P = RULES) {
  const o = []; for (const w of list) { let b = null, bd = 1e9; for (const q of w.pts) { const c = stormAt({ ...w, lat: q[0], lon: q[1] }, t), d = hav(p.lat, p.lon, c.lat, c.lon); if (d < bd) { bd = d; b = q; } } if (bd < P.near) o.push({ ...w, lat: b[0], lon: b[1], d: bd }); }
  return o.sort((a, b) => a.d - b.d);
}

/**
 * One look at the situation. plan is what this returned last time (or null).
 * Returns { act: "clear" | "hold" | "view" | "move" | "none", route, start, view, storm, spare }.
 */
export function advise(R, list, p, t, plan, P = RULES) {
  const storms = nearStorms(list, p, t, P); if (!storms.length) return { act: "clear", storms };
  const used = plan?.route ? (t - plan.start) / MIN : 0, left = plan?.route ? Math.max(0, plan.route.min - used) : 0;
  const here = leastRoom(P, storms, stay(p), t, 0, P.look); here.near = storms[0].d;
  const now = plan?.route && left > 0 ? leastRoom(P, storms, plan.route, t, used, Math.max(P.look, left + 5)) : here;
  if (plan?.route && now.spare >= 0 && (left > 0 || (plan.act === "view" && t < plan.view))) return { ...plan, storms, spare: now.spare, left, here };
  const got = reach(R, p, 58); let best = null;
  // With a warned storm already this close, don't set up for another look: new storms often form beside it.
  if (here.near >= P.apart) for (const s of storms.slice(0, 4)) for (const h of P.plan) {
    if (best && h >= best.h) break;
    const at = t + h * MIN, c = [];
    for (const n of got.done) { const m = got.T.get(n); if (m > h - P.early) continue; const q = { lat: R.la[n], lon: R.lo[n] }, v = room(P, s, at, q); if (v.spare > .3 && v.spare < 7 && v.right > 0 && v.ahead > -10 && v.ahead < 8) c.push([v.spare + m * .03, n]); }
    c.sort((a, b) => a[0] - b[0]);
    for (const [, n] of c.slice(0, 8)) { const route = pathTo(R, got, p, n), w = leastRoom(P, storms, route, t, 0, h + P.stay); if (w.spare >= 0) { best = { h, route, storm: s, spare: w.spare }; break; } }
  }
  if (best) return { act: "view", route: best.route, start: t, view: t + best.h * MIN, storm: best.storm, storms, spare: best.spare, left: best.route.min, here };
  if (now.spare < 0) {
    let e = null; const cells = new Set();
    for (const n of got.done) { const m = got.T.get(n); if (m < 3 || m > 30) continue; const k = Math.round(R.la[n] * 25) * 1e5 + Math.round(R.lo[n] * 20); if (cells.has(k)) continue; cells.add(k);
      const route = pathTo(R, got, p, n), w = leastRoom(P, storms, route, t, 0, Math.max(P.look, route.min + 8)); if (!e || w.spare - route.min * .04 > e.v) e = { v: w.spare - route.min * .04, spare: w.spare, route }; }
    if (e && e.spare > here.spare + .5) return { act: "move", route: e.route, start: t, view: 0, storm: now.storm, storms, spare: e.spare, left: e.route.min, here };
    return { act: "move", route: null, start: t, view: 0, storm: now.storm, storms, spare: now.spare, here };
  }
  return { act: "none", route: null, storms, storm: storms[0], spare: here.spare, here };
}
