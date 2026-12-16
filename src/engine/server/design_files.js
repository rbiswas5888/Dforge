// @ts-check
/**
 * Design files in a folder on disk (DF_DESIGN_FILES_DIR).
 *
 * The browser keeps working from localStorage; every save is also sent here
 * and written as a plain `.dforge` file (the same JSON as File › Export):
 *
 *   <folder>/<Project name>/<File name>.dforge
 *   <folder>/.designforge-files.json      ids, projects and save times
 *   <folder>/.deleted/                    files deleted in the app
 *
 * On startup the browser reads the folder back, so designs survive clearing
 * the browser and appear in another browser on this computer. A `.dforge`
 * file dropped into a project folder by hand shows up as a design file.
 *
 * The person at this computer (the "local" user, see src/ai/server/identity.js)
 * uses the folder itself; signed-in users of a shared server each get
 * <folder>/users/<id>/. Requests must be same-origin and from a known user.
 *
 * Routes:
 *   GET    /api/files/status    { enabled, folder }
 *   GET    /api/files           { files: [{ id, projectId, projectName, name, updatedAt, path }], projects }
 *   GET    /api/files/:id       the document
 *   PUT    /api/files/:id       { projectId, projectName, name, updatedAt, document }
 *   DELETE /api/files/:id       moves the file to .deleted/
 *   PUT    /api/files/projects/:id  { name, description } (renames its folder)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { isSameOrigin } from '../../ai/server/llm_gateway.js';

export const INDEX_FILE = '.designforge-files.json';
export const DELETED_DIR = '.deleted';
export const EXTENSION = '.dforge';
const MAX_BODY = 64 * 1024 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
/** A file changed on disk this long after our own write counts as edited outside the app. */
const EXTERNAL_EDIT_SLACK_MS = 2000;

/**
 * A name that is safe as one path segment on macOS, Windows and Linux.
 * @param {unknown} raw
 * @param {string} [fallback]
 */
export function safeName(raw, fallback = 'Untitled') {
  let name = String(raw ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) name = `${name} file`;
  if (name.length > 120) name = name.slice(0, 120).trim();
  return name || fallback;
}

/** Folder from the environment, resolved against the app's root; null when off. */
export function designFilesDir(env, rootDir) {
  const raw = String(env.DF_DESIGN_FILES_DIR || '').trim();
  if (!raw || raw === 'off') return null;
  const expanded = raw.startsWith('~/') ? path.join(env.HOME || '', raw.slice(2)) : raw;
  return path.resolve(rootDir, expanded);
}

/** A stable id for a .dforge file found on disk without an index entry. */
export function diskFileId(relPath) {
  return `disk_${crypto.createHash('sha256').update(relPath).digest('hex').slice(0, 20)}`;
}

