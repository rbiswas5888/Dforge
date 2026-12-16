/**
 * AI connections end to end, over HTTP, against local mock servers: an
 * OpenAI-compatible provider (also standing in for Ollama and a custom
 * server), OpenRouter's OAuth endpoints and an OpenID Connect provider.
 *
 * Checks: a bad key gets a clear 401; a damaged pasted key is cleaned, tested
 * and saved; chat returns usage and cost; the calculator returns rows; the
 * built-in key stops at the daily limit; the AI designer's gateway uses the
 * saved key; OIDC sign-in and "Connect with OpenRouter" work.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { createFileStore } from '../src/ai/server/key_store.js';
import { createIdentity } from '../src/ai/server/identity.js';
import { createPricing } from '../src/ai/server/pricing.js';
import { createAiApi } from '../src/ai/server/ai_api.js';
import { deriveKey, pkceChallenge } from '../src/ai/server/secrets.js';
import { handleLlmGateway } from '../src/ai/server/llm_gateway.js';

const GOOD = 'sk-good-key-123456';
const BUILTIN = 'gsk_builtin_key_99';
const listen = (srv) => new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${srv.address().port}`)));
const readBody = (req) => new Promise(resolve => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => resolve(b)); });

// ------------------------------------------------ mock OpenAI-compatible provider
const providerCalls = [];
const provider = http.createServer(async (req, res) => {
  const body = await readBody(req);
  const auth = String(req.headers.authorization || '');
  providerCalls.push({ method: req.method, url: req.url, auth, body: body ? JSON.parse(body) : null });
  const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (req.url.replace(/^\/local/, '') === '/api/tags') return json(200, { models: [{ name: 'llama3.2' }, { name: 'qwen3' }] });
  const keyless = req.url.startsWith('/local/');
  if (!keyless && auth !== `Bearer ${GOOD}` && auth !== `Bearer ${BUILTIN}`) return json(401, { error: { message: 'Incorrect API key provided', code: 'invalid_api_key' } });
  const route = req.url.replace(/^\/local/, '');
  if (route === '/v1/models' && req.method === 'GET') return json(200, { object: 'list', data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }] });
  if (route === '/v1/chat/completions' && req.method === 'POST') {
    const data = JSON.parse(body);
    if (data.model === 'missing-model') return json(404, { error: { message: 'The model `missing-model` does not exist' } });
    return json(200, { model: data.model, choices: [{ message: { role: 'assistant', content: `Echo: ${data.messages.at(-1)?.content ?? ""}` } }], usage: { prompt_tokens: 12, completion_tokens: 5 } });
  }
  json(404, { error: { message: 'not found' } });
});
const providerBase = await listen(provider);

// ------------------------------------------------ mock OpenRouter (OAuth key exchange)
const orCalls = [];
const openrouter = http.createServer(async (req, res) => {
  const body = await readBody(req);
  orCalls.push({ url: req.url, body: body ? JSON.parse(body) : null });
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ key: 'sk-or-v1-from-oauth-0001' }));
});
const orBase = await listen(openrouter);

// ------------------------------------------------ mock OpenID Connect provider
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
let idp = '';
let pendingNonce = '';
let tokenRequest = null;
const idpServer = http.createServer(async (req, res) => {
  const body = await readBody(req);
  const json = (data) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (req.url === '/.well-known/openid-configuration') return json({ issuer: idp, authorization_endpoint: `${idp}/authorize`, token_endpoint: `${idp}/token`, jwks_uri: `${idp}/jwks` });
  if (req.url === '/jwks') return json({ keys: [jwk] });
  if (req.url === '/token') {
    tokenRequest = Object.fromEntries(new URLSearchParams(body));
    const idToken = await new SignJWT({ nonce: pendingNonce, name: 'Rin Designer', email: 'rin@example.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(idp).setAudience('df-client').setSubject('user-42')
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return json({ id_token: idToken, access_token: 'at', token_type: 'Bearer' });
  }
  res.writeHead(404); res.end();
});
idp = await listen(idpServer);

// ------------------------------------------------ the app server
const catalog = { data: [
  { id: 'openai/gpt-4o', created: 1, context_length: 128000, pricing: { prompt: '0.0000025', completion: '0.00001' } },
  { id: 'openai/gpt-oss-120b', created: 2, context_length: 131072, pricing: { prompt: '0.00001', completion: '0.00001' } },
  { id: 'anthropic/claude-opus-4.5', created: 3, context_length: 200000, pricing: { prompt: '0.000005', completion: '0.000025' } }
] };
const pricing = createPricing({ fetchImpl: async () => new Response(JSON.stringify(catalog)) });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'df-ai-server-'));

async function startApp(env) {
  const store = createFileStore(path.join(tmp, `store-${Math.random().toString(36).slice(2)}.json`));
  const signingKey = deriveKey('server-test-secret-xyz', 'cookie-signing');
  const encryptionKey = deriveKey('server-test-secret-xyz', 'ai-key-encryption');
  const identity = createIdentity({ env, signingKey });
  const api = createAiApi({ env, store, identity, pricing, encryptionKey, signingKey, openRouterUrls: { auth: `${orBase}/auth`, keys: `${orBase}/api/v1/auth/keys` } });
  const srv = http.createServer(async (req, res) => {
    if (await identity.handle(req, res)) return;
    if (await api.handle(req, res)) return;
    if (await handleLlmGateway(req, res, { env, resolveCredentials: api.gatewayCredentials, onUsage: api.gatewayUsage })) return;
    res.writeHead(404); res.end();
  });
  const port = (await listen(srv)).split(':').at(-1);
  const base = `http://localhost:${port}`;
  let cookies = {};
  const call = async (method, p, body, { headers = {}, keepCookies = true } = {}) => {
    const res = await fetch(`${base}${p}`, {
      method, redirect: 'manual',
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(Object.keys(cookies).length ? { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (keepCookies) for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, ...v] = kv.split('='); if (v.join('=')) cookies[k] = v.join('='); else delete cookies[k]; }
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch { /* redirect or empty */ }
    return { status: res.status, data, text, headers: res.headers };
  };
  return { srv, store, call, base, cookies: () => cookies };
}

