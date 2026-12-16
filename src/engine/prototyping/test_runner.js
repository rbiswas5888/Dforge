/**
 * DesignForge AI Prototyping Engine — Scenario Test Runner & Assertion Engine
 * Conforms to PRD Section 9.5, 10.2, 12
 */

import { PrototypeDocumentAdapter, PrototypeValidator } from './schema.js';
import { MockApiEngine } from './mock_api.js';
import { LogicInterpreter } from './logic_builder.js';

export class PrototypeTestRunner {
  constructor(prototypeEngine) {
    this.engine = prototypeEngine;
  }

  /**
   * Executes a single declarative test scenario in an isolated, deterministic run
   */
  async runScenario(scenario) {
    const startTime = Date.now();
    const adapter = new PrototypeDocumentAdapter(this.engine.doc);
    const ext = adapter.getExtension(false);

    // 1. Reset runtime state deterministically
    this.engine.initVariables();
    this.engine.navigationHistory = [];
    this.engine.overlays = [];
    this.engine.activeOverlays = [];
    this.engine.virtualTimeMs = 0;

    const mockApi = new MockApiEngine(this.engine.dataLayer);
    if (ext?.mockApis?.length) {
      mockApi.loadEndpoints(ext.mockApis);
    }

    const interpreter = new LogicInterpreter({
      evaluator: this.engine.evaluator,
      mockApi,
      dataLayer: this.engine.dataLayer
    });
    for (const wf of ext?.workflows || []) {
      interpreter.registerSubflow(wf);
    }

    // Seed mockData collections if present
    if (ext?.mockData?.length && this.engine.dataLayer) {
      for (const col of ext.mockData) {
        if (col.name && Array.isArray(col.records)) {
          this.engine.dataLayer.createCollection?.(col.name, col.records);
        }
      }
    }

    // Apply initial scenario variables
    if (scenario.initialVariables && typeof scenario.initialVariables === 'object') {
      for (const [k, v] of Object.entries(scenario.initialVariables)) {
        this.engine.setVariable(k, v);
      }
    }

    // Start flow or initial frame
    if (scenario.startingFrameId) {
      this.engine.navigateToFrame?.(scenario.startingFrameId);
      this.engine.currentFrameId = scenario.startingFrameId;
    } else if (this.engine.startFlow) {
      this.engine.startFlow(scenario.flowId || null);
    }

    const stepTrace = [];
    const errors = [];

    // 2. Execute test steps
    for (let i = 0; i < (scenario.steps || []).length; i++) {
      const step = scenario.steps[i];
      try {
        if (step.type === 'click' || step.type === 'trigger') {
          const triggerType = step.trigger || 'click';
          const targetId = step.targetId || step.elementId;
          // Dispatch legacy node interaction if present
          if (typeof this.engine.triggerNode === 'function') {
            await this.engine.triggerNode(targetId, triggerType, step.payload || {});
          }
          // Also evaluate canonical interactions from extension
          const matching = adapter.getUnifiedInteractions().filter(
            inter => inter.enabled !== false &&
              inter.source?.elementId === targetId &&
              inter.trigger?.type === triggerType
          );
          for (const inter of matching) {
            await this.executeCanonicalInteraction(inter, interpreter, mockApi);
          }
          stepTrace.push({ stepIndex: i, type: step.type, targetId, status: 'ok', frameId: this.engine.currentFrameId });
        } else if (step.type === 'setVariable') {
          this.engine.setVariable(step.name, step.value);
          stepTrace.push({ stepIndex: i, type: 'setVariable', name: step.name, value: step.value, status: 'ok' });
        } else if (step.type === 'wait') {
          const ms = Number(step.durationMs || 0);
          this.engine.stepVirtualClock?.(ms);
          stepTrace.push({ stepIndex: i, type: 'wait', durationMs: ms, status: 'ok' });
        } else if (step.type === 'apiScenario') {
          mockApi.setScenarioOverride(step.endpoint, step.scenario);
          stepTrace.push({ stepIndex: i, type: 'apiScenario', endpoint: step.endpoint, scenario: step.scenario, status: 'ok' });
        } else if (step.type === 'runWorkflow') {
          const wf = (ext?.workflows || []).find(w => w.id === step.workflowId);
          if (!wf) throw new Error(`Workflow "${step.workflowId}" not found.`);
          const wfRes = await this.runWorkflowWithEngine(wf, interpreter, step.inputs || {});
          if (!wfRes.success) {
            throw new Error(wfRes.errors?.map(e => e.message).join('; ') || 'Workflow failed');
          }
          stepTrace.push({ stepIndex: i, type: 'runWorkflow', workflowId: step.workflowId, status: 'ok' });
        }
      } catch (err) {
        errors.push({ stepIndex: i, message: err.message });
        stepTrace.push({ stepIndex: i, type: step.type, status: 'error', error: err.message });
      }
    }

    // 3. Evaluate assertions
    const assertionResults = [];
    for (const assertion of scenario.assertions || []) {
      const res = this.evaluateAssertion(assertion, { mockApi, doc: this.engine.doc });
      assertionResults.push(res);
    }

    const allAssertionsPassed = assertionResults.every(a => a.passed);
    const passed = errors.length === 0 && allAssertionsPassed;

    return {
      scenarioId: scenario.id || `test_${Date.now()}`,
      name: scenario.name || 'Unnamed Scenario',
      passed,
      durationMs: Date.now() - startTime,
      virtualTimeMs: this.engine.virtualTimeMs || 0,
      stepsExecuted: stepTrace.length,
      stepTrace,
      assertions: assertionResults,
      errors
    };
  }

