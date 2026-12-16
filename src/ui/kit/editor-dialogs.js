/**
 * Editor dialogs (export, prototype, import, command palette, share, mobile
 * preview, bulk rename, linter, spec coverage, learn centre, missing fonts).
 * The open dialog is the 'editor.dialog' shell value; app.js opens one with
 * setEditorDialog(). `controller` is app.editorDialogController().
 */
import { h, replaceChildren, icon, button, field, textInput, select, tabs } from './dom.js';
import { subscribeTopic, setShellValue, getShellValue } from './store.js';
import { openDialog, showToast } from './overlays.js';
import { chip } from './settings.js';

export const EDITOR_DIALOG_KEY = 'editor.dialog';

export function setEditorDialog(dialog) { setShellValue(EDITOR_DIALOG_KEY, dialog); }
export function getEditorDialog() { return getShellValue(EDITOR_DIALOG_KEY) ?? null; }

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** "Copy" button that says "Copied" for a moment. `text` may be a function. */
export function copyButton({ text, label = 'Copy link', id = null, variant = 'secondary' }) {
  const read = () => (typeof text === 'function' ? text() : text) || '';
  const btn = button(label, {
    id, variant, iconName: 'Copy', disabled: !read(),
    onClick: async () => {
      try {
        await navigator.clipboard?.writeText(read());
        btn.querySelector('span:last-child').textContent = 'Copied';
        btn.querySelector('.df-icon')?.setAttribute('data-icon', 'Check');
        setTimeout(() => { btn.querySelector('span:last-child').textContent = label; btn.querySelector('.df-icon')?.setAttribute('data-icon', 'Copy'); }, 1800);
      } catch { /* clipboard refused */ }
    }
  });
  btn.refresh = () => { btn.disabled = !read(); };
  return btn;
}

function alertBox(kind, ...children) {
  return h('div', { class: ['df-alert', `df-alert-${kind}`], role: kind === 'error' ? 'alert' : null }, children);
}

function busyButton(btn) {
  btn.setBusy = (busy) => { btn.disabled = busy; btn.classList.toggle('is-busy', busy); btn.setAttribute('aria-busy', busy ? 'true' : 'false'); };
  return btn;
}

// ------------------------------------------------------------------ host

const DIALOGS = {
  export: exportDialog,
  prototype: prototypeDialog,
  import: importDialog,
  'command-palette': commandPalette,
  share: shareDialog,
  'mobile-preview': mobilePreviewDialog,
  'bulk-rename': bulkRenameDialog,
  linter: linterDialog,
  'spec-coverage': specCoverageDialog,
  learn: learnCenterDialog,
  'missing-fonts': missingFontsDialog
};

/** Show the editor dialogs whenever 'editor.dialog' changes. Returns an unsubscribe. */
export function mountEditorDialogs(controller) {
  let current = null;
  let currentKind = null;
  const closeCurrent = (reason) => { const prev = current; current = null; currentKind = null; prev?.close(reason); };
  const show = (dialog) => {
    if (!dialog) { closeCurrent('external'); return; }
    if (current && currentKind === dialog.kind && dialog.kind !== 'bulk-rename' && dialog.kind !== 'spec-coverage' && dialog.kind !== 'missing-fonts') return;
    closeCurrent('replaced');
    const render = DIALOGS[dialog.kind];
    if (!render) return;
    // A user close (X, Escape, Cancel) clears the shell value; a programmatic one does not loop.
    const onClose = (reason) => {
      if (reason === 'replaced' || reason === 'external') return;
      current = null; currentKind = null;
      controller.setDialog(null);
    };
    try {
      current = render({ controller, dialog, onClose });
      currentKind = dialog.kind;
    } catch (error) {
      console.error(`DesignForge dialog "${dialog.kind}" failed`, error);
      controller.setDialog(null);
      showToast(`That dialog could not be shown: ${error.message}`, 'error', 6000);
    }
  };
  const off = subscribeTopic(`value:${EDITOR_DIALOG_KEY}`, () => show(getEditorDialog()));
  show(getEditorDialog());
  return () => { off(); closeCurrent('external'); };
}

// ------------------------------------------------------------------ export

const EXPORT_TARGETS = [
  { value: 'react-vite-ts', label: 'React + TypeScript (Vite)' },
  { value: 'react-vite-js', label: 'React + JavaScript (Vite)' },
  { value: 'react-cssmodules', label: 'React + CSS Modules' },
  { value: 'react-tailwind', label: 'React + Tailwind CSS' },
  { value: 'svg-jsx', label: 'SVG icon components (JSX)' }
];
const PREVIEW = '__preview__';
const DIAGNOSTICS = '__diagnostics__';

