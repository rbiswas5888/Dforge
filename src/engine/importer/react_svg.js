/**
 * React ⇄ SVG vector bridge.
 *
 * Pathway 1 of the React-to-design workflow: a pure React vector component
 * (icon, logo, badge, illustration) is serialized to clean SVG XML and then
 * parsed into native editable vector layers.
 *
 * `serializeReactSvg` is a static equivalent of
 * `ReactDOMServer.renderToStaticMarkup(<Icon {...props} />)` for SVG
 * components: it never executes uploaded code. It understands
 *   - function components and arrow components returning <svg>…</svg>
 *   - destructured props with defaults: ({ size = 24, primaryColor = "#3B82F6" })
 *   - module-level `const NAME = literal`
 *   - JSX attributes as strings, numbers, {identifier}, {literal}, {a ?? b}
 *   - camelCase → kebab-case SVG attributes (strokeWidth → stroke-width)
 *   - {...props} spreads (ignored) and JSX comments
 * and it applies the import rules: explicit viewBox, numeric width/height,
 * `currentColor` resolved to an explicit colour, no React-only attributes.
 *
 * `svgToJsx` / `svgToReactComponent` go the other way, applying the SVG →
 * JSX attribute table (class → className, stroke-width → strokeWidth,
 * style="…" → style={{ … }}).
 */

import { SvgImportAdapter } from './svg_adapter.js';

/** JSX attribute → SVG attribute, for names that are not a simple kebab-case. */
const JSX_TO_SVG_SPECIAL = {
  className: 'class',
  htmlFor: 'for',
  xlinkHref: 'xlink:href',
  xmlnsXlink: 'xmlns:xlink',
  xmlSpace: 'xml:space'
};

/** SVG attributes that stay camelCase in both worlds. */
const CAMEL_SVG_ATTRS = new Set([
  'viewBox', 'preserveAspectRatio', 'gradientUnits', 'gradientTransform', 'patternUnits',
  'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits',
  'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'pathLength', 'spreadMethod',
  'stdDeviation', 'textLength', 'lengthAdjust', 'startOffset', 'baseFrequency', 'numOctaves',
  'filterUnits', 'primitiveUnits', 'kernelMatrix', 'tableValues', 'href'
]);

/** Attributes React accepts but that mean nothing in a static SVG. */
const REACT_ONLY = new Set(['key', 'ref', 'children', 'dangerouslySetInnerHTML', 'suppressHydrationWarning']);

export function jsxAttrToSvg(name) {
  if (JSX_TO_SVG_SPECIAL[name]) return JSX_TO_SVG_SPECIAL[name];
  if (CAMEL_SVG_ATTRS.has(name) || name.startsWith('data-') || name.startsWith('aria-')) return name;
  if (/^on[A-Z]/.test(name)) return null; // event handlers are dropped
  return name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);
}

export function svgAttrToJsx(name) {
  for (const [jsx, svg] of Object.entries(JSX_TO_SVG_SPECIAL)) if (svg === name) return jsx;
  if (CAMEL_SVG_ATTRS.has(name) || name.startsWith('data-') || name.startsWith('aria-')) return name;
  return name.replace(/[:-]([a-z])/g, (_, c) => c.toUpperCase());
}

// ---------------------------------------------------------------------------
// Static scope: literals the component can read
// ---------------------------------------------------------------------------

