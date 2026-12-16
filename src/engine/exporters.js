import { filtersToCss } from './layer_filters.js';
import { shapeSpine, variableWidthOutline, polygonToPathData } from './draw_effects.js';
import { computeGroupBounds, computeWorldBounds } from './layout.js';
import { isVectorNode, nodePathSegments, serializePath } from './vector_path.js';

const encoder = new TextEncoder();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function write16(view, offset, value) {
  view.setUint16(offset, value, true);
}

function write32(view, offset, value) {
  view.setUint32(offset, value, true);
}

export function createStoredZip(fileEntries) {
  const entries = Object.entries(fileEntries).map(([path, value]) => {
    const normalizedPath = path.replaceAll('\\', '/');
    if (!normalizedPath || normalizedPath.startsWith('/') ||
        normalizedPath.split('/').some(part => part === '..')) {
      throw new Error(`Unsafe export path: ${path}`);
    }
    const name = encoder.encode(normalizedPath);
    const data = typeof value === 'string' ? encoder.encode(value) : new Uint8Array(value);
    if (name.length > 0xffff || data.length > 0xffffffff) {
      throw new Error(`Export entry is too large: ${path}`);
    }
    return { name, data, crc: crc32(data) };
  });
  if (entries.length > 0xffff) throw new Error('Export contains too many files for a ZIP archive.');

  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const entry of entries) {
    const localHeader = new Uint8Array(30 + entry.name.length);
    const localView = new DataView(localHeader.buffer);
    write32(localView, 0, 0x04034b50);
    write16(localView, 4, 20);
    write16(localView, 6, 0x0800);
    write16(localView, 8, 0);
    write32(localView, 14, entry.crc);
    write32(localView, 18, entry.data.length);
    write32(localView, 22, entry.data.length);
    write16(localView, 26, entry.name.length);
    localHeader.set(entry.name, 30);
    localParts.push(localHeader, entry.data);

    const centralHeader = new Uint8Array(46 + entry.name.length);
    const centralView = new DataView(centralHeader.buffer);
    write32(centralView, 0, 0x02014b50);
    write16(centralView, 4, 20);
    write16(centralView, 6, 20);
    write16(centralView, 8, 0x0800);
    write16(centralView, 10, 0);
    write32(centralView, 16, entry.crc);
    write32(centralView, 20, entry.data.length);
    write32(centralView, 24, entry.data.length);
    write16(centralView, 28, entry.name.length);
    write32(centralView, 42, localOffset);
    centralHeader.set(entry.name, 46);
    centralParts.push(centralHeader);
    localOffset += localHeader.length + entry.data.length;
  }

  const centralSize = centralParts.reduce((size, part) => size + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  write32(endView, 0, 0x06054b50);
  write16(endView, 8, entries.length);
  write16(endView, 10, entries.length);
  write32(endView, 12, centralSize);
  write32(endView, 16, localOffset);

  return new Blob([...localParts, ...centralParts, end], { type: 'application/zip' });
}

function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  })[character]);
}

function colorToSvg(fill, id) {
  if (fill.type === 'linear-gradient' || fill.type === 'gradient') {
    const stops = fill.stops?.length
      ? fill.stops
      : [{ offset: 0, color: fill.color || '#3b82f6' }, { offset: 1, color: '#8b5cf6' }];
    return {
      definition: `<linearGradient id="${id}" x1="0%" y1="0%" x2="100%" y2="100%">${stops.map(stop =>
        `<stop offset="${Math.max(0, Math.min(1, Number(stop.offset) || 0)) * 100}%" stop-color="${escapeXml(stop.color)}"/>`
      ).join('')}</linearGradient>`,
      paint: `url(#${id})`
    };
  }
  return { definition: '', paint: escapeXml(fill.color || '#334155') };
}

function collectSelectedRoots(page, nodeIds) {
  const selected = new Set(nodeIds.filter(id => page.nodes[id]));
  return [...selected].filter(id => {
    let parentId = page.nodes[id]?.parentId;
    while (parentId) {
      if (selected.has(parentId)) return false;
      parentId = page.nodes[parentId]?.parentId;
    }
    return true;
  });
}

