/**
 * Layer filters, Remix, SVG/HTML paste sniffing and the Snapshot proxy's
 * address guard (the browser-only HTML layout is covered by tests/e2e/suites/standout.mjs).
 */
import assert from 'node:assert/strict';
import { filtersToCss, activeFilters, clampFilterValue } from '../src/engine/layer_filters.js';
import { buildRemixVariants, mapColor } from '../src/engine/remix.js';
import { extractSvgMarkup, isMeaningfulHtml, sanitizeHtml, svgToLayers } from '../src/engine/html_snapshot.js';
import { isPrivateAddress, isSameOriginRequest, fetchSnapshotHtml } from '../src/engine/importer/snapshot_proxy.js';
import { InspectCodeGenerator } from '../src/engine/inspect_generator.js';
import { buildSvgExport } from '../src/engine/exporters.js';
import { createNode } from '../src/engine/document.js';

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };

console.log('Standout features');

await test('filters: only non-neutral filters reach CSS, in a fixed order', () => {
  assert.equal(filtersToCss({ brightness: 100, blur: 0 }), '');
  assert.equal(filtersToCss({ contrast: 150, blur: 4 }), 'blur(4px) contrast(150%)');
  assert.equal(filtersToCss({ blur: 4 }, 2), 'blur(8px)');
  assert.equal(filtersToCss({ hueRotate: -30, grayscale: 100 }), 'hue-rotate(-30deg) grayscale(100%)');
});

await test('filters: values clamp to range; null and junk are ignored', () => {
  assert.equal(clampFilterValue('blur', 999), 50);
  assert.equal(clampFilterValue('brightness', null), null);
  assert.equal(clampFilterValue('brightness', 'abc'), null);
  assert.equal(clampFilterValue('nope', 3), null);
  assert.deepEqual(activeFilters({ brightness: null }), []);
});

await test('filters: CSS, Tailwind and SVG export carry them', () => {
  const node = createNode('rectangle', { name: 'Photo', style: { fills: [{ type: 'solid', color: 'rgba(10, 20, 30, 0.5)', opacity: 1 }], filters: { blur: 3, saturate: 140 } } });
  const data = new InspectCodeGenerator({}).generateInspectData(node);
  assert.match(data.css, /filter: blur\(3px\) saturate\(140%\);/);
  assert.match(data.tailwind, /\[filter:blur\(3px\)_saturate\(140%\)\]/);
  assert.match(data.tailwind, /bg-\[rgba\(10,20,30,0\.5\)\]/, 'no spaces inside a Tailwind arbitrary value');
  const page = { nodes: { [node.id]: node }, rootIds: [node.id] };
  assert.match(buildSvgExport({ name: 'x' }, page, [node.id]), /style="filter:blur\(3px\) saturate\(140%\)"/);
});

await test('remix: colour helpers keep format and alpha', () => {
  assert.equal(mapColor('#ff0000', c => ({ ...c, h: c.h + 120 })), '#00ff00');
  assert.equal(mapColor('#00000080', c => ({ ...c, l: 1 - c.l })), '#ffffff80');
  assert.equal(mapColor('rgba(255, 0, 0, 0.5)', c => ({ ...c, h: c.h + 240 })), 'rgba(0, 0, 255, 0.5)');
  assert.equal(mapColor('not a colour', c => c), 'not a colour');
});