const env = {
  OPENAI_BASE_URL: `${providerBase}/v1`,
  GROQ_API_KEY: BUILTIN, GROQ_BASE_URL: `${providerBase}/v1`,
  OLLAMA_URL: `${providerBase}/local`,
  BUILTIN_DAILY_LIMIT_USD: '0.0002'
};
const app = await startApp(env);

console.log('1. On this computer, with no identity provider, the local user can connect providers...');
{
  const s = await app.call('GET', '/api/ai/status');
  assert.equal(s.status, 200);
  assert.equal(s.data.auth.mode, 'local');
  assert.equal(s.data.signedIn, true);
  const byId = Object.fromEntries(s.data.providers.map(p => [p.id, p]));
  assert.equal(byId.openai.status, 'not_connected');
  assert.equal(byId.groq.status, 'builtin', 'a server key shows as Built-in');
  assert.equal(byId.ollama.status, 'running', 'Ollama answered /api/tags');
  assert.equal(byId.ollama.models, 2);
  assert.deepEqual(s.data.providers.slice(0, 7).map(p => p.id), ['anthropic', 'openai', 'gemini', 'github', 'openrouter', 'ollama', 'openai_compatible']);
}

console.log('2. A bad key gets a clear 401 and is not saved...');
{
  const r = await app.call('POST', '/api/ai/keys', { provider: 'openai', key: 'sk-wrong-000000' });
  assert.equal(r.status, 401);
  assert.equal(r.data.code, 'key_rejected');
  assert.match(r.data.error, /OpenAI rejected the key/);
  assert.equal(r.data.action.url, 'https://platform.openai.com/api-keys');
  assert.equal(r.data.saved, false);
  assert.equal((await app.store.listKeys('local')).length, 0);
}

console.log('3. A damaged pasted key is cleaned, tested and saved; the browser only sees a mask...');
{
  const damaged = `  OPENAI_API_KEY="sk-good-​key-123\n456"  `;
  const r = await app.call('POST', '/api/ai/keys', { provider: 'openai', key: damaged });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.message, 'Saved and tested, 2 models available.');
  assert.deepEqual([...r.data.fixes].sort(), ['Removed invisible (zero-width) characters', 'Removed spaces and line breaks', 'Removed surrounding quotes', 'Removed the variable name copied from a .env file'].sort());
  assert.equal(r.data.masked, 'sk-goo…3456');
  assert.equal(providerCalls.at(-1).auth, `Bearer ${GOOD}`, 'the cleaned key was tested');
  const s = await app.call('GET', '/api/ai/status');
  assert.ok(!s.text.includes(GOOD), 'status never contains the key');
  const openai = s.data.providers.find(p => p.id === 'openai');
  assert.deepEqual([openai.status, openai.masked, openai.source], ['connected', 'sk-goo…3456', 'pasted']);
  const onDisk = fs.readdirSync(tmp).map(f => fs.readFileSync(path.join(tmp, f), 'utf8')).join('');
  assert.ok(onDisk.includes('"provider":"openai"') && !onDisk.includes('good-key'), 'stored encrypted');
}

