/**
 * DesignForge AI - Hosted AI provider catalog
 *
 * One list, shared by the browser (Settings › Security & AI, the AI panel's
 * provider switcher, the AI service) and the server gateway (serve.js), so a
 * provider is added in exactly one place.
 *
 * Secrets never live here or in any committed file. Each provider reads its
 * key and optional base URL from the server environment (`.env.local`, which
 * is gitignored — see `.env.example`):
 *
 *   <ENV>_API_KEY    the provider API key
 *   <ENV>_BASE_URL   optional upstream override (proxy, gateway, region)
 *   <ENV>_MODEL      optional default model
 *
 * The browser only learns whether a provider is connected, never a key or an
 * endpoint. Keys people paste in Settings › AI are tested, encrypted and kept
 * on the server for their account (src/ai/server/ai_api.js).
 *
 * No model lists live here: the model picker asks the provider for the
 * models the connected key can use (GET /api/ai/models). `defaultModel` is a
 * starting point, overridden by <ENV>_MODEL or DEFAULT_MODEL.
 */

/** API shapes the gateway knows how to relay. */
export const PROVIDER_KINDS = {
  ANTHROPIC: 'anthropic',          // Messages API, through the Anthropic SDK on the server
  OPENAI_COMPATIBLE: 'openai',     // POST /chat/completions with tool calls
  GEMINI: 'gemini'                 // generateContent with functionDeclarations
};

export const HOSTED_PROVIDERS = [
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    kind: PROVIDER_KINDS.ANTHROPIC,
    env: 'ANTHROPIC',
    upstream: 'https://api.anthropic.com',
    keyHint: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-opus-5-5',
  },
  {
    id: 'openai',
    label: 'OpenAI (ChatGPT)',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'OPENAI',
    upstream: 'https://api.openai.com/v1',
    keyHint: 'sk-proj-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-4o',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    kind: PROVIDER_KINDS.GEMINI,
    env: 'GEMINI',
    envAliases: ['GOOGLE'],
    upstream: 'https://generativelanguage.googleapis.com/v1beta',
    keyHint: 'AIza…',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'MISTRAL',
    upstream: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai/api-keys',
    defaultModel: 'mistral-large-latest',
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'GROQ',
    upstream: 'https://api.groq.com/openai/v1',
    keyHint: 'gsk_…',
    keyUrl: 'https://console.groq.com/keys',
    defaultModel: 'llama-3.3-70b-versatile',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'DEEPSEEK',
    upstream: 'https://api.deepseek.com/v1',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'XAI',
    upstream: 'https://api.x.ai/v1',
    keyHint: 'xai-…',
    keyUrl: 'https://console.x.ai',
    defaultModel: 'grok-4',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (many vendors)',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'OPENROUTER',
    upstream: 'https://openrouter.ai/api/v1',
    keyHint: 'sk-or-…',
    keyUrl: 'https://openrouter.ai/keys',
    defaultModel: 'openai/gpt-4o',
  },
  {
    id: 'github',
    label: 'GitHub Models',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'GITHUB_MODELS',
    // OpenAI, Meta Llama, Mistral, DeepSeek, xAI and more, through a GitHub account.
    upstream: 'https://models.github.ai/inference',
    keyHint: 'github_pat_…',
    keyUrl: 'https://github.com/settings/personal-access-tokens/new',
    defaultModel: 'openai/gpt-4.1',
  },
  {
    id: 'together',
    label: 'Together AI',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'TOGETHER',
    upstream: 'https://api.together.xyz/v1',
    keyUrl: 'https://api.together.ai/settings/api-keys',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  },
  {
    id: 'openai_compatible',
    label: 'Custom (OpenAI-compatible)',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'OPENAI_COMPATIBLE',
    // No public default: set OPENAI_COMPATIBLE_BASE_URL in .env.local, or an
    // endpoint in Settings (LM Studio, vLLM, LiteLLM, Azure OpenAI, ...).
    upstream: '',
    requiresEndpoint: true,
    noKey: true,
    defaultModel: ''
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    kind: PROVIDER_KINDS.OPENAI_COMPATIBLE,
    env: 'OLLAMA',
    // OLLAMA_URL (or OLLAMA_BASE_URL) moves it; the gateway adds /v1.
    upstream: 'http://localhost:11434/v1',
    noKey: true,
    local: true,
    keyUrl: 'https://ollama.com/download',
    defaultModel: 'llama3.2'
  }
];

