/**
 * Repeat Grid (as in Adobe XD): repeat a design in rows and columns, style it
 * once, and give every cell its own content.
 *
 * A grid is a frame with `repeatGrid: { cols, rows, gapX, gapY }` whose
 * children are cells. Cell 0 is the template: its structure and styling are
 * copied to every other cell, while each cell keeps its own *content* (text,
 * image fills, data bindings). Syncing is a pure function of the template
 * and the per-cell content, so it can run after any edit, undo or redo.
 *
 * Everything here mutates the page passed in; callers wrap it in one
 * undoable step (engine.transact).
 */

const clone = v => JSON.parse(JSON.stringify(v));

/** Properties that belong to a cell, not the shared template. */
function contentOf(node) {
  const out = {};
  if (node.text) out.text = node.text.content;
  const imgs = (node.style?.fills || []).map((f, i) => (f.type === 'image' ? { i, url: f.url } : null)).filter(Boolean);
  if (imgs.length) out.images = imgs;
  if (node.dataBinding) out.dataBinding = clone(node.dataBinding);
  return out;
}

function applyContent(node, content) {
  if (!content) return;
  if (content.text !== undefined && node.text) node.text.content = content.text;
  for (const img of content.images || []) {
    if (node.style?.fills?.[img.i]?.type === 'image') node.style.fills[img.i].url = img.url;
  }
  if (content.dataBinding) node.dataBinding = clone(content.dataBinding);
}

export function isRepeatGrid(node) {
  return !!node && node.type === 'frame' && !!node.repeatGrid;
}

/** The grid a layer sits in, if any: { grid, cellIndex }. */
export function owningGrid(page, nodeId) {
  let child = page.nodes[nodeId];
  let node = child && page.nodes[child.parentId];
  while (node) {
    if (isRepeatGrid(node)) return { grid: node, cellIndex: node.childIds.indexOf(child.id) };
    child = node;
    node = page.nodes[node.parentId];
  }
  return null;
}

/** Template subtree as [{ path, node }] in depth-first order; path = child indexes from the cell root. */
function flatten(page, rootId) {
  const out = [];
  const walk = (id, path) => {
    const n = page.nodes[id];
    if (!n) return;
    out.push({ path: path.join('.'), node: n });
    (n.childIds || []).forEach((cid, i) => walk(cid, [...path, i]));
  };
  walk(rootId, []);
  return out;
}

function deleteSubtree(page, id) {
  const n = page.nodes[id];
  if (!n) return;
  for (const c of n.childIds || []) deleteSubtree(page, c);
  delete page.nodes[id];
}

/** Copies the template subtree (rooted at templateId) into a new cell with fresh ids. */
function copyTemplate(page, templateId, parentId, makeId) {
  const src = page.nodes[templateId];
  const copy = clone(src);
  copy.id = makeId(src.type || 'node');
  copy.parentId = parentId;
  delete copy.mainNodeId; delete copy.componentBase;
  copy.isMainComponent = false;
  copy.interactions = clone(src.interactions || []);
  page.nodes[copy.id] = copy;
  copy.childIds = (src.childIds || []).map(cid => copyTemplate(page, cid, copy.id, makeId));
  return copy.id;
}

/** Per-cell style signatures (content excluded), to tell which cell the user restyled. */
export function cellSignatures(page, grid) {
  return grid.childIds.map(id => JSON.stringify(flatten(page, id).map(({ path, node }) => {
    const n = clone(node);
    delete n.id; delete n.parentId; delete n.childIds; delete n.name;
    if (n.text) delete n.text.content;
    for (const f of n.style?.fills || []) if (f.type === 'image') delete f.url;
    delete n.dataBinding;
    if (path === '') { delete n.transform.x; delete n.transform.y; }
    return [path, n];
  })));
}

/** A signature of the template's shape and style (content excluded) plus the grid settings. */
export function gridSignature(page, grid) {
  const template = grid.childIds[0];
  const parts = flatten(page, template).map(({ path, node }) => {
    const n = clone(node);
    delete n.id; delete n.parentId; delete n.childIds;
    if (n.text) delete n.text.content;
    for (const f of n.style?.fills || []) if (f.type === 'image') delete f.url;
    delete n.dataBinding;
    if (path === '') { delete n.transform.x; delete n.transform.y; delete n.name; }
    return [path, n];
  });
  return JSON.stringify([grid.repeatGrid, grid.childIds.length, parts]);
}

