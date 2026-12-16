/**
 * Remix: one right-click turns a design into a row of variations beside it
 * (hue shift, inverted theme, editorial type pairing, rounder and airier).
 * Works on a copy of the layer tree only; the original is never touched.
 * Pure functions, so they run the same in the browser, over MCP and in tests.
 */

export const REMIX_KINDS = [
  { id: 'hue', label: 'Hue shift' },
  { id: 'invert-theme', label: 'Inverted theme' },
  { id: 'editorial-type', label: 'Editorial type' },
  { id: 'soft-airy', label: 'Rounded & airy' },
  { id: 'complement', label: 'Complementary' },
  { id: 'sharp-dense', label: 'Sharp & dense' },
  { id: 'copy', label: 'AI direction' }
];

// --- colour helpers -------------------------------------------------------

function parseColor(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  let m = s.match(/^#([0-9a-f]{3,8})$/i);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return {
      r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1, format: 'hex', hasAlpha: h.length === 8
    };
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i);
  if (m) {
    const a = m[4] === undefined ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
    return { r: +m[1], g: +m[2], b: +m[3], a, format: 'rgb', hasAlpha: m[4] !== undefined };
  }
  return null;
}

function rgbToHsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}

function hslToRgb({ h, s, l }) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) { const v = Math.round(l * 255); return { r: v, g: v, b: v }; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const conv = t => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: Math.round(conv(h + 1 / 3) * 255), g: Math.round(conv(h) * 255), b: Math.round(conv(h - 1 / 3) * 255) };
}

function formatColor(rgb, a, original) {
  if (original.format === 'rgb') {
    return original.hasAlpha ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${+a.toFixed(3)})` : `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
  }
  const hex = [rgb.r, rgb.g, rgb.b].map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
  return `#${hex}${original.hasAlpha ? Math.round(a * 255).toString(16).padStart(2, '0') : ''}`;
}

/** Applies fn({h,s,l}) → {h,s,l} to a CSS colour string; returns the input unchanged if it is not a colour. */
export function mapColor(value, fn) {
  const c = parseColor(value);
  if (!c) return value;
  const out = fn(rgbToHsl(c));
  return formatColor(hslToRgb(out), c.a, c);
}

const COLOR_KEYS = new Set(['color', 'backgroundColor', 'fillColor', 'strokeColor']);

/** Rewrites every colour value inside `obj` (fills, strokes, gradient stops, shadows, text). */
function remapColorsDeep(obj, fn) {
  if (Array.isArray(obj)) { obj.forEach(v => remapColorsDeep(v, fn)); return; }
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (COLOR_KEYS.has(k) && typeof v === 'string') obj[k] = mapColor(v, fn);
    else if (v && typeof v === 'object') remapColorsDeep(v, fn);
  }
}

// --- variations -----------------------------------------------------------

const TYPE_PAIRINGS = [
  { heading: 'Georgia', body: 'Helvetica Neue' },
  { heading: 'Palatino', body: 'Inter' },
  { heading: 'Trebuchet MS', body: 'Georgia' }
];

const scaleRadius = (r, f) => (typeof r === 'number' ? Math.round(r * f) : r && typeof r === 'object'
  ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * f) : v])) : r);

function applyKind(node, kind, seed) {
  const style = node.style || {};
  const colorBits = [style, node.text].filter(Boolean);
  switch (kind) {
    case 'hue': {
      const shift = 40 + (seed % 3) * 25;
      colorBits.forEach(b => remapColorsDeep(b, c => ({ ...c, h: c.h + shift })));
      break;
    }
    case 'complement':
      colorBits.forEach(b => remapColorsDeep(b, c => ({ ...c, h: c.h + 180 })));
      break;
    case 'invert-theme':
      // Flip lightness, keep hue and saturation: dark UI becomes light and back.
      colorBits.forEach(b => remapColorsDeep(b, c => ({ ...c, l: 1 - c.l })));
      break;
    case 'editorial-type': {
      if (node.type === 'text' && node.text) {
        const pair = TYPE_PAIRINGS[seed % TYPE_PAIRINGS.length];
        const heading = Number(node.text.fontSize || 16) >= 20;
        node.text.fontFamily = heading ? pair.heading : pair.body;
        if (heading) node.text.letterSpacing = -0.5;
      }
      break;
    }
    case 'soft-airy':
    case 'sharp-dense': {
      const airy = kind === 'soft-airy';
      if (style.cornerRadius !== undefined) style.cornerRadius = airy ? scaleRadius(Math.max(4, typeof style.cornerRadius === 'number' ? style.cornerRadius : 0), 2) || 8 : 0;
      const l = node.layout;
      if (l && l.mode && l.mode !== 'none') {
        const f = airy ? 1.5 : 0.6;
        for (const k of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'gap']) {
          if (typeof l[k] === 'number') l[k] = Math.round(l[k] * f);
        }
      }
      break;
    }
    default:
      break;
  }
}

/**
 * Builds remixed copies of a root layer.
 * @param {object} page   the page holding the layer (nodes map)
 * @param {string} rootId the layer to remix
 * @param {object} opts   { kinds?: string[], gap?: number, makeId: (type) => string }
 * @returns {{ label: string, kind: string, rootId: string, nodes: object[] }[]}
 *   each variant's nodes, parents before children, root first; the root is
 *   placed to the right of the original (and of the variants before it).
 */
export function buildRemixVariants(page, rootId, opts = {}) {
  const root = page?.nodes?.[rootId];
  if (!root) return [];
  const kinds = (opts.kinds && opts.kinds.length ? opts.kinds : ['hue', 'invert-theme', 'editorial-type', 'soft-airy'])
    .filter(k => REMIX_KINDS.some(r => r.id === k));
  const gap = opts.gap ?? 80;
  const makeId = opts.makeId || (type => `${type}_${Math.random().toString(36).slice(2, 10)}`);
  const width = root.transform?.width || 0;

  return kinds.map((kind, i) => {
    const nodes = [];
    const clone = (srcId, parentId) => {
      const src = page.nodes[srcId];
      if (!src) return null;
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = makeId(src.type || 'node');
      copy.parentId = parentId;
      // A remix is a new design, not an instance or a prototype hotspot of the original.
      delete copy.mainNodeId; delete copy.componentBase;
      copy.isMainComponent = false;
      copy.interactions = [];
      copy.isFlowStart = false;
      nodes.push(copy);
      copy.childIds = (src.childIds || []).map(cid => clone(cid, copy.id)).filter(Boolean);
      applyKind(copy, kind, i);
      return copy.id;
    };
    const newRootId = clone(rootId, root.parentId || null);
    const r = nodes[0];
    r.name = `${root.name} — ${REMIX_KINDS.find(k => k.id === kind).label}`;
    r.transform.x = (root.transform?.x || 0) + (width + gap) * (i + 1);
    return { label: REMIX_KINDS.find(k => k.id === kind).label, kind, rootId: newRootId, nodes };
  });
}
