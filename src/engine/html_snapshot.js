/**
 * Snapshot: turns HTML (pasted from a browser, or fetched from a URL by the
 * server's /api/snapshot) and SVG markup into editable DesignForge layers.
 *
 * HTML is laid out by the browser itself in a hidden, script-less iframe, so
 * positions, sizes, fonts and colours come from real computed CSS. Each box
 * with something to see becomes a frame, text runs become text layers, <img>
 * becomes an image fill and inline <svg> becomes vector layers.
 *
 * Output: { nodes: Node[], rootIds: string[], warnings: string[] } with
 * transforms relative to each layer's parent, parents before children.
 */
import { createNode, generateId } from './document.js';
import { SvgImportAdapter } from './importer/svg_adapter.js';

export const SNAPSHOT_LIMITS = { maxNodes: 1500, maxHtmlBytes: 3_000_000, width: 1280 };

// --- clipboard sniffing -----------------------------------------------------

/** Pulls the SVG document out of clipboard text, or null. */
export function extractSvgMarkup(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim();
  const start = s.search(/<svg[\s>]/i);
  if (start === -1) return null;
  // Only treat it as SVG when the markup is (essentially) just an SVG document.
  const before = s.slice(0, start).replace(/<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<meta[^>]*>|<html[^>]*>|<body[^>]*>/gi, '').trim();
  if (before) return null;
  const end = s.toLowerCase().lastIndexOf('</svg>');
  return end === -1 ? null : s.slice(start, end + 6);
}

/** Whether clipboard HTML holds something worth turning into layers (not just a plain text run). */
export function isMeaningfulHtml(html) {
  if (typeof html !== 'string' || !html.trim()) return false;
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<meta[^>]*>/gi, '');
  return /<(div|section|header|footer|nav|main|article|aside|ul|ol|table|img|svg|button|form|h[1-6]|p|span|a)\b/i.test(body);
}

/** Removes scripts, event handlers and other active content before layout. */
export function sanitizeHtml(html) {
  return String(html || '')
    .slice(0, SNAPSHOT_LIMITS.maxHtmlBytes)
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<(iframe|object|embed|frame|frameset|portal)[\s\S]*?(<\/\1\s*>|\/?>)/gi, '')
    .replace(/<meta[^>]+http-equiv[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|action)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
}

// --- SVG ----------------------------------------------------------------------

/**
 * SVG markup → layers: a frame holding the shapes. `at` places the frame;
 * `size` scales it to that box (e.g. the size an <svg> had on a web page).
 */
export function svgToLayers(svg, { at = { x: 0, y: 0 }, size = null, name = 'SVG', parentId = null } = {}) {
  const cir = new SvgImportAdapter().parse(svg, {});
  const page = cir.pages[0];
  const nodes = [];
  const idMap = new Map();
  for (const id of Object.keys(page.nodes)) idMap.set(id, generateId(page.nodes[id].type || 'node'));
  const rootCirId = page.rootNodeIds[0];
  const rootCir = page.nodes[rootCirId];
  const sx = size && rootCir.transform.width ? size.width / rootCir.transform.width : 1;
  const sy = size && rootCir.transform.height ? size.height / rootCir.transform.height : 1;

  const convert = (cirId, parentNewId, isRoot) => {
    const c = page.nodes[cirId];
    const t = { ...c.transform };
    if (isRoot) { t.x = at.x; t.y = at.y; t.width *= sx; t.height *= sy; }
    else { t.x *= sx; t.y *= sy; t.width *= sx; t.height *= sy; }
    const node = createNode(c.type, {
      id: idMap.get(cirId), name: isRoot ? name : c.name, parentId: parentNewId,
      transform: t, layout: { ...c.layout }, style: { ...c.style }, text: c.text ? { ...c.text } : null,
      opacity: c.opacity
    });
    if (c.vectorData) { node.vectorData = c.vectorData; if (c.vectorViewBox) node.vectorViewBox = c.vectorViewBox; }
    if (isRoot) { node.style.fills = []; node.clipContent = true; }
    node.childIds = [];
    nodes.push(node);
    for (const kid of c.childIds || []) node.childIds.push(convert(kid, node.id, false));
    return node.id;
  };
  const rootId = convert(rootCirId, parentId, true);
  return { nodes, rootIds: [rootId], warnings: [] };
}

// --- HTML ---------------------------------------------------------------------

