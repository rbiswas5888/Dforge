/**
 * Design inspector (right panel › Design), drawn synchronously into
 * #inspectorProperties. Re-renders when the app calls refreshInspector()
 * (topic 'inspector'); reads and writes everything through the controller
 * (src/ui/inspector_controller.js).
 *
 * Inputs commit on Enter or blur and Escape restores the value. A re-render
 * while an input is being edited keeps its draft, caret and focus, so engine
 * updates never overwrite typing.
 */
import { h, replaceChildren, icon } from './dom.js';
import { subscribeTopic, notifyUI } from './store.js';

export const INSPECTOR_TOPIC = 'inspector';

// ---------------------------------------------------------------- primitives

/** Extra sections registered by feature modules: (ctx) => Node | null, by slot. */
const extraSections = new Map();

/**
 * Register a vanilla inspector section. `slot` is where it is drawn:
 * 'after-layout' | 'after-effects' | 'after-typography' | 'end'.
 * `render(ctx)` gets { ctrl, state, node, ui } and returns a Node or null.
 */
export function registerInspectorSection(slot, id, render) {
  if (!extraSections.has(slot)) extraSections.set(slot, new Map());
  extraSections.get(slot).set(id, render);
  return () => extraSections.get(slot)?.delete(id);
}

export function section(title, { label = null, actions = null, id = null, dataSection = null } = {}, ...children) {
  return h('section', { id, class: 'df-inspector-section', 'data-section': dataSection, 'aria-label': label ?? (typeof title === 'string' ? title : null) },
    h('header', { class: 'df-insp-head' }, h('h3', { class: 'df-insp-title' }, title), actions ? h('div', { class: 'df-insp-actions' }, actions) : null),
    children);
}

export const row = (...children) => h('div', { class: 'df-insp-row' }, children);
export const hint = (text) => h('p', { class: 'df-insp-hint' }, text);

/** A label you can drag sideways to change a number (Shift = ×10). */
export function scrubLabel(text, { onScrub = null, id = null } = {}) {
  const el = h('span', { id, class: ['df-insp-label', onScrub ? 'is-scrub' : ''], 'aria-hidden': 'true' }, text);
  if (onScrub) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      let lastX = e.clientX;
      document.body.style.cursor = 'ew-resize';
      const move = (ev) => { const d = ev.clientX - lastX; lastX = ev.clientX; if (d) onScrub(d * (ev.shiftKey ? 10 : 1)); };
      const up = () => { document.body.style.cursor = ''; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }
  return el;
}

/** Text input that commits on Enter or blur; Escape restores the current value. */
export function commitInput({ value, onCommit, id = null, label, type = 'text', placeholder = null, className = null, multiline = false, rows = 3, mono = false, onInput = null }) {
  const original = String(value ?? '');
  const el = h(multiline ? 'textarea' : 'input', {
    id, class: ['df-insp-input', className, mono ? 'df-mono' : ''], 'aria-label': label, placeholder,
    type: multiline ? null : type, rows: multiline ? rows : null, spellcheck: 'false', 'data-ikey': id || `${className || ''}|${label}`
  });
  el.value = original;
  el.dataset.original = original;
  let committing = false;
  const commit = () => {
    if (committing) return;
    const next = el.value;
    if (next === el.dataset.original) return;
    committing = true;
    el.dataset.original = next;
    try { onCommit(next); } finally { committing = false; }
  };
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { el.value = el.dataset.original; }
    e.stopPropagation(); // keep canvas shortcuts out of typing
  });
  el.addEventListener('blur', commit);
  if (onInput) el.addEventListener('input', () => onInput(el.value));
  return el;
}

export function propField(children, { title = null, className = null } = {}) {
  return h('div', { class: ['df-insp-field', className], title }, children);
}

/** Labelled numeric/text field: scrub label + input in one bordered box. */
export function labeledInput({ label, ariaLabel, onScrub = null, labelId = null, fieldTitle = null, className = null, fieldClass = null, ...input }) {
  return propField([scrubLabel(label, { onScrub, id: labelId }), commitInput({ label: ariaLabel, className, ...input })], { title: fieldTitle, className: fieldClass });
}

/** Native <select>. `options` [{value,label}] or `groups` [{label, options}]. */
export function propSelect({ value, onChange, options = null, groups = null, id = null, label, className = null, prefix = null, fieldClass = null }) {
  const opt = (o) => h('option', { value: o.value, selected: String(o.value) === String(value) }, o.label);
  const sel = h('select', { id, class: ['df-insp-select', className], 'aria-label': label, onChange: e => onChange(e.target.value) },
    options ? options.map(opt) : null,
    groups ? groups.filter(g => g.options.length).map(g => h('optgroup', { label: g.label }, g.options.map(opt))) : null);
  sel.value = String(value ?? '');
  return propField([prefix ? scrubLabel(prefix) : null, sel], { className: ['df-insp-field-select', fieldClass].filter(Boolean).join(' ') });
}

export function iconAction({ iconName, label, onClick = null, selected = false, disabled = false, id = null, className = null, size = 14 }) {
  return h('button', {
    type: 'button', id, class: ['df-insp-icon-btn', className, selected ? 'is-active' : ''], 'aria-label': label, title: label,
    'aria-pressed': selected ? 'true' : null, disabled, onClick
  }, icon(iconName, { size }));
}

export function actionButton(label, { iconName = null, onClick = null, id = null, className = null, title = null, primary = false, full = false, pressed = null, disabled = false } = {}) {
  return h('button', {
    type: 'button', id, title, disabled, class: ['df-insp-btn', className, primary ? 'is-primary' : '', full ? 'is-full' : '', pressed ? 'is-active' : ''],
    'aria-pressed': pressed === null ? null : pressed ? 'true' : 'false', onClick
  }, iconName ? icon(iconName, { size: 14 }) : null, h('span', {}, label));
}

/** Colour swatch button; `background` may be any CSS background. */
export function swatch({ background, label, onPick = null, id = null, size = 20, className = null }) {
  const el = h('button', { type: 'button', id, class: ['df-insp-swatch', className], 'aria-label': label, title: label, disabled: !onPick, onClick: e => onPick?.(e.currentTarget) });
  el.style.background = background;
  el.style.width = el.style.height = `${size}px`;
  return el;
}

/** Exclusive segmented control. */
export function segmented({ value, options, onChange, label }) {
  return h('div', { class: 'df-insp-seg', role: 'group', 'aria-label': label },
    options.map(o => h('button', {
      type: 'button', id: o.id ?? null, title: o.title ?? o.label, class: ['df-insp-seg-btn', o.value === value ? 'is-active' : ''],
      'aria-pressed': o.value === value ? 'true' : 'false', onClick: () => { if (o.value !== value) onChange(o.value); }
    }, o.icon ? icon(o.icon, { size: 14 }) : null, o.hideLabel ? null : h('span', {}, o.label))));
}

export function tokenChip(text, { title = null, color = null } = {}) {
  return h('span', { class: 'df-insp-token', title }, color ? h('i', { style: { background: color } }) : null, text);
}

export function checkbox(labelText, { checked, onChange, id = null }) {
  return h('label', { class: 'df-insp-check' }, h('input', { type: 'checkbox', id, checked, onChange: e => onChange(e.target.checked) }), h('span', {}, labelText));
}

function dotGrid({ id, label, cells }) {
  return h('div', { id, class: 'df-insp-dotgrid', role: 'group', 'aria-label': label },
    cells.map(c => h('button', { type: 'button', class: ['df-insp-dot', c.active ? 'is-active' : ''], 'aria-label': c.label, title: c.label, 'aria-pressed': c.active ? 'true' : 'false', onClick: c.onClick, ...(c.data || {}) }, h('i'))));
}

/** Collapsible drawer state per (layer, key), cleared when the selection changes. */
const drawers = new Map();
let drawerNodeId = null;
const drawerOpen = (key, fallback) => (drawers.has(key) ? drawers.get(key) : fallback);
const toggleDrawer = (key, fallback) => { drawers.set(key, !drawerOpen(key, fallback)); notifyUI(INSPECTOR_TOPIC); };
/** Local UI state for the canvas panel / device picker (not part of the document). */
const local = { device: 'iphone-16', orientation: null, query: '', customW: '360', customH: '640' };

export const clone = v => JSON.parse(JSON.stringify(v ?? null));
const pct = v => Math.round((v ?? 1) * 100);
const toUnit = v => Math.max(0, Math.min(100, parseFloat(v) || 100)) / 100;

// ---------------------------------------------------------------- mount

let mounted = null;

export function mountInspector(host, controller) {
  if (mounted && mounted.host === host && mounted.el.isConnected) { mounted.ctrl = controller; mounted.render(); return mounted; }
  mounted?.unmount();
  const el = h('div', { class: 'df-inspector' });
  host.replaceChildren(el);
  const self = { host, el, container: el, ctrl: controller, revision: 0 };
  self.render = () => {
    self.revision++;
    const focus = captureFocus(el);
    let state;
    try { state = self.ctrl.state(); } catch (error) { console.error('Inspector state failed', error); return; }
    el.dataset.revision = String(self.revision);
    replaceChildren(el, renderBody(self.ctrl, state));
    restoreFocus(el, focus);
  };
  const off = subscribeTopic(INSPECTOR_TOPIC, self.render);
  self.unmount = () => { off(); el.remove(); mounted = null; };
  self.render();
  mounted = self;
  return self;
}

/** Re-render the inspector now (after the document or selection changed). */
export function refreshInspector() { notifyUI(INSPECTOR_TOPIC); }

function captureFocus(root) {
  const a = document.activeElement;
  if (!a || !root.contains(a)) return null;
  const key = a.dataset?.ikey || (a.id ? `#${a.id}` : null);
  if (!key) return null;
  const dirty = 'value' in a && a.dataset.original !== undefined && a.value !== a.dataset.original;
  return { key, value: dirty ? a.value : null, start: a.selectionStart ?? null, end: a.selectionEnd ?? null };
}

function restoreFocus(root, focus) {
  if (!focus) return;
  const el = focus.key.startsWith('#') ? root.querySelector(focus.key) : [...root.querySelectorAll('[data-ikey]')].find(n => n.dataset.ikey === focus.key);
  if (!el) return;
  if (focus.value !== null) el.value = focus.value;
  el.focus({ preventScroll: true });
  try { if (focus.start !== null) el.setSelectionRange(focus.start, focus.end); } catch { /* not a text input */ }
}

