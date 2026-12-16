/**
 * Document sync for live collaboration.
 *
 * After each local edit the client compares the document with the state it
 * last shared and sends only what changed, layer by layer: a patch. Peers
 * apply patches as they arrive. When two people change the same layer at the
 * same time, the later patch wins for that layer (last writer wins).
 */

// Per-person view state that is not shared.
const LOCAL_KEYS = new Set(['pages', 'activePageId', 'updatedAt', 'lastOpenedAt']);

const json = value => JSON.stringify(value ?? null);
const pageMeta = (page) => {
  const { nodes, ...meta } = page;
  return meta;
};

/** What was last shared: JSON strings per top-level field, page and layer. */
export function snapshotDocument(doc) {
  const top = {};
  for (const [key, value] of Object.entries(doc || {})) {
    if (!LOCAL_KEYS.has(key)) top[key] = json(value);
  }
  const pages = new Map();
  for (const page of doc?.pages || []) {
    const nodes = new Map();
    for (const [id, node] of Object.entries(page.nodes || {})) nodes.set(id, json(node));
    pages.set(page.id, { meta: json(pageMeta(page)), nodes });
  }
  return { top, pages, order: (doc?.pages || []).map(p => p.id) };
}

/**
 * The patch that turns `snapshot` into `doc`, or null when nothing changed.
 * Returns the new snapshot too, so the caller can keep it.
 */
export function diffDocument(snapshot, doc) {
  const next = snapshotDocument(doc);
  const patch = { top: {}, pages: {}, removedPages: [] };
  let changed = false;

  for (const [key, value] of Object.entries(next.top)) {
    if (snapshot?.top?.[key] !== value) { patch.top[key] = doc[key]; changed = true; }
  }
  for (const key of Object.keys(snapshot?.top || {})) {
    if (!(key in next.top)) { patch.top[key] = null; changed = true; }
  }

  for (const page of doc?.pages || []) {
    const before = snapshot?.pages?.get(page.id);
    const after = next.pages.get(page.id);
    const entry = { upsert: {}, remove: [] };
    let pageChanged = false;
    if (!before || before.meta !== after.meta) { entry.meta = pageMeta(page); pageChanged = true; }
    for (const [id, value] of after.nodes) {
      if (before?.nodes.get(id) !== value) { entry.upsert[id] = page.nodes[id]; pageChanged = true; }
    }
    for (const id of before?.nodes.keys() || []) {
      if (!after.nodes.has(id)) { entry.remove.push(id); pageChanged = true; }
    }
    if (pageChanged) { patch.pages[page.id] = entry; changed = true; }
  }
  for (const id of snapshot?.order || []) {
    if (!next.pages.has(id)) { patch.removedPages.push(id); changed = true; }
  }
  if (json(snapshot?.order) !== json(next.order)) { patch.order = next.order; changed = true; }

  return { patch: changed ? JSON.parse(JSON.stringify(patch)) : null, snapshot: next };
}

/** Applies a peer's patch to the document in place. */
export function applyDocPatch(doc, patch) {
  if (!doc || !patch) return doc;
  for (const [key, value] of Object.entries(patch.top || {})) {
    if (LOCAL_KEYS.has(key)) continue;
    if (value === null) delete doc[key];
    else doc[key] = value;
  }
  doc.pages = (doc.pages || []).filter(p => !(patch.removedPages || []).includes(p.id));
  for (const [pageId, entry] of Object.entries(patch.pages || {})) {
    let page = doc.pages.find(p => p.id === pageId);
    if (!page) {
      page = { id: pageId, name: 'Page', rootIds: [], nodes: {} };
      doc.pages.push(page);
    }
    if (entry.meta) {
      for (const key of Object.keys(page)) if (key !== 'nodes' && !(key in entry.meta)) delete page[key];
      Object.assign(page, entry.meta, { id: pageId });
    }
    page.nodes ||= {};
    for (const [id, node] of Object.entries(entry.upsert || {})) page.nodes[id] = node;
    for (const id of entry.remove || []) delete page.nodes[id];
  }
  if (Array.isArray(patch.order)) {
    const byId = new Map(doc.pages.map(p => [p.id, p]));
    const ordered = patch.order.map(id => byId.get(id)).filter(Boolean);
    doc.pages = [...ordered, ...doc.pages.filter(p => !patch.order.includes(p.id))];
  }
  return doc;
}

/** Roles that may change the document. */
export const canEdit = role => ['owner', 'lead', 'editor'].includes(role);
