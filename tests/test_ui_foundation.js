/**
 * DesignForge UI foundation (Theme Engine + vanilla UI kit) — acceptance tests.
 *
 * Run with: node tests/test_ui_foundation.js
 *
 * Covers what can be checked without a browser: light/dark/system
 * resolution, persistence, presets, custom colour propagation to CSS
 * variables, interface icon coverage, the kit implementing every call the
 * shell makes through src/ui/ui_bridge.js, no UI framework dependencies, and
 * canvas independence. Browser checks live in tests/e2e/suites/ui_foundation.mjs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = p => path.join(root, p);
const read = p => fs.readFileSync(rel(p), 'utf8');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);

const { contrastRatio, generateRamp, isHex } = await import(rel('src/theme/color.js'));
const { PRESETS, RAMPS, brandFromPrimary, getPreset } = await import(rel('src/theme/palettes.js'));
const { buildTokenSet, auditContrast, normalizeSettings, resolveToken, DEFAULT_SETTINGS } = await import(rel('src/theme/tokens.js'));
const { buildThemeCss, LEGACY_VARIABLE_MAP, cssVarName, THEME_SELECTOR } = await import(rel('src/theme/css-bridge.js'));
const { ThemeEngine, migrateLegacyTheme, bodyClassesFor } = await import(rel('src/theme/engine.js'));
const { APP_ICON_ALIASES, APP_ICON_PATHS } = await import(rel('src/ui/kit/app-icons.js'));

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed += 1;
  } catch (error) {
    console.error(`✗ ${name}`);
    throw error;
  }
};
const settings = patch => normalizeSettings({ ...DEFAULT_SETTINGS, ...patch });

// ------------------------------------------------------------ palettes

test('ten presets in the order the standard lists them', () => {
  assert.deepEqual(PRESETS.map(p => p.name), [
    'Material Blue', 'Indigo', 'Violet', 'Teal', 'Emerald', 'Ocean', 'Rose', 'Amber', 'Neutral', 'Custom brand'
  ]);
});

test('every ramp has 11 valid steps', () => {
  for (const [name, ramp] of Object.entries(RAMPS)) {
    assert.equal(Object.keys(ramp).length, 11, name);
    for (const v of Object.values(ramp)) assert.ok(isHex(v), `${name}: ${v}`);
  }
});

test('generated ramps keep the seed colour and run light → dark', () => {
  for (const seed of ['#6d4aff', '#0f766e', '#e11d48', '#facc15', '#111111']) {
    const ramp = generateRamp(seed);
    assert.ok(Object.values(ramp).includes(seed), seed);
    assert.ok(contrastRatio(ramp[50], '#ffffff') < contrastRatio(ramp[950], '#ffffff'), `${seed} ramp direction`);
  }
});

// ---------------------------------------------------------------- tokens

test('every preset builds in light and dark, standard and high contrast, with every alias resolved', () => {
  for (const preset of PRESETS) for (const mode of ['light', 'dark']) for (const contrast of ['standard', 'high']) {
    const set = buildTokenSet(settings({ presetId: preset.id, contrast }), mode);
    assert.equal(set.mode, mode);
    for (const [name, value] of Object.entries(set.values)) {
      assert.ok(!/^\{/.test(value), `${preset.id}/${mode}: ${name} unresolved (${value})`);
    }
  }
});

test('all presets meet WCAG AA for text, links, buttons and status in both modes and contrasts', () => {
  for (const preset of PRESETS) for (const mode of ['light', 'dark']) for (const contrast of ['standard', 'high']) {
    const failing = auditContrast(buildTokenSet(settings({ presetId: preset.id, contrast }), mode)).filter(a => !a.ok);
    assert.deepEqual(failing, [], `${preset.id}/${mode}/${contrast}`);
  }
});

test('the token model has primitive, semantic and component tiers with aliases between them', () => {
  const set = buildTokenSet(settings({}), 'dark');
  const tiers = new Set(set.defs.map(d => d.tier));
  assert.deepEqual([...tiers].sort(), ['component', 'primitive', 'semantic']);
  assert.equal(set.raw['color.action.primary'], '{color.brand.primary}');
  assert.equal(set.raw['component.button.primary.background'], '{color.action.primary}');
  assert.match(set.raw['color.brand.primary'], /^\{primitive\.color\.primary\.\d+\}$/);
  assert.throws(() => resolveToken('a', { a: '{b}', b: '{a}' }), /cycle/);
});

test('every palette group in the standard exists, with distinct light and dark values', () => {
  const light = buildTokenSet(settings({}), 'light').values;
  const dark = buildTokenSet(settings({}), 'dark').values;
  const required = [
    'color.brand.primary', 'color.brand.secondary', 'color.brand.tertiary', 'color.brand.accent',
    'color.semantic.success', 'color.semantic.warning', 'color.semantic.error', 'color.semantic.info',
    'color.surface.background', 'color.surface.default', 'color.surface.elevated', 'color.surface.variant',
    'color.surface.sidebar', 'color.surface.toolbar', 'color.surface.canvas',
    'color.text.primary', 'color.text.secondary', 'color.text.disabled', 'color.text.inverse',
    'color.border.primary', 'color.border.secondary', 'color.border.divider', 'color.border.focus',
    'color.interactive.hover', 'color.interactive.selected', 'color.interactive.focused', 'color.interactive.pressed', 'color.interactive.disabled'
  ];
  for (const name of required) {
    assert.ok(light[name] && dark[name], `missing ${name}`);
  }
  for (const name of ['color.surface.default', 'color.text.primary', 'color.border.primary', 'color.surface.canvas']) {
    assert.notEqual(light[name], dark[name], `${name} identical in both modes`);
  }
});

test('the default (Indigo, dark) keeps DesignForge\'s original chrome', () => {
  const v = buildTokenSet(settings({}), 'dark').values;
  assert.equal(v['color.surface.canvas'], '#0d0d0f');
  assert.equal(v['color.surface.default'], '#141417');
  assert.equal(v['color.border.primary'], '#3f3f46');
  assert.equal(v['color.text.primary'], '#fafafa');
  assert.equal(v['color.interactive.selected'], '#312e81');
});

test('presets change the components\' colours', () => {
  const primaries = new Set(PRESETS.map(p => buildTokenSet(settings({ presetId: p.id }), 'light').values['component.button.primary.background']));
  assert.equal(primaries.size, PRESETS.length, 'each preset has its own primary button colour');
});

test('custom colours propagate: override → semantic → component → legacy CSS', () => {
  const set = buildTokenSet(settings({ overrides: { light: { 'color.brand.primary': '#c2185b' }, dark: {} } }), 'light');
  assert.equal(set.values['color.action.primary'], '#c2185b');
  assert.equal(set.values['component.button.primary.background'], '#c2185b');
  assert.equal(set.values['component.tab.indicator'], '#c2185b');
  const css = buildThemeCss(set);
  assert.match(css, /--df-color-brand-primary: #c2185b;/);
  assert.match(css, /--df-color-action-primary: var\(--df-color-brand-primary\);/);
  assert.match(css, /--brand-accent: var\(--df-color-brand-primary\);/);
  // The dark mode is untouched by a light-only override.
  assert.notEqual(buildTokenSet(settings({ overrides: { light: { 'color.brand.primary': '#c2185b' }, dark: {} } }), 'dark').values['color.action.primary'], '#c2185b');
});

test('custom brand preset and "generate from primary"', () => {
  const brand = brandFromPrimary('#0e7490');
  assert.equal(brand.primary, '#0e7490');
  assert.equal(new Set(Object.values(brand)).size, 4, 'four distinct brand colours');
  const set = buildTokenSet(settings({ presetId: 'custom', custom: { brand, status: {} } }), 'light');
  const ramp = Object.keys(set.values).filter(k => k.startsWith('primitive.color.primary.')).map(k => set.values[k]);
  assert.ok(ramp.includes('#0e7490'), 'seed is a step of the generated primary ramp');
});

test('stored settings are validated, and the pre-engine theme value migrates', () => {
  const s = normalizeSettings({ mode: 'purple', presetId: 'nope', iconStyle: 'bold', overrides: { light: { 'bad key!': '#fff', 'color.text.primary': '#111111' } } });
  assert.equal(s.mode, DEFAULT_SETTINGS.mode);
  assert.equal(s.presetId, 'indigo');
  assert.equal(s.iconStyle, 'outlined');
  assert.deepEqual(s.overrides.light, { 'color.text.primary': '#111111' });
  assert.deepEqual(migrateLegacyTheme('axiom-light'), { mode: 'light', contrast: 'standard' });
  assert.deepEqual(migrateLegacyTheme('high-contrast'), { mode: 'dark', contrast: 'high' });
  assert.equal(migrateLegacyTheme(null), null);
});

// ------------------------------------------------------------ CSS bridge

test('every legacy CSS variable maps to a real token, under a selector that outranks the old theme blocks', () => {
  const set = buildTokenSet(settings({}), 'light');
  for (const [legacy, token] of Object.entries(LEGACY_VARIABLE_MAP)) assert.ok(token in set.raw, `${legacy} → ${token}`);
  assert.equal(THEME_SELECTOR, ':root body.df-theme.df-theme');
  assert.match(buildThemeCss(set), /color-scheme: light;/);
  assert.equal(cssVarName('color.action.primary'), '--df-color-action-primary');
});

test('legacy stylesheets read brand colours from variables, not literals', () => {
  for (const file of fs.readdirSync(rel('src/styles'))) {
    const lines = read(`src/styles/${file}`).split('\n').filter(l => !/^\s*--[\w-]+\s*:/.test(l));
    const literal = lines.find(l => /#(6366f1|4f46e5|4338ca|818cf8|a5b4fc)\b|rgba\(\s*99\s*,\s*102\s*,\s*241/i.test(l));
    assert.equal(literal, undefined, `${file}: ${literal}`);
  }
});

// ------------------------------------------------------------------ engine

test('engine: mode, system resolution, persistence-shaped settings and preview → apply / discard', () => {
  const engine = new ThemeEngine(settings({ mode: 'dark' }));
  assert.equal(engine.getSnapshot().resolvedMode, 'dark');
  engine.setMode('light');
  assert.equal(engine.getSnapshot().resolvedMode, 'light');
  engine.setMode('system');
  assert.ok(['light', 'dark'].includes(engine.getSnapshot().resolvedMode));

  engine.setPreset('indigo');
  engine.preview({ presetId: 'rose' });
  assert.equal(engine.getSnapshot().effective.presetId, 'rose');
  assert.equal(engine.getSettings().presetId, 'indigo', 'preview is not saved');
  engine.setMode('dark');
  assert.equal(engine.getSnapshot().effective.mode, 'dark', 'saved mode changes show during a preview');
  engine.cancelPreview();
  assert.equal(engine.getSnapshot().effective.presetId, 'indigo');
  engine.preview({ presetId: 'ocean' });
  engine.commitPreview();
  assert.equal(engine.getSettings().presetId, 'ocean');

  let calls = 0;
  const off = engine.subscribe(() => { calls += 1; });
  engine.setOverride('dark', 'color.brand.primary', '#ff0000');
  assert.equal(engine.getSnapshot().tokens.values['component.button.primary.background'], '#ff0000');
  engine.setOverride('dark', 'color.brand.primary', null);
  off();
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(engine.exportSettings()).presetId, 'ocean');
});

test('engine body classes keep the renderer and legacy CSS working', () => {
  assert.deepEqual(bodyClassesFor('light', 'standard'), ['df-theme', 'theme-axiom-light', 'theme-light']);
  assert.deepEqual(bodyClassesFor('dark', 'standard'), ['df-theme', 'theme-axiom-dark', 'theme-dark']);
  assert.deepEqual(bodyClassesFor('dark', 'high'), ['df-theme', 'theme-high-contrast', 'theme-dark', 'df-high-contrast']);
  assert.deepEqual(bodyClassesFor('light', 'high'), ['df-theme', 'theme-axiom-light', 'theme-light', 'df-high-contrast'], 'dark-only legacy high-contrast rules stay off in light');
});

// ------------------------------------------------------------------- icons

const knownIcon = name => Boolean(APP_ICON_ALIASES[name] || APP_ICON_PATHS[name]);

test('every interface icon alias points at an embedded Material path', () => {
  for (const [alias, base] of Object.entries(APP_ICON_ALIASES)) assert.ok(APP_ICON_PATHS[base], `${alias} → ${base}`);
  assert.ok(Object.keys(APP_ICON_ALIASES).length > 100);
  for (const [base, svg] of Object.entries(APP_ICON_PATHS)) assert.match(svg, /^<(path|circle|g|rect|polygon|ellipse)\b/, base);
});

test('every icon the shell and the kit name is registered', () => {
  const sources = ['index.html', 'src/app.js', 'src/engine/design_system/ui_controller.js',
    ...fs.readdirSync(rel('src/ui')).filter(f => f.endsWith('.js')).map(f => `src/ui/${f}`),
    ...fs.readdirSync(rel('src/ui/kit')).filter(f => f.endsWith('.js') && f !== 'app-icons.js').map(f => `src/ui/kit/${f}`)];
  const used = new Set();
  for (const file of sources) {
    const src = read(file);
    for (const m of src.matchAll(/data-icon="([A-Za-z0-9]+)"/g)) used.add(m[1]);
    if (file.startsWith('src/ui/kit/')) for (const m of src.matchAll(/(?:iconName:\s*|icon\(\s*|\bicon:\s*)'([A-Za-z0-9]+)'/g)) used.add(m[1]);
  }
  const missing = [...used].filter(n => !knownIcon(n));
  assert.deepEqual(missing, [], `unregistered icons: ${missing.join(', ')}`);
  assert.ok(used.size > 60, 'scanned the shell');
});

// ------------------------------------------------------------ UI kit

test('the kit implements every call the shell makes through ui_bridge.js', () => {
  const bridge = read('src/ui/ui_bridge.js');
  const kit = read('src/ui/kit/index.js');
  const calls = new Set([...bridge.matchAll(/(?:ui\(\)\?|api)\.([a-zA-Z]+)\(/g)].map(m => m[1]));
  assert.ok(calls.size > 20, 'scanned the bridge');
  for (const name of calls) assert.match(kit, new RegExp(`\\b${name}\\b`), `kit is missing ${name}`);
});

test('kit surfaces keep the ids tests and agents rely on', () => {
  const kit = fs.readdirSync(rel('src/ui/kit')).filter(f => f.endsWith('.js')).map(f => read(`src/ui/kit/${f}`)).join('\n');
  for (const id of ['workspaceNewProjectModal', 'workspaceFileSwitcherModal', 'quickFileSwitcherInput', 'modalExport', 'exportTargetSelect', 'modalPrototype', 'protoPreviewIframe',
    'modalImportDesign', 'importDropZone', 'commandPaletteModal', 'paletteSearchInput', 'modalShare', 'modalMobilePreviewQr', 'modalBulkRename', 'modalLinter', 'modalLearnCenter',
    'modalMissingFonts', 'propX', 'propW', 'btnAddFill', 'btnToggleAutoLayout', 'propFontFamily', 'frameDevicePicker', 'settingsPageTitle', 'df-prompt-input', 'ui3MainMenu', 'canvasContextMenu']) {
    assert.ok(kit.includes(`'${id}'`) || kit.includes(`"${id}"`), id);
  }
  assert.match(kit, /presets/, 'promptDialog supports presets');
});

// ------------------------------------------------------ no UI framework

test('no UI framework dependencies: MUI, Emotion, React and the React catalogs are gone', () => {
  const pkg = JSON.parse(read('package.json'));
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const name of Object.keys(all)) {
    assert.ok(!/^(@mui\/|@emotion\/|@mantine\/|@grafana\/|@rneui\/|ag-grid|react$|react-dom$|@types\/react)/.test(name), `UI framework dependency left: ${name}`);
  }
  assert.ok(!fs.existsSync(rel('src/ui/mui')), 'src/ui/mui is removed');
  assert.ok(!fs.readdirSync(rel('src/theme')).some(f => f.endsWith('.ts')), 'the Theme Engine is plain JavaScript');
});

test('no source imports a UI framework (generated code strings excepted)', () => {
  // src/compiler generates React projects: its `import … from 'react'` lines are output templates.
  const files = walk(rel('src')).filter(f => /\.(js|mjs|ts|tsx|jsx)$/.test(f) && !f.includes(`${path.sep}compiler${path.sep}`));
  assert.ok(files.some(f => f.endsWith('renderer.js')));
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    // Real import statements only: the React compiler writes `import … from 'react'` into generated code strings.
    assert.ok(!/^\s*import\s[^;`]*?from\s+['"](@mui\/|@emotion\/|react['"/]|react-dom)/m.test(src) && !/^\s*(const|let|var)\s.*=\s*(await\s+)?import\(['"](@mui\/|react)/m.test(src), `${path.relative(root, file)} imports UI framework code`);
  }
});

// ------------------------------------------------------------ shell wiring

test('the shell boots the engine and kit before app.js, without a theme flash', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('designforge_theme_boot') < html.indexOf('<link rel="stylesheet"'), 'boot script runs before stylesheets');
  assert.ok(html.indexOf('src/ui/kit/boot.js') > 0 && html.indexOf('src/ui/kit/boot.js') < html.indexOf('src/app.js'), 'UI kit starts before the shell');
  assert.match(html, /src\/styles\/df_kit\.css/);
  assert.ok(!/data-view="app-theme"/.test(html), 'the MUI App Theme view is gone');
  assert.match(read('src/ui/kit/settings.js'), /id: 'appearance', label: 'Appearance'/);
  assert.match(html, /__dfBootClasses/);
  const app = read('src/app.js');
  assert.match(app, /from '\.\/ui\/ui_bridge\.js'/);
  assert.ok(!/localStorage\.setItem\('designforge_theme'/.test(app), 'only the engine writes the appearance');
});

console.log(`UI foundation: ${passed} checks passed`);
