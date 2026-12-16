import assert from 'node:assert';
import { createStoredZip } from '../src/engine/exporters.js';
import { ImportManager } from '../src/engine/importer/import_manager.js';

// A small archive in the layout XD uses: manifest + one artboard's graphicContent.agc.
const rgb = (r, g, b) => ({ mode: 'RGB', value: { r, g, b } });
const manifest = {
  name: 'Shop',
  children: [{ name: 'artwork', children: [{ path: 'artboard-a1', name: 'Home', 'uxdesign#bounds': { x: 0, y: 0, width: 375, height: 812 } }] }]
};
const artboard = {
  version: '1.5.0',
  children: [{
    type: 'artboard', id: 'a1', style: { fill: { type: 'solid', color: rgb(250, 250, 250) } },
    artboard: {
      ref: 'artboard-a1',
      children: [
        { type: 'shape', name: 'Card', transform: { a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 100 }, style: { fill: { type: 'solid', color: rgb(37, 99, 235) }, stroke: { type: 'solid', color: rgb(0, 0, 0), width: 2 } }, shape: { type: 'rect', x: 0, y: 0, width: 335, height: 120, r: [12, 12, 12, 12] } },
        { type: 'text', name: 'Title', transform: { tx: 24, ty: 60 }, style: { fill: { type: 'solid', color: rgb(17, 24, 39) }, font: { family: 'Inter', size: 24, style: 'Bold' }, textAttributes: { paragraphAlign: 'center' } }, text: { rawText: 'Welcome back', frame: { type: 'positioned' } } },
        { type: 'group', name: 'Badge', transform: { tx: 300, ty: 20 }, group: { children: [
          { type: 'shape', name: 'Dot', transform: { tx: 0, ty: 0 }, style: { fill: { type: 'solid', color: rgb(239, 68, 68) } }, shape: { type: 'circle', cx: 10, cy: 10, r: 10 } },
          { type: 'shape', name: 'Tick', transform: { tx: 30, ty: 0 }, style: { stroke: { type: 'solid', color: rgb(0, 0, 0), width: 1 } }, shape: { type: 'path', path: 'M0 10 L5 15 L15 0' } }
        ] } },
        { type: 'shape', name: 'Gradient box', transform: { tx: 0, ty: 300 }, style: { fill: { type: 'gradient' } }, shape: { type: 'rect', width: 10, height: 10 } },
        { type: 'bitmap', name: 'Photo' }
      ]
    }
  }]
};
const zip = await createStoredZip({
  mimetype: 'application/vnd.adobe.sparkler.project+dcxucf',
  manifest: JSON.stringify(manifest),
  'artwork/artboard-a1/graphics/graphicContent.agc': JSON.stringify(artboard)
});
const bytes = new Uint8Array(await zip.arrayBuffer());

const manager = new ImportManager();
assert.strictEqual(manager.detectFormat(bytes, 'shop.xd'), 'xd-binary');
const result = await manager.processImport(bytes, { fileName: 'shop.xd' });
assert.strictEqual(result.format, 'xd');
const page = result.document.pages[0];
const byName = Object.fromEntries(Object.values(page.nodes).map(n => [n.name, n]));
const frame = page.nodes[page.rootIds[0]];
assert.strictEqual(frame.name, 'Home');
assert.deepStrictEqual([frame.transform.width, frame.transform.height], [375, 812]);
assert.strictEqual(frame.style.fills[0].color, '#FAFAFA');

assert.deepStrictEqual([byName.Card.type, byName.Card.transform.x, byName.Card.transform.y, byName.Card.transform.width], ['rectangle', 20, 100, 335]);
assert.strictEqual(byName.Card.style.fills[0].color, '#2563EB');
assert.strictEqual(byName.Card.style.cornerRadius, 12);
assert.strictEqual(byName.Card.style.strokes[0].width, 2);

assert.strictEqual(byName.Title.text.content, 'Welcome back');
assert.strictEqual(byName.Title.text.fontWeight, '700');
assert.strictEqual(byName.Title.text.textAlign, 'center');
assert.ok(Math.abs(byName.Title.transform.y - (60 - 24 * 0.8)) < 1e-9, 'point text is placed by its baseline');

