/**
 * DesignForge AI - Command & Transaction Engine
 * Deterministic mutations, undo/redo history, and change dispatch
 */

import { createNode, generateId } from './document.js';
import { computeWorldBounds } from './layout.js';
import { replayRemoteEdits } from './remote_edits.js';
import {
  syncComponents, linkCopy, indexNodes, createComponent, detachInstance as detachInstanceIn,
  resetOverrides as resetOverridesIn,
  convertToSlot as convertToSlotIn, wrapInSlot as wrapInSlotIn, removeSlot as removeSlotIn, insertIntoSlot as insertIntoSlotIn, reorderInSlot as reorderInSlotIn, normalizeSlot
} from './components.js';

/** Set doc[key] to `value`, keeping the existing object or array (others hold references to it). */
function restoreInPlace(doc, key, value) {
  const current = doc[key];
  if (value === null || value === undefined) { delete doc[key]; return; }
  if (Array.isArray(current) && Array.isArray(value)) { current.splice(0, current.length, ...value); return; }
  if (current && typeof current === 'object' && !Array.isArray(current) && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of Object.keys(current)) delete current[k];
    Object.assign(current, value);
    return;
  }
  doc[key] = value;
}

export class CommandEngine {
  constructor(document, activePageId) {
    this.doc = document;
    this.activePageId = activePageId
      || (document.pages.some(p => p.id === document.activePageId) ? document.activePageId : null)
      || (document.pages[0]?.id ?? null);
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = new Set();
    this.selectedIds = new Set();
    this.maxHistory = 100;
    // Collaborators' changes, kept so undo/redo can put them back (remote_edits.js).
    this.historySeq = 0;
    this.remoteEdits = [];
  }

  /** Marks a history step with when it was made, relative to remote edits. */
  stampHistory(command) {
    if (command && typeof command === 'object') command.seq = ++this.historySeq;
    return command;
  }

  /**
   * Records a collaborator's changes (from describeDocPatch) so a later undo
   * or redo of an older step of yours does not reverse them.
   */
  recordRemoteEdits(edits) {
    if (!edits?.length) return;
    for (const edit of edits) this.remoteEdits.push({ ...edit, seq: ++this.historySeq });
    // Only edits newer than the oldest step still in history can matter.
    const steps = [...this.undoStack, ...this.redoStack];
    const oldest = steps.length ? Math.min(...steps.map(c => c?.seq || 0)) : Infinity;
    this.remoteEdits = this.remoteEdits.filter(e => e.seq > oldest).slice(-5000);
  }

  /** After undo/redo of `command`: put back collaborators' later changes. */
  replayRemoteEditsSince(command) {
    const since = command?.seq || 0;
    const later = this.remoteEdits.filter(e => e.seq > since);
    if (!later.length) return;
    replayRemoteEdits(this.doc, later);
    if (!this.doc.pages.some(p => p.id === this.activePageId)) this.activePageId = this.doc.pages[0]?.id;
    const page = this.getActivePage();
    this.selectedIds = new Set([...this.selectedIds].filter(id => page?.nodes[id]));
  }

  getActivePage() {
    return this.doc.pages.find(p => p.id === this.activePageId) || this.doc.pages[0];
  }

  // Resolves a page by the id it had when a command was created, so undo/redo
  // always operate on the page the edit actually happened on — even if the
  // user has since switched to a different page.
  getPageById(pageId) {
    return this.doc.pages.find(p => p.id === pageId) || this.doc.pages[0];
  }

