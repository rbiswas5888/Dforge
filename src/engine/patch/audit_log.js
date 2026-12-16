// @ts-check
/**
 * Append-only audit log of agent and patch activity.
 *
 * With a directory, entries are written as JSON lines, one file per day
 * (audit-YYYY-MM-DD.jsonl), so they survive restarts. Secrets are redacted
 * before anything is written: any field whose name looks like a key, token,
 * password or authorization header, and anything that looks like a bearer
 * token or API key in a string.
 */
import fs from 'node:fs';
import path from 'node:path';

const SECRET_KEY = /(api[-_]?key|secret|password|passwd|token|authorization|cookie|credential|ownerkey)/i;
const SECRET_VALUE = /(bearer\s+[a-z0-9._~+/-]+=*|sk-[a-z0-9_-]{12,}|sk-ant-[a-z0-9_-]{12,}|AIza[0-9a-z_-]{20,})/gi;

export function redact(value, depth = 0) {
  if (depth > 8) return '[…]';
  if (typeof value === 'string') return value.replace(SECRET_VALUE, '[redacted]').slice(0, 2000);
  if (Array.isArray(value)) return value.slice(0, 50).map(v => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1);
    return out;
  }
  return value;
}

export class AuditLog {
  /** @param {{ dir?: string|null, memoryLimit?: number }} options */
  constructor({ dir = null, memoryLimit = 1000 } = {}) {
    this.dir = dir;
    this.memoryLimit = memoryLimit;
    this.recent = [];
    if (dir) fs.mkdirSync(dir, { recursive: true });
  }

  /** Records one event: { action, projectId, actor, outcome, ... }. Returns the stored entry. */
  log(event) {
    const entry = redact({ at: new Date().toISOString(), ...event });
    this.recent.push(entry);
    if (this.recent.length > this.memoryLimit) this.recent.shift();
    if (this.dir) {
      const file = path.join(this.dir, `audit-${entry.at.slice(0, 10)}.jsonl`);
      try { fs.appendFileSync(file, `${JSON.stringify(entry)}\n`); } catch (err) { console.warn(`[audit] could not write ${file}: ${err.message}`); }
    }
    return entry;
  }

  /** Most recent entries for a project, newest first. */
  query({ projectId = null, limit = 100 } = {}) {
    return this.recent.filter(e => !projectId || e.projectId === projectId).slice(-limit).reverse();
  }
}
