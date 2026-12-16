/**
 * Figma Draw-style tools: path sampling, variable-width strokes, scatter / stretch
 * brushes, text on a path, pattern and noise fills, progressive blur, and their
 * code / SVG export.
 */
import assert from 'node:assert/strict';
import {
  flattenSegments, polylineLengths, pointAtLength, shapeSpine, widthAt, normalizeWidthProfile, variableWidthOutline,
  scatterStamps, stretchSlices, layoutTextOnPath, patternTileSize, patternFillCss, noisePixels, noiseCss,
  progressiveBlurBands, normalizeProgressiveBlur, seededRandom
} from '../src/engine/draw_effects.js';
import { LayoutTransformer } from '../src/compiler/layout.js';
import { buildSvgExport } from '../src/engine/exporters.js';
import { createInitialDocument, createNode } from '../src/engine/document.js';
import { CommandEngine } from '../src/engine/commands.js';

const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

console.log('1. Paths: flatten beziers, measure, sample...');
{
  const lines = flattenSegments([{ cmd: 'M', x: 0, y: 0 }, { cmd: 'L', x: 100, y: 0 }, { cmd: 'C', x1: 100, y1: 50, x2: 150, y2: 50, x: 150, y: 0 }]);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].length > 5, 'the curve is split into chords');
  const straight = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  assert.deepEqual(polylineLengths(straight), [0, 100, 200]);
  const mid = pointAtLength(straight, 150);
  assert.deepEqual([mid.x, mid.y], [100, 50]);
  near(mid.angle, Math.PI / 2);
  const circle = shapeSpine({ type: 'ellipse' }, { x: 0, y: 0, width: 100, height: 100 })[0];
  near(circle[0].x, 0); near(circle[0].y, 50, 0.5);
  assert.ok(circle.closed);
  const len = polylineLengths(circle).at(-1);
  near(len, Math.PI * 100, 2);
  assert.equal(seededRandom(5)(), seededRandom(5)(), 'grain and scatter are deterministic');
}

console.log('2. Variable width strokes follow the width profile...');
{
  assert.equal(widthAt('taper-both', 0), 0);
  assert.equal(widthAt('taper-both', 0.5), 1);
  near(widthAt('taper-both', 0.25), 0.5);
  assert.deepEqual(normalizeWidthProfile([{ t: 1, w: 2 }, { t: 0, w: 1 }]).map(p => p.t), [0, 1], 'profiles are sorted');
  const spine = Array.from({ length: 11 }, (_, i) => ({ x: i * 10, y: 0 }));
  const outline = variableWidthOutline(spine, 10, 'taper-end');
  assert.equal(outline.length, 22, 'left edge forward + right edge back');
  near(outline[0].y - outline[21].y, 10, 0.01); // full width at the start
  near(outline[10].y, outline[11].y, 0.01); // zero width at the end
}

console.log('3. Brushes: scatter stamps and stretch slices...');
{
  const spine = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  const stamps = scatterStamps(spine, { spacing: 25 });
  assert.equal(stamps.length, 5, '0, 25, 50, 75, 100');
  assert.ok(stamps.every(s => s.angle === 0 && s.scale === 1));
  const jittered = scatterStamps(spine, { spacing: 25, rotationJitter: 30, seed: 9 });
  assert.ok(jittered.some(s => s.angle !== 0));
  assert.deepEqual(scatterStamps(spine, { spacing: 25, rotationJitter: 30, seed: 9 }), jittered, 'same seed, same stamps');
  const slices = stretchSlices(spine, 4);
  assert.equal(slices.length, 4);
  assert.deepEqual(slices.map(s => s.sx), [0, 0.25, 0.5, 0.75]);
  near(slices.reduce((s, x) => s + x.length, 0), 100);
}

console.log('4. Text on a path: offset, alignment, side...');
{
  const spine = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  const measure = () => 10;
  const start = layoutTextOnPath('ABC', spine, measure);
  assert.deepEqual(start.glyphs.map(g => g.x), [5, 15, 25]);
  const centred = layoutTextOnPath('ABC', spine, measure, { align: 'center' });
  assert.deepEqual(centred.glyphs.map(g => g.x), [40, 50, 60]);
  const end = layoutTextOnPath('ABC', spine, measure, { align: 'end' });
  assert.deepEqual(end.glyphs.map(g => g.x), [75, 85, 95]);
  const offset = layoutTextOnPath('AB', spine, measure, { startOffset: 0.5 });
  assert.deepEqual(offset.glyphs.map(g => Math.round(g.x * 1000) / 1000), [55, 65]);
  const below = layoutTextOnPath('A', spine, measure, { side: 'below' });
  near(below.glyphs[0].angle, Math.PI, 1e-9);
  const over = layoutTextOnPath('ABCDEFGHIJKL', spine, measure);
  assert.equal(over.overflow, 2, 'characters past the end are reported, not drawn');
  const shifted = layoutTextOnPath('A', spine, measure, { baselineShift: 8 });
  near(shifted.glyphs[0].y, -8);
}

