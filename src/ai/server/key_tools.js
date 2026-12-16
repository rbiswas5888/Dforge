// @ts-check
/**
 * Pasted API keys: clean them, recognise the provider from the prefix, and
 * mask them for display. Pure functions, used by the server before a key is
 * tested and stored (src/ai/server/ai_api.js) and by the unit tests.
 */

/** Prefix → provider. Longer prefixes first: `sk-ant-` and `sk-or-` before `sk-`. */
const PREFIXES = [
  ['sk-ant-', 'anthropic'],
  ['sk-or-', 'openrouter'],
  ['AIza', 'gemini'],
  ['gsk_', 'groq'],
  ['xai-', 'xai'],
  ['github_pat_', 'github'],
  ['ghp_', 'github'],
  ['sk-', 'openai']
];

/** Providers whose keys always carry their own prefix, so a mismatch is certain. */
const DISTINCT_PREFIX = new Set(['anthropic', 'openrouter', 'gemini', 'groq', 'xai', 'github']);

const ZERO_WIDTH = /[​-‍⁠﻿­]/g;
const QUOTES = /^(['"`‘’“”])([\s\S]*)\1$/;
const SMART_QUOTES = /^[‘“]([\s\S]*)[’”]$/;

/**
 * Removes what copying a key tends to add. Returns the key and a sentence for
 * each fix, so the person can see what changed.
 * @param {unknown} raw
 * @returns {{ key: string, fixes: string[] }}
 */
export function cleanKey(raw) {
  let key = String(raw ?? '');
  const fixes = [];
  const fix = (pattern, replacement, message) => {
    const next = key.replace(pattern, replacement);
    if (next !== key) { key = next; if (!fixes.includes(message)) fixes.push(message); }
  };
  fix(ZERO_WIDTH, '', 'Removed invisible (zero-width) characters');
  key = key.trim();
  fix(/^export\s+/i, '', 'Removed "export" copied from a shell file');
  fix(/^authorization\s*:\s*bearer\s+/i, '', 'Removed the "Bearer" prefix');
  fix(/^[A-Za-z_][A-Za-z0-9_]*\s*[=:]\s*/, '', 'Removed the variable name copied from a .env file');
  fix(/\s*[;,]+$/, '', 'Removed a trailing semicolon or comma');
  const unquote = () => {
    const before = key;
    key = key.trim().replace(QUOTES, '$2').replace(SMART_QUOTES, '$1');
    if (key !== before.trim() && !fixes.includes('Removed surrounding quotes')) fixes.push('Removed surrounding quotes');
  };
  unquote();
  fix(/^(authorization\s*:\s*)?bearer\s+/i, '', 'Removed the "Bearer" prefix');
  fix(/\s+/g, '', 'Removed spaces and line breaks');
  unquote();
  return { key, fixes };
}

/**
 * The provider a key belongs to, from its prefix, or null when it has none
 * that is known.
 * @param {string} key
 * @returns {string|null}
 */
export function detectProvider(key) {
  const value = String(key || '');
  for (const [prefix, provider] of PREFIXES) if (value.startsWith(prefix)) return provider;
  return null;
}

/**
 * The provider the key clearly belongs to when it is not the one chosen, else
 * null. A bare `sk-` key is only a mismatch for providers whose keys have a
 * prefix of their own (DeepSeek and others also use `sk-`).
 * @param {string} chosen
 * @param {string} key
 * @returns {string|null}
 */
export function keyMismatch(chosen, key) {
  const detected = detectProvider(key);
  if (!detected || detected === chosen) return null;
  if (detected === 'openai' && !DISTINCT_PREFIX.has(chosen)) return null;
  return detected;
}

/**
 * `sk-ant…abcd`: enough to recognise a key, never enough to use it.
 * @param {string} key
 */
export function maskKey(key) {
  const value = String(key || '');
  if (value.length <= 12) return value ? `${value.slice(0, 2)}…` : '';
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}
