/**
 * DesignForge: 2D Grid auto layout and wrapping stacks.
 *
 * Grid follows CSS Grid, including the parts design tools usually leave out:
 *   tracks      { kind: 'fr' | 'fixed' | 'auto', value, min, max }
 *               "1fr 2fr 200px auto minmax(120px, 1fr) repeat(3, 1fr)"
 *   spans       child.layout.gridColumnSpan / gridRowSpan (default 1)
 *   placement   child.layout.gridColumnStart / gridRowStart (1-based) or automatic,
 *               row by row, skipping occupied cells; rows beyond the explicit
 *               ones are added as `auto` rows, and empty trailing rows take no space
 *   gaps        layout.gap (columns) and layout.rowGap (rows; defaults to gap)
 *   alignment   per child: layout.gridAlignX / gridAlignY ('start' | 'center' | 'end' | 'stretch');
 *               otherwise the parent's justifyItems / alignItems
 *   sizing      a child with sizingHorizontal / sizingVertical = 'fill' (or stretch) takes the cell size
 *
 * Wrap: stack-horizontal with layout.wrap === 'wrap' breaks into rows; stack-vertical with
 * wrap breaks into columns (vertical wrap). The cross-axis gap is layout.rowGap ?? gap.
 *
 * Pure functions: no DOM, used by the renderer (through layout.js), the code compiler
 * and the MCP tools.
 */

const MAX_TRACKS = 64;

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** One track from a token: `1fr`, `200`, `200px`, `auto`, `A`, `minmax(a, b)`. */
export function parseTrack(token) {
  const t = String(token ?? '').trim().toLowerCase();
  if (!t) return null;
  const mm = t.match(/^minmax\(\s*([^,]+?)\s*,\s*([^)]+?)\s*\)$/);
  if (mm) {
    const lo = parseTrack(mm[1]);
    const hi = parseTrack(mm[2]);
    if (!lo || !hi) return null;
    // minmax(120px, 1fr) → fr track with a floor; minmax(auto, 300px) → auto with a ceiling
    const base = hi.kind === 'fixed' ? (lo.kind === 'fixed' ? { kind: 'auto' } : { kind: lo.kind, value: lo.value }) : { kind: hi.kind, value: hi.value };
    const track = { kind: base.kind, value: base.kind === 'auto' ? null : base.value };
    if (lo.kind === 'fixed') track.min = lo.value;
    if (hi.kind === 'fixed') track.max = hi.value;
    if (track.min != null && track.max != null && track.max < track.min) return null;
    return track;
  }
  if (t === 'auto' || t === 'a' || t === 'hug') return { kind: 'auto', value: null };
  const fr = t.match(/^(\d*\.?\d+)\s*fr$/);
  if (fr) { const v = Number(fr[1]); return v > 0 ? { kind: 'fr', value: v } : null; }
  const px = t.match(/^(\d*\.?\d+)\s*(px)?$/);
  if (px) return { kind: 'fixed', value: Number(px[1]) };
  return null;
}

/** Splits on whitespace outside parentheses. */
function splitTopLevel(text) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Parses a track list. A bare number N means N equal `1fr` tracks ("3" → 1fr 1fr 1fr),
 * like typing a count in Figma's grid fields. Returns null when anything is invalid.
 */
export function parseGridTracks(input) {
  if (Array.isArray(input)) return input.every(t => t && ['fr', 'fixed', 'auto'].includes(t.kind)) ? input.map(t => ({ ...t })) : null;
  const text = String(input ?? '').trim().replace(/,\s*(?![^(]*\))/g, ' ');
  if (!text) return null;
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    return n >= 1 && n <= MAX_TRACKS ? Array.from({ length: n }, () => ({ kind: 'fr', value: 1 })) : null;
  }
  const tracks = [];
  for (const token of splitTopLevel(text)) {
    const rep = token.match(/^repeat\(\s*(\d+)\s*,\s*(.+)\)$/i);
    if (rep) {
      const inner = parseGridTracks(rep[2]);
      if (!inner) return null;
      for (let i = 0; i < Number(rep[1]); i++) tracks.push(...inner.map(t => ({ ...t })));
    } else {
      const track = parseTrack(token);
      if (!track) return null;
      tracks.push(track);
    }
    if (tracks.length > MAX_TRACKS) return null;
  }
  return tracks.length ? tracks : null;
}

