/**
 * Figma constraints: how a layer moves or stretches when its parent frame is
 * resized. node.constraints = { horizontal, vertical } with
 *   horizontal: 'left' | 'right' | 'left-right' | 'center' | 'scale'
 *   vertical:   'top'  | 'bottom' | 'top-bottom' | 'center' | 'scale'
 * Children of auto-layout frames are positioned by the layout instead.
 */

export const H_CONSTRAINTS = [['left', 'Left'], ['right', 'Right'], ['left-right', 'Left & right'], ['center', 'Center'], ['scale', 'Scale']];
export const V_CONSTRAINTS = [['top', 'Top'], ['bottom', 'Bottom'], ['top-bottom', 'Top & bottom'], ['center', 'Center'], ['scale', 'Scale']];

function axis(mode, pos, size, oldParent, newParent) {
  const delta = newParent - oldParent;
  switch (mode) {
    case 'right': case 'bottom': return { pos: pos + delta, size };
    case 'left-right': case 'top-bottom': return { pos, size: Math.max(1, size + delta) };
    case 'center': return { pos: pos + delta / 2, size };
    case 'scale': {
      const k = oldParent ? newParent / oldParent : 1;
      return { pos: pos * k, size: Math.max(1, size * k) };
    }
    default: return { pos, size };
  }
}

/** True when a frame's children follow constraints (not auto layout). */
export function usesConstraints(node) {
  return Boolean(node && ['frame', 'component', 'instance', 'section'].includes(node.type) &&
    (!node.layout || !node.layout.mode || node.layout.mode === 'none'));
}

/**
 * New transforms for a frame's direct children after it changes size.
 * `start` is [{ id, transform }] captured before the resize.
 */
export function constrainedChildTransforms(start, oldSize, newSize, nodes) {
  return start.map(({ id, transform }) => {
    const c = nodes[id]?.constraints || {};
    const h = axis(c.horizontal || 'left', transform.x, transform.width, oldSize.width, newSize.width);
    const v = axis(c.vertical || 'top', transform.y, transform.height, oldSize.height, newSize.height);
    return { id, transform: { ...transform, x: Math.round(h.pos), width: Math.round(h.size), y: Math.round(v.pos), height: Math.round(v.size) } };
  });
}
