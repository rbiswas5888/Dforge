/**
 * Native Figma (.fig) import: builds a small file in Figma's container layout
 * (ZIP → canvas.fig = "fig-kiwi" + version + deflated kiwi schema + deflated
 * message, plus meta.json and images/<sha1>) and reads it back.
 */
import assert from 'node:assert';
import zlib from 'node:zlib';
import { parseSchema, compileSchema, encodeBinarySchema } from 'kiwi-schema';
import { createStoredZip } from '../src/engine/exporters.js';
import { ImportManager } from '../src/engine/importer/import_manager.js';
import { readFigArchive, figPathToSvg } from '../src/engine/importer/fig_archive.js';
import { computeWorldBounds } from '../src/engine/layout.js';

// A subset of Figma's schema. Field ids and enum values are this file's own:
// the reader goes by the schema stored in the file, as it does for real files.
const SCHEMA = `
enum NodeType { DOCUMENT = 1; CANVAS = 2; FRAME = 3; TEXT = 4; ROUNDED_RECTANGLE = 5; VECTOR = 6; }
enum PaintType { SOLID = 0; IMAGE = 1; }
enum StackMode { NONE = 0; HORIZONTAL = 1; VERTICAL = 2; }
enum NumberUnits { RAW = 0; PIXELS = 1; PERCENT = 2; }
struct GUID { uint sessionID; uint localID; }
struct Color { float r; float g; float b; float a; }
struct Vector { float x; float y; }
struct Matrix { float m00; float m01; float m02; float m10; float m11; float m12; }
message ParentIndex { GUID guid = 1; string position = 2; }
message Image { byte[] hash = 1; string name = 2; }
message Paint { PaintType type = 1; Color color = 2; float opacity = 3; bool visible = 4; Image image = 5; }
message FontName { string family = 1; string style = 2; }
message Number { float value = 1; NumberUnits units = 2; }
message Path { uint commandsBlob = 1; }
message TextData { string characters = 1; uint[] characterStyleIDs = 2; NodeChange[] styleOverrideTable = 3; }
message NodeChange {
  GUID guid = 1; ParentIndex parentIndex = 2; NodeType type = 3; string name = 4; bool visible = 5;
  float opacity = 6; Vector size = 7; Matrix transform = 8; Paint[] fillPaints = 9; float cornerRadius = 10;
  StackMode stackMode = 11; float stackSpacing = 12; TextData textData = 13; FontName fontName = 14;
  float fontSize = 15; Number lineHeight = 16; bool internalOnly = 17; Path[] fillGeometry = 18;
  uint styleID = 19; bool frameMaskDisabled = 20;
}
message Blob { byte[] bytes = 1; }
message Message { NodeChange[] nodeChanges = 1; Blob[] blobs = 2; }
`;

const guid = (s, l) => ({ sessionID: s, localID: l });
const at = (x, y) => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const under = (parent, position) => ({ guid: parent, position });
const solid = (r, g, b, a = 1) => ({ type: 'SOLID', color: { r, g, b, a }, opacity: 1, visible: true });

// Path blob: M0 0 L10 0 L10 10 Z (command byte, then float32 pairs)
const pathBlob = (() => {
  const buf = new ArrayBuffer(1 + 8 + 1 + 8 + 1 + 8 + 1);
  const v = new DataView(buf); let o = 0;
  const pt = (cmd, x, y) => { v.setUint8(o++, cmd); v.setFloat32(o, x, true); o += 4; v.setFloat32(o, y, true); o += 4; };
  pt(1, 0, 0); pt(2, 10, 0); pt(2, 10, 10); v.setUint8(o, 0);
  return new Uint8Array(buf);
})();

const imageHash = new Uint8Array(20).map((_, i) => i + 1);
const imageHex = Array.from(imageHash, b => b.toString(16).padStart(2, '0')).join('');
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

const DOC = guid(0, 0), HOME = guid(0, 1), INTERNAL = guid(0, 2), CARD = guid(1, 1);
const message = {
  nodeChanges: [
    { guid: DOC, type: 'DOCUMENT', name: 'Document' },
    { guid: INTERNAL, parentIndex: under(DOC, 'b'), type: 'CANVAS', name: 'Internal Only Canvas', internalOnly: true },
    { guid: HOME, parentIndex: under(DOC, 'a'), type: 'CANVAS', name: 'Home' },
    { guid: guid(9, 9), parentIndex: under(INTERNAL, 'a'), type: 'FRAME', name: 'Hidden library', size: { x: 10, y: 10 }, transform: at(0, 0) },
    {
      guid: CARD, parentIndex: under(HOME, 'a'), type: 'FRAME', name: 'Card', size: { x: 300, y: 200 }, transform: at(100, 50),
      fillPaints: [solid(0.2, 0.4, 1)], cornerRadius: 12, stackMode: 'VERTICAL', stackSpacing: 8
    },
    // Listed out of order: siblings are sorted by their position key.
    { guid: guid(1, 4), parentIndex: under(CARD, 'c'), type: 'ROUNDED_RECTANGLE', name: 'Bar', size: { x: 300, y: 10 }, transform: at(0, 0), fillPaints: [solid(0, 0, 0)] },
    { guid: guid(1, 3), parentIndex: under(CARD, 'b'), type: 'ROUNDED_RECTANGLE', name: 'Hidden', visible: false, size: { x: 300, y: 50 }, transform: at(0, 0) },
    {
      guid: guid(1, 2), parentIndex: under(CARD, 'a'), type: 'TEXT', name: 'Title', size: { x: 200, y: 24 }, transform: at(0, 0),
      fillPaints: [solid(0.1, 0.1, 0.1)], fontName: { family: 'Inter', style: 'Bold' }, fontSize: 20, lineHeight: { value: 24, units: 'PIXELS' },
      textData: { characters: 'Hello', characterStyleIDs: [0, 1, 1, 1, 1], styleOverrideTable: [{ styleID: 1, fontName: { family: 'Inter', style: 'Regular' } }] }
    },
    { guid: guid(2, 1), parentIndex: under(HOME, 'b'), type: 'ROUNDED_RECTANGLE', name: 'Photo', size: { x: 64, y: 64 }, transform: at(500, 0), fillPaints: [{ type: 'IMAGE', opacity: 1, visible: true, image: { hash: imageHash, name: 'photo' } }] },
    { guid: guid(2, 2), parentIndex: under(HOME, 'c'), type: 'VECTOR', name: 'Tick', size: { x: 10, y: 10 }, transform: at(600, 0), fillPaints: [solid(1, 0, 0)], fillGeometry: [{ commandsBlob: 0 }] },
    // 40×20, rotated 90° about its top-left corner at (50, 0): its centre is (40, 20).
    { guid: guid(2, 3), parentIndex: under(HOME, 'd'), type: 'ROUNDED_RECTANGLE', name: 'Turned', size: { x: 40, y: 20 }, transform: { m00: 0, m01: -1, m02: 50, m10: 1, m11: 0, m12: 0 } }
  ],
  blobs: [{ bytes: pathBlob }]
};

