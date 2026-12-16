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
