/**
 * Accessible names for controls the app builds without them.
 *
 * Much of the UI is generated as HTML strings, and many icon-only buttons
 * carry only a `title` (which screen readers do not reliably announce) or
 * nothing at all. This watches the DOM and fills in what is missing:
 *
 * - buttons and role="button" elements get an aria-label from their title,
 *   tooltip, data attributes or id;
 * - inspector inputs get an aria-label from the label beside them;
 * - decorative icons inside labelled controls are hidden from assistive tech;
 * - toasts are announced through a polite live region.
 *
 * It never overwrites an aria-label or visible text that is already there.
 */

const INPUT_NAMES = {
  propX: 'X position', propY: 'Y position', propW: 'Width', propH: 'Height',
  propRotation: 'Rotation', propRadius: 'Corner radius', propOpacity: 'Layer opacity',
  propGap: 'Auto layout gap', propPaddingUniform: 'Padding', propBlendMode: 'Blend mode',
  propSizingH: 'Horizontal sizing', propSizingV: 'Vertical sizing',
  propConstraintH: 'Horizontal constraint', propConstraintV: 'Vertical constraint',
  layerSearchInput: 'Search layers'
};

const ALIGN_NAMES = { start: 'top', center: 'middle', end: 'bottom' };
const JUSTIFY_NAMES = { 'flex-start': 'left', start: 'left', center: 'center', 'flex-end': 'right', end: 'right' };

const humanize = value => String(value || '')
  .replace(/^(btn|insp|prop|tool|lbl)(?=[A-Z])/, '')
  .replace(/([a-z])([A-Z])/g, '$1 $2')
  .replace(/[-_]+/g, ' ')
  .trim()
  .replace(/^./, c => c.toUpperCase());

const meaningful = text => /[\p{L}\p{N}]/u.test(String(text || ''));

function cleanTitle(title) {
  // "Frame (F)" stays as is: the shortcut is useful to hear.
  return String(title || '').replace(/\s+/g, ' ').trim();
}

function nameForButton(el) {
  const title = el.getAttribute('title') || el.dataset.tooltip || el.dataset.title;
  if (meaningful(title)) return cleanTitle(title);
  if (el.classList.contains('align-pad-cell') && el.dataset.align) {
    return `Align ${ALIGN_NAMES[el.dataset.align] || el.dataset.align} ${JUSTIFY_NAMES[el.dataset.justify] || el.dataset.justify || ''}`.trim();
  }
  if (el.classList.contains('editor-doc-tab-close')) {
    const tab = el.closest('.editor-doc-tab');
    const tabName = tab?.querySelector('.editor-doc-tab-name, span')?.textContent?.trim();
    return tabName ? `Close ${tabName}` : 'Close tab';
  }
  if (el.dataset.tool) return `${humanize(el.dataset.tool)} tool`;
  if (el.dataset.action) return humanize(el.dataset.action);
  const icon = el.querySelector('[data-icon]')?.dataset.icon;
  if (el.id) return humanize(el.id);
  if (icon) return humanize(icon);
  return '';
}

function nameForInput(el) {
  if (INPUT_NAMES[el.id]) return INPUT_NAMES[el.id];
  const field = el.closest('.prop-field, .paint-row, .props-row, label, .prop-row');
  const label = field?.querySelector('.prop-label, .paint-label, label');
  if (label && label !== el && meaningful(label.textContent)) return label.textContent.trim();
  if (meaningful(el.getAttribute('placeholder'))) return el.getAttribute('placeholder').trim();
  if (el.classList.contains('paint-val-input')) return 'Colour value';
  const titled = el.closest('[title]')?.getAttribute('title');
  if (meaningful(titled)) return cleanTitle(titled);
  if (el.id) return humanize(el.id);
  return '';
}

function hasName(el) {
  if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return true;
  // el.labels searches the whole document, so it is only asked of form fields.
  if (el.matches('input, select, textarea')) return Boolean(el.labels && el.labels.length);
  // Stop at the first readable text: a layer row's textContent includes all
  // of its nested rows, which made this quadratic on large files.
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (meaningful(node.nodeValue)) return true;
  }
  return false;
}

function fix(root) {
  const scope = root instanceof Element ? root : document.body;
  const list = (sel) => {
    const found = [...scope.querySelectorAll(sel)];
    if (scope.matches?.(sel)) found.push(scope);
    return found;
  };
  for (const el of list('button, [role="button"], a[href]')) {
    if (!hasName(el)) {
      const name = nameForButton(el);
      if (name) el.setAttribute('aria-label', name);
    }
    // Icons and glyphs inside a named control are decoration.
    for (const icon of el.querySelectorAll('[data-icon], svg')) {
      if (!icon.hasAttribute('aria-hidden')) icon.setAttribute('aria-hidden', 'true');
    }
  }
  for (const el of list('input:not([type="hidden"]), select, textarea')) {
    if (!hasName(el)) {
      const name = nameForInput(el);
      if (name) el.setAttribute('aria-label', name);
    }
  }
  for (const el of list('[role="button"]:not(button):not([tabindex])')) {
    el.tabIndex = 0;
  }
}

export function installAccessibility() {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;

  // (Toasts are announced by their kit host, a polite live region.)

  // role="button" elements that are not real buttons respond to Enter/Space.
  document.addEventListener('keydown', (event) => {
    const el = event.target;
    if (!(el instanceof HTMLElement) || el.tagName === 'BUTTON') return;
    if (el.getAttribute('role') !== 'button') return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      el.click();
    }
  });

  // The first full pass waits for idle time so it doesn't slow startup.
  const idle = window.requestIdleCallback
    ? cb => window.requestIdleCallback(cb, { timeout: 1500 })
    : cb => setTimeout(cb, 200);
  idle(() => fix(document.body));
  let pending = new Set();
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const added = pending;
    pending = new Set();
    // Only the outermost added elements: fixing one covers everything inside it.
    for (const root of added) {
      if (!root.isConnected) continue;
      let inner = false;
      for (let up = root.parentElement; up; up = up.parentElement) {
        if (added.has(up)) { inner = true; break; }
      }
      if (!inner) fix(root);
    }
  };
  new MutationObserver((records) => {
    for (const record of records) {
      // SVG icons are added inside controls that were already handled.
      for (const node of record.addedNodes) if (node.nodeType === 1 && !(node instanceof SVGElement)) pending.add(node);
    }
    if (pending.size && !scheduled) {
      scheduled = true;
      // Added controls are named on the next frame, before anyone can reach them.
      requestAnimationFrame(flush);
    }
  }).observe(document.body, { childList: true, subtree: true });
}
