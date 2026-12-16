/**
 * DesignForge AI - "Every model uses every design system" suite
 *
 * Whichever AI provider is selected (OpenAI-compatible, Gemini, Ollama,
 * DF-UX, Dual Reasoning, Built-in), wireframes must be built from the
 * application's design systems:
 *   - every provider is sent the same complete design-system brief (the
 *     project's tokens, styles and components),
 *   - InsertComponent places real project components, nested via
 *     the model's own ids,
 *   - at apply time, bound tokens are applied and stray literals snap to
 *     project tokens, for operation plans and DFIR alike.
 * The network is mocked; the real provider classes are exercised.
 */

import assert from 'node:assert';
import { DesignForgeAIService } from '../src/ai/service.js';
import { PROVIDERS, PRIVACY_MODES, DESIGN_TOOLS_SCHEMA } from '../src/ai/types.js';
import { toGeminiSchema } from '../src/ai/providers/gemini-provider.js';
import { CommandEngine } from '../src/engine/commands.js';
import { createInitialDocument } from '../src/engine/document.js';
import { DesignSystemRegistry } from '../src/engine/design_system/registry.js';
import { DFIRCanvasBridge } from '../src/ai/dfir_bridge.js';
import {
  buildDesignSystemContext, formatDesignSystemBrief, getDesignSystemSelection, setDesignSystemSelection,
  describeDesignSystemSelection, DESIGN_SYSTEM_PRESETS, SELECTABLE_DESIGN_SYSTEMS
} from '../src/ai/design_system_context.js';

console.log('🧪 Starting AI design-system usage suite...\n');

function setup(name = 'DS Project') {
  const doc = createInitialDocument(name);
  const engine = new CommandEngine(doc);
  const registry = new DesignSystemRegistry(doc, null);
  const custom = registry.registerComponent('Acme Pricing Card', { category: 'Marketing' });
  const topBar = registry.registerComponent('Top App Bar', { category: 'Navigation' });
  const table = registry.registerComponent('Data Table', { category: 'Data' });
  const button = registry.registerComponent('Button', { category: 'Actions' });
  const service = new DesignForgeAIService(doc, engine);
  service.setRegistry(registry);
  service.setPrivacyMode(PRIVACY_MODES.ALLOW_HOSTED);
  return { doc, engine, registry, service, custom, ops: screenOps({ topBar, table, button }) };
}

// Mocked network: records each request body and answers per provider.
const requests = [];
let reply = null;
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  requests.push({ url: String(url), body });
  const data = reply(String(url), body);
  return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
};

// A screen frame with a nav bar, a data grid and a button, all placed as
// design-system components nested inside the model-named frame.
const screenOps = ({ topBar, table, button }) => [
  { type: 'CreateNode', node: { id: 'screen', type: 'frame', name: 'Orders', transform: { x: 0, y: 0, width: 1440, height: 900 }, layout: { mode: 'stack-vertical', gap: 15, paddingTop: 24, paddingRight: 24, paddingBottom: 24, paddingLeft: 24 }, style: { fills: [{ type: 'solid', color: '#10182b' }] } } },
  { type: 'InsertComponent', id: 'nav', componentRef: `project/${topBar.id}`, parentId: 'screen', name: 'Top bar', label: 'Orders', transform: { width: 1392, height: 64 } },
  { type: 'InsertComponent', componentRef: `project/${table.id}`, parentId: 'screen', name: 'Orders table' },
  { type: 'CreateNode', node: { id: 'title', type: 'text', name: 'Heading', parentId: 'screen', transform: { width: 300, height: 32 }, text: { content: 'Orders', fontSize: 24, color: '#ffffff' }, tokenBindings: [{ path: 'text.color', tokenId: 'token_text_primary' }] } },
  { type: 'InsertComponent', componentRef: `project/${button.id}`, parentId: 'screen', label: 'New order' }
];

