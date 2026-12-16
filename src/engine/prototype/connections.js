/**
 * Figma-style prototype connections: drag the handle on a selected layer onto
 * a frame to wire them; drag an existing connection's arrow end onto another
 * frame to re-point it, or onto empty canvas to remove it.
 */
import { computeWorldBounds } from '../layout.js';

const HANDLE_RADIUS = 7; // screen pixels

/** Centre of the connection handle, on the layer's right edge (canvas units). */
export function connectionHandle(page, nodeId) {
  const b = page.nodes[nodeId] && computeWorldBounds(page, nodeId, new Map());
  return b ? { x: b.x + b.width, y: b.y + b.height / 2 } : null;
}

export function hitConnectionHandle(page, nodeId, point, zoom = 1) {
  const handle = connectionHandle(page, nodeId);
  return Boolean(handle) && Math.hypot(point.x - handle.x, point.y - handle.y) <= (HANDLE_RADIUS + 3) / zoom;
}

/** The top-level frame under the point that the source can navigate to. */
export function connectionTargetAt(page, sourceId, point) {
  let root = page.nodes[sourceId];
  while (root?.parentId && page.nodes[root.parentId]) root = page.nodes[root.parentId];
  for (const id of [...(page.rootIds || [])].reverse()) {
    if (id === root?.id || page.nodes[id]?.type !== 'frame') continue;
    const b = computeWorldBounds(page, id, new Map());
    if (b && point.x >= b.x && point.x <= b.x + b.width && point.y >= b.y && point.y <= b.y + b.height) return id;
  }
  return null;
}

/** Interactions after wiring to `targetId`: an existing click link is re-pointed. */
export function connectInteractions(interactions = [], targetId) {
  const next = interactions.map(i => ({ ...i }));
  const click = next.find(i => (i.trigger || 'click') === 'click' && (i.action || 'navigate') === 'navigate');
  if (click) click.targetId = targetId;
  else next.push({ trigger: 'click', action: 'navigate', targetId, animation: 'instant', easing: 'ease-out', duration: 300 });
  return next;
}

const targetOf = i => i.targetId || i.destinationFrameId || i.overlayFrameId;

/** Where a connection's arrow ends on its target (matches the renderer). */
export function connectionEndPoint(page, targetId) {
  const b = page.nodes[targetId] && computeWorldBounds(page, targetId, new Map());
  return b ? { x: b.x, y: b.y + 40 } : null;
}

/** The connection whose arrow end is under the point: { sourceId, index }, or null. */
export function connectionEndAt(page, point, zoom = 1) {
  const radius = (HANDLE_RADIUS + 2) / zoom;
  for (const [id, node] of Object.entries(page.nodes || {})) {
    const interactions = node.interactions || [];
    for (let index = 0; index < interactions.length; index++) {
      const target = targetOf(interactions[index]);
      const end = target && connectionEndPoint(page, target);
      if (end && Math.hypot(point.x - end.x, point.y - end.y) <= radius) return { sourceId: id, index };
    }
  }
  return null;
}

/** Interactions after moving connection `index` to `targetId`; no target removes it. */
export function retargetInteraction(interactions = [], index, targetId) {
  const next = interactions.map(i => ({ ...i }));
  if (!next[index]) return next;
  if (!targetId) {
    next.splice(index, 1);
    return next;
  }
  const item = next[index];
  if (item.overlayFrameId && !item.targetId) item.overlayFrameId = targetId;
  else if (item.destinationFrameId && !item.targetId) item.destinationFrameId = targetId;
  else item.targetId = targetId;
  return next;
}
