/**
 * Design-system source importer (replaces the React library importer).
 *
 * Reads, statically and without executing anything:
 *   - W3C DTCG 2025.10 token files (aliases, math, modes, composites)
 *   - Tailwind-style flat token JSON
 *   - pure React vector components (.jsx/.tsx returning <svg>) and .svg files,
 *     which become main components made of editable vector layers, with a
 *     Code Connect mapping back to the source file
 *
 * Composite React UI (divs, layout, text) is reported, not guessed at: bring
 * it in with Code to Canvas (MCP `html_to_design`) from a running page.
 */

import { validateDtcg, importDtcgTree } from './dtcg.js';
import { isReactSvgComponent, reactSvgToCir, serializeReactSvg } from '../importer/react_svg.js';
import { SvgImportAdapter } from '../importer/svg_adapter.js';
import { ImportManager } from '../importer/import_manager.js';
import { createComponent } from '../components.js';
import { setCodeConnect } from './code_connect.js';

const isObject = v => v && typeof v === 'object' && !Array.isArray(v);

export class DesignSourceImporter {
  constructor(registry) {
    this.registry = registry;
  }

  /**
   * @param {string|Object} sourceInput file text or parsed JSON
   * @param {{ sourceName?: string }} options
   * @returns {Promise<Object>} report (same shape the import dialog shows)
   */
  async analyzeAndParse(sourceInput, { sourceName = 'source' } = {}) {
    const report = {
      sourceName,
      format: 'unknown',
      confidence: 0,
      fidelityScore: 0,
      discoveredTokens: [],
      discoveredStyles: [],
      discoveredComponents: [],
      vectors: [],
      unsupportedConstructs: [],
      warnings: [],
      dtcg: null,
      packageInfo: null
    };
    let parsed = null;
    const text = typeof sourceInput === 'string' ? sourceInput.trim() : null;
    if (text && (text.startsWith('{') || text.startsWith('['))) {
      try { parsed = JSON.parse(text); } catch { report.warnings.push('File looks like JSON but does not parse.'); }
    } else if (isObject(sourceInput)) parsed = sourceInput;

    if (parsed) {
      if (/package\.json$/i.test(sourceName) || (parsed.name && (parsed.dependencies || parsed.peerDependencies))) {
        report.format = 'package-manifest';
        report.warnings.push('package.json is not imported: connect components to code with Code Connect instead.');
        return report;
      }
      const check = validateDtcg(parsed);
      const tokenCount = check.tokens.length;
      if (tokenCount) {
        const result = importDtcgTree(parsed);
        report.format = 'dtcg';
        report.dtcg = parsed;
        report.discoveredTokens = result.tokens.map(t => ({ name: t.name, category: t.category, type: t.type, value: t.value, description: t.description, aliasOf: t.aliasOf }));
        report.discoveredStyles = result.styles.map(s => ({ name: s.name, type: s.type }));
        report.warnings.push(...check.errors, ...check.warnings);
        report.confidence = 99;
        report.fidelityScore = Math.round(100 * (tokenCount - check.errors.length) / tokenCount);
        return report;
      }
      // Flat { "color-primary": "#123456" } maps
      const flat = Object.entries(parsed).filter(([, v]) => typeof v === 'string' || typeof v === 'number');
      if (flat.length) {
        report.format = 'json-tokens';
        report.discoveredTokens = flat.map(([name, value]) => ({ name, value, category: /^#|rgb|hsl/i.test(String(value)) ? 'color' : 'spacing' }));
        report.confidence = 80;
        report.fidelityScore = 90;
        return report;
      }
      report.warnings.push('No design tokens found in this JSON.');
      return report;
    }

    if (text && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(text)) {
      report.format = 'svg';
      const name = String(sourceName).split('/').pop().replace(/\.svg$/i, '') || 'Vector';
      report.vectors.push({ name, svg: text, sourceFile: sourceName, props: [] });
      report.discoveredComponents.push({ name, category: 'Icons', kind: 'vector' });
      report.confidence = 98;
      report.fidelityScore = 97;
      return report;
    }

    if (text && isReactSvgComponent(text)) {
      const { svg, name, scope, warnings } = serializeReactSvg(text);
      report.format = 'react-vector';
      report.vectors.push({ name, svg, sourceFile: sourceName, props: Object.keys(scope).filter(k => /^[a-z]/.test(k)) });
      report.discoveredComponents.push({ name, category: 'Icons', kind: 'vector' });
      report.warnings.push(...warnings);
      report.confidence = 95;
      report.fidelityScore = warnings.length ? 85 : 98;
      return report;
    }

    if (text && /<\s*[A-Za-z]/.test(text)) {
      report.format = 'react-ui';
      report.unsupportedConstructs.push('Composite React UI');
      report.warnings.push('Composite React UI (layout, text, controls) is not read from source. Run the app and use Code to Canvas (MCP html_to_design) to capture it as editable auto-layout frames.');
      return report;
    }
    report.warnings.push('Unrecognized source.');
    return report;
  }

  /**
   * Writes a report into the design system. Vectors are placed on the active
   * page as main components when `engine` is given.
   * @returns {{ success, importedTokensCount, importedStylesCount, importedComponentsCount, collectionId, componentNodeIds }}
   */
  commitImportedSystem(report, targetCollectionName = 'Imported System', { engine = null } = {}) {
    const reg = this.registry;
    const collection = reg.system.collections.find(c => c.name === targetCollectionName) || { id: `col_${Date.now()}`, name: targetCollectionName };
    if (!reg.system.collections.includes(collection)) reg.system.collections.push(collection);

    let tokens = 0;
    let styles = 0;
    if (report.dtcg) {
      const before = reg.getAllStyles().length;
      tokens = reg.importFromDTCG(report.dtcg).length;
      styles = reg.getAllStyles().length - before;
    } else {
      for (const tok of report.discoveredTokens || []) {
        const existing = reg.findTokenByName(tok.name);
        if (existing) reg.updateToken(existing.id, { value: tok.value, collectionId: collection.id });
        else reg.addToken(tok.category, tok.name, tok.value, { collectionId: collection.id, description: tok.description });
        tokens++;
      }
    }

    const componentNodeIds = [];
    if (engine && report.vectors?.length) {
      const importer = new ImportManager();
      engine.transact(`Import ${report.vectors.length} vector component(s)`, (eng) => {
        const page = eng.getActivePage();
        // Place to the right of everything on the page.
        let x = 0;
        for (const id of page.rootIds) { const n = page.nodes[id]; if (n) x = Math.max(x, (n.transform?.x || 0) + (n.transform?.width || 0)); }
        x += 80;
        for (const v of report.vectors) {
          const cir = new SvgImportAdapter().parse(v.svg, { name: v.name });
          const imported = importer.cirToDesignForgeDocument(cir).pages[0];
          const rootId = imported.rootIds[0];
          if (!rootId) continue;
          for (const [id, n] of Object.entries(imported.nodes)) page.nodes[id] = n;
          const root = page.nodes[rootId];
          root.name = v.name;
          root.transform = { ...root.transform, x, y: 0 };
          page.rootIds.push(rootId);
          createComponent(eng.doc, page, rootId);
          const comp = reg.registerComponent(v.name, {
            category: 'Icons',
            description: `Vector component from ${v.sourceFile}`,
            rootNodeId: rootId,
            properties: v.props.map(p => ({ id: `prop_${p}`, name: p, type: 'text', defaultValue: '' })),
            variants: [],
            sourceMetadata: { origin: 'react-vector', file: v.sourceFile }
          });
          setCodeConnect(eng.doc, root.componentId, {
            framework: 'react',
            source: v.sourceFile,
            component: v.name,
            importPath: String(v.sourceFile).replace(/\.(t|j)sx?$/, ''),
            props: Object.fromEntries(v.props.map(p => [p, { kind: 'string' }]))
          });
          comp.codeConnect = true;
          componentNodeIds.push(rootId);
          x += (root.transform.width || 24) + 40;
        }
        eng.setSelection(componentNodeIds);
      });
    }

    return {
      success: true,
      importedTokensCount: tokens,
      importedStylesCount: styles,
      importedComponentsCount: componentNodeIds.length || (report.discoveredComponents || []).length,
      collectionId: collection.id,
      componentNodeIds
    };
  }
}

export { reactSvgToCir };
