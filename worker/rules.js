// Decides what is worth an alert. No network or storage here, so it is easy to test.
export function miles(a, b, c, d) {
  const r = Math.PI / 180, h = Math.sin((c - a) * r / 2) ** 2 +
    Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 7917.6 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Storm warnings are drawn as polygons. Distance is 0 inside, otherwise miles to the nearest edge.
export function polygonMiles(lat, lon, ring) {
  const kx = 69.17 * Math.cos(lat * Math.PI / 180), ky = 69.05;
  const p = ring.map(([x, y]) => [(x - lon) * kx, (y - lat) * ky]);
  let inside = false, best = Infinity;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [x1, y1] = p[j], [x2, y2] = p[i];
    if ((y1 > 0) !== (y2 > 0) && 0 < (x2 - x1) * -y1 / (y2 - y1) + x1) inside = !inside;
    const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy));
  }
  return inside ? 0 : best;
}

export const STORM = { "Tornado Warning": 40, "Severe Thunderstorm Warning": 25, "Snow Squall Warning": 25, "Flash Flood Warning": 10 };
export const AREA = new Set(["Tornado Watch", "Severe Thunderstorm Watch", "Winter Storm Warning", "Winter Storm Watch",
  "Blizzard Warning", "Ice Storm Warning", "Lake Effect Snow Warning", "Winter Weather Advisory", "High Wind Warning"]);

// The same warning is reissued many times. VTEC gives it one stable identity,
// and a jump in tornado threat (such as a tornado emergency) counts as new.
export function alertKey(f) {
  const p = f.properties, v = (p.parameters?.VTEC?.[0] || "").replace(/^\/|\/$/g, "").split(".");
  const id = v.length >= 6 ? v.slice(2, 6).join(".") : p.id || f.id;
  const threat = p.parameters?.tornadoDamageThreat?.[0] || "";
  const seen = /OBSERVED/i.test(p.parameters?.tornadoDetection?.[0] || "") ? "OBS" : "";
  return [id, threat, seen].join("|");
}
export function live(f, now) {
  const p = f.properties;
  return p.messageType !== "Cancel" && p.status !== "Test" && !(p.expires && new Date(p.expires) < now);
}

export function stormHits(w, feats, now) {
  const out = [];
  for (const f of feats) {
    const reach = STORM[f.properties.event];
    if (!reach || !f.geometry || !live(f, now)) continue;
    const rings = f.geometry.type === "Polygon" ? [f.geometry.coordinates[0]] : f.geometry.coordinates.map(c => c[0]);
    let best = null;
    for (const [name, la, lo] of [[w.near, w.lat, w.lon], [w.stage.name, w.stage.lat, w.stage.lon]])
      for (const r of rings) {
        const d = polygonMiles(la, lo, r);
        if (!best || d < best.d) best = { d, name };
      }
    if (best.d <= reach) out.push({ key: alertKey(f), event: title(f), ...best, area: f.properties.areaDesc, ends: f.properties.ends || f.properties.expires });
  }
  return out.sort((a, b) => rank(a.event) - rank(b.event) || a.d - b.d);
}
function title(f) {
  const t = f.properties.parameters?.tornadoDamageThreat?.[0];
  if (f.properties.event === "Tornado Warning" && t === "CATASTROPHIC") return "TORNADO EMERGENCY";
  if (f.properties.event === "Tornado Warning" && t === "CONSIDERABLE") return "PDS Tornado Warning";
  return f.properties.event;
}
export const rank = e => /TORNADO EMERGENCY/.test(e) ? 0 : /Tornado Warning/.test(e) ? 1 : /Warning/.test(e) ? 2 : 3;

export function stormMessage(w, hits, tz) {
  const h = hits[0];
  const where = h.d < 1 ? `Covers ${h.name}` : `${Math.round(h.d)} mi from ${h.name}`;
  const until = h.ends ? `, until ${clock(h.ends, tz)}` : "";
  const more = hits.length > 1 ? ` Plus ${hits.length - 1} more nearby.` : "";
  return { title: h.event, body: `${where}${until}.${more} Check live radar.`, tag: h.key };
}
export function areaMessage(w, list, tz) {
  const h = list[0];
  return {
    title: h.event,
    body: `Issued for ${w.near}${h.ends ? `, until ${clock(h.ends, tz, true)}` : ""}.${list.length > 1 ? ` Also: ${list.slice(1).map(x => x.event).join(", ")}.` : ""}`,
    tag: h.key
  };
}
export function clock(iso, tz, day) {
  try {
    return new Date(iso).toLocaleString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", ...(day ? { weekday: "short" } : {}) });
  } catch { return new Date(iso).toISOString().slice(11, 16) + "Z"; }
}

