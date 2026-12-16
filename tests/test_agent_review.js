/**
 * Phase 3: execution modes, proposals, human review, and the owner-only
 * review API.
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createDesignFileDocument } from '../src/engine/document.js';
import { CollabHub } from '../src/collab/server/collab_hub.js';
import { createAgentPlatform } from '../src/mcp/agent/platform.js';
import { createReviewApi } from '../src/mcp/agent/review_api.js';
import { SCOPES } from '../src/engine/patch/patch_service.js';

let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-review-'));
const server = http.createServer(async (req, res) => { if (!(await reviewApi(req, res))) res.writeHead(404).end(); });
const hub = new CollabHub(server, { dataDir });
const platform = createAgentPlatform({ hub });
const reviewApi = createReviewApi(platform);
const { proposals, service, store } = platform;
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://localhost:${server.address().port}`;

const doc = createDesignFileDocument('Review');
doc.id = 'proj_rev';
hub.seedDocument('proj_rev', doc);
const { issuedKey: ownerKey } = hub.claimOwner('proj_rev', null);
const pageId = doc.pages[0].id;
const frameId = doc.pages[0].rootIds[0];
const events = [];
hub.getOrCreateRoom('proj_rev').clients.set('b', { ws: { readyState: 1, send: m => events.push(JSON.parse(m)) }, role: 'owner', user: { name: 'Designer' } });

const agent = { kind: 'agent', id: 'agent_x', name: 'Agent X', scopes: [SCOPES.READ, SCOPES.WRITE], projects: ['proj_rev'] };
const other = { ...agent, id: 'agent_y', name: 'Agent Y' };
let n = 0;
const patch = (operations, extra = {}) => ({ patchId: `rev_${++n}_patch`, projectId: 'proj_rev', baseVersion: store.get('proj_rev').version, operations, ...extra });
const node = id => store.get('proj_rev').doc.pages[0].nodes[id];

console.log('Agent proposals and review');

await check('Assisted (default): safe changes apply and wait for review; keep and revert', async () => {
  assert.strictEqual(proposals.mode('proj_rev'), 'assisted');
  const a = proposals.submit(patch([{ type: 'rename_node', nodeId: frameId, name: 'Hero' }]), { actor: agent });
  assert.strictEqual(a.status, 'applied');
  assert.strictEqual(a.review, 'pending');
  assert.strictEqual(node(frameId).name, 'Hero');
  assert.ok(events.some(e => e.type === 'agent_activity' && e.kind === 'patch_applied'), 'open editors are told');
  const b = proposals.submit(patch([{ type: 'create_node', nodeType: 'rectangle', pageId, name: 'Agent box' }]), { actor: agent });
  let state = proposals.reviewState('proj_rev');
  assert.deepStrictEqual(state.pendingReviews.map(r => r.patchId), [b.patchId, a.patchId]);
  assert.strictEqual(proposals.keep('proj_rev', a.patchId, { by: 'Dana' }).status, 'accepted');
  const boxId = b.affectedNodeIds[0];
  assert.strictEqual(proposals.revert('proj_rev', b.patchId, { by: 'Dana' }).status, 'rolled_back');
  assert.ok(!node(boxId), 'reverted');
  state = proposals.reviewState('proj_rev');
  assert.strictEqual(state.pendingReviews.length, 0);
  assert.strictEqual(state.activity.find(e => e.patchId === a.patchId).reviewedBy, 'Dana');
});

await check('destructive changes become proposals even for agents without the scope; approval applies them', async () => {
  const before = JSON.stringify(store.get('proj_rev').doc);
  const p = proposals.submit(patch([{ type: 'delete_node', nodeId: frameId }], { description: 'Remove hero' }), { actor: agent });
  assert.strictEqual(p.status, 'proposed');
  assert.match(p.reasons[0], /Deletes 1 layer/);
  assert.strictEqual(JSON.stringify(store.get('proj_rev').doc), before, 'nothing changed yet');
  const ok = proposals.approve('proj_rev', p.proposalId, { by: 'Dana' });
  assert.strictEqual(ok.status, 'approved');
  assert.ok(!node(frameId), 'deleted after approval');
  const entry = store.history('proj_rev').at(-1);
  assert.strictEqual(entry.approvedBy, 'Dana');
  assert.strictEqual(entry.actor.id, 'agent_x', 'credited to the agent');
  assert.strictEqual(proposals.approve('proj_rev', p.proposalId, { by: 'Dana' }).code, 'ALREADY_DECIDED');
});

await check('Suggest: every change waits; a rejection reason reaches the agent; a revision supersedes', async () => {
  proposals.setMode('proj_rev', 'suggest', { by: 'Dana' });
  const v = store.get('proj_rev').version;
  const p1 = proposals.submit(patch([{ type: 'create_node', nodeType: 'text', pageId, name: 'Headline', props: { text: { content: 'Hi' } } }]), { actor: agent });
  assert.strictEqual(p1.status, 'proposed');
  assert.strictEqual(store.get('proj_rev').version, v, 'not applied');
  proposals.reject('proj_rev', p1.proposalId, { by: 'Dana', reason: 'Use the Display token size' });
  const seen = proposals.agentView('proj_rev', agent);
  assert.strictEqual(seen.proposals[0].decision.status, 'rejected');
  assert.strictEqual(seen.proposals[0].decision.reason, 'Use the Display token size');
  const p2 = proposals.submit(patch([{ type: 'create_node', nodeType: 'text', pageId, name: 'Headline v2' }]), { actor: agent });
  const p3 = proposals.submit(patch([{ type: 'create_node', nodeType: 'text', pageId, name: 'Headline v3' }]), { actor: agent, supersedes: p2.proposalId });
  const mine = proposals.agentView('proj_rev', agent).proposals;
  assert.strictEqual(mine.find(x => x.proposalId === p2.proposalId).status, 'superseded');
  assert.strictEqual(mine.find(x => x.proposalId === p3.proposalId).status, 'proposed');
  assert.strictEqual(proposals.agentView('proj_rev', other).proposals.length, 0, 'agents only see their own proposals');
});

await check('approval rebases onto later work; a proposal that no longer fits fails with a reason', async () => {
  const pending = proposals.agentView('proj_rev', agent, { status: 'pending' }).proposals[0];
  // The designer keeps working before approving.
  proposals.setMode('proj_rev', 'autonomous', { by: 'Dana' });
  const human = { kind: 'user', id: 'dana', name: 'Dana', scopes: [SCOPES.READ, SCOPES.WRITE, SCOPES.DESTRUCTIVE], projects: ['proj_rev'] };
  const made = service.apply(patch([{ type: 'create_node', ref: '$t', nodeType: 'frame', pageId, name: 'Target', props: { transform: { x: 9000, y: 0, width: 100, height: 100 } } }]), { actor: human });
  const ok = proposals.approve('proj_rev', pending.proposalId, { by: 'Dana' });
  assert.strictEqual(ok.status, 'approved');
  assert.strictEqual(proposals.agentView('proj_rev', agent).proposals.find(p => p.proposalId === pending.proposalId).decision.rebased, true);
  // A proposal about a layer that the designer then deletes cannot apply.
  proposals.setMode('proj_rev', 'suggest', { by: 'Dana' });
  const p = proposals.submit(patch([{ type: 'rename_node', nodeId: made.created.$t, name: 'Renamed' }]), { actor: agent });
  service.apply(patch([{ type: 'delete_node', nodeId: made.created.$t }]), { actor: human, approved: true });
  const failed = proposals.approve('proj_rev', p.proposalId, { by: 'Dana' });
  assert.strictEqual(failed.status, 'failed');
  assert.match(proposals.agentView('proj_rev', agent).proposals.find(x => x.proposalId === p.proposalId).decision.reason, /does not exist/);
});

await check('Autonomous: safe changes apply without review; retries never double-propose', async () => {
  proposals.setMode('proj_rev', 'autonomous', { by: 'Dana' });
  const r = proposals.submit(patch([{ type: 'create_node', nodeType: 'ellipse', pageId }]), { actor: agent });
  assert.strictEqual(r.status, 'applied');
  assert.strictEqual(store.history('proj_rev').at(-1).review, 'auto');
  const del = patch([{ type: 'delete_node', nodeId: r.affectedNodeIds[0] }]);
  const p1 = proposals.submit(del, { actor: agent });
  const p2 = proposals.submit(del, { actor: agent });
  assert.strictEqual(p1.status, 'proposed', 'sensitive changes still wait');
  assert.strictEqual(p2.replayed, true);
  assert.strictEqual(p2.proposalId, p1.proposalId);
  assert.strictEqual(proposals.setMode('proj_rev', 'yolo', { by: 'x' }).code, 'INVALID');
});

await check('the review API needs the owner key and the app\'s own origin', async () => {
  const get = (headers) => fetch(`${BASE}/api/agents/proj_rev/review`, { headers });
  assert.strictEqual((await get({})).status, 403, 'no key');
  assert.strictEqual((await get({ 'x-collab-owner-key': 'wrong' })).status, 403);
  assert.strictEqual((await get({ 'x-collab-owner-key': ownerKey, origin: 'https://evil.example' })).status, 403);
  const ok = await get({ 'x-collab-owner-key': ownerKey });
  assert.strictEqual(ok.status, 200);
  const state = await ok.json();
  assert.strictEqual(state.mode, 'autonomous');
  const pending = state.proposals.find(p => p.status === 'pending');
  assert.ok(pending && !('patch' in pending), 'raw patches are not sent');
  const post = (p, body) => fetch(`${BASE}/api/agents/proj_rev/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-collab-owner-key': ownerKey }, body: JSON.stringify(body) });
  const decided = await post(`proposals/${pending.id}/approve`, { by: 'Dana' });
  assert.strictEqual((await decided.json()).status, 'approved');
  assert.strictEqual((await post('mode', { mode: 'assisted' })).status, 200);
  assert.strictEqual(proposals.mode('proj_rev'), 'assisted');
  assert.strictEqual((await post(`proposals/${pending.id}/approve`, {})).status, 409, 'already decided');
});

await check('mode, proposals and decisions are saved with the project', async () => {
  hub.flushAll();
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'proj_rev.json'), 'utf8'));
  assert.strictEqual(saved.agentState.mode, 'assisted');
  assert.ok(saved.agentState.proposals.length >= 5);
  const audit = fs.readdirSync(path.join(dataDir, 'audit')).flatMap(f => fs.readFileSync(path.join(dataDir, 'audit', f), 'utf8').trim().split('\n').map(l => JSON.parse(l)));
  assert.ok(audit.some(e => e.action === 'proposal_decided' && e.by === 'Dana'));
  assert.ok(audit.some(e => e.action === 'mode_changed'));
});

clearInterval(hub.pingInterval);
hub.flushAll();
hub.wss.close();
server.close();
console.log(`\n${passed} review checks passed`);
process.exit(0);
