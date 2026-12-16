/**
 * Design System Studio › Tokens and Variables: editable tables.
 *
 * Create, rename, re-value, filter and delete tokens and variables.
 * Edits go through the registry (src/ui/design_system_controller.js): one
 * undo step each, and layers bound to a token are re-coloured.
 * Double-click (or Enter on) a name or value cell to edit it.
 */
import { h, replaceChildren, icon, button, field, textInput, select } from './dom.js';
import { subscribeTopic } from './store.js';
import { openDialog, confirmDialog, showToast } from './overlays.js';

export const DESIGN_SYSTEM_TOPIC = 'design-system';

const isColor = v => /^#|^(rgb|hsl)a?\(/i.test(String(v || '').trim());
const colorChip = v => h('span', { class: 'df-color-chip', 'aria-hidden': 'true', style: { background: v } });
const valueCell = v => h('span', { class: 'df-row-tight' }, isColor(v) ? colorChip(v) : null, h('code', { class: 'df-ellipsis' }, v));

/** Error dialog body helper. */
const errorBox = () => h('div', { class: 'df-alert df-alert-error', role: 'alert', hidden: true });
const showError = (box, message) => { box.textContent = message || ''; box.hidden = !message; };

/**
 * An editable table. `columns`: [{ key, label, width?, editable?(row), editor?: 'text'|'select', options?, render?(row), title? }].
 * `onEdit(row, key, value)` returns { ok, error }.
 */
function editableTable({ rows, columns, label, onEdit, rowKey = r => r.id, sortable = true }) {
  let sort = null;
  const table = h('table', { class: 'df-table df-table-dense df-ds-table', 'aria-label': label });
  const draw = () => {
    const sorted = sort ? [...rows].sort((a, b) => {
      const av = a[sort.key]; const bv = b[sort.key];
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av ?? '').localeCompare(String(bv ?? ''));
      return sort.dir * cmp;
    }) : rows;
    replaceChildren(table,
      h('thead', {}, h('tr', {}, columns.map(c => h('th', {
        style: c.width ? { width: `${c.width}px` } : null, title: c.title || null,
        'aria-sort': sort?.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : null
      }, sortable && c.key && !c.noSort ? h('button', { type: 'button', class: 'df-th-sort', onClick: () => { sort = sort?.key === c.key ? (sort.dir > 0 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 }; draw(); } }, c.label, sort?.key === c.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : '') : c.label)))),
      h('tbody', {}, sorted.length ? sorted.map(row => h('tr', { class: 'df-ds-row', 'data-row-id': rowKey(row) }, columns.map(c => cell(row, c))))
        : h('tr', {}, h('td', { colspan: columns.length, class: 'df-muted df-center' }, 'Nothing here yet.'))));
  };
  const cell = (row, c) => {
    const td = h('td', { 'data-field': c.key });
    const show = () => replaceChildren(td, c.render ? c.render(row) : String(row[c.key] ?? ''));
    show();
    const canEdit = c.editable && (typeof c.editable !== 'function' || c.editable(row));
    if (!canEdit) return td;
    td.tabIndex = 0;
    td.classList.add('is-editable');
    td.title = 'Double-click to edit';
    const edit = () => {
      if (td.querySelector('input, select')) return;
      const current = c.editValue ? c.editValue(row) : row[c.key] ?? '';
      const input = c.editor === 'select'
        ? select(c.options(row), { value: current, class: 'df-input df-input-cell', 'aria-label': `${c.label} for ${row.name}` })
        : textInput({ value: String(current), class: 'df-input df-input-cell', 'aria-label': `${c.label} for ${row.name}` });
      input.className = 'df-input df-input-cell';
      let done = false;
      const finish = (save) => {
        if (done) return;
        done = true;
        const next = input.value;
        if (!save || next === String(current)) { show(); td.focus(); return; }
        // Saving re-renders other panels; do it after this event.
        setTimeout(() => {
          const r = onEdit(row, c.key, next);
          if (!r?.ok) { showToast(r?.error || 'The change could not be saved.', 'error'); show(); }
        });
      };
      input.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      input.addEventListener('blur', () => finish(true));
      if (c.editor === 'select') input.addEventListener('change', () => finish(true));
      replaceChildren(td, input);
      input.focus();
      input.select?.();
    };
    td.addEventListener('dblclick', edit);
    td.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === td) { e.preventDefault(); edit(); } });
    return td;
  };
  draw();
  return table;
}

