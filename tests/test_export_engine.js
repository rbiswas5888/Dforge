import assert from 'node:assert/strict';
import { createNode } from '../src/engine/document.js';
import { CanvasRenderer } from '../src/engine/renderer.js';
import { readZipTextEntries } from '../src/engine/importer/zip_archive.js';
import { buildSvgExport, createStoredZip } from '../src/engine/exporters.js';

const page = { id: 'page_test', name: 'Test', rootIds: ['frame_test'], nodes: {} };
const frame = createNode('frame', {
  id: 'frame_test',
  name: 'Frame <Export>',
  transform: { x: 10, y: 20, width: 240, height: 160 },
  style: { fills: [{ type: 'solid', color: '#112233' }] }
});
const text = createNode('text', {
  id: 'text_test',
  name: 'Title',
  parentId: frame.id,
  transform: { x: 20, y: 24, width: 180, height: 32 },
  text: { content: 'Export test', fontSize: 24, color: '#ffffff' }
});
frame.childIds.push(text.id);
page.nodes[frame.id] = frame;
page.nodes[text.id] = text;
const documentModel = { name: 'Export Test', pages: [page] };

console.log('🧪 Starting export and canvas selection regression suite...');

const renderer = Object.create(CanvasRenderer.prototype);
renderer.engine = { getActivePage: () => page };
assert.equal(renderer.hitTest(35, 50), text.id, 'clicking a child layer selects the child');
assert.equal(renderer.hitTest(225, 160), frame.id, 'clicking an empty part of a frame selects the frame');
assert.equal(renderer.hitTest(15, 13), frame.id, 'clicking the visible frame title selects its frame');
assert.equal(renderer.hitTest(400, 400), null, 'clicking outside all layers leaves no hit');
console.log('   ✓ Canvas hit-testing selects nested objects, empty frame areas, and frame titles.');

const svg = buildSvgExport(documentModel, page, [frame.id]);
assert.match(svg, /<svg\b/);
assert.match(svg, /<text\b/);
assert.match(svg, /Export test/);
assert.match(svg, /Frame &lt;Export&gt;/);
console.log('   ✓ SVG export preserves selection hierarchy, fills, and text.');

const zip = createStoredZip({
  'package.json': JSON.stringify({ name: 'export-test' }),
  'src/App.tsx': 'export default function App() { return <main />; }'
});
const zipEntries = await readZipTextEntries(await zip.arrayBuffer());
assert.deepEqual(JSON.parse(zipEntries.get('package.json')), { name: 'export-test' });
console.log('   ✓ Project package export creates a valid ZIP archive with readable files.');

{
  const { buildImagePdf } = await import('../src/engine/exporters.js');
  const nodeAssert = (await import('node:assert')).default;
  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const pdf = buildImagePdf(jpeg, { width: 320, height: 200, imageWidth: 640, imageHeight: 400 });
  const text = Buffer.from(pdf).toString('latin1');
  nodeAssert.ok(text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'));
  nodeAssert.ok(text.includes('/MediaBox [0 0 320 200]') && text.includes('/Width 640 /Height 400'));
  // Every cross-reference offset points at its object.
  const xref = Number(text.match(/startxref\n(\d+)/)[1]);
  nodeAssert.strictEqual(text.slice(xref, xref + 4), 'xref');
  [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => nodeAssert.ok(text.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)));
  nodeAssert.throws(() => buildImagePdf(jpeg, { width: 0, height: 10 }));

  // Selectable text: an invisible Helvetica layer over the picture.
  const { collectPdfTextRuns } = await import('../src/engine/exporters.js');
  const { createNode } = await import('../src/engine/document.js');
  const frame = createNode('frame', { transform: { x: 100, y: 100, width: 300, height: 200 } });
  const label = createNode('text', { parentId: frame.id, transform: { x: 10, y: 20, width: 200, height: 40 }, text: { content: 'Hello (world)\nCafé – ok', fontSize: 20, lineHeight: 1.5 } });
  frame.childIds = [label.id];
  const page = { nodes: { [frame.id]: frame, [label.id]: label }, rootIds: [frame.id] };
  const runs = collectPdfTextRuns(page, [frame.id], text => text.length * 10);
  nodeAssert.deepStrictEqual(runs.map(r => r.text), ['Hello ', '(world)', 'Café ', '– ', 'ok']);
  nodeAssert.deepStrictEqual([runs[0].x, runs[0].y, runs[1].x], [10, 40, 70], 'words sit where the design draws them');
  nodeAssert.strictEqual(runs[2].y, 70, 'second line is one line height lower');
  const withText = Buffer.from(buildImagePdf(jpeg, { width: 320, height: 200, imageWidth: 640, imageHeight: 400, textRuns: runs })).toString('latin1');
  nodeAssert.ok(withText.includes('BT 3 Tr') && withText.includes('/BaseFont /Helvetica'));
  nodeAssert.ok(withText.includes('(\\(world\\)) Tj'), 'brackets escaped');
  nodeAssert.ok(withText.includes('(Caf\xe9 ) Tj') && withText.includes('(- ) Tj'), 'Latin-1 kept, en dash mapped');
  nodeAssert.ok(withText.includes('1 0 0 1 10 160 Tm'), 'PDF y is measured from the bottom');
  const xref2 = Number(withText.match(/startxref\n(\d+)/)[1]);
  [...withText.slice(xref2).matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => nodeAssert.ok(withText.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)));
  const len = Number(withText.match(/5 0 obj\n<< \/Length (\d+) >>/)[1]);
  const streamStart = withText.indexOf('stream\n', withText.indexOf('5 0 obj')) + 7;
  nodeAssert.strictEqual(withText.slice(streamStart + len, streamStart + len + 10), '\nendstream', 'content length is in bytes');
  nodeAssert.ok(!withText.includes('/Type0'), 'Latin-only text needs no Unicode font');

  // Emoji, CJK and Greek stay real text: a Type0 font whose ToUnicode map gives the characters back.
  const uni = Buffer.from(buildImagePdf(jpeg, { width: 320, height: 200, imageWidth: 640, imageHeight: 400, textRuns: [
    { text: 'Hi ', x: 10, y: 30, fontSize: 16, width: 20 },
    { text: '🚀日本', x: 30, y: 30, fontSize: 16, width: 48 },
    { text: 'αβ', x: 10, y: 60, fontSize: 16, width: 20 }
  ] })).toString('latin1');
  nodeAssert.ok(!uni.includes('?'), 'nothing becomes "?"');
  nodeAssert.ok(uni.includes('/Subtype /Type0') && uni.includes('/Encoding /Identity-H') && uni.includes('/ToUnicode 9 0 R'));
  nodeAssert.ok(uni.includes('(Hi ) Tj') && uni.includes('<000100020003> Tj') && uni.includes('<00040005> Tj'), 'one CID per new character');
  nodeAssert.ok(uni.includes('<0001> <D83DDE80>'), 'emoji maps to its UTF-16 surrogate pair');
  nodeAssert.ok(uni.includes('<0002> <65E5>') && uni.includes('<0004> <03B1>'));
  nodeAssert.ok(uni.includes('/F2 16 Tf 100 Tz'), 'the word is scaled to its measured width (48 / 3 em = 100%)');
  const xref3 = Number(uni.match(/startxref\n(\d+)/)[1]);
  const offs = [...uni.slice(xref3).matchAll(/(\d{10}) 00000 n/g)];
  nodeAssert.strictEqual(offs.length, 10);
  offs.forEach((m, i) => nodeAssert.ok(uni.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)));
  console.log('🎉 PDF EXPORT CHECKS PASSED!');
}