function parseLiteral(text) {
  const t = String(text ?? '').trim();
  if (/^(['"`])([\s\S]*)\1$/.test(t)) return t.slice(1, -1);
  if (/^-?\d*\.?\d+$/.test(t)) return Number(t);
  if (t === 'true' || t === 'false') return t === 'true';
  if (t === 'null' || t === 'undefined') return null;
  return undefined;
}

/** Splits "a = 1, b = 'x', ...rest" at top-level commas. */
function splitTopLevel(text, sep = ',') {
  const parts = [];
  let depth = 0; let quote = null; let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { cur += ch; if (ch === quote && text[i - 1] !== '\\') quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; cur += ch; continue; }
    if ('({['.includes(ch)) depth++;
    if (')}]'.includes(ch)) depth--;
    if (ch === sep && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map(p => p.trim()).filter(Boolean);
}

/** Module constants and destructured prop defaults. */
export function collectStaticScope(source) {
  const scope = {};
  const constRe = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*('[^'\n]*'|"[^"\n]*"|-?\d*\.?\d+|true|false)\s*;?/g;
  let m;
  while ((m = constRe.exec(source))) scope[m[1]] = parseLiteral(m[2]);
  // ({ size = 24, primaryColor = "#3B82F6", ...props }) — first destructuring found
  const destructRe = /\(\s*\{([^{}]*)\}\s*(?::\s*[\w<>[\],\s|]+)?\)\s*(?:=>|\{|:)/g;
  while ((m = destructRe.exec(source))) {
    for (const part of splitTopLevel(m[1])) {
      const d = part.match(/^([A-Za-z_$][\w$]*)\s*(?::\s*([A-Za-z_$][\w$]*))?\s*=\s*([\s\S]+)$/);
      if (d) {
        const v = parseLiteral(d[3]);
        if (v !== undefined) scope[d[2] || d[1]] = v;
      }
    }
  }
  // Component.defaultProps = { size: 24 }
  const defaultsRe = /\.defaultProps\s*=\s*\{([^{}]*)\}/g;
  while ((m = defaultsRe.exec(source))) {
    for (const part of splitTopLevel(m[1])) {
      const d = part.match(/^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]+)$/);
      if (d && parseLiteral(d[2]) !== undefined) scope[d[1]] = parseLiteral(d[2]);
    }
  }
  return scope;
}

/** Evaluates the small expression subset allowed in JSX attribute braces. */
function evalExpression(expr, scope) {
  const e = expr.trim();
  const lit = parseLiteral(e);
  if (lit !== undefined) return lit;
  if (/^[A-Za-z_$][\w$]*$/.test(e)) return scope[e];
  const member = e.match(/^props\.([A-Za-z_$][\w$]*)$/);
  if (member) return scope[member[1]];
  const nullish = e.split(/\?\?|\|\|/);
  if (nullish.length > 1) {
    for (const p of nullish) { const v = evalExpression(p, scope); if (v !== undefined && v !== null && v !== '') return v; }
    return undefined;
  }
  const tpl = e.match(/^`([^`]*)`$/);
  if (tpl) return tpl[1].replace(/\$\{([^}]+)\}/g, (_, x) => { const v = evalExpression(x, scope); return v ?? ''; });
  const arith = e.match(/^([\w$.]+)\s*([*/+-])\s*([\w$.]+)$/);
  if (arith) {
    const a = Number(evalExpression(arith[1], scope)); const b = Number(evalExpression(arith[3], scope));
    if (Number.isFinite(a) && Number.isFinite(b)) return arith[2] === '*' ? a * b : arith[2] === '/' ? a / b : arith[2] === '+' ? a + b : a - b;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// JSX → SVG serializer
// ---------------------------------------------------------------------------

function escapeAttr(v) {
  return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** Finds the outermost <svg …>…</svg> JSX block. */
export function extractSvgJsx(source) {
  const start = source.search(/<svg[\s>]/);
  if (start < 0) return null;
  let depth = 0;
  const tagRe = /<(\/?)svg\b[^>]*?(\/?)>/g;
  tagRe.lastIndex = start;
  let m;
  while ((m = tagRe.exec(source))) {
    if (m[1]) depth--; else if (!m[2]) depth++;
    if (depth === 0) return source.slice(start, m.index + m[0].length);
  }
  return null;
}

/** Reads JSX attributes from a tag body, evaluating braces against `scope`. */
function readJsxAttributes(body, scope, warnings) {
  const attrs = [];
  let i = 0;
  while (i < body.length) {
    while (/\s/.test(body[i] || '')) i++;
    if (i >= body.length) break;
    if (body[i] === '{') { // {...props} spread or comment
      let depth = 0; const s = i;
      for (; i < body.length; i++) { if (body[i] === '{') depth++; if (body[i] === '}' && --depth === 0) { i++; break; } }
      const inner = body.slice(s + 1, i - 1).trim();
      if (!inner.startsWith('...') && !inner.startsWith('/*')) warnings.push(`Ignored expression {${inner.slice(0, 30)}}`);
      continue;
    }
    const nm = body.slice(i).match(/^([A-Za-z_:][\w:.-]*)/);
    if (!nm) { i++; continue; }
    const name = nm[1]; i += name.length;
    while (/\s/.test(body[i] || '')) i++;
    if (body[i] !== '=') { attrs.push([name, true]); continue; }
    i++;
    while (/\s/.test(body[i] || '')) i++;
    const q = body[i];
    if (q === '"' || q === "'") {
      const end = body.indexOf(q, i + 1);
      attrs.push([name, body.slice(i + 1, end)]); i = end + 1;
    } else if (q === '{') {
      let depth = 0; const s = i;
      for (; i < body.length; i++) { if (body[i] === '{') depth++; if (body[i] === '}' && --depth === 0) { i++; break; } }
      const expr = body.slice(s + 1, i - 1);
      if (name === 'style') { attrs.push([name, styleObjectToCss(expr, scope)]); continue; }
      const v = evalExpression(expr, scope);
      if (v === undefined) warnings.push(`Could not resolve ${name}={${expr.trim()}}; attribute dropped.`);
      else if (v !== null && v !== false) attrs.push([name, v]);
    }
  }
  return attrs;
}

function styleObjectToCss(expr, scope) {
  const body = expr.trim().replace(/^\{/, '').replace(/\}$/, '');
  return splitTopLevel(body).map(p => {
    const m = p.match(/^['"]?([\w-]+)['"]?\s*:\s*([\s\S]+)$/);
    if (!m) return '';
    const v = evalExpression(m[2], scope);
    if (v === undefined || v === null) return '';
    const prop = m[1].replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);
    return `${prop}:${typeof v === 'number' && !/opacity|weight|z-index|flex/.test(prop) ? `${v}px` : v}`;
  }).filter(Boolean).join(';');
}

/**
 * Statically renders a React SVG component to SVG markup.
 * @param {string} source  .jsx/.tsx source text
 * @param {{ props?: Object, currentColor?: string }} options
 * @returns {{ svg: string, name: string, scope: Object, warnings: string[] }}
 */
export function serializeReactSvg(source, { props = {}, currentColor = '#111827' } = {}) {
  const warnings = [];
  const jsx = extractSvgJsx(String(source || '').replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, ''));
  if (!jsx) throw new Error('No <svg> element found: only pure React vector components can become vector layers.');
  const scope = { ...collectStaticScope(source), ...props };
  const name = (String(source).match(/export\s+(?:default\s+)?function\s+([A-Z][\w$]*)/) ||
    String(source).match(/(?:export\s+)?const\s+([A-Z][\w$]*)\s*[:=]/) || [])[1] || 'ReactVector';

  let out = '';
  let i = 0;
  let sawRoot = false;
  while (i < jsx.length) {
    const lt = jsx.indexOf('<', i);
    if (lt < 0) { out += jsx.slice(i); break; }
    const text = jsx.slice(i, lt);
    out += text.replace(/\{([^{}]*)\}/g, (_, e) => { const v = evalExpression(e, scope); return v == null ? '' : escapeAttr(v); });
    // find tag end, respecting braces/quotes
    let j = lt + 1; let depth = 0; let quote = null;
    for (; j < jsx.length; j++) {
      const ch = jsx[j];
      if (quote) { if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    const raw = jsx.slice(lt + 1, j);
    i = j + 1;
    if (raw.startsWith('/')) { out += `<${raw}>`; continue; }
    const selfClosing = raw.endsWith('/');
    const inner = selfClosing ? raw.slice(0, -1) : raw;
    const tag = inner.match(/^([A-Za-z][\w.:-]*)/)?.[1];
    if (!tag) continue;
    if (/^[A-Z]/.test(tag)) { warnings.push(`Nested component <${tag}> is not expanded.`); continue; }
    const attrs = readJsxAttributes(inner.slice(tag.length), scope, warnings);
    const map = new Map();
    for (const [k, v] of attrs) {
      if (REACT_ONLY.has(k)) continue;
      const svgName = jsxAttrToSvg(k);
      if (!svgName) continue;
      map.set(svgName, v);
    }
    for (const [k, v] of map) if (v === 'currentColor') map.set(k, currentColor);
    if (tag === 'svg' && !sawRoot) {
      sawRoot = true;
      if (!map.has('xmlns')) map.set('xmlns', 'http://www.w3.org/2000/svg');
      const size = Number(scope.size);
      const w = Number.parseFloat(map.get('width')) || size || null;
      const h = Number.parseFloat(map.get('height')) || size || null;
      if (!map.has('viewBox')) {
        if (w && h) { map.set('viewBox', `0 0 ${w} ${h}`); warnings.push('Root <svg> had no viewBox; one was added from width/height.'); } else warnings.push('Root <svg> has no viewBox: bounds may clip.');
      }
      const vb = String(map.get('viewBox') || '').split(/[\s,]+/).map(Number);
      if (!w && vb.length === 4) map.set('width', vb[2]); else if (w) map.set('width', w);
      if (!h && vb.length === 4) map.set('height', vb[3]); else if (h) map.set('height', h);
      if (map.get('color') && !props.currentColor) currentColor = map.get('color');
    }
    const attrText = [...map].map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${escapeAttr(v)}"`)).join('');
    out += `<${tag}${attrText}${selfClosing ? '/' : ''}>`;
  }
  const svg = out.replace(/\s*\n\s*/g, '').replace(/>\s+</g, '><').trim();
  return { svg, name, scope, warnings };
}

