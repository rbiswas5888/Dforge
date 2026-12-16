/**
 * Best-effort Adobe XD (.xd) reader.
 *
 * An .xd file is a ZIP archive: `manifest` (JSON) lists the artboards, and
 * each artboard's layers are JSON in `artwork/<artboard>/graphics/graphicContent.agc`.
 * Artboard bounds are in the manifest (`uxdesign#bounds`) or in
 * `resources/graphics/graphicContent.agc` (`artboards`).
 *
 * Read: artboards, groups, rectangles (with corner radii), ellipses, circles,
 * lines, paths, text (area text wraps), solid and gradient fills, strokes,
 * opacity and visibility. Not read: images, effects, symbols/components (kept
 * as groups), repeat grids (kept as groups), states and prototype links.
 * Adobe does not publish this format. Checked against seven real files
 * (Bootstrap, Bulma, AWS and Salesforce UI kits saved by XD 2018–2020).
 */
import { readZipTextEntries } from './zip_archive.js';
import { createNode, createDefaultTokens, SCHEMA_VERSION } from '../document.js';
import { parsePath, pathBounds } from '../vector_path.js';

const isAgc = name => /(^|\/)manifest$/i.test(name) || /\.agc$/i.test(name) || /\.json$/i.test(name);

function parseJson(text, name) {
  try { return JSON.parse(text); } catch { throw new Error(`The XD file has unreadable data in ${name}.`); }
}

const hex = n => Math.max(0, Math.min(255, Math.round(Number(n) || 0))).toString(16).padStart(2, '0');
function xdColor(color) {
  if (!color) return null;
  const v = color.value || color;
  if (typeof v === 'string') return { color: v, opacity: 1 };
  if (v.r === undefined) return null;
  return { color: `#${hex(v.r)}${hex(v.g)}${hex(v.b)}`.toUpperCase(), opacity: color.alpha ?? v.a ?? 1 };
}

// Shared gradients of the file being read (resources › gradients), by id.
let gradientTable = {};

const rgba = c => (c.opacity < 1
  ? `rgba(${parseInt(c.color.slice(1, 3), 16)}, ${parseInt(c.color.slice(3, 5), 16)}, ${parseInt(c.color.slice(5, 7), 16)}, ${c.opacity})`
  : c.color);

function gradientFill(fill) {
  const g = fill.gradient || {};
  const def = gradientTable[g.ref];
  if (!def?.stops?.length) return null;
  const stops = def.stops.map(s => ({ offset: Number(s.offset) || 0, color: rgba(xdColor(s.color) || { color: '#000000', opacity: 1 }) }));
  if (def.type === 'radial') return { type: 'radial-gradient', stops, opacity: 1 };
  const pt = (x, y) => ({ x: Number(x) || 0, y: Number(y) || 0 });
  return { type: 'linear-gradient', stops, from: pt(g.x1, g.y1), to: pt(g.x2 ?? 1, g.y2 ?? 0), opacity: 1 };
}

function fills(style) {
  const fill = style?.fill;
  if (!fill || fill.type === 'none') return [];
  if (fill.type === 'gradient') {
    const gradient = gradientFill(fill);
    return gradient ? [gradient] : [];
  }
  if (fill.type === 'solid' || fill.color) {
    const c = xdColor(fill.color);
    return c ? [{ type: 'solid', color: c.color, opacity: c.opacity }] : [];
  }
  return [];
}

function strokes(style) {
  const stroke = style?.stroke;
  if (!stroke || stroke.type === 'none') return [];
  const c = xdColor(stroke.color);
  return c ? [{ color: c.color, width: Number(stroke.width) || 1, opacity: c.opacity }] : [];
}

