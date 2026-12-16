// @ts-check
/**
 * Agent proposals, execution modes and human review.
 *
 * Every agent write arrives here (never straight at the patch service):
 *
 * - Suggest: every change becomes a proposal; nothing changes until a
 *   person approves it.
 * - Assisted (default): safe changes apply at once and wait for the
 *   designer to keep or revert them; destructive ones become proposals.
 * - Autonomous: safe changes apply without review; destructive ones still
 *   become proposals. Sensitive operations always need a person.
 *
 * Approving, rejecting, keeping, reverting and changing the mode are human
 * actions: they are only reachable from the review API, which requires the
 * project owner's key, never from an agent's tools.
 */
import { randomUUID } from 'node:crypto';
import { SCOPES } from './patch_service.js';

export const MODES = ['suggest', 'assisted', 'autonomous'];
export const DEFAULT_MODE = 'assisted';
const KEEP_DECIDED = 100;

const rejected = (code, message, extra = {}) => ({ status: 'rejected', code, message, ...extra });
const publicActor = a => a && { kind: a.kind, id: a.id, name: a.name || a.id };

export class ProposalService {
  /**
   * @param {{ store: any, service: import('./patch_service.js').PatchService, audit?: import('./audit_log.js').AuditLog }} deps
   */
  constructor({ store, service, audit = null }) {
    this.store = store;
    this.service = service;
    this.audit = audit;
  }

  state(projectId) {
    const meta = this.store.meta(projectId);
    if (!meta) return null;
    meta.mode ||= DEFAULT_MODE;
    meta.proposals ||= [];
    return meta;
  }

  save(projectId, event) {
    const state = this.state(projectId);
    if (state) {
      const decided = state.proposals.filter(p => p.status !== 'pending');
      if (decided.length > KEEP_DECIDED) {
        const drop = new Set(decided.slice(0, decided.length - KEEP_DECIDED).map(p => p.id));
        state.proposals = state.proposals.filter(p => !drop.has(p.id));
      }
    }
    this.store.saveMeta(projectId);
    if (event) this.store.notify(projectId, event);
  }

  mode(projectId) { return this.state(projectId)?.mode || DEFAULT_MODE; }

  // ------------------------------------------------------------------ agents

  /**
   * An agent's change, routed by the project's mode.
   * @param {any} input patch
   * @param {{ actor: any, dryRun?: boolean, supersedes?: string }} options
   */
  submit(input, { actor, dryRun = false, supersedes = undefined }) {
    const preview = this.service.apply(input, { actor, dryRun: true });
    if (preview.status !== 'preview') return preview; // refused or no change
    if (dryRun) return preview;

    const projectId = input.projectId;
    const state = this.state(projectId);
    if (!state) return rejected('PROJECT_NOT_FOUND', `Project "${projectId}" was not found.`);

    const existing = state.proposals.find(p => p.patchId === input.patchId);
    if (existing) return { ...this.proposalForAgent(existing), replayed: true };

    const needsApproval = (preview.approvalRequired || []).length > 0;
    if (state.mode === 'suggest' || needsApproval) {
      const proposal = {
        id: `prop_${randomUUID().slice(0, 12)}`,
        patchId: input.patchId,
        patch: input,
        actor: publicActor(actor),
        agentScopes: actor.scopes,
        description: input.description || preview.summary.slice(0, 2).join('; '),
        summary: preview.summary,
        reasons: preview.approvalRequired || [],
        affectedNodeIds: preview.affectedNodeIds,
        deletedNodeIds: preview.deletedNodeIds,
        baseVersion: preview.baseVersion,
        createdAt: new Date().toISOString(),
        status: 'pending',
        supersedes: supersedes || null
      };
      if (supersedes) {
        const old = state.proposals.find(p => p.id === supersedes && p.status === 'pending' && p.actor?.id === actor.id);
        if (old) Object.assign(old, { status: 'superseded', decidedAt: proposal.createdAt, supersededBy: proposal.id });
      }
      state.proposals.push(proposal);
      this.audit?.log({ action: 'proposal_created', projectId, proposalId: proposal.id, actor: proposal.actor, mode: state.mode, reasons: proposal.reasons });
      this.save(projectId, { kind: 'proposal_created', proposalId: proposal.id, actor: proposal.actor, description: proposal.description });
      return {
        ...this.proposalForAgent(proposal),
        message: state.mode === 'suggest'
          ? 'The project is in Suggest mode: your change is waiting for the designer to approve it in DesignForge. Check its status with get_proposals.'
          : 'This change needs the designer\'s approval in DesignForge. Check its status with get_proposals.'
      };
    }

    const result = this.service.apply(input, { actor, historyExtra: { mode: state.mode, review: state.mode === 'assisted' ? 'pending' : 'auto' } });
    if (result.status === 'applied') {
      this.save(projectId, { kind: 'patch_applied', patchId: input.patchId, actor: publicActor(actor), review: state.mode === 'assisted' ? 'pending' : 'auto', affectedNodeIds: result.affectedNodeIds });
      if (state.mode === 'assisted') return { ...result, review: 'pending', message: 'Applied. The designer can keep or revert it in DesignForge.' };
    }
    return result;
  }

