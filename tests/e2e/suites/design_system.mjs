/**
 * Design system: tokens, variables and components end to end, and device frames.
 *
 * Tokens live in the registry (doc.designSystem); doc.tokens is the derived
 * list the canvas features read. These checks cover the paths that used to
 * lose data or skip undo.
 */

export default async function designSystem(ctx, test) {
  const { page: p } = ctx;
  const wait = ms => p.waitForTimeout(ms);
  const ev = (fn, arg) => p.evaluate(fn, arg);
  const prompt = async value => {
    await p.waitForSelector('#df-prompt-input');
    await p.fill('#df-prompt-input', value);
    await p.click('[data-testid="df-prompt-dialog"] button[type="submit"]');
    await wait(200);
  };
  const studio = async view => {
    await ev(v => { const a = window.designForge; a.showWorkspaceView?.('editor'); a.setAxiomMode?.('system'); a.dsUi.renderView(v); }, view);
    await wait(150);
  };
  const leaveStudio = () => ev(() => window.designForge.setAxiomMode?.('design'));
  const gridRow = async (view, text) => {
    await p.locator(`[data-testid="${view}"] input[type="search"]`).first().fill(text);
    await wait(400);
    return p.locator(`[data-testid="${view}"] tr.df-ds-row`, { hasText: text });
  };
  const designTab = () => ev(() => { const a = window.designForge; a.setAxiomMode?.('design'); a.rightSidebarModeSwitcher?.('design'); });

  await test('a token added from the inspector is kept by the registry, and undo removes it', async () => {
    await designTab();
    await ev(() => { const a = window.designForge; a.engine.setSelection([]); a.updateInspector(); });
    await p.click('#btnInspAddToken'); await prompt('#123456');
    const r = await ev(() => {
      const a = window.designForge;
      const inRegistry = a.dsRegistry.getAllTokens().some(t => t.value === '#123456');
      a.dsRegistry.addToken('color', 'Probe / Other', '#ABCDEF'); // rebuilds doc.tokens
      const kept = a.linter.getAllTokens().some(t => t.value === '#123456');
      a.engine.undo(); a.engine.undo();
      return { inRegistry, kept, undone: !a.dsRegistry.getAllTokens().some(t => t.value === '#123456') };
    });
    return { ok: r.inRegistry && r.kept && r.undone, note: JSON.stringify(r) };
  });

  await test('editing a token re-colours bound layers; a used token cannot be deleted without a replacement', async () => {
    await designTab();
    await ev(() => { const a = window.designForge; a.dsRegistry.addToken('color', 'Brand / Bindable', '#6D28D9'); a.engine.setSelection(['R']); });
    await p.click('.fill-paint-card .btn-toggle-fill-more'); await p.click('.fill-paint-card .btn-bind-token'); await prompt('Brand / Bindable');
    const r = await ev(() => {
      const a = window.designForge;
      const t = a.dsRegistry.findTokenByName('Brand / Bindable');
      const bound = a.engine.getNode('R').style.fills[0].tokenId === t.id;
      a.dsRegistry.updateToken(t.id, { value: '#DC2626' });
      const recoloured = a.engine.getNode('R').style.fills[0].color;
      a.engine.undo();
      const undone = a.engine.getNode('R').style.fills[0].color;
      let blocked = false;
      try { a.dsRegistry.deleteToken(t.id); } catch { blocked = true; }
      return { bound, recoloured, undone, blocked, users: a.dsRegistry.findTokenDependents(t.id).length };
    });
    return { ok: r.bound && r.recoloured === '#DC2626' && r.undone.toUpperCase() === '#6D28D9' && r.blocked && r.users === 1, note: JSON.stringify(r) };
  });

  await test('light/dark token values survive design-system edits', async () => {
    const r = await ev(() => {
      const a = window.designForge;
      a.switchDocumentMode('light');
      const before = a.linter.getAllTokens().filter(t => t.valuesByMode).length;
      a.dsRegistry.addToken('color', 'Probe / Mode', '#010101');
      const after = a.linter.getAllTokens().filter(t => t.valuesByMode).length;
      a.switchDocumentMode('dark');
      return { before, after };
    });
    return { ok: r.before > 0 && r.after >= r.before, note: JSON.stringify(r) };
  });

  await test('DTCG export then import updates tokens instead of duplicating them', async () => {
    const r = await ev(() => {
      const a = window.designForge;
      const n = a.dsRegistry.getAllTokens().length;
      a.dsRegistry.importFromDTCG(a.dsRegistry.exportToDTCG());
      return { n, after: a.dsRegistry.getAllTokens().length };
    });
    return { ok: r.after === r.n, note: JSON.stringify(r) };
  });

  await test('Studio › Tokens: create, edit inline, search, delete with replacement', async () => {
    await studio('tokens');
    await p.click('#btnDsAddToken');
    await p.fill('#dsNewTokenName', 'Studio / Accent');
    await p.fill('#dsNewTokenValue', '#0EA5E9');
    await p.click('#btnDsCommitToken'); await wait(250);
    await ev(() => { const a = window.designForge; const t = a.dsRegistry.findTokenByName('Studio / Accent'); const f = a.engine.getNode('E').style.fills[0]; a.engine.updateNode('E', { style: { fills: [{ ...f, color: t.value, tokenId: t.id, tokenName: t.name }] } }, 'bind'); });
    await studio('tokens');
    const row = await gridRow('ds-tokens-view', 'Studio / Accent');
    const found = await row.count();
    await row.locator('[data-field="value"]').dblclick();
    await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type('#F97316'); await p.keyboard.press('Enter'); await wait(300);
    const edited = await ev(() => window.designForge.engine.getNode('E').style.fills[0].color);
    await (await gridRow('ds-tokens-view', 'Studio / Accent')).locator('button[aria-label^="Delete"]').click();
    await p.click('#btnDsConfirmDeleteToken'); await wait(250);
    const after = await ev(() => { const a = window.designForge; const f = a.engine.getNode('E').style.fills[0]; return { gone: !a.dsRegistry.findTokenByName('Studio / Accent'), reboundTo: f.tokenName }; });
    await leaveStudio();
    return { ok: found === 1 && edited === '#F97316' && after.gone && after.reboundTo && after.reboundTo !== 'Studio / Accent', note: JSON.stringify({ found, edited, ...after }) };
  });

  await test('Studio › Variables: create, search; a linked variable follows its token', async () => {
    await studio('variables');
    await p.click('#btnDsAddVariable');
    await p.fill('#dsNewVariableName', 'button/background');
    await p.fill('#dsNewVariableValue', '#22C55E');
    await p.click('#btnDsCommitVariable'); await wait(250);
    const rows = await (await gridRow('ds-variables-view', 'button/background')).count();
    const linked = await ev(() => {
      const a = window.designForge;
      const tok = a.dsRegistry.addToken('color', 'Link / Probe', '#000000');
      const v = a.dsRegistry.addVariable('link/probe', 'color', '#000000', { linkedTokenId: tok.id });
      a.dsRegistry.updateToken(tok.id, { value: '#FFFFFF' });
      return a.dsRegistry.system.variables[v.id].value;
    });
    await leaveStudio();
    return { ok: rows === 1 && linked === '#FFFFFF', note: JSON.stringify({ rows, linked }) };
  });

  await test('components: create from one or several layers, instances follow the main, undo', async () => {
    await designTab();
    const r = await ev(() => {
      const a = window.designForge; const e = a.engine;
      e.setSelection(['R']); a.createComponentFromSelection();
      e.setSelection(['R']); a._inspectorController.component.createInstance();
      const inst = e.getSelection()[0];
      e.updateNode('R', { style: { cornerRadius: 12 } }, 'main');
      const follows = e.getNode(inst).style.cornerRadius === 12;
      e.updateNode(inst, { opacity: 0.5 }, 'override');
      e.updateNode('R', { opacity: 0.9 }, 'main');
      const kept = e.getNode(inst).opacity === 0.5;
      e.resetOverrides(inst);
      const reset = e.getNode(inst).opacity === 0.9;
      const before = a.doc.components.length;
      e.setSelection(['E', 'T']); a.createComponentFromSelection();
      const wrapped = e.getNode(e.getSelection()[0]);
      const multi = { created: a.doc.components.length - before, children: wrapped?.childIds?.length, main: !!wrapped?.isMainComponent };
      e.undo();
      const undone = a.doc.components.length === before && e.getNode('E').parentId === 'F';
      return { follows, kept, reset, multi, undone };
    });
    return { ok: r.follows && r.kept && r.reset && r.multi.created === 1 && r.multi.children === 2 && r.multi.main && r.undone, note: JSON.stringify(r) };
  });

  await test('Assets lists a new local component without a refresh', async () => {
    const r = await ev(() => {
      const a = window.designForge;
      a.engine.updateNode('E', { name: 'Avatar Badge' }, 'rename');
      a.engine.createComponentFromNode('E');
      return (document.getElementById('assetsLibrarySections')?.textContent || '').includes('Avatar Badge');
    });
    return { ok: r, note: `listed=${r}` };
  });

  await test('frame tool: device list with search creates a device-sized frame', async () => {
    await designTab();
    await ev(() => window.designForge.setTool('frame'));
    const all = await p.locator('#frameDevicePicker .frame-device-btn').count();
    await p.fill('#frameDeviceSearch', 'pixel');
    const hits = await p.locator('#frameDevicePicker .frame-device-btn').count();
    await p.locator('#frameDevicePicker [data-device="pixel-9"]').click(); await wait(150);
    const r = await ev(() => { const a = window.designForge; const n = a.engine.getNode(a.engine.getSelection()[0]); return { name: n.name, w: n.transform.width, h: n.transform.height, device: n.metadata?.device, pickerClosed: !a.framePickerOpen }; });
    return { ok: all > 30 && hits >= 1 && hits < all && r.w === 412 && r.h === 923 && r.device === 'pixel-9' && r.pickerClosed, note: JSON.stringify({ all, hits, ...r }) };
  });

  await test('device frames: add from the canvas panel in landscape; resize and rotate a selected frame', async () => {
    await designTab();
    await ev(() => { const a = window.designForge; a.engine.setSelection([]); a.updateInspector(); });
    await p.locator('#canvasDeviceSelect').selectOption('ipad-mini');
    await p.getByRole('button', { name: 'Landscape' }).click();
    await p.click('#btnAddDeviceFrame'); await wait(150);
    const added = await ev(() => { const a = window.designForge; const t = a.engine.getNode(a.engine.getSelection()[0]).transform; return [t.width, t.height]; });
    await ev(() => window.designForge.engine.setSelection(['F']));
    await p.locator('#frameDeviceSelect').selectOption('iphone-16-pro');
    const resized = await ev(() => { const t = window.designForge.engine.getNode('F').transform; return [t.width, t.height]; });
    await p.click('#btnFrameRotate');
    const rotated = await ev(() => { const t = window.designForge.engine.getNode('F').transform; return [t.width, t.height]; });
    const matched = await p.locator('#frameDeviceSelect').inputValue();
    return {
      ok: added.join() === '1133,744' && resized.join() === '874,402' && rotated.join() === '402,874' && matched === 'iphone-16-pro',
      note: JSON.stringify({ added, resized, rotated, matched })
    };
  });

  await test('start panel: blank frame lists every device type and creates a device frame', async () => {
    await designTab();
    const back = await ev(() => {
      // The suite runs signed out, so the Studio helper's showWorkspaceView('editor') leaves the
      // view flag on 'auth' while the editor stays on screen; the panel only shows in the editor.
      const a = window.designForge; a.workspaceShellView = 'editor'; const src = a.engine.getActivePage();
      const pg = { ...JSON.parse(JSON.stringify(src)), id: 'pg_start_probe', name: 'Start probe', rootIds: [], nodes: {} };
      a.doc.pages.push(pg); a.engine.setActivePage(pg.id); a.renderer.render(); a.updateStartPanel?.();
      return src.id;
    });
    await wait(150);
    const shown = await ev(() => { const el = document.getElementById('startPanel'); const r = el?.getBoundingClientRect(); const hit = r && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); const a = window.designForge; return { shell: a.workspaceShellView, presenting: a.isPresenting, roots: a.engine.getActivePage()?.rootIds?.length, hidden: el?.hidden, top: hit?.closest('#startPanel') ? 'panel' : (hit?.id || hit?.className || String(hit)) }; });
    if (shown.hidden !== false) return { ok: false, note: `start panel not shown: ${JSON.stringify(shown)}` };
    const cats = await p.locator('#startPanel [data-frame-cat]').count();
    const phones = await p.locator('#startFrameDevices [data-frame]').count();
    await p.locator('#startPanel [data-frame-cat="watch"]').click();
    const watches = await p.locator('#startFrameDevices [data-frame]').count();
    const label = (await p.locator('#startFrameDevices [data-frame="apple-watch-46"]').innerText()).replace(/\s+/g, ' ');
    await p.locator('#startFrameDevices [data-frame="apple-watch-46"]').click(); await wait(150);
    const r = await ev(() => {
      const a = window.designForge; const n = a.engine.getNode(a.engine.getSelection()[0]);
      return { w: n?.transform.width, h: n?.transform.height, device: n?.metadata?.device, hidden: document.getElementById('startPanel').hidden };
    });
    await ev(id => { const a = window.designForge; a.engine.setActivePage(id); a.doc.pages = a.doc.pages.filter(pg => pg.id !== 'pg_start_probe'); a.renderer.render(); }, back);
    return { ok: cats === 7 && phones === 12 && watches === 3 && label.includes('208×248 pt · 416×496 px @2x') && r.w === 208 && r.h === 248 && r.device === 'apple-watch-46' && r.hidden, note: JSON.stringify({ cats, phones, watches, label, ...r }) };
  });
}