/** Find artboard bounds keyed by their `artboard-…` reference. */
function artboardBounds(manifest, resources) {
  const out = {};
  const walk = (item) => {
    if (!item || typeof item !== 'object') return;
    const bounds = item['uxdesign#bounds'];
    if (item.path && bounds) out[item.path] = { ...bounds, name: item.name };
    (item.children || []).forEach(walk);
    (item.components || []).forEach(walk);
  };
  walk(manifest);
  for (const [ref, b] of Object.entries(resources?.artboards || {})) {
    out[ref] = { x: b.x, y: b.y, width: b.width, height: b.height, name: b.name || out[ref]?.name, ...out[ref] };
  }
  return out;
}

/**
 * Builds DesignForge layers for one XD element. Coordinates are absolute
 * within the artboard while building; groups are converted to relative
 * coordinates afterwards.
 */
function buildLayer(el, ox, oy, page, parentId, warnings) {
  const t = el.transform || {};
  const x0 = ox + (Number(t.tx) || 0);
  const y0 = oy + (Number(t.ty) || 0);
  const name = el.name || el.type;
  const base = { name, parentId, visible: el.visible !== false, opacity: Number(el.style?.opacity ?? 1) };
  let node = null;

  if (el.type === 'group' || el.type === 'syncRef') {
    if (el.type === 'syncRef') warnings.add('Symbols (components) are imported as plain groups.');
    node = createNode('group', { ...base, style: { fills: [] }, transform: { x: x0, y: y0, width: 0, height: 0 } });
    page.nodes[node.id] = node;
    for (const child of el.group?.children || el.children || []) {
      const id = buildLayer(child, x0, y0, page, node.id, warnings);
      if (id) node.childIds.push(id);
    }
    if (!node.childIds.length) { delete page.nodes[node.id]; return null; }
    return node.id;
  }

  if (el.type === 'text') {
    const font = el.style?.font || {};
    const attrs = el.style?.textAttributes || {};
    const size = Number(font.size) || 16;
    const c = xdColor(el.style?.fill?.color) || { color: '#000000' };
    const frame = el.text?.frame || {};
    const content = String(el.text?.rawText ?? '');
    const lines = content.split('\n');
    const lineHeight = Number(attrs.lineHeight) || Math.round(size * 1.2);
    const align = { center: 'center', right: 'right' }[attrs.paragraphAlign] || 'left';
    // Point text: XD records each line's x offset from the anchor point (−width/2
    // for centred text, −width for right-aligned), which gives its real extent.
    const lineXs = (el.text?.paragraphs || []).flatMap(p => (p.lines || []).flat()).map(l => Number(l?.x)).filter(Number.isFinite);
    const estimated = Math.max(...lines.map(l => l.length)) * size * 0.55;
    let width = frame.width || estimated;
    let left = x0;
    if (frame.type !== 'area') {
      const minX = lineXs.length ? Math.min(...lineXs) : (align === 'center' ? -estimated / 2 : align === 'right' ? -estimated : 0);
      if (align === 'center' && minX < 0) width = -2 * minX;
      if (align === 'right' && minX < 0) width = -minX;
      left = x0 + minX;
    }
    const height = frame.height || lines.length * lineHeight;
    // Point text is positioned by its first baseline; area text by its top.
    const top = frame.type === 'area' ? y0 : y0 - size * 0.8;
    const weight = /bold|black|heavy/i.test(font.style || '') ? '700' : /semi|medium/i.test(font.style || '') ? '600' : '400';
    node = createNode('text', {
      ...base,
      transform: { x: left, y: top, width, height },
      style: { fills: [] },
      text: {
        content,
        fontFamily: font.family || 'Inter',
        fontSize: size,
        fontWeight: weight,
        color: c.color,
        textAlign: align,
        // XD "area" text wraps inside its box; point text grows with its content.
        autoResize: frame.type === 'area' ? 'fixed' : 'width',
        lineHeight: Math.round((lineHeight / size) * 100) / 100,
        letterSpacing: attrs.letterSpacing ? (Number(attrs.letterSpacing) / 1000) * size : 0
      }
    });
  } else if (el.type === 'shape') {
    const s = el.shape || {};
    const style = { fills: fills(el.style), strokes: strokes(el.style) };
    if (s.type === 'rect') {
      const r = Array.isArray(s.r) ? s.r : [];
      node = createNode('rectangle', { ...base, transform: { x: x0 + (s.x || 0), y: y0 + (s.y || 0), width: s.width || 0, height: s.height || 0 }, style: { ...style, cornerRadius: Number(r[0]) || 0 } });
    } else if (s.type === 'ellipse' || s.type === 'circle') {
      const rx = s.type === 'circle' ? s.r : s.rx;
      const ry = s.type === 'circle' ? s.r : s.ry;
      node = createNode('ellipse', { ...base, transform: { x: x0 + (s.cx || 0) - rx, y: y0 + (s.cy || 0) - ry, width: rx * 2, height: ry * 2 }, style });
    } else if (s.type === 'line') {
      const x = Math.min(s.x1, s.x2), y = Math.min(s.y1, s.y2);
      node = createNode('vector', { ...base, transform: { x: x0 + x, y: y0 + y, width: Math.max(1, Math.abs(s.x2 - s.x1)), height: Math.max(1, Math.abs(s.y2 - s.y1)) }, style: { ...style, fills: [] } });
      node.vectorPaths = [{ d: `M${s.x1 - x} ${s.y1 - y} L${s.x2 - x} ${s.y2 - y}` }];
      node.vectorViewBox = { x: 0, y: 0, width: node.transform.width, height: node.transform.height };
    } else if ((s.type === 'path' || s.type === 'compound' || s.type === 'polygon') && s.path) {
      node = createNode('vector', { ...base, transform: { x: x0, y: y0, width: 1, height: 1 }, style });
      node.vectorPaths = [{ d: s.path }];
      node.pendingPathBounds = true;
    } else {
      warnings.add(`Shapes of type "${s.type}" were skipped.`);
      return null;
    }
  } else {
    if (el.type) warnings.add(`Layers of type "${el.type}" were skipped.`);
    return null;
  }
  if (el.style?.fill?.type === 'gradient' && !node.style.fills.length) warnings.add('Some gradients could not be read and were left out.');
  if (el.style?.fill?.type && !['solid', 'none', 'gradient'].includes(el.style.fill.type)) warnings.add('Image fills were not imported.');
  if (el.style?.filters?.length) warnings.add('Shadows and blurs were not imported.');
  page.nodes[node.id] = node;
  return node.id;
}