await test('remix: variants are fresh copies beside the original; the original is untouched', () => {
  const frame = createNode('frame', { id: 'F', name: 'Card', transform: { x: 100, y: 50, width: 300, height: 200 }, style: { fills: [{ type: 'solid', color: '#0f172a', opacity: 1 }], cornerRadius: 8 }, layout: { mode: 'stack-vertical', paddingTop: 16, gap: 8 } });
  const title = createNode('text', { id: 'T', parentId: 'F', text: { content: 'Hello', fontSize: 28, color: '#f8fafc', fontFamily: 'Inter' } });
  frame.childIds = ['T'];
  frame.interactions = [{ trigger: 'click', action: 'navigate', targetId: 'X' }];
  const page = { nodes: { F: frame, T: title }, rootIds: ['F'] };
  const before = JSON.stringify(page);
  let n = 0;
  const variants = buildRemixVariants(page, 'F', { makeId: t => `${t}_${++n}` });
  assert.equal(JSON.stringify(page), before, 'original not mutated');
  assert.deepEqual(variants.map(v => v.kind), ['hue', 'invert-theme', 'editorial-type', 'soft-airy']);
  variants.forEach((v, i) => {
    const root = v.nodes[0];
    assert.equal(root.id, v.rootId);
    assert.equal(root.transform.x, 100 + 380 * (i + 1));
    assert.deepEqual(root.interactions, [], 'prototype links are not copied');
    const kid = v.nodes.find(x => x.parentId === root.id);
    assert.deepEqual(root.childIds, [kid.id]);
    assert.notEqual(kid.id, 'T');
  });
  const inverted = variants[1].nodes;
  assert.equal(inverted[0].style.fills[0].color.toLowerCase() > '#d', true, 'dark background became light');
  assert.equal(variants[2].nodes[1].text.fontFamily !== 'Inter', true, 'heading font changed');
  assert.equal(variants[3].nodes[0].style.cornerRadius, 16);
  assert.equal(variants[3].nodes[0].layout.paddingTop, 24);
});

await test('paste: SVG is recognised only when the clipboard is an SVG document', () => {
  assert.equal(extractSvgMarkup('<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>'), '<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>');
  assert.ok(extractSvgMarkup('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'));
  assert.equal(extractSvgMarkup('<div>hi</div><svg></svg>'), null);
  assert.equal(extractSvgMarkup('plain text'), null);
});

await test('paste: SVG becomes a frame of vector layers at the given spot and size', () => {
  const out = svgToLayers('<svg viewBox="0 0 20 10"><rect x="2" y="2" width="4" height="4" fill="#f00"/></svg>', { at: { x: 40, y: 60 }, size: { width: 40, height: 20 } });
  const root = out.nodes[0];
  assert.deepEqual([root.transform.x, root.transform.y, root.transform.width, root.transform.height], [40, 60, 40, 20]);
  assert.equal(root.childIds.length, 1);
  const rect = out.nodes.find(n => n.id === root.childIds[0]);
  assert.equal(rect.parentId, root.id);
  assert.equal(rect.transform.width, 8, 'children scale with the box');
});

await test('paste: HTML sniffing and sanitising', () => {
  assert.equal(isMeaningfulHtml('<meta charset="utf-8">just text'), false);
  assert.equal(isMeaningfulHtml('<div style="color:red">Card</div>'), true);
  const clean = sanitizeHtml('<div onclick="alert(1)">x</div><script>evil()</script><a href="javascript:alert(1)">y</a><iframe src="x"></iframe>');
  assert.doesNotMatch(clean, /onclick|<script|javascript:|<iframe/i);
});

await test('snapshot: private, loopback and metadata addresses are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '100.64.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

await test('snapshot: only the app itself may call the proxy', () => {
  assert.equal(isSameOriginRequest({ headers: { host: 'localhost:3001' } }), true);
  assert.equal(isSameOriginRequest({ headers: { host: 'localhost:3001', origin: 'http://localhost:3001', 'sec-fetch-site': 'same-origin' } }), true);
  assert.equal(isSameOriginRequest({ headers: { host: 'localhost:3001', origin: 'https://evil.example' } }), false);
  assert.equal(isSameOriginRequest({ headers: { host: 'localhost:3001', 'sec-fetch-site': 'cross-site' } }), false);
});

await test('snapshot: bad URLs and private hosts are rejected before any request', async () => {
  await assert.rejects(fetchSnapshotHtml('file:///etc/passwd'), /Only http and https/);
  await assert.rejects(fetchSnapshotHtml('not a url'), /not a valid URL/);
  await assert.rejects(fetchSnapshotHtml('http://169.254.169.254/latest/meta-data'), /private network/);
  await assert.rejects(fetchSnapshotHtml('http://user:pw@example.com'), /credentials/);
  await assert.rejects(fetchSnapshotHtml('http://localhost:1/'), /private network/, 'loopback by name is refused for remote callers');
});

console.log(`\n${passed} standout-feature checks passed`);
