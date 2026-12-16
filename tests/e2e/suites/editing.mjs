/** Drawing tools and editing shortcuts, driven with the mouse and keyboard. */
export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

export default async function editing(ctx, test) {
  const { page: p, click, drag, state, select } = ctx;
  const key = async k => { await p.keyboard.press(k); await p.waitForTimeout(120); };
  const added = (a, b) => Object.keys(b.nodes).filter(id => !a.nodes[id]).map(id => b.nodes[id]);

  await test('pen: three clicks and Enter make a vector', async () => {
    const a = await state();
    await key('p'); await click(600, 50); await click(700, 60); await click(650, 140); await key('Enter');
    const n = added(a, await state());
    return { ok: n.length === 1 && n[0].type === 'vector', note: n.map(x => x.type).join() };
  });

  await test('pen: drag makes a curve, clicking the first point closes it', async () => {
    const a = await state();
    await key('p'); await click(600, 50);
    const q = await ctx.toScreen(700, 60);
    const r = await ctx.toScreen(740, 100);
    await p.mouse.move(q.x, q.y); await p.mouse.down(); await p.mouse.move(r.x, r.y, { steps: 4 }); await p.mouse.up();
    await click(650, 140); await click(600, 50);
    const n = added(a, await state())[0];
    const d = n?.vectorPaths?.[0]?.d || '';
    return { ok: /C/.test(d) && /Z/.test(d), note: d.slice(0, 60) };
  });

  await test('pencil (⇧P) drag draws a vector', async () => {
    const a = await state();
    await key('Shift+P'); await drag(600, 50, 720, 170);
    return added(a, await state())[0]?.type === 'vector';
  });

  await test('arrow (⇧L) drawn diagonally is rotated 45°', async () => {
    const a = await state();
    await key('Shift+L'); await drag(600, 50, 700, 150);
    const n = added(a, await state())[0];
    return { ok: n?.type === 'arrow' && Math.abs(n.transform.rotation - 45) < 1, note: `${n?.type} ${n?.transform.rotation}` };
  });

  await test('Shift while drawing makes a square', async () => {
    const a = await state();
    await key('r'); await drag(600, 50, 700, 110, ['Shift']);
    const n = added(a, await state())[0];
    return { ok: n && n.transform.width === n.transform.height, note: n && `${n.transform.width}×${n.transform.height}` };
  });

  await test('number key 5 sets 50% opacity', async () => {
    await select('R'); await key('5');
    return (await state()).nodes.R.opacity === 0.5;
  });

  await test('copy and paste properties (⌥⌘C / ⌥⌘V)', async () => {
    await select('R'); await key(`${MOD}+Alt+KeyC`); await select('E'); await key(`${MOD}+Alt+KeyV`);
    return (await state()).nodes.E.style.fills[0].color === '#2563eb';
  });

  await test('⌥⌘K creates a component, not the command palette', async () => {
    await select('R'); await key(`${MOD}+Alt+KeyK`);
    const s = await state();
    const palette = await p.evaluate(() => [...document.querySelectorAll('.command-palette, #commandPalette')].some(e => e.offsetParent));
    return { ok: s.nodes.R.isMainComponent === true && !palette, note: `main=${s.nodes.R.isMainComponent} palette=${palette}` };
  });

  await test('⌥⌘S subtracts instead of saving', async () => {
    await select('R', 'E'); await key(`${MOD}+Alt+KeyS`);
    return Object.values((await state()).nodes).some(n => n.type === 'boolean_group' || n.booleanOperation === 'subtract');
  });

  await test('⌘Y toggles outline view instead of redo', async () => {
    await key(`${MOD}+y`);
    const on = await p.evaluate(() => window.designForge.renderer.outlineViewOnly);
    await key(`${MOD}+y`);
    return on === true;
  });

  await test('undo and redo a move', async () => {
    await select('R');
    await key('Shift+ArrowRight');
    const moved = (await state()).nodes.R.transform.x;
    await key(`${MOD}+z`);
    const undone = (await state()).nodes.R.transform.x;
    await key(`${MOD}+Shift+z`);
    const redone = (await state()).nodes.R.transform.x;
    return { ok: moved === 50 && undone === 40 && redone === 50, note: `${moved} → ${undone} → ${redone}` };
  });

  await test('text inspector sets line height and letter spacing', async () => {
    await select('T');
    await p.waitForTimeout(150);
    await p.fill('#propLineHeight', '150%'); await p.press('#propLineHeight', 'Enter');
    await p.fill('#propLetterSpacing', '2'); await p.press('#propLetterSpacing', 'Enter');
    await p.waitForTimeout(150);
    const t = (await state()).nodes.T.text;
    return { ok: Number(t.lineHeight) === 1.5 && Number(t.letterSpacing) === 2, note: `lh=${t.lineHeight} ls=${t.letterSpacing}` };
  });
}