function exportDialog({ controller, onClose }) {
  let target = 'react-vite-ts';
  let active = PREVIEW;
  let compilation = null;
  const fileList = h('nav', { id: 'exportFileList', class: 'df-export-files', 'aria-label': 'Files' });
  const viewer = h('div', { id: 'exportCodeViewer', class: 'df-export-viewer' });
  const codeText = () => active === PREVIEW || !compilation ? ''
    : active === DIAGNOSTICS ? JSON.stringify(compilation.diagnostics, null, 2) : compilation.files[active] ?? '';
  const copy = copyButton({ id: 'btnCopyExportCode', text: codeText, label: 'Copy code' });
  const item = (key, label, mono = false) => h('button', { type: 'button', class: ['code-file-item', 'df-list-item', key === active ? 'is-active' : '', mono ? 'df-mono' : ''], 'aria-current': key === active ? 'true' : null, onClick: () => { active = key; draw(); } }, label);
  const draw = () => {
    const names = Object.keys(compilation.files);
    if (active !== PREVIEW && active !== DIAGNOSTICS && !names.includes(active)) active = PREVIEW;
    replaceChildren(fileList,
      item(PREVIEW, 'Live preview'),
      compilation.diagnostics != null ? item(DIAGNOSTICS, 'Diagnostics') : null,
      h('div', { class: 'df-overline' }, 'Files'),
      names.map(n => item(n, n, true)));
    replaceChildren(viewer, active === PREVIEW
      ? h('iframe', { title: 'Live React preview', srcdoc: compilation.previewHtml || '', class: 'df-export-iframe' })
      : h('pre', { tabindex: '0', class: 'df-code', 'aria-label': active === DIAGNOSTICS ? 'Diagnostics' : active }, codeText()));
    copy.refresh();
  };
  const compile = () => { compilation = controller.compileExport(target); draw(); };
  const targetSel = select(EXPORT_TARGETS, { id: 'exportTargetSelect', value: target, 'aria-label': 'Target', onChange: e => { target = e.target.value; compile(); } });
  const handle = openDialog({
    id: 'modalExport', title: 'Export code', size: 'xl', className: 'df-dialog-tall',
    onClose: (reason) => { onClose(reason); if (reason !== 'replaced') controller.onExportClosed(); },
    body: h('div', { class: 'df-export' }, fileList, viewer),
    actions: [h('label', { class: 'df-inline-field df-mr-auto' }, h('span', {}, 'Target'), targetSel), copy,
      button('Download project', { id: 'btnDownloadProjectPackage', variant: 'primary', iconName: 'Download', onClick: () => controller.downloadExport(compilation.files) })]
  });
  compile();
  return handle;
}

// --------------------------------------------------------------- prototype

const DEVICES = [
  { value: 'desktop', label: 'Desktop 1440' },
  { value: 'tablet', label: 'iPad 768' },
  { value: 'iphone16', label: 'iPhone 16 Pro' },
  { value: 'pixel9', label: 'Pixel 9' },
  { value: 'responsive', label: 'Responsive' }
];
const SCALES = [
  { value: 'fitToView', label: 'Fit to view' },
  { value: 'actualSize', label: '100%' },
  { value: 'responsive', label: 'Responsive stage' }
];

function prototypeDialog({ controller, onClose }) {
  let view = controller.prototypeState();
  const iframe = h('iframe', { id: 'protoPreviewIframe', class: 'preview-iframe', title: 'Prototype preview', srcdoc: controller.prototypeHtml() });
  const bezel = h('div', { id: 'deviceBezel' }, iframe);
  const badge = h('span', { id: 'protoModalViewportBadge', class: 'df-chip df-chip-info' });
  const deviceGroup = h('div', { class: 'df-segmented', role: 'group', 'aria-label': 'Device' });
  const scaleSel = select(SCALES, { id: 'protoModalScaleMode', 'aria-label': 'Scale', value: view.scaleMode, onChange: e => apply(controller.setPrototypeScale(e.target.value)) });
  function apply(next) {
    view = next;
    const phone = view.device === 'iphone16' || view.device === 'pixel9';
    bezel.className = `device-bezel ${phone ? 'mobile' : view.device === 'tablet' ? 'tablet' : view.device}`;
    const fill = !view.bezel;
    Object.assign(bezel.style, { width: fill ? '100%' : `${view.bezel.width}px`, height: fill ? '100%' : `${view.bezel.height}px`, maxWidth: fill ? '' : 'none', flexShrink: '0' });
    badge.textContent = view.badge;
    scaleSel.value = view.scaleMode;
    replaceChildren(deviceGroup, DEVICES.map(d => h('button', {
      type: 'button', class: ['btn-device-switch', 'df-seg', d.value === view.device ? 'is-active' : ''], 'data-device': d.value, 'aria-pressed': d.value === view.device ? 'true' : 'false',
      onClick: async () => apply(await controller.setPrototypeDevice(d.value))
    }, d.label)));
  }
  apply(view);
  // 'prototype' is notified when the document changes while the player is open.
  const off = subscribeTopic('prototype', () => { iframe.srcdoc = controller.prototypeHtml(); });
  return openDialog({
    id: 'modalPrototype', title: 'Prototype', size: 'full', className: 'df-dialog-tall',
    onClose: (reason) => { off(); onClose(reason); },
    body: [
      h('div', { class: 'df-row df-wrap df-mb' }, deviceGroup,
        h('label', { class: 'df-inline-field' }, h('span', {}, 'Scale'), scaleSel),
        button('Rotate', { id: 'btnProtoModalRotate', size: 'sm', iconName: 'RefreshCw', onClick: async () => apply(await controller.rotatePrototype()) }),
        badge),
      h('div', { class: 'prototype-viewport-container' }, bezel)
    ]
  });
}

