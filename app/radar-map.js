// The base map: free OpenFreeMap streets, restyled so roads and towns read over radar colors.
// Roads are quiet on black and brighter over satellite pictures.
const GRAVEL = ["#a07a45", "#e0b070"], shade = (id, sat) => { const c = ROADS[id][sat ? 1 : 0]; return /near-(local|minor)/.test(id) ? ["case", ["==", ["get", "surface"], "unpaved"], GRAVEL[sat ? 1 : 0], c] : c; };
const ROADS = { "far-minor": ["#55606c", "#a9b4c0"], "far-us": ["#8793a0", "#d5dde6"], "near-local": ["#3d4650", "#97a3af"], "near-minor": ["#66717d", "#c3cdd8"], "near-us": ["#98a4b1", "#e9eff5"], "near-fwy": ["#d3dae2", "#ffffff"], "far-fwy": ["#d3dae2", "#ffffff"] };
export function setBase(map, base) {
  if (!map.getLayer("sat")) return;
  map.setLayoutProperty("sat", "visibility", base === "sat" ? "visible" : "none");
  for (const id of Object.keys(ROADS)) map.setPaintProperty(id, "line-color", shade(id, base === "sat"));
}
export const fc = l => ({ type: "FeatureCollection", features: l });
export const USGS = { version: 8, sources: { b: { type: "raster", tiles: ["https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}"], tileSize: 256, maxzoom: 16, attribution: "USGS The National Map" } }, layers: [{ id: "b", type: "raster", source: "b", paint: { "raster-brightness-max": .55, "raster-saturation": -.6 } }] };

