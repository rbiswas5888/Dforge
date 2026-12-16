/**
 * Spring easing for prototype transitions.
 *
 * A spring (mass, stiffness, damping) is solved exactly with
 * AnalyticalSpring, then sampled into a CSS `linear()` easing that the Web
 * Animations API plays. The duration is not chosen by hand: it is how long the
 * spring takes to settle, as in Figma.
 */
import { AnalyticalSpring } from '../../editor-core/motion-engine.js';

/** Figma's spring presets. */
export const SPRING_PRESETS = {
  gentle: { mass: 1, stiffness: 100, damping: 15 },
  quick: { mass: 1, stiffness: 300, damping: 20 },
  bouncy: { mass: 1, stiffness: 600, damping: 15 },
  slow: { mass: 1, stiffness: 80, damping: 20 }
};

/** Used where the browser has no CSS linear() (before Chrome 113 / Safari 17.2). */
export const SPRING_FALLBACK_BEZIERS = {
  gentle: 'cubic-bezier(0.25, 1.15, 0.5, 1)',
  quick: 'cubic-bezier(0.2, 1.3, 0.4, 1)',
  bouncy: 'cubic-bezier(0.3, 1.7, 0.45, 0.9)',
  slow: 'cubic-bezier(0.35, 1.05, 0.4, 1)',
  custom: 'cubic-bezier(0.25, 1.2, 0.5, 1)'
};

const MAX_DURATION = 5000;

export function normalizeSpring(spring = {}) {
  const n = (v, d, min, max) => {
    const x = Number(v);
    return Math.min(max, Math.max(min, Number.isFinite(x) ? x : d));
  };
  return {
    mass: n(spring.mass, 1, 0.1, 20),
    stiffness: n(spring.stiffness, 100, 1, 2000),
    damping: n(spring.damping, 15, 0, 200)
  };
}

/** Seconds until the spring stays within `tolerance` of its target. */
export function springSettleTime(spring, tolerance = 0.001) {
  const s = new AnalyticalSpring(normalizeSpring(spring));
  const step = 1 / 240;
  let lastOutside = 0;
  for (let t = step; t <= MAX_DURATION / 1000; t += step) {
    const { position, velocity } = s.evaluate(t, -1, 0);
    if (Math.abs(position) > tolerance || Math.abs(velocity) > tolerance * 10) lastOutside = t;
    else if (t - lastOutside > 0.1) return lastOutside;
  }
  return MAX_DURATION / 1000;
}

/**
 * { easing: 'linear(0, 0.02, …, 1)', duration: ms, points: [progress...] }.
 * Points are evenly spaced in time; overshoot (values above 1) is kept.
 */
export function springEasing(springInput, { samples } = {}) {
  const spring = normalizeSpring(springInput);
  const solver = new AnalyticalSpring(spring);
  const seconds = Math.max(0.05, springSettleTime(spring));
  const count = samples || Math.min(120, Math.max(24, Math.round(seconds * 60)));
  const points = [];
  for (let i = 0; i <= count; i++) {
    const value = i === count ? 1 : solver.solve((i / count) * seconds);
    points.push(Math.round(value * 10000) / 10000);
  }
  points[0] = 0;
  return { easing: `linear(${points.join(', ')})`, duration: Math.round(seconds * 1000), points };
}

export const springKey = spring => {
  const s = normalizeSpring(spring);
  return `${s.mass},${s.stiffness},${s.damping}`;
};

/**
 * Every spring the prototype can play, keyed by springKey: the presets plus
 * the custom springs set on interactions. Precomputed because the player
 * runtime is a standalone script.
 */
export function collectSpringEasings(doc) {
  const table = {};
  const add = spring => {
    const key = springKey(spring);
    if (!table[key]) {
      const { easing, duration } = springEasing(spring);
      table[key] = { easing, duration };
    }
    return key;
  };
  const presets = {};
  for (const [name, spring] of Object.entries(SPRING_PRESETS)) presets[name] = add(spring);
  // Custom springs by layer id and interaction index.
  const byInteraction = {};
  for (const page of doc?.pages || []) {
    for (const node of Object.values(page.nodes || {})) {
      (node.interactions || []).forEach((interaction, index) => {
        if (interaction?.easing !== 'spring') return;
        (byInteraction[node.id] ||= {})[index] = add(interaction.spring || SPRING_PRESETS.gentle);
      });
    }
  }
  return { presets, table, byInteraction, fallbacks: SPRING_FALLBACK_BEZIERS };
}