// ------------------------------------------------------------------ import

const FILE_TYPES = '.sketch,.sketch.json,.fig,.figma.json,.jam,.deck,.buzz,.site,.make,.xd,.xd.json,.svg,.jsx,.tsx,.js,.ts,.json,.dforge';

function importDialog({ controller, onClose }) {
  let preview = null;
  let busy = false;
  const resultHost = h('div', { class: 'df-stack' });
  const figmaStatus = h('p', { id: 'figmaApiStatus', role: 'status', 'aria-live': 'polite', class: 'df-muted df-small' });
  const commit = button('Add to file', { id: 'btnCommitImport', variant: 'primary', iconName: 'ArrowRight', onClick: () => { controller.commitImport(); committed = true; handle.close(); } });
  let committed = false;
  const samples = [];
  const setBusy = (b) => { busy = b; samples.forEach(s => { s.disabled = b; }); fetchBtn.disabled = b || !urlInput.value.trim(); };
  const run = async (work) => {
    setBusy(true); preview = null; draw(null);
    try { preview = await work(); draw(null); } catch (e) { draw(e.message); throw e; } finally { setBusy(false); }
  };
  const runSafe = (work) => run(work).catch(() => {});
  function draw(error) {
    replaceChildren(resultHost,
      error ? alertBox('error', error) : null,
      preview ? fidelityCard(preview) : null);
    if (preview && !commit.isConnected) handle?.footer.appendChild(commit);
    if (!preview) commit.remove();
  }
  const fileInput = h('input', { type: 'file', id: 'externalDesignFileInput', hidden: true, accept: FILE_TYPES, onChange: e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) runSafe(() => controller.importFile(file)); } });
  const folderInput = h('input', { type: 'file', id: 'reactProjectFolderInput', hidden: true, multiple: true, accept: '.jsx,.tsx,.js,.ts,.css', webkitdirectory: '', directory: '', onChange: e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) runSafe(() => controller.importReactFolder(files)); } });
  const drop = h('div', {
    id: 'importDropZone', class: 'df-dropzone', role: 'button', tabindex: '0', 'aria-label': 'Choose a design file, or drop one here',
    onClick: (e) => { if (e.target !== fileInput) fileInput.click(); },
    onKeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } },
    onDragover: e => { e.preventDefault(); drop.classList.add('is-dragging'); },
    onDragleave: () => drop.classList.remove('is-dragging'),
    onDrop: e => { e.preventDefault(); drop.classList.remove('is-dragging'); const file = e.dataTransfer?.files?.[0]; if (file) runSafe(() => controller.importFile(file)); }
  }, icon('Upload', { size: 28 }), h('strong', {}, 'Drop a design file here, or click to browse'),
  h('p', { class: 'df-muted df-small' }, 'Figma design files (.fig) are read directly. FigJam, Slides, Buzz, Sites and Make files (.jam, .deck, .buzz, .site, .make) can\'t be read yet: export SVG or use the Figma API below.'),
  fileInput);
  const urlInput = textInput({ id: 'figmaApiFileUrl', type: 'url', placeholder: 'https://www.figma.com/design/…', autocomplete: 'off', onInput: () => { fetchBtn.disabled = busy || !urlInput.value.trim(); } });
  const tokenInput = textInput({ id: 'figmaApiToken', type: 'password', autocomplete: 'off' });
  const fetchBtn = button('Fetch', {
    id: 'btnImportFigmaApi', disabled: true,
    onClick: async () => {
      const token = tokenInput.value;
      tokenInput.value = '';
      figmaStatus.textContent = 'Requesting the file from Figma…';
      await runSafe(async () => {
        try {
          const result = await controller.importFigmaFile(urlInput.value.trim(), token);
          figmaStatus.textContent = 'Figma file loaded. Review the report, then add it to the file.';
          return result;
        } catch (e) { figmaStatus.textContent = `Figma import failed: ${e.message}`; throw e; }
      });
    }
  });
  for (const [kind, id, label] of [['sketch', 'btnSampleSketch', 'Sketch mobile flow'], ['figma', 'btnSampleFigma', 'Figma SaaS dashboard'], ['svg', 'btnSampleSvg', 'SVG illustration']]) {
    samples.push(button(label, { id, size: 'sm', onClick: () => runSafe(() => controller.importSample(kind)) }));
  }
  const handle = openDialog({
    id: 'modalImportDesign', title: 'Import a design', size: 'md',
    onClose: (reason) => { tokenInput.value = ''; if (!committed) controller.discardImport(); onClose(reason); },
    body: h('div', { class: 'df-stack' },
      h('p', { class: 'df-muted' }, 'Sketch, Adobe XD (basic layers), Figma (.fig and JSON), SVG, DTCG tokens, static React JSX/TSX (pure SVG components import as vectors) and .dforge files. Imports are added beside your work; one undo removes them.'),
      drop,
      h('div', { class: 'df-row' }, button('Import React project folder', { id: 'btnImportReactFolder', iconName: 'Folder', onClick: () => folderInput.click() }),
        h('small', { class: 'df-muted' }, 'Static source only; project scripts are never run.'), folderInput),
      h('section', { class: 'df-panel', 'aria-labelledby': 'figmaApiHeading' },
        h('h3', { id: 'figmaApiHeading', class: 'df-h5' }, 'Import a Figma cloud file'),
        h('p', { class: 'df-muted df-small' }, 'Uses the Figma REST API for files you can open. The access token is used for this request only and is never saved.'),
        h('div', { class: 'df-row df-wrap' }, field('Figma file link', urlInput), field('Personal access token', tokenInput), fetchBtn),
        figmaStatus),
      h('div', {}, h('div', { class: 'df-overline' }, 'Or try a sample'), h('div', { class: 'df-row df-wrap' }, samples)),
      resultHost),
    actions: [button('Cancel', { variant: 'ghost', onClick: () => handle.close() })]
  });
  return handle;
}

