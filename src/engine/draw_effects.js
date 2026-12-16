/**
 * DesignForge Draw: geometry for illustration tools and procedural effects.
 *
 *   paths        flatten bezier segments, measure arc length, sample points + angles
 *   strokes      variable width (width profiles), scatter and stretch brushes
 *   text         text on a path (start offset, alignment, side)
 *   fills        pattern tiles (dots / grid / lines / checker / hex, or another layer)
 *                and noise (mono / duo / multi colour grain, seeded)
 *   effects      noise and texture grain, progressive blur (layer or background)
 *
 * Everything here is pure (points in, points out) except `drawPatternTile`, which
 * draws into a tile context it is given. The canvas renderer, SVG export and the
 * code compiler share these, so the canvas and the exported code agree.
 */
import { nodePathSegments } from './vector_path.js';

const clamp01 = v => Math.max(0, Math.min(1, Number(v) || 0));
const lerp = (a, b, t) => a + (b - a) * t;

/** Deterministic pseudo-random numbers (mulberry32), so grain and scatter are stable across renders. */
export function seededRandom(seed = 1) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- paths

/** Bezier segments → polylines (one per subpath). `step` is the max chord length in px. */
export function flattenSegments(segments, step = 4) {
  const lines = [];
  let cur = null; let start = null; let last = null;
  for (const s of segments || []) {
    if (s.cmd === 'M') { if (cur?.length > 1) lines.push(cur); cur = [{ x: s.x, y: s.y }]; start = last = { x: s.x, y: s.y }; }
    else if (s.cmd === 'L') { cur = cur || [last || { x: 0, y: 0 }]; cur.push({ x: s.x, y: s.y }); last = { x: s.x, y: s.y }; }
    else if (s.cmd === 'C') {
      cur = cur || [last || { x: 0, y: 0 }];
      const p0 = last || cur[cur.length - 1];
      const approx = Math.hypot(s.x1 - p0.x, s.y1 - p0.y) + Math.hypot(s.x2 - s.x1, s.y2 - s.y1) + Math.hypot(s.x - s.x2, s.y - s.y2);
      const n = Math.max(2, Math.min(200, Math.ceil(approx / step)));
      for (let i = 1; i <= n; i++) {
        const t = i / n; const u = 1 - t;
        cur.push({
          x: u * u * u * p0.x + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t * t * t * s.x,
          y: u * u * u * p0.y + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t * t * t * s.y
        });
      }
      last = { x: s.x, y: s.y };
    } else if (s.cmd === 'Z') {
      if (cur && start) { cur.push({ ...start }); cur.closed = true; lines.push(cur); }
      cur = null; last = start;
    }
  }
  if (cur?.length > 1) lines.push(cur);
  return lines;
}

/** Cumulative lengths of a polyline. */
export function polylineLengths(points) {
  const acc = [0];
  for (let i = 1; i < points.length; i++) acc.push(acc[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  return acc;
}

/** Point and tangent angle at distance `d` along a polyline (clamped to its ends). */
export function pointAtLength(points, d, lengths = polylineLengths(points)) {
  const total = lengths[lengths.length - 1] || 0;
  if (points.length < 2 || total === 0) return { x: points[0]?.x ?? 0, y: points[0]?.y ?? 0, angle: 0 };
  const dist = Math.max(0, Math.min(total, d));
  let i = 1;
  while (i < lengths.length - 1 && lengths[i] < dist) i++;
  const seg = lengths[i] - lengths[i - 1] || 1;
  const t = (dist - lengths[i - 1]) / seg;
  const a = points[i - 1]; const b = points[i];
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), angle: Math.atan2(b.y - a.y, b.x - a.x) };
}

/**
 * The line a layer is drawn along, in canvas coordinates: vector paths, lines and
 * arrows, ellipses (clockwise from 9 o'clock, like Figma's text on a circle) and boxes.
 */
export function shapeSpine(node, box, step = 4) {
  if (!node || !box) return [];
  if (node.vectorPaths || node.vectorData) return flattenSegments(nodePathSegments(node, box), step);
  if (node.type === 'line' || node.type === 'arrow') return [[{ x: box.x, y: box.y + box.height / 2 }, { x: box.x + box.width, y: box.y + box.height / 2 }]];
  if (node.type === 'ellipse') {
    const n = Math.max(24, Math.ceil((Math.PI * (box.width + box.height)) / 2 / step));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = Math.PI + (i / n) * Math.PI * 2;
      pts.push({ x: box.x + box.width / 2 + Math.cos(a) * box.width / 2, y: box.y + box.height / 2 + Math.sin(a) * box.height / 2 });
    }
    pts.closed = true;
    return [pts];
  }
  const r = [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y }, { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }, { x: box.x, y: box.y }];
  r.closed = true;
  return [r];
}

