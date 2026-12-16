/**
 * Best-effort reader for native Figma design files (.fig).
 *
 * A .fig file is a ZIP archive: `canvas.fig` holds the document, `meta.json`
 * its name, and `images/<sha1>` the image fills. `canvas.fig` starts with the
 * 8-byte tag "fig-kiwi" and a version number, then length-prefixed chunks:
 * chunk 0 is the kiwi schema (https://github.com/evanw/kiwi) and chunk 1 the
 * document message, each deflate- or zstd-compressed. The schema travels with
 * the file, so the message is decoded by interpreting it rather than against a
 * fixed copy of Figma's format.
 *
 * The message is a flat list of nodes (`nodeChanges`); each names its parent
 * and a sort key. Positions are relative to the parent, as in DesignForge.
 *
 * Read: pages, frames (clipping, auto layout), groups, rectangles (per-corner
 * radii), ellipses (arcs), lines, vectors, stars, polygons and boolean results
 * (as paths), text (font, size, weight, line height, letter spacing, alignment,
 * wrapping), solid, linear and radial gradient and image fills, strokes, drop
 * and inner shadows, masks, opacity, visibility, locking and rotation.
 * Not read: per-character text styles (the most common style is used), component
 * properties and instance overrides (instances show their main component's
 * layers), blend modes, blurs, prototype links and variables.
 * Figma does not publish this format; it was checked against files saved by
 * Figma in 2026 (file version 106).
 */
import { decodeBinarySchema, ByteBuffer } from 'kiwi-schema';
import { decompress as zstdDecompress } from 'fzstd';
import { readZipEntries } from './zip_archive.js';
import { createNode, createDefaultTokens, SCHEMA_VERSION } from '../document.js';

const FIG_TAG = 'fig-kiwi';
const MAX_NODES = 200000;

// ─── Decoding ────────────────────────────────────────────────────────────────

