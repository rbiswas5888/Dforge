/**
 * DesignForge AI — Unified Design System Subsystem
 * Central Authoritative Design System Registry
 * Conforms to Master Specification Section 3, 4, 8, 17
 */

import {
  createDesignSystem,
  createToken,
  createVariable,
  createStyleDef,
  createComponentDef,
  createAssetRecord,
  exportToDTCGFormat,
  importFromDTCGFormat,
  TOKEN_CATEGORIES,
  VARIABLE_TYPES,
  STYLE_CATEGORIES,
  THEME_MODES,
  DESIGN_SYSTEM_STARTERS,
  generateDSId
} from './types.js';
import { exportRegistryToDtcg, importDtcgTree, compositeToStyleProperties } from './dtcg.js';

/** Registry methods that change the design system, with their undo labels. */
const MUTATORS = {
  addToken: 'Add Token', updateToken: 'Edit Token', deleteToken: 'Delete Token',
  addVariable: 'Add Variable', updateVariable: 'Edit Variable', deleteVariable: 'Delete Variable',
  registerComponent: 'Add Component', updateComponent: 'Edit Component',
  addStyle: 'Add Style', updateStyle: 'Edit Style', deleteStyle: 'Delete Style',
  importFromDTCG: 'Import Tokens', initializeWithStarter: 'Create Design System',
  setActiveMode: 'Switch Mode', publishRelease: 'Publish Design System'
};

const PAINT_KEYS = ['fills', 'strokes', 'shadows'];
const norm = v => String(v ?? '').trim().toLowerCase();
/** "Brand / Primary", "brand.primary" and "Brand/Primary" name the same token (DTCG paths use dots). */
const tokenKey = v => norm(v).replace(/\s*[/.]\s*/g, '/').replace(/\s+/g, ' ');

/** Every colour slot of a layer bound to a token: fills, strokes, shadows, gradient stops, text. */
function forEachBoundPaint(node, visit) {
  for (const key of PAINT_KEYS) {
    (node.style?.[key] || []).forEach((paint, i) => {
      if (!paint) return;
      const id = paint.tokenId || paint.colorTokenId;
      if (id) visit({ tokenId: id, holder: paint, property: `style.${key}.${i}.color` });
      (paint.stops || []).forEach((stop, j) => {
        if (stop?.tokenId) visit({ tokenId: stop.tokenId, holder: stop, property: `style.${key}.${i}.stops.${j}.color` });
      });
    });
  }
  const textToken = node.text?.tokenId || node.text?.colorTokenId;
  if (textToken) visit({ tokenId: textToken, holder: node.text, property: 'text.color' });
}

export class DesignSystemRegistry {
  constructor(documentModel = null, storageEngine = null, engine = null) {
    this.doc = documentModel;
    this.storage = storageEngine;
    /** When set, every change is one undoable engine transaction (and reaches autosave and collaborators). */
    this.engine = engine;
    this.system = this.loadOrCreateSystem();
    for (const [name, label] of Object.entries(MUTATORS)) {
      const raw = this[name];
      this[name] = (...args) => this.mutate(label, () => raw.apply(this, args));
    }
  }

  /** Run a change: undoable when an engine is attached; doc.tokens is rebuilt afterwards. */
  mutate(label, change) {
    const run = () => {
      this.reconcileFromDoc();
      const result = change();
      this.syncDocTokensArray();
      return result;
    };
    return this.engine?.transact ? this.engine.transact(label, run) : run();
  }

  /**
   * doc.tokens is also written by token modes, AI operations and patches.
   * Pull its new tokens and current values (and per-mode values) in, so the
   * registry never overwrites them.
   */
  reconcileFromDoc() {
    if (!this.doc?.tokens) return;
    this.migrateLegacyDocTokens(this.system);
    for (const group of this.doc.tokens) {
      for (const t of group.tokens || []) {
        const tok = this.system.tokens[t.id];
        if (!tok) continue;
        if (t.value !== undefined && !tok.refId && !Object.keys(tok.modeOverrides || {}).length && t.value !== tok.value) tok.value = t.value;
        if (t.valuesByMode) tok.valuesByMode = { ...t.valuesByMode };
      }
    }
  }

