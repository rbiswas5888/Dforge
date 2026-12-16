/**
 * DesignForge UI kit: tiny DOM helpers for the vanilla shell.
 *
 *   h('button', { class: 'df-btn', onClick: fn, 'aria-label': 'Close' }, icon('X'), 'Close')
 *
 * Attributes: `class`, `style` (string or object), `dataset`, `on<Event>`
 * handlers, boolean attributes (true/false), `ref` (called with the element),
 * `html` (trusted markup only). Children: strings, numbers, nodes, arrays,
 * null/false (skipped). Strings are always text, never markup.
 */

export function h(tag, props = {}, ...children) {
  const el = typeof tag === 'string' ? document.createElement(tag) : tag;
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class' || key === 'className') el.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : value;
    else if (key === 'style') {
      if (typeof value === 'string') el.style.cssText = value;
      else for (const [k, v] of Object.entries(value)) if (v != null) el.style.setProperty(k.startsWith('--') ? k : k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`), String(v));
    } else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'ref') value(el);
    else if (key === 'html') el.innerHTML = value;
    else if (key === 'value' && 'value' in el) el.value = value;
    else if (key === 'checked' || key === 'selected' || key === 'disabled' || key === 'multiple' || key === 'readOnly') el[key] = Boolean(value);
    else if (/^on[A-Z]/.test(key) && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === true) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** Replace all children of `el`. */
export function replaceChildren(el, ...children) {
  el.textContent = '';
  return append(el, children);
}

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Interface icon placeholder; icons.js draws it. */
export function icon(name, { size = 16, label = null, className = '' } = {}) {
  return h('span', { class: ['df-icon', className], 'data-icon': name, 'data-icon-size': String(size), ...(label ? { 'data-icon-label': label } : {}) });
}

/** A button. `variant`: 'primary' | 'secondary' | 'ghost' | 'danger'. */
export function button(label, { variant = 'secondary', iconName = null, onClick = null, size = 'md', title = null, id = null, type = 'button', disabled = false, ...rest } = {}) {
  return h('button', {
    type, id, title, disabled,
    class: ['df-btn', `df-btn-${variant}`, size === 'sm' ? 'df-btn-sm' : ''],
    onClick,
    ...rest
  }, iconName ? icon(iconName, { size: size === 'sm' ? 14 : 16 }) : null, label ? h('span', {}, label) : null);
}

export function iconButton(iconName, label, { onClick = null, size = 16, active = false, ...rest } = {}) {
  return h('button', { type: 'button', class: ['df-icon-btn', active ? 'is-active' : ''], 'aria-label': label, title: label, onClick, ...rest }, icon(iconName, { size }));
}

/** Labelled field wrapper. */
export function field(label, control, { hint = null, error = null, id = null } = {}) {
  const controlId = id || control.id || `df-f-${Math.random().toString(36).slice(2, 8)}`;
  if (!control.id) control.id = controlId;
  return h('div', { class: ['df-field', error ? 'has-error' : ''] },
    label ? h('label', { class: 'df-field-label', for: controlId }, label) : null,
    control,
    error ? h('div', { class: 'df-field-error', role: 'alert' }, error) : hint ? h('div', { class: 'df-field-hint' }, hint) : null);
}

export function textInput({ value = '', placeholder = '', type = 'text', onInput = null, onChange = null, multiline = false, rows = 3, ...rest } = {}) {
  return multiline
    ? h('textarea', { class: 'df-input', rows, placeholder, value, onInput, onChange, ...rest })
    : h('input', { class: 'df-input', type, placeholder, value, onInput, onChange, ...rest });
}

export function select(options, { value = '', onChange = null, ...rest } = {}) {
  return h('select', { class: 'df-input df-select', onChange, ...rest },
    options.map(o => {
      const opt = typeof o === 'string' ? { value: o, label: o } : o;
      return h('option', { value: opt.value, selected: String(opt.value) === String(value) }, opt.label);
    }));
}

export function toggle(label, { checked = false, onChange = null, id = null, description = null } = {}) {
  const input = h('input', { type: 'checkbox', role: 'switch', class: 'df-switch-input', checked, id, onChange });
  return h('label', { class: 'df-switch' }, input, h('span', { class: 'df-switch-track', 'aria-hidden': 'true' }),
    h('span', { class: 'df-switch-text' }, h('span', {}, label), description ? h('small', {}, description) : null));
}

/** Section card used by settings and studio screens. */
export function section(title, description, ...children) {
  return h('section', { class: 'df-section' },
    h('header', { class: 'df-section-head' }, h('h3', {}, title), description ? h('p', {}, description) : null),
    ...children);
}

/** Simple tabs. Returns { el, select(id) }. */
export function tabs(items, { value, onChange, label = 'Tabs' } = {}) {
  const el = h('div', { class: 'df-tabs', role: 'tablist', 'aria-label': label });
  const render = (current) => {
    replaceChildren(el, items.map(t => h('button', {
      type: 'button', role: 'tab', class: ['df-tab', t.id === current ? 'is-active' : ''],
      'aria-selected': t.id === current ? 'true' : 'false', id: t.domId || null,
      onClick: () => { render(t.id); onChange?.(t.id); }
    }, t.icon ? icon(t.icon, { size: 14 }) : null, t.label)));
  };
  render(value);
  return { el, select: render };
}

export function debounce(fn, ms = 150) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
