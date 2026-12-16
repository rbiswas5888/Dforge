/**
 * Design inspector controller: the adapter the React inspector
 * (src/ui/kit/inspector.js) uses to read the selection and change the
 * document. Engine logic lives here; the React side only renders.
 *
 * Other modules add inspector sections with app.registerInspectorSection()
 * instead of patching app.updateInspector (see registerInspectorSection below).
 */
import { H_CONSTRAINTS, V_CONSTRAINTS, usesConstraints } from '../engine/constraints.js';
import { variantOptions, combineAsVariants, swapInstance, owningInstance, owningMain, isInstanceSlot, validateSlot, listSlots, slotError } from '../engine/components.js';
import { createNode } from '../engine/document.js';
import { defaultLayoutGrid, normalizeLayoutGrid, GRID_ALIGNMENTS } from '../engine/layout_grids.js';
import { buildSelectionColorUpdates, collectSelectionColors } from '../editor-core/selection-colors.js';
import { DEVICE_CATEGORIES, devicePreset, groupedDevicePresets, matchDevicePreset } from '../engine/device_presets.js';
import { mountAppIcons } from './ui_bridge.js';
import { parseGridTracks, computeGridLayout } from '../engine/grid_layout.js';

const clone = value => JSON.parse(JSON.stringify(value ?? null));
const TOKEN_PRESETS = ['#6366F1', '#4F46E5', '#38BDF8', '#10B981', '#F59E0B', '#EF4444', '#FFFFFF', '#0F172A'];
const GRADIENT_TYPES = ['linear-gradient', 'gradient', 'radial-gradient', 'angular-gradient', 'conic-gradient', 'diamond-gradient'];
const MAX_EMBEDDED_MEDIA = 2 * 1024 * 1024;

/**
 * Sections other modules add to the inspector. Each renders plain DOM into
 * the host element it is given:
 *
 *   app.registerInspectorSection({
 *     id: 'layer-filters',
 *     slot: 'after-effects',        // 'after-effects' (one layer selected) | 'canvas-tokens' (nothing selected)
 *     order: 10,                    // lower first
 *     render(host, { app, node, page, selection }) { host.innerHTML = '…'; … }
 *   });
 */
export function installInspectorSections(app) {
  app.inspectorSections = [];
  app.registerInspectorSection = def => {
    app.inspectorSections = [...app.inspectorSections.filter(s => s.id !== def.id), { order: 100, ...def }]
      .sort((a, b) => a.order - b.order);
    if (app._inspectorIsland) app.updateInspector();
  };
}

function renderExtensions(app, slot, host) {
  host.replaceChildren();
  const selection = app.engine.getSelection();
  const page = app.engine.getActivePage();
  const node = selection.length === 1 ? app.engine.getNode(selection[0]) : null;
  for (const def of app.inspectorSections || []) {
    if (def.slot !== slot) continue;
    const el = document.createElement('div');
    el.dataset.inspectorSection = def.id;
    el.style.display = 'contents';
    host.appendChild(el);
    try {
      def.render(el, { app, node, page, selection });
    } catch (err) {
      console.warn(`Inspector section "${def.id}" failed:`, err);
    }
    if (!el.childNodes.length) el.remove();
  }
  mountAppIcons(host);
}

/** The frame tool's device list (shown in place of the inspector while it is open). */
function devicePickerState(app) {
  return app.framePickerOpen ? { open: true, orientation: app.framePickerOrientation || null } : null;
}

function componentModel(app, page, node, selection) {
  const mains = selection.map(id => page.nodes[id]).filter(n => n?.isMainComponent);
  if (selection.length > 1 && mains.length === selection.length) return { kind: 'combine' };
  if (selection.length !== 1) return null;
  if (node.isMainComponent) return { kind: 'main', variantName: node.variantName || '' };
  if (node.mainNodeId || node.type === 'instance') {
    const root = owningInstance(page, node) || node;
    const mainId = root.mainNodeId || null;
    let mainName = 'component';
    for (const pg of app.doc.pages) if (mainId && pg.nodes[mainId]) mainName = pg.nodes[mainId].name;
    const variants = mainId ? variantOptions(app.doc, mainId).map(v => ({ id: v.id, name: v.name })) : [];
    return { kind: 'instance', mainId, mainName, variants };
  }
  return null;
}

