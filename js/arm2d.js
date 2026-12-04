// 2D arm renderer — anatomical, mechanical, tactical and CAD arm styles with
// composable layers. Every style draws in a local frame per segment, so the arm
// can bend, scale and rotate freely. Widths are expressed in "arm units" (W).
import { clamp } from './geometry.js';
import { rgba, mixHex, depthColor, toHex } from './color.js';

const MONO = '"Geist Mono", ui-monospace, monospace';
const TAU = Math.PI * 2;
const CM = 11.46; // px per centimetre at hand scale 1 (110 px palm ≈ 9.6 cm)
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };

// Local frame of a limb segment: unit direction, unit normal and length.
function frame(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L;
  return { a, b, L, ux, uy, nx: -uy, ny: ux, ang: Math.atan2(uy, ux) };
}
// Point at fraction t along the frame, o widths to the +normal side.
const at = (f, t, o, W) => ({ x: f.a.x + f.ux * t * f.L + f.nx * o * W, y: f.a.y + f.uy * t * f.L + f.ny * o * W });
const atPx = (f, t, o) => ({ x: f.a.x + f.ux * t * f.L + f.nx * o, y: f.a.y + f.uy * t * f.L + f.ny * o });

// Closed shape following a half-width profile, with rounded ends.
function ribbon(ctx, f, W, wf, n = 14) {
  ctx.beginPath();
  ctx.arc(f.a.x, f.a.y, Math.max(0.01, wf(0) * W), f.ang + Math.PI / 2, f.ang + Math.PI * 1.5);
  for (let i = 1; i <= n; i++) { const p = at(f, i / n, -wf(i / n), W); ctx.lineTo(p.x, p.y); }
  ctx.arc(f.b.x, f.b.y, Math.max(0.01, wf(1) * W), f.ang - Math.PI / 2, f.ang + Math.PI / 2);
  for (let i = n - 1; i >= 0; i--) { const p = at(f, i / n, wf(i / n), W); ctx.lineTo(p.x, p.y); }
  ctx.closePath();
}
// Same, with flat ends.
function band(ctx, f, W, wf, n = 8) {
  ctx.beginPath();
  for (let i = 0; i <= n; i++) { const p = at(f, i / n, wf(i / n), W); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
  for (let i = n; i >= 0; i--) { const p = at(f, i / n, -wf(i / n), W); ctx.lineTo(p.x, p.y); }
  ctx.closePath();
}
// Chamfered plate between two stations of a frame.
function plate(ctx, f, t0, t1, w0, w1, W, c) {
  const ct = Math.min(0.45, (c * W) / f.L);
  const pts = [at(f, t0 + ct, -w0, W), at(f, t1 - ct, -w1, W), at(f, t1, -w1 + c, W), at(f, t1, w1 - c, W),
    at(f, t1 - ct, w1, W), at(f, t0 + ct, w0, W), at(f, t0, w0 - c, W), at(f, t0, -w0 + c, W)];
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
}
// Closed outline of the whole limb: two tapered bands joined at the elbow with
// a rounded outer corner and a mitred inner corner.
function silhouette(ctx, up, fo, W, wu, wf, n = 8) {
  const P = (f, t, s, w) => [f.a.x + f.ux * t * f.L + f.nx * s * w, f.a.y + f.uy * t * f.L + f.ny * s * w];
  const b = up ? (Math.sign(up.ux * fo.uy - up.uy * fo.ux) || 1) : 1;
  const wE = (up ? wu(1) : wf(0)) * W;
  const e = fo.a;
  ctx.beginPath();
  if (up) { ctx.moveTo(...P(up, 0, -b, wu(0) * W)); for (let i = 1; i <= n; i++) ctx.lineTo(...P(up, i / n, -b, wu(i / n) * W)); }
  else ctx.moveTo(...P(fo, 0, -b, wE));
  // outer corner
  const a1 = fo.ang - (b * Math.PI) / 2;
  if (up) {
    const a0 = up.ang - (b * Math.PI) / 2, d = wrap(a1 - a0);
    ctx.arc(e.x, e.y, wE, a0, a0 + d, d < 0);
  } else ctx.arc(e.x, e.y, wE, a1, a1 - b * Math.PI, b > 0);
  for (let i = 1; i <= n; i++) ctx.lineTo(...P(fo, i / n, -b, wf(i / n) * W));
  ctx.lineTo(...P(fo, 1, b, wf(1) * W));
  // inner side, mitred where the two inner edges meet
  let sU = 0, sF = 0;
  if (up) {
    const cr = Math.abs(up.ux * fo.uy - up.uy * fo.ux);
    if (cr > 0.06) {
      const dnx = fo.nx - up.nx, dny = fo.ny - up.ny;
      sU = clamp((wE * (dnx * fo.uy - dny * fo.ux)) / cr, -0.5 * up.L, 0);
      sF = clamp((wE * (dnx * up.uy - dny * up.ux)) / cr, 0, 0.5 * fo.L);
    }
  }
  for (let i = n; i >= 0; i--) { const t = i / n; if (t * fo.L >= sF) ctx.lineTo(...P(fo, t, b, wf(t) * W)); }
  if (up) {
    const tU = 1 + sU / up.L, tF = sF / fo.L;
    const c1 = P(up, tU, b, wu(tU) * W), c2 = P(fo, tF, b, wf(tF) * W);
    ctx.lineTo((c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2);
    for (let i = n; i >= 0; i--) { const t = i / n; if (t * up.L >= tU * up.L) ctx.lineTo(...P(up, t, b, wu(t) * W)); }
    ctx.arc(up.a.x, up.a.y, wu(0) * W, up.ang + (b * Math.PI) / 2, up.ang - (b * Math.PI) / 2 + (b > 0 ? TAU : 0), b < 0);
  }
  ctx.closePath();
}
// Half-width profile of the limb envelope per style, in arm units: how much
// soft tissue each style wants around its structure.
const ENVELOPE = { anatomy: 2.7, neural: 2.2, exo: 1.75, tactical: 1.6, blueprint: 1.5, conduit: 1.3, truss: 1.5, bone: 1.6, rail: 1.25, line: 1 };
function limbProfile(style) {
  const k = ENVELOPE[style] || 1.6;
  return { k, wu: (t) => k * (1 - 0.24 * t), wf: (t) => k * (0.76 - 0.27 * t + 0.16 * Math.sin(Math.PI * clamp(t / 0.6, 0, 1))) };
}
// Smooth curve through a list of points.
function smoothPath(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
  const l = pts[pts.length - 1];
  ctx.lineTo(l.x, l.y);
}
// Point at arc length s along a polyline.
function along(pts, s) {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    if (s <= L) return { x: a.x + ((b.x - a.x) * s) / L, y: a.y + ((b.y - a.y) * s) / L };
    s -= L;
  }
  return pts[pts.length - 1];
}

export class ArmRenderer {
  constructor(ov) {
    this.ov = ov; this.ctx = ov.ctx;
    this.s = new Map();
    this.glow = false; this.dash = null; this.glowCol = '#fff';
  }

  // ---------------- state ----------------
  key(arm) { return arm.estimated ? 'e' + arm.handId : 'p' + arm.side; }
  state(arm, t) {
    let st = this.s.get(this.key(arm));
    if (!st) { st = { bend: 1, thumb: 1, roll: null, rom: null, hist: [] }; this.s.set(this.key(arm), st); }
    st.seen = t;
    return st;
  }
  prune(scene, t) {
    for (const [k, st] of this.s) {
      const gone = !scene.arms.some((a) => this.key(a) === k);
      if (gone && (st.seen == null || t - st.seen > 400 || t < st.seen)) this.s.delete(k);
    }
  }

  // ---------------- primitives ----------------
  stroke(w, c, glow = 1) {
    const { ctx } = this;
    if (this.dash) ctx.setLineDash(this.dash);
    if (this.glow && glow > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha *= 0.2 * glow;
      ctx.lineWidth = w * 3.2 + 2.5; ctx.strokeStyle = this.glowCol;
      ctx.stroke();
      ctx.restore();
    }
    ctx.lineWidth = w; ctx.strokeStyle = c; ctx.stroke();
    if (this.dash) ctx.setLineDash([]);
  }
  ln(a, b, w, c, glow) { const { ctx } = this; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); this.stroke(w, c, glow); }
  circ(x, y, r) { const { ctx } = this; ctx.beginPath(); ctx.arc(x, y, Math.max(0.01, r), 0, TAU); }
  dot(x, y, r, c) { const { ctx } = this; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = c; ctx.fill(); }
  fillStroke(cf, cs, w, glow) {
    const { ctx } = this;
    ctx.fillStyle = cf; ctx.fill();
    this.stroke(w, cs, glow);
  }
  chip(x, y, text, col, size = 9.5) {
    const { ctx } = this;
    ctx.font = `600 ${size}px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 12, h = size + 6;
    this.ov.rrect(x - w / 2, y - h / 2, w, h, h / 2);
    ctx.fillStyle = 'rgba(6,9,10,0.84)'; ctx.fill();
    ctx.strokeStyle = rgba(col, 0.4); ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = col; ctx.fillText(text, x, y + 0.5);
  }
  callout(anchor, f, side, text, col, edge) {
    const m = atPx(f, 0.5, side * (edge + 24));
    this.ln(anchor, m, 1, rgba(col, 0.55), 0);
    this.dot(anchor.x, anchor.y, 1.6, col);
    this.chip(m.x, m.y, text, col);
  }
  joint(kind, x, y, r, col) {
    const { ctx } = this;
    if (kind === 'none') return;
    if (kind === 'hex') {
      ctx.beginPath();
      for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3 + Math.PI / 6; const px = x + Math.cos(a) * r * 1.2, py = y + Math.sin(a) * r * 1.2; k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
      ctx.closePath();
      this.fillStroke('rgba(6,9,10,0.86)', col, Math.max(1.2, r * 0.3));
      this.dot(x, y, r * 0.36, col);
    } else if (kind === 'cross') {
      const g = r * 0.5, l = r * 1.6;
      ctx.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + dx * g, y + dy * g); ctx.lineTo(x + dx * l, y + dy * l); }
      this.stroke(1.3, col);
      this.dot(x, y, 1.7, col);
    } else if (kind === 'disc') {
      this.circ(x, y, r); this.fillStroke('rgba(6,9,10,0.86)', rgba(col, 0.65), 1.2);
      this.dot(x, y, r * 0.5, col);
    } else this.ov.shape('ring', x, y, r, col);
  }

  // ---------------- entry point ----------------
  color(S, arm) {
    switch (S.armColor) {
      case 'accent': return S.accent;
      case 'state': return arm.estimated ? S.secondary : S.accent;
      case 'depth': return depthColor(clamp(0.5 + (arm.ez || 0) / 420, 0, 1));
      default: return arm.side === 'L' ? S.accent : S.secondary;
    }
  }

  draw(S, arm, scene, t) {
    if (arm.estimated && S.armEstStyle === 'hidden') return;
    const { ctx } = this;
    const st = this.state(arm, t);
    const live = !this.ov.freeze;
    const hand = arm.handId != null ? scene.hands.find((h) => h.id === arm.handId) : null;
    const fo = frame(arm.elbow, arm.wrist);
    const up = arm.shoulder ? frame(arm.shoulder, arm.elbow) : null;
    const scale = hand ? hand.scale : clamp(fo.L / 286, 0.45, 2.4);
    const W = Math.max(2, S.armWidth * (S.armScaleHand ? scale : 1));
    const col = toHex(this.color(S, arm));
    const est = arm.estimated;

    // Which side of each segment faces the inside of the elbow (bend) and the thumb (radius).
    if (up) {
      const c = up.ux * fo.uy - up.uy * fo.ux;
      if (Math.abs(c) > 0.14) st.bend = live ? lerp(st.bend, Math.sign(c), 0.25) : Math.sign(c);
    }
    if (hand) {
      const c = fo.ux * (hand.pts[2].y - arm.wrist.y) - fo.uy * (hand.pts[2].x - arm.wrist.x);
      if (Math.abs(c) > 1e-3) st.thumb = live ? lerp(st.thumb, Math.sign(c), 0.25) : Math.sign(c);
    }
    if (live) {
      st.hist.push({ t, s: arm.shoulder, e: arm.elbow, w: arm.wrist });
      if (st.hist.length > 14) st.hist.shift();
    }

    const A = { ctx, S, arm, st, scene, t, hand, up, fo, W, col, scale, est, live, bend: st.bend, thumb: st.thumb };
    this.glow = !!S.armGlow; this.glowCol = col;
    this.dash = est && S.armEstStyle === 'dashed' ? [6, 5] : null;
    ctx.save();
    ctx.globalAlpha = S.opacity * S.armOpacity * (this.dash ? 0.82 : 1);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (S.armGhost) this.ghost(A);
    if (S.armTissue && S.armStyle !== 'carbon') this.tissue(A);
    (this[S.armStyle] || this.bone).call(this, A);
    if (S.armScale) this.scale(A);
    if (S.armLabels) this.labels(A);
    if (S.armCuff) this.cuff(A);
    if (S.armVectors) this.vectors(A);
    this.joints(A);
    if (S.armRom) this.rom(A);
    if (S.armRoll) this.roll(A);
    if (S.elbowAngle && up && arm.angle != null) this.elbow(A);
    if (est) this.estTag(A);
    ctx.restore();
  }

  // ---------------- shared layers ----------------
  ghost(A) {
    const { ctx, col, st } = A;
    const h = st.hist, n = h.length - 1;
    if (n < 1) return;
    const base = ctx.globalAlpha;
    for (let i = 0; i < n; i++) {
      const g = h[i];
      ctx.globalAlpha = base * 0.42 * ((i + 1) / (n + 1));
      const s = g.s || g.e;
      this.ln(s, g.e, 1.4, col, 0); this.ln(g.e, g.w, 1.4, col, 0);
      this.circ(g.e.x, g.e.y, Math.max(2.5, A.W * 0.4)); this.stroke(1, col, 0);
    }
    ctx.globalAlpha = base;
  }

  tissue(A) {
    const { ctx, W, col, up, fo, S } = A;
    const { wu, wf } = limbProfile(S.armStyle);
    silhouette(ctx, up, fo, W, wu, wf);
    this.fillStroke(rgba(col, 0.04), rgba(col, 0.3), 1, 0);
    // cylindrical shading: brighter along the centre line, falling off to the edges
    for (const [f, w] of up ? [[up, wu], [fo, wf]] : [[fo, wf]]) {
      ctx.save();
      band(ctx, f, W, (t) => w(t) - 0.04, 6); ctx.clip();
      const g = ctx.createLinearGradient(f.a.x - f.nx * w(0.5) * W, f.a.y - f.ny * w(0.5) * W, f.a.x + f.nx * w(0.5) * W, f.a.y + f.ny * w(0.5) * W);
      g.addColorStop(0, rgba(col, 0)); g.addColorStop(0.5, rgba(col, 0.1)); g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g; ctx.fillRect(f.a.x - f.L, f.a.y - f.L, f.L * 2, f.L * 2);
      ctx.restore();
    }
  }

  joints(A) {
    const { W, col, up, fo, S } = A;
    if (S.armStyle === 'exo') return; // the exoskeleton draws its own pivots
    const r = Math.max(4, W * 0.55);
    for (const p of up ? [up.a, up.b] : [fo.a]) this.joint(S.armJoint, p.x, p.y, r, col);
  }

  estTag(A) {
    const { ctx, col, fo, W } = A;
    ctx.font = `600 9.5px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = rgba(col, 0.9);
    ctx.fillText('EST', fo.a.x, fo.a.y - Math.max(4, W * 0.55) - 9);
  }

  elbow(A) {
    const { ctx, col, arm } = A;
    const s = arm.shoulder, e = arm.elbow, w = arm.wrist;
    const a1 = Math.atan2(s.y - e.y, s.x - e.x), a2 = Math.atan2(w.y - e.y, w.x - e.x);
    const d = wrap(a2 - a1), R = 26;
    ctx.beginPath(); ctx.arc(e.x, e.y, R, a1, a1 + d, d < 0);
    this.stroke(1.2, rgba(col, 0.8), 0);
    const mid = a1 + d / 2;
    this.chip(e.x + Math.cos(mid) * (R + 22), e.y + Math.sin(mid) * (R + 22), `${Math.round(arm.angle)}°`, col, 11);
  }

  labels(A) {
    const { W, col, up, fo, est, scale, bend: b, S } = A;
    const pxCm = CM * scale, { wu, wf } = limbProfile(S.armStyle);
    if (up) this.callout(atPx(up, 0.5, -b * wu(0.5) * W), up, -b, `UPPER  ${(up.L / pxCm).toFixed(0)} CM`, col, wu(0.5) * W);
    this.callout(atPx(fo, 0.5, -b * wf(0.5) * W), fo, -b, `FOREARM  ${(fo.L / pxCm).toFixed(0)} CM${est ? '  ~' : ''}`, col, wf(0.5) * W);
  }

  // Centimetre graduations along the forearm
  scale(A) {
    const { ctx, W, col, fo, scale, bend: b, S } = A;
    const pxCm = CM * scale, step = pxCm < 5 ? 2 : 1, s = -b, off = limbProfile(S.armStyle).wf(0.5) * W + 6;
    this.ln(atPx(fo, 0, s * off), atPx(fo, 1, s * off), 1, rgba(col, 0.8), 0);
    const n = Math.floor(fo.L / (pxCm * step));
    ctx.font = `600 9px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let k = 0; k <= n; k++) {
      const x = k * pxCm * step, major = (k * step) % 5 === 0;
      const p = { x: fo.a.x + fo.ux * x + fo.nx * s * off, y: fo.a.y + fo.uy * x + fo.ny * s * off };
      const q = { x: p.x + fo.nx * s * (major ? 0.5 : 0.24) * W, y: p.y + fo.ny * s * (major ? 0.5 : 0.24) * W };
      this.ln(p, q, 1, major ? col : rgba(col, 0.6), 0);
      if (major && k > 0 && k < n) {
        const lx = q.x + fo.nx * s * 9, ly = q.y + fo.ny * s * 9;
        ctx.fillStyle = rgba(col, 0.85); ctx.fillText(String(k * step), lx, ly);
      }
    }
  }

  // Slim device band on the wrist
  cuff(A) {
    const { ctx, W, col, fo, t } = A;
    const c = at(fo, 0.955, 0, W);
    const hw = 1.05 * W, hl = Math.max(3.5, 0.36 * W);
    ctx.save();
    ctx.translate(c.x, c.y); ctx.rotate(fo.ang);
    this.ov.rrect(-hl, -hw, hl * 2, hw * 2, Math.min(hl, 4));
    this.fillStroke('rgba(6,9,10,0.9)', col, 1.3, 0.5);
    ctx.fillStyle = rgba(col, 0.22);
    ctx.fillRect(-hl + 2, -hw + 3, hl * 2 - 4, 2.2);
    ctx.fillRect(-hl + 2, hw - 5.2, hl * 2 - 4, 2.2);
    for (const k of [-0.5, 0, 0.5]) {
      ctx.beginPath(); ctx.arc(0, k * hw, Math.max(1.3, W * 0.13), 0, TAU);
      ctx.fillStyle = k === 0 ? '#fff' : rgba(col, 0.45 + 0.45 * Math.sin(t * 0.004 + k * 4));
      ctx.fill();
    }
    ctx.restore();
  }

  vectors(A) {
    const { ctx, col, st } = A;
    const h = st.hist;
    if (h.length < 2) return;
    const a = h[h.length - 1], p = h[h.length - 2], dt = (a.t - p.t) / 1000;
    if (!(dt > 0)) return;
    const arrow = (q0, q1) => {
      const vx = (q1.x - q0.x) / dt, vy = (q1.y - q0.y) / dt, L = Math.hypot(vx, vy);
      if (L < 40) return;
      const k = Math.min(1, 110 / L) * 0.12, ex = q1.x + vx * k, ey = q1.y + vy * k;
      this.ln(q1, { x: ex, y: ey }, 1.6, col, 0.5);
      const an = Math.atan2(ey - q1.y, ex - q1.x);
      ctx.beginPath();
      ctx.moveTo(ex, ey); ctx.lineTo(ex - Math.cos(an - 0.4) * 8, ey - Math.sin(an - 0.4) * 8);
      ctx.moveTo(ex, ey); ctx.lineTo(ex - Math.cos(an + 0.4) * 8, ey - Math.sin(an + 0.4) * 8);
      this.stroke(1.6, col, 0);
    };
    arrow(p.e, a.e); arrow(p.w, a.w);
  }

  // Session range of elbow flexion, drawn as an arc around the joint
  rom(A) {
    const { W, col, arm, st, live } = A;
    if (!A.up) return;
    const e = arm.elbow;
    const a1 = Math.atan2(arm.shoulder.y - e.y, arm.shoulder.x - e.x), a2 = Math.atan2(arm.wrist.y - e.y, arm.wrist.x - e.x);
    const d = wrap(a2 - a1), deg = Math.abs(d) * 180 / Math.PI;
    if (live) { const R = st.rom || (st.rom = { min: deg, max: deg }); R.min = Math.min(R.min, deg); R.max = Math.max(R.max, deg); }
    const R = st.rom;
    if (!R) return;
    const sg = d < 0 ? -1 : 1, rad = Math.max(26, 3.4 * W), k = Math.PI / 180;
    this.ctx.beginPath(); this.ctx.arc(e.x, e.y, rad, a1, a1 + d, sg < 0); this.stroke(1, rgba(col, 0.3), 0);
    this.ctx.beginPath(); this.ctx.arc(e.x, e.y, rad, a1 + sg * R.min * k, a1 + sg * R.max * k, sg < 0); this.stroke(3, rgba(col, 0.75), 0);
    this.dot(e.x + Math.cos(a1 + d) * rad, e.y + Math.sin(a1 + d) * rad, 3, '#fff');
    const mid = a1 + sg * ((R.min + R.max) / 2) * k;
    this.chip(e.x + Math.cos(mid) * (rad + 30), e.y + Math.sin(mid) * (rad + 30), `ROM ${R.min.toFixed(0)}–${R.max.toFixed(0)}°`, col);
  }

  // Rotation of the hand about the forearm axis: 0° = palm toward the camera
  rollAngle(A) {
    const { hand, arm, st, scene, S, live } = A;
    const N = hand.norm, asp = scene.aspect || 1.5;
    const ax = (N[5].x - N[0].x) * asp, ay = N[5].y - N[0].y, az = (N[5].z - N[0].z) * asp;
    const bx = (N[17].x - N[0].x) * asp, by = N[17].y - N[0].y, bz = (N[17].z - N[0].z) * asp;
    // palm normal in the raw frame; cross(P5-P0, P17-P0) leaves the palm of a right hand
    const sg = hand.handedness === 'Left' ? -1 : 1;
    const nx = (ay * bz - az * by) * sg * (S.mirror ? -1 : 1), ny = (az * bx - ax * bz) * sg, nz = (ax * by - ay * bx) * sg;
    // forearm axis (elbow → wrist) in display space: y down, z away from the camera
    const fx = arm.wrist.x - arm.elbow.x, fy = arm.wrist.y - arm.elbow.y, fz = arm.ez || 0;
    const fl = Math.hypot(fx, fy, fz) || 1, ux = fx / fl, uy = fy / fl, uz = fz / fl;
    const d = nx * ux + ny * uy + nz * uz;
    const px = nx - d * ux, py = ny - d * uy, pz = nz - d * uz;
    let e1x = uy, e1y = -ux;
    const e1l = Math.hypot(e1x, e1y) || 1;
    e1x /= e1l; e1y /= e1l;
    const e2x = -uz * e1y, e2y = uz * e1x, e2z = ux * e1y - uy * e1x;
    const ang = Math.atan2(px * e1x + py * e1y, px * e2x + py * e2y + pz * e2z);
    st.roll = st.roll == null || !live ? ang : st.roll + wrap(ang - st.roll) * 0.2;
    return st.roll;
  }

  roll(A) {
    const { ctx, W, col, fo, hand, bend: b } = A;
    if (!hand) return;
    const r = this.rollAngle(A);
    if (r == null) return;
    const c = atPx(fo, 0.84, -b * (2.3 * W + 30)), R = 13;
    this.ln(atPx(fo, 0.84, -b * 1.3 * W), { x: c.x, y: c.y }, 1, rgba(col, 0.5), 0);
    this.circ(c.x, c.y, R); this.fillStroke('rgba(6,9,10,0.84)', rgba(col, 0.8), 1.2, 0.4);
    ctx.beginPath();
    for (let k = 0; k < 12; k++) { const a = (k * Math.PI) / 6, r0 = k % 3 ? R - 2.5 : R - 5; ctx.moveTo(c.x + Math.cos(a) * r0, c.y + Math.sin(a) * r0); ctx.lineTo(c.x + Math.cos(a) * (R - 1), c.y + Math.sin(a) * (R - 1)); }
    this.stroke(1, rgba(col, 0.6), 0);
    const na = -Math.PI / 2 + r;
    this.ln({ x: c.x - Math.cos(na) * 3, y: c.y - Math.sin(na) * 3 }, { x: c.x + Math.cos(na) * (R - 3), y: c.y + Math.sin(na) * (R - 3) }, 1.6, col, 0.4);
    this.dot(c.x, c.y, 1.8, '#fff');
    const deg = Math.round((r * 180) / Math.PI);
    this.chip(c.x, c.y + R + 12, `ROLL ${deg >= 0 ? '+' : ''}${deg}°`, col, 9);
  }

  // ---------------- styles ----------------

  // Humerus, radius and ulna, with optional muscle bellies and vessels
  anatomy(A) {
    const { ctx, W, col, up, fo, thumb: r, S } = A;
    const lw = clamp(W * 0.16, 1, 1.6), fill = rgba(col, 0.24), line = rgba(col, 0.95);
    if (S.armMuscle) this.muscles(A);
    if (up) {
      // humerus: head, shaft, distal flare
      ribbon(ctx, up, W, (t) => 0.5 + 0.5 * Math.exp(-((t / 0.1) ** 2)) + 0.36 * Math.exp(-(((1 - t) / 0.085) ** 2)), 18);
      this.fillStroke(fill, line, lw);
      this.ln(at(up, 0.22, 0, W), at(up, 0.82, 0, W), lw * 0.9, rgba(col, 0.3), 0);
      // epicondyles
      for (const s of [-1, 1]) { const p = at(up, 1, s * 0.34, W); this.circ(p.x, p.y, W * 0.36); }
      this.fillStroke(fill, line, lw);
    }
    // radius runs along the thumb side, ulna along the other
    ribbon(ctx, frame(at(fo, 0.03, r * 0.6, W), at(fo, 0.985, r * 0.68, W)), W,
      (t) => 0.27 + 0.2 * Math.exp(-(((1 - t) / 0.13) ** 2)) + 0.1 * Math.exp(-((t / 0.08) ** 2)), 12);
    this.fillStroke(fill, line, lw);
    ribbon(ctx, frame(at(fo, -0.035, -r * 0.56, W), at(fo, 0.975, -r * 0.64, W)), W,
      (t) => 0.21 + 0.46 * Math.exp(-((t / 0.085) ** 2)), 12);
    this.fillStroke(fill, line, lw);
    // carpal block
    const c = at(fo, 1, 0, W);
    ctx.beginPath(); ctx.ellipse(c.x, c.y, W * 0.42, W * 0.98, fo.ang, 0, TAU);
    this.fillStroke(fill, line, lw);
    if (S.armVessels) this.vessels(A);
  }

  spindle(o, i, bulge, width, c) {
    const { ctx } = this;
    const mx = (o.x + i.x) / 2 + bulge.x, my = (o.y + i.y) / 2 + bulge.y;
    const n = 12, C = [];
    for (let k = 0; k <= n; k++) {
      const s = k / n, u = 1 - s;
      const x = u * u * o.x + 2 * u * s * mx + s * s * i.x, y = u * u * o.y + 2 * u * s * my + s * s * i.y;
      const tx = 2 * u * (mx - o.x) + 2 * s * (i.x - mx), ty = 2 * u * (my - o.y) + 2 * s * (i.y - my);
      const tl = Math.hypot(tx, ty) || 1;
      C.push({ x, y, nx: -ty / tl, ny: tx / tl, w: width * Math.pow(Math.sin(Math.PI * s), 0.7) });
    }
    ctx.beginPath();
    C.forEach((p, k) => { const x = p.x + p.nx * p.w, y = p.y + p.ny * p.w; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    for (let k = n; k >= 0; k--) { const p = C[k]; ctx.lineTo(p.x - p.nx * p.w, p.y - p.ny * p.w); }
    ctx.closePath();
    this.fillStroke(c.fill, c.line, 1, 0.6);
    for (const q of [-0.5, 0, 0.5]) {
      ctx.beginPath();
      C.forEach((p, k) => { const x = p.x + p.nx * p.w * q, y = p.y + p.ny * p.w * q; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      this.stroke(0.7, c.fibre, 0);
    }
    this.ln(o, C[1], 1.6, c.tendon, 0); this.ln(C[n - 1], i, 1.6, c.tendon, 0);
  }

  muscles(A) {
    const { W, col, up, fo, bend: b, thumb: r } = A;
    // muscles are soft volumes (filled, faint outline); bones are hard outlines
    const c = { fill: rgba(col, 0.2), line: rgba(col, 0.38), fibre: rgba(col, 0.3), tendon: rgba(col, 0.85) };
    const M = (o, i, nx, ny, k, width) => this.spindle(o, i, { x: nx * k * W, y: ny * k * W }, width * W, c);
    if (up) {
      // biceps on the inside of the bend, triceps on the outside; tendons cross the elbow
      const bi = at(up, 0.92, b * 0.85, W), ti = at(up, 0.96, -b * 0.7, W);
      M(at(up, 0.16, b * 0.75, W), bi, up.nx * b, up.ny * b, 1.15, 1.1);
      M(at(up, 0.12, -b * 0.7, W), ti, -up.nx * b, -up.ny * b, 1.15, 1.05);
      this.ln(bi, at(fo, 0.16, r * 0.62, W), 1.6, c.tendon, 0);
      this.ln(ti, at(fo, -0.03, -r * 0.58, W), 1.6, c.tendon, 0);
    }
    // brachioradialis, flexor mass and extensor mass of the forearm
    M(at(fo, -0.1, r * 0.9, W), at(fo, 0.8, r * 0.78, W), fo.nx * r, fo.ny * r, 0.8, 0.66);
    M(at(fo, -0.03, -r * 0.85, W), at(fo, 0.9, -r * 0.26, W), -fo.nx * r, -fo.ny * r, 0.8, 0.74);
    M(at(fo, -0.02, r * 0.7, W), at(fo, 0.88, r * 0.3, W), fo.nx * r, fo.ny * r, 0.5, 0.5);
  }

  vessels(A) {
    const { ctx, W, col, up, fo, bend: b, thumb: r } = A;
    const art = rgba(mixHex('#ff5d73', col, 0.25), 0.85), vein = rgba(mixHex('#8fb3ff', col, 0.25), 0.55), nerve = rgba(mixHex('#f5e6a8', col, 0.3), 0.8);
    const curve = (pts, w, c) => { smoothPath(ctx, pts); this.stroke(w, c, 0.5); };
    const branch = (p, f, s, len, w, c) => {
      const ang = f.ang + s * 1.05, e = { x: p.x + Math.cos(ang) * len * W, y: p.y + Math.sin(ang) * len * W };
      ctx.beginPath(); ctx.moveTo(p.x, p.y);
      ctx.quadraticCurveTo((p.x + e.x) / 2 + f.ux * len * W * 0.3, (p.y + e.y) / 2 + f.uy * len * W * 0.3, e.x, e.y);
      this.stroke(w, c, 0);
    };
    const art2 = rgba(mixHex('#ff5d73', col, 0.25), 0.5);
    if (up) {
      // brachial artery: medial side of the upper arm, across the elbow, down the forearm
      curve([at(up, 0.03, b * 0.45, W), at(up, 0.45, b * 1.0, W), at(up, 0.93, b * 0.5, W), at(fo, 0.15, 0, W), at(fo, 0.55, -r * 0.14, W), at(fo, 0.97, 0, W)], 1.3, art);
      // ulnar nerve: behind the medial epicondyle, along the ulna
      curve([at(up, 0.5, -b * 0.7, W), at(up, 0.98, -b * 0.85, W), at(fo, 0.3, -r * 0.8, W), at(fo, 0.95, -r * 0.62, W)], 0.95, nerve);
      // cephalic vein
      curve([at(up, 0.06, b * 1.9, W), at(up, 0.55, b * 2.2, W), at(fo, 0.12, r * 1.55, W), at(fo, 0.6, r * 1.5, W), at(fo, 0.96, r * 1.0, W)], 0.85, vein);
      for (const [tt, s] of [[0.3, -1], [0.55, 1], [0.78, -1]]) branch(at(up, tt, b * 0.95, W), up, s * b, 1.0, 0.8, art2);
    } else {
      curve([at(fo, 0.02, 0, W), at(fo, 0.5, -r * 0.14, W), at(fo, 0.97, 0, W)], 1.25, art);
      curve([at(fo, 0.04, -r * 0.8, W), at(fo, 0.5, -r * 0.8, W), at(fo, 0.95, -r * 0.62, W)], 0.95, nerve);
      curve([at(fo, 0.04, r * 1.55, W), at(fo, 0.6, r * 1.5, W), at(fo, 0.96, r * 1.0, W)], 0.85, vein);
    }
    for (const [tt, s] of [[0.28, 1], [0.5, -1], [0.72, 1]]) branch(at(fo, tt, -r * 0.14, W), fo, s * r, 0.8, 0.75, art2);
  }

  // Articulated hard-surface rig: beam, hydraulic ram, vambrace lames, elbow pivot
  exo(A) {
    const { ctx, W, col, up, fo, bend: b, S } = A;
    const dark = 'rgba(6,9,10,0.62)', lw = 1.3, solid = '#0a0e10';
    if (up) {
      if (S.armJoint !== 'none') {
        ctx.beginPath(); ctx.arc(up.a.x, up.a.y, 1.75 * W, up.ang + Math.PI - 1.2, up.ang + Math.PI + 1.2); this.stroke(1.6, col);
        ctx.beginPath(); ctx.arc(up.a.x, up.a.y, 1.4 * W, up.ang + Math.PI - 0.95, up.ang + Math.PI + 0.95); this.stroke(1, rgba(col, 0.45), 0);
      }
      plate(ctx, up, 0.08, 0.93, 0.98, 0.74, W, 0.3); this.fillStroke(dark, col, lw);
      plate(ctx, up, 0.24, 0.76, 0.27, 0.2, W, 0.1); this.fillStroke(rgba(col, 0.07), rgba(col, 0.55), 1, 0);
      for (const tt of [0.19, 0.5, 0.81]) { const hw = lerp(0.98, 0.74, tt); this.ln(at(up, tt, -hw, W), at(up, tt, hw, W), 1, rgba(col, 0.3), 0); }
      // hydraulic ram on the outside of the bend
      const p0 = at(up, 0.1, -b * 1.3, W), p1 = at(up, 0.6, -b * 1.18, W), p2 = at(up, 0.95, -b * 0.98, W);
      this.ln(p0, p1, 0.5 * W + 2.4, rgba(col, 0.95), 0); this.ln(p0, p1, 0.5 * W, solid, 0);
      this.ln(p1, p2, 0.17 * W + 2, rgba(col, 0.9), 0); this.ln(p1, p2, 0.17 * W, 'rgba(6,9,10,0.9)', 0);
      this.circ(p0.x, p0.y, 0.2 * W); this.fillStroke(solid, col, 1.1, 0);
      this.circ(p2.x, p2.y, 0.16 * W); this.fillStroke(solid, col, 1.1, 0);
    }
    for (const [t0, t1, w0, w1] of [[0.04, 0.45, 1.2, 1.02], [0.37, 0.75, 1.04, 0.84], [0.67, 0.965, 0.88, 0.68]]) {
      plate(ctx, fo, t0, t1, w0, w1, W, 0.24); this.fillStroke(dark, col, lw);
    }
    for (const s of [-1, 1]) this.ln(at(fo, 0.08, s * 0.16, W), at(fo, 0.94, s * 0.12, W), 1, rgba(col, 0.35), 0);
    // power cable
    const c0 = at(fo, 0.02, -b * 1.25, W), c1 = at(fo, 0.5, -b * 1.75, W), c2 = at(fo, 0.95, -b * 0.9, W);
    ctx.beginPath(); ctx.moveTo(c0.x, c0.y); ctx.quadraticCurveTo(c1.x, c1.y, c2.x, c2.y); this.stroke(1.1, rgba(col, 0.6), 0.5);
    if (S.armJoint !== 'none') {
      const e = fo.a;
      this.circ(e.x, e.y, 1.2 * W); this.fillStroke('rgba(6,9,10,0.88)', col, 1.5);
      ctx.setLineDash([3, 3]); this.circ(e.x, e.y, 0.78 * W); this.stroke(1, rgba(col, 0.55), 0); ctx.setLineDash(this.dash || []);
      this.joint('hex', e.x, e.y, Math.max(3, 0.36 * W), col);
    }
    plate(ctx, fo, 0.955, 1.0, 0.84, 0.84, W, 0.06); this.fillStroke(dark, col, 1.1, 0);
  }

  // Twin rails with graduations and direction chevrons
  tactical(A) {
    const { ctx, W, col, up, fo } = A;
    const lw = 1.3, thin = rgba(col, 0.45);
    const seg = (f, h0, h1) => {
      this.ln(at(f, 0, h0, W), at(f, 1, h1, W), lw, col);
      this.ln(at(f, 0, -h0, W), at(f, 1, -h1, W), lw, col);
      for (const [tt, hh] of [[0, h0], [1, h1]]) {
        this.ln(at(f, tt, -hh - 0.24, W), at(f, tt, -hh, W), lw, col);
        this.ln(at(f, tt, hh, W), at(f, tt, hh + 0.24, W), lw, col);
      }
      ctx.setLineDash([2, 5]); this.ln(at(f, 0, 0, W), at(f, 1, 0, W), 1, thin, 0); ctx.setLineDash(this.dash || []);
      const step = W * 0.5, n = Math.floor(f.L / step);
      for (let k = 1; k < n; k++) {
        const tt = (k * step) / f.L, hh = lerp(h0, h1, tt), big = k % 4 === 0;
        this.ln(at(f, tt, hh, W), at(f, tt, hh + (big ? 0.34 : 0.18), W), 1, big ? col : thin, 0);
      }
    };
    if (up) seg(up, 1.3, 1.05);
    seg(fo, 1.1, 0.8);
    for (const tt of [0.3, 0.5, 0.7]) {
      const p = at(fo, tt, 0, W), s = 0.34 * W;
      ctx.beginPath();
      ctx.moveTo(p.x - fo.ux * s + fo.nx * s, p.y - fo.uy * s + fo.ny * s); ctx.lineTo(p.x, p.y); ctx.lineTo(p.x - fo.ux * s - fo.nx * s, p.y - fo.uy * s - fo.ny * s);
      this.stroke(1.3, rgba(col, 0.75), 0);
    }
  }

  // CAD drawing: part envelopes, centre lines, dimension lines and section hatching
  blueprint(A) {
    const { ctx, W, col, up, fo, scale, bend: b } = A;
    const thin = rgba(col, 0.45), pxCm = CM * scale;
    const arrow = (p, ang) => {
      ctx.beginPath(); ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - Math.cos(ang - 0.35) * 7, p.y - Math.sin(ang - 0.35) * 7);
      ctx.lineTo(p.x - Math.cos(ang + 0.35) * 7, p.y - Math.sin(ang + 0.35) * 7);
      ctx.closePath(); ctx.fillStyle = col; ctx.fill();
    };
    const seg = (f) => {
      const s = -b, off = s * 1.9;
      plate(ctx, f, 0.04, 0.96, 1.0, 0.92, W, 0.12); this.fillStroke(rgba(col, 0.04), col, 1.2);
      ctx.setLineDash([10, 3, 2, 3]); this.ln(at(f, -0.1, 0, W), at(f, 1.1, 0, W), 1, thin, 0); ctx.setLineDash(this.dash || []);
      this.ln(at(f, 0, s * 1.08, W), at(f, 0, off + s * 0.3, W), 1, thin, 0);
      this.ln(at(f, 1, s * 1.08, W), at(f, 1, off + s * 0.3, W), 1, thin, 0);
      const d0 = at(f, 0, off, W), d1 = at(f, 1, off, W);
      this.ln(d0, d1, 1, col, 0);
      arrow(d0, f.ang); arrow(d1, f.ang + Math.PI);
      const m = at(f, 0.5, off, W), txt = `${(f.L / pxCm).toFixed(1)} cm`;
      ctx.save();
      ctx.translate(m.x, m.y); ctx.rotate(f.ang); if (Math.abs(f.ang) > Math.PI / 2) ctx.rotate(Math.PI);
      ctx.font = `600 10px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(txt).width + 8;
      ctx.fillStyle = 'rgba(6,9,10,0.92)'; ctx.fillRect(-tw / 2, -7, tw, 14);
      ctx.fillStyle = col; ctx.fillText(txt, 0, 0.5);
      ctx.restore();
    };
    if (up) seg(up);
    seg(fo);
    for (const p of up ? [up.a, up.b] : [fo.a]) {
      const r = 1.5 * W;
      this.circ(p.x, p.y, r); this.fillStroke(rgba(col, 0.05), col, 1.2);
      ctx.save();
      this.circ(p.x, p.y, r - 1); ctx.clip();
      ctx.beginPath();
      for (let k = -14; k <= 14; k++) { const o = k * 4; ctx.moveTo(p.x + o - r, p.y + r); ctx.lineTo(p.x + o + r, p.y - r); }
      this.stroke(0.7, rgba(col, 0.3), 0);
      ctx.restore();
      this.ln({ x: p.x - r * 1.35, y: p.y }, { x: p.x + r * 1.35, y: p.y }, 1, thin, 0);
      this.ln({ x: p.x, y: p.y - r * 1.35 }, { x: p.x, y: p.y + r * 1.35 }, 1, thin, 0);
    }
  }

  // Glowing core inside a containment sheath, with travelling energy packets
  conduit(A) {
    const { ctx, W, col, up, fo, t } = A;
    const pts = up ? [up.a, up.b, fo.b] : [fo.a, fo.b];
    const line = () => { ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y); };
    for (const f of up ? [up, fo] : [fo]) for (const s of [-1, 1]) this.ln(at(f, 0, s * 0.55, W), at(f, 1, s * 0.55, W), 1, rgba(col, 0.4), 0);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    line(); ctx.lineWidth = W * 1.9; ctx.strokeStyle = rgba(col, 0.07); ctx.stroke();
    line(); ctx.lineWidth = W * 0.9; ctx.strokeStyle = rgba(col, 0.2); ctx.stroke();
    ctx.restore();
    line(); this.stroke(Math.max(1.6, W * 0.32), rgba(col, 0.95), 0);
    line(); this.stroke(Math.max(1, W * 0.1), 'rgba(255,255,255,0.85)', 0);
    for (const f of up ? [up, fo] : [fo]) {
      const n = Math.max(2, Math.round(f.L / (W * 1.7)));
      for (let k = 0; k < n; k++) {
        const p = at(f, (k + 0.5) / n, 0, W);
        ctx.beginPath(); ctx.ellipse(p.x, p.y, 0.72 * W, 0.22 * W, f.ang, 0, TAU); this.stroke(1, rgba(col, 0.6), 0);
      }
    }
    const total = (up ? up.L : 0) + fo.L;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 6; i++) {
      const s = ((t * 0.00042 + i / 6) % 1) * total;
      const p = along(pts, s), q = along(pts, Math.max(0, s - 22));
      ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(p.x, p.y);
      ctx.lineWidth = Math.max(2, W * 0.5); ctx.strokeStyle = rgba(col, 0.55); ctx.stroke();
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.8, W * 0.26), 0, TAU); ctx.fillStyle = '#fff'; ctx.fill();
    }
    ctx.restore();
    for (const p of up ? [up.a, up.b] : [fo.a]) {
      this.circ(p.x, p.y, 0.95 * W); this.fillStroke('rgba(6,9,10,0.85)', col, 1.4);
      ctx.setLineDash([4, 4]); ctx.lineDashOffset = -t * 0.02;
      this.circ(p.x, p.y, 0.6 * W); this.stroke(1, rgba(col, 0.7), 0);
      ctx.setLineDash(this.dash || []); ctx.lineDashOffset = 0;
      this.dot(p.x, p.y, Math.max(1.5, 0.2 * W), '#fff');
    }
  }

  // Warren truss between two chords
  truss(A) {
    const { W, col, up, fo, S } = A;
    const seg = (f, h0, h1) => {
      const n = Math.max(3, Math.round(f.L / (W * 1.55))), hw = (tt) => lerp(h0, h1, tt);
      const { ctx } = this;
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n;
        const p = at(f, t0, k % 2 ? -hw(t0) : hw(t0), W), q = at(f, t1, k % 2 ? hw(t1) : -hw(t1), W);
        ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
        const v0 = at(f, t1, hw(t1), W), v1 = at(f, t1, -hw(t1), W);
        ctx.moveTo(v0.x, v0.y); ctx.lineTo(v1.x, v1.y);
      }
      this.stroke(1, rgba(col, 0.6), 0.5);
      this.ln(at(f, 0, h0, W), at(f, 1, h1, W), 1.6, col);
      this.ln(at(f, 0, -h0, W), at(f, 1, -h1, W), 1.6, col);
      for (let k = 0; k <= n; k++) { const tt = k / n; for (const s of [-1, 1]) { const p = at(f, tt, s * hw(tt), W); this.dot(p.x, p.y, 1.7, col); } }
    };
    if (up) seg(up, 1.2, 0.9);
    seg(fo, 1.0, 0.62);
    if (S.armJoint !== 'none') {
      const e = fo.a;
      this.circ(e.x, e.y, 1.3 * W); this.fillStroke('rgba(6,9,10,0.8)', col, 1.3);
      for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3; this.dot(e.x + Math.cos(a) * 0.85 * W, e.y + Math.sin(a) * 0.85 * W, 1.4, rgba(col, 0.8)); }
    }
  }

  // Branching nerve tree with action potentials running to the hand
  neural(A) {
    const { ctx, W, col, up, fo, t, arm } = A;
    const seed = (arm.side === 'L' ? 3.7 : 9.1) + (up ? 0 : 5);
    const seg = (f, sd) => {
      const wave = (tt) => Math.sin(tt * 5.2 + sd) * 0.3;
      const n = 16, pts = [];
      for (let i = 0; i <= n; i++) { const tt = i / n; pts.push(at(f, tt, wave(tt), W)); }
      smoothPath(ctx, pts); this.stroke(1.7, col);
      for (let k = 0; k < 6; k++) {
        const tt = 0.1 + k * 0.16 + (hash(sd + k * 1.3) - 0.5) * 0.05, s = hash(sd + k * 7.7) < 0.5 ? -1 : 1;
        const p0 = at(f, tt, wave(tt), W), len = (1.1 + hash(sd + k * 3.1) * 1.6) * W;
        const ang = f.ang + s * (0.7 + hash(sd + k * 5.3) * 0.5);
        const p1 = { x: p0.x + Math.cos(ang) * len, y: p0.y + Math.sin(ang) * len };
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y);
        ctx.quadraticCurveTo((p0.x + p1.x) / 2 + f.ux * len * 0.18, (p0.y + p1.y) / 2 + f.uy * len * 0.18, p1.x, p1.y);
        this.stroke(1, rgba(col, 0.7), 0.5);
        for (const q of [-1, 1]) {
          const a2 = ang + q * (0.45 + hash(sd + k + q) * 0.3), l2 = len * (0.45 + hash(sd + k * 2.1 + q) * 0.3);
          ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p1.x + Math.cos(a2) * l2, p1.y + Math.sin(a2) * l2);
          this.stroke(0.8, rgba(col, 0.45), 0);
        }
        this.dot(p0.x, p0.y, 1.8, col);
      }
    };
    if (up) seg(up, seed);
    seg(fo, seed + 2.3);
    const path = up ? [up.a, up.b, fo.b] : [fo.a, fo.b], total = (up ? up.L : 0) + fo.L;
    for (let i = 0; i < 5; i++) {
      const p = along(path, ((t * 0.00028 + i / 5) % 1) * total);
      this.dot(p.x, p.y, 6, rgba(col, 0.3)); this.dot(p.x, p.y, 2.6, '#fff');
    }
  }

  // Woven sleeve following the limb silhouette
  carbon(A) {
    const { ctx, W, col, up, fo } = A;
    const { wu, wf } = limbProfile('anatomy');
    // outline first; the opaque body then hides the inner half of every stroke
    silhouette(ctx, up, fo, W, wu, wf); this.stroke(2.6, col, 0.4);
    silhouette(ctx, up, fo, W, wu, wf); ctx.fillStyle = 'rgba(9,12,14,0.86)'; ctx.fill();
    const weave = (f, wfn) => {
      ctx.save();
      band(ctx, f, W, (t) => wfn(t) + 0.1, 6); ctx.clip();
      ctx.translate(f.a.x, f.a.y); ctx.rotate(f.ang);
      const c = Math.max(3, W * 0.42), wmax = wfn(0.5) * W + c;
      const nx = Math.ceil(f.L / c) + 1, ny = Math.ceil((2 * wmax) / c) + 1;
      for (const [parity, style] of [[1, rgba(col, 0.2)], [0, rgba(col, 0.07)]]) {
        ctx.beginPath();
        for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (((i + j) & 1) === parity) ctx.rect(i * c + 0.4, -wmax + j * c + 0.4, c - 0.8, c - 0.8);
        ctx.fillStyle = style; ctx.fill();
      }
      const g = ctx.createLinearGradient(0, -wmax, 0, wmax);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.32, 'rgba(255,255,255,0.13)'); g.addColorStop(0.52, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, -wmax, f.L, 2 * wmax);
      ctx.restore();
    };
    if (up) weave(up, wu);
    weave(fo, wf);
    for (const f of up ? [up, fo] : [fo]) {
      const wfn = f === up ? wu : wf;
      for (const s of [-1, 1]) {
        ctx.setLineDash([3, 3]);
        this.ln(at(f, 0.03, s * wfn(0) * 0.86, W), at(f, 0.97, s * wfn(1) * 0.86, W), 0.9, rgba(col, 0.55), 0);
        ctx.setLineDash(this.dash || []);
      }
    }
  }

  // Classic styles
  bone(A) {
    const { ctx, W, col, up, fo } = A;
    const base = ctx.globalAlpha;
    ctx.globalAlpha = base * 0.9;
    if (up) this.ov.taper(up.a, up.b, W * 1.4, W * 1.0, rgba(col, 0.26));
    this.ov.taper(fo.a, fo.b, W * 1.05, W * 0.75, rgba(col, 0.26));
    ctx.globalAlpha = base;
    if (up) this.ln(up.a, up.b, Math.max(2, W * 0.35), col);
    // radius + ulna twin bones in the forearm
    const nx = fo.nx * W * 0.28, ny = fo.ny * W * 0.28;
    this.ln({ x: fo.a.x + nx * 0.5, y: fo.a.y + ny * 0.5 }, { x: fo.b.x + nx, y: fo.b.y + ny }, Math.max(1.5, W * 0.2), col);
    this.ln({ x: fo.a.x - nx * 0.5, y: fo.a.y - ny * 0.5 }, { x: fo.b.x - nx, y: fo.b.y - ny }, Math.max(1.5, W * 0.2), col);
  }
  rail(A) {
    const { W, col, up, fo } = A;
    for (const f of up ? [up, fo] : [fo]) {
      const nx = f.nx * W * 0.6, ny = f.ny * W * 0.6;
      this.ln({ x: f.a.x + nx, y: f.a.y + ny }, { x: f.b.x + nx, y: f.b.y + ny }, 1.5, col);
      this.ln({ x: f.a.x - nx, y: f.a.y - ny }, { x: f.b.x - nx, y: f.b.y - ny }, 1.5, col);
    }
  }
  line(A) {
    const { W, col, up, fo } = A;
    for (const f of up ? [up, fo] : [fo]) this.ln(f.a, f.b, Math.max(1.5, W * 0.4), col);
  }
}

