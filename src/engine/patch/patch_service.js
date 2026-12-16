// @ts-check
/**
 * The patch service: the one controlled way agents (MCP or in-app) and bulk
 * operations change a document.
 *
 *  1. Validate the patch shape (Zod).
 *  2. Check the actor's permission for the project.
 *  3. Replay: the same patchId returns the first result, never applies twice.
 *  4. Check the base version (stale patches are refused).
 *  5. Run every operation on a working copy through the CommandEngine.
 *  6. Refuse it if it introduced structural problems.
 *  7. Destructive changes stop for approval unless approved.
 *  8. Commit all-or-nothing with compare-and-set on the version.
 *  9. Record history (with the inverse patch, for rollback) and audit.
 *
 * Results are plain objects: { status, ... }. Expected refusals are results
 * with status 'rejected' and a `code`, so tools can explain them to agents.
 */
import { createHash } from 'node:crypto';
import { PatchSchema, describeZodError } from './schemas.js';
import { applyOperations, approvalReasons } from './apply_operations.js';
import { documentProblems, newProblems } from './integrity.js';
import { snapshotDocument, diffDocument, applyDocPatch } from '../../collab/client/doc_sync.js';
import { StoreConflictError } from './stores.js';

const clone = v => JSON.parse(JSON.stringify(v));
const hashOf = v => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);

/** Scopes an actor can hold. */
export const SCOPES = {
  READ: 'design:read',
  WRITE: 'design:write',
  DESTRUCTIVE: 'design:destructive'
};

const rejected = (code, message, extra = {}) => ({ status: 'rejected', code, message, ...extra });

/**
 * `projectScopes` narrows access per project (remote connections: what the
 * token allows, intersected with what the owner granted for that project).
 * @typedef {{ kind: 'agent'|'user'|'system', id: string, name?: string, scopes: string[], projects?: string[]|'*', projectScopes?: Record<string, string[]> }} Actor
 */
export function canAccess(actor, projectId, scope) {
  if (!actor || !Array.isArray(actor.scopes) || !actor.scopes.includes(scope)) return false;
  if (actor.projectScopes && !(Object.hasOwn(actor.projectScopes, projectId) && actor.projectScopes[projectId].includes(scope))) return false;
  return actor.projects === '*' || (Array.isArray(actor.projects) && actor.projects.includes(projectId));
}

export class PatchService {
  /**
   * @param {{ store: any, audit?: import('./audit_log.js').AuditLog }} deps
   */
  constructor({ store, audit = null }) {
    this.store = store;
    this.audit = audit;
  }

  record(event) { this.audit?.log(event); }

  /**
   * @param {unknown} input  the patch
   * @param {{ actor?: Actor, approved?: boolean, dryRun?: boolean, approvedBy?: string, historyExtra?: object }} [options]
   *   `approved` means a person approved this exact patch. Only human-facing
   *   paths (the review panel) may pass it; agent tools must never take it
   *   from an agent's arguments.
   */
  apply(input, { actor, approved = false, dryRun = false, approvedBy = undefined, historyExtra = {} } = {}) {
    const parsed = PatchSchema.safeParse(input);
    if (!parsed.success) return rejected('INVALID_PATCH', 'The patch is not valid.', { errors: describeZodError(parsed.error) });
    const patch = parsed.data;
    const base = { action: 'patch', projectId: patch.projectId, patchId: patch.patchId, actor: actor && { kind: actor.kind, id: actor.id, name: actor.name } };

    if (!canAccess(actor, patch.projectId, SCOPES.WRITE)) {
      this.record({ ...base, outcome: 'denied' });
      return rejected('FORBIDDEN', 'This connection may not change this project.');
    }

    // Retries with the same patchId return the original result.
    const opsHash = hashOf(patch.operations);
    const earlier = this.store.history(patch.projectId).find(e => e.patchId === patch.patchId);
    if (earlier) {
      if (earlier.opsHash !== opsHash) return rejected('IDEMPOTENCY_CONFLICT', `patchId "${patch.patchId}" was already used for different operations.`);
      return { ...earlier.result, replayed: true };
    }

    const current = this.store.get(patch.projectId);
    if (!current) return rejected('PROJECT_NOT_FOUND', `Project "${patch.projectId}" was not found or has no saved document yet.`);
    if (patch.baseVersion !== current.version) {
      return rejected('STALE_VERSION', `The patch was planned against version ${patch.baseVersion}, but the document is now at version ${current.version}. Re-read it and plan again.`, { currentVersion: current.version });
    }

    const reasons = approvalReasons(patch.operations);
    if (reasons.length && !dryRun && !actor.scopes.includes(SCOPES.DESTRUCTIVE)) {
      this.record({ ...base, outcome: 'denied', reasons });
      return rejected('FORBIDDEN', 'This connection may not make destructive changes.', { reasons });
    }

    // Everything runs on a copy; the stored document changes only at commit.
    const working = clone(current.doc);
    let outcome;
    try {
      outcome = applyOperations(working, patch.operations);
    } catch (err) {
      this.record({ ...base, outcome: 'invalid', error: err.message });
      return rejected(err.code || 'INVALID_OPERATION', err.message, { operationIndex: err.operationIndex });
    }
    const introduced = newProblems(documentProblems(current.doc), documentProblems(working));
    if (introduced.length) {
      this.record({ ...base, outcome: 'invalid', problems: introduced.map(p => p.message) });
      return rejected('VALIDATION_FAILED', 'The patch would damage the document.', { problems: introduced.map(p => p.message) });
    }

    const { patch: forwardPatch } = diffDocument(snapshotDocument(current.doc), working);
    const preview = {
      projectId: patch.projectId,
      patchId: patch.patchId,
      baseVersion: current.version,
      summary: outcome.summary,
      created: outcome.created,
      affectedNodeIds: [...outcome.affected],
      deletedNodeIds: [...outcome.deleted]
    };
    if (!forwardPatch) return { status: 'no_change', ...preview };
    if (dryRun) return { status: 'preview', approvalRequired: reasons, ...preview };
    if (reasons.length && !approved) {
      this.record({ ...base, outcome: 'approval_required', reasons });
      return { status: 'approval_required', reasons, ...preview };
    }

    const { patch: inversePatch } = diffDocument(snapshotDocument(working), current.doc);
    let version;
    try {
      version = this.store.commit(patch.projectId, { doc: working, expectedVersion: current.version, forwardPatch, actor });
    } catch (err) {
      if (err instanceof StoreConflictError) return rejected('STALE_VERSION', err.message, { currentVersion: err.currentVersion });
      throw err;
    }

    const result = { status: 'applied', version, ...preview };
    this.store.appendHistory(patch.projectId, {
      patchId: patch.patchId,
      opsHash,
      kind: 'patch',
      description: patch.description || outcome.summary.slice(0, 3).join('; '),
      actor: { kind: actor.kind, id: actor.id, name: actor.name || actor.id },
      at: new Date().toISOString(),
      baseVersion: current.version,
      version,
      approvedDestructive: reasons.length ? reasons : undefined,
      approvedBy,
      ...historyExtra,
      forwardPatch,
      inversePatch,
      result
    });
    this.record({ ...base, outcome: 'applied', version, summary: outcome.summary, affected: preview.affectedNodeIds.length, deleted: preview.deletedNodeIds.length });
    return result;
  }

