/**
 * DesignForge Theme Engine — token model.
 *
 *   primitive tokens   primitive.color.primary.500 = #6366f1
 *          │ alias
 *   semantic tokens    color.action.primary = {color.brand.primary} = {primitive.color.primary.500}
 *          │ alias
 *   component tokens   component.button.primary.background = {color.action.primary}
 *
 * One token set per (preset, mode, contrast, overrides). Everything the app
 * shows — legacy CSS variables, the UI kit, Design System Studio tables —
 * is generated from it; nothing keeps its own copy of a colour.
 */
import { bestOn, contrastRatio, firstAccessible, isHex, mix, normalizeHex, withAlpha, RAMP_STEPS } from './color.js';
import { BRAND_ROLES, DEFAULT_ROLE_STEPS, STATUS_ROLES, RAMPS, getPreset, resolveRamp } from './palettes.js';
export const ICON_STYLES = ['filled', 'outlined', 'rounded', 'sharp', 'twoTone'];
export const DEFAULT_SETTINGS = {
    version: 1,
    mode: 'system',
    contrast: 'standard',
    presetId: 'indigo',
    custom: { brand: { ...getPreset('custom').brand }, status: {} },
    overrides: { light: {}, dark: {} },
    iconStyle: 'outlined'
};
const ALIAS = /^\{([^}]+)\}$/;
export const alias = (name) => `{${name}}`;
export const isAlias = (value) => ALIAS.test(value);
/** Follow aliases to a final value. Throws on cycles or missing targets. */
export function resolveToken(name, raw, seen = []) {
    if (seen.includes(name))
        throw new Error(`Token alias cycle: ${[...seen, name].join(' → ')}`);
    const value = raw[name];
    if (value === undefined)
        throw new Error(`Unknown token: ${name}${seen.length ? ` (from ${seen[seen.length - 1]})` : ''}`);
    const m = ALIAS.exec(value);
    return m ? resolveToken(m[1], raw, [...seen, name]) : value;
}
/** DesignForge's original chrome, kept value-for-value. */
const GRAPHITE = {
    dark: {
        background: '#0d0d0f', surface: '#141417', elevated: '#1a1a1e', variant: '#1a1a1e', sidebar: '#141417',
        toolbar: '#141417', canvas: '#0d0d0f', input: '#1a1a1e', hover: '#1e1f24', pressed: '#27272c',
        borderPrimary: '#3f3f46', borderSecondary: '#27272c', divider: '#27272c',
        textPrimary: '#fafafa', textSecondary: '#a1a1aa', textTertiary: '#9a9aa3', textDisabled: '#5f5f68', textInverse: '#0f172a'
    },
    light: {
        background: '#f4f4f5', surface: '#ffffff', elevated: '#ffffff', variant: '#f8fafc', sidebar: '#ffffff',
        toolbar: '#ffffff', canvas: '#e4e4e7', input: '#ffffff', hover: '#f1f5f9', pressed: '#e2e8f0',
        borderPrimary: '#cbd5e1', borderSecondary: '#e2e8f0', divider: '#e2e8f0',
        textPrimary: '#0f172a', textSecondary: '#475569', textTertiary: '#4b5563', textDisabled: '#94a3b8', textInverse: '#fafafa'
    }
};
function neutralSurfaces(family, mode) {
    if (family === 'graphite')
        return GRAPHITE[mode];
    const n = RAMPS[family];
    if (mode === 'dark') {
        const surface = mix(n[950], n[900], 0.55);
        const elevated = n[900];
        return {
            background: n[950], surface, elevated, variant: mix(n[900], n[800], 0.35), sidebar: surface, toolbar: surface,
            canvas: n[950], input: elevated, hover: mix(n[900], n[800], 0.5), pressed: n[800],
            borderPrimary: n[700], borderSecondary: n[800], divider: n[800],
            textPrimary: n[50], textSecondary: n[400],
            textTertiary: firstAccessible([mix(n[400], n[500], 0.35), n[400], n[300]], mix(n[900], n[800], 0.5)),
            textDisabled: n[600], textInverse: n[900]
        };
    }
    return {
        background: n[100], surface: '#ffffff', elevated: '#ffffff', variant: n[50], sidebar: '#ffffff', toolbar: '#ffffff',
        canvas: n[200], input: '#ffffff', hover: n[100], pressed: n[200],
        borderPrimary: n[300], borderSecondary: n[200], divider: n[200],
        textPrimary: n[900], textSecondary: n[600],
        textTertiary: firstAccessible([n[500], mix(n[500], n[600], 0.5), n[600]], n[100]),
        textDisabled: n[400], textInverse: n[50]
    };
}
// --------------------------------------------------------------- builder
function rampFor(preset, settings, role) {
    if (preset.id === 'custom') {
        const seed = settings.custom.brand[role];
        if (isHex(seed))
            return resolveRamp(normalizeHex(seed));
    }
    return resolveRamp(preset.brand[role]);
}
function statusRampFor(preset, settings, role) {
    const seed = preset.id === 'custom' ? settings.custom.status?.[role] : undefined;
    return resolveRamp(seed && isHex(seed) ? normalizeHex(seed) : preset.status[role]);
}
function roleSteps(preset, mode) {
    return { ...DEFAULT_ROLE_STEPS[mode], ...(preset.steps?.[mode] || {}) };
}
const SHADOWS = {
    dark: [
        'none',
        '0 1px 2px rgba(0, 0, 0, 0.45)',
        '0 4px 12px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.35)',
        '0 14px 40px rgba(0, 0, 0, 0.65)'
    ],
    light: [
        'none',
        '0 1px 2px rgba(15, 23, 42, 0.08)',
        '0 4px 12px rgba(15, 23, 42, 0.10), 0 1px 3px rgba(15, 23, 42, 0.06)',
        '0 12px 32px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.06)'
    ]
};
/**
 * Build the complete token set for one mode. Pure and deterministic: the
 * same settings always give the same tokens.
 */
