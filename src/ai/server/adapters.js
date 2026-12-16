// @ts-check
/**
 * One adapter per AI provider, behind one interface, for POST /api/ai/chat,
 * GET /api/ai/models, key tests and exact token counts.
 *
 * @typedef {{ role: 'user'|'assistant', content: string }} ChatMessage
 * @typedef {{ key: string, baseUrl: string, model: string, system?: string, messages: ChatMessage[],
 *             maxTokens?: number, temperature?: number, signal?: AbortSignal, fetchImpl: typeof fetch }} ChatOptions
 * @typedef {{ text: string, model: string, usage: { inputTokens: number, outputTokens: number } }} ChatResult
 * @typedef {{ id: string, name: string, contextWindow: number|null }} ModelInfo
 * @typedef {{ key: string, baseUrl: string, signal?: AbortSignal, fetchImpl: typeof fetch }} ListOptions
 * @typedef {{ key: string, baseUrl: string, model: string, system?: string, messages: ChatMessage[], fetchImpl: typeof fetch }} CountOptions
 * @typedef {{
 *   id: string, label: string, needsKey: boolean, local: boolean, defaultBaseUrl: string,
 *   keyUrl: string, billingUrl: string, baseUrlEnv: string|null,
 *   chat(o: ChatOptions): Promise<ChatResult>,
 *   listModels(o: ListOptions): Promise<ModelInfo[]>,
 *   countTokens?: (o: CountOptions) => Promise<number>
 * }} ProviderAdapter
 */
import { HOSTED_PROVIDERS } from '../provider_catalog.js';

/** An error a person can act on. `action` is a link such as "Create a key". */
export class AiError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string, provider?: string, action?: { label: string, url: string } | null }} [details]
   */
  constructor(message, { status = 400, code = 'error', provider = '', action = null } = {}) {
    super(message);
    this.name = 'AiError';
    this.status = status;
    this.code = code;
    this.provider = provider;
    this.action = action;
  }

  toJSON() {
    return { error: this.message, code: this.code, provider: this.provider || undefined, action: this.action || undefined };
  }
}

/** The provider's own sentence from an error body, if it has one. */
function providerMessage(text) {
  try {
    const data = JSON.parse(text);
    const e = Array.isArray(data) ? data[0]?.error : data.error;
    return String((typeof e === 'string' ? e : e?.message) || data.message || data.detail || '').slice(0, 300);
  } catch {
    return String(text || '').slice(0, 300);
  }
}

/**
 * Turns an HTTP error from a provider into a message with a next step.
 * @param {ProviderAdapter} adapter
 * @param {number} status
 * @param {string} bodyText
 * @param {{ model?: string }} [context]
 */
export function friendlyError(adapter, status, bodyText, { model = '' } = {}) {
  const said = providerMessage(bodyText);
  const lower = said.toLowerCase();
  const raw = String(bodyText || '').toLowerCase();
  const base = { provider: adapter.id };
  if (status === 401 || (status === 400 && /api[_ ]key[_ ]invalid|invalid api key|api key not valid|incorrect api key/.test(lower)) || (status === 403 && /key/.test(lower))) {
    return new AiError(`${adapter.label} rejected the key. It may have been revoked, mistyped or created for another account. Create a new key and paste it again.`,
      { ...base, status: 401, code: 'key_rejected', action: adapter.keyUrl ? { label: 'Create a key', url: adapter.keyUrl } : null });
  }
  if (status === 402 || /credit balance|insufficient[_ ]quota|insufficient credits|exceeded your current quota|billing|payment required/.test(lower) || /"insufficient_quota"/.test(raw)) {
    return new AiError(`Your ${adapter.label} account has no credit left. Add credit, or switch to another provider.`,
      { ...base, status: 402, code: 'no_credit', action: adapter.billingUrl ? { label: 'Add credit', url: adapter.billingUrl } : null });
  }
  if (status === 404 || /model.*(not found|does not exist|not exist)|unknown model|no such model/.test(lower)) {
    return new AiError(`${model ? `Model "${model}"` : 'That model'} was not found at ${adapter.label}. Pick one from the model list.`, { ...base, status: 404, code: 'model_not_found' });
  }
  if (status === 429) {
    return new AiError(`${adapter.label} rate limit reached. Wait a moment and try again.`, { ...base, status: 429, code: 'rate_limited' });
  }
  if (status >= 500) {
    return new AiError(`${adapter.label} is having trouble (${status}). Try again shortly.${said ? ` (${said})` : ''}`, { ...base, status: 502, code: 'provider_down' });
  }
  return new AiError(`${adapter.label} refused the request (${status})${said ? `: ${said}` : '.'}`, { ...base, status: status >= 400 && status < 500 ? status : 502, code: 'provider_error' });
}

