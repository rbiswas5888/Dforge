/**
 * Editor features that go beyond Paper and Adobe XD, wired into the app:
 *
 *  - Paste SVG or HTML (from a browser, Figma, an IDE…) as editable layers.
 *  - Snapshot from URL: any web page, laid out by the browser, as layers.
 *  - Copy as CSS / Tailwind / React (JSX) / SVG from the right-click menu.
 *  - Remix: right-click → a row of design variations beside the original.
 *  - Layer filters (blur, brightness, contrast, saturation, hue…) in Effects.
 *  - ⇧X swaps fill and stroke.
 *
 * Each canvas change is one undoable step.
 */
import { extractSvgMarkup, isMeaningfulHtml, svgToLayers, htmlToLayers, boxesToLayers } from '../engine/html_snapshot.js';
import { buildRemixVariants, REMIX_KINDS } from '../engine/remix.js';
import { LAYER_FILTERS, activeFilters, clampFilterValue } from '../engine/layer_filters.js';
import { InspectCodeGenerator } from '../engine/inspect_generator.js';
import { buildSvgExport } from '../engine/exporters.js';
import { computeWorldBounds } from '../engine/layout.js';
import { generateId } from '../engine/document.js';
import { embedHtml } from '../engine/embeds.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Adds a set of new layers (parents before children) to the active page as one undo step. */
export function insertLayerTree(app, nodes, rootIds, description = 'Insert layers', parentId = null) {
  if (!nodes?.length) return [];
  const pageId = app.engine.activePageId;
  const snapshot = JSON.parse(JSON.stringify(nodes));
  const roots = [...rootIds];
  app.engine.execute({
    type: 'insert-layer-tree',
    description,
    execute: (eng) => {
      const p = eng.getPageById(pageId);
      if (!p) return null;
      for (const n of snapshot) p.nodes[n.id] = JSON.parse(JSON.stringify(n));
      for (const id of roots) {
        const node = p.nodes[id];
        node.parentId = parentId && p.nodes[parentId] ? parentId : null;
        const list = node.parentId ? p.nodes[node.parentId].childIds : p.rootIds;
        if (!list.includes(id)) list.push(id);
      }
      eng.setSelection(roots);
      return {
        type: 'undo-insert-layer-tree',
        description: `Undo ${description}`,
        execute: (e) => {
          const pg = e.getPageById(pageId);
          if (!pg) return null;
          for (const id of roots) {
            const pid = pg.nodes[id]?.parentId;
            if (pid && pg.nodes[pid]) pg.nodes[pid].childIds = pg.nodes[pid].childIds.filter(c => c !== id);
            else pg.rootIds = pg.rootIds.filter(c => c !== id);
          }
          for (const n of snapshot) delete pg.nodes[n.id];
          e.setSelection([]);
          return null;
        }
      };
    }
  });
  app.renderer.render();
  app.updateInspector?.();
  app.updateLayersTree?.();
  return roots;
}

/** A free spot on the canvas: to the right of everything on the page. */
function freeSpot(app) {
  const page = app.engine.getActivePage();
  let right = -Infinity, top = Infinity;
  for (const id of page.rootIds || []) {
    const b = computeWorldBounds(page, id);
    if (!b) continue;
    right = Math.max(right, b.x + b.width);
    top = Math.min(top, b.y);
  }
  return Number.isFinite(right) ? { x: Math.round(right + 120), y: Math.round(top) } : app.getCanvasCenter?.() || { x: 0, y: 0 };
}

function focusOn(app, rootIds) {
  const page = app.engine.getActivePage();
  const boxes = rootIds.map(id => computeWorldBounds(page, id)).filter(Boolean);
  if (!boxes.length || !app.renderer.zoomToBounds) return;
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  const r = Math.max(...boxes.map(b => b.x + b.width)), btm = Math.max(...boxes.map(b => b.y + b.height));
  app.renderer.zoomToBounds({ x, y, width: r - x, height: btm - y }, 1);
  app.renderer.render();
}

// --- paste & snapshot ---------------------------------------------------------

