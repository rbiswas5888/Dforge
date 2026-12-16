import assert from 'node:assert';
import { createNode } from '../src/engine/document.js';
import { buildSvgExport } from '../src/engine/exporters.js';

for (const [textAlign, expected] of [['left', 0], ['center', 100], ['right', 200]]) {
  const node = createNode('text', { transform: { x: 40, y: 40, width: 200, height: 20 }, text: { content: 'Label', textAlign } });
  const page = { nodes: { [node.id]: node }, rootNodeIds: [node.id], childIds: [node.id] };
  const svg = buildSvgExport({ name: 't' }, page, [node.id]);
  assert.ok(svg.includes(`<text x="${expected}"`), `${textAlign} text anchor`);
  assert.ok(svg.includes(`<tspan x="${expected}"`), `${textAlign} line anchor`);
}
console.log('SVG export text alignment: passed');
