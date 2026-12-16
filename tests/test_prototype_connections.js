import assert from 'node:assert';
import { createNode, createInitialDocument } from '../src/engine/document.js';
import { PrototypeEngine } from '../src/engine/prototype.js';
import { connectionHandle, hitConnectionHandle, connectionTargetAt, connectInteractions } from '../src/engine/prototype/connections.js';
import { MarkdownDesignParser } from '../src/ai/markdown_parser.js';

const a = createNode('frame', { name: 'A', transform: { x: 0, y: 0, width: 100, height: 100 } });
const button = createNode('frame', { name: 'Go', parentId: a.id, transform: { x: 10, y: 10, width: 40, height: 20 } });
a.childIds = [button.id];
const b = createNode('frame', { name: 'B', transform: { x: 200, y: 0, width: 100, height: 100 } });
const page = { id: 'p2', name: 'Second', rootIds: [a.id, b.id], nodes: { [a.id]: a, [b.id]: b, [button.id]: button } };

assert.deepStrictEqual(connectionHandle(page, button.id), { x: 50, y: 20 });
assert.ok(hitConnectionHandle(page, button.id, { x: 53, y: 20 }));
assert.ok(!hitConnectionHandle(page, button.id, { x: 90, y: 20 }));
assert.strictEqual(connectionTargetAt(page, button.id, { x: 250, y: 50 }), b.id);
assert.strictEqual(connectionTargetAt(page, button.id, { x: 5, y: 5 }), null, 'cannot target its own frame');
const wired = connectInteractions([], b.id);
assert.strictEqual(connectInteractions(wired, a.id).length, 1, 're-dragging re-points the click link');

// The player loads the page that holds the starting frame and can evaluate expressions.
const doc = createInitialDocument('T');
doc.pages.push(page);
const engine = new PrototypeEngine(doc);
engine.currentFrameId = a.id;
const html = engine.generatePrototypeHtml();
const runtime = html.match(/<script>(const evaluateExprSafe[\s\S]*?)<\/script>/)[1];
assert.strictEqual(new Function(`${runtime}; return evaluateExprSafe('n > 1', { n: 2 });`)(), true);
assert.ok(html.includes(`"initialFrameId":"${a.id}"`));

// Spec report: the first H1 is the title, and only real layers count as covered.
const plan = new MarkdownDesignParser().parse('# Orders\n## Components\n- Brand Logo\n- Teleporter\n# 23. Final Acceptance Criteria\n');
assert.strictEqual(plan.title, 'Orders');
assert.deepStrictEqual(plan.specCoverage.slice(0, 2).map(c => c.status), ['covered', 'missing']);

console.log('Prototype connection, player and spec report tests passed');
process.exit(0);