/** Orchestration modes that route between providers. */
export const ROUTING_MODES = [
  { id: 'auto', label: 'Automatic (best configured provider)' },
  { id: 'dual_reasoning', label: 'Dual reasoning (OpenAI + Gemini)' }
];

const BY_ID = new Map(HOSTED_PROVIDERS.map(p => [p.id, p]));

export function getHostedProvider(id) {
  return BY_ID.get(id) || null;
}

export function isHostedProvider(id) {
  return BY_ID.has(id);
}

/** Environment variable names a provider reads, in precedence order. */
export function providerEnvNames(provider) {
  const prefixes = [provider.env, ...(provider.envAliases || [])];
  return {
    apiKey: prefixes.map(p => `${p}_API_KEY`),
    baseUrl: prefixes.map(p => `${p}_BASE_URL`),
    model: prefixes.map(p => `${p}_MODEL`)
  };
}

/**
 * The models a picker offers before the live list arrives: the saved model
 * and the provider's default.
 */
export function modelOptionsFor(id, currentModel = '') {
  const provider = getHostedProvider(id);
  const ids = [...new Set([currentModel, provider?.defaultModel].filter(Boolean))];
  return ids.map(modelId => ({ id: modelId, label: modelId }));
}

/**
 * AI vendors as people know them, and the real ways to sign in to each:
 *   google      Sign in with Google → Gemini (needs GOOGLE_AI_OAUTH_* on the server)
 *   github      Sign in with GitHub → GitHub Models: OpenAI, Llama, Mistral, DeepSeek, Grok
 *   openrouter  Sign in with OpenRouter → every vendor, Claude included
 *   ollama      open models on this computer, no account
 * `direct` is the vendor's own API, used when its key was pasted under Advanced.
 * OpenAI, Anthropic and Cursor offer no sign-in for other apps; `note` says so.
 *
 * Each route names the provider it uses, a pattern for the vendor's model ids
 * there, which kinds of model to prefer, and a fallback model id.
 */
export const AI_VENDORS = [
  {
    id: 'openai', label: 'OpenAI', product: 'GPT models (ChatGPT)', direct: 'openai',
    note: 'OpenAI has no sign-in for other apps; a ChatGPT subscription covers ChatGPT only. Use GPT models through GitHub or OpenRouter, or paste an OpenAI API key under Advanced.',
    routes: [
      { via: 'github', provider: 'github', match: '^openai/gpt', prefer: ['gpt-5', 'gpt-4.1', 'gpt-4o'], model: 'openai/gpt-4.1' },
      { via: 'openrouter', provider: 'openrouter', match: '^openai/gpt', prefer: ['gpt-5', 'gpt-4.1', 'gpt-4o'], model: 'openai/gpt-4o' }
    ]
  },
  {
    id: 'anthropic', label: 'Anthropic', product: 'Claude', direct: 'anthropic',
    note: 'Anthropic has no sign-in for other apps; a Claude subscription covers Claude itself. Sign in with OpenRouter to use Claude, or paste an Anthropic API key under Advanced.',
    routes: [
      { via: 'openrouter', provider: 'openrouter', match: '^anthropic/claude', prefer: ['sonnet', 'opus', 'haiku'], model: 'anthropic/claude-sonnet-4.5' }
    ]
  },
  {
    id: 'google', label: 'Google DeepMind', product: 'Gemini', direct: 'gemini',
    note: 'Sign in with your Google account to use Gemini directly.',
    routes: [
      { via: 'google', provider: 'gemini', match: '^gemini-', prefer: ['flash', 'pro'], model: 'gemini-2.5-flash' },
      { via: 'openrouter', provider: 'openrouter', match: '^google/gemini', prefer: ['flash', 'pro'], model: 'google/gemini-2.5-flash' }
    ]
  },
  {
    id: 'meta', label: 'Meta', product: 'Llama',
    note: 'Open models: through GitHub, OpenRouter, or free on this computer with Ollama.',
    routes: [
      { via: 'github', provider: 'github', match: '^meta/(meta-)?llama', prefer: ['maverick', 'scout', '70b'], model: 'meta/Llama-3.3-70B-Instruct' },
      { via: 'openrouter', provider: 'openrouter', match: '^meta-llama/llama', prefer: ['maverick', 'scout', '70b'], model: 'meta-llama/llama-3.3-70b-instruct' },
      { via: 'ollama', provider: 'ollama', match: '^llama', prefer: [], model: 'llama3.2' }
    ]
  },
  {
    id: 'mistral', label: 'Mistral AI', product: 'Mistral', direct: 'mistral',
    note: 'Through GitHub or OpenRouter, or paste a Mistral API key under Advanced.',
    routes: [
      { via: 'github', provider: 'github', match: '^mistral-ai/', prefer: ['large', 'medium'], model: 'mistral-ai/Mistral-Large-2411' },
      { via: 'openrouter', provider: 'openrouter', match: '^mistralai/', prefer: ['large', 'medium'], model: 'mistralai/mistral-large' }
    ]
  },
  {
    id: 'deepseek', label: 'DeepSeek', product: 'DeepSeek', direct: 'deepseek',
    note: 'Through GitHub or OpenRouter, or paste a DeepSeek API key under Advanced.',
    routes: [
      { via: 'github', provider: 'github', match: '^deepseek/', prefer: ['v3', 'r1'], model: 'deepseek/DeepSeek-V3-0324' },
      { via: 'openrouter', provider: 'openrouter', match: '^deepseek/', prefer: ['chat', 'v3', 'r1'], model: 'deepseek/deepseek-chat' }
    ]
  },
  {
    id: 'xai', label: 'xAI', product: 'Grok', direct: 'xai',
    note: 'Through GitHub or OpenRouter, or paste an xAI API key under Advanced.',
    routes: [
      { via: 'github', provider: 'github', match: '^xai/', prefer: [], model: 'xai/grok-3' },
      { via: 'openrouter', provider: 'openrouter', match: '^x-ai/', prefer: [], model: 'x-ai/grok-4' }
    ]
  },
  {
    id: 'cursor', label: 'Cursor', product: 'Cursor models',
    note: 'Cursor has no sign-in or API for other apps; its models work inside the Cursor editor only. The same models (GPT, Claude, Gemini) are available here through the vendors above.',
    routes: []
  }
];

