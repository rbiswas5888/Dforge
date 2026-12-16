/**
 * Working with the AI agent like a designer works with a junior designer:
 *
 *  1. Explore directions side by side: AI Remix makes N copies and the agent
 *     restyles each in a different direction. "Directions" in the AI panel
 *     does the same for a fresh generation.
 *  2. Leave comments for the agent: pin comments on layers, then "Address
 *     comments" — the agent makes the changes, replies in each thread and
 *     resolves it (reopen it if you disagree).
 *  3. Tweak one, apply everywhere: change one layer by hand, and the editor
 *     offers to make the same change on every layer that looked the same.
 *  4. See progress on the canvas: frames being worked on show a progress bar.
 *
 * The agent can only change the layers a task is about (scoped edits), and
 * each task is one undo step.
 */
import { computeWorldBounds } from '../engine/layout.js';
import { generateId } from '../engine/document.js';
import { buildRemixVariants } from '../engine/remix.js';
import { replyToCommentInDoc, resolveCommentInDoc, normalizeComment } from '../engine/document.js';
import { insertLayerTree, remixSelection } from './standout_features.js';

const page = app => app.engine.getActivePage();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const DEFAULT_DIRECTIONS = [
  'Bold and vibrant: saturated brand colour, heavier and larger headings, strong contrast, confident buttons',
  'Minimal and airy: more whitespace, lighter font weights, muted neutral palette, soft large corner radius',
  'Editorial and premium: serif headings (Georgia), refined dark-on-light palette, tighter letter spacing, thin borders',
  'Playful and friendly: rounded shapes, warm accent colours, larger radius, friendlier copy'
];

export function hasAiProvider(app) {
  const svc = app.ai?.service;
  if (!svc) return false;
  if (svc.activeProviderName === 'dual_reasoning') return true;
  const p = svc.getProvider?.();
  return !!p && p.isConfigured !== false;
}

// --- prompt helpers -------------------------------------------------------------

/** A compact, model-friendly outline of a layer tree (ids, roles, styles, text). */
export function describeTree(pg, rootId, maxNodes = 90) {
  const lines = [];
  const walk = (id, depth) => {
    if (lines.length >= maxNodes) return;
    const n = pg.nodes[id];
    if (!n) return;
    const s = n.style || {};
    const bits = [`${'  '.repeat(depth)}- ${n.id} ${n.type} "${String(n.name || '').slice(0, 40)}" ${Math.round(n.transform?.width || 0)}×${Math.round(n.transform?.height || 0)}`];
    const fill = (s.fills || []).find(f => f.visible !== false);
    if (fill) bits.push(fill.type === 'solid' ? `fill ${fill.color}` : `fill ${fill.type}`);
    const stroke = (s.strokes || [])[0];
    if (stroke) bits.push(`stroke ${stroke.color} ${stroke.width || 1}px`);
    if (s.cornerRadius) bits.push(`radius ${typeof s.cornerRadius === 'number' ? s.cornerRadius : 'mixed'}`);
    if (n.layout?.mode && n.layout.mode !== 'none') bits.push(`${n.layout.mode} gap ${n.layout.gap || 0} pad ${n.layout.paddingTop || 0}`);
    if (n.text) bits.push(`text "${String(n.text.content || '').slice(0, 80).replace(/\n/g, ' ')}" ${n.text.fontFamily || 'Inter'} ${n.text.fontSize || 16}/${n.text.fontWeight || 400} ${n.text.color || ''}`);
    lines.push(bits.join(' · '));
    (n.childIds || []).forEach(c => walk(c, depth + 1));
  };
  walk(rootId, 0);
  return lines.join('\n');
}

function subtreeIds(pg, rootId, out = new Set()) {
  const n = pg.nodes[rootId];
  if (!n) return out;
  out.add(rootId);
  (n.childIds || []).forEach(c => subtreeIds(pg, c, out));
  return out;
}

