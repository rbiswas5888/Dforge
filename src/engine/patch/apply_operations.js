// @ts-check
/**
 * Runs validated patch operations against a working copy of a document,
 * using the existing CommandEngine, so agents change documents exactly the
 * way the editor does. The caller owns the working copy: if anything here
 * throws, the copy is thrown away and the real document is untouched.
 */
import { CommandEngine } from '../commands.js';
import { createNode, generateId, addPageToDoc } from '../document.js';
import { computeWorldBounds } from '../layout.js';
import { riskOf, BULK_DELETE_LIMIT } from './schemas.js';

export class PatchOperationError extends Error {
  constructor(index, message) {
    super(`Operation ${index + 1}: ${message}`);
    this.code = 'INVALID_OPERATION';
    this.operationIndex = index;
  }
}

const clone = v => JSON.parse(JSON.stringify(v));

/** Where a node lives: { page, node } or null. */
function findNode(doc, nodeId) {
  for (const page of doc.pages || []) {
    const node = page.nodes?.[nodeId];
    if (node) return { page, node };
  }
  return null;
}

function findToken(doc, tokenId) {
  for (const group of doc.tokens || []) {
    const token = (group.tokens || []).find(t => t.id === tokenId);
    if (token) return { group, token };
  }
  return null;
}

/** All ids under (and including) nodeId. */
function subtreeIds(page, nodeId, out = []) {
  const n = page.nodes[nodeId];
  if (!n) return out;
  out.push(nodeId);
  for (const c of n.childIds || []) subtreeIds(page, c, out);
  return out;
}

/**
 * Applies `operations` to `doc` (mutated in place).
 * Returns { created: { ref → id }, affected: Set<nodeId>, deleted: Set<nodeId>, summary: [...] }.
 */
