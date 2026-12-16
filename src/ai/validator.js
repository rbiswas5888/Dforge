/**
 * DesignForge AI - Design Operation Validator
 * Strict pre-flight validation preventing document corruption, cyclic hierarchies, and invalid geometries
 */

import { OPERATIONS, ValidationError, RISK_LEVELS, CHECK_STATUS, EXECUTION_STATUS, normalizeTokenBindings } from './types.js';
import { isKnownComponentRef, suggestComponentRefs } from './design_system_context.js';

export class OperationValidator {
  constructor(document = null, activePageId = null) {
    this.doc = document;
    this.activePageId = activePageId || document?.pages?.[0]?.id;
    this.engine = null;
    // Returns the current design-system context (see design_system_context.js);
    // set by the AI service so InsertComponent refs are checked against it.
    this.designSystemContextProvider = null;
  }

  /** Validates against the page the user is actually on. */
  setEngine(engine) {
    this.engine = engine;
    if (engine?.doc) this.doc = engine.doc;
  }

  getActivePage() {
    const live = this.engine?.getActivePage?.();
    if (live) return live;
    return this.doc?.pages?.find(p => p.id === this.activePageId) || this.doc?.pages?.[0] || { nodes: {}, rootIds: [] };
  }

  // Builds the set of valid design-token ids so tokenBindings/tokenRefs in a
  // proposed operation can be checked against tokens that actually exist.
  getTokenIds() {
    const ids = new Set();
    if (Array.isArray(this.doc?.tokens)) {
      for (const col of this.doc.tokens) {
        for (const t of col.tokens || []) ids.add(t.id);
      }
    } else if (this.doc?.tokens && typeof this.doc.tokens === 'object') {
      for (const v of Object.values(this.doc.tokens)) {
        if (v && typeof v === 'object') {
          for (const k of Object.keys(v)) ids.add(k);
        }
      }
    }
    return ids;
  }

  // True when `candidateId` is nodeId itself or one of its existing
  // descendants — reparenting onto either would create a cycle or a
  // self-reference.
  wouldCreateCycle(page, nodeId, candidateParentId) {
    if (candidateParentId === nodeId) return true;
    let curr = page.nodes[candidateParentId];
    const seen = new Set();
    while (curr && curr.parentId) {
      if (seen.has(curr.id)) return false; // already-corrupt cycle, not ours to detect here
      seen.add(curr.id);
      if (curr.parentId === nodeId) return true;
      curr = page.nodes[curr.parentId];
    }
    return false;
  }

  validateTokenBindings(rawBindings, prefix, errors) {
    const tokenBindings = normalizeTokenBindings(rawBindings);
    if (Object.keys(tokenBindings).length === 0) return;
    const tokenIds = this.getTokenIds();
    if (tokenIds.size === 0) return; // no token dictionary to check against
    for (const [prop, tokenId] of Object.entries(tokenBindings)) {
      if (tokenId && !tokenIds.has(tokenId)) {
        errors.push(`${prefix}tokenBindings.${prop} references unknown token '${tokenId}'.`);
      }
    }
  }


