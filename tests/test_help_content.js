/**
 * The user guide must not drift from the app: every key written in it is a
 * real shortcut (with the same Mac and Windows keys as the registry) or one
 * of the few keys handled outside the registry. Also checks the Markdown
 * export and the guide's coverage of the registry.
 */
import assert from 'node:assert';
import fs from 'node:fs';
import { ShortcutRegistry } from '../src/engine/shortcuts.js';
import { HELP_SECTIONS, GESTURES, guideMarkdown, inlineHtml, keyFor } from '../src/ui/help_content.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`); };

const registry = new ShortcutRegistry({});
// Registered at run time by src/ui/standout_features.js.
registry.register({ id: 'swapFillStroke', name: 'Swap Fill and Stroke', category: 'Object', macKey: '⇧X', winKey: 'Shift+X', match: () => false, handler: () => {} });

/** Keys handled outside the registry, each checked by hand in the code. */
const OUTSIDE_REGISTRY = new Map([
  ['⌘J', 'Ctrl+J'],          // AI prompt bar, src/app.js keydown
  ['⌘P', 'Ctrl+P'],          // quick file switcher, src/app.js
  ['Space', undefined],      // hold to pan, ShortcutRegistry.bindGlobalListener
  ['⌘', 'Ctrl'], ['⇧', 'Shift'], ['⌥', 'Alt'], // modifiers in gestures
  ['↵', 'Enter'], ['⇧↵', 'Shift+Enter'],        // comment replies
  ['1', undefined], ['5', undefined], ['0', undefined] // opacity digits (registry: 0–9)
]);

const keysIn = text => [...String(text).matchAll(/\[\[(.+?)\]\](?!\])/g)].map(m => {
  const spec = m[1];
  const i = spec.indexOf('|');
  return i === -1 ? [spec, undefined] : [spec.slice(0, i), spec.slice(i + 1)];
});
const allText = [];
for (const s of HELP_SECTIONS) for (const b of s.blocks) {
  for (const v of [b.h, b.p, b.tip, ...(b.steps || []), ...(b.list || []), ...(b.table?.rows.flat() || [])]) if (v) allText.push(v);
}
for (const [a, b] of GESTURES) allText.push(a, b);
const guideKeys = allText.flatMap(keysIn);

console.log('User guide');

check('every key in the guide is a real shortcut with matching Mac and Windows keys', () => {
  const problems = [];
  for (const [mac, win] of guideKeys) {
    const byMac = registry.shortcuts.filter(sc => sc.macKey === mac);
    const plainKey = win === undefined;
    if (byMac.length) {
      const want = plainKey ? mac : win;
      if (!byMac.some(sc => sc.winKey === want || (plainKey && sc.winKey.startsWith(mac)))) problems.push(`${mac}|${win}: registry says ${byMac.map(s => s.winKey).join(' or ')}`);
      continue;
    }
    if (OUTSIDE_REGISTRY.has(mac) && OUTSIDE_REGISTRY.get(mac) === win) continue;
    if (registry.shortcuts.some(sc => sc.macKey.split(/\s*\/\s*/).includes(mac) || sc.macKey.startsWith(`${mac} `))) continue; // e.g. "Esc", "Tab / ⇧Tab", "↵ (Enter)"
    problems.push(`${mac}|${win}: not a known shortcut`);
  }
  assert.deepStrictEqual(problems, []);
});

check('the guide covers every tool shortcut', () => {
  const text = allText.join(' ');
  const missing = registry.shortcuts.filter(sc => sc.category === 'Tools').filter(sc => !text.includes(`[[${sc.macKey}`));
  assert.deepStrictEqual(missing.map(s => `${s.name} (${s.macKey})`), []);
});

check('keys render for the right platform', () => {
  assert.strictEqual(keyFor('⌘Z|Ctrl+Z', true), '⌘Z');
  assert.strictEqual(keyFor('⌘Z|Ctrl+Z', false), 'Ctrl+Z');
  assert.strictEqual(keyFor('⌘\\|Ctrl+\\', false), 'Ctrl+\\');
  assert.match(inlineHtml('Press [[⌘]|Ctrl+]]] now', false), /<kbd>Ctrl\+\]<\/kbd> now/);
  assert.match(inlineHtml('a <b> **c**', true), /a &lt;b&gt; <strong>c<\/strong>/, 'text is escaped');
});

check('the Markdown guide has every section and every shortcut', () => {
  const list = registry.shortcuts.map(sc => ({ name: sc.name, category: sc.category, mac: sc.macKey, win: sc.winKey }));
  const md = guideMarkdown(list);
  for (const s of HELP_SECTIONS) assert.ok(md.includes(`## ${s.title}`), s.title);
  for (const sc of list) assert.ok(md.includes(`| ${sc.name} | \`${sc.mac}\` | \`${sc.win}\` |`), sc.name);
  assert.ok(!/\[\[/.test(md), 'no raw key markup left');
});

check('docs/USER_GUIDE.md is up to date (npm run docs:guide)', () => {
  const list = registry.shortcuts.map(sc => ({ name: sc.name, category: sc.category, mac: sc.macKey, win: sc.winKey }));
  const onDisk = fs.readFileSync(new URL('../docs/USER_GUIDE.md', import.meta.url), 'utf8');
  assert.strictEqual(onDisk, `${guideMarkdown(list)}\n`, 'run npm run docs:guide');
});

console.log(`\n${passed} user guide checks passed`);
