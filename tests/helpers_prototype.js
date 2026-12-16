/** Builds prototype player HTML for a one-frame document (tests only). */
import { PrototypeEngine } from '../src/engine/prototype.js';
import { createNode } from '../src/engine/document.js';

export async function generatePrototypeHtmlForTest(decorate = () => {}) {
  const frame = createNode('frame', { id: 'F', name: 'F', transform: { x: 0, y: 0, width: 400, height: 300 } });
  const media = createNode('rectangle', { id: 'M', name: 'Media', parentId: 'F', transform: { x: 0, y: 0, width: 320, height: 180 } });
  frame.childIds = ['M'];
  decorate(media);
  const doc = { name: 'Test', tokens: [], pages: [{ id: 'p', name: 'P', rootIds: ['F'], nodes: { F: frame, M: media } }] };
  return new PrototypeEngine(doc).generatePrototypeHtml();
}