export function buildTokenSet(settings, mode) {
    const preset = getPreset(settings.presetId);
    const contrast = settings.contrast === 'high' ? 'high' : 'standard';
    const defs = [];
    const add = (tier, group, name, value, description) => {
        defs.push({ name, tier, group, value, description });
    };
    // --- primitives: one ramp per role, named by role so aliases survive preset changes
    const ramps = {};
    for (const role of BRAND_ROLES)
        ramps[role] = rampFor(preset, settings, role);
    for (const role of STATUS_ROLES)
        ramps[role] = statusRampFor(preset, settings, role);
    for (const [role, ramp] of Object.entries(ramps)) {
        for (const step of RAMP_STEPS)
            add('primitive', `Palette · ${role}`, `primitive.color.${role}.${step}`, ramp[step]);
    }
    add('primitive', 'Palette · base', 'primitive.color.white', '#ffffff');
    add('primitive', 'Palette · base', 'primitive.color.black', '#000000');
    const p = (role, step) => alias(`primitive.color.${role}.${step}`);
    const n = neutralSurfaces(preset.neutral, mode);
    const hc = contrast === 'high';
    const surfaces = hc ? highContrastSurfaces(mode) : n;
    // --- semantic: surfaces
    const S = 'Surface';
    add('semantic', S, 'color.surface.background', surfaces.background, 'App background behind every panel');
    add('semantic', S, 'color.surface.default', surfaces.surface, 'Panels, sidebars, cards');
    add('semantic', S, 'color.surface.elevated', surfaces.elevated, 'Menus, popovers, dialogs');
    add('semantic', S, 'color.surface.variant', surfaces.variant, 'Inset areas, table headers');
    add('semantic', S, 'color.surface.sidebar', surfaces.sidebar);
    add('semantic', S, 'color.surface.toolbar', surfaces.toolbar);
    add('semantic', S, 'color.surface.canvas', surfaces.canvas, 'Area around the design canvas');
    add('semantic', S, 'color.surface.input', surfaces.input);
    add('semantic', S, 'color.surface.scrim', mode === 'dark' ? 'rgba(0, 0, 0, 0.6)' : 'rgba(15, 23, 42, 0.4)');
    // --- semantic: text
    const T = 'Text';
    add('semantic', T, 'color.text.primary', surfaces.textPrimary);
    add('semantic', T, 'color.text.secondary', surfaces.textSecondary);
    add('semantic', T, 'color.text.tertiary', surfaces.textTertiary);
    add('semantic', T, 'color.text.disabled', surfaces.textDisabled);
    add('semantic', T, 'color.text.inverse', surfaces.textInverse);
    // --- semantic: borders
    const B = 'Border';
    add('semantic', B, 'color.border.primary', surfaces.borderPrimary);
    add('semantic', B, 'color.border.secondary', surfaces.borderSecondary);
    add('semantic', B, 'color.border.divider', surfaces.divider);
    // --- semantic: brand
    const presetSteps = roleSteps(preset, mode);
    for (const role of BRAND_ROLES) {
        const ramp = ramps[role];
        const G = 'Brand';
        // A fill must carry a readable label (4.5:1). If the preset's step can't,
        // move one step away from the middle until it can.
        const steps = { ...presetSteps, fill: accessibleFillStep(ramp, presetSteps.fill) };
        if (steps.strong === presetSteps.strong && steps.fill >= steps.strong)
            steps.strong = nextStep(steps.fill, 1);
        add('semantic', G, `color.brand.${role}`, p(role, steps.fill));
        add('semantic', G, `color.brand.${role}.strong`, p(role, steps.strong));
        // "soft" is used for text and icons on panels, so it must stay readable.
        const softCandidates = mode === 'dark'
            ? [ramp[steps.soft], ramp[200], ramp[100]]
            : [ramp[steps.soft], ramp[700], ramp[800], ramp[900]];
        const soft = hc ? (mode === 'dark' ? ramp[200] : ramp[800]) : firstAccessible(softCandidates, surfaces.surface, 4.5);
        add('semantic', G, `color.brand.${role}.soft`, aliasIfStep(role, ramp, soft));
        add('semantic', G, `color.brand.${role}.subtle`, p(role, steps.subtle));
        add('semantic', G, `color.brand.${role}.on`, bestOn(ramp[steps.fill]));
    }
    // --- semantic: status
    for (const role of STATUS_ROLES) {
        const ramp = ramps[role];
        const G = 'Status';
        const main = mode === 'dark' ? (role === 'error' ? 400 : role === 'info' ? 400 : 500) : 700;
        add('semantic', G, `color.semantic.${role}`, p(role, main));
        // Status text sits on plain panels and on its own tinted pill (subtle /
        // a 15% tint), so it must clear 4.5:1 on the darker of the two.
        const tint = mode === 'dark' ? mix(surfaces.surface, ramp[500], 0.16) : mix(surfaces.surface, ramp[500], 0.15);
        const text = firstAccessible(mode === 'dark' ? [ramp[400], ramp[300], ramp[200]] : [ramp[800], ramp[900], ramp[950]], tint, 4.5);
        add('semantic', G, `color.semantic.${role}.text`, aliasIfStep(role, ramp, text));
        add('semantic', G, `color.semantic.${role}.subtle`, mode === 'dark' ? withAlpha(ramp[500], 0.16) : ramp[50]);
        add('semantic', G, `color.semantic.${role}.pill`, tint, 'Opaque tinted background for status badges');
        add('semantic', G, `color.semantic.${role}.on`, bestOn(ramp[main]));
    }
    // --- semantic: actions & interaction states
    const I = 'Interactive';
    add('semantic', I, 'color.action.primary', alias('color.brand.primary'), 'Primary actions: buttons, active tabs, switches');
    add('semantic', I, 'color.action.primary.hover', alias('color.brand.primary.strong'));
    add('semantic', I, 'color.action.primary.on', alias('color.brand.primary.on'));
    add('semantic', I, 'color.text.link', alias('color.brand.primary.soft'));
    add('semantic', I, 'color.interactive.hover', surfaces.hover);
    add('semantic', I, 'color.interactive.pressed', surfaces.pressed);
    add('semantic', I, 'color.interactive.selected', hc ? ramps.primary[mode === 'dark' ? 800 : 100] : alias('color.brand.primary.subtle'));
    add('semantic', I, 'color.interactive.selected.text', mode === 'dark' ? '#ffffff' : (hc ? '#000000' : ramps.primary[950]));
    add('semantic', I, 'color.interactive.focused', hc ? (mode === 'dark' ? '#ffff00' : '#1d4ed8') : p('primary', mode === 'dark' ? 400 : 700));
    add('semantic', I, 'color.interactive.disabled', mode === 'dark' ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.12)');
    add('semantic', I, 'color.interactive.disabled.text', alias('color.text.disabled'));
    add('semantic', B, 'color.border.focus', alias('color.interactive.focused'));
    // --- foundations: typography, shape, spacing, elevation
    const F = 'Foundation';
    add('semantic', F, 'font.family.ui', "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif");
    add('semantic', F, 'font.family.mono', "'JetBrains Mono', ui-monospace, monospace");
    add('semantic', F, 'font.family.display', "'Outfit', 'Inter', sans-serif");
    for (const [k, v] of Object.entries({ xs: '11px', sm: '12px', md: '13px', lg: '15px', xl: '18px', '2xl': '22px' }))
        add('semantic', F, `font.size.${k}`, v);
    for (const [k, v] of Object.entries({ regular: '400', medium: '500', semibold: '600', bold: '700' }))
        add('semantic', F, `font.weight.${k}`, v);
    for (const [k, v] of Object.entries({ xs: '4px', sm: '6px', md: '8px', lg: '12px', full: '9999px' }))
        add('semantic', F, `radius.${k}`, v);
    add('semantic', F, 'space.unit', '4px');
    SHADOWS[mode].forEach((v, i) => add('semantic', F, `elevation.${i}`, hc ? (i === 0 ? 'none' : `0 0 0 1px ${surfaces.borderPrimary}`) : v));
    add('semantic', F, 'motion.duration.fast', '120ms');
    add('semantic', F, 'motion.duration.normal', '180ms');
    add('semantic', F, 'motion.easing.standard', 'cubic-bezier(0.2, 0, 0, 1)');
    // --- component tokens
    const C = (group, name, value) => add('component', group, name, value);
    C('Button', 'component.button.primary.background', alias('color.action.primary'));
    C('Button', 'component.button.primary.foreground', alias('color.action.primary.on'));
    C('Button', 'component.button.radius', alias('radius.md'));
    C('Button', 'component.button.height.compact', '28px');
    C('Button', 'component.button.height.default', '32px');
    C('Button', 'component.button.height.comfortable', '36px');
    C('Input', 'component.input.background', alias('color.surface.input'));
    C('Input', 'component.input.border', alias('color.border.primary'));
    C('Input', 'component.input.border.focus', alias('color.border.focus'));
    C('Input', 'component.input.radius', alias('radius.sm'));
    C('Input', 'component.input.height.compact', '28px');
    C('Input', 'component.input.height.comfortable', '36px');
    C('Navigation', 'component.toolbar.background', alias('color.surface.toolbar'));
    C('Navigation', 'component.toolbar.height', '48px');
    C('Navigation', 'component.sidebar.background', alias('color.surface.sidebar'));
    C('Navigation', 'component.tab.indicator', alias('color.action.primary'));
    C('Navigation', 'component.nav.item.selected', alias('color.interactive.selected'));
    C('Navigation', 'component.nav.item.selected.text', alias('color.interactive.selected.text'));
    C('Overlay', 'component.menu.background', alias('color.surface.elevated'));
    C('Overlay', 'component.menu.border', alias('color.border.secondary'));
    C('Overlay', 'component.menu.shadow', alias('elevation.3'));
    C('Overlay', 'component.menu.item.hover', alias('color.action.primary.hover'));
    C('Overlay', 'component.menu.item.hover.text', alias('color.action.primary.on'));
    C('Overlay', 'component.dialog.background', alias('color.surface.elevated'));
    C('Overlay', 'component.dialog.radius', alias('radius.lg'));
    C('Overlay', 'component.tooltip.background', mode === 'dark' ? '#f4f4f5' : '#18181b');
    C('Overlay', 'component.tooltip.foreground', mode === 'dark' ? '#18181b' : '#fafafa');
    C('Card', 'component.card.background', alias('color.surface.default'));
    C('Card', 'component.card.border', alias('color.border.secondary'));
    C('Card', 'component.card.radius', alias('radius.lg'));
    C('Data', 'component.table.header.background', alias('color.surface.variant'));
    C('Data', 'component.table.row.hover', alias('color.interactive.hover'));
    C('Data', 'component.table.row.selected', alias('color.interactive.selected'));
    C('Icon', 'component.icon.size.sm', '14px');
    C('Icon', 'component.icon.size.md', '16px');
    C('Icon', 'component.icon.size.lg', '20px');
    C('Icon', 'component.icon.color', alias('color.text.secondary'));
    C('Canvas', 'component.canvas.guide', alias('color.semantic.info'));
    C('Canvas', 'component.canvas.selection', alias('color.action.primary'));
    // --- user overrides (any token, per mode) replace the authored value
    const overrides = settings.overrides?.[mode] || {};
    const raw = {};
    for (const d of defs)
        raw[d.name] = d.value;
    for (const [name, value] of Object.entries(overrides)) {
        if (!(name in raw) || typeof value !== 'string' || !value.trim())
            continue;
        raw[name] = value.trim();
        const def = defs.find(d => d.name === name);
        if (def)
            def.value = raw[name];
    }
    const values = {};
    for (const name of Object.keys(raw))
        values[name] = resolveToken(name, raw);
    return { mode, contrast, presetId: preset.id, defs, raw, values };
}
function nextStep(step, dir) {
    const i = RAMP_STEPS.indexOf(step) + dir;
    return RAMP_STEPS[Math.max(0, Math.min(RAMP_STEPS.length - 1, i))];
}
/** The nearest step to `preferred` whose best label colour reaches 4.5:1. */
function accessibleFillStep(ramp, preferred) {
    const ok = (s) => contrastRatio(bestOn(ramp[s]), ramp[s]) >= 4.5;
    if (ok(preferred))
        return preferred;
    // Mid-ramp colours fail with both white and black text; darker steps take white.
    const dir = preferred >= 400 ? 1 : -1;
    let s = preferred;
    for (let i = 0; i < 4; i++) {
        s = nextStep(s, dir);
        if (ok(s))
            return s;
    }
    return preferred;
}
/** Prefer an alias to the ramp step when the chosen colour is one of the steps. */
function aliasIfStep(role, ramp, value) {
    const step = RAMP_STEPS.find(s => ramp[s].toLowerCase() === value.toLowerCase());
    return step ? alias(`primitive.color.${role}.${step}`) : value;
}
function highContrastSurfaces(mode) {
    if (mode === 'dark') {
        return {
            background: '#000000', surface: '#0a0a0a', elevated: '#121212', variant: '#121212', sidebar: '#0a0a0a',
            toolbar: '#0a0a0a', canvas: '#000000', input: '#121212', hover: '#262626', pressed: '#333333',
            borderPrimary: '#a1a1aa', borderSecondary: '#52525b', divider: '#52525b',
            textPrimary: '#ffffff', textSecondary: '#e4e4e7', textTertiary: '#d4d4d8', textDisabled: '#8a8a93', textInverse: '#000000'
        };
    }
    return {
        background: '#ffffff', surface: '#ffffff', elevated: '#ffffff', variant: '#f4f4f5', sidebar: '#ffffff',
        toolbar: '#ffffff', canvas: '#e4e4e7', input: '#ffffff', hover: '#e4e4e7', pressed: '#d4d4d8',
        borderPrimary: '#18181b', borderSecondary: '#52525b', divider: '#52525b',
        textPrimary: '#000000', textSecondary: '#18181b', textTertiary: '#27272a', textDisabled: '#71717a', textInverse: '#ffffff'
    };
}
/** Contrast audit used by tests and by the Theme Gallery's preview badge. */
export function auditContrast(set) {
    const v = set.values;
    const checks = [
        ['text.primary on surface', 'color.text.primary', 'color.surface.default', 7],
        ['text.secondary on surface', 'color.text.secondary', 'color.surface.default', 4.5],
        ['text.tertiary on surface', 'color.text.tertiary', 'color.surface.default', 4.5],
        ['text.tertiary on hover', 'color.text.tertiary', 'color.interactive.hover', 4.5],
        ['text.primary on elevated', 'color.text.primary', 'color.surface.elevated', 7],
        ['link on surface', 'color.text.link', 'color.surface.default', 4.5],
        ['on-primary on primary', 'color.action.primary.on', 'color.action.primary', 4.5],
        ['selected text on selected', 'color.interactive.selected.text', 'color.interactive.selected', 4.5],
        ['success text on surface', 'color.semantic.success.text', 'color.surface.default', 4.5],
        ['warning text on surface', 'color.semantic.warning.text', 'color.surface.default', 4.5],
        ['error text on surface', 'color.semantic.error.text', 'color.surface.default', 4.5],
        ['info text on surface', 'color.semantic.info.text', 'color.surface.default', 4.5],
        ['success text on success pill', 'color.semantic.success.text', 'color.semantic.success.pill', 4.5],
        ['warning text on warning pill', 'color.semantic.warning.text', 'color.semantic.warning.pill', 4.5],
        ['error text on error pill', 'color.semantic.error.text', 'color.semantic.error.pill', 4.5],
        ['info text on info pill', 'color.semantic.info.text', 'color.semantic.info.pill', 4.5],
        ['focus ring on surface', 'color.interactive.focused', 'color.surface.default', 3]
    ];
    return checks.map(([pair, fg, bg, min]) => {
        const ratio = Math.round(contrastRatio(v[fg], v[bg]) * 100) / 100;
        return { pair, ratio, min, ok: ratio >= min };
    });
}
/** Merge stored (possibly partial or old) settings with the defaults. */
export function normalizeSettings(input) {
    const s = (input && typeof input === 'object' ? input : {});
    const mode = s.mode === 'light' || s.mode === 'dark' || s.mode === 'system' ? s.mode : DEFAULT_SETTINGS.mode;
    const contrast = s.contrast === 'high' ? 'high' : 'standard';
    const presetId = getPreset(s.presetId).id;
    const brand = { ...DEFAULT_SETTINGS.custom.brand };
    for (const role of BRAND_ROLES) {
        const v = s.custom?.brand?.[role];
        if (isHex(v))
            brand[role] = normalizeHex(v);
    }
    const status = {};
    for (const role of STATUS_ROLES) {
        const v = s.custom?.status?.[role];
        if (isHex(v))
            status[role] = normalizeHex(v);
    }
    const clean = (o) => {
        const out = {};
        if (o && typeof o === 'object') {
            for (const [k, v] of Object.entries(o)) {
                if (typeof v === 'string' && /^[a-z0-9.\-]+$/i.test(k) && v.length < 200)
                    out[k] = v;
            }
        }
        return out;
    };
    const iconStyle = ICON_STYLES.includes(s.iconStyle) ? s.iconStyle : DEFAULT_SETTINGS.iconStyle;
    return {
        version: 1, mode, contrast, presetId,
        custom: { brand, status },
        overrides: { light: clean(s.overrides?.light), dark: clean(s.overrides?.dark) },
        iconStyle
    };
}
