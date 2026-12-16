// @ts-check
/**
 * "Sign in with Google" for Gemini and "Sign in with GitHub" for GitHub Models:
 * OAuth sign-ins that give DesignForge a token to call the vendor's AI for the
 * signed-in person, with no key to copy.
 *
 *   GET /api/auth/link/:id/start      → the vendor's consent page (PKCE + signed state)
 *   GET /api/auth/link/:id/callback   → exchanges the code, stores the token encrypted
 *
 * Tokens are kept like pasted keys (encrypted per user and provider), as JSON:
 *   { t: 'oauth', link, access, refresh?, exp? }   exp in epoch seconds
 * and are refreshed shortly before they expire.
 *
 * Each sign-in needs an OAuth client registered by whoever runs the server, in
 * .env.local (see .env.example). Without one the sign-in is shown as "not set up".
 *
 * Why not OpenAI, Anthropic or Cursor: none of them offers a sign-in that lets
 * another app use a person's account (ChatGPT and Claude subscriptions cover
 * their own apps only). Their models are reached through GitHub Models,
 * OpenRouter or an API key instead.
 */
import crypto from 'node:crypto';
import { encrypt, sign, verify, cookie, appendCookie, parseCookies, pkceChallenge, pkceVerifier } from './secrets.js';
import { appUrl } from './identity.js';

/**
 * @typedef {{ id: string, provider: string, label: string, authUrl: string, tokenUrl: string,
 *   env: string, scopes: string, authParams?: Record<string, string>, setupUrl: string }} LinkSpec
 */

/** @type {Record<string, LinkSpec>} */
export const LINKS = {
  google: {
    id: 'google', provider: 'gemini', label: 'Google',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    env: 'GOOGLE_AI_OAUTH',
    // The Gemini API's OAuth scope (ai.google.dev/gemini-api/docs/oauth).
    scopes: 'https://www.googleapis.com/auth/generative-language.retriever',
    authParams: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
    setupUrl: 'https://ai.google.dev/gemini-api/docs/oauth'
  },
  github: {
    id: 'github', provider: 'github', label: 'GitHub',
    authUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    env: 'GITHUB_MODELS_OAUTH',
    // A GitHub App with the "Models: read" permission: its user tokens carry that permission.
    scopes: '',
    setupUrl: 'https://docs.github.com/en/github-models'
  }
};

/** The link a provider's sign-in uses, if any. */
export function linkForProvider(provider) {
  return Object.values(LINKS).find(l => l.provider === provider) || null;
}

/** A stored OAuth token, or null when the stored value is a plain key. */
export function parseLinkToken(value) {
  if (typeof value !== 'string' || !value.startsWith('{"t":"oauth"')) return null;
  try {
    const data = JSON.parse(value);
    return data && data.t === 'oauth' && typeof data.access === 'string' ? data : null;
  } catch {
    return null;
  }
}

const aad = (userId, provider) => `${userId}|${provider}`;

/**
 * @param {{
 *   env?: Record<string, string|undefined>,
 *   store: import('./key_store.js').KeyStore,
 *   identity: { resolveUser(req: any): any },
 *   encryptionKey: Buffer, signingKey: Buffer,
 *   fetchImpl?: typeof fetch
 * }} options
 */
