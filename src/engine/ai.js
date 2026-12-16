/**
 * DesignForge AI - Proprietary AI Engine Gateway with MCP Client Integration
 * Bridges high-level application requests to the modular DesignForgeAIService
 * and coordinates discovered MCP tools, resources, and prompts across servers.
 */

import { DesignForgeAIService } from '../ai/service.js';
import { PROVIDERS, PRIVACY_MODES } from '../ai/types.js';
import { MarkdownDesignParser } from '../ai/markdown_parser.js';
import { DFIRCanvasBridge } from '../ai/dfir_bridge.js';

export { DesignForgeAIService, PROVIDERS, PRIVACY_MODES, MarkdownDesignParser, DFIRCanvasBridge };

export class AIEngine {
  constructor(commandEngine, mcpClientManager = null) {
    this.engine = commandEngine;
    this.service = new DesignForgeAIService(commandEngine.doc, commandEngine);
    this.mdParser = new MarkdownDesignParser();
    this.dfirBridge = new DFIRCanvasBridge(commandEngine.doc, commandEngine);
    this.mcp = mcpClientManager;
  }

  setMcpClientManager(manager) {
    this.mcp = manager;
  }

  setRegistry(registry) {
    this.service.setRegistry(registry);
    this.dfirBridge.registry = registry;
  }

  /** Re-targets the AI pipeline when another document is opened. */
  setDocument(document, commandEngine, registry) {
    this.engine = commandEngine;
    this.service.setDocument(document, commandEngine, registry);
    this.dfirBridge.doc = document;
    this.dfirBridge.engine = commandEngine;
    this.dfirBridge.registry = registry;
  }

  /** Every design system available to the project (for UI and tests). */
  getDesignSystemContext() {
    return this.service.getDesignSystemContext();
  }

  /** Saves a key for the active provider on the server (tested and encrypted there). */
  setApiKey(key) {
    return this.service.connect.saveKey({ provider: this.service.activeProviderName, key });
  }

  setProvider(providerName) {
    this.service.setActiveProvider(providerName);
  }

  setPrivacyMode(mode) {
    this.service.setPrivacyMode(mode);
  }

  cancel() {
    this.service.cancel();
  }

  buildContext() {
    return this.service.contextManager.buildContext();
  }

  async generateDesignPlan(prompt, onProgress = null) {
    // If MCP is available and prompt requests external specs or tools, evaluate MCP tools
    if (this.mcp && (prompt.toLowerCase().includes('mcp') || prompt.toLowerCase().includes('spec') || prompt.toLowerCase().includes('read prd'))) {
      if (onProgress) onProgress({ status: 'mcp_discovery', message: 'Discovering applicable tools from connected MCP servers...' });
    }
    const { plan } = await this.service.plan(prompt, onProgress);
    return plan;
  }

  parseMarkdownSpec(markdownText) {
    return this.mdParser.parse(markdownText);
  }

  executePlan(plan, userApproved = true) {
    return this.service.applyPlan(plan, userApproved);
  }

  /**
   * Translates and commits a DFIR document to native canvas nodes.
   */
  applyDfir(dfir, options = {}) {
    return this.dfirBridge.applyDfirToCanvas(dfir, options);
  }

  /**
   * Exports canvas selection or root artboard to DFIR.
   */
  exportDfir(nodeId = null) {
    return this.dfirBridge.exportCanvasToDfir(nodeId);
  }

  auditDocument() {
    return this.service.auditDocument();
  }

  /**
   * Invokes an authorized MCP tool via the MCP Client Manager
   */
  async invokeMcpTool(toolName, args = {}, callingFeature = 'ai-assistant') {
    if (!this.mcp) {
      throw new Error('MCP Client Manager is not connected to AI Engine');
    }
    return this.mcp.invokeTool(toolName, args, callingFeature);
  }
}
