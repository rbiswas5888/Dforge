/** Prototype player: transitions, spring easing, hover-to-navigate, editing connections. */
import { MOD } from './editing.mjs';

export default async function prototype(ctx, test) {
  const { page: p, drag } = ctx;
  const wait = ms => p.waitForTimeout(ms);

  // Adds frame G to the right of F and opens the player on F.
  const play = (interaction) => p.evaluate(async (interaction) => {
    const app = window.designForge;
    const pg = app.engine.getActivePage();
    const { createNode } = await import('/src/engine/document.js');
    const g = createNode('frame', { name: 'G', transform: { x: 700, y: 0, width: 500, height: 400 }, style: { fills: [{ type: 'solid', color: '#7c3aed', opacity: 1 }] } });
    g.id = 'G';
    pg.nodes.G = g;
    pg.rootIds.push('G');
    pg.nodes.R.interactions = [interaction];
    app.engine.setSelection(['F']);
    app.openPrototypeModal();
  }, interaction);
  // The player is the iframe inside the prototype dialog, once it shows a screen.
  // It is reached through the page (contentDocument), not Playwright's frame
  // object: Firefox's driver keeps the reused srcdoc iframe at about:blank.
  const player = async () => {
    await p.waitForFunction(() => document.querySelector('#modalPrototype iframe')?.contentDocument?.querySelector('#deviceScreen > .prototype-frame [data-node-id="R"]'), null, { timeout: 10000 }).catch(async () => {
      const what = await p.evaluate(() => { const d = document.querySelector('#modalPrototype iframe')?.contentDocument; return { screen: !!d?.getElementById('deviceScreen'), frames: [...(d?.querySelectorAll('.prototype-frame') || [])].map(f => f.dataset.frameId) }; });
      throw new Error(`player not ready: ${JSON.stringify(what)}`);
    });
    return {
      // Runs fn inside the player's window.
      evaluate: (fn, arg) => p.evaluate(([src, a]) => document.querySelector('#modalPrototype iframe').contentWindow.eval(`(${src})(${JSON.stringify(a ?? null)})`), [fn.toString(), arg]),
      // A real mouse click at the centre of an element inside the player.
      click: async (selector) => {
        const at = await p.evaluate(sel => {
          const frame = document.querySelector('#modalPrototype iframe');
          const box = frame.getBoundingClientRect();
          const r = frame.contentDocument.querySelector(sel).getBoundingClientRect();
          return { x: box.x + frame.clientLeft + r.x + r.width / 2, y: box.y + frame.clientTop + r.y + r.height / 2 };
        }, selector);
        await p.mouse.click(at.x, at.y);
      }
    };
  };
  const shownFrame = f => f.evaluate(() => document.querySelector('#deviceScreen > .prototype-frame:not([data-outgoing])')?.dataset.frameId);
  const close = () => p.evaluate(() => window.designForge.closeModal?.('modalPrototype'));

  for (const animation of ['move-in-left', 'slide-out-right', 'push']) {
    await test(`${animation} plays with the custom curve and lands on the target`, async () => {
      await play({ trigger: 'click', action: 'navigate', targetId: 'G', animation, duration: 400, easing: 'custom', easingCurve: [0.2, 0.8, 0.2, 1] });
      const f = await player();
      await f.click('[data-node-id="R"]'); await wait(120);
      const easings = await f.evaluate(() => [...document.querySelectorAll('#deviceScreen > .prototype-frame')].flatMap(e => e.getAnimations().map(a => a.effect.getTiming().easing)));
      await wait(500);
      const end = await shownFrame(f);
      await close();
      return { ok: end === 'G' && easings.length > 0 && easings.every(e => e.startsWith('cubic-bezier(0.2')), note: `${end} ${easings.join()}` };
    });
  }

  await test('spring easing plays as a sampled linear() curve with its settle time', async () => {
    await play({ trigger: 'click', action: 'navigate', targetId: 'G', animation: 'move-in-left', easing: 'spring', spring: { mass: 1, stiffness: 600, damping: 15 } });
    const f = await player();
    await f.click('[data-node-id="R"]'); await wait(80);
    const timing = await f.evaluate(() => [...document.querySelectorAll('#deviceScreen > .prototype-frame')].flatMap(e => e.getAnimations().map(a => { const t = a.effect.getTiming(); return { easing: t.easing.slice(0, 12), duration: t.duration }; })));
    await wait(1300);
    const end = await shownFrame(f);
    await close();
    return { ok: end === 'G' && timing.length > 0 && timing.every(t => t.easing.startsWith('linear(') && t.duration > 300 && t.duration < 3000), note: JSON.stringify(timing[0]) };
  });

  await test('hover-to-navigate returns when the pointer leaves', async () => {
    await p.mouse.move(2, 2); // not already resting over the hotspot
    await play({ trigger: 'hover', action: 'navigate', targetId: 'G', animation: 'instant' });
    const f = await player();
    const frameBox = await p.evaluate(() => { const fr = document.querySelector('#modalPrototype iframe'); const b = fr.getBoundingClientRect(); return { x: b.x + fr.clientLeft, y: b.y + fr.clientTop }; });
    const r = await f.evaluate(() => { const b = document.querySelector('[data-node-id="R"]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await p.mouse.move(frameBox.x + r.x - 200, frameBox.y + r.y); await wait(100);
    await p.mouse.move(frameBox.x + r.x, frameBox.y + r.y, { steps: 5 }); await wait(300);
    const over = await shownFrame(f);
    await p.mouse.move(frameBox.x + 8, frameBox.y + 8, { steps: 8 }); await wait(400);
    const after = await shownFrame(f);
    await close();
    return { ok: over === 'G' && after === 'F', note: `${over} → ${after}` };
  });

  await test('drag a connection end to re-point it, drop on empty canvas to remove, undo', async () => {
    await p.evaluate(async () => {
      const app = window.designForge;
      const pg = app.engine.getActivePage();
      const { createNode } = await import('/src/engine/document.js');
      for (const [id, y] of [['G', 0], ['H', 500]]) {
        const n = createNode('frame', { name: id, transform: { x: 700, y, width: 300, height: 300 } });
        n.id = id; pg.nodes[id] = n; pg.rootIds.push(id);
      }
      pg.nodes.R.interactions = [{ trigger: 'click', action: 'navigate', targetId: 'G' }];
      app.setAxiomMode('prototype');
      app.renderer.showPrototypeLinks = true;
      app.renderer.zoom = 0.6; app.renderer.panX = 100; app.renderer.panY = 100;
      app.engine.setSelection([]);
      app.renderer.render();
    });
    await wait(200);
    await drag(700, 40, 800, 600);
    const a = await p.evaluate(() => window.designForge.engine.getNode('R').interactions.map(i => i.targetId).join());
    await drag(700, 540, 600, 900);
    const b = await p.evaluate(() => window.designForge.engine.getNode('R').interactions.length);
    await p.keyboard.press(`${MOD}+z`); await wait(150);
    const c = await p.evaluate(() => window.designForge.engine.getNode('R').interactions.map(i => i.targetId).join());
    await p.evaluate(() => window.designForge.setAxiomMode('design'));
    return { ok: a === 'H' && b === 0 && c === 'H', note: `${a} / ${b} / ${c}` };
  });

  await test('prototype panel: custom spring shows mass, stiffness, damping and its duration', async () => {
    await p.evaluate(() => {
      const app = window.designForge;
      app.engine.getActivePage().nodes.R.interactions = [{ trigger: 'click', action: 'navigate', targetId: 'F', animation: 'dissolve', easing: 'ease-out' }];
      app.engine.setSelection(['R']);
      app.rightSidebarModeSwitcher('prototype');
      app.updatePrototypePanel();
    });
    await wait(200);
    await p.locator('.sel-easing').first().selectOption('spring');
    await wait(250);
    const fields = await p.locator('.sel-spring-stiffness').count();
    await p.locator('.sel-spring-stiffness').first().fill('600');
    await p.locator('.sel-spring-stiffness').first().press('Enter');
    await wait(250);
    const r = await p.evaluate(() => ({ spring: window.designForge.engine.getNode('R').interactions[0].spring, duration: document.querySelector('.spring-duration')?.textContent }));
    await p.evaluate(() => window.designForge.rightSidebarModeSwitcher('design'));
    return { ok: fields === 1 && r.spring?.stiffness === 600 && /ms/.test(r.duration || ''), note: `${JSON.stringify(r.spring)} ${r.duration}` };
  });
}
