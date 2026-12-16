/**
 * DesignForge AI - OpenAI & OpenAI-compatible provider
 *
 * One adapter for every provider that speaks POST /chat/completions with tool
 * calls: OpenAI, Mistral, Groq, DeepSeek, xAI, OpenRouter, Together and custom
 * endpoints (LM Studio, vLLM, LiteLLM, Azure OpenAI, ...).
 *
 * Requests go to the local gateway (/api/llm/<id>), which attaches the key
 * from the server environment (.env.local) or the one typed into Settings,
 * so keys and endpoints never need to be in source control.
 */

import { BaseProvider } from './provider-base.js';
import { DESIGN_TOOLS_SCHEMA, ProviderError, explainProviderError, CancellationError, toolCallToOperation } from '../types.js';
import { getHostedProvider } from '../provider_catalog.js';

// Reasoning models reject a custom temperature.
const FIXED_TEMPERATURE = /^(o\d|gpt-5|deepseek-reasoner)/;

export class OpenAIProvider extends BaseProvider {
  static defaultEndpoint() {
    return getHostedProvider('openai').upstream;
  }

  static get SUPPORTED_MODELS() {
    return getHostedProvider('openai').models.map(m => m.id);
  }

  get SUPPORTED_MODELS() {
    return (this.catalog?.models || []).map(m => m.id);
  }

  constructor(config = {}) {
    const name = config.name || 'openai';
    const catalog = getHostedProvider(name) || getHostedProvider('openai');
    super({
      name,
      model: config.model || catalog.defaultModel,
      temperature: config.temperature !== undefined ? config.temperature : 0.2,
      ...config,
      name
    });
    this.catalog = catalog;
    this.label = catalog.label;
    this.temperature = config.temperature !== undefined ? config.temperature : 0.2;
    this.gateway = config.gateway || `/api/llm/${name}`;
    // Blank endpoint = the gateway's configured upstream (<ENV>_BASE_URL or the official API).
    this.endpoint = config.endpoint || '';
    this.serverKey = false;
    this.serverEndpoint = false;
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
    const response = await fetch(`${this.gateway}/models`, { headers: this.headers() });
    if (!response.ok) throw Object.assign(new Error(await this.readError(response)), { status: response.status });
    const data = await response.json();
    return (data.data || []).map(m => m.id).filter(Boolean).sort();
  }

  async testConnection() {
    try {
      const models = await this.listModels();
      return { success: true, message: `Connected to ${this.label} — ${models.length} model(s) available. The key works; generating also needs credit on the account, which this test does not use.` };
    } catch (err) {
      return { success: false, message: explainProviderError(err.message, this.label, err.status).message };
    }
  }

  async generate(prompt, context, options = {}) {
    const { signal, onProgress } = options;
    this.lastUsage = null;
    this.checkSignal(signal);

    if (onProgress) onProgress({ step: 1, total: 3, message: `Connecting to ${this.model}...` });

    const tools = (options.tools || DESIGN_TOOLS_SCHEMA).map(t => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters
      }
    }));

    const messages = [
      {
        role: 'system',
        content: `You are DesignForge AI, a native design platform model. You operate on the user's active canvas document by calling design tools.
Canvas context:
${JSON.stringify(context, null, 2)}

${options.designSystemBrief || ''}

Rules:
1. Call design tools to fulfil the request: InsertComponent for UI components, CreateNode for layout frames and text, UpdateNode / ApplyLayout for changes.
2. Follow the DESIGN SYSTEMS section above: use its components and bind its tokens.
3. Keep layout responsive using Auto-Layout stack-horizontal or stack-vertical.
4. Always provide an explanation of the changes made.

Multi-screen journey rules (apply when the request describes multiple screens or a user flow):
5. Call CreatePage once per screen BEFORE its CreateNode calls. Assign a short 'id' (e.g. "login", "home").
6. Tag every CreateNode and InsertComponent with 'pageId' matching that screen's CreatePage id.
7. After all screens, call CreatePrototypeConnection for each navigation link:
   - sourceNodeId: id of the button/interactive element
   - targetPageId: the id from the destination screen's CreatePage
   - trigger: "click", action: "navigate"
8. Set isFlowStart: true on the first CreatePage with a descriptive flowName.
9. Use semantic screen names: "Login", "Dashboard", "Profile" — never "Screen 1".`
      },
      {
        role: 'user',
        content: prompt
      }
    ];

    const body = {
      model: this.model,
      messages,
      tools,
      tool_choice: 'auto'
    };
    if (!FIXED_TEMPERATURE.test(this.model)) body.temperature = this.temperature;

    try {
      const response = await fetch(`${this.gateway}/chat/completions`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
        signal
      });

      if (!response.ok) {
        throw new ProviderError(await this.readError(response), this.name, response.status);
      }

      this.noteUsage(response);
      this.checkSignal(signal);
      if (onProgress) onProgress({ step: 2, total: 3, message: 'Parsing structured operations...' });

      const data = await response.json();
      const choice = data.choices?.[0];
      const toolCalls = choice?.message?.tool_calls || [];
      const explanation = choice?.message?.content || 'Completed requested design modifications.';

      const operations = [];
      for (const tc of toolCalls) {
        try {
          const args = typeof tc.function.arguments === 'string' ? JSON.parse(tc.function.arguments) : (tc.function.arguments || {});
          operations.push(toolCallToOperation(tc.function.name, args));
        } catch (e) {
          console.warn('Failed to parse tool call arguments:', tc);
        }
      }

      return {
        intent: prompt,
        explanation,
        operations
      };
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new CancellationError();
      }
      if (err instanceof ProviderError || err instanceof CancellationError) {
        throw err;
      }
      throw new ProviderError(err.message, this.name, null, err);
    }
  }
}