export async function importSvgText(app, svg, name = 'Pasted SVG') {
  const out = svgToLayers(svg, { at: freeSpot(app), name });
  const ids = insertLayerTree(app, out.nodes, out.rootIds, 'Paste SVG');
  app.showToast(`Pasted SVG as ${out.nodes.length} editable layer(s)`, 'success', 2200);
  return ids;
}

/**
 * Web fonts the page used, from Google Fonts when this computer does not have
 * them, so text measures and wraps as it did on the page. Never fails.
 */
async function loadPageFonts(app, fonts = [], faces = []) {
  const loader = app.fontLoader;
  if (!loader?.loadFromGoogle || !fonts.length) return 0;
  // The page's own font files (sent by the snapshot server), for this session.
  const fromPage = new Set();
  await Promise.all(faces.map(f => loader.addFace(f.family, `url(${f.url})`, { weight: String(f.weight), style: f.style || 'normal' })
    .then(() => fromPage.add(f.family.toLowerCase()), () => null)));
  fonts = fonts.filter(f => !fromPage.has(String(f.family).toLowerCase()));
  if (!fonts.length) return fromPage.size;
  const generic = /^(system-ui|-apple-system|blinkmacsystemfont|sans-serif|serif|monospace|ui-[a-z-]+|inherit|initial|arial|helvetica|helvetica neue|times new roman|georgia|segoe ui|verdana|tahoma|courier new)$/i;
  const wanted = fonts.filter(f => f.family && !generic.test(f.family) && !app.fontManager?.isFontAvailable?.(f.family)).slice(0, 8);
  const results = await Promise.all(wanted.map(f => Promise.race([
    loader.loadFromGoogle(f.family, f.weights.map(Number).filter(Boolean)).then(() => true, () => false),
    new Promise(r => setTimeout(() => r(false), 6000))
  ])));
  return results.filter(Boolean).length;
}

export async function importHtmlText(app, html, { name, baseUrl, width, label = 'Paste HTML' } = {}) {
  app.showToast('Converting HTML to layers…', 'info', 1500);
  const out = await htmlToLayers(html, { at: freeSpot(app), name, baseUrl, width, keepWidth: !!baseUrl });
  await loadPageFonts(app, out.fonts);
  if (out.nodes.length <= 1) {
    app.showToast('Nothing visible to convert in that HTML', 'warning', 2600);
    return [];
  }
  const ids = insertLayerTree(app, out.nodes, out.rootIds, label);
  focusOn(app, ids);
  app.showToast(`${label}: ${out.nodes.length} editable layers${out.warnings.length ? ` — ${out.warnings[0]}` : ''}`, out.warnings.length ? 'warning' : 'success', 3200);
  return ids;
}

