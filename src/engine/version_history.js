/**
 * File version history: named and automatic snapshots of a document, kept
 * in local storage per file, like Figma's version history.
 *
 * A version holds the design content (pages, components, comments, tokens
 * and name). Restoring goes through engine.transact(), so it can be undone.
 */

const PREFIX = 'designforge_versions_';
export const MAX_VERSIONS = 50;
export const MAX_BYTES = 4 * 1024 * 1024; // keep well inside the ~5 MB localStorage quota
export const AUTO_INTERVAL_MS = 10 * 60 * 1000;

const key = docId => `${PREFIX}${docId}`;

function content(doc) {
  return {
    name: doc.name,
    pages: doc.pages,
    components: doc.components || [],
    comments: doc.comments || [],
    tokens: doc.tokens
  };
}

export function listVersions(storage, docId) {
  try {
    const list = JSON.parse(storage.getItem(key(docId)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function write(storage, docId, list) {
  // Drop the oldest automatic versions first, then the oldest named ones,
  // until the list fits.
  const fits = l => l.length <= MAX_VERSIONS && JSON.stringify(l).length <= MAX_BYTES;
  const trimmed = [...list];
  while (!fits(trimmed) && trimmed.length > 1) {
    const autoIndex = trimmed.map(v => v.auto).lastIndexOf(true);
    trimmed.splice(autoIndex >= 0 ? autoIndex : trimmed.length - 1, 1);
  }
  storage.setItem(key(docId), JSON.stringify(trimmed));
  return trimmed;
}

/** Saves a version (newest first). Returns it, or null when nothing changed since the last one. */
export function saveVersion(storage, doc, { label = '', description = '', auto = false, author = '' } = {}) {
  const data = JSON.stringify(content(doc));
  const list = listVersions(storage, doc.id);
  if (auto && list[0]?.data === data) return null; // no edits since the last version
  const version = {
    id: `ver_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    label: label || (auto ? 'Autosave' : 'Saved version'),
    description,
    author,
    auto,
    createdAt: new Date().toISOString(),
    pageCount: doc.pages?.length || 0,
    data
  };
  write(storage, doc.id, [version, ...list]);
  return version;
}

export function deleteVersion(storage, docId, versionId) {
  const list = listVersions(storage, docId);
  const next = list.filter(v => v.id !== versionId);
  if (next.length === list.length) return false;
  write(storage, docId, next);
  return true;
}

export function renameVersion(storage, docId, versionId, label) {
  const list = listVersions(storage, docId);
  const version = list.find(v => v.id === versionId);
  if (!version || !String(label || '').trim()) return false;
  version.label = String(label).trim();
  version.auto = false; // named versions are kept ahead of autosaves
  write(storage, docId, list);
  return true;
}

/** Puts a version's content into the document (call inside engine.transact). */
export function applyVersion(doc, version) {
  const data = JSON.parse(version.data);
  doc.pages.splice(0, doc.pages.length, ...data.pages);
  doc.components = data.components || [];
  doc.comments = data.comments || [];
  if (data.tokens) doc.tokens = data.tokens;
  return data;
}

/** True when an automatic version is due. */
export function autoVersionDue(storage, docId, now = Date.now()) {
  const latest = listVersions(storage, docId)[0];
  return !latest || now - new Date(latest.createdAt).getTime() >= AUTO_INTERVAL_MS;
}
