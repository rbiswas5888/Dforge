/**
 * DesignForge UI kit: the API the vanilla-JS shell calls, as
 * window.DesignForgeUI (see boot.js). app.js and friends reach it through
 * src/ui/ui_bridge.js, so they stay importable from Node tests.
 *
 * Plain DOM, no framework: every surface keeps the ids and attributes the
 * shell, tests and agents already use.
 */
import { getThemeEngine } from '../../theme/engine.js';
import { mountAppIcons, remountAllIcons } from './icons.js';
import { notifyUI, setShellValue, getShellValue, setStatus } from './store.js';
import { alertDialog, choiceDialog, confirmDialog, promptDialog, formDialog, showToast } from './overlays.js';
import { mountSettingsScreen, mountAppearanceSettings, openThemeMenu, SETTINGS_STATUS } from './settings.js';
import { mountWorkspaceScreen, setWorkspaceRoute, setWorkspaceDialog, mountWorkspaceDialogs } from './workspace.js';
import { mountEditorDialogs, setEditorDialog, getEditorDialog } from './editor-dialogs.js';
import { mountAppMenuBar, createMainMenu, setContextMenu } from './menus.js';
import { mountInspector, refreshInspector } from './inspector.js';
import { mountDesignSystemView } from './design-system-views.js';
import { registerDrawEditors, registerSpecEditor } from './draw-editors.js';

export {
  getThemeEngine, mountAppIcons, remountAllIcons, notifyUI, setShellValue, getShellValue, setStatus,
  alertDialog, choiceDialog, confirmDialog, promptDialog, formDialog, showToast,
  mountSettingsScreen, mountAppearanceSettings, openThemeMenu,
  mountWorkspaceScreen, setWorkspaceRoute, setWorkspaceDialog,
  setEditorDialog, getEditorDialog,
  mountAppMenuBar, setContextMenu,
  mountInspector, refreshInspector, mountDesignSystemView
};

// Draw tools add their inspector editors through the inspector's registries.
registerDrawEditors();
registerSpecEditor();

let started = false;

/** Start the Theme Engine and draw interface icons. Safe to call more than once. */
export function initDesignForgeUI() {
  const engine = getThemeEngine();
  if (!started) {
    started = true;
    mountAppIcons(document.body);
  }
  return engine;
}

export function setSettingsStatus(message, kind = 'info') {
  setStatus(SETTINGS_STATUS, message, kind);
}

/** Release a live surface (Design System table) mounted in `host`. */
export function unmountIslandIn(host) {
  host?.__dfDsView?.unmount();
}

let overlays = null;
let mainMenu = null;

/** App-wide overlays: workspace dialogs, editor dialogs and the UI3 main menu. Mount once at start-up. */
export function mountShellOverlays({ workspace, editor = null, menus = null, mainMenuAnchorId = 'ui3MainMenuBtn' } = {}) {
  overlays?.forEach(off => off());
  overlays = [];
  if (workspace) overlays.push(mountWorkspaceDialogs(workspace));
  if (editor) overlays.push(mountEditorDialogs(editor));
  mainMenu = menus ? createMainMenu(menus, mainMenuAnchorId) : null;
  return { unmount: () => { overlays?.forEach(off => off()); overlays = null; mainMenu?.setOpen(false); mainMenu = null; } };
}

/** Show / hide the UI3 main menu. */
export function setMainMenuOpen(open) {
  mainMenu?.setOpen(Boolean(open));
}