/** Fits path-based layers to their paths, then makes children relative to groups. */
function finishGeometry(page, rootFrameId) {
  for (const node of Object.values(page.nodes)) {
    if (!node.pendingPathBounds) continue;
    delete node.pendingPathBounds;
    const b = pathBounds(parsePath(node.vectorPaths[0].d));
    if (!b) continue;
    node.vectorViewBox = { x: b.x, y: b.y, width: Math.max(1, b.width), height: Math.max(1, b.height) };
    node.transform = { ...node.transform, x: node.transform.x + b.x, y: node.transform.y + b.y, width: Math.max(1, b.width), height: Math.max(1, b.height) };
  }
  // Absolute (artboard) coordinates → group bounding boxes and relative children.
  const absolute = (id) => {
    const node = page.nodes[id];
    if (node.type === 'group') {
      const boxes = node.childIds.map(absolute);
      const x = Math.min(...boxes.map(b => b.x));
      const y = Math.min(...boxes.map(b => b.y));
      const right = Math.max(...boxes.map(b => b.x + b.width));
      const bottom = Math.max(...boxes.map(b => b.y + b.height));
      node.transform = { ...node.transform, x, y, width: right - x, height: bottom - y };
      node.childIds.forEach((cid, i) => {
        page.nodes[cid].transform.x = boxes[i].x - x;
        page.nodes[cid].transform.y = boxes[i].y - y;
      });
    }
    return { x: node.transform.x, y: node.transform.y, width: node.transform.width, height: node.transform.height };
  };
  page.nodes[rootFrameId].childIds.forEach(absolute);
}