/** Search box that filters a table in place (keeps focus while typing). */
function searchBox(label, state, onChange) {
  const input = h('input', { type: 'search', class: 'df-input', placeholder: label, 'aria-label': label, value: state.query || '',
    onInput: e => { state.query = e.target.value; onChange(); }, onKeydown: e => e.stopPropagation() });
  return h('div', { class: 'df-search df-ds-search' }, icon('Search'), input);
}

const matches = (row, query) => {
  const q = String(query || '').trim().toLowerCase();
  return !q || [row.name, row.value, row.resolved, row.collection, row.linkedTokenName].some(v => String(v ?? '').toLowerCase().includes(q));
};

// ------------------------------------------------------------------ tokens

function addTokenDialog(ctrl, initialCategory) {
  const cat = initialCategory === 'all' ? 'color' : initialCategory;
  const name = textInput({ id: 'dsNewTokenName', placeholder: 'Color / Brand / Primary', autofocus: true });
  const category = select(ctrl.categories.map(c => ({ value: c, label: c[0].toUpperCase() + c.slice(1) })), { id: 'dsNewTokenCategory', value: cat });
  const value = textInput({ id: 'dsNewTokenValue', value: cat === 'color' ? '#2563EB' : '', placeholder: '#2563EB' });
  const picker = h('input', { type: 'color', class: 'df-color-input', 'aria-label': 'Pick colour', value: '#2563EB', onInput: e => { value.value = e.target.value.toUpperCase(); } });
  const syncPicker = () => {
    picker.hidden = category.value !== 'color';
    value.placeholder = category.value === 'color' ? '#2563EB' : category.value === 'spacing' ? '16px' : '';
  };
  category.addEventListener('change', syncPicker);
  value.addEventListener('input', () => { if (/^#[0-9a-f]{6}$/i.test(value.value)) picker.value = value.value; });
  syncPicker();
  const err = errorBox();
  let handle = null;
  handle = openDialog({
    title: 'New token', size: 'sm', testId: 'df-add-token-dialog',
    onSubmit: () => {
      const r = ctrl.addToken({ name: name.value, category: category.value, value: value.value });
      if (r.ok) handle.close(); else showError(err, r.error);
    },
    body: h('div', { class: 'df-stack' }, field('Name', name, { hint: 'Use / to group: Color / Brand / Primary' }), field('Category', category),
      h('div', { class: 'df-row df-align-end' }, picker, h('div', { class: 'df-grow' }, field('Value', value))), err),
    actions: [button('Cancel', { variant: 'ghost', onClick: () => handle.close() }), button('Add token', { id: 'btnDsCommitToken', type: 'submit', variant: 'primary' })]
  });
}

function deleteTokenDialog(ctrl, token, tokens) {
  const deps = ctrl.dependents(token.id);
  const candidates = tokens.filter(t => t.id !== token.id && t.category === token.category);
  const err = errorBox();
  const replacement = candidates.length ? select(candidates.map(t => ({ value: t.id, label: t.name })), { id: 'dsReplacementToken' }) : null;
  const confirm = button('Replace and delete', { id: 'btnDsConfirmDeleteToken', variant: 'danger', disabled: !candidates.length, onClick: () => {
    const r = ctrl.deleteToken(token.id, replacement?.value || null);
    if (r.ok) handle.close(); else showError(err, r.error);
  } });
  let handle = null;
  handle = openDialog({
    title: `Delete “${token.name}”?`, size: 'md',
    body: h('div', { class: 'df-stack' },
      h('p', {}, `${deps.length} layer propert${deps.length === 1 ? 'y uses' : 'ies use'} this token. Choose a token to use instead; those layers will take its value.`),
      h('ul', { class: 'df-dep-list' }, deps.slice(0, 20).map(d => h('li', {}, `${d.nodeName} — ${d.property}`)), deps.length > 20 ? h('li', {}, `…and ${deps.length - 20} more`) : null),
      replacement ? field('Replace with', replacement) : h('div', { class: 'df-alert df-alert-warning' }, `There is no other ${token.category} token to use instead. Add one first, or unbind those layers.`),
      err),
    actions: [button('Cancel', { variant: 'ghost', onClick: () => handle.close() }), confirm]
  });
}

function tokensView(host, ctrl, state) {
  const tokens = ctrl.tokens();
  const mode = ctrl.activeMode();
  const counts = new Map();
  for (const t of tokens) counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
  const inCategory = state.category === 'all' ? tokens : tokens.filter(t => t.category === state.category);
  const remove = async (row) => {
    if (row.usedBy > 0) { deleteTokenDialog(ctrl, row, tokens); return; }
    if (!await confirmDialog({ title: `Delete “${row.name}”?`, message: 'No layer uses this token. You can undo this.', confirmLabel: 'Delete', danger: true })) return;
    const r = ctrl.deleteToken(row.id);
    if (!r.ok) showToast(r.error ?? 'Could not delete the token.', 'error');
  };
  const filterChip = (value, label) => h('button', { type: 'button', class: ['df-chip', 'df-chip-button', state.category === value ? 'df-chip-primary' : 'df-chip-outline', 'df-capitalize'], 'aria-pressed': state.category === value ? 'true' : 'false', onClick: () => { state.category = value; state.redraw(); } }, label);
  const tableHost = h('div', { class: 'df-table-scroll' });
  replaceChildren(host, h('div', { class: 'df-stack', 'data-testid': 'ds-tokens-view' },
    h('div', { class: 'df-row-between df-wrap' },
      h('div', { class: 'df-row df-wrap', role: 'group', 'aria-label': 'Filter by category' },
        filterChip('all', `All (${tokens.length})`),
        ctrl.categories.filter(c => counts.get(c)).map(c => filterChip(c, `${c} (${counts.get(c)})`))),
      button('New token', { id: 'btnDsAddToken', variant: 'primary', size: 'sm', iconName: 'Plus', onClick: () => addTokenDialog(ctrl, state.category) })),
    h('p', { class: 'df-muted df-small' }, 'Double-click a name or value to edit it. Layers bound to a token update when its value changes; every edit can be undone (⌘Z).'),
    searchBox('Search tokens', state, () => drawTable()),
    tableHost));
  function drawTable() {
    replaceChildren(tableHost, editableTable({
      rows: inCategory.filter(r => matches(r, state.query)), label: 'Design tokens',
      columns: [
        { key: 'name', label: 'Name', editable: true },
        { key: 'category', label: 'Category', width: 110, render: r => h('span', { class: 'df-capitalize' }, r.category) },
        { key: 'value', label: mode ? `Value (${mode})` : 'Value', editable: true, render: r => valueCell(r.resolved || r.value || '') },
        { key: 'tier', label: 'Tier', width: 100 },
        { key: 'collection', label: 'Collection', width: 140 },
        { key: 'usedBy', label: 'Used by', width: 90, title: 'Layer properties bound to this token' },
        { key: null, label: '', width: 48, noSort: true, render: r => h('button', { type: 'button', class: 'df-icon-btn', 'aria-label': `Delete ${r.name}`, title: `Delete ${r.name}`, onClick: () => void remove(r) }, icon('Trash2')) }
      ],
      onEdit: (row, key, value) => ctrl.updateToken(row.id, { [key]: value })
    }));
  }
  drawTable();
}

// ------------------------------------------------------------------ variables

function addVariableDialog(ctrl, tokens) {
  const name = textInput({ id: 'dsNewVariableName', placeholder: 'button/background', autofocus: true });
  const type = select(ctrl.variableTypes.map(t => ({ value: t, label: t[0].toUpperCase() + t.slice(1) })), { value: 'color', 'aria-label': 'Type' });
  const linked = h('select', { class: 'df-input df-select', 'aria-label': 'Value from token' });
  const value = textInput({ id: 'dsNewVariableValue', value: '#2563EB' });
  const valueField = field('Value', value);
  const fillLinked = () => {
    const linkable = tokens.filter(t => type.value === 'color' ? t.category === 'color' : t.category !== 'color');
    replaceChildren(linked, h('option', { value: '' }, 'None — set a value'), linkable.map(t => h('option', { value: t.id }, t.name)));
    valueField.hidden = false;
  };
  type.addEventListener('change', fillLinked);
  linked.addEventListener('change', () => { valueField.hidden = Boolean(linked.value); });
  fillLinked();
  const err = errorBox();
  let handle = null;
  handle = openDialog({
    title: 'New variable', size: 'sm',
    onSubmit: () => {
      const r = ctrl.addVariable({ name: name.value, type: type.value, value: value.value, linkedTokenId: linked.value || null });
      if (r.ok) handle.close(); else showError(err, r.error);
    },
    body: h('div', { class: 'df-stack' }, field('Name', name), field('Type', type), field('Value from token', linked, { hint: 'Linked variables follow the token’s value.' }), valueField, err),
    actions: [button('Cancel', { variant: 'ghost', onClick: () => handle.close() }), button('Add variable', { id: 'btnDsCommitVariable', type: 'submit', variant: 'primary' })]
  });
}

function variablesView(host, ctrl, state) {
  const variables = ctrl.variables();
  const tokens = ctrl.tokens();
  const tokenOptions = [{ value: '', label: '— none —' }, ...tokens.map(t => ({ value: t.id, label: t.name }))];
  const remove = async (row) => {
    if (!await confirmDialog({ title: `Delete “${row.name}”?`, message: 'You can undo this.', confirmLabel: 'Delete', danger: true })) return;
    const r = ctrl.deleteVariable(row.id);
    if (!r.ok) showToast(r.error ?? 'Could not delete the variable.', 'error');
  };
  const tableHost = h('div', { class: 'df-table-scroll' });
  replaceChildren(host, h('div', { class: 'df-stack', 'data-testid': 'ds-variables-view' },
    h('div', { class: 'df-row-between' },
      h('p', { class: 'df-muted df-small' }, 'Variables name the values components use. Link one to a token and it follows the token; double-click a cell to edit.'),
      button('New variable', { id: 'btnDsAddVariable', variant: 'primary', size: 'sm', iconName: 'Plus', onClick: () => addVariableDialog(ctrl, tokens) })),
    searchBox('Search variables', state, () => drawTable()),
    tableHost));
  function drawTable() {
    replaceChildren(tableHost, editableTable({
      rows: variables.filter(r => matches(r, state.query)), label: 'Variables',
      columns: [
        { key: 'name', label: 'Name', editable: true },
        { key: 'type', label: 'Type', width: 100, render: r => h('span', { class: 'df-capitalize' }, r.type) },
        { key: 'value', label: 'Value', editable: r => !r.linkedTokenId, render: r => valueCell(r.value || '') },
        { key: 'linkedTokenId', label: 'Linked token', editable: true, editor: 'select', options: () => tokenOptions, editValue: r => r.linkedTokenId || '', render: r => r.linkedTokenName || '—' },
        { key: 'scopes', label: 'Scope', width: 120, render: r => (r.scopes || []).join(', ') },
        { key: 'collection', label: 'Collection', width: 140 },
        { key: null, label: '', width: 48, noSort: true, render: r => h('button', { type: 'button', class: 'df-icon-btn', 'aria-label': `Delete ${r.name}`, title: `Delete ${r.name}`, onClick: () => void remove(r) }, icon('Trash2')) }
      ],
      onEdit: (row, key, value) => ctrl.updateVariable(row.id, { [key]: key === 'linkedTokenId' ? (value || null) : value })
    }));
  }
  drawTable();
}

// ------------------------------------------------------------------ mount

/** Design System Studio › Tokens or Variables in `host` (#dsViewport). Draws synchronously. */
export function mountDesignSystemView(host, view, controller) {
  host.__dfDsView?.unmount();
  const state = { category: 'all', query: '', redraw: null };
  const el = h('div', { class: 'df-ds-view' });
  host.replaceChildren(el);
  state.redraw = () => {
    // Keep the search box focused across a data refresh.
    const typing = document.activeElement?.matches?.('.df-ds-search input');
    view === 'tokens' ? tokensView(el, controller, state) : variablesView(el, controller, state);
    if (typing) { const input = el.querySelector('.df-ds-search input'); input?.focus(); input?.setSelectionRange?.(input.value.length, input.value.length); }
  };
  state.redraw();
  const off = subscribeTopic(DESIGN_SYSTEM_TOPIC, () => { if (el.isConnected) state.redraw(); else handle.unmount(); });
  const handle = { el, unmount: () => { off(); el.remove(); if (host.__dfDsView === handle) host.__dfDsView = null; } };
  host.__dfDsView = handle;
  return handle;
}
