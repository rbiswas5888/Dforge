/**
 * Repeat Grid, live data, token modes and embeds, wired into the editor:
 * inspector sections, the right-click menu, ⌘K commands, canvas drops and
 * the Repeat Grid's auto-sync. Every document change is one undo step.
 */
import { createNode, generateId } from '../engine/document.js';
import { computeWorldBounds } from '../engine/layout.js';
import {
  isRepeatGrid, owningGrid, createRepeatGrid, syncRepeatGrid, ungroupRepeatGrid,
  cellSignatures, countForSize, fillGridLayer, templateLayers
} from '../engine/repeat_grid.js';
import { parseDataText, normalizeDataUrl, applyRecords, boundFields } from '../engine/live_data.js';
import {
  ensureTokenModes, setDocumentMode, setFrameMode, setTokenModeValue, addTokenMode, colorTokens, effectiveMode
} from '../engine/token_modes.js';
import { parseEmbedUrl, embedNodeSpec, EMBED_KINDS } from '../engine/embeds.js';
import { proxiedAssetUrl } from '../engine/html_snapshot.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const page = app => app.engine.getActivePage();
const refresh = app => { app.renderer.render(); app.updateInspector?.(); app.updateLayersTree?.(); };

/** One undo step for changes that also touch tokens (engine.transact covers pages only). */
export function transactDoc(app, description, mutate) {
  const doc = app.engine.doc;
  const snap = () => JSON.stringify({ pages: doc.pages, tokens: doc.tokens, tokenModes: doc.tokenModes || null });
  const before = snap();
  const result = mutate(doc);
  const after = snap();
  if (before === after) return result;
  const restore = (state, other, label) => ({
    type: 'transaction',
    description: label,
    execute: (eng) => {
      const data = JSON.parse(state);
      eng.doc.pages = data.pages;
      eng.doc.tokens = data.tokens;
      if (data.tokenModes) eng.doc.tokenModes = data.tokenModes; else delete eng.doc.tokenModes;
      eng.clearSelection?.();
      return restore(other, state, label);
    }
  });
  // Already applied: record the step and its inverse without running it again.
  app.engine.execute({ type: 'transaction', description, execute: () => restore(before, after, description) });
  return result;
}

// --- Repeat Grid ---------------------------------------------------------------

export function makeRepeatGrid(app, opts) {
  const sel = app.engine.getSelection();
  if (!sel.length) { app.showToast('Select a layer (or a few) to repeat', 'warning'); return null; }
  let gridId = null;
  try {
    app.engine.transact('Make Repeat Grid', () => { gridId = createRepeatGrid(page(app), sel, opts, generateId, createNode); });
  } catch (err) { app.showToast(err.message, 'warning'); return null; }
  app.engine.setSelection([gridId]);
  remember(app, gridId);
  refresh(app);
  app.showToast('Repeat Grid: drag its edges to add rows and columns. Style one cell, every cell follows.', 'success', 3500);
  return gridId;
}

function setGrid(app, gridId, patch, label = 'Edit Repeat Grid') {
  app.engine.transact(label, () => {
    const g = page(app).nodes[gridId];
    Object.assign(g.repeatGrid, patch);
    syncRepeatGrid(page(app), gridId, generateId);
  });
  remember(app, gridId);
  refresh(app);
}

// What each grid looked like after its last sync: cell styles, settings, size.
const gridState = new Map();
function remember(app, gridId) {
  const g = page(app).nodes[gridId];
  if (!isRepeatGrid(g)) { gridState.delete(gridId); return; }
  gridState.set(gridId, { sigs: cellSignatures(page(app), g), settings: JSON.stringify(g.repeatGrid), w: g.transform.width, h: g.transform.height });
}

/**
 * After any change: a restyled cell restyles all cells, and resizing the grid
 * with the normal handles adds or removes rows and columns (as in XD).
 */
