/**
 * Workspace home (projects rail, projects grid, project detail, project
 * settings, recently opened) in #workspaceDashboard, plus the workspace
 * dialogs (new project, new design file, ⌘P file switcher).
 *
 * The route is the 'workspace.route' shell value and the open dialog the
 * 'workspace.dialog' shell value; both are set by the app.
 * `controller` is app.workspaceController() (see src/app.js).
 */
import { h, replaceChildren, icon, button, field, textInput, select, tabs, section } from './dom.js';
import { subscribeTopic, subscribeTopics, setShellValue, getShellValue, setStatus } from './store.js';
import { openDialog } from './overlays.js';
import { wordmark, avatar, twoLine, chip, statusLine } from './settings.js';

export const WORKSPACE_ROUTE_KEY = 'workspace.route';
export const WORKSPACE_DIALOG_KEY = 'workspace.dialog';
const SEARCH_KEY = 'workspace.search';
const DEFAULT_ROUTE = { view: 'projects', projectId: null };
const ROLES = ['Project Lead', 'Designer', 'Viewer'];
const SORT_OPTIONS = [{ value: 'recent', label: 'Last edited' }, { value: 'name', label: 'Name' }, { value: 'created', label: 'Date created' }];

/** "Edited 5m ago" style labels for workspace cards. */
export function editedAgo(value, now = Date.now()) {
  const time = new Date(value ?? '').getTime();
  if (Number.isNaN(time)) return 'Saved locally';
  const minutes = Math.floor(Math.max(0, now - time) / 60000);
  if (minutes < 1) return 'Edited just now';
  if (minutes < 60) return `Edited ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Edited ${hours}h ago`;
  return `Edited ${Math.floor(hours / 24)}d ago`;
}

export function sortBy(items, sort) {
  const time = v => new Date(v ?? 0).getTime() || 0;
  return [...items].sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name)
    : sort === 'created' ? time(b.createdAt) - time(a.createdAt)
      : time(b.updatedAt) - time(a.updatedAt));
}

export function setWorkspaceRoute(route) { setShellValue(WORKSPACE_ROUTE_KEY, route); }
export function setWorkspaceDialog(dialog) { setShellValue(WORKSPACE_DIALOG_KEY, dialog); }

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function attempt(fn) {
  try { fn(); } catch (error) { setStatus('workspace', error.message, 'error'); }
}

// ------------------------------------------------------------------ pieces

function searchField(id, label, value, onChange) {
  const input = h('input', { id, type: 'search', class: 'df-input', placeholder: label, 'aria-label': label, value, onInput: e => onChange(e.target.value) });
  return h('div', { class: 'df-search' }, icon('Search'), input);
}

function pageHeader({ crumbs, title, titleId = null, description = null, actions = null }) {
  return h('header', { class: 'df-page-header' },
    h('div', { class: 'df-page-header-text' },
      h('nav', { class: 'df-breadcrumb', 'aria-label': 'breadcrumb' }, crumbs.flatMap((c, i) => i ? [h('span', { class: 'df-crumb-sep', 'aria-hidden': 'true' }, '/'), c] : [c])),
      h('h1', { class: 'df-page-title', id: titleId }, title),
      description ? h('p', { class: 'df-page-desc' }, description) : null),
    actions ? h('div', { class: 'df-row' }, actions) : null);
}

const crumbText = (text, id = null) => h('span', { id, class: 'df-crumb' }, text);
const crumbLink = (text, onClick, id = null) => h('button', { type: 'button', id, class: 'df-crumb df-link', onClick }, text);

function toolbar(title, subtitle, subtitleId, ...controls) {
  return h('div', { class: 'df-toolbar' },
    h('div', {}, h('h2', { class: 'df-h4' }, title), h('small', { id: subtitleId, class: 'df-muted' }, subtitle)),
    h('div', { class: 'df-row' }, controls));
}

const sortSelect = (id, value, onChange) => h('label', { class: 'df-inline-field' }, h('span', {}, 'Sort by'), select(SORT_OPTIONS, { id, value, onChange: e => onChange(e.target.value) }));

