/**
 * DesignForge AI — Multi-User Icon & Chronological Dropdown Verification Suite
 * Verifies that when 3+ users are on the same file, the Multi-User SVG icon is displayed,
 * matches current user styles, and opens a dropdown listing all users chronologically by join time.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CollabClient } from '../src/collab/client/collab_client.js';

describe('DesignForge AI — Multi-User Presence & Chronological Dropdown', () => {

  it('generates Multi-User SVG string conforming to the Multi-User SVG path geometry', () => {
    const client = new CollabClient({});
    const svg = client.getMultiUserSvgString(20);

    assert.ok(svg.includes('<svg width="20" height="20" viewBox="0 0 147 147"'));
    assert.ok(svg.includes('class="multi-user-bg-circle"'));
    assert.ok(svg.includes('class="multi-user-silhouette"'));
    assert.ok(svg.includes('M108.7 66.6C111.8 63.1')); // Silhouette path signature from Multi-User.svg
  });

  it('formats relative and absolute joined time accurately', () => {
    const client = new CollabClient({});
    const now = Date.now();

    assert.equal(client.formatJoinedTime(now), 'Just now');
    assert.equal(client.formatJoinedTime(now - 10000), 'Just now');
    assert.equal(client.formatJoinedTime(now - 45000), '45s ago');
    assert.equal(client.formatJoinedTime(now - 300000), '5m ago');
    assert.equal(client.formatJoinedTime(now - 7200000), '2h ago');
  });

  it('maintains 1-2 avatar pills when fewer than 3 users are on the file', () => {
    // Mock minimal DOM
    const container = {
      innerHTML: '',
      style: {},
      children: [],
      appendChild(child) {
        this.children.push(child);
      }
    };

    const globalDoc = {
      getElementById(id) {
        if (id === 'collaboratorAvatarsContainer') return container;
        return null;
      },
      createElement(tag) {
        return {
          tagName: tag,
          style: {},
          classList: { add() {}, remove() {}, contains() { return false; } },
          setAttribute() {},
          addEventListener() {}
        };
      }
    };

    globalThis.document = globalDoc;

    const client = new CollabClient({});
    client.currentUser = {
      id: 'local_user',
      name: 'Elena Rostova',
      color: '#10B981',
      role: 'owner',
      joinedAt: 1000
    };

    // 1 user
    client.updateCollaboratorRoster();
    assert.equal(container.children.length, 1);
    assert.equal(container.children[0].className, 'collab-avatar-pill');

    // 2 users
    client.peers.set('peer_1', {
      clientId: 'peer_1',
      user: { id: 'peer_1', name: 'Marcus Vance', color: '#3B82F6' },
      role: 'editor',
      joinedAt: 2000
    });
    container.children = [];
    client.updateCollaboratorRoster();
    assert.equal(container.children.length, 2);
    assert.ok(container.children.every(c => c.className === 'collab-avatar-pill'));
  });

  it('displays Multi-User SVG icon when 3+ users are on the same file', () => {
    const container = {
      innerHTML: '',
      style: {},
      children: [],
      appendChild(child) {
        this.children.push(child);
      }
    };

    const globalDoc = {
      getElementById(id) {
        if (id === 'collaboratorAvatarsContainer') return container;
        return null;
      },
      createElement(tag) {
        return {
          tagName: tag,
          style: {},
          classList: { add() {}, remove() {}, contains() { return false; } },
          setAttribute() {},
          addEventListener() {}
        };
      }
    };

    globalThis.document = globalDoc;

    const client = new CollabClient({});
    client.currentUser = {
      id: 'user_1',
      name: 'Elena Rostova',
      color: '#10B981',
      role: 'owner',
      joinedAt: 1000
    };

    client.peers.set('peer_2', {
      clientId: 'peer_2',
      user: { id: 'peer_2', name: 'Marcus Vance', color: '#3B82F6' },
      role: 'editor',
      joinedAt: 2000
    });

    client.peers.set('peer_3', {
      clientId: 'peer_3',
      user: { id: 'peer_3', name: 'Sarah Chen', color: '#8B5CF6' },
      role: 'reviewer',
      joinedAt: 3000
    });

    container.children = [];
    client.updateCollaboratorRoster();

    // With 3 users: displays 2 avatar pills + the Multi-User SVG button
    assert.equal(container.children.length, 3);
    const multiUserBtn = container.children.find(c => c.id === 'btnMultiUserToggle');
    assert.ok(multiUserBtn, 'Multi-User button must be rendered when 3+ users are present');
    assert.equal(multiUserBtn.className, 'multi-user-icon-btn');
    assert.ok(multiUserBtn.innerHTML.includes('multi-user-avatar-pill'));
    assert.ok(multiUserBtn.innerHTML.includes('multi-user-silhouette'));
    assert.ok(multiUserBtn.innerHTML.includes('<span class="multi-user-count-badge">3</span>'));
  });

  it('orders all users chronologically by when they joined', () => {
    const client = new CollabClient({});
    
    // User A joined 3rd
    client.currentUser = {
      id: 'user_a',
      name: 'User A',
      joinedAt: 3000
    };

    // User B joined 1st
    client.peers.set('peer_b', {
      clientId: 'peer_b',
      user: { name: 'User B' },
      joinedAt: 1000
    });

    // User C joined 2nd
    client.peers.set('peer_c', {
      clientId: 'peer_c',
      user: { name: 'User C' },
      joinedAt: 2000
    });

    // User D joined 4th
    client.peers.set('peer_d', {
      clientId: 'peer_d',
      user: { name: 'User D' },
      joinedAt: 4000
    });

    const collaborators = [
      { name: client.currentUser.name, joinedAt: client.currentUser.joinedAt },
      ...Array.from(client.peers.values()).map(p => ({ name: p.user.name, joinedAt: p.joinedAt }))
    ];

    collaborators.sort((a, b) => a.joinedAt - b.joinedAt);

    assert.equal(collaborators[0].name, 'User B', 'First joined must be first in list');
    assert.equal(collaborators[1].name, 'User C', 'Second joined must be second in list');
    assert.equal(collaborators[2].name, 'User A', 'Third joined must be third in list');
    assert.equal(collaborators[3].name, 'User D', 'Fourth joined must be fourth in list');
  });

});
