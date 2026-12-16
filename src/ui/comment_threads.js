/**
 * Comments as conversations, the way Figma does them.
 *
 * - The comment tool (C) drops a draft pin and opens a composer at it.
 *   Nothing is saved until the first message is sent.
 * - Clicking a pin opens its thread: every message as a chat bubble, a
 *   reply box (Enter sends, Shift+Enter adds a line), Resolve / Reopen and
 *   Delete. Replying to a resolved thread reopens it.
 * - The popover can be closed (×, Escape, clicking elsewhere) and opened
 *   again from its pin or the comments list.
 * - The comments panel lists the threads on the page, with "Show resolved".
 *
 * Every change goes through engine.transact(), so it can be undone.
 */
import {
  addCommentToDoc,
  deleteCommentFromDoc,
  normalizeComment,
  replyToCommentInDoc,
  resolveCommentInDoc
} from '../engine/document.js';
import { mountAppIcons } from './ui_bridge.js';

const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() || '').join('') || '?';

function avatarColor(name) {
  // 700 shades: white initials stay above 4.5:1 on every one.
  const palette = ['#4338ca', '#0369a1', '#047857', '#b45309', '#b91c1c', '#6d28d9', '#be185d', '#0f766e'];
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

function relativeTime(iso) {
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  const seconds = Math.round((Date.now() - time) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function installCommentThreads(app) {
  const state = {
    openId: null,      // thread shown in the popover
    draft: null,       // { x, y, pageId } while composing a new pin
    showResolved: false,
    panelOpen: false
  };
  app.commentUi = state;

  const comments = () => (app.doc.comments || []).map(normalizeComment);
  const find = id => comments().find(c => c.id === id) || null;
  const pageComments = () => {
    const pageId = app.engine.getActivePage()?.id;
    return comments().filter(c => !c.pageId || c.pageId === pageId);
  };

  app.commentAuthorName = () => {
    try {
      const profile = app.workspaceStore?.getActiveProfile?.();
      if (profile?.name) return profile.name;
    } catch { /* no profile store */ }
    return 'You';
  };

  // ------------------------------------------------------------------ popover

  const popover = () => document.getElementById('commentPopupCard');

  app.startCommentDraft = (canvasX, canvasY) => {
    state.draft = { x: Math.round(canvasX), y: Math.round(canvasY), pageId: app.engine.getActivePage()?.id };
    state.openId = null;
    app.renderer.commentDraft = state.draft;
    renderPopover();
    app.renderer.render();
  };

  app.openCommentThread = (id) => {
    const thread = find(id);
    if (!thread) return;
    if (thread.pageId && thread.pageId !== app.engine.getActivePage()?.id) app.engine.setActivePage(thread.pageId);
    state.draft = null;
    app.renderer.commentDraft = null;
    state.openId = id;
    app.renderer.activeCommentId = id;
    renderPopover();
    app.renderer.render();
    renderPanel();
  };

  app.closeCommentThread = () => {
    const wasOpen = Boolean(state.openId || state.draft);
    state.openId = null;
    state.draft = null;
    app.renderer.commentDraft = null;
    app.renderer.activeCommentId = null;
    const el = popover();
    if (el) { el.style.display = 'none'; el.innerHTML = ''; }
    if (wasOpen) { app.renderer.render(); renderPanel(); }
    return wasOpen;
  };

  app.isCommentThreadOpen = () => Boolean(state.openId || state.draft);

  function anchorPoint() {
    const source = state.draft || find(state.openId);
    if (!source) return null;
    return app.renderer.canvasToScreen(source.x, source.y);
  }

  // Keeps the popover beside its pin as the canvas pans and zooms.
  app.positionCommentThread = () => {
    const el = popover();
    if (!el || el.style.display === 'none') return;
    const point = anchorPoint();
    if (!point) return;
    const host = el.offsetParent || document.body;
    const hostRect = host.getBoundingClientRect();
    const width = el.offsetWidth || 320;
    const height = el.offsetHeight || 200;
    let left = point.x - hostRect.left + 22;
    let top = point.y - hostRect.top - 18;
    const panel = document.getElementById('commentsPanel');
    const rightEdge = panel && !panel.hidden ? panel.getBoundingClientRect().left - hostRect.left : hostRect.width;
    if (left + width > rightEdge - 8) left = point.x - hostRect.left - width - 22;
    left = Math.max(8, left);
    top = Math.max(8, Math.min(top, hostRect.height - height - 8));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  };

  function messageHtml(message, index) {
    const color = avatarColor(message.author);
    return `
      <li class="comment-msg" data-message-id="${escapeHtml(message.id)}">
        <span class="comment-avatar" style="background:${color}" aria-hidden="true">${escapeHtml(initials(message.author))}</span>
        <div class="comment-msg-body">
          <div class="comment-msg-meta">
            <strong>${escapeHtml(message.author)}</strong>
            <time datetime="${escapeHtml(message.createdAt)}" title="${escapeHtml(new Date(message.createdAt).toLocaleString())}">${escapeHtml(relativeTime(message.createdAt))}</time>
          </div>
          <p class="comment-msg-text">${escapeHtml(message.text)}</p>
        </div>
      </li>`;
  }

  function renderPopover() {
    const el = popover();
    if (!el) return;
    const thread = state.openId ? find(state.openId) : null;
    if (!thread && !state.draft) { app.closeCommentThread(); return; }

    const number = thread ? comments().indexOf(thread) + 1 : null;
    const title = thread ? `Comment ${number}` : 'New comment';
    const header = `
      <header class="comment-thread-header">
        <h2 class="comment-thread-title" id="commentThreadTitle">${escapeHtml(title)}${thread?.resolved ? ' <span class="comment-badge">Resolved</span>' : ''}</h2>
        <div class="comment-thread-actions">
          ${thread ? `
            <button type="button" class="comment-icon-btn" data-comment-action="resolve" aria-pressed="${thread.resolved}" title="${thread.resolved ? 'Reopen thread' : 'Resolve thread'}" aria-label="${thread.resolved ? 'Reopen thread' : 'Resolve thread'}">
              <span data-icon="${thread.resolved ? 'RotateCcw' : 'CircleCheck'}" data-icon-size="15"></span>
            </button>
            <button type="button" class="comment-icon-btn" data-comment-action="delete" title="Delete thread" aria-label="Delete thread">
              <span data-icon="Trash2" data-icon-size="15"></span>
            </button>` : ''}
          <button type="button" class="comment-icon-btn" data-comment-action="close" title="Close (Esc)" aria-label="Close comment">
            <span data-icon="X" data-icon-size="15"></span>
          </button>
        </div>
      </header>`;
    const list = thread ? `<ol class="comment-thread-messages" aria-label="Messages">${thread.messages.map(messageHtml).join('')}</ol>` : '';
    const resolvedNote = thread?.resolved
      ? `<p class="comment-resolved-note">Resolved${thread.resolvedAt ? ` ${escapeHtml(relativeTime(thread.resolvedAt))}` : ''}. Replying reopens the thread.</p>`
      : '';
    const composer = `
      <form class="comment-composer" data-comment-form>
        <span class="comment-avatar comment-avatar--sm" style="background:${avatarColor(app.commentAuthorName())}" aria-hidden="true">${escapeHtml(initials(app.commentAuthorName()))}</span>
        <label class="sr-only" for="commentComposerInput">${thread ? 'Reply' : 'Comment'}</label>
        <textarea id="commentComposerInput" rows="1" placeholder="${thread ? 'Reply…' : 'Add a comment…'}" aria-describedby="commentComposerHint"></textarea>
        <button type="submit" class="comment-send-btn" aria-label="${thread ? 'Send reply' : 'Post comment'}" disabled>
          <span data-icon="Send" data-icon-size="15"></span>
        </button>
      </form>
      <p class="comment-composer-hint" id="commentComposerHint">Enter to send · Shift+Enter for a new line</p>`;

    el.innerHTML = header + list + resolvedNote + composer;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-labelledby', 'commentThreadTitle');
    el.style.display = 'flex';
    mountAppIcons(el);
    bindPopover(el, thread);
    app.positionCommentThread();
    const messages = el.querySelector('.comment-thread-messages');
    if (messages) messages.scrollTop = messages.scrollHeight;
    // Focus after the click that opened it, or the canvas mousedown takes focus back.
    setTimeout(() => el.querySelector('#commentComposerInput')?.focus({ preventScroll: true }), 0);
  }

  function bindPopover(el, thread) {
    const input = el.querySelector('#commentComposerInput');
    const send = el.querySelector('.comment-send-btn');
    const autosize = () => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
      send.disabled = !input.value.trim();
    };
    input.addEventListener('input', autosize);
    input.addEventListener('keydown', (event) => {
      event.stopPropagation(); // keep canvas shortcuts out of the text box
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        submit();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        app.closeCommentThread();
      }
    });
    el.querySelector('[data-comment-form]').addEventListener('submit', (event) => { event.preventDefault(); submit(); });
    el.querySelectorAll('[data-comment-action]').forEach(button => button.addEventListener('click', () => {
      const action = button.dataset.commentAction;
      if (action === 'close') app.closeCommentThread();
      else if (action === 'resolve' && thread) app.setCommentResolved(thread.id, !thread.resolved);
      else if (action === 'delete' && thread) app.deleteCommentThread(thread.id);
    }));

    function submit() {
      const text = input.value.trim();
      if (!text) return;
      const author = app.commentAuthorName();
      if (state.draft) {
        const draft = state.draft;
        const created = app.engine.transact('Add comment', () => addCommentToDoc(app.doc, { ...draft, author, text }));
        state.draft = null;
        app.renderer.commentDraft = null;
        app.showToast?.('Comment posted', 'success', 1400);
        app.openCommentThread(created.id);
      } else if (thread) {
        app.engine.transact('Reply to comment', () => replyToCommentInDoc(app.doc, thread.id, { author, text }));
        renderPopover();
      }
      renderPanel();
    }
  }

  app.setCommentResolved = (id, resolved) => {
    app.engine.transact(resolved ? 'Resolve comment' : 'Reopen comment', () => resolveCommentInDoc(app.doc, id, resolved));
    app.showToast?.(resolved ? 'Thread resolved' : 'Thread reopened', 'success', 1400);
    if (resolved && !state.showResolved) app.closeCommentThread();
    else renderPopover();
    renderPanel();
  };

  app.deleteCommentThread = (id) => {
    app.engine.transact('Delete comment', () => deleteCommentFromDoc(app.doc, id));
    app.closeCommentThread();
    app.showToast?.('Comment deleted. Undo with ⌘Z.', 'info', 2200);
    renderPanel();
  };

  // Clicks on the canvas: returns true when the comment layer handled it.
  app.handleCommentCanvasClick = (canvasX, canvasY) => {
    const hit = app.renderer.hitTestComment(canvasX, canvasY);
    if (hit) { app.openCommentThread(hit.id); return true; }
    if (app.currentTool === 'comment') { app.startCommentDraft(canvasX, canvasY); return true; }
    if (app.isCommentThreadOpen()) { app.closeCommentThread(); }
    return false;
  };

  // --------------------------------------------------------------------- panel

  function ensurePanel() {
    let panel = document.getElementById('commentsPanel');
    if (panel) return panel;
    panel = document.createElement('aside');
    panel.id = 'commentsPanel';
    panel.className = 'comments-panel';
    panel.setAttribute('aria-label', 'Comments');
    panel.hidden = true;
    const host = document.getElementById('commentPopupCard')?.parentElement || document.body;
    host.appendChild(panel);
    return panel;
  }

  app.toggleCommentsPanel = (force) => {
    state.panelOpen = typeof force === 'boolean' ? force : !state.panelOpen;
    const panel = ensurePanel();
    panel.hidden = !state.panelOpen;
    renderPanel();
    document.querySelectorAll('[data-comments-toggle]').forEach(b => b.setAttribute('aria-pressed', String(state.panelOpen)));
  };

  app.commentListHtml = ({ forDrawer = false } = {}) => {
    const all = pageComments();
    const list = all.filter(c => state.showResolved || !c.resolved);
    const numbers = new Map(comments().map((c, i) => [c.id, i + 1]));
    if (!list.length) {
      const resolvedCount = all.filter(c => c.resolved).length;
      return `<p class="comments-empty">${all.length ? `No open comments. ${resolvedCount} resolved.` : 'No comments on this page yet. Press C and click the canvas to start a thread.'}</p>`;
    }
    return `<ul class="comments-list" role="list">${list.map(c => {
      const first = c.messages[0];
      const last = c.messages[c.messages.length - 1];
      const replies = c.messages.length - 1;
      return `
        <li>
          <button type="button" class="comments-list-item${c.id === state.openId ? ' is-active' : ''}${c.resolved ? ' is-resolved' : ''}" data-open-comment="${escapeHtml(c.id)}"${forDrawer ? ' data-from-drawer="1"' : ''}>
            <span class="comment-pin-badge${c.resolved ? ' is-resolved' : ''}" aria-hidden="true">${numbers.get(c.id)}</span>
            <span class="comments-list-text">
              <span class="comments-list-meta"><strong>${escapeHtml(first.author)}</strong> <time>${escapeHtml(relativeTime(last.createdAt))}</time></span>
              <span class="comments-list-snippet">${escapeHtml(first.text)}</span>
              <span class="comments-list-foot">${replies ? `${replies} repl${replies === 1 ? 'y' : 'ies'}` : 'No replies'}${c.resolved ? ' · Resolved' : ''}</span>
            </span>
          </button>
        </li>`;
    }).join('')}</ul>`;
  };

  function renderPanel() {
    const panel = document.getElementById('commentsPanel');
    if (panel && state.panelOpen) {
      const open = pageComments().filter(c => !c.resolved).length;
      panel.innerHTML = `
        <header class="comments-panel-header">
          <h2>Comments <span class="comments-count">${open} open</span></h2>
          <button type="button" class="comment-icon-btn" data-comments-close aria-label="Close comments panel" title="Close">
            <span data-icon="X" data-icon-size="15"></span>
          </button>
        </header>
        <label class="comments-filter"><input type="checkbox" data-comments-show-resolved ${state.showResolved ? 'checked' : ''}> Show resolved</label>
        ${app.commentListHtml()}`;
      mountAppIcons(panel);
      panel.querySelector('[data-comments-close]').addEventListener('click', () => app.toggleCommentsPanel(false));
      panel.querySelector('[data-comments-show-resolved]').addEventListener('change', (event) => {
        state.showResolved = event.target.checked;
        renderPanel();
        app.renderer.showResolvedComments = state.showResolved;
        app.renderer.render();
      });
      bindListClicks(panel);
    }
    const drawer = document.getElementById('drawerCommentsContent');
    if (drawer && drawer.offsetParent !== null) {
      drawer.innerHTML = app.commentListHtml({ forDrawer: true });
      bindListClicks(drawer);
    }
  }
  app.renderCommentsPanel = renderPanel;

  function bindListClicks(root) {
    root.querySelectorAll('[data-open-comment]').forEach(button => button.addEventListener('click', () => {
      const thread = find(button.dataset.openComment);
      if (!thread) return;
      app.openCommentThread(thread.id);
      // Bring the pin into view if it is off screen.
      const point = app.renderer.canvasToScreen(thread.x, thread.y);
      const rect = app.canvas.getBoundingClientRect();
      if (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom) {
        app.renderer.panX = rect.width / 2 - thread.x * app.renderer.zoom;
        app.renderer.panY = rect.height / 2 - thread.y * app.renderer.zoom;
        app.renderer.render();
        app.updateRulers?.();
        app.positionCommentThread();
      }
    }));
  }

  // Called on every engine change (edits, undo, redo, page switch).
  app.refreshCommentUi = () => {
    if (state.openId && !find(state.openId)) app.closeCommentThread();
    else if (state.openId) {
      const el = popover();
      const input = el?.querySelector('#commentComposerInput');
      // Re-render only when the thread changed under us (undo/redo), keeping any typed text.
      const count = el?.querySelectorAll('.comment-msg').length;
      const thread = find(state.openId);
      if (thread && (count !== thread.messages.length || el?.querySelector('.comment-badge') == null === thread.resolved)) {
        const typed = input?.value || '';
        renderPopover();
        const next = popover()?.querySelector('#commentComposerInput');
        if (next && typed) { next.value = typed; next.dispatchEvent(new Event('input')); }
      }
    }
    renderPanel();
  };

  // Keep the popover attached to its pin when the canvas redraws.
  const render = app.renderer.render.bind(app.renderer);
  app.renderer.render = (...args) => {
    const result = render(...args);
    if (state.openId || state.draft) app.positionCommentThread();
    return result;
  };

  // Close when clicking outside the popover (but not on the canvas, which handles its own clicks).
  document.addEventListener('pointerdown', (event) => {
    const el = popover();
    if (!el || el.style.display === 'none') return;
    if (el.contains(event.target) || event.target === app.canvas) return;
    if (event.target.closest?.('#commentsPanel, #drawerCommentsContent')) return;
    app.closeCommentThread();
  }, true);
}
