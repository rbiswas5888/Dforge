// @ts-check
/**
 * Checks OAuth access tokens from the configured identity provider.
 *
 * A token is accepted only when it is a JWT signed with one of the
 * provider's published keys (JWKS), with a public-key algorithm on the
 * allow list, from the configured issuer, for this server's audience, not
 * expired, and with a subject. Tokens are never stored or logged.
 */
import { createRemoteJWKSet, jwtVerify, errors as joseErrors } from 'jose';
import { SCOPES } from '../../engine/patch/patch_service.js';

const KNOWN_SCOPES = new Set(Object.values(SCOPES));

/**
 * @typedef {{ subject: string, tenant: string|null, scopes: string[], name: string|null, clientId: string|null, expiresAt: number }} VerifiedToken
 */

export class TokenError extends Error {
  /** @param {string} message @param {'invalid_token'|'insufficient_scope'|'server_error'} code */
  constructor(message, code = 'invalid_token') {
    super(message);
    this.code = code;
  }
}

/** Reads a claim, following dots into nested objects (`o.id`). */
export function claimAt(payload, path) {
  let value = payload;
  for (const part of String(path).split('.')) {
    if (value == null || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

/** DesignForge scopes in a token: `scope` (space separated), `scp`, or Auth0's `permissions`. */
export function scopesFromClaims(payload) {
  const found = new Set();
  const add = v => { if (typeof v === 'string' && KNOWN_SCOPES.has(v)) found.add(v); };
  if (typeof payload.scope === 'string') payload.scope.split(/\s+/).forEach(add);
  for (const key of ['scp', 'permissions']) {
    const v = payload[key];
    if (Array.isArray(v)) v.forEach(add);
    else if (typeof v === 'string') v.split(/\s+/).forEach(add);
  }
  return [...found];
}

/**
 * @param {import('./config.js').RemoteConfig} config
 * @param {{ fetchImpl?: typeof fetch, keySet?: any }} [options] keySet: a jose key set to use instead of fetching (tests)
 */
export function createTokenVerifier(config, { fetchImpl = fetch, keySet = undefined } = {}) {
  /** @type {Promise<any>|null} */
  let keys = keySet ? Promise.resolve(keySet) : null;

  async function discoverJwksUri() {
    if (config.jwksUri) return config.jwksUri;
    const base = config.issuer.replace(/\/+$/, '');
    for (const wellKnown of ['/.well-known/openid-configuration', '/.well-known/oauth-authorization-server']) {
      try {
        const resp = await fetchImpl(`${base}${wellKnown}`, { headers: { accept: 'application/json' } });
        if (!resp.ok) continue;
        const meta = await resp.json();
        if (meta?.jwks_uri) return String(meta.jwks_uri);
      } catch { /* try the next one */ }
    }
    throw new TokenError('The identity provider\'s keys could not be found.', 'server_error');
  }

  function keySetPromise() {
    if (!keys) {
      keys = discoverJwksUri().then(uri => createRemoteJWKSet(new URL(uri), { cooldownDuration: 30_000, timeoutDuration: 5_000 }));
      keys.catch(() => { keys = null; }); // try discovery again next time
    }
    return keys;
  }

  /**
   * @param {string} token
   * @returns {Promise<VerifiedToken>}
   */
  async function verify(token) {
    if (!token) throw new TokenError('Sign-in required.');
    const jwks = await keySetPromise();
    let payload;
    try {
      ({ payload } = await jwtVerify(token, jwks, {
        issuer: config.issuer,
        audience: config.audience,
        algorithms: config.algorithms,
        clockTolerance: 30,
        requiredClaims: ['sub', 'exp']
      }));
    } catch (err) {
      if (err instanceof joseErrors.JWTExpired) throw new TokenError('The access token has expired.');
      if (err instanceof joseErrors.JWTClaimValidationFailed) throw new TokenError(`The access token is not for this server (${err.claim}).`);
      if (err instanceof joseErrors.JWKSTimeout || err instanceof joseErrors.JOSENotSupported && /fetch/i.test(err.message)) throw new TokenError('The identity provider could not be reached.', 'server_error');
      throw new TokenError('The access token is not valid.');
    }
    const tenant = claimAt(payload, config.tenantClaim);
    return {
      subject: String(payload.sub),
      tenant: tenant == null || tenant === '' ? null : String(tenant),
      scopes: scopesFromClaims(payload),
      name: typeof payload.name === 'string' ? payload.name : (typeof payload.email === 'string' ? payload.email : null),
      clientId: typeof payload.azp === 'string' ? payload.azp : (typeof payload.client_id === 'string' ? payload.client_id : null),
      expiresAt: Number(payload.exp)
    };
  }

  return { verify };
}
