// Web push: message encryption (RFC 8291) and sender identification (RFC 8292).
const te = new TextEncoder();

export const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const cat = (...a) => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.byteLength, 0));
  let o = 0;
  for (const x of a) { out.set(new Uint8Array(x.buffer ?? x, x.byteOffset ?? 0, x.byteLength), o); o += x.byteLength; }
  return out;
};

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}

export async function encrypt(sub, text) {
  const theirs = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const ours = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const pub = await crypto.subtle.importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, pair.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(auth, shared, cat(te.encode("WebPush: info\0"), theirs, ours), 32);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(te.encode(text), new Uint8Array([2])));
  return cat(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, new Uint8Array(body));
}

export async function newKeys() {
  const p = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    pub: b64u(await crypto.subtle.exportKey("raw", p.publicKey)),
    priv: await crypto.subtle.exportKey("jwk", p.privateKey)
  };
}

export async function authHeader(keys, endpoint, contact) {
  const part = o => b64u(te.encode(JSON.stringify(o)));
  const body = `${part({ typ: "JWT", alg: "ES256" })}.${part({
    aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
  const k = await crypto.subtle.importKey("jwk", keys.priv, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, te.encode(body));
  return `vapid t=${body}.${b64u(sig)}, k=${keys.pub}`;
}

// Returns "ok", "gone" (the phone removed the app or turned alerts off) or "fail".
export async function send(keys, sub, msg, contact, ttl = 1800) {
  try {
    const r = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: await authHeader(keys, sub.endpoint, contact),
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
        TTL: String(ttl), Urgency: "high"
      },
      body: await encrypt(sub, JSON.stringify(msg)),
      signal: AbortSignal.timeout(10000)
    });
    if (r.ok) return "ok";
    console.log("push rejected", new URL(sub.endpoint).host, r.status, (await r.text()).slice(0, 200));
    return r.status === 404 || r.status === 410 ? "gone" : "fail";
  } catch (e) {
    console.log("push error", String(e));
    return "fail";
  }
}
