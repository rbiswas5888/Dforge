// @ts-check
/**
 * Where AI keys and built-in usage are kept, per user.
 *
 *   DF_AI_STORE=file     (default) one JSON file, <data>/ai-store.json, mode 0600,
 *                        written atomically. No dependency.
 *   DF_AI_STORE=sqlite   <data>/ai-store.sqlite through Node's built-in node:sqlite
 *                        (Node 22.13+; still marked experimental). Falls back to
 *                        the file store when node:sqlite is not available.
 *   DF_AI_STORE=memory   nothing on disk (tests, throwaway servers)
 *
 * Records hold ciphertext only (see secrets.js); the store never sees a key.
 * Optionally an encrypted copy of the whole store is kept in a Google Drive
 * folder (drive_backup.js).
 *
 * @typedef {{ userId: string, provider: string, ciphertext: string, baseUrl: string|null,
 *             source: 'pasted'|'oauth', updatedAt: string }} KeyRecord
 * @typedef {{ version: 1, keys: Record<string, Record<string, KeyRecord>>,
 *             usage: Record<string, Record<string, number>> }} StoreSnapshot
 * @typedef {{
 *   kind: string,
 *   getKey(userId: string, provider: string): Promise<KeyRecord|null>,
 *   listKeys(userId: string): Promise<KeyRecord[]>,
 *   putKey(record: KeyRecord): Promise<void>,
 *   deleteKey(userId: string, provider: string): Promise<boolean>,
 *   addUsage(userId: string, day: string, usd: number): Promise<number>,
 *   getUsage(userId: string, day: string): Promise<number>,
 *   exportSnapshot(): Promise<StoreSnapshot>,
 *   importSnapshot(snapshot: StoreSnapshot): Promise<void>,
 *   isEmpty(): Promise<boolean>,
 *   onChange?: (() => void) | null
 * }} KeyStore
 */
import fs from 'node:fs';
import path from 'node:path';

const emptySnapshot = () => /** @type {StoreSnapshot} */ ({ version: 1, keys: {}, usage: {} });
/** Usage older than this many days is dropped when a day is written. */
const USAGE_DAYS_KEPT = 45;

function pruneUsage(days) {
  const cutoff = new Date(Date.now() - USAGE_DAYS_KEPT * 864e5).toISOString().slice(0, 10);
  for (const day of Object.keys(days)) if (day < cutoff) delete days[day];
}

/**
 * JSON file (or memory when `file` is null). Writes are queued, so two quick
 * changes never interleave, and land through a temp file + rename.
 * @param {string|null} file
 * @returns {KeyStore}
 */
export function createFileStore(file) {
  /** @type {StoreSnapshot} */
  let data = emptySnapshot();
  if (file) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && parsed.version === 1) data = { version: 1, keys: parsed.keys || {}, usage: parsed.usage || {} };
    } catch (err) {
      if (/** @type {any} */ (err).code !== 'ENOENT') throw new Error(`Cannot read the AI key store at ${file}: ${/** @type {Error} */ (err).message}`);
    }
  }
  let queue = Promise.resolve();
  const store = /** @type {KeyStore} */ ({
    kind: file ? 'file' : 'memory',
    onChange: null,
    async getKey(userId, provider) { return data.keys[userId]?.[provider] ? { ...data.keys[userId][provider] } : null; },
    async listKeys(userId) { return Object.values(data.keys[userId] || {}).map(r => ({ ...r })); },
    async putKey(record) { (data.keys[record.userId] ||= {})[record.provider] = { ...record }; await save(); },
    async deleteKey(userId, provider) {
      if (!data.keys[userId]?.[provider]) return false;
      delete data.keys[userId][provider];
      if (!Object.keys(data.keys[userId]).length) delete data.keys[userId];
      await save();
      return true;
    },
    async addUsage(userId, day, usd) {
      const days = (data.usage[userId] ||= {});
      days[day] = Math.round(((days[day] || 0) + Math.max(0, usd)) * 1e6) / 1e6;
      pruneUsage(days);
      await save();
      return days[day];
    },
    async getUsage(userId, day) { return data.usage[userId]?.[day] || 0; },
    async exportSnapshot() { return JSON.parse(JSON.stringify(data)); },
    async importSnapshot(snapshot) { data = { version: 1, keys: snapshot.keys || {}, usage: snapshot.usage || {} }; await save(); },
    async isEmpty() { return !Object.keys(data.keys).length && !Object.keys(data.usage).length; }
  });
  function save() {
    queue = queue.then(() => {
      if (file) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
        fs.renameSync(tmp, file);
      }
      store.onChange?.();
    });
    return queue;
  }
  return store;
}

/**
 * SQLite through node:sqlite. Returns null when the runtime has no node:sqlite.
 * @param {string} file
 * @returns {Promise<KeyStore|null>}
 */
