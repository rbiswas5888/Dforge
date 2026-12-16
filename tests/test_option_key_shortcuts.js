/**
 * Option-key shortcuts as a Mac keyboard sends them: with ⌥ held, `key` is the
 * Option character (⌥K types ˚, ⌥L types ¬) and only `code` names the key.
 */
import assert from 'node:assert';
import { ShortcutRegistry, normalizeKeyEvent, resolveShortcut, declaredModifiers } from '../src/engine/shortcuts.js';

// What a US Mac keyboard types with Option (and Option+Shift) held.
const OPTION_CHARS = {
  KeyT: ['†', 'ˇ'], KeyW: ['∑', '„'], KeyG: ['©', '˝'], KeyK: ['˚', ''], KeyP: ['π', '∏'],
  KeyL: ['¬', 'Ò'], KeyM: ['µ', 'Â'], KeyI: ['ˆ', 'ˆ'], KeyU: ['¨', '¨'], KeyS: ['ß', 'Í'],
  KeyX: ['≈', '˛'], KeyC: ['ç', 'Ç'], KeyV: ['√', '◊'], KeyE: ['´', '´'],
  Digit1: ['¡', '⁄'], Digit3: ['£', '‹'], Digit4: ['¢', '›'], Digit5: ['∞', 'ﬁ'],
  BracketRight: ['‘', '’'], BracketLeft: ['“', '”']
};
const codeFor = ch => /[A-Z]/i.test(ch) ? `Key${ch.toUpperCase()}` : /\d/.test(ch) ? `Digit${ch}` : ({ ']': 'BracketRight', '[': 'BracketLeft' })[ch];

const registry = new ShortcutRegistry(new Proxy({}, { get: () => () => {} }));

/** A keydown event for a display label such as '⌥⌘K' on a Mac or 'Alt+Ctrl+K' elsewhere. */
function eventFor(label, mac) {
  const mods = declaredModifiers(label);
  const keyChar = label.replace(/[⌘⌥⇧⌃]/g, '').split('+').pop();
  const code = codeFor(keyChar);
  const optionChar = OPTION_CHARS[code]?.[mods.shift ? 1 : 0];
  return {
    key: mac && mods.alt ? (optionChar || 'Dead') : (mods.shift && /[a-z]/i.test(keyChar) ? keyChar.toUpperCase() : keyChar.toLowerCase()),
    code,
    metaKey: mods.meta, ctrlKey: mods.ctrl, altKey: mods.alt, shiftKey: mods.shift, repeat: false,
    target: null, preventDefault() {}, stopPropagation() {}
  };
}

const altShortcuts = registry.shortcuts.filter(s => /⌥/.test(s.macKey || ''));
assert.ok(altShortcuts.length >= 15, 'there are Option shortcuts to check');

// Two shortcuts must not claim the same keys.
const seen = new Map();
for (const s of registry.shortcuts) {
  for (const label of [s.macKey, s.winKey]) {
    if (!label) continue;
    const m = declaredModifiers(label);
    const k = `${label === s.macKey ? 'mac' : 'win'}:${m.meta}${m.ctrl}${m.alt}${m.shift}:${label.replace(/[⌘⌥⇧⌃]/g, '').split('+').pop().toLowerCase()}`;
    assert.ok(!seen.has(k) || seen.get(k) === s.id, `${s.id} and ${seen.get(k)} both use ${label}`);
    seen.set(k, s.id);
  }
}

// The global listener only reaches here on the platform it runs on, so the
// Mac path is checked when the tests run on a Mac, and the other one elsewhere.
const mac = /Mac/.test(globalThis.navigator?.platform || '');
const failures = [];
for (const s of altShortcuts) {
  const raw = eventFor(mac ? s.macKey : s.winKey, mac);
  const resolved = resolveShortcut(registry.shortcuts, normalizeKeyEvent(raw), mac);
  if (resolved?.id !== s.id) failures.push(`${s.macKey} (${raw.key}) ran ${resolved?.id || 'nothing'} instead of ${s.id}`);
}
assert.deepStrictEqual(failures, [], failures.join('\n'));

console.log(`Option-key shortcuts: ${altShortcuts.length} checked as ${mac ? 'a Mac' : 'a Windows/Linux'} keyboard sends them`);
