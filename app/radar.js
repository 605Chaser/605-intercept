// 605 radar test. NOAA's public radar files, drawn on the phone. Not part of the
// live app yet: it has to hold up next to other radar apps first.
import { SITES } from "./radar-sites.js";
import { read } from "./radar-decode.js";
import { radarLayer } from "./radar-gl.js?r=5";

const $ = id => document.getElementById(id), BUCKET = "https://unidata-nexrad-level3.s3.amazonaws.com/", FRAMES = 10, CHECK = 15000, KT = 1.943844;
const PAST = [
  { id: "greenfield", name: "Greenfield, IA tornado, May 21, 2024", site: "DMX", end: "2024-05-21T20:42:00Z", at: [-94.46, 41.3], zoom: 9.2 },
  { id: "rolling", name: "Rolling Fork, MS tornado, Mar 24, 2023", site: "DGX", end: "2023-03-25T01:10:00Z", at: [-90.88, 32.9], zoom: 9.2 },
  { id: "derecho", name: "South Dakota derecho, May 12, 2022", site: "FSD", end: "2022-05-12T22:32:00Z", at: [-96.9, 43.7], zoom: 7.6 }
];
// Colour stops: value, red, green, blue, strength.
const VIEW = {
  N0B: { mul: 1, unit: "dBZ", ticks: [[5, "5"], [20, "20"], [35, "35"], [50, "50"], [65, "65"], [75, "75 dBZ"]], lo: 5, hi: 75, smooth: true,
stops: [[5, 80, 100, 125, 0], [10, 85, 115, 150, .55], [18, 60, 140, 215, .9], [20, 50, 170, 225, 1], [25, 40, 200, 110, 1], [30, 22, 160, 50, 1], [34.5, 12, 115, 32, 1], [35, 255, 240, 50, 1], [42, 245, 185, 25, 1], [49.5, 240, 120, 15, 1], [50, 245, 45, 30, 1], [59.5, 150, 8, 18, 1], [60, 175, 20, 80, 1], [65, 240, 70, 225, 1], [70, 160, 80, 230, 1], [75, 255, 255, 255, 1]] },
  N0G: { mul: KT, unit: "kt", ticks: [[-120, "Toward 120"], [-60, "60"], [0, "0"], [60, "60"], [120, "120 kt away"]], lo: -120, hi: 120, smooth: false,
    stops: [[-120, 240, 170, 255, 1], [-90, 120, 90, 255, 1], [-64, 60, 225, 255, 1], [-50, 60, 255, 140, 1], [-20, 14, 150, 50, 1], [-3, 70, 96, 76, .85], [0, 105, 105, 105, .8], [3, 100, 74, 72, .85], [20, 160, 22, 22, 1], [50, 255, 60, 50, 1], [64, 255, 170, 40, 1], [90, 255, 245, 110, 1], [120, 255, 255, 255, 1]] },
  N0C: { mul: 1, unit: "", ticks: [[.2, "0.2"], [.5, "0.5"], [.8, "0.8"], [.95, "0.95"], [1.05, "1.05"]], lo: .2, hi: 1.05, smooth: false,
    stops: [[.2, 20, 20, 90, .8], [.5, 40, 90, 220, 1], [.7, 60, 200, 230, 1], [.8, 70, 210, 90, 1], [.88, 245, 225, 60, 1], [.94, 240, 130, 30, 1], [.97, 180, 30, 40, 1], [1, 110, 20, 60, 1], [1.05, 220, 200, 215, 1]] }
};
const WARN = { "Tornado Warning": "#ff2a2a", "Severe Thunderstorm Warning": "#ffd21f", "Flash Flood Warning": "#23d160", "Snow Squall Warning": "#5fb8ff" };

