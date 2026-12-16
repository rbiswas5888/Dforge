import assert from 'node:assert';
import { createDesignFileDocument, createNode } from '../src/engine/document.js';
import { CommandEngine } from '../src/engine/commands.js';
import { snapshotDocument, diffDocument, applyDocPatch, canEdit } from '../src/collab/client/doc_sync.js';
import { sharedSessionFromHash } from '../src/collab/client/collab_client.js';

const clone = v => JSON.parse(JSON.stringify(v));

// Alice and Bob start from the same file.
const alice = createDesignFileDocument('Shared');
const bob = clone(alice);
const engine = new CommandEngine(alice);
let snap = snapshotDocument(alice);
assert.strictEqual(diffDocument(snap, alice).patch, null, 'no change, no patch');

// Alice adds a rectangle inside the Desktop frame and renames the frame.
const page = alice.pages.find(p => p.name === 'Desktop');
engine.setActivePage(page.id);
const frameId = page.rootIds[0];
const rect = createNode('rectangle', { name: 'Hero', transform: { x: 10, y: 10, width: 100, height: 50 } });
engine.addNode(rect, frameId, 'add');
engine.updateNode(frameId, { name: 'Landing' }, 'rename');

const { patch, snapshot } = diffDocument(snap, alice);
snap = snapshot;
assert.ok(patch.pages[page.id].upsert[rect.id], 'new layer sent');
assert.ok(patch.pages[page.id].upsert[frameId], 'changed layer sent');
assert.strictEqual(Object.keys(patch.pages[page.id].upsert).length, 2, 'only changed layers are sent');
assert.strictEqual(Object.keys(patch.pages).length, 1, 'other pages are left out');
assert.ok(!('activePageId' in patch.top), 'which page each person is on stays local');

applyDocPatch(bob, clone(patch));
const bobPage = bob.pages.find(p => p.id === page.id);
assert.strictEqual(bobPage.nodes[rect.id].name, 'Hero');
assert.strictEqual(bobPage.nodes[frameId].name, 'Landing');
assert.deepStrictEqual(bobPage.nodes[frameId].childIds, page.nodes[frameId].childIds);

// Deleting, adding a page, reordering pages and comments.
engine.deleteNodes ? engine.deleteNodes([rect.id]) : engine.deleteNode(rect.id);
alice.pages.push({ id: 'page_extra', name: 'Extra', route: '/extra', rootIds: [], nodes: {} });
alice.pages.reverse();
alice.comments = [{ id: 'c1', text: 'Looks good', messages: [] }];
const second = diffDocument(snap, alice);
applyDocPatch(bob, clone(second.patch));
assert.ok(!bob.pages.find(p => p.id === page.id).nodes[rect.id], 'deleted layer removed');
assert.deepStrictEqual(bob.pages.map(p => p.id), alice.pages.map(p => p.id), 'page order follows');
assert.strictEqual(bob.comments[0].text, 'Looks good');

// Removing a page.
snap = second.snapshot;
alice.pages = alice.pages.filter(p => p.id !== 'page_extra');
applyDocPatch(bob, clone(diffDocument(snap, alice).patch));
assert.ok(!bob.pages.some(p => p.id === 'page_extra'));

// After syncing, both documents hold the same content.
const strip = d => { const { activePageId, updatedAt, ...rest } = clone(d); return rest; };
assert.deepStrictEqual(strip(bob), strip(alice));

assert.ok(canEdit('editor') && canEdit('owner') && !canEdit('viewer') && !canEdit('reviewer'));
assert.deepStrictEqual(sharedSessionFromHash('#project=doc_1&role=viewer&token=sh_x'), { project: 'doc_1', role: 'viewer', token: 'sh_x' });
assert.strictEqual(sharedSessionFromHash('#foo=1'), null);

console.log('Collaboration document sync tests passed');