const TRANSPARENT = /^(transparent|rgba\(\s*0,\s*0,\s*0,\s*0\s*\))$/i;
const isVisibleColor = c => !!c && !TRANSPARENT.test(c.trim());
const px = v => parseFloat(v) || 0;
const STRUCTURAL = new Set(['HEADER', 'NAV', 'MAIN', 'SECTION', 'ARTICLE', 'ASIDE', 'FOOTER', 'FORM', 'UL', 'OL', 'TABLE', 'BUTTON']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE', 'BR', 'WBR']);

function firstFontFamily(stack) {
  const first = String(stack || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
  return first && !/^(system-ui|-apple-system|BlinkMacSystemFont|sans-serif|serif|monospace|ui-sans-serif)$/i.test(first) ? first : 'Inter';
}

function radiusOf(cs, w, h) {
  const cap = Math.min(w, h) / 2;
  const r = ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map(k => Math.min(cap, px(cs[k])));
  if (r.every(v => v === r[0])) return r[0];
  return { topLeft: r[0], topRight: r[1], bottomRight: r[2], bottomLeft: r[3] };
}

function shadowsOf(cs) {
  const raw = cs.boxShadow;
  if (!raw || raw === 'none') return [];
  // Split on commas that are not inside rgb()/rgba().
  return raw.split(/,(?![^(]*\))/).map(part => {
    const color = (part.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}/i) || ['rgba(0,0,0,0.25)'])[0];
    if (/inset/.test(part)) return null;
    const nums = part.replace(color, '').match(/-?[\d.]+px/g)?.map(px) || [];
    return { type: 'drop-shadow', color, x: nums[0] || 0, y: nums[1] || 0, blur: nums[2] || 0, spread: nums[3] || 0 };
  }).filter(Boolean);
}

