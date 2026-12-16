import assert from 'node:assert';
import {
  createDesignFileDocument, findCoverFrame, DESIGN_FILE_PAGES,
  addCommentToDoc, replyToCommentInDoc, resolveCommentInDoc, deleteCommentFromDoc,
  deleteCommentMessage, normalizeComment
} from '../src/engine/document.js';
import { CommandEngine } from '../src/engine/commands.js';
import {
  saveVersion, listVersions, applyVersion, deleteVersion, renameVersion, autoVersionDue, MAX_VERSIONS
} from '../src/engine/version_history.js';
import { resolveShortcut, declaredModifiers, isMac } from '../src/engine/shortcuts.js';
import { ShortcutRegistry } from '../src/engine/shortcuts.js';

// --------------------------------------------------------- new file template
{
  const doc = createDesignFileDocument('Checkout redesign');
  assert.deepStrictEqual(doc.pages.map(p => p.name), ['Cover', 'Desktop', 'Tablet', 'Mobile', 'Components', 'Archive']);
  assert.strictEqual(DESIGN_FILE_PAGES.length, 6);
  const engine = new CommandEngine(doc);
  assert.strictEqual(engine.getActivePage().name, 'Desktop', 'a new file opens on the Desktop page');

  const frameOf = name => {
    const page = doc.pages.find(p => p.name === name);
    return page.nodes[page.rootIds[0]];
  };
  assert.deepStrictEqual([frameOf('Desktop').transform.width, frameOf('Desktop').transform.height], [1440, 1024]);
  assert.deepStrictEqual([frameOf('Tablet').transform.width, frameOf('Tablet').transform.height], [768, 1024]);
  assert.deepStrictEqual([frameOf('Mobile').transform.width, frameOf('Mobile').transform.height], [375, 812]);

  const cover = findCoverFrame(doc);
  assert.strictEqual(cover.page.name, 'Cover');
  assert.strictEqual(cover.node.transform.width, 1920);
  const title = Object.values(cover.page.nodes).find(n => n.name === 'Title');
  assert.strictEqual(title.text.content, 'Checkout redesign', 'cover shows the file name');
  for (const page of doc.pages) {
    for (const node of Object.values(page.nodes)) {
      if (node.parentId) assert.ok(page.nodes[node.parentId].childIds.includes(node.id), `${node.name} is linked to its parent`);
    }
  }

  // Switching pages is remembered for the next time the file opens.
  engine.setActivePage(doc.pages[3].id);
  assert.strictEqual(new CommandEngine(doc).getActivePage().name, 'Mobile');
}

// ------------------------------------------------------ comments as threads
{
  const doc = createDesignFileDocument('Comments');
  const thread = addCommentToDoc(doc, { x: 10, y: 20, pageId: doc.pages[1].id, author: 'Ana', text: 'Spacing looks off' });
  assert.strictEqual(thread.messages.length, 1);
  assert.strictEqual(thread.messages[0].text, 'Spacing looks off');

  assert.ok(replyToCommentInDoc(doc, thread.id, { author: 'Ben', text: 'Fixed in v2' }));
  assert.strictEqual(replyToCommentInDoc(doc, thread.id, { author: 'Ben', text: '   ' }), null, 'empty replies are ignored');
  assert.strictEqual(thread.messages.length, 2);

  resolveCommentInDoc(doc, thread.id, true);
  assert.strictEqual(thread.resolved, true);
  assert.ok(thread.resolvedAt);
  replyToCommentInDoc(doc, thread.id, { author: 'Ana', text: 'Still off on mobile' });
  assert.strictEqual(thread.resolved, false, 'a reply reopens a resolved thread');
  resolveCommentInDoc(doc, thread.id);
  assert.strictEqual(thread.resolved, true, 'toggle without a value');
  resolveCommentInDoc(doc, thread.id, false);
  assert.strictEqual(thread.resolved, false, 'reopen');

  assert.ok(deleteCommentMessage(doc, thread.id, thread.messages[1].id));
  assert.strictEqual(deleteCommentMessage(doc, thread.id, thread.messages[0].id), false, 'the first message is the thread');

  const legacy = normalizeComment({ id: 'c1', author: 'Old', text: 'Legacy note', createdAt: '2026-01-01T00:00:00Z' });
  assert.deepStrictEqual(legacy.messages.map(m => [m.author, m.text]), [['Old', 'Legacy note']], 'old comments become one-message threads');

  // Comment changes made through the engine can be undone.
  const engine = new CommandEngine(doc);
  engine.transact('Delete comment', () => deleteCommentFromDoc(doc, thread.id));
  assert.strictEqual(doc.comments.length, 0);
  engine.undo();
  assert.strictEqual(doc.comments.length, 1);
}

