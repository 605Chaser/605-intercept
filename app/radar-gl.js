// Draws a radar scan on the map with the phone's graphics chip. Every screen
// pixel looks up the radar gate under it, so it stays sharp at any zoom.
import { beams } from "./radar-decode.js?r=6";

const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;
const FRAG = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D; precision highp isampler2D; precision highp sampler2D;
const float PI = 3.14159265358979;
uniform usampler2D uData; uniform isampler2D uBeam; uniform sampler2D uAng, uLut;
uniform vec2 uOff, uRes; uniform float uPix, uLat, uY, uAlpha, uMove, uFrom; uniform int uFirst, uBins, uRadials; uniform bool uSmooth;
out vec4 color;
float raw(int b, int r){ if (b < 0 || b >= uBins) return 0.0; return float(texelFetch(uData, ivec2(b, (r + uRadials) % uRadials), 0).r); }
void main(){
  vec2 d = uOff + (gl_FragCoord.xy - uRes * 0.5) * vec2(uPix, -uPix);   // map distance from the radar
  float dl = d.x * 2.0 * PI, lat = 2.0 * atan(exp((0.5 - uY - d.y) * 2.0 * PI)) - PI * 0.5;
  float s1 = sin((lat - uLat) * 0.5), s2 = sin(dl * 0.5);
  float km = 2.0 * 6371.0 * asin(min(1.0, sqrt(s1 * s1 + cos(uLat) * cos(lat) * s2 * s2)));
  float g = km / 0.25 - float(uFirst); int bin = int(floor(g));
  if (g < 0.0 || bin >= uBins) discard;
  float az = atan(sin(dl) * cos(lat), cos(uLat) * sin(lat) - sin(uLat) * cos(lat) * cos(dl)) * 180.0 / PI; if (az < 0.0) az += 360.0;
  int r = texelFetch(uBeam, ivec2(int(floor(az * 10.0)) % 3600, 0), 0).r; if (r < 0) discard;
  float v = raw(bin, r);
  if (uSmooth) {
    vec2 a = texelFetch(uAng, ivec2(r, 0), 0).rg;
    float t = clamp((mod(az - a.x + 540.0, 360.0) - 180.0) / a.y, 0.0, 1.0) - 0.5, c = g - 0.5;
    int r0 = t < 0.0 ? r - 1 : r, b0 = int(floor(c)); float fr = smoothstep(0.1, 0.9, t < 0.0 ? t + 1.0 : t), fb = smoothstep(0.1, 0.9, c - float(b0)), sum = 0.0, w = 0.0;
    for (int i = 0; i < 4; i++) {
      int bi = i & 1, ri = i >> 1; float x = raw(b0 + bi, r0 + ri), q = (bi == 1 ? fb : 1.0 - fb) * (ri == 1 ? fr : 1.0 - fr);
      if (x > 1.5) { sum += x * q; w += q; }
    }
    if (w >= 0.35) v = sum / w; else if (v > 1.5) v = 0.0;
  }
  if (uMove > 0.0 && v > 1.5) v = clamp(v - uMove * cos((az - uFrom - 180.0) * PI / 180.0), 2.0, 255.0);   // take out storm motion
  if (!uSmooth) v = floor(v + 0.5);
  int lo = int(floor(v)); vec4 k = texelFetch(uLut, ivec2(lo, 0), 0);
  if (uSmooth && lo > 1 && lo < 255) k = mix(k, texelFetch(uLut, ivec2(lo + 1, 0), 0), v - float(lo));
  if (k.a < 0.02) discard;
  color = vec4(k.rgb, 1.0) * k.a * uAlpha;
}`;

export function radarLayer() {
  let gl, map, prog, vao, loc, lut, lutBytes, shown = null, smooth = false, move = null;
  const kept = new Map();                                 // scan key -> textures, so a loop doesn't re-upload
  const tex = (fmt, w, h, src, type, px) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, src, type, px);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); return t;
  };
  const upload = d => {
    const ang = new Float32Array(d.radials * 2); for (let r = 0; r < d.radials; r++) { ang[r * 2] = d.start[r]; ang[r * 2 + 1] = d.width[r]; }
    return [tex(gl.R8UI, d.bins, d.radials, gl.RED_INTEGER, gl.UNSIGNED_BYTE, d.data), tex(gl.R16I, 3600, 1, gl.RED_INTEGER, gl.SHORT, beams(d)), tex(gl.RG32F, d.radials, 1, gl.RG, gl.FLOAT, ang)];
  };
  const drop = k => { kept.get(k)?.forEach(t => gl.deleteTexture(t)); kept.delete(k); };
  return {
    id: "radar", type: "custom", renderingMode: "2d",
    show(key, d) { shown = d ? { key, d } : null; map?.triggerRepaint(); },
    colors(bytes) { lutBytes = bytes; if (gl) { gl.deleteTexture(lut); lut = null; } map?.triggerRepaint(); },
    smooth(on) { smooth = on; map?.triggerRepaint(); },
    motion(m) { move = m; map?.triggerRepaint(); },
    keep(keys) { if (gl) for (const k of [...kept.keys()]) if (!keys.includes(k)) drop(k); },
    onAdd(m, ctx) {
      map = m; gl = ctx; kept.clear(); lut = null;        // textures from before a lost screen are gone
      prog = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); gl.attachShader(prog, sh); }
      gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      loc = n => gl.getUniformLocation(prog, n); const L = {}; for (const n of ["uData", "uBeam", "uAng", "uLut", "uOff", "uRes", "uPix", "uLat", "uY", "uAlpha", "uMove", "uFrom", "uFirst", "uBins", "uRadials", "uSmooth"]) L[n] = loc(n); loc = L;
      vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); const a = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    },
    render() {
      if (!shown || !lutBytes) return;
      const { key, d } = shown;
      gl.activeTexture(gl.TEXTURE0);
      if (!lut) lut = tex(gl.RGBA8, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, lutBytes);
      if (!kept.has(key)) kept.set(key, upload(d));
      const c = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter()), o = maplibregl.MercatorCoordinate.fromLngLat([d.lon, d.lat]);
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      gl.useProgram(prog); gl.bindVertexArray(vao);
      gl.uniform2f(loc.uOff, c.x - o.x, c.y - o.y); gl.uniform2f(loc.uRes, w, h); gl.uniform1f(loc.uPix, map.getContainer().clientWidth / w / (512 * 2 ** map.getZoom()));
      gl.uniform1f(loc.uLat, d.lat * Math.PI / 180); gl.uniform1f(loc.uY, o.y); gl.uniform1f(loc.uAlpha, 0.9); gl.uniform1f(loc.uMove, move ? move.kt / 1.943844 / d.step : 0); gl.uniform1f(loc.uFrom, move ? move.from : 0);
      gl.uniform1i(loc.uFirst, d.first); gl.uniform1i(loc.uBins, d.bins); gl.uniform1i(loc.uRadials, d.radials); gl.uniform1i(loc.uSmooth, smooth ? 1 : 0);
      const [a, b, g] = kept.get(key); [[a, "uData"], [b, "uBeam"], [g, "uAng"], [lut, "uLut"]].forEach(([t, n], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc[n], i); });
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
    }
  };
}