export function buildSvgExport(document, page, nodeIds) {
  const roots = collectSelectedRoots(page, nodeIds);
  if (!roots.length) throw new Error('Select at least one layer to export.');
  const bounds = computeGroupBounds(page, roots);
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
    throw new Error('The selected layers do not have exportable dimensions.');
  }

  const definitions = [];
  let fillIndex = 0;
  let clipIndex = 0;
  const num = v => Math.round(Number(v) * 100) / 100;

  // The outline of a layer as an SVG element with the given paint attributes.
  const shape = (node, box, attrs) => {
    const { x, y, width: w, height: h } = box;
    if (isVectorNode(node)) return `<path d="${serializePath(nodePathSegments(node, box))}" ${attrs}/>`;
    if (node.type === 'ellipse') return `<ellipse cx="${num(x + w / 2)}" cy="${num(y + h / 2)}" rx="${num(w / 2)}" ry="${num(h / 2)}" ${attrs}/>`;
    if (node.type === 'star' || node.type === 'polygon') {
      const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) / 2;
      const count = node.type === 'star' ? (node.starPoints || 5) * 2 : (node.polygonSides || 3);
      const points = Array.from({ length: count }, (_, i) => {
        const rr = node.type === 'star' && i % 2 ? r * (node.starInnerRadius || 0.45) : r;
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / count;
        return `${num(cx + rr * Math.cos(a))},${num(cy + rr * Math.sin(a))}`;
      }).join(' ');
      return `<polygon points="${points}" ${attrs}/>`;
    }
    if (node.type === 'line' || node.type === 'arrow') return `<line x1="${num(x)}" y1="${num(y + h / 2)}" x2="${num(x + w)}" y2="${num(y + h / 2)}" ${attrs}/>`;
    const r = typeof node.style?.cornerRadius === 'number' ? node.style.cornerRadius : 0;
    return `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="${num(Math.min(r, w / 2, h / 2))}" ${attrs}/>`;
  };

  const renderNode = (nodeId) => {
    const node = page.nodes[nodeId];
    if (!node || !node.visible) return '';
    const world = computeWorldBounds(page, nodeId);
    const box = { x: world.x - bounds.x, y: world.y - bounds.y, width: world.width, height: world.height };
    const { x, y } = box;
    const opacity = Math.max(0, Math.min(1, Number(node.opacity ?? 1)));
    let geometry = '';

    if (node.type === 'text' && node.text?.path) {
      // Text on a path → <textPath> along the source layer's outline (or this box as a circle).
      const cfg = node.text.path;
      const src = cfg.sourceNodeId ? page.nodes[cfg.sourceNodeId] : null;
      const srcWorld = src ? computeWorldBounds(page, src.id) : world;
      const srcBox = { x: srcWorld.x - bounds.x, y: srcWorld.y - bounds.y, width: srcWorld.width, height: srcWorld.height };
      let spine = (src ? shapeSpine(src, srcBox) : shapeSpine({ type: cfg.shape === 'line' ? 'line' : 'ellipse' }, srcBox))[0] || [];
      if (cfg.side === 'below') spine = [...spine].reverse();
      const id = `text-path-${clipIndex++}`;
      definitions.push(`<path id="${id}" d="M${spine.map(p => `${num(p.x)} ${num(p.y)}`).join(' L')}" fill="none"/>`);
      const anchor = cfg.align === 'center' ? 'middle' : cfg.align === 'end' ? 'end' : 'start';
      const offset = cfg.align === 'center' ? 50 : cfg.align === 'end' ? 100 : Math.round((cfg.startOffset || 0) * 100);
      geometry = `<text fill="${escapeXml(node.text.color || '#f8fafc')}" font-family="${escapeXml(node.text.fontFamily || 'sans-serif')}" font-size="${Number(node.text.fontSize || 16)}" font-weight="${escapeXml(node.text.fontWeight || '400')}"${cfg.baselineShift ? ` dy="${-Number(cfg.baselineShift)}"` : ''}><textPath href="#${id}" startOffset="${offset}%" text-anchor="${anchor}">${escapeXml(String(node.text.content || '').replace(/\n/g, ' '))}</textPath></text>`;
    } else if (node.type === 'text' && node.text) {
      // SVG anchors text at a point, so centred/right text anchors inside the box (as the canvas does).
      const align = node.text.textAlign;
      const anchorX = align === 'center' ? x + box.width / 2 : align === 'right' ? x + box.width : x;
      const text = escapeXml(node.text.content).split('\n').map((line, index) =>
        `<tspan x="${anchorX}" dy="${index === 0 ? 0 : Number(node.text.lineHeight || 1.4) * Number(node.text.fontSize || 16)}">${line}</tspan>`
      ).join('');
      const spacing = node.text.letterSpacing ? ` letter-spacing="${Number(node.text.letterSpacing)}"` : '';
      geometry = `<text x="${anchorX}" y="${y + Number(node.text.fontSize || 16)}" fill="${escapeXml(node.text.color || '#f8fafc')}" font-family="${escapeXml(node.text.fontFamily || 'sans-serif')}" font-size="${Number(node.text.fontSize || 16)}" font-weight="${escapeXml(node.text.fontWeight || '400')}"${spacing} text-anchor="${align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start'}">${text}</text>`;
    } else {
      for (const fill of (node.style?.fills || []).filter(f => f.visible !== false)) {
        if (fill.type === 'image' || fill.type === 'video') {
          if (fill.url) geometry += `<image x="${x}" y="${y}" width="${box.width}" height="${box.height}" href="${escapeXml(fill.url)}" preserveAspectRatio="xMidYMid slice"/>`;
          continue;
        }
        const { definition, paint } = colorToSvg(fill, `fill-${fillIndex++}`);
        if (definition) definitions.push(definition);
        geometry += shape(node, box, `fill="${paint}" fill-opacity="${Math.max(0, Math.min(1, Number(fill.opacity ?? 1)))}"`);
      }
      for (const stroke of (node.style?.strokes || []).filter(st => st.visible !== false)) {
        if (stroke.widthProfile || (stroke.brush?.type === 'stretch' && !stroke.brush.sourceNodeId)) {
          // Variable width: exported as the filled outline, so every SVG reader draws it the same.
          for (const spine of shapeSpine(node, box)) {
            const outline = variableWidthOutline(spine, Number(stroke.width || 1), stroke.widthProfile || stroke.brush.profile || 'ink', { wiggle: Number(stroke.wiggle) || 0, frequency: Number(stroke.frequency) || 0, seed: stroke.seed || 7 });
            if (outline.length > 2) geometry += `<path d="${polygonToPathData(outline)}" fill="${escapeXml(stroke.color || '#000000')}"/>`;
          }
          continue;
        }
        const dash = stroke.style === 'dashed' || stroke.dashPattern ? ` stroke-dasharray="${(stroke.dashPattern || [6, 4]).join(' ')}"` : '';
        geometry += shape(node, box, `fill="none" stroke="${escapeXml(stroke.color || '#000000')}" stroke-width="${Number(stroke.width || 1)}" stroke-linecap="${stroke.cap || 'butt'}" stroke-linejoin="${stroke.join || 'miter'}"${dash}`);
      }
      if (node.type === 'arrow' || node.arrowEnd) {
        const st = node.style?.strokes?.[0];
        const size = Math.max(8, (st?.width || 2) * 4), ex = x + box.width, ey = y + box.height / 2;
        geometry += `<polygon points="${ex},${ey} ${ex - size},${ey - size / 2} ${ex - size},${ey + size / 2}" fill="${escapeXml(st?.color || '#94a3b8')}"/>`;
      }
    }

    // Children; a mask layer clips the siblings above it.
    let children = '';
    let openClips = 0;
    for (const childId of node.childIds || []) {
      const child = page.nodes[childId];
      if (child?.isMask && child.visible !== false) {
        const cb = computeWorldBounds(page, childId);
        const id = `mask-${clipIndex++}`;
        definitions.push(`<clipPath id="${id}">${shape(child, { x: cb.x - bounds.x, y: cb.y - bounds.y, width: cb.width, height: cb.height }, '')}</clipPath>`);
        children += `<g clip-path="url(#${id})">`;
        openClips++;
        continue;
      }
      children += renderNode(childId);
    }
    children += '</g>'.repeat(openClips);

    const rotation = Number(node.transform?.rotation) || 0;
    const rotate = rotation ? ` transform="rotate(${rotation} ${num(x + box.width / 2)} ${num(y + box.height / 2)})"` : '';
    const filter = filtersToCss(node.style?.filters);
    const filterAttr = filter ? ` style="filter:${escapeXml(filter)}"` : '';
    return `<g opacity="${opacity}"${rotate}${filterAttr} aria-label="${escapeXml(node.name)}">${geometry}${children}</g>`;
  };

  const content = roots.map(renderNode).join('');
  const title = escapeXml(document.name || 'DesignForge export');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width}" height="${bounds.height}" viewBox="0 0 ${bounds.width} ${bounds.height}"><title>${title}</title><defs>${definitions.join('')}</defs>${content}</svg>`;
}