/**
 * Brings every cell in line with the template and the grid settings: adds or
 * removes cells, copies styling, keeps each cell's content, lays cells out.
 * @returns {boolean} whether anything changed
 */
export function syncRepeatGrid(page, gridId, makeId, sourceIndex = 0) {
  const grid = page.nodes[gridId];
  if (!isRepeatGrid(grid) || !grid.childIds.length) return false;
  const before = JSON.stringify(grid.childIds.map(id => flatten(page, id).map(x => x.node)));
  const g = grid.repeatGrid;
  g.cols = Math.max(1, Math.round(g.cols || 1));
  g.rows = Math.max(1, Math.round(g.rows || 1));
  g.gapX = Math.max(0, Number(g.gapX) || 0);
  g.gapY = Math.max(0, Number(g.gapY) || 0);
  const count = g.cols * g.rows;
  const source = Math.min(Math.max(0, sourceIndex), grid.childIds.length - 1, count - 1);
  const templateId = grid.childIds[source];
  const template = page.nodes[templateId];
  const tFlat = flatten(page, templateId);
  const cellW = template.transform.width;
  const cellH = template.transform.height;

  // Remove surplus cells.
  for (const id of grid.childIds.splice(count)) deleteSubtree(page, id);

  // Add missing cells as copies of the template (content included, as XD does).
  while (grid.childIds.length < count) grid.childIds.push(copyTemplate(page, templateId, grid.id, makeId));

  // Re-style each cell from the template, keeping its content.
  for (let i = 0; i < grid.childIds.length; i++) {
    if (i === source) continue;
    const cellId = grid.childIds[i];
    const cFlat = flatten(page, cellId);
    const sameShape = cFlat.length === tFlat.length && cFlat.every((c, k) => c.path === tFlat[k].path && c.node.type === tFlat[k].node.type);
    if (!sameShape) {
      // Structure changed (a layer was added or removed in the template): rebuild the cell, keeping content by path.
      const contents = new Map(cFlat.map(c => [c.path, contentOf(c.node)]));
      deleteSubtree(page, cellId);
      const fresh = copyTemplate(page, templateId, grid.id, makeId);
      grid.childIds[i] = fresh;
      for (const { path, node } of flatten(page, fresh)) if (contents.has(path)) applyContent(node, contents.get(path));
      continue;
    }
    cFlat.forEach((c, k) => {
      const t = tFlat[k].node;
      const keep = { id: c.node.id, parentId: c.node.parentId, childIds: c.node.childIds, content: contentOf(c.node), name: c.node.name };
      const next = clone(t);
      Object.keys(c.node).forEach(key => delete c.node[key]);
      Object.assign(c.node, next, { id: keep.id, parentId: keep.parentId, childIds: keep.childIds });
      delete c.node.mainNodeId; delete c.node.componentBase;
      c.node.isMainComponent = false;
      if (c.path === '') c.node.name = keep.name;
      applyContent(c.node, keep.content);
    });
  }

  // Lay the cells out.
  grid.childIds.forEach((id, i) => {
    const n = page.nodes[id];
    const r = Math.floor(i / g.cols), c = i % g.cols;
    n.transform.x = c * (cellW + g.gapX);
    n.transform.y = r * (cellH + g.gapY);
  });
  grid.transform.width = g.cols * cellW + (g.cols - 1) * g.gapX;
  grid.transform.height = g.rows * cellH + (g.rows - 1) * g.gapY;
  const after = JSON.stringify(grid.childIds.map(id => flatten(page, id).map(x => x.node)));
  return before !== after;
}

/**
 * Turns layers into a Repeat Grid. One layer becomes the cell; several are
 * wrapped in a cell frame first. The grid takes the layers' place.
 * @returns {string} the grid's id
 */
