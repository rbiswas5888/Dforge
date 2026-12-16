/**
 * The UI3-style shell: no top bar, controls in the panel headers, a main
 * menu with fly-outs, and the Dev Mode switch in the tool bar.
 */
import { MOD } from './editing.mjs';

export default async function ui3(ctx, test) {
  const { page: p } = ctx;
  const wait = ms => p.waitForTimeout(ms);

  await test('UI3: top bar and status bar are hidden; file name, search, Share and zoom sit in the panels', async () => {
    const r = await p.evaluate(() => {
      const shown = sel => { const e = document.querySelector(sel); return !!e && e.getBoundingClientRect().width > 0; };
      const inside = (id, panel) => !!document.getElementById(panel)?.contains(document.getElementById(id));
      return {
        ui3: document.body.classList.contains('ui3'),
        topBar: shown('.global-command-bar'),
        statusBar: shown('.axiom-status-bar'),
        title: inside('projectTitleInput', 'leftNavigatorSidebar') && shown('#projectTitleInput'),
        search: inside('btnOpenCommandPalette', 'leftNavigatorSidebar'),
        share: inside('btnTopShare', 'rightSidebar') && shown('#btnTopShare'),
        zoom: inside('zoomPercentText', 'rightSidebar'),
        canvasTop: Math.round(document.getElementById('canvasWrapper').getBoundingClientRect().top)
      };
    });
    return { ok: r.ui3 && !r.topBar && !r.statusBar && r.title && r.search && r.share && r.zoom && r.canvasTop < 60, note: JSON.stringify(r) };
  });

  await test('UI3: main menu opens, View flies out, a command runs and closes the menu', async () => {
    await p.locator('#ui3MainMenuBtn').click();
    const opened = await p.locator('#ui3MainMenu').isVisible();
    await p.locator('#ui3MainMenu [data-menu="view"]').hover();
    const flyout = p.locator('[data-testid="submenu-menu-view"]');
    await flyout.waitFor({ state: 'visible' });
    const box = await flyout.boundingBox();
    const menuBox = await p.locator('#ui3MainMenu').boundingBox();
    const zoomBefore = await p.evaluate(() => window.designForge.renderer.zoom);
    await flyout.locator('#menuZoomIn').click();
    await wait(150);
    const closed = await p.locator('#ui3MainMenu').isHidden();
    const zoomAfter = await p.evaluate(() => window.designForge.renderer.zoom);
    return { ok: opened && box.x >= menuBox.x + menuBox.width - 8 && closed && zoomAfter > zoomBefore, note: `${zoomBefore} → ${zoomAfter}` };
  });

  await test('UI3: main menu keyboard — arrows open a fly-out, Escape closes it and returns focus', async () => {
    await p.locator('#ui3MainMenuBtn').click();
    await p.waitForSelector('#ui3MainMenu');
    // The menu focuses its first item on the next animation frame.
    const focused = await p.waitForFunction(() => document.activeElement?.closest('#ui3MainMenu') != null, null, { timeout: 3000 }).then(() => true, () => false);
    await p.locator('#ui3MainMenu [data-menu="edit"]').focus();
    await p.keyboard.press('ArrowRight');
    const inFlyout = await p.waitForFunction(() => !!document.activeElement?.closest('[data-testid="submenu-menu-edit"]'), null, { timeout: 3000 }).then(() => true, () => false);
    await p.keyboard.press('ArrowLeft');
    await wait(100);
    const back = await p.evaluate(() => document.activeElement?.dataset.menu);
    await p.keyboard.press('Escape');
    await wait(100);
    const closed = await p.locator('#ui3MainMenu').isHidden();
    const returned = await p.evaluate(() => document.activeElement?.id);
    return { ok: focused && inFlyout && back === 'edit' && closed && returned === 'ui3MainMenuBtn', note: JSON.stringify({ focused, inFlyout, back, returned }) };
  });

  await test('UI3: header popovers (collaborators, Agents, More) open whole and on screen; Escape closes them', async () => {
    const box = sel => p.evaluate((s) => {
      const el = document.querySelector(s); if (!el) return null;
      const r = el.getBoundingClientRect();
      const panel = document.getElementById('ui3RightHead')?.closest('aside, .right-panel, [class*="panel"]');
      return { onScreen: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.width > 200,
        // A popover inside the right panel gets clipped by it.
        inPanel: !!panel?.contains(el), w: Math.round(r.width), x: Math.round(r.left) };
    }, sel);
    await p.click('#collaboratorAvatarsContainer .collab-avatar-pill');
    await p.waitForSelector('#multiUserDropdownMenu', { timeout: 3000 });
    const people = await box('#multiUserDropdownMenu');
    await p.keyboard.press('Escape');
    const peopleClosed = !(await p.$('#multiUserDropdownMenu'));
    await p.click('#btnAgentReview');
    await p.waitForSelector('#agentReviewPanel', { state: 'visible', timeout: 3000 });
    const agents = await box('#agentReviewPanel');
    await p.keyboard.press('Escape');
    const agentsClosed = await p.$eval('#agentReviewPanel', el => el.hidden);
    await p.click('.top-action-menu-trigger');
    await wait(200);
    const emptyHeadings = await p.$$eval('.top-action-menu-section', els => els.filter(e => getComputedStyle(e).display !== 'none' && !e.querySelector(':scope > :not(.top-action-menu-heading)')).length);
    await p.click('.top-action-menu-trigger');
    const ok = people?.onScreen && !people.inPanel && peopleClosed && agents?.onScreen && agentsClosed && emptyHeadings === 0;
    return { ok, note: JSON.stringify({ people, peopleClosed, agents, agentsClosed, emptyHeadings }) };
  });

  await test('UI3: the Dev switch in the tool bar turns Dev Mode on and off', async () => {
    const sw = p.locator('#ui3DevModeToggle');
    await sw.click();
    const on = await p.evaluate(() => ({ dev: window.designForge.isDevMode, aria: document.getElementById('ui3DevModeToggle').getAttribute('aria-checked') }));
    await sw.click();
    const off = await p.evaluate(() => ({ dev: window.designForge.isDevMode, aria: document.getElementById('ui3DevModeToggle').getAttribute('aria-checked') }));
    return { ok: on.dev && on.aria === 'true' && !off.dev && off.aria === 'false', note: JSON.stringify({ on, off }) };
  });

  await test('UI3: after a narrow resize the main menu still holds the app menus', async () => {
    const vp = p.viewportSize();
    await p.setViewportSize({ width: 1100, height: 800 });
    await wait(200);
    await p.locator('#ui3MainMenuBtn').click();
    const menus = await p.$$eval('#ui3MainMenu [data-menu]', els => els.map(e => e.dataset.menu).join());
    await p.keyboard.press('Escape');
    await p.setViewportSize(vp);
    await wait(200);
    return { ok: menus === 'file,edit,view,object,arrange,components,mcp,help', note: menus };
  });

  await test('UI3: hiding the panels shows a "Show UI" button; it and ⌘\\ both bring them back', async () => {
    const panels = () => p.evaluate(() => ['leftNavigatorSidebar', 'rightSidebar'].map(id => document.getElementById(id).getBoundingClientRect().width > 0));
    await p.locator('#ui3HideUi').click();
    const hidden = await panels();
    const btnShown = await p.locator('#ui3ShowUiBtn').isVisible();
    const label = await p.locator('#ui3ShowUiBtn').textContent();
    await p.locator('#ui3ShowUiBtn').click();
    const back = await panels();
    const btnGone = await p.locator('#ui3ShowUiBtn').isHidden();
    await p.evaluate(() => window.designForge.toggleUI());
    const viaShortcutHidden = await p.locator('#ui3ShowUiBtn').isVisible();
    await p.locator('#canvasWrapper').click({ position: { x: 600, y: 600 } });
    await p.keyboard.press(`${MOD}+Backslash`);
    const viaShortcutBack = await panels();
    const ok = hidden.every(v => !v) && btnShown && /Show UI/.test(label) && /\\/.test(label)
      && back.every(Boolean) && btnGone && viaShortcutHidden && viaShortcutBack.every(Boolean);
    if (!viaShortcutBack.every(Boolean)) await p.evaluate(() => { if (window.designForge.uiHidden) window.designForge.toggleUI(); });
    return { ok, note: JSON.stringify({ hidden, btnShown, back, viaShortcutBack }) };
  });
}
