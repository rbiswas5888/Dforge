/**
 * Undo with a collaborator: undoing your own step must not reverse what the
 * other person changed since, even on the same layer.
 */
import assert from 'node:assert';
import { createDesignFileDocument, createNode } from '../src/engine/document.js';
import { CommandEngine } from '../src/engine/commands.js';
import { snapshotDocument, diffDocument, applyDocPatch } from '../src/collab/client/doc_sync.js';
import { describeDocPatch } from '../src/engine/remote_edits.js';

const clone = v => JSON.parse(JSON.stringify(v));

function session() {
  const alice = createDesignFileDocument('Shared');
  const bob = clone(alice);
  const a = new CommandEngine(alice);
  const b = new CommandEngine(bob);
  const page = alice.pages.find(p => p.name === 'Desktop');
  a.setActivePage(page.id); b.setActivePage(page.id);
  const frameId = page.rootIds[0];
  const rect = createNode('rectangle', { name: 'R', transform: { x: 40, y: 40, width: 100, height: 50 }, style: { fills: [{ type: 'solid', color: '#2563eb', opacity: 1 }] } });
  a.addNode(rect, frameId, 'add');
  const snaps = { a: snapshotDocument(alice), b: null };
  applyDocPatch(bob, clone(diffDocument(snapshotDocument(bob), alice).patch));
  snaps.b = snapshotDocument(bob);
  a.undoStack = []; a.redoStack = [];
  // Sends one side's changes to the other, as collab_client does.
  const send = (from, to) => {
    const fromDoc = from === 'a' ? alice : bob;
    const toEngine = to === 'a' ? a : b;
    const { patch, snapshot } = diffDocument(snaps[from], fromDoc);
    snaps[from] = snapshot;
    if (!patch) return;
    toEngine.recordRemoteEdits(describeDocPatch(toEngine.doc, clone(patch)));
    applyDocPatch(toEngine.doc, clone(patch));
    snaps[to] = snapshotDocument(toEngine.doc);
  };
  return { alice, bob, a, b, pageId: page.id, frameId, rectId: rect.id, send };
}
const node = (engine, id) => engine.getActivePage().nodes[id];

// 1. Same layer, different properties: Alice moves R, Bob recolours it, Alice undoes.
{
  const s = session();
  s.a.updateNode(s.rectId, { transform: { x: 200 } }, 'move');
  s.send('a', 'b');
  s.b.updateNode(s.rectId, { style: { fills: [{ type: 'solid', color: '#ff0000', opacity: 1 }] } }, 'colour');
  s.send('b', 'a');
  s.a.undo();
  assert.strictEqual(node(s.a, s.rectId).transform.x, 40, 'Alice\'s move is undone');
  assert.strictEqual(node(s.a, s.rectId).style.fills[0].color, '#ff0000', 'Bob\'s colour stays');
  s.send('a', 'b');
  assert.strictEqual(node(s.b, s.rectId).transform.x, 40);
  assert.strictEqual(node(s.b, s.rectId).style.fills[0].color, '#ff0000', 'Bob keeps his colour too');
  s.a.redo();
  assert.strictEqual(node(s.a, s.rectId).transform.x, 200, 'redo moves it again');
  assert.strictEqual(node(s.a, s.rectId).style.fills[0].color, '#ff0000', 'and still keeps Bob\'s colour');
}

// 2. Same property: Bob's later value wins over Alice's undo.
{
  const s = session();
  s.a.updateNode(s.rectId, { transform: { x: 200 } }, 'move');
  s.send('a', 'b');
  s.b.updateNode(s.rectId, { transform: { x: 300 } }, 'move');
  s.send('b', 'a');
  s.a.undo();
  assert.strictEqual(node(s.a, s.rectId).transform.x, 300, 'undo does not take back Bob\'s later move');
}

// 3. Undoing a whole-document step (transact) keeps the layer Bob added meanwhile.
{
  const s = session();
  const mine = createNode('ellipse', { name: 'Mine', transform: { x: 0, y: 0, width: 10, height: 10 } });
  s.a.transact('import', () => s.a.addNode(mine, s.frameId, 'add'));
  s.send('a', 'b');
  const theirs = createNode('rectangle', { name: 'Theirs', transform: { x: 0, y: 0, width: 10, height: 10 } });
  s.b.addNode(theirs, s.frameId, 'add');
  s.send('b', 'a');
  while (s.a.canUndo()) s.a.undo();
  const page = s.a.getActivePage();
  assert.ok(!page.nodes[mine.id], 'Alice\'s layer is undone');
  assert.ok(page.nodes[theirs.id], 'Bob\'s layer stays');
  assert.deepStrictEqual(page.nodes[s.frameId].childIds, [s.rectId, theirs.id], 'frame lists Bob\'s layer, not Alice\'s');
}

// 4. Bob deletes a layer Alice had changed: her undo does not bring it back.
{
  const s = session();
  s.a.updateNode(s.rectId, { name: 'Renamed' }, 'rename');
  s.send('a', 'b');
  s.b.deleteNodes ? s.b.deleteNodes([s.rectId]) : s.b.deleteNode(s.rectId);
  s.send('b', 'a');
  s.a.undo();
  const page = s.a.getActivePage();
  assert.ok(!page.nodes[s.rectId], 'deleted by Bob stays deleted');
  assert.ok(!page.nodes[s.frameId].childIds.includes(s.rectId), 'no dangling child id');
}

// 5. Without collaborators nothing changes and old edits are dropped from memory.
{
  const s = session();
  s.a.updateNode(s.rectId, { transform: { x: 200 } }, 'move');
  s.a.undo();
  assert.strictEqual(node(s.a, s.rectId).transform.x, 40);
  s.a.undoStack = []; s.a.redoStack = [];
  s.a.recordRemoteEdits([{ kind: 'node-removed', pageId: s.pageId, nodeId: 'x' }]);
  assert.strictEqual(s.a.remoteEdits.length, 0, 'nothing kept when there is no history to undo');
}

console.log('Collaboration undo tests passed');
