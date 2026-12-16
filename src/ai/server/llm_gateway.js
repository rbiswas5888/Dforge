/**
 * DesignForge AI - Hosted LLM gateway (server only)
 *
 * Routes:
 *   POST /api/llm/anthropic/messages      Claude Messages API, via the Anthropic SDK
 *   GET  /api/llm/anthropic/models        models the key can use
 *   ANY  /api/llm/<provider>/<path>       relay to an OpenAI-compatible or Gemini API
 *
 * Why a gateway: API keys and endpoints come from the server environment
 * (`.env.local`, gitignored), so they are never committed, never bundled into
 * the client, and never sent to the browser. It also avoids CORS, which most
 * provider APIs refuse for browser pages.
 *
 * Key policy:
 *  - Only same-origin requests are served.
 *  - The browser never sends or receives a key. serve.js passes
 *    `resolveCredentials`, which uses the signed-in user's saved key, then the
 *    server's built-in key within the daily limit (src/ai/server/ai_api.js).
 *  - Without a resolver (tests, embedding), the server's own key is attached
 *    only for callers on this machine (loopback address and a localhost Host
 *    header, which defeats DNS rebinding).
 *  - The upstream is always the configured one: a page cannot redirect a key
 *    to another host.
 *  - Responses carry x-df-usage-input / x-df-usage-output / x-df-cost-usd /
 *    x-df-key-source so the app can show the cost of each reply.
 */

import { getHostedProvider, HOSTED_PROVIDERS, PROVIDER_KINDS, providerEnvNames } from '../provider_catalog.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_BODY_BYTES = 25 * 1024 * 1024;

/** Models that accept the server-side refusal fallback (`fallbacks: "default"`). */
const ANTHROPIC_FALLBACK_MODELS = new Set([
  'claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'
]);
const ANTHROPIC_PARAMS = ['model', 'max_tokens', 'system', 'messages', 'tools', 'tool_choice', 'output_config', 'metadata', 'stop_sequences'];

/** True when the request does not come from a web page on another origin. */
export function isSameOrigin(headers) {
  if (headers['sec-fetch-site'] === 'cross-site') return false;
  if (!headers.origin) return true; // same-origin GETs and non-browser clients
  return parseHttpUrl(headers.origin)?.host === headers.host;
}

function firstEnv(env, names) {
  for (const name of names) {
    const value = (env[name] || '').trim();
    if (value) return value;
  }
  return '';
}

function parseHttpUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** The key, base URL and default model a provider has in the server environment. */
export function resolveServerConfig(provider, env = process.env) {
  const names = providerEnvNames(provider);
  return {
    apiKey: firstEnv(env, names.apiKey),
    baseUrl: firstEnv(env, names.baseUrl),
    model: firstEnv(env, names.model)
  };
}

/**
 * What the browser may know about server-side configuration: whether a key
 * and endpoint are set, and the default model. Never the values themselves.
 */
export function publicProviderStatus(env = process.env) {
  const status = {};
  for (const provider of HOSTED_PROVIDERS) {
    const config = resolveServerConfig(provider, env);
    status[provider.id] = {
      serverKey: Boolean(config.apiKey),
      serverEndpoint: Boolean(config.baseUrl),
      defaultModel: config.model || provider.defaultModel || ''
    };
  }
  return status;
}

/** True when the request comes from a browser or tool on this machine. */
export function isLocalCaller({ remoteAddress, host }) {
  const hostname = parseHttpUrl(`http://${host || ''}`)?.hostname;
  return LOOPBACK.has(remoteAddress) && LOCAL_HOSTNAMES.has(hostname);
}

/**
 * The default key policy, used when no resolver is given: the configured
 * upstream, and the server's key for callers on this machine only.
 * @returns {{ apiKey: string, upstream: string, source: 'builtin'|'none', error?: string, status?: number }}
 */
export function chooseCredentials({ provider, env = process.env, remoteAddress, host }) {
  const server = resolveServerConfig(provider, env);
  const upstream = (server.baseUrl || provider.upstream || '').replace(/\/+$/, '');
  if (!upstream) {
    return {
      apiKey: '', upstream: '', source: 'none', status: 400,
      error: `${provider.label} needs an endpoint. Set ${provider.env}_BASE_URL in .env.local, or add a base URL in Settings › AI.`
    };
  }
  if (server.apiKey && isLocalCaller({ remoteAddress, host })) return { apiKey: server.apiKey, upstream, source: 'builtin' };
  return { apiKey: '', upstream, source: 'none' };
}

/** Token usage in a provider response body (OpenAI-compatible, Gemini or Anthropic). */
export function usageFromBody(data) {
  if (!data || typeof data !== 'object') return null;
  const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  if (data.usage && ('prompt_tokens' in data.usage || 'completion_tokens' in data.usage)) {
    return { inputTokens: n(data.usage.prompt_tokens), outputTokens: n(data.usage.completion_tokens) };
  }
  if (data.usage && ('input_tokens' in data.usage || 'output_tokens' in data.usage)) {
    return { inputTokens: n(data.usage.input_tokens) + n(data.usage.cache_read_input_tokens) + n(data.usage.cache_creation_input_tokens), outputTokens: n(data.usage.output_tokens) };
  }
  if (data.usageMetadata) {
    return { inputTokens: n(data.usageMetadata.promptTokenCount), outputTokens: n(data.usageMetadata.candidatesTokenCount) + n(data.usageMetadata.thoughtsTokenCount) };
  }
  return null;
}

