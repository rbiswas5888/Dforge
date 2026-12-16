/**
 * App menu bar (classic layout), UI3 main menu, and the canvas / layers
 * context menu. All are non-modal popovers built on openMenu().
 */
import { h } from './dom.js';
import { openMenu } from './overlays.js';
import { APP_MENUS } from './app-menus.js';

/** File, Edit, View, … as a horizontal menu bar in `host`. */
export function mountAppMenuBar(host, controller) {
  let openId = null;
  let menu = null;
  const buttons = new Map();
  const bar = h('div', { role: 'menubar', 'aria-label': 'Application menu', class: 'df-menubar' });
  const close = () => { menu?.close(); menu = null; setOpen(null); };
  const setOpen = (id) => {
    openId = id;
    for (const [mid, b] of buttons) b.setAttribute('aria-expanded', String(mid === id));
  };
  const show = (id, focus = true) => {
    menu?.close();
    const def = APP_MENUS.find(m => m.id === id);
    const anchor = buttons.get(id);
    setOpen(id);
    menu = openMenu({
      anchor, entries: def.items, state: controller.state?.bind(controller), label: def.label, testId: `app-menu-${id}`,
      onSelect: (cmd) => { setOpen(null); menu = null; controller.run(cmd); },
      onClose: () => { if (openId === id) setOpen(null); }
    });
    menu.el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); move(id, 1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); move(id, -1); }
    });
    if (focus) requestAnimationFrame(() => menu?.focusFirst());
  };
  const move = (from, step) => {
    const i = APP_MENUS.findIndex(m => m.id === from);
    const next = APP_MENUS[(i + step + APP_MENUS.length) % APP_MENUS.length].id;
    buttons.get(next)?.focus();
    if (openId) show(next);
  };
  for (const m of APP_MENUS) {
    const btn = h('button', {
      type: 'button', role: 'menuitem', 'aria-haspopup': 'menu', 'aria-expanded': 'false', class: 'df-menubar-btn',
      onClick: () => (openId === m.id ? close() : show(m.id, false)),
      onMouseenter: () => { if (openId && openId !== m.id) show(m.id, false); },
      onKeydown: (e) => {
        if (e.key === 'ArrowRight') { e.preventDefault(); move(m.id, 1); }
        if (e.key === 'ArrowLeft') { e.preventDefault(); move(m.id, -1); }
        if (e.key === 'ArrowDown') { e.preventDefault(); show(m.id); }
      }
    }, m.label);
    buttons.set(m.id, btn);
    bar.appendChild(h('div', { 'data-menu': m.id }, btn));
  }
  host.replaceChildren(bar);
  return { el: bar, close, unmount: () => { close(); bar.remove(); } };
}

/** UI3 logo menu: navigation, the app menus as fly-outs, layout switch. */
export function createMainMenu(controller, anchorId = 'ui3MainMenuBtn') {
  let menu = null;
  const entries = [
    { id: 'navHome', label: 'Back to files', icon: 'ArrowLeft' },
    { id: 'navProject', label: 'Project', icon: 'Folder' },
    { id: 'navSwitchFile', label: 'Switch file…', icon: 'Search', shortcut: '⌘P' },
    { kind: 'divider' },
    ...APP_MENUS.map(m => ({ kind: 'submenu', id: `menu-${m.id}`, label: m.label, items: m.items })),
    { kind: 'divider' },
    { id: 'ui3ClassicLayout', label: 'Use classic layout', icon: 'Layout' }
  ];
  return {
    setOpen(open) {
      const anchor = document.getElementById(anchorId);
      if (!open) { menu?.close(); menu = null; anchor?.setAttribute('aria-expanded', 'false'); return; }
      if (menu) return;
      anchor?.setAttribute('aria-expanded', 'true');
      menu = openMenu({
        anchor, entries, state: controller.state?.bind(controller), label: 'Main menu', id: 'ui3MainMenu', testId: 'ui3-main-menu', minWidth: 232,
        onSelect: (cmd) => controller.run(cmd),
        onClose: () => { menu = null; anchor?.setAttribute('aria-expanded', 'false'); }
      });
    },
    isOpen: () => Boolean(menu)
  };
}

let contextMenu = null;

/** { x, y, entries, onSelect(id), onClose() } opens the context menu; null closes it. */
export function setContextMenu(request) {
  contextMenu?.close();
  contextMenu = null;
  if (!request) return;
  const returnFocus = document.activeElement;
  const current = openMenu({
    x: request.x + 2, y: request.y + 2, entries: request.entries, label: 'Context menu', id: 'canvasContextMenu', testId: 'context-menu', minWidth: 210,
    onSelect: (cmd) => request.onSelect(cmd),
    onClose: () => {
      if (contextMenu === current) contextMenu = null;
      request.onClose?.();
      returnFocus?.focus?.({ preventScroll: true });
    }
  });
  current.el.addEventListener('contextmenu', (e) => e.preventDefault());
  contextMenu = current;
}
