/**
 * W3C Design Tokens Community Group (DTCG) 2025.10 interoperability.
 *
 * Reads and writes the stable 2025.10 format, including the cases that do not
 * fit a simple "name → primitive value" variable model:
 *
 *   - aliases            "{spacing.base}"             (resolved, cycle-safe)
 *   - math expressions   "{spacing.base} * 2"         (evaluated, no eval())
 *   - percentages        letterSpacing "-2%"          (kept as dimension %)
 *   - composite types    typography, shadow (incl. arrays), gradient, border,
 *                        transition, strokeStyle, cubicBezier
 *   - AUTO line height   lineHeight "auto" / "AUTO"
 *   - group $type        inherited by child tokens
 *   - modes              $extensions["com.designforge"].modes = { light: …, dark: … }
 *
 * Pure module: no DOM, usable by the browser, the MCP server and Node tests.
 */

export const DTCG_VERSION = '2025.10';

export const DTCG_TYPES = Object.freeze([
  'color', 'dimension', 'fontFamily', 'fontWeight', 'duration', 'cubicBezier', 'number',
  'strokeStyle', 'border', 'transition', 'shadow', 'gradient', 'typography'
]);

export const COMPOSITE_TYPES = Object.freeze(['typography', 'shadow', 'gradient', 'border', 'transition', 'strokeStyle']);

const EXT = 'com.designforge';
const ALIAS_ONLY = /^\{([^{}]+)\}$/;
const ALIAS_ANY = /\{([^{}]+)\}/g;

/** Is `node` a token (has $value) rather than a group? */
export function isTokenNode(node) {
  return !!node && typeof node === 'object' && Object.prototype.hasOwnProperty.call(node, '$value');
}

/** DesignForge category → DTCG $type. */
export function categoryToDtcgType(category, value) {
  const c = String(category || '').toLowerCase();
  if (c === 'color' || c === 'colors') return 'color';
  if (['spacing', 'radius', 'size', 'sizing', 'dimension', 'border-width', 'borderwidth', 'breakpoint'].includes(c)) return 'dimension';
  if (c === 'fontfamily' || c === 'font-family') return 'fontFamily';
  if (c === 'fontweight' || c === 'font-weight') return 'fontWeight';
  if (c === 'typography' || c === 'type' || c === 'text') return typeof value === 'object' ? 'typography' : 'dimension';
  if (c === 'shadow' || c === 'shadows' || c === 'elevation' || c === 'effect') return 'shadow';
  if (c === 'gradient') return 'gradient';
  if (c === 'duration' || c === 'motion' || c === 'timing') return 'duration';
  if (c === 'easing' || c === 'cubicbezier') return 'cubicBezier';
  if (c === 'border') return 'border';
  if (c === 'transition') return 'transition';
  if (c === 'opacity' || c === 'number' || c === 'zindex' || c === 'z-index') return 'number';
  if (DTCG_TYPES.includes(category)) return category;
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string' && /^#|^rgb|^hsl|^oklch/i.test(value)) return 'color';
  if (typeof value === 'string' && /^-?\d*\.?\d+(px|rem|em|%)$/.test(value)) return 'dimension';
  return 'string';
}

/** DTCG $type → DesignForge category. */
export function dtcgTypeToCategory(type) {
  return ({
    color: 'color', dimension: 'spacing', fontFamily: 'typography', fontWeight: 'typography',
    duration: 'motion', cubicBezier: 'motion', number: 'number', strokeStyle: 'border',
    border: 'border', transition: 'motion', shadow: 'shadow', gradient: 'gradient', typography: 'typography'
  })[type] || 'other';
}

// ---------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------

/** "16px" | 16 | { value: 16, unit: 'px' } → { value, unit } (2025.10 object form). */
export function parseDimension(raw) {
  if (raw && typeof raw === 'object' && 'value' in raw) return { value: Number(raw.value), unit: raw.unit || 'px' };
  if (typeof raw === 'number') return { value: raw, unit: 'px' };
  const m = String(raw ?? '').trim().match(/^(-?\d*\.?\d+)\s*(px|rem|em|%|ms|s)?$/i);
  if (!m) return null;
  return { value: Number(m[1]), unit: (m[2] || 'px').toLowerCase() };
}

