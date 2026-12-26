// The base map: free OpenFreeMap streets, restyled so roads and towns read over radar colors.
// Roads are quiet on black and brighter over satellite pictures.
const ROADS = { "far-minor": ["#55606c", "#a9b4c0"], "far-us": ["#8793a0", "#d5dde6"], "near-local": ["#3d4650", "#97a3af"], "near-minor": ["#66717d", "#c3cdd8"], "near-us": ["#98a4b1", "#e9eff5"], "near-fwy": ["#d3dae2", "#ffffff"], "far-fwy": ["#d3dae2", "#ffffff"] };
export function setBase(map, base) {
  if (!map.getLayer("sat")) return;
  map.setLayoutProperty("sat", "visibility", base === "sat" ? "visible" : "none");
  for (const [id, c] of Object.entries(ROADS)) map.setPaintProperty(id, "line-color", c[base === "sat" ? 1 : 0]);
}
export const fc = l => ({ type: "FeatureCollection", features: l });
const USGS = { version: 8, sources: { b: { type: "raster", tiles: ["https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}"], tileSize: 256, maxzoom: 16, attribution: "USGS The National Map" } }, layers: [{ id: "b", type: "raster", source: "b", paint: { "raster-brightness-max": .55, "raster-saturation": -.6 } }] };

let style, data;
export function mapStyle(base) {
  style = style || fetch("https://tiles.openfreemap.org/styles/dark", { signal: AbortSignal.timeout(8000) }).then(r => { if (!r.ok) throw 0; return r.json(); }).then(s => {
  s.layers = s.layers.filter(l => !(l["source-layer"] === "transportation" && l.type === "line") && !/^(place_(other|suburb|village|town|city|city_large)|highway_name)/.test(l.id) && !/^aeroway/.test(l.id));
  const at = s.layers.findIndex(l => l.type === "symbol"), edge = s.layers.find(l => l.id === "boundary_state");
  if (edge) edge.paint = { ...edge.paint, "line-color": "#8b97a5", "line-opacity": .8 };
  const road = (id, src, layer, filter, color, width, min, max) => ({ id, type: "line", source: src, ...(layer && { "source-layer": layer }), filter, minzoom: min, maxzoom: max, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": ["interpolate", ["linear"], ["zoom"], ...width] } });
  const cls = (...c) => ["match", ["get", "class"], c, true, false], T = "transportation", M = "openmaptiles";
  s.sources.sat = { type: "raster", tiles: ["https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}"], tileSize: 256, maxzoom: 16, attribution: "Satellite: USGS" };
  s.sources.far = { type: "geojson", data: fc([]) }; s.sources.towns = { type: "geojson", data: fc([]) };
  s.layers.splice(at < 0 ? s.layers.length : at, 0,
    // Zoomed out, the street map only has freeways, so the app's own highway map fills in.
    { id: "sat", type: "raster", source: "sat", layout: { visibility: "none" }, paint: { "raster-brightness-max": .62, "raster-saturation": -.15 } },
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
  return s; });
  return style.then(s => { const c = structuredClone(s); for (const l of c.layers) { if (l.id === "sat") l.layout.visibility = base === "sat" ? "visible" : "none"; if (ROADS[l.id]) l.paint["line-color"] = ROADS[l.id][base === "sat" ? 1 : 0]; } return c; }).catch(() => { style = null; return USGS; });
}
// Towns and far-out highways come from the app's own files.
export function fillMap(map) {
  if (!map.getSource("towns")) return;
  const get = u => fetch(u).then(r => { if (!r.ok) throw new Error(u); return r.json(); });
  data = data || Promise.all([
    get("places.json").then(l => fc(l.filter(p => !/[(]/.test(p[0])).map((p, i) => ({ type: "Feature", properties: { n: p[0], pop: p[4], i }, geometry: { type: "Point", coordinates: [p[3], p[2]] } })))),
    get("roads.json").then(g => {
      const xy = []; let y = 0, x = 0; for (let i = 0; i < g.n.length; i += 2) { y += g.n[i]; x += g.n[i + 1]; xy.push([x / 100, y / 100]); }
      const by = [[], [], []];
      for (const e of g.e) { const l = [xy[e[0]]]; let [px, py] = l[0]; for (let i = 4; i < e.length; i += 2) { py += e[i] / 100; px += e[i + 1] / 100; l.push([px, py]); } l.push(xy[e[1]]); by[Math.min(e[3], 2)].push(l); }
      return fc(by.map((c, k) => ({ type: "Feature", properties: { k }, geometry: { type: "MultiLineString", coordinates: c } })));
    })]);
  data.then(([t, r]) => { map.getSource("towns")?.setData(t); map.getSource("far")?.setData(r); }).catch(e => { data = null; console.warn(e.message); });
}
