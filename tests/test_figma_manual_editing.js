/**
 * DesignForge AI - Figma-parity manual editing engine suite
 * Covers the engine commands behind canvas editing: moving layers into and
 * out of frames, Alt-drag/⌘D duplicates (deep copies), multi-layer reorder,
 * Frame selection (⌥⌘G), discarding an empty text placeholder, and snapping
 * to sibling layers. Each must be a single, fully reversible undo step.
 */

import assert from 'node:assert';
import { CommandEngine } from '../src/engine/commands.js';
import { createInitialDocument, createNode } from '../src/engine/document.js';
import { computeWorldBounds, findSnapGuides } from '../src/engine/layout.js';

console.log('🧪 Starting Figma-parity manual editing engine suite...\n');

function setup() {
  const doc = createInitialDocument('Manual Editing');
  const page = doc.pages[0];
  page.rootIds = [];
  page.nodes = {};
  const engine = new CommandEngine(doc, page.id);
  const frame = createNode('frame', { name: 'Frame 1', transform: { x: 100, y: 100, width: 400, height: 300 } });
  frame.childIds = [];
  engine.addNode(frame, null, 'Create frame');
  const rect = createNode('rectangle', { name: 'Rectangle 1', transform: { x: 600, y: 120, width: 50, height: 40 } });
  engine.addNode(rect, null, 'Create rect');
  return { doc, page: engine.getActivePage(), engine, frame, rect };
}

console.log('1. Moving a layer into a frame keeps its on-canvas position and undoes in one step...');
{
  const { page, engine, frame, rect } = setup();
  const before = computeWorldBounds(page, rect.id);
  assert.ok(engine.reparentNodes([{ nodeId: rect.id, newParentId: frame.id, x: before.x - 100, y: before.y - 100 }]));
  assert.strictEqual(page.nodes[rect.id].parentId, frame.id);
  assert.ok(page.nodes[frame.id].childIds.includes(rect.id));
  assert.ok(!page.rootIds.includes(rect.id));
  const after = computeWorldBounds(page, rect.id);
  assert.deepStrictEqual([after.x, after.y], [before.x, before.y], 'world position must not jump');

  engine.undo();
  assert.strictEqual(page.nodes[rect.id].parentId, null);
  assert.deepStrictEqual(page.rootIds, [frame.id, rect.id], 'undo restores the original layer order');
  assert.strictEqual(page.nodes[rect.id].transform.x, 600);
  engine.redo();
  assert.strictEqual(page.nodes[rect.id].parentId, frame.id);
}
console.log('   ✓ Reparent is position-preserving and fully reversible.\n');

console.log('2. Duplicating a frame deep-copies its whole subtree (Alt-drag uses offset 0)...');
{
  const { page, engine, frame } = setup();
  const group = createNode('group', { name: 'Group', transform: { x: 10, y: 10, width: 50, height: 50 } });
  group.childIds = [];
  engine.addNode(group, frame.id);
  const leaf = createNode('rectangle', { name: 'Leaf', transform: { x: 0, y: 0, width: 10, height: 10 } });
  engine.addNode(leaf, group.id);

  const [copyId] = engine.duplicateNodes([frame.id], { offset: 0, rename: false });
  const copy = page.nodes[copyId];
  assert.strictEqual(copy.name, 'Frame 1');
  assert.strictEqual(copy.transform.x, 100);
  const copyGroup = page.nodes[copy.childIds[0]];
  assert.notStrictEqual(copyGroup.id, group.id, 'child must be a new node');
  assert.strictEqual(copyGroup.parentId, copyId);
  const copyLeaf = page.nodes[copyGroup.childIds[0]];
  assert.notStrictEqual(copyLeaf.id, leaf.id, 'grandchild must be a new node, not shared with the original');
  assert.strictEqual(copyLeaf.parentId, copyGroup.id);
  assert.strictEqual(page.rootIds.indexOf(copyId), page.rootIds.indexOf(frame.id) + 1, 'copy sits right above the original');

  const count = Object.keys(page.nodes).length;
  engine.undo();
  assert.strictEqual(Object.keys(page.nodes).length, count - 3, 'undo removes the copy and all its descendants');
  engine.redo();
  assert.ok(page.nodes[copyId] && page.nodes[copyLeaf.id], 'redo restores the whole copied subtree');
}
console.log('   ✓ Duplicate is a deep, single-step, redoable copy.\n');

