/**
 * Mirrors the workspace's design files to the folder on the server
 * (DF_DESIGN_FILES_DIR, see src/engine/server/design_files.js).
 *
 * localStorage stays the working copy, so the editor never waits on disk:
 *   - start(): reads the folder. Files that are new or newer there come into
 *     this browser; files that are new or newer here are written there.
 *   - after that, every save, delete and project rename is sent to the folder,
 *     a moment after the last change to that file.
 * When the folder is off or the server cannot be reached, nothing changes:
 * the app keeps saving in the browser as before.
 */

const DEFAULT_DELAY_MS = 1200;

export class FolderSync {
  /**
   * @param {import('./workspace_store.js').WorkspaceStore} store
   * @param {{ fetchImpl?: typeof fetch, delayMs?: number, base?: string,
   *   isOpen?: (fileId: string) => boolean }} [options]
   *   isOpen: true for the file in the editor (never replaced from disk while open).
   */
  constructor(store, { fetchImpl, delayMs = DEFAULT_DELAY_MS, base = '/api/files', isOpen = () => false } = {}) {
    this.store = store;
    this.fetch = fetchImpl || ((...args) => globalThis.fetch(...args));
    this.delayMs = delayMs;
    this.base = base;
    this.isOpen = isOpen;
    /** @type {{ enabled: boolean, folder: string|null, folderName: string|null, reason: string|null, lastSavedAt: string|null, error: string|null, pending: number }} */
    this.state = { enabled: false, folder: null, folderName: null, reason: null, lastSavedAt: null, error: null, pending: 0 };
    this.timers = new Map();
    this.listeners = new Set();
    this.unsubscribe = null;
    // Files created since this moment and never edited are the starter file a
    // new browser makes for itself; they are not copied into a folder that
    // already has designs (an edit sends them as usual).
    this.bornAt = Date.now();
  }

  isUntouchedStarter(file) {
    const created = Date.parse(file.createdAt || 0);
    return created >= this.bornAt - 1000 && Math.abs(Date.parse(file.updatedAt || 0) - created) < 1500;
  }

  /** Hear about state changes (enabled, saved, error). */
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setState(patch) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) { try { fn(this.state); } catch { /* ignore */ } }
  }

  async request(path, init = {}) {
    const res = await this.fetch(`${this.base}${path}`, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `The design files folder answered ${res.status}.`);
    return body;
  }

  /**
   * Turn the sync on if the server has a folder. Resolves with what changed:
   * { enabled, pulled: [fileIds], pushed: [fileIds], skipped: [fileIds] }.
   */
  async start() {
    let status;
    try {
      status = await this.request('/status');
    } catch (error) {
      this.setState({ enabled: false, reason: 'The design files folder could not be reached.', error: null });
      return { enabled: false, pulled: [], pushed: [], skipped: [] };
    }
    this.setState({ enabled: Boolean(status.enabled), folder: status.folder, folderName: status.folderName, reason: status.reason || null });
    if (!status.enabled) return { enabled: false, pulled: [], pushed: [], skipped: [] };
    const result = await this.reconcile();
    if (!this.unsubscribe) this.unsubscribe = this.store.subscribe(event => this.onStoreEvent(event));
    return { enabled: true, ...result };
  }

  stop() {
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const t of this.timers.values()) clearTimeout(t.timer);
    this.timers.clear();
  }

  /** Bring both sides up to date: the newer copy of each file wins. */
  async reconcile() {
    const pulled = [];
    const pushed = [];
    const skipped = [];
    let disk;
    try {
      disk = await this.request('');
    } catch (error) {
      this.setState({ error: error.message });
      return { pulled, pushed, skipped };
    }
    const local = new Map(this.store.getDesignFiles().map(f => [f.id, f]));
    const onDisk = new Map(disk.files.map(f => [f.id, f]));

    for (const remote of disk.files) {
      const mine = local.get(remote.id);
      const newer = !mine || Date.parse(remote.updatedAt) > Date.parse(mine.updatedAt || 0) + 1000;
      if (!newer) continue;
      if (mine && this.isOpen(remote.id)) { skipped.push(remote.id); continue; }
      try {
        const document = await this.request(`/${encodeURIComponent(remote.id)}`);
        this.store.importDesignFile(remote, document);
        pulled.push(remote.id);
      } catch (error) {
        console.warn(`Could not read "${remote.path}" from the design files folder:`, error);
        skipped.push(remote.id);
      }
    }

    for (const mine of local.values()) {
      const remote = onDisk.get(mine.id);
      if (!remote && disk.files.length && this.isUntouchedStarter(mine)) { skipped.push(mine.id); continue; }
      if (remote && Date.parse(remote.updatedAt) >= Date.parse(mine.updatedAt || 0) - 1000) continue;
      if (await this.push(mine.id)) pushed.push(mine.id);
    }
    return { pulled, pushed, skipped };
  }

  onStoreEvent(event) {
    if (event.type === 'file-saved') this.schedule(`file:${event.fileId}`, () => this.push(event.fileId));
    else if (event.type === 'file-deleted') {
      this.cancel(`file:${event.fileId}`);
      this.schedule(`delete:${event.fileId}`, () => this.remove(event.fileId), 0);
    } else if (event.type === 'project-updated') this.schedule(`project:${event.projectId}`, () => this.renameProject(event.projectId));
  }

  schedule(key, fn, delay = this.delayMs) {
    this.cancel(key);
    const timer = setTimeout(async () => {
      this.timers.delete(key);
      this.setState({ pending: this.timers.size });
      await fn();
    }, delay);
    this.timers.set(key, { timer, fn });
    this.setState({ pending: this.timers.size });
  }

  cancel(key) {
    const t = this.timers.get(key);
    if (t) clearTimeout(t.timer);
    this.timers.delete(key);
  }

  /** Send everything that is waiting now (before the page closes, in tests). */
  async flush() {
    const waiting = [...this.timers.values()];
    for (const t of waiting) clearTimeout(t.timer);
    this.timers.clear();
    this.setState({ pending: 0 });
    for (const t of waiting) await t.fn();
  }

  async push(fileId) {
    const file = this.store.getFile(fileId);
    const document = this.store.peekDesignFile(fileId);
    if (!file || !document) return false;
    const project = this.store.getProject(file.projectId);
    try {
      await this.request(`/${encodeURIComponent(fileId)}`, {
        method: 'PUT',
        body: JSON.stringify({ projectId: file.projectId, projectName: project?.name || 'Untitled Project', name: file.name, updatedAt: file.updatedAt, document })
      });
      this.setState({ lastSavedAt: new Date().toISOString(), error: null });
      return true;
    } catch (error) {
      this.setState({ error: error.message });
      return false;
    }
  }

  async remove(fileId) {
    try {
      await this.request(`/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
      this.setState({ error: null });
    } catch (error) {
      this.setState({ error: error.message });
    }
  }

  async renameProject(projectId) {
    const project = this.store.getProject(projectId);
    if (!project) return;
    try {
      await this.request(`/projects/${encodeURIComponent(projectId)}`, { method: 'PUT', body: JSON.stringify({ name: project.name, description: project.description }) });
      this.setState({ error: null });
    } catch (error) {
      this.setState({ error: error.message });
    }
  }
}

/** The line Settings shows about where design files are saved. */
export function folderSyncLabel(state) {
  if (!state?.enabled) return { text: 'Saved in this browser', kind: 'success', title: state?.reason || '' };
  if (state.error) return { text: `Not saved to ${state.folderName}`, kind: 'error', title: state.error };
  return { text: `Saved to ${state.folderName}`, kind: 'success', title: `Design files are also saved in ${state.folder}` };
}