/**
 * A one-page PDF that shows a JPEG at its design size (px mapped to pt).
 * @param {Uint8Array} jpeg JPEG file bytes
 * @param {{ width: number, height: number, imageWidth: number, imageHeight: number }} size
 *   page size in design pixels, and the JPEG's own pixel size
 * @returns {Uint8Array}
 */
/** True when WinAnsi (Helvetica's encoding) can carry every character of the text. */
function fitsWinAnsi(text) {
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (!((code >= 32 && code <= 126) || (code >= 160 && code <= 255) || [0x2018, 0x2019, 0x201C, 0x201D, 0x2013, 0x2014, 0x2026, 0x2022].includes(code))) return false;
  }
  return true;
}

/** PDF string literal in WinAnsi (Latin-1); characters it cannot show become '?'. */
function pdfString(text) {
  let out = '';
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    const c = code === 0x2019 || code === 0x2018 ? "'" : code === 0x201C || code === 0x201D ? '"'
      : code === 0x2013 || code === 0x2014 ? '-' : code === 0x2026 ? '...' : code === 0x2022 ? '\x95'
      : (code >= 32 && code <= 126) || (code >= 160 && code <= 255) ? ch : '?';
    out += c.replace(/[\\()]/g, m => '\\' + m);
  }
  return out;
}

