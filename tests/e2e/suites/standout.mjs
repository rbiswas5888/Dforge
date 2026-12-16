/** Paste HTML/SVG as layers, layer filters, Remix, Copy as code, ⇧X, context menu entries. */
import { MOD } from './editing.mjs';

export default async function standout(ctx, test) {
  const { page: p } = ctx;
  const wait = ms => p.waitForTimeout(ms);

  // Hands the app a paste event carrying these clipboard types (works in every engine).
  const paste = (types) => p.evaluate((types) => {
    const app = window.designForge;
    app.clipboard = [];
    document.activeElement?.blur?.();
    let prevented = false;
    app.handlePasteEvent({ clipboardData: { files: [], getData: t => types[t] || '' }, preventDefault: () => { prevented = true; } });
    return prevented;
  }, types);
  const newRoots = () => p.evaluate(() => { const pg = window.designForge.engine.getActivePage(); return pg.rootIds.filter(id => id !== 'F'); });

  await test('pasting HTML from a browser makes editable frames, text and colours', async () => {
    const html = `<meta charset="utf-8"><div style="width:320px;padding:24px;background:#0f172a;border-radius:16px;font-family:Arial">
      <h2 style="margin:0 0 8px;color:#f8fafc;font-size:24px">Pro plan</h2>
      <p style="margin:0 0 16px;color:#94a3b8;font-size:14px">Everything you need to ship.</p>
      <button style="background:#2563eb;color:#fff;border:0;border-radius:8px;padding:10px 16px;font-size:14px">Upgrade</button></div>`;
    const handled = await paste({ 'text/html': html, 'text/plain': 'Pro plan Everything you need to ship. Upgrade' });
    await p.waitForFunction(() => window.designForge.engine.getActivePage().rootIds.length > 1, null, { timeout: 15000 });
    const r = await p.evaluate(() => {
      const pg = window.designForge.engine.getActivePage();
      const root = pg.rootIds.find(id => id !== 'F');
      const all = []; const walk = id => { all.push(pg.nodes[id]); (pg.nodes[id].childIds || []).forEach(walk); }; walk(root);
      const texts = all.filter(n => n.type === 'text').map(n => n.text.content);
      const card = all.find(n => n.style?.fills?.[0]?.color === 'rgb(15, 23, 42)');
      const btn = all.find(n => n.semanticTag === 'button');
      return { texts, cardRadius: card?.style.cornerRadius, cardW: card?.transform.width, btn: btn?.style.fills[0]?.color, sel: window.designForge.engine.getSelection()[0] === root };
    });
    await p.keyboard.press(`${MOD}+z`); await wait(150);
    const afterUndo = (await newRoots()).length;
    return {
      ok: handled && r.texts.includes('Pro plan') && r.texts.includes('Upgrade') && r.cardRadius === 16 && r.cardW === 368 && r.btn === 'rgb(37, 99, 235)' && r.sel && afterUndo === 0,
      note: JSON.stringify({ ...r, afterUndo })
    };
  });

  await test('pasting SVG markup makes vector layers; our own copy still pastes our layers', async () => {
    await paste({ 'text/plain': '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="10" fill="#f59e0b"/></svg>' });
    await wait(150);
    const svgKids = await p.evaluate(() => { const pg = window.designForge.engine.getActivePage(); const id = pg.rootIds.find(x => x !== 'F'); return pg.nodes[id]?.childIds.length; });
    // Copy R with ⌘C, then a paste whose text is our marker pastes R, not text.
    await p.evaluate(() => { const app = window.designForge; app.engine.setSelection(['R']); app.copySelected(); });
    const marker = await p.evaluate(() => window.designForge._clipboardMarker);
    await p.evaluate((marker) => window.designForge.handlePasteEvent({ clipboardData: { files: [], getData: t => (t === 'text/plain' ? marker : '') }, preventDefault() {} }), marker);
    await wait(100);
    const pastedR = await p.evaluate(() => { const app = window.designForge; const n = app.engine.getNode(app.engine.getSelection()[0]); return n?.name === 'R' && n.id !== 'R'; });
    return { ok: svgKids === 1 && pastedR, note: `svg children ${svgKids}, pasted R ${pastedR}` };
  });

  await test('filters panel: add a blur, drag brightness, undo, and it reaches CSS', async () => {
    await p.evaluate(() => { const app = window.designForge; app.engine.setSelection(['R']); app.rightSidebarModeSwitcher?.('design'); app.updateInspector(); });
    await p.locator('#addLayerFilter').selectOption('blur');
    await wait(150);
    await p.locator('#addLayerFilter').selectOption('brightness');
    await wait(150);
    const range = p.locator('.layer-filter-range[data-filter="brightness"]');
    await range.evaluate(el => { el.value = '150'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
    await wait(150);
    const r = await p.evaluate(async () => {
      const app = window.designForge;
      const { InspectCodeGenerator } = await import('/src/engine/inspect_generator.js');
      const f = { ...app.engine.getNode('R').style.filters };
      return { f, css: new InspectCodeGenerator(app.doc).generateInspectData(app.engine.getNode('R')).css.match(/filter:[^;]*/)?.[0], rows: document.querySelectorAll('.layer-filter-row').length };
    });
    await p.keyboard.press('Escape');
    await p.evaluate(() => window.designForge.undo());
    await wait(100);
    const undone = await p.evaluate(() => window.designForge.engine.getNode('R').style.filters?.brightness);
    return { ok: r.f.blur === 4 && r.f.brightness === 150 && r.css === 'filter: blur(4px) brightness(150%)' && r.rows === 2 && undone === 120, note: JSON.stringify({ ...r, undone }) };
  });

  await test('remix: right-click → Remix adds 4 variations beside the frame, one undo removes them', async () => {
    await p.evaluate(() => { const app = window.designForge; app.engine.setSelection(['F']); app.openContextMenu(400, 300, 'layers', 'F'); });
    const visible = await p.locator('#ctxRemix').isVisible();
    await p.locator('#ctxRemix').click();
    await wait(200);
    const r = await p.evaluate(() => {
      const pg = window.designForge.engine.getActivePage();
      return pg.rootIds.filter(id => id !== 'F').map(id => ({ name: pg.nodes[id].name, x: pg.nodes[id].transform.x, kids: pg.nodes[id].childIds.length }));
    });
    await p.evaluate(() => window.designForge.undo());
    const after = (await newRoots()).length;
    return { ok: visible && r.length === 4 && r.every((v, i) => v.x === 580 * (i + 1) && v.kids === 3) && after === 0, note: JSON.stringify(r.map(v => v.name)) };
  });

  await test('copy as Tailwind/React/CSS/SVG and ⇧X swap fill and stroke', async () => {
    const out = await p.evaluate(() => {
      const app = window.designForge;
      app.engine.setSelection(['F']);
      return { tw: app.copyAs('tailwind'), react: app.copyAs('react'), css: app.copyAs('css'), svg: app.copyAs('svg') };
    });
    await p.evaluate(() => { const app = window.designForge; app.engine.setSelection(['R']); });
    await p.locator('#canvasWrapper').hover({ position: { x: 5, y: 5 } }).catch(() => {});
    await p.keyboard.press('Shift+X'); await wait(100);
    const swapped = await p.evaluate(() => { const s = window.designForge.engine.getNode('R').style; return { fills: s.fills.length, stroke: s.strokes[0]?.color }; });
    return {
      ok: /<p className="absolute left-\[40px\] top-\[250px\][^"]*">Hello<\/p>/.test(out.tw) && /export default function F\(\)/.test(out.react) && /width: 500px;/.test(out.css) && /^<svg/.test(out.svg.trim()) && swapped.fills === 0 && swapped.stroke === '#2563eb',
      note: JSON.stringify(swapped)
    };
  });

  await test('right-click on empty canvas offers Snapshot from URL; proxy refuses private addresses', async () => {
    await p.evaluate(() => { const app = window.designForge; app.engine.setSelection([]); app.openContextMenu(400, 300, 'canvas'); });
    const shown = await p.locator('#ctxSnapshotUrl').isVisible();
    const copyHidden = !(await p.locator('#ctxCopyCss').isVisible());
    await p.keyboard.press('Escape');
    const res = await p.evaluate(async () => { const r = await fetch('/api/snapshot?url=' + encodeURIComponent('http://169.254.169.254/')); return { status: r.status, body: await r.json() }; });
    return { ok: shown && copyHidden && res.status === 403 && /private/i.test(res.body.message), note: JSON.stringify(res) };
  });
}
