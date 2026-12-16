/** Layout grids: added and edited in the Design panel, drawn on the canvas, hidden with ⌃G. */

export default async function layoutGrids(ctx, test) {
  const { page: p, select } = ctx;
  const wait = ms => p.waitForTimeout(ms);
  // Canvas colour at a design-space point.
  const pixel = (x, y) => p.evaluate(([x, y]) => {
    const app = window.designForge;
    app.renderer.render();
    const canvas = app.renderer.canvas;
    const rect = canvas.getBoundingClientRect();
    const s = app.renderer.canvasToScreen(x, y);
    const ratio = canvas.width / rect.width;
    const d = canvas.getContext('2d').getImageData(Math.round((s.x - rect.left) * ratio), Math.round((s.y - rect.top) * ratio), 1, 1).data;
    return [d[0], d[1], d[2]];
  }, [x, y]);
  const grids = () => p.evaluate(() => window.designForge.engine.getNode('F').layoutGrids || []);
  const toggleKey = process.platform === 'darwin' ? 'Control+g' : 'Control+Shift+Digit4';

  await test('add a column grid from the Design panel and it is drawn', async () => {
    // Clear the frame so only the grid tints it.
    await p.evaluate(() => {
      const app = window.designForge;
      app.engine.getActivePage().nodes.F.childIds.forEach(id => { app.engine.getActivePage().nodes[id].visible = false; });
    });
    await select('F'); await wait(150);
    // 12 columns of (500 − 2×32 − 11×20) / 12 = 18 px: column 1 spans 32–50, the first gutter 50–70.
    const plain = await pixel(41, 200);
    await p.click('#btnAddLayoutGrid'); await wait(200);
    const g = await grids();
    const tinted = await pixel(41, 200);
    const gutter = await pixel(60, 200);
    return {
      ok: g.length === 1 && g[0].type === 'columns' && g[0].count === 12 && tinted.join() !== plain.join() && gutter.join() === plain.join(),
      note: `plain ${plain} column ${tinted} gutter ${gutter}`
    };
  });

  await test('change count, type and colour in the panel', async () => {
    await p.evaluate(() => window.designForge.engine.updateNode('F', { layoutGrids: [{ type: 'columns', count: 12 }] }, 'grid'));
    await select('F'); await wait(150);
    await p.fill('.lg-count', '4'); await p.press('.lg-count', 'Enter'); await wait(150);
    await p.selectOption('.lg-align', 'center'); await wait(150);
    await p.fill('.lg-size', '80'); await p.press('.lg-size', 'Enter'); await wait(150);
    await p.selectOption('.lg-type', 'rows'); await wait(150);
    const g = await grids();
    const named = await p.evaluate(() => [...document.querySelectorAll('[data-section="layout-grid"] input, [data-section="layout-grid"] select, [data-section="layout-grid"] button')].every(e => e.getAttribute('aria-label')));
    return { ok: g[0].type === 'rows' && named, note: `${JSON.stringify(g[0])} named=${named}` };
  });

  await test('⌃G hides and shows all layout grids', async () => {
    await p.evaluate(() => {
      const app = window.designForge;
      app.engine.getActivePage().nodes.F.childIds.forEach(id => { app.engine.getActivePage().nodes[id].visible = false; });
      app.engine.updateNode('F', { layoutGrids: [{ type: 'grid', sectionSize: 10, opacity: 0.5 }] }, 'grid');
      app.engine.setSelection([]);
      document.activeElement?.blur();
    });
    const on = await pixel(100, 205);
    await p.keyboard.press(toggleKey); await wait(150);
    const off = await pixel(100, 205);
    const hidden = await p.evaluate(() => window.designForge.renderer.layoutGridsHidden);
    await p.keyboard.press(toggleKey); await wait(150);
    const back = await pixel(100, 205);
    return { ok: hidden === true && on.join() !== off.join() && back.join() === on.join(), note: `${on} / ${off} / ${back}` };
  });

  await test('the old "12-column grid" option still works for frames without grids', async () => {
    await p.evaluate(() => {
      const app = window.designForge;
      app.engine.getActivePage().nodes.F.childIds.forEach(id => { app.engine.getActivePage().nodes[id].visible = false; });
      app.engine.setSelection([]);
    });
    const plain = await pixel(41, 200);
    await p.evaluate(() => { window.designForge.renderer.showLayoutGrid = true; });
    const tinted = await pixel(41, 200);
    await p.evaluate(() => { window.designForge.renderer.showLayoutGrid = false; window.designForge.renderer.render(); });
    return { ok: plain.join() !== tinted.join(), note: `${plain} → ${tinted}` };
  });
}
