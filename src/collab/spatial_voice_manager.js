/**
 * DesignForge AI — Spatial Audio & Collaborative Voice Manager
 * Conforms to Roadmap Milestone 4 (Q2 2027)
 * Manages WebRTC audio sessions, calculates spatial distance & stereo panning
 * based on multiplayer cursor positions, and powers visual talking halos.
 */

export class SpatialVoiceManager {
  constructor(options = {}) {
    this.localUserId = options.userId || 'user_local';
    this.maxSpatialDistance = options.maxSpatialDistance || 2400; // Canvas pixels
    this.isMuted = false;
    this.isDeafened = false;
    this.spatialAudioEnabled = true;
    this.peers = new Map(); // peerId -> { user, cursorX, cursorY, isSpeaking, volume, pan, audioNode }
    this.localCursor = { x: 0, y: 0 };
    this.onStateChange = options.onStateChange || (() => {});
  }

  /**
   * Update the local user's viewport center / cursor position
   */
  updateLocalPosition(x, y) {
    this.localCursor = { x, y };
    this.recomputeAllSpatialNodes();
  }

  /**
   * Update a peer's cursor position on the canvas
   */
  updatePeerCursor(peerId, x, y) {
    if (!this.peers.has(peerId)) {
      this.peers.set(peerId, {
        peerId,
        cursorX: x,
        cursorY: y,
        isSpeaking: false,
        speakingLevel: 0,
        volume: 1.0,
        pan: 0.0
      });
    } else {
      const peer = this.peers.get(peerId);
      peer.cursorX = x;
      peer.cursorY = y;
    }

    this.recomputeSpatialNode(peerId);
  }

  /**
   * Sets the speaking state of a peer (detected via WebRTC voice activity)
   */
  setPeerSpeaking(peerId, isSpeaking, speakingLevel = 80) {
    let peer = this.peers.get(peerId);
    if (!peer) {
      peer = {
        peerId,
        cursorX: 0,
        cursorY: 0,
        isSpeaking,
        speakingLevel: isSpeaking ? speakingLevel : 0,
        volume: 1.0,
        pan: 0.0
      };
      this.peers.set(peerId, peer);
    } else {
      peer.isSpeaking = isSpeaking;
      peer.speakingLevel = isSpeaking ? speakingLevel : 0;
    }

    this.onStateChange({ type: 'speaking_update', peerId, peer });
    return peer;
  }

  /**
   * Calculates Euclidean distance, volume attenuation, and stereo panning
   */
  computeSpatialParameters(localX, localY, peerX, peerY) {
    if (!this.spatialAudioEnabled) {
      return { distance: 0, volume: 1.0, pan: 0.0 };
    }

    const dx = peerX - localX;
    const dy = peerY - localY;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // Distance attenuation: linear dropoff down to 10% minimum audible floor
    const normalizedDist = Math.min(1.0, distance / this.maxSpatialDistance);
    const volume = Math.max(0.1, 1.0 - normalizedDist * 0.9);

    // Stereo panning (-1.0 to +1.0)
    const panRange = 1200; // pixels to reach hard left or right
    const pan = Math.max(-1.0, Math.min(1.0, dx / panRange));

    return {
      distance: Math.round(distance),
      volume: parseFloat(volume.toFixed(2)),
      pan: parseFloat(pan.toFixed(2))
    };
  }

  recomputeSpatialNode(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return;

    const spatial = this.computeSpatialParameters(
      this.localCursor.x,
      this.localCursor.y,
      peer.cursorX,
      peer.cursorY
    );

    peer.distance = spatial.distance;
    peer.volume = this.isDeafened ? 0 : spatial.volume;
    peer.pan = spatial.pan;

    this.onStateChange({ type: 'spatial_update', peerId, peer });
  }

  recomputeAllSpatialNodes() {
    for (const peerId of this.peers.keys()) {
      this.recomputeSpatialNode(peerId);
    }
  }

  /**
   * Calculates visual talking halo concentric ring dimensions and opacity
   * for multiplayer cursor avatar rendering on canvas
   */
  calculateTalkingHaloStyle(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer || !peer.isSpeaking) {
      return { active: false, radiusPx: 0, opacity: 0, color: 'transparent' };
    }

    const baseRadius = 24; // Base avatar radius
    const pulseFactor = (peer.speakingLevel || 50) / 100;
    const haloRadius = baseRadius + pulseFactor * 16;
    const opacity = 0.4 + pulseFactor * 0.4;

    return {
      active: true,
      radiusPx: Math.round(haloRadius),
      opacity: parseFloat(opacity.toFixed(2)),
      color: 'rgba(99, 102, 241, ' + opacity.toFixed(2) + ')'
    };
  }

  toggleMute() {
    this.isMuted = !this.isMuted;
    this.onStateChange({ type: 'local_mute', isMuted: this.isMuted });
    return this.isMuted;
  }

  toggleDeafen() {
    this.isDeafened = !this.isDeafened;
    this.recomputeAllSpatialNodes();
    this.onStateChange({ type: 'local_deafen', isDeafened: this.isDeafened });
    return this.isDeafened;
  }

  toggleSpatialAudio() {
    this.spatialAudioEnabled = !this.spatialAudioEnabled;
    this.recomputeAllSpatialNodes();
    return this.spatialAudioEnabled;
  }
}
