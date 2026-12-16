/**
 * DesignForge AI - browser client for the AI connection API (/api/ai/*).
 *
 * The browser never holds a provider key: keys are pasted once, then cleaned,
 * tested, encrypted and kept on the server for the signed-in user. This
 * module only talks to our own server.
 */

const LEGACY_KEY = /^designforge_api_key_(.+)$/;

/** An error from the AI API, with the server's code and a next step. */
export class ConnectError extends Error {
  constructor(message, { status = 0, code = 'error', action = null, data = null } = {}) {
    super(message);
    this.name = 'ConnectError';
    this.status = status;
    this.code = code;
    this.action = action;
    this.data = data;
  }
}

async function request(method, path, body, { allow = [] } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch (err) {
    throw new ConnectError('The DesignForge server is not reachable. Start it with "npm start".', { code: 'offline' });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !allow.includes(res.status)) {
    throw new ConnectError(data.error || `Request failed (${res.status}).`, { status: res.status, code: data.code || 'error', action: data.action || null, data });
  }
  return { status: res.status, data };
}

export const aiConnect = {
  /** Sign-in state, each provider's status and the built-in allowance. */
  async status() { return (await request('GET', '/api/ai/status')).data; },
  /** Clean, check, test and save a key. Resolves with the server's answer, including 409 mismatches. */
  async saveKey({ provider, key = '', baseUrl = '', saveAs = undefined }) {
    const { status, data } = await request('POST', '/api/ai/keys', { provider, key, baseUrl, ...(saveAs ? { saveAs } : {}) }, { allow: [409, 400, 401, 402, 403, 404, 429, 502] });
    return { httpStatus: status, ...data };
  },
  async testKey(provider) { return (await request('POST', '/api/ai/keys/test', { provider })).data; },
  async removeKey(provider) { return (await request('DELETE', `/api/ai/keys?provider=${encodeURIComponent(provider)}`)).data; },
  async models(provider) { return (await request('GET', `/api/ai/models?provider=${encodeURIComponent(provider)}`)).data; },
  async chat(payload) { return (await request('POST', '/api/ai/chat', payload)).data; },
  async tokens(payload) { return (await request('POST', '/api/ai/tokens', payload)).data; },
  async popularModels() { return (await request('GET', '/api/ai/popular-models')).data.models || []; },
  async signOut() { return (await request('POST', '/api/auth/logout')).data; },
  signInUrl(returnTo = '/?settings=ai') { return `/api/auth/login?return=${encodeURIComponent(returnTo)}`; },
  connectOpenRouterUrl() { return '/api/auth/openrouter/start'; }
};

/**
 * Keys an earlier version saved in this browser's localStorage. Each one is
 * moved to the server (tested and encrypted there), then deleted from the
 * browser. A key the provider rejects is deleted too, and reported, so it is
 * never silently kept or silently dropped. Keys are kept for a later try only
 * when the server could not be asked (offline, not signed in).
 * @returns {Promise<Array<{ provider: string, outcome: 'moved'|'rejected'|'kept', message: string }>>}
 */
export async function migrateLegacyKeys(storage = globalThis.localStorage) {
  if (!storage) return [];
  const found = [];
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    const m = name && name.match(LEGACY_KEY);
    if (m && storage.getItem(name)) found.push(m[1]);
  }
  const results = [];
  for (const provider of found) {
    const key = storage.getItem(`designforge_api_key_${provider}`);
    const baseUrl = storage.getItem(`designforge_endpoint_${provider}`) || '';
    let answer;
    try {
      answer = await aiConnect.saveKey({ provider, key, baseUrl });
      if (answer.code === 'provider_mismatch') answer = await aiConnect.saveKey({ provider, key, baseUrl, saveAs: answer.detected });
    } catch (err) {
      results.push({ provider, outcome: 'kept', message: err.message });
      continue;
    }
    if (answer.saved) {
      results.push({ provider: answer.provider || provider, outcome: 'moved', message: answer.message });
    } else if (answer.code === 'key_rejected' || answer.code === 'empty_key' || answer.code === 'unknown_provider') {
      results.push({ provider, outcome: 'rejected', message: answer.error });
    } else {
      results.push({ provider, outcome: 'kept', message: answer.error || 'Not moved yet.' });
      continue;
    }
    storage.removeItem(`designforge_api_key_${provider}`);
    storage.removeItem(`designforge_endpoint_${provider}`);
  }
  return results;
}
