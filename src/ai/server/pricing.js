// @ts-check
/**
 * Model prices (USD per 1M tokens) and context windows, from OpenRouter's
 * public catalog (GET https://openrouter.ai/api/v1/models), cached for 6 hours.
 *
 * OpenRouter ids carry a vendor (`anthropic/claude-…`). Ids used with a
 * provider directly get the vendor prefixed, and both sides are normalised:
 * lowercase, a trailing date (-YYYYMMDD or -YYYY-MM-DD) dropped, and `.` `_`
 * `:` read as `-`. So `claude-opus-4-5-20251101` on Anthropic matches
 * `anthropic/claude-opus-4.5` on OpenRouter.
 *
 * Overrides: config/ai-prices.json (or DF_AI_PRICES_FILE)
 *   { "models": { "anthropic/claude-opus-5-5": { "input": 5, "output": 25, "contextWindow": 1000000 } } }
 * Ollama is free. Negative prices (OpenRouter's "varies") are ignored.
 *
 * @typedef {{ input: number, output: number }} Price
 * @typedef {{ price: Price|null, contextWindow: number|null, matchedId: string|null,
 *             source: 'openrouter'|'override'|'free'|'unknown' }} PriceInfo
 */
import fs from 'node:fs';

const CATALOG_URL = 'https://openrouter.ai/api/v1/models';
const SIX_HOURS = 6 * 3600 * 1000;

/** Provider id → OpenRouter vendor prefix. */
export const VENDOR_PREFIX = {
  anthropic: 'anthropic', openai: 'openai', gemini: 'google', mistral: 'mistralai',
  xai: 'x-ai', deepseek: 'deepseek'
};

/** Vendors offered by "Add latest popular models". */
export const POPULAR_VENDORS = ['anthropic', 'openai', 'google', 'x-ai', 'meta-llama', 'mistralai', 'deepseek', 'qwen'];

/** @param {string} id */
export function normaliseModelId(id) {
  return String(id || '').trim().toLowerCase()
    .replace(/[._:]/g, '-')
    .replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, '')
    .replace(/-+/g, '-');
}

/** The normalised ids a provider + model could have in the catalog, best first. */
export function candidateIds(provider, model) {
  const m = String(model || '').trim().replace(/^models\//, '');
  const vendor = VENDOR_PREFIX[/** @type {keyof typeof VENDOR_PREFIX} */ (provider)];
  const ids = [];
  if (m.includes('/')) ids.push(m);                      // OpenRouter, Together, Groq "openai/gpt-oss"
  if (vendor) ids.push(`${vendor}/${m}`);
  return [...new Set(ids.map(normaliseModelId))];
}

/** USD per token string → USD per 1M tokens; null for missing or negative. */
function perMillion(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1e6) / 1e6 : null;
}

/**
 * @param {{ fetchImpl?: typeof fetch, overridesFile?: string|null, ttlMs?: number, now?: () => number, catalogUrl?: string }} [options]
 */
export function createPricing({ fetchImpl = globalThis.fetch, overridesFile = null, ttlMs = SIX_HOURS, now = Date.now, catalogUrl = CATALOG_URL } = {}) {
  /** @type {{ at: number, byId: Map<string, any>, list: any[] } | null} */
  let cache = null;
  /** @type {Promise<any>|null} */
  let loading = null;
  let lastError = '';

  function overrides() {
    if (!overridesFile) return new Map();
    try {
      const data = JSON.parse(fs.readFileSync(overridesFile, 'utf8'));
      return new Map(Object.entries(data.models || {}).map(([id, v]) => [normaliseModelId(id), v]));
    } catch {
      return new Map();
    }
  }

  /** The OpenRouter catalog, cached; a stale copy is kept when a refresh fails. */
  async function catalog() {
    if (cache && now() - cache.at < ttlMs) return cache;
    loading ||= (async () => {
      try {
        const res = await fetchImpl(catalogUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`OpenRouter's model list answered ${res.status}`);
        const data = await res.json();
        const list = (data.data || []).map(m => ({
          id: String(m.id), name: String(m.name || m.id), created: Number(m.created) || 0,
          input: perMillion(m.pricing?.prompt), output: perMillion(m.pricing?.completion),
          contextWindow: Number(m.context_length || m.top_provider?.context_length) || null
        }));
        cache = { at: now(), list, byId: new Map(list.map(m => [normaliseModelId(m.id), m])) };
        lastError = '';
      } catch (err) {
        lastError = /** @type {Error} */ (err).message;
        if (!cache) cache = { at: now() - ttlMs + 60000, list: [], byId: new Map() }; // retry in a minute
      } finally {
        loading = null;
      }
      return cache;
    })();
    return loading;
  }

  /**
   * @param {string} provider
   * @param {string} model
   * @returns {Promise<PriceInfo>}
   */
  async function priceFor(provider, model) {
    if (provider === 'ollama') return { price: { input: 0, output: 0 }, contextWindow: null, matchedId: null, source: 'free' };
    const ids = candidateIds(provider, model);
    const own = overrides();
    for (const id of ids) {
      const o = own.get(id);
      if (o && Number(o.input) >= 0 && Number(o.output) >= 0) return { price: { input: Number(o.input), output: Number(o.output) }, contextWindow: Number(o.contextWindow) || null, matchedId: id, source: 'override' };
    }
    const { byId } = await catalog();
    for (const id of ids) {
      const m = byId.get(id);
      if (m) return { price: m.input !== null && m.output !== null ? { input: m.input, output: m.output } : null, contextWindow: m.contextWindow, matchedId: m.id, source: m.input !== null && m.output !== null ? 'openrouter' : 'unknown' };
    }
    return { price: null, contextWindow: null, matchedId: null, source: 'unknown' };
  }

  /** The newest priced model from each popular vendor, as OpenRouter targets. */
  async function popularModels() {
    const { list } = await catalog();
    const out = [];
    for (const vendor of POPULAR_VENDORS) {
      const newest = list
        .filter(m => m.id.startsWith(`${vendor}/`) && !m.id.includes(':') && m.input !== null && m.output !== null && m.input > 0)
        .sort((a, b) => b.created - a.created)[0];
      if (newest) out.push({ provider: 'openrouter', model: newest.id, name: newest.name, contextWindow: newest.contextWindow });
    }
    return out;
  }

  return { catalog, priceFor, popularModels, lastError: () => lastError };
}

/** Cost in USD for token counts at a price per 1M tokens. */
export function costUSD(price, inputTokens, outputTokens) {
  if (!price) return null;
  return Math.round(((inputTokens * price.input + outputTokens * price.output) / 1e6) * 1e8) / 1e8;
}