/** CSS text for one track / a track list (`grid-template-columns`). */
export function trackToCss(t) {
  if (!t) return 'auto';
  const base = t.kind === 'fr' ? `${num(t.value, 1)}fr` : t.kind === 'fixed' ? `${num(t.value)}px` : 'auto';
  if (t.min != null || t.max != null) {
    const lo = t.min != null ? `${t.min}px` : 'auto';
    const hi = t.max != null ? (t.kind === 'fixed' ? base : `${t.max}px`) : base;
    // minmax(lo, fr) with a ceiling has no CSS form; the ceiling wins in the solver, emit it here too.
    return `minmax(${lo}, ${t.kind === 'fr' && t.max != null ? `${t.max}px` : hi})`;
  }
  return base;
}
export const tracksToCss = tracks => (tracks || []).map(trackToCss).join(' ');

const clampTrack = (t, size) => Math.max(t.min ?? 0, Math.min(t.max ?? Infinity, size));

/**
 * Sizes tracks. `available` is the content-box length (null = hug: fr behaves like auto).
 * `content[i]` is the largest single-span item in track i.
 */
export function solveTracks(tracks, available, gap, content = []) {
  const n = tracks.length;
  const sizes = new Array(n).fill(0);
  const gaps = Math.max(0, n - 1) * gap;
  let used = gaps;
  const frIdx = [];
  tracks.forEach((t, i) => {
    if (t.kind === 'fixed') sizes[i] = clampTrack(t, num(t.value));
    else if (t.kind === 'auto' || available == null) sizes[i] = clampTrack(t, num(content[i]));
    else { frIdx.push(i); return; }
    used += sizes[i];
  });
  if (frIdx.length && available != null) {
    // Distribute the free space by weight; tracks that hit min/max are frozen and the rest re-share.
    let free = Math.max(0, available - used);
    let open = [...frIdx];
    for (let guard = 0; guard < n + 1 && open.length; guard++) {
      const weight = open.reduce((s, i) => s + num(tracks[i].value, 1), 0) || 1;
      const unit = free / weight;
      const frozen = [];
      for (const i of open) {
        const want = unit * num(tracks[i].value, 1);
        const got = clampTrack(tracks[i], want);
        if (got !== want) { sizes[i] = got; frozen.push(i); }
      }
      if (!frozen.length) { for (const i of open) sizes[i] = unit * num(tracks[i].value, 1); break; }
      free = Math.max(0, free - frozen.reduce((s, i) => s + sizes[i], 0));
      open = open.filter(i => !frozen.includes(i));
    }
  }
  const offsets = []; let at = 0;
  sizes.forEach((s, i) => { offsets.push(at); at += s + (i < n - 1 ? gap : 0); });
  return { sizes, offsets, total: n ? at : 0 };
}

const inFlow = node => Boolean(node?.transform) && node.visible !== false && node.layout?.positioning !== 'absolute';

/** Auto-placement: returns Map(childId → { col, row, colSpan, rowSpan }) (0-based) and the row count. */
export function placeGridItems(columns, children) {
  const cols = Math.max(1, columns);
  const taken = new Set();
  const key = (r, c) => `${r}:${c}`;
  const fits = (r, c, rs, cs) => {
    if (c + cs > cols) return false;
    for (let y = r; y < r + rs; y++) for (let x = c; x < c + cs; x++) if (taken.has(key(y, x))) return false;
    return true;
  };
  const mark = (r, c, rs, cs) => { for (let y = r; y < r + rs; y++) for (let x = c; x < c + cs; x++) taken.add(key(y, x)); };
  const placed = new Map();
  let rows = 0;
  // Items with an explicit start go first, as in CSS.
  const explicit = children.filter(ch => ch.layout?.gridColumnStart || ch.layout?.gridRowStart);
  const auto = children.filter(ch => !explicit.includes(ch));
  for (const ch of explicit) {
    const cs = Math.min(cols, Math.max(1, Math.round(num(ch.layout?.gridColumnSpan, 1))));
    const rs = Math.max(1, Math.round(num(ch.layout?.gridRowSpan, 1)));
    const c = Math.min(cols - cs, Math.max(0, Math.round(num(ch.layout?.gridColumnStart, 1)) - 1));
    let r = Math.max(0, Math.round(num(ch.layout?.gridRowStart, 1)) - 1);
    if (!ch.layout?.gridRowStart) { r = 0; while (!fits(r, c, rs, cs)) r++; }
    mark(r, c, rs, cs);
    placed.set(ch.id, { col: c, row: r, colSpan: cs, rowSpan: rs });
    rows = Math.max(rows, r + rs);
  }
  let cursorR = 0; let cursorC = 0;
  for (const ch of auto) {
    const cs = Math.min(cols, Math.max(1, Math.round(num(ch.layout?.gridColumnSpan, 1))));
    const rs = Math.max(1, Math.round(num(ch.layout?.gridRowSpan, 1)));
    let r = cursorR; let c = cursorC;
    for (let guard = 0; guard < 10000 && !fits(r, c, rs, cs); guard++) { c++; if (c + cs > cols) { c = 0; r++; } }
    mark(r, c, rs, cs);
    placed.set(ch.id, { col: c, row: r, colSpan: cs, rowSpan: rs });
    rows = Math.max(rows, r + rs);
    cursorR = r; cursorC = c + cs;
    if (cursorC >= cols) { cursorC = 0; cursorR++; }
  }
  return { placed, rows };
}

