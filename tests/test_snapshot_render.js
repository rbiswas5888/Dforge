/**
 * Snapshot a website in a real browser: @font-face parsing, page boxes → layers,
 * the request guard, and (when a browser is installed) a full render of a local
 * fixture page with scripts, pseudo elements, counters, gradients and a blocked
 * private request. Without Playwright or a browser the render checks are skipped.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { parseFontFaces, renderSnapshot, handleRenderRequest, closeSnapshotBrowser } from '../src/engine/importer/snapshot_render.js';
import { boxesToLayers } from '../src/engine/html_snapshot.js';

let passed = 0;
let skipped = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };

console.log('Snapshot render');

await test('font faces: family, weight, style and resolved URLs', () => {
  const css = `
    @font-face { font-family: "Brand Sans"; src: url(/fonts/brand.woff2) format("woff2"), url('brand.woff') format("woff"); font-weight: 100 900; font-style: normal; }
    @font-face{font-family:Mono;src:url(https://cdn.example.com/mono.woff2);font-style:italic}
    @font-face { font-family: NoSrc; }
    body { font-family: "Brand Sans"; }`;
  const faces = parseFontFaces(css, 'https://example.com/css/site.css');
  assert.equal(faces.length, 2);
  assert.deepEqual(faces[0], { family: 'Brand Sans', weight: '100 900', style: 'normal', urls: ['https://example.com/fonts/brand.woff2', 'https://example.com/css/brand.woff'] });
  assert.equal(faces[1].family, 'Mono');
  assert.equal(faces[1].weight, '400');
  assert.equal(faces[1].style, 'italic');
});

const page = {
  title: 'Fixture', width: 800, height: 600, background: 'rgb(250, 250, 250)',
  boxes: [
    { p: -1, i: 0, kind: 'frame', name: 'card', tag: 'div', x: 100, y: 50, w: 300, h: 200, opacity: 1, fills: [{ type: 'solid', color: '#fff', opacity: 1 }], radius: 12, shadows: [], clip: true, stroke: { color: '#ccc', width: 2, style: 'dashed' } },
    { p: 0, i: 1, kind: 'text', name: 'Title', tag: '#text', x: 120, y: 70, w: 200, h: 48, opacity: 1, text: { content: 'Two\nlines', wrap: true, fontSize: 20, fontWeight: '700', fontFamily: 'Brand Sans', color: '#111', lineHeight: 1.2, letterSpacing: -0.5, textAlign: 'center' } },
    { p: 0, i: 2, kind: 'image', name: 'Photo', tag: 'img', x: 120, y: 130, w: 80, h: 60, opacity: 1, image: { url: 'https://example.com/a.png' } },
    { p: -1, i: 3, kind: 'svg', name: 'Logo', tag: 'svg', x: 10, y: 10, w: 24, h: 24, opacity: 1, svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill-rule="evenodd" d="M0 0h24v24H0z M6 6h12v12H6z" fill="#000"/></svg>' },
    { p: -1, i: 4, kind: 'raster', name: 'Map', tag: 'iframe', x: 500, y: 50, w: 200, h: 150, opacity: 1 }
  ],
  warnings: []
};

await test('boxes → layers: frame keeps fill, dashed inside stroke, radius and clipping', () => {
  const out = boxesToLayers(page, { at: { x: 1000, y: 0 }, name: 'example.com' });
  const root = out.nodes[0];
  assert.equal(out.rootIds[0], root.id);
  assert.equal(root.name, 'example.com');
  assert.equal(root.transform.x, 1000);
  assert.equal(root.style.fills[0].color, 'rgb(250, 250, 250)');
  const card = out.nodes.find(n => n.name === 'card');
  assert.equal(card.parentId, root.id);
  assert.equal(card.transform.x, 100);
  assert.equal(card.style.cornerRadius, 12);
  assert.equal(card.clipContent, true);
  assert.equal(card.style.strokes[0].align, 'inside');
  assert.deepEqual(card.style.strokes[0].dashPattern, [6, 4]);
});

await test('boxes → layers: text keeps the browser line breaks, its width and its place in the parent', () => {
  const out = boxesToLayers(page);
  const text = out.nodes.find(n => n.type === 'text');
  const card = out.nodes.find(n => n.name === 'card');
  assert.equal(text.parentId, card.id);
  assert.equal(text.text.content, 'Two\nlines');
  assert.equal(text.text.autoResize, 'width');
  assert.equal(text.text.fitWidth, true);
  assert.equal(text.text.letterSpacing, -0.5);
  // 2px slack, centred text shifts left by half of it.
  assert.equal(text.transform.width, 202);
  assert.equal(text.transform.x, 19);
  assert.equal(text.transform.y, 20);
});

await test('boxes → layers: images are proxied, even-odd SVGs are kept as pictures, missing embeds warn', () => {
  const out = boxesToLayers(page);
  const photo = out.nodes.find(n => n.name === 'Photo');
  assert.match(photo.style.fills[0].url, /^\/api\/snapshot\/asset\?url=/);
  const logo = out.nodes.find(n => n.name === 'Logo');
  assert.equal(logo.type, 'rectangle');
  assert.match(logo.style.fills[0].url, /^data:image\/svg\+xml/);
  const map = out.nodes.find(n => /^Map/.test(n.name));
  assert.equal(map.style.strokes[0].style, 'dashed');
  assert.ok(out.warnings.some(w => /could not be captured/.test(w)));
});

await test('render endpoint: other sites may not call it; other paths are left alone', async () => {
  const call = async (url, headers) => {
    let status = 0, body = '';
    const res = { writeHead: s => { status = s; }, end: b => { body = b; } };
    const handled = await handleRenderRequest({ url, method: 'GET', headers, socket: { remoteAddress: '127.0.0.1' } }, res);
    return { handled, status, body: body ? JSON.parse(body) : null };
  };
  assert.equal((await call('/api/snapshot?url=x', {})).handled, false);
  const cross = await call('/api/snapshot/render?url=https%3A%2F%2Fexample.com', { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' });
  assert.equal(cross.status, 403);
  assert.equal(cross.body.success, false);
});

await test('render: bad URLs and private addresses are refused before a browser starts', async () => {
  for (const url of ['ftp://example.com/', 'not a url', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.1/', 'http://user:pw@example.com/']) {
    await assert.rejects(renderSnapshot(url), err => err.status === 400, url);
  }
});

// ---- a real page, in a real browser ------------------------------------------------------
const FIXTURE = `<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title><style>
body{margin:0;font-family:Georgia,serif;background:#f5f3ef}
.hero{height:120px;background:conic-gradient(from 90deg at -10% 100%, #bcc1cd 0deg, #bcc1cd 90deg, #fff 360deg)}
.badge::before{content:"NEW";background:#fde047;padding:2px 6px;margin-right:8px}
.code div::before{content:counter(line);counter-increment:line;color:#999;margin-right:8px}
.code{counter-reset:line}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}
.panel{position:relative;margin:20px 40px;height:80px;background:#eee url(/dot.svg) no-repeat 100% 0}
.panel .lift{position:absolute;left:-20px;top:-10px;width:120px;height:60px;background:#fff}
.lab{width:40px;height:20px;background:oklab(0.6 0.1 -0.1)}
</style></head><body>
<div class="hero"></div>
<div id="app"></div>
<p class="badge">Badge text</p>
<div class="code"><div>first</div><div>second</div><div>third</div></div>
<a href="#">Home<span class="sr">Screen reader only</span></a>
<div class="panel"><div class="lift">Lifted</div></div>
<div class="lab"></div>
<img src="http://10.255.255.1/secret.png" alt="private">
<script>document.getElementById('app').innerHTML='<h1 id="js">Rendered by JS</h1>';</script>
</body></html>`;
const DOT = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle cx="5" cy="5" r="5" fill="red"/></svg>';

const server = http.createServer((req, res) => {
  if (req.url === '/dot.svg') { res.writeHead(200, { 'content-type': 'image/svg+xml' }); res.end(DOT); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(FIXTURE);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

let result = null;
try {
  result = await renderSnapshot(base, { allowLoopback: true, width: 1000 });
} catch (err) {
  if (err.code !== 'NO_BROWSER') throw err;
  console.log(`  - skipped the browser render checks: ${err.message}`);
  skipped = 6;
}

if (result) {
  const texts = result.boxes.filter(b => b.kind === 'text').map(b => b.text.content);
  await test('render: scripts run (text written by JavaScript is captured)', () => {
    assert.ok(texts.includes('Rendered by JS'), texts.join(' | '));
    assert.equal(result.title, 'Fixture');
    assert.equal(result.width, 1000);
  });
  await test('render: ::before text and counter() line numbers become text', () => {
    assert.ok(texts.includes('NEW'));
    for (const n of ['1', '2', '3']) assert.ok(texts.includes(n), `line ${n}: ${texts.join(' | ')}`);
  });
  await test('render: screen-reader-only text is left out', () => {
    assert.ok(texts.includes('Home'));
    assert.ok(!texts.some(t => /Screen reader only/.test(t)));
  });
  await test('render: a conic gradient keeps its start angle, centre and degree stops', () => {
    const hero = result.boxes.find(b => b.kind === 'frame' && b.fills?.some(f => f.type === 'conic-gradient'));
    const g = hero.fills.find(f => f.type === 'conic-gradient');
    assert.equal(g.angle, 90);
    assert.ok(Math.abs(g.center.x + 0.1) < 0.001 && Math.abs(g.center.y - 1) < 0.001, JSON.stringify(g.center));
    assert.deepEqual(g.stops.map(s => Math.round(s.offset * 100) / 100), [0, 0.25, 1]);
  });
  await test('render: a background picture is clipped on its own, so a child that sticks out stays whole', () => {
    const panel = result.boxes.find(b => b.kind === 'frame' && b.name === 'panel');
    assert.equal(panel.clip, false);
    const holder = result.boxes.find(b => b.p === panel.i && b.name === 'Background');
    assert.equal(holder.clip, true);
    assert.ok(result.boxes.some(b => b.p === holder.i && b.kind === 'image'));
    const lift = result.boxes.find(b => b.name === 'lift');
    assert.ok(lift.x < panel.x, 'the lifted child starts left of the panel');
  });
  await test('render: requests to private addresses are blocked and reported; oklab colors survive', () => {
    assert.ok(!result.boxes.some(b => b.kind === 'image' && /10\.255\.255\.1/.test(b.image?.url || '')));
    assert.ok(result.warnings.some(w => /private/i.test(w)), result.warnings.join(' | '));
    const lab = result.boxes.find(b => b.name === 'lab');
    assert.match(lab.fills[0].color, /^oklab\(/);
  });
}

server.close();
await closeSnapshotBrowser();
console.log(`  ${passed} passed${skipped ? `, ${skipped} skipped (no browser)` : ''}`);
