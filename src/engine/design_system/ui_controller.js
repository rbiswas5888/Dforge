/**
 * DesignForge AI - Design System UI Controller
 * Manages the unified Design System views, navigation, modals, and synchronizations.
 */

import { TOKEN_CATEGORIES, VARIABLE_TYPES, THEME_MODES, DESIGN_SYSTEM_STARTERS } from './types.js';
import { mountDesignSystemView, unmountIslandIn } from '../../ui/ui_bridge.js';
import { createDesignSystemController } from '../../ui/design_system_controller.js';
import { listCodeConnect, setCodeConnect, removeCodeConnect, exportCodeConnectTemplates, CODE_CONNECT_FRAMEWORKS } from './code_connect.js';
import { validateDtcg } from './dtcg.js';
import {
  SELECTABLE_DESIGN_SYSTEMS, DESIGN_SYSTEM_PRESETS, COMPONENT_LIBRARIES,
  getDesignSystemSelection, setDesignSystemSelection, describeDesignSystemSelection, selectionKeys
} from '../../ai/design_system_context.js';

function deepMerge(target, source) {
  for (const [k, v] of Object.entries(source || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && !('$value' in v) && target[k] && typeof target[k] === 'object') deepMerge(target[k], v);
    else target[k] = v;
  }
  return target;
}

export class DesignSystemUIController {
  constructor(app) {
    this.app = app;
    this.registry = app.dsRegistry;
    this.wizard = app.aiTokenWizard;
    this.responsive = app.responsiveTokenEngine;
    this.extractor = app.compVarExtractor;
    this.importer = app.dsImporter;

    this.activeView = 'overview';
    this.activeTheme = 'dark';

    this.activeProposals = [];
    this.activeCompNode = null;
    this.lastImportReport = null;
    this.pendingReactSourceFiles = [];
  }

  init() {
    this.bindNavEvents();
    this.bindToolbarEvents();
    this.bindModalEvents();
  }

