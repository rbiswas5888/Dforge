/**
 * DesignForge AI Prototyping Engine — Freeflow Interactive Flow Builder
 * Enables rapid click-to-wire and sequential freeflow prototype creation directly on the canvas.
 * Writes additively to both node.interactions (for visual canvas arrows) and
 * doc.extensions['designforge.prototyping'].interactions (for canonical runtime/export).
 */

import { ensurePrototypingExtension, PrototypeDocumentAdapter } from './schema.js';

export class FreeflowManager {
  constructor(doc, commandEngine = null) {
    this.doc = doc;
    this.engine = commandEngine;
    this.active = false;
    this.sourceNodeId = null;
    this.transition = 'smartAnimate';
    this.durationMs = 300;
    this.trigger = 'click';
    this.steps = []; // [{ sourceId, targetFrameId, interactionId }]
  }

  start(options = {}) {
    this.active = true;
    this.sourceNodeId = options.initialSourceId || null;
    this.transition = options.transition || this.transition || 'smartAnimate';
    this.durationMs = options.durationMs ?? this.durationMs ?? 300;
    this.trigger = options.trigger || 'click';
    this.steps = [];
    return this.getStatus();
  }

  stop() {
    this.active = false;
    this.sourceNodeId = null;
    return this.getStatus();
  }

  resetChain() {
    this.sourceNodeId = null;
  }

  getStatus() {
    return {
      active: this.active,
      sourceNodeId: this.sourceNodeId,
      transition: this.transition,
      durationMs: this.durationMs,
      trigger: this.trigger,
      stepCount: this.steps.length,
      steps: [...this.steps]
    };
  }

  /**
   * Resolves the owning root frame of any nodeId
   */
  resolveOwnerFrameId(nodeId) {
    const adapter = new PrototypeDocumentAdapter(this.doc);
    let curr = adapter.findNode(nodeId);
    while (curr) {
      if (curr.type === 'frame' && !curr.parentId) {
        return curr.id;
      }
      curr = curr.parentId ? adapter.findNode(curr.parentId) : null;
    }
    return nodeId;
  }

  /**
   * Handles picking a node/frame on canvas while in Freeflow mode.
   * - If no source is selected yet, sets sourceNodeId (and marks its root frame as flow start if none exists).
   * - If sourceNodeId is set, wires sourceNodeId -> targetFrameId and advances sourceNodeId to targetFrameId for continuous chaining!
   */
  pickNode(nodeId) {
    if (!this.active || !nodeId) return { action: 'ignored', status: this.getStatus() };
    const adapter = new PrototypeDocumentAdapter(this.doc);
    const pickedNode = adapter.findNode(nodeId);
    if (!pickedNode) return { action: 'not_found', status: this.getStatus() };

    if (!this.sourceNodeId) {
      this.sourceNodeId = pickedNode.id;
      return {
        action: 'source_selected',
        sourceNodeId: this.sourceNodeId,
        status: this.getStatus()
      };
    }

    if (this.sourceNodeId === pickedNode.id) {
      return { action: 'same_node', status: this.getStatus() };
    }

    // Target must be a frame (if user clicked a child layer inside a target frame, resolve its root frame)
    const targetFrameId = pickedNode.type === 'frame' && !pickedNode.parentId
      ? pickedNode.id
      : this.resolveOwnerFrameId(pickedNode.id);

    if (targetFrameId === this.sourceNodeId) {
      // Allow switching source to a child layer inside the same frame
      this.sourceNodeId = pickedNode.id;
      return {
        action: 'source_selected',
        sourceNodeId: this.sourceNodeId,
        status: this.getStatus()
      };
    }

    const wired = this.wireConnection(this.sourceNodeId, targetFrameId);
    // Advance source to the target frame so user can keep chaining Frame A -> Frame B -> Frame C
    this.sourceNodeId = targetFrameId;

    return {
      action: 'wired',
      ...wired,
      nextSourceNodeId: this.sourceNodeId,
      status: this.getStatus()
    };
  }

  /**
   * Wires a single connection from sourceNodeId -> targetFrameId
   */
  wireConnection(sourceNodeId, targetFrameId) {
    const adapter = new PrototypeDocumentAdapter(this.doc);
    const sourceNode = adapter.findNode(sourceNodeId);
    const targetFrame = adapter.findNode(targetFrameId);
    if (!sourceNode || !targetFrame) {
      return { wired: false, error: 'Source or target frame not found' };
    }

    // Ensure at least one flow starting point exists
    const frames = adapter.getAllFrames();
    const hasFlowStart = frames.some(f => f.isFlowStart);
    const sourceOwnerFrameId = this.resolveOwnerFrameId(sourceNodeId);
    const sourceOwnerFrame = adapter.findNode(sourceOwnerFrameId);
    if (!hasFlowStart && sourceOwnerFrame && sourceOwnerFrame.type === 'frame') {
      sourceOwnerFrame.isFlowStart = true;
      sourceOwnerFrame.flowName = sourceOwnerFrame.flowName || 'Freeflow 1';
    }

    const interactionId = `inter_ff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    // 1. Add to legacy node.interactions (drives visual canvas arrows & existing inspector)
    const legacyInteraction = {
      id: interactionId,
      trigger: this.trigger,
      action: 'navigate_to',
      destinationFrameId: targetFrameId,
      targetId: targetFrameId,
      transition: this.transition,
      durationMs: this.durationMs
    };

    const existing = Array.isArray(sourceNode.interactions) ? [...sourceNode.interactions] : [];
    existing.push(legacyInteraction);

    if (this.engine && typeof this.engine.updateNode === 'function') {
      this.engine.updateNode(sourceNode.id, { interactions: existing }, 'Freeflow Wire Interaction');
    } else {
      sourceNode.interactions = existing;
    }

    // 2. Add to canonical doc.extensions['designforge.prototyping'].interactions
    const ext = ensurePrototypingExtension(this.doc);
    const canonicalInteraction = {
      id: interactionId,
      name: `${sourceNode.name || sourceNode.id} → ${targetFrame.name || targetFrame.id}`,
      enabled: true,
      source: {
        documentId: this.doc.id || 'doc',
        frameId: sourceOwnerFrameId,
        elementId: sourceNode.id
      },
      trigger: { type: this.trigger, config: {} },
      actions: [
        {
          id: `act_${interactionId}`,
          type: 'navigation.goTo',
          config: { targetFrameId, history: 'push' }
        }
      ],
      transition: {
        type: this.transition,
        durationMs: this.durationMs,
        easing: 'easeInOut'
      },
      metadata: { authoredBy: 'freeflow' }
    };
    ext.interactions.push(canonicalInteraction);

    const stepRecord = { sourceId: sourceNode.id, targetFrameId, interactionId };
    this.steps.push(stepRecord);

    return {
      wired: true,
      interactionId,
      sourceId: sourceNode.id,
      targetFrameId
    };
  }

  /**
   * Builds an entire freeflow chain from an ordered array of node/frame IDs
   */
  buildFlowFromSequence(nodeIds = [], options = {}) {
    if (!Array.isArray(nodeIds) || nodeIds.length < 2) {
      return { wiredCount: 0, steps: [] };
    }
    this.start(options);
    const wiredSteps = [];
    for (const id of nodeIds) {
      const res = this.pickNode(id);
      if (res.action === 'wired') {
        wiredSteps.push(res);
      }
    }
    return {
      wiredCount: wiredSteps.length,
      steps: wiredSteps
    };
  }
}