function autoSyncGrids(app) {
  let busy = false;
  app.onEngineEvent(() => {
    if (busy) return;
    const p = page(app);
    if (!p) return;
    busy = true;
    try {
      let changed = false;
      for (const node of Object.values(p.nodes)) {
        if (!isRepeatGrid(node) || !node.childIds?.length) continue;
        const prev = gridState.get(node.id);
        const first = p.nodes[node.childIds[0]];
        let source = null;
        if (prev) {
          const sigs = cellSignatures(p, node);
          if (sigs.length === prev.sigs.length) {
            const diff = sigs.map((s, i) => (s !== prev.sigs[i] ? i : -1)).filter(i => i >= 0);
            if (diff.length) source = diff.find(i => i !== 0) ?? 0;
          }
          const resized = Math.abs(node.transform.width - prev.w) > 0.5 || Math.abs(node.transform.height - prev.h) > 0.5;
          if (resized && first) {
            const g = node.repeatGrid;
            g.cols = countForSize(node.transform.width, first.transform.width, g.gapX);
            g.rows = countForSize(node.transform.height, first.transform.height, g.gapY);
          }
          if (resized || source !== null || JSON.stringify(node.repeatGrid) !== prev.settings) changed = syncRepeatGrid(p, node.id, generateId, source ?? 0) || changed || resized;
        }
        remember(app, node.id);
      }
      if (changed) app.renderer.render();
    } finally { busy = false; }
  });
}

/** XD-style drops: a text/CSV/JSON file on a layer in a grid fills that layer cell by cell; images fill image layers. */
function installGridDrop(app) {
  const wrapper = document.getElementById('canvasWrapper');
  wrapper?.addEventListener('drop', async (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length) return;
    const pt = app.renderer.screenToCanvas(e.clientX, e.clientY);
    const hit = app.renderer.hitTest?.(pt.x, pt.y);
    const hitId = typeof hit === 'string' ? hit : hit?.id || hit?.nodeId;
    const p = page(app);
    const owner = hitId ? (isRepeatGrid(p.nodes[hitId]) ? { grid: p.nodes[hitId], cellIndex: 0 } : owningGrid(p, hitId)) : null;
    const dataFile = files.find(f => /\.(txt|csv|tsv|json)$/i.test(f.name) || /text|json|csv/.test(f.type));
    const images = files.filter(f => f.type.startsWith('image/'));
    if (!owner && !(dataFile && hitId)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (dataFile) {
      const records = parseDataText(await dataFile.text(), { contentType: dataFile.type });
      if (owner) {
        const target = owner.grid.childIds.length && hitId !== owner.grid.id ? pathInCell(p, owner.grid, hitId) : null;
        app.engine.transact(`Fill grid from ${dataFile.name}`, () => {
          const fields = boundFields(p, owner.grid.childIds[0]);
          if (fields.length && records[0] && fields.some(f => f in records[0])) applyRecords(p, owner.grid.id, records, generateId, { mapUrl: proxiedAssetUrl });
          else if (target) fillGridLayer(p, owner.grid.id, target, records.map(r => r.value ?? Object.values(r)[0]), generateId);
        });
        remember(app, owner.grid.id);
      } else {
        app.engine.transact(`Fill from ${dataFile.name}`, () => applyRecords(p, rootOf(p, hitId), records, generateId, { mapUrl: proxiedAssetUrl }));
      }
      refresh(app);
      app.showToast(`Filled from ${dataFile.name} (${records.length} row${records.length === 1 ? '' : 's'})`, 'success');
    } else if (images.length && owner && hitId !== owner.grid.id) {
      const urls = await Promise.all(images.map(f => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); })));
      const target = pathInCell(p, owner.grid, hitId);
      app.engine.transact('Fill grid images', () => fillGridLayer(p, owner.grid.id, target, urls, generateId));
      remember(app, owner.grid.id);
      refresh(app);
      app.showToast(`Placed ${urls.length} image(s) across the grid`, 'success');
    }
  }, { capture: true });
}

function rootOf(p, id) {
  let n = p.nodes[id];
  while (n?.parentId && p.nodes[n.parentId]) n = p.nodes[n.parentId];
  return n?.id || id;
}

/** The template path ("0.1") of a layer inside any cell of a grid. */
function pathInCell(p, grid, nodeId) {
  const path = [];
  let n = p.nodes[nodeId];
  while (n && n.parentId !== grid.id) {
    const parent = p.nodes[n.parentId];
    if (!parent) return '';
    path.unshift(parent.childIds.indexOf(n.id));
    n = parent;
  }
  return path.join('.');
}

