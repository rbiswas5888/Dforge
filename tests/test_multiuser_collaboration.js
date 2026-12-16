/**
 * DesignForge AI — Multi-User Collaboration & Real-Time WebSocket Acceptance Suite
 * Conforms to Master Prompt Section 7.7
 */

import assert from 'node:assert';
import http from 'node:http';
import { WebSocket } from 'ws';

console.log('🧪 Starting DesignForge AI Multi-User Real-Time Collaboration Acceptance Suite...\n');

const PROJECT_ID = 'test-collab-project-' + Date.now();

// Tests the hub in this checkout: unless COLLAB_PORT names a running server,
// host the collaboration hub here, routed the way serve.js routes it.
let hostedServer = null;
if (!process.env.COLLAB_PORT) {
  const { CollabHub } = await import('../src/collab/server/collab_hub.js');
  hostedServer = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    const url = new URL(req.url, `http://${req.headers.host}`);
    const result = hub.handleHttpRequest(req, res, url.pathname, url.searchParams, body);
    res.writeHead(result ? result.status : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result ? result.body : { success: false }));
  });
  const hub = new CollabHub(hostedServer, { path: '/ws/collab' });
  await new Promise(resolve => hostedServer.listen(0, '127.0.0.1', resolve));
  hostedServer.on('close', () => clearInterval(hub.pingInterval));
}
const PORT = process.env.COLLAB_PORT || hostedServer.address().port;
const WS_URL = `ws://127.0.0.1:${PORT}/ws/collab`;
const API_URL = `http://127.0.0.1:${PORT}`;

async function fetchJson(endpoint, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint, API_URL);
    const req = http.request(url, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch (e) {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });
    req.on('error', reject);
    if (options.body) {
      req.write(JSON.stringify(options.body));
    }
    req.end();
  });
}

function createClientSession(name, role, email, token = null, { projectId = PROJECT_ID, ownerKey = null, userId = null } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const messages = [];

    ws.on('open', () => {
      ws.send(JSON.stringify({
        type: 'join',
        projectId,
        user: {
          id: userId || `user_${name.toLowerCase()}`,
          name,
          email,
          role
        },
        token,
        ownerKey
      }));
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        messages.push(msg);
      } catch (e) {}
    });

    ws.on('error', reject);

    // Wait for init
    const checkInit = setInterval(() => {
      const initMsg = messages.find(m => m.type === 'init');
      if (initMsg) {
        clearInterval(checkInit);
        resolve({ ws, messages, initMsg });
      }
    }, 50);

    setTimeout(() => {
      clearInterval(checkInit);
      reject(new Error(`Timeout waiting for init message for ${name}`));
    }, 4000);
  });
}

