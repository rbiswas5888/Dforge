/**
 * DesignForge AI - Central AI Service Orchestrator
 * Coordinates providers, context management, pre-flight validation, atomic execution, and diagnostics
 */

import { PROVIDERS, PRIVACY_MODES, ValidationError, CancellationError, ProviderError, OPERATIONS, buildDesignTools } from './types.js';
import { buildDesignSystemContext, formatDesignSystemBrief } from './design_system_context.js';
import { ContextManager } from './context.js';
import { OperationValidator } from './validator.js';
import { OperationExecutor } from './operations.js';
import { DesignIntelligenceAnalyzer } from './intelligence.js';
import { OpenAIProvider } from './providers/openai-provider.js';
import { GeminiProvider } from './providers/gemini-provider.js';
import { AnthropicProvider } from './providers/anthropic-provider.js';
import { HOSTED_PROVIDERS, PROVIDER_KINDS } from './provider_catalog.js';
import { aiConnect, migrateLegacyKeys } from './connect_client.js';
import { DualReasoningOrchestrator } from './dual_reasoning.js';
import { DesignSystemRepositoryIndexer } from './knowledge/repository_indexer.js';
import { ReactCompiler } from '../engine/compiler.js';
import { parseMarkdownDesignSpec, markdownSpecToOperations } from './markdown_parser.js';

// ─── Journey detection & prompt helpers ────────────────────────────────────────

/**
 * Detects whether a prompt describes a multi-screen user journey.
 * @param {string} prompt
 * @returns {{ isJourney: boolean, confidence: 'high'|'medium'|'low' }}
 */
export function detectJourneyIntent(prompt) {
  if (!prompt || typeof prompt !== 'string') return { isJourney: false, confidence: 'low' };
  const lower = prompt.toLowerCase();
  const high = [
    /\buser journey\b/, /\bcomplete flow\b/, /\ball screens?\b/, /\bonboarding flow\b/,
    /\bcheckout flow\b/, /\bsign[- ]?up flow\b/, /\blogin flow\b/, /\bauth(?:entication)? flow\b/,
    /\bend[- ]to[- ]end\b/, /\bmulti[- ]?screen\b/, /\bfull app\b/, /\bwhole app\b/,
    /\bprototype flow\b/, /\bwire(?:frame)? the (?:entire|whole|complete|full)\b/
  ];
  const medium = [
    /\bscreens?\b/, /\bpages?\b/, /\bviews?\b/, /\bnavigat/, /\btransition\b/,
    /\bflow\b/, /\bjourney\b/, /\bsteps?\b/, /\bprototype\b/
  ];
  if (high.some(p => p.test(lower))) return { isJourney: true, confidence: 'high' };
  if (medium.filter(p => p.test(lower)).length >= 2) return { isJourney: true, confidence: 'medium' };
  return { isJourney: false, confidence: 'low' };
}

function buildJourneyPrompt(originalPrompt, context) {
  const pageNames = context.allPages?.map(p => p.name).join(', ') || 'none';
  return `${originalPrompt}

--- JOURNEY GENERATION INSTRUCTIONS ---
Generate ALL screens for this user journey in a single response:
1. Call CreatePage for each screen (use a short id like "login", "home", "dashboard")
2. Build each screen's content with CreateNode / InsertComponent; tag each op with pageId matching its screen's id
3. After all screens, call CreatePrototypeConnection to wire navigation:
   - sourceNodeId: id of the primary CTA/button on the source screen
   - targetPageId: the id from the destination screen's CreatePage
   - trigger: "click", action: "navigate", animation: "slide"
4. Set isFlowStart: true on the first screen's CreatePage with a descriptive flowName
5. Use semantic screen names: "Login", "Home", "Profile" — not "Screen 1"
Existing pages in document: ${pageNames}
--- END INSTRUCTIONS ---`;
}

// ───────────────────────────────────────────────────────────────────────────────