/** Slot editing (on the main), slot content (in an instance), or the offer to make one. */
function slotModel(app, page, node, selection) {
  const components = (app.doc.components || []).map(c => ({ componentId: c.id, mainNodeId: c.mainNodeId, name: c.name }))
    .filter(c => c.mainNodeId && app.doc.pages.some(pg => pg.nodes[c.mainNodeId]?.isMainComponent));
  if (selection.length !== 1) {
    const nodes = selection.map(id => page.nodes[id]).filter(Boolean);
    const shared = nodes.length > 1 && nodes.every(n => n.parentId === nodes[0].parentId) && nodes[0].parentId && owningMain(page, page.nodes[nodes[0].parentId]);
    return shared ? { kind: 'candidate', wrap: true } : null;
  }
  if (node.slot) {
    const check = validateSlot(app.doc, page, node.id);
    if (isInstanceSlot(node)) {
      const preferred = new Set(node.slot.preferred);
      const insertable = components.filter(c => !node.slot.strictPreferred || !preferred.size || preferred.has(c.componentId))
        .filter(c => owningMain(page, node)?.id !== c.mainNodeId)
        .sort((a, b) => Number(preferred.has(b.componentId)) - Number(preferred.has(a.componentId)));
      return { kind: 'content', slot: node.slot, check, insertable, preferred: [...preferred] };
    }
    return { kind: 'rules', slot: node.slot, check, components: components.filter(c => owningMain(page, node)?.id !== c.mainNodeId) };
  }
  const root = node.isMainComponent ? node : owningInstance(page, node);
  if (root && (root.isMainComponent || root.id === node.id)) {
    const slots = listSlots(app.doc, page, root.id);
    if (slots.length) return { kind: 'list', slots };
  }
  if (owningMain(page, node) && !node.isMainComponent && !node.mainNodeId) {
    return slotError(page, node) && node.type === 'frame' ? null : { kind: 'candidate', wrap: node.type !== 'frame' };
  }
  return null;
}

function typographyModel(app, node) {
  if (node.type !== 'text') return null;
  const fm = app.fontManager;
  const font = fm.cleanFontFamily(node.text?.fontFamily || 'Inter');
  const avail = fm.getAvailableFonts();
  return {
    font,
    missing: !fm.isFontAvailable(font),
    skipped: fm.isFontSkipped(font),
    systemFonts: [...(avail.systemFonts || [])],
    webFonts: [...(avail.webFonts || [])]
  };
}

