/**
 * Modal dialogs, toasts and popover menus for the vanilla shell.
 *
 *   await confirmDialog({ title, message, confirmLabel, danger })      → boolean
 *   await alertDialog({ title, message })                              → void
 *   await promptDialog({ title, label, initialValue, validate, presets }) → string | null
 *   await choiceDialog({ title, message, choices: [{ value, label }] })  → value | null
 *   await formDialog({ title, fields: [...] })                         → { id: value } | null
 *   openDialog({ title, body, actions, onClose, testId, size })        → { close, el }
 *   showToast('Saved', 'success')
 *   openMenu({ anchor | x,y, entries, onSelect, state })               → { close }
 *
 * Dialogs trap focus, close on Escape and restore focus to the opener.
 * One queued dialog (confirm/alert/prompt/choice/form) is shown at a time;
 * openDialog() is for full surfaces (export, share, …) and stacks on top.
 */
import { h, append, replaceChildren, icon, button, field, textInput, select, toggle } from './dom.js';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function overlayRoot() {
  let el = document.getElementById('df-shell-overlays');
  if (!el) { el = h('div', { id: 'df-shell-overlays' }); document.body.appendChild(el); }
  return el;
}

const openStack = [];

/**
 * A modal dialog.
 * @param {{ title: string, body?: Node|Node[], actions?: Node[], onClose?: Function,
 *   testId?: string, size?: 'sm'|'md'|'lg'|'xl'|'full', form?: boolean, onSubmit?: Function,
 *   description?: string, className?: string }} options
 */
export function openDialog({ title, body = [], actions = [], onClose = null, testId = null, size = 'md', onSubmit = null, description = null, className = '', id = null } = {}) {
  const opener = document.activeElement;
  const titleId = `df-dlg-${Math.random().toString(36).slice(2, 8)}`;
  const content = h('div', { class: 'df-dialog-body' });
  const footer = h('footer', { class: 'df-dialog-actions' });
  const Panel = onSubmit ? 'form' : 'div';
  const panel = h(Panel, {
    class: ['df-dialog', `df-dialog-${size}`, className], role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId,
    'data-testid': testId, id,
    onSubmit: onSubmit ? (e) => { e.preventDefault(); onSubmit(e); } : null
  },
  h('header', { class: 'df-dialog-head' },
    h('div', {}, h('h2', { id: titleId, class: 'df-dialog-title' }, title), description ? h('p', { class: 'df-dialog-desc' }, description) : null),
    h('button', { type: 'button', class: 'df-icon-btn', 'aria-label': 'Close', onClick: () => close() }, icon('X'))),
  content, footer);
  const backdrop = h('div', { class: 'df-backdrop', onMousedown: (e) => { if (e.target === backdrop) close(); } }, panel);
  append(content, [body]);
  append(footer, [actions]);
  if (!actions || (Array.isArray(actions) && !actions.length)) footer.remove();

  let closed = false;
  const onKey = (e) => {
    if (openStack[openStack.length - 1] !== handle) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Tab') {
      const items = [...panel.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0]; const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  function close(reason) {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    const i = openStack.indexOf(handle);
    if (i >= 0) openStack.splice(i, 1);
    onClose?.(reason);
    if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
  }
  const handle = { el: panel, body: content, footer, close, setBody: (...nodes) => replaceChildren(content, ...nodes), setActions: (...nodes) => { replaceChildren(footer, ...nodes); if (!footer.isConnected) panel.appendChild(footer); } };
  document.addEventListener('keydown', onKey, true);
  overlayRoot().appendChild(backdrop);
  openStack.push(handle);
  requestAnimationFrame(() => {
    const auto = panel.querySelector('[autofocus]') || panel.querySelector('.df-dialog-body ' + FOCUSABLE) || panel.querySelector(FOCUSABLE);
    auto?.focus();
  });
  return handle;
}

// ---------------------------------------------------------------- queued

const queue = [];
let showing = false;

function enqueue(render) {
  return new Promise(resolve => {
    queue.push({ render, resolve });
    pump();
  });
}

function pump() {
  if (showing || !queue.length) return;
  showing = true;
  const { render, resolve } = queue.shift();
  render((value) => { showing = false; resolve(value); setTimeout(pump, 0); });
}

const messageNode = (message) => (message == null ? null : message instanceof Node ? message : h('p', { class: 'df-dialog-message' }, String(message)));

export function confirmDialog({ title, message, confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false } = {}) {
  return enqueue((done) => {
    let result = false;
    const d = openDialog({
      title, testId: 'df-confirm-dialog', size: 'sm',
      body: messageNode(message),
      actions: [
        button(cancelLabel, { variant: 'ghost', onClick: () => d.close() }),
        button(confirmLabel, { variant: danger ? 'danger' : 'primary', autofocus: true, onClick: () => { result = true; d.close(); } })
      ],
      onClose: () => done(result)
    });
  });
}

export function alertDialog({ title, message, confirmLabel = 'OK' } = {}) {
  return enqueue((done) => {
    const d = openDialog({
      title, testId: 'df-alert-dialog', size: 'sm', body: messageNode(message),
      actions: [button(confirmLabel, { variant: 'primary', autofocus: true, onClick: () => d.close() })],
      onClose: () => done(undefined)
    });
  });
}

export function promptDialog({ title, message, label, initialValue = '', placeholder = '', confirmLabel = 'OK', validate = null, multiline = false, presets = [] } = {}) {
  return enqueue((done) => {
    let result = null;
    const input = textInput({ value: initialValue, placeholder, multiline, id: 'df-prompt-input', autofocus: true });
    const errorBox = h('div', { class: 'df-field-error', role: 'alert', hidden: true });
    input.addEventListener('input', () => { errorBox.hidden = true; });
    if (multiline) input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } });
    const submit = () => {
      const problem = validate?.(input.value) ?? null;
      if (problem) { errorBox.textContent = problem; errorBox.hidden = false; return; }
      result = input.value;
      d.close();
    };
    const d = openDialog({
      title, testId: 'df-prompt-dialog', size: 'sm', onSubmit: submit,
      body: [messageNode(message), field(label ?? title, input), errorBox,
        presets.length ? h('div', { class: 'df-chips', 'aria-label': 'Suggestions' }, presets.map(p => h('button', { type: 'button', class: 'df-chip', onClick: () => { input.value = p; input.focus(); } }, p))) : null],
      actions: [button('Cancel', { variant: 'ghost', onClick: () => d.close() }), button(confirmLabel, { variant: 'primary', type: 'submit' })],
      onClose: () => done(result)
    });
    setTimeout(() => input.select?.(), 30);
  });
}