/** x-df-* headers that tell the app what a reply used and cost. */
async function usageHeaders({ onUsage, req, provider, creds, model, data }) {
  const usage = usageFromBody(data);
  const headers = { 'x-df-key-source': creds.source || 'none' };
  if (!usage) return headers;
  headers['x-df-usage-input'] = String(usage.inputTokens);
  headers['x-df-usage-output'] = String(usage.outputTokens);
  if (onUsage) {
    try {
      const { costUSD } = await onUsage({ req, provider, creds, model: data?.model || model, usage });
      if (costUSD !== null && costUSD !== undefined) headers['x-df-cost-usd'] = String(costUSD);
    } catch { /* usage accounting never fails a reply */ }
  }
  return headers;
}

function sendJson(res, status, body, extra = {}) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra, 'Access-Control-Expose-Headers': 'x-df-usage-input, x-df-usage-output, x-df-cost-usd, x-df-key-source' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function missingKeyMessage(provider) {
  return `No API key for ${provider.label}. Connect an account in Settings › AI, or set ${provider.env}_API_KEY in .env.local and restart the server.`;
}

async function loadAnthropic() {
  const mod = await import('@anthropic-ai/sdk');
  return mod.default;
}

async function handleAnthropic({ provider, creds, rest, method, body, res, signal, env, anthropicFactory, onUsage, req }) {
  if (!creds.apiKey) return sendJson(res, 401, { error: missingKeyMessage(provider) });
  const Anthropic = await loadAnthropic();
  const officialApi = parseHttpUrl(creds.upstream)?.origin === parseHttpUrl(provider.upstream)?.origin;
  const client = anthropicFactory
    ? anthropicFactory({ apiKey: creds.apiKey, baseURL: officialApi ? undefined : creds.upstream })
    : new Anthropic({ apiKey: creds.apiKey, baseURL: officialApi ? undefined : creds.upstream, maxRetries: 2 });

  try {
    if (rest === 'models' && method === 'GET') {
      const models = [];
      for await (const model of client.models.list()) {
        models.push({ id: model.id, display_name: model.display_name });
      }
      return sendJson(res, 200, { data: models });
    }
    if (rest === 'messages' && method === 'POST') {
      const input = JSON.parse(body.toString('utf8') || '{}');
      const params = {};
      for (const key of ANTHROPIC_PARAMS) if (input[key] !== undefined) params[key] = input[key];
      params.model = params.model || resolveServerConfig(provider, env).model || provider.defaultModel;
      params.max_tokens = params.max_tokens || 16000;
      if (!Array.isArray(params.messages) || !params.messages.length) {
        return sendJson(res, 400, { error: 'messages must be a non-empty array.' });
      }
      // On a policy decline, the API re-runs the request on a fallback model
      // inside the same call. Only the official API offers this.
      const message = officialApi && ANTHROPIC_FALLBACK_MODELS.has(params.model)
        ? await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal })
        : await client.messages.create(params, { signal });
      return sendJson(res, 200, message, await usageHeaders({ onUsage, req, provider, creds, model: params.model, data: message }));
    }
    return sendJson(res, 404, { error: `Unsupported Anthropic gateway route: ${method} ${rest}` });
  } catch (err) {
    if (err instanceof Anthropic.APIUserAbortError || signal?.aborted) return sendJson(res, 499, { error: 'Request cancelled.' });
    if (err instanceof Anthropic.AuthenticationError) return sendJson(res, 401, { error: `Anthropic rejected the API key (${creds.source === 'builtin' ? 'the built-in key' : 'your saved key'}). Create a new key and paste it in Settings › AI.`, code: 'key_rejected', action: { label: 'Create a key', url: 'https://console.anthropic.com/settings/keys' } });
    if (err instanceof Anthropic.PermissionDeniedError) return sendJson(res, 403, { error: `This API key is not allowed to make that request: ${err.message}` });
    if (err instanceof Anthropic.NotFoundError) return sendJson(res, 404, { error: `Model or route not found: ${err.message}` });
    if (err instanceof Anthropic.RateLimitError) return sendJson(res, 429, { error: 'Anthropic rate limit reached. Try again shortly.' });
    if (err instanceof Anthropic.APIConnectionError) return sendJson(res, 502, { error: `Could not reach Anthropic at ${creds.upstream}: ${err.message}` });
    // err.message is "400 {json}"; send Anthropic's own sentence instead.
    if (err instanceof Anthropic.APIError) return sendJson(res, err.status || 502, { error: err.error?.error?.message || err.message });
    if (err instanceof SyntaxError) return sendJson(res, 400, { error: 'Request body must be JSON.' });
    return sendJson(res, 500, { error: err.message });
  }
}