  /**
   * Validates an array of operations or a single operation
   * @param {Array|Object} operations
   * @returns {{ valid: boolean, errors: string[], warnings: string[], isDestructive: boolean }}
   */
  validate(operations) {
    const list = Array.isArray(operations) ? operations : [operations];
    const page = this.getActivePage();
    const errors = [];
    const warnings = [];
    let isDestructive = false;

    // Projected set of IDs for forward references within the same batch
    const createdNodeIds = new Set();
    const deletedNodeIds = new Set();

    for (let i = 0; i < list.length; i++) {
      const op = list[i];
      const indexPrefix = `Operation #${i + 1} (${op.type || op.op}): `;

      if (!op.type && !op.op) {
        errors.push(`${indexPrefix}Missing operation type.`);
        continue;
      }

      const opType = op.type || op.op;

      switch (opType) {
        case OPERATIONS.CREATE_NODE:
        case 'createNode': {
          const node = op.node || op.payload || op;
          if (!node.type) {
            errors.push(`${indexPrefix}Node requires a valid 'type' (frame, rectangle, text, ellipse, etc.).`);
          }

          if (node.id) createdNodeIds.add(node.id);

          // Validate parent reference
          if (node.parentId) {
            if (node.id && node.parentId === node.id) {
              errors.push(`${indexPrefix}Node cannot be its own parent.`);
            }
            const parentExists = page.nodes[node.parentId] || createdNodeIds.has(node.parentId);
            if (!parentExists) {
              errors.push(`${indexPrefix}Parent node '${node.parentId}' does not exist on active page.`);
            }
            if (deletedNodeIds.has(node.parentId)) {
              errors.push(`${indexPrefix}Cannot add child to parent '${node.parentId}' which is marked for deletion.`);
            }
          }

          if (node.tokenBindings) {
            this.validateTokenBindings(node.tokenBindings, indexPrefix, errors);
          }

          // Validate dimensions
          if (node.transform) {
            const { width, height, x, y } = node.transform;
            if (width !== undefined && (!Number.isFinite(width) || width <= 0)) {
              errors.push(`${indexPrefix}Transform width must be a positive number (received ${width}).`);
            }
            if (height !== undefined && (!Number.isFinite(height) || height <= 0)) {
              errors.push(`${indexPrefix}Transform height must be a positive number (received ${height}).`);
            }
            if (x !== undefined && !Number.isFinite(x)) {
              errors.push(`${indexPrefix}Transform x coordinate is not a finite number.`);
            }
            if (y !== undefined && !Number.isFinite(y)) {
              errors.push(`${indexPrefix}Transform y coordinate is not a finite number.`);
            }
          }

          // Validate style color formats
          this.validateStyleColors(node.style, indexPrefix, errors);
          break;
        }

        case OPERATIONS.UPDATE_NODE:
        case 'updateNode': {
          const nodeId = op.nodeId;
          if (!nodeId) {
            errors.push(`${indexPrefix}Missing required 'nodeId'.`);
            break;
          }

          const existingNode = page.nodes[nodeId];
          if (!existingNode && !createdNodeIds.has(nodeId)) {
            errors.push(`${indexPrefix}Target node '${nodeId}' not found on active page.`);
            break;
          }

          const patch = op.patch || op.payload || {};

          // A patch must never mutate a node's identity.
          if (patch.id !== undefined && patch.id !== nodeId) {
            errors.push(`${indexPrefix}Patch may not change a node's 'id' (attempted '${nodeId}' -> '${patch.id}').`);
          }

          // Validate re-parenting: target must exist and must not create a
          // cycle (reparenting onto self or one of the node's own descendants).
          if (patch.parentId !== undefined && patch.parentId !== null) {
            const parentExists = page.nodes[patch.parentId] || createdNodeIds.has(patch.parentId);
            if (!parentExists) {
              errors.push(`${indexPrefix}New parent '${patch.parentId}' does not exist on active page.`);
            } else if (deletedNodeIds.has(patch.parentId)) {
              errors.push(`${indexPrefix}Cannot reparent to '${patch.parentId}' which is marked for deletion.`);
            } else if (this.wouldCreateCycle(page, nodeId, patch.parentId)) {
              errors.push(`${indexPrefix}Reparenting to '${patch.parentId}' would create a cyclic hierarchy.`);
            }
          }

          // Validate dimension patches
          if (patch.transform) {
            const { width, height } = patch.transform;
            if (width !== undefined && (!Number.isFinite(width) || width <= 0)) {
              errors.push(`${indexPrefix}Patched width must be > 0.`);
            }
            if (height !== undefined && (!Number.isFinite(height) || height <= 0)) {
              errors.push(`${indexPrefix}Patched height must be > 0.`);
            }
          }

          // Validate style colors
          if (patch.style) {
            this.validateStyleColors(patch.style, indexPrefix, errors);
          }

          // Validate token bindings reference real tokens
          if (patch.tokenBindings) {
            this.validateTokenBindings(patch.tokenBindings, indexPrefix, errors);
          }
          break;
        }

        case OPERATIONS.DELETE_NODE:
        case 'deleteNode': {
          const nodeId = op.nodeId;
          if (!nodeId) {
            errors.push(`${indexPrefix}Missing required 'nodeId'.`);
            break;
          }

          const target = page.nodes[nodeId];
          if (!target && !createdNodeIds.has(nodeId)) {
            errors.push(`${indexPrefix}Target node '${nodeId}' not found for deletion.`);
            break;
          }

          deletedNodeIds.add(nodeId);
          // If deleting root node or node with many children, flag as destructive
          if (target && !target.parentId) {
            isDestructive = true;
            warnings.push(`${indexPrefix}Deleting top-level container '${target.name}'.`);
          }
          break;
        }

        case OPERATIONS.INSERT_COMPONENT:
        case 'insertComponent': {
          const ctx = this.designSystemContextProvider?.();
          if (!op.componentRef) {
            errors.push(`${indexPrefix}Missing required 'componentRef'.`);
          } else if (ctx && !isKnownComponentRef(ctx, op.componentRef)) {
            const hints = suggestComponentRefs(ctx, op.componentRef);
            errors.push(`${indexPrefix}Unknown design-system component '${op.componentRef}'.${hints.length ? ` Did you mean ${hints.join(', ')}?` : ''}`);
          }
          if (op.id) createdNodeIds.add(op.id);
          if (op.parentId && !page.nodes[op.parentId] && !createdNodeIds.has(op.parentId)) {
            errors.push(`${indexPrefix}Parent node '${op.parentId}' does not exist on active page.`);
          }
          if (op.parentId && deletedNodeIds.has(op.parentId)) {
            errors.push(`${indexPrefix}Cannot add a component to '${op.parentId}' which is marked for deletion.`);
          }
          const t = op.transform || {};
          for (const key of ['width', 'height']) {
            if (t[key] !== undefined && (!Number.isFinite(t[key]) || t[key] <= 0)) {
              errors.push(`${indexPrefix}Transform ${key} must be a positive number (received ${t[key]}).`);
            }
          }
          break;
        }

        case OPERATIONS.APPLY_LAYOUT:
        case 'applyLayout': {
          const nodeId = op.nodeId;
          const target = page.nodes[nodeId] || createdNodeIds.has(nodeId);
          if (!target) {
            errors.push(`${indexPrefix}Target layout container '${nodeId}' does not exist.`);
          }
          break;
        }

        case 'createTree': {
          // Tree batch creation
          const allNodes = op.allNodes || [];
          for (const n of allNodes) {
            if (n.id) createdNodeIds.add(n.id);
            if (n.transform) {
              if (n.transform.width <= 0 || n.transform.height <= 0) {
                errors.push(`${indexPrefix}Node '${n.name}' has invalid dimensions.`);
              }
            }
          }
          break;
        }

        case OPERATIONS.CREATE_PAGE:
        case 'createPage': {
          if (!op.pageName?.trim()) errors.push(`${indexPrefix}CreatePage: missing required 'pageName'.`);
          // Register model page-id so later ops can reference it without false "parent not found" errors
          if (op.id) createdNodeIds.add(op.id);
          break;
        }

        case OPERATIONS.CREATE_PROTOTYPE_CONNECTION:
        case 'createPrototypeConnection': {
          if (!op.sourceNodeId) errors.push(`${indexPrefix}CreatePrototypeConnection: missing 'sourceNodeId'.`);
          if (!op.targetPageId) errors.push(`${indexPrefix}CreatePrototypeConnection: missing 'targetPageId'.`);
          // Forward references are allowed — source may be created earlier in this batch
          break;
        }

        default:
          warnings.push(`${indexPrefix}Unrecognized operation type '${opType}', treated as experimental.`);
          break;
      }
    }

    // Check for high destructive ratio (> 30% of total document nodes deleted)
    const totalNodesCount = Object.keys(page.nodes).length;
    if (totalNodesCount > 5 && deletedNodeIds.size / totalNodesCount > 0.3) {
      isDestructive = true;
      warnings.push(`Warning: Batch proposes deleting ${deletedNodeIds.size} of ${totalNodesCount} total nodes.`);
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      isDestructive
    };
  }