/** One folder's index and files. */
export function createFolder(dir) {
  const indexPath = path.join(dir, INDEX_FILE);
  let queue = Promise.resolve();
  /** Run index updates one at a time. @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  const serial = (fn) => { const run = queue.then(fn, fn); queue = run.then(() => {}, () => {}); return run; };

  async function readIndex() {
    try {
      const data = JSON.parse(await fs.readFile(indexPath, 'utf8'));
      return { version: 1, files: data.files || {}, projects: data.projects || {} };
    } catch (error) {
      if (/** @type {any} */ (error).code !== 'ENOENT') console.warn(`[design-files] ${INDEX_FILE} could not be read; rebuilding it from the folder.`);
      return { version: 1, files: {}, projects: {} };
    }
  }

  async function writeAtomic(file, text) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, text);
    await fs.rename(tmp, file);
  }

  const writeIndex = (index) => writeAtomic(indexPath, `${JSON.stringify(index, null, 2)}\n`);
  const abs = (rel) => path.join(dir, rel);

  async function exists(file) {
    try { await fs.access(file); return true; } catch { return false; }
  }

  /** Every .dforge under a project folder (one level deep), relative to dir. */
  async function scan() {
    const found = [];
    let entries = [];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return found; }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'users') continue;
      if (entry.isFile() && entry.name.endsWith(EXTENSION)) found.push(entry.name);
      if (!entry.isDirectory()) continue;
      let inner = [];
      try { inner = await fs.readdir(abs(entry.name), { withFileTypes: true }); } catch { continue; }
      for (const f of inner) if (f.isFile() && f.name.endsWith(EXTENSION) && !f.name.startsWith('.')) found.push(path.join(entry.name, f.name));
    }
    return found;
  }

  /** A path for this file's name inside its project folder that no other file uses. */
  function choosePath(index, id, projectName, name) {
    const folder = safeName(projectName, 'Untitled Project');
    const base = safeName(name, 'Untitled');
    const taken = new Set(Object.entries(index.files).filter(([other]) => other !== id).map(([, f]) => f.path.toLowerCase()));
    for (let n = 1; ; n++) {
      const rel = path.join(folder, `${n === 1 ? base : `${base} (${n})`}${EXTENSION}`);
      if (!taken.has(rel.toLowerCase())) return rel;
    }
  }

  async function list() {
    const index = await readIndex();
    const known = new Map(Object.entries(index.files).map(([id, f]) => [f.path, id]));
    const files = [];
    for (const rel of await scan()) {
      let stat;
      try { stat = await fs.stat(abs(rel)); } catch { continue; }
      const id = known.get(rel);
      const entry = id ? index.files[id] : null;
      const folder = path.dirname(rel) === '.' ? '' : path.dirname(rel);
      const projectId = entry?.projectId || `disk_project_${crypto.createHash('sha256').update(folder || '(root)').digest('hex').slice(0, 16)}`;
      const editedOutside = !entry || stat.mtimeMs > Date.parse(entry.writtenAt || 0) + EXTERNAL_EDIT_SLACK_MS;
      files.push({
        id: id || diskFileId(rel),
        projectId,
        projectName: entry?.projectName || index.projects[projectId]?.name || folder || 'Local storage',
        name: entry?.name || path.basename(rel, EXTENSION),
        updatedAt: editedOutside ? new Date(stat.mtimeMs).toISOString() : entry.updatedAt,
        path: rel,
        size: stat.size
      });
    }
    return { files, projects: index.projects };
  }

  async function locate(id) {
    const index = await readIndex();
    if (index.files[id] && await exists(abs(index.files[id].path))) return index.files[id].path;
    const listed = (await list()).files.find(f => f.id === id);
    return listed?.path || null;
  }

  async function read(id) {
    const rel = await locate(id);
    if (!rel) return null;
    return JSON.parse(await fs.readFile(abs(rel), 'utf8'));
  }

  function write(id, { projectId, projectName, name, updatedAt, document }) {
    return serial(async () => {
      const index = await readIndex();
      const prev = index.files[id] || (await list()).files.find(f => f.id === id) || null;
      const rel = choosePath(index, id, projectName, name || document?.name);
      await writeAtomic(abs(rel), `${JSON.stringify(document, null, 2)}\n`);
      if (prev?.path && prev.path !== rel && await exists(abs(prev.path))) {
        await fs.rm(abs(prev.path), { force: true });
        await removeIfEmpty(path.dirname(prev.path));
      }
      const now = new Date().toISOString();
      index.files[id] = { path: rel, projectId, projectName: safeName(projectName, 'Untitled Project'), name: name || document?.name || 'Untitled', updatedAt: updatedAt || now, writtenAt: now };
      if (projectId) index.projects[projectId] = { ...(index.projects[projectId] || {}), name: projectName || index.projects[projectId]?.name || 'Untitled Project' };
      await writeIndex(index);
      return { id, path: rel, updatedAt: index.files[id].updatedAt };
    });
  }

  async function removeIfEmpty(relDir) {
    if (!relDir || relDir === '.') return;
    try { if ((await fs.readdir(abs(relDir))).filter(n => n !== '.DS_Store').length === 0) await fs.rm(abs(relDir), { recursive: true }); } catch { /* not empty or gone */ }
  }

  function remove(id) {
    return serial(async () => {
      const index = await readIndex();
      const rel = index.files[id]?.path || (await list()).files.find(f => f.id === id)?.path;
      if (rel && await exists(abs(rel))) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const target = path.join(dir, DELETED_DIR, `${stamp} ${path.basename(rel)}`);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.rename(abs(rel), target);
        await removeIfEmpty(path.dirname(rel));
      }
      delete index.files[id];
      await writeIndex(index);
      return { id, removed: Boolean(rel) };
    });
  }

  /** Rename a project: its files move to the new folder name. */
  function renameProject(projectId, { name, description }) {
    return serial(async () => {
      const index = await readIndex();
      index.projects[projectId] = { ...(index.projects[projectId] || {}), name: name || index.projects[projectId]?.name || 'Untitled Project', ...(typeof description === 'string' ? { description } : {}) };
      const moved = [];
      for (const [id, entry] of Object.entries(index.files)) {
        if (entry.projectId !== projectId) continue;
        const rel = choosePath(index, id, index.projects[projectId].name, entry.name);
        if (rel !== entry.path && await exists(abs(entry.path))) {
          await fs.mkdir(path.dirname(abs(rel)), { recursive: true });
          await fs.rename(abs(entry.path), abs(rel));
          await removeIfEmpty(path.dirname(entry.path));
        }
        Object.assign(entry, { path: rel, projectName: safeName(index.projects[projectId].name, 'Untitled Project'), writtenAt: new Date().toISOString() });
        moved.push(id);
      }
      await writeIndex(index);
      return { projectId, moved };
    });
  }

  return { dir, list, read, write, remove, renameProject };
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('This design file is larger than 64 MB.'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('The request is not valid JSON.'), { status: 400 }); }
}