// Group bounds wrap the children, children are relative to the group.
const badge = byName.Badge;
assert.deepStrictEqual([badge.transform.x, badge.transform.y, badge.transform.width, badge.transform.height], [300, 20, 45, 20]);
assert.deepStrictEqual([byName.Dot.transform.x, byName.Dot.transform.y, byName.Dot.type], [0, 0, 'ellipse']);
assert.deepStrictEqual([byName.Tick.type, byName.Tick.transform.x, byName.Tick.transform.width], ['vector', 30, 15]);
assert.ok(frame.childIds.includes(badge.id) && badge.childIds.length === 2);

const warnings = result.document.metadata.importWarnings.join(' ');
assert.ok(/gradient/i.test(warnings) && /bitmap/.test(warnings), 'unsupported content is reported');

// As XD writes them: an artboard placed on the pasteboard with its layers in
// pasteboard coordinates, a shared gradient, and area (wrapping) text.
{
  const pasteboard = await createStoredZip({
    manifest: JSON.stringify({ name: 'Real', children: [{ name: 'artwork', children: [{ path: 'artboard-b2', name: 'Desk', 'uxdesign#bounds': { x: 1679, y: -91, width: 1440, height: 900 } }] }] }),
    'resources/graphics/graphicContent.agc': JSON.stringify({ resources: { gradients: { g1: { type: 'linear', stops: [{ offset: 0, color: rgb(15, 21, 28) }, { offset: 1, color: { mode: 'RGB', value: { r: 79, g: 88, b: 99 }, alpha: 0.5 } }] } } } }),
    'artwork/artboard-b2/graphics/graphicContent.agc': JSON.stringify({ children: [{ type: 'artboard', artboard: { ref: 'artboard-b2', children: [
      { type: 'shape', name: 'Bar', transform: { tx: 1844, ty: -67 }, style: { fill: { type: 'gradient', gradient: { x1: 0, y1: 0.5, x2: 1, y2: 0.5, ref: 'g1' } } }, shape: { type: 'rect', width: 400, height: 40 } },
      { type: 'text', name: 'Para', transform: { tx: 1844, ty: 100 }, style: { font: { family: 'SF Pro Text', size: 16 }, textAttributes: { lineHeight: 24 } }, text: { rawText: 'Long paragraph', frame: { type: 'area', width: 300, height: 48 } } },
      { type: 'text', name: 'Label', transform: { tx: 1779, ty: 0 }, style: { font: { family: 'Roboto', size: 20 }, textAttributes: { paragraphAlign: 'center' } }, text: { rawText: '$primary', frame: { type: 'positioned' }, paragraphs: [{ lines: [[{ x: -39.5, y: 0, from: 0, to: 8 }]] }] } }
    ] } }] })
  });
  const real = await manager.processImport(new Uint8Array(await pasteboard.arrayBuffer()), { fileName: 'real.xd' });
  const n = Object.fromEntries(Object.values(real.document.pages[0].nodes).map(x => [x.name, x]));
  assert.deepStrictEqual([n.Bar.transform.x, n.Bar.transform.y], [165, 24], 'pasteboard coordinates become artboard coordinates');
  assert.strictEqual(n.Bar.style.fills[0].type, 'linear-gradient');
  assert.deepStrictEqual([n.Bar.style.fills[0].from, n.Bar.style.fills[0].to], [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]);
  assert.deepStrictEqual(n.Bar.style.fills[0].stops.map(s => s.color), ['#0F151C', 'rgba(79, 88, 99, 0.5)']);
  assert.strictEqual(n.Para.text.autoResize, 'fixed', 'area text wraps');
  assert.strictEqual(n.Para.text.lineHeight, 1.5);
  // Centred point text: XD's anchor is the centre; line x gives the half width.
  assert.deepStrictEqual([n.Label.transform.x, n.Label.transform.width, n.Label.text.textAlign], [60.5, 79, 'center']);
}

await assert.rejects(manager.processImport(bytes, { fileName: 'x.fig' }), /no canvas\.fig inside/);
const empty = new Uint8Array(await (await createStoredZip({ 'readme.txt': 'hi' })).arrayBuffer());
await assert.rejects(manager.processImport(empty, { fileName: 'cloud.xd' }), /not recognised/);

console.log('Adobe XD import tests passed');
