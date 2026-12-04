// GPU effects renderer (WebGL 2) — feed shaders, a particle field and a relief
// point cloud. Everything here runs on the GPU and reads the camera frame as a
// texture; the tracked contacts from the scene drive the interactive effects.
import { FX_KEYS } from './config.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hexRgb = (hex) => {
  const h = String(hex || '#9fc9a6').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16) || 0x9fc9a6;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const QUAD_VS = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

// Feed shaders. Each effect is a #define so only the active ones are compiled.
const FEED_FS = `#version 300 es
//DEFINES
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uRes;        // canvas size, px
uniform vec4 uRect;       // video rectangle in canvas uv (y up): x0, y0, w, h
uniform float uMirror, uTime, uStrength, uGlitch, uFocus;
uniform vec3 uAccent, uSecond;
uniform vec4 uPts[4];     // subject centres: xy uv, z radius (uv, relative to height)
uniform int uNPts;
uniform vec3 uLight;      // primary contact: xy uv, z intensity
uniform vec4 uRip[6];     // ripples: xy uv, z age 0..1, w strength

float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec2 toVideo(vec2 uv) {
  vec2 v = (uv - uRect.xy) / uRect.zw;
  if (uMirror > 0.5) v.x = 1.0 - v.x;
  return v;
}
vec3 fetch(vec2 uv, float lod) {
  vec2 v = toVideo(uv);
  if (v.x < 0.0 || v.x > 1.0 || v.y < 0.0 || v.y > 1.0) return vec3(0.03, 0.038, 0.045); // letterbox
  return textureLod(uTex, v, lod).rgb;
}
vec3 thermal(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c = mix(vec3(0.0, 0.0, 0.07), vec3(0.2, 0.0, 0.42), smoothstep(0.0, 0.22, t));
  c = mix(c, vec3(0.82, 0.08, 0.32), smoothstep(0.18, 0.45, t));
  c = mix(c, vec3(1.0, 0.5, 0.08), smoothstep(0.4, 0.68, t));
  c = mix(c, vec3(1.0, 0.92, 0.45), smoothstep(0.62, 0.88, t));
  return mix(c, vec3(1.0), smoothstep(0.86, 1.0, t));
}

void main() {
  vec2 uv = vUv;
  float aspect = uRes.x / uRes.y;
  float T = uTime * 0.001;
  float split = 0.0, ring = 0.0;

#ifdef FX_LENS
  {
    // barrel distortion that keeps the corners covered, plus radial colour fringing
    vec2 c = uv - 0.5;
    float k = 0.2 * uStrength, r2 = dot(c, c);
    uv = 0.5 + c * (1.0 + k * r2) / (1.0 + k * 0.5);
    split += 0.011 * uStrength * r2;
  }
#endif

#ifdef FX_GLITCH
  {
    // horizontal bands tear sideways in bursts; the bursts follow the motion of the subject
    float tick = floor(T * 14.0);
    float burst = step(1.0 - uGlitch * 0.8, hash(vec2(floor(T * 2.5), 3.7)));
    float band = floor(uv.y * 28.0 + hash(vec2(tick, 1.3)) * 4.0);
    float tear = step(0.5, hash(vec2(band * 1.7, tick + 9.0)));
    uv.x += (hash(vec2(band, tick)) - 0.5) * 0.1 * burst * tear;
    uv.y += (hash(vec2(floor(uv.y * uRes.y * 0.5), tick)) - 0.5) * 0.006 * burst;
    split += 0.014 * burst * uGlitch;
  }
#endif

#ifdef FX_RIPPLE
  for (int i = 0; i < 6; i++) {
    vec4 r = uRip[i];
    if (r.w <= 0.0) continue;
    vec2 d = (uv - r.xy) * vec2(aspect, 1.0);
    float dist = length(d) + 1e-5;
    float x = dist - r.z * 0.45;
    float env = r.w * (1.0 - r.z) * exp(-x * x * 520.0);
    uv += d / dist / vec2(aspect, 1.0) * sin(x * 95.0) * env * 0.028;
    ring += env * (0.5 + 0.5 * cos(x * 95.0));
  }
#endif

  float lod = 0.0;
#ifdef FX_FOCUS
  float coc = 0.0;
  {
    // depth of field: sharp inside the subject mask, bokeh everywhere else
    float mask = 0.0;
    for (int i = 0; i < 4; i++) {
      if (i >= uNPts) break;
      vec2 d = (uv - uPts[i].xy) * vec2(aspect, 1.0);
      mask = max(mask, 1.0 - smoothstep(uPts[i].z * 0.6, uPts[i].z * 1.3, length(d)));
    }
    coc = min((1.0 - mask) * 0.03 * uStrength * uFocus * uRes.y, 28.0); // eases out when no subject is in view
    lod = max(0.0, log2(max(coc, 1.0)) - 1.0);
  }
#endif

  vec3 col = split > 0.0
    ? vec3(fetch(uv + vec2(split, 0.0), lod).r, fetch(uv, lod).g, fetch(uv - vec2(split, 0.0), lod).b)
    : fetch(uv, lod);

#ifdef FX_FOCUS
  if (coc > 0.7) {
    vec3 acc = col;
    for (int i = 0; i < 14; i++) {
      float fi = float(i) + 1.0;
      float a = fi * 2.39996323, rr = sqrt(fi / 14.0) * coc;
      acc += fetch(uv + vec2(cos(a), sin(a)) * rr / uRes, lod);
    }
    col = acc / 15.0;
  }
#endif

#ifdef FX_NIGHT
  {
    // logarithmic gain (dark rooms open up, highlights stay readable), phosphor tint and sensor grain
    float g = 1.5 + 3.0 * uStrength;
    col = log(1.0 + max(col, 0.0) * g) / log(1.0 + g);
    col = mix(vec3(luma(col)), col, 0.55) * mix(vec3(1.0), uAccent + 0.12, 0.6);
    col += (hash(uv * uRes + fract(T) * 91.7) - 0.5) * 0.07;
  }
#endif

#ifdef FX_THERMAL
  {
    float l = luma(mix(col, fetch(uv, 1.5), 0.6));
    col = thermal(smoothstep(0.02, 0.92, l + (hash(uv * uRes + fract(T) * 37.0) - 0.5) * 0.035));
  }
#endif

#ifdef FX_EDGE
  {
    vec2 px = 1.0 / (uRes * uRect.zw);
    float tl = luma(fetch(uv + vec2(-px.x, px.y), 0.0)), tc = luma(fetch(uv + vec2(0.0, px.y), 0.0)), tr = luma(fetch(uv + vec2(px.x, px.y), 0.0));
    float ml = luma(fetch(uv + vec2(-px.x, 0.0), 0.0)), mr = luma(fetch(uv + vec2(px.x, 0.0), 0.0));
    float bl = luma(fetch(uv + vec2(-px.x, -px.y), 0.0)), bc = luma(fetch(uv + vec2(0.0, -px.y), 0.0)), br = luma(fetch(uv + vec2(px.x, -px.y), 0.0));
    float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
    float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
    float e = smoothstep(0.07, 0.45, length(vec2(gx, gy)));
    col = mix(col * 0.2, uAccent, e) + uSecond * e * e * 0.3;
  }
#endif

#ifdef FX_RELIGHT
  {
    // the primary contact is a point light: shade the scene with normals from luminance
    vec2 px = 1.6 / uRes;
    float hl = luma(fetch(uv - vec2(px.x, 0.0), 1.0)), hr = luma(fetch(uv + vec2(px.x, 0.0), 1.0));
    float hd = luma(fetch(uv - vec2(0.0, px.y), 1.0)), hu = luma(fetch(uv + vec2(0.0, px.y), 1.0));
    vec3 n = normalize(vec3((hl - hr) * 8.0, (hd - hu) * 8.0, 1.0));
    vec2 dl = (uLight.xy - uv) * vec2(aspect, 1.0);
    float dist = length(dl);
    vec3 L = normalize(vec3(dl, 0.12));
    float diff = max(dot(n, L), 0.0);
    float att = uLight.z / (1.0 + dist * dist * 18.0);
    col *= 1.0 - 0.35 * att * uStrength;
    col += (uAccent * 0.7 + 0.3) * (diff * 0.8 + pow(diff, 8.0) * 0.3) * att * uStrength;
  }
#endif

#ifdef FX_RIPPLE
  col += uAccent * ring * 0.8;
#endif
#ifdef FX_LENS
  col *= 1.0 - 0.62 * min(uStrength, 1.3) * smoothstep(0.32, 0.95, length(vUv - 0.5) * 1.25);
#endif

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// Stateless GPU particles: positions are a function of seed, time and contacts.
const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aSeed;
uniform float uTime, uAspect, uPt, uStrength;
uniform int uMode, uNPts;
uniform vec4 uPts[4];
uniform vec2 uVel[4];
out float vA;
out float vMix;
void main() {
  float T = uTime * 0.001;
  vec2 p = aSeed.xy;
  p += 0.03 * vec2(sin(T * (0.21 + aSeed.z * 0.4) + aSeed.w * 6.2832), cos(T * (0.17 + aSeed.w * 0.4) + aSeed.z * 6.2832));
  p += 0.012 * vec2(sin(p.y * 23.0 + T * 0.7), cos(p.x * 19.0 - T * 0.6));
  p = fract(p);
  float near = 0.0;
  vec2 asp = vec2(uAspect, 1.0);
  for (int i = 0; i < 4; i++) {
    if (i >= uNPts) break;
    vec2 c = uPts[i].xy;
    vec2 d = (p - c) * asp;
    float dist = length(d) + 1e-4;
    float r = uPts[i].z * 1.6 + 0.05;
    float w = exp(-(dist * dist) / (r * r)) * uStrength;
    vec2 n = d / dist;
    if (uMode == 1) p -= n / asp * w * (0.11 + 0.04 * sin(T * 3.0 + aSeed.w * 6.2832));
    else if (uMode == 2) p += n / asp * w * 0.13;
    else if (uMode == 3) { float a = w * 3.4; float cs = cos(a), sn = sin(a); p = c + vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs) / asp; }
    else p += vec2(-n.y, n.x) / asp * w * 0.05 + uVel[i] * w * 0.12;
    near = max(near, w);
  }
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = uPt * (0.7 + aSeed.z * 1.3) * (1.0 + near * 1.6);
  float tw = 0.65 + 0.35 * sin(T * (1.5 + aSeed.z * 3.0) + aSeed.w * 40.0);
  vA = (0.08 + 0.2 * aSeed.w) * tw * (1.0 + near * 4.5) * (0.75 + 0.5 * aSeed.z);
  vMix = aSeed.z;
}`;
const PARTICLE_FS = `#version 300 es
precision mediump float;
in float vA;
in float vMix;
uniform vec3 uAccent, uSecond;
out vec4 outColor;
void main() {
  float m = smoothstep(0.5, 0.05, length(gl_PointCoord - 0.5));
  outColor = vec4(mix(uAccent, uSecond, vMix) * (vA * m), 1.0);
}`;

