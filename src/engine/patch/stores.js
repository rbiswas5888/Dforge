// @ts-check
/**
 * Where documents live for the patch service.
 *
 * A store hands out a project's document and version, and commits a new
 * document only if the version is still the one the patch was planned
 * against (compare-and-set), so two agents can never overwrite each other.
 *
 * - MemoryDocumentStore: tests and stand-alone tools.
 * - HubDocumentStore: the collaboration hub's saved projects. Commits are
 *   saved to disk with the project and sent to every open editor as the
 *   same layer patch a human collaborator's edit produces.
 */

const clone = v => JSON.parse(JSON.stringify(v));
export const HISTORY_LIMIT = 200;

export class StoreConflictError extends Error {
  constructor(currentVersion) {
    super(`The document changed (now version ${currentVersion}); re-read it and plan again.`);
    this.code = 'STALE_VERSION';
    this.currentVersion = currentVersion;
  }
}

export class MemoryDocumentStore {
  constructor() { this.projects = new Map(); }

  put(projectId, doc, version = 1) {
    this.projects.set(projectId, { doc: clone(doc), version, history: [] });
  }

  /** { doc, version } (the caller must not mutate doc), or null. */
  get(projectId) {
    const p = this.projects.get(projectId);
    return p ? { doc: p.doc, version: p.version } : null;
  }

  commit(projectId, { doc, expectedVersion }) {
    const p = this.projects.get(projectId);
    if (!p) throw Object.assign(new Error(`Project "${projectId}" was not found.`), { code: 'PROJECT_NOT_FOUND' });
    if (p.version !== expectedVersion) throw new StoreConflictError(p.version);
    p.doc = doc;
    p.version += 1;
    return p.version;
  }

  history(projectId) { return this.projects.get(projectId)?.history || []; }

  /** Mutable per-project record for agent settings, proposals and reviews. */
  meta(projectId) {
    const p = this.projects.get(projectId);
    if (!p) return null;
    p.meta ||= {};
    return p.meta;
  }

  saveMeta() { /* in memory */ }

  /** Sends an agent-activity event to open editors (none in memory). */
  notify() {}

  appendHistory(projectId, entry) {
    const list = this.projects.get(projectId)?.history;
    if (!list) return;
    list.push(entry);
    if (list.length > HISTORY_LIMIT) list.splice(0, list.length - HISTORY_LIMIT);
  }

  updateHistory(projectId, patchId, changes) {
    const entry = this.history(projectId).find(e => e.patchId === patchId);
    if (entry) Object.assign(entry, changes);
  }
}

export class HubDocumentStore {
  /** @param {import('../../collab/server/collab_hub.js').CollabHub} hub */
  constructor(hub) { this.hub = hub; }

  get(projectId) {
    const project = this.hub.getProject(projectId);
    return project?.doc ? { doc: project.doc, version: project.docVersion } : null;
  }

  commit(projectId, { doc, expectedVersion, forwardPatch, actor }) {
    const project = this.hub.getProject(projectId);
    if (!project?.doc) throw Object.assign(new Error(`Project "${projectId}" was not found.`), { code: 'PROJECT_NOT_FOUND' });
    if (project.docVersion !== expectedVersion) throw new StoreConflictError(project.docVersion);
    project.doc = doc;
    project.docVersion += 1;
    this.hub.saveProject(projectId);
    // Open editors apply it exactly like a collaborator's edit.
    if (forwardPatch) this.hub.broadcastAgentPatch(projectId, forwardPatch, actor, project.docVersion);
    return project.docVersion;
  }

  history(projectId) { return this.hub.getProject(projectId)?.patchHistory || []; }

  /** Mutable per-project record (saved with the project). */
  meta(projectId) {
    const project = this.hub.getProject(projectId);
    if (!project?.doc) return null;
    project.agentState ||= {};
    return project.agentState;
  }

  saveMeta(projectId) { this.hub.saveProject(projectId); }

  /** Tells open editors that agent activity changed (proposal, review, mode). */
  notify(projectId, event) { this.hub.broadcastToRoom(projectId, { type: 'agent_activity', ...event, at: Date.now() }); }

  appendHistory(projectId, entry) {
    const project = this.hub.getProject(projectId);
    if (!project) return;
    project.patchHistory = [...(project.patchHistory || []), entry].slice(-HISTORY_LIMIT);
    this.hub.saveProject(projectId);
  }

  updateHistory(projectId, patchId, changes) {
    const entry = this.history(projectId).find(e => e.patchId === patchId);
    if (entry) { Object.assign(entry, changes); this.hub.saveProject(projectId); }
  }
}
