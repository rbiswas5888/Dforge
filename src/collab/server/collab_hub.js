/**
 * DesignForge AI — Real-Time Multi-User Collaboration & WebSocket Gateway
 * 
 * Provides:
 * 1. Room-based WebSocket multiplexing by projectId
 * 2. Server-side Role-Based Access Control (Owner, Lead, Editor, Reviewer, Viewer)
 * 3. Throttled presence broadcasts (cursors, selections, viewports, avatars)
 * 4. Transactional operation broadcasts with Last-Write-Wins (LWW) conflict resolution
 * 5. Soft object lease acquisition and release to coordinate concurrent node manipulation
 * 6. Threaded comment and design review synchronization
 * 7. REST endpoints for dynamic share links, member invitations, and role management
 * 8. Owner keys: the first person to open a project here gets a secret key
 *    (kept in their browser); share links, invites and role changes need it.
 *    Without a share-link token or the key, a person joins as a viewer.
 * 9. A server copy of each file: patches are applied to it as they arrive and,
 *    with `dataDir`, it is saved to disk, so a share link works even when
 *    nobody else has the file open, and the file survives a restart.
 */

import { WebSocketServer } from 'ws';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyDocPatch } from '../client/doc_sync.js';

const EDIT_ROLES = ['owner', 'lead', 'editor'];
const SAFE_PROJECT_ID = /^[A-Za-z0-9_-]{1,120}$/;
const hashKey = key => createHash('sha256').update(String(key)).digest('hex');
const sameHash = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const COLLAB_ROLES = {
  OWNER: 'owner',
  LEAD: 'lead',
  EDITOR: 'editor',
  REVIEWER: 'reviewer',
  VIEWER: 'viewer'
};

const USER_COLORS = [
  '#3B82F6', // Blue
  '#10B981', // Emerald
  '#F59E0B', // Amber
  '#EC4899', // Pink
  '#8B5CF6', // Purple
  '#06B6D4', // Cyan
  '#F97316', // Orange
  '#14B8A6'  // Teal
];

export class CollabHub {
  constructor(httpServer, options = {}) {
    this.path = options.path || '/ws/collab';
    this.rooms = new Map(); // projectId -> RoomState
    this.projectMembers = new Map(); // projectId -> Map(userId -> MemberRecord)
    this.shareTokens = new Map(); // token -> { projectId, role, expiresAt }
    // projectId -> { ownerKeyHash, doc, docVersion, tokens }; saved under dataDir when given.
    this.projects = new Map();
    this.dataDir = options.dataDir || null;
    this.saveTimers = new Map();
    if (this.dataDir) fs.mkdirSync(this.dataDir, { recursive: true });
    
    this.wss = new WebSocketServer({
      server: httpServer,
      path: this.path
    });

    this.initWebSocket();
  }

  // =========================================================================
  // 1. Room & Member Management
  // =========================================================================

  getOrCreateRoom(projectId) {
    if (!this.rooms.has(projectId)) {
      this.rooms.set(projectId, {
        projectId,
        clients: new Map(), // clientId -> WebSocketClient
        leases: new Map(),  // nodeId -> { clientId, userId, expiresAt }
        operationLog: [],
        version: 1,
        createdAt: Date.now()
      });
    }
    return this.rooms.get(projectId);
  }

  // =========================================================================
  // Project store: owner key, server copy of the file, share links
  // =========================================================================

  projectFile(projectId) {
    return this.dataDir && SAFE_PROJECT_ID.test(projectId) ? path.join(this.dataDir, `${projectId}.json`) : null;
  }