  validateStyleColors(style, prefix, errors) {
    if (!style) return;
    if (style.fills && Array.isArray(style.fills)) {
      for (const fill of style.fills) {
        if (fill.color && typeof fill.color === 'string') {
          if (!this.isValidColor(fill.color)) {
            errors.push(`${prefix}Invalid fill color format: '${fill.color}'.`);
          }
        }
      }
    }
  }

  isValidColor(color) {
    // Accepts hex (#fff, #ffffff, #ffffff80), rgb(), rgba(), or standard transparent
    return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(color) ||
           /^rgba?\([\d\s,\.%]+\)$/.test(color) ||
           color === 'transparent';
  }

  /**
   * Evaluates Change-Risk Policy Classification (Agent Master Prompt Section 4)
   * Low: Rename layer, single property, explain, comment
   * Medium: Generate screen, rework layout, tokens/variants, batch operations
   * High: Delete >= 5 nodes or root frame, replace design system, global token overwrite
   * @param {Array|Object} operations
   * @returns {{ level: 'low'|'medium'|'high', approvalRequired: boolean, reasons: string[] }}
   */
  assessRisk(operations) {
    const list = Array.isArray(operations) ? operations : [operations];
    const reasons = [];
    let deleteCount = 0;
    let createCount = 0;
    let modifiesTokens = false;
    let touchesRootFrame = false;
    const page = this.getActivePage();

    for (const op of list) {
      const type = op.type || op.op;
      if (type === OPERATIONS.DELETE_NODE || type === 'deleteNode') {
        deleteCount++;
        const targetId = op.nodeId || op.id;
        if (page.rootIds && page.rootIds.includes(targetId)) {
          touchesRootFrame = true;
          reasons.push(`Deletes root frame '${targetId}'.`);
        }
      } else if (type === OPERATIONS.CREATE_NODE || type === 'createNode' || type === OPERATIONS.INSERT_COMPONENT || type === 'insertComponent') {
        createCount++;
        const node = op.node || op.payload || op;
        if (node.type === 'frame' && !node.parentId) {
          touchesRootFrame = true;
        }
      } else if (type === OPERATIONS.UPDATE_TOKENS || type === 'updateTokens') {
        modifiesTokens = true;
      }
    }

    if (deleteCount >= 5) {
      reasons.push(`Bulk deletion of ${deleteCount} nodes.`);
    }

    if (deleteCount >= 5 || touchesRootFrame) {
      return {
        level: RISK_LEVELS.HIGH,
        approvalRequired: true,
        reasons
      };
    }

    if (createCount >= 3 || touchesRootFrame || modifiesTokens || list.length > 5) {
      return {
        level: RISK_LEVELS.MEDIUM,
        approvalRequired: false,
        reasons: [`Touches ${list.length} operations across layout/tokens.`]
      };
    }

    return {
      level: RISK_LEVELS.LOW,
      approvalRequired: false,
      reasons: ['Localized low-risk property change.']
    };
  }

