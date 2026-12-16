/**
 * Settings screen (Account, Organization, Notifications, Appearance,
 * Security & AI) in #workspaceSettings, plus the top-bar theme menu.
 * `controller` is app.settingsController() (see src/app.js).
 */
import { h, replaceChildren, icon, button, field, textInput, select, toggle, section } from './dom.js';
import { subscribeTopics, setStatus, getStatus, subscribeTopic, setShellValue, getShellValue } from './store.js';
import { openMenu } from './overlays.js';
import { getThemeEngine } from '../../theme/engine.js';
import { PRESETS, BRAND_ROLES, STATUS_ROLES, brandFromPrimary, getPreset } from '../../theme/palettes.js';
import { auditContrast } from '../../theme/tokens.js';
import { AI_VENDORS, SIGN_IN_LABELS, vendorRoutes, directRoute } from '../../ai/provider_catalog.js';

export const SETTINGS_STATUS = 'settings';
const TAB_KEY = 'settings.tab';

export const SETTINGS_TABS = [
  { id: 'account', label: 'Account', icon: 'UserRound', title: 'Account', description: 'Manage your local profile and personal preferences.' },
  { id: 'organization', label: 'Organization', icon: 'Building2', title: 'Organization', description: 'See how your design team is organized and who is working on the project.' },
  { id: 'notifications', label: 'Notifications', icon: 'Bell', title: 'Notifications', description: 'Choose which project activity updates are saved as your preferences.' },
  { id: 'appearance', label: 'Appearance', icon: 'Palette', title: 'Appearance', description: 'Light, dark or system mode, colour themes and custom brand colours.' },
  { id: 'security', label: 'Security & AI', icon: 'ShieldCheck', title: 'Security & AI', description: 'Configure AI providers and the design tokens the AI assistant uses.' }
];

export const initialsOf = (name, fallback = 'D') => {
  const text = String(name || '').trim();
  return text ? text.split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase() : fallback;
};

export function wordmark({ id = null, onClick = null } = {}) {
  return h('button', { type: 'button', id, class: 'df-wordmark', 'aria-label': 'DesignForge AI home', onClick },
    h('img', { src: 'assets/logo-64.png', alt: '', width: 22, height: 22 }), h('strong', {}, 'DesignForge'), h('span', {}, 'AI'));
}