/**
 * @param {{ env?: Record<string, string|undefined>, rootDir: string,
 *   identity: { resolveUser: (req: any) => { id: string, source: string } | null },
 *   log?: (msg: string) => void }} options
 */
export function createDesignFilesApi({ env = process.env, rootDir, identity, log = console.log }) {
  const root = designFilesDir(env, rootDir);
  const folders = new Map();
  if (root) log(`[design-files] Saving design files to ${root}`);

  function folderFor(user) {
    const dir = user.source === 'local' ? root : path.join(/** @type {string} */ (root), 'users', safeName(user.id));
    if (!folders.has(dir)) folders.set(dir, createFolder(dir));
    return folders.get(dir);
  }

  /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://x');
    if (url.pathname !== '/api/files' && !url.pathname.startsWith('/api/files/')) return false;
    if (!isSameOrigin(req.headers)) { send(res, 403, { error: 'Design files can only be reached from DesignForge itself.' }); return true; }
    const rest = url.pathname.slice('/api/files'.length).replace(/^\/+/, '');
    const user = identity.resolveUser(req);

    if (rest === 'status' && req.method === 'GET') {
      send(res, 200, {
        enabled: Boolean(root && user),
        // The full path only for the person at this computer; others see the folder's name.
        folder: root ? (user?.source === 'local' ? root : path.basename(root)) : null,
        folderName: root ? path.basename(root) : null,
        reason: !root ? 'Set DF_DESIGN_FILES_DIR to save design files to a folder.' : !user ? 'Sign in to save design files to the folder.' : null
      });
      return true;
    }
    if (!root) { send(res, 404, { error: 'Saving to a folder is off. Set DF_DESIGN_FILES_DIR.' }); return true; }
    if (!user) { send(res, 401, { error: 'Sign in to use the design files folder.' }); return true; }
    const folder = folderFor(user);

    try {
      if (!rest && req.method === 'GET') { send(res, 200, await folder.list()); return true; }
      const projectMatch = /^projects\/([^/]+)$/.exec(rest);
      if (projectMatch && req.method === 'PUT') {
        const id = decodeURIComponent(projectMatch[1]);
        if (!ID_RE.test(id)) { send(res, 400, { error: 'Invalid project id.' }); return true; }
        const body = await readBody(req);
        send(res, 200, await folder.renameProject(id, { name: String(body.name || ''), description: body.description }));
        return true;
      }
      const id = decodeURIComponent(rest);
      if (!ID_RE.test(id)) { send(res, 400, { error: 'Invalid design file id.' }); return true; }
      if (req.method === 'GET') {
        const doc = await folder.read(id);
        if (!doc) send(res, 404, { error: 'That design file is not in the folder.' }); else send(res, 200, doc);
        return true;
      }
      if (req.method === 'PUT') {
        const body = await readBody(req);
        const doc = body.document;
        if (!doc || typeof doc !== 'object' || !Array.isArray(doc.pages)) { send(res, 400, { error: 'That is not a DesignForge document.' }); return true; }
        if (body.projectId && !ID_RE.test(String(body.projectId))) { send(res, 400, { error: 'Invalid project id.' }); return true; }
        send(res, 200, await folder.write(id, { projectId: body.projectId ? String(body.projectId) : null, projectName: String(body.projectName || ''), name: String(body.name || doc.name || ''), updatedAt: body.updatedAt ? String(body.updatedAt) : null, document: doc }));
        return true;
      }
      if (req.method === 'DELETE') { send(res, 200, await folder.remove(id)); return true; }
      send(res, 405, { error: 'Method not allowed.' });
    } catch (error) {
      const err = /** @type {any} */ (error);
      if (err.status) { send(res, err.status, { error: err.message }); return true; }
      console.warn('[design-files]', err);
      send(res, 500, { error: err.code === 'EACCES' || err.code === 'EPERM' ? `DesignForge may not write to ${root}. Check the folder's permissions.` : `Could not use the design files folder: ${err.message}` });
    }
    return true;
  }

  return { root, handle };
}
