/**
 * Keeps collaborators' changes when you undo or redo.
 *
 * Undo restores the state from before your own edit. Without help that would
 * also wipe out anything a collaborator changed since, on the same layers.
 * So each incoming change is recorded property by property, and after an undo
 * or redo the changes that arrived later than the step being undone are put
 * back. Lists of layers (childIds, rootIds) are merged instead of replaced, so
 * your undone additions go away while a collaborator's stay.
 */

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const LIST_KEYS = new Set(['childIds', 'rootIds']);

/** Property-level differences between two versions of a layer or page. */
function diffProps(before, after, skip = new Set()) {
  const set = [];
  const lists = {};
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const key of keys) {
    if (skip.has(key)) continue;
    const a = before?.[key];
    const b = after?.[key];
    if (same(a, b)) continue;
    if (LIST_KEYS.has(key) && (Array.isArray(a) || Array.isArray(b))) {
      const from = new Set(a || []);
      const to = new Set(b || []);
      lists[key] = { add: [...to].filter(id => !from.has(id)), remove: [...from].filter(id => !to.has(id)), order: clone(b || []) };
    } else if (isPlainObject(a) && isPlainObject(b)) {
      for (const sub of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!same(a[sub], b[sub])) set.push({ path: [key, sub], value: clone(b[sub]) });
      }
    } else {
      set.push({ path: [key], value: clone(b) });
    }
  }
  return { set, lists };
}

/**
 * What a collaborator's document patch (see collab/client/doc_sync.js) changes
 * in `doc`, as a list of edits to replay later. Call before applying the patch.
 */
export function describeDocPatch(doc, patch) {
  const edits = [];
  if (!doc || !patch) return edits;
  for (const pageId of patch.removedPages || []) edits.push({ kind: 'page-removed', pageId });
  for (const [pageId, entry] of Object.entries(patch.pages || {})) {
    const page = (doc.pages || []).find(p => p.id === pageId);
    if (!page) {
      edits.push({ kind: 'page-added', pageId, page: clone({ ...(entry.meta || {}), id: pageId, nodes: entry.upsert || {} }) });
      continue;
    }
    if (entry.meta) {
      const { nodes, ...meta } = page;
      const diff = diffProps(meta, entry.meta, new Set(['id']));
      if (diff.set.length || Object.keys(diff.lists).length) edits.push({ kind: 'page', pageId, ...diff });
    }
    for (const [nodeId, node] of Object.entries(entry.upsert || {})) {
      const current = page.nodes?.[nodeId];
      if (!current) { edits.push({ kind: 'node-added', pageId, nodeId, node: clone(node) }); continue; }
      const diff = diffProps(current, node);
      if (diff.set.length || Object.keys(diff.lists).length) edits.push({ kind: 'node', pageId, nodeId, ...diff });
    }
    for (const nodeId of entry.remove || []) {
      if (page.nodes?.[nodeId]) edits.push({ kind: 'node-removed', pageId, nodeId });
    }
  }
  return edits;
}

function setPath(target, path, value) {
  let at = target;
  for (let i = 0; i < path.length - 1; i++) {
    if (!isPlainObject(at[path[i]])) at[path[i]] = {};
    at = at[path[i]];
  }
  const last = path[path.length - 1];
  if (value === undefined) delete at[last];
  else at[last] = clone(value);
}

function mergeList(current, { add, remove, order }) {
  const removed = new Set(remove);
  const out = (current || []).filter(id => !removed.has(id));
  for (const id of add) {
    if (out.includes(id)) continue;
    // Put it where the collaborator had it: after its neighbour in their order.
    const before = order.slice(0, order.indexOf(id)).reverse().find(other => out.includes(other));
    out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, id);
  }
  return out;
}

/** Re-applies recorded collaborator edits, oldest first, to `doc`. */
export function replayRemoteEdits(doc, edits) {
  if (!doc || !edits?.length) return;
  const touched = new Set();
  for (const edit of edits) {
    if (edit.kind === 'page-removed') {
      doc.pages = doc.pages.filter(p => p.id !== edit.pageId);
      continue;
    }
    if (edit.kind === 'page-added') {
      if (!doc.pages.some(p => p.id === edit.pageId)) doc.pages.push(clone(edit.page));
      continue;
    }
    const page = doc.pages.find(p => p.id === edit.pageId);
    if (!page) continue;
    page.nodes ||= {};
    touched.add(page);
    if (edit.kind === 'page') {
      for (const { path, value } of edit.set) setPath(page, path, value);
      for (const [key, delta] of Object.entries(edit.lists)) page[key] = mergeList(page[key], delta);
    } else if (edit.kind === 'node-added') {
      if (!page.nodes[edit.nodeId]) page.nodes[edit.nodeId] = clone(edit.node);
    } else if (edit.kind === 'node-removed') {
      delete page.nodes[edit.nodeId];
    } else if (edit.kind === 'node') {
      const node = page.nodes[edit.nodeId];
      if (!node) continue; // your undo removed a layer you had created
      for (const { path, value } of edit.set) setPath(node, path, value);
      for (const [key, delta] of Object.entries(edit.lists)) node[key] = mergeList(node[key], delta);
    }
  }
  // No list may point at a layer that is no longer there.
  for (const page of touched) {
    if (Array.isArray(page.rootIds)) page.rootIds = page.rootIds.filter(id => page.nodes[id]);
    for (const node of Object.values(page.nodes)) {
      if (Array.isArray(node.childIds)) node.childIds = node.childIds.filter(id => page.nodes[id]);
    }
  }
}