console.log('4. A key pasted under the wrong provider is caught, and can be saved where it belongs...');
{
  const r = await app.call('POST', '/api/ai/keys', { provider: 'anthropic', key: GOOD });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'provider_mismatch');
  assert.equal(r.data.detected, 'openai');
  assert.match(r.data.error, /looks like an OpenAI key/);
  const saved = await app.call('POST', '/api/ai/keys', { provider: 'anthropic', key: GOOD, saveAs: 'openai' });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.provider, 'openai');
  assert.equal(await app.store.getKey('local', 'anthropic'), null);
}

console.log('5. Chat returns text, usage and cost; model errors are explained...');
{
  const r = await app.call('POST', '/api/ai/chat', { provider: 'openai', model: 'gpt-4o', system: 'Be brief.', messages: [{ role: 'user', content: 'Hi there' }], maxTokens: 50 });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.text, 'Echo: Hi there');
  assert.deepEqual(r.data.usage, { inputTokens: 12, outputTokens: 5 });
  assert.equal(r.data.costUSD, (12 * 2.5 + 5 * 10) / 1e6, 'priced from the OpenRouter catalog');
  assert.equal(r.data.keySource, 'user');
  const sent = providerCalls.at(-1).body;
  assert.equal(sent.max_completion_tokens, 50, 'OpenAI gets max_completion_tokens');
  assert.ok(!('max_tokens' in sent));
  assert.deepEqual(sent.messages[0], { role: 'system', content: 'Be brief.' });
  const missing = await app.call('POST', '/api/ai/chat', { provider: 'openai', model: 'missing-model', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(missing.status, 404);
  assert.equal(missing.data.code, 'model_not_found');
  const bad = await app.call('POST', '/api/ai/chat', { provider: 'openai', model: 'gpt-4o', messages: [] });
  assert.equal(bad.status, 400);
  const models = await app.call('GET', '/api/ai/models?provider=openai');
  assert.deepEqual(models.data.models.map(m => m.id), ['gpt-4o', 'gpt-4o-mini']);
  const none = await app.call('POST', '/api/ai/chat', { provider: 'anthropic', model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(none.status, 401);
  assert.equal(none.data.code, 'connect_account');
}

console.log('6. The calculator returns a row per model, with the counting method and totals...');
{
  const r = await app.call('POST', '/api/ai/tokens', {
    system: 'You are a designer.', messages: [{ role: 'user', content: 'Design a pricing page with three tiers.' }],
    expectedOutputTokens: 800, requests: 1000, exact: false,
    targets: [{ provider: 'openai', model: 'gpt-4o' }, { provider: 'anthropic', model: 'claude-opus-4-5-20251101' }, { provider: 'ollama', model: 'llama3.2' }, { provider: 'openai', model: 'unknown-model' }]
  });
  assert.equal(r.status, 200, r.text);
  const [gpt, claude, local, unknown] = r.data.results;
  assert.equal(gpt.method, 'tokenizer');
  assert.equal(claude.method, 'estimate');
  assert.equal(gpt.inputTokens, claude.inputTokens, 'same tokenizer for the estimate');
  assert.ok(gpt.inputTokens > 10 && gpt.inputTokens < 40);
  assert.deepEqual(gpt.price, { input: 2.5, output: 10 });
  assert.equal(gpt.costPerRequestUSD, Math.round(((gpt.inputTokens * 2.5 + 800 * 10) / 1e6) * 1e8) / 1e8);
  assert.ok(Math.abs(gpt.totalCostUSD - gpt.costPerRequestUSD * 1000) < 1e-9);
  assert.equal(gpt.contextWindow, 128000);
  assert.equal(claude.matchedId, 'anthropic/claude-opus-4.5', 'dated direct id matched to OpenRouter');
  assert.equal(local.totalCostUSD, 0, 'Ollama is free');
  assert.equal(unknown.price, null);
  assert.equal(unknown.totalCostUSD, null);
  const popular = await app.call('GET', '/api/ai/popular-models');
  assert.deepEqual(popular.data.models.map(m => m.model), ['anthropic/claude-opus-4.5', 'openai/gpt-oss-120b']);
}

console.log('7. The built-in key works without setup, until the daily limit...');
{
  const first = await app.call('POST', '/api/ai/chat', { provider: 'groq', model: 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'one' }] });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.data.keySource, 'builtin');
  assert.equal(providerCalls.at(-1).auth, `Bearer ${BUILTIN}`);
  assert.equal(first.data.costUSD, 17 * 10 / 1e6);
  const s = await app.call('GET', '/api/ai/status');
  assert.ok(Math.abs(s.data.builtin.spentTodayUSD - 0.00017) < 1e-9);
  await app.call('POST', '/api/ai/chat', { provider: 'groq', model: 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'two' }] });
  const blocked = await app.call('POST', '/api/ai/chat', { provider: 'groq', model: 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'three' }] });
  assert.equal(blocked.status, 402);
  assert.equal(blocked.data.code, 'builtin_limit');
  assert.match(blocked.data.error, /Connect your own account/);
  // Your own key is not limited.
  assert.equal((await app.call('POST', '/api/ai/chat', { provider: 'openai', model: 'gpt-4o', messages: [{ role: 'user', content: 'still fine' }] })).status, 200);
}