export function avatar(name, { id = null, onClick = null, size = 30 } = {}) {
  const el = h(onClick ? 'button' : 'span', { type: onClick ? 'button' : null, id, class: 'df-avatar', title: name, 'aria-label': onClick ? `Open profile for ${name}` : null, onClick, style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.4)}px` } }, initialsOf(name));
  return el;
}

export const twoLine = (primary, secondary) => h('div', { class: 'df-two-line' }, h('strong', {}, primary), secondary ? h('small', {}, secondary) : null);
export const chip = (label, kind = 'default', iconName = null) => h('span', { class: ['df-chip', `df-chip-${kind}`] }, iconName ? icon(iconName, { size: 12 }) : null, label);

/** Live status line for setStatus(scope, …). Returns the element (self-updating). */
export function statusLine(scope, id = null) {
  const el = h('div', { id, role: 'status', 'aria-live': 'polite', class: 'df-status-line' });
  const draw = () => {
    const s = getStatus(scope);
    replaceChildren(el, s ? h('div', { class: ['df-alert', `df-alert-${s.kind}`] }, s.message) : null);
  };
  draw();
  el._off = subscribeTopic(`value:status:${scope}`, draw);
  return el;
}

function attempt(fn, success) {
  try {
    fn();
    if (success) setStatus(SETTINGS_STATUS, success, 'success');
  } catch (err) {
    setStatus(SETTINGS_STATUS, err.message, 'error');
  }
}

export function selectSettingsTab(tab) {
  setShellValue(TAB_KEY, tab);
  setStatus(SETTINGS_STATUS, '');
}

// ------------------------------------------------------------------ screen

let screen = null;

export function mountSettingsScreen(host, controller, tab = 'account') {
  selectSettingsTab(tab);
  if (screen && screen.host === host && screen.el.isConnected) { screen.render(); return screen; }
  screen?.unmount();
  const el = h('div', { class: 'df-settings', 'data-testid': 'settings-screen' });
  const nav = h('nav', { class: 'df-settings-nav', 'aria-label': 'Settings sections' });
  const main = h('main', { class: 'df-settings-main' });
  const headAvatar = h('span');
  // Where design files are saved: this browser, or also the server's folder.
  const storageChip = h('span', { id: 'settingsStorageChip' });
  const drawStorage = () => {
    const label = controller.storageLabel?.() || { text: 'Saved in this browser', kind: 'success', title: '' };
    replaceChildren(storageChip, chip(label.text, label.kind, label.kind === 'error' ? 'CircleAlert' : 'CircleCheck'));
    storageChip.title = label.title || '';
  };
  drawStorage();
  const offStorage = subscribeTopic('storage', drawStorage);
  el.append(
    h('header', { class: 'df-screen-head' },
      wordmark({ id: 'settingsDashboardHome', onClick: () => controller.goHome() }),
      h('div', { class: 'df-row' }, storageChip, headAvatar,
        button(controller.backLabel(), { id: 'settingsBackToProjects', iconName: 'ArrowLeft', onClick: () => controller.goBack() }))),
    h('div', { class: 'df-settings-layout' }, nav, main));
  host.replaceChildren(el);

  let cleanup = [];
  const render = () => {
    cleanup.forEach(fn => fn()); cleanup = [];
    const current = getShellValue(TAB_KEY) || 'account';
    const details = SETTINGS_TABS.find(t => t.id === current) || SETTINGS_TABS[0];
    replaceChildren(headAvatar, avatar(controller.getActiveProfile().name || 'Designer', { id: 'settingsProfileButton', onClick: () => selectSettingsTab('account') }));
    replaceChildren(nav, h('div', { class: 'df-overline' }, 'Personal settings'),
      SETTINGS_TABS.map(t => h('button', {
        type: 'button', class: ['df-nav-item', t.id === current ? 'is-active' : ''], 'data-settings-tab': t.id, 'aria-current': t.id === current ? 'page' : null,
        onClick: () => selectSettingsTab(t.id)
      }, icon(t.icon), t.label)));
    const status = statusLine(SETTINGS_STATUS, 'settingsStatus');
    cleanup.push(status._off);
    const content = h('div', { id: 'settingsContent' });
    replaceChildren(main,
      h('div', { class: 'df-breadcrumb', 'aria-label': 'breadcrumb' }, h('span', {}, 'Settings'), ' / ', h('span', { id: 'settingsBreadcrumb' }, details.title)),
      h('h1', { id: 'settingsPageTitle', class: 'df-page-title' }, details.title),
      h('p', { id: 'settingsPageDescription', class: 'df-page-desc' }, details.description),
      status, content);
    const off = ({ account: accountTab, organization: organizationTab, notifications: notificationsTab, appearance: appearanceTab, security: securityTab }[current] || accountTab)(content, controller);
    if (off) cleanup.push(off);
    document.getElementById('workspaceSettings')?.scrollTo?.({ top: 0 });
  };
  const offs = [offStorage, subscribeTopic(`value:${TAB_KEY}`, render), subscribeTopics(['profile'], () => replaceChildren(headAvatar, avatar(controller.getActiveProfile().name || 'Designer', { id: 'settingsProfileButton', onClick: () => selectSettingsTab('account') })))];
  render();
  screen = { host, el, render, unmount: () => { offs.forEach(o => o()); cleanup.forEach(fn => fn()); el.remove(); screen = null; } };
  return screen;
}

// ----------------------------------------------------------------- account

function profileFields(value, { autofocus = false } = {}) {
  const inputs = {
    name: textInput({ name: 'name', value: value.name || '', required: true, maxlength: 100, autofocus }),
    email: textInput({ name: 'email', type: 'email', value: value.email || '', placeholder: 'name@example.com', maxlength: 200 }),
    role: textInput({ name: 'role', value: value.role || '', maxlength: 100 }),
    handle: textInput({ name: 'handle', value: value.handle || '', placeholder: 'your-handle', maxlength: 60 })
  };
  const el = h('div', { class: 'df-grid-2' }, field('Display name', inputs.name), field('Email address', inputs.email), field('Role', inputs.role), field('Profile handle', inputs.handle));
  return { el, read: () => Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value])) };
}

function accountTab(host, controller) {
  const draw = () => {
    const active = controller.getActiveProfile();
    const profiles = controller.getProfiles();
    const fields = profileFields(active);
    const form = h('form', { 'data-settings-form': 'profile', onSubmit: (e) => { e.preventDefault(); attempt(() => controller.saveProfile({ ...active, ...fields.read() }, false), 'Profile saved.'); } },
      fields.el,
      h('div', { class: 'df-row df-mt' }, button('Save profile', { variant: 'primary', type: 'submit' }),
        button('Theme and colours…', { iconName: 'Palette', 'data-workspace-action': 'open-appearance', onClick: () => selectSettingsTab('appearance') })));
    const list = h('div', { class: 'df-list', 'aria-label': 'Profiles on this device' }, profiles.map(p => h('div', { class: 'df-list-row' },
      avatar(p.name, { size: 28 }), twoLine(p.name, `${p.role || 'Product Designer'}${p.email ? ` · ${p.email}` : ''}`),
      p.id === active.id ? chip('Active', 'primary') : button('Switch', { size: 'sm', 'data-switch-profile': p.id, onClick: () => attempt(() => controller.switchProfile(p.id), 'Profile switched.') }))));
    const createHost = h('div');
    const showCreate = () => {
      const nf = profileFields({ name: '', email: '', role: 'Product Designer', handle: '' }, { autofocus: true });
      replaceChildren(createHost, h('form', { 'data-settings-form': 'new-profile', onSubmit: (e) => { e.preventDefault(); attempt(() => { controller.saveProfile({ ...nf.read(), id: undefined }, true); }, 'Profile created and selected.'); } },
        nf.el, h('div', { class: 'df-row df-mt' }, button('Create profile', { variant: 'primary', type: 'submit' }), button('Cancel', { variant: 'ghost', onClick: () => replaceChildren(createHost, openBtn) }))));
    };
    const openBtn = button('Create profile', { iconName: 'Plus', 'data-workspace-action': 'show-create-profile', onClick: showCreate });
    createHost.appendChild(openBtn);
    replaceChildren(host,
      section('Profile', 'Local workspace profile only. DesignForge does not create an online account or authenticate a real user.', form, h('hr', { class: 'df-divider' }), list),
      section('Create another profile', 'Add a separate local workspace identity. Profiles do not provide sign-in or access control.', createHost));
  };
  draw();
  return subscribeTopics(['profile'], draw);
}

function organizationTab(host, controller) {
  const org = controller.getOrganization();
  replaceChildren(host, section(org.name, org.description,
    h('div', { role: 'tree', 'aria-label': 'Sample UX organization chart', class: 'df-org' },
      org.members.map(m => h('div', { role: 'treeitem', 'aria-level': m.lead ? '1' : '2', class: ['df-list-row', m.lead ? '' : 'df-org-child'] },
        avatar(m.name, { size: 30 }), twoLine(m.name, m.title), chip(m.note, m.lead ? 'primary' : 'default')))),
    h('small', { class: 'df-muted' }, 'Demo team only · No invitations or messages are sent.')));
}

const NOTIFICATION_OPTIONS = [
  ['desktop', 'Desktop notifications', 'Show in-app updates about project activity.'],
  ['comments', 'Comments and mentions', 'Notify when someone comments on a design or mentions you.'],
  ['invites', 'Team invites and requests', 'Notify about organization invitations and review requests.'],
  ['projectUpdates', 'Project updates', 'Notify when a shared project changes.'],
  ['productNews', 'Product news', 'Receive occasional product tips and release notes.']
];

function notificationsTab(host, controller) {
  const draw = () => {
    const prefs = controller.getNotifications();
    replaceChildren(host, section('Activity notifications', 'These preferences are saved in this browser. Email and operating-system notifications are not configured.',
      h('div', { class: 'df-stack' }, NOTIFICATION_OPTIONS.map(([key, label, help]) => h('div', { 'data-notification-setting': key },
        toggle(label, { checked: Boolean(prefs[key]), description: help, onChange: (e) => attempt(() => controller.setNotification(key, e.target.checked), 'Notification preferences saved in this browser.') }))))));
  };
  draw();
  return subscribeTopics(['notifications'], draw);
}

// --------------------------------------------------------------- appearance

const MODES = [
  { value: 'light', label: 'Light', icon: 'Sun' },
  { value: 'dark', label: 'Dark', icon: 'Moon' },
  { value: 'system', label: 'System', icon: 'SettingsBrightness' }
];

const swatchStyle = (engine, mode, settings, presetId) => {
  const v = engine.tokensFor(mode, { ...settings, presetId }).values;
  return `background: linear-gradient(135deg, ${v['color.action.primary']} 0 55%, ${v['color.brand.secondary']} 55% 78%, ${v['color.brand.accent']} 78%)`;
};

function appearanceTab(host) {
  const engine = getThemeEngine();
  const draw = () => {
    const snap = engine.getSnapshot();
    const { settings, effective, resolvedMode, tokens } = snap;
    const failing = auditContrast(tokens).filter(a => !a.ok);
    const brand = effective.custom.brand;
    const colorInput = (label, value, onInput) => field(label, h('input', { type: 'color', class: 'df-color-input', value, onInput: (e) => onInput(e.target.value) }));
    replaceChildren(host,
      h('div', { 'data-testid': 'appearance-settings' },
        section('Appearance', 'Choose how DesignForge looks. Applies to every workspace and is saved in this browser.',
          h('div', { class: 'df-segmented', role: 'radiogroup', 'aria-label': 'Appearance mode' }, MODES.map(m => h('button', {
            type: 'button', role: 'radio', 'aria-checked': String(settings.mode === m.value), class: settings.mode === m.value ? 'is-active' : '', 'data-mode': m.value,
            onClick: () => engine.setMode(m.value)
          }, icon(m.icon), m.label))),
          settings.mode === 'system' ? h('p', { class: 'df-muted' }, `Following your operating system: currently ${resolvedMode === 'dark' ? 'Dark' : 'Light'}.`) : null,
          toggle('High contrast', { checked: settings.contrast === 'high', description: 'Stronger borders and text, pure backgrounds and a bright focus ring.', onChange: (e) => engine.setContrast(e.target.checked ? 'high' : 'standard') })),
        section('Colour theme', 'Pick a preset. The whole app previews it; nothing is saved until you apply.',
          h('div', { class: 'df-swatches' }, PRESETS.map(p => h('button', {
            type: 'button', class: ['df-swatch-card', effective.presetId === p.id ? 'is-active' : ''], 'aria-pressed': String(effective.presetId === p.id), 'data-preset': p.id,
            onClick: () => engine.preview({ presetId: p.id })
          }, h('span', { class: 'df-swatch', style: swatchStyle(engine, resolvedMode, effective, p.id) }), h('span', {}, p.name))))),
        section('Custom brand palette', 'Each colour becomes a full 11-step palette with light and dark values. Editing switches to the Custom brand preset.',
          h('div', { class: 'df-grid-4' }, BRAND_ROLES.map(role => colorInput(role[0].toUpperCase() + role.slice(1), brand[role], (hex) => engine.preview({ presetId: 'custom', custom: { ...effective.custom, brand: { ...brand, [role]: hex } } })))),
          h('div', { class: 'df-row df-mt' }, button('Generate from primary', { iconName: 'WandSparkles', onClick: () => engine.preview({ presetId: 'custom', custom: { ...effective.custom, brand: brandFromPrimary(brand.primary) } }) })),
          h('h4', { class: 'df-subhead' }, 'Status colours'),
          h('div', { class: 'df-grid-4' }, STATUS_ROLES.map(role => colorInput(role[0].toUpperCase() + role.slice(1),
            effective.custom.status[role] ?? engine.tokensFor('light', { ...effective, presetId: 'custom' }).values[`primitive.color.${role}.500`],
            (hex) => engine.preview({ presetId: 'custom', custom: { ...effective.custom, status: { ...effective.custom.status, [role]: hex } } }))))),
        section('Contrast check', failing.length ? `${failing.length} text/control pairing(s) are below WCAG AA.` : 'Every checked text and control pairing meets WCAG AA.',
          failing.length ? h('ul', { class: 'df-muted' }, failing.map(f => h('li', {}, `${f.pair}: ${f.ratio}:1 (needs ${f.min}:1)`))) : chip('Contrast AA', 'success', 'CircleCheck')),
        section('Share and reset', 'Export this appearance as JSON to share with your team, or import one.',
          h('div', { class: 'df-row' },
            button('Export theme', { iconName: 'Download', onClick: () => {
              const a = h('a', { href: URL.createObjectURL(new Blob([engine.exportSettings()], { type: 'application/json' })), download: `designforge-theme-${effective.presetId}.json` });
              a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            } }),
            button('Import theme', { iconName: 'Upload', onClick: () => {
              const input = h('input', { type: 'file', accept: 'application/json,.json' });
              input.addEventListener('change', async () => {
                const file = input.files?.[0];
                if (!file) return;
                try { engine.importSettings(await file.text()); setStatus(SETTINGS_STATUS, `Imported ${file.name}.`, 'success'); } catch (err) { setStatus(SETTINGS_STATUS, `Could not import ${file.name}: ${err.message}`, 'error'); }
              });
              input.click();
            } }),
            button('Reset to defaults', { variant: 'danger', iconName: 'RotateCcw', onClick: () => { engine.reset(); setStatus(SETTINGS_STATUS, 'Appearance reset to DesignForge defaults.', 'success'); } }))),
        snap.preview ? h('div', { class: 'df-preview-bar', role: 'region', 'aria-label': 'Unsaved theme preview' },
          icon('Eye'), h('span', {}, 'Previewing ', h('strong', {}, getPreset(effective.presetId).name)),
          button('Discard', { variant: 'ghost', onClick: () => engine.cancelPreview() }),
          button('Apply theme', { variant: 'primary', iconName: 'Check', onClick: () => { engine.commitPreview(); setStatus(SETTINGS_STATUS, 'Theme applied and saved.', 'success'); } })) : null));
  };
  draw();
  const off = engine.subscribe(draw);
  return () => { off(); engine.cancelPreview(); };
}

/** Kept for the bridge: Appearance settings in any host. */
export function mountAppearanceSettings(host) {
  const off = appearanceTab(host);
  return { unmount: () => { off?.(); host.textContent = ''; } };
}

// -------------------------------------------------------------- security & AI

const AI_STATUS_CHIP = {
  connected: ['success', 'CircleCheck'],
  builtin: ['success', 'CircleCheck'],
  running: ['success', 'CircleCheck'],
  reenter: ['warning', 'CircleAlert'],
  not_running: ['default', 'Circle'],
  not_connected: ['default', 'Circle']
};

/** "Connected · sk-ant…abcd", "Built-in", "Re-enter key", "Running", ... */
export function aiStatusText(p) {
  switch (p.status) {
    case 'connected': return p.masked ? `Connected · ${p.masked}${p.source === 'oauth' ? ' (OpenRouter sign-in)' : ''}` : `Connected${p.baseUrl ? ` · ${p.baseUrl}` : ''}`;
    case 'builtin': return 'Built-in';
    case 'reenter': return 'Re-enter key';
    case 'running': return `Running${p.models ? ` · ${p.models} model${p.models === 1 ? '' : 's'}` : ''}`;
    case 'not_running': return 'Not running';
    default: return 'Not connected';
  }
}

function aiChip(p) {
  const [kind, iconName] = AI_STATUS_CHIP[p.status] || AI_STATUS_CHIP.not_connected;
  return h('span', { 'data-ai-status': p.status }, chip(aiStatusText(p), kind, iconName));
}

const READY = new Set(['connected', 'builtin', 'running']);

/**
 * One card per AI vendor (OpenAI, Anthropic, Google, Meta, …): how to sign in
 * to it here, and "Use" once a way is connected. See AI_VENDORS.
 */
function vendorCards({ conn, state, signedIn, controller, busyBtn }) {
  const byId = Object.fromEntries((conn?.providers || []).map(p => [p.id, p]));
  const signIns = conn?.signIns || {};
  const ready = route => READY.has(byId[route.provider]?.status);
  const viaLabel = { google: 'Google', github: 'GitHub', openrouter: 'OpenRouter', ollama: 'Ollama', key: 'your API key' };
  const signInButton = (vendor, route) => {
    const label = SIGN_IN_LABELS[route.via];
    const attrs = { 'data-vendor-signin': `${vendor.id}:${route.via}` };
    if (route.via === 'ollama') {
      return h('a', { ...attrs, class: 'df-btn df-btn-sm', href: 'https://ollama.com/download', target: '_blank', rel: 'noopener noreferrer' }, h('span', {}, 'Install Ollama'));
    }
    if (!signedIn) return button(label, { size: 'sm', disabled: true, title: 'Sign in to DesignForge first (Account, above).', ...attrs });
    if (route.via === 'openrouter') return h('a', { ...attrs, class: 'df-btn df-btn-sm', href: controller.connectOpenRouterUrl() }, h('span', {}, label));
    const link = signIns[route.via];
    if (!link?.configured) {
      return button(`${label} (not set up)`, { size: 'sm', disabled: true, ...attrs,
        title: `This server has no ${viaLabel[route.via]} sign-in yet. Its administrator registers an OAuth app and adds it to .env.local (see the README).` });
    }
    return h('a', { ...attrs, class: 'df-btn df-btn-sm', href: link.startUrl }, h('span', {}, label));
  };
  const cards = AI_VENDORS.map(vendor => {
    const routes = vendorRoutes(vendor);
    // The vendor's own API, unless a sign-in already uses it (Google sign-in is Gemini's own API).
    const direct = routes.some(r => r.provider === vendor.direct) ? null : directRoute(vendor);
    const usable = [...(direct && ready(direct) ? [direct] : []), ...routes.filter(ready)];
    const inUse = usable.find(r => state.activeProvider === r.provider && new RegExp(r.match, 'i').test(state.providers.find(p => p.id === r.provider)?.model || ''));
    const pending = routes.filter(r => !ready(r));
    return h('div', { class: ['df-vendor-card', routes.length || direct ? '' : 'is-unavailable'], 'data-vendor': vendor.id },
      h('div', { class: 'df-vendor-head' },
        h('strong', {}, vendor.label), h('small', { class: 'df-muted' }, vendor.product),
        inUse ? chip('In use', 'success', 'CircleCheck')
          : usable.length ? chip(`Ready · ${viaLabel[usable[0].via]}`, 'success', 'CircleCheck')
            : !routes.length ? chip('Not available', 'default', 'Circle') : null),
      h('p', { class: 'df-vendor-note' }, vendor.note),
      h('div', { class: 'df-row df-wrap' },
        usable.length ? busyBtn(inUse ? `Using ${vendor.product}` : `Use ${vendor.product}`, { size: 'sm', variant: 'primary', 'data-vendor-use': vendor.id }, async () => {
          const r = await controller.useVendor(vendor, usable[0]);
          setStatus(SETTINGS_STATUS, `The AI designer now uses ${r.model} (${viaLabel[usable[0].via]}).`, 'success');
        }) : null,
        pending.map(route => signInButton(vendor, route))));
  });
  return h('div', { class: 'df-vendor-grid', id: 'aiVendors' }, cards);
}

function securityTab(host, controller) {
  const keyForm = { provider: '', key: '', baseUrl: '' };
  let advancedOpen = false;
  let keyResult = null;            // last save answer: { message, fixes, error, detected, ... }
  let models = null;               // live models for the model picker
  let modelForm = null;
  const busyBtn = (label, opts, fn) => {
    const b = button(label, { ...opts, onClick: async () => { b.disabled = true; b.classList.add('is-busy'); try { await fn(); } catch (err) { setStatus(SETTINGS_STATUS, err.message, 'error'); } finally { b.disabled = false; b.classList.remove('is-busy'); } } });
    return b;
  };

  const draw = () => {
    const state = controller.getAiState();
    const conn = state.connection;
    const providers = conn?.providers || [];
    if (!keyForm.provider) keyForm.provider = providers.find(p => p.needsKey)?.id || 'anthropic';
    if (!modelForm || !state.providers.some(p => p.id === modelForm.providerName)) {
      const active = state.providers.find(p => p.id === state.activeProvider) || state.providers[0];
      modelForm = { providerName: active?.id || '', model: active?.model || active?.defaultModel || '', privacy: state.privacyMode };
    }
    const signedIn = Boolean(conn?.signedIn);
    const auth = conn?.auth;
    const byId = Object.fromEntries(providers.map(p => [p.id, p]));

    // -- who you are
    const account = !conn
      ? h('div', { class: 'df-alert df-alert-warning' }, 'Could not reach the DesignForge server, so AI connections cannot be shown. Start it with ', h('code', {}, 'npm start'), '.')
      : auth?.user
        ? h('div', { class: 'df-row', id: 'aiAccount' },
          chip(auth.user.source === 'local' ? 'This computer' : `Signed in as ${auth.user.name}`, 'success', 'CircleCheck'),
          auth.user.email ? h('small', { class: 'df-muted' }, auth.user.email) : null,
          auth.user.source === 'oidc' ? button('Sign out', { size: 'sm', id: 'btnAiSignOut', onClick: async () => { await controller.signOutAi(); } }) : null,
          auth.user.source === 'local' ? h('small', { class: 'df-muted' }, 'No sign-in is needed on the computer DesignForge runs on. Keys you save are encrypted on this server.') : null)
        : h('div', { class: 'df-row', id: 'aiAccount' },
          h('div', { class: 'df-alert df-alert-info' }, auth?.message || 'Sign in to use AI.'),
          auth?.loginUrl ? h('a', { class: 'df-btn df-btn-primary', id: 'btnAiSignIn', href: controller.signInUrl() }, icon('LogIn'), h('span', {}, 'Sign in')) : null);

    // -- the vendors, and how to sign in to each
    const vendors = vendorCards({ conn, state, signedIn, controller, busyBtn });

    // -- two ways that need no account: built-in AI and Ollama
    const builtinOn = providers.some(p => p.status === 'builtin');
    const limit = conn?.builtin?.limitUSD ?? 0;
    const spent = conn?.builtin?.spentTodayUSD ?? 0;
    const or = byId.openrouter;
    const ollama = byId.ollama;
    const ways = h('div', { class: 'df-list', id: 'aiConnectWays' },
      h('div', { class: 'df-list-row', 'data-ai-way': 'builtin' },
        twoLine('Built-in AI', builtinOn ? `Ready to use with no setup: $${spent.toFixed(2)} of $${limit.toFixed(2)} used today. Connect your own account for more.` : 'This server does not offer built-in AI. Use one of the options below.'),
        chip(builtinOn ? 'On' : 'Off', builtinOn ? 'success' : 'default', builtinOn ? 'CircleCheck' : 'Circle')),
      h('div', { class: 'df-list-row', 'data-ai-way': 'openrouter' },
        twoLine('OpenRouter (every vendor)', 'Sign in to OpenRouter and approve: hundreds of models, Claude, GPT and Gemini included, with no key to copy.'),
        or?.status === 'connected' ? aiChip(or)
          : signedIn ? h('a', { class: 'df-btn df-btn-primary', id: 'btnConnectOpenRouter', href: controller.connectOpenRouterUrl() }, h('span', {}, 'Sign in with OpenRouter'))
            : chip('Sign in first', 'default', 'Circle')),
      h('div', { class: 'df-list-row', 'data-ai-way': 'ollama' },
        twoLine('Ollama (free, on your computer)', ollama?.status === 'running'
          ? `Running at ${ollama.baseUrl}. Pick an Ollama model below.`
          : h('span', {}, 'Not running. Install it from ', h('a', { href: 'https://ollama.com/download', target: '_blank', rel: 'noopener noreferrer', class: 'df-link' }, 'ollama.com'), ', then run ', h('code', {}, 'ollama pull llama3.2'), ' and ', h('code', {}, 'ollama serve'), '.')),
        ollama ? aiChip(ollama) : null));

    // -- every provider's status, with Test and Remove
    const list = h('div', { id: 'providerStatusList', class: 'df-list' }, providers.map(p => h('div', { class: 'df-list-row', 'data-ai-provider': p.id },
      twoLine(p.label, p.status === 'reenter' ? 'The saved key can no longer be read (the server secret changed). Paste it again.' : p.keyUrl && p.status === 'not_connected' && p.needsKey ? h('a', { href: p.keyUrl, target: '_blank', rel: 'noopener noreferrer', class: 'df-link' }, 'Get a key ', icon('ArrowUpRight', { size: 12 })) : null),
      h('div', { class: 'df-row' }, aiChip(p),
        ['connected', 'builtin', 'running'].includes(p.status) && signedIn ? busyBtn('Test', { size: 'sm', 'data-ai-test': p.id }, async () => {
          const r = await controller.testAiKey(p.id);
          setStatus(SETTINGS_STATUS, r.message, 'success');
        }) : null,
        ['connected', 'reenter'].includes(p.status) ? busyBtn('Remove', { size: 'sm', variant: 'ghost-danger', 'data-ai-remove': p.id, 'data-workspace-action': 'clear-ai-key' }, async () => {
          await controller.removeAiKey(p.id);
          setStatus(SETTINGS_STATUS, `${p.label} key removed.`, 'success');
        }) : null))));

    // -- paste a key
    const pasteTarget = byId[keyForm.provider];
    const usesBaseUrl = pasteTarget?.usesBaseUrl;
    const keyInput = textInput({ id: 'aiKeyInput', type: 'password', value: keyForm.key, autocomplete: 'off', spellcheck: 'false', placeholder: pasteTarget?.needsKey === false ? 'Optional for this provider' : 'Paste the key; spaces, quotes and NAME= are removed for you', onInput: (e) => { keyForm.key = e.target.value; } });
    const baseInput = usesBaseUrl ? textInput({ id: 'aiKeyBaseUrl', value: keyForm.baseUrl, autocomplete: 'off', spellcheck: 'false', placeholder: keyForm.provider === 'ollama' ? 'http://localhost:11434' : 'e.g. http://localhost:1234/v1 (LM Studio), https://api.groq.com/openai/v1', onInput: (e) => { keyForm.baseUrl = e.target.value; } }) : null;
    const save = async (saveAs) => {
      keyResult = await controller.saveAiKey({ ...keyForm, saveAs });
      if (keyResult.saved) { keyForm.key = ''; keyForm.baseUrl = ''; }
      setStatus(SETTINGS_STATUS, keyResult.saved ? keyResult.message : keyResult.error, keyResult.saved ? 'success' : 'error');
      draw();
    };
    const result = keyResult ? h('div', { id: 'aiKeyResult', class: ['df-alert', keyResult.saved ? 'df-alert-success' : keyResult.code === 'provider_mismatch' ? 'df-alert-warning' : 'df-alert-error', 'df-mt'] },
      h('div', {}, keyResult.saved ? keyResult.message : keyResult.error),
      keyResult.fixes?.length ? h('ul', { class: 'df-fixes' }, keyResult.fixes.map(f => h('li', {}, `${f}.`))) : null,
      keyResult.action?.url ? h('a', { href: keyResult.action.url, target: '_blank', rel: 'noopener noreferrer', class: 'df-link' }, keyResult.action.label, ' ', icon('ArrowUpRight', { size: 12 })) : null,
      keyResult.code === 'provider_mismatch' ? button(`Save as ${keyResult.detectedLabel}`, { id: 'btnSaveAiKeyAs', size: 'sm', variant: 'primary', onClick: () => save(keyResult.detected) }) : null) : null;
    const pasteForm = h('div', { id: 'aiPasteKey' },
      h('div', { class: 'df-grid-2' },
        field('Provider', select(providers.map(p => ({ value: p.id, label: p.label })), { id: 'aiKeyProvider', value: keyForm.provider, onChange: (e) => { keyForm.provider = e.target.value; keyResult = null; draw(); } })),
        field('API key', keyInput, { hint: 'Tested before it is saved. Stored encrypted on the server for your account; never shown again in full.' }),
        baseInput ? field('Base URL', baseInput, { hint: keyForm.provider === 'ollama' ? 'Leave blank for this computer.' : 'Any OpenAI-compatible server: Groq, Together, LM Studio, vLLM.' }) : null),
      h('div', { class: 'df-row df-mt' },
        busyBtn('Save and test', { variant: 'primary', id: 'btnSaveAiKey', 'data-workspace-action': 'save-ai-key', disabled: !signedIn }, () => save()),
        pasteTarget?.keyUrl ? h('a', { href: pasteTarget.keyUrl, target: '_blank', rel: 'noopener noreferrer', class: 'df-link' }, `Get a ${pasteTarget.label} key `, icon('ArrowUpRight', { size: 12 })) : null),
      result);

    // -- provider + model the AI designer uses
    const current = state.providers.find(p => p.id === modelForm.providerName);
    const modelInput = textInput({ id: 'providerModelInput', value: modelForm.model, autocomplete: 'off', spellcheck: 'false', list: 'providerModelList', placeholder: current?.defaultModel || 'Type a model id', onInput: (e) => { modelForm.model = e.target.value.trim(); } });
    const datalist = h('datalist', { id: 'providerModelList' }, (models || []).map(m => h('option', { value: m.id }, m.name && m.name !== m.id ? m.name : null)));
    const modelSection = h('div', {},
      h('div', { class: 'df-grid-2' },
        field('AI provider', select(state.providers.map(p => ({ value: p.id, label: `${p.label}${p.connected ? '' : ' (not connected)'}` })), { id: 'providerNameSelect', value: modelForm.providerName, onChange: (e) => {
          const next = state.providers.find(p => p.id === e.target.value);
          modelForm = { ...modelForm, providerName: e.target.value, model: next?.model || next?.defaultModel || '' };
          models = null;
          draw();
        } })),
        h('div', { class: 'df-row df-align-end' }, field('Model', h('div', {}, modelInput, datalist), { hint: models ? `${models.length} models from ${current?.label || 'the provider'}` : 'Type a model id, or load the live list' }),
          busyBtn('Load models', { id: 'providerRefreshModels', iconName: 'RefreshCw', title: 'Ask the provider which models your connection can use' }, async () => { models = await controller.loadLiveModels(modelForm.providerName); draw(); })),
        field('Project context privacy', select([{ value: 'allow_hosted', label: 'Send design context to the provider' }, { value: 'redact_text', label: 'Redact text before hosted requests' }], { id: 'providerPrivacySelect', value: modelForm.privacy, onChange: (e) => { modelForm.privacy = e.target.value; } }))),
      h('div', { class: 'df-row df-mt' },
        button('Save AI settings', { variant: 'primary', 'data-workspace-action': 'save-ai', onClick: () => attempt(() => controller.saveAi(modelForm), 'AI provider settings saved.') }),
        button('Token & cost calculator', { id: 'btnOpenTokenCalculator', iconName: 'Calculator', onClick: () => controller.openTokenCalculator() })));

    const advanced = h('details', { id: 'aiAdvanced', class: 'df-advanced', ...(advancedOpen ? { open: '' } : {}), onToggle: (e) => { advancedOpen = e.currentTarget.open; } },
      h('summary', {}, 'Advanced: API keys and every provider'),
      section('Providers', 'What each provider is connected with. Keys never reach the browser: only the first and last characters are shown.', list),
      section('Paste an API key', 'Already have a key? It is cleaned up, checked against the provider and saved only if it works.', pasteForm));

    const tokenCount = controller.getTokenCount();
    replaceChildren(host,
      section('Account', 'AI keys and the built-in allowance belong to your account.', account),
      section('Choose your AI', 'Pick a vendor and sign in the way it allows. No API key needed.', vendors),
      section('More ways to connect', 'Built-in AI, every vendor through OpenRouter, or free models on this computer.', ways),
      advanced,
      section('AI provider and model', "The AI designer uses this provider and model to generate wireframes with your project's design system.", modelSection),
      section('AI design tokens', `${tokenCount} design token${tokenCount === 1 ? '' : 's'} ${tokenCount === 1 ? 'is' : 'are'} available through this project's design system and can guide the AI assistant.`,
        h('div', { class: 'df-row' },
          button('Open design tokens', { iconName: 'Palette', 'data-workspace-action': 'open-design-tokens', onClick: () => controller.openDesignTokens() }),
          button('Generate token suggestions', { iconName: 'Sparkles', 'data-workspace-action': 'generate-design-tokens', onClick: () => controller.generateDesignTokens() }))));
  };
  draw();
  void controller.refreshAi();
  return subscribeTopics(['ai', 'tokens'], draw);
}