const SCOPE_RULES = `Rules:
- Use only UpdateNode (nodeId + patch), CreateNode (with parentId inside the listed layers) and DeleteNode.
- Only touch the layer ids listed above. Keep every id. Do not move or resize the top-level frames.
- Patches are partial node objects, e.g. {"style":{"fills":[{"type":"solid","color":"#2563eb","opacity":1}],"cornerRadius":12}} or {"text":{"fontWeight":"700","color":"#0f172a"}}.`;

/**
 * Asks the agent for edits limited to some layers, and applies them as one
 * undo step. Operations outside the scope are dropped.
 */
export async function runScopedAiEdit(app, { prompt, rootIds, label = 'AI edit', progress = null }) {
  const svc = app.ai.service;
  const pg = page(app);
  const allowed = new Set();
  rootIds.forEach(id => subtreeIds(pg, id, allowed));
  const roots = new Set(rootIds);
  app.engine.setSelection(rootIds);
  const { plan } = await svc.plan(prompt, p => progress?.update(p?.message || 'Working…', p?.step && p?.total ? p.step / p.total : null));
  const kept = [];
  let dropped = 0;
  for (const raw of plan.operations || []) {
    const op = { ...raw };
    const type = op.type || op.op;
    if ((type === 'UpdateNode' || type === 'updateNode') && allowed.has(op.nodeId)) {
      const patch = JSON.parse(JSON.stringify(op.patch || op.payload || {}));
      delete patch.id; delete patch.parentId; delete patch.childIds; delete patch.type;
      if (roots.has(op.nodeId) && patch.transform) { delete patch.transform.x; delete patch.transform.y; delete patch.transform.width; delete patch.transform.height; }
      op.patch = patch; delete op.payload;
      kept.push(op);
    } else if ((type === 'CreateNode' || type === 'createNode') && allowed.has(op.parentId)) {
      if (op.id) allowed.add(op.id);
      delete op.pageId;
      kept.push(op);
    } else if ((type === 'DeleteNode' || type === 'deleteNode') && allowed.has(op.nodeId) && !roots.has(op.nodeId)) {
      kept.push(op);
    } else dropped++;
  }
  if (!kept.length) return { applied: 0, dropped, explanation: plan.explanation || '' };
  app.ai.executePlan({ ...plan, operations: kept, intent: label });
  app.renderer.render();
  app.updateInspector?.();
  app.updateLayersTree?.();
  return { applied: kept.length, dropped, explanation: plan.explanation || '' };
}

// --- on-canvas progress -----------------------------------------------------------

const overlays = new Set();

/** Progress bars drawn over the frames the agent is working on (or a placeholder box). */
export function showCanvasProgress(app, { rootIds = [], box = null, label = 'Working…', onStop = null } = {}) {
  const wrapper = document.getElementById('canvasWrapper');
  const els = [];
  const targets = rootIds.length ? rootIds.map(id => ({ id })) : [{ box }];
  for (const t of targets) {
    const el = document.createElement('div');
    el.className = 'ai-canvas-progress';
    el.setAttribute('role', 'status');
    el.innerHTML = `<div class="ai-canvas-progress-shade"></div><div class="ai-canvas-progress-card"><span class="ai-canvas-progress-label">${esc(label)}</span><div class="ai-canvas-progress-track"><div class="ai-canvas-progress-bar"></div></div>${onStop ? '<button type="button" class="ai-canvas-progress-stop">Stop</button>' : ''}</div>`;
    el.querySelector('.ai-canvas-progress-stop')?.addEventListener('click', () => onStop());
    wrapper?.appendChild(el);
    els.push({ el, target: t });
  }
  const handle = {
    place() {
      const rect = wrapper.getBoundingClientRect();
      for (const { el, target } of els) {
        const b = target.id ? computeWorldBounds(page(app), target.id) : target.box;
        if (!b) { el.style.display = 'none'; continue; }
        const a = app.renderer.canvasToScreen(b.x, b.y);
        const z = app.renderer.zoom;
        Object.assign(el.style, { display: 'block', left: `${a.x - rect.left}px`, top: `${a.y - rect.top}px`, width: `${Math.max(140, b.width * z)}px`, height: `${Math.max(60, b.height * z)}px` });
      }
    },
    update(text, fraction = null) {
      for (const { el } of els) {
        if (text) el.querySelector('.ai-canvas-progress-label').textContent = text;
        const bar = el.querySelector('.ai-canvas-progress-bar');
        if (fraction == null) bar.classList.add('is-indeterminate');
        else { bar.classList.remove('is-indeterminate'); bar.style.width = `${Math.round(Math.max(0.05, Math.min(1, fraction)) * 100)}%`; }
      }
    },
    done() { els.forEach(({ el }) => el.remove()); overlays.delete(handle); }
  };
  overlays.add(handle);
  handle.update(label, null);
  handle.place();
  return handle;
}