  getProject(projectId) {
    if (this.projects.has(projectId)) return this.projects.get(projectId);
    let project = { ownerKeyHash: null, doc: null, docVersion: 0, tokens: {} };
    const file = this.projectFile(projectId);
    if (file && fs.existsSync(file)) {
      try {
        project = { ...project, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
      } catch (err) {
        console.warn(`[CollabHub] Could not read ${file}: ${err.message}`);
      }
    }
    for (const [token, data] of Object.entries(project.tokens || {})) {
      if (data.expiresAt > Date.now()) this.shareTokens.set(token, { projectId, role: data.role, expiresAt: data.expiresAt });
    }
    this.projects.set(projectId, project);
    return project;
  }

  /** Writes the project shortly after a change (many patches, one write). */
  saveProject(projectId) {
    const file = this.projectFile(projectId);
    if (!file || this.saveTimers.has(projectId)) return;
    this.saveTimers.set(projectId, setTimeout(() => this.flushProject(projectId), 250));
  }

  flushProject(projectId) {
    clearTimeout(this.saveTimers.get(projectId));
    this.saveTimers.delete(projectId);
    const file = this.projectFile(projectId);
    const project = this.projects.get(projectId);
    if (!file || !project) return;
    const now = Date.now();
    project.tokens = Object.fromEntries(Object.entries(project.tokens || {}).filter(([, t]) => t.expiresAt > now));
    try {
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(project));
      fs.renameSync(tmp, file);
    } catch (err) {
      console.warn(`[CollabHub] Could not save ${file}: ${err.message}`);
    }
  }

  /** Saves everything now (on shutdown). */
  flushAll() {
    for (const projectId of [...this.saveTimers.keys()]) this.flushProject(projectId);
  }

  /**
   * Whether `presentedKey` is this project's owner key. A project nobody has
   * claimed yet is claimed now: with the key the client already holds (after
   * a server restart without saved data) or with a new one, returned once.
   */
  claimOwner(projectId, presentedKey) {
    const project = this.getProject(projectId);
    if (!project.ownerKeyHash) {
      const key = presentedKey || randomBytes(24).toString('base64url');
      project.ownerKeyHash = hashKey(key);
      this.saveProject(projectId);
      return { owner: true, issuedKey: presentedKey ? null : key };
    }
    return { owner: Boolean(presentedKey) && sameHash(hashKey(presentedKey), project.ownerKeyHash), issuedKey: null };
  }

  isOwnerKey(projectId, key) {
    const project = this.getProject(projectId);
    return Boolean(key && project.ownerKeyHash) && sameHash(hashKey(key), project.ownerKeyHash);
  }

  getProjectMembers(projectId) {
    if (!this.projectMembers.has(projectId)) {
      const defaultMap = new Map();
      // Default initial Owner
      defaultMap.set('user_owner', {
        userId: 'user_owner',
        name: 'Project Owner',
        email: 'owner@designforge.ai',
        role: COLLAB_ROLES.OWNER,
        color: USER_COLORS[0],
        avatar: 'OW',
        joinedAt: new Date().toISOString()
      });
      this.projectMembers.set(projectId, defaultMap);
    }
    return this.projectMembers.get(projectId);
  }

  resolveMemberRole(projectId, userId, inviteToken = null) {
    if (inviteToken && this.shareTokens.has(inviteToken)) {
      const tokenData = this.shareTokens.get(inviteToken);
      if (tokenData.projectId === projectId && tokenData.expiresAt > Date.now()) {
        return tokenData.role;
      }
    }
    const members = this.getProjectMembers(projectId);
    const member = members.get(userId);
    return member ? member.role : COLLAB_ROLES.VIEWER;
  }

  // =========================================================================
  // 2. WebSocket Connection & Event Lifecycle
  // =========================================================================