// ---------------------------------------------------------------- variable width strokes

/** Named width profiles (t along the stroke, w as a multiple of the stroke weight). */
export const WIDTH_PROFILES = Object.freeze({
  uniform: [{ t: 0, w: 1 }, { t: 1, w: 1 }],
  'taper-end': [{ t: 0, w: 1 }, { t: 0.6, w: 1 }, { t: 1, w: 0 }],
  'taper-start': [{ t: 0, w: 0 }, { t: 0.4, w: 1 }, { t: 1, w: 1 }],
  'taper-both': [{ t: 0, w: 0 }, { t: 0.5, w: 1 }, { t: 1, w: 0 }],
  bulge: [{ t: 0, w: 0.4 }, { t: 0.5, w: 1.6 }, { t: 1, w: 0.4 }],
  ink: [{ t: 0, w: 0.2 }, { t: 0.15, w: 1.2 }, { t: 0.7, w: 0.9 }, { t: 1, w: 0.1 }]
});

/** A profile from a name or a list of { t, w }, sorted and clamped. */
export function normalizeWidthProfile(profile) {
  const list = typeof profile === 'string' ? WIDTH_PROFILES[profile] : profile;
  if (!Array.isArray(list) || !list.length) return WIDTH_PROFILES.uniform.map(p => ({ ...p }));
  return list.map(p => ({ t: clamp01(p.t ?? p.s), w: Math.max(0, Number(p.w) || 0) })).sort((a, b) => a.t - b.t);
}

export function widthAt(profile, t) {
  const p = normalizeWidthProfile(profile);
  if (t <= p[0].t) return p[0].w;
  for (let i = 1; i < p.length; i++) {
    if (t <= p[i].t) return lerp(p[i - 1].w, p[i].w, (t - p[i - 1].t) / ((p[i].t - p[i - 1].t) || 1));
  }
  return p[p.length - 1].w;
}

/**
 * Closed outline of a variable-width stroke along a polyline: the left edge forward and
 * the right edge back. Widths are `weight × profile(t)`, with optional wiggle (seeded).
 */
