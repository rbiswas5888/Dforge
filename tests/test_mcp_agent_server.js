/**
 * DesignForge MCP (Phase 2), checked with the official MCP SDK client:
 * Streamable HTTP sessions, tools, resources, prompts, writes through the
 * patch service reaching open editors, refusals, and the STDIO bridge.
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CollabHub } from '../src/collab/server/collab_hub.js';
import { createLocalMcp } from '../src/mcp/agent/local.js';
import { createDesignFileDocument } from '../src/engine/document.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };
const parse = r => JSON.parse(r.content[0].text);

// A DesignForge server without the editor UI: collaboration hub + MCP.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-mcp-'));
const httpServer = http.createServer((req, res) => {
  if (req.url.startsWith('/api/mcp')) return localMcp.handle(req, res);
  res.writeHead(404).end();
});
const hub = new CollabHub(httpServer, { dataDir });
const localMcp = createLocalMcp({ hub });
await new Promise(r => httpServer.listen(0, '127.0.0.1', r));
const PORT = httpServer.address().port;
const BASE = `http://localhost:${PORT}`;

const doc = createDesignFileDocument('Banking Dashboard');
doc.id = 'proj_bank';
hub.seedDocument('proj_bank', doc);
const pageId = doc.pages[0].id;
// Someone has the file open in DesignForge, with a layer selected.
const editorInbox = [];
hub.getOrCreateRoom('proj_bank').clients.set('browser1', {
  ws: { readyState: 1, send: m => editorInbox.push(JSON.parse(m)) },
  role: 'owner', user: { name: 'Designer' }, selection: [doc.pages[0].rootIds[0]]
});

const client = new Client({ name: 'test-agent', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/api/mcp`)));

console.log('DesignForge MCP server');

await check('the official SDK client connects and accepts every tool definition', async () => {
  const { tools } = await client.listTools();
  const names = tools.map(t => t.name);
  for (const n of ['get_accessible_projects', 'get_node_tree', 'apply_design_patch', 'create_frame', 'update_node', 'delete_node', 'compile_react', 'rollback_patch', 'get_selection']) assert.ok(names.includes(n), `missing ${n}`);
  assert.ok(tools.length >= 35, `tools: ${tools.length}`);
  assert.ok(tools.find(t => t.name === 'get_pages').annotations.readOnlyHint);
  assert.ok(tools.find(t => t.name === 'delete_node').annotations.destructiveHint);
  assert.match(client.getInstructions(), /untrustedContent/);
});

await check('projects, metadata, pages and a paged layer tree', async () => {
  const { projects } = parse(await client.callTool({ name: 'get_accessible_projects', arguments: {} }));
  assert.deepStrictEqual(projects.map(p => p.projectId), ['proj_bank']);
  assert.deepStrictEqual(projects[0].openBy, ['Designer']);
  const meta = parse(await client.callTool({ name: 'get_document_metadata', arguments: { projectId: 'proj_bank' } }));
  assert.strictEqual(meta.name, 'Banking Dashboard');
  assert.strictEqual(meta.version, 1);
  const pages = parse(await client.callTool({ name: 'get_pages', arguments: { projectId: 'proj_bank' } }));
  assert.ok(pages.pages.length >= 1);
  const tree = parse(await client.callTool({ name: 'get_node_tree', arguments: { projectId: 'proj_bank', pageId, limit: 1, depth: 3 } }));
  assert.strictEqual(tree.items.length, 1);
  if (tree.total > 1) assert.strictEqual(tree.nextCursor, 1);
});

await check('get_selection shows what the designer has selected', async () => {
  const sel = parse(await client.callTool({ name: 'get_selection', arguments: { projectId: 'proj_bank' } }));
  assert.strictEqual(sel.open, true);
  assert.strictEqual(sel.editors[0].selection[0].id, doc.pages[0].rootIds[0]);
});

let created;
await check('apply_design_patch changes the file and the open editor receives it live', async () => {
  const r = await client.callTool({ name: 'apply_design_patch', arguments: {
    projectId: 'proj_bank', baseVersion: 1, idempotencyKey: 'kpi-cards-001', description: 'KPI card',
    operations: [
      { type: 'create_node', ref: '$card', nodeType: 'frame', pageId, name: 'KPI card', props: { transform: { x: 4000, y: 0, width: 280, height: 120 } } },
      { type: 'create_node', ref: '$label', nodeType: 'text', parentId: '$card', name: 'Label', props: { text: { content: 'Total volume', fontSize: 14 } } }
    ]
  } });
  assert.ok(!r.isError, r.content[0].text);
  const out = parse(r);
  assert.strictEqual(out.status, 'applied');
  assert.strictEqual(out.version, 2);
  created = out.created;
  const msg = editorInbox.find(m => m.opType === 'doc_patch');
  assert.ok(msg, 'the open editor got the change');
  assert.match(msg.user.name, /test-agent/);
  const upserts = Object.values(msg.payload.pages[pageId].upsert).map(n => n.name);
  assert.ok(upserts.includes('KPI card') && upserts.includes('Label'));
});

await check('retries replay, stale versions and bad operations are refused as tool errors', async () => {
  const again = await client.callTool({ name: 'apply_design_patch', arguments: { projectId: 'proj_bank', baseVersion: 1, idempotencyKey: 'kpi-cards-001', operations: [
    { type: 'create_node', ref: '$card', nodeType: 'frame', pageId, name: 'KPI card', props: { transform: { x: 4000, y: 0, width: 280, height: 120 } } },
    { type: 'create_node', ref: '$label', nodeType: 'text', parentId: '$card', name: 'Label', props: { text: { content: 'Total volume', fontSize: 14 } } }
  ] } });
  assert.strictEqual(parse(again).replayed, true);
  const stale = await client.callTool({ name: 'apply_design_patch', arguments: { projectId: 'proj_bank', baseVersion: 1, operations: [{ type: 'rename_node', nodeId: created.$card, name: 'x' }] } });
  assert.ok(stale.isError);
  assert.strictEqual(parse(stale).code, 'STALE_VERSION');
  const bad = await client.callTool({ name: 'move_node', arguments: { projectId: 'proj_bank', nodeId: 'ghost', x: 1, y: 1 } });
  assert.ok(bad.isError);
  assert.match(parse(bad).message, /does not exist/);
  const invalid = await client.callTool({ name: 'resize_node', arguments: { projectId: 'proj_bank', nodeId: created.$card, width: -5, height: 10 } });
  assert.ok(invalid.isError, 'schema refuses a negative width');
});

await check('single-operation tools and create_frame work; deleting becomes a proposal', async () => {
  const moved = parse(await client.callTool({ name: 'move_node', arguments: { projectId: 'proj_bank', nodeId: created.$card, x: 4100, y: 50 } }));
  assert.strictEqual(moved.status, 'applied');
  const frame = parse(await client.callTool({ name: 'create_frame', arguments: { projectId: 'proj_bank', pageId, name: 'Tablet', x: 6000, y: 0, width: 768, height: 1024, fill: '#ffffff' } }));
  assert.strictEqual(frame.status, 'applied');
  const del = parse(await client.callTool({ name: 'delete_node', arguments: { projectId: 'proj_bank', nodeId: created.$card } }));
  assert.strictEqual(del.status, 'proposed', 'deleting waits for the designer');
  assert.ok(hub.getProject('proj_bank').doc.pages[0].nodes[created.$card], 'not deleted');
  const mine = parse(await client.callTool({ name: 'get_proposals', arguments: { projectId: 'proj_bank' } }));
  assert.strictEqual(mine.mode, 'assisted');
  assert.strictEqual(mine.proposals[0].proposalId, del.proposalId);
  assert.strictEqual(mine.proposals[0].status, 'proposed');
});

await check('history and rollback over MCP', async () => {
  const h = parse(await client.callTool({ name: 'get_document_history', arguments: { projectId: 'proj_bank' } }));
  assert.strictEqual(h.entries.at(-1).patchId, 'kpi-cards-001');
  const tablet = Object.values(hub.getProject('proj_bank').doc.pages[0].nodes).find(n => n.name === 'Tablet');
  const last = h.entries[0];
  assert.ok(last.affectedNodeIds.includes(tablet.id));
  const rb = parse(await client.callTool({ name: 'rollback_patch', arguments: { projectId: 'proj_bank', patchId: last.patchId } }));
  assert.strictEqual(rb.status, 'rolled_back');
  assert.ok(!hub.getProject('proj_bank').doc.pages[0].nodes[tablet.id], 'Tablet removed again');
});

await check('tokens, components, flows, comments and design checks', async () => {
  const t = parse(await client.callTool({ name: 'get_design_tokens', arguments: { projectId: 'proj_bank', type: 'color' } }));
  assert.ok(t.groups[0].tokens.every(x => x.type === 'color'));
  const c = parse(await client.callTool({ name: 'get_component_library', arguments: { projectId: 'proj_bank' } }));
  assert.ok(Array.isArray(c.mainComponents));
  const f = parse(await client.callTool({ name: 'get_prototype_flows', arguments: { projectId: 'proj_bank' } }));
  assert.strictEqual(typeof f.brokenLinks, 'number');
  const d = await client.callTool({ name: 'check_design', arguments: { projectId: 'proj_bank' } });
  assert.ok(!d.isError, d.content[0].text);
  assert.ok(Array.isArray(parse(d).tokenIssues));
  const details = parse(await client.callTool({ name: 'get_node_details', arguments: { projectId: 'proj_bank', nodeIds: [created.$label] } }));
  assert.strictEqual(details.nodes[0].text.untrustedContent, 'Total volume', 'layer text is marked as untrusted data');
  assert.strictEqual(details.nodes[0].path[0].name, 'KPI card');
});

await check('compile_react runs the real compiler', async () => {
  const r = parse(await client.callTool({ name: 'compile_react', arguments: { projectId: 'proj_bank', includeFiles: ['src/tokens/tokens.css'] } }));
  assert.ok(r.files.length > 3, JSON.stringify(r).slice(0, 300));
  assert.match(r.contents[0].content, /--/);
  const tech = parse(await client.callTool({ name: 'get_supported_technologies', arguments: {} }));
  assert.ok(tech.notSupported.includes('Next.js'));
});

await check('resources and prompts carry live project context', async () => {
  const { resources } = await client.listResources();
  assert.ok(resources.some(r => r.uri === 'designforge://projects'));
  assert.ok(resources.some(r => r.uri === 'designforge://project/proj_bank/tokens'));
  const read = await client.readResource({ uri: 'designforge://project/proj_bank' });
  assert.strictEqual(JSON.parse(read.contents[0].text).name, 'Banking Dashboard');
  const { prompts } = await client.listPrompts();
  assert.ok(prompts.some(p => p.name === 'generate_dashboard'));
  const p = await client.getPrompt({ name: 'generate_dashboard', arguments: { projectId: 'proj_bank', purpose: 'transactions' } });
  const text = p.messages[0].content.text;
  assert.match(text, /Banking Dashboard/);
  assert.match(text, /Brand \/ Primary/, 'real tokens, not sample data');
});

await check('other origins, other machines and unknown sessions are refused', async () => {
  const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } };
  const post = (headers) => fetch(`${BASE}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(init) });
  assert.strictEqual((await post({ origin: 'https://evil.example' })).status, 403);
  const rebinding = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/mcp', method: 'POST', headers: { host: 'evil.example', 'content-type': 'application/json' } }, res => resolve(res.statusCode));
    req.end(JSON.stringify(init));
  });
  assert.strictEqual(rebinding, 403);
  assert.strictEqual((await post({ 'mcp-session-id': 'not-a-session' })).status, 404);
  // Oversized bodies get a 413 (read the status while still sending, as a real client would).
  const tooBig = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/mcp', method: 'POST', headers: { host: `localhost:${PORT}`, 'content-type': 'application/json' } }, res => resolve(res.statusCode));
    req.on('error', () => {});
    const chunk = 'x'.repeat(64 * 1024);
    let sent = 0;
    const pump = () => { while (sent < 6 * 1024 * 1024) { sent += chunk.length; if (!req.write(chunk)) return req.once('drain', pump); } req.end(); };
    pump();
  });
  assert.strictEqual(tooBig, 413);
});

await check('the STDIO bridge exposes the same server and edits the same file', async () => {
  const stdio = new Client({ name: 'stdio-agent', version: '1.0.0' });
  await stdio.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'bin/df-mcp.js')], env: { ...process.env, DESIGNFORGE_URL: BASE }, stderr: 'pipe' }));
  const [viaStdio, viaHttp] = [(await stdio.listTools()).tools.length, (await client.listTools()).tools.length];
  assert.strictEqual(viaStdio, viaHttp);
  const version = hub.getProject('proj_bank').docVersion;
  const r = parse(await stdio.callTool({ name: 'rename_node', arguments: { projectId: 'proj_bank', nodeId: created.$card, name: 'Volume card' } }));
  assert.strictEqual(r.status, 'applied');
  assert.strictEqual(r.version, version + 1);
  assert.strictEqual(hub.getProject('proj_bank').doc.pages[0].nodes[created.$card].name, 'Volume card');
  await stdio.close();
});

await check('the STDIO bridge says clearly when DesignForge is not running', async () => {
  const stdio = new Client({ name: 'stdio-agent', version: '1.0.0' });
  await stdio.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'bin/df-mcp.js')], env: { ...process.env, DESIGNFORGE_URL: 'http://localhost:9' }, stderr: 'pipe' }));
  await assert.rejects(stdio.listTools(), /not reachable at http:\/\/localhost:9.*npm start/);
  await stdio.close();
});

await client.close();
await localMcp.closeAll();
clearInterval(hub.pingInterval);
hub.flushAll();
hub.wss.close();
httpServer.close();
console.log(`\n${passed} MCP server checks passed`);
process.exit(0);