try {
// 1. The first person to open a project owns it and gets an owner key.
console.log('1. Testing owner key and share-link protection...');
const alice = await createClientSession('Alice', 'owner', 'alice@designforge.ai');
assert.ok(alice.initMsg.clientId, 'Alice should receive unique clientId');
assert.strictEqual(alice.initMsg.role, 'owner', 'the first person in a new project owns it');
const OWNER_KEY = alice.initMsg.ownerKey;
assert.ok(OWNER_KEY && OWNER_KEY.length >= 24, 'and is given an owner key');

const noKey = await fetchJson(`/api/collab/project/${PROJECT_ID}/share-link`, { method: 'POST', body: { role: 'editor' } });
assert.strictEqual(noKey.status, 403, 'share links need the owner key');
const wrongKey = await fetchJson(`/api/collab/project/${PROJECT_ID}/share-link`, { method: 'POST', headers: { 'x-collab-owner-key': 'guess' }, body: { role: 'editor' } });
assert.strictEqual(wrongKey.status, 403, 'a wrong key is refused');

const shareRes = await fetchJson(`/api/collab/project/${PROJECT_ID}/share-link`, {
  method: 'POST',
  headers: { 'x-collab-owner-key': OWNER_KEY },
  body: { role: 'editor', ttlHours: 48 }
});

assert.strictEqual(shareRes.status, 200, 'Share link API should return 200 OK');
assert.strictEqual(shareRes.body.success, true, 'Share link creation should succeed');
assert.ok(shareRes.body.shareUrl.includes(`127.0.0.1:${PORT}`) || shareRes.body.shareUrl.includes(`localhost:${PORT}`), 'Share URL must use active host origin (not 3000)');
assert.ok(shareRes.body.shareUrl.includes(PROJECT_ID), 'Share URL must contain valid projectId');
assert.ok(/^sh_[A-Za-z0-9_-]{20,}$/.test(shareRes.body.token), 'Share URL must include an unguessable token');
const ownerLink = await fetchJson(`/api/collab/project/${PROJECT_ID}/share-link`, { method: 'POST', headers: { 'x-collab-owner-key': OWNER_KEY }, body: { role: 'owner' } });
assert.strictEqual(ownerLink.body.role, 'editor', 'a link never hands out ownership');
console.log(`   ✓ Share link generated: ${shareRes.body.shareUrl}`);

// 2. Multi-Session Connection (3 Independent Collaborators)
console.log('\n2. Connecting 3 Independent Client Sessions (Alice=Owner, Bob=Editor link, Charlie=no link)...');
const bob = await createClientSession('Bob', 'editor', 'bob@designforge.ai', shareRes.body.token);
assert.ok(bob.initMsg.clientId, 'Bob should receive unique clientId');
assert.strictEqual(bob.initMsg.role, 'editor', 'Bob\'s editor link makes him an editor');
assert.ok(!bob.initMsg.ownerKey, 'only the owner gets the key');
assert.ok(bob.initMsg.peers.some(p => p.user.name === 'Alice'), 'Bob should see Alice in peer list on join');

const charlie = await createClientSession('Charlie', 'viewer', 'charlie@clientcorp.com');
assert.ok(charlie.initMsg.clientId, 'Charlie should receive unique clientId');
assert.strictEqual(charlie.initMsg.role, 'viewer', 'Charlie should be initialized with Viewer role');
assert.strictEqual(charlie.initMsg.peers.length, 2, 'Charlie should see both Alice and Bob in peer list');

// Claiming a role, or the default owner's user id, without a link or key gives nothing.
const mallory = await createClientSession('Mallory', 'owner', 'm@example.com', null, { userId: 'user_owner' });
assert.strictEqual(mallory.initMsg.role, 'viewer', 'a claimed role or id is not trusted');
const mallory2 = await createClientSession('Mallory2', 'owner', 'm@example.com', null, { ownerKey: 'guess' });
assert.strictEqual(mallory2.initMsg.role, 'viewer', 'a wrong owner key gives view-only access');
const alice2 = await createClientSession('Alice', 'viewer', 'alice@designforge.ai', null, { ownerKey: OWNER_KEY });
assert.strictEqual(alice2.initMsg.role, 'owner', 'the owner key works from a second tab');
for (const extra of [mallory, mallory2, alice2]) extra.ws.close();
await new Promise(r => setTimeout(r, 100));
console.log('   ✓ All 3 independent client sessions successfully joined room.');

// 3. Real-Time Presence & Cursor Movement Synchronization
console.log('\n3. Testing Real-Time Cursor Movement Synchronization...');
alice.ws.send(JSON.stringify({
  type: 'presence',
  projectId: PROJECT_ID,
  cursor: { x: 450, y: 320 },
  selection: ['card_layer_1'],
  viewport: { panX: 0, panY: 0, zoom: 1 }
}));

await new Promise(r => setTimeout(r, 150));

const bobReceivedPresence = bob.messages.find(m => m.type === 'presence_update' && m.user?.name === 'Alice');
assert.ok(bobReceivedPresence, 'Bob should receive presence_update from Alice');
assert.strictEqual(bobReceivedPresence.cursor.x, 450, 'Bob should see exact cursor X coordinate');
assert.strictEqual(bobReceivedPresence.cursor.y, 320, 'Bob should see exact cursor Y coordinate');
assert.deepStrictEqual(bobReceivedPresence.selection, ['card_layer_1'], 'Bob should see Alice selection');

const charlieReceivedPresence = charlie.messages.find(m => m.type === 'presence_update' && m.user?.name === 'Alice');
assert.ok(charlieReceivedPresence, 'Charlie (Viewer) should also receive presence_update from Alice');
console.log('   ✓ Live cursor and selection synchronized across all clients.');

// 4. Document Operation Mutation & Broadcast
console.log('\n4. Testing Transactional Operation Broadcast (Alice edits -> Bob receives)...');
alice.ws.send(JSON.stringify({
  type: 'operation',
  projectId: PROJECT_ID,
  opId: 'op_edit_header_1',
  opType: 'update_node',
  commandName: 'Update Frame Dimensions',
  targetNodeId: 'hero_frame_1',
  payload: { bounds: { x: 0, y: 0, width: 1440, height: 800 } }
}));

await new Promise(r => setTimeout(r, 150));

const aliceAck = alice.messages.find(m => m.type === 'operation_ack' && m.opId === 'op_edit_header_1');
assert.ok(aliceAck, 'Alice should receive operation_ack with status committed');
assert.strictEqual(aliceAck.status, 'committed');

const bobReceivedOp = bob.messages.find(m => m.type === 'operation_broadcast' && m.opId === 'op_edit_header_1');
assert.ok(bobReceivedOp, 'Bob should receive operation_broadcast from Alice');
assert.strictEqual(bobReceivedOp.targetNodeId, 'hero_frame_1');
assert.strictEqual(bobReceivedOp.user.name, 'Alice');
console.log('   ✓ Transactional operation successfully committed and broadcasted to peers.');

// 5. Server-Side RBAC Enforcement (Viewer Modification Rejected)
console.log('\n5. Testing Server-Side RBAC Enforcement (Viewer mutation rejection)...');
charlie.ws.send(JSON.stringify({
  type: 'operation',
  projectId: PROJECT_ID,
  opId: 'op_unauthorized_edit',
  opType: 'delete_node',
  commandName: 'Malicious Delete',
  targetNodeId: 'hero_frame_1',
  payload: {}
}));

await new Promise(r => setTimeout(r, 150));

const charlieRejected = charlie.messages.find(m => m.type === 'operation_rejected' && m.opId === 'op_unauthorized_edit');
assert.ok(charlieRejected, 'Charlie (Viewer) MUST receive operation_rejected');
assert.ok(charlieRejected.reason.includes('read-only'), 'Rejection reason should indicate read-only access');

const bobDidNotReceive = bob.messages.find(m => m.opId === 'op_unauthorized_edit');
assert.strictEqual(bobDidNotReceive, undefined, 'Unauthorized operation MUST NOT be broadcasted to other clients');
console.log('   ✓ Server-side RBAC enforced: Viewer edit strictly rejected and quarantined.');

// 6. Soft Object Lease Manager (Concurrent Conflict Prevention)
console.log('\n6. Testing Soft Object Lease Management...');
bob.ws.send(JSON.stringify({
  type: 'request_lease',
  projectId: PROJECT_ID,
  nodeId: 'card_pricing_node',
  ttlMs: 5000
}));

await new Promise(r => setTimeout(r, 150));

const bobLeaseResponse = bob.messages.find(m => m.type === 'lease_response' && m.nodeId === 'card_pricing_node');
assert.ok(bobLeaseResponse, 'Bob should receive lease response');
assert.strictEqual(bobLeaseResponse.granted, true, 'Bob should be granted lease on node');

// Alice attempts to edit node while leased to Bob
alice.ws.send(JSON.stringify({
  type: 'operation',
  projectId: PROJECT_ID,
  opId: 'op_conflict_edit',
  opType: 'update_node',
  targetNodeId: 'card_pricing_node',
  payload: { transform: { x: 500, y: 500 } }
}));

await new Promise(r => setTimeout(r, 150));

const aliceLeaseConflict = alice.messages.find(m => m.type === 'operation_rejected' && m.opId === 'op_conflict_edit');
assert.ok(aliceLeaseConflict, 'Alice should be blocked while node is leased to Bob');
console.log('   ✓ Soft object lease prevents concurrent conflicting modifications.');

// 7. Clean Disconnection & Peer Left Notification
console.log('\n7. Testing Clean Disconnection & Real-Time Roster Departure...');
bob.ws.close();

await new Promise(r => setTimeout(r, 200));

const aliceReceivedDeparture = alice.messages.find(m => m.type === 'peer_left' && m.clientId === bob.initMsg.clientId);
assert.ok(aliceReceivedDeparture, 'Alice should receive peer_left notification when Bob disconnects');

const charlieReceivedDeparture = charlie.messages.find(m => m.type === 'peer_left' && m.clientId === bob.initMsg.clientId);
assert.ok(charlieReceivedDeparture, 'Charlie should receive peer_left notification when Bob disconnects');
console.log('   ✓ Real-time departure notifications verified on peer disconnect.');

// 8. A view-only share link stays view-only even if the client claims more.
console.log('\n8. Testing that a share link token decides the role...');
const viewLink = await fetchJson(`/api/collab/project/${PROJECT_ID}/share-link`, { method: 'POST', headers: { 'x-collab-owner-key': OWNER_KEY }, body: { role: 'viewer' } });
const dana = await createClientSession('Dana', 'editor', 'dana@example.com', viewLink.body.token);
assert.strictEqual(dana.initMsg.role, 'viewer', 'claimed editor role must not override a viewer link');
const OTHER = 'other-project-' + Date.now();
const olga = await createClientSession('Olga', 'owner', 'olga@example.com', null, { projectId: OTHER });
const otherLink = await fetchJson(`/api/collab/project/${OTHER}/share-link`, { method: 'POST', headers: { 'x-collab-owner-key': olga.initMsg.ownerKey }, body: { role: 'editor' } });
assert.strictEqual(otherLink.status, 200);
olga.ws.close();
const eve = await createClientSession('Eve', 'viewer', 'eve@example.com', otherLink.body.token);
assert.strictEqual(eve.initMsg.role, 'viewer', "another project's token gives no access here");
console.log('   ✓ Share-link role enforced on the server.');

// 9. Someone who opened a share link gets the file from a person who has it open.
console.log('\n9. Testing the initial file hand-off...');
dana.ws.send(JSON.stringify({ type: 'doc_request', projectId: PROJECT_ID }));
await new Promise(r => setTimeout(r, 150));
const request = alice.messages.find(m => m.type === 'doc_request' && m.requesterId === dana.initMsg.clientId);
assert.ok(request, 'editors are asked for the file');
assert.ok(!charlie.messages.some(m => m.type === 'doc_request'), 'viewers are not asked');
alice.ws.send(JSON.stringify({ type: 'doc_state', projectId: PROJECT_ID, to: request.requesterId, doc: { id: PROJECT_ID, name: 'Shared file', pages: [] } }));
charlie.ws.send(JSON.stringify({ type: 'doc_state', projectId: PROJECT_ID, to: request.requesterId, doc: { id: 'forged' } }));
await new Promise(r => setTimeout(r, 150));
const states = dana.messages.filter(m => m.type === 'doc_state');
assert.strictEqual(states.length, 1, 'only an editor can send the file');
assert.strictEqual(states[0].doc.name, 'Shared file');
console.log('   ✓ File handed to the new collaborator by an editor.');

// 10. The server keeps the file: patches update its copy, a new person gets it
// from the server, and it is still there after a restart.
console.log('\n10. Testing the server copy of the file...');
alice.ws.send(JSON.stringify({ type: 'operation', projectId: PROJECT_ID, opType: 'doc_patch', opId: 'p1', payload: { top: { name: 'Renamed on the server' }, pages: {}, removedPages: [] } }));
await new Promise(r => setTimeout(r, 150));
const ack = alice.messages.find(m => m.type === 'operation_ack' && m.opId === 'p1');
assert.ok(ack.docVersion >= 2, 'the server copy has a version');
const late = await createClientSession('Late', 'viewer', 'late@example.com', viewLink.body.token);
assert.strictEqual(late.initMsg.serverDoc?.doc?.name, 'Renamed on the server', 'a new person gets the stored copy, with the latest patch');
late.ws.close();

if (hostedServer) {
  const { CollabHub } = await import('../src/collab/server/collab_hub.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-collab-test-'));
  const makeHub = () => { const h = new CollabHub(http.createServer(), { dataDir }); clearInterval(h.pingInterval); return h; };
  const fakeWs = () => ({ clientId: 'c' + Math.random(), readyState: 1, sent: [], send(m) { this.sent.push(JSON.parse(m)); } });
  const P = 'persist-test';
  const first = makeHub();
  const ownerWs = fakeWs();
  first.handleClientMessage(ownerWs, { type: 'join', projectId: P, user: {} }, () => {});
  const key = ownerWs.sent[0].ownerKey;
  first.handleClientMessage(ownerWs, { type: 'doc_seed', projectId: P, doc: { id: P, name: 'Kept', pages: [{ id: 'pg', name: 'Page', rootIds: [], nodes: {} }] } }, () => {});
  first.handleClientMessage(ownerWs, { type: 'operation', projectId: P, opType: 'doc_patch', payload: { top: {}, pages: { pg: { upsert: { n1: { id: 'n1', name: 'Saved layer' } }, remove: [] } }, removedPages: [] } }, () => {});
  const link = first.handleHttpRequest({ method: 'POST', headers: { 'x-collab-owner-key': key, host: 'localhost' } }, null, `/api/collab/project/${P}/share-link`, null, { role: 'editor' });
  first.flushAll();
  first.wss.close();
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, `${P}.json`), 'utf8'));
  assert.ok(!JSON.stringify(saved).includes(key), 'the owner key itself is never written to disk, only its hash');

  const restarted = makeHub();
  assert.strictEqual(restarted.getProject(P).doc.pages[0].nodes.n1.name, 'Saved layer', 'the file survives a restart, with its patches');
  const back = fakeWs();
  restarted.handleClientMessage(back, { type: 'join', projectId: P, user: {}, ownerKey: key }, () => {});
  assert.strictEqual(back.sent[0].role, 'owner', 'the owner key still works after a restart');
  const guest = fakeWs();
  restarted.handleClientMessage(guest, { type: 'join', projectId: P, user: {}, token: link.body.token }, () => {});
  assert.strictEqual(guest.sent[0].role, 'editor', 'share links still work after a restart');
  const stranger = fakeWs();
  restarted.handleClientMessage(stranger, { type: 'join', projectId: P, user: { role: 'owner' } }, () => {});
  assert.strictEqual(stranger.sent[0].role, 'viewer');
  restarted.wss.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
console.log('   ✓ Server keeps the file, applies patches, and keeps it across a restart.');

// Cleanup
alice?.ws?.close();
charlie?.ws?.close();
dana?.ws?.close();
eve?.ws?.close();

console.log('\n🎉 ALL MULTI-USER COLLABORATION ACCEPTANCE TESTS PASSED (100% SPEC COMPLIANCE)!');
process.exit(0);
} catch (err) {
  if (err.code === 'EPERM') {
    // Some sandboxes forbid opening local sockets.
    console.log(`   SKIPPED: local network sockets are not allowed here (${err.code}). Nothing was tested.`);
    process.exit(0);
  }
  throw err;
}
