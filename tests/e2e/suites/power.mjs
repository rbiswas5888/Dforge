/**
 * Repeat Grid, live data, token modes, embeds, and the AI agent workflows
 * (directions side by side, comments for the agent, tweak-once-apply-
 * everywhere, canvas progress) with a stand-in AI provider.
 */
import { MOD } from './editing.mjs';

export default async function power(ctx, test) {
  const { page: p, url } = ctx;
  const wait = ms => p.waitForTimeout(ms);
  const undo = async () => { await p.keyboard.press(`${MOD}+z`); await wait(150); };

  await test('Repeat Grid: right-click → Make Repeat Grid, set columns, restyle one cell, resize to add cells, undo', async () => {
    await p.evaluate(() => { const app = window.designForge; app.engine.setSelection(['R']); app.openContextMenu(300, 300, 'layers', 'R'); });
    await p.locator('#ctxRepeatGrid').click();
    await wait(150);
    const gridId = await p.evaluate(() => window.designForge.engine.getSelection()[0]);
    await p.locator('#repeatGridSection [data-grid="cols"]').fill('4');
    await p.locator('#repeatGridSection [data-grid="cols"]').press('Enter');
    await wait(150);
    const r = await p.evaluate((gridId) => {
      const app = window.designForge;
      const pg = app.engine.getActivePage();
      const g = pg.nodes[gridId];
      const cells = () => g.childIds.map(id => pg.nodes[id]);
      const count1 = g.childIds.length;
      app.engine.updateNode(g.childIds[5], { style: { cornerRadius: 30 } }, 'Round');
      const allRound = cells().every(c => c.style.cornerRadius === 30);
      app.engine.updateNode(gridId, { transform: { width: g.transform.width + 130 } }, 'Resize grid');
      return { count1, allRound, cols: g.repeatGrid.cols, count2: g.childIds.length, width: g.transform.width };
    }, gridId);
    await undo();
    const afterUndo = await p.evaluate((gridId) => { const pg = window.designForge.engine.getActivePage(); return pg.nodes[gridId].childIds.length; }, gridId);
    return { ok: r.count1 === 8 && r.allRound && r.cols === 5 && r.count2 === 10 && afterUndo === 8, note: JSON.stringify({ ...r, afterUndo }) };
  });

  await test('Live data: a CSV link fills @name text in a Repeat Grid, adding rows to fit', async () => {
    const out = await p.evaluate(async (csvUrl) => {
      const app = window.designForge;
      const pg = app.engine.getActivePage();
      pg.nodes.T.name = '@name';
      app.engine.setSelection(['T']);
      const gridId = app.makeRepeatGrid({ cols: 2, rows: 1 });
      app.engine.setSelection([gridId]);
      app.updateInspector();
      return { gridId, section: !!document.getElementById('liveDataSection'), csvUrl };
    }, `${url}/tests/e2e/fixtures/people.csv`);
    await p.locator('#liveDataUrl').fill(out.csvUrl);
    await p.locator('#liveDataSection [data-power="load-data"]').click();
    await p.waitForFunction((id) => window.designForge.engine.getActivePage().nodes[id].dataSource, out.gridId, { timeout: 10000 });
    const r = await p.evaluate((id) => {
      const pg = window.designForge.engine.getActivePage();
      const g = pg.nodes[id];
      return { rows: g.repeatGrid.rows, names: g.childIds.map(c => pg.nodes[c].text?.content).filter(Boolean), ds: g.dataSource.rows };
    }, out.gridId);
    return { ok: out.section && r.rows === 3 && r.names.slice(0, 5).join('|') === 'Ada Lovelace|Grace Hopper|Linus Torvalds|Margaret Hamilton|Ken Thompson' && r.ds === 5, note: JSON.stringify(r) };
  });

  await test('Token modes: Light/Dark switcher recolours the page, a frame can stay dark, one undo', async () => {
    await p.evaluate(() => { const app = window.designForge; app.engine.getActivePage().nodes.F.style.fills[0].color = '#1e293b'; app.engine.setSelection([]); app.updateInspector(); });
    await p.locator('#docModeSwitcher [data-doc-mode="light"]').click();
    await wait(150);
    const light = await p.evaluate(() => window.designForge.engine.getActivePage().nodes.F.style.fills[0].color);
    await p.evaluate(() => { const app = window.designForge; app.engine.setSelection(['F']); app.updateInspector(); });
    await p.locator('#frameModeSelect').selectOption('dark');
    await wait(150);
    const frameDark = await p.evaluate(() => window.designForge.engine.getActivePage().nodes.F.style.fills[0].color);
    await undo(); await undo();
    const restored = await p.evaluate(() => window.designForge.engine.getActivePage().nodes.F.style.fills[0].color);
    return { ok: light !== '#1e293b' && frameDark === '#1e293b' && restored === '#1e293b', note: `${light} → ${frameDark} → ${restored}` };
  });

  await test('Embeds: pasting a YouTube link adds a playable embed; inspector and Copy as React show it', async () => {
    const r = await p.evaluate(() => {
      const app = window.designForge;
      app.engine.setSelection([]);
      app.handlePasteEvent({ clipboardData: { files: [], getData: t => (t === 'text/plain' ? 'https://youtu.be/dQw4w9WgXcQ' : '') }, preventDefault() {} });
      const id = app.engine.getSelection()[0];
      const node = app.engine.getNode(id);
      app.updateInspector();
      return { kind: node?.embed?.kind, poster: node?.style.fills.some(f => f.type === 'image' && f.url.includes('/api/snapshot/asset')), section: !!document.getElementById('embedSection'), react: app.copyAs('react') };
    });
    return { ok: r.kind === 'youtube' && r.poster && r.section && /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/.test(r.react), note: r.kind };
  });

  // A stand-in AI provider: records prompts, returns given operations after a short wait.
  const stubAi = (opsFn) => p.evaluate((src) => {
    const svc = window.designForge.ai.service;
    svc.__prompts = [];
    svc.getProvider = () => ({ isConfigured: true, name: 'stub', model: 'stub' });
    svc.plan = async (prompt) => {
      svc.__prompts.push(prompt);
      svc.__sawProgress = !!document.querySelector('.ai-canvas-progress');
      await new Promise(r => setTimeout(r, 150));
      return { plan: { operations: (0, eval)(`(${src})`)(prompt, window.designForge), explanation: 'Made the requested changes.' } };
    };
  }, opsFn.toString());

  await test('AI: explore directions puts restyled copies side by side; edits outside them are dropped', async () => {
    await stubAi((prompt) => {
      const ids = [...prompt.matchAll(/top-level frame (\S+)\)/g)].map(m => m[1]);
      return [
        ...ids.map((id, i) => ({ type: 'UpdateNode', nodeId: id, patch: { style: { fills: [{ type: 'solid', color: ['#dc2626', '#16a34a'][i], opacity: 1 }] }, transform: { x: 9999 } } })),
        { type: 'UpdateNode', nodeId: 'F', patch: { name: 'hijacked' } }
      ];
    });
    await p.evaluate(() => { const app = window.designForge; app.engine.setSelection(['F']); });
    await p.evaluate(() => window.designForge.aiRemix({ count: 2 }));
    const r = await p.evaluate(() => {
      const app = window.designForge;
      const pg = app.engine.getActivePage();
      const copies = pg.rootIds.filter(id => id !== 'F').map(id => pg.nodes[id]);
      return { n: copies.length, colors: copies.map(c => c.style.fills[0].color), xs: copies.map(c => c.transform.x), fName: pg.nodes.F.name, progress: app.ai.service.__sawProgress, prompt: app.ai.service.__prompts[0].includes('Bold and vibrant'), overlayGone: !document.querySelector('.ai-canvas-progress') };
    });
    return { ok: r.n === 2 && r.colors.join() === '#dc2626,#16a34a' && r.xs.join() === '580,1160' && r.fName === 'F' && r.progress && r.prompt && r.overlayGone, note: JSON.stringify(r) };
  });

  await test('AI: the agent addresses a comment pinned on a layer, replies in the thread and resolves it', async () => {
    await stubAi(() => [{ type: 'UpdateNode', nodeId: 'R', patch: { style: { cornerRadius: 20 } } }]);
    await p.evaluate(async () => {
      const app = window.designForge;
      const { addCommentToDoc } = await import('/src/engine/document.js');
      app.doc.comments = []; // other suites leave comments behind; this check counts exactly one
      app.engine.transact('comment', () => addCommentToDoc(app.doc, { text: 'Make this button rounder', nodeId: 'R', pageId: app.engine.getActivePage().id, x: 50, y: 50 }));
      app.engine.setSelection([]);
    });
    const label = await p.locator('#btnAiComments').textContent();
    await p.evaluate(() => window.designForge.addressCommentsWithAi());
    const r = await p.evaluate(() => {
      const app = window.designForge;
      const c = app.doc.comments.at(-1);
      return { radius: app.engine.getNode('R').style.cornerRadius, resolved: c.resolved, reply: c.messages.at(-1).author, prompt: app.ai.service.__prompts[0].includes('Make this button rounder') };
    });
    return { ok: /Address 1 comment/.test(label) && r.radius === 20 && r.resolved && r.reply === 'DesignForge AI' && r.prompt, note: `${label} ${JSON.stringify(r)}` };
  });

  await test('Tweak one layer by hand, then "Apply everywhere" changes the look-alikes; one undo', async () => {
    await p.evaluate(async () => {
      const app = window.designForge;
      const { createNode } = await import('/src/engine/document.js');
      const pg = app.engine.getActivePage();
      for (const [id, y] of [['R2', 150], ['R3', 260]]) {
        const n = createNode('rectangle', { name: id, parentId: 'F', transform: { x: 330, y, width: 100, height: 80 }, style: { fills: [{ type: 'solid', color: '#2563eb', opacity: 1 }] } });
        n.id = id; pg.nodes[id] = n; pg.nodes.F.childIds.push(id);
      }
      app.engine.setSelection(['R']);
      window.__radiiBefore = ['R2', 'R3', 'E'].map(id => app.engine.getNode(id).style.cornerRadius);
      app.engine.updateNode('R', { style: { cornerRadius: 16 } }, 'Round R');
    });
    const before = await p.evaluate(() => window.__radiiBefore);
    await p.locator('.ai-tweak-suggestion [data-tweak="apply"]').click();
    const r = await p.evaluate(() => ['R2', 'R3', 'E'].map(id => window.designForge.engine.getNode(id).style.cornerRadius));
    await undo();
    const back = await p.evaluate(() => ['R2', 'R3'].map(id => window.designForge.engine.getNode(id).style.cornerRadius));
    return { ok: r[0] === 16 && r[1] === 16 && r[2] === before[2] && back.join() === before.slice(0, 2).join(), note: `${before} → ${r} → ${back}` };
  });
}