// --- 1. directions side by side ----------------------------------------------------

/**
 * AI Remix: copies of the selected layer beside it, each restyled by the agent
 * in its own direction. Without an AI provider it falls back to the quick
 * rule-based Remix.
 */
export async function aiRemix(app, { count = 3, directions = null, brief = '' } = {}) {
  const pg = page(app);
  const sel = app.engine.getSelection();
  if (sel.length !== 1) { app.showToast('Select one frame to explore directions', 'warning'); return []; }
  if (!hasAiProvider(app)) {
    app.showToast('No AI provider connected — made quick rule-based variations instead', 'info', 3500);
    return remixSelection(app);
  }
  const dirs = (directions && directions.length ? directions : DEFAULT_DIRECTIONS).slice(0, Math.max(1, Math.min(6, count)));
  const sourceId = sel[0];
  const variants = buildRemixVariants(pg, sourceId, { kinds: dirs.map(() => 'copy'), makeId: generateId });
  variants.forEach((v, i) => { v.nodes[0].name = `${pg.nodes[sourceId].name} — ${dirs[i].split(':')[0]}`; });
  const ids = insertLayerTree(app, variants.flatMap(v => v.nodes), variants.map(v => v.rootId), `Explore ${variants.length} direction(s)`, pg.nodes[sourceId].parentId || null);
  const progress = showCanvasProgress(app, { rootIds: ids, label: 'Exploring directions…', onStop: () => app.ai.service.cancel() });
  try {
    const prompt = `Restyle each copy below into a clearly different design direction. Keep the content and structure recognisable, change the visual style.${brief ? `\nDesigner's brief: ${brief}` : ''}

${variants.map((v, i) => `Copy ${i + 1} (top-level frame ${v.rootId}) — direction: ${dirs[i]}\nLayers:\n${describeTree(page(app), v.rootId)}`).join('\n\n')}

${SCOPE_RULES}`;
    const r = await runScopedAiEdit(app, { prompt, rootIds: ids, label: 'Explore directions', progress });
    app.showToast(r.applied ? `${ids.length} directions ready side by side (${r.applied} changes). ⌘Z undoes the restyle.` : 'The agent returned no usable changes; the copies are unchanged', r.applied ? 'success' : 'warning', 4000);
  } catch (err) {
    app.showToast(`Directions: ${err.message}`, 'error', 4500);
  } finally {
    progress.done();
  }
  return ids;
}

// --- 2. comments for the agent ----------------------------------------------------

export function openCommentsForAgent(app) {
  const pg = page(app);
  return (app.engine.doc.comments || []).map(normalizeComment)
    .filter(c => !c.resolved && (!c.pageId || c.pageId === pg.id) && !(c.messages.at(-1)?.author || '').startsWith('DesignForge AI'));
}

function commentTarget(app, c) {
  const pg = page(app);
  if (c.nodeId && pg.nodes[c.nodeId]) return c.nodeId;
  const hit = app.renderer.hitTest?.(c.x, c.y);
  const id = typeof hit === 'string' ? hit : hit?.id;
  return id && pg.nodes[id] ? id : null;
}

function rootOf(pg, id) {
  let n = pg.nodes[id];
  while (n?.parentId && pg.nodes[n.parentId]) n = pg.nodes[n.parentId];
  return n?.id || id;
}

/** The agent works through the open comments on this page, replies in each thread and resolves it. */
export async function addressComments(app) {
  const comments = openCommentsForAgent(app);
  if (!comments.length) { app.showToast('No open comments on this page. Press C and click a layer to leave one for the agent.', 'info', 3500); return null; }
  if (!hasAiProvider(app)) { app.showToast('Connect an AI provider (Settings › Keys & endpoints) to let the agent address comments', 'warning', 4000); return null; }
  const pg = page(app);
  const targets = comments.map(c => ({ c, target: commentTarget(app, c) }));
  const roots = [...new Set(targets.map(t => (t.target ? rootOf(pg, t.target) : null)).filter(Boolean))];
  if (!roots.length) { app.showToast('Pin the comments on a layer so the agent knows what they are about', 'warning'); return null; }
  const progress = showCanvasProgress(app, { rootIds: roots, label: `Addressing ${comments.length} comment(s)…`, onStop: () => app.ai.service.cancel() });
  try {
    const prompt = `You are a designer on the team. Make the changes these review comments ask for.

${targets.map(({ c, target }, i) => `Comment ${i + 1}${target ? ` on layer ${target} ("${pg.nodes[target].name}")` : ''}: ${c.messages.map(m => `${m.author}: ${m.text}`).join(' / ')}`).join('\n')}

Layers you may change:
${roots.map(r => describeTree(pg, r, 120)).join('\n')}

${SCOPE_RULES}`;
    const r = await runScopedAiEdit(app, { prompt, rootIds: roots, label: 'Address comments', progress });
    const summary = (r.explanation || '').replace(/\s+/g, ' ').slice(0, 280);
    app.engine.transact('AI replied to comments', () => {
      for (const { c } of targets) {
        replyToCommentInDoc(app.engine.doc, c.id, { author: 'DesignForge AI', text: r.applied ? `Done${summary ? `: ${summary}` : '.'} Reopen this thread if it needs another pass.` : 'I could not make a change for this one. Can you say more, or pin it on the layer?' });
        if (r.applied) resolveCommentInDoc(app.engine.doc, c.id, true);
      }
    });
    app.renderer.render();
    app.showToast(r.applied ? `Addressed ${comments.length} comment(s) with ${r.applied} change(s) — replies are in the threads` : 'The agent made no changes; it replied in the threads', r.applied ? 'success' : 'warning', 4000);
    return r;
  } catch (err) {
    app.showToast(`Comments: ${err.message}`, 'error', 4500);
    return null;
  } finally {
    progress.done();
  }
}

// --- 3. tweak one, apply everywhere --------------------------------------------------

const STYLE_ROOTS = ['style', 'text', 'layout', 'opacity', 'clipContent', 'transform.width', 'transform.height', 'transform.rotation'];
const SKIP = new Set(['text.content', 'layout.mode']);

function leafPaths(obj, prefix = '') {
  const out = {};
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) { out[prefix] = obj; return out; }
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    // Lists (fills, strokes, shadows) are compared and copied whole.
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, leafPaths(v, p));
    else out[p] = v;
  }
  return out;
}

function styleSnapshot(node) {
  const flat = {};
  for (const root of STYLE_ROOTS) {
    const [a, b] = root.split('.');
    const v = b ? node[a]?.[b] : node[a];
    if (v === undefined) continue;
    Object.assign(flat, b ? { [root]: v } : leafPaths(v, a));
  }
  for (const k of Object.keys(flat)) if (SKIP.has(k)) delete flat[k];
  return flat;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function setPath(node, path, value) {
  const keys = path.split('.');
  let o = node;
  for (let i = 0; i < keys.length - 1; i++) { if (!o[keys[i]] || typeof o[keys[i]] !== 'object') o[keys[i]] = {}; o = o[keys[i]]; }
  o[keys.at(-1)] = JSON.parse(JSON.stringify(value ?? null));
}

/** Layers that looked exactly like the tweaked one did before the change (same type, same old values). */
export function findSimilar(pg, tweak) {
  return Object.values(pg.nodes).filter(n => {
    if (n.id === tweak.nodeId || n.type !== tweak.type) return false;
    const snap = styleSnapshot(n);
    return tweak.changes.every(ch => same(snap[ch.path], ch.before)) && tweak.changes.some(ch => !same(snap[ch.path], ch.after));
  }).map(n => n.id);
}

export function applyTweakEverywhere(app, tweak = app._lastTweak) {
  if (!tweak) { app.showToast('Change a layer first, then apply the change everywhere', 'info'); return 0; }
  const pg = page(app);
  const ids = findSimilar(pg, tweak);
  if (!ids.length) { app.showToast('No other layers look like that one did', 'info'); return 0; }
  app.engine.transact(`Apply change to ${ids.length} similar layer(s)`, () => {
    for (const id of ids) for (const ch of tweak.changes) setPath(pg.nodes[id], ch.path, ch.after);
  });
  hideSuggestion();
  app.renderer.render();
  app.updateInspector?.();
  app.showToast(`Applied to ${ids.length} similar layer(s) — ⌘Z to undo`, 'success', 2500);
  return ids.length;
}

let suggestionEl = null;
let suggestionTimer = null;
function hideSuggestion() { suggestionEl?.remove(); suggestionEl = null; clearTimeout(suggestionTimer); }

function suggest(app, tweak, count) {
  hideSuggestion();
  const wrapper = document.getElementById('canvasWrapper');
  if (!wrapper) return;
  suggestionEl = document.createElement('div');
  suggestionEl.className = 'ai-tweak-suggestion';
  suggestionEl.setAttribute('role', 'status');
  const what = tweak.changes.map(c => c.path.split('.').slice(-1)[0]).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3).join(', ');
  suggestionEl.innerHTML = `<span>Apply this ${esc(what)} change to <strong>${count}</strong> similar layer${count === 1 ? '' : 's'}?</span><button type="button" data-tweak="apply">Apply everywhere</button><button type="button" data-tweak="dismiss" aria-label="Dismiss">×</button>`;
  suggestionEl.querySelector('[data-tweak="apply"]').addEventListener('click', () => applyTweakEverywhere(app, tweak));
  suggestionEl.querySelector('[data-tweak="dismiss"]').addEventListener('click', hideSuggestion);
  wrapper.appendChild(suggestionEl);
  suggestionTimer = setTimeout(hideSuggestion, 12000);
}

function installTweakTracker(app) {
  const seen = new Map(); // node id → style snapshot when last seen selected
  app.onEngineEvent((type) => {
    const pg = page(app);
    const sel = app.engine.getSelection().slice(0, 25);
    if (type === 'update-node' && sel.length === 1) {
      const node = pg?.nodes[sel[0]];
      const before = seen.get(sel[0]);
      if (node && before) {
        const after = styleSnapshot(node);
        const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
        const changes = [...paths].filter(p => !same(before[p], after[p])).map(p => ({ path: p, before: before[p], after: after[p] }));
        if (changes.length && changes.length <= 12) {
          const tweak = { nodeId: node.id, type: node.type, changes };
          app._lastTweak = tweak;
          const n = findSimilar(pg, tweak).length;
          if (n > 0 && !app.isPresenting) suggest(app, tweak, n); else hideSuggestion();
        }
      }
    }
    if (['selection-change', 'update-node', 'undo', 'redo', 'transaction'].includes(type)) {
      seen.clear();
      for (const id of sel) if (pg?.nodes[id]) seen.set(id, styleSnapshot(pg.nodes[id]));
    }
  });
}

// --- directions on a fresh generation, and canvas progress for every AI run ----------

function installPanelControls(app) {
  const gen = document.getElementById('btnAiGenerate');
  const row = gen?.parentElement;
  if (!row || document.getElementById('aiAgentRow')) return;
  const bar = document.createElement('div');
  bar.id = 'aiAgentRow';
  bar.className = 'ai-agent-row';
  bar.innerHTML = `
    <label title="Generate this many design directions side by side">Directions
      <select id="aiDirections" aria-label="Number of design directions"><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option></select>
    </label>
    <button type="button" id="btnAiRemix" title="Restyle the selected frame in several directions, side by side">Explore directions</button>
    <button type="button" id="btnAiComments" title="Let the agent act on the open comments on this page">Address comments</button>`;
  row.after(bar);
  bar.querySelector('#btnAiRemix').addEventListener('click', () => aiRemix(app, { count: Math.max(2, Number(bar.querySelector('#aiDirections').value) || 3), brief: document.getElementById('aiPromptInput')?.value.trim() || '' }));
  bar.querySelector('#btnAiComments').addEventListener('click', () => addressComments(app));
  const updateCount = () => {
    const n = openCommentsForAgent(app).length;
    bar.querySelector('#btnAiComments').textContent = n ? `Address ${n} comment${n === 1 ? '' : 's'}` : 'Address comments';
  };
  app.onEngineEvent(updateCount);
  updateCount();
}

function installGenerationHooks(app) {
  // Progress on the canvas while the agent drafts a plan.
  const originalGenerate = app.handleAiGenerate.bind(app);
  app.handleAiGenerate = async (...args) => {
    const sel = app.engine.getSelection();
    const pg = page(app);
    const roots = [...new Set(sel.map(id => rootOf(pg, id)))];
    let box = null;
    if (!roots.length) {
      let right = 0, top = 0;
      for (const id of pg.rootIds) { const b = computeWorldBounds(pg, id); if (b) { right = Math.max(right, b.x + b.width); top = Math.min(top, b.y); } }
      box = { x: pg.rootIds.length ? right + 120 : 0, y: top, width: 1440, height: 900 };
    }
    const progress = showCanvasProgress(app, { rootIds: roots, box, label: 'Designing…', onStop: () => app.ai?.service?.cancel?.() });
    const text = document.getElementById('aiProgressText');
    const observer = text ? new MutationObserver(() => progress.update(text.textContent.trim() || 'Designing…')) : null;
    observer?.observe(text, { childList: true, characterData: true, subtree: true });
    try { return await originalGenerate(...args); } finally { observer?.disconnect(); progress.done(); }
  };

  // After applying, explore extra directions beside the new design.
  const originalApply = app.handleAiApply.bind(app);
  app.handleAiApply = (...args) => {
    const pg = page(app);
    const before = new Set(pg.rootIds);
    const r = originalApply(...args);
    const directions = Number(document.getElementById('aiDirections')?.value || 1);
    const fresh = page(app).rootIds.filter(id => !before.has(id) && page(app).nodes[id]?.type === 'frame');
    if (directions > 1 && fresh.length) {
      app.engine.setSelection([fresh[0]]);
      setTimeout(() => aiRemix(app, { count: directions - 1, brief: document.getElementById('aiPromptInput')?.value.trim() || '' }), 50);
    }
    return r;
  };
}

const STYLE = `
.ai-canvas-progress { position:absolute; pointer-events:none; z-index:6; border-radius:8px; outline:2px solid rgba(139,92,246,.85); outline-offset:2px; }
.ai-canvas-progress-shade { position:absolute; inset:0; border-radius:8px; background:linear-gradient(110deg, rgba(139,92,246,.06) 30%, rgba(139,92,246,.18) 50%, rgba(139,92,246,.06) 70%); background-size:200% 100%; animation:ai-shimmer 1.6s linear infinite; }
.ai-canvas-progress-card { position:absolute; left:8px; top:8px; pointer-events:auto; display:flex; align-items:center; gap:8px; background:var(--bg-panel); color:var(--text-primary); border:1px solid var(--border-subtle); border-radius:8px; padding:6px 8px; font-size:12px; box-shadow:0 6px 20px rgba(0,0,0,.3); max-width:calc(100% - 16px); }
.ai-canvas-progress-label { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:260px; }
.ai-canvas-progress-track { width:90px; height:4px; border-radius:2px; background:var(--bg-input); overflow:hidden; flex:none; }
.ai-canvas-progress-bar { height:100%; width:30%; background:#8b5cf6; border-radius:2px; transition:width .3s; }
.ai-canvas-progress-bar.is-indeterminate { animation:ai-indeterminate 1.2s ease-in-out infinite; }
.ai-canvas-progress-stop { font:inherit; font-size:11px; padding:2px 8px; border-radius:5px; border:1px solid var(--border-subtle); background:var(--bg-input); color:var(--text-primary); cursor:pointer; }
@keyframes ai-shimmer { to { background-position:-200% 0; } }
@keyframes ai-indeterminate { 0% { transform:translateX(-100%); } 100% { transform:translateX(330%); } }
@media (prefers-reduced-motion: reduce) { .ai-canvas-progress-shade, .ai-canvas-progress-bar.is-indeterminate { animation:none; } }
.ai-tweak-suggestion { position:absolute; left:50%; bottom:84px; transform:translateX(-50%); z-index:7; display:flex; align-items:center; gap:10px; background:var(--bg-panel); color:var(--text-primary); border:1px solid var(--border-focus); border-radius:10px; padding:8px 10px 8px 14px; font-size:12px; box-shadow:0 10px 30px rgba(0,0,0,.35); }
.ai-tweak-suggestion button { font:inherit; font-size:12px; border-radius:6px; padding:4px 10px; border:1px solid var(--border-subtle); background:var(--bg-surface); color:var(--text-primary); cursor:pointer; }
.ai-tweak-suggestion button[data-tweak="apply"] { background:#6d28d9; border-color:#6d28d9; color:#fff; }
.ai-agent-row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; padding:0 12px 10px; font-size:11px; color:var(--text-secondary); }
.ai-agent-row label { display:flex; align-items:center; gap:4px; }
.ai-agent-row select, .ai-agent-row button { font:inherit; font-size:11px; padding:4px 8px; border-radius:6px; border:1px solid var(--border-subtle); background:var(--bg-input); color:var(--text-primary); cursor:pointer; }
`;

export function installAiAgentWorkflows(app) {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  // Keep progress bars on their frames while the canvas pans and zooms.
  const render = app.renderer.render.bind(app.renderer);
  app.renderer.render = (...a) => { const r = render(...a); overlays.forEach(o => o.place()); return r; };

  installTweakTracker(app);
  installPanelControls(app);
  installGenerationHooks(app);

  // Right-click and ⌘K.
  app.addContextMenuItems?.([{ id: 'ctxAiRemix', label: 'Explore directions with AI', when: c => c.count === 1, run: () => aiRemix(app) }], { after: 'ctxRemix' });
  app.extraPaletteCommands = [...(app.extraPaletteCommands || []),
    { id: 'act_ai_directions', title: 'Explore directions with AI (side by side)', category: 'AI', icon: 'Sparkles', action: () => aiRemix(app) },
    { id: 'act_ai_comments', title: 'Let AI address open comments', category: 'AI', icon: 'MessageSquare', action: () => addressComments(app) },
    { id: 'act_apply_everywhere', title: 'Apply my last change to similar layers', category: 'Action', icon: 'Wand2', action: () => applyTweakEverywhere(app) }
  ];
  Object.assign(app, {
    aiRemix: opts => aiRemix(app, opts),
    addressCommentsWithAi: () => addressComments(app),
    applyTweakEverywhere: () => applyTweakEverywhere(app),
    showCanvasProgress: opts => showCanvasProgress(app, opts)
  });
}
