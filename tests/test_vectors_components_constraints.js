import assert from 'node:assert';
import { createInitialDocument, createNode, createPage } from '../src/engine/document.js';
import { CommandEngine } from '../src/engine/commands.js';
import {
  parsePath, serializePath, pathBounds, nodePathSegments, vectorGeometry,
  smoothSegments, simplifyPoints, anchorPoints
} from '../src/engine/vector_path.js';
import { combineAsVariants, variantOptions, swapInstance } from '../src/engine/components.js';
import { constrainedChildTransforms, usesConstraints } from '../src/engine/constraints.js';
import { buildSvgExport } from '../src/engine/exporters.js';
import { connectionEndAt, retargetInteraction } from '../src/engine/prototype/connections.js';

// ---------------------------------------------------------------- vector paths
{
  const segs = parsePath('M10 10 h20 v20 l-20 0 z');
  assert.deepStrictEqual(segs.map(s => s.cmd), ['M', 'L', 'L', 'L', 'Z'], 'relative h/v/l become absolute lines');
  assert.deepStrictEqual(pathBounds(segs), { x: 10, y: 10, width: 20, height: 20 });
  assert.strictEqual(serializePath(segs), 'M10 10 L30 10 L30 30 L10 30 Z');

  const quad = parsePath('M0 0 Q50 100 100 0');
  assert.strictEqual(quad[1].cmd, 'C', 'quadratic converted to cubic');
  assert.strictEqual(quad[1].x, 100);

  const arc = parsePath('M0 50 A50 50 0 0 1 100 50');
  assert.ok(arc.length >= 2 && arc.slice(1).every(s => s.cmd === 'C'), 'arc converted to cubics');
  const arcEnd = arc[arc.length - 1];
  assert.ok(Math.abs(arcEnd.x - 100) < 1e-6 && Math.abs(arcEnd.y - 50) < 1e-6, 'arc ends at its endpoint');

  const implicit = parsePath('M0 0 10 10 20 0');
  assert.deepStrictEqual(implicit.map(s => s.cmd), ['M', 'L', 'L'], 'extra moveto pairs are lines');

  // A path stored in a 10×10 view box fills a 100×50 node box.
  const node = { type: 'vector', vectorPaths: [{ d: 'M0 0 L10 10' }], vectorViewBox: { x: 0, y: 0, width: 10, height: 10 } };
  const mapped = nodePathSegments(node, { x: 5, y: 5, width: 100, height: 50 });
  assert.deepStrictEqual([mapped[1].x, mapped[1].y], [105, 55]);

  const geo = vectorGeometry(parsePath('M20 30 L60 30 L40 70 Z'));
  assert.deepStrictEqual(geo.box, { x: 20, y: 30, width: 40, height: 40 });
  assert.ok(geo.vectorPaths[0].d.startsWith('M0 0'), 'stored relative to its own box');

  const smooth = smoothSegments([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }]);
  assert.deepStrictEqual(smooth.map(s => s.cmd), ['M', 'C', 'C']);
  assert.strictEqual(simplifyPoints([{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 5, y: 0 }]).length, 2);
  assert.strictEqual(anchorPoints(segs).length, 4);
}

// -------------------------------------------------- SVG export of vectors etc.
{
  const vec = createNode('vector', { transform: { x: 0, y: 0, width: 40, height: 40 }, style: { fills: [{ type: 'solid', color: '#ff0000', opacity: 1 }], strokes: [{ color: '#000000', width: 2 }] } });
  vec.vectorPaths = [{ d: 'M0 0 L40 0 L20 40 Z' }];
  vec.vectorViewBox = { x: 0, y: 0, width: 40, height: 40 };
  const star = createNode('star', { transform: { x: 60, y: 0, width: 40, height: 40 } });
  const arrow = createNode('arrow', { transform: { x: 0, y: 60, width: 100, height: 10, rotation: 30 }, style: { fills: [], strokes: [{ color: '#0000ff', width: 2 }] } });
  const page = { nodes: { [vec.id]: vec, [star.id]: star, [arrow.id]: arrow }, rootIds: [vec.id, star.id, arrow.id] };
  const svg = buildSvgExport({ name: 't' }, page, [vec.id, star.id, arrow.id]);
  assert.ok(/<path d="M0 0 L40 0 L20 40 Z" fill="#ff0000"/.test(svg), 'vector exported as a path, not a rect');
  assert.ok(svg.includes('stroke="#000000" stroke-width="2"'), 'vector stroke exported');
  assert.ok(/<polygon points="[^"]+" fill=/.test(svg), 'star exported as a polygon');
  assert.ok(svg.includes('transform="rotate(30'), 'rotation exported');
  assert.ok(svg.split('<polygon').length >= 3, 'arrow head exported');
}