console.log('3. Reordering several layers at once (bring to front / send backward)...');
{
  const { page, engine } = setup();
  const ids = ['a', 'b', 'c'].map(n => {
    const node = createNode('rectangle', { name: n, transform: { x: 0, y: 0, width: 10, height: 10 } });
    engine.addNode(node, null);
    return node.id;
  });
  const original = [...page.rootIds];
  engine.reorderNodes([original[0], original[2]], 'top');
  assert.deepStrictEqual(page.rootIds.slice(-2), [original[0], original[2]], 'selected layers move to the front, keeping their order');
  engine.undo();
  assert.deepStrictEqual(page.rootIds, original);
  engine.reorderNodes([ids[2]], 'down');
  assert.strictEqual(page.rootIds.indexOf(ids[2]), original.indexOf(ids[2]) - 1);
  assert.strictEqual(engine.reorderNodes([original[0]], 'bottom'), false, 'no-op reorder adds no history');
}
console.log('   ✓ Multi-layer reorder is one undo step and skips no-ops.\n');

console.log('4. Frame selection (⌥⌘G) wraps layers without moving them...');
{
  const { page, engine, rect } = setup();
  const r2 = createNode('rectangle', { name: 'R2', transform: { x: 700, y: 200, width: 20, height: 20 } });
  engine.addNode(r2, null);
  const before1 = computeWorldBounds(page, rect.id);
  const frameId = engine.wrapInFrame([rect.id, r2.id], 'Frame 2');
  const f = page.nodes[frameId];
  assert.deepStrictEqual([f.transform.x, f.transform.y, f.transform.width, f.transform.height], [600, 120, 120, 100]);
  assert.deepStrictEqual(f.childIds, [rect.id, r2.id]);
  const after1 = computeWorldBounds(page, rect.id);
  assert.deepStrictEqual([after1.x, after1.y], [before1.x, before1.y]);
  engine.undo();
  assert.ok(!page.nodes[frameId]);
  assert.strictEqual(page.nodes[rect.id].parentId, null);
  assert.strictEqual(page.nodes[rect.id].transform.x, 600);
  engine.redo();
  assert.strictEqual(page.nodes[rect.id].parentId, frameId);
}
console.log('   ✓ Frame selection is position-preserving and reversible.\n');

console.log('5. revertLast() discards a placeholder without leaving a redo entry...');
{
  const { page, engine } = setup();
  const text = createNode('text', { name: 'Text', text: { content: '' } });
  engine.addNode(text, null, 'Create text');
  assert.ok(engine.revertLast());
  assert.ok(!page.nodes[text.id]);
  assert.strictEqual(engine.canRedo(), false);
}
console.log('   ✓ Empty text placeholders vanish from history.\n');

console.log('6. Snapping considers only the given candidates and reports only matching guides...');
{
  const { page, frame } = setup();
  const sib = createNode('rectangle', { name: 'Sib', transform: { x: 20, y: 20, width: 100, height: 40 } });
  sib.parentId = frame.id;
  page.nodes[sib.id] = sib;
  page.nodes[frame.id].childIds.push(sib.id);
  // A dragged child 3px off the sibling's left edge (world x = 120 + 3).
  const dragged = { x: 123, y: 200, width: 30, height: 30 };
  const snap = findSnapGuides(page, dragged, [], 6, [sib.id, frame.id]);
  assert.strictEqual(snap.snapX, 120, 'snaps to the sibling left edge');
  assert.ok(snap.guides.every(g => g.type !== 'vertical' || [120, 135, 150].includes(g.x)), 'stale guides are filtered out');
  const none = findSnapGuides(page, { x: 2000, y: 2000, width: 10, height: 10 }, [], 6, [sib.id]);
  assert.strictEqual(none.snapX, null);
  assert.strictEqual(none.guides.length, 0);
}
console.log('   ✓ Sibling snapping works and only active guides are drawn.\n');

console.log('7. Dragging a layer into a frame in the Layers panel keeps its canvas position...');
{
  const { page, engine, frame, rect } = setup();
  assert.ok(engine.reorderNodeTo(rect.id, frame.id, 'inside'));
  assert.strictEqual(page.nodes[rect.id].parentId, frame.id);
  const wb = computeWorldBounds(page, rect.id);
  assert.deepStrictEqual([wb.x, wb.y], [600, 120], 'layer must not jump when reparented from the panel');
  engine.undo();
  assert.strictEqual(page.nodes[rect.id].parentId, null);
  assert.deepStrictEqual([page.nodes[rect.id].transform.x, page.nodes[rect.id].transform.y], [600, 120]);
}
console.log('   ✓ Panel reparenting is position-preserving and undoable.\n');

console.log('🎉 ALL FIGMA-PARITY MANUAL EDITING ENGINE CHECKS PASSED!');
