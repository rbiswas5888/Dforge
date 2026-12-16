/**
 * DesignForge AI — Advanced Micro-Interaction Timeline & Keyframe Engine
 * Conforms to Roadmap Milestone 3 (Q1 2027)
 * Provides keyframe tracks, cubic bezier curve evaluation, layer morphing
 * for smart-animate transitions, and CSS / Framer Motion code generation.
 */

export const EASING_PRESETS = {
  LINEAR: [0, 0, 1, 1],
  EASE: [0.25, 0.1, 0.25, 1],
  EASE_IN: [0.42, 0, 1, 1],
  EASE_OUT: [0, 0, 0.58, 1],
  EASE_IN_OUT: [0.42, 0, 0.58, 1],
  BOUNCE: [0.175, 0.885, 0.32, 1.275],
  SPRING: [0.5, 1.5, 0.5, 1],
  ANTICIPATE: [0.36, 0, 0.66, -0.56]
};

/**
 * Solve cubic bezier curve at parameter t
 */
export function solveCubicBezier(t, [p1x, p1y, p2x, p2y] = EASING_PRESETS.EASE) {
  // Clamp
  const clampedT = Math.max(0, Math.min(1, t));

  const cx = 3 * p1x;
  const bx = 3 * (p2x - p1x) - cx;
  const ax = 1 - cx - bx;

  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;

  // Approximate parametric root
  let currentT = clampedT;
  for (let i = 0; i < 5; i++) {
    const currentX = ((ax * currentT + bx) * currentT + cx) * currentT;
    const dx = (3 * ax * currentT + 2 * bx) * currentT + cx;
    if (Math.abs(dx) < 1e-6) break;
    currentT -= (currentX - clampedT) / dx;
    currentT = Math.max(0, Math.min(1, currentT));
  }

  return ((ay * currentT + by) * currentT + cy) * currentT;
}

export class MicroInteractionTimelineEditor {
  constructor(options = {}) {
    this.durationMs = options.durationMs || 300;
    this.fps = options.fps || 60;
    this.tracks = new Map(); // nodeId -> Map<property, Keyframe[]>
  }

  /**
   * Add a keyframe for a specific node property
   */
  addKeyframe(nodeId, property, timeMs, value, easing = EASING_PRESETS.EASE) {
    if (!this.tracks.has(nodeId)) {
      this.tracks.set(nodeId, new Map());
    }
    const nodeTracks = this.tracks.get(nodeId);
    if (!nodeTracks.has(property)) {
      nodeTracks.set(property, []);
    }
    const keyframes = nodeTracks.get(property);

    // Replace or insert sorted by time
    const existingIndex = keyframes.findIndex(k => k.timeMs === timeMs);
    const keyframeObj = { timeMs, value, easing };

    if (existingIndex !== -1) {
      keyframes[existingIndex] = keyframeObj;
    } else {
      keyframes.push(keyframeObj);
      keyframes.sort((a, b) => a.timeMs - b.timeMs);
    }

    return keyframeObj;
  }

  /**
   * Interpolate value at any given time (0 to durationMs)
   */
  evaluatePropertyAtTime(nodeId, property, timeMs) {
    const nodeTracks = this.tracks.get(nodeId);
    if (!nodeTracks || !nodeTracks.has(property)) return null;

    const keyframes = nodeTracks.get(property);
    if (keyframes.length === 0) return null;
    if (keyframes.length === 1 || timeMs <= keyframes[0].timeMs) {
      return keyframes[0].value;
    }
    const lastKeyframe = keyframes[keyframes.length - 1];
    if (timeMs >= lastKeyframe.timeMs) {
      return lastKeyframe.value;
    }

    // Find bounding keyframes
    let k0 = keyframes[0];
    let k1 = keyframes[1];
    for (let i = 0; i < keyframes.length - 1; i++) {
      if (timeMs >= keyframes[i].timeMs && timeMs <= keyframes[i + 1].timeMs) {
        k0 = keyframes[i];
        k1 = keyframes[i + 1];
        break;
      }
    }

    const segmentDuration = k1.timeMs - k0.timeMs;
    const rawProgress = (timeMs - k0.timeMs) / segmentDuration;
    const curvedProgress = solveCubicBezier(rawProgress, k1.easing || EASING_PRESETS.EASE);

    // Number interpolation
    if (typeof k0.value === 'number' && typeof k1.value === 'number') {
      return k0.value + (k1.value - k0.value) * curvedProgress;
    }

    return curvedProgress < 0.5 ? k0.value : k1.value;
  }

