/**
 * Server side of "Snapshot from URL" (Node only; never imported by the browser).
 *
 * GET /api/snapshot?url=https://example.com fetches the page's HTML so the
 * browser can lay it out and turn it into layers. Browsers cannot fetch most
 * sites directly because of CORS, hence this proxy.
 *
 * Guard rails: http(s) only, HTML only, 3 MB cap, 10 s timeout, at most 4
 * redirects. Every connection is checked at DNS-resolution time (so DNS
 * rebinding cannot slip past) and private, loopback, link-local and cloud
 * metadata addresses are refused, except loopback for a request made from
 * this machine itself (to snapshot your own local dev server).
 */
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

const MAX_BYTES = 3_000_000;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 4;

/** Whether an IP address is private, loopback, link-local, multicast or otherwise not public. */
export function isPrivateAddress(ip) {
  if (!ip) return true;
  let addr = ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(addr);
  if (mapped) addr = mapped[1];
  if (net.isIPv4(addr)) {
    const [a, b] = addr.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (net.isIPv6(addr)) {
    const s = addr.toLowerCase();
    return s === '::' || s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9')
      || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('ff') || s.startsWith('64:ff9b');
  }
  return true;
}

export const isLoopbackAddress = ip => /^(127\.|::1$|::ffff:127\.)/.test(String(ip || ''));

export function guardedLookup(allowLoopback) {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err);
      const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: options.family || 4 }];
      const ok = list.filter(a => !isPrivateAddress(a.address) || (allowLoopback && isLoopbackAddress(a.address)));
      if (!ok.length) return callback(Object.assign(new Error(`Refusing to fetch a private network address (${hostname}).`), { code: 'EPRIVATE' }));
      if (options.all) return callback(null, ok);
      callback(null, ok[0].address, ok[0].family);
    });
  };
}

const KINDS = {
  html: { accept: /text\/html|application\/xhtml/i, header: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', maxBytes: MAX_BYTES, notIt: 'a web page' },
  data: { accept: /json|csv|text\/plain|tab-separated|text\/tsv/i, header: 'application/json,text/csv;q=0.9,text/plain;q=0.8', maxBytes: 5_000_000, notIt: 'JSON, CSV or text data' },
  image: { accept: /^image\//i, header: 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8', maxBytes: 10_000_000, notIt: 'an image' }
};

function fetchOnce(url, allowLoopback, kind) {
  const spec = KINDS[kind];
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(url, {
      lookup: guardedLookup(allowLoopback),
      timeout: TIMEOUT_MS,
      headers: { 'User-Agent': 'Mozilla/5.0 (DesignForge Snapshot)', Accept: spec.header }
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve({ redirect: new URL(res.headers.location, url) });
      }
      if (res.statusCode >= 400) { res.resume(); return reject(Object.assign(new Error(`The site answered ${res.statusCode}.`), { status: 502 })); }
      const type = String(res.headers['content-type'] || '');
      if ((type || kind === 'image') && !spec.accept.test(type)) {
        res.resume();
        return reject(Object.assign(new Error(`That URL is not ${spec.notIt} (${type.split(';')[0] || 'unknown type'}).`), { status: 415 }));
      }
      const chunks = [];
      let size = 0;
      res.on('data', c => {
        size += c.length;
        if (size > spec.maxBytes) { req.destroy(); reject(Object.assign(new Error(`The ${kind === 'html' ? 'page' : 'image'} is larger than ${spec.maxBytes / 1e6} MB.`), { status: 413 })); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ body: Buffer.concat(chunks), type }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('The site took too long to answer.'), { status: 504 })));
    req.on('error', reject);
  });
}

async function fetchGuarded(rawUrl, { allowLoopback = false, kind = 'html' } = {}) {
  let url;
  try { url = new URL(String(rawUrl || '').trim()); } catch { throw Object.assign(new Error('That is not a valid URL.'), { status: 400 }); }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!/^https?:$/.test(url.protocol)) throw Object.assign(new Error('Only http and https pages can be snapshotted.'), { status: 400 });
    if (url.username || url.password) throw Object.assign(new Error('URLs with credentials are not allowed.'), { status: 400 });
    // A literal IP skips DNS, so check it here too.
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && isPrivateAddress(host) && !(allowLoopback && isLoopbackAddress(host))) {
      throw Object.assign(new Error('Refusing to fetch a private network address.'), { status: 403 });
    }
    let out;
    try {
      out = await fetchOnce(url, allowLoopback, kind);
    } catch (err) {
      if (err.code === 'EPRIVATE') throw Object.assign(err, { status: 403 });
      throw Object.assign(err, { status: err.status || 502 });
    }
    if (out.redirect) { url = out.redirect; continue; }
    return { ...out, finalUrl: url.href };
  }
  throw Object.assign(new Error('Too many redirects.'), { status: 508 });
}

