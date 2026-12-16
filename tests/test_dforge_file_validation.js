/**
 * DesignForge AI - .dforge File Load Integrity Suite
 * Regression test: opening a .dforge file (or restoring an autosave) must
 * reject a structurally corrupt document — incompatible schema version,
 * dangling parent/child node references, mismatched node ids, or cyclic
 * hierarchies — instead of silently loading it into the live editor.
 */

import assert from 'node:assert';
import { StorageEngine, createDForgeBundle } from '../src/engine/storage.js';
import { createInitialDocument } from '../src/engine/document.js';

console.log('🧪 Starting .dforge File Load Integrity Suite...\n');

const engine = new StorageEngine();

console.log('1. Testing a well-formed document still loads cleanly...');
{
  const doc = createInitialDocument('Valid Project');
  const bundle = createDForgeBundle(doc);
  const restored = engine.unpackDForgeBundle(bundle);
  assert.strictEqual(restored.id, doc.id, 'valid document must round-trip unchanged');
}
console.log('   ✓ A valid document still loads without error.\n');

console.log('2. Testing an incompatible schema version is rejected...');
{
  const bad = {
    schemaVersion: '9.9.9',
    pages: [{ id: 'p1', nodes: { n1: { id: 'n1', type: 'frame', parentId: null } }, rootIds: ['n1'] }]
  };
  assert.throws(() => engine.unpackDForgeBundle(JSON.stringify(bad)), /Incompatible schemaVersion/);
}
console.log('   ✓ A document from an incompatible major schema version is rejected.\n');

console.log('3. Testing dangling parentId/childId references are rejected...');
{
  const danglingParent = {
    schemaVersion: '1.0.0',
    pages: [{ id: 'p1', nodes: { n1: { id: 'n1', type: 'frame', parentId: 'ghost' } }, rootIds: ['n1'] }]
  };
  assert.throws(() => engine.unpackDForgeBundle(JSON.stringify(danglingParent)), /dangling parentId/);

  const danglingChild = {
    schemaVersion: '1.0.0',
    pages: [{ id: 'p1', nodes: { n1: { id: 'n1', type: 'frame', parentId: null, childIds: ['ghost'] } }, rootIds: ['n1'] }]
  };
  assert.throws(() => engine.unpackDForgeBundle(JSON.stringify(danglingChild)), /dangling childId/);

  const danglingRoot = {
    schemaVersion: '1.0.0',
    pages: [{ id: 'p1', nodes: {}, rootIds: ['ghost'] }]
  };
  assert.throws(() => engine.unpackDForgeBundle(JSON.stringify(danglingRoot)), /nonexistent node/);
}
console.log('   ✓ Dangling parentId, childId, and rootIds references are rejected.\n');

console.log('4. Testing node-id/key mismatch is rejected...');
{
  const mismatched = {
    schemaVersion: '1.0.0',
    pages: [{ id: 'p1', nodes: { n1: { id: 'n2', type: 'frame', parentId: null } }, rootIds: ['n1'] }]
  };
  assert.throws(() => engine.unpackDForgeBundle(JSON.stringify(mismatched)), /mismatched id/);
}
console.log('   ✓ A node stored under a key that doesn\'t match its own id is rejected.\n');

console.log('5. Testing a cyclic parent hierarchy is rejected...');
{
  const cyclic = {
    schemaVersion: '1.0.0',
    pages: [{
      id: 'p1',
      nodes: {
        n1: { id: 'n1', type: 'frame', parentId: 'n2' },
        n2: { id: 'n2', type: 'frame', parentId: 'n1' }
      },
      rootIds: ['n1']
    }]
  };
  assert.throws(() => engine.unpackDForgeBundle(JSON.stringify(cyclic)), /cyclic parent hierarchy/);
}
console.log('   ✓ A node graph with a parent cycle is rejected.\n');

console.log('🎉 ALL .dforge FILE LOAD INTEGRITY CHECKS PASSED!');
