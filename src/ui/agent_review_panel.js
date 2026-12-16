/**
 * Agent changes: the designer's side of agent work.
 *
 * - A mode switch (Suggest / Assisted / Autonomous) for this file.
 * - "Waiting for approval": proposals an agent made that change nothing until
 *   approved (every change in Suggest mode; deletes and token edits always).
 * - "Applied, needs review": Assisted-mode changes already on the canvas,
 *   which the designer keeps or reverts.
 * - Recent activity, and outlines on the canvas around the layers agents
 *   changed and have not been reviewed yet.
 *
 * Talks to the owner-only review API (/api/agents/...), which needs this
 * browser's owner key. Agents never hold that key, so they cannot approve
 * their own work.
 */
import { computeWorldBounds } from '../engine/layout.js';

const MODES = [
  { id: 'suggest', label: 'Suggest', hint: 'Agents propose; nothing changes until you approve.' },
  { id: 'assisted', label: 'Assisted', hint: 'Safe changes apply now and wait for you to keep or revert them. Deletes and token edits wait for approval.' },
  { id: 'autonomous', label: 'Autonomous', hint: 'Safe changes apply without review. Deletes and token edits still wait for approval.' }
];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = iso => {
  if (!iso) return '';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

export function installAgentReviewPanel(app) {
  const state = { data: null, error: null, connections: null, open: false, loading: false, focus: null, timer: null };

  // ---------------------------------------------------------------- toolbar
  const button = document.createElement('button');
  button.id = 'btnAgentReview';
  button.className = 'menu-dropdown-btn agent-review-btn';
  button.title = 'Agent changes: review what AI agents proposed and changed';
  button.innerHTML = '<span data-icon="Bot"></span> Agents <span class="agent-review-badge" id="agentReviewBadge" hidden>0</span>';
  const slot = document.getElementById('ui3ShareSlot');
  const share = document.getElementById('btnTopShare');
  if (slot) slot.prepend(button);
  else if (share?.parentElement) share.parentElement.insertBefore(button, share);
  else document.body.appendChild(button);

  // ---------------------------------------------------------------- panel
  const panel = document.createElement('aside');
  panel.id = 'agentReviewPanel';
  panel.className = 'agent-review-panel';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Agent changes');
  panel.innerHTML = '<div data-part="review"></div><section class="agent-connections" data-part="connections"></section>';
  const reviewPart = panel.querySelector('[data-part="review"]');
  const connPart = panel.querySelector('[data-part="connections"]');
  document.body.appendChild(panel);

  // Outlines around agent-changed layers, inside the canvas area.
  const wrapper = document.getElementById('canvasWrapper');
  const overlay = document.createElement('div');
  overlay.id = 'agentHighlights';
  overlay.className = 'agent-highlights';
  (wrapper || document.body).appendChild(overlay);

  const projectId = () => app.doc?.id;
  const reviewer = () => app.collabClient?.currentUser?.name || 'Owner';

  async function api(path, body) {
    const id = projectId();
    if (!id) throw new Error('No file is open.');
    const resp = await fetch(`/api/agents/${encodeURIComponent(id)}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'x-collab-owner-key': app.collabClient?.ownerKey?.() || '' },
      body: body ? JSON.stringify({ by: reviewer(), ...body }) : undefined
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 403 || resp.status === 404) throw Object.assign(new Error(data.error || 'Not available.'), { status: resp.status });
    return data;
  }

  // Several refreshes can overlap (an action, and the live event it causes);
  // only the newest request's answer is shown, so a slow older one cannot
  // put stale items back on screen.
  let latest = 0;
  async function refresh() {
    const mine = ++latest;
    state.loading = true;
    let data = null, error = null;
    try {
      data = await api('review');
    } catch (err) {
      error = err.status ? err.message : 'Agent review needs the DesignForge server. Start it with "npm start".';
    }
    if (mine !== latest) return;
    state.data = data;
    state.error = error;
    state.loading = false;
    render();
  }
  // Remote connections: who may reach this file from outside this machine.
  // Rendered on its own, so live agent activity does not wipe a half-typed form.
  let latestConn = 0;
  async function refreshConnections() {
    const mine = ++latestConn;
    let c = null;
    try { c = await api('connections'); } catch { c = null; }
    if (mine !== latestConn) return;
    state.connections = c;
    renderConnections();
  }

  function renderConnections() {
    const c = state.connections;
    if (!c || state.error) { connPart.innerHTML = ''; return; }
    if (!c.enabled) {
      connPart.innerHTML = `<h4>Remote connections</h4><p class="agent-review-empty">${esc(c.message)}</p>`;
      return;
    }
    const active = c.grants.filter(g => g.active);
    const levels = { read: 'Can view', edit: 'Can edit', edit_delete: 'Can edit and delete' };
    connPart.innerHTML = `
      <h4>Remote connections <span>${active.length}</span></h4>
      <p class="agent-review-hint">Agents elsewhere connect to <code>${esc(c.url)}</code> and sign in with your identity provider. They reach this file only if you add them here. Deletes still wait for your approval.</p>
      ${active.length ? `<ul class="agent-review-activity">${active.map(g => `
        <li data-grant="${esc(g.id)}"><span>${esc(g.label || (g.subject === '*' ? `Everyone in ${g.tenant}` : g.subject))}</span>
          ${esc(levels[g.access] || g.access)}${g.tenant && g.subject !== '*' ? ` · ${esc(g.tenant)}` : ''}${g.expiresAt ? ` · until ${esc(new Date(g.expiresAt).toLocaleDateString())}` : ''}
          <button class="agent-review-link" data-act="revoke-conn" data-id="${esc(g.id)}">Remove</button></li>`).join('')}</ul>` : '<p class="agent-review-empty">No one outside this machine can reach this file.</p>'}
      ${c.sessions.length ? `<p class="agent-review-hint">${c.sessions.length} connected now.</p>` : ''}
      <form class="agent-connect-form" data-role="connect">
        <input name="subject" placeholder="User id (sub), or * for everyone in the org" autocomplete="off" required>
        <input name="tenant" placeholder="Organization id (${esc(c.tenantClaim)})" autocomplete="off">
        <select name="access"><option value="read">Can view</option><option value="edit" selected>Can edit</option><option value="edit_delete">Can edit and delete</option></select>
        <button type="submit" class="primary">Add</button>
      </form>`;
  }

  connPart.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = /** @type {HTMLFormElement} */ (e.target);
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      const out = await api('connections', { subject: data.subject, tenant: data.tenant, access: data.access });
      if (out.status !== 'ok') { app.showToast?.(out.message || 'Could not add that connection.', 'error', 5000); return; }
      app.showToast?.('Connection added', 'success', 2000);
    } catch (err) {
      app.showToast?.(err.message, 'error');
    }
    refreshConnections();
  });

  const refreshSoon = () => { clearTimeout(state.timer); state.timer = setTimeout(refresh, 150); };

  const pendingProposals = () => (state.data?.proposals || []).filter(p => p.status === 'pending');
  const pendingReviews = () => state.data?.pendingReviews || [];

  // ------------------------------------------------------------- rendering
  function render() {
    const count = pendingProposals().length + pendingReviews().length;
    const badge = document.getElementById('agentReviewBadge');
    if (badge) { badge.hidden = count === 0; badge.textContent = String(count); }
    button.classList.toggle('has-pending', count > 0);
    drawHighlights();
    if (!state.open) return;

    const mode = state.data?.mode || 'assisted';
    const modeHint = MODES.find(m => m.id === mode)?.hint || '';
    let html = `
      <header class="agent-review-head">
        <strong>Agent changes</strong>
        <button class="agent-review-icon" data-act="refresh" title="Refresh" aria-label="Refresh"><span data-icon="RefreshCw"></span></button>
        <button class="agent-review-icon" data-act="close" title="Close" aria-label="Close"><span data-icon="X"></span></button>
      </header>`;

    if (state.error) {
      reviewPart.innerHTML = `${html}<p class="agent-review-empty" data-role="error">${esc(state.error)}</p>`;
      return;
    }
    if (!state.data) {
      reviewPart.innerHTML = `${html}<p class="agent-review-empty">Loading…</p>`;
      return;
    }

    html += `
      <div class="agent-review-modes" role="radiogroup" aria-label="How agents may change this file">
        ${MODES.map(m => `<button role="radio" aria-checked="${m.id === mode}" class="${m.id === mode ? 'active' : ''}" data-act="mode" data-mode="${m.id}">${m.label}</button>`).join('')}
      </div>
      <p class="agent-review-hint">${esc(modeHint)}</p>`;

    const proposals = pendingProposals();
    html += `<h4>Waiting for approval <span>${proposals.length}</span></h4>`;
    html += proposals.length ? proposals.map(p => `
      <div class="agent-review-item" data-proposal="${esc(p.id)}">
        <div class="agent-review-who">${esc(p.actor?.name || 'Agent')} · ${esc(when(p.createdAt))}</div>
        <div class="agent-review-what">${esc(p.description || 'Change')}</div>
        ${(p.summary || []).slice(0, 4).map(s => `<div class="agent-review-line">${esc(s)}</div>`).join('')}
        ${(p.reasons || []).map(r => `<div class="agent-review-reason">${esc(r)}</div>`).join('')}
        <div class="agent-review-actions">
          <button class="primary" data-act="approve" data-id="${esc(p.id)}">Approve</button>
          <button data-act="reject" data-id="${esc(p.id)}">Reject…</button>
          ${(p.affectedNodeIds || []).length ? `<button data-act="show" data-nodes="${esc((p.affectedNodeIds || []).join(','))}">Show</button>` : ''}
        </div>
      </div>`).join('') : '<p class="agent-review-empty">Nothing is waiting.</p>';

    const reviews = pendingReviews();
    html += `<h4>Applied, needs review <span>${reviews.length}</span></h4>`;
    html += reviews.length ? reviews.map(r => `
      <div class="agent-review-item" data-change="${esc(r.patchId)}">
        <div class="agent-review-who">${esc(r.actor?.name || 'Agent')} · ${esc(when(r.at))}</div>
        <div class="agent-review-what">${esc(r.description || (r.summary || [])[0] || 'Change')}</div>
        ${(r.summary || []).slice(0, 4).map(s => `<div class="agent-review-line">${esc(s)}</div>`).join('')}
        <div class="agent-review-actions">
          <button class="primary" data-act="keep" data-id="${esc(r.patchId)}">Keep</button>
          <button data-act="revert" data-id="${esc(r.patchId)}">Revert</button>
          ${r.affectedNodeIds.length ? `<button data-act="show" data-nodes="${esc(r.affectedNodeIds.join(','))}">Show</button>` : ''}
        </div>
      </div>`).join('') : '<p class="agent-review-empty">Nothing to review.</p>';

    const activity = (state.data.activity || []).slice(0, 12);
    html += `<h4>Recent activity</h4>`;
    html += activity.length ? `<ul class="agent-review-activity">${activity.map(a => `
      <li><span>${esc(a.actor?.name || a.actor?.id || 'Someone')}</span> ${esc(a.description || (a.summary || [])[0] || a.kind || 'change')}
        <em>${esc(activityStatus(a))} · ${esc(when(a.at))}</em></li>`).join('')}</ul>` : '<p class="agent-review-empty">No agent activity yet.</p>';

    const decided = (state.data.proposals || []).filter(p => p.status !== 'pending').slice(0, 6);
    if (decided.length) {
      html += `<h4>Decided proposals</h4><ul class="agent-review-activity">${decided.map(p => `
        <li><span>${esc(p.actor?.name || 'Agent')}</span> ${esc(p.description || 'Change')}
          <em>${esc(p.status)}${p.decidedBy ? ` by ${esc(p.decidedBy)}` : ''}${p.reason ? `: ${esc(p.reason)}` : ''}</em></li>`).join('')}</ul>`;
    }

    reviewPart.innerHTML = html;
  }

  function activityStatus(a) {
    if (a.rollsBack) return 'rollback';
    if (a.rolledBackBy) return 'reverted';
    if (a.review === 'pending') return 'needs review';
    if (a.review === 'accepted') return a.approvedBy ? `approved by ${a.approvedBy}` : `kept${a.reviewedBy ? ` by ${a.reviewedBy}` : ''}`;
    if (a.review === 'reverted') return 'reverted';
    if (a.review === 'auto') return 'applied';
    return a.kind === 'user' ? 'edit' : 'applied';
  }

  // ----------------------------------------------------- canvas highlights
  /** Node ids to outline: the focused change, or everything waiting for review. */
  function highlightIds() {
    if (state.focus) return state.focus;
    return [...new Set(pendingReviews().flatMap(r => r.affectedNodeIds || []))];
  }

  let frame = 0;
  function drawHighlights() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const page = app.engine.getActivePage();
      const ids = page ? highlightIds().filter(id => page.nodes[id]) : [];
      if (!ids.length || app.isPlayingPrototype) { overlay.replaceChildren(); return; }
      const base = (wrapper || document.body).getBoundingClientRect();
      const cache = new Map();
      const boxes = [];
      for (const id of ids.slice(0, 200)) {
        const b = computeWorldBounds(page, id, cache);
        if (!b) continue;
        const a = app.renderer.canvasToScreen(b.x, b.y);
        const z = app.renderer.zoom;
        const el = document.createElement('div');
        el.className = 'agent-highlight';
        el.dataset.nodeId = id;
        Object.assign(el.style, {
          left: `${a.x - base.left - 2}px`, top: `${a.y - base.top - 2}px`,
          width: `${Math.max(2, b.width * z) + 4}px`, height: `${Math.max(2, b.height * z) + 4}px`
        });
        boxes.push(el);
      }
      overlay.replaceChildren(...boxes);
    });
  }
  const renderCanvas = app.renderer.render.bind(app.renderer);
  app.renderer.render = (...args) => { const r = renderCanvas(...args); if (highlightIds().length || overlay.childElementCount) drawHighlights(); return r; };

  function show(ids) {
    const pageWith = app.doc.pages.find(pg => ids.some(id => pg.nodes[id]));
    if (!pageWith) { app.showToast?.('Those layers are no longer in the file.', 'info'); return; }
    if (pageWith.id !== app.engine.getActivePage().id) {
      app.engine.setActivePage(pageWith.id);
      app.updatePagesList?.();
    }
    const present = ids.filter(id => pageWith.nodes[id]);
    state.focus = present;
    app.engine.setSelection(present);
    app.zoomToSelection?.();
    app.renderer.render();
    drawHighlights();
  }

  // ---------------------------------------------------------------- actions
  async function act(name, el) {
    const id = el.dataset.id;
    let outcome;
    try {
      if (name === 'close') return toggle(false);
      if (name === 'refresh') { refreshConnections(); return refresh(); }
      if (name === 'show') return show(el.dataset.nodes.split(',').filter(Boolean));
      if (name === 'revoke-conn') {
        const out = await api(`connections/${encodeURIComponent(id)}/revoke`, {});
        app.showToast?.(out.status === 'ok' ? 'Connection removed' : (out.message || 'Could not remove it.'), out.status === 'ok' ? 'success' : 'error', 2500);
        return refreshConnections();
      }
      if (name === 'mode') outcome = await api('mode', { mode: el.dataset.mode });
      if (name === 'approve') outcome = await api(`proposals/${encodeURIComponent(id)}/approve`, {});
      if (name === 'keep') outcome = await api(`changes/${encodeURIComponent(id)}/keep`, {});
      if (name === 'revert') outcome = await api(`changes/${encodeURIComponent(id)}/revert`, {});
      if (name === 'reject') {
        const reason = await app.showPromptModal({
          title: 'Reject this proposal',
          subtitle: 'Tell the agent why, so its next attempt can do better (optional).',
          defaultValue: '', icon: 'X', confirmText: 'Reject'
        });
        if (reason === null || reason === undefined) return;
        outcome = await api(`proposals/${encodeURIComponent(id)}/reject`, { reason });
      }
    } catch (err) {
      app.showToast?.(err.message || 'That did not work.', 'error');
      return;
    }
    if (outcome?.status === 'rejected' || outcome?.status === 'failed' || outcome?.status === 'conflict') {
      app.showToast?.(outcome.message || outcome.result?.message || `Could not ${name}: ${outcome.code || outcome.status}.`, 'error', 5000);
    } else if (outcome) {
      const said = { approve: 'Approved and applied', keep: 'Kept', revert: 'Reverted', reject: 'Rejected', mode: `Agents now work in ${el.dataset.mode} mode` }[name];
      if (said) app.showToast?.(said, 'success', 2000);
    }
    if (name === 'revert' || name === 'keep' || name === 'approve') state.focus = null;
    refresh();
  }

  panel.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (el) act(el.dataset.act, el);
  });

  // Under the Agents button, right-aligned to it and kept inside the window
  // (the button moves between the classic top bar and the UI3 right panel).
  function place() {
    const r = button.getBoundingClientRect();
    if (!r.width) return;
    const width = Math.min(340, window.innerWidth - 16);
    panel.style.width = `${width}px`;
    panel.style.left = `${Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))}px`;
    panel.style.right = 'auto';
    panel.style.top = `${r.bottom + 8}px`;
    panel.style.maxHeight = `${Math.max(200, window.innerHeight - r.bottom - 20)}px`;
  }

  function toggle(open = !state.open) {
    state.open = open;
    panel.hidden = !open;
    button.classList.toggle('active', open);
    button.setAttribute('aria-expanded', String(open));
    if (!open) state.focus = null;
    render();
    if (open) { place(); refresh(); refreshConnections(); }
  }
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => toggle());
  window.addEventListener('resize', () => { if (state.open) place(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !state.open) return;
    // Let an open menu or dialog inside the panel close first.
    if (e.defaultPrevented) return;
    toggle(false);
    button.focus();
  });

  // ------------------------------------------------------ live agent events
  app.onAgentActivity = (msg) => {
    if (msg.kind === 'proposal_created') {
      app.showToast?.(`${msg.actor?.name || 'An agent'} proposes: ${msg.description || 'a change'}. Open Agents to review.`, 'info', 4000);
    }
    refreshSoon();
  };

  app.extraPaletteCommands = [...(app.extraPaletteCommands || []),
    { id: 'act_agent_review', title: 'Review agent changes', category: 'AI', icon: 'Bot', action: () => toggle(true) }
  ];
  Object.assign(app, {
    openAgentReview: () => toggle(true),
    refreshAgentReview: refresh
  });

  // Learn the counts once the file has reached the server.
  setTimeout(refresh, 1500);
}
