/**
 * Layout grids on frames, as in Figma: columns, rows or a square grid.
 *
 * A frame stores `layoutGrids: [grid, ...]`. Each grid is
 *   { type: 'columns' | 'rows' | 'grid', count, gutter, margin, offset,
 *     sectionSize, alignment: 'stretch' | 'min' | 'center' | 'max',
 *     color, opacity, visible }
 * `count` may be 'auto' for columns and rows (fit as many sections of
 * `sectionSize` as there is room for).
 */

export const GRID_TYPES = ['columns', 'rows', 'grid'];
export const GRID_ALIGNMENTS = ['stretch', 'min', 'center', 'max'];

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/** A complete grid with defaults filled in, values clamped to sane ranges. */
export function normalizeLayoutGrid(grid = {}) {
  const type = GRID_TYPES.includes(grid.type) ? grid.type : 'columns';
  if (type === 'grid') {
    return {
      type,
      sectionSize: Math.max(1, num(grid.sectionSize, 10)),
      color: grid.color || '#FF0000',
      opacity: Math.min(1, Math.max(0, num(grid.opacity, 0.1))),
      visible: grid.visible !== false
    };
  }
  const alignment = GRID_ALIGNMENTS.includes(grid.alignment) ? grid.alignment : 'stretch';
  const count = grid.count === 'auto' ? 'auto' : Math.max(1, Math.round(num(grid.count, type === 'columns' ? 12 : 8)));
  return {
    type,
    count,
    gutter: Math.max(0, num(grid.gutter, 20)),
    alignment,
    margin: Math.max(0, num(grid.margin, alignment === 'stretch' ? 32 : 0)),
    offset: Math.max(0, num(grid.offset, 0)),
    sectionSize: Math.max(1, num(grid.sectionSize, 64)),
    color: grid.color || (type === 'columns' ? '#FF0000' : '#0D99FF'),
    opacity: Math.min(1, Math.max(0, num(grid.opacity, 0.1))),
    visible: grid.visible !== false
  };
}

export function defaultLayoutGrid(type = 'columns') {
  return normalizeLayoutGrid({ type });
}

/** Sections along one axis of length `length`: [{ start, size }] relative to the frame. */
function sections(grid, length) {
  const { gutter, alignment } = grid;
  let { count } = grid;
  let size;
  let start;

  if (alignment === 'stretch') {
    const avail = length - grid.margin * 2;
    if (count === 'auto') count = Math.max(1, Math.floor((avail + gutter) / (grid.sectionSize + gutter)));
    size = (avail - (count - 1) * gutter) / count;
    start = grid.margin;
  } else {
    size = grid.sectionSize;
    if (count === 'auto') count = Math.max(1, Math.floor((length - grid.offset * 2 + gutter) / (size + gutter)));
    const total = count * size + (count - 1) * gutter;
    if (alignment === 'min') start = grid.offset;
    else if (alignment === 'max') start = length - grid.offset - total;
    else start = (length - total) / 2;
  }
  if (!(size > 0)) return [];
  return Array.from({ length: count }, (_, i) => ({ start: start + i * (size + gutter), size }));
}

/**
 * What to draw for one grid inside a frame box {x, y, width, height}:
 *   columns/rows → { kind: 'bands', rects: [{x, y, width, height}] }
 *   grid         → { kind: 'lines', xs: [...], ys: [...] }
 */
export function layoutGridGeometry(gridInput, box) {
  const grid = normalizeLayoutGrid(gridInput);
  if (grid.type === 'grid') {
    const xs = [];
    const ys = [];
    for (let x = grid.sectionSize; x < box.width; x += grid.sectionSize) xs.push(box.x + x);
    for (let y = grid.sectionSize; y < box.height; y += grid.sectionSize) ys.push(box.y + y);
    return { kind: 'lines', xs, ys };
  }
  if (grid.type === 'columns') {
    return {
      kind: 'bands',
      rects: sections(grid, box.width).map(s => ({ x: box.x + s.start, y: box.y, width: s.size, height: box.height }))
    };
  }
  return {
    kind: 'bands',
    rects: sections(grid, box.height).map(s => ({ x: box.x, y: box.y + s.start, width: box.width, height: s.size }))
  };
}

/** `#RRGGBB` plus opacity → `rgba(...)`. */
export function gridFill(color, opacity) {
  const hex = String(color || '#FF0000').replace('#', '');
  const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex.slice(0, 6);
  const v = parseInt(full, 16);
  if (Number.isNaN(v)) return `rgba(255, 0, 0, ${opacity})`;
  return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${opacity})`;
}