function fidelityCard(preview) {
  const good = preview.score >= 90;
  const stats = [['Pages', preview.pages, 'statImportPages'], ['Layers', preview.layers, 'statImportNodes'], ['Components', preview.components, 'statImportComponents'], ['Interactions', preview.interactions, 'statImportInteractions']];
  const line = (iconName, text, kind) => h('div', { class: 'df-row df-small' }, h('span', { class: `df-text-${kind}` }, icon(iconName, { size: 14 })), h('span', { class: 'df-muted' }, text));
  return h('div', { id: 'importFidelityCard', class: 'df-panel' },
    h('div', { class: 'df-row' }, h('strong', { class: 'df-grow' }, 'Import fidelity'),
      h('span', { id: 'importFidelityBadge', class: ['df-chip', good ? 'df-chip-success' : 'df-chip-warning'] }, `${preview.score}% ${preview.tier}`),
      h('span', { id: 'importSourceTag', class: 'df-chip df-mono' }, String(preview.format).toUpperCase())),
    h('div', { class: 'df-stat-grid' }, stats.map(([label, value, id]) => h('div', { class: 'df-stat' }, h('small', { class: 'df-muted' }, label), h('p', { id, class: 'df-stat-value' }, String(value))))),
    h('div', { id: 'importPreservedList' },
      h('strong', { class: 'df-small' }, 'Preserved'),
      preview.preserved.map(f => line('Check', f, 'success')),
      preview.warnings.length ? [h('strong', { class: 'df-small df-mt' }, 'Fallbacks'), preview.warnings.map(w => line('TriangleAlert', w, 'warning'))] : null));
}

// --------------------------------------------------------- command palette

function commandPalette({ controller, onClose }) {
  let items = [];
  let selected = 0;
  const list = h('div', { id: 'paletteResultsList', class: 'df-palette-list', role: 'listbox', 'aria-label': 'Results' });
  let handle = null;
  const run = (index) => {
    const item = items[Math.min(index, items.length - 1)];
    if (!item) return;
    handle.close();
    controller.runCommand(item.id);
  };
  const mark = () => {
    list.querySelectorAll('.palette-result-item').forEach((el, i) => { el.classList.toggle('is-active', i === selected); el.setAttribute('aria-selected', i === selected ? 'true' : 'false'); });
    input.setAttribute('aria-activedescendant', items[selected] ? `palette-item-${selected}` : '');
    list.querySelector(`[data-index="${selected}"]`)?.scrollIntoView?.({ block: 'nearest' });
  };
  const draw = () => {
    items = controller.searchCommands(input.value);
    replaceChildren(list, items.length ? items.map((item, i) => h('div', {
      id: `palette-item-${i}`, 'data-index': String(i), role: 'option', tabindex: '-1', class: 'palette-result-item df-palette-item',
      onMousemove: () => { if (selected !== i) { selected = i; mark(); } },
      onClick: () => run(i)
    }, icon(item.icon || 'ChevronRight'), h('div', { class: 'df-two-line df-grow' }, h('strong', {}, item.title), h('small', {}, item.category)),
    item.shortcut ? h('kbd', { class: 'df-kbd' }, item.shortcut) : null)) : h('p', { class: 'df-muted df-center' }, 'No matching commands.'));
    mark();
  };
  const input = h('input', {
    id: 'paletteSearchInput', class: 'df-input df-input-bare', role: 'combobox', autofocus: true, autocomplete: 'off',
    placeholder: 'Type a command, layer name, page or action…', 'aria-label': 'Search commands', 'aria-expanded': 'true', 'aria-controls': 'paletteResultsList',
    onInput: () => { selected = 0; draw(); },
    onKeydown: e => {
      if (!items.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); selected = (selected + 1) % items.length; mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); selected = (selected - 1 + items.length) % items.length; mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); run(selected); }
    }
  });
  draw();
  handle = openDialog({
    id: 'commandPaletteModal', title: 'Command palette', size: 'md', className: 'df-palette', onClose,
    body: [h('div', { class: 'df-search' }, icon('Search'), input), list,
      h('div', { class: 'df-row df-palette-hint', 'aria-hidden': 'true' }, [['↑ ↓', 'move'], ['↵', 'run'], ['esc', 'close']].map(([k, l]) => h('small', { class: 'df-muted' }, h('kbd', { class: 'df-kbd' }, k), ' ', l)))]
  });
  handle.el.closest('.df-backdrop')?.classList.add('df-backdrop-top');
  return handle;
}

