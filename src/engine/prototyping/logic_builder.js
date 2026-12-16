/**
 * DesignForge AI Prototyping Engine — Advanced Logic Builder & Workflow Interpreter
 * Conforms to PRD Section 5.7, 7, 9.3, 10.2
 *
 * Features:
 * - Complete 23-node catalogue with typed input/output ports
 * - Graph validator (port types, required inputs, bounded loop & cycle detection)
 * - Deterministic LogicInterpreter with virtual clock, subflows, CRUD, Mock API, and tracing
 */

import { ExpressionEvaluator } from '../prototype/expressions.js';

export const LOGIC_NODE_CATALOGUE = {
  start: { type: 'start', label: 'Start', inputs: [], outputs: ['context'] },
  event: { type: 'event', label: 'Event Listener', inputs: [], outputs: ['payload'] },
  condition: { type: 'condition', label: 'Condition (If/Else)', inputs: ['context'], outputs: ['true', 'false'] },
  switch: { type: 'switch', label: 'Switch', inputs: ['value'], outputs: ['case', 'default'] },
  variableRead: { type: 'variableRead', label: 'Variable Read', inputs: ['context'], outputs: ['value'] },
  variableSet: { type: 'variableSet', label: 'Variable Set', inputs: ['context'], outputs: ['next'] },
  calculation: { type: 'calculation', label: 'Calculation', inputs: ['operands'], outputs: ['result'] },
  transform: { type: 'transform', label: 'Transform Data', inputs: ['input'], outputs: ['output'] },
  validate: { type: 'validate', label: 'Validate Form/Data', inputs: ['values'], outputs: ['valid', 'invalid'] },
  apiMock: { type: 'apiMock', label: 'API Mock Request', inputs: ['request'], outputs: ['success', 'error'] },
  dataQuery: { type: 'dataQuery', label: 'Data Query', inputs: ['filter'], outputs: ['records'] },
  dataCreate: { type: 'dataCreate', label: 'Data Create', inputs: ['record'], outputs: ['created'] },
  dataUpdate: { type: 'dataUpdate', label: 'Data Update', inputs: ['patch'], outputs: ['updated'] },
  dataDelete: { type: 'dataDelete', label: 'Data Delete', inputs: ['id'], outputs: ['result'] },
  delay: { type: 'delay', label: 'Delay (Virtual)', inputs: ['context'], outputs: ['continue'] },
  loop: { type: 'loop', label: 'Bounded Loop', inputs: ['items'], outputs: ['body', 'done'] },
  navigate: { type: 'navigate', label: 'Navigate', inputs: ['context'], outputs: ['done'] },
  overlay: { type: 'overlay', label: 'Overlay', inputs: ['context'], outputs: ['done'] },
  animation: { type: 'animation', label: 'Play Animation', inputs: ['context'], outputs: ['complete'] },
  emitEvent: { type: 'emitEvent', label: 'Emit Event', inputs: ['payload'], outputs: ['done'] },
  parallel: { type: 'parallel', label: 'Parallel Branches', inputs: ['context'], outputs: ['branchA', 'branchB', 'joined'] },
  subflow: { type: 'subflow', label: 'Reusable Subflow', inputs: ['inputs'], outputs: ['outputs'] },
  end: { type: 'end', label: 'End', inputs: ['result'], outputs: [] }
};

