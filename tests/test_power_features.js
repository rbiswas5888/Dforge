/** Repeat Grid, live data, token modes, embeds and the "apply everywhere" matcher. */
import assert from 'node:assert/strict';
import { createNode } from '../src/engine/document.js';
import { createRepeatGrid, syncRepeatGrid, cellSignatures, fillGridLayer, countForSize, owningGrid } from '../src/engine/repeat_grid.js';
import { parseCsv, parseDataText, normalizeDataUrl, applyRecords, boundFields, recordsFromJson } from '../src/engine/live_data.js';
import { ensureTokenModes, setDocumentMode, setFrameMode, setTokenModeValue, effectiveMode } from '../src/engine/token_modes.js';
import { parseEmbedUrl, embedNodeSpec, embedHtml } from '../src/engine/embeds.js';
import { fetchLiveData } from '../src/engine/importer/snapshot_proxy.js';
import { generatePrototypeHtmlForTest } from './helpers_prototype.js';

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };
let seq = 0;
const makeId = t => `${t}_${++seq}`;

function cardPage() {
  const card = createNode('frame', { id: 'card', name: 'Card', transform: { x: 100, y: 100, width: 200, height: 120 }, style: { fills: [{ type: 'solid', color: '#ffffff', opacity: 1 }], cornerRadius: 8 } });
  const title = createNode('text', { id: 'title', name: '@name', parentId: 'card', transform: { x: 12, y: 12, width: 170, height: 20 }, text: { content: 'Name', fontSize: 16, color: '#111111' } });
  const photo = createNode('rectangle', { id: 'photo', name: '@avatar', parentId: 'card', transform: { x: 12, y: 40, width: 60, height: 60 }, style: { fills: [{ type: 'image', url: 'a.png', opacity: 1 }] } });
  card.childIds = ['title', 'photo'];
  return { id: 'p1', nodes: { card, title, photo }, rootIds: ['card'] };
}

console.log('Power features');

await test('repeat grid: wraps the layer, lays out cells and sizes the grid', () => {
  const pg = cardPage();
  const gridId = createRepeatGrid(pg, ['card'], { cols: 3, rows: 2, gapX: 10, gapY: 20 }, makeId, createNode);
  const g = pg.nodes[gridId];
  assert.deepEqual(pg.rootIds, [gridId]);
  assert.equal(g.childIds.length, 6);
  assert.equal(g.childIds[0], 'card');
  assert.deepEqual([g.transform.x, g.transform.y, g.transform.width, g.transform.height], [100, 100, 620, 260]);
  const last = pg.nodes[g.childIds[5]];
  assert.deepEqual([last.transform.x, last.transform.y], [420, 140]);
  assert.equal(last.childIds.length, 2);
  assert.equal(owningGrid(pg, last.childIds[0]).grid.id, gridId);
});

await test('repeat grid: restyling any cell restyles all; text stays per cell', () => {
  const pg = cardPage();
  const gridId = createRepeatGrid(pg, ['card'], { cols: 2, rows: 2 }, makeId, createNode);
  const g = pg.nodes[gridId];
  const cell3 = pg.nodes[g.childIds[2]];
  pg.nodes[cell3.childIds[0]].text.content = 'Ada';
  const before = cellSignatures(pg, g);
  cell3.style.cornerRadius = 24; // the user restyles cell 3
  const after = cellSignatures(pg, g);
  const changed = after.map((s, i) => (s !== before[i] ? i : -1)).filter(i => i >= 0);
  assert.deepEqual(changed, [2]);
  syncRepeatGrid(pg, gridId, makeId, 2);
  assert.ok(g.childIds.every(id => pg.nodes[id].style.cornerRadius === 24));
  assert.equal(pg.nodes[cell3.childIds[0]].text.content, 'Ada', 'content kept');
  assert.equal(pg.nodes[pg.nodes[g.childIds[1]].childIds[0]].text.content, 'Name');
});

