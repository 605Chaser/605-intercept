// Reads one NOAA NEXRAD Level III super-resolution scan. Written from the public
// NOAA interface document (2620001). Runs in a worker so the map stays smooth.

const crcSkip = 32;
/** Plain bzip2, enough for radar files (one or more blocks, one stream). */
export function bunzip2(src, at = 0) {
  let pos = at * 8;
  const bit = () => { const b = (src[pos >> 3] >> (7 - (pos & 7))) & 1; pos++; return b; };
  const bits = n => { let v = 0; while (n) { const left = 8 - (pos & 7), k = Math.min(left, n); v = v * (1 << k) + ((src[pos >> 3] >> (left - k)) & ((1 << k) - 1)); pos += k; n -= k; } return v; };
  if (bits(24) !== 0x425a68) throw new Error("not bzip2");
  const max = (bits(8) - 48) * 100000, tt = new Uint32Array(max);
  let out = new Uint8Array(1 << 21), n = 0;
  const put = (v, k) => { if (n + k > out.length) { const o = new Uint8Array(out.length * 2 + k); o.set(out); out = o; } out.fill(v, n, n + k); n += k; };
  for (;;) {
    if (pos >> 3 >= src.length) throw new Error("scan file cut short");
    const hi = bits(24), lo = bits(24);
    if (hi === 0x177245 && lo === 0x385090) return out.subarray(0, n);
    if (hi !== 0x314159 || lo !== 0x265359) throw new Error("bad bzip2 block");
    bits(crcSkip);
    if (bit()) throw new Error("old bzip2 block");
    const orig = bits(24), used = [], groups = bits(16);
    for (let i = 0; i < 16; i++) if (groups & (0x8000 >> i)) { const g = bits(16); for (let j = 0; j < 16; j++) if (g & (0x8000 >> j)) used.push(i * 16 + j); }
    const nt = bits(3), ns = bits(15), alpha = used.length + 2, sel = new Uint8Array(ns), order = [0, 1, 2, 3, 4, 5];
    for (let i = 0; i < ns; i++) { let j = 0; while (bit()) j++; const v = order.splice(j, 1)[0]; order.unshift(v); sel[i] = v; }
    const tables = [];
    for (let t = 0; t < nt; t++) {
      const len = new Uint8Array(alpha); let l = bits(5);
      for (let i = 0; i < alpha; i++) { while (bit()) l += bit() ? -1 : 1; len[i] = l; }
      const limit = new Int32Array(22).fill(-1), base = new Int32Array(22), perm = []; let code = 0;
      for (let k = 1; k <= 20; k++) { base[k] = perm.length - code; for (let i = 0; i < alpha; i++) if (len[i] === k) { perm.push(i); code++; } limit[k] = code - 1; code <<= 1; }
      tables.push({ limit, base, perm });
    }
    const mtf = used.slice(), count = new Int32Array(257), end = alpha - 1;
    let c = 0, run = 0, weight = 1, g = 0, left = 0, tab = null;
    const flush = () => { const v = mtf[0]; if (c + run > max) throw new Error("bad bzip2 data"); count[v + 1] += run; tt.fill(v, c, c + run); c += run; run = 0; weight = 1; };
    for (;;) {
      if (!left) { tab = tables[sel[g++]]; left = 50; if (!tab) throw new Error("bad bzip2 data"); }
      left--;
      let k = 1, v = bit();
      while (v > tab.limit[k]) { if (++k > 20) throw new Error("bad bzip2 data"); v = (v << 1) | bit(); }
      const s = tab.perm[v + tab.base[k]];
      if (s < 2) { run += weight << s; weight <<= 1; continue; }
      if (run) flush();
      if (s === end) break;
      const b = mtf.splice(s - 1, 1)[0]; mtf.unshift(b); count[b + 1]++; tt[c++] = b;
    }
    for (let i = 1; i < 257; i++) count[i] += count[i - 1];
    for (let i = 0; i < c; i++) tt[count[tt[i] & 255]++] |= i << 8;
    let p = tt[orig] >>> 8, last = -1, same = 0;
    for (let i = 0; i < c; i++) {
      const e = tt[p], b = e & 255; p = e >>> 8;
      if (same === 4) { if (b) put(last, b); same = 0; last = -1; continue; }
      same = b === last ? same + 1 : 1; last = b;
      if (n === out.length) put(b, 1); else out[n++] = b;
    }
  }
}

const find = (u, s, from) => { outer: for (let i = from; i <= u.length - s.length; i++) { for (let j = 0; j < s.length; j++) if (u[i + j] !== s.charCodeAt(j)) continue outer; return i; } return -1; };

