/**
 * DesignForge AI Prototyping Engine — Canonical Schema & Document Extension Adapter
 * Conforms to PRD Section 2, 8, 9, 21 (Additive-only, backward-compatible)
 */

export const PROTOTYPING_EXTENSION_KEY = 'designforge.prototyping';
export const PROTOTYPING_SCHEMA_VERSION = '1.0';

export const STATE_SCOPES = ['component', 'frame', 'flow', 'session', 'prototype'];

export const TRIGGER_CATALOGUE = [
  'click',
  'tap',
  'hover',
  'focus',
  'drag',
  'swipe',
  'longPress',
  'keyPress',
  'scroll',
  'load',
  'timer',
  'stateChange',
  'customEvent'
];

export const ACTION_CATALOGUE = [
  'navigation.goTo',
  'navigation.back',
  'navigation.forward',
  'navigation.returnToStart',
  'overlay.open',
  'overlay.close',
  'variable.set',
  'component.setState',
  'element.toggleVisibility',
  'scroll.to',
  'workflow.run',
  'form.validate',
  'data.query',
  'data.create',
  'data.update',
  'data.delete',
  'api.callMock',
  'animation.play',
  'timer.wait',
  'event.emit'
];

export const TRANSITION_TYPES = [
  'instant',
  'dissolve',
  'smartAnimate',
  'moveIn',
  'moveOut',
  'push',
  'slide',
  'custom'
];

/**
 * Creates a clean default prototyping extension payload
 */
export function createDefaultPrototypingExtension() {
  return {
    schemaVersion: PROTOTYPING_SCHEMA_VERSION,
    enabled: true,
    flows: [],
    interactions: [],
    variables: [],
    workflows: [],
    mockData: [],
    mockApis: [],
    tests: [],
    previewSettings: {
      profileId: 'responsive',
      scaleMode: 'fitToView',
      orientation: 'portrait',
      customViewport: { widthCssPx: 1440, heightCssPx: 900 },
      showHotspots: true,
      reducedMotion: false
    },
    settings: {
      strictValidation: true,
      maxLoopIterations: 100,
      maxWorkflowSteps: 500
    }
  };
}

/**
 * Ensures doc.extensions['designforge.prototyping'] exists without mutating legacy fields
 */
export function ensurePrototypingExtension(doc) {
  if (!doc || typeof doc !== 'object') {
    return createDefaultPrototypingExtension();
  }
  if (!doc.extensions || typeof doc.extensions !== 'object') {
    doc.extensions = {};
  }
  if (!doc.extensions[PROTOTYPING_EXTENSION_KEY]) {
    doc.extensions[PROTOTYPING_EXTENSION_KEY] = createDefaultPrototypingExtension();
  } else {
    const defaults = createDefaultPrototypingExtension();
    const ext = doc.extensions[PROTOTYPING_EXTENSION_KEY];
    ext.schemaVersion = ext.schemaVersion || defaults.schemaVersion;
    if (ext.enabled === undefined) ext.enabled = true;
    ext.flows = Array.isArray(ext.flows) ? ext.flows : [];
    ext.interactions = Array.isArray(ext.interactions) ? ext.interactions : [];
    ext.variables = Array.isArray(ext.variables) ? ext.variables : [];
    ext.workflows = Array.isArray(ext.workflows) ? ext.workflows : [];
    ext.mockData = Array.isArray(ext.mockData) ? ext.mockData : [];
    ext.mockApis = Array.isArray(ext.mockApis) ? ext.mockApis : [];
    ext.tests = Array.isArray(ext.tests) ? ext.tests : [];
    ext.previewSettings = { ...defaults.previewSettings, ...(ext.previewSettings || {}) };
    ext.settings = { ...defaults.settings, ...(ext.settings || {}) };
  }
  return doc.extensions[PROTOTYPING_EXTENSION_KEY];
}

/**
 * Adapter that reads both legacy DesignForge structures and the new canonical extension
 * without mutating or discarding unknown fields.
 */
export class PrototypeDocumentAdapter {
  constructor(doc) {
    this.doc = doc || {};
  }

  getExtension(createIfMissing = false) {
    if (createIfMissing) {
      return ensurePrototypingExtension(this.doc);
    }
    return this.doc?.extensions?.[PROTOTYPING_EXTENSION_KEY] || null;
  }