await test('repeat grid: adding a layer to the template adds it to every cell; fewer rows remove cells', () => {
  const pg = cardPage();
  const gridId = createRepeatGrid(pg, ['card'], { cols: 2, rows: 2 }, makeId, createNode);
  const g = pg.nodes[gridId];
  const badge = createNode('ellipse', { id: 'badge', name: 'Badge', parentId: 'card', transform: { x: 150, y: 10, width: 20, height: 20 } });
  pg.nodes.badge = badge; pg.nodes.card.childIds.push('badge');
  syncRepeatGrid(pg, gridId, makeId);
  assert.ok(g.childIds.every(id => pg.nodes[id].childIds.length === 3));
  const removed = g.childIds.slice(2);
  g.repeatGrid.rows = 1;
  syncRepeatGrid(pg, gridId, makeId);
  assert.equal(g.childIds.length, 2);
  assert.ok(removed.every(id => !pg.nodes[id]), 'removed cells deleted');
  assert.equal(countForSize(430, 200, 20), 2);
  assert.equal(countForSize(650, 200, 20), 3);
});

await test('repeat grid: a dropped list fills one layer cell by cell, adding rows', () => {
  const pg = cardPage();
  const gridId = createRepeatGrid(pg, ['card'], { cols: 2, rows: 1 }, makeId, createNode);
  const n = fillGridLayer(pg, gridId, '0', ['Ada', 'Grace', 'Linus'], makeId);
  const g = pg.nodes[gridId];
  assert.equal(n, 3);
  assert.equal(g.repeatGrid.rows, 2);
  assert.deepEqual(g.childIds.slice(0, 3).map(id => pg.nodes[pg.nodes[id].childIds[0]].text.content), ['Ada', 'Grace', 'Linus']);
});

await test('live data: CSV (quotes, newlines, TSV), JSON paths and Google Sheets links', () => {
  assert.deepEqual(parseCsv('name,quote\nAda,"Hello, ""world"""\nGrace,"line1\nline2"'), [{ name: 'Ada', quote: 'Hello, "world"' }, { name: 'Grace', quote: 'line1\nline2' }]);
  assert.deepEqual(parseDataText('a\tb\n1\t2'), [{ a: '1', b: '2' }]);
  assert.deepEqual(parseDataText('{"data":{"items":[{"x":1}]}}', { path: 'data.items' }), [{ x: 1 }]);
  assert.deepEqual(recordsFromJson({ results: [{ id: 1 }], count: 1 }), [{ id: 1 }]);
  assert.deepEqual(parseDataText('one\ntwo'), [{ value: 'one' }, { value: 'two' }]);
  assert.equal(normalizeDataUrl('https://docs.google.com/spreadsheets/d/AbC_123/edit#gid=42'), 'https://docs.google.com/spreadsheets/d/AbC_123/export?format=csv&gid=42');
  assert.equal(normalizeDataUrl('https://api.example.com/x.json'), 'https://api.example.com/x.json');
});

await test('live data: @field and {{field}} bindings fill a frame, and refill on refresh', () => {
  const pg = cardPage();
  const sub = createNode('text', { id: 'sub', name: 'Sub', parentId: 'card', text: { content: 'Joined {{year}} · {{team.name}}' } });
  pg.nodes.sub = sub; pg.nodes.card.childIds.push('sub');
  assert.deepEqual(boundFields(pg, 'card').sort(), ['avatar', 'name', 'team.name', 'year']);
  applyRecords(pg, 'card', [{ name: 'Ada', avatar: 'https://x.test/a.png', year: 1843, team: { name: 'Engines' } }], makeId, { mapUrl: u => `/proxy?${u}` });
  assert.equal(pg.nodes.title.text.content, 'Ada');
  assert.equal(pg.nodes.sub.text.content, 'Joined 1843 · Engines');
  assert.equal(pg.nodes.photo.style.fills[0].url, '/proxy?https://x.test/a.png');
  applyRecords(pg, 'card', [{ name: 'Grace', year: 1952, team: { name: 'COBOL' } }], makeId);
  assert.equal(pg.nodes.sub.text.content, 'Joined 1952 · COBOL', 'template kept for refresh');
});

await test('live data: a Repeat Grid gets one record per cell and fits its rows to the data', () => {
  const pg = cardPage();
  const gridId = createRepeatGrid(pg, ['card'], { cols: 2, rows: 1 }, makeId, createNode);
  const r = applyRecords(pg, gridId, [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }, { name: 'E' }], makeId);
  const g = pg.nodes[gridId];
  assert.equal(g.repeatGrid.rows, 3);
  assert.equal(r.cells, 6);
  assert.deepEqual(g.childIds.slice(0, 5).map(id => pg.nodes[pg.nodes[id].childIds[0]].text.content), ['A', 'B', 'C', 'D', 'E']);
});

