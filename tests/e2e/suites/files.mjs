/** New-file template, project thumbnails and version history. */
import { MOD } from './editing.mjs';

export default async function files(ctx, test) {
  const { page: p } = ctx;

  await test('a new file has Cover, Desktop, Tablet, Mobile, Components and Archive', async () => {
    await p.click('#btnNewDocumentTab'); await p.waitForTimeout(500);
    const r = await p.evaluate(() => {
      const app = window.designForge;
      const size = pg => pg.rootIds.map(id => `${pg.nodes[id].transform.width}x${pg.nodes[id].transform.height}`).join();
      return { pages: app.doc.pages.map(pg => pg.name).join(), active: app.engine.getActivePage().name, sizes: app.doc.pages.slice(1, 4).map(size).join(' ') };
    });
    return { ok: r.pages === 'Cover,Desktop,Tablet,Mobile,Components,Archive' && r.active === 'Desktop' && r.sizes === '1440x1024 768x1024 375x812', note: `${r.active}; ${r.sizes}` };
  }, { fixture: false });

  await test('after opening another file the inspector shows and edits that file', async () => {
    await p.evaluate(() => window.designForge.engine.setSelection(['R']));
    await p.waitForTimeout(150);
    await p.fill('#propW', '150'); await p.press('#propW', 'Enter');
    const w = await p.evaluate(() => window.designForge.engine.getNode('R').transform.width);
    return { ok: w === 150, note: `R width ${w}` };
  });

  await test('the cover is the project card thumbnail', async () => {
    await p.evaluate(() => {
      const app = window.designForge;
      app.workspaceStore.saveAuthSession({ token: 't', user: { id: 'u1', name: 'Test User', email: 'test@example.com' } });
      app.storage.flushAutosave(app.doc);
      app.showWorkspaceView('projects');
    });
    await p.waitForTimeout(500);
    const thumbs = await p.evaluate(() => document.querySelectorAll('img.workspace-project-thumb').length);
    await p.evaluate(() => window.designForge.showWorkspaceView('editor'));
    await p.waitForTimeout(200);
    return { ok: thumbs > 0, note: `${thumbs} thumbnails` };
  }, { fixture: false });

  await test('version history: save, edit, restore, undo the restore', async () => {
    await p.evaluate(() => localStorage.removeItem('designforge_versions_' + window.designForge.doc.id));
    await p.evaluate(() => window.designForge.openVersionHistory()); await p.waitForTimeout(150);
    await p.fill('#versionLabelInput', 'Baseline'); await p.press('#versionLabelInput', 'Enter'); await p.waitForTimeout(150);
    await p.evaluate(() => window.designForge.engine.updateNode('R', { style: { fills: [{ type: 'solid', color: '#ff0000', opacity: 1 }] } }, 'x'));
    const listed = await p.evaluate(() => [...document.querySelectorAll('.version-item strong')].map(e => e.textContent));
    await p.click('[data-version-id] [data-version-restore]'); await p.waitForTimeout(200);
    const restored = await p.evaluate(() => window.designForge.engine.getNode('R').style.fills[0].color);
    await p.keyboard.press('Escape'); await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(150);
    const undone = await p.evaluate(() => window.designForge.engine.getNode('R').style.fills[0].color);
    return { ok: listed.includes('Baseline') && restored === '#2563eb' && undone === '#ff0000', note: `${restored} → ${undone}` };
  });
}