console.log('8. Ollama and custom servers need no key...');
{
  const o = await app.call('POST', '/api/ai/chat', { provider: 'ollama', model: 'llama3.2', messages: [{ role: 'user', content: 'local' }] });
  assert.equal(o.status, 200, o.text);
  assert.equal(o.data.keySource, 'none');
  assert.equal(o.data.costUSD, 0);
  assert.equal(providerCalls.at(-1).url, '/local/v1/chat/completions');
  const models = await app.call('GET', '/api/ai/models?provider=ollama');
  assert.deepEqual(models.data.models.map(m => m.id), ['llama3.2', 'qwen3']);
  const saved = await app.call('POST', '/api/ai/keys', { provider: 'custom', key: '', baseUrl: `${providerBase}/local/v1/` });
  assert.equal(saved.status, 200, saved.text);
  assert.equal((await app.store.getKey('local', 'openai_compatible')).baseUrl, `${providerBase}/local/v1`);
  const c = await app.call('POST', '/api/ai/chat', { provider: 'custom', model: 'any', messages: [{ role: 'user', content: 'custom' }] });
  assert.equal(c.data.text, 'Echo: custom', JSON.stringify(c.data));
  const badUrl = await app.call('POST', '/api/ai/keys', { provider: 'custom', key: '', baseUrl: 'file:///etc/passwd' });
  assert.equal(badUrl.status, 400);
}

