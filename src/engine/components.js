/**
 * Figma-style components.
 *
 * A main component is an ordinary layer with `isMainComponent: true` and a
 * `componentId` registered in `doc.components`. Copies of it are instances:
 * `mainNodeId` points at the main (and every layer inside an instance points
 * at its counterpart inside the main).
 *
 * After every edit, undo and redo, syncComponents() copies each main's
 * properties into its instances. A property the instance has changed itself
 * is an override and is kept: `componentBase` remembers the value last copied
 * from the main, so a value that differs from it was set on the instance.
 *
 * Slots: a frame inside a main component can be a slot (`node.slot`). In an
 * instance, a slot's children belong to the instance: they can be added,
 * reordered and deleted without detaching, and are never re-synced from the
 * main. Instances placed in a slot sync with their own main. A slot has
 * advisory min/max layer counts and preferred components (optionally strict).
 */
import { generateId } from './document.js';

// Properties that follow the main. Root instances keep their own position.
const SHARED_KEYS = ['name', 'opacity', 'visible', 'clipContent', 'isMask', 'vectorPaths', 'vectorViewBox', 'polygonSides', 'starPoints', 'arrowEnd', 'slot'];
const OBJECT_KEYS = ['style', 'text', 'layout'];
const TRANSFORM_KEYS = ['width', 'height', 'rotation'];
const CHILD_TRANSFORM_KEYS = ['x', 'y'];

const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function propertyPaths(main, isRoot) {
  const paths = SHARED_KEYS.filter(k => !(isRoot && k === 'name')).map(k => [k]);
  for (const obj of OBJECT_KEYS) {
    for (const k of Object.keys(main[obj] || {})) paths.push([obj, k]);
  }
  for (const k of TRANSFORM_KEYS) paths.push(['transform', k]);
  if (!isRoot) for (const k of CHILD_TRANSFORM_KEYS) paths.push(['transform', k]);
  return paths;
}

const read = (node, path) => path.reduce((o, k) => (o == null ? undefined : o[k]), node);
function write(node, path, value) {
  let o = node;
  for (const k of path.slice(0, -1)) { if (!o[k] || typeof o[k] !== 'object') o[k] = {}; o = o[k]; }
  if (value === undefined) delete o[path[path.length - 1]];
  else o[path[path.length - 1]] = value;
}

/** Every node in the document by id, with its page. */
export function indexNodes(doc) {
  const index = new Map();
  for (const page of doc.pages || []) {
    for (const node of Object.values(page.nodes || {})) index.set(node.id, { page, node });
  }
  return index;
}

/** Nearest main component at or above a node, or null. */
export function owningMain(page, node) {
  let cur = node;
  while (cur) {
    if (cur.isMainComponent) return cur;
    cur = cur.parentId ? page.nodes[cur.parentId] : null;
  }
  return null;
}

/** A slot inside an instance: its children are the instance's own content. */
export const isInstanceSlot = node => Boolean(node?.slot && node.mainNodeId && !node.isMainComponent);

/** True when `node` starts a linked subtree: its parent is not linked, or is an instance slot. */
function isLinkRoot(page, node) {
  const parent = node.parentId ? page.nodes[node.parentId] : null;
  return !parent?.mainNodeId || isInstanceSlot(parent);
}

/** Instance root for a node inside an instance, or null. */
export function owningInstance(page, node) {
  let cur = node;
  while (cur) {
    if (cur.mainNodeId && !cur.isMainComponent && isLinkRoot(page, cur)) return cur;
    cur = cur.parentId ? page.nodes[cur.parentId] : null;
  }
  return null;
}

/**
 * Call for each node copied by duplicate/paste/insert. Copies of a main
 * component (or of layers inside one) become linked instance layers.
 */
export function linkCopy(page, src, copy, isRootOfCopy) {
  const main = page ? owningMain(page, src) : (src.isMainComponent ? src : null);
  delete copy.componentBase;
  if (main) {
    copy.mainNodeId = src.id;
    if (src.isMainComponent) copy.componentId = src.componentId;
    copy.isMainComponent = false;
    if (isRootOfCopy) copy.name = src.name;
  } else if (copy.isMainComponent) {
    copy.isMainComponent = false;
  }
}

