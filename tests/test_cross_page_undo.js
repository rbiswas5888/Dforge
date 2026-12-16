/**
 * DesignForge AI - Cross-Page Undo/Redo Integrity Suite
 * Regression test: undo/redo must resolve to the page a command was created
 * on, not whatever page is active when undo/redo is invoked.
 */

import assert from 'node:assert';
import { CommandEngine } from '../src/engine/commands.js';

console.log('🧪 Starting Cross-Page Undo/Redo Integrity Suite...\n');

function freshDoc() {
  return {
    pages: [
      { id: 'pageA', nodes: {}, rootIds: [] },
      { id: 'pageB', nodes: {}, rootIds: [] }
    ]
  };
}

console.log('1. Testing addNode + updateNode undo/redo survive a page switch...');
{
  const doc = freshDoc();
  const engine = new CommandEngine(doc, 'pageA');

  engine.addNode({ id: 'n1', type: 'rectangle', name: 'Rect', transform: { x: 0, y: 0, width: 10, height: 10 } });
  assert.ok(doc.pages[0].nodes.n1, 'node added to page A');

  engine.updateNode('n1', { name: 'Renamed' }, 'Rename');
  assert.strictEqual(doc.pages[0].nodes.n1.name, 'Renamed');

  // Navigate away before undoing — this is what used to corrupt the wrong page.
  engine.setActivePage('pageB');
  assert.strictEqual(engine.getActivePage().id, 'pageB');

  engine.undo(); // undo rename
  assert.strictEqual(doc.pages[0].nodes.n1.name, 'Rect', 'rename undone on page A, not the active page');
  assert.strictEqual(Object.keys(doc.pages[1].nodes).length, 0, 'page B must not have been corrupted');

  engine.undo(); // undo add
  assert.strictEqual(doc.pages[0].nodes.n1, undefined, 'node removed from page A on undo');
  assert.strictEqual(Object.keys(doc.pages[1].nodes).length, 0, 'page B still untouched');

  engine.redo();
  engine.redo();
  assert.strictEqual(doc.pages[0].nodes.n1.name, 'Renamed', 'redo reapplies both commands on page A');
  assert.strictEqual(Object.keys(doc.pages[1].nodes).length, 0, 'page B untouched after redo');
}
console.log('   ✓ addNode/updateNode undo & redo stay bound to their origin page.\n');

console.log('2. Testing moveNodes and deleteNodes undo survive a page switch...');
{
  const doc = freshDoc();
  const engine = new CommandEngine(doc, 'pageA');

  engine.addNode({ id: 'n1', type: 'rectangle', name: 'Rect', transform: { x: 0, y: 0, width: 10, height: 10 } });
  engine.moveNodes(['n1'], 50, 25, 'Move');
  assert.strictEqual(doc.pages[0].nodes.n1.transform.x, 50);

  engine.setActivePage('pageB');
  engine.undo(); // undo move
  assert.strictEqual(doc.pages[0].nodes.n1.transform.x, 0, 'move undone on page A');
  assert.strictEqual(Object.keys(doc.pages[1].nodes).length, 0, 'page B untouched by move undo');

  engine.setActivePage('pageA');
  engine.deleteNodes(['n1'], 'Delete');
  assert.strictEqual(doc.pages[0].nodes.n1, undefined, 'node deleted');

  engine.setActivePage('pageB');
  engine.undo(); // undo delete
  assert.ok(doc.pages[0].nodes.n1, 'delete undone and node restored to page A');
  assert.strictEqual(Object.keys(doc.pages[1].nodes).length, 0, 'page B untouched by delete undo');
}
console.log('   ✓ moveNodes/deleteNodes undo stay bound to their origin page.\n');

console.log('🎉 ALL CROSS-PAGE UNDO/REDO INTEGRITY CHECKS PASSED!');
