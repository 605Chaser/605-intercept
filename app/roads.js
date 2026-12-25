"use strict";
// Finds a real highway route on the phone itself, so your location never goes to a mapping company.
// Map: Natural Earth roads (public domain). Speeds were set from 2,500 real road routes and came within about 3%
// of drive time on another 2,500. It is for warnings along the way, not for turn-by-turn directions.
const MPH = [54.5, 52, 46.5, 43.8];
let roadNet, roadLoad;
function loadRoads() {
  roadLoad = roadLoad || fetch("roads.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(g => {
    const n = g.n.length / 2, la = new Float64Array(n), lo = new Float64Array(n), adj = Array.from({ length: n }, () => []);
    for (let i = 0, y = 0, x = 0; i < n; i++) { y += g.n[2 * i]; x += g.n[2 * i + 1]; la[i] = y / 100; lo[i] = x / 100; }
    g.e.forEach((e, i) => { adj[e[0]].push(i); adj[e[1]].push(i); });
    return roadNet = { la, lo, adj, e: g.e };
  }).catch(err => { roadLoad = null; throw err; });
  return roadLoad;
}
// Fastest highway route: { pts: [[lat, lon, miles from the start]], miles, hours }, or null when there is none.
function findRoute(a, b) {
  const { la, lo, adj, e } = roadNet, n = la.length;
  const close = p => {
    const best = [];
    for (let i = 0; i < n; i++) {
      if (Math.abs(la[i] - p.lat) > 1.2 || Math.abs(lo[i] - p.lon) > 1.6) continue;
      const d = miles(p.lat, p.lon, la[i], lo[i]) * 1.25;
      if (best.length < 4 || d < best[3][1]) { best.push([i, d]); best.sort((x, y) => x[1] - y[1]); if (best.length > 4) best.pop(); }
    }
    return best;
  };
  const from = close(a), to = close(b);
  if (!from.length || !to.length) return null;
  const T = new Float64Array(n).fill(Infinity), via = new Int32Array(n).fill(-1), done = new Uint8Array(n), heap = [];
  const push = (t, v) => { let i = heap.push([t, v]) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        let c = 2 * i + 1; if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[i][0] <= heap[c][0]) break;
        [heap[i], heap[c]] = [heap[c], heap[i]]; i = c;
      }
    }
    return top;
  };
  for (const [v, d] of from) { T[v] = d / 35; push(T[v], v); }
  const goal = new Map(to.map(([v, d]) => [v, d / 35]));
  let best = Infinity, end = -1;
  while (heap.length) {
    const [t, v] = pop();
    if (done[v]) continue;
    if (t >= best) break;
    done[v] = 1;
    if (goal.has(v) && t + goal.get(v) < best) { best = t + goal.get(v); end = v; }
    for (const i of adj[v]) {
      const x = e[i], u = x[0] === v ? x[1] : x[0], w = t + x[2] / 10 / MPH[x[3]];
      if (w < T[u]) { T[u] = w; via[u] = i; push(w, u); }
    }
  }
  if (end < 0) return null;
  const path = [[b.lat, b.lon]];
  let v = end;
  for (; via[v] >= 0;) {
    const x = e[via[v]], fwd = x[1] === v, mid = [];                 // walk back from the end
    let y = Math.round(la[x[0]] * 100), z = Math.round(lo[x[0]] * 100);
    for (let k = 4; k < x.length; k += 2) { y += x[k]; z += x[k + 1]; mid.push([y / 100, z / 100]); }
    path.push([la[v], lo[v]], ...(fwd ? mid.reverse() : mid));
    v = fwd ? x[0] : x[1];
  }
  path.push([la[v], lo[v]], [a.lat, a.lon]);
  path.reverse();
  let far = 0;
  const pts = path.map((p, i) => [p[0], p[1], far += i ? miles(path[i - 1][0], path[i - 1][1], p[0], p[1]) : 0]);
  return { pts, miles: far, hours: best };
}
// Evenly spaced points along a route.
function everyMiles(route, step) {
  const n = Math.max(1, Math.ceil(route.miles / step)), out = [];
  for (let i = 0, k = 1; i <= n; i++) {
    const at = route.miles * i / n;
    while (k < route.pts.length - 1 && route.pts[k][2] < at) k++;
    const a = route.pts[k - 1], b = route.pts[k], f = b[2] > a[2] ? Math.max(0, Math.min(1, (at - a[2]) / (b[2] - a[2]))) : 0;
    out.push([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), at]);
  }
  return out;
}
