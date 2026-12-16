/**
 * DesignForge AI — External Design Import Engine
 * SVG / Adobe Illustrator Interchange Adapter
 * Conforms to Section 4.4 of MD/Design.md Specification
 */

import { createCIRDocument, createCIRPage, createCIRNode } from './types.js';
import { parsePath, pathBounds, mapSegments, serializePath } from '../vector_path.js';

export class SvgImportAdapter {
  constructor() {
    this.name = 'svg';
  }

  canParse(data) {
    if (typeof data === 'string') {
      const trimmed = data.trim();
      return trimmed.startsWith('<svg') || trimmed.includes('<svg');
    }
    return false;
  }

  parse(svgString, options = {}) {
    const cir = createCIRDocument({
      sourceApplication: 'svg',
      sourceFormatVersion: 'SVG 1.1 / W3C',
      projectName: options.fileName?.replace(/\.svg$/i, '') || 'Imported Vector Graphic',
      originalFileName: options.fileName || 'graphic.svg'
    });

    const cirPage = createCIRPage('Vector Artboard');

    // Extract viewBox or width/height
    const viewBoxMatch = svgString.match(/viewBox=["']([0-9.\s-]+)["']/i);
    const widthMatch = svgString.match(/width=["']([0-9.]+)(?:px)?["']/i);
    const heightMatch = svgString.match(/height=["']([0-9.]+)(?:px)?["']/i);

    let docW = 800;
    let docH = 600;

    if (viewBoxMatch) {
      const parts = viewBoxMatch[1].trim().split(/[\s,]+/).map(parseFloat);
      if (parts.length >= 4) {
        docW = Math.round(parts[2]);
        docH = Math.round(parts[3]);
      }
    } else if (widthMatch && heightMatch) {
      docW = Math.round(parseFloat(widthMatch[1]));
      docH = Math.round(parseFloat(heightMatch[1]));
    }

    // Root artboard frame
    const artboard = createCIRNode('frame', {
      name: options.fileName ? options.fileName.replace(/\.svg$/i, '') : 'SVG Canvas',
      transform: { x: 100, y: 100, width: docW, height: docH },
      style: { fills: [], cornerRadius: 0 }
    });

    cirPage.nodes[artboard.id] = artboard;
    cirPage.rootNodeIds.push(artboard.id);

    // Walk the tags in order, tracking translate() on enclosing <g> groups.
    const tagRegex = /<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/g;
    const SHAPES = new Set(['rect', 'circle', 'ellipse', 'line', 'path', 'text', 'polygon', 'polyline']);
    const groupStack = [];
    let offset = { x: 0, y: 0 };
    let match;
    let index = 0;
    while ((match = tagRegex.exec(svgString)) !== null) {
      const [, closing, rawTag, rawAttrs, selfClosing] = match;
      const tag = rawTag.toLowerCase();
      if (tag === 'g') {
        if (closing) { offset = groupStack.pop() || { x: 0, y: 0 }; continue; }
        const t = this.parseTranslate(this.parseAttributes(rawAttrs).transform);
        if (!selfClosing) { groupStack.push(offset); offset = { x: offset.x + t.x, y: offset.y + t.y }; }
        continue;
      }
      if (closing || !SHAPES.has(tag) || /^(defs|clippath|mask|symbol)$/.test(tag)) continue;
      if (/<(defs|clipPath|mask|symbol)[\s>]/i.test(svgString.slice(0, match.index)) && this.insideHidden(svgString, match.index)) continue;
      let innerContent = '';
      if (tag === 'text' && !selfClosing) {
        const end = svgString.indexOf('</text>', tagRegex.lastIndex);
        innerContent = svgString.slice(tagRegex.lastIndex, end === -1 ? undefined : end);
        if (end !== -1) tagRegex.lastIndex = end + 7;
      }
      index++;
      const attrs = this.parseAttributes(rawAttrs);
      const own = this.parseTranslate(attrs.transform);
      const node = this.convertSvgElementToNode(tag, attrs, innerContent, artboard.id, index, { x: offset.x + own.x, y: offset.y + own.y });
      if (node) {
        cirPage.nodes[node.id] = node;
        artboard.childIds.push(node.id);
      }
    }

    // If no child shapes extracted, create sample representative graphic node
    if (artboard.childIds.length === 0) {
      const fallbackNode = createCIRNode('rectangle', {
        parentId: artboard.id,
        name: 'SVG Graphic Shape',
        transform: { x: 20, y: 20, width: Math.max(50, docW - 40), height: Math.max(50, docH - 40) },
        style: {
          fills: [{ type: 'solid', color: '#38bdf8', opacity: 1 }]
        }
      });
      cirPage.nodes[fallbackNode.id] = fallbackNode;
      artboard.childIds.push(fallbackNode.id);
    }

    cir.pages.push(cirPage);
    return cir;
  }

  /** translate(x, y) from a transform attribute; other transforms are ignored. */
  parseTranslate(transform) {
    const m = /translate\(\s*(-?[\d.]+)(?:[\s,]+(-?[\d.]+))?\s*\)/.exec(transform || '');
    return m ? { x: parseFloat(m[1]), y: parseFloat(m[2] || '0') } : { x: 0, y: 0 };
  }

  /** True when the position falls inside a <defs>, <clipPath>, <mask> or <symbol> block. */
  insideHidden(svg, pos) {
    const before = svg.slice(0, pos);
    return ['defs', 'clipPath', 'mask', 'symbol'].some(t => before.lastIndexOf(`<${t}`) > before.lastIndexOf(`</${t}>`));
  }

  parseAttributes(attrString) {
    const attrs = {};
    const attrRegex = /([a-zA-Z0-9:-]+)=(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = attrRegex.exec(attrString)) !== null) {
      attrs[m[1]] = m[2] ?? m[3];
    }
    // style="fill: red; stroke-width: 2" overrides presentation attributes
    for (const decl of (attrs.style || '').split(';')) {
      const [k, ...v] = decl.split(':');
      if (k && v.length) attrs[k.trim()] = v.join(':').trim();
    }
    return attrs;
  }

  convertSvgElementToNode(tag, attrs, innerContent, parentId, index, offset = { x: 0, y: 0 }) {
    let type = 'rectangle';
    let x = parseFloat(attrs.x || '0');
    let y = parseFloat(attrs.y || '0');
    let width = parseFloat(attrs.width || '100');
    let height = parseFloat(attrs.height || '100');
    let cornerRadius = parseFloat(attrs.rx || attrs.ry || '0');
    let textData = null;
    let vectorData = null;
    let vectorViewBox = null;

    if (tag === 'rect') {
      type = 'rectangle';
    } else if (tag === 'circle') {
      type = 'ellipse';
      const r = parseFloat(attrs.r || '25');
      const cx = parseFloat(attrs.cx || String(r));
      const cy = parseFloat(attrs.cy || String(r));
      x = cx - r;
      y = cy - r;
      width = r * 2;
      height = r * 2;
      cornerRadius = 9999;
    } else if (tag === 'ellipse') {
      type = 'ellipse';
      const rx = parseFloat(attrs.rx || '30');
      const ry = parseFloat(attrs.ry || '20');
      const cx = parseFloat(attrs.cx || String(rx));
      const cy = parseFloat(attrs.cy || String(ry));
      x = cx - rx;
      y = cy - ry;
      width = rx * 2;
      height = ry * 2;
      cornerRadius = 9999;
    } else if (tag === 'line') {
      type = 'line';
      const x1 = parseFloat(attrs.x1 || '0');
      const y1 = parseFloat(attrs.y1 || '0');
      const x2 = parseFloat(attrs.x2 || '100');
      const y2 = parseFloat(attrs.y2 || '0');
      x = Math.min(x1, x2);
      y = Math.min(y1, y2);
      width = Math.max(1, Math.abs(x2 - x1));
      height = Math.max(1, Math.abs(y2 - y1));
    } else if (tag === 'path' || tag === 'polygon' || tag === 'polyline') {
      type = 'vector';
      let d = attrs.d || '';
      if (tag !== 'path') {
        const nums = (attrs.points || '').match(/-?[\d.]+(?:e-?\d+)?/gi)?.map(Number) || [];
        const pts = [];
        for (let i = 0; i + 1 < nums.length; i += 2) pts.push(`${i ? 'L' : 'M'}${nums[i]} ${nums[i + 1]}`);
        d = pts.join(' ') + (tag === 'polygon' ? ' Z' : '');
      }
      const segments = parsePath(d);
      const b = pathBounds(segments);
      x = b.x; y = b.y;
      width = Math.max(1, b.width); height = Math.max(1, b.height);
      vectorData = serializePath(mapSegments(segments, (px, py) => ({ x: px - b.x, y: py - b.y })));
      vectorViewBox = { x: 0, y: 0, width, height };
    } else if (tag === 'text') {
      type = 'text';
      const content = innerContent.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim() || 'Text';
      const fontSize = parseFloat(attrs['font-size'] || '16');
      y -= fontSize * 0.8; // SVG text y is the baseline
      textData = {
        content,
        fontFamily: attrs['font-family'] || 'Inter, sans-serif',
        fontSize,
        fontWeight: attrs['font-weight'] || '400',
        color: attrs.fill && attrs.fill !== 'none' ? attrs.fill : '#000000',
        textAlign: 'left'
      };
      width = Math.max(80, content.length * 9);
      height = 28;
    }

    const fills = [];
    // SVG's default fill is black; text colour is carried in the text style.
    const rawFill = tag === 'text' ? 'none' : (attrs.fill || '#000000');
    if (rawFill !== 'none' && rawFill !== 'transparent') {
      fills.push({
        type: 'solid',
        color: rawFill === 'currentColor' ? '#38bdf8' : rawFill,
        opacity: parseFloat(attrs['fill-opacity'] || attrs.opacity || '1')
      });
    }

    const strokes = [];
    if (attrs.stroke && attrs.stroke !== 'none') {
      strokes.push({
        color: attrs.stroke,
        width: parseFloat(attrs['stroke-width'] || '1'),
        align: 'center',
        style: attrs['stroke-dasharray'] ? 'dashed' : 'solid'
      });
    }

    return createCIRNode(type, {
      name: attrs.id || `${tag.charAt(0).toUpperCase() + tag.slice(1)} ${index}`,
      parentId,
      transform: {
        x: Math.round((x + offset.x) * 100) / 100,
        y: Math.round((y + offset.y) * 100) / 100,
        width: Math.max(1, Math.round(width * 100) / 100),
        height: Math.max(1, Math.round(height * 100) / 100)
      },
      style: {
        fills,
        strokes,
        cornerRadius
      },
      text: textData,
      vectorData,
      vectorViewBox
    });
  }
}
