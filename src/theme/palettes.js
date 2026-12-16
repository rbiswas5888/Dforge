/**
 * DesignForge Theme Engine — primitive colour ramps and the preset gallery.
 *
 * Presets are data: each one names the ramps its brand roles draw from and
 * the neutral family its surfaces use. Nothing here is CSS; the token
 * builder (tokens.ts) turns a preset into primitive → semantic → component
 * tokens, and the CSS bridge turns those into CSS variables.
 */
import { generateRamp, rotateHue } from './color.js';
const r = (...v) => ({
    50: v[0], 100: v[1], 200: v[2], 300: v[3], 400: v[4], 500: v[5],
    600: v[6], 700: v[7], 800: v[8], 900: v[9], 950: v[10]
});
/** Named primitive ramps. Open-source palette values (Tailwind CSS, MIT; Material colour system). */
export const RAMPS = {
    materialBlue: r('#e3f2fd', '#bbdefb', '#90caf9', '#64b5f6', '#42a5f5', '#2196f3', '#1e88e5', '#1976d2', '#1565c0', '#0d47a1', '#0a2f6b'),
    materialPurple: r('#f3e5f5', '#e1bee7', '#ce93d8', '#ba68c8', '#ab47bc', '#9c27b0', '#8e24aa', '#7b1fa2', '#6a1b9a', '#4a148c', '#2e0b57'),
    indigo: r('#eef2ff', '#e0e7ff', '#c7d2fe', '#a5b4fc', '#818cf8', '#6366f1', '#4f46e5', '#4338ca', '#3730a3', '#312e81', '#1e1b4b'),
    violet: r('#f5f3ff', '#ede9fe', '#ddd6fe', '#c4b5fd', '#a78bfa', '#8b5cf6', '#7c3aed', '#6d28d9', '#5b21b6', '#4c1d95', '#2e1065'),
    fuchsia: r('#fdf4ff', '#fae8ff', '#f5d0fe', '#f0abfc', '#e879f9', '#d946ef', '#c026d3', '#a21caf', '#86198f', '#701a75', '#4a044e'),
    pink: r('#fdf2f8', '#fce7f3', '#fbcfe8', '#f9a8d4', '#f472b6', '#ec4899', '#db2777', '#be185d', '#9d174d', '#831843', '#500724'),
    rose: r('#fff1f2', '#ffe4e6', '#fecdd3', '#fda4af', '#fb7185', '#f43f5e', '#e11d48', '#be123c', '#9f1239', '#881337', '#4c0519'),
    red: r('#fef2f2', '#fee2e2', '#fecaca', '#fca5a5', '#f87171', '#ef4444', '#dc2626', '#b91c1c', '#991b1b', '#7f1d1d', '#450a0a'),
    orange: r('#fff7ed', '#ffedd5', '#fed7aa', '#fdba74', '#fb923c', '#f97316', '#ea580c', '#c2410c', '#9a3412', '#7c2d12', '#431407'),
    amber: r('#fffbeb', '#fef3c7', '#fde68a', '#fcd34d', '#fbbf24', '#f59e0b', '#d97706', '#b45309', '#92400e', '#78350f', '#451a03'),
    green: r('#f0fdf4', '#dcfce7', '#bbf7d0', '#86efac', '#4ade80', '#22c55e', '#16a34a', '#15803d', '#166534', '#14532d', '#052e16'),
    emerald: r('#ecfdf5', '#d1fae5', '#a7f3d0', '#6ee7b7', '#34d399', '#10b981', '#059669', '#047857', '#065f46', '#064e3b', '#022c22'),
    teal: r('#f0fdfa', '#ccfbf1', '#99f6e4', '#5eead4', '#2dd4bf', '#14b8a6', '#0d9488', '#0f766e', '#115e59', '#134e4a', '#042f2e'),
    cyan: r('#ecfeff', '#cffafe', '#a5f3fc', '#67e8f9', '#22d3ee', '#06b6d4', '#0891b2', '#0e7490', '#155e75', '#164e63', '#083344'),
    sky: r('#f0f9ff', '#e0f2fe', '#bae6fd', '#7dd3fc', '#38bdf8', '#0ea5e9', '#0284c7', '#0369a1', '#075985', '#0c4a6e', '#082f49'),
    blue: r('#eff6ff', '#dbeafe', '#bfdbfe', '#93c5fd', '#60a5fa', '#3b82f6', '#2563eb', '#1d4ed8', '#1e40af', '#1e3a8a', '#172554'),
    slate: r('#f8fafc', '#f1f5f9', '#e2e8f0', '#cbd5e1', '#94a3b8', '#64748b', '#475569', '#334155', '#1e293b', '#0f172a', '#020617'),
    gray: r('#f9fafb', '#f3f4f6', '#e5e7eb', '#d1d5db', '#9ca3af', '#6b7280', '#4b5563', '#374151', '#1f2937', '#111827', '#030712'),
    zinc: r('#fafafa', '#f4f4f5', '#e4e4e7', '#d4d4d8', '#a1a1aa', '#71717a', '#52525b', '#3f3f46', '#27272a', '#18181b', '#09090b'),
    neutral: r('#fafafa', '#f5f5f5', '#e5e5e5', '#d4d4d4', '#a3a3a3', '#737373', '#525252', '#404040', '#262626', '#171717', '#0a0a0a'),
    stone: r('#fafaf9', '#f5f5f4', '#e7e5e4', '#d6d3d1', '#a8a29e', '#78716c', '#57534e', '#44403c', '#292524', '#1c1917', '#0c0a09')
};
export const BRAND_ROLES = ['primary', 'secondary', 'tertiary', 'accent'];
export const STATUS_ROLES = ['success', 'warning', 'error', 'info'];
export const DEFAULT_ROLE_STEPS = {
    dark: { fill: 500, strong: 600, soft: 300, subtle: 900 },
    light: { fill: 600, strong: 700, soft: 600, subtle: 50 }
};
const STANDARD_STATUS = { success: 'green', warning: 'amber', error: 'red', info: 'cyan' };
export const PRESETS = [
    {
        id: 'material-blue', name: 'Material Blue', description: 'Material Design blue with purple secondary.',
        brand: { primary: 'materialBlue', secondary: 'materialPurple', tertiary: 'teal', accent: 'amber' },
        status: { ...STANDARD_STATUS, info: 'sky' }, neutral: 'gray',
        steps: { dark: { fill: 400, soft: 200 }, light: { fill: 700, strong: 800, soft: 700 } }
    },
    {
        id: 'indigo', name: 'Indigo', description: 'DesignForge default. Indigo on graphite chrome.',
        brand: { primary: 'indigo', secondary: 'violet', tertiary: 'cyan', accent: 'amber' },
        status: STANDARD_STATUS, neutral: 'graphite'
    },
    {
        id: 'violet', name: 'Violet', description: 'Violet primary with fuchsia highlights.',
        brand: { primary: 'violet', secondary: 'fuchsia', tertiary: 'sky', accent: 'amber' },
        status: STANDARD_STATUS, neutral: 'zinc'
    },
    {
        id: 'teal', name: 'Teal', description: 'Calm teal on cool slate.',
        brand: { primary: 'teal', secondary: 'sky', tertiary: 'violet', accent: 'orange' },
        status: { ...STANDARD_STATUS, info: 'sky' }, neutral: 'slate',
        steps: { light: { fill: 700, strong: 800, soft: 700 } }
    },
    {
        id: 'emerald', name: 'Emerald', description: 'Fresh emerald with blue support.',
        brand: { primary: 'emerald', secondary: 'teal', tertiary: 'blue', accent: 'amber' },
        status: { ...STANDARD_STATUS, info: 'blue' }, neutral: 'zinc',
        steps: { light: { fill: 700, strong: 800, soft: 700 } }
    },
    {
        id: 'ocean', name: 'Ocean', description: 'Deep sky blues on slate.',
        brand: { primary: 'sky', secondary: 'blue', tertiary: 'teal', accent: 'amber' },
        status: STANDARD_STATUS, neutral: 'slate',
        steps: { light: { fill: 700, strong: 800, soft: 700 } }
    },
    {
        id: 'rose', name: 'Rose', description: 'Warm rose with pink and violet.',
        brand: { primary: 'rose', secondary: 'pink', tertiary: 'violet', accent: 'amber' },
        status: { ...STANDARD_STATUS, info: 'sky' }, neutral: 'stone'
    },
    {
        id: 'amber', name: 'Amber', description: 'Golden amber on warm stone.',
        brand: { primary: 'amber', secondary: 'orange', tertiary: 'teal', accent: 'violet' },
        status: { ...STANDARD_STATUS, warning: 'orange', info: 'sky' }, neutral: 'stone',
        steps: { dark: { fill: 400, soft: 300 }, light: { fill: 700, strong: 800, soft: 800 } }
    },
    {
        id: 'neutral', name: 'Neutral', description: 'Monochrome. Colour is reserved for status.',
        brand: { primary: 'zinc', secondary: 'slate', tertiary: 'stone', accent: 'indigo' },
        status: STANDARD_STATUS, neutral: 'neutral',
        steps: {
            dark: { fill: 200, strong: 300, soft: 200, subtle: 800 },
            light: { fill: 800, strong: 900, soft: 700, subtle: 100 }
        }
    },
    {
        id: 'custom', name: 'Custom brand', description: 'Your own brand colours, generated into full palettes.',
        brand: { primary: '#6d4aff', secondary: '#4a8cff', tertiary: '#14b8a6', accent: '#f59e0b' },
        status: STANDARD_STATUS, neutral: 'zinc'
    }
];
export const DEFAULT_PRESET_ID = 'indigo';
export function getPreset(id) {
    return PRESETS.find(p => p.id === id) || PRESETS.find(p => p.id === DEFAULT_PRESET_ID);
}
/** A ramp from a ramp name or a seed hex colour. */
export function resolveRamp(source) {
    if (RAMPS[source])
        return RAMPS[source];
    return generateRamp(source);
}
/**
 * "Generate from primary": derive a harmonious set of brand seeds
 * (analogous secondary, split-complementary tertiary, warm accent).
 */
export function brandFromPrimary(primary) {
    return {
        primary,
        secondary: rotateHue(primary, 32),
        tertiary: rotateHue(primary, -150),
        accent: rotateHue(primary, 150)
    };
}
