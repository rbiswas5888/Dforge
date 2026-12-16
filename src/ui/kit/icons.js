/**
 * Draws interface icons into the shell.
 *
 *   <span data-icon="Moon" data-icon-size="16"></span>
 *   <span data-icon="Palette" data-icon-label="Colour"></span>
 *
 * Each (icon, size) is built once and cloned after that. Elements with
 * data-icon-label are announced to screen readers; all others are decorative.
 * The name is an interface name (APP_ICON_ALIASES) or a Material base name.
 */
import { APP_ICON_ALIASES, APP_ICON_PATHS } from './app-icons.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const cache = new Map();
const mounted = new WeakMap();

export const resolveIconBase = (name) => APP_ICON_ALIASES[name] || (APP_ICON_PATHS[name] ? name : null);
export const hasIcon = (name) => Boolean(resolveIconBase(name));
export const iconNames = () => Object.keys(APP_ICON_ALIASES).sort();

/** SVG markup string for an icon (for innerHTML contexts). */
export function iconSvg(name, size = 16) {
  const base = resolveIconBase(name);
  if (!base) return '';
  return `<svg xmlns="${SVG_NS}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" focusable="false" aria-hidden="true">${APP_ICON_PATHS[base]}</svg>`;
}

function template(name, size) {
  const base = resolveIconBase(name);
  if (!base) return null;
  const key = `${base}|${size}`;
  let fragment = cache.get(key);
  if (!fragment) {
    const tpl = document.createElement('template');
    tpl.innerHTML = iconSvg(name, size);
    fragment = tpl.content;
    cache.set(key, fragment);
  }
  return fragment;
}

function mountIcon(el) {
  if (!(el instanceof HTMLElement)) return;
  const name = el.dataset.icon;
  if (!name) return;
  const size = Number(el.dataset.iconSize) || 16;
  const wanted = `${name}|${size}`;
  if (mounted.get(el) === wanted && el.firstElementChild) return;
  const fragment = template(name, size);
  if (!fragment) {
    console.error(`Unknown icon: ${name}`);
    return;
  }
  el.classList.add('app-icon');
  el.style.setProperty('--icon-size', `${size}px`);
  const label = el.dataset.iconLabel;
  if (label) {
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', label);
    el.removeAttribute('aria-hidden');
  } else {
    el.setAttribute('aria-hidden', 'true');
  }
  el.replaceChildren(fragment.cloneNode(true));
  mounted.set(el, wanted);
}

let documentObserver = null;

/** Draw every [data-icon] in `container` and keep drawing icons added later. */
export function mountAppIcons(container = document.body) {
  const scan = (node) => {
    if (node.nodeType !== Node.ELEMENT_NODE || node instanceof SVGElement) return;
    if (node.matches('[data-icon]')) mountIcon(node);
    node.querySelectorAll('[data-icon]').forEach(mountIcon);
  };
  scan(container);
  if (documentObserver && document.body.contains(container)) return () => {};
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') mountIcon(record.target);
      else record.addedNodes.forEach(scan);
    }
  });
  observer.observe(container, { attributes: true, attributeFilter: ['data-icon', 'data-icon-size'], childList: true, subtree: true });
  if (container === document.body) documentObserver = observer;
  return () => {
    observer.disconnect();
    if (documentObserver === observer) documentObserver = null;
  };
}

export function remountAllIcons() {
  document.querySelectorAll('[data-icon]').forEach(el => { mounted.delete(el); mountIcon(el); });
}