// Relief scan: the feed as a height field of points on a tilting plane.
const RELIEF_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aGrid;
uniform sampler2D uTex;
uniform float uMirror, uDepth, uAspect, uTime, uPt;
uniform vec2 uTilt, uCell;
uniform vec3 uAccent, uSecond;
out vec3 vCol;
void main() {
  // every sample sits at a hashed offset inside its cell: a regular lattice beats against the
  // pixel grid and turns into moire once the plane tilts, a stippled one does not
  vec2 j = fract(sin(vec2(dot(aGrid, vec2(127.1, 311.7)), dot(aGrid, vec2(269.5, 183.3)))) * 43758.5453) - 0.5;
  vec2 g = aGrid + j * uCell * 0.9;
  vec2 v = clamp(g, 0.0, 1.0);
  if (uMirror > 0.5) v.x = 1.0 - v.x;
  float l = dot(textureLod(uTex, v, 0.0).rgb, vec3(0.299, 0.587, 0.114));
  vec3 P = vec3((g.x - 0.5) * 1.8 * uAspect, (g.y - 0.5) * 1.8, (l - 0.4) * uDepth);
  float cy = cos(uTilt.x), sy = sin(uTilt.x), cx = cos(uTilt.y), sx = sin(uTilt.y);
  P = vec3(P.x * cy + P.z * sy, P.y, -P.x * sy + P.z * cy);
  P = vec3(P.x, P.y * cx - P.z * sx, P.y * sx + P.z * cx);
  float s = 3.4 / (3.4 - P.z);
  gl_Position = vec4(P.x * s / uAspect, P.y * s, 0.0, 1.0);
  float T = uTime * 0.001;
  float scan = exp(-pow((aGrid.y - fract(T * 0.11)) * 24.0, 2.0));
  vCol = mix(uSecond * 0.3, uAccent, smoothstep(0.06, 0.7, l)) * (0.18 + 0.8 * l) * (0.85 + 0.3 * P.z) + vec3(scan * 0.3);
  gl_PointSize = uPt * (1.25 + l * 0.9);
}`;
const RELIEF_FS = `#version 300 es
precision mediump float;
in vec3 vCol;
out vec4 outColor;
void main() { outColor = vec4(vCol, 1.0); }`;

const MAX_PARTICLES = 4000;
const MODES = { flow: 0, attract: 1, repel: 2, orbit: 3 };

export class FxRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ok = false; this.lost = false;
    this.w = 1; this.h = 1; this.ratio = 1;
    this.programs = new Map();
    this.pts = new Float32Array(16); this.vel = new Float32Array(8); this.n = 0;
    this.prev = [null, null, null, null]; this.prevT = 0;
    this.light = [0.5, 0.5, 0]; this.tiltX = 0; this.tiltY = 0; this.motion = 0; this.focusK = 0;
    this.rips = []; this.lastRip = -1e9; this.ripBuf = new Float32Array(24);
    this.vt = -1; this.gridW = 0; this.gridH = 0;
    this.frame = 0;
    this.init();
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.init(); });
  }

  static supported() {
    try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
  }

  init() {
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) return;
    this.gl = gl; this.ok = true; this.programs.clear(); this.vt = -1; this.gridW = 0;
    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const seeds = new Float32Array(MAX_PARTICLES * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    this.particleCount = MAX_PARTICLES;
    this.points = gl.createVertexArray();
    gl.bindVertexArray(this.points);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

    this.grid = gl.createVertexArray(); this.gridBuf = gl.createBuffer();
    gl.bindVertexArray(this.grid);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.disable(gl.DEPTH_TEST);
  }

  resize(w, h, ratio) {
    this.w = w; this.h = h; this.ratio = ratio;
    const W = Math.max(2, Math.round(w * ratio)), H = Math.max(2, Math.round(h * ratio));
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
  }

  // ---------------- GL helpers ----------------
  program(key, vs, fs, defines = '') {
    let p = this.programs.get(key);
    if (p) return p;
    const gl = this.gl;
    const mk = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src.replace('//DEFINES', defines)); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(prog));
    p = { p: prog, u: new Map() };
    this.programs.set(key, p);
    return p;
  }
  use(p) { this.gl.useProgram(p.p); this.cur = p; }
  u(name) {
    let loc = this.cur.u.get(name);
    if (loc === undefined) { loc = this.gl.getUniformLocation(this.cur.p, name); this.cur.u.set(name, loc); }
    return loc;
  }

  // ---------------- contacts ----------------
  contacts(scene, w, h) {
    const out = [];
    const add = (cx, cy, r, tx, ty) => out.push([cx / w, 1 - cy / h, r / h, tx / w, 1 - ty / h]);
    const hs = scene.hands || [];
    if (hs.length) {
      for (const hd of hs) {
        const p = hd.pts; let cx = 0, cy = 0;
        for (let i = 0; i < p.length; i++) { cx += p[i].x; cy += p[i].y; }
        cx /= p.length; cy /= p.length;
        const palm = hd.palmPx || Math.hypot(p[0].x - p[9].x, p[0].y - p[9].y);
        add(cx, cy, palm * 1.9, p[8].x, p[8].y);
      }
    } else if (scene.body?.pts) {
      const P = scene.body.pts, LM = scene.body.lm || [];
      const ok = (i) => P[i] && (LM[i]?.v ?? 1) > 0.4;
      const sh = ok(11) && ok(12), hp = ok(23) && ok(24);
      const c = sh ? { x: (P[11].x + P[12].x) / 2, y: (P[11].y + P[12].y) / 2 } : ok(0) ? P[0] : null;
      if (c) {
        const sw = sh ? Math.hypot(P[11].x - P[12].x, P[11].y - P[12].y) : w * 0.2;
        const cy = hp ? (c.y + (P[23].y + P[24].y) / 2) / 2 : c.y;
        const tip = ok(15) && ok(16) ? { x: (P[15].x + P[16].x) / 2, y: (P[15].y + P[16].y) / 2 } : ok(0) ? P[0] : c;
        add(c.x, cy, Math.max(sw * 1.5, w * 0.16), tip.x, tip.y);
      }
    } else if (scene.objects?.length) {
      for (const o of scene.objects) { const r = o.rect; add(r.x + r.w / 2, r.y + r.h / 2, Math.max(r.w, r.h) * 0.75, r.x + r.w / 2, r.y + r.h / 2); }
    } else if (scene.faces?.length) {
      for (const f of scene.faces) {
        const p = f.pts; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        for (const q of p) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        add(cx, cy, Math.max(x1 - x0, y1 - y0) * 0.75, p[1]?.x ?? cx, p[1]?.y ?? cy);
      }
    }
    return out;
  }

  update(S, scene, L) {
    const t = scene.t, w = L.w, h = L.h;
    const list = this.contacts(scene, w, h);
    const n = Math.min(4, list.length);
    const rawDt = (t - this.prevT) / 1000, dt = rawDt > 0.5 ? 0 : rawDt; // a long gap (hidden tab) is not motion
    let speed = 0;
    for (let i = 0; i < 4; i++) {
      const c = i < n ? list[i] : null, pr = this.prev[i];
      if (c) {
        if (pr && dt > 0) {
          this.vel[i * 2] += ((c[3] - pr[3]) / dt - this.vel[i * 2]) * 0.35;
          this.vel[i * 2 + 1] += ((c[4] - pr[4]) / dt - this.vel[i * 2 + 1]) * 0.35;
        } else { this.vel[i * 2] = 0; this.vel[i * 2 + 1] = 0; }
        this.prev[i] = c;
        this.pts.set(c, i * 4);
        speed = Math.max(speed, Math.hypot(this.vel[i * 2], this.vel[i * 2 + 1]));
      } else { this.prev[i] = null; this.vel[i * 2] = 0; this.vel[i * 2 + 1] = 0; this.pts.fill(0, i * 4, i * 4 + 4); }
    }
    this.prevT = t; this.n = n;
    this.motion += (Math.min(1, speed / 1.6) - this.motion) * 0.15;

    const p = n ? list[0] : null;
    if (p) { this.light[0] += (p[3] - this.light[0]) * 0.35; this.light[1] += (p[4] - this.light[1]) * 0.35; }
    this.light[2] += ((p ? 1 : 0) - this.light[2]) * 0.08;
    this.focusK += ((n ? 1 : 0) - this.focusK) * 0.12;
    this.tiltX += ((p ? (p[0] - 0.5) * 0.9 : 0) - this.tiltX) * 0.06;
    this.tiltY += ((p ? (0.5 - p[1]) * 0.7 : 0) - this.tiltY) * 0.06;

    // ripples: pinches and sudden motion of the primary contact
    let spawn = null;
    for (const hd of scene.hands || []) if (hd.pinchStart) spawn = [hd.pts[8].x / w, 1 - hd.pts[8].y / h, 1];
    if (!spawn && p && speed > 0.95 && t - this.lastRip > 260) spawn = [p[3], p[4], 0.7];
    if (spawn && t - this.lastRip > 90) { this.rips.push({ x: spawn[0], y: spawn[1], t0: t, s: spawn[2] }); this.lastRip = t; }
    this.rips = this.rips.filter((r) => t - r.t0 < 1100 && t >= r.t0).slice(-6);
    this.ripBuf.fill(0);
    this.rips.forEach((r, i) => this.ripBuf.set([r.x, r.y, (t - r.t0) / 1000, r.s], i * 4));
  }

  // ---------------- frame ----------------
  render(S, scene, video, L) {
    if (!this.ok || this.lost) return false;
    const gl = this.gl;
    if (!FX_KEYS.some((k) => S[k])) return false;
    if (video.readyState < 2 || !video.videoWidth || !L.vw) {
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0.02, 0.024, 0.027, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      return true;
    }
    this.frame++;
    this.update(S, scene, L);

    if (video.currentTime !== this.vt) {
      this.vt = video.currentTime;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const acc = hexRgb(S.accent), sec = hexRgb(S.secondary), W = this.canvas.width, H = this.canvas.height;
    const rw = (L.vw * L.s) / L.w, rh = (L.vh * L.s) / L.h;
    const rect = [L.ox / L.w, 1 - (L.oy + L.vh * L.s) / L.h, rw, rh];

    if (S.fxRelief) {
      gl.clearColor(0.016, 0.02, 0.024, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      this.drawRelief(S, rect, acc, sec);
      if (S.fxParticles) this.drawParticles(S, acc, sec);
      gl.disable(gl.BLEND);
      return true;
    }

    const defs = [];
    if (S.fxLens) defs.push('FX_LENS');
    if (S.fxGlitch) defs.push('FX_GLITCH');
    if (S.fxRipple) defs.push('FX_RIPPLE');
    if (S.fxFocus) defs.push('FX_FOCUS');
    if (S.fxNight) defs.push('FX_NIGHT');
    if (S.fxThermal) defs.push('FX_THERMAL');
    if (S.fxEdge) defs.push('FX_EDGE');
    if (S.fxRelight) defs.push('FX_RELIGHT');
    const prog = this.program('feed:' + defs.join(','), QUAD_VS, FEED_FS, defs.map((d) => `#define ${d} 1`).join('\n'));
    this.use(prog);
    gl.uniform1i(this.u('uTex'), 0);
    gl.uniform2f(this.u('uRes'), W, H);
    gl.uniform4fv(this.u('uRect'), rect);
    gl.uniform1f(this.u('uMirror'), S.mirror ? 1 : 0);
    gl.uniform1f(this.u('uTime'), scene.t % 3600000);
    gl.uniform1f(this.u('uStrength'), +S.fxStrength || 1);
    gl.uniform1f(this.u('uGlitch'), 0.12 + 0.88 * this.motion);
    gl.uniform1f(this.u('uFocus'), this.focusK);
    gl.uniform3fv(this.u('uAccent'), acc);
    gl.uniform3fv(this.u('uSecond'), sec);
    gl.uniform4fv(this.u('uPts'), this.pts);
    gl.uniform1i(this.u('uNPts'), this.n);
    gl.uniform3fv(this.u('uLight'), this.light);
    gl.uniform4fv(this.u('uRip'), this.ripBuf);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (S.fxParticles) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      this.drawParticles(S, acc, sec);
      gl.disable(gl.BLEND);
    }
    return true;
  }

  drawParticles(S, acc, sec) {
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height;
    this.use(this.program('particles', PARTICLE_VS, PARTICLE_FS));
    gl.uniform1f(this.u('uTime'), performance.now() % 3600000);
    gl.uniform1f(this.u('uAspect'), W / H);
    gl.uniform1f(this.u('uPt'), Math.max(1.2, (H / 720) * 2.6));
    gl.uniform1f(this.u('uStrength'), +S.fxStrength || 1);
    gl.uniform1i(this.u('uMode'), MODES[S.fxParticleMode] ?? 0);
    gl.uniform1i(this.u('uNPts'), this.n);
    gl.uniform4fv(this.u('uPts'), this.pts);
    gl.uniform2fv(this.u('uVel'), this.vel);
    gl.uniform3fv(this.u('uAccent'), acc);
    gl.uniform3fv(this.u('uSecond'), sec);
    gl.bindVertexArray(this.points);
    gl.drawArrays(gl.POINTS, 0, clamp(Math.round(+S.fxParticleCount || 1800), 1, MAX_PARTICLES));
  }

  drawRelief(S, rect, acc, sec) {
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height;
    const gh = Math.round(clamp(H / 3, 80, 260)), gw = Math.round(gh * (W / H));
    if (gw !== this.gridW || gh !== this.gridH) {
      this.gridW = gw; this.gridH = gh;
      const a = new Float32Array(gw * gh * 2);
      for (let j = 0, k = 0; j < gh; j++) for (let i = 0; i < gw; i++) { a[k++] = (i + 0.5) / gw; a[k++] = (j + 0.5) / gh; }
      gl.bindVertexArray(this.grid);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuf);
      gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
    }
    this.use(this.program('relief', RELIEF_VS, RELIEF_FS));
    gl.uniform1i(this.u('uTex'), 0);
    gl.uniform1f(this.u('uMirror'), S.mirror ? 1 : 0);
    gl.uniform1f(this.u('uDepth'), (+S.fxReliefDepth || 0) * 1.6);
    gl.uniform1f(this.u('uAspect'), W / H);
    gl.uniform1f(this.u('uTime'), performance.now() % 3600000);
    gl.uniform1f(this.u('uPt'), Math.max(1.5, (H / 720) * 2.6));
    gl.uniform2f(this.u('uCell'), 1 / gw, 1 / gh);
    gl.uniform2f(this.u('uTilt'), this.tiltX + 0.1 * Math.sin(performance.now() * 0.0005), this.tiltY + 0.07 * Math.sin(performance.now() * 0.00037 + 1.3));
    gl.uniform3fv(this.u('uAccent'), acc);
    gl.uniform3fv(this.u('uSecond'), sec);
    gl.bindVertexArray(this.grid);
    gl.drawArrays(gl.POINTS, 0, gw * gh);
  }
}
