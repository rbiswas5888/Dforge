/**
 * DesignForge AI - Local-First Project Persistence & Storage Engine
 * Autosave, .dforge project file import/export, and schema migration
 */

import { SCHEMA_VERSION, createInitialDocument } from './document.js';

const AUTOSAVE_KEY = 'designforge_autosave_project';

export class StorageEngine {
  constructor() {
    this.autosaveTimer = null;
    this.workspaceStore = null;
  }

  setWorkspaceStore(workspaceStore) {
    this.workspaceStore = workspaceStore;
  }

  flushAutosave(document) {
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = null;
    if (typeof localStorage === 'undefined') return false;
    try {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(document));
      this.workspaceStore?.saveProject(document);
      return true;
    } catch (error) {
      console.warn('Autosave warning:', error);
      return false;
    }
  }

  /**
   * Autosaves document state to browser storage
   */
  scheduleAutosave(document, delay = 500) {
    if (typeof localStorage === 'undefined') return false;
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => {
      try {
        const payload = JSON.stringify(document);
        localStorage.setItem(AUTOSAVE_KEY, payload);
        if (this.workspaceStore) {
          try {
            this.workspaceStore.saveProject(document);
          } catch (workspaceError) {
            console.warn('Workspace project snapshot warning:', workspaceError);
          }
        }
        return true;
      } catch (err) {
        console.warn('Autosave warning:', err);
        return false;
      }
    }, delay);
  }

  /**
   * Loads autosaved document or returns null
   */
  loadAutosave() {
    if (typeof localStorage === 'undefined') return null;
    try {
      const data = localStorage.getItem(AUTOSAVE_KEY);
      if (data) {
        const doc = JSON.parse(data);
        const { errors } = this.validateDocumentStructure(doc);
        if (errors.length === 0) {
          return doc;
        }
        console.warn('Discarding corrupted autosave data:', errors.join('; '));
      }
    } catch (err) {
      console.warn('Failed to parse autosave data:', err);
    }
    return null;
  }

  /**
   * Clears autosaved project
   */
  clearAutosave() {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(AUTOSAVE_KEY);
    }
  }

  /**
   * Exports document as a downloadable .dforge JSON file
   */
  exportDForgeFile(projectDocument) {
    const filename = `${(projectDocument.name || 'project').toLowerCase().replace(/\s+/g, '-')}.dforge`;
    const payload = JSON.stringify(projectDocument, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const anchor = globalThis.document?.createElement?.('a');
    if (!anchor || !globalThis.document.body) {
      URL.revokeObjectURL(url);
      throw new Error('Project download is unavailable in this environment.');
    }
    anchor.href = url;
    anchor.download = filename;
    globalThis.document.body.appendChild(anchor);
    anchor.click();
    globalThis.document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filename;
  }

  /**
   * Creates a structured .dforge container bundle conforming to Blueprint Section 6.6
   * @param {Object} document
   * @returns {Object} Container bundle mapping filenames to contents
   */
  createDForgeBundle(document) {
    const manifest = {
      format: 'dforge',
      schemaVersion: document.schemaVersion || SCHEMA_VERSION,
      documentId: document.id,
      name: document.name,
      createdAt: document.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      capabilities: ['scene-graph', 'design-system', 'prototype'],
      assetManifest: []
    };

    const bundle = {
      'manifest.json': manifest,
      'document.json': document,
      'design-system/tokens.json': document.tokens || document.tokenCollections || [],
      'design-system/components.json': document.components || [],
      'prototype/flows.json': document.prototypeFlows || []
    };

    return bundle;
  }

  /**
   * Unpacks a .dforge container bundle or parsed JSON document
   * @param {Object|string} bundleOrJson
   * @returns {Object} Canonical design document
   */
  unpackDForgeBundle(bundleOrJson) {
    if (typeof bundleOrJson === 'string') {
      try {
        const parsed = JSON.parse(bundleOrJson);
        return this.unpackDForgeBundle(parsed);
      } catch (err) {
        throw new Error(`Failed to parse .dforge file: ${err.message}`);
      }
    }

    let doc;
    if (bundleOrJson && bundleOrJson['manifest.json'] && bundleOrJson['document.json']) {
      doc = bundleOrJson['document.json'];
      if (bundleOrJson['design-system/tokens.json'] && (!doc.tokens || doc.tokens.length === 0)) {
        doc.tokens = bundleOrJson['design-system/tokens.json'];
      }
      if (bundleOrJson['prototype/flows.json'] && (!doc.prototypeFlows || doc.prototypeFlows.length === 0)) {
        doc.prototypeFlows = bundleOrJson['prototype/flows.json'];
      }
    } else if (bundleOrJson && bundleOrJson.schemaVersion && bundleOrJson.pages) {
      // Direct document schema fallback
      doc = bundleOrJson;
    } else {
      throw new Error('Invalid DesignForge file: missing schemaVersion or manifest.json');
    }

    const { errors } = this.validateDocumentStructure(doc);
    if (errors.length > 0) {
      throw new Error(`Invalid DesignForge file: ${errors.join('; ')}`);
    }

    return doc;
  }

  /**
   * Structural integrity check run on every document load (autosave restore
   * and .dforge import alike). Rejects documents with an incompatible
   * schema, a missing node/page map, or dangling/cyclic node references —
   * previously these passed through unchecked and could crash the renderer,
   * command engine, or compiler the first time they touched the document.
   * @param {Object} doc
   * @returns {{ errors: string[], warnings: string[] }}
   */
  validateDocumentStructure(doc) {
    const errors = [];
    const warnings = [];

    if (!doc || typeof doc !== 'object') {
      errors.push('Document is not a valid object.');
      return { errors, warnings };
    }

    if (!doc.schemaVersion) {
      errors.push('Missing schemaVersion.');
    } else {
      const docMajor = String(doc.schemaVersion).split('.')[0];
      const currentMajor = SCHEMA_VERSION.split('.')[0];
      if (docMajor !== currentMajor) {
        errors.push(`Incompatible schemaVersion '${doc.schemaVersion}' (this app supports major version ${currentMajor}.x).`);
      } else if (doc.schemaVersion !== SCHEMA_VERSION) {
        warnings.push(`Document schemaVersion '${doc.schemaVersion}' differs from current '${SCHEMA_VERSION}'.`);
      }
    }

    if (!Array.isArray(doc.pages) || doc.pages.length === 0) {
      errors.push('Document must contain at least one page.');
      return { errors, warnings };
    }

    doc.pages.forEach((page, pIdx) => {
      const pPrefix = `Page #${pIdx + 1} ('${page?.name || page?.id || 'unknown'}')`;
      if (!page || typeof page !== 'object') {
        errors.push(`${pPrefix}: is not a valid object.`);
        return;
      }
      if (!page.nodes || typeof page.nodes !== 'object') {
        errors.push(`${pPrefix}: missing or invalid nodes map.`);
        return;
      }
      if (!Array.isArray(page.rootIds)) {
        errors.push(`${pPrefix}: missing rootIds array.`);
        return;
      }

      // Every node key must match its own id, and every parentId/childId
      // reference must resolve to a node that actually exists on this page.
      for (const [nid, node] of Object.entries(page.nodes)) {
        if (!node || typeof node !== 'object') {
          errors.push(`${pPrefix}: node '${nid}' is not a valid object.`);
          continue;
        }
        if (node.id !== nid) {
          errors.push(`${pPrefix}: node stored under key '${nid}' has mismatched id '${node.id}'.`);
        }
        if (node.parentId && !page.nodes[node.parentId]) {
          errors.push(`${pPrefix}: node '${nid}' has dangling parentId '${node.parentId}'.`);
        }
        if (Array.isArray(node.childIds)) {
          for (const cid of node.childIds) {
            if (!page.nodes[cid]) {
              errors.push(`${pPrefix}: node '${nid}' has dangling childId '${cid}'.`);
            }
          }
        }
      }

      for (const rid of page.rootIds) {
        if (!page.nodes[rid]) {
          errors.push(`${pPrefix}: rootIds references nonexistent node '${rid}'.`);
        }
      }

      // Cycle detection: walk each node's ancestor chain; a chain that never
      // reaches a root (or that revisits a node) indicates a cyclic parent graph.
      for (const nid of Object.keys(page.nodes)) {
        const seen = new Set();
        let curr = nid;
        while (curr) {
          if (seen.has(curr)) {
            errors.push(`${pPrefix}: cyclic parent hierarchy detected at node '${nid}'.`);
            break;
          }
          seen.add(curr);
          curr = page.nodes[curr]?.parentId;
        }
      }
    });

    return { errors, warnings };
  }

  /**
   * Parses an imported .dforge file content
   */
  parseDForgeContent(jsonString) {
    return this.unpackDForgeBundle(jsonString);
  }
}

export function createDForgeBundle(document) {
  const engine = new StorageEngine();
  return engine.createDForgeBundle(document);
}

export function unpackDForgeBundle(bundleOrJson) {
  const engine = new StorageEngine();
  return engine.unpackDForgeBundle(bundleOrJson);
}
