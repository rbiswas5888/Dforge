/**
 * DesignForge AI - Hosted AI providers & key gateway
 * Covers the provider catalog (Anthropic, OpenAI, Gemini and the
 * OpenAI-compatible vendors), the server gateway that attaches keys from
 * .env.local, the policy that keeps those keys from leaking, and that every
 * provider turns tool calls into design operations.
 */

import assert from 'node:assert';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { HOSTED_PROVIDERS, getHostedProvider, modelOptionsFor } from '../src/ai/provider_catalog.js';
import { chooseCredentials, handleLlmGateway, isSameOrigin, publicProviderStatus, resolveServerConfig } from '../src/ai/server/llm_gateway.js';
import { AnthropicProvider } from '../src/ai/providers/anthropic-provider.js';
import { OpenAIProvider } from '../src/ai/providers/openai-provider.js';
import { GeminiProvider } from '../src/ai/providers/gemini-provider.js';
import { DesignForgeAIService } from '../src/ai/service.js';
import { PRIVACY_MODES, PROVIDERS } from '../src/ai/types.js';
import { createInitialDocument } from '../src/engine/document.js';
import { CommandEngine } from '../src/engine/commands.js';

console.log('🧪 Starting hosted AI provider & gateway suite...\n');

console.log('1. The catalog lists Anthropic, OpenAI, Gemini, other providers and Ollama...');
{
  for (const id of ['anthropic', 'openai', 'gemini', 'mistral', 'groq', 'deepseek', 'xai', 'openrouter', 'together', 'openai_compatible', 'ollama']) {
    assert.ok(getHostedProvider(id), `catalog must include ${id}`);
  }
  for (const p of HOSTED_PROVIDERS.filter(p => !p.requiresEndpoint)) {
    // Model lists come live from each provider; only the default is named.
    assert.strictEqual(p.models, undefined, `${p.id} has no hard-coded model list`);
    assert.ok(p.defaultModel, `${p.id} has a default model`);
    assert.match(p.upstream, p.local ? /^http:\/\/localhost/ : /^https:\/\//, `${p.id} has an https upstream (local: localhost)`);
  }
  assert.ok(getHostedProvider('ollama').noKey && getHostedProvider('openai_compatible').noKey, 'local endpoints need no key');
  assert.strictEqual(getHostedProvider('anthropic').defaultModel, 'claude-opus-5-5');
  assert.strictEqual(modelOptionsFor('openai', 'my-fine-tune')[0].id, 'my-fine-tune', 'a saved custom model stays selectable');
  const ids = new Set(HOSTED_PROVIDERS.map(p => p.env));
  assert.strictEqual(ids.size, HOSTED_PROVIDERS.length, 'each provider has its own env prefix');
}
console.log('   ✓ 11 providers, each with a default model and an env prefix.\n');

console.log('2. Keys and endpoints are never committed and never sent to the browser...');
{
  const ignored = (file) => {
    try { execFileSync('git', ['check-ignore', '-q', file]); return true; } catch { return false; }
  };
  for (const file of ['.env', '.env.local', '.env.production']) assert.ok(ignored(file), `${file} must be gitignored`);
  assert.ok(!ignored('.env.example'), '.env.example (no secrets) stays committed as the template');
  const tracked = execFileSync('git', ['ls-files', '.env', '.env.local']).toString().trim();
  assert.strictEqual(tracked, '', 'no env file with secrets is tracked');

  const env = { ANTHROPIC_API_KEY: 'sk-ant-secret', OPENAI_BASE_URL: 'https://gw.corp.example/v1', GOOGLE_API_KEY: 'AIza-secret', OPENAI_MODEL: 'gpt-4.1' };
  const status = publicProviderStatus(env);
  const json = JSON.stringify(status);
  assert.ok(!json.includes('secret') && !json.includes('corp.example'), 'status exposes no key or endpoint values');
  assert.deepStrictEqual(status.anthropic, { serverKey: true, serverEndpoint: false, defaultModel: 'claude-opus-5-5' });
  assert.strictEqual(status.openai.serverEndpoint, true);
  assert.strictEqual(status.openai.defaultModel, 'gpt-4.1');
  assert.strictEqual(status.gemini.serverKey, true, 'GOOGLE_API_KEY is accepted for Gemini');
  assert.strictEqual(resolveServerConfig(getHostedProvider('gemini'), env).apiKey, 'AIza-secret');
}
console.log('   ✓ .env files are gitignored; the browser only learns "key is set".\n');

console.log('3. The built-in server key is attached only for local callers and the configured upstream...');
{
  const provider = getHostedProvider('openai');
  const env = { OPENAI_API_KEY: 'sk-server' };
  const local = { provider, env, remoteAddress: '127.0.0.1', host: 'localhost:3011', headers: {} };
  assert.strictEqual(chooseCredentials(local).apiKey, 'sk-server');
  assert.strictEqual(chooseCredentials(local).source, 'builtin');
  assert.strictEqual(chooseCredentials(local).upstream, 'https://api.openai.com/v1');
  assert.strictEqual(chooseCredentials({ ...local, remoteAddress: '192.168.1.9' }).apiKey, '', 'other machines do not get the server key');
  assert.strictEqual(chooseCredentials({ ...local, host: 'rebind.evil.example:3011' }).apiKey, '', 'DNS-rebinding Host is refused');
  assert.strictEqual(chooseCredentials({ ...local, env: { ...env, DF_ALLOW_REMOTE_SERVER_KEYS: '1' }, remoteAddress: '192.168.1.9' }).apiKey, '', 'the old LAN opt-in is gone: remote users sign in instead');
  // Keys and endpoints from the browser are ignored: user keys live encrypted on the server.
  const spoofed = chooseCredentials({ ...local, headers: { 'x-df-upstream': 'https://evil.example/v1', 'x-df-api-key': 'user-key' } });
  assert.deepStrictEqual([spoofed.apiKey, spoofed.upstream, spoofed.source], ['sk-server', 'https://api.openai.com/v1', 'builtin'], 'browser headers cannot redirect the key');
  const custom = chooseCredentials({ ...local, provider: getHostedProvider('openai_compatible'), env: {} });
  assert.strictEqual(custom.status, 400, 'custom provider without an endpoint explains what to set');
  assert.match(custom.error, /OPENAI_COMPATIBLE_BASE_URL/);
}
console.log('   ✓ Key policy holds for remote callers, DNS rebinding and endpoint overrides.\n');

// --- A live gateway on an ephemeral port with a fake upstream ---------------
const upstreamCalls = [];
const fakeFetch = async (url, init = {}) => {
  upstreamCalls.push({ url, init });
  const isModels = /\/models(\?|$)/.test(url);
  const data = url.includes('generativelanguage')
    ? (isModels ? { models: [{ name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] }] }
      : { candidates: [{ content: { parts: [{ text: 'ok' }, { functionCall: { name: 'CreateNode', args: { type: 'frame', name: 'Screen' } } }] } }] })
    : (isModels ? { data: [{ id: 'gpt-4o' }, { id: 'mistral-large-latest' }] }
      : { usage: { prompt_tokens: 1200, completion_tokens: 80 }, choices: [{ message: { content: 'Added a screen.', tool_calls: [{ function: { name: 'CreateNode', arguments: JSON.stringify({ type: 'frame', name: 'Screen' }) } }] } }] });
  return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
};
const anthropicCalls = [];
const fakeAnthropic = ({ apiKey, baseURL }) => ({
  models: {
    list: async function* () {
      anthropicCalls.push({ kind: 'models', apiKey, baseURL });
      yield { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' };
      yield { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' };
    }
  },
  messages: {
    create: async (params) => {
      anthropicCalls.push({ kind: 'messages', apiKey, baseURL, params });
      return { model: params.model, stop_reason: 'tool_use', content: [{ type: 'text', text: 'Built the screen.' }, { type: 'tool_use', id: 't1', name: 'InsertComponent', input: { componentRef: 'mui/button', label: 'Save' } }] };
    }
  },
  beta: {
    messages: {
      create: async (params) => {
        anthropicCalls.push({ kind: 'beta', apiKey, baseURL, params });
        return { model: params.model, stop_reason: 'end_turn', content: [{ type: 'tool_use', id: 't1', name: 'CreateNode', input: { type: 'frame', name: 'Hero' } }] };
      }
    }
  }
});
const serverEnv = { ANTHROPIC_API_KEY: 'sk-ant-server', OPENAI_API_KEY: 'sk-openai-server', GEMINI_API_KEY: 'AIza-server' };
// Stands in for Settings › AI: Mistral uses the signed-in user's saved key.
const resolveCredentials = async (req, provider) => provider.id === 'mistral'
  ? { apiKey: 'user-mistral', upstream: provider.upstream, source: 'user' }
  : chooseCredentials({ provider, env: serverEnv, remoteAddress: req.socket.remoteAddress, host: req.headers.host });
const usageSeen = [];
const onUsage = async ({ provider, creds, usage }) => { usageSeen.push({ provider: provider.id, source: creds.source, usage }); return { costUSD: 0.0123 }; };
const server = http.createServer(async (req, res) => {
  const handled = await handleLlmGateway(req, res, { env: serverEnv, fetchImpl: fakeFetch, anthropicFactory: fakeAnthropic, resolveCredentials, onUsage });
  if (!handled) { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://localhost:${server.address().port}`;
// Providers use relative gateway URLs, as in the browser.
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => realFetch(String(url).startsWith('/') ? base + url : url, init);

console.log('4. Gateway relays OpenAI-compatible and Gemini calls with the server key...');
{
  const openai = new OpenAIProvider();
  const plan = await openai.generate('Add a screen', {}, {});
  assert.strictEqual(plan.operations.length, 1);
  assert.strictEqual(plan.operations[0].type, 'CreateNode');
  const call = upstreamCalls.at(-1);
  assert.strictEqual(call.url, 'https://api.openai.com/v1/chat/completions');
  assert.strictEqual(call.init.headers.authorization, 'Bearer sk-openai-server', 'server key attached upstream');
  assert.deepStrictEqual(openai.lastUsage && [openai.lastUsage.inputTokens, openai.lastUsage.outputTokens, openai.lastUsage.costUSD, openai.lastUsage.keySource], [1200, 80, 0.0123, 'builtin'], 'usage and cost reach the browser in x-df headers');
  assert.deepStrictEqual(usageSeen.at(-1), { provider: 'openai', source: 'builtin', usage: { inputTokens: 1200, outputTokens: 80 } });
  assert.deepStrictEqual(await openai.listModels(), ['gpt-4o', 'mistral-large-latest']);

  const mistral = new OpenAIProvider({ name: 'mistral' });
  await mistral.generate('Add a screen', {}, {});
  assert.strictEqual(upstreamCalls.at(-1).url, 'https://api.mistral.ai/v1/chat/completions');
  assert.strictEqual(upstreamCalls.at(-1).init.headers.authorization, 'Bearer user-mistral', 'the user\'s saved key comes from the server store');
  assert.strictEqual(JSON.parse(upstreamCalls.at(-1).init.body).model, 'mistral-large-latest');

  const groq = new OpenAIProvider({ name: 'groq' });
  await assert.rejects(groq.generate('x', {}, {}), /No API key for Groq.*GROQ_API_KEY/s, 'missing key explains how to configure it');

  const o3 = new OpenAIProvider({ model: 'o3' });
  await o3.generate('x', {}, {});
  assert.ok(!('temperature' in JSON.parse(upstreamCalls.at(-1).init.body)), 'reasoning models get no temperature');

  const gemini = new GeminiProvider({ model: 'gemini-2.5-pro' });
  const gPlan = await gemini.generate('Add a screen', {}, {});
  assert.strictEqual(gPlan.operations[0].type, 'CreateNode');
  const gCall = upstreamCalls.at(-1);
  assert.strictEqual(gCall.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent');
  assert.strictEqual(gCall.init.headers['x-goog-api-key'], 'AIza-server');
  assert.ok(!gCall.url.includes('key='), 'Gemini keys never travel in the URL');
  assert.deepStrictEqual(await gemini.listModels(), ['gemini-2.5-pro'], 'only generateContent models are listed');
}
console.log('   ✓ OpenAI, Mistral, Groq, Gemini route through the gateway.\n');

console.log('5. Anthropic goes through the SDK on the server, with refusal fallback...');
{
  const claude = new AnthropicProvider();
  assert.strictEqual(claude.model, 'claude-opus-5-5');
  const plan = await claude.generate('Add a hero', { page: 'Home' }, { designSystemBrief: 'DESIGN SYSTEMS: mui/button', tools: [{ name: 'CreateNode', description: 'Create', parameters: { type: 'object', properties: {} } }] });
  assert.deepStrictEqual(plan.operations, [{ type: 'CreateNode', node: { type: 'frame', name: 'Hero' } }]);
  const sent = anthropicCalls.at(-1);
  assert.strictEqual(sent.kind, 'beta', 'Opus 5.5 uses server-side fallbacks');
  assert.deepStrictEqual([sent.params.betas, sent.params.fallbacks], [['server-side-fallback-2026-07-01'], 'default']);
  assert.strictEqual(sent.apiKey, 'sk-ant-server');
  assert.strictEqual(sent.baseURL, undefined, 'official API by default');
  assert.strictEqual(sent.params.max_tokens, 16000);
  assert.strictEqual(sent.params.tools[0].input_schema.type, 'object', 'tools use input_schema');
  assert.ok(sent.params.system[0].text.includes('DESIGN SYSTEMS: mui/button'), 'design-system brief reaches Claude');
  assert.deepStrictEqual(sent.params.system[0].cache_control, { type: 'ephemeral' }, 'instructions + brief are cached');
  assert.ok(sent.params.system[1].text.includes('Home'), 'canvas context sent separately');

  const haiku = new AnthropicProvider({ model: 'claude-haiku-5-5' });
  const hPlan = await haiku.generate('Add a button', {}, {});
  assert.deepStrictEqual(hPlan.operations[0], { type: 'InsertComponent', componentRef: 'mui/button', label: 'Save' });
  assert.strictEqual(hPlan.explanation, 'Built the screen.');
  assert.strictEqual(anthropicCalls.at(-1).kind, 'messages', 'models without fallback support use the plain call');
  assert.strictEqual(anthropicCalls.at(-1).apiKey, 'sk-ant-server');
  assert.deepStrictEqual(await claude.listModels(), ['claude-opus-5-5', 'claude-haiku-5-5']);
  assert.ok((await claude.testConnection()).success);
}
console.log('   ✓ Claude receives tools, the brief and the server key; tool_use becomes operations.\n');

console.log('5b. The real Anthropic SDK reaches a configured ANTHROPIC_BASE_URL...');
{
  const seen = [];
  const fakeApi = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, key: req.headers['x-api-key'], body: body ? JSON.parse(body) : null });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url.startsWith('/v1/models')) {
        res.end(JSON.stringify({ data: [{ type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: 'claude-opus-5-5', last_id: 'claude-opus-5-5' }));
      } else {
        res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'tool_use', id: 'tu_1', name: 'CreateNode', input: { type: 'frame', name: 'Pricing' } }] }));
      }
    });
  });
  await new Promise(resolve => fakeApi.listen(0, '127.0.0.1', resolve));
  const sdkEnv = { ANTHROPIC_API_KEY: 'sk-ant-real-sdk', ANTHROPIC_BASE_URL: `http://127.0.0.1:${fakeApi.address().port}` };
  const gw = http.createServer(async (req, res) => { await handleLlmGateway(req, res, { env: sdkEnv }); });
  await new Promise(resolve => gw.listen(0, '127.0.0.1', resolve));
  const gwBase = `http://localhost:${gw.address().port}`;
  const claude = new AnthropicProvider({ gateway: `${gwBase}/api/llm/anthropic` });
  const plan = await claude.generate('Add pricing', {}, {});
  assert.deepStrictEqual(plan.operations, [{ type: 'CreateNode', node: { type: 'frame', name: 'Pricing' } }]);
  const msg = seen.find(r => r.url.startsWith('/v1/messages'));
  assert.ok(msg, 'SDK called POST /v1/messages');
  const sentKey = msg.key || String(msg.headers.authorization || '').replace(/^Bearer /, '');
  assert.strictEqual(sentKey, 'sk-ant-real-sdk', 'SDK sent the server key from .env.local');
  assert.strictEqual(msg.body.model, 'claude-opus-5-5');
  assert.ok(!('fallbacks' in msg.body), 'no fallback parameter for a non-official base URL');
  assert.deepStrictEqual(await claude.listModels(), ['claude-opus-5-5']);
  gw.close();
  fakeApi.close();
}
console.log('   ✓ Messages and Models API calls work through the real SDK.\n');

