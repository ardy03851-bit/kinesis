// Colour helpers shared by the 2D overlay and the arm renderer.

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };

// Convert hsl()/rgb()/hex to hex for the rgba helper
const _c = document.createElement('canvas').getContext('2d');
const _cache = new Map();
export function toHex(col) {
  if (col[0] === '#') return col;
  let v = _cache.get(col);
  if (v) return v;
  _c.fillStyle = col; v = _c.fillStyle;
  if (v[0] !== '#') { const m = v.match(/\d+/g); v = '#' + m.slice(0, 3).map((n) => (+n).toString(16).padStart(2, '0')).join(''); }
  if (_cache.size > 2000) _cache.clear();
  _cache.set(col, v);
  return v;
}

// Linear interpolation between two hex colours, t in [0, 1]
export function mixHex(a, b, t) {
  const pa = hexToRgb(toHex(a)), pb = hexToRgb(toHex(b));
  const mix = (x, y) => Math.round(x + (y - x) * Math.min(1, Math.max(0, t)));
  return '#' + [mix(pa[0], pb[0]), mix(pa[1], pb[1]), mix(pa[2], pb[2])]
    .map((n) => n.toString(16).padStart(2, '0')).join('');
}

const DEPTH_STOPS = [[0, [90, 140, 255]], [0.35, [94, 234, 212]], [0.65, [245, 184, 75]], [1, [255, 93, 115]]];
export function depthColor(t) {
  t = Math.min(1, Math.max(0, t));
  for (let i = 1; i < DEPTH_STOPS.length; i++) {
    const [p1, c1] = DEPTH_STOPS[i]; const [p0, c0] = DEPTH_STOPS[i - 1];
    if (t <= p1) { const k = (t - p0) / (p1 - p0); return `rgb(${c0.map((c, j) => Math.round(c + (c1[j] - c) * k)).join(',')})`; }
  }
  return 'rgb(255,93,115)';
}