// ----------------------------------------------------------- version history
{
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const doc = createDesignFileDocument('Versions');
  const engine = new CommandEngine(doc);
  const page = doc.pages[1];
  const frameId = page.rootIds[0];

  const v1 = saveVersion(storage, doc, { label: 'Baseline' });
  assert.strictEqual(listVersions(storage, doc.id)[0].id, v1.id);
  assert.strictEqual(saveVersion(storage, doc, { auto: true }), null, 'no autosave without changes');
  assert.strictEqual(autoVersionDue(storage, doc.id, Date.now()), false);
  assert.strictEqual(autoVersionDue(storage, doc.id, Date.now() + 11 * 60 * 1000), true);

  engine.updateNode(frameId, { name: 'Changed' }, 'rename', page.id);
  engine.transact('Restore', () => applyVersion(doc, v1));
  assert.strictEqual(doc.pages[1].nodes[frameId].name, 'Desktop – 1440', 'restore brings back the saved content');
  engine.undo();
  assert.strictEqual(doc.pages[1].nodes[frameId].name, 'Changed', 'restore can be undone');

  assert.ok(renameVersion(storage, doc.id, v1.id, 'Ready for review'));
  assert.strictEqual(listVersions(storage, doc.id)[0].label, 'Ready for review');
  for (let i = 0; i < MAX_VERSIONS + 5; i++) {
    doc.name = `Versions ${i}`;
    saveVersion(storage, doc, { auto: true });
  }
  const list = listVersions(storage, doc.id);
  assert.ok(list.length <= MAX_VERSIONS, 'history is capped');
  assert.ok(list.some(v => v.label === 'Ready for review'), 'named versions outlive autosaves');
  assert.ok(deleteVersion(storage, doc.id, v1.id));
}

// ---------------------------------------------------------- shortcut clashes
{
  const registry = new ShortcutRegistry({});
  const key = (code, mods) => {
    const letter = code.replace('Key', '').toLowerCase();
    return { key: letter, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods };
  };
  const primary = isMac ? { metaKey: true } : { ctrlKey: true };
  const resolve = e => resolveShortcut(registry.shortcuts, e)?.id;

  assert.strictEqual(resolve(key('KeyK', { ...primary, altKey: true })), 'createComponent', '⌥⌘K creates a component');
  assert.strictEqual(resolve(key('KeyK', primary)), 'commandPalette', '⌘K still opens the palette');
  const mcp = resolve(key('KeyM', { ...primary, altKey: true, shiftKey: true }));
  assert.strictEqual(mcp, 'mcp-hub', 'MCP hub moved to ⌘⌥⇧M');
  const mask = resolve(key('KeyM', isMac ? { metaKey: true, ctrlKey: true } : { ctrlKey: true, altKey: true }));
  assert.strictEqual(mask, 'useAsMask', 'Use as mask keeps its Figma shortcut');
  assert.deepStrictEqual(declaredModifiers('Ctrl+Alt+Shift+M'), { meta: false, ctrl: true, alt: true, shift: true });
}

console.log('Design file template, comment threads, version history and shortcut tests passed');
