/**
 * Reads a laid-out web page into a flat list of boxes: everything the page
 * shows, at the position and size the browser drew it, with the styles a
 * canvas layer can reproduce.
 *
 * `extractPage` is self-contained (no imports, no outside variables) so it can
 * run in two places:
 *   - in a real browser on the server (Playwright's page.evaluate), after the
 *     page's own scripts ran: see importer/snapshot_render.js;
 *   - in the app, on HTML laid out in a hidden iframe: see html_snapshot.js.
 * html_snapshot.js `boxesToLayers` turns the result into DesignForge layers.
 *
 * Result: { title, width, height, background, boxes, fonts, warnings }
 *   box: { i, p, kind: 'frame'|'text'|'image'|'svg'|'raster', name, tag,
 *          x, y, w, h (page pixels), rotation, opacity,
 *          fills[], stroke, radius, shadows[], clip,
 *          text?: {...}, image?: { url }, svg?: markup }
 *   p is the parent box's index, or -1 for the page. Parents come before
 *   children; siblings are in paint order (later paints on top).
 *
 * @param {{ doc?: Document, maxBoxes?: number, materializePseudo?: boolean }} [options]
 */
export function extractPage(options = {}) {
  const doc = options.doc || document;
  const win = doc.defaultView || window;
  const maxBoxes = options.maxBoxes || 3000;
  const warnings = [];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE', 'BR', 'WBR', 'SOURCE', 'TRACK', 'MAP', 'AREA', 'DIALOG']);
  const STRUCTURAL = new Set(['HEADER', 'NAV', 'MAIN', 'SECTION', 'ARTICLE', 'ASIDE', 'FOOTER', 'FORM', 'UL', 'OL', 'TABLE', 'BUTTON', 'A', 'LI', 'FIGURE']);
  const MEDIA = new Set(['IMG', 'PICTURE', 'VIDEO', 'CANVAS', 'IFRAME', 'EMBED', 'OBJECT', 'INPUT', 'TEXTAREA', 'SELECT', 'svg', 'SVG']);
  const px = v => parseFloat(v) || 0;
  const round = v => Math.round(v * 100) / 100;
  const transparent = c => !c || c === 'transparent' || /^rgba\([^)]*,\s*0\s*\)$/.test(c.replace(/\s+/g, ' ')) || /\/\s*0(\.0+)?\s*\)$/.test(c);
  const scrollX = win.scrollX || 0;
  const scrollY = win.scrollY || 0;
  const boxes = [];
  const fonts = new Map();
  let full = false;

  // The text of a `content` value: strings, plus counter() read as the element's place among
  // its like siblings (line numbers, numbered steps), which is how pages almost always use them.
  const contentText = (content, el) => {
    const tokens = content.match(/"(?:[^"\\]|\\.)*"|counters?\([^)]*\)|attr\([^)]*\)/g);
    if (!tokens || tokens.join(' ').length < content.replace(/\s+/g, ' ').trim().length - 4) return null;
    let out = '';
    for (const tok of tokens) {
      if (tok[0] === '"') out += tok.slice(1, -1).replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\(.)/g, '$1');
      else if (/^attr/.test(tok)) out += el.getAttribute(tok.slice(5, -1).trim()) || '';
      else {
        let n = 1;
        for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === el.tagName) n++;
        const style = (/,\s*([a-z-]+)\s*\)$/.exec(tok) || [])[1] || 'decimal';
        out += style === 'decimal-leading-zero' ? String(n).padStart(2, '0')
          : style === 'lower-alpha' || style === 'lower-latin' ? String.fromCharCode(96 + ((n - 1) % 26) + 1)
            : style === 'upper-alpha' || style === 'upper-latin' ? String.fromCharCode(64 + ((n - 1) % 26) + 1)
              : style === 'none' ? '' : String(n);
      }
    }
    return out;
  };

  // ---- ::before / ::after become real elements, so they can be measured.
  if (options.materializePseudo !== false) {
    const marker = 'data-df-pseudo';
    let made = 0;
    for (const el of doc.body ? doc.body.querySelectorAll('*') : []) {
      if (made > 1500) break;
      if (SKIP.has(el.tagName) || MEDIA.has(el.tagName) || el.closest('svg')) continue;
      for (const which of ['before', 'after']) {
        const cs = win.getComputedStyle(el, `::${which}`);
        const content = cs.content;
        if (!content || content === 'none' || content === 'normal' || cs.display === 'none') continue;
        const span = doc.createElement('span');
        span.setAttribute(marker, which);
        for (let k = 0; k < cs.length; k++) {
          const prop = cs[k];
          if (prop === 'content') continue;
          span.style.setProperty(prop, cs.getPropertyValue(prop));
        }
        const img = /^url\((["']?)(.*?)\1\)$/.exec(content);
        const text = img ? null : contentText(content, el);
        if (text !== null) {
          span.textContent = text;
          // Icon fonts draw glyphs from the private use area; the canvas cannot, so they are captured as pictures.
          if (/[\uE000-\uF8FF]/.test(span.textContent)) span.setAttribute('data-df-icon', '');
        }
        else if (img) { const im = doc.createElement('img'); im.src = img[2]; im.alt = ''; span.appendChild(im); }
        if (which === 'before') el.insertBefore(span, el.firstChild); else el.appendChild(span);
        el.setAttribute(`data-df-has-${which}`, '');
        made++;
      }
    }
    if (made) {
      const style = doc.createElement('style');
      style.textContent = '[data-df-has-before]::before{content:none!important}[data-df-has-after]::after{content:none!important}';
      (doc.head || doc.documentElement).appendChild(style);
    }
  }

  // ---- helpers ---------------------------------------------------------------
  const rectOf = (el, cs) => {
    const r = el.getBoundingClientRect();
    let rotation = 0;
    const t = cs && cs.transform;
    if (t && t !== 'none') {
      const m = /matrix\(([^)]+)\)/.exec(t);
      if (m) {
        const [a, b] = m[1].split(',').map(Number);
        rotation = Math.round(Math.atan2(b, a) * 180 / Math.PI * 10) / 10;
      }
    }
    if (rotation && el.offsetWidth) {
      // The bounding box of a rotated element is larger than the element: use its own size around the same centre.
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      return { x: cx - el.offsetWidth / 2 + scrollX, y: cy - el.offsetHeight / 2 + scrollY, w: el.offsetWidth, h: el.offsetHeight, rotation };
    }
    return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, rotation: 0 };
  };

  const splitTop = s => {
    const out = []; let depth = 0, cur = '';
    for (const ch of s) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };

  const COLOR_RE = /((?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\((?:[^()]|\([^()]*\))*\)|#[0-9a-f]{3,8}\b|\b[a-z]+\b)/i;
  const isColorWord = (w) => { try { return !!win.CSS?.supports?.('color', w); } catch { return false; } };
  // The first color in a stop ("oklab(0.7 0 0 / 0.5) 40%"); a bare word only when it names a color.
  const colorIn = (part) => {
    const re = new RegExp(COLOR_RE.source, 'gi');
    for (let m; (m = re.exec(part));) if (/\(|^#/.test(m[1]) || isColorWord(m[1])) return m;
    return null;
  };
  const stopsOf = (parts, angular = false) => {
    const stops = [];
    for (const part of parts) {
      const m = colorIn(part);
      if (!m) continue;
      const rest = part.replace(m[1], '');
      const pos = /(-?[\d.]+)%/.exec(rest);
      const ang = angular && /(-?[\d.]+)(deg|turn|rad|grad)/.exec(rest);
      const offset = pos ? Number(pos[1]) / 100
        : ang ? Number(ang[1]) * ({ deg: 1, turn: 360, rad: 180 / Math.PI, grad: 0.9 }[ang[2]]) / 360
          : null;
      stops.push({ color: m[1], offset });
    }
    if (stops.length < 2) return null;
    stops.forEach((s, k) => { if (s.offset === null) s.offset = k === 0 ? 0 : k === stops.length - 1 ? 1 : null; });
    // Stops without a position sit evenly between their neighbours, as in CSS.
    for (let k = 1; k < stops.length - 1; k++) {
      if (stops[k].offset !== null) continue;
      let j = k; while (stops[j].offset === null) j++;
      const a = stops[k - 1].offset, b = stops[j].offset;
      for (let q = k; q < j; q++) stops[q].offset = a + (b - a) * (q - k + 1) / (j - k + 1);
    }
    return stops.map(s => ({ color: s.color, offset: Math.max(0, Math.min(1, s.offset)) }));
  };

  const lengthOf = (v, total) => /%$/.test(v) ? parseFloat(v) / 100 * total : parseFloat(v) || 0;
  // A CSS <position> ("at 30% 100%", "at left top", "at 20px"): the point in px inside a w×h box.
  const positionOf = (at, w, h) => {
    let words = (at || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    // Vertical keyword first ("top left", "bottom 20%") → swap to horizontal, vertical.
    if (/^(top|bottom)$/.test(words[0]) && (words.length === 1 || /^(left|right|center)$/.test(words[1]) || words.length === 2)) words = words.length === 1 ? ['center', words[0]] : [words[1], words[0]];
    const F = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };
    const val = (v, total) => v === undefined ? total / 2 : v in F ? F[v] * total : lengthOf(v, total);
    return { x: val(words[0], w), y: val(words[1], h) };
  };

  // "in oklab", "in oklch longer hue": the color space to blend in (the canvas blends in sRGB).
  const cleanHead = (parts) => {
    // A color stop never holds the word "in", so a first part that does is the gradient's head.
    if (!parts[0] || !/(^|\s)in\s+[a-z]/i.test(parts[0])) return parts;
    const head = parts[0].replace(/\bin\s+[a-z-]+(\s+[a-z]+\s+hue)?/i, '').trim();
    return head ? [head, ...parts.slice(1)] : parts.slice(1);
  };

  const gradientOf = (layer, w, h) => {
    const lin = /^(repeating-)?linear-gradient\((.*)\)$/s.exec(layer);
    if (lin) {
      const parts = cleanHead(splitTop(lin[2]));
      let angle = 180;
      const first = parts[0];
      const deg = /^(-?[\d.]+)(deg|turn|rad)$/.exec(first);
      if (deg) { angle = Number(deg[1]) * (deg[2] === 'turn' ? 360 : deg[2] === 'rad' ? 180 / Math.PI : 1); parts.shift(); }
      else if (/^to /.test(first)) {
        const d = first.slice(3);
        angle = { top: 0, right: 90, bottom: 180, left: 270, 'top right': 45, 'right top': 45, 'bottom right': 135, 'right bottom': 135, 'bottom left': 225, 'left bottom': 225, 'top left': 315, 'left top': 315 }[d] ?? 180;
        parts.shift();
      }
      const stops = stopsOf(parts);
      if (!stops) return null;
      const a = angle * Math.PI / 180;
      const dx = Math.sin(a), dy = -Math.cos(a);
      const len = Math.abs(w * dx) + Math.abs(h * dy);
      const cx = w / 2, cy = h / 2;
      const from = { x: (cx - dx * len / 2) / (w || 1), y: (cy - dy * len / 2) / (h || 1) };
      const to = { x: (cx + dx * len / 2) / (w || 1), y: (cy + dy * len / 2) / (h || 1) };
      return { type: 'linear-gradient', from, to, stops, opacity: 1 };
    }
    const rad = /^(repeating-)?radial-gradient\((.*)\)$/s.exec(layer);
    if (rad) {
      const parts = cleanHead(splitTop(rad[2]));
      let shape = '';
      if (parts[0] && !colorIn(parts[0]) && /(circle|ellipse|at |closest|farthest|%|px)/.test(parts[0])) shape = parts.shift();
      const stops = stopsOf(parts);
      if (!stops) return null;
      const [size, at] = shape.split(/\bat\b/);
      const c = positionOf(at, w, h);
      const l = c.x, r = w - c.x, t = c.y, bt = h - c.y;
      const circle = /circle/.test(size) || (/\d/.test(size) && size.trim().split(/\s+/).filter(v => /\d/.test(v)).length === 1 && !/ellipse/.test(size));
      const lengths = (size || '').trim().split(/\s+/).filter(v => /^-?[\d.]+(px|%)$/.test(v));
      let rx, ry;
      if (lengths.length) {
        rx = lengthOf(lengths[0], w); ry = lengths[1] ? lengthOf(lengths[1], h) : rx;
      } else {
        const ext = /closest-side|farthest-side|closest-corner/.exec(size || '')?.[0] || 'farthest-corner';
        const sx = ext.startsWith('closest') ? Math.min(l, r) : Math.max(l, r);
        const sy = ext.startsWith('closest') ? Math.min(t, bt) : Math.max(t, bt);
        if (circle) {
          rx = ry = ext.endsWith('side') ? (ext.startsWith('closest') ? Math.min(sx, sy) : Math.max(sx, sy)) : Math.hypot(sx, sy);
        } else if (ext.endsWith('side')) { rx = sx; ry = sy; }
        else { rx = sx * Math.SQRT2; ry = sy * Math.SQRT2; }
      }
      return { type: 'radial-gradient', stops, center: { x: c.x / (w || 1), y: c.y / (h || 1) }, radius: { x: Math.max(0.001, rx / (w || 1)), y: Math.max(0.001, ry / (h || 1)) }, opacity: 1 };
    }
    const con = /^(repeating-)?conic-gradient\((.*)\)$/s.exec(layer);
    if (con) {
      const parts = cleanHead(splitTop(con[2]));
      let head = '';
      if (parts[0] && /^(from|at)/.test(parts[0])) head = parts.shift();
      const stops = stopsOf(parts, true);
      if (!stops) return null;
      const from = /from\s+(-?[\d.]+)(deg|turn|rad)?/.exec(head);
      const angle = from ? Number(from[1]) * ({ deg: 1, turn: 360, rad: 180 / Math.PI }[from[2] || 'deg']) : 0;
      const c = positionOf(head.split(/\bat\b/)[1], w, h);
      return { type: 'conic-gradient', stops, angle, center: { x: c.x / (w || 1), y: c.y / (h || 1) }, opacity: 1 };
    }
    return null;
  };

  const naturalSize = (url) => {
    const im = new win.Image();
    im.src = url;
    return im.complete && im.naturalWidth ? { w: im.naturalWidth, h: im.naturalHeight } : null;
  };

  /** Where an image of natural size n is drawn in box b for a CSS fit and position. */
  const fitRect = (n, b, fit, position, explicit) => {
    let w = b.w, h = b.h;
    if (n) {
      if (explicit) { w = explicit.w ?? (explicit.h ? n.w * explicit.h / n.h : n.w); h = explicit.h ?? (explicit.w ? n.h * explicit.w / n.w : n.h); }
      else if (fit === 'cover' || fit === 'contain' || fit === 'scale-down') {
        const s = fit === 'cover' ? Math.max(b.w / n.w, b.h / n.h) : Math.min(b.w / n.w, b.h / n.h, fit === 'scale-down' ? 1 : Infinity);
        w = n.w * s; h = n.h * s;
      } else if (fit === 'none' || fit === 'auto') { w = n.w; h = n.h; }
    }
    const [px0, py0] = String(position || '50% 50%').split(/\s+/);
    const at = (v, free) => /%$/.test(v) ? free * parseFloat(v) / 100 : /px$/.test(v) ? parseFloat(v) : { left: 0, top: 0, center: free / 2, right: free, bottom: free }[v] ?? free / 2;
    return { x: b.x + at(px0 || '50%', b.w - w), y: b.y + at(py0 || px0 || '50%', b.h - h), w, h };
  };

  const shadowsOf = (cs) => {
    const raw = cs.boxShadow;
    if (!raw || raw === 'none') return [];
    return splitTop(raw).map(part => {
      if (/inset/.test(part)) return null;
      const color = (colorIn(part) || ['rgba(0,0,0,0.25)'])[0];
      const nums = part.replace(color, '').match(/-?[\d.]+px|\b0\b/g)?.map(px) || [];
      return { type: 'drop-shadow', color, x: nums[0] || 0, y: nums[1] || 0, blur: nums[2] || 0, spread: nums[3] || 0 };
    }).filter(s => s && !transparent(s.color));
  };

  /** An inset shadow with no blur or offset: drawn like an inside border. */
  const insetRing = (cs) => {
    if (!/inset/.test(cs.boxShadow || '')) return null;
    for (const part of splitTop(cs.boxShadow)) {
      if (!/inset/.test(part)) continue;
      const color = (colorIn(part.replace('inset', '')) || [])[0];
      const nums = part.replace('inset', '').replace(color || '', '').match(/-?[\d.]+px|\b0\b/g)?.map(px) || [];
      if (color && !transparent(color) && !nums[0] && !nums[1] && !nums[2] && nums[3] > 0) return { color, spread: nums[3], blur: 0, x: 0, y: 0 };
    }
    return null;
  };

  const radiusOf = (cs, w, h) => {
    const cap = Math.min(w, h) / 2;
    const r = ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map(k => {
      const v = cs[k];
      return Math.min(cap, /%/.test(v) ? Math.min(w, h) * parseFloat(v) / 100 : px(v));
    });
    if (r.every(v => v === r[0])) return round(r[0]);
    return { topLeft: round(r[0]), topRight: round(r[1]), bottomRight: round(r[2]), bottomLeft: round(r[3]) };
  };

  const fontKey = cs => `${cs.fontFamily}|${cs.fontSize}|${cs.fontWeight}|${cs.fontStyle}|${cs.color}|${cs.textDecorationLine}|${cs.textTransform}|${cs.letterSpacing}`;
  const firstFamily = stack => String(stack || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
  const textStyle = (cs) => {
    const size = px(cs.fontSize) || 16;
    const lh = cs.lineHeight === 'normal' ? 1.2 : px(cs.lineHeight) / size;
    const family = firstFamily(cs.fontFamily);
    const weight = String(cs.fontWeight || '400');
    if (family) { const set = fonts.get(family) || new Set(); set.add(weight); fonts.set(family, set); }
    return {
      fontSize: round(size), fontWeight: weight, fontFamily: family || 'Inter', fontStyle: cs.fontStyle === 'italic' ? 'italic' : undefined,
      color: cs.color, lineHeight: round(lh),
      letterSpacing: cs.letterSpacing === 'normal' ? 0 : round(px(cs.letterSpacing)),
      textAlign: ['center', 'right', 'justify'].includes(cs.textAlign) ? (cs.textAlign === 'justify' ? 'left' : cs.textAlign) : (cs.textAlign === 'end' ? 'right' : 'left'),
      textDecoration: cs.textDecorationLine && cs.textDecorationLine !== 'none' ? cs.textDecorationLine : undefined,
      textCase: cs.textTransform === 'uppercase' ? 'upper' : cs.textTransform === 'lowercase' ? 'lower' : cs.textTransform === 'capitalize' ? 'title' : undefined,
      textShadow: cs.textShadow && cs.textShadow !== 'none' ? cs.textShadow : undefined
    };
  };

  const nameOf = (el) => {
    const label = el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title'));
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '';
    return String(label || el.id || cls || el.tagName.toLowerCase()).slice(0, 48);
  };

  const push = (box) => {
    if (boxes.length >= maxBoxes) { full = true; return -1; }
    box.i = boxes.length;
    boxes.push(box);
    return box.i;
  };

  // Paint order among siblings: negative z-index, then in-flow boxes, then
  // positioned boxes by z-index (DOM order breaks ties), as browsers do.
  const paintKey = (cs) => {
    if (cs.position === 'static') return 0;
    const z = cs.zIndex === 'auto' ? 0 : Number(cs.zIndex) || 0;
    return z < 0 ? -1 + z / 1e6 : 1 + z / 1e6;
  };
  const TEXT_PROPS = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'color', 'lineHeight', 'letterSpacing', 'textAlign', 'textDecorationLine', 'textTransform', 'textShadow'];
  /** The text properties of a computed style, with some replaced. */
  const pick = (cs, over = {}) => { const o = {}; for (const k of TEXT_PROPS) o[k] = cs[k]; return Object.assign(o, over); };

  const SPACE = /^\s*$/;
  const isPlainInline = (el) => {
    if (el.nodeType !== 1 || SKIP.has(el.tagName) || MEDIA.has(el.tagName)) return el.nodeType !== 1 ? true : false;
    const cs = win.getComputedStyle(el);
    if (cs.display !== 'inline' || el.hasAttribute('data-df-icon') || el.hasAttribute('data-df-pseudo') && !el.textContent.trim()) return false;
    if (!transparent(cs.backgroundColor) || (cs.backgroundImage && cs.backgroundImage !== 'none')) return false;
    if (px(cs.borderTopWidth) || px(cs.borderBottomWidth) || px(cs.borderLeftWidth) || px(cs.borderRightWidth)) return false;
    if (px(cs.paddingLeft) || px(cs.paddingRight)) return false;
    for (const c of el.childNodes) if (c.nodeType === 1 && !isPlainInline(c)) return false;
    return true;
  };

  /** Text nodes inside a run of plain inline content, with the element whose style they use. */
  const textNodesOf = (nodes) => {
    const out = [];
    const visit = (n) => {
      if (n.nodeType === 3) { if (!SPACE.test(n.textContent)) out.push(n); return; }
      if (n.nodeType === 1) {
        const cs = win.getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        for (const c of n.childNodes) visit(c);
      }
    };
    nodes.forEach(visit);
    return out;
  };

  const textBox = (content, rect, cs, parent, wrap) => push({
    p: parent, kind: 'text', name: content.slice(0, 48), tag: '#text',
    x: rect.left + scrollX, y: rect.top + scrollY, w: rect.width, h: rect.height, rotation: 0,
    opacity: 1, text: { content, wrap, ...textStyle(cs) }
  });

  /** The pieces of a text node, one per line the browser drew it on. */
  const lineSegments = (t, range) => {
    const str = t.textContent;
    const segs = [];
    let line = null;
    const flush = () => { if (line) segs.push(line); line = null; };
    for (const m of str.matchAll(/\S+\s*/g)) {
      range.setStart(t, m.index);
      range.setEnd(t, m.index + m[0].trimEnd().length);
      const r = range.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if (line && Math.abs(r.top - line.t) > Math.max(2, r.height / 2)) flush();
      if (!line) line = { node: t, text: m[0], l: r.left, t: r.top, r: r.right, b: r.bottom };
      else { line.text += m[0]; line.l = Math.min(line.l, r.left); line.r = Math.max(line.r, r.right); line.b = Math.max(line.b, r.bottom); line.t = Math.min(line.t, r.top); }
    }
    flush();
    return segs;
  };

  /**
   * One run of inline content. All one style and laid out as a block: one text
   * layer, with the browser's own line breaks. Otherwise (a link or bold word
   * in a sentence, text flowing around a chip): one layer per piece per line,
   * each where the browser drew it.
   */
  const emitInline = (nodes, parent, hostCs) => {
    const texts = textNodesOf(nodes);
    if (!texts.length) return;
    const styleEl = t => t.parentElement;
    const keys = new Set(texts.map(t => fontKey(win.getComputedStyle(styleEl(t)))));
    const range = doc.createRange();
    const segs = texts.flatMap(t => lineSegments(t, range));
    if (!segs.length) return;
    if (keys.size === 1) {
      // Pieces on the same line join up (one style, several text nodes).
      const lines = [];
      for (const s of segs) {
        const last = lines[lines.length - 1];
        if (last && Math.abs(s.t - last.t) <= Math.max(2, (s.b - s.t) / 2)) { last.text += s.text; last.l = Math.min(last.l, s.l); last.r = Math.max(last.r, s.r); last.b = Math.max(last.b, s.b); }
        else lines.push({ ...s });
      }
      const cs = win.getComputedStyle(styleEl(texts[0]));
      const align = hostCs.textAlign;
      const edge = l => align === 'center' ? (l.l + l.r) / 2 : align === 'right' || align === 'end' ? l.r : l.l;
      const aligned = lines.every(l => Math.abs(edge(l) - edge(lines[0])) <= 3);
      if (lines.length === 1 || aligned) {
        const box = { left: Math.min(...lines.map(l => l.l)), top: lines[0].t, right: Math.max(...lines.map(l => l.r)), bottom: lines[lines.length - 1].b };
        const content = lines.map(l => l.text.replace(/\s+/g, ' ').trim()).join('\n');
        textBox(content, { left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top }, pick(cs, { textAlign: align }), parent, lines.length > 1);
        return;
      }
      for (const l of lines) textBox(l.text.replace(/\s+/g, ' ').trim(), { left: l.l, top: l.t, width: l.r - l.l, height: l.b - l.t }, pick(cs, { textAlign: 'left' }), parent, false);
      return;
    }
    for (const s of segs) {
      const content = s.text.replace(/\s+/g, ' ').trim();
      if (content) textBox(content, { left: s.l, top: s.t, width: s.r - s.l, height: s.b - s.t }, pick(win.getComputedStyle(styleEl(s.node)), { textAlign: 'left' }), parent, false);
    }
  };

  const borderOf = (cs) => {
    const sides = ['Top', 'Right', 'Bottom', 'Left'].map(s => ({
      w: cs[`border${s}Style`] === 'none' || cs[`border${s}Style`] === 'hidden' ? 0 : px(cs[`border${s}Width`]),
      color: cs[`border${s}Color`], style: cs[`border${s}Style`]
    }));
    const visible = sides.map(s => s.w > 0 && !transparent(s.color));
    if (!visible.some(Boolean)) return null;
    const same = sides.every((s, k) => visible[k] && s.w === sides[0].w && s.color === sides[0].color);
    return { sides, visible, same };
  };

  const backgroundFills = (cs, b, parentForImages) => {
    const fills = [];
    const extra = []; // image layers drawn as child boxes (they need their own size and position)
    if (!transparent(cs.backgroundColor)) fills.push({ type: 'solid', color: cs.backgroundColor, opacity: 1 });
    const bg = cs.backgroundImage;
    if (bg && bg !== 'none') {
      const layers = splitTop(bg);
      const sizes = splitTop(cs.backgroundSize || 'auto');
      const positions = splitTop(cs.backgroundPosition || '0% 0%');
      // CSS lists the top layer first; layers are drawn bottom-up.
      for (let k = layers.length - 1; k >= 0; k--) {
        const layer = layers[k];
        const url = /^url\((["']?)(.*?)\1\)$/.exec(layer);
        if (url) {
          const size = sizes[k] || sizes[0] || 'auto';
          const n = naturalSize(url[2]);
          let explicit = null, fit = 'auto';
          if (size === 'cover' || size === 'contain') fit = size;
          else if (size !== 'auto' && size !== 'auto auto') {
            const [sw, sh] = size.split(/\s+/);
            const val = (v, total) => !v || v === 'auto' ? undefined : /%$/.test(v) ? total * parseFloat(v) / 100 : px(v);
            explicit = { w: val(sw, b.w), h: val(sh, b.h) };
          }
          extra.push({ url: url[2], rect: fitRect(n, b, fit, positions[k] || positions[0], explicit) });
        } else {
          const g = gradientOf(layer, b.w, b.h);
          if (g) fills.push(g);
        }
      }
    }
    return { fills, extra };
  };

  const imageBox = (url, rect, parent, name, radius) => push({
    p: parent, kind: 'image', name, tag: 'img', x: rect.x, y: rect.y, w: rect.w, h: rect.h, rotation: 0, opacity: 1,
    image: { url }, radius: radius || 0
  });

  const svgMarkup = (el, cs, b) => {
    const clone = el.cloneNode(true);
    // Icon sprites: <use href="#icon"> points at a <symbol> elsewhere in the page.
    for (const use of [...clone.querySelectorAll('use')]) {
      const ref = use.getAttribute('href') || use.getAttribute('xlink:href') || '';
      if (!ref.startsWith('#')) continue;
      const target = doc.getElementById(ref.slice(1));
      if (!target) continue;
      const inner = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const a of ['x', 'y', 'width', 'height']) if (use.getAttribute(a)) inner.setAttribute(a, use.getAttribute(a));
      if (target.getAttribute('viewBox')) inner.setAttribute('viewBox', target.getAttribute('viewBox'));
      for (const c of target.childNodes) inner.appendChild(c.cloneNode(true));
      use.replaceWith(inner);
    }
    if (!clone.getAttribute('viewBox')) clone.setAttribute('viewBox', `0 0 ${b.w} ${b.h}`);
    clone.setAttribute('width', String(b.w));
    clone.setAttribute('height', String(b.h));
    // Computed fill and stroke, so CSS-coloured icons keep their colour outside the page.
    const src = [el, ...el.querySelectorAll('*')];
    const dst = [clone, ...clone.querySelectorAll('*')];
    if (src.length === dst.length) {
      src.forEach((s, k) => {
        if (!(s instanceof win.SVGElement)) return;
        const scs = win.getComputedStyle(s);
        const d = dst[k];
        if (!d.getAttribute('fill') && scs.fill) d.setAttribute('fill', scs.fill);
        if (!d.getAttribute('stroke') && scs.stroke && scs.stroke !== 'none') d.setAttribute('stroke', scs.stroke);
        if (!d.getAttribute('stroke-width') && scs.strokeWidth && scs.stroke !== 'none') d.setAttribute('stroke-width', scs.strokeWidth);
      });
    }
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return new win.XMLSerializer().serializeToString(clone).replace(/currentColor/g, cs.color);
  };

  // ---- the walk ----------------------------------------------------------------
  const walk = (el, parent, parentClip) => {
    if (full || SKIP.has(el.tagName)) return;
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) === 0) return;
    if (cs.display === 'contents') { for (const c of orderedKids(el)) walkNode(c, parent, parentClip, cs); return; }
    const b = rectOf(el, cs);
    const tag = el.tagName;
    const opacity = Number(cs.opacity ?? 1);
    const visibleSize = b.w >= 0.5 && b.h >= 0.5;
    // Text for screen readers only (sr-only, visually-hidden): clipped away or a 1px box that hides its overflow.
    const clippedAway = /^rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)$/.test(cs.clip) && /absolute|fixed/.test(cs.position);
    const insetAway = /^inset\(50%/.test(cs.clipPath);
    const tinyHidden = cs.overflow !== 'visible' && b.w <= 1.5 && b.h <= 1.5;
    if (clippedAway || insetAway || tinyHidden) return;

    if (tag === 'IMG' || tag === 'PICTURE' || tag === 'VIDEO') {
      const img = tag === 'PICTURE' ? el.querySelector('img') : el;
      const url = img && (img.currentSrc || img.src || img.poster);
      if (!visibleSize) return;
      if (!url) { if (tag === 'VIDEO') push({ p: parent, kind: 'raster', name: 'Video', tag: 'video', ...b, opacity }); return; }
      // An image that failed to load (blocked, missing) shows nothing worth copying.
      if (tag !== 'VIDEO' && img.complete && !img.naturalWidth) return;
      const n = img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null;
      const fit = cs.objectFit || 'fill';
      const radius = radiusOf(cs, b.w, b.h);
      if (fit === 'fill' || !n) { const k = imageBox(url, b, parent, nameOf(img), radius); if (k >= 0) { boxes[k].opacity = opacity; boxes[k].rotation = b.rotation; } return; }
      // Cropped or letterboxed: a clipping frame holds the image at its drawn size.
      const frame = push({ p: parent, kind: 'frame', name: nameOf(img), tag: 'img', ...b, opacity, fills: [], radius, clip: true });
      if (frame < 0) return;
      imageBox(url, fitRect(n, b, fit, cs.objectPosition), frame, 'Image', 0);
      return;
    }
    if (tag === 'svg' || tag === 'SVG') {
      if (!visibleSize) return;
      try { push({ p: parent, kind: 'svg', name: nameOf(el) === 'svg' ? 'Icon' : nameOf(el), tag: 'svg', ...b, opacity, svg: svgMarkup(el, cs, b) }); }
      catch { warnings.push('An inline SVG could not be read.'); }
      return;
    }
    if (el.hasAttribute('data-df-icon')) {
      if (visibleSize) push({ p: parent, kind: 'raster', name: 'Icon', tag: 'icon', ...b, opacity });
      return;
    }
    if (tag === 'CANVAS' || tag === 'IFRAME' || tag === 'EMBED' || tag === 'OBJECT') {
      if (!visibleSize) return;
      let url = null;
      if (tag === 'CANVAS') { try { url = el.toDataURL('image/png'); } catch { url = null; } }
      push(url ? { p: parent, kind: 'image', name: nameOf(el), tag: 'canvas', ...b, opacity, image: { url } }
        : { p: parent, kind: 'raster', name: tag === 'IFRAME' ? 'Embedded page' : nameOf(el), tag: tag.toLowerCase(), ...b, opacity });
      return;
    }

    let border = borderOf(cs);
    let shadows = shadowsOf(cs);
    // A sharp shadow with only a spread is an outline (Tailwind's ring, focus rings).
    const ring = shadows.find(sh => !sh.blur && !sh.x && !sh.y && sh.spread > 0) || insetRing(cs);
    if (ring && !border) {
      const side = { w: ring.spread, color: ring.color, style: 'solid' };
      border = { sides: [side, side, side, side], visible: [true, true, true, true], same: true };
    }
    shadows = shadows.filter(sh => sh !== ring && (sh.blur || sh.x || sh.y));
    const { fills, extra } = backgroundFills(cs, b);
    const clip = cs.overflow !== 'visible' || cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || (cs.clipPath && cs.clipPath !== 'none');
    const isField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (isField && (el.type === 'hidden' || !visibleSize)) return;
    const visual = fills.length > 0 || extra.length > 0 || !!border || shadows.length > 0;
    const kids = orderedKids(el);
    const hasElementKids = kids.some(k => k.nodeType === 1);
    const makeFrame = visibleSize && (visual || isField || (clip && hasElementKids) || (STRUCTURAL.has(tag) && hasElementKids) || (/flex|grid/.test(cs.display) && kids.length > 1) || b.rotation);

    let container = parent;
    if (makeFrame) {
      const frame = {
        p: parent, kind: 'frame', name: isField ? (el.getAttribute('placeholder') || el.name || tag.toLowerCase()) : nameOf(el), tag: tag.toLowerCase(),
        ...b, opacity, fills, radius: radiusOf(cs, b.w, b.h), shadows, clip: !!clip
      };
      if (border && border.same) frame.stroke = { color: border.sides[0].color, width: border.sides[0].w, style: border.sides[0].style };
      const k = push(frame);
      if (k < 0) return;
      container = k;
      if (extra.length) {
        // Background pictures are cut to the box, but the box's children are not: when the box does
        // not clip, the pictures sit in a clipping frame of their own, behind the children.
        let holder = k;
        if (!clip) holder = push({ p: k, kind: 'frame', name: 'Background', tag: 'background', ...b, rotation: 0, opacity: 1, fills: [], radius: frame.radius, shadows: [], clip: true });
        if (holder >= 0) for (const layer of extra) imageBox(layer.url, layer.rect, holder, 'Background', 0);
      }
      if (border && !border.same) {
        // Borders on some sides only (a rule under a header): thin rectangles along those edges.
        const [t, r, bo, l] = border.sides;
        const edges = [
          border.visible[0] && { x: b.x, y: b.y, w: b.w, h: t.w, c: t.color },
          border.visible[1] && { x: b.x + b.w - r.w, y: b.y, w: r.w, h: b.h, c: r.color },
          border.visible[2] && { x: b.x, y: b.y + b.h - bo.w, w: b.w, h: bo.w, c: bo.color },
          border.visible[3] && { x: b.x, y: b.y, w: l.w, h: b.h, c: l.color }
        ].filter(Boolean);
        for (const e of edges) push({ p: k, kind: 'frame', name: 'Border', tag: 'border', x: e.x, y: e.y, w: e.w, h: e.h, rotation: 0, opacity: 1, fills: [{ type: 'solid', color: e.c, opacity: 1 }], radius: 0, shadows: [], clip: false });
      }
    }

    if (isField) {
      const value = tag === 'SELECT' ? (el.selectedOptions && el.selectedOptions[0] ? el.selectedOptions[0].textContent.trim() : '') : (el.value || '');
      const shown = value || el.getAttribute('placeholder') || (el.type === 'submit' || el.type === 'button' ? el.value : '');
      if (shown && !['checkbox', 'radio', 'range', 'color', 'file'].includes(el.type)) {
        const size = px(cs.fontSize) || 16;
        const lh = cs.lineHeight === 'normal' ? size * 1.2 : px(cs.lineHeight);
        const left = b.x - scrollX + px(cs.paddingLeft) + px(cs.borderLeftWidth);
        const width = Math.max(1, b.w - px(cs.paddingLeft) - px(cs.paddingRight) - px(cs.borderLeftWidth) - px(cs.borderRightWidth));
        const top = tag === 'TEXTAREA' ? b.y - scrollY + px(cs.paddingTop) + px(cs.borderTopWidth) : b.y - scrollY + (b.h - lh) / 2;
        const placeholderColor = (() => { try { return win.getComputedStyle(el, '::placeholder').color; } catch { return '#9ca3af'; } })();
        textBox(shown, { left, top, width, height: lh }, pick(cs, { color: value ? cs.color : placeholderColor }), container, tag === 'TEXTAREA');
      }
      return;
    }

    // Children: runs of plain inline content become text; everything else is walked.
    let run = [];
    const flushRun = () => { if (run.length) emitInline(run, container, cs); run = []; };
    for (const c of kids) {
      if (full) break;
      if (c.nodeType === 3 || (c.nodeType === 1 && isPlainInline(c))) { run.push(c); continue; }
      flushRun();
      if (c.nodeType === 1) walk(c, container, clip);
    }
    flushRun();
  };

  const walkNode = (c, parent, clip, hostCs) => {
    if (c.nodeType === 3) emitInline([c], parent, hostCs);
    else if (c.nodeType === 1) walk(c, parent, clip);
  };

  /** Child nodes in paint order (stable within the same layer). */
  const orderedKids = (el) => {
    const list = [...el.childNodes].filter(n => n.nodeType === 3 || (n.nodeType === 1 && !SKIP.has(n.tagName)));
    if (!list.some(n => n.nodeType === 1)) return list;
    const keyed = list.map((n, k) => ({ n, k, key: n.nodeType === 1 ? paintKey(win.getComputedStyle(n)) : 0 }));
    if (keyed.every(x => x.key === 0)) return list;
    return keyed.sort((a, b) => a.key - b.key || a.k - b.k).map(x => x.n);
  };

  const body = doc.body;
  const docEl = doc.documentElement;
  const bodyCs = body ? win.getComputedStyle(body) : null;
  const htmlCs = win.getComputedStyle(docEl);
  const width = Math.max(docEl.scrollWidth, body ? body.scrollWidth : 0, 1);
  const height = Math.max(docEl.scrollHeight, body ? body.scrollHeight : 0, 1);
  const background = bodyCs && !transparent(bodyCs.backgroundColor) ? bodyCs.backgroundColor : (!transparent(htmlCs.backgroundColor) ? htmlCs.backgroundColor : '#ffffff');
  if (body) {
    // The body's own background image or gradient (often a page-wide texture).
    const { fills, extra } = backgroundFills(bodyCs, { x: 0, y: 0, w: width, h: height });
    const pageFills = fills.filter(f => f.type !== 'solid');
    let top = -1;
    if (pageFills.length || extra.length) {
      top = push({ p: -1, kind: 'frame', name: 'Page background', tag: 'body', x: 0, y: 0, w: width, h: height, rotation: 0, opacity: 1, fills: pageFills, radius: 0, shadows: [], clip: true });
      for (const layer of extra) imageBox(layer.url, layer.rect, top, 'Background', 0);
    }
    let run = [];
    for (const c of orderedKids(body)) {
      if (c.nodeType === 3 || (c.nodeType === 1 && isPlainInline(c))) { run.push(c); continue; }
      if (run.length) { emitInline(run, -1, bodyCs); run = []; }
      if (c.nodeType === 1) walk(c, -1, false);
    }
    if (run.length) emitInline(run, -1, bodyCs);
  }
  if (full) warnings.push(`Stopped at ${maxBoxes} layers; the rest of the page was not converted.`);
  return {
    title: doc.title || '',
    width: Math.ceil(width), height: Math.ceil(height), background,
    boxes,
    fonts: [...fonts.entries()].map(([family, weights]) => ({ family, weights: [...weights] })),
    warnings
  };
}