export function variableWidthOutline(points, weight, profile, { wiggle = 0, frequency = 0, seed = 7 } = {}) {
  if (!points || points.length < 2) return [];
  const lengths = polylineLengths(points);
  const total = lengths[lengths.length - 1] || 1;
  const rand = seededRandom(seed);
  const phase = rand() * Math.PI * 2;
  const left = []; const right = [];
  for (let i = 0; i < points.length; i++) {
    const t = lengths[i] / total;
    const wob = wiggle ? 1 + wiggle * Math.sin(phase + t * Math.PI * 2 * Math.max(1, frequency || 3)) : 1;
    const half = (weight * widthAt(profile, t) * wob) / 2;
    const a = points[Math.max(0, i - 1)]; const b = points[Math.min(points.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len; const ny = (b.x - a.x) / len;
    left.push({ x: points[i].x + nx * half, y: points[i].y + ny * half });
    right.push({ x: points[i].x - nx * half, y: points[i].y - ny * half });
  }
  return [...left, ...right.reverse()];
}

/** SVG path data for a closed polygon. */
export const polygonToPathData = pts => (pts.length ? `M${pts.map(p => `${round(p.x)} ${round(p.y)}`).join(' L')} Z` : '');
const round = v => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- brushes

/**
 * Scatter brush: copies of the brush artwork repeated along the path.
 * Returns stamps { x, y, angle, scale }; spacing is in px (or a multiple of the art size via `gap`).
 */
export function scatterStamps(points, { spacing = 16, scale = 1, scaleJitter = 0, rotate = true, rotationJitter = 0, offsetJitter = 0, seed = 3 } = {}) {
  const lengths = polylineLengths(points);
  const total = lengths[lengths.length - 1] || 0;
  const step = Math.max(1, Number(spacing) || 16);
  const rand = seededRandom(seed);
  const out = [];
  for (let d = 0; d <= total + 0.01; d += step) {
    const p = pointAtLength(points, d, lengths);
    const jitterAngle = (rand() - 0.5) * 2 * (rotationJitter * Math.PI / 180);
    const off = (rand() - 0.5) * 2 * offsetJitter;
    out.push({
      x: p.x - Math.sin(p.angle) * off,
      y: p.y + Math.cos(p.angle) * off,
      angle: (rotate ? p.angle : 0) + jitterAngle,
      scale: Math.max(0.05, scale * (1 + (rand() - 0.5) * 2 * scaleJitter))
    });
    if (out.length > 4000) break;
  }
  return out;
}

/**
 * Stretch brush: the artwork is cut into `slices` columns and each column is laid on the
 * matching stretch of the path. Returns { sx, sw, x, y, angle, length } per slice, where
 * sx/sw are fractions of the artwork width.
 */
export function stretchSlices(points, slices = 24) {
  const lengths = polylineLengths(points);
  const total = lengths[lengths.length - 1] || 0;
  if (!total) return [];
  const n = Math.max(1, Math.min(400, Math.round(slices)));
  const out = [];
  for (let i = 0; i < n; i++) {
    const d0 = (i / n) * total; const d1 = ((i + 1) / n) * total;
    const a = pointAtLength(points, d0, lengths); const b = pointAtLength(points, d1, lengths);
    out.push({ sx: i / n, sw: 1 / n, x: a.x, y: a.y, angle: Math.atan2(b.y - a.y, b.x - a.x), length: Math.hypot(b.x - a.x, b.y - a.y) });
  }
  return out;
}

// ---------------------------------------------------------------- text on a path

/**
 * Places characters along a path. `measure(ch)` gives an advance width.
 * Options: startOffset (0..1 of the path), align ('start' | 'center' | 'end'),
 * side ('above' | 'below': below flips the text to read along the far side),
 * baselineShift (px from the path), letterSpacing (px).
 * Returns { glyphs: [{ ch, x, y, angle }], overflow } (overflow = characters past the end).
 */
export function layoutTextOnPath(text, points, measure, { startOffset = 0, align = 'start', side = 'above', baselineShift = 0, letterSpacing = 0 } = {}) {
  const chars = [...String(text ?? '')];
  let pts = points;
  if (side === 'below') pts = [...points].reverse();
  const lengths = polylineLengths(pts);
  const total = lengths[lengths.length - 1] || 0;
  const advances = chars.map(ch => measure(ch) + letterSpacing);
  const width = advances.reduce((s, w) => s + w, 0) - (chars.length ? letterSpacing : 0);
  let at = clamp01(startOffset) * total;
  if (align === 'center') at += (total - at - width) / 2;
  else if (align === 'end') at = total - width;
  const glyphs = [];
  let overflow = 0;
  chars.forEach((ch, i) => {
    const mid = at + advances[i] / 2 - letterSpacing / 2;
    if (mid < 0 || mid > total) { overflow++; at += advances[i]; return; }
    const p = pointAtLength(pts, mid, lengths);
    // Shift off the path along the normal (outwards = up for text reading left-to-right).
    const nx = Math.sin(p.angle); const ny = -Math.cos(p.angle);
    glyphs.push({ ch, x: p.x + nx * baselineShift, y: p.y + ny * baselineShift, angle: p.angle, advance: advances[i] });
    at += advances[i];
  });
  return { glyphs, overflow, length: total };
}

// ---------------------------------------------------------------- fills

export const PATTERN_SHAPES = Object.freeze(['dots', 'grid', 'lines', 'checker', 'hex', 'layer']);

export function normalizePattern(pattern = {}) {
  return {
    shape: PATTERN_SHAPES.includes(pattern.shape) ? pattern.shape : 'dots',
    size: Math.max(1, Number(pattern.size) || 12),
    spacing: Math.max(0, Number(pattern.spacing ?? 4)),
    rotation: Number(pattern.rotation) || 0,
    color: pattern.color || '#94a3b8',
    background: pattern.background || null,
    sourceNodeId: pattern.sourceNodeId || null,
    scale: Math.max(0.05, Number(pattern.scale) || 1),
    tile: pattern.tile === 'hexagonal' || pattern.tile === 'brick' ? pattern.tile : 'grid'
  };
}

/** Tile size for a pattern (one repeat). */
export function patternTileSize(pattern, sourceBox = null) {
  const p = normalizePattern(pattern);
  if (p.shape === 'layer' && sourceBox) return { width: sourceBox.width * p.scale + p.spacing, height: sourceBox.height * p.scale + p.spacing };
  const s = p.size + p.spacing;
  return p.shape === 'hex' ? { width: s * 2, height: Math.round(s * Math.sqrt(3)) } : { width: s, height: s };
}

/** Draws one tile of a built-in pattern into `tctx` (an offscreen 2D context). */
export function drawPatternTile(tctx, pattern) {
  const p = normalizePattern(pattern);
  const { width, height } = patternTileSize(p);
  if (p.background) { tctx.fillStyle = p.background; tctx.fillRect(0, 0, width, height); }
  tctx.fillStyle = p.color; tctx.strokeStyle = p.color;
  const r = p.size / 2;
  if (p.shape === 'dots') { tctx.beginPath(); tctx.arc(width / 2, height / 2, r / 2, 0, Math.PI * 2); tctx.fill(); }
  else if (p.shape === 'grid') { tctx.lineWidth = Math.max(1, p.size / 12); tctx.strokeRect(0.5, 0.5, width, height); }
  else if (p.shape === 'lines') { tctx.lineWidth = Math.max(1, p.size / 6); tctx.beginPath(); tctx.moveTo(0, height); tctx.lineTo(width, 0); tctx.stroke(); }
  else if (p.shape === 'checker') { tctx.fillRect(0, 0, width / 2, height / 2); tctx.fillRect(width / 2, height / 2, width / 2, height / 2); }
  else if (p.shape === 'hex') {
    for (const [cx, cy] of [[width / 4, height / 4], [width * 3 / 4, height * 3 / 4]]) {
      tctx.beginPath();
      for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i + Math.PI / 6; tctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
      tctx.closePath(); tctx.fill();
    }
  }
  return { width, height };
}

/** CSS background for a pattern fill (code export). */
export function patternFillCss(pattern) {
  const p = normalizePattern(pattern);
  const { width, height } = patternTileSize(p);
  const c = p.color;
  const bg = p.background ? `, ${p.background}` : '';
  if (p.shape === 'dots') return `radial-gradient(circle, ${c} ${p.size / 4}px, transparent ${p.size / 4 + 0.5}px) 0 0 / ${width}px ${height}px${bg}`;
  if (p.shape === 'grid') return `linear-gradient(${c} 1px, transparent 1px) 0 0 / ${width}px ${height}px, linear-gradient(90deg, ${c} 1px, transparent 1px) 0 0 / ${width}px ${height}px${bg}`;
  if (p.shape === 'lines') return `repeating-linear-gradient(${45 + p.rotation}deg, ${c} 0 ${Math.max(1, p.size / 6)}px, transparent 0 ${width / Math.SQRT2}px)${bg}`;
  if (p.shape === 'checker') return `repeating-conic-gradient(${c} 0 25%, transparent 0 50%) 0 0 / ${width}px ${height}px${bg}`;
  return `radial-gradient(${c} ${p.size / 3}px, transparent ${p.size / 3 + 0.5}px) 0 0 / ${width / 2}px ${height / 2}px${bg}`;
}

export function normalizeNoise(noise = {}) {
  return {
    kind: ['mono', 'duo', 'multi'].includes(noise.kind) ? noise.kind : 'mono',
    size: Math.max(1, Math.min(16, Math.round(Number(noise.size) || 1))),
    density: clamp01(noise.density ?? 0.5),
    opacity: clamp01(noise.opacity ?? 0.35),
    color: noise.color || '#000000',
    color2: noise.color2 || '#ffffff',
    seed: Number(noise.seed) || 1
  };
}

const hexRgb = hex => {
  const m = String(hex).replace("#", "").match(/^([0-9a-f]{6}|[0-9a-f]{3})/i);
  if (!m) return [0, 0, 0];
  const s = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
  return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16));
};