/** For fetch failures (connection refused, DNS, timeout). */
export function networkError(adapter, baseUrl, err) {
  if (/** @type {any} */ (err)?.name === 'AbortError') return new AiError('Request cancelled.', { status: 499, code: 'cancelled', provider: adapter.id });
  if (adapter.local) {
    const hint = adapter.id === 'ollama' ? ' Start it with "ollama serve", or install it from https://ollama.com/download.' : '';
    return new AiError(`Can't reach ${adapter.label} at ${baseUrl}. Is the server running?${hint}`, { status: 502, code: 'unreachable', provider: adapter.id });
  }
  return new AiError(`Couldn't reach ${adapter.label} at ${baseUrl}: ${/** @type {Error} */ (err)?.message || err}. Check the address and your connection.`, { status: 502, code: 'unreachable', provider: adapter.id });
}

/**
 * fetch + JSON with friendly errors.
 * @param {ProviderAdapter} adapter
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {RequestInit & { model?: string, baseUrl?: string }} init
 */
async function request(adapter, fetchImpl, url, init) {
  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    throw networkError(adapter, init.baseUrl || url, err);
  }
  const text = await res.text();
  if (!res.ok) throw friendlyError(adapter, res.status, text, { model: init.model });
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new AiError(`${adapter.label} sent a response that is not JSON. Check the base URL.`, { status: 502, code: 'bad_response', provider: adapter.id });
  }
}

const trimSlash = s => String(s || '').replace(/\/+$/, '');
/** Base URLs are accepted with or without the API version path. */
const anthropicRoot = b => trimSlash(b).replace(/\/v1$/, '');
const geminiRoot = b => trimSlash(b).replace(/\/v1(beta)?$/, '');
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

// ---------------------------------------------------------------- OpenAI-compatible

/**
 * @param {{ id: string, label: string, defaultBaseUrl: string, keyUrl?: string, billingUrl?: string,
 *           needsKey?: boolean, local?: boolean, baseUrlEnv?: string|null,
 *           tokenParam?: 'max_tokens'|'max_completion_tokens', headers?: Record<string, string>,
 *           listModels?: ProviderAdapter['listModels'] }} spec
 * @returns {ProviderAdapter}
 */
export function openAiCompatible(spec) {
  /** @type {ProviderAdapter} */
  const adapter = {
    id: spec.id, label: spec.label, needsKey: spec.needsKey !== false, local: Boolean(spec.local),
    defaultBaseUrl: spec.defaultBaseUrl, keyUrl: spec.keyUrl || '', billingUrl: spec.billingUrl || '', baseUrlEnv: spec.baseUrlEnv ?? null,
    async chat({ key, baseUrl, model, system, messages, maxTokens, temperature, signal, fetchImpl }) {
      const body = {
        model,
        messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages.map(m => ({ role: m.role, content: m.content }))],
        ...(maxTokens ? { [spec.tokenParam || 'max_tokens']: maxTokens } : {}),
        ...(temperature !== undefined ? { temperature } : {})
      };
      const data = await request(adapter, fetchImpl, `${trimSlash(baseUrl)}/chat/completions`, {
        method: 'POST', signal, model, baseUrl,
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...(spec.headers || {}) },
        body: JSON.stringify(body)
      });
      const content = data.choices?.[0]?.message?.content;
      const text = Array.isArray(content) ? content.map(p => p?.text || '').join('') : String(content || '');
      return { text, model: data.model || model, usage: { inputTokens: num(data.usage?.prompt_tokens), outputTokens: num(data.usage?.completion_tokens) } };
    },
    async listModels(options) {
      if (spec.listModels) return spec.listModels(options);
      const { key, baseUrl, signal, fetchImpl } = options;
      const data = await request(adapter, fetchImpl, `${trimSlash(baseUrl)}/models`, {
        signal, baseUrl, headers: { accept: 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...(spec.headers || {}) }
      });
      return (data.data || data.models || []).map(m => ({ id: String(m.id || m.name || ''), name: String(m.name || m.id || ''), contextWindow: Number(m.context_length || m.context_window) || null }))
        .filter(m => m.id).sort((a, b) => a.id.localeCompare(b.id));
    }
  };
  return adapter;
}

// ---------------------------------------------------------------- Anthropic

