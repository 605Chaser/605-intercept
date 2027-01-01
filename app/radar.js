// 605 radar test. NOAA's public radar files, drawn on the phone. Not part of the
// live app yet: it has to hold up next to other radar apps first.
import { SITES } from "./radar-sites.js";
import { read, stormMotion } from "./radar-decode.js?r=10";
import { radarLayer } from "./radar-gl.js?r=10";
import { fc, mapStyle, fillMap, setBase, USGS } from "./radar-map.js?r=13";
import { advise, catchUp, getPast, getRoads, LAYERS, liveStorms, OLD_FIX, OLD_WARN, realTornado, replay, boxes, replayAt, shapes, words, worstEcho } from "./radar-place.js?r=18";
import { stormAt } from "./radar-spot.js?r=18";

const $ = id => document.getElementById(id), BUCKET = "https://unidata-nexrad-level3.s3.amazonaws.com/", FRAMES = 10, CHECK = 15000, KT = 1.943844;
const PAST = [
  { id: "greenfield", name: "Greenfield, IA, May 21, 2024", site: "DMX", end: "2024-05-21T20:42:00Z", at: [-94.46, 41.3], zoom: 9.2 },
  { id: "rolling", name: "Rolling Fork, MS, Mar 24, 2023", site: "DGX", end: "2023-03-25T01:10:00Z", at: [-90.88, 32.9], zoom: 9.2 },
  { id: "derecho", name: "SD derecho, May 12, 2022", site: "FSD", end: "2022-05-12T22:32:00Z", at: [-96.9, 43.7], zoom: 7.6, from: [-96.75, 44.5] }
];
// Colour stops: value, red, green, blue, strength.
const VIEW = {
  N0B: { name: "Reflectivity", file: "N0B", mul: 1, unit: "dBZ", ticks: [[5, "5"], [20, "20"], [35, "35"], [50, "50"], [65, "65"], [75, "75"]], lo: 5, hi: 75, smooth: true,
stops: [[5, 80, 100, 125, 0], [10, 85, 115, 150, .55], [18, 60, 140, 215, .9], [20, 50, 170, 225, 1], [25, 40, 200, 110, 1], [30, 22, 160, 50, 1], [34.5, 12, 115, 32, 1], [35, 255, 240, 50, 1], [42, 245, 185, 25, 1], [49.5, 240, 120, 15, 1], [50, 245, 45, 30, 1], [59.5, 150, 8, 18, 1], [60, 175, 20, 80, 1], [65, 240, 70, 225, 1], [70, 160, 80, 230, 1], [75, 255, 255, 255, 1]] },
  N0G: { name: "Velocity", file: "N0G", mul: KT, unit: "kt", ticks: [[-120, "Toward 120"], [-60, "60"], [0, "0"], [60, "60"], [120, "120 kt away"]], lo: -120, hi: 120, smooth: false,
    stops: [[-120, 240, 170, 255, 1], [-90, 120, 90, 255, 1], [-64, 60, 225, 255, 1], [-50, 60, 255, 140, 1], [-20, 14, 150, 50, 1], [-3, 66, 92, 72, 1], [0, 98, 98, 98, 1], [3, 96, 70, 68, 1], [20, 160, 22, 22, 1], [50, 255, 60, 50, 1], [64, 255, 170, 40, 1], [90, 255, 245, 110, 1], [120, 255, 255, 255, 1]] },
  SRV: { name: "Storm-relative velocity", file: "N0G", srv: true, mul: KT, unit: "kt", ticks: [[-120, "Toward 120"], [-60, "60"], [0, "0"], [60, "60"], [120, "120 kt away"]], lo: -120, hi: 120, smooth: false,
    stops: [[-120, 240, 170, 255, 1], [-90, 120, 90, 255, 1], [-64, 60, 225, 255, 1], [-50, 60, 255, 140, 1], [-20, 14, 150, 50, 1], [-3, 66, 92, 72, 1], [0, 98, 98, 98, 1], [3, 96, 70, 68, 1], [20, 160, 22, 22, 1], [50, 255, 60, 50, 1], [64, 255, 170, 40, 1], [90, 255, 245, 110, 1], [120, 255, 255, 255, 1]] },
  N0C: { name: "Correlation coefficient (debris)", file: "N0C", mul: 1, unit: "", ticks: [[.2, "0.2"], [.5, "0.5"], [.8, "0.8"], [.95, "0.95"], [1.05, "1.05"]], lo: .2, hi: 1.05, smooth: false,
    stops: [[.2, 20, 20, 90, .8], [.5, 40, 90, 220, 1], [.7, 60, 200, 230, 1], [.8, 70, 210, 90, 1], [.88, 245, 225, 60, 1], [.94, 240, 130, 30, 1], [.97, 180, 30, 40, 1], [1, 110, 20, 60, 1], [1.05, 220, 200, 215, 1]] }
};
const WARN = { "Tornado Warning": "#ff2a2a", "Severe Thunderstorm Warning": "#ffd21f", "Flash Flood Warning": "#23d160", "Snow Squall Warning": "#5fb8ff" };