function thumbnail(url, index) {
  if (url) return h('div', { class: 'df-card-thumb' }, h('img', { class: 'workspace-project-thumb', src: url, alt: '', loading: 'lazy', decoding: 'async' }));
  const tints = ['#34445f', '#34353b', '#314a49'];
  return h('div', { class: 'df-card-thumb df-card-thumb-placeholder', 'aria-hidden': 'true', style: { background: `linear-gradient(145deg, ${tints[index % 3]}, #202226)` } },
    h('div', { class: 'df-thumb-frame' }, [54, 100, 80, 64].map((w, i) => h('i', { style: { width: `${w}%`, background: i === 0 ? '#91bfff' : '#e2e8f055' } }))));
}

function fileCard({ name, meta, pill = null, thumb, index, openLabel, dataAttr, onOpen, actions }) {
  return h('article', { class: 'df-card df-file-card' },
    h('button', { type: 'button', class: 'workspace-project-open df-card-open', 'aria-label': openLabel, onClick: onOpen, ...dataAttr },
      thumbnail(thumb, index),
      h('div', { class: 'df-card-meta' }, icon('LayoutTemplate'),
        h('div', { class: 'df-card-text' }, h('strong', { class: 'df-ellipsis' }, name),
          h('div', { class: 'df-row-between' }, h('small', { class: 'df-muted df-ellipsis' }, meta), pill ? chip(pill, 'outline') : null)))),
    h('footer', { class: 'df-card-actions' }, actions));
}

const grid = (id, children) => h('div', { id, class: 'df-card-grid' }, children);

function emptyState(id, iconName, title, text, action = null) {
  return h('div', { id, class: 'df-empty' }, icon(iconName, { size: 32 }), h('h2', { class: 'df-h4' }, title), h('p', { class: 'df-muted' }, text), action);
}

// ------------------------------------------------------------------ screen

let screen = null;

export function mountWorkspaceScreen(host, controller) {
  if (screen && screen.host === host && screen.el.isConnected) { screen.controller = controller; screen.render(); return screen; }
  screen?.unmount();
  const state = { sort: 'recent', fileSort: 'recent', fileSearch: '' };
  const rail = h('aside', { class: 'df-rail', 'aria-label': 'Workspace' });
  const main = h('main', { class: 'df-workspace-main' });
  const el = h('div', { class: 'df-workspace', 'data-testid': 'workspace-screen' }, rail, main);
  host.replaceChildren(el);
  const self = { host, el, controller, render: null, unmount: null };
  let cleanup = [];

  const go = route => self.controller.navigate(route);
  const route = () => getShellValue(WORKSPACE_ROUTE_KEY) ?? DEFAULT_ROUTE;

  const renderRail = () => {
    const c = self.controller;
    const r = route();
    const profile = c.getProfile();
    const navItem = (attrs, iconName, label, extra = null) => h('button', { type: 'button', class: ['df-nav-item', attrs.active ? 'is-active' : ''], 'aria-current': attrs.active ? 'page' : null, ...attrs.props }, icon(iconName), h('span', {}, label), extra);
    replaceChildren(rail,
      wordmark({ id: 'workspaceDashboardHome', onClick: () => go({ view: 'projects', projectId: null }) }),
      searchField('workspaceProjectSearch', 'Search projects', getShellValue(SEARCH_KEY) ?? '', v => setShellValue(SEARCH_KEY, v)),
      h('nav', { class: 'df-nav', 'aria-label': 'Project navigation' },
        navItem({ active: r.view !== 'recent-files', props: { 'data-project-filter': 'all', onClick: () => go({ view: 'projects', projectId: null }) } }, 'LayoutDashboard', 'All projects', h('span', { id: 'workspaceProjectCount', class: 'df-chip' }, String(c.getProjects().length))),
        navItem({ active: r.view === 'recent-files', props: { 'data-project-filter': 'recent', onClick: () => go({ view: 'recent-files', projectId: null }) } }, 'Clock3', 'Recently opened')),
      h('div', { class: 'df-nav' }, h('div', { class: 'df-overline' }, 'Workspace'),
        navItem({ props: { id: 'workspaceRailSettings', onClick: () => c.openSettings('account') } }, 'Settings', 'Settings'),
        navItem({ props: { id: 'workspaceRailOrganization', onClick: () => c.openSettings('organization') } }, 'Building2', 'Organization'),
        navItem({ props: { id: 'workspaceRailSignOut', onClick: () => c.signOut() } }, 'LogOut', 'Sign out')),
      h('div', { class: 'df-spacer' }),
      h('button', { type: 'button', id: 'workspaceProfileMini', class: 'df-nav-item df-profile-mini', 'aria-label': `Open profile for ${profile.name}`, onClick: () => c.openSettings('account') },
        avatar(profile.name, { size: 28 }), twoLine(profile.name, profile.role || 'Product Designer')));
  };

  const renderMain = () => {
    cleanup.forEach(fn => fn()); cleanup = [];
    const r = route();
    const status = statusLine('workspace');
    cleanup.push(status._off);
    const view = r.view === 'project-detail' && r.projectId ? projectDetailView(self.controller, r.projectId, state, status, renderMain)
      : r.view === 'project-settings' && r.projectId ? projectSettingsView(self.controller, r.projectId, r.tab ?? 'general', cleanup)
        : r.view === 'recent-files' ? recentFilesView(self.controller, status)
          : projectsView(self.controller, state, status, renderMain);
    replaceChildren(main, view);
  };

  // Search typing must not rebuild the rail (focus would be lost).
  const renderProjectsOnly = () => { if (route().view === 'projects') renderMain(); };
  self.render = () => { renderRail(); renderMain(); };
  const offs = [
    subscribeTopic(`value:${WORKSPACE_ROUTE_KEY}`, () => { inlineStatuses.clear(); renderRail(); renderMain(); main.scrollTo?.({ top: 0 }); }),
    subscribeTopic(`value:${SEARCH_KEY}`, renderProjectsOnly),
    subscribeTopics(['projects', 'profile'], () => self.render())
  ];
  self.render();
  self.unmount = () => { offs.forEach(o => o()); cleanup.forEach(fn => fn()); el.remove(); screen = null; };
  screen = self;
  return self;
}

