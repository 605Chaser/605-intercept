// 605 Intercept alert sender. One Durable Object keeps the watch list and wakes itself every
// minute while anyone is watching a target or a drive. The only location it ever gets is the route of a drive you ask
// it to watch. That is deleted when you stop it or when the drive should be over, and it is never sent back out.
import { DurableObject } from "cloudflare:workers";
import { newKeys, send } from "./push.js";
import * as R from "./rules.js";

const DATA = "https://raw.githubusercontent.com/605Chaser/605-intercept/data/targets.json";
const JOB = "https://api.github.com/repos/605Chaser/605-intercept/actions/workflows/score.yml/dispatches";
const NWS = "https://api.weather.gov/alerts/active";
const UA = "605-intercept (github.com/605Chaser/605-intercept)";
const MIN = 60e3, MAX_PER_PHONE = 3, MAX_TOTAL = 200;
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

const json = (o, status = 200) => Response.json(o, { status, headers: { "Cache-Control": "no-store" } });
class Bad extends Error {}

function checkSub(s) {
  let u;
  try { u = new URL(s.endpoint); } catch { throw new Bad("Bad subscription"); }
  if (u.protocol !== "https:" || s.endpoint.length > 1000 || !PUSH_HOSTS.some(h => h.test(u.hostname))) throw new Bad("Unknown push service");
  if (!/^[\w-]{86,88}$/.test(s.keys?.p256dh || "") || !/^[\w-]{20,24}$/.test(s.keys?.auth || "")) throw new Bad("Bad subscription keys");
  return { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
}
function checkTarget(t) {
  const txt = v => { if (typeof v !== "string" || !v || v.length > 60) throw new Bad("Bad target"); return v; };
  const num = (v, lo, hi) => { if (typeof v !== "number" || !(v >= lo && v <= hi)) throw new Bad("Bad target"); return v; };
  if (!["tornado", "hail", "wind", "winter"].includes(t?.mode) || !/^\d{4}-\d\d-\d\d$/.test(t.date)) throw new Bad("Bad target");
  const end = Date.parse(t.end);
  if (!(end > Date.now() - 36e5 && end < Date.now() + 4 * 864e5)) throw new Bad("That target is over");
  return {
    mode: t.mode, date: t.date, near: txt(t.near), lat: num(t.lat, 20, 55), lon: num(t.lon, -130, -60), end,
    stage: { name: txt(t.staging?.name), lat: num(t.staging.lat, 20, 55), lon: num(t.staging.lon, -130, -60) },
    score: num(t.score, 0, 100), run: txt(t.run), fixed: t.fixed === true
  };
}
function checkDrive(d) {
  const bad = () => { throw new Bad("Bad route"); };
  const num = (v, lo, hi) => typeof v === "number" && v >= lo && v <= hi ? v : bad();
  const txt = v => typeof v === "string" && v && v.length <= 60 ? v : bad();
  if (!Array.isArray(d?.pts) || d.pts.length < 2 || d.pts.length > 100) bad();
  let far = -1;
  const pts = d.pts.map(p => {
    if (!Array.isArray(p) || !(num(p[2], 0, 3500) > far)) bad();
    far = p[2];
    return [num(p[0], 20, 55), num(p[1], -130, -60), p[2], txt(p[3]), /^[A-Z]{2}Z\d{3}$/.test(p[4] || "") ? p[4] : null];
  });
  if (pts.filter(p => p[4]).length < pts.length * 0.8) throw new Bad("Could not look up the warning zones on your route. Try again.");
  return { to: txt(d.to), hours: num(d.hours, 0.05, 60), pts };
}
const targetId = t => `${t.mode}-${t.date}-${t.lat.toFixed(1)}-${t.lon.toFixed(1)}`;

export class Watcher extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS watch (endpoint TEXT, id TEXT, sub TEXT, tz TEXT, w TEXT, seen TEXT, PRIMARY KEY (endpoint, id));
      CREATE TABLE IF NOT EXISTS test (endpoint TEXT PRIMARY KEY, sub TEXT, due INTEGER, result TEXT);
      CREATE TABLE IF NOT EXISTS drive (endpoint TEXT PRIMARY KEY, sub TEXT, tz TEXT, d TEXT, seen TEXT);
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);`);
  }
  get(k, d = null) { const r = this.sql.exec("SELECT v FROM kv WHERE k = ?", k).toArray()[0]; return r ? JSON.parse(r.v) : d; }
  put(k, v) { this.sql.exec("INSERT OR REPLACE INTO kv VALUES (?, ?)", k, JSON.stringify(v)); }
  count(q, ...a) { return this.sql.exec(`SELECT COUNT(*) AS n FROM watch ${q}`, ...a).one().n; }
  async keys() {
    let k = this.get("keys");
    if (!k) await this.ctx.blockConcurrencyWhile(async () => { k = this.get("keys"); if (!k) { k = await newKeys(); this.put("keys", k); } });
    return k;
  }
  async wake(at) {
    const cur = await this.ctx.storage.getAlarm();
    if (cur === null || cur > at || cur < Date.now() - 2 * MIN) await this.ctx.storage.setAlarm(at);
  }

  async publicKey() { return (await this.keys()).pub; }

  async watch(sub, t, tz, origin) {
    const id = targetId(t), old = this.sql.exec("SELECT id FROM watch WHERE endpoint = ?", sub.endpoint).toArray();
    if (!old.some(o => o.id === id)) {
      if (old.length >= MAX_PER_PHONE) throw new Bad(`You can watch ${MAX_PER_PHONE} targets at once. Stop one first.`);
      if (this.count("") >= MAX_TOTAL) throw new Bad("The alert list is full");
      const w = { id, ...t, state: { lat: t.lat, lon: t.lon, near: t.near, score: t.score, run: t.run, missed: 0 } };
      this.sql.exec("INSERT INTO watch VALUES (?, ?, ?, ?, ?, ?)", sub.endpoint, id, JSON.stringify(sub), tz, JSON.stringify(w), JSON.stringify({}));
    } else {                                                // same spot, but now locked or unlocked
      const w = JSON.parse(this.sql.exec("SELECT w FROM watch WHERE endpoint = ? AND id = ?", sub.endpoint, id).one().w);
      if (!!w.fixed !== t.fixed) this.sql.exec("UPDATE watch SET w = ? WHERE endpoint = ? AND id = ?", JSON.stringify({ ...w, fixed: t.fixed }), sub.endpoint, id);
    }
    this.put("origin", origin);
    await this.wake(Date.now() + 1000);
    return this.status(sub.endpoint);
  }
  unwatch(endpoint, id) {
    this.sql.exec("DELETE FROM watch WHERE endpoint = ? AND id = ?", endpoint, id);
    return this.status(endpoint);
  }
  // One drive per phone. Starting again replaces the old route.
  async drive(sub, d, tz, origin) {
    const had = this.sql.exec("SELECT seen FROM drive WHERE endpoint = ?", sub.endpoint).toArray()[0];
    if (!had && this.drives() >= MAX_TOTAL) throw new Bad("The alert list is full");
    this.sql.exec("INSERT OR REPLACE INTO drive VALUES (?, ?, ?, ?, ?)", sub.endpoint, JSON.stringify(sub), tz,
      JSON.stringify({ ...d, start: Date.now() }), had ? had.seen : "{}");
    this.put("origin", origin);
    this.put("lastRoadTry", 0); this.put("lastRun", 0);     // check this route right away
    await this.wake(Date.now() + 1000);
    return this.status(sub.endpoint);
  }
  undrive(endpoint) {
    this.sql.exec("DELETE FROM drive WHERE endpoint = ?", endpoint);
    return this.status(endpoint);
  }
  drives() { return this.sql.exec("SELECT COUNT(*) AS n FROM drive").one().n; }
  busy() { return this.count("") + this.drives(); }
  async test(sub, origin) {
    const prev = this.sql.exec("SELECT due FROM test WHERE endpoint = ?", sub.endpoint).toArray()[0];
    if (prev && Date.now() - prev.due < 5000) throw new Bad("A test was just sent. Wait a few seconds.");
    if (this.sql.exec("SELECT COUNT(*) AS n FROM test WHERE result IS NULL").one().n > 50) throw new Bad("Too many tests right now");
    this.put("origin", origin);
    const due = Date.now() + 10000;
    this.sql.exec("INSERT OR REPLACE INTO test VALUES (?, ?, ?, NULL)", sub.endpoint, JSON.stringify(sub), due);
    await this.wake(due);
    return this.status(sub.endpoint);
  }
  status(endpoint) {
    const rows = this.sql.exec("SELECT id, w FROM watch WHERE endpoint = ?", endpoint).toArray();
    const dr = this.sql.exec("SELECT d FROM drive WHERE endpoint = ?", endpoint).toArray()[0], d = dr && JSON.parse(dr.d);
    return {
      watching: rows.map(r => { const w = JSON.parse(r.w); return { id: r.id, mode: w.mode, date: w.date, near: w.fixed ? w.near : w.state.near, score: w.state.score, own: !w.score, end: w.end }; }),
      drive: d ? { to: d.to, start: d.start, end: R.driveEnd(d) } : null, lastRoad: this.get("lastRoad"),
      lastNws: this.get("lastNws"), lastModel: this.get("lastModel"),
      test: this.sql.exec("SELECT due, result FROM test WHERE endpoint = ?", endpoint).toArray()[0] || null
    };
  }
  // Starts the GitHub scoring job when targets are getting old. GitHub's own timer is unreliable.
  async refreshTargets() {
    const now = Date.now(), last = this.get("dispatch", {});
    let token = this.env.GITHUB_KEY;
    if (now - this.get("lastLook", 0) < 5 * MIN) return;
    this.put("lastLook", now);
    // Copying can add spaces, quotes or a "Bearer" in front. Clean that up, and describe a bad key without showing it.
    token = (token || "").replace(/\s+/g, "").replace(/^["']|["']$/g, "").replace(/^Bearer/i, "");
    if (!token) { this.put("dispatch", { ...last, note: "no key" }); return; }
    const looks = /^github_pat_\w{82}$/.test(token) ? "key looks right"
      : token.startsWith("github_pat_") ? `key is the wrong length (${token.length}, expected 93)` : "key does not start with github_pat_";
    if (last.note === "started" && now - last.at < 25 * MIN) return;
    let age = Infinity;
    try {
      const r = await fetch(DATA, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
      if (r.ok) { const g = Date.parse((await r.json()).generated); this.put("lastModel", g); age = now - g; }
    } catch (e) { console.log("age check", String(e)); }
    if (age < 50 * MIN) return;
    let note;
    try {
      const r = await fetch(JOB, {
        method: "POST", signal: AbortSignal.timeout(20000), body: JSON.stringify({ ref: "main" }),
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": UA, "Content-Type": "application/json" }
      });
      note = r.ok ? "started" : `GitHub said ${r.status}, ${looks}`;
    } catch (e) { note = "no answer from GitHub"; }
    if (note !== "started") console.log("refresh failed:", note);
    this.put("dispatch", { at: now, note });
  }
  async health() {
    await this.tick();
    return { targetsScored: this.get("lastModel"), lastStart: this.get("dispatch"), watching: this.count(""), drives: this.drives(), warningsChecked: this.get("lastNws"), lastLook: this.get("lastLook") };
  }
  // Two timers keep this going: this alarm, which always sets the next one, and Cloudflare's cron.
  nextAlarm() {
    const t = this.sql.exec("SELECT MIN(due) AS d FROM test WHERE result IS NULL").one().d, soon = Date.now() + 1000;
    const next = [Math.max(this.get("lastLook", 0) + 10 * MIN, soon)];
    if (t) next.push(Math.max(t, soon));
    if (this.busy()) next.push(Math.max(this.get("lastRun", 0) + MIN, soon));
    return Math.min(...next);
  }
  async tick() { await this.wake(this.nextAlarm()); }

  async alarm() {
    try { await this.runTests(); } catch (e) { console.log("test error", String(e)); }
    // Checks run at most once a minute, even when a test wakes us early.
    if (this.busy() && Date.now() - this.get("lastRun", 0) >= 50e3) {
      this.put("lastRun", Date.now());
      try { await this.check(); } catch (e) { console.log("check error", String(e)); }
    }
    this.sql.exec("DELETE FROM test WHERE due < ?", Date.now() - 864e5);
    try { await this.refreshTargets(); } catch (e) { console.log("refresh error", String(e)); }
    await this.ctx.storage.setAlarm(this.nextAlarm());
  }

  async push(sub, msg, ttl) {
    const r = await send(await this.keys(), sub, { url: "./", ...msg }, this.get("origin"), ttl);
    if (r === "gone") for (const t of ["watch", "drive"]) this.sql.exec(`DELETE FROM ${t} WHERE endpoint = ?`, sub.endpoint);
    return r;
  }
  async runTests() {
    for (const r of this.sql.exec("SELECT * FROM test WHERE result IS NULL AND due <= ?", Date.now() + 200).toArray()) {
      const res = await this.push(JSON.parse(r.sub), { title: "Test alert from 605 Intercept", body: "This phone can get alerts when the app is closed.", tag: "test" }, 300);
      this.sql.exec("UPDATE test SET result = ? WHERE endpoint = ?", res, r.endpoint);
    }
  }
  async nws(q) {
    const r = await fetch(`${NWS}?${q}`, { headers: { "User-Agent": UA, Accept: "application/geo+json" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`NWS ${r.status}`);
    return (await r.json()).features;
  }

  async checkDrives(storms, now) {
    for (const r of this.sql.exec("SELECT endpoint, sub, d FROM drive").toArray()) {
      const d = JSON.parse(r.d);
      if (now < R.driveEnd(d)) continue;
      this.sql.exec("DELETE FROM drive WHERE endpoint = ?", r.endpoint);      // the route goes first, whatever happens next
      await this.push(JSON.parse(r.sub), { title: "Drive warnings are off", body: `You should be in ${d.to} by now. Your route was deleted. Still driving? Open the app and start it again.`, tag: "drive" }, 3600);
    }
    if (!this.drives()) return;
    // Blizzard, ice and wind warnings cover whole zones and change slowly. One nationwide request every five minutes.
    let roads = null;
    if (now - this.get("lastRoadTry", 0) >= 5 * MIN) {
      this.put("lastRoadTry", now);
      try { roads = await this.nws(`status=actual&event=${encodeURIComponent([...R.ROAD].join(","))}`); this.put("lastRoad", Date.now()); }
      catch (e) { this.put("lastRoadTry", now - 4 * MIN); console.log("road check", String(e)); }
    }
    for (const r of this.sql.exec("SELECT * FROM drive").toArray()) {
      const d = JSON.parse(r.d), seen = JSON.parse(r.seen);
      const hits = R.driveHits(d, [...(storms || []), ...(roads || [])], now).filter(h => !seen[h.key]);
      if (!hits.length || (await this.push(JSON.parse(r.sub), R.driveMessage(hits, r.tz, now), 900)) !== "ok") continue;
      hits.forEach(h => { seen[h.key] = now; });
      this.sql.exec("UPDATE drive SET seen = ? WHERE endpoint = ?", JSON.stringify(seen), r.endpoint);
      for (const w of this.sql.exec("SELECT id, seen FROM watch WHERE endpoint = ?", r.endpoint).toArray())
        this.sql.exec("UPDATE watch SET seen = ? WHERE endpoint = ? AND id = ?", JSON.stringify({ ...JSON.parse(w.seen), ...Object.fromEntries(hits.map(h => [h.key, now])) }), r.endpoint, w.id);
    }
  }

  async check() {
    const now = Date.now(), any = this.count(""), modelDue = any && now - this.get("lastModelTry", 0) >= 10 * MIN, areaDue = any && now - this.get("lastArea", 0) >= 5 * MIN;
    for (const r of this.sql.exec("SELECT endpoint, id, w FROM watch").toArray())
      if (JSON.parse(r.w).end < now - 2 * 36e5) this.sql.exec("DELETE FROM watch WHERE endpoint = ? AND id = ?", r.endpoint, r.id);

    // 1. Storm warnings nationwide, once a minute, in one request.
    let storms = null;
    try {
      storms = await this.nws(`status=actual&event=${encodeURIComponent(Object.keys({ ...R.STORM, ...R.DRIVE }).join(","))}`);
      this.put("lastNws", Date.now());
    } catch (e) { console.log("storm check", String(e)); }

    // Drives first, so one warning that touches both your road and your target is only sent once.
    await this.checkDrives(storms, now);

    // 2. Watches and winter products by point, every five minutes.
    const area = new Map();
    if (areaDue) {
      this.put("lastArea", now);
      const pts = [...new Set(this.sql.exec("SELECT w FROM watch").toArray().map(r => pt(JSON.parse(r.w))))];
      const turn = this.get("turn", 0) % Math.max(pts.length, 1);   // rotate if there are ever more than 25 places
      const pick = [...pts.slice(turn), ...pts.slice(0, turn)].slice(0, 25);
      this.put("turn", pts.length > 25 ? turn + 25 : 0);
      for (let i = 0; i < pick.length; i += 5)
        await Promise.all(pick.slice(i, i + 5).map(async p => {
          try { area.set(p, (await this.nws(`status=actual&point=${p}`)).filter(f => R.AREA.has(f.properties.event) && R.live(f, now))); }
          catch (e) { console.log("area check", String(e)); }
        }));
    }

    // 3. New model scoring, every ten minutes.
    let model = null;
    if (modelDue) {
      this.put("lastModelTry", now);
      try {
        const r = await fetch(DATA, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error(r.status);
        model = await r.json();
        this.put("lastModel", Date.parse(model.generated));
      } catch (e) { console.log("model check", String(e)); }
    }

    for (const row of this.sql.exec("SELECT * FROM watch").toArray()) {
      const w = JSON.parse(row.w), seen = JSON.parse(row.seen), sub = JSON.parse(row.sub), before = row.w + row.seen;
      const say = async (msg, ttl) => (await this.push(sub, msg, ttl)) === "ok";
      const spot = w.fixed ? w : { ...w, lat: w.state.lat, lon: w.state.lon, near: w.state.near, stage: w.state.stage || w.stage };
      if (storms) {
        const hits = R.stormHits(spot, storms, now).filter(h => !seen[h.key]);
        // Only mark as seen once the phone's push service accepted it, so a failure is tried again.
        if (hits.length && await say(R.stormMessage(spot, hits, row.tz), 900)) hits.forEach(h => { seen[h.key] = now; });
      }
      const feats = area.get(pt(w));
      if (feats) {
        const list = feats.map(f => ({ key: R.alertKey(f), event: f.properties.event, ends: f.properties.ends || f.properties.expires })).filter(a => !seen[a.key])
          .sort((a, b) => R.rank(a.event) - R.rank(b.event));
        // What was already in effect when you tapped Watch is on the card, so stay quiet about it.
        if (!w.primed) { list.forEach(a => { seen[a.key] = now; }); w.primed = true; }
        else if (list.length && await say(R.areaMessage(spot, list, row.tz), 3600)) list.forEach(a => { seen[a.key] = now; });
      }
      if (model) {
        // A town you picked yourself has no model target to compare with.
        const c = w.score ? R.targetChange(w, model) : { state: w.state, msg: null };
        if (c.msg && w.fixed) c.msg.body += ` Your locked target is still ${w.near}.`;
        if (!c.msg || await say(c.msg, 7200)) w.state = c.state;
        const old = now - Date.parse(model.generated) > 4 * 36e5;
        if (old && !w.staleTold) w.staleTold = await say({ title: "Model data is old", body: `Scoring has not updated in over 4 hours. Do not rely on the target near ${w.state.near}.`, tag: "stale" }, 3600);
        if (!old) w.staleTold = false;
      }
      for (const k in seen) if (seen[k] < now - 4 * 864e5) delete seen[k];
      const a = JSON.stringify(w), b = JSON.stringify(seen);
      if (a + b !== before) this.sql.exec("UPDATE watch SET w = ?, seen = ? WHERE endpoint = ? AND id = ?", a, b, row.endpoint, row.id);
    }
  }
}
const at = w => w.fixed ? w : w.state;                                         // follows the target if it moves, unless locked
const pt = w => `${+at(w).lat.toFixed(2)},${+at(w).lon.toFixed(2)}`;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const bot = env.WATCHER.get(env.WATCHER.idFromName("main"));
    try {
      if (req.method === "GET" && url.pathname === "/api/key") return json({ key: await bot.publicKey() });
      if (req.method === "GET" && url.pathname === "/api/health") return json(await bot.health());
      if (req.method !== "POST") return json({ error: "Not found" }, 404);
      if (req.headers.get("Origin") !== url.origin) return json({ error: "Not allowed" }, 403);
      const raw = await req.text();
      if (raw.length > (url.pathname === "/api/drive" ? 12000 : 5000)) throw new Bad("Too large");
      const b = JSON.parse(raw);
      const run = {
        "/api/watch": () => bot.watch(checkSub(b.sub), checkTarget(b.target), String(b.tz || "America/Chicago").slice(0, 40), url.origin),
        "/api/drive": () => bot.drive(checkSub(b.sub), checkDrive(b.drive), String(b.tz || "America/Chicago").slice(0, 40), url.origin),
        "/api/undrive": () => bot.undrive(String(b.endpoint)),
        "/api/unwatch": () => bot.unwatch(String(b.endpoint), String(b.id)),
        "/api/test": () => bot.test(checkSub(b.sub), url.origin),
        "/api/status": () => bot.status(String(b.endpoint))
      }[url.pathname];
      return run ? json(await run()) : json({ error: "Not found" }, 404);
    } catch (e) {
      const known = e instanceof Bad || e instanceof SyntaxError || /^(You can|A test|Too many|The alert)/.test(e.message);
      if (!known) console.log("api error", String(e));
      return json({ error: known && !(e instanceof SyntaxError) ? e.message : "Something went wrong. Try again." }, known ? 400 : 500);
    }
  },
  // Every 15 minutes: keep targets fresh, and restart the minute-by-minute checks if they ever stop.
  async scheduled(_, env) {
    const bot = env.WATCHER.get(env.WATCHER.idFromName("main"));
    await bot.tick();
    await bot.refreshTargets();
  }
};