console.log('5. Pattern and noise fills...');
{
  assert.deepEqual(patternTileSize({ shape: 'dots', size: 12, spacing: 4 }), { width: 16, height: 16 });
  assert.deepEqual(patternTileSize({ shape: 'layer', spacing: 10, scale: 0.5 }, { width: 40, height: 20 }), { width: 30, height: 20 });
  assert.match(patternFillCss({ shape: 'dots', size: 12, spacing: 4, color: '#ff0000' }), /radial-gradient\(circle, #ff0000/);
  const px = noisePixels(8, 8, { density: 1, opacity: 1, color: '#ff0000' });
  assert.equal(px.length, 8 * 8 * 4);
  assert.deepEqual([...px.slice(0, 4)], [255, 0, 0, 255]);
  const none = noisePixels(8, 8, { density: 0 });
  assert.ok(none.every(v => v === 0));
  const half = noisePixels(64, 64, { density: 0.5, seed: 4 });
  const filled = [...half].filter((v, i) => i % 4 === 3 && v > 0).length / (64 * 64);
  assert.ok(filled > 0.4 && filled < 0.6, `density 0.5 → ${filled}`);
  assert.match(noiseCss({ size: 2 }), /^url\("data:image\/svg\+xml,.*feTurbulence/);
}

console.log('6. Progressive blur bands ramp the radius across the box...');
{
  const box = { x: 0, y: 0, width: 100, height: 200 };
  const bands = progressiveBlurBands(box, { startRadius: 0, endRadius: 20 }, 4);
  assert.deepEqual(bands.map(b => b.radius), [2.5, 7.5, 12.5, 17.5]);
  assert.equal(bands[0].polygon.length, 4);
  assert.equal(normalizeProgressiveBlur({ mode: 'background' }).mode, 'background');
  assert.equal(normalizeProgressiveBlur({}).mode, 'layer');
}

console.log('7. Code export: CSS for pattern / noise / progressive blur...');
{
  const lt = new LayoutTransformer();
  const css = lt.transformNodeToStyles({
    type: 'rectangle', transform: { width: 100, height: 100 },
    style: { fills: [{ type: 'solid', color: '#111111' }, { type: 'pattern', color: '#ffffff', pattern: { shape: 'grid', size: 8 } }], effects: [{ type: 'progressive-blur', mode: 'background', startRadius: 0, endRadius: 24 }] }
  });
  assert.match(css.background, /linear-gradient\(#ffffff 1px/);
  assert.match(css.background, /#111111$/, 'the solid fill stays underneath');
  assert.equal(css['backdrop-filter'], 'blur(24px)');
  assert.equal(css['mask-image'], 'linear-gradient(180deg, transparent, #000)');
}

console.log('8. SVG export: variable width as outline, text on a path as <textPath>...');
{
  const doc = createInitialDocument('Draw');
  const engine = new CommandEngine(doc);
  const line = createNode('line', { name: 'Ink', transform: { x: 0, y: 0, width: 200, height: 10 }, style: { fills: [], strokes: [{ color: '#112233', width: 6, widthProfile: 'taper-both' }] } });
  engine.addNode(line);
  const ring = createNode('ellipse', { name: 'Ring', transform: { x: 0, y: 40, width: 120, height: 120 }, style: { fills: [] } });
  engine.addNode(ring);
  const label = createNode('text', { name: 'Label', transform: { x: 0, y: 40, width: 120, height: 20 }, text: { content: 'ROUND & ROUND', fontSize: 14, path: { sourceNodeId: ring.id, align: 'center' } } });
  engine.addNode(label);
  const svg = buildSvgExport(doc, engine.getActivePage(), [line.id, ring.id, label.id]);
  assert.match(svg, /<path d="M[^"]+Z" fill="#112233"\/>/, 'the tapered stroke is a filled outline');
  assert.doesNotMatch(svg, /stroke="#112233"/);
  assert.match(svg, /<textPath href="#text-path-\d+" startOffset="50%" text-anchor="middle">ROUND &amp; ROUND<\/textPath>/);
}

console.log('✓ draw tools and effects: all checks passed');