/** @type {ProviderAdapter} */
export const anthropicAdapter = {
  id: 'anthropic', label: 'Anthropic (Claude)', needsKey: true, local: false,
  defaultBaseUrl: 'https://api.anthropic.com', keyUrl: 'https://console.anthropic.com/settings/keys',
  billingUrl: 'https://console.anthropic.com/settings/billing', baseUrlEnv: 'ANTHROPIC_BASE_URL',
  async chat({ key, baseUrl, model, system, messages, maxTokens, temperature, signal, fetchImpl }) {
    const data = await request(anthropicAdapter, fetchImpl, `${anthropicRoot(baseUrl)}/v1/messages`, {
      method: 'POST', signal, model, baseUrl,
      headers: anthropicHeaders(key),
      body: JSON.stringify({ model, max_tokens: maxTokens || 4096, ...(system ? { system } : {}), messages, ...(temperature !== undefined ? { temperature } : {}) })
    });
    const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    return { text, model: data.model || model, usage: { inputTokens: num(data.usage?.input_tokens) + num(data.usage?.cache_read_input_tokens) + num(data.usage?.cache_creation_input_tokens), outputTokens: num(data.usage?.output_tokens) } };
  },
  async listModels({ key, baseUrl, signal, fetchImpl }) {
    const data = await request(anthropicAdapter, fetchImpl, `${anthropicRoot(baseUrl)}/v1/models?limit=1000`, { signal, baseUrl, headers: anthropicHeaders(key) });
    return (data.data || []).map(m => ({ id: m.id, name: m.display_name || m.id, contextWindow: Number(m.max_input_tokens) || null }));
  },
  async countTokens({ key, baseUrl, model, system, messages, fetchImpl }) {
    const data = await request(anthropicAdapter, fetchImpl, `${anthropicRoot(baseUrl)}/v1/messages/count_tokens`, {
      method: 'POST', model, baseUrl, headers: anthropicHeaders(key),
      body: JSON.stringify({ model, ...(system ? { system } : {}), messages })
    });
    return num(data.input_tokens);
  }
};

function anthropicHeaders(key) {
  return { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' };
}

// ---------------------------------------------------------------- Gemini

const geminiModel = m => String(m || '').replace(/^models\//, '');
/**
 * A Google sign-in gives an OAuth access token (ya29.…), sent as a Bearer
 * token; an API key goes in x-goog-api-key.
 * @param {string} key
 */
export function geminiAuth(key) {
  return /^ya29\./.test(String(key || '')) ? { authorization: `Bearer ${key}` } : { 'x-goog-api-key': key };
}
const geminiContents = messages => messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));

/** @type {ProviderAdapter} */
export const geminiAdapter = {
  id: 'gemini', label: 'Google Gemini', needsKey: true, local: false,
  defaultBaseUrl: 'https://generativelanguage.googleapis.com', keyUrl: 'https://aistudio.google.com/app/apikey',
  billingUrl: 'https://aistudio.google.com/app/plan_information', baseUrlEnv: 'GEMINI_BASE_URL',
  async chat({ key, baseUrl, model, system, messages, maxTokens, temperature, signal, fetchImpl }) {
    const data = await request(geminiAdapter, fetchImpl, `${geminiRoot(baseUrl)}/v1beta/models/${encodeURIComponent(geminiModel(model))}:generateContent`, {
      method: 'POST', signal, model, baseUrl,
      headers: { 'content-type': 'application/json', ...geminiAuth(key) },
      body: JSON.stringify({
        contents: geminiContents(messages),
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        generationConfig: { ...(maxTokens ? { maxOutputTokens: maxTokens } : {}), ...(temperature !== undefined ? { temperature } : {}) }
      })
    });
    const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    return { text, model, usage: { inputTokens: num(data.usageMetadata?.promptTokenCount), outputTokens: num(data.usageMetadata?.candidatesTokenCount) + num(data.usageMetadata?.thoughtsTokenCount) } };
  },
  async listModels({ key, baseUrl, signal, fetchImpl }) {
    const data = await request(geminiAdapter, fetchImpl, `${geminiRoot(baseUrl)}/v1beta/models?pageSize=1000`, { signal, baseUrl, headers: geminiAuth(key) });
    return (data.models || [])
      .filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map(m => ({ id: geminiModel(m.name), name: m.displayName || geminiModel(m.name), contextWindow: Number(m.inputTokenLimit) || null }));
  },
  async countTokens({ key, baseUrl, model, system, messages, fetchImpl }) {
    const contents = [...(system ? [{ role: 'user', parts: [{ text: system }] }] : []), ...geminiContents(messages)];
    const data = await request(geminiAdapter, fetchImpl, `${geminiRoot(baseUrl)}/v1beta/models/${encodeURIComponent(geminiModel(model))}:countTokens`, {
      method: 'POST', model, baseUrl, headers: { 'content-type': 'application/json', ...geminiAuth(key) }, body: JSON.stringify({ contents })
    });
    return num(data.totalTokens);
  }
};

// ---------------------------------------------------------------- the rest

/** OpenRouter: OpenAI-compatible; its model list is public. */
export const openRouterAdapter = openAiCompatible({
  id: 'openrouter', label: 'OpenRouter', defaultBaseUrl: 'https://openrouter.ai/api/v1',
  keyUrl: 'https://openrouter.ai/keys', billingUrl: 'https://openrouter.ai/settings/credits', baseUrlEnv: 'OPENROUTER_BASE_URL',
  headers: { 'HTTP-Referer': 'https://github.com/designforge-ai', 'X-Title': 'DesignForge AI' }
});

