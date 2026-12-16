/**
 * Font loading helpers: weight and style from style names, file names and a
 * TrueType/OpenType file's OS/2 table; the Google Fonts request URL; and the
 * missing-font check counting faces loaded into the page.
 */
import assert from 'node:assert/strict';
import { faceFromStyleName, faceOfFile, sfntFace, googleFontsUrl, FontLoader } from '../src/editor-core/font-loader.js';

console.log('Font loader');

assert.deepEqual(faceFromStyleName('Regular'), { weight: 400, style: 'normal' });
assert.deepEqual(faceFromStyleName('SemiBold'), { weight: 600, style: 'normal' });
assert.deepEqual(faceFromStyleName('Semi Bold Italic'), { weight: 600, style: 'italic' });
assert.deepEqual(faceFromStyleName('ExtraLight'), { weight: 200, style: 'normal' });
assert.deepEqual(faceFromStyleName('Black Oblique'), { weight: 900, style: 'italic' });
assert.deepEqual(faceFromStyleName('Bold'), { weight: 700, style: 'normal' });
console.log('   ✓ Style names map to CSS weights and styles.');

// A minimal sfnt: header + one table record ('OS/2') + a 64-byte OS/2 table.
function sfnt({ weight, italic }) {
  const bytes = new Uint8Array(12 + 16 + 64);
  const v = new DataView(bytes.buffer);
  v.setUint32(0, 0x00010000); v.setUint16(4, 1);
  v.setUint32(12, 0x4f532f32); v.setUint32(20, 28); v.setUint32(24, 64);
  v.setUint16(28 + 4, weight); v.setUint16(28 + 62, italic ? 1 : 0);
  return bytes;
}
assert.deepEqual(sfntFace(sfnt({ weight: 600, italic: false })), { weight: 600, style: 'normal' });
assert.deepEqual(sfntFace(sfnt({ weight: 300, italic: true })), { weight: 300, style: 'italic' });
assert.equal(sfntFace(new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 0, 0, 0, 0, 0, 0, 0])), null, 'WOFF2 is not read');
assert.deepEqual(faceOfFile('OpenSans-SemiBoldItalic.woff2', new Uint8Array(4)), { weight: 600, style: 'italic' }, 'falls back to the file name');
assert.deepEqual(faceOfFile('Brand-Regular.ttf', sfnt({ weight: 700 })), { weight: 700, style: 'normal' }, 'the file wins over its name');
console.log('   ✓ Font files give their weight and style (OS/2 table, else the file name).');

assert.equal(googleFontsUrl('Open Sans', [600, 400, 600]), 'https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600&display=swap');
assert.equal(googleFontsUrl('"Inter", sans-serif'), 'https://fonts.googleapis.com/css2?family=Inter&display=swap');
console.log('   ✓ Google Fonts requests name the family and the weights in use.');

// Without a browser there is nothing to load into; the loader says so.
const loader = new FontLoader({ fontSet: null });
assert.equal(loader.canReadSystemFonts, false);
assert.equal(await loader.systemPermission(), 'unsupported');
const res = await loader.loadFromSystem(['Open Sans', 'Open Sans']);
assert.deepEqual(res, { loaded: [], notFound: ['Open Sans'], unsupported: true });
assert.equal(loader.hasFace('Open Sans'), false);
console.log('   ✓ Without local font access, families are reported as not found.');

// A fake font set: the face is found by family name, quotes and case aside.
const withFaces = new FontLoader({ fontSet: [{ family: '"Open Sans"' }] });
assert.equal(withFaces.hasFace('open sans'), true);
console.log('   ✓ Faces already in the page count as loaded.');
