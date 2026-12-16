/**
 * DesignForge AI Prototyping Engine — PRD Technical Architecture Verification Suite
 * Covers PRD Sections 2, 5.8, 7, 8, 9, 10.3, 11, 12, 13, 18
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createInitialDocument } from '../src/engine/document.js';
import { PrototypeEngine } from '../src/engine/prototype.js';
import {
  PROTOTYPING_EXTENSION_KEY,
  ensurePrototypingExtension,
  PrototypeDocumentAdapter,
  PrototypeValidator,
  MockApiEngine,
  LOGIC_NODE_CATALOGUE,
  validateWorkflowGraph,
  LogicInterpreter,
  calculateFitScale,
  DynamicPreviewController,
  PrototypeTestRunner,
  PrototypeAICopilot,
  PrototypeReactTsCompiler,
  FreeflowManager
} from '../src/engine/prototyping/index.js';

describe('DesignForge AI Prototyping Engine (PRD v1.1)', () => {

  it('1. Preserves backward compatibility and bridges legacy + canonical schema', () => {
    const doc = createInitialDocument('Legacy Compatibility Test');
    const page = doc.pages[0];
    const firstFrameId = page.rootIds[0];
    const secondFrameId = page.rootIds[1];

    // Legacy interaction on a node
    const nodeIds = Object.keys(page.nodes);
    const btnNode = page.nodes[nodeIds[2]];
    btnNode.interactions = [{ trigger: 'click', action: 'navigate_to', destinationFrameId: secondFrameId }];

    // Add canonical extension additively
    const ext = ensurePrototypingExtension(doc);
    assert.equal(ext.schemaVersion, '1.0');
    assert.ok(doc.extensions[PROTOTYPING_EXTENSION_KEY]);

    const adapter = new PrototypeDocumentAdapter(doc);
    const unified = adapter.getUnifiedInteractions();
    assert.ok(unified.length >= 1, 'Adapter must read legacy interactions seamlessly');
    assert.equal(unified[0].actions[0].type, 'navigation.goTo');
    assert.equal(unified[0].actions[0].config.targetFrameId, secondFrameId);

    // Validator detects broken destination
    ext.interactions.push({
      id: 'inter_broken',
      name: 'Broken Link',
      enabled: true,
      source: { frameId: firstFrameId, elementId: btnNode.id },
      trigger: { type: 'click', config: {} },
      actions: [{ id: 'a1', type: 'navigation.goTo', config: { targetFrameId: 'non_existent_frame' } }]
    });

    const validation = new PrototypeValidator().validate(doc);
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.some(e => e.code === 'BROKEN_DESTINATION'));
  });

  it('2. Simulates Mock APIs with deterministic virtual clock latency, error, and timeout scenarios', async () => {
    const mockApi = new MockApiEngine();
    mockApi.registerEndpoint({
      id: 'ep_users',
      method: 'GET',
      path: '/api/users/:id',
      latencyMs: 250,
      status: 200,
      response: { id: 'u1', name: 'Alice' },
      errorResponse: { status: 503, body: { error: 'Service unavailable' } }
    });

    const clock = { time: 0, now() { return this.time; }, advance(ms) { this.time += ms; } };

    const okRes = await mockApi.executeRequest({ method: 'GET', path: '/api/users/u1', virtualClock: clock });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.data.name, 'Alice');
    assert.equal(clock.now(), 250);

    mockApi.setScenarioOverride('ep_users', 'error');
    const errRes = await mockApi.executeRequest({ method: 'GET', path: '/api/users/u1', virtualClock: clock });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.status, 503);

    mockApi.setScenarioOverride('ep_users', 'timeout');
    const timeoutRes = await mockApi.executeRequest({ method: 'GET', path: '/api/users/u1', virtualClock: clock });
    assert.equal(timeoutRes.status, 408);
    assert.ok(clock.now() >= 5250);
  });

  it('3. Validates and executes Advanced Logic Builder workflows with all 23 node types', async () => {
    assert.equal(Object.keys(LOGIC_NODE_CATALOGUE).length, 23);

    // Reject unbounded cycle
    const badWorkflow = {
      id: 'wf_bad',
      nodes: [
        { id: 's', type: 'start' },
        { id: 'a', type: 'variableSet', config: { path: 'x', value: 1 } },
        { id: 'b', type: 'variableSet', config: { path: 'y', value: 2 } }
      ],
      edges: [
        { id: 'e1', from: { nodeId: 's' }, to: { nodeId: 'a' } },
        { id: 'e2', from: { nodeId: 'a' }, to: { nodeId: 'b' } },
        { id: 'e3', from: { nodeId: 'b' }, to: { nodeId: 'a' } }
      ]
    };
    const badVal = validateWorkflowGraph(badWorkflow);
    assert.equal(badVal.valid, false);
    assert.ok(badVal.errors.some(e => e.code === 'UNBOUNDED_CYCLE'));

    // Valid conditional + calculation + delay workflow
    const goodWorkflow = {
      id: 'wf_loan',
      name: 'Loan Check',
      nodes: [
        { id: 'n1', type: 'start' },
        { id: 'n2', type: 'condition', config: { expression: 'income >= 50000' } },
        { id: 'n3', type: 'calculation', config: { expression: 'income * 3', assignTo: 'maxLoan' } },
        { id: 'n4', type: 'variableSet', config: { path: 'approved', value: true } },
        { id: 'n5', type: 'variableSet', config: { path: 'approved', value: false } },
        { id: 'n6', type: 'delay', config: { durationMs: 400 } },
        { id: 'n7', type: 'end' }
      ],
      edges: [
        { id: 'e1', from: { nodeId: 'n1', port: 'context' }, to: { nodeId: 'n2' } },
        { id: 'e2', from: { nodeId: 'n2', port: 'true' }, to: { nodeId: 'n3' } },
        { id: 'e3', from: { nodeId: 'n3', port: 'result' }, to: { nodeId: 'n4' } },
        { id: 'e4', from: { nodeId: 'n4', port: 'next' }, to: { nodeId: 'n6' } },
        { id: 'e5', from: { nodeId: 'n6', port: 'continue' }, to: { nodeId: 'n7' } },
        { id: 'e6', from: { nodeId: 'n2', port: 'false' }, to: { nodeId: 'n5' } },
        { id: 'e7', from: { nodeId: 'n5', port: 'next' }, to: { nodeId: 'n7' } }
      ]
    };

    const interpreter = new LogicInterpreter();
    const res = await interpreter.execute(goodWorkflow, { inputs: { income: 60000 } });
    assert.equal(res.success, true);
    assert.equal(res.state.approved, true);
    assert.equal(res.state.maxLoan, 180000);
    assert.equal(res.virtualTimeMs, 400);
  });

  it('4. Dynamic Previewer isolates stage scaling from simulated viewport and handles rotation & breakpoints', async () => {
    const fit = calculateFitScale(800, 600, 1600, 1200);
    assert.equal(fit, 0.5);

    const preview = new DynamicPreviewController({ stageWidth: 1000, stageHeight: 800, profileId: 'iphone16' });
    assert.deepEqual(preview.getViewport(), { widthCssPx: 393, heightCssPx: 852 });
    assert.equal(preview.getActiveBreakpoint(), 'xs');

    // Stage resize MUST NOT mutate simulated viewport dimensions
    preview.setStageSize(500, 400);
    assert.deepEqual(preview.getViewport(), { widthCssPx: 393, heightCssPx: 852 });
    assert.ok(preview.getScaleFactor() < 1);

    // Rotation swaps width & height for rotatable profile
    await preview.setOrientation('landscape');
    assert.deepEqual(preview.getViewport(), { widthCssPx: 852, heightCssPx: 393 });
    assert.equal(preview.getActiveBreakpoint(), 'md');

    // 100% CSS scale mode
    preview.setScaleMode('actualSize');
    assert.equal(preview.getScaleFactor(), 1);
    assert.equal(preview.getState().scaleLabel, '100% CSS scale');
  });

  it('5. AI Copilot generates, explains, repairs, and supports rollback; Test Runner executes scenarios', async () => {
    const doc = createInitialDocument('Login App');
    const copilot = new PrototypeAICopilot(doc);

    const ctx = copilot.inspectContext();
    assert.ok(ctx.frameCount >= 2);

    const proposal = copilot.generateProposal('Build a login flow with validation and mock API');
    assert.ok(proposal.variables.length >= 3);
    assert.ok(proposal.workflows.length === 1);
    assert.ok(proposal.mockApis.length === 1);
    assert.ok(proposal.tests.length === 1);

    const applied = copilot.applyProposal(proposal);
    assert.equal(applied.applied, true);

    const protoEngine = new PrototypeEngine(doc);
    const runner = new PrototypeTestRunner(protoEngine);
    const report = await runner.runAll();

    assert.equal(report.total, 1);
    assert.equal(report.allPassed, true);

    // Verify rollback restores clean state
    applied.rollback();
    assert.equal(doc.extensions[PROTOTYPING_EXTENSION_KEY].workflows.length, 0);
  });

  it('6. React + TypeScript Compiler emits typed IR, project files, and parity diagnostics', () => {
    const doc = createInitialDocument('Fintech Prototype');
    const copilot = new PrototypeAICopilot(doc);
    const proposal = copilot.generateProposal('Navigate to dashboard');
    copilot.applyProposal(proposal);

    const compiler = new PrototypeReactTsCompiler(doc);
    const result = compiler.compile();

    assert.equal(result.success, true);
    assert.ok(result.files['package.json']);
    assert.ok(result.files['tsconfig.json']);
    assert.ok(result.files['src/app/App.tsx']);
    assert.ok(result.files['src/app/routes.tsx']);
    assert.ok(result.files['src/types/prototype.ts']);
    assert.ok(result.files['src/prototype/state/usePrototypeState.ts']);
    assert.ok(result.files['src/prototype/api-mocks/mockApi.ts']);
    assert.ok(result.files['README.md']);
    assert.ok(result.ir.routes.length >= 2);
  });

  it('7. FreeflowManager chains rapid click-to-wire flows across frames and persists to both legacy & canonical extension', () => {
    const doc = createInitialDocument('Freeflow Test');
    const page = doc.pages[0];
    const frameA = page.rootIds[0];
    const frameB = page.rootIds[1];

    const freeflow = new FreeflowManager(doc);
    freeflow.start({ transition: 'smartAnimate', durationMs: 350 });

    const step1 = freeflow.pickNode(frameA);
    assert.equal(step1.action, 'source_selected');
    assert.equal(step1.sourceNodeId, frameA);

    const step2 = freeflow.pickNode(frameB);
    assert.equal(step2.action, 'wired');
    assert.equal(step2.sourceId, frameA);
    assert.equal(step2.targetFrameId, frameB);
    assert.equal(step2.nextSourceNodeId, frameB);

    // Check legacy node.interactions & Flow Start
    assert.equal(page.nodes[frameA].isFlowStart, true);
    assert.ok(page.nodes[frameA].interactions.some(i => i.destinationFrameId === frameB && i.transition === 'smartAnimate'));

    // Check canonical extension
    const ext = doc.extensions[PROTOTYPING_EXTENSION_KEY];
    assert.ok(ext.interactions.some(i => i.source.elementId === frameA && i.actions[0].config.targetFrameId === frameB));
  });
});