// ------------------------------------------------------------------- share

const SHARE_ROLES = [
  { value: 'editor', label: 'Anyone with the link can edit' },
  { value: 'reviewer', label: 'Anyone with the link can review and comment' },
  { value: 'viewer', label: 'Anyone with the link can view' }
];

function shareDialog({ controller, onClose }) {
  let link = null;
  let token = 0;
  const linkInput = textInput({ id: 'shareLinkInput', readOnly: true, value: 'Creating a share link…', 'aria-invalid': 'false', onFocus: e => e.target.select() });
  const copy = copyButton({ id: 'btnCopyShareLink', text: () => link?.url ?? '', variant: 'primary' });
  const people = h('ul', { id: 'shareCollaboratorsList', class: 'df-list-plain df-stack-sm' });
  const fetchLink = (role) => {
    const mine = ++token;
    link = null; linkInput.value = 'Creating a share link…'; copy.refresh();
    controller.shareLink(role).then(result => { if (mine === token) setLink(result); }).catch(e => { if (mine === token) setLink({ error: e.message }); });
  };
  const setLink = (result) => {
    link = result;
    linkInput.value = result.url ?? result.error ?? '';
    linkInput.setAttribute('aria-invalid', result.error ? 'true' : 'false');
    linkInput.closest('.df-field')?.classList.toggle('has-error', Boolean(result.error));
    copy.refresh();
  };
  const drawPeople = () => {
    const list = controller.collaborators();
    replaceChildren(people, list.length ? list.map((c, i) => h('li', { class: 'df-panel df-row' },
      h('small', { class: 'df-muted' }, `#${i + 1}`), h('span', { class: 'df-dot', style: { background: c.color } }),
      h('span', { class: 'df-grow' }, `${c.name}${c.isMe ? ' (you)' : ''}`), h('span', { class: 'df-chip df-capitalize' }, c.role)))
      : h('li', { class: 'df-muted' }, 'Only you. Connect to a collaboration server to edit together.'));
  };
  drawPeople();
  const off = subscribeTopic('collaborators', drawPeople);
  fetchLink('editor');
  return openDialog({
    id: 'modalShare', title: 'Share and collaborate', size: 'md',
    onClose: (reason) => { off(); token++; onClose(reason); },
    body: h('div', { class: 'df-stack' },
      h('div', { class: 'df-row df-align-end' }, h('div', { class: 'df-grow' }, field('Share link', linkInput)), copy),
      field('Link permissions', select(SHARE_ROLES, { id: 'sharePermissionSelect', value: 'editor', onChange: e => fetchLink(e.target.value) })),
      h('div', {}, h('h3', { class: 'df-h5' }, 'People here now'), people))
  });
}

// ---------------------------------------------------------- mobile preview

function mobilePreviewDialog({ controller, onClose }) {
  let url = null;
  let live = true;
  const qr = h('div', { id: 'modalQrSvgContainer', class: 'df-qr', role: 'img', 'aria-label': 'Creating a preview session' }, h('div', { class: 'df-progress', 'aria-label': 'Creating a preview session' }));
  const urlText = h('p', { id: 'modalQrUrlText', class: 'df-muted df-mono df-small df-center df-break' });
  const copy = copyButton({ id: 'btnCopyMobilePreviewLink', text: () => url ?? '' });
  const openBtn = button('Open in new tab', { id: 'btnOpenMobilePreviewInTab', variant: 'primary', iconName: 'ArrowUpRight', disabled: true, onClick: () => url && window.open(url, '_blank', 'noopener') });
  controller.mobilePreviewUrl().then(u => {
    if (!live) return;
    url = u;
    qr.setAttribute('aria-label', `QR code for ${u}`);
    replaceChildren(qr, h('div', { class: 'df-qr-svg', html: controller.qrSvg(u) }));
    urlText.textContent = u;
    openBtn.disabled = !u; copy.refresh();
  }).catch(error => { if (live) replaceChildren(qr, alertBox('error', error.message)); });
  return openDialog({
    id: 'modalMobilePreviewQr', title: 'Mobile live preview', size: 'sm',
    onClose: (reason) => { live = false; onClose(reason); },
    body: [h('p', { class: 'df-muted' }, 'Scan with your phone\'s camera to run this prototype in your mobile browser, with touch gestures and safe-area presets.'), qr, urlText],
    actions: [copy, openBtn]
  });
}

