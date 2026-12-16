// @ts-check
/**
 * The local MCP endpoint: /api/mcp on the DesignForge server, for agents on
 * this machine (Claude Code, Cursor, the STDIO bridge). Same-machine,
 * same-origin only. The caller acts for the person at this computer, who
 * owns the files here: it may read and change every project, but deleting
 * or changing tokens still needs that person's approval in DesignForge.
 */
import { createMcpHttpHandler } from './http_transport.js';
import { createDesignForgeMcpServer } from './server.js';
import { SCOPES } from '../../engine/patch/patch_service.js';
import { createAgentPlatform } from './platform.js';
import { localMcpRefusal } from '../security/local_guard.js';

/**
 * @param {{ hub?: import('../../collab/server/collab_hub.js').CollabHub, platform?: ReturnType<typeof createAgentPlatform> }} options
 */
export function createLocalMcp({ hub = undefined, platform = undefined }) {
  platform ||= createAgentPlatform({ hub });
  const { store, service, proposals, audit } = platform;
  hub = platform.hub;

  const handler = createMcpHttpHandler({
    authenticate: async (req) => {
      const refusal = localMcpRefusal(req);
      if (refusal) {
        audit.log({ action: 'mcp_refused', transport: 'local-http', remoteAddress: req.socket?.remoteAddress, reason: refusal });
        return { error: { status: 403, message: refusal } };
      }
      return { identity: { id: 'local', public: { kind: 'local' } } };
    },
    createServer: (_identity, session) => {
      let server;
      const actorFrom = () => {
        const client = server?.server.getClientVersion?.();
        return {
          kind: 'agent',
          id: `local:${client?.name || 'mcp-client'}`,
          name: client?.name ? `${client.name} (local)` : 'Local agent',
          scopes: [SCOPES.READ, SCOPES.WRITE, SCOPES.DESTRUCTIVE],
          projects: '*',
          sessionId: session.sessionId()
        };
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
    onEvent: (e) => audit.log({ action: e.type, transport: 'local-http', sessionId: e.sessionId, client: e.client?.name, reason: e.reason })
  });

  return { ...handler, store, service, proposals, audit, platform };
}