export async function createSqliteStore(file) {
  /** @type {any} */
  let sqlite;
  try {
    // Silence only the experimental warning node:sqlite prints on load.
    const emit = process.emitWarning;
    process.emitWarning = /** @type {any} */ ((warning, ...rest) => {
      if (String(/** @type {any} */ (warning)?.message || warning).includes('SQLite')) return;
      return emit.call(process, warning, ...rest);
    });
    try { sqlite = await import('node:sqlite'); } finally { process.emitWarning = emit; }
  } catch {
    return null;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new sqlite.DatabaseSync(file);
  try { fs.chmodSync(file, 0o600); } catch { /* not supported on this filesystem */ }
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_keys (
      user_id TEXT NOT NULL, provider TEXT NOT NULL, ciphertext TEXT NOT NULL,
      base_url TEXT, source TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, provider));
    CREATE TABLE IF NOT EXISTS ai_usage (
      user_id TEXT NOT NULL, day TEXT NOT NULL, usd REAL NOT NULL,
      PRIMARY KEY (user_id, day));`);
  const row = r => r ? /** @type {KeyRecord} */ ({ userId: r.user_id, provider: r.provider, ciphertext: r.ciphertext, baseUrl: r.base_url ?? null, source: r.source, updatedAt: r.updated_at }) : null;
  const q = {
    get: db.prepare('SELECT * FROM ai_keys WHERE user_id = ? AND provider = ?'),
    list: db.prepare('SELECT * FROM ai_keys WHERE user_id = ? ORDER BY provider'),
    put: db.prepare(`INSERT INTO ai_keys (user_id, provider, ciphertext, base_url, source, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, provider) DO UPDATE SET ciphertext = excluded.ciphertext, base_url = excluded.base_url, source = excluded.source, updated_at = excluded.updated_at`),
    del: db.prepare('DELETE FROM ai_keys WHERE user_id = ? AND provider = ?'),
    addUsage: db.prepare(`INSERT INTO ai_usage (user_id, day, usd) VALUES (?, ?, ?)
      ON CONFLICT (user_id, day) DO UPDATE SET usd = usd + excluded.usd`),
    getUsage: db.prepare('SELECT usd FROM ai_usage WHERE user_id = ? AND day = ?'),
    prune: db.prepare('DELETE FROM ai_usage WHERE day < ?'),
    allKeys: db.prepare('SELECT * FROM ai_keys'),
    allUsage: db.prepare('SELECT * FROM ai_usage'),
    count: db.prepare('SELECT (SELECT COUNT(*) FROM ai_keys) + (SELECT COUNT(*) FROM ai_usage) AS n')
  };
  const store = /** @type {KeyStore} */ ({
    kind: 'sqlite',
    onChange: null,
    async getKey(userId, provider) { return row(q.get.get(userId, provider)); },
    async listKeys(userId) { return q.list.all(userId).map(row); },
    async putKey(r) { q.put.run(r.userId, r.provider, r.ciphertext, r.baseUrl ?? null, r.source, r.updatedAt); store.onChange?.(); },
    async deleteKey(userId, provider) { const changed = Number(q.del.run(userId, provider).changes) > 0; if (changed) store.onChange?.(); return changed; },
    async addUsage(userId, day, usd) {
      q.addUsage.run(userId, day, Math.max(0, usd));
      q.prune.run(new Date(Date.now() - USAGE_DAYS_KEPT * 864e5).toISOString().slice(0, 10));
      store.onChange?.();
      return Number(q.getUsage.get(userId, day)?.usd || 0);
    },
    async getUsage(userId, day) { return Number(q.getUsage.get(userId, day)?.usd || 0); },
    async exportSnapshot() {
      const snap = emptySnapshot();
      for (const r of q.allKeys.all().map(row)) (snap.keys[r.userId] ||= {})[r.provider] = r;
      for (const u of q.allUsage.all()) (snap.usage[u.user_id] ||= {})[u.day] = Number(u.usd);
      return snap;
    },
    async importSnapshot(snapshot) {
      db.exec('BEGIN');
      try {
        db.exec('DELETE FROM ai_keys; DELETE FROM ai_usage;');
        for (const byProvider of Object.values(snapshot.keys || {})) for (const r of Object.values(byProvider)) q.put.run(r.userId, r.provider, r.ciphertext, r.baseUrl ?? null, r.source, r.updatedAt);
        for (const [userId, days] of Object.entries(snapshot.usage || {})) for (const [day, usd] of Object.entries(days)) q.addUsage.run(userId, day, Number(usd) || 0);
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
      store.onChange?.();
    },
    async isEmpty() { return Number(q.count.get().n) === 0; }
  });
  return store;
}

/**
 * The store DF_AI_STORE asks for.
 * @param {{ env?: Record<string, string|undefined>, dataDir: string|null, warn?: (m: string) => void }} options
 * @returns {Promise<KeyStore>}
 */
export async function createKeyStore({ env = process.env, dataDir, warn = console.warn }) {
  const kind = String(env.DF_AI_STORE || 'file').trim().toLowerCase();
  if (kind === 'memory' || !dataDir) return createFileStore(null);
  if (kind === 'sqlite') {
    const store = await createSqliteStore(path.join(dataDir, 'ai-store.sqlite'));
    if (store) return store;
    warn('DF_AI_STORE=sqlite needs Node 22.13 or later (node:sqlite); using the file store instead.');
  } else if (kind !== 'file') {
    warn(`DF_AI_STORE="${kind}" is not known; using the file store.`);
  }
  return createFileStore(path.join(dataDir, 'ai-store.json'));
}
