/**
 * Vendor sign-ins for AI: "Sign in with Google" (Gemini) and "Sign in with
 * GitHub" (GitHub Models). The OAuth flow (PKCE, signed state), the encrypted
 * token, refresh before expiry, and how the AI API and adapters use it. The
 * vendors' token endpoints are faked; nothing leaves this machine.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createAccountLinks, parseLinkToken, linkForProvider, LINKS } from '../src/ai/server/account_links.js';
import { createAiApi } from '../src/ai/server/ai_api.js';
import { createFileStore } from '../src/ai/server/key_store.js';
import { createPricing } from '../src/ai/server/pricing.js';
import { deriveKey, decrypt } from '../src/ai/server/secrets.js';
import { geminiAuth, githubModelsAdapter, getAdapter } from '../src/ai/server/adapters.js';
import { keyMismatch, detectProvider } from '../src/ai/server/key_tools.js';
import { AI_VENDORS, vendorRoutes, pickVendorModel } from '../src/ai/provider_catalog.js';

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };
console.log('AI vendor sign-ins');

const env = {
  APP_URL: 'http://localhost:3001',
  GOOGLE_AI_OAUTH_CLIENT_ID: 'google-client', GOOGLE_AI_OAUTH_CLIENT_SECRET: 'google-secret',
  GITHUB_MODELS_OAUTH_CLIENT_ID: 'gh-client', GITHUB_MODELS_OAUTH_CLIENT_SECRET: 'gh-secret'
};
const user = { id: 'u1', source: 'local', name: 'Test' };
const identity = { resolveUser: () => user, describe: () => ({ user }) };
const encryptionKey = deriveKey('links-test-secret', 'ai-key-encryption');
const signingKey = deriveKey('links-test-secret', 'cookie-signing');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'df-links-'));
const newStore = () => createFileStore(path.join(tmp, `s-${Math.random().toString(36).slice(2)}.json`));

// A fake token endpoint for both vendors.
const tokenCalls = [];
let nextToken = { access_token: 'ya29.first', refresh_token: 'r1', expires_in: 3600 };
const fetchImpl = async (url, init = {}) => {
  if (url === LINKS.google.tokenUrl || url === LINKS.github.tokenUrl) {
    const form = Object.fromEntries(new URLSearchParams(init.body));
    tokenCalls.push({ url, form });
    if (form.code === 'bad') return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Bad code' }), { status: 400 });
    return new Response(JSON.stringify(nextToken), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response('{}', { status: 404 });
};

/** A tiny request/response pair for the handler. */
function call(handle, url, cookies = '') {
  const headers = {};
  let status = 0;
  const res = {
    getHeader: k => headers[k.toLowerCase()],
    setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
    writeHead: (s, h = {}) => { status = s; for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v; },
    end: () => {}
  };
  const req = { url, method: 'GET', headers: { host: 'localhost:3001', cookie: cookies } };
  return handle(req, res).then(handled => ({ handled, status, location: headers.location, setCookie: [].concat(headers['set-cookie'] || []) }));
}
const cookieFrom = list => list.map(c => c.split(';')[0]).filter(c => !/=$/.test(c)).join('; ');

await test('catalog: GitHub Models is a provider; github_pat_ keys are recognised', () => {
  assert.equal(getAdapter('github').label, 'GitHub Models');
  assert.equal(detectProvider('github_pat_11ABCDEF'), 'github');
  assert.equal(keyMismatch('openai', 'github_pat_11ABCDEF'), 'github');
  assert.equal(linkForProvider('gemini').id, 'google');
  assert.equal(linkForProvider('github').id, 'github');
  assert.equal(linkForProvider('openai'), null);
});

await test('vendors: each lists real ways to sign in; Cursor, OpenAI and Anthropic explain why there is no direct sign-in', () => {
  const ids = AI_VENDORS.map(v => v.id);
  for (const id of ['openai', 'anthropic', 'google', 'meta', 'mistral', 'deepseek', 'xai', 'cursor']) assert.ok(ids.includes(id), id);
  const cursor = AI_VENDORS.find(v => v.id === 'cursor');
  assert.equal(vendorRoutes(cursor).length, 0);
  assert.match(cursor.note, /Cursor/);
  assert.deepEqual(vendorRoutes(AI_VENDORS.find(v => v.id === 'google')).map(r => r.via), ['google', 'openrouter']);
  assert.deepEqual(vendorRoutes(AI_VENDORS.find(v => v.id === 'openai')).map(r => r.via), ['github', 'openrouter']);
  assert.deepEqual(vendorRoutes(AI_VENDORS.find(v => v.id === 'anthropic')).map(r => r.via), ['openrouter']);
  assert.match(AI_VENDORS.find(v => v.id === 'anthropic').note, /no sign-in/i);
});

