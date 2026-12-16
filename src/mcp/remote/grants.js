// @ts-check
/**
 * Connection grants: which signed-in people (or everyone in an organization)
 * may reach which project over the remote MCP endpoint, and how far.
 *
 * Only the project's owner creates or revokes grants (through the review
 * API, with the owner key). A token's scopes can narrow what a grant allows,
 * never widen it, and an agent has no tool that touches grants. Grants are
 * checked on every call, so a revocation takes effect at once.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SCOPES } from '../../engine/patch/patch_service.js';

/** What a person can choose in DesignForge, as scopes. */
export const ACCESS_LEVELS = {
  read: [SCOPES.READ],
  edit: [SCOPES.READ, SCOPES.WRITE],
  edit_delete: [SCOPES.READ, SCOPES.WRITE, SCOPES.DESTRUCTIVE]
};

const SUBJECT = /^[A-Za-z0-9_.:@|+-]{1,200}$/;
const TENANT = /^[A-Za-z0-9_.:@|+-]{1,200}$/;

/**
 * @typedef {{ id: string, projectId: string, tenant: string|null, subject: string, access: keyof typeof ACCESS_LEVELS, scopes: string[], label: string,
 *   createdBy: string, createdAt: string, expiresAt: string|null, revokedAt: string|null, revokedBy: string|null }} Grant
 */

export class GrantStore {
  /** @param {{ dir?: string|null }} options a directory to keep grants in; none keeps them in memory */
  constructor({ dir = null } = {}) {
    this.file = dir ? path.join(dir, 'remote-grants.json') : null;
    /** @type {Grant[]} */
    this.grants = [];
    if (this.file && fs.existsSync(this.file)) {
      try { this.grants = JSON.parse(fs.readFileSync(this.file, 'utf8')).grants || []; } catch { this.grants = []; }
    }
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ grants: this.grants }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /**
   * @param {{ projectId: string, subject: string, tenant?: string|null, access?: string, label?: string, expiresInDays?: number|null, createdBy: string }} input
   * @returns {{ grant?: Grant, error?: string }}
   */
  create({ projectId, subject, tenant = null, access = 'edit', label = '', expiresInDays = null, createdBy }) {
    subject = String(subject || '').trim();
    tenant = tenant == null || String(tenant).trim() === '' ? null : String(tenant).trim();
    if (!Object.hasOwn(ACCESS_LEVELS, access)) return { error: `Access must be one of ${Object.keys(ACCESS_LEVELS).join(', ')}.` };
    if (subject === '*') {
      if (!tenant) return { error: 'Everyone-in-an-organization access needs the organization id.' };
    } else if (!SUBJECT.test(subject)) {
      return { error: 'Enter the person\'s user id from your identity provider (the token\'s "sub").' };
    }
    if (tenant && !TENANT.test(tenant)) return { error: 'That organization id has characters that are not allowed.' };
    const days = expiresInDays == null || String(expiresInDays).trim() === '' ? null : Number(expiresInDays);
    if (days !== null && !(days > 0 && days <= 3650)) return { error: 'Expiry must be between 1 and 3650 days.' };

    /** @type {Grant} */
    const grant = {
      id: `grant_${randomUUID().slice(0, 12)}`,
      projectId,
      tenant,
      subject,
      access: /** @type {keyof typeof ACCESS_LEVELS} */ (access),
      scopes: ACCESS_LEVELS[access].slice(),
      label: String(label || '').slice(0, 120),
      createdBy: String(createdBy || 'Owner').slice(0, 80),
      createdAt: new Date().toISOString(),
      expiresAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null,
      revokedAt: null,
      revokedBy: null
    };
    this.grants.push(grant);
    this.save();
    return { grant };
  }

  /** @returns {Grant[]} */
  list(projectId) {
    return this.grants.filter(g => g.projectId === projectId);
  }

  /** @returns {Grant|null} the revoked grant */
  revoke(projectId, grantId, by) {
    const g = this.grants.find(x => x.id === grantId && x.projectId === projectId);
    if (!g || g.revokedAt) return null;
    Object.assign(g, { revokedAt: new Date().toISOString(), revokedBy: String(by || 'Owner').slice(0, 80) });
    this.save();
    return g;
  }

  static active(g, now = Date.now()) {
    return !g.revokedAt && (!g.expiresAt || new Date(g.expiresAt).getTime() > now);
  }

  /** Does this grant cover a caller with this subject and organization? */
  static covers(g, { subject, tenant }) {
    if (g.tenant !== (tenant ?? null)) return false;
    return g.subject === '*' || g.subject === subject;
  }

  /**
   * Projects this caller may reach, with the scopes for each: the grant's
   * scopes intersected with the token's.
   * @param {{ subject: string, tenant: string|null, scopes: string[] }} who
   * @returns {Record<string, string[]>}
   */
  projectScopesFor(who) {
    /** @type {Record<string, string[]>} */
    const out = Object.create(null);
    const now = Date.now();
    for (const g of this.grants) {
      if (!GrantStore.active(g, now) || !GrantStore.covers(g, who)) continue;
      const allowed = g.scopes.filter(s => who.scopes.includes(s));
      out[g.projectId] = [...new Set([...(out[g.projectId] || []), ...allowed])];
    }
    return out;
  }
}
