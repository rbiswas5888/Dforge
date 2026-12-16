/**
 * DesignForge AI - Compiled Interaction Fidelity Suite
 * Regression test: prototype interactions the compiler supports must emit
 * real, functioning React code (not a comment placeholder), and anything
 * it cannot compile must be reported by CompilerDiagnostics — the two must
 * never disagree. Also covers multi-page export, which used to silently
 * drop every page after the first.
 */

import assert from 'node:assert';
import { createInitialDocument, createNode, createPage } from '../src/engine/document.js';
import { DesignForgeReactCompiler } from '../src/compiler/index.js';

console.log('🧪 Starting Compiled Interaction Fidelity Suite...\n');

const base = createInitialDocument('Interaction Fidelity Test');

const pageA = createPage('Page A', '/a');
const pageB = createPage('Page B', '/b');

const frameB = createNode('frame', { name: 'ScreenB', transform: { x: 0, y: 0, width: 300, height: 200 } });
pageB.nodes[frameB.id] = frameB;
pageB.rootIds.push(frameB.id);

const frameA = createNode('frame', { name: 'ScreenA', transform: { x: 0, y: 0, width: 300, height: 200 } });

const navBtn = createNode('frame', {
  name: 'NavigateButton',
  parentId: frameA.id,
  transform: { x: 10, y: 10, width: 120, height: 40 },
  interactions: [{ trigger: 'click', action: 'navigate', targetId: frameB.id }]
});

const toggleBtn = createNode('frame', {
  name: 'ToggleButton',
  parentId: frameA.id,
  transform: { x: 10, y: 60, width: 120, height: 40 },
  interactions: [{ trigger: 'click', action: 'toggle_variable', variableId: 'is_open' }]
});

const unsupportedBtn = createNode('frame', {
  name: 'ConditionalButton',
  parentId: frameA.id,
  transform: { x: 10, y: 110, width: 120, height: 40 },
  interactions: [{ trigger: 'click', action: 'conditional', condition: 'cart_count > 0' }]
});

frameA.childIds.push(navBtn.id, toggleBtn.id, unsupportedBtn.id);
pageA.nodes[frameA.id] = frameA;
pageA.nodes[navBtn.id] = navBtn;
pageA.nodes[toggleBtn.id] = toggleBtn;
pageA.nodes[unsupportedBtn.id] = unsupportedBtn;
pageA.rootIds.push(frameA.id);

base.pages = [pageA, pageB];

const compiler = new DesignForgeReactCompiler(base, { typescript: true });
const result = compiler.compile();

console.log('1. Testing compile succeeds across multiple pages...');
assert.strictEqual(result.success, true, 'Compilation must succeed');
assert.strictEqual(result.summary.componentsCount, 2, 'Both pages\' root frames must be compiled into components');
console.log('   ✓ Multi-page document compiles both pages, not just the first.\n');

console.log('2. Testing compilable interactions emit real handlers, not comments...');
const screenAEntry = Object.entries(result.fileTree).find(([path]) => /\/Screena\.(tsx|jsx)$/i.test(path));
assert.ok(screenAEntry, 'ScreenA component file must be emitted');
const screenAFile = screenAEntry[1];
assert.ok(screenAFile.includes("navigate("), 'navigate() call must be compiled into the component');
assert.ok(screenAFile.includes("toggleVariable("), 'toggleVariable() call must be compiled into the component');
assert.ok(!screenAFile.includes('/* Interaction: navigate'), 'navigate must not fall back to a dead comment');
assert.ok(!screenAFile.includes('/* Interaction: toggle_variable'), 'toggle_variable must not fall back to a dead comment');
assert.ok(screenAFile.includes("useInteraction()"), 'component must consume the interaction context');
assert.ok(!/\bsetVariable\b/.test(screenAFile) || screenAFile.includes('setVariable('), 'destructured context fns must actually be used (no unused-local tsc errors)');
console.log('   ✓ navigate and toggle_variable compile to functioning context calls.\n');

console.log('3. Testing the unsupported interaction is dropped AND reported, never silently...');
assert.ok(screenAFile.includes('/* Interaction: conditional */'), 'unsupported action must still fall back to a comment placeholder');
const unsupported = result.diagnostics.unsupportedFeatures.filter(f => f.nodeId === unsupportedBtn.id);
assert.strictEqual(unsupported.length, 1, 'diagnostics must flag the one uncompilable interaction');
assert.ok(/conditional/.test(unsupported[0].feature), 'diagnostic message must name the unsupported action');
console.log('   ✓ Diagnostics and codegen agree: nothing is dropped without being reported.\n');

console.log('4. Testing the generated App wires InteractionProvider & page routing...');
const appFile = result.fileTree['src/App.tsx'];
assert.ok(appFile.includes('InteractionProvider'), 'App must wrap the tree in InteractionProvider');
assert.ok(appFile.includes(JSON.stringify(frameA.id)) || appFile.includes(frameA.id), 'App must map ScreenA\'s node id to its component');
assert.ok(appFile.includes(JSON.stringify(frameB.id)) || appFile.includes(frameB.id), 'App must map ScreenB\'s node id to its component');
console.log('   ✓ App.tsx wires InteractionProvider and a page map keyed by root node id.\n');

console.log('🎉 ALL COMPILED INTERACTION FIDELITY CHECKS PASSED!');
