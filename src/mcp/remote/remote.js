// @ts-check
/**
 * The remote MCP endpoint (/mcp) for agents that are not on this machine:
 * claude.ai connectors, hosted agents, teammates' tools.
 *
 * - Every request carries an OAuth access token from the configured
 *   identity provider; without one the answer is 401 with a pointer to the
 *   protected-resource metadata, so MCP clients can sign the person in.
 * - What a caller may reach is decided by the project owner's connection
 *   grants, narrowed by the token's scopes, and checked on every call.
 * - Sessions belong to the person who opened them; requests are rate
 *   limited; sign-ins, refusals and sessions go to the audit log.
 */
import { createMcpHttpHandler } from '../agent/http_transport.js';
import { createDesignForgeMcpServer } from '../agent/server.js';
import { SCOPES } from '../../engine/patch/patch_service.js';
import { createTokenVerifier, TokenError } from './auth.js';
import { GrantStore } from './grants.js';
import { RateLimiter } from './rate_limit.js';
import { MCP_PATH } from './config.js';

export const METADATA_PATHS = ['/.well-known/oauth-protected-resource', `/.well-known/oauth-protected-resource${MCP_PATH}`];

/**
 * @param {{
 *   platform: ReturnType<typeof import('../agent/platform.js').createAgentPlatform>,
 *   config: import('./config.js').RemoteConfig,
 *   verifier?: { verify: (token: string) => Promise<import('./auth.js').VerifiedToken> },
 *   grants?: GrantStore,
 *   grantsDir?: string|null
 * }} options
 */
