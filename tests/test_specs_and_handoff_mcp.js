/**
 * Markdown Specs beside frames, Code to Canvas (html_to_design), and the
 * design-to-code MCP tools get_design_context / get_variable_defs /
 * get_specs / write_spec.
 */
import assert from 'node:assert/strict';
import { createInitialDocument, createNode } from '../src/engine/document.js';
import { CommandEngine } from '../src/engine/commands.js';
import { DesignMcpServer } from '../src/mcp/server/design_server.js';
import { parseSpecMarkdown, specTitle, specProgress, replaceSpecSection, setSpecTodo, createSpecNode, specsForNode } from '../src/engine/specs.js';
import { htmlToDesign, parseHtml, parseCss } from '../src/engine/importer/html_to_design.js';
import { setCodeConnect } from '../src/engine/design_system/code_connect.js';
import { computeGridLayout } from '../src/engine/grid_layout.js';

console.log('1. Spec Markdown: blocks, title, to-do progress, section edits...');
{
  const md = '# Checkout\n\nPay in one step.\nNo account needed.\n\n## Requirements\n- Card and wallet\n1. Address\n[] Apple Pay\n- [x] Card\n> Keep it short\n```js\nconst a = 1;\n```\n---';
  const blocks = parseSpecMarkdown(md);
  assert.deepEqual(blocks.map(b => b.type), ['h1', 'p', 'h2', 'ul', 'ol', 'todo', 'todo', 'quote', 'code', 'hr']);
  assert.equal(blocks[1].text, 'Pay in one step. No account needed.', 'paragraph lines join');
  assert.equal(blocks[8].text, 'const a = 1;');
  assert.equal(specTitle(md), 'Checkout');
  assert.deepEqual(specProgress(md), { done: 1, total: 2 });
  const edited = replaceSpecSection(md, 'Requirements', '- Card only');
  assert.match(edited, /## Requirements\n- Card only/);
  assert.match(edited, /^# Checkout/, 'other sections are kept');
  assert.doesNotMatch(edited, /Apple Pay/);
  const appended = replaceSpecSection('# A', '## Risks', '- None');
  assert.equal(appended, '# A\n\n## Risks\n- None\n');
  const ticked = setSpecTodo(md, 'Apple', true);
  assert.equal(ticked.found, true);
  assert.deepEqual(specProgress(ticked.markdown), { done: 2, total: 2 });
}

const doc = createInitialDocument('Handoff');
const engine = new CommandEngine(doc);
const server = new DesignMcpServer(engine);
const call = async (name, args = {}) => server.tools.get(name).handler(args);
const page = () => engine.getActivePage();

// A screen with a grid of cards, a connected Button component and tokens.
engine.dsRegistry = null;
doc.designSystem = doc.designSystem || {};
doc.designSystem.tokens = {
  tok_brand: { id: 'tok_brand', name: 'Color / Brand / Primary', category: 'color', value: '#2563eb' },
  tok_action: { id: 'tok_action', name: 'Color / Action', category: 'color', value: '{Color / Brand / Primary}', refId: 'tok_brand' },
  tok_space: { id: 'tok_space', name: 'Spacing / MD', category: 'spacing', value: '16px' }
};
const screen = createNode('frame', { name: 'Pricing', transform: { x: 0, y: 0, width: 960, height: 600 }, layout: { mode: 'grid', gridColumns: '1fr 1fr 1fr', gap: 24, paddingLeft: 24, paddingRight: 24, paddingTop: 24, paddingBottom: 24 } });
engine.addNode(screen);
const card = createNode('frame', { name: 'Plan card', transform: { x: 0, y: 0, width: 200, height: 240 }, style: { fills: [{ type: 'solid', color: '#2563eb', tokenId: 'tok_action' }] }, tokenBindings: { 'layout.gap': 'tok_space' } });
engine.addNode(card, screen.id);
const button = createNode('frame', { name: 'Button', transform: { x: 600, y: 700, width: 120, height: 40 } });
engine.addNode(button);
const buttonComponentId = engine.createComponentFromNode(button.id);
setCodeConnect(doc, buttonComponentId, { framework: 'react', component: 'Button', importPath: '@acme/ui', props: {} });
const [buttonInstance] = engine.duplicateNodes([button.id], { offset: 0 });
{
  engine.transact('Reparent', () => { const p = page(); p.rootIds = p.rootIds.filter(id => id !== buttonInstance); p.nodes[buttonInstance].parentId = screen.id; p.nodes[screen.id].childIds.push(buttonInstance); });
}
function N(id) { return page().nodes[id]; }

console.log('2. Specs sit beside frames and are found from any layer inside...');
{
  const spec = createSpecNode(page(), { frameIds: [screen.id], markdown: '# Pricing page\n## Acceptance\n[] Three plans\n[] Annual toggle' });
  assert.equal(spec.transform.x, 960 + 48, 'placed to the right of the frame');
  assert.equal(spec.transform.y, 0, 'top-aligned');
  engine.transact('Add Spec', () => { page().nodes[spec.id] = spec; page().rootIds.push(spec.id); });
  assert.deepEqual(specsForNode(page(), card.id).map(s => s.id), [spec.id], 'a layer inside the frame finds its spec');
  const second = createSpecNode(page(), { frameIds: [screen.id] });
  assert.ok(second.transform.x >= spec.transform.x + spec.transform.width, 'a second spec steps past the first');
}

console.log('3. get_specs / write_spec: create, edit a section, tick a to-do, set status...');
{
  const listed = await call('get_specs', { nodeId: card.id });
  assert.equal(listed.count, 1);
  assert.equal(listed.specs[0].title, 'Pricing page');
  assert.deepEqual(listed.specs[0].progress, { done: 0, total: 2 });
  const specId = listed.specs[0].id;
  await call('write_spec', { specId, section: 'Acceptance', body: '[] Three plans\n[] Annual toggle\n[] Currency picker', author: 'Agent' });
  await call('write_spec', { specId, todo: 'Three', checked: true });
  const after = await call('write_spec', { specId, status: 'review' });
  assert.equal(after.status, 'review');
  const md = N(specId).spec.markdown;
  assert.match(md, /\[x\] Three plans/);
  assert.match(md, /Currency picker/);
  assert.equal(N(specId).spec.updatedBy, 'MCP agent', 'writes without an author are attributed to the agent');
  assert.equal(engine.undo(), true);
  assert.equal(N(specId).spec.status, 'draft', 'each write is one undo step');
  await assert.rejects(call('write_spec', { specId, todo: 'Nope' }), /No to-do/);
  const created = await call('write_spec', { frameIds: [card.id], markdown: '# Card rules' });
  assert.equal(created.created, true);
  assert.deepEqual(N(created.specId).spec.linkedIds, [card.id]);
}

console.log('4. get_variable_defs: used variables, resolved through aliases; DTCG...');
{
  const used = await call('get_variable_defs', { nodeId: screen.id });
  assert.deepEqual(Object.keys(used.variables).sort(), ['Color / Action', 'Spacing / MD']);
  assert.equal(used.variables['Color / Action'].value, '#2563eb', 'the alias resolves to the primitive');
  assert.equal(used.variables['Color / Action'].aliasOf, 'Color / Brand / Primary');
  assert.equal(used.variables['Color / Action'].cssVariable, '--color-action');
  assert.ok(used.variables['Spacing / MD'].usedBy[0].includes('layout.gap'));
  const all = await call('get_variable_defs', { all: true });
  assert.ok(all.count >= 3);
  assert.ok(['Color / Brand / Primary', 'Color / Action', 'Spacing / MD'].every(n => n in all.variables));
  const dtcg = await call('get_variable_defs', { all: true, format: 'dtcg' });
  assert.equal(dtcg.dtcg.color.action.$value, '{color.brand.primary}');
  assert.equal(dtcg.dtcg.color.brand.primary.$type, 'color');
}

console.log('5. get_design_context: code with Code Connect, CSS grid, variables, specs...');
{
  engine.setSelection([screen.id]);
  const ctx = await call('get_design_context', {});
  assert.equal(ctx.node.id, screen.id, 'defaults to the selection');
  assert.match(ctx.code, /export function Pricing\(\)/);
  assert.match(ctx.code, /display: "grid"/);
  assert.match(ctx.code, /gridTemplateColumns: "1fr 1fr 1fr"/);
  assert.match(ctx.code, /var\(--color-action\)/, 'bound colours use CSS variables');
  assert.match(ctx.code, /<Button \/>/, 'the connected component is used, not re-generated');
  assert.match(ctx.code, /^import \{ Button \} from "@acme\/ui";/);
  assert.deepEqual(ctx.codeConnect.map(c => c.component), ['Button']);
  assert.match(ctx.css, /--color-action: #2563eb;/);
  assert.equal(ctx.outline.layout.mode, 'grid');
  assert.deepEqual(ctx.outline.layout.columns, computeGridLayout(N(screen.id), page()).columns.sizes.map(Math.round));
  assert.ok(ctx.specs.some(s => s.title === 'Pricing page'));
  assert.ok(ctx.guidance.some(g => /Code Connect/.test(g)));
  const html = await call('get_design_context', { nodeId: card.id, framework: 'html' });
  assert.match(html.code, /^<style>\n:root \{/);
  assert.match(html.code, /<div style="[^"]*background-color: var\(--color-action\)/);
  await assert.rejects(call('get_design_context', { nodeId: 'missing' }), /not found/);
}

console.log('6. HTML → auto layout: flex, grid, text, images, inputs, CSS rules...');
{
  const html = `<!doctype html><html><head><title>T</title><style>
    .row { display: flex; gap: 12px; align-items: center; padding: 8px 16px; }
    .grid { display: grid; grid-template-columns: 1fr 2fr; gap: 10px 20px; }
    h1 { color: #111827; text-wrap: balance; }
    .btn { background: #2563eb; color: white; padding: 8px 14px; border-radius: 8px; }
    nav a { color: #2563eb; }
  </style></head><body>
    <nav class="row"><a href="/">Home</a><a href="/docs">Docs</a><button class="btn">Sign up</button></nav>
    <h1>Ship faster with real components</h1>
    <section class="grid"><div>One</div><div>Two</div><img src="https://example.com/a.png" alt="Hero" width="320" height="180"></section>
    <form style="display:flex;flex-direction:column;gap:8px"><input placeholder="Email"><textarea></textarea></form>
    <script>alert(1)</script>
  </body></html>`;
  const out = htmlToDesign(html, { width: 800 });
  const byName = name => out.nodes.find(n => n.name === name);
  const root = out.nodes.find(n => n.id === out.rootIds[0]);
  assert.equal(root.name, 'Ship faster with real components', 'named after the first heading');
  assert.equal(root.layout.mode, 'stack-vertical');
  const nav = byName('nav.row');
  assert.equal(nav.layout.mode, 'stack-horizontal');
  assert.equal(nav.layout.gap, 12);
  assert.equal(nav.layout.alignItems, 'center');
  assert.deepEqual([nav.layout.paddingTop, nav.layout.paddingRight], [8, 16]);
  const btn = byName('button.btn');
  assert.equal(btn.style.fills[0].color, '#2563eb');
  assert.equal(btn.style.cornerRadius, 8);
  assert.equal(btn.semanticRole, 'button');
  const btnLabel = out.nodes.find(n => n.parentId === btn.id && n.type === 'text');
  assert.equal(btnLabel.text.content, 'Sign up');
  assert.equal(btnLabel.text.color, '#ffffff');
  const link = out.nodes.find(n => n.type === 'text' && n.text.content === 'Docs');
  assert.equal(link.text.color, '#2563eb', 'descendant selector applies');
  const h1 = out.nodes.find(n => n.type === 'text' && n.text.content.startsWith('Ship'));
  assert.equal(h1.text.fontSize, 32);
  assert.equal(h1.text.textWrap, 'balance');
  const grid = byName('section.grid');
  assert.equal(grid.layout.mode, 'grid');
  assert.equal(grid.layout.gridColumns, '1fr 2fr');
  assert.deepEqual([grid.layout.rowGap, grid.layout.gap], [10, 20]);
  const img = byName('Hero');
  assert.equal(img.style.fills[0].type, 'image');
  assert.equal(img.style.fills[0].url, 'https://example.com/a.png');
  const form = byName('form');
  assert.equal(form.layout.mode, 'stack-vertical');
  assert.ok(out.nodes.some(n => n.type === 'text' && n.text.content === 'Email'), 'input placeholder becomes a label');
  assert.ok(!out.nodes.some(n => n.type === 'text' && /alert/.test(n.text.content)), 'scripts never become content');
  assert.ok(root.transform.height > 100, 'the root hugs its content');
  assert.equal(parseCss('a{color:red} b , i { margin:0 }').length, 3);
  assert.equal(parseHtml('<p>a &amp; b</p>').root.children[0].children[0].text, 'a & b');
}

console.log('7. html_to_design tool: one undo step, placed clear of other frames...');
{
  const before = Object.keys(page().nodes).length;
  const res = await call('html_to_design', { html: '<div style="display:flex;gap:8px"><p>A</p><p>B</p></div>', name: 'From agent', width: 400 });
  assert.equal(res.success, true);
  assert.ok(res.autoLayoutFrames >= 2);
  const root = N(res.rootId);
  assert.equal(root.name, 'From agent');
  assert.ok(page().rootIds.includes(res.rootId));
  assert.ok(root.transform.x >= 960 || root.transform.y >= 600, 'not on top of the existing screen');
  assert.equal(Object.keys(page().nodes).length, before + res.layers);
  assert.equal(engine.undo(), true);
  assert.equal(Object.keys(page().nodes).length, before, 'one undo removes everything');
  const inside = await call('html_to_design', { html: '<p>Hi</p>', parentId: screen.id });
  assert.equal(N(inside.rootId).parentId, screen.id);
  await assert.rejects(call('html_to_design', { html: '<p>x</p>', parentId: 'nope' }), /not found/);
  const names = [...server.tools.keys()];
  for (const t of ['get_design_context', 'get_variable_defs', 'html_to_design', 'get_specs', 'write_spec']) assert.ok(names.includes(t), `${t} is registered`);
}

console.log('✓ specs, html_to_design and handoff MCP tools: all checks passed');