await test('token modes: switching recolours bound and matching colours; frames can override', () => {
  const doc = {
    tokens: [{ id: 'c', name: 'Colors', tokens: [
      { id: 'bg', name: 'Background / Main', type: 'color', value: '#0f172a' },
      { id: 'tx', name: 'Text / Primary', type: 'color', value: '#f8fafc' },
      { id: 'br', name: 'Brand / Primary', type: 'color', value: '#3b82f6' }
    ] }],
    pages: [{ id: 'p', rootIds: ['A', 'B'], nodes: {
      A: createNode('frame', { id: 'A', style: { fills: [{ type: 'solid', color: '#0f172a', tokenId: 'bg', opacity: 1 }] } }),
      B: createNode('frame', { id: 'B', style: { fills: [{ type: 'solid', color: '#0F172A', opacity: 1 }] } }),
      T: createNode('text', { id: 'T', parentId: 'A', text: { content: 'Hi', color: '#f8fafc' } })
    } }]
  };
  doc.pages[0].nodes.A.childIds = ['T'];
  const modes = ensureTokenModes(doc);
  assert.equal(modes.active, 'dark');
  const light = doc.tokens[0].tokens[0].valuesByMode.light;
  const changed = setDocumentMode(doc, 'light');
  const pg = doc.pages[0];
  assert.equal(pg.nodes.A.style.fills[0].color, light);
  assert.equal(pg.nodes.B.style.fills[0].color, light, 'unbound colour equal to the token value follows too');
  assert.notEqual(pg.nodes.T.text.color, '#f8fafc');
  assert.ok(changed >= 3);
  assert.equal(doc.tokens[0].tokens[0].value, light);
  setFrameMode(doc, pg, 'B', 'dark');
  assert.equal(pg.nodes.B.style.fills[0].color.toLowerCase(), '#0f172a');
  assert.equal(effectiveMode(doc, pg, 'B'), 'dark');
  setDocumentMode(doc, 'dark');
  assert.equal(pg.nodes.A.style.fills[0].color, '#0f172a');
  assert.equal(pg.nodes.B.style.fills[0].color.toLowerCase(), '#0f172a', 'override untouched');
  setTokenModeValue(doc, 'bg', 'dark', '#000000');
  assert.equal(pg.nodes.A.style.fills[0].color, '#000000');
});

await test('embeds: URLs are recognised and play as real players', () => {
  const yt = parseEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42');
  assert.equal(yt.kind, 'youtube'); assert.equal(yt.id, 'dQw4w9WgXcQ'); assert.equal(yt.start, 42);
  assert.equal(parseEmbedUrl('https://youtu.be/dQw4w9WgXcQ').id, 'dQw4w9WgXcQ');
  assert.equal(parseEmbedUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ').id, 'dQw4w9WgXcQ');
  assert.equal(parseEmbedUrl('https://vimeo.com/76979871').kind, 'vimeo');
  assert.equal(parseEmbedUrl('https://assets.example.com/anim.json').kind, 'lottie');
  assert.equal(parseEmbedUrl('https://cdn.example.com/vehicles.riv').kind, 'rive');
  assert.equal(parseEmbedUrl('https://cdn.example.com/clip.mp4').kind, 'video');
  assert.equal(parseEmbedUrl('https://example.com/page'), null);
  assert.equal(parseEmbedUrl('javascript:alert(1)'), null);
  const spec = embedNodeSpec(yt, { width: 640 });
  assert.equal(spec.transform.height, 360);
  assert.match(embedHtml(spec.embed), /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?start=42/);
  assert.match(embedHtml({ ...spec.embed }, { jsx: true }), /allowFullScreen style=\{\{/);
  assert.match(embedHtml({ kind: 'lottie', url: 'https://a/b.json', loop: true }), /data-lottie="https:\/\/a\/b\.json"/);
});

await test('embeds: the prototype player mounts them', async () => {
  const html = await generatePrototypeHtmlForTest(n => { n.embed = embedNodeSpec(parseEmbedUrl('https://youtu.be/dQw4w9WgXcQ')).embed; });
  assert.match(html, /window\.mountEmbed = function mountEmbed/);
  assert.match(html, /if \(node\.embed && window\.mountEmbed\)/);
});

await test('live data proxy refuses private addresses and non-data URLs', async () => {
  await assert.rejects(fetchLiveData('http://10.0.0.1/data.json'), /private network/);
  await assert.rejects(fetchLiveData('ftp://example.com/x.csv'), /Only http and https/);
});

console.log(`\n${passed} power-feature checks passed`);
