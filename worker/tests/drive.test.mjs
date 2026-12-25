// Runs the real Worker locally with fake NWS, model and push servers.
// node worker/tests/drive.test.mjs   (needs: npm i miniflare@4 http_ece esbuild)
import assert from "node:assert";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import * as R from "../rules.js";
const req = createRequire(process.env.DEPS || import.meta.url);
const { Miniflare, Response } = req("miniflare"), ece = req("http_ece"), { build } = req("esbuild");

const out = await build({ entryPoints: [new URL("../index.js", import.meta.url).pathname], bundle: true, format: "esm", write: false, external: ["cloudflare:*"] });
const phone = crypto.createECDH("prime256v1"); phone.generateKeys();
const auth = crypto.randomBytes(16), b = x => x.toString("base64url");
const sub = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: b(phone.getPublicKey()), auth: b(auth) } };
const iso = h => new Date(Date.now() + h * 36e5).toISOString();

const world = { storms: [], road: [], area: [], pushes: [], pushStatus: 201, nws: 200 };
const T = (o = {}) => ({ near: "Winfield, KS", lat: 37.2, lon: -97, score: 70, staging: { name: "Winfield, KS", lat: 37.24, lon: -96.99 }, ...o });
const model = (run, ts) => ({ generated: iso(0), days: [{ date: "2027-05-01", run, modes: { tornado: ts, hail: [], wind: [], winter: [] } }] });
world.model = model("r1", [T()]);
const mf = new Miniflare({
  modules: true, script: out.outputFiles[0].text.replace(/(driveEnd = \(d\d*\) => )/, '$1d.to === "Soon, SD" ? d.start + 30000 : '), compatibilityDate: "2026-06-01",
  durableObjects: { WATCHER: { className: "Watcher", useSQLite: true } },
  serviceBindings: { ASSETS: () => new Response("app") },
  async outboundService(r) {
    const u = new URL(r.url);
    if (u.host === "api.weather.gov") {
      if (world.nws !== 200) return new Response("down", { status: world.nws });
      return Response.json({ features: u.searchParams.get("point") ? world.area : (u.searchParams.get("event") || "").includes("Blizzard") ? world.road : world.storms });
    }
    if (u.host === "raw.githubusercontent.com") return Response.json(world.model);
    if (u.host === "web.push.apple.com") {
      const jwt = r.headers.get("Authorization").match(/t=([^,]+), k=(.+)/), [h, p, s] = jwt[1].split(".");
      const raw = Buffer.from(jwt[2], "base64url");
      const key = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: b(raw.subarray(1, 33)), y: b(raw.subarray(33)) }, format: "jwk" });
      assert(crypto.verify("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")), "signature");
      const claims = JSON.parse(Buffer.from(p, "base64url"));
      assert.equal(claims.aud, "https://web.push.apple.com"); assert(claims.sub.startsWith("https://"));
      const plain = ece.decrypt(Buffer.from(await r.arrayBuffer()), { version: "aes128gcm", privateKey: phone, authSecret: b(auth) });
      if (world.pushStatus === 201) world.pushes.push(JSON.parse(plain));
      return new Response(null, { status: world.pushStatus });
    }
    throw new Error("unexpected host " + u.host);
  }
});
const O = "https://app.test";
const call = async (p, body, origin = O) => { const r = await mf.dispatchFetch(`${O}/api/${p}`, body ? { method: "POST", headers: { Origin: origin }, body: JSON.stringify(body) } : {}); return [r.status, await r.json()]; };
const ns = await mf.getDurableObjectNamespace("WATCHER"), bot = ns.get(ns.idFromName("main"));
const taken = () => world.pushes.splice(0).map(p => `${p.title}: ${p.body}`);
// Clear the once-a-minute style limits so each step checks right away, then let the alarm run.
const sleep = ms => new Promise(r => setTimeout(r, ms));

const tornado = (etn, lon = -97.1, extra = {}) => ({ id: "x" + Math.random(), geometry: { type: "Polygon", coordinates: [[[lon - .2, 37.1], [lon + .2, 37.1], [lon + .2, 37.4], [lon - .2, 37.4], [lon - .2, 37.1]]] },
  properties: { event: "Tornado Warning", status: "Actual", messageType: "Alert", expires: iso(.5), ends: iso(.5), areaDesc: "Cowley, KS", parameters: { VTEC: [`/O.NEW.KICT.TO.W.${etn}.270501T2200Z-270501T2300Z/`], ...extra } } });

// A drive west on I-90: 60 points, 5 miles apart in longitude terms, 300 miles in 5 hours.
const H = 36e5, now = Date.now(), perMile = 1 / 50.2;
const pts = Array.from({ length: 31 }, (_, i) => [43.7, +(-96.7 - i * 10 * perMile).toFixed(3), i * 10, `Mile ${i * 10}, SD`, `SDZ${String(100 + Math.floor(i / 3)).padStart(3, "0")}`]);
const d = (ago = 0) => ({ to: "Rapid City, SD", hours: 5, pts, start: now - ago * H });
let n = 0;
const box = (mile, event = "Tornado Warning", mins = 45, off = 0) => { const x = -96.7 - mile * perMile; return { geometry: { type: "Polygon", coordinates: [[[x - .1, 43.6 + off], [x + .1, 43.6 + off], [x + .1, 43.8 + off], [x - .1, 43.8 + off], [x - .1, 43.6 + off]]] },
  properties: { event, status: "Actual", messageType: "Alert", onset: iso(0), expires: iso(mins / 60), ends: iso(mins / 60), parameters: { VTEC: [`/O.NEW.KFSD.TO.W.${String(++n).padStart(4, "0")}.000000T0000Z-270501T2300Z/`] } } }; };
