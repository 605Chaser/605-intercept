// Runs the real Worker locally with fake NWS, model and push servers.
// node worker/tests/alerts.test.mjs   (needs: npm i miniflare@4 http_ece esbuild)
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

const world = { storms: [], area: [], pushes: [], pushStatus: 201, nws: 200 };
const T = (o = {}) => ({ near: "Winfield, KS", lat: 37.2, lon: -97, score: 70, staging: { name: "Winfield, KS", lat: 37.24, lon: -96.99 }, ...o });
const model = (run, ts) => ({ generated: iso(0), days: [{ date: "2027-05-01", run, modes: { tornado: ts, hail: [], wind: [], winter: [] } }] });
world.model = model("r1", [T()]);
const mf = new Miniflare({
  modules: true, script: out.outputFiles[0].text, compatibilityDate: "2026-06-01",
  durableObjects: { WATCHER: { className: "Watcher", useSQLite: true } },
  serviceBindings: { ASSETS: () => new Response("app") },
  async outboundService(r) {
    const u = new URL(r.url);
    if (u.host === "api.weather.gov") {
      if (world.nws !== 200) return new Response("down", { status: world.nws });
      return Response.json({ features: u.searchParams.get("point") ? world.area : world.storms });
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

// --- rules ---
assert.equal(R.polygonMiles(37.2, -97.1, tornado("1").geometry.coordinates[0]), 0);
assert(Math.abs(R.polygonMiles(37.2, -96, tornado("1").geometry.coordinates[0]) - 49.6) < 1);
const w0 = { ...T(), stage: T().staging, id: "a", mode: "tornado", date: "2027-05-01" };
assert.equal(R.stormHits(w0, [tornado("1", -95.5)], Date.now()).length, 0, "far warning ignored");
assert.equal(R.alertKey(tornado("0012")), R.alertKey(tornado("0012", -97.3)), "updates are the same warning");
assert.notEqual(R.alertKey(tornado("0012")), R.alertKey(tornado("0012", -97.1, { tornadoDamageThreat: ["CATASTROPHIC"] })), "emergency is new");
const st = (run, o = {}) => ({ ...w0, state: { lat: 37.2, lon: -97, near: "Winfield, KS", score: 70, run, missed: 0, ...o } });
assert.equal(R.targetChange(st("r1"), model("r1", [])).msg, null, "same run");
assert.equal(R.targetChange(st("r1"), model("r2", [T({ score: 62, lat: 37.4 })])).msg, null, "small drift");
assert.match(R.targetChange(st("r1"), model("r2", [T({ score: 45 })])).msg.title, /weaker/);
assert.match(R.targetChange(st("r1"), model("r2", [T({ lat: 38, near: "Emporia, KS" })])).msg.title, /moved 55 mi/);
const once = R.targetChange(st("r1"), model("r2", [])); assert.equal(once.msg, null, "one empty run is not a drop");
const twice = R.targetChange({ ...w0, state: once.state }, model("r3", [])); assert.match(twice.msg.title, /dropped/);
assert.match(R.targetChange({ ...w0, state: twice.state }, model("r4", [T()])).msg.title, /back/);
console.log("rules ok");

// --- whole service ---
let [s, j] = await call("key"); assert.equal(s, 200); const key = j.key; assert.equal(Buffer.from(key, "base64url").length, 65);
assert.equal((await call("key"))[1].key, key, "key is stable");
const target = { mode: "tornado", date: "2027-05-01", run: "r1", end: iso(5), ...T() };
assert.equal((await call("watch", { sub, target }, "https://evil.test"))[0], 403);
assert.equal((await call("watch", { sub: { ...sub, endpoint: "https://evil.test/x" }, target }))[0], 400);
assert.equal((await call("watch", { sub, target: { ...target, end: iso(-9) } }))[0], 400);
world.storms = [tornado("0012")];
world.pushStatus = 500;                                             // first delivery fails
[s, j] = await call("watch", { sub, target, tz: "America/Chicago" }); assert.equal(s, 200); assert.equal(j.watching.length, 1);
await sleep(2500); assert.deepEqual(taken(), []);
world.pushStatus = 201;
console.log("waiting for the next one-minute check");
await sleep(61000);
let got = taken(); assert.equal(got.length, 1, "failed alert is sent again: " + got); assert.match(got[0], /^Tornado Warning: Covers Winfield, KS, until .*Check live radar/); console.log(got[0]);
[s, j] = await call("status", { endpoint: sub.endpoint }); assert(Date.now() - j.lastNws < 7e4);
[s] = await call("test", { sub }); assert.equal(s, 200); await sleep(5000); assert.deepEqual(taken(), [], "test waits 10 s");
await sleep(7000); got = taken(); assert.equal(got.length, 1); assert.match(got[0], /^Test alert/); console.log(got[0]);
assert.equal((await call("status", { endpoint: sub.endpoint }))[1].test.result, "ok");
world.storms = [tornado("0012", -97.15), tornado("0013", -97.1, { tornadoDamageThreat: ["CATASTROPHIC"] })];
await sleep(62000); got = taken(); assert.equal(got.length, 1, "only the new one"); assert.match(got[0], /^TORNADO EMERGENCY/); console.log(got[0]);
for (const [i, la] of [[1, 38], [2, 39]]) assert.equal((await call("watch", { sub, target: { ...target, lat: la } }))[0], 200, "watch " + i);
[s, j] = await call("watch", { sub, target: { ...target, lat: 40 } }); assert.equal(s, 400); assert.match(j.error, /3 targets/);
// Locking a target already being watched changes it in place. A town of your own has no model score.
for (const la of ["38.0", "39.0"]) await call("unwatch", { endpoint: sub.endpoint, id: `tornado-2027-05-01-${la}--97.0` });
[s, j] = await call("watch", { sub, target: { ...target, fixed: true } }); assert.equal(s, 200); assert.equal(j.watching.length, 1); assert.equal(j.watching[0].own, false);
const mine = { ...target, near: "Yankton, SD", lat: 42.87, lon: -97.4, score: 0, fixed: true, staging: { name: "Yankton, SD", lat: 42.87, lon: -97.4 } };
[s, j] = await call("watch", { sub, target: mine }); assert.equal(s, 200); assert.equal(j.watching.find(w => w.own).near, "Yankton, SD");
world.storms = [{ ...tornado("0044"), geometry: { type: "Polygon", coordinates: [[[-97.6, 42.7], [-97.2, 42.7], [-97.2, 43], [-97.6, 43], [-97.6, 42.7]]] } }];
await sleep(62000); got = taken(); assert.equal(got.length, 1, String(got)); assert.match(got[0], /^Tornado Warning: Covers Yankton, SD/); console.log(got[0]);
world.pushStatus = 410;                                            // app deleted from the phone
await call("test", { sub }); await sleep(11500);
assert.equal((await call("status", { endpoint: sub.endpoint }))[1].watching.length, 0, "gone phone is removed");
console.log("service ok"); await mf.dispose();
