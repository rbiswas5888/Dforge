// @ts-check
/**
 * AI connections on the server: every AI call goes through here, with keys
 * that never reach the browser.
 *
 *   GET    /api/ai/status                       sign-in, each provider's status, built-in limit
 *   GET    /api/ai/models?provider=…            live model list for the caller's key
 *   POST   /api/ai/keys                         clean, check, test and save a pasted key
 *   POST   /api/ai/keys/test   { provider }     test the saved key again
 *   DELETE /api/ai/keys?provider=…              remove a saved key
 *   POST   /api/ai/chat                         { provider, model, system?, messages[], maxTokens?, temperature? }
 *   POST   /api/ai/tokens                       token and cost calculator
 *   GET    /api/ai/popular-models               newest model of each major vendor (OpenRouter catalog)
 *   GET    /api/auth/openrouter/start           "Connect with OpenRouter" (OAuth PKCE)
 *   GET    /api/auth/openrouter/callback
 *   GET    /api/auth/link/:google|github/start  "Sign in with Google" (Gemini), "Sign in with GitHub" (GitHub Models)
 *   GET    /api/auth/link/:id/callback          (account_links.js)
 *
 * Which key a request uses: the user's own saved key → the server's built-in
 * key (<PROVIDER>_API_KEY, within BUILTIN_DAILY_LIMIT_USD per user per day)
 * → no key (Ollama, keyless custom servers) → a "connect an account" error.
 */
import dns from 'node:dns';
import { cleanKey, keyMismatch, maskKey } from './key_tools.js';
import { encrypt, decrypt, sign, verify, cookie, appendCookie, parseCookies, pkceChallenge, pkceVerifier } from './secrets.js';
import { AiError, ADAPTERS, getAdapter, providerId, detectOllama, ollamaRoot } from './adapters.js';
import { costUSD } from './pricing.js';
import { countInputTokens, tokenizerCount, usesOpenAiTokenizer } from './tokens.js';
import { getHostedProvider, providerEnvNames } from '../provider_catalog.js';
import { isSameOrigin } from './llm_gateway.js';
import { isPrivateAddress } from '../../engine/importer/snapshot_proxy.js';
import { appUrl } from './identity.js';
import { createAccountLinks, parseLinkToken, linkForProvider } from './account_links.js';

const MAX_BODY = 4 * 1024 * 1024;
const OR_COOKIE = 'df_or_pkce';
/** Used to keep the built-in limit honest when a model's price is unknown. */
const FALLBACK_PRICE = { input: 10, output: 30 };
const STATUS_ORDER = ['anthropic', 'openai', 'gemini', 'github', 'openrouter', 'ollama', 'openai_compatible'];
const on = v => /^(1|on|true|yes)$/i.test(String(v || '').trim());

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

function send(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sendError(res, err) {
  if (err instanceof AiError) return send(res, err.status, err.toJSON());
  return send(res, 500, { error: /** @type {Error} */ (err).message || 'Unexpected error', code: 'error' });
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new AiError('The request is too large (4 MB at most).', { status: 413, code: 'too_large' });
    chunks.push(chunk);
  }
  try {
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
  } catch {
    throw new AiError('The request body must be JSON.', { status: 400, code: 'bad_json' });
  }
}

/** @param {unknown} value @returns {{ role: 'user'|'assistant', content: string }[]} */
function parseMessages(value, { required = true } = {}) {
  if (!Array.isArray(value) || (required && !value.length)) throw new AiError('messages must be a non-empty array of { role, content }.', { code: 'bad_request' });
  return value.slice(0, 500).map((m, i) => {
    const role = m?.role === 'assistant' ? 'assistant' : m?.role === 'user' ? 'user' : null;
    if (!role || typeof m.content !== 'string') throw new AiError(`messages[${i}] needs role "user" or "assistant" and text content.`, { code: 'bad_request' });
    return { role, content: m.content };
  });
}