export function formatDimension(dim) {
  if (!dim) return '';
  const v = Math.round(dim.value * 10000) / 10000;
  return `${v}${dim.unit}`;
}

// ---------------------------------------------------------------------------
// Flatten / resolve
// ---------------------------------------------------------------------------

/**
 * Walks a DTCG tree into a flat map path → { path, type, value, description, extensions }.
 * Group-level $type is inherited.
 */
export function flattenDtcg(tree) {
  const out = new Map();
  const walk = (node, path, inheritedType) => {
    if (!node || typeof node !== 'object') return;
    const type = node.$type || inheritedType;
    if (isTokenNode(node)) {
      out.set(path.join('.'), {
        path: path.join('.'),
        type: type || inferType(node.$value),
        value: node.$value,
        description: node.$description || '',
        deprecated: node.$deprecated || false,
        extensions: node.$extensions || {}
      });
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key.startsWith('$')) continue;
      walk(child, [...path, key], type);
    }
  };
  walk(tree, [], undefined);
  return out;
}

function inferType(value) {
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') {
    if (/^#|^rgb|^hsl|^oklch/i.test(value)) return 'color';
    if (parseDimension(value)) return 'dimension';
  }
  if (Array.isArray(value) && value.every(v => v && typeof v === 'object' && 'offsetX' in v)) return 'shadow';
  if (value && typeof value === 'object' && 'fontFamily' in value) return 'typography';
  return 'string';
}

/**
 * Evaluates arithmetic over dimensions/numbers: "{a} * 2", "(16px + 4px) / 2".
 * Supports + - * / and parentheses; units must agree (unitless scalars allowed).
 * A tiny recursive-descent parser — never eval().
 */
export function evaluateMath(expression) {
  const src = String(expression);
  let i = 0;
  const ws = () => { while (/\s/.test(src[i] || '')) i++; };
  const num = () => {
    ws();
    if (src[i] === '(') { i++; const v = expr(); ws(); if (src[i++] !== ')') throw new Error('Expected )'); return v; }
    if (src[i] === '-') { i++; const v = num(); return { value: -v.value, unit: v.unit }; }
    const m = src.slice(i).match(/^(\d*\.?\d+)\s*(px|rem|em|%|ms|s)?/i);
    if (!m) throw new Error(`Unexpected "${src.slice(i, i + 8)}" in expression`);
    i += m[0].length;
    return { value: Number(m[1]), unit: m[2] ? m[2].toLowerCase() : null };
  };
  const combine = (a, b, op) => {
    const unit = a.unit && b.unit && a.unit !== b.unit
      ? (() => { throw new Error(`Cannot combine ${a.unit} and ${b.unit}`); })()
      : (a.unit || b.unit);
    if ((op === '+' || op === '-') && a.unit && b.unit === null && b.value !== 0) {
      // "16px + 4" — treat bare number as same unit (Tokens Studio behaviour).
    }
    const value = op === '+' ? a.value + b.value : op === '-' ? a.value - b.value : op === '*' ? a.value * b.value : a.value / b.value;
    if (op === '/' && b.value === 0) throw new Error('Division by zero');
    return { value, unit };
  };
  const term = () => {
    let v = num();
    for (;;) { ws(); const op = src[i]; if (op !== '*' && op !== '/') return v; i++; v = combine(v, num(), op); }
  };
  const expr = () => {
    let v = term();
    for (;;) { ws(); const op = src[i]; if (op !== '+' && op !== '-') return v; i++; v = combine(v, term(), op); }
  };
  const result = expr();
  ws();
  if (i < src.length) throw new Error(`Unexpected "${src.slice(i)}" in expression`);
  return result;
}

const isMath = (s) => typeof s === 'string' && /[*/+]|\s-\s/.test(s.replace(ALIAS_ANY, '0'));

/**
 * Resolves aliases (and math) for every token in a flat map.
 * @returns {Map<string, { …entry, resolved, aliasOf: string|null, error?: string }>}
 */