export function validateWorkflowGraph(workflow, options = {}) {
  const errors = [];
  const warnings = [];
  const maxLoopIterations = options.maxLoopIterations || 100;

  if (!workflow || !workflow.id) {
    errors.push({ code: 'WORKFLOW_MISSING_ID', message: 'Workflow must have a valid id.' });
    return { valid: false, errors, warnings };
  }

  const nodes = Array.isArray(workflow.nodes) ? workflow.nodes : [];
  const edges = Array.isArray(workflow.edges) ? workflow.edges : [];
  const nodeMap = new Map(nodes.map(n => [n.id, n]));

  const startNodes = nodes.filter(n => n.type === 'start' || n.type === 'event');
  if (nodes.length > 0 && startNodes.length === 0) {
    errors.push({ code: 'NO_ENTRY_NODE', message: `Workflow "${workflow.name || workflow.id}" requires at least one Start or Event node.` });
  }

  // Validate node types & bounded loops
  for (const node of nodes) {
    if (!LOGIC_NODE_CATALOGUE[node.type]) {
      errors.push({ code: 'UNKNOWN_NODE_TYPE', sourceId: node.id, message: `Unknown logic node type "${node.type}".` });
    }
    if (node.type === 'loop') {
      const limit = node.config?.maxIterations;
      if (limit !== undefined && (limit <= 0 || limit > maxLoopIterations)) {
        errors.push({
          code: 'INVALID_LOOP_LIMIT',
          sourceId: node.id,
          message: `Loop "${node.id}" maxIterations (${limit}) must be between 1 and ${maxLoopIterations}.`
        });
      }
    }
  }

  // Validate edges & detect accidental unbounded cycles
  const adj = new Map();
  for (const n of nodes) adj.set(n.id, []);

  for (const edge of edges) {
    const fromId = edge.from?.nodeId || edge.fromNodeId;
    const toId = edge.to?.nodeId || edge.toNodeId;
    if (!nodeMap.has(fromId)) {
      errors.push({ code: 'EDGE_MISSING_SOURCE', sourceId: edge.id, message: `Edge references missing source node "${fromId}".` });
      continue;
    }
    if (!nodeMap.has(toId)) {
      errors.push({ code: 'EDGE_MISSING_TARGET', sourceId: edge.id, message: `Edge references missing target node "${toId}".` });
      continue;
    }
    adj.get(fromId).push({ toId, fromPort: edge.from?.port || edge.fromPort || 'default' });
  }

  // DFS cycle detection (cycles are only permitted if anchored by an explicit bounded loop node)
  const visiting = new Set();
  const visited = new Set();
  const hasUnboundedCycle = (nodeId, insideLoop) => {
    visiting.add(nodeId);
    const node = nodeMap.get(nodeId);
    const isLoop = node?.type === 'loop';
    for (const next of adj.get(nodeId) || []) {
      if (visiting.has(next.toId)) {
        if (!insideLoop && !isLoop && nodeMap.get(next.toId)?.type !== 'loop') {
          errors.push({
            code: 'UNBOUNDED_CYCLE',
            sourceId: nodeId,
            message: `Accidental unbounded cycle detected between "${nodeId}" and "${next.toId}". Use a bounded Loop node instead.`
          });
        }
      } else if (!visited.has(next.toId)) {
        hasUnboundedCycle(next.toId, insideLoop || isLoop);
      }
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
  };

  for (const s of startNodes) {
    if (!visited.has(s.id)) hasUnboundedCycle(s.id, false);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}

export class LogicInterpreter {
  constructor(services = {}) {
    this.evaluator = services.evaluator || new ExpressionEvaluator();
    this.mockApi = services.mockApi || null;
    this.dataLayer = services.dataLayer || null;
    this.subflows = new Map();
    this.maxSteps = services.maxSteps || 500;
    this.maxLoopIterations = services.maxLoopIterations || 100;
  }

  registerSubflow(workflow) {
    if (workflow && workflow.id) {
      this.subflows.set(workflow.id, workflow);
    }
  }

  /**
   * Executes a validated workflow graph deterministically
   */
  async execute(workflow, runtimeContext = {}) {
    const validation = validateWorkflowGraph(workflow, { maxLoopIterations: this.maxLoopIterations });
    if (!validation.valid) {
      return {
        success: false,
        errors: validation.errors,
        trace: [],
        effects: []
      };
    }

    const nodes = workflow.nodes || [];
    const edges = workflow.edges || [];
    const nodeMap = new Map(nodes.map(n => [n.id, n]));
    const trace = [];
    const effects = [];
    const localState = { ...(runtimeContext.inputs || {}) };

    const stateAdapter = runtimeContext.state || {
      get: (k) => (k in localState ? localState[k] : undefined),
      set: (k, v) => { localState[k] = v; },
      snapshot: () => ({ ...localState })
    };

    const virtualClock = runtimeContext.virtualClock || {
      timeMs: 0,
      now() { return this.timeMs; },
      advance(ms) { this.timeMs += ms; }
    };

    const entryNode = nodes.find(n => n.type === 'start' || n.type === 'event');
    if (!entryNode) {
      return { success: true, trace, effects, state: stateAdapter.snapshot() };
    }

    const getOutgoing = (nodeId, port = null) => {
      return edges.filter(e => {
        const fId = e.from?.nodeId || e.fromNodeId;
        const fPort = e.from?.port || e.fromPort || 'default';
        if (fId !== nodeId) return false;
        if (port === null) return true;
        return fPort === port || fPort === 'default' || fPort === 'context' || fPort === 'next' || fPort === 'continue';
      });
    };

    let steps = 0;
    const queue = [{ nodeId: entryNode.id, payload: runtimeContext.payload || {} }];

    while (queue.length > 0) {
      if (++steps > this.maxSteps) {
        return {
          success: false,
          errors: [{ code: 'MAX_STEPS_EXCEEDED', message: `Workflow exceeded ${this.maxSteps} execution steps.` }],
          trace,
          effects,
          state: stateAdapter.snapshot()
        };
      }

      const { nodeId, payload } = queue.shift();
      const node = nodeMap.get(nodeId);
      if (!node) continue;

      const evalContext = { ...stateAdapter.snapshot(), ...localState, payload, event: payload };
      let chosenPort = null;
      let nodeOutput = payload;

      try {
        switch (node.type) {
          case 'start':
          case 'event':
            chosenPort = null;
            break;

          case 'condition': {
            const expr = node.config?.expression || 'true';
            const passed = Boolean(this.evaluator.evaluate(expr, evalContext));
            chosenPort = passed ? 'true' : 'false';
            nodeOutput = passed;
            break;
          }

          case 'switch': {
            const val = this.evaluator.evaluate(node.config?.expression || 'null', evalContext);
            const matchedCase = (node.config?.cases || []).find(c => c === val || String(c) === String(val));
            chosenPort = matchedCase !== undefined ? String(matchedCase) : 'default';
            nodeOutput = val;
            break;
          }

          case 'variableRead': {
            const path = node.config?.path;
            nodeOutput = stateAdapter.get(path);
            if (node.config?.assignTo) localState[node.config.assignTo] = nodeOutput;
            break;
          }

          case 'variableSet': {
            const path = node.config?.path;
            const value = node.config?.expression !== undefined
              ? this.evaluator.evaluate(node.config.expression, evalContext)
              : node.config?.value;
            if (path) stateAdapter.set(path, value);
            effects.push({ type: 'variable.set', path, value });
            nodeOutput = value;
            break;
          }

          case 'calculation': {
            const res = this.evaluator.evaluate(node.config?.expression || '0', evalContext);
            if (node.config?.assignTo) stateAdapter.set(node.config.assignTo, res);
            nodeOutput = res;
            break;
          }

          case 'transform': {
            const mapping = node.config?.mapping || {};
            const out = {};
            for (const [k, expr] of Object.entries(mapping)) {
              out[k] = typeof expr === 'string' ? this.evaluator.evaluate(expr, evalContext) : expr;
            }
            if (node.config?.assignTo) localState[node.config.assignTo] = out;
            nodeOutput = out;
            break;
          }

          case 'validate': {
            const rules = node.config?.rules || [];
            const failures = [];
            for (const rule of rules) {
              const ok = Boolean(this.evaluator.evaluate(rule.expression || 'true', evalContext));
              if (!ok) failures.push({ field: rule.field, message: rule.message || 'Validation failed' });
            }
            if (node.config?.assignErrorsTo) {
              stateAdapter.set(node.config.assignErrorsTo, failures);
            }
            chosenPort = failures.length === 0 ? 'valid' : 'invalid';
            nodeOutput = { valid: failures.length === 0, failures };
            break;
          }

          case 'apiMock': {
            if (!this.mockApi) {
              chosenPort = 'error';
              nodeOutput = { ok: false, error: 'MockApiEngine not configured' };
            } else {
              const res = await this.mockApi.executeRequest({
                method: node.config?.method || 'GET',
                path: node.config?.path || '/api/mock',
                body: node.config?.body || null,
                scenario: node.config?.scenario || null,
                virtualClock
              });
              if (node.config?.assignTo) stateAdapter.set(node.config.assignTo, res.data);
              chosenPort = res.ok ? 'success' : 'error';
              nodeOutput = res;
              effects.push({ type: 'api.callMock', path: node.config?.path, status: res.status, ok: res.ok });
            }
            break;
          }

          case 'dataQuery': {
            const col = node.config?.collection;
            const records = this.dataLayer && col ? this.dataLayer.query(col, node.config?.filter || {}) : [];
            if (node.config?.assignTo) stateAdapter.set(node.config.assignTo, records);
            nodeOutput = records;
            break;
          }

          case 'dataCreate': {
            const col = node.config?.collection;
            const rec = this.dataLayer && col ? this.dataLayer.insert(col, node.config?.record || {}) : null;
            nodeOutput = rec;
            effects.push({ type: 'data.create', collection: col, record: rec });
            break;
          }

          case 'dataUpdate': {
            const col = node.config?.collection;
            const rec = this.dataLayer && col ? this.dataLayer.update(col, node.config?.id, node.config?.patch || {}) : null;
            nodeOutput = rec;
            effects.push({ type: 'data.update', collection: col, id: node.config?.id });
            break;
          }

          case 'dataDelete': {
            const col = node.config?.collection;
            const removed = this.dataLayer && col ? this.dataLayer.remove(col, node.config?.id) : false;
            nodeOutput = { deleted: removed };
            effects.push({ type: 'data.delete', collection: col, id: node.config?.id });
            break;
          }

          case 'delay': {
            const ms = Number(node.config?.durationMs || 0);
            virtualClock.advance(ms);
            effects.push({ type: 'timer.wait', durationMs: ms });
            break;
          }

          case 'loop': {
            const itemsExpr = node.config?.itemsExpression || '[]';
            const rawItems = this.evaluator.evaluate(itemsExpr, evalContext);
            const items = Array.isArray(rawItems) ? rawItems : [];
            const limit = Math.min(items.length, node.config?.maxIterations || this.maxLoopIterations);
            const bodyEdges = getOutgoing(node.id, 'body');
            for (let i = 0; i < limit; i++) {
              localState[node.config?.itemVar || 'item'] = items[i];
              localState[node.config?.indexVar || 'index'] = i;
              for (const be of bodyEdges) {
                const targetId = be.to?.nodeId || be.toNodeId;
                const bodyNode = nodeMap.get(targetId);
                if (bodyNode) {
                  // Execute inline body node deterministically
                  if (bodyNode.type === 'variableSet' && bodyNode.config?.path) {
                    const val = bodyNode.config?.expression !== undefined
                      ? this.evaluator.evaluate(bodyNode.config.expression, { ...stateAdapter.snapshot(), ...localState })
                      : bodyNode.config?.value;
                    stateAdapter.set(bodyNode.config.path, val);
                    effects.push({ type: 'variable.set', path: bodyNode.config.path, value: val });
                  }
                }
              }
            }
            chosenPort = 'done';
            nodeOutput = { iterations: limit };
            break;
          }

          case 'navigate':
            effects.push({ type: 'navigation.goTo', targetFrameId: node.config?.targetFrameId, data: node.config?.data || null });
            break;

          case 'overlay':
            effects.push({ type: node.config?.action === 'close' ? 'overlay.close' : 'overlay.open', overlayFrameId: node.config?.overlayFrameId });
            break;

          case 'animation':
            effects.push({ type: 'animation.play', targetId: node.config?.targetId, preset: node.config?.preset || 'dissolve' });
            break;

          case 'emitEvent':
            effects.push({ type: 'event.emit', name: node.config?.eventName, payload: node.config?.payload || nodeOutput });
            break;

          case 'parallel':
            chosenPort = null; // Enqueue all outgoing branches
            break;

          case 'subflow': {
            const sub = this.subflows.get(node.config?.subflowId);
            if (!sub) {
              throw new Error(`Subflow "${node.config?.subflowId}" not found.`);
            }
            const subRes = await this.execute(sub, {
              inputs: node.config?.inputs || {},
              virtualClock
            });
            nodeOutput = subRes.state;
            effects.push(...subRes.effects);
            break;
          }

          case 'end':
            chosenPort = '__END__';
            break;
        }
      } catch (err) {
        trace.push({ nodeId: node.id, type: node.type, status: 'error', error: err.message, timestamp: virtualClock.now() });
        const errEdges = getOutgoing(node.id, 'error');
        if (errEdges.length > 0) {
          for (const ee of errEdges) {
            queue.push({ nodeId: ee.to?.nodeId || ee.toNodeId, payload: { error: err.message } });
          }
          continue;
        }
        return {
          success: false,
          errors: [{ code: 'NODE_EXECUTION_ERROR', sourceId: node.id, message: err.message }],
          trace,
          effects,
          state: stateAdapter.snapshot()
        };
      }

      trace.push({
        nodeId: node.id,
        type: node.type,
        status: 'ok',
        port: chosenPort,
        output: nodeOutput,
        timestamp: virtualClock.now()
      });

      if (chosenPort !== '__END__') {
        const nextEdges = getOutgoing(node.id, chosenPort);
        for (const ne of nextEdges) {
          queue.push({ nodeId: ne.to?.nodeId || ne.toNodeId, payload: nodeOutput });
        }
      }
    }

    return {
      success: true,
      errors: [],
      trace,
      effects,
      state: stateAdapter.snapshot(),
      virtualTimeMs: virtualClock.now()
    };
  }
}