/**
 * Fetches a page's HTML for snapshotting.
 * @param {string} rawUrl
 * @param {{ allowLoopback?: boolean }} opts allowLoopback: the request came from this machine
 * @returns {Promise<{ html: string, finalUrl: string }>}
 */
export async function fetchSnapshotHtml(rawUrl, opts = {}) {
  const out = await fetchGuarded(rawUrl, { ...opts, kind: 'html' });
  return { html: out.body.toString('utf8'), finalUrl: out.finalUrl };
}

/** Fetches JSON/CSV/text data for live data layers (Google Sheets, APIs, files). */
export async function fetchLiveData(rawUrl, opts = {}) {
  const out = await fetchGuarded(rawUrl, { ...opts, kind: 'data' });
  return { text: out.body.toString('utf8'), contentType: out.type.split(';')[0], finalUrl: out.finalUrl };
}

/** Fetches an image a snapshot uses, so the canvas can draw it without the site's CORS headers. */
export async function fetchSnapshotImage(rawUrl, opts = {}) {
  return fetchGuarded(rawUrl, { ...opts, kind: 'image' });
}

function sendSameOrigin(res, status, data) {
  // Deliberately no Access-Control-Allow-Origin: only the app's own pages may
  // read the answer, so other websites cannot use this as a proxy.
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}

/** Whether a request comes from the app itself (same origin) rather than another site. */
export function isSameOriginRequest(req) {
  const origin = req.headers?.origin;
  const site = req.headers?.['sec-fetch-site'];
  if (site && !['same-origin', 'none'].includes(site)) return false;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

/** HTTP handler for GET /api/snapshot?url=… and GET /api/snapshot/asset?url=… */
export async function handleSnapshotRequest(req, res) {
  const parsed = new URL(req.url, 'http://localhost');
  if (parsed.pathname === '/api/snapshot/asset') return handleAssetRequest(req, res, parsed);
  if (parsed.pathname === '/api/snapshot/data') {
    if (!isSameOriginRequest(req)) return sendSameOrigin(res, 403, { success: false, message: 'Live data is only available to the DesignForge app itself.' });
    try {
      const out = await fetchLiveData(parsed.searchParams.get('url'), { allowLoopback: isLoopbackAddress(req.socket?.remoteAddress) });
      return sendSameOrigin(res, 200, { success: true, ...out });
    } catch (err) {
      return sendSameOrigin(res, err.status || 500, { success: false, message: err.message });
    }
  }
  if (req.method !== 'GET') return sendSameOrigin(res, 405, { success: false, message: 'Use GET.' });
  if (!isSameOriginRequest(req)) return sendSameOrigin(res, 403, { success: false, message: 'Snapshot is only available to the DesignForge app itself.' });
  try {
    const result = await fetchSnapshotHtml(parsed.searchParams.get('url'), { allowLoopback: isLoopbackAddress(req.socket?.remoteAddress) });
    return sendSameOrigin(res, 200, { success: true, ...result });
  } catch (err) {
    return sendSameOrigin(res, err.status || 500, { success: false, message: err.message });
  }
}

async function handleAssetRequest(req, res, parsed) {
  const refuse = (status, message) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(message); };
  if (req.method !== 'GET') return refuse(405, 'Use GET.');
  if (!isSameOriginRequest(req)) return refuse(403, 'Only the DesignForge app may load snapshot images.');
  // Images only: opening one as a page (where an SVG could run script) is refused.
  if (req.headers['sec-fetch-dest'] === 'document' || req.headers['sec-fetch-dest'] === 'iframe') return refuse(403, 'Snapshot images cannot be opened as a page.');
  try {
    const out = await fetchSnapshotImage(parsed.searchParams.get('url'), { allowLoopback: isLoopbackAddress(req.socket?.remoteAddress) });
    res.writeHead(200, {
      'Content-Type': out.type.split(';')[0] || 'application/octet-stream',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      // Belt and braces for SVG: no script, no network, even if opened directly.
      'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox"
    });
    res.end(out.body);
  } catch (err) {
    refuse(err.status || 502, err.message);
  }
}
