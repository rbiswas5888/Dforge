/**
 * DesignForge AI - Canvas 2D Infinite Workspace Renderer
 * 60fps high performance rendering, viewport culling, guides, handles & hit-testing
 */

import { filtersToCss } from './layer_filters.js';
import { connectionHandle } from './prototype/connections.js';
import { computeWorldBounds, computeGroupBounds } from './layout.js';
import { wrapParagraph } from './text_wrap.js';
import { parseSpecMarkdown, plainInline, specProgress } from './specs.js';
import {
  shapeSpine, variableWidthOutline, scatterStamps, stretchSlices, layoutTextOnPath,
  normalizePattern, patternTileSize, drawPatternTile, normalizeNoise, noisePixels,
  normalizeProgressiveBlur, progressiveBlurBands
} from './draw_effects.js';

/** An offscreen 2D canvas (OffscreenCanvas where available). */
// A stop whose color the canvas cannot read is skipped instead of failing the whole frame.
function addStop(grad, offset, color) {
  try { grad.addColorStop(offset, color); } catch { /* unsupported color */ }
}

function makeCanvas(width, height) {
  const w = Math.max(1, Math.ceil(width)); const h = Math.max(1, Math.ceil(height));
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  if (typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  return null;
}
import { layoutGridGeometry, normalizeLayoutGrid, gridFill } from './layout_grids.js';
import { isVectorNode, nodePathSegments, tracePath, anchorPoints } from './vector_path.js';


// Page backgrounds that mean "not chosen": the canvas uses the theme colour.
const DEFAULT_PAGE_BACKGROUNDS = new Set(['#090d16', '#0d0d0f', '']);
/** A CSS font-family list for canvas: quoted, with a sans-serif fallback. */
export function cssFontFamily(family) {
  const value = String(family || 'Inter').trim();
  if (value.includes(',')) return value;
  const generic = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(value);
  return generic ? value : `"${value.replace(/"/g, '')}", sans-serif`;
}

/**
 * Splits one line of text into lines that fit `maxWidth`, breaking at spaces.
 * `style` is the CSS text-wrap style: 'wrap' (greedy), 'balance' or 'pretty'.
 */
export function wrapTextLine(ctx, line, maxWidth, style = 'wrap') {
  return wrapParagraph(text => ctx.measureText(text).width, line, maxWidth, style);
}

export class CanvasRenderer {
  constructor(canvasElement, commandEngine) {
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext('2d');
    this.engine = commandEngine;

    // Viewport transform
    this.panX = 140;
    this.panY = 90;
    this.zoom = 0.85;
    this.minZoom = 0.05;
    this.maxZoom = 32.0;

    // Direct interaction states
    this.hoveredNodeId = null;
    this.snapGuides = [];
    this.marquee = null; // { startX, startY, currentX, currentY }
    this.showPivotHandle = false; // pivot crosshair hidden by default (Figma parity)
    this.creationPreview = null;
    this.dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    this.outlineViewOnly = false; // Figma Cmd+Y wireframe mode
    this.showPixelGrid = false;   // Figma Shift+' pixel grid mode
    this.isVectorEditMode = false; // Figma Enter / P vector point editing mode
    this.mediaCache = new Map();
    this.tileCache = new Map(); // pattern / noise / brush tiles by settings

    if (typeof window !== 'undefined') {
      this.setupResizeListener();
    }
  }

  setupResizeListener() {
    this.resize = () => {
      const parent = this.canvas?.parentElement;
      const rect = parent ? parent.getBoundingClientRect() : (this.canvas?.getBoundingClientRect?.() || { width: 800, height: 600 });
      this.canvas.width = rect.width * this.dpr;
      this.canvas.height = rect.height * this.dpr;
      if (this.canvas.style) {
        this.canvas.style.width = `${rect.width}px`;
        this.canvas.style.height = `${rect.height}px`;
      }
      this.render();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.resize);
      this.resize();
    }
  }

  // The editor's own theme (body class), not anything stored in the document.
  uiTheme() {
    const cl = typeof document !== 'undefined' ? document.body.classList : null;
    return {
      isLight: Boolean(cl && (cl.contains('theme-axiom-light') || cl.contains('theme-light'))),
      isHighContrast: Boolean(cl && cl.contains('theme-high-contrast'))
    };
  }

  screenToCanvas(screenX, screenY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (screenX - rect.left - this.panX) / this.zoom;
    const y = (screenY - rect.top - this.panY) / this.zoom;
    return { x, y };
  }

  canvasToScreen(canvasX, canvasY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = canvasX * this.zoom + this.panX + rect.left;
    const y = canvasY * this.zoom + this.panY + rect.top;
    return { x, y };
  }

  setZoom(newZoom, centerScreenX, centerScreenY) {
    const targetZoom = Math.min(Math.max(newZoom, this.minZoom), this.maxZoom);
    if (centerScreenX !== undefined && centerScreenY !== undefined) {
      const rect = this.canvas.getBoundingClientRect();
      const mouseX = centerScreenX - rect.left;
      const mouseY = centerScreenY - rect.top;
      this.panX = mouseX - (mouseX - this.panX) * (targetZoom / this.zoom);
      this.panY = mouseY - (mouseY - this.panY) * (targetZoom / this.zoom);
    }
    this.zoom = targetZoom;
    this.render();
  }

  panBy(dx, dy) {
    this.panX += dx;
    this.panY += dy;
    this.render();
  }

  zoomToFit() {
    const page = this.engine.getActivePage();
    if (!page || page.rootIds.length === 0) return;

    const bounds = computeGroupBounds(page, page.rootIds);
    if (!bounds) return;
    this.zoomToBounds(bounds, 1.2);
  }

  /** Centres the view on a canvas-space rectangle and zooms to fit it. */
  zoomToBounds(bounds, maxZoom = 4) {
    if (!bounds || !(bounds.width >= 0) || !(bounds.height >= 0)) return;
    const rect = this.canvas.getBoundingClientRect();
    const padding = 80;
    const availW = rect.width - padding * 2;
    const availH = rect.height - padding * 2;

    const scaleX = availW / bounds.width;
    const scaleY = availH / bounds.height;
    const fitZoom = Math.min(Math.min(scaleX, scaleY), maxZoom);

    this.zoom = Math.min(Math.max(fitZoom, this.minZoom ?? 0.02), this.maxZoom ?? 64);
    this.panX = (rect.width - bounds.width * this.zoom) / 2 - bounds.x * this.zoom;
    this.panY = (rect.height - bounds.height * this.zoom) / 2 - bounds.y * this.zoom;
    this.render();
  }

  render() {
    const { ctx, canvas, zoom, panX, panY, dpr } = this;
    const page = this.engine.getActivePage();
    if (!ctx || !canvas || !page) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const viewW = canvas.width / dpr;
    const viewH = canvas.height / dpr;

    // 1. Clear background
    const { isLight, isHighContrast } = this.uiTheme();

    // The default page background follows the app theme, as Figma's canvas does;
    // a colour the user picked is always used as is.
    const themeCanvas = isHighContrast ? '#000000' : (isLight ? '#F0F0F2' : '#0D0D0F');
    const background = page.background && !DEFAULT_PAGE_BACKGROUNDS.has(String(page.background).toLowerCase()) ? page.background : themeCanvas;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, viewW, viewH);

    // 2. Draw Subtle Infinite Dot Grid
    this.drawGrid(ctx, viewW, viewH);

    // Apply Camera Transform
    ctx.save();
    ctx.translate(panX, panY);
    ctx.scale(zoom, zoom);

    // 3. Render Nodes Recursively starting from Page Root IDs
    const boundsCache = new Map();
    for (const rootId of page.rootIds) {
      this.renderNodeRecursive(ctx, page, rootId, boundsCache);
    }

    // 4. Layout grids (per frame, plus the optional default 12 columns)
    this.drawLayoutGrid(ctx, page, boundsCache);

    // 5. Render Prototype Interaction Connectors
    this.drawPrototypeLinks(ctx, page, boundsCache);
    this.drawConnectionHandle(ctx, page);

    // 6. Render Smart Snap Alignment Guides
    this.drawSnapGuides(ctx);

    // 6.5 Render Persistent User Guides & Advanced Smart Redline Measurements
    if (this.rulerEngine) {
      this.rulerEngine.drawCanvasGuides(ctx);
      this.rulerEngine.drawSmartMeasurements(ctx, page, boundsCache);
    }

    // 7. Render Selection Overlays, Bounding Boxes & Resize Handles
    this.drawSelection(ctx, page, boundsCache);

    // 7.2 Render Hover Highlight Outline (Tree <-> Canvas sync)
    this.drawHoverOutline(ctx, page, boundsCache);

    // 7.5 Render Distance Measurements (Alt/Option measurement mode)
    this.drawDistanceMeasurement(ctx, page, boundsCache);

    // 8. Render Collaborative / Review Comments
    this.drawComments(ctx);

    // 8.5 Render Real-time Multiplayer Remote Collaborator Cursors & Selections
    if (this.collabClient) {
      this.collabClient.drawRemotePeers(ctx);
    }

    // 9. Draw live shape creation preview
    if (this.creationPreview) {
      this.drawCreationPreview(ctx);
    }
    if (this.penPreview) {
      this.drawPenPreview(ctx);
    }

    // 10. Draw Marquee Box if active
    if (this.marquee) {
      this.drawMarquee(ctx);
    }

    ctx.restore();
    ctx.restore();
  }

  drawCreationPreview(ctx) {
    const { x, y, width, height } = this.creationPreview;
    ctx.save();
    ctx.strokeStyle = '#6366F1';
    ctx.fillStyle = 'rgba(99, 102, 241, 0.12)';
    ctx.lineWidth = Math.max(1, 1 / this.zoom);
    ctx.setLineDash([4 / this.zoom, 3 / this.zoom]);
    if (this.creationPreview.tool === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (this.creationPreview.tool === 'line' || this.creationPreview.tool === 'arrow') {
      const { startX, startY, endX, endY } = this.creationPreview;
      ctx.beginPath();
      ctx.moveTo(startX ?? x, startY ?? y);
      ctx.lineTo(endX ?? x + width, endY ?? y + height);
      ctx.stroke();
    } else {
      ctx.fillRect(x, y, width, height);
      ctx.strokeRect(x, y, width, height);
    }
    ctx.restore();
  }


  drawGrid(ctx, w, h) {
    // 1px Pixel Grid (Figma Shift+') when zoomed in
    if (this.showPixelGrid && this.zoom >= 4) {
      const pxSize = this.zoom;
      const pxOffsetX = (this.panX % pxSize + pxSize) % pxSize;
      const pxOffsetY = (this.panY % pxSize + pxSize) % pxSize;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      for (let x = pxOffsetX; x < w; x += pxSize) {
        ctx.moveTo(x, 0); ctx.lineTo(x, h);
      }
      for (let y = pxOffsetY; y < h; y += pxSize) {
        ctx.moveTo(0, y); ctx.lineTo(w, y);
      }
      ctx.stroke();
    }

    const gridSize = 20 * this.zoom;
    if (gridSize < 8) return; // Don't draw if too dense

    const offsetX = (this.panX % gridSize + gridSize) % gridSize;
    const offsetY = (this.panY % gridSize + gridSize) % gridSize;

    const { isLight, isHighContrast } = this.uiTheme();

    ctx.fillStyle = isHighContrast 
      ? 'rgba(255, 255, 255, 0.22)' 
      : (isLight ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.08)');
    for (let x = offsetX; x < w; x += gridSize) {
      for (let y = offsetY; y < h; y += gridSize) {
        ctx.fillRect(Math.floor(x), Math.floor(y), 1.5, 1.5);
      }
    }
  }

  renderNodeRecursive(ctx, page, nodeId, boundsCache) {
    const node = page.nodes[nodeId];
    if (!node || !node.visible) return;

    const bounds = computeWorldBounds(page, nodeId, boundsCache);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;

    ctx.save();
    ctx.globalAlpha = (node.opacity !== undefined ? node.opacity : (node.style?.opacity !== undefined ? node.style.opacity : 1));

    // Rotation around pivot point (defaults to center 0.5, 0.5 - Section 8 & 32.7)
    if (node.transform?.rotation) {
      const px = node.transform?.pivot?.x !== undefined ? node.transform.pivot.x : 0.5;
      const py = node.transform?.pivot?.y !== undefined ? node.transform.pivot.y : 0.5;
      const cx = bounds.x + bounds.width * px;
      const cy = bounds.y + bounds.height * py;
      ctx.translate(cx, cy);
      ctx.rotate((node.transform.rotation * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }

    // Blend mode
    if (node.style?.blendMode && node.style.blendMode !== 'normal') {
      ctx.globalCompositeOperation = node.style.blendMode;
    }

    // Layer filters (blur, brightness, …). Canvas filters work in device
    // pixels, so the blur radius follows the zoom. A parent's filters stay
    // in force for its children: the child's are appended.
    if (node.style?.filters && 'filter' in ctx) {
      const own = filtersToCss(node.style.filters, (this.zoom || 1) * (this.dpr || 1));
      if (own) ctx.filter = ctx.filter && ctx.filter !== 'none' ? `${ctx.filter} ${own}` : own;
    }

    // Check if Frame requires title header rendered above it
    if (node.type === 'frame' && !node.parentId) {
      this.drawFrameHeader(ctx, node, bounds);
    }

    // Special rendering for Boolean Groups (Union, Subtract, Intersect, Exclude)
    if (node.type === 'boolean_group') {
      this.renderBooleanGroup(ctx, page, node, bounds, boundsCache);
      ctx.restore();
      return;
    }

    // Shadows
    if (node.style?.shadows && node.style.shadows.length > 0) {
      for (const shadow of node.style.shadows) {
        ctx.shadowColor = shadow.color || 'rgba(0,0,0,0.4)';
        ctx.shadowBlur = shadow.blur || 12;
        ctx.shadowOffsetX = shadow.x || 0;
        ctx.shadowOffsetY = shadow.y || 4;
      }
    }

    // Draw Shape Geometry / Fill / Corner Radius
    const radius = node.style?.cornerRadius !== undefined ? node.style.cornerRadius : 0;
    ctx.beginPath();
    this.buildShapePath(ctx, node, bounds, radius);

    const effects = (node.style?.effects || []).filter(e => e && e.visible !== false);
    if (!this.outlineViewOnly) {
      for (const e of effects) if (e.type === 'progressive-blur' && e.mode === 'background') this.applyProgressiveBlur(ctx, node, bounds, e);
      ctx.beginPath();
      this.buildShapePath(ctx, node, bounds, radius);
    }

    // Outline View Mode (Figma Cmd+Y): skip fills and render wireframe stroke
    if (this.outlineViewOnly) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(0.75, 1 / (this.zoom || 1));
      ctx.setLineDash([]);
      ctx.stroke();
    } else {
      // Fills (Solid, Linear, Radial, Angular, Diamond, Image, Video)
      if (node.style?.fills && node.style.fills.length > 0) {
        for (const fill of node.style.fills) {
          if (fill.visible === false) continue;
          ctx.save();
          ctx.globalAlpha *= Math.max(0, Math.min(1, Number(fill.opacity ?? 1)));
          if (fill.blendMode && fill.blendMode !== 'normal') {
            ctx.globalCompositeOperation = fill.blendMode;
          }
          if (fill.type === 'linear-gradient' || fill.type === 'gradient') {
            // Direction: optional from/to points as fractions of the layer box; else diagonal.
            const from = fill.from || { x: 0, y: 0 };
            const to = fill.to || { x: 1, y: 1 };
            const grad = ctx.createLinearGradient(
              bounds.x + from.x * bounds.width, bounds.y + from.y * bounds.height,
              bounds.x + to.x * bounds.width, bounds.y + to.y * bounds.height
            );
            const stops = fill.stops || [{ offset: 0, color: fill.color || '#3b82f6' }, { offset: 1, color: '#8b5cf6' }];
            for (const s of stops) {
              addStop(grad, Math.max(0, Math.min(1, s.offset)), s.color);
            }
            ctx.fillStyle = grad;
            ctx.fill();
          } else if (fill.type === 'radial-gradient') {
            // Optional center and radius ({x, y} fractions of the layer box) draw an ellipse.
            const cx = bounds.x + (fill.center?.x ?? 0.5) * bounds.width;
            const cy = bounds.y + (fill.center?.y ?? 0.5) * bounds.height;
            const stops = fill.stops || [{ offset: 0, color: fill.color || '#3b82f6' }, { offset: 1, color: '#8b5cf6' }];
            const rx = fill.radius ? fill.radius.x * bounds.width : Math.max(bounds.width, bounds.height) / 2;
            const ry = fill.radius ? fill.radius.y * bounds.height : rx;
            if (rx > 0 && ry > 0) {
              ctx.translate(cx, cy);
              ctx.scale(rx, ry);
              const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
              for (const s of stops) addStop(grad, Math.max(0, Math.min(1, s.offset)), s.color);
              ctx.fillStyle = grad;
              ctx.fill();
            }
          } else if (fill.type === 'angular-gradient' || fill.type === 'conic-gradient') {
            const cx = bounds.x + (fill.center?.x ?? 0.5) * bounds.width;
            const cy = bounds.y + (fill.center?.y ?? 0.5) * bounds.height;
            if (typeof ctx.createConicGradient === 'function') {
              // angle: CSS "from" degrees, 0 pointing up (the canvas starts at 3 o'clock, kept when angle is unset).
              const grad = ctx.createConicGradient(Number.isFinite(fill.angle) ? (fill.angle - 90) * Math.PI / 180 : 0, cx, cy);
              const stops = fill.stops || [{ offset: 0, color: fill.color || '#3b82f6' }, { offset: 1, color: '#8b5cf6' }];
              for (const s of stops) {
                addStop(grad, s.offset, s.color);
              }
              ctx.fillStyle = grad;
              ctx.fill();
            } else {
              const r = Math.max(bounds.width, bounds.height) / 2;
              const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1, r));
              const stops = fill.stops || [{ offset: 0, color: fill.color || '#3b82f6' }, { offset: 1, color: '#8b5cf6' }];
              for (const s of stops) addStop(grad, s.offset, s.color);
              ctx.fillStyle = grad;
              ctx.fill();
            }
          } else if (fill.type === 'diamond-gradient') {
            const cx = bounds.x + bounds.width / 2;
            const cy = bounds.y + bounds.height / 2;
            const r = Math.hypot(bounds.width, bounds.height) / 2;
            const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1, r));
            const stops = fill.stops || [{ offset: 0, color: fill.color || '#3b82f6' }, { offset: 1, color: '#8b5cf6' }];
            for (const s of stops) addStop(grad, s.offset, s.color);
            ctx.fillStyle = grad;
            ctx.fill();
          } else if (fill.type === 'image' || fill.type === 'video') {
            ctx.clip();
            this.drawMediaFill(ctx, fill, bounds);
          } else if (fill.type === 'pattern') {
            const pattern = this.patternFor(ctx, { color: fill.color, ...(fill.pattern || {}) }, page, node);
            ctx.fillStyle = pattern || fill.pattern?.color || '#94a3b8';
            ctx.fill();
          } else if (fill.type === 'noise') {
            const grain = this.noisePatternFor(ctx, { color: fill.color, ...(fill.noise || {}) });
            if (grain) { ctx.fillStyle = grain; ctx.fill(); }
          } else {
            ctx.fillStyle = fill.color || '#334155';
            ctx.fill();
          }
          ctx.restore();
        }
      }
    }

    // Reset shadow before stroke/clipping
    ctx.shadowColor = 'transparent';

    // Grain effects sit on the fills, inside the shape (Figma's order: noise / texture, then strokes).
    if (!this.outlineViewOnly) {
      for (const e of effects) {
        if (e.type !== 'noise' && e.type !== 'texture') continue;
        const grain = this.noisePatternFor(ctx, e.type === 'texture' ? { kind: 'mono', density: 0.65, opacity: 0.25, ...e, size: Math.max(2, Number(e.size) || 4) } : e);
        if (!grain) continue;
        ctx.save();
        ctx.beginPath();
        this.buildShapePath(ctx, node, bounds, radius);
        if (e.clipToShape !== false) ctx.clip();
        if (e.type === 'texture' && 'filter' in ctx) ctx.filter = `blur(${Math.max(0.5, (Number(e.radius) || 1) * (this.zoom || 1))}px)`;
        if (e.blendMode) ctx.globalCompositeOperation = e.blendMode;
        ctx.fillStyle = grain;
        ctx.fill();
        ctx.restore();
      }
      ctx.beginPath();
      this.buildShapePath(ctx, node, bounds, radius);
    }

    // Strokes (Multi-stroke stack, alignments, per-side weights, caps, joins, dash patterns)
    if (node.style?.strokes && node.style.strokes.length > 0) {
      for (const stroke of node.style.strokes) {
        if (stroke.visible === false) continue;
        ctx.save();
        ctx.strokeStyle = stroke.color || '#3b82f6';
        ctx.lineWidth = stroke.width || 1;
        ctx.lineCap = stroke.strokeCap || stroke.cap || 'butt';
        ctx.lineJoin = stroke.strokeJoin || stroke.join || 'miter';
        if (stroke.opacity !== undefined && stroke.opacity < 1) {
          ctx.globalAlpha *= Math.max(0, Math.min(1, Number(stroke.opacity)));
        }
        const dash = stroke.dashPattern || stroke.dash;
        if (stroke.style === 'dashed' || dash) {
          ctx.setLineDash(Array.isArray(dash) ? dash : [6, 4]);
        } else {
          ctx.setLineDash([]);
        }

        const align = stroke.align || stroke.strokeAlign || 'center';
        if ((stroke.widthProfile || stroke.brush) && this.drawCustomStroke(ctx, page, node, bounds, stroke)) {
          // drawn as variable width / brush (always centred on the path, as in Figma)
        } else if (align === 'inside') {
          ctx.save();
          ctx.clip();
          ctx.lineWidth = (stroke.width || 1) * 2;
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.stroke();
        }

        // Per-side strokeWeights support for frames/rectangles when defined
        const weights = stroke.strokeWeights || node.style?.strokeWeights;
        if (weights && typeof weights === 'object' && (node.type === 'rectangle' || node.type === 'frame')) {
          ctx.save();
          ctx.beginPath();
          if (weights.top > 0) {
            ctx.lineWidth = weights.top;
            ctx.beginPath();
            ctx.moveTo(bounds.x, bounds.y);
            ctx.lineTo(bounds.x + bounds.width, bounds.y);
            ctx.stroke();
          }
          if (weights.right > 0) {
            ctx.lineWidth = weights.right;
            ctx.beginPath();
            ctx.moveTo(bounds.x + bounds.width, bounds.y);
            ctx.lineTo(bounds.x + bounds.width, bounds.y + bounds.height);
            ctx.stroke();
          }
          if (weights.bottom > 0) {
            ctx.lineWidth = weights.bottom;
            ctx.beginPath();
            ctx.moveTo(bounds.x, bounds.y + bounds.height);
            ctx.lineTo(bounds.x + bounds.width, bounds.y + bounds.height);
            ctx.stroke();
          }
          if (weights.left > 0) {
            ctx.lineWidth = weights.left;
            ctx.beginPath();
            ctx.moveTo(bounds.x, bounds.y);
            ctx.lineTo(bounds.x, bounds.y + bounds.height);
            ctx.stroke();
          }
          ctx.restore();
        }

        ctx.restore();
      }
      ctx.setLineDash([]);
      if (node.type === 'arrow' || node.arrowEnd) this.drawArrowHead(ctx, node, bounds);
    }

    // Text rendering
    if (node.type === 'text' && node.text) {
      if (node.text.path) this.drawTextOnPath(ctx, page, node, bounds, boundsCache);
      else this.drawTextNode(ctx, node, bounds);
    }

    if (node.embed) this.drawEmbedBadge(ctx, node, bounds);
    if (node.type === 'spec' && node.spec) this.drawSpecCard(ctx, page, node, bounds, boundsCache);

    // Clip children inside frames
    const shouldClip = node.type === 'frame' && node.clipContent !== false;
    if (shouldClip && (radius > 0 || typeof radius === 'object')) {
      ctx.save();
      ctx.beginPath();
      this.roundRectPath(ctx, bounds.x, bounds.y, bounds.width, bounds.height, radius);
      ctx.clip();
    }

    // Render Children
    if (node.childIds && node.childIds.length > 0) {
      // A mask layer clips the layers stacked above it, and is not drawn itself.
      let masks = 0;
      for (const childId of node.childIds) {
        const child = page.nodes[childId];
        if (child?.isMask && child.visible !== false) {
          const mb = computeWorldBounds(page, childId, boundsCache);
          ctx.save();
          masks++;
          ctx.beginPath();
          this.buildShapePath(ctx, child, mb);
          ctx.clip();
          continue;
        }
        this.renderNodeRecursive(ctx, page, childId, boundsCache);
      }
      while (masks-- > 0) ctx.restore();
    }

    if (shouldClip && (radius > 0 || typeof radius === 'object')) {
      ctx.restore();
    }

    if (!this.outlineViewOnly) {
      for (const e of effects) if (e.type === 'progressive-blur' && e.mode !== 'background') this.applyProgressiveBlur(ctx, node, bounds, e);
    }

    ctx.restore();
  }

  // ------------------------------------------------------------ Specs

  /**
   * A Markdown spec card: header with status and to-do progress, then the blocks.
   * Dashed connectors run to the frames it is linked to.
   */
  drawSpecCard(ctx, page, node, bounds, boundsCache) {
    const spec = node.spec;
    const z = this.zoom || 1;
    const pad = 16;
    ctx.save();
    // Links to the frames it describes.
    ctx.strokeStyle = 'rgba(180, 140, 20, 0.7)';
    ctx.lineWidth = 1.25 / z;
    ctx.setLineDash([5 / z, 4 / z]);
    for (const id of spec.linkedIds || []) {
      if (!page.nodes[id]) continue;
      const fb = computeWorldBounds(page, id, boundsCache);
      const fx = fb.x + fb.width < bounds.x ? fb.x + fb.width : fb.x > bounds.x + bounds.width ? fb.x : fb.x + fb.width / 2;
      ctx.beginPath();
      ctx.moveTo(bounds.x, bounds.y + 22);
      ctx.lineTo(fx, Math.min(Math.max(bounds.y + 22, fb.y), fb.y + fb.height));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.rect(bounds.x, bounds.y, bounds.width, bounds.height);
    ctx.clip();
    // Header.
    const status = spec.status || 'draft';
    const statusColor = { draft: '#a16207', review: '#1d4ed8', approved: '#15803d' }[status] || '#a16207';
    ctx.fillStyle = '#78350f';
    ctx.font = `600 11px ${cssFontFamily('Inter')}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText('SPEC', bounds.x + pad, bounds.y + 12);
    ctx.fillStyle = statusColor;
    ctx.fillText(status.toUpperCase(), bounds.x + pad + 40, bounds.y + 12);
    const prog = specProgress(spec.markdown);
    if (prog.total) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#78350f';
      ctx.fillText(`${prog.done}/${prog.total} done`, bounds.x + bounds.width - pad, bounds.y + 12);
      ctx.textAlign = 'left';
    }
    let y = bounds.y + 34;
    const maxW = bounds.width - pad * 2;
    const bottom = bounds.y + bounds.height - 8;
    for (const b of parseSpecMarkdown(spec.markdown)) {
      if (y > bottom) break;
      if (b.type === 'hr') { ctx.fillStyle = '#e5d38a'; ctx.fillRect(bounds.x + pad, y + 6, maxW, 1); y += 14; continue; }
      const size = { h1: 20, h2: 17, h3: 15 }[b.type] || (b.type === 'code' ? 12 : 13);
      const weight = b.type.startsWith('h') ? '700' : '400';
      ctx.font = `${weight} ${size}px ${b.type === 'code' ? 'ui-monospace, monospace' : cssFontFamily('Inter')}`;
      ctx.fillStyle = b.type === 'quote' ? '#6b5a1f' : '#1f2937';
      let indent = 0;
      if (b.type === 'ul' || b.type === 'ol' || b.type === 'todo') {
        indent = 18;
        const mark = b.type === 'ul' ? '•' : b.type === 'ol' ? `${b.n}.` : null;
        if (mark) ctx.fillText(mark, bounds.x + pad, y);
        else {
          ctx.strokeStyle = '#92400e'; ctx.lineWidth = 1;
          ctx.strokeRect(bounds.x + pad + 0.5, y + 2.5, 11, 11);
          if (b.checked) { ctx.beginPath(); ctx.moveTo(bounds.x + pad + 2.5, y + 8); ctx.lineTo(bounds.x + pad + 5.5, y + 11); ctx.lineTo(bounds.x + pad + 10, y + 4.5); ctx.stroke(); }
        }
      }
      if (b.type === 'quote') { ctx.fillStyle = '#e5d38a'; ctx.fillRect(bounds.x + pad, y, 3, size * 1.45); ctx.fillStyle = '#6b5a1f'; indent = 12; }
      const text = b.type === 'code' ? b.text : plainInline(b.text);
      const lines = b.type === 'code' ? text.split('\n') : text.split('\n').flatMap(l => wrapTextLine(ctx, l, maxW - indent));
      if (b.type === 'code') { ctx.fillStyle = 'rgba(120, 53, 15, 0.08)'; ctx.fillRect(bounds.x + pad - 4, y - 4, maxW + 8, lines.length * size * 1.45 + 8); ctx.fillStyle = '#1f2937'; }
      if (b.type === 'todo' && b.checked) ctx.fillStyle = '#6b7280';
      for (const line of lines) {
        if (y > bottom) break;
        ctx.fillText(line, bounds.x + pad + indent, y);
        y += size * 1.45;
      }
      y += b.type.startsWith('h') ? 8 : b.type === 'code' ? 12 : 4;
    }
    ctx.restore();
  }

  // ------------------------------------------------------------ Draw tools and procedural effects

  /** A cached CanvasPattern for a pattern fill (built-in tile, or another layer as the tile). */
  patternFor(ctx, rawPattern, page, node) {
    const p = normalizePattern(rawPattern);
    let tile = null; let key = null;
    if (p.shape === 'layer' && p.sourceNodeId && page?.nodes[p.sourceNodeId] && p.sourceNodeId !== node.id) {
      const src = page.nodes[p.sourceNodeId];
      // A layer cannot tile itself or one of its ancestors.
      for (let cur = node; cur; cur = cur.parentId ? page.nodes[cur.parentId] : null) if (cur.id === src.id) return null;
      const box = computeWorldBounds(page, src.id, new Map());
      const size = patternTileSize(p, box);
      key = `layer:${src.id}:${JSON.stringify(p)}:${JSON.stringify(src.style || {})}:${box.width}x${box.height}`;
      tile = this.tileCache.get(key);
      if (!tile) {
        tile = makeCanvas(size.width, size.height);
        const tctx = tile?.getContext('2d');
        if (!tctx) return null;
        tctx.scale(p.scale, p.scale);
        tctx.translate(-box.x, -box.y);
        const hidden = src.visible; src.visible = true;
        const zoom = this.zoom; this.zoom = 1;
        try { this.renderNodeRecursive(tctx, page, src.id, new Map()); } finally { src.visible = hidden; this.zoom = zoom; }
        this.cacheTile(key, tile);
      }
    } else {
      key = `pattern:${JSON.stringify(p)}`;
      tile = this.tileCache.get(key);
      if (!tile) {
        const size = patternTileSize(p);
        tile = makeCanvas(size.width, size.height);
        const tctx = tile?.getContext('2d');
        if (!tctx) return null;
        drawPatternTile(tctx, p);
        this.cacheTile(key, tile);
      }
    }
    const pattern = ctx.createPattern?.(tile, 'repeat');
    if (pattern && p.rotation && typeof DOMMatrix !== 'undefined' && pattern.setTransform) pattern.setTransform(new DOMMatrix().rotate(p.rotation));
    return pattern || null;
  }

  /** A cached CanvasPattern of seeded grain. */
  noisePatternFor(ctx, rawNoise) {
    const n = normalizeNoise(rawNoise);
    const key = `noise:${JSON.stringify(n)}`;
    let tile = this.tileCache.get(key);
    if (!tile) {
      const size = 128;
      tile = makeCanvas(size, size);
      const tctx = tile?.getContext('2d');
      if (!tctx || typeof ImageData === 'undefined') return null;
      tctx.putImageData(new ImageData(noisePixels(size, size, n), size, size), 0, 0);
      this.cacheTile(key, tile);
    }
    return ctx.createPattern?.(tile, 'repeat') || null;
  }

  cacheTile(key, tile) {
    this.tileCache.set(key, tile);
    if (this.tileCache.size > 64) this.tileCache.delete(this.tileCache.keys().next().value);
  }

  /** Rendered artwork of a layer (brush source), cached by its style and size. */
  layerArt(page, nodeId) {
    const src = page?.nodes[nodeId];
    if (!src) return null;
    const box = computeWorldBounds(page, src.id, new Map());
    const key = `art:${src.id}:${JSON.stringify(src.style || {})}:${JSON.stringify(src.vectorPaths || '')}:${box.width}x${box.height}`;
    let art = this.tileCache.get(key);
    if (!art) {
      art = makeCanvas(box.width, box.height);
      const actx = art?.getContext('2d');
      if (!actx) return null;
      actx.translate(-box.x, -box.y);
      const hidden = src.visible; src.visible = true;
      const zoom = this.zoom; this.zoom = 1;
      try { this.renderNodeRecursive(actx, page, src.id, new Map()); } finally { src.visible = hidden; this.zoom = zoom; }
      this.cacheTile(key, art);
    }
    return { canvas: art, width: box.width, height: box.height };
  }

  /**
   * Variable-width strokes (width profiles) and brushes. Returns false when the layer has
   * no path to follow, so the normal stroke is drawn instead.
   */
  drawCustomStroke(ctx, page, node, bounds, stroke) {
    const spines = shapeSpine(node, bounds, Math.max(1, 3 / (this.zoom || 1)));
    if (!spines.length) return false;
    const weight = Math.max(0.5, Number(stroke.width) || 1);
    const brush = stroke.brush || null;
    ctx.save();
    ctx.setLineDash([]);
    for (const spine of spines) {
      if (brush?.type === 'scatter') {
        const art = brush.sourceNodeId ? this.layerArt(page, brush.sourceNodeId) : null;
        const size = Math.max(1, Number(brush.size) || weight * 4);
        for (const st of scatterStamps(spine, { spacing: Number(brush.spacing) || size * 1.25, scale: 1, scaleJitter: Number(brush.scaleJitter) || 0, rotate: brush.rotate !== false, rotationJitter: Number(brush.rotationJitter) || 0, offsetJitter: Number(brush.offsetJitter) || 0, seed: brush.seed || 3 })) {
          ctx.save();
          ctx.translate(st.x, st.y);
          ctx.rotate(st.angle);
          ctx.scale(st.scale, st.scale);
          if (art) {
            const k = size / Math.max(art.width, art.height);
            ctx.drawImage(art.canvas, -art.width * k / 2, -art.height * k / 2, art.width * k, art.height * k);
          } else {
            ctx.fillStyle = stroke.color || '#3b82f6';
            ctx.beginPath(); ctx.arc(0, 0, size / 2, 0, Math.PI * 2); ctx.fill();
          }
          ctx.restore();
        }
      } else if (brush?.type === 'stretch' && brush.sourceNodeId) {
        const art = this.layerArt(page, brush.sourceNodeId);
        if (!art) continue;
        const thickness = Math.max(1, Number(brush.size) || weight * 4);
        for (const sl of stretchSlices(spine, Math.max(8, Math.round(spine.length / 2)))) {
          ctx.save();
          ctx.translate(sl.x, sl.y);
          ctx.rotate(sl.angle);
          ctx.drawImage(art.canvas, sl.sx * art.width, 0, Math.max(1, sl.sw * art.width), art.height, 0, -thickness / 2, sl.length + 0.6, thickness);
          ctx.restore();
        }
      } else {
        // Width profile (or a built-in stretch brush such as 'ink' without artwork).
        const profile = stroke.widthProfile || (brush?.type === 'stretch' ? (brush.profile || 'ink') : 'uniform');
        const outline = variableWidthOutline(spine, weight, profile, { wiggle: Number(stroke.wiggle) || 0, frequency: Number(stroke.frequency) || 0, seed: stroke.seed || 7 });
        if (outline.length < 3) continue;
        ctx.fillStyle = stroke.color || '#3b82f6';
        ctx.beginPath();
        outline.forEach((pt, i) => (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
    return true;
  }

  /**
   * Text on a path: `text.path = { sourceNodeId, startOffset, align, side, baselineShift }`
   * follows another layer's outline; `{ shape: 'circle' }` follows this layer's own box.
   */
  drawTextOnPath(ctx, page, node, bounds, boundsCache) {
    const t = node.text;
    const cfg = t.path || {};
    const source = cfg.sourceNodeId ? page.nodes[cfg.sourceNodeId] : null;
    const spine = source
      ? shapeSpine(source, computeWorldBounds(page, source.id, boundsCache))[0]
      : shapeSpine({ type: cfg.shape === 'line' ? 'line' : 'ellipse' }, bounds)[0];
    if (!spine) return this.drawTextNode(ctx, node, bounds);
    ctx.save();
    ctx.fillStyle = t.color || '#f8fafc';
    const size = t.fontSize || 16;
    ctx.font = `${t.fontWeight || '400'} ${size}px ${cssFontFamily(t.fontFamily)}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = cfg.side === 'below' ? 'top' : 'alphabetic';
    const { glyphs } = layoutTextOnPath(String(t.content || '').replace(/\n/g, ' '), spine, ch => ctx.measureText(ch).width, {
      startOffset: cfg.startOffset ?? 0, align: cfg.align || 'start', side: cfg.side || 'above',
      baselineShift: Number(cfg.baselineShift) || 0, letterSpacing: Number(t.letterSpacing) || 0
    });
    for (const g of glyphs) {
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.angle);
      ctx.fillText(g.ch, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  /**
   * Progressive blur: the area under (background) or of (layer) the layer is blurred in
   * bands whose radius runs from startRadius to endRadius along the start→end direction.
   */
  applyProgressiveBlur(ctx, node, bounds, rawEffect) {
    const e = normalizeProgressiveBlur(rawEffect);
    if (!('filter' in ctx) || !ctx.getTransform || (!e.startRadius && !e.endRadius)) return;
    const m = ctx.getTransform();
    if (Math.abs(m.b) > 1e-6 || Math.abs(m.c) > 1e-6) return; // rotated layers: skipped (no axis-aligned copy)
    const scale = m.a || 1;
    const pad = Math.max(e.startRadius, e.endRadius) * 2;
    const dx = Math.floor(m.a * (bounds.x - pad) + m.e); const dy = Math.floor(m.d * (bounds.y - pad) + m.f);
    const dw = Math.ceil(m.a * (bounds.width + pad * 2)); const dh = Math.ceil(m.d * (bounds.height + pad * 2));
    const canvas = ctx.canvas;
    if (!canvas || dw <= 0 || dh <= 0) return;
    const copy = makeCanvas(dw, dh);
    const cctx = copy?.getContext('2d');
    if (!cctx) return;
    cctx.drawImage(canvas, dx, dy, dw, dh, 0, 0, dw, dh);
    for (const band of progressiveBlurBands(bounds, e, 12)) {
      if (band.radius <= 0.05) continue;
      ctx.save();
      ctx.beginPath();
      band.polygon.forEach((pt, i) => (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.clip();
      ctx.beginPath();
      if (e.mode === 'background') this.buildShapePath(ctx, node, bounds);
      else ctx.rect(bounds.x, bounds.y, bounds.width, bounds.height);
      ctx.clip();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.shadowColor = 'transparent';
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = `blur(${band.radius * scale}px)`;
      ctx.drawImage(copy, dx, dy);
      ctx.restore();
    }
  }

  /** Adds the node's outline to the current path (shared by fills, strokes and masks). */
  buildShapePath(ctx, node, bounds, radius = node.style?.cornerRadius ?? 0) {
    if (node.type === 'ellipse') {
      ctx.ellipse(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, bounds.width / 2, bounds.height / 2, 0, 0, Math.PI * 2);
    } else if (node.type === 'star') {
      const outerR = Math.min(bounds.width, bounds.height) / 2;
      this.drawStarPath(ctx, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, node.starPoints || 5, outerR, outerR * (node.starInnerRadius || 0.45));
    } else if (node.type === 'polygon') {
      this.drawPolygonPath(ctx, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, node.polygonSides || 3, Math.min(bounds.width, bounds.height) / 2);
    } else if (isVectorNode(node)) {
      tracePath(ctx, nodePathSegments(node, bounds));
    } else if (node.type === 'line' || node.type === 'arrow') {
      ctx.moveTo(bounds.x, bounds.y + bounds.height / 2);
      ctx.lineTo(bounds.x + bounds.width, bounds.y + bounds.height / 2);
    } else if (radius > 0 || (typeof radius === 'object' && radius !== null)) {
      this.roundRectPath(ctx, bounds.x, bounds.y, bounds.width, bounds.height, radius);
    } else {
      ctx.rect(bounds.x, bounds.y, bounds.width, bounds.height);
    }
  }

  drawArrowHead(ctx, node, bounds) {
    const stroke = (node.style?.strokes || []).find(item => item.visible !== false);
    const width = stroke?.width || 2;
    const size = Math.max(8, width * 4);
    const x = bounds.x + bounds.width, y = bounds.y + bounds.height / 2;
    ctx.save();
    ctx.fillStyle = stroke?.color || '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - size, y - size / 2);
    ctx.lineTo(x - size, y + size / 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** Pen / pencil path being drawn, with its anchors and the rubber-band segment. */
  drawPenPreview(ctx) {
    const { segments = [], cursor, closing } = this.penPreview;
    const px = 1 / this.zoom;
    ctx.save();
    ctx.strokeStyle = '#0d99ff';
    ctx.lineWidth = 1.5 * px;
    ctx.beginPath();
    tracePath(ctx, segments);
    const last = [...segments].reverse().find(s => s.cmd !== 'Z');
    if (cursor && last) ctx.lineTo(cursor.x, cursor.y);
    ctx.stroke();
    if (this.penPreview.showAnchors !== false) {
      for (const [i, a] of anchorPoints(segments).entries()) {
        ctx.beginPath();
        ctx.arc(a.x, a.y, (i === 0 && closing ? 5 : 3.5) * px, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawFrameHeader(ctx, node, bounds) {
    ctx.save();
    ctx.fillStyle = '#64748b';
    ctx.font = '500 11px Inter, sans-serif';
    ctx.fillText(node.name || 'Frame', bounds.x, bounds.y - 7);
    ctx.restore();
  }

  drawMediaFill(ctx, fill, bounds) {
    if (!fill.url) return;
    let media = this.mediaCache.get(fill.url);
    if (!media) {
      if (fill.type === 'video') {
        const element = document.createElement('video');
        element.muted = true;
        element.loop = true;
        element.playsInline = true;
        element.preload = 'auto';
        element.addEventListener('loadeddata', () => this.render(), { once: true });
        element.addEventListener('timeupdate', () => this.render());
        element.addEventListener('error', () => console.warn(`Could not load video fill "${fill.name || 'video'}".`), { once: true });
        media = { element, ready: false };
        this.mediaCache.set(fill.url, media);
        element.src = fill.url;
        element.play().catch(error => console.warn('Video fill autoplay was blocked:', error));
      } else {
        const element = new Image();
        if (!fill.url.startsWith('data:')) element.crossOrigin = 'anonymous';
        element.onload = () => {
          media.ready = true;
          this.render();
        };
        element.onerror = () => console.warn(`Could not load image fill "${fill.name || 'image'}".`);
        media = { element, ready: false };
        this.mediaCache.set(fill.url, media);
        element.src = fill.url;
      }
    }

    const element = media.element;
    const ready = fill.type === 'video'
      ? element.readyState >= 2
      : media.ready;
    if (ready) ctx.drawImage(element, bounds.x, bounds.y, bounds.width, bounds.height);
  }

  renderBooleanGroup(ctx, page, node, bounds, boundsCache) {
    if (!node.childIds || node.childIds.length === 0) return;

    let offscreen = null;
    const w = Math.max(1, Math.ceil(bounds.width));
    const h = Math.max(1, Math.ceil(bounds.height));

    if (typeof OffscreenCanvas !== 'undefined') {
      try {
        offscreen = new OffscreenCanvas(w, h);
      } catch (e) {}
    }
    if (!offscreen && typeof document !== 'undefined' && document.createElement) {
      try {
        offscreen = document.createElement('canvas');
        offscreen.width = w;
        offscreen.height = h;
      } catch (e) {}
    }

    if (!offscreen || !offscreen.getContext) {
      for (const cid of node.childIds) {
        this.renderNodeRecursive(ctx, page, cid, boundsCache);
      }
      return;
    }

    const bCtx = offscreen.getContext('2d');
    if (!bCtx) return;

    const op = (node.booleanOperation || 'union').toLowerCase();
    const compOp = op === 'subtract' ? 'destination-out' :
                   op === 'intersect' ? 'source-in' :
                   op === 'exclude' ? 'xor' : 'source-over';

    for (let i = 0; i < node.childIds.length; i++) {
      const child = page.nodes[node.childIds[i]];
      if (!child || child.visible === false) continue;

      bCtx.save();
      bCtx.globalCompositeOperation = i === 0 ? 'source-over' : compOp;
      this.renderShapeToBuffer(bCtx, child);
      bCtx.restore();
    }

    if (this.outlineViewOnly) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(0.75, 1 / (this.zoom || 1));
      ctx.setLineDash([4 / (this.zoom || 1), 2 / (this.zoom || 1)]);
      ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
    } else {
      ctx.save();
      ctx.drawImage(offscreen, bounds.x, bounds.y, bounds.width, bounds.height);
      ctx.restore();
    }
  }

  renderShapeToBuffer(bCtx, node) {
    const t = node.transform || { x: 0, y: 0, width: 100, height: 100 };
    const radius = node.style?.cornerRadius !== undefined ? node.style.cornerRadius : 0;

    bCtx.save();
    if (t.rotation) {
      const cx = t.x + t.width / 2;
      const cy = t.y + t.height / 2;
      bCtx.translate(cx, cy);
      bCtx.rotate((t.rotation * Math.PI) / 180);
      bCtx.translate(-cx, -cy);
    }

    bCtx.beginPath();
    if (node.type === 'ellipse') {
      bCtx.ellipse(t.x + t.width / 2, t.y + t.height / 2, Math.max(0, t.width / 2), Math.max(0, t.height / 2), 0, 0, Math.PI * 2);
    } else if (node.type === 'star') {
      const cx = t.x + t.width / 2;
      const cy = t.y + t.height / 2;
      const outerR = Math.min(t.width, t.height) / 2;
      this.drawStarPath(bCtx, cx, cy, 5, outerR, outerR * 0.45);
    } else if (node.type === 'polygon') {
      const cx = t.x + t.width / 2;
      const cy = t.y + t.height / 2;
      this.drawPolygonPath(bCtx, cx, cy, 3, Math.min(t.width, t.height) / 2);
    } else if (radius > 0 || (typeof radius === 'object' && radius !== null)) {
      this.roundRectPath(bCtx, t.x, t.y, t.width, t.height, radius);
    } else {
      bCtx.rect(t.x, t.y, t.width, t.height);
    }

    const fills = node.style?.fills && node.style.fills.length > 0
      ? node.style.fills
      : [{ type: 'solid', color: '#0d99ff' }];

    for (const fill of fills) {
      if (fill.visible === false) continue;
      bCtx.fillStyle = fill.color || '#0d99ff';
      bCtx.fill();
    }

    if (node.style?.strokes && node.style.strokes.length > 0) {
      for (const stroke of node.style.strokes) {
        if (stroke.visible === false) continue;
        bCtx.strokeStyle = stroke.color || '#38bdf8';
        bCtx.lineWidth = stroke.width || 1;
        bCtx.stroke();
      }
    }

    bCtx.restore();
  }

  drawTextNode(ctx, node, bounds) {
    const t = node.text;
    ctx.save();
    ctx.fillStyle = t.color || '#f8fafc';
    const weight = t.fontWeight || '400';
    const size = t.fontSize || 16;
    ctx.font = `${weight} ${size}px ${cssFontFamily(t.fontFamily)}`;
    ctx.textAlign = t.textAlign || 'left';
    ctx.textBaseline = 'top';
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${Number(t.letterSpacing) || 0}px`;

    const textX = t.textAlign === 'center' ? bounds.x + bounds.width / 2 :
                  t.textAlign === 'right' ? bounds.x + bounds.width : bounds.x;
    const textY = bounds.y;

    // Line breaks, plus wrapping at the box width for fixed-width text
    // (autoResize 'height' or 'fixed', as in Figma).
    let lines = String(t.content || '').split('\n');
    if ((t.autoResize === 'height' || t.autoResize === 'fixed') && bounds.width > 0) {
      lines = lines.flatMap(line => wrapTextLine(ctx, line, bounds.width, t.textWrap || 'wrap'));
    }
    const lineHeight = size * (t.lineHeight || 1.3);
    // fitWidth (snapshots): a line the canvas measures wider than its box is narrowed to fit,
    // so imported text keeps the browser's width. Editing resizes the box, which undoes it.
    const fit = t.fitWidth && t.autoResize === 'width' && bounds.width > 0;
    for (let i = 0; i < lines.length; i++) {
      const y = textY + i * lineHeight;
      const w = fit ? ctx.measureText(lines[i]).width : 0;
      if (fit && w > bounds.width + 0.5) {
        ctx.save();
        ctx.translate(textX, y);
        ctx.scale(bounds.width / w, 1);
        ctx.fillText(lines[i], 0, 0);
        ctx.restore();
      } else {
        ctx.fillText(lines[i], textX, y);
      }
    }
    ctx.restore();
  }

  /** Poster overlay for YouTube / Vimeo / Lottie / Rive / video layers (they play in the prototype). */
  drawEmbedBadge(ctx, node, bounds) {
    const e = node.embed;
    const label = { youtube: 'YouTube', vimeo: 'Vimeo', lottie: 'Lottie', rive: 'Rive', video: 'Video' }[e.kind] || 'Embed';
    const accent = { youtube: '#ff0033', vimeo: '#1ab7ea', lottie: '#00ddb3', rive: '#e5e7eb', video: '#94a3b8' }[e.kind] || '#94a3b8';
    const { x, y, width: w, height: h } = bounds;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    const r = Math.max(10, Math.min(36, Math.min(w, h) * 0.14));
    const cx = x + w / 2, cy = y + h / 2;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.35, cy - r * 0.5); ctx.lineTo(cx + r * 0.55, cy); ctx.lineTo(cx - r * 0.35, cy + r * 0.5);
    ctx.closePath(); ctx.fill();
    const fs = Math.max(9, Math.min(13, h * 0.06));
    ctx.font = `600 ${fs}px Inter, system-ui, sans-serif`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath(); this.roundRectPath(ctx, x + 8, y + 8, tw + 14, fs + 10, 6); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillText(label, x + 15, y + 8 + (fs + 10) / 2);
    if (!(node.style?.fills || []).some(f => f.type === 'image')) {
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.font = `400 ${Math.max(9, fs - 1)}px Inter, system-ui, sans-serif`;
      const short = String(e.url || '').replace(/^https?:\/\/(www\.)?/, '');
      ctx.textAlign = 'center';
      ctx.fillText(short.length > 48 ? short.slice(0, 45) + '…' : short, cx, Math.min(y + h - fs, cy + r + fs * 1.4));
    }
    ctx.restore();
  }

  roundRectPath(ctx, x, y, w, h, r) {
    let tl = 0, tr = 0, br = 0, bl = 0;
    if (typeof r === 'number') {
      tl = tr = br = bl = r;
    } else if (Array.isArray(r)) {
      [tl = 0, tr = 0, br = 0, bl = 0] = r;
    } else if (r && typeof r === 'object') {
      tl = r.topLeft || r.tl || 0;
      tr = r.topRight || r.tr || 0;
      br = r.bottomRight || r.br || 0;
      bl = r.bottomLeft || r.bl || 0;
    }
    const maxR = Math.min(w / 2, h / 2);
    tl = Math.max(0, Math.min(tl, maxR));
    tr = Math.max(0, Math.min(tr, maxR));
    br = Math.max(0, Math.min(br, maxR));
    bl = Math.max(0, Math.min(bl, maxR));

    ctx.moveTo(x + tl, y);
    ctx.lineTo(x + w - tr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
    ctx.lineTo(x + w, y + h - br);
    ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
    ctx.lineTo(x + bl, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
    ctx.lineTo(x, y + tl);
    ctx.quadraticCurveTo(x, y, x + tl, y);
    ctx.closePath();
  }

  drawStarPath(ctx, cx, cy, spikes = 5, outerRadius = 40, innerRadius = 18) {
    let rot = Math.PI / 2 * 3;
    let x = cx;
    let y = cy;
    const step = Math.PI / spikes;
    ctx.moveTo(cx, cy - outerRadius);
    for (let i = 0; i < spikes; i++) {
      x = cx + Math.cos(rot) * outerRadius;
      y = cy + Math.sin(rot) * outerRadius;
      ctx.lineTo(x, y);
      rot += step;
      x = cx + Math.cos(rot) * innerRadius;
      y = cy + Math.sin(rot) * innerRadius;
      ctx.lineTo(x, y);
      rot += step;
    }
    ctx.lineTo(cx, cy - outerRadius);
    ctx.closePath();
  }

  drawPolygonPath(ctx, cx, cy, sides = 3, radius = 40) {
    ctx.moveTo(cx + radius * Math.cos(0), cy + radius * Math.sin(0));
    for (let i = 1; i <= sides; i++) {
      ctx.lineTo(cx + radius * Math.cos(i * 2 * Math.PI / sides), cy + radius * Math.sin(i * 2 * Math.PI / sides));
    }
    ctx.closePath();
  }

  drawDistanceMeasurement(ctx, page, boundsCache) {
    if (!this.altMeasureActive || !this.hoveredNodeId) return;
    const selectedIds = this.engine.getSelection();
    if (selectedIds.length === 0) return;
    const selectedId = selectedIds[0];
    if (selectedId === this.hoveredNodeId) return;

    const sel = computeWorldBounds(page, selectedId, boundsCache);
    const hov = computeWorldBounds(page, this.hoveredNodeId, boundsCache);
    if (!sel || !hov) return;

    ctx.save();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1 / this.zoom;
    ctx.setLineDash([3 / this.zoom, 3 / this.zoom]);

    if (hov.x > sel.x + sel.width) {
      const gap = Math.round(hov.x - (sel.x + sel.width));
      const midY = (Math.max(sel.y, hov.y) + Math.min(sel.y + sel.height, hov.y + hov.height)) / 2;
      ctx.beginPath();
      ctx.moveTo(sel.x + sel.width, midY);
      ctx.lineTo(hov.x, midY);
      ctx.stroke();
      this.drawMeasurementBadge(ctx, (sel.x + sel.width + hov.x) / 2, midY, `${gap}`);
    } else if (sel.x > hov.x + hov.width) {
      const gap = Math.round(sel.x - (hov.x + hov.width));
      const midY = (Math.max(sel.y, hov.y) + Math.min(sel.y + sel.height, hov.y + hov.height)) / 2;
      ctx.beginPath();
      ctx.moveTo(hov.x + hov.width, midY);
      ctx.lineTo(sel.x, midY);
      ctx.stroke();
      this.drawMeasurementBadge(ctx, (hov.x + hov.width + sel.x) / 2, midY, `${gap}`);
    }

    if (hov.y > sel.y + sel.height) {
      const gap = Math.round(hov.y - (sel.y + sel.height));
      const midX = (Math.max(sel.x, hov.x) + Math.min(sel.x + sel.width, hov.x + hov.width)) / 2;
      ctx.beginPath();
      ctx.moveTo(midX, sel.y + sel.height);
      ctx.lineTo(midX, hov.y);
      ctx.stroke();
      this.drawMeasurementBadge(ctx, midX, (sel.y + sel.height + hov.y) / 2, `${gap}`);
    } else if (sel.y > hov.y + hov.height) {
      const gap = Math.round(sel.y - (hov.y + hov.height));
      const midX = (Math.max(sel.x, hov.x) + Math.min(sel.x + sel.width, hov.x + hov.width)) / 2;
      ctx.beginPath();
      ctx.moveTo(midX, hov.y + hov.height);
      ctx.lineTo(midX, sel.y);
      ctx.stroke();
      this.drawMeasurementBadge(ctx, midX, (hov.y + hov.height + sel.y) / 2, `${gap}`);
    }

    ctx.restore();
  }

  drawMeasurementBadge(ctx, x, y, text) {
    ctx.save();
    ctx.font = `600 ${Math.max(10 / this.zoom, 9)}px Inter, sans-serif`;
    const textW = ctx.measureText(text).width;
    const badgeW = textW + 10 / this.zoom;
    const badgeH = 16 / this.zoom;

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    this.roundRectPath(ctx, x - badgeW / 2, y - badgeH / 2, badgeW, badgeH, 3 / this.zoom);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  /**
   * Layout grids. Each frame draws its own `layoutGrids` (hidden with ⌃G via
   * `layoutGridsHidden`). With the page-level "Show 12-column grid" option on,
   * top-level frames without grids of their own show a default 12 columns.
   */
  drawLayoutGrid(ctx, page, boundsCache = new Map()) {
    if (this.layoutGridsHidden || this.outlineViewOnly) return;
    const fallback = this.showLayoutGrid ? [{ type: 'columns', count: 12, margin: 32, gutter: 20, color: '#EF4444', opacity: 0.08 }] : null;
    for (const node of Object.values(page.nodes)) {
      if (!node || node.type !== 'frame' || node.visible === false || node.hidden) continue;
      const own = Array.isArray(node.layoutGrids) && node.layoutGrids.length ? node.layoutGrids : null;
      const grids = own || (!node.parentId ? fallback : null);
      if (!grids) continue;
      const box = computeWorldBounds(page, node.id, boundsCache);
      if (!box || box.width <= 0 || box.height <= 0) continue;

      ctx.save();
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.width, box.height);
      ctx.clip();
      for (const grid of grids) {
        if (grid.visible === false) continue;
        const geo = layoutGridGeometry(grid, box);
        const g = normalizeLayoutGrid(grid);
        if (geo.kind === 'bands') {
          ctx.fillStyle = gridFill(g.color, g.opacity);
          for (const r of geo.rects) ctx.fillRect(r.x, r.y, r.width, r.height);
        } else {
          ctx.strokeStyle = gridFill(g.color, Math.min(1, g.opacity * 2));
          ctx.lineWidth = 1 / this.zoom;
          ctx.beginPath();
          for (const x of geo.xs) { ctx.moveTo(x, box.y); ctx.lineTo(x, box.y + box.height); }
          for (const y of geo.ys) { ctx.moveTo(box.x, y); ctx.lineTo(box.x + box.width, y); }
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  /** Prototype mode: the draggable handle and the connection being dragged. */
  drawConnectionHandle(ctx, page) {
    if (!this.showPrototypeLinks) return;
    const pending = this.pendingConnection;
    const selected = this.engine?.getSelection() || [];
    const sourceId = pending?.sourceId || (selected.length === 1 ? selected[0] : null);
    const handle = sourceId && connectionHandle(page, sourceId);
    if (!handle) return;

    const px = 1 / this.zoom;
    ctx.save();
    ctx.strokeStyle = '#0d99ff';
    ctx.fillStyle = '#0d99ff';
    ctx.lineWidth = 2 * px;
    if (pending) {
      const bend = Math.max(60 * px, Math.abs(pending.x - handle.x) / 2);
      ctx.beginPath();
      ctx.moveTo(handle.x, handle.y);
      ctx.bezierCurveTo(handle.x + bend, handle.y, pending.x - bend, pending.y, pending.x, pending.y);
      ctx.stroke();
      const b = pending.targetId && computeWorldBounds(page, pending.targetId, new Map());
      if (b) ctx.strokeRect(b.x, b.y, b.width, b.height);
    }
    ctx.beginPath();
    ctx.arc(handle.x, handle.y, 7 * px, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5 * px;
    ctx.beginPath();
    ctx.moveTo(handle.x - 3.5 * px, handle.y);
    ctx.lineTo(handle.x + 3.5 * px, handle.y);
    ctx.moveTo(handle.x, handle.y - 3.5 * px);
    ctx.lineTo(handle.x, handle.y + 3.5 * px);
    ctx.stroke();
    ctx.restore();
  }

  drawPrototypeLinks(ctx, page, boundsCache) {
    if (!this.showPrototypeLinks) return;
    const selectedIds = this.engine ? this.engine.getSelection() : [];

    // 1. Draw Flow Starting Point Badges above starting frames
    for (const rid of page.rootIds || []) {
      const frame = page.nodes[rid];
      if (frame && frame.type === 'frame' && (frame.isFlowStart || frame.flowName)) {
        const b = computeWorldBounds(page, rid, boundsCache);
        if (!b) continue;
        const flowTitle = frame.flowName || 'Flow 1';
        ctx.save();
        ctx.font = `600 ${Math.max(9, 11 / this.zoom)}px 'Inter', sans-serif`;
        const textW = ctx.measureText(flowTitle).width;
        const badgeW = textW + 16 / this.zoom;
        const badgeH = 22 / this.zoom;
        const badgeX = b.x;
        const badgeY = b.y - badgeH - 6 / this.zoom;

        // Rounded pill background
        ctx.fillStyle = '#0284c7';
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 6 / this.zoom);
        } else {
          ctx.rect(badgeX, badgeY, badgeW, badgeH);
        }
        ctx.fill();

        // Text
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(flowTitle, badgeX + 8 / this.zoom, badgeY + badgeH / 2);
        ctx.restore();
      }
    }

    // 2. Draw Interaction Bezier Connectors
    for (const id in page.nodes) {
      const node = page.nodes[id];
      if (!node || !node.interactions || node.interactions.length === 0) continue;
      const srcBounds = computeWorldBounds(page, id, boundsCache);
      if (!srcBounds) continue;
      const isSelected = selectedIds.includes(id);

      for (const [interactionIndex, interaction] of node.interactions.entries()) {
        // The connection being dragged is drawn by drawConnectionHandle instead.
        if (this.pendingConnection?.sourceId === id && this.pendingConnection.editIndex === interactionIndex) continue;
        const targetId = interaction.targetId || interaction.destinationFrameId || interaction.overlayFrameId;
        if (!targetId || !page.nodes[targetId]) continue;
        const targetBounds = computeWorldBounds(page, targetId, boundsCache);
        if (!targetBounds) continue;

        const startX = srcBounds.x + srcBounds.width;
        const startY = srcBounds.y + srcBounds.height / 2;
        const endX = targetBounds.x;
        const endY = targetBounds.y + 40;

        ctx.save();
        const strokeColor = isSelected ? '#00f0ff' : '#0284c7';
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = (isSelected ? 3 : 2) / this.zoom;
        ctx.fillStyle = strokeColor;

        if (isSelected) {
          ctx.shadowColor = '#00f0ff';
          ctx.shadowBlur = 8 / this.zoom;
        }

        // Draw start circle
        ctx.beginPath();
        ctx.arc(startX, startY, 4 / this.zoom, 0, Math.PI * 2);
        ctx.fill();

        // Draw bezier connector
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        const dx = Math.max(60, (endX - startX) / 2);
        const cp1x = startX + dx, cp1y = startY;
        const cp2x = endX - dx, cp2y = endY;
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, endX, endY);
        ctx.stroke();

        // Draw arrow tip
        ctx.beginPath();
        ctx.arc(endX, endY, 4 / this.zoom, 0, Math.PI * 2);
        ctx.fill();

        // Draw Trigger Badge at midpoint
        const midX = 0.5 * (startX + endX);
        const midY = 0.5 * (startY + endY);
        const triggerLabel = interaction.trigger === 'delay'
          ? `Delay: ${interaction.delay || 500}ms`
          : interaction.trigger === 'key'
          ? `Key: ${interaction.key || 'Enter'}`
          : interaction.action === 'set_variable'
          ? `Set Var: ${interaction.variableId || ''}`
          : (interaction.trigger || 'Click');

        ctx.font = `500 ${Math.max(8, 10 / this.zoom)}px 'Inter', sans-serif`;
        const tw = ctx.measureText(triggerLabel).width;
        const pillW = tw + 10 / this.zoom;
        const pillH = 16 / this.zoom;

        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1 / this.zoom;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(midX - pillW / 2, midY - pillH / 2, pillW, pillH, 4 / this.zoom);
        } else {
          ctx.rect(midX - pillW / 2, midY - pillH / 2, pillW, pillH);
        }
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.fillText(triggerLabel, midX, midY);

        ctx.restore();
      }
    }
  }

  drawSnapGuides(ctx) {
    if (!this.snapGuides || this.snapGuides.length === 0) return;
    ctx.save();
    ctx.strokeStyle = '#ec4899'; // Vibrant magenta guide line
    ctx.lineWidth = 1 / this.zoom;
    ctx.setLineDash([4 / this.zoom, 4 / this.zoom]);

    for (const guide of this.snapGuides) {
      ctx.beginPath();
      if (guide.type === 'vertical') {
        ctx.moveTo(guide.x, -5000);
        ctx.lineTo(guide.x, 10000);
      } else {
        ctx.moveTo(-5000, guide.y);
        ctx.lineTo(10000, guide.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  drawHoverOutline(ctx, page, boundsCache) {
    if (!this.hoveredNodeId) return;
    const selectedIds = this.engine.getSelection();
    if (selectedIds.includes(this.hoveredNodeId)) return;

    const bounds = computeWorldBounds(page, this.hoveredNodeId, boundsCache);
    const node = page.nodes[this.hoveredNodeId];
    if (!bounds || !node) return;

    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5 / this.zoom;
    ctx.setLineDash([4 / this.zoom, 2 / this.zoom]);
    ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
    ctx.restore();
  }

  drawSelection(ctx, page, boundsCache) {
    const selectedIds = this.engine.getSelection();
    if (selectedIds.length === 0) return;

    for (const id of selectedIds) {
      const bounds = computeWorldBounds(page, id, boundsCache);
      const node = page.nodes[id];
      if (!bounds || !node) continue;

      ctx.save();
      // Blue selection outline
      ctx.strokeStyle = '#0d99ff';
      ctx.lineWidth = 1.5 / this.zoom;
      ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);

      // Dimension badge on hover/drag
      this.drawDimensionBadge(ctx, bounds, Math.round(bounds.width), Math.round(bounds.height));

      // Draw Handles (Circular anchor points in Vector Edit Mode, 8-point resize box in Object Mode)
      if (this.isVectorEditMode && isVectorNode(node)) {
        const px = 1 / this.zoom;
        ctx.strokeStyle = '#0d99ff';
        ctx.lineWidth = 1 * px;
        for (const a of anchorPoints(nodePathSegments(node, bounds))) {
          ctx.beginPath();
          ctx.arc(a.x, a.y, 4 * px, 0, Math.PI * 2);
          ctx.fillStyle = a.index === this.vectorEditActiveIndex ? '#0d99ff' : '#ffffff';
          ctx.fill();
          ctx.stroke();
        }
      } else if (this.isVectorEditMode) {
        // Vector Edit Mode (Figma P / Enter on vector)
        const pointRadius = 4 / this.zoom;
        const vertices = [
          { x: bounds.x, y: bounds.y },
          { x: bounds.x + bounds.width, y: bounds.y },
          { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
          { x: bounds.x, y: bounds.y + bounds.height }
        ];
        ctx.strokeStyle = '#06b6d4';
        ctx.lineWidth = 1 / this.zoom;
        ctx.fillStyle = '#ffffff';
        for (const v of vertices) {
          ctx.beginPath();
          ctx.arc(v.x, v.y, pointRadius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else {
        // Standard Object Mode 8 Resize Handles
        const handleSize = 7 / this.zoom;
        const halfSize = handleSize / 2;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#0d99ff';
        ctx.lineWidth = 1.5 / this.zoom;

        const corners = [
          { x: bounds.x, y: bounds.y }, // nw
          { x: bounds.x + bounds.width / 2, y: bounds.y }, // n
          { x: bounds.x + bounds.width, y: bounds.y }, // ne
          { x: bounds.x + bounds.width, y: bounds.y + bounds.height / 2 }, // e
          { x: bounds.x + bounds.width, y: bounds.y + bounds.height }, // se
          { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height }, // s
          { x: bounds.x, y: bounds.y + bounds.height }, // sw
          { x: bounds.x, y: bounds.y + bounds.height / 2 } // w
        ];

        for (const c of corners) {
          ctx.fillRect(c.x - halfSize, c.y - halfSize, handleSize, handleSize);
          ctx.strokeRect(c.x - halfSize, c.y - halfSize, handleSize, handleSize);
        }

        // Transform pivot is only drawn when explicitly enabled (e.g. while the
        // pivot is being edited); Figma shows plain handles and lets the whole
        // box be dragged to move.
        if (this.showPivotHandle) {
        const px = node.transform?.pivot?.x !== undefined ? node.transform.pivot.x : 0.5;
        const py = node.transform?.pivot?.y !== undefined ? node.transform.pivot.y : 0.5;
        const pivotX = bounds.x + bounds.width * px;
        const pivotY = bounds.y + bounds.height * py;
        const pRad = 5 / this.zoom;

        ctx.save();
        ctx.beginPath();
        ctx.arc(pivotX, pivotY, pRad, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#0d99ff';
        ctx.lineWidth = 2 / this.zoom;
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(pivotX - pRad + 1 / this.zoom, pivotY);
        ctx.lineTo(pivotX + pRad - 1 / this.zoom, pivotY);
        ctx.moveTo(pivotX, pivotY - pRad + 1 / this.zoom);
        ctx.lineTo(pivotX, pivotY + pRad - 1 / this.zoom);
        ctx.strokeStyle = '#0d99ff';
        ctx.lineWidth = 1 / this.zoom;
        ctx.stroke();
        ctx.restore();
        }
      }

      ctx.restore();
    }
  }

  drawDimensionBadge(ctx, bounds, w, h) {
    ctx.save();
    const text = `${w} × ${h}`;
    ctx.font = `${Math.max(10 / this.zoom, 9)}px Inter, sans-serif`;
    const textWidth = ctx.measureText(text).width;
    const badgeW = textWidth + 12 / this.zoom;
    const badgeH = 18 / this.zoom;
    const badgeX = bounds.x + (bounds.width - badgeW) / 2;
    const badgeY = bounds.y + bounds.height + 8 / this.zoom;

    ctx.fillStyle = '#0d99ff';
    ctx.beginPath();
    this.roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 4 / this.zoom);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, badgeX + badgeW / 2, badgeY + badgeH / 2);
    ctx.restore();
  }

  drawMarquee(ctx) {
    const { startX, startY, currentX, currentY } = this.marquee;
    const x = Math.min(startX, currentX);
    const y = Math.min(startY, currentY);
    const w = Math.abs(currentX - startX);
    const h = Math.abs(currentY - startY);

    ctx.save();
    ctx.fillStyle = 'rgba(13, 153, 255, 0.12)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#0d99ff';
    ctx.lineWidth = 1 / this.zoom;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  /**
   * Hit test to find node at canvas (x, y) coordinates
   */
  hitTest(canvasX, canvasY) {
    const page = this.engine.getActivePage();
    if (!page) return null;

    // Search backwards from front-most root nodes down their hierarchies
    for (let i = page.rootIds.length - 1; i >= 0; i--) {
      const rootId = page.rootIds[i];
      const match = this.hitTestRecursive(page, rootId, canvasX, canvasY);
      if (match) return match;
    }
    return null;
  }

  hitTestRecursive(page, nodeId, cx, cy) {
    const node = page.nodes[nodeId];
    if (!node || !node.visible || node.locked) return null;

    const bounds = computeWorldBounds(page, nodeId);
    const headerHit = node.type === 'frame' && !node.parentId &&
      cx >= bounds.x && cx <= bounds.x + bounds.width &&
      cy >= bounds.y - 18 && cy < bounds.y;
    let localX = cx;
    let localY = cy;
    if (node.transform?.rotation) {
      const px = node.transform?.pivot?.x !== undefined ? node.transform.pivot.x : 0.5;
      const py = node.transform?.pivot?.y !== undefined ? node.transform.pivot.y : 0.5;
      const centerX = bounds.x + bounds.width * px;
      const centerY = bounds.y + bounds.height * py;
      const angle = -node.transform.rotation * Math.PI / 180;
      const offsetX = cx - centerX;
      const offsetY = cy - centerY;
      localX = centerX + offsetX * Math.cos(angle) - offsetY * Math.sin(angle);
      localY = centerY + offsetX * Math.sin(angle) + offsetY * Math.cos(angle);
    }
    const inBounds = localX >= bounds.x && localX <= bounds.x + bounds.width &&
      localY >= bounds.y && localY <= bounds.y + bounds.height;
    const inside = node.type === 'ellipse' && inBounds
      ? ((localX - (bounds.x + bounds.width / 2)) / (bounds.width / 2)) ** 2 +
        ((localY - (bounds.y + bounds.height / 2)) / (bounds.height / 2)) ** 2 <= 1
      : inBounds;

    if (node.type === 'frame' && node.clipContent !== false && !inside && !headerHit) return null;

    // Check children first (topmost child takes precedence)
    if (node.childIds && node.childIds.length > 0) {
      for (let i = node.childIds.length - 1; i >= 0; i--) {
        const childMatch = this.hitTestRecursive(page, node.childIds[i], cx, cy);
        if (childMatch) return childMatch;
      }
    }

    return inside || headerHit ? node.id : null;
  }

  /**
   * Hit test for resize handles of the selected node
   */
  hitTestHandle(canvasX, canvasY, bounds) {
    if (!bounds) return null;
    const handleThreshold = 10 / this.zoom;

    const handles = {
      nw: { x: bounds.x, y: bounds.y },
      n: { x: bounds.x + bounds.width / 2, y: bounds.y },
      ne: { x: bounds.x + bounds.width, y: bounds.y },
      e: { x: bounds.x + bounds.width, y: bounds.y + bounds.height / 2 },
      se: { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
      s: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height },
      sw: { x: bounds.x, y: bounds.y + bounds.height },
      w: { x: bounds.x, y: bounds.y + bounds.height / 2 }
    };

    for (const [handleKey, pos] of Object.entries(handles)) {
      if (Math.abs(canvasX - pos.x) <= handleThreshold && Math.abs(canvasY - pos.y) <= handleThreshold) {
        return handleKey;
      }
    }
    return null;
  }

  /**
   * Hit test for the transform pivot / reference point (Section 8 & 32.7)
   */
  hitTestPivot(canvasX, canvasY, bounds, node) {
    if (!bounds || !node) return false;
    const px = node.transform?.pivot?.x !== undefined ? node.transform.pivot.x : 0.5;
    const py = node.transform?.pivot?.y !== undefined ? node.transform.pivot.y : 0.5;
    const pivotX = bounds.x + bounds.width * px;
    const pivotY = bounds.y + bounds.height * py;
    const threshold = 9 / this.zoom;
    return Math.hypot(canvasX - pivotX, canvasY - pivotY) <= threshold;
  }

  // A comment is shown unless it is resolved and resolved threads are hidden.
  isCommentVisible(c, pageId) {
    if (c.pageId && c.pageId !== pageId) return false;
    return !c.resolved || this.showResolvedComments || c.id === this.activeCommentId;
  }

  drawComments(ctx) {
    const comments = this.engine.doc?.comments || [];
    const draft = this.commentDraft;
    if (!comments.length && !draft) return;
    const pageId = this.engine.getActivePage()?.id;

    // Figma-style speech-bubble pin: round with a pointed bottom-left corner at (x, y).
    const pin = (x, y, fill, active) => {
      const size = (active ? 30 : 26) / this.zoom;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 8 / this.zoom;
      ctx.shadowOffsetY = 3 / this.zoom;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - size / 2);
      ctx.arc(x + size / 2, y - size / 2, size / 2, Math.PI, Math.PI / 2, false);
      ctx.closePath();
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = active ? '#6366f1' : '#ffffff';
      ctx.lineWidth = (active ? 3 : 2) / this.zoom;
      ctx.stroke();
      ctx.restore();
      return { cx: x + size / 2, cy: y - size / 2, size };
    };

    ctx.save();
    comments.forEach((c, i) => {
      if (!this.isCommentVisible(c, pageId)) return;
      const active = c.id === this.activeCommentId;
      const { cx, cy, size } = pin(c.x, c.y, c.resolved ? '#10b981' : '#f59e0b', active);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (c.resolved) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.5 / this.zoom, 1);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.18, cy);
        ctx.lineTo(cx - size * 0.03, cy + size * 0.16);
        ctx.lineTo(cx + size * 0.22, cy - size * 0.16);
        ctx.stroke();
      } else {
        ctx.font = `700 ${Math.max(11 / this.zoom, 8)}px Inter, sans-serif`;
        ctx.fillText(`${i + 1}`, cx, cy + 0.5 / this.zoom);
      }
      // Reply count bubble.
      const replies = Array.isArray(c.messages) ? c.messages.length - 1 : 0;
      if (replies > 0) {
        const r = 7 / this.zoom;
        ctx.fillStyle = '#4f46e5';
        ctx.beginPath();
        ctx.arc(cx + size / 2, cy - size / 2, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 ${Math.max(9 / this.zoom, 6)}px Inter, sans-serif`;
        ctx.fillText(replies > 9 ? '9+' : `${replies}`, cx + size / 2, cy - size / 2 + 0.5 / this.zoom);
      }
    });
    if (draft && (!draft.pageId || draft.pageId === pageId)) {
      const { cx, cy } = pin(draft.x, draft.y, '#6366f1', true);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${Math.max(14 / this.zoom, 9)}px Inter, sans-serif`;
      ctx.fillText('+', cx, cy);
    }
    ctx.restore();
  }

  hitTestComment(canvasX, canvasY) {
    const comments = this.engine.doc?.comments;
    if (!comments) return null;
    const pageId = this.engine.getActivePage()?.id;
    const size = 28 / this.zoom;
    // Topmost (last drawn) first.
    for (let i = comments.length - 1; i >= 0; i--) {
      const c = comments[i];
      if (!this.isCommentVisible(c, pageId)) continue;
      // The pin body sits up and to the right of its point.
      if (canvasX >= c.x - 2 / this.zoom && canvasX <= c.x + size && canvasY >= c.y - size && canvasY <= c.y + 2 / this.zoom) return c;
    }
    return null;
  }

}
