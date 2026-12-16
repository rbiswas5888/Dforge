/**
 * DesignForge AI Prototyping Engine — Dynamic Previewer & Responsive Viewport Engine
 * Conforms to PRD Section 5.8, 10.3, 18 (Dynamic previewer), 21
 *
 * Isolates preview stage scaling from simulated CSS viewport dimensions,
 * manages built-in and custom device profiles, orientation, and breakpoints.
 */

export const BUILTIN_VIEWPORT_PROFILES = [
  {
    id: 'responsive',
    name: 'Responsive Canvas',
    category: 'responsive',
    viewport: { widthCssPx: 1280, heightCssPx: 800 },
    orientation: 'landscape',
    devicePixelRatio: 1,
    rotatable: true,
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 }
  },
  {
    id: 'iphone16',
    name: 'iPhone 16 Pro',
    category: 'mobile',
    viewport: { widthCssPx: 393, heightCssPx: 852 },
    orientation: 'portrait',
    devicePixelRatio: 3,
    rotatable: true,
    safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 }
  },
  {
    id: 'pixel9',
    name: 'Google Pixel 9',
    category: 'mobile',
    viewport: { widthCssPx: 412, heightCssPx: 923 },
    orientation: 'portrait',
    devicePixelRatio: 2.625,
    rotatable: true,
    safeAreaInsets: { top: 42, right: 0, bottom: 24, left: 0 }
  },
  {
    id: 'mobile_small',
    name: 'Mobile Compact (320px)',
    category: 'mobile',
    viewport: { widthCssPx: 320, heightCssPx: 568 },
    orientation: 'portrait',
    devicePixelRatio: 2,
    rotatable: true,
    safeAreaInsets: { top: 20, right: 0, bottom: 0, left: 0 }
  },
  {
    id: 'ipad_pro',
    name: 'iPad Pro 11"',
    category: 'tablet',
    viewport: { widthCssPx: 834, heightCssPx: 1194 },
    orientation: 'portrait',
    devicePixelRatio: 2,
    rotatable: true,
    safeAreaInsets: { top: 24, right: 0, bottom: 20, left: 0 }
  },
  {
    id: 'desktop_hd',
    name: 'Desktop 1440×900',
    category: 'desktop',
    viewport: { widthCssPx: 1440, heightCssPx: 900 },
    orientation: 'landscape',
    devicePixelRatio: 1,
    rotatable: false,
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 }
  },
  {
    id: 'desktop_fhd',
    name: 'Desktop 1920×1080',
    category: 'desktop',
    viewport: { widthCssPx: 1920, heightCssPx: 1080 },
    orientation: 'landscape',
    devicePixelRatio: 1,
    rotatable: false,
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 }
  }
];

export const DEFAULT_BREAKPOINTS = [
  { id: 'xs', name: 'Mobile', maxWidth: 639 },
  { id: 'sm', name: 'Mobile Large', minWidth: 640, maxWidth: 767 },
  { id: 'md', name: 'Tablet', minWidth: 768, maxWidth: 1023 },
  { id: 'lg', name: 'Desktop', minWidth: 1024, maxWidth: 1439 },
  { id: 'xl', name: 'Wide Desktop', minWidth: 1440 }
];

/**
 * PRD 10.3.1 Fit-scale calculation
 */
export function calculateFitScale(stageWidth, stageHeight, viewportWidth, viewportHeight, padding = 0) {
  const availW = Math.max(1, stageWidth - padding * 2);
  const availH = Math.max(1, stageHeight - padding * 2);
  const vpW = Math.max(1, viewportWidth);
  const vpH = Math.max(1, viewportHeight);
  return Math.min(availW / vpW, availH / vpH);
}

export class ViewportProfileManager {
  constructor(customProfiles = []) {
    this.profiles = new Map();
    for (const p of BUILTIN_VIEWPORT_PROFILES) {
      this.profiles.set(p.id, structuredCloneSimple(p));
    }
    for (const cp of customProfiles) {
      this.registerProfile(cp);
    }
  }

  registerProfile(profile) {
    if (!profile || !profile.id || !profile.viewport) return null;
    const widthCssPx = Math.max(200, Number(profile.viewport.widthCssPx) || 375);
    const heightCssPx = Math.max(200, Number(profile.viewport.heightCssPx) || 667);
    const normalized = {
      id: profile.id,
      name: profile.name || profile.id,
      category: profile.category || 'custom',
      viewport: { widthCssPx, heightCssPx },
      orientation: profile.orientation === 'landscape' ? 'landscape' : 'portrait',
      devicePixelRatio: Number(profile.devicePixelRatio) || 1,
      rotatable: profile.rotatable !== false,
      safeAreaInsets: profile.safeAreaInsets || { top: 0, right: 0, bottom: 0, left: 0 }
    };
    this.profiles.set(normalized.id, normalized);
    return normalized;
  }

  getProfile(profileId) {
    return this.profiles.get(profileId) || this.profiles.get('responsive');
  }

  listProfiles() {
    return Array.from(this.profiles.values());
  }
}

export class ResponsiveLayoutAdapter {
  constructor(breakpoints = DEFAULT_BREAKPOINTS) {
    this.breakpoints = breakpoints;
  }

  getActiveBreakpoint(widthCssPx) {
    const w = Number(widthCssPx) || 0;
    for (const bp of this.breakpoints) {
      const minOk = bp.minWidth === undefined || w >= bp.minWidth;
      const maxOk = bp.maxWidth === undefined || w <= bp.maxWidth;
      if (minOk && maxOk) return bp;
    }
    return this.breakpoints[this.breakpoints.length - 1] || { id: 'default', name: 'Default' };
  }