/**
 * Whether top-level layer positions are page coordinates: they fall nearer the
 * artboard's place on the pasteboard than its own 0,0 box.
 */
export function layersArePageCoordinates(children, box) {
  if (!box.x && !box.y) return false;
  const points = children.map(c => [Number(c.transform?.tx) || 0, Number(c.transform?.ty) || 0]);
  if (!points.length) return false;
  const distance = (px, py, bx, by) => Math.hypot(
    Math.max(bx - px, 0, px - (bx + box.width)),
    Math.max(by - py, 0, py - (by + box.height))
  );
  let page = 0;
  let local = 0;
  for (const [x, y] of points) {
    page += distance(x, y, box.x, box.y);
    local += distance(x, y, 0, 0);
  }
  return page < local;
}

/** Reads an .xd archive into a DesignForge document. */
export async function readXdArchive(input, fileName = 'Imported XD file') {
  const entries = await readZipTextEntries(input, { accept: isAgc, label: 'XD' });
  const manifestName = [...entries.keys()].find(n => /(^|\/)manifest$/i.test(n));
  const artworkNames = [...entries.keys()].filter(n => /^artwork\/.+\/graphicContent\.agc$/i.test(n));
  if (!manifestName && !artworkNames.length) {
    throw new Error('This .xd file was not recognised: it has no manifest or artwork. It may be a cloud document; save it locally from XD first.');
  }
  const manifest = manifestName ? parseJson(entries.get(manifestName), manifestName) : {};
  const resourcesName = [...entries.keys()].find(n => /^resources\/graphics\/graphicContent\.agc$/i.test(n));
  const resources = resourcesName ? parseJson(entries.get(resourcesName), resourcesName) : {};
  const bounds = artboardBounds(manifest, resources);
  gradientTable = resources?.resources?.gradients || {};
  const warnings = new Set();

  const page = { id: `page_xd_${Date.now().toString(36)}`, name: manifest.name || 'XD artboards', route: '/', rootIds: [], nodes: {} };
  let fallbackX = 0;
  for (const name of artworkNames.sort()) {
    const content = parseJson(entries.get(name), name);
    const folder = name.split('/')[1];
    for (const el of content.children || []) {
      if (el.type !== 'artboard') continue;
      const ref = el.artboard?.ref || folder;
      const b = bounds[ref] || bounds[folder];
      if (!b) warnings.add('Some artboards had no stored size; they were given 1440×1024.');
      const box = { x: b?.x ?? fallbackX, y: b?.y ?? 0, width: b?.width || 1440, height: b?.height || 1024 };
      fallbackX = Math.max(fallbackX, box.x + box.width + 100);
      const frame = createNode('frame', {
        name: b?.name || el.name || 'Artboard',
        transform: box,
        style: { fills: fills(el.style).length ? fills(el.style) : [{ type: 'solid', color: '#FFFFFF', opacity: 1 }], cornerRadius: 0 }
      });
      page.nodes[frame.id] = frame;
      page.rootIds.push(frame.id);
      // XD stores an artboard's layers in pasteboard (page) coordinates, so
      // they are moved by the artboard's origin. Files whose layers already sit
      // inside the artboard's own box are kept as they are.
      const children = el.artboard?.children || [];
      const [ox, oy] = layersArePageCoordinates(children, box) ? [-box.x, -box.y] : [0, 0];
      for (const child of children) {
        const id = buildLayer(child, ox, oy, page, frame.id, warnings);
        if (id) frame.childIds.push(id);
      }
      finishGeometry(page, frame.id);
    }
  }
  if (!page.rootIds.length) throw new Error('No artboards were found in this .xd file.');

  return {
    schemaVersion: SCHEMA_VERSION,
    name: manifest.name || fileName.replace(/\.xd$/i, ''),
    tokens: createDefaultTokens(),
    pages: [page],
    metadata: {
      importedFrom: 'xd',
      importedAt: new Date().toISOString(),
      originalFileName: fileName,
      importWarnings: [...warnings]
    }
  };
}