  /**
   * Collects all frames across all pages
   */
  getAllFrames() {
    const frames = [];
    for (const page of this.doc.pages || []) {
      const nodes = page.nodes || {};
      for (const rootId of page.rootIds || []) {
        const node = nodes[rootId];
        if (node && node.type === 'frame') {
          frames.push({ pageId: page.id, ...node });
        }
      }
      // Fallback if rootIds not populated
      if (!page.rootIds || page.rootIds.length === 0) {
        for (const node of Object.values(nodes)) {
          if (node && node.type === 'frame' && !node.parentId) {
            frames.push({ pageId: page.id, ...node });
          }
        }
      }
    }
    // Support flat mock documents used in unit tests
    if (frames.length === 0 && this.doc.nodes) {
      for (const id of this.doc.rootFrameIds || Object.keys(this.doc.nodes)) {
        const node = this.doc.nodes[id];
        if (node && node.type === 'frame') {
          frames.push({ pageId: 'default', ...node });
        }
      }
    }
    return frames;
  }

  /**
   * Resolves a node by ID across pages or flat nodes
   */
  findNode(nodeId) {
    if (!nodeId) return null;
    for (const page of this.doc.pages || []) {
      if (page.nodes && page.nodes[nodeId]) {
        return page.nodes[nodeId];
      }
    }
    if (this.doc.nodes && this.doc.nodes[nodeId]) {
      return this.doc.nodes[nodeId];
    }
    return null;
  }

  /**
   * Returns unified flows from both extension and legacy isFlowStart frames
   */
  getUnifiedFlows() {
    const ext = this.getExtension(false);
    const flows = ext ? [...ext.flows] : [];
    const seenStarts = new Set(flows.map(f => f.startingFrameId));

    for (const frame of this.getAllFrames()) {
      if (frame.isFlowStart && !seenStarts.has(frame.id)) {
        flows.push({
          id: `flow_${frame.id}`,
          name: frame.flowName || frame.name || 'Main Flow',
          startingFrameId: frame.id,
          description: frame.flowDescription || ''
        });
        seenStarts.add(frame.id);
      }
    }
    return flows;
  }

  /**
   * Returns unified interactions (canonical extension + legacy node.interactions)
   */
  getUnifiedInteractions() {
    const ext = this.getExtension(false);
    const result = [];
    const seenIds = new Set();

    if (ext && Array.isArray(ext.interactions)) {
      for (const inter of ext.interactions) {
        result.push(inter);
        if (inter.id) seenIds.add(inter.id);
      }
    }

    const scanNodes = (nodesMap) => {
      for (const node of Object.values(nodesMap || {})) {
        if (!node || !Array.isArray(node.interactions)) continue;
        node.interactions.forEach((legacy, idx) => {
          const id = legacy.id || `legacy_${node.id}_${idx}`;
          if (!seenIds.has(id)) {
            seenIds.add(id);
            result.push(this.normalizeLegacyInteraction(legacy, node, id));
          }
        });
      }
    };

    for (const page of this.doc.pages || []) {
      scanNodes(page.nodes);
    }
    if (this.doc.nodes) {
      scanNodes(this.doc.nodes);
    }

    return result;
  }

  normalizeLegacyInteraction(legacy, sourceNode, id) {
    const actionTypeMap = {
      navigate_to: 'navigation.goTo',
      navigate: 'navigation.goTo',
      back: 'navigation.back',
      open_overlay: 'overlay.open',
      close_overlay: 'overlay.close',
      set_variable: 'variable.set',
      run_workflow: 'workflow.run'
    };
    const mappedType = actionTypeMap[legacy.action] || legacy.action || 'navigation.goTo';
    const targetFrameId = legacy.destinationFrameId || legacy.targetId || legacy.overlayFrameId || null;

    return {
      id,
      name: legacy.name || `${sourceNode.name || sourceNode.id} -> ${legacy.trigger || 'click'}`,
      enabled: legacy.enabled !== false,
      source: {
        documentId: this.doc.id || 'doc',
        frameId: sourceNode.parentId || sourceNode.id,
        elementId: sourceNode.id
      },
      trigger: {
        type: legacy.trigger || 'click',
        config: legacy.triggerConfig || {}
      },
      conditions: legacy.conditions || null,
      actions: [
        {
          id: `${id}_act_0`,
          type: mappedType,
          config: {
            targetFrameId,
            overlayFrameId: legacy.overlayFrameId || targetFrameId,
            overlaySettings: legacy.overlaySettings || null,
            variableId: legacy.variableId || null,
            expression: legacy.expression || null,
            value: legacy.value,
            workflowId: legacy.workflowId || null
          }
        }
      ],
      transition: {
        type: legacy.transition || 'instant',
        durationMs: legacy.durationMs ?? 300,
        easing: legacy.easing || 'easeInOut'
      },
      errorHandling: { strategy: 'stopAndReport' },
      metadata: { legacySource: true }
    };
  }