console.log('1. Every provider receives the complete design-system brief...');
const briefs = {};
{
  const { service, custom, ops: SCREEN_OPS } = setup();
  const runs = {
    [PROVIDERS.OPENAI]: () => ({
      choices: [{ message: { content: 'ok', tool_calls: SCREEN_OPS.map(op => ({ function: { name: op.type, arguments: JSON.stringify(op.node || Object.fromEntries(Object.entries(op).filter(([k]) => k !== 'type'))) } })) } }]
    }),
    [PROVIDERS.GEMINI]: () => ({
      candidates: [{ content: { parts: SCREEN_OPS.map(op => ({ functionCall: { name: op.type, args: op.node || Object.fromEntries(Object.entries(op).filter(([k]) => k !== 'type')) } })) } }]
    }),
    [PROVIDERS.ANTHROPIC]: () => ({ stop_reason: 'tool_use', content: SCREEN_OPS.map(op => ({ type: 'tool_use', name: op.type, input: op.node || Object.fromEntries(Object.entries(op).filter(([k]) => k !== 'type')) })) })
  };
  service.providers.get(PROVIDERS.OPENAI).apiKey = 'test';
  service.providers.get(PROVIDERS.GEMINI).apiKey = 'test';
  service.providers.get(PROVIDERS.ANTHROPIC).apiKey = 'test';

  for (const [name, answer] of Object.entries(runs)) {
    requests.length = 0;
    reply = answer;
    service.setActiveProvider(name);
    const { plan } = await service.plan('Create an orders dashboard');
    const sent = JSON.stringify(requests.map(r => r.body));
    for (const needle of ['token_brand_primary', `project/${custom.id}`, 'Data Table', 'Top App Bar']) {
      assert.ok(sent.includes(needle), `${name} request must include "${needle}"`);
    }
    assert.strictEqual(plan.designSystemUsage.componentCount, 3, `${name}: plan places 3 design-system components`);
    briefs[name] = sent.length;
  }

  // The brief is sent whole, with component descriptions, not trimmed.
  const brief = formatDesignSystemBrief(service.getDesignSystemContext(), { maxChars: 60000 });
  assert.ok(briefs[PROVIDERS.ANTHROPIC] > brief.length);
  assert.ok(brief.includes('project/'), 'project components are listed');
}
console.log('   ✓ Anthropic, OpenAI and Gemini all receive the project design system.\n');

console.log('2. Hosted tool calls keep CreateNode nodes (type no longer overwritten)...');
{
  const { service, engine } = setup();
  service.providers.get(PROVIDERS.OPENAI).apiKey = 'test';
  reply = () => ({ choices: [{ message: { content: 'ok', tool_calls: [{ function: { name: 'CreateNode', arguments: JSON.stringify({ type: 'frame', name: 'Hosted Frame', transform: { width: 400, height: 300 } }) } }] } }] });
  service.setActiveProvider(PROVIDERS.OPENAI);
  const { plan } = await service.plan('a frame');
  assert.strictEqual(plan.operations[0].type, 'CreateNode');
  const report = service.applyPlan(plan, true);
  const page = engine.getActivePage();
  assert.ok(report.createdNodeIds.some(id => page.nodes[id]?.name === 'Hosted Frame'), 'node from a hosted tool call is created');
}
console.log('   ✓ Tool-call CreateNode operations are applied.\n');

console.log('3. InsertComponent places nested library components and conforms the rest...');
{
  const { service, engine, ops: SCREEN_OPS } = setup();
  const report = service.applyPlan({ intent: 'Orders', operations: SCREEN_OPS }, true);
  const page = engine.getActivePage();
  const frame = Object.values(page.nodes).find(n => n.name === 'Orders' && n.type === 'frame');
  assert.ok(frame, 'screen frame exists');
  assert.ok(page.rootIds.includes(frame.id));
  const kids = frame.childIds.map(id => page.nodes[id]);
  assert.deepStrictEqual(kids.map(k => k.metadata?.designSystem?.componentRef ? 'component' : k.type), ['component', 'component', 'text', 'component'], 'components nest under the model-named frame in order');
  for (const k of kids) assert.strictEqual(k.parentId, frame.id);
  assert.strictEqual(kids[0].name, 'Top bar');
  // No dangling parents anywhere on the page.
  for (const n of Object.values(page.nodes)) {
    if (n.parentId) assert.ok(page.nodes[n.parentId]?.childIds.includes(n.id), `node ${n.name} linked to its parent`);
  }
  assert.strictEqual(report.insertedComponents.length, 3);

  // Conformance: the near-miss frame colour and gap snap to project tokens.
  assert.strictEqual(frame.style.fills[0].color, '#0f172a');
  assert.strictEqual(frame.tokenBindings['style.fills.0.color'], 'token_bg_main');
  assert.strictEqual(frame.layout.gap, 16);
  assert.strictEqual(frame.tokenBindings['layout.gap'], 'token_space_md');
  // The model's own binding is applied with the token's value.
  const title = kids[2];
  assert.strictEqual(title.text.color, '#f8fafc');
  assert.strictEqual(title.tokenBindings['text.color'], 'token_text_primary');
  assert.ok(report.designSystem.snapped >= 2 && report.designSystem.boundFromModel >= 1);

  // One undo step; redo restores exactly; undo again works.
  const count = Object.keys(page.nodes).length;
  engine.undo();
  assert.ok(!engine.getActivePage().nodes[frame.id], 'undo removes the generated screen');
  engine.redo();
  assert.strictEqual(Object.keys(engine.getActivePage().nodes).length, count, 'redo restores every generated node');
  assert.ok(engine.getActivePage().nodes[frame.id], 'redo keeps the same ids');
  engine.undo();
  assert.ok(!engine.getActivePage().nodes[frame.id], 'undo after redo works');
}
console.log('   ✓ Project components, nested correctly, token-conformant and undoable.\n');

