/**
 * DesignForge AI - AI Operation Validator Integrity Suite
 * Regression test: the pre-flight validator that gates AI-proposed document
 * patches must reject operations that would corrupt the document — node
 * identity mutation, dangling/cyclic parent references, and unknown
 * token bindings — rather than silently accepting them.
 */

import assert from 'node:assert';
import { OperationValidator } from '../src/ai/validator.js';

console.log('🧪 Starting AI Operation Validator Integrity Suite...\n');

function fixtureDoc() {
  return {
    pages: [{
      id: 'p1',
      rootIds: ['n1'],
      nodes: {
        n1: { id: 'n1', type: 'rectangle', parentId: null },
        n2: { id: 'n2', type: 'rectangle', parentId: 'n1' }
      }
    }],
    tokens: [{ id: 'col1', tokens: [{ id: 'token_bg_main', value: '#000' }] }]
  };
}

console.log('1. Testing node identity mutation is rejected...');
{
  const v = new OperationValidator(fixtureDoc(), 'p1');
  const res = v.validate({ type: 'updateNode', nodeId: 'n1', patch: { id: 'n2' } });
  assert.strictEqual(res.valid, false, 'id mutation must be rejected');
}
console.log('   ✓ Patches cannot change a node\'s id.\n');

console.log('2. Testing dangling parentId references are rejected...');
{
  const v = new OperationValidator(fixtureDoc(), 'p1');
  const res = v.validate({ type: 'updateNode', nodeId: 'n1', patch: { parentId: 'ghost-999' } });
  assert.strictEqual(res.valid, false, 'nonexistent parentId must be rejected');
}
console.log('   ✓ Reparenting onto a nonexistent node is rejected.\n');

console.log('3. Testing cyclic reparenting is rejected...');
{
  const v = new OperationValidator(fixtureDoc(), 'p1');
  const res = v.validate({ type: 'updateNode', nodeId: 'n1', patch: { parentId: 'n2' } });
  assert.strictEqual(res.valid, false, 'reparenting a node onto its own descendant must be rejected');
}
console.log('   ✓ Reparenting onto a descendant (a cycle) is rejected.\n');

console.log('4. Testing unknown token bindings are rejected...');
{
  const v = new OperationValidator(fixtureDoc(), 'p1');
  const res = v.validate({ type: 'updateNode', nodeId: 'n1', patch: { tokenBindings: { fill: 'tok_doesnotexist' } } });
  assert.strictEqual(res.valid, false, 'unknown tokenRef must be rejected');
}
console.log('   ✓ tokenBindings referencing a nonexistent token are rejected.\n');

console.log('5. Testing legitimate operations still pass...');
{
  const v = new OperationValidator(fixtureDoc(), 'p1');
  assert.strictEqual(v.validate({ type: 'updateNode', nodeId: 'n1', patch: { tokenBindings: { fill: 'token_bg_main' } } }).valid, true, 'valid token ref must pass');
  assert.strictEqual(v.validate({ type: 'updateNode', nodeId: 'n2', patch: { parentId: null } }).valid, true, 'moving a node to root must pass');
  assert.strictEqual(v.validate({ type: 'updateNode', nodeId: 'n1', patch: { name: 'Renamed' } }).valid, true, 'an ordinary rename must pass');
}
console.log('   ✓ Ordinary, non-corrupting operations remain accepted.\n');

console.log('🎉 ALL AI OPERATION VALIDATOR INTEGRITY CHECKS PASSED!');