/**
 * RGBA pixels for a noise tile. Grain cells are `size` px; `density` is the share of
 * cells that get a grain. Mono uses one colour, duo two, multi random hues.
 */
export function noisePixels(width, height, noise) {
  const n = normalizeNoise(noise);
  const data = new Uint8ClampedArray(width * height * 4);
  const rand = seededRandom(n.seed);
  const a = hexRgb(n.color); const b = hexRgb(n.color2);
  const alpha = Math.round(n.opacity * 255);
  for (let cy = 0; cy < height; cy += n.size) {
    for (let cx = 0; cx < width; cx += n.size) {
      if (rand() > n.density) continue;
      const pick = rand();
      const rgb = n.kind === 'mono' ? a : n.kind === 'duo' ? (pick < 0.5 ? a : b) : [rand() * 255, rand() * 255, rand() * 255];
      for (let y = cy; y < Math.min(height, cy + n.size); y++) {
        for (let x = cx; x < Math.min(width, cx + n.size); x++) {
          const i = (y * width + x) * 4;
          data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = alpha;
        }
      }
    }
  }
  return data;
}

/** CSS for noise (an inline SVG turbulence, the usual web grain technique). */
export function noiseCss(noise) {
  const n = normalizeNoise(noise);
  const freq = Math.max(0.05, Math.min(2, 0.9 / n.size));
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${freq.toFixed(2)}' numOctaves='2' seed='${n.seed}' stitchTiles='stitch'/><feColorMatrix type='saturate' values='${n.kind === 'multi' ? 1 : 0}'/><feComponentTransfer><feFuncA type='linear' slope='${(n.density * 2).toFixed(2)}'/></feComponentTransfer></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='${n.opacity}'/></svg>`;
  return `url("data:image/svg+xml,${svg.replace(/"/g, "'").replace(/</g, '%3C').replace(/>/g, '%3E')}")`;
}

