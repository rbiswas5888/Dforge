/**
 * DesignForge AI - Google Gemini API Provider Adapter
 * Gemini 2.x models with function declarations, through the local AI gateway
 */

import { BaseProvider } from './provider-base.js';
import { DESIGN_TOOLS_SCHEMA, ProviderError, explainProviderError, CancellationError, toolCallToOperation } from '../types.js';
import { getHostedProvider } from '../provider_catalog.js';

/**
 * Gemini function declarations accept only an OpenAPI subset of JSON Schema:
 * drop keys it rejects (additionalProperties, pattern) and collapse union
 * types such as ['string', 'number'] to their first member.
 */
export function toGeminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties' || key === 'pattern' || key === '$schema') continue;
    if (key === 'type' && Array.isArray(value)) { out.type = value[0]; continue; }
    if (key === 'properties' && value && typeof value === 'object') {
      out.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toGeminiSchema(v)]));
      continue;
    }
    out[key] = (value && typeof value === 'object') ? toGeminiSchema(value) : value;
  }
  return out;
}

const CATALOG = getHostedProvider('gemini');

export class GeminiProvider extends BaseProvider {
  static defaultEndpoint() {
    return CATALOG.upstream;
  }

  static get SUPPORTED_MODELS() {
    return CATALOG.models.map(m => m.id);
  }

  get SUPPORTED_MODELS() {
    return GeminiProvider.SUPPORTED_MODELS;
  }

  constructor(config = {}) {
    super({
      name: 'gemini',
      model: config.model || CATALOG.defaultModel,
      ...config
    });
    this.label = CATALOG.label;
    this.temperature = config.temperature !== undefined ? config.temperature : 0.2;
    // Requests go through the local gateway, which attaches the key from
    // .env.local (GEMINI_API_KEY) or the one typed into Settings.
    this.gateway = config.gateway || '/api/llm/gemini';
    this.endpoint = config.endpoint || '';
    this.serverKey = false;
  }

  setEndpoint(value) {
    this.endpoint = value || '';
  }

  get isConfigured() {
    if (this.catalog?.requiresEndpoint) return Boolean(this.connected || this.serverEndpoint);
    return Boolean(this.connected || this.serverKey);
  }


  async readError(response) {
    const text = await response.text().catch(() => '');
    try {
      const data = JSON.parse(text);
      return data.error?.message || data.error || text || response.statusText;
    } catch {
      return text || response.statusText;
    }
  }

  async listModels() {
    const response = await fetch(`${this.gateway}/models?pageSize=200`, { headers: this.headers() });
    if (!response.ok) throw Object.assign(new Error(await this.readError(response)), { status: response.status });
    const data = await response.json();
    return (data.models || [])
      .filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map(m => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
  }

  async testConnection() {
    try {
      const models = await this.listModels();
      return { success: true, message: `Connected to Gemini — ${models.length} model(s) available. The key works; generating also needs credit on the account, which this test does not use.` };
    } catch (err) {
      return { success: false, message: explainProviderError(err.message, 'gemini', err.status).message };
    }
  }

  async generate(prompt, context, options = {}) {
    const { signal, onProgress } = options;
    this.lastUsage = null;
    this.checkSignal(signal);

    if (onProgress) onProgress({ step: 1, total: 3, message: `Contacting Gemini API (${this.model})...` });

    // Format Gemini function declarations
    const functionDeclarations = (options.tools || DESIGN_TOOLS_SCHEMA).map(t => ({
      name: t.name,
      description: t.description,
      parameters: toGeminiSchema(t.parameters)
    }));

    const url = `${this.gateway}/models/${encodeURIComponent(this.model)}:generateContent`;

    const requestBody = {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `You are DesignForge AI. You operate on an active design document by calling design tools.
Document Context:
${JSON.stringify(context, null, 2)}

${options.designSystemBrief || ''}

User Request: "${prompt}"

Produce structured design operations by calling available tools: InsertComponent for UI components from the design systems above, CreateNode for layout frames and text (bind project tokens with tokenBindings).

Multi-screen journey rules (apply when the request describes multiple screens or a user flow):
- Call CreatePage for each screen before its CreateNode calls. Assign short 'id' values (e.g. "login", "home").
- Tag every CreateNode/InsertComponent with 'pageId' matching its screen's CreatePage id.
- After all screens, call CreatePrototypeConnection to wire navigation:
  sourceNodeId: id of the button, targetPageId: the destination's CreatePage id, trigger: "click", action: "navigate".
- Set isFlowStart: true on the first CreatePage with a descriptive flowName.
- Use semantic screen names: "Login", "Dashboard", "Profile" — never "Screen 1".`
            }
          ]
        }
      ],
      tools: [{ functionDeclarations }]
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(requestBody),
        signal
      });

      if (!response.ok) {
        throw new ProviderError(await this.readError(response), 'gemini', response.status);
      }
      this.noteUsage(response);

      this.checkSignal(signal);
      if (onProgress) onProgress({ step: 2, total: 3, message: 'Processing Gemini response...' });

      const data = await response.json();
      const candidate = data.candidates?.[0];
      const parts = candidate?.content?.parts || [];

      const operations = [];
      let explanation = '';

      for (const part of parts) {
        if (part.text) {
          explanation += part.text;
        }
        if (part.functionCall) {
          operations.push(toolCallToOperation(part.functionCall.name, part.functionCall.args || {}));
        }
      }

      return {
        intent: prompt,
        explanation: explanation.trim() || 'Executed design modifications with Gemini.',
        operations
      };
    } catch (err) {
      if (err.name === 'AbortError') throw new CancellationError();
      if (err instanceof ProviderError || err instanceof CancellationError) throw err;
      throw new ProviderError(err.message, 'gemini', null, err);
    }
  }
}