export function choiceDialog({ title, message, choices = [], cancelLabel = 'Cancel', testId = 'df-choice-dialog' } = {}) {
  return enqueue((done) => {
    let result = null;
    const d = openDialog({
      title, testId, size: 'sm', body: messageNode(message),
      actions: [
        button(cancelLabel, { variant: 'ghost', id: testId !== 'df-choice-dialog' ? `${testId}-cancel` : null, onClick: () => d.close() }),
        ...choices.map(c => button(c.label, { id: c.id || null, variant: c.variant === 'primary' ? 'primary' : c.variant === 'danger' ? 'danger' : 'secondary', autofocus: c.variant === 'primary', onClick: () => { result = c.value; d.close(); } }))
      ],
      onClose: () => done(result)
    });
  });
}

/**
 * fields: [{ id, label, type: 'text'|'textarea'|'number'|'select'|'checkbox'|'color', value, options, placeholder, hint, required }]
 */
export function formDialog({ title, description = null, fields = [], submitLabel = 'Save', validate = null, testId = 'df-form-dialog' } = {}) {
  return enqueue((done) => {
    let result = null;
    const controls = {};
    const errorBox = h('div', { class: 'df-field-error', role: 'alert', hidden: true });
    const body = fields.map((f, i) => {
      let control;
      if (f.type === 'select') control = select(f.options || [], { value: f.value, id: `df-form-${f.id}` });
      else if (f.type === 'checkbox') { const t = toggle(f.label, { checked: Boolean(f.value), id: `df-form-${f.id}`, description: f.hint }); controls[f.id] = t.querySelector('input'); return t; }
      else control = textInput({ value: f.value ?? '', placeholder: f.placeholder || '', type: f.type === 'number' ? 'number' : f.type === 'color' ? 'color' : 'text', multiline: f.type === 'textarea', rows: f.rows || 6, id: `df-form-${f.id}`, required: f.required, autofocus: i === 0 });
      controls[f.id] = control;
      return field(f.label, control, { hint: f.hint });
    });
    const submit = () => {
      const values = {};
      for (const f of fields) {
        const c = controls[f.id];
        values[f.id] = f.type === 'checkbox' ? c.checked : f.type === 'number' ? Number(c.value) : c.value;
      }
      const problem = validate?.(values) ?? null;
      if (problem) { errorBox.textContent = problem; errorBox.hidden = false; return; }
      result = values;
      d.close();
    };
    const d = openDialog({
      title, description, testId, size: 'md', onSubmit: submit,
      body: [...body, errorBox],
      actions: [button('Cancel', { variant: 'ghost', onClick: () => d.close() }), button(submitLabel, { variant: 'primary', type: 'submit' })],
      onClose: () => done(result)
    });
  });
}