function projectsView(controller, state, status, rerender) {
  const projects = controller.getProjects();
  const search = String(getShellValue(SEARCH_KEY) ?? '').trim().toLowerCase();
  const visible = sortBy(projects.filter(p => p.name.toLowerCase().includes(search)), state.sort);
  const activeId = controller.getActiveProjectId();
  const newProject = () => controller.setDialog({ kind: 'new-project' });
  return h('div', { id: 'workspaceProjectsView' },
    pageHeader({
      crumbs: [crumbText('Workspace'), crumbText('Projects')],
      title: 'Your projects',
      description: 'Pick up where you left off or start a new project.',
      actions: [
        button('Settings', { id: 'workspaceSettingsButton', iconName: 'Settings', onClick: () => controller.openSettings('account') }),
        avatar(controller.getProfile().name, { id: 'workspaceProfileButton', onClick: () => controller.openSettings('account') }),
        button('New project', { id: 'workspaceNewProject', variant: 'primary', iconName: 'Plus', onClick: newProject })
      ]
    }),
    status,
    toolbar('Recent projects', `${plural(projects.length, 'local project')}`, 'workspaceProjectSubheading',
      sortSelect('workspaceProjectSort', state.sort, v => { state.sort = v; rerender(); })),
    visible.length
      ? grid('workspaceProjectGrid', visible.map((project, index) => fileCard({
        index,
        name: `${project.name}${project.id === activeId ? ' · Active' : ''}`,
        meta: editedAgo(project.updatedAt),
        pill: plural(project.fileCount || 0, 'file'),
        thumb: controller.thumbnailUrl(controller.getDesignFiles(project.id)[0]),
        openLabel: `Open ${project.name}`,
        dataAttr: { 'data-open-project': project.id },
        onOpen: e => attempt(() => (e.metaKey || e.ctrlKey) ? controller.openProjectInEditor(project.id) : controller.navigate({ view: 'project-detail', projectId: project.id })),
        actions: [
          button('Settings', { size: 'sm', variant: 'ghost', iconName: 'Settings', 'data-open-project-settings': project.id, onClick: () => controller.navigate({ view: 'project-settings', projectId: project.id, tab: 'general' }) }),
          button('Open in editor', { size: 'sm', variant: 'ghost', iconName: 'ArrowRight', onClick: () => attempt(() => controller.openProjectInEditor(project.id)) })
        ]
      })))
      : emptyState('workspaceEmptyState', 'LayoutDashboard', 'No projects found', 'Create a project or try a different search.',
        button('Create a project', { id: 'workspaceEmptyCreate', variant: 'primary', onClick: newProject })));
}