function bgImageUrl(cs) {
  const m = /url\((["']?)(.*?)\1\)/.exec(cs.backgroundImage || '');
  return m ? m[2] : null;
}

function linearGradientOf(cs) {
  const bg = cs.backgroundImage || '';
  if (!/linear-gradient/.test(bg)) return null;
  const colors = bg.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}/gi) || [];
  if (colors.length < 2) return null;
  return { type: 'linear', opacity: 1, angle: 180, stops: colors.map((color, i) => ({ color, position: i / (colors.length - 1) })) };
}

/**
 * Other sites' images usually lack CORS headers, which the canvas needs; the
 * app's server fetches them instead (see importer/snapshot_proxy.js).
 */
export function proxiedAssetUrl(url, origin = (typeof location !== 'undefined' ? location.origin : '')) {
  if (!url || !/^https?:\/\//i.test(url)) return url;
  try { if (new URL(url).origin === origin) return url; } catch { return url; }
  return `/api/snapshot/asset?url=${encodeURIComponent(url)}`;
}

/** Text runs that sit directly in an element (not inside a child element). */
function ownText(el) {
  let s = '';
  for (const n of el.childNodes) if (n.nodeType === 3) s += n.textContent;
  return s.replace(/\s+/g, ' ').trim();
}

/** Lays HTML out in a hidden iframe and returns its document (caller removes the frame). */
async function layoutHtml(html, { width, baseUrl }) {
  const iframe = document.createElement('iframe');
  // allow-same-origin lets us read the layout; no allow-scripts, so nothing in the page runs.
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = `position:fixed;left:-30000px;top:0;width:${width}px;height:900px;border:0;opacity:0;pointer-events:none;`;
  const clean = sanitizeHtml(html);
  const base = baseUrl ? `<base href="${baseUrl.replace(/"/g, '&quot;')}">` : '';
  const doc = /<html[\s>]/i.test(clean)
    ? clean.replace(/<head([^>]*)>/i, `<head$1>${base}`)
    : `<!DOCTYPE html><html><head><meta charset="utf-8">${base}<style>body{margin:0;font-family:Inter,system-ui,sans-serif}</style></head><body>${clean}</body></html>`;
  document.body.appendChild(iframe);
  await new Promise(resolve => {
    const done = () => resolve();
    iframe.addEventListener('load', done, { once: true });
    setTimeout(done, 8000);
    iframe.srcdoc = doc;
  });
  const d = iframe.contentDocument;
  // Give web fonts and images a moment so text measures at its final size.
  await Promise.race([d?.fonts?.ready, new Promise(r => setTimeout(r, 2500))]).catch(() => {});
  await Promise.race([
    Promise.all([...(d?.images || [])].filter(img => !img.complete).map(img => new Promise(r => { img.onload = img.onerror = r; }))),
    new Promise(r => setTimeout(r, 3000))
  ]);
  return { iframe, doc: d };
}

/**
 * HTML → layers. Browser only.
 * @param {string} html
 * @param {object} opts { at: {x,y} canvas position for the root, width, baseUrl, name }
 */
export async function htmlToLayers(html, opts = {}) {
  const width = opts.width || SNAPSHOT_LIMITS.width;
  const warnings = [];
  const { iframe, doc } = await layoutHtml(html, { width, baseUrl: opts.baseUrl });
  try {
    if (!doc?.body) return { nodes: [], rootIds: [], warnings: ['The HTML could not be laid out.'] };
    const win = doc.defaultView;
    const body = doc.body;
    const bodyCs = win.getComputedStyle(body);
    const docEl = doc.documentElement;
    const pageW = Math.max(body.scrollWidth, docEl.scrollWidth, 1);
    const pageH = Math.max(body.scrollHeight, docEl.scrollHeight, 1);
    const bgColor = isVisibleColor(bodyCs.backgroundColor) ? bodyCs.backgroundColor
      : (isVisibleColor(win.getComputedStyle(docEl).backgroundColor) ? win.getComputedStyle(docEl).backgroundColor : '#ffffff');

    const nodes = [];
    let budgetHit = false;
    const root = createNode('frame', {
      name: opts.name || (doc.title || 'Snapshot').slice(0, 80),
      transform: { x: Math.round(opts.at?.x || 0), y: Math.round(opts.at?.y || 0), width: Math.round(Math.min(pageW, 4000)), height: Math.round(Math.min(pageH, 20000)) },
      style: { fills: [{ type: 'solid', color: bgColor, opacity: 1 }], cornerRadius: 0 }
    });
    root.clipContent = true;
    root.childIds = [];
    nodes.push(root);

    const add = (node, parent) => {
      if (nodes.length >= SNAPSHOT_LIMITS.maxNodes) { budgetHit = true; return false; }
      node.parentId = parent.node.id;
      node.childIds = [];
      parent.node.childIds.push(node.id);
      nodes.push(node);
      return true;
    };
    const rel = (rect, parent) => ({
      x: Math.round(rect.left - parent.x), y: Math.round(rect.top - parent.y),
      width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height))
    });

    const textNode = (el, cs, rect, content, parent) => {
      const fontSize = px(cs.fontSize) || 16;
      const lh = cs.lineHeight === 'normal' ? 1.25 : px(cs.lineHeight) / fontSize;
      const t = rel(rect, parent);
      const node = createNode('text', {
        name: content.slice(0, 40),
        transform: t,
        style: { fills: [] },
        opacity: Number(cs.opacity ?? 1),
        text: {
          content,
          fontSize: Math.round(fontSize * 10) / 10,
          fontWeight: String(cs.fontWeight || '400'),
          fontFamily: firstFontFamily(cs.fontFamily),
          color: cs.color,
          lineHeight: Math.round(lh * 100) / 100,
          letterSpacing: cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing),
          textAlign: ['center', 'right'].includes(cs.textAlign) ? cs.textAlign : (cs.textAlign === 'end' ? 'right' : 'left'),
          // One line in the browser stays one line here (canvas text measures a little differently).
          autoResize: rect.height < fontSize * lh * 1.6 ? 'width' : 'height',
          textDecoration: cs.textDecorationLine && cs.textDecorationLine !== 'none' ? cs.textDecorationLine : undefined,
          textCase: cs.textTransform === 'uppercase' ? 'upper' : cs.textTransform === 'lowercase' ? 'lower' : undefined
        }
      });
      // Text measures a hair differently on canvas; a little room stops early wrapping.
      node.transform.width += 2;
      return add(node, parent);
    };

    const walk = (el, parent) => {
      if (budgetHit || SKIP.has(el.tagName)) return;
      const cs = win.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return;
      const rect = el.getBoundingClientRect();
      const tag = el.tagName;

      if (tag === 'IMG' || tag === 'PICTURE' || tag === 'VIDEO') {
        const img = tag === 'PICTURE' ? el.querySelector('img') : el;
        const url = img?.currentSrc || img?.src || img?.poster;
        if (!url || rect.width < 1 || rect.height < 1) return;
        add(createNode('rectangle', {
          name: (img.alt || 'Image').slice(0, 40), transform: rel(rect, parent), opacity: Number(cs.opacity ?? 1),
          style: { fills: [{ type: 'image', url: proxiedAssetUrl(url), scaleMode: cs.objectFit === 'contain' ? 'fit' : 'fill', opacity: 1 }], cornerRadius: radiusOf(cs, rect.width, rect.height) }
        }), parent);
        return;
      }
      if (tag.toLowerCase() === 'svg') {
        if (rect.width < 1 || rect.height < 1) return;
        try {
          const clone = el.cloneNode(true);
          if (!clone.getAttribute('viewBox')) clone.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
          // currentColor is resolved here, where the computed colour is known.
          const markup = new XMLSerializer().serializeToString(clone).replace(/currentColor/g, cs.color);
          const t = rel(rect, parent);
          const out = svgToLayers(markup, { at: { x: t.x, y: t.y }, size: { width: t.width, height: t.height }, name: el.getAttribute('aria-label') || 'Icon' });
          const [svgRoot, ...rest] = out.nodes;
          const keepChildIds = svgRoot.childIds; // add() resets childIds
          if (!add(svgRoot, parent)) return;
          svgRoot.childIds = keepChildIds;
          for (const n of rest) { if (nodes.length >= SNAPSHOT_LIMITS.maxNodes) { budgetHit = true; break; } nodes.push(n); }
        } catch { warnings.push('An inline SVG could not be converted.'); }
        return;
      }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        const box = createNode('frame', {
          name: el.getAttribute('placeholder') || el.name || tag.toLowerCase(), transform: rel(rect, parent),
          style: {
            fills: isVisibleColor(cs.backgroundColor) ? [{ type: 'solid', color: cs.backgroundColor, opacity: 1 }] : [],
            strokes: px(cs.borderTopWidth) > 0 && isVisibleColor(cs.borderTopColor) ? [{ type: 'solid', color: cs.borderTopColor, width: px(cs.borderTopWidth), opacity: 1 }] : [],
            cornerRadius: radiusOf(cs, rect.width, rect.height)
          }
        });
        if (!add(box, parent)) return;
        const label = el.value || el.getAttribute('placeholder') || '';
        if (label && tag !== 'SELECT' || (tag === 'SELECT' && el.selectedOptions?.[0])) {
          const content = tag === 'SELECT' ? el.selectedOptions[0].textContent.trim() : label;
          const inner = { left: rect.left + px(cs.paddingLeft) + px(cs.borderLeftWidth), top: rect.top + (rect.height - (px(cs.fontSize) || 16) * 1.25) / 2, width: rect.width - px(cs.paddingLeft) - px(cs.paddingRight), height: (px(cs.fontSize) || 16) * 1.25 };
          textNode(el, { ...cs, fontSize: cs.fontSize, color: el.value ? cs.color : '#9ca3af', textAlign: 'left', lineHeight: 'normal', letterSpacing: cs.letterSpacing, fontWeight: cs.fontWeight, fontFamily: cs.fontFamily, opacity: 1 }, inner, content, { node: box, x: rect.left, y: rect.top });
        }
        return;
      }

      const hasBg = isVisibleColor(cs.backgroundColor);
      const bgUrl = bgImageUrl(cs);
      const gradient = linearGradientOf(cs);
      const borderW = px(cs.borderTopWidth);
      const hasBorder = borderW > 0 && cs.borderTopStyle !== 'none' && isVisibleColor(cs.borderTopColor);
      const shadows = shadowsOf(cs);
      const isFlexOrGrid = /flex|grid/.test(cs.display);
      const visual = hasBg || !!bgUrl || !!gradient || hasBorder || shadows.length > 0;
      const big = rect.width >= 1 && rect.height >= 1;

      // An element holding only inline text (no block children) is one text layer.
      const elementKids = [...el.children].filter(c => !SKIP.has(c.tagName));
      // Prose with links or bold words stays one text layer; a row of differently
      // styled runs with nothing between them (a nav, a header) splits into one each.
      const hasOwnText = !!ownText(el);
      const sameFont = ccs => ccs.fontSize === cs.fontSize && ccs.fontWeight === cs.fontWeight && ccs.fontFamily === cs.fontFamily && ccs.color === cs.color;
      const inlineOnly = elementKids.every(c => {
        const ccs = win.getComputedStyle(c);
        return ccs.display === 'inline' && !/^(IMG|SVG|svg|INPUT|BUTTON|SELECT|TEXTAREA|VIDEO|PICTURE)$/.test(c.tagName)
          && !isVisibleColor(ccs.backgroundColor) && px(ccs.borderTopWidth) === 0
          && px(ccs.paddingLeft) + px(ccs.paddingRight) + px(ccs.marginLeft) + px(ccs.marginRight) === 0
          && (hasOwnText || sameFont(ccs))
          && [...c.children].every(g => win.getComputedStyle(g).display === 'inline');
      });
      const text = inlineOnly ? (el.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : '';

      let container = parent;
      if (big && (visual || (STRUCTURAL.has(tag) && elementKids.length > 0) || (isFlexOrGrid && elementKids.length > 1))) {
        const fills = [];
        if (hasBg) fills.push({ type: 'solid', color: cs.backgroundColor, opacity: 1 });
        if (gradient) fills.push(gradient);
        if (bgUrl) fills.push({ type: 'image', url: proxiedAssetUrl(bgUrl), scaleMode: cs.backgroundSize === 'contain' ? 'fit' : 'fill', opacity: 1 });
        const frame = createNode('frame', {
          name: (el.getAttribute('aria-label') || el.id || (typeof el.className === 'string' && el.className.split(/\s+/)[0]) || tag.toLowerCase()).slice(0, 40),
          transform: rel(rect, parent),
          opacity: Number(cs.opacity ?? 1),
          style: {
            fills,
            strokes: hasBorder ? [{ type: 'solid', color: cs.borderTopColor, width: borderW, opacity: 1 }] : [],
            cornerRadius: radiusOf(cs, rect.width, rect.height),
            shadows
          }
        });
        frame.semanticTag = tag.toLowerCase();
        frame.clipContent = cs.overflow === 'hidden' || cs.overflow === 'clip';
        if (!add(frame, parent)) return;
        container = { node: frame, x: rect.left, y: rect.top };
      }

      if (text) {
        // The text box is the content box: inside padding and border.
        const inner = {
          left: rect.left + px(cs.paddingLeft) + px(cs.borderLeftWidth),
          top: rect.top + px(cs.paddingTop) + px(cs.borderTopWidth),
          width: rect.width - px(cs.paddingLeft) - px(cs.paddingRight) - px(cs.borderLeftWidth) - px(cs.borderRightWidth),
          height: rect.height - px(cs.paddingTop) - px(cs.paddingBottom) - px(cs.borderTopWidth) - px(cs.borderBottomWidth)
        };
        // Use the run's own extent where the browser can measure it (shrink-wrapped text).
        const range = doc.createRange();
        range.selectNodeContents(el);
        const rr = range.getBoundingClientRect();
        if (rr.width > 0 && rr.height > 0) { inner.left = rr.left; inner.top = rr.top; inner.width = rr.width; inner.height = rr.height; }
        if (inner.width > 0 && inner.height > 0) textNode(el, cs, inner, text, container);
        return;
      }

      // Text sitting next to block children (e.g. "<div>Hello <div>…</div></div>").
      if (hasOwnText) {
        for (const n of el.childNodes) {
          if (n.nodeType !== 3 || !n.textContent.trim()) continue;
          const range = doc.createRange();
          range.selectNodeContents(n);
          const rr = range.getBoundingClientRect();
          if (rr.width > 0 && rr.height > 0) textNode(el, cs, rr, n.textContent.replace(/\s+/g, ' ').trim(), container);
        }
      }
      for (const kid of elementKids) walk(kid, container);
    };

    const rootRect = body.getBoundingClientRect();
    const rootCtx = { node: root, x: Math.min(0, rootRect.left), y: Math.min(0, rootRect.top) };
    for (const kid of body.children) walk(kid, rootCtx);
    if (body.childNodes.length && !body.children.length && body.textContent.trim()) {
      const range = doc.createRange();
      range.selectNodeContents(body);
      textNode(body, bodyCs, range.getBoundingClientRect(), body.innerText.trim(), rootCtx);
    }

    // Fit the root to the content when the HTML was a fragment narrower than the viewport.
    if (!opts.keepWidth) {
      let maxR = 0, maxB = 0;
      for (const id of root.childIds) {
        const n = nodes.find(x => x.id === id);
        maxR = Math.max(maxR, n.transform.x + n.transform.width);
        maxB = Math.max(maxB, n.transform.y + n.transform.height);
      }
      if (maxR > 0) root.transform.width = Math.min(root.transform.width, Math.ceil(maxR + 16));
      if (maxB > 0) root.transform.height = Math.min(root.transform.height, Math.ceil(maxB + 16));
    }

    if (budgetHit) warnings.push(`Stopped at ${SNAPSHOT_LIMITS.maxNodes} layers; the rest of the page was not converted.`);
    return { nodes, rootIds: [root.id], warnings };
  } finally {
    iframe.remove();
  }
}