let style, data;
export function mapStyle(base) {
  style = style || fetch("https://tiles.openfreemap.org/styles/dark", { signal: AbortSignal.timeout(8000) }).then(r => { if (!r.ok) throw 0; return r.json(); }).then(s => {
  s.layers = s.layers.filter(l => !(l["source-layer"] === "transportation" && l.type === "line") && !/^(place_(other|suburb|village|town|city|city_large)|highway_name)/.test(l.id) && !/^aeroway/.test(l.id));
  const at = s.layers.findIndex(l => l.type === "symbol"), edge = s.layers.find(l => l.id === "boundary_state");
  if (edge) edge.paint = { ...edge.paint, "line-color": "#8b97a5", "line-opacity": .8 };
  const road = (id, src, layer, filter, color, width, min, max) => ({ id, type: "line", source: src, ...(layer && { "source-layer": layer }), filter, minzoom: min, maxzoom: max, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": ["interpolate", ["linear"], ["zoom"], ...width] } });
  const cls = (...c) => ["match", ["get", "class"], c, true, false], T = "transportation", M = "openmaptiles";
  s.sources.sat = { type: "raster", tiles: ["https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}"], tileSize: 256, maxzoom: 16, attribution: "Satellite: USGS" };
  const COUNTY = { "line-color": "#6d7986", "line-width": ["interpolate", ["linear"], ["zoom"], 5.5, .5, 8, 1, 12, 1.8], "line-dasharray": [5, 2.5], "line-opacity": .9 };
  s.sources.us = { type: "geojson", data: fc([]) };
  s.sources.counties = { type: "geojson", data: fc([]) };
  s.sources.far = { type: "geojson", data: fc([]) }; s.sources.towns = { type: "geojson", data: fc([]) };
  s.layers.splice(at < 0 ? s.layers.length : at, 0,
    // Zoomed out, the street map only has freeways, so the app's own highway map fills in.
    { id: "sat", type: "raster", source: "sat", layout: { visibility: "none" }, paint: { "raster-brightness-max": .62, "raster-saturation": -.15 } },
    { id: "county", type: "line", source: M, "source-layer": "boundary", minzoom: 9, filter: ["==", ["get", "admin_level"], 6], paint: COUNTY },
    { id: "county-far", type: "line", source: "counties", minzoom: 5.5, maxzoom: 9, paint: COUNTY },
    road("far-minor", "far", null, [">=", ["get", "k"], 2], "#55606c", [5, .3, 7, 1], 5.5, 7), road("far-us", "far", null, ["==", ["get", "k"], 1], "#8793a0", [4, .4, 7, 1.3], 4, 7), road("far-fwy", "far", null, ["==", ["get", "k"], 0], "#d3dae2", [3, .8, 7, 2.2], 3, 7),
    road("near-local", M, T, cls("minor", "service", "track"), "#3d4650", [11, .5, 14, 2], 11, 24), road("near-minor", M, T, cls("secondary", "tertiary"), "#66717d", [8, .8, 11, 1.6, 14, 3], 8, 24),
    road("near-us", M, T, cls("primary", "trunk"), "#98a4b1", [7, 1.3, 11, 2.4, 14, 4], 7, 24), road("near-fwy", M, T, cls("motorway"), "#d3dae2", [7, 2.2, 11, 3.4, 14, 5], 7, 24));
  const halo = { "text-color": "#fff", "text-halo-color": "#0b0d10", "text-halo-width": 1.8 }, font = ["Noto Sans Bold"], ref = ["to-string", ["get", "ref"]], net = ["to-string", ["get", "network"]];
  s.layers = s.layers.filter(l => l.type !== "symbol" || /state|water/.test(l.id));
  s.layers.push({ id: "road-name", type: "symbol", source: M, "source-layer": "transportation_name", minzoom: 12, filter: ["all", ["has", "name"], ["!=", ["geometry-type"], "Point"], cls("primary", "trunk", "secondary", "tertiary", "minor", "track", "service")],
      layout: { "symbol-placement": "line", "symbol-spacing": 170, "symbol-sort-key": ["match", ["get", "class"], ["primary", "trunk"], 0, "secondary", 1, "tertiary", 2, 3], "text-size": ["match", ["get", "class"], ["primary", "trunk", "secondary", "tertiary"], 13.5, 12], "text-max-angle": 40, "text-font": font, "text-padding": 1, "text-field": ["get", "name"] }, paint: { ...halo, "text-color": "#dfe6ee" } },
    { id: "exit", type: "symbol", source: M, "source-layer": "transportation_name", minzoom: 10, filter: ["all", ["==", ["geometry-type"], "Point"], cls("motorway"), ["!=", ref, ""]],
      layout: { "text-field": ["concat", "Exit ", ref], "text-size": 12, "text-font": font, "text-offset": [0, 1.1], "text-padding": 4 }, paint: { ...halo, "text-color": "#8fe3a8" } },
    { id: "shield", type: "symbol", source: M, "source-layer": "transportation_name", minzoom: 6, filter: ["all", ["!=", ["geometry-type"], "Point"], ["!=", ref, ""], ["<=", ["length", ref], 4], ["match", net, ["us-interstate", "us-highway", "us-state"], true, false], ["any", ["==", net, "us-interstate"], ["all", ["==", net, "us-highway"], [">=", ["zoom"], 7]], [">=", ["zoom"], 8.5]]],
      layout: { "symbol-placement": "line", "symbol-spacing": 230, "text-rotation-alignment": "viewport", "icon-rotation-alignment": "viewport", "symbol-sort-key": ["match", net, "us-interstate", 0, "us-highway", 1, 2],
        "icon-image": ["concat", net, ["case", [">", ["length", ref], 2], "-wide", ""]], "text-field": ref, "text-size": ["match", net, "us-interstate", 12, 12.5], "text-font": font, "text-offset": ["match", net, "us-interstate", ["literal", [0, .18]], ["literal", [0, 0]]], "icon-padding": 3, "text-padding": 0 },
      paint: { "text-color": ["match", net, "us-interstate", "#fff", "#111"] } },
    // US highway numbers for wider views, where the street map leaves them out.
    { id: "us-far", type: "symbol", source: "us", minzoom: 5.5, maxzoom: 12, filter: ["case", ["==", ["get", "k"], "I"], ["<", ["zoom"], 8.5], [">=", ["zoom"], 7]],
      layout: { "symbol-sort-key": ["match", ["get", "k"], "I", 0, 1], "icon-image": ["concat", ["match", ["get", "k"], "I", "us-interstate", "us-highway"], ["case", [">", ["length", ["get", "ref"]], 2], "-wide", ""]], "text-field": ["get", "ref"], "text-size": 12, "text-font": font,
        "text-offset": ["match", ["get", "k"], "I", ["literal", [0, .18]], ["literal", [0, 0]]], "icon-padding": ["interpolate", ["linear"], ["zoom"], 6, ["literal", [24]], 8, ["literal", [18]], 10, ["literal", [6]]], "text-padding": 0 }, paint: { "text-color": ["match", ["get", "k"], "I", "#fff", "#111"] } },
    { id: "places", type: "symbol", source: M, "source-layer": "place", minzoom: 10, filter: cls("city", "town", "village", "hamlet"),
      layout: { "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]], "text-font": font, "symbol-sort-key": ["get", "rank"], "text-size": ["match", ["get", "class"], "city", 20, "town", 17, 13], "text-padding": 3 }, paint: halo },
    { id: "towns", type: "symbol", source: "towns", maxzoom: 10, filter: [">=", ["get", "pop"], ["step", ["zoom"], 50000, 5, 15000, 6, 4000, 7, 900, 8, 250, 9, 0]],
      layout: { "text-field": ["get", "n"], "text-font": font, "symbol-sort-key": ["get", "i"], "text-size": ["interpolate", ["linear"], ["zoom"], 5, ["case", [">", ["get", "pop"], 100000], 15, 12], 10, ["case", [">", ["get", "pop"], 20000], 20, 15]], "text-padding": ["interpolate", ["linear"], ["zoom"], 5, 12, 9, 3] }, paint: halo });
  return s; });
  return style.then(s => { const c = structuredClone(s); for (const l of c.layers) { if (l.id === "sat") l.layout.visibility = base === "sat" ? "visible" : "none"; if (ROADS[l.id]) l.paint["line-color"] = shade(l.id, base === "sat"); if (l.id === "county" || l.id === "county-far") l.paint["line-color"] = "#6d7986"; } return c; }).catch(() => { style = null; return USGS; });
}
// Towns and far-out highways come from the app's own files.
// Highway signs, drawn here so nothing else has to download.
function signs(map) {
  const make = (name, w, h, draw) => { const k = 3, c = document.createElement("canvas"); c.width = w * k; c.height = h * k; const x = c.getContext("2d"); x.scale(k, k); x.lineJoin = "round"; draw(x, w, h); if (!map.hasImage(name)) map.addImage(name, x.getImageData(0, 0, w * k, h * k), { pixelRatio: k }); };
  const crest = (x, w, h) => { x.beginPath(); x.moveTo(w * .2, 1.5); x.quadraticCurveTo(w * .35, 3.6, w * .5, 1.8); x.quadraticCurveTo(w * .65, 3.6, w * .8, 1.5); x.quadraticCurveTo(w * .98, h * .3, w - 1.5, h * .5); x.quadraticCurveTo(w * .92, h * .82, w * .5, h - 1.2); x.quadraticCurveTo(w * .08, h * .82, 1.5, h * .5); x.quadraticCurveTo(w * .02, h * .3, w * .2, 1.5); x.closePath(); };
  for (const [end, w] of [["", 25], ["-wide", 31]]) {
    make("us-interstate" + end, w, 25, (x, w, h) => { crest(x, w, h); x.save(); x.clip(); x.fillStyle = "#1b4fa8"; x.fillRect(0, 0, w, h); x.fillStyle = "#c8202c"; x.fillRect(0, 0, w, 7); x.fillStyle = "#fff"; x.fillRect(0, 7, w, 1); x.restore(); crest(x, w, h); x.strokeStyle = "#fff"; x.lineWidth = 1.6; x.stroke(); });
    make("us-highway" + end, w, 24, (x, w, h) => { crest(x, w, h); x.fillStyle = "#fff"; x.fill(); x.strokeStyle = "#111"; x.lineWidth = 1.5; x.stroke(); });
    make("us-state" + end, w, 20, (x, w, h) => { x.beginPath(); x.roundRect(1, 1, w - 2, h - 2, 7); x.fillStyle = "#fff"; x.fill(); x.strokeStyle = "#111"; x.lineWidth = 1.4; x.stroke(); });
  }
}
export function fillMap(map) {
  if (!map.getSource("towns")) return;
  signs(map);
  const get = u => fetch(u).then(r => { if (!r.ok) throw new Error(u); return r.json(); });
  data = data || Promise.all([
    get("places.json").then(l => fc(l.filter(p => !/[(]/.test(p[0])).map((p, i) => ({ type: "Feature", properties: { n: p[0], pop: p[4], i }, geometry: { type: "Point", coordinates: [p[3], p[2]] } })))),
    get("roads.json").then(g => {
      const xy = []; let y = 0, x = 0; for (let i = 0; i < g.n.length; i += 2) { y += g.n[i]; x += g.n[i + 1]; xy.push([x / 100, y / 100]); }
      const by = [[], [], []];
      for (const e of g.e) { const l = [xy[e[0]]]; let [px, py] = l[0]; for (let i = 4; i < e.length; i += 2) { py += e[i] / 100; px += e[i + 1] / 100; l.push([px, py]); } l.push(xy[e[1]]); by[Math.min(e[3], 2)].push(l); }
      return fc(by.map((c, k) => ({ type: "Feature", properties: { k }, geometry: { type: "MultiLineString", coordinates: c } })));
    }),
    get("counties.json").then(l => fc([{ type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: l.map(a => { const o = []; for (let i = 0, x = 0, y = 0; i < a.length; i += 2) o.push([(x += a[i]) / 500, (y += a[i + 1]) / 500]); return o; }) } }])).catch(() => fc([])),
    get("us-signs.json").then(o => fc(Object.entries(o).flatMap(([ref, a]) => a.flatMap((v, i) => i % 2 ? [] : [{ type: "Feature", properties: { ref: ref.slice(1), k: ref[0] }, geometry: { type: "Point", coordinates: [v, a[i + 1]] } }])))).catch(() => fc([]))]);
  data.then(([t, r, c, u]) => { map.getSource("us")?.setData(u); map.getSource("towns")?.setData(t); map.getSource("far")?.setData(r); map.getSource("counties")?.setData(c); }).catch(e => { data = null; console.warn(e.message); });
}