  setActivePage(pageId) {
    if (this.doc.pages.some(p => p.id === pageId)) {
      this.activePageId = pageId;
      this.doc.activePageId = pageId; // reopening the file returns to this page
      this.selectedIds.clear();
      this.notify('page-change');
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(eventType = 'document-change', detail = {}) {
    this.doc.updatedAt = new Date().toISOString();
    for (const listener of this.listeners) {
      try {
        listener(eventType, { doc: this.doc, selectedIds: Array.from(this.selectedIds), ...detail });
      } catch (err) {
        console.error('Error in command listener:', err);
      }
    }
  }

  getSelection() {
    return Array.from(this.selectedIds);
  }

  setSelection(nodeIds) {
    this.selectedIds = new Set(Array.isArray(nodeIds) ? nodeIds : [nodeIds].filter(Boolean));
    this.notify('selection-change');
  }

  selectAdd(nodeId) {
    if (!nodeId) return;
    this.selectedIds.add(nodeId);
    this.notify('selection-change');
  }

  selectToggle(nodeId) {
    if (this.selectedIds.has(nodeId)) {
      this.selectedIds.delete(nodeId);
    } else {
      this.selectedIds.add(nodeId);
    }
    this.notify('selection-change');
  }

  clearSelection() {
    this.selectedIds.clear();
    this.notify('selection-change');
  }

  getNode(nodeId) {
    const page = this.getActivePage();
    return page?.nodes?.[nodeId] || null;
  }

  /**
   * Execute a command with undo/redo capability
   */
  execute(command) {
    const inverse = command.execute(this);
    // Inside transact() the transaction's snapshot is the undo step, and it notifies once at the end.
    if (this._txDepth) return true;
    syncComponents(this.doc);
    if (inverse) {
      this.undoStack.push(this.stampHistory(inverse));
      this.redoStack = []; // Clear redo stack on new action
      if (this.undoStack.length > this.maxHistory) {
        this.undoStack.shift();
      }
    }
    this.notify(command.type || 'document-change', { description: command.description });
    return true;
  }

  /**
   * Runs `mutate` against the document and records the whole change as one
   * undoable step (pages, components and comments are snapshotted). For edits
   * that touch many layers or pages at once: imports, component changes.
   */
  /**
   * Run `mutate` as one undoable step. The snapshot covers the pages,
   * components, comments and the design system (tokens, token modes and the
   * registry in doc.designSystem). A transaction inside another one is part
   * of the outer step.
   */
  transact(description, mutate) {
    if (this._txDepth) return mutate(this);
    const snapshot = () => JSON.stringify({
      pages: this.doc.pages,
      components: this.doc.components || [],
      comments: this.doc.comments || [],
      tokens: this.doc.tokens ?? null,
      tokenModes: this.doc.tokenModes ?? null,
      designSystem: this.doc.designSystem ?? null,
      brushes: this.doc.brushes ?? null
    });
    const before = snapshot();
    let result;
    this._txDepth = 1;
    try {
      result = mutate(this);
    } finally {
      this._txDepth = 0;
    }
    syncComponents(this.doc);
    const after = snapshot();
    if (before === after) return result;
    const restore = (state, other, label) => ({
      type: 'transaction',
      description: label,
      execute: (engine) => {
        const data = JSON.parse(state);
        const doc = engine.doc;
        doc.pages.splice(0, doc.pages.length, ...data.pages);
        doc.components = data.components;
        doc.comments = data.comments;
        if (data.brushes) doc.brushes = data.brushes; else delete doc.brushes;
        restoreInPlace(doc, 'tokens', data.tokens);
        restoreInPlace(doc, 'tokenModes', data.tokenModes);
        // The design-system registry keeps a reference to doc.designSystem: change it in place.
        restoreInPlace(doc, 'designSystem', data.designSystem);
        if (!doc.pages.some(p => p.id === engine.activePageId)) engine.activePageId = doc.pages[0]?.id;
        const page = engine.getActivePage();
        engine.selectedIds = new Set([...engine.selectedIds].filter(id => page?.nodes[id]));
        return restore(other, state, label.startsWith('Undo ') ? label.slice(5) : `Undo ${label}`);
      }
    });
    this.undoStack.push(this.stampHistory(restore(before, after, `Undo ${description}`)));
    this.redoStack = [];
    if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
    this.notify('transaction', { description });
    return result;
  }

  commitTransforms(initialTransforms, description = 'Transform objects') {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    const before = initialTransforms
      .filter(({ id }) => page?.nodes[id])
      .map(({ id, transform }) => ({ id, transform: JSON.parse(JSON.stringify(transform)) }));
    const after = before.map(({ id }) => ({
      id,
      transform: JSON.parse(JSON.stringify(page.nodes[id].transform))
    }));

    if (before.length === 0 || before.every((entry, index) =>
      JSON.stringify(entry.transform) === JSON.stringify(after[index].transform)
    )) {
      return false;
    }

    const applyTransforms = (targets, commandDescription) => ({
      type: 'transform-nodes',
      description: commandDescription,
      execute: (engine) => {
        const targetPage = engine.getPageById(pageId);
        if (!targetPage) return null;

        const inverse = [];
        for (const { id, transform } of targets) {
          const node = targetPage.nodes[id];
          if (!node) continue;
          inverse.push({ id, transform: JSON.parse(JSON.stringify(node.transform)) });
          node.transform = JSON.parse(JSON.stringify(transform));
        }

        return applyTransforms(inverse, `Undo ${commandDescription}`);
      }
    });

    for (const { id, transform } of before) {
      page.nodes[id].transform = JSON.parse(JSON.stringify(transform));
    }
    this.execute(applyTransforms(after, description));
    return true;
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    if (!this.canUndo()) return false;
    const command = this.undoStack.pop();
    const inverse = command.execute(this);
    this.replayRemoteEditsSince(command);
    syncComponents(this.doc);
    if (inverse) {
      this.redoStack.push(this.stampHistory(inverse));
    }
    this.notify('undo', { description: command.description });
    return true;
  }

  redo() {
    if (!this.canRedo()) return false;
    const command = this.redoStack.pop();
    const inverse = command.execute(this);
    this.replayRemoteEditsSince(command);
    syncComponents(this.doc);
    if (inverse) {
      this.undoStack.push(this.stampHistory(inverse));
    }
    this.notify('redo', { description: command.description });
    return true;
  }

  /**
   * Reverts the most recent command and drops it from history entirely (no
   * redo) — used to discard a placeholder, e.g. a text layer that was created
   * and then left empty.
   */
  revertLast() {
    if (!this.undo()) return false;
    this.redoStack.pop();
    return true;
  }

  // --- Common Helper Commands ---
  // Every command below binds to the page it was created on (captured as
  // `pageId`, resolved later via getPageById) rather than re-querying
  // getActivePage() inside its execute/undo/redo closures. Re-querying the
  // "active" page at undo-time is what let undo/redo corrupt an unrelated
  // page after the user switched pages between an edit and its undo.

  updateNode(nodeId, patch, description = 'Update Properties') {
    const pageId = this.activePageId;
    const page = this.getPageById(pageId);
    if (!page?.nodes?.[nodeId]) return;
    this.execute(this.updateNodeCommand(nodeId, patch, description, pageId));
  }

  updateNodeCommand(nodeId, patch, description, pageId = this.activePageId) {
    return {
      type: 'update-node',
      description,
      execute: (engine) => {
        const page = engine.getPageById(pageId);
        const curr = page?.nodes?.[nodeId];
        if (!curr) return null;

        const prev = JSON.parse(JSON.stringify(curr));

        // Apply deep/shallow patch
        function deepMerge(dest, src) {
          for (const key of Object.keys(src)) {
            if (src[key] !== null && typeof src[key] === 'object' && !Array.isArray(src[key])) {
              if (!dest[key] || typeof dest[key] !== 'object') dest[key] = {};
              deepMerge(dest[key], src[key]);
            } else {
              dest[key] = src[key];
            }
          }
        }
        deepMerge(curr, patch);

        return {
          type: 'update-node',
          description: `Undo ${description}`,
          execute: (eng) => {
            const pg = eng.getPageById(pageId);
            if (!pg) return null;
            pg.nodes[nodeId] = prev;
            return this.updateNodeCommand(nodeId, patch, description, pageId);
          }
        };
      }
    };
  }

  updateNodes(updates, description = 'Update Nodes') {
    const pageId = this.activePageId;
    const validUpdates = updates
      .filter(update => update && typeof update.nodeId === 'string' && update.patch && this.getActivePage()?.nodes?.[update.nodeId])
      .map(update => ({ nodeId: update.nodeId, patch: JSON.parse(JSON.stringify(update.patch)) }));
    if (validUpdates.length === 0) return false;

    const applyUpdates = (changes, commandDescription) => ({
      type: 'update-nodes',
      description: commandDescription,
      execute: engine => {
        const page = engine.getPageById(pageId);
        if (!page) return null;

        const inverse = [];
        for (const change of changes) {
          const current = page.nodes[change.nodeId];
          if (!current) continue;
          inverse.push({ nodeId: change.nodeId, node: JSON.parse(JSON.stringify(current)) });
          if (change.node) {
            page.nodes[change.nodeId] = JSON.parse(JSON.stringify(change.node));
            continue;
          }

          const merge = (destination, source) => {
            for (const [key, value] of Object.entries(source)) {
              if (key === 'tokenBindings') {
                destination[key] = JSON.parse(JSON.stringify(value));
              } else if (value && typeof value === 'object' && !Array.isArray(value)) {
                if (!destination[key] || typeof destination[key] !== 'object' || Array.isArray(destination[key])) {
                  destination[key] = {};
                }
                merge(destination[key], value);
              } else {
                destination[key] = JSON.parse(JSON.stringify(value));
              }
            }
          };
          merge(current, change.patch);
        }

        return applyUpdates(inverse, `Undo ${commandDescription}`);
      }
    });

    this.execute(applyUpdates(validUpdates, description));
    return true;
  }

  addNode(node, parentId = null, description = 'Add Node') {
    const pageId = this.activePageId;
    node.parentId = parentId;
    this.execute(this.addNodeCommand(node, parentId, description, pageId, true));
  }

  addNodeCommand(node, parentId, description, pageId = this.activePageId, selectOnAdd = false) {
    return {
      type: 'add-node',
      description,
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        p.nodes[node.id] = JSON.parse(JSON.stringify(node));
        if (parentId && p.nodes[parentId]) {
          p.nodes[parentId].childIds.push(node.id);
        } else {
          p.rootIds.push(node.id);
        }
        if (selectOnAdd) engine.setSelection([node.id]);

        return {
          type: 'delete-node',
          description: `Undo ${description}`,
          execute: (eng) => {
            const pg = eng.getPageById(pageId);
            if (!pg) return null;
            delete pg.nodes[node.id];
            if (parentId && pg.nodes[parentId]) {
              pg.nodes[parentId].childIds = pg.nodes[parentId].childIds.filter(id => id !== node.id);
            } else {
              pg.rootIds = pg.rootIds.filter(id => id !== node.id);
            }
            if (selectOnAdd) eng.clearSelection();
            return this.addNodeCommand(node, parentId, description, pageId, selectOnAdd);
          }
        };
      }
    };
  }

  deleteNodes(nodeIds, description = 'Delete Objects') {
    if (!nodeIds || nodeIds.length === 0) return;
    this.execute(this.deleteNodesCommand(nodeIds, description, this.activePageId));
  }

  deleteNodesCommand(nodeIds, description, pageId = this.activePageId) {
    return {
      type: 'delete-nodes',
      description,
      execute: (engine) => {
        const page = engine.getPageById(pageId);
        if (!page || !nodeIds || nodeIds.length === 0) return null;

        // Collect snapshots of nodes and their recursive children
        const savedNodes = {};
        const rootRemovals = [];
        const parentRemovals = {};

        const collectRecursive = (id) => {
          const n = page.nodes[id];
          if (!n) return;
          savedNodes[id] = JSON.parse(JSON.stringify(n));
          if (n.childIds) {
            for (const cid of n.childIds) collectRecursive(cid);
          }
        };

        for (const id of nodeIds) {
          const n = page.nodes[id];
          if (!n) continue;
          collectRecursive(id);
          if (n.parentId && page.nodes[n.parentId]) {
            if (!parentRemovals[n.parentId]) parentRemovals[n.parentId] = [];
            parentRemovals[n.parentId].push(id);
          } else {
            rootRemovals.push(id);
          }
        }

        for (const id of Object.keys(savedNodes)) {
          delete page.nodes[id];
        }
        page.rootIds = page.rootIds.filter(id => !rootRemovals.includes(id));
        for (const pid of Object.keys(parentRemovals)) {
          if (page.nodes[pid]) {
            page.nodes[pid].childIds = page.nodes[pid].childIds.filter(id => !parentRemovals[pid].includes(id));
          }
        }
        engine.clearSelection();

        return {
          type: 'restore-nodes',
          description: `Undo ${description}`,
          execute: (eng) => {
            const pg = eng.getPageById(pageId);
            if (!pg) return null;
            for (const [id, node] of Object.entries(savedNodes)) {
              pg.nodes[id] = JSON.parse(JSON.stringify(node));
            }
            for (const id of rootRemovals) {
              if (!pg.rootIds.includes(id)) pg.rootIds.push(id);
            }
            for (const [pid, ids] of Object.entries(parentRemovals)) {
              if (pg.nodes[pid]) {
                pg.nodes[pid].childIds.push(...ids);
              }
            }
            eng.setSelection(nodeIds);
            return this.deleteNodesCommand(nodeIds, description, pageId);
          }
        };
      }
    };
  }

  moveNodes(nodeIds, deltaX, deltaY, description = 'Move Objects') {
    if (deltaX === 0 && deltaY === 0) return;
    this.execute(this.moveNodesCommand(nodeIds, deltaX, deltaY, description, this.activePageId));
  }

  moveNodesCommand(nodeIds, deltaX, deltaY, description, pageId = this.activePageId) {
    return {
      type: 'move-nodes',
      description,
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        for (const id of nodeIds) {
          const n = p.nodes[id];
          if (n && n.transform) {
            n.transform.x += deltaX;
            n.transform.y += deltaY;
          }
        }
        return this.moveNodesCommand(nodeIds, -deltaX, -deltaY, `Undo ${description}`, pageId);
      }
    };
  }

