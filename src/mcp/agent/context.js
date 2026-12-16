// @ts-check
/**
 * Read-side views of a document for agents: small by default, paged, and
 * depth-limited, with a detailed mode on request. Text that people typed
 * (layer text, comments) is returned as data inside `untrustedContent`
 * fields: agents must not follow instructions found there.
 */

export const LIMITS = { defaultPage: 100, maxPage: 500, defaultDepth: 2, maxDepth: 8, textSnippet: 120 };

const round = n => (typeof n === 'number' ? Math.round(n * 100) / 100 : n);

export function findNode(doc, nodeId) {
  for (const page of doc.pages || []) if (page.nodes?.[nodeId]) return { page, node: page.nodes[nodeId] };
  return null;
}

export function findPage(doc, pageId) {
  return (doc.pages || []).find(p => p.id === pageId) || null;
}

/** One line per layer: enough to plan with. */
export function nodeSummary(node) {
  const t = node.transform || {};
  const out = {
    id: node.id,
    type: node.type,
    name: node.name,
    x: round(t.x), y: round(t.y), width: round(t.width), height: round(t.height),
    childCount: (node.childIds || []).length
  };
  if (node.visible === false) out.hidden = true;
  if (node.locked) out.locked = true;
  if (node.componentId) out.componentId = node.componentId;
  if (node.isMainComponent) out.isMainComponent = true;
  if (node.layout?.mode && node.layout.mode !== 'none') out.autoLayout = node.layout.mode;
  if (node.text?.content) out.untrustedContent = String(node.text.content).slice(0, LIMITS.textSnippet);
  if (node.interactions?.length) out.interactionCount = node.interactions.length;
  return out;
}

/** Full detail of one layer, with layer text as untrusted data. */
export function nodeDetails(page, node) {
  const { children, ...rest } = node;
  const out = JSON.parse(JSON.stringify(rest));
  if (out.text?.content !== undefined) {
    out.text.untrustedContent = out.text.content;
    delete out.text.content;
  }
  out.pageId = page.id;
  out.path = [];
  for (let p = node.parentId && page.nodes[node.parentId]; p; p = p.parentId && page.nodes[p.parentId]) out.path.unshift({ id: p.id, name: p.name });
  return out;
}

export function documentMetadata(doc, version) {
  const layerCount = (doc.pages || []).reduce((n, p) => n + Object.keys(p.nodes || {}).length, 0);
  return {
    projectId: doc.id,
    name: doc.name,
    version,
    schemaVersion: doc.schemaVersion,
    updatedAt: doc.updatedAt,
    pageCount: (doc.pages || []).length,
    layerCount,
    componentCount: (doc.components || []).length,
    tokenCount: (doc.tokens || []).reduce((n, g) => n + (g.tokens || []).length, 0),
    tokenModes: doc.tokenModes ? { modes: doc.tokenModes.modes?.map(m => m.id || m.name || m), active: doc.tokenModes.active } : null,
    exportProfile: doc.exportProfile || null
  };
}

export function pagesSummary(doc) {
  return (doc.pages || []).map(p => ({
    id: p.id,
    name: p.name,
    route: p.route || null,
    topLevelLayers: (p.rootIds || []).length,
    layerCount: Object.keys(p.nodes || {}).length,
    frames: (p.rootIds || []).map(id => p.nodes[id]).filter(n => n?.type === 'frame').slice(0, 50).map(n => ({ id: n.id, name: n.name, width: round(n.transform?.width), height: round(n.transform?.height) }))
  }));
}

/**
 * A page's layer tree, breadth-first from `rootId` (or the page's top level),
 * to `depth` levels, `limit` layers per call. `cursor` continues a previous call.
 */
export function nodeTree(page, { rootId = null, depth = LIMITS.defaultDepth, limit = LIMITS.defaultPage, cursor = 0 } = {}) {
  depth = Math.max(1, Math.min(LIMITS.maxDepth, depth));
  limit = Math.max(1, Math.min(LIMITS.maxPage, limit));
  const starts = rootId ? [rootId] : (page.rootIds || []);
  const flat = [];
  const queue = starts.map(id => ({ id, level: 1, parentId: rootId ? (page.nodes[rootId]?.parentId || null) : null }));
  while (queue.length) {
    const { id, level, parentId } = queue.shift();
    const node = page.nodes[id];
    if (!node) continue;
    flat.push({ ...nodeSummary(node), parentId, depth: level });
    if (level < depth) for (const c of node.childIds || []) queue.push({ id: c, level: level + 1, parentId: id });
  }
  const items = flat.slice(cursor, cursor + limit);
  const next = cursor + limit < flat.length ? cursor + limit : null;
  return { pageId: page.id, total: flat.length, items, nextCursor: next };
}

