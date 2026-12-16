/**
 * DesignForge Theme Engine — colour maths.
 *
 * Pure functions with no DOM dependency, so the token pipeline can run
 * in Node (tests, MCP, export) as well as the browser. Uses only erasable
 * TypeScript syntax so Node can load it with --experimental-strip-types.
 */
/** Tonal steps used by every palette ramp (Tailwind / Material style). */
export const RAMP_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export function isHex(value) {
    return typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}
export function normalizeHex(hex) {
    let h = hex.trim().replace('#', '').toLowerCase();
    if (h.length === 3)
        h = h.split('').map(c => c + c).join('');
    if (!/^[0-9a-f]{6}$/.test(h))
        throw new Error(`Invalid hex colour: ${hex}`);
    return `#${h}`;
}
export function hexToRgb(hex) {
    const h = normalizeHex(hex).slice(1);
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}
export function rgbToHex({ r, g, b }) {
    const to = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
    return `#${to(r)}${to(g)}${to(b)}`;
}
export function rgbToHsl({ r, g, b }) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    if (max === min)
        return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === rn)
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn)
        h = (bn - rn) / d + 2;
    else
        h = (rn - gn) / d + 4;
    return { h: h * 60, s, l };
}
export function hslToRgb({ h, s, l }) {
    const hue = ((h % 360) + 360) % 360 / 360;
    if (s === 0)
        return { r: l * 255, g: l * 255, b: l * 255 };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const conv = (t) => {
        let tt = t;
        if (tt < 0)
            tt += 1;
        if (tt > 1)
            tt -= 1;
        if (tt < 1 / 6)
            return p + (q - p) * 6 * tt;
        if (tt < 1 / 2)
            return q;
        if (tt < 2 / 3)
            return p + (q - p) * (2 / 3 - tt) * 6;
        return p;
    };
    return { r: conv(hue + 1 / 3) * 255, g: conv(hue) * 255, b: conv(hue - 1 / 3) * 255 };
}
export const hexToHsl = (hex) => rgbToHsl(hexToRgb(hex));
export const hslToHex = (hsl) => rgbToHex(hslToRgb(hsl));
/** WCAG 2.x relative luminance. */
export function luminance(hex) {
    const { r, g, b } = hexToRgb(hex);
    const lin = (c) => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/** WCAG contrast ratio between two opaque colours (1–21). */
export function contrastRatio(a, b) {
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** Linear mix in sRGB: weight 0 → a, 1 → b. */
export function mix(a, b, weight) {
    const ca = hexToRgb(a), cb = hexToRgb(b), w = clamp(weight);
    return rgbToHex({ r: ca.r + (cb.r - ca.r) * w, g: ca.g + (cb.g - ca.g) * w, b: ca.b + (cb.b - ca.b) * w });
}
/** `rgba()` string for an opaque hex and an alpha. */
export function withAlpha(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${Math.round(clamp(alpha) * 1000) / 1000})`;
}
/** Whichever of the candidates reads best on `background`. */
export function bestOn(background, candidates = ['#ffffff', '#0b0b0f']) {
    return candidates.reduce((best, c) => (contrastRatio(c, background) > contrastRatio(best, background) ? c : best));
}
/**
 * The first colour in `ordered` that reaches `ratio` against `background`;
 * if none does, the one with the highest contrast.
 */
export function firstAccessible(ordered, background, ratio = 4.5) {
    for (const c of ordered)
        if (contrastRatio(c, background) >= ratio)
            return c;
    return ordered.reduce((best, c) => (contrastRatio(c, background) > contrastRatio(best, background) ? c : best));
}
/**
 * Generate an 11-step tonal ramp from a single seed colour. The seed is
 * placed at the step whose target lightness it is closest to, so the brand
 * colour itself always appears in the ramp unchanged.
 */
export function generateRamp(seed) {
    const base = hexToHsl(normalizeHex(seed));
    const targets = {
        50: 0.97, 100: 0.94, 200: 0.87, 300: 0.77, 400: 0.66, 500: 0.56,
        600: 0.47, 700: 0.39, 800: 0.32, 900: 0.26, 950: 0.16
    };
    let seedStep = 500;
    let bestDist = Infinity;
    for (const step of RAMP_STEPS) {
        const d = Math.abs(targets[step] - base.l);
        if (d < bestDist) {
            bestDist = d;
            seedStep = step;
        }
    }
    const shift = base.l - targets[seedStep];
    const ramp = {};
    for (const step of RAMP_STEPS) {
        if (step === seedStep) {
            ramp[step] = normalizeHex(seed);
            continue;
        }
        // Saturation eases off at the extremes so tints and shades stay natural.
        const edge = Math.abs(targets[step] - 0.5) * 2;
        const s = clamp(base.s * (1 - edge * 0.25));
        const l = clamp(targets[step] + shift * (1 - edge));
        ramp[step] = hslToHex({ h: base.h, s, l });
    }
    return ramp;
}
/** Rotate the hue of a colour by `degrees`. */
export function rotateHue(hex, degrees) {
    const hsl = hexToHsl(hex);
    return hslToHex({ ...hsl, h: hsl.h + degrees });
}