function syncNode(instance, main, isRoot) {
  const base = instance.componentBase || (instance.componentBase = {});
  let changed = false;
  for (const path of propertyPaths(main, isRoot)) {
    const key = path.join('.');
    const mainValue = read(main, path);
    const own = read(instance, path);
    // Not overridden when it still holds what was last copied from the main
    // (or nothing has been copied yet).
    if (!(key in base) || same(own, base[key])) {
      if (!same(own, mainValue)) { write(instance, path, clone(mainValue)); changed = true; }
      base[key] = clone(mainValue) ?? null;
    }
  }
  return changed;
}

/** Copies a subtree of the main into an instance, linking each layer. */
function cloneLinked(page, mainPage, mainId, parentId) {
  const src = mainPage.nodes[mainId];
  const copy = clone(src);
  copy.id = generateId(src.type || 'node');
  copy.parentId = parentId;
  copy.mainNodeId = src.id;
  copy.isMainComponent = false;
  delete copy.componentBase;
  copy.childIds = [];
  page.nodes[copy.id] = copy;
  for (const childId of src.childIds || []) copy.childIds.push(cloneLinked(page, mainPage, childId, copy.id));
  return copy.id;
}

function removeSubtree(page, id) {
  const node = page.nodes[id];
  if (!node) return;
  for (const c of node.childIds || []) removeSubtree(page, c);
  delete page.nodes[id];
}

/** Keeps the instance's children matching the main's: adds, removes and orders them. */
function syncChildren(page, instance, mainPage, main) {
  const byMain = new Map();
  for (const id of instance.childIds || []) {
    const child = page.nodes[id];
    if (child?.mainNodeId) byMain.set(child.mainNodeId, id);
  }
  const next = [];
  let changed = false;
  for (const mainChildId of main.childIds || []) {
    if (byMain.has(mainChildId)) { next.push(byMain.get(mainChildId)); byMain.delete(mainChildId); }
    else { next.push(cloneLinked(page, mainPage, mainChildId, instance.id)); changed = true; }
  }
  for (const orphan of byMain.values()) { removeSubtree(page, orphan); changed = true; }
  // Layers added to an instance directly (not from the main) stay on top.
  const extra = (instance.childIds || []).filter(id => page.nodes[id] && !page.nodes[id].mainNodeId);
  const result = [...next, ...extra];
  if (!same(result, instance.childIds)) { instance.childIds = result; changed = true; }
  return changed;
}

/** Brings every instance in the document up to date with its main. */
export function syncComponents(doc) {
  if (!doc?.pages) return false;
  let hasLinks = false;
  for (const page of doc.pages) {
    for (const node of Object.values(page.nodes || {})) { if (node.mainNodeId) { hasLinks = true; break; } }
    if (hasLinks) break;
  }
  if (!hasLinks) return false;

  const index = indexNodes(doc);
  let changed = false;
  for (const page of doc.pages) {
    // Parents before children, so new child layers are synced in the same pass.
    // Layers inside an instance slot are roots of their own (the slot does not sync its children).
    const queue = Object.values(page.nodes).filter(n => n.mainNodeId && !n.isMainComponent && isLinkRoot(page, n));
    while (queue.length) {
      const node = queue.shift();
      const found = index.get(node.mainNodeId);
      if (!found || !page.nodes[node.id]) continue;
      const isRoot = isLinkRoot(page, node) || page.nodes[node.parentId]?.isMainComponent;
      if (syncNode(node, found.node, isRoot)) changed = true;
      if (isInstanceSlot(node)) continue;
      if (syncChildren(page, node, found.page, found.node)) changed = true;
      for (const id of node.childIds || []) if (page.nodes[id]?.mainNodeId) queue.push(page.nodes[id]);
    }
  }
  return changed;
}

// --------------------------------------------------------------------------- commands
// These run inside engine.transact(), which records them for undo.

export function createComponent(doc, page, nodeId) {
  const node = page.nodes[nodeId];
  if (!node || node.isMainComponent || node.mainNodeId) return null;
  const componentId = generateId('comp');
  node.isMainComponent = true;
  node.componentId = componentId;
  if (!doc.components) doc.components = [];
  doc.components.push({
    id: componentId,
    name: node.name,
    description: '',
    mainNodeId: node.id,
    pageId: page.id,
    defaultVariantId: 'var_default',
    variants: [{ id: 'var_default', name: 'Default', properties: {} }],
    rootNode: clone(node)
  });
  return componentId;
}