export class DesignForgeAIService {
  constructor(document, commandEngine) {
    this.doc = document;
    this.engine = commandEngine;

    this.contextManager = new ContextManager(document, commandEngine);
    this.validator = new OperationValidator(document);
    this.executor = new OperationExecutor(commandEngine);
    this.intelligence = new DesignIntelligenceAnalyzer(document, commandEngine);
    this.repoIndexer = new DesignSystemRepositoryIndexer(null, document);
    this.registry = null;
    this.validator.setEngine(commandEngine);
    this.validator.designSystemContextProvider = () => this.getDesignSystemContext();

    // Active controller for request cancellation
    this.activeAbortController = null;

    // Providers registry
    this.providers = new Map();
    // Hosted providers come from one catalog (src/ai/provider_catalog.js).
    for (const entry of HOSTED_PROVIDERS) {
      if (entry.kind === PROVIDER_KINDS.ANTHROPIC) this.registerProvider(new AnthropicProvider());
      else if (entry.kind === PROVIDER_KINDS.GEMINI) this.registerProvider(new GeminiProvider());
      else this.registerProvider(new OpenAIProvider({ name: entry.id }));
    }

    this.dualOrchestrator = new DualReasoningOrchestrator(
      this.providers.get(PROVIDERS.OPENAI),
      this.providers.get(PROVIDERS.GEMINI)
    );

    // Keys and endpoints live on the server (Settings › AI); only the model
    // choice is kept in this browser.
    for (const provider of this.providers.values()) {
      const savedModel = this.loadSetting(`model_${provider.name}`);
      if (savedModel) provider.model = savedModel;
    }
    this.connect = aiConnect;
    /** Last GET /api/ai/status answer (sign-in, provider statuses, built-in allowance). */
    this.connectionStatus = null;

    // Saved choices. Providers or modes that no longer exist (the removed
    // local engines and "local only" privacy) fall back to the defaults.
    const savedProvider = this.loadSetting('ai_active_provider');
    this.activeProviderName = this.providers.has(savedProvider) || savedProvider === PROVIDERS.DUAL ? savedProvider : PROVIDERS.AUTO;
    const savedPrivacy = this.loadSetting('ai_privacy_mode');
    this.privacyMode = Object.values(PRIVACY_MODES).includes(savedPrivacy) ? savedPrivacy : PRIVACY_MODES.ALLOW_HOSTED;
    this.contextManager.setPrivacyMode(this.privacyMode);

    this.history = [];
  }

  setRegistry(registry) {
    this.registry = registry;
    this.executor.setRegistry(registry);
    if (this.repoIndexer) {
      this.repoIndexer.setRegistryAndDoc(registry, this.doc);
    }
  }

  /**
   * Points the whole AI pipeline at a newly opened document. Without this the
   * context, validator and executor kept reading and writing the document
   * that was open when the app started.
   */
  setDocument(document, commandEngine, registry = this.registry) {
    this.doc = document;
    this.engine = commandEngine;
    this.contextManager.doc = document;
    this.contextManager.engine = commandEngine;
    this.validator.doc = document;
    this.validator.activePageId = document?.pages?.[0]?.id;
    this.validator.setEngine(commandEngine);
    this.executor.engine = commandEngine;
    this.intelligence.doc = document;
    this.intelligence.engine = commandEngine;
    this.setRegistry(registry);
  }

  /** Every design system available to the project (see design_system_context.js). */
  getDesignSystemContext() {
    return buildDesignSystemContext({ registry: this.registry, doc: this.doc });
  }

