/**
 * Design files saved to a folder on disk (DF_DESIGN_FILES_DIR):
 * the server API (src/engine/server/design_files.js) and the browser sync
 * (src/engine/folder_sync.js), with two "browsers" sharing one folder.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createInitialDocument } from '../src/engine/document.js';
import { WorkspaceStore } from '../src/engine/workspace_store.js';
import { FolderSync, folderSyncLabel } from '../src/engine/folder_sync.js';
import { createDesignFilesApi, safeName, designFilesDir, INDEX_FILE } from '../src/engine/server/design_files.js';

console.log('🧪 Design files folder suite...\n');

console.log('1. Names are safe on every system; the folder comes from the environment...');
{
  assert.equal(safeName('Mobile / Banking: v2?'), 'Mobile Banking v2');
  assert.equal(safeName('../../etc/passwd'), 'etc passwd', 'no path traversal through names');
  assert.equal(safeName('  ...  '), 'Untitled');
  assert.equal(safeName('CON'), 'CON file');
  assert.equal(safeName('x'.repeat(300)).length, 120);
  assert.equal(designFilesDir({}, '/app'), null, 'off unless set');
  assert.equal(designFilesDir({ DF_DESIGN_FILES_DIR: 'off' }, '/app'), null);
  assert.equal(designFilesDir({ DF_DESIGN_FILES_DIR: 'designs' }, '/app'), path.resolve('/app/designs'));
  assert.equal(designFilesDir({ DF_DESIGN_FILES_DIR: '~/Local storage', HOME: '/Users/me' }, '/app'), '/Users/me/Local storage');
}
console.log('   ✓ Names and folder setting.\n');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'df-files-'));
const folder = path.join(tmp, 'Local storage');
fs.mkdirSync(folder);
let currentUser = { id: 'local', source: 'local' };
const identity = { resolveUser: () => currentUser };
const api = createDesignFilesApi({ env: { DF_DESIGN_FILES_DIR: folder }, rootDir: tmp, identity, log: () => {} });
const server = http.createServer(async (req, res) => { if (!(await api.handle(req, res))) { res.writeHead(404); res.end(); } });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const fetchImpl = (url, init) => fetch(base + url, init);

/** A browser: its own localStorage, store and sync. */
function browser() {
  const values = new Map();
  const storage = { getItem: k => (values.has(k) ? values.get(k) : null), setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
  const use = () => { globalThis.localStorage = storage; };
  use();
  const store = new WorkspaceStore();
  const sync = new FolderSync(store, { fetchImpl, delayMs: 20 });
  return { store, sync, use, values };
}
const read = rel => JSON.parse(fs.readFileSync(path.join(folder, rel), 'utf8'));
const exists = rel => fs.existsSync(path.join(folder, rel));

console.log('2. A browser\'s design files are written into the folder...');
const a = browser();
{
  const project = a.store.createProject({ name: 'Mobile Banking', document: createInitialDocument('Home screen') });
  a.store.createDesignFile(project.id, createInitialDocument('Settings: dark?'));
  const started = await a.sync.start();
  assert.equal(started.enabled, true);
  assert.equal(started.pushed.length, 2, 'both existing files are written');
  assert.ok(exists('Mobile Banking/Home screen.dforge'));
  assert.ok(exists('Mobile Banking/Settings dark.dforge'), 'unsafe characters are removed from file names');
  assert.equal(read('Mobile Banking/Home screen.dforge').name, 'Home screen', 'a plain .dforge document, the same as File › Export');
  const index = JSON.parse(fs.readFileSync(path.join(folder, INDEX_FILE), 'utf8'));
  assert.equal(Object.keys(index.files).length, 2);
  assert.equal(a.sync.state.folder, folder, 'the person at this computer sees the full path');
  assert.deepEqual(folderSyncLabel(a.sync.state).text, 'Saved to Local storage');

  // Each save is sent a moment later; renames move the file.
  const fileId = a.store.getDesignFiles(project.id).find(f => f.name === 'Home screen').id;
  a.store.saveDesignFile(fileId, { ...createInitialDocument('Home'), name: 'Home' });
  a.store.saveDesignFile(fileId, { ...createInitialDocument('Home'), name: 'Home', pages: [...createInitialDocument('Home').pages, { id: 'p2', name: 'Second', children: [] }] });
  assert.equal(a.sync.state.pending, 1, 'two quick saves become one write');
  await a.sync.flush();
  assert.ok(exists('Mobile Banking/Home.dforge') && !exists('Mobile Banking/Home screen.dforge'), 'renamed file moved');
  assert.equal(read('Mobile Banking/Home.dforge').pages.length, 2, 'latest content written');

  // Renaming the project renames its folder.
  a.store.updateProject(project.id, { name: 'Banking App' });
  await a.sync.flush();
  assert.ok(exists('Banking App/Home.dforge') && !exists('Mobile Banking'), 'project folder renamed, old folder removed');
}
console.log('   ✓ Saves, renames and project renames reach the folder.\n');

console.log('3. Another browser (or a cleared one) gets the files back from the folder...');
const b = browser();
{
  assert.equal(b.store.getDesignFiles().length, 0);
  const started = await b.sync.start();
  assert.equal(started.pulled.length, 2);
  const projects = b.store.getProjects();
  assert.deepEqual(projects.map(p => p.name), ['Banking App']);
  const home = b.store.getDesignFiles().find(f => f.name === 'Home');
  assert.equal(b.store.loadDesignFile(home.id).pages.length, 2);
  assert.equal(started.pushed.length, 0, 'nothing is written back after a read');

  // A browser that starts with its own untouched starter project does not copy it in.
  const fresh = browser();
  const starter = fresh.store.createProject(createInitialDocument('Untitled Experience'));
  const r = await fresh.sync.start();
  assert.ok(r.skipped.includes(starter.id) && !r.pushed.length, 'starter file held back');
  assert.ok(!exists('Untitled Experience'), 'no duplicate starter project in the folder');
  fresh.sync.stop();
  b.use();
}
console.log('   ✓ The folder restores projects and files.\n');

console.log('4. The newer copy wins; the open file is never replaced; deletes go to .deleted...');
{
  // Browser B edits Home; browser A picks it up on its next start.
  b.use();
  const home = b.store.getDesignFiles().find(f => f.name === 'Home');
  await new Promise(r => setTimeout(r, 1100));
  b.store.saveDesignFile(home.id, { ...b.store.loadDesignFile(home.id), name: 'Home', description: 'edited in B' });
  await b.sync.flush();
  a.use();
  a.sync.stop();
  const again = await a.sync.start();
  assert.deepEqual(again.pulled, [home.id]);
  assert.equal(a.store.peekDesignFile(home.id).description, 'edited in B');

  // The file open in the editor is left alone.
  const opened = new FolderSync(b.store, { fetchImpl, isOpen: id => id === home.id });
  b.use();
  fs.writeFileSync(path.join(folder, 'Banking App/Home.dforge'), JSON.stringify({ ...read('Banking App/Home.dforge'), description: 'edited by hand' }));
  const future = new Date(Date.now() + 10000);
  fs.utimesSync(path.join(folder, 'Banking App/Home.dforge'), future, future);
  const r = await opened.start();
  assert.deepEqual(r.skipped, [home.id], 'an edit on disk does not replace the open file');
  opened.stop();

  // A .dforge dropped in by hand appears as a design file in its folder's project.
  fs.mkdirSync(path.join(folder, 'Dropped'));
  fs.writeFileSync(path.join(folder, 'Dropped', 'Poster.dforge'), JSON.stringify(createInitialDocument('Poster')));
  fs.writeFileSync(path.join(folder, 'Dropped', 'notes.txt'), 'not a design');
  b.sync.stop();
  const dropped = await b.sync.start();
  const poster = b.store.getDesignFiles().find(f => f.name === 'Poster');
  assert.ok(poster && dropped.pulled.includes(poster.id), 'dropped file imported');
  assert.equal(b.store.getProject(poster.projectId).name, 'Dropped');

  // Delete in the app: the file moves to .deleted, it is not destroyed.
  const settingsFile = b.store.getDesignFiles().find(f => f.name === 'Settings: dark?');
  b.store.deleteDesignFile(settingsFile.id);
  await b.sync.flush();
  assert.ok(!exists('Banking App/Settings dark.dforge'));
  assert.ok(fs.readdirSync(path.join(folder, '.deleted')).some(n => n.endsWith('Settings dark.dforge')));
}
console.log('   ✓ Conflicts, hand-dropped files and deletes.\n');

console.log('5. The API refuses other sites, unknown users, bad ids and non-documents...');
{
  const cross = await fetch(`${base}/api/files`, { headers: { origin: 'https://evil.example' } });
  assert.equal(cross.status, 403);
  const badId = await fetch(`${base}/api/files/..%2F..%2Fetc`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(badId.status, 400);
  const notDoc = await fetch(`${base}/api/files/file_1`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ document: { hello: 1 } }) });
  assert.equal(notDoc.status, 400);
  currentUser = null;
  assert.equal((await fetch(`${base}/api/files`)).status, 401);
  assert.equal((await (await fetch(`${base}/api/files/status`)).json()).enabled, false);
  // A signed-in user of a shared server gets a folder of their own.
  currentUser = { id: 'u_abc123', source: 'oidc' };
  const c = browser();
  await c.sync.start();
  assert.equal(c.sync.state.folder, 'Local storage', 'others see only the folder name');
  c.store.createProject({ name: 'Mine', document: createInitialDocument('Private') });
  await c.sync.flush();
  assert.ok(exists('users/u_abc123/Mine/Private.dforge'));
  assert.ok(!c.store.getDesignFiles().some(f => f.name === 'Home'), 'they do not see the local user\'s files');
  // With no folder configured, the app keeps saving in the browser only.
  const off = createDesignFilesApi({ env: {}, rootDir: tmp, identity, log: () => {} });
  assert.equal(off.root, null);
  assert.equal(folderSyncLabel({ enabled: false }).text, 'Saved in this browser');
}
console.log('   ✓ Same-origin, signed-in, per-user folders.\n');

server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('🎉 ALL DESIGN FILES FOLDER CHECKS PASSED!');
