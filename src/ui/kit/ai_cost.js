/**
 * Tokens and cost in the AI panel: a live meter under the prompt, a cost line
 * on every reply, a running total for the conversation, and the token & cost
 * calculator. Counting and prices come from the server (POST /api/ai/tokens).
 */
import { h, replaceChildren, icon, button, field, textInput, select } from './dom.js';
import { openDialog } from './overlays.js';

const METHOD_LABEL = { exact: 'Exact', tokenizer: 'Tokenizer', estimate: 'Estimate' };
const SOURCE_LABEL = { user: 'your key', builtin: 'built-in', none: 'no key', oauth: 'OpenRouter' };

export function formatTokens(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1e4) return `${Math.round(v / 1e3)}K`;
  return v.toLocaleString('en-US');
}

export function formatUSD(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return 'price unknown';
  const v = Number(n);
  if (v === 0) return '$0';
  if (v < 0.0001) return '<$0.0001';
  if (v < 0.01) return `$${v.toFixed(4)}`;
  if (v < 1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

/**
 * Meter under a prompt box: tokens, share of the context window, estimated
 * cost of the next message. Updates 400 ms after typing stops.
 * @param {{ input: HTMLTextAreaElement, connect: any, getTarget: () => ({ provider: string, model: string } | null),
 *           getSystem?: () => string, replyTokens?: number }} options
 */
export function mountTokenMeter({ input, connect, getTarget, getSystem = () => '', replyTokens = 1000 }) {
  const el = h('div', { class: 'df-token-meter', id: 'aiTokenMeter', role: 'status', 'aria-live': 'polite' });
  input.insertAdjacentElement('afterend', el);
  let timer = null;
  let seq = 0;
  const draw = (state) => {
    if (!state) { replaceChildren(el); el.hidden = true; return; }
    el.hidden = false;
    const share = state.contextShare;
    replaceChildren(el,
      h('span', { class: 'df-token-count', 'data-tokens': String(state.inputTokens) }, `${formatTokens(state.inputTokens)} tokens`),
      share !== null && share !== undefined
        ? h('span', { class: 'df-token-share', title: `${(share * 100).toFixed(1)}% of the ${formatTokens(state.contextWindow)}-token context window` },
          h('span', { class: ['df-progress-bar', share > 0.8 ? 'is-warning' : ''] }, h('i', { style: { width: `${Math.min(100, Math.max(1, share * 100)).toFixed(1)}%` } })),
          `${share < 0.001 ? '<0.1' : (share * 100).toFixed(1)}% of ${formatTokens(state.contextWindow)}`)
        : null,
      h('span', { class: 'df-token-cost', title: `Input plus a ${formatTokens(replyTokens)}-token reply. ${state.method === 'estimate' ? 'Token count is an estimate for this model.' : ''}` },
        `next message ≈ ${formatUSD(state.costPerRequestUSD)}`),
      state.method !== 'exact' ? h('small', { class: 'df-muted' }, METHOD_LABEL[state.method] || '') : null);
  };
  const update = async () => {
    const text = input.value;
    const target = getTarget();
    if (!text.trim() || !target?.provider || !target?.model) { draw(null); return; }
    const mine = ++seq;
    try {
      const { results } = await connect.tokens({ system: getSystem() || undefined, messages: [{ role: 'user', content: text }], expectedOutputTokens: replyTokens, requests: 1, targets: [target] });
      if (mine === seq) draw(results?.[0] && !results[0].error ? results[0] : null);
    } catch {
      if (mine === seq) draw(null);
    }
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(update, 400); };
  input.addEventListener('input', schedule);
  el.hidden = true;
  return { el, refresh: schedule, destroy: () => { clearTimeout(timer); input.removeEventListener('input', schedule); el.remove(); } };
}

/** "1,234 in · 456 out · $0.0123 · your key" under a reply. */
export function costLine(usage) {
  if (!usage) return null;
  return h('div', { class: 'ai-cost-line', 'data-cost': usage.costUSD ?? '' },
    icon('Calculator', { size: 12 }),
    ` ${formatTokens(usage.inputTokens)} in · ${formatTokens(usage.outputTokens)} out · ${formatUSD(usage.costUSD)}${usage.keySource ? ` · ${SOURCE_LABEL[usage.keySource] || usage.keySource}` : ''}`);
}

/** Adds a reply's usage to a running total and returns the new total. */
export function addToTotal(total, usage) {
  const t = total || { replies: 0, inputTokens: 0, outputTokens: 0, costUSD: 0, unknown: false };
  if (!usage) return t;
  return {
    replies: t.replies + 1,
    inputTokens: t.inputTokens + (usage.inputTokens || 0),
    outputTokens: t.outputTokens + (usage.outputTokens || 0),
    costUSD: t.costUSD + (Number.isFinite(usage.costUSD) ? usage.costUSD : 0),
    unknown: t.unknown || !Number.isFinite(usage.costUSD)
  };
}

export function totalText(total) {
  if (!total?.replies) return '';
  return `This conversation: ${total.replies} repl${total.replies === 1 ? 'y' : 'ies'} · ${formatTokens(total.inputTokens + total.outputTokens)} tokens · ${formatUSD(total.costUSD)}${total.unknown ? '+' : ''}`;
}

/**
 * Token & cost calculator: paste text, set the reply length and number of
 * requests, add models, compare. Rows sort by total cost.
 * @param {{ connect: any, providers: Array<{ id: string, label: string, defaultModel?: string }>, initialTargets?: Array<{ provider: string, model: string }>, initialText?: string }} options
 */
export function openTokenCalculator({ connect, providers, initialTargets = [], initialText = '' }) {
  const state = {
    text: initialText,
    system: '',
    output: 800,
    requests: 1000,
    exact: false,
    targets: initialTargets.filter(t => t.provider && t.model).slice(0, 25),
    rows: null,
    busy: false,
    error: ''
  };
  const add = { provider: providers[0]?.id || 'openai', model: providers[0]?.defaultModel || '' };
  const body = h('div', { class: 'df-calc', 'data-testid': 'token-calculator' });
  let seq = 0;

  const run = async () => {
    if (!state.targets.length) { state.rows = null; draw(); return; }
    const mine = ++seq;
    state.busy = true; state.error = '';
    drawResults();
    try {
      const { results } = await connect.tokens({ system: state.system || undefined, messages: state.text ? [{ role: 'user', content: state.text }] : [], expectedOutputTokens: state.output, requests: state.requests, exact: state.exact, targets: state.targets });
      if (mine !== seq) return;
      state.rows = results;
    } catch (err) {
      if (mine !== seq) return;
      state.error = err.message;
    } finally {
      if (mine === seq) { state.busy = false; drawResults(); }
    }
  };
  let timer = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(run, 400); };

  const results = h('div', { id: 'tokenCalcResults' });
  const drawResults = () => {
    if (state.error) { replaceChildren(results, h('div', { class: 'df-alert df-alert-error' }, state.error)); return; }
    if (!state.targets.length) { replaceChildren(results, h('p', { class: 'df-muted' }, 'Add models to compare.')); return; }
    if (!state.rows) { replaceChildren(results, h('p', { class: 'df-muted' }, state.busy ? 'Counting…' : '')); return; }
    const rows = state.rows.map((r, i) => ({ ...r, i })).sort((a, b) => (a.totalCostUSD ?? Infinity) - (b.totalCostUSD ?? Infinity));
    const cheapest = rows.find(r => Number.isFinite(r.totalCostUSD))?.i;
    const label = (r) => providers.find(p => p.id === r.provider)?.label || r.provider;
    replaceChildren(results,
      h('table', { class: 'df-table df-table-dense', 'aria-busy': state.busy ? 'true' : 'false' },
        h('thead', {}, h('tr', {}, ['Model', 'Input', 'Output', 'Count', 'Price / 1M (in · out)', 'Per request', `Total (${state.requests.toLocaleString('en-US')})`, ''].map(t => h('th', {}, t)))),
        h('tbody', {}, rows.map(r => h('tr', { 'data-calc-row': `${r.provider}:${r.model}` },
          h('td', {}, h('div', { class: 'df-two-line' }, h('strong', {}, r.model), h('small', {}, label(r))), r.i === cheapest ? h('span', { class: 'df-chip df-chip-success', 'data-badge': 'cheapest' }, 'Cheapest') : null),
          h('td', {}, r.error ? '—' : formatTokens(r.inputTokens), r.contextShare !== null && r.contextShare !== undefined ? h('small', { class: 'df-muted' }, ` ${(r.contextShare * 100).toFixed(1)}%`) : null),
          h('td', {}, r.error ? '—' : formatTokens(r.outputTokens)),
          h('td', {}, r.error ? h('span', { class: 'df-danger-text' }, r.error) : h('span', { class: ['df-chip', r.method === 'exact' ? 'df-chip-success' : r.method === 'tokenizer' ? 'df-chip-info' : 'df-chip-default'], 'data-badge': r.method, title: r.note || '' }, METHOD_LABEL[r.method] || r.method)),
          h('td', {}, r.price ? `$${r.price.input} · $${r.price.output}` : h('span', { class: 'df-muted', title: 'Not in the OpenRouter price list; add it to config/ai-prices.json' }, 'unknown')),
          h('td', {}, formatUSD(r.costPerRequestUSD)),
          h('td', {}, h('strong', {}, formatUSD(r.totalCostUSD))),
          h('td', {}, h('button', { type: 'button', class: 'df-icon-btn', 'aria-label': `Remove ${r.model}`, onClick: () => { state.targets.splice(state.targets.findIndex(t => t.provider === r.provider && t.model === r.model), 1); state.rows = state.rows.filter(x => !(x.provider === r.provider && x.model === r.model)); drawResults(); } }, icon('X', { size: 14 }))))))),
      h('p', { class: 'df-muted df-mt' }, 'Prices: OpenRouter, refreshed every 6 hours (config/ai-prices.json overrides). Counts: Exact uses the provider\'s counter; Tokenizer is OpenAI\'s o200k_base; Estimate uses the same tokenizer for other models.'));
  };

  const draw = () => {
    const modelInput = textInput({ id: 'tokenCalcModel', value: add.model, placeholder: 'Model id, e.g. gpt-4o', autocomplete: 'off', spellcheck: 'false', onInput: (e) => { add.model = e.target.value.trim(); } });
    replaceChildren(body,
      field('Text to send', textInput({ id: 'tokenCalcText', multiline: true, rows: 6, value: state.text, placeholder: 'Paste a prompt, a document or a conversation…', onInput: (e) => { state.text = e.target.value; later(); } })),
      h('div', { class: 'df-grid-2' },
        field('Expected reply length (tokens)', textInput({ id: 'tokenCalcOutput', type: 'number', min: '0', value: String(state.output), onInput: (e) => { state.output = Math.max(0, Number(e.target.value) || 0); later(); } })),
        field('Number of requests', textInput({ id: 'tokenCalcRequests', type: 'number', min: '1', value: String(state.requests), onInput: (e) => { state.requests = Math.max(1, Number(e.target.value) || 1); later(); } }))),
      h('label', { class: 'df-row df-mt' }, h('input', { type: 'checkbox', id: 'tokenCalcExact', checked: state.exact, onChange: (e) => { state.exact = e.target.checked; later(); } }), ' Exact counts where the provider offers them (Anthropic, Gemini; uses your connection)'),
      h('div', { class: 'df-row df-align-end df-mt' },
        field('Provider', select(providers.map(p => ({ value: p.id, label: p.label })), { id: 'tokenCalcProvider', value: add.provider, onChange: (e) => { add.provider = e.target.value; add.model = providers.find(p => p.id === add.provider)?.defaultModel || ''; draw(); } })),
        field('Model', modelInput),
        button('Add', { id: 'btnTokenCalcAdd', iconName: 'Plus', onClick: () => {
          if (!add.model || state.targets.some(t => t.provider === add.provider && t.model === add.model)) return;
          state.targets.push({ provider: add.provider, model: add.model });
          run();
        } }),
        button('Add latest popular models', { id: 'btnTokenCalcPopular', iconName: 'Sparkles', onClick: async () => {
          try {
            const popular = await connect.popularModels();
            for (const m of popular) if (!state.targets.some(t => t.provider === m.provider && t.model === m.model)) state.targets.push({ provider: m.provider, model: m.model });
            run();
          } catch (err) { state.error = err.message; drawResults(); }
        } })),
      results);
    drawResults();
  };
  draw();
  const dialog = openDialog({ title: 'Token & cost calculator', description: 'Compare what a prompt costs across models.', body, size: 'xl', testId: 'token-calculator-dialog', id: 'tokenCalculatorDialog' });
  if (state.targets.length) run();
  return dialog;
}
