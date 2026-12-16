// @ts-check
/**
 * The agent platform: one document store, one patch service, one proposal
 * service and one audit log, shared by the local MCP endpoint, the review
 * API used by DesignForge, and the remote MCP endpoint.
 */
import path from 'node:path';
import { PatchService } from '../../engine/patch/patch_service.js';
import { ProposalService } from '../../engine/patch/proposals.js';
import { HubDocumentStore } from '../../engine/patch/stores.js';
import { AuditLog } from '../../engine/patch/audit_log.js';

/**
 * @param {{ hub: import('../../collab/server/collab_hub.js').CollabHub, auditDir?: string|null }} options
 */
export function createAgentPlatform({ hub, auditDir = null }) {
  const store = new HubDocumentStore(hub);
  const audit = new AuditLog({ dir: auditDir || (hub.dataDir ? path.join(hub.dataDir, 'audit') : null) });
  const service = new PatchService({ store, audit });
  const proposals = new ProposalService({ store, service, audit });
  return { hub, store, audit, service, proposals };
}