function renderBody(ctrl, state) {
  const title = t => state.sectionNames?.[t] ?? t;
  const node = state.node;
  if (state.devicePicker?.open) return devicePicker(ctrl, state);
  if (state.selection.length === 0 && state.canvas) return canvasPanel(ctrl, state);
  if (!node) return null;
  if (drawerNodeId !== node.id) { drawers.clear(); drawerNodeId = node.id; }
  const ctx = { ctrl, state, node, title };
  const extras = (slot) => [...(extraSections.get(slot)?.values() || [])].map(render => {
    try { return render(ctx); } catch (error) { console.error(`Inspector section in ${slot} failed`, error); return null; }
  });
  const slot = (name) => {
    const host = h('div', { 'data-inspector-slot': name, class: 'df-insp-slot' });
    try { ctrl.renderExtensions(name, host); } catch (error) { console.error(`Inspector slot ${name} failed`, error); }
    return host;
  };
  return h('div', { 'data-node-id': node.id },
    alignBar(ctrl),
    booleanSections(ctx),
    componentSections(ctx),
    frameDeviceSection(ctrl, state),
    transformSection(ctx),
    autoLayoutSection(ctx),
    gridCellSection(ctx),
    extras('after-layout'),
    appearanceSection(ctx),
    fillsSection(ctx),
    strokesSection(ctx),
    effectsSection(ctx),
    extras('after-effects'),
    state.selection.length === 1 ? slot('after-effects') : null,
    layoutGridSection(ctx),
    typographySection(ctx),
    extras('after-typography'),
    imageSection(ctx),
    selectionColorsSection(ctx),
    extras('end'),
    exportSection(ctrl));
}

// ---------------------------------------------------------------- geometry

const ALIGN_TOOLS = [
  ['inspAlignLeft', 'AlignObjLeft', 'Align left (⌥A)', 'left'],
  ['inspAlignHCenter', 'AlignObjHCenter', 'Align horizontal centers (⌥H)', 'center'],
  ['inspAlignRight', 'AlignObjRight', 'Align right (⌥D)', 'right'],
  ['inspAlignTop', 'AlignObjTop', 'Align top (⌥W)', 'top'],
  ['inspAlignVCenter', 'AlignObjVCenter', 'Align vertical centers (⌥V)', 'middle'],
  ['inspAlignBottom', 'AlignObjBottom', 'Align bottom (⌥S)', 'bottom']
];

function alignBar(ctrl) {
  return h('div', { class: 'df-insp-alignbar', role: 'toolbar', 'aria-label': 'Align and distribute' },
    ALIGN_TOOLS.map(([id, iconName, label, a]) => iconAction({ id, iconName, label, onClick: () => ctrl.align(a) })),
    h('span', { class: 'df-insp-sep', 'aria-hidden': 'true' }),
    iconAction({ id: 'inspDistH', iconName: 'DistributeH', label: 'Distribute horizontal spacing', onClick: () => ctrl.distribute('horizontal') }),
    iconAction({ id: 'inspDistV', iconName: 'DistributeV', label: 'Distribute vertical spacing', onClick: () => ctrl.distribute('vertical') }));
}

const BOOLEAN_OPS = [
  { op: 'union', id: 'btnInspBoolUnion', label: 'Union', title: 'Union selection (⌥⌘U)' },
  { op: 'subtract', id: 'btnInspBoolSubtract', label: 'Subtract', title: 'Subtract selection (⌥⌘S)' },
  { op: 'intersect', id: 'btnInspBoolIntersect', label: 'Intersect', title: 'Intersect selection (⌥⌘I)' },
  { op: 'exclude', id: 'btnInspBoolExclude', label: 'Exclude', title: 'Exclude selection (⌥⌘X)' }
];

function booleanSections({ ctrl, state, node }) {
  return [
    state.selection.length >= 2 ? section('Boolean operations', {},
      h('div', { class: 'df-insp-grid-4' }, BOOLEAN_OPS.map(b => actionButton(b.label, { id: b.id, title: b.title, onClick: () => ctrl.boolean(b.op) })))) : null,
    state.selection.length === 1 && node.type === 'boolean_group' ? section('Boolean operation', {},
      row(propSelect({ id: 'propBooleanGroupOp', label: 'Boolean operation', value: node.booleanOperation || 'union', onChange: v => ctrl.setBooleanOperation(v), options: BOOLEAN_OPS.map(b => ({ value: b.op, label: `${b.label} selection` })) })),
      actionButton('Flatten selection (⌘E)', { id: 'btnInspFlatten', title: 'Flatten into a single vector (⌘E)', full: true, onClick: () => ctrl.flatten() })) : null
  ];
}

function componentSections({ ctrl, state }) {
  const model = state.component;
  const c = state.constraints;
  const titled = (iconName, text) => h('span', { class: 'df-row-tight' }, icon(iconName, { size: 13 }), text);
  return [
    model?.kind === 'combine' ? section('Components', {}, actionButton('Combine as variants', { id: 'btnCombineVariants', full: true, onClick: () => ctrl.component.combineVariants() })) : null,
    model?.kind === 'main' ? section(titled('Component', 'Main component'), { label: 'Main component' },
      model.variantName ? row(propField([scrubLabel('Variant'), commitInput({ id: 'propVariantName', label: 'Variant name', value: model.variantName, onCommit: v => ctrl.component.renameVariant(v) })])) : null,
      actionButton('Create instance', { id: 'btnCreateInstance', full: true, onClick: () => ctrl.component.createInstance() })) : null,
    model?.kind === 'instance' ? section(titled('Component', 'Instance'), { label: 'Instance' },
      h('p', { class: 'df-insp-hint' }, model.mainId ? ['Of ', h('strong', {}, model.mainName)] : 'Legacy instance (not linked to a main component)'),
      model.variants.length > 1 ? row(propSelect({ id: 'propSwapVariant', label: 'Variant', prefix: 'Variant', value: model.mainId ?? '', onChange: v => ctrl.component.swapVariant(v), options: model.variants.map(v => ({ value: v.id, label: v.name })) })) : null,
      h('div', { class: 'df-insp-wrap' },
        model.mainId ? actionButton('Go to main', { id: 'btnGoToMain', onClick: () => ctrl.component.goToMain() }) : null,
        model.mainId ? actionButton('Reset overrides', { id: 'btnResetInstance', onClick: () => ctrl.component.resetInstance() }) : null,
        actionButton('Detach instance', { id: 'btnDetachInstance', onClick: () => ctrl.component.detachInstance() }))) : null,
    slotSection(ctrl, state.slot, titled),
    c ? section('Constraints', {}, row(
      propSelect({ id: 'propConstraintH', label: 'Horizontal constraint', prefix: '↔', value: c.horizontal, onChange: v => ctrl.setConstraint('horizontal', v), options: c.hOptions.map(([value, label]) => ({ value, label })) }),
      propSelect({ id: 'propConstraintV', label: 'Vertical constraint', prefix: '↕', value: c.vertical, onChange: v => ctrl.setConstraint('vertical', v), options: c.vOptions.map(([value, label]) => ({ value, label })) }))) : null
  ];
}

/**
 * Slots. On the main component: the slot's rules (min/max layers, preferred
 * components, strict, fill). In an instance: its content and an Insert menu.
 */
function slotSection(ctrl, model, titled) {
  if (!model) return null;
  const sc = ctrl.component;
  const issues = check => (check?.issues || []).map(i => h('p', { class: ['df-insp-hint', i.level === 'error' ? 'df-text-error' : i.level === 'warning' ? 'df-text-warning' : ''], 'data-slot-issue': i.level }, i.message));
  if (model.kind === 'candidate') {
    return section(titled('Slot', 'Slot'), { label: 'Slot' },
      hint(model.wrap ? 'Wrap these layers in a slot so instances can add, reorder and remove content without detaching.' : 'Make this frame a slot so instances can change what goes inside it without detaching.'),
      actionButton(model.wrap ? 'Wrap in new slot (⇧⌘S)' : 'Convert to slot (⇧⌘S)', { id: model.wrap ? 'btnWrapInSlot' : 'btnConvertToSlot', iconName: 'Plus', full: true, onClick: () => sc.convertToSlot() }));
  }
  if (model.kind === 'list') {
    return section(titled('Slot', 'Slots'), { label: 'Slots' },
      ...model.slots.map(sl => h('button', { type: 'button', class: 'df-insp-btn is-full', 'data-slot-id': sl.id, onClick: () => sc.selectLayer(sl.id) },
        h('span', {}, `${sl.name} · ${sl.count}${sl.maxItems != null ? `/${sl.maxItems}` : ''} layer${sl.count === 1 ? '' : 's'}`),
        sl.issues.length ? icon(sl.ok ? 'TriangleAlert' : 'CircleAlert', { size: 13 }) : null)));
  }
  const slot = model.slot;
  if (model.kind === 'content') {
    return section(titled('Slot', `Slot · ${slot.name}`), { label: 'Slot content' },
      hint(`${model.check.count} layer${model.check.count === 1 ? '' : 's'}${slot.maxItems != null ? ` of ${slot.maxItems} max` : ''}${slot.minItems ? `, ${slot.minItems} min` : ''}. Add, reorder or delete layers here without detaching.`),
      model.insertable.length ? row(propSelect({ id: 'propSlotInsert', label: 'Insert a component into the slot', prefix: '+', value: '',
        options: [{ value: '', label: 'Insert component…' }, ...model.insertable.map(c => ({ value: c.mainNodeId, label: model.preferred.includes(c.componentId) ? `★ ${c.name}` : c.name }))],
        onChange: v => sc.insertIntoSlot(v) })) : null,
      ...issues(model.check));
  }
  // Rules, on the main component.
  const preferred = new Set(slot.preferred);
  const togglePreferred = (id, on) => { const next = new Set(preferred); if (on) next.add(id); else next.delete(id); sc.updateSlot({ preferred: [...next] }); };
  return section(titled('Slot', 'Slot'), { label: 'Slot', actions: iconAction({ id: 'btnRemoveSlot', iconName: 'Minus', label: 'Remove slot (keeps the frame)', onClick: () => sc.removeSlot() }) },
    row(labeledInput({ label: 'Name', ariaLabel: 'Slot name', id: 'propSlotName', value: slot.name, onCommit: v => sc.updateSlot({ name: String(v).trim() || 'Slot' }) })),
    row(
      labeledInput({ label: 'Min', ariaLabel: 'Minimum layers', id: 'propSlotMin', value: slot.minItems, onCommit: v => sc.updateSlot({ minItems: Math.max(0, Math.round(ctrl.evalExpr(v, 0))) }) }),
      labeledInput({ label: 'Max', ariaLabel: 'Maximum layers (empty for no limit)', id: 'propSlotMax', value: slot.maxItems ?? '', onCommit: v => sc.updateSlot({ maxItems: String(v).trim() ? Math.max(1, Math.round(ctrl.evalExpr(v, 1))) : null }) })),
    model.components.length ? h('div', { class: 'df-insp-col', role: 'group', 'aria-label': 'Preferred components' },
      h('small', { class: 'df-insp-hint' }, 'Preferred components'),
      ...model.components.map(c => checkbox(c.name, { id: `propSlotPreferred-${c.componentId}`, checked: preferred.has(c.componentId), onChange: v => togglePreferred(c.componentId, v) }))) : hint('Create other components to offer them as preferred content.'),
    checkbox('Only allow preferred components', { id: 'propSlotStrict', checked: slot.strictPreferred, onChange: v => sc.updateSlot({ strictPreferred: v }) }),
    checkbox('Content fills the slot width', { id: 'propSlotFill', checked: slot.fillChildren, onChange: v => sc.updateSlot({ fillChildren: v }) }),
    ...issues(model.check));
}