console.log('6. Cross-origin pages cannot use the gateway...');
{
  assert.ok(isSameOrigin({ host: 'localhost:3001' }));
  assert.ok(!isSameOrigin({ host: 'localhost:3001', origin: 'null' }));
  assert.ok(!isSameOrigin({ host: 'localhost:3001', 'sec-fetch-site': 'cross-site' }));
  const res = await realFetch(`${base}/api/llm/openai/models`, { headers: { origin: 'https://evil.example' } });
  assert.strictEqual(res.status, 403);
  const unknown = await realFetch(`${base}/api/llm/nope/models`);
  assert.strictEqual(unknown.status, 404);
}
console.log('   ✓ Same-origin only.\n');

console.log('7. The AI service registers every provider and honours server keys...');
{
  const doc = createInitialDocument('Providers');
  const service = new DesignForgeAIService(doc, new CommandEngine(doc));
  for (const entry of HOSTED_PROVIDERS) assert.ok(service.providers.get(entry.id), `${entry.id} registered`);
  assert.strictEqual(service.providers.get('mistral').label, 'Mistral AI');

  service.applyServerProviderStatus(publicProviderStatus({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'claude-sonnet-5-5' }));
  assert.strictEqual(service.providers.get('anthropic').isConfigured, true);
  assert.strictEqual(service.providers.get('anthropic').model, 'claude-sonnet-5-5', 'ANTHROPIC_MODEL sets the default model');
  assert.strictEqual(service.providers.get('openai').isConfigured, false);

  assert.strictEqual(service.getProvider(PROVIDERS.AUTO).name, 'anthropic', 'auto picks a configured provider');
  for (const id of ['dfux', 'local']) assert.strictEqual(service.providers.get(id), undefined, `${id} is gone`);
  assert.ok(service.providers.get('ollama'), 'Ollama is back as a local, no-key provider');

  // End-to-end: Claude through the gateway produces a validated plan using the design systems.
  service.setPrivacyMode(PRIVACY_MODES.ALLOW_HOSTED);
  service.setActiveProvider('anthropic');
  const { plan } = await service.plan('Create a login screen');
  assert.ok(plan.operations.length >= 1);
  assert.ok(anthropicCalls.at(-1).params.system[0].text.includes('DESIGN SYSTEMS'), 'service passes the design-system brief to Claude');
}
console.log('   ✓ All providers wired into the AI service.\n');

