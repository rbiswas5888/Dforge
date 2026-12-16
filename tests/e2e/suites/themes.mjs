/**
 * Text contrast (WCAG AA) in dark, light and high-contrast themes across the
 * editor and its main dialogs, plus accessible names for controls.
 */

// Runs in the page: text elements whose contrast is below AA.
export const SCAN = (rootSelector) => {
  const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: v[0], g: v[1], b: v[2], a: v[3] ?? 1 }; };
  const lum = ({ r, g, b }) => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  // Text on a gradient or image can't be measured from computed colours; skip it.
  const onImage = el => { for (let e = el; e; e = e.parentElement) { if (getComputedStyle(e).backgroundImage !== 'none') return true; const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a >= 1) return false; } return false; };
  const bgOf = el => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; } }
    let out = { r: 255, g: 255, b: 255, a: 1 };
    if (!layers.length || layers[layers.length - 1].a < 1) out = parse(getComputedStyle(document.body).backgroundColor) || out;
    for (const l of layers.reverse()) out = blend(l, out);
    return out;
  };
  const desc = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/)[0] : '');
  const out = [];
  const root = (rootSelector && document.querySelector(rootSelector)) || document.body;
  for (const el of root.querySelectorAll('*')) {
    if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
    if (el.closest('.toast, .toast-container, [role="status"], canvas, iframe, .collab-avatar-pill')) continue;
    const direct = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || (el.tagName === 'INPUT' && el.value);
    if (!direct) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0 || onImage(el)) continue;
    if (el.closest('[disabled],[aria-disabled="true"]')) continue;
    let op = 1; for (let e = el; e; e = e.parentElement) op *= +getComputedStyle(e).opacity;
    if (op === 0) continue; // fully transparent (e.g. shown on hover)
    const fg0 = parse(cs.color); if (!fg0) continue;
    const bg = bgOf(el);
    const fg = blend({ ...fg0, a: fg0.a * op }, bg);
    const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
    const size = parseFloat(cs.fontSize);
    const need = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700) ? 3 : 4.5;
    if (ratio < need) out.push(`${desc(el)} "${(el.value || el.textContent).trim().slice(0, 20)}" ${ratio.toFixed(2)}/${need}`);
  }
  return [...new Set(out)];
};

export const NAMES = () => {
  const visible = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const text = e => (e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.textContent || e.getAttribute('title') || '').replace(/[^\p{L}\p{N}]/gu, '');
  const d = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : '');
  const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(visible).filter(e => !text(e) && !e.getAttribute('aria-labelledby'));
  const inputs = [...document.querySelectorAll('input:not([type=hidden]), select, textarea')].filter(visible)
    .filter(e => !(e.labels?.length || e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.getAttribute('title')));
  return [...buttons, ...inputs].map(d);
};

export default async function themes(ctx, test) {
  const { page: p } = ctx;
  const wait = ms => p.waitForTimeout(ms);
  const closeAll = () => p.evaluate(() => {
    window.designForge.setEditorDialog?.(null);
    document.querySelectorAll('.modal-backdrop').forEach(m => { m.style.display = 'none'; });
    // The prompt dialog is shown by class; an inline display:none would hide it for later tests too.
    document.querySelectorAll('.figma-modal-backdrop').forEach(m => { m.classList.remove('active'); m.setAttribute('aria-hidden', 'true'); });
    document.querySelectorAll('[id^="modal"]').forEach(m => { if (getComputedStyle(m).position === 'fixed') m.style.display = 'none'; });
  });
  const views = {
    'editor with a frame selected': async () => p.evaluate(() => { const a = window.designForge; a.showWorkspaceView('editor'); a.rightSidebarModeSwitcher('design'); a.engine.setSelection(['F']); a.updateInspector(); }),
    'text inspector': async () => p.evaluate(() => { const a = window.designForge; a.engine.setSelection(['T']); a.updateInspector(); }),
    'prototype panel': async () => p.evaluate(() => { const a = window.designForge; a.engine.setSelection(['R']); a.rightSidebarModeSwitcher('prototype'); }),
    'export panel': async () => p.evaluate(() => window.designForge.rightSidebarModeSwitcher('export')),
    'comment thread': async () => { await p.evaluate(() => { const a = window.designForge; a.rightSidebarModeSwitcher('design'); a.doc.comments = []; a.setTool('comment'); a.startCommentDraft(100, 100); }); await wait(100); await p.keyboard.type('Hello there'); await p.keyboard.press('Enter'); },
    'version history': async () => { await p.keyboard.press('Escape'); await p.evaluate(() => { const a = window.designForge; a.setTool('select'); a.openVersionHistory(); }); },
    'import dialog': async () => { await p.evaluate(() => window.designForge.closeVersionHistory()); await p.evaluate(() => window.designForge.runMenuCommand('menuImportDesign')); },
    'share dialog': async () => { await closeAll(); await p.evaluate(() => document.getElementById('btnTopShare').click()); },
    'projects screen': async () => { await closeAll(); await p.evaluate(() => { const a = window.designForge; a.workspaceStore.saveAuthSession({ token: 't', user: { id: 'u1', name: 'Test User', email: 't@example.com' } }); a.showWorkspaceView('projects'); }); },
    'settings screen': async () => p.evaluate(() => window.designForge.showWorkspaceView('settings'))
  };

  for (const theme of ['axiom-dark', 'axiom-light', 'high-contrast']) {
    await test(`${theme}: text contrast meets WCAG AA`, async () => {
      await p.evaluate(t => window.designForge.toggleTheme(t), theme);
      const failures = [];
      for (const [name, go] of Object.entries(views)) {
        await go(); await wait(350);
        for (const f of await p.evaluate(SCAN)) failures.push(`${name}: ${f}`);
      }
      await closeAll();
      await p.evaluate(() => { const a = window.designForge; a.showWorkspaceView('editor'); a.rightSidebarModeSwitcher('design'); a.doc.comments = []; a.closeCommentThread?.(); a.setTool('select'); });
      return { ok: failures.length === 0, note: failures.length ? `${failures.length}: ${failures.slice(0, 4).join('; ')}` : '10 views' };
    });
  }

  await test('every visible button and field has an accessible name', async () => {
    await p.evaluate(() => { const a = window.designForge; a.toggleTheme('axiom-dark'); a.engine.setSelection(['F']); a.updateInspector(); });
    await wait(400);
    const unnamed = await p.evaluate(NAMES);
    await p.evaluate(() => { const a = window.designForge; a.engine.setSelection(['T']); a.updateInspector(); });
    await wait(400);
    const unnamedText = await p.evaluate(NAMES);
    const all = [...new Set([...unnamed, ...unnamedText])];
    return { ok: all.length === 0, note: all.slice(0, 6).join(', ') };
  });

  await test('the canvas background follows the theme', async () => {
    const colours = {};
    for (const theme of ['axiom-dark', 'axiom-light', 'high-contrast']) {
      await p.evaluate(t => { const a = window.designForge; a.toggleTheme(t); a.engine.setSelection([]); a.renderer.render(); }, theme);
      colours[theme] = await p.evaluate(() => {
        const c = window.designForge.renderer.canvas;
        const d = c.getContext('2d').getImageData(5, c.height - 5, 1, 1).data;
        return [d[0], d[1], d[2]].join();
      });
    }
    await p.evaluate(() => window.designForge.toggleTheme('axiom-dark'));
    return { ok: new Set(Object.values(colours)).size === 3, note: JSON.stringify(colours) };
  });
}