  initWebSocket() {
    this.wss.on('connection', (ws, req) => {
      const clientId = 'client_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();
      let activeRoom = null;
      let clientUser = null;
      let clientRole = COLLAB_ROLES.VIEWER;

      ws.clientId = clientId;
      ws.isAlive = true;

      ws.on('pong', () => { ws.isAlive = true; });

      ws.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString());
          this.handleClientMessage(ws, message, (room, user, role) => {
            activeRoom = room;
            clientUser = user;
            clientRole = role;
          });
        } catch (err) {
          console.error('[CollabHub] Error parsing client message:', err);
          this.sendJson(ws, { type: 'error', message: 'Malformed JSON payload.' });
        }
      });

      ws.on('close', () => {
        if (activeRoom && activeRoom.clients.has(clientId)) {
          activeRoom.clients.delete(clientId);
          
          // Release any soft leases held by this client
          for (const [nodeId, lease] of activeRoom.leases.entries()) {
            if (lease.clientId === clientId) {
              activeRoom.leases.delete(nodeId);
            }
          }

          // Broadcast peer departure
          this.broadcastToRoom(activeRoom.projectId, {
            type: 'peer_left',
            clientId,
            userId: clientUser?.id,
            timestamp: Date.now()
          }, clientId);
        }
      });
    });

    // Heartbeat ping interval
    this.pingInterval = setInterval(() => {
      for (const client of this.wss.clients) {
        if (client.isAlive === false) {
          client.terminate();
          continue;
        }
        client.isAlive = false;
        client.ping();
      }
    }, 30000);
  }

  handleClientMessage(ws, message, setContext) {
    const { type } = message;

    // -------------------------------------------------------------
    // JOIN ROOM
    // -------------------------------------------------------------
    if (type === 'join') {
      const projectId = message.projectId || 'default-project';
      const user = message.user || {};
      const token = message.token || null;
      const room = this.getOrCreateRoom(projectId);

      // Role: a valid share-link token decides it, so a view-only link stays
      // view-only whatever the client claims. Without a token, the project's
      // owner key makes you the owner (the first person here gets one);
      // otherwise you are a viewer. A role or user id the client claims for
      // itself is never trusted (ids are not signed in, so the member list's
      // roles cannot be matched to a person here).
      const project = this.getProject(projectId);
      const tokenData = token && this.shareTokens.get(token);
      const validToken = tokenData && tokenData.projectId === projectId && tokenData.expiresAt > Date.now();
      let role;
      let issuedKey = null;
      if (validToken) {
        role = tokenData.role;
      } else {
        const claim = this.claimOwner(projectId, message.ownerKey || null);
        issuedKey = claim.issuedKey;
        role = claim.owner ? COLLAB_ROLES.OWNER : COLLAB_ROLES.VIEWER;
      }

      // Pick distinctive user color
      const colorIndex = (room.clients.size + 1) % USER_COLORS.length;
      const userColor = user.color || USER_COLORS[colorIndex];

      const now = Date.now();
      const clientInfo = {
        ws,
        clientId: ws.clientId,
        projectId,
        user: {
          id: user.id || 'user_' + ws.clientId,
          name: user.name || 'Collaborator',
          email: user.email || 'designer@designforge.ai',
          avatar: user.avatar || (user.name ? user.name.substring(0, 2).toUpperCase() : 'DF'),
          color: userColor
        },
        role,
        cursor: { x: 0, y: 0 },
        selection: [],
        viewport: { panX: 0, panY: 0, zoom: 1 },
        joinedAt: user.joinedAt || now,
        lastSeen: now
      };

      room.clients.set(ws.clientId, clientInfo);
      setContext(room, clientInfo.user, role);

      // Send init response with active peers and leases
      const existingPeers = Array.from(room.clients.values())
        .filter(c => c.clientId !== ws.clientId)
        .map(c => ({
          clientId: c.clientId,
          user: c.user,
          role: c.role,
          cursor: c.cursor,
          selection: c.selection,
          viewport: c.viewport,
          joinedAt: c.joinedAt || now
        }));

      this.sendJson(ws, {
        type: 'init',
        clientId: ws.clientId,
        projectId,
        role,
        user: clientInfo.user,
        peers: existingPeers,
        leases: Array.from(room.leases.entries()).map(([nodeId, l]) => ({ nodeId, ...l })),
        roomVersion: room.version,
        // Given once, to the person who claimed the project: keep it to stay owner.
        ...(issuedKey ? { ownerKey: issuedKey } : {}),
        // The server's copy of the file, when it has one.
        serverDoc: project.doc ? { doc: project.doc, version: project.docVersion } : null
      });

      // Broadcast new peer join to existing participants
      this.broadcastToRoom(projectId, {
        type: 'peer_joined',
        peer: {
          clientId: ws.clientId,
          user: clientInfo.user,
          role,
          joinedAt: clientInfo.joinedAt
        },
        timestamp: Date.now()
      }, ws.clientId);
      return;
    }

    const room = this.rooms.get(message.projectId);
    if (!room) {
      this.sendJson(ws, { type: 'error', message: 'Room not found. Join room first.' });
      return;
    }

    const client = room.clients.get(ws.clientId);
    if (!client) {
      this.sendJson(ws, { type: 'error', message: 'Client not registered in room.' });
      return;
    }

    // -------------------------------------------------------------
    // PRESENCE UPDATE (Cursor, Selection, Viewport)
    // -------------------------------------------------------------
    if (type === 'presence') {
      client.cursor = message.cursor || client.cursor;
      client.selection = message.selection || client.selection;
      client.viewport = message.viewport || client.viewport;
      client.lastSeen = Date.now();

      this.broadcastToRoom(room.projectId, {
        type: 'presence_update',
        clientId: ws.clientId,
        user: client.user,
        cursor: client.cursor,
        selection: client.selection,
        viewport: client.viewport,
        activePageId: message.activePageId || 'page_1',
        timestamp: Date.now()
      }, ws.clientId);
      return;
    }

    // -------------------------------------------------------------
    // DOCUMENT OPERATION MUTATION (Transaction Broadcast)
    // -------------------------------------------------------------
    if (type === 'operation') {
      // SERVER-SIDE PERMISSION ENFORCEMENT
      if (client.role === COLLAB_ROLES.VIEWER || client.role === COLLAB_ROLES.REVIEWER) {
        this.sendJson(ws, {
          type: 'operation_rejected',
          opId: message.opId,
          reason: `Permission denied: ${client.role} access is read-only.`
        });
        return;
      }

      // Check soft lease conflicts
      if (message.targetNodeId && room.leases.has(message.targetNodeId)) {
        const lease = room.leases.get(message.targetNodeId);
        if (lease.expiresAt > Date.now() && lease.clientId !== ws.clientId) {
          this.sendJson(ws, {
            type: 'operation_rejected',
            opId: message.opId,
            reason: `Node ${message.targetNodeId} is currently being modified by another collaborator.`
          });
          return;
        }
      }

      room.version += 1;
      // Keep the server's copy of the file up to date.
      const project = this.getProject(room.projectId);
      if (message.opType === 'doc_patch' && message.payload && project.doc) {
        try {
          applyDocPatch(project.doc, JSON.parse(JSON.stringify(message.payload)));
          project.docVersion += 1;
          this.saveProject(room.projectId);
        } catch (err) {
          console.warn('[CollabHub] Could not apply a patch to the stored file:', err.message);
        }
      }
      const broadcastPayload = {
        type: 'operation_broadcast',
        clientId: ws.clientId,
        user: client.user,
        opId: message.opId || `op_${Date.now()}`,
        opType: message.opType,
        commandName: message.commandName,
        targetNodeId: message.targetNodeId,
        payload: message.payload,
        roomVersion: room.version,
        docVersion: project.docVersion,
        timestamp: Date.now()
      };

      room.operationLog.push(broadcastPayload);
      if (room.operationLog.length > 500) room.operationLog.shift(); // Keep bounded

      // Acknowledge to sender
      this.sendJson(ws, {
        type: 'operation_ack',
        opId: message.opId,
        roomVersion: room.version,
        docVersion: project.docVersion,
        status: 'committed'
      });

      // Broadcast to all other peers in the room
      this.broadcastToRoom(room.projectId, broadcastPayload, ws.clientId);
      return;
    }

    // -------------------------------------------------------------
    // INITIAL DOCUMENT HAND-OFF for someone who opened a share link
    // -------------------------------------------------------------
    if (type === 'doc_request') {
      // The server's own copy, when it has one.
      const project = this.getProject(room.projectId);
      if (project.doc) {
        this.sendJson(ws, { type: 'doc_state', doc: project.doc, docVersion: project.docVersion, user: { name: 'the server' } });
        return;
      }
      // Otherwise ask the people who can edit; whoever has the file open answers.
      for (const [cId, other] of room.clients.entries()) {
        if (cId === ws.clientId || ![COLLAB_ROLES.OWNER, COLLAB_ROLES.LEAD, COLLAB_ROLES.EDITOR].includes(other.role)) continue;
        this.sendJson(other.ws, { type: 'doc_request', requesterId: ws.clientId, user: client.user });
      }
      return;
    }

    if (type === 'doc_state') {
      if (![COLLAB_ROLES.OWNER, COLLAB_ROLES.LEAD, COLLAB_ROLES.EDITOR].includes(client.role)) return;
      const target = room.clients.get(message.to);
      if (target) this.sendJson(target.ws, { type: 'doc_state', doc: message.doc, user: client.user });
      this.seedDocument(room.projectId, message.doc);
      return;
    }

    // An editor with the file open gives the server its first copy.
    if (type === 'doc_seed') {
      if (!EDIT_ROLES.includes(client.role)) return;
      const project = this.getProject(room.projectId);
      if (project.doc) {
        // Already stored: send it back so the client can reconcile.
        this.sendJson(ws, { type: 'doc_seed_rejected', serverDoc: { doc: project.doc, version: project.docVersion } });
        return;
      }
      this.seedDocument(room.projectId, message.doc);
      this.sendJson(ws, { type: 'doc_seeded', docVersion: project.docVersion });
      return;
    }

    // -------------------------------------------------------------
    // SOFT OBJECT LEASES (Acquire / Release)
    // -------------------------------------------------------------
    if (type === 'request_lease') {
      const { nodeId, ttlMs = 5000 } = message;
      const now = Date.now();
      const existing = room.leases.get(nodeId);

      if (existing && existing.expiresAt > now && existing.clientId !== ws.clientId) {
        this.sendJson(ws, {
          type: 'lease_response',
          nodeId,
          granted: false,
          heldBy: existing.user
        });
        return;
      }

      room.leases.set(nodeId, {
        clientId: ws.clientId,
        user: client.user,
        expiresAt: now + ttlMs
      });

      this.sendJson(ws, { type: 'lease_response', nodeId, granted: true });
      this.broadcastToRoom(room.projectId, {
        type: 'lease_acquired',
        nodeId,
        clientId: ws.clientId,
        user: client.user,
        expiresAt: now + ttlMs
      }, ws.clientId);
      return;
    }

    if (type === 'release_lease') {
      const { nodeId } = message;
      const existing = room.leases.get(nodeId);
      if (existing && existing.clientId === ws.clientId) {
        room.leases.delete(nodeId);
        this.broadcastToRoom(room.projectId, {
          type: 'lease_released',
          nodeId,
          clientId: ws.clientId
        });
      }
      return;
    }

    // -------------------------------------------------------------
    // COLLABORATIVE COMMENTS
    // -------------------------------------------------------------
    if (type === 'comment') {
      if (client.role === COLLAB_ROLES.VIEWER) {
        this.sendJson(ws, { type: 'error', message: 'Viewer role cannot post comments.' });
        return;
      }

      this.broadcastToRoom(room.projectId, {
        type: 'comment_broadcast',
        action: message.action || 'add',
        comment: message.comment,
        clientId: ws.clientId,
        user: client.user,
        timestamp: Date.now()
      });
      return;
    }
  }

  seedDocument(projectId, doc) {
    const project = this.getProject(projectId);
    if (project.doc || !doc || typeof doc !== 'object' || doc.id !== projectId || !Array.isArray(doc.pages)) return false;
    project.doc = JSON.parse(JSON.stringify(doc));
    project.docVersion += 1;
    this.saveProject(projectId);
    return true;
  }

  /** Ids of every project with a stored document (in memory or saved). */
  listProjectIds() {
    const ids = new Set([...this.projects.entries()].filter(([, p]) => p.doc).map(([id]) => id));
    if (this.dataDir && fs.existsSync(this.dataDir)) {
      for (const f of fs.readdirSync(this.dataDir)) {
        const id = f.endsWith('.json') ? f.slice(0, -5) : null;
        if (id && SAFE_PROJECT_ID.test(id)) ids.add(id);
      }
    }
    return [...ids].filter(id => this.getProject(id)?.doc);
  }

  /** Who has a project open right now, with their selections. */
  openEditors(projectId) {
    const room = this.rooms.get(projectId);
    if (!room) return [];
    return [...room.clients.values()].map(c => ({
      name: c.user?.name || 'Someone',
      role: c.role,
      selection: Array.isArray(c.selection) ? c.selection.slice(0, 200) : []
    }));
  }

  /**
   * Sends a change committed by the patch service (an agent, a rollback) to
   * everyone with the project open, as the same layer patch a collaborator's
   * edit produces, so editors merge it the same way (undo keeps it).
   */
  broadcastAgentPatch(projectId, patch, actor, docVersion) {
    const room = this.rooms.get(projectId);
    const payload = {
      type: 'operation_broadcast',
      clientId: `agent:${actor?.id || 'unknown'}`,
      user: { id: actor?.id || 'agent', name: actor?.name || actor?.id || 'Agent', kind: actor?.kind || 'agent' },
      opId: `agent_${Date.now()}`,
      opType: 'doc_patch',
      commandName: 'Agent change',
      targetNodeId: null,
      payload: patch,
      roomVersion: room ? ++room.version : 0,
      docVersion,
      timestamp: Date.now()
    };
    if (!room) return;
    room.operationLog.push(payload);
    if (room.operationLog.length > 500) room.operationLog.shift();
    this.broadcastToRoom(projectId, payload);
  }

  broadcastToRoom(projectId, payload, excludeClientId = null) {
    const room = this.rooms.get(projectId);
    if (!room) return;
    const msgString = JSON.stringify(payload);

    for (const [cId, client] of room.clients.entries()) {
      if (excludeClientId && cId === excludeClientId) continue;
      if (client.ws.readyState === 1 /* OPEN */) {
        client.ws.send(msgString);
      }
    }
  }

  sendJson(ws, payload) {
    if (ws.readyState === 1 /* OPEN */) {
      ws.send(JSON.stringify(payload));
    }
  }

  // =========================================================================
  // 3. REST API Route Handler for Sharing & Permissions
  // =========================================================================

  /** Changes to who can open a project need its owner key (header x-collab-owner-key). */
  requireOwner(req, projectId) {
    const key = req.headers?.['x-collab-owner-key'];
    if (this.isOwnerKey(projectId, key)) return null;
    return { status: 403, body: { success: false, message: 'Only the owner of this file can do that. Open the file yourself (not through a share link) to manage sharing.' } };
  }

  handleHttpRequest(req, res, pathname, queryParams, body) {
    // 1. GET /api/collab/project/:projectId/members
    const membersMatch = pathname.match(/^\/api\/collab\/project\/([a-zA-Z0-9_-]+)\/members$/);
    if (membersMatch && req.method === 'GET') {
      const projectId = membersMatch[1];
      const members = this.getProjectMembers(projectId);
      return {
        status: 200,
        body: {
          success: true,
          projectId,
          members: Array.from(members.values())
        }
      };
    }

    // 2. POST /api/collab/project/:projectId/invite
    const inviteMatch = pathname.match(/^\/api\/collab\/project\/([a-zA-Z0-9_-]+)\/invite$/);
    if (inviteMatch && req.method === 'POST') {
      const projectId = inviteMatch[1];
      const denied = this.requireOwner(req, projectId);
      if (denied) return denied;
      const members = this.getProjectMembers(projectId);
      const email = body.email || 'collaborator@designforge.ai';
      const role = body.role || COLLAB_ROLES.EDITOR;
      const userId = 'user_' + Math.random().toString(36).substring(2, 9);
      const name = body.name || email.split('@')[0];

      const newMember = {
        userId,
        name,
        email,
        role,
        color: USER_COLORS[members.size % USER_COLORS.length],
        avatar: name.substring(0, 2).toUpperCase(),
        joinedAt: new Date().toISOString()
      };
      members.set(userId, newMember);

      return {
        status: 201,
        body: { success: true, member: newMember }
      };
    }

    // 3. POST /api/collab/project/:projectId/share-link (Environment-Aware URL)
    const shareLinkMatch = pathname.match(/^\/api\/collab\/project\/([a-zA-Z0-9_-]+)\/share-link$/);
    if (shareLinkMatch && req.method === 'POST') {
      const projectId = shareLinkMatch[1];
      const denied = this.requireOwner(req, projectId);
      if (denied) return denied;
      // A link can give at most editor rights; ownership stays with the key.
      const role = [COLLAB_ROLES.LEAD, COLLAB_ROLES.EDITOR, COLLAB_ROLES.REVIEWER, COLLAB_ROLES.VIEWER].includes(body.role) ? body.role : COLLAB_ROLES.EDITOR;
      const ttlHours = Math.min(Math.max(Number(body.ttlHours) || 72, 1), 24 * 30);
      const token = 'sh_' + randomBytes(18).toString('base64url');
      const expiresAt = Date.now() + ttlHours * 3600 * 1000;

      this.shareTokens.set(token, { projectId, role, expiresAt });
      const project = this.getProject(projectId);
      project.tokens = { ...(project.tokens || {}), [token]: { role, expiresAt } };
      this.saveProject(projectId);

      const host = req.headers.host || '127.0.0.1:3001';
      const protocol = req.headers['x-forwarded-proto'] || (host.includes('localhost') || host.includes('127.0.0.1') ? 'http' : 'https');
      const origin = `${protocol}://${host}`;
      const shareUrl = `${origin}/#project=${projectId}&role=${role}&token=${token}`;

      return {
        status: 200,
        body: {
          success: true,
          shareUrl,
          token,
          role,
          expiresAt
        }
      };
    }

    // 4. POST /api/collab/project/:projectId/role (Update Member Role)
    const roleMatch = pathname.match(/^\/api\/collab\/project\/([a-zA-Z0-9_-]+)\/role$/);
    if (roleMatch && req.method === 'POST') {
      const projectId = roleMatch[1];
      const denied = this.requireOwner(req, projectId);
      if (denied) return denied;
      const members = this.getProjectMembers(projectId);
      const { userId, role } = body;
      const member = members.get(userId);
      if (!member) {
        return { status: 404, body: { success: false, message: 'Member not found' } };
      }
      member.role = role;
      return { status: 200, body: { success: true, member } };
    }

    // 5. DELETE /api/collab/project/:projectId/member/:userId (Revoke Member)
    const revokeMatch = pathname.match(/^\/api\/collab\/project\/([a-zA-Z0-9_-]+)\/member\/([a-zA-Z0-9_-]+)$/);
    if (revokeMatch && req.method === 'DELETE') {
      const projectId = revokeMatch[1];
      const denied = this.requireOwner(req, projectId);
      if (denied) return denied;
      const userId = revokeMatch[2];
      const members = this.getProjectMembers(projectId);
      const member = members.get(userId);
      if (member && member.role === COLLAB_ROLES.OWNER) {
        return { status: 403, body: { success: false, message: 'Cannot revoke project owner.' } };
      }
      members.delete(userId);
      return { status: 200, body: { success: true, message: 'Member revoked.' } };
    }

    return null;
  }
}
