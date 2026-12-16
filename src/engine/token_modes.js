/**
 * Token modes (Light / Dark / any you add): each token holds a value per
 * mode, the document has an active mode, and any frame can override it
 * (`node.tokenMode`), so light and dark screens sit side by side.
 *
 * Switching mode re-colours every fill, stroke, text colour and shadow bound
 * to a token (tokenId), and — so existing designs work too — any unbound
 * colour that exactly equals a token's value in the previous mode.
 */
import { mapColor } from './remix.js';

const clone = v => JSON.parse(JSON.stringify(v));
const norm = c => String(c || '').trim().toLowerCase();

export function colorTokens(doc) {
  return (doc.tokens || []).flatMap(g => g.tokens || []).filter(t => t.type === 'color');
}

/** Neutral surfaces and text flip between light and dark; brand and status colours keep their hue. */
function lightCounterpart(token) {
  const name = String(token.name || '').toLowerCase();
  if (/brand|accent|primary(?!.*text)|success|danger|warning|error|info|status/.test(name) && !/text|background|bg|surface|border/.test(name)) {
    // Slightly deeper so it still reads on white.
    return mapColor(token.value, c => ({ ...c, l: Math.max(0.25, Math.min(c.l, 0.55)) }));
  }
  return mapColor(token.value, c => ({ ...c, l: 1 - c.l, s: c.s * 0.6 }));
}

/**
 * Makes sure the document has modes. The current values become `dark` when
 * the background tokens are dark (else `light`), and the other mode is
 * generated from them.
 */
export function ensureTokenModes(doc) {
  if (doc.tokenModes?.modes?.length) {
    for (const t of colorTokens(doc)) {
      t.valuesByMode ||= {};
      for (const m of doc.tokenModes.modes) if (t.valuesByMode[m.id] === undefined) t.valuesByMode[m.id] = t.value;
    }
    return doc.tokenModes;
  }
  const tokens = colorTokens(doc);
  const bg = tokens.find(t => /background|bg|surface/i.test(t.name));
  let isDark = true;
  if (bg) { let l = 0; mapColor(bg.value, c => { l = c.l; return c; }); isDark = l < 0.5; }
  const current = isDark ? 'dark' : 'light';
  const other = isDark ? 'light' : 'dark';
  for (const t of tokens) {
    t.valuesByMode = { [current]: t.value, [other]: isDark ? lightCounterpart(t) : mapColor(t.value, c => ({ ...c, l: 1 - c.l })) };
  }
  doc.tokenModes = { modes: [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }], active: current };
  return doc.tokenModes;
}

export function addTokenMode(doc, name, copyFrom) {
  const modes = ensureTokenModes(doc);
  const id = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `mode-${modes.modes.length + 1}`;
  if (modes.modes.some(m => m.id === id)) return id;
  modes.modes.push({ id, name: String(name) });
  for (const t of colorTokens(doc)) t.valuesByMode[id] = t.valuesByMode[copyFrom || modes.active] ?? t.value;
  return id;
}

/** The mode a layer is shown in: the nearest frame override, else the document's. */
export function effectiveMode(doc, page, nodeId) {
  let n = page.nodes[nodeId];
  while (n) {
    if (n.tokenMode) return n.tokenMode;
    n = page.nodes[n.parentId];
  }
  return doc.tokenModes?.active || null;
}

/**
 * Re-colours one subtree from mode `from` to mode `to`. Frames inside that
 * set their own mode are left alone. Returns how many colours changed.
 */
