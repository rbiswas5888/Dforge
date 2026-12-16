/**
 * DesignForge UI foundation (Theme Engine + vanilla UI kit) — browser acceptance checks.
 * Light / dark / system across workspaces, persistence, presets and custom
 * colours reaching kit components, interface icons, dialogs / inputs / menus /
 * tables in both modes, and a canvas that stays independent of the UI kit.
 */
import { SCAN, NAMES } from './themes.mjs';

export default async function uiFoundation(ctx, test) {
  const { page: p } = ctx;
  const wait = ms => p.waitForTimeout(ms);
  const engine = (fn, arg) => p.evaluate(([f, a]) => new Function('e', 'a', `return (${f})(e, a)`)(window.DesignForgeUI.getThemeEngine(), a), [fn.toString(), arg]);
  const cssVar = name => p.evaluate(n => getComputedStyle(document.body).getPropertyValue(n).trim(), name);
  const token = name => engine((e, n) => e.getSnapshot().tokens.values[n], name);
  const resetAppearance = () => engine(e => { e.cancelPreview(); e.reset(); e.setMode('dark'); });
  const goEditor = () => p.evaluate(() => window.designForge.showWorkspaceView('editor'));
  // Settings screens are behind the (local) sign-in; use a test session like the themes suite.
  await p.evaluate(() => window.designForge.workspaceStore.saveAuthSession({ token: 't', user: { id: 'u1', name: 'Test User', email: 't@example.com' } }));
  const closeOverlays = async () => { for (let i = 0; i < 3; i++) await p.keyboard.press('Escape'); await wait(150); };

  await test('the UI kit starts before the shell (no framework root)', async () => {
    const info = await p.evaluate(() => ({
      api: typeof window.DesignForgeUI?.mountInspector,
      style: !!document.getElementById('df-theme-engine'),
      cls: document.body.classList.contains('df-theme'),
      frameworkRoot: !!document.getElementById('df-mui-root') || !!document.querySelector('[class*="Mui"]')
    }));
    return { ok: info.api === 'function' && info.style && info.cls && !info.frameworkRoot, note: JSON.stringify(info) };
  }, { fixture: false });

  await test('light and dark mode restyle the whole app (legacy CSS + body classes)', async () => {
    await engine(e => e.setMode('light'));
    const light = { panel: await cssVar('--bg-panel'), text: await cssVar('--text-main'), cls: await p.evaluate(() => document.body.className) };
    await engine(e => e.setMode('dark'));
    const dark = { panel: await cssVar('--bg-panel'), text: await cssVar('--text-main'), cls: await p.evaluate(() => document.body.className) };
    const ok = light.panel !== dark.panel && light.text !== dark.text && /theme-axiom-light/.test(light.cls) && /theme-axiom-dark/.test(dark.cls);
    return { ok, note: `${light.panel}/${dark.panel}` };
  });

  await test('system mode follows the operating system', async () => {
    await engine(e => e.setMode('system'));
    // Media-query change events are delivered in the page's rendering step;
    // poll on animation frames so headless Chrome runs one.
    const follow = async scheme => {
      await p.emulateMedia({ colorScheme: scheme });
      await p.waitForFunction(s => window.DesignForgeUI.getThemeEngine().getSnapshot().resolvedMode === s, scheme, { polling: 'raf', timeout: 5000 }).catch(() => {});
      return engine(e => e.getSnapshot().resolvedMode);
    };
    const a = await follow('light');
    const b = await follow('dark');
    const cls = await p.evaluate(() => document.body.className);
    await resetAppearance();
    return { ok: a === 'light' && b === 'dark' && /theme-axiom-dark/.test(cls), note: `${a} → ${b}` };
  });

  await test('appearance persists across a reload, painted before the app starts (no flash)', async () => {
    const { page, context } = await ctx.openEditor({ colorScheme: 'dark' });
    try {
      await page.evaluate(() => { const e = window.DesignForgeUI.getThemeEngine(); e.update({ mode: 'light', presetId: 'rose' }); });
      // Record what the page looks like before any module runs.
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          window.__firstPaint = { mode: document.documentElement.dataset.dfMode, css: document.getElementById('df-theme-engine')?.textContent.slice(0, 120) || '', cls: document.body.className };
        }, { once: true });
      });
      await page.reload();
      await page.waitForFunction(() => window.designForge?.renderer, null, { timeout: 90000 });
      const first = await page.evaluate(() => window.__firstPaint);
      const after = await page.evaluate(() => window.DesignForgeUI.getThemeEngine().getSettings());
      const ok = first?.mode === 'light' && /preset=rose/.test(first.css) && /theme-axiom-light/.test(first.cls) && after.presetId === 'rose' && after.mode === 'light';
      return { ok, note: JSON.stringify(first) };
    } finally {
      await context.close();
    }
  }, { fixture: false });

  await test('colour presets update legacy CSS and kit components', async () => {
    await engine(e => e.setPreset('indigo'));
    const before = await cssVar('--brand-accent');
    await engine(e => e.setPreset('emerald'));
    const after = await cssVar('--brand-accent');
    const tokenValue = await token('color.action.primary');
    await p.evaluate(() => window.designForge.openWorkspaceSettings('account'));
    const primaryButton = '[data-testid="settings-screen"] .df-btn-primary';
    await p.waitForSelector(primaryButton, { state: 'attached', timeout: 20000 });
    const kitButton = await p.evaluate(sel => getComputedStyle(document.querySelector(sel)).backgroundColor, primaryButton);
    await goEditor();
    await resetAppearance();
    const rgb = hex => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;
    return { ok: before !== after && kitButton === rgb(tokenValue), note: `${before} → ${after}; kit ${kitButton} vs ${tokenValue}` };
  }, { fixture: false });

  await test('Theme Gallery previews a preset app-wide, then applies it', async () => {
    await p.evaluate(() => window.designForge.openAppearanceSettings());
    await p.waitForSelector('[data-testid="appearance-settings"] [data-preset="ocean"]', { timeout: 20000 });
    await p.click('[data-testid="appearance-settings"] [data-preset="ocean"]');
    const previewing = await p.evaluate(() => document.documentElement.dataset.dfPreview === 'true' && document.documentElement.dataset.dfPreset === 'ocean');
    const savedDuring = await engine(e => e.getSettings().presetId);
    await p.getByRole('button', { name: 'Apply theme' }).click();
    await wait(100);
    const saved = await engine(e => e.getSettings().presetId);
    await resetAppearance();
    await goEditor();
    return { ok: previewing && savedDuring !== 'ocean' && saved === 'ocean', note: `${savedDuring} → ${saved}` };
  }, { fixture: false });

  await test('custom colours propagate through tokens to components', async () => {
    await engine(e => e.setOverride('dark', 'color.brand.primary', '#c2185b'));
    const legacy = await cssVar('--brand-accent');
    const component = await token('component.button.primary.background');
    const menuHover = await token('component.menu.item.hover');
    await resetAppearance();
    return { ok: component === '#c2185b' && /c2185b/i.test(legacy), note: `${legacy}, menu hover ${menuHover}` };
  }, { fixture: false });

  await test('interface icons render as inline Material SVG', async () => {
    await goEditor();
    const info = await p.evaluate(() => {
      const icons = [...document.querySelectorAll('[data-icon]')];
      const drawn = icons.filter(el => el.querySelector(':scope > svg path'));
      const nested = icons.filter(el => el.querySelector('svg svg, style'));
      return { total: icons.length, drawn: drawn.length, nested: nested.length, palette: document.querySelector('[data-icon="Palette"] svg path')?.getAttribute('d')?.slice(0, 12) || null };
    });
    return { ok: info.drawn > 40 && info.nested === 0, note: JSON.stringify(info) };
  }, { fixture: false });

  await test('dialogs, inputs and menus follow light and dark', async () => {
    await closeOverlays();
    const results = {};
    for (const mode of ['light', 'dark']) {
      await engine((e, m) => e.setMode(m), mode);
      await goEditor();
      await p.click('#btnToggleTheme');
      await p.waitForSelector('.df-menu');
      const menuBg = await p.evaluate(() => getComputedStyle(document.querySelector('.df-menu')).backgroundColor);
      await p.keyboard.press('Escape');
      const answer = p.evaluate(() => window.DesignForgeUI.promptDialog({ title: 'Theme probe', label: 'Name' }));
      await p.waitForSelector('#df-prompt-input', { timeout: 10000 });
      const dialog = await p.evaluate(() => {
        const d = document.querySelector('.df-dialog');
        return { bg: getComputedStyle(d).backgroundColor, input: getComputedStyle(d.querySelector('.df-input')).backgroundColor, text: getComputedStyle(d.querySelector('input')).color };
      });
      await p.keyboard.press('Escape');
      await answer;
      results[mode] = { menuBg, ...dialog };
    }
    await resetAppearance();
    const ok = results.light.menuBg !== results.dark.menuBg && results.light.bg !== results.dark.bg && results.light.text !== results.dark.text;
    return { ok, note: JSON.stringify(results) };
  }, { fixture: false });

  await test('Design System tables list, search and sort tokens', async () => {
    await closeOverlays();
    await p.evaluate(() => { const a = window.designForge; a.showWorkspaceView('editor'); a.setAxiomMode('design-system'); a.dsUi.renderView('tokens'); });
    await p.waitForSelector('[data-testid="ds-tokens-view"] tr.df-ds-row', { timeout: 20000 });
    const all = await p.locator('[data-testid="ds-tokens-view"] tr.df-ds-row').count();
    const first = await p.locator('[data-testid="ds-tokens-view"] tr.df-ds-row td[data-field="name"]').first().textContent();
    await p.fill('[data-testid="ds-tokens-view"] input[type="search"]', first.trim());
    const filtered = await p.locator('[data-testid="ds-tokens-view"] tr.df-ds-row').count();
    await p.click('[data-testid="ds-tokens-view"] th .df-th-sort >> nth=0');
    const sorted = await p.locator('[data-testid="ds-tokens-view"] th[aria-sort]').count();
    await p.evaluate(() => window.designForge.setAxiomMode('design'));
    return { ok: all > 3 && filtered >= 1 && filtered < all && sorted === 1, note: JSON.stringify({ all, filtered, sorted }) };
  }, { fixture: false });

  await test('canvas rendering stays independent of the UI kit and follows the theme', async () => {
    await goEditor();
    const out = {};
    for (const mode of ['light', 'dark']) {
      await engine((e, m) => e.setMode(m), mode);
      await ctx.reset();
      out[mode] = await p.evaluate(() => {
        const c = window.designForge.renderer.canvas;
        const d = c.getContext('2d').getImageData(5, c.height - 5, 1, 1).data;
        return { px: [d[0], d[1], d[2]].join(), kit: !!c.closest('.df-inspector, .df-dialog, .df-menu') };
      });
    }
    await resetAppearance();
    return { ok: out.light.px !== out.dark.px && !out.light.kit && !out.dark.kit, note: JSON.stringify(out) };
  }, { fixture: false });

  await test('UI kit surfaces meet WCAG AA contrast and name every control, in light, dark and high contrast', async () => {
    const failures = [];
    const surfaces = {
      'appearance settings': async () => { await p.evaluate(() => window.designForge.openAppearanceSettings()); await p.waitForSelector('[data-testid="appearance-settings"]', { state: 'attached', timeout: 20000 }); },
      'design system tokens': async () => {
        await goEditor();
        await p.evaluate(() => { const a = window.designForge; a.setAxiomMode('design-system'); a.dsUi.renderView('tokens'); });
        await p.waitForSelector('[data-testid="ds-tokens-view"]');
      },
      'theme menu': async () => { await goEditor(); await p.evaluate(() => window.designForge.setAxiomMode('design')); await p.click('#btnToggleTheme'); await p.waitForSelector('.df-menu'); }
    };
    for (const [mode, contrast] of [['dark', 'standard'], ['light', 'standard'], ['dark', 'high'], ['light', 'high']]) {
      await engine((e, a) => e.update({ mode: a[0], contrast: a[1] }), [mode, contrast]);
      for (const [name, go] of Object.entries(surfaces)) {
        await go();
        await wait(300);
        for (const f of await p.evaluate(SCAN)) failures.push(`${mode}/${contrast} ${name}: ${f}`);
        for (const f of await p.evaluate(NAMES)) failures.push(`${mode}/${contrast} ${name}: unnamed ${f}`);
        await closeOverlays();
      }
    }
    await resetAppearance();
    await goEditor();
    await p.evaluate(() => window.designForge.setAxiomMode('design'));
    return { ok: failures.length === 0, note: failures.length ? `${failures.length}: ${[...new Set(failures)].slice(0, 5).join('; ')}` : '3 surfaces × 4 appearances' };
  }, { fixture: false });

  await test('existing theme entry points still work (toggleTheme legacy names)', async () => {
    await p.evaluate(() => window.designForge.toggleTheme('high-contrast'));
    const hc = await p.evaluate(() => document.body.classList.contains('theme-high-contrast'));
    await p.evaluate(() => window.designForge.toggleTheme('axiom-light'));
    const light = await p.evaluate(() => document.body.classList.contains('theme-axiom-light'));
    await resetAppearance();
    return { ok: hc && light };
  }, { fixture: false });
}