/** Scan file -> { lat, lon, tilt, scale(raw), radials, bins, start, width, data }. */
export function decode(buf) {
  let u = new Uint8Array(buf);
  const head = find(u, "SDUS", 0), a = find(u, "\r\r\n", head), b = find(u, "\r\r\n", a + 3), m = b + 3;
  if (head < 0 || a < 0 || b < 0) throw new Error("not a radar file");
  let v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const hw = n => m + (n - 1) * 2;                       // halfword numbers as printed in the NOAA document
  const code = v.getInt16(hw(16)), lat = v.getInt32(hw(11)) / 1000, lon = v.getInt32(hw(13)) / 1000;
  let lo, step;                                           // value = lo + raw * step
  if (code === 153 || code === 154 || code === 99) { step = v.getInt16(hw(32)) / 10; lo = v.getInt16(hw(31)) / 10 - 2 * step; }
  else if (code === 161) { const s = v.getFloat32(hw(31)), o = v.getFloat32(hw(33)); step = 1 / s; lo = -o / s; }
  else throw new Error("unexpected radar product " + code);
  if (!(step > 0 && Number.isFinite(lo))) throw new Error("bad radar scale");
  const tilt = v.getInt16(hw(30)) / 10, sym = v.getInt32(hw(55)) * 2;
  if (v.getInt16(hw(51)) > 0) {
    const body = bunzip2(u, m + 120), all = new Uint8Array(m + 120 + body.length);
    all.set(u.subarray(0, m + 120)); all.set(body, m + 120); u = all; v = new DataView(u.buffer);
  }
  let p = m + sym + 16;                                   // past the block header and layer header
  if (v.getUint16(p) !== 16) throw new Error("unexpected radar layout");
  const first = v.getInt16(p + 2), bins = v.getInt16(p + 4), radials = v.getInt16(p + 12);
  if (bins < 1 || bins > 4000 || radials < 1 || radials > 800) throw new Error("bad radar size");
  const start = new Float32Array(radials), width = new Float32Array(radials), data = new Uint8Array(radials * bins);
  p += 14;
  for (let r = 0; r < radials; r++) {
    const len = v.getUint16(p); start[r] = v.getInt16(p + 2) / 10; width[r] = v.getInt16(p + 4) / 10;
    data.set(u.subarray(p + 6, p + 6 + Math.min(len, bins)), r * bins); p += 6 + len + (len & 1);
  }
  return { code, lat, lon, tilt, lo, step, first, bins, radials, start, width, data };
}

/** NOAA's average storm motion, from the header of its storm-relative velocity file. "from" is where storms come from. */
export function stormMotion(buf) {
  const u = new Uint8Array(buf), head = find(u, "SDUS", 0), m = find(u, "\r\r\n", find(u, "\r\r\n", head) + 3) + 3, v = new DataView(buf), hw = n => m + (n - 1) * 2;
  if (head < 0 || v.getInt16(hw(16)) !== 56) throw new Error("not a storm-relative file");
  const kt = v.getInt16(hw(51)) / 10, from = v.getInt16(hw(52)) / 10;
  if (!(kt >= 0 && kt < 150 && from >= 0 && from <= 360)) throw new Error("bad storm motion");
  return { kt, from };
}

/** Which beam covers each tenth of a degree. -1 where there is none. */
export function beams(d) {
  const t = new Int16Array(3600).fill(-1);
  for (let r = 0; r < d.radials; r++) { const a = Math.round(d.start[r] * 10), w = Math.max(1, Math.round(d.width[r] * 10)); for (let k = 0; k < w; k++) t[(a + k) % 3600] = r; }
  return t;
}

const R = 6371, D = Math.PI / 180, GATE = 0.25;
/** What the radar measured at a point: null outside range, else { raw, value, km }. */
export function read(d, lat, lon, table = beams(d)) {
  const p0 = d.lat * D, p1 = lat * D, dl = (lon - d.lon) * D;
  const h = Math.sin((p1 - p0) / 2) ** 2 + Math.cos(p0) * Math.cos(p1) * Math.sin(dl / 2) ** 2, km = 2 * R * Math.asin(Math.sqrt(h));
  const az = (Math.atan2(Math.sin(dl) * Math.cos(p1), Math.cos(p0) * Math.sin(p1) - Math.sin(p0) * Math.cos(p1) * Math.cos(dl)) / D + 360) % 360;
  const bin = Math.floor(km / GATE) - d.first, r = table[Math.floor(az * 10) % 3600];
  if (bin < 0 || bin >= d.bins || r < 0) return null;
  const raw = d.data[r * d.bins + bin];
  return { raw, value: raw > 1 ? d.lo + raw * d.step : null, km, az };
}

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  self.onmessage = e => {
    try { const d = decode(e.data.buf); self.postMessage({ id: e.data.id, d }, [d.data.buffer, d.start.buffer, d.width.buffer]); }
    catch (err) { self.postMessage({ id: e.data.id, error: err.message }); }
  };
}