const padding = l => ({ top: num(l.paddingTop), right: num(l.paddingRight), bottom: num(l.paddingBottom), left: num(l.paddingLeft) });

/**
 * Lays out a grid parent: returns Map(childId → { x, y, width, height }) relative to the parent,
 * plus the column/row geometry (for the canvas overlay and Dev Mode).
 */
export function computeGridLayout(parent, page) {
  const l = parent.layout || {};
  const pad = padding(l);
  const children = (parent.childIds || []).map(id => page.nodes[id]).filter(inFlow);
  const columns = parseGridTracks(l.gridColumns) || [{ kind: 'fr', value: 1 }, { kind: 'fr', value: 1 }];
  const explicitRows = parseGridTracks(l.gridRows) || [];
  const colGap = num(l.columnGap ?? l.gap);
  const rowGap = num(l.rowGap ?? l.gap);
  const { placed, rows: usedRows } = placeGridItems(columns.length, children);
  // Explicit rows always exist when set; implicit rows are `auto`. With the `auto` row count
  // (no explicit rows), empty rows are dropped automatically.
  const rowCount = Math.max(usedRows, explicitRows.length);
  const rowsTracks = Array.from({ length: rowCount }, (_, i) => explicitRows[i] || { kind: 'auto', value: null });
  const colContent = new Array(columns.length).fill(0);
  const rowContent = new Array(rowCount).fill(0);
  for (const ch of children) {
    const p = placed.get(ch.id);
    if (p.colSpan === 1 && ch.layout?.sizingHorizontal !== 'fill') colContent[p.col] = Math.max(colContent[p.col], num(ch.transform.width));
    if (p.rowSpan === 1 && ch.layout?.sizingVertical !== 'fill') rowContent[p.row] = Math.max(rowContent[p.row], num(ch.transform.height));
  }
  const hugW = l.sizingHorizontal === 'hug';
  const hugH = l.sizingVertical === 'hug';
  const availW = hugW ? null : Math.max(0, num(parent.transform?.width) - pad.left - pad.right);
  const availH = hugH ? null : Math.max(0, num(parent.transform?.height) - pad.top - pad.bottom);
  const col = solveTracks(columns, availW, colGap, colContent);
  const row = solveTracks(rowsTracks, availH, rowGap, rowContent);
  const boxes = new Map();
  for (const ch of children) {
    const p = placed.get(ch.id);
    const cellX = pad.left + col.offsets[p.col];
    const cellY = pad.top + (row.offsets[p.row] ?? 0);
    const cellW = col.offsets[p.col + p.colSpan - 1] + col.sizes[p.col + p.colSpan - 1] - col.offsets[p.col];
    const lastRow = Math.min(rowCount - 1, p.row + p.rowSpan - 1);
    const cellH = (row.offsets[lastRow] ?? 0) + (row.sizes[lastRow] ?? 0) - (row.offsets[p.row] ?? 0);
    const ax = ch.layout?.gridAlignX || l.justifyItems || 'start';
    const ay = ch.layout?.gridAlignY || (l.alignItems === 'stretch' ? 'stretch' : l.alignItems) || 'start';
    const w = ch.layout?.sizingHorizontal === 'fill' || ax === 'stretch' ? cellW : num(ch.transform.width);
    const h = ch.layout?.sizingVertical === 'fill' || ay === 'stretch' ? cellH : num(ch.transform.height);
    const off = (a, cell, size) => (a === 'center' ? (cell - size) / 2 : a === 'end' ? cell - size : 0);
    boxes.set(ch.id, { x: cellX + off(ax, cellW, w), y: cellY + off(ay, cellH, h), width: w, height: h, cell: { ...p } });
  }
  return {
    boxes,
    columns: col, rows: row, rowTracks: rowsTracks, columnTracks: columns,
    contentWidth: col.total + pad.left + pad.right,
    contentHeight: row.total + pad.top + pad.bottom
  };
}

/**
 * Wrapping stacks. Horizontal wrap breaks rows at the available width; vertical wrap breaks
 * columns at the available height. Returns Map(childId → { x, y }).
 */