  loadSetting(key) {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(`designforge_${key}`);
    }
    return null;
  }

  saveSetting(key, val) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`designforge_${key}`, val);
    }
  }

  registerProvider(provider) {
    this.providers.set(provider.name, provider);
  }

  /**
   * Applies what the server reports about .env.local (GET /api/ai/defaults):
   * which providers have a key there and their default model. Values are
   * never sent to the browser, only whether they are set.
   */
  applyServerProviderStatus(status = {}) {
    this.serverProviderStatus = status;
    for (const [name, info] of Object.entries(status)) {
      const provider = this.providers.get(name);
      if (!provider || !info) continue;
      provider.serverKey = Boolean(info.serverKey);
      provider.serverEndpoint = Boolean(info.serverEndpoint);
      if (info.defaultModel && !this.loadSetting(`model_${name}`)) provider.model = info.defaultModel;
    }
  }

  /**
   * Applies GET /api/ai/status: a provider is connected when the signed-in
   * user saved a key, the server has a built-in key, or a keyless local
   * server (Ollama) is running.
   */
  applyConnectionStatus(status) {
    this.connectionStatus = status || null;
    for (const entry of status?.providers || []) {
      const provider = this.providers.get(entry.id);
      if (!provider) continue;
      provider.connected = ['connected', 'builtin', 'running'].includes(entry.status);
      provider.connectionStatus = entry.status;
      if (entry.defaultModel && !this.loadSetting(`model_${entry.id}`)) provider.model = entry.defaultModel;
    }
  }

  /** Refreshes provider statuses from the server. Returns the status, or null when it is unreachable. */
  async refreshConnections() {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
    try {
      const status = await aiConnect.status();
      this.applyConnectionStatus(status);
      return status;
    } catch {
      return null;
    }
  }

  /**
   * On start: moves keys an older version kept in localStorage to the server,
   * then loads provider statuses. Returns { status, migrated }.
   */
  async loadServerDefaults() {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
    let migrated = [];
    try {
      if (typeof localStorage !== 'undefined' && Object.keys(localStorage).some(k => k.startsWith('designforge_api_key_'))) {
        migrated = await migrateLegacyKeys(localStorage);
      }
    } catch { /* tried again next start */ }
    const status = await this.refreshConnections();
    return status ? { status, migrated } : null;
  }

  /**
   * The provider behind a name. AUTO picks the first provider with a key.
   * Returns null when nothing is configured or the name is unknown.
   */
  getProvider(name = this.activeProviderName) {
    if (name === PROVIDERS.AUTO) {
      for (const entry of HOSTED_PROVIDERS) {
        const provider = this.providers.get(entry.id);
        if (provider?.isConfigured) return provider;
      }
      return null;
    }
    if (name === PROVIDERS.DUAL) {
      return this.dualOrchestrator;
    }
    return this.providers.get(name) || null;
  }

  setActiveProvider(name) {
    if (this.providers.has(name) || name === PROVIDERS.AUTO || name === PROVIDERS.DUAL) {
      this.activeProviderName = name;
      this.saveSetting('ai_active_provider', name);
    }
  }

  setProvider(name) {
    return this.setActiveProvider(name);
  }

  setPrivacyMode(mode) {
    this.privacyMode = mode;
    this.contextManager.setPrivacyMode(mode);
    this.saveSetting('ai_privacy_mode', mode);
  }

  /**
   * Model choice per provider. Keys and endpoints are not accepted here: they
   * are saved on the server through Settings › AI (aiConnect.saveKey).
   */
  configureProvider(name, config, options = {}) {
    const persist = options.persist !== false;
    const provider = this.providers.get(name);
    if (provider) {
      if (config.model !== undefined) {
        provider.model = config.model;
        if (persist) this.saveSetting(`model_${name}`, config.model);
      }
    }
  }

  /**
   * Lists models available on a remote provider .
   * Returns { models, error } so the caller can gracefully fall back.
   */
  async listProviderModels(name) {
    const provider = this.providers.get(name);
    if (!provider || typeof provider.listModels !== 'function') {
      return { models: [], error: `Provider "${name}" does not expose model discovery.` };
    }
    try {
      const models = await provider.listModels();
      return { models, error: null };
    } catch (err) {
      return { models: [], error: err.message };
    }
  }

  /** Removes the signed-in user's saved key for a provider (on the server). */
  async clearProviderApiKey(name) {
    if (!this.providers.get(name)) throw new Error(`Unknown AI provider "${name}".`);
    const result = await aiConnect.removeKey(name);
    await this.refreshConnections();
    return result;
  }

  /**
   * Cancels any active in-flight generation request
   */
  cancel() {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  /**
   * Submits a natural-language request, produces a validated plan, and returns diff
   * @param {string} prompt - User request
   * @param {Function} onProgress - Progress reporter callback
   * @returns {Promise<{ plan: Object, validation: Object }>}
   */
  async plan(prompt, onProgress = null) {
    this.cancel(); // Abort previous if running
    this.activeAbortController = new AbortController();
    const signal = this.activeAbortController.signal;

    if (this.activeProviderName !== PROVIDERS.DUAL && !this.getProvider()) {
      throw new ProviderError(
        'No AI provider is connected. Open Settings › AI to connect one: "Connect with OpenRouter" needs no key, Ollama runs on your computer, or paste a key.',
        this.activeProviderName
      );
    }

    try {
      // 1. Build compact, relevant context
      const context = this.contextManager.buildContext();

      // Retrieve targeted Design System repository context (Spec Part C) —
      // kept for citations; the model itself gets the complete brief below.
      const ragContext = this.repoIndexer.retrieveRelevantContext(prompt);

      // Every provider receives the same complete design-system brief and the
      // InsertComponent tool limited to this project's components, so the
      // result uses the design systems whichever model is selected.
      const designSystem = this.getDesignSystemContext();
      const designSystemBrief = formatDesignSystemBrief(designSystem, { maxChars: 60000 });
      const tools = buildDesignTools(designSystem);
      context.designSystems = {
        project: designSystem.projectSystemName,
        tokenCount: designSystem.tokens.length,
        componentCount: designSystem.componentRefs.length,
        primaryWebLibrary: designSystem.primaryWebLibrary
      };
      const generationOptions = { signal, onProgress, ragContext, designSystem, designSystemBrief, tools };

      // 2. Check for Code-Aware query
      const lower = prompt.toLowerCase();
      if (lower.startsWith('generate react') || lower.startsWith('explain react') || lower.includes('code export')) {
        return this.handleCodeAwareQuery(prompt, context);
      }

      // 3. Delegate to active provider or dual-reasoning orchestrator
      let rawPlan;
      let activeModelName = 'default';
      let activeProviderLabel = this.activeProviderName;

      if (this.activeProviderName === PROVIDERS.DUAL) {
        rawPlan = await this.dualOrchestrator.reason(prompt, context, generationOptions);
        activeModelName = `${rawPlan.models?.openai || 'gpt-4o'} + ${rawPlan.models?.gemini || 'gemini-2.5-pro'}`;
        activeProviderLabel = 'Dual Reasoning (ChatGPT + Gemini)';
      } else {
        const provider = this.getProvider();
        // Inject journey instructions when the prompt describes a multi-screen flow
        const journeyIntent = detectJourneyIntent(prompt);
        const effectivePrompt = journeyIntent.isJourney ? buildJourneyPrompt(prompt, context) : prompt;
        if (journeyIntent.isJourney && onProgress) {
          onProgress({ step: 1, total: 3, message: `Journey mode (${journeyIntent.confidence} confidence) — generating multi-screen flow...` });
        }
        rawPlan = await provider.generate(effectivePrompt, context, generationOptions);
        rawPlan.usage = provider.lastUsage || null;
        activeModelName = provider.model;
        activeProviderLabel = provider.name;
      }

      // 4. Pre-flight strict validation & risk assessment
      const validation = this.validator.validate(rawPlan.operations);
      const riskAssessment = this.validator.assessRisk(rawPlan.operations);
      const diagnosticReport = this.intelligence.audit();
      const validationReport = this.validator.buildValidationReport(validation, diagnosticReport);

      if (!validation.valid) {
        throw new ValidationError(`Proposed operations failed validation:\n${validation.errors.join('\n')}`, validation.errors);
      }

      const verifiedPlan = {
        id: `plan_${Date.now()}`,
        status: riskAssessment.approvalRequired ? 'approval_required' : 'proposed',
        prompt,
        intent: rawPlan.intent || prompt,
        goal: rawPlan.intent || prompt,
        explanation: rawPlan.explanation || 'Design plan synthesized successfully.',
        operations: rawPlan.operations,
        dfir: rawPlan.dfir || null,
        uxAnalysis: rawPlan.uxAnalysis || null,
        accessibilityReport: rawPlan.accessibilityReport || null,
        specCoverage: rawPlan.specCoverage || null,
        ambiguities: rawPlan.ambiguities || null,
        riskLevel: riskAssessment.level,
        approvalRequired: riskAssessment.approvalRequired,
        risks: riskAssessment.reasons,
        validationReport,
        provider: activeProviderLabel,
        model: activeModelName,
        citations: ragContext.citations || [],
        retrievedComponents: ragContext.retrievedComponents || [],
        retrievedTokens: ragContext.retrievedTokens || [],
        dualReasoningAnalysis: rawPlan.dualReasoningAnalysis || null,
        designSystemUsage: this.summarizeDesignSystemUsage(rawPlan.operations, designSystem),
        usage: rawPlan.usage || null,
        timestamp: new Date().toISOString()
      };

      this.history.push({ prompt, plan: verifiedPlan });
      return { plan: verifiedPlan, validation, validationReport, riskAssessment };
    } finally {
      this.activeAbortController = null;
    }
  }

  /** Which design-system components a plan places (shown with the plan). */
  summarizeDesignSystemUsage(operations, designSystem) {
    const inserts = (operations || []).filter(op => (op.type || op.op) === OPERATIONS.INSERT_COMPONENT || (op.type || op.op) === 'insertComponent');
    const byLibrary = {};
    for (const op of inserts) {
      const scope = String(op.componentRef || '').split('/')[0] || 'unknown';
      const lib = designSystem?.libraries.find(l => l.key === scope)?.name ||
        (scope === 'project' || scope === 'local' ? designSystem?.projectSystemName : scope);
      byLibrary[lib] = (byLibrary[lib] || 0) + 1;
    }
    return { componentCount: inserts.length, byLibrary, availableComponents: designSystem?.componentRefs.length || 0 };
  }

  /**
   * Generates a multi-screen design from a Markdown specification.
   * When an LLM provider is connected, sends the full spec to the model for custom content and
   * prototype wiring. Without an LLM, falls back to template-based generation per screen.
   *
   * @param {string} markdownText
   * @param {Function} [onProgress]
   * @returns {Promise<{ plan: Object, validation: Object }>}
   */
  async generateFromMarkdownSpec(markdownText, onProgress = null) {
    const spec = parseMarkdownDesignSpec(markdownText);
    const isMultiScreen = spec.screens.length > 1;
    const provider = this.getProvider();

    if (provider?.isConfigured) {
      const screenList = spec.screens.map((s, i) =>
        `${i + 1}. "${s.name}" (${s.width || 1440}×${s.height || 900})` +
        (s.components?.length ? ': ' + s.components.slice(0, 5).join(', ') : '')
      ).join('\n');

      const llmPrompt = isMultiScreen
        ? `Generate a complete multi-screen application with the following screens:\n\n${screenList}\n\nObjective: ${spec.objective || ''}\nBehaviors: ${(spec.behaviors || []).join('; ')}\n\nFull specification:\n${markdownText}`
        : `Create wireframes that satisfy every requirement in this specification:\n\n${markdownText}`;

      return this.plan(llmPrompt, onProgress);
    }

    // Template fallback (no LLM connected)
    if (onProgress) onProgress({ step: 1, total: 2, message: `Parsing ${spec.screens.length} screen(s) from spec...` });
    const { operations, screenCount } = markdownSpecToOperations(spec);
    if (onProgress) onProgress({ step: 2, total: 2, message: 'Building design plan from template...' });

    const validation = this.validator.validate(operations);
    const plan = {
      id: `md_plan_${Date.now()}`,
      status: 'proposed',
      prompt: `Markdown spec: ${spec.title || 'Untitled'}`,
      intent: `${spec.title || 'Untitled'} — ${screenCount} screen(s)`,
      explanation: `Generated ${screenCount} screen(s) from Markdown spec using the template engine. Connect an AI provider for custom content and prototype wiring.`,
      operations,
      provider: 'Markdown Spec Compiler',
      model: 'template',
      screenCount,
      riskLevel: 'low',
      approvalRequired: false,
      risks: [],
      specCoverage: (spec.screens || []).map(s => ({ requirement: s.name, status: 'covered' })),
      ambiguities: [],
      designSystemUsage: { componentCount: 0, byLibrary: {}, availableComponents: 0 },
      citations: [],
      timestamp: new Date().toISOString()
    };

    return { plan, validation };
  }

  /**
   * Applies an approved plan to the document via CommandEngine with Risk Gate
   */
  applyPlan(plan, userApproved = false) {
    if (!plan || !plan.operations) return null;
    const validation = this.validator.validate(plan.operations);
    if (!validation.valid) {
      throw new ValidationError(`Cannot execute invalid operations: ${validation.errors.join(', ')}`);
    }

    const riskAssessment = this.validator.assessRisk(plan.operations);
    if (riskAssessment.approvalRequired && !userApproved) {
      return {
        status: 'blocked',
        approvalRequired: true,
        riskLevel: riskAssessment.level,
        risks: riskAssessment.reasons,
        message: 'Explicit user confirmation required for high-risk operations.'
      };
    }

    const report = this.executor.execute(plan.operations, `AI: ${plan.intent || plan.goal}`);
    const postDiagnostics = this.intelligence.audit();
    report.validationReport = this.validator.buildValidationReport(validation, postDiagnostics);
    report.status = report.errors && report.errors.length > 0 ? 'partial' : 'succeeded';
    return report;
  }


  /**
   * Code-Aware query handler (analyzes React compiler output for current selection)
   */
  handleCodeAwareQuery(prompt, context) {
    const selected = context.selection?.[0];
    const compiler = new ReactCompiler(this.doc);

    let explanation = '';
    if (selected) {
      const page = this.engine.getActivePage();
      const node = page.nodes[selected.id];
      const comp = compiler.compileNodeToComponent(node, page);
      explanation = `### React Analysis for '${selected.name}':\n\n\`\`\`tsx\n${comp.tsx}\n\`\`\`\n\n**Semantics:** Tagged as \`<${node.semanticTag || 'div'}>\` with responsive Auto-Layout.`;
    } else {
      explanation = `### Project React Architecture:\n- Root frame exported as standalone TypeScript component with CSS Modules.\n- Design tokens mapped to \`src/tokens/tokens.ts\`.\n- Zero runtime dependencies required.`;
    }

    return {
      plan: {
        id: `code_${Date.now()}`,
        prompt,
        intent: 'React Code Inspection',
        explanation,
        operations: [],
        provider: 'code-aware-engine'
      },
      validation: { valid: true, errors: [], warnings: [], isDestructive: false }
    };
  }

  /**
   * Queries connected design tokens, guaranteeing no hallucinated token existence
   */
  queryToken(tokenName) {
    if (!this.doc?.tokens) {
      return { found: false, message: `Token "${tokenName}" does not exist: No tokens defined in connected document.` };
    }

    const clean = (str) => String(str || '').replace(/^--token-|^--|^token_/, '').replace(/[\s\/-]+/g, '_').toLowerCase();
    const target = clean(tokenName);

    // 1. Array of token collections (canonical document schema format)
    if (Array.isArray(this.doc.tokens)) {
      for (const col of this.doc.tokens) {
        if (Array.isArray(col.tokens)) {
          for (const t of col.tokens) {
            if (t.id === tokenName || t.name === tokenName || clean(t.id) === target || clean(t.name) === target) {
              return { found: true, category: col.name, name: t.name, id: t.id, value: t.value, type: t.type };
            }
          }
        }
      }
    }

    // 2. Object dictionary format
    if (typeof this.doc.tokens === 'object') {
      for (const [cat, bucket] of Object.entries(this.doc.tokens)) {
        if (bucket && typeof bucket === 'object') {
          for (const [k, v] of Object.entries(bucket)) {
            if (k === tokenName || clean(k) === target) {
              return { found: true, category: cat, name: k, value: v };
            }
          }
        }
      }
    }

    return {
      found: false,
      message: `Token "${tokenName}" does not exist in the connected design system.`
    };
  }

  /**
   * Queries component library with strict permission enforcement
   */
  queryLibrary(libraryId, userPermissions = {}) {
    if (userPermissions[libraryId]?.canRead === false) {
      return {
        allowed: false,
        error: `Permission denied: Read access to library "${libraryId}" is revoked.`
      };
    }
    const components = this.doc?.components || {};
    return {
      allowed: true,
      libraryId,
      components: Object.values(components)
    };
  }

  /**
   * Verifies supported features and formats, identifying limitations honestly
   */
  checkCapability(featureOrFormat) {
    const SUPPORTED = new Set([
      'react-vite-ts',
      'react-vite-js',
      'react-tailwind',
      'react-cssmodules',
      'svg',
      'png',
      'dforge',
      'tokens',
      'prototyping',
      'figma-import',
      'sketch-import'
    ]);

    const normalized = String(featureOrFormat).toLowerCase().trim();
    if (SUPPORTED.has(normalized)) {
      return { supported: true, capability: normalized };
    }

    return {
      supported: false,
      limitation: `Capability "${featureOrFormat}" is not supported. Supported targets: React 18 + Vite (TypeScript/JavaScript), SVG, PNG, and .dforge bundles.`
    };
  }

  /**
   * Generates a wireframe element, transparently marking components not in the design system
   */
  generateWireframe(nodeSpec, options = {}) {
    const existingComponents = this.doc?.components || {};
    const matchingComp = Object.values(existingComponents).find(c => 
      c.name?.toLowerCase() === (nodeSpec.name || '').toLowerCase()
    );

    if (matchingComp) {
      return {
        ...nodeSpec,
        type: 'instance',
        componentId: matchingComp.id,
        systemStatus: 'linked_to_design_system'
      };
    }

    // Agent Master Prompt Section 9, Acceptance Test #2:
    // Mark new assets transparently as 'new_not_in_connected_design_system'
    return {
      ...nodeSpec,
      systemStatus: 'new_not_in_connected_design_system'
    };
  }

  /**
   * Comprehensive WCAG audit that distinguishes automated checks from full WCAG compliance
   */
  auditAccessibility() {
    const auditReport = this.intelligence.audit();
    const validation = { valid: true, errors: [], warnings: [] };
    const report = this.validator.buildValidationReport(validation, auditReport);

    return {
      ...report,
      complianceStatement: 'Automated contrast audit executed. Note: Automated checks alone do not establish full WCAG 2.2 AA/AAA compliance; manual screen-reader, keyboard traps, and assistive technology testing are required.',
      limitations: [
        'Screen-reader accessibility trees are generated during code compilation, not in raw canvas shapes.',
        'Audio/video media alternatives require manual content verification.'
      ]
    };
  }

  /**
   * Audits the active document for design flaws, contrast issues, and layout bugs
   */
  auditDocument() {
    return this.intelligence.audit();
  }
}
