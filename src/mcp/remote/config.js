// @ts-check
/**
 * Remote MCP settings, from the environment. Works with any OpenID Connect
 * provider that issues JWT access tokens (Auth0, Clerk, WorkOS, Okta,
 * Keycloak, Entra ID, ...). DesignForge never sees passwords: it only checks
 * the tokens that provider signs.
 *
 *   DF_REMOTE_MCP=on                     turn the remote endpoint on
 *   DF_PUBLIC_URL=https://df.example.com where people reach this server
 *   DF_OIDC_ISSUER=https://tenant.auth0.com/   the provider's issuer
 *   DF_OIDC_AUDIENCE=https://df.example.com/mcp  (default: the MCP URL)
 *   DF_OIDC_JWKS_URI=...                 (default: from the issuer's discovery document)
 *   DF_OIDC_TENANT_CLAIM=org_id          organization claim; dots reach nested claims (Clerk v2: o.id)
 *   DF_OIDC_ALGORITHMS=RS256,ES256       accepted signing algorithms
 *   DF_REMOTE_ALLOWED_ORIGINS=https://a.example,https://b.example   browser MCP clients allowed (CORS)
 *   DF_REMOTE_RATE_LIMIT=120             requests per minute per connection
 *   DF_TRUST_PROXY=on                    use X-Forwarded-For (only behind your own proxy)
 */

export const MCP_PATH = '/mcp';
const ASYMMETRIC = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'];
const on = v => /^(1|on|true|yes)$/i.test(String(v || '').trim());

/**
 * @typedef {{
 *   enabled: boolean, problems: string[],
 *   publicUrl: string, resource: string, issuer: string, audience: string, jwksUri: string|null,
 *   tenantClaim: string, algorithms: string[], allowedOrigins: string[], ratePerMinute: number, trustProxy: boolean
 * }} RemoteConfig
 */

/**
 * @param {Record<string, string|undefined>} env
 * @returns {RemoteConfig}
 */
export function remoteConfigFromEnv(env) {
  const problems = [];
  const enabled = on(env.DF_REMOTE_MCP);
  const publicUrl = String(env.DF_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const issuer = String(env.DF_OIDC_ISSUER || '').trim();
  const resource = publicUrl ? `${publicUrl}${MCP_PATH}` : '';
  const algorithms = String(env.DF_OIDC_ALGORITHMS || 'RS256,ES256,PS256,EdDSA').split(',').map(s => s.trim()).filter(Boolean);

  if (enabled) {
    if (!publicUrl) problems.push('DF_PUBLIC_URL is not set (the address people use to reach this server).');
    else if (!isSecureUrl(publicUrl)) problems.push('DF_PUBLIC_URL must use https (http is allowed only for localhost).');
    if (!issuer) problems.push('DF_OIDC_ISSUER is not set (your identity provider\'s issuer URL).');
    else if (!isSecureUrl(issuer)) problems.push('DF_OIDC_ISSUER must use https (http is allowed only for localhost).');
    const bad = algorithms.filter(a => !ASYMMETRIC.includes(a));
    if (bad.length) problems.push(`DF_OIDC_ALGORITHMS may only list public-key algorithms; refused: ${bad.join(', ')}.`);
    if (env.DF_OIDC_JWKS_URI && !isSecureUrl(env.DF_OIDC_JWKS_URI)) problems.push('DF_OIDC_JWKS_URI must use https.');
  }

  const rate = Number(env.DF_REMOTE_RATE_LIMIT);
  return {
    enabled,
    problems,
    publicUrl,
    resource,
    issuer,
    audience: String(env.DF_OIDC_AUDIENCE || resource).trim(),
    jwksUri: env.DF_OIDC_JWKS_URI ? String(env.DF_OIDC_JWKS_URI).trim() : null,
    tenantClaim: String(env.DF_OIDC_TENANT_CLAIM || 'org_id').trim(),
    algorithms: algorithms.filter(a => ASYMMETRIC.includes(a)),
    allowedOrigins: String(env.DF_REMOTE_ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean),
    ratePerMinute: Number.isFinite(rate) && rate > 0 ? Math.floor(rate) : 120,
    trustProxy: on(env.DF_TRUST_PROXY)
  };
}

function isSecureUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}
