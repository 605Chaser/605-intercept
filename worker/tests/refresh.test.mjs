// Checks that old targets start the scoring job, fresh ones do not, and the key is never shown.
import assert from "node:assert";
import { createRequire } from "node:module";
const req = createRequire(process.env.DEPS || import.meta.url), { Miniflare, Response } = req("miniflare"), { build } = req("esbuild");
const out = await build({ entryPoints: [new URL("../index.js", import.meta.url).pathname], bundle: true, format: "esm", write: false, external: ["cloudflare:*"] });
async function run(key, ageMin, status = 204) {
  const calls = [];
  const mf = new Miniflare({
    modules: true, script: out.outputFiles[0].text, compatibilityDate: "2026-06-01", bindings: key ? { GITHUB_KEY: key } : {},
    durableObjects: { WATCHER: { className: "Watcher", useSQLite: true } }, serviceBindings: { ASSETS: () => new Response("app") },
    async outboundService(r) {
      const u = new URL(r.url);
      if (u.host === "raw.githubusercontent.com") return Response.json({ generated: new Date(Date.now() - ageMin * 6e4).toISOString(), days: [] });
      if (u.host === "api.github.com") { calls.push([r.method, u.pathname, r.headers.get("Authorization"), await r.json()]); return new Response(null, { status }); }
      throw new Error(u.host);
    }
  });
  const w = await mf.getWorker();
  await w.scheduled({ cron: "*/15 * * * *" }); await w.scheduled({ cron: "*/15 * * * *" });
  const text = await (await mf.dispatchFetch("https://app.test/api/health")).text();
  await mf.dispose();
  assert(!key || !text.includes(key), "key must never be shown");
  return [calls, JSON.parse(text)];
}
let [c, h] = await run("k3y", 120);
assert.equal(c.length, 1, "started once, not twice"); assert.equal(c[0][2], "Bearer k3y"); assert.deepEqual(c[0][3], { ref: "main" });
assert(c[0][1].endsWith("/605Chaser/605-intercept/actions/workflows/score.yml/dispatches")); assert.equal(h.lastStart.note, "started");
[c] = await run("k3y", 20); assert.equal(c.length, 0, "fresh targets are left alone");
[c, h] = await run(null, 120); assert.equal(c.length, 0); assert.equal(h.lastStart.note, "no key");
[c, h] = await run("bad", 120, 401); assert.equal(h.lastStart.note, "GitHub said 401, key does not start with github_pat_");
[c, h] = await run("github_pat_" + "a".repeat(40), 120, 401); assert.match(h.lastStart.note, /wrong length \(51/);
[c, h] = await run(' "github_pat_' + "a".repeat(82) + '"\n', 120); assert.equal(c[0][2], "Bearer github_pat_" + "a".repeat(82)); assert.equal(h.lastStart.note, "started");
// The built-in alarm must work with no cron at all, started by a single visit.
{
  const calls = [], key = "github_pat_" + "b".repeat(82);
  const mf = new Miniflare({ modules: true, script: out.outputFiles[0].text, compatibilityDate: "2026-06-01", bindings: { GITHUB_KEY: key },
    durableObjects: { WATCHER: { className: "Watcher", useSQLite: true } }, serviceBindings: { ASSETS: () => new Response("app") },
    async outboundService(r) { const u = new URL(r.url); if (u.host === "api.github.com") { calls.push(1); return new Response(null, { status: 204 }); } return Response.json({ generated: new Date(Date.now() - 7e6).toISOString(), days: [] }); } });
  await mf.dispatchFetch("https://app.test/api/health"); await new Promise(r => setTimeout(r, 3000));
  const h = await (await mf.dispatchFetch("https://app.test/api/health")).json();
  assert.equal(calls.length, 1); assert.equal(h.lastStart.note, "started"); await mf.dispose();
}
console.log("refresh ok");
