/**
 * Component slots: convert / wrap (⇧⌘S), instance-owned content that survives
 * syncing, preferred components (advisory and strict), min/max counts, undo.
 */
import assert from 'node:assert/strict';
import { createInitialDocument, createNode } from '../src/engine/document.js';
import { CommandEngine } from '../src/engine/commands.js';
import { validateSlot, listSlots, owningInstance, slotError } from '../src/engine/components.js';

const doc = createInitialDocument('Slots');
const engine = new CommandEngine(doc);
const page = () => engine.getActivePage();
const N = id => page().nodes[id];

// A Card main component with a header text and a body frame.
const card = createNode('frame', { name: 'Card', transform: { x: 0, y: 0, width: 300, height: 200 }, layout: { mode: 'stack-vertical', gap: 8 } });
engine.addNode(card);
const title = createNode('text', { name: 'Title', transform: { x: 0, y: 0, width: 200, height: 24 }, text: { content: 'Card title' } });
engine.addNode(title, card.id);
const body = createNode('frame', { name: 'Body', transform: { x: 0, y: 32, width: 300, height: 120 } });
engine.addNode(body, card.id);
const defaultLine = createNode('text', { name: 'Placeholder', transform: { x: 0, y: 0, width: 200, height: 20 }, text: { content: 'Content goes here' } });
engine.addNode(defaultLine, body.id);
const cardComponentId = engine.createComponentFromNode(card.id);

// Two more components to put in the slot.
const button = createNode('frame', { name: 'Button', transform: { x: 400, y: 0, width: 120, height: 40 } });
engine.addNode(button);
const buttonComponentId = engine.createComponentFromNode(button.id);
const badge = createNode('frame', { name: 'Badge', transform: { x: 400, y: 80, width: 60, height: 24 } });
engine.addNode(badge);
engine.createComponentFromNode(badge.id);

console.log('1. Only frames inside a main component can be slots...');
assert.match(slotError(page(), N(card.id)), /top level/i, 'the component root cannot be a slot');
assert.match(slotError(page(), N(title.id)), /Only a frame/);
assert.equal(slotError(page(), N(body.id)), null);
assert.throws(() => engine.convertToSlot(button.id), /top level/i);

console.log('2. Convert to slot sets rules and fills children...');
engine.convertToSlot(body.id, { maxItems: 3, preferred: [buttonComponentId] });
assert.equal(N(body.id).slot.name, 'Body');
assert.equal(N(body.id).slot.maxItems, 3);
assert.equal(N(body.id).layout.mode, 'stack-vertical', 'a slot without layout gets a vertical stack');
assert.equal(N(defaultLine.id).layout.sizingHorizontal, 'fill', 'default content fills the slot');
assert.equal(engine.undo(), true);
assert.equal(N(body.id).slot, undefined, 'one undo removes the slot');
engine.redo();
assert.equal(N(body.id).slot.maxItems, 3);

console.log('3. Instances own their slot content: add, reorder, delete survive sync...');
const [instId] = engine.duplicateNodes([card.id], { offset: 400 });
const inst = N(instId);
assert.equal(inst.mainNodeId, card.id);
const instBody = N(inst.childIds[1]);
assert.ok(instBody.slot, 'the instance slot keeps the slot rules');
assert.equal(instBody.childIds.length, 1, 'default content is copied into the instance');
const added = engine.insertIntoSlot(instBody.id, button.id);
assert.equal(N(added).mainNodeId, button.id, 'inserted content is an instance of Button');
assert.equal(N(added).layout.sizingHorizontal, 'fill');
assert.equal(owningInstance(page(), N(added)).id, added, 'a layer in a slot is an instance root of its own');
engine.reorderInSlot(instBody.id, added, 0);
assert.equal(N(instBody.id).childIds[0], added);
// Editing the main (forcing a sync) must not undo the instance's slot content.
engine.updateNode(title.id, { text: { content: 'Renamed' } }, 'Edit title');
assert.deepEqual(N(instBody.id).childIds.length, 2, 'sync keeps instance-owned slot content');
assert.equal(N(instBody.id).childIds[0], added, 'and its order');
assert.equal(N(inst.childIds[0]).text.content, 'Renamed', 'non-slot layers still follow the main');
// The inserted Button follows its own main.
engine.updateNode(button.id, { style: { cornerRadius: 12 } }, 'Round button');
assert.equal(N(added).style.cornerRadius, 12);
// Deleting default content in the instance does not bring it back.
const placeholderCopy = N(instBody.id).childIds[1];
engine.deleteNodes([placeholderCopy]);
engine.updateNode(title.id, { text: { content: 'Again' } }, 'Edit title');
assert.deepEqual(N(instBody.id).childIds, [added], 'deleted slot content stays deleted');

console.log('4. Rules: max count, preferred (advisory), strict preferred...');
let check = validateSlot(doc, page(), instBody.id);
assert.equal(check.ok, true);
assert.equal(check.count, 1);
const badgeIn = engine.insertIntoSlot(instBody.id, badge.id);
check = validateSlot(doc, page(), instBody.id);
assert.equal(check.ok, true, 'non-preferred content is allowed when not strict');
assert.ok(check.issues.some(i => i.level === 'info' && i.nodeId === badgeIn));
engine.updateSlot(body.id, { strictPreferred: true });
assert.equal(N(instBody.id).slot.strictPreferred, true, 'rule changes on the main reach instances');
check = validateSlot(doc, page(), instBody.id);
assert.equal(check.ok, false, 'strict: the Badge is now an error');
assert.throws(() => engine.insertIntoSlot(instBody.id, badge.id), /not a preferred component/);
engine.insertIntoSlot(instBody.id, button.id);
assert.throws(() => engine.insertIntoSlot(instBody.id, button.id), /full/, 'max 3');
assert.throws(() => engine.insertIntoSlot(body.id, card.id), /inside itself/);
engine.updateSlot(body.id, { minItems: 5, maxItems: 2 });
assert.equal(N(body.id).slot.maxItems, 5, 'max is never below min');

console.log('5. Wrap in new slot and listing slots...');
const footerA = createNode('rectangle', { name: 'A', transform: { x: 10, y: 160, width: 40, height: 20 } });
const footerB = createNode('rectangle', { name: 'B', transform: { x: 60, y: 170, width: 40, height: 20 } });
engine.addNode(footerA, card.id);
engine.addNode(footerB, card.id);
const footer = engine.wrapInSlot([footerA.id, footerB.id], { name: 'Footer' });
assert.equal(N(footer).parentId, card.id);
assert.deepEqual(N(footer).childIds, [footerA.id, footerB.id]);
assert.deepEqual([N(footer).transform.x, N(footer).transform.y, N(footer).transform.width, N(footer).transform.height], [10, 160, 90, 30]);
assert.deepEqual([N(footerB.id).transform.x, N(footerB.id).transform.y], [50, 10], 'children keep their place inside the new frame');
const slots = listSlots(doc, page(), card.id).map(s => s.name);
assert.deepEqual(slots, ['Body', 'Footer']);
assert.equal(doc.components.find(c => c.id === cardComponentId).mainNodeId, card.id);
engine.removeSlot(footer);
assert.equal(N(footer).slot, undefined);

console.log('✓ slots: all checks passed');