const PIVOTS = [
  [0, 0, 'Top left'], [0.5, 0, 'Top center'], [1, 0, 'Top right'],
  [0, 0.5, 'Center left'], [0.5, 0.5, 'Center'], [1, 0.5, 'Center right'],
  [0, 1, 'Bottom left'], [0.5, 1, 'Bottom center'], [1, 1, 'Bottom right']
];

function transformSection({ ctrl, state, node, title }) {
  const t = node.transform || { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
  const radius = node.style?.cornerRadius ?? 0;
  const quad = typeof radius === 'object' && radius !== null;
  const [tl, tr, br, bl] = quad ? [radius.topLeft || 0, radius.topRight || 0, radius.bottomRight || 0, radius.bottomLeft || 0] : [radius, radius, radius, radius];
  const px = t.pivot?.x ?? 0.5;
  const py = t.pivot?.y ?? 0.5;
  const { aspectLocked, independentRadius } = state.flags;
  const componentish = node.type === 'instance' || node.type === 'component' || Boolean(node.componentId);
  const size = (axis, value, label, scrub) => {
    const other = axis === 'width' ? 'height' : 'width';
    const next = Math.max(10, value);
    const patch = { transform: { [axis]: next } };
    if (aspectLocked && t[axis] > 0) patch.transform[other] = Math.max(10, Math.round(next * (t[other] / t[axis])));
    if (scrub) ctrl.update(patch, label); else ctrl.resize(patch, label);
  };
  const setQuad = (corner, v) => ctrl.update({ style: { cornerRadius: { topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl, [corner]: Math.max(0, ctrl.evalExpr(v, 0)) } } }, 'Change Corner Radii');
  return section(title('Transform'), { label: 'Transform', actions: h('small', { class: 'df-insp-type' }, node.type) },
    componentish ? h('div', { class: 'df-insp-wrap' },
      actionButton('+ Variable', { id: 'btnOpenAddVariableModal', title: 'Add a variable to the component', onClick: () => ctrl.openComponentModal('add-variable') }),
      actionButton('Replace', { id: 'btnOpenReplaceComponentModal', iconName: 'ArrowLeftRight', title: 'Replace component', onClick: () => ctrl.openComponentModal('replace') }),
      actionButton('Audit', { id: 'btnOpenAuditComponentModal', title: 'Audit variables and compatibility', onClick: () => ctrl.openComponentModal('audit') })) : null,
    row(
      labeledInput({ label: 'X', ariaLabel: 'X position', labelId: 'lblX', id: 'propX', value: Math.round(t.x), onScrub: d => ctrl.update({ transform: { x: t.x + d } }, 'Scrub X'), onCommit: v => ctrl.update({ transform: { x: ctrl.evalExpr(v, t.x) } }, 'Change X') }),
      labeledInput({ label: 'Y', ariaLabel: 'Y position', labelId: 'lblY', id: 'propY', value: Math.round(t.y), onScrub: d => ctrl.update({ transform: { y: t.y + d } }, 'Scrub Y'), onCommit: v => ctrl.update({ transform: { y: ctrl.evalExpr(v, t.y) } }, 'Change Y') })),
    row(
      labeledInput({ label: 'W', ariaLabel: 'Width', labelId: 'lblW', id: 'propW', value: Math.round(t.width), onScrub: d => size('width', t.width + d, 'Scrub Width', true), onCommit: v => size('width', ctrl.evalExpr(v, t.width), 'Change Width') }),
      iconAction({ id: 'btnLockAspectRatio', iconName: aspectLocked ? 'LockKeyhole' : 'LockOpen', label: 'Constrain proportions', selected: aspectLocked, onClick: () => ctrl.toggleFlag('aspectLocked') }),
      labeledInput({ label: 'H', ariaLabel: 'Height', labelId: 'lblH', id: 'propH', value: Math.round(t.height), onScrub: d => size('height', t.height + d, 'Scrub Height', true), onCommit: v => size('height', ctrl.evalExpr(v, t.height), 'Change Height') })),
    row(
      labeledInput({ label: '∠', ariaLabel: 'Rotation', labelId: 'lblRotation', id: 'propRotation', value: t.rotation || 0, onScrub: d => ctrl.update({ transform: { rotation: (t.rotation || 0) + d } }, 'Scrub Rotation'), onCommit: v => ctrl.update({ transform: { rotation: ctrl.evalExpr(v, t.rotation || 0) } }, 'Change Rotation') }),
      labeledInput({ label: 'Corner', ariaLabel: 'Corner radius', labelId: 'lblRadius', id: 'propRadius', value: tl, onScrub: d => ctrl.update({ style: { cornerRadius: Math.max(0, tl + d) } }, 'Scrub Radius'), onCommit: v => ctrl.update({ style: { cornerRadius: Math.max(0, ctrl.evalExpr(v, 0)) } }, 'Change Radius') }),
      iconAction({ id: 'btnToggleRadiusQuad', iconName: 'CornerRadius', label: 'Independent corners', selected: independentRadius, onClick: () => ctrl.toggleFlag('independentRadius') })),
    independentRadius ? row(
      labeledInput({ label: 'TL', ariaLabel: 'Top left radius', id: 'propRadTL', value: tl, onCommit: v => setQuad('topLeft', v) }),
      labeledInput({ label: 'TR', ariaLabel: 'Top right radius', id: 'propRadTR', value: tr, onCommit: v => setQuad('topRight', v) }),
      labeledInput({ label: 'BR', ariaLabel: 'Bottom right radius', id: 'propRadBR', value: br, onCommit: v => setQuad('bottomRight', v) }),
      labeledInput({ label: 'BL', ariaLabel: 'Bottom left radius', id: 'propRadBL', value: bl, onCommit: v => setQuad('bottomLeft', v) })) : null,
    h('div', { class: 'df-insp-row df-insp-between' },
      h('div', { class: 'df-row-tight' },
        dotGrid({ id: 'pivotMatrix', label: 'Transform reference point', cells: PIVOTS.map(([x, y, label]) => ({ label, active: px === x && py === y, data: { 'data-pivot': `${x},${y}` }, onClick: () => ctrl.update({ transform: { pivot: { x, y } } }, 'Change Pivot Reference') })) }),
        h('small', { class: 'df-insp-hint' }, 'Pivot: ', h('strong', {}, px === 0.5 && py === 0.5 ? 'Center' : `${Math.round(px * 100)}%, ${Math.round(py * 100)}%`))),
      actionButton('Reset', { id: 'btnResetPivot', title: 'Reset pivot to center', onClick: () => ctrl.update({ transform: { pivot: { x: 0.5, y: 0.5 } } }, 'Reset Pivot Reference') })),
    row(
      actionButton('Flip horizontal', { id: 'btnFlipH', iconName: 'FlipH', full: true, onClick: () => ctrl.update({ transform: { scaleX: (t.scaleX || 1) * -1 } }, 'Flip Horizontal') }),
      actionButton('Flip vertical', { id: 'btnFlipV', iconName: 'ArrowUpDown', full: true, onClick: () => ctrl.update({ transform: { scaleY: (t.scaleY || 1) * -1 } }, 'Flip Vertical') })));
}

const ALIGN_CELLS = [
  ['start', 'flex-start', 'Top left'], ['start', 'center', 'Top center'], ['start', 'flex-end', 'Top right'],
  ['center', 'flex-start', 'Center left'], ['center', 'center', 'Center'], ['center', 'flex-end', 'Center right'],
  ['end', 'flex-start', 'Bottom left'], ['end', 'center', 'Bottom center'], ['end', 'flex-end', 'Bottom right']
];
const SIZING = axis => [{ value: 'fixed', label: `Fixed ${axis}` }, { value: 'hug', label: 'Hug contents' }, { value: 'fill', label: 'Fill container' }];
const LAYOUT_LABEL = { wrap: 'Set Wrap Layout', 'stack-vertical': 'Set Vertical Stack', 'stack-horizontal': 'Set Horizontal Stack', grid: 'Set Grid Layout' };

function autoLayoutSection(ctx) {
  const { ctrl, state, node, title } = ctx;
  const l = node.layout || {};
  const on = Boolean(l.mode && l.mode !== 'none');
  const p = [l.paddingTop || 0, l.paddingRight || 0, l.paddingBottom || 0, l.paddingLeft || 0];
  const pad = (top, right, bottom, left, label) => ctrl.update({ layout: { paddingTop: top, paddingRight: right, paddingBottom: bottom, paddingLeft: left } }, label);
  const setSide = (i, v) => { const next = [...p]; next[i] = Math.max(0, ctrl.evalExpr(v, 0)); pad(...next, 'Change Quad Padding'); };
  const spaceBetween = l.justifyContent === 'space-between';
  const isGrid = l.mode === 'grid';
  const legacyWrap = l.mode === 'wrap';
  const direction = legacyWrap ? 'stack-horizontal' : l.mode;
  const wrapping = legacyWrap || (!isGrid && l.wrap === 'wrap');
  const toggle = iconAction({ id: 'btnToggleAutoLayout', iconName: on ? 'Minus' : 'Plus', label: on ? 'Remove auto layout' : 'Add auto layout (⇧A)', onClick: () => ctrl.setAutoLayout(!on) });
  if (!on) return section(title('Auto Layout'), { label: 'Auto layout', actions: toggle }, actionButton('Add auto layout (⇧A)', { id: 'btnInspAddAutoLayoutPrompt', iconName: 'Plus', onClick: () => ctrl.setAutoLayout(true) }));
  return section(title('Auto Layout'), { label: 'Auto layout', actions: toggle },
    row(segmented({
      label: 'Direction', value: direction, onChange: mode => ctrl.update({ layout: mode === 'grid' ? { mode } : { mode, wrap: wrapping ? 'wrap' : 'no_wrap' } }, LAYOUT_LABEL[mode] || 'Change Layout'),
      options: [
        { value: 'stack-vertical', label: 'Vertical', icon: 'DirectionDown', id: 'btnDirVertical', title: 'Vertical stack (column)' },
        { value: 'stack-horizontal', label: 'Horizontal', icon: 'DirectionRight', id: 'btnDirHorizontal', title: 'Horizontal stack (row)' },
        { value: 'grid', label: 'Grid', icon: 'Grid3x3', id: 'btnDirGrid', title: 'Grid (rows and columns)' }
      ]
    }),
    isGrid ? null : actionButton('Wrap', { id: 'btnDirWrap', iconName: 'WrapItems', title: direction === 'stack-vertical' ? 'Vertical wrap: start a new column when items reach the bottom' : 'Wrap: start a new row when items reach the edge', pressed: wrapping,
      onClick: () => ctrl.update({ layout: { mode: direction, wrap: wrapping ? 'no_wrap' : 'wrap' } }, wrapping ? 'Turn Off Wrap' : 'Turn On Wrap') })),
    wrapping ? row(labeledInput({ label: direction === 'stack-vertical' ? 'Col gap' : 'Row gap', ariaLabel: 'Gap between wrapped lines', id: 'propWrapLineGap', value: l.rowGap ?? l.gap ?? 0,
      onCommit: v => ctrl.update({ layout: { rowGap: Math.max(0, ctrl.evalExpr(v, 0)) } }, 'Change Wrap Line Gap') })) : null,
    row(
      propSelect({ id: 'propSizingH', label: 'Horizontal sizing', prefix: 'H', value: l.sizingHorizontal || 'fixed', options: SIZING('width'), onChange: v => ctrl.update({ layout: { sizingHorizontal: v } }, 'Change H Sizing') }),
      propSelect({ id: 'propSizingV', label: 'Vertical sizing', prefix: 'V', value: l.sizingVertical || 'fixed', options: SIZING('height'), onChange: v => ctrl.update({ layout: { sizingVertical: v } }, 'Change V Sizing') })),
    h('div', { class: 'df-insp-row df-insp-top' },
      h('div', { class: 'df-insp-col' },
        h('div', { class: 'df-row-tight' },
          labeledInput({ label: 'Gap', ariaLabel: 'Gap between items', labelId: 'lblGap', id: 'propGap', value: l.gap || 0, onScrub: d => ctrl.update({ layout: { gap: Math.max(0, (l.gap || 0) + d) } }, 'Scrub Gap'), onCommit: v => ctrl.update({ layout: { gap: Math.max(0, ctrl.evalExpr(v, 0)) } }, 'Change Gap') }),
          isGrid ? null : actionButton('Auto', { id: 'btnAutoGap', title: 'Toggle auto space-between', pressed: spaceBetween, onClick: () => ctrl.update({ layout: { justifyContent: spaceBetween ? 'flex-start' : 'space-between' } }, 'Toggle Auto Gap') })),
        h('div', { class: 'df-row-tight' },
          labeledInput({ label: 'Padding', ariaLabel: 'Padding', labelId: 'lblPad', id: 'propPaddingUniform', value: p[0], onScrub: d => { const v = Math.max(0, p[0] + d); pad(v, v, v, v, 'Scrub Padding'); }, onCommit: v => { const n = Math.max(0, ctrl.evalExpr(v, 0)); pad(n, n, n, n, 'Change Padding'); } }),
          iconAction({ id: 'btnTogglePaddingQuad', iconName: 'PaddingSides', label: 'Independent padding', selected: state.flags.independentPadding, onClick: () => ctrl.toggleFlag('independentPadding') }))),
      dotGrid({ id: 'alignPadGrid', label: 'Auto layout alignment', cells: ALIGN_CELLS.map(([align, justify, label]) => ({ label, active: l.alignItems === align && l.justifyContent === justify, data: { 'data-align': align, 'data-justify': justify }, onClick: () => ctrl.update({ layout: { alignItems: align, justifyContent: justify } }, 'Set Auto-Layout Alignment') })) })),
    state.flags.independentPadding ? row(
      labeledInput({ label: 'T', ariaLabel: 'Top padding', id: 'propPadTop', value: p[0], onCommit: v => setSide(0, v) }),
      labeledInput({ label: 'R', ariaLabel: 'Right padding', id: 'propPadRight', value: p[1], onCommit: v => setSide(1, v) }),
      labeledInput({ label: 'B', ariaLabel: 'Bottom padding', id: 'propPadBottom', value: p[2], onCommit: v => setSide(2, v) }),
      labeledInput({ label: 'L', ariaLabel: 'Left padding', id: 'propPadLeft', value: p[3], onCommit: v => setSide(3, v) })) : null,
    gridTracksEditor(ctx),
    checkbox('Clip content', { id: 'propClipContent', checked: node.clipContent !== false, onChange: v => ctrl.update({ clipContent: v }, 'Toggle Clip Content') }));
}

/**
 * Grid auto layout tracks: "1fr 1fr 200px auto" style lists for columns and
 * rows, plus row gap. Shown when the layout mode is 'grid'.
 */
function gridTracksEditor({ ctrl, node }) {
  const l = node.layout || {};
  if (l.mode !== 'grid') return null;
  const fmt = tracks => (Array.isArray(tracks) && tracks.length ? tracks.map(trackToString).join(' ') : '1fr 1fr');
  return h('div', { class: 'df-insp-subsection', 'data-section': 'grid-tracks' },
    row(labeledInput({ label: 'Cols', ariaLabel: 'Grid columns', id: 'propGridColumns', value: fmt(l.gridColumns), fieldTitle: 'Columns: fr, auto, px, or minmax(min, max), e.g. 1fr 2fr 200px', mono: true, onCommit: v => commitTracks(ctrl, 'gridColumns', v, 'Change Grid Columns') })),
    row(labeledInput({ label: 'Rows', ariaLabel: 'Grid rows', id: 'propGridRows', value: fmt(l.gridRows), fieldTitle: 'Rows: fr, auto, px, or minmax(min, max)', mono: true, onCommit: v => commitTracks(ctrl, 'gridRows', v, 'Change Grid Rows') })),
    row(labeledInput({ label: 'Row gap', ariaLabel: 'Grid row gap', id: 'propGridRowGap', value: l.rowGap ?? l.gap ?? 0, onCommit: v => ctrl.update({ layout: { rowGap: Math.max(0, ctrl.evalExpr(v, 0)) } }, 'Change Grid Row Gap') })));
}

const CELL_ALIGN = [{ value: '', label: 'Auto' }, { value: 'start', label: 'Start' }, { value: 'center', label: 'Center' }, { value: 'end', label: 'End' }, { value: 'stretch', label: 'Stretch' }];

/** Shown for a layer inside a grid: span, explicit cell and alignment in the cell. */
function gridCellSection({ ctrl, state, node, title }) {
  const g = state.gridCell;
  if (!g) return null;
  const l = node.layout || {};
  const int = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(ctrl.evalExpr(v, lo))));
  const set = (patch, label) => ctrl.update({ layout: patch }, label);
  return section(title('Grid cell'), { label: 'Grid cell' },
    hint(`Column ${g.cell.col + 1}, row ${g.cell.row + 1} of a ${g.columns}-column grid`),
    row(
      labeledInput({ label: 'Col span', ariaLabel: 'Column span', id: 'propGridColSpan', value: l.gridColumnSpan || 1, onCommit: v => set({ gridColumnSpan: int(v, 1, g.columns) }, 'Change Column Span') }),
      labeledInput({ label: 'Row span', ariaLabel: 'Row span', id: 'propGridRowSpan', value: l.gridRowSpan || 1, onCommit: v => set({ gridRowSpan: int(v, 1, 64) }, 'Change Row Span') })),
    row(
      labeledInput({ label: 'Col', ariaLabel: 'Column start (empty for automatic)', id: 'propGridColStart', value: l.gridColumnStart || '', onCommit: v => set({ gridColumnStart: String(v).trim() ? int(v, 1, g.columns) : null }, 'Place in Column') }),
      labeledInput({ label: 'Row', ariaLabel: 'Row start (empty for automatic)', id: 'propGridRowStart', value: l.gridRowStart || '', onCommit: v => set({ gridRowStart: String(v).trim() ? int(v, 1, 64) : null }, 'Place in Row') })),
    row(
      propSelect({ id: 'propGridAlignX', label: 'Horizontal alignment in cell', prefix: 'X', value: l.gridAlignX || '', options: CELL_ALIGN, onChange: v => set({ gridAlignX: v || null }, 'Align in Cell') }),
      propSelect({ id: 'propGridAlignY', label: 'Vertical alignment in cell', prefix: 'Y', value: l.gridAlignY || '', options: CELL_ALIGN, onChange: v => set({ gridAlignY: v || null }, 'Align in Cell') })));
}

