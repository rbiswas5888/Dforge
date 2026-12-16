/**
 * "Start here" panel on an empty page: the four ways to begin (describe it to
 * AI, snapshot or paste a website, import a Figma/XD/Sketch file, or a blank
 * frame), so a first-time user never faces a blank void. It disappears as
 * soon as the page has a layer, and can be dismissed.
 */
import { DEVICE_CATEGORIES, DEVICE_PRESETS, devicePreset, deviceSizeLabel } from '../engine/device_presets.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const STYLE = `
.start-panel { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; pointer-events:none; z-index:5;
  /* Dim and soften the canvas so the card reads as the thing to act on.
     Clicks and dropped images still reach the canvas around the card. */
  background:rgba(15,23,42,.32); backdrop-filter:blur(3px) saturate(.9); -webkit-backdrop-filter:blur(3px) saturate(.9);
  animation:startScrimIn .18s ease-out; }
body.theme-dark .start-panel, body:not(.theme-light) .start-panel { background:rgba(0,0,0,.5); }
.start-panel[hidden] { display:none; }
.start-panel-card { position:relative; pointer-events:auto; width:min(720px, calc(100% - 48px)); max-height:calc(100% - 48px); overflow-y:auto;
  background:var(--surface-raised, var(--bg-panel)); border:1px solid var(--border-strong, var(--border-subtle)); border-radius:16px; padding:26px 24px 16px;
  box-shadow:0 0 0 1px rgba(15,23,42,.04), 0 2px 6px rgba(15,23,42,.08), 0 28px 72px rgba(15,23,42,.34);
  color:var(--text-primary); font-size:13px; animation:startCardIn .22s cubic-bezier(.2,.8,.2,1); }