// ------------------------------------------------------------------ components
{
  const doc = createInitialDocument('Components');
  const page = createPage('P');
  doc.pages = [page];
  const engine = new CommandEngine(doc, page.id);
  const button = createNode('frame', { name: 'Button', transform: { x: 0, y: 0, width: 120, height: 40 }, style: { fills: [{ type: 'solid', color: '#2563eb', opacity: 1 }], cornerRadius: 4 } });
  const label = createNode('text', { name: 'Label', parentId: button.id, transform: { x: 10, y: 10, width: 100, height: 20 }, text: { content: 'OK' } });
  button.childIds.push(label.id);
  page.nodes[button.id] = button; page.nodes[label.id] = label; page.rootIds.push(button.id);

  engine.createComponentFromNode(button.id);
  assert.strictEqual(page.nodes[button.id].isMainComponent, true, 'the layer itself becomes the main component');
  assert.strictEqual(doc.components.length, 1);

  const [copyId] = engine.duplicateNodes([button.id]);
  const instance = page.nodes[copyId];
  assert.strictEqual(instance.mainNodeId, button.id, 'a copy of a main is a linked instance');
  assert.strictEqual(instance.name, 'Button', 'instances keep the main name');
  const instLabel = page.nodes[instance.childIds[0]];
  assert.strictEqual(instLabel.mainNodeId, label.id, 'children are linked too');

  // Main edits flow to instances.
  engine.updateNode(button.id, { style: { cornerRadius: 12 } }, 'radius');
  engine.updateNode(label.id, { text: { content: 'Save' } }, 'text');
  assert.strictEqual(page.nodes[copyId].style.cornerRadius, 12);
  assert.strictEqual(page.nodes[instance.childIds[0]].text.content, 'Save');

  // Overrides survive later main edits; other properties still follow.
  engine.updateNode(copyId, { style: { cornerRadius: 2 } }, 'override');
  engine.updateNode(button.id, { style: { cornerRadius: 20, fills: [{ type: 'solid', color: '#ff0000', opacity: 1 }] } }, 'main');
  assert.strictEqual(page.nodes[copyId].style.cornerRadius, 2, 'override kept');
  assert.strictEqual(page.nodes[copyId].style.fills[0].color, '#ff0000', 'non-overridden property follows');

  // Undo returns the instance to its previous state.
  engine.undo();
  assert.strictEqual(page.nodes[copyId].style.fills[0].color, '#2563eb');

  // Adding a child to the main adds it to the instance.
  const icon = createNode('ellipse', { name: 'Icon', transform: { x: 0, y: 0, width: 10, height: 10 } });
  engine.addNode(icon, button.id, 'icon');
  assert.strictEqual(page.nodes[copyId].childIds.length, 2, 'new main child appears in the instance');

  // Reset overrides, then detach (layer type is kept).
  engine.resetOverrides(copyId);
  assert.strictEqual(page.nodes[copyId].style.cornerRadius, page.nodes[button.id].style.cornerRadius);
  engine.detachInstance(copyId);
  assert.strictEqual(page.nodes[copyId].mainNodeId, undefined);
  assert.strictEqual(page.nodes[copyId].type, 'frame');
  engine.updateNode(button.id, { style: { cornerRadius: 33 } }, 'after detach');
  assert.notStrictEqual(page.nodes[copyId].style.cornerRadius, 33, 'detached copy no longer follows');

  // Variants: combine two mains, swap an instance between them.
  const alt = createNode('frame', { name: 'Button Secondary', transform: { x: 200, y: 0, width: 120, height: 40 } });
  page.nodes[alt.id] = alt; page.rootIds.push(alt.id);
  engine.createComponentFromNode(alt.id);
  const setId = engine.transact('variants', () => combineAsVariants(doc, page, [button.id, alt.id], createNode));
  assert.ok(page.nodes[setId].isComponentSet);
  assert.deepStrictEqual(variantOptions(doc, button.id).map(v => v.id), [button.id, alt.id]);
  const [inst2] = engine.duplicateNodes([button.id]);
  engine.transact('swap', () => swapInstance(doc, page, inst2, alt.id));
  assert.strictEqual(page.nodes[inst2].mainNodeId, alt.id);
}

// ----------------------------------------------------------------- constraints
{
  const nodes = {
    a: { constraints: { horizontal: 'right', vertical: 'bottom' } },
    b: { constraints: { horizontal: 'left-right', vertical: 'center' } },
    c: { constraints: { horizontal: 'scale', vertical: 'top' } },
    d: {}
  };
  const t = (x, y, w, h) => ({ x, y, width: w, height: h });
  const out = constrainedChildTransforms(
    [{ id: 'a', transform: t(150, 50, 40, 40) }, { id: 'b', transform: t(10, 40, 180, 20) }, { id: 'c', transform: t(50, 0, 50, 10) }, { id: 'd', transform: t(5, 5, 10, 10) }],
    { width: 200, height: 100 }, { width: 300, height: 200 }, nodes
  );
  const by = Object.fromEntries(out.map(o => [o.id, o.transform]));
  assert.deepStrictEqual([by.a.x, by.a.y], [250, 150], 'right/bottom pinned');
  assert.deepStrictEqual([by.b.x, by.b.width, by.b.y], [10, 280, 90], 'left-right stretches, center moves half');
  assert.deepStrictEqual([by.c.x, by.c.width], [75, 75], 'scale');
  assert.deepStrictEqual([by.d.x, by.d.y], [5, 5], 'default left/top stays');
  assert.strictEqual(usesConstraints({ type: 'frame', layout: { mode: 'stack-vertical' } }), false, 'auto layout frames ignore constraints');
}

// ------------------------------------------------- prototype connection edits
{
  const src = createNode('rectangle', { transform: { x: 0, y: 0, width: 50, height: 50 } });
  const target = createNode('frame', { transform: { x: 300, y: 100, width: 200, height: 200 } });
  src.interactions = [{ trigger: 'click', action: 'navigate', targetId: target.id }];
  const page = { nodes: { [src.id]: src, [target.id]: target }, rootIds: [src.id, target.id] };
  assert.deepStrictEqual(connectionEndAt(page, { x: 301, y: 141 }, 1), { sourceId: src.id, index: 0 }, 'arrow end is hit-testable');
  assert.strictEqual(connectionEndAt(page, { x: 400, y: 250 }, 1), null);
  assert.strictEqual(retargetInteraction(src.interactions, 0, 'other')[0].targetId, 'other', 're-point');
  assert.strictEqual(retargetInteraction(src.interactions, 0, null).length, 0, 'dropping on nothing removes');
  assert.strictEqual(src.interactions[0].targetId, target.id, 'input is not mutated');
}

console.log('Vector paths, SVG export, components, constraints and connection tests passed');