  /**
   * Builds strict ValidationReport shape conforming to Agent Master Prompt Section 5
   * @param {Object} validationResult - Result from validate()
   * @param {Object} diagnosticReport - Optional findings from DesignIntelligenceAnalyzer
   * @returns {Object} Structured report with checks and unresolvedIssues
   */
  buildValidationReport(validationResult, diagnosticReport = null) {
    const checks = [];
    const unresolvedIssues = [];

    // 1. Schema & Document Integrity Check
    if (validationResult.valid) {
      checks.push({
        check: 'document_schema',
        status: CHECK_STATUS.PASSED,
        scope: ['document'],
        evidence: 'Pre-flight schema validation passed with 0 errors.'
      });
    } else {
      checks.push({
        check: 'document_schema',
        status: CHECK_STATUS.FAILED,
        scope: ['document'],
        evidence: validationResult.errors.join('; ')
      });
      unresolvedIssues.push(...validationResult.errors);
    }

    // 2. Diagnostics integration if available
    if (diagnosticReport && Array.isArray(diagnosticReport.findings)) {
      const contrastIssues = diagnosticReport.findings.filter(f => f.type === 'contrast');
      const overflowIssues = diagnosticReport.findings.filter(f => f.type === 'overflow');

      if (contrastIssues.length === 0) {
        checks.push({
          check: 'contrast',
          status: CHECK_STATUS.PASSED,
          scope: ['active_page'],
          evidence: 'All tested text elements meet WCAG contrast thresholds against rendered background.'
        });
      } else {
        checks.push({
          check: 'contrast',
          status: CHECK_STATUS.FAILED,
          scope: contrastIssues.map(i => i.nodeId),
          evidence: `${contrastIssues.length} text elements do not meet minimum contrast threshold.`
        });
        unresolvedIssues.push(...contrastIssues.map(i => i.message));
      }

      if (overflowIssues.length === 0) {
        checks.push({
          check: 'layout_overflow',
          status: CHECK_STATUS.PASSED,
          scope: ['active_page'],
          evidence: 'No horizontal or vertical bounding box clipping detected.'
        });
      } else {
        checks.push({
          check: 'layout_overflow',
          status: CHECK_STATUS.FAILED,
          scope: overflowIssues.map(i => i.nodeId),
          evidence: `${overflowIssues.length} containers exhibit child overflow.`
        });
        unresolvedIssues.push(...overflowIssues.map(i => i.message));
      }
    } else {
      checks.push({
        check: 'contrast',
        status: CHECK_STATUS.NOT_CHECKED,
        scope: ['document'],
        evidence: 'Contrast audit was not executed for this operation set.'
      });
    }

    // 3. Screen reader semantics check
    checks.push({
      check: 'screen_reader_semantics',
      status: CHECK_STATUS.NOT_CHECKED,
      scope: ['document'],
      evidence: 'Visual document does not encode assistive-technology tree semantics directly; handoff compiler handles ARIA mapping.'
    });

    const hasFailures = checks.some(c => c.status === CHECK_STATUS.FAILED);
    const hasUnchecked = checks.some(c => c.status === CHECK_STATUS.NOT_CHECKED);

    return {
      status: hasFailures ? EXECUTION_STATUS.FAILED : (hasUnchecked ? EXECUTION_STATUS.PARTIAL : EXECUTION_STATUS.SUCCEEDED),
      checks,
      unresolvedIssues
    };
  }
}