export function trackToString(t) {
  if (!t || typeof t !== 'object') return String(t ?? 'auto');
  const one = (kind, value) => (kind === 'fr' ? `${value ?? 1}fr` : kind === 'fixed' ? `${value ?? 0}px` : 'auto');
  const base = one(t.kind, t.value);
  if (t.min != null || t.max != null) return `minmax(${t.min != null ? `${t.min}px` : 'auto'}, ${t.max != null ? `${t.max}px` : base})`;
  return base;
}

function commitTracks(ctrl, key, value, label) {
  const parse = ctrl.parseGridTracks;
  const tracks = typeof parse === 'function' ? parse(value) : null;
  if (!tracks) return;
  ctrl.update({ layout: { [key]: tracks } }, label);
}

// ---------------------------------------------------------------- paint

const BLEND_MODES = [
  ['normal', 'Pass through'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['darken', 'Darken'], ['lighten', 'Lighten'],
  ['color-dodge', 'Color dodge'], ['color-burn', 'Color burn'], ['hard-light', 'Hard light'], ['soft-light', 'Soft light'], ['difference', 'Difference']
].map(([value, label]) => ({ value, label }));
const GRADIENTS = ['linear-gradient', 'gradient', 'radial-gradient', 'angular-gradient', 'conic-gradient', 'diamond-gradient'];

function appearanceSection({ ctrl, node }) {
  const opacity = node.opacity ?? 1;
  return section('Appearance', {
    actions: [
      iconAction({ id: 'btnToggleVis', iconName: node.visible !== false ? 'Eye' : 'EyeOff', label: node.visible !== false ? 'Hide layer' : 'Show layer', onClick: () => ctrl.toggleVisibility() }),
      iconAction({ id: 'btnToggleLock', iconName: node.locked ? 'LockKeyhole' : 'LockOpen', label: node.locked ? 'Unlock layer' : 'Lock layer', onClick: () => ctrl.toggleLock() })
    ]
  }, row(
    labeledInput({ label: 'Opacity', ariaLabel: 'Layer opacity', labelId: 'lblOpacity', id: 'propOpacity', value: `${pct(opacity)}%`, onScrub: d => ctrl.update({ opacity: Math.max(0, Math.min(1, (node.opacity ?? 1) + d / 100)) }, 'Scrub Opacity'), onCommit: v => ctrl.update({ opacity: toUnit(v) }, 'Change Opacity') }),
    propSelect({ id: 'propBlendMode', label: 'Layer blend mode', value: node.style?.blendMode || 'normal', options: BLEND_MODES, onChange: v => ctrl.update({ style: { blendMode: v } }, 'Change Blend Mode') })));
}

export function fillPreview(f) {
  const type = f.type || 'solid';
  const a = f.stops?.[0]?.color || f.color || '#334155';
  const b = f.stops?.[1]?.color || '#8b5cf6';
  if (type === 'linear-gradient' || type === 'gradient') return `linear-gradient(135deg, ${a}, ${b})`;
  if (type === 'radial-gradient') return `radial-gradient(circle, ${a}, ${b})`;
  if (type === 'angular-gradient' || type === 'conic-gradient') return `conic-gradient(from 0deg, ${a}, ${b})`;
  if (type === 'diamond-gradient') return `radial-gradient(circle at center, ${a} 0%, ${b} 70%)`;
  if (type === 'image' || type === 'video') return f.url ? `url("${f.url}") center/cover` : '#334155';
  if (type === 'pattern') return f.url ? `url("${f.url}") 0 0/12px 12px` : `repeating-linear-gradient(45deg, ${a} 0 4px, transparent 4px 8px)`;
  if (type === 'noise') return `repeating-radial-gradient(circle at 30% 30%, ${a} 0 1px, transparent 1px 3px)`;
  return f.color || '#334155';
}

const FILL_TYPES = [
  ['solid', 'Solid'], ['linear-gradient', 'Linear'], ['radial-gradient', 'Radial'], ['angular-gradient', 'Angular'],
  ['diamond-gradient', 'Diamond'], ['image', 'Image'], ['video', 'Video'], ['pattern', 'Pattern'], ['noise', 'Noise']
].map(([value, label]) => ({ value, label }));

/** Extra fill rows drawn by feature modules for fill types they own: (ctx, fill, index, edit) => Node. */
const fillTypeEditors = new Map();
export function registerFillTypeEditor(type, render) { fillTypeEditors.set(type, render); }

function fillRow(ctx, fill, index, count) {
  const { ctrl, node } = ctx;
  const type = fill.type || 'solid';
  const isGrad = GRADIENTS.includes(type);
  const isMedia = type === 'image' || type === 'video';
  const key = `fill:${index}`;
  const open = drawerOpen(key, Boolean((fill.blendMode && fill.blendMode !== 'normal') || fill.tokenName));
  const edit = (fn, label) => {
    const fills = clone(node.style?.fills || []);
    if (!fills[index]) return;
    fn(fills);
    ctrl.update({ style: { fills } }, label);
  };
  const move = to => edit(f => { [f[index], f[to]] = [f[to], f[index]]; }, 'Reorder Fills');
  const visible = fill.visible !== false;
  const n = index + 1;
  let fileInput = null;
  if (isMedia) fileInput = h('input', { type: 'file', hidden: true, class: 'fill-media-input', accept: `${type}/*`, 'aria-label': `Upload ${type} for fill ${n}`, onChange: e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void ctrl.uploadFillMedia(index, file); } });
  const custom = fillTypeEditors.get(type);
  return h('div', { class: 'fill-paint-card df-insp-card', 'data-index': String(index) },
    h('div', { class: 'df-row-tight' },
      iconAction({ className: 'btn-toggle-fill-vis', iconName: visible ? 'Eye' : 'EyeOff', label: visible ? `Hide fill ${n}` : `Show fill ${n}`, size: 12, onClick: () => edit(f => { f[index].visible = !visible; }, 'Toggle Fill Visibility') }),
      swatch({ id: `swatchFill_${index}`, className: 'paint-swatch', background: fillPreview(fill), label: isMedia ? `Fill ${n} ${type}` : `Choose fill ${n} color`, onPick: isMedia ? null : a => ctrl.pickColor(a, { kind: isGrad ? 'gradient' : 'fill', index }) }),
      type === 'solid' || type === 'pattern' || type === 'noise' ? propField(commitInput({ className: 'fill-hex-input', label: `Fill ${n} color`, mono: true, value: fill.color || '#334155', onCommit: v => edit(f => { f[index].color = ctrl.normalizeHex(v, f[index].color || '#334155'); }, 'Change Fill Color') }), { className: 'is-sm' }) : null,
      isGrad ? actionButton(type === 'gradient' ? 'Linear' : type.replace('-gradient', ''), { className: 'btn-edit-gradient df-capitalize', full: true, title: 'Edit gradient stops', onClick: e => ctrl.pickColor(e.currentTarget, { kind: 'gradient', index }) }) : null,
      isMedia ? [actionButton(type === 'image' ? 'Image' : 'Video', { className: 'btn-upload-fill', iconName: 'Upload', full: true, title: `Upload or replace the ${type}`, onClick: () => fileInput.click() }), fileInput] : null,
      propField([commitInput({ className: 'fill-opacity-input', label: `Fill ${n} opacity`, value: pct(fill.opacity), onCommit: v => edit(f => { f[index].opacity = toUnit(v); }, 'Change Fill Opacity') }), h('small', {}, '%')], { title: 'Fill opacity', className: 'is-sm is-narrow' }),
      iconAction({ className: 'btn-toggle-fill-more', iconName: 'SlidersHorizontal', label: `More options for fill ${n}`, selected: open, size: 12, onClick: () => toggleDrawer(key, open) }),
      iconAction({ className: 'btn-remove-fill', iconName: 'Minus', label: `Remove fill ${n}`, size: 12, onClick: () => edit(f => { f.splice(index, 1); }, 'Remove Fill') })),
    custom ? custom(ctx, fill, index, edit) : null,
    open ? h('div', { id: `fillDrawer_${index}`, class: 'df-insp-drawer' },
      h('div', { class: 'df-row-tight' },
        propSelect({ className: 'fill-type-select', label: `Fill ${n} type`, value: type === 'gradient' ? 'linear-gradient' : type === 'conic-gradient' ? 'angular-gradient' : type, options: FILL_TYPES, onChange: next => edit(f => {
          const prev = f[index];
          f[index] = GRADIENTS.includes(next)
            ? { ...prev, type: next, stops: prev.stops?.length ? prev.stops : [{ offset: 0, color: prev.color || '#3b82f6' }, { offset: 1, color: '#8b5cf6' }] }
            : next === 'pattern' ? { ...prev, type: next, pattern: prev.pattern || { shape: 'dots', size: 12, spacing: 4, rotation: 0 } }
              : next === 'noise' ? { ...prev, type: next, noise: prev.noise || { kind: 'mono', size: 1, density: 0.5 } }
                : { ...prev, type: next };
        }, 'Change Fill Type') }),
        propSelect({ className: 'fill-blend-select', label: `Fill ${n} blend mode`, value: fill.blendMode || 'normal', options: BLEND_MODES, onChange: v => edit(f => { f[index].blendMode = v; }, 'Change Fill Blend Mode') })),
      h('div', { class: 'df-row-tight df-insp-end' },
        iconAction({ className: 'btn-bind-token', iconName: 'Link', label: `Bind fill ${n} to a token`, size: 12, onClick: () => void ctrl.bindToken('fill', index) }),
        iconAction({ className: 'btn-move-fill-up', iconName: 'ArrowUp', label: `Move fill ${n} up`, size: 12, disabled: index === 0, onClick: () => move(index - 1) }),
        iconAction({ className: 'btn-move-fill-down', iconName: 'ArrowDown', label: `Move fill ${n} down`, size: 12, disabled: index === count - 1, onClick: () => move(index + 1) }),
        iconAction({ className: 'btn-duplicate-fill', iconName: 'Copy', label: `Duplicate fill ${n}`, size: 12, onClick: () => edit(f => { f.splice(index + 1, 0, clone(f[index])); }, 'Duplicate Fill') })),
      fill.tokenName ? h('div', { class: 'df-insp-row df-insp-between' }, tokenChip(fill.tokenName, { title: `Bound variable: ${fill.tokenName}` }),
        iconAction({ className: 'btn-detach-token', iconName: 'Unlink', label: 'Detach variable', size: 12, onClick: () => edit(f => { delete f[index].tokenId; delete f[index].tokenName; }, 'Detach Fill Token') })) : null,
      isGrad ? h('div', { class: 'df-insp-row df-insp-between' }, hint(`Stops: ${fill.stops?.length || 2}`),
        actionButton('Reverse', { className: 'btn-reverse-fill-stops', iconName: 'ArrowLeftRight', onClick: () => edit(f => {
          const stops = f[index].stops;
          if (!stops || stops.length < 2) return;
          stops.reverse();
          stops.forEach(s => { s.offset = Math.round((1 - s.offset) * 100) / 100; });
          stops.sort((a, b) => a.offset - b.offset);
        }, 'Reverse Gradient Stops') })) : null) : null);
}

