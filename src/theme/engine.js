/**
 * DesignForge Theme Engine — runtime.
 *
 * The single owner of appearance in the app. It keeps the user's settings,
 * resolves System mode against the OS, builds the token set, writes the CSS
 * variables every stylesheet reads, sets the legacy body classes the canvas
 * renderer and older CSS still look at, and notifies subscribers (the UI
 * kit) so surfaces re-theme. Settings persist in localStorage; a copy of the
 * generated CSS for both modes is cached so index.html's boot script can
 * paint the right theme before any module loads (no flash).
 */
import { buildThemeCss, STYLE_ELEMENT_ID } from './css-bridge.js';
import { buildTokenSet, normalizeSettings, DEFAULT_SETTINGS } from './tokens.js';
import { brandFromPrimary } from './palettes.js';
export const STORAGE_KEY = 'designforge_appearance';
/** Pre-engine key ('axiom-dark' | 'axiom-light' | 'high-contrast'); still written for older code. */
export const LEGACY_STORAGE_KEY = 'designforge_theme';
export const BOOT_CACHE_KEY = 'designforge_theme_boot';
const LEGACY_BODY_CLASSES = ['theme-axiom-dark', 'theme-axiom-light', 'theme-high-contrast', 'theme-dark', 'theme-light', 'df-high-contrast'];
const hasWindow = typeof window !== 'undefined';
const storage = () => {
    try {
        return hasWindow ? window.localStorage : null;
    }
    catch {
        return null;
    }
};
/** Map the pre-engine theme value onto the new settings. */
export function migrateLegacyTheme(value) {
    if (value === 'axiom-light' || value === 'light')
        return { mode: 'light', contrast: 'standard' };
    if (value === 'axiom-dark' || value === 'dark')
        return { mode: 'dark', contrast: 'standard' };
    if (value === 'high-contrast')
        return { mode: 'dark', contrast: 'high' };
    return null;
}
/** The legacy theme name for a resolved appearance (kept for older code paths). */
export function legacyThemeName(mode, contrast) {
    if (contrast === 'high')
        return 'high-contrast';
    return mode === 'light' ? 'axiom-light' : 'axiom-dark';
}
/**
 * Body classes for legacy CSS and the canvas renderer. The pre-engine
 * `theme-high-contrast` rules assume a dark UI, so Light + High contrast keeps
 * the light classes and gets its stronger colours from the tokens alone.
 */