  getAllTokens() {
    this.reconcileFromDoc();
    return Object.values(this.system.tokens || {});
  }

  /** The token with this name (case-insensitive), optionally in a category. */
  findTokenByName(name, category = null) {
    const n = tokenKey(name);
    return Object.values(this.system.tokens || {}).find(t => tokenKey(t.name) === n && (!category || t.category === category)) || null;
  }

  getAllVariables() {
    return Object.values(this.system.variables || {});
  }

  getAllComponents() {
    return Object.values(this.system.components || {});
  }

  getAllStyles() {
    return Object.values(this.system.styles || {});
  }

  getTokensByTier(tier) {
    const t = String(tier || '').toLowerCase();
    return this.getAllTokens().filter(token => (token.tier || (token.isSemantic ? 'semantic' : 'primitive')) === t);
  }

  getVariablesByType(type) {
    const target = String(type || '').toLowerCase();
    return this.getAllVariables().filter(v => (v.type || '').toLowerCase() === target);
  }

  getVariablesByScope(scope) {
    const target = String(scope || '').toLowerCase();
    return this.getAllVariables().filter(v => {
      const scopes = Array.isArray(v.scopes) ? v.scopes : ['all'];
      return scopes.includes('all') || scopes.includes(target);
    });
  }

  setTokenCodeSyntax(tokenId, syntaxObj) {
    const token = this.system.tokens[tokenId];
    if (!token) return null;
    token.codeSyntax = { ...(token.codeSyntax || {}), ...syntaxObj };
    token.updatedAt = new Date().toISOString();
    this.persist();
    return token;
  }

  setVariableCodeSyntax(varId, syntaxObj) {
    const variable = this.system.variables[varId];
    if (!variable) return null;
    variable.codeSyntax = { ...(variable.codeSyntax || {}), ...syntaxObj };
    variable.updatedAt = new Date().toISOString();
    this.persist();
    return variable;
  }

  getDependents(tokenId) {
    return this.findTokenDependents(tokenId);
  }

  initializeWithStarter(starter, name, description) {
    const starterKey = String(starter || DESIGN_SYSTEM_STARTERS.MINIMAL).toLowerCase();
    const validStarters = new Set([
      DESIGN_SYSTEM_STARTERS.BLANK,
      DESIGN_SYSTEM_STARTERS.MINIMAL,
      DESIGN_SYSTEM_STARTERS.ENTERPRISE,
      DESIGN_SYSTEM_STARTERS.FINTECH,
      DESIGN_SYSTEM_STARTERS.ECOMMERCE,
      DESIGN_SYSTEM_STARTERS.MATERIAL,
      DESIGN_SYSTEM_STARTERS.HEALTHCARE,
      DESIGN_SYSTEM_STARTERS.EDUCATION
    ]);
    if (!validStarters.has(starterKey)) {
      throw new Error(`Unknown design system starter: ${starter}`);
    }

    this.system.name = String(name || 'New Design System').trim() || 'New Design System';
    if (description !== undefined) {
      this.system.description = String(description).trim();
    }
    this.system.status = 'draft';
    this.system.updatedAt = new Date().toISOString();
    if (starterKey !== DESIGN_SYSTEM_STARTERS.BLANK) {
      const collectionName = `${this.system.name} Foundations`;
      let collection = this.system.collections.find(item => item.name === collectionName);
      if (!collection) {
        collection = { id: generateDSId('col'), name: collectionName };
        this.system.collections.push(collection);
      }

      const seedColors = {
        minimal: [['Color / Primary', '#2563eb'], ['Color / Surface', '#ffffff'], ['Color / Text', '#0f172a']],
        enterprise: [['Color / Primary', '#1d4ed8'], ['Color / Surface', '#f8fafc'], ['Color / Text', '#0f172a']],
        fintech: [['Color / Primary', '#0f766e'], ['Color / Surface', '#f8fafc'], ['Color / Text', '#0f172a'], ['Color / Gain', '#10b981'], ['Color / Loss', '#ef4444']],
        ecommerce: [['Color / Primary', '#db2777'], ['Color / Surface', '#fff7ed'], ['Color / Text', '#1f2937']],
        material: [['Color / Primary', '#6750a4'], ['Color / Surface', '#fffbfe'], ['Color / Text', '#1d1b20']],
        healthcare: [['Color / Primary', '#0284c7'], ['Color / Surface', '#f0f9ff'], ['Color / Text', '#082f49'], ['Color / Safe', '#16a34a'], ['Color / Warning', '#d97706'], ['Color / Alert', '#dc2626']],
        education: [['Color / Primary', '#7c3aed'], ['Color / Surface', '#fbfbfe'], ['Color / Text', '#1e1b4b'], ['Color / Progress', '#059669'], ['Color / Feedback', '#ea580c']]
      }[starterKey] || [];
      for (const [tokenName, value] of seedColors) {
        if (!this.getAllTokens().some(token => token.name.toLowerCase() === tokenName.toLowerCase())) {
          this.addToken(TOKEN_CATEGORIES.COLOR, tokenName, value, {
            collectionId: collection.id
          });
        }
      }
    }

    this.syncDocTokensArray();
    this.persist();
    return this.system;
  }

