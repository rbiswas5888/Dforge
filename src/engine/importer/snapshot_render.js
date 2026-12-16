// @ts-check
/**
 * "Snapshot a website" with a real browser (server side, Node only).
 *
 * GET /api/snapshot/render?url=https://example.com&width=1440
 *
 * Opens the page in headless Chrome (Playwright), lets its scripts run,
 * scrolls it so lazy images load, then reads every box the browser drew
 * (src/engine/snapshot_extract.js). Things a canvas cannot redraw (icon
 * fonts, <canvas>, video, embedded pages) are captured as pictures. The app
 * turns the boxes into layers (html_snapshot.js boxesToLayers).
 *
 * Network: Chrome never connects anywhere itself. Every request the page
 * makes is fetched by this server with the same guard as /api/snapshot:
 * http(s) only, public addresses only (checked when the name is resolved,
 * so DNS rebinding cannot slip past), size and time limits. WebSockets are
 * closed. Loopback is allowed only for a request made on this machine.
 *
 * Without Playwright or a browser the endpoint answers 501 and the app falls
 * back to the HTML-only snapshot.
 */
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { guardedLookup, isPrivateAddress, isLoopbackAddress, isSameOriginRequest } from './snapshot_proxy.js';
import { extractPage } from '../snapshot_extract.js';

const NAV_TIMEOUT_MS = 25_000;
const RESOURCE_TIMEOUT_MS = 15_000;
const MAX_RESOURCE_BYTES = 15_000_000;
const MAX_TOTAL_BYTES = 80_000_000;
const MAX_RASTERS = 40;
const MAX_PAGE_HEIGHT = 20_000;
const MAX_PARALLEL = 2;
const IDLE_CLOSE_MS = 90_000;
const MAX_FONT_BYTES = 1_500_000;
const MAX_FONTS_TOTAL = 6_000_000;

/**
 * @font-face rules in CSS text: family, weight, style and src URLs (resolved).
 * @param {string} css
 * @param {string} base the stylesheet's URL
 */
export function parseFontFaces(css, base) {
  const faces = [];
  for (const m of String(css).matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    const block = m[1];
    const prop = name => (new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(block) || [])[1]?.trim();
    const family = (prop('font-family') || '').replace(/^["']|["']$/g, '').trim();
    const src = prop('src') || '';
    if (!family || !src) continue;
    const urls = [...src.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/g)].map(u => { try { return new URL(u[2], base).href; } catch { return null; } }).filter(Boolean);
    faces.push({ family, weight: prop('font-weight') || '400', style: prop('font-style') || 'normal', urls });
  }
  return faces;
}

/** @type {Promise<any>|null} */
let browserPromise = null;
let idleTimer = null;
let running = 0;
/** @type {Array<() => void>} */
const waiting = [];

async function launch() {
  let playwright;
  try {
    playwright = await import('playwright');
  } catch {
    throw Object.assign(new Error('Snapshots in a real browser need Playwright (npm install playwright).'), { status: 501, code: 'NO_BROWSER' });
  }
  const { chromium } = playwright;
  const args = ['--disable-dev-shm-usage', '--no-first-run', '--mute-audio', '--disable-background-networking'];
  try { return await chromium.launch({ channel: 'chrome', args }); } catch { /* no Google Chrome: Playwright's own */ }
  try { return await chromium.launch({ args }); } catch {
    throw Object.assign(new Error('No browser is installed for snapshots. Install Google Chrome, or run: npx playwright install chromium'), { status: 501, code: 'NO_BROWSER' });
  }
}

function getBrowser() {
  clearTimeout(idleTimer);
  if (!browserPromise) {
    browserPromise = launch().catch(err => { browserPromise = null; throw err; });
    browserPromise.then(b => b.on?.('disconnected', () => { browserPromise = null; }), () => {});
  }
  return browserPromise;
}

function scheduleClose() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    if (running) return;
    const p = browserPromise;
    browserPromise = null;
    try { (await p)?.close(); } catch { /* already gone */ }
  }, IDLE_CLOSE_MS);
  idleTimer.unref?.();
}

/** Closes the shared browser now (tests, server shutdown). */
export async function closeSnapshotBrowser() {
  clearTimeout(idleTimer);
  const p = browserPromise;
  browserPromise = null;
  try { (await p)?.close(); } catch { /* not running */ }
}

async function slot() {
  if (running >= MAX_PARALLEL) await new Promise(r => waiting.push(r));
  running++;
}
function release() {
  running--;
  waiting.shift()?.();
  if (!running) scheduleClose();
}