/** Is this source a pure React vector component? */
export function isReactSvgComponent(source) {
  const s = String(source || '');
  return /<svg[\s>]/.test(s) && /(function|=>)/.test(s) && !/<(div|span|button|section|main|header|p|h[1-6])[\s>]/.test(s);
}

/**
 * React SVG source → DesignForge CIR document (frame + editable vector layers).
 * @returns {{ cir: Object, svg: string, name: string, warnings: string[] }}
 */
export function reactSvgToCir(source, options = {}) {
  const { svg, name, warnings } = serializeReactSvg(source, options);
  const cir = new SvgImportAdapter().parse(svg, { name, ...options });
  return { cir, svg, name, warnings: [...warnings, ...(cir.warnings || [])] };
}

// ---------------------------------------------------------------------------
// SVG → JSX (export back to React)
// ---------------------------------------------------------------------------

function cssToStyleObject(css) {
  const entries = String(css).split(';').map(d => d.trim()).filter(Boolean).map(d => {
    const idx = d.indexOf(':');
    const k = d.slice(0, idx).trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const v = d.slice(idx + 1).trim();
    return `${k}: ${/^-?\d*\.?\d+$/.test(v) ? v : JSON.stringify(v)}`;
  });
  return `{{ ${entries.join(', ')} }}`;
}

