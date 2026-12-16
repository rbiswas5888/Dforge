// @ts-check
/**
 * MCP over Streamable HTTP with sessions, for plain node:http servers.
 *
 * One MCP server instance per session. `authenticate(req)` decides who is
 * calling on every request (the local endpoint: "this machine"; the remote
 * endpoint: a verified OAuth token). A session stays bound to the identity
 * that opened it: a request carrying someone else's session id is refused.
 */
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';

const DEFAULTS = { maxBodyBytes: 4 * 1024 * 1024, idleMs: 30 * 60 * 1000, maxSessions: 200 };

function sendJson(res, status, body, headers = {}) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}
const rpcError = (res, status, code, message, headers) => sendJson(res, status, { jsonrpc: '2.0', id: null, error: { code, message } }, headers);

/**
 * Reads a JSON body up to `limit` bytes. A larger body is discarded and
 * answered with 413 once it has been received (so the client can read the
 * answer); a sender that keeps going far past the limit is disconnected.
 */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const tooLarge = () => Object.assign(new Error('Request body too large'), { status: 413 });
    let size = 0;
    let over = Number(req.headers['content-length'] || 0) > limit;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit * 4) { req.destroy(); reject(tooLarge()); return; }
      if (over || size > limit) { over = true; chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('end', () => (over ? reject(tooLarge()) : resolve(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

/**
 * @param {{
 *   createServer: (identity: any, sessionInfo: { sessionId: () => string|undefined }) => import('@modelcontextprotocol/sdk/server/mcp.js').McpServer,
 *   authenticate: (req: any) => Promise<{ identity?: any, error?: { status: number, message: string, headers?: Record<string,string> } }>,
 *   identityKey?: (identity: any) => string,
 *   onEvent?: (event: any) => void,
 *   maxBodyBytes?: number, idleMs?: number, maxSessions?: number
 * }} options
 */
export function createMcpHttpHandler(options) {
  const opts = { ...DEFAULTS, ...options };
  const keyOf = opts.identityKey || (id => String(id?.id ?? ''));
  /** @type {Map<string, { transport: StreamableHTTPServerTransport, server: any, key: string, identity: any, lastSeen: number, openedAt: number }>} */
  const sessions = new Map();

  const close = async (sessionId, reason) => {
    const s = sessions.get(sessionId);
    if (!s) return;
    sessions.delete(sessionId);
    opts.onEvent?.({ type: 'session_closed', sessionId, identity: s.identity, reason });
    try { await s.transport.close(); } catch { /* already closed */ }
    try { await s.server.close(); } catch { /* already closed */ }
  };

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [id, s] of sessions) if (now - s.lastSeen > opts.idleMs) close(id, 'idle');
  }, Math.min(60_000, opts.idleMs));
  sweep.unref?.();

  async function handle(req, res) {
    const auth = await opts.authenticate(req);
    if (auth.error) return rpcError(res, auth.error.status, -32001, auth.error.message, auth.error.headers);
    const identity = auth.identity;
    const key = keyOf(identity);
    req.auth = identity?.authInfo; // reaches tool handlers as extra.authInfo

    const sessionId = /** @type {string|undefined} */ (req.headers['mcp-session-id']);

    if (req.method === 'POST') {
      let body;
      try {
        const raw = await readBody(req, opts.maxBodyBytes);
        body = raw ? JSON.parse(raw) : undefined;
      } catch (err) {
        if (err.status === 413) return rpcError(res, 413, -32600, 'Request body too large');
        return rpcError(res, 400, -32700, 'Request body is not valid JSON');
      }

      if (sessionId) {
        const s = sessions.get(sessionId);
        if (!s) return rpcError(res, 404, -32001, 'Unknown or expired session. Start a new one with initialize.');
        if (s.key !== key) return rpcError(res, 403, -32001, 'This session belongs to a different identity.');
        s.lastSeen = Date.now();
        return s.transport.handleRequest(req, res, body);
      }

      if (!isInitializeRequest(body)) return rpcError(res, 400, -32600, 'No session: send initialize first.');
      if (sessions.size >= opts.maxSessions) return rpcError(res, 503, -32001, 'Too many open sessions; try again later.');

      let newId;
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          newId = id;
          sessions.set(id, { transport, server, key, identity, lastSeen: Date.now(), openedAt: Date.now() });
          opts.onEvent?.({ type: 'session_opened', sessionId: id, identity, client: server.server.getClientVersion?.() || null });
        }
      });
      transport.onclose = () => { if (newId) close(newId, 'transport closed'); };
      const server = opts.createServer(identity, { sessionId: () => newId });
      await server.connect(transport);
      return transport.handleRequest(req, res, body);
    }

    if (req.method === 'GET' || req.method === 'DELETE') {
      const s = sessionId && sessions.get(sessionId);
      if (!s) return rpcError(res, sessionId ? 404 : 400, -32001, sessionId ? 'Unknown or expired session.' : 'Missing mcp-session-id header.');
      if (s.key !== key) return rpcError(res, 403, -32001, 'This session belongs to a different identity.');
      s.lastSeen = Date.now();
      await s.transport.handleRequest(req, res);
      if (req.method === 'DELETE') await close(sessionId, 'client ended session');
      return;
    }

    res.writeHead(405, { Allow: 'GET, POST, DELETE' });
    res.end();
  }

  return {
    handle,
    sessions,
    /** Open sessions, for the connections screen. */
    describeSessions: () => [...sessions.entries()].map(([id, s]) => ({
      sessionId: id,
      identity: s.identity?.public || null,
      client: s.server.server.getClientVersion?.() || null,
      openedAt: new Date(s.openedAt).toISOString(),
      lastSeen: new Date(s.lastSeen).toISOString()
    })),
    closeSessionsWhere: async (predicate, reason) => {
      for (const [id, s] of [...sessions]) if (predicate(s.identity)) await close(id, reason);
    },
    async closeAll() { clearInterval(sweep); for (const id of [...sessions.keys()]) await close(id, 'shutdown'); }
  };
}
