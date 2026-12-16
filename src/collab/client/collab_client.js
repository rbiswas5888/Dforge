/**
 * DesignForge AI — Real-Time Multiplayer Client & Synchronization Gateway
 * 
 * Features:
 * 1. Automatic WebSocket connection to /ws/collab with exponential backoff
 * 2. Real-time presence synchronization (throttled 30fps cursor, selection, viewport)
 * 3. Multi-user cursor rendering with name tags and color-coded selection outlines
 * 4. Transactional operation broadcasting and remote operation application
 * 5. Server-side role enforcement (Owner, Lead, Editor, Reviewer, Viewer)
 * 6. Dynamic environment-aware share links with token validation
 * 7. Live collaborator roster rendering in top bar and Share & Collaborate modal
 */

import { applyDocPatch, canEdit, diffDocument, snapshotDocument } from './doc_sync.js';
import { describeDocPatch } from '../../engine/remote_edits.js';
import { computeWorldBounds } from '../../engine/layout.js';
import { notifyUI } from '../../ui/ui_bridge.js';

/** Project id, role and token from a share link (#project=…&role=…&token=…). */
export function sharedSessionFromHash(hash = '') {
  const params = new URLSearchParams(String(hash).replace(/^#/, ''));
  const project = params.get('project');
  return project ? { project, role: params.get('role') || 'viewer', token: params.get('token') || null } : null;
}

const ownerKeyName = projectId => `designforge_collab_owner_${projectId}`;
const seenVersionName = projectId => `designforge_collab_seen_${projectId}`;
const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);
const clone = value => JSON.parse(JSON.stringify(value));

export class CollabClient {
  constructor(app) {
    this.app = app;
    this.ws = null;
    this.clientId = null;
    this.projectId = 'fintech-experience';
    this.userRole = 'editor';
    this.currentUser = {
      id: 'user_local',
      name: 'Designer',
      email: 'designer@designforge.ai',
      role: 'editor',
      color: '#3B82F6',
      avatar: 'DF'
    };

    this.peers = new Map(); // clientId -> { user, role, cursor, selection, viewport, lastSeen }
    this.leases = new Map(); // nodeId -> { clientId, user, expiresAt }
    this.isConnected = false;
    this.reconnectTimer = null;
    this.lastBroadcastTime = 0;
    this.broadcastThrottleMs = 33; // ~30fps

    this.pendingCursor = null;

    // Document sync (see doc_sync.js).
    this.syncSnapshot = null;
    this.syncTimer = null;
    this.awaitingDocument = false;
    this.viewOnlyNoticeShown = false;
  }

  // =========================================================================
  // 1. Connection & Session Lifecycle
  // =========================================================================

  connect(projectId = 'fintech-experience', userOverrides = {}) {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    // On a reconnect to the same file, what was last shared is the base for
    // working out which local edits the server has not seen yet.
    this.reconnectBase = projectId === this.projectId ? (this.syncSnapshot || this.reconnectBase || null) : null;
    this.projectId = projectId;
    this.syncSnapshot = null;
    const authProfile = this.app.workspaceStore?.getActiveProfile?.() || {};
    this.currentUser = {
      id: authProfile.id || `user_${Math.random().toString(36).substring(2, 8)}`,
      name: authProfile.name || userOverrides.name || 'Designer',
      email: authProfile.email || userOverrides.email || 'designer@designforge.ai',
      // The profile's role is a job title, not a permission. The person who
      // opens their own file owns its session; with a share link the server
      // sets the role from the link's token.
      role: (typeof window !== 'undefined' && sharedSessionFromHash(window.location.hash)?.project === projectId)
        ? (sharedSessionFromHash(window.location.hash).role || 'viewer')
        : 'owner',
      avatar: (authProfile.name || userOverrides.name || 'DE').substring(0, 2).toUpperCase(),
      color: userOverrides.color || '#3B82F6'
    };

    if (typeof window === 'undefined') return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host || '127.0.0.1:3001';
    const wsUrl = `${protocol}//${host}/ws/collab`;

    try {
      if (this.ws) {
        // Detach first, so closing the old socket does not schedule a reconnect.
        const old = this.ws;
        old.onopen = old.onmessage = old.onclose = old.onerror = null;
        old.close();
        this.isConnected = false;
      }

      const socket = new WebSocket(wsUrl);
      this.ws = socket;

      this.ws.onopen = () => {
        this.isConnected = true;
        this.updateConnectionStatusBadge(true);
        
        // A share link's token decides this person's role on the server.
        const shared = sharedSessionFromHash(window.location.hash);
        const token = shared && shared.project === this.projectId ? shared.token : null;

        // Send Join message
        this.sendJson({
          type: 'join',
          projectId: this.projectId,
          user: this.currentUser,
          token,
          // Proves this browser opened the file first (see collab_hub claimOwner).
          ownerKey: store()?.getItem(ownerKeyName(this.projectId)) || null
        });
      };

      this.ws.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          this.handleServerMessage(message);
        } catch (e) {
          console.warn('[CollabClient] Error parsing message:', e);
        }
      };

      this.ws.onclose = () => {
        if (this.ws !== socket) return;
        this.isConnected = false;
        this.updateConnectionStatusBadge(false);
        this.scheduleReconnect();
      };

      this.ws.onerror = (err) => {
        console.warn('[CollabClient] WebSocket connection warning:', err);
      };
    } catch (err) {
      console.warn('[CollabClient] Could not initiate WebSocket:', err);
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.connect(this.projectId, this.currentUser);
    }, 4000);
  }

  // =========================================================================
  // 2. Incoming Server Message Dispatcher
  // =========================================================================

  handleServerMessage(msg) {
    const { type } = msg;

    if (type === 'init') {
      this.clientId = msg.clientId;
      this.userRole = msg.role;
      if (msg.ownerKey) store()?.setItem(ownerKeyName(this.projectId), msg.ownerKey);
      this.currentUser = { ...(this.currentUser || {}), ...(msg.user || {}) };
      if (!this.currentUser.joinedAt) {
        this.currentUser.joinedAt = Date.now();
      }
      this.peers.clear();

      for (const peer of msg.peers || []) {
        if (!peer.joinedAt) peer.joinedAt = Date.now() - 30000;
        this.peers.set(peer.clientId, peer);
      }
      this.updateCollaboratorRoster();
      this.app.renderer?.render?.();
      if (this.app.doc?.id === this.projectId) {
        this.awaitingDocument = false;
        if (msg.serverDoc) {
          this.reconcileWithServer(msg.serverDoc);
        } else {
          this.syncSnapshot = snapshotDocument(this.app.doc);
          this.reconnectBase = null;
          // First time the server sees this file: give it a copy to keep.
          if (canEdit(this.userRole)) this.sendJson({ type: 'doc_seed', projectId: this.projectId, doc: this.app.doc });
        }
      } else if (msg.serverDoc) {
        // Opened from a share link: the server has the file.
        this.awaitingDocument = false;
        this.app.openSharedDocument?.(clone(msg.serverDoc.doc), { name: 'the server' });
        this.syncSnapshot = snapshotDocument(this.app.doc);
        this.writeSeenVersion(msg.serverDoc.version);
      } else {
        // Opened from a share link: get the file from someone who has it open.
        this.awaitingDocument = true;
        this.sendJson({ type: 'doc_request', projectId: this.projectId });
        if (!this.peers.size) this.app.showToast?.('Waiting for someone with this file open to join…', 'info', 4000);
      }
      return;
    }

    if (type === 'agent_activity') {
      this.app.onAgentActivity?.(msg);
      return;
    }

    if (type === 'doc_seeded') {
      this.writeSeenVersion(msg.docVersion);
      return;
    }

    if (type === 'doc_seed_rejected') {
      // Someone else gave the server its copy first.
      if (msg.serverDoc && this.app.doc?.id === this.projectId) this.reconcileWithServer(msg.serverDoc);
      return;
    }

    if (type === 'operation_ack') {
      this.writeSeenVersion(msg.docVersion);
      return;
    }

    if (type === 'doc_request') {
      // Another person opened the share link; send them the file if it is open here.
      if (this.app.doc?.id === this.projectId) {
        this.flushDocSync();
        this.sendJson({ type: 'doc_state', projectId: this.projectId, to: msg.requesterId, doc: this.app.doc });
      }
      return;
    }

    if (type === 'doc_state') {
      if (!this.awaitingDocument || !msg.doc) return;
      this.awaitingDocument = false;
      const doc = JSON.parse(JSON.stringify(msg.doc));
      this.app.openSharedDocument?.(doc, msg.user);
      this.syncSnapshot = snapshotDocument(this.app.doc);
      this.writeSeenVersion(msg.docVersion);
      return;
    }

    if (type === 'peer_joined') {
      const { peer } = msg;
      if (peer && peer.clientId !== this.clientId) {
        if (!peer.joinedAt) peer.joinedAt = Date.now();
        this.peers.set(peer.clientId, peer);
        this.updateCollaboratorRoster();
        this.app.showToast?.(`${peer.user.name} joined session`, 'info', 1500);
        this.app.renderer?.render?.();
      }
      return;
    }

    if (type === 'peer_left') {
      const { clientId } = msg;
      if (this.peers.has(clientId)) {
        const peer = this.peers.get(clientId);
        this.peers.delete(clientId);
        this.updateCollaboratorRoster();
        this.app.showToast?.(`${peer.user?.name || 'Collaborator'} left`, 'info', 1200);
        this.app.renderer?.render?.();
      }
      return;
    }

    if (type === 'presence_update') {
      if (msg.clientId === this.clientId) return;
      const peer = this.peers.get(msg.clientId) || { clientId: msg.clientId, user: msg.user };
      peer.cursor = msg.cursor || peer.cursor;
      peer.selection = msg.selection || peer.selection;
      peer.viewport = msg.viewport || peer.viewport;
      peer.activePageId = msg.activePageId || peer.activePageId;
      peer.lastSeen = Date.now();

      this.peers.set(msg.clientId, peer);
      this.app.renderer?.render?.();
      return;
    }

    if (type === 'operation_broadcast') {
      if (msg.clientId === this.clientId) return;
      this.applyRemoteOperation(msg);
      this.writeSeenVersion(msg.docVersion);
      return;
    }

    if (type === 'operation_rejected') {
      this.app.showToast?.(`Your change was not shared: ${msg.reason}`, 'error', 3000);
      return;
    }

    if (type === 'comment_broadcast') {
      this.handleRemoteComment(msg);
      return;
    }
  }

  // =========================================================================
  // 3. Outbound Message & Throttled Presence Broadcasts
  // =========================================================================

  broadcastPresence(cursorWorld, selectionIds, viewport) {
    if (!this.isConnected || !this.ws) return;
    const now = Date.now();
    if (now - this.lastBroadcastTime < this.broadcastThrottleMs) {
      // Send the latest position once the throttle window ends, so peers see where the cursor stopped.
      this.pendingCursor = { cursorWorld, selectionIds, viewport };
      if (!this.pendingCursorTimer) {
        this.pendingCursorTimer = setTimeout(() => {
          this.pendingCursorTimer = null;
          const pending = this.pendingCursor;
          this.pendingCursor = null;
          if (pending) this.broadcastPresence(pending.cursorWorld, pending.selectionIds, pending.viewport);
        }, this.broadcastThrottleMs);
      }
      return;
    }

    this.lastBroadcastTime = now;
    this.sendJson({
      type: 'presence',
      projectId: this.projectId,
      cursor: cursorWorld,
      selection: selectionIds,
      viewport: viewport || { zoom: this.app.renderer?.zoom, panX: this.app.renderer?.panX, panY: this.app.renderer?.panY },
      activePageId: this.app.engine?.getActivePage?.()?.id || 'page_1'
    });
  }

  broadcastOperation(opType, commandName, targetNodeId, payload) {
    if (!this.isConnected || !this.ws) return;
    this.sendJson({
      type: 'operation',
      projectId: this.projectId,
      opId: `op_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      opType,
      commandName,
      targetNodeId,
      payload
    });
  }

  applyRemoteOperation(msg) {
    const { opType, targetNodeId, payload, user } = msg;
    const engine = this.app.engine;
    if (!engine) return;

    try {
      if (opType === 'doc_patch' && payload) {
        if (this.app.doc?.id !== this.projectId || this.awaitingDocument) return;
        // Share local edits made before this arrived, then apply the peer's.
        this.flushDocSync();
        // Remember what they changed, so undoing your own steps keeps it.
        engine.recordRemoteEdits?.(describeDocPatch(this.app.doc, payload));
        applyDocPatch(this.app.doc, payload);
        this.syncSnapshot = snapshotDocument(this.app.doc);
        const page = engine.getActivePage?.();
        if (!page) engine.setActivePage?.(this.app.doc.pages[0]?.id);
        const live = engine.getActivePage?.();
        const selection = (engine.getSelection?.() || []).filter(id => live?.nodes?.[id]);
        engine.setSelection?.(selection);
        engine.notify?.('document-change', { remote: true });
        this.app.updatePagesList?.();
        return;
      }
      if (opType === 'update_node' && targetNodeId && payload) {
        const node = engine.getNode(targetNodeId);
        if (node) {
          if (payload.transform) Object.assign(node.transform, payload.transform);
          if (payload.style) Object.assign(node.style, payload.style);
          if (payload.name) node.name = payload.name;
          this.app.renderer?.render?.();
        }
      } else if (opType === 'add_node' && payload.node) {
        engine.doc.pages[0].nodes[payload.node.id] = payload.node;
        if (!engine.doc.pages[0].rootIds.includes(payload.node.id)) {
          engine.doc.pages[0].rootIds.push(payload.node.id);
        }
        this.app.renderer?.render?.();
      } else if (opType === 'delete_node' && targetNodeId) {
        engine.deleteNode(targetNodeId);
        this.app.renderer?.render?.();
      }
    } catch (e) {
      console.warn('[CollabClient] Could not apply remote operation:', e);
    }
  }

  readSeenVersion() {
    const value = store()?.getItem(seenVersionName(this.projectId));
    return value === null || value === undefined ? null : Number(value);
  }

  /** The server copy's version this browser is up to date with. */
  writeSeenVersion(version) {
    if (Number.isFinite(Number(version)) && version !== null && version !== undefined) store()?.setItem(seenVersionName(this.projectId), String(version));
  }

  /**
   * Joining with the file open while the server also has a copy. Edits made
   * here that the server has not seen are kept and shared:
   * - after a dropped connection, everything changed since it was last shared;
   * - when nobody else changed the server copy since this browser last synced,
   *   every difference from it.
   * If others changed it meanwhile and this copy also differs, the server's
   * copy wins and this one is saved in version history, so nothing is lost.
   */
  reconcileWithServer(server) {
    const local = this.app.doc;
    const serverDoc = clone(server.doc);
    const serverSnapshot = snapshotDocument(serverDoc);
    const base = this.reconnectBase;
    this.reconnectBase = null;
    let mine = null;
    if (base) {
      mine = diffDocument(base, local).patch;
    } else if (this.readSeenVersion() === Number(server.version)) {
      mine = diffDocument(serverSnapshot, local).patch;
    } else if (diffDocument(serverSnapshot, local).patch) {
      this.app.saveDocumentVersion?.('Your copy before syncing', { description: 'Saved when this file was updated from the shared copy.' });
      this.app.showToast?.('This file was changed by others. It now shows the shared copy; yours is in version history.', 'info', 6000);
    }
    // Bring this copy to the server's, in place, so undo history stays usable.
    const toServer = diffDocument(snapshotDocument(local), serverDoc).patch;
    if (toServer) {
      this.app.engine?.recordRemoteEdits?.(describeDocPatch(local, toServer));
      applyDocPatch(local, toServer);
    }
    if (mine) applyDocPatch(local, clone(mine));
    this.syncSnapshot = serverSnapshot;
    this.writeSeenVersion(server.version);
    const engine = this.app.engine;
    if (engine && !engine.getActivePage?.()) engine.setActivePage?.(local.pages[0]?.id);
    engine?.notify?.('document-change', { remote: true });
    this.app.updatePagesList?.();
    // Share what was kept from this copy.
    if (mine && canEdit(this.userRole)) this.flushDocSync();
  }

  /** Called after every local change: shares it shortly after. */
  scheduleDocSync() {
    if (!this.isConnected || !this.syncSnapshot || this.awaitingDocument) return;
    if (this.syncTimer) return;
    this.syncTimer = setTimeout(() => this.flushDocSync(), 60);
  }

  flushDocSync() {
    if (this.syncTimer) { clearTimeout(this.syncTimer); this.syncTimer = null; }
    if (!this.isConnected || !this.syncSnapshot || this.app.doc?.id !== this.projectId) return;
    const { patch, snapshot } = diffDocument(this.syncSnapshot, this.app.doc);
    if (!patch) return;
    if (!canEdit(this.userRole)) {
      if (!this.viewOnlyNoticeShown) {
        this.viewOnlyNoticeShown = true;
        this.app.showToast?.('You have view-only access: your changes are not shared with others.', 'info', 4000);
      }
      return;
    }
    this.syncSnapshot = snapshot;
    this.broadcastOperation('doc_patch', 'Edit', null, patch);
  }

  handleRemoteComment(msg) {
    const { comment, action, user } = msg;
    if (action === 'add' && comment) {
      this.app.showToast?.(`New comment from ${user?.name || 'Collaborator'}: "${comment.text || comment.message}"`, 'info', 3000);
      this.app.renderer?.render?.();
    }
  }

  sendJson(payload) {
    if (this.ws && this.ws.readyState === 1 /* OPEN */) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  // =========================================================================
  // 4. Live Canvas Cursor & Selection Overlay Rendering
  // =========================================================================

  drawRemotePeers(ctx) {
    const zoom = this.app.renderer?.zoom || 1;
    const now = Date.now();

    for (const [clientId, peer] of this.peers.entries()) {
      if (!peer.cursor || now - (peer.lastSeen || 0) > 60000) continue;
      const activePageId = this.app.engine?.getActivePage?.()?.id;
      if (peer.activePageId && activePageId && peer.activePageId !== activePageId) continue;

      const { x, y } = peer.cursor;
      const color = peer.user?.color || '#3B82F6';
      const name = peer.user?.name || 'Collaborator';

      // 1. Draw Remote Selection Outline
      if (Array.isArray(peer.selection) && peer.selection.length > 0) {
        const page = this.app.engine?.getActivePage?.();
        if (page) {
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5 / zoom;
          ctx.setLineDash([4 / zoom, 2 / zoom]);
          for (const sId of peer.selection) {
            if (!page.nodes[sId]) continue;
            const b = computeWorldBounds(page, sId);
            ctx.strokeRect(b.x, b.y, b.width, b.height);
          }
          ctx.restore();
        }
      }

      // 2. Draw Remote Cursor (SVG-style arrow)
      ctx.save();
      ctx.translate(x, y);

      ctx.fillStyle = color;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.2 / zoom;

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 14 / zoom);
      ctx.lineTo(4 / zoom, 11 / zoom);
      ctx.lineTo(8 / zoom, 18 / zoom);
      ctx.lineTo(11 / zoom, 16 / zoom);
      ctx.lineTo(7 / zoom, 9 / zoom);
      ctx.lineTo(12 / zoom, 9 / zoom);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 3. Draw Remote Cursor Name Tag Pill
      const tagText = `${name} (${peer.role || 'editor'})`;
      ctx.font = `600 ${Math.max(9, 10 / zoom)}px "SF Pro", -apple-system, BlinkMacSystemFont, monospace`;
      const textWidth = ctx.measureText(tagText).width;
      const badgeW = textWidth + 8 / zoom;
      const badgeH = 14 / zoom;
      const bx = 12 / zoom;
      const by = 12 / zoom;

      ctx.fillStyle = color;
      ctx.beginPath();
      const radius = 3 / zoom;
      ctx.roundRect ? ctx.roundRect(bx, by, badgeW, badgeH, radius) : ctx.rect(bx, by, badgeW, badgeH);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(tagText, bx + 4 / zoom, by + badgeH / 2);

      ctx.restore();
    }
  }

  // =========================================================================
  // 5. Dynamic Share Link & Member UI Synchronization
  // =========================================================================

  /**
   * A share link from the server. Needs this file's owner key, which the
   * browser that first opened the file holds. Returns { url } or { error }.
   */
  /** This browser's owner key for the open file, or '' (share-link visitors have none). */
  ownerKey() {
    return store()?.getItem(ownerKeyName(this.projectId)) || '';
  }

  async generateShareLink(role = 'editor') {
    const ownerKey = store()?.getItem(ownerKeyName(this.projectId)) || '';
    try {
      const resp = await fetch(`/api/collab/project/${this.projectId}/share-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-collab-owner-key': ownerKey },
        body: JSON.stringify({ role, ttlHours: 72 })
      });
      const data = await resp.json().catch(() => ({}));
      if (data.success && data.shareUrl) return { url: data.shareUrl };
      return { error: data.message || `The server could not create a link (${resp.status}).` };
    } catch (e) {
      return { error: 'The collaboration server is not reachable, so no share link can be made.' };
    }
  }

  updateConnectionStatusBadge(connected) {
    const badge = document.getElementById('collabStatusIndicator');
    if (badge) {
      badge.style.background = connected ? '#10B981' : '#EF4444';
      badge.title = connected ? 'Live Multiplayer Connected' : 'Reconnecting to Collaboration Hub...';
    }
  }

  /**
   * Generates Multi-User SVG icon conforming to Desktop/Multi-User.svg and current user styles
   */
  getMultiUserSvgString(size = 20, className = 'multi-user-svg') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 147 147" fill="none" xmlns="http://www.w3.org/2000/svg" class="${className}">
      <circle cx="73.5" cy="73.5" r="72.5" class="multi-user-bg-circle"/>
      <path d="M108.7 66.6C111.8 63.1 113.7 58.6 113.7 53.6C113.7 42.8 104.9 34 94.1 34C86.7 34 80.2 38.1 76.9 44.2C76 44.1 75.1 44 74.1 44C73.2 44 72.2 44.1 71.3 44.2C68 38.1 61.5 34 54.1 34C43.3 34 34.5 42.8 34.5 53.6C34.5 58.6 36.4 63.1 39.5 66.6C31.6 70 26 77.9 26 87V98.8C26 100.2 27.1 101.3 28.5 101.3H46V108.8C46 110.2 47.1 111.3 48.5 111.3H99.7C101.1 111.3 102.2 110.2 102.2 108.8V101.3H119.7C121.1 101.3 122.2 100.2 122.2 98.8V87C122.2 77.8 116.7 69.9 108.7 66.6ZM117.2 96.3H102.2C101.9 87.5 96.5 79.9 88.7 76.6C89.7 75.5 90.6 74.3 91.3 73C92.2 73.1 93.1 73.2 94.1 73.2C97.8 73.2 101.3 72.1 104.2 70.3C111.7 72.2 117.2 78.9 117.2 86.9V96.3ZM51 106.3V97C51 89 56.5 82.2 64 80.4C67 82.2 70.4 83.3 74.1 83.3C77.8 83.3 81.3 82.2 84.2 80.4C91.7 82.3 97.2 89 97.2 97V106.3H51ZM31 87C31 79 36.5 72.2 44 70.4C47 72.2 50.4 73.3 54.1 73.3C55 73.3 56 73.2 56.9 73.1C57.6 74.4 58.5 75.6 59.5 76.7C51.8 80 46.3 87.6 46 96.4H31V87ZM39.5 53.6C39.5 45.5 46.1 39 54.1 39C59.2 39 63.7 41.6 66.3 45.6C59.4 48.6 54.5 55.5 54.5 63.6C54.5 65.2 54.7 66.7 55.1 68.2C54.8 68.2 54.5 68.2 54.2 68.2C46 68.2 39.5 61.6 39.5 53.6ZM94.1 38.9C102.2 38.9 108.7 45.5 108.7 53.5C108.7 61.5 102.2 68.2 94.1 68.2C93.8 68.2 93.5 68.2 93.2 68.2C93.6 66.7 93.8 65.2 93.8 63.6C93.8 55.6 88.9 48.6 82 45.6C84.5 41.6 89 38.9 94.1 38.9ZM88.7 63.6C88.7 71.7 82.1 78.2 74.1 78.2C66 78.2 59.5 71.6 59.5 63.6C59.5 55.5 66.1 49 74.1 49C82.2 48.9 88.7 55.5 88.7 63.6Z" class="multi-user-silhouette"/>
    </svg>`;
  }

  /**
   * Relative / human readable join time formatting
   */
  formatJoinedTime(timestamp) {
    if (!timestamp) return 'Just now';
    const timeMs = typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime();
    if (isNaN(timeMs)) return 'Just now';
    const diffSec = Math.max(0, Math.floor((Date.now() - timeMs) / 1000));
    if (diffSec < 30) return 'Just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    const d = new Date(timeMs);
    return `${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }

  /**
   * Helper to simulate additional users joining the current file
   */
  simulatePeer(name, role, color, offsetMs = 0) {
    const peerNames = ['Sarah Chen', 'Marcus Vance', 'Elena Rostova', 'Kenji Sato', 'Amara Okafor'];
    const peerRoles = ['editor', 'reviewer', 'editor', 'viewer', 'lead'];
    const peerColors = ['#8B5CF6', '#F59E0B', '#EC4899', '#06B6D4', '#10B981'];

    const count = this.peers.size;
    const finalName = name || peerNames[count % peerNames.length];
    const finalRole = role || peerRoles[count % peerRoles.length];
    const finalColor = color || peerColors[count % peerColors.length];
    const joinTime = Date.now() - offsetMs;
    const clientId = `sim_peer_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

    const peer = {
      clientId,
      user: {
        id: clientId,
        name: finalName,
        email: `${finalName.toLowerCase().replace(/\s+/g, '.')}@designforge.ai`,
        avatar: finalName.substring(0, 2).toUpperCase(),
        color: finalColor
      },
      role: finalRole,
      joinedAt: joinTime,
      lastSeen: Date.now(),
      cursor: { x: 400 + count * 50, y: 300 + count * 30 },
      selection: []
    };

    this.peers.set(clientId, peer);
    this.updateCollaboratorRoster();
    this.app.renderer?.render?.();
    return peer;
  }

  updateCollaboratorRoster() {
    // 1. Gather all active collaborators on this file
    const now = Date.now();
    if (!this.currentUser.joinedAt) {
      this.currentUser.joinedAt = now;
    }

    const allCollaborators = [
      {
        id: this.currentUser.id || 'user_local',
        name: this.currentUser.name || 'Designer',
        email: this.currentUser.email || 'designer@designforge.ai',
        color: this.currentUser.color || '#10B981',
        role: this.userRole || this.currentUser.role || 'editor',
        avatar: this.currentUser.avatar || (this.currentUser.name ? this.currentUser.name.substring(0, 2).toUpperCase() : 'DF'),
        joinedAt: this.currentUser.joinedAt,
        isMe: true
      },
      ...Array.from(this.peers.values()).map((p, idx) => ({
        id: p.clientId || p.user?.id || `peer_${idx}`,
        name: p.user?.name || 'Collaborator',
        email: p.user?.email || '',
        color: p.user?.color || '#3B82F6',
        role: p.role || 'editor',
        avatar: p.user?.avatar || (p.user?.name ? p.user.name.substring(0, 2).toUpperCase() : 'CO'),
        joinedAt: p.joinedAt || (this.currentUser.joinedAt + (idx + 1) * 60000),
        isMe: false
      }))
    ];

    // Sort strictly in chronological order as per when they joined (earliest to latest)
    allCollaborators.sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));

    // 2. The share dialog (React) reads this roster.
    this.roster = allCollaborators;
    notifyUI('collaborators');

    // 3. Update Top Bar Collaborator Avatars & Multi-User Indicator
    const topBarAvatars = document.getElementById('collaboratorAvatarsContainer');
    if (topBarAvatars) {
      topBarAvatars.innerHTML = '';
      topBarAvatars.style.position = 'relative';
      topBarAvatars.style.display = 'flex';
      topBarAvatars.style.alignItems = 'center';

      const userCount = allCollaborators.length;

      // When < 3 users: show individual avatar pills
      if (userCount < 3) {
        for (const c of allCollaborators) {
          const pill = document.createElement('div');
          pill.className = 'collab-avatar-pill';
          pill.style.cssText = `width: 24px; height: 24px; border-radius: 50%; background: ${c.color}; color: #FFFFFF; font-size: 10px; font-weight: 700; display: flex; align-items: center; justify-content: center; border: 2px solid #0F1117; margin-left: ${topBarAvatars.children.length ? -6 : 0}px; cursor: pointer; transition: transform 0.15s ease;`;
          pill.textContent = c.avatar || c.name.substring(0, 2).toUpperCase();
          pill.title = `${c.name} ${c.isMe ? '(You)' : ''} — Joined ${this.formatJoinedTime(c.joinedAt)}`;
          pill.setAttribute('role', 'button');
          pill.tabIndex = 0;
          pill.setAttribute('aria-label', `${c.name}${c.isMe ? ' (you)' : ''}: show collaborators`);
          pill.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pill.click(); } });
          pill.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleMultiUserDropdown(allCollaborators);
          });
          topBarAvatars.appendChild(pill);
        }
      } else {
        // When 3+ users: Application MUST show the Multi-User SVG icon!
        // Show first 2 avatars overlapping, followed by the Multi-User button with the SVG icon
        const maxPills = 2;
        const visiblePills = allCollaborators.slice(0, maxPills);
        for (const c of visiblePills) {
          const pill = document.createElement('div');
          pill.className = 'collab-avatar-pill';
          pill.style.cssText = `width: 24px; height: 24px; border-radius: 50%; background: ${c.color}; color: #FFFFFF; font-size: 10px; font-weight: 700; display: flex; align-items: center; justify-content: center; border: 2px solid #0F1117; margin-left: ${topBarAvatars.children.length ? -6 : 0}px; cursor: pointer; transition: transform 0.15s ease;`;
          pill.textContent = c.avatar || c.name.substring(0, 2).toUpperCase();
          pill.title = `${c.name} ${c.isMe ? '(You)' : ''} — Joined ${this.formatJoinedTime(c.joinedAt)}`;
          pill.setAttribute('role', 'button');
          pill.tabIndex = 0;
          pill.setAttribute('aria-label', `${c.name}${c.isMe ? ' (you)' : ''}: show collaborators`);
          pill.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pill.click(); } });
          pill.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleMultiUserDropdown(allCollaborators);
          });
          topBarAvatars.appendChild(pill);
        }

        // Multi-User Button with Multi-User SVG Icon
        const multiUserBtn = document.createElement('button');
        multiUserBtn.id = 'btnMultiUserToggle';
        multiUserBtn.className = 'multi-user-icon-btn';
        multiUserBtn.setAttribute('aria-label', `${userCount} active users on file`);
        multiUserBtn.title = `${userCount} collaborators active on this file — Click to view list`;
        multiUserBtn.innerHTML = `
          <div class="multi-user-avatar-pill">
            ${this.getMultiUserSvgString(16)}
          </div>
          <span class="multi-user-count-badge">${userCount}</span>
        `;
        multiUserBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.toggleMultiUserDropdown(allCollaborators);
        });
        topBarAvatars.appendChild(multiUserBtn);
      }
    }
  }

  /**
   * Toggles the dropdown list displaying all users sorted as per when they joined
   */
  toggleMultiUserDropdown(allCollaborators) {
    const existing = document.getElementById('multiUserDropdownMenu');
    if (existing) {
      if (typeof existing._close === 'function') existing._close();
      else existing.remove();
      document.getElementById('btnMultiUserToggle')?.classList.remove('active');
      return;
    }

    const container = document.getElementById('collaboratorAvatarsContainer');
    if (!container) return;

    const btn = document.getElementById('btnMultiUserToggle');
    if (btn) btn.classList.add('active');

    // The list opens on the page, not inside the avatar slot: the slot sits in
    // a panel that clips its children (UI3 layout), which cut the list off.
    const dropdown = document.createElement('div');
    dropdown.id = 'multiUserDropdownMenu';
    dropdown.className = 'multi-user-dropdown open';
    dropdown.setAttribute('role', 'dialog');
    dropdown.setAttribute('aria-label', 'Collaborators on this file');
    const el = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const count = allCollaborators.length;

    const header = el('div', 'multi-user-dropdown-header');
    const titleGroup = el('div', 'multi-user-dropdown-title-group');
    const icon = el('div', 'multi-user-avatar-pill');
    icon.style.cssText = 'width: 22px; height: 22px;';
    icon.innerHTML = this.getMultiUserSvgString(16);
    titleGroup.append(icon, el('span', 'multi-user-dropdown-title', 'Collaborators on this file'));
    header.append(titleGroup, el('span', 'multi-user-dropdown-badge', `${count} active`));

    const subheader = el('div', 'multi-user-dropdown-subtext');
    subheader.append(el('span', '', 'Listed in order of arrival'), el('span', '', `${count} connected`));

    const list = el('div', 'multi-user-dropdown-list');
    // Names and roles come from other people's browsers: text only, never markup.
    allCollaborators.forEach((c, index) => {
      const item = el('div', 'multi-user-dropdown-item');
      const left = el('div', 'multi-user-item-left');
      const wrap = el('div', 'multi-user-item-avatar-wrap');
      const avatar = el('div', 'multi-user-item-avatar', c.avatar || String(c.name || '?').substring(0, 2).toUpperCase());
      avatar.style.background = /^#[0-9a-f]{3,8}$|^(rgb|hsl)a?\([\d\s.,%]+\)$/i.test(String(c.color || '')) ? c.color : '#3B82F6';
      const dot = el('span', 'multi-user-status-dot');
      dot.title = 'Active now';
      wrap.append(avatar, dot);
      const details = el('div', 'multi-user-item-details');
      const name = el('div', 'multi-user-item-name', `${c.name || 'Someone'} `);
      if (c.isMe) name.append(el('span', 'multi-user-you-tag', 'You'));
      details.append(name, el('div', 'multi-user-item-time', `Joined ${this.formatJoinedTime(c.joinedAt)}`));
      left.append(el('span', 'multi-user-order-number', `#${index + 1}`), wrap, details);
      const role = String(c.role || 'editor').replace(/[^a-z-]/gi, '') || 'editor';
      const right = el('div', 'multi-user-item-right');
      right.append(el('span', `multi-user-role-pill ${role}`, role));
      item.append(left, right);
      list.appendChild(item);
    });

    const footer = el('div', 'multi-user-dropdown-footer');
    const invite = el('button', 'multi-user-dropdown-footer-btn primary', '+ Invite Collaborators');
    invite.id = 'btnMultiUserInviteModal';
    invite.type = 'button';
    const addSim = el('button', 'multi-user-dropdown-footer-btn', '+ Add User');
    addSim.id = 'btnMultiUserAddSimulated';
    addSim.type = 'button';
    addSim.title = 'Add another simulated collaborator to test real-time list';
    footer.append(invite, addSim);

    dropdown.append(header, subheader, list, footer);
    document.body.appendChild(dropdown);

    // Under the avatars, kept inside the window.
    const place = () => {
      const anchor = container.getBoundingClientRect();
      const width = Math.min(320, window.innerWidth - 16);
      dropdown.style.position = 'fixed';
      dropdown.style.width = `${width}px`;
      dropdown.style.right = 'auto';
      dropdown.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`;
      const below = anchor.bottom + 8;
      dropdown.style.top = `${below}px`;
      dropdown.style.maxHeight = `${Math.max(200, window.innerHeight - below - 12)}px`;
    };
    place();
    window.addEventListener('resize', place);
    const close = () => {
      dropdown.remove();
      btn?.classList.remove('active');
      window.removeEventListener('resize', place);
      document.removeEventListener('click', closeListener);
      document.removeEventListener('keydown', escListener, true);
    };
    dropdown._close = close;
    const escListener = (evt) => { if (evt.key === 'Escape') { evt.stopPropagation(); close(); container.querySelector('[role="button"], button')?.focus(); } };
    document.addEventListener('keydown', escListener, true);

    // Wire up footer buttons
    invite.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
      this.app.openShareModal?.();
    });

    addSim.addEventListener('click', (e) => {
      e.stopPropagation();
      this.simulatePeer();
    });

    // Close on outside click
    function closeListener(evt) {
      if (!dropdown.contains(evt.target) && !container.contains(evt.target)) close();
    }
    setTimeout(() => {
      document.addEventListener('click', closeListener);
    }, 10);
  }
}
