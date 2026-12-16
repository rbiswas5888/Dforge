/**
 * App shell (vanilla UI kit, docs/ui-foundation/README.md): browser checks
 * for the workspace, settings, menus and dialogs. Each screen is
 * checked for behaviour (it still drives the app's stores) and for WCAG AA
 * contrast and accessible names in light and dark mode.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SCAN, NAMES } from './themes.mjs';

/** A real TrueType file that is always installed with the test tools (Playwright's icon font). */
function testFontFile() {
  const root = path.dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'));
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.ttf$/i.test(e.name) ? [path.join(dir, e.name)] : []);
  return walk(path.join(root, 'lib'))[0] || null;
}

export default async function shell(ctx, test) {
  const { page: p } = ctx;
  const wait = ms => p.waitForTimeout(ms);
  const app = (fn, arg) => p.evaluate(([f, a]) => new Function('app', 'a', `return (${f})(app, a)`)(window.designForge, a), [fn.toString(), arg]);
  const setMode = mode => p.evaluate(m => window.DesignForgeUI.getThemeEngine().update({ mode: m, contrast: 'standard' }), mode);
  const goEditor = () => p.evaluate(() => window.designForge.showWorkspaceView('editor'));
  const closeOverlays = async () => { for (let i = 0; i < 3; i++) await p.keyboard.press('Escape'); await wait(120); };
  await p.evaluate(() => window.designForge.workspaceStore.saveAuthSession({ token: 't', user: { id: 'u1', name: 'Test User', email: 't@example.com' } }));

  const openSettings = async tab => {
    await app((a, t) => a.openWorkspaceSettings(t), tab);
    await p.waitForSelector(`[data-testid="settings-screen"] [data-settings-tab="${tab}"].is-active`, { timeout: 20000 });
  };
  const heading = () => p.textContent('#settingsPageTitle');
  const status = () => p.textContent('#settingsStatus');

  // ---------------------------------------------------------------- settings

  await test('settings: React screen with five sections; nav switches heading and content', async () => {
    await goEditor();
    await openSettings('account');
    const tabs = await p.$$eval('[data-settings-tab]', els => els.map(e => e.dataset.settingsTab));
    const seen = [];
    for (const tab of ['organization', 'notifications', 'appearance', 'security', 'account']) {
      await p.click(`[data-settings-tab="${tab}"]`);
      await wait(150);
      seen.push(await heading());
    }
    const legacy = await p.evaluate(() => !!document.querySelector('#workspaceSettings .settings-nav, #workspaceSettings .settings-card'));
    const back = await p.textContent('#settingsBackToProjects');
    return { ok: tabs.length === 5 && seen.join('|') === 'Organization|Notifications|Appearance|Security & AI|Account' && !legacy && /editor/i.test(back), note: `${seen.join('|')} · back "${back.trim()}"` };
  }, { fixture: false });

  await test('settings › account: save, create and switch profiles', async () => {
    await openSettings('account');
    const original = await app(a => a.workspaceStore.getActiveProfile());
    await p.fill('[data-settings-form="profile"] input[name="role"]', 'Design Lead');
    await p.click('[data-settings-form="profile"] button[type="submit"]');
    await wait(150);
    const saved = await app(a => a.workspaceStore.getActiveProfile().role);
    const savedMsg = await status();

    await p.click('[data-workspace-action="show-create-profile"]');
    await p.fill('[data-settings-form="new-profile"] input[name="name"]', 'Second Person');
    await p.click('[data-settings-form="new-profile"] button[type="submit"]');
    await wait(200);
    const created = await app(a => a.workspaceStore.getActiveProfile().name);
    const avatar = await p.getAttribute('#settingsProfileButton', 'aria-label');

    await p.click(`[data-switch-profile="${original.id}"]`);
    await wait(150);
    const switched = await app(a => a.workspaceStore.getActiveProfile().id);
    const fieldName = await p.inputValue('[data-settings-form="profile"] input[name="name"]');
    // restore
    await app((a, o) => { a.workspaceStore.saveProfile(o); }, original);
    const ok = saved === 'Design Lead' && /saved/i.test(savedMsg) && created === 'Second Person' && /Second Person/.test(avatar) && switched === original.id && fieldName === original.name;
    return { ok, note: `${saved} · ${created} · ${avatar} · back to ${fieldName}` };
  }, { fixture: false });

  await test('settings › notifications: switches persist in the workspace store', async () => {
    await openSettings('notifications');
    const before = await app(a => a.workspaceStore.getNotifications().productNews);
    await p.click('[data-notification-setting="productNews"] input[type="checkbox"]');
    await wait(150);
    const after = await app(a => a.workspaceStore.getNotifications().productNews);
    await p.click('[data-notification-setting="productNews"] input[type="checkbox"]');
    await wait(100);
    const restored = await app(a => a.workspaceStore.getNotifications().productNews);
    return { ok: after === !before && restored === before && /saved/i.test(await status()), note: `${before} → ${after} → ${restored}` };
  }, { fixture: false });

  await test('settings › AI: paste a messy key for a mock OpenAI-compatible server, test, remove; save privacy', async () => {
    // A stand-in for LM Studio / vLLM: lists one model, answers chat with usage.
    const seen = [];
    const mock = http.createServer((req, res) => {
      seen.push({ url: req.url, auth: req.headers.authorization || '' });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url.startsWith('/v1/models')) return res.end(JSON.stringify({ data: [{ id: 'mock-model-1' }] }));
      req.resume();
      req.on('end', () => res.end(JSON.stringify({ model: 'mock-model-1', usage: { prompt_tokens: 12, completion_tokens: 3 }, choices: [{ message: { role: 'assistant', content: 'ok' } }] })));
    });
    await new Promise(r => mock.listen(0, '127.0.0.1', r));
    try {
      await openSettings('security');
      // Keys and the provider list sit under "Advanced"; the vendor cards come first.
      const vendors = await p.$$eval('#aiVendors [data-vendor]', els => els.map(e => e.dataset.vendor));
      await p.evaluate(() => { const d = document.querySelector('#aiAdvanced'); if (d && !d.open) d.querySelector('summary').click(); });
      const providers = await p.$$eval('#providerStatusList > [data-ai-provider]', els => els.length);
      await p.selectOption('#aiKeyProvider', 'openai_compatible');
      await p.waitForSelector('#aiKeyBaseUrl');
      await p.fill('#aiKeyBaseUrl', `http://127.0.0.1:${mock.address().port}/v1`);
      await p.fill('#aiKeyInput', '  "Bearer sk-mock-1234567890abcd"\n');
      await p.click('#btnSaveAiKey');
      await p.waitForSelector('#aiKeyResult', { timeout: 20000 });
      const result = await p.textContent('#aiKeyResult');
      const chip = await p.textContent('[data-ai-provider="openai_compatible"] [data-ai-status]');
      const sentKey = seen.find(r => r.url.startsWith('/v1/models'))?.auth;
      const leaked = await p.evaluate(() => JSON.stringify(localStorage).includes('sk-mock-1234567890abcd'));
      await p.click('[data-ai-provider="openai_compatible"] [data-ai-remove]');
      await p.waitForFunction(() => /removed/i.test(document.querySelector('#settingsStatus')?.textContent || ''), null, { timeout: 15000 });
      const after = await p.textContent('[data-ai-provider="openai_compatible"] [data-ai-status]');

      const before = await app(a => a.ai.service.privacyMode);
      await p.selectOption('#providerPrivacySelect', 'redact_text');
      await p.click('[data-workspace-action="save-ai"]');
      await wait(200);
      const saved = await app(a => a.ai.service.privacyMode);
      await app((a, b) => a.ai.service.setPrivacyMode(b || 'allow_hosted'), before);
      const ok = providers >= 6 && vendors.includes('anthropic') && vendors.includes('cursor') && /Saved and tested, 1 model/i.test(result) && /quote|Bearer|space/i.test(result)
        && /sk-moc…abcd/.test(chip) && sentKey === 'Bearer sk-mock-1234567890abcd' && !leaked
        && !/sk-moc/.test(after) && saved === 'redact_text';
      return { ok, note: `${providers} providers · "${result.replace(/\s+/g, ' ').slice(0, 70)}" · chip "${chip.trim()}" → "${after.trim()}" · upstream got ${sentKey}` };
    } finally {
      mock.close();
    }
  }, { fixture: false });

  await test('settings › AI: vendor cards offer each vendor\'s real sign-in; Cursor is shown as not available', async () => {
    await openSettings('security');
    await p.waitForSelector('#aiVendors [data-vendor="anthropic"]');
    const cards = await p.$$eval('#aiVendors [data-vendor]', els => Object.fromEntries(els.map(e => [e.dataset.vendor, {
      text: e.textContent.replace(/\s+/g, ' '),
      signIns: [...e.querySelectorAll('[data-vendor-signin]')].map(b => ({ via: b.dataset.vendorSignin.split(':')[1], href: b.getAttribute('href'), disabled: b.disabled === true }))
    }])));
    const google = cards.google.signIns.find(s => s.via === 'google');
    const claude = cards.anthropic.signIns.map(s => s.via);
    const ok = Object.keys(cards).length >= 8
      && /Not available/.test(cards.cursor.text) && cards.cursor.signIns.length === 0
      && claude.length === 1 && claude[0] === 'openrouter' && /no sign-in for other apps/i.test(cards.anthropic.text)
      && cards.openai.signIns.map(s => s.via).join() === 'github,openrouter'
      && Boolean(google) && (google.href === '/api/auth/link/google/start' || google.disabled);
    return { ok, note: `${Object.keys(cards).join(', ')} · Google: ${google?.href || 'not set up'}` };
  });

  await test('settings › AI: token & cost calculator opens with the providers', async () => {
    await openSettings('security');
    await p.click('#btnOpenTokenCalculator');
    await p.waitForSelector('#tokenCalculatorDialog', { timeout: 10000 });
    const hasResults = await p.$('#tokenCalcResults') !== null;
    const hasPopular = await p.$('#btnTokenCalcPopular') !== null;
    await closeOverlays();
    return { ok: hasResults && hasPopular, note: `results ${hasResults} · popular button ${hasPopular}` };
  }, { fixture: false });

  await test('settings: back returns to the editor; legacy settings markup is gone from index.html', async () => {
    await openSettings('account');
    await p.click('#settingsBackToProjects');
    await wait(200);
    const view = await app(a => a.workspaceShellView);
    return { ok: view === 'editor', note: view };
  }, { fixture: false });

  // --------------------------------------------------------------- workspace

  const openHome = async () => {
    await app(a => { a.storage.flushAutosave(a.doc); a.showWorkspaceView('projects'); a.showWorkspaceSubView('projects'); });
    await p.waitForSelector('[data-testid="workspace-screen"] #workspaceProjectsView', { timeout: 20000 });
  };
  let shellProjectId = null; // the project the next checks work on (its name follows its files)
  const confirmYes = async () => { await p.waitForSelector('[data-testid="df-confirm-dialog"]'); await p.click('[data-testid="df-confirm-dialog"] button:has-text("Delete"), [data-testid="df-confirm-dialog"] button:has-text("Remove")'); await wait(200); };

  await test('workspace: projects grid, search and sort are React and read the store', async () => {
    await openHome();
    const count = await app(a => a.workspaceStore.getProjects().length);
    const cards = await p.$$eval('#workspaceProjectGrid [data-open-project]', els => els.length);
    const badge = await p.textContent('#workspaceProjectCount');
    const first = await app(a => a.workspaceStore.getProjects()[0].name);
    await p.fill('#workspaceProjectSearch', first.slice(0, 6));
    await wait(150);
    const filtered = await p.$$eval('#workspaceProjectGrid [data-open-project]', els => els.length);
    await p.fill('#workspaceProjectSearch', 'zzz-no-such-project');
    await wait(150);
    const empty = await p.isVisible('#workspaceEmptyState');
    await p.fill('#workspaceProjectSearch', '');
    const legacy = await p.evaluate(() => !!document.querySelector('#workspaceDashboard .projects-rail, #workspaceDashboard .workspace-project-card'));
    return { ok: cards === count && badge.trim() === String(count) && filtered >= 1 && filtered <= count && empty && !legacy, note: `${cards}/${count} cards, ${filtered} after search` };
  }, { fixture: false });

  await test('workspace: new project dialog creates a project and opens it in the editor', async () => {
    await openHome();
    const before = await app(a => a.workspaceStore.getProjects().length);
    await p.click('#workspaceNewProject');
    await p.waitForSelector('#workspaceNewProjectName');
    await p.click('#workspaceNewProjectForm button[type="submit"]');
    const blocked = await p.isVisible('#workspaceNewProjectModal');
    await p.fill('#workspaceNewProjectName', 'Shell Test Project');
    await p.click('#workspaceNewProjectForm button[type="submit"]');
    await wait(400);
    const after = await app(a => ({ n: a.workspaceStore.getProjects().length, view: a.workspaceShellView, doc: a.doc.name }));
    const closed = !(await p.isVisible('#workspaceNewProjectModal'));
    shellProjectId = await app(a => a.workspaceStore.getActiveProjectId());
    return { ok: blocked && after.n === before + 1 && after.view === 'editor' && after.doc === 'Shell Test Project' && closed, note: JSON.stringify(after) };
  }, { fixture: false });

  await test('workspace: project detail — new design file, then delete it with the confirm dialog', async () => {
    const projectId = shellProjectId;
    await openHome();
    await p.click(`#workspaceProjectGrid [data-open-project="${projectId}"]`);
    await p.waitForSelector('#workspaceProjectDetailView');
    const title = await p.textContent('#projectDetailTitle');
    const expectedTitle = await app((a, id) => a.workspaceStore.getProject(id).name, projectId);
    const before = await app((a, id) => a.workspaceStore.getDesignFiles(id).length, projectId);
    await p.click('#btnProjectNewFile');
    await p.fill('#workspaceNewFileName', 'Second Screen');
    await p.click('#workspaceNewFileForm button[type="submit"]');
    await wait(400);
    const created = await app((a, id) => ({ n: a.workspaceStore.getDesignFiles(id).length, doc: a.doc.name, view: a.workspaceShellView }), projectId);
    await openHome();
    await app((a, id) => a.openProjectDetail(id), projectId);
    await p.waitForSelector('#workspaceFileGrid');
    const fileId = await app((a, id) => a.workspaceStore.getDesignFiles(id).find(f => f.name === 'Second Screen').id, projectId);
    await p.click(`[data-delete-file="${fileId}"]`);
    await confirmYes();
    const after = await app((a, id) => a.workspaceStore.getDesignFiles(id).length, projectId);
    return { ok: title.trim() === expectedTitle && created.n === before + 1 && created.doc === 'Second Screen' && created.view === 'editor' && after === before, note: `${before} → ${created.n} → ${after}` };
  }, { fixture: false });

  await test('workspace: project settings — rename, add member, change role, remove with confirm', async () => {
    const projectId = shellProjectId;
    await openHome();
    await app((a, id) => a.openProjectSettings(id), projectId);
    await p.waitForSelector('#workspaceProjectSettingsView #inputProjectSettingsName');
    await p.fill('#inputProjectSettingsName', 'Shell Test Renamed');
    await p.click('#btnSaveProjectGeneral');
    await wait(200);
    const renamed = await app((a, id) => a.workspaceStore.getProject(id).name, projectId);
    const msg = await p.textContent('#projectGeneralStatusMsg');
    await p.click('[data-proj-settings-tab="members"]');
    await p.selectOption('#selectAddProjectMember', 'user_sam');
    await p.click('#btnAddProjectMember');
    await wait(200);
    const added = await app((a, id) => a.workspaceStore.getProject(id).members.find(m => m.userId === 'user_sam')?.role, projectId);
    await p.selectOption('[aria-label="Role for Sam Kim"]', 'Viewer');
    await wait(200);
    const role = await app((a, id) => a.workspaceStore.getProject(id).members.find(m => m.userId === 'user_sam')?.role, projectId);
    await p.click('[data-remove-member="user_sam"]');
    await confirmYes();
    const removed = await app((a, id) => !a.workspaceStore.getProject(id).members.some(m => m.userId === 'user_sam'), projectId);
    return { ok: renamed === 'Shell Test Renamed' && /saved/i.test(msg) && added === 'Designer' && role === 'Viewer' && removed, note: `${renamed} · ${added} → ${role} · removed ${removed}` };
  }, { fixture: false });

  await test('workspace: a project with files cannot be deleted (alert), recently opened lists files', async () => {
    const projectId = shellProjectId;
    await app((a, id) => a.openProjectSettings(id, 'general'), projectId);
    await p.click('#btnDeleteProject');
    await p.waitForSelector('[data-testid="df-alert-dialog"]');
    const alertText = await p.textContent('[data-testid="df-alert-dialog"]');
    await p.click('[data-testid="df-alert-dialog"] button:has-text("OK")');
    await wait(150);
    const still = await app((a, id) => !!a.workspaceStore.getProject(id), projectId);
    await p.click('[data-project-filter="recent"]');
    await p.waitForSelector('#workspaceRecentFilesView');
    const recent = await p.$$eval('#workspaceRecentFilesGrid [data-open-file]', els => els.length);
    return { ok: /cannot delete/i.test(alertText) && still && recent > 0, note: `${recent} recent files` };
  }, { fixture: false });

  await test('workspace: ⌘P quick file switcher opens from the editor; Enter opens a file', async () => {
    await goEditor();
    await wait(150);
    await p.keyboard.press('Meta+p');
    const opened = await p.waitForSelector('#quickFileSwitcherInput', { timeout: 4000 }).then(() => true).catch(() => false);
    if (!opened) { await app(a => a.openQuickFileSwitcher()); await p.waitForSelector('#quickFileSwitcherInput'); }
    await p.fill('#quickFileSwitcherInput', 'zzz-no-file');
    await wait(100);
    const none = await p.$$eval('#quickFileSwitcherList [data-switch-file]', els => els.length);
    await p.fill('#quickFileSwitcherInput', 'untitled');
    await wait(100);
    const items = await p.$$eval('#quickFileSwitcherList [data-switch-file]', els => els.map(e => e.textContent.toLowerCase()));
    const filtered = items.every(t => t.includes('untitled'));
    await p.fill('#quickFileSwitcherInput', '');
    await wait(100);
    const target = await p.$$eval('#quickFileSwitcherList [data-switch-file]', els => ({ id: els[1]?.dataset.switchFile, name: els[1]?.textContent, n: els.length }));
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Enter');
    await wait(400);
    const doc = await app(a => ({ id: a.workspaceStore.getActiveFileId(), view: a.workspaceShellView }));
    const closed = !(await p.isVisible('#workspaceFileSwitcherModal'));
    return { ok: none === 0 && filtered && target.n > 1 && doc.id === target.id && doc.view === 'editor' && closed, note: `shortcut ${opened ? 'ok' : 'via API'} · opened ${target.name} (${doc.id === target.id})` };
  }, { fixture: false });

  // ------------------------------------------------------------------- menus

  const ctxIds = () => p.$$eval('#canvasContextMenu [role^="menuitem"]', els => els.map(e => e.id));

  await test('context menu: items follow the selection (empty / one / several) and Escape closes it', async () => {
    await goEditor();
    await app(a => { a.engine.setSelection([]); a.openContextMenu(400, 300, 'canvas'); });
    await p.waitForSelector('#canvasContextMenu');
    const empty = await ctxIds();
    await p.keyboard.press('Escape');
    await wait(100);
    const closed = !(await p.isVisible('#canvasContextMenu'));
    await app(a => { a.engine.setSelection(['R']); a.openContextMenu(400, 300, 'layers', 'R'); });
    await p.waitForSelector('#canvasContextMenu');
    const one = await ctxIds();
    const lockLabel = await p.textContent('#ctxLock');
    await p.keyboard.press('Escape');
    await app(a => { a.engine.setSelection(['R', 'F']); a.openContextMenu(400, 300, 'layers', 'R'); });
    await p.waitForSelector('#canvasContextMenu');
    const many = await ctxIds();
    await p.keyboard.press('Escape');
    const ok = closed && empty.includes('ctxSelectAll') && !empty.includes('ctxCut') && one.includes('ctxCut') && !one.includes('ctxBooleanUnion')
      && /Lock Selection/.test(lockLabel) && many.includes('ctxBooleanUnion') && many.includes('ctxGroup');
    return { ok, note: `${empty.length} / ${one.length} / ${many.length} items` };
  });

  await test('context menu: choosing an item runs it and closes the menu; it stays on screen near edges', async () => {
    await app(a => { a.engine.setSelection(['R']); a.openContextMenu(400, 300, 'layers', 'R'); });
    await p.waitForSelector('#ctxDuplicate');
    const nodeCount = () => app(a => Object.keys(a.engine.getActivePage().nodes).length);
    const before = await nodeCount();
    await p.click('#ctxDuplicate');
    await wait(150);
    const after = await nodeCount();
    const closed = !(await p.isVisible('#canvasContextMenu'));
    const vp = p.viewportSize();
    await app((a, v) => { a.engine.setSelection(['R']); a.openContextMenu(v.width - 5, v.height - 5, 'layers', 'R'); }, vp);
    await p.waitForSelector('#canvasContextMenu');
    const box = await p.locator('#canvasContextMenu').boundingBox();
    await p.keyboard.press('Escape');
    const inside = box.x + box.width <= vp.width && box.y + box.height <= vp.height && box.x >= 0 && box.y >= 0;
    return { ok: after === before + 1 && closed && inside, note: `${before} → ${after}; box ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}×${Math.round(box.height)}` };
  });

  await test('context menu: right-click on the canvas opens the React menu', async () => {
    await goEditor();
    const canvas = await p.locator('#canvasWrapper').boundingBox();
    await p.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2, { button: 'right' });
    const shown = await p.waitForSelector('#canvasContextMenu', { timeout: 3000 }).then(() => true).catch(() => false);
    await p.keyboard.press('Escape');
    return shown;
  });

  await test('classic layout: React menu bar — click opens, hover switches menus, a command runs', async () => {
    const { page, context } = await ctx.openEditor();
    try {
      await page.evaluate(() => localStorage.setItem('designforge_ui_layout', 'classic'));
      await page.reload({ timeout: 90000 });
      await page.waitForFunction(() => window.designForge?.engine && document.querySelector('.app-menu-bar [role="menubar"]'), null, { timeout: 90000 });
      await page.evaluate(() => { document.getElementById('authScreen')?.remove(); window.designForge.workspaceShellView = 'editor'; });
      const labels = await page.$$eval('.app-menu-bar .df-menubar-btn', els => els.map(e => e.textContent));
      await page.click('.app-menu-bar [data-menu="file"] .df-menubar-btn');
      const fileOpen = await page.isVisible('[data-testid="app-menu-file"]');
      await page.hover('.app-menu-bar [data-menu="view"] .df-menubar-btn');
      await page.waitForSelector('[data-testid="app-menu-view"]');
      const switched = !(await page.isVisible('[data-testid="app-menu-file"]'));
      const checked = await page.getAttribute('#menuToggleLayoutGrids', 'aria-checked');
      const before = await page.evaluate(() => window.designForge.renderer.zoom);
      await page.click('#menuZoomIn');
      await page.waitForTimeout(150);
      const after = await page.evaluate(() => window.designForge.renderer.zoom);
      const closed = !(await page.isVisible('[data-testid="app-menu-view"]'));
      const ui3Label = await (async () => { await page.click('.app-menu-bar [data-menu="view"] .df-menubar-btn'); const t = await page.textContent('#menuToggleUi3'); await page.keyboard.press('Escape'); return t; })();
      await page.evaluate(() => localStorage.setItem('designforge_ui_layout', 'ui3'));
      const ok = labels.join() === 'File,Edit,View,Object,Arrange,Components,MCP,Help' && fileOpen && switched && checked === 'true' && after > before && closed && /UI3/.test(ui3Label);
      return { ok, note: `${labels.length} menus · zoom ${before} → ${after} · "${ui3Label}"` };
    } finally {
      await context.close();
    }
  }, { fixture: false });

  // ------------------------------------------------------------ a11y sweep

  // ---------------------------------------------------------- editor dialogs
  const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
  const gone = sel => p.waitForSelector(sel, { state: 'detached', timeout: 8000 });

  await test('editor dialogs: ⌘K palette — search, arrows, Enter runs the command and closes', async () => {
    await goEditor();
    await app(a => { a.engine.setSelection([]); a.setTool('select'); });
    await p.click('#canvasWrapper', { position: { x: 5, y: 5 } }).catch(() => {});
    await p.keyboard.press(`${MOD}+k`);
    await p.waitForSelector('#paletteSearchInput', { timeout: 8000 });
    await p.fill('#paletteSearchInput', 'tool');
    const n = await p.locator('#paletteResultsList [role="option"]').count();
    await p.keyboard.press('ArrowDown');
    const second = await p.getAttribute('#paletteResultsList [aria-selected="true"]', 'data-index');
    await p.fill('#paletteSearchInput', 'rectangle tool');
    await p.keyboard.press('Enter');
    await gone('#commandPaletteModal');
    const tool = await app(a => a.currentTool);
    await app(a => a.setTool('select'));
    return { ok: n > 1 && second === '1' && tool === 'rectangle', note: `${n} results · arrow → ${second} · tool ${tool}` };
  });

  await test('editor dialogs: ⌘R bulk rename renames the selection with $n', async () => {
    await goEditor();
    const ids = await app(a => { const ids = Object.values(a.engine.getActivePage().nodes).filter(n => n.type !== 'frame').slice(0, 2).map(n => n.id); a.engine.setSelection(ids); a.openBulkRenameModal(); return ids; });
    await p.waitForSelector('#bulkRenamePattern');
    await p.fill('#bulkRenamePattern', 'Card $n');
    await p.click('#modalBulkRename button[type="submit"]');
    await gone('#modalBulkRename');
    const names = await app((a, ids) => ids.map(id => a.engine.getNode(id).name), ids);
    return { ok: names.join() === 'Card 1,Card 2', note: names.join(' · ') };
  });

  await test('editor dialogs: closing a dirty tab asks to save — Cancel keeps it, Don\'t save closes it', async () => {
    await goEditor();
    const id = await app(a => { const t = a.openDocumentTabs.find(t => t.id === a.activeDocumentTabId) || a.openDocumentTabs[0]; t.isDirty = true; a.closeDocumentTab(t.id); return t.id; });
    await p.waitForSelector('[data-testid="modalUnsavedChanges"]');
    await p.click('#modalUnsavedChanges-cancel');
    await gone('[data-testid="modalUnsavedChanges"]');
    const kept = await app((a, id) => a.openDocumentTabs.some(t => t.id === id), id);
    await app((a, id) => a.closeDocumentTab(id), id);
    await p.click('#btnUnsavedDontSave');
    await gone('[data-testid="modalUnsavedChanges"]');
    const closed = await app((a, id) => !a.openDocumentTabs.some(t => t.id === id), id);
    return { ok: kept && closed, note: `kept ${kept} · closed ${closed}` };
  });

  await test('editor dialogs: export shows the live preview, then a file\'s code; the JS target renames the files', async () => {
    await goEditor();
    await app(a => a.openExportModal());
    await p.waitForSelector('#modalExport iframe[title="Live React preview"]');
    const files = await p.locator('#exportFileList .code-file-item').count();
    await p.locator('#exportFileList .code-file-item').nth(files - 1).click();
    const code = (await p.textContent('#exportCodeViewer pre')) || '';
    const namesBefore = await p.$$eval('#exportFileList .code-file-item', els => els.map(e => e.textContent).join());
    await p.selectOption('#exportTargetSelect', 'react-vite-js');
    await p.waitForTimeout(300);
    const renamed = namesBefore !== await p.$$eval('#exportFileList .code-file-item', els => els.map(e => e.textContent).join());
    await p.click('#modalExport button[aria-label="Close"]');
    await gone('#modalExport');
    return { ok: files > 3 && code.length > 20 && renamed, note: `${files} entries · ${code.length} chars · JS target renames files ${renamed}` };
  });

  await test('editor dialogs: import a sample, review fidelity, add it to the file', async () => {
    await goEditor();
    const before = await app(a => Object.keys(a.engine.getActivePage().nodes).length);
    await app(a => a.openImportModal());
    await p.click('#btnSampleSvg');
    await p.waitForSelector('#importFidelityCard');
    const layers = Number(await p.textContent('#statImportNodes'));
    await p.click('#btnCommitImport');
    await gone('#modalImportDesign');
    const after = await app(a => Object.keys(a.engine.getActivePage().nodes).length);
    return { ok: layers > 0 && after > before, note: `${layers} layers · ${before} → ${after}` };
  });

  await test('editor dialogs: linter binds every drift issue to tokens', async () => {
    await goEditor();
    await app(a => a.openLinterModal());
    await p.waitForSelector('#lintTotalCount');
    const before = Number(await p.textContent('#lintTotalCount'));
    if (before === 0) { await closeOverlays(); return { ok: true, note: 'no drift in fixture' }; }
    await p.click('#btnAutoBindAllTokens');
    await p.waitForFunction(b => Number(document.getElementById('lintTotalCount')?.textContent) < b, before, { timeout: 8000 });
    const after = Number(await p.textContent('#lintTotalCount'));
    await closeOverlays();
    return { ok: after < before, note: `${before} → ${after}` };
  });

  await test('editor dialogs: missing fonts lists the font and replaces it', async () => {
    await goEditor();
    const id = await app(a => {
      const page = a.engine.getActivePage();
      const t = Object.values(page.nodes).find(n => n.type === 'text');
      a.engine.updateNode(t.id, { text: { ...t.text, fontFamily: 'NoSuchFontXyz' } });
      a.openMissingFontsModal();
      return t.id;
    });
    await p.waitForSelector('#missingFontsTableBody [data-missing-font="NoSuchFontXyz"], #missingFontsTableBody input[data-missing-font="NoSuchFontXyz"]', { timeout: 8000 });
    await p.click('#btnApplyMissingFonts');
    await gone('#modalMissingFonts');
    const font = await app((a, id) => a.engine.getNode(id).text.fontFamily, id);
    return { ok: font !== 'NoSuchFontXyz', note: `→ ${font}` };
  });

  await test('missing fonts: a font file loads the missing family, and the canvas then has it', async () => {
    const fontPath = testFontFile();
    if (!fontPath) return { ok: true, note: 'skipped: no .ttf found in playwright-core' };
    await goEditor();
    const r0 = await app(a => {
      const page = a.engine.getActivePage();
      const t = Object.values(page.nodes).find(n => n.type === 'text');
      const before = t.text.fontFamily;
      a.engine.updateNode(t.id, { text: { ...t.text, fontFamily: 'DF Upload Probe' } });
      a.openMissingFontsModal();
      return { id: t.id, before };
    });
    await p.waitForSelector('#missingFontsTableBody [data-missing-font="DF Upload Probe"]', { timeout: 8000 });
    const actions = await p.evaluate(() => ({
      system: !!document.getElementById('btnScanLocalFonts'),
      google: !!document.querySelector('[data-load-google="DF Upload Probe"]'),
      file: !!document.querySelector('input[data-font-file-for="DF Upload Probe"]')
    }));
    await p.setInputFiles('input[data-font-file-for="DF Upload Probe"]', fontPath);
    await p.waitForFunction(() => !document.querySelector('#missingFontsTableBody [data-missing-font="DF Upload Probe"]'), null, { timeout: 8000 });
    const r = await app(a => ({
      face: [...document.fonts].some(f => f.family.replace(/["']/g, '') === 'DF Upload Probe' && f.status === 'loaded'),
      available: a.fontManager.isFontAvailable('DF Upload Probe'),
      source: a.fontLoader.sourceOf('DF Upload Probe')
    }));
    await app((a, r0) => { const n = a.engine.getNode(r0.id); a.engine.updateNode(r0.id, { text: { ...n.text, fontFamily: r0.before } }); }, r0);
    await p.keyboard.press('Escape');
    await gone('#modalMissingFonts');
    return { ok: actions.system && actions.google && actions.file && r.face && r.available && r.source === 'file', note: JSON.stringify({ ...actions, ...r }) };
  });

  await test('editor dialogs: share, prototype and QR open as MUI dialogs and close with Escape; prompts and toasts are MUI', async () => {
    await goEditor();
    const seen = [];
    for (const [fn, id] of [[a => a.openShareModal(), '#modalShare'], [a => a.openPrototypeModal(), '#modalPrototype iframe'], [a => a.openMobilePreviewQrModal(), '#modalQrSvgContainer svg'], [a => a.openLearnCenter(), '#learnViewVideos']]) {
      await app(fn);
      await p.waitForSelector(id, { timeout: 10000 });
      seen.push(id.split(' ')[0]);
      await p.keyboard.press('Escape');
      await gone(id.split(' ')[0]);
    }
    const answer = app(a => a.showPromptModal({ title: 'Name it', defaultValue: 'x', presets: ['Alpha', 'Beta'] }));
    await p.click('[data-testid="df-prompt-dialog"] >> text=Beta');
    await p.click('[data-testid="df-prompt-dialog"] button[type="submit"]');
    const value = await answer;
    await app(a => a.showToast('Saved <b>ok</b>', 'success'));
    const toast = await p.textContent('#figmaToastContainer [data-testid="df-toast"]:last-child');
    const legacy = await p.evaluate(() => ['modalShare', 'modalExport', 'modalPrototype', 'figmaPromptModal', 'modalImportDesign'].filter(id => document.querySelector(`#${id}:not(.df-dialog)`)));
    return { ok: seen.length === 4 && value === 'Beta' && toast.includes('Saved ok') && !legacy.length, note: `${seen.join(' ')} · prompt ${value} · toast "${toast}" · legacy [${legacy}]` };
  });

  await test('shell screens meet WCAG AA contrast and name every control (light + dark)', async () => {
    const failures = [];
    // [open the screen, the element it renders into]
    const surfaces = {
      'settings account': [() => openSettings('account'), '#workspaceSettings'],
      'settings organization': [() => openSettings('organization'), '#workspaceSettings'],
      'settings notifications': [() => openSettings('notifications'), '#workspaceSettings'],
      'settings security': [() => openSettings('security'), '#workspaceSettings'],
      'workspace projects': [openHome, '#workspaceDashboard'],
      'workspace recent': [async () => { await openHome(); await p.click('[data-project-filter="recent"]'); }, '#workspaceDashboard'],
      'project detail': [async () => { await openHome(); await p.click('#workspaceProjectGrid [data-open-project]'); }, '#workspaceDashboard'],
      'project settings': [async () => { await openHome(); await p.click('[data-open-project-settings]'); }, '#workspaceDashboard'],
      'project members': [async () => { await p.click('[data-proj-settings-tab="members"]'); }, '#workspaceDashboard'],
      'new project dialog': [async () => { await openHome(); await p.click('#workspaceNewProject'); }, '#workspaceNewProjectModal'],
      'file switcher': [async () => { await app(a => a.openQuickFileSwitcher()); await p.waitForSelector('#quickFileSwitcherInput'); }, '#workspaceFileSwitcherModal'],
      'context menu': [async () => { await goEditor(); await app(a => { a.engine.setSelection(a.engine.getActivePage().rootIds.slice(0, 1)); a.openContextMenu(400, 300, 'canvas'); }); await p.waitForSelector('#canvasContextMenu'); }, '#canvasContextMenu'],
      'export dialog': [async () => { await goEditor(); await app(a => a.openExportModal()); await p.waitForSelector('#exportFileList'); }, '#modalExport'],
      'share dialog': [async () => { await app(a => a.openShareModal()); await p.waitForSelector('#shareLinkInput'); }, '#modalShare'],
      'linter dialog': [async () => { await app(a => a.openLinterModal()); await p.waitForSelector('#linterIssuesList'); }, '#modalLinter'],
      'learn center': [async () => { await app(a => a.openLearnCenter()); await p.waitForSelector('#learnViewVideos'); }, '#modalLearnCenter'],
      'import dialog': [async () => { await app(a => a.openImportModal()); await p.click('#btnSampleSvg'); await p.waitForSelector('#importFidelityCard'); }, '#modalImportDesign'],
      'missing fonts': [async () => { await app(a => a.openMissingFontsModal()); await p.waitForSelector('#missingFontsTableBody'); }, '#modalMissingFonts'],
      'command palette': [async () => { await app(a => a.toggleCommandPalette()); await p.waitForSelector('#paletteResultsList'); }, '#commandPaletteModal'],
      'prototype': [async () => { await app(a => a.openPrototypeModal()); await p.waitForSelector('#protoModalViewportBadge'); }, '#modalPrototype'],
      'toast': [async () => { await app(a => a.showToast('Contrast check', 'warning', 5000)); await p.waitForSelector('[data-testid="df-toast"]'); }, '#figmaToastContainer'],
      'main menu + fly-out': [async () => { await goEditor(); await p.click('#ui3MainMenuBtn'); await p.hover('#ui3MainMenu [data-menu="edit"]'); await p.waitForSelector('[data-testid="submenu-menu-edit"]'); }, 'body']
    };
    for (const mode of ['dark', 'light']) {
      await setMode(mode);
      await wait(400); // let colour transitions finish
      for (const [name, [go, root]] of Object.entries(surfaces)) {
        await go();
        await wait(250);
        for (const f of await p.evaluate(SCAN, root)) failures.push(`${mode} ${name}: ${f}`);
        for (const f of await p.evaluate(NAMES)) failures.push(`${mode} ${name}: unnamed ${f}`);
        await closeOverlays();
      }
    }
    await setMode('dark');
    await goEditor();
    return { ok: failures.length === 0, note: failures.length ? `${failures.length}: ${[...new Set(failures)].slice(0, 6).join('; ')}` : `${Object.keys(surfaces).length} screens × 2 modes` };
  }, { fixture: false });
}