  loadOrCreateSystem() {
    // If document already embeds a design system model, load it
    if (this.doc && this.doc.designSystem) {
      const ds = this.doc.designSystem;
      ds.collections ||= [];
      ds.tokens ||= {};
      ds.variables ||= {};
      ds.components ||= {};
      ds.styles ||= {};
      ds.assets ||= {};
      ds.history ||= [];
      ds.importJobs ||= [];
      this.migrateLegacyDocTokens(ds);
      return ds;
    }

    // Initialize clean default system with existing document tokens migrated
    const ds = createDesignSystem('DesignForge Core System');
    this.migrateLegacyDocTokens(ds);
    if (this.doc) {
      this.doc.designSystem = ds;
    }
    return ds;
  }

  /**
   * Safe migration of legacy doc.tokens array into unified registry
   */
  migrateLegacyDocTokens(ds) {
    if (!this.doc || !this.doc.tokens) return;
    for (const group of this.doc.tokens) {
      const collectionId = group.id || `col_${group.name.toLowerCase().replace(/\s+/g, '_')}`;
      if (!ds.collections.some(c => c.id === collectionId)) {
        ds.collections.push({ id: collectionId, name: group.name });
      }

      for (const t of group.tokens || []) {
        if (!ds.tokens[t.id]) {
          const tok = createToken(t.type || 'color', t.name, t.value, {
            id: t.id,
            collectionId
          });
          ds.tokens[t.id] = tok;

          // Auto-sync into Assets view
          this.syncToAsset(ds, 'token', tok.name, tok.id, tok.category);

          // Auto-sync into Variables view
          if (!ds.variables[t.id]) {
            const varType = t.type === 'color' ? VARIABLE_TYPES.COLOR : VARIABLE_TYPES.DIMENSION;
            const variable = createVariable(tok.name, varType, tok.value, {
              id: `var_${t.id}`,
              linkedTokenId: tok.id,
              collectionId
            });
            ds.variables[variable.id] = variable;
            this.syncToAsset(ds, 'variable', variable.name, variable.id, variable.type);
          }
        }
      }
    }
  }

  // --- Automatic Synchronization & Registry Rules (Section 8) ---

  syncToAsset(ds, type, name, sourceId, category = 'General') {
    const existingAssetKey = Object.keys(ds.assets).find(
      k => ds.assets[k].sourceId === sourceId && ds.assets[k].type === type
    );

    if (existingAssetKey) {
      ds.assets[existingAssetKey].name = name;
      ds.assets[existingAssetKey].category = category;
    } else {
      const asset = createAssetRecord(type, name, { sourceId, category });
      ds.assets[asset.id] = asset;
    }
  }

  removeFromAsset(ds, sourceId) {
    for (const assetId of Object.keys(ds.assets)) {
      if (ds.assets[assetId].sourceId === sourceId) {
        delete ds.assets[assetId];
      }
    }
  }

  // --- Tokens CRUD ---

