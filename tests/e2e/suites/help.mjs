/**
 * Help Center: opens from ?, the corner button and the Help menu; shows every
 * registered shortcut; search, sections, platform keys, download; and the
 * editor's keys stay quiet while it is open.
 */
export default async function help(ctx, test) {
  const { page: p } = ctx;
  const visible = () => p.evaluate(() => !document.getElementById('helpCenter').hidden);
  const blurAll = () => p.evaluate(() => { document.activeElement?.blur?.(); window.designForge.closeHelpCenter?.(); });

  await test('? opens the shortcuts page with every registered shortcut; editor keys are ignored while it is open; Esc closes', async () => {
    await blurAll();
    await p.keyboard.press('?');
    await p.waitForSelector('#helpCenter:not([hidden]) .help-key-groups', { timeout: 5000 });
    const r = await p.evaluate(() => ({
      rows: document.querySelectorAll('#helpCenter .help-key-groups section:not(:last-child) .help-keys tr').length,
      registered: window.designForge.shortcuts.shortcuts.length,
      gestures: document.querySelectorAll('#helpCenter .help-key-groups section:last-child tr').length,
      heading: document.querySelector('#helpCenter .help-content h2').textContent
    }));
    const toolBefore = await p.evaluate(() => window.designForge.currentTool || window.designForge.activeTool || null);
    await p.locator('#helpCenter .help-content').focus();
    await p.keyboard.press('r');
    const toolAfter = await p.evaluate(() => window.designForge.currentTool || window.designForge.activeTool || null);
    await p.keyboard.press('Escape');
    const closed = !(await visible());
    return { ok: r.rows === r.registered && r.gestures > 5 && r.heading === 'Keyboard shortcuts' && toolBefore === toolAfter && closed, note: JSON.stringify({ ...r, toolBefore, toolAfter, closed }) };
  });

  await test('search finds guides and shortcuts; sections, Next and the Mac / Windows switch work', async () => {
    await p.evaluate(() => window.designForge.openHelpCenter('start'));
    await p.fill('#helpSearch', 'boolean');
    const found = await p.evaluate(() => ({
      guides: [...document.querySelectorAll('#helpCenter .help-results strong')].map(e => e.textContent),
      keys: [...document.querySelectorAll('#helpCenter .help-keys td:first-child')].map(e => e.textContent)
    }));
    await p.fill('#helpSearch', 'zzqqxx');
    const none = await p.textContent('#helpCenter .help-content h2');
    await p.fill('#helpSearch', '');
    await p.click('#helpCenter .help-nav-item[data-section="prototype"]');
    const title = await p.textContent('#helpCenter .help-content h2');
    await p.click('#helpCenter .help-next button');
    const next = await p.textContent('#helpCenter .help-content h2');
    await p.click('#helpCenter [data-platform="win"]');
    const winKeys = await p.evaluate(() => [...document.querySelectorAll('#helpCenter .help-content kbd')].map(k => k.textContent));
    await p.click('#helpCenter [data-platform="mac"]');
    const macKeys = await p.evaluate(() => [...document.querySelectorAll('#helpCenter .help-content kbd')].map(k => k.textContent));
    await p.keyboard.press('Escape');
    const ok = found.guides.includes('Styling layers') && found.keys.includes('Boolean Union') && /No results/.test(none) &&
      title === 'Prototyping' && next === 'Comments and collaboration' && winKeys.some(k => k.startsWith('Ctrl')) && !macKeys.some(k => k.startsWith('Ctrl+'));
    return { ok, note: JSON.stringify({ found, none, title, next, win: winKeys.slice(0, 3), mac: macKeys.slice(0, 3) }) };
  });

  await test('the corner ? button and Help › Help Center open it; the guide downloads as Markdown', async () => {
    await p.click('#btnHelpCorner');
    const fromCorner = await visible();
    await p.keyboard.press('Escape');
    await p.evaluate(() => window.designForge.runMenuCommand('menuHelpCenter'));
    const fromMenu = await visible();
    const heading = await p.textContent('#helpCenter .help-content h2');
    const [download] = await Promise.all([
      p.waitForEvent('download', { timeout: 5000 }),
      p.click('#helpCenter [data-act="download"]')
    ]);
    const stream = await download.createReadStream();
    let md = '';
    for await (const chunk of stream) md += chunk;
    await p.keyboard.press('Escape');
    const ok = fromCorner && fromMenu && heading === 'Getting started' && download.suggestedFilename() === 'DesignForge-user-guide.md' &&
      md.includes('## Keyboard shortcuts') && md.includes('## Designing with AI') && md.includes('Swap Fill and Stroke');
    return { ok, note: JSON.stringify({ fromCorner, fromMenu, heading, file: download.suggestedFilename(), length: md.length }) };
  });

  await test('⌥2 opens Design System mode, as its tooltip says', async () => {
    await blurAll();
    await p.keyboard.press('Alt+2');
    const on = await p.evaluate(() => document.getElementById('tabModeDesignSystem')?.classList.contains('active'));
    await p.evaluate(() => document.getElementById('tabModeDesign')?.click());
    const back = await p.evaluate(() => document.getElementById('tabModeDesign')?.classList.contains('active'));
    return { ok: on && back, note: JSON.stringify({ on, back }) };
  });
}