export function resolveDtcg(flat) {
  const resolved = new Map();
  const resolving = new Set();

  const resolveValue = (value, type, trail) => {
    if (typeof value === 'string') {
      const only = value.trim().match(ALIAS_ONLY);
      if (only) return resolvePath(only[1], trail);
      if (value.includes('{') || isMath(value)) {
        const substituted = value.replace(ALIAS_ANY, (_, p) => {
          const v = resolvePath(p, trail);
          if (typeof v === 'number') return String(v);
          const dim = parseDimension(v);
          if (!dim) throw new Error(`Alias {${p}} is not numeric`);
          return formatDimension(dim);
        });
        if (isMath(substituted)) {
          const r = evaluateMath(substituted);
          return r.unit ? formatDimension(r) : r.value;
        }
        return substituted;
      }
      return value;
    }
    if (Array.isArray(value)) return value.map(v => resolveValue(v, type, trail));
    if (value && typeof value === 'object') {
      const o = {};
      for (const [k, v] of Object.entries(value)) o[k] = resolveValue(v, type, trail);
      return o;
    }
    return value;
  };

  const resolvePath = (path, trail) => {
    if (resolved.has(path)) {
      const r = resolved.get(path);
      if (r.error) throw new Error(r.error);
      return r.resolved;
    }
    const entry = flat.get(path);
    if (!entry) throw new Error(`Unknown alias {${path}}`);
    if (resolving.has(path)) throw new Error(`Circular alias: ${[...trail, path].join(' → ')}`);
    resolving.add(path);
    try {
      const value = resolveValue(entry.value, entry.type, [...trail, path]);
      const only = typeof entry.value === 'string' ? entry.value.trim().match(ALIAS_ONLY) : null;
      resolved.set(path, { ...entry, resolved: value, aliasOf: only ? only[1] : null });
      return value;
    } finally {
      resolving.delete(path);
    }
  };

  for (const path of flat.keys()) {
    try { resolvePath(path, []); } catch (err) {
      if (!resolved.has(path)) resolved.set(path, { ...flat.get(path), resolved: null, aliasOf: null, error: err.message });
    }
  }
  return resolved;
}

// ---------------------------------------------------------------------------
// Validation (the Supernova 11-token fixture cases)
// ---------------------------------------------------------------------------

/**
 * Checks a DTCG document. Returns { valid, tokens, errors, warnings } where
 * every token says whether it can live as a native variable or needs a style.
 */
export function validateDtcg(tree) {
  const errors = [];
  const warnings = [];
  if (!tree || typeof tree !== 'object') return { valid: false, tokens: [], errors: ['Not a JSON object'], warnings };
  const flat = flattenDtcg(tree);
  const resolved = resolveDtcg(flat);
  const tokens = [];
  for (const [path, t] of resolved) {
    if (t.error) errors.push(`${path}: ${t.error}`);
    if (t.type && !DTCG_TYPES.includes(t.type) && t.type !== 'string') warnings.push(`${path}: unknown $type "${t.type}"`);
    const storage = storageFor(t);
    tokens.push({ path, type: t.type, value: t.value, resolved: t.resolved, aliasOf: t.aliasOf, storage, error: t.error || null });
  }
  return { valid: errors.length === 0, tokens, errors, warnings };
}

/**
 * Where a token lives in DesignForge:
 *   'variable' — a plain value (color, number, dimension, string, boolean)
 *   'style'    — composite (typography, shadow, gradient, border, transition)
 * Unlike Figma Variables, DesignForge stores both, so nothing is lost.
 */
export function storageFor(token) {
  if (COMPOSITE_TYPES.includes(token.type)) return 'style';
  if (token.type === 'cubicBezier') return 'variable';
  return 'variable';
}

// ---------------------------------------------------------------------------
// Registry bridge
// ---------------------------------------------------------------------------

const toPath = (name) => String(name || '').split(/\s*[/.]\s*/).map(s => s.trim()).filter(Boolean);

function setPath(root, parts, leaf) {
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== 'object' || isTokenNode(cur[p])) cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = leaf;
}

/** Converts a DesignForge token value to its DTCG $value. */
export function toDtcgValue(type, value) {
  if (type === 'dimension') {
    const d = parseDimension(value);
    return d ? { value: d.value, unit: d.unit } : value;
  }
  if (type === 'duration') {
    const d = parseDimension(value);
    return d ? { value: d.value, unit: d.unit === 's' ? 's' : 'ms' } : value;
  }
  if (type === 'number' && typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value);
  if (type === 'fontWeight' && /^\d+$/.test(String(value))) return Number(value);
  return value;
}

