/**
 * Grid auto layout (fr / auto / fixed / minmax tracks, spans, placement), wrapping
 * stacks (horizontal and vertical wrap), and text-wrap balance / pretty.
 */
import assert from 'node:assert/strict';
import { parseGridTracks, parseTrack, solveTracks, placeGridItems, computeGridLayout, computeWrapLayout, tracksToCss, layoutContainerCss, gridChildCss } from '../src/engine/grid_layout.js';
import { computeWorldBounds } from '../src/engine/layout.js';
import { wrapGreedy, wrapParagraph } from '../src/engine/text_wrap.js';
import { LayoutTransformer } from '../src/compiler/layout.js';

const node = (id, w, h, layout = {}) => ({ id, type: 'rectangle', visible: true, transform: { x: 0, y: 0, width: w, height: h }, layout, childIds: [] });
const pageWith = (parent, children) => {
  parent.childIds = children.map(c => c.id);
  children.forEach(c => { c.parentId = parent.id; });
  return { nodes: Object.fromEntries([parent, ...children].map(n => [n.id, n])), rootIds: [parent.id] };
};

console.log('1. Track parsing: fr, px, auto, minmax, repeat, counts...');
assert.deepEqual(parseGridTracks('1fr 2fr 200px auto'), [{ kind: 'fr', value: 1 }, { kind: 'fr', value: 2 }, { kind: 'fixed', value: 200 }, { kind: 'auto', value: null }]);
assert.deepEqual(parseGridTracks('3'), [{ kind: 'fr', value: 1 }, { kind: 'fr', value: 1 }, { kind: 'fr', value: 1 }], 'a count makes equal 1fr tracks');
assert.deepEqual(parseGridTracks('repeat(2, 1fr) A'), [{ kind: 'fr', value: 1 }, { kind: 'fr', value: 1 }, { kind: 'auto', value: null }], 'A means auto, as in Figma');
assert.deepEqual(parseTrack('minmax(120px, 1fr)'), { kind: 'fr', value: 1, min: 120 });
assert.deepEqual(parseTrack('minmax(auto, 300px)'), { kind: 'auto', value: null, max: 300 });
assert.equal(parseGridTracks('1fr, 2fr').length, 2, 'commas are allowed between tracks');
assert.equal(parseGridTracks('1fr banana'), null, 'invalid input is rejected, not half-applied');
assert.equal(parseTrack('minmax(300px, 100px)'), null);
assert.equal(tracksToCss(parseGridTracks('1fr 200px minmax(120px, 1fr)')), '1fr 200px minmax(120px, 1fr)');

console.log('2. Track solving: proportional fr, fixed, auto content, min/max freezing...');
{
  const { sizes } = solveTracks(parseGridTracks('1fr 2fr'), 300, 0);
  assert.deepEqual(sizes, [100, 200], '2fr is twice 1fr (the gap Figma grid lacked)');
  const mixed = solveTracks(parseGridTracks('100px 1fr auto'), 500, 10, [0, 0, 80]);
  assert.deepEqual(mixed.sizes, [100, 300, 80]);
  assert.deepEqual(mixed.offsets, [0, 110, 420]);
  const clamped = solveTracks([{ kind: 'fr', value: 1, max: 50 }, { kind: 'fr', value: 1 }], 300, 0);
  assert.deepEqual(clamped.sizes, [50, 250], 'a capped fr track gives its share back');
  const floored = solveTracks([{ kind: 'fr', value: 1, min: 200 }, { kind: 'fr', value: 1 }], 300, 0);
  assert.deepEqual(floored.sizes, [200, 100]);
  const hug = solveTracks(parseGridTracks('1fr 1fr'), null, 0, [40, 60]);
  assert.deepEqual(hug.sizes, [40, 60], 'with hug sizing fr tracks size to content');
}

console.log('3. Placement: row-major auto flow, spans, explicit cells, implicit rows...');
{
  const items = [node('a', 1, 1, { gridColumnSpan: 2 }), node('b', 1, 1), node('c', 1, 1), node('d', 1, 1, { gridColumnStart: 3, gridRowStart: 1 })];
  const { placed, rows } = placeGridItems(3, items);
  assert.deepEqual(placed.get('d'), { col: 2, row: 0, colSpan: 1, rowSpan: 1 }, 'explicit cells are placed first');
  assert.deepEqual(placed.get('a'), { col: 0, row: 0, colSpan: 2, rowSpan: 1 });
  assert.deepEqual(placed.get('b'), { col: 0, row: 1, colSpan: 1, rowSpan: 1 });
  assert.deepEqual(placed.get('c'), { col: 1, row: 1, colSpan: 1, rowSpan: 1 });
  assert.equal(rows, 2, 'only the rows that hold items exist (auto row count)');
}

