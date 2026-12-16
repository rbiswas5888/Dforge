/**
 * AI connections, unit level: pasted-key cleaning, provider detection,
 * encryption, PKCE (RFC 7636), cookies, model-id matching and prices, token
 * counting, the key stores and the encrypted Google Drive copy.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanKey, detectProvider, keyMismatch, maskKey } from '../src/ai/server/key_tools.js';
import { encrypt, decrypt, deriveKey, sign, verify, pkceChallenge, pkceVerifier, loadAppSecret, parseCookies, cookie } from '../src/ai/server/secrets.js';
import { normaliseModelId, candidateIds, createPricing, costUSD } from '../src/ai/server/pricing.js';
import { tokenizerCount, countInputTokens, loadEncoder, usesOpenAiTokenizer } from '../src/ai/server/tokens.js';
import { createFileStore, createSqliteStore, createKeyStore } from '../src/ai/server/key_store.js';
import { parseDriveFolderId, driveConfigFromEnv, createDriveBackup, mirrorStoreToDrive } from '../src/ai/server/drive_backup.js';
import { friendlyError, networkError, getAdapter, providerId, ADAPTERS, detectOllama } from '../src/ai/server/adapters.js';
import { safeReturnPath } from '../src/ai/server/identity.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'df-ai-connect-'));

console.log('1. Pasted keys are cleaned, and each fix is reported...');
{
  const cases = [
    ['  "sk-ant-api03-abcDEF123456"  ', 'sk-ant-api03-abcDEF123456', ['Removed surrounding quotes']],
    ['ANTHROPIC_API_KEY=sk-ant-api03-abc', 'sk-ant-api03-abc', ['Removed the variable name copied from a .env file']],
    ['export OPENAI_API_KEY="sk-proj-12345678"', 'sk-proj-12345678', ['Removed "export" copied from a shell file', 'Removed the variable name copied from a .env file', 'Removed surrounding quotes']],
    ['Bearer sk-or-v1-abcdef0123', 'sk-or-v1-abcdef0123', ['Removed the "Bearer" prefix']],
    ['Authorization: Bearer sk-or-v1-zz', 'sk-or-v1-zz', ['Removed the "Bearer" prefix']],
    ['​sk-ant-zero﻿', 'sk-ant-zero', ['Removed invisible (zero-width) characters']],
    ['sk-ant-api03-abc\ndef\r\n  ghi', 'sk-ant-api03-abcdefghi', ['Removed spaces and line breaks']],
    ['“AIzaSyD-smart-quotes”', 'AIzaSyD-smart-quotes', ['Removed surrounding quotes']],
    ['GEMINI_API_KEY: "AIzaSy123";', 'AIzaSy123', ['Removed the variable name copied from a .env file', 'Removed a trailing semicolon or comma', 'Removed surrounding quotes']],
    ['sk-proj-clean', 'sk-proj-clean', []]
  ];
  for (const [raw, key, fixes] of cases) {
    const out = cleanKey(raw);
    assert.equal(out.key, key, JSON.stringify(raw));
    assert.deepEqual([...out.fixes].sort(), [...fixes].sort(), `fixes for ${JSON.stringify(raw)}`);
  }
  assert.deepEqual(cleanKey(undefined), { key: '', fixes: [] });
}

console.log('2. The provider is recognised from the prefix; mismatches are certain ones only...');
{
  assert.equal(detectProvider('sk-ant-api03-x'), 'anthropic');
  assert.equal(detectProvider('sk-or-v1-x'), 'openrouter');
  assert.equal(detectProvider('AIzaSyX'), 'gemini');
  assert.equal(detectProvider('sk-proj-x'), 'openai');
  assert.equal(detectProvider('sk-x'), 'openai');
  assert.equal(detectProvider('gsk_x'), 'groq');
  assert.equal(detectProvider('hf_x'), null);
  assert.equal(keyMismatch('openai', 'sk-ant-api03-x'), 'anthropic', 'a Claude key pasted under OpenAI');
  assert.equal(keyMismatch('anthropic', 'sk-proj-x'), 'openai', 'an OpenAI key pasted under Anthropic');
  assert.equal(keyMismatch('anthropic', 'sk-ant-x'), null);
  assert.equal(keyMismatch('deepseek', 'sk-1234'), null, 'DeepSeek keys also start with sk-');
  assert.equal(keyMismatch('openrouter', 'AIzaX'), 'gemini');
  assert.equal(maskKey('sk-ant-api03-abcdefghijklmnop-wxyz'), 'sk-ant…wxyz');
  assert.ok(!maskKey('sk-ant-api03-abcdefghijklmnop-wxyz').includes('abcdefgh'), 'the mask never shows the middle');
}

console.log('3. AES-256-GCM: round trip, bound to owner and provider, tamper-proof...');
{
  const key = deriveKey('a-long-test-secret-value', 'ai-key-encryption');
  assert.equal(key.length, 32);
  assert.notDeepEqual(key, deriveKey('a-long-test-secret-value', 'cookie-signing'), 'one key per purpose');
  const ct = encrypt(key, 'sk-ant-secret', 'u1|anthropic');
  assert.match(ct, /^v1\./);
  assert.ok(!ct.includes('sk-ant'), 'no plaintext in the record');
  assert.notEqual(ct, encrypt(key, 'sk-ant-secret', 'u1|anthropic'), 'random IV per encryption');
  assert.equal(decrypt(key, ct, 'u1|anthropic'), 'sk-ant-secret');
  assert.throws(() => decrypt(key, ct, 'u2|anthropic'), 'another user cannot decrypt it');
  assert.throws(() => decrypt(key, ct, 'u1|openai'), 'another provider cannot decrypt it');
  assert.throws(() => decrypt(deriveKey('a-different-app-secret', 'ai-key-encryption'), ct, 'u1|anthropic'), 'a changed APP_SECRET fails cleanly');
  const raw = Buffer.from(ct.slice(3), 'base64url'); raw[raw.length - 1] ^= 1;
  assert.throws(() => decrypt(key, `v1.${raw.toString('base64url')}`, 'u1|anthropic'), 'tampering is detected');
  assert.throws(() => decrypt(key, 'garbage', ''));
  // APP_SECRET: from the environment, else created once in the data folder.
  const warnings = [];
  const s1 = loadAppSecret({}, tmp, { warn: m => warnings.push(m) });
  assert.equal(loadAppSecret({}, tmp, { warn: () => {} }), s1, 'the generated secret is reused');
  assert.equal((fs.statSync(path.join(tmp, 'app-secret')).mode & 0o777), 0o600);
  assert.match(warnings[0], /APP_SECRET is not set/);
  assert.equal(loadAppSecret({ APP_SECRET: 'from-the-environment-123' }, tmp), 'from-the-environment-123');
}

console.log('4. PKCE matches the RFC 7636 test vector; signed cookies expire...');
{
  assert.equal(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const v = pkceVerifier();
  assert.match(v, /^[A-Za-z0-9_-]{43}$/, '32 random bytes, base64url');
  const k = deriveKey('another-long-secret', 'cookie-signing');
  const token = sign(k, { uid: 'u1', exp: 2000 });
  assert.deepEqual(verify(k, token, 1000), { uid: 'u1', exp: 2000 });
  assert.equal(verify(k, token, 3000), null, 'expired');
  assert.equal(verify(k, `${token.split('.')[0]}.AAAA`, 1000), null, 'bad signature');
  assert.equal(verify(deriveKey('x-other-secret-1234', 'cookie-signing'), token, 1000), null, 'other secret');
  assert.deepEqual(parseCookies('a=1; df_session=x%3Dy; bad'), { a: '1', df_session: 'x=y' });
  assert.match(cookie('df', 'v', { maxAge: 60, secure: true }), /HttpOnly; SameSite=Lax; Secure; Max-Age=60/);
  assert.equal(safeReturnPath('/?settings=ai'), '/?settings=ai');
  for (const bad of ['//evil.example', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)']) assert.equal(safeReturnPath(bad), '/', bad);
}

console.log('5. Model ids match across providers; prices come from OpenRouter, cached...');
{
  assert.equal(normaliseModelId('anthropic/Claude-Opus-4.5'), 'anthropic/claude-opus-4-5');
  assert.equal(normaliseModelId('claude-opus-4-5-20251101'), 'claude-opus-4-5');
  assert.equal(normaliseModelId('gpt-4o-2024-08-06'), 'gpt-4o');
  assert.equal(normaliseModelId('meta-llama/llama-3.3-70b:free'), 'meta-llama/llama-3-3-70b-free');
  assert.equal(normaliseModelId('mistral_large__latest'), 'mistral-large-latest');
  assert.deepEqual(candidateIds('anthropic', 'claude-opus-4-5-20251101'), ['anthropic/claude-opus-4-5']);
  assert.deepEqual(candidateIds('gemini', 'models/gemini-2.5-pro'), ['google/gemini-2-5-pro']);
  assert.deepEqual(candidateIds('openrouter', 'openai/gpt-4o'), ['openai/gpt-4o']);

  let calls = 0;
  let clock = 1_000_000;
  const catalog = { data: [
    { id: 'anthropic/claude-opus-4.5', name: 'Claude Opus 4.5', created: 300, context_length: 200000, pricing: { prompt: '0.000005', completion: '0.000025' } },
    { id: 'anthropic/claude-haiku-4.5', name: 'Claude Haiku 4.5', created: 200, context_length: 200000, pricing: { prompt: '0.000001', completion: '0.000005' } },
    { id: 'openai/gpt-4o', name: 'GPT-4o', created: 100, context_length: 128000, pricing: { prompt: '0.0000025', completion: '0.00001' } },
    { id: 'openai/gpt-5', name: 'GPT-5', created: 400, context_length: 400000, pricing: { prompt: '0.00000125', completion: '0.00001' } },
    { id: 'openrouter/auto', name: 'Auto', created: 999, pricing: { prompt: '-1', completion: '-1' } },
    { id: 'google/gemini-2.5-pro', name: 'Gemini 2.5 Pro', created: 250, context_length: 1048576, pricing: { prompt: '0.00000125', completion: '0.00001' } },
    { id: 'meta-llama/llama-3.3-70b-instruct:free', name: 'Llama free', created: 900, pricing: { prompt: '0', completion: '0' } }
  ] };
  const fetchImpl = async () => { calls++; return new Response(JSON.stringify(catalog), { status: 200 }); };
  const overridesFile = path.join(tmp, 'prices.json');
  fs.writeFileSync(overridesFile, JSON.stringify({ models: { 'openai/gpt-4o-mini': { input: 0.15, output: 0.6, contextWindow: 128000 } } }));
  const pricing = createPricing({ fetchImpl, overridesFile, now: () => clock });
  const opus = await pricing.priceFor('anthropic', 'claude-opus-4-5-20251101');
  assert.deepEqual(opus.price, { input: 5, output: 25 }, 'USD per token × 1e6');
  assert.equal(opus.contextWindow, 200000);
  assert.equal(opus.source, 'openrouter');
  assert.equal((await pricing.priceFor('openrouter', 'openai/gpt-4o')).price.input, 2.5);
  assert.equal((await pricing.priceFor('gemini', 'gemini-2.5-pro')).price.output, 10);
  assert.deepEqual((await pricing.priceFor('openai', 'gpt-4o-mini')).price, { input: 0.15, output: 0.6 }, 'override file wins');
  assert.equal((await pricing.priceFor('openai', 'gpt-4o-mini')).source, 'override');
  assert.deepEqual((await pricing.priceFor('ollama', 'llama3.2')).price, { input: 0, output: 0 }, 'Ollama is free');
  const auto = await pricing.priceFor('openrouter', 'openrouter/auto');
  assert.equal(auto.price, null, 'negative prices (varies) are ignored');
  assert.equal((await pricing.priceFor('openai', 'nope-model')).source, 'unknown');
  assert.equal(calls, 1, 'one catalog fetch, then the cache');
  clock += 6 * 3600 * 1000 + 1;
  await pricing.priceFor('anthropic', 'claude-opus-4-5');
  assert.equal(calls, 2, 'refreshed after 6 hours');
  const popular = await pricing.popularModels();
  assert.deepEqual(popular.map(p => p.model), ['anthropic/claude-opus-4.5', 'openai/gpt-5', 'google/gemini-2.5-pro'], 'newest priced model per vendor; free and "varies" ones skipped');
  assert.equal(costUSD({ input: 5, output: 25 }, 1000, 500), 0.0175);
  assert.equal(costUSD(null, 1, 1), null);
  // A failed refresh keeps working (empty) rather than throwing.
  const broken = createPricing({ fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal((await broken.priceFor('openai', 'gpt-4o')).source, 'unknown');
  assert.match(broken.lastError(), /offline/);
}

console.log('6. Tokens: o200k_base with chat overhead; exact counts fall back cleanly...');
{
  const enc = await loadEncoder();
  const hello = enc('Hello world, this is a test.');
  assert.equal(hello, 8, 'o200k_base');
  assert.equal(await tokenizerCount({ messages: [{ role: 'user', content: 'Hello world, this is a test.' }] }), hello + 4 + 3, '+4 per message, +3 for the reply');
  assert.equal(await tokenizerCount({ system: 'Be brief.', messages: [] }), enc('Be brief.') + 4 + 3);
  assert.ok(usesOpenAiTokenizer('openai', 'gpt-4o'));
  assert.ok(usesOpenAiTokenizer('openrouter', 'openai/gpt-5'));
  assert.ok(!usesOpenAiTokenizer('anthropic', 'claude-opus-5-5'));
  const input = { messages: [{ role: 'user', content: 'Count me' }] };
  assert.equal((await countInputTokens(input, { provider: 'anthropic', model: 'x' })).method, 'estimate');
  assert.equal((await countInputTokens(input, { provider: 'openai', model: 'gpt-4o' })).method, 'tokenizer');
  assert.deepEqual(await countInputTokens(input, { provider: 'anthropic', model: 'x' }, { exact: true, exactCounter: async () => 42 }), { inputTokens: 42, method: 'exact' });
  const failed = await countInputTokens(input, { provider: 'anthropic', model: 'x' }, { exact: true, exactCounter: async () => { throw new Error('401'); } });
  assert.equal(failed.method, 'estimate');
  assert.match(failed.note, /Exact count failed: 401/);
}

console.log('7. Key stores: file (0600, survives restart), SQLite, memory...');
{
  const rec = (userId, provider, extra = {}) => ({ userId, provider, ciphertext: `v1.${provider}`, baseUrl: null, source: 'pasted', updatedAt: '2026-12-16T00:00:00Z', ...extra });
  const file = path.join(tmp, 'store', 'ai-store.json');
  const a = createFileStore(file);
  await a.putKey(rec('u1', 'anthropic'));
  await a.putKey(rec('u1', 'openai_compatible', { baseUrl: 'http://localhost:1234/v1' }));
  await a.putKey(rec('u2', 'openai'));
  assert.equal(await a.addUsage('u1', '2026-12-16', 0.25), 0.25);
  assert.equal(await a.addUsage('u1', '2026-12-16', 0.5), 0.75);
  assert.equal((fs.statSync(file).mode & 0o777), 0o600, 'only the server user can read it');
  const b = createFileStore(file);
  assert.deepEqual((await b.listKeys('u1')).map(r => r.provider).sort(), ['anthropic', 'openai_compatible']);
  assert.equal((await b.getKey('u1', 'openai_compatible')).baseUrl, 'http://localhost:1234/v1');
  assert.equal(await b.getUsage('u1', '2026-12-16'), 0.75);
  assert.equal(await b.getKey('u2', 'anthropic'), null, 'users do not see each other\'s keys');
  assert.equal(await b.deleteKey('u1', 'anthropic'), true);
  assert.equal(await b.deleteKey('u1', 'anthropic'), false);
  assert.ok(!fs.readdirSync(path.dirname(file)).some(f => f.endsWith('.tmp')), 'no temp files left behind');

  const sqlite = await createSqliteStore(path.join(tmp, 'store', 'ai-store.sqlite'));
  if (sqlite) {
    await sqlite.putKey(rec('u1', 'anthropic'));
    await sqlite.putKey(rec('u1', 'anthropic', { ciphertext: 'v1.updated' }));
    assert.equal((await sqlite.getKey('u1', 'anthropic')).ciphertext, 'v1.updated', 'upsert');
    assert.equal(await sqlite.addUsage('u1', '2026-12-16', 0.1), 0.1);
    assert.ok(Math.abs(await sqlite.addUsage('u1', '2026-12-16', 0.2) - 0.3) < 1e-9, 'usage adds up');
    const snap = await sqlite.exportSnapshot();
    const copy = createFileStore(null);
    await copy.importSnapshot(snap);
    assert.equal((await copy.getKey('u1', 'anthropic')).ciphertext, 'v1.updated', 'snapshots move between backends');
    assert.equal(await sqlite.isEmpty(), false);
    console.log('   (SQLite store checked)');
  } else {
    console.log('   (node:sqlite not available here; SQLite store skipped)');
  }
  assert.equal((await createKeyStore({ env: { DF_AI_STORE: 'memory' }, dataDir: tmp })).kind, 'memory');
  assert.equal((await createKeyStore({ env: {}, dataDir: path.join(tmp, 'k') })).kind, 'file', 'the file store comes first');
  const warned = [];
  assert.equal((await createKeyStore({ env: { DF_AI_STORE: 'mongo' }, dataDir: path.join(tmp, 'k2'), warn: m => warned.push(m) })).kind, 'file');
  assert.match(warned[0], /not known/);
}

console.log('8. Google Drive copy: folder links parse, the upload is encrypted, restore works...');
{
  assert.equal(parseDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUv?usp=sharing'), '1AbCdEfGhIjKlMnOpQrStUv');
  assert.equal(parseDriveFolderId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv'), '1AbCdEfGhIjKlMnOpQrStUv');
  assert.equal(parseDriveFolderId('1AbCdEfGhIjKlMnOpQrStUv'), '1AbCdEfGhIjKlMnOpQrStUv');
  assert.equal(parseDriveFolderId('not a folder'), '');
  assert.equal(driveConfigFromEnv({}), null, 'off unless configured');
  assert.match(driveConfigFromEnv({ DF_AI_STORE_DRIVE_FOLDER: '1AbCdEfGhIjKlMnOpQrStUv' }).problem, /service account/);

  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const credentials = { client_email: 'df@test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const files = new Map();
  const seen = [];
  const fakeDrive = async (url, init = {}) => {
    const u = new URL(url);
    seen.push(`${init.method || 'GET'} ${u.hostname}${u.pathname}`);
    if (u.hostname === 'oauth2.googleapis.com') {
      const assertion = new URLSearchParams(init.body.toString()).get('assertion');
      const claims = JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url').toString());
      assert.equal(claims.iss, credentials.client_email);
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/drive');
      return Response.json({ access_token: 'ya29.test', expires_in: 3600 });
    }
    assert.equal(init.headers.authorization, 'Bearer ya29.test');
    if (u.pathname === '/drive/v3/files' && (init.method || 'GET') === 'GET') {
      assert.match(u.searchParams.get('q'), /'1AbCdEfGhIjKlMnOpQrStUv' in parents/);
      return Response.json({ files: files.size ? [{ id: 'f1' }] : [] });
    }
    if (u.pathname === '/upload/drive/v3/files' && init.method === 'POST') {
      assert.match(init.body, /"parents":\["1AbCdEfGhIjKlMnOpQrStUv"\]/);
      files.set('f1', init.body.split('\r\n').at(-3));
      return Response.json({ id: 'f1' });
    }
    if (u.pathname === '/upload/drive/v3/files/f1' && init.method === 'PATCH') { files.set('f1', init.body); return Response.json({ id: 'f1' }); }
    if (u.pathname === '/drive/v3/files/f1') return new Response(files.get('f1'));
    return new Response('not found', { status: 404 });
  };
  const encryptionKey = deriveKey('drive-test-secret-123', 'drive-backup');
  const backup = createDriveBackup({ folderId: '1AbCdEfGhIjKlMnOpQrStUv', credentials, encryptionKey, fetchImpl: fakeDrive });
  const store = createFileStore(null);
  const mirror = await mirrorStoreToDrive(store, backup, { delayMs: 5, log: () => {} });
  await store.putKey({ userId: 'u_secret_user', provider: 'anthropic', ciphertext: 'v1.abc', baseUrl: null, source: 'pasted', updatedAt: 'now' });
  await mirror.flush();
  const uploaded = files.get('f1');
  assert.match(uploaded, /^v1\./, 'the Drive copy is ciphertext');
  assert.ok(!uploaded.includes('u_secret_user') && !uploaded.includes('anthropic'), 'not even user ids or providers are readable');
  await store.addUsage('u_secret_user', '2026-12-16', 0.1);
  await mirror.flush();
  assert.ok(seen.includes('PATCH www.googleapis.com/upload/drive/v3/files/f1'), 'later changes update the same file');
  // A new, empty server restores from Drive on start.
  const fresh = createFileStore(null);
  await mirrorStoreToDrive(fresh, createDriveBackup({ folderId: '1AbCdEfGhIjKlMnOpQrStUv', credentials, encryptionKey, fetchImpl: fakeDrive }), { delayMs: 5, log: () => {} });
  assert.equal((await fresh.getKey('u_secret_user', 'anthropic')).ciphertext, 'v1.abc');
  assert.equal(await fresh.getUsage('u_secret_user', '2026-12-16'), 0.1);
  // A wrong APP_SECRET cannot read it.
  await assert.rejects(createDriveBackup({ folderId: '1AbCdEfGhIjKlMnOpQrStUv', credentials, encryptionKey: deriveKey('other-secret-abcdef', 'drive-backup'), fetchImpl: fakeDrive }).download());
}

console.log('9. Provider errors become next steps; every provider has an adapter...');
{
  const anthropic = getAdapter('anthropic');
  const e401 = friendlyError(anthropic, 401, JSON.stringify({ error: { message: 'invalid x-api-key' } }));
  assert.equal(e401.code, 'key_rejected');
  assert.match(e401.message, /rejected the key/);
  assert.deepEqual(e401.action, { label: 'Create a key', url: 'https://console.anthropic.com/settings/keys' });
  assert.equal(friendlyError(anthropic, 400, JSON.stringify({ error: { message: 'Your credit balance is too low' } })).code, 'no_credit');
  assert.equal(friendlyError(getAdapter('openai'), 429, JSON.stringify({ error: { message: 'You exceeded your current quota', code: 'insufficient_quota' } })).code, 'no_credit', 'OpenAI quota is about credit');
  assert.equal(friendlyError(getAdapter('openai'), 402, '{}').status, 402);
  const e404 = friendlyError(getAdapter('openai'), 404, '{}', { model: 'gpt-9' });
  assert.match(e404.message, /Model "gpt-9" was not found.*Pick one from the model list/);
  assert.equal(friendlyError(getAdapter('openai'), 429, '{}').code, 'rate_limited');
  assert.equal(friendlyError(getAdapter('gemini'), 400, JSON.stringify([{ error: { message: 'API key not valid. Please pass a valid API key.' } }])).code, 'key_rejected');
  const offline = networkError(getAdapter('ollama'), 'http://localhost:11434', new Error('ECONNREFUSED'));
  assert.match(offline.message, /Is the server running\?.*ollama serve/);
  for (const id of ['anthropic', 'openai', 'gemini', 'openrouter', 'ollama', 'openai_compatible', 'mistral', 'groq']) {
    assert.ok(ADAPTERS[id]?.chat && ADAPTERS[id]?.listModels, id);
  }
  assert.ok(getAdapter('anthropic').countTokens && getAdapter('gemini').countTokens, 'exact counters');
  assert.equal(providerId('custom'), 'openai_compatible');
  assert.equal(getAdapter('ollama').needsKey, false);
  const down = await detectOllama('http://127.0.0.1:9', globalThis.fetch, 500);
  assert.equal(down.running, false, 'not running is reported, not thrown');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('✓ AI connect unit checks passed');