const store = { get(k, d) { try { return localStorage.getItem("radar-" + k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem("radar-" + k, v); } catch { /* private mode */ } } };
const q = new URLSearchParams(location.search);
let prod = VIEW[q.get("p")] ? q.get("p") : "N0B", past = PAST.find(x => x.id === q.get("storm")) || null, auto = store.get("site", "auto") === "auto", site = auto ? "FSD" : store.get("site");
if (!SITES.some(s => s[0] === site)) site = "FSD";
let base = store.get("map", "dark"), frames = [], at = 0, playing = null, run = 0, me = null, failed = null, warnFail = false, warnings = [];

/* ---- decoding, off the main thread ---- */
const worker = new Worker("radar-decode.js", { type: "module" }), waiting = new Map(); let nextId = 0;
worker.onmessage = e => { const w = waiting.get(e.data.id); waiting.delete(e.data.id); e.data.error ? w?.no(new Error(e.data.error)) : w?.ok(e.data.d); };
worker.onerror = () => { for (const w of waiting.values()) w.no(new Error("radar reader stopped")); waiting.clear(); };
const decodeAway = buf => new Promise((ok, no) => { waiting.set(++nextId, { ok, no }); worker.postMessage({ id: nextId, buf }, [buf]); });

/* ---- NOAA files ---- */
const stamp = ms => new Date(ms).toISOString().slice(0, 19).replace(/[-T:]/g, "_");
const keyTime = k => { const m = k.match(/_(\d{4})_(\d\d)_(\d\d)_(\d\d)_(\d\d)_(\d\d)$/); return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : NaN; };
async function list(after, end) {
  const r = await fetch(`${BUCKET}?list-type=2&max-keys=100&prefix=${site}_${prod}_&start-after=${after}`, { cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error("list " + r.status);
  return [...(await r.text()).matchAll(/<Key>([^<]+)<\/Key>\s*<LastModified>([^<]+)</g)].map(m => ({ key: m[1], t: keyTime(m[1]), posted: Date.parse(m[2]) })).filter(f => f.t && (!end || f.t <= end));
}
async function load(f, id) {
  const r = await fetch(BUCKET + f.key, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error("scan " + r.status);
  const buf = await r.arrayBuffer(); f.kb = Math.round(buf.byteLength / 1024); const d = await decodeAway(buf);
  if (id === run) f.d = d;
}

/* ---- map ---- */
if (!document.createElement("canvas").getContext("webgl2")) { $("time").textContent = "No radar"; $("banner").hidden = false; $("banner").textContent = "This browser can't draw the radar. Update the phone or try Safari or Chrome."; throw new Error("no WebGL2"); }
const map = new maplibregl.Map({ container: "map", style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#0b0d10" } }] }, center: past?.at || [-96.73, 43.59], zoom: past?.zoom || 6.6, minZoom: 3, maxZoom: 15,
  dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: { compact: true, customAttribution: "Radar: NOAA NEXRAD data, drawn by 605 Chaser" } });
map.touchZoomRotate.disableRotation(); map.keyboard.disableRotation?.();
const layer = radarLayer();
const lut = p => { const { stops, mul } = VIEW[p]; return d => { const o = new Uint8Array(1024);
  for (let i = 2; i < 256; i++) { const v = (d.lo + i * d.step) * mul; if (v < stops[0][0] && p !== "N0G") continue; let k = 1; while (k < stops.length - 1 && v > stops[k][0]) k++;
    const a = stops[k - 1], b = stops[k], f = Math.min(1, Math.max(0, (v - a[0]) / (b[0] - a[0]))); for (let c = 0; c < 4; c++) o[i * 4 + c] = Math.round((a[c + 1] + (b[c + 1] - a[c + 1]) * f) * (c === 3 ? 255 : 1)); }
  if (p === "N0G") o.set([88, 40, 120, 150], 4);          // range folded: the radar couldn't tell
  return o; }; };

const fc = l => ({ type: "FeatureCollection", features: l });
const drawWarnings = () => map.getSource("warn")?.setData(fc(past ? [] : warnings));
function addLayers() {
  if (!map.getSource("warn")) map.addSource("warn", { type: "geojson", data: fc([]) });
  const under = map.getStyle().layers.find(l => l.id === "county" || l.type === "symbol")?.id;
  if (!map.getLayer("radar")) map.addLayer(layer, under);
  const col = ["match", ["get", "event"], ...Object.entries(WARN).flat(), "#fff"];
  if (!map.getLayer("warn-edge")) { map.addLayer({ id: "warn-edge", type: "line", source: "warn", paint: { "line-color": "#000", "line-width": 5 } }); map.addLayer({ id: "warn", type: "line", source: "warn", paint: { "line-color": col, "line-width": 3 } }); }
  drawWarnings(); draw();
}
map.on("style.load", () => { addLayers(); fillMap(); });
setTimeout(() => document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"), 6000);  // folds into the (i) button
// Towns and far-out highways come from the app's own files.
let mapData;
function fillMap() {
  if (!map.getSource("towns")) return;
  const get = u => fetch(u).then(r => { if (!r.ok) throw new Error(u); return r.json(); });
  mapData = mapData || Promise.all([
    get("places.json").then(l => fc(l.filter(p => !/[(]/.test(p[0])).map((p, i) => ({ type: "Feature", properties: { n: p[0], pop: p[4], i }, geometry: { type: "Point", coordinates: [p[3], p[2]] } })))),
    get("roads.json").then(g => {
      const xy = []; let y = 0, x = 0; for (let i = 0; i < g.n.length; i += 2) { y += g.n[i]; x += g.n[i + 1]; xy.push([x / 100, y / 100]); }
      const by = [[], [], []];
      for (const e of g.e) { const l = [xy[e[0]]]; let [px, py] = l[0]; for (let i = 4; i < e.length; i += 2) { py += e[i] / 100; px += e[i + 1] / 100; l.push([px, py]); } l.push(xy[e[1]]); by[Math.min(e[3], 2)].push(l); }
      return fc(by.map((c, k) => ({ type: "Feature", properties: { k }, geometry: { type: "MultiLineString", coordinates: c } })));
    })]);
  mapData.then(([t, r]) => { map.getSource("towns")?.setData(t); map.getSource("far")?.setData(r); }).catch(e => { mapData = null; console.warn(e.message); });
}
const USGS = { version: 8, sources: { b: { type: "raster", tiles: ["https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}"], tileSize: 256, maxzoom: 16, attribution: "USGS The National Map" } }, layers: [{ id: "b", type: "raster", source: "b", paint: { "raster-brightness-max": .55, "raster-saturation": -.6 } }] };
fetch("https://tiles.openfreemap.org/styles/dark", { signal: AbortSignal.timeout(8000) }).then(r => { if (!r.ok) throw 0; return r.json(); }).then(s => {
  s.layers = s.layers.filter(l => !(l["source-layer"] === "transportation" && l.type === "line") && !/^(place_(other|suburb|village|town|city|city_large)|highway_name)/.test(l.id) && !/^aeroway/.test(l.id));
  const at = s.layers.findIndex(l => l.type === "symbol"), edge = s.layers.find(l => l.id === "boundary_state");
  if (edge) edge.paint = { ...edge.paint, "line-color": "#8b97a5", "line-opacity": .8 };
  const road = (id, src, layer, filter, color, width, min, max) => ({ id, type: "line", source: src, ...(layer && { "source-layer": layer }), filter, minzoom: min, maxzoom: max, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": ["interpolate", ["linear"], ["zoom"], ...width] } });
  const cls = (...c) => ["match", ["get", "class"], c, true, false], T = "transportation", M = "openmaptiles";
  s.sources.sat = { type: "raster", tiles: ["https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}"], tileSize: 256, maxzoom: 16, attribution: "Satellite: USGS" };
  s.sources.far = { type: "geojson", data: fc([]) }; s.sources.towns = { type: "geojson", data: fc([]) };
  s.layers.splice(at < 0 ? s.layers.length : at, 0,
    // Zoomed out, the street map only has freeways, so the app's own highway map fills in.
    { id: "sat", type: "raster", source: "sat", layout: { visibility: base === "sat" ? "visible" : "none" }, paint: { "raster-brightness-max": .62, "raster-saturation": -.15 } },
    { id: "county", type: "line", source: M, "source-layer": "boundary", minzoom: 6.5, filter: ["==", ["get", "admin_level"], 6], paint: { "line-color": "#5d6875", "line-width": ["interpolate", ["linear"], ["zoom"], 7, .6, 11, 1.4], "line-opacity": .8 } },
    road("far-minor", "far", null, [">=", ["get", "k"], 2], "#55606c", [5, .3, 7, 1], 5.5, 7), road("far-us", "far", null, ["==", ["get", "k"], 1], "#8793a0", [4, .4, 7, 1.3], 4, 7), road("far-fwy", "far", null, ["==", ["get", "k"], 0], "#d3dae2", [3, .8, 7, 2.2], 3, 7),
    road("near-local", M, T, cls("minor", "service", "track"), "#3d4650", [11, .5, 14, 2], 11, 24), road("near-minor", M, T, cls("secondary", "tertiary"), "#66717d", [8, .8, 11, 1.6, 14, 3], 8, 24),
    road("near-us", M, T, cls("primary", "trunk"), "#98a4b1", [7, 1.3, 11, 2.4, 14, 4], 7, 24), road("near-fwy", M, T, cls("motorway"), "#d3dae2", [7, 2.2, 11, 3.4, 14, 5], 7, 24));
  const halo = { "text-color": "#fff", "text-halo-color": "#0b0d10", "text-halo-width": 1.8 }, font = ["Noto Sans Bold"], ref = ["to-string", ["get", "ref"]], net = ["to-string", ["get", "network"]];
  s.layers = s.layers.filter(l => l.type !== "symbol" || /state|water/.test(l.id));
  s.layers.push({ id: "road-number", type: "symbol", source: M, "source-layer": "transportation_name", minzoom: 7, filter: cls("motorway", "trunk", "primary"),
    layout: { "symbol-placement": "line", "symbol-spacing": 260, "text-rotation-alignment": "viewport", "text-size": 12, "text-font": font, "text-padding": 6,
      "text-field": ["case", ["==", ref, ""], "", ["in", ";", ref], ["slice", ref, 0, ["index-of", ";", ref]], ["in", " ", ref], ref, ["==", net, "us-interstate"], ["concat", "I-", ref], ["==", net, "us-highway"], ["concat", "US ", ref], ref] }, paint: { ...halo, "text-color": "#ffe08a" } },
    { id: "places", type: "symbol", source: M, "source-layer": "place", minzoom: 10, filter: cls("city", "town", "village", "hamlet"),
      layout: { "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]], "text-font": font, "symbol-sort-key": ["get", "rank"], "text-size": ["match", ["get", "class"], "city", 20, "town", 17, 13], "text-padding": 3 }, paint: halo },
    { id: "towns", type: "symbol", source: "towns", maxzoom: 10, filter: [">=", ["get", "pop"], ["step", ["zoom"], 50000, 5, 15000, 6, 4000, 7, 900, 8, 250, 9, 0]],
      layout: { "text-field": ["get", "n"], "text-font": font, "symbol-sort-key": ["get", "i"], "text-size": ["interpolate", ["linear"], ["zoom"], 5, ["case", [">", ["get", "pop"], 100000], 15, 12], 10, ["case", [">", ["get", "pop"], 20000], 20, 15]], "text-padding": ["interpolate", ["linear"], ["zoom"], 5, 12, 9, 3] }, paint: halo });
  map.setStyle(s, { diff: false }); }).catch(() => map.setStyle(USGS, { diff: false }));

map.on("click", e => {
  const f = frames[at], v = f?.d && read(f.d, e.lngLat.lat, e.lngLat.lng), w = map.getLayer("warn") ? warnings.filter(x => !past && inside(e.lngLat, x)) : [];
  if (!v && !w.length) return;
  let s = !v ? "" : v.raw === 1 ? "Range folded" : v.value == null ? "No echo" : prod === "N0G" ? `${Math.abs(v.value * KT).toFixed(0)} kt ${v.value < 0 ? "toward" : "away from"} radar` : prod === "N0C" ? `CC ${v.value.toFixed(2)}` : `${v.value.toFixed(1)} dBZ`;
  const box = document.createElement("div"), b = document.createElement("b"); b.textContent = s; box.append(b);
  if (v) { const h = v.km * 1000 * Math.sin((f.d.tilt * Math.PI) / 180) + (v.km * 1000) ** 2 / (2 * 1.21 * 6371000); const p = document.createElement("div"); p.textContent = `${Math.round(v.km * .6214)} mi from radar, beam about ${(Math.round(h * 3.2808 / 100) * 100).toLocaleString()} ft up`; box.append(p); }
  for (const x of w) { const p = document.createElement("div"); p.textContent = x.properties.event; box.append(p); }
  new maplibregl.Popup({ closeButton: false, offset: 8 }).setLngLat(e.lngLat).setDOMContent(box).addTo(map);
});
const inside = (p, f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).some(([r]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > p.lat !== r[j][1] > p.lat && p.lng < ((r[j][0] - r[i][0]) * (p.lat - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; });

/* ---- what is on screen ---- */
const clock = ms => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const ago = s => s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s ago` : `over ${Math.floor(s / 3600)} h ago`;
let colored = "";
function draw() {
  const f = frames[at]; layer.show(f?.key, f?.d);
  if (f?.d) { const k = prod + f.d.lo + f.d.step; if (k !== colored) { colored = k; layer.colors(lut(prod)(f.d)); } }
  status();
}
function status() {
  const f = frames[at], newest = frames.at(-1), behind = newest ? (Date.now() - newest.t) / 1000 : 0, old = !past && newest && behind > 900;
  $("time").textContent = f ? clock(f.t) : failed ? "No radar" : "Loading";
  $("age").textContent = f ? past ? new Date(f.t).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : ago(Math.max(0, Math.round((Date.now() - f.t) / 1000))) : "";
  document.querySelector(".scan").classList.toggle("old", !!old);
  $("slide").max = Math.max(0, frames.length - 1); $("slide").value = at; $("nth").textContent = frames.length ? `${at + 1} of ${frames.length}` : "";
  const name = SITES.find(s => s[0] === site)[1];
  const say = failed ? `${failed} Trying again.` : old ? `This radar is ${Math.round(behind / 60)} minutes old. It may be down. Try another radar.` : warnFail && !past ? "Warnings didn't load, so they are not on this map." : "";
  $("banner").hidden = !say; $("banner").textContent = say;
  $("note").textContent = !f ? `Getting ${name} radar.` : `${name} radar, ${f.d ? f.d.tilt + "° tilt. " : "loading. "}` + (past ? "Past storm, warnings not shown." : `NOAA posted this scan ${Math.max(0, Math.round((f.posted - f.t) / 1000))} s after it started.`);
}
async function start() {
  const id = ++run; stop(); frames = []; at = 0; failed = null; layer.show(null); layer.keep([]); legend(); status();
  await more(id, true);
}
let busy = 0;                                             // the run that is loading now
async function more(id, first) {
  if (busy === id) return;
  busy = id;
  try {
    const end = past && Date.parse(past.end), from = past ? end - 45 * 60e3 : Date.now() - 75 * 60e3;
    const last = !first && frames.at(-1)?.key, found = await list(last || `${site}_${prod}_${stamp(from)}`, end);
    if (id !== run) return;
    failed = null;
    if (!found.length) { if (!frames.length) failed = "No recent scans from this radar."; return status(); }
    const add = found.slice(-FRAMES), newest = add.at(-1); await load(newest, id); if (id !== run) return;
    const live = at >= frames.length - 1;
    const back = add.slice(0, -1), ready = l => l.filter(f => f.d).slice(-FRAMES), show = l => { const cur = frames[at]; frames = l; at = live && !playing ? l.length - 1 : Math.max(0, l.indexOf(cur)); layer.keep(l.map(f => f.key)); draw(); };
    show(ready([...frames, newest]));
    for (let i = back.length; i > 0; i -= 3) {            // older scans, newest first, three at a time
      await Promise.allSettled(back.slice(Math.max(0, i - 3), i).map(f => load(f, id))); if (id !== run) return;
      show(ready([...frames, ...back.filter(f => !frames.includes(f))].sort((a, b) => a.t - b.t)));
    }
  } catch (e) { if (id === run) { failed = navigator.onLine ? "The newest radar didn't load." : "No signal, so radar isn't updating."; console.warn(e.message); status(); } }
  finally { if (busy === id) busy = 0; }
}
function stop() { clearTimeout(playing); playing = null; $("play").textContent = "Play"; }
function step() { at = (at + 1) % Math.max(1, frames.length); draw(); playing = setTimeout(step, at === frames.length - 1 ? 1200 : 280); }
function legend() {
  const v = VIEW[prod], c = $("bar").getContext("2d"), s = lut(prod)({ lo: (v.lo - 2 * (v.hi - v.lo) / 253) / v.mul, step: (v.hi - v.lo) / 253 / v.mul }), im = c.createImageData(256, 1);
  for (let i = 2; i < 256; i++) im.data.set(s.subarray(i * 4, i * 4 + 4), (i - 2) * 4); im.data.set(im.data.subarray(253 * 4, 254 * 4), 254 * 4); im.data.set(im.data.subarray(253 * 4, 254 * 4), 255 * 4); c.putImageData(im, 0, 0);
  $("ticks").replaceChildren(...v.ticks.map(t => { const e = document.createElement("span"); e.textContent = t[1]; const at = (t[0] - v.lo) / (v.hi - v.lo); e.style.left = at * 100 + "%"; e.style.transform = `translateX(${at < .01 ? 0 : at > .99 ? -100 : -50}%)`; return e; }));
  for (const b of document.querySelectorAll("[data-p]")) b.setAttribute("aria-pressed", b.dataset.p === prod);
  const sm = store.get("smooth-" + prod, v.smooth ? "1" : "0") === "1"; $("smooth").checked = sm; layer.smooth(sm);
}

async function getWarnings() {
  if (past) return;
  try {
    const r = await fetch(`https://api.weather.gov/alerts/active?status=actual&event=${encodeURIComponent(Object.keys(WARN).join(","))}`, { headers: { Accept: "application/geo+json" }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw 0; warnings = (await r.json()).features.filter(f => f.geometry); warnFail = false;
  } catch { warnFail = true; warnings = []; }
  drawWarnings(); status();
}

/* ---- controls ---- */
const nearest = (la, lo) => SITES.reduce((b, s) => { const d = Math.hypot(s[2] - la, (s[3] - lo) * Math.cos(la * Math.PI / 180)); return d < b[0] ? [d, s[0]] : b; }, [1e9])[1];
function siteList() { $("site").replaceChildren(new Option("Nearest", "auto"), ...SITES.map(s => new Option(s[1], s[0]))); $("site").value = past ? site : auto ? "auto" : site; $("site").disabled = !!past; }
$("when").replaceChildren(new Option("Live now", ""), ...PAST.map(p => new Option(p.name, p.id))); $("when").value = past?.id || "";
if (past) site = past.site;
siteList();
const fly = (c, z) => map.jumpTo({ center: c, zoom: z });
const home = () => { const s = SITES.find(x => x[0] === site); fly(auto && me ? me : [s[3], s[2]], 7); };
$("site").onchange = () => { const v = $("site").value; auto = v === "auto"; store.set("site", v); site = auto ? me ? nearest(me[1], me[0]) : "FSD" : v; home(); start(); };
$("when").onchange = () => { past = PAST.find(p => p.id === $("when").value) || null; if (past) { site = past.site; fly(past.at, past.zoom); } else { const s = store.get("site", "auto"); auto = s === "auto"; site = auto ? me ? nearest(me[1], me[0]) : "FSD" : s; home(); getWarnings(); } siteList(); drawWarnings(); start(); };
$("base").value = base;
$("base").onchange = () => { base = $("base").value; store.set("map", base); if (map.getLayer("sat")) map.setLayoutProperty("sat", "visibility", base === "sat" ? "visible" : "none"); };
for (const b of document.querySelectorAll("[data-p]")) b.onclick = () => { if (prod !== b.dataset.p) { prod = b.dataset.p; start(); } };
$("smooth").onchange = () => { store.set("smooth-" + prod, $("smooth").checked ? "1" : "0"); layer.smooth($("smooth").checked); };
$("play").onclick = () => { if (playing) return stop(); if (frames.length < 2) return; $("play").textContent = "Stop"; step(); };
$("slide").oninput = () => { stop(); at = +$("slide").value; draw(); };
$("opt").onclick = () => { const o = $("more").classList.toggle("open"); $("opt").setAttribute("aria-expanded", o); };
$("me").onclick = () => me && map.easeTo({ center: me, zoom: Math.max(map.getZoom(), 8) });
if (navigator.geolocation) { let dot; navigator.geolocation.watchPosition(p => {
  const first = !me; me = [p.coords.longitude, p.coords.latitude]; $("me").hidden = false;
  if (!dot) { const e = document.createElement("div"); e.className = "dot"; dot = new maplibregl.Marker({ element: e }).setLngLat(me).addTo(map); } else dot.setLngLat(me);
  if (auto && !past) { const n = nearest(me[1], me[0]); if (first) fly(me, 7); if (n !== site) { site = n; start(); } }
}, () => {}, { enableHighAccuracy: true, maximumAge: 15000 }); }

setInterval(status, 1000);
setInterval(() => { if (document.hidden || past) return; more(run, !frames.length); }, CHECK);
setInterval(() => { if (!document.hidden) getWarnings(); }, 60000);
document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); else if (!past) { more(run, !frames.length); getWarnings(); } });
start(); getWarnings();
window.radarTest = { map, get frames() { return frames; }, read };
