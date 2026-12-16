/**
 * Browser test harness: starts its own dev server (or uses E2E_URL), opens
 * Chrome (or E2E_BROWSER=firefox / webkit) with Playwright and gives each check a fresh editor with a known
 * page: frame F holding rectangle R, ellipse E and text T.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Starts serve.js on a free port near E2E_PORT (default 3031); resolves with its URL. */
export async function startServer() {
  if (process.env.E2E_URL) return { url: process.env.E2E_URL.replace(/\/$/, ''), stop: async () => {} };
  const child = spawn(process.execPath, ['serve.js'], {
    cwd: ROOT,
    // Collaboration data goes to a throwaway folder, not the project's .collab-data.
    env: { ...process.env, PORT: process.env.E2E_PORT || '3031', COLLAB_DATA_DIR: process.env.COLLAB_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'df-collab-')) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Dev server did not start:\n${output}`)), 60000);
    const onData = (chunk) => {
      output += chunk;
      const match = output.match(/running at (http:\/\/localhost:\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Dev server exited (${code}):\n${output}`)); });
  });
  return {
    url,
    stop: async () => {
      child.removeAllListeners('exit');
      child.kill();
      await new Promise(r => child.once('close', r).once('error', r));
    }
  };
}

/** chrome (default), firefox or webkit (Safari's engine), from E2E_BROWSER. */
export const BROWSER = (process.env.E2E_BROWSER || 'chrome').toLowerCase();

export async function launchBrowser() {
  if (BROWSER === 'firefox') return firefox.launch();
  if (BROWSER === 'webkit' || BROWSER === 'safari') return webkit.launch();
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    // No Google Chrome installed: use Playwright's own Chromium.
    return chromium.launch();
  }
}

/** A new browser window with the editor open and the sign-in screen skipped. */
export async function openEditor(browser, url, { hash = '', viewport = { width: 1440, height: 900 }, colorScheme = 'dark' } = {}) {
  const context = await browser.newContext({ viewport, colorScheme, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e => errors.push(`page error: ${e.message}`));
  page.on('console', m => {
    // Network errors from optional services (fonts, AI providers) are not app failures.
    if (m.type() === 'error' && !/Failed to load resource|net::ERR|fonts\.g/.test(m.text())) errors.push(m.text().slice(0, 240));
  });
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.goto(`${url}/${hash}`, { timeout: 90000 });
  await page.waitForFunction(() => window.designForge?.engine && window.designForge.renderer, null, { timeout: 90000 });
  await page.evaluate(() => {
    document.getElementById('authScreen')?.remove();
    window.designForge.workspaceShellView = 'editor';
  });
  return { context, page, errors };
}

/** Resets the active page to the fixture. */
export async function resetFixture(page) {
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const { createNode } = await import('/src/engine/document.js');
    const app = window.designForge;
    const p = app.engine.getActivePage();
    document.querySelectorAll('.modal-backdrop').forEach(m => { m.style.display = 'none'; });
    app.closeCommentThread?.();
    app.closeVersionHistory?.();
    p.nodes = {};
    p.rootIds = [];
    app.setAxiomMode?.('design');
    app.setTool('select');
    const make = (id, type, o) => {
      const n = createNode(type, o);
      n.id = id;
      p.nodes[id] = n;
      if (n.parentId) p.nodes[n.parentId].childIds.push(id); else p.rootIds.push(id);
    };
    const fill = c => ({ fills: [{ type: 'solid', color: c, opacity: 1 }] });
    make('F', 'frame', { name: 'F', transform: { x: 0, y: 0, width: 500, height: 400 }, style: fill('#1e293b') });
    make('R', 'rectangle', { name: 'R', parentId: 'F', transform: { x: 40, y: 40, width: 100, height: 80 }, style: fill('#2563eb') });
    make('E', 'ellipse', { name: 'E', parentId: 'F', transform: { x: 200, y: 60, width: 80, height: 80 }, style: fill('#10b981') });
    make('T', 'text', { name: 'T', parentId: 'F', transform: { x: 40, y: 250, width: 200, height: 24 }, text: { content: 'Hello', fontSize: 18, color: '#ffffff' } });
    app.engine.setSelection([]);
    app.renderer.zoom = 1;
    app.renderer.panX = 150; // UI3 floating panels leave ~16px less canvas width
    app.renderer.panY = 150;
    app.updateLayersTree();
    app.updateInspector();
    app.renderer.render();
    document.activeElement?.blur();
  });
  await page.waitForTimeout(100);
}

/** Pointer and state helpers bound to one page. */
export function helpers(page) {
  const toScreen = (x, y) => page.evaluate(([x, y]) => window.designForge.renderer.canvasToScreen(x, y), [x, y]);
  const withMods = async (mods, fn) => {
    for (const m of mods) await page.keyboard.down(m);
    await fn();
    for (const m of mods) await page.keyboard.up(m);
  };
  return {
    toScreen,
    click: async (x, y, mods = []) => {
      const s = await toScreen(x, y);
      await withMods(mods, () => page.mouse.click(s.x, s.y));
      await page.waitForTimeout(80);
    },
    drag: async (x1, y1, x2, y2, mods = []) => {
      const a = await toScreen(x1, y1);
      const b = await toScreen(x2, y2);
      await withMods(mods, async () => {
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 6 });
        await page.mouse.up();
      });
      await page.waitForTimeout(120);
    },
    state: () => page.evaluate(() => {
      const app = window.designForge;
      const p = app.engine.getActivePage();
      return { selection: app.engine.getSelection(), nodes: JSON.parse(JSON.stringify(p.nodes)), rootIds: [...p.rootIds], tool: app.currentTool };
    }),
    select: (...ids) => page.evaluate(ids => {
      const app = window.designForge;
      app.engine.setSelection(ids);
      app.updateInspector();
      app.updateLayersTree();
      app.renderer.render();
      document.activeElement?.blur();
    }, ids)
  };
}