/** Whether a URL may be fetched for the page: http(s), no credentials, no private literal IP. */
function checkUrl(raw, allowLoopback) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateAddress(host) && !(allowLoopback && isLoopbackAddress(host))) return null;
  return url;
}

/**
 * Fetch one request for the page through the guarded resolver. Redirects are
 * handed back to the browser, which asks again (and is checked again).
 */
function guardedFetch(url, { method, headers, body, allowLoopback, budget }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const clean = {};
    for (const [k, v] of Object.entries(headers || {})) {
      if (!/^(host|connection|content-length|accept-encoding|proxy-|upgrade|te|trailer|transfer-encoding|keep-alive)/i.test(k)) clean[k] = v;
    }
    clean['accept-encoding'] = 'gzip, deflate, br';
    const req = lib.request(url, { method, headers: clean, lookup: guardedLookup(allowLoopback), timeout: RESOURCE_TIMEOUT_MS }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', c => {
        size += c.length;
        budget.bytes += c.length;
        if (size > MAX_RESOURCE_BYTES || budget.bytes > MAX_TOTAL_BYTES) { req.destroy(Object.assign(new Error('too large'), { code: 'ETOOBIG' })); return; }
        chunks.push(c);
      });
      res.on('end', () => {
        let data = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        try {
          if (enc === 'gzip' || enc === 'x-gzip') data = zlib.gunzipSync(data);
          else if (enc === 'deflate') data = zlib.inflateSync(data);
          else if (enc === 'br') data = zlib.brotliDecompressSync(data);
        } catch { /* send as is */ }
        const out = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (/^(content-encoding|content-length|transfer-encoding|connection|keep-alive|strict-transport-security|alt-svc)$/i.test(k)) continue;
          out[k] = Array.isArray(v) ? v.join(', ') : String(v);
        }
        resolve({ status: res.statusCode || 502, headers: out, body: data });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/**
 * Render a page and read its boxes.
 * @param {string} rawUrl
 * @param {{ allowLoopback?: boolean, width?: number, height?: number, log?: (m: string) => void }} [options]
 */
export async function renderSnapshot(rawUrl, { allowLoopback = false, width = 1440, height = 900, log = () => {} } = {}) {
  const start = checkUrl(String(rawUrl || '').trim(), allowLoopback);
  if (!start) throw Object.assign(new Error('Enter a public http(s) address (private network addresses are not allowed).'), { status: 400 });
  await slot();
  let context = null;
  const blocked = [];
  try {
    const browser = await getBrowser();
    context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
      locale: 'en-US',
      serviceWorkers: 'block',
      acceptDownloads: false,
      javaScriptEnabled: true,
      userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36`
    });
    const budget = { bytes: 0 };
    const stylesheets = [];
    const fontFiles = new Map();
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = request.url();
      if (/^(data|blob):/i.test(url)) return route.continue();
      const target = checkUrl(url, allowLoopback);
      if (!target) { blocked.push(url); return route.abort('blockedbyclient'); }
      try {
        const res = await guardedFetch(target, { method: request.method(), headers: request.headers(), body: request.postDataBuffer(), allowLoopback, budget });
        const type = request.resourceType();
        if (res.status === 200 && type === 'stylesheet') stylesheets.push({ url, text: res.body.toString('utf8') });
        if (res.status === 200 && type === 'font' && res.body.length <= MAX_FONT_BYTES) fontFiles.set(url, { body: res.body, type: res.headers['content-type'] || '' });
        await route.fulfill({ status: res.status, headers: res.headers, body: res.body });
      } catch (err) {
        if (/** @type {any} */ (err).code === 'EPRIVATE') blocked.push(url);
        await route.abort(/** @type {any} */ (err).code === 'ETIMEDOUT' ? 'timedout' : 'failed').catch(() => {});
      }
    });
    await context.routeWebSocket(/.*/, ws => ws.close());
    const page = await context.newPage();
    page.on('dialog', d => d.dismiss().catch(() => {}));
    page.on('popup', p => p.close().catch(() => {}));

    let response;
    try {
      response = await page.goto(start.href, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
    } catch (err) {
      if (!/Timeout/i.test(String(/** @type {any} */ (err).message))) {
        const message = blocked.includes(start.href) ? 'That address is on a private network and cannot be snapshotted.' : `The page could not be opened: ${String(/** @type {any} */ (err).message).split('\n')[0]}`;
        throw Object.assign(new Error(message), { status: 502 });
      }
      // Slow pages: carry on with what has loaded.
    }
    if (response && response.status() >= 400) throw Object.assign(new Error(`The site answered ${response.status()}.`), { status: 502 });
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});

    // Scroll through the page so lazy images and scroll-triggered content load, then back to the top.
    await page.evaluate(async ({ maxHeight }) => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const step = Math.max(400, window.innerHeight * 0.8);
      const t0 = Date.now();
      for (let y = 0; y < Math.min(document.documentElement.scrollHeight, maxHeight) && Date.now() - t0 < 10000; y += step) {
        window.scrollTo(0, y);
        await sleep(120);
      }
      window.scrollTo(0, 0);
      await sleep(300);
    }, { maxHeight: MAX_PAGE_HEIGHT }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
    await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
    // Pause animations and transitions so every box is read at its resting place.
    await page.addStyleTag({ content: '*,*::before,*::after{animation-play-state:paused!important;transition:none!important;caret-color:transparent!important}' }).catch(() => {});
    await page.waitForTimeout(150);

    const result = await page.evaluate(extractPage, { materializePseudo: true, maxBoxes: 3500 });
    result.finalUrl = page.url();

    // Pictures of what a canvas cannot redraw.
    const rasters = result.boxes.filter(b => b.kind === 'raster' && b.w >= 2 && b.h >= 2).slice(0, MAX_RASTERS);
    for (const box of rasters) {
      try {
        const clip = { x: Math.max(0, box.x), y: Math.max(0, box.y), width: Math.min(box.w, 2400), height: Math.min(box.h, 2400) };
        const png = await page.screenshot({ fullPage: true, clip, type: 'png', animations: 'disabled', timeout: 8000 });
        box.image = { url: `data:image/png;base64,${png.toString('base64')}` };
      } catch { /* left as a placeholder */ }
    }
    // The page's own web fonts, for the families its text uses, so text measures as it did.
    try {
      const inline = await page.evaluate(() => [...document.querySelectorAll('style')].map(s => s.textContent || ''));
      const faces = [...stylesheets.flatMap(sh => parseFontFaces(sh.text, sh.url)), ...inline.flatMap(t => parseFontFaces(t, result.finalUrl))];
      const used = new Set(result.fonts.map(f => f.family.toLowerCase()));
      const out = [];
      let total = 0;
      for (const face of faces) {
        if (!used.has(face.family.toLowerCase())) continue;
        const file = face.urls.map(u => fontFiles.get(u)).find(Boolean);
        if (!file || total + file.body.length > MAX_FONTS_TOTAL) continue;
        total += file.body.length;
        const url = face.urls.find(u => fontFiles.has(u)) || '';
        const mime = /woff2/.test(file.type + url) ? 'font/woff2' : /woff/.test(file.type + url) ? 'font/woff' : /otf/.test(url) ? 'font/otf' : 'font/ttf';
        out.push({ family: face.family, weight: face.weight, style: face.style, url: `data:${mime};base64,${file.body.toString('base64')}` });
      }
      result.fontFaces = out;
    } catch { result.fontFaces = []; }
    if (blocked.length) result.warnings.push(`${blocked.length} request${blocked.length === 1 ? '' : 's'} to private network addresses ${blocked.length === 1 ? 'was' : 'were'} blocked.`);
    log(`[snapshot] ${start.host}: ${result.boxes.length} boxes, ${Math.round(budget.bytes / 1024)} KB fetched`);
    return result;
  } finally {
    await context?.close().catch(() => {});
    release();
  }
}

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}

/** HTTP handler for GET /api/snapshot/render. Returns true when it answered. */
export async function handleRenderRequest(req, res) {
  const parsed = new URL(req.url || '/', 'http://localhost');
  if (parsed.pathname !== '/api/snapshot/render') return false;
  if (req.method !== 'GET') { send(res, 405, { success: false, message: 'Use GET.' }); return true; }
  if (!isSameOriginRequest(req)) { send(res, 403, { success: false, message: 'Snapshot is only available to the DesignForge app itself.' }); return true; }
  const width = Math.max(320, Math.min(2560, Number(parsed.searchParams.get('width')) || 1440));
  try {
    const result = await renderSnapshot(parsed.searchParams.get('url') || '', { allowLoopback: isLoopbackAddress(req.socket?.remoteAddress), width, height: width < 600 ? 844 : 900 });
    send(res, 200, { success: true, ...result });
  } catch (err) {
    const e = /** @type {any} */ (err);
    send(res, e.status || 500, { success: false, code: e.code || null, message: e.message });
  }
  return true;
}
