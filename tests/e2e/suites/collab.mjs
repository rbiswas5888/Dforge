/**
 * Live collaboration in separate browser windows (separate storage, like
 * separate people): share link, file hand-off, edits both ways, cursors and
 * a view-only link.
 */
const waitFor = async (page, fn, arg, timeout = 8000) => {
  await page.waitForFunction(fn, arg, { timeout, polling: 100 });
  return true;
};

export default async function collab(ctx, test) {
  // Alice is a fresh window with her own file open.
  const alice = await ctx.openEditor();
  const a = alice.page;
  let bob = null;
  let viewer = null;
  const ownerDocId = await a.evaluate(() => window.designForge.doc.id);
  await waitFor(a, () => window.designForge.collabClient.isConnected && window.designForge.collabClient.syncSnapshot);

  try {
    await test('editor share link hands the file to a new person', async () => {
      const link = await a.evaluate(() => window.designForge.collabClient.generateShareLink('editor').then(r => r.url || r.error));
      if (!/#project=.+&token=sh_/.test(link)) return { ok: false, note: `link: ${link}` };
      bob = await ctx.openEditor({ hash: link.slice(link.indexOf('#')) });
      await waitFor(bob.page, id => window.designForge.doc.id === id, ownerDocId, 15000);
      const names = await bob.page.evaluate(() => window.designForge.doc.pages.map(p => p.name).join(','));
      const aliceNames = await a.evaluate(() => window.designForge.doc.pages.map(p => p.name).join(','));
      return { ok: names === aliceNames, note: names };
    }, { fixture: false });

    await test("Alice's new layer appears for Bob", async () => {
      if (!bob) return { ok: false, note: 'no second window' };
      await bob.page.evaluate(id => window.designForge.engine.setActivePage(id), await a.evaluate(() => window.designForge.engine.getActivePage().id));
      await a.evaluate(async () => {
        const { createNode } = await import('/src/engine/document.js');
        const app = window.designForge;
        const node = createNode('rectangle', { name: 'From Alice', transform: { x: 30, y: 30, width: 120, height: 60 } });
        node.id = 'collab_rect';
        app.engine.addNode(node, null, 'Add rectangle');
      });
      await waitFor(bob.page, () => Object.values(window.designForge.engine.getActivePage().nodes).some(n => n.name === 'From Alice'));
      return true;
    }, { fixture: false });

    await test("Bob's move and rename reach Alice", async () => {
      await bob.page.evaluate(() => {
        const e = window.designForge.engine;
        e.updateNode('collab_rect', { name: 'Moved by Bob', transform: { x: 300 } }, 'Move');
      });
      await waitFor(a, () => {
        const n = window.designForge.engine.getActivePage().nodes.collab_rect;
        return n?.name === 'Moved by Bob' && n.transform.x === 300;
      });
      return true;
    }, { fixture: false });

    await test('deleting a layer is shared', async () => {
      const present = await bob.page.evaluate(() => Boolean(window.designForge.engine.getActivePage().nodes.collab_rect));
      if (!present) return { ok: false, note: 'layer never reached Bob' };
      await a.evaluate(() => window.designForge.engine.deleteNodes
        ? window.designForge.engine.deleteNodes(['collab_rect'])
        : window.designForge.engine.deleteNode('collab_rect'));
      await waitFor(bob.page, () => !window.designForge.engine.getActivePage().nodes.collab_rect);
      return true;
    }, { fixture: false });

    await test("Alice sees Bob's cursor and selection on the canvas", async () => {
      await bob.page.evaluate(() => {
        const app = window.designForge;
        const id = app.engine.getActivePage().rootIds[0];
        app.engine.setSelection([id]);
        app.collabClient.broadcastPresence({ x: 123, y: 45 }, [id]);
      });
      await waitFor(a, () => [...window.designForge.collabClient.peers.values()].some(p => p.cursor?.x === 123 && p.selection?.length === 1));
      return true;
    }, { fixture: false });

    await test('view-only link: viewer gets the file but cannot change it for others', async () => {
      const link = await a.evaluate(() => window.designForge.collabClient.generateShareLink('viewer').then(r => r.url || r.error));
      viewer = await ctx.openEditor({ hash: link.slice(link.indexOf('#')) });
      await waitFor(viewer.page, id => window.designForge.doc.id === id, ownerDocId, 15000);
      const role = await viewer.page.evaluate(() => window.designForge.collabClient.userRole);
      await viewer.page.evaluate(async () => {
        const { createNode } = await import('/src/engine/document.js');
        const node = createNode('rectangle', { name: 'Viewer edit' });
        window.designForge.engine.addNode(node, null, 'Add');
      });
      await viewer.page.waitForTimeout(600);
      const leaked = await a.evaluate(() => window.designForge.doc.pages.some(p => Object.values(p.nodes).some(n => n.name === 'Viewer edit')));
      return { ok: role === 'viewer' && !leaked, note: `role ${role}${leaked ? ', edit leaked' : ''}` };
    }, { fixture: false });

    await test('Bob undoing his own move keeps Alice\'s later colour on the same layer', async () => {
      if (!bob) return { ok: false, note: 'no second window' };
      await a.evaluate(async () => {
        const { createNode } = await import('/src/engine/document.js');
        const node = createNode('rectangle', { name: 'Shared', transform: { x: 40, y: 40, width: 80, height: 80 }, style: { fills: [{ type: 'solid', color: '#2563eb', opacity: 1 }] } });
        node.id = 'undo_rect';
        window.designForge.engine.addNode(node, null, 'Add');
      });
      await waitFor(bob.page, () => Boolean(window.designForge.engine.getActivePage().nodes.undo_rect));
      await bob.page.evaluate(() => window.designForge.engine.updateNode('undo_rect', { transform: { x: 400 } }, 'Move'));
      await waitFor(a, () => window.designForge.engine.getActivePage().nodes.undo_rect?.transform.x === 400);
      await a.evaluate(() => window.designForge.engine.updateNode('undo_rect', { style: { fills: [{ type: 'solid', color: '#ff0000', opacity: 1 }] } }, 'Colour'));
      await waitFor(bob.page, () => window.designForge.engine.getActivePage().nodes.undo_rect?.style.fills[0].color === '#ff0000');
      await bob.page.evaluate(() => window.designForge.engine.undo());
      await waitFor(a, () => window.designForge.engine.getActivePage().nodes.undo_rect?.transform.x === 40);
      const both = await Promise.all([a, bob.page].map(pg => pg.evaluate(() => { const n = window.designForge.engine.getActivePage().nodes.undo_rect; return `${n.transform.x} ${n.style.fills[0].color}`; })));
      return { ok: both.every(v => v === '40 #ff0000'), note: both.join(' / ') };
    }, { fixture: false });

    await test('Bob leaving is shown to Alice', async () => {
      const before = await a.evaluate(() => window.designForge.collabClient.peers.size);
      await bob.context.close();
      bob = null;
      await waitFor(a, n => window.designForge.collabClient.peers.size === n - 1, before);
      return true;
    }, { fixture: false });

    await test('without a link or the owner key, joining gives view-only access', async () => {
      // Claims to be the owner in the address, with no token.
      const intruder = await ctx.openEditor({ hash: `#project=${ownerDocId}&role=owner` });
      try {
        await waitFor(intruder.page, () => window.designForge.collabClient.userRole && window.designForge.collabClient.clientId, null, 15000);
        const role = await intruder.page.evaluate(() => window.designForge.collabClient.userRole);
        const link = await intruder.page.evaluate(() => window.designForge.collabClient.generateShareLink('editor'));
        return { ok: role === 'viewer' && !link.url && /owner/i.test(link.error || ''), note: `role ${role}; link: ${link.url || link.error}` };
      } finally {
        await intruder.context.close().catch(() => {});
      }
    }, { fixture: false });

    await test('the server keeps the file: a link works after everyone has closed it', async () => {
      const link = await a.evaluate(() => window.designForge.collabClient.generateShareLink('editor').then(r => r.url || r.error));
      await a.evaluate(async () => {
        const { createNode } = await import('/src/engine/document.js');
        const node = createNode('rectangle', { name: 'Last change' });
        window.designForge.engine.addNode(node, null, 'Add');
      });
      await a.waitForTimeout(500);
      await bob?.context.close().catch(() => {});
      bob = null;
      await viewer?.context.close().catch(() => {});
      viewer = null;
      await alice.context.close();
      const late = await ctx.openEditor({ hash: link.slice(link.indexOf('#')) });
      try {
        await waitFor(late.page, id => window.designForge.doc.id === id, ownerDocId, 15000);
        const has = await late.page.evaluate(() => window.designForge.doc.pages.some(p => Object.values(p.nodes).some(n => n.name === 'Last change')));
        const errs = late.errors.slice();
        return { ok: has && !errs.length, note: has ? 'file came from the server' : 'latest change missing' };
      } finally {
        await late.context.close().catch(() => {});
      }
    }, { fixture: false });

    await test('no errors in the other windows', async () => {
      const errs = [alice, viewer].filter(Boolean).flatMap(w => w.errors);  // collected even after a window closes
      return { ok: errs.length === 0, note: errs.join(' | ').slice(0, 200) };
    }, { fixture: false });
  } finally {
    await bob?.context.close().catch(() => {});
    await viewer?.context.close().catch(() => {});
    await alice.context.close().catch(() => {});
  }
}