  /**
   * Layer Morphing Analyzer: matches corresponding layers between two frames
   * for Smart Animate transitions and computes animation deltas
   */
  computeSmartAnimateMorphDeltas(sourceFrame, destinationFrame) {
    const sourceNodes = this.flattenNodes(sourceFrame);
    const destNodes = this.flattenNodes(destinationFrame);

    const matches = [];
    const unmatchedSource = [];
    const unmatchedDest = [];

    const destMap = new Map(destNodes.map(n => [n.name || n.id, n]));

    sourceNodes.forEach(src => {
      const key = src.name || src.id;
      if (destMap.has(key)) {
        const dst = destMap.get(key);
        matches.push({
          nodeId: src.id,
          name: key,
          source: {
            x: src.transform?.x || 0,
            y: src.transform?.y || 0,
            width: src.transform?.width || 100,
            height: src.transform?.height || 100,
            opacity: src.style?.opacity ?? 1,
            rotation: src.transform?.rotation || 0
          },
          destination: {
            x: dst.transform?.x || 0,
            y: dst.transform?.y || 0,
            width: dst.transform?.width || 100,
            height: dst.transform?.height || 100,
            opacity: dst.style?.opacity ?? 1,
            rotation: dst.transform?.rotation || 0
          },
          deltas: {
            dx: (dst.transform?.x || 0) - (src.transform?.x || 0),
            dy: (dst.transform?.y || 0) - (src.transform?.y || 0),
            dw: (dst.transform?.width || 100) - (src.transform?.width || 100),
            dh: (dst.transform?.height || 100) - (src.transform?.height || 100),
            dOpacity: (dst.style?.opacity ?? 1) - (src.style?.opacity ?? 1)
          }
        });
        destMap.delete(key);
      } else {
        unmatchedSource.push(src);
      }
    });

    unmatchedDest.push(...destMap.values());

    return {
      matchedCount: matches.length,
      matches,
      unmatchedSourceCount: unmatchedSource.length,
      unmatchedDestCount: unmatchedDest.length
    };
  }

  flattenNodes(root) {
    if (!root) return [];
    const list = [];
    const visit = (n) => {
      if (!n) return;
      list.push(n);
      const children = Array.isArray(n.children) ? n.children : [];
      children.forEach(c => {
        if (typeof c === 'object' && c !== null) {
          visit(c);
        }
      });
    };
    visit(root);
    return list;
  }

  /**
   * Export timeline track to CSS Keyframes definition
   */
  exportToCssKeyframes(animationName = 'df-micro-interaction') {
    let css = `@keyframes ${animationName} {\n`;

    const sampleSteps = [0, 25, 50, 75, 100];
    sampleSteps.forEach(pct => {
      const timeMs = (pct / 100) * this.durationMs;
      css += `  ${pct}% {\n`;

      for (const [nodeId, propMap] of this.tracks.entries()) {
        for (const prop of propMap.keys()) {
          const val = this.evaluatePropertyAtTime(nodeId, prop, timeMs);
          if (val !== null) {
            if (prop === 'transform.x') css += `    --${nodeId}-x: ${Math.round(val)}px;\n`;
            else if (prop === 'transform.y') css += `    --${nodeId}-y: ${Math.round(val)}px;\n`;
            else if (prop === 'opacity') css += `    --${nodeId}-opacity: ${val.toFixed(2)};\n`;
            else if (prop === 'transform.scale') css += `    --${nodeId}-scale: ${val.toFixed(3)};\n`;
          }
        }
      }

      css += `  }\n`;
    });

    css += `}\n`;
    return css;
  }

  /**
   * Export to Framer Motion transition definition
   */
  exportToFramerMotion(nodeId, easing = EASING_PRESETS.EASE) {
    const nodeTracks = this.tracks.get(nodeId);
    const initial = {};
    const animate = {};

    if (nodeTracks) {
      for (const [prop, keyframes] of nodeTracks.entries()) {
        if (keyframes.length >= 2) {
          initial[prop.replace('transform.', '')] = keyframes[0].value;
          animate[prop.replace('transform.', '')] = keyframes[keyframes.length - 1].value;
        }
      }
    }

    return {
      initial,
      animate,
      transition: {
        duration: this.durationMs / 1000,
        ease: easing
      }
    };
  }
}
