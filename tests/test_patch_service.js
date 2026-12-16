/**
 * The shared patch service: validation, permissions, versions, idempotency,
 * all-or-nothing apply, approval for destructive changes, rollback, audit,
 * and delivery to open editors through the collaboration hub.
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createDesignFileDocument } from '../src/engine/document.js';
import { PatchService, SCOPES } from '../src/engine/patch/patch_service.js';
import { MemoryDocumentStore, HubDocumentStore } from '../src/engine/patch/stores.js';
import { AuditLog, redact } from '../src/engine/patch/audit_log.js';
import { applyDocPatch } from '../src/collab/client/doc_sync.js';
import { CollabHub } from '../src/collab/server/collab_hub.js';

const clone = v => JSON.parse(JSON.stringify(v));
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`); };

const PROJECT = 'proj_test';
const writer = { kind: 'agent', id: 'agent_a', name: 'Agent A', scopes: [SCOPES.READ, SCOPES.WRITE], projects: [PROJECT] };
const admin = { ...writer, id: 'agent_admin', scopes: [SCOPES.READ, SCOPES.WRITE, SCOPES.DESTRUCTIVE] };
const reader = { ...writer, id: 'agent_r', scopes: [SCOPES.READ] };

function setup() {
  const doc = createDesignFileDocument('Test');
  doc.id = PROJECT;
  const store = new MemoryDocumentStore();
  store.put(PROJECT, doc, 1);
  const auditDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-audit-'));
  const audit = new AuditLog({ dir: auditDir });
  const service = new PatchService({ store, audit });
  const page = doc.pages[0];
  return { store, service, audit, auditDir, pageId: page.id, frameId: page.rootIds[0] };
}
const patch = (over) => ({ patchId: `p_${Math.random().toString(36).slice(2, 10)}`, projectId: PROJECT, baseVersion: 1, operations: [], ...over });

console.log('Patch service');

check('a malformed patch is refused with readable errors', () => {
  const { service } = setup();
  const r = service.apply({ projectId: PROJECT, operations: [{ type: 'create_node', nodeType: 'spaceship' }] }, { actor: writer });
  assert.strictEqual(r.status, 'rejected');
  assert.strictEqual(r.code, 'INVALID_PATCH');
  assert.ok(r.errors.some(e => e.startsWith('patchId')), r.errors.join('\n'));
  assert.ok(r.errors.some(e => /operations\.0/.test(e)), r.errors.join('\n'));
});

check('structure keys cannot be smuggled through update_node', () => {
  const { service, frameId } = setup();
  const r = service.apply(patch({ operations: [{ type: 'update_node', nodeId: frameId, changes: { parentId: 'x' } }] }), { actor: writer });
  assert.strictEqual(r.code, 'INVALID_PATCH');
});

check('read-only and other-project connections cannot write', () => {
  const { service, pageId } = setup();
  const ops = [{ type: 'create_node', nodeType: 'rectangle', pageId }];
  assert.strictEqual(service.apply(patch({ operations: ops }), { actor: reader }).code, 'FORBIDDEN');
  assert.strictEqual(service.apply(patch({ operations: ops }), { actor: { ...writer, projects: ['other'] } }).code, 'FORBIDDEN');
});

check('a multi-operation patch applies in one version; refs link new layers', () => {
  const { service, store, pageId } = setup();
  const r = service.apply(patch({
    description: 'Header',
    operations: [
      { type: 'create_node', ref: '$header', nodeType: 'frame', pageId, name: 'Header', props: { transform: { x: 2000, y: 0, width: 1440, height: 72 } } },
      { type: 'create_node', ref: '$title', nodeType: 'text', parentId: '$header', name: 'Title', props: { text: { content: 'Dashboard', fontSize: 20 } } },
      { type: 'update_layout', nodeId: '$header', layout: { mode: 'stack-horizontal', gap: 16, paddingLeft: 24 } },
      { type: 'rename_node', nodeId: '$title', name: 'Page title' }
    ]
  }), { actor: writer });
  assert.strictEqual(r.status, 'applied', JSON.stringify(r));
  assert.strictEqual(r.version, 2);
  const doc = store.get(PROJECT).doc;
  const page = doc.pages.find(p => p.id === pageId);
  const header = page.nodes[r.created.$header];
  const title = page.nodes[r.created.$title];
  assert.ok(header && title, 'both layers exist');
  assert.strictEqual(title.parentId, header.id);
  assert.deepStrictEqual(header.childIds, [title.id]);
  assert.strictEqual(header.layout.mode, 'stack-horizontal');
  assert.strictEqual(header.layout.gap, 16);
  assert.strictEqual(title.name, 'Page title');
  assert.strictEqual(title.text.content, 'Dashboard');
  assert.strictEqual(r.summary.length, 4);
});

check('a stale base version is refused and nothing changes', () => {
  const { service, store, pageId } = setup();
  service.apply(patch({ operations: [{ type: 'create_node', nodeType: 'rectangle', pageId }] }), { actor: writer });
  const before = JSON.stringify(store.get(PROJECT).doc);
  const r = service.apply(patch({ baseVersion: 1, operations: [{ type: 'create_node', nodeType: 'ellipse', pageId }] }), { actor: writer });
  assert.strictEqual(r.code, 'STALE_VERSION');
  assert.strictEqual(r.currentVersion, 2);
  assert.strictEqual(JSON.stringify(store.get(PROJECT).doc), before);
});

check('retrying the same patchId replays the result without applying twice', () => {
  const { service, store, pageId } = setup();
  const p = patch({ patchId: 'retry_me_1', operations: [{ type: 'create_node', nodeType: 'rectangle', pageId, name: 'Once' }] });
  const first = service.apply(p, { actor: writer });
  const second = service.apply(p, { actor: writer });
  assert.strictEqual(first.status, 'applied');
  assert.strictEqual(second.replayed, true);
  assert.strictEqual(second.version, first.version);
  const once = Object.values(store.get(PROJECT).doc.pages.find(x => x.id === pageId).nodes).filter(n => n.name === 'Once');
  assert.strictEqual(once.length, 1);
  const clash = service.apply({ ...p, operations: [{ type: 'create_node', nodeType: 'ellipse', pageId }] }, { actor: writer });
  assert.strictEqual(clash.code, 'IDEMPOTENCY_CONFLICT');
});

check('if any operation fails, the document is untouched (all or nothing)', () => {
  const { service, store, pageId, frameId } = setup();
  const before = JSON.stringify(store.get(PROJECT).doc);
  const r = service.apply(patch({
    operations: [
      { type: 'rename_node', nodeId: frameId, name: 'Renamed' },
      { type: 'create_node', nodeType: 'rectangle', pageId },
      { type: 'move_node', nodeId: 'does_not_exist', x: 1, y: 1 }
    ]
  }), { actor: writer });
  assert.strictEqual(r.code, 'INVALID_OPERATION');
  assert.strictEqual(r.operationIndex, 2);
  assert.match(r.message, /Operation 3: layer "does_not_exist" does not exist/);
  assert.strictEqual(JSON.stringify(store.get(PROJECT).doc), before);
  assert.strictEqual(store.get(PROJECT).version, 1);
});

check('a layer cannot be moved inside itself; an unknown ref is refused', () => {
  const { service, store, frameId } = setup();
  const page = store.get(PROJECT).doc.pages[0];
  const child = page.nodes[frameId].childIds[0];
  if (child) {
    const r = service.apply(patch({ operations: [{ type: 'reparent_node', nodeId: frameId, parentId: child }] }), { actor: writer });
    assert.strictEqual(r.code, 'INVALID_OPERATION');
  }
  const r2 = service.apply(patch({ operations: [{ type: 'rename_node', nodeId: '$nope', name: 'x' }] }), { actor: writer });
  assert.match(r2.message, /"\$nope" is not defined/);
});

check('reparenting keeps a layer where it is on the canvas (or takes an explicit position)', () => {
  const { service, store, pageId } = setup();
  const r = service.apply(patch({ operations: [
    { type: 'create_node', ref: '$box', nodeType: 'frame', pageId, name: 'Box', props: { transform: { x: 5000, y: 100, width: 400, height: 400 } } },
    { type: 'create_node', ref: '$dot', nodeType: 'ellipse', pageId, name: 'Dot', props: { transform: { x: 5100, y: 250, width: 20, height: 20 } } },
    { type: 'reparent_node', nodeId: '$dot', parentId: '$box' }
  ] }), { actor: writer });
  assert.strictEqual(r.status, 'applied', JSON.stringify(r));
  const page = store.get(PROJECT).doc.pages.find(p => p.id === pageId);
  const dot = page.nodes[r.created.$dot];
  assert.strictEqual(dot.parentId, r.created.$box);
  assert.deepStrictEqual([dot.transform.x, dot.transform.y], [100, 150], 'same place on the canvas, now relative to Box');
  assert.ok(!page.rootIds.includes(dot.id), 'no longer top-level');
  const r2 = service.apply(patch({ baseVersion: r.version, operations: [{ type: 'reparent_node', nodeId: dot.id, parentId: null, x: 7, y: 8 }] }), { actor: writer });
  assert.strictEqual(r2.status, 'applied', JSON.stringify(r2));
  const moved = store.get(PROJECT).doc.pages.find(p => p.id === pageId).nodes[dot.id];
  assert.deepStrictEqual([moved.parentId, moved.transform.x, moved.transform.y], [null, 7, 8]);
});

check('a patch that would break a layer position is refused', () => {
  const { service, store, frameId } = setup();
  const before = JSON.stringify(store.get(PROJECT).doc);
  const r = service.apply(patch({ operations: [{ type: 'update_node', nodeId: frameId, changes: { transform: { x: 'left' } } }] }), { actor: writer });
  assert.strictEqual(r.code, 'VALIDATION_FAILED');
  assert.match(r.problems[0], /position or size that is not a number/);
  assert.strictEqual(JSON.stringify(store.get(PROJECT).doc), before);
});

check('destructive changes stop for approval, need the scope, and apply once approved', () => {
  const { service, store, frameId } = setup();
  const del = patch({ operations: [{ type: 'delete_node', nodeId: frameId }] });
  assert.strictEqual(service.apply(del, { actor: writer }).code, 'FORBIDDEN', 'no destructive scope');
  const preview = service.apply(del, { actor: writer, dryRun: true });
  assert.strictEqual(preview.status, 'preview', 'a preview is allowed without the scope');
  assert.ok(preview.deletedNodeIds.includes(frameId));
  const waiting = service.apply(del, { actor: admin });
  assert.strictEqual(waiting.status, 'approval_required');
  assert.match(waiting.reasons[0], /Deletes 1 layer/);
  assert.ok(store.get(PROJECT).doc.pages[0].nodes[frameId], 'not deleted yet');
  const done = service.apply(del, { actor: admin, approved: true });
  assert.strictEqual(done.status, 'applied');
  assert.ok(!store.get(PROJECT).doc.pages[0].nodes[frameId], 'deleted');
});

check('deleting a token that layers use is refused as damage', () => {
  const { service, store, frameId } = setup();
  const tokenId = store.get(PROJECT).doc.tokens[0].tokens[0].id;
  const bound = service.apply(patch({ operations: [{ type: 'apply_token_to_node', nodeId: frameId, tokenId, property: 'fill' }] }), { actor: admin });
  assert.strictEqual(bound.status, 'applied', JSON.stringify(bound));
  assert.strictEqual(store.get(PROJECT).doc.pages[0].nodes[frameId].style.fills[0].tokenId, tokenId);
  const r = service.apply(patch({ baseVersion: 2, operations: [{ type: 'delete_token', tokenId }] }), { actor: admin, approved: true });
  assert.strictEqual(r.code, 'VALIDATION_FAILED');
  assert.match(r.problems[0], /design token that does not exist/);
});

check('new tokens must not duplicate an existing name', () => {
  const { service, store } = setup();
  const group = store.get(PROJECT).doc.tokens[0];
  const r = service.apply(patch({ operations: [{ type: 'create_token', groupId: group.id, name: group.tokens[0].name.toUpperCase(), tokenType: 'color', value: '#000000' }] }), { actor: writer });
  assert.match(r.message, /already exists/);
});

check('prototype links must point at real layers', () => {
  const { service, store, frameId, pageId } = setup();
  const bad = service.apply(patch({ operations: [{ type: 'create_interaction', nodeId: frameId, targetId: 'ghost', action: 'navigate' }] }), { actor: writer });
  assert.match(bad.message, /target "ghost" does not exist/);
  const ok = service.apply(patch({ operations: [
    { type: 'create_node', ref: '$next', nodeType: 'frame', pageId, name: 'Next', props: { transform: { x: 3000, y: 0, width: 400, height: 300 } } },
    { type: 'create_interaction', nodeId: frameId, targetId: '$next', trigger: 'click', action: 'navigate', animation: 'slide' }
  ] }), { actor: writer });
  assert.strictEqual(ok.status, 'applied', JSON.stringify(ok));
  const ia = store.get(PROJECT).doc.pages[0].nodes[frameId].interactions.at(-1);
  assert.strictEqual(ia.targetId, ok.created.$next);
  assert.strictEqual(ia.animation, 'slide');
});

check('rollback restores the earlier state; it refuses when layers changed since', () => {
  const { service, store, frameId } = setup();
  const original = store.get(PROJECT).doc.pages[0].nodes[frameId].name;
  const a = service.apply(patch({ patchId: 'rename_a', operations: [{ type: 'rename_node', nodeId: frameId, name: 'Agent name' }] }), { actor: writer });
  assert.strictEqual(a.status, 'applied');
  const back = service.rollback(PROJECT, 'rename_a', { actor: writer });
  assert.strictEqual(back.status, 'rolled_back');
  assert.strictEqual(store.get(PROJECT).doc.pages[0].nodes[frameId].name, original);
  assert.strictEqual(service.rollback(PROJECT, 'rename_a', { actor: writer }).code, 'ALREADY_ROLLED_BACK');

  // A designer changes the same layer after the agent: rollback must not erase it.
  const b = service.apply(patch({ patchId: 'rename_b', baseVersion: back.version, operations: [{ type: 'rename_node', nodeId: frameId, name: 'Agent again' }] }), { actor: writer });
  service.apply(patch({ patchId: 'designer_1', baseVersion: b.version, operations: [{ type: 'resize_node', nodeId: frameId, width: 999, height: 500 }] }), { actor: { ...writer, kind: 'user', id: 'designer' } });
  const refused = service.rollback(PROJECT, 'rename_b', { actor: writer });
  assert.strictEqual(refused.code, 'CONFLICT');
  assert.strictEqual(store.get(PROJECT).doc.pages[0].nodes[frameId].transform.width, 999, 'designer work kept');
});

check('history lists who changed what, newest first', () => {
  const { service, pageId } = setup();
  service.apply(patch({ patchId: 'hist_1', description: 'Add card', operations: [{ type: 'create_node', nodeType: 'rectangle', pageId }] }), { actor: writer });
  const h = service.history(PROJECT, { actor: reader });
  assert.strictEqual(h.entries[0].patchId, 'hist_1');
  assert.strictEqual(h.entries[0].actor.name, 'Agent A');
  assert.ok(!('inversePatch' in h.entries[0]), 'stored patches stay internal');
  assert.strictEqual(service.history(PROJECT, { actor: { ...reader, projects: [] } }).code, 'FORBIDDEN');
});

check('the audit log is written to disk with secrets redacted', () => {
  const { service, auditDir, pageId } = setup();
  service.apply(patch({ operations: [{ type: 'create_node', nodeType: 'rectangle', pageId }] }), { actor: { ...writer, name: 'Bearer abcdefghijklmnop' } });
  service.apply(patch({ operations: [{ type: 'create_node', nodeType: 'rectangle', pageId }] }), { actor: reader });
  const lines = fs.readdirSync(auditDir).flatMap(f => fs.readFileSync(path.join(auditDir, f), 'utf8').trim().split('\n')).map(l => JSON.parse(l));
  assert.deepStrictEqual(lines.map(l => l.outcome), ['applied', 'denied']);
  assert.ok(!JSON.stringify(lines).includes('abcdefghijklmnop'), 'bearer token redacted');
  assert.deepStrictEqual(redact({ apiKey: 'x', nested: { authorization: 'y', ok: 'sk-ant-abcdefghijklmnopqrst' } }), { apiKey: '[redacted]', nested: { authorization: '[redacted]', ok: '[redacted]' } });
});

check('through the collaboration hub: saved with the project and sent to open editors', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-hub-'));
  const server = http.createServer();
  const hub = new CollabHub(server, { dataDir });
  const doc = createDesignFileDocument('Hub');
  doc.id = 'proj_hub';
  assert.ok(hub.seedDocument('proj_hub', clone(doc)));
  const editorCopy = clone(doc); // a browser with the file open
  const received = [];
  hub.getOrCreateRoom('proj_hub').clients.set('c1', { ws: { readyState: 1, send: m => received.push(JSON.parse(m)) }, role: 'editor', user: {} });

  const service = new PatchService({ store: new HubDocumentStore(hub) });
  const actor = { ...writer, projects: ['proj_hub'] };
  const version = hub.getProject('proj_hub').docVersion;
  const r = service.apply({ patchId: 'hub_patch_1', projectId: 'proj_hub', baseVersion: version, operations: [{ type: 'create_node', nodeType: 'rectangle', pageId: doc.pages[0].id, name: 'From agent' }] }, { actor });
  assert.strictEqual(r.status, 'applied', JSON.stringify(r));
  assert.strictEqual(received.length, 1);
  assert.strictEqual(received[0].opType, 'doc_patch');
  assert.strictEqual(received[0].user.name, 'Agent A');
  applyDocPatch(editorCopy, received[0].payload);
  assert.ok(Object.values(editorCopy.pages[0].nodes).some(n => n.name === 'From agent'), 'the open editor shows the change');

  hub.flushAll();
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'proj_hub.json'), 'utf8'));
  assert.strictEqual(saved.docVersion, r.version);
  assert.ok(Object.values(saved.doc.pages[0].nodes).some(n => n.name === 'From agent'), 'saved to disk');
  assert.strictEqual(saved.patchHistory[0].patchId, 'hub_patch_1', 'history saved for idempotency and rollback');

  // After a restart the history still prevents a duplicate apply.
  const hub2 = new CollabHub(http.createServer(), { dataDir });
  const replay = new PatchService({ store: new HubDocumentStore(hub2) })
    .apply({ patchId: 'hub_patch_1', projectId: 'proj_hub', baseVersion: version, operations: [{ type: 'create_node', nodeType: 'rectangle', pageId: doc.pages[0].id, name: 'From agent' }] }, { actor });
  assert.strictEqual(replay.replayed, true);
  for (const h of [hub, hub2]) { clearInterval(h.pingInterval); h.flushAll(); h.wss.close(); }
});

console.log(`\n${passed} patch-service checks passed`);