  /**
   * History, newest first, without the stored patches.
   * @param {string} projectId
   * @param {{ actor?: Actor, limit?: number }} [options]
   */
  history(projectId, { actor, limit = 50 } = {}) {
    if (!canAccess(actor, projectId, SCOPES.READ)) return rejected('FORBIDDEN', 'This connection may not read this project.');
    const entries = this.store.history(projectId).slice(-limit).reverse()
      .map(({ forwardPatch, inversePatch, result, opsHash, ...rest }) => ({ ...rest, summary: result?.summary, affectedNodeIds: result?.affectedNodeIds }));
    return { status: 'ok', entries };
  }

  /**
   * Undoes an applied patch with its inverse. Refused if any layer it touched
   * has changed since, so later work (a designer's or another agent's) is
   * never silently thrown away.
   */
  /**
   * @param {string} projectId
   * @param {string} patchId
   * @param {{ actor?: Actor }} [options]
   */
  rollback(projectId, patchId, { actor } = {}) {
    if (!canAccess(actor, projectId, SCOPES.WRITE)) return rejected('FORBIDDEN', 'This connection may not change this project.');
    const entry = this.store.history(projectId).find(e => e.patchId === patchId && e.kind === 'patch');
    if (!entry) return rejected('NOT_FOUND', `No applied patch "${patchId}" in this project's history.`);
    if (entry.rolledBackBy) return rejected('ALREADY_ROLLED_BACK', `Patch "${patchId}" was already rolled back.`);
    const current = this.store.get(projectId);
    if (!current) return rejected('PROJECT_NOT_FOUND', `Project "${projectId}" was not found.`);

    // Each layer and field the patch wrote must still hold what it wrote.
    const changedSince = [];
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    for (const [pageId, change] of Object.entries(entry.forwardPatch.pages || {})) {
      const page = current.doc.pages.find(p => p.id === pageId);
      for (const [nodeId, node] of Object.entries(change.upsert || {})) {
        if (!same(page?.nodes?.[nodeId], node)) changedSince.push(page?.nodes?.[nodeId]?.name || nodeId);
      }
      for (const nodeId of change.remove || []) if (page?.nodes?.[nodeId]) changedSince.push(nodeId);
    }
    for (const [key, value] of Object.entries(entry.forwardPatch.top || {})) {
      if (!same(current.doc[key], value)) changedSince.push(`document ${key}`);
    }
    if (changedSince.length) {
      return rejected('CONFLICT', 'Some of these layers have changed since, so rolling back would lose that work.', { changedSince: [...new Set(changedSince)].slice(0, 50) });
    }

    const working = applyDocPatch(clone(current.doc), clone(entry.inversePatch));
    const { patch: forwardPatch } = diffDocument(snapshotDocument(current.doc), working);
    let version;
    try {
      version = this.store.commit(projectId, { doc: working, expectedVersion: current.version, forwardPatch, actor });
    } catch (err) {
      if (err instanceof StoreConflictError) return rejected('STALE_VERSION', err.message, { currentVersion: err.currentVersion });
      throw err;
    }
    const rollbackId = `${patchId}:rollback`;
    const { patch: inversePatch } = diffDocument(snapshotDocument(working), current.doc);
    this.store.appendHistory(projectId, {
      patchId: rollbackId, kind: 'rollback', rollsBack: patchId,
      description: `Rolled back: ${entry.description}`,
      actor: { kind: actor.kind, id: actor.id, name: actor.name || actor.id },
      at: new Date().toISOString(), baseVersion: current.version, version, forwardPatch, inversePatch,
      result: { status: 'rolled_back', version }
    });
    this.store.updateHistory(projectId, patchId, { rolledBackBy: rollbackId });
    this.record({ action: 'rollback', projectId, patchId, actor: { kind: actor.kind, id: actor.id }, outcome: 'applied', version });
    return { status: 'rolled_back', patchId, version };
  }
}