  addToken(category, name, value, options = {}) {
    // Names are unique: adding an existing name updates that token.
    const existing = this.findTokenByName(name, category);
    if (existing) return this.updateToken(existing.id, { value, ...options, id: existing.id });
    const token = createToken(category, name, value, options);
    this.system.tokens[token.id] = token;
    this.system.updatedAt = new Date().toISOString();

    // Auto-sync to Assets inventory
    this.syncToAsset(this.system, 'token', token.name, token.id, token.category);

    // Keep doc.tokens synced for backwards compatibility with compiler and renderer
    this.syncDocTokensArray();
    this.persist();
    return token;
  }

  registerToken(name, value, category = 'color', type = 'color', tier = 'semantic', scopes = ['all']) {
    return this.addToken(category, name, value, { type, tier, scopes });
  }

  updateToken(id, updates = {}) {
    const token = this.system.tokens[id];
    if (!token) throw new Error(`Token ${id} not found.`);

    Object.assign(token, updates);
    token.updatedAt = new Date().toISOString();
    this.system.updatedAt = token.updatedAt;

    // Update Asset projection
    this.syncToAsset(this.system, 'token', token.name, token.id, token.category);

    // If a linked variable exists, propagate value
    for (const varId of Object.keys(this.system.variables)) {
      const v = this.system.variables[varId];
      if (v.linkedTokenId === id && updates.value !== undefined) {
        v.value = updates.value;
        v.updatedAt = token.updatedAt;
      }
    }
    if (updates.value !== undefined) {
      // The value shown in the active token mode follows the edit.
      const activeMode = this.doc?.tokenModes?.active;
      if (activeMode && token.valuesByMode) token.valuesByMode[activeMode] = updates.value;
      this.applyTokenToLayers(id);
    }

    this.syncDocTokensArray();
    this.persist();
    return token;
  }

  deleteToken(id, replacementTokenId = null) {
    const token = this.system.tokens[id];
    if (!token) return false;

    // Dependents validation: check if components or nodes reference this token
    const dependents = this.findTokenDependents(id);
    if (dependents.length > 0 && !replacementTokenId) {
      throw new Error(`Cannot delete token "${token.name}": referenced by ${dependents.length} layer(s). Specify a replacement token.`);
    }

    // Rebind dependents to replacement if provided
    if (replacementTokenId && this.system.tokens[replacementTokenId]) {
      this.rebindDependents(id, replacementTokenId);
    }

    delete this.system.tokens[id];
    this.removeFromAsset(this.system, id);
    this.syncDocTokensArray();
    this.persist();
    return true;
  }

  // --- Variables CRUD ---

  addVariable(name, type, value, options = {}) {
    const variable = createVariable(name, type, value, options);
    this.system.variables[variable.id] = variable;
    this.system.updatedAt = new Date().toISOString();

    this.syncToAsset(this.system, 'variable', variable.name, variable.id, variable.type);
    this.persist();
    return variable;
  }

  createVariable(name, type, value, options = {}) {
    return this.addVariable(name, type, value, options);
  }

  updateVariable(id, updates = {}) {
    const v = this.system.variables[id];
    if (!v) throw new Error(`Variable ${id} not found.`);

    Object.assign(v, updates);
    v.updatedAt = new Date().toISOString();
    this.system.updatedAt = v.updatedAt;

    this.syncToAsset(this.system, 'variable', v.name, v.id, v.type);
    this.persist();
    return v;
  }

  deleteVariable(id) {
    if (!this.system.variables[id]) return false;
    delete this.system.variables[id];
    this.removeFromAsset(this.system, id);
    this.persist();
    return true;
  }

  // --- Components CRUD ---

  registerComponent(name, options = {}) {
    const comp = createComponentDef(name, options);
    this.system.components[comp.id] = comp;
    this.system.updatedAt = new Date().toISOString();

    this.syncToAsset(this.system, 'component', comp.name, comp.id, comp.category);
    this.persist();
    return comp;
  }

  // --- Styles CRUD (Figma 5 Native Style Categories) ---

  addStyle(nameOrStyle, category, properties = {}, options = {}) {
    const style = (typeof nameOrStyle === 'object' && nameOrStyle !== null && nameOrStyle.id)
      ? nameOrStyle
      : createStyleDef(nameOrStyle, category, properties, options);
    this.system.styles[style.id] = style;
    this.system.updatedAt = new Date().toISOString();

    this.syncToAsset(this.system, 'style', style.name, style.id, style.category);
    this.persist();
    return style;
  }

