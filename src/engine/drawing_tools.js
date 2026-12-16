/**
 * Figma-style drawing tools for the canvas: Pen (P), Pencil (⇧P), Line and
 * Arrow at any angle, Eyedropper (I), opacity keys, copy/paste properties,
 * masks, and dragging vector points in edit mode.
 *
 * installDrawingTools(app) adds the methods to the app; app.js calls the
 * pointer hooks (drawingPointerDown/Move/Up) before its own handlers.
 */
import { createNode } from './document.js';
import { computeWorldBounds } from './layout.js';
import {
  vectorGeometry, smoothSegments, simplifyPoints, nodePathSegments,
  anchorPoints, isVectorNode, mapSegments
} from './vector_path.js';

const CLOSE_DISTANCE = 8; // screen px from the first point closes a pen path

const methods = {
  // ---------------------------------------------------------------- pointer hooks
  drawingPointerDown(e, pt) {
    if (e.button !== 0) return false;
    if (this.currentTool === 'eyedropper') { this.pickColorAt(e.clientX, e.clientY); return true; }
    if (this.currentTool === 'pen') return this.penDown(e, pt);
    if (this.currentTool === 'pencil') {
      this.penState = { pencil: true, points: [pt] };
      this.renderer.penPreview = { segments: [{ cmd: 'M', ...pt }], showAnchors: false };
      return true;
    }
    if (this.isVectorEditMode) return this.vectorPointDown(pt);
    return false;
  },

  drawingPointerMove(e, pt) {
    const pen = this.penState;
    if (pen?.pencil) {
      pen.points.push(pt);
      this.renderer.penPreview = { segments: pen.points.map((p, i) => ({ cmd: i ? 'L' : 'M', ...p })), showAnchors: false };
      this.renderer.render();
      return true;
    }
    if (pen) {
      if (pen.dragging && Math.hypot(pt.x - pen.dragging.x, pt.y - pen.dragging.y) * this.renderer.zoom > 2) {
        this.penSetHandle(pt);
      }
      const first = pen.segments[0];
      const closing = pen.segments.length > 1 && Math.hypot(pt.x - first.x, pt.y - first.y) * this.renderer.zoom <= CLOSE_DISTANCE;
      this.renderer.penPreview = { segments: pen.segments, cursor: pen.dragging ? null : pt, closing };
      this.renderer.render();
      return true;
    }
    if (this.vectorDrag) {
      const d = this.vectorDrag;
      const dx = pt.x - d.start.x, dy = pt.y - d.start.y;
      d.segments = d.original.map((s, i) => {
        if (i === d.index) {
          const moved = { ...s, x: s.x + dx, y: s.y + dy };
          if (s.cmd === 'C') { moved.x2 = s.x2 + dx; moved.y2 = s.y2 + dy; }
          return moved;
        }
        if (i === d.index + 1 && s.cmd === 'C') return { ...s, x1: s.x1 + dx, y1: s.y1 + dy };
        return s;
      });
      this.renderer.penPreview = { segments: d.segments };
      this.renderer.render();
      return true;
    }
    return false;
  },

  drawingPointerUp(e, pt) {
    const pen = this.penState;
    if (pen?.pencil) {
      const points = simplifyPoints(pen.points, 3 / this.renderer.zoom);
      this.penState = null;
      this.renderer.penPreview = null;
      if (points.length > 1) this.createVectorFromSegments(smoothSegments(points), 'Pencil');
      this.setTool('select');
      return true;
    }
    if (pen) { pen.dragging = null; return true; }
    if (this.vectorDrag) {
      const d = this.vectorDrag;
      this.vectorDrag = null;
      this.renderer.penPreview = null;
      if (d.segments) this.applyVectorSegments(d.nodeId, d.segments);
      this.renderer.render();
      return true;
    }
    return false;
  },

  // ---------------------------------------------------------------- pen
  penDown(e, pt) {
    if (!this.penState) this.penState = { segments: [] };
    const pen = this.penState;
    const anchors = pen.segments.length;
    if (anchors > 1) {
      const first = pen.segments[0];
      if (Math.hypot(pt.x - first.x, pt.y - first.y) * this.renderer.zoom <= CLOSE_DISTANCE) {
        pen.segments.push(pen.outHandle
          ? { cmd: 'C', x1: pen.outHandle.x, y1: pen.outHandle.y, x2: first.x, y2: first.y, x: first.x, y: first.y }
          : { cmd: 'L', x: first.x, y: first.y });
        pen.segments.push({ cmd: 'Z' });
        this.finishPen();
        return true;
      }
    }
    if (e.detail >= 2 && anchors > 1) { this.finishPen(); return true; }
    if (!anchors) pen.segments.push({ cmd: 'M', x: pt.x, y: pt.y });
    else if (pen.outHandle) pen.segments.push({ cmd: 'C', x1: pen.outHandle.x, y1: pen.outHandle.y, x2: pt.x, y2: pt.y, x: pt.x, y: pt.y });
    else pen.segments.push({ cmd: 'L', x: pt.x, y: pt.y });
    pen.outHandle = null;
    pen.dragging = { index: pen.segments.length - 1, x: pt.x, y: pt.y };
    this.renderer.penPreview = { segments: pen.segments };
    this.renderer.render();
    return true;
  },

  /** Dragging after placing a point pulls out symmetric bezier handles. */
  penSetHandle(pt) {
    const pen = this.penState;
    const { index, x, y } = pen.dragging;
    pen.outHandle = { x: pt.x, y: pt.y };
    const seg = pen.segments[index];
    const mirror = { x: 2 * x - pt.x, y: 2 * y - pt.y };
    if (seg.cmd === 'L') pen.segments[index] = { cmd: 'C', x1: pen.segments[index - 1]?.x ?? x, y1: pen.segments[index - 1]?.y ?? y, x2: mirror.x, y2: mirror.y, x, y };
    else if (seg.cmd === 'C') pen.segments[index] = { ...seg, x2: mirror.x, y2: mirror.y };
  },

  finishPen() {
    const pen = this.penState;
    this.penState = null;
    this.renderer.penPreview = null;
    if (pen && !pen.pencil && pen.segments.filter(s => s.cmd !== 'Z').length > 1) {
      this.createVectorFromSegments(pen.segments, 'Vector');
    }
    this.setTool('select');
    this.renderer.render();
  },

  cancelPen() {
    if (!this.penState) return false;
    const pen = this.penState;
    if (!pen.pencil && pen.segments.length > 1) return this.finishPen(), true;
    this.penState = null;
    this.renderer.penPreview = null;
    this.renderer.render();
    return true;
  },

  createVectorFromSegments(segments, baseName) {
    const page = this.engine.getActivePage();
    const geo = vectorGeometry(segments);
    const closed = segments.some(s => s.cmd === 'Z');
    const parentId = this.findDropFrame(page, { x: geo.box.x, y: geo.box.y });
    const origin = parentId ? computeWorldBounds(page, parentId) : { x: 0, y: 0 };
    const color = this.defaultTextColorFor(parentId);
    const node = createNode('vector', {
      name: this.nextLayerName(baseName),
      transform: { x: Math.round(geo.box.x - origin.x), y: Math.round(geo.box.y - origin.y), width: geo.box.width, height: geo.box.height },
      style: {
        fills: closed ? [{ type: 'solid', color: '#d9d9d9', opacity: 1 }] : [],
        strokes: [{ color, width: 2, align: 'center', cap: 'round', join: 'round' }]
      }
    });
    node.vectorPaths = geo.vectorPaths;
    node.vectorViewBox = geo.vectorViewBox;
    this.engine.addNode(node, parentId, `Create ${baseName}`);
    this.engine.setSelection([node.id]);
    return node;
  },

  // ---------------------------------------------------------------- line / arrow
  /** Lines are stored as a horizontal box rotated about its centre, like Figma. */
  createLineNode(tool, start, end) {
    const page = this.engine.getActivePage();
    const length = Math.max(1, Math.hypot(end.x - start.x, end.y - start.y));
    const angle = (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const parentId = this.findDropFrame(page, start);
    const origin = parentId ? computeWorldBounds(page, parentId) : { x: 0, y: 0 };
    const node = createNode(tool === 'arrow' ? 'arrow' : 'line', {
      name: this.nextLayerName(tool === 'arrow' ? 'Arrow' : 'Line'),
      transform: { x: Math.round(mid.x - length / 2 - origin.x), y: Math.round(mid.y - 1 - origin.y), width: Math.round(length), height: 2, rotation: Math.round(angle * 10) / 10 },
      style: { fills: [], strokes: [{ color: this.defaultTextColorFor(parentId), width: 2, align: 'center' }] }
    });
    this.engine.addNode(node, parentId, `Create ${node.name}`);
    this.engine.setSelection([node.id]);
  },

  /** Shift while drawing: squares and circles, or lines snapped to 45°. */
  constrainDraw(tool, start, pt, shift) {
    if (!shift) return pt;
    const dx = pt.x - start.x, dy = pt.y - start.y;
    if (tool === 'line' || tool === 'arrow') {
      const len = Math.hypot(dx, dy);
      const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      return { x: start.x + Math.cos(a) * len, y: start.y + Math.sin(a) * len };
    }
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    return { x: start.x + Math.sign(dx || 1) * size, y: start.y + Math.sign(dy || 1) * size };
  },

  // ---------------------------------------------------------------- vector points
  vectorPointDown(pt) {
    const [id, ...rest] = this.engine.getSelection();
    const node = id && !rest.length ? this.engine.getNode(id) : null;
    if (!isVectorNode(node)) return false;
    const page = this.engine.getActivePage();
    const segments = nodePathSegments(node, computeWorldBounds(page, id, new Map()));
    const hit = anchorPoints(segments).find(a => Math.hypot(a.x - pt.x, a.y - pt.y) * this.renderer.zoom <= 7);
    if (!hit) return false;
    this.renderer.vectorEditActiveIndex = hit.index;
    this.vectorDrag = { nodeId: id, index: hit.index, start: pt, original: segments, segments: null };
    return true;
  },

  /** Stores canvas-space segments back on the node, resizing its box to fit. */
  applyVectorSegments(nodeId, segments) {
    const page = this.engine.getActivePage();
    const node = page.nodes[nodeId];
    if (!node) return;
    const geo = vectorGeometry(segments);
    const parent = node.parentId ? computeWorldBounds(page, node.parentId, new Map()) : { x: 0, y: 0 };
    this.engine.updateNodes([{
      nodeId,
      patch: {
        transform: { x: Math.round(geo.box.x - parent.x), y: Math.round(geo.box.y - parent.y), width: geo.box.width, height: geo.box.height },
        vectorViewBox: geo.vectorViewBox,
        vectorPaths: geo.vectorPaths
      }
    }], 'Edit Vector Points');
  },

  // ---------------------------------------------------------------- color, opacity, properties, masks
  startEyedropper() {
    if (!this.engine.getSelection().length) {
      this.showToast('Select a layer first, then press I and click a color.', 'info');
      return;
    }
    this.setTool('eyedropper');
    this.renderer.canvas.style.cursor = 'crosshair';
  },

  pickColorAt(clientX, clientY) {
    const canvas = this.renderer.canvas;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const [r, g, b] = this.renderer.ctx.getImageData(Math.floor((clientX - rect.left) * scale), Math.floor((clientY - rect.top) * scale), 1, 1).data;
    const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
    const updates = this.engine.getSelection().map(id => {
      const node = this.engine.getNode(id);
      if (!node) return null;
      if (node.type === 'text') return { nodeId: id, patch: { text: { color: hex } } };
      const fills = JSON.parse(JSON.stringify(node.style?.fills || []));
      if (fills[0]) fills[0] = { ...fills[0], type: 'solid', color: hex };
      else fills.push({ type: 'solid', color: hex, opacity: 1 });
      return { nodeId: id, patch: { style: { fills } } };
    }).filter(Boolean);
    this.engine.updateNodes(updates, 'Pick Color');
    this.setTool('select');
    this.updateInspector?.();
    this.showToast(`Picked ${hex}`, 'success', 1400);
  },

  setSelectionOpacityFromKey(digit) {
    const ids = this.engine.getSelection();
    if (!ids.length) return;
    const opacity = digit === '0' ? 1 : Number(digit) / 10;
    this.engine.updateNodes(ids.map(nodeId => ({ nodeId, patch: { opacity } })), `Opacity ${Math.round(opacity * 100)}%`);
    this.updateInspector?.();
    this.renderer.render();
  },

  copyProperties() {
    const node = this.engine.getNode(this.engine.getSelection()[0]);
    if (!node) return;
    const { content, ...textStyle } = node.text || {};
    this.propertiesClipboard = JSON.parse(JSON.stringify({ style: node.style || {}, opacity: node.opacity ?? 1, text: node.text ? textStyle : null }));
    this.showToast('Copied properties', 'info', 1400);
  },

  pasteProperties() {
    const props = this.propertiesClipboard;
    if (!props) { this.showToast('Copy properties first (⌥⌘C).', 'info'); return; }
    const updates = this.engine.getSelection().map(nodeId => {
      const node = this.engine.getNode(nodeId);
      if (!node) return null;
      // Arrays (fills, strokes, shadows) replace rather than merge.
      const patch = { style: JSON.parse(JSON.stringify(props.style)), opacity: props.opacity };
      if (node.type === 'text' && props.text) patch.text = { ...props.text };
      return { nodeId, patch };
    }).filter(Boolean);
    this.engine.updateNodes(updates, 'Paste Properties');
    this.updateInspector?.();
    this.renderer.render();
  },

  /** Use as mask: the bottom-most selected layer clips the layers above it. */
  toggleMask() {
    const ids = this.engine.getSelection();
    const page = this.engine.getActivePage();
    if (!ids.length) return;
    const node = page.nodes[ids[0]];
    if (ids.length === 1 && node?.isMask) {
      this.engine.updateNode(node.id, { isMask: false }, 'Remove Mask');
      this.renderer.render();
      return;
    }
    // Figma groups the selection and makes its bottom layer the mask.
    const siblings = node?.parentId ? page.nodes[node.parentId].childIds : page.rootIds;
    const ordered = [...ids].sort((a, b) => siblings.indexOf(a) - siblings.indexOf(b));
    const groupId = ids.length > 1 ? this.engine.groupNodes(ordered, 'Mask group') : null;
    const maskId = ordered[0];
    this.engine.updateNode(maskId, { isMask: true }, 'Use as Mask');
    if (groupId) this.engine.setSelection([groupId]);
    this.updateLayersTree?.();
    this.renderer.render();
  }
};

export function installDrawingTools(app) {
  Object.assign(app, Object.fromEntries(Object.entries(methods).map(([k, fn]) => [k, fn.bind(app)])));
}

export { mapSegments };