/** Turns an instance back into plain layers (the original layer types are kept). */
export function detachInstance(page, nodeId) {
  const node = page.nodes[nodeId];
  if (!node) return false;
  if (node.type === 'instance' && !node.mainNodeId) {
    // Legacy instances from older files and design-system inserts.
    node.type = 'frame';
    node.componentId = null;
    return true;
  }
  if (!node.mainNodeId) return false;
  const strip = id => {
    const n = page.nodes[id];
    if (!n) return;
    delete n.mainNodeId;
    delete n.componentBase;
    for (const c of n.childIds || []) strip(c);
  };
  strip(nodeId);
  node.componentId = null;
  if (node.type === 'instance') node.type = 'frame';
  return true;
}

/**
 * Drops every override, so the instance matches its main again. A legacy
 * instance (only a componentId, from older files) is linked to its main
 * component first, when that main is still in the document.
 */
export function resetOverrides(page, nodeId, doc = null) {
  const node = page.nodes[nodeId];
  if (node && !node.mainNodeId && node.componentId && doc) {
    const component = (doc.components || []).find(c => c.id === node.componentId);
    const main = component && indexNodes(doc).get(component.mainNodeId);
    if (main?.node.isMainComponent && main.node.id !== node.id) node.mainNodeId = main.node.id;
  }
  if (!node?.mainNodeId) return false;
  // With no record of copied values, the next sync takes every value from the main.
  const wipe = id => { const n = page.nodes[id]; if (!n) return; delete n.componentBase; for (const c of n.childIds || []) wipe(c); };
  wipe(nodeId);
  return true;
}

/** Points an instance at a different main (another variant), keeping its position. */
export function swapInstance(doc, page, nodeId, newMainId) {
  const node = page.nodes[nodeId];
  const found = indexNodes(doc).get(newMainId);
  if (!node || !found?.node.isMainComponent) return false;
  for (const c of node.childIds || []) removeSubtree(page, c);
  node.childIds = [];
  node.mainNodeId = newMainId;
  node.componentId = found.node.componentId;
  delete node.componentBase;
  return true;
}

/** Wraps two or more main components in a component set, Figma's variants. */
export function combineAsVariants(doc, page, ids, createNode) {
  const mains = ids.map(id => page.nodes[id]).filter(n => n?.isMainComponent);
  if (mains.length < 2) return null;
  const parentId = mains[0].parentId || null;
  const minX = Math.min(...mains.map(n => n.transform.x)) - 20;
  const minY = Math.min(...mains.map(n => n.transform.y)) - 20;
  const maxX = Math.max(...mains.map(n => n.transform.x + n.transform.width)) + 20;
  const maxY = Math.max(...mains.map(n => n.transform.y + n.transform.height)) + 20;
  const set = createNode('frame', {
    name: mains[0].name.split(/[=/]/)[0].trim() || 'Component set',
    transform: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
    style: { fills: [], strokes: [{ color: '#9747ff', width: 1, style: 'dashed', align: 'inside' }], cornerRadius: 6 }
  });
  set.isComponentSet = true;
  set.parentId = parentId;
  page.nodes[set.id] = set;
  const siblings = parentId ? page.nodes[parentId].childIds : page.rootIds;
  siblings.splice(siblings.indexOf(mains[0].id), 0, set.id);
  for (const main of mains) {
    const list = main.parentId ? page.nodes[main.parentId].childIds : page.rootIds;
    list.splice(list.indexOf(main.id), 1);
    main.parentId = set.id;
    main.transform.x -= minX;
    main.transform.y -= minY;
    main.variantName = main.variantName || main.name;
    set.childIds.push(main.id);
  }
  return set.id;
}

/** Other variants an instance can switch to (mains in the same component set). */
export function variantOptions(doc, mainNodeId) {
  const found = indexNodes(doc).get(mainNodeId);
  if (!found) return [];
  const parent = found.node.parentId ? found.page.nodes[found.node.parentId] : null;
  if (!parent?.isComponentSet) return [];
  return parent.childIds.map(id => found.page.nodes[id]).filter(n => n?.isMainComponent)
    .map(n => ({ id: n.id, name: n.variantName || n.name }));
}

// --------------------------------------------------------------------------- slots

export const SLOT_DEFAULTS = Object.freeze({ name: 'Slot', minItems: 0, maxItems: null, preferred: [], strictPreferred: false, fillChildren: true });