const schema = parseSchema(SCHEMA);
const body = compileSchema(schema).encodeMessage(message);
const chunk = bytes => { const c = zlib.deflateRawSync(bytes); const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, c.length, true); return [len, c]; };
const header = new Uint8Array(12);
header.set(new TextEncoder().encode('fig-kiwi'));
new DataView(header.buffer).setUint32(8, 106, true);
const canvasFig = Buffer.concat([header, ...chunk(encodeBinarySchema(schema)), ...chunk(body)]);
const zip = await createStoredZip({
  'canvas.fig': canvasFig,
  'meta.json': JSON.stringify({ file_name: 'Sample' }),
  [`images/${imageHex}`]: png
});
const figBytes = new Uint8Array(await zip.arrayBuffer());

console.log('Native Figma (.fig) import');

// Through the import pipeline, as the Import dialog does.
const manager = new ImportManager();
assert.strictEqual(manager.detectFormat(figBytes, 'sample.fig'), 'fig-binary');
const result = await manager.processImport(figBytes, { fileName: 'sample.fig' });
assert.strictEqual(result.format, 'figma');
const doc = result.document;
assert.strictEqual(doc.name, 'Sample');
assert.deepStrictEqual(doc.pages.map(p => p.name), ['Home'], 'the internal-only canvas is skipped');
const page = doc.pages[0];
const byName = name => Object.values(page.nodes).find(n => n.name === name);
console.log('   ✓ Reads the archive, its pages and name; skips the internal canvas.');

const card = byName('Card');
assert.deepStrictEqual([card.type, card.transform.x, card.transform.y, card.transform.width, card.transform.height], ['frame', 100, 50, 300, 200]);
assert.strictEqual(card.style.fills[0].color, '#3366ff');
assert.strictEqual(card.style.cornerRadius, 12);
assert.strictEqual(card.layout.mode, 'stack-vertical');
assert.strictEqual(card.layout.gap, 8);
assert.strictEqual(card.clipContent, true);
assert.deepStrictEqual(card.childIds.map(id => page.nodes[id].name), ['Title', 'Hidden', 'Bar'], 'children sorted by position key');
assert.strictEqual(byName('Hidden').visible, false);
console.log('   ✓ Frames keep size, fill, radius, auto layout, clipping and child order.');

const title = byName('Title');
assert.strictEqual(title.text.content, 'Hello');
assert.strictEqual(title.text.fontFamily, 'Inter');
assert.strictEqual(title.text.fontWeight, '400', 'the style covering most characters (Regular) wins');
assert.strictEqual(title.text.fontSize, 20);
assert.strictEqual(title.text.lineHeight, 1.2);
assert.strictEqual(title.text.color, '#1a1a1a');
assert.ok(doc.metadata.importWarnings.some(w => /mixed styles/.test(w)));
console.log('   ✓ Text keeps content, font, size, line height and colour; mixed styles use the most common one.');

const photo = byName('Photo');
assert.strictEqual(photo.style.fills[0].type, 'image');
assert.ok(photo.style.fills[0].url.startsWith('data:image/png;base64,'));
const tick = byName('Tick');
assert.strictEqual(tick.type, 'vector');
assert.strictEqual(tick.vectorPaths[0].d, 'M0 0 L10 0 L10 10 Z');
assert.strictEqual(figPathToSvg(pathBlob), 'M0 0 L10 0 L10 10 Z');
const turned = byName('Turned');
assert.deepStrictEqual([turned.transform.x, turned.transform.y, turned.transform.rotation], [20, 10, 90]);
console.log('   ✓ Image fills are embedded; vector paths and rotation are converted.');

// Auto layout: the hidden layer takes no space, so Bar sits right under Title.
const bar = computeWorldBounds(page, byName('Bar').id);
assert.strictEqual(bar.y, 50 + 24 + 8);
console.log('   ✓ Auto layout skips hidden layers, as Figma does.');

// Errors
await assert.rejects(readFigArchive(await (await createStoredZip({ 'meta.json': '{}' })).arrayBuffer(), 'x.fig'), /no canvas\.fig/);
const notKiwi = await createStoredZip({ 'canvas.fig': new TextEncoder().encode('not-kiwi-data') });
await assert.rejects(readFigArchive(await notKiwi.arrayBuffer(), 'x.fig'), /no "fig-kiwi" header/);
console.log('   ✓ Archives without a Figma canvas are reported clearly.');