const clampInt = (v, min, max, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/**
 * @param {{
 *   env?: Record<string, string|undefined>,
 *   store: import('./key_store.js').KeyStore,
 *   identity: ReturnType<typeof import('./identity.js').createIdentity>,
 *   pricing: ReturnType<typeof import('./pricing.js').createPricing>,
 *   encryptionKey: Buffer, signingKey: Buffer,
 *   fetchImpl?: typeof fetch,
 *   openRouterUrls?: { auth: string, keys: string },
 *   lookup?: (host: string) => Promise<string[]>
 * }} options
 */
export function createAiApi({
  env = process.env, store, identity, pricing, encryptionKey, signingKey, fetchImpl = globalThis.fetch,
  openRouterUrls = { auth: 'https://openrouter.ai/auth', keys: 'https://openrouter.ai/api/v1/auth/keys' },
  lookup = async host => (await dns.promises.lookup(host, { all: true })).map(a => a.address)
}) {
  const limitUSD = (() => {
    const n = Number(env.BUILTIN_DAILY_LIMIT_USD);
    return env.BUILTIN_DAILY_LIMIT_USD === undefined || env.BUILTIN_DAILY_LIMIT_USD === '' || !Number.isFinite(n) ? 1 : Math.max(0, n);
  })();
  /** @type {{ at: number, value: Awaited<ReturnType<typeof detectOllama>> } | null} */
  let ollamaCache = null;
  const links = createAccountLinks({ env, store, identity, encryptionKey, signingKey, fetchImpl });

  const aad = (userId, provider) => `${userId}|${provider}`;

  /** The server's own key and base URL for a provider. */
  function builtin(id) {
    if (id === 'ollama') return { key: '', baseUrl: String(env.OLLAMA_URL || env.OLLAMA_BASE_URL || '').trim() };
    const entry = getHostedProvider(id);
    if (!entry) return { key: '', baseUrl: '' };
    const names = providerEnvNames(entry);
    const first = list => list.map(n => String(env[n] || '').trim()).find(Boolean) || '';
    return { key: first(names.apiKey), baseUrl: first(names.baseUrl) };
  }

  /** The default model: <PROVIDER>_MODEL, then DEFAULT_MODEL when it suits the provider, then the catalog's. */
  function defaultModel(id) {
    const entry = getHostedProvider(id);
    const own = entry ? providerEnvNames(entry).model.map(n => String(env[n] || '').trim()).find(Boolean) : String(env.OLLAMA_MODEL || '').trim();
    return own || String(env.DEFAULT_MODEL || '').trim() || entry?.defaultModel || '';
  }

  /** Refuses base URLs that are not http(s), or that point into private networks (for remote users). */
  async function checkBaseUrl(raw, user) {
    const text = String(raw || '').trim().replace(/\/+$/, '');
    if (!text) return '';
    let url;
    try { url = new URL(text); } catch { throw new AiError('The base URL must look like https://host/v1.', { code: 'bad_base_url' }); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new AiError('The base URL must start with http:// or https://.', { code: 'bad_base_url' });
    if (url.username || url.password) throw new AiError('Put credentials in the key field, not in the base URL.', { code: 'bad_base_url' });
    if (user.source !== 'local' && !on(env.DF_AI_ALLOW_PRIVATE_URLS)) {
      let addresses = [];
      try { addresses = await lookup(url.hostname.replace(/^\[|\]$/g, '')); } catch { throw new AiError(`Can't find the server "${url.hostname}".`, { code: 'bad_base_url' }); }
      if (!addresses.length || addresses.some(isPrivateAddress)) {
        throw new AiError('That base URL points into a private network, which this server does not reach for signed-in users (DF_AI_ALLOW_PRIVATE_URLS).', { status: 403, code: 'private_url' });
      }
    }
    return url.href.replace(/\/+$/, '');
  }

  /**
   * The key and base URL a user's request for a provider uses.
   * @param {import('./identity.js').AppUser} user
   * @param {string} id
   */
  async function credentials(user, id) {
    const adapter = getAdapter(id);
    if (!adapter) throw new AiError(`Unknown AI provider "${id}".`, { status: 404, code: 'unknown_provider' });
    const server = builtin(adapter.id);
    const fallbackBase = server.baseUrl || adapter.defaultBaseUrl;
    const record = await store.getKey(user.id, adapter.id);
    let reenter = false;
    if (record) {
      let key = null;
      try {
        key = decrypt(encryptionKey, record.ciphertext, aad(user.id, adapter.id));
      } catch {
        reenter = true;
      }
      if (key !== null) {
        // A vendor sign-in (Google, GitHub) is stored as a token, refreshed here when it is about to expire.
        const token = parseLinkToken(key);
        if (token) {
          try {
            key = await links.accessToken(user.id, token);
          } catch (err) {
            const e = /** @type {any} */ (err);
            throw new AiError(e.message, { status: 401, code: e.code || 'link_expired', provider: adapter.id, action: { label: 'Open AI settings', url: '/?settings=ai' } });
          }
        }
        return { adapter, key, baseUrl: record.baseUrl || fallbackBase, configuredBaseUrl: record.baseUrl || server.baseUrl, source: /** @type {const} */ ('user') };
      }
    }
    if (server.key && limitUSD > 0) return { adapter, key: server.key, baseUrl: fallbackBase, configuredBaseUrl: server.baseUrl, source: /** @type {const} */ ('builtin') };
    if (!adapter.needsKey && !reenter) {
      if (!fallbackBase) throw new AiError(`${adapter.label} needs a base URL. Add it in Settings › AI.`, { status: 400, code: 'needs_base_url', provider: adapter.id });
      return { adapter, key: '', baseUrl: fallbackBase, configuredBaseUrl: record?.baseUrl || server.baseUrl, source: /** @type {const} */ ('none') };
    }
    if (reenter) throw new AiError(`Your saved ${adapter.label} key can no longer be read (the server's APP_SECRET changed). Re-enter the key in Settings › AI.`, { status: 401, code: 'reenter_key', provider: adapter.id });
    throw new AiError(`Connect a ${adapter.label} account in Settings › AI to use it${adapter.id === 'openrouter' ? ' ("Connect with OpenRouter" needs no key)' : ''}.`, { status: 401, code: 'connect_account', provider: adapter.id, action: { label: 'Open AI settings', url: '/?settings=ai' } });
  }

  async function spentToday(user) { return store.getUsage(user.id, today()); }

  async function checkBudget(user, source) {
    if (source !== 'builtin') return;
    const spent = await spentToday(user);
    if (spent >= limitUSD) {
      throw new AiError(`You have used today's built-in AI allowance ($${limitUSD.toFixed(2)}). Connect your own account in Settings › AI to keep going, or try again tomorrow.`,
        { status: 402, code: 'builtin_limit', action: { label: 'Connect an account', url: '/?settings=ai' } });
    }
  }

  /**
   * Prices a call and counts built-in spend. Shared with the /api/llm gateway.
   * @returns {Promise<{ costUSD: number|null, priceSource: string }>}
   */
  async function recordUsage(user, id, model, usage, source) {
    const info = await pricing.priceFor(providerId(id), model).catch(() => ({ price: null, source: 'unknown' }));
    const cost = costUSD(info.price, usage.inputTokens, usage.outputTokens);
    if (source === 'builtin' && user) await store.addUsage(user.id, today(), cost ?? /** @type {number} */ (costUSD(FALLBACK_PRICE, usage.inputTokens, usage.outputTokens)));
    return { costUSD: cost, priceSource: info.source };
  }

  function requireUser(req) {
    const user = identity.resolveUser(req);
    if (!user) {
      const d = identity.describe(req);
      throw new AiError(d.message || 'Sign in to use AI.', { status: 401, code: 'sign_in_required', action: d.loginUrl ? { label: 'Sign in', url: `${d.loginUrl}?return=${encodeURIComponent('/?settings=ai')}` } : null });
    }
    return user;
  }

  async function ollamaStatus(baseUrl) {
    if (ollamaCache && Date.now() - ollamaCache.at < 10000 && ollamaCache.value.baseUrl === ollamaRoot(baseUrl)) return ollamaCache.value;
    const value = await detectOllama(baseUrl, fetchImpl);
    ollamaCache = { at: Date.now(), value };
    return value;
  }

  /**
   * Credentials for the /api/llm gateway (the AI designer's tool calls): the
   * same key order and daily limit as /api/ai/chat, with the gateway's URL shape.
   */
  async function gatewayCredentials(req, provider) {
    try {
      const user = requireUser(req);
      const creds = await credentials(user, provider.id);
      await checkBudget(user, creds.source);
      const configured = String(creds.configuredBaseUrl || '').replace(/\/+$/, '');
      let upstream = provider.upstream;
      if (configured) {
        if (provider.id === 'gemini') upstream = `${configured.replace(/\/v1(beta)?$/, '')}/v1beta`;
        else if (provider.id === 'ollama') upstream = `${ollamaRoot(configured)}/v1`;
        else if (provider.id === 'anthropic') upstream = configured.replace(/\/v1$/, '');
        else upstream = configured;
      }
      if (!upstream) throw new AiError(`${provider.label} needs a base URL. Add it in Settings › AI.`, { code: 'needs_base_url', provider: provider.id });
      return { apiKey: creds.key, upstream: upstream.replace(/\/+$/, ''), source: creds.source, user };
    } catch (err) {
      if (err instanceof AiError) return { apiKey: '', upstream: '', source: 'none', error: err.message, status: err.status, code: err.code, action: err.action || undefined };
      throw err;
    }
  }

  /** Gateway usage hook: prices the reply and counts built-in spend. */
  async function gatewayUsage({ provider, creds, model, usage }) {
    return recordUsage(creds.user || null, provider.id, model, usage, creds.source);
  }

  // ------------------------------------------------------------------ routes

  async function status(req) {
    const auth = identity.describe(req);
    const user = identity.resolveUser(req);
    const records = user ? new Map((await store.listKeys(user.id)).map(r => [r.provider, r])) : new Map();
    const ids = [...STATUS_ORDER, ...Object.keys(ADAPTERS).filter(id => !STATUS_ORDER.includes(id))];
    const providers = await Promise.all(ids.map(async id => {
      const adapter = ADAPTERS[id];
      const server = builtin(id);
      const record = records.get(id);
      const link = linkForProvider(id);
      const base = { id, label: adapter.label, needsKey: adapter.needsKey, keyUrl: adapter.keyUrl || null, defaultModel: defaultModel(id), oauth: id === 'openrouter', signIn: link ? link.id : null, usesBaseUrl: id === 'ollama' || id === 'openai_compatible' };
      if (record) {
        try {
          const key = decrypt(encryptionKey, record.ciphertext, aad(user.id, id));
          const token = parseLinkToken(key);
          const masked = token ? `signed in with ${token.link === 'google' ? 'Google' : token.link === 'github' ? 'GitHub' : token.link}` : key ? maskKey(key) : null;
          return { ...base, status: 'connected', masked, source: record.source, baseUrl: record.baseUrl || null, updatedAt: record.updatedAt };
        } catch {
          return { ...base, status: 'reenter', source: record.source, updatedAt: record.updatedAt };
        }
      }
      if (id === 'ollama') {
        const o = await ollamaStatus(server.baseUrl || adapter.defaultBaseUrl);
        return { ...base, status: o.running ? 'running' : 'not_running', baseUrl: o.baseUrl, models: o.models.length, installUrl: 'https://ollama.com/download' };
      }
      if (server.key && limitUSD > 0) return { ...base, status: 'builtin' };
      if (!adapter.needsKey && server.baseUrl) return { ...base, status: 'builtin' };
      return { ...base, status: 'not_connected' };
    }));
    return {
      auth, signedIn: Boolean(user), providers, signIns: links.describe(),
      builtin: { limitUSD, spentTodayUSD: user ? await spentToday(user) : 0 },
      defaultModel: String(env.DEFAULT_MODEL || '').trim() || null
    };
  }

  async function models(req, url) {
    const user = requireUser(req);
    const id = providerId(url.searchParams.get('provider'));
    let creds;
    try {
      creds = await credentials(user, id);
    } catch (err) {
      // OpenRouter's list is public: show it before an account is connected.
      if (id !== 'openrouter' || !(err instanceof AiError) || err.code !== 'connect_account') throw err;
      creds = { adapter: ADAPTERS.openrouter, key: '', baseUrl: builtin('openrouter').baseUrl || ADAPTERS.openrouter.defaultBaseUrl, source: 'none' };
    }
    const list = await creds.adapter.listModels({ key: creds.key, baseUrl: creds.baseUrl, fetchImpl, signal: AbortSignal.timeout(15000) });
    return { provider: creds.adapter.id, keySource: creds.source, defaultModel: defaultModel(creds.adapter.id), models: list };
  }

  async function saveKey(req) {
    const user = requireUser(req);
    const body = await readJson(req);
    let id = providerId(body.provider);
    let adapter = getAdapter(id);
    if (!adapter) throw new AiError(`Unknown AI provider "${body.provider}".`, { status: 404, code: 'unknown_provider' });
    const { key, fixes } = cleanKey(body.key);
    if (adapter.needsKey && !key) throw new AiError('Paste a key first.', { code: 'empty_key' });
    const detected = key ? keyMismatch(id, key) : null;
    if (detected) {
      if (providerId(body.saveAs) !== detected) {
        const other = ADAPTERS[detected];
        return { status: 409, body: { error: `This looks like a${/^[aeiou]/i.test(other?.label || '') ? 'n' : ''} ${other?.label || detected} key, not ${adapter.label}.`, code: 'provider_mismatch', detected, detectedLabel: other?.label || detected, fixes } };
      }
      id = detected;
      adapter = /** @type {import('./adapters.js').ProviderAdapter} */ (getAdapter(id));
    }
    const baseUrl = adapter.id === 'ollama' || adapter.id === 'openai_compatible' ? await checkBaseUrl(body.baseUrl, user) : '';
    if (adapter.id === 'openai_compatible' && !baseUrl) throw new AiError('Enter the server\'s base URL, e.g. http://localhost:1234/v1 for LM Studio.', { code: 'needs_base_url', provider: id });
    const testBase = baseUrl || builtin(id).baseUrl || adapter.defaultBaseUrl;
    let found;
    try {
      found = await adapter.listModels({ key, baseUrl: testBase, fetchImpl, signal: AbortSignal.timeout(15000) });
    } catch (err) {
      if (err instanceof AiError) return { status: err.status, body: { ...err.toJSON(), fixes, saved: false } };
      throw err;
    }
    await store.putKey({ userId: user.id, provider: id, ciphertext: encrypt(encryptionKey, key, aad(user.id, id)), baseUrl: baseUrl || null, source: 'pasted', updatedAt: new Date().toISOString() });
    return { status: 200, body: { ok: true, saved: true, provider: id, masked: key ? maskKey(key) : null, models: found.length, fixes, message: `Saved and tested, ${found.length} model${found.length === 1 ? '' : 's'} available.` } };
  }

  async function testKey(req) {
    const user = requireUser(req);
    const body = await readJson(req);
    const creds = await credentials(user, providerId(body.provider));
    const list = await creds.adapter.listModels({ key: creds.key, baseUrl: creds.baseUrl, fetchImpl, signal: AbortSignal.timeout(15000) });
    return { ok: true, provider: creds.adapter.id, keySource: creds.source, models: list.length, message: `${creds.adapter.label} works: ${list.length} model${list.length === 1 ? '' : 's'} available${creds.source === 'builtin' ? ' (built-in key)' : ''}.` };
  }

  async function removeKey(req, url) {
    const user = requireUser(req);
    const id = providerId(url.searchParams.get('provider'));
    if (!getAdapter(id)) throw new AiError(`Unknown AI provider "${id}".`, { status: 404, code: 'unknown_provider' });
    return { ok: true, removed: await store.deleteKey(user.id, id) };
  }

  async function chat(req) {
    const user = requireUser(req);
    const body = await readJson(req);
    const messages = parseMessages(body.messages);
    if (body.system !== undefined && typeof body.system !== 'string') throw new AiError('system must be text.', { code: 'bad_request' });
    const creds = await credentials(user, providerId(body.provider));
    const model = String(body.model || defaultModel(creds.adapter.id) || '').trim();
    if (!model) throw new AiError(`Choose a ${creds.adapter.label} model.`, { code: 'needs_model' });
    await checkBudget(user, creds.source);
    const controller = new AbortController();
    req.on('close', () => { if (!req.complete) controller.abort(); });
    const result = await creds.adapter.chat({
      key: creds.key, baseUrl: creds.baseUrl, model, system: body.system || undefined, messages,
      maxTokens: clampInt(body.maxTokens, 1, 128000, 1024),
      temperature: body.temperature === undefined ? undefined : Math.min(2, Math.max(0, Number(body.temperature) || 0)),
      signal: controller.signal, fetchImpl
    });
    const { costUSD: cost, priceSource } = await recordUsage(user, creds.adapter.id, result.model || model, result.usage, creds.source);
    return { text: result.text, model: result.model || model, usage: result.usage, costUSD: cost, priceSource, keySource: creds.source === 'none' ? 'none' : creds.source };
  }

  async function tokens(req) {
    const user = identity.resolveUser(req);
    const body = await readJson(req);
    const messages = parseMessages(body.messages ?? [], { required: false });
    const system = typeof body.system === 'string' ? body.system : '';
    const outputTokens = clampInt(body.expectedOutputTokens, 0, 1000000, 500);
    const requests = clampInt(body.requests, 1, 100000000, 1);
    const targets = Array.isArray(body.targets) ? body.targets.slice(0, 25) : [];
    if (!targets.length) throw new AiError('Add at least one model to compare.', { code: 'bad_request' });
    const input = { system, messages };
    const baseCount = await tokenizerCount(input);
    const rows = await Promise.all(targets.map(async (t) => {
      const provider = providerId(t?.provider);
      const model = String(t?.model || '').trim();
      const adapter = getAdapter(provider);
      if (!adapter || !model) return { provider, model, error: !adapter ? `Unknown provider "${t?.provider}"` : 'Model missing' };
      let exactCounter = null;
      if (body.exact && user && adapter.countTokens) {
        const creds = await credentials(user, provider).catch(() => null);
        if (creds?.key) exactCounter = () => /** @type {NonNullable<typeof adapter.countTokens>} */ (adapter.countTokens)({ key: creds.key, baseUrl: creds.baseUrl, model, system: system || undefined, messages: messages.length ? messages : [{ role: 'user', content: ' ' }], fetchImpl });
      }
      const counted = exactCounter
        ? await countInputTokens(input, { provider, model }, { exact: true, exactCounter })
        : { inputTokens: baseCount, method: usesOpenAiTokenizer(provider, model) ? 'tokenizer' : 'estimate' };
      const info = await pricing.priceFor(provider, model);
      const perRequest = costUSD(info.price, counted.inputTokens, outputTokens);
      return {
        provider, model, inputTokens: counted.inputTokens, outputTokens, method: counted.method,
        ...(/** @type {any} */ (counted).note ? { note: /** @type {any} */ (counted).note } : {}),
        price: info.price, priceSource: info.source, matchedId: info.matchedId, contextWindow: info.contextWindow,
        contextShare: info.contextWindow ? Math.round((counted.inputTokens / info.contextWindow) * 10000) / 10000 : null,
        costPerRequestUSD: perRequest, totalCostUSD: perRequest === null ? null : Math.round(perRequest * requests * 1e8) / 1e8
      };
    }));
    return { requests, results: rows };
  }

  // ------------------------------------------------------- OpenRouter OAuth

  function openRouterStart(req, res) {
    const user = identity.resolveUser(req);
    if (!user) return redirect(res, `/?settings=ai&connect_error=${encodeURIComponent('Sign in first, then connect OpenRouter.')}`);
    const verifier = pkceVerifier();
    const secure = appUrl(env, req).startsWith('https://');
    appendCookie(res, cookie(OR_COOKIE, sign(signingKey, { v: verifier, uid: user.id, exp: Math.floor(Date.now() / 1000) + 600 }), { maxAge: 600, path: '/api/auth/openrouter', secure }));
    const target = new URL(openRouterUrls.auth);
    target.search = new URLSearchParams({ callback_url: `${appUrl(env, req)}/api/auth/openrouter/callback`, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256' }).toString();
    redirect(res, target.href);
  }

  async function openRouterCallback(req, res, url) {
    const flow = verify(signingKey, parseCookies(req.headers.cookie)[OR_COOKIE]);
    appendCookie(res, cookie(OR_COOKIE, '', { maxAge: 0, path: '/api/auth/openrouter' }));
    const fail = message => redirect(res, `/?settings=ai&connect_error=${encodeURIComponent(message)}`);
    const user = identity.resolveUser(req);
    const code = url.searchParams.get('code');
    if (!code) return fail('OpenRouter did not send a code. Try "Connect with OpenRouter" again.');
    if (!flow?.v || !user || flow.uid !== user.id) return fail('The OpenRouter sign-in expired or was started in another browser. Try again.');
    let data;
    try {
      const r = await fetchImpl(openRouterUrls.keys, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, code_verifier: flow.v, code_challenge_method: 'S256' }) });
      data = await r.json().catch(() => ({}));
      if (!r.ok || !data.key) return fail(`OpenRouter did not issue a key (${data.error?.message || data.error || r.status}).`);
    } catch (err) {
      return fail(`Couldn't reach OpenRouter: ${/** @type {Error} */ (err).message}`);
    }
    await store.putKey({ userId: user.id, provider: 'openrouter', ciphertext: encrypt(encryptionKey, String(data.key), aad(user.id, 'openrouter')), baseUrl: null, source: 'oauth', updatedAt: new Date().toISOString() });
    redirect(res, '/?settings=ai&connected=openrouter');
  }

  /**
   * Handles the routes above. Returns false for other URLs.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://local');
    const p = url.pathname;
    if (p.startsWith('/api/auth/link/') && await links.handle(req, res)) return true;
    if (p === '/api/auth/openrouter/start' && req.method === 'GET') { openRouterStart(req, res); return true; }
    if (p === '/api/auth/openrouter/callback' && req.method === 'GET') {
      try { await openRouterCallback(req, res, url); } catch (err) { redirect(res, `/?settings=ai&connect_error=${encodeURIComponent(/** @type {Error} */ (err).message)}`); }
      return true;
    }
    if (!p.startsWith('/api/ai/') || p === '/api/ai/defaults') return false;
    if (!isSameOrigin(req.headers)) { send(res, 403, { error: 'Cross-origin requests to the AI API are not allowed.', code: 'cross_origin' }); return true; }
    try {
      const m = req.method;
      if (p === '/api/ai/status' && m === 'GET') send(res, 200, await status(req));
      else if (p === '/api/ai/models' && m === 'GET') send(res, 200, await models(req, url));
      else if (p === '/api/ai/keys' && m === 'POST') { const r = await saveKey(req); send(res, r.status, r.body); }
      else if (p === '/api/ai/keys/test' && m === 'POST') send(res, 200, await testKey(req));
      else if (p === '/api/ai/keys' && m === 'DELETE') send(res, 200, await removeKey(req, url));
      else if (p === '/api/ai/chat' && m === 'POST') send(res, 200, await chat(req));
      else if (p === '/api/ai/tokens' && m === 'POST') send(res, 200, await tokens(req));
      else if (p === '/api/ai/popular-models' && m === 'GET') send(res, 200, { models: await pricing.popularModels() });
      else send(res, 404, { error: `No AI route ${m} ${p}.`, code: 'not_found' });
    } catch (err) {
      sendError(res, err);
    }
    return true;
  }

  return { handle, credentials, checkBudget, recordUsage, status, limitUSD, gatewayCredentials, gatewayUsage };
}