function slotCandidateError(page, node) {
  if (!node) return 'Select a layer';
  if (node.mainNodeId && !node.isMainComponent) return 'Slots are set on the main component, not on an instance';
  if (node.isMainComponent) return 'The top level of a component cannot be a slot: wrap its content in a frame first';
  if (!owningMain(page, node)) return 'Slots go inside a main component';
  if (node.type !== 'frame') return 'Only a frame can be a slot: use Wrap in new slot';
  return null;
}

/** Can this layer become a slot? Returns null, or the reason it cannot. */
export const slotError = (page, node) => slotCandidateError(page, node);

/** Turns a frame inside a main component into a slot (⇧⌘S). */
export function convertToSlot(page, nodeId, options = {}) {
  const node = page.nodes[nodeId];
  const error = slotCandidateError(page, node);
  if (error) throw new Error(error);
  node.slot = normalizeSlot({ ...SLOT_DEFAULTS, name: node.name, ...(node.slot || {}), ...options });
  if (!node.layout || !node.layout.mode || node.layout.mode === 'none') {
    // Slot content flows like Figma's: a vertical stack unless the frame already has a layout.
    node.layout = { ...(node.layout || {}), mode: 'stack-vertical', gap: node.layout?.gap ?? 8 };
  }
  if (node.slot.fillChildren) for (const id of node.childIds || []) fillInSlot(page.nodes[id]);
  return node.slot;
}

/**
 * Wraps layers inside a main component in a new frame and makes it a slot
 * ("Wrap in new slot"). The layers must share a parent.
 */
export function wrapInSlot(page, ids, createNode, options = {}) {
  const nodes = ids.map(id => page.nodes[id]).filter(Boolean);
  if (!nodes.length) throw new Error('Select layers inside a main component');
  const parentId = nodes[0].parentId;
  if (!parentId || nodes.some(n => n.parentId !== parentId)) throw new Error('Wrap layers that share a parent');
  const parent = page.nodes[parentId];
  if (!owningMain(page, parent)) throw new Error('Slots go inside a main component');
  const minX = Math.min(...nodes.map(n => n.transform.x)); const minY = Math.min(...nodes.map(n => n.transform.y));
  const maxX = Math.max(...nodes.map(n => n.transform.x + n.transform.width)); const maxY = Math.max(...nodes.map(n => n.transform.y + n.transform.height));
  const frame = createNode('frame', { name: options.name || 'Slot', transform: { x: minX, y: minY, width: maxX - minX, height: maxY - minY }, style: { fills: [] } });
  frame.parentId = parentId;
  page.nodes[frame.id] = frame;
  const order = parent.childIds.filter(id => ids.includes(id));
  parent.childIds.splice(parent.childIds.indexOf(order[0]), 0, frame.id);
  parent.childIds = parent.childIds.filter(id => !ids.includes(id));
  for (const id of order) {
    const n = page.nodes[id];
    n.parentId = frame.id;
    n.transform.x -= minX; n.transform.y -= minY;
    frame.childIds.push(id);
  }
  convertToSlot(page, frame.id, options);
  return frame.id;
}

/** Removes the slot property; the frame and its layers stay. */
export function removeSlot(page, nodeId) {
  const node = page.nodes[nodeId];
  if (!node?.slot || (node.mainNodeId && !node.isMainComponent)) return false;
  delete node.slot;
  return true;
}

export function normalizeSlot(slot) {
  const min = Math.max(0, Math.floor(Number(slot.minItems) || 0));
  const maxRaw = slot.maxItems === '' || slot.maxItems == null ? null : Math.floor(Number(slot.maxItems));
  const max = Number.isFinite(maxRaw) && maxRaw >= 1 ? Math.max(min || 1, maxRaw) : null;
  return {
    name: String(slot.name || 'Slot'),
    minItems: min,
    maxItems: max,
    preferred: [...new Set((slot.preferred || []).filter(Boolean))],
    strictPreferred: Boolean(slot.strictPreferred),
    fillChildren: slot.fillChildren !== false
  };
}

function fillInSlot(node) {
  if (!node) return;
  node.layout = { ...(node.layout || {}), sizingHorizontal: 'fill' };
}