export function bodyClassesFor(mode, contrast) {
    if (mode === 'light')
        return contrast === 'high' ? ['df-theme', 'theme-axiom-light', 'theme-light', 'df-high-contrast'] : ['df-theme', 'theme-axiom-light', 'theme-light'];
    return contrast === 'high' ? ['df-theme', 'theme-high-contrast', 'theme-dark', 'df-high-contrast'] : ['df-theme', 'theme-axiom-dark', 'theme-dark'];
}
export class ThemeEngine {
    settings;
    previewSettings = null;
    listeners = new Set();
    revision = 0;
    snapshotCache = null;
    systemDark = true;
    systemHighContrast = false;
    started = false;
    constructor(initial) {
        this.settings = normalizeSettings(initial ?? this.load());
        if (hasWindow && window.matchMedia) {
            this.systemDark = !window.matchMedia('(prefers-color-scheme: light)').matches;
            this.systemHighContrast = window.matchMedia('(prefers-contrast: more)').matches;
        }
    }
    // ------------------------------------------------------------ state
    load() {
        const s = storage();
        if (!s)
            return DEFAULT_SETTINGS;
        try {
            const stored = s.getItem(STORAGE_KEY);
            if (stored)
                return JSON.parse(stored);
        }
        catch { /* fall through to legacy */ }
        const legacy = migrateLegacyTheme(s.getItem(LEGACY_STORAGE_KEY));
        return legacy ? { ...DEFAULT_SETTINGS, ...legacy } : DEFAULT_SETTINGS;
    }
    persist() {
        const s = storage();
        if (!s)
            return;
        try {
            s.setItem(STORAGE_KEY, JSON.stringify(this.settings));
            s.setItem(LEGACY_STORAGE_KEY, legacyThemeName(this.resolveMode(this.settings), this.resolveContrast(this.settings)));
            // Boot cache: CSS for both modes so the boot script can follow the OS too.
            const boot = {
                mode: this.settings.mode,
                contrast: this.settings.contrast,
                iconStyle: this.settings.iconStyle,
                presetId: this.settings.presetId,
                css: {
                    light: buildThemeCss(buildTokenSet(this.settings, 'light')),
                    dark: buildThemeCss(buildTokenSet(this.settings, 'dark'))
                }
            };
            s.setItem(BOOT_CACHE_KEY, JSON.stringify(boot));
        }
        catch { /* storage full or blocked: appearance still applies for this session */ }
    }
    lightQuery = null;
    contrastQuery = null;
    /** Re-read the OS appearance; re-theme if System mode is affected. */
    refreshSystemPreference() {
        const dark = this.lightQuery ? !this.lightQuery.matches : this.systemDark;
        const high = this.contrastQuery ? this.contrastQuery.matches : this.systemHighContrast;
        if (dark === this.systemDark && high === this.systemHighContrast)
            return;
        this.systemDark = dark;
        this.systemHighContrast = high;
        if (this.effective.mode === 'system') {
            this.persist();
            this.changed();
        }
    }
    resolveMode(settings = this.effective) {
        if (settings.mode === 'system')
            return this.systemDark ? 'dark' : 'light';
        return settings.mode;
    }
    resolveContrast(settings = this.effective) {
        if (settings.contrast === 'high')
            return 'high';
        return settings.mode === 'system' && this.systemHighContrast ? 'high' : 'standard';
    }
    get effective() {
        return this.previewSettings ?? this.settings;
    }
    getSettings() {
        return structuredClone(this.settings);
    }
    getSnapshot = () => {
        if (this.snapshotCache)
            return this.snapshotCache;
        const effective = this.effective;
        const resolvedMode = this.resolveMode(effective);
        const contrast = this.resolveContrast(effective);
        const tokens = buildTokenSet({ ...effective, contrast }, resolvedMode);
        this.snapshotCache = {
            settings: this.settings, preview: this.previewSettings, effective,
            resolvedMode, contrast, tokens, revision: this.revision
        };
        return this.snapshotCache;
    };
    /** Token set for a mode other than the one on screen (Design System Studio). */
    tokensFor(mode, settings = this.effective) {
        return buildTokenSet({ ...settings, contrast: this.resolveContrast(settings) }, mode);
    }
    subscribe = (listener) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };
    changed() {
        this.revision += 1;
        this.snapshotCache = null;
        this.apply();
        const snapshot = this.getSnapshot();
        this.listeners.forEach(fn => {
            try {
                fn(snapshot);
            }
            catch (error) {
                console.error('Theme listener failed', error);
            }
        });
    }
    // ---------------------------------------------------------- updates
    update(patch) {
        this.settings = normalizeSettings({ ...this.settings, ...patch });
        // A saved change made while previewing (e.g. switching to Light) must show too.
        if (this.previewSettings)
            this.previewSettings = normalizeSettings({ ...this.previewSettings, ...patch });
        this.persist();
        this.changed();
    }
    setMode(mode) { this.update({ mode }); }
    setContrast(contrast) { this.update({ contrast }); }
    setPreset(presetId) { this.update({ presetId }); }
    setIconStyle(iconStyle) { this.update({ iconStyle }); }
    setCustomBrand(brand, { activate = true } = {}) {
        this.update({
            custom: { ...this.settings.custom, brand: { ...this.settings.custom.brand, ...brand } },
            ...(activate ? { presetId: 'custom' } : {})
        });
    }
    generateFromPrimary(primary) {
        this.setCustomBrand(brandFromPrimary(primary));
    }
    setOverride(mode, token, value) {
        const overrides = structuredClone(this.settings.overrides);
        if (value === null || value === '')
            delete overrides[mode][token];
        else
            overrides[mode][token] = value;
        this.update({ overrides });
    }
    clearOverrides(mode) {
        this.update({ overrides: mode ? { ...this.settings.overrides, [mode]: {} } : { light: {}, dark: {} } });
    }
    reset() {
        this.settings = normalizeSettings(DEFAULT_SETTINGS);
        this.previewSettings = null;
        this.persist();
        this.changed();
    }
    /** Show settings on screen without saving them. */
    preview(draft) {
        this.previewSettings = normalizeSettings({ ...this.effective, ...draft });
        this.changed();
    }
    commitPreview() {
        if (!this.previewSettings)
            return;
        this.settings = this.previewSettings;
        this.previewSettings = null;
        this.persist();
        this.changed();
    }
    cancelPreview() {
        if (!this.previewSettings)
            return;
        this.previewSettings = null;
        this.changed();
    }
    get isPreviewing() { return this.previewSettings !== null; }
    exportSettings() {
        return JSON.stringify(this.settings, null, 2);
    }
    importSettings(json) {
        this.update(normalizeSettings(JSON.parse(json)));
    }
    // ------------------------------------------------------------ DOM
    /** Write CSS variables, body classes and colour-scheme for the current snapshot. */
    apply() {
        if (typeof document === 'undefined')
            return;
        const { tokens, resolvedMode, contrast, effective } = this.getSnapshot();
        let style = document.getElementById(STYLE_ELEMENT_ID);
        if (!style) {
            style = document.createElement('style');
            style.id = STYLE_ELEMENT_ID;
            document.head.appendChild(style);
        }
        const css = buildThemeCss(tokens);
        if (style.textContent !== css)
            style.textContent = css;
        const root = document.documentElement;
        root.style.colorScheme = resolvedMode;
        root.dataset.dfMode = resolvedMode;
        root.dataset.dfAppearance = effective.mode;
        root.dataset.dfContrast = contrast;
        root.dataset.dfPreset = tokens.presetId;
        root.dataset.dfIconStyle = effective.iconStyle;
        if (this.previewSettings)
            root.dataset.dfPreview = 'true';
        else
            delete root.dataset.dfPreview;
        document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', resolvedMode);
        const body = document.body;
        if (body) {
            body.classList.remove(...LEGACY_BODY_CLASSES);
            body.classList.add(...bodyClassesFor(resolvedMode, contrast));
        }
    }
    /** Apply once and start following the OS and other tabs. Idempotent. */
    start() {
        if (this.started)
            return this;
        this.started = true;
        if (hasWindow && window.matchMedia) {
            // Held on the instance: a MediaQueryList that nothing references can be
            // garbage-collected together with its listener.
            this.lightQuery = window.matchMedia('(prefers-color-scheme: light)');
            this.contrastQuery = window.matchMedia('(prefers-contrast: more)');
            this.lightQuery.addEventListener?.('change', () => this.refreshSystemPreference());
            this.contrastQuery.addEventListener?.('change', () => this.refreshSystemPreference());
        }
        if (hasWindow) {
            // Backstop for platforms that miss media-query change events.
            window.addEventListener('focus', () => this.refreshSystemPreference());
            window.addEventListener('storage', e => {
                if (e.key !== STORAGE_KEY || !e.newValue)
                    return;
                try {
                    this.settings = normalizeSettings(JSON.parse(e.newValue));
                    this.changed();
                }
                catch { /* ignore malformed value from another tab */ }
            });
        }
        this.persist();
        this.changed();
        return this;
    }
}
let singleton = null;
/** The app-wide engine (created and started on first use in the browser). */
export function getThemeEngine() {
    if (!singleton) {
        singleton = new ThemeEngine();
        if (hasWindow) {
            singleton.start();
            window.DesignForgeTheme = singleton;
        }
    }
    return singleton;
}