/** Converts a DTCG resolved value to the DesignForge stored value. */
export function fromDtcgValue(type, value) {
  if ((type === 'dimension' || type === 'duration') && value && typeof value === 'object' && 'value' in value) return formatDimension(value);
  return value;
}

/**
 * Exports a registry (or token list) as a DTCG 2025.10 tree. Aliases are kept
 * as "{path}" references; modes go to $extensions.
 */
export function exportRegistryToDtcg(registry, { includeStyles = true } = {}) {
  const tokens = Array.isArray(registry) ? registry
    : typeof registry?.getAllTokens === 'function' ? registry.getAllTokens()
      : Object.values(registry?.tokens || {});
  const byId = new Map(tokens.map(t => [t.id, t]));
  const root = {
    $schema: 'https://www.designtokens.org/schemas/2025.10/format.json',
    $description: registry?.system?.description || registry?.description || 'DesignForge token export',
    $extensions: { [EXT]: { dtcgVersion: DTCG_VERSION, exportedAt: new Date().toISOString() } }
  };
  for (const t of tokens) {
    const parts = toPath(t.name || t.id);
    if (!parts.length) continue;
    const type = categoryToDtcgType(t.type || t.category, t.value);
    let $value;
    if (t.isSemantic && t.refId) {
      const target = byId.get(t.refId);
      $value = `{${toPath(target ? target.name : t.refId).join('.')}}`;
    } else {
      $value = toDtcgValue(type, t.value);
    }
    const ext = { id: t.id, name: t.name, tier: t.tier || 'primitive' };
    if (t.valuesByMode && Object.keys(t.valuesByMode).length) ext.modes = t.valuesByMode;
    if (t.codeSyntax && Object.keys(t.codeSyntax).length) ext.codeSyntax = t.codeSyntax;
    if (t.scopes?.length) ext.scopes = t.scopes;
    const leaf = { $type: type, $value };
    if (t.description) leaf.$description = t.description;
    if (t.deprecated) leaf.$deprecated = true;
    leaf.$extensions = { [EXT]: ext };
    setPath(root, parts, leaf);
  }
  if (includeStyles) {
    const styles = typeof registry?.getAllStyles === 'function' ? registry.getAllStyles() : [];
    for (const s of styles) {
      const composite = styleToComposite(s);
      if (!composite) continue;
      setPath(root, ['styles', ...toPath(s.name)], {
        $type: composite.type,
        $value: composite.value,
        ...(s.description ? { $description: s.description } : {}),
        $extensions: { [EXT]: { id: s.id, category: s.category, properties: s.properties } }
      });
    }
  }
  return root;
}

/** A DesignForge style → { type, value } DTCG composite, when it maps to one. */
export function styleToComposite(style) {
  const p = style?.properties || {};
  const cat = String(style?.category || '').toLowerCase();
  if (cat === 'text' || cat === 'typography' || p.fontFamily || p.fontSize) {
    return {
      type: 'typography',
      value: {
        fontFamily: p.fontFamily || 'Inter',
        fontSize: toDtcgValue('dimension', p.fontSize ?? 16),
        fontWeight: Number(p.fontWeight) || 400,
        letterSpacing: toDtcgValue('dimension', p.letterSpacing ?? 0),
        lineHeight: p.lineHeight === 'auto' || p.lineHeight === 'AUTO' || p.lineHeight == null ? 'auto' : (typeof p.lineHeight === 'number' ? p.lineHeight : p.lineHeight)
      }
    };
  }
  if (cat === 'effect' || cat === 'shadow' || Array.isArray(p.effects) || p.shadow) {
    const list = (Array.isArray(p.effects) ? p.effects : [p.shadow || p]).filter(e => e && (e.type ? /shadow/i.test(e.type) : true));
    if (!list.length) return null;
    const value = list.map(e => ({
      color: e.color || '#00000040',
      offsetX: toDtcgValue('dimension', e.offsetX ?? e.x ?? 0),
      offsetY: toDtcgValue('dimension', e.offsetY ?? e.y ?? 4),
      blur: toDtcgValue('dimension', e.blur ?? e.radius ?? 8),
      spread: toDtcgValue('dimension', e.spread ?? 0),
      ...(e.inset || e.type === 'inner-shadow' ? { inset: true } : {})
    }));
    return { type: 'shadow', value: value.length === 1 ? value[0] : value };
  }
  if (cat === 'gradient' || Array.isArray(p.stops) || p.gradient) {
    const stops = p.stops || p.gradient?.stops || [];
    return { type: 'gradient', value: stops.map(s => ({ color: s.color, position: Number(s.position ?? s.offset ?? 0) })) };
  }
  if (cat === 'color' && (p.value || p.color)) return { type: 'color', value: p.value || p.color };
  // Grid, animation and other styles: kept whole so a round trip loses nothing.
  return { type: cat || 'string', value: p.value ?? p };
}

