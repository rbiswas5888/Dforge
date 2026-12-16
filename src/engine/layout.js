/**
 * DesignForge AI - Layout & Geometry Engine
 * Auto Layout computation, recursive bounds resolution, and smart snapping
 */
import { computeGridLayout, computeWrapLayout, isWrapping } from './grid_layout.js';

/**
 * Calculates absolute world bounds for a node, taking into account parent offsets
 * and auto-layout rules.
 */
export function computeWorldBounds(page, nodeId, cache = new Map()) {
  if (cache.has(nodeId)) return cache.get(nodeId);

  const node = page.nodes[nodeId];
  if (!node || !node.transform) {
    const fallback = { x: 0, y: 0, width: 0, height: 0 };
    cache.set(nodeId, fallback);
    return fallback;
  }

  let worldX = node.transform.x;
  let worldY = node.transform.y;

  if (node.parentId && page.nodes[node.parentId]) {
    const parentBounds = computeWorldBounds(page, node.parentId, cache);
    const parent = page.nodes[node.parentId];

    if (parent.layout && parent.layout.mode && parent.layout.mode !== 'none') {
      // Auto-layout computed relative position (grid cells may also size the child)
      const offset = computeAutoLayoutChildOffset(parent, node, page, cache);
      worldX = parentBounds.x + offset.x;
      worldY = parentBounds.y + offset.y;
      if (offset.width != null || offset.height != null) {
        const sized = { x: worldX, y: worldY, width: offset.width ?? node.transform.width, height: offset.height ?? node.transform.height };
        cache.set(nodeId, sized);
        return sized;
      }
    } else {
      // Standard nested absolute coordinate
      worldX = parentBounds.x + node.transform.x;
      worldY = parentBounds.y + node.transform.y;
    }
  }

  const bounds = {
    x: worldX,
    y: worldY,
    width: node.transform.width,
    height: node.transform.height
  };

  cache.set(nodeId, bounds);
  return bounds;
}

/**
 * Computes relative (x, y) offset for a child inside an auto-layout parent container
 */
export function computeAutoLayoutChildOffset(parent, child, page, cache = null) {
  const mode = parent.layout.mode;
  if (mode === 'grid' || isWrapping(parent.layout)) {
    // Solve the whole container once per bounds pass.
    const key = `__layout:${parent.id}`;
    let solved = cache?.get(key);
    if (!solved) {
      solved = mode === 'grid' ? computeGridLayout(parent, page).boxes : computeWrapLayout(parent, page);
      cache?.set(key, solved);
    }
    const box = solved.get(child.id);
    if (!box) return { x: child.transform.x, y: child.transform.y };
    return mode === 'grid'
      ? { x: box.x, y: box.y, width: box.width !== child.transform.width ? box.width : undefined, height: box.height !== child.transform.height ? box.height : undefined }
      : { x: box.x, y: box.y };
  }
  const pTop = parent.layout.paddingTop || 0;
  const pLeft = parent.layout.paddingLeft || 0;
  const pRight = parent.layout.paddingRight || 0;
  const pBottom = parent.layout.paddingBottom || 0;
  const gap = parent.layout.gap || 0;
  const alignItems = parent.layout.alignItems || 'start';
  const justifyContent = parent.layout.justifyContent || 'start';

  // Hidden and absolutely positioned children keep their own position and take
  // no space in the flow, as in Figma and CSS (display: none / position: absolute).
  const inFlow = node => Boolean(node?.transform) && node.visible !== false && node.layout?.positioning !== 'absolute';
  if (!inFlow(child)) return { x: child.transform.x, y: child.transform.y };
  const flow = parent.childIds.map(cid => page.nodes[cid]).filter(inFlow);
  const childIndex = flow.indexOf(child);
  if (childIndex === -1) return { x: child.transform.x, y: child.transform.y };

  if (mode === 'stack-horizontal') {
    // Calculate total children width for justification
    let accumulatedX = pLeft;
    for (let i = 0; i < childIndex; i++) accumulatedX += flow[i].transform.width + gap;

    // Y position based on alignItems
    const availableHeight = parent.transform.height - pTop - pBottom;
    let y = pTop;
    if (alignItems === 'center') {
      y = pTop + Math.max(0, (availableHeight - child.transform.height) / 2);
    } else if (alignItems === 'end') {
      y = parent.transform.height - pBottom - child.transform.height;
    }

    // Handle space-between if specified
    if (justifyContent === 'space-between' && flow.length > 1) {
      const totalChildrenWidth = flow.reduce((sum, c) => sum + c.transform.width, 0);
      const dynamicGap = Math.max(gap, (parent.transform.width - pLeft - pRight - totalChildrenWidth) / (flow.length - 1));
      let dynX = pLeft;
      for (let i = 0; i < childIndex; i++) dynX += flow[i].transform.width + dynamicGap;
      return { x: dynX, y };
    }

    return { x: accumulatedX, y };
  } else if (mode === 'stack-vertical') {
    let accumulatedY = pTop;
    for (let i = 0; i < childIndex; i++) accumulatedY += flow[i].transform.height + gap;

    // X position based on alignItems
    const availableWidth = parent.transform.width - pLeft - pRight;
    let x = pLeft;
    if (alignItems === 'center') {
      x = pLeft + Math.max(0, (availableWidth - child.transform.width) / 2);
    } else if (alignItems === 'end') {
      x = parent.transform.width - pRight - child.transform.width;
    }

    return { x, y: accumulatedY };
  }

  return { x: child.transform.x, y: child.transform.y };
}