  proposalForAgent(p) {
    return {
      status: p.status === 'pending' ? 'proposed' : p.status,
      proposalId: p.id,
      patchId: p.patchId,
      description: p.description,
      summary: p.summary,
      reasons: p.reasons,
      createdAt: p.createdAt,
      decidedAt: p.decidedAt || null,
      decision: p.status === 'pending' ? null : { status: p.status, by: p.decidedBy || null, reason: p.reason || null, version: p.resultVersion || null, rebased: p.rebased || false },
      supersedes: p.supersedes || null
    };
  }

  /** An agent's own proposals (an agent cannot see other agents' pending work). */
  agentView(projectId, actor, { status = null, limit = 50 } = {}) {
    const state = this.state(projectId);
    if (!state) return rejected('PROJECT_NOT_FOUND', `Project "${projectId}" was not found.`);
    const mine = state.proposals.filter(p => p.actor?.id === actor.id && (!status || p.status === status)).slice(-limit).reverse();
    return { status: 'ok', mode: state.mode, proposals: mine.map(p => this.proposalForAgent(p)) };
  }

  // ------------------------------------------------------------------ people

  /** Everything the review panel shows. */
  reviewState(projectId) {
    const state = this.state(projectId);
    if (!state) return null;
    const history = this.store.history(projectId);
    const view = e => ({
      patchId: e.patchId, kind: e.kind, description: e.description, actor: e.actor, at: e.at, version: e.version,
      summary: e.result?.summary || [], affectedNodeIds: e.result?.affectedNodeIds || [], deletedNodeIds: e.result?.deletedNodeIds || [],
      review: e.review || null, reviewedBy: e.reviewedBy || null, approvedBy: e.approvedBy || null,
      rolledBackBy: e.rolledBackBy || null, rollsBack: e.rollsBack || null
    });
    return {
      mode: state.mode,
      proposals: state.proposals.slice().reverse().map(({ patch, agentScopes, ...p }) => ({ ...p, operationCount: patch?.operations?.length || 0 })),
      pendingReviews: history.filter(e => e.review === 'pending' && !e.rolledBackBy).reverse().map(view),
      activity: history.slice(-100).reverse().map(view)
    };
  }

  setMode(projectId, mode, { by }) {
    if (!MODES.includes(mode)) return rejected('INVALID', `Mode must be one of ${MODES.join(', ')}.`);
    const state = this.state(projectId);
    if (!state) return rejected('PROJECT_NOT_FOUND', `Project "${projectId}" was not found.`);
    const from = state.mode;
    state.mode = mode;
    this.audit?.log({ action: 'mode_changed', projectId, by, from, to: mode });
    this.save(projectId, { kind: 'mode_changed', mode, by });
    return { status: 'ok', mode };
  }

