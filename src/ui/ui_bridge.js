/**
 * Bridge from the vanilla-JS shell to the DesignForge UI kit
 * (Theme Engine, interface icons, screens, dialogs, menus, inspector).
 *
 * The kit (src/ui/kit) is started by src/ui/kit/boot.js, which index.html
 * loads before app.js and which sets window.DesignForgeUI. Going through this
 * file keeps app.js free of DOM-only imports, so Node tests can still import
 * it; there every call is a harmless no-op.
 */

const ui = () => (typeof window !== 'undefined' ? window.DesignForgeUI : undefined);

/** Draw [data-icon] elements in `container` (the document observer also catches new ones). */
export function mountAppIcons(container) {
  return ui()?.mountAppIcons(container) ?? (() => {});
}

/** The Theme Engine, or null outside the browser. */
export function themeEngine() {
  return ui()?.getThemeEngine() ?? null;
}

export function mountAppearanceSettings(host) {
  return ui()?.mountAppearanceSettings(host) ?? null;
}

export function unmountIslandIn(host) {
  ui()?.unmountIslandIn(host);
}

export function openThemeMenu(anchor, options) {
  ui()?.openThemeMenu(anchor, options);
}

/** Tell UI surfaces that app data changed: notifyUI('profile', 'projects'). */
export function notifyUI(...topics) {
  ui()?.notifyUI(...topics);
}

export function setShellValue(key, value) {
  ui()?.setShellValue(key, value);
}

/** Settings screen in `host`, showing `tab`; `controller` is the app adapter. */
export function mountSettingsScreen(host, controller, tab) {
  return ui()?.mountSettingsScreen(host, controller, tab) ?? null;
}

export function setSettingsStatus(message, kind) {
  ui()?.setSettingsStatus(message, kind);
}

/** Workspace home in `host`. */
export function mountWorkspaceScreen(host, controller) {
  return ui()?.mountWorkspaceScreen(host, controller) ?? null;
}

/** { view: 'projects' | 'project-detail' | 'project-settings' | 'recent-files', projectId, tab } */
export function setWorkspaceRoute(route) {
  ui()?.setWorkspaceRoute(route);
}

/** { kind: 'new-project' } | { kind: 'new-file', projectId } | { kind: 'file-switcher' } | null */
export function setWorkspaceDialog(dialog) {
  ui()?.setWorkspaceDialog(dialog);
}

export function mountShellOverlays(controllers) {
  return ui()?.mountShellOverlays(controllers) ?? null;
}

/** Themed confirm(); outside the browser UI it falls back to window.confirm. */
export function confirmDialog(options) {
  const api = ui();
  if (api) return api.confirmDialog(options);
  return Promise.resolve(typeof confirm === 'function' ? confirm(options.message ? `${options.title}\n\n${options.message}` : options.title) : false);
}

/** Open an editor dialog ({ kind: 'export' | 'prototype' | 'share' | … }); null closes it. */
export function setEditorDialog(dialog) {
  ui()?.setEditorDialog(dialog);
}

/** The open editor dialog, or null. */
export function getEditorDialog() {
  return ui()?.getEditorDialog() ?? null;
}

/** Several-button dialog: resolves with the chosen value, or null if cancelled. */
export function choiceDialog(options) {
  const api = ui();
  if (api) return api.choiceDialog(options);
  return Promise.resolve(null);
}

/** Short notification at the bottom of the screen. No-op outside the browser. */
export function showToast(message, kind = 'info', duration = 3000) {
  ui()?.showToast(message, kind, duration);
}

export function alertDialog(options) {
  const api = ui();
  if (api) return api.alertDialog(options);
  if (typeof alert === 'function') alert(options.message ? `${options.title}\n\n${options.message}` : options.title);
  return Promise.resolve();
}

/** Themed prompt(): resolves with the text, or null if cancelled. */
export function promptDialog(options) {
  const api = ui();
  if (api) return api.promptDialog(options);
  return Promise.resolve(typeof prompt === 'function' ? prompt(options.label || options.title, options.initialValue || '') : null);
}

/** Classic menu bar in the .app-menu-bar element; controller = { run(id), state(id) }. */
export function mountAppMenuBar(host, controller) {
  return ui()?.mountAppMenuBar(host, controller) ?? null;
}

export function setMainMenuOpen(open) {
  ui()?.setMainMenuOpen(open);
}

/** { x, y, entries, onSelect(id), onClose() } opens the context menu; null closes it. */
export function setContextMenu(request) {
  ui()?.setContextMenu(request);
}

/** Design inspector in `host`; `controller` from ui/inspector_controller.js. */
export function mountInspector(host, controller) {
  return ui()?.mountInspector(host, controller) ?? null;
}

/** Re-render the inspector synchronously. */
export function refreshInspector() {
  ui()?.refreshInspector();
}

/** Design System Studio › 'tokens' | 'variables' in `host`; null outside the browser UI. */
export function mountDesignSystemView(host, view, controller) {
  return ui()?.mountDesignSystemView(host, view, controller) ?? null;
}

/**
 * Form dialog: fields [{ id, label, type: 'text'|'textarea'|'select'|'number'|'checkbox', options, value, placeholder }].
 * Resolves with { [id]: value } or null if cancelled.
 */
export function formDialog(options) {
  const api = ui();
  if (api?.formDialog) return api.formDialog(options);
  return Promise.resolve(null);
}