  getStyle(idOrName) {
    if (this.system.styles[idOrName]) return this.system.styles[idOrName];
    return Object.values(this.system.styles).find(s => s.name === idOrName) || null;
  }

  getStylesByCategory(category) {
    const cat = String(category || '').toLowerCase();
    return Object.values(this.system.styles).filter(s => (s.category || '').toLowerCase() === cat);
  }

  updateStyle(id, updates = {}) {
    const style = this.system.styles[id];
    if (!style) throw new Error(`Style ${id} not found.`);

    Object.assign(style, updates);
    style.updatedAt = new Date().toISOString();
    this.system.updatedAt = style.updatedAt;

    this.syncToAsset(this.system, 'style', style.name, style.id, style.category);
    this.persist();
    return style;
  }

  deleteStyle(id) {
    if (!this.system.styles[id]) return false;
    delete this.system.styles[id];
    this.removeFromAsset(this.system, id);
    this.persist();
    return true;
  }

  // --- DTCG (Design Tokens Community Group) Interoperability ---

  /** W3C DTCG 2025.10 tree (aliases kept as {path}; modes and composites included). */
  exportToDTCG() {
    return exportRegistryToDtcg(this);
  }

  /**
   * Imports a DTCG tree (2025.10 or the older draft). Plain values become
   * tokens; composites (typography, shadow, gradient, border, transition)
   * become styles, so nothing in the file is dropped. Aliases stay linked.
   * The import report is kept on `lastDtcgImport`.
   */
  importFromDTCG(dtcgJson) {
    if (typeof dtcgJson === 'string') dtcgJson = JSON.parse(dtcgJson);
    const result = importDtcgTree(dtcgJson);
    const added = [];
    const idByPath = new Map();
    for (const t of result.tokens) {
      // Same name = same token: update it in place so bindings keep working.
      const existing = this.findTokenByName(t.name);
      const patch = {
        value: t.value,
        type: t.category,
        description: t.description || existing?.description || '',
        ...(t.valuesByMode ? { valuesByMode: t.valuesByMode } : {}),
        ...(t.codeSyntax ? { codeSyntax: t.codeSyntax } : {}),
        ...(t.scopes ? { scopes: t.scopes } : {}),
        ...(t.deprecated ? { deprecated: true } : {}),
        dtcgType: t.type
      };
      if (existing) {
        Object.assign(existing, patch, { updatedAt: new Date().toISOString() });
        this.applyTokenToLayers(existing.id);
        added.push(existing);
        idByPath.set(t.path, existing.id);
        continue;
      }
      const token = createToken(t.category, t.name, t.value, { description: t.description, tier: t.tier });
      Object.assign(token, patch);
      this.system.tokens[token.id] = token;
      this.syncToAsset(this.system, 'token', token.name, token.id, token.category);
      added.push(token);
      idByPath.set(t.path, token.id);
    }
    // Second pass: keep aliases as live references.
    for (const t of result.tokens) {
      if (!t.aliasOf) continue;
      const token = this.system.tokens[idByPath.get(t.path)];
      const refId = idByPath.get(t.aliasOf) || this.findTokenByName(t.aliasOf)?.id;
      if (token && refId) Object.assign(token, { isSemantic: true, refId, tier: 'semantic' });
    }
    for (const s of result.styles) {
      const ext = s.extensions || {};
      const name = String(s.path).replace(/^styles\./, '');
      const properties = ext.properties || compositeToStyleProperties(s.type, s.value);
      const category = ext.category || (s.type === 'typography' ? STYLE_CATEGORIES.TYPOGRAPHY : s.type === 'shadow' ? STYLE_CATEGORIES.EFFECT : s.type);
      const style = createStyleDef(name, category, properties, { id: ext.id, description: s.description || '' });
      style.dtcgType = s.type;
      this.addStyle(style);
    }
    this.lastDtcgImport = { ...result.report, errors: result.errors, warnings: result.warnings };
    this.system.updatedAt = new Date().toISOString();
    this.syncDocTokensArray();
    this.persist();
    return added;
  }