function projectDetailView(controller, projectId, state, status, rerender) {
  const project = controller.getProject(projectId);
  if (!project) return h('div');
  const all = controller.getDesignFiles(projectId);
  const activeFileId = controller.getActiveFileId();
  const newFile = () => controller.setDialog({ kind: 'new-file', projectId });
  const gridHost = h('div');
  const count = h('small', { id: 'workspaceProjectFilesCount', class: 'df-muted' });
  const drawFiles = () => {
    const list = sortBy(all.filter(f => f.name.toLowerCase().includes(state.fileSearch.trim().toLowerCase())), state.fileSort);
    count.textContent = plural(list.length, 'design file');
    replaceChildren(gridHost, list.length
      ? grid('workspaceFileGrid', list.map((file, index) => fileCard({
        index,
        name: `${file.name}${file.id === activeFileId ? ' · Open' : ''}`,
        meta: editedAgo(file.updatedAt),
        thumb: controller.thumbnailUrl(file),
        openLabel: `Open ${file.name}`,
        dataAttr: { 'data-open-file': file.id },
        onOpen: () => attempt(() => controller.openFile(file.id)),
        actions: [
          button('Open in editor', { size: 'sm', variant: 'ghost', iconName: 'PenTool', onClick: () => attempt(() => controller.openFile(file.id)) }),
          button('Delete', { size: 'sm', variant: 'ghost-danger', iconName: 'Trash2', 'data-delete-file': file.id, onClick: () => void controller.deleteFile(file.id) })
        ]
      })))
      : emptyState('workspaceFileEmptyState', 'LayoutTemplate', state.fileSearch ? 'No matching design files' : 'No design files yet', 'Create a design file in this project to start designing.',
        button('Create design file', { id: 'btnProjectEmptyCreateFile', variant: 'primary', onClick: newFile })));
  };
  drawFiles();
  return h('div', { id: 'workspaceProjectDetailView' },
    pageHeader({
      crumbs: [crumbLink('Projects', () => controller.navigate({ view: 'projects', projectId: null }), 'breadcrumbBackToProjects'), crumbText(project.name, 'projectDetailBreadcrumbTitle')],
      title: project.name,
      titleId: 'projectDetailTitle',
      description: project.description || 'Organize and edit design files for this project.',
      actions: [
        button('Project settings', { id: 'btnOpenProjectSettings', iconName: 'Settings', onClick: () => controller.navigate({ view: 'project-settings', projectId, tab: 'general' }) }),
        button('New design file', { id: 'btnProjectNewFile', variant: 'primary', iconName: 'Plus', onClick: newFile })
      ]
    }),
    status,
    h('div', { class: 'df-toolbar' },
      h('div', {}, h('h2', { class: 'df-h4' }, 'Design files'), count),
      h('div', { class: 'df-row' },
        searchField('workspaceFileSearch', 'Search files in project', state.fileSearch, v => { state.fileSearch = v; drawFiles(); }),
        sortSelect('workspaceFileSort', state.fileSort, v => { state.fileSort = v; drawFiles(); }))),
    gridHost);
}

function recentFilesView(controller, status) {
  const recent = controller.getRecentFiles(24);
  return h('div', { id: 'workspaceRecentFilesView' },
    pageHeader({ crumbs: [crumbText('Workspace'), crumbText('Recently opened')], title: 'Recently opened', description: 'Design files you worked on recently across all projects.' }),
    status,
    recent.length
      ? grid('workspaceRecentFilesGrid', recent.map((file, index) => fileCard({
        index,
        name: file.name,
        meta: editedAgo(file.updatedAt),
        pill: file.projectName ? `in ${file.projectName}` : null,
        thumb: controller.thumbnailUrl(file),
        openLabel: `Open ${file.name}`,
        dataAttr: { 'data-open-file': file.id },
        onOpen: () => attempt(() => controller.openFile(file.id)),
        actions: button('Open in editor', { size: 'sm', variant: 'ghost', iconName: 'ArrowRight', onClick: () => attempt(() => controller.openFile(file.id)) })
      })))
      : emptyState('workspaceRecentEmptyState', 'Clock3', 'No recently opened files', 'Open a design file from any project to see it listed here.'));
}

// --------------------------------------------------------- project settings