  /** Applies a pending proposal on the current version (rebased if the file moved on). */
  approve(projectId, proposalId, { by }) {
    const state = this.state(projectId);
    const p = state?.proposals.find(x => x.id === proposalId);
    if (!p) return rejected('NOT_FOUND', 'That proposal does not exist.');
    if (p.status !== 'pending') return rejected('ALREADY_DECIDED', `That proposal was already ${p.status}.`);
    const current = this.store.get(projectId);
    // The person's approval covers exactly this patch, including its destructive parts.
    /** @type {import('./patch_service.js').Actor} */
    const actor = { kind: 'agent', id: p.actor.id, name: p.actor.name, projects: [projectId], scopes: [SCOPES.READ, SCOPES.WRITE, SCOPES.DESTRUCTIVE] };
    const result = this.service.apply({ ...p.patch, baseVersion: current.version }, {
      actor, approved: true, approvedBy: by, historyExtra: { review: 'accepted', reviewedBy: by, proposalId: p.id }
    });
    const now = new Date().toISOString();
    if (result.status === 'applied') {
      Object.assign(p, { status: 'approved', decidedBy: by, decidedAt: now, resultVersion: result.version, rebased: p.baseVersion !== current.version });
    } else {
      Object.assign(p, { status: 'failed', decidedBy: by, decidedAt: now, reason: result.message || result.status });
    }
    this.audit?.log({ action: 'proposal_decided', projectId, proposalId, by, outcome: p.status, reason: p.reason });
    this.save(projectId, { kind: 'proposal_decided', proposalId, status: p.status, by });
    return { status: p.status, proposalId, version: result.version, result };
  }

  reject(projectId, proposalId, { by, reason = '' }) {
    const p = this.state(projectId)?.proposals.find(x => x.id === proposalId);
    if (!p) return rejected('NOT_FOUND', 'That proposal does not exist.');
    if (p.status !== 'pending') return rejected('ALREADY_DECIDED', `That proposal was already ${p.status}.`);
    Object.assign(p, { status: 'rejected', decidedBy: by, decidedAt: new Date().toISOString(), reason: String(reason || '').slice(0, 1000) });
    this.audit?.log({ action: 'proposal_decided', projectId, proposalId, by, outcome: 'rejected', reason: p.reason });
    this.save(projectId, { kind: 'proposal_decided', proposalId, status: 'rejected', by });
    return { status: 'rejected', proposalId };
  }

  /** Keep an applied agent change (Assisted mode). */
  keep(projectId, patchId, { by }) {
    const entry = this.store.history(projectId).find(e => e.patchId === patchId);
    if (!entry) return rejected('NOT_FOUND', 'That change is not in the history.');
    if (entry.review !== 'pending') return rejected('ALREADY_DECIDED', 'That change is not waiting for review.');
    this.store.updateHistory(projectId, patchId, { review: 'accepted', reviewedBy: by, reviewedAt: new Date().toISOString() });
    this.audit?.log({ action: 'review', projectId, patchId, by, outcome: 'kept' });
    this.save(projectId, { kind: 'review', patchId, review: 'accepted', by });
    return { status: 'accepted', patchId };
  }

  /** Revert an applied agent change; refused if someone changed those layers since. */
  revert(projectId, patchId, { by }) {
    /** @type {import('./patch_service.js').Actor} */
    const person = { kind: 'user', id: `owner:${by}`, name: by, projects: [projectId], scopes: [SCOPES.READ, SCOPES.WRITE] };
    const result = this.service.rollback(projectId, patchId, { actor: person });
    if (result.status === 'rolled_back') {
      this.store.updateHistory(projectId, patchId, { review: 'reverted', reviewedBy: by, reviewedAt: new Date().toISOString() });
      this.audit?.log({ action: 'review', projectId, patchId, by, outcome: 'reverted' });
      this.save(projectId, { kind: 'review', patchId, review: 'reverted', by });
    }
    return result;
  }
}