  /**
   * Reorders several layers at once within their own parents, as one undo
   * step. direction: 'up' (forward), 'down' (backward), 'top' (to front),
   * 'bottom' (to back).
   */
  reorderNodes(nodeIds, direction) {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    const selected = new Set((nodeIds || []).filter(id => page.nodes[id]));
    if (selected.size === 0) return false;

    const parentKeys = [...new Set([...selected].map(id => page.nodes[id].parentId || null))];
    const listFor = (p, key) => (key && p.nodes[key]) ? p.nodes[key].childIds : p.rootIds;

    const after = new Map();
    let changed = false;
    for (const key of parentKeys) {
      const list = [...listFor(page, key)];
      let next;
      if (direction === 'top') {
        next = [...list.filter(id => !selected.has(id)), ...list.filter(id => selected.has(id))];
      } else if (direction === 'bottom') {
        next = [...list.filter(id => selected.has(id)), ...list.filter(id => !selected.has(id))];
      } else {
        next = [...list];
        if (direction === 'up') {
          for (let i = next.length - 2; i >= 0; i--) {
            if (selected.has(next[i]) && !selected.has(next[i + 1])) [next[i], next[i + 1]] = [next[i + 1], next[i]];
          }
        } else {
          for (let i = 1; i < next.length; i++) {
            if (selected.has(next[i]) && !selected.has(next[i - 1])) [next[i], next[i - 1]] = [next[i - 1], next[i]];
          }
        }
      }
      if (next.some((id, i) => id !== list[i])) changed = true;
      after.set(key, next);
    }
    if (!changed) return false;

    const labels = { up: 'Bring forward', down: 'Send backward', top: 'Bring to front', bottom: 'Send to back' };
    const apply = (lists, description) => ({
      type: 'reorder-nodes',
      description,
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        const before = new Map();
        for (const [key, ids] of lists) {
          const l = listFor(p, key);
          before.set(key, [...l]);
          l.length = 0;
          l.push(...ids);
        }
        return apply(before, `Undo ${description}`);
      }
    });
    this.execute(apply(after, labels[direction] || 'Reorder layers'));
    return true;
  }

  /**
   * Figma "Frame selection" (⌥⌘G): wraps layers that share a parent in a new
   * frame sized to their bounds, as one undo step. Returns the frame id.
   */
  wrapInFrame(nodeIds, name = 'Frame') {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    const nodes = (nodeIds || []).map(id => page.nodes[id]).filter(Boolean);
    if (nodes.length === 0) return null;
    const parentId = nodes[0].parentId || null;
    if (nodes.some(n => (n.parentId || null) !== parentId)) return null;

    const parentList = parentId && page.nodes[parentId] ? page.nodes[parentId].childIds : page.rootIds;
    const ordered = parentList.filter(id => nodes.some(n => n.id === id));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.transform.x);
      minY = Math.min(minY, n.transform.y);
      maxX = Math.max(maxX, n.transform.x + n.transform.width);
      maxY = Math.max(maxY, n.transform.y + n.transform.height);
    }
    const frame = createNode('frame', {
      name,
      transform: { x: Math.round(minX), y: Math.round(minY), width: Math.max(1, Math.round(maxX - minX)), height: Math.max(1, Math.round(maxY - minY)) },
      style: { fills: [] }
    });
    frame.parentId = parentId;
    frame.childIds = [...ordered];
    const frameJson = JSON.stringify(frame);
    const ox = frame.transform.x;
    const oy = frame.transform.y;

    const wrap = () => ({
      type: 'wrap-in-frame',
      description: 'Frame selection',
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        const list = parentId && p.nodes[parentId] ? p.nodes[parentId].childIds : p.rootIds;
        const listBefore = [...list];
        const props = ordered.map(id => ({ id, x: p.nodes[id].transform.x, y: p.nodes[id].transform.y }));
        const topIndex = Math.max(...ordered.map(id => list.indexOf(id)));
        const insertAt = topIndex - (ordered.length - 1);
        const remaining = list.filter(id => !ordered.includes(id));
        remaining.splice(Math.max(0, insertAt), 0, frame.id);
        list.length = 0;
        list.push(...remaining);
        p.nodes[frame.id] = JSON.parse(frameJson);
        for (const id of ordered) {
          const n = p.nodes[id];
          n.parentId = frame.id;
          n.transform.x -= ox;
          n.transform.y -= oy;
        }
        engine.setSelection([frame.id]);
        return {
          type: 'unwrap-frame',
          description: 'Undo Frame selection',
          execute: (eng) => {
            const pg = eng.getPageById(pageId);
            if (!pg) return null;
            const l = parentId && pg.nodes[parentId] ? pg.nodes[parentId].childIds : pg.rootIds;
            l.length = 0;
            l.push(...listBefore);
            delete pg.nodes[frame.id];
            for (const { id, x, y } of props) {
              const n = pg.nodes[id];
              if (!n) continue;
              n.parentId = parentId;
              n.transform.x = x;
              n.transform.y = y;
            }
            eng.setSelection(ordered);
            return wrap();
          }
        };
      }
    });
    this.execute(wrap());
    return frame.id;
  }

  reorderNode(nodeId, direction) {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    const node = page.nodes[nodeId];
    if (!node) return;

    const list = node.parentId && page.nodes[node.parentId] ? page.nodes[node.parentId].childIds : page.rootIds;
    const idx = list.indexOf(nodeId);
    if (idx === -1) return;

    let targetIdx = idx;
    if (direction === 'up' && idx < list.length - 1) targetIdx = idx + 1;
    else if (direction === 'down' && idx > 0) targetIdx = idx - 1;
    else if (direction === 'top') targetIdx = list.length - 1;
    else if (direction === 'bottom') targetIdx = 0;

    if (targetIdx === idx) return;

    const prevList = [...list];
    list.splice(idx, 1);
    list.splice(targetIdx, 0, nodeId);

    this.execute({
      type: 'reorder-node',
      description: `Reorder ${node.name}`,
      execute: (engine) => {
        return {
          type: 'reorder-node',
          description: 'Undo Reorder',
          execute: (eng) => {
            const p = eng.getPageById(pageId);
            const n = p?.nodes?.[nodeId];
            if (!p || !n) return null;
            const l = n.parentId && p.nodes[n.parentId] ? p.nodes[n.parentId].childIds : p.rootIds;
            l.length = 0;
            l.push(...prevList);
            return null;
          }
        };
      }
    });
  }

  reorderNodeTo(nodeId, targetId, position = 'before') {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    const node = page?.nodes?.[nodeId];
    const target = page?.nodes?.[targetId];
    if (!node || !target || nodeId === targetId) return false;

    const isDescendant = (ancestorId, descendantId) => {
      let curr = page.nodes[descendantId];
      while (curr && curr.parentId) {
        if (curr.parentId === ancestorId) return true;
        curr = page.nodes[curr.parentId];
      }
      return false;
    };
    if (isDescendant(nodeId, targetId)) return false;

    // Moving a layer to another parent keeps it where it is on the canvas
    // (Figma), unless the new parent is auto-layout and positions it itself.
    // Must run before parentId changes; returns the old x/y for undo.
    const keepWorldPosition = (p, n, toParentId) => {
      const previous = { x: n.transform.x, y: n.transform.y };
      const parent = toParentId ? p.nodes[toParentId] : null;
      if (parent?.layout?.mode && parent.layout.mode !== 'none') return previous;
      const world = computeWorldBounds(p, n.id);
      const origin = parent ? computeWorldBounds(p, toParentId) : { x: 0, y: 0 };
      n.transform.x = Math.round(world.x - origin.x);
      n.transform.y = Math.round(world.y - origin.y);
      return previous;
    };

    // Sibling reordering (Same parent)
    if (node.parentId === target.parentId && position !== 'inside') {
      const list = node.parentId && page.nodes[node.parentId]
        ? page.nodes[node.parentId].childIds
        : page.rootIds;
      const fromIndex = list.indexOf(nodeId);
      if (fromIndex === -1 || !list.includes(targetId)) return false;

      const next = [...list];
      next.splice(fromIndex, 1);
      const targetIndex = next.indexOf(targetId);
      next.splice(targetIndex + (position === 'after' ? 1 : 0), 0, nodeId);
      if (next.every((id, index) => id === list[index])) return false;

      const applyOrder = (order, description) => ({
        type: 'reorder-node',
        description,
        execute: (engine) => {
          const currentPage = engine.getPageById(pageId);
          const currentNode = currentPage?.nodes?.[nodeId];
          if (!currentPage || !currentNode) return null;
          const currentList = currentNode.parentId && currentPage.nodes[currentNode.parentId]
            ? currentPage.nodes[currentNode.parentId].childIds
            : currentPage.rootIds;
          const previousOrder = [...currentList];
          currentList.splice(0, currentList.length, ...order);
          return applyOrder(previousOrder, `Undo ${description}`);
        }
      });

      this.execute(applyOrder(next, `Reorder ${node.name}`));
      return true;
    }

    // Dropping inside a container node
    if (position === 'inside') {
      if (!Array.isArray(target.childIds)) target.childIds = [];
      const oldParentId = node.parentId;
      const oldList = oldParentId && page.nodes[oldParentId] ? page.nodes[oldParentId].childIds : page.rootIds;
      const oldIndex = oldList.indexOf(nodeId);
      if (oldIndex === -1) return false;

      const moveInsideCmd = (fromParentId, fromIdx, toParentId, description) => ({
        type: 'reparent-node',
        description,
        execute: (engine) => {
          const p = engine.getPageById(pageId);
          const n = p?.nodes?.[nodeId];
          const dest = p?.nodes?.[toParentId];
          if (!n || !dest) return null;

          const previousXY = keepWorldPosition(p, n, toParentId);
          const srcList = n.parentId && p.nodes[n.parentId] ? p.nodes[n.parentId].childIds : p.rootIds;
          const curIdx = srcList.indexOf(nodeId);
          if (curIdx !== -1) srcList.splice(curIdx, 1);

          n.parentId = toParentId;
          if (!Array.isArray(dest.childIds)) dest.childIds = [];
          dest.childIds.push(nodeId);

          return {
            type: 'reparent-node',
            description: `Undo ${description}`,
            execute: (eng) => {
              const curP = eng.getPageById(pageId);
              const currN = curP?.nodes?.[nodeId];
              const currDest = curP?.nodes?.[toParentId];
              if (!currN || !currDest) return null;
              currDest.childIds = currDest.childIds.filter(id => id !== nodeId);
              currN.parentId = fromParentId;
              currN.transform.x = previousXY.x;
              currN.transform.y = previousXY.y;
              const restoreList = fromParentId && curP.nodes[fromParentId] ? curP.nodes[fromParentId].childIds : curP.rootIds;
              restoreList.splice(fromIdx, 0, nodeId);
              return moveInsideCmd(fromParentId, fromIdx, toParentId, description);
            }
          };
        }
      });

      this.execute(moveInsideCmd(oldParentId, oldIndex, targetId, `Move ${node.name} into ${target.name}`));
      return true;
    }

    // Cross-parent reordering (target.parentId !== node.parentId)
    const oldParentId = node.parentId;
    const newParentId = target.parentId;
    const oldList = oldParentId && page.nodes[oldParentId] ? page.nodes[oldParentId].childIds : page.rootIds;
    const oldIndex = oldList.indexOf(nodeId);
    if (oldIndex === -1) return false;

    const reparentBetweenCmd = (fromPId, fromIdx, toPId, refTargetId, pos, description) => ({
      type: 'reparent-node',
      description,
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        const n = p?.nodes?.[nodeId];
        if (!n) return null;

        const previousXY = keepWorldPosition(p, n, toPId);
        const srcList = n.parentId && p.nodes[n.parentId] ? p.nodes[n.parentId].childIds : p.rootIds;
        const curIdx = srcList.indexOf(nodeId);
        if (curIdx !== -1) srcList.splice(curIdx, 1);

        n.parentId = toPId;
        const destList = toPId && p.nodes[toPId] ? p.nodes[toPId].childIds : p.rootIds;
        let tIdx = destList.indexOf(refTargetId);
        if (tIdx === -1) tIdx = destList.length;
        destList.splice(tIdx + (pos === 'after' ? 1 : 0), 0, nodeId);

        return {
          type: 'reparent-node',
          description: `Undo ${description}`,
          execute: (eng) => {
            const curP = eng.getPageById(pageId);
            const currN = curP?.nodes?.[nodeId];
            if (!currN) return null;
            const curDestList = currN.parentId && curP.nodes[currN.parentId] ? curP.nodes[currN.parentId].childIds : curP.rootIds;
            const dIdx = curDestList.indexOf(nodeId);
            if (dIdx !== -1) curDestList.splice(dIdx, 1);

            currN.parentId = fromPId;
            currN.transform.x = previousXY.x;
            currN.transform.y = previousXY.y;
            const restoreList = fromPId && curP.nodes[fromPId] ? curP.nodes[fromPId].childIds : curP.rootIds;
            restoreList.splice(fromIdx, 0, nodeId);
            return reparentBetweenCmd(fromPId, fromIdx, toPId, refTargetId, pos, description);
          }
        };
      }
    });

    this.execute(reparentBetweenCmd(oldParentId, oldIndex, newParentId, targetId, position, `Move ${node.name}`));
    return true;
  }

  /**
   * Moves layers to a new parent (or to the page root when newParentId is
   * null) and sets their parent-relative transforms, as one undo step.
   * @param {{ nodeId: string, newParentId: string|null, x: number, y: number }[]} changes
   */
  reparentNodes(changes, description = 'Move into frame') {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    const valid = (changes || []).filter(c => page.nodes[c.nodeId] && (c.newParentId === null || page.nodes[c.newParentId]));
    if (valid.length === 0) return false;

    const listFor = (p, parentId) => (parentId && p.nodes[parentId]) ? p.nodes[parentId].childIds : p.rootIds;
    const snapshot = (p) => valid.map(c => {
      const n = p.nodes[c.nodeId];
      return {
        nodeId: c.nodeId,
        parentId: n.parentId || null,
        index: listFor(p, n.parentId).indexOf(c.nodeId),
        x: n.transform.x,
        y: n.transform.y
      };
    });

    const apply = (targets, commandDescription) => ({
      type: 'reparent-nodes',
      description: commandDescription,
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        const before = snapshot(p);
        for (const t of targets) {
          const n = p.nodes[t.nodeId];
          if (!n) continue;
          const fromList = listFor(p, n.parentId);
          const i = fromList.indexOf(t.nodeId);
          if (i !== -1) fromList.splice(i, 1);
          const newParentId = t.parentId !== undefined ? t.parentId : t.newParentId;
          n.parentId = newParentId || null;
          if (newParentId && !Array.isArray(p.nodes[newParentId].childIds)) p.nodes[newParentId].childIds = [];
          const toList = listFor(p, n.parentId);
          const idx = Number.isInteger(t.index) && t.index >= 0 ? Math.min(t.index, toList.length) : toList.length;
          toList.splice(idx, 0, t.nodeId);
          n.transform.x = t.x;
          n.transform.y = t.y;
        }
        return apply(before, `Undo ${commandDescription}`);
      }
    });

    this.execute(apply(valid, description));
    return true;
  }

  /**
   * Duplicates layers (with their whole subtree) as one undo step.
   * @param {string[]} nodeIds
   * @param {{ offset?: number, rename?: boolean }} [options] offset defaults to
   *   24px (Duplicate ⌘D); Alt-drag passes 0 so the copy starts in place.
   */
  duplicateNodes(nodeIds, options = {}) {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    if (!nodeIds || nodeIds.length === 0) return [];
    const offset = options.offset ?? 24;
    const rename = options.rename ?? true;
    const newIds = [];
    const createdNodes = []; // { node, parentId, isRoot }

    const cloneSubtree = (srcId, newParentId) => {
      const src = page.nodes[srcId];
      if (!src) return null;
      const clone = JSON.parse(JSON.stringify(src));
      clone.id = generateId(src.type || 'node');
      clone.parentId = newParentId;
      linkCopy(page, src, clone, !createdNodes.length || newParentId === (page.nodes[nodeIds[0]]?.parentId ?? null));
      const kids = Array.isArray(src.childIds) ? src.childIds : [];
      clone.childIds = [];
      createdNodes.push({ node: clone, parentId: newParentId, isRoot: false });
      for (const cid of kids) {
        const childClone = cloneSubtree(cid, clone.id);
        if (childClone) clone.childIds.push(childClone.id);
      }
      return clone;
    };

    for (const id of nodeIds) {
      const src = page.nodes[id];
      if (!src) continue;
      const before = createdNodes.length;
      const clone = cloneSubtree(id, src.parentId || null);
      if (!clone) continue;
      createdNodes[before].isRoot = true;
      if (rename && !clone.mainNodeId) clone.name = `${src.name} (Copy)`;
      clone.transform.x += offset;
      clone.transform.y += offset;
      newIds.push(clone.id);
    }

    if (createdNodes.length === 0) return [];
    const snapshot = createdNodes.map(item => ({ ...item, node: JSON.parse(JSON.stringify(item.node)) }));

    const addCommand = () => ({
      type: 'duplicate-nodes',
      description: `Duplicate ${newIds.length} object(s)`,
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        for (const item of snapshot) {
          p.nodes[item.node.id] = JSON.parse(JSON.stringify(item.node));
          if (!item.isRoot) continue; // nested clones are already listed in their cloned parent
          const list = item.parentId && p.nodes[item.parentId] ? p.nodes[item.parentId].childIds : p.rootIds;
          const srcIndex = list.indexOf(nodeIds[newIds.indexOf(item.node.id)]);
          if (srcIndex === -1) list.push(item.node.id);
          else list.splice(srcIndex + 1, 0, item.node.id); // Figma puts the copy right above the original
        }
        engine.setSelection(newIds);

        return {
          type: 'undo-duplicate',
          description: 'Undo Duplicate',
          execute: (eng) => {
            const pg = eng.getPageById(pageId);
            if (!pg) return null;
            for (const item of snapshot) {
              delete pg.nodes[item.node.id];
              if (!item.isRoot) continue;
              if (item.parentId && pg.nodes[item.parentId]) {
                pg.nodes[item.parentId].childIds = pg.nodes[item.parentId].childIds.filter(i => i !== item.node.id);
              } else {
                pg.rootIds = pg.rootIds.filter(i => i !== item.node.id);
              }
            }
            eng.setSelection(nodeIds);
            return addCommand();
          }
        };
      }
    });

    this.execute(addCommand());
    return newIds;
  }

  groupNodes(nodeIds, groupName = 'Group') {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    if (!nodeIds || nodeIds.length < 2) return null;
    const nodes = nodeIds.map(id => page.nodes[id]).filter(Boolean);
    if (nodes.length < 2) return null;

    // Calculate bounding box of nodes
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.transform.x);
      minY = Math.min(minY, n.transform.y);
      maxX = Math.max(maxX, n.transform.x + n.transform.width);
      maxY = Math.max(maxY, n.transform.y + n.transform.height);
    }

    const parentId = nodes[0].parentId;
    const groupNode = createNode('group', {
      name: groupName,
      parentId,
      transform: {
        x: minX,
        y: minY,
        width: Math.max(maxX - minX, 10),
        height: Math.max(maxY - minY, 10)
      },
      childIds: nodeIds
    });

    // Adjust child positions relative to group
    const originalPositions = nodes.map(n => ({ id: n.id, x: n.transform.x, y: n.transform.y, parentId: n.parentId }));

    this.execute({
      type: 'group-nodes',
      description: `Group ${nodeIds.length} objects`,
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        p.nodes[groupNode.id] = groupNode;
        if (parentId && p.nodes[parentId]) {
          p.nodes[parentId].childIds = p.nodes[parentId].childIds.filter(id => !nodeIds.includes(id));
          p.nodes[parentId].childIds.push(groupNode.id);
        } else {
          p.rootIds = p.rootIds.filter(id => !nodeIds.includes(id));
          p.rootIds.push(groupNode.id);
        }

        for (const n of nodes) {
          n.parentId = groupNode.id;
          n.transform.x -= minX;
          n.transform.y -= minY;
        }

        engine.setSelection([groupNode.id]);

        return {
          type: 'ungroup-nodes',
          description: 'Undo Group',
          execute: (eng) => {
            const pg = eng.getPageById(pageId);
            if (!pg) return null;
            delete pg.nodes[groupNode.id];
            if (parentId && pg.nodes[parentId]) {
              pg.nodes[parentId].childIds = pg.nodes[parentId].childIds.filter(id => id !== groupNode.id);
              pg.nodes[parentId].childIds.push(...nodeIds);
            } else {
              pg.rootIds = pg.rootIds.filter(id => id !== groupNode.id);
              pg.rootIds.push(...nodeIds);
            }
            for (const pos of originalPositions) {
              const item = pg.nodes[pos.id];
              if (item) {
                item.parentId = pos.parentId;
                item.transform.x = pos.x;
                item.transform.y = pos.y;
              }
            }
            eng.setSelection(nodeIds);
            return null;
          }
        };
      }
    });

    return groupNode.id;
  }

  ungroupNode(groupId) {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    const group = page.nodes[groupId];
    if (!group || (!group.childIds || group.childIds.length === 0)) return false;

    const childIds = [...group.childIds];
    const parentId = group.parentId;
    const groupX = group.transform.x;
    const groupY = group.transform.y;

    this.execute({
      type: 'ungroup-node',
      description: `Ungroup ${group.name}`,
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        for (const cid of childIds) {
          const child = p.nodes[cid];
          if (child) {
            child.parentId = parentId;
            child.transform.x += groupX;
            child.transform.y += groupY;
          }
        }

        if (parentId && p.nodes[parentId]) {
          p.nodes[parentId].childIds = p.nodes[parentId].childIds.filter(id => id !== groupId);
          p.nodes[parentId].childIds.push(...childIds);
        } else {
          p.rootIds = p.rootIds.filter(id => id !== groupId);
          p.rootIds.push(...childIds);
        }

        delete p.nodes[groupId];
        engine.setSelection(childIds);

        return {
          type: 'restore-group',
          description: 'Undo Ungroup',
          execute: (eng) => {
            const pg = eng.getPageById(pageId);
            if (!pg) return null;
            pg.nodes[groupId] = group;
            if (parentId && pg.nodes[parentId]) {
              pg.nodes[parentId].childIds = pg.nodes[parentId].childIds.filter(id => !childIds.includes(id));
              pg.nodes[parentId].childIds.push(groupId);
            } else {
              pg.rootIds = pg.rootIds.filter(id => !childIds.includes(id));
              pg.rootIds.push(groupId);
            }
            for (const cid of childIds) {
              const child = pg.nodes[cid];
              if (child) {
                child.parentId = groupId;
                child.transform.x -= groupX;
                child.transform.y -= groupY;
              }
            }
            eng.setSelection([groupId]);
            return null;
          }
        };
      }
    });

    return true;
  }

  alignNodes(nodeIds, alignment) {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    if (!nodeIds || nodeIds.length < 2) return;
    const nodes = nodeIds.map(id => page.nodes[id]).filter(Boolean);
    if (nodes.length < 2) return;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.transform.x);
      minY = Math.min(minY, n.transform.y);
      maxX = Math.max(maxX, n.transform.x + n.transform.width);
      maxY = Math.max(maxY, n.transform.y + n.transform.height);
    }

    const prevPositions = nodes.map(n => ({ id: n.id, x: n.transform.x, y: n.transform.y }));

    this.execute({
      type: 'align-nodes',
      description: `Align ${alignment}`,
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        for (const n of nodes) {
          const item = p.nodes[n.id];
          if (!item) continue;
          switch (alignment) {
            case 'left':
              item.transform.x = minX;
              break;
            case 'center':
              item.transform.x = minX + (maxX - minX - item.transform.width) / 2;
              break;
            case 'right':
              item.transform.x = maxX - item.transform.width;
              break;
            case 'top':
              item.transform.y = minY;
              break;
            case 'middle':
              item.transform.y = minY + (maxY - minY - item.transform.height) / 2;
              break;
            case 'bottom':
              item.transform.y = maxY - item.transform.height;
              break;
          }
        }

        return {
          type: 'undo-align',
          description: 'Undo Alignment',
          execute: (eng) => {
            const pg = eng.getPageById(pageId);
            if (!pg) return null;
            for (const pos of prevPositions) {
              const it = pg.nodes[pos.id];
              if (it) {
                it.transform.x = pos.x;
                it.transform.y = pos.y;
              }
            }
            return null;
          }
        };
      }
    });
  }

  distributeNodes(nodeIds, axis = 'horizontal') {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    if (!nodeIds || nodeIds.length < 3) return;
    const nodes = nodeIds.map(id => page.nodes[id]).filter(Boolean);
    if (nodes.length < 3) return;

    const prevPositions = nodes.map(n => ({ id: n.id, x: n.transform.x, y: n.transform.y }));

    if (axis === 'horizontal') {
      nodes.sort((a, b) => a.transform.x - b.transform.x);
      const minX = nodes[0].transform.x;
      const last = nodes[nodes.length - 1];
      const maxX = last.transform.x + last.transform.width;
      const totalElementsWidth = nodes.reduce((acc, n) => acc + n.transform.width, 0);
      const gap = Math.max(0, (maxX - minX - totalElementsWidth) / (nodes.length - 1));

      this.execute({
        type: 'distribute-nodes',
        description: 'Distribute Horizontal Spacing',
        execute: (engine) => {
          const p = engine.getPageById(pageId);
          if (!p) return null;
          let currentX = minX;
          for (let i = 0; i < nodes.length; i++) {
            const item = p.nodes[nodes[i].id];
            if (item) {
              item.transform.x = currentX;
              currentX += item.transform.width + gap;
            }
          }
          return {
            type: 'undo-distribute',
            description: 'Undo Distribute',
            execute: (eng) => {
              const pg = eng.getPageById(pageId);
              if (!pg) return null;
              for (const pos of prevPositions) {
                const it = pg.nodes[pos.id];
                if (it) {
                  it.transform.x = pos.x;
                  it.transform.y = pos.y;
                }
              }
              return null;
            }
          };
        }
      });
    } else {
      nodes.sort((a, b) => a.transform.y - b.transform.y);
      const minY = nodes[0].transform.y;
      const last = nodes[nodes.length - 1];
      const maxY = last.transform.y + last.transform.height;
      const totalElementsHeight = nodes.reduce((acc, n) => acc + n.transform.height, 0);
      const gap = Math.max(0, (maxY - minY - totalElementsHeight) / (nodes.length - 1));

      this.execute({
        type: 'distribute-nodes',
        description: 'Distribute Vertical Spacing',
        execute: (engine) => {
          const p = engine.getPageById(pageId);
          if (!p) return null;
          let currentY = minY;
          for (let i = 0; i < nodes.length; i++) {
            const item = p.nodes[nodes[i].id];
            if (item) {
              item.transform.y = currentY;
              currentY += item.transform.height + gap;
            }
          }
          return {
            type: 'undo-distribute',
            description: 'Undo Distribute',
            execute: (eng) => {
              const pg = eng.getPageById(pageId);
              if (!pg) return null;
              for (const pos of prevPositions) {
                const it = pg.nodes[pos.id];
                if (it) {
                  it.transform.x = pos.x;
                  it.transform.y = pos.y;
                }
              }
              return null;
            }
          };
        }
      });
    }
  }

  toggleLock(nodeId) {
    const node = this.getNode(nodeId);
    if (!node) return;
    this.updateNode(nodeId, { locked: !node.locked }, node.locked ? 'Unlock Layer' : 'Lock Layer');
  }

  toggleVisibility(nodeId) {
    const node = this.getNode(nodeId);
    if (!node) return;
    this.updateNode(nodeId, { visible: !node.visible }, node.visible ? 'Hide Layer' : 'Show Layer');
  }

  addAutoLayout(nodeId, direction = 'stack-vertical') {
    const node = this.getNode(nodeId);
    if (!node) return;
    this.updateNode(nodeId, {
      layout: {
        mode: direction,
        paddingTop: 16,
        paddingRight: 16,
        paddingBottom: 16,
        paddingLeft: 16,
        gap: 12,
        alignItems: 'stretch',
        justifyContent: 'flex-start'
      }
    }, 'Add Auto Layout');
  }

  removeAutoLayout(nodeId) {
    const node = this.getNode(nodeId);
    if (!node) return;
    this.updateNode(nodeId, { layout: { mode: 'none' } }, 'Remove Auto Layout');
  }

  createComponentFromNode(nodeId) {
    const page = this.getActivePage();
    return this.transact('Create Component', () => createComponent(this.doc, page, nodeId));
  }

  // ---- Slots (see components.js): one undo step each
  convertToSlot(nodeId, options = {}) {
    const page = this.getActivePage();
    return this.transact('Convert to Slot', () => convertToSlotIn(page, nodeId, options));
  }

  wrapInSlot(ids, options = {}) {
    const page = this.getActivePage();
    return this.transact('Wrap in New Slot', () => wrapInSlotIn(page, ids, createNode, options));
  }

  removeSlot(nodeId) {
    const page = this.getActivePage();
    return this.transact('Remove Slot', () => removeSlotIn(page, nodeId));
  }

  updateSlot(nodeId, patch) {
    const page = this.getActivePage();
    return this.transact('Edit Slot', () => {
      const node = page.nodes[nodeId];
      if (!node?.slot || (node.mainNodeId && !node.isMainComponent)) return false;
      node.slot = normalizeSlot({ ...node.slot, ...patch });
      return true;
    });
  }

  insertIntoSlot(slotNodeId, sourceMainId) {
    const page = this.getActivePage();
    return this.transact('Insert into Slot', () => insertIntoSlotIn(this.doc, page, slotNodeId, sourceMainId));
  }

  reorderInSlot(slotNodeId, childId, toIndex) {
    const page = this.getActivePage();
    return this.transact('Reorder Slot Content', () => reorderInSlotIn(page, slotNodeId, childId, toIndex));
  }

  detachInstance(nodeId) {
    const page = this.getActivePage();
    return this.transact('Detach Instance', () => detachInstanceIn(page, nodeId));
  }

  resetOverrides(nodeId) {
    const page = this.getActivePage();
    return this.transact('Reset Overrides', () => resetOverridesIn(page, nodeId, this.doc));
  }


  booleanGroup(nodeIds, operation = 'union') {
    const pageId = this.activePageId;
    const page = this.getActivePage();
    if (!nodeIds || nodeIds.length < 2) return null;
    const nodes = nodeIds.map(id => page.nodes[id]).filter(Boolean);
    if (nodes.length < 2) return null;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.transform.x);
      minY = Math.min(minY, n.transform.y);
      maxX = Math.max(maxX, n.transform.x + n.transform.width);
      maxY = Math.max(maxY, n.transform.y + n.transform.height);
    }

    const opNames = {
      union: 'Union Selection',
      subtract: 'Subtract Selection',
      intersect: 'Intersect Selection',
      exclude: 'Exclude Selection'
    };

    const parentId = nodes[0].parentId;
    const originalPositions = nodes.map(n => ({
      id: n.id,
      x: n.transform.x,
      y: n.transform.y,
      parentId: n.parentId
    }));

    const booleanNode = createNode('boolean_group', {
      name: opNames[operation] || 'Boolean Group',
      parentId,
      booleanOperation: operation,
      transform: {
        x: minX,
        y: minY,
        width: Math.max(maxX - minX, 10),
        height: Math.max(maxY - minY, 10)
      },
      style: {
        fills: nodes[0].style?.fills ? JSON.parse(JSON.stringify(nodes[0].style.fills)) : [{ type: 'solid', color: '#0d99ff' }],
        strokes: nodes[0].style?.strokes ? JSON.parse(JSON.stringify(nodes[0].style.strokes)) : []
      },
      childIds: [...nodeIds]
    });

    const command = {
      type: 'boolean-group',
      description: opNames[operation] || 'Boolean Group',
      execute: (engine) => {
        const p = engine.getPageById(pageId);
        if (!p) return null;
        for (const n of nodes) {
          n.parentId = booleanNode.id;
          n.transform.x -= minX;
          n.transform.y -= minY;
        }
        p.nodes[booleanNode.id] = booleanNode;
        if (parentId && p.nodes[parentId]) {
          p.nodes[parentId].childIds = p.nodes[parentId].childIds.filter(id => !nodeIds.includes(id));
          p.nodes[parentId].childIds.push(booleanNode.id);
        } else {
          p.rootIds = p.rootIds.filter(id => !nodeIds.includes(id));
          p.rootIds.push(booleanNode.id);
        }
        engine.setSelection([booleanNode.id]);
        return {
          type: 'undo-boolean-group',
          description: `Undo ${opNames[operation]}`,
          execute: (eng) => {
            const curP = eng.getPageById(pageId);
            if (!curP) return null;
            delete curP.nodes[booleanNode.id];
            if (parentId && curP.nodes[parentId]) {
              curP.nodes[parentId].childIds = curP.nodes[parentId].childIds.filter(id => id !== booleanNode.id);
              curP.nodes[parentId].childIds.push(...nodeIds);
            } else {
              curP.rootIds = curP.rootIds.filter(id => id !== booleanNode.id);
              curP.rootIds.push(...nodeIds);
            }
            for (const pos of originalPositions) {
              const item = curP.nodes[pos.id];
              if (item) {
                item.parentId = pos.parentId;
                item.transform.x = pos.x;
                item.transform.y = pos.y;
              }
            }
            eng.setSelection(nodeIds);
            return command;
          }
        };
      }
    };

    this.execute(command);
    return booleanNode.id;
  }

  flattenSelection(nodeIds) {
    const page = this.getActivePage();
    if (!nodeIds || nodeIds.length === 0) return null;
    const targetId = nodeIds[0];
    const node = page.nodes[targetId];
    if (!node) return null;
    if (node.type === 'boolean_group') {
      this.updateNode(node.id, {
        type: 'vector',
        name: (node.name || 'Boolean Group').replace('Selection', 'Shape').replace('Group', 'Vector')
      }, 'Flatten Selection');
      return page.nodes[node.id];
    }
    return null;
  }

  setThemeMode(mode = 'dark') {
    if (!this.doc.tokens) return;
    this.doc.themeMode = mode;
    if (Array.isArray(this.doc.tokens)) {
      const colorCat = this.doc.tokens.find(c => c.id === 'tokens_colors' || c.name === 'Colors');
      if (colorCat && colorCat.tokens) {
        const bgToken = colorCat.tokens.find(t => t.id === 'token_bg_main');
        const surfaceToken = colorCat.tokens.find(t => t.id === 'token_bg_surface');
        const textToken = colorCat.tokens.find(t => t.id === 'token_text_primary');
        if (mode === 'light') {
          if (bgToken) bgToken.value = '#f8fafc';
          if (surfaceToken) surfaceToken.value = '#ffffff';
          if (textToken) textToken.value = '#0f172a';
        } else {
          if (bgToken) bgToken.value = '#0f172a';
          if (surfaceToken) surfaceToken.value = '#1e293b';
          if (textToken) textToken.value = '#f8fafc';
        }
      }
    } else if (this.doc.tokens.colors) {
      const colors = this.doc.tokens.colors;
      if (mode === 'light') {
        colors.background = '#f8fafc';
        colors.surface = '#ffffff';
        colors.text = '#0f172a';
      } else {
        colors.background = '#0f172a';
        colors.surface = '#1e293b';
        colors.text = '#f8fafc';
      }
    }
    this.notify('document-change', { themeMode: mode });
  }
}
