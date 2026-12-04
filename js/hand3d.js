// Real-time volumetric 3D hand (and forearm) rig rendered with three.js.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { HAND_BONES } from './geometry.js';

// Joint radius as fraction of palm length (wrist → middle MCP)
const JR = [0.2, 0.14, 0.12, 0.105, 0.09, 0.115, 0.1, 0.09, 0.08, 0.118, 0.102, 0.09, 0.08, 0.11, 0.096, 0.085, 0.076, 0.1, 0.086, 0.077, 0.07];
const PALM_OUTLINE = [0, 1, 2, 5, 9, 13, 17];
// finger chains (mcp, pip, dip, tip) used for the palmar/dorsal estimate
const FINGER_CHAINS = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20], [1, 2, 3, 4]];
const NAIL_TIPS = [[3, 4], [7, 8], [11, 12], [15, 16], [19, 20]];

// Procedural skin: warm tone gradient, pores and subtle mottling, plus a
// matching bump map so light catches the surface like real skin.
function skinTexture() {
  const S = 256;
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
  const base = mk(), bump = mk();
  const g = base.getContext('2d');
  const grad = g.createLinearGradient(0, 0, S, S);
  grad.addColorStop(0, '#e6b898'); grad.addColorStop(0.5, '#dba587'); grad.addColorStop(1, '#d0977a');
  g.fillStyle = grad; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 0.3 + Math.random() * 1.3;
    g.fillStyle = Math.random() < 0.5 ? 'rgba(122,72,56,0.05)' : 'rgba(255,224,204,0.05)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  // faint tonal blotches
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 8 + Math.random() * 22;
    const rg = g.createRadialGradient(x, y, 1, x, y, r);
    rg.addColorStop(0, 'rgba(150,90,70,0.05)'); rg.addColorStop(1, 'rgba(150,90,70,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  const b = bump.getContext('2d');
  b.fillStyle = '#808080'; b.fillRect(0, 0, S, S);
  for (let i = 0; i < 4200; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 0.3 + Math.random() * 1.1;
    b.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.10)';
    b.beginPath(); b.arc(x, y, r, 0, Math.PI * 2); b.fill();
  }
  return { map: new THREE.CanvasTexture(base), bump: new THREE.CanvasTexture(bump) };
}

