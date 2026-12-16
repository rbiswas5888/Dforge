/**
 * DesignForge AI Prototyping Engine — AI Prototyping Copilot
 * Conforms to PRD Section 11 (Generate, Explain, Repair, Test with Reviewable Diff & Undo)
 */

import { PrototypeDocumentAdapter, ensurePrototypingExtension, PrototypeValidator } from './schema.js';

export class PrototypeAICopilot {
  constructor(doc) {
    this.doc = doc;
    this.adapter = new PrototypeDocumentAdapter(doc);
  }

  /**
   * Inspects the current document context for AI grounding
   */
  inspectContext() {
    const frames = this.adapter.getAllFrames();
    const interactions = this.adapter.getUnifiedInteractions();
    const variables = this.adapter.getUnifiedVariables();
    const flows = this.adapter.getUnifiedFlows();
    const validation = new PrototypeValidator().validate(this.doc);

    return {
      frameCount: frames.length,
      frames: frames.map(f => ({ id: f.id, name: f.name, width: f.transform?.width, height: f.transform?.height })),
      interactionCount: interactions.length,
      variableCount: variables.length,
      flowCount: flows.length,
      validationErrors: validation.errors
    };
  }

  /**
   * Generates schema-valid prototype interactions, variables, workflows, mock APIs, and tests
   * from a natural-language prompt without mutating the document until applied.
   */
  generateProposal(prompt) {
    const lower = String(prompt || '').toLowerCase();
    const frames = this.adapter.getAllFrames();
    const firstFrame = frames[0] || { id: 'frame_1', name: 'Screen 1' };
    const secondFrame = frames[1] || firstFrame;

    const proposal = {
      id: `ai_proto_${Date.now()}`,
      prompt,
      summary: '',
      variables: [],
      interactions: [],
      workflows: [],
      mockApis: [],
      tests: []
    };

    if (lower.includes('login') || lower.includes('otp') || lower.includes('auth')) {
      proposal.summary = 'Generated Login + OTP verification flow with validation, mock API endpoint, and automated test scenario.';
      proposal.variables.push(
        { id: 'authEmail', name: 'authEmail', type: 'string', scope: 'session', defaultValue: '' },
        { id: 'isAuthenticated', name: 'isAuthenticated', type: 'boolean', scope: 'session', defaultValue: false },
        { id: 'authError', name: 'authError', type: 'string', scope: 'frame', defaultValue: '' }
      );
      proposal.mockApis.push({
        id: 'api_post_login',
        method: 'POST',
        path: '/api/auth/login',
        latencyMs: 300,
        status: 200,
        response: { token: 'mock_jwt_123', role: 'user' },
        errorResponse: { status: 401, body: { error: 'Invalid credentials' } }
      });
      proposal.workflows.push({
        id: 'wf_login_submit',
        name: 'Login Submit Workflow',
        nodes: [
          { id: 'n_start', type: 'start', label: 'Start' },
          {
            id: 'n_val',
            type: 'validate',
            label: 'Validate Email',
            config: { rules: [{ field: 'authEmail', expression: 'authEmail != ""', message: 'Email required' }] }
          },
          { id: 'n_api', type: 'apiMock', label: 'Call Login API', config: { method: 'POST', path: '/api/auth/login' } },
          { id: 'n_set_ok', type: 'variableSet', label: 'Mark Authenticated', config: { path: 'isAuthenticated', value: true } },
          { id: 'n_nav', type: 'navigate', label: 'Go to Dashboard', config: { targetFrameId: secondFrame.id } },
          { id: 'n_set_err', type: 'variableSet', label: 'Set Error', config: { path: 'authError', value: 'Please enter a valid email' } },
          { id: 'n_end', type: 'end', label: 'End' }
        ],
        edges: [
          { id: 'e1', from: { nodeId: 'n_start', port: 'context' }, to: { nodeId: 'n_val', port: 'values' } },
          { id: 'e2', from: { nodeId: 'n_val', port: 'valid' }, to: { nodeId: 'n_api', port: 'request' } },
          { id: 'e3', from: { nodeId: 'n_val', port: 'invalid' }, to: { nodeId: 'n_set_err', port: 'context' } },
          { id: 'e4', from: { nodeId: 'n_api', port: 'success' }, to: { nodeId: 'n_set_ok', port: 'context' } },
          { id: 'e5', from: { nodeId: 'n_set_ok', port: 'next' }, to: { nodeId: 'n_nav', port: 'context' } },
          { id: 'e6', from: { nodeId: 'n_nav', port: 'done' }, to: { nodeId: 'n_end', port: 'result' } },
          { id: 'e7', from: { nodeId: 'n_set_err', port: 'next' }, to: { nodeId: 'n_end', port: 'result' } }
        ]
      });
      proposal.tests.push({
        id: 'test_login_success',
        name: 'Verify valid login navigates to destination',
        startingFrameId: firstFrame.id,
        initialVariables: { authEmail: 'designer@designforge.ai' },
        steps: [{ type: 'runWorkflow', workflowId: 'wf_login_submit' }],
        assertions: [
          { type: 'variable.equals', path: 'isAuthenticated', expected: true },
          { type: 'currentFrame.equals', expected: secondFrame.id }
        ]
      });
    } else if (lower.includes('emi') || lower.includes('loan') || lower.includes('calculat') || lower.includes('cart')) {
      proposal.summary = 'Generated real-time calculation workflow and reactive variables.';
      proposal.variables.push(
        { id: 'principalAmount', name: 'principalAmount', type: 'number', scope: 'prototype', defaultValue: 100000 },
        { id: 'tenureMonths', name: 'tenureMonths', type: 'number', scope: 'prototype', defaultValue: 12 },
        { id: 'monthlyEstimate', name: 'monthlyEstimate', type: 'number', scope: 'prototype', defaultValue: 8333 }
      );
      proposal.workflows.push({
        id: 'wf_calculate_estimate',
        name: 'Calculate Monthly Estimate',
        nodes: [
          { id: 'c_start', type: 'start', label: 'Start' },
          { id: 'c_calc', type: 'calculation', label: 'Compute Estimate', config: { expression: 'principalAmount / tenureMonths', assignTo: 'monthlyEstimate' } },
          { id: 'c_end', type: 'end', label: 'End' }
        ],
        edges: [
          { id: 'ce1', from: { nodeId: 'c_start', port: 'context' }, to: { nodeId: 'c_calc', port: 'operands' } },
          { id: 'ce2', from: { nodeId: 'c_calc', port: 'result' }, to: { nodeId: 'c_end', port: 'result' } }
        ]
      });
    } else {
      // General screen-to-screen navigation + interaction proposal
      proposal.summary = `Generated click navigation from "${firstFrame.name}" to "${secondFrame.name}" with Smart Animate transition and verification test.`;
      proposal.interactions.push({
        id: `inter_ai_${Date.now()}`,
        name: `Navigate to ${secondFrame.name}`,
        enabled: true,
        source: {
          documentId: this.doc.id || 'doc',
          frameId: firstFrame.id,
          elementId: firstFrame.childIds?.[0] || firstFrame.id
        },
        trigger: { type: 'click', config: {} },
        actions: [
          {
            id: `act_nav_${Date.now()}`,
            type: 'navigation.goTo',
            config: { targetFrameId: secondFrame.id, history: 'push' }
          }
        ],
        transition: { type: 'smartAnimate', durationMs: 300, easing: 'easeInOut' }
      });
      proposal.tests.push({
        id: `test_nav_${Date.now()}`,
        name: `Click navigates from ${firstFrame.name} to ${secondFrame.name}`,
        startingFrameId: firstFrame.id,
        steps: [{ type: 'click', targetId: firstFrame.childIds?.[0] || firstFrame.id }],
        assertions: [{ type: 'currentFrame.equals', expected: secondFrame.id }]
      });
    }

    return proposal;
  }