/** Ollama on this machine (or OLLAMA_URL): no key; models from /api/tags. */
export const ollamaAdapter = openAiCompatible({
  id: 'ollama', label: 'Ollama (local)', defaultBaseUrl: 'http://localhost:11434', needsKey: false, local: true, baseUrlEnv: 'OLLAMA_URL',
  async listModels({ baseUrl, signal, fetchImpl }) {
    const data = await request(ollamaAdapter, fetchImpl, `${ollamaRoot(baseUrl)}/api/tags`, { signal, baseUrl });
    return (data.models || []).map(m => ({ id: m.name || m.model, name: m.name || m.model, contextWindow: null })).filter(m => m.id);
  }
});
const ollamaChat = ollamaAdapter.chat;
ollamaAdapter.chat = (o) => ollamaChat({ ...o, baseUrl: `${ollamaRoot(o.baseUrl)}/v1` });

/** Ollama's root URL, whether OLLAMA_URL was given with or without /v1. */
export function ollamaRoot(baseUrl) {
  return trimSlash(baseUrl).replace(/\/v1$/, '');
}

/**
 * Is Ollama running? A 1.5-second check of /api/tags.
 * @returns {Promise<{ running: boolean, models: string[], baseUrl: string }>}
 */
export async function detectOllama(baseUrl, fetchImpl = globalThis.fetch, timeoutMs = 1500) {
  const root = ollamaRoot(baseUrl);
  try {
    const res = await fetchImpl(`${root}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { running: false, models: [], baseUrl: root };
    const data = await res.json().catch(() => ({}));
    return { running: true, models: (data.models || []).map(m => m.name || m.model).filter(Boolean), baseUrl: root };
  } catch {
    return { running: false, models: [], baseUrl: root };
  }
}

/** GitHub Models: OpenAI-compatible chat; models from the public catalog. */
export const githubModelsAdapter = openAiCompatible({
  id: 'github', label: 'GitHub Models', defaultBaseUrl: 'https://models.github.ai/inference',
  keyUrl: 'https://github.com/settings/personal-access-tokens/new', billingUrl: 'https://github.com/settings/billing',
  baseUrlEnv: 'GITHUB_MODELS_BASE_URL', headers: { 'x-github-api-version': '2022-11-28' },
  async listModels({ key, baseUrl, signal, fetchImpl }) {
    const root = trimSlash(baseUrl).replace(/\/inference$/, '');
    const data = await request(githubModelsAdapter, fetchImpl, `${root}/catalog/models`, {
      signal, baseUrl, headers: { accept: 'application/json', 'x-github-api-version': '2022-11-28', ...(key ? { authorization: `Bearer ${key}` } : {}) }
    });
    return (Array.isArray(data) ? data : data.models || [])
      .filter(m => m && m.id && !/embed/i.test(m.id) && (!m.supported_output_modalities || m.supported_output_modalities.includes('text')))
      .map(m => ({ id: String(m.id), name: String(m.name || m.id), contextWindow: Number(m.limits?.max_input_tokens) || null }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
});

const SPECIAL = {
  anthropic: anthropicAdapter,
  github: githubModelsAdapter,
  gemini: geminiAdapter,
  openrouter: openRouterAdapter,
  ollama: ollamaAdapter,
  openai: openAiCompatible({
    id: 'openai', label: 'OpenAI', defaultBaseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys',
    billingUrl: 'https://platform.openai.com/settings/organization/billing', baseUrlEnv: 'OPENAI_BASE_URL', tokenParam: 'max_completion_tokens'
  }),
  openai_compatible: openAiCompatible({
    id: 'openai_compatible', label: 'Custom (OpenAI-compatible)', defaultBaseUrl: '', needsKey: false, local: true, baseUrlEnv: 'OPENAI_COMPATIBLE_BASE_URL'
  })
};

/** Every adapter, by provider id: the catalog's providers plus Ollama. */
export const ADAPTERS = /** @type {Record<string, ProviderAdapter>} */ (Object.fromEntries([
  ...HOSTED_PROVIDERS.map(p => [p.id, SPECIAL[p.id] || openAiCompatible({
    id: p.id, label: p.label, defaultBaseUrl: p.upstream, keyUrl: p.keyUrl || '', baseUrlEnv: `${p.env}_BASE_URL`
  })]),
  ['ollama', ollamaAdapter]
]));

/** `custom` is accepted as another name for the OpenAI-compatible provider. */
export function providerId(value) {
  const id = String(value || '').trim().toLowerCase();
  return id === 'custom' ? 'openai_compatible' : id;
}

/** @returns {ProviderAdapter|null} */
export function getAdapter(id) {
  return ADAPTERS[providerId(id)] || null;
}