const zone = (z, event = "Blizzard Warning", from = 0, to = 24) => ({ geometry: null, properties: { event, status: "Actual", messageType: "Alert", onset: iso(from), expires: iso(1), ends: iso(to), geocode: { UGC: z }, parameters: { VTEC: [`/O.NEW.KFSD.BZ.W.${String(++n).padStart(4, "0")}.000000T0000Z-270501T2300Z/`] } } });
const hit = (dr, f) => R.driveHits(dr, [f], now);
assert.equal(hit(d(), box(30)).length, 1, "just ahead");
assert.equal(hit(d(), box(280)).length, 0, "expires long before you could get there");
assert.equal(hit(d(3), box(280)).length, 1, "same spot once you could be close");
assert.equal(hit(d(4), box(20)).length, 0, "well behind you");
assert.equal(hit(d(1.5), box(60)).length, 1, "you may have stopped, so still counts");
assert.equal(hit(d(), box(30, "Tornado Warning", 45, .6)).length, 0, "27+ miles off the road");
assert.equal(hit(d(), box(30, "Severe Thunderstorm Warning", 45, .32)).length, 0, "severe needs to be closer");
assert.equal(hit(d(), box(30, "Tornado Warning", 45, .32)).length, 1);
assert.equal(hit(d(), zone(["SDZ108"])).length, 1, "blizzard zone far ahead, still on when you get there");
assert.equal(hit(d(), zone(["SDZ500"])).length, 0, "blizzard zone off the route");
assert.equal(hit(d(), zone(["SDZ108"], "Blizzard Warning", 0, 1)).length, 0, "over before you get there");
assert.equal(hit(d(), zone(["SDZ101"], "Blizzard Warning", 20, 40)).length, 0, "starts long after you pass");
assert.equal(hit(d(), zone(["SDZ108"], "Winter Weather Advisory")).length, 0, "advisories stay quiet");
const part = zone(["SDZ106"]); assert.equal(R.driveHits(d(), [part, { ...part, properties: { ...part.properties, geocode: { UGC: ["SDZ108"] } } }], now).length, 1, "two pieces of one warning");
let m = R.driveMessage(R.driveHits(d(), [zone(["SDZ108"]), box(30)], now), "America/Chicago", now); console.log(m.title, "|", m.body); assert.match(m.title, /Tornado/);
m = R.driveMessage(hit(d(), zone(["SDZ108"])), "America/Chicago", now); console.log(m.title, "|", m.body);
m = R.driveMessage(hit(d(), zone(["SDZ108"], "Ice Storm Warning", 4, 20)), "America/Chicago", now); console.log(m.title, "|", m.body);
console.log("rules ok");

// --- whole service ---
const body = { sub, tz: "America/Chicago", drive: { to: "Rapid City, SD", hours: 5, pts } };
let [s, j] = await call("drive", body, "https://evil.test"); assert.equal(s, 403);
assert.equal((await call("drive", { ...body, drive: { ...body.drive, pts: [[1, 2, 3, "x"]] } }))[0], 400);
[s, j] = await call("drive", { ...body, drive: { ...body.drive, pts: pts.map(p => p.slice(0, 4)) } }); assert.equal(s, 400); assert.match(j.error, /warning zones/);
const both = box(30); world.storms = [both]; world.road = [zone(["SDZ108"])];
// Also watching a target the same tornado warning touches: it must only be sent once.
const tgt = { mode: "tornado", date: "2027-05-01", run: "r1", end: iso(5), near: "Mile 30, SD", lat: 43.7, lon: -97.3, score: 70, staging: { name: "Mile 30, SD", lat: 43.7, lon: -97.3 } };
world.model.days[0].modes.tornado = [tgt];
[s, j] = await call("drive", body); assert.equal(s, 200, JSON.stringify(j)); assert.equal(j.drive.to, "Rapid City, SD");
assert(!JSON.stringify(j).includes("43.7"), "the route is never sent back");
[s] = await call("watch", { sub, target: tgt }); assert.equal(s, 200);
await sleep(3500); let got = taken(); assert.equal(got.length, 1, "one alert for both: " + got); console.log(got[0]); assert.match(got[0], /^On your drive: Tornado Warning: Near Mile 30, SD.*Also: Blizzard Warning near Mile 240, SD/);
await sleep(60000); assert.deepEqual(taken(), [], "nothing is repeated");
[s, j] = await call("status", { endpoint: sub.endpoint }); assert(Date.now() - j.lastNws < 7e4 && Date.now() - j.lastRoad < 13e4);
await call("unwatch", { endpoint: sub.endpoint, id: j.watching[0].id });
world.storms = [both, box(40)]; await sleep(62000); got = taken(); assert.equal(got.length, 1, "new warning while only driving: " + got); console.log(got[0]);
[s, j] = await call("undrive", { endpoint: sub.endpoint }); assert.equal(j.drive, null);
world.storms = []; world.road = [];
[s, j] = await call("drive", { ...body, drive: { ...body.drive, to: "Soon, SD" } }); assert.equal(s, 200);
await sleep(62000); got = taken(); assert.equal(got.length, 1, "only the end notice: " + got); assert.match(got[0], /^Drive warnings are off: .*route was deleted/); console.log(got[0]);
assert.equal((await (await mf.dispatchFetch(`${O}/api/health`)).json()).drives, 0, "route deleted");
console.log("service ok"); await mf.dispose();
