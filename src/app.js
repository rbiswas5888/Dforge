/**
 * DesignForge AI - Main Application Controller
 * Orchestrates Document, Commands, Renderer, Inspector, AI Assistant,
 * Markdown Parser, Prototype Simulator & Deterministic React Compiler.
 */

import {
  createInitialDocument,
  createDesignFileDocument,
  findCoverFrame,
  createNode,
  createPage,
  generateId,
  addPageToDoc,
  duplicatePageInDoc,
  deletePageFromDoc,
  renamePageInDoc,
} from './engine/document.js';
import { CommandEngine } from './engine/commands.js';
import { CanvasRenderer } from './engine/renderer.js';
import { ShortcutRegistry } from './engine/shortcuts.js';
import { AIEngine } from './engine/ai.js';
import { HOSTED_PROVIDERS, ROUTING_MODES, getHostedProvider, isHostedProvider, modelOptionsFor, pickVendorModel } from './ai/provider_catalog.js';
import { buildDesignSystemContext, describeDesignSystemSelection, instantiateComponent, formatDesignSystemBrief } from './ai/design_system_context.js';
import { mountTokenMeter, costLine, addToTotal, totalText, openTokenCalculator } from './ui/kit/ai_cost.js';
import { ReactCompiler } from './engine/compiler.js';
import { PrototypeEngine } from './engine/prototype.js';
import { installDrawingTools } from './engine/drawing_tools.js';
import { usesConstraints, constrainedChildTransforms } from './engine/constraints.js';
import { indexNodes, linkCopy } from './engine/components.js';
import { hitConnectionHandle, connectionTargetAt, connectInteractions, connectionEndAt, retargetInteraction } from './engine/prototype/connections.js';
import { StorageEngine } from './engine/storage.js';
import { computeWorldBounds, findSnapGuides } from './engine/layout.js';
import { buildImagePdf, buildSvgExport, collectPdfTextRuns, createStoredZip } from './engine/exporters.js';
import { createSpecNode, specTitle, specCardHeight } from './engine/specs.js';
import { buildSvgComponentFiles } from './engine/svg_jsx_export.js';
import { DesignSystemLinter } from './engine/linter.js';
import { InspectCodeGenerator } from './engine/inspect_generator.js';
import { CommandPaletteEngine } from './engine/palette.js';
import {
  LearningManager,
  ONBOARDING_TOUR_STEPS,
  PRACTICE_EXERCISES,
  YOUTUBE_TUTORIALS,
  OFFICIAL_DOCS
} from './engine/learning.js';
import {
  McpClientManager,
  DesignMcpServer,
  FileSystemMcpServer,
  DocumentationMcpServer,
  GitHandoffMcpServer,
  McpWorkflowOrchestrator,
  McpHubController,
  globalSecurityManager,
  globalAuditLogger
} from './mcp/index.js';
import { ImportManager, fetchFigmaFile } from './engine/importer/index.js';
import {
  DesignSystemRegistry,
  AITokenWizard,
  ResponsiveTokenEngine,
  ComponentVariableExtractor,
  ComponentVariableManager,
  DesignSourceImporter,
  DesignSystemUIController
} from './engine/design_system/index.js';
import { generateQRCodeSVG } from './editor-core/qr-code.js';
import { ColorPickerPopover } from './editor-core/color-picker.js';
import { collectDocumentColors } from './editor-core/document-colors.js';
import { WorkspaceStore } from './engine/workspace_store.js';
import { FolderSync, folderSyncLabel } from './engine/folder_sync.js';
import { AuthService, DEMO_ACCOUNTS } from './engine/auth_service.js';
import {
  mountAppIcons, themeEngine, unmountIslandIn, openThemeMenu, notifyUI, mountSettingsScreen, setSettingsStatus,
  mountWorkspaceScreen, setWorkspaceRoute, setWorkspaceDialog, mountShellOverlays, confirmDialog, alertDialog, promptDialog, choiceDialog, setEditorDialog, getEditorDialog, showToast as showToastIsland,
  mountAppMenuBar, setContextMenu, setMainMenuOpen, mountInspector, refreshInspector
} from './ui/ui_bridge.js';
import { installCommentThreads } from './ui/comment_threads.js';
import { installAccessibility } from './ui/a11y.js';
import { installVersionHistory } from './ui/version_history_panel.js';
import { installStandoutFeatures } from './ui/standout_features.js';
import { installStartPanel } from './ui/start_panel.js';
import { installUi3Shell } from './ui/ui3_shell.js';
import { installAgentReviewPanel } from './ui/agent_review_panel.js';
import { installHelpCenter } from './ui/help_center.js';
import { installPowerFeatures } from './ui/power_features.js';
import { installAiAgentWorkflows } from './ui/ai_agent_workflows.js';
import { createInspectorController, installInspectorSections } from './ui/inspector_controller.js';
import { SPRING_PRESETS, springEasing, normalizeSpring } from './engine/prototype/spring_easing.js';
import { FontManager, defaultFontManager } from './editor-core/font-manager.js';
import { FontLoader } from './editor-core/font-loader.js';
import { RulerGuideMeasurementEngine } from './editor-core/ruler-guide-engine.js';
import { CollabClient, sharedSessionFromHash } from './collab/client/collab_client.js';
import {
  ensurePrototypingExtension,
  PrototypeValidator,
  DynamicPreviewController,
  PrototypeTestRunner,
  PrototypeAICopilot,
  PrototypeReactTsCompiler,
  LOGIC_NODE_CATALOGUE,
  validateWorkflowGraph,
  LogicInterpreter,
  FreeflowManager
} from './engine/prototyping/index.js';

// Curved-arrow cursor shown just outside a selected layer's corners (rotate).
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M6 15a7 7 0 1 1 7 6" fill="none" stroke="white" stroke-width="4" stroke-linecap="round"/><path d="M6 15a7 7 0 1 1 7 6" fill="none" stroke="black" stroke-width="1.6" stroke-linecap="round"/><path d="M2.5 12.5 6 16.5l3.5-4" fill="none" stroke="black" stroke-width="1.6" stroke-linejoin="round"/></svg>')}") 12 12, crosshair`;

export class DesignForgeApp {
  constructor() {
    this.storage = new StorageEngine();
    const savedDoc = this.storage.loadAutosave();
    this.doc = savedDoc || createInitialDocument('Untitled Experience');
    this.workspaceStore = new WorkspaceStore();
    this.auth = new AuthService(this.workspaceStore);
    this.storage.setWorkspaceStore(this.workspaceStore);
    // Also save design files to the server's folder (DF_DESIGN_FILES_DIR), when it has one.
    this.folderSync = new FolderSync(this.workspaceStore, { isOpen: (id) => id === this.workspaceStore.getActiveFileId() });
    try {
      this.workspaceStore.ensureActiveProject(this.doc);
      if (!this.workspaceStore.getActiveProfile()) {
        this.workspaceStore.saveProfile({ name: 'DesignForge Designer', role: 'Product Designer' });
      }
    } catch (error) {
      this.workspaceInitializationError = error;
      console.warn('Workspace initialization warning:', error);
    }

    this.engine = new CommandEngine(this.doc);
    this.importer = new ImportManager(this);
    this.mcpSecurity = globalSecurityManager;
    this.mcpAudit = globalAuditLogger;
    this.mcpClientManager = new McpClientManager({ security: this.mcpSecurity, audit: this.mcpAudit });
    this.mcpOrchestrator = new McpWorkflowOrchestrator(this.mcpClientManager);
    this.ai = new AIEngine(this.engine, this.mcpClientManager);
    this.prototype = new PrototypeEngine(this.doc);
    this.dynamicPreview = new DynamicPreviewController();
    this.freeflow = new FreeflowManager(this.doc, this.engine);
    this.selectedWorkflowId = null;
    this.protoSubmode = 'visual';
    this.linter = new DesignSystemLinter(this.engine);
    this.inspectGen = new InspectCodeGenerator(this.doc);
    this.palette = new CommandPaletteEngine(this);
    this.learning = new LearningManager();
    this.mcpHub = new McpHubController(this, this.mcpClientManager, this.mcpOrchestrator, this.mcpSecurity, this.mcpAudit);

    // Unified Design System Subsystem (Master Prompt Section 2-18)
    this.dsRegistry = new DesignSystemRegistry(this.doc, this.storage, this.engine);
    this.aiTokenWizard = new AITokenWizard(this.dsRegistry);
    this.responsiveTokenEngine = new ResponsiveTokenEngine(this.dsRegistry);
    this.compVarExtractor = new ComponentVariableExtractor(this.dsRegistry, this.engine);
    this.compVarManager = new ComponentVariableManager(this.dsRegistry, this.engine);
    this.dsImporter = new DesignSourceImporter(this.dsRegistry);
    this.dsUi = new DesignSystemUIController(this);
    this.fontManager = defaultFontManager;
    this.fontLoader = new FontLoader();
    this.ai.setRegistry(this.dsRegistry);
    if (typeof window !== 'undefined') {
      window.designForgeApp = this;
      this.startFolderSync();
    }

    // In-Editor Multi-Document Tabs (Part 2: §5, §8, §9)
    const initialDocId = this.doc.id || 'doc_' + Date.now();
    this.openDocumentTabs = [{
      id: initialDocId,
      name: this.doc.name || 'Untitled Document',
      doc: this.doc,
      engine: this.engine,
      zoom: 1,
      pan: { x: 0, y: 0 },
      isDirty: false
    }];
    this.activeDocumentTabId = initialDocId;
    this.pendingTabCloseId = null;

    // Active tool state
    this.currentTool = 'select'; // 'select' | 'hand' | 'frame' | 'rectangle' | 'ellipse' | 'line' | 'text' | 'comment' | 'scale' | 'pen' | 'section' | 'slice'
    this.isHandMode = false;
    this.isDevMode = false;
    this.isVectorEditMode = false;
    this.uiHidden = false;

    // Interaction states & Inspector modes
    this.rightTabMode = 'design'; // 'design' | 'prototype' | 'inspect' | 'export' | 'ai'
    this.inspectLang = 'css';
    this.aspectRatioLocked = false;
    this.showIndependentRadius = false;
    this.showIndependentPadding = false;
    this.dragState = null;
    this.pendingAiPlan = null;
    this.aiInputMode = 'prompt'; // 'prompt' | 'markdown'
    this.layerSearchQuery = '';
    this.collapsedNodeIds = new Set();
    this.lastSelectedLayerId = null;
    this.editingLayerId = null;
    this.draggedLayerId = null;
    this.showRulers = true;
    this.showGrid = true;

    // DOM references
    this.canvas = document.getElementById('canvas2d');
    this.renderer = new CanvasRenderer(this.canvas, this.engine);
    this.rulerEngine = new RulerGuideMeasurementEngine(this);
    this.renderer.rulerEngine = this.rulerEngine;
    this.collabClient = new CollabClient(this);
    this.renderer.collabClient = this.collabClient;
    this.colorPicker = new ColorPickerPopover();
    installDrawingTools(this);
    installCommentThreads(this);
    installAccessibility();
    installVersionHistory(this);
    this.shortcuts = new ShortcutRegistry(this);
    installInspectorSections(this);
    installStandoutFeatures(this);
    installPowerFeatures(this);
    installAiAgentWorkflows(this);
    installStartPanel(this);

    mountAppIcons(document.body);
    this.initUI();
    this.initWorkspaceExperience();
    this.initDocumentTabs();
    this.initMenus();
    this.initRightSidebar();
    this.initEditorDialogs();
    this.initAssetsAndPages();
    this.initImageDropAndPaste();
    this.bindCanvasEvents();
    this.bindEngineEvents();
    this.initMcpServers();
    installUi3Shell(this);
    installAgentReviewPanel(this);
    installHelpCenter(this);

    // Initial render
    this.updateLayersTree();
    this.updatePagesList();
    this.updateInspector();
    this.updateAiContext();
    this.renderer.render();

    if (this.workspaceInitializationError) {
      this.showToast(`Workspace setup could not be saved locally: ${this.workspaceInitializationError.message}`, 'error');
    }
    console.log('DesignForge AI initialized successfully.');
  }

  initWorkspaceExperience() {
    const showProjects = () => this.showWorkspaceView('projects');
    const showAccount = () => this.openWorkspaceSettings('account');
    document.getElementById('brandLogoBtn')?.addEventListener('click', showProjects);
    document.getElementById('brandLogoBtn')?.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        showProjects();
      }
    });
    document.getElementById('btnWorkspaceDashboard')?.addEventListener('click', showProjects);
    document.getElementById('btnOpenWorkspaceSettings')?.addEventListener('click', showAccount);
    document.getElementById('btnWorkspaceProfile')?.addEventListener('click', showAccount);
    // Workspace home, settings and their dialogs are the UI kit (src/ui/kit); the
    // overlays (new project / file, file switcher, confirm dialogs) are app-wide.
    mountShellOverlays({ workspace: this.workspaceController(), editor: this.editorDialogController(), menus: this.menuController(), mainMenuAnchorId: 'ui3MainMenuBtn' });

    // Topbar project breadcrumb & quick file switcher
    document.getElementById('btnTopbarProjectCrumb')?.addEventListener('click', () => this.openActiveProjectInWorkspace());
    document.getElementById('btnQuickFileSwitcher')?.addEventListener('click', () => this.openQuickFileSwitcher());
    window.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        this.openQuickFileSwitcher();
      }
    });

    this.selectedProjectId = this.workspaceStore.getActiveProjectId();
    this.updateTopbarProjectCrumb();

    // Persist active view on window unload so re-opening respects previous session
    window.addEventListener('beforeunload', () => {
      try {
        const viewToSave = this.workspaceShellView === 'editor' ? 'editor' : 'workspace';
        this.workspaceStore.setLastActiveView(viewToSave);
      } catch {
        // ignore
      }
    });

    // Initialize responsive authentication experience
    this.initAuthExperience();

    // Landing navigation rule:
    // If not authenticated, always show Login.
    // If authenticated, user always lands on workspace unless they closed the app while design file was open.
    if (!this.auth.isAuthenticated()) {
      this.showAuthView();
    } else {
      const lastActiveView = this.workspaceStore.getLastActiveView();
      if (lastActiveView === 'editor') {
        this.showWorkspaceView('editor');
      } else {
        this.showWorkspaceView('projects');
      }
    }
  }

  workspaceEscape(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[character]);
  }

  showAuthView() {
    this.workspaceShellView = 'auth';
    const authScreen = document.getElementById('authScreen');
    const wsDashboard = document.getElementById('workspaceDashboard');
    const wsSettings = document.getElementById('workspaceSettings');
    if (authScreen) authScreen.hidden = false;
    if (wsDashboard) wsDashboard.hidden = true;
    if (wsSettings) wsSettings.hidden = true;
    mountAppIcons(authScreen || document.body);
  }

  initAuthExperience() {
    // Quick demo account fills
    document.getElementById('btnFillDemoLead')?.addEventListener('click', () => {
      const emailInput = document.getElementById('authEmailInput');
      const passInput = document.getElementById('authPasswordInput');
      if (emailInput) {
        emailInput.value = 'designer@designforge.ai';
        emailInput.classList.remove('has-error');
      }
      if (passInput) {
        passInput.value = 'DesignForge2026!';
        passInput.classList.remove('has-error');
      }
      this.clearAuthErrors();
    });

    document.getElementById('btnFillDemoAlex')?.addEventListener('click', () => {
      const emailInput = document.getElementById('authEmailInput');
      const passInput = document.getElementById('authPasswordInput');
      if (emailInput) {
        emailInput.value = 'alex@designforge.ai';
        emailInput.classList.remove('has-error');
      }
      if (passInput) {
        passInput.value = 'DesignForge2026!';
        passInput.classList.remove('has-error');
      }
      this.clearAuthErrors();
    });

    // Password visibility toggle
    document.getElementById('btnToggleAuthPassword')?.addEventListener('click', () => {
      const passInput = document.getElementById('authPasswordInput');
      const icon = document.getElementById('passwordEyeIcon');
      if (!passInput) return;
      const isPassword = passInput.type === 'password';
      passInput.type = isPassword ? 'text' : 'password';
      if (icon) {
        icon.setAttribute('data-icon', isPassword ? 'EyeOff' : 'Eye');
        mountAppIcons(icon.parentElement);
      }
      const btn = document.getElementById('btnToggleAuthPassword');
      if (btn) btn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
    });

    // Form submit
    document.getElementById('authLoginForm')?.addEventListener('submit', async event => {
      event.preventDefault();
      await this.handleLoginSubmit();
    });

    // SSO buttons
    document.getElementById('btnSsoGoogle')?.addEventListener('click', () => this.handleSsoLogin('google'));
    document.getElementById('btnSsoGithub')?.addEventListener('click', () => this.handleSsoLogin('github'));
    document.getElementById('btnSsoSaml')?.addEventListener('click', () => this.handleSsoLogin('saml'));

    // Forgot password modal
    document.getElementById('btnOpenForgotPassword')?.addEventListener('click', () => {
      const modal = document.getElementById('authForgotModal');
      const emailInput = document.getElementById('authForgotEmail');
      const status = document.getElementById('authForgotStatus');
      const errorMsg = document.getElementById('authForgotEmailError');
      if (modal) modal.style.display = 'flex';
      if (emailInput) {
        emailInput.value = document.getElementById('authEmailInput')?.value || '';
        emailInput.focus();
      }
      if (status) status.style.display = 'none';
      if (errorMsg) errorMsg.textContent = '';
    });

    document.getElementById('btnCloseForgotModal')?.addEventListener('click', () => {
      const modal = document.getElementById('authForgotModal');
      if (modal) modal.style.display = 'none';
    });

    document.getElementById('authForgotForm')?.addEventListener('submit', async event => {
      event.preventDefault();
      const email = document.getElementById('authForgotEmail')?.value.trim();
      const status = document.getElementById('authForgotStatus');
      const errorMsg = document.getElementById('authForgotEmailError');
      if (!email) {
        if (errorMsg) errorMsg.textContent = 'Please enter your email.';
        return;
      }
      try {
        const res = await this.auth.requestPasswordReset(email);
        if (status) {
          status.className = 'auth-status-alert success';
          status.textContent = res.message;
          status.style.display = 'flex';
        }
        if (errorMsg) errorMsg.textContent = '';
      } catch (err) {
        if (errorMsg) errorMsg.textContent = err.message;
      }
    });

    // Sign out buttons
    document.getElementById('workspaceRailSignOut')?.addEventListener('click', () => this.handleSignOut());
    document.getElementById('btnSettingsSignOut')?.addEventListener('click', () => this.handleSignOut());
  }

  clearAuthErrors() {
    const emailErr = document.getElementById('authEmailError');
    const passErr = document.getElementById('authPasswordError');
    const statusAlert = document.getElementById('authStatusAlert');
    const emailInput = document.getElementById('authEmailInput');
    const passInput = document.getElementById('authPasswordInput');
    if (emailErr) emailErr.textContent = '';
    if (passErr) passErr.textContent = '';
    if (statusAlert) statusAlert.style.display = 'none';
    if (emailInput) emailInput.classList.remove('has-error');
    if (passInput) passInput.classList.remove('has-error');
  }

  async handleLoginSubmit() {
    this.clearAuthErrors();
    const emailInput = document.getElementById('authEmailInput');
    const passInput = document.getElementById('authPasswordInput');
    const rememberMeInput = document.getElementById('authRememberMe');
    const statusAlert = document.getElementById('authStatusAlert');
    const submitBtn = document.getElementById('btnSubmitAuthLogin');
    const submitText = document.getElementById('authSubmitText');

    const email = emailInput?.value.trim() || '';
    const password = passInput?.value || '';
    const rememberMe = Boolean(rememberMeInput?.checked);

    let hasError = false;
    if (!email) {
      const emailErr = document.getElementById('authEmailError');
      if (emailErr) emailErr.textContent = 'Email or username is required.';
      emailInput?.classList.add('has-error');
      hasError = true;
    } else if (!this.auth.validateEmail(email)) {
      const emailErr = document.getElementById('authEmailError');
      if (emailErr) emailErr.textContent = 'Please enter a valid email address.';
      emailInput?.classList.add('has-error');
      hasError = true;
    }

    if (!password) {
      const passErr = document.getElementById('authPasswordError');
      if (passErr) passErr.textContent = 'Password is required.';
      passInput?.classList.add('has-error');
      hasError = true;
    }

    if (hasError) return;

    if (submitBtn) submitBtn.disabled = true;
    if (submitText) submitText.textContent = 'Signing in...';

    try {
      const session = await this.auth.login(email, password, rememberMe);
      if (statusAlert) {
        statusAlert.className = 'auth-status-alert success';
        statusAlert.textContent = `Welcome back, ${session.user.name}!`;
        statusAlert.style.display = 'flex';
      }
      this.renderWorkspaceProfileSummary();
      this.showToast(`Signed in as ${session.user.name}`, 'success');

      // Hide auth screen and respect landing rule
      setTimeout(() => {
        const authScreen = document.getElementById('authScreen');
        if (authScreen) authScreen.hidden = true;
        const lastActiveView = this.workspaceStore.getLastActiveView();
        if (lastActiveView === 'editor') {
          this.showWorkspaceView('editor');
        } else {
          this.showWorkspaceView('projects');
        }
        if (submitBtn) submitBtn.disabled = false;
        if (submitText) submitText.textContent = 'Sign in';
      }, 300);
    } catch (err) {
      if (statusAlert) {
        statusAlert.className = 'auth-status-alert error';
        statusAlert.textContent = err.message;
        statusAlert.style.display = 'flex';
      }
      if (submitBtn) submitBtn.disabled = false;
      if (submitText) submitText.textContent = 'Sign in';
    }
  }

  async handleSsoLogin(provider) {
    const statusAlert = document.getElementById('authStatusAlert');
    try {
      const session = await this.auth.loginWithSso(provider);
      if (statusAlert) {
        statusAlert.className = 'auth-status-alert success';
        statusAlert.textContent = `Authenticated via ${session.user.name}!`;
        statusAlert.style.display = 'flex';
      }
      this.renderWorkspaceProfileSummary();
      this.showToast(`Signed in via SSO`, 'success');
      setTimeout(() => {
        const authScreen = document.getElementById('authScreen');
        if (authScreen) authScreen.hidden = true;
        this.showWorkspaceView('projects');
      }, 250);
    } catch (err) {
      if (statusAlert) {
        statusAlert.className = 'auth-status-alert error';
        statusAlert.textContent = err.message;
        statusAlert.style.display = 'flex';
      }
    }
  }

  handleSignOut() {
    this.auth.logout();
    document.getElementById('workspaceDashboard').hidden = true;
    document.getElementById('workspaceSettings').hidden = true;
    this.showAuthView();
    const statusAlert = document.getElementById('authStatusAlert');
    if (statusAlert) {
      statusAlert.className = 'auth-status-alert info';
      statusAlert.textContent = 'You have signed out of your workspace.';
      statusAlert.style.display = 'flex';
    }
    this.showToast('Signed out of DesignForge.', 'info');
  }

  showWorkspaceView(view) {
    if (!this.auth.isAuthenticated()) {
      this.showAuthView();
      return;
    }
    this.workspaceShellView = view;
    if (view !== 'editor') {
      this.closeCommentThread?.();
      this.toggleCommentsPanel?.(false);
    }
    const authScreen = document.getElementById('authScreen');
    if (authScreen) authScreen.hidden = true;
    document.getElementById('workspaceDashboard').hidden = view !== 'projects';
    document.getElementById('workspaceSettings').hidden = view !== 'settings';
    setWorkspaceDialog(null);

    // Persist last active view state:
    // If user is in 'editor', persist 'editor'.
    // If in workspace/projects or settings, persist 'workspace'.
    try {
      this.workspaceStore.setLastActiveView(view === 'editor' ? 'editor' : 'workspace');
    } catch {
      // ignore storage errors
    }

    if (view === 'editor') this.fitDocumentOnFirstView();

    if (view === 'projects') {
      if (!this.storage.flushAutosave(this.doc)) {
        this.showToast('The current document could not be fully saved before opening the dashboard.', 'error');
      }
      this.showWorkspaceSubView(this.workspaceSubView || 'projects');
    }
  }

  /** The open file's project in the workspace (or the projects list). */
  openActiveProjectInWorkspace() {
    const activeId = this.workspaceStore.getActiveProjectId();
    this.showWorkspaceView('projects');
    if (activeId && this.workspaceStore.getProject(activeId)) {
      this.selectedProjectId = activeId;
      this.showWorkspaceSubView('project-detail');
    }
  }

  /** Workspace home route: 'projects' | 'project-detail' | 'project-settings' | 'recent-files'. */
  showWorkspaceSubView(subView, { tab } = {}) {
    if ((subView === 'project-detail' || subView === 'project-settings') && !this.workspaceStore.getProject(this.selectedProjectId)) {
      subView = 'projects';
    }
    this.workspaceSubView = subView;
    this.workspaceProjectSettingsTab = tab || (subView === 'project-settings' ? this.workspaceProjectSettingsTab || 'general' : 'general');
    const host = document.getElementById('workspaceDashboard');
    if (host) mountWorkspaceScreen(host, this.workspaceController());
    setWorkspaceRoute({ view: subView, projectId: this.selectedProjectId || null, tab: this.workspaceProjectSettingsTab });
    notifyUI('projects');
  }

  openProjectDetail(projectId) {
    if (!projectId) {
      this.showWorkspaceSubView('projects');
      return;
    }
    this.selectedProjectId = projectId;
    this.workspaceStore.setActiveProjectId(projectId);
    this.showWorkspaceSubView('project-detail');
  }

  openProjectSettings(projectId, tab = 'general') {
    if (!projectId) {
      this.showWorkspaceSubView('projects');
      return;
    }
    this.selectedProjectId = projectId;
    this.showWorkspaceSubView('project-settings', { tab });
  }

  openWorkspaceSettings(tab = 'account') {
    if (this.workspaceShellView !== 'settings') {
      this.workspaceReturnView = this.workspaceShellView || 'editor';
    }
    this.showWorkspaceView('settings');
    this.renderWorkspaceSettings(tab);
  }

  /** Settings › Appearance (Light / Dark / System, Theme Gallery, custom colours, icons). */
  openAppearanceSettings() {
    this.openWorkspaceSettings('appearance');
  }

  openNewProjectDialog() {
    setWorkspaceDialog({ kind: 'new-project' });
  }

  closeNewProjectDialog() {
    setWorkspaceDialog(null);
  }

  openNewFileDialog(projectId = this.selectedProjectId) {
    setWorkspaceDialog({ kind: 'new-file', projectId: projectId || null });
  }

  closeNewFileDialog() {
    setWorkspaceDialog(null);
  }

  /** ⌘P: recent design files across projects. */
  openQuickFileSwitcher() {
    setWorkspaceDialog({ kind: 'file-switcher' });
  }

  closeQuickFileSwitcher() {
    setWorkspaceDialog(null);
  }

  /**
   * Card preview for a design file: its cover frame drawn as SVG, like
   * Figma's file thumbnails. Null means "draw the placeholder".
   */
  workspaceThumbnailUrl(file) {
    if (!file?.id) return null;
    if (!this.workspaceThumbnailCache) this.workspaceThumbnailCache = new Map();
    const key = `${file.id}|${file.updatedAt || ''}`;
    let url = this.workspaceThumbnailCache.get(key);
    if (url === undefined) {
      url = null;
      try {
        const doc = this.doc?.id === file.id ? this.doc : this.workspaceStore.loadDesignFile(file.id);
        const cover = findCoverFrame(doc);
        if (cover) url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(buildSvgExport(doc, cover.page, [cover.node.id]));
      } catch {
        url = null; // unreadable or empty file: keep the placeholder
      }
      this.workspaceThumbnailCache.set(key, url);
    }
    return url;
  }

  createWorkspaceProject(name, description = '') {
    if (!this.storage.flushAutosave(this.doc)) {
      throw new Error('Current project changes could not be saved; the new project was not created.');
    }
    const nextDocument = createDesignFileDocument(name);
    const project = this.workspaceStore.createProject(nextDocument, description);
    this.selectedProjectId = project.id;
    this.openDocumentInTab(nextDocument);
    this.zoomToFit();
    if (!this.storage.flushAutosave(nextDocument)) {
      this.showToast('Project was created, but its latest local snapshot could not be saved.', 'error');
    }
    const titleInput = document.getElementById('projectTitleInput');
    if (titleInput) titleInput.value = nextDocument.name;
    this.updateTopbarProjectCrumb();
    this.closeNewProjectDialog();
    this.showWorkspaceView('editor');
    this.showToast(`Created project "${name}" locally.`, 'success');
  }

  createWorkspaceFile(projectId, name) {
    if (!this.storage.flushAutosave(this.doc)) {
      throw new Error('Current changes could not be saved; file creation cancelled.');
    }
    const nextDocument = createDesignFileDocument(name);
    this.workspaceStore.createDesignFile(projectId, nextDocument);
    this.selectedProjectId = projectId;
    this.openDocumentInTab(nextDocument);
    this.zoomToFit();
    if (!this.storage.flushAutosave(nextDocument)) {
      this.showToast('File was created, but its latest snapshot could not be saved.', 'error');
    }
    const titleInput = document.getElementById('projectTitleInput');
    if (titleInput) titleInput.value = nextDocument.name;
    this.updateTopbarProjectCrumb();
    this.closeNewFileDialog();
    this.showWorkspaceView('editor');
    this.showToast(`Created design file "${name}".`, 'success');
  }

  openWorkspaceFile(fileId) {
    if (!this.storage.flushAutosave(this.doc)) {
      throw new Error('Current changes could not be saved; file switching was cancelled.');
    }
    const file = this.workspaceStore.getFile(fileId);
    if (file?.projectId) {
      this.selectedProjectId = file.projectId;
      this.workspaceStore.setActiveProjectId(file.projectId);
    }
    const nextDocument = this.workspaceStore.loadDesignFile(fileId);
    this.openDocumentInTab(nextDocument);
    if (!this.storage.flushAutosave(nextDocument)) {
      this.showToast('File opened, but its latest local snapshot could not be saved.', 'error');
    }
    const titleInput = document.getElementById('projectTitleInput');
    if (titleInput) titleInput.value = nextDocument.name;
    this.updateTopbarProjectCrumb();
    this.showWorkspaceView('editor');
  }

  async deleteWorkspaceFile(fileId) {
    const file = this.workspaceStore.getFile(fileId);
    if (!file) return;
    const ok = await confirmDialog({ title: 'Delete design file?', message: `"${file.name}" will be deleted. This action cannot be undone.`, confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    this.workspaceStore.deleteDesignFile(fileId);
    this.showToast(`Deleted design file "${file.name}".`, 'info');
    notifyUI('projects');
  }

  openWorkspaceProject(projectId) {
    if (!this.storage.flushAutosave(this.doc)) {
      throw new Error('Current project changes could not be saved; project switching was cancelled.');
    }
    this.selectedProjectId = projectId;
    const nextDocument = this.workspaceStore.loadProject(projectId);
    this.openDocumentInTab(nextDocument);
    if (!this.storage.flushAutosave(nextDocument)) {
      this.showToast('Project opened, but its latest local snapshot could not be saved.', 'error');
    }
    const titleInput = document.getElementById('projectTitleInput');
    if (titleInput) titleInput.value = nextDocument.name;
    this.updateTopbarProjectCrumb();
    this.showWorkspaceView('editor');
  }

  updateTopbarProjectCrumb() {
    const activeProjectId = this.workspaceStore.getActiveProjectId() || this.selectedProjectId;
    const project = activeProjectId ? this.workspaceStore.getProject(activeProjectId) : null;
    const crumbEl = document.getElementById('topbarProjectCrumbName');
    if (crumbEl) crumbEl.textContent = project?.name || 'Project';
  }

  /**
   * Read the server's design files folder into the workspace, then keep it
   * up to date with every save. Without a folder this does nothing.
   */
  async startFolderSync() {
    if (typeof fetch !== 'function') return null;
    this.folderSync.onChange(() => notifyUI('storage'));
    window.addEventListener?.('pagehide', () => { void this.folderSync.flush(); });
    try {
      const result = await this.folderSync.start();
      if (result.pulled.length) {
        notifyUI('projects');
        this.showToast?.(`${result.pulled.length} design file${result.pulled.length === 1 ? '' : 's'} loaded from ${this.folderSync.state.folderName}.`, 'success');
      }
      return result;
    } catch (error) {
      console.warn('Design files folder:', error);
      return null;
    }
  }

  /** Re-render the workspace home after project data changed. */
  renderWorkspaceDashboard() {
    notifyUI('projects');
  }

  /** The adapter the workspace home and dialogs call (src/ui/kit/workspace.js). */
  /** Redraw the canvas and refresh the panels after a change made outside the usual edit paths. */
  renderAll() {
    this.updatePagesList?.();
    this.updateLayersTree?.();
    this.updateInspector?.();
    this.renderer?.render();
  }

  /** Open an editor dialog ({ kind }) or close it (null). */
  setEditorDialog(dialog) {
    setEditorDialog(dialog);
  }

  /** What the editor dialogs (src/ui/kit/editor-dialogs.js) call. */
  editorDialogController() {
    const PROFILE = { desktop: 'desktop_hd', tablet: 'ipad_pro', iphone16: 'iphone16', pixel9: 'pixel9', responsive: 'responsive' };
    const BEZEL = { iphone16: { width: 393, height: 852 }, pixel9: { width: 412, height: 923 }, tablet: { width: 768, height: 840 } };
    const protoView = (bezel) => {
      const st = this.dynamicPreview.getState();
      this._protoView = {
        device: this._protoView?.device || 'desktop',
        scaleMode: this.dynamicPreview.scaleMode,
        bezel: bezel === undefined ? (this._protoView?.bezel ?? null) : bezel,
        badge: `${st.viewport.widthCssPx}×${st.viewport.heightCssPx} · ${st.activeBreakpoint?.id || 'custom'} (${st.scaleLabel})`,
      };
      return { ...this._protoView };
    };
    return {
      setDialog: (dialog) => this.setEditorDialog(dialog),

      compileExport: (target) => {
        if (target === 'svg-jsx') {
          const page = this.engine.getActivePage();
          const result = buildSvgComponentFiles(this.doc, page, this.engine.getSelection());
          this.compiledFiles = result.files;
          return { files: result.files, diagnostics: result.diagnostics.skipped.length ? result.diagnostics : null, previewHtml: result.previewHtml };
        }
        const compiler = new ReactCompiler(this.doc, { target, typescript: !target.includes('js') });
        const compilation = compiler.compile();
        this.compiledFiles = compilation.fileTree;
        return { files: compilation.fileTree, diagnostics: compilation.diagnostics ?? null, previewHtml: compiler.generateLivePreviewHtml() };
      },
      downloadExport: (files) => {
        try {
          const url = URL.createObjectURL(createStoredZip(files));
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = `${this.doc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-react-export.zip`;
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
          this.showToast(`Could not export React project: ${error.message}`, 'error');
        }
      },
      onExportClosed: () => {
        if (document.getElementById('tabModeCode')?.classList.contains('active')) this.setAxiomMode('design');
      },

      prototypeHtml: () => this.prototype.generatePrototypeHtml(),
      prototypeState: () => protoView(),
      setPrototypeDevice: async (device) => {
        this.prototype.setDevice(device);
        await this.dynamicPreview.setProfile(PROFILE[device] || 'responsive');
        this._protoView = { ...(this._protoView || {}), device };
        return protoView(BEZEL[device] || null);
      },
      setPrototypeScale: (mode) => {
        this.dynamicPreview.setScaleMode(mode);
        return protoView();
      },
      rotatePrototype: async () => {
        await this.dynamicPreview.setOrientation(this.dynamicPreview.orientation === 'portrait' ? 'landscape' : 'portrait');
        const vp = this.dynamicPreview.getViewport();
        const fixed = this.dynamicPreview.activeProfileId !== 'responsive' && this._protoView?.bezel;
        return protoView(fixed ? { width: vp.widthCssPx, height: vp.heightCssPx } : undefined);
      },

      shareLink: async (role) => {
        if (!this.collabClient) return { error: 'Collaboration is not available in this session.' };
        return this.collabClient.generateShareLink(role);
      },
      collaborators: () => (this.collabClient?.roster || []).map(c => ({
        id: String(c.id), name: String(c.name || 'Collaborator'), color: String(c.color || '#3B82F6'), role: String(c.role || 'editor'), isMe: Boolean(c.isMe),
      })),

      mobilePreviewUrl: () => this.createMobilePreviewUrl(),
      qrSvg: (url) => generateQRCodeSVG(url, { size: 200, padding: 2 }),

      bulkRename: (pattern, find, replace) => this.applyBulkRename(pattern, find, replace),

      lint: () => this.linter.lint(),
      bindLintIssue: (id) => {
        const issue = this.linter.lint().issues.find(i => i.id === id);
        if (!issue) return;
        this.linter.autoBindAll([issue]);
        this.renderAll();
      },
      bindAllLintIssues: () => {
        const fixed = this.linter.autoBindAll(this.linter.lint().issues);
        this.showToast(`Bound ${fixed} properties to design tokens.`, 'success');
        this.renderAll();
        return fixed;
      },

      learnState: () => ({
        percentage: this.learning.getProgressStats().percentage,
        tutorials: YOUTUBE_TUTORIALS.map(t => ({ ...t, watched: this.learning.isTutorialWatched(t.id) })),
        exercises: PRACTICE_EXERCISES.map(ex => ({ ...ex, done: this.learning.isExerciseCompleted(ex.id) })),
        docs: OFFICIAL_DOCS.map(d => ({ title: d.title, section: d.section, url: d.url })),
      }),
      toggleTutorial: (id) => this.learning.toggleTutorial(id),
      toggleExercise: (id) => this.learning.toggleExercise(id),
      loadExercise: (action) => this.loadExerciseTemplate(action),
      startTour: () => this.startGuidedTour(),

      missingFonts: () => {
        const report = this.fontManager.scanDocumentForMissingFonts(this.doc, this.engine.activePageId);
        const available = this.fontManager.getAvailableFonts();
        return {
          missing: report.missingFonts.map(m => ({ fontFamily: m.fontFamily, count: m.count, isSkipped: Boolean(m.isSkipped), suggestedReplacement: m.suggestedReplacement })),
          totalLayers: report.totalMissingLayers ?? 0,
          systemFonts: [...(available.systemFonts || [])],
          webFonts: [...(available.webFonts || [])],
          scanStatus: this._fontScanStatus || 'Standard system fonts checked',
          systemAccess: this._fontSystemAccess || (this.fontLoader?.canReadSystemFonts ? 'prompt' : 'unsupported'),
        };
      },
      scanSystemFonts: async () => {
        try {
          const res = await this.fontManager.scanSystemFonts({ requestPermission: true });
          this._fontScanStatus = `${res.totalInstalled} fonts available (${res.nativeCount} local)`;
          this.showToast(`System fonts scanned: ${res.totalInstalled} found.`, 'success');
          this.updateInspector();
        } catch (err) {
          this.showToast(`System font scan: ${err.message}`, 'error');
        }
      },
      loadFontsFromSystem: async (families) => {
        const res = await this.fontLoader.loadFromSystem(families);
        this._fontSystemAccess = await this.fontLoader.systemPermission();
        if (res.loaded.length) {
          this.afterFontsLoaded();
          this.showToast(`Loaded ${res.loaded.join(', ')} from this computer.`, 'success');
        }
        if (res.unsupported) this.showToast('This browser cannot read installed fonts. Use Chrome or Edge, or upload the font file.', 'info');
        else if (res.denied) this.showToast('Font access was not allowed. Allow it in the browser\'s site settings, or upload the font file.', 'error');
        else if (res.notFound.length) this.showToast(`Not installed on this computer: ${res.notFound.join(', ')}.`, 'info');
        return res;
      },
      loadFontFromGoogle: async (family) => {
        const weights = new Set();
        for (const page of this.doc.pages) for (const n of Object.values(page.nodes)) {
          if (n?.text && this.fontManager.cleanFontFamily(n.text.fontFamily).toLowerCase() === family.toLowerCase()) weights.add(Number(n.text.fontWeight) || 400);
        }
        try {
          await this.fontLoader.loadFromGoogle(family, [...weights]);
          this.afterFontsLoaded();
          this.showToast(`Loaded ${family} from Google Fonts.`, 'success');
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      },
      loadFontFiles: async (family, files) => {
        try {
          const res = await this.fontLoader.loadFiles(family, files);
          this.afterFontsLoaded();
          this.showToast(`Loaded ${res.faces.length} ${family} font file${res.faces.length === 1 ? '' : 's'}. ${res.faces.length === 1 ? 'It is' : 'They are'} kept in this browser.`, 'success');
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      },
      skipMissingFonts: () => {
        const report = this.fontManager.scanDocumentForMissingFonts(this.doc, this.engine.activePageId);
        for (const m of report.missingFonts) this.fontManager.skipMissingFont(m.fontFamily);
        this.showToast('Kept the missing fonts. Text layers are unchanged.', 'info');
        this.updateInspector();
        this.updateMissingFontsBadge();
      },
      replaceMissingFonts: (choices) => {
        let replaced = 0;
        for (const [missing, replacement] of Object.entries(choices)) {
          if (missing && replacement && missing !== replacement) {
            replaced += this.fontManager.replaceMissingFont(this.engine, missing, replacement).replacedCount;
          }
        }
        if (replaced > 0) {
          this.showToast(`Replaced fonts in ${replaced} text layer${replaced === 1 ? '' : 's'}.`, 'success');
          this.renderer.render();
          this.updateInspector();
          this.updateMissingFontsBadge();
        } else {
          this.showToast('No fonts were replaced.', 'info');
        }
      },

      importFile: (file) => this.importDesignFile(file),
      importReactFolder: (files) => this.importReactFolderFiles(files),
      importFigmaFile: (url, token) => this.importFigmaCloudFile(url, token),
      importSample: (kind) => this.importSampleDesign(kind),
      commitImport: () => this.commitPendingImport(),
      discardImport: () => { this._pendingImport = null; },

      searchCommands: (query) => {
        this._paletteResults = this.palette.search(query);
        return this._paletteResults.map((item, i) => ({
          id: String(item.id ?? `item-${i}`), title: String(item.title), category: String(item.category || ''), icon: item.icon || undefined, shortcut: item.shortcut || undefined,
        }));
      },
      runCommand: (id) => {
        const item = (this._paletteResults || []).find((it, i) => String(it.id ?? `item-${i}`) === id);
        item?.action?.();
      },
    };
  }

  workspaceController() {
    if (this._workspaceController) return this._workspaceController;
    const store = this.workspaceStore;
    this._workspaceController = {
      navigate: ({ view, projectId, tab }) => {
        if (projectId) this.selectedProjectId = projectId;
        if (view === 'project-detail') this.openProjectDetail(projectId);
        else if (view === 'project-settings') this.openProjectSettings(projectId, tab);
        else this.showWorkspaceSubView(view);
      },
      openSettings: (tab) => this.openWorkspaceSettings(tab),
      signOut: () => this.handleSignOut(),
      getProfile: () => {
        try {
          const profile = store.getActiveProfile();
          return { name: profile?.name || 'Designer', role: profile?.role || 'Product Designer' };
        } catch {
          return { name: 'Designer', role: 'Product Designer' };
        }
      },
      getProjects: () => {
        try {
          return store.getProjects();
        } catch (error) {
          this.showToast(error.message, 'error');
          return [];
        }
      },
      getProject: (id) => store.getProject(id),
      getActiveProjectId: () => store.getActiveProjectId(),
      getActiveFileId: () => store.getActiveFileId(),
      getDesignFiles: (projectId) => store.getDesignFiles(projectId),
      getRecentFiles: (limit) => store.getRecentFiles(limit),
      thumbnailUrl: (file) => this.workspaceThumbnailUrl(file),
      getEligibleMembers: () => [
        { userId: 'user_jordan', name: 'Jordan Lee', email: 'jordan@example.com', title: 'UX Lead' },
        { userId: 'user_alex', name: 'Alex Morgan', email: 'alex@example.com', title: 'Senior UX Designer' },
        { userId: 'user_sam', name: 'Sam Kim', email: 'sam@example.com', title: 'Product UX Designer' },
        { userId: 'user_riley', name: 'Riley Patel', email: 'riley@example.com', title: 'UX Designer' }
      ],
      openProjectInEditor: (id) => this.openWorkspaceProject(id),
      openFile: (id) => this.openWorkspaceFile(id),
      createProject: (name, description) => this.createWorkspaceProject(name, description),
      createFile: (projectId, name) => this.createWorkspaceFile(projectId, name),
      deleteFile: (id) => this.deleteWorkspaceFile(id),
      updateProject: (id, patch) => this.handleSaveProjectGeneral(id, patch),
      deleteProject: (id) => this.handleDeleteProject(id),
      addMember: (projectId, member, role) => this.handleAddProjectMember(projectId, member, role),
      setMemberRole: (projectId, userId, role) => this.handleProjectMemberRoleChange(userId, role, projectId),
      removeMember: (projectId, userId) => this.handleRemoveProjectMember(userId, projectId),
      setDialog: (dialog) => setWorkspaceDialog(dialog)
    };
    return this._workspaceController;
  }

  /** Throws on failure; the project settings form shows the message. */
  handleSaveProjectGeneral(projectId, { name, description }) {
    if (!name?.trim()) throw new Error('Project name cannot be empty.');
    this.workspaceStore.updateProject(projectId, { name: name.trim(), description: description?.trim() || '' });
    this.showToast('Project updated.', 'success');
    this.updateTopbarProjectCrumb();
    notifyUI('projects');
  }

  async handleDeleteProject(projectId) {
    const project = this.workspaceStore.getProject(projectId);
    if (!project) return;
    const files = this.workspaceStore.getDesignFiles(projectId);
    if (files.length > 0) {
      await alertDialog({ title: 'Project not empty', message: `Cannot delete "${project.name}" because it contains ${files.length} design file(s).\n\nMove or delete all design files first to prevent accidental data loss.` });
      return;
    }
    const ok = await confirmDialog({ title: 'Delete project?', message: `"${project.name}" will be permanently deleted.`, confirmLabel: 'Delete project', danger: true });
    if (!ok) return;
    try {
      this.workspaceStore.deleteProject(projectId);
      this.showToast(`Project "${project.name}" deleted.`, 'info');
      this.showWorkspaceSubView('projects');
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  }

  handleAddProjectMember(projectId, { userId, name, email }, role = 'Designer') {
    this.workspaceStore.addProjectMember(projectId, { userId, name, email, role });
    this.showToast(`Added "${name}" to project.`, 'success');
    notifyUI('projects');
  }

  handleProjectMemberRoleChange(userId, newRole, projectId = this.selectedProjectId) {
    try {
      this.workspaceStore.updateProjectMemberRole(projectId, userId, newRole);
    } finally {
      notifyUI('projects');
    }
  }

  /** Resolves true when the member was removed (the user may cancel). */
  async handleRemoveProjectMember(userId, projectId = this.selectedProjectId) {
    const project = this.workspaceStore.getProject(projectId);
    const member = project?.members?.find(m => m.userId === userId);
    if (!member) return false;
    const ok = await confirmDialog({
      title: `Remove ${member.name}?`,
      message: "Access to this project's files will be revoked, but their account, authored work, and organization membership remain intact.",
      confirmLabel: 'Remove',
      danger: true
    });
    if (!ok) return false;
    this.workspaceStore.removeProjectMember(projectId, userId);
    this.showToast(`Removed "${member.name}" from project.`, 'info');
    notifyUI('projects');
    return true;
  }

  renderWorkspaceProfileSummary() {
    let profile = null;
    try {
      profile = this.workspaceStore.getActiveProfile();
    } catch {
      profile = null;
    }
    const name = profile?.name || 'Designer';
    const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
    const element = document.getElementById('btnWorkspaceProfile');
    if (element) {
      element.textContent = initials || 'D';
      element.title = name;
      element.setAttribute('aria-label', `Open profile for ${name}`);
    }
    notifyUI('profile');
  }

  setSettingsStatus(message, kind = 'info') {
    setSettingsStatus(message, kind);
  }

  /** Settings screen (src/ui/kit/settings.js) showing `tab`. */
  renderWorkspaceSettings(tab = 'account') {
    const host = document.getElementById('workspaceSettings');
    if (!host) return;
    if (!mountSettingsScreen(host, this.settingsController(), tab)) {
      host.innerHTML = '<p style="padding: 24px">Settings could not be loaded. Reload the page to try again.</p>';
    }
  }

  /** The adapter the Settings screen calls (see src/ui/kit/settings.js). */
  settingsController() {
    if (this._settingsController) return this._settingsController;
    const store = this.workspaceStore;
    const service = () => this.ai.service;
    const fallbackProfile = { name: '', email: '', role: 'Product Designer', handle: '' };
    this._settingsController = {
      goHome: () => this.showWorkspaceView('projects'),
      goBack: () => this.showWorkspaceView(this.workspaceReturnView || 'projects'),
      backLabel: () => (this.workspaceReturnView === 'editor' ? 'Back to editor' : 'Projects'),
      storageLabel: () => folderSyncLabel(this.folderSync?.state),
      getActiveProfile: () => store.getActiveProfile() || fallbackProfile,
      getProfiles: () => store.getProfiles(),
      saveProfile: (profile) => {
        store.saveProfile(profile);
        this.renderWorkspaceProfileSummary();
      },
      switchProfile: (id) => {
        store.setActiveProfile(id);
        this.renderWorkspaceProfileSummary();
      },
      getOrganization: () => ({
        name: 'DesignForge Product Design',
        description: 'Sample organization chart for this local workspace. The UX lead coordinates the designers below.',
        members: [
          { initials: 'JL', name: 'Jordan Lee', title: 'UX Lead · Design Operations', note: 'Team lead', lead: true },
          { initials: 'AM', name: 'Alex Morgan', title: 'Senior UX Designer · Research & strategy', note: 'Reports to Jordan Lee' },
          { initials: 'SK', name: 'Sam Kim', title: 'Product UX Designer · Design systems', note: 'Reports to Jordan Lee' },
          { initials: 'RP', name: 'Riley Patel', title: 'UX Designer · Prototyping', note: 'Reports to Jordan Lee' }
        ]
      }),
      getNotifications: () => store.getNotifications(),
      setNotification: (key, value) => {
        store.saveNotifications({ ...store.getNotifications(), [key]: value });
        notifyUI('notifications');
      },
      getAiState: () => this.aiSettingsState(),
      saveAi: (form) => this.saveWorkspaceAiSettings(form),
      refreshAi: async () => { await this.ai.service.refreshConnections(); notifyUI('ai'); },
      saveAiKey: (form) => this.saveWorkspaceAiKey(form),
      testAiKey: async (providerName) => this.ai.service.connect.testKey(providerName),
      removeAiKey: (providerName) => this.clearWorkspaceAiKey(providerName),
      loadLiveModels: (providerName) => this.refreshProviderModels(providerName),
      useVendor: (vendor, route) => this.useAiVendor(vendor, route),
      signInUrl: () => this.ai.service.connect.signInUrl('/?settings=ai'),
      connectOpenRouterUrl: () => this.ai.service.connect.connectOpenRouterUrl(),
      signOutAi: async () => { await this.ai.service.connect.signOut(); await this.ai.service.refreshConnections(); notifyUI('ai'); },
      openTokenCalculator: () => this.openTokenCalculator(),
      getTokenCount: () => this.dsRegistry.getAllTokens().length,
      openDesignTokens: () => {
        this.showWorkspaceView('editor');
        this.setAxiomMode('system');
        this.dsUi.renderView('tokens');
      },
      generateDesignTokens: () => {
        this.showWorkspaceView('editor');
        this.setAxiomMode('system');
        this.dsUi.openAiTokensModal();
      },
    };
    return this._settingsController;
  }

  /** Providers, connection status from the server and the model choice, for Settings › Security & AI. */
  aiSettingsState() {
    const service = this.ai.service;
    const activeProvider = isHostedProvider(service.activeProviderName)
      ? service.activeProviderName
      : (service.getProvider('auto')?.name || HOSTED_PROVIDERS[0].id);
    return {
      activeProvider,
      privacyMode: service.privacyMode === 'redact_text' ? 'redact_text' : 'allow_hosted',
      connection: service.connectionStatus,
      providers: HOSTED_PROVIDERS.map(entry => {
        const provider = service.providers.get(entry.id);
        return {
          id: entry.id,
          label: entry.label,
          defaultModel: entry.defaultModel || '',
          model: provider?.model || '',
          connected: Boolean(provider?.isConfigured)
        };
      })
    };
  }

  /** Provider <option>s from the catalog, plus the routing modes. */
  providerOptionsHtml(selected, { includeRouting = false } = {}) {
    const opt = ({ id, label }) => `<option value="${id}" ${id === selected ? 'selected' : ''}>${this.workspaceEscape(label)}</option>`;
    return `<optgroup label="Providers">${HOSTED_PROVIDERS.map(opt).join('')}</optgroup>
      ${includeRouting ? `<optgroup label="Routing">${ROUTING_MODES.map(opt).join('')}</optgroup>` : ''}`;
  }

  /** Built-in model list for a provider. */
  providerModelList(providerName, currentModel = '') {
    return modelOptionsFor(providerName, currentModel);
  }

  /** The provider and model the next AI request would use, for the token meter. */
  aiMeterTarget() {
    const service = this.ai.service;
    if (service.activeProviderName === 'dual_reasoning') return null;
    const provider = service.getProvider(service.activeProviderName === 'auto' ? 'auto' : service.activeProviderName);
    return provider?.model ? { provider: provider.name, model: provider.model } : null;
  }

  /**
   * About what the AI designer sends besides the prompt: the design-system
   * brief and the canvas context. Rebuilt at most every 10 seconds.
   */
  aiMeterSystem() {
    const now = Date.now();
    if (this._aiMeterSystem && now - this._aiMeterSystem.at < 10000) return this._aiMeterSystem.text;
    let text = '';
    try {
      const service = this.ai.service;
      text = `${formatDesignSystemBrief(service.getDesignSystemContext(), { maxChars: 60000 })}\n${JSON.stringify(service.contextManager.buildContext())}`;
    } catch { text = ''; }
    this._aiMeterSystem = { at: now, text };
    return text;
  }

  /** Token & cost calculator, starting from the prompt box and the current model. */
  openTokenCalculator() {
    const target = this.aiMeterTarget();
    return openTokenCalculator({
      connect: this.ai.service.connect,
      providers: HOSTED_PROVIDERS.map(p => ({ id: p.id, label: p.label, defaultModel: this.ai.service.providers.get(p.id)?.model || p.defaultModel })),
      initialTargets: target ? [target] : [],
      initialText: document.getElementById('aiPromptInput')?.value || ''
    });
  }

  /** How a provider is connected, for the AI panel's status line. */
  providerKeyStatus(providerName) {
    const entry = this.ai.service.connectionStatus?.providers?.find(p => p.id === providerName);
    if (!providerName || !entry) return { kind: 'missing', text: 'No provider connected — open Settings › AI' };
    switch (entry.status) {
      case 'connected': return { kind: 'server', text: entry.masked ? `Connected · ${entry.masked}` : 'Connected' };
      case 'builtin': return { kind: 'server', text: 'Built-in AI (no setup needed)' };
      case 'running': return { kind: 'server', text: 'Ollama is running on this computer' };
      case 'reenter': return { kind: 'missing', text: 'Re-enter the key in Settings › AI' };
      case 'not_running': return { kind: 'missing', text: 'Ollama is not running — start it with "ollama serve"' };
      default: return { kind: 'missing', text: 'Not connected — open Settings › AI' };
    }
  }

  /**
   * After "Connect with OpenRouter" or sign-in, the server sends people back to
   * /?settings=ai&connected=… (or connect_error / signin_error): open
   * Settings › AI, say what happened, and tidy the address bar.
   */
  handleAiConnectReturn() {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const keys = ['settings', 'connected', 'connect_error', 'signin_error'];
    if (!keys.some(k => params.has(k))) return;
    const connected = params.get('connected');
    const error = params.get('connect_error') || params.get('signin_error');
    if (params.get('settings') === 'ai' || connected || error) {
      this.openWorkspaceSettings('security');
      if (connected) this.setSettingsStatus(`${getHostedProvider(connected)?.label || connected} is connected. Choose a vendor under "Choose your AI" and press Use.`, 'success');
      else if (error) this.setSettingsStatus(error, 'error');
    }
    for (const k of keys) params.delete(k);
    const rest = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
  }

  /** Live model list for a provider, from the server (the key never leaves it). */
  async refreshProviderModels(providerName) {
    const label = getHostedProvider(providerName)?.label || providerName;
    this.setSettingsStatus(`Loading models from ${label}…`, 'info');
    try {
      const { models } = await this.ai.service.connect.models(providerName);
      this.setSettingsStatus(`Loaded ${models.length} model(s) from ${label}. You can also type a model id.`, 'success');
      return models;
    } catch (err) {
      this.setSettingsStatus(`Could not list ${label} models: ${String(err.message).replace(/\.$/, '')}. You can still type a model id.`, 'error');
      return null;
    }
  }

  /**
   * "Use Claude", "Use Gemini", …: the AI designer switches to the vendor's best
   * model on the connected route, picked from the live model list.
   */
  async useAiVendor(vendor, route) {
    let models = [];
    try { models = (await this.ai.service.connect.models(route.provider)).models || []; } catch { /* fall back to the route's model */ }
    const model = pickVendorModel(models, route);
    if (!model) throw new Error(`No ${vendor.product} model is available through ${getHostedProvider(route.provider)?.label || route.provider}.`);
    this.saveWorkspaceAiSettings({ providerName: route.provider, model, privacy: this.ai.service.privacyMode });
    return { provider: route.provider, model };
  }

  /** Throws on invalid input; the settings screen reports it. */
  saveWorkspaceAiSettings({ providerName, model, privacy }) {
    if (!providerName || !model) throw new Error('Choose an AI provider and model.');
    this.ai.service.setActiveProvider(providerName);
    this.ai.service.configureProvider(providerName, { model });
    if (privacy) this.ai.service.setPrivacyMode(privacy);
    this.syncAiPanelProvider?.();
    notifyUI('ai');
  }

  /** Paste-a-key: the server cleans, checks, tests and saves it. */
  async saveWorkspaceAiKey({ provider, key = '', baseUrl = '', saveAs }) {
    this.setSettingsStatus('Testing the key…', 'info');
    const result = await this.ai.service.connect.saveKey({ provider, key, baseUrl, saveAs });
    if (result.saved) {
      await this.ai.service.refreshConnections();
      this.syncAiPanelProvider?.();
      notifyUI('ai');
    }
    return result;
  }

  // --- In-Editor Multi-Document Tabs (Part 2: §5, §8, §9) ---
  initDocumentTabs() {
    this.renderDocumentTabs();

    document.getElementById('btnNewDocumentTab')?.addEventListener('click', () => {
      const nextDoc = createDesignFileDocument(`Untitled ${this.openDocumentTabs.length + 1}`);
      this.workspaceStore.createProject(nextDoc);
      this.openDocumentInTab(nextDoc);
      this.zoomToFit();
      this.showToast(`Opened new design tab: "${nextDoc.name}"`, 'success');
    });
  }

  renderDocumentTabs() {
    const scrollEl = document.getElementById('editorTabsScroll');
    if (!scrollEl) return;
    scrollEl.innerHTML = this.openDocumentTabs.map(tab => {
      const isActive = tab.id === this.activeDocumentTabId;
      const dirtyClass = tab.isDirty ? 'is-dirty' : '';
      return `
        <div class="editor-doc-tab ${isActive ? 'active' : ''} ${dirtyClass}" data-tab-id="${this.escapeAttr(tab.id)}" title="${this.escapeAttr(tab.name)}" role="button" tabindex="0" aria-pressed="${isActive}">
          <span style="font-size: 11px;" aria-hidden="true">▤</span>
          <span class="editor-doc-tab-title">${this.escapeHtml(tab.name)}</span>
          <span class="editor-doc-tab-dot" title="Unsaved changes"></span>
          <button class="editor-doc-tab-close" data-close-tab="${this.escapeAttr(tab.id)}" title="Close tab (⌥W)" aria-label="Close ${this.escapeAttr(tab.name)}" type="button">×</button>
        </div>
      `;
    }).join('');

    scrollEl.querySelectorAll('.editor-doc-tab').forEach(tabEl => {
      tabEl.addEventListener('click', (e) => {
        if (e.target.closest('.editor-doc-tab-close')) return;
        this.switchDocumentTab(tabEl.dataset.tabId);
      });
    });

    scrollEl.querySelectorAll('.editor-doc-tab-close').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeDocumentTab(btn.dataset.closeTab);
      });
    });
  }

  switchDocumentTab(tabId) {
    if (tabId === this.activeDocumentTabId) return;
    const currentTab = this.openDocumentTabs.find(t => t.id === this.activeDocumentTabId);
    if (currentTab) {
      currentTab.zoom = this.renderer.zoom || 1;
      currentTab.pan = { x: this.renderer.panX || 0, y: this.renderer.panY || 0 };
      currentTab.name = this.doc.name || currentTab.name;
    }

    const targetTab = this.openDocumentTabs.find(t => t.id === tabId);
    if (!targetTab) return;

    this.activeDocumentTabId = tabId;
    this.replaceDocument(targetTab.doc);
    this.renderer.zoom = targetTab.zoom || 1;
    this.renderer.panX = targetTab.pan?.x || 0;
    this.renderer.panY = targetTab.pan?.y || 0;
    this.renderer.render();
    this.updateRulers();
    this.renderDocumentTabs();
  }

  /** Opens the file a collaborator sent after this person followed a share link. */
  openSharedDocument(doc, fromUser) {
    const existing = this.openDocumentTabs.find(t => t.id === doc.id);
    if (existing) {
      existing.doc = doc;
      existing.engine = new CommandEngine(doc);
      if (this.activeDocumentTabId === doc.id) this.replaceDocument(doc);
    }
    this.openDocumentInTab(doc);
    this.showToast(`Opened "${doc.name || 'Untitled'}"${fromUser?.name ? ` from ${fromUser.name}` : ''}. Changes are shared live.`, 'success', 3000);
  }

  openDocumentInTab(nextDoc) {
    let tab = this.openDocumentTabs.find(t => t.id === nextDoc.id);
    if (!tab) {
      tab = {
        id: nextDoc.id || 'doc_' + Date.now(),
        name: nextDoc.name || 'Untitled Document',
        doc: nextDoc,
        engine: new CommandEngine(nextDoc),
        zoom: 1,
        pan: { x: 0, y: 0 },
        isDirty: false
      };
      this.openDocumentTabs.push(tab);
    }
    this.switchDocumentTab(tab.id);
  }

  closeDocumentTab(tabId) {
    const tab = this.openDocumentTabs.find(t => t.id === tabId);
    if (!tab) return;

    if (tab.isDirty) {
      this.pendingTabCloseId = tabId;
      choiceDialog({
        title: 'Save changes before closing?',
        message: `"${tab.name}" has unsaved edits. Closing without saving will discard changes.`,
        testId: 'modalUnsavedChanges',
        choices: [
          { value: 'discard', label: "Don't save", variant: 'danger', id: 'btnUnsavedDontSave' },
          { value: 'save', label: 'Save', variant: 'primary', id: 'btnUnsavedSave' },
        ],
      }).then(choice => {
        const pending = this.pendingTabCloseId;
        this.pendingTabCloseId = null;
        if (!pending || !choice) return;
        if (choice === 'save') {
          const open = this.openDocumentTabs.find(t => t.id === pending);
          if (!open) return;
          this.storage.flushAutosave(open.doc);
        }
        this.forceCloseTab(pending);
      });
      return;
    }

    this.forceCloseTab(tabId);
  }

  forceCloseTab(tabId) {
    const idx = this.openDocumentTabs.findIndex(t => t.id === tabId);
    if (idx === -1) return;

    this.openDocumentTabs.splice(idx, 1);

    if (this.openDocumentTabs.length === 0) {
      const freshDoc = createDesignFileDocument('Untitled Document');
      this.openDocumentInTab(freshDoc);
      this.zoomToFit();
      return;
    }

    if (tabId === this.activeDocumentTabId) {
      const nextTab = this.openDocumentTabs[Math.max(0, idx - 1)];
      this.switchDocumentTab(nextTab.id);
    } else {
      this.renderDocumentTabs();
    }
  }

  cycleNextTab(direction = 1) {
    if (this.openDocumentTabs.length <= 1) return;
    const curIdx = this.openDocumentTabs.findIndex(t => t.id === this.activeDocumentTabId);
    if (curIdx === -1) return;
    const nextIdx = (curIdx + direction + this.openDocumentTabs.length) % this.openDocumentTabs.length;
    this.switchDocumentTab(this.openDocumentTabs[nextIdx].id);
  }

  markActiveTabDirty(isDirty = true) {
    const activeTab = this.openDocumentTabs.find(t => t.id === this.activeDocumentTabId);
    if (activeTab && activeTab.isDirty !== isDirty) {
      activeTab.isDirty = isDirty;
      this.renderDocumentTabs();
    }
  }

  async clearWorkspaceAiKey(providerName) {
    if (!providerName || !isHostedProvider(providerName)) throw new Error('Select a provider to remove its saved API key.');
    await this.ai.service.clearProviderApiKey(providerName);
    this.syncAiPanelProvider?.();
    notifyUI('ai');
  }

  initUI() {
    // Project title inline rename
    const titleInput = document.getElementById('projectTitleInput');
    if (titleInput) {
      titleInput.value = this.doc.name;
      titleInput.addEventListener('change', (e) => {
        this.doc.name = e.target.value.trim() || 'Untitled Project';
        this.storage.scheduleAutosave(this.doc);
        this.renderWorkspaceDashboard();
      });
    }

    // Initialize Unified Design System UI Controller
    this.dsUi.init();

    // Initialize Figma-Inspired Typography & Missing Fonts Subsystem
    this.initFontManagement();

    // Initialize Axiom Layout Design System (Section 3 & 8)
    this.initAxiomLayout();

    const appMenuBar = document.querySelector('.app-menu-bar');
    const responsiveMenuSection = document.getElementById('responsiveAppMenuSection');
    const responsiveWorkspaceSection = document.getElementById('responsiveWorkspaceSection');
    const topBarLeft = document.querySelector('.top-bar-left');
    const topBarRight = document.querySelector('.top-bar-right');
    const breakpointBar = document.getElementById('topBreakpointBar');
    const themeToggle = document.getElementById('btnToggleTheme');
    const moreMenu = document.querySelector('.top-action-menu');
    const toolShelf = document.querySelector('.tool-shelf');
    const undoButton = document.getElementById('btnUndo');
    const projectTitleInput = document.getElementById('projectTitleInput');
    const placeAppMenu = () => {
      if (!appMenuBar || !responsiveMenuSection || !responsiveWorkspaceSection || !topBarLeft || !topBarRight) return;
      // In the UI3 layout the app menus live in the main menu (logo ▾); the bar stays hidden in the top bar.
      const classic = !document.body.classList.contains('ui3');
      if (window.innerWidth <= 1150) {
        if (classic) responsiveMenuSection.appendChild(appMenuBar);
        if (breakpointBar) responsiveWorkspaceSection.appendChild(breakpointBar);
      } else {
        if (classic && projectTitleInput && projectTitleInput.parentNode) {
          projectTitleInput.parentNode.insertBefore(appMenuBar, projectTitleInput);
        }
        if (breakpointBar && undoButton && undoButton.parentNode) {
          undoButton.parentNode.insertBefore(breakpointBar, undoButton);
        }
      }
      if (window.innerWidth <= 700) {
        if (themeToggle) responsiveWorkspaceSection.appendChild(themeToggle);
      } else {
        if (themeToggle && moreMenu && moreMenu.parentNode) {
          moreMenu.parentNode.insertBefore(themeToggle, moreMenu);
        }
      }
    };
    placeAppMenu();
    window.addEventListener('resize', () => {
      placeAppMenu();
      this.renderer?.resize?.();
      this.rulerEngine?.updateRulerSizes();
    });

    // Initialize Figma Universal Modal & Prompt System
    this.initFigmaModals();

    // Appearance (Light / Dark / System, preset, contrast) is restored and
    // applied by the Theme Engine before this module runs; follow its changes.
    this.bindThemeEngine();

    // Top Bar Mode Switcher
    const modeTabs = document.querySelectorAll('.mode-tab');
    modeTabs.forEach(tab => {
      tab.addEventListener('click', () => {
        modeTabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const mode = tab.dataset.mode;
        if (mode === 'prototype') {
          this.setAxiomMode('prototype');
        } else if (mode === 'code') {
          this.openExportModal();
        } else if (mode === 'design-system') {
          this.setAxiomMode('system');
        } else if (mode === 'design') {
          this.setAxiomMode('design');
        }
      });
    });

    // Tool shelf buttons
    const toolBtns = document.querySelectorAll('.tool-btn');
    toolBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const tool = btn.dataset.tool;
        if (tool === 'ai') {
          this.toggleAIAssistant();
        } else {
          this.setTool(tool);
        }
      });
    });
    document.querySelectorAll('.tool-group-toggle').forEach(toggle => {
      toggle.addEventListener('click', (event) => {
        event.stopPropagation();
        const group = toggle.closest('.tool-menu-group');
        const shouldOpen = !group.classList.contains('open');
        document.querySelectorAll('.tool-menu-group').forEach(item => {
          item.classList.remove('open');
          item.querySelector('.tool-group-toggle')?.setAttribute('aria-expanded', 'false');
        });
        group.classList.toggle('open', shouldOpen);
        toggle.setAttribute('aria-expanded', String(shouldOpen));
      });
    });

    // Sidebar navigation tabs (Layers, Assets, Pages)
    const sidebarTabs = document.querySelectorAll('.navigator-tabs .sidebar-tab-btn');
    sidebarTabs.forEach(tab => {
      tab.addEventListener('click', () => {
        sidebarTabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const target = tab.dataset.tab;
        document.getElementById('tabLayers').style.display = target === 'layers' ? 'block' : 'none';
        document.getElementById('tabAssets').style.display = target === 'assets' ? 'block' : 'none';
        document.getElementById('tabPages').style.display = target === 'pages' ? 'block' : 'none';
        if (target === 'pages') this.updatePagesList();
        if (target === 'assets') this.renderTokensList();
      });
    });

    // Layer search filter input
    const layerSearch = document.getElementById('layerSearchInput');
    if (layerSearch) {
      layerSearch.addEventListener('input', (e) => {
        this.layerSearchQuery = e.target.value.toLowerCase().trim();
        this.updateLayersTree();
      });
    }

    this.initLayersTreeHandlers();

    // Undo / Redo in top bar
    document.getElementById('btnUndo')?.addEventListener('click', () => this.undo());
    document.getElementById('btnRedo')?.addEventListener('click', () => this.redo());

    // Zoom controls
    document.getElementById('btnZoomIn')?.addEventListener('click', () => this.zoomIn());
    document.getElementById('btnZoomOut')?.addEventListener('click', () => this.zoomOut());
    document.getElementById('btnZoomFit')?.addEventListener('click', () => this.zoomToFit());
    document.getElementById('zoomPercentText')?.addEventListener('click', () => this.zoom100());

    // Top Action Buttons
    document.getElementById('btnShare')?.addEventListener('click', () => {
      navigator.clipboard.writeText(window.location.href);
      this.showToast('Project link copied to clipboard!', 'success');
    });
    document.getElementById('btnPlayProtoTop')?.addEventListener('click', () => this.openPrototypeModal());


    // Comment popup close & resolve
    // (The comment popover is built by ui/comment_threads.js.)

    // Hidden file picker for .dforge files
    const fileInput = document.getElementById('dforgeFileInput');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
          const reader = new FileReader();
          reader.onload = (event) => {
            try {
              const loadedDoc = this.storage.parseDForgeContent(event.target.result);
              this.replaceDocument(loadedDoc);
              this.showToast(`Project "${loadedDoc.name}" loaded successfully!`, 'success');
            } catch (err) {
              this.showToast(`Failed to load file: ${err.message}`, 'error');
            } finally {
              fileInput.value = '';
            }
          };
          reader.readAsText(file);
        }
      });
    }
  }

  // --- Desktop Application Menu Bar ---
  initMenus() {
    // File, Edit, View, … are src/ui/kit/menus.js; commands run through menuCommands().
    const menuBar = document.querySelector('.app-menu-bar');
    if (menuBar) mountAppMenuBar(menuBar, this.menuController());

    window.addEventListener('click', (event) => {
      document.querySelectorAll('.tool-menu-group').forEach(group => {
        group.classList.remove('open');
        group.querySelector('.tool-group-toggle')?.setAttribute('aria-expanded', 'false');
      });
      if (!event.target.closest('.top-action-menu-trigger, .df-menubar-btn')) {
        document.querySelectorAll('.top-action-menu[open]').forEach(menu => menu.removeAttribute('open'));
      }
    });

    document.getElementById('btnToggleTheme')?.addEventListener('click', event => {
      openThemeMenu(event.currentTarget, { onOpenSettings: () => this.openAppearanceSettings() });
    });
    document.getElementById('btnTopShare')?.addEventListener('click', () => this.openShareModal());
    // A share link (#project=…&token=…) joins that file's session; otherwise the open file's.
    this.collabClient?.connect(sharedSessionFromHash(window.location.hash)?.project || this.doc.id || 'fintech-experience');
  }

  /** App menu bar commands by id (ids and labels: src/ui/kit/app-menus.js). */
  menuCommands() {
    if (this._menuCommands) return this._menuCommands;
    const openMcp = (section) => { this.openMcpHub(); if (section) this.mcpHub.renderSection(section); };
    this._menuCommands = {
      // File
      'menuNewProject': () => this.openNewProjectDialog(),
      'menuOpenProject': () => this.openProjectPicker(),
      'menuImportDesign': () => this.openImportModal(),
      'menuSaveProject': () => this.saveProject(),
      'menuVersionHistory': () => this.openVersionHistory(),
      'menuExportReact': () => this.openExportModal(),
      'menuExportSvg': () => this.exportSelectedAsSvg(),
      'menuExportPng': () => this.exportSelectedAsPng(),
      // Edit
      'menuUndo': () => this.undo(),
      'menuRedo': () => this.redo(),
      'menuCut': () => this.cutSelected(),
      'menuCopy': () => this.copySelected(),
      'menuPaste': () => this.paste(),
      'menuDuplicate': () => this.duplicateSelected(),
      'menuDelete': () => this.deleteSelected(),
      'menuSelectAll': () => this.selectAll(),
      'menuBulkRename': () => this.openBulkRenameModal(),
      'menuMissingFonts': () => this.openMissingFontsModal(),
      // View
      'menuZoomIn': () => this.zoomIn(),
      'menuZoomOut': () => this.zoomOut(),
      'menuZoomFit': () => this.zoomToFit(),
      'menuZoom100': () => this.zoom100(),
      'menuToggleGrid': () => {
        this.showGrid = !this.showGrid;
        this.renderer.render();
      },
      'menuToggleRulers': () => {
        this.showRulers = !this.showRulers;
        const rh = document.getElementById('canvasRulerH');
        const rv = document.getElementById('canvasRulerV');
        if (rh) rh.style.display = this.showRulers ? 'block' : 'none';
        if (rv) rv.style.display = this.showRulers ? 'block' : 'none';
      },
      'menuOutlineView': () => this.toggleOutlineView(),
      'menuPixelGrid': () => this.togglePixelGrid(),
      'menuToggleLayoutGrids': () => this.toggleLayoutGrids(),
      // Object
      'menuGroup': () => this.groupSelected(),
      'menuUngroup': () => this.ungroupSelected(),
      'menuBooleanUnion': () => this.booleanSelected('union'),
      'menuBooleanSubtract': () => this.booleanSelected('subtract'),
      'menuBooleanIntersect': () => this.booleanSelected('intersect'),
      'menuBooleanExclude': () => this.booleanSelected('exclude'),
      'menuBringForward': () => this.reorderSelected('up'),
      'menuSendBackward': () => this.reorderSelected('down'),
      'menuBringToFront': () => this.reorderSelected('top'),
      'menuSendToBack': () => this.reorderSelected('bottom'),
      // Arrange
      'menuAlignLeft': () => this.alignSelected('left'),
      'menuAlignCenter': () => this.alignSelected('center'),
      'menuAlignRight': () => this.alignSelected('right'),
      'menuAlignTop': () => this.alignSelected('top'),
      'menuAlignMiddle': () => this.alignSelected('middle'),
      'menuAlignBottom': () => this.alignSelected('bottom'),
      'menuDistributeH': () => this.distributeSelected('horizontal'),
      'menuDistributeV': () => this.distributeSelected('vertical'),
      // Components
      'menuCreateComponent': () => this.createComponentFromSelection(),
      'menuDetachInstance': () => this.detachSelected(),
      'menuConvertToSlot': () => this.convertSelectionToSlot(),
      'menuAddSpec': () => this.addSpecForSelection(),
      'menuRemoveSlot': () => this.removeSlotFromSelection(),
      'menuResetOverrides': () => this.resetSelectedOverrides(),
      'menuAddAutoLayout': () => this.addAutoLayoutToSelected(),
      'menuRemoveAutoLayout': () => this.removeAutoLayoutFromSelected(),
      // MCP
      'menuOpenMcpHub': () => openMcp(),
      'menuMcpTools': () => openMcp('tools'),
      'menuMcpPermissions': () => openMcp('permissions'),
      'menuMcpWorkflow': () => openMcp('workflows'),
      // Help
      'menuOpenLearn': () => this.openLearnCenter(),
      'menuStartTour': () => this.startGuidedTour(),
      'menuShortcuts': () => this.showShortcutModal(),
      'menuAudit': () => {
        this.switchToAiTab();
        this.handleAuditDesign();
      }
    };
    return this._menuCommands;
  }

  /** Add or replace a menu command (used by features such as the Help Center and the UI3 shell). */
  registerMenuCommand(id, run, state = null) {
    this.menuCommands()[id] = run;
    if (state) (this._menuStates ||= {})[id] = state;
    notifyUI('menus');
  }

  runMenuCommand(id) {
    const run = this.menuCommands()[id];
    if (!run) {
      console.warn(`DesignForge: no handler for menu command "${id}"`);
      return;
    }
    run();
  }

  /** Live menu state: checked toggles, changing labels, hidden items. */
  menuState(id) {
    if (id === 'menuToggleLayoutGrids') return { checked: !this.renderer?.layoutGridsHidden };
    return this._menuStates?.[id]?.() || undefined;
  }

  menuController() {
    if (!this._menuController) {
      this._menuController = { run: id => this.runMenuCommand(id), state: id => this.menuState(id) };
    }
    return this._menuController;
  }

  /**
   * Right-click menu items, in order. Features add theirs with addContextMenuItems().
   * when(ctx) shows an item; disabled(ctx) greys it; label may be a function of ctx.
   */
  contextMenuItems() {
    if (this._contextMenuItems) return this._contextMenuItems;
    const any = c => c.count > 0;
    const toggleEach = (fn) => {
      for (const id of this.engine.getSelection()) fn(id);
      this.renderer.render();
      this.updateInspector();
      this.updateLayersTree();
    };
    this._contextMenuItems = [
      { id: 'ctxCut', label: 'Cut', shortcut: '⌘X', when: any, run: () => this.cutSelected() },
      { id: 'ctxCopy', label: 'Copy', shortcut: '⌘C', when: any, run: () => this.copySelected() },
      { id: 'ctxPaste', label: 'Paste', shortcut: '⌘V', disabled: c => !c.hasClipboard, run: () => this.paste() },
      { id: 'ctxPasteHere', label: 'Paste Here', when: c => c.source === 'canvas', disabled: c => !c.hasClipboard, run: () => this.paste(this.lastContextMenuCoords) },
      { id: 'ctxDuplicate', label: 'Duplicate', shortcut: '⌘D', when: any, run: () => this.duplicateSelected() },
      { id: 'ctxDelete', label: 'Delete', shortcut: '⌫', when: any, run: () => this.deleteSelected() },
      { divider: true, id: 'ctxDivider1' },
      { id: 'ctxRename', label: 'Rename', shortcut: '⌘R', when: any, run: () => this.openBulkRenameModal() },
      { id: 'ctxLock', label: c => (c.allLocked ? 'Unlock Selection' : 'Lock Selection'), shortcut: '⌘⇧L', when: any, run: () => toggleEach(id => this.engine.toggleLock(id)) },
      { id: 'ctxHide', label: c => (c.allHidden ? 'Unhide Selection' : 'Hide Selection'), shortcut: '⌘⇧H', when: any, run: () => toggleEach(id => this.engine.toggleVisibility(id)) },
      { divider: true, id: 'ctxDivider2' },
      { id: 'ctxGroup', label: 'Group Selection', shortcut: '⌘G', when: c => c.multiple, run: () => this.groupSelected() },
      { id: 'ctxUngroup', label: 'Ungroup', shortcut: '⌘⇧G', when: c => c.singleFrameOrGroup, run: () => this.ungroupSelected() },
      { divider: true, id: 'ctxDivider3' },
      { id: 'ctxAddAutoLayout', label: 'Add Auto Layout', shortcut: '⇧A', when: any, run: () => this.addAutoLayoutToSelected() },
      { id: 'ctxCreateComponent', label: 'Create Component', shortcut: '⌥⌘K', when: any, run: () => this.createComponentFromSelection() },
      { id: 'ctxAddSpec', label: 'Add Spec Beside', when: any, run: () => this.addSpecForSelection() },
      { id: 'ctxConvertToSlot', label: 'Convert to Slot / Wrap in New Slot', shortcut: '⇧⌘S', when: any, run: () => this.convertSelectionToSlot() },
      { id: 'ctxCreateStretchBrush', label: 'Create Stretch Brush', when: c => c.count === 1, run: () => this.createBrushFromSelection('stretch') },
      { id: 'ctxCreateScatterBrush', label: 'Create Scatter Brush', when: c => c.count === 1, run: () => this.createBrushFromSelection('scatter') },
      { divider: true, id: 'ctxDivider4' },
      { id: 'ctxBringToFront', label: 'Bring to Front', shortcut: '⌘]', when: any, run: () => this.reorderSelected('top') },
      { id: 'ctxSendToBack', label: 'Send to Back', shortcut: '⌘[', when: any, run: () => this.reorderSelected('bottom') },
      { divider: true, id: 'ctxBooleanDivider' },
      { id: 'ctxBooleanUnion', label: 'Boolean Union', shortcut: '⌥⌘U', when: c => c.multiple, run: () => this.booleanSelected('union') },
      { id: 'ctxBooleanSubtract', label: 'Boolean Subtract', shortcut: '⌥⌘S', when: c => c.multiple, run: () => this.booleanSelected('subtract') },
      { id: 'ctxBooleanIntersect', label: 'Boolean Intersect', shortcut: '⌥⌘I', when: c => c.multiple, run: () => this.booleanSelected('intersect') },
      { id: 'ctxBooleanExclude', label: 'Boolean Exclude', shortcut: '⌥⌘X', when: c => c.multiple, run: () => this.booleanSelected('exclude') },
      { id: 'ctxFlatten', label: 'Flatten Selection', shortcut: '⌘E', when: any, run: () => this.flattenSelected() },
      { divider: true, id: 'ctxDivider5' },
      { id: 'ctxSelectAll', label: 'Select All', shortcut: '⌘A', run: () => this.selectAll() },
      { id: 'ctxZoomFit', label: 'Zoom to Fit', shortcut: '⌘⇧0', run: () => this.zoomToFit() },
      { divider: true, id: 'ctxDivider6' },
      { id: 'ctxExportPng', label: 'Export PNG', when: any, run: () => this.exportSelectedAsPng() },
      { id: 'ctxExportSvg', label: 'Export SVG', when: any, run: () => this.exportSelectedAsSvg() }
    ];
    return this._contextMenuItems;
  }

  /**
   * Add right-click items. `before` / `after` name an existing item id; without
   * them (or if it is missing) the items go at the end.
   */
  addContextMenuItems(items, { before = null, after = null } = {}) {
    const list = this.contextMenuItems();
    const anchor = list.findIndex(item => item.id === (before || after));
    const index = anchor < 0 ? list.length : anchor + (after ? 1 : 0);
    list.splice(index, 0, ...items);
  }

  closeContextMenu() {
    setContextMenu(null);
  }

  // --- Right Sidebar: Persistent Properties & AI Workspace (Section 4 & Appendix A2) ---
  initRightSidebar() {
    const btnDesign = document.getElementById('btnTabDesign') || document.getElementById('btnTabProperties');
    const btnProto = document.getElementById('btnTabPrototype');
    const btnDs = document.getElementById('btnTabDesignSystem');
    const btnInspect = document.getElementById('btnTabInspect');
    const btnExport = document.getElementById('btnTabExport');

    const panelDesign = document.getElementById('panelProperties');
    const panelProto = document.getElementById('panelPrototype');
    const panelInspect = document.getElementById('panelInspect');
    const panelExport = document.getElementById('panelExportTab');

    const setSidebarMode = (mode) => {
      this.rightTabMode = mode;
      const allTabs = document.querySelectorAll('.right-tab-btn');
      allTabs.forEach(t => t.classList.toggle('active', t.dataset.mode === mode || (mode === 'design' && t.dataset.mode === 'properties')));

      if (panelDesign) panelDesign.style.display = mode === 'design' || mode === 'properties' ? 'flex' : 'none';
      if (panelProto) panelProto.style.display = mode === 'prototype' ? 'flex' : 'none';
      if (panelInspect) panelInspect.style.display = mode === 'inspect' ? 'flex' : 'none';
      if (panelExport) panelExport.style.display = mode === 'export' ? 'flex' : 'none';

      if (mode === 'prototype') {
        this.renderer.showPrototypeLinks = true;
        this.updatePrototypePanel();
      } else {
        this.renderer.showPrototypeLinks = false;
      }

      if (mode === 'inspect') this.updateInspectPanel();
      if (mode === 'export') this.updateExportPanel();
      if (mode === 'design' || mode === 'properties') this.updateInspector();

      this.renderer.render();
    };
    this.rightSidebarModeSwitcher = setSidebarMode;

    btnDesign?.addEventListener('click', () => {
      this.switchToDesignMode();
      setSidebarMode('design');
      document.querySelectorAll('.mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === 'design'));
    });
    btnProto?.addEventListener('click', () => {
      this.switchToDesignMode();
      setSidebarMode('prototype');
      document.querySelectorAll('.mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === 'prototype'));
    });
    btnDs?.addEventListener('click', () => {
      this.setAxiomMode('system');
    });
    btnInspect?.addEventListener('click', () => {
      this.switchToDesignMode();
      setSidebarMode('inspect');
    });
    btnExport?.addEventListener('click', () => {
      this.switchToDesignMode();
      setSidebarMode('export');
    });

    document.getElementById('btnCloseAiPanel')?.addEventListener('click', () => this.closeAiPanel());

    // Draggable Resizer for Right Sidebar
    const resizer = document.getElementById('rightSidebarResizer');
    const sidebar = document.getElementById('rightSidebar');
    if (resizer && sidebar) {
      let isResizing = false;
      resizer.addEventListener('mousedown', (e) => {
        isResizing = true;
        document.body.style.cursor = 'col-resize';
      });

      window.addEventListener('mousemove', (e) => {
        if (!isResizing) return;
        const newWidth = window.innerWidth - e.clientX;
        if (newWidth >= 280 && newWidth <= 680) {
          sidebar.style.width = `${newWidth}px`;
        }
      });

      window.addEventListener('mouseup', () => {
        if (isResizing) {
          isResizing = false;
          document.body.style.cursor = 'default';
        }
      });
    }

    // AI Mode Switcher (Prompt vs Markdown Spec)
    const btnModePrompt = document.getElementById('btnModePrompt');
    const btnModeMd = document.getElementById('btnModeMarkdown');
    const contPrompt = document.getElementById('aiPromptModeContainer');
    const contMd = document.getElementById('aiMarkdownModeContainer');

    btnModePrompt?.addEventListener('click', () => {
      this.aiInputMode = 'prompt';
      btnModePrompt.classList.add('active');
      btnModeMd.classList.remove('active');
      contPrompt.style.display = 'flex';
      contMd.style.display = 'none';
    });

    btnModeMd?.addEventListener('click', () => {
      this.aiInputMode = 'markdown';
      btnModeMd.classList.add('active');
      btnModePrompt.classList.remove('active');
      contMd.style.display = 'flex';
      contPrompt.style.display = 'none';
    });

    // Markdown tools: Import, Paste, Sample Spec
    document.getElementById('btnImportMdFile')?.addEventListener('click', () => {
      document.getElementById('mdFileInput')?.click();
    });

    const mdFileInput = document.getElementById('mdFileInput');
    if (mdFileInput) {
      mdFileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
          const reader = new FileReader();
          reader.onload = (event) => {
            document.getElementById('aiMarkdownInput').value = event.target.result;
          };
          reader.readAsText(file);
        }
      });
    }

    document.getElementById('btnPasteMdSpec')?.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) document.getElementById('aiMarkdownInput').value = text;
      } catch (err) {
        const manual = await this.showPromptModal({
          title: 'Paste Markdown Specification',
          subtitle: 'Paste your markdown design blueprint or layout spec below:',
          multiline: true,
          icon: 'FileText',
          placeholder: '# Design Specification\n## Frame: Dashboard...',
          confirmText: 'Insert Spec'
        });
        if (manual) document.getElementById('aiMarkdownInput').value = manual;
      }
    });

    document.getElementById('btnLoadSampleSpec')?.addEventListener('click', () => {
      const sample = `# Enterprise Cloud Analytics Dashboard

## Objective
Create a modern enterprise analytics dashboard with real-time KPI metrics and ledger activity.

## Layout
- Desktop frame: 1440 x 1024
- Left navigation: 240px wide
- Top header: 72px high

## Components
- Navigation sidebar
- Search header
- KPI cards
- Analytics chart
- Recent activity table
- Primary action button

## Design System
- Font: Inter
- Spacing scale: 4, 8, 12, 16, 24, 32
- Border radius: 8px
- Primary color: #2563EB
- Neutral background: #0f172a

## Output
- Editable design frames
- Reusable components
- Responsive layout
- React and TypeScript export`;
      document.getElementById('aiMarkdownInput').value = sample;
    });

    // AI Generation & Execution Buttons
    document.getElementById('btnAiGenerate')?.addEventListener('click', () => this.handleAiGenerate());
    document.getElementById('btnAiApply')?.addEventListener('click', () => this.handleAiApply());
    document.getElementById('btnCancelAi')?.addEventListener('click', () => {
      this.ai.cancel();
      document.getElementById('aiProgressBar').style.display = 'none';
    });
    document.getElementById('btnUndoAiChanges')?.addEventListener('click', () => this.undo());
    document.getElementById('btnNewAiChat')?.addEventListener('click', () => {
      document.getElementById('aiConversationStream').innerHTML = '';
      document.getElementById('aiPromptInput').value = '';
      document.getElementById('aiDiffBox').style.display = 'none';
      document.getElementById('btnAiApply').style.display = 'none';
      this.pendingAiPlan = null;
    });

    // Provider & Privacy Settings Drawer
    const settingsToggle = document.getElementById('btnAiSettingsToggle');
    const settingsPanel = document.getElementById('aiSettingsPanel');
    if (settingsToggle && settingsPanel) {
      settingsToggle.addEventListener('click', () => {
        const isHidden = settingsPanel.style.display === 'none';
        settingsPanel.style.display = isHidden ? 'block' : 'none';
      });
    }

    // Quick provider/model switcher. It shares state with Settings › Security & AI
    // (the AI service), which is the single place to manage keys and endpoints.
    const providerSelect = document.getElementById('aiProviderSelect');
    const modelSelect = document.getElementById('aiModelSelect');
    const tempSlider = document.getElementById('aiTemperatureSlider');
    const tempVal = document.getElementById('aiTemperatureValue');
    const statusLabel = document.getElementById('aiModelStatusLabel');
    const modelBadge = document.getElementById('aiModelBadge');
    const keyStatus = document.getElementById('aiProviderKeyStatus');
    const service = this.ai.service;
    const esc = (v) => this.workspaceEscape(v);

    // One-time migration from the panel's old, separate settings keys.
    const legacyProvider = localStorage.getItem('designforge_ai_provider');
    if (legacyProvider && !localStorage.getItem('designforge_ai_active_provider')) service.setActiveProvider(legacyProvider);
    localStorage.removeItem('designforge_ai_provider');
    localStorage.removeItem('designforge_ai_model');

    const savedTemp = localStorage.getItem('designforge_ai_temperature') || '0.2';
    const applyTemperature = (val) => {
      for (const provider of service.providers.values()) {
        if ('temperature' in provider) provider.temperature = val;
      }
    };
    if (tempSlider) {
      tempSlider.value = savedTemp;
      if (tempVal) tempVal.textContent = savedTemp;
      applyTemperature(parseFloat(savedTemp) || 0.2);
      tempSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value) || 0.2;
        if (tempVal) tempVal.textContent = val.toFixed(1);
        localStorage.setItem('designforge_ai_temperature', val);
        applyTemperature(val);
      });
    }

    const populateModelOptions = (p) => {
      if (!modelSelect) return;
      if (p === 'auto' || p === 'dual_reasoning') {
        const auto = service.getProvider('auto');
        const label = p === 'auto' ? (auto ? `Automatic → ${auto.label || auto.name}` : 'No provider connected') : 'OpenAI + Gemini (each uses its saved model)';
        modelSelect.innerHTML = `<option value="">${esc(label)}</option>`;
        modelSelect.disabled = true;
        return;
      }
      const current = service.providers.get(p)?.model || '';
      const options = this.providerModelList(p, current);
      modelSelect.innerHTML = options.length
        ? options.map(m => `<option value="${esc(m.id)}" ${m.id === current ? 'selected' : ''}>${esc(m.label)}</option>`).join('')
        : '<option value="">Load models in Settings</option>';
      modelSelect.disabled = false;
    };

    const updateAiStatusDisplay = (p) => {
      const provider = p === 'auto' || p === 'dual_reasoning' ? null : service.providers.get(p);
      const label = getHostedProvider(p)?.label
        || ROUTING_MODES.find(x => x.id === p)?.label
        || p;
      if (statusLabel) {
        const iconName = p === 'auto' ? 'Cpu' : p === 'dual_reasoning' ? 'Layers' : 'Globe';
        const icon = statusLabel.querySelector('[data-icon]');
        if (icon) icon.dataset.icon = iconName;
        const text = [...statusLabel.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
        if (text) text.textContent = ` ${label}`;
        else statusLabel.append(document.createTextNode(` ${label}`));
      }
      if (modelBadge) modelBadge.textContent = provider?.model || (p === 'auto' ? 'Auto' : p === 'dual_reasoning' ? 'Dual' : p);
      if (keyStatus) {
        const st = this.providerKeyStatus(p === 'auto' ? service.getProvider('auto')?.name : p);
        keyStatus.textContent = st.text;
        const banner = document.getElementById('aiNoProviderNotice');
        if (banner) banner.hidden = !!service.getProvider('auto')?.isConfigured || !!service.getProvider(p)?.isConfigured;
        keyStatus.style.color = st.kind === 'missing' ? 'var(--accent-rose, #f87171)' : 'var(--accent-green, #34d399)';
      }
      populateModelOptions(p);
    };

    /** Re-reads provider state (after Settings saves, or server defaults load). */
    this.syncAiPanelProvider = () => {
      if (!providerSelect) return;
      const active = service.activeProviderName;
      providerSelect.innerHTML = this.providerOptionsHtml(active, { includeRouting: true });
      providerSelect.value = active;
      updateAiStatusDisplay(active);
    };

    if (providerSelect) {
      this.syncAiPanelProvider();
      providerSelect.addEventListener('change', (e) => {
        this.ai.setProvider(e.target.value);
        updateAiStatusDisplay(e.target.value);
      });
    }

    if (modelSelect) {
      modelSelect.addEventListener('change', (e) => {
        const p = providerSelect?.value;
        if (!e.target.value || !service.providers.has(p)) return;
        service.configureProvider(p, { model: e.target.value });
        if (modelBadge) modelBadge.textContent = e.target.value;
      });
    }

    document.getElementById('btnAiConnectProvider')?.addEventListener('click', () => this.openWorkspaceSettings('security'));
    document.getElementById('btnAiManageKeys')?.addEventListener('click', () => this.openWorkspaceSettings('security'));

    // Live token meter and conversation cost under the prompt box.
    const promptBox = document.getElementById('aiPromptInput');
    if (promptBox && !this.tokenMeter) {
      this.tokenMeter = mountTokenMeter({ input: promptBox, connect: service.connect, getTarget: () => this.aiMeterTarget(), getSystem: () => this.aiMeterSystem() });
      const row = document.createElement('div');
      row.className = 'df-row ai-cost-row';
      const total = document.createElement('div');
      total.id = 'aiCostTotal';
      total.className = 'ai-cost-total';
      const calc = document.createElement('button');
      calc.type = 'button';
      calc.id = 'btnAiTokenCalculator';
      calc.className = 'menu-dropdown-btn-sm';
      calc.innerHTML = '<span data-icon="Calculator"></span> Token & cost calculator';
      calc.addEventListener('click', () => this.openTokenCalculator());
      row.append(total, calc);
      this.tokenMeter.el.insertAdjacentElement('afterend', row);
    }

    // Move any keys an older version kept in this browser to the server, then
    // learn which providers are connected and refresh the switcher.
    service.loadServerDefaults().then((loaded) => {
      this.syncAiPanelProvider();
      notifyUI('ai');
      for (const m of loaded?.migrated || []) {
        if (m.outcome === 'moved') this.showToast(`Your ${getHostedProvider(m.provider)?.label || m.provider} key was moved from this browser to the server (encrypted). ${m.message}`, 'success');
        else if (m.outcome === 'rejected') this.showToast(`Your saved ${getHostedProvider(m.provider)?.label || m.provider} key was rejected by the provider and removed from this browser. Paste a new one in Settings › AI.`, 'warning');
      }
    });
    this.handleAiConnectReturn();

    const btnTestAi = document.getElementById('btnTestAiConnection');
    const aiConnStatus = document.getElementById('aiConnectionStatus');
    if (btnTestAi) {
      btnTestAi.addEventListener('click', async () => {
        const currentProviderName = providerSelect?.value || this.ai.service.activeProviderName;
        if (aiConnStatus) {
          aiConnStatus.textContent = `Testing connection to ${currentProviderName.toUpperCase()}...`;
          aiConnStatus.style.color = 'var(--text-dim)';
        }
        try {
          const provider = this.ai.service.getProvider();
          if (!provider?.testConnection) throw new Error('Pick one provider to test, and connect it in Settings › AI.');
          const res = await provider.testConnection();
          if (aiConnStatus) {
            aiConnStatus.textContent = res.message;
            aiConnStatus.style.color = res.success ? 'var(--accent-green)' : 'var(--accent-rose)';
          }
        } catch (err) {
          if (aiConnStatus) {
            aiConnStatus.textContent = `Error: ${err.message}`;
            aiConnStatus.style.color = 'var(--accent-rose)';
          }
        }
      });
    }

    const privacySelect = document.getElementById('aiPrivacySelect');
    if (privacySelect) {
      privacySelect.value = this.ai.service.privacyMode;
      privacySelect.addEventListener('change', (e) => {
        this.ai.setPrivacyMode(e.target.value);
        this.syncAiPanelProvider?.();
      });
    }

    // AI Prompt suggestion pills
    document.querySelectorAll('.ai-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        const promptInput = document.getElementById('aiPromptInput');
        if (promptInput) {
          promptInput.value = pill.textContent.trim();
          promptInput.focus();
        }
      });
    });

    document.getElementById('btnAuditDesign')?.addEventListener('click', () => this.handleAuditDesign());
  }

  switchToAiTab() {
    this.openAiPanel();
  }

  openAiPanel() {
    const panel = document.getElementById('aiFloatingPanel');
    if (!panel) return;
    panel.hidden = false;
    const inspector = document.getElementById('rightSidebar');
    if (inspector) panel.style.setProperty('--right-inspector-width', `${inspector.offsetWidth}px`);
    document.querySelectorAll('.tool-btn[data-tool="ai"]').forEach(b => b.classList.add('active'));
    this.updateAiContext();
  }

  closeAiPanel() {
    const panel = document.getElementById('aiFloatingPanel');
    if (panel) panel.hidden = true;
    document.querySelectorAll('.tool-btn[data-tool="ai"]').forEach(b => b.classList.remove('active'));
  }

  toggleAIAssistant() {
    const panel = document.getElementById('aiFloatingPanel');
    if (panel && !panel.hidden) this.closeAiPanel();
    else this.openAiPanel();
  }

  updateAiContext() {
    const targetEl = document.getElementById('aiContextTarget');
    const subEl = document.getElementById('aiContextSub');
    if (!targetEl || !subEl) return;

    const page = this.engine.getActivePage();
    const selIds = this.engine.getSelection();

    if (selIds.length === 1) {
      const node = this.engine.getNode(selIds[0]);
      if (node) {
        targetEl.textContent = `Context: Selected "${node.name}" (${node.type})`;
        subEl.textContent = `Size: ${Math.round(node.transform.width)}×${Math.round(node.transform.height)} • ${page.name}`;
        return;
      }
    } else if (selIds.length > 1) {
      targetEl.textContent = `Context: Selected ${selIds.length} objects`;
      subEl.textContent = `Multi-selection • ${page.name}`;
      return;
    }

    const count = Object.keys(page.nodes).length;
    targetEl.textContent = `Context: Entire Document (${count} layers)`;
    subEl.textContent = `${this.doc.tokens?.length || 19} Design Tokens • ${page.name}`;
  }

  showMainCanvas() {
    const canvasContainer = document.querySelector('.main-workspace') || document.querySelector('.main-content-area') || document.querySelector('.canvas-container') || document.querySelector('main');
    if (canvasContainer) {
      canvasContainer.style.display = '';
    }
    document.querySelectorAll('.mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === 'design'));
    if (this.renderer) {
      this.renderer.render();
    }
  }

  // --- Assets & Pages Initializer ---
  initAssetsAndPages() {
    // Components from the selected design systems (one delegated listener).
    this.renderAssetsLibraries();
    this.updateAiDesignSystemSummary();
    const libraryHost = document.getElementById('assetsLibrarySections');
    libraryHost?.addEventListener('click', (event) => {
      const insert = event.target.closest('[data-insert-ref]');
      if (insert) {
        this.insertDesignSystemComponent(insert.dataset.insertRef);
        return;
      }
      if (event.target.closest('#btnAssetsChooseSystems')) this.openDesignSystemSelection();
    });
    libraryHost?.addEventListener('input', (event) => {
      if (event.target.id !== 'assetsLibrarySearch') return;
      const q = event.target.value.trim().toLowerCase();
      libraryHost.querySelectorAll('[data-asset-name]').forEach(card => {
        card.hidden = q && !card.dataset.assetName.includes(q);
      });
      libraryHost.querySelectorAll('details[data-asset-group]').forEach(group => {
        const visible = group.querySelectorAll('[data-asset-name]:not([hidden])').length;
        group.hidden = q && !visible;
        if (q && visible) group.open = true;
      });
    });
    document.getElementById('btnAiChooseDesignSystems')?.addEventListener('click', () => this.openDesignSystemSelection());

    // 1-Click Component Inserts
    document.querySelectorAll('.btn-insert-asset').forEach(btn => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.type;
        const coords = this.getCanvasCenter();
        this.handleShapeCreation(type === 'button' ? 'button' : 'frame', coords);
      });
    });

    // 1-Click Vector Shapes Inserts
    document.querySelectorAll('.shape-grid-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const shape = btn.dataset.insertShape;
        this.handleShapeCreation(shape, this.getCanvasCenter());
      });
    });

    // Add Token button
    document.getElementById('btnAddTokenBtn')?.addEventListener('click', async () => {
      const name = await this.showPromptModal({
        title: 'Add Design Token',
        subtitle: 'Enter token name (e.g. Color / Brand Primary or Spacing / 16):',
        defaultValue: 'Brand / Primary',
        icon: 'Box',
        presets: ['Brand / Primary', 'Brand / Accent', 'Surface / Raised', 'Text / Primary'],
        confirmText: 'Next →'
      });
      if (!name) return;
      const value = await this.showPromptModal({
        title: 'Define Token Value',
        subtitle: 'Enter hex color (#6366F1) or pixel dimension value:',
        defaultValue: '#6366F1',
        icon: 'Palette',
        presets: ['#6366F1', '#4F46E5', '#38BDF8', '#10B981', '16px', '24px'],
        confirmText: 'Save Token'
      });
      if (!value) return;

      const group = this.doc.tokens[0];
      if (group) {
        group.tokens.push({
          id: `token_${Date.now()}`,
          name,
          type: value.startsWith('#') ? 'color' : 'dimension',
          value
        });
        this.renderTokensList();
        this.storage.scheduleAutosave(this.doc);
        this.showToast(`Token "${name}" added`, 'success');
      }
    });

    // Add Page button
    document.getElementById('btnAddNewPage')?.addEventListener('click', async () => {
      await this.addNewPage();
    });
  }

  updatePagesList() {
    const container = document.getElementById('pagesListContainer');
    if (!container) return;

    let html = '';
    const activePage = this.engine.getActivePage();
    if (!activePage) return;
    const activeId = activePage.id;
    const pageLabel = document.getElementById('currentPageLabel');
    if (pageLabel) pageLabel.textContent = activePage.name || 'Page 1';

    for (const p of this.doc.pages) {
      const isActive = p.id === activeId;
      const count = Object.keys(p.nodes).length;
      html += `
        <div class="page-list-item ${isActive ? 'active' : ''}" data-page-id="${p.id}">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 13px;"><span data-icon="FileText"></span></span>
            <span>${p.name}</span>
            <span style="font-size: 10px; color: var(--text-dim);">(${count})</span>
          </div>
          <div class="page-actions-group">
            <button class="btn-icon-xs btn-page-dup" data-id="${p.id}" title="Duplicate page"><span data-icon="Copy"></span></button>
            <button class="btn-icon-xs btn-page-ren" data-id="${p.id}" title="Rename page"><span data-icon="Pencil"></span></button>
            ${this.doc.pages.length > 1 ? `<button class="btn-icon-xs btn-page-del" data-id="${p.id}" title="Delete page" aria-label="Delete page"><span data-icon="X"></span></button>` : ''}
          </div>
        </div>
      `;
    }

    container.innerHTML = html;

    // Attach listeners
    container.querySelectorAll('.page-list-item').forEach(item => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const pid = item.dataset.pageId;
        this.engine.setActivePage(pid);
        this.renderer.zoomToFit();
        this.updateRulers();
      });
    });

    container.querySelectorAll('.btn-page-dup').forEach(b => {
      b.addEventListener('click', () => {
        const clone = duplicatePageInDoc(this.doc, b.dataset.id);
        if (clone) {
          this.engine.setActivePage(clone.id);
        }
      });
    });

    container.querySelectorAll('.btn-page-ren').forEach(b => {
      b.addEventListener('click', async () => {
        const page = this.doc.pages.find(p => p.id === b.dataset.id);
        if (!page) return;
        const name = await this.showPromptModal({
          title: 'Rename Page',
          subtitle: 'Enter a new title for this page:',
          defaultValue: page.name,
          icon: 'Pencil',
          confirmText: 'Rename Page'
        });
        if (name && name.trim()) {
          renamePageInDoc(this.doc, b.dataset.id, name.trim());
          this.updatePagesList();
          const pLabel = document.getElementById('currentPageLabel');
          if (pLabel && this.engine.getActivePage()?.id === b.dataset.id) {
            pLabel.textContent = name.trim();
          }
          this.showToast(`Page renamed to "${name.trim()}"`, 'success');
        }
      });
    });

    container.querySelectorAll('.btn-page-del').forEach(b => {
      b.addEventListener('click', () => {
        if (confirm('Delete this page and all its layers?')) {
          deletePageFromDoc(this.doc, b.dataset.id);
          this.engine.setActivePage(this.doc.pages[0].id);
        }
      });
    });
  }

  bindEngineEvents() {
    this.engine.subscribe((eventType, detail) => {
      if (eventType === 'page-change') {
        this.updatePagesList();
      }
      this.renderer.render();
      this.updateLayersTree();
      this.updateInspector();
      this.updateAiContext();
      notifyUI('design-system');
      // Assets › local components follow the document's components (create, rename, undo…).
      const componentsKey = (this.doc.components || []).map(c => `${c.id}:${c.name}`).join('|');
      if (componentsKey !== this._componentsKey) {
        this._componentsKey = componentsKey;
        this.renderAssetsLibraries?.();
      }
      if (this.rightTabMode === 'prototype') this.updatePrototypePanel();
      if (this.rightTabMode === 'inspect') this.updateInspectPanel();
      if (this.rightTabMode === 'export') this.updateExportPanel();
      this.updateRulers();
      this.refreshCommentUi?.();
      this.maybeAutoVersion?.();
      this.collabClient?.scheduleDocSync();
      this.markActiveTabDirty(true);
      this.storage.scheduleAutosave(this.doc);

      // Update undo/redo buttons state
      const uBtn = document.getElementById('btnUndo');
      const rBtn = document.getElementById('btnRedo');
      if (uBtn) uBtn.style.opacity = this.engine.canUndo() ? '1' : '0.4';
      if (rBtn) rBtn.style.opacity = this.engine.canRedo() ? '1' : '0.4';

      // Update zoom indicator
      const zoomText = document.getElementById('zoomPercentText');
      if (zoomText) {
        zoomText.textContent = `${Math.round(this.renderer.zoom * 100)}%`;
      }
      const statusZoom = document.getElementById('statusZoomLevel');
      if (statusZoom) statusZoom.textContent = `${Math.round(this.renderer.zoom * 100)}%`;
    });
  }

  updateRulers() {
    const zoomPercent = `${Math.round(this.renderer.zoom * 100)}%`;
    const zoomText = document.getElementById('zoomPercentText');
    const statusZoom = document.getElementById('statusZoomLevel');
    if (zoomText) zoomText.textContent = zoomPercent;
    if (statusZoom) statusZoom.textContent = zoomPercent;

    const rh = document.getElementById('canvasRulerH');
    const rv = document.getElementById('canvasRulerV');
    if (!rh || !rv || !this.showRulers) return;

    if (this.rulerEngine) {
      this.rulerEngine.renderRulers();
    }
  }

  bindCanvasEvents() {
    const { canvas, renderer, engine } = this;
    this.canvasEventController?.abort();
    this.canvasEventController = new AbortController();
    const listenerOptions = { signal: this.canvasEventController.signal };

    // Wheel zooming & panning
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const factor = e.deltaY < 0 ? 1.15 : 0.85;
        renderer.setZoom(renderer.zoom * factor, e.clientX, e.clientY);
      } else {
        renderer.panBy(-e.deltaX, -e.deltaY);
      }
      this.updateRulers();
    }, { ...listenerOptions, passive: false });

    // Canvas Context Menu (Right-click)
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.openContextMenu(e.clientX, e.clientY, 'canvas');
    }, listenerOptions);

    const canvasWrapper = document.getElementById('canvasWrapper');
    canvasWrapper?.addEventListener('contextmenu', (e) => {
      if (e.target !== canvas && !e.target.closest('.tool-shelf, .mode-rail, .context-menu, .canvas-ruler, button, input')) {
        e.preventDefault();
        this.openContextMenu(e.clientX, e.clientY, 'canvas');
      }
    });

    canvas.addEventListener('mousedown', async (e) => {
      if (e.button === 2 || (e.button === 0 && e.ctrlKey)) return; // Right-click or Mac Ctrl+Click handled by contextmenu

      const isMiddle = e.button === 1;
      const isHand = this.isHandMode || this.currentTool === 'hand' || isMiddle;

      if (isHand) {
        this.dragState = { type: 'pan', startX: e.clientX, startY: e.clientY };
        canvas.style.cursor = 'grabbing';
        return;
      }

      // 0. Check interactive guide click/drag
      const hitGuide = this.rulerEngine?.hitTestGuide(e.clientX, e.clientY);
      if (hitGuide && !hitGuide.locked) {
        this.rulerEngine.selectedGuide = hitGuide;
        this.rulerEngine.startGuidePointerTracking(hitGuide, e.altKey);
        this.renderer.render();
        return;
      }

      const canvasCoords = renderer.screenToCanvas(e.clientX, e.clientY);

      // Pen, pencil, eyedropper and vector point editing
      if (this.drawingPointerDown(e, canvasCoords)) return;

      // Prototype mode: start dragging a connection from the selected layer
      if (e.button === 0 && renderer.showPrototypeLinks && this.currentTool === 'select') {
        const [sourceId, ...rest] = engine.getSelection();
        if (sourceId && !rest.length && hitConnectionHandle(engine.getActivePage(), sourceId, canvasCoords, renderer.zoom)) {
          renderer.pendingConnection = { sourceId, ...canvasCoords, targetId: null };
          return;
        }
        // Drag an existing connection's arrow end to re-point or remove it.
        const end = connectionEndAt(engine.getActivePage(), canvasCoords, renderer.zoom);
        if (end) {
          engine.setSelection([end.sourceId]);
          renderer.pendingConnection = { sourceId: end.sourceId, ...canvasCoords, startX: canvasCoords.x, startY: canvasCoords.y, targetId: null, editIndex: end.index };
          return;
        }
      }

      // Comment pins and the comment tool (threads open in a chat popover).
      if (this.handleCommentCanvasClick(canvasCoords.x, canvasCoords.y)) return;

      // 1.4 Freeflow Prototyping Click-to-Wire Mode
      if (this.freeflow?.active) {
        const hitId = renderer.hitTest(canvasCoords.x, canvasCoords.y);
        if (hitId) {
          const res = this.freeflow.pickNode(hitId);
          const picked = engine.getNode(hitId);
          if (res.action === 'source_selected') {
            engine.setSelection([hitId]);
            this.showToast(`Freeflow source: "${picked?.name || hitId}". Now click target frame.`, 'info', 1800);
          } else if (res.action === 'wired') {
            engine.setSelection([res.targetFrameId]);
            this.storage.scheduleAutosave(this.doc);
            this.showToast(`Wired → "${picked?.name || res.targetFrameId}" (Step ${res.status.stepCount}). Click next frame or Done.`, 'success', 2000);
          }
          this.updateFreeflowHud();
          this.updatePrototypePanel();
          renderer.render();
        }
        return;
      }

      // 1.5 Shape Builder Tool Interaction (§9.2, §32.4.K, §32.6.B)
      if (this.currentTool === 'shape_builder') {
        const selectedIds = engine.getSelection();
        if (selectedIds.length < 2) {
          this.showToast('Select 2 or more overlapping shapes to use Shape Builder.', 'warning');
          return;
        }
        this.dragState = {
          type: 'shape_builder',
          isSubtract: !!(e.altKey),
          touchedIds: new Set()
        };
        const rawHit = renderer.hitTest(canvasCoords.x, canvasCoords.y);
        if (rawHit && selectedIds.includes(rawHit)) {
          this.dragState.touchedIds.add(rawHit);
        }
        return;
      }

      // 2. Shape Creation Tools
      if (this.currentTool !== 'select') {
        this.dragState = {
          type: 'create',
          tool: this.currentTool,
          startX: canvasCoords.x,
          startY: canvasCoords.y,
          currentX: canvasCoords.x,
          currentY: canvasCoords.y
        };
        renderer.creationPreview = {
          tool: this.currentTool,
          x: canvasCoords.x,
          y: canvasCoords.y,
          width: 0,
          height: 0
        };
        return;
      }

      // 3. Resize handles, rotation zone (just outside a corner) and the
      //    optional pivot handle of a single selected layer.
      const selectedIds = engine.getSelection();
      const page = engine.getActivePage();
      if (selectedIds.length === 1) {
        const bounds = computeWorldBounds(page, selectedIds[0]);
        const node = engine.getNode(selectedIds[0]);
        if (node && !node.locked && renderer.showPivotHandle && renderer.hitTestPivot(canvasCoords.x, canvasCoords.y, bounds, node)) {
          const px = node.transform?.pivot?.x !== undefined ? node.transform.pivot.x : 0.5;
          const py = node.transform?.pivot?.y !== undefined ? node.transform.pivot.y : 0.5;
          this.dragState = {
            type: 'pivot',
            moved: false,
            nodeId: selectedIds[0],
            bounds,
            startPivot: { x: px, y: py },
            startX: canvasCoords.x,
            startY: canvasCoords.y
          };
          return;
        }

        const handle = node && !node.locked ? renderer.hitTestHandle(canvasCoords.x, canvasCoords.y, bounds) : null;
        if (handle) {
          this.dragState = {
            type: 'resize',
            handle,
            moved: false,
            nodeId: selectedIds[0],
            startBounds: { ...bounds },
            startTransform: { ...node.transform },
            initialTransforms: [{ id: node.id, transform: JSON.parse(JSON.stringify(node.transform)) }],
            startX: e.clientX,
            startY: e.clientY
          };
          return;
        }

        if (node && !node.locked && this.hitTestRotationZone(canvasCoords, bounds)) {
          const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
          this.dragState = {
            type: 'rotate',
            moved: false,
            nodeId: node.id,
            center,
            startAngle: Math.atan2(canvasCoords.y - center.y, canvasCoords.x - center.x),
            startRotation: node.transform?.rotation || 0,
            initialTransforms: [{ id: node.id, transform: JSON.parse(JSON.stringify(node.transform)) }]
          };
          return;
        }
      }

      // 4. Hit-test canvas objects
      const rawHitNodeId = renderer.hitTest(canvasCoords.x, canvasCoords.y);
      const isDeepSelect = !!(e.metaKey || e.ctrlKey);
      const hitNodeId = this.resolveSelectionTarget(rawHitNodeId, isDeepSelect);

      // Figma: dragging across the empty area of an unselected top-level
      // frame marquee-selects the layers inside it; a plain click (no drag)
      // still selects the frame. Drag the frame's name label to move it.
      if (hitNodeId && rawHitNodeId === hitNodeId && !e.shiftKey && !isDeepSelect && !e.altKey) {
        const hitNode = engine.getNode(hitNodeId);
        const frameBounds = computeWorldBounds(page, hitNodeId);
        const onLabel = canvasCoords.y < frameBounds.y;
        if (hitNode?.type === 'frame' && !hitNode.parentId && hitNode.childIds?.length &&
            !selectedIds.includes(hitNodeId) && !onLabel) {
          this.startMarquee(canvasCoords, { scopeId: hitNodeId, clickSelectId: hitNodeId, additive: false });
          return;
        }
      }

      if (hitNodeId) {
        // Shift-click on an already-selected layer deselects it, but only if
        // the mouse is released without dragging; Shift-drag moves on one axis.
        const shiftOnSelected = e.shiftKey && selectedIds.includes(hitNodeId);
        if (e.shiftKey && !shiftOnSelected) {
          engine.selectAdd(hitNodeId);
        } else if (!e.shiftKey && !selectedIds.includes(hitNodeId)) {
          engine.setSelection([hitNodeId]);
        }

        const node = engine.getNode(hitNodeId);
        if (node && !node.locked) {
          const movableIds = this.topLevelSelection(engine.getSelection()).filter(id => !engine.getNode(id)?.locked);
          this.dragState = {
            type: 'move',
            moved: false,
            pendingDeselectId: shiftOnSelected ? hitNodeId : null,
            altDuplicate: !!e.altKey,
            duplicated: false,
            startX: canvasCoords.x,
            startY: canvasCoords.y,
            pointer: { x: canvasCoords.x, y: canvasCoords.y },
            nodeIds: movableIds,
            initialTransforms: movableIds.map(id => ({ id, transform: JSON.parse(JSON.stringify(engine.getNode(id).transform)) })),
            startBounds: this.unionWorldBounds(page, movableIds),
            snapCandidates: this.getSnapCandidates(page, movableIds)
          };
        }
      } else {
        // Clicked empty canvas -> marquee selection (Shift adds to the selection)
        if (!e.shiftKey) engine.clearSelection();
        this.startMarquee(canvasCoords, { scopeId: null, clickSelectId: null, additive: e.shiftKey });
      }
    }, listenerOptions);

    window.addEventListener('mousemove', (e) => {
      const canvasCoords = renderer.screenToCanvas(e.clientX, e.clientY);

      // Broadcast live multiplayer cursor presence (throttled 30fps)
      this.collabClient?.broadcastPresence(canvasCoords, engine.getSelection());

      if (this.drawingPointerMove(e, canvasCoords)) return;

      const pending = renderer.pendingConnection;
      if (pending) {
        Object.assign(pending, canvasCoords, {
          targetId: connectionTargetAt(engine.getActivePage(), pending.sourceId, canvasCoords)
        });
        renderer.render();
        return;
      }

      if (!this.dragState) {
        // Guide hover detection for cursor feedback
        const hoverGuide = this.rulerEngine?.hitTestGuide(e.clientX, e.clientY);
        if (hoverGuide) {
          canvas.style.cursor = hoverGuide.type === 'horizontal' ? 'row-resize' : 'col-resize';
          this.rulerEngine.hoveredGuide = hoverGuide;
          renderer.render();
        } else if (this.rulerEngine?.hoveredGuide) {
          this.rulerEngine.hoveredGuide = null;
          canvas.style.cursor = '';
          renderer.render();
        }

        if (!hoverGuide && e.target === canvas) this.updateCanvasHoverCursor(canvas, canvasCoords);

        // Distance measurement on Alt / Option hover
        if (e.altKey && engine.getSelection().length > 0) {
          const hoveredId = renderer.hitTest(canvasCoords.x, canvasCoords.y);
          if (hoveredId && hoveredId !== engine.getSelection()[0]) {
            renderer.altMeasureActive = true;
            renderer.hoveredNodeId = hoveredId;
            renderer.render();
          } else if (renderer.altMeasureActive) {
            renderer.altMeasureActive = false;
            renderer.render();
          }
        } else if (renderer.altMeasureActive) {
          renderer.altMeasureActive = false;
          renderer.render();
        }
        return;
      }

      if (this.dragState.type === 'pan') {
        const dx = e.clientX - this.dragState.startX;
        const dy = e.clientY - this.dragState.startY;
        renderer.panBy(dx, dy);
        this.dragState.startX = e.clientX;
        this.dragState.startY = e.clientY;
        this.updateRulers();
        return;
      }

      if (this.dragState.type === 'create') {
        const ds = this.dragState;
        const end = this.constrainDraw(ds.tool, { x: ds.startX, y: ds.startY }, canvasCoords, e.shiftKey);
        ds.currentX = end.x;
        ds.currentY = end.y;
        renderer.creationPreview = {
          tool: ds.tool,
          x: Math.min(ds.startX, end.x),
          y: Math.min(ds.startY, end.y),
          width: Math.abs(end.x - ds.startX),
          height: Math.abs(end.y - ds.startY),
          startX: ds.startX, startY: ds.startY, endX: end.x, endY: end.y
        };
        renderer.render();
      } else if (this.dragState.type === 'move') {
        this.updateMoveDrag(e, canvasCoords);
      } else if (this.dragState.type === 'resize') {
        this.updateResizeDrag(e);
      } else if (this.dragState.type === 'rotate') {
        const ds = this.dragState;
        const node = engine.getNode(ds.nodeId);
        if (node?.transform) {
          const angle = Math.atan2(canvasCoords.y - ds.center.y, canvasCoords.x - ds.center.x);
          let deg = ds.startRotation + ((angle - ds.startAngle) * 180) / Math.PI;
          deg = e.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg);
          deg = ((deg + 180) % 360 + 360) % 360 - 180;
          node.transform.rotation = deg;
          ds.moved = true;
          renderer.render();
          this.updateInspector();
        }
      } else if (this.dragState.type === 'shape_builder') {
        const rawHit = renderer.hitTest(canvasCoords.x, canvasCoords.y);
        const selectedIds = engine.getSelection();
        if (rawHit && selectedIds.includes(rawHit)) {
          this.dragState.touchedIds.add(rawHit);
        }
      } else if (this.dragState.type === 'pivot') {
        const { bounds, nodeId } = this.dragState;
        const node = engine.getNode(nodeId);
        if (node && bounds.width > 0 && bounds.height > 0) {
          let px = (canvasCoords.x - bounds.x) / bounds.width;
          let py = (canvasCoords.y - bounds.y) / bounds.height;
          const snapPoints = [0, 0.5, 1];
          for (const sp of snapPoints) {
            if (Math.abs(px - sp) < 0.06) px = sp;
            if (Math.abs(py - sp) < 0.06) py = sp;
          }
          if (!node.transform) node.transform = {};
          node.transform.pivot = { x: Math.round(px * 100) / 100, y: Math.round(py * 100) / 100 };
          this.dragState.moved = true;
          renderer.render();
          this.updateInspector();
        }
      } else if (this.dragState.type === 'marquee') {
        renderer.marquee.currentX = canvasCoords.x;
        renderer.marquee.currentY = canvasCoords.y;
        this.applyMarqueeSelection();
        renderer.render();
      }
    }, listenerOptions);

    window.addEventListener('mouseup', (e) => {
      if (this.drawingPointerUp(e, renderer.screenToCanvas(e.clientX, e.clientY))) return;
      const pending = renderer.pendingConnection;
      if (pending) {
        renderer.pendingConnection = null;
        const source = engine.getNode(pending.sourceId);
        if (source && pending.editIndex !== undefined) {
          // Dropped on a frame: re-point; dropped on empty canvas: remove (as in Figma).
          const moved = Math.hypot(pending.x - (pending.startX ?? pending.x), pending.y - (pending.startY ?? pending.y)) > 4 / renderer.zoom;
          if (moved || pending.targetId) {
            engine.updateNode(source.id, { interactions: retargetInteraction(source.interactions, pending.editIndex, pending.targetId) },
              pending.targetId ? 'Change Prototype Destination' : 'Remove Prototype Connection');
            if (!pending.targetId) this.showToast('Connection removed. Undo with ⌘Z.', 'info', 1800);
            this.storage.scheduleAutosave(this.doc);
            this.updatePrototypePanel();
          }
        } else if (source && pending.targetId) {
          engine.updateNode(source.id, { interactions: connectInteractions(source.interactions, pending.targetId) }, 'Connect Prototype');
          this.storage.scheduleAutosave(this.doc);
          this.updatePrototypePanel();
        }
        renderer.render();
        return;
      }
      if (!this.dragState) return;

      if (this.dragState.type === 'shape_builder') {
        const selectedIds = engine.getSelection();
        const isSubtract = this.dragState.isSubtract;
        const op = isSubtract ? 'subtract' : 'union';
        if (selectedIds.length >= 2) {
          const groupId = this.engine.booleanGroup(selectedIds, op);
          if (groupId) {
            renderer.render();
            this.updateLayersTree();
            this.updateInspector();
            this.showToast(isSubtract ? 'Shape Builder: Subtracted overlapping region' : 'Shape Builder: Merged regions into shape', 'success');
          }
        }
      } else if (this.dragState.type === 'pivot') {
        if (this.dragState.moved) {
          const node = engine.getNode(this.dragState.nodeId);
          if (node?.transform?.pivot) {
            this.engine.updateNode(this.dragState.nodeId, { transform: { pivot: { ...node.transform.pivot } } }, 'Move Pivot Point');
          }
        }
      } else if (this.dragState.type === 'move') {
        renderer.snapGuides = [];
        const ds = this.dragState;
        if (ds.moved) {
          engine.commitTransforms(ds.initialTransforms, ds.duplicated ? 'Duplicate objects' : 'Move objects');
          this.reparentAfterDrag(ds.nodeIds, ds.pointer);
        } else if (ds.pendingDeselectId) {
          engine.selectToggle(ds.pendingDeselectId);
        }
        renderer.render();
      } else if (this.dragState.type === 'resize') {
        if (this.dragState.moved) engine.commitTransforms(this.dragState.initialTransforms, 'Resize object');
      } else if (this.dragState.type === 'rotate') {
        if (this.dragState.moved) engine.commitTransforms(this.dragState.initialTransforms, 'Rotate object');
      } else if (this.dragState.type === 'create') {
        const { tool, startX, startY, currentX, currentY } = this.dragState;
        const width = Math.abs(currentX - startX);
        const height = Math.abs(currentY - startY);
        const dragged = width >= 2 || height >= 2;
        const bounds = dragged ? {
          x: Math.min(startX, currentX),
          y: Math.min(startY, currentY),
          width,
          height
        } : null;
        renderer.creationPreview = null;
        if ((tool === 'line' || tool === 'arrow') && dragged) this.createLineNode(tool, { x: startX, y: startY }, { x: currentX, y: currentY });
        else this.handleShapeCreation(tool === 'arrow' ? 'line' : tool, { x: startX, y: startY }, bounds);
        this.setTool('select');
      } else if (this.dragState.type === 'marquee') {
        const ds = this.dragState;
        const m = renderer.marquee;
        const dragged = m && (Math.abs(m.currentX - m.startX) * renderer.zoom > 2 || Math.abs(m.currentY - m.startY) * renderer.zoom > 2);
        if (!dragged && ds.clickSelectId) engine.setSelection([ds.clickSelectId]);
        renderer.marquee = null;
        renderer.render();
      }

      this.dragState = null;
      canvas.style.cursor = this.isHandMode ? 'grab' : 'default';
    }, listenerOptions);

    window.addEventListener('keyup', (e) => {
      if (e.key === 'Alt' && renderer.altMeasureActive) {
        renderer.altMeasureActive = false;
        renderer.render();
      }
    }, listenerOptions);

    // Double click on canvas object
    canvas.addEventListener('dblclick', async (e) => {
      if (this.currentTool !== 'select' || this.penState) return; // pen double-click finishes the path
      // If already in Vector Edit Mode, double clicking anywhere exits it
      if (this.isVectorEditMode) {
        this.isVectorEditMode = false;
        this.renderer.isVectorEditMode = false;
        this.renderer.render();
        this.showToast('Exited Vector Edit Mode');
        return;
      }

      const coords = renderer.screenToCanvas(e.clientX, e.clientY);
      const hitId = renderer.hitTest(coords.x, coords.y);

      if (!hitId) return;

      const node = engine.getNode(hitId);
      if (!node) return;

      // 1. Text Layer: activate direct inline canvas text editing
      if (node.type === 'text') {
        engine.setSelection([hitId]);
        this.startInlineCanvasTextEdit(node, e.clientX, e.clientY);
        return;
      }

      const currentSelection = engine.getSelection();

      // 2. Container (Frame, Group, Boolean Group) with children:
      // If a container is currently selected, drill down into the child directly under cursor
      if (currentSelection.length === 1) {
        const selNode = engine.getNode(currentSelection[0]);
        if (selNode && selNode.childIds && selNode.childIds.length > 0) {
          let targetChildId = null;
          for (let i = selNode.childIds.length - 1; i >= 0; i--) {
            const cid = selNode.childIds[i];
            const match = renderer.hitTestRecursive(engine.getActivePage(), cid, coords.x, coords.y);
            if (match) {
              targetChildId = match;
              break;
            }
          }
          if (targetChildId) {
            engine.setSelection([targetChildId]);
            const childNode = engine.getNode(targetChildId);
            if (childNode?.type === 'text') {
              this.startInlineCanvasTextEdit(childNode, e.clientX, e.clientY);
            } else {
              this.showToast(`Selected: ${childNode?.name || 'Inner Layer'}`);
            }
            return;
          }
        }

        // If the selected node is already this shape, enter Vector Edit Mode (Figma behavior)
        if (currentSelection[0] === hitId && ['rectangle', 'ellipse', 'star', 'polygon', 'line', 'vector', 'boolean_group'].includes(selNode?.type)) {
          this.isVectorEditMode = true;
          this.renderer.isVectorEditMode = true;
          this.renderer.render();
          this.showToast(`Vector Edit Mode: editing ${selNode.name}. Press Esc to exit.`);
          return;
        }
      }

      // 3. Leaf Geometry Nodes (Vector, Rectangle, Ellipse, Star, Polygon, Line, Boolean Group):
      // Enter Vector Edit Mode (Figma P / Enter anchor points editing)
      if (['rectangle', 'ellipse', 'star', 'polygon', 'line', 'vector', 'boolean_group'].includes(node.type)) {
        engine.setSelection([hitId]);
        this.isVectorEditMode = true;
        this.renderer.isVectorEditMode = true;
        this.renderer.render();
        this.showToast(`Vector Edit Mode: editing ${node.name}. Press Esc to exit.`);
      } else if (node.childIds && node.childIds.length > 0) {
        this.drillInSelection();
      }
    }, listenerOptions);
  }

  // ---------------------------------------------------------------------
  // Figma-style canvas interaction helpers
  // ---------------------------------------------------------------------

  /** Drops any selected layer whose ancestor is also selected (moving the
   *  ancestor already moves it). */
  topLevelSelection(ids) {
    const page = this.engine.getActivePage();
    const set = new Set(ids);
    return ids.filter(id => {
      let p = page.nodes[id]?.parentId;
      while (p) {
        if (set.has(p)) return false;
        p = page.nodes[p]?.parentId;
      }
      return true;
    });
  }

  unionWorldBounds(page, ids) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const id of ids) {
      const b = computeWorldBounds(page, id);
      if (!b) continue;
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.width);
      maxY = Math.max(maxY, b.y + b.height);
    }
    if (!Number.isFinite(minX)) return null;
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  /** Layers a drag can snap to: the siblings and the parent frame of the
   *  dragged layer, or every top-level layer when it sits on the canvas. */
  getSnapCandidates(page, ids) {
    const first = page.nodes[ids[0]];
    if (!first) return page.rootIds;
    const parent = first.parentId ? page.nodes[first.parentId] : null;
    if (!parent) return page.rootIds;
    return [...(parent.childIds || []), parent.id];
  }

  /** True when a point lies just outside one of the selection's corners —
   *  where Figma shows the rotate cursor. */
  hitTestRotationZone(pt, bounds) {
    if (!bounds) return false;
    const reach = 24 / this.renderer.zoom;
    const inside = pt.x >= bounds.x && pt.x <= bounds.x + bounds.width &&
      pt.y >= bounds.y && pt.y <= bounds.y + bounds.height;
    if (inside) return false;
    const corners = [
      [bounds.x, bounds.y], [bounds.x + bounds.width, bounds.y],
      [bounds.x, bounds.y + bounds.height], [bounds.x + bounds.width, bounds.y + bounds.height]
    ];
    return corners.some(([cx, cy]) => Math.hypot(pt.x - cx, pt.y - cy) <= reach);
  }

  updateCanvasHoverCursor(canvas, pt) {
    if (this.isHandMode || this.currentTool === 'hand') return;
    if (this.currentTool !== 'select') {
      canvas.style.cursor = this.currentTool === 'text' ? 'text' : 'crosshair';
      return;
    }
    const sel = this.engine.getSelection();
    let cursor = 'default';
    if (sel.length === 1) {
      const node = this.engine.getNode(sel[0]);
      const bounds = computeWorldBounds(this.engine.getActivePage(), sel[0]);
      if (node && !node.locked) {
        const handle = this.renderer.hitTestHandle(pt.x, pt.y, bounds);
        if (handle) {
          cursor = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' }[handle];
        } else if (this.hitTestRotationZone(pt, bounds)) {
          cursor = ROTATE_CURSOR;
        }
      }
    }
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  }

  startMarquee(pt, { scopeId, clickSelectId, additive }) {
    this.dragState = {
      type: 'marquee',
      startX: pt.x,
      startY: pt.y,
      scopeId,
      clickSelectId,
      additive,
      baseSelection: additive ? this.engine.getSelection() : []
    };
    this.renderer.marquee = { startX: pt.x, startY: pt.y, currentX: pt.x, currentY: pt.y };
  }

  /** Live marquee selection: every visible, unlocked layer the rectangle
   *  touches — top-level layers, or the frame's children when the marquee
   *  started inside a frame. */
  applyMarqueeSelection() {
    const ds = this.dragState;
    const m = this.renderer.marquee;
    if (!ds || !m) return;
    const rect = {
      x: Math.min(m.startX, m.currentX),
      y: Math.min(m.startY, m.currentY),
      w: Math.abs(m.currentX - m.startX),
      h: Math.abs(m.currentY - m.startY)
    };
    if (rect.w * this.renderer.zoom <= 2 && rect.h * this.renderer.zoom <= 2) return;
    const page = this.engine.getActivePage();
    const candidates = ds.scopeId ? (page.nodes[ds.scopeId]?.childIds || []) : page.rootIds;
    const hits = candidates.filter(id => {
      const n = page.nodes[id];
      if (!n || n.visible === false || n.locked) return false;
      const b = computeWorldBounds(page, id);
      return b && b.x <= rect.x + rect.w && b.x + b.width >= rect.x &&
        b.y <= rect.y + rect.h && b.y + b.height >= rect.y;
    });
    const next = ds.additive ? [...new Set([...ds.baseSelection, ...hits])] : hits;
    const current = this.engine.getSelection();
    if (next.length !== current.length || next.some((id, i) => id !== current[i])) {
      this.engine.setSelection(next);
    }
  }

  /** Move drag: 3px dead-zone, Alt duplicates, Shift locks the axis,
   *  snaps to sibling edges/centres and keeps positions on whole pixels. */
  updateMoveDrag(e, pt) {
    const ds = this.dragState;
    const engine = this.engine;
    const renderer = this.renderer;
    ds.pointer = { x: pt.x, y: pt.y };
    let dx = pt.x - ds.startX;
    let dy = pt.y - ds.startY;
    if (!ds.moved) {
      if (Math.hypot(dx, dy) * renderer.zoom < 3) return;
      ds.moved = true;
      if (ds.altDuplicate) {
        const copies = engine.duplicateNodes(ds.nodeIds, { offset: 0, rename: false });
        if (copies.length) {
          ds.duplicated = true;
          ds.nodeIds = copies;
          ds.initialTransforms = copies.map(id => ({ id, transform: JSON.parse(JSON.stringify(engine.getNode(id).transform)) }));
        }
      }
    }

    let lockX = false;
    let lockY = false;
    if (e.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) { dy = 0; lockY = true; } else { dx = 0; lockX = true; }
    }

    let guides = [];
    const page = engine.getActivePage();
    if (ds.startBounds && !e.ctrlKey) {
      const moved = { ...ds.startBounds, x: ds.startBounds.x + dx, y: ds.startBounds.y + dy };
      const snap = findSnapGuides(page, moved, ds.nodeIds, 6 / renderer.zoom, ds.snapCandidates);
      if (snap.snapX !== null && !lockX) dx = snap.snapX - ds.startBounds.x;
      if (snap.snapY !== null && !lockY) dy = snap.snapY - ds.startBounds.y;
      guides = snap.guides.filter(g => (g.type === 'vertical' ? !lockX : !lockY));
    }

    for (const { id, transform } of ds.initialTransforms) {
      const n = engine.getNode(id);
      if (!n?.transform) continue;
      n.transform.x = Math.round(transform.x + dx);
      n.transform.y = Math.round(transform.y + dy);
    }
    renderer.snapGuides = guides;
    renderer.render();
  }

  /** Resize drag: Shift keeps the aspect ratio, Alt/Option resizes from the
   *  centre, sizes stay on whole pixels (min 1px). */
  updateResizeDrag(e) {
    this.lastPointerEvent = e;
    const ds = this.dragState;
    const renderer = this.renderer;
    const { handle, nodeId, startTransform: st } = ds;
    const node = this.engine.getNode(nodeId);
    if (!node) return;
    const deltaX = (e.clientX - ds.startX) / renderer.zoom;
    const deltaY = (e.clientY - ds.startY) / renderer.zoom;
    if (deltaX || deltaY) ds.moved = true;

    const fromCenter = e.altKey;
    const k = fromCenter ? 2 : 1;
    const ratio = st.width / Math.max(1, st.height);
    let w = st.width;
    let h = st.height;
    if (handle.includes('e')) w = st.width + deltaX * k;
    if (handle.includes('w')) w = st.width - deltaX * k;
    if (handle.includes('s')) h = st.height + deltaY * k;
    if (handle.includes('n')) h = st.height - deltaY * k;

    if (e.shiftKey) {
      if (handle.length === 2) {
        if (Math.abs(w / Math.max(1, st.width) - 1) >= Math.abs(h / Math.max(1, st.height) - 1)) h = w / ratio;
        else w = h * ratio;
      } else if (handle === 'e' || handle === 'w') {
        h = w / ratio;
      } else {
        w = h * ratio;
      }
    }
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));

    let x;
    let y;
    if (fromCenter) {
      x = st.x + (st.width - w) / 2;
      y = st.y + (st.height - h) / 2;
    } else {
      x = handle.includes('w') ? st.x + (st.width - w) : st.x;
      y = handle.includes('n') ? st.y + (st.height - h) : st.y;
      if (e.shiftKey && (handle === 'e' || handle === 'w')) y = st.y + (st.height - h) / 2;
      if (e.shiftKey && (handle === 'n' || handle === 's')) x = st.x + (st.width - w) / 2;
    }

    node.transform.width = w;
    node.transform.height = h;
    node.transform.x = Math.round(x);
    node.transform.y = Math.round(y);
    this.applyChildConstraints(node, st, ds);
    renderer.render();
    this.updateInspector();
  }

  /** Moves or stretches a resized frame's children by their constraints (⌘ ignores them). */
  applyChildConstraints(node, startTransform, ds) {
    if (!usesConstraints(node) || !node.childIds?.length) return;
    const page = this.engine.getActivePage();
    if (!ds.childStart) {
      ds.childStart = node.childIds.filter(id => page.nodes[id]?.transform)
        .map(id => ({ id, transform: JSON.parse(JSON.stringify(page.nodes[id].transform)) }));
      ds.initialTransforms.push(...ds.childStart.map(c => ({ id: c.id, transform: JSON.parse(JSON.stringify(c.transform)) })));
    }
    const sizeNow = { width: node.transform.width, height: node.transform.height };
    const ignore = this.lastPointerEvent?.metaKey || this.lastPointerEvent?.ctrlKey;
    const next = ignore ? ds.childStart : constrainedChildTransforms(ds.childStart, startTransform, sizeNow, page.nodes);
    for (const { id, transform } of next) Object.assign(page.nodes[id].transform, transform);
  }

  /** Width/height edits from the inspector, applying children's constraints in the same undo step. */
  resizeWithConstraints(node, patch, label) {
    const page = this.engine.getActivePage();
    const updates = [{ nodeId: node.id, patch }];
    if (usesConstraints(node) && node.childIds?.length) {
      const start = node.childIds.filter(id => page.nodes[id]?.transform).map(id => ({ id, transform: page.nodes[id].transform }));
      const next = constrainedChildTransforms(start, node.transform,
        { width: patch.transform.width ?? node.transform.width, height: patch.transform.height ?? node.transform.height }, page.nodes);
      updates.push(...next.map(({ id, transform }) => ({ nodeId: id, patch: { transform } })));
    }
    this.engine.updateNodes(updates, label);
  }

  /** Topmost top-level frame (free-form, not auto-layout) under a point. */
  findDropFrame(page, pt, excludeIds = []) {
    const exclude = new Set(excludeIds);
    for (let i = page.rootIds.length - 1; i >= 0; i--) {
      const id = page.rootIds[i];
      const n = page.nodes[id];
      if (!n || exclude.has(id) || n.type !== 'frame' || n.visible === false || n.locked) continue;
      if (n.layout && n.layout.mode && n.layout.mode !== 'none') continue;
      const b = computeWorldBounds(page, id);
      if (pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height) return id;
    }
    return null;
  }

  /** After a drag, layers dropped onto a frame move into it and layers
   *  dragged out of their frame move onto the canvas (Figma behaviour).
   *  Layers inside groups, components or auto-layout keep their parent. */
  reparentAfterDrag(nodeIds, pointer) {
    if (!pointer || !nodeIds?.length) return;
    const page = this.engine.getActivePage();
    const target = this.findDropFrame(page, pointer, nodeIds);
    const targetBounds = target ? computeWorldBounds(page, target) : { x: 0, y: 0 };
    const changes = [];
    for (const id of nodeIds) {
      const n = page.nodes[id];
      if (!n) continue;
      const parent = n.parentId ? page.nodes[n.parentId] : null;
      const freeParent = !parent || (parent.type === 'frame' && !parent.parentId &&
        (!parent.layout || !parent.layout.mode || parent.layout.mode === 'none'));
      if (!freeParent || (n.parentId || null) === target) continue;
      const wb = computeWorldBounds(page, id);
      // A top-level frame only nests when it is dropped wholly inside another frame.
      if (n.type === 'frame' && !n.parentId && target) {
        const fits = wb.x >= targetBounds.x && wb.y >= targetBounds.y &&
          wb.x + wb.width <= targetBounds.x + targetBounds.width &&
          wb.y + wb.height <= targetBounds.y + targetBounds.height;
        if (!fits) continue;
      }
      changes.push({ nodeId: id, newParentId: target, x: Math.round(wb.x - targetBounds.x), y: Math.round(wb.y - targetBounds.y) });
    }
    if (changes.length) {
      this.engine.reparentNodes(changes, target ? 'Move into frame' : 'Move out of frame');
      this.updateLayersTree?.();
    }
  }

  /** Next "Base N" layer name on the active page (Figma numbers new layers). */
  nextLayerName(base) {
    const page = this.engine.getActivePage();
    const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`);
    let max = 0;
    for (const n of Object.values(page.nodes)) {
      const m = re.exec(n?.name || '');
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `${base} ${max + 1}`;
  }

  /** Width/height a text layer needs to show its content without wrapping. */
  measureTextBox(text) {
    const size = text.fontSize || 16;
    const lineHeight = size * (text.lineHeight || 1.3);
    const lines = String(text.content || '').split('\n');
    let width = size * 0.6;
    const ctx = this.renderer?.ctx;
    if (ctx) {
      ctx.save();
      ctx.font = `${text.fontWeight || '400'} ${size}px ${text.fontFamily || 'Inter, sans-serif'}`;
      for (const line of lines) width = Math.max(width, ctx.measureText(line).width);
      ctx.restore();
    } else {
      for (const line of lines) width = Math.max(width, line.length * size * 0.55);
    }
    return { width: Math.ceil(width) + 2, height: Math.ceil(lines.length * lineHeight) };
  }

  /**
   * In-place text editing (Figma): Enter adds a line, Esc / ⌘Enter / clicking
   * away commits. Emptying a text layer deletes it. For a layer the text tool
   * just placed (options.isNew) the whole create-and-type is one undo step.
   */
  startInlineCanvasTextEdit(node, clientX, clientY, options = {}) {
    if (!node || node.type !== 'text') return;
    const { isNew = false } = options;

    let existing = document.getElementById('canvasInlineTextEditor');
    if (existing) existing.blur();
    existing = document.getElementById('canvasInlineTextEditor');
    if (existing) existing.remove();

    const renderer = this.renderer;
    const page = this.engine.getActivePage();
    const bounds = computeWorldBounds(page, node.id);
    if (!bounds) return;
    const nodeId = node.id;
    const originalContent = node.text?.content || '';
    const originalName = node.name;
    const autoNamed = isNew || originalName === 'Text' || originalName === originalContent ||
      originalName === originalContent.split('\n')[0].slice(0, 40);

    const p1 = renderer.canvasToScreen(bounds.x, bounds.y);
    const zoom = renderer.zoom;
    const fontPx = (node.text?.fontSize || 16) * zoom;

    const textarea = document.createElement('textarea');
    textarea.id = 'canvasInlineTextEditor';
    textarea.value = originalContent;
    textarea.spellcheck = false;
    Object.assign(textarea.style, {
      position: 'fixed',
      left: `${Math.round(p1.x) - 1}px`,
      top: `${Math.round(p1.y) - 1}px`,
      zIndex: '1000',
      background: 'transparent',
      color: node.text?.color || '#ffffff',
      caretColor: node.text?.color || '#ffffff',
      fontFamily: node.text?.fontFamily || 'Inter, sans-serif',
      fontSize: `${fontPx}px`,
      fontWeight: node.text?.fontWeight || '400',
      lineHeight: String(node.text?.lineHeight || 1.3),
      textAlign: node.text?.textAlign || 'left',
      border: '1px solid #0d99ff',
      borderRadius: '0',
      padding: '0',
      margin: '0',
      outline: 'none',
      resize: 'none',
      overflow: 'hidden',
      whiteSpace: 'pre',
      boxSizing: 'content-box'
    });
    const fit = () => {
      const box = this.measureTextBox({ ...node.text, content: textarea.value || ' ' });
      textarea.style.width = `${Math.max(box.width * zoom, fontPx * 0.6) + 4}px`;
      textarea.style.height = `${box.height * zoom}px`;
    };
    // Hide the canvas copy while the editor shows the live text.
    const hiddenColor = node.text?.color;
    if (node.text) node.text.color = 'rgba(0,0,0,0)';
    renderer.render();
    fit();
    textarea.addEventListener('input', fit);

    document.body.appendChild(textarea);
    textarea.focus();
    if (isNew) textarea.setSelectionRange(0, 0); else textarea.select();

    let committed = false;
    const commit = () => {
      if (committed) return;
      committed = true;
      const val = textarea.value;
      textarea.remove();
      const live = this.engine.getNode(nodeId);
      if (live?.text) live.text.color = hiddenColor;
      if (!live) return;

      if (!val.trim()) {
        if (isNew) this.engine.revertLast();
        else this.engine.deleteNodes([nodeId], 'Delete empty text');
        this.engine.clearSelection();
      } else {
        const box = this.measureTextBox({ ...live.text, content: val });
        const name = autoNamed ? val.split('\n')[0].slice(0, 40) : originalName;
        if (isNew) {
          // Replace the placeholder with the finished layer as a single "Create text" step.
          const finalNode = JSON.parse(JSON.stringify(live));
          finalNode.text.content = val;
          finalNode.name = name;
          finalNode.transform.width = box.width;
          finalNode.transform.height = box.height;
          this.engine.revertLast();
          this.engine.addNode(finalNode, finalNode.parentId || null, 'Create text');
        } else if (val !== originalContent) {
          this.engine.updateNode(nodeId, {
            name,
            text: { content: val },
            transform: { width: Math.max(live.transform.width, box.width), height: box.height }
          }, 'Edit text');
        }
        this.engine.setSelection([nodeId]);
      }
      renderer.render();
      this.updateLayersTree?.();
      this.updateInspector?.();
    };

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        commit();
      }
      e.stopPropagation();
    });
    textarea.addEventListener('blur', commit);
  }

  /** Readable default text colour for a new text layer on this parent. */
  defaultTextColorFor(parentId) {
    const parent = parentId ? this.engine.getNode(parentId) : null;
    const fill = parent?.style?.fills?.find(f => f?.type === 'solid' && f.visible !== false);
    const hex = /^#([0-9a-f]{6})$/i.exec(fill?.color || '')?.[1];
    if (!hex) return '#f8fafc';
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#000000' : '#f8fafc';
  }

  /**
   * Creates the layer for a drawing tool. Like Figma, a layer drawn on top of
   * a frame goes inside that frame (with frame-relative coordinates), new
   * layers get numbered names ("Rectangle 2"), and the text tool opens the
   * in-place editor straight away.
   */
  handleShapeCreation(tool, coords, bounds = null) {
    let node;
    const page = this.engine.getActivePage();
    const worldX = Math.round(bounds?.x ?? coords.x);
    const worldY = Math.round(bounds?.y ?? coords.y);
    const parentId = ['slice', 'section'].includes(tool) ? null : this.findDropFrame(page, { x: worldX, y: worldY });
    const origin = parentId ? computeWorldBounds(page, parentId) : { x: 0, y: 0 };
    const x = Math.round(worldX - origin.x);
    const y = Math.round(worldY - origin.y);
    const width = Math.max(1, Math.round(bounds?.width || 0));
    const height = Math.max(1, Math.round(bounds?.height || 0));
    const transform = (defaultWidth, defaultHeight) => ({
      x,
      y,
      width: bounds ? width : defaultWidth,
      height: bounds ? height : defaultHeight
    });

    if (tool === 'frame') {
      node = createNode('frame', { name: this.nextLayerName('Frame'), transform: transform(100, 100) });
    } else if (tool === 'section') {
      node = createNode('section', { name: this.nextLayerName('Section'), transform: transform(360, 240) });
    } else if (tool === 'slice') {
      node = createNode('slice', { name: this.nextLayerName('Slice'), transform: transform(100, 100) });
    } else if (tool === 'rectangle') {
      node = createNode('rectangle', { name: this.nextLayerName('Rectangle'), transform: transform(100, 100) });
    } else if (tool === 'ellipse') {
      node = createNode('ellipse', { name: this.nextLayerName('Ellipse'), transform: transform(100, 100) });
    } else if (tool === 'line') {
      node = createNode('line', { name: this.nextLayerName('Line'), transform: transform(100, 1) });
    } else if (tool === 'star') {
      node = createNode('star', { name: this.nextLayerName('Star'), transform: transform(100, 100) });
    } else if (tool === 'polygon') {
      node = createNode('polygon', { name: this.nextLayerName('Polygon'), transform: transform(100, 100) });
    } else if (tool === 'image') {
      node = createNode('image', { name: this.nextLayerName('Image'), transform: transform(240, 160) });
    } else if (tool === 'text') {
      const fontSize = 16;
      node = createNode('text', {
        name: 'Text',
        transform: { x, y, width: bounds ? width : 8, height: Math.round(fontSize * 1.3) },
        text: { content: '', fontSize, fontWeight: '400', lineHeight: 1.3, color: this.defaultTextColorFor(parentId) }
      });
      this.engine.addNode(node, parentId, 'Create text');
      const screen = this.renderer.canvasToScreen(worldX, worldY);
      this.startInlineCanvasTextEdit(this.engine.getNode(node.id), screen.x, screen.y, { isNew: true });
      return;
    } else if (tool === 'button') {
      node = createNode('button', { name: 'Button / Primary', transform: transform(140, 44) });
      const txt = createNode('text', {
        parentId: node.id,
        name: 'Button Label',
        transform: { x: 0, y: 0, width: 100, height: 20 },
        text: { content: 'Action Button', fontSize: 14, fontWeight: '600', color: '#ffffff', textAlign: 'center' }
      });
      node.childIds = [];
      this.engine.addNode(node, parentId, 'Create Button Component');
      this.engine.addNode(txt, node.id, 'Create Button Label');
      this.engine.setSelection([node.id]);
      return;
    }

    if (node) {
      this.engine.addNode(node, parentId, `Create ${node.name}`);
    }
  }

  setTool(tool) {
    const previousTool = this.currentTool;
    this.currentTool = tool;
    // Comment mode shows the comments list, as in Figma.
    if (tool === 'comment' && previousTool !== 'comment') this.toggleCommentsPanel?.(true);
    else if (tool !== 'comment' && previousTool === 'comment') this.toggleCommentsPanel?.(false);
    document.querySelectorAll('.tool-btn').forEach(btn => {
      if (btn.dataset.tool === 'ai') return; // reflects the AI panel, not a canvas tool
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    document.querySelectorAll('.tool-menu-group').forEach(group => {
      const tools = group.dataset.toolGroup.split(',');
      group.classList.toggle('has-active-tool', tools.includes(tool));
      group.classList.remove('open');
      group.querySelector('.tool-group-toggle')?.setAttribute('aria-expanded', 'false');
    });

    // Update Axiom Status Bar Tool Hint (Section 3.1 & 3.2)
    const hints = {
      select: 'Tool: Select / Move (V) • Hold Space to Pan Canvas',
      scale: 'Tool: Scale (K)',
      hand: 'Tool: Hand / Pan Canvas (H or hold Space)',
      frame: 'Tool: Frame / Artboard (F) • Click & drag on canvas',
      section: 'Tool: Section Tool (⇧S) • Group visual frames',
      slice: 'Tool: Slice / Export Region (S)',
      rectangle: 'Tool: Rectangle (R) • Click & drag',
      ellipse: 'Tool: Ellipse (O) • Click & drag',
      line: 'Tool: Line (L) • Drag; Shift snaps to 45°',
      pen: 'Tool: Pen (P) • Click to add points, drag for curves, click the first point or press Enter to finish',
      pencil: 'Tool: Pencil (⇧P) • Drag to draw freehand',
      arrow: 'Tool: Arrow (⇧L) • Drag; Shift snaps to 45°',
      eyedropper: 'Pick color (I) • Click anywhere on the canvas',
      star: 'Tool: Star Shape',
      polygon: 'Tool: Polygon / Triangle Shape',
      shape_builder: 'Tool: Shape Builder (⇧M) • Drag across overlapping shapes to merge (hold Alt to subtract)',
      text: 'Tool: Text (T) • Click canvas to type',
      comment: 'Tool: Comment (C) • Click canvas to pin review note',
      ai: 'AI Assistant (⌘J)'
    };
    const hintEl = document.getElementById('statusToolHint');
    if (hintEl) hintEl.textContent = hints[tool] || `Tool: ${tool}`;

    if (tool === 'frame') {
      this.showFrameDevicePicker();
    } else {
      this.hideFrameDevicePicker();
    }

    if (tool === 'shape_builder') {
      const sel = this.engine.getSelection();
      if (sel.length < 2) {
        this.showToast('Shape Builder: Select 2 or more overlapping shapes to merge or subtract', 'info');
      } else {
        this.showToast('Shape Builder: Drag across regions to merge, hold Alt to subtract', 'info');
      }
    }
  }

  /** A new frame of a device's size, to the right of the page's frames. */
  createDeviceFrameOnArtboard(name, width, height, { deviceId } = {}) {
    const page = this.engine.getActivePage();
    let nextX = 80;
    let nextY = 80;
    if (page && Array.isArray(page.rootIds) && page.rootIds.length > 0) {
      let maxRight = 0;
      for (const rid of page.rootIds) {
        const n = page.nodes[rid];
        if (n && n.transform) {
          maxRight = Math.max(maxRight, (n.transform.x || 0) + (n.transform.width || 0));
        }
      }
      nextX = maxRight + 80;
    }

    const frame = createNode('frame', {
      name: deviceId ? name : `${name} ${width}×${height}`,
      transform: { x: Math.round(nextX), y: Math.round(nextY), width: Math.max(50, Number(width) || 360), height: Math.max(50, Number(height) || 240) },
      style: { fills: [{ type: 'solid', color: '#FFFFFF', opacity: 1 }], cornerRadius: 0 },
      ...(deviceId ? { metadata: { device: deviceId } } : {})
    });
    this.engine.addNode(frame, null, `Create ${name} Frame`);
    this.engine.setSelection([frame.id]);
    this.hideFrameDevicePicker();
    this.setTool('select');
    this.renderer.render();
    this.updateInspector();
    this.storage.scheduleAutosave(this.doc);
    this.showToast(`Created ${name} (${width}×${height}) frame`, 'success', 1800);
    return frame;
  }

  hideFrameDevicePicker() {
    if (!this.framePickerOpen) return;
    this.framePickerOpen = false;
    this.updateInspector();
  }

  /** Frame tool: the device list replaces the inspector until a frame is made or it is closed. */
  showFrameDevicePicker() {
    this.framePickerOpen = true;
    if (this.rightTabMode && this.rightTabMode !== 'design') this.rightSidebarModeSwitcher?.('design');
    this.updateInspector();
  }

  normalizeHexColor(value, fallback = '#3B82F6') {
    const color = String(value || '').trim();
    return /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)
      ? color.toUpperCase()
      : fallback;
  }

  getDocumentColorPalette() {
    return collectDocumentColors(this.doc);
  }

  getDocumentColorTokens() {
    return (this.doc.tokens || []).flatMap(group =>
      (group.tokens || []).filter(token =>
        token.type === 'color' &&
        /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(String(token.value))
      ).map(token => ({ name: token.name, value: token.value }))
    );
  }

  openPageColorPicker(targetElement, page) {
    const initialColor = this.normalizeHexColor(page.background, '#090D16');
    let committedColor = initialColor;
    this.colorPicker.open({
      targetElement,
      initialColor,
      documentColors: this.getDocumentColorPalette(),
      designTokens: this.getDocumentColorTokens(),
      onInput: color => {
        page.background = color;
        this.updateInspector();
        this.renderer.render();
        this.refreshOpenPrototypePreview();
      },
      onChange: color => {
        committedColor = this.normalizeHexColor(color, committedColor);
        page.background = committedColor;
        this.updateInspector();
        this.renderer.render();
        this.storage.scheduleAutosave(this.doc);
        this.refreshOpenPrototypePreview();
      }
    });
  }

  openNodeColorPicker(targetElement, color, options) {
    const initialColor = this.normalizeHexColor(color, '#3B82F6');
    let committedColor = initialColor;
    const syncColorControls = nextColor => {
      // Inspector swatches are drawn by the kit: the preview already changed the node, so just re-render.
      if (targetElement.closest('#inspectorProperties')) { this.updateInspector(); return; }
      if (options.gradient && options.gradient.type?.includes('gradient')) {
        const stops = options.gradient.stops || [];
        targetElement.style.background = `linear-gradient(135deg, ${stops[0]?.color || '#334155'}, ${stops[1]?.color || '#8B5CF6'})`;
      } else {
        targetElement.style.background = nextColor;
      }
      const input = targetElement.closest('.props-row')?.querySelector('input');
      if (input && !options.gradient) input.value = nextColor;
    };
    this.colorPicker.open({
      targetElement,
      initialColor,
      documentColors: this.getDocumentColorPalette(),
      designTokens: this.getDocumentColorTokens(),
      contrastBackground: this.engine.getActivePage()?.background || '#090D16',
      mode: options.mode || (options.gradient ? 'gradient' : 'solid'),
      gradient: options.gradient || null,
      activeStopIndex: options.activeStopIndex || 0,
      onInput: nextColor => {
        const previewColor = this.normalizeHexColor(nextColor, committedColor);
        if (options.preview) options.preview(previewColor);
        syncColorControls(previewColor);
        this.renderer.render();
        this.refreshOpenPrototypePreview();
      },
      onChange: nextColor => {
        const colorToCommit = this.normalizeHexColor(nextColor, committedColor);
        if (options.preview) options.preview(committedColor);
        syncColorControls(colorToCommit);
        if (colorToCommit !== committedColor && options.commit) {
          this.engine.updateNode(options.node.id, options.commit(colorToCommit), options.description);
          committedColor = colorToCommit;
        }
      },
      onGradientChange: nextGradient => {
        if (options.onGradientChange) {
          options.onGradientChange(nextGradient);
          syncColorControls();
          this.renderer.render();
          this.refreshOpenPrototypePreview();
        }
      }
    });
  }

  // --- Design-system selection (any combination of project system + libraries) ---

  /** Opens Design System › Libraries, where the combination is chosen. */
  openDesignSystemSelection() {
    this.showWorkspaceView?.('editor');
    this.setAxiomMode('system');
    this.dsUi.renderView('libraries');
    document.querySelectorAll('#dsNavList .ds-nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === 'libraries'));
    document.getElementById('dsSelectionCard')?.scrollIntoView({ block: 'start' });
  }

  /** Called after the selection changes: refresh every view that depends on it. */
  onDesignSystemSelectionChanged() {
    this.renderAssetsLibraries();
    this.updateAiDesignSystemSummary();
    this.markActiveTabDirty?.(true);
    this.storage?.scheduleAutosave?.(this.doc);
  }

  updateAiDesignSystemSummary() {
    const el = document.getElementById('aiDesignSystemSummary');
    if (!el) return;
    const ctx = buildDesignSystemContext({ registry: this.dsRegistry, doc: this.doc });
    el.textContent = `❖ ${describeDesignSystemSelection(ctx.selection)} · ${ctx.componentRefs.length} components · ${ctx.tokens.length} tokens`;
    el.title = 'The AI assistant builds wireframes only from these design systems';
  }

  /** Assets panel: components of the selected design systems, grouped by system. */
  renderAssetsLibraries() {
    const host = document.getElementById('assetsLibrarySections');
    if (!host || !this.dsRegistry) return;
    const esc = (v) => this.workspaceEscape(v);
    const ctx = buildDesignSystemContext({ registry: this.dsRegistry, doc: this.doc });
    const card = (ref, name, desc) => `
      <div class="asset-card" data-asset-name="${esc(`${name} ${ref}`.toLowerCase())}">
        <div class="asset-card-title"><span data-icon="Box" data-icon-size="13"></span> ${esc(name)}</div>
        ${desc ? `<div class="asset-card-desc">${esc(desc)}</div>` : ''}
        <button class="btn-insert-asset" type="button" data-insert-ref="${esc(ref)}">Insert</button>
      </div>`;
    const groups = [];
    const own = [...ctx.projectComponents, ...ctx.localComponents];
    if (ctx.selection.project && own.length) {
      groups.push({ key: 'project', title: ctx.projectSystemName, items: own.map(c => card(c.ref, c.name, c.category)) });
    }
    for (const lib of ctx.libraries) {
      groups.push({ key: lib.key, title: `${lib.name} (${lib.package})`, items: lib.components.map(c => card(c.ref, c.name, c.description || c.category)) });
    }
    host.innerHTML = `
      <div class="asset-section-header" style="margin-top: 16px; display: flex; align-items: center; justify-content: space-between;">
        <span>Design systems</span>
        <button class="btn-icon-xs" type="button" id="btnAssetsChooseSystems" title="Choose design systems">Change</button>
      </div>
      <div style="font-size: 10px; color: var(--text-dim); margin: 2px 0 8px;" id="assetsSelectionSummary">${esc(describeDesignSystemSelection(ctx.selection))}</div>
      <input type="search" class="prop-input" id="assetsLibrarySearch" placeholder="Search ${ctx.componentRefs.length} components…" style="width: 100%; margin-bottom: 8px;">
      ${groups.length ? groups.map((g, i) => `
        <details data-asset-group="${esc(g.key)}" ${i === 0 ? 'open' : ''} style="margin-bottom: 8px;">
          <summary style="cursor: pointer; font-size: 11px; font-weight: 600; color: var(--text-main); padding: 4px 0;">${esc(g.title)} <span style="color: var(--text-dim); font-weight: 400;">· ${g.items.length}</span></summary>
          <div class="asset-items-list">${g.items.join('')}</div>
        </details>`).join('') : '<div style="font-size: 11px; color: var(--text-dim);">The project design system has no components yet. Select a library to add ready-made components.</div>'}`;
    mountAppIcons(host);
  }

  /** Places a design-system component at the canvas centre as one undo step. */
  insertDesignSystemComponent(ref) {
    try {
      const center = this.getCanvasCenter();
      const { rootNode, childNodes } = instantiateComponent(ref, center, { registry: this.dsRegistry, doc: this.doc });
      const pageId = this.engine.activePageId;
      const nodes = [rootNode, ...childNodes];
      const insert = () => ({
        type: 'insert-component',
        description: `Insert ${rootNode.name}`,
        execute: (engine) => {
          const page = engine.getPageById(pageId);
          if (!page) return null;
          for (const n of nodes) page.nodes[n.id] = JSON.parse(JSON.stringify(n));
          page.rootIds.push(rootNode.id);
          engine.setSelection([rootNode.id]);
          return {
            type: 'remove-component',
            description: `Undo insert ${rootNode.name}`,
            execute: (eng) => {
              const pg = eng.getPageById(pageId);
              if (!pg) return null;
              for (const n of nodes) delete pg.nodes[n.id];
              pg.rootIds = pg.rootIds.filter(id => id !== rootNode.id);
              eng.clearSelection();
              return insert();
            }
          };
        }
      });
      this.engine.execute(insert());
      this.storage?.scheduleAutosave?.(this.doc);
      this.showToast(`Inserted ${rootNode.name}`, 'success');
    } catch (err) {
      this.showToast(`Could not insert component: ${err.message}`, 'error');
    }
  }

  /** Zooms to fit once per file, after the canvas has its on-screen size. */
  fitDocumentOnFirstView() {
    this.fittedDocuments ||= new WeakSet();
    if (typeof requestAnimationFrame !== 'function') return;
    requestAnimationFrame(() => {
      if (!this.doc || this.fittedDocuments.has(this.doc) || !this.renderer?.canvas?.getBoundingClientRect().width) return;
      this.fittedDocuments.add(this.doc);
      this.zoomToFit();
    });
  }

  getCanvasCenter() {
    const rect = this.canvas.getBoundingClientRect();
    return this.renderer.screenToCanvas(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  setHandMode(active) {
    this.isHandMode = active;
    const canvas = document.getElementById('canvas2d');
    if (canvas) canvas.classList.toggle('hand-mode', active);
  }

  // --- Numeric Expression Evaluator (supports 100+24, 20*2, etc.) ---
  evalExpr(val, fallback = 0) {
    if (typeof val === 'number') return val;
    if (!val || typeof val !== 'string') return fallback;
    const clean = val.trim().replace(/[^0-9+\-*/.()]/g, '');
    if (!clean) return fallback;
    try {
      const res = new Function(`return (${clean})`)();
      return typeof res === 'number' && !isNaN(res) ? Math.round(res * 100) / 100 : fallback;
    } catch {
      const parsed = parseFloat(clean);
      return !isNaN(parsed) ? parsed : fallback;
    }
  }



  goToMainComponent(mainId) {
    const pg = this.doc.pages.find(p => p.nodes[mainId]);
    if (!pg) { this.showToast('The main component was deleted.', 'error'); return; }
    if (pg.id !== this.engine.activePageId) this.engine.setActivePage(pg.id);
    this.engine.setSelection([mainId]);
    this.zoomToSelection?.();
    this.updatePagesList?.();
    this.updateLayersTree();
    this.updateInspector();
  }

  updateInspector() {
    const selectedIds = this.engine.getSelection();
    const container = document.getElementById('inspectorProperties');
    if (!container) return;

    const badge = document.getElementById('selectionCountBadge');
    if (badge) badge.textContent = `${selectedIds.length} selected`;
    const node = selectedIds.length ? this.engine.getNode(selectedIds[0]) : null;
    const title = document.getElementById('inspectorSelectionTitle');
    if (title) title.textContent = selectedIds.length === 0 ? 'Page Canvas' : selectedIds.length === 1 ? (node?.name || 'Layer') : `${selectedIds.length} layers selected`;

    // Status bar selection summary
    const summaryEl = document.getElementById('statusSelectionSummary');
    if (summaryEl) {
      summaryEl.textContent = selectedIds.length === 0
        ? 'Selected: None • Canvas'
        : selectedIds.length === 1
          ? `Selected: ${node?.type || 'node'} "${node?.name || 'Unnamed'}" (${Math.round(node?.transform?.width || 0)} × ${Math.round(node?.transform?.height || 0)})`
          : `Selected: ${selectedIds.length} objects`;
    }

    // The panel itself is src/ui/kit/inspector.js, fed by ui/inspector_controller.js.
    if (!this._inspectorIsland || !this._inspectorIsland.el?.isConnected) {
      this._inspectorController ??= createInspectorController(this);
      this._inspectorIsland = mountInspector(container, this._inspectorController);
    } else {
      refreshInspector();
    }
  }

  // --- Prototype Panel Synchronizer (Figma UI3 Parity) ---
  updatePrototypePanel() {
    const container = document.getElementById('prototypePanelContent');
    if (!container) return;
    const selectedIds = this.engine.getSelection();
    const page = this.engine.getActivePage();
    const frames = (page.rootIds || []).map(id => page.nodes[id]).filter(n => n && n.type === 'frame');

    if (selectedIds.length === 0) {
      const startingFrames = frames.filter(f => f.isFlowStart || f.flowName);
      const docVars = this.doc.variables || [];

      container.innerHTML = `
        <div style="margin-bottom: 14px;">
          <div class="section-title" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <span>Flow Starting Points (${startingFrames.length})</span>
          </div>
          ${startingFrames.length === 0 ? `
            <div style="font-size: 11px; color: var(--text-muted); background: var(--bg-surface); padding: 10px; border-radius: 6px; border: 1px dashed var(--border-subtle); margin-bottom: 10px;">
              No flows started yet. Select a frame on the canvas and check "Set as Flow Starting Point" to create a user flow.
            </div>
            ${frames.length > 0 ? `
              <button class="btn-secondary" id="btnMakeFirstFlowStart" style="width: 100%; font-size: 11px; margin-bottom: 10px;">+ Set "${this.escapeAttr(frames[0].name)}" as Flow 1</button>
            ` : ''}
          ` : `
            <div style="display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px;">
              ${startingFrames.map((f, i) => `
                <div style="display: flex; align-items: center; justify-content: space-between; padding: 8px 10px; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: 6px;">
                  <div>
                    <div style="font-size: 11px; font-weight: 600; color: var(--info-text);"><span data-icon="Play"></span> ${this.escapeAttr(f.flowName || f.name || `Flow ${i + 1}`)}</div>
                    <div style="font-size: 10px; color: var(--text-dim);">Frame: ${this.escapeAttr(f.name)}</div>
                  </div>
                  <button class="btn-icon-xs btn-play-flow" data-frame-id="${f.id}" title="Play this flow" style="color: var(--status-success-text);"><span data-icon="Play"></span></button>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div style="margin-bottom: 14px;">
          <div class="section-title" style="margin-bottom: 8px;">Prototype Presentation Settings</div>
          <div class="props-row" style="margin-bottom: 6px;">
            <span style="font-size: 11px; color: var(--text-dim);">Device Preset:</span>
            <select class="prop-select" id="protoSettingDevice" style="font-size: 11px;">
              <option value="desktop" ${this.prototype.currentDevice === 'desktop' ? 'selected' : ''}>MacBook Pro (1440 × 900)</option>
              <option value="iphone16" ${this.prototype.currentDevice === 'iphone16' || this.prototype.currentDevice === 'mobile' ? 'selected' : ''}>iPhone 16 Pro (393 × 852)</option>
              <option value="pixel9" ${this.prototype.currentDevice === 'pixel9' ? 'selected' : ''}>Google Pixel 9 (412 × 923)</option>
              <option value="tablet" ${this.prototype.currentDevice === 'tablet' ? 'selected' : ''}>iPad Pro (768 × 1024)</option>
              <option value="responsive" ${this.prototype.currentDevice === 'responsive' ? 'selected' : ''}>Responsive Fullscreen</option>
            </select>
          </div>
          <div class="props-row" style="margin-bottom: 6px;">
            <span style="font-size: 11px; color: var(--text-dim);">Background:</span>
            <input type="text" class="prop-input" id="protoSettingBg" value="#090d16" style="width: 80px; font-size: 11px;">
          </div>
        </div>

        <div style="margin-bottom: 14px;">
          <div class="section-title" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <span>Prototype Variables (${docVars.length})</span>
            <button class="btn-icon-xs" id="btnAddProtoVar" style="color: var(--info-text);">+ Var</button>
          </div>
          ${docVars.length === 0 ? `
            <div style="font-size: 11px; color: var(--text-muted); background: var(--bg-surface); padding: 8px; border-radius: 6px;">
              No variables defined yet. Click + Var to create reactive state.
            </div>
          ` : `
            <div style="display: flex; flex-direction: column; gap: 4px; max-height: 120px; overflow-y: auto;">
              ${docVars.map(v => `
                <div style="display: flex; justify-content: space-between; font-size: 11px; padding: 4px 6px; background: var(--bg-surface); border-radius: 4px;">
                  <code style="color: var(--info-text);">${this.escapeAttr(v.name || v.id)}</code>
                  <span style="color: var(--text-dim);">${this.escapeAttr(String(v.value !== undefined ? v.value : ''))}</span>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div style="margin-top: 14px;">
          <button class="btn-primary" id="btnLaunchProtoSim" style="width: 100%; font-size: 11px;"><span data-icon="Play"></span> Launch Prototype Simulator (⌥⌘P)</button>
        </div>
      `;

      document.getElementById('btnMakeFirstFlowStart')?.addEventListener('click', () => {
        if (frames[0]) {
          this.engine.updateNode(frames[0].id, { isFlowStart: true, flowName: 'Flow 1' }, 'Set Flow Starting Point');
          this.updatePrototypePanel();
          this.renderer.render();
        }
      });

      container.querySelectorAll('.btn-play-flow').forEach(btn => {
        btn.addEventListener('click', () => {
          this.prototype.currentFrameId = btn.dataset.frameId;
          this.openPrototypeModal();
        });
      });

      document.getElementById('protoSettingDevice')?.addEventListener('change', (e) => {
        this.prototype.setDevice(e.target.value);
      });

      document.getElementById('btnAddProtoVar')?.addEventListener('click', () => {
        const name = prompt('Variable Name (e.g. cart_count, user_name, is_logged_in):');
        if (!name) return;
        const initial = prompt('Initial Value (number, boolean true/false, or text):', '0');
        let parsed = initial;
        let type = 'string';
        if (initial === 'true' || initial === 'false') { parsed = initial === 'true'; type = 'boolean'; }
        else if (!isNaN(Number(initial)) && initial.trim() !== '') { parsed = Number(initial); type = 'number'; }
        const curVars = this.doc.variables || [];
        curVars.push({ id: name, name, type, value: parsed, initialValue: parsed });
        this.doc.variables = curVars;
        this.prototype.initVariables();
        this.updatePrototypePanel();
      });

      document.getElementById('btnLaunchProtoSim')?.addEventListener('click', () => {
        this.openPrototypeModal();
      });

      const addBtn = document.getElementById('btnAddInteractionBtn');
      if (addBtn) addBtn.onclick = () => {
        this.showToast('Select a layer or frame first to add an interaction.', 'info');
      };

      return;
    }

    const node = this.engine.getNode(selectedIds[0]);
    if (!node) return;

    const interactions = node.interactions || [];

    container.innerHTML = `
      <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 10px;">
        Layer: <strong>${this.escapeAttr(node.name)}</strong> (${this.escapeAttr(node.type)})
      </div>

      <!-- Flow Starting Point Toggle & Name -->
      <div class="props-row" style="margin-bottom: 12px; padding: 10px; background: var(--bg-surface); border-radius: 6px; border: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 8px;">
        <label style="display: flex; align-items: center; gap: 8px; font-size: 11px; cursor: pointer;">
          <input type="checkbox" id="chkFlowStart" ${node.isFlowStart ? 'checked' : ''}>
          <span style="font-weight: 600;">Set as Flow Starting Point</span>
        </label>
        ${node.isFlowStart ? `
          <div style="display: flex; flex-direction: column; gap: 4px; width: 100%;">
            <span style="font-size: 10px; color: var(--text-dim);">Flow Name:</span>
            <input type="text" class="prop-input" id="txtFlowName" value="${this.escapeAttr(node.flowName || node.name || 'Flow 1')}" placeholder="Flow Name">
          </div>
        ` : ''}
      </div>

      <div class="section-title" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
        <span>Interactions (${interactions.length})</span>
      </div>

      ${interactions.map((int, idx) => `
      <div class="proto-interaction-card" style="padding: 10px; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: 6px; margin-bottom: 10px; display: flex; flex-direction: column; gap: 8px;">
        <div class="proto-row" style="display: flex; justify-content: space-between; align-items: center;">
          <span style="font-weight: 600; color: var(--info-text);"><span data-icon="Zap"></span> Interaction ${idx + 1}</span>
          <button class="btn-icon-xs btn-remove-interaction" data-index="${idx}" title="Remove interaction" aria-label="Remove interaction"><span data-icon="X"></span></button>
        </div>

        <!-- Trigger Selector -->
        <div class="proto-row">
          <span style="color: var(--text-dim);">Trigger:</span>
          <select class="prop-select sel-trigger" data-index="${idx}" style="font-size: 11px;">
            <option value="click" ${int.trigger === 'click' ? 'selected' : ''}>On Click / On Tap</option>
            <option value="drag" ${int.trigger === 'drag' ? 'selected' : ''}>On Drag</option>
            <option value="hover" ${int.trigger === 'hover' ? 'selected' : ''}>While Hovering</option>
            <option value="press" ${int.trigger === 'press' ? 'selected' : ''}>While Pressing</option>
            <option value="enter" ${int.trigger === 'enter' ? 'selected' : ''}>Mouse Enter</option>
            <option value="leave" ${int.trigger === 'leave' ? 'selected' : ''}>Mouse Leave</option>
            <option value="down" ${int.trigger === 'down' ? 'selected' : ''}>Mouse Down</option>
            <option value="up" ${int.trigger === 'up' ? 'selected' : ''}>Mouse Up</option>
            <option value="delay" ${int.trigger === 'delay' ? 'selected' : ''}>After Delay</option>
            <option value="key" ${int.trigger === 'key' ? 'selected' : ''}>Key / Gamepad</option>
            <option value="scroll" ${int.trigger === 'scroll' ? 'selected' : ''}>On Scroll</option>
          </select>
        </div>

        ${int.trigger === 'delay' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">Delay (ms):</span>
          <input type="number" class="prop-input sel-delay" data-index="${idx}" value="${int.delay || 500}" min="10" step="50" style="font-size: 11px;">
        </div>` : ''}

        ${int.trigger === 'key' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">Key:</span>
          <input type="text" class="prop-input sel-key" data-index="${idx}" value="${this.escapeAttr(int.key || 'Enter')}" placeholder="Enter, Escape, Space...">
        </div>` : ''}

        <!-- Action Selector -->
        <div class="proto-row">
          <span style="color: var(--text-dim);">Action:</span>
          <select class="prop-select sel-action" data-index="${idx}" style="font-size: 11px;">
            <option value="navigate" ${int.action === 'navigate' ? 'selected' : ''}>Navigate To Frame</option>
            <option value="overlay" ${int.action === 'overlay' ? 'selected' : ''}>Open Modal Overlay</option>
            <option value="swap_overlay" ${int.action === 'swap_overlay' ? 'selected' : ''}>Swap Overlay</option>
            <option value="close_overlay" ${int.action === 'close_overlay' ? 'selected' : ''}>Close Overlay</option>
            <option value="back" ${int.action === 'back' ? 'selected' : ''}>Go Back</option>
            <option value="scroll_to" ${int.action === 'scroll_to' ? 'selected' : ''}>Scroll To Element</option>
            <option value="url" ${int.action === 'url' ? 'selected' : ''}>Open External URL</option>
            <option value="set_variable" ${int.action === 'set_variable' ? 'selected' : ''}>Set Variable (Logic)</option>
            <option value="set_variable_mode" ${int.action === 'set_variable_mode' ? 'selected' : ''}>Set Variable Mode</option>
            <option value="conditional" ${int.action === 'conditional' ? 'selected' : ''}>Conditional (If / Else)</option>
            <option value="change_to" ${int.action === 'change_to' ? 'selected' : ''}>Change Component Variant</option>
          </select>
        </div>

        <!-- Target Frame for Navigate / Overlay -->
        ${int.action === 'navigate' || int.action === 'overlay' || int.action === 'swap_overlay' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">Target:</span>
          <select class="prop-select sel-target" data-index="${idx}" style="font-size: 11px;">
            ${frames.length
              ? frames.map(f => `<option value="${f.id}" ${int.targetId === f.id ? 'selected' : ''}>${this.escapeAttr(f.name)}</option>`).join('')
              : '<option value="">No frames on this page</option>'}
          </select>
        </div>` : ''}

        ${int.action === 'overlay' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">Position:</span>
          <select class="prop-select sel-overlay-pos" data-index="${idx}" style="font-size: 11px;">
            <option value="center" ${int.overlayPosition === 'center' ? 'selected' : ''}>Centered</option>
            <option value="top-center" ${int.overlayPosition === 'top-center' ? 'selected' : ''}>Top Center</option>
            <option value="bottom-center" ${int.overlayPosition === 'bottom-center' ? 'selected' : ''}>Bottom Center</option>
            <option value="top-left" ${int.overlayPosition === 'top-left' ? 'selected' : ''}>Top Left</option>
            <option value="bottom-left" ${int.overlayPosition === 'bottom-left' ? 'selected' : ''}>Bottom Left</option>
            <option value="manual" ${int.overlayPosition === 'manual' ? 'selected' : ''}>Manual (Designed pos)</option>
          </select>
        </div>
        <div class="proto-row">
          <label style="display: flex; align-items: center; gap: 6px; font-size: 11px; cursor: pointer;">
            <input type="checkbox" class="chk-overlay-outside" data-index="${idx}" ${int.closeOnClickOutside !== false ? 'checked' : ''}>
            <span>Close when clicking outside</span>
          </label>
        </div>` : ''}

        ${int.action === 'overlay' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">Background:</span>
          <select class="prop-select sel-overlay-bg" data-index="${idx}" style="font-size: 11px;">
            ${[['dim', 'Dim'], ['blur', 'Blur'], ['none', 'None']].map(([v, l]) => `<option value="${v}" ${(int.overlayBackdrop || 'dim') === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>` : ''}

        ${int.action === 'scroll_to' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">Layer:</span>
          <select class="prop-select sel-scroll-target" data-index="${idx}" style="font-size: 11px;">
            <option value="">Choose a layer…</option>
            ${Object.values(page.nodes).filter(n => n.parentId && n.id !== node.id).map(n => `<option value="${n.id}" ${int.targetId === n.id ? 'selected' : ''}>${this.escapeAttr(n.name)}</option>`).join('')}
          </select>
        </div>` : ''}

        ${int.action === 'url' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">URL:</span>
          <input type="url" class="prop-input sel-url" data-index="${idx}" value="${this.escapeAttr(int.url || '')}" placeholder="https://example.com">
        </div>` : ''}

        ${int.action === 'set_variable' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">Variable:</span>
          <input type="text" class="prop-input sel-var-id" data-index="${idx}" value="${this.escapeAttr(int.variableId || '')}" placeholder="e.g. cart_count">
        </div>
        <div class="proto-row">
          <span style="color: var(--text-dim);">Operator:</span>
          <select class="prop-select sel-var-op" data-index="${idx}" style="font-size: 11px;">
            <option value="=" ${int.operator === '=' ? 'selected' : ''}>= (Set to)</option>
            <option value="+=" ${int.operator === '+=' ? 'selected' : ''}>+= (Add)</option>
            <option value="-=" ${int.operator === '-=' ? 'selected' : ''}>-= (Subtract)</option>
            <option value="*=" ${int.operator === '*=' ? 'selected' : ''}>*= (Multiply)</option>
            <option value="/=" ${int.operator === '/=' ? 'selected' : ''}>/= (Divide)</option>
            <option value="toggle" ${int.operator === 'toggle' ? 'selected' : ''}>toggle (Boolean)</option>
          </select>
        </div>
        <div class="proto-row">
          <span style="color: var(--text-dim);">Expr / Value:</span>
          <input type="text" class="prop-input sel-var-val" data-index="${idx}" value="${this.escapeAttr(int.value !== undefined ? String(int.value) : (int.expr || '1'))}" placeholder="1 or expression">
        </div>` : ''}

        ${int.action === 'conditional' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">If Cond:</span>
          <input type="text" class="prop-input sel-cond-expr" data-index="${idx}" value="${this.escapeAttr(int.condition || 'cart_count > 0')}" placeholder="cart_count > 0">
        </div>
        <div class="proto-row">
          <span style="color: var(--text-dim);">Then Frame:</span>
          <select class="prop-select sel-cond-then" data-index="${idx}" style="font-size: 11px;">
            ${frames.map(f => `<option value="${f.id}" ${int.thenTarget === f.id ? 'selected' : ''}>${this.escapeAttr(f.name)}</option>`).join('')}
          </select>
        </div>
        <div class="proto-row">
          <span style="color: var(--text-dim);">Else Frame:</span>
          <select class="prop-select sel-cond-else" data-index="${idx}" style="font-size: 11px;">
            <option value="">(None)</option>
            ${frames.map(f => `<option value="${f.id}" ${int.elseTarget === f.id ? 'selected' : ''}>${this.escapeAttr(f.name)}</option>`).join('')}
          </select>
        </div>` : ''}

        ${int.action === 'change_to' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">Variant:</span>
          <input type="text" class="prop-input sel-variant-id" data-index="${idx}" value="${this.escapeAttr(int.variantId || 'active')}" placeholder="e.g. hover, active">
        </div>` : ''}

        <!-- Animation / Transition Settings -->
        <div class="proto-row">
          <span style="color: var(--text-dim);">Animation:</span>
          <select class="prop-select sel-anim" data-index="${idx}" style="font-size: 11px;">
            ${[
              ['Basic', [['instant', 'Instant'], ['dissolve', 'Dissolve'], ['smart-animate', 'Smart Animate']]],
              ['Move in', [['move-in-left', 'Move in ←'], ['move-in-right', 'Move in →'], ['move-in-up', 'Move in ↑'], ['move-in-down', 'Move in ↓']]],
              ['Move out', [['move-out-left', 'Move out ←'], ['move-out-right', 'Move out →'], ['move-out-up', 'Move out ↑'], ['move-out-down', 'Move out ↓']]],
              ['Push', [['push', 'Push ←'], ['push-right', 'Push →'], ['push-up', 'Push ↑'], ['push-down', 'Push ↓']]],
              ['Slide in', [['slide-left', 'Slide in ←'], ['slide-right', 'Slide in →'], ['slide-up', 'Slide in ↑'], ['slide-down', 'Slide in ↓']]],
              ['Slide out', [['slide-out-left', 'Slide out ←'], ['slide-out-right', 'Slide out →'], ['slide-out-up', 'Slide out ↑'], ['slide-out-down', 'Slide out ↓']]]
            ].map(([group, options]) => `<optgroup label="${group}">${options.map(([value, label]) => `<option value="${value}" ${(int.animation || 'instant') === value ? 'selected' : ''}>${label}</option>`).join('')}</optgroup>`).join('')}
          </select>
        </div>

        <div class="proto-row">
          <span style="color: var(--text-dim);">Easing:</span>
          <select class="prop-select sel-easing" data-index="${idx}" style="font-size: 11px;">
            <option value="ease-out" ${int.easing === 'ease-out' ? 'selected' : ''}>Ease Out</option>
            <option value="ease-in-out" ${int.easing === 'ease-in-out' ? 'selected' : ''}>Ease In and Out</option>
            <option value="ease-in" ${int.easing === 'ease-in' ? 'selected' : ''}>Ease In</option>
            <option value="linear" ${int.easing === 'linear' ? 'selected' : ''}>Linear</option>
            <option value="gentle" ${int.easing === 'gentle' ? 'selected' : ''}>Gentle Spring</option>
            <option value="quick" ${int.easing === 'quick' ? 'selected' : ''}>Quick Spring</option>
            <option value="bouncy" ${int.easing === 'bouncy' ? 'selected' : ''}>Bouncy Spring</option>
            <option value="slow" ${int.easing === 'slow' ? 'selected' : ''}>Slow Spring</option>
            <option value="spring" ${int.easing === 'spring' ? 'selected' : ''}>Custom spring</option>
            <option value="custom" ${int.easing === 'custom' ? 'selected' : ''}>Custom bezier</option>
          </select>
        </div>
        ${int.easing === 'spring' ? (() => {
          const sp = normalizeSpring(int.spring);
          const f = (cls, label, v) => `<label class="prop-field"><span class="prop-label">${label}</span><input type="text" class="prop-input ${cls}" data-index="${idx}" value="${v}" aria-label="Spring ${label.toLowerCase()}" style="font-size: 11px;"></label>`;
          return `<div class="props-row" style="margin: 4px 0;">${f('sel-spring-mass', 'Mass', sp.mass)}${f('sel-spring-stiffness', 'Stiffness', sp.stiffness)}${f('sel-spring-damping', 'Damping', sp.damping)}</div>`;
        })() : ''}
        ${int.easing === 'custom' ? `
        <div class="proto-row">
          <span style="color: var(--text-dim);">Curve:</span>
          <input type="text" class="prop-input sel-bezier" data-index="${idx}" aria-label="Custom easing curve (x1, y1, x2, y2)" value="${this.escapeAttr((int.easingCurve || [0.42, 0, 0.58, 1]).join(', '))}" placeholder="0.42, 0, 0.58, 1" style="font-size: 11px;">
        </div>` : ''}

        ${(int.action || 'navigate') === 'navigate' ? `
        <label class="proto-row" style="gap: 6px; cursor: pointer;">
          <input type="checkbox" class="sel-preserve-scroll" data-index="${idx}" ${int.preserveScroll ? 'checked' : ''}>
          <span>Preserve scroll position</span>
        </label>` : ''}
        ${(() => {
          const spring = int.easing === 'spring' ? int.spring : SPRING_PRESETS[int.easing];
          if (spring) return `<div class="proto-row"><span style="color: var(--text-dim);">Duration:</span><span style="font-size: 11px;" class="spring-duration">${springEasing(spring).duration} ms (set by the spring)</span></div>`;
          return `<div class="proto-row">
          <span style="color: var(--text-dim);">Duration:</span>
          <div style="display: flex; align-items: center; gap: 4px;">
            <input type="number" class="prop-input sel-duration" data-index="${idx}" value="${int.duration || 300}" min="0" step="50" style="width: 70px; font-size: 11px;">
            <span style="font-size: 10px; color: var(--text-dim);">ms</span>
          </div>
        </div>`;
        })()}
      </div>
      `).join('')}

      <div style="margin-top: 14px;">
        <button class="btn-primary" id="btnLaunchProtoSim" style="width: 100%; font-size: 11px;"><span data-icon="Play"></span> Launch Prototype Simulator (⌥⌘P)</button>
      </div>
    `;

    // Event Wire-up
    document.getElementById('chkFlowStart')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { isFlowStart: e.target.checked, flowName: node.flowName || node.name || 'Flow 1' }, 'Toggle Flow Starting Point');
      this.updatePrototypePanel();
      this.renderer.render();
    });

    document.getElementById('txtFlowName')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { flowName: e.target.value.trim() }, 'Rename Flow');
      this.renderer.render();
    });

    const addInteractionButton = document.getElementById('btnAddInteractionBtn');
    if (addInteractionButton) addInteractionButton.onclick = () => {
      const cur = JSON.parse(JSON.stringify(node.interactions || []));
      const targetId = frames.find(frame => frame.id !== node.id)?.id || frames[0]?.id || null;
      cur.push({ trigger: 'click', action: 'navigate', targetId, animation: 'smart-animate', easing: 'ease-out', duration: 300 });
      this.engine.updateNode(node.id, { interactions: cur }, 'Add Interaction');
      this.updatePrototypePanel();
      this.renderer.render();
    };

    container.querySelectorAll('.btn-remove-interaction').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        cur.splice(idx, 1);
        this.engine.updateNode(node.id, { interactions: cur }, 'Remove Interaction');
        this.updatePrototypePanel();
        this.renderer.render();
      });
    });

    container.querySelectorAll('.sel-trigger').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = parseInt(sel.dataset.index, 10);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].trigger = e.target.value;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Trigger');
          this.updatePrototypePanel();
          this.renderer.render();
        }
      });
    });

    container.querySelectorAll('.sel-delay').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = parseInt(inp.dataset.index, 10);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].delay = Number(e.target.value) || 500;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Delay');
        }
      });
    });

    container.querySelectorAll('.sel-key').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = parseInt(inp.dataset.index, 10);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].key = e.target.value.trim();
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Key');
        }
      });
    });

    container.querySelectorAll('.sel-action').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].action = e.target.value;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Action');
          this.updatePrototypePanel();
          this.renderer.render();
        }
      });
    });

    container.querySelectorAll('.sel-target').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = parseInt(sel.dataset.index, 10);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].targetId = e.target.value;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Target Frame');
          this.renderer.render();
        }
      });
    });

    container.querySelectorAll('.sel-overlay-pos').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = parseInt(sel.dataset.index, 10);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].overlayPosition = e.target.value;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Overlay Position');
        }
      });
    });

    container.querySelectorAll('.chk-overlay-outside').forEach(chk => {
      chk.addEventListener('change', (e) => {
        const idx = parseInt(chk.dataset.index, 10);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].closeOnClickOutside = e.target.checked;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Overlay Dismiss');
        }
      });
    });

    container.querySelectorAll('.sel-anim').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].animation = e.target.value;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Animation');
        }
      });
    });

    container.querySelectorAll('.sel-preserve-scroll').forEach(box => {
      box.addEventListener('change', (e) => {
        const idx = Number(box.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (!cur[idx]) return;
        cur[idx].preserveScroll = e.target.checked;
        this.engine.updateNode(node.id, { interactions: cur }, 'Preserve Scroll Position');
      });
    });
    for (const key of ['mass', 'stiffness', 'damping']) {
      container.querySelectorAll(`.sel-spring-${key}`).forEach(input => {
        input.addEventListener('change', (e) => {
          const idx = Number(input.dataset.index);
          const cur = JSON.parse(JSON.stringify(node.interactions || []));
          const value = Number(e.target.value);
          if (!cur[idx] || !Number.isFinite(value)) {
            this.showToast('Enter a number.', 'error');
            return;
          }
          cur[idx].spring = normalizeSpring({ ...cur[idx].spring, [key]: value });
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Spring');
          this.updateInspector();
        });
      });
    }
    container.querySelectorAll('.sel-bezier').forEach(input => {
      input.addEventListener('change', (e) => {
        const idx = Number(input.dataset.index);
        const values = String(e.target.value).split(/[\s,]+/).filter(Boolean).map(Number);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        // x1 and x2 must stay within 0..1 for a valid CSS cubic-bezier.
        if (!cur[idx] || values.length !== 4 || values.some(v => !Number.isFinite(v)) || values[0] < 0 || values[0] > 1 || values[2] < 0 || values[2] > 1) {
          this.showToast('Enter four numbers, e.g. 0.42, 0, 0.58, 1 (the 1st and 3rd between 0 and 1).', 'error');
          return;
        }
        cur[idx].easingCurve = values;
        this.engine.updateNode(node.id, { interactions: cur }, 'Change Easing Curve');
      });
    });
    container.querySelectorAll('.sel-easing').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].easing = e.target.value;
          if (e.target.value === 'spring' && !cur[idx].spring) cur[idx].spring = { ...SPRING_PRESETS.gentle };
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Easing');
        }
      });
    });

    container.querySelectorAll('.sel-duration').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = Number(inp.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].duration = Number(e.target.value) || 300;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Duration');
        }
      });
    });

    container.querySelectorAll('.sel-url').forEach(input => {
      input.addEventListener('change', (e) => {
        const idx = Number(input.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].url = e.target.value.trim();
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Interaction URL');
        }
      });
    });

    container.querySelectorAll('.sel-var-id').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = Number(inp.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].variableId = e.target.value.trim();
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Variable ID');
        }
      });
    });

    container.querySelectorAll('.sel-var-op').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].operator = e.target.value;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Variable Operator');
        }
      });
    });

    container.querySelectorAll('.sel-var-val').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = Number(inp.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          const v = e.target.value.trim();
          cur[idx].value = !isNaN(Number(v)) ? Number(v) : (v === 'true' ? true : v === 'false' ? false : v);
          cur[idx].expr = v;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Variable Value');
        }
      });
    });

    container.querySelectorAll('.sel-cond-expr').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = Number(inp.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].condition = e.target.value.trim();
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Condition Expr');
        }
      });
    });

    container.querySelectorAll('.sel-cond-then').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].thenTarget = e.target.value;
          cur[idx].thenAction = { action: 'navigate', targetId: e.target.value };
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Then Branch');
        }
      });
    });

    container.querySelectorAll('.sel-cond-else').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].elseTarget = e.target.value;
          cur[idx].elseAction = e.target.value ? { action: 'navigate', targetId: e.target.value } : null;
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Else Branch');
        }
      });
    });

    for (const [selector, key, label] of [
      ['.sel-overlay-bg', 'overlayBackdrop', 'Change Overlay Background'],
      ['.sel-scroll-target', 'targetId', 'Change Scroll Target']
    ]) {
      container.querySelectorAll(selector).forEach(sel => {
        sel.addEventListener('change', () => {
          const cur = JSON.parse(JSON.stringify(node.interactions || []));
          const idx = Number(sel.dataset.index);
          if (!cur[idx]) return;
          cur[idx][key] = sel.value;
          this.engine.updateNode(node.id, { interactions: cur }, label);
        });
      });
    }

    container.querySelectorAll('.sel-variant-id').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = Number(inp.dataset.index);
        const cur = JSON.parse(JSON.stringify(node.interactions || []));
        if (cur[idx]) {
          cur[idx].variantId = e.target.value.trim();
          cur[idx].variant = e.target.value.trim();
          this.engine.updateNode(node.id, { interactions: cur }, 'Change Variant ID');
        }
      });
    });

    document.getElementById('btnLaunchProtoSim')?.addEventListener('click', () => {
      this.openPrototypeModal();
    });

    this.initPrototypingSubmodeTabs();
  }

  initPrototypingSubmodeTabs() {
    const freeflowBtn = document.getElementById('btnToggleFreeflow');
    if (freeflowBtn && freeflowBtn.dataset.bound !== 'true') {
      freeflowBtn.dataset.bound = 'true';
      freeflowBtn.addEventListener('click', () => {
        if (this.freeflow.active) {
          this.freeflow.stop();
          freeflowBtn.classList.remove('active');
          this.showToast('Freeflow wiring stopped.', 'info', 1400);
        } else {
          const sel = this.engine.getSelection();
          this.freeflow.start({ initialSourceId: sel[0] || null });
          freeflowBtn.classList.add('active');
          this.showToast(
            sel[0] ? 'Freeflow active: click destination frame on canvas to wire.' : 'Freeflow active: click source element, then target frame.',
            'info',
            2200
          );
        }
        this.updateFreeflowHud();
      });
    }

    const tabs = document.getElementById('protoSubmodeTabs');
    if (!tabs || tabs.dataset.bound === 'true') return;
    tabs.dataset.bound = 'true';

    tabs.querySelectorAll('.proto-submode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.protoTab || 'visual';
        this.protoSubmode = mode;
        tabs.querySelectorAll('.proto-submode-btn').forEach(b => b.classList.toggle('active', b === btn));

        const visualEl = document.getElementById('prototypePanelContent');
        const advEl = document.getElementById('prototypeAdvancedContent');
        if (mode === 'visual') {
          if (visualEl) visualEl.style.display = 'block';
          if (advEl) advEl.style.display = 'none';
        } else {
          if (visualEl) visualEl.style.display = 'none';
          if (advEl) {
            advEl.style.display = 'block';
            this.renderPrototypeAdvancedSubmode(mode, advEl);
          }
        }
      });
    });
  }

  updateFreeflowHud() {
    let hud = document.getElementById('freeflowCanvasHud');
    const freeflowBtn = document.getElementById('btnToggleFreeflow');
    if (freeflowBtn) {
      freeflowBtn.style.background = this.freeflow.active ? 'rgba(168, 85, 247, 0.25)' : 'transparent';
      freeflowBtn.style.borderRadius = '4px';
    }

    if (!this.freeflow.active) {
      if (hud) hud.remove();
      return;
    }

    if (!hud) {
      hud = document.createElement('div');
      hud.id = 'freeflowCanvasHud';
      hud.className = 'freeflow-hud';
      document.body.appendChild(hud);
    }

    const st = this.freeflow.getStatus();
    const srcNode = st.sourceNodeId ? this.engine.getNode(st.sourceNodeId) : null;
    hud.innerHTML = `
      <span style="color:var(--purple-text); font-weight:700;">⚡ Freeflow</span>
      <span style="color:var(--text-secondary); font-size:11px;">
        ${srcNode ? `Source: <strong>${this.escapeHtml(srcNode.name || srcNode.id)}</strong> → Click target frame` : 'Click source element or frame'}
        ${st.stepCount > 0 ? ` (${st.stepCount} wired)` : ''}
      </span>
      <select id="selFreeflowTransition" style="background:var(--surface-input); color:var(--text-main); border:1px solid #334155; border-radius:4px; font-size:11px; padding:2px 6px;">
        <option value="smartAnimate" ${st.transition === 'smartAnimate' ? 'selected' : ''}>Smart Animate</option>
        <option value="dissolve" ${st.transition === 'dissolve' ? 'selected' : ''}>Dissolve</option>
        <option value="slide" ${st.transition === 'slide' ? 'selected' : ''}>Slide</option>
        <option value="push" ${st.transition === 'push' ? 'selected' : ''}>Push</option>
        <option value="instant" ${st.transition === 'instant' ? 'selected' : ''}>Instant</option>
      </select>
      <button id="btnFreeflowNewChain" class="btn-icon-xs" style="color:var(--info-text); border:1px solid rgba(56,189,248,0.3); padding:2px 6px; border-radius:4px;">New Chain</button>
      <button id="btnFreeflowDone" class="btn-icon-xs" style="color:var(--status-success-text); border:1px solid rgba(16,185,129,0.3); padding:2px 8px; border-radius:4px; font-weight:600;">Done</button>
    `;

    document.getElementById('selFreeflowTransition')?.addEventListener('change', (e) => {
      this.freeflow.transition = e.target.value;
    });
    document.getElementById('btnFreeflowNewChain')?.addEventListener('click', () => {
      this.freeflow.resetChain();
      this.updateFreeflowHud();
    });
    document.getElementById('btnFreeflowDone')?.addEventListener('click', () => {
      this.freeflow.stop();
      this.updateFreeflowHud();
    });
  }

  renderPrototypeAdvancedSubmode(mode, container) {
    const ext = ensurePrototypingExtension(this.doc);

    if (mode === 'logic') {
      const nodeTypes = Object.values(LOGIC_NODE_CATALOGUE);
      const editingWf = this.selectedWorkflowId
        ? ext.workflows.find(w => w.id === this.selectedWorkflowId)
        : null;

      if (editingWf) {
        this.renderWorkflowEditor(editingWf, ext, container);
        return;
      }

      container.innerHTML = `
        <div class="proto-adv-card">
          <div class="proto-adv-card-title">
            <span>Logic Workflows (${ext.workflows.length})</span>
            <button class="btn-icon-xs" id="btnNewLogicWorkflow" style="color:var(--info-text);">+ Workflow</button>
          </div>
          <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 8px;">
            Click any workflow to edit nodes, conditions, API mocks, and connections.
          </div>
          ${ext.workflows.length === 0 ? `<div style="font-size:11px;color:var(--text-dim);">No logic workflows yet. Click + Workflow or use AI to generate one.</div>` :
            ext.workflows.map(wf => `
              <div class="proto-wf-row" data-wf-id="${this.escapeAttr(wf.id)}" style="padding: 8px; border: 1px solid var(--border-subtle); border-radius: 6px; margin-bottom: 6px; font-size: 11px; cursor: pointer; display: flex; justify-content: space-between; align-items: center;">
                <div>
                  <div style="font-weight: 600; color: var(--info-text);">${this.escapeHtml(wf.name || wf.id)}</div>
                  <div style="color: var(--text-dim); font-size: 10px;">${(wf.nodes || []).length} nodes • ${(wf.edges || []).length} edges</div>
                </div>
                <span style="font-size: 10px; color: var(--text-muted);">Edit →</span>
              </div>
            `).join('')}
        </div>
        <div class="proto-adv-card">
          <div class="proto-adv-card-title"><span>Available Logic Nodes (${nodeTypes.length})</span></div>
          <div style="display: flex; flex-wrap: wrap; gap: 4px;">
            ${nodeTypes.map(n => `<span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,0.06); color: var(--text-muted);">${n.label}</span>`).join('')}
          </div>
        </div>
      `;

      container.querySelectorAll('.proto-wf-row').forEach(row => {
        row.addEventListener('click', () => {
          this.selectedWorkflowId = row.dataset.wfId;
          this.renderPrototypeAdvancedSubmode('logic', container);
        });
      });

      document.getElementById('btnNewLogicWorkflow')?.addEventListener('click', () => {
        const wfId = `wf_${Date.now()}`;
        ext.workflows.push({
          id: wfId,
          name: `Workflow ${ext.workflows.length + 1}`,
          nodes: [
            { id: 'n_start', type: 'start', label: 'Start' },
            { id: 'n_end', type: 'end', label: 'End' }
          ],
          edges: [{ id: `e_${Date.now()}`, from: { nodeId: 'n_start', port: 'context' }, to: { nodeId: 'n_end', port: 'result' } }]
        });
        this.selectedWorkflowId = wfId;
        this.storage.scheduleAutosave(this.doc);
        this.renderPrototypeAdvancedSubmode('logic', container);
      });
      return;
    }

    if (mode === 'ai') {
      const copilot = new PrototypeAICopilot(this.doc);
      const ctx = copilot.inspectContext();
      container.innerHTML = `
        <div class="proto-adv-card">
          <div class="proto-adv-card-title"><span>AI Prototyping Copilot</span></div>
          <div style="font-size: 10px; color: var(--text-dim); margin-bottom: 6px;">
            Context: ${ctx.frameCount} frames • ${ctx.interactionCount} interactions • ${ctx.validationErrors.length} errors
          </div>
          <textarea id="protoAiPromptInput" rows="3" placeholder="e.g., Create a login flow with validation and mock API, or calculate EMI..." style="width: 100%; background: var(--bg-input); color: var(--text-main); border: 1px solid var(--border-subtle); border-radius: 6px; padding: 6px; font-size: 11px; resize: vertical;"></textarea>
          <div style="display: flex; gap: 6px; margin-top: 8px;">
            <button class="btn-primary" id="btnProtoAiGenerate" style="flex: 1; font-size: 11px;">Generate & Apply</button>
            <button class="btn-secondary" id="btnProtoAiRepair" style="font-size: 11px;">Repair Links</button>
          </div>
          <div id="protoAiStatus" style="margin-top: 8px; font-size: 11px; color: #34d399;"></div>
        </div>
      `;

      document.getElementById('btnProtoAiGenerate')?.addEventListener('click', () => {
        const prompt = document.getElementById('protoAiPromptInput')?.value?.trim();
        if (!prompt) return;
        const proposal = copilot.generateProposal(prompt);
        const applied = copilot.applyProposal(proposal);
        this.storage.scheduleAutosave(this.doc);
        const statusEl = document.getElementById('protoAiStatus');
        if (statusEl) {
          statusEl.innerHTML = `${this.escapeHtml(proposal.summary)} <button id="btnUndoProtoAi" style="margin-left:6px; background:transparent; border:1px solid #38bdf8; color:var(--info-text); border-radius:4px; padding:1px 6px; font-size:10px; cursor:pointer;">Undo</button>`;
          document.getElementById('btnUndoProtoAi')?.addEventListener('click', () => {
            applied.rollback();
            this.storage.scheduleAutosave(this.doc);
            this.renderPrototypeAdvancedSubmode('ai', container);
          });
        }
      });

      document.getElementById('btnProtoAiRepair')?.addEventListener('click', () => {
        const res = copilot.repairBrokenInteractions();
        this.storage.scheduleAutosave(this.doc);
        const statusEl = document.getElementById('protoAiStatus');
        if (statusEl) statusEl.textContent = `Repaired ${res.repairedCount} broken interaction(s).`;
      });
      return;
    }

    if (mode === 'tests') {
      container.innerHTML = `
        <div class="proto-adv-card">
          <div class="proto-adv-card-title">
            <span>Prototype Test Runner (${ext.tests.length} scenarios)</span>
            <button class="btn-primary" id="btnRunProtoTests" style="font-size: 10px; padding: 3px 8px;">▶ Run All</button>
          </div>
          <div id="protoTestsOutput" style="font-size: 11px; color: var(--text-muted);">
            Click "Run All" to execute deterministic scenario tests and assertions.
          </div>
        </div>
      `;

      document.getElementById('btnRunProtoTests')?.addEventListener('click', async () => {
        const runner = new PrototypeTestRunner(this.prototype);
        const report = await runner.runAll();
        const out = document.getElementById('protoTestsOutput');
        if (!out) return;
        if (report.total === 0) {
          out.innerHTML = `<div style="color: var(--text-dim);">No test scenarios defined yet. Generate a flow with AI Copilot to auto-create scenario tests.</div>`;
          return;
        }
        out.innerHTML = `
          <div style="margin-bottom: 6px; font-weight: 600; color: ${report.allPassed ? '#10b981' : '#f87171'};">
            ${report.passedCount}/${report.total} Scenarios Passed
          </div>
          ${report.results.map(r => `
            <div style="padding: 6px; border: 1px solid var(--border-subtle); border-radius: 6px; margin-bottom: 4px;">
              <div style="color: ${r.passed ? '#10b981' : '#f87171'}; font-weight: 600;">${r.passed ? '✔' : '✖'} ${this.escapeHtml(r.name)}</div>
              <div style="font-size: 10px; color: var(--text-dim);">${r.stepsExecuted} steps • ${r.assertions.length} assertions</div>
            </div>
          `).join('')}
        `;
      });
      return;
    }

    if (mode === 'export') {
      const compiler = new PrototypeReactTsCompiler(this.doc);
      const compiled = compiler.compile();
      const fileNames = Object.keys(compiled.files);
      container.innerHTML = `
        <div class="proto-adv-card">
          <div class="proto-adv-card-title"><span>React + TypeScript Prototype Export</span></div>
          <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 8px;">
            Generated ${fileNames.length} typed React/TS files from canonical IR v${compiled.ir.irVersion}.
          </div>
          <div style="font-size: 10px; color: #34d399; margin-bottom: 8px;">
            Parity: ${compiled.parity.fullySupportedCount} fully supported • ${compiled.parity.warningsCount} notes
          </div>
          <div style="max-height: 160px; overflow-y: auto; font-family: 'JetBrains Mono', monospace; font-size: 10px; color: var(--text-muted); background: rgba(0,0,0,0.25); padding: 6px; border-radius: 6px;">
            ${fileNames.map(f => `<div>📄 ${this.escapeHtml(f)}</div>`).join('')}
          </div>
        </div>
      `;
    }
  }

  renderWorkflowEditor(wf, ext, container) {
    const validation = validateWorkflowGraph(wf);
    const nodeTypes = Object.values(LOGIC_NODE_CATALOGUE);
    const page = this.engine.getActivePage();
    const frames = (page?.rootIds || []).map(id => page.nodes[id]).filter(n => n && n.type === 'frame');
    wf.nodes = wf.nodes || [];
    wf.edges = wf.edges || [];

    const renderNodeConfigFields = (n, idx) => {
      n.config = n.config || {};
      switch (n.type) {
        case 'condition':
        case 'calculation':
          return `
            <input class="wf-node-cfg" data-idx="${idx}" data-key="expression" placeholder="Expression (e.g. count > 0)" value="${this.escapeAttr(n.config.expression || '')}" style="width:100%; margin-top:4px; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px 6px;">
            ${n.type === 'calculation' ? `<input class="wf-node-cfg" data-idx="${idx}" data-key="assignTo" placeholder="Assign to variable" value="${this.escapeAttr(n.config.assignTo || '')}" style="width:100%; margin-top:4px; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px 6px;">` : ''}
          `;
        case 'variableSet':
        case 'variableRead':
          return `
            <div style="display:flex; gap:4px; margin-top:4px;">
              <input class="wf-node-cfg" data-idx="${idx}" data-key="path" placeholder="Variable path" value="${this.escapeAttr(n.config.path || '')}" style="flex:1; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px 6px;">
              ${n.type === 'variableSet' ? `<input class="wf-node-cfg" data-idx="${idx}" data-key="value" placeholder="Value" value="${this.escapeAttr(n.config.value ?? '')}" style="flex:1; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px 6px;">` : ''}
            </div>
          `;
        case 'navigate':
        case 'overlay': {
          const cfgKey = n.type === 'overlay' ? 'overlayFrameId' : 'targetFrameId';
          return `
            <select class="wf-node-cfg" data-idx="${idx}" data-key="${cfgKey}" style="width:100%; margin-top:4px; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px 6px;">
              <option value="">-- Select Target Frame --</option>
              ${frames.map(f => `<option value="${this.escapeAttr(f.id)}" ${n.config[cfgKey] === f.id ? 'selected' : ''}>${this.escapeHtml(f.name || f.id)}</option>`).join('')}
            </select>
          `;
        }
        case 'apiMock':
          return `
            <div style="display:flex; gap:4px; margin-top:4px;">
              <select class="wf-node-cfg" data-idx="${idx}" data-key="method" style="width:64px; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px;">
                ${['GET', 'POST', 'PUT', 'DELETE'].map(m => `<option value="${m}" ${(n.config.method || 'GET') === m ? 'selected' : ''}>${m}</option>`).join('')}
              </select>
              <input class="wf-node-cfg" data-idx="${idx}" data-key="path" placeholder="/api/endpoint" value="${this.escapeAttr(n.config.path || '/api/mock')}" style="flex:1; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px 6px;">
            </div>
          `;
        case 'delay':
          return `<input type="number" class="wf-node-cfg" data-idx="${idx}" data-key="durationMs" placeholder="Delay (ms)" value="${this.escapeAttr(n.config.durationMs ?? 300)}" style="width:100%; margin-top:4px; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px 6px;">`;
        default:
          return '';
      }
    };

    container.innerHTML = `
      <div class="proto-adv-card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <button id="btnWfBack" class="btn-icon-xs" style="color:var(--text-muted);">← All Workflows</button>
          <div style="display:flex; gap:6px;">
            <button id="btnWfTestRun" class="btn-icon-xs" style="color:var(--status-success-text); font-weight:600;">▶ Run</button>
            <button id="btnWfDelete" class="btn-icon-xs" style="color:var(--danger-text);">Delete</button>
          </div>
        </div>
        <input id="inpWfName" value="${this.escapeAttr(wf.name || wf.id)}" style="width:100%; font-size:12px; font-weight:600; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:6px; padding:5px 8px; margin-bottom:6px;" />
        <div style="font-size:10px; color:${validation.valid ? '#34d399' : '#f87171'};">
          ${validation.valid ? '✔ Graph valid' : `✖ ${this.escapeHtml(validation.errors[0]?.message || 'Invalid graph')}`}
        </div>
        <div id="wfRunResult" style="margin-top:6px; font-size:10px; color:var(--info-text);"></div>
      </div>

      <div class="proto-adv-card">
        <div class="proto-adv-card-title"><span>Nodes (${wf.nodes.length})</span></div>
        ${wf.nodes.map((n, idx) => `
          <div style="padding:6px; border:1px solid var(--border-subtle); border-radius:6px; margin-bottom:6px; background:rgba(255,255,255,0.02);">
            <div style="display:flex; gap:4px; align-items:center;">
              <input class="wf-node-label" data-idx="${idx}" value="${this.escapeAttr(n.label || n.type)}" style="flex:1; font-size:11px; font-weight:600; background:transparent; color:var(--text-main); border:1px solid transparent; border-radius:4px; padding:2px 4px;" />
              <select class="wf-node-type" data-idx="${idx}" style="font-size:10px; background:var(--bg-input); color:var(--info-text); border:1px solid var(--border-subtle); border-radius:4px; padding:2px;">
                ${nodeTypes.map(nt => `<option value="${nt.type}" ${n.type === nt.type ? 'selected' : ''}>${nt.label}</option>`).join('')}
              </select>
              <button class="btn-icon-xs btn-wf-del-node" data-node-id="${this.escapeAttr(n.id)}" style="color:var(--danger-text);" title="Remove node">×</button>
            </div>
            ${renderNodeConfigFields(n, idx)}
          </div>
        `).join('')}
        <div style="display:flex; gap:4px; margin-top:6px;">
          <select id="selWfAddNodeType" style="flex:1; font-size:11px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:6px; padding:4px;">
            ${nodeTypes.map(nt => `<option value="${nt.type}">${nt.label}</option>`).join('')}
          </select>
          <button id="btnWfAddNode" class="btn-secondary" style="font-size:11px; padding:4px 8px;">+ Node</button>
        </div>
      </div>

      <div class="proto-adv-card">
        <div class="proto-adv-card-title"><span>Connections (${wf.edges.length})</span></div>
        ${wf.edges.map((e, idx) => {
          const fromId = e.from?.nodeId || e.fromNodeId;
          const toId = e.to?.nodeId || e.toNodeId;
          const fromNode = wf.nodes.find(n => n.id === fromId);
          const toNode = wf.nodes.find(n => n.id === toId);
          return `
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:10px; padding:4px 6px; border:1px solid var(--border-subtle); border-radius:4px; margin-bottom:4px;">
              <span>${this.escapeHtml(fromNode?.label || fromId)} <span style="color:var(--info-text);">[${this.escapeHtml(e.from?.port || 'default')}]</span> → ${this.escapeHtml(toNode?.label || toId)}</span>
              <button class="btn-icon-xs btn-wf-del-edge" data-idx="${idx}" style="color:var(--danger-text);">×</button>
            </div>
          `;
        }).join('')}
        <div style="display:flex; gap:4px; margin-top:6px; align-items:center;">
          <select id="selWfEdgeFrom" style="flex:1; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px;">
            ${wf.nodes.map(n => `<option value="${this.escapeAttr(n.id)}">${this.escapeHtml(n.label || n.id)}</option>`).join('')}
          </select>
          <span style="font-size:10px; color:var(--text-muted);">→</span>
          <select id="selWfEdgeTo" style="flex:1; font-size:10px; background:var(--bg-input); color:var(--text-main); border:1px solid var(--border-subtle); border-radius:4px; padding:3px;">
            ${wf.nodes.map(n => `<option value="${this.escapeAttr(n.id)}">${this.escapeHtml(n.label || n.id)}</option>`).join('')}
          </select>
          <button id="btnWfAddEdge" class="btn-secondary" style="font-size:10px; padding:3px 6px;">Link</button>
        </div>
      </div>
    `;

    document.getElementById('btnWfBack')?.addEventListener('click', () => {
      this.selectedWorkflowId = null;
      this.renderPrototypeAdvancedSubmode('logic', container);
    });

    document.getElementById('inpWfName')?.addEventListener('change', (e) => {
      wf.name = e.target.value.trim() || wf.id;
      this.storage.scheduleAutosave(this.doc);
    });

    document.getElementById('btnWfDelete')?.addEventListener('click', () => {
      const i = ext.workflows.findIndex(w => w.id === wf.id);
      if (i !== -1) ext.workflows.splice(i, 1);
      this.selectedWorkflowId = null;
      this.storage.scheduleAutosave(this.doc);
      this.renderPrototypeAdvancedSubmode('logic', container);
    });

    document.getElementById('btnWfTestRun')?.addEventListener('click', async () => {
      const interpreter = new LogicInterpreter();
      const res = await interpreter.execute(wf);
      const out = document.getElementById('wfRunResult');
      if (out) {
        out.textContent = res.success
          ? `▶ Executed ${res.trace.length} node(s) in ${res.virtualTimeMs}ms virtual time.`
          : `✖ ${res.errors.map(err => err.message).join('; ')}`;
      }
    });

    container.querySelectorAll('.wf-node-label').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = Number(inp.dataset.idx);
        if (wf.nodes[idx]) {
          wf.nodes[idx].label = e.target.value.trim();
          this.storage.scheduleAutosave(this.doc);
        }
      });
    });

    container.querySelectorAll('.wf-node-type').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.idx);
        if (wf.nodes[idx]) {
          wf.nodes[idx].type = e.target.value;
          wf.nodes[idx].label = LOGIC_NODE_CATALOGUE[e.target.value]?.label || e.target.value;
          this.storage.scheduleAutosave(this.doc);
          this.renderWorkflowEditor(wf, ext, container);
        }
      });
    });

    container.querySelectorAll('.wf-node-cfg').forEach(el => {
      el.addEventListener('change', (e) => {
        const idx = Number(el.dataset.idx);
        const key = el.dataset.key;
        if (wf.nodes[idx]) {
          wf.nodes[idx].config = wf.nodes[idx].config || {};
          wf.nodes[idx].config[key] = el.type === 'number' ? Number(e.target.value) : e.target.value;
          this.storage.scheduleAutosave(this.doc);
        }
      });
    });

    container.querySelectorAll('.btn-wf-del-node').forEach(btn => {
      btn.addEventListener('click', () => {
        const nId = btn.dataset.nodeId;
        wf.nodes = wf.nodes.filter(n => n.id !== nId);
        wf.edges = wf.edges.filter(e => (e.from?.nodeId || e.fromNodeId) !== nId && (e.to?.nodeId || e.toNodeId) !== nId);
        this.storage.scheduleAutosave(this.doc);
        this.renderWorkflowEditor(wf, ext, container);
      });
    });

    document.getElementById('btnWfAddNode')?.addEventListener('click', () => {
      const type = document.getElementById('selWfAddNodeType')?.value || 'variableSet';
      const meta = LOGIC_NODE_CATALOGUE[type] || { label: type };
      wf.nodes.push({
        id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        type,
        label: meta.label,
        config: {}
      });
      this.storage.scheduleAutosave(this.doc);
      this.renderWorkflowEditor(wf, ext, container);
    });

    container.querySelectorAll('.btn-wf-del-edge').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        wf.edges.splice(idx, 1);
        this.storage.scheduleAutosave(this.doc);
        this.renderWorkflowEditor(wf, ext, container);
      });
    });

    document.getElementById('btnWfAddEdge')?.addEventListener('click', () => {
      const fromId = document.getElementById('selWfEdgeFrom')?.value;
      const toId = document.getElementById('selWfEdgeTo')?.value;
      if (fromId && toId && fromId !== toId) {
        const fromNode = wf.nodes.find(n => n.id === fromId);
        const defaultPort = LOGIC_NODE_CATALOGUE[fromNode?.type]?.outputs?.[0] || 'default';
        wf.edges.push({
          id: `e_${Date.now()}`,
          from: { nodeId: fromId, port: defaultPort },
          to: { nodeId: toId, port: 'context' }
        });
        this.storage.scheduleAutosave(this.doc);
        this.renderWorkflowEditor(wf, ext, container);
      }
    });
  }

  // --- Inspect / Dev Mode Panel Synchronizer (Section 4.3 & Appendix A2.5) ---
  updateInspectPanel() {
    const selectedIds = this.engine.getSelection();
    const boxModelEl = document.getElementById('inspectBoxModelWidget');
    const tokenSec = document.getElementById('inspectTokenUsageSection');
    const codeOut = document.getElementById('inspectCodeOutput');
    if (!codeOut) return;

    if (selectedIds.length === 0) {
      if (boxModelEl) boxModelEl.innerHTML = '';
      if (tokenSec) tokenSec.innerHTML = '';
      codeOut.textContent = '// Select a layer on the canvas to inspect generated code and box model';
      return;
    }

    const node = this.engine.getNode(selectedIds[0]);
    if (!node) return;

    const inspectData = this.inspectGen.generateInspectData(node);
    if (!inspectData) return;

    // Render Box Model
    if (boxModelEl) {
      const bm = inspectData.boxModel;
      boxModelEl.innerHTML = `
        <div class="inspect-box-model">
          <div class="box-model-rect">
            <span style="font-weight: 600;">Padding: ${bm.paddingTop}px ${bm.paddingRight}px ${bm.paddingBottom}px ${bm.paddingLeft}px</span>
            <div class="box-model-content" style="margin-top: 6px;">
              ${bm.width} × ${bm.height} px
            </div>
          </div>
        </div>
      `;
    }

    // Render Tokens Section
    if (tokenSec) {
      tokenSec.innerHTML = `
        <div style="font-size: 11px; color: var(--text-dim); margin-bottom: 4px;">Tokens Referenced:</div>
        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
          <span class="token-chip-badge">Fill: ${inspectData.tokens.fillHex}</span>
          ${inspectData.tokens.radius ? `<span class="token-chip-badge">Radius: ${inspectData.tokens.radius}</span>` : ''}
          ${inspectData.tokens.font ? `<span class="token-chip-badge">Font: ${inspectData.tokens.font}</span>` : ''}
        </div>
      `;
    }

    // Set Code Text
    const lang = this.inspectLang || 'css';
    codeOut.textContent = inspectData[lang] || inspectData.css;

    // Mode Buttons
    document.querySelectorAll('.inspect-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.lang === this.inspectLang);
      btn.onclick = () => {
        this.inspectLang = btn.dataset.lang;
        this.updateInspectPanel();
      };
    });

    document.getElementById('btnCopyInspectSnippet').onclick = () => {
      navigator.clipboard.writeText(codeOut.textContent);
      const btn = document.getElementById('btnCopyInspectSnippet');
      btn.textContent = '<span data-icon="Check"></span> Copied!';
      setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
    };
  }

  // --- Export Panel Synchronizer ---
  updateExportPanel() {
    const container = document.getElementById('exportPanelContent');
    if (!container) return;
    const selectedIds = this.engine.getSelection();

    container.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 12px;">
        <div style="font-size: 11px; color: var(--text-muted);">
          Export selected artboards or layers (or the whole page) as PNG, JPG, PDF, SVG, or React.
        </div>

        <div style="background: var(--bg-surface); padding: 10px; border-radius: 6px; border: 1px solid var(--border-subtle);">
          <div class="section-title">Selection Export</div>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px;">
            <button class="btn-inspector-action" id="btnExportSelPng1x">PNG 1x</button>
            <button class="btn-inspector-action" id="btnExportSelPng2x">PNG 2x</button>
            <button class="btn-inspector-action" id="btnExportSelSvg">SVG Vector</button>
            <button class="btn-inspector-action" id="btnExportSelJpg">JPG</button>
            <button class="btn-inspector-action" id="btnExportSelPdf">PDF</button>
          </div>
        </div>

        <div style="background: var(--bg-surface); padding: 10px; border-radius: 6px; border: 1px solid var(--border-subtle);">
          <div class="section-title">Production Code</div>
          <button class="btn-primary" id="btnExportAllReactBtn" style="width: 100%; margin-top: 8px; font-size: 11px;">
          <span data-icon="Zap"></span> Compile to React Vite Bundle (⌘⇧E)
          </button>
        </div>
      </div>
    `;

    document.getElementById('btnExportSelPng1x')?.addEventListener('click', () => this.exportSelectedAsPng(1));
    document.getElementById('btnExportSelPng2x')?.addEventListener('click', () => this.exportSelectedAsPng(2));
    document.getElementById('btnExportSelSvg')?.addEventListener('click', () => this.exportSelectedAsSvg());
    document.getElementById('btnExportSelJpg')?.addEventListener('click', () => this.exportSelectedAsRaster('jpg', 1));
    document.getElementById('btnExportSelPdf')?.addEventListener('click', () => this.exportSelectedAsRaster('pdf'));
    document.getElementById('btnExportAllReactBtn')?.addEventListener('click', () => this.openExportModal());
  }

  // --- Command Palette Engine Integration (Section A2) ---
  /** Buttons that open editor dialogs (src/ui/kit/editor-dialogs.js). */
  initEditorDialogs() {
    if (typeof document === 'undefined') return;
    document.getElementById('btnOpenCommandPalette')?.addEventListener('click', () => this.toggleCommandPalette());
    document.getElementById('btnOpenLinter')?.addEventListener('click', () => this.openLinterModal());
  }

  toggleCommandPalette() {
    this.setEditorDialog(getEditorDialog()?.kind === 'command-palette' ? null : { kind: 'command-palette' });
  }

  // --- Design System Linter Integration (Section 2.1 & 10) ---
  /** Summary of an import for the import dialog; keeps the result until it is committed. */
  importPreview(result) {
    this._pendingImport = result;
    const rep = result.fidelityReport || {};
    const metrics = rep.metrics || {};
    return {
      format: String(result.format || 'design'),
      score: Number(rep.overallScore) || 0,
      tier: String(rep.fidelityTier || ''),
      pages: metrics.pageCount ?? 0,
      layers: metrics.importedNodeCount ?? 0,
      components: metrics.componentsCount ?? 0,
      interactions: metrics.interactionsCount ?? 0,
      preserved: (rep.preservedFeatures || []).map(String),
      warnings: (rep.warnings || []).map(String),
    };
  }

  async importDesignFile(file) {
    this._pendingImport = null;
    const raw = /\.(?:sketch|fig|jam|deck|buzz|site|make|xd)$/i.test(file.name)
      ? await file.arrayBuffer()
      : await file.text();
    try {
      return this.importPreview(await this.importer.processImport(raw, { fileName: file.name }));
    } catch (err) {
      throw new Error(`Could not process ${file.name}: ${err.message}`);
    }
  }

  /** Static analysis of a React project folder: the first component that converts wins (App first). */
  async importReactFolderFiles(files) {
    this._pendingImport = null;
    const sourceFiles = Array.from(files || [])
      .filter(file => /\.(?:jsx|tsx|js|ts)$/i.test(file.name))
      .filter(file => !/(?:^|\/)(?:node_modules|dist|build|\.git|coverage)\//i.test(file.webkitRelativePath || file.name))
      .sort((a, b) => {
        const rank = file => /(?:^|\/)src\/App\.(?:tsx|jsx|ts|js)$/i.test(file.webkitRelativePath) ? 0
          : /(?:^|\/)App\.(?:tsx|jsx|ts|js)$/i.test(file.webkitRelativePath) ? 1
            : /(?:^|\/)src\/index\.(?:tsx|jsx|ts|js)$/i.test(file.webkitRelativePath) ? 2 : 3;
        return rank(a) - rank(b) || a.webkitRelativePath.localeCompare(b.webkitRelativePath);
      });
    const totalBytes = sourceFiles.reduce((sum, file) => sum + file.size, 0);
    if (!sourceFiles.length) throw new Error('No React JavaScript or TypeScript source files were found in that folder.');
    if (sourceFiles.length > 300 || totalBytes > 10 * 1024 * 1024) {
      throw new Error('React folder exceeds the safe static-analysis limit (300 source files or 10 MB).');
    }
    const failures = [];
    for (const file of sourceFiles) {
      try {
        const result = await this.importer.processImport(await file.text(), { fileName: file.webkitRelativePath || file.name });
        this.showToast(`Imported static JSX from ${file.webkitRelativePath || file.name}.`, 'success');
        return this.importPreview(result);
      } catch (error) {
        failures.push(error.message);
      }
    }
    throw new Error(`Could not import React folder: ${failures[0] || 'no static JSX component could be converted.'}`);
  }

  /** Figma REST API import. The token is used for this one request and not kept. */
  async importFigmaCloudFile(fileUrl, accessToken) {
    this._pendingImport = null;
    const { fileKey, fileData } = await fetchFigmaFile(fileUrl, accessToken);
    const result = await this.importer.processImport(fileData, { format: 'figma', fileName: `${fileKey}.figma.api.json` });
    return this.importPreview(result);
  }

  async importSampleDesign(kind) {
    const samples = {
      sketch: () => [{
          _class: 'document',
          pages: [{
            _class: 'page',
            name: 'Sketch Mobile Flow',
            layers: [{
              _class: 'artboard',
              name: 'iOS Wallet Screen',
              frame: { x: 0, y: 0, width: 393, height: 852 },
              hasBackgroundColor: true,
              backgroundColor: { red: 0.05, green: 0.08, blue: 0.15, alpha: 1 },
              layers: [
                { _class: 'rectangle', name: 'Balance Card', frame: { x: 20, y: 100, width: 353, height: 180 }, fixedRadius: 16, style: { fills: [{ fillType: 0, color: { red: 0.23, green: 0.51, blue: 0.96, alpha: 1 } }] } },
                { _class: 'text', name: 'Balance Amount', frame: { x: 44, y: 130, width: 200, height: 36 }, attributedString: { string: '$48,250.00' } },
                { _class: 'rectangle', name: 'Send Action', frame: { x: 20, y: 310, width: 168, height: 50 }, fixedRadius: 12, style: { fills: [{ fillType: 0, color: { red: 0.1, green: 0.72, blue: 0.5, alpha: 1 } }] } },
                { _class: 'rectangle', name: 'Receive Action', frame: { x: 205, y: 310, width: 168, height: 50 }, fixedRadius: 12, style: { fills: [{ fillType: 0, color: { red: 0.54, green: 0.36, blue: 0.96, alpha: 1 } }] } }
              ]
            }]
          }]
        }, 'wallet_flow.sketch'],
      figma: () => [{
          name: 'SaaS Treasury Dashboard',
          document: {
            type: 'DOCUMENT',
            children: [{
              type: 'CANVAS',
              name: 'Overview Canvas',
              children: [{
                type: 'FRAME',
                name: 'Dashboard Frame',
                absoluteBoundingBox: { x: 100, y: 100, width: 1440, height: 900 },
                layoutMode: 'VERTICAL',
                itemSpacing: 24,
                paddingTop: 32, paddingRight: 32, paddingBottom: 32, paddingLeft: 32,
                fills: [{ type: 'SOLID', color: { r: 0.06, g: 0.09, b: 0.16, a: 1 } }],
                children: [
                  { type: 'TEXT', name: 'Header', characters: 'Enterprise Treasury & Multi-Cloud Liquidity', style: { fontFamily: 'Inter', fontSize: 28, fontWeight: 700 } },
                  { type: 'COMPONENT', name: 'Stats Card', absoluteBoundingBox: { x: 132, y: 180, width: 340, height: 140 }, cornerRadius: 12, fills: [{ type: 'SOLID', color: { r: 0.12, g: 0.16, b: 0.25, a: 1 } }] }
                ]
              }]
            }]
          }
        }, 'treasury.figma.json'],
      svg: () => [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300">
        <rect x="20" y="20" width="160" height="90" rx="8" fill="#3b82f6" />
        <circle cx="280" cy="80" r="50" fill="#10b981" />
        <text x="20" y="180" font-family="Inter" font-size="20" fill="#ffffff">Vector Illustration</text>
      </svg>`, 'illustration.svg'],
    };
    const [data, fileName] = (samples[kind] || samples.svg)();
    return this.importPreview(await this.importer.processImport(data, { fileName }));
  }

  commitPendingImport() {
    const pending = this._pendingImport;
    this._pendingImport = null;
    if (!pending?.document) return;
    const summary = this.mergeImportedDocument(pending.document);
    this.showToast(`Imported ${String(pending.format).toUpperCase()}: ${summary}. Undo with ⌘Z.`, 'success');
    // Imported text often uses fonts this browser has not loaded yet.
    this.loadDocumentFonts().finally(() => {
      const report = this.fontManager.scanDocumentForMissingFonts(this.doc, this.engine.activePageId);
      this.updateMissingFontsBadge();
      if (report.hasUnskippedMissingFonts) this.openMissingFontsModal();
    });
  }

  /**
   * Adds an imported document to the open file, never replacing it. A single
   * page lands on the current page beside the existing work; several pages are
   * added as new pages. One undo step removes the whole import.
   */
  mergeImportedDocument(imported) {
    const pages = (imported?.pages || []).filter(p => Object.keys(p.nodes || {}).length);
    if (!pages.length) return 'nothing to import';
    const remap = page => {
      const ids = new Map(Object.keys(page.nodes).map(id => [id, generateId(page.nodes[id].type || 'node')]));
      const nodes = {};
      for (const [oldId, node] of Object.entries(page.nodes)) {
        const copy = JSON.parse(JSON.stringify(node));
        copy.id = ids.get(oldId);
        copy.parentId = node.parentId ? ids.get(node.parentId) || null : null;
        copy.childIds = (node.childIds || []).map(id => ids.get(id)).filter(Boolean);
        nodes[copy.id] = copy;
      }
      return { nodes, rootIds: (page.rootIds || []).map(id => ids.get(id)).filter(Boolean) };
    };
    let summary = '';
    this.engine.transact('Import', () => {
      if (pages.length === 1) {
        const page = this.engine.getActivePage();
        const { nodes, rootIds } = remap(pages[0]);
        // Place it to the right of everything already on the page.
        let right = -Infinity, top = Infinity;
        for (const id of page.rootIds) {
          const b = computeWorldBounds(page, id);
          right = Math.max(right, b.x + b.width);
          top = Math.min(top, b.y);
        }
        const minX = Math.min(...rootIds.map(id => nodes[id].transform?.x ?? 0));
        const minY = Math.min(...rootIds.map(id => nodes[id].transform?.y ?? 0));
        const dx = right === -Infinity ? 0 : right + 100 - minX;
        const dy = top === Infinity ? 0 : top - minY;
        for (const id of rootIds) { nodes[id].transform.x += dx; nodes[id].transform.y += dy; }
        Object.assign(page.nodes, nodes);
        page.rootIds.push(...rootIds);
        this.engine.setSelection(rootIds);
        summary = `added ${rootIds.length} layer(s) to "${page.name}"`;
      } else {
        const added = pages.map(src => {
          const { nodes, rootIds } = remap(src);
          const page = createPage(src.name || 'Imported page', src.route || '/');
          Object.assign(page, { nodes, rootIds, background: src.background || page.background });
          this.doc.pages.push(page);
          return page;
        });
        this.engine.activePageId = added[0].id;
        this.engine.setSelection([]);
        summary = `added ${added.length} page(s)`;
      }
      if (imported.components?.length) {
        this.doc.components = [...(this.doc.components || []), ...imported.components];
      }
    });
    this.updatePagesList();
    this.updateLayersTree();
    this.updateInspector();
    this.renderer.zoomToFit();
    this.renderer.render();
    this.storage.scheduleAutosave(this.doc);
    return summary;
  }

  openLinterModal() {
    this.setEditorDialog({ kind: 'linter' });
  }

  // Quick prompt runner from Command Palette
  runAiPromptQuick(promptText) {
    this.switchToAiTab();
    const inp = document.getElementById('aiPromptInput');
    if (inp) {
      inp.value = promptText;
      document.getElementById('btnAiGenerate')?.click();
    }
  }

  // --- AI Spec Coverage & Ambiguity Report Modal (Section 2.1 & 6) ---
  showSpecCoverageReport(plan) {
    this.setEditorDialog({
      kind: 'spec-coverage',
      coverage: (plan?.specCoverage || []).map(c => ({ requirement: String(c.requirement ?? ''), status: String(c.status ?? ''), mappedNodeName: c.mappedNodeName ? String(c.mappedNodeName) : undefined })),
      ambiguities: (plan?.ambiguities || []).map(a => ({ topic: String(a.topic ?? ''), assumption: String(a.assumption ?? '') })),
    });
  }

  // --- Layers Tree Synchronizer & Interaction Handlers ---
  initLayersTreeHandlers() {
    if (this._layersTreeHandlersInitialized) return;
    const list = document.getElementById('layersTreeList');
    if (!list) return;
    this._layersTreeHandlersInitialized = true;

    // 1. Drag & Drop Reordering & Reparenting
    list.addEventListener('dragstart', (e) => {
      const item = e.target.closest('.layer-item');
      if (!item || e.target.closest('.layer-btn') || e.target.closest('.layer-chevron') || e.target.closest('.layer-rename-input')) {
        e.preventDefault();
        return;
      }
      this.draggedLayerId = item.dataset.nodeId;
      e.dataTransfer?.setData('text/plain', this.draggedLayerId);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      item.classList.add('dragging');
    });

    list.addEventListener('dragover', (e) => {
      if (!this.draggedLayerId) return;
      const item = e.target.closest('.layer-item');
      if (!item) return;

      const targetId = item.dataset.nodeId;
      const page = this.engine.getActivePage();
      const draggedNode = page?.nodes?.[this.draggedLayerId];
      const targetNode = page?.nodes?.[targetId];
      if (!draggedNode || !targetNode || draggedNode.id === targetNode.id) return;

      // Prevent dragging a node into its own descendant
      let curr = targetNode;
      let isDesc = false;
      while (curr && curr.parentId) {
        if (curr.parentId === draggedNode.id) { isDesc = true; break; }
        curr = page.nodes[curr.parentId];
      }
      if (isDesc) return;

      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

      const bounds = item.getBoundingClientRect();
      const relY = (e.clientY - bounds.top) / bounds.height;
      const isContainer = targetNode.type === 'frame' || targetNode.type === 'group' || targetNode.type === 'component';

      let position = 'before';
      if (isContainer) {
        if (relY < 0.25) position = 'before';
        else if (relY > 0.75) position = 'after';
        else position = 'inside';
      } else {
        position = relY < 0.5 ? 'before' : 'after';
      }

      list.querySelectorAll('.layer-item[data-drop-position]').forEach(el => {
        if (el !== item) delete el.dataset.dropPosition;
      });
      item.dataset.dropPosition = position;
    });

    list.addEventListener('dragleave', (e) => {
      const item = e.target.closest('.layer-item');
      if (item && !item.contains(e.relatedTarget)) {
        delete item.dataset.dropPosition;
      }
    });

    list.addEventListener('drop', (e) => {
      e.preventDefault();
      const item = e.target.closest('.layer-item');
      if (!item || !this.draggedLayerId) return;

      const targetId = item.dataset.nodeId;
      const position = item.dataset.dropPosition || 'before';
      delete item.dataset.dropPosition;

      if (this.draggedLayerId !== targetId) {
        // The panel lists front-most layers first, so dropping visually above
        // a row means "in front of" it — after it in z-order.
        const zPosition = position === 'before' ? 'after' : position === 'after' ? 'before' : position;
        this.engine.reorderNodeTo(this.draggedLayerId, targetId, zPosition);
      }
      this.draggedLayerId = null;
      list.querySelectorAll('.layer-item.dragging').forEach(el => el.classList.remove('dragging'));
    });

    list.addEventListener('dragend', () => {
      this.draggedLayerId = null;
      list.querySelectorAll('.layer-item.dragging').forEach(el => el.classList.remove('dragging'));
      list.querySelectorAll('.layer-item[data-drop-position]').forEach(el => delete el.dataset.dropPosition);
    });

    // 2. Click Interactions (Expand/Collapse, Lock, Visibility, Selection)
    list.addEventListener('click', (e) => {
      const actionBtn = e.target.closest('[data-action]');
      const item = e.target.closest('.layer-item');
      if (!item) return;
      const id = item.dataset.nodeId;
      const page = this.engine.getActivePage();

      // Expand/Collapse toggle
      if (actionBtn && actionBtn.dataset.action === 'toggle-collapse') {
        e.stopPropagation();
        const shouldCollapse = !this.collapsedNodeIds.has(id);
        if (shouldCollapse) {
          this.collapsedNodeIds.add(id);
        } else {
          this.collapsedNodeIds.delete(id);
        }

        // Alt+Click recursively toggles descendants
        if (e.altKey) {
          const toggleRecursive = (nodeId) => {
            const n = page?.nodes?.[nodeId];
            if (!n || !Array.isArray(n.childIds)) return;
            if (shouldCollapse) this.collapsedNodeIds.add(nodeId);
            else this.collapsedNodeIds.delete(nodeId);
            for (const cid of n.childIds) toggleRecursive(cid);
          };
          toggleRecursive(id);
        }
        this.updateLayersTree();
        return;
      }

      // Lock toggle
      if (actionBtn && actionBtn.dataset.action === 'toggle-lock') {
        e.stopPropagation();
        this.engine.toggleLock(id);
        return;
      }

      // Visibility toggle
      if (actionBtn && actionBtn.dataset.action === 'toggle-vis') {
        e.stopPropagation();
        this.engine.toggleVisibility(id);
        return;
      }

      // Ignore row clicks on rename input
      if (e.target.closest('.layer-rename-input')) return;

      // Double-click renames (Figma). Detected here because the first click
      // re-renders the list, so the browser never fires a dblclick on the row.
      const now = Date.now();
      const last = this._lastLayerClick;
      this._lastLayerClick = { id, t: now };
      if (last && last.id === id && now - last.t < 450 && !e.shiftKey && !e.metaKey && !e.ctrlKey &&
          !e.target.closest('.layer-chevron') && !e.target.closest('.layer-btn')) {
        this._lastLayerClick = null;
        this.editingLayerId = id;
        this.updateLayersTree();
        return;
      }

      this._preventTreeScroll = true;
      if (e.metaKey || e.ctrlKey) {
        this.engine.selectToggle(id);
      } else if (e.shiftKey && this.lastSelectedLayerId) {
        const allItems = Array.from(list.querySelectorAll('.layer-item')).map(el => el.dataset.nodeId);
        const idxA = allItems.indexOf(this.lastSelectedLayerId);
        const idxB = allItems.indexOf(id);
        if (idxA !== -1 && idxB !== -1) {
          const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
          const rangeIds = allItems.slice(start, end + 1);
          this.engine.setSelection(rangeIds);
        } else {
          this.engine.setSelection([id]);
        }
      } else {
        this.engine.setSelection([id]);
      }
      this.lastSelectedLayerId = id;
      setTimeout(() => { this._preventTreeScroll = false; }, 100);
    });

    // 3. Double Click for Inline Rename
    list.addEventListener('dblclick', (e) => {
      const item = e.target.closest('.layer-item');
      if (!item || e.target.closest('.layer-chevron') || e.target.closest('.layer-btn')) return;
      const id = item.dataset.nodeId;
      if (this.editingLayerId === id) return; // already renaming (started by the click handler)
      this.editingLayerId = id;
      this.updateLayersTree();
    });

    // 4. Right Click for Context Menu
    list.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const item = e.target.closest('.layer-item');
      if (item && item.dataset.nodeId) {
        const id = item.dataset.nodeId;
        this.openContextMenu(e.clientX, e.clientY, 'layers', id);
      } else {
        this.openContextMenu(e.clientX, e.clientY, 'canvas');
      }
    });

    // 5. Tree <-> Canvas Hover Synchronization
    list.addEventListener('mouseover', (e) => {
      const item = e.target.closest('.layer-item');
      if (item && item.dataset.nodeId) {
        const hoverId = item.dataset.nodeId;
        if (this.renderer.hoveredNodeId !== hoverId) {
          this.renderer.hoveredNodeId = hoverId;
          this.renderer.render();
        }
      }
    });

    list.addEventListener('mouseleave', () => {
      if (this.renderer.hoveredNodeId) {
        this.renderer.hoveredNodeId = null;
        this.renderer.render();
      }
    });
  }

  updateLayersTree() {
    const list = document.getElementById('layersTreeList');
    if (!list) return;

    const page = this.engine.getActivePage();
    if (!page) {
      list.innerHTML = '';
      return;
    }
    const selectedIds = this.engine.getSelection();

    this.collapsedNodeIds = this.collapsedNodeIds || new Set();

    // Auto-expand ancestors of selected nodes so they are visible
    for (const selId of selectedIds) {
      let pId = page.nodes?.[selId]?.parentId;
      while (pId) {
        this.collapsedNodeIds.delete(pId);
        pId = page.nodes?.[pId]?.parentId;
      }
    }

    const query = (this.layerSearchQuery || '').toLowerCase().trim();
    const matchesQuery = (id) => {
      if (!query) return true;
      const n = page.nodes[id];
      if (!n) return false;
      if (n.name.toLowerCase().includes(query)) return true;
      if (Array.isArray(n.childIds)) {
        return n.childIds.some(cid => matchesQuery(cid));
      }
      return false;
    };

    // If search active, auto-expand containers having matching children
    if (query) {
      const expandMatching = (id) => {
        const n = page.nodes[id];
        if (!n || !Array.isArray(n.childIds)) return;
        if (n.childIds.some(cid => matchesQuery(cid))) {
          this.collapsedNodeIds.delete(id);
        }
        for (const cid of n.childIds) expandMatching(cid);
      };
      for (const rootId of (page.rootIds || [])) expandMatching(rootId);
    }

    const escapeHtml = (str) => String(str || '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);

    let html = '';
    const renderLayerItem = (nodeId, depth = 0) => {
      const node = page.nodes[nodeId];
      if (!node) return;
      if (query && !matchesQuery(nodeId)) return;

      const isSelected = selectedIds.includes(nodeId);
      const isEditing = this.editingLayerId === nodeId;
      const hasChildren = Array.isArray(node.childIds) && node.childIds.length > 0;
      const isCollapsed = this.collapsedNodeIds.has(nodeId);

      const icon = node.type === 'frame' ? 'Frame' :
                   node.type === 'text' ? 'Type' :
                   node.type === 'ellipse' ? 'Circle' :
                   node.type === 'line' ? 'Minus' :
                   node.type === 'group' ? 'Layers' :
                   node.type === 'component' ? 'Box' :
                   node.type === 'instance' ? 'Copy' :
                   node.type === 'path' || node.type === 'vector' ? 'PenTool' :
                   node.type === 'image' ? 'Image' :
                   node.type === 'star' ? 'Star' :
                   node.type === 'polygon' ? 'Triangle' :
                   (node.type === 'boolean' || node.type === 'boolean_group') ? (
                     node.booleanOperation === 'subtract' ? 'Minus' :
                     node.booleanOperation === 'intersect' ? 'Circle' :
                     node.booleanOperation === 'exclude' ? 'X' : 'Layers'
                   ) : 'Square';

      const paddingLeft = 6 + depth * 14;

      const chevronHtml = hasChildren
        ? `<button class="layer-chevron ${isCollapsed ? 'collapsed' : ''}" data-action="toggle-collapse" data-node-id="${node.id}" title="${isCollapsed ? 'Expand' : 'Collapse'}" tabindex="-1"><span data-icon="${isCollapsed ? 'ChevronRight' : 'ChevronDown'}" data-icon-size="13"></span></button>`
        : `<span class="layer-chevron-spacer"></span>`;

      const nameHtml = isEditing
        ? `<input type="text" class="layer-rename-input" value="${escapeHtml(node.name)}" data-node-id="${node.id}" spellcheck="false">`
        : `<span class="layer-name" title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</span>`;

      const stateClasses = [
        'layer-item',
        'layer-tree-item',
        isSelected ? 'selected' : '',
        !node.visible ? 'layer-hidden' : '',
        node.locked ? 'layer-locked' : '',
        hasChildren ? 'is-container' : 'is-leaf'
      ].filter(Boolean).join(' ');

      html += `
        <div class="${stateClasses}" data-node-id="${node.id}" draggable="${!isEditing}" style="padding-left: ${paddingLeft}px;">
          ${chevronHtml}
          <span class="layer-icon" title="${node.type}"><span data-icon="${icon}" data-icon-size="14"></span></span>
          ${nameHtml}
          <div class="layer-actions">
            <button class="layer-btn toggle-lock" data-action="toggle-lock" data-node-id="${node.id}" title="${node.locked ? 'Unlock Layer' : 'Lock Layer'}">${node.locked ? '<span data-icon="LockKeyhole"></span>' : '<span data-icon="LockOpen"></span>'}</button>
            <button class="layer-btn toggle-vis" data-action="toggle-vis" data-node-id="${node.id}" title="${node.visible ? 'Hide Layer' : 'Show Layer'}">${node.visible ? '<span data-icon="Eye"></span>' : '<span data-icon="EyeOff"></span>'}</button>
          </div>
        </div>
      `;

      // Figma order: the front-most layer is listed first.
      if (!isCollapsed && hasChildren) {
        for (const cid of [...node.childIds].reverse()) {
          renderLayerItem(cid, depth + 1);
        }
      }
    };

    for (const rootId of [...(page.rootIds || [])].reverse()) {
      renderLayerItem(rootId, 0);
    }

    const prevScroll = list.scrollTop;
    list.innerHTML = html || `<div style="padding: 16px; color: var(--text-dim); font-size: 11px; text-align: center;">No layers found${query ? ` matching "${escapeHtml(query)}"` : ''}.</div>`;
    list.scrollTop = prevScroll;

    // Handle inline rename input focus & lifecycle
    if (this.editingLayerId) {
      const renameInput = list.querySelector('.layer-rename-input');
      if (renameInput) {
        renameInput.focus();
        renameInput.select();
        let committed = false;
        const commitRename = () => {
          if (committed) return;
          committed = true;
          const newName = renameInput.value.trim();
          const targetId = this.editingLayerId;
          this.editingLayerId = null;
          if (newName && page.nodes[targetId] && page.nodes[targetId].name !== newName) {
            this.engine.updateNode(targetId, { name: newName }, 'Rename layer');
          } else {
            this.updateLayersTree();
          }
        };
        renameInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitRename();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            committed = true;
            this.editingLayerId = null;
            this.updateLayersTree();
          }
          e.stopPropagation();
        });
        renameInput.addEventListener('blur', () => {
          commitRename();
        });
        return;
      }
    }

    // Gentle auto-scroll to selected layer if canvas triggered selection
    if (selectedIds.length === 1 && !this._preventTreeScroll) {
      const selEl = list.querySelector(`.layer-item[data-node-id="${selectedIds[0]}"]`);
      if (selEl) {
        selEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  renderTokensList() {
    const list = document.getElementById('tokensTreeList');
    if (!list) return;
    const tokens = this.doc.tokens || [];

    let html = '';
    for (const group of tokens) {
      html += `<div style="padding: 8px 0 4px; font-size: 11px; font-weight: 700; color: var(--text-dim); text-transform: uppercase;">${group.name}</div>`;
      for (const t of group.tokens || []) {
        html += `
          <div style="display: flex; align-items: center; justify-content: space-between; padding: 5px 8px; font-size: 11px; border-bottom: 1px solid var(--border-subtle); background: var(--bg-surface); border-radius: 4px; margin-bottom: 4px; cursor: pointer;" class="token-row" data-token-val="${t.value}" data-token-type="${t.type}">
            <div style="display: flex; align-items: center; gap: 6px;">
              ${t.type === 'color' ? `<div style="width: 12px; height: 12px; border-radius: 3px; background: ${t.value};"></div>` : ''}
              <span>${t.name}</span>
            </div>
            <code style="font-size: 10px; color: var(--text-dim);">${t.value}</code>
          </div>
        `;
      }
    }
    list.innerHTML = html;

    list.querySelectorAll('.token-row').forEach(row => {
      row.addEventListener('click', () => {
        const sel = this.engine.getSelection();
        const val = row.dataset.tokenVal;
        const type = row.dataset.tokenType;
        if (sel.length > 0 && type === 'color') {
          for (const id of sel) {
            this.engine.updateNode(id, { style: { fills: [{ type: 'solid', color: val }] } }, 'Apply Token Color');
          }
        }
      });
    });
  }

  // --- Manipulations & Shortcuts ---
  undo() { this.engine.undo(); }
  redo() { this.engine.redo(); }

  copySelected() {
    const sel = this.engine.getSelection();
    if (!sel || sel.length === 0) return;
    const page = this.engine.getActivePage();
    if (!page) return;

    const clipboardData = [];
    const collectSubtree = (nodeId) => {
      const node = page.nodes[nodeId];
      if (!node) return null;
      const clone = JSON.parse(JSON.stringify(node));
      const children = [];
      if (node.childIds && node.childIds.length > 0) {
        for (const cid of node.childIds) {
          const c = collectSubtree(cid);
          if (c) children.push(c);
        }
      }
      return { node: clone, children };
    };

    for (const id of sel) {
      const item = collectSubtree(id);
      if (item) clipboardData.push(item);
    }

    if (clipboardData.length === 0) return;
    this.clipboard = clipboardData;
    // Replace any image on the system clipboard so ⌘V pastes these layers.
    globalThis.navigator?.clipboard?.writeText?.(`DesignForge: ${clipboardData.length} layer(s)`)?.catch(() => {});
    this.showToast(`Copied ${clipboardData.length} layer(s) to clipboard`, 'info', 1800);
  }

  cutSelected() {
    const sel = this.engine.getSelection();
    if (!sel || sel.length === 0) return;
    this.copySelected();
    this.deleteSelected();
    this.showToast(`Cut ${sel.length} layer(s)`, 'info', 1800);
  }

  paste(targetCoords = null) {
    if (!this.clipboard || this.clipboard.length === 0) {
      this.showToast('Clipboard is empty', 'warning', 1800);
      return;
    }

    const page = this.engine.getActivePage();
    if (!page) return;

    let minX = Infinity;
    let minY = Infinity;
    for (const item of this.clipboard) {
      if (item.node.transform) {
        minX = Math.min(minX, item.node.transform.x);
        minY = Math.min(minY, item.node.transform.y);
      }
    }
    if (minX === Infinity) { minX = 0; minY = 0; }

    const offsetX = targetCoords ? (targetCoords.x - minX) : 24;
    const offsetY = targetCoords ? (targetCoords.y - minY) : 24;

    const newRootIds = [];
    const allPastedNodes = [];

    const existing = indexNodes(this.doc);
    const instantiateSubtree = (item, parentId = null) => {
      const source = existing.get(item.node.id);
      // After a cut the original is gone: keep its id so instances stay linked to a moved main.
      const freshId = source ? generateId(item.node.type || 'node') : item.node.id;
      const clone = JSON.parse(JSON.stringify(item.node));
      if (source) linkCopy(source.page, source.node, clone, !parentId);
      clone.id = freshId;
      clone.parentId = parentId;
      if (!parentId && clone.transform) {
        clone.transform.x += offsetX;
        clone.transform.y += offsetY;
      }
      clone.childIds = [];
      allPastedNodes.push(clone);

      if (item.children && item.children.length > 0) {
        for (const childItem of item.children) {
          const childId = instantiateSubtree(childItem, freshId);
          clone.childIds.push(childId);
        }
      }
      return freshId;
    };

    for (const item of this.clipboard) {
      const newRootId = instantiateSubtree(item, null);
      newRootIds.push(newRootId);
    }

    if (allPastedNodes.length === 0) return;

    this.engine.execute({
      type: 'paste-nodes',
      description: `Paste ${newRootIds.length} object(s)`,
      execute: (eng) => {
        const p = eng.getActivePage();
        for (const node of allPastedNodes) {
          p.nodes[node.id] = node;
          if (!node.parentId) {
            p.rootIds.push(node.id);
          } else if (p.nodes[node.parentId]) {
            if (!p.nodes[node.parentId].childIds.includes(node.id)) {
              p.nodes[node.parentId].childIds.push(node.id);
            }
          }
        }
        eng.setSelection(newRootIds);
        return {
          type: 'undo-paste',
          description: 'Undo Paste',
          execute: (e) => {
            const pg = e.getActivePage();
            for (const node of allPastedNodes) {
              delete pg.nodes[node.id];
              if (!node.parentId) {
                pg.rootIds = pg.rootIds.filter(id => id !== node.id);
              } else if (pg.nodes[node.parentId]) {
                pg.nodes[node.parentId].childIds = pg.nodes[node.parentId].childIds.filter(id => id !== node.id);
              }
            }
            e.setSelection([]);
            return null;
          }
        };
      }
    });

    this.renderer.render();
    this.updateInspector();
    this.updateLayersTree();
    this.showToast(`Pasted ${newRootIds.length} object(s)`, 'success', 1800);
  }

  openContextMenu(clientX, clientY, source = 'canvas', targetNodeId = null) {
    this.lastContextMenuOpenedAt = Date.now();
    this.dragState = null;

    if (source === 'canvas') {
      const coords = this.renderer.screenToCanvas(clientX, clientY);
      const hitNodeId = this.renderer.hitTest(coords.x, coords.y);
      if (hitNodeId) {
        if (!this.engine.getSelection().includes(hitNodeId)) {
          this.engine.setSelection([hitNodeId]);
        }
      } else {
        this.engine.setSelection([]);
      }
      this.lastContextMenuCoords = coords;
      this.renderer.render();
      this.updateInspector();
      this.updateLayersTree();
    } else if (source === 'layers' && targetNodeId) {
      if (!this.engine.getSelection().includes(targetNodeId)) {
        this.engine.setSelection([targetNodeId]);
        this.lastSelectedLayerId = targetNodeId;
      }
      this.lastContextMenuCoords = null;
      this.renderer.render();
      this.updateInspector();
      this.updateLayersTree();
    }

    const selection = this.engine.getSelection();
    const page = this.engine.getActivePage();
    const nodes = selection.map(id => page?.nodes[id]).filter(Boolean);
    const ctx = {
      source,
      count: selection.length,
      multiple: selection.length > 1,
      hasClipboard: Boolean(this.clipboard && this.clipboard.length > 0),
      singleFrameOrGroup: selection.length === 1 && (nodes[0]?.type === 'frame' || nodes[0]?.type === 'group'),
      allLocked: nodes.length > 0 && nodes.every(n => n.locked),
      allHidden: nodes.length > 0 && nodes.every(n => n.visible === false)
    };
    const items = this.contextMenuItems().filter(item => !item.when || item.when(ctx));
    const entries = items.map(item => item.divider
      ? { kind: 'divider', id: item.id }
      : {
          id: item.id,
          label: typeof item.label === 'function' ? item.label(ctx) : item.label,
          shortcut: item.shortcut,
          disabled: Boolean(item.disabled?.(ctx))
        });
    setContextMenu({
      x: clientX,
      y: clientY,
      entries,
      onSelect: id => items.find(item => item.id === id)?.run?.(ctx),
      onClose: () => setContextMenu(null)
    });
  }

  duplicateSelected() {
    const selectedIds = this.engine.getSelection();
    if (selectedIds.length === 0) return;
    this.engine.duplicateNodes(selectedIds);
  }

  deleteSelected() {
    const selectedIds = this.engine.getSelection();
    if (selectedIds.length > 0) {
      this.engine.deleteNodes(selectedIds);
    }
  }

  groupSelected() {
    const selectedIds = this.engine.getSelection();
    if (selectedIds.length > 1) {
      this.engine.groupNodes(selectedIds);
    }
  }

  ungroupSelected() {
    const selectedIds = this.engine.getSelection();
    if (selectedIds.length === 1) {
      this.engine.ungroupNode(selectedIds[0]);
    }
  }

  alignSelected(alignment) {
    const selectedIds = this.engine.getSelection();
    if (selectedIds.length > 1) {
      this.engine.alignNodes(selectedIds, alignment);
    }
  }

  distributeSelected(axis) {
    const selectedIds = this.engine.getSelection();
    if (selectedIds.length > 2) {
      this.engine.distributeNodes(selectedIds, axis);
    }
  }

  addAutoLayoutToSelected() {
    const sel = this.engine.getSelection();
    if (sel.length > 0) {
      this.engine.addAutoLayout(sel[0]);
    }
  }

  removeAutoLayoutFromSelected() {
    const sel = this.engine.getSelection();
    if (sel.length > 0) {
      this.engine.removeAutoLayout(sel[0]);
    }
  }

  /** ⌥⌘K: one layer becomes a main component; several are wrapped in a frame that becomes one. */
  createComponentFromSelection() {
    const sel = this.engine.getSelection();
    if (sel.length === 0) return null;
    if (sel.length === 1) return this.engine.createComponentFromNode(sel[0]);
    return this.engine.transact('Create Component', () => {
      const frameId = this.engine.wrapInFrame(sel, this.nextLayerName('Component'));
      if (!frameId) return null;
      const componentId = this.engine.createComponentFromNode(frameId);
      this.engine.setSelection([frameId]);
      return componentId;
    });
  }

  /**
   * ⇧⌘S: a frame inside a main component becomes a slot; other layers (or several)
   * are wrapped in a new slot frame. Instances can then add, reorder and remove
   * layers in the slot without detaching.
   */
  convertSelectionToSlot() {
    const sel = this.engine.getSelection();
    if (!sel.length) return null;
    const page = this.engine.getActivePage();
    const node = page.nodes[sel[0]];
    try {
      if (sel.length === 1 && node?.type === 'frame') {
        this.engine.convertToSlot(node.id);
        this.showToast(`"${node.name}" is now a slot`, 'success');
        return node.id;
      }
      const id = this.engine.wrapInSlot(sel);
      this.engine.setSelection([id]);
      this.showToast('Wrapped in a new slot', 'success');
      return id;
    } catch (error) {
      this.showToast(error.message, 'warning');
      return null;
    }
  }

  /**
   * Figma Draw's "Create brush": the selected layer becomes brush artwork. Stretch
   * brushes lay it along the stroke; scatter brushes repeat it. The brush is kept in
   * `doc.brushes` and offered first in every stroke's brush menu.
   */
  createBrushFromSelection(type = 'stretch') {
    const id = this.engine.getSelection()[0];
    const node = id && this.engine.getNode(id);
    if (!node) return null;
    const brush = { id: `brush_${Date.now().toString(36)}`, name: `${node.name || 'Brush'} (${type})`, type, sourceNodeId: node.id };
    this.engine.transact('Create Brush', () => { this.doc.brushes = [...(this.doc.brushes || []).filter(b => !(b.sourceNodeId === node.id && b.type === type)), brush]; });
    this.showToast(`${type === 'stretch' ? 'Stretch' : 'Scatter'} brush created: choose it under Stroke › Brush`, 'success');
    this.updateInspector();
    return brush;
  }

  removeSlotFromSelection() {
    const id = this.engine.getSelection()[0];
    if (id && this.engine.removeSlot(id)) this.showToast('Slot removed; the frame and its layers stay', 'info');
  }

  /** Inserts an instance of a main component into a slot, honouring max count and strict preferred instances. */
  insertIntoSlot(slotNodeId, sourceMainId) {
    try {
      const id = this.engine.insertIntoSlot(slotNodeId, sourceMainId);
      this.engine.setSelection([id]);
      return id;
    } catch (error) {
      this.showToast(error.message, 'warning');
      return null;
    }
  }

  selectAll() {
    const page = this.engine.getActivePage();
    this.engine.setSelection([...page.rootIds]);
  }

  zoomIn() { this.renderer.setZoom(this.renderer.zoom * 1.25); this.updateRulers(); }
  zoomOut() { this.renderer.setZoom(this.renderer.zoom * 0.8); this.updateRulers(); }
  zoomToFit() { this.renderer.zoomToFit(); this.updateRulers(); }
  zoom100() {
    const rect = this.renderer.canvas.getBoundingClientRect();
    this.renderer.setZoom(1.0, rect.left + rect.width / 2, rect.top + rect.height / 2);
    this.updateRulers();
  }

  /** ⇧2 — zoom to the selection (falls back to the whole page). */
  zoomToSelection() {
    const sel = this.engine.getSelection();
    if (sel.length === 0) return this.zoomToFit();
    const bounds = this.unionWorldBounds(this.engine.getActivePage(), sel);
    this.renderer.zoomToBounds(bounds, 4);
    this.updateRulers();
  }

  /** ⌘] / ⌘[ / ⌥⌘] / ⌥⌘[ — works on every selected layer as one undo step. */
  reorderSelected(direction) {
    const sel = this.engine.getSelection();
    if (sel.length === 0) return;
    if (this.engine.reorderNodes(sel, direction)) {
      this.renderer.render();
      this.updateLayersTree?.();
    }
  }

  /** Arrow keys move the selection 1px, Shift+arrow 10px (one undo step per press). */
  nudgeSelection(dx, dy) {
    const page = this.engine.getActivePage();
    const ids = this.topLevelSelection(this.engine.getSelection())
      .filter(id => page.nodes[id] && !page.nodes[id].locked);
    if (ids.length === 0) return;
    const before = ids.map(id => ({ id, transform: JSON.parse(JSON.stringify(page.nodes[id].transform)) }));
    for (const id of ids) {
      const t = page.nodes[id].transform;
      t.x = Math.round(t.x + dx);
      t.y = Math.round(t.y + dy);
    }
    this.engine.commitTransforms(before, 'Nudge');
    this.renderer.render();
    this.updateInspector();
  }

  /** Tab / Shift+Tab — select the next / previous sibling layer. */
  selectSibling(step) {
    const page = this.engine.getActivePage();
    const sel = this.engine.getSelection();
    if (sel.length === 0) {
      const first = page.rootIds[page.rootIds.length - 1];
      if (first) this.engine.setSelection([first]);
      return;
    }
    const node = page.nodes[sel[0]];
    if (!node) return;
    const list = node.parentId && page.nodes[node.parentId] ? page.nodes[node.parentId].childIds : page.rootIds;
    const visible = list.filter(id => page.nodes[id]?.visible !== false);
    if (visible.length === 0) return;
    // Layers panel order is top-most first, so "next" walks down the z-order.
    const i = visible.indexOf(node.id);
    const next = visible[((i === -1 ? 0 : i) - step + visible.length) % visible.length];
    this.engine.setSelection([next]);
  }

  /** Esc — leave the current tool / edit mode, else select the parent, else deselect. */
  handleEscape() {
    if (this.cancelPen()) return;
    if (this.closeCommentThread?.()) return;
    if (this.closeVersionHistory?.()) return;
    if (this.isVectorEditMode) return this.drillOutSelection();
    if (this.currentTool && this.currentTool !== 'select') return this.setTool('select');
    const sel = this.engine.getSelection();
    if (sel.length === 0) return;
    const node = this.engine.getNode(sel[0]);
    if (sel.length === 1 && node?.parentId) this.engine.setSelection([node.parentId]);
    else this.engine.clearSelection();
  }

  /** ⌘⇧H — show/hide the selection (all follow the first layer's state). */
  toggleHideSelected() {
    const sel = this.engine.getSelection();
    if (sel.length === 0) return;
    const makeVisible = this.engine.getNode(sel[0])?.visible === false;
    this.engine.updateNodes(sel.map(nodeId => ({ nodeId, patch: { visible: makeVisible } })), makeVisible ? 'Show layers' : 'Hide layers');
    this.renderer.render();
  }

  /** ⌘⇧L — lock/unlock the selection. */
  toggleLockSelected() {
    const sel = this.engine.getSelection();
    if (sel.length === 0) return;
    const lock = !this.engine.getNode(sel[0])?.locked;
    this.engine.updateNodes(sel.map(nodeId => ({ nodeId, patch: { locked: lock } })), lock ? 'Lock layers' : 'Unlock layers');
    this.renderer.render();
  }

  /** ⌥⌘G — wrap the selection in a new frame. */
  frameSelection() {
    const sel = this.topLevelSelection(this.engine.getSelection());
    if (sel.length === 0) return;
    const frameId = this.engine.wrapInFrame(sel, this.nextLayerName('Frame'));
    if (!frameId) {
      this.showToast('Frame selection needs layers that share the same parent.', 'warning');
      return;
    }
    this.renderer.render();
    this.updateLayersTree?.();
  }

  /** ⌘⇧K — pick image files and place each as an image-filled rectangle at
   *  the centre of the view (inside the frame there, if any). */
  /** Places image files at a canvas point (default: the centre of the view). */
  /**
   * Adds a Markdown Spec beside the selected frames (linked to them), or at the canvas
   * centre. Specs are readable by MCP agents (get_specs, get_design_context).
   */
  addSpecForSelection(markdown = '', at = null) {
    const page = this.engine.getActivePage();
    const frameIds = this.engine.getSelection().filter(id => page.nodes[id] && page.nodes[id].type !== 'spec');
    const node = createSpecNode(page, { markdown, frameIds, at: frameIds.length ? null : (at || this.getCanvasCenter()), author: this.workspaceStore?.getAuthSession?.()?.user?.name || null });
    this.engine.transact('Add Spec', () => { node.parentId = null; page.nodes[node.id] = node; page.rootIds.push(node.id); });
    this.engine.setSelection([node.id]);
    return node.id;
  }

  /** Edits a spec's markdown / status / links, keeping its title and card height in step. */
  updateSpec(nodeId, patch) {
    const node = this.engine.getNode(nodeId);
    if (node?.type !== 'spec') return;
    const spec = { ...node.spec, ...patch, updatedAt: new Date().toISOString(), updatedBy: this.workspaceStore?.getAuthSession?.()?.user?.name || node.spec.updatedBy || null };
    this.engine.updateNode(nodeId, { spec, name: `Spec · ${specTitle(spec.markdown)}`, transform: { height: specCardHeight(spec.markdown, node.transform.width) } }, 'Edit Spec');
  }

  /** Dropped .md files become Specs (linked to the frame they are dropped on). */
  async placeMarkdownFiles(fileList, at = null) {
    const files = [...(fileList || [])].filter(f => /\.(md|markdown)$/i.test(f.name) || f.type === 'text/markdown');
    const ids = [];
    for (const file of files.slice(0, 10)) {
      const text = await file.text().catch(() => '');
      if (!text.trim()) continue;
      const page = this.engine.getActivePage();
      const frameId = at ? this.findDropFrame(page, at) : null;
      if (frameId) this.engine.setSelection([frameId]); else this.engine.setSelection([]);
      ids.push(this.addSpecForSelection(text.slice(0, 200_000), at));
    }
    if (ids.length) this.showToast(`Added ${ids.length} spec${ids.length === 1 ? '' : 's'} from Markdown`, 'success');
    return ids;
  }

  async placeImageFiles(fileList, at = null) {
    const files = [...(fileList || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length) return [];
    const center = at || this.getCanvasCenter();
    const page = this.engine.getActivePage();
    const parentId = this.findDropFrame(page, center);
    const origin = parentId ? computeWorldBounds(page, parentId) : { x: 0, y: 0 };
    let offset = 0;
    const created = [];
    for (const file of files) {
      const url = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      }).catch(() => null);
      if (!url) continue;
      const size = await new Promise(resolve => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve({ w: 400, h: 300 });
        img.src = url;
      });
      const scale = Math.min(1, 800 / Math.max(size.w, size.h, 1));
      const w = Math.max(1, Math.round(size.w * scale));
      const h = Math.max(1, Math.round(size.h * scale));
      const node = createNode('rectangle', {
        name: file.name.replace(/\.[^.]+$/, '') || this.nextLayerName('Image'),
        transform: { x: Math.round(center.x - origin.x - w / 2 + offset), y: Math.round(center.y - origin.y - h / 2 + offset), width: w, height: h },
        style: { fills: [{ type: 'image', url, scaleMode: 'fill', opacity: 1 }], cornerRadius: 0 }
      });
      this.engine.addNode(node, parentId, 'Place image');
      created.push(node.id);
      offset += 24;
    }
    if (created.length) {
      this.engine.setSelection(created);
      this.renderer.render();
      this.updateLayersTree?.();
    }
    return created;
  }

  /** ⌘V: an image on the system clipboard is placed; otherwise paste layers. */
  handlePasteEvent(event) {
    const target = document.activeElement;
    if (target && (/^(input|textarea|select)$/i.test(target.tagName) || target.isContentEditable)) return;
    if (this.workspaceShellView && this.workspaceShellView !== 'editor') return;
    const images = [...(event.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    event.preventDefault();
    if (images.length) void this.placeImageFiles(images);
    else this.paste();
  }

  /** Drag image files from the desktop straight onto the canvas. */
  initImageDropAndPaste() {
    window.addEventListener('paste', (e) => this.handlePasteEvent(e));
    const wrapper = document.getElementById('canvasWrapper');
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    wrapper?.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    wrapper?.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const rect = this.renderer.canvas.getBoundingClientRect();
      const { zoom, panX, panY } = this.renderer;
      const dropAt = { x: (e.clientX - rect.left - panX) / zoom, y: (e.clientY - rect.top - panY) / zoom };
      void this.placeImageFiles(e.dataTransfer.files, dropAt);
      void this.placeMarkdownFiles(e.dataTransfer.files, dropAt);
    });
  }

  placeImage() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.addEventListener('change', () => this.placeImageFiles(input.files));
    input.click();
  }

  // --- Figma Functional Map Modes & Interactions (MD/figma-design-page-functional-map.md) ---

  switchRightTab(mode) {
    if (typeof this.rightSidebarModeSwitcher !== 'function') {
      throw new Error('Right sidebar is not initialized.');
    }
    this.rightSidebarModeSwitcher(mode);
  }

  toggleDevMode(force) {
    this.isDevMode = typeof force === 'boolean' ? force : !this.isDevMode;
    const badge = document.getElementById('devModeBadge');
    const devBtn = document.getElementById('btnDevModeToggle');

    if (this.isDevMode) {
      if (badge) badge.style.display = 'inline-flex';
      if (devBtn) devBtn.classList.add('active');
      this.switchRightTab('inspect');
      this.showToast('Dev Mode Active (⇧D): Inspection, code generation, and export specs enabled.');
    } else {
      if (badge) badge.style.display = 'none';
      if (devBtn) devBtn.classList.remove('active');
      this.switchRightTab('design');
      this.showToast('Returned to Design Canvas Mode');
    }
  }

  resolveSelectionTarget(leafHitId, isDeepSelect = false) {
    if (!leafHitId) return null;
    const page = this.engine.getActivePage();
    if (!page || !page.nodes) return leafHitId;

    if (isDeepSelect) {
      return leafHitId;
    }

    const currentSelection = this.engine.getSelection();

    // Find the hierarchy chain from root down to leafHitId
    const chain = [];
    let cur = page.nodes[leafHitId];
    while (cur) {
      chain.unshift(cur.id);
      cur = cur.parentId ? page.nodes[cur.parentId] : null;
    }

    // In standard design tools (Figma/Sketch), composite containers (groups and boolean groups)
    // act as atomic selection units unless they or one of their children are already selected.
    // Nested frames, components and instances behave like groups (Figma rule):
    // only children of top-level frames are directly clickable.
    const atomicTypes = new Set(['group', 'boolean_group', 'frame', 'component', 'instance', 'button']);
    for (let i = 0; i < chain.length - 1; i++) {
      const ancestorId = chain[i];
      const ancestor = page.nodes[ancestorId];
      const isTopLevelFrame = i === 0 && ancestor?.type !== 'group' && ancestor?.type !== 'boolean_group';
      if (ancestor && atomicTypes.has(ancestor.type) && !isTopLevelFrame) {
        const isSelectedOrChildSelected = chain.slice(i).some(id => currentSelection.includes(id));
        if (!isSelectedOrChildSelected) {
          return ancestorId;
        }
      }
    }

    return leafHitId;
  }

  drillInSelection() {
    if (this.penState) return this.finishPen();
    const sel = this.engine.getSelection();
    if (sel.length === 0) return;
    const page = this.engine.getActivePage();
    const node = page.nodes[sel[0]];
    if (!node) return;

    if (node.childIds && node.childIds.length > 0) {
      // Container node: select its first child
      this.engine.setSelection([node.childIds[0]]);
      this.showToast(`Drilled into: ${page.nodes[node.childIds[0]]?.name || 'Child layer'}`);
    } else if (node.type === 'vector' || node.type === 'rectangle' || node.type === 'ellipse' || node.type === 'line') {
      // Leaf geometry node: enter Vector Edit Mode (Figma vector point mode)
      this.isVectorEditMode = true;
      this.renderer.isVectorEditMode = true;
      this.renderer.render();
      this.showToast('Vector Edit Mode active: anchor points visible. Press Esc to exit.');
    }
  }

  drillOutSelection() {
    if (this.isVectorEditMode) {
      this.isVectorEditMode = false;
      this.renderer.isVectorEditMode = false;
      this.renderer.render();
      this.showToast('Exited Vector Edit Mode');
      return;
    }

    const sel = this.engine.getSelection();
    if (sel.length === 0) return;
    const page = this.engine.getActivePage();
    const node = page.nodes[sel[0]];
    if (node && node.parentId) {
      this.engine.setSelection([node.parentId]);
      this.showToast(`Selected parent: ${page.nodes[node.parentId]?.name || 'Parent frame'}`);
    }
  }

  toggleOutlineView() {
    this.renderer.outlineViewOnly = !this.renderer.outlineViewOnly;
    this.renderer.render();
    this.showToast(this.renderer.outlineViewOnly ? 'Outline View Enabled (⌘Y)' : 'Render View Restored');
  }

  /** Show or hide every layout grid (Figma ⌃G). */
  toggleLayoutGrids() {
    this.renderer.layoutGridsHidden = !this.renderer.layoutGridsHidden;
    this.renderer.render();
    notifyUI('menus');
    this.showToast(this.renderer.layoutGridsHidden ? 'Layout grids hidden' : 'Layout grids shown');
  }

  togglePixelGrid() {
    this.renderer.showPixelGrid = !this.renderer.showPixelGrid;
    this.renderer.render();
    this.showToast(this.renderer.showPixelGrid ? 'Pixel Grid Enabled (⇧\')' : 'Pixel Grid Disabled');
  }

  toggleRulers() {
    this.showRulers = !this.showRulers;
    const rh = document.getElementById('canvasRulerH');
    const rv = document.getElementById('canvasRulerV');
    if (rh) rh.style.display = this.showRulers ? 'block' : 'none';
    if (rv) rv.style.display = this.showRulers ? 'block' : 'none';
    if (this.showRulers && this.rulerEngine) {
      this.rulerEngine.updateRulerSizes();
    }
    this.renderer?.render?.();
    this.showToast(this.showRulers ? 'Rulers Enabled (⇧R)' : 'Rulers Hidden');
  }

  toggleGuides() {
    if (this.rulerEngine) {
      this.rulerEngine.toggleGuidesVisibility();
    }
  }

  toggleLockGuides() {
    if (this.rulerEngine) {
      this.rulerEngine.toggleLockGuides();
    }
  }

  clearAllGuides() {
    if (this.rulerEngine) {
      this.rulerEngine.clearAllGuides();
      this.showToast('All guides cleared');
    }
  }

  toggleUI() {
    this.uiHidden = !this.uiHidden;
    const left = document.querySelector('.left-sidebar');
    const right = document.querySelector('.right-inspector');
    if (left) left.style.display = this.uiHidden ? 'none' : 'flex';
    if (right) right.style.display = this.uiHidden ? 'none' : 'flex';
    this.renderer.resize?.();
    this.showToast(this.uiHidden ? 'Panels Hidden (⌘\\)' : 'Panels Restored');
  }

  flipSelected(direction) {
    const sel = this.engine.getSelection();
    if (sel.length === 0) return;
    const page = this.engine.getActivePage();
    for (const id of sel) {
      const node = page.nodes[id];
      if (!node) continue;
      const currentScaleX = node.transform.scaleX !== undefined ? node.transform.scaleX : 1;
      const currentScaleY = node.transform.scaleY !== undefined ? node.transform.scaleY : 1;
      if (direction === 'horizontal') {
        this.engine.updateNode(id, { transform: { scaleX: currentScaleX * -1 } }, 'Flip Horizontal');
      } else {
        this.engine.updateNode(id, { transform: { scaleY: currentScaleY * -1 } }, 'Flip Vertical');
      }
    }
  }

  openBulkRenameModal() {
    const count = this.engine.getSelection().length;
    if (count === 0) {
      this.showToast('Select one or more layers to rename (⌘R).');
      return;
    }
    this.setEditorDialog({ kind: 'bulk-rename', count });
  }

  applyBulkRename(pattern, findText = '', replaceText = '') {
    const sel = this.engine.getSelection();
    const page = this.engine.getActivePage();
    sel.forEach((id, idx) => {
      const node = page.nodes[id];
      if (!node) return;
      let newName = pattern;
      if (findText) {
        newName = node.name.replaceAll(findText, replaceText);
      } else if (pattern.includes('$n')) {
        newName = pattern.replace('$n', String(idx + 1));
      } else if (pattern.includes('$N')) {
        newName = pattern.replace('$N', String(idx + 1).padStart(2, '0'));
      }
      this.engine.updateNode(id, { name: newName }, 'Bulk Rename Layer');
    });
    this.updateLayersTree();
    this.showToast(`Renamed ${sel.length} layers.`);
  }

  // --- External Design Import Engine (MD/Design.md) ---

  openImportModal() {
    this._pendingImport = null;
    this.setEditorDialog({ kind: 'import' });
  }

  async importDesignData(rawInput, fileName = 'imported_design') {
    try {
      this.showToast(`Analyzing and parsing ${fileName}...`);
      const result = await this.importer.processImport(rawInput, { fileName });

      if (result.success && result.document) {
        this.replaceDocument(result.document);

        const score = result.fidelityReport?.overallScore || 95;
        const tier = result.fidelityReport?.fidelityTier || 'High Fidelity';
        this.showToast(`Imported ${result.format.toUpperCase()} successfully: ${score}% Fidelity (${tier})!`);
        return result;
      }
    } catch (err) {
      console.error('Import error:', err);
      this.showToast(`Import failed: ${err.message}`, 'error');
      throw err;
    }
  }

  replaceDocument(nextDocument) {
    this.doc = nextDocument;
    // Live collaboration follows the open file.
    if (this.collabClient && nextDocument.id && this.collabClient.projectId !== nextDocument.id && this.collabClient.ws) {
      this.collabClient.connect(nextDocument.id);
    }
    const projectTitleInput = document.getElementById('projectTitleInput');
    if (projectTitleInput) projectTitleInput.value = nextDocument.name || 'Untitled Project';
    this.engine = new CommandEngine(this.doc);
    this.renderer.engine = this.engine;
    this.ai.engine = this.engine;
    this.linter.engine = this.engine;
    this.inspectGen.doc = this.doc;
    this.prototype.doc = this.doc;

    this.dsRegistry = new DesignSystemRegistry(this.doc, this.storage, this.engine);
    this.aiTokenWizard.registry = this.dsRegistry;
    this.responsiveTokenEngine.registry = this.dsRegistry;
    this.compVarExtractor.registry = this.dsRegistry;
    this.compVarExtractor.engine = this.engine;
    this.compVarManager.registry = this.dsRegistry;
    this.compVarManager.engine = this.engine;
    this.dsImporter.registry = this.dsRegistry;
    this.dsUi.registry = this.dsRegistry;
    this.dsUi.wizard = this.aiTokenWizard;
    this.dsUi.responsive = this.responsiveTokenEngine;
    this.dsUi.extractor = this.compVarExtractor;
    this.dsUi.importer = this.dsImporter;
    // The AI pipeline must read and write the newly opened document and use
    // its design system, not the one open when the app started.
    this.ai.setDocument(this.doc, this.engine, this.dsRegistry);
    this.renderAssetsLibraries();
    this.updateAiDesignSystemSummary();

    this.bindCanvasEvents();
    this.bindEngineEvents();
    this.updatePagesList();
    this.updateLayersTree();
    this.updateInspector();
    this.renderer.zoomToFit();
    this.renderer.render();
    this.updateRulers();
    this.storage.scheduleAutosave(this.doc);
    this.refreshOpenPrototypePreview();
    this.updateMissingFontsBadge();
    // Load what the document needs (saved fonts; this computer's fonts when
    // access was granted earlier), then ask about whatever is still missing.
    const doc = this.doc;
    this.loadDocumentFonts().finally(() => {
      if (this.doc !== doc) return;
      try {
        const report = this.fontManager.scanDocumentForMissingFonts(this.doc, this.engine.activePageId);
        if (report.hasUnskippedMissingFonts && typeof document !== 'undefined') {
          this.openMissingFontsModal();
        }
      } catch (e) {
        // Non-blocking in tests or background loads
      }
    });
  }

  /** Font families used by text layers in the open document. */
  documentFontFamilies() {
    const families = new Set();
    for (const page of this.doc?.pages || []) {
      for (const node of Object.values(page.nodes || {})) {
        if (node?.text?.fontFamily) families.add(this.fontManager.cleanFontFamily(node.text.fontFamily));
      }
    }
    return [...families];
  }

  /**
   * Loads the open document's missing fonts without asking: fonts uploaded
   * earlier, Google families loaded earlier, and this computer's fonts when
   * local font access was already granted.
   */
  async loadDocumentFonts() {
    if (typeof window === 'undefined' || !this.fontLoader) return [];
    const missing = this.documentFontFamilies().filter(f => !this.fontManager.isFontAvailable(f));
    try {
      const loaded = await this.fontLoader.restore(missing);
      this._fontSystemAccess = await this.fontLoader.systemPermission();
      if (loaded.length) this.afterFontsLoaded();
      return loaded;
    } catch {
      return [];
    }
  }

  /** Redraws text and refreshes the missing-font badge after fonts arrive. */
  afterFontsLoaded() {
    this.renderer?.render();
    this.updateInspector?.();
    this.updateMissingFontsBadge();
  }

  saveProject() {
    const filename = this.storage.exportDForgeFile(this.doc);
    const badge = document.getElementById('saveStatusText');
    if (badge) {
      badge.textContent = `Saved ${filename}`;
      setTimeout(() => { badge.textContent = 'Saved locally'; }, 3000);
    }
  }

  openProjectPicker() {
    document.getElementById('dforgeFileInput')?.click();
  }

  // --- Figma-Inspired Typography & Missing Fonts Subsystem ---
  initFontManagement() {
    if (typeof window === 'undefined') return;

    // 1. Asynchronously scan local system typography via Local Font Access API
    this.fontManager.scanSystemFonts().then(res => {
      this._fontScanStatus = res.nativeCount > 0
        ? `${res.totalInstalled} system and web fonts available (${res.nativeCount} local)`
        : `${res.totalInstalled} system and web fonts available`;
    }).catch(() => {});

    // Fonts finishing loading (web fonts, or ones FontLoader added) change how
    // text measures and draws: redraw, and re-check what is missing.
    document.fonts?.addEventListener?.('loadingdone', () => this.afterFontsLoaded());
    this.loadDocumentFonts();

    // 2. Wire Topbar Missing Fonts Badge
    document.getElementById('btnTopMissingFontsBadge')?.addEventListener('click', () => {
      this.openMissingFontsModal();
    });

    // 4. Initial badge check
    this.updateMissingFontsBadge();
  }

  updateMissingFontsBadge() {
    if (typeof document === 'undefined') return;
    const report = this.fontManager.scanDocumentForMissingFonts(this.doc, this.engine.activePageId);
    const badge = document.getElementById('btnTopMissingFontsBadge');
    const countEl = document.getElementById('topMissingFontsCount');
    const unskippedCount = report.missingFonts.filter(m => !m.isSkipped).length;

    if (badge && countEl) {
      if (unskippedCount > 0) {
        badge.style.display = 'inline-flex';
        countEl.textContent = unskippedCount;
      } else {
        badge.style.display = 'none';
      }
    }
  }

  openMissingFontsModal(options = {}) {
    if (typeof document === 'undefined') return;
    this.setEditorDialog({ kind: 'missing-fonts', targetFont: options.targetFont || undefined });
  }

  closeMissingFontsModal() {
    if (getEditorDialog()?.kind === 'missing-fonts') this.setEditorDialog(null);
  }


  exportSelectedAsSvg() {
    try {
      const sel = this.engine.getSelection();
      const page = this.engine.getActivePage();
      const ids = sel.length ? sel : page.rootIds;
      const svg = buildSvgExport(this.doc, page, ids);
      const blob = new Blob([svg], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${this.doc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-selection.svg`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      this.showToast(`Could not export SVG: ${error.message}`, 'error');
    }
  }

  exportSelectedAsPng(scale = 1) {
    return this.exportSelectedAsRaster('png', scale);
  }

  /** Exports the selection (or the whole page) as PNG, JPG or PDF. */
  async exportSelectedAsRaster(format = 'png', scale = 1) {
    const label = format.toUpperCase();
    try {
      const page = this.engine.getActivePage();
      const ids = this.engine.getSelection().length ? this.engine.getSelection() : page.rootIds;
      const svg = buildSvgExport(this.doc, page, ids);
      const svgUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      try {
        const image = new Image();
        image.src = svgUrl;
        await image.decode();
        // PDF pages stay at design size; render at 2x so they stay sharp.
        const renderScale = format === 'pdf' ? 2 : scale;
        const output = document.createElement('canvas');
        output.width = Math.ceil(image.naturalWidth * renderScale);
        output.height = Math.ceil(image.naturalHeight * renderScale);
        const context = output.getContext('2d');
        if (!context) throw new Error('Could not create an image export surface.');
        if (format !== 'png') {
          // JPEG has no transparency; without this it renders black.
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, output.width, output.height);
        }
        context.scale(renderScale, renderScale);
        context.drawImage(image, 0, 0);
        const type = format === 'png' ? 'image/png' : 'image/jpeg';
        let blob = await new Promise(resolve => output.toBlob(resolve, type, 0.92));
        if (!blob) throw new Error(`${label} rendering failed.`);
        if (format === 'pdf') {
          // Text goes in as an invisible layer too, so it can be selected and searched.
          const measureCtx = document.createElement('canvas').getContext('2d');
          const measure = (text, node) => {
            const t = node.text || {};
            measureCtx.font = `${t.fontWeight || 400} ${Number(t.fontSize || 16)}px ${t.fontFamily || 'sans-serif'}`;
            measureCtx.letterSpacing = `${Number(t.letterSpacing) || 0}px`;
            return measureCtx.measureText(text).width;
          };
          const pdf = buildImagePdf(new Uint8Array(await blob.arrayBuffer()), {
            width: image.naturalWidth, height: image.naturalHeight, imageWidth: output.width, imageHeight: output.height,
            textRuns: collectPdfTextRuns(page, ids, measure)
          });
          blob = new Blob([pdf], { type: 'application/pdf' });
        }
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        const suffix = format === 'pdf' ? '' : `-${scale}x`;
        anchor.download = `${this.doc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-selection${suffix}.${format}`;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } finally {
        URL.revokeObjectURL(svgUrl);
      }
    } catch (error) {
      this.showToast(`Could not export ${label}: ${error.message}`, 'error');
    }
  }

  // --- Native AI Assistant & Markdown Generation (Section 5 & 6) ---
  async handleAiGenerate(overridePrompt = null) {
    const diffBox = document.getElementById('aiDiffBox');
    const applyBtn = document.getElementById('btnAiApply');
    const progressBar = document.getElementById('aiProgressBar');
    const progressText = document.getElementById('aiProgressText');
    const stream = document.getElementById('aiConversationStream');

    if (progressBar) progressBar.style.display = 'flex';
    if (diffBox) diffBox.style.display = 'none';
    if (applyBtn) applyBtn.style.display = 'none';

    try {
      const specMode = this.aiInputMode === 'markdown' && !overridePrompt;
      const mdText = specMode ? document.getElementById('aiMarkdownInput')?.value?.trim() : '';
      if (specMode && !mdText) throw new Error('Please enter or import a Markdown specification.');

      if (specMode) {
        // Unified markdown path: generateFromMarkdownSpec handles both the LLM and template paths,
        // producing per-screen pages and prototype connections when the spec lists multiple screens.
        const { plan: mdPlan } = await this.ai.service.generateFromMarkdownSpec(
          mdText,
          (prog) => { if (progressText) progressText.textContent = `[Step ${prog.step}/${prog.total}] ${prog.message}`; }
        );
        this.pendingAiPlan = mdPlan;
        if (mdPlan.specCoverage) this.showSpecCoverageReport(mdPlan);
        if (stream) {
          const screenNote = mdPlan.screenCount > 1 ? ` (${mdPlan.screenCount} screens)` : '';
          stream.innerHTML += `
            <div class="ai-chat-bubble user"><span data-icon="FileText"></span> Specification${screenNote}</div>
            <div class="ai-chat-bubble assistant">${this.escapeAttr(mdPlan.explanation)}</div>
          `;
          stream.scrollTop = stream.scrollHeight;
        }
      } else {
        const promptInput = document.getElementById('aiPromptInput');
        const prompt = (typeof overridePrompt === 'string' && overridePrompt.trim()) ? overridePrompt.trim() : promptInput?.value?.trim();
        if (!prompt) throw new Error('Please enter a prompt.');

        // Detect journey mode so the status message is informative
        const { detectJourneyIntent } = await import('./ai/service.js');
        const journeyIntent = detectJourneyIntent(prompt);
        if (journeyIntent.isJourney && progressText) {
          progressText.textContent = `Journey mode — generating multi-screen flow...`;
        }

        this.pendingAiPlan = await this.ai.generateDesignPlan(prompt, (prog) => {
          if (progressText) progressText.textContent = `[Step ${prog.step}/${prog.total}] ${prog.message}`;
        });

        if (stream) {
          // Prompt and provider text are untrusted: text nodes, never markup.
          const userBubble = document.createElement('div');
          userBubble.className = 'ai-chat-bubble user';
          userBubble.textContent = prompt;
          const reply = document.createElement('div');
          reply.className = 'ai-chat-bubble assistant';
          reply.textContent = this.pendingAiPlan.explanation || '';
          stream.append(userBubble, reply);
          const usage = this.pendingAiPlan.usage;
          if (usage) {
            stream.append(costLine(usage));
            this.aiConversationTotal = addToTotal(this.aiConversationTotal, usage);
            const totalEl = document.getElementById('aiCostTotal');
            if (totalEl) totalEl.textContent = totalText(this.aiConversationTotal);
          }
          stream.scrollTop = stream.scrollHeight;
        }
        if (promptInput) this.tokenMeter?.refresh();
      }

      if (progressBar) progressBar.style.display = 'none';

      if (diffBox && this.pendingAiPlan) {
        diffBox.style.display = 'block';
        const ops = this.pendingAiPlan.operations || [];
        diffBox.innerHTML = `
          <div style="font-weight: 700; color: var(--purple-text); margin-bottom: 4px;"><span data-icon="Sparkles"></span> Proposed: ${this.pendingAiPlan.intent}</div>
          <div style="font-size: 11px; color: var(--text-muted); line-height: 1.4; margin-bottom: 8px;">${this.pendingAiPlan.explanation}</div>
          <div style="font-size: 10px; color: var(--text-dim); display: flex; justify-content: space-between; align-items: center;">
            <span>${(() => {
              const pageOps = ops.filter(o => (o.type || o.op) === 'CreatePage').length;
              const connOps = ops.filter(o => (o.type || o.op) === 'CreatePrototypeConnection').length;
              return pageOps > 1
                ? `${pageOps} screens · ${ops.length} operations · ${connOps} connection(s)`
                : `${ops.length} atomic operation(s)`;
            })()}</span>
            <span>Fully Undoable (⌘Z)</span>
          </div>
          ${this.formatDesignSystemUsage(this.pendingAiPlan.designSystemUsage)}
          ${this.pendingAiPlan.specCoverage ? `
            <div style="margin-top: 8px;">
              <button class="menu-dropdown-btn-sm" id="btnViewSpecReportInDiff" style="color: var(--info-text); font-size: 10px;"><span data-icon="Copy"></span> View Spec Coverage & Ambiguity Report</button>
            </div>
          ` : ''}
        `;
        document.getElementById('btnViewSpecReportInDiff')?.addEventListener('click', () => {
          this.showSpecCoverageReport(this.pendingAiPlan);
        });
      }
      if (applyBtn) applyBtn.style.display = 'block';
    } catch (err) {
      if (progressBar) progressBar.style.display = 'none';
      if (diffBox) {
        diffBox.style.display = 'block';
        // Provider text is untrusted: build with textContent, never innerHTML.
        const box = document.createElement('div');
        box.className = 'ai-error';
        box.setAttribute('role', 'alert');
        const headline = document.createElement('div');
        headline.style.cssText = 'color: var(--danger-text, #ef4444); font-weight: 600; line-height: 1.4;';
        headline.textContent = err.message;
        box.append(headline);
        if (err.rawMessage && err.rawMessage !== err.message) {
          const details = document.createElement('details');
          details.style.cssText = 'margin-top: 6px; font-size: 10px; color: var(--text-muted);';
          const summary = document.createElement('summary');
          summary.textContent = 'Details';
          const raw = document.createElement('div');
          raw.style.cssText = 'margin-top: 4px; word-break: break-word;';
          raw.textContent = `${err.provider || ''}${err.statusCode ? ` ${err.statusCode}` : ''}: ${err.rawMessage}`;
          details.append(summary, raw);
          box.append(details);
        }
        diffBox.replaceChildren(box);
      }
    }
  }

  /** One line describing which design-system components a plan uses. */
  formatDesignSystemUsage(usage) {
    if (!usage) return '';
    const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const parts = Object.entries(usage.byLibrary || {}).map(([lib, n]) => `${esc(lib)} ${n}`);
    const text = usage.componentCount > 0
      ? `Design system: ${usage.componentCount} component(s) — ${parts.join(', ')}`
      : `Design system: no library components placed (${usage.availableComponents} available); project tokens are applied on Apply`;
    return `<div style="font-size: 10px; color: var(--text-dim); margin-top: 4px;">${text}</div>`;
  }

  handleAiApply() {
    if (!this.pendingAiPlan) return;
    let result = null;
    if (this.pendingAiPlan.dfir) {
      result = this.ai.applyDfir(this.pendingAiPlan.dfir);
    } else {
      result = this.ai.executePlan(this.pendingAiPlan);
    }
    const ds = result?.designSystem;
    if (ds) {
      const placed = result.insertedComponents?.length || 0;
      const bound = (ds.snapped || 0) + (ds.boundFromModel || 0);
      this.showToast(`Applied with design system: ${placed} component(s) placed, ${bound} value(s) bound to project tokens` +
        (ds.offSystem?.length ? `, ${ds.offSystem.length} off-system value(s)` : ''), 'success');
    }
    // For multi-screen plans: switch to the first new page and show a toast
    const createdPages = result?.createdPageIds;
    if (createdPages?.length > 1) {
      this.engine.setActivePage(createdPages[0]);
      this.updatePageListUI?.();
      this.showToast(`${createdPages.length} screens created`, 'success');
    }
    this.pendingAiPlan = null;
    const diffBox = document.getElementById('aiDiffBox');
    const applyBtn = document.getElementById('btnAiApply');
    if (diffBox) diffBox.style.display = 'none';
    if (applyBtn) applyBtn.style.display = 'none';
    const promptInput = document.getElementById('aiPromptInput');
    if (promptInput) promptInput.value = '';
    this.renderer.zoomToFit();
    this.updateInspector();
  }

  handleAuditDesign() {
    const report = this.ai.auditDocument();
    const diffBox = document.getElementById('aiDiffBox');
    if (!diffBox) return;

    diffBox.style.display = 'block';

    if (report.findings.length === 0) {
      diffBox.innerHTML = `
        <div style="color: var(--status-success-text); font-weight: 700;"><span data-icon="Check"></span> All Design Checks Passed!</div>
        <div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">Zero layout overflow, WCAG contrast compliant, and 100% token consistency across all elements.</div>
      `;
      return;
    }

    let itemsHtml = '';
    report.findings.forEach((f, idx) => {
      const color = f.severity === 'error' ? '#ef4444' : f.severity === 'warning' ? '#f59e0b' : '#38bdf8';
      itemsHtml += `
        <div style="padding: 8px; background: rgba(0,0,0,0.3); border-radius: 4px; border-left: 3px solid ${color}; margin-bottom: 6px;">
          <div style="display: flex; align-items: center; justify-content: space-between;">
            <span style="font-size: 10px; font-weight: 700; color: ${color}; text-transform: uppercase;">${f.category}</span>
            ${f.fix ? `<button class="menu-dropdown-btn btn-quick-fix" data-fix-idx="${idx}" style="font-size: 9px; padding: 1px 4px; color: var(--status-success-text);">Fix</button>` : ''}
          </div>
          <div style="font-size: 11px; color: var(--text-main); margin-top: 2px;">${f.message}</div>
          <div style="font-size: 10px; color: var(--text-muted); margin-top: 2px;"><span data-icon="Lightbulb"></span> ${f.suggestion}</div>
        </div>
      `;
    });

    diffBox.innerHTML = `
      <div style="font-weight: 700; color: var(--info-text); margin-bottom: 6px;"><span data-icon="Search"></span> Design Audit (${report.findings.length} findings)</div>
      <div style="max-height: 180px; overflow-y: auto;">
        ${itemsHtml}
      </div>
    `;

    diffBox.querySelectorAll('.btn-quick-fix').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.fixIdx, 10);
        const finding = report.findings[idx];
        if (finding && finding.fix) {
          this.engine.updateNode(finding.fix.nodeId, finding.fix.patch, `Auto-fix: ${finding.category}`);
          btn.textContent = '<span data-icon="Check"></span> Fixed';
          btn.disabled = true;
          btn.style.opacity = '0.5';
        }
      });
    });
  }

  // --- Unified Design System Mode Transitions (Section 2 & 4) ---
  switchToDesignSystemMode() {
    this.closeModal('modalExport');
    const dsWorkspace = document.getElementById('designSystemWorkspace');
    const canvasWrapper = document.getElementById('canvasWrapper');
    const rightSidebar = document.getElementById('rightSidebar');
    if (dsWorkspace) dsWorkspace.style.display = 'flex';
    if (canvasWrapper) canvasWrapper.style.display = 'none';
    if (rightSidebar) rightSidebar.style.display = 'none';
    document.querySelectorAll('.mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === 'design-system'));
    document.querySelectorAll('.right-tab-btn').forEach(t => t.classList.toggle('active', t.dataset.mode === 'design-system'));
    this.dsUi.renderView(this.dsUi.activeView || 'overview');
  }

  switchToDesignMode() {
    this.closeModal('modalExport');
    const dsWorkspace = document.getElementById('designSystemWorkspace');
    const canvasWrapper = document.getElementById('canvasWrapper');
    const rightSidebar = document.getElementById('rightSidebar');
    if (dsWorkspace) dsWorkspace.style.display = 'none';
    if (canvasWrapper) canvasWrapper.style.display = 'block';
    if (rightSidebar) rightSidebar.style.display = 'flex';
    if (this.renderer) this.renderer.render();
  }

  // --- Modals (Export, Prototype & Shortcuts) ---
  openExportModal() {
    this.setEditorDialog({ kind: 'export' });
  }

  openPrototypeModal() {
    // Like Figma: play the frame holding the selection, else the page's first flow.
    const page = this.engine.getActivePage();
    let node = page.nodes[this.engine.getSelection()[0]];
    while (node?.parentId && page.nodes[node.parentId]) node = page.nodes[node.parentId];
    const frames = (page.rootIds || []).map(id => page.nodes[id]).filter(n => n?.type === 'frame');
    const start = node?.type === 'frame' ? node : frames.find(f => f.isFlowStart) || frames[0];
    this.prototype.startFlow(start?.id || null);

    this.setEditorDialog({ kind: 'prototype' });
  }

  refreshOpenPrototypePreview() {
    if (getEditorDialog()?.kind === 'prototype') notifyUI('prototype');
  }

  /** ? and Help › Keyboard Shortcuts: the Help Center's shortcuts page (src/ui/help_center.js). */
  showShortcutModal() {
    this.openHelpCenter?.('shortcuts');
  }

  /** Close a dialog by its element id (kept for scripts and tests: 'modalExport', 'modalPrototype', …). */
  closeModal(modalId) {
    const kinds = {
      modalExport: 'export', modalPrototype: 'prototype', modalShare: 'share', modalMobilePreviewQr: 'mobile-preview',
      modalBulkRename: 'bulk-rename', modalLinter: 'linter', modalSpecCoverage: 'spec-coverage', modalLearnCenter: 'learn',
      modalMissingFonts: 'missing-fonts', modalImportDesign: 'import', commandPaletteModal: 'command-palette',
    };
    if (kinds[modalId]) {
      if (getEditorDialog()?.kind === kinds[modalId]) this.setEditorDialog(null);
      return;
    }
    const modal = document.getElementById(modalId);
    if (modal) modal.style.display = 'none';
  }

  escapeAttr(str) {
    return String(str ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[character]);
  }

  escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[character]);
  }

  booleanSelected(op) {
    const sel = this.engine.getSelection();
    if (sel.length < 2) {
      this.showToast('Select 2 or more shape layers to perform a boolean operation.', 'warning');
      return;
    }
    const groupId = this.engine.booleanGroup(sel, op);
    if (groupId) {
      this.renderer.render();
      this.updateLayersTree();
      this.updateInspector();
      this.showToast(`Applied Boolean ${op.charAt(0).toUpperCase() + op.slice(1)}`);
    }
  }

  flattenSelected() {
    const sel = this.engine.getSelection();
    if (!sel || sel.length === 0) return;
    const res = this.engine.flattenSelection(sel);
    if (res) {
      this.renderer.render();
      this.updateLayersTree();
      this.updateInspector();
      this.showToast('Flattened selection to vector shape');
    }
  }

  detachSelected() {
    const sel = this.engine.getSelection();
    for (const id of sel) {
      this.engine.detachInstance(id);
    }
    this.renderer.render();
  }

  resetSelectedOverrides() {
    const sel = this.engine.getSelection();
    for (const id of sel) {
      this.engine.resetOverrides(id);
    }
    this.renderer.render();
  }

  /**
   * Line height as typed in the inspector, stored as a multiple of the font
   * size: "140%" -> 1.4, "24" or "24px" -> 24 / fontSize, "Auto" -> null.
   * Returns undefined when the value can't be read.
   */
  parseLineHeight(value, fontSize = 16) {
    const text = String(value ?? '').trim().toLowerCase();
    if (!text || text === 'auto') return null;
    const number = parseFloat(text);
    if (!Number.isFinite(number) || number <= 0) return undefined;
    if (text.endsWith('%')) return Math.round(number) / 100;
    return Math.round((number / fontSize) * 1000) / 1000;
  }

  /**
   * Set the appearance. The DesignForge Theme Engine owns it (src/theme):
   * it writes the CSS variables, body classes and saved preference. Accepts
   * the new modes ('light' | 'dark' | 'system') and the older names
   * ('axiom-light' | 'axiom-dark' | 'high-contrast'). With no argument it
   * cycles Light → Dark → System.
   * The UI theme is a preference of this browser, not part of the design:
   * it never touches the document's colours or tokens.
   */
  toggleTheme(forcedTheme) {
    const engine = themeEngine();
    if (!engine) return;
    const legacy = { 'axiom-light': ['light', 'standard'], 'axiom-dark': ['dark', 'standard'], 'high-contrast': ['dark', 'high'] };
    if (legacy[forcedTheme]) {
      const [mode, contrast] = legacy[forcedTheme];
      engine.update({ mode, contrast });
    } else if (['light', 'dark', 'system'].includes(forcedTheme)) {
      engine.setMode(forcedTheme);
    } else {
      const order = ['light', 'dark', 'system'];
      const current = engine.getSettings().mode;
      engine.setMode(order[(order.indexOf(current) + 1) % order.length]);
    }
  }

  /** Keep the canvas, rulers and the top-bar theme button in step with the Theme Engine. */
  bindThemeEngine() {
    const engine = themeEngine();
    if (!engine || this._themeEngineBound) return;
    this._themeEngineBound = true;
    const sync = snapshot => {
      const btn = document.getElementById('btnToggleTheme');
      if (btn) {
        const mode = snapshot.settings.mode;
        const icon = btn.querySelector('#themeModeIcon');
        if (icon) icon.dataset.icon = mode === 'system' ? 'SettingsBrightness' : (snapshot.resolvedMode === 'light' ? 'Sun' : 'Moon');
        const label = { light: 'Light', dark: 'Dark', system: `System (${snapshot.resolvedMode})` }[mode] + (snapshot.contrast === 'high' ? ', high contrast' : '');
        btn.title = `Appearance: ${label}`;
        btn.setAttribute('aria-label', `Appearance: ${label}. Open appearance menu`);
        btn.setAttribute('aria-haspopup', 'menu');
      }
      this.renderer?.render();
      this.updateRulers?.();
    };
    engine.subscribe(sync);
    sync(engine.getSnapshot());
  }

  async addNewPage(pageName) {
    let name = pageName;
    if (!name) {
      name = await this.showPromptModal({
        title: 'Add New Page',
        subtitle: 'Enter name for the new document page:',
        defaultValue: `Page ${this.doc.pages.length + 1}`,
        icon: 'FileText',
        confirmText: 'Create Page'
      });
    }
    if (!name || !name.trim()) return null;
    const newPage = addPageToDoc(this.doc, name.trim());
    this.engine.setActivePage(newPage.id);
    this.updatePagesList();
    this.updateLayersTree();
    this.renderer.zoomToFit();
    this.storage.scheduleAutosave(this.doc);
    const pLabel = document.getElementById('currentPageLabel');
    if (pLabel) pLabel.textContent = newPage.name;
    this.showToast(`Page "${newPage.name}" created`, 'success', 2000);
    return newPage;
  }

  // --- Figma Web Application Prompt & Modal System ---
  initFigmaModals() {
    if (typeof document === 'undefined') return;

    // Prompts are themed kit dialogs now (showPromptModal → promptDialog).

    // 2. Figma AI Floating Prompt Bar
    const aiBar = document.getElementById('figmaAiFloatingBar');
    const aiInput = document.getElementById('figmaAiBarInput');
    const aiSubmitBtn = document.getElementById('btnFigmaAiSubmit');
    const aiCloseBtn = document.getElementById('btnFigmaAiClose');

    const closeAiBar = () => {
      if (aiBar) aiBar.classList.remove('active');
    };

    const submitAiPrompt = async () => {
      const promptText = aiInput?.value?.trim();
      if (!promptText) return;
      closeAiBar();
      this.showToast(`Figma AI: Generating "${promptText.slice(0, 32)}..."`, 'info', 3000);
      
      const aiPromptInp = document.getElementById('aiPromptInput');
      if (aiPromptInp) aiPromptInp.value = promptText;
      this.switchToAiTab();
      await this.handleAiGenerate(promptText);
      if (this.pendingAiPlan) {
        this.handleAiApply();
        this.showToast('✨ Wireframe generated and applied to canvas!', 'success', 3000);
      }
    };

    aiSubmitBtn?.addEventListener('click', submitAiPrompt);
    aiCloseBtn?.addEventListener('click', closeAiBar);
    aiInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitAiPrompt();
      } else if (e.key === 'Escape') {
        closeAiBar();
      }
    });

    // Preset chips
    document.querySelectorAll('.figma-ai-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        const text = chip.dataset.aiPreset;
        if (aiInput && text) {
          aiInput.value = text;
          aiInput.focus();
        }
      });
    });

    // ⌘J / Ctrl+J opens the AI prompt bar. (⌘K and the "Find anything"
    // button belong to the command palette only — they used to open both.)
    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === 'j' || e.key === 'J')) {
        // Do not intercept browser inputs unless not typing
        const tag = document.activeElement?.tagName?.toLowerCase();
        if (tag !== 'input' && tag !== 'textarea') {
          e.preventDefault();
          this.openFigmaAiPromptBar();
        }
      } else if (e.key === 'Escape') {
        const aiBar = document.getElementById('figmaAiFloatingBar');
        if (aiBar && aiBar.classList.contains('active')) {
          aiBar.classList.remove('active');
        }
      }
    });
  }

  openFigmaAiPromptBar(prefill = '') {
    const aiBar = document.getElementById('figmaAiFloatingBar');
    const aiInput = document.getElementById('figmaAiBarInput');
    if (!aiBar || !aiInput) return;
    if (prefill) aiInput.value = prefill;
    aiBar.classList.add('active');
    setTimeout(() => {
      aiInput.focus();
      aiInput.select();
    }, 50);
  }

  /** Asks for one value in a themed dialog. Resolves to the trimmed text, or null when cancelled. */
  async showPromptModal(options = {}) {
    if (typeof document === 'undefined') return null;
    const value = await promptDialog({
      title: options.title || 'Input required',
      message: options.subtitle,
      label: options.label,
      initialValue: options.defaultValue || '',
      placeholder: options.placeholder || undefined,
      confirmLabel: options.confirmText || 'Apply',
      multiline: Boolean(options.multiline),
      presets: Array.isArray(options.presets) ? options.presets : undefined,
    });
    return value == null ? null : value.trim();
  }

  showToast(message, type = 'info', duration = 3000) {
    if (typeof document === 'undefined') return;
    showToastIsland(message, type, duration);
  }

  // --- Axiom Layout Controller (Section 3, 5, 6, 8, 11) ---
  initAxiomLayout() {
    if (typeof document === 'undefined') return;


    // 3. Bottom Drawer Controller (Section 3.1 & 3.2)
    const drawer = document.getElementById('axiomBottomDrawer');
    const toggleDrawerBtn = document.getElementById('btnToggleBottomDrawer');
    const closeDrawerBtn = document.getElementById('btnCloseDrawer');

    const toggleDrawer = () => {
      if (drawer) {
        drawer.classList.toggle('open');
        if (drawer.classList.contains('open')) {
          this.refreshDrawerContent();
        }
      }
    };

    toggleDrawerBtn?.addEventListener('click', toggleDrawer);
    closeDrawerBtn?.addEventListener('click', toggleDrawer);

    const drawerTabBtns = document.querySelectorAll('.drawer-tab-btn');
    drawerTabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        drawerTabBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const tabKey = btn.dataset.drawerTab;
        const panes = document.querySelectorAll('.drawer-pane');
        panes.forEach(p => p.style.display = 'none');
        const activePane = document.getElementById(`drawerTab${tabKey.charAt(0).toUpperCase() + tabKey.slice(1).replace(/-([a-z])/g, g => g[1].toUpperCase())}`);
        if (activePane) activePane.style.display = 'block';
        this.refreshDrawerContent(tabKey);
      });
    });

    // 4. Mobile live preview (QR): a kit dialog (src/ui/kit/editor-dialogs.js).
    document.getElementById('btnMobilePreviewQr')?.addEventListener('click', () => this.openMobilePreviewQrModal());

    // 5. Appearance is owned by the Theme Engine (restored before app.js runs).
    this.bindThemeEngine();
  }

  setAxiomMode(mode) {
    const topMode = (mode === 'system' || mode === 'design-system') ? 'design-system' : mode;
    document.querySelectorAll('.mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === topMode));
    document.querySelectorAll('.right-tab-btn').forEach(t => t.classList.toggle('active', t.dataset.mode === topMode || (topMode === 'design' && t.dataset.mode === 'properties')));

    if (mode === 'design') {
      this.switchToDesignMode();
      this.rightSidebarModeSwitcher?.('design');
    } else if (mode === 'prototype') {
      this.switchToDesignMode();
      this.rightSidebarModeSwitcher?.('prototype');
    } else if (mode === 'system' || mode === 'design-system') {
      this.switchToDesignSystemMode();
    } else if (mode === 'dev') {
      this.switchToDesignMode();
      this.toggleDevMode(true);
      this.rightSidebarModeSwitcher?.('inspect');
    } else if (mode === 'comments') {
      this.switchToDesignMode();
      this.setTool('comment');
    } else if (mode === 'ai') {
      this.switchToDesignMode();
      this.switchToAiTab();
    }
  }

  refreshDrawerContent(tabKey = 'timeline') {
    if (tabKey === 'variables') {
      const el = document.getElementById('drawerVariablesContent');
      if (el) {
        const tokens = this.linter?.getAllTokens?.() || [];
        const vars = this.prototype?.variablesStore?.getAll?.() || [];
        let html = '<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px;">';
        for (const t of tokens.slice(0, 12)) {
          html += `<div style="padding: 8px; background: var(--surface-input); border-radius: 4px; border: 1px solid var(--border-subtle);"><span style="color: var(--brand-accent); font-weight: 600;">${t.id || t.name}</span>: <span style="color: var(--text-primary);">${t.value}</span></div>`;
        }
        for (const v of vars) {
          html += `<div style="padding: 8px; background: var(--surface-input); border-radius: 4px; border: 1px solid var(--border-subtle);"><span style="color: var(--status-success-text); font-weight: 600;">$${v.name}</span> = <span style="color: var(--text-primary);">${v.value}</span></div>`;
        }
        html += '</div>';
        el.innerHTML = html;
      }
    } else if (tabKey === 'comments') {
      const el = document.getElementById('drawerCommentsContent');
      if (el) {
        this.renderCommentsPanel?.();
      }
    } else if (tabKey === 'issues') {
      const el = document.getElementById('drawerIssuesContent');
      if (el) {
        const findings = this.linter?.lint?.()?.findings || [];
        if (findings.length === 0) {
          el.innerHTML = '<div style="color: var(--status-success);"><span data-icon="Check"></span> Zero design system or contrast issues found. Document is 100% compliant.</div>';
        } else {
          el.innerHTML = findings.slice(0, 10).map(f => `<div style="padding: 6px 10px; margin-bottom: 6px; background: var(--surface-input); border-radius: 4px; border-left: 3px solid ${f.level === 'error' ? 'var(--status-danger)' : 'var(--status-warning)'};"><strong>${f.level.toUpperCase()}:</strong> ${f.message}</div>`).join('');
        }
      }
    } else if (tabKey === 'ai-activity') {
      const el = document.getElementById('drawerAiActivityContent');
      if (el) {
        const history = this.ai?.service?.history || [];
        if (history.length === 0) {
          el.innerHTML = '<div style="color: var(--text-muted);">No AI operations executed yet in this session.</div>';
        } else {
          el.innerHTML = history.slice(-5).map(h => `<div style="padding: 6px 10px; margin-bottom: 6px; background: var(--surface-input); border-radius: 4px;"><strong>Prompt:</strong> ${h.prompt} <span style="color: var(--brand-accent); margin-left: 8px;">(${h.plan?.riskLevel || 'low'} risk)</span></div>`).join('');
        }
      }
    }
  }

  openMobilePreviewQrModal() {
    this.setEditorDialog({ kind: 'mobile-preview' });
  }

  /** A preview session URL for phones; falls back to the static preview page. */
  async createMobilePreviewUrl() {
    try {
      const res = await fetch('/api/preview/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: this.doc.name, documentSnapshot: this.doc })
      });
      const data = await res.json();
      if (data.success && data.previewUrl) return `${window.location.origin}${data.previewUrl}`;
      throw new Error(data.error || 'Failed to initialize preview session');
    } catch (err) {
      console.warn('Preview session generation note, using direct URL:', err.message);
      return `${window.location.origin}/preview.html`;
    }
  }


  openShareModal() {
    this.collabClient?.updateCollaboratorRoster();
    this.setEditorDialog({ kind: 'share' });
  }

  openLearnCenter() {
    this.setEditorDialog({ kind: 'learn' });
  }

  loadExerciseTemplate(templateAction) {
    const page = this.engine.getActivePage();
    if (templateAction === 'setup-frame-shapes') {
      const frame = createNode('frame', { name: 'Practice / Canvas Frame', transform: { x: 200, y: 150, width: 600, height: 400 } });
      const rect = createNode('rectangle', { parentId: frame.id, name: 'Card Rect', transform: { x: 30, y: 40, width: 140, height: 90 }, style: { cornerRadius: 8, fills: [{ color: '#3b82f6' }] } });
      const circle = createNode('ellipse', { parentId: frame.id, name: 'Status Indicator', transform: { x: 210, y: 40, width: 70, height: 70 }, style: { fills: [{ color: '#10b981' }] } });
      frame.childIds.push(rect.id, circle.id);
      this.engine.addNode(frame, null, 'Load Exercise Template');
      page.nodes[rect.id] = rect;
      page.nodes[circle.id] = circle;
    } else if (templateAction === 'setup-autolayout-button') {
      const btn = createNode('frame', {
        name: 'Auto-Layout Button',
        transform: { x: 300, y: 250, width: 160, height: 44 },
        layout: { mode: 'stack-horizontal', paddingLeft: 16, paddingRight: 16, paddingTop: 10, paddingBottom: 10, gap: 8, alignItems: 'center', justifyContent: 'center' },
        style: { cornerRadius: 8, fills: [{ color: '#6366f1' }] }
      });
      const txt = createNode('text', { parentId: btn.id, name: 'Button Copy', transform: { x: 0, y: 0, width: 80, height: 20 }, text: { content: 'Get Started', fontSize: 14, fontWeight: '600', color: '#ffffff' } });
      btn.childIds.push(txt.id);
      this.engine.addNode(btn, null, 'Load Auto-Layout Button Exercise');
      page.nodes[txt.id] = txt;
    } else if (templateAction === 'setup-align-distribute') {
      for (let i = 0; i < 3; i++) {
        const card = createNode('rectangle', {
          name: `Card ${i + 1}`,
          transform: { x: 180 + i * 160, y: 200 + (i % 2 === 0 ? 30 : 0), width: 120, height: 160 },
          style: { cornerRadius: 8, fills: [{ color: '#1e293b' }], strokes: [{ color: '#334155', width: 1 }] }
        });
        this.engine.addNode(card, null, 'Setup Align Cards');
      }
    }
    this.renderer.render();
  }

  startGuidedTour() {
    this.tourCurrentStep = 0;
    const card = document.getElementById('tourCalloutCard');
    if (!card) return;
    card.style.display = 'block';

    const updateTour = () => {
      const step = ONBOARDING_TOUR_STEPS[this.tourCurrentStep];
      if (!step) {
        card.style.display = 'none';
        return;
      }
      document.getElementById('tourStepTitle').textContent = step.title;
      document.getElementById('tourStepContent').textContent = step.content;
      document.getElementById('tourStepCounter').textContent = `Step ${this.tourCurrentStep + 1} of ${ONBOARDING_TOUR_STEPS.length}`;
      document.getElementById('btnTourPrev').style.display = this.tourCurrentStep === 0 ? 'none' : 'block';
      document.getElementById('btnTourNext').textContent = this.tourCurrentStep === ONBOARDING_TOUR_STEPS.length - 1 ? 'Finish' : 'Next →';
    };

    document.getElementById('btnCloseTour').onclick = () => { card.style.display = 'none'; };
    document.getElementById('btnTourPrev').onclick = () => {
      if (this.tourCurrentStep > 0) {
        this.tourCurrentStep--;
        updateTour();
      }
    };
    document.getElementById('btnTourNext').onclick = () => {
      if (this.tourCurrentStep < ONBOARDING_TOUR_STEPS.length - 1) {
        this.tourCurrentStep++;
        updateTour();
      } else {
        card.style.display = 'none';
      }
    };

    updateTour();
  }

  openMcpHub() {
    if (this.mcpHub) {
      this.mcpHub.open();
    }
  }

  async initMcpServers() {
    try {
      // 1. Native Design MCP Server (connected directly to CommandEngine & canonical doc)
      const designServer = new DesignMcpServer(this.engine);
      designServer.aiService = this.ai.service;
      await this.mcpClientManager.registerInMemoryServer(designServer, {
        id: 'designforge-design-server',
        name: 'DesignForge Native Design Server',
        description: 'Exposes canonical document, layers, auto-layout, prototype flows, and React compiler'
      });

      // 2. Project Files MCP Server
      const fsServer = new FileSystemMcpServer('.');
      await this.mcpClientManager.registerInMemoryServer(fsServer, {
        id: 'designforge-project-files',
        name: 'Project Files & Specs Server',
        description: 'Provides project specification files and export manifests'
      });

      // 3. Documentation & Guidelines MCP Server
      const docServer = new DocumentationMcpServer();
      await this.mcpClientManager.registerInMemoryServer(docServer, {
        id: 'designforge-docs',
        name: 'Design Systems & WCAG Docs Server',
        description: 'Accessibility rules, 8pt spacing scales, and typography standards'
      });

      // 4. Git Handoff MCP Server
      const gitServer = new GitHandoffMcpServer();
      await this.mcpClientManager.registerInMemoryServer(gitServer, {
        id: 'designforge-git',
        name: 'Git & Repository Connector',
        description: 'Repository diff inspection and controlled handoff staging'
      });

      console.log('DesignForge MCP Ecosystem online: 4 servers connected.');
    } catch (err) {
      console.warn('MCP bootstrap warning:', err);
    }
  }
}

// Instantiate safely on DOM ready or immediate if already interactive/complete
if (typeof window !== 'undefined') {
  const initApp = () => {
    if (!window.designForge) {
      try {
        window.designForge = new DesignForgeApp();
      } catch (err) {
        console.error('Fatal error initializing DesignForgeApp:', err);
      }
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
}
