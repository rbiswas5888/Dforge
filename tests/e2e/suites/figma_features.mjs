/**
 * Grid auto layout, slots, draw effects (pattern fill, progressive blur, width
 * profiles, text on a path) and Markdown Specs, driven through the inspector.
 */
import { MOD } from './editing.mjs';

export default async function figmaFeatures(ctx, test) {
  const { page: p } = ctx;
  const wait = ms => p.waitForTimeout(ms);
  const select = async (ids) => { await p.evaluate((ids) => { const app = window.designForge; app.engine.setSelection(ids); app.updateInspector(); }, ids); await wait(80); };
  const commit = async (sel, value) => { await p.locator(sel).fill(value); await p.locator(sel).press('Enter'); await wait(120); };
  const bounds = (ids) => p.evaluate(async (ids) => {
    const { computeWorldBounds } = await import('/src/engine/layout.js');
    const pg = window.designForge.engine.getActivePage();
    const cache = new Map();
    return Object.fromEntries(ids.map(id => { const b = computeWorldBounds(pg, id, cache); return [id, [b.x, b.y, b.width, b.height].map(Math.round)]; }));
  }, ids);

  await test('Grid auto layout: tracks typed in the inspector place children in cells; a child spans two columns; undo', async () => {
    await select(['F']);
    await p.locator('#btnInspAddAutoLayoutPrompt').click();
    await wait(120);
    await select(['F']);
    await p.locator('#btnDirGrid').click();
    await wait(120);
    await commit('#propGridColumns', '1fr 2fr 1fr');
    const layout = await p.evaluate(() => window.designForge.engine.getActivePage().nodes.F.layout);
    const b1 = await bounds(['R', 'E', 'T']);
    const sideBySide = b1.R[1] === b1.E[1] && b1.E[1] === b1.T[1] && b1.R[0] < b1.E[0] && b1.E[0] < b1.T[0] && b1.E[2] > 0;
    await select(['R']);
    const cellSection = await p.locator('#propGridColSpan').count();
    await commit('#propGridColSpan', '2');
    const b2 = await bounds(['R', 'E']);
    const spanned = b2.E[1] === b2.R[1] && b2.E[0] > b1.E[0];
    await p.evaluate(() => document.activeElement?.blur());
    await p.keyboard.press(`${MOD}+z`); await wait(120);
    const undone = await p.evaluate(() => window.designForge.engine.getActivePage().nodes.R.layout?.gridColumnSpan ?? 1);
    return { ok: layout.mode === 'grid' && String(JSON.stringify(layout.gridColumns)).includes('fr') && layout.gridColumns?.length === 3 && sideBySide && cellSection === 1 && spanned && undone === 1, note: JSON.stringify({ cols: layout.gridColumns, b1, b2, undone }) };
  });

  await test('Text wrap and vertical wrap: Balance from the inspector; the Wrap toggle flows a column onto a new column', async () => {
    await select(['T']);
    await p.locator('#propTextWrap').selectOption('balance');
    await wait(80);
    const wrap = await p.evaluate(() => window.designForge.engine.getActivePage().nodes.T.text.textWrap);
    await p.evaluate(() => window.designForge.engine.updateNode('F', { layout: { mode: 'stack-vertical', gap: 10, paddingTop: 0, paddingLeft: 0 }, transform: { height: 150 } }, 'Stack'));
    await select(['F']);
    await p.locator('#btnDirWrap').click();
    await wait(120);
    const mode = await p.evaluate(() => window.designForge.engine.getActivePage().nodes.F.layout.wrap);
    const b = await bounds(['R', 'E', 'T']);
    return { ok: wrap === 'balance' && mode === 'wrap' && b.T[0] > b.R[0], note: JSON.stringify({ wrap, mode, b }) };
  });

  await test('Slots: ⇧⌘S makes a frame in a component a slot; an instance takes a preferred component through Insert', async () => {
    const ids = await p.evaluate(async () => {
      const { createNode } = await import('/src/engine/document.js');
      const app = window.designForge;
      const e = app.engine;
      const body = createNode('frame', { name: 'Body', transform: { x: 20, y: 20, width: 300, height: 200 } });
      e.addNode(body, 'F');
      const card = e.createComponentFromNode('F');
      const item = createNode('rectangle', { name: 'Item', transform: { x: 700, y: 0, width: 120, height: 32 } });
      e.addNode(item);
      const itemMain = e.createComponentFromNode(item.id);
      e.setSelection([body.id]);
      app.updateInspector();
      return { body: body.id, card, itemMain };
    });
    await p.keyboard.press(`${MOD}+Shift+s`);
    await wait(150);
    const slot = await p.evaluate((id) => window.designForge.engine.getActivePage().nodes[id].slot, ids.body);
    await p.locator(`#propSlotPreferred-${ids.itemMain}`).check();
    await wait(80);
    await commit('#propSlotMax', '2');
    const instance = await p.evaluate((ids) => {
      const app = window.designForge;
      const pg = app.engine.getActivePage();
      const mainId = Object.values(pg.nodes).find(n => n.componentId === ids.card && !n.instanceOf)?.id || 'F';
      const [inst] = app.engine.duplicateNodes([mainId], { offset: 0 });
      app.engine.updateNode(inst, { transform: { x: 0, y: 600 } }, 'Move');
      const slotInInstance = pg.nodes[inst].childIds.map(c => pg.nodes[c]).find(n => n.slot);
      app.engine.setSelection([slotInInstance.id]);
      app.updateInspector();
      return { inst, slot: slotInInstance.id };
    }, ids);
    const diag = await p.evaluate((ids) => { const pg = window.designForge.engine.getActivePage(); const s = pg.nodes[ids.slot]; return { slot: s.slot, mainNodeId: s.mainNodeId, componentId: s.componentId, sections: [...document.querySelectorAll('[aria-label^="Slot"]')].map(e => e.getAttribute('aria-label')), opts: [...document.querySelectorAll('#propSlotInsert option')].map(o => o.textContent) }; }, instance);
    if (!diag.opts.length) return { ok: false, note: JSON.stringify(diag) };
    await p.locator('#propSlotInsert').selectOption({ label: '★ Item' });
    await wait(120);
    await select([instance.slot]);
    await p.locator('#propSlotInsert').selectOption({ label: '★ Item' });
    await wait(120);
    const r = await p.evaluate((ids) => {
      const pg = window.designForge.engine.getActivePage();
      const s = pg.nodes[ids.slot];
      return { count: s.childIds.length, max: s.slot.maxItems, insertLeft: !!document.getElementById('propSlotInsert'), preferred: s.slot.preferred };
    }, instance);
    return { ok: !!slot && r.count === 2 && r.max === 2 && !r.insertLeft && r.preferred.includes(ids.itemMain), note: JSON.stringify(r) };
  });

  await test('Draw: pattern fill, progressive blur, a tapered stroke and text on a circle, all from the inspector', async () => {
    await select(['R']);
    await p.locator('.btn-toggle-fill-more').first().click();
    await wait(80);
    await p.locator('.fill-type-select').first().selectOption('pattern');
    await wait(100);
    await p.locator('select.fill-pattern-shape').first().selectOption('checker');
    await p.locator('#selAddEffect').selectOption('progressive-blur');
    await wait(100);
    const hasBlurEditor = await p.locator('select.effect-pblur-mode').count();
    await p.evaluate(() => window.designForge.engine.updateNode('R', { style: { strokes: [{ type: 'solid', color: '#ffffff', width: 6, opacity: 1 }] } }, 'Stroke'));
    await select(['R']);
    await p.locator('.btn-toggle-stroke-more').first().click();
    await wait(80);
    await p.locator('select.stroke-width-profile').first().selectOption('taper-both');
    await wait(100);
    await select(['T']);
    await p.locator('#propTextPathSource').selectOption('@circle');
    await wait(120);
    const r = await p.evaluate(() => {
      const pg = window.designForge.engine.getActivePage();
      window.designForge.renderer.render();
      return {
        fill: pg.nodes.R.style.fills[0].type, shape: pg.nodes.R.style.fills[0].pattern?.shape ?? pg.nodes.R.style.fills[0].shape, effect: pg.nodes.R.style.effects?.[0]?.type, profile: pg.nodes.R.style.strokes[0].widthProfile,
        textPath: pg.nodes.T.text.path?.shape
      };
    });
    const svg = await p.evaluate(async () => {
      const { buildSvgExport } = await import('/src/engine/exporters.js');
      const app = window.designForge;
      try { const out = buildSvgExport(app.engine.doc, app.engine.getActivePage(), ['F']); return typeof out === 'string' ? out : (out?.svg || JSON.stringify(out)); } catch (e) { return `error ${e.message}`; }
    });
    return { ok: r.fill === 'pattern' && r.shape === 'checker' && /textPath/.test(svg) && r.effect === 'progressive-blur' && hasBlurEditor > 0 && /taper/.test(JSON.stringify(r.profile)) && !!r.textPath && !/^error/.test(svg), note: JSON.stringify({ ...r, svg: svg.slice(0, 60) }) };
  });

  await test('Specs: Add Spec puts a Markdown card beside the frame; edit text and status; agents read it over MCP', async () => {
    await select(['F']);
    await p.evaluate(() => window.designForge.handleMenuAction?.('menuAddSpec') ?? window.designForge.addSpecForSelection());
    await wait(120);
    const specId = await p.evaluate(() => window.designForge.engine.getSelection()[0]);
    await p.evaluate(() => window.designForge.updateInspector());
    await p.locator('#propSpecMarkdown').fill('# Settings\n## Acceptance\n[] Save button\n[x] Cancel');
    await p.locator('#propSpecMarkdown').blur();
    await wait(100);
    await p.locator('#propSpecStatus').selectOption('review');
    await wait(100);
    const r = await p.evaluate(async (specId) => {
      const app = window.designForge;
      const pg = app.engine.getActivePage();
      const s = pg.nodes[specId];
      app.renderer.render();
      const { listSpecs } = await import('/src/engine/specs.js');
      const listed = listSpecs(app.engine.doc);
      return { type: s.type, x: s.transform.x, linked: s.spec.linkedIds, status: s.spec.status, md: s.spec.markdown.split('\n')[0], listed: listed.map(x => x.title) };
    }, specId);
    return { ok: r.type === 'spec' && r.x >= 500 && r.linked.includes('F') && r.status === 'review' && r.md === '# Settings' && r.listed.includes('Settings'), note: JSON.stringify(r) };
  });
}
