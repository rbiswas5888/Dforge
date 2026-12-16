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
import { HOSTED_PROVIDERS, ROUTING_MODES, getHostedProvider, isHostedProvider, modelOptionsFor } from './ai/provider_catalog.js';
import { buildDesignSystemContext, describeDesignSystemSelection, instantiateComponent } from './ai/design_system_context.js';
import { ReactCompiler } from './engine/compiler.js';
import { PrototypeEngine } from './engine/prototype.js';
import { installDrawingTools } from './engine/drawing_tools.js';
import { H_CONSTRAINTS, V_CONSTRAINTS, usesConstraints, constrainedChildTransforms } from './engine/constraints.js';
import { variantOptions, combineAsVariants, swapInstance, owningInstance, indexNodes, linkCopy } from './engine/components.js';
import { hitConnectionHandle, connectionTargetAt, connectInteractions, connectionEndAt, retargetInteraction } from './engine/prototype/connections.js';
import { StorageEngine } from './engine/storage.js';
import { computeWorldBounds, findSnapGuides } from './engine/layout.js';
import { buildImagePdf, buildSvgExport, collectPdfTextRuns, createStoredZip } from './engine/exporters.js';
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
  ReactDesignSystemImporter,
  DesignSystemUIController,
  insertMuiComponentToCanvas,
  addMuiComponentToRegistry,
  MUI_COMPONENT_CATALOG
} from './engine/design_system/index.js';
import { generateQRCodeSVG } from './editor-core/qr-code.js';
import { ColorPickerPopover } from './editor-core/color-picker.js';
import { collectDocumentColors } from './editor-core/document-colors.js';
import { buildSelectionColorUpdates, collectSelectionColors } from './editor-core/selection-colors.js';
import { WorkspaceStore } from './engine/workspace_store.js';
import { AuthService, DEMO_ACCOUNTS } from './engine/auth_service.js';
import { mountLucideIcons } from './ui/lucide-icons.js';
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
import { layoutGridSectionHtml, bindLayoutGridSection } from './ui/layout_grid_section.js';
import { SPRING_PRESETS, springEasing, normalizeSpring } from './engine/prototype/spring_easing.js';
import { FontManager, defaultFontManager } from './editor-core/font-manager.js';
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
    this.dsRegistry = new DesignSystemRegistry(this.doc, this.storage);
    this.aiTokenWizard = new AITokenWizard(this.dsRegistry);
    this.responsiveTokenEngine = new ResponsiveTokenEngine(this.dsRegistry);
    this.compVarExtractor = new ComponentVariableExtractor(this.dsRegistry, this.engine);
    this.compVarManager = new ComponentVariableManager(this.dsRegistry, this.engine);
    this.reactDsImporter = new ReactDesignSystemImporter(this.dsRegistry);
    this.dsUi = new DesignSystemUIController(this);
    this.fontManager = defaultFontManager;
    this.ai.setRegistry(this.dsRegistry);
    if (typeof window !== 'undefined') {
      window.designForgeApp = this;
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
    installStandoutFeatures(this);
    installPowerFeatures(this);
    installAiAgentWorkflows(this);
    installStartPanel(this);

    mountLucideIcons(document.body);
    this.initUI();
    this.initWorkspaceExperience();
    this.initDocumentTabs();
    this.initMenus();
    this.initRightSidebar();
    this.initCommandPalette();
    this.initLinterModal();
    this.initImportModal();
    this.initBulkRenameModal();
    this.initBreakpointBar();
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
    document.getElementById('workspaceDashboardHome')?.addEventListener('click', showProjects);
    document.getElementById('settingsDashboardHome')?.addEventListener('click', showProjects);
    document.getElementById('btnOpenWorkspaceSettings')?.addEventListener('click', showAccount);
    document.getElementById('workspaceSettingsButton')?.addEventListener('click', showAccount);
    document.getElementById('workspaceRailSettings')?.addEventListener('click', showAccount);
    document.getElementById('settingsBackToProjects')?.addEventListener('click', () => {
      this.showWorkspaceView(this.workspaceReturnView || 'projects');
    });
    document.getElementById('workspaceRailOrganization')?.addEventListener('click', () => this.openWorkspaceSettings('organization'));
    for (const id of ['btnWorkspaceProfile', 'workspaceProfileButton', 'settingsProfileButton']) {
      document.getElementById(id)?.addEventListener('click', showAccount);
    }

    document.getElementById('workspaceNewProject')?.addEventListener('click', () => this.openNewProjectDialog());
    document.getElementById('workspaceEmptyCreate')?.addEventListener('click', () => this.openNewProjectDialog());
    document.getElementById('workspaceNewProjectClose')?.addEventListener('click', () => this.closeNewProjectDialog());
    document.getElementById('workspaceNewProjectCancel')?.addEventListener('click', () => this.closeNewProjectDialog());
    document.getElementById('workspaceNewProjectModal')?.addEventListener('click', event => {
      if (event.target.id === 'workspaceNewProjectModal') this.closeNewProjectDialog();
    });
    document.getElementById('workspaceNewProjectForm')?.addEventListener('submit', event => {
      event.preventDefault();
      const name = document.getElementById('workspaceNewProjectName')?.value.trim();
      const desc = document.getElementById('workspaceNewProjectDesc')?.value.trim() || '';
      if (!name) return;
      try {
        this.createWorkspaceProject(name, desc);
      } catch (error) {
        this.showToast(`Could not create project: ${error.message}`, 'error');
      }
    });

    // Project cards interaction
    document.getElementById('workspaceProjectGrid')?.addEventListener('click', event => {
      const settingsButton = event.target.closest('[data-open-project-settings]');
      if (settingsButton) {
        event.stopPropagation();
        this.openProjectSettings(settingsButton.dataset.openProjectSettings);
        return;
      }
      const projectButton = event.target.closest('[data-open-project]');
      if (!projectButton) return;
      try {
        const projId = projectButton.dataset.openProject;
        this.openProjectDetail(projId);
        if (event.ctrlKey || event.metaKey) {
          this.openWorkspaceProject(projectButton.dataset.openProject);
        }
      } catch (error) {
        this.showToast(`Could not open project: ${error.message}`, 'error');
      }
    });

    // Topbar project breadcrumb & quick file switcher
    document.getElementById('btnTopbarProjectCrumb')?.addEventListener('click', () => {
      const activeId = this.workspaceStore.getActiveProjectId();
      if (activeId) {
        this.selectedProjectId = activeId;
        this.showWorkspaceView('projects');
        this.showWorkspaceSubView('project-detail');
      } else {
        this.showWorkspaceView('projects');
      }
    });
    document.getElementById('btnQuickFileSwitcher')?.addEventListener('click', () => this.openQuickFileSwitcher());
    window.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        this.openQuickFileSwitcher();
      }
    });

    // Breadcrumb navigation
    document.getElementById('breadcrumbBackToProjects')?.addEventListener('click', () => this.showWorkspaceSubView('projects'));
    document.getElementById('breadcrumbSettingsToProjects')?.addEventListener('click', () => this.showWorkspaceSubView('projects'));
    document.getElementById('breadcrumbSettingsToProjectName')?.addEventListener('click', () => this.openProjectDetail(this.selectedProjectId));
    document.getElementById('btnBackToProjectFromSettings')?.addEventListener('click', () => this.openProjectDetail(this.selectedProjectId));

    // Project Detail Actions
    document.getElementById('btnOpenProjectSettings')?.addEventListener('click', () => this.openProjectSettings(this.selectedProjectId));
    document.getElementById('btnProjectNewFile')?.addEventListener('click', () => this.openNewFileDialog());
    document.getElementById('btnProjectEmptyCreateFile')?.addEventListener('click', () => this.openNewFileDialog());
    document.getElementById('workspaceFileSearch')?.addEventListener('input', () => this.renderProjectDetail(this.selectedProjectId));
    document.getElementById('workspaceFileSort')?.addEventListener('change', () => this.renderProjectDetail(this.selectedProjectId));

    // Design Files Grid click (open file, delete file)
    document.getElementById('workspaceFileGrid')?.addEventListener('click', event => {
      const delBtn = event.target.closest('[data-delete-file]');
      if (delBtn) {
        event.stopPropagation();
        this.deleteWorkspaceFile(delBtn.dataset.deleteFile);
        return;
      }
      const fileBtn = event.target.closest('[data-open-file]');
      if (fileBtn) {
        try {
          this.openWorkspaceFile(fileBtn.dataset.openFile);
        } catch (err) {
          this.showToast(`Could not open file: ${err.message}`, 'error');
        }
      }
    });

    // New File Modal
    document.getElementById('workspaceNewFileClose')?.addEventListener('click', () => this.closeNewFileDialog());
    document.getElementById('workspaceNewFileCancel')?.addEventListener('click', () => this.closeNewFileDialog());
    document.getElementById('workspaceNewFileModal')?.addEventListener('click', event => {
      if (event.target.id === 'workspaceNewFileModal') this.closeNewFileDialog();
    });
    document.getElementById('workspaceNewFileForm')?.addEventListener('submit', event => {
      event.preventDefault();
      const fileName = document.getElementById('workspaceNewFileName')?.value.trim();
      if (!fileName) return;
      try {
        this.createWorkspaceFile(this.selectedProjectId, fileName);
      } catch (err) {
        this.showToast(`Could not create file: ${err.message}`, 'error');
      }
    });

    // Quick File Switcher Modal
    document.getElementById('workspaceFileSwitcherClose')?.addEventListener('click', () => this.closeQuickFileSwitcher());
    document.getElementById('workspaceFileSwitcherModal')?.addEventListener('click', event => {
      if (event.target.id === 'workspaceFileSwitcherModal') this.closeQuickFileSwitcher();
    });
    document.getElementById('quickFileSwitcherInput')?.addEventListener('input', event => {
      this.renderQuickFileSwitcherList(event.target.value);
    });
    document.getElementById('quickFileSwitcherList')?.addEventListener('click', event => {
      const switchBtn = event.target.closest('[data-switch-file]');
      if (switchBtn) {
        this.openWorkspaceFile(switchBtn.dataset.switchFile);
        this.closeQuickFileSwitcher();
      }
    });

    // Project Settings Navigation & Actions
    document.querySelectorAll('[data-proj-settings-tab]').forEach(tabBtn => {
      tabBtn.addEventListener('click', () => {
        document.querySelectorAll('[data-proj-settings-tab]').forEach(b => b.classList.toggle('active', b === tabBtn));
        const tab = tabBtn.dataset.projSettingsTab;
        const generalTab = document.getElementById('projectSettingsTabGeneral');
        const membersTab = document.getElementById('projectSettingsTabMembers');
        if (generalTab) generalTab.hidden = tab !== 'general';
        if (membersTab) membersTab.hidden = tab !== 'members';
      });
    });
    document.getElementById('formProjectGeneralSettings')?.addEventListener('submit', event => {
      event.preventDefault();
      this.handleSaveProjectGeneral();
    });
    document.getElementById('btnDeleteProject')?.addEventListener('click', () => this.handleDeleteProject());
    document.getElementById('btnAddProjectMember')?.addEventListener('click', () => this.handleAddProjectMember());
    document.getElementById('projectMembersTableBody')?.addEventListener('change', event => {
      const roleSelect = event.target.closest('.project-member-role-select');
      if (roleSelect) {
        this.handleProjectMemberRoleChange(roleSelect.dataset.memberUserId, roleSelect.value);
      }
    });
    document.getElementById('projectMembersTableBody')?.addEventListener('click', event => {
      const removeBtn = event.target.closest('[data-remove-member]');
      if (removeBtn) {
        this.handleRemoveProjectMember(removeBtn.dataset.removeMember);
      }
    });

    // Recently Opened grid click
    document.getElementById('workspaceRecentFilesGrid')?.addEventListener('click', event => {
      const fileBtn = event.target.closest('[data-open-file]');
      if (fileBtn) {
        try {
          this.openWorkspaceFile(fileBtn.dataset.openFile);
        } catch (err) {
          this.showToast(`Could not open file: ${err.message}`, 'error');
        }
      }
    });

    document.getElementById('workspaceProjectSearch')?.addEventListener('input', () => this.renderWorkspaceDashboard());
    document.getElementById('workspaceProjectSort')?.addEventListener('change', () => this.renderWorkspaceDashboard());
    document.querySelectorAll('[data-project-filter]').forEach(button => {
      button.addEventListener('click', () => {
        document.querySelectorAll('[data-project-filter]').forEach(item => item.classList.toggle('active', item === button));
        this.workspaceProjectFilter = button.dataset.projectFilter;
        if (this.workspaceProjectFilter === 'recent') {
          this.showWorkspaceSubView('recent-files');
        } else {
          this.showWorkspaceSubView('projects');
        }
      });
    });

    document.querySelector('.settings-nav')?.addEventListener('click', event => {
      const button = event.target.closest('[data-settings-tab]');
      if (button) this.renderWorkspaceSettings(button.dataset.settingsTab);
    });
    const settingsContent = document.getElementById('settingsContent');
    settingsContent?.addEventListener('submit', event => this.handleWorkspaceSettingsSubmit(event));
    settingsContent?.addEventListener('click', event => this.handleWorkspaceSettingsClick(event));
    settingsContent?.addEventListener('change', event => this.handleWorkspaceSettingsChange(event));
    settingsContent?.addEventListener('input', event => {
      if (event.target.id === 'providerModelSelect') this.setSettingsStatus('Model selection is not saved until you click Save AI settings.', 'info');
    });
    this.workspaceProjectFilter = 'all';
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
    mountLucideIcons(authScreen || document.body);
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
        mountLucideIcons(icon.parentElement);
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
    document.getElementById('workspaceNewProjectModal').hidden = true;
    document.getElementById('workspaceNewFileModal').hidden = true;
    document.getElementById('workspaceFileSwitcherModal').hidden = true;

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

  showWorkspaceSubView(subView) {
    this.workspaceSubView = subView;
    const viewProjects = document.getElementById('workspaceProjectsView');
    const viewDetail = document.getElementById('workspaceProjectDetailView');
    const viewSettings = document.getElementById('workspaceProjectSettingsView');
    const viewRecent = document.getElementById('workspaceRecentFilesView');

    if (viewProjects) viewProjects.hidden = subView !== 'projects';
    if (viewDetail) viewDetail.hidden = subView !== 'project-detail';
    if (viewSettings) viewSettings.hidden = subView !== 'project-settings';
    if (viewRecent) viewRecent.hidden = subView !== 'recent-files';

    if (subView === 'projects') {
      this.renderWorkspaceDashboard();
    } else if (subView === 'project-detail') {
      this.renderProjectDetail(this.selectedProjectId);
    } else if (subView === 'project-settings') {
      this.renderProjectSettings(this.selectedProjectId);
    } else if (subView === 'recent-files') {
      this.renderRecentFiles();
    }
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
    this.showWorkspaceSubView('project-settings');
    document.querySelectorAll('[data-proj-settings-tab]').forEach(b => {
      b.classList.toggle('active', b.dataset.projSettingsTab === tab);
    });
    const generalTab = document.getElementById('projectSettingsTabGeneral');
    const membersTab = document.getElementById('projectSettingsTabMembers');
    if (generalTab) generalTab.hidden = tab !== 'general';
    if (membersTab) membersTab.hidden = tab !== 'members';
    this.renderProjectSettings(projectId, tab);
  }

  openWorkspaceSettings(tab = 'account') {
    if (this.workspaceShellView !== 'settings') {
      this.workspaceReturnView = this.workspaceShellView || 'editor';
    }
    this.showWorkspaceView('settings');
    const backButton = document.getElementById('settingsBackToProjects');
    if (backButton) backButton.textContent = this.workspaceReturnView === 'editor' ? '← Back to editor' : '← Projects';
    this.renderWorkspaceSettings(tab);
  }

  openNewProjectDialog() {
    const modal = document.getElementById('workspaceNewProjectModal');
    const input = document.getElementById('workspaceNewProjectName');
    const desc = document.getElementById('workspaceNewProjectDesc');
    if (modal) modal.hidden = false;
    if (input) {
      input.value = '';
      input.focus();
    }
    if (desc) desc.value = '';
  }

  closeNewProjectDialog() {
    document.getElementById('workspaceNewProjectModal').hidden = true;
  }

  openNewFileDialog() {
    const modal = document.getElementById('workspaceNewFileModal');
    const input = document.getElementById('workspaceNewFileName');
    const label = document.getElementById('newFileProjectNameLabel');
    const project = this.workspaceStore.getProject(this.selectedProjectId);
    if (label) label.textContent = project?.name || 'this project';
    if (modal) modal.hidden = false;
    if (input) {
      input.value = '';
      input.focus();
    }
  }

  closeNewFileDialog() {
    document.getElementById('workspaceNewFileModal').hidden = true;
  }

  openQuickFileSwitcher() {
    const modal = document.getElementById('workspaceFileSwitcherModal');
    const input = document.getElementById('quickFileSwitcherInput');
    if (modal) modal.hidden = false;
    if (input) {
      input.value = '';
      input.focus();
    }
    this.renderQuickFileSwitcherList('');
  }

  closeQuickFileSwitcher() {
    document.getElementById('workspaceFileSwitcherModal').hidden = true;
  }

  renderQuickFileSwitcherList(query = '') {
    const list = document.getElementById('quickFileSwitcherList');
    if (!list) return;
    const recent = this.workspaceStore.getRecentFiles(25);
    const filterText = query.trim().toLowerCase();
    const filtered = filterText ? recent.filter(f => f.name.toLowerCase().includes(filterText) || f.projectName.toLowerCase().includes(filterText)) : recent;

    if (!filtered.length) {
      list.innerHTML = `<div style="padding: 16px; text-align: center; color: #9ba1ab; font-size: 12px;">No matching design files found.</div>`;
      return;
    }

    list.innerHTML = filtered.map(file => `
      <button class="file-switcher-item" type="button" data-switch-file="${this.workspaceEscape(file.id)}">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="color: #60a5fa;">▣</span>
          <strong>${this.workspaceEscape(file.name)}</strong>
        </div>
        <span class="workspace-project-pill">in ${this.workspaceEscape(file.projectName)}</span>
      </button>
    `).join('');
  }

  /**
   * Card preview for a design file: its cover frame drawn as SVG, like
   * Figma's file thumbnails. Falls back to the plain placeholder.
   */
  workspaceThumbnailHtml(file, index = 0) {
    const fallbacks = ['linear-gradient(145deg,#34445f,#202b3c)', 'linear-gradient(145deg,#34353b,#202226)', 'linear-gradient(145deg,#314a49,#202b2c)'];
    const placeholder = `<div class="workspace-project-preview" style="background: ${fallbacks[index % 3]}"><div aria-hidden="true"><i></i><i></i><i></i><i></i></div></div>`;
    if (!file?.id) return placeholder;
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
    if (!url) return placeholder;
    return `<div class="workspace-project-preview workspace-project-preview--cover"><img class="workspace-project-thumb" src="${url}" alt="" loading="lazy" decoding="async"></div>`;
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

  deleteWorkspaceFile(fileId) {
    const file = this.workspaceStore.getFile(fileId);
    if (!file) return;
    if (!confirm(`Delete design file "${file.name}"? This action cannot be undone.`)) return;
    this.workspaceStore.deleteDesignFile(fileId);
    this.showToast(`Deleted design file "${file.name}".`, 'info');
    this.renderProjectDetail(this.selectedProjectId);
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

  renderWorkspaceDashboard() {
    const grid = document.getElementById('workspaceProjectGrid');
    if (!grid) return;
    let projects = [];
    try {
      projects = this.workspaceStore.getProjects();
    } catch (error) {
      this.setSettingsStatus?.(error.message, 'error');
    }
    const search = (document.getElementById('workspaceProjectSearch')?.value || '').trim().toLowerCase();
    const sort = document.getElementById('workspaceProjectSort')?.value || 'recent';
    const filter = this.workspaceProjectFilter || 'all';
    let visibleProjects = projects.filter(project => project.name.toLowerCase().includes(search));
    visibleProjects.sort((a, b) => sort === 'name'
      ? a.name.localeCompare(b.name)
      : sort === 'created'
        ? new Date(b.createdAt) - new Date(a.createdAt)
        : new Date(b.updatedAt) - new Date(a.updatedAt));

    const activeId = this.workspaceStore.getActiveProjectId();
    const count = document.getElementById('workspaceProjectCount');
    if (count) count.textContent = String(projects.length);
    const heading = document.getElementById('workspaceProjectHeading');
    const subheading = document.getElementById('workspaceProjectSubheading');
    if (heading) heading.textContent = 'Recent projects';
    if (subheading) subheading.textContent = `${projects.length} local project${projects.length === 1 ? '' : 's'}`;

    const dateText = value => {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return 'Saved locally';
      const elapsed = Math.max(0, Date.now() - date.getTime());
      const minutes = Math.floor(elapsed / 60000);
      if (minutes < 1) return 'Edited just now';
      if (minutes < 60) return `Edited ${minutes}m ago`;
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return `Edited ${hours}h ago`;
      return `Edited ${Math.floor(hours / 24)}d ago`;
    };

    grid.innerHTML = visibleProjects.map((project, index) => `
      <article class="workspace-project-card">
        <button class="workspace-project-open" type="button" data-open-project="${this.workspaceEscape(project.id)}" aria-label="Open ${this.workspaceEscape(project.name)}">
          ${this.workspaceThumbnailHtml(this.workspaceStore.getDesignFiles(project.id)[0], index)}
          <div class="workspace-project-meta">
            <span class="workspace-project-file-icon" aria-hidden="true">▣</span>
            <div style="flex: 1; min-width: 0;">
              <strong>${this.workspaceEscape(project.name)}${project.id === activeId ? ' · Active' : ''}</strong>
              <div style="display: flex; align-items: center; justify-content: space-between; margin-top: 4px;">
                <small>${dateText(project.updatedAt)}</small>
                <span class="workspace-project-pill">${project.fileCount || 0} file${project.fileCount === 1 ? '' : 's'}</span>
              </div>
            </div>
          </div>
        </button>
        <div class="workspace-card-actions" style="padding: 0 12px 10px; display: flex; justify-content: space-between;">
          <button class="workspace-card-action-btn" type="button" data-open-project-settings="${this.workspaceEscape(project.id)}" title="Project settings">Settings</button>
          <button class="workspace-card-action-btn" type="button" data-open-project="${this.workspaceEscape(project.id)}" title="Open project detail">Open project →</button>
        </div>
      </article>
    `).join('');
    const isEmpty = !visibleProjects.length;
    document.getElementById('workspaceEmptyState').hidden = !isEmpty;
    grid.hidden = isEmpty;
    this.renderWorkspaceProfileSummary();
  }

  renderProjectDetail(projectId) {
    const project = this.workspaceStore.getProject(projectId);
    if (!project) {
      this.showWorkspaceSubView('projects');
      return;
    }
    const breadcrumbTitle = document.getElementById('projectDetailBreadcrumbTitle');
    const titleEl = document.getElementById('projectDetailTitle');
    const descEl = document.getElementById('projectDetailDescription');
    if (breadcrumbTitle) breadcrumbTitle.textContent = project.name;
    if (titleEl) titleEl.textContent = project.name;
    if (descEl) descEl.textContent = project.description || 'Organize and edit design files for this project.';

    let files = this.workspaceStore.getDesignFiles(projectId);
    const search = (document.getElementById('workspaceFileSearch')?.value || '').trim().toLowerCase();
    const sort = document.getElementById('workspaceFileSort')?.value || 'recent';

    if (search) {
      files = files.filter(f => f.name.toLowerCase().includes(search));
    }
    files.sort((a, b) => sort === 'name'
      ? a.name.localeCompare(b.name)
      : sort === 'created'
        ? new Date(b.createdAt) - new Date(a.createdAt)
        : new Date(b.updatedAt) - new Date(a.updatedAt));

    const countEl = document.getElementById('workspaceProjectFilesCount');
    if (countEl) countEl.textContent = `${files.length} design file${files.length === 1 ? '' : 's'}`;

    const dateText = value => {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return 'Saved locally';
      const elapsed = Math.max(0, Date.now() - date.getTime());
      const minutes = Math.floor(elapsed / 60000);
      if (minutes < 1) return 'Edited just now';
      if (minutes < 60) return `Edited ${minutes}m ago`;
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return `Edited ${hours}h ago`;
      return `Edited ${Math.floor(hours / 24)}d ago`;
    };

    const grid = document.getElementById('workspaceFileGrid');
    const emptyState = document.getElementById('workspaceFileEmptyState');
    const activeFileId = this.workspaceStore.getActiveFileId();

    if (grid) {
      grid.innerHTML = files.map((file, index) => `
        <article class="workspace-project-card">
          <button class="workspace-project-open" type="button" data-open-file="${this.workspaceEscape(file.id)}" aria-label="Open ${this.workspaceEscape(file.name)}">
            ${this.workspaceThumbnailHtml(file, index)}
            <div class="workspace-project-meta">
              <span class="workspace-project-file-icon" aria-hidden="true">▣</span>
              <div style="flex: 1; min-width: 0;">
                <strong>${this.workspaceEscape(file.name)}${file.id === activeFileId ? ' · Open' : ''}</strong>
                <small>${dateText(file.updatedAt)}</small>
              </div>
            </div>
          </button>
          <div class="workspace-card-actions" style="padding: 0 12px 10px; display: flex; justify-content: space-between;">
            <button class="workspace-card-action-btn" type="button" data-open-file="${this.workspaceEscape(file.id)}">Open in editor</button>
            <button class="workspace-card-action-btn" type="button" data-delete-file="${this.workspaceEscape(file.id)}" style="color: var(--danger-text);" title="Delete file">Delete</button>
          </div>
        </article>
      `).join('');
    }

    const isEmpty = !files.length;
    if (emptyState) emptyState.hidden = !isEmpty;
    if (grid) grid.hidden = isEmpty;
  }

  renderProjectSettings(projectId, tab = 'general') {
    const project = this.workspaceStore.getProject(projectId);
    if (!project) {
      this.showWorkspaceSubView('projects');
      return;
    }
    const headerTitle = document.getElementById('projectSettingsHeaderTitle');
    const crumbTitle = document.getElementById('breadcrumbSettingsToProjectName');
    if (headerTitle) headerTitle.textContent = `Settings · ${project.name}`;
    if (crumbTitle) crumbTitle.textContent = project.name;

    // General tab inputs
    const nameInput = document.getElementById('inputProjectSettingsName');
    const descInput = document.getElementById('inputProjectSettingsDesc');
    const generalStatus = document.getElementById('projectGeneralStatusMsg');
    if (nameInput) nameInput.value = project.name;
    if (descInput) descInput.value = project.description || '';
    if (generalStatus) generalStatus.textContent = '';

    // Members tab table
    const tableBody = document.getElementById('projectMembersTableBody');
    const memberStatus = document.getElementById('projectMemberStatusMsg');
    if (memberStatus) memberStatus.textContent = '';

    const dateText = value => {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return 'Recently';
      return date.toLocaleDateString();
    };

    if (tableBody) {
      const members = project.members || [];
      tableBody.innerHTML = members.map(m => {
        const initials = (m.name || 'D').split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
        return `
          <tr>
            <td>
              <div class="project-member-cell">
                <span class="workspace-profile-initials" style="width: 28px; height: 28px; font-size: 11px;">${this.workspaceEscape(initials)}</span>
                <div>
                  <strong>${this.workspaceEscape(m.name)}</strong>
                  <small style="display: block; color: #9ba1ab;">${this.workspaceEscape(m.email || 'No email')}</small>
                </div>
              </div>
            </td>
            <td>
              <select class="project-member-role-select" data-member-user-id="${this.workspaceEscape(m.userId)}">
                <option value="Project Lead" ${m.role === 'Project Lead' ? 'selected' : ''}>Project Lead</option>
                <option value="Designer" ${m.role === 'Designer' ? 'selected' : ''}>Designer</option>
                <option value="Viewer" ${m.role === 'Viewer' ? 'selected' : ''}>Viewer</option>
              </select>
            </td>
            <td><small style="color: #9ba1ab;">${dateText(m.addedAt)}</small></td>
            <td style="text-align: right;">
              <button type="button" class="project-member-remove-btn" data-remove-member="${this.workspaceEscape(m.userId)}">Remove</button>
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  handleSaveProjectGeneral() {
    const nameInput = document.getElementById('inputProjectSettingsName');
    const descInput = document.getElementById('inputProjectSettingsDesc');
    const statusMsg = document.getElementById('projectGeneralStatusMsg');
    const newName = nameInput?.value.trim();
    const newDesc = descInput?.value.trim() || '';

    if (!newName) {
      if (statusMsg) {
        statusMsg.className = 'project-member-status error';
        statusMsg.textContent = 'Project name cannot be empty.';
      }
      return;
    }

    try {
      this.workspaceStore.updateProject(this.selectedProjectId, {
        name: newName,
        description: newDesc
      });
      if (statusMsg) {
        statusMsg.className = 'project-member-status success';
        statusMsg.textContent = 'Changes saved successfully.';
      }
      this.showToast('Project updated.', 'success');
      this.updateTopbarProjectCrumb();
    } catch (err) {
      if (statusMsg) {
        statusMsg.className = 'project-member-status error';
        statusMsg.textContent = err.message;
      }
    }
  }

  handleDeleteProject() {
    const project = this.workspaceStore.getProject(this.selectedProjectId);
    if (!project) return;
    const files = this.workspaceStore.getDesignFiles(this.selectedProjectId);
    if (files.length > 0) {
      alert(`Cannot delete "${project.name}" because it contains ${files.length} design file(s).\n\nPlease move or delete all design files first to prevent accidental data loss.`);
      return;
    }
    if (!confirm(`Are you sure you want to delete project "${project.name}"?`)) return;

    try {
      this.workspaceStore.deleteProject(this.selectedProjectId);
      this.showToast(`Project "${project.name}" deleted.`, 'info');
      this.showWorkspaceSubView('projects');
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  }

  handleAddProjectMember() {
    const select = document.getElementById('selectAddProjectMember');
    const roleSelect = document.getElementById('selectAddProjectRole');
    const statusMsg = document.getElementById('projectMemberStatusMsg');
    if (!select || !select.value) {
      if (statusMsg) {
        statusMsg.className = 'project-member-status error';
        statusMsg.textContent = 'Select an organization member to add.';
      }
      return;
    }
    const option = select.options[select.selectedIndex];
    const name = option.dataset.name || option.text;
    const email = option.dataset.email || '';
    const userId = select.value;
    const role = roleSelect?.value || 'Designer';

    try {
      this.workspaceStore.addProjectMember(this.selectedProjectId, {
        userId,
        name,
        email,
        role
      });
      if (statusMsg) {
        statusMsg.className = 'project-member-status success';
        statusMsg.textContent = `Added "${name}" as ${role}.`;
      }
      this.showToast(`Added "${name}" to project.`, 'success');
      select.value = '';
      this.renderProjectSettings(this.selectedProjectId, 'members');
    } catch (err) {
      if (statusMsg) {
        statusMsg.className = 'project-member-status error';
        statusMsg.textContent = err.message;
      }
      this.showToast(err.message, 'error');
    }
  }

  handleProjectMemberRoleChange(userId, newRole) {
    const statusMsg = document.getElementById('projectMemberStatusMsg');
    try {
      this.workspaceStore.updateProjectMemberRole(this.selectedProjectId, userId, newRole);
      if (statusMsg) {
        statusMsg.className = 'project-member-status success';
        statusMsg.textContent = 'Role updated.';
      }
      this.renderProjectSettings(this.selectedProjectId, 'members');
    } catch (err) {
      if (statusMsg) {
        statusMsg.className = 'project-member-status error';
        statusMsg.textContent = err.message;
      }
      this.showToast(err.message, 'error');
      this.renderProjectSettings(this.selectedProjectId, 'members');
    }
  }

  handleRemoveProjectMember(userId) {
    const statusMsg = document.getElementById('projectMemberStatusMsg');
    const project = this.workspaceStore.getProject(this.selectedProjectId);
    const member = project?.members?.find(m => m.userId === userId);
    if (!member) return;

    if (!confirm(`Remove "${member.name}" from this project?\n\nAccess to this project's files will be revoked, but their account, authored work, and organization membership remain intact.`)) {
      return;
    }

    try {
      this.workspaceStore.removeProjectMember(this.selectedProjectId, userId);
      if (statusMsg) {
        statusMsg.className = 'project-member-status success';
        statusMsg.textContent = `Removed "${member.name}" from project.`;
      }
      this.showToast(`Removed "${member.name}" from project.`, 'info');
      this.renderProjectSettings(this.selectedProjectId, 'members');
    } catch (err) {
      if (statusMsg) {
        statusMsg.className = 'project-member-status error';
        statusMsg.textContent = err.message;
      }
      this.showToast(err.message, 'error');
    }
  }

  renderRecentFiles() {
    const grid = document.getElementById('workspaceRecentFilesGrid');
    const emptyState = document.getElementById('workspaceRecentEmptyState');
    if (!grid) return;
    const recent = this.workspaceStore.getRecentFiles(24);

    const dateText = value => {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return 'Recently';
      const elapsed = Math.max(0, Date.now() - date.getTime());
      const minutes = Math.floor(elapsed / 60000);
      if (minutes < 1) return 'Edited just now';
      if (minutes < 60) return `Edited ${minutes}m ago`;
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return `Edited ${hours}h ago`;
      return `Edited ${Math.floor(hours / 24)}d ago`;
    };

    grid.innerHTML = recent.map((file, index) => `
      <article class="workspace-project-card">
        <button class="workspace-project-open" type="button" data-open-file="${this.workspaceEscape(file.id)}" aria-label="Open ${this.workspaceEscape(file.name)}">
          ${this.workspaceThumbnailHtml(file, index)}
          <div class="workspace-project-meta">
            <span class="workspace-project-file-icon" aria-hidden="true">▣</span>
            <div style="flex: 1; min-width: 0;">
              <strong>${this.workspaceEscape(file.name)}</strong>
              <div style="display: flex; align-items: center; justify-content: space-between; margin-top: 4px;">
                <small>${dateText(file.updatedAt)}</small>
                <span class="workspace-project-pill">in ${this.workspaceEscape(file.projectName)}</span>
              </div>
            </div>
          </div>
        </button>
        <div class="workspace-card-actions" style="padding: 0 12px 10px;">
          <button class="workspace-card-action-btn" type="button" data-open-file="${this.workspaceEscape(file.id)}">Open in editor →</button>
        </div>
      </article>
    `).join('');

    const isEmpty = !recent.length;
    if (emptyState) emptyState.hidden = !isEmpty;
    grid.hidden = isEmpty;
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
    for (const id of ['workspaceProfileMini', 'workspaceProfileButton', 'settingsProfileButton', 'btnWorkspaceProfile']) {
      const element = document.getElementById(id);
      if (!element) continue;
      if (element.id === 'workspaceProfileMini') {
        element.innerHTML = `<button type="button" aria-label="Open profile"><span class="workspace-profile-initials">${this.workspaceEscape(initials)}</span><span>${this.workspaceEscape(name)}<small>${this.workspaceEscape(profile?.role || 'Product Designer')}</small></span></button>`;
        element.querySelector('button')?.addEventListener('click', () => this.openWorkspaceSettings('account'));
      } else {
        element.textContent = initials || 'D';
        element.title = name;
        element.setAttribute('aria-label', `Open profile for ${name}`);
      }
    }
  }

  setSettingsStatus(message, kind = 'info') {
    const status = document.getElementById('settingsStatus');
    if (!status) return;
    status.textContent = message;
    status.style.color = kind === 'error' ? '#ff8a8a' : kind === 'success' ? '#78d7a4' : '#8fc0ff';
  }

  renderWorkspaceSettings(tab = 'account') {
    const profile = this.workspaceStore.getActiveProfile() || { name: '', email: '', role: 'Product Designer', handle: '' };
    const tabDetails = {
      account: ['Account', 'Manage your local profile and personal preferences.'],
      organization: ['Organization', 'See how your design team is organized and who is working on the project.'],
      notifications: ['Notifications', 'Choose which project activity updates are saved as your preferences.'],
      security: ['Security & AI', 'Configure AI providers, project design tokens, and statically analyzed React libraries.']
    };
    const [title, description] = tabDetails[tab] || tabDetails.account;
    document.getElementById('settingsBreadcrumb').textContent = title;
    document.getElementById('settingsPageTitle').textContent = title;
    document.getElementById('settingsPageDescription').textContent = description;
    document.querySelectorAll('[data-settings-tab]').forEach(button => {
      button.classList.toggle('active', button.dataset.settingsTab === tab);
    });
    document.getElementById('settingsStatus').textContent = '';
    this.renderWorkspaceProfileSummary();

    const content = document.getElementById('settingsContent');
    if (!content) return;
    if (tab === 'organization') {
      content.innerHTML = `
        <section class="settings-card">
          <h2>DesignForge Product Design</h2>
          <p>Sample organization chart for this local workspace. The UX lead coordinates the designers below.</p>
          <div class="settings-hierarchy" role="tree" aria-label="Sample UX organization chart">
            <div class="settings-org-member team-lead" role="treeitem" aria-level="1">
              <span class="workspace-profile-initials">JL</span><span><strong>Jordan Lee</strong><small>UX Lead · Design Operations</small></span><em>Team lead</em>
            </div>
            <div class="settings-org-member" role="treeitem" aria-level="2">
              <span class="workspace-profile-initials">AM</span><span><strong>Alex Morgan</strong><small>Senior UX Designer · Research & strategy</small></span><em>Reports to Jordan Lee</em>
            </div>
            <div class="settings-org-member" role="treeitem" aria-level="2">
              <span class="workspace-profile-initials">SK</span><span><strong>Sam Kim</strong><small>Product UX Designer · Design systems</small></span><em>Reports to Jordan Lee</em>
            </div>
            <div class="settings-org-member" role="treeitem" aria-level="2">
              <span class="workspace-profile-initials">RP</span><span><strong>Riley Patel</strong><small>UX Designer · Prototyping</small></span><em>Reports to Jordan Lee</em>
            </div>
          </div>
          <div class="settings-card-actions"><span class="settings-muted">Demo team only · No invitations or messages are sent.</span></div>
        </section>`;
      return;
    }

    if (tab === 'notifications') {
      const notifications = this.workspaceStore.getNotifications();
      const options = [
        ['desktop', 'Desktop notifications', 'Show in-app updates about project activity.'],
        ['comments', 'Comments and mentions', 'Notify when someone comments on a design or mentions you.'],
        ['invites', 'Team invites and requests', 'Notify about organization invitations and review requests.'],
        ['projectUpdates', 'Project updates', 'Notify when a shared project changes.'],
        ['productNews', 'Product news', 'Receive occasional product tips and release notes.']
      ];
      content.innerHTML = `
        <section class="settings-card">
          <h2>Activity notifications</h2>
          <p>These preferences are saved in this browser. Email and operating-system notifications are not configured.</p>
          ${options.map(([key, label, help]) => `
            <label class="settings-toggle-row"><span>${label}<small>${help}</small></span>
              <input type="checkbox" data-notification-setting="${key}" ${notifications[key] ? 'checked' : ''}>
            </label>
          `).join('')}
        </section>`;
      return;
    }

    if (tab === 'security') {
      this.renderWorkspaceSecuritySettings(content);
      return;
    }

    const profiles = this.workspaceStore.getProfiles();
    const activeId = profile.id;
    const theme = localStorage.getItem('designforge_theme') || 'axiom-dark';
    content.innerHTML = `
      <section class="settings-card">
        <h2>Profile</h2>
        <p>Local workspace profile only. DesignForge does not create an online account or authenticate a real user.</p>
        <form data-settings-form="profile">
          <input type="hidden" name="id" value="${this.workspaceEscape(profile.id || '')}">
          <div class="settings-form-grid">
            <label class="settings-field">Display name<input name="name" required maxlength="100" value="${this.workspaceEscape(profile.name)}"></label>
            <label class="settings-field">Email address<input name="email" type="email" maxlength="200" value="${this.workspaceEscape(profile.email)}" placeholder="name@example.com"></label>
            <label class="settings-field">Role<input name="role" maxlength="100" value="${this.workspaceEscape(profile.role)}"></label>
            <label class="settings-field">Profile handle<input name="handle" maxlength="60" value="${this.workspaceEscape(profile.handle || '')}" placeholder="your-handle"></label>
            <label class="settings-field">Theme
              <select id="profileTheme">
                <option value="axiom-dark" ${theme === 'axiom-dark' ? 'selected' : ''}>Dark</option>
                <option value="axiom-light" ${theme === 'axiom-light' ? 'selected' : ''}>Light</option>
                <option value="high-contrast" ${theme === 'high-contrast' ? 'selected' : ''}>High contrast</option>
              </select>
            </label>
          </div>
          <div class="settings-card-actions"><button class="workspace-primary-btn" type="submit">Save profile</button></div>
        </form>
        <div class="settings-profile-list">${profiles.map(item => `
          <div class="settings-profile-row"><span><strong>${this.workspaceEscape(item.name)}</strong><small>${this.workspaceEscape(item.role || 'Product Designer')}${item.email ? ` · ${this.workspaceEscape(item.email)}` : ''}</small></span>
            ${item.id === activeId ? '<span>Active</span>' : `<button class="workspace-secondary-btn" type="button" data-switch-profile="${this.workspaceEscape(item.id)}">Switch</button>`}
          </div>
        `).join('')}</div>
      </section>
      <section class="settings-card">
        <h2>Create another profile</h2>
        <p>Add a separate local workspace identity. Profiles do not provide sign-in or access control.</p>
        <button class="workspace-secondary-btn" type="button" data-workspace-action="show-create-profile">＋ Create profile</button>
        <form data-settings-form="new-profile" hidden style="margin-top: 16px;">
          <div class="settings-form-grid">
            <label class="settings-field">Display name<input name="name" required maxlength="100"></label>
            <label class="settings-field">Email address<input name="email" type="email" maxlength="200" placeholder="name@example.com"></label>
            <label class="settings-field">Role<input name="role" maxlength="100" value="Product Designer"></label>
            <label class="settings-field">Handle<input name="handle" maxlength="60" placeholder="your-handle"></label>
          </div>
          <div class="settings-card-actions"><button class="workspace-primary-btn" type="submit">Create profile</button></div>
        </form>
      </section>`;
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

  /** Where a provider's key comes from, for status chips and hints. */
  providerKeyStatus(providerName) {
    const provider = this.ai.service.providers.get(providerName);
    if (!provider || !isHostedProvider(providerName)) return { kind: 'missing', text: 'No provider connected — add an API key' };
    const entry = getHostedProvider(providerName);
    if (provider.apiKey) return { kind: 'browser', text: 'Key saved in this browser' };
    if (provider.serverKey) return { kind: 'server', text: `Key from .env.local (${entry.env}_API_KEY)` };
    if (entry.requiresEndpoint) {
      return provider.endpoint || provider.serverEndpoint
        ? { kind: 'server', text: 'Endpoint configured' }
        : { kind: 'missing', text: `Set ${entry.env}_BASE_URL in .env.local or an endpoint below` };
    }
    return { kind: 'missing', text: `Not configured — add ${entry.env}_API_KEY to .env.local` };
  }

  renderWorkspaceSecuritySettings(content) {
    const service = this.ai.service;
    const activeProvider = isHostedProvider(service.activeProviderName)
      ? service.activeProviderName
      : (service.getProvider('auto')?.name || HOSTED_PROVIDERS[0].id);
    const chip = (status) => {
      const colors = { server: '#78d7a4', browser: '#f5c36b', missing: '#94a3b8' };
      return `<span class="settings-provider-chip" style="color: ${colors[status.kind]}; font-size: 11px;">● ${this.workspaceEscape(status.text)}</span>`;
    };
    const libraryRecords = this.workspaceStore.getReactLibraries();
    const tokenCount = this.dsRegistry.getAllTokens().length;
    const tokenLabel = `${tokenCount} design token${tokenCount === 1 ? '' : 's'} ${tokenCount === 1 ? 'is' : 'are'}`;
    content.innerHTML = `
      <section class="settings-card">
        <h2>AI provider and model</h2>
        <p>The AI assistant uses this provider and model to generate wireframes with your project's design systems.</p>
        <div class="settings-form-grid">
          <label class="settings-field">AI provider
            <select id="providerNameSelect">${this.providerOptionsHtml(activeProvider)}</select>
          </label>
          <label class="settings-field">Model
            <div style="display: flex; gap: 6px;">
              <select id="providerModelSelect" style="flex: 1;"></select>
              <button class="workspace-secondary-btn" type="button" id="providerRefreshModels" data-workspace-action="refresh-provider-models" title="Ask the provider which models this key can use">↻ Load live models</button>
            </div>
          </label>
          <label class="settings-field" id="providerEndpointField">Endpoint / base URL <small style="color: var(--text-muted, #94a3b8);">(optional)</small><input id="providerEndpointInput" type="text" autocomplete="off" spellcheck="false"></label>
          <label class="settings-field" id="providerApiKeyField">API key <small style="color: var(--text-muted, #94a3b8);">(optional when set in .env.local)</small><input id="providerApiKeyInput" type="password" autocomplete="new-password"></label>
          <label class="settings-field">Project context privacy
            <select id="providerPrivacySelect">
              <option value="allow_hosted" ${service.privacyMode === 'allow_hosted' ? 'selected' : ''}>Send design context to the provider</option>
              <option value="redact_text" ${service.privacyMode === 'redact_text' ? 'selected' : ''}>Redact text before hosted requests</option>
            </select>
          </label>
        </div>
        <div id="providerKeyStatus" style="margin-top: 10px;"></div>
        <div class="settings-inline-warning" style="margin-top: 14px;">
          <strong>Keep keys out of git:</strong> put them in <code>.env.local</code> in the project folder (copy <code>.env.example</code>; it is gitignored) and restart the server.
          The local server attaches the key to each request, so it never reaches the browser or the repository.
          A key pasted here is stored unencrypted in this browser's local storage instead — avoid that on shared devices.
        </div>
        <div class="settings-card-actions">
          <button class="workspace-primary-btn" type="button" data-workspace-action="save-ai">Save AI settings</button>
          <button class="workspace-secondary-btn" type="button" data-workspace-action="test-ai">Test connection</button>
          <button class="workspace-secondary-btn" type="button" data-workspace-action="clear-ai-key">Clear browser key</button>
        </div>
      </section>
      <section class="settings-card">
        <h2>Configured providers</h2>
        <p>Which providers can generate wireframes right now, and where each key comes from.</p>
        <div class="settings-library-list" id="providerStatusList">${HOSTED_PROVIDERS.map(entry => `
          <div class="settings-library-row"><span><strong>${this.workspaceEscape(entry.label)}</strong><small>${entry.models.length ? `${entry.models.length} models · default ${this.workspaceEscape(service.providers.get(entry.id)?.model || entry.defaultModel)}` : 'Your own OpenAI-compatible server'}</small></span>
            ${chip(this.providerKeyStatus(entry.id))}
          </div>`).join('')}</div>
      </section>
      <section class="settings-card">
        <h2>AI design tokens</h2>
      <p>${tokenLabel} available through this project's design system and can guide the AI assistant.</p>
        <div class="settings-card-actions">
          <button class="workspace-secondary-btn" type="button" data-workspace-action="open-design-tokens">Open design tokens</button>
          <button class="workspace-secondary-btn" type="button" data-workspace-action="generate-design-tokens">Generate token suggestions</button>
        </div>
      </section>
      <section class="settings-card">
        <h2>React libraries and design systems</h2>
        <p>Add React package/source files for safe static analysis. Supported files include package.json, JSON tokens, CSS, JS, JSX, TS, and TSX. Project code and package scripts are never executed.</p>
        <div class="settings-card-actions">
          <button class="workspace-secondary-btn" type="button" data-workspace-action="choose-react-files">＋ Add React library files</button>
          <button class="workspace-secondary-btn" type="button" data-workspace-action="choose-react-folder"><span data-icon="Folder"></span> Add React project folder</button>
          <input type="file" id="workspaceReactFiles" accept=".json,.css,.js,.jsx,.ts,.tsx" multiple hidden>
          <input type="file" id="workspaceReactFolder" accept=".json,.css,.js,.jsx,.ts,.tsx" webkitdirectory directory multiple hidden>
        </div>
        <div class="settings-library-list">${libraryRecords.length ? libraryRecords.map(library => `
          <div class="settings-library-row"><span><strong>${this.workspaceEscape(library.name)}</strong><small>${library.version ? `v${this.workspaceEscape(library.version)} · ` : ''}${library.sourceFileCount} static file(s) · ${library.tokenCount} token(s) · ${library.componentCount} component(s)</small></span>
            <button class="workspace-secondary-btn" type="button" data-remove-library="${this.workspaceEscape(library.name)}">Remove</button>
          </div>`).join('') : '<div class="settings-muted">No React libraries analyzed yet.</div>'}</div>
      </section>`;
    this.updateProviderModelChoices(activeProvider);
  }

  updateProviderModelChoices(providerName) {
    const select = document.getElementById('providerModelSelect');
    if (!select) return;
    const service = this.ai.service;
    const provider = service.providers.get(providerName);
    const currentModel = provider?.model || '';
    const hosted = isHostedProvider(providerName);
    const entry = getHostedProvider(providerName);
    const options = this.providerModelList(providerName, currentModel);
    select.innerHTML = options.length
      ? options.map(m => `<option value="${this.workspaceEscape(m.id)}" ${m.id === currentModel ? 'selected' : ''}>${this.workspaceEscape(m.label)}</option>`).join('')
      : '<option value="">Load live models to choose</option>';

    const refresh = document.getElementById('providerRefreshModels');
    if (refresh) refresh.hidden = !hosted;

    const keyInput = document.getElementById('providerApiKeyInput');
    if (keyInput) {
      keyInput.value = '';
      keyInput.placeholder = provider?.apiKey
        ? 'Key saved in this browser · leave blank to keep it'
        : provider?.serverKey
          ? `Using ${entry.env}_API_KEY from .env.local`
          : `Paste a key (${entry?.keyHint || 'provider key'}) — or set ${entry?.env}_API_KEY in .env.local`;
    }
    const endpointInput = document.getElementById('providerEndpointInput');
    if (endpointInput) {
      endpointInput.value = provider?.endpoint || '';
      endpointInput.placeholder = provider?.serverEndpoint
        ? `Using ${entry.env}_BASE_URL from .env.local`
        : entry?.requiresEndpoint ? 'e.g. https://your-gateway.example/v1' : `Blank = ${entry?.upstream || 'official API'}`;
    }
    const status = document.getElementById('providerKeyStatus');
    if (status) {
      const s = this.providerKeyStatus(providerName);
      const color = { server: '#78d7a4', browser: '#f5c36b', missing: '#ff8a8a' }[s.kind];
      status.innerHTML = `<span style="color: ${color}; font-size: 12px;">● ${this.workspaceEscape(s.text)}</span>${entry?.keyUrl ? ` <a href="${entry.keyUrl}" target="_blank" rel="noopener noreferrer" style="font-size: 12px; margin-left: 8px; color: #8fc0ff;">Get a key ↗</a>` : ''}`;
    }
  }

  /**
   * Fetches the live model list for a provider using the endpoint and key in
   * the form (without saving them), then restores the provider's settings.
   */
  async refreshProviderModels(providerName = document.getElementById('providerNameSelect')?.value) {
    const select = document.getElementById('providerModelSelect');
    const endpointInput = document.getElementById('providerEndpointInput');
    const keyInput = document.getElementById('providerApiKeyInput');
    const service = this.ai.service;
    const provider = service.providers.get(providerName);
    if (!select || !provider || typeof provider.listModels !== 'function') return;
    const label = getHostedProvider(providerName)?.label || providerName;
    const prior = { model: provider.model, endpoint: provider.endpoint, apiKey: provider.apiKey };
    try {
      const endpoint = endpointInput?.value.trim();
      const apiKey = keyInput?.value.trim();
      service.configureProvider(providerName, {
        ...(endpoint ? { endpoint } : {}),
        ...(apiKey ? { apiKey } : {})
      }, { persist: false });
      this.setSettingsStatus(`Loading models from ${label}…`, 'info');
      const { models, error } = await service.listProviderModels(providerName);
      if (error || !models.length) {
        this.setSettingsStatus(`Could not list ${label} models: ${String(error || 'no models returned').replace(/\.$/, '')}. The built-in list is still available.`, 'error');
        return;
      }
      const options = !prior.model || models.includes(prior.model) ? models : [prior.model, ...models];
      select.innerHTML = options.map(model => `<option value="${this.workspaceEscape(model)}" ${model === prior.model ? 'selected' : ''}>${this.workspaceEscape(model)}</option>`).join('');
      this.setSettingsStatus(`Loaded ${models.length} model(s) from ${label}.`, 'success');
    } finally {
      provider.model = prior.model;
      provider.setEndpoint ? provider.setEndpoint(prior.endpoint) : (provider.endpoint = prior.endpoint);
      provider.apiKey = prior.apiKey;
    }
  }

  handleWorkspaceSettingsChange(event) {
    if (event.target.id === 'workspaceReactFiles' || event.target.id === 'workspaceReactFolder') {
      void this.importWorkspaceReactLibrary(event.target.files).finally(() => { event.target.value = ''; });
      return;
    }
    const notification = event.target.closest('[data-notification-setting]');
    if (notification) {
      const notifications = this.workspaceStore.getNotifications();
      notifications[notification.dataset.notificationSetting] = notification.checked;
      try {
        this.workspaceStore.saveNotifications(notifications);
        this.setSettingsStatus('Notification preferences saved in this browser.', 'success');
      } catch (error) {
        this.setSettingsStatus(error.message, 'error');
      }
      return;
    }
    if (event.target.id === 'providerNameSelect') {
      this.updateProviderModelChoices(event.target.value);
    }
    if (event.target.id === 'profileTheme') {
      this.toggleTheme(event.target.value);
      this.setSettingsStatus('Theme preference updated.', 'success');
    }
  }

  handleWorkspaceSettingsClick(event) {
    const switchButton = event.target.closest('[data-switch-profile]');
    if (switchButton) {
      try {
        this.workspaceStore.setActiveProfile(switchButton.dataset.switchProfile);
        this.renderWorkspaceSettings('account');
        this.setSettingsStatus('Profile switched.', 'success');
      } catch (error) {
        this.setSettingsStatus(error.message, 'error');
      }
      return;
    }
    const removeLibrary = event.target.closest('[data-remove-library]');
    if (removeLibrary) {
      try {
        this.workspaceStore.removeReactLibrary(removeLibrary.dataset.removeLibrary);
        this.renderWorkspaceSettings('security');
        this.setSettingsStatus('React library removed from the local list. Imported design-system tokens remain in the project.', 'success');
      } catch (error) {
        this.setSettingsStatus(error.message, 'error');
      }
      return;
    }
    const action = event.target.closest('[data-workspace-action]')?.dataset.workspaceAction;
    if (!action) return;
    if (action === 'show-create-profile') {
      const form = document.querySelector('[data-settings-form="new-profile"]');
      if (form) {
        form.hidden = false;
        form.querySelector('input[name="name"]')?.focus();
      }
    } else if (action === 'save-ai') {
      this.saveWorkspaceAiSettings();
    } else if (action === 'test-ai') {
      this.testWorkspaceAiProvider();
    } else if (action === 'clear-ai-key') {
      this.clearWorkspaceAiKey();
    } else if (action === 'refresh-provider-models') {
      void this.refreshProviderModels();
    } else if (action === 'open-design-tokens') {
      this.showWorkspaceView('editor');
      this.setAxiomMode('system');
      this.dsUi.renderView('tokens');
    } else if (action === 'generate-design-tokens') {
      this.showWorkspaceView('editor');
      this.setAxiomMode('system');
      this.dsUi.openAiTokensModal();
    } else if (action === 'choose-react-files') {
      document.getElementById('workspaceReactFiles')?.click();
    } else if (action === 'choose-react-folder') {
      document.getElementById('workspaceReactFolder')?.click();
    }
  }

  async handleWorkspaceSettingsSubmit(event) {
    const formType = event.target.dataset.settingsForm;
    if (!formType) return;
    event.preventDefault();
    const formData = new FormData(event.target);
    const profile = {
      id: formData.get('id') || undefined,
      name: formData.get('name'),
      email: formData.get('email'),
      role: formData.get('role'),
      handle: formData.get('handle')
    };
    try {
      this.workspaceStore.saveProfile(profile);
      this.renderWorkspaceSettings('account');
      this.setSettingsStatus(formType === 'new-profile' ? 'Profile created and selected.' : 'Profile saved.', 'success');
    } catch (error) {
      this.setSettingsStatus(error.message, 'error');
    }
  }

  saveWorkspaceAiSettings() {
    const providerName = document.getElementById('providerNameSelect')?.value;
    const model = document.getElementById('providerModelSelect')?.value;
    const apiKey = document.getElementById('providerApiKeyInput')?.value.trim();
    const endpoint = document.getElementById('providerEndpointInput')?.value.trim();
    const privacy = document.getElementById('providerPrivacySelect')?.value;
    try {
      if (!providerName || !model) throw new Error('Choose an AI provider and model.');
      this.ai.service.setActiveProvider(providerName);
      this.ai.service.configureProvider(providerName, {
        model,
        // A blank key keeps the saved one ("Clear browser key" removes it);
        // a blank endpoint reverts to .env.local / the official API.
        endpoint: endpoint || '',
        ...(apiKey ? { apiKey } : {})
      });
      if (privacy) this.ai.service.setPrivacyMode(privacy);
      this.renderWorkspaceSettings('security');
      this.syncAiPanelProvider?.();
      this.setSettingsStatus('AI provider settings saved.', 'success');
    } catch (error) {
      this.setSettingsStatus(error.message, 'error');
    }
  }

  async testWorkspaceAiProvider() {
    const providerName = document.getElementById('providerNameSelect')?.value;
    const model = document.getElementById('providerModelSelect')?.value;
    const apiKey = document.getElementById('providerApiKeyInput')?.value.trim();
    const endpoint = document.getElementById('providerEndpointInput')?.value.trim();
    if (!providerName) return;
    const provider = this.ai.service.getProvider(providerName);
    const priorConfig = { model: provider.model, apiKey: provider.apiKey, endpoint: provider.endpoint };
    try {
      this.ai.service.configureProvider(providerName, {
        ...(model ? { model } : {}),
        endpoint: endpoint || '',
        ...(apiKey ? { apiKey } : {})
      }, { persist: false });
      this.setSettingsStatus('Testing provider connection…', 'info');
      const result = await provider.testConnection();
      this.setSettingsStatus(result.message || (result.success ? 'Provider connection succeeded.' : 'Provider connection failed.'), result.success ? 'success' : 'error');
    } catch (error) {
      this.setSettingsStatus(`Connection test failed: ${error.message}`, 'error');
    } finally {
      provider.model = priorConfig.model;
      provider.apiKey = priorConfig.apiKey;
      provider.setEndpoint ? provider.setEndpoint(priorConfig.endpoint) : (provider.endpoint = priorConfig.endpoint);
      const keyInput = document.getElementById('providerApiKeyInput');
      if (keyInput) keyInput.value = '';
    }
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

    document.getElementById('btnUnsavedCancel')?.addEventListener('click', () => {
      const modal = document.getElementById('modalUnsavedChanges');
      if (modal) modal.style.display = 'none';
      this.pendingTabCloseId = null;
    });

    document.getElementById('btnUnsavedDontSave')?.addEventListener('click', () => {
      const modal = document.getElementById('modalUnsavedChanges');
      if (modal) modal.style.display = 'none';
      if (this.pendingTabCloseId) {
        this.forceCloseTab(this.pendingTabCloseId);
        this.pendingTabCloseId = null;
      }
    });

    document.getElementById('btnUnsavedSave')?.addEventListener('click', () => {
      const modal = document.getElementById('modalUnsavedChanges');
      if (modal) modal.style.display = 'none';
      if (this.pendingTabCloseId) {
        const tab = this.openDocumentTabs.find(t => t.id === this.pendingTabCloseId);
        if (tab) {
          this.storage.flushAutosave(tab.doc);
          this.forceCloseTab(this.pendingTabCloseId);
        }
        this.pendingTabCloseId = null;
      }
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
      const modal = document.getElementById('modalUnsavedChanges');
      const nameEl = document.getElementById('unsavedChangesDocName');
      if (nameEl) nameEl.textContent = `"${tab.name}" has unsaved edits. Closing without saving will discard changes.`;
      if (modal) modal.style.display = 'flex';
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

  clearWorkspaceAiKey() {
    const providerName = document.getElementById('providerNameSelect')?.value;
    if (!providerName || !isHostedProvider(providerName)) {
      this.setSettingsStatus('Select a provider to clear its saved API key.', 'error');
      return;
    }
    try {
      this.ai.service.clearProviderApiKey(providerName);
      this.renderWorkspaceSettings('security');
      this.setSettingsStatus('API key removed from this browser. A key in .env.local (if any) is still used.', 'success');
    } catch (error) {
      this.setSettingsStatus(error.message, 'error');
    }
  }

  async importWorkspaceReactLibrary(files) {
    const supportedFiles = Array.from(files || [])
      .filter(file => /\.(?:json|css|jsx?|tsx?)$/i.test(file.name))
      .filter(file => !/(?:^|\/)(?:node_modules|dist|build|\.git|coverage)\//i.test(file.webkitRelativePath || file.name));
    const totalBytes = supportedFiles.reduce((sum, file) => sum + file.size, 0);
    if (!supportedFiles.length) {
      this.setSettingsStatus('Choose package.json, token JSON, CSS, JS, JSX, TS, or TSX source files.', 'error');
      return;
    }
    if (supportedFiles.length > 300 || totalBytes > 10 * 1024 * 1024) {
      this.setSettingsStatus('Selected React library exceeds the static analysis limit (300 files or 10 MB).', 'error');
      return;
    }
    this.setSettingsStatus(`Analyzing ${supportedFiles.length} file(s) without executing uploaded code…`, 'info');
    try {
      const report = await this.dsUi.analyzeSourceFiles(supportedFiles);
      const packages = report.packages || [];
      const packageInfo = packages[0] || null;
      const name = packageInfo?.name || (supportedFiles[0].webkitRelativePath || supportedFiles[0].name).split('/')[0] || 'Imported React library';
      const collectionName = `${name} Design System`.slice(0, 120);
      const result = this.reactDsImporter.commitImportedSystem(report, collectionName);
      const libraryName = String(name).slice(0, 120);
      const saved = this.workspaceStore.addReactLibrary({
        name: libraryName,
        version: packageInfo?.version || '',
        sourceFileCount: supportedFiles.length,
        tokenCount: result.importedTokensCount,
        componentCount: result.importedComponentsCount,
        warnings: report.warnings.slice(0, 8)
      });
      this.storage.flushAutosave(this.doc);
      this.updateHeaderInfo();
      this.renderer.render();
      this.renderWorkspaceSecuritySettings(document.getElementById('settingsContent'));
      this.setSettingsStatus(`Analyzed ${saved.name}: ${result.importedTokensCount} token(s), ${result.importedComponentsCount} component(s) added. No package scripts were run.`, 'success');
    } catch (error) {
      this.setSettingsStatus(`React library analysis failed: ${error.message}`, 'error');
    }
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
      if (window.innerWidth <= 1150) {
        responsiveMenuSection.appendChild(appMenuBar);
        if (breakpointBar) responsiveWorkspaceSection.appendChild(breakpointBar);
      } else {
        if (projectTitleInput && projectTitleInput.parentNode) {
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

    // Restore saved theme preference (Axiom Dark, Light, High-Contrast)
    const savedTheme = (typeof localStorage !== 'undefined' ? localStorage.getItem('designforge_theme') : null);
    if (savedTheme) {
      this.toggleTheme(savedTheme);
    }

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

    // Modals close buttons
    document.getElementById('btnCloseExportModal')?.addEventListener('click', () => {
      this.closeModal('modalExport');
      const codeTabActive = document.getElementById('tabModeCode')?.classList.contains('active');
      if (codeTabActive) this.setAxiomMode('design');
    });
    document.getElementById('btnCloseProtoModal')?.addEventListener('click', () => this.closeModal('modalPrototype'));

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
    const menuItems = document.querySelectorAll('.app-menu-bar .menu-item');
    menuItems.forEach(item => {
      const btn = item.querySelector('.menu-btn');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = item.classList.contains('open');
        menuItems.forEach(m => m.classList.remove('open'));
        if (!isOpen) item.classList.add('open');
      });

      // Desktop application behavior: when any menu is open, hovering another menu opens it immediately
      item.addEventListener('mouseenter', () => {
        const anyOpen = Array.from(menuItems).some(m => m.classList.contains('open'));
        if (anyOpen) {
          menuItems.forEach(m => m.classList.remove('open'));
          item.classList.add('open');
        }
      });

      // Close dropdown when any item inside is clicked
      item.querySelectorAll('.dropdown-item').forEach(dItem => {
        dItem.addEventListener('click', () => {
          menuItems.forEach(m => m.classList.remove('open'));
        });
      });
    });

    window.addEventListener('click', (event) => {
      if (!event.target.closest('.app-menu-bar .menu-item')) {
        menuItems.forEach(m => m.classList.remove('open'));
      }
      document.querySelectorAll('.tool-menu-group').forEach(group => {
        group.classList.remove('open');
        group.querySelector('.tool-group-toggle')?.setAttribute('aria-expanded', 'false');
      });
      if (!event.target.closest('.top-action-menu-trigger, .app-menu-bar .menu-btn')) {
        document.querySelectorAll('.top-action-menu[open]').forEach(menu => menu.removeAttribute('open'));
      }
      const ctxMenu = document.getElementById('canvasContextMenu');
      if (ctxMenu && ctxMenu.style.display !== 'none') {
        if (!event.target.closest('#canvasContextMenu') && (!this.lastContextMenuOpenedAt || Date.now() - this.lastContextMenuOpenedAt > 150)) {
          ctxMenu.style.display = 'none';
        }
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const ctxMenu = document.getElementById('canvasContextMenu');
        if (ctxMenu && ctxMenu.style.display !== 'none') {
          ctxMenu.style.display = 'none';
        }
      }
    });

    // File Menu Actions
    document.getElementById('menuNewProject')?.addEventListener('click', () => {
      this.openNewProjectDialog();
    });
    document.getElementById('menuOpenProject')?.addEventListener('click', () => this.openProjectPicker());
    document.getElementById('menuImportDesign')?.addEventListener('click', () => this.openImportModal());
    document.getElementById('menuSaveProject')?.addEventListener('click', () => this.saveProject());
    document.getElementById('menuVersionHistory')?.addEventListener('click', () => this.openVersionHistory());
    document.getElementById('menuExportReact')?.addEventListener('click', () => this.openExportModal());
    document.getElementById('menuExportSvg')?.addEventListener('click', () => this.exportSelectedAsSvg());
    document.getElementById('menuExportPng')?.addEventListener('click', () => this.exportSelectedAsPng());

    // Edit Menu Actions
    document.getElementById('menuUndo')?.addEventListener('click', () => this.undo());
    document.getElementById('menuRedo')?.addEventListener('click', () => this.redo());
    document.getElementById('menuCut')?.addEventListener('click', () => this.cutSelected());
    document.getElementById('menuCopy')?.addEventListener('click', () => this.copySelected());
    document.getElementById('menuPaste')?.addEventListener('click', () => this.paste());
    document.getElementById('menuDuplicate')?.addEventListener('click', () => this.duplicateSelected());
    document.getElementById('menuDelete')?.addEventListener('click', () => this.deleteSelected());
    document.getElementById('menuSelectAll')?.addEventListener('click', () => this.selectAll());
    document.getElementById('menuBulkRename')?.addEventListener('click', () => this.openBulkRenameModal());
    document.getElementById('menuMissingFonts')?.addEventListener('click', () => this.openMissingFontsModal());

    // View Menu Actions
    document.getElementById('menuZoomIn')?.addEventListener('click', () => this.zoomIn());
    document.getElementById('menuZoomOut')?.addEventListener('click', () => this.zoomOut());
    document.getElementById('menuZoomFit')?.addEventListener('click', () => this.zoomToFit());
    document.getElementById('menuZoom100')?.addEventListener('click', () => this.zoom100());
    document.getElementById('menuToggleGrid')?.addEventListener('click', () => {
      this.showGrid = !this.showGrid;
      this.renderer.render();
    });
    document.getElementById('menuToggleRulers')?.addEventListener('click', () => {
      this.showRulers = !this.showRulers;
      const rh = document.getElementById('canvasRulerH');
      const rv = document.getElementById('canvasRulerV');
      if (rh) rh.style.display = this.showRulers ? 'block' : 'none';
      if (rv) rv.style.display = this.showRulers ? 'block' : 'none';
    });
    document.getElementById('menuOutlineView')?.addEventListener('click', () => this.toggleOutlineView());
    document.getElementById('menuPixelGrid')?.addEventListener('click', () => this.togglePixelGrid());
    document.getElementById('menuToggleLayoutGrids')?.addEventListener('click', () => this.toggleLayoutGrids());

    // Object Menu Actions
    document.getElementById('menuGroup')?.addEventListener('click', () => this.groupSelected());
    document.getElementById('menuUngroup')?.addEventListener('click', () => this.ungroupSelected());
    document.getElementById('menuBooleanUnion')?.addEventListener('click', () => this.booleanSelected('union'));
    document.getElementById('menuBooleanSubtract')?.addEventListener('click', () => this.booleanSelected('subtract'));
    document.getElementById('menuBooleanIntersect')?.addEventListener('click', () => this.booleanSelected('intersect'));
    document.getElementById('menuBooleanExclude')?.addEventListener('click', () => this.booleanSelected('exclude'));
    document.getElementById('menuBringForward')?.addEventListener('click', () => this.reorderSelected('up'));
    document.getElementById('menuSendBackward')?.addEventListener('click', () => this.reorderSelected('down'));
    document.getElementById('menuBringToFront')?.addEventListener('click', () => this.reorderSelected('top'));
    document.getElementById('menuSendToBack')?.addEventListener('click', () => this.reorderSelected('bottom'));

    // Arrange Menu Actions
    document.getElementById('menuAlignLeft')?.addEventListener('click', () => this.alignSelected('left'));
    document.getElementById('menuAlignCenter')?.addEventListener('click', () => this.alignSelected('center'));
    document.getElementById('menuAlignRight')?.addEventListener('click', () => this.alignSelected('right'));
    document.getElementById('menuAlignTop')?.addEventListener('click', () => this.alignSelected('top'));
    document.getElementById('menuAlignMiddle')?.addEventListener('click', () => this.alignSelected('middle'));
    document.getElementById('menuAlignBottom')?.addEventListener('click', () => this.alignSelected('bottom'));
    document.getElementById('menuDistributeH')?.addEventListener('click', () => this.distributeSelected('horizontal'));
    document.getElementById('menuDistributeV')?.addEventListener('click', () => this.distributeSelected('vertical'));

    // Components Menu Actions
    document.getElementById('menuCreateComponent')?.addEventListener('click', () => this.createComponentFromSelection());
    document.getElementById('menuDetachInstance')?.addEventListener('click', () => this.detachSelected());
    document.getElementById('menuResetOverrides')?.addEventListener('click', () => this.resetSelectedOverrides());
    document.getElementById('menuAddAutoLayout')?.addEventListener('click', () => this.addAutoLayoutToSelected());
    document.getElementById('menuRemoveAutoLayout')?.addEventListener('click', () => this.removeAutoLayoutFromSelected());

    // MCP Actions & Hub
    document.getElementById('menuOpenMcpHub')?.addEventListener('click', () => this.openMcpHub());
    document.getElementById('menuMcpTools')?.addEventListener('click', () => {
      this.openMcpHub();
      this.mcpHub.renderSection('tools');
    });
    document.getElementById('menuMcpPermissions')?.addEventListener('click', () => {
      this.openMcpHub();
      this.mcpHub.renderSection('permissions');
    });
    document.getElementById('menuMcpWorkflow')?.addEventListener('click', () => {
      this.openMcpHub();
      this.mcpHub.renderSection('workflows');
    });

    // Help & Learn Menu Actions
    document.getElementById('menuOpenLearn')?.addEventListener('click', () => this.openLearnCenter());
    document.getElementById('menuStartTour')?.addEventListener('click', () => this.startGuidedTour());
    document.getElementById('btnToggleTheme')?.addEventListener('click', () => this.toggleTheme());
    document.getElementById('btnTopShare')?.addEventListener('click', () => this.openShareModal());
    // A share link (#project=…&token=…) joins that file's session; otherwise the open file's.
    this.collabClient?.connect(sharedSessionFromHash(window.location.hash)?.project || this.doc.id || 'fintech-experience');
    document.getElementById('menuShortcuts')?.addEventListener('click', () => this.showShortcutModal());
    document.getElementById('menuAudit')?.addEventListener('click', () => {
      this.switchToAiTab();
      this.handleAuditDesign();
    });

    // Context Menu Buttons
    const hideCtxMenu = () => {
      const ctxMenu = document.getElementById('canvasContextMenu');
      if (ctxMenu) ctxMenu.style.display = 'none';
    };

    document.getElementById('ctxCut')?.addEventListener('click', () => { hideCtxMenu(); this.cutSelected(); });
    document.getElementById('ctxCopy')?.addEventListener('click', () => { hideCtxMenu(); this.copySelected(); });
    document.getElementById('ctxPaste')?.addEventListener('click', () => { hideCtxMenu(); this.paste(); });
    document.getElementById('ctxPasteHere')?.addEventListener('click', () => { hideCtxMenu(); this.paste(this.lastContextMenuCoords); });
    document.getElementById('ctxDuplicate')?.addEventListener('click', () => { hideCtxMenu(); this.duplicateSelected(); });
    document.getElementById('ctxDelete')?.addEventListener('click', () => { hideCtxMenu(); this.deleteSelected(); });
    document.getElementById('ctxRename')?.addEventListener('click', () => { hideCtxMenu(); this.openBulkRenameModal(); });
    document.getElementById('ctxLock')?.addEventListener('click', () => {
      hideCtxMenu();
      const sel = this.engine.getSelection();
      for (const id of sel) this.engine.toggleLock(id);
      this.renderer.render();
      this.updateInspector();
      this.updateLayersTree();
    });
    document.getElementById('ctxHide')?.addEventListener('click', () => {
      hideCtxMenu();
      const sel = this.engine.getSelection();
      for (const id of sel) this.engine.toggleVisibility(id);
      this.renderer.render();
      this.updateInspector();
      this.updateLayersTree();
    });
    document.getElementById('ctxGroup')?.addEventListener('click', () => { hideCtxMenu(); this.groupSelected(); });
    document.getElementById('ctxUngroup')?.addEventListener('click', () => { hideCtxMenu(); this.ungroupSelected(); });
    document.getElementById('ctxAddAutoLayout')?.addEventListener('click', () => { hideCtxMenu(); this.addAutoLayoutToSelected(); });
    document.getElementById('ctxCreateComponent')?.addEventListener('click', () => { hideCtxMenu(); this.createComponentFromSelection(); });
    document.getElementById('ctxBringToFront')?.addEventListener('click', () => { hideCtxMenu(); this.reorderSelected('top'); });
    document.getElementById('ctxSendToBack')?.addEventListener('click', () => { hideCtxMenu(); this.reorderSelected('bottom'); });
    document.getElementById('ctxBooleanUnion')?.addEventListener('click', () => { hideCtxMenu(); this.booleanSelected('union'); });
    document.getElementById('ctxBooleanSubtract')?.addEventListener('click', () => { hideCtxMenu(); this.booleanSelected('subtract'); });
    document.getElementById('ctxBooleanIntersect')?.addEventListener('click', () => { hideCtxMenu(); this.booleanSelected('intersect'); });
    document.getElementById('ctxBooleanExclude')?.addEventListener('click', () => { hideCtxMenu(); this.booleanSelected('exclude'); });
    document.getElementById('ctxFlatten')?.addEventListener('click', () => { hideCtxMenu(); this.flattenSelected(); });
    document.getElementById('ctxSelectAll')?.addEventListener('click', () => { hideCtxMenu(); this.selectAll(); });
    document.getElementById('ctxZoomFit')?.addEventListener('click', () => { hideCtxMenu(); this.zoomToFit(); });
    document.getElementById('ctxExportPng')?.addEventListener('click', () => { hideCtxMenu(); this.exportSelectedAsPng(); });
    document.getElementById('ctxExportSvg')?.addEventListener('click', () => { hideCtxMenu(); this.exportSelectedAsSvg(); });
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
        keyStatus.style.color = st.kind === 'missing' ? 'var(--accent-rose, #f87171)' : st.kind === 'browser' ? '#f5c36b' : 'var(--accent-green, #34d399)';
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

    // Learn which providers have keys in .env.local, then refresh the switcher.
    service.loadServerDefaults().then(() => this.syncAiPanelProvider());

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
          if (!provider?.testConnection) throw new Error('Pick one provider to test, and add its API key.');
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
        if (btn.dataset.muiComponent) {
          const muiComp = btn.dataset.muiComponent;
          const coords = this.getCanvasCenter();
          insertMuiComponentToCanvas(this, muiComp, coords);
          return;
        }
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
            this.storage.autosave(this.doc);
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

  getFrameDevicePresets() {
    return [
      {
        category: 'Phone',
        items: [
          { id: 'iphone16_pro', name: 'iPhone 16 Pro', width: 393, height: 852 },
          { id: 'iphone16_promax', name: 'iPhone 16 Pro Max', width: 440, height: 956 },
          { id: 'pixel9', name: 'Google Pixel 9', width: 412, height: 923 },
          { id: 'android_compact', name: 'Android Compact', width: 360, height: 800 }
        ]
      },
      {
        category: 'Tablet',
        items: [
          { id: 'ipad_pro_11', name: 'iPad Pro 11"', width: 834, height: 1194 },
          { id: 'ipad_mini', name: 'iPad Mini', width: 744, height: 1133 }
        ]
      },
      {
        category: 'Desktop & Web',
        items: [
          { id: 'macbook_air_13', name: 'MacBook Air 13"', width: 1280, height: 832 },
          { id: 'desktop_hd', name: 'Desktop HD', width: 1440, height: 900 },
          { id: 'desktop_1080', name: 'Desktop 1080p', width: 1920, height: 1080 }
        ]
      }
    ];
  }

  createDeviceFrameOnArtboard(name, width, height) {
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
      name: `${name} (${width}×${height})`,
      transform: { x: Math.round(nextX), y: Math.round(nextY), width: Math.max(50, Number(width) || 360), height: Math.max(50, Number(height) || 240) },
      style: { fills: [{ type: 'solid', color: '#0f172a', opacity: 1 }], cornerRadius: width <= 450 ? 32 : 12 }
    });
    this.engine.addNode(frame, null, `Create ${name} Frame`);
    this.engine.setSelection([frame.id]);
    this.hideFrameDevicePicker();
    this.setTool('select');
    this.renderer.render();
    this.updateInspector();
    this.storage.autosave(this.doc);
    this.showToast(`Created ${name} (${width}×${height}) frame`, 'success', 1800);
    return frame;
  }

  hideFrameDevicePicker() {
    document.getElementById('frameDevicePickerPopover')?.remove();
  }

  showFrameDevicePicker() {
    this.hideFrameDevicePicker();
    const picker = document.createElement('div');
    picker.id = 'frameDevicePickerPopover';
    picker.className = 'frame-device-picker';

    const groups = this.getFrameDevicePresets();
    picker.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <span style="font-size:12px; font-weight:700; color:var(--text-main);">Create Device Frame</span>
        <button id="btnCloseFramePicker" class="btn-icon-xs" style="color:var(--text-muted);" title="Close">×</button>
      </div>
      <div style="font-size:10px; color:var(--text-muted); margin-bottom:6px;">
        Choose a device-ready frame or draw/configure a custom frame below.
      </div>
      ${groups.map(g => `
        <div class="frame-device-group-title">${g.category}</div>
        ${g.items.map(item => `
          <button class="frame-device-btn" data-name="${this.escapeAttr(item.name)}" data-w="${item.width}" data-h="${item.height}">
            <span>${this.escapeHtml(item.name)}</span>
            <span class="frame-device-dims">${item.width} × ${item.height}</span>
          </button>
        `).join('')}
      `).join('')}
      <div class="frame-device-group-title">Custom Frame</div>
      <div style="padding:8px; border:1px dashed rgba(56,189,248,0.4); border-radius:8px; background:rgba(56,189,248,0.06);">
        <div style="display:flex; gap:6px; margin-bottom:6px;">
          <input id="inpCustomFrameW" type="number" value="360" min="50" max="8000" placeholder="W" style="flex:1; font-size:11px; background:var(--surface-input); color:var(--text-main); border:1px solid #334155; border-radius:4px; padding:4px 6px;" />
          <span style="color:var(--text-muted); align-self:center;">×</span>
          <input id="inpCustomFrameH" type="number" value="640" min="50" max="8000" placeholder="H" style="flex:1; font-size:11px; background:var(--surface-input); color:var(--text-main); border:1px solid #334155; border-radius:4px; padding:4px 6px;" />
        </div>
        <button id="btnCreateCustomFrame" class="btn-primary" style="width:100%; font-size:11px; padding:5px;">+ Create Custom Frame</button>
        <div style="font-size:10px; color:var(--text-muted); text-align:center; margin-top:4px;">Or click & drag anywhere on canvas</div>
      </div>
    `;

    document.body.appendChild(picker);
    // Docked over the right inspector, as Figma lists frame presets there,
    // so the canvas stays free to draw on.
    const inspector = document.getElementById('rightSidebar');
    const dock = inspector?.getBoundingClientRect();
    if (dock && dock.width > 0) {
      picker.classList.add('is-docked');
      picker.style.top = `${dock.top}px`;
      picker.style.left = `${dock.left}px`;
      picker.style.width = `${dock.width}px`;
      picker.style.height = `${dock.height}px`;
    }
    picker.setAttribute('role', 'dialog');
    picker.setAttribute('aria-label', 'Frame presets');

    document.getElementById('btnCloseFramePicker')?.addEventListener('click', () => {
      this.hideFrameDevicePicker();
    });

    picker.querySelectorAll('.frame-device-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.createDeviceFrameOnArtboard(btn.dataset.name, Number(btn.dataset.w), Number(btn.dataset.h));
      });
    });

    document.getElementById('btnCreateCustomFrame')?.addEventListener('click', () => {
      const w = Number(document.getElementById('inpCustomFrameW')?.value) || 360;
      const h = Number(document.getElementById('inpCustomFrameH')?.value) || 640;
      this.createDeviceFrameOnArtboard('Custom Frame', w, h);
    });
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
        const input = document.getElementById('propPageBg');
        if (input) input.value = color;
        targetElement.style.background = color;
        this.renderer.render();
        this.refreshOpenPrototypePreview();
      },
      onChange: color => {
        committedColor = this.normalizeHexColor(color, committedColor);
        page.background = committedColor;
        const input = document.getElementById('propPageBg');
        if (input) input.value = committedColor;
        targetElement.style.background = committedColor;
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
    mountLucideIcons(host);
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

  // --- Numeric Label Scrubbing ---
  makeScrubbable(element, onScrub, step = 1) {
    if (!element) return;
    element.classList.add('scrubbable');
    let startX = 0;
    let isDragging = false;

    const onMouseDown = (e) => {
      isDragging = true;
      startX = e.clientX;
      document.body.style.cursor = 'ew-resize';
      const onMouseMove = (moveEvent) => {
        if (!isDragging) return;
        const delta = moveEvent.clientX - startX;
        startX = moveEvent.clientX;
        const multiplier = moveEvent.shiftKey ? 10 : 1;
        onScrub(delta * step * multiplier);
      };
      const onMouseUp = () => {
        if (isDragging) {
          isDragging = false;
          document.body.style.cursor = 'default';
          window.removeEventListener('mousemove', onMouseMove);
          window.removeEventListener('mouseup', onMouseUp);
        }
      };
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
      e.preventDefault();
    };

    element.addEventListener('mousedown', onMouseDown);
  }

  // Extract all distinct colors from selection for Selection Colors section
  extractSelectionColors(selectedIds, page) {
    return collectSelectionColors(page, selectedIds, this.dsRegistry.getAllTokens());
  }

  // --- Contextual Figma-Identical Design Tab Inspector (Section 4.1 & Appendix A2.2) ---
  /** Inspector: component status (main / instance / variants) and constraints. */
  renderComponentSection(page, node, selectedIds) {
    const esc = v => this.escapeAttr(String(v ?? ''));
    const parts = [];
    const mains = selectedIds.map(id => page.nodes[id]).filter(n => n?.isMainComponent);
    if (selectedIds.length > 1 && mains.length === selectedIds.length) {
      parts.push(`<div class="section-group"><div class="section-title"><span>Components</span></div>
        <button class="btn-inspector-action" id="btnCombineVariants" style="width: 100%;">Combine as variants</button></div>`);
    } else if (selectedIds.length === 1 && node.isMainComponent) {
      parts.push(`<div class="section-group" aria-label="Main component">
        <div class="section-title"><span><span data-icon="Component" data-icon-size="13"></span> Main component</span></div>
        ${node.variantName ? `<div class="props-row"><label class="prop-field" style="flex: 1;"><span class="prop-label">Variant</span>
          <input class="prop-input" id="propVariantName" value="${esc(node.variantName)}" aria-label="Variant name"></label></div>` : ''}
        <button class="btn-inspector-action" id="btnCreateInstance" style="width: 100%;">Create instance</button></div>`);
    } else if (selectedIds.length === 1 && (node.mainNodeId || node.type === 'instance')) {
      const root = owningInstance(page, node) || node;
      const mainId = root.mainNodeId;
      let mainName = 'component';
      for (const pg of this.doc.pages) if (pg.nodes[mainId]) mainName = pg.nodes[mainId].name;
      const variants = mainId ? variantOptions(this.doc, mainId) : [];
      parts.push(`<div class="section-group" aria-label="Instance">
        <div class="section-title"><span><span data-icon="Component" data-icon-size="13"></span> Instance</span></div>
        <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 8px;">${mainId ? `Of <strong>${esc(mainName)}</strong>` : 'Legacy instance (not linked to a main component)'}</div>
        ${variants.length > 1 ? `<div class="props-row"><label class="prop-field" style="flex: 1;"><span class="prop-label">Variant</span>
          <select class="prop-input" id="propSwapVariant" aria-label="Variant">${variants.map(v => `<option value="${v.id}" ${v.id === mainId ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label></div>` : ''}
        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
          ${mainId ? '<button class="btn-inspector-action" id="btnGoToMain">Go to main</button><button class="btn-inspector-action" id="btnResetInstance">Reset overrides</button>' : ''}
          <button class="btn-inspector-action" id="btnDetachInstance">Detach instance</button>
        </div></div>`);
    }
    const parent = node.parentId ? page.nodes[node.parentId] : null;
    if (selectedIds.length === 1 && usesConstraints(parent)) {
      const c = node.constraints || {};
      const opts = (list, cur) => list.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('');
      parts.push(`<div class="section-group" aria-label="Constraints">
        <div class="section-title"><span>Constraints</span></div>
        <div class="props-row">
          <label class="prop-field"><span class="prop-label" aria-hidden="true">↔</span><select class="prop-input" id="propConstraintH" aria-label="Horizontal constraint">${opts(H_CONSTRAINTS, c.horizontal || 'left')}</select></label>
          <label class="prop-field"><span class="prop-label" aria-hidden="true">↕</span><select class="prop-input" id="propConstraintV" aria-label="Vertical constraint">${opts(V_CONSTRAINTS, c.vertical || 'top')}</select></label>
        </div></div>`);
    }
    return parts.join('');
  }

  bindComponentSection(page, node, selectedIds) {
    const on = (id, ev, fn) => document.getElementById(id)?.addEventListener(ev, fn);
    const done = () => { this.updateInspector(); this.updateLayersTree(); this.renderer.render(); };
    on('btnCombineVariants', 'click', () => {
      const setId = this.engine.transact('Combine as Variants', () => combineAsVariants(this.doc, page, selectedIds, createNode));
      if (setId) this.engine.setSelection([setId]);
      done();
    });
    on('btnCreateInstance', 'click', () => { this.engine.duplicateNodes([node.id], { offset: 40 }); done(); });
    on('propVariantName', 'change', e => this.engine.updateNode(node.id, { variantName: e.target.value.trim() || node.name }, 'Rename Variant'));
    const root = owningInstance(page, node) || node;
    on('propSwapVariant', 'change', e => { this.engine.transact('Swap Variant', () => swapInstance(this.doc, page, root.id, e.target.value)); done(); });
    on('btnResetInstance', 'click', () => { this.engine.resetOverrides(root.id); done(); });
    on('btnDetachInstance', 'click', () => { this.engine.detachInstance(root.id); done(); });
    on('btnGoToMain', 'click', () => this.goToMainComponent(root.mainNodeId));
    on('propConstraintH', 'change', e => this.engine.updateNode(node.id, { constraints: { horizontal: e.target.value } }, 'Change Constraint'));
    on('propConstraintV', 'change', e => this.engine.updateNode(node.id, { constraints: { vertical: e.target.value } }, 'Change Constraint'));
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
    const badge = document.getElementById('selectionCountBadge');
    const title = document.getElementById('inspectorSelectionTitle');
    const summaryEl = document.getElementById('statusSelectionSummary');
    if (!container) return;

    if (badge) badge.textContent = `${selectedIds.length} selected`;

    // Update Status Bar Selection Summary (Section 3.1 & 3.2)
    if (summaryEl) {
      if (selectedIds.length === 0) {
        summaryEl.textContent = 'Selected: None • Canvas';
      } else if (selectedIds.length === 1) {
        const node = this.engine.getNode(selectedIds[0]);
        summaryEl.textContent = `Selected: ${node?.type || 'node'} "${node?.name || 'Unnamed'}" (${Math.round(node?.transform?.width || 0)} × ${Math.round(node?.transform?.height || 0)})`;
      } else {
        summaryEl.textContent = `Selected: ${selectedIds.length} objects`;
      }
    }

    // 1. When Nothing is Selected: Canvas & Page Settings
    if (selectedIds.length === 0) {
      if (title) title.textContent = 'Page Canvas';
      const page = this.engine.getActivePage();
      const tokens = this.linter.getAllTokens();

      container.innerHTML = `
        <!-- Canvas Background & Layout Grid Settings -->
        <div class="section-group">
          <div class="section-title">Canvas Settings</div>
          <div class="props-row">
            <button type="button" class="color-swatch-box" id="swatchPageBackground"
              style="background: ${page.background || '#090d16'};" title="Choose canvas background color"
              aria-label="Choose canvas background color"></button>
            <div class="prop-field">
              <span class="prop-label">Background</span>
              <input type="text" class="prop-input" id="propPageBg" value="${page.background || '#090d16'}">
            </div>
          </div>
          <div class="props-row" style="margin-top: 10px;">
            <label style="display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--text-muted); cursor: pointer;">
              <input type="checkbox" id="chkShowLayoutGrid" ${this.renderer.showLayoutGrid ? 'checked' : ''}>
              <span>Show 12-Column Layout Grid Overlay</span>
            </label>
          </div>
        </div>

        <!-- Responsive Breakpoint Switcher Section -->
        <div class="section-group">
          <div class="section-title">Responsive Artboards</div>
          <div style="display: flex; gap: 6px;">
            <button class="btn-inspector-action" id="btnInspBpDesktop" style="font-size: 11px;"><span data-icon="Monitor"></span> Desktop (1440)</button>
            <button class="btn-inspector-action" id="btnInspBpTablet" style="font-size: 11px;"><span data-icon="Tablet"></span> Tablet (768)</button>
            <button class="btn-inspector-action" id="btnInspBpMobile" style="font-size: 11px;"><span data-icon="Tablet"></span> Mobile (375)</button>
          </div>
        </div>

        <!-- Document Local Variables & Design Tokens Summary -->
        <div class="section-group">
          <div class="section-title">
            <span>Design Tokens (${tokens.length})</span>
            <button class="btn-icon-xs" id="btnInspAddToken" title="Add token">+</button>
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px;">
            ${tokens.slice(0, 10).map(t => `
              <span class="token-chip-badge" title="${t.name}: ${t.value}">
                ${t.type === 'color' ? `<span style="width: 8px; height: 8px; border-radius: 50%; background: ${t.value}; display: inline-block;"></span>` : ''}
                ${t.name}
              </span>
            `).join('')}
          </div>
        </div>

        <div class="empty-inspector-note">
          <p>Select any layer on canvas to inspect alignment, auto layout, typography, fills, strokes, and effects.</p>
        </div>
      `;

      document.getElementById('propPageBg')?.addEventListener('change', (e) => {
        const color = this.normalizeHexColor(e.target.value, page.background || '#090d16');
        page.background = color;
        e.target.value = color;
        const swatch = document.getElementById('swatchPageBackground');
        if (swatch) swatch.style.background = color;
        this.renderer.render();
        this.storage.scheduleAutosave(this.doc);
      });
      document.getElementById('swatchPageBackground')?.addEventListener('click', (e) => {
        this.openPageColorPicker(e.currentTarget, page);
      });

      document.getElementById('chkShowLayoutGrid')?.addEventListener('change', (e) => {
        this.renderer.showLayoutGrid = e.target.checked;
        this.renderer.render();
      });

      document.getElementById('btnInspBpDesktop')?.addEventListener('click', () => this.switchBreakpoint('desktop'));
      document.getElementById('btnInspBpTablet')?.addEventListener('click', () => this.switchBreakpoint('tablet'));
      document.getElementById('btnInspBpMobile')?.addEventListener('click', () => this.switchBreakpoint('mobile'));
      document.getElementById('btnInspAddToken')?.addEventListener('click', async () => {
        const val = await this.showPromptModal({
          title: 'Add Color Token',
          subtitle: 'Enter color hex value or select a preset swatch:',
          defaultValue: '#6366F1',
          presets: ['#6366F1', '#4F46E5', '#38BDF8', '#10B981', '#F59E0B', '#EF4444', '#FFFFFF', '#0F172A'],
          icon: 'Palette',
          confirmText: 'Add Token'
        });
        if (val) {
          this.engine.doc.tokens[0].tokens.push({
            id: `token_${Date.now()}`,
            name: `Custom / ${val}`,
            type: 'color',
            value: val
          });
          this.updateInspector();
          this.showToast(`Token for ${val} added`, 'success');
        }
      });
      return;
    }

    const page = this.engine.getActivePage();
    const node = this.engine.getNode(selectedIds[0]);
    if (!node) return;
    if (title) title.textContent = selectedIds.length === 1 ? node.name : `${selectedIds.length} layers selected`;

    const t = node.transform || { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    const l = node.layout || { mode: 'none', gap: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0, alignItems: 'start', justifyContent: 'flex-start', sizingHorizontal: 'fixed', sizingVertical: 'fixed' };
    const s = node.style || {};
    const radius = s.cornerRadius !== undefined ? s.cornerRadius : 0;
    const isQuadRadius = typeof radius === 'object' && radius !== null;
    const radTL = isQuadRadius ? (radius.topLeft || 0) : radius;
    const radTR = isQuadRadius ? (radius.topRight || 0) : radius;
    const radBR = isQuadRadius ? (radius.bottomRight || 0) : radius;
    const radBL = isQuadRadius ? (radius.bottomLeft || 0) : radius;
    const px = t.pivot?.x !== undefined ? t.pivot.x : 0.5;
    const py = t.pivot?.y !== undefined ? t.pivot.y : 0.5;

    const fills = s.fills || [];
    const strokes = s.strokes && s.strokes.length > 0 ? s.strokes : [];
    const shadows = s.shadows && s.shadows.length > 0 ? s.shadows : [];
    const isText = node.type === 'text';
    const isImage = node.type === 'image';
    const hasAutoLayout = l.mode && l.mode !== 'none';
    const selectionColors = this.extractSelectionColors(selectedIds, page);

    container.innerHTML = `
      <!-- 1. Top Alignment & Distribution Bar (Figma Inspector Header) -->
      <div class="inspector-align-bar">
        <button class="btn-align-tool" id="inspAlignLeft" title="Align Left (⌥A)">⇤</button>
        <button class="btn-align-tool" id="inspAlignHCenter" title="Align Horizontal Centers (⌥H)"><span data-icon="ArrowLeftRight"></span></button>
        <button class="btn-align-tool" id="inspAlignRight" title="Align Right (⌥D)">⇥</button>
        <button class="btn-align-tool" id="inspAlignTop" title="Align Top (⌥W)"><span data-icon="ArrowUp"></span></button>
        <button class="btn-align-tool" id="inspAlignVCenter" title="Align Vertical Centers (⌥V)"><span data-icon="ArrowUpDown"></span></button>
        <button class="btn-align-tool" id="inspAlignBottom" title="Align Bottom (⌥S)"><span data-icon="ArrowDown"></span></button>
        <div class="shelf-divider" style="height: 14px;"></div>
        <button class="btn-align-tool" id="inspDistH" title="Distribute Horizontal Spacing"><span data-icon="ArrowLeftRight"></span></button>
        <button class="btn-align-tool" id="inspDistV" title="Distribute Vertical Spacing"><span data-icon="ArrowUpDown"></span></button>
      </div>

      ${selectedIds.length >= 2 ? `
      <!-- Boolean Operations (2+ shapes selected) -->
      <div class="section-group" style="padding-bottom: 8px;">
        <div class="section-title">Boolean Operations</div>
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; margin-top: 6px;">
          <button class="btn-inspector-action" id="btnInspBoolUnion" title="Union Selection (⌥⌘U)" style="font-size: 11px; padding: 4px 2px;"><span data-icon="Layers" data-icon-size="13"></span> Union</button>
          <button class="btn-inspector-action" id="btnInspBoolSubtract" title="Subtract Selection (⌥⌘S)" style="font-size: 11px; padding: 4px 2px;"><span data-icon="Minus" data-icon-size="13"></span> Subtract</button>
          <button class="btn-inspector-action" id="btnInspBoolIntersect" title="Intersect Selection (⌥⌘I)" style="font-size: 11px; padding: 4px 2px;"><span data-icon="Circle" data-icon-size="13"></span> Intersect</button>
          <button class="btn-inspector-action" id="btnInspBoolExclude" title="Exclude Selection (⌥⌘X)" style="font-size: 11px; padding: 4px 2px;"><span data-icon="X" data-icon-size="13"></span> Exclude</button>
        </div>
      </div>` : ''}

      ${selectedIds.length === 1 && node.type === 'boolean_group' ? `
      <!-- Boolean Group Operation Mode -->
      <div class="section-group" style="padding-bottom: 8px;">
        <div class="section-title">Boolean Operation</div>
        <div class="props-row">
          <div class="prop-field" style="flex: 1;">
            <select class="prop-input" id="propBooleanGroupOp">
              <option value="union" ${node.booleanOperation === 'union' ? 'selected' : ''}>Union Selection</option>
              <option value="subtract" ${node.booleanOperation === 'subtract' ? 'selected' : ''}>Subtract Selection</option>
              <option value="intersect" ${node.booleanOperation === 'intersect' ? 'selected' : ''}>Intersect Selection</option>
              <option value="exclude" ${node.booleanOperation === 'exclude' ? 'selected' : ''}>Exclude Selection</option>
            </select>
          </div>
        </div>
        <button class="btn-inspector-action" id="btnInspFlatten" style="margin-top: 6px; width: 100%; font-size: 11px;" title="Flatten into single vector (⌘E)">Flatten Selection (⌘E)</button>
      </div>` : ''}

      ${this.renderComponentSection(page, node, selectedIds)}

      <!-- 2. Transform Section & Explicit Variable Extraction (Section 11) -->
      <div class="section-group">
        <div class="section-title">
          <span>Transform</span>
          <span style="font-size: 10px; color: var(--brand-accent-soft); text-transform: lowercase;">${node.type}</span>
        </div>
        ${(node.type === 'instance' || node.type === 'component' || node.componentId) ? `
        <div style="display: flex; gap: 4px; margin-bottom: 8px;">
          <button class="btn-inspector-action" id="btnOpenAddVariableModal" style="font-size: 10px; padding: 4px 6px; color: var(--info-text); border: 1px solid rgba(56,189,248,0.3);" title="Add Variable to Component (Spec Part A, Section 2)">
            <span>+ Variable</span>
          </button>
          <button class="btn-inspector-action" id="btnOpenReplaceComponentModal" style="font-size: 10px; padding: 4px 6px; color: var(--purple-text); border: 1px solid rgba(192,132,252,0.3);" title="Replace Component (Spec Part A, Section 3)">
            <span>⇄ Replace</span>
          </button>
          <button class="btn-inspector-action" id="btnOpenAuditComponentModal" style="font-size: 10px; padding: 4px 6px; color: var(--status-success-text); border: 1px solid rgba(16,185,129,0.3);" title="Audit Variables & Compatibility (Spec Part A, Section 1)">
            <span>Audit</span>
          </button>
        </div>
        ` : ''}
        <div class="props-row">
          <div class="prop-field">
            <span class="prop-label scrubbable" id="lblX">X</span>
            <input type="text" class="prop-input" id="propX" value="${Math.round(t.x)}">
          </div>
          <div class="prop-field">
            <span class="prop-label scrubbable" id="lblY">Y</span>
            <input type="text" class="prop-input" id="propY" value="${Math.round(t.y)}">
          </div>
        </div>
        <div class="props-row">
          <div class="prop-field">
            <span class="prop-label scrubbable" id="lblW">W</span>
            <input type="text" class="prop-input" id="propW" value="${Math.round(t.width)}">
          </div>
          <button class="btn-aspect-ratio ${this.aspectRatioLocked ? 'locked' : ''}" id="btnLockAspectRatio" title="Constrain Proportions">
            ${this.aspectRatioLocked ? '<span data-icon="LockKeyhole"></span>' : '<span data-icon="LockOpen"></span>'}
          </button>
          <div class="prop-field">
            <span class="prop-label scrubbable" id="lblH">H</span>
            <input type="text" class="prop-input" id="propH" value="${Math.round(t.height)}">
          </div>
        </div>
        <div class="props-row">
          <div class="prop-field">
            <span class="prop-label scrubbable" id="lblRotation">∠</span>
            <input type="text" class="prop-input" id="propRotation" value="${t.rotation || 0}">
          </div>
          <div class="prop-field">
            <span class="prop-label scrubbable" id="lblRadius">Corner</span>
            <input type="text" class="prop-input" id="propRadius" value="${typeof radius === 'number' ? radius : radTL}">
          </div>
          <button class="btn-aspect-ratio ${this.showIndependentRadius ? 'locked' : ''}" id="btnToggleRadiusQuad" title="Independent Corners">
            ◲
          </button>
        </div>

        ${this.showIndependentRadius ? `
        <div class="radius-quad-inputs">
          <div class="prop-field"><span class="prop-label" style="font-size: 9px;">TL</span><input type="text" class="prop-input" id="propRadTL" value="${radTL}"></div>
          <div class="prop-field"><span class="prop-label" style="font-size: 9px;">TR</span><input type="text" class="prop-input" id="propRadTR" value="${radTR}"></div>
          <div class="prop-field"><span class="prop-label" style="font-size: 9px;">BR</span><input type="text" class="prop-input" id="propRadBR" value="${radBR}"></div>
          <div class="prop-field"><span class="prop-label" style="font-size: 9px;">BL</span><input type="text" class="prop-input" id="propRadBL" value="${radBL}"></div>
        </div>` : ''}

        <!-- 9-Point Transform Pivot / Reference Point (§8 & §32.7) -->
        <div class="props-row" style="align-items: center; justify-content: space-between; margin-top: 6px; padding: 4px 6px; background: rgba(255,255,255,0.03); border-radius: 6px;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <div class="pivot-matrix" id="pivotMatrix" title="Transform Reference Point">
              <button class="pivot-dot ${px===0&&py===0?'active':''}" data-pivot="0,0" title="Top-Left" type="button"></button>
              <button class="pivot-dot ${px===0.5&&py===0?'active':''}" data-pivot="0.5,0" title="Top-Center" type="button"></button>
              <button class="pivot-dot ${px===1&&py===0?'active':''}" data-pivot="1,0" title="Top-Right" type="button"></button>
              <button class="pivot-dot ${px===0&&py===0.5?'active':''}" data-pivot="0,0.5" title="Center-Left" type="button"></button>
              <button class="pivot-dot ${px===0.5&&py===0.5?'active':''}" data-pivot="0.5,0.5" title="Center" type="button"></button>
              <button class="pivot-dot ${px===1&&py===0.5?'active':''}" data-pivot="1,0.5" title="Center-Right" type="button"></button>
              <button class="pivot-dot ${px===0&&py===1?'active':''}" data-pivot="0,1" title="Bottom-Left" type="button"></button>
              <button class="pivot-dot ${px===0.5&&py===1?'active':''}" data-pivot="0.5,1" title="Bottom-Center" type="button"></button>
              <button class="pivot-dot ${px===1&&py===1?'active':''}" data-pivot="1,1" title="Bottom-Right" type="button"></button>
            </div>
            <div style="font-size: 11px; color: var(--text-muted);">
              Pivot: <strong style="color: var(--text-main);">${px === 0.5 && py === 0.5 ? 'Center' : `${Math.round(px*100)}%, ${Math.round(py*100)}%`}</strong>
            </div>
          </div>
          <button class="btn-inspector-action" id="btnResetPivot" style="font-size: 10px; padding: 2px 6px;" title="Reset Pivot to Center (0.5, 0.5)" type="button">Reset</button>
        </div>

        <div style="display: flex; gap: 6px; margin-top: 8px;">
          <button class="btn-inspector-action" id="btnFlipH" style="font-size: 11px; flex: 1;"><span data-icon="ArrowLeftRight"></span> Flip Horizontal</button>
          <button class="btn-inspector-action" id="btnFlipV" style="font-size: 11px; flex: 1;"><span data-icon="ArrowUpDown"></span> Flip Vertical</button>
        </div>
      </div>

      <!-- 3. Auto Layout 2.0 (Figma-Class Flexbox) -->
      <div class="section-group">
        <div class="section-title">
          <span>Auto Layout</span>
          <button class="btn-icon-xs" id="btnToggleAutoLayout" title="${hasAutoLayout ? 'Remove Auto Layout' : 'Add Auto Layout (⇧A)'}">
            ${hasAutoLayout ? '−' : '＋'}
          </button>
        </div>

        ${hasAutoLayout ? `
        <!-- Direction Segment (Vertical, Horizontal, Wrap) -->
        <div class="props-row">
          <div class="sizing-pill-selector" style="width: 100%;">
            <button class="sizing-pill-btn ${l.mode === 'stack-vertical' ? 'active' : ''}" id="btnDirVertical" title="Vertical Stack (Column)">↓ Vertical</button>
            <button class="sizing-pill-btn ${l.mode === 'stack-horizontal' ? 'active' : ''}" id="btnDirHorizontal" title="Horizontal Stack (Row)">→ Horizontal</button>
            <button class="sizing-pill-btn ${l.mode === 'wrap' ? 'active' : ''}" id="btnDirWrap" title="Wrap items">↵ Wrap</button>
          </div>
        </div>

        <!-- Sizing Rules: Horizontal & Vertical (Fixed, Hug, Fill) -->
        <div class="props-row">
          <div class="prop-field">
            <span class="prop-label">H</span>
            <select class="prop-select" id="propSizingH" style="font-size: 11px;">
              <option value="fixed" ${l.sizingHorizontal === 'fixed' ? 'selected' : ''}>Fixed width</option>
              <option value="hug" ${l.sizingHorizontal === 'hug' ? 'selected' : ''}>Hug contents</option>
              <option value="fill" ${l.sizingHorizontal === 'fill' ? 'selected' : ''}>Fill container</option>
            </select>
          </div>
          <div class="prop-field">
            <span class="prop-label">V</span>
            <select class="prop-select" id="propSizingV" style="font-size: 11px;">
              <option value="fixed" ${l.sizingVertical === 'fixed' ? 'selected' : ''}>Fixed height</option>
              <option value="hug" ${l.sizingVertical === 'hug' ? 'selected' : ''}>Hug contents</option>
              <option value="fill" ${l.sizingVertical === 'fill' ? 'selected' : ''}>Fill container</option>
            </select>
          </div>
        </div>

        <!-- Gap and 3x3 Alignment Pad Widget -->
        <div class="props-row" style="align-items: flex-start;">
          <div style="flex: 1; display: flex; flex-direction: column; gap: 8px;">
            <div class="prop-field">
              <span class="prop-label scrubbable" id="lblGap">Gap</span>
              <input type="text" class="prop-input" id="propGap" value="${l.gap || 0}">
              <button class="btn-icon-xs" id="btnAutoGap" title="Toggle Auto Space-Between" style="${l.justifyContent === 'space-between' ? 'color: var(--brand-accent-soft);' : ''}">Auto</button>
            </div>
            <div class="prop-field">
              <span class="prop-label scrubbable" id="lblPad">Padding</span>
              <input type="text" class="prop-input" id="propPaddingUniform" value="${l.paddingTop || 0}">
              <button class="btn-aspect-ratio ${this.showIndependentPadding ? 'locked' : ''}" id="btnTogglePaddingQuad" title="Independent Padding">◫</button>
            </div>
          </div>

          <!-- Figma 3x3 Alignment Pad -->
          <div class="align-pad-grid" id="alignPadGrid" title="Click to set Auto-Layout alignment">
            <button class="align-pad-cell ${l.alignItems === 'start' && l.justifyContent === 'flex-start' ? 'active' : ''}" data-align="start" data-justify="flex-start"><span class="dot"></span></button>
            <button class="align-pad-cell ${l.alignItems === 'start' && l.justifyContent === 'center' ? 'active' : ''}" data-align="start" data-justify="center"><span class="dot"></span></button>
            <button class="align-pad-cell ${l.alignItems === 'start' && l.justifyContent === 'flex-end' ? 'active' : ''}" data-align="start" data-justify="flex-end"><span class="dot"></span></button>
            <button class="align-pad-cell ${l.alignItems === 'center' && l.justifyContent === 'flex-start' ? 'active' : ''}" data-align="center" data-justify="flex-start"><span class="dot"></span></button>
            <button class="align-pad-cell ${l.alignItems === 'center' && l.justifyContent === 'center' ? 'active' : ''}" data-align="center" data-justify="center"><span class="dot"></span></button>
            <button class="align-pad-cell ${l.alignItems === 'center' && l.justifyContent === 'flex-end' ? 'active' : ''}" data-align="center" data-justify="flex-end"><span class="dot"></span></button>
            <button class="align-pad-cell ${l.alignItems === 'end' && l.justifyContent === 'flex-start' ? 'active' : ''}" data-align="end" data-justify="flex-start"><span class="dot"></span></button>
            <button class="align-pad-cell ${l.alignItems === 'end' && l.justifyContent === 'center' ? 'active' : ''}" data-align="end" data-justify="center"><span class="dot"></span></button>
            <button class="align-pad-cell ${l.alignItems === 'end' && l.justifyContent === 'flex-end' ? 'active' : ''}" data-align="end" data-justify="flex-end"><span class="dot"></span></button>
          </div>
        </div>

        ${this.showIndependentPadding ? `
        <div class="radius-quad-inputs">
          <div class="prop-field"><span class="prop-label" style="font-size: 9px;">T</span><input type="text" class="prop-input" id="propPadTop" value="${l.paddingTop || 0}"></div>
          <div class="prop-field"><span class="prop-label" style="font-size: 9px;">R</span><input type="text" class="prop-input" id="propPadRight" value="${l.paddingRight || 0}"></div>
          <div class="prop-field"><span class="prop-label" style="font-size: 9px;">B</span><input type="text" class="prop-input" id="propPadBottom" value="${l.paddingBottom || 0}"></div>
          <div class="prop-field"><span class="prop-label" style="font-size: 9px;">L</span><input type="text" class="prop-input" id="propPadLeft" value="${l.paddingLeft || 0}"></div>
        </div>` : ''}

        <div class="props-row" style="margin-top: 8px;">
          <label style="display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--text-muted); cursor: pointer;">
            <input type="checkbox" id="propClipContent" ${node.clipContent !== false ? 'checked' : ''}>
            <span>Clip content</span>
          </label>
        </div>` : `
        <button class="btn-inspector-action" id="btnInspAddAutoLayoutPrompt" style="font-size: 11px;">＋ Add Auto Layout (⇧A)</button>
        `}
      </div>

      <!-- 4. Appearance & Blending (Opacity, Blend Modes, Visibility, Lock) -->
      <div class="section-group">
        <div class="section-title">
          <span>Appearance</span>
          <div style="display: flex; gap: 6px;">
            <button class="btn-icon-xs" id="btnToggleVis" title="Toggle Visibility"><span data-icon="${node.visible !== false ? 'Eye' : 'EyeOff'}"></span></button>
            <button class="btn-icon-xs" id="btnToggleLock" title="Toggle Lock"><span data-icon="${node.locked ? 'LockKeyhole' : 'LockOpen'}"></span></button>
          </div>
        </div>
        <div class="props-row">
          <div class="prop-field">
            <span class="prop-label scrubbable" id="lblOpacity">Opacity</span>
            <input type="text" class="prop-input" id="propOpacity" value="${Math.round((node.opacity !== undefined ? node.opacity : 1) * 100)}%">
          </div>
          <div class="prop-field">
            <select class="prop-select" id="propBlendMode" style="font-size: 11px;">
              <option value="normal" ${s.blendMode === 'normal' || !s.blendMode ? 'selected' : ''}>Pass through</option>
              <option value="multiply" ${s.blendMode === 'multiply' ? 'selected' : ''}>Multiply</option>
              <option value="screen" ${s.blendMode === 'screen' ? 'selected' : ''}>Screen</option>
              <option value="overlay" ${s.blendMode === 'overlay' ? 'selected' : ''}>Overlay</option>
              <option value="darken" ${s.blendMode === 'darken' ? 'selected' : ''}>Darken</option>
              <option value="lighten" ${s.blendMode === 'lighten' ? 'selected' : ''}>Lighten</option>
              <option value="color-dodge" ${s.blendMode === 'color-dodge' ? 'selected' : ''}>Color Dodge</option>
              <option value="color-burn" ${s.blendMode === 'color-burn' ? 'selected' : ''}>Color Burn</option>
              <option value="hard-light" ${s.blendMode === 'hard-light' ? 'selected' : ''}>Hard Light</option>
              <option value="soft-light" ${s.blendMode === 'soft-light' ? 'selected' : ''}>Soft Light</option>
              <option value="difference" ${s.blendMode === 'difference' ? 'selected' : ''}>Difference</option>
            </select>
          </div>
        </div>
      </div>

      <!-- 5. Fills Section (Solid, Gradients, Video, Image, Tokens) -->
      <div class="section-group">
        <div class="section-title">
          <span>Fill (${fills.length})</span>
          <button class="btn-icon-xs" id="btnAddFill" title="Add Fill">+</button>
        </div>
        ${fills.length ? fills.map((f, idx) => {
          const fillType = f.type || 'solid';
          const isGrad = ['linear-gradient', 'gradient', 'radial-gradient', 'angular-gradient', 'conic-gradient', 'diamond-gradient'].includes(fillType);
          const firstStop = f.stops?.[0]?.color || f.color || '#334155';
          const lastStop = f.stops?.[1]?.color || '#8b5cf6';
          let swatchStyle = f.color || '#334155';
          if (fillType === 'linear-gradient' || fillType === 'gradient') {
            swatchStyle = `linear-gradient(135deg, ${firstStop}, ${lastStop})`;
          } else if (fillType === 'radial-gradient') {
            swatchStyle = `radial-gradient(circle, ${firstStop}, ${lastStop})`;
          } else if (fillType === 'angular-gradient' || fillType === 'conic-gradient') {
            swatchStyle = `conic-gradient(from 0deg, ${firstStop}, ${lastStop})`;
          } else if (fillType === 'diamond-gradient') {
            swatchStyle = `radial-gradient(circle at center, ${firstStop} 0%, ${lastStop} 70%)`;
          } else if (fillType === 'image' || fillType === 'video') {
            swatchStyle = f.url ? `url(${f.url}) center/cover` : '#334155';
          }
          const isVisible = f.visible !== false;
          const opacityPct = Math.round((f.opacity !== undefined ? f.opacity : 1) * 100);

          return `
          <div class="paint-row-card fill-paint-card" data-index="${idx}">
            <!-- Primary Row: Visibility, Swatch, Hex/Type, Opacity, More, Delete -->
            <div class="paint-primary-row">
              <button type="button" class="btn-icon-xs btn-toggle-fill-vis" data-index="${idx}" title="${isVisible ? 'Hide fill' : 'Show fill'}">
                <span data-icon="${isVisible ? 'Eye' : 'EyeOff'}" data-icon-size="12"></span>
              </button>
              <button type="button" class="color-swatch-box paint-swatch" style="background: ${swatchStyle};"
                id="swatchFill_${idx}" data-index="${idx}" title="Click to open color picker" aria-label="Choose fill color"></button>
              
              ${fillType === 'solid' ? `
                <div class="paint-val-field">
                  <input type="text" class="paint-val-input fill-hex-input" data-index="${idx}" value="${this.escapeAttr(f.color || '#334155')}" aria-label="Solid fill color" spellcheck="false">
                </div>
              ` : isGrad ? `
                <div class="paint-type-badge btn-edit-gradient" data-index="${idx}" title="Edit gradient stops">
                  <span>${fillType.replace('-gradient', '').replace('gradient', 'Linear')}</span>
                </div>
              ` : `
                <div class="paint-type-badge btn-upload-fill" data-index="${idx}" title="Click to upload/replace ${fillType}">
                  <span>${fillType === 'image' ? 'Image' : 'Video'}</span>
                  <input type="file" class="fill-media-input" data-index="${idx}" accept="${fillType}/*" style="display: none;">
                </div>
              `}

              <div class="paint-opacity-box" title="Fill opacity">
                <input type="number" class="prop-input fill-opacity-input" data-index="${idx}" min="0" max="100" value="${opacityPct}">
              </div>

              <button type="button" class="btn-icon-xs btn-toggle-fill-more" data-index="${idx}" title="More options (blend mode, reorder, duplicate)">
                <span data-icon="SlidersHorizontal" data-icon-size="12"></span>
              </button>

              <button type="button" class="btn-icon-xs btn-remove-fill" data-index="${idx}" title="Remove fill" aria-label="Remove fill">
                <span data-icon="Minus" data-icon-size="12"></span>
              </button>
            </div>

            <!-- Advanced Drawer (visible if blendMode != normal OR tokenName OR expanded) -->
            <div class="paint-sub-drawer fill-details-drawer" id="fillDrawer_${idx}" style="${(f.blendMode && f.blendMode !== 'normal') || f.tokenName ? 'display: flex;' : 'display: none;'} flex-direction: column; gap: 6px; margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(255, 255, 255, 0.06);">
              <div style="display: flex; gap: 6px; align-items: center;">
                <select class="prop-select fill-blend-select" data-index="${idx}" style="flex: 1; font-size: 11px; height: 26px;">
                  <option value="normal" ${!f.blendMode || f.blendMode === 'normal' ? 'selected' : ''}>Pass through</option>
                  <option value="multiply" ${f.blendMode === 'multiply' ? 'selected' : ''}>Multiply</option>
                  <option value="screen" ${f.blendMode === 'screen' ? 'selected' : ''}>Screen</option>
                  <option value="overlay" ${f.blendMode === 'overlay' ? 'selected' : ''}>Overlay</option>
                  <option value="darken" ${f.blendMode === 'darken' ? 'selected' : ''}>Darken</option>
                  <option value="lighten" ${f.blendMode === 'lighten' ? 'selected' : ''}>Lighten</option>
                  <option value="color-dodge" ${f.blendMode === 'color-dodge' ? 'selected' : ''}>Color Dodge</option>
                  <option value="color-burn" ${f.blendMode === 'color-burn' ? 'selected' : ''}>Color Burn</option>
                  <option value="hard-light" ${f.blendMode === 'hard-light' ? 'selected' : ''}>Hard Light</option>
                  <option value="soft-light" ${f.blendMode === 'soft-light' ? 'selected' : ''}>Soft Light</option>
                  <option value="difference" ${f.blendMode === 'difference' ? 'selected' : ''}>Difference</option>
                </select>
                <button class="btn-icon-xs btn-bind-token" data-index="${idx}" title="Bind to Theme Token / Variable"><span data-icon="Link" data-icon-size="12"></span></button>
                <button class="btn-icon-xs btn-move-fill-up" data-index="${idx}" title="Move fill up" ${idx === 0 ? 'disabled style="opacity: 0.3;"' : ''}>▲</button>
                <button class="btn-icon-xs btn-move-fill-down" data-index="${idx}" title="Move fill down" ${idx === fills.length - 1 ? 'disabled style="opacity: 0.3;"' : ''}>▼</button>
                <button class="btn-icon-xs btn-duplicate-fill" data-index="${idx}" title="Duplicate fill"><span data-icon="Copy" data-icon-size="11"></span></button>
                <select class="prop-select fill-type-select" data-index="${idx}" aria-label="Paint type" style="display: none;">
                  <option value="solid" ${fillType === 'solid' ? 'selected' : ''}>Solid</option>
                  <option value="linear-gradient" ${fillType === 'linear-gradient' || fillType === 'gradient' ? 'selected' : ''}>Linear</option>
                  <option value="radial-gradient" ${fillType === 'radial-gradient' ? 'selected' : ''}>Radial</option>
                  <option value="angular-gradient" ${fillType === 'angular-gradient' || fillType === 'conic-gradient' ? 'selected' : ''}>Angular</option>
                  <option value="diamond-gradient" ${fillType === 'diamond-gradient' ? 'selected' : ''}>Diamond</option>
                  <option value="image" ${fillType === 'image' ? 'selected' : ''}>Image</option>
                  <option value="video" ${fillType === 'video' ? 'selected' : ''}>Video</option>
                </select>
              </div>
              ${f.tokenName ? `
                <div style="display: flex; align-items: center; justify-content: space-between;">
                  <span class="token-chip-badge" title="Bound variable: ${this.escapeAttr(f.tokenName)}">${this.escapeAttr(f.tokenName)}</span>
                  <button class="btn-icon-xs btn-detach-token" data-index="${idx}" title="Detach variable">✕</button>
                </div>
              ` : ''}
              ${isGrad ? `
                <div style="display: flex; align-items: center; justify-content: space-between; font-size: 10px; color: var(--text-muted);">
                  <span>Stops: ${f.stops?.length || 2}</span>
                  <div style="display: flex; gap: 4px;">
                    <button class="btn-inspector-action btn-reverse-fill-stops" data-index="${idx}" style="font-size: 10px; padding: 2px 6px; width: auto;">Reverse ⇄</button>
                    <button class="btn-inspector-action btn-edit-gradient" data-index="${idx}" style="font-size: 10px; padding: 2px 6px; width: auto;">Edit Stops</button>
                  </div>
                </div>
              ` : ''}
            </div>
          </div>`;
        }).join('') : '<div style="font-size: 11px; color: var(--text-dim);">No fill applied</div>'}
      </div>

      <!-- 6. Strokes Section (Multi-stroke stack, Align, Per-side, Caps/Joins, Dashes) -->
      <div class="section-group">
        <div class="section-title">
          <span>Stroke (${strokes.length})</span>
          <button class="btn-icon-xs" id="btnAddStroke" title="Add Stroke">+</button>
        </div>
        ${strokes.length > 0 ? strokes.map((st, idx) => {
          const isVisible = st.visible !== false;
          const align = st.align || st.strokeAlign || 'center';
          const cap = st.strokeCap || st.cap || 'butt';
          const join = st.strokeJoin || st.join || 'miter';
          const dash = Array.isArray(st.dashPattern || st.dash) ? (st.dashPattern || st.dash).join(', ') : '';
          const weights = st.strokeWeights || {};
          const isPerSide = Boolean(weights.top || weights.right || weights.bottom || weights.left);

          return `
          <div class="paint-row-card stroke-card" data-index="${idx}">
            <!-- Row 1: Visibility, Swatch, Hex, Opacity, Delete -->
            <div class="paint-primary-row">
              <button type="button" class="btn-icon-xs btn-toggle-stroke-vis" data-index="${idx}" title="${isVisible ? 'Hide stroke' : 'Show stroke'}">
                <span data-icon="${isVisible ? 'Eye' : 'EyeOff'}" data-icon-size="12"></span>
              </button>
              <button type="button" class="color-swatch-box paint-swatch stroke-swatch"
                style="background: ${st.color || '#3b82f6'};" data-index="${idx}" title="Choose stroke color"
                aria-label="Choose stroke color"></button>
              <div class="paint-val-field">
                <input type="text" class="paint-val-input stroke-hex-input" data-index="${idx}" value="${st.color || '#3b82f6'}" spellcheck="false">
              </div>
              <div class="paint-opacity-box" title="Stroke opacity">
                <input type="number" class="prop-input stroke-opacity-input" data-index="${idx}" min="0" max="100" value="${Math.round((st.opacity !== undefined ? st.opacity : 1) * 100)}">
              </div>
              <button type="button" class="btn-icon-xs btn-remove-stroke" data-index="${idx}" title="Remove stroke" aria-label="Remove stroke">
                <span data-icon="Minus" data-icon-size="12"></span>
              </button>
            </div>

            <!-- Row 2: Alignment, Width, Settings -->
            <div class="paint-primary-row" style="margin-top: 4px;">
              <select class="prop-select stroke-align-select" data-index="${idx}" style="flex: 1; font-size: 11px; height: 26px;" title="Stroke Alignment">
                <option value="inside" ${align === 'inside' ? 'selected' : ''}>Inside</option>
                <option value="center" ${align === 'center' ? 'selected' : ''}>Center</option>
                <option value="outside" ${align === 'outside' ? 'selected' : ''}>Outside</option>
              </select>
              <div class="prop-field" style="width: 70px; flex: 0 0 70px; height: 26px; padding: 2px 6px;" title="Stroke Width">
                <span class="prop-label">W</span>
                <input type="number" class="prop-input stroke-width-input" data-index="${idx}" min="1" max="100" value="${st.width || 1}">
              </div>
              <button type="button" class="btn-icon-xs btn-toggle-stroke-more" data-index="${idx}" title="Advanced Stroke Options">
                <span data-icon="SlidersHorizontal" data-icon-size="12"></span>
              </button>
            </div>

            <!-- Advanced Stroke Drawer (visible if custom caps/joins/dashes/weights are applied OR expanded) -->
            <div class="paint-sub-drawer stroke-details-drawer" id="strokeDrawer_${idx}" style="${cap !== 'butt' || join !== 'miter' || dash || isPerSide ? 'display: flex;' : 'display: none;'} flex-direction: column; gap: 6px; margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(255, 255, 255, 0.06);">
              <!-- Sub-row 1: Cap & Join (ONLY 2 items, NEVER clips!) -->
              <div style="display: flex; gap: 6px;">
                <div class="prop-field" style="flex: 1; height: 26px; padding: 2px 6px;" title="Stroke Cap">
                  <span class="prop-label">Cap</span>
                  <select class="prop-select stroke-cap-select" data-index="${idx}" style="font-size: 11px; border: none; background: transparent; padding: 0;">
                    <option value="butt" ${cap === 'butt' ? 'selected' : ''}>Butt</option>
                    <option value="round" ${cap === 'round' ? 'selected' : ''}>Round</option>
                    <option value="square" ${cap === 'square' ? 'selected' : ''}>Square</option>
                  </select>
                </div>
                <div class="prop-field" style="flex: 1; height: 26px; padding: 2px 6px;" title="Stroke Join">
                  <span class="prop-label">Join</span>
                  <select class="prop-select stroke-join-select" data-index="${idx}" style="font-size: 11px; border: none; background: transparent; padding: 0;">
                    <option value="miter" ${join === 'miter' ? 'selected' : ''}>Miter</option>
                    <option value="round" ${join === 'round' ? 'selected' : ''}>Round</option>
                    <option value="bevel" ${join === 'bevel' ? 'selected' : ''}>Bevel</option>
                  </select>
                </div>
              </div>

              <!-- Sub-row 2: Dash & Custom Sides -->
              <div style="display: flex; gap: 6px; align-items: center;">
                <div class="prop-field" style="flex: 1; height: 26px; padding: 2px 6px;" title="Dash pattern (e.g. 8, 4)">
                  <span class="prop-label">Dash</span>
                  <input type="text" class="prop-input stroke-dash-input" data-index="${idx}" placeholder="e.g. 8, 4" value="${dash}">
                </div>
                <button type="button" class="btn-inspector-action btn-toggle-stroke-sides" data-index="${idx}" style="font-size: 10px; padding: 2px 8px; width: auto; height: 26px;">
                  ${isPerSide ? 'Custom Sides' : 'Per Side'}
                </button>
              </div>

              <!-- Sub-row 3: Stroke Actions -->
              <div style="display: flex; gap: 6px; align-items: center; justify-content: flex-end;">
                <button class="btn-icon-xs btn-bind-stroke-token" data-index="${idx}" title="Bind Stroke to Variable"><span data-icon="Link" data-icon-size="12"></span></button>
                <button class="btn-icon-xs btn-move-stroke-up" data-index="${idx}" title="Move stroke up" ${idx === 0 ? 'disabled style="opacity: 0.3;"' : ''}>▲</button>
                <button class="btn-icon-xs btn-move-stroke-down" data-index="${idx}" title="Move stroke down" ${idx === strokes.length - 1 ? 'disabled style="opacity: 0.3;"' : ''}>▼</button>
                <button class="btn-icon-xs btn-duplicate-stroke" data-index="${idx}" title="Duplicate stroke"><span data-icon="Copy" data-icon-size="11"></span></button>
              </div>

              <!-- Sub-row 3: Per-side weights -->
              <div class="stroke-sides-row" id="strokeSides_${idx}" style="display: ${isPerSide ? 'flex' : 'none'}; gap: 4px; margin-top: 2px;">
                <div class="prop-field" style="height: 24px; padding: 2px 4px;"><span class="prop-label">T</span><input type="number" class="prop-input stroke-weight-top" data-index="${idx}" min="0" value="${weights.top || 0}"></div>
                <div class="prop-field" style="height: 24px; padding: 2px 4px;"><span class="prop-label">R</span><input type="number" class="prop-input stroke-weight-right" data-index="${idx}" min="0" value="${weights.right || 0}"></div>
                <div class="prop-field" style="height: 24px; padding: 2px 4px;"><span class="prop-label">B</span><input type="number" class="prop-input stroke-weight-bottom" data-index="${idx}" min="0" value="${weights.bottom || 0}"></div>
                <div class="prop-field" style="height: 24px; padding: 2px 4px;"><span class="prop-label">L</span><input type="number" class="prop-input stroke-weight-left" data-index="${idx}" min="0" value="${weights.left || 0}"></div>
              </div>
            </div>
          </div>
          `;
        }).join('') : '<div style="font-size: 11px; color: var(--text-dim);">No stroke applied</div>'}
      </div>

      <!-- 7. Effects Section (Drop Shadow, Inner Shadow, Blur) -->
      <div class="section-group">
        <div class="section-title">
          <span>Effects</span>
          <button class="btn-icon-xs" id="btnAddEffect" title="Add Effect">+</button>
        </div>
        ${shadows.length > 0 ? shadows.map((sh, idx) => `
        <div style="background: var(--bg-surface); padding: 8px; border-radius: 4px; border: 1px solid var(--border-subtle); margin-bottom: 6px;">
          <div style="display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 6px;">
            <span>Drop Shadow</span>
            <button class="btn-icon-xs btn-remove-effect" data-index="${idx}" title="Remove effect" aria-label="Remove effect"><span data-icon="Minus"></span></button>
          </div>
          <div class="props-row">
            <div class="prop-field"><span class="prop-label">X</span><input type="text" class="prop-input effect-x" data-index="${idx}" value="${sh.x || 0}"></div>
            <div class="prop-field"><span class="prop-label">Y</span><input type="text" class="prop-input effect-y" data-index="${idx}" value="${sh.y || 4}"></div>
            <div class="prop-field"><span class="prop-label">Blur</span><input type="text" class="prop-input effect-blur" data-index="${idx}" value="${sh.blur || 12}"></div>
          </div>
        </div>
        `).join('') : '<div style="font-size: 11px; color: var(--text-dim);">No effects applied</div>'}
      </div>

      ${layoutGridSectionHtml(node)}

      <!-- 8. Typography Section if text node -->
      ${(() => {
        if (!isText) return '';
        const rawFont = node.text?.fontFamily || 'Inter';
        const cleanFont = this.fontManager.cleanFontFamily(rawFont);
        const isMissing = !this.fontManager.isFontAvailable(cleanFont);
        const isSkipped = this.fontManager.isFontSkipped(cleanFont);
        const avail = this.fontManager.getAvailableFonts();

        let optHtml = '';
        if (isMissing) {
          optHtml += `<optgroup label="⚠️ Missing font (not installed)">
            <option value="${cleanFont}" selected>⚠️ ${cleanFont} (Missing)</option>
          </optgroup>`;
        }
        optHtml += `<optgroup label="System Font Library (Primary — Recommended)">
          ${avail.systemFonts.map(f => `<option value="${f}" ${!isMissing && cleanFont.toLowerCase() === f.toLowerCase() ? 'selected' : ''}>${f}</option>`).join('')}
        </optgroup>`;
        optHtml += `<optgroup label="Popular Web Fonts">
          ${avail.webFonts.map(f => `<option value="${f}" ${!isMissing && cleanFont.toLowerCase() === f.toLowerCase() ? 'selected' : ''}>${f}</option>`).join('')}
        </optgroup>`;

        const alertBoxHtml = (isMissing && !isSkipped) ? `
          <div class="missing-font-alert-box" id="missingFontInspectorAlert">
            <div class="missing-font-alert-header">
              <span class="missing-font-alert-icon">⚠️</span>
              <div class="missing-font-alert-text">
                <strong>Missing font:</strong> "${cleanFont}" is not installed on this system.
              </div>
            </div>
            <div class="missing-font-alert-actions">
              <button class="missing-font-alert-btn-change" id="btnInspectorChangeMissingFont" type="button">Change font</button>
              <button class="missing-font-alert-btn-skip" id="btnInspectorSkipMissingFont" type="button">Skip</button>
            </div>
          </div>
        ` : '';

        return `
        <div class="section-group">
          <div class="section-title" style="display: flex; align-items: center; justify-content: space-between;">
            <span>Typography</span>
            ${isMissing ? `<span class="missing-font-badge-warning" title="Font missing on system">⚠️ Missing</span>` : ''}
          </div>
          <div class="props-row">
            <div class="prop-field" style="width: 100%;">
              <select class="prop-select" id="propFontFamily">
                ${optHtml}
              </select>
            </div>
          </div>
          ${alertBoxHtml}
          <div class="props-row">
            <div class="prop-field">
              <span class="prop-label scrubbable" id="lblFontSize">Size</span>
              <input type="text" class="prop-input" id="propFontSize" value="${node.text?.fontSize || 16}">
            </div>
            <div class="prop-field">
              <select class="prop-select" id="propFontWeight">
                <option value="400" ${node.text?.fontWeight === '400' ? 'selected' : ''}>Regular (400)</option>
                <option value="500" ${node.text?.fontWeight === '500' ? 'selected' : ''}>Medium (500)</option>
                <option value="600" ${node.text?.fontWeight === '600' ? 'selected' : ''}>Semibold (600)</option>
                <option value="700" ${node.text?.fontWeight === '700' ? 'selected' : ''}>Bold (700)</option>
                <option value="800" ${node.text?.fontWeight === '800' ? 'selected' : ''}>Extra Bold (800)</option>
              </select>
            </div>
          </div>
          <div class="props-row">
            <div class="prop-field" title="Line height: a percentage (140%), pixels (24px) or Auto">
              <span class="prop-label scrubbable" id="lblLineHeight" aria-hidden="true">Line</span>
              <input type="text" class="prop-input" id="propLineHeight" aria-label="Line height" value="${node.text?.lineHeight ? Math.round(node.text.lineHeight * 100) + '%' : 'Auto'}">
            </div>
            <div class="prop-field" title="Letter spacing in pixels">
              <span class="prop-label scrubbable" id="lblLetterSpacing" aria-hidden="true">Letter</span>
              <input type="text" class="prop-input" id="propLetterSpacing" aria-label="Letter spacing" value="${Number(node.text?.letterSpacing) || 0}">
            </div>
          </div>
          <div class="props-row">
            <div class="sizing-pill-selector" style="width: 100%;">
              <button class="sizing-pill-btn ${node.text?.textAlign === 'left' || !node.text?.textAlign ? 'active' : ''}" id="btnAlignLeft">Left</button>
              <button class="sizing-pill-btn ${node.text?.textAlign === 'center' ? 'active' : ''}" id="btnAlignCenter">Center</button>
              <button class="sizing-pill-btn ${node.text?.textAlign === 'right' ? 'active' : ''}" id="btnAlignRight">Right</button>
            </div>
          </div>
          <div class="props-row">
            <button type="button" class="color-swatch-box paint-swatch" id="swatchTextColor"
              style="background: ${node.text?.color || '#f8fafc'};" title="Choose text color"
              aria-label="Choose text color"></button>
            <div class="prop-field">
              <span class="prop-label">Color</span>
              <input type="text" class="prop-input" id="propTextColor" value="${node.text?.color || '#f8fafc'}">
            </div>
          </div>
          <div class="props-row">
            <textarea class="prop-input" id="propTextContent" rows="3" style="padding: 6px; width: 100%; border-radius: 4px; border: 1px solid var(--border-subtle);">${node.text?.content || ''}</textarea>
          </div>
        </div>
        `;
      })()}

      <!-- 9. Image Section if image node -->
      ${isImage ? `
      <div class="section-group">
        <div class="section-title">Image Asset</div>
        <div class="props-row">
          <div class="prop-field">
            <span class="prop-label">URL</span>
            <input type="text" class="prop-input" id="propImageUrl" value="${node.image?.url || ''}">
          </div>
        </div>
      </div>` : ''}

      <!-- 10. Selection Colors (Appendix A2.2 item 11) -->
      ${selectionColors.length > 0 ? `
      <div class="section-group">
        <div class="section-title">
          <span>Selection Colors (${selectionColors.length})</span>
        </div>
        <div class="selection-colors-list">
          ${selectionColors.map((sc, index) => `
          <div class="selection-color-item" data-color-index="${index}">
            <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
              <div class="color-swatch-box paint-swatch" style="background: ${sc.color}; width: 18px; height: 18px; border-radius: 4px; cursor: pointer;"
                title="Click to recolor" data-color-index="${index}"></div>
              <span class="selection-color-hex" style="font-family: 'JetBrains Mono', monospace; font-size: 11px; font-weight: 500; cursor: pointer;" title="Click to recolor" data-color-index="${index}">${sc.color}</span>
              <span style="color: var(--text-dim); font-size: 10px;">×${sc.count}</span>
              <span style="color: var(--text-muted); font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${this.escapeAttr(sc.kinds.join(', '))}</span>
            </div>
            <div style="display: flex; gap: 4px; align-items: center; flex-shrink: 0;">
              ${sc.tokenName ? `<span class="token-chip-badge" title="${sc.unresolved ? 'Unresolved color resource' : 'Linked color resource'}">${this.escapeAttr(sc.tokenName)}</span>` : ''}
              <button type="button" class="btn-inspector-action btn-select-color-matches" data-color-index="${index}" style="font-size: 10px; padding: 2px 8px; width: auto; height: 24px;" title="Select matching layers (${sc.count})">
                Select matches
              </button>
              <button type="button" class="btn-inspector-action btn-recolor-selection-color" data-color-index="${index}" style="font-size: 10px; padding: 2px 8px; width: auto; height: 24px;" title="${sc.tokenId || sc.tokenName || sc.unresolved ? 'Detach & Change' : 'Change color'}">
                Change
              </button>
            </div>
          </div>
          `).join('')}
        </div>
      </div>` : ''}

      <!-- 11. Export Settings in Design Tab -->
      <div class="section-group">
        <div class="section-title">Export</div>
        <div style="display: flex; gap: 6px;">
          <button class="btn-inspector-action" id="btnExportSelectionPng" style="font-size: 11px; flex: 1;">PNG (1x)</button>
          <button class="btn-inspector-action" id="btnExportSelectionJpg" style="font-size: 11px; flex: 1;">JPG</button>
          <button class="btn-inspector-action" id="btnExportSelectionPdf" style="font-size: 11px; flex: 1;">PDF</button>
          <button class="btn-inspector-action" id="btnExportSelectionSvg" style="font-size: 11px; flex: 1;">SVG</button>
        </div>
      </div>
    `;

    mountLucideIcons(container);

    // --- Wire Event Handlers for Figma-Identical Design Controls ---
    // 1. Top Alignment Bar
    document.getElementById('inspAlignLeft')?.addEventListener('click', () => this.alignSelected('left'));
    document.getElementById('inspAlignHCenter')?.addEventListener('click', () => this.alignSelected('center'));
    document.getElementById('inspAlignRight')?.addEventListener('click', () => this.alignSelected('right'));
    document.getElementById('inspAlignTop')?.addEventListener('click', () => this.alignSelected('top'));
    document.getElementById('inspAlignVCenter')?.addEventListener('click', () => this.alignSelected('middle'));
    document.getElementById('inspAlignBottom')?.addEventListener('click', () => this.alignSelected('bottom'));
    document.getElementById('inspDistH')?.addEventListener('click', () => this.distributeSelected('horizontal'));
    document.getElementById('inspDistV')?.addEventListener('click', () => this.distributeSelected('vertical'));
    
    // Component & Variable Management Handlers (Spec Part A)
    document.getElementById('btnOpenAddVariableModal')?.addEventListener('click', () => {
      this.dsUi.openAddVariableModal(node);
    });
    document.getElementById('btnOpenReplaceComponentModal')?.addEventListener('click', () => {
      this.dsUi.openReplaceComponentModal(node);
    });
    document.getElementById('btnOpenAuditComponentModal')?.addEventListener('click', () => {
      this.dsUi.openAuditComponentModal(node);
    });
    document.getElementById('btnExtractCompVariables')?.addEventListener('click', () => {
      this.dsUi.openComponentVariablesModal(node);
    });

    this.bindComponentSection(page, node, selectedIds);
    bindLayoutGridSection(this, page, node);

    // Boolean Operations in Inspector
    document.getElementById('btnInspBoolUnion')?.addEventListener('click', () => this.booleanSelected('union'));
    document.getElementById('btnInspBoolSubtract')?.addEventListener('click', () => this.booleanSelected('subtract'));
    document.getElementById('btnInspBoolIntersect')?.addEventListener('click', () => this.booleanSelected('intersect'));
    document.getElementById('btnInspBoolExclude')?.addEventListener('click', () => this.booleanSelected('exclude'));
    document.getElementById('btnInspFlatten')?.addEventListener('click', () => this.flattenSelected());
    document.getElementById('propBooleanGroupOp')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { booleanOperation: e.target.value }, 'Change Boolean Operation');
      this.renderer.render();
      this.updateLayersTree();
      this.updateInspector();
    });

    // 2. Transform Inputs & Scrubbing
    this.makeScrubbable(document.getElementById('lblX'), (delta) => {
      this.engine.updateNode(node.id, { transform: { x: t.x + delta } }, 'Scrub X');
    });
    this.makeScrubbable(document.getElementById('lblY'), (delta) => {
      this.engine.updateNode(node.id, { transform: { y: t.y + delta } }, 'Scrub Y');
    });
    this.makeScrubbable(document.getElementById('lblW'), (delta) => {
      const newW = Math.max(10, t.width + delta);
      const patch = { transform: { width: newW } };
      if (this.aspectRatioLocked && t.width > 0) {
        patch.transform.height = Math.max(10, Math.round(newW * (t.height / t.width)));
      }
      this.engine.updateNode(node.id, patch, 'Scrub Width');
    });
    this.makeScrubbable(document.getElementById('lblH'), (delta) => {
      const newH = Math.max(10, t.height + delta);
      const patch = { transform: { height: newH } };
      if (this.aspectRatioLocked && t.height > 0) {
        patch.transform.width = Math.max(10, Math.round(newH * (t.width / t.height)));
      }
      this.engine.updateNode(node.id, patch, 'Scrub Height');
    });
    this.makeScrubbable(document.getElementById('lblRotation'), (delta) => {
      this.engine.updateNode(node.id, { transform: { rotation: (t.rotation || 0) + delta } }, 'Scrub Rotation');
    });
    this.makeScrubbable(document.getElementById('lblRadius'), (delta) => {
      const cur = typeof radius === 'number' ? radius : radTL;
      this.engine.updateNode(node.id, { style: { cornerRadius: Math.max(0, cur + delta) } }, 'Scrub Radius');
    });

    document.getElementById('propX')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { transform: { x: this.evalExpr(e.target.value, t.x) } }, 'Change X');
    });
    document.getElementById('propY')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { transform: { y: this.evalExpr(e.target.value, t.y) } }, 'Change Y');
    });
    document.getElementById('propW')?.addEventListener('change', (e) => {
      const newW = Math.max(10, this.evalExpr(e.target.value, t.width));
      const patch = { transform: { width: newW } };
      if (this.aspectRatioLocked && t.width > 0) {
        patch.transform.height = Math.max(10, Math.round(newW * (t.height / t.width)));
      }
      this.resizeWithConstraints(node, patch, 'Change Width');
    });
    document.getElementById('propH')?.addEventListener('change', (e) => {
      const newH = Math.max(10, this.evalExpr(e.target.value, t.height));
      const patch = { transform: { height: newH } };
      if (this.aspectRatioLocked && t.height > 0) {
        patch.transform.width = Math.max(10, Math.round(newH * (t.width / t.height)));
      }
      this.resizeWithConstraints(node, patch, 'Change Height');
    });
    document.getElementById('btnLockAspectRatio')?.addEventListener('click', () => {
      this.aspectRatioLocked = !this.aspectRatioLocked;
      this.updateInspector();
    });
    document.getElementById('btnToggleRadiusQuad')?.addEventListener('click', () => {
      this.showIndependentRadius = !this.showIndependentRadius;
      this.updateInspector();
    });
    document.getElementById('propRadius')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { style: { cornerRadius: Math.max(0, this.evalExpr(e.target.value, 0)) } }, 'Change Radius');
    });

    // Independent 4 corners
    const updateQuadRadius = () => {
      const tl = Math.max(0, this.evalExpr(document.getElementById('propRadTL')?.value, 0));
      const tr = Math.max(0, this.evalExpr(document.getElementById('propRadTR')?.value, 0));
      const br = Math.max(0, this.evalExpr(document.getElementById('propRadBR')?.value, 0));
      const bl = Math.max(0, this.evalExpr(document.getElementById('propRadBL')?.value, 0));
      this.engine.updateNode(node.id, { style: { cornerRadius: { topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl } } }, 'Change Corner Radii');
    };
    document.getElementById('propRadTL')?.addEventListener('change', updateQuadRadius);
    document.getElementById('propRadTR')?.addEventListener('change', updateQuadRadius);
    document.getElementById('propRadBR')?.addEventListener('change', updateQuadRadius);
    document.getElementById('propRadBL')?.addEventListener('change', updateQuadRadius);

    document.getElementById('btnFlipH')?.addEventListener('click', () => {
      this.engine.updateNode(node.id, { transform: { scaleX: (t.scaleX || 1) * -1 } }, 'Flip Horizontal');
    });
    document.getElementById('btnFlipV')?.addEventListener('click', () => {
      this.engine.updateNode(node.id, { transform: { scaleY: (t.scaleY || 1) * -1 } }, 'Flip Vertical');
    });

    // Pivot Reference Matrix & Reset
    document.querySelectorAll('.pivot-dot').forEach(dot => {
      dot.addEventListener('click', (e) => {
        const raw = e.currentTarget.dataset.pivot || '';
        const parts = raw.split(',').map(Number);
        if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
          this.engine.updateNode(node.id, { transform: { pivot: { x: parts[0], y: parts[1] } } }, 'Change Pivot Reference');
          this.renderer.render();
          this.updateInspector();
        }
      });
    });
    document.getElementById('btnResetPivot')?.addEventListener('click', () => {
      this.engine.updateNode(node.id, { transform: { pivot: { x: 0.5, y: 0.5 } } }, 'Reset Pivot Reference');
      this.renderer.render();
      this.updateInspector();
    });

    // 3. Auto Layout 2.0 Controls
    document.getElementById('btnToggleAutoLayout')?.addEventListener('click', () => {
      if (hasAutoLayout) this.engine.removeAutoLayout(node.id);
      else this.engine.addAutoLayout(node.id);
    });
    document.getElementById('btnInspAddAutoLayoutPrompt')?.addEventListener('click', () => {
      this.engine.addAutoLayout(node.id);
    });

    document.getElementById('btnDirVertical')?.addEventListener('click', () => {
      this.engine.updateNode(node.id, { layout: { mode: 'stack-vertical' } }, 'Set Vertical Stack');
    });
    document.getElementById('btnDirHorizontal')?.addEventListener('click', () => {
      this.engine.updateNode(node.id, { layout: { mode: 'stack-horizontal' } }, 'Set Horizontal Stack');
    });
    document.getElementById('btnDirWrap')?.addEventListener('click', () => {
      this.engine.updateNode(node.id, { layout: { mode: 'wrap' } }, 'Set Wrap Layout');
    });

    document.getElementById('propSizingH')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { layout: { sizingHorizontal: e.target.value } }, 'Change H Sizing');
    });
    document.getElementById('propSizingV')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { layout: { sizingVertical: e.target.value } }, 'Change V Sizing');
    });

    this.makeScrubbable(document.getElementById('lblGap'), (delta) => {
      this.engine.updateNode(node.id, { layout: { gap: Math.max(0, (l.gap || 0) + delta) } }, 'Scrub Gap');
    });
    document.getElementById('propGap')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { layout: { gap: Math.max(0, this.evalExpr(e.target.value, 0)) } }, 'Change Gap');
    });
    document.getElementById('btnAutoGap')?.addEventListener('click', () => {
      const isAuto = l.justifyContent === 'space-between';
      this.engine.updateNode(node.id, { layout: { justifyContent: isAuto ? 'flex-start' : 'space-between' } }, 'Toggle Auto Gap');
    });

    this.makeScrubbable(document.getElementById('lblPad'), (delta) => {
      const newP = Math.max(0, (l.paddingTop || 0) + delta);
      this.engine.updateNode(node.id, { layout: { paddingTop: newP, paddingRight: newP, paddingBottom: newP, paddingLeft: newP } }, 'Scrub Padding');
    });
    document.getElementById('propPaddingUniform')?.addEventListener('change', (e) => {
      const val = Math.max(0, this.evalExpr(e.target.value, 0));
      this.engine.updateNode(node.id, { layout: { paddingTop: val, paddingRight: val, paddingBottom: val, paddingLeft: val } }, 'Change Padding');
    });
    document.getElementById('btnTogglePaddingQuad')?.addEventListener('click', () => {
      this.showIndependentPadding = !this.showIndependentPadding;
      this.updateInspector();
    });

    const updateQuadPad = () => {
      const pt = Math.max(0, this.evalExpr(document.getElementById('propPadTop')?.value, 0));
      const pr = Math.max(0, this.evalExpr(document.getElementById('propPadRight')?.value, 0));
      const pb = Math.max(0, this.evalExpr(document.getElementById('propPadBottom')?.value, 0));
      const pl = Math.max(0, this.evalExpr(document.getElementById('propPadLeft')?.value, 0));
      this.engine.updateNode(node.id, { layout: { paddingTop: pt, paddingRight: pr, paddingBottom: pb, paddingLeft: pl } }, 'Change Quad Padding');
    };
    document.getElementById('propPadTop')?.addEventListener('change', updateQuadPad);
    document.getElementById('propPadRight')?.addEventListener('change', updateQuadPad);
    document.getElementById('propPadBottom')?.addEventListener('change', updateQuadPad);
    document.getElementById('propPadLeft')?.addEventListener('change', updateQuadPad);

    // 3x3 Alignment Pad clicks
    document.querySelectorAll('.align-pad-cell').forEach(cell => {
      cell.addEventListener('click', () => {
        const align = cell.dataset.align;
        const justify = cell.dataset.justify;
        this.engine.updateNode(node.id, { layout: { alignItems: align, justifyContent: justify } }, 'Set Auto-Layout Alignment');
      });
    });

    document.getElementById('propClipContent')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { clipContent: e.target.checked }, 'Toggle Clip Content');
    });

    // 4. Appearance
    this.makeScrubbable(document.getElementById('lblOpacity'), (delta) => {
      const cur = node.opacity !== undefined ? node.opacity : 1;
      const next = Math.max(0, Math.min(1, cur + delta / 100));
      this.engine.updateNode(node.id, { opacity: next }, 'Scrub Opacity');
    });
    document.getElementById('propOpacity')?.addEventListener('change', (e) => {
      const val = Math.max(0, Math.min(100, parseFloat(e.target.value) || 100)) / 100;
      this.engine.updateNode(node.id, { opacity: val }, 'Change Opacity');
    });
    document.getElementById('propBlendMode')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { style: { blendMode: e.target.value } }, 'Change Blend Mode');
    });
    document.getElementById('btnToggleVis')?.addEventListener('click', () => {
      this.engine.toggleVisibility(node.id);
    });
    document.getElementById('btnToggleLock')?.addEventListener('click', () => {
      this.engine.toggleLock(node.id);
    });

    // 5. Fills
    document.getElementById('btnAddFill')?.addEventListener('click', () => {
      const curFills = JSON.parse(JSON.stringify(s.fills || []));
      curFills.push({ type: 'solid', color: '#2563eb', opacity: 1 });
      this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Add Fill');
    });
    document.querySelectorAll('.fill-hex-input').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = parseInt(inp.dataset.index, 10);
        const curFills = JSON.parse(JSON.stringify(s.fills || []));
        if (curFills[idx]) {
          curFills[idx].color = this.normalizeHexColor(e.target.value, curFills[idx].color || '#334155');
          this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Change Fill Color');
        }
      });
    });
    document.querySelectorAll('.fill-type-select').forEach(select => {
      select.addEventListener('change', () => {
        const idx = Number(select.dataset.index);
        const nextFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        if (!nextFills[idx]) return;
        const previous = nextFills[idx];
        const nextType = select.value;
        nextFills[idx] = nextType === 'linear-gradient'
          ? {
            ...previous,
            type: nextType,
            color: previous.color || '#3b82f6',
            stops: previous.stops?.length
              ? previous.stops
              : [{ offset: 0, color: previous.color || '#3b82f6' }, { offset: 1, color: '#8b5cf6' }]
          }
          : { ...previous, type: nextType };
        this.engine.updateNode(node.id, { style: { fills: nextFills } }, 'Change Fill Type');
      });
    });
    document.querySelectorAll('.gradient-stop-input').forEach(input => {
      input.addEventListener('change', () => {
        const idx = Number(input.dataset.index);
        const stopIndex = Number(input.dataset.stop);
        const nextFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        const fill = nextFills[idx];
        if (!fill) return;
        fill.type = 'linear-gradient';
        fill.stops = fill.stops?.length
          ? fill.stops
          : [{ offset: 0, color: fill.color || '#3b82f6' }, { offset: 1, color: '#8b5cf6' }];
        fill.stops[stopIndex] = { ...fill.stops[stopIndex], offset: stopIndex, color: input.value };
        this.engine.updateNode(node.id, { style: { fills: nextFills } }, 'Change Gradient Stop');
      });
    });
    document.querySelectorAll('.btn-upload-fill').forEach(button => {
      button.addEventListener('click', () => {
        button.parentElement.querySelector('.fill-media-input')?.click();
      });
    });
    document.querySelectorAll('.fill-media-input').forEach(input => {
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        const idx = Number(input.dataset.index);
        const nextFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        const fill = nextFills[idx];
        if (!fill) return;
        const mediaType = fill.type;
        const validType = mediaType === 'video' ? file.type.startsWith('video/') : file.type.startsWith('image/');
        if (!validType) {
          this.showToast(`Choose a valid ${mediaType} file.`, 'error');
          input.value = '';
          return;
        }
        const existingMediaSize = this.doc.pages.reduce((total, currentPage) =>
          total + Object.values(currentPage.nodes).reduce((pageTotal, currentNode) =>
            pageTotal + (currentNode.style?.fills || []).reduce((size, currentFill, fillIndex) => {
              if (currentPage.id === page.id && currentNode.id === node.id && fillIndex === idx) return size;
              const data = currentFill.url?.match(/^data:[^,]*;base64,(.*)$/)?.[1];
              return size + (data ? Math.floor(data.length * 0.75) : 0);
            }, 0), 0), 0);
        if (file.size + existingMediaSize > 2 * 1024 * 1024) {
          this.showToast('Embedded media is limited to 2 MB per project so saved project files remain manageable.', 'error');
          input.value = '';
          return;
        }
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error || new Error('Could not read the selected media file.'));
            reader.readAsDataURL(file);
          });
          fill.url = dataUrl;
          fill.name = file.name;
          fill.mimeType = file.type;
          fill.opacity = fill.opacity ?? 1;
          this.engine.updateNode(node.id, { style: { fills: nextFills } }, `Upload ${mediaType}`);
          this.showToast(`${mediaType === 'video' ? 'Video' : 'Image'} added to fill.`, 'success');
        } catch (error) {
          this.showToast(`Could not load media: ${error.message}`, 'error');
        } finally {
          input.value = '';
        }
      });
    });
    document.querySelectorAll('.btn-generate-fill').forEach(button => {
      button.addEventListener('click', () => {
        this.showToast(`AI ${button.dataset.type} generation needs an image/video provider connection. Upload a media file to use this fill.`, 'error');
      });
    });

    // Fills Event Listeners
    document.querySelectorAll('.btn-toggle-fill-vis').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        if (curFills[idx]) {
          curFills[idx].visible = curFills[idx].visible === false ? true : false;
          this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Toggle Fill Visibility');
          this.updateInspector();
        }
      });
    });

    document.querySelectorAll('.btn-toggle-fill-more').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = btn.dataset.index;
        const drawer = document.getElementById(`fillDrawer_${idx}`);
        if (drawer) {
          const isHidden = drawer.style.display === 'none' || !drawer.style.display;
          drawer.style.display = isHidden ? 'flex' : 'none';
        }
      });
    });

    document.querySelectorAll('.fill-opacity-input').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = parseInt(inp.dataset.index, 10);
        const val = Math.max(0, Math.min(100, parseFloat(e.target.value) || 100)) / 100;
        const curFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        if (curFills[idx]) {
          curFills[idx].opacity = val;
          this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Change Fill Opacity');
        }
      });
    });

    document.querySelectorAll('.fill-blend-select').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = parseInt(sel.dataset.index, 10);
        const curFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        if (curFills[idx]) {
          curFills[idx].blendMode = e.target.value;
          this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Change Fill Blend Mode');
        }
      });
    });

    document.querySelectorAll('.btn-move-fill-up').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        if (idx <= 0) return;
        const curFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        const temp = curFills[idx];
        curFills[idx] = curFills[idx - 1];
        curFills[idx - 1] = temp;
        this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Reorder Fills');
        this.updateInspector();
      });
    });

    document.querySelectorAll('.btn-move-fill-down').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        if (idx >= curFills.length - 1) return;
        const temp = curFills[idx];
        curFills[idx] = curFills[idx + 1];
        curFills[idx + 1] = temp;
        this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Reorder Fills');
        this.updateInspector();
      });
    });

    document.querySelectorAll('.btn-duplicate-fill').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        if (curFills[idx]) {
          const copy = JSON.parse(JSON.stringify(curFills[idx]));
          curFills.splice(idx + 1, 0, copy);
          this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Duplicate Fill');
          this.updateInspector();
        }
      });
    });

    document.querySelectorAll('.btn-detach-token').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        if (curFills[idx]) {
          delete curFills[idx].tokenId;
          delete curFills[idx].tokenName;
          this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Detach Fill Token');
          this.updateInspector();
        }
      });
    });

    document.querySelectorAll('.btn-reverse-fill-stops').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curFills = JSON.parse(JSON.stringify(node.style?.fills || []));
        const f = curFills[idx];
        if (f && f.stops && f.stops.length > 1) {
          f.stops.reverse();
          f.stops.forEach(s => { s.offset = Math.round((1 - s.offset) * 100) / 100; });
          f.stops.sort((a, b) => a.offset - b.offset);
          this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Reverse Gradient Stops');
          this.updateInspector();
        }
      });
    });

    document.querySelectorAll('.btn-edit-gradient').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.index);
        const fill = node.style?.fills?.[idx];
        if (!fill) return;
        const swatch = document.getElementById(`swatchFill_${idx}`) || btn;
        this.openNodeColorPicker(swatch, fill.stops?.[0]?.color || '#3b82f6', {
          node,
          mode: 'gradient',
          gradient: fill,
          description: 'Edit Gradient Fill',
          preview: () => {},
          commit: () => ({ style: { fills: node.style?.fills } }),
          onGradientChange: nextGradient => {
            const nextFills = JSON.parse(JSON.stringify(node.style?.fills || []));
            if (nextFills[idx]) {
              nextFills[idx] = { ...nextFills[idx], ...nextGradient };
              this.engine.updateNode(node.id, { style: { fills: nextFills } }, 'Edit Gradient Fill');
            }
          }
        });
      });
    });

    document.querySelectorAll('.paint-swatch:not(.stroke-swatch)').forEach(swatch => {
      swatch.addEventListener('click', (e) => {
        const idx = Number(swatch.dataset.index || 0);
        const fill = node.style?.fills?.[idx];
        if (!fill || fill.type === 'image' || fill.type === 'video') return;

        const isGrad = ['linear-gradient', 'gradient', 'radial-gradient', 'angular-gradient', 'conic-gradient', 'diamond-gradient'].includes(fill.type);
        if (isGrad) {
          this.openNodeColorPicker(e.currentTarget, fill.stops?.[0]?.color || fill.color || '#3b82f6', {
            node,
            mode: 'gradient',
            gradient: fill,
            description: 'Edit Gradient Fill',
            preview: () => {},
            commit: () => ({ style: { fills: node.style?.fills } }),
            onGradientChange: nextGradient => {
              const nextFills = JSON.parse(JSON.stringify(node.style?.fills || []));
              if (nextFills[idx]) {
                nextFills[idx] = { ...nextFills[idx], ...nextGradient };
                this.engine.updateNode(node.id, { style: { fills: nextFills } }, 'Edit Gradient Fill');
              }
            }
          });
        } else {
          this.openNodeColorPicker(e.currentTarget, fill.color || '#334155', {
            node,
            mode: 'solid',
            description: 'Change Fill Color',
            preview: color => { node.style.fills[idx].color = color; },
            commit: color => {
              const nextFills = JSON.parse(JSON.stringify(node.style?.fills || []));
              if (nextFills[idx]) nextFills[idx].color = color;
              return { style: { fills: nextFills } };
            }
          });
        }
      });
    });

    document.querySelectorAll('.btn-remove-fill').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curFills = JSON.parse(JSON.stringify(s.fills || []));
        curFills.splice(idx, 1);
        this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Remove Fill');
      });
    });

    document.querySelectorAll('.btn-bind-token').forEach(btn => {
      btn.addEventListener('click', async () => {
        const idx = parseInt(btn.dataset.index, 10);
        const colorTokens = this.linter.getAllTokens().filter(t => t.type === 'color');
        const chosen = await this.showPromptModal({
          title: 'Bind Fill to Design Token',
          subtitle: 'Select from available design tokens or type token name:',
          defaultValue: colorTokens[0]?.name || '',
          presets: colorTokens.map(t => t.name),
          icon: 'Box',
          confirmText: 'Bind Token'
        });
        if (chosen) {
          const tok = colorTokens.find(t => t.name.toLowerCase() === chosen.toLowerCase() || chosen.includes(t.name)) || 
                      colorTokens[parseInt(chosen, 10) - 1];
          if (tok) {
            const curFills = JSON.parse(JSON.stringify(s.fills || []));
            if (curFills[idx]) {
              curFills[idx].color = tok.value;
              curFills[idx].tokenId = tok.id;
              curFills[idx].tokenName = tok.name;
              this.engine.updateNode(node.id, { style: { fills: curFills } }, 'Bind Fill to Token');
              this.showToast(`Bound fill to "${tok.name}"`, 'success');
            }
          }
        }
      });
    });

    // 6. Strokes Event Listeners
    document.getElementById('btnAddStroke')?.addEventListener('click', () => {
      const curStrokes = JSON.parse(JSON.stringify(s.strokes || []));
      curStrokes.push({ color: '#38bdf8', width: 1, align: 'inside' });
      this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Add Stroke');
    });

    document.querySelectorAll('.btn-toggle-stroke-vis').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
        if (curStrokes[idx]) {
          curStrokes[idx].visible = curStrokes[idx].visible === false ? true : false;
          this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Toggle Stroke Visibility');
          this.updateInspector();
        }
      });
    });

    document.querySelectorAll('.stroke-hex-input').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = parseInt(inp.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(s.strokes || []));
        if (curStrokes[idx]) {
          curStrokes[idx].color = this.normalizeHexColor(e.target.value, curStrokes[idx].color || '#3b82f6');
          this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Change Stroke Color');
        }
      });
    });

    document.querySelectorAll('.stroke-swatch').forEach(swatch => {
      swatch.addEventListener('click', (e) => {
        const idx = Number(swatch.dataset.index);
        const stroke = node.style?.strokes?.[idx];
        if (!stroke) return;
        this.openNodeColorPicker(e.currentTarget, stroke.color || '#3b82f6', {
          node,
          description: 'Change Stroke Color',
          preview: color => { node.style.strokes[idx].color = color; },
          commit: color => {
            const nextStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
            if (nextStrokes[idx]) nextStrokes[idx].color = color;
            return { style: { strokes: nextStrokes } };
          }
        });
      });
    });

    document.querySelectorAll('.stroke-opacity-input').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = parseInt(inp.dataset.index, 10);
        const val = Math.max(0, Math.min(100, parseFloat(e.target.value) || 100)) / 100;
        const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
        if (curStrokes[idx]) {
          curStrokes[idx].opacity = val;
          this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Change Stroke Opacity');
        }
      });
    });

    document.querySelectorAll('.btn-toggle-stroke-more').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = btn.dataset.index;
        const drawer = document.getElementById(`strokeDrawer_${idx}`);
        if (drawer) {
          const isHidden = drawer.style.display === 'none' || !drawer.style.display;
          drawer.style.display = isHidden ? 'flex' : 'none';
        }
      });
    });

    document.querySelectorAll('.stroke-width-input').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = parseInt(inp.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(s.strokes || []));
        if (curStrokes[idx]) {
          curStrokes[idx].width = Math.max(1, parseFloat(e.target.value) || 1);
          this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Change Stroke Width');
        }
      });
    });

    document.querySelectorAll('.stroke-align-select').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = parseInt(sel.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
        if (curStrokes[idx]) {
          curStrokes[idx].align = e.target.value;
          curStrokes[idx].strokeAlign = e.target.value;
          this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Change Stroke Alignment');
        }
      });
    });

    document.querySelectorAll('.stroke-cap-select').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = parseInt(sel.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
        if (curStrokes[idx]) {
          curStrokes[idx].strokeCap = e.target.value;
          this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Change Stroke Cap');
        }
      });
    });

    document.querySelectorAll('.stroke-join-select').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = parseInt(sel.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
        if (curStrokes[idx]) {
          curStrokes[idx].strokeJoin = e.target.value;
          this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Change Stroke Join');
        }
      });
    });

    document.querySelectorAll('.stroke-dash-input').forEach(inp => {
      inp.addEventListener('change', (e) => {
        const idx = parseInt(inp.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
        if (curStrokes[idx]) {
          const raw = String(e.target.value || '').trim();
          if (!raw) {
            curStrokes[idx].dashPattern = [];
          } else {
            const parts = raw.split(/[\s,]+/).map(Number).filter(n => !isNaN(n) && n > 0);
            curStrokes[idx].dashPattern = parts.length > 0 ? parts : [];
          }
          this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Change Stroke Dash');
        }
      });
    });

    document.querySelectorAll('.btn-toggle-stroke-sides').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = btn.dataset.index;
        const row = document.getElementById(`strokeSides_${idx}`);
        if (row) {
          row.style.display = row.style.display === 'none' ? 'flex' : 'none';
        }
      });
    });

    const updateStrokeWeight = (idx, side, val) => {
      const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
      if (curStrokes[idx]) {
        if (!curStrokes[idx].strokeWeights) curStrokes[idx].strokeWeights = {};
        curStrokes[idx].strokeWeights[side] = Math.max(0, parseFloat(val) || 0);
        this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, `Change ${side} Stroke Weight`);
      }
    };
    document.querySelectorAll('.stroke-weight-top').forEach(inp => {
      inp.addEventListener('change', (e) => updateStrokeWeight(parseInt(inp.dataset.index, 10), 'top', e.target.value));
    });
    document.querySelectorAll('.stroke-weight-right').forEach(inp => {
      inp.addEventListener('change', (e) => updateStrokeWeight(parseInt(inp.dataset.index, 10), 'right', e.target.value));
    });
    document.querySelectorAll('.stroke-weight-bottom').forEach(inp => {
      inp.addEventListener('change', (e) => updateStrokeWeight(parseInt(inp.dataset.index, 10), 'bottom', e.target.value));
    });
    document.querySelectorAll('.stroke-weight-left').forEach(inp => {
      inp.addEventListener('change', (e) => updateStrokeWeight(parseInt(inp.dataset.index, 10), 'left', e.target.value));
    });

    document.querySelectorAll('.btn-move-stroke-up').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        if (idx <= 0) return;
        const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
        const temp = curStrokes[idx];
        curStrokes[idx] = curStrokes[idx - 1];
        curStrokes[idx - 1] = temp;
        this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Reorder Strokes');
        this.updateInspector();
      });
    });

    document.querySelectorAll('.btn-move-stroke-down').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
        if (idx >= curStrokes.length - 1) return;
        const temp = curStrokes[idx];
        curStrokes[idx] = curStrokes[idx + 1];
        curStrokes[idx + 1] = temp;
        this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Reorder Strokes');
        this.updateInspector();
      });
    });

    document.querySelectorAll('.btn-duplicate-stroke').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
        if (curStrokes[idx]) {
          const copy = JSON.parse(JSON.stringify(curStrokes[idx]));
          curStrokes.splice(idx + 1, 0, copy);
          this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Duplicate Stroke');
          this.updateInspector();
        }
      });
    });

    document.querySelectorAll('.btn-bind-stroke-token').forEach(btn => {
      btn.addEventListener('click', async () => {
        const idx = parseInt(btn.dataset.index, 10);
        const colorTokens = this.linter.getAllTokens().filter(t => t.type === 'color');
        const chosen = await this.showPromptModal({
          title: 'Bind Stroke to Design Token',
          subtitle: 'Select from available design tokens or type token name:',
          defaultValue: colorTokens[0]?.name || '',
          presets: colorTokens.map(t => t.name),
          icon: 'Box',
          confirmText: 'Bind Token'
        });
        if (chosen) {
          const tok = colorTokens.find(t => t.name.toLowerCase() === chosen.toLowerCase() || chosen.includes(t.name)) || 
                      colorTokens[parseInt(chosen, 10) - 1];
          if (tok) {
            const curStrokes = JSON.parse(JSON.stringify(node.style?.strokes || []));
            if (curStrokes[idx]) {
              curStrokes[idx].color = tok.value;
              curStrokes[idx].tokenId = tok.id;
              curStrokes[idx].tokenName = tok.name;
              this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Bind Stroke to Token');
              this.showToast(`Bound stroke to "${tok.name}"`, 'success');
            }
          }
        }
      });
    });

    document.querySelectorAll('.btn-remove-stroke').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curStrokes = JSON.parse(JSON.stringify(s.strokes || []));
        curStrokes.splice(idx, 1);
        this.engine.updateNode(node.id, { style: { strokes: curStrokes } }, 'Remove Stroke');
      });
    });

    // 7. Effects
    document.getElementById('btnAddEffect')?.addEventListener('click', () => {
      const curEffects = JSON.parse(JSON.stringify(s.shadows || []));
      curEffects.push({ type: 'drop-shadow', x: 0, y: 4, blur: 12, color: 'rgba(0,0,0,0.35)' });
      this.engine.updateNode(node.id, { style: { shadows: curEffects } }, 'Add Shadow Effect');
    });
    document.querySelectorAll('.btn-remove-effect').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const curEffects = JSON.parse(JSON.stringify(s.shadows || []));
        curEffects.splice(idx, 1);
        this.engine.updateNode(node.id, { style: { shadows: curEffects } }, 'Remove Effect');
      });
    });

    // 8. Typography
    document.getElementById('propFontFamily')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { text: { fontFamily: e.target.value } }, 'Change Font Family');
      this.updateMissingFontsBadge();
    });
    document.getElementById('btnInspectorChangeMissingFont')?.addEventListener('click', () => {
      const rawFont = node.text?.fontFamily || 'Inter';
      const cleanFont = this.fontManager.cleanFontFamily(rawFont);
      this.openMissingFontsModal({ targetFont: cleanFont });
    });
    document.getElementById('btnInspectorSkipMissingFont')?.addEventListener('click', () => {
      const rawFont = node.text?.fontFamily || 'Inter';
      const cleanFont = this.fontManager.cleanFontFamily(rawFont);
      this.fontManager.skipMissingFont(cleanFont);
      this.showToast(`Skipped font change for "${cleanFont}". Layer kept as-is.`, 'info');
      this.updateInspector();
      this.updateMissingFontsBadge();
    });
    document.getElementById('propFontSize')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { text: { fontSize: this.evalExpr(e.target.value, 16) } }, 'Change Font Size');
    });
    document.getElementById('propFontWeight')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { text: { fontWeight: e.target.value } }, 'Change Font Weight');
    });
    document.getElementById('propLineHeight')?.addEventListener('change', (e) => {
      const lineHeight = this.parseLineHeight(e.target.value, node.text?.fontSize || 16);
      if (lineHeight === undefined) { e.target.value = node.text?.lineHeight ? Math.round(node.text.lineHeight * 100) + '%' : 'Auto'; return; }
      this.engine.updateNode(node.id, { text: { lineHeight } }, 'Change Line Height');
    });
    document.getElementById('propLetterSpacing')?.addEventListener('change', (e) => {
      const letterSpacing = this.evalExpr(String(e.target.value).replace(/px$/i, ''), Number(node.text?.letterSpacing) || 0);
      this.engine.updateNode(node.id, { text: { letterSpacing: Math.round(letterSpacing * 100) / 100 } }, 'Change Letter Spacing');
    });
    document.getElementById('propTextContent')?.addEventListener('change', (e) => {
      this.engine.updateNode(node.id, { text: { content: e.target.value } }, 'Edit Text');
    });
    document.getElementById('propTextColor')?.addEventListener('change', (e) => {
      const color = this.normalizeHexColor(e.target.value, node.text?.color || '#f8fafc');
      this.engine.updateNode(node.id, { text: { color } }, 'Change Text Color');
    });
    document.getElementById('swatchTextColor')?.addEventListener('click', (e) => {
      this.openNodeColorPicker(e.currentTarget, node.text?.color || '#f8fafc', {
        node,
        description: 'Change Text Color',
        preview: color => { node.text.color = color; },
        commit: color => ({ text: { color } })
      });
    });
    document.getElementById('btnAlignLeft')?.addEventListener('click', () => {
      this.engine.updateNode(node.id, { text: { textAlign: 'left' } }, 'Align Text Left');
    });
    document.getElementById('btnAlignCenter')?.addEventListener('click', () => {
      this.engine.updateNode(node.id, { text: { textAlign: 'center' } }, 'Align Text Center');
    });
    document.getElementById('btnAlignRight')?.addEventListener('click', () => {
      this.engine.updateNode(node.id, { text: { textAlign: 'right' } }, 'Align Text Right');
    });

    // 9. Recolor the exact visible properties represented by each selection color.
    document.querySelectorAll('.btn-select-color-matches').forEach(btn => {
      btn.addEventListener('click', () => {
        const entry = selectionColors[Number(btn.dataset.colorIndex)];
        if (!entry) return;
        const pageEntries = collectSelectionColors(page, page.rootIds || [], this.dsRegistry.getAllTokens());
        const matching = pageEntries.find(candidate => candidate.key === entry.key);
        const nodeIds = matching?.nodeIds || entry.nodeIds;
        if (nodeIds.length > 0) {
          this.engine.setSelection(nodeIds);
          this.showToast(`Selected ${nodeIds.length} matching object${nodeIds.length === 1 ? '' : 's'}`, 'info');
        }
      });
    });
    document.querySelectorAll('.btn-recolor-selection-color').forEach(btn => {
      btn.addEventListener('click', async () => {
        const entry = selectionColors[Number(btn.dataset.colorIndex)];
        if (!entry) return;
        const newHex = await this.showPromptModal({
          title: entry.tokenId || entry.tokenName || entry.unresolved ? 'Detach and Recolor Selection' : 'Recolor Selection',
          subtitle: entry.tokenId || entry.tokenName || entry.unresolved
            ? `Replace ${entry.color} locally and detach ${entry.tokenName || 'the linked color resource'} from these selected properties.`
            : `Replace matching ${entry.color} values in the current selection:`,
          defaultValue: entry.color,
          presets: ['#6366F1', '#4F46E5', '#38BDF8', '#10B981', '#F59E0B', '#EF4444', '#FFFFFF', '#0F172A'],
          icon: 'Palette',
          confirmText: 'Replace Color'
        });
        if (!newHex) return;
        const color = this.normalizeHexColor(newHex, '');
        if (!color) {
          this.showToast('Enter a valid HEX color before applying the recolor.', 'error');
          return;
        }
        if (color.toLowerCase() === entry.color.toLowerCase()) return;

        try {
          const updates = buildSelectionColorUpdates(page, entry.targets, color, { detachBindings: Boolean(entry.tokenId || entry.tokenName || entry.unresolved) });
          if (this.engine.updateNodes(updates, 'Recolor Selection')) {
            this.showToast(`Recolored ${entry.count} matching color properties`, 'success');
          }
        } catch (error) {
          this.showToast(`Could not recolor selection: ${error.message}`, 'error');
        }
      });
    });

    document.querySelectorAll('.selection-color-item .paint-swatch, .selection-color-item .selection-color-hex').forEach(el => {
      el.addEventListener('click', () => {
        const idx = el.dataset.colorIndex;
        const btn = document.querySelector(`.btn-recolor-selection-color[data-color-index="${idx}"]`);
        if (btn) btn.click();
      });
    });

    // 10. Instant Export Buttons
    document.getElementById('btnExportSelectionPng')?.addEventListener('click', () => this.exportSelectedAsPng());
    document.getElementById('btnExportSelectionJpg')?.addEventListener('click', () => this.exportSelectedAsRaster('jpg', 1));
    document.getElementById('btnExportSelectionPdf')?.addEventListener('click', () => this.exportSelectedAsRaster('pdf'));
    document.getElementById('btnExportSelectionSvg')?.addEventListener('click', () => this.exportSelectedAsSvg());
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
        this.storage.autosave(this.doc);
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
        this.storage.autosave(this.doc);
        const statusEl = document.getElementById('protoAiStatus');
        if (statusEl) {
          statusEl.innerHTML = `${this.escapeHtml(proposal.summary)} <button id="btnUndoProtoAi" style="margin-left:6px; background:transparent; border:1px solid #38bdf8; color:var(--info-text); border-radius:4px; padding:1px 6px; font-size:10px; cursor:pointer;">Undo</button>`;
          document.getElementById('btnUndoProtoAi')?.addEventListener('click', () => {
            applied.rollback();
            this.storage.autosave(this.doc);
            this.renderPrototypeAdvancedSubmode('ai', container);
          });
        }
      });

      document.getElementById('btnProtoAiRepair')?.addEventListener('click', () => {
        const res = copilot.repairBrokenInteractions();
        this.storage.autosave(this.doc);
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
      this.storage.autosave(this.doc);
    });

    document.getElementById('btnWfDelete')?.addEventListener('click', () => {
      const i = ext.workflows.findIndex(w => w.id === wf.id);
      if (i !== -1) ext.workflows.splice(i, 1);
      this.selectedWorkflowId = null;
      this.storage.autosave(this.doc);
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
          this.storage.autosave(this.doc);
        }
      });
    });

    container.querySelectorAll('.wf-node-type').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.idx);
        if (wf.nodes[idx]) {
          wf.nodes[idx].type = e.target.value;
          wf.nodes[idx].label = LOGIC_NODE_CATALOGUE[e.target.value]?.label || e.target.value;
          this.storage.autosave(this.doc);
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
          this.storage.autosave(this.doc);
        }
      });
    });

    container.querySelectorAll('.btn-wf-del-node').forEach(btn => {
      btn.addEventListener('click', () => {
        const nId = btn.dataset.nodeId;
        wf.nodes = wf.nodes.filter(n => n.id !== nId);
        wf.edges = wf.edges.filter(e => (e.from?.nodeId || e.fromNodeId) !== nId && (e.to?.nodeId || e.toNodeId) !== nId);
        this.storage.autosave(this.doc);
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
      this.storage.autosave(this.doc);
      this.renderWorkflowEditor(wf, ext, container);
    });

    container.querySelectorAll('.btn-wf-del-edge').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        wf.edges.splice(idx, 1);
        this.storage.autosave(this.doc);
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
        this.storage.autosave(this.doc);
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
  initCommandPalette() {
    const modal = document.getElementById('commandPaletteModal');
    const input = document.getElementById('paletteSearchInput');
    const list = document.getElementById('paletteResultsList');
    const btnOpen = document.getElementById('btnOpenCommandPalette');

    btnOpen?.addEventListener('click', () => this.toggleCommandPalette());

    let selectedIdx = 0;

    const renderResults = () => {
      const q = input?.value || '';
      const items = this.palette.search(q);
      if (!list) return;

      if (items.length === 0) {
        list.innerHTML = `<div style="padding: 16px; text-align: center; color: var(--text-dim); font-size: 12px;">No matching commands found.</div>`;
        return;
      }

      list.innerHTML = items.map((item, i) => `
        <div class="palette-result-item ${i === selectedIdx ? 'selected' : ''}" data-index="${i}">
          <div class="palette-result-left">
            <span class="palette-result-icon"><span data-icon="${item.icon}"></span></span>
            <span class="palette-result-title">${item.title}</span>
            <span class="palette-result-category">${item.category}</span>
          </div>
          ${item.shortcut ? `<span class="palette-result-shortcut">${item.shortcut}</span>` : ''}
        </div>
      `).join('');

      document.querySelectorAll('.palette-result-item').forEach(el => {
        el.addEventListener('click', () => {
          const idx = parseInt(el.dataset.index, 10);
          if (items[idx]) {
            modal.style.display = 'none';
            items[idx].action();
          }
        });
      });
    };

    input?.addEventListener('input', () => {
      selectedIdx = 0;
      renderResults();
    });

    input?.addEventListener('keydown', (e) => {
      const items = this.palette.search(input.value);
      if (e.key === 'ArrowDown') {
        selectedIdx = (selectedIdx + 1) % items.length;
        renderResults();
        e.preventDefault();
      } else if (e.key === 'ArrowUp') {
        selectedIdx = (selectedIdx - 1 + items.length) % items.length;
        renderResults();
        e.preventDefault();
      } else if (e.key === 'Enter') {
        if (items[selectedIdx]) {
          modal.style.display = 'none';
          items[selectedIdx].action();
        }
      } else if (e.key === 'Escape') {
        modal.style.display = 'none';
      }
    });

    modal?.addEventListener('click', (e) => {
      if (e.target === modal) modal.style.display = 'none';
    });
  }

  toggleCommandPalette() {
    const modal = document.getElementById('commandPaletteModal');
    const input = document.getElementById('paletteSearchInput');
    if (!modal) return;
    const isVisible = modal.style.display === 'flex';
    modal.style.display = isVisible ? 'none' : 'flex';
    if (!isVisible) {
      if (input) {
        input.value = '';
        input.focus();
      }
      this.initCommandPalette();
    }
  }

  // --- Design System Linter Integration (Section 2.1 & 10) ---
  initLinterModal() {
    const modal = document.getElementById('modalLinter');
    const btnOpen = document.getElementById('btnOpenLinter');
    const btnClose = document.getElementById('btnCloseLinterModal');
    const btnAutoBind = document.getElementById('btnAutoBindAllTokens');
    const btnRescan = document.getElementById('btnRecheckLinter');

    btnOpen?.addEventListener('click', () => this.openLinterModal());
    btnClose?.addEventListener('click', () => { modal.style.display = 'none'; });
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) modal.style.display = 'none';
    });

    btnRescan?.addEventListener('click', () => this.renderLinterResults());

    btnAutoBind?.addEventListener('click', () => {
      const { issues } = this.linter.lint();
      const fixed = this.linter.autoBindAll(issues);
      this.showToast(`<span data-icon="Zap"></span> Successfully auto-bound ${fixed} properties to Design Tokens!`, 'success');
      this.renderLinterResults();
      this.renderAll();
    });
  }

  initImportModal() {
    const modal = document.getElementById('modalImportDesign');
    const dropZone = document.getElementById('importDropZone');
    const fileInput = document.getElementById('externalDesignFileInput');
    const reactFolderInput = document.getElementById('reactProjectFolderInput');
    const btnCommit = document.getElementById('btnCommitImport');
    const btnImportFigmaApi = document.getElementById('btnImportFigmaApi');
    const figmaUrlInput = document.getElementById('figmaApiFileUrl');
    const figmaTokenInput = document.getElementById('figmaApiToken');
    const figmaStatus = document.getElementById('figmaApiStatus');
    const clearFigmaToken = () => {
      if (figmaTokenInput) figmaTokenInput.value = '';
    };
    let pendingImportResult = null;

    dropZone?.addEventListener('click', () => fileInput?.click());
    document.getElementById('btnImportReactFolder')?.addEventListener('click', () => reactFolderInput?.click());
    document.getElementById('btnCloseImportModal')?.addEventListener('click', clearFigmaToken);
    modal?.querySelector('button[onclick*="modalImportDesign"]')?.addEventListener('click', clearFigmaToken);

    btnImportFigmaApi?.addEventListener('click', async () => {
      const fileUrl = figmaUrlInput?.value.trim() || '';
      const accessToken = figmaTokenInput?.value || '';
      pendingImportResult = null;
      if (btnCommit) btnCommit.style.display = 'none';
      if (btnImportFigmaApi) btnImportFigmaApi.disabled = true;
      if (figmaStatus) figmaStatus.textContent = 'Requesting file from Figma...';
      try {
        const { fileKey, fileData } = await fetchFigmaFile(fileUrl, accessToken);
        const result = await this.importer.processImport(fileData, {
          format: 'figma',
          fileName: `${fileKey}.figma.api.json`
        });
        pendingImportResult = result;
        renderFidelityPreview(result);
        if (figmaStatus) figmaStatus.textContent = 'Figma file loaded. Review the fidelity report, then commit the import.';
      } catch (error) {
        if (figmaStatus) figmaStatus.textContent = `Figma import failed: ${error.message}`;
      } finally {
        clearFigmaToken();
        if (btnImportFigmaApi) btnImportFigmaApi.disabled = false;
      }
    });

    dropZone?.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.style.borderColor = '#38bdf8';
      dropZone.style.background = 'rgba(56, 189, 248, 0.1)';
    });

    dropZone?.addEventListener('dragleave', () => {
      dropZone.style.borderColor = '#3b82f6';
      dropZone.style.background = 'rgba(30, 41, 59, 0.4)';
    });

    dropZone?.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.style.borderColor = '#3b82f6';
      dropZone.style.background = 'rgba(30, 41, 59, 0.4)';
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFile(file);
    });

    fileInput?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) handleFile(file);
    });

    reactFolderInput?.addEventListener('change', async () => {
      const sourceFiles = Array.from(reactFolderInput.files || [])
        .filter(file => /\.(?:jsx|tsx|js|ts)$/i.test(file.name))
        .filter(file => !/(?:^|\/)(?:node_modules|dist|build|\.git|coverage)\//i.test(file.webkitRelativePath || file.name))
        .sort((a, b) => {
          const rank = file => /(?:^|\/)src\/App\.(?:tsx|jsx|ts|js)$/i.test(file.webkitRelativePath) ? 0
            : /(?:^|\/)App\.(?:tsx|jsx|ts|js)$/i.test(file.webkitRelativePath) ? 1
              : /(?:^|\/)src\/index\.(?:tsx|jsx|ts|js)$/i.test(file.webkitRelativePath) ? 2 : 3;
          return rank(a) - rank(b) || a.webkitRelativePath.localeCompare(b.webkitRelativePath);
        });
      const totalBytes = sourceFiles.reduce((sum, file) => sum + file.size, 0);
      if (!sourceFiles.length) {
        this.showToast('No React JavaScript or TypeScript source files were found in that folder.', 'error');
        reactFolderInput.value = '';
        return;
      }
      if (sourceFiles.length > 300 || totalBytes > 10 * 1024 * 1024) {
        this.showToast('React folder exceeds the safe static-analysis limit (300 source files or 10 MB).', 'error');
        reactFolderInput.value = '';
        return;
      }

      pendingImportResult = null;
      if (btnCommit) btnCommit.style.display = 'none';
      const candidates = sourceFiles.filter(file => /(?:^|\/)App\.(?:tsx|jsx|ts|js)$/i.test(file.webkitRelativePath))
        .concat(sourceFiles.filter(file => !/(?:^|\/)App\.(?:tsx|jsx|ts|js)$/i.test(file.webkitRelativePath)));
      const failures = [];
      try {
        for (const file of candidates) {
          try {
            const result = await this.importer.processImport(await file.text(), {
              fileName: file.webkitRelativePath || file.name
            });
            pendingImportResult = result;
            renderFidelityPreview(result);
            this.showToast(`Imported static JSX from ${file.webkitRelativePath || file.name}.`, 'success');
            return;
          } catch (error) {
            failures.push(error.message);
          }
        }
        throw new Error(failures[0] || 'No static JSX component could be converted.');
      } catch (error) {
        this.showToast(`Could not import React folder: ${error.message}`, 'error');
      } finally {
        reactFolderInput.value = '';
      }
    });

    const handleFile = async (file) => {
      pendingImportResult = null;
      if (btnCommit) btnCommit.style.display = 'none';
      try {
        const raw = /\.(?:sketch|fig|jam|deck|buzz|site|make|xd)$/i.test(file.name)
          ? await file.arrayBuffer()
          : await file.text();
        const result = await this.importer.processImport(raw, { fileName: file.name });
        pendingImportResult = result;
        renderFidelityPreview(result);
      } catch (err) {
        this.showToast(`Could not process ${file.name}: ${err.message}`, 'error');
      } finally {
        if (fileInput) fileInput.value = '';
      }
    };

    const renderFidelityPreview = (result) => {
      const card = document.getElementById('importFidelityCard');
      const badge = document.getElementById('importFidelityBadge');
      const tag = document.getElementById('importSourceTag');
      const statPages = document.getElementById('statImportPages');
      const statNodes = document.getElementById('statImportNodes');
      const statComps = document.getElementById('statImportComponents');
      const statInters = document.getElementById('statImportInteractions');
      const list = document.getElementById('importPreservedList');

      if (card) card.style.display = 'block';
      if (btnCommit) btnCommit.style.display = 'inline-block';
      if (tag) tag.textContent = result.format.toUpperCase();

      const rep = result.fidelityReport;
      if (badge) {
        badge.textContent = `${rep.overallScore}% ${rep.fidelityTier}`;
        badge.style.background = rep.overallScore >= 90 ? 'rgba(16,185,129,0.15)' : 'rgba(245,158,11,0.15)';
        // Theme-aware text colours, readable on light and dark backgrounds.
        badge.style.color = rep.overallScore >= 90 ? 'var(--status-success-text)' : 'var(--status-warning-text)';
      }

      if (statPages) statPages.textContent = rep.metrics.pageCount;
      if (statNodes) statNodes.textContent = rep.metrics.importedNodeCount;
      if (statComps) statComps.textContent = rep.metrics.componentsCount;
      if (statInters) statInters.textContent = rep.metrics.interactionsCount;

      if (list) {
        const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;'
        })[char]);
        list.innerHTML = `
          <div style="font-weight: 600; color: var(--text-main); margin-bottom: 4px;">Preserved Features:</div>
          ${rep.preservedFeatures.map(f => `<div><span data-icon="Check"></span> ${escapeHtml(f)}</div>`).join('')}
          ${rep.warnings.length > 0 ? `
            <div style="font-weight: 600; color: #fbbf24; margin-top: 8px; margin-bottom: 4px;">Diagnostics & Fallbacks:</div>
            ${rep.warnings.map(w => `<div style="color: var(--text-secondary);"><span data-icon="TriangleAlert"></span> ${escapeHtml(w)}</div>`).join('')}
          ` : ''}
        `;
      }
    };

    // Preset Sample buttons
    document.getElementById('btnSampleSketch')?.addEventListener('click', async () => {
      const sketchSample = {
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
      };
      const result = await this.importer.processImport(sketchSample, { fileName: 'wallet_flow.sketch' });
      pendingImportResult = result;
      renderFidelityPreview(result);
    });

    document.getElementById('btnSampleFigma')?.addEventListener('click', async () => {
      const figmaSample = {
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
      };
      const result = await this.importer.processImport(figmaSample, { fileName: 'treasury.figma.json' });
      pendingImportResult = result;
      renderFidelityPreview(result);
    });

    document.getElementById('btnSampleSvg')?.addEventListener('click', async () => {
      const svgSample = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300">
        <rect x="20" y="20" width="160" height="90" rx="8" fill="#3b82f6" />
        <circle cx="280" cy="80" r="50" fill="#10b981" />
        <text x="20" y="180" font-family="Inter" font-size="20" fill="#ffffff">Vector Illustration</text>
      </svg>`;
      const result = await this.importer.processImport(svgSample, { fileName: 'illustration.svg' });
      pendingImportResult = result;
      renderFidelityPreview(result);
    });

    btnCommit?.addEventListener('click', () => {
      if (pendingImportResult && pendingImportResult.document) {
        const format = pendingImportResult.format;
        const summary = this.mergeImportedDocument(pendingImportResult.document);
        modal.style.display = 'none';
        this.showToast(`Imported ${format.toUpperCase()}: ${summary}. Undo with ⌘Z.`, 'success');
      }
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

  initBulkRenameModal() {
    const modal = document.getElementById('modalBulkRename');
    const form = document.getElementById('formBulkRename');

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const pattern = document.getElementById('bulkRenamePattern')?.value || 'Layer $n';
      const findText = document.getElementById('bulkRenameFind')?.value || '';
      const replaceText = document.getElementById('bulkRenameReplace')?.value || '';

      this.applyBulkRename(pattern, findText, replaceText);
      if (modal) modal.style.display = 'none';
    });
  }

  openLinterModal() {
    const modal = document.getElementById('modalLinter');
    if (!modal) return;
    modal.style.display = 'flex';
    this.renderLinterResults();
  }

  renderLinterResults() {
    const { issues, summary } = this.linter.lint();
    const countTotal = document.getElementById('lintTotalCount');
    const countExact = document.getElementById('lintExactCount');
    const countSpacing = document.getElementById('lintSpacingCount');
    const list = document.getElementById('linterIssuesList');

    if (countTotal) countTotal.textContent = summary.total;
    if (countExact) countExact.textContent = summary.warnings;
    if (countSpacing) countSpacing.textContent = issues.filter(i => i.fixType === 'gap').length;

    if (!list) return;

    if (issues.length === 0) {
      list.innerHTML = `<div style="padding: 24px; text-align: center; color: var(--status-success-text); font-size: 13px;"><span data-icon="Check"></span> Zero design system drift! All colors and spacing are 100% compliant.</div>`;
      return;
    }

    list.innerHTML = issues.map(iss => `
      <div class="linter-issue-card ${iss.severity}">
        <div>
          <div style="font-size: 12px; font-weight: 600; color: var(--text-main);">${iss.nodeName} — ${iss.message}</div>
          <div style="font-size: 10px; color: var(--text-dim); margin-top: 2px;">Rule: ${iss.rule}</div>
        </div>
        <button class="btn-inspector-action btn-bind-single-issue" data-id="${iss.id}" style="width: auto; padding: 4px 10px; font-size: 10px; background: rgba(16, 185, 129, 0.15); color: var(--status-success-text); border-color: rgba(16, 185, 129, 0.3);">
          Bind to ${iss.suggestedToken.name}
        </button>
      </div>
    `).join('');

    document.querySelectorAll('.btn-bind-single-issue').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        const targetIssue = issues.find(i => i.id === id);
        if (targetIssue) {
          this.linter.autoBindAll([targetIssue]);
          this.renderLinterResults();
          this.renderAll();
        }
      });
    });
  }

  // --- Responsive Breakpoints Navigation Bar (Section 2.1 & 7) ---
  initBreakpointBar() {
    const bar = document.getElementById('topBreakpointBar');
    if (!bar) return;
    bar.querySelectorAll('.bp-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        bar.querySelectorAll('.bp-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.switchBreakpoint(btn.dataset.bp);
      });
    });
  }

  switchBreakpoint(mode) {
    const page = this.engine.getActivePage();
    if (!page || page.rootIds.length === 0) return;

    // Look for target frame matching mode, e.g. Desktop 1440 or Mobile 375
    let targetWidth = 1440;
    if (mode === 'tablet') targetWidth = 768;
    if (mode === 'mobile') targetWidth = 375;

    let targetNode = null;
    for (const rid of page.rootIds) {
      const n = page.nodes[rid];
      if (n && n.type === 'frame') {
        if (Math.abs(n.transform.width - targetWidth) < 100) {
          targetNode = n;
          break;
        }
      }
    }

    if (targetNode) {
      this.engine.setSelection([targetNode.id]);
      this.renderer.panX = 100;
      this.renderer.panY = 100;
      this.renderer.render();
      this.updateInspector();
    }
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
    const modal = document.getElementById('modalSpecCoverage');
    const covList = document.getElementById('specCoverageList');
    const ambList = document.getElementById('specAmbiguityList');
    const btnClose = document.getElementById('btnCloseSpecCoverageModal');
    if (!modal) return;

    const esc = v => this.escapeAttr(String(v ?? ''));
    const empty = text => `<div style="font-size: 11px; color: var(--text-muted);">${text}</div>`;
    if (covList) {
      covList.innerHTML = (plan.specCoverage || []).map(c => {
        const ok = c.status === 'covered';
        const color = ok ? '#10b981' : '#ef4444';
        return `
        <div style="padding: 8px 12px; background: ${color}14; border: 1px solid ${color}40; border-radius: 6px; font-size: 11px; display: flex; align-items: center; justify-content: space-between; gap: 12px;">
          <span><span data-icon="${ok ? 'Check' : 'X'}"></span> ${esc(c.requirement)}</span>
          <span style="color: ${color}; font-weight: 600;">${ok ? `Covered (${esc(c.mappedNodeName)})` : 'Not generated'}</span>
        </div>`;
      }).join('') || empty('No requirements found. List them as bullets under a "## Components" heading.');
    }

    if (ambList) {
      ambList.innerHTML = (plan.ambiguities || []).map(a => `
        <div style="padding: 8px 12px; background: rgba(245,158,11,0.08); border: 1px solid rgba(245,158,11,0.25); border-radius: 6px; font-size: 11px;">
          <div style="font-weight: 600; color: var(--status-warning-text);"><span data-icon="TriangleAlert"></span> ${esc(a.topic)}</div>
          <div style="color: var(--text-muted); margin-top: 2px;">${esc(a.assumption)}</div>
        </div>
      `).join('') || empty('No assumptions were needed.');
    }

    modal.style.display = 'flex';
    btnClose?.addEventListener('click', () => { modal.style.display = 'none'; });
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.style.display = 'none'; });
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

    const ctxMenu = document.getElementById('canvasContextMenu');
    if (!ctxMenu) return;

    const selection = this.engine.getSelection();
    const hasSelection = selection.length > 0;
    const hasMultiple = selection.length > 1;
    const hasClipboard = Boolean(this.clipboard && this.clipboard.length > 0);
    const page = this.engine.getActivePage();
    const isSingleFrameOrGroup = selection.length === 1 && (page?.nodes[selection[0]]?.type === 'frame' || page?.nodes[selection[0]]?.type === 'group');

    const setItemState = (id, enabled, text = null, visible = true) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.display = visible ? 'flex' : 'none';
      el.classList.toggle('disabled', !enabled);
      if (text !== null) {
        const span = el.querySelector('span');
        el.firstChild.textContent = text + (span ? ' ' : '');
      }
    };

    const setDividerVisible = (id, visible) => {
      const el = document.getElementById(id);
      if (el) el.style.display = visible ? 'block' : 'none';
    };

    if (!hasSelection) {
      // Empty canvas / background right-click (compact menu)
      setItemState('ctxCut', false, null, false);
      setItemState('ctxCopy', false, null, false);
      setItemState('ctxPaste', hasClipboard, null, true);
      setItemState('ctxPasteHere', hasClipboard && source === 'canvas', null, source === 'canvas');
      setItemState('ctxDuplicate', false, null, false);
      setItemState('ctxDelete', false, null, false);

      setDividerVisible('ctxDivider1', false);
      setItemState('ctxRename', false, null, false);
      setItemState('ctxLock', false, null, false);
      setItemState('ctxHide', false, null, false);

      setDividerVisible('ctxDivider2', false);
      setItemState('ctxGroup', false, null, false);
      setItemState('ctxUngroup', false, null, false);

      setDividerVisible('ctxDivider3', false);
      setItemState('ctxAddAutoLayout', false, null, false);
      setItemState('ctxCreateComponent', false, null, false);

      setDividerVisible('ctxDivider4', false);
      setItemState('ctxBringToFront', false, null, false);
      setItemState('ctxSendToBack', false, null, false);

      setDividerVisible('ctxBooleanDivider', false);
      setItemState('ctxBooleanUnion', false, null, false);
      setItemState('ctxBooleanSubtract', false, null, false);
      setItemState('ctxBooleanIntersect', false, null, false);
      setItemState('ctxBooleanExclude', false, null, false);
      setItemState('ctxFlatten', false, null, false);

      setDividerVisible('ctxDivider5', hasClipboard);
      setItemState('ctxSelectAll', true, null, true);
      setItemState('ctxZoomFit', true, null, true);

      setDividerVisible('ctxDivider6', false);
      setItemState('ctxExportPng', false, null, false);
      setItemState('ctxExportSvg', false, null, false);
    } else {
      // Selection active (full object context menu)
      setItemState('ctxCut', true, null, true);
      setItemState('ctxCopy', true, null, true);
      setItemState('ctxPaste', hasClipboard, null, true);
      setItemState('ctxPasteHere', hasClipboard && source === 'canvas', null, source === 'canvas');
      setItemState('ctxDuplicate', true, null, true);
      setItemState('ctxDelete', true, null, true);

      setDividerVisible('ctxDivider1', true);
      setItemState('ctxRename', true, null, true);

      const allLocked = selection.every(id => page?.nodes[id]?.locked);
      setItemState('ctxLock', true, allLocked ? 'Unlock Selection' : 'Lock Selection', true);

      const allHidden = selection.every(id => page?.nodes[id]?.visible === false);
      setItemState('ctxHide', true, allHidden ? 'Unhide Selection' : 'Hide Selection', true);

      setDividerVisible('ctxDivider2', hasMultiple || isSingleFrameOrGroup);
      setItemState('ctxGroup', hasMultiple, null, hasMultiple);
      setItemState('ctxUngroup', isSingleFrameOrGroup, null, isSingleFrameOrGroup);

      setDividerVisible('ctxDivider3', true);
      setItemState('ctxAddAutoLayout', true, null, true);
      setItemState('ctxCreateComponent', true, null, true);

      setDividerVisible('ctxDivider4', true);
      setItemState('ctxBringToFront', true, null, true);
      setItemState('ctxSendToBack', true, null, true);

      setDividerVisible('ctxBooleanDivider', hasMultiple);
      setItemState('ctxBooleanUnion', hasMultiple, null, hasMultiple);
      setItemState('ctxBooleanSubtract', hasMultiple, null, hasMultiple);
      setItemState('ctxBooleanIntersect', hasMultiple, null, hasMultiple);
      setItemState('ctxBooleanExclude', hasMultiple, null, hasMultiple);
      setItemState('ctxFlatten', true, null, true);

      setDividerVisible('ctxDivider5', true);
      setItemState('ctxSelectAll', true, null, true);
      setItemState('ctxZoomFit', true, null, true);

      setDividerVisible('ctxDivider6', true);
      setItemState('ctxExportPng', true, null, true);
      setItemState('ctxExportSvg', true, null, true);
    }

    ctxMenu.style.display = 'block';

    const menuW = ctxMenu.offsetWidth || 210;
    const menuH = ctxMenu.offsetHeight || 260;

    let posX = clientX;
    let posY = clientY;

    // Viewport-aware horizontal positioning:
    if (posX + menuW > window.innerWidth - 8) {
      posX = Math.max(8, clientX - menuW);
    } else {
      posX = Math.max(8, posX);
    }

    // Viewport-aware vertical positioning:
    if (posY + menuH > window.innerHeight - 8) {
      if (clientY - menuH >= 8) {
        posY = clientY - menuH;
      } else {
        posY = Math.max(8, window.innerHeight - menuH - 8);
      }
    } else {
      posY = Math.max(8, posY);
    }

    ctxMenu.style.left = `${Math.round(posX)}px`;
    ctxMenu.style.top = `${Math.round(posY)}px`;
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

  createComponentFromSelection() {
    const sel = this.engine.getSelection();
    if (sel.length > 0) {
      this.engine.createComponentFromNode(sel[0]);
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
      void this.placeImageFiles(e.dataTransfer.files, { x: (e.clientX - rect.left - panX) / zoom, y: (e.clientY - rect.top - panY) / zoom });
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
    const item = document.getElementById('menuToggleLayoutGrids');
    if (item) item.setAttribute('aria-checked', String(!this.renderer.layoutGridsHidden));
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
    const sel = this.engine.getSelection();
    if (sel.length === 0) {
      this.showToast('Please select one or more layers to rename (⌘R).');
      return;
    }
    const modal = document.getElementById('modalBulkRename');
    if (modal) {
      modal.style.display = 'flex';
      const input = document.getElementById('bulkRenamePattern');
      if (input) {
        input.value = `Layer $n`;
        input.focus();
        input.select();
      }
    } else {
      // Fallback prompt using Figma modal
      (async () => {
        const pattern = await this.showPromptModal({
          title: 'Batch Rename Layers',
          subtitle: `Renaming ${sel.length} layer(s). Use '$n' for sequential numbers:`,
          defaultValue: 'Card / $n',
          presets: ['Card / $n', 'Item $n', 'Row $n', 'Column $N'],
          icon: 'Type',
          confirmText: 'Rename Layers'
        });
        if (pattern) this.applyBulkRename(pattern);
      })();
    }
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
    const modal = document.getElementById('modalImportDesign');
    if (modal) {
      modal.style.display = 'flex';
    } else {
      document.getElementById('externalDesignFileInput')?.click();
    }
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

    this.dsRegistry = new DesignSystemRegistry(this.doc, this.storage);
    this.aiTokenWizard.registry = this.dsRegistry;
    this.responsiveTokenEngine.registry = this.dsRegistry;
    this.compVarExtractor.registry = this.dsRegistry;
    this.compVarExtractor.engine = this.engine;
    this.reactDsImporter.registry = this.dsRegistry;
    this.dsUi.registry = this.dsRegistry;
    this.dsUi.wizard = this.aiTokenWizard;
    this.dsUi.responsive = this.responsiveTokenEngine;
    this.dsUi.extractor = this.compVarExtractor;
    this.dsUi.importer = this.reactDsImporter;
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
    try {
      const report = this.fontManager.scanDocumentForMissingFonts(this.doc, this.engine.activePageId);
      if (report.hasUnskippedMissingFonts && typeof document !== 'undefined' && document.getElementById('modalMissingFonts')) {
        this.openMissingFontsModal();
      }
    } catch (e) {
      // Non-blocking in tests or background loads
    }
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
      const scanStatus = document.getElementById('systemFontsScanStatus');
      if (scanStatus) {
        scanStatus.textContent = res.nativeCount > 0
          ? `${res.totalInstalled} system & web fonts available (${res.nativeCount} local)`
          : `${res.totalInstalled} system & web fonts available`;
      }
    }).catch(() => {});

    // 2. Wire Topbar Missing Fonts Badge
    document.getElementById('btnTopMissingFontsBadge')?.addEventListener('click', () => {
      this.openMissingFontsModal();
    });

    // 3. Wire Missing Fonts Modal Actions
    document.getElementById('btnCloseMissingFontsModal')?.addEventListener('click', () => {
      this.closeMissingFontsModal();
    });

    document.getElementById('btnScanLocalFonts')?.addEventListener('click', async () => {
      const btn = document.getElementById('btnScanLocalFonts');
      const scanStatus = document.getElementById('systemFontsScanStatus');
      if (btn) btn.disabled = true;
      if (scanStatus) scanStatus.textContent = 'Querying system typography...';
      try {
        const res = await this.fontManager.scanSystemFonts({ requestPermission: true });
        this.showToast(`System typography scanned: ${res.totalInstalled} fonts detected.`, 'success');
        if (scanStatus) {
          scanStatus.textContent = `${res.totalInstalled} fonts available (${res.nativeCount} local)`;
        }
        this.openMissingFontsModal();
        this.updateInspector();
      } catch (err) {
        this.showToast(`System font scan: ${err.message}`, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById('btnSkipMissingFonts')?.addEventListener('click', () => {
      const report = this.fontManager.scanDocumentForMissingFonts(this.doc, this.engine.activePageId);
      for (const m of report.missingFonts) {
        this.fontManager.skipMissingFont(m.fontFamily);
      }
      this.showToast('Skipped font changes. All text layers kept as-is.', 'info');
      this.closeMissingFontsModal();
      this.updateInspector();
      this.updateMissingFontsBadge();
    });

    document.getElementById('btnApplyMissingFonts')?.addEventListener('click', () => {
      const selects = document.querySelectorAll('.missing-font-replacement-select');
      let totalReplaced = 0;
      selects.forEach(sel => {
        const missingFont = sel.dataset.missingFont;
        const replacementFont = sel.value;
        if (missingFont && replacementFont && missingFont !== replacementFont) {
          const res = this.fontManager.replaceMissingFont(this.engine, missingFont, replacementFont);
          totalReplaced += res.replacedCount;
        }
      });
      if (totalReplaced > 0) {
        this.showToast(`Successfully replaced fonts across ${totalReplaced} text layer(s)!`, 'success');
        this.renderer.render();
        this.updateInspector();
        this.updateMissingFontsBadge();
      } else {
        this.showToast('No font replacements applied.', 'info');
      }
      this.closeMissingFontsModal();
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
    const report = this.fontManager.scanDocumentForMissingFonts(this.doc, this.engine.activePageId);
    const tbody = document.getElementById('missingFontsTableBody');
    const modal = document.getElementById('modalMissingFonts');
    const summaryText = document.getElementById('missingFontsSummaryText');
    const availableFonts = this.fontManager.getAvailableFonts();

    if (!tbody || !modal) return;

    if (report.missingFonts.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="3" style="text-align: center; padding: 36px 16px; color: var(--status-success-text);">
            <div style="font-size: 24px; margin-bottom: 8px;">✓</div>
            <div style="font-weight: 600; font-size: 13px;">All fonts are available!</div>
            <div style="font-size: 11px; color: var(--text-dim); margin-top: 4px;">Zero missing fonts detected in the current document.</div>
          </td>
        </tr>
      `;
      if (summaryText) summaryText.textContent = 'All fonts installed & available';
      modal.style.display = 'flex';
      return;
    }

    tbody.innerHTML = report.missingFonts.map(m => {
      const isTarget = options.targetFont && options.targetFont.toLowerCase() === m.fontFamily.toLowerCase();
      const suggested = m.suggestedReplacement || 'Inter';

      return `
        <tr style="${isTarget ? 'background: rgba(245, 158, 11, 0.08);' : ''}">
          <td>
            <div class="missing-font-cell-title">
              <span class="missing-font-badge-warning">⚠️ Missing</span>
              <strong>${m.fontFamily}</strong>
            </div>
            ${m.isSkipped ? '<div style="font-size: 10px; color: var(--text-muted); margin-top: 2px;">(Currently skipped)</div>' : ''}
          </td>
          <td>
            <span class="missing-font-cell-count">${m.count} layer${m.count > 1 ? 's' : ''}</span>
          </td>
          <td>
            <select class="missing-font-select missing-font-replacement-select" data-missing-font="${m.fontFamily}">
              <optgroup label="Recommended Replacement">
                <option value="${suggested}" selected>${suggested} (Recommended)</option>
              </optgroup>
              <optgroup label="Installed System Fonts">
                ${availableFonts.systemFonts.map(f => `<option value="${f}" ${f === suggested ? 'selected' : ''}>${f}</option>`).join('')}
              </optgroup>
              <optgroup label="Popular Web Fonts">
                ${availableFonts.webFonts.map(f => `<option value="${f}" ${f === suggested ? 'selected' : ''}>${f}</option>`).join('')}
              </optgroup>
            </select>
          </td>
        </tr>
      `;
    }).join('');

    if (summaryText) {
      summaryText.textContent = `${report.missingFonts.length} missing font family(s) across ${report.totalMissingLayers} text layer(s)`;
    }

    modal.style.display = 'flex';
  }

  closeMissingFontsModal() {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('modalMissingFonts');
    if (modal) modal.style.display = 'none';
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
          stream.innerHTML += `
            <div class="ai-chat-bubble user">${prompt}</div>
            <div class="ai-chat-bubble assistant">${this.pendingAiPlan.explanation}</div>
          `;
          stream.scrollTop = stream.scrollHeight;
        }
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
    const modal = document.getElementById('modalExport');
    if (!modal) return;
    modal.style.display = 'flex';

    const targetSelect = document.getElementById('exportTargetSelect');
    const currentTarget = targetSelect ? targetSelect.value : 'react-vite-ts';
    const isTs = !currentTarget.includes('js');

    const compiler = new ReactCompiler(this.doc, { target: currentTarget, typescript: isTs });
    const compilation = compiler.compile();
    const fileTree = compilation.fileTree;
    this.compiledFiles = fileTree;

    const fileListEl = document.getElementById('exportFileList');
    const viewerEl = document.getElementById('exportCodeViewer');
    fileListEl.innerHTML = '';

    let activeFileName = 'LIVE PREVIEW';

    if (targetSelect && !targetSelect._hasListener) {
      targetSelect._hasListener = true;
      targetSelect.addEventListener('change', () => this.openExportModal());
    }

    const copyBtn = document.getElementById('btnCopyExportCode');
    if (copyBtn) {
      copyBtn.onclick = async () => {
        const code = fileTree[activeFileName];
        if (!code) return;
        try {
          await navigator.clipboard.writeText(code);
          const orig = copyBtn.textContent;
          copyBtn.textContent = '<span data-icon="Check"></span> Copied!';
          setTimeout(() => { copyBtn.textContent = orig; }, 1800);
        } catch (error) {
          this.showToast(`Could not copy code: ${error.message}`, 'error');
        }
      };
    }

    const downloadBtn = document.getElementById('btnDownloadProjectPackage');
    if (downloadBtn) {
      downloadBtn.onclick = () => {
        try {
          const zipBlob = createStoredZip(fileTree);
          const url = URL.createObjectURL(zipBlob);
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = `${this.doc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-react-export.zip`;
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
          this.showToast(`Could not export React project: ${error.message}`, 'error');
        }
      };
    }

    // Live React Preview Tab
    const previewTab = document.createElement('div');
    previewTab.className = 'code-file-item active';
    previewTab.style.color = 'var(--info-text)';
    previewTab.style.fontWeight = 'bold';
    previewTab.textContent = 'LIVE REACT PREVIEW';
    previewTab.addEventListener('click', () => {
      fileListEl.querySelectorAll('.code-file-item').forEach(i => i.classList.remove('active'));
      previewTab.classList.add('active');
      activeFileName = 'LIVE PREVIEW';
      viewerEl.innerHTML = `<iframe srcdoc="${this.escapeAttr(compiler.generateLivePreviewHtml())}" class="preview-iframe" style="height: 100%;"></iframe>`;
    });
    fileListEl.appendChild(previewTab);

    // Diagnostics Tab
    if (compilation.diagnostics) {
      const diagTab = document.createElement('div');
      diagTab.className = 'code-file-item';
      diagTab.style.color = 'var(--purple-text)';
      diagTab.style.fontWeight = '600';
      diagTab.textContent = 'DIAGNOSTICS & AUDIT';
      diagTab.addEventListener('click', () => {
        fileListEl.querySelectorAll('.code-file-item').forEach(i => i.classList.remove('active'));
        diagTab.classList.add('active');
        activeFileName = 'DIAGNOSTICS';
        viewerEl.textContent = JSON.stringify(compilation.diagnostics, null, 2);
      });
      fileListEl.appendChild(diagTab);
    }

    // Source Files
    Object.keys(fileTree).forEach((fname) => {
      const item = document.createElement('div');
      item.className = 'code-file-item';
      item.textContent = fname;
      item.addEventListener('click', () => {
        fileListEl.querySelectorAll('.code-file-item').forEach(i => i.classList.remove('active'));
        item.classList.add('active');
        activeFileName = fname;
        viewerEl.textContent = fileTree[fname];
      });
      fileListEl.appendChild(item);
    });

    previewTab.click();
  }

  openPrototypeModal() {
    const modal = document.getElementById('modalPrototype');
    if (!modal) return;
    modal.style.display = 'flex';
    // Like Figma: play the frame holding the selection, else the page's first flow.
    const page = this.engine.getActivePage();
    let node = page.nodes[this.engine.getSelection()[0]];
    while (node?.parentId && page.nodes[node.parentId]) node = page.nodes[node.parentId];
    const frames = (page.rootIds || []).map(id => page.nodes[id]).filter(n => n?.type === 'frame');
    const start = node?.type === 'frame' ? node : frames.find(f => f.isFlowStart) || frames[0];
    this.prototype.startFlow(start?.id || null);

    const iframe = document.getElementById('protoPreviewIframe');
    if (iframe) {
      iframe.srcdoc = this.prototype.generatePrototypeHtml();
    }

    const updateDynamicBadge = () => {
      const st = this.dynamicPreview.getState();
      const badge = document.getElementById('protoModalViewportBadge');
      if (badge) {
        badge.textContent = `${st.viewport.widthCssPx}×${st.viewport.heightCssPx} • ${st.activeBreakpoint?.id || 'custom'} (${st.scaleLabel})`;
      }
    };
    updateDynamicBadge();

    const scaleSel = document.getElementById('protoModalScaleMode');
    if (scaleSel) {
      scaleSel.value = this.dynamicPreview.scaleMode;
      scaleSel.onchange = () => {
        this.dynamicPreview.setScaleMode(scaleSel.value);
        updateDynamicBadge();
      };
    }

    const rotateBtn = document.getElementById('btnProtoModalRotate');
    if (rotateBtn) {
      rotateBtn.onclick = async () => {
        const nextOrient = this.dynamicPreview.orientation === 'portrait' ? 'landscape' : 'portrait';
        await this.dynamicPreview.setOrientation(nextOrient);
        const bezel = document.getElementById('deviceBezel');
        const vp = this.dynamicPreview.getViewport();
        if (bezel && this.dynamicPreview.activeProfileId !== 'responsive') {
          bezel.style.width = `${vp.widthCssPx}px`;
          bezel.style.height = `${vp.heightCssPx}px`;
        }
        updateDynamicBadge();
      };
    }

    document.querySelectorAll('.btn-device-switch').forEach(btn => {
      btn.onclick = async () => {
        document.querySelectorAll('.btn-device-switch').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const device = btn.dataset.device;
        this.prototype.setDevice(device);
        const profileMap = { desktop: 'desktop_hd', tablet: 'ipad_pro', iphone16: 'iphone16', pixel9: 'pixel9', responsive: 'responsive' };
        await this.dynamicPreview.setProfile(profileMap[device] || 'responsive');
        updateDynamicBadge();
        const bezel = document.getElementById('deviceBezel');
        if (bezel) {
          if (device === 'mobile' || device === 'iphone16') {
            bezel.style.width = '393px';
            bezel.style.height = '852px';
            bezel.className = 'device-bezel mobile';
          } else if (device === 'pixel9') {
            bezel.style.width = '412px';
            bezel.style.height = '923px';
            bezel.className = 'device-bezel mobile';
          } else if (device === 'tablet') {
            bezel.style.width = '768px';
            bezel.style.height = '840px';
            bezel.className = 'device-bezel tablet';
          } else if (device === 'responsive') {
            bezel.style.width = '100%';
            bezel.style.height = '100%';
            bezel.className = 'device-bezel responsive';
          } else {
            bezel.style.width = '100%';
            bezel.style.height = '100%';
            bezel.className = 'device-bezel desktop';
          }
        }
      };
    });
  }

  refreshOpenPrototypePreview() {
    const modal = document.getElementById('modalPrototype');
    const iframe = document.getElementById('protoPreviewIframe');
    if (!modal || modal.style.display === 'none' || !iframe) return;
    iframe.srcdoc = this.prototype.generatePrototypeHtml();
  }

  /** ? and Help › Keyboard Shortcuts: the Help Center's shortcuts page (src/ui/help_center.js). */
  showShortcutModal() {
    this.openHelpCenter?.('shortcuts');
  }

  closeModal(modalId) {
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

  // First visit: follow the operating system's light/dark and contrast settings.
  systemTheme() {
    if (typeof window === 'undefined' || !window.matchMedia) return 'axiom-dark';
    if (window.matchMedia('(prefers-contrast: more)').matches) return 'high-contrast';
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'axiom-light' : 'axiom-dark';
  }

  toggleTheme(forcedTheme) {
    const themes = ['axiom-dark', 'axiom-light', 'high-contrast'];
    let next;
    if (forcedTheme && themes.includes(forcedTheme)) {
      next = forcedTheme;
    } else {
      const current = (typeof localStorage !== 'undefined' ? localStorage.getItem('designforge_theme') : null) || this.systemTheme();
      const idx = themes.indexOf(current);
      next = themes[(idx + 1) % themes.length];
    }
    
    if (typeof document !== 'undefined') {
      document.body.classList.remove('theme-axiom-dark', 'theme-axiom-light', 'theme-high-contrast', 'theme-dark', 'theme-light');
      document.body.classList.add(`theme-${next}`);
      if (next === 'axiom-light') document.body.classList.add('theme-light');
      if (next === 'axiom-dark') document.body.classList.add('theme-dark');
      if (typeof localStorage !== 'undefined') localStorage.setItem('designforge_theme', next);
    }
    // The UI theme is a preference of this browser, not part of the design:
    // it must not touch the document's colours or tokens.
    if (typeof document !== 'undefined') {
      document.documentElement.style.colorScheme = next === 'axiom-light' ? 'light' : 'dark';
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', next === 'axiom-light' ? 'light' : 'dark');
    }

    const btn = document.getElementById('btnToggleTheme');
    if (btn) {
      const themeIcon = btn.querySelector('#themeModeIcon');
      if (themeIcon) {
        themeIcon.dataset.icon = next === 'axiom-light' ? 'Sun' : (next === 'high-contrast' ? 'Eye' : 'Moon');
        mountLucideIcons(btn);
      }
      const label = { 'axiom-dark': 'Dark', 'axiom-light': 'Light', 'high-contrast': 'High contrast' }[next];
      btn.title = `Theme: ${label}. Click to switch`;
      btn.setAttribute('aria-label', `Theme: ${label}. Switch theme`);
    }
    this.renderer.render();
    this.updateRulers?.();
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

    // 1. Universal Prompt Modal Event Listeners
    const modalBackdrop = document.getElementById('figmaPromptModal');
    const closeBtn = document.getElementById('btnFigmaPromptClose');
    const cancelBtn = document.getElementById('btnFigmaPromptCancel');
    const confirmBtn = document.getElementById('btnFigmaPromptConfirm');
    const textInput = document.getElementById('figmaPromptTextInput');
    const textArea = document.getElementById('figmaPromptTextArea');

    const closeModal = (resolvedVal = null) => {
      if (modalBackdrop) {
        modalBackdrop.classList.remove('active');
        modalBackdrop.setAttribute('aria-hidden', 'true');
      }
      if (this._promptModalResolver) {
        this._promptModalResolver(resolvedVal);
        this._promptModalResolver = null;
      }
    };

    closeBtn?.addEventListener('click', () => closeModal(null));
    cancelBtn?.addEventListener('click', () => closeModal(null));
    modalBackdrop?.addEventListener('click', (e) => {
      if (e.target === modalBackdrop) closeModal(null);
    });

    const submitPrompt = () => {
      const activeInput = textArea?.style.display !== 'none' ? textArea : textInput;
      const val = activeInput?.value?.trim() ?? '';
      closeModal(val);
    };

    confirmBtn?.addEventListener('click', submitPrompt);

    textInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitPrompt();
      } else if (e.key === 'Escape') {
        closeModal(null);
      }
    });

    textArea?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        submitPrompt();
      } else if (e.key === 'Escape') {
        closeModal(null);
      }
    });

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
        const cmdModal = document.getElementById('commandPaletteModal');
        if (cmdModal && cmdModal.style.display !== 'none') {
          cmdModal.style.display = 'none';
        }
        const aiBar = document.getElementById('figmaAiFloatingBar');
        if (aiBar && aiBar.classList.contains('active')) {
          aiBar.classList.remove('active');
        }
        const exportModal = document.getElementById('modalExport');
        if (exportModal && exportModal.style.display !== 'none') {
          exportModal.style.display = 'none';
        }
        // Close the prompt dialog the way its Cancel button does. (Setting an
        // inline display:none here used to hide every later prompt for good.)
        const promptModal = document.getElementById('figmaPromptModal');
        if (promptModal?.classList.contains('active')) {
          document.getElementById('btnFigmaPromptCancel')?.click();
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

  showPromptModal(options = {}) {
    return new Promise((resolve) => {
      if (typeof document === 'undefined') return resolve(null);
      this._promptModalResolver = resolve;

      const modalBackdrop = document.getElementById('figmaPromptModal');
      const titleEl = document.getElementById('figmaPromptTitle');
      const subtitleEl = document.getElementById('figmaPromptSubtitle');
      const iconEl = document.getElementById('figmaPromptIcon');
      const textInput = document.getElementById('figmaPromptTextInput');
      const textArea = document.getElementById('figmaPromptTextArea');
      const confirmLabel = document.getElementById('figmaPromptConfirmLabel');
      const presetsContainer = document.getElementById('figmaPromptPresetsContainer');
      const presetsList = document.getElementById('figmaPromptPresetsList');

      if (titleEl) titleEl.textContent = options.title || 'Input Required';
      if (subtitleEl) subtitleEl.textContent = options.subtitle || 'Please enter a value:';
      if (iconEl) {
        const promptIcon = iconEl.querySelector('[data-icon]');
        if (promptIcon) promptIcon.dataset.icon = options.icon || 'Pencil';
      }
      if (confirmLabel) confirmLabel.textContent = options.confirmText || 'Apply';

      const isMultiline = Boolean(options.multiline);
      if (textInput) {
        textInput.style.display = isMultiline ? 'none' : 'block';
        textInput.value = options.defaultValue || '';
        textInput.placeholder = options.placeholder || '';
      }
      if (textArea) {
        textArea.style.display = isMultiline ? 'block' : 'none';
        textArea.value = options.defaultValue || '';
        textArea.placeholder = options.placeholder || '';
      }

      // Presets
      if (presetsContainer && presetsList) {
        if (Array.isArray(options.presets) && options.presets.length > 0) {
          presetsContainer.style.display = 'flex';
          presetsList.innerHTML = options.presets.map(p => `<button class="figma-preset-chip" type="button">${p}</button>`).join('');
          presetsList.querySelectorAll('.figma-preset-chip').forEach(chip => {
            chip.addEventListener('click', () => {
              const activeInput = isMultiline ? textArea : textInput;
              if (activeInput) {
                activeInput.value = chip.textContent;
                activeInput.focus();
              }
            });
          });
        } else {
          presetsContainer.style.display = 'none';
          presetsList.innerHTML = '';
        }
      }

      if (modalBackdrop) {
        modalBackdrop.classList.add('active');
        modalBackdrop.setAttribute('aria-hidden', 'false');
      }

      setTimeout(() => {
        const activeInput = isMultiline ? textArea : textInput;
        if (activeInput) {
          activeInput.focus();
          if (activeInput.select) activeInput.select();
        }
      }, 50);
    });
  }

  showToast(message, type = 'info', duration = 3000) {
    if (typeof document === 'undefined') return;
    const container = document.getElementById('figmaToastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `figma-toast toast-${type}`;
    const icon = type === 'success' ? 'Check' : (type === 'error' ? 'TriangleAlert' : (type === 'warning' ? 'TriangleAlert' : 'Info'));

    toast.innerHTML = `
      <span class="figma-toast-icon"><span data-icon="${icon}"></span></span>
      <span class="figma-toast-msg">${message}</span>
      <button class="figma-toast-close" title="Dismiss"><span data-icon="X"></span></button>
    `;

    toast.querySelector('.figma-toast-close')?.addEventListener('click', () => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px) scale(0.95)';
      setTimeout(() => toast.remove(), 200);
    });

    container.appendChild(toast);

    setTimeout(() => {
      if (toast.parentElement) {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(10px) scale(0.95)';
        setTimeout(() => toast.remove(), 200);
      }
    }, duration);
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

    // 4. Mobile Live Preview QR Modal (Blueprint Section 11)
    document.getElementById('btnMobilePreviewQr')?.addEventListener('click', () => {
      this.openMobilePreviewQrModal();
    });
    document.getElementById('btnCloseMobilePreviewQr')?.addEventListener('click', () => {
      const modal = document.getElementById('modalMobilePreviewQr');
      if (modal) modal.style.display = 'none';
    });
    document.getElementById('btnCopyMobilePreviewLink')?.addEventListener('click', () => {
      const text = document.getElementById('modalQrUrlText')?.textContent;
      if (text) {
        navigator.clipboard?.writeText(text);
        const btn = document.getElementById('btnCopyMobilePreviewLink');
        if (btn) {
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = 'Copy Link'; }, 2000);
        }
      }
    });
    document.getElementById('btnOpenMobilePreviewInTab')?.addEventListener('click', () => {
      const text = document.getElementById('modalQrUrlText')?.textContent;
      if (text) window.open(text, '_blank');
    });

    // 5. Restore Saved Theme
    const savedTheme = (typeof localStorage !== 'undefined' ? localStorage.getItem('designforge_theme') : null) || this.systemTheme();
    this.toggleTheme(savedTheme);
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

  async openMobilePreviewQrModal() {
    const modal = document.getElementById('modalMobilePreviewQr');
    const container = document.getElementById('modalQrSvgContainer');
    const urlText = document.getElementById('modalQrUrlText');
    if (!modal) return;
    modal.style.display = 'flex';

    if (container) container.innerHTML = '<div style="color: var(--text-muted); font-size: 12px;">Generating preview session...</div>';

    try {
      const res = await fetch('/api/preview/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: this.doc.name,
          documentSnapshot: this.doc
        })
      });
      const data = await res.json();
      if (data.success && data.previewUrl) {
        const fullUrl = `${window.location.origin}${data.previewUrl}`;
        const svg = generateQRCodeSVG(fullUrl, { size: 200, padding: 2 });
        if (container) container.innerHTML = svg;
        if (urlText) urlText.textContent = fullUrl;
      } else {
        throw new Error(data.error || 'Failed to initialize preview session');
      }
    } catch (err) {
      console.warn('Preview session generation note, using direct URL:', err.message);
      const fallbackUrl = `${window.location.origin}/preview.html`;
      const svg = generateQRCodeSVG(fallbackUrl, { size: 200, padding: 2 });
      if (container) container.innerHTML = svg;
      if (urlText) urlText.textContent = fallbackUrl;
    }
  }


  async openShareModal() {
    const modal = document.getElementById('modalShare');
    if (!modal) return;
    modal.style.display = 'flex';

    const input = document.getElementById('shareLinkInput');
    const select = document.getElementById('sharePermissionSelect');

    const updateShareLink = async () => {
      if (input && this.collabClient) {
        input.value = 'Generating secure environment-aware share link...';
        const role = select?.value || 'editor';
        const { url, error } = await this.collabClient.generateShareLink(role);
        input.value = url || error;
        input.setAttribute('aria-invalid', url ? 'false' : 'true');
        const copy = document.getElementById('btnCopyShareLink');
        if (copy) copy.disabled = !url;
      }
    };

    updateShareLink();
    select?.addEventListener('change', updateShareLink);
    this.collabClient?.updateCollaboratorRoster();

    document.getElementById('btnCloseShareModal')?.addEventListener('click', () => {
      modal.style.display = 'none';
    }, { once: true });

    document.getElementById('btnCopyShareLink')?.addEventListener('click', () => {
      if (input) {
        input.select();
        navigator.clipboard?.writeText(input.value);
        const btn = document.getElementById('btnCopyShareLink');
        if (btn) {
          btn.innerHTML = '<span data-icon="Check"></span> Copied!';
          setTimeout(() => { btn.textContent = 'Copy Link'; }, 2000);
        }
      }
    });
  }

  openLearnCenter() {
    const modal = document.getElementById('modalLearnCenter');
    if (!modal) return;
    modal.style.display = 'flex';
    this.renderLearnCenter();

    // Tab buttons inside Learn Center
    const tabVideos = document.getElementById('learnTabBtnVideos');
    const tabExercises = document.getElementById('learnTabBtnExercises');
    const tabDocs = document.getElementById('learnTabBtnDocs');
    const viewVideos = document.getElementById('learnViewVideos');
    const viewExercises = document.getElementById('learnViewExercises');
    const viewDocs = document.getElementById('learnViewDocs');

    tabVideos?.addEventListener('click', () => {
      tabVideos.classList.add('active');
      tabExercises?.classList.remove('active');
      tabDocs?.classList.remove('active');
      if (viewVideos) viewVideos.style.display = 'flex';
      if (viewExercises) viewExercises.style.display = 'none';
      if (viewDocs) viewDocs.style.display = 'none';
    });

    tabExercises?.addEventListener('click', () => {
      tabExercises.classList.add('active');
      tabVideos?.classList.remove('active');
      tabDocs?.classList.remove('active');
      if (viewExercises) viewExercises.style.display = 'flex';
      if (viewVideos) viewVideos.style.display = 'none';
      if (viewDocs) viewDocs.style.display = 'none';
    });

    tabDocs?.addEventListener('click', () => {
      tabDocs.classList.add('active');
      tabVideos?.classList.remove('active');
      tabExercises?.classList.remove('active');
      if (viewDocs) viewDocs.style.display = 'flex';
      if (viewVideos) viewVideos.style.display = 'none';
      if (viewExercises) viewExercises.style.display = 'none';
    });

    document.getElementById('btnCloseLearnCenterModal')?.addEventListener('click', () => {
      modal.style.display = 'none';
    }, { once: true });

    document.getElementById('btnStartTourFromLearn')?.addEventListener('click', () => {
      modal.style.display = 'none';
      this.startGuidedTour();
    });
  }

  renderLearnCenter() {
    const stats = this.learning.getProgressStats();
    const percentEl = document.getElementById('learnProgressPercent');
    const barEl = document.getElementById('learnProgressBar');
    if (percentEl) percentEl.textContent = `${stats.percentage}%`;
    if (barEl) barEl.style.width = `${stats.percentage}%`;

    // Render Video Tutorials
    const vidList = document.getElementById('learnViewVideos');
    if (vidList) {
      vidList.innerHTML = YOUTUBE_TUTORIALS.map(t => {
        const watched = this.learning.isTutorialWatched(t.id);
        return `
          <div style="display: flex; gap: 14px; padding: 14px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
            <div style="font-size: 24px;"><span data-icon="Play"></span></div>
            <div style="flex: 1;">
              <div style="display: flex; align-items: center; justify-content: space-between;">
                <h4 style="margin: 0 0 4px 0; font-size: 13px; color: var(--text-main);">${t.title}</h4>
                <span style="font-size: 11px; color: var(--info-text); background: rgba(56,189,248,0.12); padding: 2px 6px; border-radius: 4px;">${t.duration}</span>
              </div>
              <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 6px;">By ${t.creator} • Topic: <strong>${t.feature}</strong></div>
              <p style="font-size: 11px; line-height: 1.4; color: var(--text-secondary); margin: 0 0 10px 0;">${t.topics}</p>
              <div style="display: flex; align-items: center; gap: 12px;">
                <a href="${t.url}" target="_blank" rel="noopener" style="font-size: 11px; color: #a855f7; text-decoration: none; font-weight: 600;">Watch on YouTube <span data-icon="ArrowUpRight"></span></a>
                <label style="font-size: 11px; color: var(--text-muted); cursor: pointer; display: flex; align-items: center; gap: 4px;">
                  <input type="checkbox" class="cb-learn-tutorial" data-id="${t.id}" ${watched ? 'checked' : ''}>
                  Mark Completed
                </label>
              </div>
            </div>
          </div>
        `;
      }).join('');

      vidList.querySelectorAll('.cb-learn-tutorial').forEach(cb => {
        cb.onchange = (e) => {
          this.learning.toggleTutorial(e.target.dataset.id);
          this.renderLearnCenter();
        };
      });
    }

    // Render Practice Exercises
    const exList = document.getElementById('learnViewExercises');
    if (exList) {
      exList.innerHTML = PRACTICE_EXERCISES.map(ex => {
        const done = this.learning.isExerciseCompleted(ex.id);
        const badgeColor = ex.level === 'Beginner' ? '#10b981' : ex.level === 'Intermediate' ? '#38bdf8' : '#f59e0b';
        return `
          <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
            <div style="flex: 1; padding-right: 16px;">
              <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px;">
                <span style="font-size: 10px; font-weight: 700; color: ${badgeColor}; border: 1px solid ${badgeColor}; padding: 1px 5px; border-radius: 3px;">${ex.level}</span>
                <strong style="font-size: 12px; color: var(--text-main);">${ex.title}</strong>
              </div>
              <p style="font-size: 11px; color: var(--text-muted); margin: 0 0 6px 0;">${ex.desc}</p>
              <div style="display: flex; gap: 6px;">
                ${ex.skills.map(s => `<span style="font-size: 10px; background: rgba(255,255,255,0.06); padding: 2px 6px; border-radius: 4px; color: var(--text-secondary);">${s}</span>`).join('')}
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 10px;">
              <button class="menu-dropdown-btn-sm btn-load-exercise" data-action="${ex.templateAction}" style="font-size: 11px; color: var(--info-text);">Load Template</button>
              <input type="checkbox" class="cb-learn-exercise" data-id="${ex.id}" ${done ? 'checked' : ''} title="Mark exercise completed">
            </div>
          </div>
        `;
      }).join('');

      exList.querySelectorAll('.cb-learn-exercise').forEach(cb => {
        cb.onchange = (e) => {
          this.learning.toggleExercise(e.target.dataset.id);
          this.renderLearnCenter();
        };
      });

      exList.querySelectorAll('.btn-load-exercise').forEach(btn => {
        btn.onclick = (e) => {
          this.loadExerciseTemplate(e.target.dataset.action);
          document.getElementById('modalLearnCenter').style.display = 'none';
        };
      });
    }

    // Render Documentation
    const docList = document.getElementById('learnViewDocs');
    if (docList) {
      docList.innerHTML = OFFICIAL_DOCS.map(d => `
        <div style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; background: rgba(255,255,255,0.02); border-radius: 6px; border: 1px solid rgba(255,255,255,0.06);">
          <div>
            <span style="font-size: 11px; font-weight: 700; color: #a855f7; margin-right: 8px;">[${d.section}]</span>
            <span style="font-size: 12px; color: var(--text-main);">${d.title}</span>
          </div>
          <a href="${d.url}" target="_blank" rel="noopener" style="font-size: 11px; color: var(--info-text); text-decoration: none;">Read Docs <span data-icon="ArrowUpRight"></span></a>
        </div>
      `).join('');
    }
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