// ------------------------------------------------------------- bulk rename

function bulkRenameDialog({ controller, dialog, onClose }) {
  const count = dialog.count ?? 0;
  const pattern = textInput({ id: 'bulkRenamePattern', value: 'Layer $n', autofocus: true, onFocus: e => e.target.select() });
  const find = textInput({ id: 'bulkRenameFind', placeholder: 'e.g. Rectangle' });
  const replace = textInput({ id: 'bulkRenameReplace', placeholder: 'e.g. Card background' });
  let handle = null;
  handle = openDialog({
    id: 'modalBulkRename', title: `Rename ${plural(count, 'layer')}`, size: 'sm', onClose,
    onSubmit: () => { controller.bulkRename(pattern.value || 'Layer $n', find.value, replace.value); handle.close(); },
    body: h('div', { class: 'df-stack' },
      field('Name pattern', pattern, { hint: '$n numbers the layers (1, 2, 3); $N pads them (01, 02).' }),
      h('div', { class: 'df-row df-wrap', 'aria-label': 'Pattern presets' }, ['Card / $n', 'Item $n', 'Row $n', 'Column $N'].map(p => h('button', { type: 'button', class: 'df-chip df-chip-outline df-chip-button', onClick: () => { pattern.value = p; pattern.focus(); } }, p))),
      field('Find in name (optional)', find), field('Replace with (optional)', replace)),
    actions: [button('Cancel', { variant: 'ghost', onClick: () => handle.close() }), button('Rename layers', { type: 'submit', variant: 'primary' })]
  });
  handle.el.id = 'formBulkRename';
  handle.el.closest('.df-backdrop')?.setAttribute('id', 'modalBulkRename');
  return handle;
}

// ------------------------------------------------------------------ linter

function linterDialog({ controller, onClose }) {
  const body = h('div');
  const bindAll = button('Bind all to tokens', { id: 'btnAutoBindAllTokens', variant: 'success', iconName: 'Check', onClick: () => { controller.bindAllLintIssues(); draw(); } });
  function draw() {
    const report = controller.lint();
    const spacing = report.issues.filter(i => i.fixType === 'gap').length;
    bindAll.disabled = !report.issues.length;
    replaceChildren(body,
      h('div', { class: 'df-row df-mb', 'aria-label': 'Summary' },
        h('span', {}, 'Drift issues: ', h('strong', { id: 'lintTotalCount' }, String(report.summary.total))),
        h('span', {}, 'Exact token matches: ', h('strong', { id: 'lintExactCount' }, String(report.summary.warnings))),
        h('span', {}, 'Off-scale spacing: ', h('strong', { id: 'lintSpacingCount' }, String(spacing)))),
      h('div', { id: 'linterIssuesList', class: 'df-stack-sm' },
        report.issues.length ? report.issues.map(issue => h('div', { class: 'df-panel df-row' },
          h('span', { class: issue.severity === 'error' ? 'df-text-error' : 'df-text-warning' }, icon(issue.severity === 'error' ? 'AlertCircle' : 'TriangleAlert')),
          h('div', { class: 'df-grow df-two-line' }, h('strong', {}, `${issue.nodeName}: ${issue.message}`), h('small', {}, `Rule: ${issue.rule}`)),
          button(`Bind to ${issue.suggestedToken.name}`, { size: 'sm', variant: 'success-outline', onClick: () => { controller.bindLintIssue(issue.id); draw(); } })))
          : alertBox('success', 'No design system drift. Every colour and spacing value uses a token.')));
  }
  draw();
  return openDialog({
    id: 'modalLinter', title: 'Design system linter', size: 'lg', onClose, body,
    actions: [button('Re-scan', { id: 'btnRecheckLinter', variant: 'ghost', iconName: 'RotateCcw', onClick: draw }), bindAll]
  });
}

// ----------------------------------------------------------- spec coverage

function specCoverageDialog({ dialog, onClose }) {
  const coverage = dialog.coverage ?? [];
  const ambiguities = dialog.ambiguities ?? [];
  return openDialog({
    id: 'modalSpecCoverage', title: 'Spec coverage and assumptions', size: 'lg', onClose,
    body: [
      h('p', { class: 'df-muted' }, 'Checks the generated layers against the requirements in your specification, and lists the assumptions made where it was unclear.'),
      h('h3', { class: 'df-h5' }, 'Requirement coverage'),
      h('div', { id: 'specCoverageList', class: 'df-stack-sm df-mb' }, coverage.length ? coverage.map(c => {
        const ok = c.status === 'covered';
        return alertBox(ok ? 'success' : 'error', h('span', { class: 'df-grow' }, c.requirement), h('small', { class: 'df-strong' }, ok ? `Covered (${c.mappedNodeName ?? 'layer'})` : 'Not generated'));
      }) : h('p', { class: 'df-muted' }, 'No requirements were listed.')),
      h('h3', { class: 'df-h5' }, 'Assumptions'),
      h('div', { id: 'specAmbiguityList', class: 'df-stack-sm' }, ambiguities.length
        ? ambiguities.map(a => alertBox('warning', h('div', { class: 'df-two-line' }, h('strong', {}, a.topic), h('small', {}, a.assumption))))
        : h('p', { class: 'df-muted' }, 'No assumptions were needed.'))
    ]
  });
}