/**
 * Converts SVG markup to JSX markup: attribute names, style strings, and
 * optionally currentColor for the given colours (theme inheritance).
 */
export function svgToJsx(svg, { currentColorFor = [] } = {}) {
  const recolor = new Set(currentColorFor.map(c => String(c).toLowerCase()));
  return String(svg)
    .replace(/<\?xml[^>]*>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<([a-zA-Z][\w:-]*)((?:\s+[\w:-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g, (whole, tag, attrs, slash) => {
      const conv = [];
      attrs.replace(/([\w:-]+)\s*=\s*"([^"]*)"/g, (_, k, v) => {
        if (k === 'style') { conv.push(`style=${cssToStyleObject(v)}`); return ''; }
        const name = svgAttrToJsx(k);
        const val = (name === 'fill' || name === 'stroke' || name === 'stopColor') && recolor.has(v.toLowerCase()) ? 'currentColor' : v;
        conv.push(`${name}="${val}"`);
        return '';
      });
      return `<${tag}${conv.length ? ' ' + conv.join(' ') : ''}${slash ? ' /' : ''}>`;
    })
    .trim();
}

/**
 * Wraps SVG markup in a typed React component forwarding SVGProps.
 * Keeps the original viewBox; width/height become a `size` prop.
 */
export function svgToReactComponent(svg, { name = 'Icon', typescript = true, currentColorFor = [] } = {}) {
  const compName = String(name).replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^[^A-Z]/, c => c.toUpperCase()) || 'Icon';
  let jsx = svgToJsx(svg, { currentColorFor });
  const vb = jsx.match(/viewBox="([^"]+)"/)?.[1] || '0 0 24 24';
  const defaultSize = Number(vb.split(/\s+/)[2]) || 24;
  jsx = jsx.replace(/<svg\b([^>]*)>/, (_, a) => {
    const rest = a.replace(/\s(width|height)="[^"]*"/g, '');
    return `<svg${rest} width={size} height={size} {...props}>`;
  });
  const indented = jsx.replace(/></g, '>\n<').split('\n').map(l => `    ${l}`).join('\n');
  if (typescript) {
    return `import type { SVGProps } from "react";\n\ninterface ${compName}Props extends SVGProps<SVGSVGElement> {\n  size?: number;\n}\n\nexport function ${compName}({ size = ${defaultSize}, ...props }: ${compName}Props) {\n  return (\n${indented}\n  );\n}\n`;
  }
  return `export function ${compName}({ size = ${defaultSize}, ...props }) {\n  return (\n${indented}\n  );\n}\n`;
}