console.log('9. The AI designer\'s gateway uses the saved key and reports usage and cost...');
{
  const r = await fetch(`${app.base}/api/llm/openai/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'tools' }] }) });
  assert.equal(r.status, 200);
  assert.equal(providerCalls.at(-1).auth, `Bearer ${GOOD}`, 'saved key attached on the server');
  assert.equal(r.headers.get('x-df-key-source'), 'user');
  assert.equal(r.headers.get('x-df-usage-input'), '12');
  assert.equal(r.headers.get('x-df-cost-usd'), String((12 * 2.5 + 5 * 10) / 1e6));
  const sneaky = await fetch(`${app.base}/api/llm/openai/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-df-api-key': 'sk-attacker', 'x-df-upstream': 'https://evil.example/v1' }, body: JSON.stringify({ model: 'gpt-4o', messages: [] }) });
  assert.equal(sneaky.status, 200);
  assert.ok(!providerCalls.some(c => c.auth === 'Bearer sk-attacker'), 'browser-supplied keys are ignored');
  const limited = await fetch(`${app.base}/api/llm/groq/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'openai/gpt-oss-120b', messages: [] }) });
  assert.equal(limited.status, 402, 'the gateway honours the built-in limit too');
}

console.log('10. Removing a key, an unreadable key (APP_SECRET changed) and cross-site requests...');
{
  await app.store.putKey({ userId: 'local', provider: 'gemini', ciphertext: 'v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', baseUrl: null, source: 'pasted', updatedAt: 'x' });
  const s = await app.call('GET', '/api/ai/status');
  assert.equal(s.data.providers.find(p => p.id === 'gemini').status, 'reenter', 'shown as "Re-enter key", no crash');
  const chat = await app.call('POST', '/api/ai/chat', { provider: 'gemini', model: 'gemini-2.5-pro', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(chat.data.code, 'reenter_key');
  const del = await app.call('DELETE', '/api/ai/keys?provider=openai');
  assert.deepEqual(del.data, { ok: true, removed: true });
  assert.equal((await app.call('GET', '/api/ai/status')).data.providers.find(p => p.id === 'openai').status, 'not_connected');
  const evil = await app.call('POST', '/api/ai/keys', { provider: 'openai', key: GOOD }, { headers: { origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
}

console.log('11. With an identity provider, people must sign in (OIDC + PKCE); keys belong to them...');
const oidc = await startApp({ ...env, DF_OIDC_ISSUER: idp, DF_OIDC_CLIENT_ID: 'df-client' });
{
  const me = await oidc.call('GET', '/api/auth/me');
  assert.deepEqual([me.data.mode, me.data.user], ['oidc', null]);
  const denied = await oidc.call('POST', '/api/ai/chat', { provider: 'openai', model: 'gpt-4o', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(denied.status, 401);
  assert.equal(denied.data.code, 'sign_in_required', 'even on this computer, sign-in is required');
  assert.match(denied.data.action.url, /^\/api\/auth\/login/);

  const login = await oidc.call('GET', '/api/auth/login?return=/?settings=ai');
  assert.equal(login.status, 302);
  const authorize = new URL(login.headers.get('location'));
  assert.equal(authorize.origin + authorize.pathname, `${idp}/authorize`);
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorize.searchParams.get('redirect_uri'), `${oidc.base}/api/auth/callback`);
  pendingNonce = authorize.searchParams.get('nonce');
  const back = await oidc.call('GET', `/api/auth/callback?code=c1&state=${authorize.searchParams.get('state')}`);
  assert.equal(back.status, 302, back.text);
  assert.equal(back.headers.get('location'), '/?settings=ai', 'back where sign-in started');
  assert.equal(pkceChallenge(tokenRequest.code_verifier), authorize.searchParams.get('code_challenge'), 'PKCE verifier matches the challenge');
  const signedIn = await oidc.call('GET', '/api/auth/me');
  assert.deepEqual(signedIn.data.user, { name: 'Rin Designer', email: 'rin@example.test', source: 'oidc' });
  const saved = await oidc.call('POST', '/api/ai/keys', { provider: 'openai', key: GOOD });
  assert.equal(saved.status, 200);
  const uid = `u_${crypto.createHash('sha256').update(`${idp}|user-42`).digest('hex').slice(0, 32)}`;
  assert.ok(await oidc.store.getKey(uid, 'openai'), 'stored under the identity-provider user id');

  const forged = await oidc.call('GET', '/api/auth/callback?code=c2&state=wrong');
  assert.match(decodeURIComponent(forged.headers.get('location')), /signin_error=Sign-in expired/);
  // A forged state with a stolen nonce cookie is still refused (cookie was cleared).
}

console.log('12. "Connect with OpenRouter": OAuth PKCE issues a key that is saved for the user...');
{
  const start = await oidc.call('GET', '/api/auth/openrouter/start');
  assert.equal(start.status, 302);
  const auth = new URL(start.headers.get('location'));
  assert.equal(auth.searchParams.get('callback_url'), `${oidc.base}/api/auth/openrouter/callback`);
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  const cb = await oidc.call('GET', '/api/auth/openrouter/callback?code=or-code-1');
  assert.equal(cb.headers.get('location'), '/?settings=ai&connected=openrouter');
  const exchange = orCalls.at(-1);
  assert.equal(exchange.url, '/api/v1/auth/keys');
  assert.equal(exchange.body.code, 'or-code-1');
  assert.equal(pkceChallenge(exchange.body.code_verifier), auth.searchParams.get('code_challenge'));
  const s = await oidc.call('GET', '/api/ai/status');
  const or = s.data.providers.find(p => p.id === 'openrouter');
  assert.deepEqual([or.status, or.source, or.masked], ['connected', 'oauth', 'sk-or-…0001']);
  const replay = await oidc.call('GET', '/api/auth/openrouter/callback?code=or-code-2');
  assert.match(decodeURIComponent(replay.headers.get('location')), /connect_error=.*expired/, 'the verifier is single-use');
  await oidc.call('POST', '/api/auth/logout', undefined);
  assert.equal((await oidc.call('GET', '/api/auth/me')).data.user, null, 'signed out');
}

for (const s of [app.srv, oidc.srv, provider, openrouter, idpServer]) s.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('✓ AI connect server checks passed');