console.log('8. Provider errors read as plain sentences (billing, key, limits)...');
{
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const { explainProviderError } = await import('../src/ai/types.js');
  const body = { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' }, request_id: 'req_test' };
  const broke = () => ({
    models: { list: async function* () { yield { id: 'claude-opus-5-5' }; } },
    messages: { create: async () => { throw Anthropic.APIError.generate(400, body, undefined, new Headers()); } },
    beta: { messages: { create: async () => { throw Anthropic.APIError.generate(400, body, undefined, new Headers()); } } }
  });
  const poor = http.createServer(async (req, res) => {
    if (!(await handleLlmGateway(req, res, { env: serverEnv, anthropicFactory: broke }))) { res.writeHead(404); res.end(); }
  });
  await new Promise(r => poor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${poor.address().port}/api/llm/anthropic`;
  const claude = new AnthropicProvider({ gateway: base });
  // Listing models needs no credit, so the test passes but says generating may not.
  const test = await claude.testConnection();
  assert.ok(test.success && /needs credit/.test(test.message), test.message);
  const err = await claude.generate('Add a hero', {}, {}).then(() => null, e => e);
  poor.close();
  assert.strictEqual(err?.name, 'ProviderError');
  assert.strictEqual(err.kind, 'billing');
  assert.ok(/no credit left/.test(err.message) && !err.message.includes('{'), err.message);
  assert.ok(err.rawMessage.startsWith('Your credit balance is too low'), 'gateway passes Anthropic\'s sentence, not "400 {json}"');
  // The SDK's raw "400 {json}" form and other vendors' shapes are recognised too.
  assert.strictEqual(explainProviderError(`400 ${JSON.stringify(body)}`, 'anthropic').kind, 'billing');
  assert.strictEqual(explainProviderError('{"error":{"message":"You exceeded your current quota","code":"insufficient_quota"}}', 'openai', 429).kind, 'billing');
  assert.strictEqual(explainProviderError('Invalid API key', 'gemini', 401).kind, 'auth');
  assert.strictEqual(explainProviderError('Overloaded', 'anthropic', 529).kind, 'overloaded');
  assert.strictEqual(explainProviderError('slow down', 'groq', 429).message.startsWith('Groq is limiting'), true);
  assert.strictEqual(explainProviderError('No API key for Groq. Add GROQ_API_KEY to .env.local.', 'groq', 401).kind, 'setup');
}
console.log('   ✓ Billing, key, rate-limit and outage errors are explained; raw text kept for details.\n');

globalThis.fetch = realFetch;
server.close();
console.log('🎉 ALL HOSTED AI PROVIDER & GATEWAY CHECKS PASSED!');