/** How each sign-in is named on its button. */
export const SIGN_IN_LABELS = {
  google: 'Sign in with Google',
  github: 'Sign in with GitHub',
  openrouter: 'Sign in with OpenRouter',
  ollama: 'Use Ollama on this computer'
};

/** A vendor's sign-in routes, in the order they are offered. */
export function vendorRoutes(vendor) {
  return vendor?.routes || [];
}

const NOT_CHAT = /embed|audio|tts|whisper|transcribe|realtime|moderation|image|dall-e|search-preview/i;
const SMALL = /mini|nano|lite|small|tiny|\b[1-8]b\b/i;

/**
 * The vendor's model to use from a provider's live model list: one matching
 * the route's pattern, of a preferred kind, larger rather than mini, highest
 * version first. Falls back to the route's model id.
 * @param {{ id: string }[]} models
 * @param {{ match: string, prefer?: string[], model: string }} route
 */
export function pickVendorModel(models, route) {
  const re = new RegExp(route.match, 'i');
  const prefer = (route.prefer || []).map(p => p.toLowerCase());
  const version = id => Number((/(\d+(?:\.\d+)?)/.exec(id.replace(/^[^/]*\//, '')) || [])[1]) || 0;
  const rank = id => {
    const i = prefer.findIndex(p => id.toLowerCase().includes(p));
    return i < 0 ? prefer.length : i;
  };
  const candidates = (models || []).map(m => m.id).filter(id => id && re.test(id) && !NOT_CHAT.test(id) && !/:free$|preview|exp/i.test(id));
  if (!candidates.length) return route.model;
  candidates.sort((a, b) => rank(a) - rank(b) || Number(SMALL.test(a)) - Number(SMALL.test(b)) || version(b) - version(a) || a.localeCompare(b));
  return candidates[0];
}

/** Model id patterns on each vendor's own API. */
const DIRECT_MATCH = { openai: '^(gpt|o\\d)', anthropic: '^claude', gemini: '^gemini-', mistral: '^mistral', deepseek: '^deepseek', xai: '^grok' };

/** The vendor's own API as a route (used once its key was pasted), or null. */
export function directRoute(vendor) {
  if (!vendor?.direct || !DIRECT_MATCH[vendor.direct]) return null;
  const first = vendor.routes?.[0];
  return { via: 'key', provider: vendor.direct, match: DIRECT_MATCH[vendor.direct], prefer: first?.prefer || [], model: getHostedProvider(vendor.direct)?.defaultModel || '' };
}