export function createInspectorController(app) {
  // Read app.engine on every call: opening another file replaces the engine.
  const selection = () => app.engine.getSelection();
  const current = () => app.engine.getNode(selection()[0]);
  const update = (patch, label) => {
    const node = current();
    if (node) app.engine.updateNode(node.id, patch, label);
  };
  const rerender = () => app.updateInspector();
  const done = () => { app.updateInspector(); app.updateLayersTree(); app.renderer.render(); };

  const colorTokens = () => app.linter.getAllTokens().filter(t => t.type === 'color');

  async function bindToken(kind, index) {
    const tokens = colorTokens();
    const chosen = await app.showPromptModal({
      title: `Bind ${kind === 'fill' ? 'Fill' : 'Stroke'} to Design Token`,
      subtitle: 'Select from available design tokens or type token name:',
      defaultValue: tokens[0]?.name || '',
      presets: tokens.map(t => t.name),
      confirmText: 'Bind Token'
    });
    if (!chosen) return;
    const tok = tokens.find(t => t.name.toLowerCase() === chosen.toLowerCase() || chosen.includes(t.name)) || tokens[parseInt(chosen, 10) - 1];
    const node = current();
    if (!tok || !node) return;
    const key = kind === 'fill' ? 'fills' : 'strokes';
    const list = clone(node.style?.[key] || []);
    if (!list[index]) return;
    Object.assign(list[index], { color: tok.value, tokenId: tok.id, tokenName: tok.name });
    app.engine.updateNode(node.id, { style: { [key]: list } }, `Bind ${kind === 'fill' ? 'Fill' : 'Stroke'} to Token`);
    app.showToast(`Bound ${kind} to "${tok.name}"`, 'success');
  }

  function pickColor(anchor, target) {
    const node = current();
    if (target.kind === 'page') {
      app.openPageColorPicker(anchor, app.engine.getActivePage());
      return;
    }
    if (!node) return;
    if (target.kind === 'text') {
      app.openNodeColorPicker(anchor, node.text?.color || '#f8fafc', {
        node, description: 'Change Text Color',
        preview: color => { node.text.color = color; },
        commit: color => ({ text: { color } })
      });
      return;
    }
    if (target.kind === 'stroke') {
      const idx = target.index;
      const stroke = node.style?.strokes?.[idx];
      if (!stroke) return;
      app.openNodeColorPicker(anchor, stroke.color || '#3b82f6', {
        node, description: 'Change Stroke Color',
        preview: color => { node.style.strokes[idx].color = color; },
        commit: color => {
          const next = clone(node.style?.strokes || []);
          if (next[idx]) next[idx].color = color;
          return { style: { strokes: next } };
        }
      });
      return;
    }
    // Fills: solid colour or gradient stops.
    const idx = target.index;
    const fill = node.style?.fills?.[idx];
    if (!fill || fill.type === 'image' || fill.type === 'video') return;
    if (GRADIENT_TYPES.includes(fill.type) || target.kind === 'gradient') {
      app.openNodeColorPicker(anchor, fill.stops?.[0]?.color || fill.color || '#3b82f6', {
        node, mode: 'gradient', gradient: fill, description: 'Edit Gradient Fill',
        preview: () => {},
        commit: () => ({ style: { fills: node.style?.fills } }),
        onGradientChange: nextGradient => {
          const next = clone(node.style?.fills || []);
          if (next[idx]) {
            next[idx] = { ...next[idx], ...nextGradient };
            app.engine.updateNode(node.id, { style: { fills: next } }, 'Edit Gradient Fill');
          }
        }
      });
      return;
    }
    app.openNodeColorPicker(anchor, fill.color || '#334155', {
      node, mode: 'solid', description: 'Change Fill Color',
      preview: color => { node.style.fills[idx].color = color; },
      commit: color => {
        const next = clone(node.style?.fills || []);
        if (next[idx]) next[idx].color = color;
        return { style: { fills: next } };
      }
    });
  }

  async function uploadFillMedia(index, file) {
    const node = current();
    const page = app.engine.getActivePage();
    if (!node || !file) return;
    const fills = clone(node.style?.fills || []);
    const fill = fills[index];
    if (!fill) return;
    const mediaType = fill.type;
    const validType = mediaType === 'video' ? file.type.startsWith('video/') : file.type.startsWith('image/');
    if (!validType) {
      app.showToast(`Choose a valid ${mediaType} file.`, 'error');
      return;
    }
    // Embedded media of the whole project, not counting the fill being replaced.
    const existing = app.doc.pages.reduce((total, pg) =>
      total + Object.values(pg.nodes).reduce((pageTotal, n) =>
        pageTotal + (n.style?.fills || []).reduce((size, f, fi) => {
          if (pg.id === page.id && n.id === node.id && fi === index) return size;
          const data = f.url?.match(/^data:[^,]*;base64,(.*)$/)?.[1];
          return size + (data ? Math.floor(data.length * 0.75) : 0);
        }, 0), 0), 0);
    if (file.size + existing > MAX_EMBEDDED_MEDIA) {
      app.showToast('Embedded media is limited to 2 MB per project so saved project files remain manageable.', 'error');
      return;
    }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error || new Error('Could not read the selected media file.'));
        reader.readAsDataURL(file);
      });
      Object.assign(fill, { url: dataUrl, name: file.name, mimeType: file.type, opacity: fill.opacity ?? 1 });
      app.engine.updateNode(node.id, { style: { fills } }, `Upload ${mediaType}`);
      app.showToast(`${mediaType === 'video' ? 'Video' : 'Image'} added to fill.`, 'success');
    } catch (error) {
      app.showToast(`Could not load media: ${error.message}`, 'error');
    }
  }

  const grids = () => (current()?.layoutGrids || []).map(normalizeLayoutGrid);
  const commitGrids = (next, label) => {
    update({ layoutGrids: next }, label);
    app.updateInspector();
    app.renderer.render();
  };
  const layoutGrids = {
    add() {
      const list = grids();
      // The first grid is columns; once there are columns, add rows.
      const type = list.some(g => g.type === 'columns') ? 'rows' : 'columns';
      commitGrids([...list, defaultLayoutGrid(type)], 'Add Layout Grid');
    },
    edit(index, patch) {
      const list = grids();
      if (!list[index]) return;
      list[index] = normalizeLayoutGrid({ ...list[index], ...patch });
      commitGrids(list, 'Edit Layout Grid');
    },
    changeType(index, type) {
      const g = grids()[index];
      if (g) layoutGrids.edit(index, { ...defaultLayoutGrid(type), color: g.color, opacity: g.opacity, visible: g.visible, type });
    },
    remove(index) { commitGrids(grids().filter((_, i) => i !== index), 'Remove Layout Grid'); }
  };

  return {
    state() {
      const ids = selection();
      const page = app.engine.getActivePage();
      const flags = {
        aspectLocked: Boolean(app.aspectRatioLocked),
        independentRadius: Boolean(app.showIndependentRadius),
        independentPadding: Boolean(app.showIndependentPadding)
      };
      const sectionNames = app.inspectorSectionNames || {};
      if (ids.length === 0) {
        const tokens = app.linter.getAllTokens();
        return {
          selection: ids, node: null, flags, sectionNames,
          devicePicker: devicePickerState(app),
          canvas: {
            background: page.background || '#090d16',
            showLayoutGrid: Boolean(app.renderer.showLayoutGrid),
            tokenCount: tokens.length,
            tokens: tokens.slice(0, 10).map(t => ({ id: t.id, name: t.name, type: t.type, value: String(t.value) }))
          }
        };
      }
      const node = app.engine.getNode(ids[0]);
      if (!node) return { selection: ids, node: null, flags, sectionNames, canvas: null, devicePicker: devicePickerState(app) };
      const parent = node.parentId ? page.nodes[node.parentId] : null;
      const c = node.constraints || {};
      return {
        selection: ids, node, flags, sectionNames, canvas: null,
        devicePicker: devicePickerState(app),
        frameDevice: node.type === 'frame' && ids.length === 1
          ? { match: matchDevicePreset(node.transform?.width || 0, node.transform?.height || 0), width: Math.round(node.transform?.width || 0), height: Math.round(node.transform?.height || 0) }
          : null,
        component: componentModel(app, page, node, ids),
        slot: slotModel(app, page, node, ids),
        constraints: ids.length === 1 && usesConstraints(parent)
          ? { horizontal: c.horizontal || 'left', vertical: c.vertical || 'top', hOptions: H_CONSTRAINTS, vOptions: V_CONSTRAINTS }
          : null,
        typography: typographyModel(app, node),
        selectionColors: collectSelectionColors(page, ids, app.dsRegistry.getAllTokens()),
        layoutGrids: node.type === 'frame' ? (node.layoutGrids || []).map(normalizeLayoutGrid) : null,
        gridCell: ids.length === 1 ? gridCellModel(page, parent, node) : null,
        gridAlignments: GRID_ALIGNMENTS
      };
    },

    update,
    resize: (patch, label) => { const node = current(); if (node) app.resizeWithConstraints(node, patch, label); },
    evalExpr: (value, fallback) => app.evalExpr(value, fallback),
    parseGridTracks,
    updateSpec(patch) { const n = current(); if (n) app.updateSpec(n.id, patch); done(); },
    linkSpecTo(ids) { const n = current(); if (n) app.updateSpec(n.id, { linkedIds: ids }); done(); },
    specLinkCandidates(excludeId) {
      const page = app.engine.getActivePage();
      return page.rootIds.map(id => page.nodes[id]).filter(n => n && n.id !== excludeId && n.type !== 'spec').map(n => ({ id: n.id, name: n.name || n.type }));
    },
    /** Other layers on the page (pattern sources, brush artwork, text paths). */
    pageLayers(excludeId) {
      const page = app.engine.getActivePage();
      const brushes = new Map((app.doc.brushes || []).map(b => [b.sourceNodeId, b]));
      return Object.values(page.nodes).filter(n => n.id !== excludeId && n.type !== 'text').slice(0, 300)
        .map(n => ({ id: n.id, name: n.name || n.type, type: brushes.has(n.id) ? 'brush' : n.type }))
        .sort((a, b) => Number(b.type === 'brush') - Number(a.type === 'brush'));
    },
    normalizeHex: (value, fallback) => app.normalizeHexColor(value, fallback),
    parseLineHeight: (value, fontSize) => app.parseLineHeight(value, fontSize),

    align: a => app.alignSelected(a),
    distribute: axis => app.distributeSelected(axis),
    boolean: op => app.booleanSelected(op),
    flatten: () => app.flattenSelected(),
    setBooleanOperation: op => { update({ booleanOperation: op }, 'Change Boolean Operation'); done(); },

    toggleFlag(flag) {
      const key = { aspectLocked: 'aspectRatioLocked', independentRadius: 'showIndependentRadius', independentPadding: 'showIndependentPadding' }[flag];
      app[key] = !app[key];
      rerender();
    },
    setAutoLayout(on) {
      const node = current();
      if (!node) return;
      if (on) app.engine.addAutoLayout(node.id); else app.engine.removeAutoLayout(node.id);
    },
    toggleVisibility: () => { const n = current(); if (n) app.engine.toggleVisibility(n.id); },
    toggleLock: () => { const n = current(); if (n) app.engine.toggleLock(n.id); },

    pickColor,
    uploadFillMedia,
    bindToken,

    openComponentModal(kind) {
      const node = current();
      if (!node) return;
      if (kind === 'add-variable') app.dsUi.openAddVariableModal(node);
      else if (kind === 'replace') app.dsUi.openReplaceComponentModal(node);
      else app.dsUi.openAuditComponentModal(node);
    },
    component: {
      combineVariants() {
        const page = app.engine.getActivePage();
        const setId = app.engine.transact('Combine as Variants', () => combineAsVariants(app.doc, page, selection(), createNode));
        if (setId) app.engine.setSelection([setId]);
        done();
      },
      createInstance() { const n = current(); if (n) { app.engine.duplicateNodes([n.id], { offset: 40 }); done(); } },
      renameVariant(name) { const n = current(); if (n) update({ variantName: name.trim() || n.name }, 'Rename Variant'); },
      swapVariant(id) {
        const page = app.engine.getActivePage();
        const root = owningInstance(page, current()) || current();
        app.engine.transact('Swap Variant', () => swapInstance(app.doc, page, root.id, id));
        done();
      },
      resetInstance() { const page = app.engine.getActivePage(); const root = owningInstance(page, current()) || current(); app.engine.resetOverrides(root.id); done(); },
      detachInstance() { const page = app.engine.getActivePage(); const root = owningInstance(page, current()) || current(); app.engine.detachInstance(root.id); done(); },
      convertToSlot() { app.convertSelectionToSlot(); done(); },
      removeSlot() { app.removeSlotFromSelection(); done(); },
      updateSlot(patch) { const n = current(); if (n) app.engine.updateSlot(n.id, patch); done(); },
      insertIntoSlot(mainNodeId) { const n = current(); if (n && mainNodeId) app.insertIntoSlot(n.id, mainNodeId); done(); },
      selectLayer(id) { app.engine.setSelection([id]); },
      goToMain() { const page = app.engine.getActivePage(); const root = owningInstance(page, current()) || current(); app.goToMainComponent(root.mainNodeId); }
    },
    setConstraint: (axis, value) => update({ constraints: { [axis]: value } }, 'Change Constraint'),

    layoutGrids,

    font: {
      change(family) { update({ text: { fontFamily: family } }, 'Change Font Family'); app.updateMissingFontsBadge(); },
      openMissing() {
        const n = current();
        app.openMissingFontsModal({ targetFont: app.fontManager.cleanFontFamily(n?.text?.fontFamily || 'Inter') });
      },
      skipMissing() {
        const n = current();
        const font = app.fontManager.cleanFontFamily(n?.text?.fontFamily || 'Inter');
        app.fontManager.skipMissingFont(font);
        app.showToast(`Skipped font change for "${font}". Layer kept as-is.`, 'info');
        app.updateInspector();
        app.updateMissingFontsBadge();
      }
    },

    selectionColors: {
      selectMatches(entry) {
        const page = app.engine.getActivePage();
        const all = collectSelectionColors(page, page.rootIds || [], app.dsRegistry.getAllTokens());
        const nodeIds = all.find(c => c.key === entry.key)?.nodeIds || entry.nodeIds;
        if (nodeIds.length) {
          app.engine.setSelection(nodeIds);
          app.showToast(`Selected ${nodeIds.length} matching object${nodeIds.length === 1 ? '' : 's'}`, 'info');
        }
      },
      async recolor(entry) {
        const linked = Boolean(entry.tokenId || entry.tokenName || entry.unresolved);
        const value = await app.showPromptModal({
          title: linked ? 'Detach and Recolor Selection' : 'Recolor Selection',
          subtitle: linked
            ? `Replace ${entry.color} locally and detach ${entry.tokenName || 'the linked color resource'} from these selected properties.`
            : `Replace matching ${entry.color} values in the current selection:`,
          defaultValue: entry.color,
          presets: TOKEN_PRESETS,
          confirmText: 'Replace Color'
        });
        if (!value) return;
        const color = app.normalizeHexColor(value, '');
        if (!color) { app.showToast('Enter a valid HEX color before applying the recolor.', 'error'); return; }
        if (color.toLowerCase() === entry.color.toLowerCase()) return;
        try {
          const updates = buildSelectionColorUpdates(app.engine.getActivePage(), entry.targets, color, { detachBindings: linked });
          if (app.engine.updateNodes(updates, 'Recolor Selection')) app.showToast(`Recolored ${entry.count} matching color properties`, 'success');
        } catch (error) {
          app.showToast(`Could not recolor selection: ${error.message}`, 'error');
        }
      }
    },

    exportAs(kind) {
      if (kind === 'png') app.exportSelectedAsPng();
      else if (kind === 'jpg') app.exportSelectedAsRaster('jpg', 1);
      else if (kind === 'pdf') app.exportSelectedAsRaster('pdf');
      else app.exportSelectedAsSvg();
    },

    canvas: {
      setBackground(value) {
        const page = app.engine.getActivePage();
        page.background = app.normalizeHexColor(value, page.background || '#090d16');
        app.renderer.render();
        app.storage.scheduleAutosave(app.doc);
        app.updateInspector();
      },
      setShowLayoutGrid(on) { app.renderer.showLayoutGrid = on; app.renderer.render(); app.updateInspector(); },
      async addToken() {
        const value = await app.showPromptModal({
          title: 'Add Color Token',
          subtitle: 'Enter color hex value or select a preset swatch:',
          defaultValue: '#6366F1',
          presets: TOKEN_PRESETS,
          confirmText: 'Add Token'
        });
        if (!value) return;
        // Through the registry: one undoable step, listed in the Design System Studio, kept on save.
        app.dsRegistry.addToken('color', `Custom / ${value}`, value, { type: 'color' });
        app.updateInspector();
        app.showToast(`Token for ${value} added`, 'success');
      }
    },

    devices: {
      categories: DEVICE_CATEGORIES,
      groups: query => groupedDevicePresets(query),
      preset: (id, orientation) => devicePreset(id, orientation),
      /** New frame for a device, placed to the right of the page's frames. */
      create(id, orientation) {
        const d = devicePreset(id, orientation);
        if (d) app.createDeviceFrameOnArtboard(d.name, d.width, d.height, { deviceId: d.id });
      },
      createCustom(width, height) { app.createDeviceFrameOnArtboard('Frame', width, height); },
      setPickerOrientation(orientation) { app.framePickerOrientation = orientation; app.updateInspector(); },
      openPicker() { app.showFrameDevicePicker(); },
      closePicker() { app.hideFrameDevicePicker(); },
      /** Resize the selected frame to a device (children follow their constraints). */
      resizeSelected(id, orientation) {
        const node = current();
        const d = devicePreset(id, orientation);
        if (!node || !d) return;
        app.resizeWithConstraints(node, { transform: { width: d.width, height: d.height } }, `Resize to ${d.name}`);
      },
      rotateSelected() {
        const node = current();
        if (!node?.transform) return;
        app.resizeWithConstraints(node, { transform: { width: node.transform.height, height: node.transform.width } }, 'Rotate Frame');
      }
    },

    renderExtensions: (slot, host) => renderExtensions(app, slot, host)
  };
}

/** Where a layer sits in its grid parent, for the Grid cell section. */
function gridCellModel(page, parent, node) {
  if (parent?.layout?.mode !== 'grid' || node.layout?.positioning === 'absolute') return null;
  const solved = computeGridLayout(parent, page);
  const box = solved.boxes.get(node.id);
  return box ? { cell: box.cell, columns: solved.columnTracks.length, rows: solved.rowTracks.length } : null;
}