/** The component id (doc.components) of an instance or main, for preferred-instance checks. */
const componentOf = (index, node) => {
  if (!node) return null;
  if (node.isMainComponent) return node.componentId || null;
  const main = node.mainNodeId ? index.get(node.mainNodeId)?.node : null;
  return main?.isMainComponent ? main.componentId : node.componentId || null;
};

/**
 * Checks a slot's content against its rules. Returns { ok, count, issues: [{ level, message, nodeId? }] }.
 * Min/max are advisory (warnings); a non-preferred layer is an error only when strict.
 */
export function validateSlot(doc, page, slotNodeId) {
  const slotNode = page.nodes[slotNodeId];
  const slot = slotNode?.slot;
  if (!slot) return { ok: true, count: 0, issues: [] };
  const index = indexNodes(doc);
  const children = (slotNode.childIds || []).map(id => page.nodes[id]).filter(n => n && n.visible !== false);
  const issues = [];
  if (children.length < slot.minItems) issues.push({ level: 'warning', message: `${slot.name} needs at least ${slot.minItems} layer${slot.minItems === 1 ? '' : 's'} (has ${children.length})` });
  if (slot.maxItems != null && children.length > slot.maxItems) issues.push({ level: 'warning', message: `${slot.name} allows at most ${slot.maxItems} layer${slot.maxItems === 1 ? '' : 's'} (has ${children.length})` });
  if (slot.preferred.length) {
    for (const child of children) {
      const cid = componentOf(index, child);
      if (!slot.preferred.includes(cid)) issues.push({ level: slot.strictPreferred ? 'error' : 'info', nodeId: child.id, message: `"${child.name}" is not a preferred component for ${slot.name}` });
    }
  }
  return { ok: !issues.some(i => i.level === 'error'), count: children.length, issues };
}

/** The slots of a main component or an instance, with their rules and current content. */
export function listSlots(doc, page, rootId) {
  const out = [];
  const walk = id => {
    const n = page.nodes[id];
    if (!n) return;
    if (n.slot && n.id !== rootId) { out.push({ id: n.id, ...n.slot, ...validateSlot(doc, page, n.id) }); return; }
    for (const c of n.childIds || []) walk(c);
  };
  walk(rootId);
  return out;
}

/**
 * Places an instance of a component main into a slot of an instance (or of the
 * main itself, as default content). Enforces max count and strict preferred
 * components; returns the new layer id.
 */
export function insertIntoSlot(doc, page, slotNodeId, sourceMainId) {
  const slotNode = page.nodes[slotNodeId];
  if (!slotNode?.slot) throw new Error('That layer is not a slot');
  const index = indexNodes(doc);
  const source = index.get(sourceMainId);
  if (!source?.node.isMainComponent) throw new Error('Choose a main component to insert');
  if (owningMain(page, slotNode)?.id === sourceMainId) throw new Error('A component cannot be placed inside itself');
  const slot = slotNode.slot;
  const count = (slotNode.childIds || []).filter(id => page.nodes[id]?.visible !== false).length;
  if (slot.maxItems != null && count >= slot.maxItems) throw new Error(`${slot.name} is full (${slot.maxItems} max)`);
  if (slot.strictPreferred && slot.preferred.length && !slot.preferred.includes(source.node.componentId)) {
    throw new Error(`${source.node.name} is not a preferred component for ${slot.name}`);
  }
  const id = cloneLinked(page, source.page, sourceMainId, slotNode.id);
  const copy = page.nodes[id];
  copy.componentId = source.node.componentId;
  copy.transform.x = 0; copy.transform.y = 0;
  if (slot.fillChildren) {
    // Record the main's value as last-synced, so "fill" counts as the instance's own override.
    copy.componentBase = { 'layout.sizingHorizontal': clone(source.node.layout?.sizingHorizontal) ?? null };
    fillInSlot(copy);
  }
  slotNode.childIds = [...(slotNode.childIds || []), id];
  return id;
}

/** Moves a layer inside a slot to a new position (instance-owned order). */
export function reorderInSlot(page, slotNodeId, childId, toIndex) {
  const slotNode = page.nodes[slotNodeId];
  if (!slotNode?.slot) return false;
  const list = (slotNode.childIds || []).filter(id => id !== childId);
  if (list.length === (slotNode.childIds || []).length) return false;
  list.splice(Math.max(0, Math.min(list.length, toIndex)), 0, childId);
  slotNode.childIds = list;
  return true;
}
