// @ts-check
/**
 * Token counts for the meter, the calculator and cost estimates.
 *
 *   exact      the provider's own counter (Anthropic count_tokens, Gemini
 *              countTokens), when asked for and a key is available
 *   tokenizer  js-tiktoken o200k_base for OpenAI models, plus the chat
 *              format's overhead (about 4 tokens per message, 3 for the reply)
 *   estimate   the same tokenizer for every other model; their tokenizers
 *              differ, so the number is labelled an estimate
 *
 * @typedef {'exact'|'tokenizer'|'estimate'} CountMethod
 * @typedef {{ role: string, content: string }} Msg
 */

/** @type {Promise<((text: string) => number)>|null} */
let encoderPromise = null;

/** o200k_base, loaded on first use (the rank table is large). */
export function loadEncoder() {
  encoderPromise ||= (async () => {
    try {
      const { Tiktoken } = await import('js-tiktoken/lite');
      const ranks = (await import('js-tiktoken/ranks/o200k_base')).default;
      const enc = new Tiktoken(ranks);
      return (text) => (text ? enc.encode(text).length : 0);
    } catch {
      // js-tiktoken not installed: about 4 characters per token.
      return (text) => Math.ceil(String(text || '').length / 4);
    }
  })();
  return encoderPromise;
}

/** Whether a provider + model uses OpenAI's tokenizer. */
export function usesOpenAiTokenizer(provider, model) {
  const m = String(model || '').toLowerCase();
  return provider === 'openai' || m.startsWith('openai/') || (provider === 'openai_compatible' && /^(gpt-|o\d)/.test(m));
}

/**
 * Chat-format token count with o200k_base.
 * @param {{ system?: string, messages: Msg[] }} input
 */
export async function tokenizerCount({ system = '', messages }) {
  const count = await loadEncoder();
  let total = 3; // the reply is primed with <|start|>assistant<|message|>
  if (system) total += count(system) + 4;
  for (const m of messages || []) total += count(String(m.content || '')) + 4;
  return total;
}

/**
 * @param {{ system?: string, messages: Msg[] }} input
 * @param {{ provider: string, model: string }} target
 * @param {{ exact?: boolean, exactCounter?: (() => Promise<number>) | null }} [options]
 * @returns {Promise<{ inputTokens: number, method: CountMethod, note?: string }>}
 */
export async function countInputTokens(input, target, { exact = false, exactCounter = null } = {}) {
  if (exact && exactCounter) {
    try {
      return { inputTokens: await exactCounter(), method: 'exact' };
    } catch (err) {
      const inputTokens = await tokenizerCount(input);
      return { inputTokens, method: usesOpenAiTokenizer(target.provider, target.model) ? 'tokenizer' : 'estimate', note: `Exact count failed: ${/** @type {Error} */ (err).message}` };
    }
  }
  return { inputTokens: await tokenizerCount(input), method: usesOpenAiTokenizer(target.provider, target.model) ? 'tokenizer' : 'estimate' };
}
