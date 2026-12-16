/**
 * Writes docs/USER_GUIDE.md from the same content as the in-app Help Center
 * (src/ui/help_content.js) and the shortcut registry.
 *
 *   npm run docs:guide
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ShortcutRegistry } from '../src/engine/shortcuts.js';
import { guideMarkdown } from '../src/ui/help_content.js';

const registry = new ShortcutRegistry({});
// Shortcuts that feature modules register when the editor starts.
registry.register({ id: 'swapFillStroke', name: 'Swap Fill and Stroke', category: 'Object', macKey: '⇧X', winKey: 'Shift+X', match: () => false, handler: () => {} });

const list = registry.shortcuts.map(sc => ({ name: sc.name, category: sc.category, mac: sc.macKey, win: sc.winKey }));
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'USER_GUIDE.md');
fs.writeFileSync(out, `${guideMarkdown(list)}\n`);
console.log(`Wrote ${path.relative(process.cwd(), out)} (${list.length} shortcuts)`);