/**
 * Text of the exported layers, positioned like the SVG export draws it, for an
 * invisible but selectable text layer in a PDF. Each word is placed at its
 * measured position, so selection follows the picture.
 * `measure(text, node)` returns a width in design units (defaults to an estimate).
 */
export function collectPdfTextRuns(page, nodeIds, measure) {
  const roots = collectSelectedRoots(page, nodeIds);
  const bounds = computeGroupBounds(page, roots);
  if (!bounds) return [];
  const estimate = (text, node) => String(text).length * Number(node.text?.fontSize || 16) * 0.55;
  const width = (text, node) => {
    const w = measure ? Number(measure(text, node)) : NaN;
    return Number.isFinite(w) ? w : estimate(text, node);
  };
  const runs = [];
  const visit = (id) => {
    const node = page.nodes[id];
    if (!node || node.visible === false) return;
    if (node.type === 'text' && node.text?.content) {
      const world = computeWorldBounds(page, id);
      const x = world.x - bounds.x;
      const y = world.y - bounds.y;
      const fontSize = Number(node.text.fontSize || 16);
      const lh = Number(node.text.lineHeight || 1.4);
      const lineHeight = lh > 4 ? lh : lh * fontSize;
      const align = node.text.textAlign;
      String(node.text.content).split('\n').forEach((line, index) => {
        if (!line.trim()) return;
        const lineWidth = width(line, node);
        let start = align === 'center' ? x + (world.width - lineWidth) / 2 : align === 'right' ? x + world.width - lineWidth : x;
        const baseline = y + fontSize + index * lineHeight;
        let consumed = '';
        for (const part of line.match(/\S+\s*/g) || []) {
          const lead = line.slice(consumed.length).match(/^\s*/)[0];
          consumed += lead;
          runs.push({ text: part, x: start + width(consumed, node), y: baseline, fontSize, width: width(part, node) });
          consumed += part;
        }
      });
    }
    (node.childIds || []).forEach(visit);
  };
  roots.forEach(visit);
  return runs;
}