export function createRepeatGrid(page, nodeIds, { cols = 3, rows = 2, gapX = 20, gapY = 20 } = {}, makeId, createNode) {
  const nodes = nodeIds.map(id => page.nodes[id]).filter(Boolean);
  if (!nodes.length) throw new Error('Select the layers to repeat.');
  const parentId = nodes[0].parentId || null;
  if (nodes.some(n => (n.parentId || null) !== parentId)) throw new Error('Select layers that share the same parent.');
  const minX = Math.min(...nodes.map(n => n.transform.x));
  const minY = Math.min(...nodes.map(n => n.transform.y));
  const maxX = Math.max(...nodes.map(n => n.transform.x + n.transform.width));
  const maxY = Math.max(...nodes.map(n => n.transform.y + n.transform.height));
  const siblings = parentId ? page.nodes[parentId].childIds : page.rootIds;
  const at = Math.min(...nodes.map(n => siblings.indexOf(n.id)).filter(i => i >= 0));

  const grid = createNode('frame', { name: 'Repeat Grid', transform: { x: minX, y: minY, width: maxX - minX, height: maxY - minY }, style: { fills: [], cornerRadius: 0 } });
  grid.id = makeId('frame');
  grid.parentId = parentId;
  grid.clipContent = false;
  grid.repeatGrid = { cols, rows, gapX, gapY };
  grid.childIds = [];
  page.nodes[grid.id] = grid;

  let cellId;
  if (nodes.length === 1) {
    cellId = nodes[0].id;
  } else {
    const cell = createNode('frame', { name: 'Cell', transform: { x: 0, y: 0, width: maxX - minX, height: maxY - minY }, style: { fills: [], cornerRadius: 0 } });
    cell.id = makeId('frame');
    cell.clipContent = false;
    cell.childIds = [];
    page.nodes[cell.id] = cell;
    cellId = cell.id;
    for (const n of nodes) {
      n.parentId = cell.id;
      n.transform.x -= minX;
      n.transform.y -= minY;
      cell.childIds.push(n.id);
    }
  }
  const cellNode = page.nodes[cellId];
  cellNode.parentId = grid.id;
  cellNode.transform.x = 0;
  cellNode.transform.y = 0;
  grid.childIds.push(cellId);

  // The grid replaces the layers in their parent's list.
  const remove = new Set(nodeIds);
  const kept = siblings.filter(id => !remove.has(id));
  kept.splice(Math.min(at, kept.length), 0, grid.id);
  if (parentId) page.nodes[parentId].childIds = kept; else page.rootIds = kept;

  syncRepeatGrid(page, grid.id, makeId);
  return grid.id;
}

/** Turns a Repeat Grid back into ordinary layers (a plain frame of cells). */
export function ungroupRepeatGrid(page, gridId) {
  const grid = page.nodes[gridId];
  if (!isRepeatGrid(grid)) return false;
  delete grid.repeatGrid;
  grid.name = 'Grid';
  return true;
}

/** How many columns/rows fit a dragged size. */
export function countForSize(size, cell, gap) {
  return Math.max(1, Math.floor((size + gap) / (cell + gap) + 0.5));
}

/**
 * Fills the grid's cells with values, one per cell, into the layer at
 * `path` (a template path such as "1.0", or the layer name).
 * Text gets the value as content; image layers get it as an image URL.
 * Adds rows when there are more values than cells.
 */
export function fillGridLayer(page, gridId, layerRef, values, makeId) {
  const grid = page.nodes[gridId];
  if (!isRepeatGrid(grid) || !values?.length) return 0;
  const tFlat = flatten(page, grid.childIds[0]);
  const target = tFlat.find(x => x.path === layerRef || x.node.id === layerRef || x.node.name === layerRef);
  if (!target) return 0;
  const needed = values.length;
  if (needed > grid.childIds.length) {
    grid.repeatGrid.rows = Math.ceil(needed / grid.repeatGrid.cols);
    syncRepeatGrid(page, gridId, makeId);
  }
  let filled = 0;
  grid.childIds.forEach((cellId, i) => {
    if (i >= values.length) return;
    const n = flatten(page, cellId).find(x => x.path === target.path)?.node;
    if (!n) return;
    const v = values[i];
    if (n.text) { n.text.content = String(v ?? ''); filled++; return; }
    const fills = n.style?.fills || (n.style.fills = []);
    const idx = fills.findIndex(f => f.type === 'image');
    const img = { type: 'image', url: String(v), scaleMode: 'fill', opacity: 1 };
    if (idx >= 0) fills[idx] = { ...fills[idx], url: String(v) }; else fills.unshift(img);
    filled++;
  });
  return filled;
}

/** Template layer paths (for pickers): [{ path, name, type }]. */
export function templateLayers(page, gridId) {
  const grid = page.nodes[gridId];
  if (!isRepeatGrid(grid)) return [];
  return flatten(page, grid.childIds[0]).map(({ path, node }) => ({ path, name: node.name, type: node.type, isText: !!node.text }));
}