export function applyOperations(doc, operations) {
  const engine = new CommandEngine(doc, doc.pages?.[0]?.id);
  const refs = new Map();
  const affected = new Set();
  const deleted = new Set();
  const summary = [];

  const resolve = (value) => {
    if (typeof value === 'string' && value.startsWith('$')) {
      if (!refs.has(value)) throw new Error(`"${value}" is not defined by an earlier operation`);
      return refs.get(value);
    }
    return value;
  };
  const nodeOrFail = (index, nodeId) => {
    const hit = findNode(doc, resolve(nodeId));
    if (!hit) throw new PatchOperationError(index, `layer "${nodeId}" does not exist`);
    if (deleted.has(hit.node.id)) throw new PatchOperationError(index, `layer "${nodeId}" was deleted earlier in this patch`);
    return hit;
  };
  const onPage = (page) => engine.setActivePage(page.id);
  const update = (page, nodeId, changes, label) => {
    engine.execute(engine.updateNodeCommand(nodeId, changes, label, page.id));
    affected.add(nodeId);
  };

  operations.forEach((op, index) => {
    try {
      switch (op.type) {
        case 'create_page': {
          const page = addPageToDoc(doc, op.name, op.route || null);
          if (op.ref) refs.set(op.ref, page.id);
          summary.push(`Added page "${op.name}"`);
          break;
        }
        case 'create_node': {
          let page;
          let parentId = op.parentId ? resolve(op.parentId) : null;
          if (parentId) {
            const hit = nodeOrFail(index, parentId);
            page = hit.page;
            if (!['frame', 'group', 'boolean_group', 'button'].includes(hit.node.type)) {
              throw new PatchOperationError(index, `a ${hit.node.type} cannot contain layers`);
            }
          } else {
            const pageId = op.pageId ? resolve(op.pageId) : doc.pages?.[0]?.id;
            page = (doc.pages || []).find(p => p.id === pageId);
            if (!page) throw new PatchOperationError(index, `page "${op.pageId}" does not exist`);
          }
          const node = createNode(op.nodeType, { ...clone(op.props || {}), name: op.name, parentId });
          node.id = generateId(op.nodeType);
          engine.execute(engine.addNodeCommand(node, parentId, `Add ${node.name}`, page.id));
          if (op.ref) refs.set(op.ref, node.id);
          affected.add(node.id);
          summary.push(`Added ${op.nodeType} "${node.name}"`);
          break;
        }
        case 'update_node': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          update(page, node.id, clone(op.changes), `Update ${node.name}`);
          summary.push(`Changed ${Object.keys(op.changes).join(', ')} on "${node.name}"`);
          break;
        }
        case 'move_node': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          update(page, node.id, { transform: { x: op.x, y: op.y } }, `Move ${node.name}`);
          summary.push(`Moved "${node.name}" to ${op.x}, ${op.y}`);
          break;
        }
        case 'resize_node': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          update(page, node.id, { transform: { width: op.width, height: op.height } }, `Resize ${node.name}`);
          summary.push(`Resized "${node.name}" to ${op.width}×${op.height}`);
          break;
        }
        case 'rename_node': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          const old = node.name;
          update(page, node.id, { name: op.name }, 'Rename');
          summary.push(`Renamed "${old}" to "${op.name}"`);
          break;
        }
        case 'duplicate_node': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          onPage(page);
          const [newId] = engine.duplicateNodes([node.id], { offset: op.offset ?? 24 }) || [];
          if (!newId) throw new PatchOperationError(index, `could not duplicate "${node.name}"`);
          subtreeIds(page, newId).forEach(id => affected.add(id));
          if (op.ref) refs.set(op.ref, newId);
          summary.push(`Duplicated "${node.name}"`);
          break;
        }
        case 'delete_node': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          const ids = subtreeIds(page, node.id);
          engine.execute(engine.deleteNodesCommand([node.id], `Delete ${node.name}`, page.id));
          ids.forEach(id => { deleted.add(id); affected.delete(id); });
          summary.push(`Deleted "${node.name}"${ids.length > 1 ? ` and ${ids.length - 1} layer(s) inside it` : ''}`);
          break;
        }
        case 'reparent_node': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          const parentId = op.parentId === null ? null : resolve(op.parentId);
          if (parentId) {
            const target = nodeOrFail(index, parentId);
            if (target.page.id !== page.id) throw new PatchOperationError(index, 'a layer can only move to a parent on the same page');
            if (subtreeIds(page, node.id).includes(parentId)) throw new PatchOperationError(index, 'a layer cannot move inside itself');
          }
          // Stay put on the canvas unless a position is given: convert to the new parent's coordinates.
          const world = computeWorldBounds(page, node.id, new Map());
          const parentWorld = parentId ? computeWorldBounds(page, parentId, new Map()) : { x: 0, y: 0 };
          const x = op.x ?? (world.x - parentWorld.x);
          const y = op.y ?? (world.y - parentWorld.y);
          onPage(page);
          if (!engine.reparentNodes([{ nodeId: node.id, newParentId: parentId, x, y }], 'Move layer')) {
            throw new PatchOperationError(index, `could not move "${node.name}"`);
          }
          affected.add(node.id);
          summary.push(`Moved "${node.name}" ${parentId ? `into "${page.nodes[parentId].name}"` : 'to the top level'}`);
          break;
        }
        case 'group_nodes': {
          const hits = op.nodeIds.map(id => nodeOrFail(index, id));
          const page = hits[0].page;
          if (hits.some(h => h.page.id !== page.id)) throw new PatchOperationError(index, 'grouped layers must be on one page');
          onPage(page);
          const before = new Set(Object.keys(page.nodes));
          engine.groupNodes(hits.map(h => h.node.id), op.name || 'Group');
          const groupId = Object.keys(page.nodes).find(id => !before.has(id) && page.nodes[id].type === 'group');
          if (!groupId) throw new PatchOperationError(index, 'could not group these layers');
          affected.add(groupId);
          if (op.ref) refs.set(op.ref, groupId);
          summary.push(`Grouped ${hits.length} layers`);
          break;
        }
        case 'ungroup_nodes': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          if (node.type !== 'group') throw new PatchOperationError(index, `"${node.name}" is not a group`);
          onPage(page);
          if (!engine.ungroupNode(node.id)) throw new PatchOperationError(index, `could not ungroup "${node.name}"`);
          deleted.add(node.id);
          summary.push(`Ungrouped "${node.name}"`);
          break;
        }
        case 'update_layout': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          if (node.type !== 'frame') throw new PatchOperationError(index, 'auto layout applies to frames');
          update(page, node.id, { layout: op.layout }, 'Auto layout');
          summary.push(`Changed auto layout on "${node.name}"`);
          break;
        }
        case 'update_constraints': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          update(page, node.id, { constraints: op.constraints }, 'Constraints');
          summary.push(`Changed constraints on "${node.name}"`);
          break;
        }
        case 'create_interaction': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          const targetId = op.targetId ? resolve(op.targetId) : null;
          const needsTarget = ['navigate', 'open_overlay', 'swap_overlay', 'scroll_to', 'change_to'].includes(op.action);
          if (needsTarget && !targetId) throw new PatchOperationError(index, `"${op.action}" needs a targetId`);
          if (targetId && !findNode(doc, targetId)) throw new PatchOperationError(index, `target "${op.targetId}" does not exist`);
          if (op.action === 'url' && !op.url) throw new PatchOperationError(index, '"url" needs a url');
          const interaction = {
            id: generateId('ia'),
            trigger: op.trigger,
            action: op.action,
            ...(targetId ? { targetId } : {}),
            ...(op.url ? { url: op.url } : {}),
            animation: op.animation || 'instant',
            easing: 'ease-out',
            duration: 300
          };
          affected.add(node.id);
          node.interactions = [...(node.interactions || []), interaction];
          summary.push(`Added ${op.trigger} → ${op.action} on "${node.name}"`);
          break;
        }
        case 'delete_interaction': {
          const { node } = nodeOrFail(index, op.nodeId);
          const list = node.interactions || [];
          const at = list.findIndex(i => i.id === op.interactionId);
          if (at < 0) throw new PatchOperationError(index, `"${node.name}" has no interaction "${op.interactionId}"`);
          node.interactions = list.filter((_, i) => i !== at);
          affected.add(node.id);
          summary.push(`Removed an interaction from "${node.name}"`);
          break;
        }
        case 'create_token': {
          const group = (doc.tokens || []).find(g => g.id === op.groupId);
          if (!group) throw new PatchOperationError(index, `token group "${op.groupId}" does not exist`);
          const clash = (doc.tokens || []).flatMap(g => g.tokens || []).find(t => t.name.toLowerCase() === op.name.toLowerCase());
          if (clash) throw new PatchOperationError(index, `a token named "${op.name}" already exists (${clash.id}); reuse it`);
          const token = { id: generateId('token'), name: op.name, type: op.tokenType, value: op.value };
          group.tokens = [...(group.tokens || []), token];
          if (op.ref) refs.set(op.ref, token.id);
          summary.push(`Added token "${op.name}"`);
          break;
        }
        case 'update_token': {
          const hit = findToken(doc, resolve(op.tokenId));
          if (!hit) throw new PatchOperationError(index, `token "${op.tokenId}" does not exist`);
          const old = hit.token.value;
          hit.token.value = op.value;
          if (hit.token.valuesByMode && doc.tokenModes?.active) hit.token.valuesByMode[doc.tokenModes.active] = op.value;
          summary.push(`Changed token "${hit.token.name}" from ${old} to ${op.value}`);
          break;
        }
        case 'delete_token': {
          const hit = findToken(doc, resolve(op.tokenId));
          if (!hit) throw new PatchOperationError(index, `token "${op.tokenId}" does not exist`);
          hit.group.tokens = hit.group.tokens.filter(t => t.id !== hit.token.id);
          summary.push(`Deleted token "${hit.token.name}"`);
          break;
        }
        case 'apply_token_to_node': {
          const { page, node } = nodeOrFail(index, op.nodeId);
          const hit = findToken(doc, resolve(op.tokenId));
          if (!hit) throw new PatchOperationError(index, `token "${op.tokenId}" does not exist`);
          if (hit.token.type !== 'color') throw new PatchOperationError(index, `"${hit.token.name}" is a ${hit.token.type} token, not a colour`);
          const color = hit.token.value;
          if (op.property === 'text-color') {
            if (node.type !== 'text') throw new PatchOperationError(index, `"${node.name}" is not text`);
            update(page, node.id, { text: { color, colorTokenId: hit.token.id } }, 'Apply token');
          } else {
            const key = op.property === 'fill' ? 'fills' : 'strokes';
            const list = clone(node.style?.[key] || []);
            const first = list[0] || (key === 'fills' ? { type: 'solid', opacity: 1 } : { width: 1, align: 'center', style: 'solid' });
            list[0] = { ...first, ...(key === 'fills' ? { type: 'solid' } : {}), color, tokenId: hit.token.id, tokenName: hit.token.name };
            affected.add(node.id);
            node.style = { ...(node.style || {}), [key]: list };
          }
          summary.push(`Applied "${hit.token.name}" to ${op.property} of "${node.name}"`);
          break;
        }
        default:
          throw new PatchOperationError(index, `unknown operation "${op.type}"`);
      }
    } catch (err) {
      if (err instanceof PatchOperationError) throw err;
      throw new PatchOperationError(index, err.message);
    }
  });

  return { created: Object.fromEntries(refs), affected, deleted, summary };
}

/** Why a patch needs explicit approval, or [] when it doesn't. */
export function approvalReasons(operations) {
  const reasons = [];
  const destructive = operations.filter(op => riskOf(op) === 'destructive');
  for (const type of new Set(destructive.map(op => op.type))) {
    const n = destructive.filter(op => op.type === type).length;
    reasons.push({
      delete_node: `Deletes ${n} layer(s)`,
      delete_interaction: `Removes ${n} prototype interaction(s)`,
      delete_token: `Deletes ${n} design token(s)`,
      update_token: `Changes ${n} design token(s) used across the file`
    }[type] || `${n} ${type} operation(s)`);
  }
  const deletes = operations.filter(op => op.type === 'delete_node').length;
  if (deletes > BULK_DELETE_LIMIT) reasons.push(`Bulk removal: more than ${BULK_DELETE_LIMIT} deletions`);
  return reasons;
}