  unwrapVariableValue(raw) {
    if (raw && typeof raw === 'object' && 'value' in raw && ('id' in raw || 'name' in raw)) {
      return raw.value;
    }
    return raw;
  }

  async runWorkflowWithEngine(workflow, interpreter, inputs = {}) {
    const engine = this.engine;
    const res = await interpreter.execute(workflow, {
      inputs,
      state: {
        get: (k) => this.unwrapVariableValue(engine.getVariable(k)),
        set: (k, v) => engine.setVariable(k, v),
        snapshot: () => engine.getVariablesSnapshot()
      },
      virtualClock: {
        now: () => engine.virtualTimeMs || 0,
        advance: (ms) => engine.stepVirtualClock?.(ms)
      }
    });

    for (const eff of res.effects || []) {
      if (eff.type === 'navigation.goTo' && eff.targetFrameId) {
        engine.navigateToFrame?.(eff.targetFrameId);
        engine.currentFrameId = eff.targetFrameId;
      } else if (eff.type === 'overlay.open' && eff.overlayFrameId) {
        engine.openOverlay?.(eff.overlayFrameId);
      } else if (eff.type === 'overlay.close') {
        engine.closeOverlay?.();
      }
    }
    return res;
  }

  async executeCanonicalInteraction(inter, interpreter, mockApi) {
    // Check conditions
    if (inter.conditions?.rules?.length) {
      const ctx = this.engine.getVariablesSnapshot();
      const op = inter.conditions.operator === 'or' ? 'or' : 'and';
      const checks = inter.conditions.rules.map(r => Boolean(this.engine.evaluatePredicate(r.expression, ctx)));
      const passed = op === 'and' ? checks.every(Boolean) : checks.some(Boolean);
      if (!passed) return;
    }

    const ext = new PrototypeDocumentAdapter(this.engine.doc).getExtension(false);

    for (const act of inter.actions || []) {
      switch (act.type) {
        case 'navigation.goTo':
          if (act.config?.targetFrameId) {
            this.engine.navigateToFrame?.(act.config.targetFrameId);
            this.engine.currentFrameId = act.config.targetFrameId;
          }
          break;
        case 'navigation.back':
          this.engine.goBack?.();
          break;
        case 'overlay.open':
          if (act.config?.overlayFrameId) {
            this.engine.openOverlay?.(act.config.overlayFrameId, act.config.overlaySettings || {});
          }
          break;
        case 'overlay.close':
          this.engine.closeOverlay?.();
          break;
        case 'variable.set':
          if (act.config?.path) {
            const val = act.config.expression !== undefined
              ? this.engine.evaluateExpression(act.config.expression)
              : act.config.value;
            this.engine.setVariable(act.config.path, val);
          }
          break;
        case 'workflow.run': {
          const wf = (ext?.workflows || []).find(w => w.id === act.config?.workflowId);
          if (wf) {
            await this.runWorkflowWithEngine(wf, interpreter, act.config?.inputs || {});
          }
          break;
        }
        case 'api.callMock': {
          const res = await mockApi.executeRequest({
            method: act.config?.method || 'GET',
            path: act.config?.path,
            body: act.config?.body,
            scenario: act.config?.scenario
          });
          if (act.config?.assignTo) {
            this.engine.setVariable(act.config.assignTo, res.data);
          }
          break;
        }
      }
    }
  }

  evaluateAssertion(assertion, context = {}) {
    const type = assertion.type;
    let passed = false;
    let actual = null;
    let expected = assertion.expected;

    switch (type) {
      case 'variable.equals':
        actual = this.unwrapVariableValue(this.engine.getVariable(assertion.path));
        passed = actual === expected;
        break;
      case 'currentFrame.equals':
        actual = this.engine.currentFrameId;
        passed = actual === expected;
        break;
      case 'overlay.isOpen':
        actual = (this.engine.overlays?.length || 0) > 0 || (this.engine.activeOverlays?.length || 0) > 0;
        passed = actual === Boolean(expected !== undefined ? expected : true);
        break;
      case 'api.called':
        actual = context.mockApi?.callHistory.some(c => c.path === assertion.path) || false;
        passed = actual === Boolean(expected !== undefined ? expected : true);
        break;
      case 'noBrokenLinks': {
        const val = new PrototypeValidator().validate(context.doc);
        actual = val.errors.filter(e => e.code === 'BROKEN_DESTINATION' || e.code === 'BROKEN_OVERLAY').length;
        expected = 0;
        passed = actual === 0;
        break;
      }
      default:
        actual = 'unsupported_assertion';
        passed = false;
    }

    return {
      type,
      path: assertion.path || null,
      expected,
      actual,
      passed,
      message: passed ? 'Passed' : `Expected ${expected}, got ${actual}`
    };
  }

  /**
   * Runs all tests registered in doc.extensions['designforge.prototyping'].tests
   */
  async runAll() {
    const adapter = new PrototypeDocumentAdapter(this.engine.doc);
    const ext = adapter.getExtension(false);
    const tests = ext?.tests || [];
    const results = [];
    for (const t of tests) {
      results.push(await this.runScenario(t));
    }
    const passedCount = results.filter(r => r.passed).length;
    return {
      total: results.length,
      passedCount,
      failedCount: results.length - passedCount,
      allPassed: passedCount === results.length,
      results
    };
  }
}