/** Inline form status; survives the re-render a save causes, cleared when the route changes. */
const inlineStatuses = new Map();
function inlineStatus(id) {
  const el = h('small', { id, role: 'status', class: 'df-inline-status' });
  el.set = (kind, text) => {
    inlineStatuses.set(id, { kind, text });
    // The action may have re-rendered the view already: update whichever copy is live.
    for (const node of new Set([el, document.getElementById(id)].filter(Boolean))) {
      node.textContent = text || '';
      node.className = `df-inline-status ${kind === 'error' ? 'is-error' : 'is-success'}`;
    }
  };
  const kept = inlineStatuses.get(id);
  if (kept) { el.textContent = kept.text || ''; el.className = `df-inline-status ${kept.kind === 'error' ? 'is-error' : 'is-success'}`; }
  return el;
}

function projectSettingsView(controller, projectId, tab) {
  const project = controller.getProject(projectId);
  if (!project) return h('div');
  const toDetail = () => controller.navigate({ view: 'project-detail', projectId });
  const tabBar = tabs([
    { id: 'general', label: 'General' },
    { id: 'members', label: 'Members & access' }
  ], { value: tab, label: 'Project settings', onChange: value => controller.navigate({ view: 'project-settings', projectId, tab: value }) });
  tabBar.el.querySelectorAll('[role="tab"]').forEach((b, i) => { b.dataset.projSettingsTab = i ? 'members' : 'general'; });
  return h('div', { id: 'workspaceProjectSettingsView' },
    pageHeader({
      crumbs: [
        crumbLink('Projects', () => controller.navigate({ view: 'projects', projectId: null }), 'breadcrumbSettingsToProjects'),
        crumbLink(project.name, toDetail, 'breadcrumbSettingsToProjectName'),
        crumbText('Settings')
      ],
      title: `Settings · ${project.name}`,
      titleId: 'projectSettingsHeaderTitle',
      description: 'Manage project details and members with access to this project.',
      actions: button('Back to project', { id: 'btnBackToProjectFromSettings', iconName: 'ArrowLeft', onClick: toDetail })
    }),
    tabBar.el,
    tab === 'members' ? projectMembers(controller, project) : projectGeneral(controller, project));
}

function projectGeneral(controller, project) {
  const name = textInput({ id: 'inputProjectSettingsName', value: project.name, required: true, maxlength: 100 });
  const desc = textInput({ id: 'inputProjectSettingsDesc', value: project.description ?? '', multiline: true, rows: 3, placeholder: 'What is this project about?', maxlength: 300 });
  const msg = inlineStatus('projectGeneralStatusMsg');
  const save = (event) => {
    event.preventDefault();
    if (!name.value.trim()) { msg.set('error', 'Project name cannot be empty.'); return; }
    try {
      controller.updateProject(project.id, { name: name.value.trim(), description: desc.value.trim() });
      msg.set('success', 'Changes saved successfully.');
    } catch (error) { msg.set('error', error.message); }
  };
  return h('div', {},
    section('General settings', 'Update the name and description of this project.',
      h('form', { id: 'formProjectGeneralSettings', class: 'df-form', onSubmit: save },
        field('Project name', name), field('Description (optional)', desc),
        h('div', { class: 'df-row' }, button('Save changes', { id: 'btnSaveProjectGeneral', type: 'submit', variant: 'primary' }), msg))),
    section(h('span', { class: 'df-danger-text' }, 'Danger zone'), 'Permanently remove this project. A project containing design files cannot be deleted until its files are moved or removed.',
      button('Delete this project', { id: 'btnDeleteProject', variant: 'danger', iconName: 'Trash2', onClick: () => void controller.deleteProject(project.id) })));
}