// --------------------------------------------------------------- theme menu

/** Top-bar appearance menu (Light / Dark / System, high contrast, presets). */
export function openThemeMenu(anchor, { onOpenSettings } = {}) {
  const engine = getThemeEngine();
  const snap = engine.getSnapshot();
  const { settings, resolvedMode } = snap;
  const entries = [
    ...MODES.map(m => ({ id: `mode:${m.value}`, label: m.value === 'system' ? `System (now ${resolvedMode})` : m.label, icon: m.icon, checkable: true, checked: settings.mode === m.value })),
    { id: 'contrast', label: 'High contrast', icon: 'Contrast', checkable: true, checked: settings.contrast === 'high' },
    { kind: 'divider' },
    { kind: 'submenu', id: 'menu-presets', label: 'Colour theme', icon: 'Palette', items: PRESETS.map(p => ({ id: `preset:${p.id}`, label: p.name, checkable: true, checked: settings.presetId === p.id })) },
    ...(onOpenSettings ? [{ kind: 'divider' }, { id: 'settings', label: 'Appearance settings…', icon: 'Settings' }] : [])
  ];
  anchor?.setAttribute('aria-expanded', 'true');
  openMenu({
    anchor, entries, label: 'Appearance', testId: 'theme-menu', minWidth: 240,
    onSelect: (id) => {
      if (id.startsWith('mode:')) engine.setMode(id.slice(5));
      else if (id === 'contrast') engine.setContrast(settings.contrast === 'high' ? 'standard' : 'high');
      else if (id.startsWith('preset:')) engine.setPreset(id.slice(7));
      else if (id === 'settings') onOpenSettings?.();
    },
    onClose: () => { anchor?.setAttribute('aria-expanded', 'false'); }
  });
}