  /**
   * Evaluates responsive layout compatibility without mutating source frames
   */
  evaluateFrameResponsiveness(frame, viewport) {
    if (!frame) return { responsive: false, breakpoint: null, diagnostics: [] };
    const bp = this.getActiveBreakpoint(viewport.widthCssPx);
    const hasAutoLayout = frame.layout && frame.layout.mode && frame.layout.mode !== 'none';
    const hasConstraints = Boolean(frame.constraints || frame.layout?.sizingHorizontal === 'fill');
    const diagnostics = [];

    if (!hasAutoLayout && !hasConstraints && frame.transform?.width && frame.transform.width > viewport.widthCssPx) {
      diagnostics.push({
        code: 'FIXED_FRAME_OVERFLOW',
        severity: 'info',
        message: `Frame "${frame.name || frame.id}" has fixed width (${frame.transform.width}px) exceeding simulated viewport (${viewport.widthCssPx}px) without responsive constraints.`
      });
    }

    return {
      responsive: hasAutoLayout || hasConstraints,
      breakpoint: bp,
      simulatedWidth: viewport.widthCssPx,
      simulatedHeight: viewport.heightCssPx,
      diagnostics
    };
  }
}

export class DynamicPreviewController {
  constructor(options = {}) {
    this.profileManager = new ViewportProfileManager(options.customProfiles || []);
    this.layoutAdapter = new ResponsiveLayoutAdapter(options.breakpoints || DEFAULT_BREAKPOINTS);
    this.stageSize = { width: options.stageWidth || 1280, height: options.stageHeight || 800 };
    this.activeProfileId = options.profileId || 'responsive';
    const initial = this.profileManager.getProfile(this.activeProfileId);
    this.viewport = { ...initial.viewport };
    this.orientation = initial.orientation;
    this.scaleMode = options.scaleMode || 'fitToView'; // 'fitToView' | 'actualSize' | 'responsive' | 'custom'
    this.customScale = 1;
    this.fullscreen = false;
    this.listeners = new Set();
  }

  onChange(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  emit() {
    const state = this.getState();
    for (const cb of this.listeners) {
      try { cb(state); } catch {}
    }
  }

  setStageSize(width, height) {
    // Stage resize changes fitScale only — NEVER mutates simulated viewport dimensions (PRD 10.3.2)
    this.stageSize = {
      width: Math.max(100, Number(width) || 100),
      height: Math.max(100, Number(height) || 100)
    };
    if (this.scaleMode === 'responsive' && this.activeProfileId === 'responsive') {
      this.viewport = { widthCssPx: this.stageSize.width, heightCssPx: this.stageSize.height };
    }
    this.emit();
  }

  async setProfile(profileId) {
    const profile = this.profileManager.getProfile(profileId);
    this.activeProfileId = profile.id;
    this.orientation = profile.orientation;
    this.viewport = { ...profile.viewport };
    this.emit();
  }

  async setViewport(size) {
    this.viewport = {
      widthCssPx: Math.max(200, Number(size.widthCssPx) || this.viewport.widthCssPx),
      heightCssPx: Math.max(200, Number(size.heightCssPx) || this.viewport.heightCssPx)
    };
    this.activeProfileId = 'custom';
    this.emit();
  }

  setScaleMode(mode, customScale = 1) {
    this.scaleMode = ['fitToView', 'actualSize', 'responsive', 'custom'].includes(mode) ? mode : 'fitToView';
    if (mode === 'custom') {
      this.customScale = Math.max(0.1, Math.min(4, Number(customScale) || 1));
    }
    this.emit();
  }

  async setOrientation(orientation) {
    const profile = this.profileManager.getProfile(this.activeProfileId);
    if (profile && !profile.rotatable) {
      return; // Profile does not support rotation (PRD 10.3.2)
    }
    const next = orientation === 'landscape' ? 'landscape' : 'portrait';
    if (next !== this.orientation) {
      this.orientation = next;
      const w = this.viewport.widthCssPx;
      const h = this.viewport.heightCssPx;
      this.viewport = { widthCssPx: h, heightCssPx: w };
      this.emit();
    }
  }

  async setFullscreen(enabled) {
    this.fullscreen = Boolean(enabled);
    this.emit();
  }

  getViewport() {
    return Object.freeze({ ...this.viewport });
  }

  getActiveBreakpoint() {
    return this.layoutAdapter.getActiveBreakpoint(this.viewport.widthCssPx)?.id || null;
  }

  getScaleFactor() {
    if (this.scaleMode === 'actualSize') return 1;
    if (this.scaleMode === 'custom') return this.customScale;
    if (this.scaleMode === 'responsive') return 1;
    return calculateFitScale(
      this.stageSize.width,
      this.stageSize.height,
      this.viewport.widthCssPx,
      this.viewport.heightCssPx,
      24
    );
  }

  getState() {
    const bp = this.layoutAdapter.getActiveBreakpoint(this.viewport.widthCssPx);
    return {
      profileId: this.activeProfileId,
      viewport: this.getViewport(),
      stageSize: { ...this.stageSize },
      orientation: this.orientation,
      scaleMode: this.scaleMode,
      scaleFactor: Number(this.getScaleFactor().toFixed(4)),
      scaleLabel: this.scaleMode === 'actualSize' ? '100% CSS scale' : `${Math.round(this.getScaleFactor() * 100)}%`,
      activeBreakpoint: bp,
      fullscreen: this.fullscreen
    };
  }
}

function structuredCloneSimple(obj) {
  return JSON.parse(JSON.stringify(obj));
}