/* A brand-coloured band along the top edge marks it as the starting point. */
.start-panel-card::before { content:""; position:absolute; inset:0 0 auto 0; height:4px; border-radius:16px 16px 0 0; background:linear-gradient(90deg, var(--brand-action, #6366f1), var(--brand-accent, #8b5cf6)); }
.start-panel-head { display:flex; align-items:center; gap:12px; margin-bottom:16px; }
.start-panel-badge { flex:none; width:38px; height:38px; border-radius:10px; display:grid; place-items:center; font-size:18px; color:#fff; background:linear-gradient(135deg, var(--brand-action, #6366f1), var(--brand-accent, #8b5cf6)); box-shadow:0 6px 16px color-mix(in srgb, var(--brand-action, #6366f1) 35%, transparent); }
.start-panel h2 { margin:0 0 2px; font-size:19px; font-weight:650; letter-spacing:-.01em; color:var(--text-primary); }
@keyframes startScrimIn { from { opacity:0; } to { opacity:1; } }
@keyframes startCardIn { from { opacity:0; transform:translateY(8px) scale(.98); } to { opacity:1; transform:none; } }
@media (prefers-reduced-motion: reduce) { .start-panel, .start-panel-card { animation:none; } }
.start-panel .start-sub { margin:0; color:var(--text-secondary); }
.start-panel-grid { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:10px; }
.start-option { display:flex; gap:10px; align-items:flex-start; text-align:left; padding:12px; border-radius:10px; border:1px solid var(--border-subtle); background:var(--bg-surface); color:var(--text-primary); cursor:pointer; font:inherit; transition:border-color .12s, box-shadow .12s, transform .12s; }
button.start-option:hover, button.start-option:focus-visible { border-color:var(--brand-action, var(--border-focus)); background:var(--bg-hover); box-shadow:0 6px 18px rgba(15,23,42,.12); transform:translateY(-1px); outline:none; }
.start-option:focus-visible { box-shadow:0 0 0 3px color-mix(in srgb, var(--brand-action, #6366f1) 30%, transparent); }
.start-option strong { display:block; font-size:13px; margin-bottom:2px; color:var(--text-primary); }
.start-option small { display:block; font-size:12px; color:var(--text-secondary); line-height:1.35; }
.start-option .start-icon { flex:none; width:30px; height:30px; border-radius:8px; display:grid; place-items:center; background:color-mix(in srgb, var(--brand-action, #6366f1) 12%, transparent); color:var(--brand-action, var(--text-primary)); font-size:15px; }
/* AI is the quickest way in: give it the brand colour. */
.start-option[data-start="ai"] { border-color:color-mix(in srgb, var(--brand-action, #6366f1) 45%, var(--border-subtle)); background:color-mix(in srgb, var(--brand-action, #6366f1) 6%, var(--bg-surface)); }
.start-option[data-start="ai"] .start-icon { background:var(--brand-action, #6366f1); color:#fff; }
.start-option.start-blank { grid-column:1 / -1; cursor:default; }
.start-blank > span:last-child { flex:1; min-width:0; }
.start-frame-cats { display:flex; gap:4px; margin-top:8px; flex-wrap:wrap; }
.start-frame-cats button { font:inherit; font-size:12px; padding:3px 9px; border-radius:999px; border:1px solid transparent; background:none; color:var(--text-secondary); cursor:pointer; }
.start-frame-cats button[aria-pressed="true"] { background:var(--bg-active); color:var(--text-primary); }
.start-frame-cats button:hover, .start-frame-cats button:focus-visible { border-color:var(--border-focus); outline:none; }
.start-frames { display:grid; grid-template-columns:repeat(auto-fill, minmax(200px, 1fr)); gap:6px; margin-top:8px; max-height:236px; overflow-y:auto; }
.start-frames button { font:inherit; font-size:12px; text-align:left; padding:6px 9px; border-radius:6px; border:1px solid var(--border-subtle); background:var(--bg-input); color:var(--text-primary); cursor:pointer; }
.start-frames button .start-device-name { display:block; font-weight:500; }
.start-frames button small { display:block; margin-top:1px; font-size:11px; color:var(--text-secondary); font-variant-numeric:tabular-nums; }
.start-frames button:hover, .start-frames button:focus-visible { border-color:var(--border-focus); outline:none; }
.start-panel-foot { display:flex; justify-content:space-between; align-items:center; margin-top:14px; color:var(--text-secondary); font-size:12px; gap:12px; }
.start-panel-foot kbd { font:inherit; padding:1px 5px; border-radius:4px; border:1px solid var(--border-subtle); background:var(--bg-input); color:var(--text-primary); }
.start-panel-foot button { font:inherit; font-size:12px; background:none; border:0; color:var(--text-secondary); cursor:pointer; text-decoration:underline; }
@media (max-width: 760px) { .start-panel-grid { grid-template-columns:1fr; } }
`;

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

/** A frame of a catalogue device's size, made the same way as the frame tool's device list. */
function addBlankFrame(app, deviceId) {
  const d = devicePreset(deviceId);
  if (!d || typeof app.createDeviceFrameOnArtboard !== 'function') return null;
  const frame = app.createDeviceFrameOnArtboard(d.name, d.width, d.height, { deviceId: d.id });
  if (frame) {
    app.renderer.zoomToBounds?.(frame.transform, 1);
    app.renderer.render();
    app.updateLayersTree?.();
  }
  return frame;
}

/** The device buttons of one catalogue category. */
function deviceButtons(categoryId) {
  return DEVICE_PRESETS.filter(d => d.category === categoryId)
    .map(d => devicePreset(d.id))
    .map(d => `<button type="button" data-frame="${esc(d.id)}" title="${esc(`${d.name} · ${d.platform}`)}"><span class="start-device-name">${esc(d.name)}</span><small>${esc(deviceSizeLabel(d))}</small></button>`)
    .join('');
}

export function installStartPanel(app) {
  const wrapper = document.getElementById('canvasWrapper');
  if (!wrapper || document.getElementById('startPanel')) return;
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const mod = isMac ? '⌘' : 'Ctrl+';
  const panel = document.createElement('div');
  panel.className = 'start-panel';
  panel.id = 'startPanel';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="start-panel-card" role="dialog" aria-labelledby="startPanelTitle">
      <div class="start-panel-head"><span class="start-panel-badge" aria-hidden="true">✦</span><div>
        <h2 id="startPanelTitle">Start your design</h2>
        <p class="start-sub">Pick a way in. Everything stays editable, and ${mod}Z undoes any step.</p></div></div>
      <div class="start-panel-grid">
        <button class="start-option" data-start="ai"><span class="start-icon" aria-hidden="true">✦</span><span><strong>Describe it to AI</strong><small>"A login, sign-up and dashboard flow" builds every screen, wired together.</small></span></button>
        <button class="start-option" data-start="snapshot"><span class="start-icon" aria-hidden="true">⤓</span><span><strong>Snapshot a website</strong><small>Turn any web page into layers, or paste HTML or SVG with ${mod}V.</small></span></button>
        <button class="start-option" data-start="import"><span class="start-icon" aria-hidden="true">⇪</span><span><strong>Import a file</strong><small>Figma, Adobe XD, Sketch, SVG or Markdown specs.</small></span></button>
        <div class="start-option start-blank" role="group" aria-label="Blank frame"><span class="start-icon" aria-hidden="true">▭</span><span><strong>Blank frame</strong><small>Start from an empty screen. Pick a device type, then a device: the frame takes its screen size in points, shown with its true resolution in pixels.</small>
          <span class="start-frame-cats" role="toolbar" aria-label="Device type">${DEVICE_CATEGORIES.map((c, i) => `<button type="button" data-frame-cat="${c.id}" aria-pressed="${i === 0}">${esc(c.label)}</button>`).join('')}</span>
          <span class="start-frames" id="startFrameDevices">${deviceButtons(DEVICE_CATEGORIES[0].id)}</span></span></div>
      </div>
      <div class="start-panel-foot">
        <span><kbd>${mod}K</kbd> finds every command · <kbd>?</kbd> shows shortcuts · drop images anywhere</span>
        <button data-start="dismiss">Hide</button>
      </div>
    </div>`;
  wrapper.appendChild(panel);

  let dismissedFor = null; // page id the user hid the panel on
  const update = () => {
    const page = app.engine.getActivePage();
    const empty = !!page && (page.rootIds || []).length === 0;
    const inEditor = !app.workspaceShellView || app.workspaceShellView === 'editor';
    const show = empty && inEditor && dismissedFor !== page?.id && !app.isPresenting;
    if (panel.hidden === show) panel.hidden = !show;
  };

  panel.addEventListener('click', (e) => {
    const cat = e.target.closest('[data-frame-cat]');
    if (cat) {
      panel.querySelectorAll('[data-frame-cat]').forEach(b => b.setAttribute('aria-pressed', String(b === cat)));
      panel.querySelector('#startFrameDevices').innerHTML = deviceButtons(cat.dataset.frameCat);
      return;
    }
    const frame = e.target.closest('[data-frame]');
    if (frame) { addBlankFrame(app, frame.dataset.frame); update(); return; }
    const action = e.target.closest('[data-start]')?.dataset.start;
    if (action === 'ai') {
      app.openAiPanel?.();
      setTimeout(() => document.getElementById('aiPromptInput')?.focus(), 50);
    } else if (action === 'snapshot') {
      app.snapshotFromUrl?.();
    } else if (action === 'import') {
      app.openImportModal?.();
    } else if (action === 'dismiss') {
      dismissedFor = app.engine.getActivePage()?.id;
      update();
    }
  });

  // Cheap check on every render: the page's layer count decides visibility.
  const render = app.renderer.render.bind(app.renderer);
  app.renderer.render = (...args) => { const r = render(...args); update(); return r; };
  app.updateStartPanel = update;
  update();
}
