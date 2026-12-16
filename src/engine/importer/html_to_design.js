/**
 * HTML → editable auto-layout frames, without a browser (MCP `html_to_design`,
 * "Code to Canvas"). Works in Node and in the app.
 *
 * Unlike the snapshot importer (html_snapshot.js, which needs an iframe and
 * produces absolutely positioned boxes), this keeps the page's structure:
 *   display:flex  → horizontal / vertical auto layout (gap, padding, align, justify, wrap)
 *   display:grid  → grid auto layout (grid-template-columns / rows, gaps, spans)
 *   block flow    → vertical auto layout
 *   text          → text layers (font size, weight, colour, alignment, text-wrap)
 *   <img>         → rectangle with an image fill; <svg> → vector layers when possible
 *   <button>, <a>, <input> → frames with a text label, named after the element
 * Styles come from inline `style`, `<style>` rules (tag, .class, #id, and simple
 * descendant selectors) and sensible tag defaults. Sizes are estimated (fixed when
 * the CSS gives px, otherwise hug / fill), so the result is a faithful, editable
 * starting point rather than a pixel snapshot. No scripts run.
 */
import { createNode } from '../document.js';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const SKIP = new Set(['script', 'noscript', 'template', 'head', 'meta', 'link', 'title', 'iframe', 'object']);
const TEXT_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'label', 'small', 'strong', 'em', 'b', 'i', 'code', 'blockquote', 'figcaption', 'caption', 'td', 'th', 'dt', 'dd', 'time', 'cite', 'q']);
const INLINE = new Set(['span', 'strong', 'em', 'b', 'i', 'code', 'small', 'a', 'time', 'cite', 'q', 'br', 'sup', 'sub', 'mark', 'abbr', 'label']);
const TAG_FONT = { h1: [32, '700'], h2: [24, '700'], h3: [20, '600'], h4: [18, '600'], h5: [16, '600'], h6: [14, '600'], small: [12, '400'], code: [13, '400'], th: [14, '600'], strong: [16, '700'], b: [16, '700'] };
const MAX_NODES = 1500;

// ---------------------------------------------------------------- tiny HTML parser

const decode = s => String(s).replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');

export function parseHtml(html) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const styles = [];
  const src = String(html ?? '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!doctype[^>]*>/gi, '');
  const re = /<\/?([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const parent = stack[stack.length - 1];
    if (m[4] !== undefined) { if (m[4].trim() || /\S/.test(m[4]) || parent.children.length) parent.children.push({ text: decode(m[4]) }); continue; }
    const tag = m[1].toLowerCase();
    const closing = m[0].startsWith('</');
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === tag) { stack.length = i; break; }
      continue;
    }
    const attrs = {};
    for (const a of m[2].matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
    const el = { tag, attrs, children: [] };
    if (tag === 'style' || tag === 'script' || tag === 'svg') {
      // Raw text content up to the matching close tag.
      const end = src.toLowerCase().indexOf(`</${tag}`, re.lastIndex);
      const body = end === -1 ? src.slice(re.lastIndex) : src.slice(re.lastIndex, end);
      if (tag === 'style') styles.push(body);
      if (tag === 'svg') { el.raw = `${m[0]}${body}</svg>`; parent.children.push(el); }
      re.lastIndex = end === -1 ? src.length : src.indexOf('>', end) + 1;
      continue;
    }
    parent.children.push(el);
    if (!VOID.has(tag) && !m[3]) stack.push(el);
  }
  return { root, css: styles.join('\n') };
}

// ---------------------------------------------------------------- tiny CSS

const parseDecls = text => {
  const out = {};
  for (const part of String(text || '').split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().replace(/\s*!important$/, '');
  }
  return out;
};

export function parseCss(css) {
  const rules = [];
  const clean = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]*\{([\s\S]*?\})\s*\}/g, '');
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = parseDecls(m[2]);
    for (const sel of m[1].split(',').map(s => s.trim()).filter(Boolean)) rules.push({ selector: sel, parts: sel.split(/\s+/), decls, specificity: specificity(sel) });
  }
  return rules;
}