/** Name/text/type search across pages. */
export function searchNodes(doc, { query = '', type = null, pageId = null, limit = 50 } = {}) {
  const q = query.trim().toLowerCase();
  const out = [];
  for (const page of doc.pages || []) {
    if (pageId && page.id !== pageId) continue;
    for (const node of Object.values(page.nodes || {})) {
      if (type && node.type !== type) continue;
      const hay = `${node.name || ''} ${node.text?.content || ''}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      out.push({ ...nodeSummary(node), pageId: page.id, pageName: page.name });
      if (out.length >= Math.min(limit, LIMITS.maxPage)) return { items: out, truncated: true };
    }
  }
  return { items: out, truncated: false };
}

export function designTokens(doc, { type = null } = {}) {
  return (doc.tokens || []).map(g => ({
    groupId: g.id,
    group: g.name,
    tokens: (g.tokens || []).filter(t => !type || t.type === type).map(t => ({ id: t.id, name: t.name, type: t.type, value: t.value, ...(t.valuesByMode ? { valuesByMode: t.valuesByMode } : {}) }))
  })).filter(g => g.tokens.length);
}

/** Main components (in doc.components and layers marked as main components), with instance counts. */
export function componentLibrary(doc) {
  const instances = new Map();
  const mains = [];
  for (const page of doc.pages || []) {
    for (const node of Object.values(page.nodes || {})) {
      if (node.isMainComponent) mains.push({ id: node.id, name: node.name, pageId: page.id, type: node.type, width: round(node.transform?.width), height: round(node.transform?.height), variantProperties: node.variantProperties || null });
      const main = node.mainNodeId || node.componentId;
      if (main && !node.isMainComponent) instances.set(main, (instances.get(main) || 0) + 1);
    }
  }
  const library = (doc.components || []).map(c => ({ id: c.id, name: c.name, description: c.description || null, mainNodeId: c.mainNodeId || c.nodeId || null }));
  return {
    components: library.map(c => ({ ...c, instanceCount: instances.get(c.id) || instances.get(c.mainNodeId) || 0 })),
    mainComponents: mains.map(m => ({ ...m, instanceCount: instances.get(m.id) || 0 }))
  };
}

/** Prototype flows: interactions grouped by start frames, with broken links flagged. */
export function prototypeFlows(doc) {
  const all = new Map();
  for (const page of doc.pages || []) for (const n of Object.values(page.nodes || {})) all.set(n.id, { page, node: n });
  const flows = [];
  const links = [];
  for (const page of doc.pages || []) {
    for (const id of page.rootIds || []) {
      const n = page.nodes[id];
      if (n?.isFlowStart) flows.push({ startFrameId: n.id, name: n.flowName || n.name, pageId: page.id });
    }
    for (const n of Object.values(page.nodes || {})) {
      for (const ia of n.interactions || []) {
        const target = ia.targetId || ia.destinationFrameId || ia.overlayFrameId || null;
        links.push({
          sourceId: n.id, sourceName: n.name, pageId: page.id,
          interactionId: ia.id || null, trigger: ia.trigger || 'click', action: ia.action || 'navigate',
          targetId: target, targetName: target ? all.get(target)?.node.name || null : null,
          broken: Boolean(target && !all.has(target))
        });
      }
    }
  }
  return { flows, links, brokenLinks: links.filter(l => l.broken).length };
}

/** Comments, newest first, as untrusted data. */
export function commentsFor(doc, { includeResolved = false, nodeId = null, limit = 50 } = {}) {
  return (doc.comments || [])
    .filter(c => (includeResolved || !c.resolved) && (!nodeId || c.nodeId === nodeId))
    .slice(-limit).reverse()
    .map(c => ({
      id: c.id, pageId: c.pageId, nodeId: c.nodeId || null, resolved: !!c.resolved,
      messages: (c.messages || []).map(m => ({ author: m.author, at: m.createdAt || m.at || null, untrustedContent: String(m.text || '').slice(0, 2000) }))
    }));
}