/** Asks for a URL, fetches it through the app's server and converts it. */
export async function snapshotFromUrl(app, url = null) {
  const target = url ?? (app.showPromptModal
    ? await app.showPromptModal({ title: 'Snapshot a web page', subtitle: 'Paste a URL (or your local dev server). The page becomes editable frames, text and images.', defaultValue: 'https://', icon: 'Globe', confirmText: 'Snapshot' })
    : window.prompt('Snapshot a web page into editable layers. URL:', 'https://'));
  if (!target || !/^https?:\/\/\S+\.\S+|^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(target.trim())) {
    if (target && target !== 'https://') app.showToast('Enter a full http(s) URL', 'warning');
    return [];
  }
  app.showToast(`Opening ${target.trim()} in a browser…`, 'info', 4000);
  // A real browser on the server runs the page's scripts and reads every box it draws.
  try {
    const res = await fetch(`/api/snapshot/render?url=${encodeURIComponent(target.trim())}&width=1440`, { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      let name = target.trim();
      try { name = new URL(data.finalUrl).hostname; } catch { /* keep the URL */ }
      await loadPageFonts(app, data.fonts, data.fontFaces);
      const out = boxesToLayers(data, { at: freeSpot(app), name });
      if (out.nodes.length <= 1) { app.showToast('Nothing visible to convert on that page', 'warning', 2600); return []; }
      const ids = insertLayerTree(app, out.nodes, out.rootIds, 'Snapshot');
      focusOn(app, ids);
      app.showToast(`Snapshot: ${out.nodes.length} editable layers${out.warnings.length ? ` — ${out.warnings[0]}` : ''}`, out.warnings.length ? 'warning' : 'success', 3600);
      return ids;
    }
    // 501: no browser on this server, so use the HTML-only snapshot below.
    if (res.status !== 501 && res.status !== 404) throw new Error(data.message || `Snapshot failed (${res.status})`);
  } catch (err) {
    app.showToast(`Snapshot failed: ${err.message}`, 'error', 4500);
    return [];
  }
  app.showToast(`Fetching ${target}… (page scripts will not run; install Playwright on the server for a full replica)`, 'info', 3000);
  try {
    const res = await fetch(`/api/snapshot?url=${encodeURIComponent(target.trim())}`, { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.message || `Snapshot failed (${res.status})`);
    let name = target.trim();
    try { name = new URL(data.finalUrl).hostname; } catch { /* keep the URL */ }
    return await importHtmlText(app, data.html, { baseUrl: data.finalUrl, name, width: 1440, label: 'Snapshot' });
  } catch (err) {
    app.showToast(`Snapshot failed: ${err.message}`, 'error', 4000);
    return [];
  }
}

function installPaste(app) {
  const original = app.handlePasteEvent.bind(app);
  const originalCopy = app.copySelected.bind(app);
  // Our own copy writes a marker to the system clipboard. When that marker is
  // still there, ⌘V pastes our layers; anything else came from another app.
  app.copySelected = (...args) => {
    const r = originalCopy(...args);
    if (app.clipboard?.length) {
      app._clipboardMarker = `DesignForge: ${app.clipboard.length} layer(s)`;
      app._clipboardMarkerWritten = null;
      globalThis.navigator?.clipboard?.writeText?.(app._clipboardMarker)
        ?.then(() => { app._clipboardMarkerWritten = true; }, () => { app._clipboardMarkerWritten = false; });
    }
    return r;
  };
  app.handlePasteEvent = (event) => {
    const target = document.activeElement;
    if (target && (/^(input|textarea|select)$/i.test(target.tagName) || target.isContentEditable)) return;
    if (app.workspaceShellView && app.workspaceShellView !== 'editor') return;
    const data = event.clipboardData;
    const hasImageFile = [...(data?.files || [])].some(f => f.type.startsWith('image/'));
    const text = data?.getData('text/plain') || '';
    const html = data?.getData('text/html') || '';
    const ours = text && text === app._clipboardMarker;
    // If we could not write our marker, the system clipboard is stale: prefer our layers.
    const external = !ours && !(app.clipboard?.length && app._clipboardMarkerWritten === false);
    if (!hasImageFile && external) {
      const svg = extractSvgMarkup(text) || extractSvgMarkup(html);
      if (svg) { event.preventDefault(); void importSvgText(app, svg); return; }
      if (isMeaningfulHtml(html)) { event.preventDefault(); void importHtmlText(app, html); return; }
      if (/^https?:\/\/\S+$/i.test(text.trim()) && !app.clipboard?.length) {
        event.preventDefault();
        app.showToast('Tip: right-click the canvas → Snapshot from URL to turn that page into layers', 'info', 3500);
        return;
      }
    }
    return original(event);
  };
}

// --- copy as code -------------------------------------------------------------

function selectedNodes(app) {
  const page = app.engine.getActivePage();
  return app.engine.getSelection().map(id => page.nodes[id]).filter(Boolean);
}

/** JSX with Tailwind classes for a layer and everything inside it. */
export function treeToTailwindJsx(page, rootId, generator, depth = 0, parent = null) {
  const node = page.nodes[rootId];
  if (!node || node.visible === false) return '';
  const data = generator.generateInspectData(node);
  let cls = (data.tailwind.match(/className="([^"]*)"/) || [, ''])[1];
  const absolute = parent && (!parent.layout || !parent.layout.mode || parent.layout.mode === 'none');
  if (absolute) cls = `absolute left-[${Math.round(node.transform.x)}px] top-[${Math.round(node.transform.y)}px] ${cls}`;
  else if (node.childIds?.length) cls = `relative ${cls}`;
  if (!parent && node.childIds?.length) cls = `relative ${cls}`.replace(/^relative relative /, 'relative ');
  const pad = '  '.repeat(depth + 2);
  if (node.type === 'text') {
    return `${pad}<p className="${cls.trim()}">${esc(node.text?.content || '').replace(/\n/g, '<br />')}</p>`;
  }
  if (node.embed) return `${pad}<div className="${cls.trim()} overflow-hidden">\n${pad}  ${embedHtml(node.embed, { jsx: true }).replace(/\n/g, `\n${pad}  `)}\n${pad}</div>`;
  const img = node.style?.fills?.find(f => f.type === 'image' && f.url);
  if (img && !node.childIds?.length) return `${pad}<img className="${cls.trim()} object-cover" src="${esc(img.url.startsWith('data:') ? '/image.png' : img.url)}" alt="${esc(node.name)}" />`;
  const kids = (node.childIds || []).map(id => treeToTailwindJsx(page, id, generator, depth + 1, node)).filter(Boolean);
  return kids.length
    ? `${pad}<div className="${cls.trim()}">\n${kids.join('\n')}\n${pad}</div>`
    : `${pad}<div className="${cls.trim()}" />`;
}

export function copyAs(app, format) {
  const nodes = selectedNodes(app);
  const page = app.engine.getActivePage();
  if (!nodes.length) { app.showToast('Select a layer to copy as code', 'warning'); return null; }
  const gen = new InspectCodeGenerator(app.doc);
  let out = '';
  if (format === 'css') {
    out = nodes.map(n => gen.generateInspectData(n).css).join('\n\n');
  } else if (format === 'tailwind' || format === 'react') {
    const jsx = nodes.map(n => treeToTailwindJsx(page, n.id, gen)).join('\n');
    const body = nodes.length > 1 ? `    <>\n${jsx}\n    </>` : jsx.replace(/^ {4}/gm, '    ');
    if (format === 'tailwind') out = jsx.replace(/^ {4}/gm, '');
    else {
      const name = (nodes[0].name || 'Design').replace(/[^a-zA-Z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^[^A-Za-z]+/, '') || 'Design';
      out = `export default function ${name[0].toUpperCase()}${name.slice(1)}() {\n  return (\n${body}\n  );\n}\n`;
    }
  } else if (format === 'svg') {
    out = buildSvgExport(app.doc, page, nodes.map(n => n.id));
  }
  const label = { css: 'CSS', tailwind: 'Tailwind', react: 'React', svg: 'SVG' }[format];
  navigator.clipboard?.writeText(out).then(
    () => app.showToast(`Copied ${label} for ${nodes.length} layer(s)`, 'success', 1800),
    () => app.showToast(`Clipboard blocked — ${label} is in the console`, 'warning', 3000) || console.log(out)
  );
  app._lastCopiedCode = out;
  return out;
}

// --- remix --------------------------------------------------------------------

export function remixSelection(app, kinds) {
  const page = app.engine.getActivePage();
  const sel = app.engine.getSelection();
  if (sel.length !== 1) { app.showToast('Select one frame or layer to remix', 'warning'); return []; }
  const variants = buildRemixVariants(page, sel[0], { kinds, makeId: type => generateId(type) });
  if (!variants.length) return [];
  const all = variants.flatMap(v => v.nodes);
  const roots = variants.map(v => v.rootId);
  const ids = insertLayerTree(app, all, roots, `Remix ${variants.length} variation(s)`, page.nodes[sel[0]].parentId || null);
  focusOn(app, [sel[0], ...ids]);
  app.showToast(`Remixed into ${variants.length} variations: ${variants.map(v => v.label).join(', ')}`, 'success', 3000);
  return ids;
}

// --- fill / stroke ------------------------------------------------------------

export function swapFillAndStroke(app) {
  const nodes = selectedNodes(app).filter(n => n.type !== 'text');
  if (!nodes.length) return;
  for (const n of nodes) {
    const fills = n.style?.fills || [];
    const strokes = n.style?.strokes || [];
    const width = strokes[0]?.width || 1;
    const newStrokes = fills.filter(f => f.type === 'solid' || !f.type).map(f => ({ type: 'solid', color: f.color, opacity: f.opacity ?? 1, width }));
    const newFills = strokes.map(s => ({ type: 'solid', color: s.color, opacity: s.opacity ?? 1 }));
    app.engine.updateNode(n.id, { style: { fills: newFills, strokes: newStrokes } }, 'Swap Fill and Stroke');
  }
  app.renderer.render();
  app.updateInspector?.();
}

// --- filters panel ------------------------------------------------------------

function filtersSectionHtml(node) {
  const filters = node.style?.filters || {};
  const active = activeFilters(filters);
  const unused = LAYER_FILTERS.filter(d => !active.some(a => a.key === d.key));
  return `
    <div class="section-group" id="layerFiltersSection">
      <div class="section-title">
        <span>Filters</span>
        <select class="prop-input" id="addLayerFilter" title="Add filter" aria-label="Add filter" style="width:auto;max-width:120px;font-size:11px;padding:2px 4px;">
          <option value="">+ Add</option>
          ${unused.map(d => `<option value="${d.key}">${d.label}</option>`).join('')}
        </select>
      </div>
      ${active.length ? active.map(f => `
        <div class="layer-filter-row" data-filter="${f.key}" style="display:flex;align-items:center;gap:6px;margin-bottom:6px;">
          <span style="font-size:11px;width:68px;color:var(--text-dim)">${f.label}</span>
          <input type="range" class="layer-filter-range" data-filter="${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.value}" style="flex:1;min-width:0" aria-label="${f.label}">
          <input type="text" class="prop-input layer-filter-value" data-filter="${f.key}" value="${f.value}" style="width:44px" aria-label="${f.label} value">
          <span style="font-size:10px;color:var(--text-dim);width:12px">${f.unit}</span>
          <button class="btn-icon-xs layer-filter-remove" data-filter="${f.key}" title="Remove ${f.label}" aria-label="Remove ${f.label}">−</button>
        </div>`).join('') : '<div style="font-size: 11px; color: var(--text-dim);">No filters — blur, brightness, contrast, saturation, hue…</div>'}
    </div>`;
}

function installFiltersPanel(app) {
  app.registerInspectorSection?.({ id: 'layer-filters', slot: 'after-effects', order: 10, render: (host, { node }) => renderFilters(app, host, node) });
}

function renderFilters(app, host, node) {
  if (!node) return;
  host.innerHTML = filtersSectionHtml(node);
  const section = host.querySelector('#layerFiltersSection');
  const commit = (key, value) => {
    // A filter at its neutral value draws nothing, so "remove" sets it back to neutral:
    // one plain property update, which undo restores exactly.
    const neutral = LAYER_FILTERS.find(d => d.key === key).neutral;
    const v = value === null ? neutral : (clampFilterValue(key, value) ?? neutral);
    app.engine.updateNode(node.id, { style: { filters: { [key]: v } } }, 'Change Layer Filter');
    app.renderer.render();
    app.updateInspector();
  };
  section.querySelector('#addLayerFilter')?.addEventListener('change', e => {
    const def = LAYER_FILTERS.find(d => d.key === e.target.value);
    if (!def) return;
    const start = { blur: 4, brightness: 120, contrast: 120, saturate: 150, hueRotate: 45, grayscale: 100, sepia: 60, invert: 100 }[def.key];
    commit(def.key, start);
  });
  section.querySelectorAll('.layer-filter-range').forEach(input => {
    const key = input.dataset.filter;
    let original;
    // Live preview while dragging; one undo step when released.
    input.addEventListener('input', () => {
      const live = app.engine.getNode(node.id);
      if (original === undefined) original = JSON.parse(JSON.stringify(live.style.filters || {}));
      live.style.filters = { ...(live.style.filters || {}), [key]: Number(input.value) };
      section.querySelector(`.layer-filter-value[data-filter="${key}"]`).value = input.value;
      app.renderer.render();
    });
    input.addEventListener('change', () => {
      const live = app.engine.getNode(node.id);
      if (original !== undefined) live.style.filters = original;
      original = undefined;
      commit(key, input.value);
    });
  });
  section.querySelectorAll('.layer-filter-value').forEach(input => {
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
    input.addEventListener('change', () => commit(input.dataset.filter, input.value));
  });
  section.querySelectorAll('.layer-filter-remove').forEach(btn => btn.addEventListener('click', () => commit(btn.dataset.filter, null)));
}

// --- context menu, palette, shortcuts ------------------------------------------

function installContextMenu(app) {
  const selection = c => c.count > 0;
  const single = c => c.count === 1;
  const empty = c => c.count === 0;
  app.addContextMenuItems?.([
    { id: 'ctxStandoutDivider', divider: true, when: selection },
    { id: 'ctxRemix', label: 'Remix → 4 variations', when: single, run: () => remixSelection(app) },
    { id: 'ctxCopyCss', label: 'Copy as CSS', when: selection, run: () => copyAs(app, 'css') },
    { id: 'ctxCopyTailwind', label: 'Copy as Tailwind', when: selection, run: () => copyAs(app, 'tailwind') },
    { id: 'ctxCopyReact', label: 'Copy as React', when: selection, run: () => copyAs(app, 'react') },
    { id: 'ctxCopySvg', label: 'Copy as SVG', when: selection, run: () => copyAs(app, 'svg') },
    { id: 'ctxSnapshotDivider', divider: true, when: empty },
    { id: 'ctxSnapshotUrl', label: 'Snapshot from URL…', when: empty, run: () => snapshotFromUrl(app) }
  ]);
}

function installCommands(app) {
  app.extraPaletteCommands = [
    { id: 'act_snapshot_url', title: 'Snapshot from URL (web page → layers)', category: 'Action', icon: 'Globe', action: () => snapshotFromUrl(app) },
    { id: 'act_remix', title: 'Remix selection into variations', category: 'Action', icon: 'Sparkles', action: () => remixSelection(app) },
    ...REMIX_KINDS.map(k => ({ id: `act_remix_${k.id}`, title: `Remix: ${k.label}`, category: 'Action', icon: 'Sparkles', action: () => remixSelection(app, [k.id]) })),
    { id: 'act_copy_css', title: 'Copy as CSS', category: 'Action', icon: 'Code', action: () => copyAs(app, 'css') },
    { id: 'act_copy_tailwind', title: 'Copy as Tailwind', category: 'Action', icon: 'Code', action: () => copyAs(app, 'tailwind') },
    { id: 'act_copy_react', title: 'Copy as React', category: 'Action', icon: 'Code', action: () => copyAs(app, 'react') },
    { id: 'act_copy_svg', title: 'Copy as SVG', category: 'Action', icon: 'Code', action: () => copyAs(app, 'svg') },
    { id: 'act_swap_fill_stroke', title: 'Swap Fill and Stroke', category: 'Action', icon: 'Repeat', shortcut: '⇧X', action: () => swapFillAndStroke(app) }
  ];
}

function installShortcuts(app) {
  app.shortcuts?.register({
    id: 'swapFillStroke', name: 'Swap Fill and Stroke', category: 'Object', macKey: '⇧X', winKey: 'Shift+X',
    match: e => e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && (e.code === 'KeyX' || e.key === 'X'),
    handler: () => swapFillAndStroke(app)
  });
}

export function installStandoutFeatures(app) {
  // Opening another file replaces app.engine and re-runs bindEngineEvents();
  // listeners registered here follow the current engine.
  app._engineListeners = [];
  let boundTo = app.engine;
  app.onEngineEvent = (fn) => { app._engineListeners.push(fn); app.engine.subscribe(fn); };
  const bindEngineEvents = app.bindEngineEvents.bind(app);
  app.bindEngineEvents = (...args) => {
    const r = bindEngineEvents(...args);
    if (app.engine !== boundTo) { boundTo = app.engine; app._engineListeners.forEach(fn => app.engine.subscribe(fn)); }
    return r;
  };
  installPaste(app);
  installContextMenu(app);
  installFiltersPanel(app);
  installCommands(app);
  installShortcuts(app);
  Object.assign(app, {
    snapshotFromUrl: url => snapshotFromUrl(app, url),
    importHtmlText: (html, o) => importHtmlText(app, html, o),
    importSvgText: svg => importSvgText(app, svg),
    copyAs: format => copyAs(app, format),
    remixSelection: kinds => remixSelection(app, kinds),
    swapFillAndStroke: () => swapFillAndStroke(app)
  });
}
