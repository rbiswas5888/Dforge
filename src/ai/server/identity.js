// @ts-check
/**
 * Who is calling: OpenID Connect sign-in for people using the app.
 *
 * AI keys and the built-in daily limit belong to a user id from your identity
 * provider (Auth0, Clerk, WorkOS, Okta, Keycloak, Entra ID, Google, ...):
 *
 *   DF_OIDC_ISSUER=https://tenant.example.com/     the provider (shared with remote MCP)
 *   DF_OIDC_CLIENT_ID=...                          a "web" or "SPA" application
 *   DF_OIDC_CLIENT_SECRET=...                      only for confidential clients
 *   DF_OIDC_SCOPES=openid profile email            (default)
 *   APP_URL=https://df.example.com                 where people reach DesignForge
 *                                                  (the redirect URI is APP_URL/api/auth/callback)
 *
 * Sign-in uses the authorization-code flow with PKCE; the ID token is checked
 * against the provider's keys (JWKS), issuer, audience and nonce. The session
 * is a signed, httpOnly cookie that holds the user id and name, never tokens.
 *
 * With no identity provider configured, a person on this computer (a loopback
 * caller with a localhost Host header) is the single local user, so `npm start`
 * keeps working. Callers from other machines must sign in. DF_AI_LOCAL_USER=off
 * turns the local user off.
 *
 * Routes: GET /api/auth/login?return=/path, GET /api/auth/callback,
 *         GET /api/auth/me, POST /api/auth/logout
 *
 * @typedef {{ id: string, name: string, email: string|null, source: 'oidc'|'local' }} AppUser
 */
import crypto from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { sign, verify, cookie, appendCookie, parseCookies, pkceChallenge, pkceVerifier } from './secrets.js';
import { isLocalCaller, isSameOrigin } from './llm_gateway.js';

const SESSION_COOKIE = 'df_session';
const FLOW_COOKIE = 'df_oidc';
const SESSION_DAYS = 30;
const off = v => /^(0|off|false|no)$/i.test(String(v || '').trim());

