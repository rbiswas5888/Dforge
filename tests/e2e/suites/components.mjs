/** Main components, instances, overrides, variants and constraints. */
import { MOD } from './editing.mjs';

export default async function components(ctx, test) {
  const { page: p, drag, state, select } = ctx;
  const key = async k => { await p.keyboard.press(k); await p.waitForTimeout(150); };
  const update = (id, patch) => p.evaluate(([id, patch]) => window.designForge.engine.updateNode(id, patch, 'test'), [id, patch]);

  await test('main edits reach instances, overrides are kept, undo works', async () => {
    await select('R'); await key(`${MOD}+Alt+KeyK`); await key(`${MOD}+d`);
    let s = await state();
    const inst = Object.values(s.nodes).find(n => n.mainNodeId === 'R');
    if (!inst) return { ok: false, note: 'no instance' };
    await update('R', { style: { cornerRadius: 30 }, transform: { width: 150 } });
    s = await state(); const a = s.nodes[inst.id];
    await update(inst.id, { style: { cornerRadius: 2 } });
    await update('R', { style: { cornerRadius: 40, fills: [{ type: 'solid', color: '#ff0000', opacity: 1 }] } });
    s = await state(); const b = s.nodes[inst.id];
    await key(`${MOD}+z`); s = await state(); const c = s.nodes[inst.id];
    return {
      ok: a.style.cornerRadius === 30 && a.transform.width === 150 && b.style.cornerRadius === 2 && b.style.fills[0].color === '#ff0000' && c.style.fills[0].color === '#2563eb',
      note: `r=${a.style.cornerRadius} w=${a.transform.width}; override r=${b.style.cornerRadius}; undo ${c.style.fills[0].color}`
    };
  });

  await test('instance children follow, reset overrides and detach', async () => {
    await select('F'); await key(`${MOD}+Alt+KeyK`); await key(`${MOD}+d`);
    let s = await state();
    const inst = Object.values(s.nodes).find(n => n.mainNodeId === 'F');
    const kids = inst.childIds.length;
    await update('T', { text: { content: 'Changed' } });
    s = await state();
    const t = s.nodes[inst.id].childIds.map(id => s.nodes[id]).find(n => n.mainNodeId === 'T');
    await p.evaluate(() => window.designForge.engine.deleteNodes(['E']));
    s = await state(); const kids2 = s.nodes[inst.id].childIds.length;
    await update(inst.id, { style: { cornerRadius: 1 } });
    await p.evaluate(id => window.designForge.engine.resetOverrides(id), inst.id);
    s = await state(); const r = s.nodes[inst.id].style.cornerRadius;
    await p.evaluate(id => window.designForge.engine.detachInstance(id), inst.id);
    s = await state();
    return { ok: kids === 3 && t?.text.content === 'Changed' && kids2 === 2 && r === s.nodes.F.style.cornerRadius && !s.nodes[inst.id].mainNodeId, note: `kids ${kids}->${kids2}` };
  });

  await test('combine as variants and swap from the inspector', async () => {
    await select('R'); await key(`${MOD}+Alt+KeyK`); await select('E'); await key(`${MOD}+Alt+KeyK`);
    await select('R', 'E'); await p.locator('#btnCombineVariants').click(); await p.waitForTimeout(200);
    await select('R'); await key(`${MOD}+d`);
    const id = (await state()).selection[0];
    await p.waitForTimeout(200);
    const options = await p.locator('#propSwapVariant option').count();
    await p.locator('#propSwapVariant').selectOption('E'); await p.waitForTimeout(200);
    const s = await state();
    return { ok: options === 2 && s.nodes[id].mainNodeId === 'E', note: `options=${options} main=${s.nodes[id].mainNodeId}` };
  });

  await test('constraints: right-pinned layer moves when the frame is resized', async () => {
    await select('R'); await p.waitForTimeout(150);
    await p.locator('#propConstraintH').selectOption('right');
    await select('F'); await drag(500, 400, 600, 400);
    let s = await state(); const x = s.nodes.R.transform.x;
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(150);
    s = await state();
    return { ok: x === 140 && s.nodes.R.transform.x === 40, note: `x=${x} after undo ${s.nodes.R.transform.x}` };
  });

  await test('constraints: typing a new width stretches a left-right layer', async () => {
    await update('E', { constraints: { horizontal: 'left-right' } });
    await select('F'); await p.locator('#propW').fill('600'); await p.locator('#propW').press('Enter'); await p.waitForTimeout(200);
    return (await state()).nodes.E.transform.width === 180;
  });
}