// ---------------------------------------------------------------- toasts

const MAX_TOASTS = 4;

function toastHost() {
  let el = document.getElementById('figmaToastContainer');
  if (!el) {
    el = h('div', { id: 'figmaToastContainer', class: 'df-toasts', role: 'status', 'aria-live': 'polite' });
    overlayRoot().appendChild(el);
  }
  return el;
}

const plain = (message) => {
  const text = String(message ?? '');
  return text.includes('<') ? text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : text;
};

export function showToast(message, kind = 'info', duration = 3000) {
  if (typeof document === 'undefined') return;
  const text = plain(message);
  if (!text) return;
  const severity = ['success', 'error', 'warning'].includes(kind) ? kind : 'info';
  const host = toastHost();
  const iconName = { success: 'CircleCheck', error: 'AlertCircle', warning: 'TriangleAlert', info: 'Info' }[severity];
  const el = h('div', { class: ['df-toast', `df-toast-${severity}`], 'data-testid': 'df-toast', role: severity === 'error' ? 'alert' : null },
    icon(iconName), h('span', { class: 'df-toast-text' }, text),
    h('button', { type: 'button', class: 'df-icon-btn', 'aria-label': 'Dismiss', onClick: () => el.remove() }, icon('X', { size: 14 })));
  host.appendChild(el);
  while (host.children.length > MAX_TOASTS) host.firstElementChild.remove();
  setTimeout(() => el.remove(), Math.max(1200, Number(duration) || 3000));
}

// ---------------------------------------------------------------- menus

export const isDivider = (e) => e?.kind === 'divider';
export const isSubmenu = (e) => e?.kind === 'submenu';

/** Drop hidden items and leading, trailing and repeated dividers. */
export function tidyEntries(entries, state) {
  const out = [];
  for (const entry of entries || []) {
    if (!isDivider(entry) && !isSubmenu(entry) && state?.(entry.id)?.hidden) continue;
    if (isDivider(entry) && (!out.length || isDivider(out[out.length - 1]))) continue;
    out.push(entry);
  }
  while (out.length && isDivider(out[out.length - 1])) out.pop();
  return out;
}

let activeMenu = null;

/**
 * Popover menu.
 * @param {{ anchor?: Element, x?: number, y?: number, entries: Array, onSelect: (id) => void,
 *   state?: (id) => object, onClose?: Function, testId?: string, placement?: 'bottom-start'|'right-start', label?: string }} options
 */