/** Public origin of this app, without a trailing slash. */
export function appUrl(env, req) {
  const configured = String(env.APP_URL || env.DF_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const host = req?.headers?.host || 'localhost:3001';
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
  return `${proto}://${host}`;
}

/** Only same-site paths: `/x` but never `//evil.example` or `https://…`. */
export function safeReturnPath(value) {
  const text = String(value || '/');
  return /^\/(?![/\\])[^\s]*$/.test(text) ? text : '/';
}

function send(res, status, body, headers = {}) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

/**
 * @param {{ env?: Record<string, string|undefined>, signingKey: Buffer, fetchImpl?: typeof fetch }} options
 */
export function createIdentity({ env = process.env, signingKey, fetchImpl = globalThis.fetch }) {
  const issuer = String(env.DF_OIDC_ISSUER || '').trim();
  const clientId = String(env.DF_OIDC_CLIENT_ID || '').trim();
  const clientSecret = String(env.DF_OIDC_CLIENT_SECRET || '').trim();
  const scopes = String(env.DF_OIDC_SCOPES || 'openid profile email').trim();
  const mode = issuer && clientId ? 'oidc' : (off(env.DF_AI_LOCAL_USER) ? 'off' : 'local');
  /** @type {Promise<any>|null} */
  let discovery = null;
  /** @type {ReturnType<typeof createRemoteJWKSet>|null} */
  let jwks = null;

  function config() {
    discovery ||= (async () => {
      const url = `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
      const res = await fetchImpl(url);
      if (!res.ok) throw new Error(`The identity provider's discovery document (${url}) answered ${res.status}.`);
      const doc = await res.json();
      if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) throw new Error('The identity provider\'s discovery document is missing endpoints.');
      jwks = createRemoteJWKSet(new URL(doc.jwks_uri));
      return doc;
    })().catch(err => { discovery = null; throw err; });
    return discovery;
  }

  const secureCookies = (req) => appUrl(env, req).startsWith('https://');

  /**
   * The signed-in user, the local user, or null.
   * @param {import('node:http').IncomingMessage} req
   * @returns {AppUser|null}
   */
  function resolveUser(req) {
    const session = verify(signingKey, parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    if (session?.uid && mode === 'oidc') return { id: session.uid, name: session.name || 'Signed-in user', email: session.email || null, source: 'oidc' };
    if (mode === 'local' && isLocalCaller({ remoteAddress: req.socket?.remoteAddress, host: req.headers.host })) {
      return { id: 'local', name: 'This computer', email: null, source: 'local' };
    }
    return null;
  }

  /** What the browser shows: who is signed in and how to sign in. */
  function describe(req) {
    const user = resolveUser(req);
    return {
      mode,
      user: user ? { name: user.name, email: user.email, source: user.source } : null,
      loginUrl: mode === 'oidc' ? '/api/auth/login' : null,
      message: user ? null
        : mode === 'oidc' ? 'Sign in to use AI.'
          : 'Sign-in is not set up on this server. Set DF_OIDC_ISSUER and DF_OIDC_CLIENT_ID (see .env.example), or use DesignForge on the computer it runs on.'
    };
  }

  async function login(req, res, url) {
    if (mode !== 'oidc') return send(res, 404, { error: 'Sign-in is not set up on this server (DF_OIDC_ISSUER and DF_OIDC_CLIENT_ID).' });
    const doc = await config();
    const verifier = pkceVerifier();
    const state = crypto.randomBytes(16).toString('base64url');
    const nonce = crypto.randomBytes(16).toString('base64url');
    const ret = safeReturnPath(url.searchParams.get('return'));
    appendCookie(res, cookie(FLOW_COOKIE, sign(signingKey, { state, nonce, verifier, ret, exp: Math.floor(Date.now() / 1000) + 600 }), { maxAge: 600, path: '/api/auth', secure: secureCookies(req) }));
    const target = new URL(doc.authorization_endpoint);
    target.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: `${appUrl(env, req)}/api/auth/callback`,
      scope: scopes, state, nonce, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256'
    }).toString();
    redirect(res, target.href);
  }

  async function callback(req, res, url) {
    if (mode !== 'oidc') return send(res, 404, { error: 'Sign-in is not set up on this server.' });
    const flow = verify(signingKey, parseCookies(req.headers.cookie)[FLOW_COOKIE]);
    appendCookie(res, cookie(FLOW_COOKIE, '', { maxAge: 0, path: '/api/auth' }));
    const fail = (message) => redirect(res, `/?signin_error=${encodeURIComponent(message)}`);
    if (url.searchParams.get('error')) return fail(url.searchParams.get('error_description') || url.searchParams.get('error') || 'Sign-in was cancelled.');
    if (!flow || flow.state !== url.searchParams.get('state')) return fail('Sign-in expired or was started in another browser. Try again.');
    const code = url.searchParams.get('code');
    if (!code) return fail('The identity provider did not return a code.');
    const doc = await config();
    const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: `${appUrl(env, req)}/api/auth/callback`, client_id: clientId, code_verifier: flow.verifier });
    if (clientSecret) form.set('client_secret', clientSecret);
    const tokenRes = await fetchImpl(doc.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form });
    const tokens = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokens.id_token) return fail(`The identity provider refused the sign-in (${tokens.error_description || tokens.error || tokenRes.status}).`);
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(tokens.id_token, /** @type {any} */ (jwks), { issuer: doc.issuer || issuer, audience: clientId }));
    } catch (err) {
      return fail(`The sign-in token could not be verified: ${/** @type {Error} */ (err).message}`);
    }
    if (claims.nonce !== flow.nonce) return fail('The sign-in token does not match this sign-in. Try again.');
    if (!claims.sub) return fail('The sign-in token has no user id.');
    const uid = `u_${crypto.createHash('sha256').update(`${claims.iss}|${claims.sub}`).digest('hex').slice(0, 32)}`;
    const name = String(claims.name || claims.preferred_username || claims.email || 'Signed-in user').slice(0, 120);
    const email = typeof claims.email === 'string' ? claims.email.slice(0, 200) : null;
    appendCookie(res, cookie(SESSION_COOKIE, sign(signingKey, { uid, name, email, exp: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400 }), { maxAge: SESSION_DAYS * 86400, secure: secureCookies(req) }));
    redirect(res, flow.ret || '/');
  }

  /**
   * Handles /api/auth/login|callback|me|logout. Returns false for other URLs.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://local');
    if (!/^\/api\/auth\/(login|callback|me|logout)$/.test(url.pathname)) return false;
    const route = url.pathname.slice('/api/auth/'.length);
    try {
      if (route === 'me' && req.method === 'GET') send(res, 200, describe(req));
      else if (route === 'logout' && req.method === 'POST') {
        if (!isSameOrigin(req.headers)) send(res, 403, { error: 'Cross-origin request refused.' });
        else { appendCookie(res, cookie(SESSION_COOKIE, '', { maxAge: 0 })); send(res, 200, { ok: true }); }
      } else if (route === 'login' && req.method === 'GET') await login(req, res, url);
      else if (route === 'callback' && req.method === 'GET') await callback(req, res, url);
      else send(res, 405, { error: 'Method not allowed.' });
    } catch (err) {
      send(res, 502, { error: /** @type {Error} */ (err).message });
    }
    return true;
  }

  return { mode, resolveUser, describe, handle };
}
