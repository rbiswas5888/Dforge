/**
 * Phase 4: the remote MCP endpoint with OAuth tokens from an identity
 * provider. A local test provider (real keys, discovery document and JWKS)
 * signs the tokens; the official MCP SDK client connects with them.
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { generateKeyPair, exportJWK, SignJWT, UnsecuredJWT } from 'jose';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createDesignFileDocument } from '../src/engine/document.js';
import { CollabHub } from '../src/collab/server/collab_hub.js';
import { createAgentPlatform } from '../src/mcp/agent/platform.js';
import { createReviewApi } from '../src/mcp/agent/review_api.js';
import { createRemoteMcp } from '../src/mcp/remote/remote.js';
import { remoteConfigFromEnv } from '../src/mcp/remote/config.js';
import { RateLimiter } from '../src/mcp/remote/rate_limit.js';

let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };
const listen = srv => new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

// ------------------------------------------------------------ test provider
const { publicKey, privateKey } = await generateKeyPair('RS256');
const stranger = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
let jwksHits = 0;
const idp = http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.url === '/.well-known/openid-configuration') return res.end(JSON.stringify({ issuer: ISSUER, jwks_uri: `${ISSUER}/jwks` }));
  if (req.url === '/jwks') { jwksHits++; return res.end(JSON.stringify({ keys: [jwk] })); }
  res.statusCode = 404; res.end('{}');
});
const ISSUER = `http://localhost:${await listen(idp)}`;

// -------------------------------------------------------------- DesignForge
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-remote-'));
let remote, reviewApi, limited;
const app = http.createServer(async (req, res) => {
  const p = req.url.split('?')[0];
  if (p === '/mcp') return remote.handle(req, res);
  if (p === '/limited/mcp') return limited.handle(req, res);
  if (remote.isMetadataPath(p)) return remote.handleMetadata(req, res);
  if (await reviewApi(req, res)) return;
  res.writeHead(404).end();
});
const PUBLIC = `http://localhost:${await listen(app)}`;
const hub = new CollabHub(app, { dataDir });
const platform = createAgentPlatform({ hub });
const env = { DF_REMOTE_MCP: 'on', DF_PUBLIC_URL: PUBLIC, DF_OIDC_ISSUER: ISSUER, DF_REMOTE_ALLOWED_ORIGINS: 'https://inspector.example', DF_REMOTE_RATE_LIMIT: '1000' };
const config = remoteConfigFromEnv(env);
remote = createRemoteMcp({ platform, config });
reviewApi = createReviewApi(platform, { remote });
limited = createRemoteMcp({ platform, config: { ...config, ratePerMinute: 2 }, grants: remote.grants });

for (const id of ['proj_a', 'proj_b']) {
  const doc = createDesignFileDocument(id === 'proj_a' ? 'Alpha' : 'Beta');
  doc.id = id;
  hub.seedDocument(id, doc);
}
const ownerKey = hub.claimOwner('proj_a', null).issuedKey;
const pageA = hub.getProject('proj_a').doc.pages[0].id;

const token = (claims = {}, { key = privateKey, alg = 'RS256', aud = config.resource, iss = ISSUER, exp = '5m' } = {}) =>
  new SignJWT({ scope: 'design:read design:write', ...claims }).setProtectedHeader({ alg, kid: 'k1' })
    .setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(key);

const connect = async (t, url = `${PUBLIC}/mcp`) => {
  const client = new Client({ name: 'remote-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${t}` } } }));
  return client;
};
const call = async (client, name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  return { ...JSON.parse(r.content[0].text), isError: !!r.isError };
};
const rawInit = (headers = {}, url = `${PUBLIC}/mcp`) => fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } })
});
const owner = (p, body) => fetch(`${PUBLIC}/api/agents/proj_a/${p}`, {
  method: body ? 'POST' : 'GET',
  headers: { 'content-type': 'application/json', 'x-collab-owner-key': ownerKey },
  body: body ? JSON.stringify({ by: 'Dana', ...body }) : undefined
}).then(async r => ({ ...(await r.json()), http: r.status }));

console.log('Remote MCP (OAuth)');

await check('settings are checked: https, an issuer, and public-key algorithms only', async () => {
  assert.deepStrictEqual(config.problems, []);
  assert.strictEqual(config.audience, `${PUBLIC}/mcp`, 'audience defaults to the MCP URL');
  const bad = remoteConfigFromEnv({ DF_REMOTE_MCP: 'on', DF_PUBLIC_URL: 'http://designforge.example.com', DF_OIDC_ALGORITHMS: 'RS256,HS256' });
  assert.ok(bad.problems.some(p => /DF_PUBLIC_URL must use https/.test(p)));
  assert.ok(bad.problems.some(p => /DF_OIDC_ISSUER is not set/.test(p)));
  assert.ok(bad.problems.some(p => /refused: HS256/.test(p)));
  assert.throws(() => createRemoteMcp({ platform, config: bad }), /misconfigured/);
  assert.strictEqual(remoteConfigFromEnv({}).enabled, false, 'off unless turned on');
});

await check('no token: 401 that points MCP clients at the protected-resource metadata', async () => {
  const r = await rawInit();
  assert.strictEqual(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), new RegExp(`resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource/mcp"`));
  const meta = await (await fetch(`${PUBLIC}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.strictEqual(meta.resource, `${PUBLIC}/mcp`);
  assert.deepStrictEqual(meta.authorization_servers, [ISSUER]);
  assert.deepStrictEqual(meta.scopes_supported, ['design:read', 'design:write', 'design:destructive']);
});

await check('tokens with the wrong audience, issuer, key, algorithm or expiry are refused', async () => {
  const bad = {
    audience: await token({ sub: 'u1' }, { aud: 'https://other.example/mcp' }),
    issuer: await token({ sub: 'u1' }, { iss: 'https://evil.example' }),
    key: await token({ sub: 'u1' }, { key: stranger.privateKey }),
    hs256: await new SignJWT({ sub: 'u1', scope: 'design:read' }).setProtectedHeader({ alg: 'HS256', kid: 'k1' }).setIssuer(ISSUER).setAudience(config.resource).setExpirationTime('5m').sign(new TextEncoder().encode('x'.repeat(32))),
    none: new UnsecuredJWT({ sub: 'u1', scope: 'design:read' }).setIssuer(ISSUER).setAudience(config.resource).setExpirationTime('5m').encode(),
    expired: await token({ sub: 'u1' }, { exp: Math.floor(Date.now() / 1000) - 3600 }),
    noSubject: await token({})
  };
  for (const [why, t] of Object.entries(bad)) {
    const r = await rawInit({ authorization: `Bearer ${t}` });
    assert.strictEqual(r.status, 401, `${why} should be refused`);
    assert.match(r.headers.get('www-authenticate'), /error="invalid_token"/, why);
  }
  assert.ok(jwksHits >= 1, 'keys come from the provider\'s discovery document');
  const noRead = await rawInit({ authorization: `Bearer ${await token({ sub: 'u1', scope: 'openid profile' })}` });
  assert.strictEqual(noRead.status, 403);
  assert.match(noRead.headers.get('www-authenticate'), /insufficient_scope/);
});

const dana = await token({ sub: 'user_dana', org_id: 'org_a', name: 'Dana' });
let client;

await check('a signed-in agent with no grant sees no projects and cannot open one', async () => {
  client = await connect(dana);
  assert.deepStrictEqual((await call(client, 'get_accessible_projects')).projects, []);
  const r = await call(client, 'get_document_metadata', { projectId: 'proj_a' });
  assert.ok(r.isError && r.code === 'FORBIDDEN');
});

await check('only the owner grants access; read-only means read-only, and the token narrows a grant', async () => {
  const anon = await fetch(`${PUBLIC}/api/agents/proj_a/connections`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"subject":"user_dana"}' });
  assert.strictEqual(anon.status, 403, 'needs the owner key');
  const g = await owner('connections', { subject: 'user_dana', tenant: 'org_a', access: 'read', label: 'Dana\'s Claude' });
  assert.strictEqual(g.status, 'ok');
  const projects = (await call(client, 'get_accessible_projects')).projects.map(p => p.projectId);
  assert.deepStrictEqual(projects, ['proj_a'], 'the grant applies on the next call, in the same session');
  const v = (await call(client, 'get_document_metadata', { projectId: 'proj_a' })).version;
  const write = await call(client, 'create_node', { projectId: 'proj_a', baseVersion: v, nodeType: 'rectangle', pageId: pageA });
  assert.strictEqual(write.code, 'FORBIDDEN', 'a read-only grant cannot write');
  // Upgrade: add the edit grant first (revoking someone's last grant ends their sessions).
  const g2 = await owner('connections', { subject: 'user_dana', tenant: 'org_a', access: 'edit' });
  await owner(`connections/${g.grant.id}/revoke`, {});
  assert.strictEqual(g2.grant.access, 'edit');
  const readOnlyToken = await connect(await token({ sub: 'user_dana', org_id: 'org_a', scope: 'design:read' }));
  const narrowed = await call(readOnlyToken, 'create_node', { projectId: 'proj_a', baseVersion: v, nodeType: 'rectangle', pageId: pageA });
  assert.strictEqual(narrowed.code, 'FORBIDDEN', 'a token with only design:read cannot write despite an edit grant');
  await readOnlyToken.close();
});

await check('edits apply and wait for review; deletes become proposals; other projects stay closed', async () => {
  const v = (await call(client, 'get_document_metadata', { projectId: 'proj_a' })).version;
  const made = await call(client, 'create_node', { projectId: 'proj_a', baseVersion: v, nodeType: 'rectangle', pageId: pageA, name: 'Remote box' });
  assert.strictEqual(made.status, 'applied');
  assert.strictEqual(made.review, 'pending');
  const entry = platform.store.history('proj_a').at(-1);
  assert.strictEqual(entry.actor.id, 'remote:org_a:user_dana', 'credited to the signed-in person\'s agent');
  const v2 = (await call(client, 'get_document_metadata', { projectId: 'proj_a' })).version;
  const del = await call(client, 'delete_node', { projectId: 'proj_a', baseVersion: v2, nodeId: made.affectedNodeIds[0] });
  assert.strictEqual(del.status, 'proposed');
  const other = await call(client, 'get_document_metadata', { projectId: 'proj_b' });
  assert.strictEqual(other.code, 'FORBIDDEN');
});

await check('organizations are kept apart: same user id in another org gets nothing; org-wide grants need the org', async () => {
  const elsewhere = await connect(await token({ sub: 'user_dana', org_id: 'org_b' }));
  assert.deepStrictEqual((await call(elsewhere, 'get_accessible_projects')).projects, []);
  const noOrg = await owner('connections', { subject: '*', access: 'read' });
  assert.strictEqual(noOrg.http, 400);
  await owner('connections', { subject: '*', tenant: 'org_a', access: 'read' });
  const teammate = await connect(await token({ sub: 'user_lee', org_id: 'org_a' }));
  assert.deepStrictEqual((await call(teammate, 'get_accessible_projects')).projects.map(p => p.projectId), ['proj_a']);
  assert.deepStrictEqual((await call(elsewhere, 'get_accessible_projects')).projects, [], 'still nothing for org_b');
  await elsewhere.close();
  await teammate.close();
});

await check('a session belongs to the person who opened it', async () => {
  const sessionId = client.transport.sessionId;
  const other = await token({ sub: 'user_lee', org_id: 'org_a' });
  const r = await fetch(`${PUBLIC}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${other}`, 'mcp-session-id': sessionId },
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' })
  });
  assert.strictEqual(r.status, 403);
});

await check('revoking takes effect at once and ends the person\'s open sessions', async () => {
  const state = await owner('connections');
  assert.ok(state.enabled && state.url === `${PUBLIC}/mcp`);
  assert.ok(state.sessions.length >= 1, 'open sessions are listed');
  // Her own grants and the org-wide one both cover her.
  for (const g of state.grants.filter(x => x.active && (x.subject === 'user_dana' || x.subject === '*'))) await owner(`connections/${g.id}/revoke`, {});
  const after = await client.callTool({ name: 'get_accessible_projects', arguments: {} }).then(r => JSON.parse(r.content[0].text).projects, err => err);
  assert.ok(after instanceof Error || after.length === 0, 'no access after revoking');
  assert.ok(![...remote.sessions.values()].some(s => s.identity.who.subject === 'user_dana'), 'session closed');
});

await check('requests are rate limited per connection', async () => {
  const t = await token({ sub: 'user_lee', org_id: 'org_a' });
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await rawInit({ authorization: `Bearer ${t}` }, `${PUBLIC}/limited/mcp`)).status);
  assert.deepStrictEqual(codes.slice(0, 2), [200, 200]);
  assert.strictEqual(codes[2], 429);
  let now = 0;
  const rl = new RateLimiter({ perMinute: 60, now: () => now });
  for (let i = 0; i < 60; i++) assert.ok(rl.take('k').ok);
  assert.strictEqual(rl.take('k').ok, false);
  now += 1000;
  assert.ok(rl.take('k').ok, 'refills over time');
});

await check('browser clients: only allowed origins, with CORS for them', async () => {
  const evil = await rawInit({ origin: 'https://evil.example', authorization: `Bearer ${dana}` });
  assert.strictEqual(evil.status, 403);
  const pre = await fetch(`${PUBLIC}/mcp`, { method: 'OPTIONS', headers: { origin: 'https://inspector.example' } });
  assert.strictEqual(pre.status, 204);
  assert.strictEqual(pre.headers.get('access-control-allow-origin'), 'https://inspector.example');
  const unauth = await rawInit({ origin: 'https://inspector.example' });
  assert.strictEqual(unauth.status, 401);
  assert.match(unauth.headers.get('access-control-expose-headers'), /www-authenticate/);
});

await check('grants are saved; sign-ins and grants are audited without tokens', async () => {
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'remote-grants.json'), 'utf8'));
  assert.ok(saved.grants.some(g => g.subject === 'user_dana' && g.revokedBy === 'Dana'));
  const lines = fs.readdirSync(path.join(dataDir, 'audit')).map(f => fs.readFileSync(path.join(dataDir, 'audit', f), 'utf8')).join('');
  const events = lines.trim().split('\n').map(l => JSON.parse(l));
  for (const action of ['grant_created', 'grant_revoked', 'remote_auth_refused', 'session_opened']) assert.ok(events.some(e => e.action === action), action);
  assert.ok(!lines.includes(dana), 'tokens are never written to the audit log');
});

await client.close().catch(() => {});
await remote.closeAll();
await limited.closeAll();
clearInterval(hub.pingInterval);
hub.flushAll();
hub.wss.close();
app.close();
idp.close();
console.log(`\n${passed} remote MCP checks passed`);
process.exit(0);