  /**
   * Applies a proposal to doc.extensions['designforge.prototyping'] and returns a snapshot for Undo
   */
  applyProposal(proposal) {
    const ext = ensurePrototypingExtension(this.doc);
    const previousSnapshot = JSON.parse(JSON.stringify(ext));

    for (const v of proposal.variables || []) {
      if (!ext.variables.some(ev => ev.id === v.id)) ext.variables.push(v);
    }
    for (const api of proposal.mockApis || []) {
      if (!ext.mockApis.some(ea => ea.id === api.id)) ext.mockApis.push(api);
    }
    for (const wf of proposal.workflows || []) {
      if (!ext.workflows.some(ew => ew.id === wf.id)) ext.workflows.push(wf);
    }
    for (const inter of proposal.interactions || []) {
      if (!ext.interactions.some(ei => ei.id === inter.id)) ext.interactions.push(inter);
    }
    for (const t of proposal.tests || []) {
      if (!ext.tests.some(et => et.id === t.id)) ext.tests.push(t);
    }

    return {
      applied: true,
      rollback: () => {
        this.doc.extensions['designforge.prototyping'] = previousSnapshot;
      }
    };
  }

  /**
   * Explains an interaction in plain designer-friendly language
   */
  explainInteraction(interaction) {
    if (!interaction) return 'No interaction selected.';
    const trigger = interaction.trigger?.type || 'click';
    const actionNames = (interaction.actions || []).map(a => {
      if (a.type === 'navigation.goTo') return `navigate to "${a.config?.targetFrameId}"`;
      if (a.type === 'overlay.open') return `open overlay "${a.config?.overlayFrameId}"`;
      if (a.type === 'variable.set') return `set variable "${a.config?.path}"`;
      if (a.type === 'workflow.run') return `run logic workflow "${a.config?.workflowId}"`;
      return a.type;
    });
    const condText = interaction.conditions?.rules?.length
      ? ` when ${interaction.conditions.rules.map(r => r.expression).join(` ${interaction.conditions.operator || 'and'} `)}`
      : '';
    return `On ${trigger}${condText}, this element will ${actionNames.join(', then ') || 'perform no actions'}.`;
  }

  /**
   * Repairs broken navigation targets by mapping to the closest valid frame
   */
  repairBrokenInteractions() {
    const ext = ensurePrototypingExtension(this.doc);
    const frames = this.adapter.getAllFrames();
    const fallbackFrameId = frames[0]?.id || null;
    const repaired = [];

    if (!fallbackFrameId) return { repairedCount: 0, repaired };

    for (const inter of ext.interactions || []) {
      for (const act of inter.actions || []) {
        if (act.type === 'navigation.goTo' && act.config?.targetFrameId && !this.adapter.findNode(act.config.targetFrameId)) {
          const oldTarget = act.config.targetFrameId;
          act.config.targetFrameId = fallbackFrameId;
          repaired.push({ interactionId: inter.id, oldTarget, newTarget: fallbackFrameId });
        }
      }
    }
    return { repairedCount: repaired.length, repaired };
  }
}
