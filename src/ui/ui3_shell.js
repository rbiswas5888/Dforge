/**
 * Figma UI3-style editor shell.
 *
 * - No top toolbar: the canvas gets the full height.
 * - Left panel header: main menu (logo ▾), file name, Design / System / Code,
 *   and search (⌘K). The main menu holds File, Edit, View… as fly-outs,
 *   plus "Back to files" and "Switch file".
 * - Right panel header: collaborators, Play, Share; then undo/redo, zoom,
 *   theme and More.
 * - Floating, rounded panels; a floating tool bar with a Dev Mode toggle;
 *   issues and the variables drawer sit in a small canvas corner chip.
 *
 * Existing elements are moved, not re-created, so every id, click handler
 * and shortcut keeps working. "View › Classic layout" switches back.
 * The main menu itself is createMainMenu in src/ui/kit/menus.js;
 * this file registers its navigation commands.
 */
import { setMainMenuOpen } from './ui_bridge.js';

const STORAGE_KEY = 'designforge_ui_layout';
// Through import.meta.url so the production build serves the fingerprinted file.
const LOGO_URL = new URL('../../assets/logo-64.png', import.meta.url).href;
const $ = id => document.getElementById(id);

export function isUi3Enabled() {
  try { return (localStorage.getItem(STORAGE_KEY) || 'ui3') === 'ui3'; } catch { return true; }
}

function el(tag, attrs = {}, html = '') {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (html) e.innerHTML = html;
  return e;
}

/** Builds the UI3 containers once; returns them. */
function scaffold() {
  if ($('ui3LeftHead')) return { left: $('ui3LeftHead'), right: $('ui3RightHead'), corner: $('ui3CanvasCorner') };
  const left = el('div', { id: 'ui3LeftHead', class: 'ui3-left-head' }, `
    <div class="ui3-row ui3-file-row">
      <button type="button" class="ui3-main-menu-btn" id="ui3MainMenuBtn" aria-haspopup="menu" aria-expanded="false" title="Main menu">
        <img src="${LOGO_URL}" alt="" width="18" height="18"><span class="ui3-caret" aria-hidden="true">▾</span>
      </button>
      <div class="ui3-file-slot" id="ui3FileSlot"></div>
      <button type="button" class="ui3-icon-btn" id="ui3HideUi" title="Hide UI (⌘\\)" aria-label="Hide UI">⇤</button>
    </div>
    <div class="ui3-row" id="ui3ModeSlot"></div>
    <div class="ui3-row" id="ui3SearchSlot"></div>`);
  const right = el('div', { id: 'ui3RightHead', class: 'ui3-right-head' }, `
    <div class="ui3-row ui3-collab-row"><div id="ui3AvatarSlot" class="ui3-avatars"></div><span class="ui3-spacer"></span><div id="ui3ShareSlot" class="ui3-share-slot"></div></div>
    <div class="ui3-row ui3-view-row" id="ui3ViewSlot"></div>`);
  const corner = el('div', { id: 'ui3CanvasCorner', class: 'ui3-canvas-corner' });
  return { left, right, corner };
}

/** Puts every element in its UI3 place. Idempotent, so it can run after the app's own resize handler. */
function place() {
  const { left, right, corner } = scaffold();
  const leftPanel = $('leftNavigatorSidebar');
  const rightPanel = $('rightSidebar');
  const canvas = $('canvasWrapper');
  if (!leftPanel || !rightPanel || !canvas) return;

  if (left.parentNode !== leftPanel) leftPanel.prepend(left);
  // Right header goes after the resize handle, before the tabs.
  const tabs = rightPanel.querySelector('.right-sidebar-header');
  if (right.parentNode !== rightPanel) rightPanel.insertBefore(right, tabs || rightPanel.firstChild);
  if (corner.parentNode !== canvas) canvas.appendChild(corner);

  const move = (node, slot) => { if (node && slot && node.parentNode !== slot) slot.appendChild(node); };
  // Left: file name + save state, modes, search.
  move($('projectTitleInput'), $('ui3FileSlot'));
  move($('saveBadge'), $('ui3FileSlot'));
  move($('btnTopMissingFontsBadge'), $('ui3FileSlot'));
  move($('topBarModeSwitcher'), $('ui3ModeSlot'));
  move($('btnOpenCommandPalette'), $('ui3SearchSlot'));
  // Right: people and sharing, then view controls.
  move($('collaboratorAvatarsContainer'), $('ui3AvatarSlot'));
  move($('btnPlayProtoTop'), $('ui3ShareSlot'));
  move($('btnTopShare'), $('ui3ShareSlot'));
  const view = $('ui3ViewSlot');
  move($('btnUndo'), view);
  move($('btnRedo'), view);
  if (view && !view.querySelector('.ui3-spacer')) view.appendChild(el('span', { class: 'ui3-spacer' }));
  move(document.querySelector('.zoom-pill'), view);
  move($('btnToggleTheme'), view);
  move(document.querySelector('.top-action-menu'), view);
  move($('btnWorkspaceProfile'), view);
  const breakpoints = $('topBreakpointBar');
  if (breakpoints) move(breakpoints, $('responsiveWorkspaceSection'));
  // Canvas corner: issues and the variables drawer (the status bar is hidden).
  move($('statusIssuesCount'), corner);
  move($('btnToggleBottomDrawer'), corner);
  const drawer = $('btnToggleBottomDrawer');
  if (drawer && !drawer.dataset.ui3) { drawer.dataset.ui3 = '1'; drawer.textContent = 'Variables'; }
  const mode = document.querySelector('#topBarModeSwitcher .mode-tab[data-mode="design-system"]');
  if (mode && !mode.dataset.ui3) { mode.dataset.ui3 = '1'; mode.textContent = 'System'; }
}

