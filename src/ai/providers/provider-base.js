/**
 * DesignForge AI - Base Provider Adapter
 * Abstract interface for LLM inference providers with cancellation and streaming support
 */

import { CancellationError, ProviderError } from '../types.js';

export class BaseProvider {
  constructor(config = {}) {
    this.name = config.name || 'base';
    this.model = config.model || '';
    this.endpoint = config.endpoint || '';
    this.timeout = config.timeout || 30000;
    // Set from GET /api/ai/status: the signed-in user's key, a built-in key,
    // or a keyless local server. The browser never holds a key.
    this.connected = false;
    /** Tokens and cost of the last generate() call, from the gateway's x-df-* headers. */
    this.lastUsage = null;
  }

  /** Request headers for the gateway: no key, no endpoint (both live on the server). */
  headers() {
    return { 'Content-Type': 'application/json' };
  }

  /** Reads what a gateway reply used and cost. */
  noteUsage(response) {
    const h = response?.headers;
    if (!h?.get) return;
    const num = (name) => { const v = h.get(name); return v === null || v === '' ? NaN : Number(v); };
    const input = num('x-df-usage-input');
    const output = num('x-df-usage-output');
    const costHeader = h.get('x-df-cost-usd');
    if (!Number.isFinite(input) && !Number.isFinite(output) && costHeader === null) return;
    const prev = this.lastUsage || { inputTokens: 0, outputTokens: 0, costUSD: null, keySource: null };
    this.lastUsage = {
      inputTokens: prev.inputTokens + (Number.isFinite(input) ? input : 0),
      outputTokens: prev.outputTokens + (Number.isFinite(output) ? output : 0),
      costUSD: costHeader === null || costHeader === '' ? prev.costUSD : (prev.costUSD || 0) + Number(costHeader),
      keySource: h.get('x-df-key-source') || prev.keySource
    };
  }

  /**
   * Generates a structured design response or tool call plan
   * @param {string} prompt - User instruction
   * @param {Object} context - Document context
   * @param {Object} options - { signal: AbortSignal, onProgress: Function }
   * @returns {Promise<{ intent: string, explanation: string, operations: Array }>}
   */
  async generate(prompt, context, options = {}) {
    throw new Error('generate() must be implemented by provider subclasses');
  }

  /**
   * Tests connection to verify model endpoint and credentials
   */
  async testConnection() {
    throw new Error('testConnection() must be implemented by provider subclasses');
  }

  checkSignal(signal) {
    if (signal && signal.aborted) {
      throw new CancellationError();
    }
  }
}