console.log('4. Grid layout positions children and fills cells...');
{
  const grid = node('g', 340, 400, { mode: 'grid', gridColumns: '1fr 2fr', gap: 20, rowGap: 10, paddingLeft: 10, paddingRight: 10, paddingTop: 10, paddingBottom: 10 });
  const kids = [node('k1', 40, 50), node('k2', 40, 30, { sizingHorizontal: 'fill' }), node('k3', 40, 20, { gridColumnSpan: 2, sizingHorizontal: 'fill' }), node('k4', 40, 20, { gridAlignX: 'center' })];
  const page = pageWith(grid, kids);
  const { boxes, columns } = computeGridLayout(grid, page);
  assert.deepEqual(columns.sizes, [100, 200], '(340 - 20 padding - 20 gap) split 1:2');
  assert.deepEqual(boxes.get('k1'), { x: 10, y: 10, width: 40, height: 50, cell: { col: 0, row: 0, colSpan: 1, rowSpan: 1 } });
  assert.equal(boxes.get('k2').x, 130);
  assert.equal(boxes.get('k2').width, 200, 'fill container takes the cell width');
  assert.equal(boxes.get('k3').y, 70, 'row 2 starts after the tallest row-1 item plus the row gap');
  assert.equal(boxes.get('k3').width, 320, 'a 2-column span covers both tracks and the gap');
  assert.equal(boxes.get('k4').x, 10 + (100 - 40) / 2, 'centred in its cell');
  // The renderer goes through computeWorldBounds.
  grid.transform.x = 100; grid.transform.y = 100;
  const world = computeWorldBounds(page, 'k2');
  assert.deepEqual(world, { x: 230, y: 110, width: 200, height: 30 });
}

console.log('5. Wrap: horizontal rows and vertical columns...');
{
  const row = node('r', 220, 200, { mode: 'stack-horizontal', wrap: 'wrap', gap: 10, rowGap: 6 });
  const kids = ['a', 'b', 'c', 'd'].map(id => node(id, 60, 20));
  const page = pageWith(row, kids);
  const pos = computeWrapLayout(row, page);
  assert.deepEqual(pos.get('c'), { x: 140, y: 0 }, 'three 60px items and two gaps fit in 220px');
  assert.deepEqual(pos.get('d'), { x: 0, y: 26 }, 'the fourth wraps onto a new row');
  assert.deepEqual(computeWorldBounds(page, 'd'), { x: 0, y: 26, width: 60, height: 20 });

  const col = node('v', 300, 100, { mode: 'stack-vertical', wrap: 'wrap', gap: 10, rowGap: 12 });
  const vk = ['p', 'q', 'r2'].map(id => node(id, 50, 40));
  const vpage = pageWith(col, vk);
  const vpos = computeWrapLayout(col, vpage);
  assert.deepEqual(vpos.get('q'), { x: 0, y: 50 });
  assert.deepEqual(vpos.get('r2'), { x: 62, y: 0 }, 'vertical wrap starts a new column');
}

console.log('6. Code export: CSS Grid, flex-wrap, spans, text-wrap...');
{
  assert.deepEqual(layoutContainerCss({ mode: 'grid', gridColumns: '1fr 2fr', gridRows: 'auto 100px', gap: 16, rowGap: 8 }),
    { display: 'grid', 'grid-template-columns': '1fr 2fr', 'grid-template-rows': 'auto 100px', gap: '8px 16px' });
  assert.equal(layoutContainerCss({ mode: 'stack-vertical', wrap: 'wrap', gap: 4 })['flex-wrap'], 'wrap');
  assert.deepEqual(gridChildCss({ layout: { gridColumnSpan: 2, gridRowStart: 3 } }), { 'grid-column': 'span 2', 'grid-row': '3 / span 1' });
  const lt = new LayoutTransformer();
  const css = lt.transformNodeToStyles({ type: 'frame', transform: { width: 300, height: 200 }, layout: { mode: 'grid', gridColumns: '1fr 1fr', gap: 12 } });
  assert.equal(css.display, 'grid');
  assert.equal(css['grid-template-columns'], '1fr 1fr');
  assert.equal(css['flex-direction'], undefined);
  const textCss = lt.transformNodeToStyles({ type: 'text', transform: { width: 100, height: 20 }, text: { content: 'Hi', fontSize: 16, textWrap: 'balance' } });
  assert.equal(textCss['text-wrap'], 'balance');
}

console.log('7. Text wrap: balance evens the lines; pretty avoids a lonely last word...');
{
  const measure = s => s.length * 10; // 10px per character
  const text = 'The quick brown fox jumps over the lazy dog';
  const greedy = wrapGreedy(measure, text, 300);
  const balanced = wrapParagraph(measure, text, 300, 'balance');
  assert.equal(balanced.length, greedy.length, 'balance keeps the line count');
  const spread = lines => Math.max(...lines.map(l => l.length)) - Math.min(...lines.map(l => l.length));
  assert.ok(spread(balanced) < spread(greedy), `balanced ${JSON.stringify(balanced)} is more even than ${JSON.stringify(greedy)}`);
  const orphan = 'Design tools should help teams ship';
  const g2 = wrapGreedy(measure, orphan, 310);
  assert.equal(g2[g2.length - 1], 'ship', 'greedy leaves a lonely last word');
  const p2 = wrapParagraph(measure, orphan, 310, 'pretty');
  assert.equal(p2.length, g2.length);
  assert.ok(p2[p2.length - 1].split(' ').length > 1, `pretty: ${JSON.stringify(p2)}`);
}

console.log('✓ grid layout, wrap and text wrap: all checks passed');