await test('vendors: the model used is picked from the live list by vendor, newest-looking first', () => {
  const meta = AI_VENDORS.find(v => v.id === 'meta');
  const route = vendorRoutes(meta).find(r => r.via === 'github');
  const list = [{ id: 'openai/gpt-4.1' }, { id: 'meta/Llama-3.3-70B-Instruct' }, { id: 'meta/Llama-4-Scout-17B-16E-Instruct' }];
  assert.equal(pickVendorModel(list, route), 'meta/Llama-4-Scout-17B-16E-Instruct');
  assert.equal(pickVendorModel([], route), route.model);
  const claude = vendorRoutes(AI_VENDORS.find(v => v.id === 'anthropic'))[0];
  assert.equal(pickVendorModel([{ id: 'anthropic/claude-3.5-haiku' }, { id: 'anthropic/claude-sonnet-4.5' }, { id: 'openai/gpt-4o' }], claude), 'anthropic/claude-sonnet-4.5');
});

await test('Google sign-in: start sends PKCE, state and the Gemini scope; the state is kept in a signed cookie', async () => {
  const links = createAccountLinks({ env, store: newStore(), identity, encryptionKey, signingKey, fetchImpl });
  const r = await call(links.handle, '/api/auth/link/google/start');
  assert.equal(r.status, 302);
  const target = new URL(r.location);
  assert.equal(target.origin + target.pathname, LINKS.google.authUrl);
  assert.equal(target.searchParams.get('client_id'), 'google-client');
  assert.equal(target.searchParams.get('redirect_uri'), 'http://localhost:3001/api/auth/link/google/callback');
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
  assert.match(target.searchParams.get('scope'), /generative-language/);
  assert.equal(target.searchParams.get('access_type'), 'offline');
  assert.ok(target.searchParams.get('state'));
  assert.match(r.setCookie[0], /^df_link_google=.+; Path=\/api\/auth\/link\/google; HttpOnly/);
});

await test('Google sign-in: the callback exchanges the code with the verifier and stores the token encrypted', async () => {
  const store = newStore();
  const links = createAccountLinks({ env, store, identity, encryptionKey, signingKey, fetchImpl });
  const started = await call(links.handle, '/api/auth/link/google/start');
  const state = new URL(started.location).searchParams.get('state');
  const challenge = new URL(started.location).searchParams.get('code_challenge');
  tokenCalls.length = 0;
  nextToken = { access_token: 'ya29.first', refresh_token: 'r1', expires_in: 3600 };
  const done = await call(links.handle, `/api/auth/link/google/callback?code=abc&state=${state}`, cookieFrom(started.setCookie));
  assert.equal(done.location, '/?settings=ai&connected=gemini');
  const form = tokenCalls[0].form;
  assert.equal(form.grant_type, 'authorization_code');
  assert.equal(form.code, 'abc');
  assert.equal(form.client_secret, 'google-secret');
  assert.equal(crypto.createHash('sha256').update(form.code_verifier).digest('base64url'), challenge);
  const record = await store.getKey('u1', 'gemini');
  assert.equal(record.source, 'oauth-google');
  assert.ok(!record.ciphertext.includes('ya29'), 'the token is not stored in the clear');
  const token = parseLinkToken(decrypt(encryptionKey, record.ciphertext, 'u1|gemini'));
  assert.equal(token.access, 'ya29.first');
  assert.equal(token.refresh, 'r1');
  assert.ok(token.exp > Date.now() / 1000);
});

await test('sign-in: a wrong state, a missing cookie or a cancelled consent is refused without storing anything', async () => {
  const store = newStore();
  const links = createAccountLinks({ env, store, identity, encryptionKey, signingKey, fetchImpl });
  const started = await call(links.handle, '/api/auth/link/github/start');
  const wrong = await call(links.handle, '/api/auth/link/github/callback?code=abc&state=nope', cookieFrom(started.setCookie));
  assert.match(decodeURIComponent(wrong.location), /expired or was started in another browser/);
  const noCookie = await call(links.handle, `/api/auth/link/github/callback?code=abc&state=${new URL(started.location).searchParams.get('state')}`);
  assert.match(decodeURIComponent(noCookie.location), /expired/);
  const cancelled = await call(links.handle, '/api/auth/link/github/callback?error=access_denied');
  assert.match(decodeURIComponent(cancelled.location), /cancelled/);
  assert.equal(await store.getKey('u1', 'github'), null);
});

await test('sign-in: without an OAuth client the server says what to set up', async () => {
  const links = createAccountLinks({ env: { APP_URL: 'http://localhost:3001' }, store: newStore(), identity, encryptionKey, signingKey, fetchImpl });
  assert.equal(links.configured('google'), false);
  const r = await call(links.handle, '/api/auth/link/google/start');
  assert.match(decodeURIComponent(r.location), /GOOGLE_AI_OAUTH_CLIENT_ID/);
  assert.equal(links.describe().github.configured, false);
  assert.equal((await call(links.handle, '/api/auth/other')).handled, false);
});