function projectMembers(controller, project) {
  const eligible = controller.getEligibleMembers();
  const members = project.members ?? [];
  const msg = inlineStatus('projectMemberStatusMsg');
  const run = (fn, ok) => { try { fn(); msg.set('success', ok); } catch (error) { msg.set('error', error.message); } };
  const userSel = select([{ value: '', label: 'Select an eligible member…' }, ...eligible.map(m => ({ value: m.userId, label: `${m.name} (${m.title})` }))], { id: 'selectAddProjectMember', 'aria-label': 'Member' });
  const roleSel = select(ROLES, { id: 'selectAddProjectRole', value: 'Designer', 'aria-label': 'Role' });
  const add = () => {
    const member = eligible.find(m => m.userId === userSel.value);
    if (!member) { msg.set('error', 'Select an organization member to add.'); return; }
    const role = roleSel.value;
    run(() => { controller.addMember(project.id, member, role); userSel.value = ''; }, `Added "${member.name}" as ${role}.`);
  };
  const rows = members.map(m => h('tr', {},
    h('td', {}, h('div', { class: 'df-row' }, avatar(m.name, { size: 28 }), twoLine(m.name, m.email || 'No email'))),
    h('td', {}, select(ROLES, { value: m.role, 'aria-label': `Role for ${m.name}`, 'data-member-user-id': m.userId, onChange: e => run(() => controller.setMemberRole(project.id, m.userId, e.target.value), 'Role updated.') })),
    h('td', {}, h('small', { class: 'df-muted' }, m.addedAt ? new Date(m.addedAt).toLocaleDateString() : 'Recently')),
    h('td', { class: 'df-align-right' }, button('Remove', {
      size: 'sm', variant: 'ghost-danger', 'data-remove-member': m.userId,
      onClick: () => void controller.removeMember(project.id, m.userId)
        .then(done => done && msg.set('success', `Removed "${m.name}" from project.`))
        .catch(error => msg.set('error', error.message))
    }))));
  return section('Members & access', 'People with access to this project and its design files. Global organization membership remains separate and unaffected.',
    h('div', { class: 'df-row df-wrap' }, userSel, roleSel, button('Add to project', { id: 'btnAddProjectMember', variant: 'primary', iconName: 'Plus', onClick: add }), msg),
    h('table', { class: 'df-table', 'aria-label': 'Project members' },
      h('thead', {}, h('tr', {}, ['Member', 'Project role', 'Added', 'Action'].map((t, i) => h('th', { class: i === 3 ? 'df-align-right' : null }, t)))),
      h('tbody', { id: 'projectMembersTableBody' }, rows.length ? rows : h('tr', {}, h('td', { colspan: 4, class: 'df-muted' }, 'No members yet.')))));
}

// ------------------------------------------------------------------ dialogs

/** Render the workspace dialogs whenever 'workspace.dialog' changes. Returns an unsubscribe. */
export function mountWorkspaceDialogs(controller) {
  let current = null;
  const show = (dialog) => {
    const prev = current; current = null;
    prev?.close('replaced');
    if (!dialog) return;
    const onClose = (reason) => { if (reason !== 'replaced' && reason !== 'external') { current = null; controller.setDialog(null); } };
    current = dialog.kind === 'new-project' ? newProjectDialog(controller, onClose)
      : dialog.kind === 'new-file' ? newFileDialog(controller, dialog.projectId, onClose)
        : dialog.kind === 'file-switcher' ? fileSwitcher(controller, onClose)
          : null;
  };
  const off = subscribeTopic(`value:${WORKSPACE_DIALOG_KEY}`, () => {
    const dialog = getShellValue(WORKSPACE_DIALOG_KEY) ?? null;
    if (!dialog) { const prev = current; current = null; prev?.close('external'); return; }
    show(dialog);
  });
  show(getShellValue(WORKSPACE_DIALOG_KEY) ?? null);
  return off;
}

function nameDialog({ id, formId, title, description, inputId, label, placeholder, cancelId, submitLabel, extra = null, onSubmit, onClose }) {
  const input = textInput({ id: inputId, required: true, placeholder, maxlength: 100, autofocus: true });
  const nameField = field(label, input);
  const setError = (text) => {
    nameField.classList.toggle('has-error', Boolean(text));
    nameField.querySelector('.df-field-error')?.remove();
    if (text) nameField.appendChild(h('div', { class: 'df-field-error', role: 'alert' }, text));
  };
  input.addEventListener('input', () => setError(null));
  let handle = null;
  handle = openDialog({
    id, title, size: 'sm', onClose,
    onSubmit: () => { try { onSubmit(input.value.trim(), setError, extra); } catch (e) { setError(e.message); } },
    body: [h('p', { class: 'df-dialog-message' }, description), nameField, extra?.el],
    actions: [button('Cancel', { id: cancelId, variant: 'ghost', onClick: () => handle.close() }), button(submitLabel, { type: 'submit', variant: 'primary' })]
  });
  handle.el.id = formId; // the form element carries the form id, like the React dialog's paper
  handle.el.closest('.df-backdrop')?.setAttribute('id', id);
  return handle;
}

