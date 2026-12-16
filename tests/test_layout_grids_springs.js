import assert from 'node:assert';
import { layoutGridGeometry, normalizeLayoutGrid, gridFill, defaultLayoutGrid } from '../src/engine/layout_grids.js';
import { ShortcutRegistry, resolveShortcut, isMac } from '../src/engine/shortcuts.js';

const box = { x: 100, y: 50, width: 1440, height: 900 };
const close = (a, b) => Math.abs(a - b) < 1e-6;

// ------------------------------------------------------------- layout grids
{
  // 12 stretch columns, margin 32, gutter 20 on 1440.
  const { kind, rects } = layoutGridGeometry({ type: 'columns', count: 12, margin: 32, gutter: 20 }, box);
  assert.strictEqual(kind, 'bands');
  assert.strictEqual(rects.length, 12);
  const w = (1440 - 64 - 11 * 20) / 12;
  assert.ok(close(rects[0].x, 132) && close(rects[0].width, w));
  assert.ok(close(rects[11].x + rects[11].width, 100 + 1440 - 32), 'last column ends at the right margin');
  assert.strictEqual(rects[0].height, 900);

  // Centered fixed-width columns.
  const c = layoutGridGeometry({ type: 'columns', count: 3, alignment: 'center', sectionSize: 100, gutter: 10 }, { x: 0, y: 0, width: 400, height: 10 }).rects;
  assert.deepStrictEqual(c.map(r => r.x), [40, 150, 260]);

  // Left aligned with offset, right aligned.
  const l = layoutGridGeometry({ type: 'columns', count: 2, alignment: 'min', offset: 8, sectionSize: 50, gutter: 10 }, { x: 0, y: 0, width: 400, height: 10 }).rects;
  assert.deepStrictEqual(l.map(r => r.x), [8, 68]);
  const r = layoutGridGeometry({ type: 'columns', count: 2, alignment: 'max', offset: 8, sectionSize: 50, gutter: 10 }, { x: 0, y: 0, width: 400, height: 10 }).rects;
  assert.strictEqual(r[1].x + r[1].width, 392);

  // Rows and auto count.
  const rows = layoutGridGeometry({ type: 'rows', count: 'auto', alignment: 'min', sectionSize: 100, gutter: 0 }, { x: 0, y: 0, width: 10, height: 350 }).rects;
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows.map(q => q.y), [0, 100, 200]);

  // Square grid.
  const sq = layoutGridGeometry({ type: 'grid', sectionSize: 10 }, { x: 0, y: 0, width: 35, height: 20 });
  assert.deepStrictEqual(sq, { kind: 'lines', xs: [10, 20, 30], ys: [10] });

  // Defaults and clamping.
  assert.strictEqual(defaultLayoutGrid().count, 12);
  assert.strictEqual(normalizeLayoutGrid({ count: -3, gutter: -5, opacity: 4 }).count, 1);
  assert.strictEqual(normalizeLayoutGrid({ gutter: -5 }).gutter, 0);
  assert.strictEqual(normalizeLayoutGrid({ opacity: 4 }).opacity, 1);
  assert.deepStrictEqual(layoutGridGeometry({ type: 'columns', count: 50, margin: 400, gutter: 20 }, { x: 0, y: 0, width: 300, height: 10 }).rects, [], 'no room draws nothing');
  assert.strictEqual(gridFill('#ff0000', 0.1), 'rgba(255, 0, 0, 0.1)');
}

// ------------------------------------------- ⌃G toggles grids, ⌘G still groups
{
  const calls = [];
  const app = new Proxy({}, { get: (_, name) => () => calls.push(name) });
  const registry = new ShortcutRegistry(app);
  const ev = mods => ({ key: 'g', code: 'KeyG', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
  if (isMac) {
    assert.strictEqual(resolveShortcut(registry.shortcuts, ev({ ctrlKey: true }))?.id, 'layoutGrids');
    assert.strictEqual(resolveShortcut(registry.shortcuts, ev({ metaKey: true }))?.id, 'group');
  } else {
    assert.strictEqual(resolveShortcut(registry.shortcuts, { key: '$', code: 'Digit4', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false })?.id, 'layoutGrids');
    assert.strictEqual(resolveShortcut(registry.shortcuts, ev({ ctrlKey: true }))?.id, 'group');
  }
}

console.log('Layout grid tests passed');

// ------------------------------------------------------------ spring easing
{
  const { springEasing, springSettleTime, collectSpringEasings, SPRING_PRESETS, normalizeSpring } = await import('../src/engine/prototype/spring_easing.js');
  const bouncy = springEasing(SPRING_PRESETS.bouncy);
  assert.ok(bouncy.easing.startsWith('linear(0, '), 'CSS linear() easing');
  assert.ok(bouncy.easing.endsWith(', 1)'));
  assert.ok(Math.max(...bouncy.points) > 1.05, 'an under-damped spring overshoots');
  const slow = springEasing(SPRING_PRESETS.slow);
  assert.ok(Math.max(...slow.points) <= 1.05, 'slow spring barely overshoots');
  // Heavier damping settles without overshoot (critically damped: 2*sqrt(k*m)).
  const critical = springEasing({ mass: 1, stiffness: 100, damping: 20 });
  assert.ok(critical.points.every((p, i, a) => i === 0 || p >= a[i - 1] - 1e-9), 'critically damped is monotonic');
  // Stiffer springs finish sooner.
  assert.ok(springSettleTime(SPRING_PRESETS.quick) < springSettleTime(SPRING_PRESETS.gentle));
  assert.ok(bouncy.duration > 100 && bouncy.duration < 3000, `plausible duration ${bouncy.duration}`);
  assert.deepStrictEqual(normalizeSpring({ mass: -1, stiffness: 'x', damping: 9999 }), { mass: 0.1, stiffness: 100, damping: 200 });

  const doc = { pages: [{ nodes: { a: { id: 'a', interactions: [{ easing: 'ease-out' }, { easing: 'spring', spring: { mass: 2, stiffness: 200, damping: 10 } }] } } }] };
  const springs = collectSpringEasings(doc);
  assert.deepStrictEqual(Object.keys(springs.presets), ['gentle', 'quick', 'bouncy', 'slow']);
  const key = springs.byInteraction.a[1];
  assert.strictEqual(key, '2,200,10');
  assert.ok(springs.table[key].easing.startsWith('linear('));
}

console.log('Spring easing tests passed');
