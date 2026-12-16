/**
 * Version history panel: list, save, rename, restore and delete versions of
 * the open file. Opened from File › Version history.
 */
import {
  applyVersion,
  autoVersionDue,
  deleteVersion,
  listVersions,
  renameVersion,
  saveVersion
} from '../engine/version_history.js';
import { mountAppIcons } from './ui_bridge.js';

const pages = n => `${n} page${n === 1 ? '' : 's'}`;

const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function when(iso) {
  const date = new Date(iso);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay
    ? `Today, ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function installVersionHistory(app) {
  const storage = () => (typeof localStorage !== 'undefined' ? localStorage : null);
  let lastFocus = null;

  app.saveDocumentVersion = (label, options = {}) => {
    const store = storage();
    if (!store) return null;
    try {
      return saveVersion(store, app.doc, { label, author: app.commentAuthorName?.() || '', ...options });
    } catch (error) {
      if (!options.auto) app.showToast?.(`Could not save the version: ${error.message}`, 'error');
      return null;
    }
  };

  // Automatic versions while editing, at most one every 10 minutes.
  // Checked on every edit, so it only reads storage once a minute.
  let nextCheck = 0;
  app.maybeAutoVersion = () => {
    const now = Date.now();
    if (now < nextCheck) return;
    nextCheck = now + 60 * 1000;
    const store = storage();
    if (!store || !app.doc?.id) return;
    if (autoVersionDue(store, app.doc.id, now)) app.saveDocumentVersion('Autosave', { auto: true });
  };

  function panel() {
    let el = document.getElementById('versionHistoryPanel');
    if (el) return el;
    el = document.createElement('aside');
    el.id = 'versionHistoryPanel';
    el.className = 'version-panel';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'false');
    el.setAttribute('aria-labelledby', 'versionPanelTitle');
    el.hidden = true;
    document.body.appendChild(el);
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); app.closeVersionHistory(); }
    });
    return el;
  }

  function render() {
    const el = panel();
    const store = storage();
    const versions = store ? listVersions(store, app.doc.id) : [];
    el.innerHTML = `
      <header class="version-panel-header">
        <h2 id="versionPanelTitle">Version history</h2>
        <button type="button" class="comment-icon-btn" data-version-close aria-label="Close version history" title="Close (Esc)">
          <span data-icon="X" data-icon-size="15"></span>
        </button>
      </header>
      <form class="version-save" data-version-save>
        <label for="versionLabelInput">Save the current file as a version</label>
        <div class="version-save-row">
          <input id="versionLabelInput" type="text" maxlength="80" placeholder="Name, e.g. Ready for review">
          <button type="submit" class="btn-primary">Save</button>
        </div>
      </form>
      <ol class="version-list" aria-label="Saved versions">
        <li class="version-item is-current">
          <div class="version-dot" aria-hidden="true"></div>
          <div class="version-text"><strong>Current version</strong><span>${escapeHtml(pages(app.doc.pages.length))}</span></div>
        </li>
        ${versions.map(v => `
          <li class="version-item${v.auto ? ' is-auto' : ''}" data-version-id="${escapeHtml(v.id)}">
            <div class="version-dot" aria-hidden="true"></div>
            <div class="version-text">
              <strong>${escapeHtml(v.label)}</strong>
              <span>${escapeHtml(when(v.createdAt))}${v.author ? ` · ${escapeHtml(v.author)}` : ''}${v.pageCount ? ` · ${pages(v.pageCount)}` : ''}</span>
            </div>
            <div class="version-actions">
              <button type="button" class="menu-dropdown-btn-sm" data-version-restore aria-label="Restore ${escapeHtml(v.label)}, ${escapeHtml(when(v.createdAt))}">Restore</button>
              <button type="button" class="comment-icon-btn" data-version-rename aria-label="Rename ${escapeHtml(v.label)}" title="Name this version"><span data-icon="Pencil" data-icon-size="14"></span></button>
              <button type="button" class="comment-icon-btn" data-version-delete aria-label="Delete ${escapeHtml(v.label)}" title="Delete"><span data-icon="Trash2" data-icon-size="14"></span></button>
            </div>
          </li>`).join('')}
      </ol>
      ${versions.length ? '' : '<p class="version-empty">No saved versions yet. Versions are also saved automatically every 10 minutes while you edit.</p>'}`;
    mountAppIcons(el);

    el.querySelector('[data-version-close]').addEventListener('click', () => app.closeVersionHistory());
    el.querySelector('[data-version-save]').addEventListener('submit', (event) => {
      event.preventDefault();
      const input = el.querySelector('#versionLabelInput');
      const version = app.saveDocumentVersion(input.value.trim() || 'Saved version');
      if (version) app.showToast?.(`Saved version "${version.label}"`, 'success', 1600);
      render();
      el.querySelector('#versionLabelInput')?.focus();
    });
    el.querySelectorAll('[data-version-id]').forEach(item => {
      const id = item.dataset.versionId;
      const version = versions.find(v => v.id === id);
      item.querySelector('[data-version-restore]').addEventListener('click', () => app.restoreDocumentVersion(id));
      item.querySelector('[data-version-rename]').addEventListener('click', async () => {
        const label = await app.showPromptModal?.({ title: 'Name this version', defaultValue: version.label, confirmText: 'Save' });
        if (label && renameVersion(storage(), app.doc.id, id, label)) render();
      });
      item.querySelector('[data-version-delete]').addEventListener('click', () => {
        deleteVersion(storage(), app.doc.id, id);
        render();
      });
    });
  }

  app.openVersionHistory = () => {
    lastFocus = document.activeElement;
    const el = panel();
    render();
    el.hidden = false;
    el.querySelector('#versionLabelInput')?.focus();
  };

  app.closeVersionHistory = () => {
    const el = document.getElementById('versionHistoryPanel');
    if (!el || el.hidden) return false;
    el.hidden = true;
    lastFocus?.focus?.();
    return true;
  };

  app.restoreDocumentVersion = (versionId) => {
    const store = storage();
    const version = listVersions(store, app.doc.id).find(v => v.id === versionId);
    if (!version) return false;
    // Keep what is on screen now, so a restore never loses work.
    app.saveDocumentVersion(`Before restoring "${version.label}"`, { auto: false });
    app.engine.transact(`Restore version "${version.label}"`, () => applyVersion(app.doc, version));
    const page = app.engine.getActivePage();
    if (page) app.engine.setActivePage(page.id);
    app.updatePagesList?.();
    app.renderer.render();
    app.showToast?.(`Restored "${version.label}". Undo with ⌘Z.`, 'success', 2400);
    if (!document.getElementById('versionHistoryPanel')?.hidden) render();
    return true;
  };
}