/**
 * Converts a DTCG tree into DesignForge token and style records ready for the
 * registry. Never throws on bad tokens: they are reported in `errors`.
 * @returns {{ tokens: Object[], styles: Object[], errors: string[], warnings: string[], report: Object }}
 */
export function importDtcgTree(tree) {
  const check = validateDtcg(tree);
  const flat = flattenDtcg(tree);
  const resolved = resolveDtcg(flat);
  const tokens = [];
  const styles = [];
  let passedAsVariable = 0;
  for (const [path, t] of resolved) {
    if (t.error) continue;
    const ext = t.extensions?.[EXT] || {};
    const name = ext.name || path;
    // Styles exported by DesignForge (under "styles.", with their category) stay styles.
    if (storageFor(t) === 'style' || path.startsWith('styles.') || ext.category) {
      styles.push({ name, type: t.type, value: t.resolved, description: t.description, path, extensions: ext });
      continue;
    }
    passedAsVariable++;
    tokens.push({
      name,
      path,
      type: t.type,
      category: dtcgTypeToCategory(t.type),
      value: fromDtcgValue(t.type, t.resolved),
      rawValue: t.value,
      aliasOf: t.aliasOf,
      description: t.description,
      deprecated: !!t.deprecated,
      valuesByMode: ext.modes || null,
      codeSyntax: ext.codeSyntax || null,
      scopes: ext.scopes || null,
      tier: ext.tier || (t.aliasOf ? 'semantic' : 'primitive')
    });
  }
  return {
    tokens,
    styles,
    errors: check.errors,
    warnings: check.warnings,
    report: { total: resolved.size, variables: passedAsVariable, styles: styles.length, failed: check.errors.length }
  };
}

/** Composite DTCG style → DesignForge style properties. */
export function compositeToStyleProperties(type, value) {
  if (type === 'typography') {
    const v = value || {};
    const size = parseDimension(v.fontSize);
    const ls = parseDimension(v.letterSpacing);
    return {
      fontFamily: Array.isArray(v.fontFamily) ? v.fontFamily[0] : v.fontFamily,
      fontSize: size ? size.value : 16,
      fontWeight: Number(v.fontWeight) || 400,
      letterSpacing: ls ? (ls.unit === '%' ? `${ls.value}%` : ls.value) : 0,
      lineHeight: v.lineHeight === 'auto' || v.lineHeight === 'AUTO' ? 'auto' : v.lineHeight
    };
  }
  if (type === 'shadow') {
    const list = Array.isArray(value) ? value : [value];
    return {
      effects: list.map(s => ({
        type: s.inset ? 'inner-shadow' : 'drop-shadow',
        color: s.color,
        offsetX: parseDimension(s.offsetX)?.value ?? 0,
        offsetY: parseDimension(s.offsetY)?.value ?? 0,
        blur: parseDimension(s.blur)?.value ?? 0,
        spread: parseDimension(s.spread)?.value ?? 0,
        visible: true
      }))
    };
  }
  if (type === 'gradient') return { gradient: { type: 'linear', angle: 90, stops: (value || []).map(s => ({ color: s.color, position: Number(s.position) })) } };
  if (type === 'border') return { stroke: { color: value?.color, width: parseDimension(value?.width)?.value ?? 1, style: value?.style || 'solid' } };
  if (type === 'transition') return { transition: { duration: parseDimension(value?.duration)?.value ?? 200, delay: parseDimension(value?.delay)?.value ?? 0, easing: value?.timingFunction || [0.4, 0, 0.2, 1] } };
  return { value };
}