function fillsSection(ctx) {
  const { ctrl, node } = ctx;
  const fills = node.style?.fills || [];
  return section(`Fill (${fills.length})`, {
    label: 'Fill',
    actions: iconAction({ id: 'btnAddFill', iconName: 'Plus', label: 'Add fill', onClick: () => ctrl.update({ style: { fills: [...clone(fills), { type: 'solid', color: '#2563eb', opacity: 1 }] } }, 'Add Fill') })
  }, fills.length ? fills.map((f, i) => fillRow(ctx, f, i, fills.length)) : hint('No fill applied'));
}

const STROKE_ALIGN = [['inside', 'Inside'], ['center', 'Center'], ['outside', 'Outside']].map(([value, label]) => ({ value, label }));
const CAPS = [['butt', 'Butt'], ['round', 'Round'], ['square', 'Square']].map(([value, label]) => ({ value, label }));
const JOINS = [['miter', 'Miter'], ['round', 'Round'], ['bevel', 'Bevel']].map(([value, label]) => ({ value, label }));

/** Extra stroke rows drawn by feature modules (variable width, brushes): (ctx, stroke, index, edit) => Node. */
const strokeExtras = new Map();
export function registerStrokeExtra(id, render) { strokeExtras.set(id, render); }

function strokeRow(ctx, stroke, index, count) {
  const { ctrl, node } = ctx;
  const align = stroke.align || stroke.strokeAlign || 'center';
  const cap = stroke.strokeCap || stroke.cap || 'butt';
  const join = stroke.strokeJoin || stroke.join || 'miter';
  const dashList = stroke.dashPattern || stroke.dash;
  const dash = Array.isArray(dashList) ? dashList.join(', ') : '';
  const w = stroke.strokeWeights || {};
  const perSide = Boolean(w.top || w.right || w.bottom || w.left);
  const key = `stroke:${index}`;
  const sidesKey = `strokeSides:${index}`;
  const open = drawerOpen(key, cap !== 'butt' || join !== 'miter' || Boolean(dash) || perSide || Boolean(stroke.widthProfile || stroke.brush));
  const sides = drawerOpen(sidesKey, perSide);
  const visible = stroke.visible !== false;
  const n = index + 1;
  const edit = (fn, label) => {
    const strokes = clone(node.style?.strokes || []);
    if (!strokes[index]) return;
    fn(strokes);
    ctrl.update({ style: { strokes } }, label);
  };
  const move = to => edit(s => { [s[index], s[to]] = [s[to], s[index]]; }, 'Reorder Strokes');
  const weight = (side, v) => edit(s => { s[index].strokeWeights = { ...(s[index].strokeWeights || {}), [side]: Math.max(0, parseFloat(v) || 0) }; }, `Change ${side} Stroke Weight`);
  return h('div', { class: 'stroke-card df-insp-card', 'data-index': String(index) },
    h('div', { class: 'df-row-tight' },
      iconAction({ className: 'btn-toggle-stroke-vis', iconName: visible ? 'Eye' : 'EyeOff', label: visible ? `Hide stroke ${n}` : `Show stroke ${n}`, size: 12, onClick: () => edit(s => { s[index].visible = !visible; }, 'Toggle Stroke Visibility') }),
      swatch({ className: 'stroke-swatch', background: stroke.color || '#3b82f6', label: `Choose stroke ${n} color`, onPick: a => ctrl.pickColor(a, { kind: 'stroke', index }) }),
      propField(commitInput({ className: 'stroke-hex-input', label: `Stroke ${n} color`, mono: true, value: stroke.color || '#3b82f6', onCommit: v => edit(s => { s[index].color = ctrl.normalizeHex(v, s[index].color || '#3b82f6'); }, 'Change Stroke Color') }), { className: 'is-sm' }),
      propField([commitInput({ className: 'stroke-opacity-input', label: `Stroke ${n} opacity`, value: pct(stroke.opacity), onCommit: v => edit(s => { s[index].opacity = toUnit(v); }, 'Change Stroke Opacity') }), h('small', {}, '%')], { title: 'Stroke opacity', className: 'is-sm is-narrow' }),
      iconAction({ className: 'btn-remove-stroke', iconName: 'Minus', label: `Remove stroke ${n}`, size: 12, onClick: () => edit(s => { s.splice(index, 1); }, 'Remove Stroke') })),
    h('div', { class: 'df-row-tight df-insp-mt' },
      propSelect({ className: 'stroke-align-select', label: `Stroke ${n} position`, value: align, options: STROKE_ALIGN, fieldClass: 'is-sm', onChange: v => edit(s => { s[index].align = v; s[index].strokeAlign = v; }, 'Change Stroke Alignment') }),
      labeledInput({ label: 'W', ariaLabel: `Stroke ${n} width`, className: 'stroke-width-input', value: stroke.width || 1, fieldClass: 'is-sm is-w64', onCommit: v => edit(s => { s[index].width = Math.max(1, parseFloat(v) || 1); }, 'Change Stroke Width') }),
      iconAction({ className: 'btn-toggle-stroke-more', iconName: 'SlidersHorizontal', label: `Advanced options for stroke ${n}`, selected: open, size: 12, onClick: () => toggleDrawer(key, open) })),
    open ? h('div', { id: `strokeDrawer_${index}`, class: 'df-insp-drawer' },
      h('div', { class: 'df-row-tight' },
        propSelect({ className: 'stroke-cap-select', label: `Stroke ${n} cap`, prefix: 'Cap', value: cap, options: CAPS, fieldClass: 'is-sm', onChange: v => edit(s => { s[index].strokeCap = v; }, 'Change Stroke Cap') }),
        propSelect({ className: 'stroke-join-select', label: `Stroke ${n} join`, prefix: 'Join', value: join, options: JOINS, fieldClass: 'is-sm', onChange: v => edit(s => { s[index].strokeJoin = v; }, 'Change Stroke Join') })),
      h('div', { class: 'df-row-tight' },
        labeledInput({ label: 'Dash', ariaLabel: `Stroke ${n} dash pattern`, className: 'stroke-dash-input', placeholder: 'e.g. 8, 4', value: dash, fieldClass: 'is-sm', onCommit: v => edit(s => { s[index].dashPattern = String(v).trim().split(/[\s,]+/).map(Number).filter(x => !isNaN(x) && x > 0); }, 'Change Stroke Dash') }),
        actionButton(perSide ? 'Custom sides' : 'Per side', { className: 'btn-toggle-stroke-sides', pressed: sides, onClick: () => toggleDrawer(sidesKey, sides) })),
      sides ? h('div', { id: `strokeSides_${index}`, class: 'df-row-tight' }, ['top', 'right', 'bottom', 'left'].map(side =>
        labeledInput({ label: side[0].toUpperCase(), ariaLabel: `Stroke ${n} ${side} weight`, className: `stroke-weight-${side}`, value: w[side] || 0, fieldClass: 'is-sm', onCommit: v => weight(side, v) }))) : null,
      [...strokeExtras.values()].map(render => { try { return render(ctx, stroke, index, edit); } catch (e) { console.error(e); return null; } }),
      h('div', { class: 'df-row-tight df-insp-end' },
        iconAction({ className: 'btn-bind-stroke-token', iconName: 'Link', label: `Bind stroke ${n} to a token`, size: 12, onClick: () => void ctrl.bindToken('stroke', index) }),
        iconAction({ className: 'btn-move-stroke-up', iconName: 'ArrowUp', label: `Move stroke ${n} up`, size: 12, disabled: index === 0, onClick: () => move(index - 1) }),
        iconAction({ className: 'btn-move-stroke-down', iconName: 'ArrowDown', label: `Move stroke ${n} down`, size: 12, disabled: index === count - 1, onClick: () => move(index + 1) }),
        iconAction({ className: 'btn-duplicate-stroke', iconName: 'Copy', label: `Duplicate stroke ${n}`, size: 12, onClick: () => edit(s => { s.splice(index + 1, 0, clone(s[index])); }, 'Duplicate Stroke') }))) : null);
}