  updateComponent(id, updates = {}) {
    const comp = this.system.components[id];
    if (!comp) throw new Error(`Component ${id} not found.`);

    Object.assign(comp, updates);
    comp.updatedAt = new Date().toISOString();
    this.system.updatedAt = comp.updatedAt;

    this.syncToAsset(this.system, 'component', comp.name, comp.id, comp.category);
    this.persist();
    return comp;
  }

  // --- Live Computed Overview Metrics (Section 4) ---

  computeOverviewMetrics() {
    const tokens = Object.values(this.system.tokens);
    const variables = Object.values(this.system.variables);
    const components = Object.values(this.system.components);
    const assets = Object.values(this.system.assets);

    // Compute variants count
    let totalVariants = 0;
    for (const c of components) {
      totalVariants += (c.variants || []).length;
    }

    // Detect duplicates (e.g., exact same hex color or spacing across multiple tokens)
    const duplicateCandidates = [];
    const valMap = new Map();
    for (const t of tokens) {
      const key = `${t.category}:${t.value}`;
      if (valMap.has(key)) {
        duplicateCandidates.push({
          tokenA: valMap.get(key),
          tokenB: t,
          value: t.value,
          category: t.category
        });
      } else {
        valMap.set(key, t);
      }
    }

    // Detect raw unbound values in the document model
    let unboundCount = 0;
    if (this.doc && this.doc.pages) {
      for (const p of this.doc.pages) {
        for (const n of Object.values(p.nodes || {})) {
          if (!n.tokenBindings || Object.keys(n.tokenBindings).length === 0) {
            if (n.style?.fills?.length > 0) unboundCount++;
          }
        }
      }
    }

    // Unused items
    const unusedTokens = tokens.filter(t => t.usageCount === 0);

    return {
      totalTokens: tokens.length,
      totalVariables: variables.length,
      totalComponents: components.length,
      totalVariants,
      totalStyles: Object.keys(this.system.styles).length,
      totalAssets: assets.length,
      activeMode: this.system.activeMode,
      version: this.system.version,
      duplicateCandidatesCount: duplicateCandidates.length,
      duplicateCandidates,
      unboundCount,
      unusedCount: unusedTokens.length,
      unusedTokens,
      status: this.system.status
    };
  }

  // --- Themes & Modes (Section 5.3) ---

  setActiveMode(mode) {
    if (!this.system.modes.includes(mode)) {
      this.system.modes.push(mode);
    }
    this.system.activeMode = mode;
    this.persist();
  }

  getResolvedTokenValue(tokenId, mode = null) {
    const token = this.system.tokens[tokenId];
    if (!token) return null;
    const targetMode = mode || this.system.activeMode;

    if (token.modeOverrides && token.modeOverrides[targetMode]) {
      const overrideVal = token.modeOverrides[targetMode];
      if (overrideVal.startsWith('tok_') && this.system.tokens[overrideVal]) {
        return this.getResolvedTokenValue(overrideVal, targetMode);
      }
      return overrideVal;
    }

    if (token.refId && this.system.tokens[token.refId]) {
      return this.getResolvedTokenValue(token.refId, targetMode);
    }

    return token.value;
  }

  // --- Versioning & Publication (Section 17) ---

  publishRelease(versionTag, changeSummary = 'Release publish') {
    const release = {
      id: generateDSId('rel'),
      version: versionTag || this.system.version,
      publishedAt: new Date().toISOString(),
      summary: changeSummary,
      snapshot: {
        tokenCount: Object.keys(this.system.tokens).length,
        variableCount: Object.keys(this.system.variables).length,
        componentCount: Object.keys(this.system.components).length
      }
    };

    this.system.version = versionTag;
    this.system.status = 'published';
    this.system.history.unshift(release);
    this.persist();
    return release;
  }

  // --- Dependency Graph Helpers ---