await test('tokens are refreshed shortly before they expire; a dead refresh asks to sign in again', async () => {
  const store = newStore();
  const links = createAccountLinks({ env, store, identity, encryptionKey, signingKey, fetchImpl });
  const fresh = { t: 'oauth', link: 'google', access: 'ya29.live', refresh: 'r1', exp: Math.floor(Date.now() / 1000) + 3600 };
  assert.equal(await links.accessToken('u1', fresh), 'ya29.live');
  tokenCalls.length = 0;
  nextToken = { access_token: 'ya29.renewed', expires_in: 3600 };
  const old = { ...fresh, exp: Math.floor(Date.now() / 1000) + 10 };
  assert.equal(await links.accessToken('u1', old), 'ya29.renewed');
  assert.equal(tokenCalls[0].form.grant_type, 'refresh_token');
  const saved = parseLinkToken(decrypt(encryptionKey, (await store.getKey('u1', 'gemini')).ciphertext, 'u1|gemini'));
  assert.equal(saved.access, 'ya29.renewed');
  assert.equal(saved.refresh, 'r1', 'the refresh token is kept when the vendor does not send a new one');
  await assert.rejects(links.accessToken('u1', { ...old, refresh: undefined }), /sign in with Google again/i);
});

await test('AI API: a Google sign-in is used as a Bearer token for Gemini, and Settings shows how it was connected', async () => {
  const store = newStore();
  const pricing = createPricing({ fetchImpl: async () => new Response('{"data":[]}') });
  const seen = [];
  const providerFetch = async (url, init = {}) => {
    if (String(url).startsWith('https://generativelanguage.googleapis.com')) {
      seen.push(init.headers);
      return new Response(JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] }), { status: 200 });
    }
    return fetchImpl(url, init);
  };
  const api = createAiApi({ env, store, identity, pricing, encryptionKey, signingKey, fetchImpl: providerFetch });
  // Store a sign-in as the callback would.
  const links = createAccountLinks({ env, store, identity, encryptionKey, signingKey, fetchImpl });
  const started = await call(links.handle, '/api/auth/link/google/start');
  nextToken = { access_token: 'ya29.api', refresh_token: 'r9', expires_in: 3600 };
  await call(links.handle, `/api/auth/link/google/callback?code=ok&state=${new URL(started.location).searchParams.get('state')}`, cookieFrom(started.setCookie));
  const creds = await api.credentials(user, 'gemini');
  assert.equal(creds.key, 'ya29.api');
  const status = await api.status({ headers: {} });
  const gemini = status.providers.find(p => p.id === 'gemini');
  assert.equal(gemini.status, 'connected');
  assert.equal(gemini.masked, 'signed in with Google');
  assert.equal(gemini.signIn, 'google');
  assert.equal(status.signIns.google.configured, true);
  const models = await creds.adapter.listModels({ key: creds.key, baseUrl: creds.baseUrl, fetchImpl: providerFetch });
  assert.equal(models[0].id, 'gemini-2.5-flash');
  assert.equal(seen[0].authorization, 'Bearer ya29.api');
  assert.equal(seen[0]['x-goog-api-key'], undefined);
});

await test('adapters: API keys still go in x-goog-api-key; GitHub Models lists chat models from its catalog', async () => {
  assert.deepEqual(geminiAuth('AIzaKey'), { 'x-goog-api-key': 'AIzaKey' });
  assert.deepEqual(geminiAuth('ya29.tok'), { authorization: 'Bearer ya29.tok' });
  let asked = null;
  const list = await githubModelsAdapter.listModels({
    key: 'gho_x', baseUrl: 'https://models.github.ai/inference',
    fetchImpl: async (url, init) => { asked = { url, auth: init.headers.authorization }; return new Response(JSON.stringify([
      { id: 'openai/gpt-4.1', name: 'OpenAI GPT-4.1', limits: { max_input_tokens: 1048576 }, supported_output_modalities: ['text'] },
      { id: 'openai/text-embedding-3-small', name: 'Embedding', supported_output_modalities: ['embeddings'] },
      { id: 'meta/Llama-3.3-70B-Instruct', name: 'Llama 3.3' }
    ])); }
  });
  assert.equal(asked.url, 'https://models.github.ai/catalog/models');
  assert.equal(asked.auth, 'Bearer gho_x');
  assert.deepEqual(list.map(m => m.id), ['meta/Llama-3.3-70B-Instruct', 'openai/gpt-4.1']);
  assert.equal(list[1].contextWindow, 1048576);
});

console.log(`  ${passed} passed`);