const fresnelVS = /* glsl */`
  varying vec3 vN; varying vec3 vWorld;
  void main(){
    vN = normalize(normalMatrix * normal);
    vec4 wp = modelMatrix * vec4(position,1.0); vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const fresnelFS = /* glsl */`
  uniform vec3 uColor; uniform float uPower; uniform float uBase; uniform float uOpacity; uniform float uTime; uniform float uScan;
  varying vec3 vN; varying vec3 vWorld;
  void main(){
    float f = 1.0 - abs(dot(normalize(vN), vec3(0.0,0.0,1.0)));
    float i = uBase + pow(f, uPower);
    if (uScan > 0.0) {
      float band = smoothstep(0.0, 1.0, sin(vWorld.y * 0.35 - uTime * 4.0) * 0.5 + 0.5);
      float fine = step(0.5, fract(vWorld.y * 0.25 + uTime * 0.5));
      i *= mix(0.55, 1.25, band) * mix(0.75, 1.0, fine);
    }
    gl_FragColor = vec4(uColor * (0.6 + i), clamp(i, 0.0, 1.0) * uOpacity);
  }`;

// Procedural walnut: growth rings, grain streaks and knots rendered to canvas.
function woodTexture() {
  const S = 512;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  // warm walnut base
  const base = g.createLinearGradient(0, 0, S, S);
  base.addColorStop(0, '#7a5433'); base.addColorStop(0.5, '#6b4629'); base.addColorStop(1, '#5d3c22');
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  // growth rings — off-centre ellipses with wavering width
  const cx = S * 0.78, cy = S * 0.22;
  for (let r = 900; r > 8; r -= 9) {
    const w = 0.75 + 0.25 * Math.sin(r * 0.013);
    const l = Math.floor(96 + w * 44);
    g.strokeStyle = `rgba(${Math.floor(l * 1.05)}, ${Math.floor(l * 0.72)}, ${Math.floor(l * 0.45)}, 0.5)`;
    g.lineWidth = 2.4 + Math.sin(r * 0.07) * 1.6;
    g.beginPath();
    g.ellipse(cx, cy, r, r * 0.62, -0.6, 0, Math.PI * 2);
    g.stroke();
  }
  // fine grain streaks — long wavy lines
  for (let i = 0; i < 130; i++) {
    const x0 = Math.random() * S;
    g.strokeStyle = Math.random() < 0.5 ? 'rgba(30,18,8,0.10)' : 'rgba(190,150,105,0.07)';
    g.lineWidth = 0.5 + Math.random() * 0.9;
    g.beginPath();
    for (let y = 0; y <= S; y += 14) {
      const x = x0 + Math.sin(y * 0.018 + i * 1.7) * 7 + Math.sin(y * 0.0011 + i) * 12;
      y === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
  }
  // knots — dark radial cores with concentric stress rings
  for (const [kx, ky] of [[S * 0.22, S * 0.68], [S * 0.62, S * 0.85]]) {
    const kr = 26 + Math.random() * 14;
    const kg = g.createRadialGradient(kx, ky, 2, kx, ky, kr * 2.6);
    kg.addColorStop(0, 'rgba(28,16,7,0.85)');
    kg.addColorStop(0.35, 'rgba(48,28,13,0.45)');
    kg.addColorStop(1, 'rgba(48,28,13,0)');
    g.fillStyle = kg;
    g.beginPath(); g.arc(kx, ky, kr * 2.6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(24,14,6,0.5)'; g.lineWidth = 1.4;
    for (let r = kr * 0.4; r < kr * 1.8; r += 4.5) {
      g.beginPath(); g.ellipse(kx, ky, r, r * 0.72, 0.3, 0, Math.PI * 2); g.stroke();
    }
  }
  return c;
}

function fresnelMat(color, { power = 2.2, base = 0.1, opacity = 1, scan = 0, side = THREE.FrontSide } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) }, uPower: { value: power }, uBase: { value: base },
      uOpacity: { value: opacity }, uTime: { value: 0 }, uScan: { value: scan },
    },
    vertexShader: fresnelVS, fragmentShader: fresnelFS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side,
  });
}

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _q = new THREE.Quaternion();
// scratch vectors — every per-frame path reuses these instead of allocating
const _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3(), _v7 = new THREE.Vector3(), _v8 = new THREE.Vector3();

function placeSegment(mesh, a, b, r, rz = r) {
  _v.subVectors(b, a);
  const len = _v.length() || 0.001;
  mesh.position.copy(a).addScaledVector(_v, 0.5);
  _q.setFromUnitVectors(UP, _v.divideScalar(len));
  mesh.quaternion.copy(_q);
  mesh.scale.set(r, len, rz);
}

class Rig {
  constructor(owner) {
    this.o = owner;
    this.group = new THREE.Group();
    this.bones = []; this.joints = []; this.boneShells = []; this.jointShells = [];
    for (let i = 0; i < HAND_BONES.length; i++) {
      const m = new THREE.Mesh(owner.geo.cyl, owner.mat.body); m.frustumCulled = false; this.group.add(m); this.bones.push(m);
      const s = new THREE.Mesh(owner.geo.cyl, owner.mat.shell); s.frustumCulled = false; this.group.add(s); this.boneShells.push(s);
    }
    for (let i = 0; i < 21; i++) {
      const m = new THREE.Mesh(owner.geo.sph, owner.mat.joint); m.frustumCulled = false; this.group.add(m); this.joints.push(m);
      const s = new THREE.Mesh(owner.geo.sph, owner.mat.shell); s.frustumCulled = false; this.group.add(s); this.jointShells.push(s);
    }
    // Thick palm: front cap, back cap, sides
    const n = PALM_OUTLINE.length;
    this.palmGeo = new THREE.BufferGeometry();
    this.palmPos = new Float32Array((n * 2 + 2) * 3);
    this.palmGeo.setAttribute('position', new THREE.BufferAttribute(this.palmPos, 3));
    const idx = [];
    const cF = n * 2, cB = n * 2 + 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      idx.push(cF, i, j); idx.push(cB, n + j, n + i);
      idx.push(i, n + i, j); idx.push(j, n + i, n + j);
    }
    this.palmGeo.setIndex(idx);
    this.palm = new THREE.Mesh(this.palmGeo, owner.mat.palm); this.palm.frustumCulled = false;
    this.group.add(this.palm);
    this.pts = Array.from({ length: 21 }, () => new THREE.Vector3());
    // Fingernails (skin style)
    this.nails = [];
    for (let i = 0; i < NAIL_TIPS.length; i++) {
      const m = new THREE.Mesh(owner.geo.sph, owner.mat.nail); m.frustumCulled = false;
      this.group.add(m); this.nails.push(m);
    }
    this.dorsal = new THREE.Vector3(0, 0, 1);
    // Forearm
    this.arm = {
      upper: new THREE.Mesh(owner.geo.cyl, owner.mat.body), fore: new THREE.Mesh(owner.geo.cyl, owner.mat.body),
      elbow: new THREE.Mesh(owner.geo.sph, owner.mat.joint), shoulder: new THREE.Mesh(owner.geo.sph, owner.mat.joint),
      wristCap: new THREE.Mesh(owner.geo.sph, owner.mat.body),
    };
    Object.values(this.arm).forEach((m) => { m.frustumCulled = false; this.group.add(m); });
    // Wrist device: a band with a status light
    this.cuff = new THREE.Mesh(owner.geo.cuff, owner.mat.cuff);
    this.cuffLight = new THREE.Mesh(owner.geo.cuff, owner.mat.cuffLight);
    for (const m of [this.cuff, this.cuffLight]) { m.frustumCulled = false; m.visible = false; this.group.add(m); }
    this.group.visible = false;
  }

  applyMaterials() {
    const M = this.o.mat; const G = this.o.geo;
    const segGeo = this.o.style === 'robot' ? G.box : G.cyl;
    this.bones.forEach((m) => { m.material = M.body; m.geometry = segGeo; });
    this.joints.forEach((m) => { m.material = M.joint; m.geometry = this.o.style === 'robot' ? G.servo : G.sph; });
    this.boneShells.forEach((m) => (m.material = M.shell));
    this.jointShells.forEach((m) => (m.material = M.shell));
    this.nails.forEach((m) => (m.material = M.nail));
    this.palm.material = M.palm;
    this.cuff.material = this.o.mat.cuff; this.cuffLight.material = this.o.mat.cuffLight;
    this.applyArmMaterials();
  }

  // The arm either shares the hand's materials or uses its own style.
  applyArmMaterials() {
    const own = this.o.armMat, M = own || this.o.mat, G = this.o.geo;
    const segGeo = own ? (this.o.armBox ? G.box : G.cyl) : this.o.style === 'robot' ? G.box : G.cyl;
    this.arm.upper.material = M.body; this.arm.fore.material = M.body; this.arm.wristCap.material = M.body;
    this.arm.upper.geometry = segGeo; this.arm.fore.geometry = segGeo;
    this.arm.elbow.material = M.joint; this.arm.shoulder.material = M.joint;
  }

  update(hand, arm, S, W, H) {
    const st = this.o.style;
    const depth = S.hand3dDepth;
    const P = this.pts;
    for (let i = 0; i < 21; i++) {
      const p = hand.pts[i];
      P[i].set(p.x - W / 2, H / 2 - p.y, -hand.norm[i].z * hand.zScale * depth);
    }
    const palmLen = Math.max(8, P[0].distanceTo(P[9]));
    const girth = S.hand3dThickness * (st === 'neon' ? 0.45 : st === 'xray' ? 0.42 : st === 'wire' ? 0.9 : st === 'skin' ? 1.08 : 1);
    const jointBoost = st === 'xray' ? 1.55 : st === 'robot' ? 1.1 : st === 'skin' ? 0.92 : 1;
    const shell = S.hand3dGlow || st === 'xray' || st === 'neon';
    const shellK = st === 'xray' ? 2.35 : 1.7;

    HAND_BONES.forEach(([a, b], k) => {
      const r = palmLen * (JR[a] + JR[b]) * 0.5 * girth;
      if (st === 'robot') placeSegment(this.bones[k], P[a], P[b], r * 1.35, r * 1.1);
      else placeSegment(this.bones[k], P[a], P[b], r);
      const s = this.boneShells[k];
      s.visible = shell;
      if (shell) placeSegment(s, P[a], P[b], r * shellK);
    });
    for (let i = 0; i < 21; i++) {
      const r = palmLen * JR[i] * girth * jointBoost;
      const m = this.joints[i];
      m.position.copy(P[i]);
      if (st === 'robot') {
        // servo cylinders aligned with the bone axis feeding this joint
        const parent = i === 0 ? 9 : HAND_BONES.find(([, b]) => b === i)?.[0] ?? 0;
        _v.subVectors(P[i], P[parent]).normalize();
        m.quaternion.setFromUnitVectors(UP, _v);
        m.scale.set(r * 1.25, r * 0.9, r * 1.25);
      } else { m.quaternion.identity(); m.scale.setScalar(r); }
      const s = this.jointShells[i]; s.visible = shell;
      if (shell) { s.position.copy(P[i]); s.scale.setScalar(r * shellK * (st === 'xray' ? 1 / jointBoost : 1)); }
    }
    // Fingernails — dorsal side of each fingertip, oriented along the finger.
    // The dorsal direction comes from the finger-curl geometry (works for both
    // hands): the summed cross products of consecutive bone pairs point palmar,
    // so the nails go on the opposite side.
    const showNails = st === 'skin';
    let sx = 0, sy = 0, sz = 0;
    for (const [m, p, d, tp] of FINGER_CHAINS) {
      const a = _v.subVectors(P[p], P[m]);
      const b2 = _v2.subVectors(P[tp], P[d]);
      const c = _v3.crossVectors(a, b2);
      sx += c.x; sy += c.y; sz += c.z;
    }
    const curlMag = Math.hypot(sx, sy, sz);
    if (curlMag > palmLen * 1.5) {
      _v4.set(-sx, -sy, -sz).normalize();
      this.dorsal.lerp(_v4, 0.35).normalize();
    }
    this.nails.forEach((n) => (n.visible = showNails));
    if (showNails) {
      NAIL_TIPS.forEach(([parent, tip], i) => {
        const n = this.nails[i];
        const dir = _v5.subVectors(P[tip], P[parent]).normalize();
        const r = palmLen * JR[tip] * girth * 0.92;
        n.position.copy(P[tip]).addScaledVector(dir, r * 0.55).addScaledVector(this.dorsal, r * 0.62);
        _q.setFromUnitVectors(UP, dir);
        n.quaternion.copy(_q);
        n.scale.set(r * 0.78, r * 1.5, r * 0.3);
      });
    }

    // Palm slab
    this.palm.visible = st !== 'xray' && st !== 'neon';
    if (this.palm.visible) {
      const a = _v.subVectors(P[5], P[0]);
      const b = _v2.subVectors(P[17], P[0]);
      const nrm = _v3.crossVectors(a, b).normalize();
      const th = palmLen * 0.11 * girth;
      const n = PALM_OUTLINE.length;
      const c = _v4.set(0, 0, 0);
      PALM_OUTLINE.forEach((id) => c.add(P[id])); c.divideScalar(n);
      const pos = this.palmPos;
      PALM_OUTLINE.forEach((id, i) => {
        // pull outline slightly toward centre so slab sits inside the bone tubes
        const q = _v5.copy(P[id]).lerp(c, 0.12);
        pos[i * 3] = q.x + nrm.x * th; pos[i * 3 + 1] = q.y + nrm.y * th; pos[i * 3 + 2] = q.z + nrm.z * th;
        pos[(n + i) * 3] = q.x - nrm.x * th; pos[(n + i) * 3 + 1] = q.y - nrm.y * th; pos[(n + i) * 3 + 2] = q.z - nrm.z * th;
      });
      const cf = n * 2;
      pos[cf * 3] = c.x + nrm.x * th * 1.25; pos[cf * 3 + 1] = c.y + nrm.y * th * 1.25; pos[cf * 3 + 2] = c.z + nrm.z * th * 1.25;
      pos[(cf + 1) * 3] = c.x - nrm.x * th * 1.25; pos[(cf + 1) * 3 + 1] = c.y - nrm.y * th * 1.25; pos[(cf + 1) * 3 + 2] = c.z - nrm.z * th * 1.25;
      this.palmGeo.attributes.position.needsUpdate = true;
      this.palmGeo.computeVertexNormals();
      this.palmGeo.computeBoundingSphere();
    }
    // Forearm
    const A = this.arm;
    const showArm = !!(arm && S.arm3d);
    Object.values(A).forEach((m) => (m.visible = showArm));
    if (showArm) {
      const el = _v6.set(arm.elbow.x - W / 2, H / 2 - arm.elbow.y, arm.ez * depth);
      const wr = _v7.copy(P[0]);
      const sh = arm.shoulder ? _v8.set(arm.shoulder.x - W / 2, H / 2 - arm.shoulder.y, arm.sz * depth) : null;
      const own = this.o.armMat;
      const girth = (+S.arm3dGirth || 1) * (own ? this.o.armK : 1);
      const rf = palmLen * 0.21 * S.hand3dThickness * girth, ru = palmLen * 0.27 * S.hand3dThickness * girth;
      const st2 = own ? 1 : st === 'neon' || st === 'xray' ? 0.45 : 1;
      const box = own ? this.o.armBox : st === 'robot';
      A.upper.visible = A.shoulder.visible = !!sh;
      if (sh) placeSegment(A.upper, sh, el, ru * st2 * (box ? 1.2 : 1), ru * st2);
      placeSegment(A.fore, el, wr, rf * st2 * (box ? 1.2 : 1), rf * st2);
      // bones read better with pronounced joints
      const jk = own && this.o.armStyle === 'anatomy' ? 1.5 : 1;
      A.elbow.position.copy(el); A.elbow.scale.setScalar(rf * 1.12 * st2 * jk); A.elbow.quaternion.identity();
      if (sh) A.shoulder.position.copy(sh);
      A.shoulder.scale.setScalar(ru * 1.15 * st2 * jk); A.shoulder.quaternion.identity();
      A.wristCap.position.copy(wr); A.wristCap.scale.setScalar(rf * st2); A.wristCap.quaternion.identity();
      const cuff = !!S.arm3dCuff;
      this.cuff.visible = this.cuffLight.visible = cuff;
      if (cuff) {
        const rc = palmLen * 0.21 * S.hand3dThickness * (+S.arm3dGirth || 1) * (st2 === 1 ? 1 : st2);
        placeSegment(this.cuff, _v2.copy(el).lerp(wr, 0.865), _v3.copy(el).lerp(wr, 0.955), rc * 1.24, rc * 1.24);
        placeSegment(this.cuffLight, _v2.copy(el).lerp(wr, 0.9), _v3.copy(el).lerp(wr, 0.92), rc * 1.27, rc * 1.27);
      }
    } else { this.cuff.visible = this.cuffLight.visible = false; }
    this.group.visible = true;
  }
}

export class Hand3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance', premultipliedAlpha: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 6000);
    this.camera.position.set(0, 0, 3000);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.env;

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x223040, 0.7);
    this.key = new THREE.DirectionalLight(0xffffff, 2.2);
    this.rim = new THREE.DirectionalLight(0x9fd8ff, 1.2);
    this.rim.position.set(-400, 200, -600);
    this.scene.add(this.hemi, this.key, this.rim);

    this.geo = {
      cyl: new THREE.CylinderGeometry(1, 1, 1, 20, 1, true),
      sph: new THREE.SphereGeometry(1, 24, 16),
      box: new THREE.BoxGeometry(1.4, 0.84, 1.1),
      servo: new THREE.CylinderGeometry(1, 1, 1.2, 18, 1),
      cuff: new THREE.CylinderGeometry(1, 1, 1, 28, 1, false),
    };
    this.mat = {};
    this.style = null; this.tint = null;
    this.armMat = null; this.armStyle = 'match'; this.armK = 1; this.armBox = false;
    this.rigs = [];
    this.w = 1; this.h = 1;
    this.setStyle('mannequin', '#9fc9a6');

    // orbit view — drag to rotate, wheel/pinch to zoom (see #gl.orbit CSS)
    this.orbit = { on: false, yaw: 0, pitch: 0.18, zoom: 1, drag: null, pinch: null };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.orbit.on) return;
      this.orbit.drag = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.orbit.on || !this.orbit.drag) return;
      this.orbit.yaw -= (e.clientX - this.orbit.drag.x) * 0.005;
      this.orbit.pitch = Math.max(-1.45, Math.min(1.45, this.orbit.pitch + (e.clientY - this.orbit.drag.y) * 0.005));
      this.orbit.drag = { x: e.clientX, y: e.clientY };
    });
    const endDrag = () => (this.orbit.drag = null);
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener('wheel', (e) => {
      if (!this.orbit.on) return;
      e.preventDefault();
      this.orbit.zoom = Math.max(0.35, Math.min(4, this.orbit.zoom * Math.exp(-e.deltaY * 0.0012)));
    }, { passive: false });
    this.canvas.addEventListener('touchstart', (e) => {
      if (!this.orbit.on || e.touches.length !== 2) return;
      const [a, b] = e.touches;
      this.orbit.pinch = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    }, { passive: true });
    this.canvas.addEventListener('touchmove', (e) => {
      if (!this.orbit.on || e.touches.length !== 2 || !this.orbit.pinch) return;
      e.preventDefault();
      const [a, b] = e.touches;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      this.orbit.zoom = Math.max(0.35, Math.min(4, this.orbit.zoom * (d / this.orbit.pinch)));
      this.orbit.pinch = d;
    }, { passive: false });
    this.canvas.addEventListener('touchend', () => (this.orbit.pinch = null), { passive: true });
  }

  setOrbit(on) {
    if (this.orbit.on === !!on) return;
    this.orbit.on = !!on;
    if (!on) { this.orbit.yaw = 0; this.orbit.pitch = 0.18; this.orbit.zoom = 1; }
    this.applyCam();
  }

  applyCam() {
    const o = this.orbit;
    if (!o.on) {
      this.camera.position.set(0, 0, 3000);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(0, 0, 0);
      this.camera.zoom = 1;
    } else {
      const d = 3000, cp = Math.cos(o.pitch);
      this.camera.position.set(d * cp * Math.sin(o.yaw), d * Math.sin(o.pitch), d * cp * Math.cos(o.yaw));
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(0, 0, 0);
      this.camera.zoom = o.zoom;
    }
    this.camera.updateProjectionMatrix();
  }

  resize(w, h, dpr) {
    this.w = w; this.h = h;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    Object.assign(this.camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 });
    this.camera.updateProjectionMatrix();
  }

  setStyle(style, tint) {
    if (style === this.style && tint === this.tint) return;
    this.style = style; this.tint = tint;
    Object.values(this.mat).forEach((m) => m.dispose?.());
    const T = new THREE.Color(tint);
    const std = (o) => new THREE.MeshStandardMaterial(o);
    let body, joint, palm, nail, shell;
    switch (style) {
      case 'chrome':
        body = std({ color: 0xffffff, metalness: 1, roughness: 0.06, envMapIntensity: 1.4 });
        joint = body; palm = body; break;
      case 'gold':
        body = std({ color: 0xf0bd62, metalness: 1, roughness: 0.2, envMapIntensity: 1.3 });
        joint = body; palm = body; break;
      case 'hologram':
        body = fresnelMat(T, { power: 1.6, base: 0.12, scan: 1 });
        joint = fresnelMat(T, { power: 1.2, base: 0.3, scan: 1 });
        palm = fresnelMat(T, { power: 1.4, base: 0.05, scan: 1, side: THREE.DoubleSide }); break;
      case 'robot':
        body = std({ color: 0x2b3036, metalness: 0.75, roughness: 0.32, envMapIntensity: 0.9 });
        joint = std({ color: T, emissive: T, emissiveIntensity: 0.9, metalness: 0.3, roughness: 0.4 });
        palm = std({ color: 0x1f2328, metalness: 0.8, roughness: 0.38, flatShading: true }); break;
      case 'xray':
        body = fresnelMat(0xeef4ff, { power: 1.1, base: 0.35 });
        joint = fresnelMat(0xeef4ff, { power: 1.0, base: 0.45 });
        palm = fresnelMat(T, { power: 2, base: 0.02, side: THREE.DoubleSide }); break;
      case 'glass':
        body = new THREE.MeshPhysicalMaterial({ color: T.clone().lerp(new THREE.Color(0xffffff), 0.6), metalness: 0, roughness: 0.12, transparent: true, opacity: 0.38, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.6, depthWrite: false });
        joint = body; palm = body; break;
      case 'wire':
        body = new THREE.MeshBasicMaterial({ color: T, wireframe: true, transparent: true, opacity: 0.85 });
        joint = body; palm = body; break;
      case 'neon':
        body = new THREE.MeshBasicMaterial({ color: T.clone().lerp(new THREE.Color(0xffffff), 0.35) });
        joint = new THREE.MeshBasicMaterial({ color: 0xffffff });
        palm = body; break;
      case 'ghost':
        body = std({ color: 0xf2f5f7, emissive: T, emissiveIntensity: 0.18, roughness: 0.6, transparent: true, opacity: 0.42, depthWrite: false });
        joint = body; palm = body; break;
      case 'carbon':
        body = std({ color: 0x191c1f, metalness: 0.5, roughness: 0.4, envMapIntensity: 0.75 });
        joint = std({ color: 0x2b3036, metalness: 0.62, roughness: 0.3, envMapIntensity: 0.8 });
        palm = body; break;
      case 'obsidian':
        body = new THREE.MeshPhysicalMaterial({ color: 0x0b0d10, metalness: 0.1, roughness: 0.07, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.6 });
        joint = body; palm = body; break;
      case 'titanium':
        body = std({ color: 0x929aa2, metalness: 0.94, roughness: 0.3, envMapIntensity: 1.15 });
        joint = body; palm = body; break;
      case 'graphite':
        body = std({ color: 0x3c4147, metalness: 0.18, roughness: 0.7, flatShading: true, envMapIntensity: 0.55 });
        joint = body; palm = body; break;
      case 'aerogel':
        body = new THREE.MeshPhysicalMaterial({ color: T.clone().lerp(new THREE.Color(0xffffff), 0.65), roughness: 0.22, metalness: 0, transparent: true, opacity: 0.3, transmission: 0.55, thickness: 1.6, envMapIntensity: 1.4, depthWrite: false });
        joint = body; palm = body; break;
      case 'jade':
        body = new THREE.MeshPhysicalMaterial({ color: T.clone().lerp(new THREE.Color(0x1d6b4f), 0.45), roughness: 0.28, metalness: 0.05, transmission: 0.35, thickness: 2.2, ior: 1.5, clearcoat: 0.8, clearcoatRoughness: 0.25, envMapIntensity: 1.1 });
        joint = body; palm = body; break;
      case 'plasma':
        body = new THREE.MeshPhysicalMaterial({ color: T.clone().lerp(new THREE.Color(0x3a1f66), 0.4), emissive: T.clone().multiplyScalar(0.55), emissiveIntensity: 1.6, roughness: 0.35, metalness: 0.2, transparent: true, opacity: 0.88, envMapIntensity: 1.6 });
        joint = body; palm = body; break;
      case 'void':
        body = new THREE.MeshStandardMaterial({ color: 0x07080a, roughness: 0.42, metalness: 0.85, envMapIntensity: 1.2 });
        joint = new THREE.MeshStandardMaterial({ color: 0x07080a, roughness: 0.28, metalness: 0.95, emissive: T.clone().multiplyScalar(0.12), envMapIntensity: 1.6 });
        palm = body; break;
      case 'wood': {
        // Carved walnut: procedural growth rings, grain and knots with a lacquered coat.
        const canvas = woodTexture();
        const map = new THREE.CanvasTexture(canvas);
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        const bump = new THREE.CanvasTexture(canvas);
        bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
        body = new THREE.MeshPhysicalMaterial({
          color: T.clone().lerp(new THREE.Color(0xffffff), 0.72),
          map, bumpMap: bump, bumpScale: 1.4,
          roughness: 0.62, metalness: 0,
          clearcoat: 0.5, clearcoatRoughness: 0.38,
          envMapIntensity: 0.85,
        });
        joint = body; palm = body; break;
      }
      case 'skin': {
        // Casual realism: procedural skin tone with pores, a sheen term for the
        // soft back-scatter of light through skin, and translucent nails.
        const { map, bump } = skinTexture();
        body = new THREE.MeshPhysicalMaterial({
          color: 0xffffff, map, bumpMap: bump, bumpScale: 0.5,
          roughness: 0.55, metalness: 0,
          sheen: 0.4, sheenColor: new THREE.Color(0xffd9c4), sheenRoughness: 0.55,
          clearcoat: 0.08, clearcoatRoughness: 0.6,
          envMapIntensity: 0.55,
        });
        joint = body; palm = body;
        nail = new THREE.MeshPhysicalMaterial({
          color: 0xe9d2c8, roughness: 0.28, metalness: 0,
          transmission: 0.25, thickness: 0.4, ior: 1.4,
          clearcoat: 1, clearcoatRoughness: 0.12,
          envMapIntensity: 0.8,
        });
        break;
      }
      default: // mannequin
        body = std({ color: 0xd8d2c8, roughness: 0.58, metalness: 0.0, envMapIntensity: 0.6 });
        joint = body;
        palm = std({ color: 0xd2ccc2, roughness: 0.62, metalness: 0.0, envMapIntensity: 0.6 });
    }
    if (!nail) nail = std({ color: 0xe8cfc4, roughness: 0.35, metalness: 0.0, envMapIntensity: 0.7, clearcoat: 0.6, clearcoatRoughness: 0.25 });
    shell = fresnelMat(style === 'xray' ? 0x6fa8ff : T, { power: style === 'xray' ? 2.6 : 3.2, base: 0.0, opacity: style === 'xray' ? 0.55 : 0.8, side: THREE.BackSide });
    const cuff = std({ color: 0x14171a, metalness: 0.72, roughness: 0.34, envMapIntensity: 0.9 });
    const cuffLight = new THREE.MeshBasicMaterial({ color: T });
    this.mat = { body, joint, palm, nail, shell, cuff, cuffLight };
    this.baseOpacity = new Map([[body, body.opacity ?? 1], [joint, joint.opacity ?? 1], [palm, palm.opacity ?? 1], [nail, nail.opacity ?? 1], [shell, 1], [cuff, 1], [cuffLight, 1]]);
    this.armTint = null; // forces the arm materials to be rebuilt for the new tint
    this.rigs.forEach((r) => r.applyMaterials());
  }

  // Arm model: 'match' shares the hand's materials, the others get their own.
  setArmStyle(style, tint) {
    if (style === this.armStyle && tint === this.armTint) return;
    this.armStyle = style; this.armTint = tint;
    for (const m of Object.values(this.armMat || {})) { m.dispose(); this.baseOpacity.delete(m); }
    const T = new THREE.Color(tint);
    const std = (o) => new THREE.MeshStandardMaterial(o);
    let body, joint;
    this.armK = 1; this.armBox = false;
    switch (style) {
      case 'sleeve':
        body = std({ color: 0x1b1f23, roughness: 0.82, metalness: 0.0, envMapIntensity: 0.5 });
        joint = body; this.armK = 1.3; break;
      case 'anatomy':
        body = std({ color: 0xe6dfcd, roughness: 0.5, metalness: 0.0, envMapIntensity: 0.6 });
        joint = std({ color: 0xcfc6b2, roughness: 0.55, metalness: 0.0, envMapIntensity: 0.6 }); this.armK = 0.62; break;
      case 'exo':
        body = std({ color: 0x2b3036, metalness: 0.8, roughness: 0.3, envMapIntensity: 0.9 });
        joint = std({ color: T, emissive: T, emissiveIntensity: 0.9, metalness: 0.3, roughness: 0.4 }); this.armBox = true; break;
      case 'conduit':
        body = new THREE.MeshBasicMaterial({ color: T.clone().lerp(new THREE.Color(0xffffff), 0.3) });
        joint = new THREE.MeshBasicMaterial({ color: 0xffffff }); this.armK = 0.42; break;
      default:
        this.armMat = null; this.rigs.forEach((r) => r.applyArmMaterials()); return;
    }
    this.armMat = { body, joint };
    for (const m of [body, joint]) this.baseOpacity.set(m, 1);
    this.rigs.forEach((r) => r.applyArmMaterials());
  }

  setOpacity(o) {
    for (const [m, base] of this.baseOpacity) {
      if (m.uniforms?.uOpacity) { m.uniforms.uOpacity.value = (m === this.mat.shell ? (this.style === 'xray' ? 0.55 : 0.8) : 1) * o; continue; }
      m.opacity = base * o;
      m.transparent = m.opacity < 0.999 || m.transparent;
    }
  }

  render(S, scene) {
    if (!S.hand3d) { if (this.visible) { this.renderer.clear(); this.visible = false; } return; }
    this.visible = true;
    this.setStyle(S.hand3dStyle, S.hand3dTint);
    this.setArmStyle(S.arm3dStyle || 'match', S.hand3dTint);
    this.setOpacity(S.hand3dOpacity);
    if (this.orbit.on) this.applyCam();
    const t = scene.t * 0.001;
    for (const m of Object.values(this.mat)) if (m.uniforms?.uTime) m.uniforms.uTime.value = t;
    const k = S.lightIntensity;
    const a = S.lightOrbit ? t * 0.7 : 0.7;
    this.key.position.set(Math.cos(a) * 900, 600 + Math.sin(a * 0.7) * 200, 700 + Math.sin(a) * 500);
    this.key.intensity = 2.2 * k; this.rim.intensity = 1.2 * k; this.hemi.intensity = 0.7 * k;
    this.renderer.toneMappingExposure = 0.9 + 0.2 * k;

    while (this.rigs.length < scene.hands.length) {
      const r = new Rig(this); r.applyMaterials(); this.scene.add(r.group); this.rigs.push(r);
    }
    this.rigs.forEach((r, i) => {
      const h = scene.hands[i];
      if (!h) { r.group.visible = false; return; }
      const arm = scene.arms.find((a2) => a2.handId === h.id);
      r.update(h, arm, S, this.w, this.h);
    });
    this.renderer.render(this.scene, this.camera);
  }
}