async function relay({ provider, creds, rest, search, method, headers, body, res, signal, fetchImpl, onUsage, req }) {
  if (!creds.apiKey && !provider.requiresEndpoint && !provider.noKey) {
    return sendJson(res, 401, { error: missingKeyMessage(provider) });
  }
  // Keys never travel in URLs: drop any ?key= the client added.
  const query = new URLSearchParams(search);
  query.delete('key');
  const qs = query.toString();
  const target = `${creds.upstream}/${rest}${qs ? `?${qs}` : ''}`;
  const outHeaders = {
    accept: headers.accept || 'application/json',
    ...(headers['content-type'] ? { 'content-type': headers['content-type'] } : {})
  };
  if (creds.apiKey) {
    // A Google sign-in token (ya29.…) is a Bearer token; an API key goes in x-goog-api-key.
    if (provider.kind === PROVIDER_KINDS.GEMINI && !/^ya29\./.test(creds.apiKey)) outHeaders['x-goog-api-key'] = creds.apiKey;
    else outHeaders.authorization = `Bearer ${creds.apiKey}`;
  }
  if (provider.id === 'openrouter') {
    outHeaders['x-title'] = 'DesignForge AI';
  }
  try {
    const upstreamRes = await fetchImpl(target, {
      method,
      headers: outHeaders,
      body: ['GET', 'HEAD'].includes(method) ? undefined : body,
      signal
    });
    const payload = Buffer.from(await upstreamRes.arrayBuffer());
    let extra = { 'x-df-key-source': creds.source || 'none' };
    if (upstreamRes.ok && method === 'POST') {
      let data = null;
      try { data = JSON.parse(payload.toString('utf8')); } catch { /* not JSON */ }
      let model = '';
      try { model = JSON.parse(body.toString('utf8') || '{}').model || ''; } catch { /* not JSON */ }
      model ||= decodeURIComponent((rest.match(/models\/([^/:]+):/) || [])[1] || '');
      extra = await usageHeaders({ onUsage, req, provider, creds, model, data });
    }
    res.writeHead(upstreamRes.status, {
      'Content-Type': upstreamRes.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Expose-Headers': 'x-df-usage-input, x-df-usage-output, x-df-cost-usd, x-df-key-source',
      ...extra
    });
    res.end(payload);
  } catch (err) {
    if (signal?.aborted) return sendJson(res, 499, { error: 'Request cancelled.' });
    return sendJson(res, 502, { error: `${provider.label} is unreachable at ${creds.upstream}: ${err.message}` });
  }
}

/**
 * Handles /api/llm/* requests. Returns false when the URL is not a gateway
 * route, so the caller can continue with other handlers.
 */
/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{ env?: Record<string, string|undefined>, fetchImpl?: typeof fetch, anthropicFactory?: Function,
 *   resolveCredentials?: (req: import('node:http').IncomingMessage, provider: any) => Promise<{ apiKey: string, upstream: string, source: string, error?: string, status?: number, code?: string, action?: object }>,
 *   onUsage?: (u: { req: any, provider: any, creds: any, model: string, usage: { inputTokens: number, outputTokens: number } }) => Promise<{ costUSD: number|null }> }} [options]
 */
export async function handleLlmGateway(req, res, { env = process.env, fetchImpl = globalThis.fetch, anthropicFactory, resolveCredentials, onUsage } = {}) {
  const url = new URL(req.url, 'http://gateway.local');
  const match = url.pathname.match(/^\/api\/llm\/([a-z_]+)(?:\/(.*))?$/);
  if (!match) return false;

  if (!isSameOrigin(req.headers)) {
    sendJson(res, 403, { error: 'Cross-origin requests to the AI gateway are not allowed.' });
    return true;
  }
  const provider = getHostedProvider(match[1]);
  if (!provider) {
    sendJson(res, 404, { error: `Unknown AI provider "${match[1]}".` });
    return true;
  }
  const creds = resolveCredentials
    ? await resolveCredentials(req, provider)
    : chooseCredentials({ provider, env, remoteAddress: req.socket?.remoteAddress, host: req.headers.host });
  if (creds.error) {
    sendJson(res, creds.status || 400, { error: creds.error, ...(creds.code ? { code: creds.code } : {}), ...(creds.action ? { action: creds.action } : {}) });
    return true;
  }

  // Abort the upstream call if the browser goes away (e.g. the user cancels).
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });

  let body;
  try {
    body = ['GET', 'HEAD'].includes(req.method) ? Buffer.alloc(0) : await readBody(req);
  } catch (err) {
    sendJson(res, err.status || 400, { error: err.message });
    return true;
  }

  const ctx = {
    provider, creds, env, res, body,
    rest: match[2] || '',
    search: url.search,
    method: req.method,
    headers: req.headers,
    signal: controller.signal,
    fetchImpl,
    anthropicFactory,
    onUsage,
    req
  };
  if (provider.kind === PROVIDER_KINDS.ANTHROPIC) await handleAnthropic(ctx);
  else await relay(ctx);
  return true;
}