  /**
   * Returns unified variables from doc.variables + extension.variables
   */
  getUnifiedVariables() {
    const ext = this.getExtension(false);
    const vars = [];
    const seen = new Set();

    for (const v of ext?.variables || []) {
      const key = v.id || v.name;
      if (key && !seen.has(key)) {
        seen.add(key);
        vars.push({
          id: v.id || v.name,
          name: v.name || v.id,
          type: v.type || 'string',
          scope: STATE_SCOPES.includes(v.scope) ? v.scope : 'prototype',
          defaultValue: v.defaultValue !== undefined ? v.defaultValue : v.value
        });
      }
    }

    for (const v of this.doc.variables || []) {
      const key = v.id || v.name;
      if (key && !seen.has(key)) {
        seen.add(key);
        vars.push({
          id: v.id || v.name,
          name: v.name || v.id,
          type: v.type || 'string',
          scope: STATE_SCOPES.includes(v.scope) ? v.scope : 'prototype',
          defaultValue: v.value !== undefined ? v.value : v.initialValue
        });
      }
    }
    return vars;
  }
}

/**
 * Validates the prototyping extension schema and referential integrity
 */
export class PrototypeValidator {
  validate(doc) {
    const errors = [];
    const warnings = [];
    const adapter = new PrototypeDocumentAdapter(doc);
    const ext = adapter.getExtension(false);

    if (!ext) {
      return { valid: true, errors, warnings, hasExtension: false };
    }

    if (!ext.schemaVersion) {
      warnings.push({ code: 'MISSING_SCHEMA_VERSION', message: 'Prototype extension is missing schemaVersion; defaulting to 1.0.' });
    }

    // Validate interactions
    for (const inter of ext.interactions || []) {
      if (!inter.id) {
        errors.push({ code: 'INTERACTION_MISSING_ID', message: 'Interaction is missing an id.' });
      }
      if (!inter.source?.elementId) {
        errors.push({ code: 'INTERACTION_MISSING_SOURCE', sourceId: inter.id, message: `Interaction "${inter.name || inter.id}" has no source elementId.` });
      } else if (!adapter.findNode(inter.source.elementId)) {
        warnings.push({ code: 'INTERACTION_ORPHAN_SOURCE', sourceId: inter.id, message: `Source element "${inter.source.elementId}" not found in document.` });
      }

      if (!inter.trigger?.type) {
        errors.push({ code: 'INTERACTION_MISSING_TRIGGER', sourceId: inter.id, message: `Interaction "${inter.name || inter.id}" has no trigger type.` });
      }

      for (const act of inter.actions || []) {
        if (act.type === 'navigation.goTo' && act.config?.targetFrameId) {
          if (!adapter.findNode(act.config.targetFrameId)) {
            errors.push({
              code: 'BROKEN_DESTINATION',
              sourceId: inter.id,
              message: `Navigation target "${act.config.targetFrameId}" does not exist.`
            });
          }
        }
        if (act.type === 'overlay.open' && act.config?.overlayFrameId) {
          if (!adapter.findNode(act.config.overlayFrameId)) {
            errors.push({
              code: 'BROKEN_OVERLAY',
              sourceId: inter.id,
              message: `Overlay target "${act.config.overlayFrameId}" does not exist.`
            });
          }
        }
        if (act.type === 'workflow.run' && act.config?.workflowId) {
          const wfExists = (ext.workflows || []).some(w => w.id === act.config.workflowId);
          if (!wfExists) {
            errors.push({
              code: 'MISSING_WORKFLOW',
              sourceId: inter.id,
              message: `Referenced workflow "${act.config.workflowId}" does not exist.`
            });
          }
        }
      }
    }

    // Validate variables
    const varIds = new Set();
    for (const v of ext.variables || []) {
      if (!v.id && !v.name) {
        errors.push({ code: 'VARIABLE_MISSING_ID', message: 'Variable definition must include id or name.' });
        continue;
      }
      const key = v.id || v.name;
      if (varIds.has(key)) {
        warnings.push({ code: 'DUPLICATE_VARIABLE', sourceId: key, message: `Duplicate variable "${key}".` });
      }
      varIds.add(key);
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      hasExtension: true
    };
  }
}