function strokesSection(ctx) {
  const { ctrl, node } = ctx;
  const strokes = node.style?.strokes || [];
  return section(`Stroke (${strokes.length})`, {
    label: 'Stroke',
    actions: iconAction({ id: 'btnAddStroke', iconName: 'Plus', label: 'Add stroke', onClick: () => ctrl.update({ style: { strokes: [...clone(strokes), { color: '#38bdf8', width: 1, align: 'inside' }] } }, 'Add Stroke') })
  }, strokes.length ? strokes.map((s, i) => strokeRow(ctx, s, i, strokes.length)) : hint('No stroke applied'));
}

/** Effect editors beyond drop shadows, by effect `type`: (ctx, effect, index, edit) => Node. */
const effectEditors = new Map();
export function registerEffectEditor(type, { label, create, render }) { effectEditors.set(type, { label, create, render }); }

function effectsSection(ctx) {
  const { ctrl, node } = ctx;
  const shadows = node.style?.shadows || [];
  const effects = node.style?.effects || [];
  const editShadow = (index, key, v) => {
    const next = clone(shadows);
    next[index] = { ...next[index], [key]: ctrl.evalExpr(v, next[index][key] ?? 0) };
    ctrl.update({ style: { shadows: next } }, 'Change Shadow');
  };
  const editEffect = (index) => (fn, label) => {
    const next = clone(effects);
    if (!next[index]) return;
    fn(next);
    ctrl.update({ style: { effects: next } }, label);
  };
  const addMenu = effectEditors.size
    ? propSelect({ id: 'selAddEffect', label: 'Add effect', value: '', fieldClass: 'is-sm', options: [{ value: '', label: '+ Effect…' }, { value: 'drop-shadow', label: 'Drop shadow' }, ...[...effectEditors].map(([type, e]) => ({ value: type, label: e.label }))], onChange: type => {
      if (type === 'drop-shadow') ctrl.update({ style: { shadows: [...clone(shadows), { type: 'drop-shadow', x: 0, y: 4, blur: 12, color: 'rgba(0,0,0,0.35)' }] } }, 'Add Shadow Effect');
      else if (effectEditors.has(type)) ctrl.update({ style: { effects: [...clone(effects), effectEditors.get(type).create(node)] } }, `Add ${effectEditors.get(type).label}`);
    } })
    : null;
  return section('Effects', {
    actions: [addMenu, iconAction({ id: 'btnAddEffect', iconName: 'Plus', label: 'Add effect', onClick: () => ctrl.update({ style: { shadows: [...clone(shadows), { type: 'drop-shadow', x: 0, y: 4, blur: 12, color: 'rgba(0,0,0,0.35)' }] } }, 'Add Shadow Effect') })]
  },
  shadows.map((sh, i) => h('div', { class: 'df-insp-card' },
    h('div', { class: 'df-insp-row df-insp-between' }, h('span', {}, 'Drop shadow'),
      iconAction({ className: 'btn-remove-effect', iconName: 'Minus', label: `Remove effect ${i + 1}`, size: 12, onClick: () => ctrl.update({ style: { shadows: shadows.filter((_, j) => j !== i) } }, 'Remove Effect') })),
    row(
      labeledInput({ label: 'X', ariaLabel: `Shadow ${i + 1} X offset`, className: 'effect-x', value: sh.x || 0, onCommit: v => editShadow(i, 'x', v) }),
      labeledInput({ label: 'Y', ariaLabel: `Shadow ${i + 1} Y offset`, className: 'effect-y', value: sh.y ?? 4, onCommit: v => editShadow(i, 'y', v) }),
      labeledInput({ label: 'Blur', ariaLabel: `Shadow ${i + 1} blur`, className: 'effect-blur', value: sh.blur ?? 12, onCommit: v => editShadow(i, 'blur', v) })))),
  effects.map((effect, i) => {
    const editor = effectEditors.get(effect.type);
    const edit = editEffect(i);
    return h('div', { class: 'df-insp-card', 'data-effect': effect.type },
      h('div', { class: 'df-insp-row df-insp-between' }, h('span', {}, editor?.label || effect.type),
        h('div', { class: 'df-row-tight' },
          iconAction({ className: 'btn-toggle-effect-vis', iconName: effect.visible === false ? 'EyeOff' : 'Eye', label: `${effect.visible === false ? 'Show' : 'Hide'} ${editor?.label || effect.type}`, size: 12, onClick: () => edit(e => { e[i].visible = effect.visible === false; }, 'Toggle Effect') }),
          iconAction({ className: 'btn-remove-effect-extra', iconName: 'Minus', label: `Remove ${editor?.label || effect.type}`, size: 12, onClick: () => edit(e => { e.splice(i, 1); }, 'Remove Effect') }))),
      editor ? editor.render(ctx, effect, i, edit) : null);
  }),
  !shadows.length && !effects.length ? hint('No effects applied') : null);
}