function recolorSubtree(doc, page, rootId, from, to, { matchUnbound = true, stopAtOverride = false } = {}) {
  const tokens = colorTokens(doc);
  const byId = new Map(tokens.map(t => [t.id, t]));
  const byOldValue = new Map();
  for (const t of tokens) {
    const v = norm(t.valuesByMode?.[from]);
    if (v && !byOldValue.has(v)) byOldValue.set(v, t);
  }
  let changed = 0;
  const swap = (holder, key, tokenIdKey = 'tokenId') => {
    if (!holder || typeof holder[key] !== 'string') return;
    const bound = holder[tokenIdKey] ? byId.get(holder[tokenIdKey]) : null;
    const token = bound || (matchUnbound ? byOldValue.get(norm(holder[key])) : null);
    const next = token?.valuesByMode?.[to];
    if (next && norm(next) !== norm(holder[key])) { holder[key] = next; changed++; }
  };
  const walk = (id, isRoot) => {
    const n = page.nodes[id];
    if (!n) return;
    if (!isRoot && stopAtOverride && n.tokenMode) return;
    for (const f of n.style?.fills || []) {
      swap(f, 'color');
      for (const st of f.stops || f.gradientStops || []) swap(st, 'color');
    }
    for (const s of n.style?.strokes || []) swap(s, 'color');
    for (const sh of n.style?.shadows || []) swap(sh, 'color');
    if (n.text) swap(n.text, 'color', 'colorTokenId');
    (n.childIds || []).forEach(c => walk(c, false));
  };
  walk(rootId, true);
  return changed;
}

/** Switches the whole document's mode. Frames with their own mode keep it. */
export function setDocumentMode(doc, modeId, opts = {}) {
  const modes = ensureTokenModes(doc);
  if (!modes.modes.some(m => m.id === modeId)) throw new Error(`Unknown mode "${modeId}".`);
  const from = modes.active;
  if (from === modeId) return 0;
  let changed = 0;
  for (const page of doc.pages || []) {
    for (const rootId of page.rootIds || []) {
      if (page.nodes[rootId]?.tokenMode) continue;
      changed += recolorSubtree(doc, page, rootId, from, modeId, { ...opts, stopAtOverride: true });
    }
  }
  for (const t of colorTokens(doc)) t.value = t.valuesByMode[modeId] ?? t.value;
  modes.active = modeId;
  return changed;
}

/** Shows one frame in a mode (null = follow the document). */
export function setFrameMode(doc, page, frameId, modeId, opts = {}) {
  ensureTokenModes(doc);
  const frame = page.nodes[frameId];
  if (!frame) return 0;
  const from = effectiveMode(doc, page, frameId);
  if (modeId) frame.tokenMode = modeId; else delete frame.tokenMode;
  const to = effectiveMode(doc, page, frameId);
  return from === to ? 0 : recolorSubtree(doc, page, frameId, from, to, { ...opts, stopAtOverride: true });
}

/**
 * Sets a token's value in one mode and re-colours the layers showing that
 * mode which use it.
 */
export function setTokenModeValue(doc, tokenId, modeId, value) {
  ensureTokenModes(doc);
  const token = colorTokens(doc).find(t => t.id === tokenId);
  if (!token) return 0;
  const old = token.valuesByMode[modeId];
  token.valuesByMode[modeId] = value;
  if (doc.tokenModes.active === modeId) token.value = value;
  let changed = 0;
  for (const page of doc.pages || []) {
    for (const n of Object.values(page.nodes || {})) {
      if (effectiveMode(doc, page, n.id) !== modeId) continue;
      const hit = h => {
        if (h && typeof h.color === 'string' && (h.tokenId === tokenId || h.colorTokenId === tokenId || norm(h.color) === norm(old))) {
          if (norm(h.color) !== norm(value)) { h.color = value; changed++; }
        }
      };
      (n.style?.fills || []).forEach(hit);
      (n.style?.strokes || []).forEach(hit);
      (n.style?.shadows || []).forEach(hit);
      if (n.text && (n.text.colorTokenId === tokenId || norm(n.text.color) === norm(old))) {
        if (norm(n.text.color) !== norm(value)) { n.text.color = value; changed++; }
      }
    }
  }
  return changed;
}

export const __test = { lightCounterpart, clone };
