/**
 * Layer filters: blur, brightness, contrast, saturation, hue, grayscale,
 * sepia and invert, stored on a layer as `style.filters`. The same CSS filter
 * string drives the canvas (ctx.filter), SVG/PNG/PDF export and code export,
 * so what you see is what ships.
 */

export const LAYER_FILTERS = [
  { key: 'blur', label: 'Blur', unit: 'px', min: 0, max: 50, step: 0.5, neutral: 0, css: v => `blur(${v}px)` },
  { key: 'brightness', label: 'Brightness', unit: '%', min: 0, max: 200, step: 1, neutral: 100, css: v => `brightness(${v}%)` },
  { key: 'contrast', label: 'Contrast', unit: '%', min: 0, max: 200, step: 1, neutral: 100, css: v => `contrast(${v}%)` },
  { key: 'saturate', label: 'Saturation', unit: '%', min: 0, max: 300, step: 1, neutral: 100, css: v => `saturate(${v}%)` },
  { key: 'hueRotate', label: 'Hue', unit: '°', min: -180, max: 180, step: 1, neutral: 0, css: v => `hue-rotate(${v}deg)` },
  { key: 'grayscale', label: 'Grayscale', unit: '%', min: 0, max: 100, step: 1, neutral: 0, css: v => `grayscale(${v}%)` },
  { key: 'sepia', label: 'Sepia', unit: '%', min: 0, max: 100, step: 1, neutral: 0, css: v => `sepia(${v}%)` },
  { key: 'invert', label: 'Invert', unit: '%', min: 0, max: 100, step: 1, neutral: 0, css: v => `invert(${v}%)` }
];

const BY_KEY = new Map(LAYER_FILTERS.map(f => [f.key, f]));

export function filterDefinition(key) {
  return BY_KEY.get(key) || null;
}

/** Clamps a value into the filter's range; returns null for an unknown filter or a non-number. */
export function clampFilterValue(key, value) {
  const def = BY_KEY.get(key);
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!def || !Number.isFinite(n)) return null;
  return Math.min(def.max, Math.max(def.min, n));
}

/** The filters on a layer that change anything, in a fixed order. */
export function activeFilters(filters) {
  if (!filters || typeof filters !== 'object') return [];
  const out = [];
  for (const def of LAYER_FILTERS) {
    const v = clampFilterValue(def.key, filters[def.key]);
    if (v !== null && v !== def.neutral) out.push({ ...def, value: v });
  }
  return out;
}

/**
 * The CSS `filter` value for a layer's filters, or '' when none apply.
 * `blurScale` converts the blur radius to device pixels for the canvas, whose
 * filter is applied after the zoom transform.
 */
export function filtersToCss(filters, blurScale = 1) {
  return activeFilters(filters)
    .map(f => f.css(f.key === 'blur' ? +(f.value * blurScale).toFixed(3) : f.value))
    .join(' ');
}

/** Whether this browser's canvas can draw filters (Chrome, Edge, Firefox, Safari 18+). */
export function canvasSupportsFilters(ctx) {
  return !!ctx && 'filter' in ctx;
}