  /** Layers that use a token: explicit property bindings and token-bound fills, strokes, shadows and text. */
  findTokenDependents(tokenId) {
    const deps = [];
    if (!this.doc || !this.doc.pages) return deps;
    for (const page of this.doc.pages) {
      for (const [nodeId, node] of Object.entries(page.nodes || {})) {
        for (const [prop, bindingTokId] of Object.entries(node.tokenBindings || {})) {
          if (bindingTokId === tokenId) deps.push({ nodeId, nodeName: node.name, pageId: page.id, property: prop });
        }
        forEachBoundPaint(node, ({ tokenId: id, property }) => {
          if (id === tokenId) deps.push({ nodeId, nodeName: node.name, pageId: page.id, property });
        });
      }
    }
    return deps;
  }

  rebindDependents(oldTokenId, newTokenId) {
    if (!this.doc || !this.doc.pages) return;
    const next = this.system.tokens[newTokenId];
    for (const page of this.doc.pages) {
      for (const node of Object.values(page.nodes || {})) {
        for (const [prop, bindingTokId] of Object.entries(node.tokenBindings || {})) {
          if (bindingTokId === oldTokenId) node.tokenBindings[prop] = newTokenId;
        }
        forEachBoundPaint(node, ({ tokenId, holder }) => {
          if (tokenId !== oldTokenId) return;
          if ('colorTokenId' in holder) holder.colorTokenId = newTokenId;
          if ('tokenId' in holder) holder.tokenId = newTokenId;
          if (next) { holder.tokenName = next.name; holder.color = this.getResolvedTokenValue(newTokenId); }
        });
      }
    }
    this.applyTokenToLayers(newTokenId);
  }

  /** Write a token's current value into every layer bound to it. Returns the number of changes. */
  applyTokenToLayers(tokenId) {
    const value = this.getResolvedTokenValue(tokenId);
    if (value === null || value === undefined || !this.doc?.pages) return 0;
    let changed = 0;
    for (const page of this.doc.pages) {
      for (const node of Object.values(page.nodes || {})) {
        forEachBoundPaint(node, ({ tokenId: id, holder }) => {
          if (id === tokenId && typeof value === 'string' && holder.color !== value) { holder.color = value; changed++; }
        });
        for (const [path, id] of Object.entries(node.tokenBindings || {})) {
          if (id !== tokenId) continue;
          const keys = path.split('.');
          let target = node;
          for (const k of keys.slice(0, -1)) { target = target?.[k]; if (target == null) break; }
          const last = keys[keys.length - 1];
          if (target && typeof target === 'object' && target[last] !== value) {
            const numeric = typeof target[last] === 'number' ? parseFloat(value) : NaN;
            target[last] = Number.isFinite(numeric) ? numeric : value;
            changed++;
          }
        }
      }
    }
    return changed;
  }

  syncDocTokensArray() {
    if (!this.doc) return;
    // Keep what other features store on doc.tokens entries (per-mode values, descriptions…).
    const previous = new Map();
    const previousGroups = new Map();
    for (const group of this.doc.tokens || []) {
      previousGroups.set(group.id, group);
      for (const t of group.tokens || []) previous.set(t.id, t);
    }
    const collectionsMap = new Map();

    for (const t of Object.values(this.system.tokens)) {
      const colId = t.collectionId || 'collection_default';
      if (!collectionsMap.has(colId)) {
        const colDef = this.system.collections.find(c => c.id === colId);
        collectionsMap.set(colId, {
          ...(previousGroups.get(colId) || {}),
          id: colId,
          name: colDef ? colDef.name : (previousGroups.get(colId)?.name || 'General Tokens'),
          tokens: []
        });
      }
      const entry = {
        ...(previous.get(t.id) || {}),
        id: t.id,
        name: t.name,
        type: t.type,
        value: this.getResolvedTokenValue(t.id)
      };
      if (t.valuesByMode) entry.valuesByMode = { ...t.valuesByMode };
      collectionsMap.get(colId).tokens.push(entry);
    }

    this.doc.tokens = Array.from(collectionsMap.values());
  }

  persist() {
    if (this.storage && this.doc) {
      if (typeof this.storage.scheduleAutosave !== 'function') {
        throw new Error('Design system persistence requires a storage engine with scheduleAutosave().');
      }
      this.storage.scheduleAutosave(this.doc);
    }
  }
}