/**
 * Computes bounding box enclosing multiple node IDs
 */
export function computeGroupBounds(page, nodeIds) {
  if (!nodeIds || nodeIds.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const id of nodeIds) {
    const b = computeWorldBounds(page, id);
    if (b) {
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.width);
      maxY = Math.max(maxY, b.y + b.height);
    }
  }

  if (minX === Infinity) return null;
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY
  };
}

/**
 * Calculates smart snapping guides between dragging bounds and other root/sibling objects
 */
export function findSnapGuides(page, activeBounds, activeIds = [], threshold = 6, candidateIds = null) {
  const guides = [];
  let snapX = null;
  let snapY = null;
  let minDiffX = threshold;
  let minDiffY = threshold;

  const targetEdgesX = [activeBounds.x, activeBounds.x + activeBounds.width / 2, activeBounds.x + activeBounds.width];
  const targetEdgesY = [activeBounds.y, activeBounds.y + activeBounds.height / 2, activeBounds.y + activeBounds.height];

  // Snap targets: the caller's candidates (e.g. siblings plus the parent
  // frame) or, by default, every top-level layer on the page.
  for (const id of (candidateIds || page.rootIds)) {
    if (activeIds.includes(id) || !page.nodes[id]) continue;
    const b = computeWorldBounds(page, id);
    if (!b) continue;

    const otherEdgesX = [b.x, b.x + b.width / 2, b.x + b.width];
    const otherEdgesY = [b.y, b.y + b.height / 2, b.y + b.height];

    // Check X snap
    for (const tx of targetEdgesX) {
      for (const ox of otherEdgesX) {
        const diff = Math.abs(tx - ox);
        if (diff < minDiffX) {
          minDiffX = diff;
          snapX = ox - (tx - activeBounds.x);
          guides.push({ type: 'vertical', x: ox });
        }
      }
    }

    // Check Y snap
    for (const ty of targetEdgesY) {
      for (const oy of otherEdgesY) {
        const diff = Math.abs(ty - oy);
        if (diff < minDiffY) {
          minDiffY = diff;
          snapY = oy - (ty - activeBounds.y);
          guides.push({ type: 'horizontal', y: oy });
        }
      }
    }
  }

  // Check snapping against persistent user guides
  if (Array.isArray(page.guides)) {
    for (const guide of page.guides) {
      if (guide.type === 'vertical') {
        for (const tx of targetEdgesX) {
          const diff = Math.abs(tx - guide.position);
          if (diff < minDiffX) {
            minDiffX = diff;
            snapX = guide.position - (tx - activeBounds.x);
            guides.push({ type: 'vertical', x: guide.position });
          }
        }
      } else if (guide.type === 'horizontal') {
        for (const ty of targetEdgesY) {
          const diff = Math.abs(ty - guide.position);
          if (diff < minDiffY) {
            minDiffY = diff;
            snapY = guide.position - (ty - activeBounds.y);
            guides.push({ type: 'horizontal', y: guide.position });
          }
        }
      }
    }
  }

  // Only report the guide lines that the final snap actually lines up with.
  const eps = 0.5;
  const finalX = snapX === null ? [] : [snapX, snapX + activeBounds.width / 2, snapX + activeBounds.width];
  const finalY = snapY === null ? [] : [snapY, snapY + activeBounds.height / 2, snapY + activeBounds.height];
  const seen = new Set();
  const activeGuides = guides.filter(g => {
    const hit = g.type === 'vertical'
      ? finalX.some(v => Math.abs(v - g.x) < eps)
      : finalY.some(v => Math.abs(v - g.y) < eps);
    const key = `${g.type}:${g.x ?? g.y}`;
    if (!hit || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return { snapX, snapY, guides: activeGuides };
}

/**
 * Calculates a non-overlapping world coordinate position for newly generated AI designs
 * by positioning the new root container directly next to existing designs with a standard canvas gap.
 * @param {Object} page - Active canonical page
 * @param {number} newWidth - Desired width of the new design frame
 * @param {number} preferredGap - Spacing gap between adjacent frames (default 80px)
 * @returns {{ x: number, y: number }} - Optimal non-overlapping world coordinates
 */
export function calculateNonOverlappingRootPosition(page, newWidth = 1440, preferredGap = 80) {
  if (!page || !Array.isArray(page.rootIds) || page.rootIds.length === 0) {
    return { x: 0, y: 0 };
  }

  let maxX = -Infinity;
  let topY = 0;
  let hasValidRoots = false;

  for (const rootId of page.rootIds) {
    const node = page.nodes[rootId];
    if (node && node.transform) {
      const nx = typeof node.transform.x === 'number' ? node.transform.x : 0;
      const ny = typeof node.transform.y === 'number' ? node.transform.y : 0;
      const nw = typeof node.transform.width === 'number' ? node.transform.width : 0;
      maxX = Math.max(maxX, nx + nw);
      if (!hasValidRoots) {
        topY = ny;
        hasValidRoots = true;
      } else {
        topY = Math.min(topY, ny);
      }
    }
  }

  if (!hasValidRoots || maxX === -Infinity) {
    return { x: 0, y: 0 };
  }

  return {
    x: Math.round(maxX + preferredGap),
    y: Math.round(topY)
  };
}
