/**
 * Runs every browser check in one go:  npm run test:e2e
 * Only some suites:                    npm run test:e2e -- collab themes
 * Against a server already running:    E2E_URL=http://localhost:3011 npm run test:e2e
 * In Firefox or Safari's engine:       E2E_BROWSER=firefox npm run test:e2e  (or webkit)
 *   (first time: npx playwright install firefox webkit)
 *
 * Starts its own dev server and Chrome (headless), prints one line per check
 * and exits non-zero if any check fails or logs a console error.
 */
import { startServer, launchBrowser, openEditor, resetFixture, helpers, BROWSER } from './harness.mjs';

const CHECK_TIMEOUT_MS = Number(process.env.E2E_CHECK_TIMEOUT_MS) || 90000;
const SUITES = ['editing', 'components', 'design_system', 'comments', 'files', 'import_export', 'prototype', 'layout_grids', 'themes', 'ui_foundation', 'shell', 'standout', 'power', 'figma_features', 'ui3', 'help', 'agents', 'collab'];
const wanted = process.argv.slice(2).filter(a => !a.startsWith('-'));
const suites = wanted.length ? SUITES.filter(s => wanted.some(w => s.includes(w))) : SUITES;

const results = [];
const started = Date.now();
const server = await startServer();
const browser = await launchBrowser();
let main = null;

try {
  const loadStart = Date.now();
  main = await openEditor(browser, server.url);
  const loadMs = Date.now() - loadStart;
  results.push({ status: 'INFO', area: 'startup', name: `editor ready in ${(loadMs / 1000).toFixed(1)} s (${BROWSER}, ${browser.version()})`, note: '' });

  for (const suite of suites) {
    const mod = await import(`./suites/${suite}.mjs`);
    const ctx = {
      url: server.url,
      browser,
      page: main.page,
      errors: main.errors,
      ...helpers(main.page),
      reset: () => resetFixture(main.page),
      openEditor: (opts) => openEditor(browser, server.url, opts)
    };
    const test = async (name, fn, { fixture = true } = {}) => {
      const before = main.errors.length;
      const t0 = Date.now();
      let status = 'PASS';
      let note = '';
      try {
        if (fixture) await ctx.reset();
        // A stuck check fails on its own instead of hanging the whole run.
        let timer;
        const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${CHECK_TIMEOUT_MS / 1000} s`)), CHECK_TIMEOUT_MS); });
        const out = await Promise.race([fn(), limit]).finally(() => clearTimeout(timer));
        if (out === false) status = 'FAIL';
        else if (typeof out === 'string') note = out;
        else if (out && typeof out === 'object' && 'ok' in out) { status = out.ok ? 'PASS' : 'FAIL'; note = out.note || ''; }
      } catch (error) {
        status = 'FAIL';
        note = String(error.message || error).split('\n')[0].slice(0, 200);
        // E2E_VERBOSE=1 prints Playwright's full call log for a failing check.
        if (process.env.E2E_VERBOSE) console.log(String(error.message || error).split('\n').slice(0, 15).join('\n'));
      }
      const consoleErrors = main.errors.slice(before);
      if (consoleErrors.length) { status = 'FAIL'; note = `${note} console: ${consoleErrors.join(' | ').slice(0, 200)}`.trim(); }
      results.push({ status, area: suite, name, note, ms: Date.now() - t0 });
      console.log(`${status === 'PASS' ? '✓' : '✗'} ${suite} · ${name}${note ? ` — ${note}` : ''}`);
    };
    await mod.default(ctx, test);
  }
} catch (error) {
  results.push({ status: 'FAIL', area: 'runner', name: 'suite crashed', note: error.stack?.split('\n').slice(0, 3).join(' ') });
} finally {
  await browser.close().catch(() => {});
  await server.stop();
}

const failed = results.filter(r => r.status === 'FAIL');
const passed = results.filter(r => r.status === 'PASS');
console.log('\n' + results.filter(r => r.status !== 'PASS').map(r => `${r.status} · ${r.area} · ${r.name}${r.note ? ` — ${r.note}` : ''}`).join('\n'));
console.log(`\n${passed.length} passed, ${failed.length} failed in ${((Date.now() - started) / 1000).toFixed(0)} s`);
process.exit(failed.length ? 1 : 0);
