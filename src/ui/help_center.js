/**
 * Help Center: the user guide inside the app.
 *
 * - Opens with ? (keyboard shortcuts), Help › Help Center, the ? button at
 *   the bottom right of the canvas, or "Help" in the command palette.
 * - Sections from help_content.js; the keyboard shortcut list comes from the
 *   app's shortcut registry, so it always matches what the keys do.
 * - Search covers every section and every shortcut.
 * - Keys show for this computer (Mac or Windows/Linux), with a switch.
 * - "Download guide" saves the whole guide as Markdown.
 */
import { HELP_SECTIONS, GESTURES, blockHtml, inlineHtml, sectionText, groupShortcuts, guideMarkdown } from './help_content.js';
import { isMac } from '../engine/shortcuts.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SHORTCUTS_ID = 'shortcuts';

export function installHelpCenter(app) {
  const state = { open: false, section: 'start', query: '', mac: isMac, returnFocus: null };

  const shortcuts = () => (app.shortcuts?.shortcuts || []).map(sc => ({ id: sc.id, name: sc.name, category: sc.category, mac: sc.macKey, win: sc.winKey }));

  // ------------------------------------------------------------------ dialog
  const root = document.createElement('div');
  root.id = 'helpCenter';
  root.className = 'help-center-backdrop';
  root.hidden = true;
  root.innerHTML = `
    <div class="help-center" role="dialog" aria-modal="true" aria-labelledby="helpCenterTitle">
      <header class="help-center-head">
        <span data-icon="LifeBuoy"></span>
        <h2 id="helpCenterTitle">Help Center</h2>
        <input type="search" id="helpSearch" placeholder="Search help and shortcuts" aria-label="Search help and shortcuts" autocomplete="off">
        <div class="help-platform" role="radiogroup" aria-label="Show keys for">
          <button role="radio" data-platform="mac">Mac</button>
          <button role="radio" data-platform="win">Windows / Linux</button>
        </div>
        <button class="help-icon-btn" data-act="close" title="Close (Esc)" aria-label="Close help"><span data-icon="X"></span></button>
      </header>
      <div class="help-center-body">
        <nav class="help-nav" aria-label="Help sections"></nav>
        <article class="help-content" tabindex="-1"></article>
      </div>
    </div>`;
  document.body.appendChild(root);
  const nav = root.querySelector('.help-nav');
  const content = root.querySelector('.help-content');
  const search = /** @type {HTMLInputElement} */ (root.querySelector('#helpSearch'));

  // A "?" button in the corner of the canvas, as in other design tools.
  const corner = document.createElement('button');
  corner.id = 'btnHelpCorner';
  corner.className = 'help-corner-btn';
  corner.title = 'Help and keyboard shortcuts (?)';
  corner.setAttribute('aria-label', 'Help and keyboard shortcuts');
  corner.textContent = '?';
  corner.addEventListener('click', () => open());
  (document.getElementById('canvasWrapper') || document.body).appendChild(corner);

  // ---------------------------------------------------------------- render
  function renderNav() {
    const items = [...HELP_SECTIONS.map(s => [s.id, s.title, s.icon]), [SHORTCUTS_ID, 'Keyboard shortcuts', 'Keyboard']];
    nav.innerHTML = `${items.map(([id, title, icon]) => `
      <button class="help-nav-item${!state.query && state.section === id ? ' active' : ''}" data-section="${id}" ${!state.query && state.section === id ? 'aria-current="page"' : ''}>
        <span data-icon="${icon}"></span><span>${esc(title)}</span>
      </button>`).join('')}
      <div class="help-nav-foot">
        <button class="help-nav-item" data-act="download"><span data-icon="Download"></span><span>Download guide (.md)</span></button>
        <button class="help-nav-item" data-act="tour"><span data-icon="Compass"></span><span>Start the interactive tour</span></button>
        <button class="help-nav-item" data-act="learn"><span data-icon="GraduationCap"></span><span>Tutorials &amp; Learning Center</span></button>
      </div>`;
    root.querySelectorAll('[data-platform]').forEach(b => {
      const on = (b.getAttribute('data-platform') === 'mac') === state.mac;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    });
  }

  function renderSection(id) {
    if (id === SHORTCUTS_ID) return renderShortcuts(shortcuts());
    const s = HELP_SECTIONS.find(x => x.id === id) || HELP_SECTIONS[0];
    const index = HELP_SECTIONS.indexOf(s);
    const next = HELP_SECTIONS[index + 1];
    content.innerHTML = `
      <h2>${esc(s.title)}</h2>
      <p class="help-summary">${esc(s.summary)}</p>
      ${s.blocks.map(b => blockHtml(b, state.mac)).join('')}
      <footer class="help-next">${next
        ? `<button data-section="${next.id}">Next: ${esc(next.title)} →</button>`
        : `<button data-section="${SHORTCUTS_ID}">Next: Keyboard shortcuts →</button>`}</footer>`;
  }

  function shortcutTable(items) {
    return `<table class="help-keys"><tbody>${items.map(i => `
      <tr><td>${esc(i.name)}</td><td><kbd>${esc(state.mac ? i.mac : i.win)}</kbd></td></tr>`).join('')}</tbody></table>`;
  }

  function renderShortcuts(list, heading = 'Keyboard shortcuts') {
    const groups = groupShortcuts(list);
    content.innerHTML = `
      <h2>${esc(heading)}</h2>
      <p class="help-summary">${list.length} shortcuts, shown for ${state.mac ? 'Mac' : 'Windows and Linux'}. Keys don't work while you are typing in a text field.</p>
      <div class="help-key-groups">${groups.map(([cat, items]) => `
        <section><h3>${esc(cat)}</h3>${shortcutTable(items)}</section>`).join('')}
        ${heading === 'Keyboard shortcuts' ? `<section><h3>Mouse and modifier gestures</h3><table class="help-keys"><tbody>${GESTURES.map(([a, b]) => `
          <tr><td>${esc(a)}</td><td>${inlineHtml(b, state.mac)}</td></tr>`).join('')}</tbody></table></section>` : ''}
      </div>`;
  }

  function renderSearch(q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = text => { const t = text.toLowerCase(); return words.every(w => t.includes(w)); };
    const sections = HELP_SECTIONS.filter(s => hit(sectionText(s)));
    const keys = shortcuts().filter(sc => hit(`${sc.name} ${sc.category} ${sc.mac} ${sc.win}`));
    const gestures = GESTURES.filter(([a, b]) => hit(`${a} ${b}`));
    if (!sections.length && !keys.length && !gestures.length) {
      content.innerHTML = `<h2>No results for “${esc(q)}”</h2><p class="help-summary">Try another word, or browse the sections on the left.</p>`;
      return;
    }
    content.innerHTML = `
      <h2>Results for “${esc(q)}”</h2>
      ${sections.length ? `<h3>Guides</h3><ul class="help-results">${sections.map(s => `
        <li><button data-section="${s.id}"><strong>${esc(s.title)}</strong><span>${esc(s.summary)}</span></button></li>`).join('')}</ul>` : ''}
      ${keys.length ? `<h3>Shortcuts</h3>${shortcutTable(keys)}` : ''}
      ${gestures.length ? `<h3>Gestures</h3><table class="help-keys"><tbody>${gestures.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${inlineHtml(b, state.mac)}</td></tr>`).join('')}</tbody></table>` : ''}`;
  }

  function render() {
    renderNav();
    if (state.query.trim()) renderSearch(state.query.trim());
    else renderSection(state.section);
  }

  // --------------------------------------------------------------- actions
  function show(sectionId) {
    state.section = sectionId;
    state.query = '';
    search.value = '';
    render();
    content.scrollTop = 0;
    content.focus({ preventScroll: true });
  }

  function open(sectionId = state.section) {
    if (!state.open) state.returnFocus = document.activeElement;
    state.open = true;
    root.hidden = false;
    show(sectionId);
    setTimeout(() => search.focus(), 0);
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    root.hidden = true;
    state.returnFocus?.focus?.();
  }

  function download() {
    const md = guideMarkdown(shortcuts());
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'DesignForge-user-guide.md' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  root.addEventListener('click', (e) => {
    if (e.target === root) return close();
    const el = /** @type {HTMLElement} */ (e.target).closest('[data-section], [data-act], [data-platform]');
    if (!el) return;
    if (el.dataset.section) return show(el.dataset.section);
    if (el.dataset.platform) { state.mac = el.dataset.platform === 'mac'; return render(); }
    const act = el.dataset.act;
    if (act === 'close') close();
    if (act === 'download') download();
    if (act === 'tour') { close(); app.startGuidedTour?.(); }
    if (act === 'learn') { close(); app.openLearnCenter?.(); }
  });

  search.addEventListener('input', () => { state.query = search.value; render(); });

  // Keys are handled on the document while help is open, not only inside the
  // dialog: Safari does not focus buttons on click, so focus can be on the
  // page behind it.
  document.addEventListener('keydown', (e) => {
    if (!state.open) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (!root.contains(/** @type {Node} */ (e.target))) {
      // Nothing behind the dialog reacts; typing goes to the search box.
      e.stopPropagation();
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); search.focus(); search.value += e.key; search.dispatchEvent(new Event('input')); }
    }
  }, true);

  root.addEventListener('keydown', (e) => {
    // Keep Tab inside the dialog.
    if (e.key === 'Tab') {
      const items = [...root.querySelectorAll('button, input, [tabindex="0"]')].filter(x => /** @type {HTMLElement} */ (x).offsetParent !== null);
      const first = /** @type {HTMLElement} */ (items[0]), last = /** @type {HTMLElement} */ (items[items.length - 1]);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    // The editor's own shortcuts must not fire while help is open.
    e.stopPropagation();
  });

  // ---------------------------------------------------------------- wiring
  // ? and Help › Keyboard Shortcuts call showShortcutModal.
  app.showShortcutModal = () => open(SHORTCUTS_ID);
  app.openHelpCenter = (sectionId) => open(sectionId);
  app.closeHelpCenter = close;
  app.registerMenuCommand?.('menuHelpCenter', () => open('start'));

  app.extraPaletteCommands = [...(app.extraPaletteCommands || []),
    { id: 'act_help_center', title: 'Help Center: how to use DesignForge', category: 'Help', icon: 'LifeBuoy', action: () => open('start') },
    { id: 'act_help_shortcuts', title: 'Keyboard shortcuts', category: 'Help', icon: 'Keyboard', shortcut: '?', action: () => open(SHORTCUTS_ID) }
  ];
}