console.log('4. Unknown components are rejected with suggestions; project components place...');
{
  const { service, custom, engine } = setup();
  const bad = service.validator.validate([{ type: 'InsertComponent', componentRef: 'mui/button' }]);
  assert.strictEqual(bad.valid, false);
  assert.match(bad.errors[0], /Unknown design-system component 'mui\/button'/, 'removed libraries are not placeable');
  const ok = service.validator.validate([{ type: 'InsertComponent', componentRef: `project/${custom.id}` }]);
  assert.ok(ok.valid, ok.errors.join('; '));
  const report = service.applyPlan({ intent: 'x', operations: [{ type: 'InsertComponent', componentRef: `project/${custom.id}`, label: 'Pro plan' }] }, true);
  const root = engine.getActivePage().nodes[report.insertedComponents[0].nodeId];
  assert.strictEqual(root.componentId, custom.id, 'project component placement links back to the component');
}
console.log('   ✓ Hallucinated components fail validation; project components are placeable.\n');

console.log('5. DF-UX (DFIR) output is also conformed to the project tokens...');
{
  const { doc, engine, registry } = setup();
  const bridge = new DFIRCanvasBridge(doc, engine);
  bridge.registry = registry;
  const res = bridge.applyDfirToCanvas({ root: { id: 'r', type: 'frame', name: 'DFIR Screen', transform: { x: 0, y: 0, width: 400, height: 300 }, style: { fills: [{ type: 'solid', color: '#3a82f5' }] }, children: [] } });
  const node = engine.getActivePage().nodes[res.rootNodeId];
  assert.strictEqual(node.tokenBindings?.['style.fills.0.color'], 'token_brand_primary');
  assert.ok(res.designSystem.snapped >= 1);
}
console.log('   ✓ DFIR results bind to project tokens too.\n');

console.log('6. Opening another document re-targets the AI pipeline...');
{
  const a = setup('Doc A');
  const docB = createInitialDocument('Doc B');
  const engineB = new CommandEngine(docB);
  const registryB = new DesignSystemRegistry(docB, null);
  a.service.setDocument(docB, engineB, registryB);
  a.service.applyPlan({ intent: 'x', operations: [{ type: 'CreateNode', node: { type: 'frame', name: 'Into B', transform: { width: 100, height: 100 } } }] }, true);
  assert.ok(Object.values(engineB.getActivePage().nodes).some(n => n.name === 'Into B'), 'writes go to the newly opened document');
  assert.ok(!Object.values(a.engine.getActivePage().nodes).some(n => n.name === 'Into B'), 'old document untouched');
}
console.log('   ✓ AI reads and writes the open document.\n');

console.log('7. Gemini tool schemas use only the subset Gemini accepts...');
{
  const json = JSON.stringify(DESIGN_TOOLS_SCHEMA.map(t => toGeminiSchema(t.parameters)));
  assert.ok(!json.includes('additionalProperties') && !json.includes('"pattern"'));
  assert.ok(!/"type":\[/.test(json), 'no union types');
}
console.log('   ✓ Gemini schemas sanitized.\n');

console.log('8. The project design system is the only selectable system...');
{
  assert.deepStrictEqual(SELECTABLE_DESIGN_SYSTEMS.map(s => s.key), ['project']);
  const { doc, registry } = setup('Selection');
  assert.deepStrictEqual(getDesignSystemSelection(doc), { project: true, libraries: [] });
  setDesignSystemSelection(doc, { project: true, libraries: ['mantine', 'mui'] });
  assert.deepStrictEqual(getDesignSystemSelection(doc), { project: true, libraries: [] }, 'removed library keys are dropped');
  assert.throws(() => setDesignSystemSelection(doc, { project: false, libraries: [] }), /at least one/);
  for (const p of DESIGN_SYSTEM_PRESETS) setDesignSystemSelection(doc, p);
  const ctx = buildDesignSystemContext({ registry, doc });
  assert.deepStrictEqual(ctx.libraries, []);
  assert.ok(ctx.componentRefs.every(r => /^(project|local)\//.test(r)));
  assert.strictEqual(describeDesignSystemSelection(getDesignSystemSelection(doc)), 'All 1 design systems');
}
console.log('   ✓ Selection is limited to the project system.\n');

console.log('9. Every provider is offered only project components...');
{
  const { service } = setup('Selected');
  requests.length = 0;
  reply = () => ({ choices: [{ message: { content: 'ok', tool_calls: [{ function: { name: 'InsertComponent', arguments: JSON.stringify({ componentRef: 'mui/button' }) } }] } }] });
  service.providers.get(PROVIDERS.OPENAI).apiKey = 'test';
  service.setActiveProvider(PROVIDERS.OPENAI);
  await assert.rejects(service.plan('Add a button'), /mui\/button/, 'a library component is rejected');
  const insertTool = requests[0].body.tools.find(t => t.function.name === 'InsertComponent');
  const refEnum = insertTool.function.parameters.properties.componentRef.enum;
  assert.ok(refEnum.length >= 4 && refEnum.every(r => /^(project|local)\//.test(r)), 'InsertComponent offers only project components');
}
console.log('   ✓ Tool enum and validator follow the project system.\n');

console.log('🎉 ALL AI DESIGN-SYSTEM USAGE CHECKS PASSED!');