// Compare a watched target with a fresh scoring run.
// Returns { state, msg }. state is what to remember, msg is null when nothing is worth saying.
export function targetChange(w, data) {
  const s = { ...w.state }, day = data.days.find(d => d.date === w.date);
  if (!day || day.run === s.run) return { state: s, msg: null };
  s.run = day.run;
  const kind = w.mode === "winter" ? "winter" : w.mode;
  const near = (day.modes[w.mode] || []).map(t => ({ t, d: miles(s.lat, s.lon, t.lat, t.lon) }))
    .filter(x => x.d <= 100).sort((a, b) => (b.t.score - b.d / 4) - (a.t.score - a.d / 4))[0];
  if (!near) {
    s.missed = (s.missed || 0) + 1;                      // wait for a second run before saying it is gone
    if (s.missed !== 2) return { state: s, msg: null };
    return { state: { ...s, score: 0 }, msg: { title: "Target dropped", body: `The last two model runs no longer show a ${kind} target near ${s.near}. It was ${w.state.score}.`, tag: `t${w.id}` } };
  }
  const { t, d } = near, back = s.missed >= 2;
  s.missed = 0;
  const next = { ...s, lat: t.lat, lon: t.lon, near: t.near, score: t.score, stage: t.staging };
  const line = `Score ${t.score}, was ${w.state.score}. Stage in ${t.staging.name}.`;
  if (back) return { state: next, msg: { title: "Target is back", body: `Now near ${t.near}. Score ${t.score}. Stage in ${t.staging.name}.`, tag: `t${w.id}` } };
  if (d >= 40) return { state: next, msg: { title: `Target moved ${Math.round(d)} mi`, body: `Now near ${t.near}. ${line}`, tag: `t${w.id}` } };
  if (t.score <= s.score - 20) return { state: next, msg: { title: "Target weaker", body: `Near ${t.near}. ${line}`, tag: `t${w.id}` } };
  if (t.score >= s.score + 20) return { state: next, msg: { title: "Target stronger", body: `Near ${t.near}. ${line}`, tag: `t${w.id}` } };
  return { state: s, msg: null };                        // small drift: keep comparing with the last reported spot
}

// ---------- warnings along a drive ----------
// The phone sends points about every 10 miles: [lat, lon, miles from the start, nearest town, NWS zone]. Nobody tracks
// the car. Where it could be now comes from the time since it left, with room for stops, slow roads and fast ones.
export const DRIVE = { "Tornado Warning": 20, "Severe Thunderstorm Warning": 12, "Snow Squall Warning": 12, "Dust Storm Warning": 12, "Flash Flood Warning": 5 };
export const ROAD = new Set(["Blizzard Warning", "Ice Storm Warning", "Winter Storm Warning", "Lake Effect Snow Warning", "High Wind Warning"]);
const HOUR = 36e5;
export const driveEnd = d => d.start + (d.hours * 1.3 + 1.5) * HOUR;
export function couldBe(d, now) {
  const h = Math.max(0, (now - d.start) / HOUR), total = d.pts.at(-1)[2], v = total / d.hours;
  return { back: Math.max(0, (h - 1) * v * 0.75 - 10), likely: Math.min(h * v * 1.1, total), front: h * v * 1.35 + 15, fast: v * 1.35, slow: v * 0.75, total };
}
export function driveHits(d, feats, now) {
  const at = couldBe(d, now), out = [];
  for (const f of feats) {
    const p = f.properties, reach = DRIVE[p.event], road = ROAD.has(p.event);
    if (!live(f, now) || !(road || (reach && f.geometry))) continue;
    const ends = Date.parse(p.ends || p.expires || "") || now + HOUR, begins = Date.parse(p.onset || "") || now;
    let hit = null;
    if (road) {
      const zones = new Set(p.geocode?.UGC || []);
      // Only when you could be there while it is in effect.
      hit = d.pts.find(q => q[4] && zones.has(q[4]) && q[2] >= at.back
        && now + Math.max(0, q[2] - at.front) / at.fast * HOUR <= ends && now + (Math.max(0, q[2] - at.back) / at.slow + 1) * HOUR >= begins);
    } else {
      const last = at.front + at.fast * ((ends - now) / HOUR + 0.5);
      const rings = f.geometry.type === "Polygon" ? [f.geometry.coordinates[0]] : f.geometry.coordinates.map(c => c[0]);
      let near = Infinity;                               // name the town where the road comes closest to it
      for (let i = 1; i < d.pts.length; i++) {
        const a = d.pts[i - 1], b = d.pts[i], n = Math.max(1, Math.ceil((b[2] - a[2]) / 4));
        if (b[2] < at.back || a[2] > last) continue;
        for (let k = 0; k <= n; k++) {
          const g = k / n, m = a[2] + g * (b[2] - a[2]), la = a[0] + g * (b[0] - a[0]), lo = a[1] + g * (b[1] - a[1]);
          if (m < at.back || m > last) continue;
          const far = Math.min(...rings.map(r => polygonMiles(la, lo, r)));
          if (far <= reach && far < near) { near = far; hit = [la, lo, m, g < 0.5 ? a[3] : b[3]]; }
        }
      }
    }
    if (hit) out.push({ key: alertKey(f), event: title(f), town: hit[3], ahead: Math.round((hit[2] - at.likely) / 5) * 5, road, begins, ends });
  }
  out.sort((a, b) => rank(a.event) - rank(b.event) || a.ahead - b.ahead);
  return out.filter((h, i) => out.findIndex(x => x.key === h.key) === i);     // one warning often comes in several pieces
}
export function driveMessage(hits, tz, now) {
  const h = hits[0], day = h.ends - now > 12 * HOUR;
  const time = h.begins > now + HOUR ? `, from ${clock(h.begins, tz, true)}` : `, until ${clock(h.ends, tz, day)}`;
  const far = h.ahead > 20 ? ` Roughly ${h.ahead} mi ahead if you have kept moving.` : " Close to where you should be by now.";
  const others = hits.slice(1, 3).map(x => `${x.event} near ${x.town}`), more = hits.length - 1 - others.length;
  return {
    title: `On your drive: ${h.event}`,
    body: `Near ${h.town}${time}.${far}${others.length ? ` Also: ${others.join(", ")}${more ? ` and ${more} more` : ""}.` : ""} ${h.road ? "Check road reports before you go on." : "Do not drive into it. Check live radar."}`,
    tag: h.key
  };
}