/**
 * A one-page PDF: the design as a JPEG, plus (optionally) its text as an
 * invisible layer on top (text render mode 3), so the text can be selected,
 * searched and copied while the page looks exactly like the design.
 * Latin text uses Helvetica. Words with other characters (emoji, CJK, Greek,
 * Cyrillic…) use a Unicode font (Type0, Identity-H) whose ToUnicode map gives
 * back the real characters; it is never drawn, so nothing needs embedding.
 */
export function buildImagePdf(jpeg, { width, height, imageWidth, imageHeight, textRuns = [] }) {
  if (!jpeg?.length || !(width > 0) || !(height > 0)) throw new Error('Nothing to export.');
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (data) => {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  // Content streams hold only single-byte characters (WinAnsi), so write them byte for byte.
  const latin1 = (text) => Uint8Array.from(text, ch => ch.charCodeAt(0) & 0xff);
  const object = (id, body) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    for (const part of [].concat(body)) push(part);
    push('\nendobj\n');
  };
  const w = Math.ceil(width);
  const h = Math.ceil(height);
  const n = v => Math.round(v * 100) / 100;
  // Characters Helvetica can't carry get their own CID (1, 2, …) in the Unicode font.
  const cids = new Map();
  const hex4 = v => v.toString(16).toUpperCase().padStart(4, '0');
  const cidHex = (str) => [...str].map(ch => { if (!cids.has(ch)) cids.set(ch, cids.size + 1); return hex4(cids.get(ch)); }).join('');
  const line = (run) => {
    const at = `1 0 0 1 ${n(run.x)} ${n(h - run.y)} Tm`;
    if (fitsWinAnsi(run.text)) return `/F1 ${n(run.fontSize)} Tf 100 Tz ${at} (${pdfString(run.text)}) Tj`;
    // Every CID is 1 em wide (DW 1000); scale so the word spans its measured width.
    const count = [...run.text].length;
    const scale = run.width > 0 && count ? (run.width / (count * run.fontSize)) * 100 : 100;
    return `/F2 ${n(run.fontSize)} Tf ${n(scale)} Tz ${at} <${cidHex(run.text)}> Tj`;
  };
  const text = textRuns.length ? '\nBT 3 Tr\n' + textRuns.map(line).join('\n') + '\nET' : '';
  const unicode = cids.size > 0;
  const content = latin1(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q${text}`);

  push('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 4 0 R >> /Font << /F1 6 0 R${unicode ? ' /F2 7 0 R' : ''} >> >> /Contents 5 0 R >>`);
  object(4, [
    `<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    jpeg,
    '\nendstream'
  ]);
  object(5, [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream']);
  object(6, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  if (unicode) {
    object(7, '<< /Type /Font /Subtype /Type0 /BaseFont /Helvetica /Encoding /Identity-H /DescendantFonts [8 0 R] /ToUnicode 9 0 R >>');
    object(8, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Helvetica /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 10 0 R /DW 1000 /CIDToGIDMap /Identity >>');
    // CID → UTF-16BE (surrogate pairs for emoji), at most 100 entries per block.
    const entries = [...cids].map(([ch, cid]) => `<${hex4(cid)}> <${[...ch].map(c => { const u = c.codePointAt(0); return u > 0xFFFF ? hex4(0xD800 + ((u - 0x10000) >> 10)) + hex4(0xDC00 + ((u - 0x10000) & 0x3FF)) : hex4(u); }).join('')}>`);
    let blocks = '';
    for (let i = 0; i < entries.length; i += 100) {
      const part = entries.slice(i, i + 100);
      blocks += `${part.length} beginbfchar\n${part.join('\n')}\nendbfchar\n`;
    }
    const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks}endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
    object(9, [`<< /Length ${cmap.length} >>\nstream\n`, cmap, '\nendstream']);
    object(10, '<< /Type /FontDescriptor /FontName /Helvetica /Flags 32 /FontBBox [-166 -225 1000 931] /ItalicAngle 0 /Ascent 718 /Descent -207 /CapHeight 718 /StemV 88 >>');
  }

  const ids = unicode ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [1, 2, 3, 4, 5, 6];
  const xref = length;
  push(`xref\n0 ${ids.length + 1}\n0000000000 65535 f \n${ids.map(id => `${String(offsets[id]).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${ids.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}