export function createAccountLinks({ env = process.env, store, identity, encryptionKey, signingKey, fetchImpl = globalThis.fetch }) {
  /** @param {LinkSpec} link */
  const client = link => ({
    id: String(env[`${link.env}_CLIENT_ID`] || '').trim(),
    secret: String(env[`${link.env}_CLIENT_SECRET`] || '').trim(),
    scopes: String(env[`${link.env}_SCOPES`] || link.scopes).trim()
  });
  const configured = id => Boolean(LINKS[id] && client(LINKS[id]).id && client(LINKS[id]).secret);
  const cookieName = id => `df_link_${id}`;
  const cookiePath = id => `/api/auth/link/${id}`;

  function redirect(res, location) {
    res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
    res.end();
  }
  const fail = (res, message) => redirect(res, `/?settings=ai&connect_error=${encodeURIComponent(message)}`);

  /** POSTs a form to the vendor's token endpoint. */
  async function tokenRequest(link, params) {
    const c = client(link);
    const r = await fetchImpl(link.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, ...params }).toString(),
      signal: AbortSignal.timeout(15000)
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.error || !data.access_token) {
      const why = data.error_description || data.error || `HTTP ${r.status}`;
      throw Object.assign(new Error(`${link.label} did not issue a token (${why}).`), { code: data.error || 'token_error' });
    }
    return data;
  }

  const tokenRecord = (link, data, previous = null) => JSON.stringify({
    t: 'oauth', link: link.id,
    access: String(data.access_token),
    ...(data.refresh_token || previous?.refresh ? { refresh: String(data.refresh_token || previous.refresh) } : {}),
    ...(Number(data.expires_in) > 0 ? { exp: Math.floor(Date.now() / 1000) + Number(data.expires_in) } : {})
  });

  async function save(userId, link, value) {
    await store.putKey({ userId, provider: link.provider, ciphertext: encrypt(encryptionKey, value, aad(userId, link.provider)), baseUrl: null, source: `oauth-${link.id}`, updatedAt: new Date().toISOString() });
  }

  /**
   * The access token to use now, refreshing it when it is about to expire.
   * @param {string} userId
   * @param {ReturnType<typeof parseLinkToken>} token
   * @returns {Promise<string>}
   */
  async function accessToken(userId, token) {
    if (!token) return '';
    const link = LINKS[token.link];
    const soon = Math.floor(Date.now() / 1000) + 60;
    if (!token.exp || token.exp > soon || !link) return token.access;
    if (!token.refresh || !configured(link.id)) {
      throw Object.assign(new Error(`Your ${link.label} sign-in has expired. Sign in with ${link.label} again in Settings › AI.`), { code: 'link_expired', link: link.id });
    }
    let data;
    try {
      data = await tokenRequest(link, { grant_type: 'refresh_token', refresh_token: token.refresh });
    } catch {
      throw Object.assign(new Error(`Your ${link.label} sign-in has expired. Sign in with ${link.label} again in Settings › AI.`), { code: 'link_expired', link: link.id });
    }
    await save(userId, link, tokenRecord(link, data, token));
    return String(data.access_token);
  }

  function start(req, res, link) {
    const user = identity.resolveUser(req);
    if (!user) return fail(res, `Sign in to DesignForge first, then sign in with ${link.label}.`);
    if (!configured(link.id)) return fail(res, `Sign in with ${link.label} is not set up on this server. Its administrator adds ${link.env}_CLIENT_ID and ${link.env}_CLIENT_SECRET (see .env.example).`);
    const c = client(link);
    const verifier = pkceVerifier();
    const state = crypto.randomBytes(16).toString('base64url');
    const base = appUrl(env, req);
    appendCookie(res, cookie(cookieName(link.id), sign(signingKey, { v: verifier, s: state, uid: user.id, exp: Math.floor(Date.now() / 1000) + 600 }), { maxAge: 600, path: cookiePath(link.id), secure: base.startsWith('https://') }));
    const target = new URL(link.authUrl);
    target.search = new URLSearchParams({
      client_id: c.id, redirect_uri: `${base}${cookiePath(link.id)}/callback`, response_type: 'code', state,
      code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256',
      ...(c.scopes ? { scope: c.scopes } : {}),
      ...(link.authParams || {})
    }).toString();
    redirect(res, target.href);
  }

  async function callback(req, res, link, url) {
    const flow = verify(signingKey, parseCookies(req.headers.cookie)[cookieName(link.id)]);
    appendCookie(res, cookie(cookieName(link.id), '', { maxAge: 0, path: cookiePath(link.id) }));
    const user = identity.resolveUser(req);
    if (url.searchParams.get('error')) return fail(res, `${link.label} sign-in was cancelled (${url.searchParams.get('error')}).`);
    const code = url.searchParams.get('code');
    if (!code) return fail(res, `${link.label} did not send a code. Try signing in again.`);
    if (!flow?.v || !user || flow.uid !== user.id || flow.s !== url.searchParams.get('state')) {
      return fail(res, `The ${link.label} sign-in expired or was started in another browser. Try again.`);
    }
    let data;
    try {
      data = await tokenRequest(link, { grant_type: 'authorization_code', code, redirect_uri: `${appUrl(env, req)}${cookiePath(link.id)}/callback`, code_verifier: flow.v });
    } catch (err) {
      return fail(res, /** @type {Error} */ (err).message);
    }
    await save(user.id, link, tokenRecord(link, data));
    redirect(res, `/?settings=ai&connected=${encodeURIComponent(link.provider)}`);
  }

  /** Handles /api/auth/link/*. Returns false for other URLs. */
  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://local');
    const m = /^\/api\/auth\/link\/([a-z]+)\/(start|callback)$/.exec(url.pathname);
    if (!m || req.method !== 'GET') return false;
    const link = LINKS[m[1]];
    if (!link) { fail(res, `Unknown sign-in "${m[1]}".`); return true; }
    try {
      if (m[2] === 'start') start(req, res, link);
      else await callback(req, res, link, url);
    } catch (err) {
      fail(res, /** @type {Error} */ (err).message);
    }
    return true;
  }

  /** What Settings shows for each sign-in. */
  function describe() {
    return Object.fromEntries(Object.values(LINKS).map(l => [l.id, { id: l.id, label: l.label, provider: l.provider, configured: configured(l.id), startUrl: `${cookiePath(l.id)}/start`, setupUrl: l.setupUrl }]));
  }

  return { handle, accessToken, configured, describe };
}
