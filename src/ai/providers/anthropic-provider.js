/**
 * DesignForge AI - Anthropic (Claude) provider
 *
 * Runs in the browser but never talks to api.anthropic.com directly: requests
 * go to the local gateway (/api/llm/anthropic, see src/ai/server/llm_gateway.js),
 * which calls the Messages API with the Anthropic SDK and the key from the
 * server environment. A key typed into Settings is forwarded per request.
 */

import { BaseProvider } from './provider-base.js';
import { DESIGN_TOOLS_SCHEMA, ProviderError, explainProviderError, CancellationError, toolCallToOperation } from '../types.js';
import { getHostedProvider } from '../provider_catalog.js';

const CATALOG = getHostedProvider('anthropic');

const INSTRUCTIONS = `You are DesignForge AI, a design assistant that builds wireframes on the user's canvas by calling design tools.

Rules:
1. Call design tools to fulfil the request: InsertComponent for UI components, CreateNode for layout frames and text, UpdateNode / ApplyLayout for changes.
2. Follow the DESIGN SYSTEMS section: use its components and bind its tokens instead of inventing colours, radii or spacing.
3. Lay screens out with Auto-Layout (stack-horizontal / stack-vertical) so they stay responsive.
4. After the tool calls, explain the changes in one or two sentences.

Multi-screen journey rules (apply when the request describes multiple screens or a user flow):
5. Call CreatePage once per screen BEFORE its CreateNode calls. Assign a short 'id' (e.g. "login", "home").
6. Tag every CreateNode and InsertComponent with 'pageId' matching that screen's CreatePage id.
7. After all screens, call CreatePrototypeConnection for each navigation link:
   - sourceNodeId: id of the button/interactive element
   - targetPageId: the id from the destination screen's CreatePage
   - trigger: "click", action: "navigate"
8. Set isFlowStart: true on the first CreatePage with a descriptive flowName.
9. Use semantic screen names: "Login", "Dashboard", "Profile" — never "Screen 1".`;

export class AnthropicProvider extends BaseProvider {
  static get SUPPORTED_MODELS() {
    return CATALOG.models.map(m => m.id);
  }

  get SUPPORTED_MODELS() {
    return AnthropicProvider.SUPPORTED_MODELS;
  }

  constructor(config = {}) {
    super({ name: 'anthropic', model: config.model || CATALOG.defaultModel, ...config });
    this.gateway = config.gateway || '/api/llm/anthropic';
    this.label = CATALOG.label;
    // Blank endpoint = the gateway's configured upstream (ANTHROPIC_BASE_URL or the official API).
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
      return JSON.parse(text).error || text || response.statusText;
    } catch {
      return text || response.statusText;
    }
  }

  async listModels() {
    const response = await fetch(`${this.gateway}/models`, { headers: this.headers() });
    if (!response.ok) throw Object.assign(new Error(await this.readError(response)), { status: response.status });
    const data = await response.json();
    return (data.data || []).map(m => m.id);
  }

  async testConnection() {
    try {
      const models = await this.listModels();
      const note = models.includes(this.model) ? '' : ` (model "${this.model}" is not listed for this key)`;
      return { success: true, message: `Connected to Anthropic — ${models.length} model(s) available${note}. The key works; generating also needs credit on the account, which this test does not use.` };
    } catch (err) {
      return { success: false, message: explainProviderError(err.message, 'anthropic', err.status).message };
    }
  }

  buildRequest(prompt, context, options = {}) {
    const tools = (options.tools || DESIGN_TOOLS_SCHEMA).map(t => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters
    }));
    return {
      model: this.model,
      max_tokens: 16000,
      // Stable instructions + design-system brief first so they cache across
      // requests; the per-request canvas context goes in a separate block.
      system: [
        { type: 'text', text: `${INSTRUCTIONS}\n\n${options.designSystemBrief || ''}`, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: `Canvas context:\n${JSON.stringify(context)}` }
      ],
      messages: [{ role: 'user', content: prompt }],
      tools
    };
  }

  async generate(prompt, context, options = {}) {
    const { signal, onProgress } = options;
    this.lastUsage = null;
    this.checkSignal(signal);
    if (onProgress) onProgress({ step: 1, total: 3, message: `Asking ${this.model}...` });

    let response;
    try {
      response = await fetch(`${this.gateway}/messages`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(this.buildRequest(prompt, context, options)),
        signal
      });
    } catch (err) {
      if (err.name === 'AbortError') throw new CancellationError();
      throw new ProviderError(err.message, 'anthropic', null, err);
    }
    if (!response.ok) {
      throw new ProviderError(await this.readError(response), 'anthropic', response.status);
    }
    this.noteUsage(response);
    this.checkSignal(signal);
    if (onProgress) onProgress({ step: 2, total: 3, message: 'Reading design operations...' });

    const message = await response.json();
    if (message.stop_reason === 'refusal') {
      const reason = message.stop_details?.explanation || 'Claude declined this request.';
      throw new ProviderError(reason, 'anthropic', 200);
    }
    const operations = [];
    const text = [];
    for (const block of message.content || []) {
      if (block.type === 'tool_use') {
        operations.push(toolCallToOperation(block.name, block.input || {}));
      } else if (block.type === 'text' && block.text) {
        text.push(block.text);
      }
    }
    if (message.stop_reason === 'max_tokens' && !operations.length) {
      throw new ProviderError('The response hit the output limit before any design operation was produced. Try a smaller request.', 'anthropic', 200);
    }
    return {
      intent: prompt,
      explanation: text.join('\n').trim() || 'Completed requested design modifications.',
      operations,
      model: message.model
    };
  }
}
