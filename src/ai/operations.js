/**
 * DesignForge AI - Operation Executor
 * Executes validated design operations as atomic, undoable transactions on the shared CommandEngine
 */

import { OPERATIONS, normalizeTokenBindings } from './types.js';
import { createNode, generateId, addPageToDoc } from '../engine/document.js';
import { connectInteractions } from '../engine/prototype/connections.js';
import { calculateNonOverlappingRootPosition } from '../engine/layout.js';
import { buildDesignSystemContext, instantiateComponent, conformNodesToDesignSystem } from './design_system_context.js';

export class OperationExecutor {
  constructor(commandEngine) {
    this.engine = commandEngine;
    this.registry = null;
  }

  /** Design-system registry used to place components and conform output. */
  setRegistry(registry) {
    this.registry = registry;
  }

  /**
   * Executes a list of validated operations as a single undoable transaction
   */
  execute(operations, description = 'AI Design Modification') {
    const list = Array.isArray(operations) ? operations : [operations];
    let page = this.engine.getActivePage();
    const pageIdMap = new Map(); // model short-id → real doc page id
    const resolvePageId = (id) => {
      if (!id) return null;
      if (pageIdMap.has(id)) return pageIdMap.get(id);
      if (this.engine.doc.pages && this.engine.doc.pages.find(p => p.id === id)) return id;
      return null;
    };

    const report = {
      success: true,
      description,
      timestamp: new Date().toISOString(),
      createdNodeIds: [],
      updatedNodeIds: [],
      deletedNodeIds: [],
      affectedTokensCount: 0,
      insertedComponents: [],
      designSystem: null
    };

    // Models name their nodes ("screen", "header") and refer to those names
    // as parentId. Every created node gets a fresh document id and the
    // model's id is mapped to it, so nesting always resolves.
    const idMap = new Map();
    const resolveId = (id) => (id && idMap.has(id) ? idMap.get(id) : id);
    const dsContext = buildDesignSystemContext({ registry: this.registry, doc: this.engine.doc });
    const conformTargets = [];

    // Snapshot state for atomic undo/redo of the entire batch.
    // All pages are captured so multi-page generation undoes atomically.
    const priorPagesSnap = JSON.stringify(this.engine.doc.pages);
    const priorTokensSnapshot = JSON.parse(JSON.stringify(this.engine.doc.tokens));
    // Also keep a per-page snapshot for the single-page fast path used in restore()
    const priorNodesSnapshot = JSON.parse(JSON.stringify(page.nodes));
    const priorRootIdsSnapshot = [...page.rootIds];

    // Calculate non-overlapping canvas offset so AI-generated designs are placed next to existing designs
    let rootShiftX = 0;
    let rootShiftY = 0;
    const incomingRoots = [];
    for (const op of list) {
      const opType = op.type || op.op;
      if (opType === OPERATIONS.CREATE_NODE || opType === 'createNode' || opType === OPERATIONS.INSERT_COMPONENT) {
        const raw = opType === OPERATIONS.INSERT_COMPONENT ? op : (op.node || op.payload || op);
        if (!raw.parentId) incomingRoots.push(raw);
      } else if (opType === 'createTree') {
        if (op.rootNode) {
          incomingRoots.push(op.rootNode);
        } else if (op.allNodes) {
          const root = op.allNodes.find(n => !n.parentId);
          if (root) incomingRoots.push(root);
        }
      }
    }

    if (incomingRoots.length > 0 && page.rootIds.length > 0) {
      const minIncomingX = Math.min(...incomingRoots.map(raw => {
        return (raw.transform && typeof raw.transform.x === 'number') ? raw.transform.x : 0;
      }));
      const minIncomingY = Math.min(...incomingRoots.map(raw => {
        return (raw.transform && typeof raw.transform.y === 'number') ? raw.transform.y : 0;
      }));
      const nextPos = calculateNonOverlappingRootPosition(page, 1440, 80);
      rootShiftX = nextPos.x - minIncomingX;
      rootShiftY = nextPos.y - minIncomingY;
    }

    for (const op of list) {
      const opType = op.type || op.op;

      // Honor per-operation page targeting: if the op carries a pageId (model's
      // short id or a real doc id), switch the active page pointer for this op
      // and all subsequent ones until another CREATE_PAGE changes it.
      const opPageId = op.pageId ? resolvePageId(op.pageId) : null;
      if (opPageId) {
        const targetedPage = this.engine.getPageById ? this.engine.getPageById(opPageId) : null;
        if (targetedPage) page = targetedPage;
      }

      switch (opType) {
        case OPERATIONS.CREATE_NODE:
        case 'createNode': {
          const raw = op.node || op.payload || op;
          const newId = generateId(raw.type || 'node');
          if (raw.id) idMap.set(raw.id, newId);
          const parentId = resolveId(raw.parentId) || null;
          const node = createNode(raw.type, {
            id: newId,
            name: raw.name,
            parentId: parentId && page.nodes[parentId] ? parentId : null,
            transform: raw.transform,
            layout: raw.layout,
            style: raw.style,
            text: raw.text,
            semanticTag: raw.semanticTag,
            tokenBindings: normalizeTokenBindings(raw.tokenBindings || raw.variableBindings),
            componentId: raw.componentId || null,
            variantId: raw.variantId || null,
            interactions: raw.interactions || [],
            metadata: raw.metadata || {}
          });

          // Offset root containers so they never overlap existing designs
          if (!node.parentId && (rootShiftX !== 0 || rootShiftY !== 0)) {
            node.transform.x += rootShiftX;
            node.transform.y += rootShiftY;
          }

          page.nodes[node.id] = node;
          if (node.parentId && page.nodes[node.parentId]) {
            page.nodes[node.parentId].childIds.push(node.id);
          } else {
            page.rootIds.push(node.id);
          }
          report.createdNodeIds.push(node.id);
          conformTargets.push(node);
          break;
        }

        case OPERATIONS.INSERT_COMPONENT:
        case 'insertComponent': {
          const parentId = resolveId(op.parentId) || null;
          const t = op.transform || {};
          const { rootNode, childNodes, library, componentName } = instantiateComponent(op.componentRef, {
            x: t.x, y: t.y, width: t.width, height: t.height, name: op.name, label: op.label
          }, { registry: this.registry, doc: this.engine.doc });
          if (op.id) idMap.set(op.id, rootNode.id);
          if (parentId && page.nodes[parentId]) {
            rootNode.parentId = parentId;
            if (!Array.isArray(page.nodes[parentId].childIds)) page.nodes[parentId].childIds = [];
            page.nodes[parentId].childIds.push(rootNode.id);
          } else {
            rootNode.parentId = null;
            rootNode.transform.x += rootShiftX;
            rootNode.transform.y += rootShiftY;
            page.rootIds.push(rootNode.id);
          }
          page.nodes[rootNode.id] = rootNode;
          for (const child of childNodes) page.nodes[child.id] = child;
          report.createdNodeIds.push(rootNode.id, ...childNodes.map(c => c.id));
          report.insertedComponents.push({ nodeId: rootNode.id, componentRef: op.componentRef, library, componentName });
          break;
        }

        case OPERATIONS.UPDATE_NODE:
        case 'updateNode': {
          const nodeId = resolveId(op.nodeId);
          const patch = op.patch || op.payload || {};
          const target = page.nodes[nodeId];
          if (target) {
            this.deepMerge(target, patch);
            report.updatedNodeIds.push(nodeId);
          }
          break;
        }

        case OPERATIONS.DELETE_NODE:
        case 'deleteNode': {
          const nodeId = resolveId(op.nodeId);
          const target = page.nodes[nodeId];
          if (target) {
            delete page.nodes[nodeId];
            if (target.parentId && page.nodes[target.parentId]) {
              page.nodes[target.parentId].childIds = page.nodes[target.parentId].childIds.filter(id => id !== nodeId);
            } else {
              page.rootIds = page.rootIds.filter(id => id !== nodeId);
            }
            report.deletedNodeIds.push(nodeId);
          }
          break;
        }

        case OPERATIONS.APPLY_LAYOUT:
        case 'applyLayout': {
          const nodeId = resolveId(op.nodeId);
          const target = page.nodes[nodeId];
          if (target) {
            if (!target.layout) target.layout = {};
            target.layout.mode = op.mode || target.layout.mode || 'stack-vertical';
            if (op.gap !== undefined) target.layout.gap = op.gap;
            if (op.padding !== undefined) {
              target.layout.paddingTop = op.padding;
              target.layout.paddingRight = op.padding;
              target.layout.paddingBottom = op.padding;
              target.layout.paddingLeft = op.padding;
            }
            if (op.alignItems) target.layout.alignItems = op.alignItems;
            if (op.justifyContent) target.layout.justifyContent = op.justifyContent;
            report.updatedNodeIds.push(nodeId);
          }
          break;
        }

        case OPERATIONS.UPDATE_TOKENS: {
          const { collectionId, tokenUpdates } = op;
          const col = this.engine.doc.tokens.find(c => c.id === collectionId);
          if (col && tokenUpdates) {
            for (const upd of tokenUpdates) {
              const t = col.tokens.find(item => item.id === upd.tokenId);
              if (t) {
                t.value = upd.value;
                report.affectedTokensCount++;
              }
            }
          }
          break;
        }

        case OPERATIONS.CREATE_PAGE:
        case 'createPage': {
          const newPage = addPageToDoc(this.engine.doc, op.pageName || 'Screen', op.route || null);
          if (op.background) newPage.background = op.background;
          if (op.isFlowStart) newPage._pendingFlowStart = { isFlowStart: true, flowName: op.flowName || op.pageName };
          if (op.id) { idMap.set(op.id, newPage.id); pageIdMap.set(op.id, newPage.id); }
          page = newPage; // switch active page for all subsequent ops in this batch
          report.createdPageIds = report.createdPageIds || [];
          report.createdPageIds.push(newPage.id);
          break;
        }

        case OPERATIONS.CREATE_PROTOTYPE_CONNECTION:
        case 'createPrototypeConnection': {
          const sourceNodeId = resolveId(op.sourceNodeId);
          const targetPageId = resolvePageId(op.targetPageId) || resolveId(op.targetPageId);
          if (!sourceNodeId || !targetPageId) break;

          // Find source node — may be on any page created earlier in this batch
          let sourcePage = page;
          let sourceNode = page.nodes[sourceNodeId];
          if (!sourceNode) {
            for (const p of this.engine.doc.pages) {
              if (p.nodes && p.nodes[sourceNodeId]) { sourcePage = p; sourceNode = p.nodes[sourceNodeId]; break; }
            }
          }
          if (!sourceNode) break;

          // Prototype player resolves interaction.targetId as a FRAME node id.
          // Store the first root frame on the target page so the player can navigate.
          const targetPage = this.engine.doc.pages.find(p => p.id === targetPageId);
          const targetFrameId = targetPage?.rootIds?.[0];
          if (!targetFrameId) break;

          sourceNode.interactions = connectInteractions(sourceNode.interactions || [], targetFrameId);
          const added = sourceNode.interactions[sourceNode.interactions.length - 1];
          if (op.trigger)   added.trigger   = op.trigger;
          if (op.action)    added.action    = op.action;
          if (op.animation) added.animation = op.animation;

          // Mark containing root frame as flow start if none on this page has one yet
          let rootNode = sourceNode;
          while (rootNode.parentId && sourcePage.nodes[rootNode.parentId]) {
            rootNode = sourcePage.nodes[rootNode.parentId];
          }
          if (!sourcePage.rootIds.some(id => sourcePage.nodes[id]?.isFlowStart) && rootNode.type === 'frame') {
            rootNode.isFlowStart = true;
            rootNode.flowName = rootNode.flowName || rootNode.name || 'Flow';
          }

          report.connections = report.connections || [];
          report.connections.push({ sourceNodeId, targetPageId, targetFrameId });
          break;
        }

        case 'createTree': {
          // Bulk subtree injection with non-overlapping offset for root frames
          const allNodes = op.allNodes || [];
          for (const n of allNodes) {
            const cloned = JSON.parse(JSON.stringify(n));
            if (!cloned.parentId && (rootShiftX !== 0 || rootShiftY !== 0) && cloned.transform) {
              cloned.transform.x = (cloned.transform.x || 0) + rootShiftX;
              cloned.transform.y = (cloned.transform.y || 0) + rootShiftY;
            }
            page.nodes[cloned.id] = cloned;
            report.createdNodeIds.push(cloned.id);
            conformTargets.push(cloned);
          }
          if (op.rootNode && !page.rootIds.includes(op.rootNode.id)) {
            page.rootIds.push(op.rootNode.id);
          }
          break;
        }
      }
    }

    // Whatever model produced the operations, the result follows the project
    // design system: bound tokens are applied and near-miss literals snap to
    // the closest project token (library components keep their own styling).
    report.designSystem = conformNodesToDesignSystem(conformTargets, dsContext);

    // Register with the Command Engine's history as one atomic, page-bound
    // step. Undo and redo swap whole before/after snapshots of the page, so
    // redo restores exactly what was applied (no re-generation of ids).
    // Build before/after snapshots across all pages for atomic multi-page undo/redo
    const afterPagesSnap = JSON.stringify(this.engine.doc.pages);
    const afterTokensSnap = JSON.stringify(this.engine.doc.tokens);
    const restoreAll = (pagesSnap, tokensSnap, label, next) => ({
      type: 'ai-transaction',
      description: label,
      execute: (eng) => {
        eng.doc.pages = JSON.parse(pagesSnap);
        eng.doc.tokens = JSON.parse(tokensSnap);
        eng.clearSelection();
        return next();
      }
    });
    const undoCommand = () => restoreAll(priorPagesSnap, JSON.stringify(priorTokensSnapshot), `Undo ${description}`, () => redoCommand());
    const redoCommand = () => restoreAll(afterPagesSnap, afterTokensSnap, `Redo ${description}`, () => undoCommand());
    this.engine.undoStack.push(undoCommand());
    this.engine.redoStack = [];

    // Select the first created node if any
    if (report.createdNodeIds.length > 0) {
      this.engine.setSelection([report.createdNodeIds[0]]);
    }

    this.engine.notify('document-change', { description, report });
    return report;
  }

  deepMerge(dest, src) {
    for (const key of Object.keys(src)) {
      if (src[key] !== null && typeof src[key] === 'object' && !Array.isArray(src[key])) {
        if (!dest[key]) dest[key] = {};
        this.deepMerge(dest[key], src[key]);
      } else {
        dest[key] = src[key];
      }
    }
  }
}