export function createRemoteMcp({ platform, config, verifier = undefined, grants = undefined, grantsDir = null }) {
  if (config.problems.length) throw new Error(`Remote MCP is misconfigured:\n- ${config.problems.join('\n- ')}`);
  const { hub, store, service, proposals, audit } = platform;
  verifier ||= createTokenVerifier(config);
  grants ||= new GrantStore({ dir: grantsDir ?? hub.dataDir ?? null });
  const perCaller = new RateLimiter({ perMinute: config.ratePerMinute });
  const perAddress = new RateLimiter({ perMinute: config.ratePerMinute * 4 });
  const metadataUrl = `${config.publicUrl}${METADATA_PATHS[1]}`;
  const challenge = (extra = '') => `Bearer resource_metadata="${metadataUrl}"${extra}`;

  const addressOf = (req) => {
    const forwarded = config.trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
    return forwarded || req.socket?.remoteAddress || 'unknown';
  };

  /** Browser clients must come from an allowed origin; other clients send no Origin. */
  const originAllowed = (origin) => !origin || origin === new URL(config.publicUrl).origin || config.allowedOrigins.includes(origin);

  function corsHeaders(req) {
    const origin = req.headers.origin;
    if (!origin || !config.allowedOrigins.includes(origin)) return {};
    return {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Access-Control-Expose-Headers': 'mcp-session-id, www-authenticate, retry-after'
    };
  }

  /** The caller's access right now: token scopes narrowed by the owner's grants. */
  function actorFor(who, clientName) {
    const projectScopes = grants.projectScopesFor(who);
    return {
      kind: /** @type {'agent'} */ ('agent'),
      id: `remote:${who.tenant || '-'}:${who.subject}`,
      name: `${clientName || 'Remote agent'} (${who.name || who.subject})`,
      scopes: who.scopes,
      projects: Object.keys(projectScopes),
      projectScopes
    };
  }

  const handler = createMcpHttpHandler({
    authenticate: async (req) => {
      const address = addressOf(req);
      const limited = perAddress.take(address);
      if (!limited.ok) return { error: { status: 429, message: 'Too many requests. Slow down and try again.', headers: { 'Retry-After': String(limited.retryAfterSeconds) } } };

      const header = String(req.headers.authorization || '');
      const match = header.match(/^Bearer\s+([A-Za-z0-9\-_.~+/]+=*)$/i);
      if (!match) {
        return { error: { status: 401, message: 'Sign-in required: send an OAuth access token.', headers: { 'WWW-Authenticate': challenge() } } };
      }
      let who;
      try {
        who = await verifier.verify(match[1]);
      } catch (err) {
        const code = err instanceof TokenError ? err.code : 'invalid_token';
        audit.log({ action: 'remote_auth_refused', transport: 'remote-http', remoteAddress: address, reason: err.message });
        if (code === 'server_error') return { error: { status: 503, message: err.message } };
        return { error: { status: 401, message: err.message, headers: { 'WWW-Authenticate': challenge(`, error="invalid_token", error_description="${err.message.replace(/"/g, "'")}"`) } } };
      }
      if (!who.scopes.includes(SCOPES.READ)) {
        audit.log({ action: 'remote_auth_refused', transport: 'remote-http', subject: who.subject, tenant: who.tenant, reason: 'missing design:read scope' });
        return { error: { status: 403, message: `The token needs the ${SCOPES.READ} scope.`, headers: { 'WWW-Authenticate': challenge(`, error="insufficient_scope", scope="${SCOPES.READ}"`) } } };
      }
      const key = `${who.tenant || '-'}|${who.subject}`;
      const callerLimit = perCaller.take(key);
      if (!callerLimit.ok) {
        audit.log({ action: 'remote_rate_limited', transport: 'remote-http', subject: who.subject, tenant: who.tenant });
        return { error: { status: 429, message: 'Too many requests from this connection. Slow down and try again.', headers: { 'Retry-After': String(callerLimit.retryAfterSeconds) } } };
      }
      return {
        identity: {
          id: key,
          who,
          public: { kind: 'remote', subject: who.subject, tenant: who.tenant, name: who.name },
          // Reaches tool handlers as extra.authInfo; the token itself is not kept.
          authInfo: { token: '[not kept]', clientId: who.clientId || 'unknown', scopes: who.scopes, expiresAt: who.expiresAt, extra: { who } }
        }
      };
    },
    createServer: (identity, session) => {
      let server;
      const actorFrom = (extra) => {
        // The token on the current request, which may be a refreshed one.
        const who = extra?.authInfo?.extra?.who || identity.who;
        const actor = actorFor(who, server?.server.getClientVersion?.()?.name);
        return { ...actor, sessionId: session.sessionId() };
      };
      server = createDesignForgeMcpServer({
        store,
        service,
        proposals,
        listProjectIds: () => hub.listProjectIds(),
        openEditors: (id) => hub.openEditors(id),
        actorFrom
      });
      return server;
    },
    identityKey: (identity) => identity.id,
    onEvent: (e) => audit.log({ action: e.type, transport: 'remote-http', sessionId: e.sessionId, subject: e.identity?.who?.subject, tenant: e.identity?.who?.tenant, client: e.client?.name, reason: e.reason })
  });

  /** /mcp, with CORS only for the allowed browser origins. */
  async function handle(req, res) {
    const origin = req.headers.origin;
    if (!originAllowed(origin)) {
      audit.log({ action: 'remote_origin_refused', transport: 'remote-http', origin });
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Requests from this website are not allowed.' } }));
      return;
    }
    const cors = corsHeaders(req);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'authorization, content-type, mcp-session-id, mcp-protocol-version, last-event-id', 'Access-Control-Max-Age': '600' });
      res.end();
      return;
    }
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    return handler.handle(req, res);
  }

  /** OAuth 2.0 Protected Resource Metadata (RFC 9728), as MCP clients expect. */
  function handleMetadata(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({
      resource: config.resource,
      authorization_servers: [config.issuer],
      scopes_supported: Object.values(SCOPES),
      bearer_methods_supported: ['header'],
      resource_name: 'DesignForge'
    }));
  }

  /** Revoking a grant ends the open sessions it was the last grant for. */
  async function revoke(projectId, grantId, by) {
    const g = grants.revoke(projectId, grantId, by);
    if (!g) return null;
    audit.log({ action: 'grant_revoked', projectId, grantId, by, subject: g.subject, tenant: g.tenant });
    await handler.closeSessionsWhere(identity => {
      const who = identity?.who;
      return who && Object.keys(grants.projectScopesFor(who)).length === 0;
    }, 'access revoked');
    return g;
  }

  function create(input) {
    const out = grants.create(input);
    if (out.grant) audit.log({ action: 'grant_created', projectId: input.projectId, grantId: out.grant.id, by: input.createdBy, subject: out.grant.subject, tenant: out.grant.tenant, access: out.grant.access });
    return out;
  }

  /** What the owner sees for one project. */
  function describe(projectId) {
    const list = grants.list(projectId);
    return {
      enabled: true,
      url: config.resource,
      issuer: config.issuer,
      tenantClaim: config.tenantClaim,
      grants: list.slice().reverse().map(g => ({ ...g, active: GrantStore.active(g) })),
      sessions: handler.describeSessions().filter(s => {
        const ident = handler.sessions.get(s.sessionId)?.identity;
        return ident?.who && list.some(g => GrantStore.active(g) && GrantStore.covers(g, ident.who));
      })
    };
  }

  return { handle, handleMetadata, isMetadataPath: (p) => METADATA_PATHS.includes(p), grants, create, revoke, describe, closeAll: handler.closeAll, sessions: handler.sessions };
}
