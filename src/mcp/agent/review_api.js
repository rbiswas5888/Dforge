// @ts-check
/**
 * Review API for people: what agents proposed and changed, and the
 * decisions (approve, reject, keep, revert, mode). Each request needs the
 * project owner's key (x-collab-owner-key, which only the owner's browser
 * holds) and must come from DesignForge itself (same origin). Agents have
 * neither, so they cannot approve their own work.
 *
 *   GET  /api/agents/{projectId}/review
 *   POST /api/agents/{projectId}/mode                     { mode }
 *   POST /api/agents/{projectId}/proposals/{id}/approve
 *   POST /api/agents/{projectId}/proposals/{id}/reject    { reason }
 *   POST /api/agents/{projectId}/changes/{patchId}/keep
 *   POST /api/agents/{projectId}/changes/{patchId}/revert
 *   GET  /api/agents/{projectId}/connections                remote MCP grants and sessions
 *   POST /api/agents/{projectId}/connections                { subject, tenant, access, label, expiresInDays }
 *   POST /api/agents/{projectId}/connections/{id}/revoke
 */
import { isSameOrigin } from '../security/local_guard.js';

const ID = '([A-Za-z0-9_.:-]{1,200})';
const ROUTES = [
  ['GET', new RegExp(`^/api/agents/${ID}/review$`), 'review'],
  ['POST', new RegExp(`^/api/agents/${ID}/mode$`), 'mode'],
  ['POST', new RegExp(`^/api/agents/${ID}/proposals/${ID}/approve$`), 'approve'],
  ['POST', new RegExp(`^/api/agents/${ID}/proposals/${ID}/reject$`), 'reject'],
  ['POST', new RegExp(`^/api/agents/${ID}/changes/${ID}/keep$`), 'keep'],
  ['POST', new RegExp(`^/api/agents/${ID}/changes/${ID}/revert$`), 'revert'],
  ['GET', new RegExp(`^/api/agents/${ID}/connections$`), 'connections'],
  ['POST', new RegExp(`^/api/agents/${ID}/connections$`), 'connect'],
  ['POST', new RegExp(`^/api/agents/${ID}/connections/${ID}/revoke$`), 'revoke_connection']
];

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > limit) { raw = ''; req.destroy(); } });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

const REMOTE_OFF = {
  enabled: false,
  message: 'Remote connections are off. Set DF_REMOTE_MCP=on with your identity provider (see docs/agent-native/REMOTE_MCP.md).'
};

/**
 * @param {ReturnType<typeof import('./platform.js').createAgentPlatform>} platform
 * @param {{ remote?: ReturnType<typeof import('../remote/remote.js').createRemoteMcp>|null }} [options]
 * @returns {(req: any, res: any) => Promise<boolean>} handles the request and returns true when it was a review route
 */
export function createReviewApi(platform, { remote = null } = {}) {
  const { hub, proposals } = platform;
  return async function handle(req, res) {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (!pathname.startsWith('/api/agents/')) return false;
    const found = ROUTES.map(([method, re, name]) => ({ method, name, m: pathname.match(re) })).filter(r => r.m);
    if (!found.length) { send(res, 404, { error: 'Not found' }); return true; }
    const match = found.find(r => r.method === req.method);
    if (!match) { send(res, 405, { error: 'Method not allowed' }); return true; }
    if (!isSameOrigin(req)) { send(res, 403, { error: 'Requests from other websites are not allowed.' }); return true; }

    const [, projectId, itemId] = match.m;
    if (!hub.isOwnerKey(projectId, req.headers['x-collab-owner-key'])) {
      send(res, 403, { error: 'Only the owner of this file can review agent changes. Open the file yourself (not through a share link).' });
      return true;
    }
    if (!hub.getProject(projectId)?.doc) { send(res, 404, { error: 'This file has not reached the server yet.' }); return true; }

    const body = match.method === 'POST' ? await readJson(req) : {};
    const by = String(body.by || 'Owner').slice(0, 80);
    if (match.name === 'connections') { send(res, 200, remote ? remote.describe(projectId) : REMOTE_OFF); return true; }
    if (match.name === 'connect' || match.name === 'revoke_connection') {
      if (!remote) { send(res, 409, { status: 'rejected', ...REMOTE_OFF }); return true; }
      if (match.name === 'connect') {
        const out = remote.create({ projectId, subject: body.subject, tenant: body.tenant, access: body.access, label: body.label, expiresInDays: body.expiresInDays, createdBy: by });
        send(res, out.error ? 400 : 200, out.error ? { status: 'rejected', message: out.error } : { status: 'ok', grant: out.grant });
      } else {
        const g = await remote.revoke(projectId, itemId, by);
        send(res, g ? 200 : 404, g ? { status: 'ok', grant: g } : { status: 'rejected', message: 'That connection does not exist or was already revoked.' });
      }
      return true;
    }

    const outcome = {
      review: () => proposals.reviewState(projectId),
      mode: () => proposals.setMode(projectId, body.mode, { by }),
      approve: () => proposals.approve(projectId, itemId, { by }),
      reject: () => proposals.reject(projectId, itemId, { by, reason: body.reason }),
      keep: () => proposals.keep(projectId, itemId, { by }),
      revert: () => proposals.revert(projectId, itemId, { by })
    }[match.name]();
    send(res, outcome?.status === 'rejected' ? 409 : 200, outcome);
    return true;
  };
}