// --- Live data -------------------------------------------------------------------

export async function loadLiveData(app, frameId, url, path = '') {
  const p = page(app);
  if (!p.nodes[frameId]) return null;
  const target = normalizeDataUrl(url);
  try {
    const res = await fetch(`/api/snapshot/data?url=${encodeURIComponent(target)}`, { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.message || `Could not load data (${res.status})`);
    const records = parseDataText(data.text, { path, contentType: data.contentType });
    if (!records.length) throw new Error('No rows found in that data.');
    let result;
    app.engine.transact('Load live data', () => {
      const frame = p.nodes[frameId];
      frame.dataSource = { url, path, fetchedAt: new Date().toISOString(), rows: records.length, fields: Object.keys(records[0] || {}).slice(0, 40) };
      result = applyRecords(p, frameId, records, generateId, { mapUrl: proxiedAssetUrl });
    });
    if (isRepeatGrid(p.nodes[frameId])) remember(app, frameId);
    refresh(app);
    const fields = boundFields(p, frameId);
    app.showToast(fields.length
      ? `Loaded ${records.length} row(s); filled ${result.layers} layer(s)`
      : `Loaded ${records.length} row(s). Name layers @field or type {{field}} in text to show them (fields: ${Object.keys(records[0]).slice(0, 5).join(', ')})`, fields.length ? 'success' : 'info', 4500);
    return { records, result };
  } catch (err) {
    app.showToast(`Live data: ${err.message}`, 'error', 4500);
    return null;
  }
}

export async function refreshAllLiveData(app) {
  const p = page(app);
  const frames = Object.values(p.nodes).filter(n => n.dataSource?.url);
  for (const f of frames) await loadLiveData(app, f.id, f.dataSource.url, f.dataSource.path);
  if (!frames.length) app.showToast('No frames on this page have live data yet', 'info');
  return frames.length;
}

// --- Token modes ----------------------------------------------------------------

export function switchDocumentMode(app, modeId) {
  let changed = 0;
  transactDoc(app, `Switch to ${modeId} mode`, doc => { changed = setDocumentMode(doc, modeId); });
  refresh(app);
  app.showToast(`${modeName(app, modeId)} mode — ${changed} colour(s) updated`, 'success', 2000);
  return changed;
}

export function switchFrameMode(app, frameId, modeId) {
  let changed = 0;
  transactDoc(app, modeId ? `Show frame in ${modeId} mode` : 'Frame follows document mode', doc => { changed = setFrameMode(doc, page(app), frameId, modeId || null); });
  refresh(app);
  return changed;
}

const modeName = (app, id) => app.engine.doc.tokenModes?.modes.find(m => m.id === id)?.name || id;

function openModesEditor(app) {
  transactDoc(app, 'Set up token modes', doc => { ensureTokenModes(doc); });
  const doc = app.engine.doc;
  const modes = doc.tokenModes.modes;
  document.getElementById('tokenModesDialog')?.remove();
  const dlg = document.createElement('dialog');
  dlg.id = 'tokenModesDialog';
  dlg.className = 'power-dialog';
  dlg.innerHTML = `
    <form method="dialog" class="power-dialog-body">
      <h2>Token modes</h2>
      <p class="power-hint">Each colour token has a value per mode. Switching mode recolours every layer using it. Frames can show a different mode than the document.</p>
      <div class="power-table-wrap"><table class="power-table">
        <thead><tr><th>Token</th>${modes.map(m => `<th>${esc(m.name)}${m.id === doc.tokenModes.active ? ' ●' : ''}</th>`).join('')}</tr></thead>
        <tbody>${colorTokens(doc).map(t => `<tr><td>${esc(t.name)}</td>${modes.map(m => `
          <td><label class="power-swatch"><input type="color" data-token="${esc(t.id)}" data-mode="${esc(m.id)}" value="${esc(toHex(t.valuesByMode[m.id]))}" aria-label="${esc(t.name)} in ${esc(m.name)}"><span>${esc(toHex(t.valuesByMode[m.id]))}</span></label></td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>
      <div class="power-row"><input type="text" id="newModeName" placeholder="New mode, e.g. High contrast" aria-label="New mode name"><button type="button" id="btnAddMode">Add mode</button><span style="flex:1"></span><button value="close">Done</button></div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('change', e => {
    const input = e.target.closest('input[type=color]');
    if (!input) return;
    transactDoc(app, 'Change token value', d => setTokenModeValue(d, input.dataset.token, input.dataset.mode, input.value));
    input.nextElementSibling.textContent = input.value;
    refresh(app);
  });
  dlg.querySelector('#btnAddMode').addEventListener('click', () => {
    const name = dlg.querySelector('#newModeName').value.trim();
    if (!name) return;
    transactDoc(app, `Add ${name} mode`, d => addTokenMode(d, name));
    dlg.close(); dlg.remove(); openModesEditor(app);
  });
  dlg.addEventListener('close', () => { dlg.remove(); refresh(app); });
  dlg.showModal();
}

function toHex(c) {
  const s = String(c || '#000000');
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return '#' + [...s.slice(1)].map(x => x + x).join('').toLowerCase();
  const m = s.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  return m ? '#' + [m[1], m[2], m[3]].map(v => (+v).toString(16).padStart(2, '0')).join('') : '#000000';
}

// --- Embeds ------------------------------------------------------------------------

export function insertEmbed(app, url, at = null) {
  const info = parseEmbedUrl(url);
  if (!info) { app.showToast('Paste a YouTube, Vimeo, Lottie (.json), Rive (.riv) or video (.mp4/.webm) link', 'warning', 3500); return null; }
  const center = at || app.getCanvasCenter?.() || { x: 0, y: 0 };
  const spec = embedNodeSpec(info, { width: info.aspect === 1 ? 320 : 560 });
  spec.transform.x = Math.round(center.x - spec.transform.width / 2);
  spec.transform.y = Math.round(center.y - spec.transform.height / 2);
  for (const f of spec.style.fills) if (f.type === 'image') f.url = proxiedAssetUrl(f.url);
  const node = createNode('rectangle', spec);
  node.embed = spec.embed;
  app.engine.addNode(node, null, `Insert ${EMBED_KINDS[info.kind].label} embed`);
  app.engine.setSelection([node.id]);
  refresh(app);
  app.showToast(`${EMBED_KINDS[info.kind].label} added — it plays in Prototype (▶ Play)`, 'success', 2600);
  return node.id;
}

async function askEmbed(app) {
  const url = await app.showPromptModal?.({ title: 'Embed media', subtitle: 'YouTube, Vimeo, Lottie (.json), Rive (.riv) or a video file link', defaultValue: 'https://', icon: 'Youtube', confirmText: 'Embed' });
  if (url && url !== 'https://') insertEmbed(app, url);
}

// --- inspector sections --------------------------------------------------------

function sectionsHtml(app, node) {
  const p = page(app);
  const doc = app.engine.doc;
  const out = [];
  if (isRepeatGrid(node)) {
    const g = node.repeatGrid;
    out.push(`
      <div class="section-group power-section" id="repeatGridSection">
        <div class="section-title"><span>Repeat Grid</span><button class="btn-icon-xs" data-power="ungroup-grid" title="Turn into ordinary layers">Ungroup</button></div>
        <div class="props-row">
          <div class="prop-field"><span class="prop-label">Cols</span><input type="number" min="1" max="50" class="prop-input" data-grid="cols" value="${g.cols}" aria-label="Columns"></div>
          <div class="prop-field"><span class="prop-label">Rows</span><input type="number" min="1" max="200" class="prop-input" data-grid="rows" value="${g.rows}" aria-label="Rows"></div>
        </div>
        <div class="props-row">
          <div class="prop-field"><span class="prop-label">Gap X</span><input type="number" min="0" class="prop-input" data-grid="gapX" value="${g.gapX}" aria-label="Column gap"></div>
          <div class="prop-field"><span class="prop-label">Gap Y</span><input type="number" min="0" class="prop-input" data-grid="gapY" value="${g.gapY}" aria-label="Row gap"></div>
        </div>
        <p class="power-hint">Style any cell and every cell follows; text and images stay per cell. Drag the grid's edges for more cells, or drop a .txt/.csv on a layer to fill it.</p>
      </div>`);
  }
  if (node.type === 'frame' && !node.parentId || isRepeatGrid(node) || node.dataSource) {
    const ds = node.dataSource || {};
    const fields = boundFields(p, node.id);
    out.push(`
      <div class="section-group power-section" id="liveDataSection">
        <div class="section-title"><span>Live data</span>${ds.url ? '<button class="btn-icon-xs" data-power="refresh-data" title="Fetch again">Refresh</button>' : ''}</div>
        <input type="url" class="prop-input" id="liveDataUrl" placeholder="JSON API, CSV or Google Sheet link" value="${esc(ds.url || '')}" aria-label="Data URL" style="width:100%;margin-bottom:6px">
        <div class="props-row"><input type="text" class="prop-input" id="liveDataPath" placeholder="JSON path (optional), e.g. data.items" value="${esc(ds.path || '')}" aria-label="JSON path" style="flex:1"><button class="btn-inspector-action" data-power="load-data" style="width:auto">Load</button></div>
        <p class="power-hint">${ds.rows ? `${ds.rows} rows · fields: ${esc((ds.fields || []).slice(0, 6).join(', '))}<br>` : ''}${fields.length ? `Bound: ${esc(fields.join(', '))}` : 'Name a layer <code>@field</code>, or type <code>{{field}}</code> in text, to show data.'}</p>
      </div>`);
  }
  if (node.type === 'frame' && doc.tokenModes?.modes?.length) {
    const eff = effectiveMode(doc, p, node.id);
    out.push(`
      <div class="section-group power-section" id="frameModeSection">
        <div class="section-title"><span>Token mode</span></div>
        <select class="prop-input" id="frameModeSelect" aria-label="Token mode for this frame">
          <option value="">Follow document (${esc(modeName(app, doc.tokenModes.active))})</option>
          ${doc.tokenModes.modes.map(m => `<option value="${esc(m.id)}" ${node.tokenMode === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
        </select>
        ${eff !== doc.tokenModes.active ? `<p class="power-hint">Shown in ${esc(modeName(app, eff))}.</p>` : ''}
      </div>`);
  }
  if (node.embed) {
    const e = node.embed;
    out.push(`
      <div class="section-group power-section" id="embedSection">
        <div class="section-title"><span>${esc(EMBED_KINDS[e.kind]?.label || 'Embed')}</span></div>
        <input type="url" class="prop-input" id="embedUrl" value="${esc(e.url)}" aria-label="Embed URL" style="width:100%;margin-bottom:6px">
        <div class="power-checks">
          <label><input type="checkbox" data-embed="autoplay" ${e.autoplay ? 'checked' : ''}> Autoplay</label>
          <label><input type="checkbox" data-embed="loop" ${e.loop ? 'checked' : ''}> Loop</label>
          <label><input type="checkbox" data-embed="muted" ${e.muted ? 'checked' : ''}> Muted</label>
        </div>
        <p class="power-hint">Plays in Prototype (▶ Play) and in exported React.</p>
      </div>`);
  }
  return out.join('');
}

function bindSections(app, node, root) {
  root.querySelectorAll('[data-grid]').forEach(input => input.addEventListener('change', () => {
    const v = Number(input.value);
    if (Number.isFinite(v)) setGrid(app, node.id, { [input.dataset.grid]: v });
  }));
  root.querySelector('[data-power="ungroup-grid"]')?.addEventListener('click', () => {
    app.engine.transact('Ungroup Repeat Grid', () => ungroupRepeatGrid(page(app), node.id));
    gridState.delete(node.id);
    refresh(app);
  });
  const load = () => {
    const url = root.querySelector('#liveDataUrl')?.value.trim();
    if (!url) return app.showToast('Paste a JSON, CSV or Google Sheet link first', 'warning');
    loadLiveData(app, node.id, url, root.querySelector('#liveDataPath')?.value.trim() || '');
  };
  root.querySelector('[data-power="load-data"]')?.addEventListener('click', load);
  root.querySelector('#liveDataUrl')?.addEventListener('keydown', e => { if (e.key === 'Enter') load(); });
  root.querySelector('[data-power="refresh-data"]')?.addEventListener('click', () => loadLiveData(app, node.id, node.dataSource.url, node.dataSource.path));
  root.querySelector('#frameModeSelect')?.addEventListener('change', e => switchFrameMode(app, node.id, e.target.value));
  root.querySelector('#embedUrl')?.addEventListener('change', e => {
    const info = parseEmbedUrl(e.target.value);
    if (!info) return app.showToast('That link is not a supported embed', 'warning');
    const spec = embedNodeSpec(info, { width: node.transform.width });
    for (const f of spec.style.fills) if (f.type === 'image') f.url = proxiedAssetUrl(f.url);
    app.engine.transact('Change embed', () => {
      const n = page(app).nodes[node.id];
      n.embed = { ...spec.embed, autoplay: n.embed.autoplay, loop: n.embed.loop, muted: n.embed.muted };
      n.style.fills = spec.style.fills;
      n.name = spec.name;
    });
    refresh(app);
  });
  root.querySelectorAll('[data-embed]').forEach(cb => cb.addEventListener('change', () => {
    app.engine.transact('Change embed options', () => { page(app).nodes[node.id].embed[cb.dataset.embed] = cb.checked; });
    refresh(app);
  }));
}

function modesSwitcherHtml(app) {
  const tm = app.engine.doc.tokenModes;
  const modes = tm?.modes || [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }];
  const active = tm?.active;
  return `<div class="power-modes" id="docModeSwitcher" role="group" aria-label="Token mode">
      ${modes.map(m => `<button type="button" data-doc-mode="${esc(m.id)}" aria-pressed="${m.id === active}" class="${m.id === active ? 'is-active' : ''}">${esc(m.name)}</button>`).join('')}
      <button type="button" data-power="edit-modes" title="Edit values per mode">Edit…</button>
    </div>`;
}

/** Token mode switcher in the canvas panel's Design tokens section. */
function renderModes(app, host) {
  host.innerHTML = modesSwitcherHtml(app);
  host.querySelectorAll('[data-doc-mode]').forEach(b => b.addEventListener('click', () => {
    transactDoc(app, 'Set up token modes', doc => { ensureTokenModes(doc); });
    if (app.engine.doc.tokenModes.active !== b.dataset.docMode) switchDocumentMode(app, b.dataset.docMode);
  }));
  host.querySelector('[data-power="edit-modes"]')?.addEventListener('click', () => openModesEditor(app));
}

/** Repeat grid, live data, embed and frame mode sections for one selected layer. */
function renderSections(app, host, node) {
  if (!node) return;
  const html = sectionsHtml(app, node);
  if (!html) return;
  host.innerHTML = html;
  [...host.children].forEach(el => bindSections(app, node, el));
}

const STYLE = `
.power-hint { font-size:11px; line-height:1.4; color:var(--text-secondary); margin:6px 0 0; }
.power-hint code { font-size:11px; background:var(--bg-input); padding:0 3px; border-radius:3px; color:var(--text-primary); }
.power-checks { display:flex; gap:12px; font-size:11px; color:var(--text-primary); }
.power-modes { display:flex; gap:4px; margin:6px 0 8px; flex-wrap:wrap; }
.power-modes button { font:inherit; font-size:11px; padding:3px 10px; border-radius:6px; border:1px solid var(--border-subtle); background:var(--bg-input); color:var(--text-primary); cursor:pointer; }
.power-modes button.is-active { border-color:var(--border-focus); background:var(--bg-active); font-weight:600; }
.power-dialog { border:1px solid var(--border-subtle); border-radius:12px; background:var(--bg-panel); color:var(--text-primary); padding:0; max-width:min(760px, 92vw); }
.power-dialog::backdrop { background:rgba(0,0,0,.5); }
.power-dialog-body { padding:18px; font-size:13px; }
.power-dialog h2 { margin:0 0 6px; font-size:16px; }
.power-table-wrap { max-height:55vh; overflow:auto; margin:10px 0; }
.power-table { border-collapse:collapse; width:100%; font-size:12px; }
.power-table th, .power-table td { text-align:left; padding:5px 8px; border-bottom:1px solid var(--border-subtle); color:var(--text-primary); }
.power-swatch { display:flex; align-items:center; gap:6px; }
.power-swatch input { width:26px; height:22px; padding:0; border:1px solid var(--border-subtle); border-radius:4px; background:none; }
.power-row { display:flex; gap:8px; align-items:center; }
.power-row input[type=text] { flex:1; font:inherit; padding:6px 8px; border-radius:6px; border:1px solid var(--border-subtle); background:var(--bg-input); color:var(--text-primary); }
.power-row button { font:inherit; padding:6px 12px; border-radius:6px; border:1px solid var(--border-subtle); background:var(--bg-surface); color:var(--text-primary); cursor:pointer; }
`;

// --- install ------------------------------------------------------------------------

export function installPowerFeatures(app) {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  app.registerInspectorSection?.({ id: 'token-modes', slot: 'canvas-tokens', order: 10, render: host => renderModes(app, host) });
  app.registerInspectorSection?.({ id: 'power-sections', slot: 'after-effects', order: 20, render: (host, { node }) => renderSections(app, host, node) });

  autoSyncGrids(app);
  installGridDrop(app);

  // Pasting a YouTube / Lottie / Rive / video link makes an embed.
  const originalPaste = app.handlePasteEvent;
  app.handlePasteEvent = (event) => {
    const text = event.clipboardData?.getData('text/plain')?.trim() || '';
    const target = document.activeElement;
    const typing = target && (/^(input|textarea|select)$/i.test(target.tagName) || target.isContentEditable);
    if (!typing && /^https?:\/\/\S+$/.test(text) && parseEmbedUrl(text) && text !== app._clipboardMarker) {
      event.preventDefault();
      insertEmbed(app, text);
      return;
    }
    return originalPaste(event);
  };

  // Right-click menu entries.
  app.addContextMenuItems?.([{ id: 'ctxRepeatGrid', label: 'Make Repeat Grid', when: c => c.count > 0, run: () => makeRepeatGrid(app) }], { before: 'ctxRemix' });
  app.addContextMenuItems?.([{ id: 'ctxEmbed', label: 'Embed media…', when: c => c.count === 0, run: () => askEmbed(app) }], { before: 'ctxSnapshotUrl' });

  app.extraPaletteCommands = [...(app.extraPaletteCommands || []),
    { id: 'act_repeat_grid', title: 'Make Repeat Grid', category: 'Action', icon: 'Grid3x3', action: () => makeRepeatGrid(app) },
    { id: 'act_embed', title: 'Embed media (YouTube, Vimeo, Lottie, Rive, video)', category: 'Action', icon: 'Youtube', action: () => askEmbed(app) },
    { id: 'act_refresh_data', title: 'Refresh all live data', category: 'Action', icon: 'RefreshCw', action: () => refreshAllLiveData(app) },
    { id: 'act_token_modes', title: 'Edit token modes (light / dark)', category: 'Action', icon: 'SunMoon', action: () => openModesEditor(app) },
    { id: 'act_mode_light', title: 'Switch to Light mode', category: 'Action', icon: 'Sun', action: () => { transactDoc(app, 'Set up token modes', d => ensureTokenModes(d)); switchDocumentMode(app, 'light'); } },
    { id: 'act_mode_dark', title: 'Switch to Dark mode', category: 'Action', icon: 'Moon', action: () => { transactDoc(app, 'Set up token modes', d => ensureTokenModes(d)); switchDocumentMode(app, 'dark'); } }
  ];

  Object.assign(app, {
    makeRepeatGrid: opts => makeRepeatGrid(app, opts),
    setRepeatGrid: (id, patch) => setGrid(app, id, patch),
    loadLiveData: (id, url, path) => loadLiveData(app, id, url, path),
    refreshAllLiveData: () => refreshAllLiveData(app),
    switchDocumentMode: id => { transactDoc(app, 'Set up token modes', d => ensureTokenModes(d)); return switchDocumentMode(app, id); },
    switchFrameMode: (id, mode) => { transactDoc(app, 'Set up token modes', d => ensureTokenModes(d)); return switchFrameMode(app, id, mode); },
    openTokenModes: () => openModesEditor(app),
    insertEmbed: (url, at) => insertEmbed(app, url, at)
  });
}