function wireMainMenu(app) {
  const btn = $('ui3MainMenuBtn');
  // The React main menu keeps aria-expanded on the button in step with its state.
  btn.addEventListener('click', (e) => { e.stopPropagation(); setMainMenuOpen(btn.getAttribute('aria-expanded') !== 'true'); });
  const projectName = () => {
    const id = app.workspaceStore?.getActiveProjectId?.();
    return id ? app.workspaceStore.getProject(id)?.name : null;
  };
  app.registerMenuCommand('navHome', () => app.showWorkspaceView('projects'));
  app.registerMenuCommand('navSwitchFile', () => app.openQuickFileSwitcher());
  app.registerMenuCommand('navProject', () => app.openActiveProjectInWorkspace(), () => {
    const name = projectName();
    return name ? { label: `Project: ${name}` } : { hidden: true };
  });
  app.registerMenuCommand('ui3ClassicLayout', () => setLayout(app, 'classic'));
  $('ui3HideUi').addEventListener('click', () => app.toggleUI?.());
}

/** Dev Mode toggle at the end of the floating tool bar, as in Figma. */
function addDevModeToggle(app) {
  const shelf = document.querySelector('.tool-shelf');
  if (!shelf || $('ui3DevModeToggle')) return;
  const toggle = el('button', { type: 'button', id: 'ui3DevModeToggle', class: 'ui3-devmode-toggle', role: 'switch', 'aria-checked': 'false', title: 'Dev Mode (⇧D)' },
    '<span class="ui3-switch" aria-hidden="true"><span></span></span><span class="ui3-devmode-label">Dev</span>');
  toggle.addEventListener('click', () => app.toggleDevMode?.());
  shelf.appendChild(toggle);
  const sync = () => {
    const on = !!(app.devMode || app.isDevMode || document.body.classList.contains('dev-mode'));
    toggle.setAttribute('aria-checked', String(on));
    toggle.classList.toggle('is-on', on);
  };
  const original = app.toggleDevMode?.bind(app);
  if (original) app.toggleDevMode = (...a) => { const r = original(...a); sync(); return r; };
  sync();
}

/** UI3 names for property sections. */
const SECTION_NAMES = { Transform: 'Position', 'Auto Layout': 'Auto layout', 'Layout Grid': 'Layout grid', 'Layout Grids': 'Layout grid' };
export function setLayout(app, layout) {
  try { localStorage.setItem(STORAGE_KEY, layout); } catch { /* private mode */ }
  // Moving elements back is not worth the complexity: reload into the chosen layout.
  window.location.reload();
}

/**
 * While the panels are hidden (⌘\), a small floating button brings them back.
 * It shows the shortcut too, so people who hid the panels by accident can recover.
 */
function addShowUiButton(app) {
  if ($('ui3ShowUiBtn')) return;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const shortcut = mac ? '⌘\\' : 'Ctrl+\\';
  const btn = el('button', { type: 'button', id: 'ui3ShowUiBtn', class: 'ui3-show-ui-btn', hidden: '', title: `Show UI (${shortcut})`, 'aria-label': `Show panels (${shortcut})` },
    `<span class="ui3-show-ui-icon" aria-hidden="true">⇥</span><span>Show UI</span><kbd>${shortcut}</kbd>`);
  btn.addEventListener('click', () => { if (app.uiHidden) app.toggleUI(); });
  ($('canvasWrapper') || document.body).appendChild(btn);
  const sync = () => {
    btn.hidden = !app.uiHidden;
    document.body.classList.toggle('ui-panels-hidden', !!app.uiHidden);
  };
  const original = app.toggleUI?.bind(app);
  if (original) {
    app.toggleUI = (...a) => {
      const r = original(...a);
      sync();
      // Keyboard users who hid the panels from the header land on the way back.
      if (app.uiHidden && document.activeElement?.id === 'ui3HideUi') btn.focus();
      return r;
    };
  }
  sync();
}

export function installUi3Shell(app) {
  addShowUiButton(app);
  // The classic layout stays available from View › Use UI3 layout.
  app.registerMenuCommand?.('menuToggleUi3', () => setLayout(app, isUi3Enabled() ? 'classic' : 'ui3'),
    () => ({ label: isUi3Enabled() ? 'Use classic layout' : 'Use new (UI3) layout' }));
  if (!isUi3Enabled()) return false;

  document.body.classList.add('ui3');
  place();
  wireMainMenu(app);
  addDevModeToggle(app);
  // The app's own resize handler moves the menu bar back into the (hidden) top bar; put things back after it.
  window.addEventListener('resize', () => { place(); app.renderer?.resize?.(); });

  // The inspector uses UI3's section names.
  app.inspectorSectionNames = SECTION_NAMES;
  app.updateInspector?.();

  // The canvas just grew (no top bar or status bar): re-measure it.
  requestAnimationFrame(() => { app.renderer?.resize?.(); app.rulerEngine?.updateRulerSizes?.(); app.renderer?.render?.(); });
  return true;
}