// ---------------------------------------------------------------- content

const GRID_TYPES = [['columns', 'Columns'], ['rows', 'Rows'], ['grid', 'Grid']].map(([value, label]) => ({ value, label }));
const ALIGN_LABELS = { stretch: 'Stretch', min: 'Left / Top', center: 'Center', max: 'Right / Bottom' };

function gridItem(ctrl, g, index, alignments) {
  const n = index + 1;
  const edit = patch => ctrl.layoutGrids.edit(index, patch);
  const num = key => v => edit({ [key]: parseFloat(v) });
  const stretch = g.alignment === 'stretch';
  const color = h('input', { type: 'color', class: 'lg-color df-insp-color', 'aria-label': `Grid ${n} colour`, value: String(g.color).slice(0, 7), onChange: e => edit({ color: e.target.value.toUpperCase() }) });
  return h('div', { class: 'layout-grid-item df-insp-card' },
    h('div', { class: 'df-row-tight df-insp-mb' },
      propSelect({ className: 'lg-type', label: `Grid ${n} type`, value: g.type, options: GRID_TYPES, fieldClass: 'is-sm', onChange: v => ctrl.layoutGrids.changeType(index, v) }),
      color,
      propField(commitInput({ className: 'lg-opacity', label: `Grid ${n} opacity`, value: `${Math.round(g.opacity * 100)}%`, onCommit: v => edit({ opacity: parseFloat(v) / 100 }) }), { className: 'is-sm is-narrow' }),
      iconAction({ className: 'lg-visible', iconName: g.visible ? 'Eye' : 'EyeOff', label: `${g.visible ? 'Hide' : 'Show'} grid ${n}`, size: 13, onClick: () => edit({ visible: !g.visible }) }),
      iconAction({ className: 'lg-remove', iconName: 'Minus', label: `Remove grid ${n}`, size: 13, onClick: () => ctrl.layoutGrids.remove(index) })),
    g.type === 'grid'
      ? row(labeledInput({ label: 'Size', ariaLabel: `Grid ${n} size`, className: 'lg-size', value: g.sectionSize, onCommit: num('sectionSize') }))
      : [
        row(
          labeledInput({ label: 'Count', ariaLabel: `Grid ${n} count`, className: 'lg-count', value: g.count === 'auto' ? 'Auto' : g.count, onCommit: v => edit({ count: /^\s*auto\s*$/i.test(v) ? 'auto' : parseInt(v, 10) }) }),
          propSelect({ className: 'lg-align', label: `Grid ${n} alignment`, prefix: 'Type', value: g.alignment, options: alignments.map(a => ({ value: a, label: ALIGN_LABELS[a] ?? a })), onChange: v => edit(v !== 'stretch' && stretch ? { alignment: v, sectionSize: g.sectionSize || 64 } : { alignment: v }) })),
        row(
          stretch ? labeledInput({ label: 'Margin', ariaLabel: `Grid ${n} margin`, className: 'lg-margin', value: g.margin, onCommit: num('margin') })
            : labeledInput({ label: 'Offset', ariaLabel: `Grid ${n} offset`, className: 'lg-offset', value: g.offset, onCommit: num('offset') }),
          labeledInput({ label: 'Gutter', ariaLabel: `Grid ${n} gutter`, className: 'lg-gutter', value: g.gutter, onCommit: num('gutter') }),
          !stretch || g.count === 'auto' ? labeledInput({ label: g.type === 'columns' ? 'Width' : 'Height', ariaLabel: `Grid ${n} ${g.type === 'columns' ? 'column width' : 'row height'}`, className: 'lg-size', value: g.sectionSize, onCommit: num('sectionSize') }) : null)
      ]);
}

function layoutGridSection({ ctrl, state, title }) {
  const grids = state.layoutGrids;
  if (!grids) return null;
  return section(title('Layout grid'), { label: 'Layout grid', dataSection: 'layout-grid', actions: iconAction({ id: 'btnAddLayoutGrid', iconName: 'Plus', label: 'Add layout grid', onClick: () => ctrl.layoutGrids.add() }) },
    grids.length ? grids.map((g, i) => gridItem(ctrl, g, i, state.gridAlignments ?? [])) : hint('No layout grid. Show or hide all grids with ⌃G.'));
}

const WEIGHTS = [['400', 'Regular (400)'], ['500', 'Medium (500)'], ['600', 'Semibold (600)'], ['700', 'Bold (700)'], ['800', 'Extra bold (800)']].map(([value, label]) => ({ value, label }));
const TEXT_WRAP = [['wrap', 'Normal'], ['balance', 'Balance'], ['pretty', 'Pretty']].map(([value, label]) => ({ value, label }));

function typographySection({ ctrl, state, node }) {
  const ty = state.typography;
  if (!ty) return null;
  const text = node.text || {};
  const same = f => !ty.missing && ty.font.toLowerCase() === f.toLowerCase();
  const selected = ty.missing ? ty.font : ([...ty.systemFonts, ...ty.webFonts].find(same) ?? ty.font);
  const groups = [
    ...(ty.missing ? [{ label: 'Missing font (not installed)', options: [{ value: ty.font, label: `${ty.font} (missing)` }] }] : []),
    { label: 'System fonts', options: ty.systemFonts.map(f => ({ value: f, label: f })) },
    { label: 'Web fonts', options: ty.webFonts.map(f => ({ value: f, label: f })) }
  ];
  const lineHeight = text.lineHeight ? `${Math.round(text.lineHeight * 100)}%` : 'Auto';
  return section('Typography', { actions: ty.missing ? tokenChip('Missing', { title: 'This font is not installed' }) : null },
    row(propSelect({ id: 'propFontFamily', label: 'Font family', value: selected, groups, onChange: f => ctrl.font.change(f) })),
    ty.missing && !ty.skipped ? h('div', { id: 'missingFontInspectorAlert', class: 'df-insp-alert', role: 'alert' },
      h('p', {}, h('strong', {}, 'Missing font:'), ` “${ty.font}” is not installed on this system.`),
      h('div', { class: 'df-row-tight' },
        actionButton('Change font', { id: 'btnInspectorChangeMissingFont', onClick: () => ctrl.font.openMissing() }),
        actionButton('Skip', { id: 'btnInspectorSkipMissingFont', onClick: () => ctrl.font.skipMissing() }))) : null,
    row(
      labeledInput({ label: 'Size', ariaLabel: 'Font size', labelId: 'lblFontSize', id: 'propFontSize', value: text.fontSize || 16, onScrub: d => ctrl.update({ text: { fontSize: Math.max(1, (text.fontSize || 16) + d) } }, 'Scrub Font Size'), onCommit: v => ctrl.update({ text: { fontSize: ctrl.evalExpr(v, 16) } }, 'Change Font Size') }),
      propSelect({ id: 'propFontWeight', label: 'Font weight', value: String(text.fontWeight || '400'), options: WEIGHTS, onChange: v => ctrl.update({ text: { fontWeight: v } }, 'Change Font Weight') })),
    row(
      labeledInput({ label: 'Line', ariaLabel: 'Line height', labelId: 'lblLineHeight', id: 'propLineHeight', value: lineHeight, fieldTitle: 'Line height: a percentage (140%), pixels (24px) or Auto', onCommit: v => { const next = ctrl.parseLineHeight(v, text.fontSize || 16); if (next !== undefined) ctrl.update({ text: { lineHeight: next } }, 'Change Line Height'); } }),
      labeledInput({ label: 'Letter', ariaLabel: 'Letter spacing', labelId: 'lblLetterSpacing', id: 'propLetterSpacing', value: Number(text.letterSpacing) || 0, fieldTitle: 'Letter spacing in pixels', onCommit: v => { const n = ctrl.evalExpr(String(v).replace(/px$/i, ''), Number(text.letterSpacing) || 0); ctrl.update({ text: { letterSpacing: Math.round(n * 100) / 100 } }, 'Change Letter Spacing'); } })),
    row(segmented({
      label: 'Text alignment', value: text.textAlign || 'left', onChange: a => ctrl.update({ text: { textAlign: a } }, `Align Text ${a[0].toUpperCase()}${a.slice(1)}`),
      options: [
        { value: 'left', label: 'Left', icon: 'TextAlignLeft', id: 'btnAlignLeft' },
        { value: 'center', label: 'Center', icon: 'AlignCenter', id: 'btnAlignCenter' },
        { value: 'right', label: 'Right', icon: 'TextAlignRight', id: 'btnAlignRight' }
      ]
    })),
    row(propSelect({ id: 'propTextWrap', label: 'Text wrap', prefix: 'Wrap', value: text.textWrap || 'wrap', options: TEXT_WRAP, onChange: v => ctrl.update({ text: { textWrap: v } }, 'Change Text Wrap') })),
    row(
      swatch({ id: 'swatchTextColor', background: text.color || '#f8fafc', label: 'Choose text color', onPick: a => ctrl.pickColor(a, { kind: 'text' }) }),
      labeledInput({ label: 'Color', ariaLabel: 'Text color', id: 'propTextColor', mono: true, value: text.color || '#f8fafc', onCommit: v => ctrl.update({ text: { color: ctrl.normalizeHex(v, text.color || '#f8fafc') } }, 'Change Text Color') })),
    propField(commitInput({ id: 'propTextContent', label: 'Text content (⌘Enter to apply)', multiline: true, rows: 3, value: text.content || '', onCommit: v => ctrl.update({ text: { content: v } }, 'Edit Text') }), { className: 'is-multiline' }));
}