async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('This browser does not support decompressing design archives.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A chunk is zstd (magic 28 B5 2F FD) or raw deflate. */
async function unpackChunk(bytes) {
  if (bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd) return zstdDecompress(bytes);
  return inflateRaw(bytes);
}

/** The chunks of a `canvas.fig` blob, after its tag and version. */
export function splitFigChunks(bytes) {
  const tag = new TextDecoder().decode(bytes.subarray(0, 8));
  if (tag !== FIG_TAG) throw new Error('This is not a Figma design file: canvas.fig has no "fig-kiwi" header. FigJam, Slides and other Figma files are not supported.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(8, true);
  const chunks = [];
  let offset = 12;
  while (offset + 4 <= bytes.length) {
    const length = view.getUint32(offset, true);
    if (offset + 4 + length > bytes.length) throw new Error('The Figma file is truncated.');
    chunks.push(bytes.subarray(offset + 4, offset + 4 + length));
    offset += 4 + length;
  }
  if (chunks.length < 2) throw new Error('The Figma file has no document data.');
  return { version, chunks };
}

const PRIMITIVE_READERS = {
  bool: bb => !!bb.readByte(),
  byte: bb => bb.readByte(),
  int: bb => bb.readVarInt(),
  uint: bb => bb.readVarUint(),
  float: bb => bb.readVarFloat(),
  string: bb => bb.readString(),
  int64: bb => bb.readVarInt64(),
  uint64: bb => bb.readVarUint64()
};

/**
 * Decodes a kiwi message by walking the schema, so no code is generated at
 * run time. Returns plain objects; `byte[]` fields become Uint8Arrays.
 */
export function decodeKiwiMessage(schema, bytes, rootName = 'Message') {
  const defs = new Map(schema.definitions.map(d => [d.name, d]));
  const byValue = new Map();
  for (const d of schema.definitions) {
    if (d.kind === 'MESSAGE' || d.kind === 'ENUM') byValue.set(d.name, new Map(d.fields.map(f => [f.value, f])));
  }
  const bb = new ByteBuffer(bytes);

  const readValue = (type) => {
    const primitive = PRIMITIVE_READERS[type];
    if (primitive) return primitive(bb);
    return readDefinition(type);
  };
  const readField = (field) => {
    if (!field.isArray) return readValue(field.type);
    if (field.type === 'byte') return bb.readByteArray();
    const count = bb.readVarUint();
    const out = new Array(count);
    for (let i = 0; i < count; i++) out[i] = readValue(field.type);
    return out;
  };
  function readDefinition(name) {
    const def = defs.get(name);
    if (!def) throw new Error(`The Figma file uses an unknown type "${name}".`);
    if (def.kind === 'ENUM') {
      const value = bb.readVarUint();
      return byValue.get(name).get(value)?.name ?? value;
    }
    const out = {};
    if (def.kind === 'STRUCT') {
      for (const field of def.fields) out[field.name] = readField(field);
      return out;
    }
    const fields = byValue.get(name);
    for (;;) {
      const id = bb.readVarUint();
      if (id === 0) return out;
      const field = fields.get(id);
      if (!field) throw new Error(`The Figma file has a field this reader does not know (${name} #${id}).`);
      out[field.name] = readField(field);
    }
  }
  return readDefinition(rootName);
}

/** The decoded document message of a `canvas.fig` blob. */
export async function decodeFigCanvas(bytes) {
  const { version, chunks } = splitFigChunks(bytes);
  const schema = decodeBinarySchema(new ByteBuffer(await unpackChunk(chunks[0])));
  const message = decodeKiwiMessage(schema, await unpackChunk(chunks[1]));
  return { version, message };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const guidKey = g => (g ? `${g.sessionID}:${g.localID}` : '');
const round = (n, p = 100) => Math.round((Number(n) || 0) * p) / p;
const hexByte = n => Math.max(0, Math.min(255, Math.round(n * 255))).toString(16).padStart(2, '0');
const toHex = bytes => Array.from(bytes || [], b => b.toString(16).padStart(2, '0')).join('');

/** Figma colour (0–1 channels) → '#rrggbb', plus its alpha. */
function figColor(c) {
  if (!c) return { color: '#000000', alpha: 1 };
  return { color: `#${hexByte(c.r ?? 0)}${hexByte(c.g ?? 0)}${hexByte(c.b ?? 0)}`, alpha: c.a ?? 1 };
}
function cssColor(c, opacity = 1) {
  const { color, alpha } = figColor(c);
  const a = round(alpha * opacity, 1000);
  if (a >= 1) return color;
  const n = parseInt(color.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Inverse of a Figma 2×3 affine transform {m00..m12}. */
function invert(t) {
  const { m00 = 1, m01 = 0, m02 = 0, m10 = 0, m11 = 1, m12 = 0 } = t || {};
  const det = m00 * m11 - m01 * m10;
  if (!det) return { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  return {
    m00: m11 / det, m01: -m01 / det, m02: (m01 * m12 - m11 * m02) / det,
    m10: -m10 / det, m11: m00 / det, m12: (m10 * m02 - m00 * m12) / det
  };
}
const apply = (t, x, y) => ({ x: t.m00 * x + t.m01 * y + t.m02, y: t.m10 * x + t.m11 * y + t.m12 });

function imageMime(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return 'image/webp';
  return null;
}
function dataUrl(bytes, mime) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(binary)}`;
}

/**
 * Figma path blob → SVG path data. Commands: 0 close, 1 move, 2 line,
 * 3 quadratic, 4 cubic; coordinates are little-endian float32 in the layer's
 * own space. Quadratic curves become cubic ones.
 */
export function figPathToSvg(bytes) {
  if (!bytes || !bytes.length) return '';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = [];
  let i = 0, cx = 0, cy = 0;
  const f = () => { const v = view.getFloat32(i, true); i += 4; return round(v, 1000); };
  while (i < bytes.length) {
    const cmd = bytes[i++];
    if (cmd === 0) { parts.push('Z'); }
    else if (cmd === 1) { cx = f(); cy = f(); parts.push(`M${cx} ${cy}`); }
    else if (cmd === 2) { cx = f(); cy = f(); parts.push(`L${cx} ${cy}`); }
    else if (cmd === 3) {
      const qx = f(), qy = f(), x = f(), y = f();
      const c1x = round(cx + (2 / 3) * (qx - cx), 1000), c1y = round(cy + (2 / 3) * (qy - cy), 1000);
      const c2x = round(x + (2 / 3) * (qx - x), 1000), c2y = round(y + (2 / 3) * (qy - y), 1000);
      parts.push(`C${c1x} ${c1y} ${c2x} ${c2y} ${x} ${y}`); cx = x; cy = y;
    } else if (cmd === 4) {
      const x1 = f(), y1 = f(), x2 = f(), y2 = f(), x = f(), y = f();
      parts.push(`C${x1} ${y1} ${x2} ${y2} ${x} ${y}`); cx = x; cy = y;
    } else break; // unknown command: stop rather than misread the rest
  }
  return parts.join(' ');
}

const WEIGHTS = [
  [/thin|hairline/i, 100], [/extra\s*light|ultra\s*light/i, 200], [/semi\s*bold|demi\s*bold/i, 600],
  [/extra\s*bold|ultra\s*bold/i, 800], [/black|heavy/i, 900], [/light/i, 300], [/medium/i, 500], [/bold/i, 700]
];
function fontWeight(style = '') {
  for (const [re, w] of WEIGHTS) if (re.test(style)) return String(w);
  return '400';
}

// ─── Conversion ──────────────────────────────────────────────────────────────

class FigConverter {
  constructor(message, images, warnings) {
    this.blobs = message.blobs || [];
    this.images = images;
    this.warnings = warnings;
    this.byId = new Map();
    this.children = new Map();
    for (const n of message.nodeChanges || []) {
      if (n.phase === 'REMOVED') continue;
      const id = guidKey(n.guid);
      this.byId.set(id, n);
      const parent = guidKey(n.parentIndex?.guid);
      if (!parent) continue;
      if (!this.children.has(parent)) this.children.set(parent, []);
      this.children.get(parent).push(n);
    }
    // Siblings are ordered by their fractional-index key, back to front.
    for (const list of this.children.values()) {
      list.sort((a, b) => {
        const pa = a.parentIndex?.position || '', pb = b.parentIndex?.position || '';
        return pa < pb ? -1 : pa > pb ? 1 : 0;
      });
    }
    this.imageUrls = new Map();
  }

  childrenOf(node) { return this.children.get(guidKey(node.guid)) || []; }

  pages() {
    const doc = [...this.byId.values()].find(n => n.type === 'DOCUMENT');
    const canvases = doc ? this.childrenOf(doc) : [...this.byId.values()];
    return canvases.filter(n => n.type === 'CANVAS' && !n.internalOnly);
  }

  imageUrl(hash) {
    const key = toHex(hash);
    if (!key) return null;
    if (this.imageUrls.has(key)) return this.imageUrls.get(key);
    const bytes = this.images.get(`images/${key}`);
    const mime = bytes && imageMime(bytes);
    const url = mime ? dataUrl(bytes, mime) : null;
    if (!url) this.warnings.add('Some image fills were missing from the file or in an unsupported format; they were left empty.');
    this.imageUrls.set(key, url);
    return url;
  }

  paint(p) {
    if (!p || p.visible === false) return null;
    const opacity = p.opacity ?? 1;
    if (p.type === 'SOLID') {
      const { color, alpha } = figColor(p.color);
      return { type: 'solid', color, opacity: round(alpha * opacity, 1000) };
    }
    if (p.type === 'GRADIENT_LINEAR' || p.type === 'GRADIENT_RADIAL' || p.type === 'GRADIENT_ANGULAR' || p.type === 'GRADIENT_DIAMOND') {
      const stops = (p.stops || []).map(s => ({ offset: round(s.position, 1000), color: cssColor(s.color, opacity) }));
      const inv = invert(p.transform);
      const from = apply(inv, 0, 0.5), to = apply(inv, 1, 0.5);
      const type = { GRADIENT_LINEAR: 'linear-gradient', GRADIENT_RADIAL: 'radial-gradient', GRADIENT_ANGULAR: 'angular-gradient', GRADIENT_DIAMOND: 'diamond-gradient' }[p.type];
      return { type, stops, from: { x: round(from.x, 1000), y: round(from.y, 1000) }, to: { x: round(to.x, 1000), y: round(to.y, 1000) }, opacity: 1 };
    }
    if (p.type === 'IMAGE') {
      const url = this.imageUrl(p.image?.hash);
      if (!url) return null;
      if (p.imageScaleMode && p.imageScaleMode !== 'STRETCH') {
        this.warnings.add('Image fills are stretched to their layer; Figma\'s fill, fit, crop and tile modes are not kept.');
      }
      return { type: 'image', url, opacity, fit: String(p.imageScaleMode || 'FILL').toLowerCase() };
    }
    this.warnings.add(`Some ${String(p.type).toLowerCase().replace(/_/g, ' ')} paints are not supported and were skipped.`);
    return null;
  }

  paints(list) { return (list || []).map(p => this.paint(p)).filter(Boolean); }

  strokes(n) {
    const weight = n.strokeWeight ?? 1;
    if (!weight) return [];
    const dashed = Array.isArray(n.dashPattern) && n.dashPattern.length > 0;
    return (n.strokePaints || []).filter(p => p.visible !== false && p.type === 'SOLID').map(p => ({
      color: cssColor(p.color, p.opacity ?? 1),
      width: round(weight),
      align: String(n.strokeAlign || 'CENTER').toLowerCase(),
      style: dashed ? 'dashed' : 'solid'
    }));
  }

  shadows(n) {
    const out = [];
    for (const e of n.effects || []) {
      if (e.visible === false) continue;
      if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
        out.push({ x: round(e.offset?.x), y: round(e.offset?.y), blur: round(e.radius), spread: round(e.spread), color: cssColor(e.color), ...(e.type === 'INNER_SHADOW' ? { inset: true } : {}) });
      } else {
        this.warnings.add('Layer and background blurs are not supported; they were skipped.');
      }
    }
    return out;
  }

  /** x/y/width/height/rotation from Figma's parent-relative transform and size. */
  geometry(n) {
    const t = n.transform || {};
    const w = n.size?.x ?? 0, h = n.size?.y ?? 0;
    const m00 = t.m00 ?? 1, m01 = t.m01 ?? 0, m10 = t.m10 ?? 0, m11 = t.m11 ?? 1;
    let rotation = (Math.atan2(m10, m00) * 180) / Math.PI;
    if (Math.abs(rotation) < 0.01) rotation = 0;
    // DesignForge rotates about the layer's centre, so position the unrotated box around it.
    const cx = m00 * (w / 2) + m01 * (h / 2) + (t.m02 ?? 0);
    const cy = m10 * (w / 2) + m11 * (h / 2) + (t.m12 ?? 0);
    if (m00 * m11 - m01 * m10 < 0) this.warnings.add('Flipped layers were imported without their flip.');
    return { x: round(cx - w / 2), y: round(cy - h / 2), width: round(w), height: round(h), rotation: round(rotation) };
  }

  cornerRadius(n) {
    if (n.rectangleCornerRadiiIndependent) {
      return {
        topLeft: n.rectangleTopLeftCornerRadius || 0, topRight: n.rectangleTopRightCornerRadius || 0,
        bottomRight: n.rectangleBottomRightCornerRadius || 0, bottomLeft: n.rectangleBottomLeftCornerRadius || 0
      };
    }
    return n.cornerRadius || 0;
  }

  layout(n) {
    const mode = n.stackMode === 'HORIZONTAL' ? 'stack-horizontal' : n.stackMode === 'VERTICAL' ? 'stack-vertical' : 'none';
    if (mode === 'none') return {};
    if (n.stackWrap === 'WRAP') {
      // DesignForge auto layout does not wrap: keep Figma's laid-out positions instead.
      this.warnings.add('Wrapping auto-layout frames keep their layers where Figma placed them, without auto layout.');
      return {};
    }
    const left = n.stackHorizontalPadding || 0, top = n.stackVerticalPadding || 0;
    const align = v => (v === 'CENTER' ? 'center' : v === 'MAX' ? 'end' : v === 'BASELINE' ? 'baseline' : 'start');
    const justify = v => (v === 'CENTER' ? 'center' : v === 'MAX' ? 'end' : v === 'SPACE_BETWEEN' || v === 'SPACE_EVENLY' ? 'space-between' : 'start');
    const hug = v => v === 'RESIZE_TO_FIT' || v === 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE';
    const horizontal = mode === 'stack-horizontal';
    const primary = hug(n.stackPrimarySizing) ? 'hug' : 'fixed';
    const counter = hug(n.stackCounterSizing) ? 'hug' : 'fixed';
    return {
      mode,
      gap: n.stackSpacing || 0,
      paddingLeft: left, paddingTop: top,
      paddingRight: n.stackPaddingRight ?? left, paddingBottom: n.stackPaddingBottom ?? top,
      alignItems: align(n.stackCounterAlignItems),
      justifyContent: justify(n.stackPrimaryAlignItems),
      sizingHorizontal: horizontal ? primary : counter,
      sizingVertical: horizontal ? counter : primary
    };
  }

  /** Child sizing inside an auto-layout parent (fill on either axis). */
  childSizing(n, parent) {
    const mode = parent?.stackMode;
    if (mode !== 'HORIZONTAL' && mode !== 'VERTICAL') return {};
    const growPrimary = (n.stackChildPrimaryGrow || 0) > 0;
    const stretch = n.stackChildAlignSelf === 'STRETCH';
    const absolute = n.stackPositioning === 'ABSOLUTE';
    const out = {};
    if (absolute) out.positioning = 'absolute';
    if (mode === 'HORIZONTAL') {
      if (growPrimary) out.sizingHorizontal = 'fill';
      if (stretch) out.sizingVertical = 'fill';
    } else {
      if (growPrimary) out.sizingVertical = 'fill';
      if (stretch) out.sizingHorizontal = 'fill';
    }
    return out;
  }

  /**
   * Text with several styles: the style that covers the most characters
   * (characters past the end of characterStyleIDs, and id 0, use the layer's own).
   */
  dominantTextStyle(n) {
    const td = n.textData || {};
    const table = td.styleOverrideTable || [];
    if (!table.length) return n;
    const ids = td.characterStyleIDs || [];
    const counts = new Map([[0, Math.max(0, (td.characters || '').length - ids.length)]]);
    for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
    let best = 0;
    for (const [id, count] of counts) if (count > (counts.get(best) || 0)) best = id;
    const override = best ? table.find(o => o.styleID === best) : null;
    if (counts.size > 1) this.warnings.add('Text with mixed styles uses its most common style for the whole layer.');
    if (!override) return n;
    const { styleID, ...fields } = override;
    return { ...n, ...fields };
  }

  text(raw, fills) {
    const n = this.dominantTextStyle(raw);
    const solid = (n.fillPaints || []).find(p => p.visible !== false && p.type === 'SOLID');
    const size = n.fontSize || 12;
    const lh = n.lineHeight;
    const baseline = n.derivedTextData?.baselines?.[0];
    let lineHeight;
    if (baseline?.lineHeight) lineHeight = baseline.lineHeight / size; // Figma's own layout: exact
    else if (lh?.units === 'PIXELS') lineHeight = lh.value / size;
    else if (lh?.units === 'RAW') lineHeight = lh.value;
    else if (lh?.units === 'PERCENT' && lh.value !== 100) lineHeight = lh.value / 100;
    else lineHeight = 1.2; // "Auto": the font's own line height, about 1.2 for most fonts
    const ls = n.letterSpacing;
    const letterSpacing = ls?.units === 'PIXELS' ? ls.value : ls?.units === 'PERCENT' ? (ls.value / 100) * size : 0;
    const align = { CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'left' }[n.textAlignHorizontal] || 'left';
    const autoResize = { WIDTH_AND_HEIGHT: 'width', HEIGHT: 'height', TRUNCATE: 'fixed' }[n.textAutoResize] || 'fixed';
    if (n.textAlignHorizontal === 'JUSTIFIED') this.warnings.add('Justified text is left-aligned.');
    const style = n.fontName?.style || '';
    let content = n.textData?.characters ?? n.name ?? '';
    if (n.textCase === 'UPPER') content = content.toUpperCase();
    else if (n.textCase === 'LOWER') content = content.toLowerCase();
    return {
      content,
      fontFamily: n.fontName?.family || 'Inter',
      fontSize: round(size),
      fontWeight: fontWeight(style),
      ...(/italic|oblique/i.test(style) ? { fontStyle: 'italic' } : {}),
      lineHeight: round(lineHeight, 1000),
      letterSpacing: round(letterSpacing),
      textAlign: align,
      autoResize,
      ...(n.textDecoration === 'UNDERLINE' ? { textDecoration: 'underline' } : n.textDecoration === 'STRIKETHROUGH' ? { textDecoration: 'line-through' } : {}),
      color: solid ? cssColor(solid.color, solid.opacity ?? 1) : (fills[0]?.color || '#000000')
    };
  }

  /** Path data for vector-like layers: the fill outline, else the outlined stroke. */
  vectorPaths(n) {
    const geo = list => (list || []).map(g => figPathToSvg(this.blobs[g.commandsBlob]?.bytes)).filter(Boolean).map(d => ({ d }));
    const fill = geo(n.fillGeometry);
    if (fill.length) return { paths: fill, outlinedStroke: false };
    const stroke = geo(n.strokeGeometry);
    return { paths: stroke, outlinedStroke: stroke.length > 0 };
  }

  /** Converts one Figma node (and its subtree) into page nodes; returns the new id. */
  convert(n, page, parentId, parentFig, depth = 0) {
    if (!n || depth > 200) return null;
    if (page.count++ > MAX_NODES) throw new Error('This Figma file has too many layers to import safely.');
    const type = n.type;
    if (type === 'VARIABLE_SET' || type === 'VARIABLE' || type === 'SLICE' || type === 'WIDGET' || type === 'STICKY' || type === 'CONNECTOR') return null;

    const geometry = this.geometry(n);
    const fills = this.paints(n.fillPaints);
    const base = {
      name: n.name || type.toLowerCase(),
      parentId,
      visible: n.visible !== false,
      locked: n.locked === true,
      opacity: n.opacity ?? 1,
      transform: geometry,
      layout: this.childSizing(n, parentFig),
      metadata: { sourceId: guidKey(n.guid), sourceApp: 'figma', figmaType: type }
    };
    const style = { fills, strokes: this.strokes(n), shadows: this.shadows(n), cornerRadius: this.cornerRadius(n) };
    if (Array.isArray(n.dashPattern) && n.dashPattern.length) style.dashPattern = n.dashPattern.map(v => round(v));

    let node;
    let children = this.childrenOf(n);
    const isGroup = type === 'GROUP' || (type === 'FRAME' && n.resizeToFit);
    if (isGroup) {
      node = createNode('group', { ...base, style: { ...style, fills: [] } });
    } else if (type === 'FRAME' || type === 'SECTION' || type === 'SYMBOL' || type === 'COMPONENT' || type === 'COMPONENT_SET' || type === 'INSTANCE') {
      node = createNode('frame', { ...base, layout: { ...this.layout(n), ...base.layout }, style });
      node.clipContent = type === 'SECTION' ? false : n.frameMaskDisabled !== true;
      if (type === 'SYMBOL' || type === 'COMPONENT') node.metadata.figmaComponent = true;
      if (type === 'INSTANCE') {
        const main = this.byId.get(guidKey(n.symbolData?.symbolID));
        if (main) {
          children = this.childrenOf(main);
          if (n.symbolData?.symbolOverrides?.length) this.warnings.add('Component instances show their main component\'s layers; instance overrides are not applied.');
        } else {
          this.warnings.add('Some component instances use components from a library that is not in this file; they were left empty.');
        }
        node.metadata.figmaInstanceOf = guidKey(n.symbolData?.symbolID) || null;
      }
    } else if (type === 'RECTANGLE' || type === 'ROUNDED_RECTANGLE') {
      node = createNode('rectangle', { ...base, style });
    } else if (type === 'ELLIPSE') {
      const arc = n.arcData;
      const full = !arc || (Math.abs((arc.endingAngle || 0) - (arc.startingAngle || 0) - 2 * Math.PI) < 1e-3 && !arc.innerRadius);
      node = createNode('ellipse', {
        ...base, style: { ...style, cornerRadius: 9999 },
        ...(full ? {} : { arcData: { startingAngle: round((arc.startingAngle * 180) / Math.PI), sweepAngle: round(((arc.endingAngle - arc.startingAngle) * 180) / Math.PI), innerRadius: round(arc.innerRadius || 0, 1000) } })
      });
    } else if (type === 'LINE') {
      const weight = Math.max(1, n.strokeWeight || 1);
      const t = { ...geometry, y: round(geometry.y + geometry.height / 2 - weight / 2), height: round(weight) };
      node = createNode('line', { ...base, transform: t, style: { ...style, fills: [] } });
    } else if (type === 'TEXT') {
      node = createNode('text', { ...base, style: { ...style, fills: [] }, text: this.text(n, fills) });
    } else if (type === 'VECTOR' || type === 'STAR' || type === 'REGULAR_POLYGON' || type === 'BOOLEAN_OPERATION') {
      const { paths, outlinedStroke } = this.vectorPaths(n);
      if (!paths.length) return null;
      const vecStyle = outlinedStroke
        ? { ...style, fills: style.strokes.map(s => ({ type: 'solid', color: s.color, opacity: 1 })), strokes: [] }
        : style;
      node = createNode('vector', { ...base, style: vecStyle });
      node.vectorPaths = paths;
      node.vectorViewBox = { x: 0, y: 0, width: geometry.width, height: geometry.height };
      children = []; // boolean results are drawn from their outline
    } else if (children.length) {
      this.warnings.add(`Figma ${type.toLowerCase().replace(/_/g, ' ')} layers were imported as groups.`);
      node = createNode('group', { ...base, style: { ...style, fills: [] } });
    } else {
      this.warnings.add(`Figma ${type.toLowerCase().replace(/_/g, ' ')} layers are not supported and were skipped.`);
      return null;
    }

    if (n.mask) node.isMask = true;
    // createNode gives empty frames and text default sizes; keep Figma's exact box.
    node.transform = { ...node.transform, ...(type === 'LINE' ? {} : geometry) };
    page.nodes[node.id] = node;
    node.childIds = [];
    for (const child of children) {
      const id = this.convert(child, page, node.id, n, depth + 1);
      if (id) node.childIds.push(id);
    }
    return node.id;
  }
}

/** Reads a .fig archive into a DesignForge document. */
export async function readFigArchive(input, fileName = 'Imported Figma file') {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let entries;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    entries = await readZipEntries(bytes, { accept: name => name === 'canvas.fig' || name === 'meta.json' || name.startsWith('images/'), label: 'Figma' });
  } else {
    entries = new Map([['canvas.fig', bytes]]); // older files are the bare canvas
  }
  const canvas = entries.get('canvas.fig');
  if (!canvas) throw new Error('This .fig file has no canvas.fig inside. Save it again from Figma with File › Save local copy.');
  let meta = {};
  try { meta = entries.has('meta.json') ? JSON.parse(new TextDecoder().decode(entries.get('meta.json'))) : {}; } catch { meta = {}; }

  const { message } = await decodeFigCanvas(canvas);
  const warnings = new Set();
  const converter = new FigConverter(message, entries, warnings);
  const pages = [];
  for (const canvasNode of converter.pages()) {
    const page = { id: `page_fig_${pages.length}_${Date.now().toString(36)}`, name: canvasNode.name || `Page ${pages.length + 1}`, route: '/', rootIds: [], nodes: {}, count: 0 };
    for (const child of converter.childrenOf(canvasNode)) {
      const id = converter.convert(child, page, null, canvasNode);
      if (id) page.rootIds.push(id);
    }
    delete page.count;
    if (canvasNode.backgroundColor) page.background = cssColor(canvasNode.backgroundColor, canvasNode.backgroundOpacity ?? 1);
    page.route = pages.length ? `/${page.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `page-${pages.length + 1}`}` : '/';
    pages.push(page);
  }
  const layers = pages.reduce((sum, p) => sum + Object.keys(p.nodes).length, 0);
  if (!layers) throw new Error('No layers were found in this Figma file.');

  return {
    schemaVersion: SCHEMA_VERSION,
    name: meta.file_name || fileName.replace(/\.fig$/i, ''),
    tokens: createDefaultTokens(),
    pages,
    metadata: {
      importedFrom: 'figma',
      importedAt: new Date().toISOString(),
      originalFileName: fileName,
      importWarnings: [...warnings]
    }
  };
}
