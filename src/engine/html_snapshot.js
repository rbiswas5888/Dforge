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
import { extractPage } from './snapshot_extract.js';

export const SNAPSHOT_LIMITS = { maxNodes: 3000, maxHtmlBytes: 3_000_000, width: 1280 };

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

/**
 * Other sites' images usually lack CORS headers, which the canvas needs; the
 * app's server fetches them instead (see importer/snapshot_proxy.js).
 */
export function proxiedAssetUrl(url, origin = (typeof location !== 'undefined' ? location.origin : '')) {
  if (!url || !/^https?:\/\//i.test(url)) return url;
  try { if (new URL(url).origin === origin) return url; } catch { return url; }
  return `/api/snapshot/asset?url=${encodeURIComponent(url)}`;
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
 * Boxes read from a page (snapshot_extract.js) → layers. Positions become
 * relative to each layer's parent; the page becomes one clipping frame.
 * @param {{ title?: string, width: number, height: number, background: string, boxes: any[], warnings?: string[] }} page
 * @param {{ at?: {x:number,y:number}, name?: string, fitContent?: boolean }} [opts]
 * @returns {{ nodes: any[], rootIds: string[], warnings: string[] }}
 */
export function boxesToLayers(page, opts = {}) {
  const warnings = [...(page.warnings || [])];
  const nodes = [];
  const root = createNode('frame', {
    name: (opts.name || page.title || 'Snapshot').slice(0, 80),
    transform: { x: Math.round(opts.at?.x || 0), y: Math.round(opts.at?.y || 0), width: Math.max(1, Math.round(Math.min(page.width, 4000))), height: Math.max(1, Math.round(Math.min(page.height, 20000))) },
    style: { fills: [{ type: 'solid', color: page.background || '#ffffff', opacity: 1 }], cornerRadius: 0 }
  });
  root.clipContent = true;
  root.childIds = [];
  nodes.push(root);
  // Page coordinates of each box's layer, by box index; -1 is the page.
  const placed = new Map([[-1, { node: root, x: 0, y: 0 }]]);
  const rel = (b, parent) => ({
    x: Math.round((b.x - parent.x) * 10) / 10, y: Math.round((b.y - parent.y) * 10) / 10,
    width: Math.max(1, Math.round(b.w * 10) / 10), height: Math.max(1, Math.round(b.h * 10) / 10),
    ...(b.rotation ? { rotation: b.rotation } : {})
  });
  const attach = (node, parent) => {
    node.parentId = parent.node.id;
    node.childIds = node.childIds || [];
    parent.node.childIds.push(node.id);
    nodes.push(node);
  };
  let rasterMissing = 0;

  for (const b of page.boxes) {
    const parent = placed.get(b.p) || placed.get(-1);
    const opacity = Number.isFinite(b.opacity) ? b.opacity : 1;
    if (b.kind === 'frame') {
      const node = createNode('frame', {
        name: b.name || 'Frame', transform: rel(b, parent), opacity,
        style: {
          fills: (b.fills || []).map(f => f.type === 'image' ? { ...f, url: proxiedAssetUrl(f.url) } : f),
          strokes: b.stroke ? [{ type: 'solid', color: b.stroke.color, width: b.stroke.width, opacity: 1, align: 'inside', ...(b.stroke.style === 'dashed' || b.stroke.style === 'dotted' ? { style: 'dashed', dashPattern: b.stroke.style === 'dotted' ? [b.stroke.width, b.stroke.width] : [b.stroke.width * 3, b.stroke.width * 2] } : {}) }] : [],
          cornerRadius: b.radius || 0,
          shadows: b.shadows || []
        }
      });
      node.semanticTag = b.tag;
      node.clipContent = !!b.clip;
      attach(node, parent);
      placed.set(b.i, { node, x: b.x, y: b.y });
    } else if (b.kind === 'text') {
      const t = b.text;
      const node = createNode('text', {
        name: (t.content || 'Text').slice(0, 40), transform: rel(b, parent), opacity, style: { fills: [] },
        text: {
          content: t.content, fontSize: t.fontSize, fontWeight: t.fontWeight, fontFamily: t.fontFamily, color: t.color,
          lineHeight: t.lineHeight, letterSpacing: t.letterSpacing, textAlign: t.textAlign,
          ...(t.fontStyle ? { fontStyle: t.fontStyle } : {}),
          ...(t.textDecoration ? { textDecoration: t.textDecoration } : {}),
          ...(t.textCase ? { textCase: t.textCase } : {}),
          // The browser's line breaks are already in the text as line breaks, so the canvas, which
          // measures a hair differently (no optical sizing, other hinting), never breaks a line again.
          autoResize: 'width',
          // Drawn no wider than the browser drew it (fonts there may use optical sizing the canvas lacks).
          fitWidth: true
        }
      });
      const slack = 2;
      node.transform.width += slack;
      if (t.textAlign === 'center') node.transform.x -= slack / 2;
      else if (t.textAlign === 'right') node.transform.x -= slack;
      attach(node, parent);
    } else if (b.kind === 'image' || (b.kind === 'raster' && b.image?.url)) {
      const node = createNode('rectangle', {
        name: b.name || 'Image', transform: rel(b, parent), opacity,
        style: { fills: [{ type: 'image', url: proxiedAssetUrl(b.image.url), scaleMode: 'fill', opacity: 1 }], cornerRadius: b.radius || 0 }
      });
      attach(node, parent);
    } else if (b.kind === 'raster') {
      rasterMissing++;
      const node = createNode('rectangle', {
        name: `${b.name || 'Content'} (not captured)`, transform: rel(b, parent), opacity,
        style: { fills: [{ type: 'solid', color: 'rgba(148,163,184,0.25)', opacity: 1 }], strokes: [{ type: 'solid', color: 'rgba(148,163,184,0.6)', width: 1, opacity: 1, style: 'dashed', dashPattern: [4, 3] }], cornerRadius: 4 }
      });
      attach(node, parent);
    } else if (b.kind === 'svg') {
      const t = rel(b, parent);
      // Transforms, masks, clips, filters, gradients, even-odd holes and lab/oklch colors are drawn exactly as a picture of the SVG.
      const complex = /\stransform=|fill-rule[=:]\s*"?evenodd|\b(ok)?l(ab|ch)\(|\bcolor\(|<(mask|clipPath|filter|linearGradient|radialGradient|pattern|text|image|foreignObject)\b/i.test(b.svg);
      try {
        if (complex) throw new Error('kept as a picture');
        const out = svgToLayers(b.svg, { at: { x: t.x, y: t.y }, size: { width: t.width, height: t.height }, name: b.name || 'Icon' });
        const [svgRoot, ...rest] = out.nodes;
        const keep = svgRoot.childIds;
        svgRoot.opacity = opacity;
        if (t.rotation) svgRoot.transform.rotation = t.rotation;
        attach(svgRoot, parent);
        svgRoot.childIds = keep;
        nodes.push(...rest);
      } catch {
        // Kept as a picture of the SVG when its shapes cannot be read.
        const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(b.svg)}`;
        attach(createNode('rectangle', { name: b.name || 'Icon', transform: t, opacity, style: { fills: [{ type: 'image', url, scaleMode: 'fill', opacity: 1 }] } }), parent);
      }
    }
  }

  if (opts.fitContent) {
    // A pasted fragment: the frame hugs what is in it.
    let maxR = 0, maxB = 0;
    for (const id of root.childIds) {
      const n = nodes.find(x => x.id === id);
      maxR = Math.max(maxR, n.transform.x + n.transform.width);
      maxB = Math.max(maxB, n.transform.y + n.transform.height);
    }
    if (maxR > 0) root.transform.width = Math.min(root.transform.width, Math.ceil(maxR + 16));
    if (maxB > 0) root.transform.height = Math.min(root.transform.height, Math.ceil(maxB + 16));
  }
  if (rasterMissing) warnings.push(`${rasterMissing} embedded item${rasterMissing === 1 ? '' : 's'} (video, map or icon font) could not be captured here; snapshot the URL to capture them.`);
  return { nodes, rootIds: [root.id], warnings };
}

/**
 * HTML → layers. Browser only. The HTML is laid out without its scripts in a
 * hidden iframe, then read the same way as a live page (snapshot_extract.js).
 * @param {string} html
 * @param {object} opts { at: {x,y} canvas position for the root, width, baseUrl, name, keepWidth }
 */
export async function htmlToLayers(html, opts = {}) {
  const width = opts.width || SNAPSHOT_LIMITS.width;
  const { iframe, doc } = await layoutHtml(html, { width, baseUrl: opts.baseUrl });
  try {
    if (!doc?.body) return { nodes: [], rootIds: [], warnings: ['The HTML could not be laid out.'], fonts: [] };
    const page = extractPage({ doc, maxBoxes: SNAPSHOT_LIMITS.maxNodes, materializePseudo: true });
    const out = boxesToLayers(page, { at: opts.at, name: opts.name || page.title, fitContent: !opts.keepWidth });
    return { ...out, fonts: page.fonts };
  } finally {
    iframe.remove();
  }
}