const store = { get(k, d) { try { return localStorage.getItem("radar-" + k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem("radar-" + k, v); } catch { /* private mode */ } } };
const q = new URLSearchParams(location.search);
let past = PAST.find(x => x.id === q.get("storm")) || null, auto = store.get("site", "auto") === "auto", site = auto ? "FSD" : store.get("site");
// Opened from a target card in the app: center on that target, mark it, and let "Nearest" mean the radar nearest the target.
const tLat = +q.get("lat"), tLon = +q.get("lon");
const target = !past && q.get("lat") && q.get("lon") && Math.abs(tLat) <= 90 && Math.abs(tLon) <= 180 ? [tLon, tLat] : null, targetName = (q.get("name") || "").slice(0, 60);
if (!SITES.some(s => s[0] === site)) site = "FSD";
let base = store.get("map", "dark"), at = 0, playing = null, me = null, warnFail = false, warnings = [], motion = null, active = 0, badDate = false;
let spotOn = false, roads = null, storms = null, plan = null, steps = null, you = null, placing = false, warnAt = 0, meAt = 0, spotBad = "", moved = false, spotData = fc([]);
const practicing = () => spotOn && past && storms?.[past.id];

/* ---- decoding, off the main thread ---- */
const worker = new Worker("radar-decode.js?r=10", { type: "module" }), waiting = new Map(); let nextId = 0;
worker.onmessage = e => { const w = waiting.get(e.data.id); waiting.delete(e.data.id); e.data.error ? w?.no(new Error(e.data.error)) : w?.ok(e.data.d); };
worker.onerror = () => { for (const w of waiting.values()) w.no(new Error("radar reader stopped")); waiting.clear(); };
const decodeAway = buf => new Promise((ok, no) => { waiting.set(++nextId, { ok, no }); worker.postMessage({ id: nextId, buf }, [buf]); });

/* ---- NOAA files ---- */
const stamp = ms => new Date(ms).toISOString().slice(0, 19).replace(/[-T:]/g, "_");
const keyTime = k => { const m = k.match(/_(\d{4})_(\d\d)_(\d\d)_(\d\d)_(\d\d)_(\d\d)$/); return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : NaN; };
async function list(file, after, end) {
  const r = await fetch(`${BUCKET}?list-type=2&max-keys=100&prefix=${site}_${file}_&start-after=${after}`, { cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error("list " + r.status);
  return [...(await r.text()).matchAll(/<Key>([^<]+)<\/Key>\s*<LastModified>([^<]+)</g)].map(m => ({ key: m[1], t: keyTime(m[1]), posted: Date.parse(m[2]) })).filter(f => f.t && (!end || f.t <= end));
}
const file = async key => { const r = await fetch(BUCKET + key, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error("scan " + r.status); return r.arrayBuffer(); };
const window0 = () => { const P = practicing(); if (P) return [P.from, P.to]; const end = past && Date.parse(past.end); return [past ? end - 50 * 60e3 : Date.now() - 75 * 60e3, end]; };

/* ---- color tables ---- */
const lut = p => { const { stops, mul } = VIEW[p]; return d => { const o = new Uint8Array(1024);
  for (let i = 2; i < 256; i++) { const v = (d.lo + i * d.step) * mul; if (v < stops[0][0] && VIEW[p].file !== "N0G") continue; let k = 1; while (k < stops.length - 1 && v > stops[k][0]) k++;
    const a = stops[k - 1], b = stops[k], f = Math.min(1, Math.max(0, (v - a[0]) / (b[0] - a[0]))); for (let c = 0; c < 4; c++) o[i * 4 + c] = Math.round((a[c + 1] + (b[c + 1] - a[c + 1]) * f) * (c === 3 ? 255 : 1)); }
  if (VIEW[p].file === "N0G") o.set([88, 40, 120, 150], 4);          // range folded: the radar couldn't tell
  return o; }; };


/* ---- one radar picture ---- */
if (!document.createElement("canvas").getContext("webgl2")) { $("time").textContent = "No radar"; $("banner").hidden = false; $("banner").textContent = "This browser can't draw the radar. Update the phone or try Safari or Chrome."; throw new Error("no WebGL2"); }
const panes = [];
class Pane {
  constructor(n, prod, view) {
    Object.assign(this, { n, prod, frames: [], run: 0, busy: 0, failed: null, colored: "", styled: 0 });
    this.box = document.createElement("div"); this.box.className = "pane";
    const el = document.createElement("div"); el.className = "map"; this.tag = document.createElement("div"); this.tag.className = "tag"; this.box.append(el, this.tag); $("panes").append(this.box);
    this.box.addEventListener("pointerdown", () => { if (active !== n && panes.length > 1) { active = n; controls(); } }, true);
    this.layer = radarLayer();
    this.map = new maplibregl.Map({ container: el, style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#0b0d10" } }] }, ...view, minZoom: 3, maxZoom: 15,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: n ? false : { compact: true, customAttribution: "Radar: NOAA NEXRAD data, drawn by 605 Chaser" } });
    this.map.touchZoomRotate.disableRotation(); this.map.keyboard.disableRotation?.();
    this.map.on("style.load", () => { this.styled++; this.addLayers(); fillMap(this.map); });
    this.map.on("click", e => { if (Date.now() < heldTill) return; closePick(); tap(this, e); });
    holdToPick(this);
    this.map.on("move", () => { if (syncing) return; syncing = true; for (const p of panes) if (p !== this) p.map.jumpTo({ center: this.map.getCenter(), zoom: this.map.getZoom() }); syncing = false; });
    mapStyle(base).then(s => { if (this.gone) return; const n = this.styled; this.map.setStyle(s, { diff: false }); setTimeout(() => { if (!this.gone && this.styled === n) this.map.setStyle(USGS, { diff: false }); }, 6000); });   // a broken map must never hide the radar
    this.placeMe(); this.placeTarget();
  }
  get view() { return VIEW[this.prod]; }
  // The first picture sets the clock; the other shows its scan nearest that time.
  get frame() { const lead = panes[0]?.frames[at]; if (this === panes[0]) return lead; let b; if (lead) for (const f of this.frames) if (f.t <= lead.t + 45e3 && lead.t - f.t < 12 * 60e3) b = f; return b; }
  addLayers() {
    const m = this.map;
    if (!m.getSource("warn")) m.addSource("warn", { type: "geojson", data: fc(warnings) });
    const under = m.getStyle().layers.find(l => l.id === "county" || l.type === "symbol")?.id;
    if (!m.getLayer("radar")) m.addLayer(this.layer, under);
    if (!m.getLayer("warn-edge")) { const names = m.getStyle().layers.find(l => l.type === "symbol")?.id; m.addLayer({ id: "warn-edge", type: "line", source: "warn", paint: { "line-color": "#000", "line-width": 5 } }, names); m.addLayer({ id: "warn", type: "line", source: "warn", paint: { "line-color": ["match", ["get", "event"], ...Object.entries(WARN).flat(), "#fff"], "line-width": 3 } }, names); }
    if (!m.getSource("spot")) m.addSource("spot", { type: "geojson", data: spotData });
    for (const l of LAYERS) if (!m.getLayer(l.id)) m.addLayer({ ...l, source: "spot" });
    this.draw();
  }
  draw() {
    const f = this.frame; if (this.popup && this.popFor !== (f?.key || "") + this.prod) { this.popup.remove(); this.popup = null; }   // never leave an old reading up
    this.layer.show(f?.key, f?.d); this.layer.motion(this.view.srv && motion ? motion : null);
    if (f?.d) { const k = this.prod + f.d.lo + f.d.step; if (k !== this.colored) { this.colored = k; this.layer.colors(lut(this.prod)(f.d)); } }
    const lead = panes[0]?.frames[at];
    this.tag.textContent = this.view.name + (f && this.view.srv && !motion?.kt ? " (no storms to track, same as VEL)" : "") + (f ? lead && Math.abs(f.t - lead.t) > 5e3 ? `, ${clock(f.t)}` : "" : this.failed ? ": not loaded" : this.frames.length ? ": no scan for this time" : ": loading");
  }
  smooth() { const on = store.get("smooth-" + this.prod, this.view.smooth ? "1" : "0") === "1"; this.layer.smooth(on); return on; }
  placeTarget() { if (!target || this.aim) return; const e = document.createElement("div"); e.className = "aim"; e.title = targetName ? `Target: ${targetName}` : "Target"; this.aim = new maplibregl.Marker({ element: e }).setLngLat(target).addTo(this.map); }
  placeMe() { if (!me) return; if (!this.dot) { const e = document.createElement("div"); e.className = "dot"; this.dot = new maplibregl.Marker({ element: e }).setLngLat(me).addTo(this.map); } else this.dot.setLngLat(me); }
  async start() { const id = ++this.run; this.frames = []; this.failed = null; this.layer.show(null); this.layer.keep([]); this.smooth(); if (this === panes[0]) at = 0; draw(); await this.more(id, true); }
  async more(id = this.run, first = !this.frames.length) {
    if (this.busy === id) return; this.busy = id;
    try {
      const [from, end] = window0(), last = !first && this.frames.at(-1)?.key;
      if (this.view.srv) await getMotion(first);
      const found = await list(this.view.file, last || `${site}_${this.view.file}_${stamp(from)}`, end); if (id !== this.run) return;
      this.failed = null;
      if (!found.length) { if (!this.frames.length) this.failed = past ? "No scans from this radar at that time." : "No recent scans from this radar."; return draw(); }
      const thin = practicing() ? found.filter((f, i) => !i || i === found.length - 1 || Math.floor(f.t / 150e3) !== Math.floor(found[i - 1].t / 150e3)) : found, keep = practicing() ? 32 : FRAMES;
      const add = thin.slice(-keep), newest = add.at(-1), back = add.slice(0, -1);
      const load = async f => { const b = await file(f.key); f.kb = Math.round(b.byteLength / 1024); const d = await decodeAway(b); if (id === this.run) f.d = d; };
      const show = l => { const lead = this === panes[0], cur = this.frames[at], live = lead && at >= this.frames.length - 1; this.frames = l.filter(f => f.d).sort((a, b) => a.t - b.t).slice(-keep);
        if (lead) at = practicing() && !moved ? 0 : live && !playing ? this.frames.length - 1 : Math.max(0, this.frames.indexOf(cur)); this.layer.keep(this.frames.map(f => f.key)); draw(); };
      await load(newest); if (id !== this.run) return; show([...this.frames, newest]);
      for (let i = back.length; i > 0; i -= 3) {          // older scans, newest first, three at a time
        await Promise.allSettled(back.slice(Math.max(0, i - 3), i).map(load)); if (id !== this.run) return;
        show([...this.frames, ...back.filter(f => !this.frames.includes(f))]);
      }
    } catch (e) { if (id === this.run) { this.failed = navigator.onLine ? past ? "That radar didn't load." : "The newest radar didn't load." : "No signal, so radar isn't updating."; console.warn(e.message); draw(); } }
    finally { if (this.busy === id) this.busy = 0; }
  }
  remove() { this.gone = true; this.run++; this.map.remove(); this.box.remove(); }
}
let syncing = false;

// NOAA's own storm motion, from its storm-relative product. One motion for the whole loop.
let motionFor = "", motionAsk = 0;
async function getMotion(first) {
  const [from, end] = window0(), tag = site + (past?.end || "");
  if (!first && motionFor === tag && Date.now() - motionAsk < 60e3) return;
  motionAsk = Date.now();
  try { const l = await list("N0S", `${site}_N0S_${stamp(from)}`, end); const m = l.length ? stormMotion(await file(l.at(-1).key)) : null; if (tag === site + (past?.end || "")) { motion = m; motionFor = tag; } }
  catch (e) { if (motionFor !== tag) motion = null; console.warn("storm motion", e.message); }
}
const srvOn = () => panes.some(p => p.view.srv);

function tap(p, e) {
  if (placing) { you = { lat: e.lngLat.lat, lon: e.lngLat.lng }; placing = false; fitted = false; run(); return; }
  const f = p.frame, v = f?.d && read(f.d, e.lngLat.lat, e.lngLat.lng), w = warnings.filter(x => inside(e.lngLat, x));
  if (!v && !w.length) return;
  const file = p.view.file; let val = v?.value;
  if (val != null && file === "N0G") { val *= KT; if (p.view.srv && motion) val -= motion.kt * Math.cos((v.az - motion.from - 180) * Math.PI / 180); }
  const s = !v ? "" : v.raw === 1 ? "Range folded" : val == null ? "No echo" : file === "N0G" ? `${Math.abs(val).toFixed(0)} kt ${val < 0 ? "toward" : "away from"} radar` : file === "N0C" ? `CC ${val.toFixed(2)}` : `${val.toFixed(1)} dBZ`;
  const box = document.createElement("div"), line = (t, tag = "div") => { const n = document.createElement(tag); n.textContent = t; box.append(n); };
  line(s, "b");
  if (v) { const h = v.km * 1000 * Math.sin((f.d.tilt * Math.PI) / 180) + (v.km * 1000) ** 2 / (2 * 1.21 * 6371000); line(`${Math.round(v.km * .6214)} mi from radar, beam about ${(Math.round(h * 3.2808 / 100) * 100).toLocaleString()} ft up`); }
  for (const x of w) line(x.properties.event);
  if (canPick()) { line("Press and hold to set your target"); box.lastChild.className = "hint"; }
  p.popup?.remove(); p.popFor = (f?.key || "") + p.prod;
  p.popup = new maplibregl.Popup({ closeButton: false, offset: 8 }).setLngLat(e.lngLat).setDOMContent(box).addTo(p.map);
}

/* ---- press and hold to set your own target ---- */
// The app page does the saving (see takePick in chase.js), so the target works the same as one typed in by town.
let heldTill = 0, pick = null, towns = null;
const canPick = () => !past && !placing;
const closePick = () => { pick?.remove(); pick = null; };
const getTowns = async () => towns ||= await (async () => { const r = await fetch("places.json"); if (!r.ok) throw new Error("towns " + r.status); return r.json(); })();
const apart = (a, b, c, d) => { const r = Math.PI / 180, h = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 7917.6 * Math.asin(Math.sqrt(h)); };
const WAY = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
function holdToPick(p) {
  let timer = null, from = null;
  const off = () => { clearTimeout(timer); timer = null; };
  p.box.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button) return off();      // a second finger is a zoom
    if (!canPick() || pick?.getElement()?.contains(e.target) || e.target.closest(".maplibregl-ctrl")) return;
    const read = p.popup?.getElement()?.contains(e.target) ? p.popup.getLngLat() : null;   // holding the reading box means the spot it points to
    off(); from = [e.clientX, e.clientY];
    timer = setTimeout(() => { timer = null; heldTill = Infinity; const b = p.box.getBoundingClientRect(); askPick(p, read || p.map.unproject([from[0] - b.left, from[1] - b.top])); }, 550);
  }, true);
  p.box.addEventListener("pointermove", e => { if (timer && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10) off(); }, true);
  // Lifting the finger also counts as a tap on the map, so ignore that one.
  for (const n of ["pointerup", "pointercancel"]) window.addEventListener(n, () => { off(); if (heldTill === Infinity) heldTill = Date.now() + 400; }, true);
  // The box can open right under the finger. Lifting it must not press a button there.
  p.box.addEventListener("click", e => { if (Date.now() < heldTill) { e.stopPropagation(); e.preventDefault(); } }, true);
  p.box.addEventListener("contextmenu", e => e.preventDefault());
}
async function askPick(p, at) {
  stop(); closePick(); closeOptions();   // an open Options panel would cover the buttons
  for (const x of panes) { x.popup?.remove(); x.popup = null; }
  const box = document.createElement("div"), add = (tag, text, cls = "") => { const n = document.createElement(tag); n.textContent = text; n.className = cls; box.append(n); return n; };
  box.className = "pick"; const head = add("b", "Finding the nearest town");
  const mine = pick = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8, maxWidth: "270px" }).setLngLat(at).setDOMContent(box).addTo(p.map);
  const no = () => { const b = add("button", "Cancel"); b.type = "button"; b.onclick = closePick; };
  let t, best = 1e9;
  try { for (const x of await getTowns()) { if (Math.abs(x[2] - at.lat) > 1.5) continue; const d = apart(at.lat, at.lng, x[2], x[3]); if (d < best) { best = d; t = x; } } }
  catch { if (pick === mine) { head.textContent = "Towns didn't load. Check your signal and try again."; no(); } return; }
  if (pick !== mine) return;
  if (!t || best > 60) { head.textContent = "No U.S. town near there"; no(); return; }
  const town = `${t[0]}, ${t[1]}`, r = Math.PI / 180, turn = Math.atan2((at.lng - t[3]) * Math.cos(at.lat * r), at.lat - t[2]) / r;
  head.textContent = best < 2 ? town : `${Math.round(best)} mi ${WAY[Math.round((turn + 360) / 45) % 8]} of ${town}`;
  const kind = { tornado: "tornado", hail: "hail", wind: "wind", winter: "winter" }[q.get("m")], day = (q.get("day") || "").slice(0, 12);
  add("p", `${kind ? `Your ${kind} target` : "Your target"}${day ? ` for ${/^(Today|Tonight|Overnight)$/.test(day) ? day.toLowerCase() : day}` : ""}. Directions go to ${town}.`);
  const go = add("button", "Set as my target", "go"); go.type = "button"; no();
  go.onclick = () => {
    try { localStorage.setItem("pick", JSON.stringify({ made: Date.now(), mode: kind || null, date: q.get("date"), near: town, lat: +at.lat.toFixed(3), lon: +at.lng.toFixed(3), staging: { name: town, lat: t[2], lon: t[3] } })); }
    catch { head.textContent = "This phone wouldn't save it. Use Set my own target on the main screen."; return; }
    location.href = "./";
  };
}
const inside = (p, f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).some(([r]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > p.lat !== r[j][1] > p.lat && p.lng < ((r[j][0] - r[i][0]) * (p.lat - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; });

/* ---- what is on screen ---- */
const clock = ms => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const ago = s => s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s ago` : `over ${Math.floor(s / 3600)} h ago`;
function draw() { for (const p of panes) p.draw(); status(); spot(); }
function status() {
  const p0 = panes[0], f = p0.frames[at], newest = p0.frames.at(-1), behind = newest ? (Date.now() - newest.t) / 1000 : 0, old = !past && newest && behind > 900, failed = panes.find(p => p.failed)?.failed;
  $("time").textContent = f ? clock(f.t) : failed ? "No radar" : "Loading";
  $("age").textContent = f ? past ? new Date(f.t).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : ago(Math.max(0, Math.round((Date.now() - f.t) / 1000))) : "";
  document.querySelector(".scan").classList.toggle("old", !!old || (!past && !playing && !!f && Date.now() - f.t > 9e5));
  $("slide").max = Math.max(0, p0.frames.length - 1); $("slide").value = at; $("nth").textContent = p0.frames.length ? `${at + 1} of ${p0.frames.length}` : "";
  const name = SITES.find(s => s[0] === site)[1];
  const say = badDate && past?.id === "own" ? "That date can't be used. Pick a time between May 2022 and now." : failed ? failed + (past ? "" : " Trying again.") : old ? `This radar is ${Math.round(behind / 60)} minutes old. It may be down. Try another radar.` : warnFail ? "Warnings didn't load, so they are not on this map." : "";
  $("banner").hidden = !say; $("banner").textContent = say;
  $("note").textContent = !f ? `${failed ? "Nothing to show for" : "Getting"} ${name} radar.` : `${name} radar, ${f.d.tilt}° tilt. ` + (past ? "Past storm. " : `NOAA posted this scan ${Math.max(0, Math.round((f.posted - f.t) / 1000))} s after it started. `) + (srvOn() && motion?.kt ? `SRV uses NOAA's average storm motion: ${Math.round(motion.kt)} kt from ${Math.round(motion.from)}°.` : "");
}
const start = () => { stop(); moved = false; motionFor = ""; motion = null; getWarnings(); return Promise.all(panes.map(p => p.start())); };
// Stopping a live loop goes back to the newest scan, so an old one is never left up by accident. Past storms pause where they are.
function stop() { const was = playing; clearTimeout(playing); playing = null; $("play").textContent = "Play"; if (was && !past && panes[0].frames.length) { at = panes[0].frames.length - 1; draw(); } }
function step() { const n = panes[0].frames.length; at = (at + 1) % Math.max(1, n); draw(); playing = setTimeout(step, at === n - 1 ? 1200 : 280); }
// Buttons and color bar follow the picture you last touched.
function controls() {
  const p = panes[active], v = p.view, c = $("bar").getContext("2d"), s = lut(p.prod)({ lo: (v.lo - 2 * (v.hi - v.lo) / 253) / v.mul, step: (v.hi - v.lo) / 253 / v.mul }), im = c.createImageData(256, 1);
  for (let i = 2; i < 256; i++) im.data.set(s.subarray(i * 4, i * 4 + 4), (i - 2) * 4); im.data.set(im.data.subarray(253 * 4, 254 * 4), 254 * 4); im.data.set(im.data.subarray(253 * 4, 254 * 4), 255 * 4); c.putImageData(im, 0, 0);
  $("ticks").replaceChildren(...v.ticks.map(t => { const e = document.createElement("span"); e.textContent = t[1]; const at = (t[0] - v.lo) / (v.hi - v.lo); e.style.left = at * 100 + "%"; e.style.transform = `translateX(${at < .01 ? 0 : at > .99 ? -100 : -50}%)`; return e; }));
  for (const b of document.querySelectorAll("[data-p]")) b.setAttribute("aria-pressed", b.dataset.p === p.prod);
  for (const x of panes) x.box.classList.toggle("on", panes.length > 1 && x === p);
  $("smooth").checked = p.smooth();
}

const NWS = { TO: "Tornado Warning", SV: "Severe Thunderstorm Warning", FF: "Flash Flood Warning", SQ: "Snow Squall Warning" };
async function getWarnings() {
  const was = past?.end; if (practicing()) { warnFail = false; return; }   // practice draws its own, as they were issued
  try {
    const u = past ? `https://mesonet.agron.iastate.edu/geojson/sbw.geojson?ts=${new Date(past.end).toISOString().slice(0, 16)}Z` : `https://api.weather.gov/alerts/active?status=actual&event=${encodeURIComponent(Object.keys(WARN).join(","))}`;
    const r = await fetch(u, { headers: past ? {} : { Accept: "application/geo+json" }, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw 0;
    let l = (await r.json()).features.filter(f => f.geometry); if (past?.end !== was || practicing()) return;
    if (past) l = l.filter(f => f.properties.significance === "W" && NWS[f.properties.phenomena]).map(f => ({ type: "Feature", geometry: f.geometry, properties: { event: NWS[f.properties.phenomena] } }));
    warnings = l; warnFail = false; warnAt = Date.now();
  } catch { if (past?.end !== was || practicing()) return; warnFail = true; warnings = []; }
  for (const p of panes) p.map.getSource("warn")?.setData(fc(warnings)); status(); if (!past) think();
}

/* ---- View spot (test only; rules in radar-spot.js) ---- */
const card = (kind, head, sub, foot = "") => { $("spot").dataset.k = kind; $("spothead").textContent = head; $("spotsub").textContent = sub; $("spotreal").textContent = foot; $("spotreal").hidden = !foot; };
const paint = d => { spotData = d; for (const p of panes) p.map.getSource("spot")?.setData(d); };
// Once, when advice first appears: show you, the spot and the nearest storm together.
let fitted = true;
function fit(p, a, t) {
  if (fitted || !a) return; fitted = true; const b = new maplibregl.LngLatBounds([p.lon, p.lat], [p.lon, p.lat]), s = a.storms?.[0];
  if (a.route) b.extend([a.route.end.lon, a.route.end.lat]); if (s) { const c = stormAt(s, t); b.extend([c.lon, c.lat]); }
  panes[0].map.fitBounds(b, { padding: { top: 70, bottom: 45, left: 45, right: 45 }, maxZoom: 9.5, animate: false });
}
const here = () => ({ lat: me[1], lon: me[0] });
// The plan only knows storm tracks, so check the drive against the reflectivity on screen.
function say(a, p, t, foot) {
  let [kind, head, sub] = words(a, p, t); const f = panes.find(x => x.prod === "N0B")?.frame, on = f?.d && Math.abs(f.t - t) < 10 * 60e3;
  if (a.route && a.route.min > (t - a.start) / 60e3 + 1) {
    if (!on) sub += " Turn on REF to check the drive for heavy rain.";
    else if (worstEcho(a, t, (y, x) => read(f.d, y, x)?.value) >= 50) { if (a.act === "view") { kind = "move"; head = "Don't take this drive"; sub = "Heavy rain or hail is on the blue line right now. You could drive into a tornado you can't see."; } else sub += " Heavy rain or hail is on the blue line."; }
  }
  card(kind, head, sub, foot);
}
// Live: a new look each time the warnings or the phone's place are refreshed.
function think() {
  if (!spotOn || past || !roads) return;
  const now = Date.now(); spotBad = !me ? "Turn on location to use this." : now - meAt > OLD_FIX ? "Your location is out of date." : warnFail || now - warnAt > OLD_WARN ? "The warnings are out of date." : "";
  if (!spotBad) { const s = liveStorms(warnings, now); if (s.unknown.some(u => Math.hypot(u.lat - me[1], (u.lon - me[0]) * .78) * 69 < 130)) spotBad = "A nearby tornado warning doesn't say where its storm is headed."; else plan = advise(roads, s.storms, here(), now, catchUp(plan, here(), now)); }
  if (spotBad) plan = null; else if (plan.act !== "clear") fit(here(), plan, now); spot();
}
function run() { const P = practicing(); if (!P || !roads || !you) return; steps = replay(roads, P, you); plan = null; fit(you, steps[0].plan, P.from); spot(); }
function spot() {
  if (!spotOn) return;
  const P = practicing(); $("place").hidden = !P; $("place").textContent = placing ? "Cancel" : "Change start";
  if (placing) { const f = panes[0].frames[at]; warnings = P && f ? boxes(P, f.t) : []; for (const p of panes) p.map.getSource("warn")?.setData(fc(warnings)); paint(fc([])); }
  if (placing) return card("wait", "Tap where you want to start", "The storm is back at the beginning. After you tap, press Play.");
  if (past) {
    if (storms && !P) { paint(fc([])); return card("wait", "No practice for this date", "Pick Greenfield, Rolling Fork or the SD derecho in Options."); }
    const f = panes[0].frames[at]; if (!steps || !f) return card("wait", "Getting ready", "Loading the past storm.");
    const s = replayAt(steps, f.t), d = realTornado(P.tor, s.p, f.t), min = Math.min(...steps.filter(x => x.t <= f.t).map(x => realTornado(P.tor, x.p, x.t) ?? 1e9), d ?? 1e9), mi = x => x < 1 ? "under 1 mile" : x < 1.5 ? "1 mile" : `${Math.round(x)} miles`;
    warnings = boxes(P, f.t); for (const p of panes) p.map.getSource("warn")?.setData(fc(warnings));
    paint(shapes(s.plan, s.p, f.t, { you: true, tor: P.tor }));
    return say(s.plan, s.p, f.t, `What really happened: ${d == null ? "no tornado on the ground now" : `nearest tornado ${mi(d)} away`}${min < 1e9 ? `, closest so far ${mi(min)}` : ""}.`);
  }
  if (!roads) return card("wait", "Getting ready", "Loading the highway map.");
  if (spotBad || !plan) { paint(fc([])); return card("wait", "No advice right now", spotBad || "Checking the warnings."); }
  paint(shapes(plan, here(), Date.now())); say(plan, here(), Date.now());
}
function newSpot() { plan = steps = null; fitted = false; placing = false; const P = practicing(); if (P) { const c = past.from || [past.at[0] + .55, past.at[1] - .12]; you = { lat: c[1], lon: c[0] }; run(); } }
async function toggleSpot() {
  spotOn = !spotOn; $("spotgo").setAttribute("aria-pressed", spotOn); $("spot").hidden = !spotOn; placing = false; paint(fc([]));
  if (!spotOn) { plan = steps = null; if (past) start(); return; }
  spot();
  try { [roads, storms] = await Promise.all([getRoads(), getPast()]); } catch { if (spotOn) { roads = null; card("wait", "This didn't load", "Check your signal, then turn View spot off and on."); } return; }
  if (!spotOn) return;
  if (practicing()) { newSpot(); start(); } else { fitted = false; askPlace(); think(); getWarnings(); }
}
const gotPlace = p => { me = [p.coords.longitude, p.coords.latitude]; meAt = Date.now(); $("me").hidden = false; for (const x of panes) x.placeMe(); think(); };
const askPlace = () => navigator.geolocation?.getCurrentPosition(gotPlace, () => think(), { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 });
setInterval(() => { if (spotOn && !past && !document.hidden) { askPlace(); getWarnings(); } }, 20000);

/* ---- controls ---- */
const nearest = (la, lo) => SITES.reduce((b, s) => { const d = Math.hypot(s[2] - la, (s[3] - lo) * Math.cos(la * Math.PI / 180)); return d < b[0] ? [d, s[0]] : b; }, [1e9])[1];
let follow = target ? "target" : "me";   // what "nearest" is measured from. The location arrow switches it to you.
const autoSite = () => follow === "target" ? nearest(target[1], target[0]) : me ? nearest(me[1], me[0]) : "FSD";
if (auto && target) site = autoSite();
function siteList() { const fixed = past && past.id !== "own"; $("site").replaceChildren(...(past ? [] : [...(target ? [new Option("Nearest to target", "auto")] : []), ...(!target || me ? [new Option(target ? "Nearest to me" : "Nearest", target ? "me" : "auto")] : [])]), ...SITES.map(s => new Option(s[1], s[0]))); $("site").value = !past && auto ? (target && follow === "me" ? "me" : "auto") : site; $("site").disabled = !!fixed; $("ownrow").hidden = past?.id !== "own"; }
$("when").replaceChildren(new Option("Live now", ""), ...PAST.map(p => new Option(p.name, p.id)), new Option("Pick a date and time", "own")); $("when").value = past?.id || "";
if (past) site = past.site;
const fly = (c, z) => panes[0].map.jumpTo({ center: c, zoom: z });
const home = () => { const s = SITES.find(x => x[0] === site); fly(!past && auto && follow === "target" ? target : !past && auto && me ? me : [s[3], s[2]], target && !past ? 7.5 : 7); };
function split(on) {
  if (on === panes.length > 1) return;
  if (on) { const m = panes[0].map; panes.push(new Pane(1, panes[0].prod === "SRV" ? "N0B" : "SRV", { center: m.getCenter(), zoom: m.getZoom() })); active = 1; }
  else { panes.pop().remove(); active = 0; }
  $("panes").classList.toggle("two", on); $("two").setAttribute("aria-pressed", on);
  for (const p of panes) p.map.resize();
  controls(); if (on) panes[1].start(); else draw();
}
panes.push(new Pane(0, VIEW[q.get("p")] ? q.get("p") : "N0B", { center: past?.at || target || [-96.73, 43.59], zoom: past?.zoom || (target ? 7.5 : 6.6) }));
if (target) { $("back").hidden = false; $("aimkey").hidden = false; }
if (past) $("holdkey").hidden = true;
siteList(); controls();
new ResizeObserver(() => { for (const p of panes) p.map.resize(); }).observe($("panes"));
setTimeout(() => document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"), 6000);  // folds into the (i) button

$("spotgo").onclick = toggleSpot;
// A new start always goes back to the first scan, so you pick your place knowing where the storm began.
$("place").onclick = () => { placing = !placing; stop(); if (placing) { moved = true; at = 0; for (const p of panes) { p.popup?.remove(); p.popup = null; } } draw(); };
// On a phone the Options panel covers the map, so get it out of the way once there is something to look at.
const closeOptions = () => { $("more").classList.remove("open"); $("opt").setAttribute("aria-expanded", false); };
$("two").onclick = () => { closeOptions(); split(panes.length < 2); };
$("site").onchange = () => { const v = $("site").value; if (past) { site = v; } else { auto = v === "auto" || v === "me"; if (auto && target) follow = v === "me" ? "me" : "target"; store.set("site", auto ? "auto" : v); site = auto ? autoSite() : v; } home(); start(); };
const live = () => { const s = store.get("site", "auto"); auto = s === "auto"; site = auto ? autoSite() : s; };
const ownTime = () => { const t = new Date($("own").value).getTime(); return Number.isFinite(t) && t <= Date.now() && t >= Date.UTC(2022, 4, 1) ? t : null; };
$("when").onchange = () => {
  const v = $("when").value;
  if (v === "own") { if (!$("own").value) { $("own").value = "2024-05-21T15:41"; site = "DMX"; } past = { id: "own", end: new Date(ownTime() || Date.now()).toISOString() }; }
  else { past = PAST.find(p => p.id === v) || null; if (past) site = past.site; else live(); }
  if (past?.at) fly(past.at, past.zoom); else home();
  closePick(); $("holdkey").hidden = !!past; siteList(); newSpot(); start(); if (v !== "own") closeOptions();
};
$("own").onchange = () => { const t = ownTime(); badDate = !t; if (!t) { stop(); return status(); } past = { id: "own", end: new Date(t).toISOString() }; start(); };
const baseName = () => { $("base").textContent = base === "sat" ? "Black map" : "Satellite"; };
baseName();
$("base").onclick = () => { base = base === "sat" ? "dark" : "sat"; store.set("map", base); baseName(); for (const p of panes) setBase(p.map, base); };
for (const b of document.querySelectorAll("[data-p]")) b.onclick = () => { const p = panes[active]; if (p.prod === b.dataset.p) return; stop(); const same = VIEW[p.prod].file === VIEW[b.dataset.p].file; p.prod = b.dataset.p; controls(); if (same) { draw(); if (p.view.srv) getMotion(true).then(draw); } else p.start(); };
$("smooth").onchange = () => { store.set("smooth-" + panes[active].prod, $("smooth").checked ? "1" : "0"); for (const p of panes) p.smooth(); };
$("play").onclick = () => { if (playing) return stop(); if (panes[0].frames.length < 2) return; closeOptions(); moved = true; $("play").textContent = "Stop"; step(); };
$("slide").oninput = () => { stop(); moved = true; at = +$("slide").value; draw(); };
$("opt").onclick = () => { const o = $("more").classList.toggle("open"); $("opt").setAttribute("aria-expanded", o); };
$("me").onclick = () => {
  if (!me) return;
  panes[0].map.easeTo({ center: me, zoom: Math.max(panes[0].map.getZoom(), 8) });
  if (past || !auto) return;                       // a past storm or a radar you picked yourself stays put
  follow = "me"; const n = autoSite(); if (n !== site) { site = n; start(); } siteList();
};
if (navigator.geolocation) navigator.geolocation.watchPosition(p => {
  const first = !me; me = [p.coords.longitude, p.coords.latitude]; meAt = p.timestamp || Date.now(); $("me").hidden = false; for (const x of panes) x.placeMe();
  if (first) siteList();
  if (auto && !past && follow === "me") { const n = nearest(me[1], me[0]); if (first && !target) fly(me, 7); if (n !== site) { site = n; start(); } }
}, () => {}, { enableHighAccuracy: true, maximumAge: 15000 });

setInterval(status, 1000);
const refresh = () => { if (!document.hidden && !past) for (const p of panes) p.more(); };
setInterval(refresh, CHECK);
setInterval(() => { if (!document.hidden && !past) getWarnings(); }, 60000);
document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); else if (!past) { plan = null; refresh(); if (spotOn) { spotBad = "Checking again."; spot(); askPlace(); } getWarnings(); } });
start(); if (q.get("two")) split(true); if (q.get("spot")) { $("spotgo").hidden = $("spotkey").hidden = false; toggleSpot(); }   // not for the team yet: only with ?spot=1
window.radarTest = { panes, read, get map() { return panes[0].map; }, get frames() { return panes[0].frames; }, get motion() { return motion; }, get warnings() { return warnings; }, get plan() { return plan; }, get steps() { return steps; } };