export function openMenu({ anchor = null, x = 0, y = 0, entries, onSelect, state = null, onClose = null, testId = null, id = null, placement = 'bottom-start', label = 'Menu', parent = null, minWidth = 220 } = {}) {
  if (!parent) activeMenu?.close();
  const list = h('div', { class: 'df-menu', role: 'menu', 'aria-label': label, 'data-testid': testId, id, tabindex: '-1', style: { minWidth: `${minWidth}px` } });
  let child = null;
  const items = [];
  for (const entry of tidyEntries(entries, state)) {
    if (isDivider(entry)) { list.appendChild(h('div', { class: 'df-menu-divider', role: 'separator' })); continue; }
    const st = (!isSubmenu(entry) && state?.(entry.id)) || {};
    const disabled = Boolean(entry.disabled || st.disabled);
    const checked = entry.checkable ? Boolean(st.checked ?? entry.checked) : false;
    const item = h('button', {
      type: 'button', class: ['df-menu-item', entry.danger ? 'is-danger' : ''], role: entry.checkable ? 'menuitemcheckbox' : 'menuitem',
      'aria-checked': entry.checkable ? String(checked) : null, disabled,
      id: isSubmenu(entry) ? null : entry.id, 'data-command': isSubmenu(entry) ? null : entry.id,
      'data-menu': isSubmenu(entry) ? entry.id.replace(/^menu-/, '') : null,
      'aria-haspopup': isSubmenu(entry) ? 'menu' : null
    },
    h('span', { class: 'df-menu-check' }, checked ? icon('Check', { size: 14 }) : entry.icon ? icon(entry.icon, { size: 14 }) : null),
    h('span', { class: 'df-menu-label' }, st.label || entry.label),
    isSubmenu(entry) ? icon('ChevronRight', { size: 14 }) : entry.shortcut ? h('kbd', { class: 'df-menu-shortcut' }, entry.shortcut) : null);
    if (isSubmenu(entry)) {
      const openSub = () => {
        child?.close();
        child = openMenu({ anchor: item, entries: entry.items, onSelect: (cmd) => { close(); onSelect?.(cmd); }, state, placement: 'right-start', label: entry.label, parent: handle, testId: `submenu-${entry.id}`, onClose: () => { item.setAttribute('aria-expanded', 'false'); if (child === sub) child = null; } });
        const sub = child;
        item.setAttribute('aria-expanded', 'true');
      };
      item.addEventListener('mouseenter', openSub);
      item.addEventListener('click', openSub);
      item.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); openSub(); child?.focusFirst(); } });
    } else {
      item.addEventListener('mouseenter', () => { child?.close(); child = null; });
      item.addEventListener('click', () => { if (disabled) return; close(); onSelect?.(entry.id); });
    }
    items.push(item);
    list.appendChild(item);
  }
  overlayRoot().appendChild(list);
  // position
  const rect = anchor?.getBoundingClientRect?.();
  let left = rect ? (placement === 'right-start' ? rect.right : rect.left) : x;
  let top = rect ? (placement === 'right-start' ? rect.top - 4 : rect.bottom + 4) : y;
  const mw = list.offsetWidth; const mh = list.offsetHeight;
  if (left + mw > window.innerWidth - 8) left = rect && placement === 'right-start' ? rect.left - mw : window.innerWidth - mw - 8;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, window.innerHeight - mh - 8);
  list.style.left = `${Math.max(8, left)}px`;
  list.style.top = `${Math.max(8, top)}px`;

  const onKey = (e) => {
    if (child) {
      // A hover-opened fly-out while focus is still here: Escape closes the fly-out first.
      if (e.key === 'Escape' && !child.el.contains(document.activeElement)) { e.preventDefault(); e.stopPropagation(); child.close(); child = null; }
      return;
    }
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); if (parent) parent.focusItem(anchor); else anchor?.focus?.(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); (items[(i + 1) % items.length] || items[0])?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (items[(i - 1 + items.length) % items.length] || items[0])?.focus(); }
    else if (e.key === 'ArrowLeft' && parent) { e.preventDefault(); close(); parent.focusItem(anchor); }
  };
  const onDown = (e) => {
    let cur = handle;
    while (cur) { if (cur.el.contains(e.target)) return; cur = cur.childMenu(); }
    if (anchor && anchor.contains?.(e.target)) return;
    if (!parent) close();
  };
  // Escape closes a root menu even when focus stayed on its button (hover-opened fly-outs).
  const onDocKey = (e) => {
    if (e.key !== 'Escape' || list.contains(document.activeElement) || child?.el.contains(document.activeElement)) return;
    e.preventDefault(); e.stopPropagation(); close();
  };
  list.addEventListener('keydown', onKey);
  if (!parent) setTimeout(() => { document.addEventListener('mousedown', onDown, true); document.addEventListener('keydown', onDocKey, true); }, 0);
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    child?.close();
    list.remove();
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onDocKey, true);
    if (activeMenu === handle) activeMenu = null;
    onClose?.();
  }
  const handle = {
    el: list, close,
    childMenu: () => child,
    focusFirst: () => items.find(i => !i.disabled)?.focus(),
    focusItem: (el) => el?.focus?.()
  };
  if (!parent) activeMenu = handle;
  if (!parent || !anchor || document.activeElement === anchor || !rect) requestAnimationFrame(() => { if (!closed) handle.focusFirst(); });
  return handle;
}

export function closeMenus() { activeMenu?.close(); }