function imageSection({ ctrl, node }) {
  if (node.type !== 'image') return null;
  return section('Image asset', {}, row(labeledInput({ label: 'URL', ariaLabel: 'Image URL', id: 'propImageUrl', value: node.image?.url || '', onCommit: v => ctrl.update({ image: { url: v.trim() } }, 'Change Image URL') })));
}

function selectionColorsSection({ ctrl, state }) {
  const colors = state.selectionColors ?? [];
  if (!colors.length) return null;
  return section(`Selection colors (${colors.length})`, { label: 'Selection colors' },
    h('div', { class: 'df-insp-col' }, colors.map(sc => {
      const linked = Boolean(sc.tokenId || sc.tokenName || sc.unresolved);
      return h('div', { class: 'selection-color-item df-row-tight' },
        swatch({ background: sc.color, label: `Recolor ${sc.color}`, size: 18, onPick: () => void ctrl.selectionColors.recolor(sc) }),
        h('span', { class: 'df-mono df-insp-small' }, sc.color),
        h('small', { class: 'df-insp-muted' }, `×${sc.count}`),
        h('small', { class: 'df-insp-muted df-ellipsis df-grow', title: sc.kinds.join(', ') }, sc.kinds.join(', ')),
        sc.tokenName ? tokenChip(sc.tokenName, { title: sc.unresolved ? 'Unresolved color resource' : 'Linked color resource' }) : null,
        iconAction({ className: 'btn-select-color-matches', iconName: 'Target', label: `Select matching layers (${sc.count})`, size: 12, onClick: () => ctrl.selectionColors.selectMatches(sc) }),
        iconAction({ className: 'btn-recolor-selection-color', iconName: 'Palette', label: linked ? 'Detach and change color' : 'Change color', size: 12, onClick: () => void ctrl.selectionColors.recolor(sc) }));
    })));
}

function exportSection(ctrl) {
  return section('Export', {}, h('div', { class: 'df-insp-grid-4' },
    actionButton('PNG', { id: 'btnExportSelectionPng', onClick: () => ctrl.exportAs('png') }),
    actionButton('JPG', { id: 'btnExportSelectionJpg', onClick: () => ctrl.exportAs('jpg') }),
    actionButton('PDF', { id: 'btnExportSelectionPdf', onClick: () => ctrl.exportAs('pdf') }),
    actionButton('SVG', { id: 'btnExportSelectionSvg', onClick: () => ctrl.exportAs('svg') })));
}

// ---------------------------------------------------------------- devices

const ORIENTATIONS = [{ value: 'portrait', label: 'Portrait', icon: 'Phone' }, { value: 'landscape', label: 'Landscape', icon: 'TabletDevice' }];

function deviceSelect(ctrl, { value, onChange, id, label, custom = null }) {
  const groups = ctrl.devices.groups();
  return propSelect({ id, label, value, onChange, groups: [
    ...(custom ? [{ label: 'Current', options: [{ value: '', label: custom }] }] : []),
    ...groups.map(g => ({ label: g.label, options: g.items.map(d => ({ value: d.id, label: `${d.name} — ${d.width}×${d.height}` })) }))
  ] });
}

function frameDeviceSection(ctrl, state) {
  const fd = state.frameDevice;
  if (!fd) return null;
  const orientation = fd.height >= fd.width ? 'portrait' : 'landscape';
  return section('Frame', { label: 'Frame device', actions: iconAction({ id: 'btnFrameRotate', iconName: 'Rotate', label: `Switch to ${orientation === 'portrait' ? 'landscape' : 'portrait'}`, onClick: () => ctrl.devices.rotateSelected() }) },
    row(deviceSelect(ctrl, { id: 'frameDeviceSelect', label: 'Resize frame to device', value: fd.match?.id ?? '', custom: fd.match ? null : `Custom — ${fd.width}×${fd.height}`, onChange: id => { if (id) ctrl.devices.resizeSelected(id, orientation); } })));
}

function canvasPanel(ctrl, state) {
  const canvas = state.canvas;
  const preset = ctrl.devices.preset(local.device);
  const effective = local.orientation ?? preset?.orientation ?? 'portrait';
  const rotatable = preset?.rotatable !== false;
  const slotHost = h('div', { 'data-inspector-slot': 'canvas-tokens', class: 'df-insp-slot' });
  try { ctrl.renderExtensions('canvas-tokens', slotHost); } catch (error) { console.error('Inspector slot canvas-tokens failed', error); }
  const dims = preset ? `(${effective === 'portrait' ? Math.min(preset.width, preset.height) : Math.max(preset.width, preset.height)}×${effective === 'portrait' ? Math.max(preset.width, preset.height) : Math.min(preset.width, preset.height)})` : '';
  return h('div', {},
    section('Canvas', { label: 'Canvas settings' },
      row(
        swatch({ id: 'swatchPageBackground', background: canvas.background, label: 'Choose canvas background color', onPick: a => ctrl.pickColor(a, { kind: 'page' }) }),
        labeledInput({ label: 'Background', ariaLabel: 'Canvas background color', id: 'propPageBg', mono: true, value: canvas.background, onCommit: v => ctrl.canvas.setBackground(v) })),
      checkbox('Show 12-column layout grid overlay', { id: 'chkShowLayoutGrid', checked: canvas.showLayoutGrid, onChange: v => ctrl.canvas.setShowLayoutGrid(v) })),
    section('Device frame', { label: 'Add a device frame', actions: iconAction({ id: 'btnBrowseDevices', iconName: 'Search', label: 'Browse all devices (F)', onClick: () => ctrl.devices.openPicker() }) },
      row(deviceSelect(ctrl, { id: 'canvasDeviceSelect', label: 'Device', value: local.device, onChange: id => { local.device = id; local.orientation = null; notifyUI(INSPECTOR_TOPIC); } })),
      row(rotatable ? segmented({ label: 'Orientation', value: effective, options: ORIENTATIONS, onChange: o => { local.orientation = o; notifyUI(INSPECTOR_TOPIC); } }) : hint('Fixed orientation')),
      actionButton(`Add ${preset?.name ?? 'frame'} ${dims}`.trim(), { id: 'btnAddDeviceFrame', iconName: 'Plus', full: true, primary: true, onClick: () => ctrl.devices.create(local.device, effective) })),
    section(`Design tokens (${canvas.tokenCount})`, { label: 'Design tokens', actions: iconAction({ id: 'btnInspAddToken', iconName: 'Plus', label: 'Add color token', onClick: () => void ctrl.canvas.addToken() }) },
      slotHost,
      h('div', { class: 'df-insp-wrap' }, canvas.tokens.map(t => tokenChip(t.name, { title: `${t.name}: ${t.value}`, color: t.type === 'color' ? t.value : null })))),
    h('div', { class: 'df-insp-pad' }, hint('Select any layer on the canvas to inspect alignment, auto layout, typography, fills, strokes and effects.')));
}

function devicePicker(ctrl, state) {
  const orientation = state.devicePicker?.orientation ?? null;
  const list = h('div', { class: 'df-insp-device-list' });
  const drawList = () => {
    const groups = ctrl.devices.groups(local.query);
    replaceChildren(list, groups.length ? groups.map(g => h('div', { class: 'df-insp-device-group' },
      h('div', { class: 'df-insp-overline' }, g.label),
      g.items.map(d => {
        const sized = ctrl.devices.preset(d.id, orientation ?? undefined);
        return h('button', { type: 'button', class: 'frame-device-btn df-insp-device', 'data-device': d.id, onClick: () => ctrl.devices.create(d.id, sized.orientation) },
          h('span', { class: 'df-two-line df-grow' }, h('strong', {}, d.name), h('small', {}, `${d.platform} · ${sized.pxWidth} × ${sized.pxHeight} px`)),
          h('small', { class: 'df-insp-muted df-tabular' }, `${sized.width} × ${sized.height}`));
      }))) : h('div', { class: 'df-insp-pad' }, hint(`No device matches “${local.query}”.`)));
  };
  drawList();
  const search = commitInput({ id: 'frameDeviceSearch', label: 'Search devices', placeholder: 'Search devices…', value: local.query, onCommit: v => { if (v !== local.query) { local.query = v; drawList(); } }, onInput: v => { local.query = v; drawList(); } });
  return h('div', { id: 'frameDevicePicker', class: 'df-insp-picker', role: 'region', 'aria-label': 'Frame presets' },
    h('div', { class: 'df-insp-row df-insp-between df-insp-pad' }, h('h2', { class: 'df-insp-h2' }, 'Frame'), iconAction({ id: 'btnCloseFramePicker', iconName: 'X', label: 'Close frame presets', onClick: () => ctrl.devices.closePicker() })),
    h('div', { class: 'df-insp-pad df-insp-col' },
      propField([icon('Search', { size: 14 }), search]),
      segmented({ label: 'Orientation', value: orientation ?? 'auto', onChange: o => ctrl.devices.setPickerOrientation(o === 'auto' ? null : o), options: [{ value: 'auto', label: 'Default' }, ...ORIENTATIONS] })),
    list,
    h('div', { class: 'df-insp-pad df-insp-footer' },
      h('div', { class: 'df-insp-overline' }, 'Custom size'),
      row(
        labeledInput({ label: 'W', ariaLabel: 'Custom frame width', id: 'inpCustomFrameW', value: local.customW, onCommit: v => { local.customW = v; } }),
        labeledInput({ label: 'H', ariaLabel: 'Custom frame height', id: 'inpCustomFrameH', value: local.customH, onCommit: v => { local.customH = v; } })),
      actionButton('Create frame', { id: 'btnCreateCustomFrame', iconName: 'Plus', full: true, primary: true, onClick: () => {
        const w = document.getElementById('inpCustomFrameW')?.value ?? local.customW;
        const hh = document.getElementById('inpCustomFrameH')?.value ?? local.customH;
        ctrl.devices.createCustom(Math.min(8000, Math.max(50, Number(w) || 360)), Math.min(8000, Math.max(50, Number(hh) || 640)));
      } }),
      hint('Or drag on the canvas to draw a frame of any size.')));
}