export function computeWrapLayout(parent, page) {
  const l = parent.layout || {};
  const pad = padding(l);
  const horizontal = l.mode !== 'stack-vertical';
  const children = (parent.childIds || []).map(id => page.nodes[id]).filter(inFlow);
  const gap = num(l.gap);
  const crossGap = num(l.rowGap ?? l.counterAxisSpacing ?? l.gap);
  const main = n => (horizontal ? num(n.transform.width) : num(n.transform.height));
  const cross = n => (horizontal ? num(n.transform.height) : num(n.transform.width));
  const limit = horizontal ? num(parent.transform?.width) - pad.left - pad.right : num(parent.transform?.height) - pad.top - pad.bottom;
  const lines = [];
  let line = { items: [], main: 0, cross: 0 };
  for (const ch of children) {
    const add = (line.items.length ? gap : 0) + main(ch);
    if (line.items.length && line.main + add > limit + 0.5) { lines.push(line); line = { items: [], main: 0, cross: 0 }; }
    line.main += (line.items.length ? gap : 0) + main(ch);
    line.cross = Math.max(line.cross, cross(ch));
    line.items.push(ch);
  }
  if (line.items.length) lines.push(line);
  const out = new Map();
  let crossAt = horizontal ? pad.top : pad.left;
  for (const ln of lines) {
    const free = Math.max(0, limit - ln.main);
    const jc = l.justifyContent || 'start';
    let mainAt = (horizontal ? pad.left : pad.top) + (jc === 'center' ? free / 2 : jc === 'end' ? free : 0);
    const between = jc === 'space-between' && ln.items.length > 1 ? free / (ln.items.length - 1) : 0;
    for (const ch of ln.items) {
      const a = l.alignItems || 'start';
      const crossOff = a === 'center' ? (ln.cross - cross(ch)) / 2 : a === 'end' ? ln.cross - cross(ch) : 0;
      out.set(ch.id, horizontal ? { x: mainAt, y: crossAt + crossOff } : { x: crossAt + crossOff, y: mainAt });
      mainAt += main(ch) + gap + between;
    }
    crossAt += ln.cross + crossGap;
  }
  return out;
}

export const isWrapping = layout => Boolean(layout) && (layout.mode === 'wrap' || ((layout.mode === 'stack-horizontal' || layout.mode === 'stack-vertical') && layout.wrap === 'wrap'));

/** CSS for a grid or wrapping container (used by the code compiler and Dev Mode). */
export function layoutContainerCss(layout) {
  if (!layout) return {};
  if (layout.mode === 'grid') {
    const css = { display: 'grid', 'grid-template-columns': tracksToCss(parseGridTracks(layout.gridColumns) || [{ kind: 'fr', value: 1 }, { kind: 'fr', value: 1 }]) };
    const rows = parseGridTracks(layout.gridRows);
    if (rows) css['grid-template-rows'] = tracksToCss(rows);
    const cg = num(layout.columnGap ?? layout.gap); const rg = num(layout.rowGap ?? layout.gap);
    if (cg || rg) css.gap = rg === cg ? `${cg}px` : `${rg}px ${cg}px`;
    if (layout.justifyItems && layout.justifyItems !== 'start') css['justify-items'] = layout.justifyItems;
    if (layout.alignItems && layout.alignItems !== 'start') css['align-items'] = layout.alignItems;
    return css;
  }
  if (isWrapping(layout)) {
    const css = { display: 'flex', 'flex-direction': layout.mode === 'stack-vertical' ? 'column' : 'row', 'flex-wrap': 'wrap' };
    const g = num(layout.gap); const rg = num(layout.rowGap ?? layout.gap);
    if (g || rg) css.gap = layout.mode === 'stack-vertical' ? `${g}px ${rg}px` : `${rg}px ${g}px`;
    return css;
  }
  return {};
}

/** CSS for a grid child (spans and explicit placement). */
export function gridChildCss(child) {
  const l = child?.layout || {};
  const css = {};
  const cs = Math.round(num(l.gridColumnSpan, 1)); const rs = Math.round(num(l.gridRowSpan, 1));
  if (l.gridColumnStart) css['grid-column'] = `${l.gridColumnStart} / span ${Math.max(1, cs)}`;
  else if (cs > 1) css['grid-column'] = `span ${cs}`;
  if (l.gridRowStart) css['grid-row'] = `${l.gridRowStart} / span ${Math.max(1, rs)}`;
  else if (rs > 1) css['grid-row'] = `span ${rs}`;
  if (l.gridAlignX && l.gridAlignX !== 'start') css['justify-self'] = l.gridAlignX;
  if (l.gridAlignY && l.gridAlignY !== 'start') css['align-self'] = l.gridAlignY;
  return css;
}
