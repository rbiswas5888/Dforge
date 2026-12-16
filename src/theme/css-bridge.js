export const STYLE_ELEMENT_ID = 'df-theme-engine';
/** Doubled class + :root outranks `body.ui3.theme-axiom-light` and friends. */
export const THEME_SELECTOR = ':root body.df-theme.df-theme';
export const cssVarName = (token) => `--df-${token.replace(/\./g, '-')}`;
/**
 * Existing application variable → DesignForge token. Every colour the legacy
 * stylesheets read comes from here.
 */
export const LEGACY_VARIABLE_MAP = {
    '--bg-app': 'color.surface.canvas',
    '--bg-panel': 'color.surface.default',
    '--bg-surface': 'color.surface.variant',
    '--bg-hover': 'color.interactive.hover',
    '--bg-active': 'color.interactive.pressed',
    '--bg-input': 'color.surface.input',
    '--border-subtle': 'color.border.secondary',
    '--border-strong': 'color.border.primary',
    '--border-focus': 'color.border.focus',
    '--text-main': 'color.text.primary',
    '--text-primary': 'color.text.primary',
    '--text-secondary': 'color.text.secondary',
    '--text-muted': 'color.text.tertiary',
    '--text-dim': 'color.text.tertiary',
    '--accent-blue': 'color.brand.primary',
    '--accent-indigo': 'color.brand.primary',
    '--accent-purple': 'color.brand.secondary',
    '--accent-green': 'color.semantic.success',
    '--accent-amber': 'color.semantic.warning',
    '--accent-rose': 'color.semantic.error',
    '--brand-accent': 'color.brand.primary',
    '--brand-action': 'color.brand.primary.strong',
    '--brand-accent-soft': 'color.brand.primary.soft',
    '--surface-canvas-chrome': 'color.surface.canvas',
    '--surface-raised': 'color.surface.default',
    '--surface-input': 'color.surface.input',
    '--surface-hover': 'color.interactive.hover',
    '--surface-selected': 'color.interactive.selected',
    '--guide-info': 'color.semantic.info',
    '--status-success': 'color.semantic.success',
    '--status-warning': 'color.semantic.warning',
    '--status-danger': 'color.semantic.error',
    '--status-success-text': 'color.semantic.success.text',
    '--status-warning-text': 'color.semantic.warning.text',
    '--focus-ring': 'color.interactive.focused',
    '--selected-row-bg': 'color.interactive.selected',
    '--selected-row-text': 'color.interactive.selected.text',
    '--menu-bg': 'component.menu.background',
    '--menu-border': 'component.menu.border',
    '--menu-shadow': 'component.menu.shadow',
    '--menu-text': 'color.text.primary',
    '--menu-text-dim': 'color.text.tertiary',
    '--menu-hover-bg': 'component.menu.item.hover',
    '--menu-hover-text': 'component.menu.item.hover.text',
    '--menu-divider': 'color.border.divider',
    '--menu-disabled': 'color.text.disabled',
    '--tw-bg-canvas': 'color.surface.canvas',
    '--tw-surface': 'color.surface.default',
    '--tw-surface-raised': 'color.surface.elevated',
    '--tw-border': 'color.border.secondary',
    '--tw-text': 'color.text.primary',
    '--tw-text-muted': 'color.text.tertiary',
    '--ui3-canvas-bg': 'color.surface.canvas',
    '--ws-thumb-bg': 'color.surface.variant',
    '--radius-xs': 'radius.xs',
    '--radius-sm': 'radius.sm',
    '--radius-md': 'radius.md',
    '--radius-lg': 'radius.lg',
    '--radius-full': 'radius.full',
    '--font-family': 'font.family.ui',
    '--font-ui': 'font.family.ui',
    '--font-mono': 'font.family.mono'
};
function tokenDeclarations(set) {
    const out = [];
    for (const def of set.defs) {
        const raw = set.raw[def.name];
        const m = /^\{([^}]+)\}$/.exec(raw);
        out.push(`${cssVarName(def.name)}: ${m ? `var(${cssVarName(m[1])})` : raw};`);
    }
    return out;
}
/** The complete stylesheet for one resolved token set. */
export function buildThemeCss(set) {
    const lines = tokenDeclarations(set);
    for (const [legacy, token] of Object.entries(LEGACY_VARIABLE_MAP)) {
        if (token in set.raw)
            lines.push(`${legacy}: var(${cssVarName(token)});`);
    }
    lines.push(`color-scheme: ${set.mode};`);
    return `/* DesignForge Theme Engine · preset=${set.presetId} mode=${set.mode} contrast=${set.contrast} */\n`
        + `${THEME_SELECTOR} {\n  ${lines.join('\n  ')}\n}\n`
        + `${THEME_SELECTOR} { background-color: var(--df-color-surface-canvas); color: var(--df-color-text-primary); }\n`;
}