const specificity = sel => (sel.match(/#/g) || []).length * 100 + (sel.match(/\./g) || []).length * 10 + (sel.match(/(^|\s)[a-z]/gi) || []).length;

const matchesSimple = (el, simple) => {
  const m = simple.match(/^([a-z][\w-]*|\*)?((?:[.#][\w-]+)*)$/i);
  if (!m) return false;
  if (m[1] && m[1] !== '*' && m[1].toLowerCase() !== el.tag) return false;
  const classes = String(el.attrs?.class || '').split(/\s+/);
  for (const p of (m[2] || '').match(/[.#][\w-]+/g) || []) {
    if (p[0] === '.' && !classes.includes(p.slice(1))) return false;
    if (p[0] === '#' && el.attrs?.id !== p.slice(1)) return false;
  }
  return true;
};

const matches = (el, parts, ancestors) => {
  if (!matchesSimple(el, parts[parts.length - 1])) return false;
  let i = parts.length - 2;
  for (let a = ancestors.length - 1; a >= 0 && i >= 0; a--) if (matchesSimple(ancestors[a], parts[i])) i--;
  return i < 0;
};

const INHERITED = ['color', 'font-size', 'font-weight', 'font-family', 'line-height', 'text-align', 'letter-spacing', 'text-wrap', 'text-transform'];

function computeStyle(el, rules, ancestors, parentStyle) {
  const style = {};
  for (const k of INHERITED) if (parentStyle?.[k] != null) style[k] = parentStyle[k];
  if (TAG_FONT[el.tag]) { style['font-size'] = `${TAG_FONT[el.tag][0]}px`; style['font-weight'] = TAG_FONT[el.tag][1]; }
  for (const r of rules.filter(r => matches(el, r.parts, ancestors)).sort((a, b) => a.specificity - b.specificity)) Object.assign(style, r.decls);
  Object.assign(style, parseDecls(el.attrs?.style));
  return style;
}

// ---------------------------------------------------------------- values

const px = (v, base = 16) => {
  if (v == null || v === '' || v === 'auto') return null;
  const m = String(v).trim().match(/^(-?\d*\.?\d+)(px|rem|em|%)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'rem' || m[2] === 'em' ? n * base : m[2] === '%' ? null : n;
};

const box4 = (v, base) => {
  const parts = String(v || '').trim().split(/\s+/).map(p => px(p, base) ?? 0);
  if (!parts.length || !String(v || '').trim()) return [0, 0, 0, 0];
  const [t, r = t, b = t, l = r] = parts;
  return [t, r, b, l];
};

const NAMED = { white: '#ffffff', black: '#000000', red: '#ef4444', blue: '#3b82f6', green: '#22c55e', gray: '#6b7280', grey: '#6b7280', transparent: null };
function color(v) {
  if (!v) return null;
  const s = String(v).trim().toLowerCase();
  if (s in NAMED) return NAMED[s];
  if (/^#[0-9a-f]{3,8}$/.test(s) || /^(rgb|hsl)a?\(/.test(s) || /^oklch\(/.test(s)) return s;
  if (/^var\(/.test(s)) { const fb = s.match(/,\s*([^)]+)\)/); return fb ? color(fb[1]) : null; }
  return null;
}

const bgColor = style => color(style['background-color']) || (style.background && color(style.background.split(/\s+(?![^(]*\))/)[0]));
const imageUrl = v => (String(v || '').match(/url\(["']?([^"')]+)["']?\)/) || [])[1] || null;

const ALIGN = { 'flex-start': 'start', start: 'start', left: 'start', center: 'center', 'flex-end': 'end', end: 'end', right: 'end', stretch: 'stretch', baseline: 'start' };
const JUSTIFY = { 'flex-start': 'start', start: 'start', center: 'center', 'flex-end': 'end', end: 'end', 'space-between': 'space-between', 'space-around': 'space-between', 'space-evenly': 'space-between' };

// ---------------------------------------------------------------- conversion

const textOf = el => (el.text != null ? el.text : (el.children || []).map(c => (c.tag === 'br' ? '\n' : textOf(c))).join(''));
const isInlineOnly = el => (el.children || []).every(c => c.text != null || (INLINE.has(c.tag) && isInlineOnly(c)));
const nameFor = el => el.attrs?.['aria-label'] || el.attrs?.id || (el.attrs?.class ? `${el.tag}.${String(el.attrs.class).split(/\s+/)[0]}` : el.tag);

/**
 * Converts HTML into layers. Returns { nodes, rootIds, warnings } with transforms relative
 * to each layer's parent, parents first (the shape `engine.insertLayers` / MCP tools use).
 */
export function htmlToDesign(html, { width = 1280, name = null, at = { x: 0, y: 0 } } = {}) {
  const { root, css } = parseHtml(html);
  const rules = parseCss(css);
  const warnings = [];
  const nodes = [];
  let budget = false;
  const push = node => { if (nodes.length >= MAX_NODES) { budget = true; return false; } nodes.push(node); return true; };

  const body = findTag(root, 'body') || root;
  const bodyStyle = computeStyle(body.tag === '#root' ? { tag: 'body', attrs: {} } : body, rules, [], { 'font-size': '16px', color: '#111827', 'font-family': 'Inter' });
  const frame = createNode('frame', {
    name: name || findTitle(root) || 'HTML',
    transform: { x: Math.round(at.x || 0), y: Math.round(at.y || 0), width, height: 100 },
    style: { fills: [{ type: 'solid', color: bgColor(bodyStyle) || '#ffffff' }], cornerRadius: 0 },
    layout: layoutFor(bodyStyle, 'block', 16)
  });
  frame.childIds = [];
  frame.layout.sizingVertical = 'hug';
  push(frame);

  const convert = (el, parent, style, ancestors, availWidth) => {
    if (budget) return null;
    if (el.text != null) {
      const text = el.text.replace(/\s+/g, ' ');
      if (!text.trim()) return null;
      return makeText(text.trim(), style, parent, availWidth, 'Text');
    }
    if (SKIP.has(el.tag)) return null;
    const s = computeStyle(el, rules, ancestors, style);
    if (s.display === 'none' || s.visibility === 'hidden' || el.attrs?.hidden !== undefined || el.attrs?.['aria-hidden'] === 'true' && el.tag !== 'svg') return null;
    const base = px(s['font-size']) || 16;
    const fixedW = px(s.width, base); const fixedH = px(s.height, base);
    const maxW = px(s['max-width'], base);
    const inner = Math.max(20, Math.min(availWidth, fixedW ?? Infinity, maxW ?? Infinity));

    if (el.tag === 'img') {
      const w = fixedW ?? Number(el.attrs.width) ?? 160; const h = fixedH ?? Number(el.attrs.height) ?? 120;
      const node = createNode('rectangle', {
        name: el.attrs.alt || 'Image',
        transform: { x: 0, y: 0, width: Math.min(inner, w || 160), height: h || 120 },
        style: { fills: el.attrs.src ? [{ type: 'image', url: el.attrs.src, scaleMode: s['object-fit'] === 'contain' ? 'fit' : 'fill', name: el.attrs.alt || 'image' }] : [{ type: 'solid', color: '#e5e7eb' }], cornerRadius: px(s['border-radius'], base) || 0 }
      });
      return attach(node, parent);
    }
    if (el.tag === 'svg') {
      const w = fixedW ?? Number(el.attrs.width) ?? 24; const h = fixedH ?? Number(el.attrs.height) ?? 24;
      const node = createNode('vector', { name: el.attrs['aria-label'] || 'Icon', transform: { x: 0, y: 0, width: w || 24, height: h || 24 }, style: { fills: [{ type: 'solid', color: color(s.color) || '#111827' }] } });
      const paths = [...String(el.raw || '').matchAll(/<path[^>]*\sd="([^"]+)"/g)].map(m => ({ d: m[1] }));
      const vb = String(el.attrs.viewbox || el.attrs.viewBox || '').split(/[\s,]+/).map(Number);
      if (paths.length) { node.vectorPaths = paths; if (vb.length === 4 && vb.every(Number.isFinite)) node.vectorViewBox = { x: vb[0], y: vb[1], width: vb[2], height: vb[3] }; }
      else warnings.push('An <svg> without <path> elements was imported as an empty icon box.');
      return attach(node, parent);
    }
    if (el.tag === 'input' || el.tag === 'textarea' || el.tag === 'select') {
      const label = el.attrs.placeholder || el.attrs.value || el.attrs.name || el.tag;
      const node = boxFrame(el, s, base, inner, parent, 'stack-horizontal');
      node.transform.height = fixedH ?? (el.tag === 'textarea' ? 80 : 40);
      if (!node.style.strokes.length) node.style.strokes = [{ color: '#d1d5db', width: 1, align: 'inside' }];
      if (!node.layout.paddingLeft) { node.layout.paddingLeft = node.layout.paddingRight = 12; }
      node.layout.alignItems = 'center';
      makeText(label, { ...s, color: s.color || '#6b7280' }, node, inner - 24, 'Placeholder');
      return node;
    }

    const textual = TEXT_TAGS.has(el.tag) || (isInlineOnly(el) && el.children.length && !['div', 'section', 'main', 'header', 'footer', 'nav', 'article', 'aside', 'ul', 'ol', 'form', 'body'].includes(el.tag));
    const hasBox = Boolean(bgColor(s) || s.border || s['border-width'] || s.padding || s['border-radius'] || s['box-shadow'] || ['button', 'a'].includes(el.tag) && (bgColor(s) || s.padding));
    if (textual && !hasBox) {
      const text = textOf(el).replace(/[ \t]+/g, ' ').replace(/\n /g, '\n').trim();
      return text ? makeText(text, s, parent, inner, nameFor(el)) : null;
    }

    const display = s.display || (INLINE.has(el.tag) ? 'inline' : 'block');
    const node = boxFrame(el, s, base, inner, parent, display);
    if (fixedW != null) node.transform.width = fixedW;
    else if (display === 'inline' || display === 'inline-flex' || display === 'inline-block' || el.tag === 'button') node.layout.sizingHorizontal = 'hug';
    else node.layout.sizingHorizontal = 'fill';
    const padX = (node.layout.paddingLeft || 0) + (node.layout.paddingRight || 0);
    const contentW = Math.max(10, (fixedW ?? inner) - padX);
    const horizontal = node.layout.mode === 'stack-horizontal';
    const cols = node.layout.mode === 'grid' ? Math.max(1, (String(node.layout.gridColumns || '').match(/\S+/g) || [1]).length) : 1;
    const childAvail = horizontal ? contentW : contentW / cols;
    const kids = el.children || [];
    if (textual) {
      const text = textOf(el).replace(/\s+/g, ' ').trim();
      if (text) makeText(text, s, node, childAvail, 'Label');
    } else {
      for (const c of kids) convert(c, node, s, [...ancestors, el], childAvail);
    }
    if (el.tag === 'li' && ancestors.some(a => a.tag === 'ul') && node.childIds.length && s['list-style'] !== 'none' && s['list-style-type'] !== 'none') {
      // Keep the bullet as a visible marker.
      const first = nodes.find(n => n.id === node.childIds[0]);
      if (first?.type === 'text') first.text.content = `• ${first.text.content}`;
    }
    sizeFrame(node, fixedW, fixedH);
    return node;
  };

  const makeText = (content, s, parent, avail, label) => {
    const size = px(s['font-size']) || 16;
    const lh = s['line-height'] && !/px|rem|em/.test(s['line-height']) ? Number(s['line-height']) || 1.4 : (px(s['line-height'], size) || size * 1.4) / size;
    const transform = s['text-transform'];
    const text = transform === 'uppercase' ? content.toUpperCase() : transform === 'lowercase' ? content.toLowerCase() : content;
    const longest = Math.max(...text.split('\n').map(l => l.length));
    const natural = longest * size * 0.55;
    const width = Math.max(4, Math.min(avail, natural));
    const lines = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil((l.length * size * 0.55) / Math.max(1, width))), 0);
    const node = createNode('text', {
      name: String(label || text).slice(0, 40),
      transform: { x: 0, y: 0, width: Math.ceil(width) + 2, height: Math.ceil(lines * size * lh) },
      style: { fills: [] },
      text: {
        content: text, fontSize: size, fontWeight: String(s['font-weight'] || '400').replace('bold', '700').replace('normal', '400'),
        fontFamily: String(s['font-family'] || 'Inter').split(',')[0].replace(/["']/g, '').trim() || 'Inter',
        color: color(s.color) || '#111827', lineHeight: Math.round(lh * 100) / 100,
        letterSpacing: px(s['letter-spacing'], size) || 0,
        textAlign: ['center', 'right'].includes(s['text-align']) ? s['text-align'] : 'left',
        autoResize: natural > avail ? 'height' : 'width',
        ...(s['text-wrap'] === 'balance' || s['text-wrap'] === 'pretty' ? { textWrap: s['text-wrap'] } : {})
      }
    });
    if (natural > avail) node.layout = { ...(node.layout || {}), sizingHorizontal: 'fill' };
    return attach(node, parent);
  };

  const attach = (node, parent) => {
    node.parentId = parent.id;
    node.childIds = node.childIds || [];
    if (!push(node)) return null;
    parent.childIds.push(node.id);
    return node;
  };

  const boxFrame = (el, s, base, inner, parent, display) => {
    const radius = px(s['border-radius'], base);
    const border = s.border || (s['border-width'] ? `${s['border-width']} solid ${s['border-color'] || '#d1d5db'}` : null);
    const bw = border ? px(String(border).split(/\s+/)[0], base) : null;
    const bc = border ? color(String(border).split(/\s+/).slice(2).join(' ') || s['border-color']) : null;
    const shadow = String(s['box-shadow'] || '').match(/(-?\d+)px\s+(-?\d+)px\s+(\d+)px(?:\s+-?\d+px)?\s+(.+)$/);
    const bgImg = imageUrl(s.background || s['background-image']);
    const fills = [];
    if (bgColor(s)) fills.push({ type: 'solid', color: bgColor(s) });
    if (bgImg) fills.push({ type: 'image', url: bgImg, scaleMode: 'fill' });
    const node = createNode('frame', {
      name: nameFor(el),
      transform: { x: 0, y: 0, width: Math.round(inner), height: 40 },
      style: { fills, strokes: bw && bc ? [{ color: bc, width: bw, align: 'inside' }] : [], cornerRadius: radius || 0, ...(shadow ? { shadows: [{ type: 'drop-shadow', x: Number(shadow[1]), y: Number(shadow[2]), blur: Number(shadow[3]), color: color(shadow[4]) || 'rgba(0,0,0,0.15)' }] } : {}) },
      layout: layoutFor(s, display, base)
    });
    if (s.opacity != null && Number.isFinite(Number(s.opacity))) node.opacity = Number(s.opacity);
    node.clipContent = s.overflow === 'hidden';
    node.childIds = [];
    if (el.tag === 'button' || el.attrs?.role === 'button') node.semanticRole = 'button';
    if (el.tag === 'a' && el.attrs.href) node.link = el.attrs.href;
    return attach(node, parent);
  };

  // Hug sizes from the children (auto layout positions them at render time).
  const byId = id => nodes.find(n => n.id === id);
  const sizeFrame = (node, fixedW, fixedH) => {
    const l = node.layout;
    const kids = node.childIds.map(byId).filter(Boolean);
    const padX = (l.paddingLeft || 0) + (l.paddingRight || 0); const padY = (l.paddingTop || 0) + (l.paddingBottom || 0);
    let w; let h;
    if (l.mode === 'grid') {
      const cols = Math.max(1, (String(l.gridColumns || '1fr').match(/\S+/g) || []).length);
      const rows = Math.ceil(kids.length / cols);
      const rowHeights = Array.from({ length: rows }, (_, r) => Math.max(0, ...kids.slice(r * cols, r * cols + cols).map(k => k.transform.height)));
      h = rowHeights.reduce((a, b) => a + b, 0) + Math.max(0, rows - 1) * (l.rowGap ?? l.gap ?? 0);
      w = node.transform.width - padX;
    } else if (l.mode === 'stack-horizontal' && l.wrap !== 'wrap') {
      w = kids.reduce((a, k) => a + k.transform.width, 0) + Math.max(0, kids.length - 1) * (l.gap || 0);
      h = Math.max(0, ...kids.map(k => k.transform.height));
    } else if (l.mode === 'stack-horizontal') {
      // Wrap: estimate rows by the available width.
      const limit = node.transform.width - padX; let rowW = 0; let rowH = 0; h = 0; w = 0;
      for (const k of kids) { if (rowW && rowW + (l.gap || 0) + k.transform.width > limit) { h += rowH + (l.rowGap ?? l.gap ?? 0); w = Math.max(w, rowW); rowW = 0; rowH = 0; } rowW += (rowW ? (l.gap || 0) : 0) + k.transform.width; rowH = Math.max(rowH, k.transform.height); }
      h += rowH; w = Math.max(w, rowW);
    } else {
      w = Math.max(0, ...kids.map(k => k.transform.width));
      h = kids.reduce((a, k) => a + k.transform.height, 0) + Math.max(0, kids.length - 1) * (l.gap || 0);
    }
    if (fixedW == null && l.sizingHorizontal === 'hug') node.transform.width = Math.ceil(w + padX);
    node.transform.height = fixedH ?? Math.max(1, Math.ceil(h + padY));
    if (fixedH == null) l.sizingVertical = 'hug';
  };

  for (const c of body.children || []) convert(c, frame, bodyStyle, body.tag === '#root' ? [] : [body], width - (frame.layout.paddingLeft || 0) - (frame.layout.paddingRight || 0));
  sizeFrame(frame, width, null);
  if (budget) warnings.push(`Stopped at ${MAX_NODES} layers; the rest of the page was skipped.`);
  if (!frame.childIds.length) warnings.push('No visible content was found in the HTML.');
  return { nodes, rootIds: [frame.id], warnings };
}

function layoutFor(s, display, base) {
  const [pt, pr, pb, pl] = box4(s.padding, base);
  const pad = {
    paddingTop: px(s['padding-top'], base) ?? pt, paddingRight: px(s['padding-right'], base) ?? pr,
    paddingBottom: px(s['padding-bottom'], base) ?? pb, paddingLeft: px(s['padding-left'], base) ?? pl
  };
  const gapParts = String(s.gap || '').trim().split(/\s+/);
  const rowGap = px(s['row-gap'], base) ?? px(gapParts[0], base) ?? 0;
  const colGap = px(s['column-gap'], base) ?? px(gapParts[1] ?? gapParts[0], base) ?? 0;
  if (display === 'grid' || display === 'inline-grid') {
    let cols = String(s['grid-template-columns'] || '1fr').trim();
    cols = cols.replace(/repeat\(\s*auto-(fill|fit)\s*,\s*minmax\(([^,]+),[^)]*\)\s*\)/, (_, __, min) => `repeat(3, minmax(${min.trim()}, 1fr))`);
    return { mode: 'grid', gridColumns: cols, ...(s['grid-template-rows'] ? { gridRows: s['grid-template-rows'] } : {}), gap: colGap, rowGap, alignItems: ALIGN[s['align-items']] || 'start', justifyContent: 'start', ...pad };
  }
  if (display === 'flex' || display === 'inline-flex') {
    const vertical = /column/.test(s['flex-direction'] || '');
    return {
      mode: vertical ? 'stack-vertical' : 'stack-horizontal', wrap: s['flex-wrap'] === 'wrap' ? 'wrap' : 'no_wrap',
      gap: vertical ? rowGap : colGap, rowGap: vertical ? colGap : rowGap,
      alignItems: ALIGN[s['align-items']] || (vertical ? 'stretch' : 'start'), justifyContent: JUSTIFY[s['justify-content']] || 'start', ...pad
    };
  }
  return { mode: 'stack-vertical', gap: rowGap || 0, alignItems: 'start', justifyContent: 'start', ...pad };
}

function findTag(el, tag) {
  if (el.tag === tag) return el;
  for (const c of el.children || []) { const f = c.tag && findTag(c, tag); if (f) return f; }
  return null;
}
function findTitle(root) {
  const h = findTag(root, 'h1');
  return h ? textOf(h).trim().slice(0, 60) : null;
}