// ------------------------------------------------------------ learn centre

function learnCenterDialog({ controller, onClose }) {
  let tab = 'videos';
  const percent = h('strong', { id: 'learnProgressPercent' });
  const bar = h('div', { id: 'learnProgressBar', class: 'df-progress-bar', role: 'progressbar', 'aria-label': 'Learning progress', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i'));
  const content = h('div');
  let handle = null;
  const draw = () => {
    const state = controller.learnState();
    percent.textContent = `${state.percentage}%`;
    bar.setAttribute('aria-valuenow', String(state.percentage));
    bar.firstChild.style.width = `${state.percentage}%`;
    const levelKind = l => (l === 'Beginner' ? 'success' : l === 'Intermediate' ? 'info' : 'warning');
    const checkbox = (cls, checked, onChange, label = null) => h('input', { type: 'checkbox', class: cls, checked, 'aria-label': label, onChange });
    replaceChildren(content,
      tab === 'videos' ? h('div', { id: 'learnViewVideos', class: 'df-stack-sm' }, state.tutorials.map(t => h('div', { class: 'df-panel df-row df-align-start' },
        icon('Play', { size: 24 }),
        h('div', { class: 'df-grow' },
          h('div', { class: 'df-row-between' }, h('h4', { class: 'df-h5' }, t.title), chip(t.duration, 'info')),
          h('small', { class: 'df-muted' }, `By ${t.creator} · ${t.feature}`),
          h('p', { class: 'df-muted df-small' }, t.topics),
          h('div', { class: 'df-row' }, h('a', { href: t.url, target: '_blank', rel: 'noopener' }, 'Watch on YouTube'),
            h('label', { class: 'df-check' }, checkbox('cb-learn-tutorial', t.watched, () => { controller.toggleTutorial(t.id); draw(); }), 'Completed'))))))
        : tab === 'exercises' ? h('div', { id: 'learnViewExercises', class: 'df-stack-sm' }, state.exercises.map(ex => h('div', { class: 'df-panel df-row' },
          h('div', { class: 'df-grow' },
            h('div', { class: 'df-row' }, chip(ex.level, levelKind(ex.level)), h('strong', {}, ex.title)),
            h('p', { class: 'df-muted df-small' }, ex.desc),
            h('div', { class: 'df-row df-wrap' }, ex.skills.map(s => chip(s)))),
          button('Load template', { size: 'sm', onClick: () => { controller.loadExercise(ex.templateAction); handle.close(); } }),
          checkbox('cb-learn-exercise', ex.done, () => { controller.toggleExercise(ex.id); draw(); }, `Mark "${ex.title}" completed`))))
          : h('div', { id: 'learnViewDocs', class: 'df-stack-sm' }, state.docs.map(d => h('div', { class: 'df-panel df-row' },
            chip(d.section, 'outline'), h('span', { class: 'df-grow' }, d.title), h('a', { href: d.url, target: '_blank', rel: 'noopener' }, 'Read docs')))));
  };
  const tabBar = tabs([
    { id: 'videos', label: 'Video courses', domId: 'learnTabBtnVideos' },
    { id: 'exercises', label: 'Practice exercises', domId: 'learnTabBtnExercises' },
    { id: 'docs', label: 'Documentation', domId: 'learnTabBtnDocs' }
  ], { value: tab, label: 'Learn sections', onChange: v => { tab = v; draw(); } });
  draw();
  handle = openDialog({
    id: 'modalLearnCenter', title: 'Learn: courses, exercises and docs', size: 'lg', className: 'df-dialog-tall', onClose,
    body: [
      h('div', { class: 'df-row df-mb' }, h('div', { class: 'df-grow' }, h('p', { class: 'df-small' }, 'Your progress: ', percent), bar),
        button('Start guided tour', { id: 'btnStartTourFromLearn', variant: 'primary', iconName: 'Play', onClick: () => { handle.close(); controller.startTour(); } })),
      tabBar.el, content
    ]
  });
  return handle;
}

// ----------------------------------------------------------- missing fonts

function missingFontsDialog({ controller, dialog, onClose }) {
  const target = dialog.targetFont?.toLowerCase();
  const choices = {};
  let busy = null;
  let scanning = false;
  let state = null;
  const content = h('div');
  const summary = h('span', { id: 'missingFontsSummaryText', class: 'df-muted df-small df-mr-auto' });
  const skip = button('Keep missing fonts', { id: 'btnSkipMissingFonts', variant: 'ghost', onClick: () => { controller.skipMissingFonts(); handle.close(); } });
  const apply = button('Replace fonts', {
    id: 'btnApplyMissingFonts', variant: 'warning',
    onClick: () => {
      const all = {};
      for (const m of state.missing) all[m.fontFamily] = choiceFor(m.fontFamily, m.suggestedReplacement);
      controller.replaceMissingFonts(all);
      handle.close();
    }
  });
  const choiceFor = (family, suggested) => choices[family] ?? suggested ?? 'Inter';
  const during = async (key, work) => { busy = key; draw(); try { await work(); } catch (e) { showToast(e.message, 'error'); } finally { busy = null; draw(); } };
  let handle = null;
  function draw() {
    state = controller.missingFonts();
    const n = state.missing.length;
    summary.textContent = n ? `${n} missing font famil${n === 1 ? 'y' : 'ies'} in ${plural(state.totalLayers, 'text layer')}` : 'Every font is installed';
    skip.disabled = !n; apply.disabled = !n;
    const access = state.systemAccess;
    const scan = busyButton(button('Load from this computer', {
      id: 'btnScanLocalFonts', iconName: 'Monitor', disabled: !n || access === 'unsupported' || scanning,
      onClick: async () => { scanning = true; draw(); try { await controller.loadFontsFromSystem(state.missing.map(m => m.fontFamily)); } finally { scanning = false; draw(); } }
    }));
    if (scanning) scan.setBusy(true);
    const row = (m) => {
      const suggested = m.suggestedReplacement || 'Inter';
      const fileInput = h('input', { type: 'file', hidden: true, multiple: true, accept: '.ttf,.otf,.woff,.woff2', 'data-font-file-for': m.fontFamily, 'aria-label': `Font files for ${m.fontFamily}`,
        onChange: e => { const files = Array.from(e.target.files || []); e.target.value = ''; if (files.length) during(`f:${m.fontFamily}`, () => controller.loadFontFiles(m.fontFamily, files)); } });
      const groups = [
        ['Recommended', [suggested]],
        ['Installed fonts', state.systemFonts.filter(f => f !== suggested)],
        ['Web fonts', state.webFonts.filter(f => f !== suggested && !state.systemFonts.includes(f))]
      ];
      const current = choiceFor(m.fontFamily, suggested);
      const sel = h('select', { class: 'df-input df-select', 'aria-label': `Replacement for ${m.fontFamily}`, 'data-missing-font': m.fontFamily, onChange: e => { choices[m.fontFamily] = e.target.value; } },
        groups.filter(([, list]) => list.length).map(([label, list]) => h('optgroup', { label }, list.map(f => h('option', { value: f, selected: f === current }, f)))));
      return h('tr', { class: target === m.fontFamily.toLowerCase() ? 'is-selected' : null },
        h('td', {}, h('div', { class: 'df-row' }, chip('Missing', 'warning'), h('strong', {}, m.fontFamily)), m.isSkipped ? h('small', { class: 'df-muted' }, 'Kept as is') : null),
        h('td', {}, plural(m.count, 'layer')),
        h('td', {}, h('div', { class: 'df-row df-wrap' },
          button('Google Fonts', { size: 'sm', 'data-load-google': m.fontFamily, disabled: Boolean(busy), onClick: () => during(`g:${m.fontFamily}`, () => controller.loadFontFromGoogle(m.fontFamily)) }),
          button('Font file…', { size: 'sm', disabled: Boolean(busy), onClick: () => fileInput.click() }),
          fileInput)),
        h('td', {}, sel));
    };
    replaceChildren(content,
      n ? alertBox('warning', 'Some fonts in this document are not available, so their text is drawn in a fallback font. Load each font from this computer, Google Fonts or a font file, or choose a replacement.') : null,
      h('div', { class: 'df-row df-wrap df-mb' }, scan,
        h('small', { id: 'systemFontsScanStatus', class: 'df-muted df-grow' },
          access === 'unsupported' ? 'This browser cannot read installed fonts. Use Chrome or Edge, or load a font file.'
            : access === 'denied' ? 'Font access is blocked for this site. Allow it in the browser\'s site settings, or load a font file.'
              : access === 'granted' ? 'Installed fonts load automatically when a document needs them.'
                : 'The browser asks once for permission to use your installed fonts.')),
      h('table', { class: 'df-table', 'aria-label': 'Missing fonts' },
        h('thead', {}, h('tr', {}, h('th', { style: 'width:26%' }, 'Missing font'), h('th', { style: 'width:12%' }, 'Used in'), h('th', { style: 'width:30%' }, 'Load font'), h('th', {}, 'Or replace with'))),
        h('tbody', { id: 'missingFontsTableBody' }, n ? state.missing.map(row)
          : h('tr', {}, h('td', { colspan: 4, class: 'df-center' }, h('strong', { class: 'df-text-success' }, 'All fonts are available'), h('br'), h('small', { class: 'df-muted' }, 'No missing fonts in this document.'))))));
  }
  draw();
  handle = openDialog({ id: 'modalMissingFonts', title: 'Missing fonts', size: 'lg', onClose, body: content, actions: [summary, skip, apply] });
  return handle;
}