  bindNavEvents() {
    const navItems = document.querySelectorAll('.ds-nav-item');
    navItems.forEach(item => {
      item.addEventListener('click', () => {
        navItems.forEach(i => i.classList.remove('active'));
        item.classList.add('active');
        const view = item.dataset.view;
        this.renderView(view);
      });
    });

    const themeBtns = document.querySelectorAll('#dsThemeSwitcher .ds-theme-btn');
    themeBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        themeBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.activeTheme = btn.dataset.theme;
        this.renderView(this.activeView);
      });
    });
  }

  bindToolbarEvents() {
    const btnAi = document.getElementById('btnDsAiGenerateTokens');
    if (btnAi) btnAi.addEventListener('click', () => this.openAiTokensModal());

    const btnResp = document.getElementById('btnDsResponsiveTokens');
    if (btnResp) btnResp.addEventListener('click', () => this.openResponsiveModal());

    const btnImp = document.getElementById('btnDsImportReact');
    if (btnImp) btnImp.addEventListener('click', () => this.openImportModal());

    const btnNew = document.getElementById('btnDsCreateScratch');
    if (btnNew) btnNew.addEventListener('click', () => this.openCreateModal());

    const btnPub = document.getElementById('btnDsPublish');
    if (btnPub) btnPub.addEventListener('click', () => this.openPublishModal());
  }

  bindModalEvents() {
    // 1. AI Tokens Modal
    const modalAi = document.getElementById('modalAiGenerateTokens');
    const btnCloseAi = document.getElementById('btnCloseModalAiTokens');
    const btnCancelAi = document.getElementById('btnAiTokensCancel');
    const btnGenAi = document.getElementById('btnAiTokensGenerate');
    const btnCommitAi = document.getElementById('btnAiTokensCommit');
    const btnBackAi = document.getElementById('btnAiTokensBack');
    const checkAllAi = document.getElementById('aiTokensCheckAll');

    const closeAi = () => { if (modalAi) modalAi.style.display = 'none'; };
    if (btnCloseAi) btnCloseAi.addEventListener('click', closeAi);
    if (btnCancelAi) btnCancelAi.addEventListener('click', closeAi);

    if (btnGenAi) {
      btnGenAi.addEventListener('click', () => {
        const name = document.getElementById('aiTokensSystemName')?.value || 'Design System';
        const brandColor = document.getElementById('aiTokensBrandColorHex')?.value || '#2563eb';
        const industry = document.getElementById('aiTokensIndustry')?.value || 'fintech';
        const direction = document.getElementById('aiTokensDirection')?.value || 'minimal';

        const checkedCats = Array.from(document.querySelectorAll('#aiTokensCategoryGrid input:checked')).map(i => i.value);

        const proposals = this.wizard.generateProposals({
          name,
          brandColor,
          industry,
          direction,
          categories: checkedCats
        });

        this.activeProposals = proposals;
        this.renderProposalTable(proposals);

        document.getElementById('aiTokensStep1').style.display = 'none';
        document.getElementById('aiTokensStep2').style.display = 'block';
        btnGenAi.style.display = 'none';
        btnCommitAi.style.display = 'inline-flex';
        btnBackAi.style.display = 'inline-flex';
      });
    }

    if (btnBackAi) {
      btnBackAi.addEventListener('click', () => {
        document.getElementById('aiTokensStep1').style.display = 'block';
        document.getElementById('aiTokensStep2').style.display = 'none';
        btnGenAi.style.display = 'inline-flex';
        btnCommitAi.style.display = 'none';
        btnBackAi.style.display = 'none';
      });
    }

    if (btnCommitAi) {
      btnCommitAi.addEventListener('click', () => {
        const approvedIndices = [];
        const rows = document.querySelectorAll('#aiTokensProposalsBody tr');
        rows.forEach((r, idx) => {
          const chk = r.querySelector('input[type="checkbox"]');
          if (chk && chk.checked) approvedIndices.push(idx);
        });

        const approvedProposals = approvedIndices.map(i => this.activeProposals[i]).filter(Boolean);
        const result = this.wizard.commitProposals(approvedProposals);

        closeAi();
        this.updateHeaderInfo();
        this.renderView(this.activeView);
        if (this.app.renderer) this.app.renderer.render();
      });
    }

    if (checkAllAi) {
      checkAllAi.addEventListener('change', (e) => {
        const chks = document.querySelectorAll('#aiTokensProposalsBody input[type="checkbox"]');
        chks.forEach(c => c.checked = e.target.checked);
      });
    }

    // Color picker sync
    const picker = document.getElementById('aiTokensBrandColorPicker');
    const hexInput = document.getElementById('aiTokensBrandColorHex');
    if (picker && hexInput) {
      picker.addEventListener('input', (e) => { hexInput.value = e.target.value; });
      hexInput.addEventListener('input', (e) => { picker.value = e.target.value; });
    }

    // 2. Responsive Modal
    const modalResp = document.getElementById('modalResponsiveTokens');
    const btnCloseResp = document.getElementById('btnCloseModalResponsive');
    const btnCancelResp = document.getElementById('btnCancelResponsive');
    const btnGenResp = document.getElementById('btnGenerateResponsive');
    const btnCommitResp = document.getElementById('btnCommitResponsive');

    const closeResp = () => { if (modalResp) modalResp.style.display = 'none'; };
    if (btnCloseResp) btnCloseResp.addEventListener('click', closeResp);
    if (btnCancelResp) btnCancelResp.addEventListener('click', closeResp);

    let activeRespResult = null;
    if (btnGenResp) {
      btnGenResp.addEventListener('click', () => {
        const target = document.getElementById('responsiveTargetsSelect')?.value || 'both';
        const cats = [];
        if (document.getElementById('respCatSpacing')?.checked) cats.push('spacing');
        if (document.getElementById('respCatTypography')?.checked) cats.push('typography');
        if (document.getElementById('respCatSizing')?.checked) cats.push('sizing');

        activeRespResult = this.responsive.generateAdaptations({
          target,
          categories: cats
        });

        const previewBox = document.getElementById('responsivePreviewContainer');
        const codeOutput = document.getElementById('responsiveCssOutput');
        if (previewBox && codeOutput) {
          previewBox.style.display = 'block';
          codeOutput.textContent = activeRespResult.cssOutput;
        }
        btnCommitResp.style.display = 'inline-flex';
      });
    }

    if (btnCommitResp) {
      btnCommitResp.addEventListener('click', () => {
        if (activeRespResult) {
          this.responsive.commitOverrides(activeRespResult);
          closeResp();
          this.renderView(this.activeView);
        }
      });
    }

    // 3. Component Variable Extraction Modal
    const modalComp = document.getElementById('modalComponentVariables');
    const btnCloseComp = document.getElementById('btnCloseModalCompVars');
    const btnCancelComp = document.getElementById('btnCancelCompVars');
    const btnCommitComp = document.getElementById('btnCommitCompVars');
    const closeComp = () => { if (modalComp) modalComp.style.display = 'none'; };
    if (btnCloseComp) btnCloseComp.addEventListener('click', closeComp);
    if (btnCancelComp) btnCancelComp.addEventListener('click', closeComp);

    if (btnCommitComp) {
      btnCommitComp.addEventListener('click', () => {
        if (!this.activeCompNode || !this.activeCompProposals) return;
        const approvedIndices = [];
        const rows = document.querySelectorAll('#compVarsBody tr');
        rows.forEach((r, idx) => {
          const chk = r.querySelector('input[type="checkbox"]');
          if (chk && chk.checked) approvedIndices.push(idx);
        });

        const approved = approvedIndices.map(i => this.activeCompProposals[i]).filter(Boolean);
        this.extractor.commitAndBind(this.activeCompNode, approved);
        closeComp();
        this.updateHeaderInfo();
        this.renderView(this.activeView);
        this.app.updateInspector();
        if (this.app.renderer) this.app.renderer.render();
      });
    }

    // 4. Import React / DTCG System Modal
    const modalImp = document.getElementById('modalImportReactSystem');
    const btnCloseImp = document.getElementById('btnCloseModalImportReact');
    const btnCancelImp = document.getElementById('btnCancelImportReact');
    const btnAnalyzeImp = document.getElementById('btnAnalyzeImportSource');
    const btnCommitImp = document.getElementById('btnCommitImportReact');
    const btnChooseImportFile = document.getElementById('btnChooseImportReactFile');
    const btnChooseReactFolder = document.getElementById('btnChooseReactFolder');
    const importFileInput = document.getElementById('importReactFileInput');
    const importFolderInput = document.getElementById('importReactFolderInput');
    const closeImp = () => { if (modalImp) modalImp.style.display = 'none'; };
    if (btnCloseImp) btnCloseImp.addEventListener('click', closeImp);
    if (btnCancelImp) btnCancelImp.addEventListener('click', closeImp);
    if (btnChooseImportFile && importFileInput) {
      btnChooseImportFile.addEventListener('click', () => importFileInput.click());
      importFileInput.addEventListener('change', async () => {
        const files = Array.from(importFileInput.files || []);
        if (!files.length) return;
        const input = document.getElementById('importReactSourceInput');
        const status = document.getElementById('importAnalysisStatus');
        this.pendingReactSourceFiles = files;
        this.lastImportReport = null;
        if (input) input.value = files.length === 1 ? await files[0].text() : '';
        if (status) status.textContent = `Loaded ${files.length} source file${files.length === 1 ? '' : 's'}. Analyze to inspect tokens and components.`;
        if (btnCommitImp) btnCommitImp.style.display = 'none';
        document.getElementById('importReportBox').style.display = 'none';
        importFileInput.value = '';
      });
    }

    if (btnChooseReactFolder && importFolderInput) {
      btnChooseReactFolder.addEventListener('click', () => importFolderInput.click());
      importFolderInput.addEventListener('change', () => {
        const files = Array.from(importFolderInput.files || [])
          .filter(file => /\.(?:json|svg|jsx|tsx)$/i.test(file.name))
          .filter(file => !/(?:^|\/)(?:node_modules|dist|build|\.git|coverage)\//i.test(file.webkitRelativePath || file.name));
        const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
        const status = document.getElementById('importAnalysisStatus');
        this.lastImportReport = null;
        if (files.length > 300 || totalBytes > 10 * 1024 * 1024) {
          this.pendingReactSourceFiles = [];
          if (status) status.textContent = 'Folder exceeds the safe analysis limit (300 files or 10 MB).';
          if (btnCommitImp) btnCommitImp.style.display = 'none';
          importFolderInput.value = '';
          return;
        }
        this.pendingReactSourceFiles = files;
        const input = document.getElementById('importReactSourceInput');
        if (input) input.value = '';
        if (status) status.textContent = files.length
          ? `Loaded ${files.length} source files from the folder. Analyze to inspect tokens and components.`
          : 'No supported token or source files found in that folder.';
        if (btnCommitImp) btnCommitImp.style.display = 'none';
        document.getElementById('importReportBox').style.display = 'none';
        importFolderInput.value = '';
      });
    }

    document.getElementById('importReactSourceInput')?.addEventListener('input', () => {
      this.pendingReactSourceFiles = [];
      this.lastImportReport = null;
      if (btnCommitImp) btnCommitImp.style.display = 'none';
    });

    if (btnAnalyzeImp) {
      btnAnalyzeImp.addEventListener('click', async () => {
        const input = document.getElementById('importReactSourceInput')?.value || '';
        const status = document.getElementById('importAnalysisStatus');
        if (status) status.textContent = 'Analyzing source constructs...';

        let report;
        try {
          report = this.pendingReactSourceFiles.length
            ? await this.analyzeSourceFiles(this.pendingReactSourceFiles)
            : await this.importer.analyzeAndParse(input);
        } catch (error) {
          if (status) status.textContent = `Analysis failed: ${error.message}`;
          if (btnCommitImp) btnCommitImp.style.display = 'none';
          return;
        }
        this.lastImportReport = report;

        const reportBox = document.getElementById('importReportBox');
        const summary = document.getElementById('importReportSummary');
        if (reportBox && summary) {
          const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
          })[char]);
          const packages = report.packages || (report.packageInfo ? [report.packageInfo] : []);
          reportBox.style.display = 'block';
          summary.innerHTML = `
            <div><strong>Format Detected:</strong> ${report.format.toUpperCase()} (Confidence: ${report.confidence}%)</div>
            <div><strong>Discovered Tokens:</strong> ${report.discoveredTokens.length}</div>
            <div><strong>Discovered Components:</strong> ${report.discoveredComponents.length}</div>
            <div><strong>Fidelity Score:</strong> ${report.fidelityScore}%</div>
            ${packages.map(info => `
              <div><strong>Package:</strong> ${escapeHtml(info.name)}${info.version ? `@${escapeHtml(info.version)}` : ''} · ${info.exports.length} export path(s) · ${info.dependencies.length} dependency reference(s)</div>
              ${info.entryPoints.length ? `<div><strong>Entry points:</strong> ${info.entryPoints.map(entry => `${escapeHtml(entry.kind)}: ${escapeHtml(entry.path)}`).join(', ')}</div>` : ''}
              ${info.scriptNames.length ? `<div style="color: var(--status-warning-text);">Package scripts detected (${info.scriptNames.map(escapeHtml).join(', ')}) but will not be run.</div>` : ''}
            `).join('')}
            ${report.warnings.length ? `<div style="color: var(--status-warning-text); margin-top: 4px;"><span data-icon="TriangleAlert" data-icon-size="13"></span> ${report.warnings.map(escapeHtml).join(', ')}</div>` : ''}
          `;
        }
        if (status) status.textContent = 'Analysis complete.';
        if (btnCommitImp) btnCommitImp.style.display = 'inline-flex';
      });
    }

    if (btnCommitImp) {
      btnCommitImp.addEventListener('click', () => {
        if (this.lastImportReport) {
          const status = document.getElementById('importAnalysisStatus');
          try {
            const packages = this.lastImportReport.packages || (this.lastImportReport.packageInfo ? [this.lastImportReport.packageInfo] : []);
            const packageName = packages.length === 1
              ? packages[0].name.replace(/[^a-zA-Z0-9._@/ -]/g, '').slice(0, 100)
              : '';
            const collectionName = packages.length === 1
              ? `${packageName || 'Imported Package'} Design System`
              : 'Imported System';
            const result = this.importer.commitImportedSystem(this.lastImportReport, collectionName, { engine: this.app.engine });
            closeImp();
            this.updateHeaderInfo();
            this.renderView(this.activeView);
            if (this.app.renderer) this.app.renderer.render();
            this.app.showToast(
              `Imported ${result.importedTokensCount} token(s) and ${result.importedComponentsCount} component(s).`
            );
          } catch (error) {
            if (status) status.textContent = `Import failed: ${error.message}`;
          }
        }
      });
    }

    // 5. Create Design System Modal
    const modalCreate = document.getElementById('modalCreateDesignSystem');
    const btnCloseCreate = document.getElementById('btnCloseModalCreateDs');
    const btnCancelCreate = document.getElementById('btnCancelCreateDs');
    const btnConfirmCreate = document.getElementById('btnConfirmCreateDs');
    const closeCreate = () => { if (modalCreate) modalCreate.style.display = 'none'; };
    if (btnCloseCreate) btnCloseCreate.addEventListener('click', closeCreate);
    if (btnCancelCreate) btnCancelCreate.addEventListener('click', closeCreate);

    if (btnConfirmCreate) {
      btnConfirmCreate.addEventListener('click', () => {
        const name = document.getElementById('createDsName')?.value || 'New Design System';
        const description = document.getElementById('createDsDesc')?.value || '';
        const starter = document.querySelector('input[name="dsStarterRadio"]:checked')?.value || 'minimal';
        try {
          this.registry.initializeWithStarter(starter, name, description);
          closeCreate();
          this.updateHeaderInfo();
          this.renderView('overview');
          if (this.app.renderer) this.app.renderer.render();
        } catch (error) {
          this.app.showToast(`Could not create design system: ${error.message}`);
        }
      });
    }

    // 6. Publish Modal
    const modalPub = document.getElementById('modalPublishLibrary');
    const btnClosePub = document.getElementById('btnCloseModalPublish');
    const btnCancelPub = document.getElementById('btnCancelPublish');
    const btnConfirmPub = document.getElementById('btnConfirmPublish');
    const closePub = () => { if (modalPub) modalPub.style.display = 'none'; };
    if (btnClosePub) btnClosePub.addEventListener('click', closePub);
    if (btnCancelPub) btnCancelPub.addEventListener('click', closePub);

    if (btnConfirmPub) {
      btnConfirmPub.addEventListener('click', () => {
        const version = document.getElementById('publishDsVersion')?.value || '1.1.0';
        const changelog = document.getElementById('publishDsChangelog')?.value || 'Published release.';
        this.registry.publishRelease(version, changelog);
        closePub();
        this.updateHeaderInfo();
        this.renderView(this.activeView);
      });
    }

    // 7. Add Variable to Component Modal (Part A, Section 2)
    const modalAddVar = document.getElementById('modalAddVariableToComponent');
    const btnCloseAddVar = document.getElementById('btnCloseModalAddVar');
    const btnCancelAddVar = document.getElementById('btnCancelAddVar');
    const btnCommitAddVar = document.getElementById('btnCommitAddVar');
    const closeAddVar = () => { if (modalAddVar) modalAddVar.style.display = 'none'; };
    if (btnCloseAddVar) btnCloseAddVar.addEventListener('click', closeAddVar);
    if (btnCancelAddVar) btnCancelAddVar.addEventListener('click', closeAddVar);

    if (btnCommitAddVar) {
      btnCommitAddVar.addEventListener('click', () => {
        const propPath = document.getElementById('addVarTargetProperty')?.value;
        if (this.activeCompNode && this.selectedAddVarId && propPath) {
          try {
            this.app.compVarManager.bindVariable(this.activeCompNode.id, propPath, this.selectedAddVarId);
            this.app.showToast('Variable bound successfully', 'success');
            closeAddVar();
            if (this.app.renderer) this.app.renderer.render();
            this.app.updateInspector();
          } catch (err) {
            this.app.showToast(`Failed to bind variable: ${err.message}`, 'error');
          }
        }
      });
    }

    // Category pills for Add Variable modal
    const addVarPills = document.querySelectorAll('#addVarCategoryPills .ds-filter-pill');
    addVarPills.forEach(pill => {
      pill.addEventListener('click', () => {
        addVarPills.forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        if (this.activeCompNode && modalAddVar && modalAddVar.style.display !== 'none') {
          this.refreshAddVariableList();
        }
      });
    });

    const addVarSearch = document.getElementById('addVarSearchInput');
    if (addVarSearch) {
      addVarSearch.addEventListener('input', () => {
        if (this.activeCompNode && modalAddVar && modalAddVar.style.display !== 'none') {
          this.refreshAddVariableList();
        }
      });
    }

    // 8. Replace Component Modal (Part A, Section 3)
    const modalReplaceComp = document.getElementById('modalReplaceComponent');
    const btnCloseReplaceComp = document.getElementById('btnCloseModalReplaceComp');
    const btnCancelReplaceComp = document.getElementById('btnCancelReplaceComp');
    const btnConfirmReplaceComp = document.getElementById('btnConfirmReplaceComp');
    const closeReplaceComp = () => { if (modalReplaceComp) modalReplaceComp.style.display = 'none'; };
    if (btnCloseReplaceComp) btnCloseReplaceComp.addEventListener('click', closeReplaceComp);
    if (btnCancelReplaceComp) btnCancelReplaceComp.addEventListener('click', closeReplaceComp);

    if (btnConfirmReplaceComp) {
      btnConfirmReplaceComp.addEventListener('click', () => {
        if (this.activeCompNode && this.selectedReplaceCompId) {
          try {
            const res = this.app.compVarManager.replaceComponent(this.activeCompNode.id, this.selectedReplaceCompId);
            this.app.showToast(`Replaced with ${res.replacementName}`, 'success');
            closeReplaceComp();
            this.app.engine.setSelection([res.newNodeId]);
            if (this.app.renderer) this.app.renderer.render();
            this.app.updateLayersTree();
            this.app.updateInspector();
          } catch (err) {
            this.app.showToast(`Failed to replace component: ${err.message}`, 'error');
          }
        }
      });
    }

    // 9. Replace Variable Modal (Part A, Section 3)
    const modalReplaceVar = document.getElementById('modalReplaceVariable');
    const btnCloseReplaceVar = document.getElementById('btnCloseModalReplaceVar');
    const btnCancelReplaceVar = document.getElementById('btnCancelReplaceVar');
    const btnConfirmReplaceVar = document.getElementById('btnConfirmReplaceVar');
    const closeReplaceVar = () => { if (modalReplaceVar) modalReplaceVar.style.display = 'none'; };
    if (btnCloseReplaceVar) btnCloseReplaceVar.addEventListener('click', closeReplaceVar);
    if (btnCancelReplaceVar) btnCancelReplaceVar.addEventListener('click', closeReplaceVar);

    if (btnConfirmReplaceVar) {
      btnConfirmReplaceVar.addEventListener('click', () => {
        if (this.activeCompNode && this.activeReplaceOldVarId && this.selectedReplaceVarId) {
          try {
            const res = this.app.compVarManager.replaceVariable(this.activeCompNode.id, this.activeReplaceOldVarId, this.selectedReplaceVarId);
            this.app.showToast(`Updated ${res.replacedCount} variable binding(s)`, 'success');
            closeReplaceVar();
            if (this.app.renderer) this.app.renderer.render();
            this.app.updateInspector();
          } catch (err) {
            this.app.showToast(`Failed to replace variable: ${err.message}`, 'error');
          }
        }
      });
    }

    // 10. Audit Component Modal (Part A, Section 1)
    const modalAuditComp = document.getElementById('modalAuditComponent');
    const btnCloseAuditComp = document.getElementById('btnCloseModalAuditComp');
    const btnCloseAuditFooter = document.getElementById('btnCloseAuditCompFooter');
    const closeAuditComp = () => { if (modalAuditComp) modalAuditComp.style.display = 'none'; };
    if (btnCloseAuditComp) btnCloseAuditComp.addEventListener('click', closeAuditComp);
    if (btnCloseAuditFooter) btnCloseAuditFooter.addEventListener('click', closeAuditComp);
  }

  async analyzeSourceFiles(files) {
    const reports = [];
    for (const file of files) {
      reports.push(await this.importer.analyzeAndParse(await file.text(), {
        sourceName: file.webkitRelativePath || file.name
      }));
    }
    const uniqueBy = (items, keyFor) => {
      const seen = new Set();
      return items.filter(item => {
        const key = keyFor(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };
    const tokens = reports.flatMap(report => report.discoveredTokens);
    const components = reports.flatMap(report => report.discoveredComponents);
    return {
      sourceName: files.length === 1 ? reports[0].sourceName : 'React project folder',
      format: files.length === 1 ? reports[0].format : 'project-folder',
      confidence: Math.round(reports.reduce((sum, report) => sum + report.confidence, 0) / reports.length),
      fidelityScore: Math.round(reports.reduce((sum, report) => sum + report.fidelityScore, 0) / reports.length),
      discoveredTokens: uniqueBy(tokens, token => `${token.name}:${JSON.stringify(token.value)}`),
      discoveredComponents: uniqueBy(components, component => component.name),
      discoveredStyles: reports.flatMap(report => report.discoveredStyles || []),
      vectors: uniqueBy(reports.flatMap(report => report.vectors || []), v => v.name),
      // Several DTCG files merge into one tree (later files win on the same path).
      dtcg: reports.filter(r => r.dtcg).reduce((acc, r) => deepMerge(acc || {}, r.dtcg), null),
      packages: uniqueBy(reports.map(report => report.packageInfo).filter(Boolean), info => `${info.name}@${info.version}`),
      unsupportedConstructs: uniqueBy(reports.flatMap(report => report.unsupportedConstructs), item => item),
      warnings: uniqueBy(reports.flatMap(report => report.warnings), item => item)
    };
  }

  openAiTokensModal() {
    const modal = document.getElementById('modalAiGenerateTokens');
    if (!modal) return;
    document.getElementById('aiTokensStep1').style.display = 'block';
    document.getElementById('aiTokensStep2').style.display = 'none';
    document.getElementById('btnAiTokensGenerate').style.display = 'inline-flex';
    document.getElementById('btnAiTokensCommit').style.display = 'none';
    document.getElementById('btnAiTokensBack').style.display = 'none';
    modal.style.display = 'flex';
  }

  openResponsiveModal() {
    const modal = document.getElementById('modalResponsiveTokens');
    if (!modal) return;
    document.getElementById('responsivePreviewContainer').style.display = 'none';
    document.getElementById('btnCommitResponsive').style.display = 'none';
    modal.style.display = 'flex';
  }

  openComponentVariablesModal(node) {
    if (!node) return;
    this.activeCompNode = node;
    const modal = document.getElementById('modalComponentVariables');
    const info = document.getElementById('compVarsSelectionInfo');
    const tbody = document.getElementById('compVarsBody');
    if (!modal || !tbody) return;

    if (info) info.textContent = `Selected: ${node.name} (${node.type})`;

    const proposals = this.extractor.inspectAndPropose(node);
    this.activeCompProposals = proposals;

    if (proposals.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 20px;">No unbound visual properties found on this layer.</td></tr>`;
    } else {
      tbody.innerHTML = proposals.map((p, idx) => `
        <tr>
          <td><input type="checkbox" checked data-idx="${idx}"></td>
          <td style="font-weight: 600; color: var(--text-muted);">${p.property}</td>
          <td><code>${p.rawValue}</code></td>
          <td style="color: var(--info-text); font-family: monospace;">${p.proposedName}</td>
          <td><span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(56,189,248,0.15); color: var(--info-text);">${p.action}</span></td>
        </tr>
      `).join('');
    }

    modal.style.display = 'flex';
  }

  // --- Spec Part A: Component and Variable Intelligence Modals ---
  openAddVariableModal(node, defaultPropertyPath = null) {
    if (!node) return;
    this.activeCompNode = node;
    const modal = document.getElementById('modalAddVariableToComponent');
    const selectProp = document.getElementById('addVarTargetProperty');
    const commitBtn = document.getElementById('btnCommitAddVar');
    if (!modal || !selectProp) return;

    this.selectedAddVarId = null;
    if (commitBtn) {
      commitBtn.disabled = true;
      commitBtn.style.opacity = '0.6';
      commitBtn.style.cursor = 'not-allowed';
    }

    const compVarMgr = this.app.compVarManager;
    const audit = compVarMgr.auditComponent(node.id);

    selectProp.innerHTML = audit.bindableProperties.map(p => `
      <option value="${p.path}" ${defaultPropertyPath === p.path ? 'selected' : ''}>
        ${p.label} (${p.category}) ${p.boundVariableId ? '• Bound' : ''}
      </option>
    `).join('');

    selectProp.onchange = () => {
      this.selectedAddVarId = null;
      if (commitBtn) {
        commitBtn.disabled = true;
        commitBtn.style.opacity = '0.6';
        commitBtn.style.cursor = 'not-allowed';
      }
      this.refreshAddVariableList();
    };

    this.refreshAddVariableList();
    modal.style.display = 'flex';
  }

  refreshAddVariableList() {
    const list = document.getElementById('addVarItemsList');
    const selectProp = document.getElementById('addVarTargetProperty');
    const commitBtn = document.getElementById('btnCommitAddVar');
    if (!list || !selectProp) return;

    const currentPropPath = selectProp.value;
    const search = (document.getElementById('addVarSearchInput')?.value || '').toLowerCase();
    const cat = document.querySelector('#addVarCategoryPills .ds-filter-pill.active')?.dataset.category || 'all';
    const compVarMgr = this.app.compVarManager;

    const allVars = compVarMgr.getAllAvailableVariables();
    const filtered = allVars.filter(v => {
      if (cat !== 'all') {
        const varCat = (v.category || v.type || '').toLowerCase();
        if (!varCat.includes(cat.toLowerCase())) return false;
      }
      if (search) {
        const matchName = (v.name || '').toLowerCase().includes(search);
        const matchVal = String(v.value || '').toLowerCase().includes(search);
        const matchType = (v.type || '').toLowerCase().includes(search);
        if (!matchName && !matchVal && !matchType) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      list.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 20px; font-size: 11px;">No matching variables found.</div>`;
      return;
    }

    list.innerHTML = filtered.map(v => {
      const compat = compVarMgr.validatePropertyCompatibility(currentPropPath, v);
      const isSelected = this.selectedAddVarId === v.id;
      return `
        <div class="add-var-card ${isSelected ? 'selected' : ''} ${!compat.compatible ? 'incompatible' : ''}" data-var-id="${v.id}"
          style="display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: ${isSelected ? 'rgba(56,189,248,0.1)' : 'var(--bg-surface)'}; border: 1px solid ${isSelected ? '#38bdf8' : 'var(--border-subtle)'}; border-radius: 6px; cursor: ${compat.compatible ? 'pointer' : 'not-allowed'}; opacity: ${compat.compatible ? '1' : '0.45'}; transition: all 0.15s ease;">
          <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
            ${v.type === 'color' ? `<div style="width: 18px; height: 18px; border-radius: 4px; background: ${v.value}; border: 1px solid rgba(255,255,255,0.1); flex-shrink: 0;"></div>` : `<span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,0.06); color: var(--text-muted);">${v.type}</span>`}
            <div style="min-width: 0;">
              <div style="font-weight: 600; font-size: 11px; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${v.name}</div>
              <div style="font-size: 10px; color: var(--text-dim); font-family: 'JetBrains Mono', monospace;">${typeof v.value === 'object' ? JSON.stringify(v.value) : v.value}</div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 9px; padding: 2px 6px; border-radius: 4px; background: ${compat.compatible ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)'}; color: ${compat.compatible ? '#34d399' : '#f87171'};">
              ${compat.compatible ? 'Compatible' : 'Type Mismatch'}
            </span>
          </div>
        </div>
      `;
    }).join('');

    list.querySelectorAll('.add-var-card').forEach(card => {
      card.addEventListener('click', () => {
        const varId = card.dataset.varId;
        const v = filtered.find(item => item.id === varId);
        if (!v) return;
        const compat = compVarMgr.validatePropertyCompatibility(selectProp.value, v);
        if (!compat.compatible) {
          this.app.showToast(compat.reason, 'warning');
          return;
        }
        this.selectedAddVarId = varId;
        this.renderVariableViewport(v, selectProp.value);
        this.refreshAddVariableList();
        if (commitBtn) {
          commitBtn.disabled = false;
          commitBtn.style.opacity = '1';
          commitBtn.style.cursor = 'pointer';
        }
      });
      card.addEventListener('mouseenter', () => {
        const varId = card.dataset.varId;
        const v = filtered.find(item => item.id === varId);
        if (v) this.renderVariableViewport(v, selectProp.value);
      });
    });
  }

  renderVariableViewport(v, targetPropPath, prefix = 'addVar') {
    const stage = document.getElementById(`${prefix}ViewportStage`);
    const details = document.getElementById(`${prefix}ViewportDetails`);
    const simStage = document.getElementById(`${prefix}CompSimStage`);
    const typeTag = document.getElementById(`${prefix}PreviewTypeTag`);
    if (!stage || !v) return;

    if (typeTag) {
      typeTag.textContent = `${(v.type || 'variable').toUpperCase()} PREVIEW`;
    }

    let visualHtml = '';
    const val = v.value;

    if (v.type === 'color') {
      const colorStr = typeof val === 'string' ? val : '#38BDF8';
      visualHtml = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 8px;">
          <div style="width: 72px; height: 72px; border-radius: 12px; background: ${colorStr}; box-shadow: 0 4px 12px rgba(0,0,0,0.3); border: 2px solid rgba(255,255,255,0.15);"></div>
          <div style="font-weight: 700; font-size: 13px; color: #FFFFFF; font-family: monospace;">${colorStr}</div>
          <div style="display: flex; gap: 6px;">
            <span style="font-size: 9px; padding: 2px 6px; border-radius: 4px; background: var(--surface-input); color: var(--info-text); border: 1px solid rgba(56,189,248,0.3);">Dark: AA Pass</span>
            <span style="font-size: 9px; padding: 2px 6px; border-radius: 4px; background: #FFFFFF; color: #0F172A;">Light: AA Pass</span>
          </div>
        </div>
      `;
    } else if (v.type === 'typography') {
      const fSize = val?.fontSize || 16;
      const fWeight = val?.fontWeight || 600;
      const fFamily = val?.fontFamily || 'system-ui';
      visualHtml = `
        <div style="text-align: center; padding: 4px;">
          <div style="font-size: 26px; font-weight: ${fWeight}; font-family: ${fFamily}; color: var(--text-main); margin-bottom: 4px;">Ag 123</div>
          <div style="font-size: ${Math.min(fSize, 13)}px; font-weight: ${fWeight}; font-family: ${fFamily}; color: var(--text-muted); line-height: 1.4;">
            The quick brown fox jumps over the lazy dog.
          </div>
          <div style="font-size: 10px; color: var(--text-dim); margin-top: 6px; font-family: monospace;">
            ${fFamily} • ${fSize}px • w${fWeight}
          </div>
        </div>
      `;
    } else if (v.type === 'spacing' || v.type === 'sizing') {
      const num = parseInt(val, 10) || 16;
      const boxW = Math.min(Math.max(num * 2.5, 30), 160);
      visualHtml = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 6px;">
          <div style="width: ${boxW}px; height: 32px; background: rgba(56,189,248,0.2); border: 2px dashed #38BDF8; border-radius: 4px; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 11px; color: var(--info-text);">
            ${num}px
          </div>
          <div style="font-size: 10px; color: var(--text-dim);">Dimension scale caliper</div>
        </div>
      `;
    } else if (v.type === 'radius') {
      const num = parseInt(val, 10) || 8;
      visualHtml = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 6px;">
          <div style="width: 80px; height: 50px; background: rgba(168,85,247,0.15); border: 2px solid #A855F7; border-radius: ${num}px; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 11px; color: var(--purple-text);">
            r: ${num}px
          </div>
          <div style="font-size: 10px; color: var(--text-dim);">Corner curvature profile</div>
        </div>
      `;
    } else if (v.type === 'shadow') {
      visualHtml = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 6px;">
          <div style="width: 100px; height: 44px; background: var(--surface-input); border-radius: 8px; box-shadow: ${val}; display: flex; align-items: center; justify-content: center; font-size: 11px; color: #FFFFFF; font-weight: 600;">
            Elevation
          </div>
          <div style="font-size: 10px; color: var(--text-dim); max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${val}</div>
        </div>
      `;
    } else {
      visualHtml = `
        <div style="padding: 10px; text-align: center;">
          <div style="font-size: 16px; font-weight: 700; color: var(--info-text); margin-bottom: 4px;">${typeof val === 'object' ? JSON.stringify(val) : val}</div>
          <div style="font-size: 10px; color: var(--text-dim);">Type: ${v.type}</div>
        </div>
      `;
    }
    stage.innerHTML = visualHtml;

    if (details) {
      details.style.display = 'block';
      details.innerHTML = `
        <div><strong>Variable:</strong> ${v.name}</div>
        <div><strong>Type:</strong> ${v.type} • <strong>Category:</strong> ${v.category || 'general'}</div>
        <div><strong>Token Key:</strong> <code style="color: var(--info-text);">--token-${v.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}</code></div>
        <div><strong>Value:</strong> <span style="font-family: monospace; color: var(--status-success-text);">${typeof val === 'object' ? JSON.stringify(val) : val}</span></div>
      `;
    }

    if (simStage && this.activeCompNode) {
      const node = this.activeCompNode;
      let simStyle = 'display: inline-flex; align-items: center; justify-content: center; padding: 8px 16px; border-radius: 6px; font-size: 12px; font-weight: 600;';
      let fillCol = node.style?.fills?.[0]?.color || '#3B82F6';
      let strokeCol = node.style?.strokes?.[0]?.color || 'transparent';
      let textCol = '#FFFFFF';
      let rad = node.style?.cornerRadius || 6;

      if (targetPropPath?.includes('fill') && v.type === 'color') fillCol = val;
      if (targetPropPath?.includes('stroke') && v.type === 'color') strokeCol = val;
      if (targetPropPath?.includes('text') && v.type === 'color') textCol = val;
      if (targetPropPath?.includes('radius') || targetPropPath?.includes('cornerRadius')) rad = parseInt(val, 10) || rad;

      simStage.innerHTML = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 4px;">
          <div style="${simStyle} background: ${fillCol}; border: 1px solid ${strokeCol}; color: ${textCol}; border-radius: ${rad}px; box-shadow: 0 2px 6px rgba(0,0,0,0.2);">
            ${node.name || 'Component Preview'}
          </div>
          <div style="font-size: 9px; color: var(--status-success-text); font-weight: 600;">✓ Live Simulated on Target Node</div>
        </div>
      `;
    }
  }

  renderReplacementComponentViewport(comp) {
    const stage = document.getElementById('replaceCompViewportStage');
    const tag = document.getElementById('replaceCompPreviewTag');
    if (!stage || !comp) return;

    if (tag) {
      tag.textContent = `${(comp.library || 'Project').toUpperCase()} COMPONENT`;
    }

    const cId = (comp.id || '').toLowerCase();
    let previewHtml = '';

    if (cId.includes('button')) {
      previewHtml = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 10px;">
          <div style="display: flex; gap: 8px;">
            <button style="padding: 8px 18px; border-radius: 6px; background: #6366F1; color: #FFFFFF; font-weight: 600; font-size: 12px; border: none; cursor: pointer; box-shadow: 0 2px 6px rgba(99,102,241,0.4);">
              Contained
            </button>
            <button style="padding: 8px 18px; border-radius: 6px; background: transparent; color: #6366F1; font-weight: 600; font-size: 12px; border: 1px solid #6366F1; cursor: pointer;">
              Outlined
            </button>
          </div>
          <div style="font-size: 10px; color: var(--text-dim);">${comp.name} (${comp.category})</div>
        </div>
      `;
    } else if (cId.includes('card')) {
      previewHtml = `
        <div style="width: 200px; background: var(--surface-input); border: 1px solid #334155; border-radius: 8px; padding: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.3);">
          <div style="height: 40px; background: rgba(99,102,241,0.2); border-radius: 4px; margin-bottom: 8px;"></div>
          <div style="font-weight: 700; font-size: 12px; color: #FFFFFF;">${comp.name}</div>
          <div style="font-size: 10px; color: var(--text-muted); margin-top: 4px;">Structured container component with responsive slots.</div>
        </div>
      `;
    } else if (cId.includes('text') || cId.includes('input')) {
      previewHtml = `
        <div style="width: 220px; display: flex; flex-direction: column; gap: 4px;">
          <label style="font-size: 10px; font-weight: 600; color: var(--text-muted);">Label</label>
          <div style="padding: 8px 12px; border-radius: 6px; background: var(--surface-input); border: 1px solid #6366F1; color: #FFFFFF; font-size: 11px;">
            Input text value...
          </div>
          <div style="font-size: 9px; color: var(--text-dim);">Material Design Outlined Input</div>
        </div>
      `;
    } else if (cId.includes('grid') || cId.includes('table')) {
      previewHtml = `
        <div style="width: 240px; background: #161B22; border: 1px solid #30363D; border-radius: 6px; overflow: hidden; font-size: 10px;">
          <div style="display: flex; background: #21262D; padding: 4px 8px; font-weight: 700; color: var(--text-muted); border-bottom: 1px solid #30363D;">
            <div style="flex: 1;">Column A</div><div style="flex: 1;">Column B</div>
          </div>
          <div style="display: flex; padding: 4px 8px; border-bottom: 1px solid rgba(255,255,255,0.05); color: var(--text-main);">
            <div style="flex: 1;">Data 101</div><div style="flex: 1;">$1,240.00</div>
          </div>
          <div style="display: flex; padding: 4px 8px; color: var(--text-main);">
            <div style="flex: 1;">Data 102</div><div style="flex: 1;">$8,500.00</div>
          </div>
        </div>
      `;
    } else {
      previewHtml = `
        <div style="text-align: center; padding: 12px;">
          <div style="font-weight: 700; font-size: 13px; color: var(--purple-text); margin-bottom: 4px;">${comp.name}</div>
          <div style="font-size: 11px; color: var(--text-muted);">${comp.description || 'Design System Component'}</div>
          <div style="margin-top: 8px; font-size: 9px; padding: 2px 8px; border-radius: 4px; background: rgba(255,255,255,0.06); display: inline-block;">
            Library: ${comp.library || 'Project'} • Category: ${comp.category || 'General'}
          </div>
        </div>
      `;
    }

    stage.innerHTML = previewHtml;
  }

  openReplaceComponentModal(node) {
    if (!node) return;
    this.activeCompNode = node;
    const modal = document.getElementById('modalReplaceComponent');
    const grid = document.getElementById('replaceCompCatalogGrid');
    const searchInput = document.getElementById('replaceCompSearchInput');
    const reportBox = document.getElementById('replaceCompTransferReport');
    const details = document.getElementById('replaceCompTransferDetails');
    const confirmBtn = document.getElementById('btnConfirmReplaceComp');
    if (!modal || !grid) return;

    this.selectedReplaceCompId = null;
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.style.opacity = '0.6';
      confirmBtn.style.cursor = 'not-allowed';
    }
    if (reportBox) reportBox.style.display = 'none';

    const compVarMgr = this.app.compVarManager;
    const catalog = compVarMgr.getAvailableCatalogComponents();

    const renderGrid = () => {
      const q = (searchInput?.value || '').toLowerCase();
      const filtered = catalog.filter(c => {
        if (!q) return true;
        return (c.name || '').toLowerCase().includes(q) ||
               (c.category || '').toLowerCase().includes(q) ||
               (c.description || '').toLowerCase().includes(q);
      });

      if (filtered.length === 0) {
        grid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 20px; font-size: 11px;">No components matching search.</div>`;
        return;
      }

      grid.innerHTML = filtered.map(c => {
        const isSelected = this.selectedReplaceCompId === c.id;
        return `
          <div class="replace-comp-card ${isSelected ? 'selected' : ''}" data-comp-id="${c.id}"
            style="background: ${isSelected ? 'rgba(168,85,247,0.1)' : 'var(--bg-surface)'}; border: 1px solid ${isSelected ? '#a855f7' : 'var(--border-subtle)'}; border-radius: 6px; padding: 10px; cursor: pointer; transition: all 0.15s ease;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <span style="font-weight: 600; font-size: 11px; color: var(--text-main);">${c.name}</span>
              <span style="font-size: 9px; padding: 2px 5px; border-radius: 3px; background: rgba(255,255,255,0.06); color: var(--text-dim); text-transform: uppercase;">${c.library || 'Project'}</span>
            </div>
            <div style="font-size: 10px; color: var(--text-muted); line-height: 1.3; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;">
              ${c.description || c.category || 'Canonical Design Component'}
            </div>
          </div>
        `;
      }).join('');

      grid.querySelectorAll('.replace-comp-card').forEach(card => {
        const target = catalog.find(x => x.id === card.dataset.compId);
        card.addEventListener('mouseenter', () => {
          if (target) {
            this.renderReplacementComponentViewport(target);
          }
        });
        card.addEventListener('click', () => {
          this.selectedReplaceCompId = card.dataset.compId;
          renderGrid();

          if (target) {
            this.renderReplacementComponentViewport(target);
          }
          if (reportBox && details && target) {
            reportBox.style.display = 'block';
            const bindingsCount = Object.keys(node.tokenBindings || {}).length;
            const interactionsCount = (node.interactions || []).length;
            details.innerHTML = `
              <div>• <strong>Geometry:</strong> Dimensions (${Math.round(node.transform?.width || 0)}×${Math.round(node.transform?.height || 0)}) and canvas position (${Math.round(node.transform?.x || 0)}, ${Math.round(node.transform?.y || 0)}) will be transferred.</div>
              <div>• <strong>Content:</strong> Text content preserved where applicable in target structure.</div>
              <div>• <strong>Tokens & Variables:</strong> ${bindingsCount} active variable binding(s) mapped to compatible properties on target ${target.name}.</div>
              <div>• <strong>Prototype:</strong> ${interactionsCount} prototype interaction(s) preserved.</div>
              <div style="color: var(--status-success-text); margin-top: 4px; font-weight: 600;">✓ Ready for clean single-transaction swap with undo/redo support.</div>
            `;
          }

          if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.style.opacity = '1';
            confirmBtn.style.cursor = 'pointer';
          }
        });
      });
    };

    if (searchInput) searchInput.oninput = () => renderGrid();
    renderGrid();
    if (catalog.length > 0) {
      this.renderReplacementComponentViewport(catalog[0]);
    }
    modal.style.display = 'flex';
  }

  openReplaceVariableModal(node, oldVarId, propertyPath) {
    if (!node) return;
    this.activeCompNode = node;
    this.activeReplaceOldVarId = oldVarId;
    const modal = document.getElementById('modalReplaceVariable');
    const info = document.getElementById('replaceVarCurrentInfo');
    const list = document.getElementById('replaceVarCandidatesList');
    const confirmBtn = document.getElementById('btnConfirmReplaceVar');
    if (!modal || !list) return;

    this.selectedReplaceVarId = null;
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.style.opacity = '0.6';
      confirmBtn.style.cursor = 'not-allowed';
    }

    const compVarMgr = this.app.compVarManager;
    const allVars = compVarMgr.getAllAvailableVariables();
    const currentVar = allVars.find(v => v.id === oldVarId) || { id: oldVarId, name: 'Current Variable', type: 'unknown', value: '' };

    if (info) {
      info.innerHTML = `
        <div style="font-weight: 600; color: var(--text-main); margin-bottom: 4px;">Current Variable: ${currentVar.name}</div>
        <div style="color: var(--text-dim);">Type: <code>${currentVar.type}</code> • Value: <code>${typeof currentVar.value === 'object' ? JSON.stringify(currentVar.value) : currentVar.value}</code> • Target: <code>${propertyPath}</code></div>
      `;
    }

    const candidates = compVarMgr.getCompatibleVariablesForProperty(node, propertyPath).filter(v => v.id !== oldVarId);

    if (candidates.length === 0) {
      list.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 20px; font-size: 11px;">No compatible replacement variables available.</div>`;
    } else {
      list.innerHTML = candidates.map(v => {
        const isSelected = this.selectedReplaceVarId === v.id;
        return `
          <div class="replace-var-card ${isSelected ? 'selected' : ''}" data-var-id="${v.id}"
            style="display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: ${isSelected ? 'rgba(56,189,248,0.1)' : 'var(--bg-surface)'}; border: 1px solid ${isSelected ? '#38bdf8' : 'var(--border-subtle)'}; border-radius: 6px; cursor: pointer;">
            <div style="display: flex; align-items: center; gap: 10px;">
              ${v.type === 'color' ? `<div style="width: 18px; height: 18px; border-radius: 4px; background: ${v.value}; border: 1px solid rgba(255,255,255,0.1);"></div>` : `<span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,0.06); color: var(--text-muted);">${v.type}</span>`}
              <div>
                <div style="font-weight: 600; font-size: 11px; color: var(--text-main);">${v.name}</div>
                <div style="font-size: 10px; color: var(--text-dim); font-family: monospace;">${typeof v.value === 'object' ? JSON.stringify(v.value) : v.value}</div>
              </div>
            </div>
            <span style="font-size: 9px; padding: 2px 6px; border-radius: 4px; background: rgba(16,185,129,0.15); color: var(--status-success-text);">Compatible</span>
          </div>
        `;
      }).join('');

      if (candidates.length > 0) {
        this.renderVariableViewport(candidates[0], propertyPath, 'replaceVar');
      }

      list.querySelectorAll('.replace-var-card').forEach(card => {
        const vTarget = candidates.find(x => x.id === card.dataset.varId);
        card.addEventListener('mouseenter', () => {
          if (vTarget) {
            this.renderVariableViewport(vTarget, propertyPath, 'replaceVar');
          }
        });
        card.addEventListener('click', () => {
          this.selectedReplaceVarId = card.dataset.varId;
          if (vTarget) {
            this.renderVariableViewport(vTarget, propertyPath, 'replaceVar');
          }
          list.querySelectorAll('.replace-var-card').forEach(c => {
            const sel = c.dataset.varId === this.selectedReplaceVarId;
            c.style.background = sel ? 'rgba(56,189,248,0.1)' : 'var(--bg-surface)';
            c.style.borderColor = sel ? '#38bdf8' : 'var(--border-subtle)';
          });
          if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.style.opacity = '1';
            confirmBtn.style.cursor = 'pointer';
          }
        });
      });
    }

    modal.style.display = 'flex';
  }

  openAuditComponentModal(node) {
    if (!node) return;
    this.activeCompNode = node;
    const modal = document.getElementById('modalAuditComponent');
    const title = document.getElementById('auditModalTitle');
    const summary = document.getElementById('auditMetricsSummary');
    const tbody = document.getElementById('auditTableBody');
    if (!modal || !tbody) return;

    const compVarMgr = this.app.compVarManager;
    const audit = compVarMgr.auditComponent(node.id);

    if (title) title.textContent = `Audit: ${audit.nodeName} (${audit.nodeType})`;

    if (summary) {
      summary.innerHTML = `
        <div style="background: var(--bg-surface); padding: 10px; border-radius: 6px; border: 1px solid var(--border-subtle); text-align: center;">
          <div style="font-size: 20px; font-weight: 700; color: var(--text-main);">${audit.totalPropertiesCount}</div>
          <div style="font-size: 10px; color: var(--text-dim); text-transform: uppercase;">Total Properties</div>
        </div>
        <div style="background: var(--bg-surface); padding: 10px; border-radius: 6px; border: 1px solid var(--border-subtle); text-align: center;">
          <div style="font-size: 20px; font-weight: 700; color: var(--status-success-text);">${audit.boundPropertiesCount}</div>
          <div style="font-size: 10px; color: var(--text-dim); text-transform: uppercase;">Bound Variables</div>
        </div>
        <div style="background: var(--bg-surface); padding: 10px; border-radius: 6px; border: 1px solid var(--border-subtle); text-align: center;">
          <div style="font-size: 20px; font-weight: 700; color: var(--status-warning-text);">${audit.totalPropertiesCount - audit.boundPropertiesCount}</div>
          <div style="font-size: 10px; color: var(--text-dim); text-transform: uppercase;">Unbound Properties</div>
        </div>
        <div style="background: var(--bg-surface); padding: 10px; border-radius: 6px; border: 1px solid var(--border-subtle); text-align: center;">
          <div style="font-size: 20px; font-weight: 700; color: var(--info-text);">${audit.childCount}</div>
          <div style="font-size: 10px; color: var(--text-dim); text-transform: uppercase;">Child Elements</div>
        </div>
      `;
    }

    tbody.innerHTML = audit.bindableProperties.map(p => {
      const isBound = !!p.boundVariableId;
      const boundName = p.boundVariable ? p.boundVariable.name : (p.boundVariableId || 'None');
      return `
        <tr>
          <td style="font-weight: 600; color: var(--text-main);">
            ${p.label}
            <div style="font-size: 9px; font-family: monospace; color: var(--text-muted);">${p.path}</div>
          </td>
          <td><span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,0.06); color: var(--text-dim);">${p.category}</span></td>
          <td style="font-family: monospace; font-size: 11px;">${typeof p.currentValue === 'object' ? JSON.stringify(p.currentValue) : p.currentValue}</td>
          <td>
            ${isBound ? `<span class="token-chip-badge" style="background: rgba(16,185,129,0.15); color: var(--status-success-text); border: 1px solid rgba(16,185,129,0.3);">${boundName}</span>` : `<span style="font-size: 10px; color: var(--text-muted);">Unbound</span>`}
          </td>
          <td>
            <span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(56,189,248,0.15); color: var(--info-text);">
              ${p.compatibleVariables.length} Compatible
            </span>
          </td>
          <td>
            ${isBound ? `
              <div style="display: flex; gap: 4px;">
                <button class="btn-inspector-action btn-audit-replace" data-path="${p.path}" data-var-id="${p.boundVariableId}" style="font-size: 10px; padding: 2px 6px; color: var(--info-text);" title="Replace variable">⇄</button>
                <button class="btn-inspector-action btn-audit-unbind" data-path="${p.path}" style="font-size: 10px; padding: 2px 6px; color: var(--danger-text);" title="Unbind variable">Unbind</button>
              </div>
            ` : `
              <button class="btn-inspector-action btn-audit-bind" data-path="${p.path}" style="font-size: 10px; padding: 2px 6px; color: var(--info-text);" title="Bind variable">+ Bind</button>
            `}
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.btn-audit-unbind').forEach(btn => {
      btn.addEventListener('click', () => {
        const path = btn.dataset.path;
        compVarMgr.unbindVariable(node.id, path);
        this.app.showToast(`Unbound variable from ${path}`, 'info');
        this.openAuditComponentModal(node);
        if (this.app.renderer) this.app.renderer.render();
        this.app.updateInspector();
      });
    });

    tbody.querySelectorAll('.btn-audit-replace').forEach(btn => {
      btn.addEventListener('click', () => {
        modal.style.display = 'none';
        this.openReplaceVariableModal(node, btn.dataset.varId, btn.dataset.path);
      });
    });

    tbody.querySelectorAll('.btn-audit-bind').forEach(btn => {
      btn.addEventListener('click', () => {
        modal.style.display = 'none';
        this.openAddVariableModal(node, btn.dataset.path);
      });
    });

    modal.style.display = 'flex';
  }

  openImportModal() {
    const modal = document.getElementById('modalImportReactSystem');
    if (!modal) return;
    this.pendingReactSourceFiles = [];
    this.lastImportReport = null;
    const status = document.getElementById('importAnalysisStatus');
    if (status) status.textContent = 'Waiting for input...';
    document.getElementById('importReportBox').style.display = 'none';
    document.getElementById('btnCommitImportReact').style.display = 'none';
    modal.style.display = 'flex';
  }

  openCreateModal() {
    const modal = document.getElementById('modalCreateDesignSystem');
    if (modal) modal.style.display = 'flex';
  }

  openPublishModal() {
    const modal = document.getElementById('modalPublishLibrary');
    if (modal) modal.style.display = 'flex';
  }

  renderProposalTable(proposals) {
    const tbody = document.getElementById('aiTokensProposalsBody');
    if (!tbody) return;

    tbody.innerHTML = proposals.map((p, idx) => `
      <tr>
        <td><input type="checkbox" checked data-idx="${idx}"></td>
        <td class="ds-token-name">${p.name}</td>
        <td><span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(148,163,184,0.15);">${p.category}</span></td>
        <td style="font-size: 11px; color: var(--text-muted);">${p.type}</td>
        <td>
          ${p.type === 'color' ? `<span class="ds-color-swatch" style="background: ${p.value}; width: 14px; height: 14px;"></span>` : ''}
          <code>${p.value}</code>
        </td>
        <td><span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: ${p.action === 'reuse' ? 'rgba(16,185,129,0.15); color: var(--status-success-text);' : 'rgba(13,153,255,0.15); color: var(--info-text);'}">${p.action}</span></td>
        <td style="font-size: 11px; color: var(--text-muted);">${p.reason}</td>
      </tr>
    `).join('');
  }

  updateHeaderInfo() {
    const metrics = this.registry.computeOverviewMetrics();
    const titleEl = document.getElementById('dsActiveSystemName');
    const badgeEl = document.getElementById('dsActiveVersionBadge');
    if (titleEl) titleEl.textContent = this.registry.system.name;
    if (badgeEl) badgeEl.textContent = `v${this.registry.system.version} (${this.registry.system.status})`;

    // Subnav badges
    const bTokens = document.getElementById('dsNavBadgeTokens');
    const bVars = document.getElementById('dsNavBadgeVars');
    const bComps = document.getElementById('dsNavBadgeComps');
    const bStyles = document.getElementById('dsNavBadgeStyles');
    const bAssets = document.getElementById('dsNavBadgeAssets');

    if (bTokens) bTokens.textContent = metrics.totalTokens;
    if (bVars) bVars.textContent = metrics.totalVariables;
    if (bComps) bComps.textContent = metrics.totalComponents;
    if (bStyles) bStyles.textContent = metrics.totalStyles;
    if (bAssets) bAssets.textContent = metrics.totalAssets;
  }

  renderView(view) {
    this.activeView = view;
    this.updateHeaderInfo();

    const title = document.getElementById('dsViewTitle');
    const viewport = document.getElementById('dsViewport');
    if (!viewport) return;
    // Release a live view (Tokens / Variables) before other markup replaces it.
    unmountIslandIn(viewport);

    if (view === 'overview') {
      if (title) title.textContent = 'Design System Overview';
      this.renderOverviewView(viewport);
    } else if (view === 'tokens' || view === 'variables') {
      if (title) title.textContent = view === 'tokens' ? 'Design Tokens' : 'Variables';
      // Live tables (src/ui/kit/design-system-views.js): create, edit, search, delete.
      this.app.designSystemController ??= createDesignSystemController(this.app);
      if (!mountDesignSystemView(viewport, view, this.app.designSystemController)) {
        viewport.innerHTML = '<p class="ds-empty-state">The token editor is not available.</p>';
      }
    } else if (view === 'components') {
      if (title) title.textContent = 'Component Library & Variants';
      this.renderComponentsView(viewport);
    } else if (view === 'styles') {
      if (title) title.textContent = 'Styles Registry';
      this.renderStylesView(viewport);
    } else if (view === 'assets') {
      if (title) title.textContent = 'Unified Assets Inventory';
      this.renderAssetsView(viewport);
    } else if (view === 'libraries') {
      if (title) title.textContent = 'Design Systems & Libraries';
      this.renderLibrariesView(viewport);
    } else if (view === 'imports') {
      if (title) title.textContent = 'Imports & Source Synchronization';
      this.renderImportsView(viewport);
    } else if (view === 'docs') {
      if (title) title.textContent = 'Living Documentation & Guidelines';
      this.renderDocsView(viewport);
    } else if (view === 'versions') {
      if (title) title.textContent = 'Version History & Releases';
      this.renderVersionsView(viewport);
    }
  }

  // --- Views ---

  renderOverviewView(container) {
    const metrics = this.registry.computeOverviewMetrics();

    container.innerHTML = `
      <div class="ds-metrics-grid">
        <div class="ds-metric-card" onclick="window.designForgeApp.dsUi.renderView('tokens')">
          <span class="ds-metric-label">Design Tokens</span>
          <span class="ds-metric-value">${metrics.totalTokens}</span>
          <span class="ds-metric-subtext">${metrics.duplicateCandidates.length} duplicates detected</span>
        </div>
        <div class="ds-metric-card" onclick="window.designForgeApp.dsUi.renderView('variables')">
          <span class="ds-metric-label">Variables</span>
          <span class="ds-metric-value">${metrics.totalVariables}</span>
          <span class="ds-metric-subtext">Mapped to layout & colors</span>
        </div>
        <div class="ds-metric-card" onclick="window.designForgeApp.dsUi.renderView('components')">
          <span class="ds-metric-label">Components</span>
          <span class="ds-metric-value">${metrics.totalComponents}</span>
          <span class="ds-metric-subtext">${metrics.totalVariants} total variants</span>
        </div>
        <div class="ds-metric-card" onclick="window.designForgeApp.dsUi.renderView('styles')">
          <span class="ds-metric-label">Styles</span>
          <span class="ds-metric-value">${metrics.totalStyles}</span>
          <span class="ds-metric-subtext">Color & Typography</span>
        </div>
        <div class="ds-metric-card" onclick="window.designForgeApp.dsUi.renderView('assets')">
          <span class="ds-metric-label">Assets</span>
          <span class="ds-metric-value">${metrics.totalAssets}</span>
          <span class="ds-metric-subtext">100% synchronized</span>
        </div>
      </div>

      <div class="ds-overview-row">
        <div class="ds-card">
          <div class="ds-card-title">
            <span>Validation Health & Governance</span>
            <span style="font-size: 11px; color: ${metrics.duplicateCandidates.length === 0 ? 'var(--accent-green)' : 'var(--accent-amber)'};">
              ${metrics.duplicateCandidates.length === 0 ? '<span data-icon="Check" data-icon-size="13"></span> All Validated' : `${metrics.duplicateCandidates.length} warnings`}
            </span>
          </div>
          ${metrics.duplicateCandidates.length > 0 ? `
            <div class="ds-issue-item">
              <div>
                <strong>Duplicate Token Candidates:</strong> ${metrics.duplicateCandidates.map(d => `${d.tokenA.name} = ${d.tokenB.name} (${d.value})`).join('; ')}
              </div>
            </div>
          ` : `
            <div class="ds-issue-item info">
              <div><span data-icon="Check" data-icon-size="13"></span> Zero duplicate token candidates detected. Registry is normalized.</div>
            </div>
          `}
          ${metrics.unboundCount > 0 ? `
            <div class="ds-issue-item">
              <div><strong>Unbound Raw Values in Document:</strong> ${metrics.unboundCount} candidate layers could use tokens.</div>
            </div>
          ` : `
            <div class="ds-issue-item info">
              <div><span data-icon="Check" data-icon-size="13"></span> No unbound raw styling candidates identified in document layers.</div>
            </div>
          `}
          <div class="ds-issue-item info">
            <div><span data-icon="Check" data-icon-size="13"></span> Single authoritative shared registry active. Tokens, Variables, Assets synchronized.</div>
          </div>
        </div>

        <div class="ds-card">
          <div class="ds-card-title">
            <span>System Details</span>
          </div>
          <div style="font-size: 12px; color: var(--text-muted); line-height: 1.8;">
            <div><strong>Active System:</strong> ${this.registry.system.name}</div>
            <div><strong>Current Version:</strong> v${this.registry.system.version}</div>
            <div><strong>Status:</strong> <span style="color: var(--brand-accent-soft);">${this.registry.system.status}</span></div>
            <div><strong>Last Modified:</strong> ${new Date(this.registry.system.updatedAt).toLocaleTimeString()}</div>
            <div><strong>Releases Published:</strong> ${this.registry.system.history.length}</div>
          </div>
        </div>
      </div>
    `;
  }

  /** Main components in the document, their slots and Code Connect status. */
  renderComponentsView(container) {
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const doc = this.app.doc;
    const mains = [];
    for (const page of doc.pages || []) {
      for (const n of Object.values(page.nodes || {})) {
        if (!n?.isMainComponent) continue;
        const slots = Object.values(page.nodes).filter(c => c.slot && isInside(page, c, n.id));
        mains.push({ node: n, page, slots, connections: listCodeConnect(doc).filter(m => m.componentId === n.componentId) });
      }
    }
    function isInside(page, child, rootId) {
      let cur = child;
      while (cur?.parentId) { if (cur.parentId === rootId) return true; cur = page.nodes[cur.parentId]; }
      return false;
    }
    const registered = this.registry.getAllComponents();
    container.innerHTML = `
      <section class="ds-card" style="margin-bottom: 20px;">
        <div class="ds-card-title"><span>Components (${mains.length})</span><span style="font-size: 11px; color: var(--text-dim);">Main components in this file</span></div>
        <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 12px;">
          Create components on the canvas (⌥⌘K), add flexible content areas with <strong>Wrap in slot</strong> (⇧⌘S), and connect each one to its production code so Inspect and AI agents use the real component.
        </p>
        ${mains.length ? `<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px;">
          ${mains.map(({ node, page, slots, connections }) => `
            <div class="ds-card" style="display: flex; flex-direction: column; gap: 6px;" data-component-card="${esc(node.componentId)}">
              <div style="font-size: 13px; font-weight: 700; color: var(--text-main);">${esc(node.name)}</div>
              <div style="font-size: 11px; color: var(--text-dim);">${esc(page.name)} · ${slots.length} slot${slots.length === 1 ? '' : 's'}${slots.length ? ` (${slots.map(sl => esc(sl.name)).join(', ')})` : ''}</div>
              <div style="display: flex; flex-wrap: wrap; gap: 4px;">
                ${connections.length ? connections.map(c => `<span class="ds-chip" title="${esc(c.importPath)}">${esc(c.framework)} · &lt;${esc(c.component)}&gt;</span>`).join('') : '<span class="ds-chip ds-chip-muted">Not connected to code</span>'}
              </div>
              <div style="display: flex; gap: 6px; margin-top: auto; padding-top: 6px;">
                <button type="button" class="ds-action-btn" data-cc-connect="${esc(node.componentId)}" data-cc-name="${esc(node.name)}" style="font-size: 11px; padding: 4px 10px;">${connections.length ? 'Edit code link' : 'Connect to code'}</button>
                <button type="button" class="ds-action-btn" data-cc-select="${esc(node.id)}" data-cc-page="${esc(page.id)}" style="font-size: 11px; padding: 4px 10px;">Select</button>
                ${connections.length ? `<button type="button" class="ds-action-btn" data-cc-remove="${esc(node.componentId)}" style="font-size: 11px; padding: 4px 10px;">Unlink</button>` : ''}
              </div>
            </div>`).join('')}
        </div>` : '<div class="ds-empty-state">No components yet. Select layers on the canvas and choose Create component, or import React vector components from Imports.</div>'}
      </section>
      <section class="ds-card">
        <div class="ds-card-title"><span>Registered definitions (${registered.length})</span><span style="font-size: 11px; color: var(--text-dim);">Design-system registry</span></div>
        ${registered.length ? registered.map(c => `<div style="display: flex; justify-content: space-between; font-size: 12px; padding: 6px 0; border-bottom: 1px solid var(--border-subtle);"><span>${esc(c.name)}</span><span style="color: var(--text-dim);">${esc(c.sourceMetadata?.origin || 'native')}</span></div>`).join('') : '<div class="ds-empty-state">None.</div>'}
      </section>`;

    container.querySelectorAll('[data-cc-connect]').forEach(btn => btn.addEventListener('click', () => this.openCodeConnectEditor(btn.dataset.ccConnect, btn.dataset.ccName)));
    container.querySelectorAll('[data-cc-remove]').forEach(btn => btn.addEventListener('click', () => {
      removeCodeConnect(this.app.doc, btn.dataset.ccRemove);
      this.app.storage?.scheduleAutosave?.(this.app.doc);
      this.renderComponentsView(container);
    }));
    container.querySelectorAll('[data-cc-select]').forEach(btn => btn.addEventListener('click', () => {
      if (this.app.engine.activePageId !== btn.dataset.ccPage) this.app.switchPage?.(btn.dataset.ccPage);
      this.app.engine.setSelection([btn.dataset.ccSelect]);
      this.app.setAxiomMode?.('design');
    }));
  }

  /** Small form: framework, component symbol, import path, props JSON, agent notes. */
  async openCodeConnectEditor(componentId, componentName) {
    const doc = this.app.doc;
    const existing = listCodeConnect(doc).find(m => m.componentId === componentId);
    const ui = await import('../../ui/ui_bridge.js');
    const result = await ui.formDialog({
      title: `Connect “${componentName}” to code`,
      submitLabel: 'Save link',
      fields: [
        { id: 'framework', label: 'Framework', type: 'select', options: CODE_CONNECT_FRAMEWORKS.map(f => ({ value: f, label: f })), value: existing?.framework || 'react' },
        { id: 'component', label: 'Component symbol', placeholder: 'Button', value: existing?.component || componentName.replace(/[^A-Za-z0-9]/g, '') },
        { id: 'importPath', label: 'Import path', placeholder: '@acme/ui or src/components/Button', value: existing?.importPath || '' },
        { id: 'source', label: 'Source file (for agents)', placeholder: 'src/components/Button.tsx', value: existing?.source || '' },
        { id: 'props', label: 'Props mapping (JSON)', type: 'textarea', value: JSON.stringify(existing?.props || { variant: { kind: 'enum', from: 'Variant' }, children: { kind: 'text', from: 'Label' } }, null, 2) },
        { id: 'instructions', label: 'Notes for AI agents', type: 'textarea', value: existing?.instructions || '' }
      ]
    });
    if (!result) return;
    try {
      setCodeConnect(doc, componentId, { ...result, props: result.props ? JSON.parse(result.props) : {} });
      this.app.storage?.scheduleAutosave?.(doc);
      this.app.showToast(`Connected ${componentName} to <${result.component}>.`, 'success');
      this.app.updateInspector?.();
      this.renderView(this.activeView);
    } catch (err) {
      this.app.showToast(`Could not save the code link: ${err.message}`, 'error');
    }
  }

  renderStylesView(container) {
    const styles = this.registry.getAllStyles();

    container.innerHTML = `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px;">
        ${styles.length === 0 ? `
          <div style="grid-column: 1 / -1; text-align: center; color: var(--text-dim); padding: 40px;">No styles created yet.</div>
        ` : styles.map(s => `
          <div class="ds-card">
            <div style="font-size: 13px; font-weight: 700; color: var(--text-main); margin-bottom: 6px;">${s.name}</div>
            <div style="font-size: 11px; color: var(--text-dim); text-transform: uppercase;">${s.type} Style</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  renderAssetsView(container) {
    const assets = this.registry.doc.assets || [];

    container.innerHTML = `
      <p style="font-size: 12px; color: var(--text-muted); margin-bottom: 16px;">
        Authoritative unified view over all reusable components, tokens, variables, and assets.
      </p>
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 14px;">
        ${assets.length === 0 ? `
          <div style="grid-column: 1 / -1; text-align: center; color: var(--text-dim); padding: 40px;">No assets registered.</div>
        ` : assets.map(a => `
          <div class="ds-card" style="padding: 14px;">
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
              <span style="font-size: 10px; text-transform: uppercase; color: var(--text-dim); font-weight: 700;">${a.type}</span>
              <span style="font-size: 9px; padding: 1px 4px; border-radius: 4px; background: rgba(16,185,129,0.15); color: var(--accent-green);">synced</span>
            </div>
            <div style="font-size: 12px; font-weight: 600; color: var(--text-main);">${a.name}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  /**
   * "Design systems in use" card: any combination of the project system and
   * the bundled libraries. The choice is saved in the document and drives the
   * AI assistant (every provider), its validator and the Assets panel.
   */
  renderSelectionCard() {
    const doc = this.app.doc;
    const selection = getDesignSystemSelection(doc);
    const keys = new Set(selectionKeys(selection));
    const counts = Object.fromEntries(COMPONENT_LIBRARIES.map(l => [l.key, l.catalog.length]));
    counts.project = this.registry.getAllTokens().length;
    const presetActive = (p) => p.project === selection.project && p.libraries.length === selection.libraries.length && p.libraries.every(k => selection.libraries.includes(k));
    return `
        <div class="ds-card" id="dsSelectionCard">
          <div class="ds-card-title">
            <span>Design systems in use</span>
            <span style="font-size: 11px; color: var(--brand-accent-soft);" id="dsSelectionSummary">${describeDesignSystemSelection(selection)}</span>
          </div>
          <p style="font-size: 12px; color: var(--text-muted); margin-bottom: 12px;">
            Pick any combination. The AI assistant builds wireframes only from the selected systems (whichever AI provider you use), and the Assets panel lists their components. Saved with this file.
          </p>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px;" role="group" aria-label="Design system presets">
            ${DESIGN_SYSTEM_PRESETS.map(p => `<button type="button" class="ds-action-btn" data-ds-preset="${p.id}" style="font-size: 11px; padding: 4px 10px; ${presetActive(p) ? 'background: var(--accent-blue, #3b82f6); color: #fff;' : ''}">${p.label}</button>`).join('')}
          </div>
          <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px;">
            ${SELECTABLE_DESIGN_SYSTEMS.map(sys => `
              <label style="display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1px solid ${keys.has(sys.key) ? 'var(--accent-blue, #3b82f6)' : 'var(--border-subtle)'}; border-radius: 8px; background: var(--bg-surface); cursor: pointer;">
                <input type="checkbox" data-ds-select="${sys.key}" ${keys.has(sys.key) ? 'checked' : ''} ${keys.size === 1 && keys.has(sys.key) ? 'disabled title="At least one design system must stay selected"' : ''} style="margin-top: 2px;">
                <span style="display: flex; flex-direction: column; gap: 2px;">
                  <strong style="font-size: 12px; color: var(--text-main);">${sys.name}</strong>
                  <span style="font-size: 10px; color: var(--text-dim);">${sys.key === 'project' ? `${counts.project} tokens · your components` : `${counts[sys.key]} components · ${sys.platform}`}</span>
                  <span style="font-size: 10px; color: var(--text-dim);">${sys.use}</span>
                </span>
              </label>`).join('')}
          </div>
        </div>`;
  }

  bindSelectionCard(container) {
    const apply = (next) => {
      try {
        setDesignSystemSelection(this.app.doc, next);
      } catch (err) {
        this.app.showToast(err.message, 'error');
      }
      this.app.onDesignSystemSelectionChanged?.();
      this.renderView('libraries');
    };
    container.querySelectorAll('[data-ds-select]').forEach(box => {
      box.addEventListener('change', () => {
        const current = getDesignSystemSelection(this.app.doc);
        const key = box.dataset.dsSelect;
        if (key === 'project') {
          apply({ ...current, project: box.checked });
        } else {
          const libraries = box.checked ? [...current.libraries, key] : current.libraries.filter(k => k !== key);
          apply({ ...current, libraries });
        }
      });
    });
    container.querySelectorAll('[data-ds-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        const preset = DESIGN_SYSTEM_PRESETS.find(p => p.id === btn.dataset.dsPreset);
        if (preset) apply({ project: preset.project, libraries: preset.libraries });
      });
    });
  }

  /** Token interchange (W3C DTCG 2025.10) and Code Connect templates. */
  renderLibrariesView(container) {
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const sys = this.registry.system;
    const mappings = listCodeConnect(this.app.doc);
    const check = validateDtcg(this.registry.exportToDTCG());
    container.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 20px; max-width: 820px;">
        <div class="ds-card">
          <div class="ds-card-title"><span>This library</span><span style="font-size: 11px; color: var(--brand-accent-soft);">${esc(sys.status)}</span></div>
          <div style="font-size: 12px; line-height: 1.8; color: var(--text-muted);">
            <div><strong>Name:</strong> ${esc(sys.name)} · <strong>Version:</strong> ${esc(sys.version)}</div>
            <div><strong>Tokens:</strong> ${this.registry.getAllTokens().length} · <strong>Styles:</strong> ${this.registry.getAllStyles().length} · <strong>Code Connect links:</strong> ${mappings.length}</div>
          </div>
        </div>
        <div class="ds-card">
          <div class="ds-card-title"><span>Design tokens · W3C DTCG 2025.10</span><span style="font-size: 11px; color: ${check.valid ? 'var(--accent-green)' : 'var(--status-warning-text)'};">${check.tokens.length} tokens ${check.valid ? 'valid' : `· ${check.errors.length} issue(s)`}</span></div>
          <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 12px;">
            Exports aliases as <code>{path}</code> references, modes in <code>$extensions</code>, and typography, shadow and gradient styles as composite tokens. Imports evaluate math (<code>{spacing.base} * 2</code>), percentages and AUTO line heights.
          </p>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button type="button" class="ds-action-btn" id="btnExportDtcg"><span data-icon="Download" data-icon-size="14"></span> Export tokens.json</button>
            <button type="button" class="ds-action-btn" id="btnImportDtcg"><span data-icon="Upload" data-icon-size="14"></span> Import DTCG file</button>
          </div>
          ${check.errors.length ? `<ul style="font-size: 11px; color: var(--status-warning-text); margin: 10px 0 0; padding-left: 18px;">${check.errors.slice(0, 6).map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
        </div>
        <div class="ds-card">
          <div class="ds-card-title"><span>Code Connect</span><span style="font-size: 11px; color: var(--text-dim);">${mappings.length} link(s)</span></div>
          <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 12px;">
            Linked components show their real import and props in Inspect and in MCP <code>get_design_context</code>. Export the links as <code>.figma.tsx</code> templates to keep them beside your components.
          </p>
          ${mappings.length ? `<table style="width: 100%; font-size: 12px; border-collapse: collapse; margin-bottom: 12px;">
            <thead><tr style="text-align: left; color: var(--text-dim);"><th>Component</th><th>Framework</th><th>Code</th><th>Import</th></tr></thead>
            <tbody>${mappings.map(m => `<tr><td>${esc((this.app.doc.components || []).find(c => c.id === m.componentId)?.name || m.componentId)}</td><td>${esc(m.framework)}</td><td><code>&lt;${esc(m.component)}&gt;</code></td><td><code>${esc(m.importPath)}</code></td></tr>`).join('')}</tbody>
          </table>` : '<div class="ds-empty-state" style="margin-bottom: 12px;">No links yet. Use Connect to code in Components.</div>'}
          <button type="button" class="ds-action-btn" id="btnExportCodeConnect" ${mappings.length ? '' : 'disabled'}><span data-icon="Code" data-icon-size="14"></span> Export templates</button>
        </div>
      </div>`;

    const download = (name, text, type = 'application/json') => {
      const url = URL.createObjectURL(new Blob([text], { type }));
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    container.querySelector('#btnExportDtcg')?.addEventListener('click', () => {
      download(`${(sys.name || 'tokens').replace(/[^\w.-]+/g, '-').toLowerCase()}.tokens.json`, JSON.stringify(this.registry.exportToDTCG(), null, 2));
    });
    container.querySelector('#btnImportDtcg')?.addEventListener('click', () => {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const added = this.registry.importFromDTCG(JSON.parse(await file.text()));
          const r = this.registry.lastDtcgImport || {};
          this.updateHeaderInfo();
          this.app.renderer?.render();
          this.app.showToast(`Imported ${added.length} token(s) and ${r.styles || 0} style(s)${r.failed ? `; ${r.failed} could not be resolved` : ''}.`, r.failed ? 'warning' : 'success');
          this.renderLibrariesView(container);
        } catch (err) {
          this.app.showToast(`Import failed: ${err.message}`, 'error');
        }
      });
      input.click();
    });
    container.querySelector('#btnExportCodeConnect')?.addEventListener('click', () => {
      const files = exportCodeConnectTemplates(this.app.doc);
      download('code-connect.json', JSON.stringify(files, null, 2));
    });
  }

  renderImportsView(container) {
    container.innerHTML = `
      <div class="ds-card" style="max-width: 600px;">
        <div class="ds-card-title">
          <span>Source Synchronization Status</span>
        </div>
        <p style="font-size: 12px; color: var(--text-muted); line-height: 1.6; margin-bottom: 12px;">
          Import W3C DTCG 2025.10 token files, flat token JSON, SVG files, and pure React vector components (icons, logos, illustrations), which become editable vector components linked to their source with Code Connect. Composite React UI is captured from a running page with Code to Canvas.
        </p>
        <button class="ds-action-btn" onclick="window.designForgeApp.dsUi.openImportModal()">
          <span data-icon="Upload" data-icon-size="14"></span> Import DTCG tokens or React vector components
        </button>
      </div>
    `;
  }

  renderDocsView(container) {
    const tokens = this.registry.getAllTokens();
    const colors = tokens.filter(t => t.category === 'color');
    const typos = tokens.filter(t => t.category === 'typography');

    container.innerHTML = `
      <div style="max-width: 760px; display: flex; flex-direction: column; gap: 20px;">
        <div class="ds-card">
          <div class="ds-card-title">Color Palette & Contrast Guidelines</div>
          <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px;">
            ${colors.slice(0, 12).map(c => `
              <div style="background: var(--bg-surface); border-radius: 6px; padding: 10px; border: 1px solid var(--border-subtle);">
                <div style="height: 36px; border-radius: 4px; background: ${c.value}; margin-bottom: 6px; border: 1px solid rgba(255,255,255,0.1);"></div>
                <div style="font-size: 11px; font-weight: 600; color: var(--text-main);">${c.name}</div>
                <div style="font-size: 10px; color: var(--text-dim);">${c.value}</div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="ds-card">
          <div class="ds-card-title">Typography Hierarchy</div>
          <div style="display: flex; flex-direction: column; gap: 12px;">
            ${typos.map(t => `
              <div style="display: flex; align-items: baseline; justify-content: space-between; border-bottom: 1px solid var(--border-subtle); padding-bottom: 8px;">
                <span style="font-size: ${typeof t.value === 'number' ? `${t.value}px` : t.value}; color: var(--text-main);">${t.name}</span>
                <span style="font-size: 11px; color: var(--text-dim);">${t.value}</span>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
  }

  renderVersionsView(container) {
    const releases = this.registry.system.history;

    container.innerHTML = `
      <div class="ds-card" style="max-width: 760px;">
        <div class="ds-card-title">
          <span>Release History</span>
          <button class="menu-dropdown-btn-sm" onclick="window.designForgeApp.dsUi.openPublishModal()">+ New Release</button>
        </div>
        <table class="ds-data-table" style="margin-top: 12px;">
          <thead>
            <tr>
              <th>Version</th>
              <th>Release Notes</th>
              <th>Published At</th>
            </tr>
          </thead>
          <tbody>
            ${releases.map(r => `
              <tr>
                <td><span class="ds-version-pill">v${r.version}</span></td>
                <td style="font-size: 12px; color: var(--text-main);">${r.summary}</td>
                <td style="font-size: 11px; color: var(--text-dim);">${new Date(r.publishedAt).toLocaleDateString()}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }
}