// ---------------------------------------------------------------- effects

export const EFFECT_TYPES = Object.freeze(['noise', 'texture', 'progressive-blur']);

export function normalizeProgressiveBlur(effect = {}) {
  return {
    type: 'progressive-blur',
    mode: effect.mode === 'background' ? 'background' : 'layer',
    start: { x: clamp01(effect.start?.x ?? 0.5), y: clamp01(effect.start?.y ?? 0) },
    end: { x: clamp01(effect.end?.x ?? 0.5), y: clamp01(effect.end?.y ?? 1) },
    startRadius: Math.max(0, Number(effect.startRadius ?? 0)),
    endRadius: Math.max(0, Number(effect.endRadius ?? 16)),
    visible: effect.visible !== false
  };
}

/**
 * Bands for a progressive blur across a box: each band is a quadrilateral (canvas
 * coordinates) perpendicular to the start→end direction, with its blur radius.
 */
export function progressiveBlurBands(box, effect, steps = 10) {
  const e = normalizeProgressiveBlur(effect);
  const sx = box.x + e.start.x * box.width; const sy = box.y + e.start.y * box.height;
  const ex = box.x + e.end.x * box.width; const ey = box.y + e.end.y * box.height;
  const len = Math.hypot(ex - sx, ey - sy) || 1;
  const ux = (ex - sx) / len; const uy = (ey - sy) / len;
  const px = -uy; const py = ux;
  const reach = Math.hypot(box.width, box.height); // long enough to cover the box sideways
  const bands = [];
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps; const t1 = (i + 1) / steps;
    const a = { x: sx + ux * len * t0, y: sy + uy * len * t0 }; const b = { x: sx + ux * len * t1, y: sy + uy * len * t1 };
    // The first and last bands extend past the start/end so the whole box is covered.
    const ext0 = i === 0 ? reach : 0; const ext1 = i === steps - 1 ? reach : 0;
    const a2 = { x: a.x - ux * ext0, y: a.y - uy * ext0 }; const b2 = { x: b.x + ux * ext1, y: b.y + uy * ext1 };
    bands.push({
      radius: lerp(e.startRadius, e.endRadius, (t0 + t1) / 2),
      polygon: [
        { x: a2.x + px * reach, y: a2.y + py * reach }, { x: b2.x + px * reach, y: b2.y + py * reach },
        { x: b2.x - px * reach, y: b2.y - py * reach }, { x: a2.x - px * reach, y: a2.y - py * reach }
      ]
    });
  }
  return bands;
}

/** CSS for a progressive blur: stacked backdrop/filter layers masked by gradient bands. */
export function progressiveBlurCss(effect, steps = 4) {
  const e = normalizeProgressiveBlur(effect);
  const angle = Math.round((Math.atan2(e.end.y - e.start.y, e.end.x - e.start.x) * 180) / Math.PI + 90);
  const prop = e.mode === 'background' ? 'backdrop-filter' : 'filter';
  return Array.from({ length: steps }, (_, i) => {
    const t0 = (i / steps) * 100; const t1 = ((i + 1) / steps) * 100;
    return {
      [prop]: `blur(${Math.round(lerp(e.startRadius, e.endRadius, (i + 0.5) / steps) * 10) / 10}px)`,
      'mask-image': `linear-gradient(${angle}deg, transparent ${Math.max(0, t0 - 12.5)}%, #000 ${t0}%, #000 ${t1}%, transparent ${Math.min(100, t1 + 12.5)}%)`
    };
  });
}