function newProjectDialog(controller, onClose) {
  const desc = textInput({ id: 'workspaceNewProjectDesc', multiline: true, rows: 2, placeholder: 'Brief project summary', maxlength: 300 });
  return nameDialog({
    id: 'workspaceNewProjectModal', formId: 'workspaceNewProjectForm', title: 'New project',
    description: 'A project holds design files. It is saved in this browser.',
    inputId: 'workspaceNewProjectName', label: 'Project name', placeholder: 'e.g. Mobile app concept',
    cancelId: 'workspaceNewProjectCancel', submitLabel: 'Create project',
    extra: { el: field('Description (optional)', desc) },
    onSubmit: (name, setError) => {
      if (!name) { setError('Give the project a name.'); return; }
      controller.createProject(name, desc.value.trim());
    },
    onClose
  });
}

function newFileDialog(controller, projectId, onClose) {
  const project = projectId ? controller.getProject(projectId) : null;
  return nameDialog({
    id: 'workspaceNewFileModal', formId: 'workspaceNewFileForm', title: 'New design file',
    description: h('span', {}, 'Creates a file in ', h('strong', { id: 'newFileProjectNameLabel' }, project?.name || 'this project'), ' and opens it in the editor.'),
    inputId: 'workspaceNewFileName', label: 'File name', placeholder: 'e.g. Overview Dashboard',
    cancelId: 'workspaceNewFileCancel', submitLabel: 'Create file',
    onSubmit: (name, setError) => {
      if (!name) { setError('Give the design file a name.'); return; }
      if (!projectId) { setError('Choose a project first.'); return; }
      controller.createFile(projectId, name);
    },
    onClose
  });
}

function fileSwitcher(controller, onClose) {
  let active = 0;
  let files = [];
  const list = h('div', { id: 'quickFileSwitcherList', class: 'df-switcher-list', role: 'listbox', 'aria-label': 'Design files' });
  const input = h('input', {
    id: 'quickFileSwitcherInput', class: 'df-input df-input-bare', autofocus: true, placeholder: 'Search design files or projects…',
    'aria-label': 'Search design files', 'aria-controls': 'quickFileSwitcherList',
    onInput: () => { active = 0; draw(); },
    onKeydown: (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(files.length - 1, active + 1); draw(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); draw(); }
      if (e.key === 'Enter' && files[active]) { e.preventDefault(); open(files[active].id); }
    }
  });
  let handle = null;
  const open = (id) => {
    try { controller.openFile(id); handle.close(); } catch (error) { input.value = ''; draw(); console.error(error); }
  };
  function draw() {
    const q = input.value.trim().toLowerCase();
    const recent = controller.getRecentFiles(25);
    files = q ? recent.filter(f => f.name.toLowerCase().includes(q) || (f.projectName ?? '').toLowerCase().includes(q)) : recent;
    replaceChildren(list, files.length ? files.map((file, index) => h('button', {
      type: 'button', role: 'option', 'aria-selected': index === active ? 'true' : 'false', class: ['df-switcher-item', index === active ? 'is-active' : ''],
      'data-switch-file': file.id, onMouseenter: () => { if (active !== index) { active = index; list.querySelectorAll('.df-switcher-item').forEach((b, i) => { b.classList.toggle('is-active', i === index); b.setAttribute('aria-selected', i === index ? 'true' : 'false'); }); } },
      onClick: () => open(file.id)
    }, icon('LayoutTemplate'), h('strong', { class: 'df-ellipsis' }, file.name), file.projectName ? chip(`in ${file.projectName}`, 'outline') : null))
      : h('p', { class: 'df-muted df-center' }, 'No matching design files found.'));
  }
  draw();
  handle = openDialog({
    id: 'workspaceFileSwitcherModal', title: 'Switch design file', size: 'md', className: 'df-switcher', onClose,
    body: [h('div', { class: 'df-search' }, icon('Search', { size: 18 }), input), list, h('small', { class: 'df-muted df-switcher-hint' }, '↑↓ to move · Enter to open · Esc to close')]
  });
  handle.el.closest('.df-backdrop')?.classList.add('df-backdrop-top');
  return handle;
}
