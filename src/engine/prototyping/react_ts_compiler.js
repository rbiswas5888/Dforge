/**
 * DesignForge AI Prototyping Engine — React & TypeScript Prototype Export Compiler
 * Conforms to PRD Section 13 (Canonical IR -> React + TypeScript Project + Parity Diagnostics)
 */

import { PrototypeDocumentAdapter, PrototypeValidator } from './schema.js';

export const COMPILER_CAPABILITY_STATUS = {
  FULLY_SUPPORTED: 'Fully supported',
  APPROXIMATED: 'Supported with approximation',
  PLACEHOLDER: 'Exported as configurable placeholder',
  NOT_SUPPORTED: 'Not supported'
};

export class PrototypeReactTsCompiler {
  constructor(doc, options = {}) {
    this.doc = doc;
    this.options = {
      projectName: options.projectName || 'designforge-prototype-export',
      ...options
    };
    this.adapter = new PrototypeDocumentAdapter(doc);
  }

  /**
   * Builds compiler-neutral Intermediate Representation (IR)
   */
  buildIR() {
    const ext = this.adapter.getExtension(false);
    const frames = this.adapter.getAllFrames();
    const interactions = this.adapter.getUnifiedInteractions();
    const variables = this.adapter.getUnifiedVariables();
    const flows = this.adapter.getUnifiedFlows();

    return {
      irVersion: '1.0',
      projectName: this.doc.name || this.options.projectName,
      routes: frames.map((f, idx) => ({
        frameId: f.id,
        componentName: this.toPascalCase(f.name || `Screen${idx + 1}`) + 'Screen',
        path: idx === 0 ? '/' : `/${this.toKebabCase(f.name || f.id)}`,
        name: f.name || f.id
      })),
      flows,
      variables,
      interactions,
      workflows: ext?.workflows || [],
      mockData: ext?.mockData || [],
      mockApis: ext?.mockApis || [],
      tests: ext?.tests || []
    };
  }

  /**
   * Analyzes export parity and detects any unsupported/approximated behaviours (PRD 13.7)
   */
  analyzeParity(ir) {
    const report = [];
    const supportedTriggers = new Set(['click', 'tap', 'hover', 'focus', 'keyPress', 'load', 'timer']);
    const supportedActions = new Set(['navigation.goTo', 'navigation.back', 'overlay.open', 'overlay.close', 'variable.set', 'workflow.run', 'api.callMock']);

    for (const inter of ir.interactions) {
      const trig = inter.trigger?.type;
      if (!supportedTriggers.has(trig)) {
        report.push({
          sourceId: inter.id,
          feature: `Trigger:${trig}`,
          status: COMPILER_CAPABILITY_STATUS.APPROXIMATED,
          reason: `Trigger "${trig}" is mapped to standard DOM event fallback in React export.`
        });
      }
      for (const act of inter.actions || []) {
        if (!supportedActions.has(act.type)) {
          report.push({
            sourceId: inter.id,
            feature: `Action:${act.type}`,
            status: COMPILER_CAPABILITY_STATUS.PLACEHOLDER,
            reason: `Action "${act.type}" is emitted as a typed handler placeholder for manual completion.`
          });
        }
      }
    }

    return {
      fullySupportedCount: ir.interactions.length - report.length,
      warningsCount: report.length,
      items: report
    };
  }

  /**
   * Compiles the canonical IR into a maintainable React + TypeScript project file tree
   */
  compile() {
    const validation = new PrototypeValidator().validate(this.doc);
    const ir = this.buildIR();
    const parity = this.analyzeParity(ir);
    const files = {};

    files['package.json'] = JSON.stringify({
      name: this.toKebabCase(ir.projectName),
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        dev: 'vite',
        build: 'tsc && vite build',
        preview: 'vite preview'
      },
      dependencies: {
        react: '^18.3.1',
        'react-dom': '^18.3.1'
      },
      devDependencies: {
        '@types/react': '^18.3.0',
        '@types/react-dom': '^18.3.0',
        typescript: '^5.5.0',
        vite: '^5.4.0'
      }
    }, null, 2);

    files['tsconfig.json'] = JSON.stringify({
      compilerOptions: {
        target: 'ES2020',
        useDefineForClassFields: true,
        lib: ['ES2020', 'DOM', 'DOM.Iterable'],
        module: 'ESNext',
        skipLibCheck: true,
        moduleResolution: 'bundler',
        jsx: 'react-jsx',
        strict: true
      },
      include: ['src']
    }, null, 2);

    files['src/types/prototype.ts'] = this.generateTypesTs(ir);
    files['src/prototype/state/usePrototypeState.ts'] = this.generateStateHookTs(ir);
    files['src/prototype/api-mocks/mockApi.ts'] = this.generateMockApiTs(ir);
    files['src/prototype/workflows/workflows.ts'] = this.generateWorkflowsTs(ir);
    files['src/app/routes.tsx'] = this.generateRoutesTsx(ir);
    files['src/app/App.tsx'] = this.generateAppTsx(ir);
    files['src/main.tsx'] = `import React from 'react';\nimport ReactDOM from 'react-dom/client';\nimport { App } from './app/App';\n\nReactDOM.createRoot(document.getElementById('root')!).render(\n  <React.StrictMode>\n    <App />\n  </React.StrictMode>\n);\n`;

    for (const route of ir.routes) {
      files[`src/screens/${route.componentName}.tsx`] = this.generateScreenTsx(route, ir);
    }

    files['README.md'] = this.generateReadme(ir, parity, validation);

    return {
      success: validation.valid,
      ir,
      parity,
      validation,
      files
    };
  }

  generateTypesTs(ir) {
    const varFields = ir.variables.map(v => `  ${this.toSafeIdent(v.name)}: ${this.mapTsType(v.type)};`).join('\n');
    return `// Auto-generated by DesignForge AI Prototype Compiler (IR v${ir.irVersion})
export interface PrototypeState {
${varFields || '  [key: string]: unknown;'}
}

export interface NavigationContext {
  currentFrameId: string;
  navigateTo: (frameId: string) => void;
  goBack: () => void;
}
`;
  }

  generateStateHookTs(ir) {
    const initialEntries = ir.variables.map(v => `  ${this.toSafeIdent(v.name)}: ${JSON.stringify(v.defaultValue ?? null)}`).join(',\n');
    return `import { useState, useCallback } from 'react';
import type { PrototypeState } from '../../types/prototype';

const INITIAL_STATE: PrototypeState = {
${initialEntries}
};

export function usePrototypeState() {
  const [state, setState] = useState<PrototypeState>(INITIAL_STATE);

  const setVariable = useCallback(<K extends keyof PrototypeState>(key: K, value: PrototypeState[K]) => {
    setState(prev => ({ ...prev, [key]: value }));
  }, []);

  const resetState = useCallback(() => {
    setState(INITIAL_STATE);
  }, []);

  return { state, setVariable, resetState };
}
`;
  }

  generateMockApiTs(ir) {
    return `// Simulated Mock API Endpoints exported from DesignForge AI
export const MOCK_ENDPOINTS = ${JSON.stringify(ir.mockApis, null, 2)} as const;

export async function callMockEndpoint(method: string, path: string): Promise<{ ok: boolean; status: number; data: unknown }> {
  const match = MOCK_ENDPOINTS.find(ep => ep.method === method.toUpperCase() && ep.path === path);
  if (!match) {
    return { ok: false, status: 404, data: { error: 'Not found' } };
  }
  await new Promise(resolve => setTimeout(resolve, match.latencyMs ?? 200));
  return { ok: match.status >= 200 && match.status < 300, status: match.status, data: match.response };
}
`;
  }

  generateWorkflowsTs(ir) {
    return `// Exported Logic Workflows from DesignForge AI
export const WORKFLOW_DEFINITIONS = ${JSON.stringify(ir.workflows, null, 2)};
`;
  }

  generateRoutesTsx(ir) {
    const imports = ir.routes.map(r => `import { ${r.componentName} } from '../screens/${r.componentName}';`).join('\n');
    const cases = ir.routes.map(r => `    case '${r.frameId}':\n      return <${r.componentName} onNavigate={onNavigate} onBack={onBack} />;`).join('\n');
    return `import React from 'react';
${imports}

export interface RouteRendererProps {
  currentFrameId: string;
  onNavigate: (frameId: string) => void;
  onBack: () => void;
}

export const RouteRenderer: React.FC<RouteRendererProps> = ({ currentFrameId, onNavigate, onBack }) => {
  switch (currentFrameId) {
${cases}
    default:
      return <div>Frame not found: {currentFrameId}</div>;
  }
};
`;
  }

  generateAppTsx(ir) {
    const initialFrameId = ir.routes[0]?.frameId || 'frame_1';
    return `import React, { useState } from 'react';
import { RouteRenderer } from './routes';
import { usePrototypeState } from '../prototype/state/usePrototypeState';

export function App() {
  const [history, setHistory] = useState<string[]>(['${initialFrameId}']);
  const { resetState } = usePrototypeState();
  const currentFrameId = history[history.length - 1];

  const navigateTo = (frameId: string) => setHistory(prev => [...prev, frameId]);
  const goBack = () => setHistory(prev => (prev.length > 1 ? prev.slice(0, -1) : prev));
  const restart = () => {
    resetState();
    setHistory(['${initialFrameId}']);
  };

  return (
    <div className="designforge-prototype-root">
      <header style={{ padding: '8px 16px', borderBottom: '1px solid #1e293b', display: 'flex', gap: 8 }}>
        <button onClick={goBack} disabled={history.length <= 1}>Back</button>
        <button onClick={restart}>Restart</button>
      </header>
      <main>
        <RouteRenderer currentFrameId={currentFrameId} onNavigate={navigateTo} onBack={goBack} />
      </main>
    </div>
  );
}
`;
  }

  generateScreenTsx(route, ir) {
    const frameInteractions = ir.interactions.filter(i => i.source?.frameId === route.frameId);
    const navButtons = frameInteractions.map((inter, idx) => {
      const goTo = (inter.actions || []).find(a => a.type === 'navigation.goTo');
      if (goTo?.config?.targetFrameId) {
        return `        <button key="${inter.id || idx}" onClick={() => onNavigate('${goTo.config.targetFrameId}')}>${inter.name || 'Continue'}</button>`;
      }
      return `        <button key="${inter.id || idx}">${inter.name || 'Action'}</button>`;
    }).join('\n');

    return `import React from 'react';

export interface ${route.componentName}Props {
  onNavigate: (frameId: string) => void;
  onBack: () => void;
}

export const ${route.componentName}: React.FC<${route.componentName}Props> = ({ onNavigate, onBack }) => {
  return (
    <section data-frame-id="${route.frameId}" style={{ padding: 24 }}>
      <h2>${route.name}</h2>
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
${navButtons || '        <button onClick={onBack}>Back</button>'}
      </div>
    </section>
  );
};
`;
  }

  generateReadme(ir, parity, validation) {
    return `# ${ir.projectName} — Prototype Export

Generated by **DesignForge AI Prototyping Engine** (IR v${ir.irVersion}).

## Quick Start
\`\`\`bash
npm install
npm run dev
\`\`\`

## Export Parity & Diagnostics
- Validation Valid: ${validation.valid}
- Fully Supported Interactions: ${parity.fullySupportedCount}
- Parity Notes / Approximations: ${parity.warningsCount}
${parity.items.map(item => `- [${item.status}] ${item.feature}: ${item.reason}`).join('\n')}
`;
  }

  toPascalCase(str) {
    return String(str || 'Screen')
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join('') || 'Screen';
  }

  toKebabCase(str) {
    return String(str || 'screen')
      .replace(/([a-z])([A-Z])/g, '$1-$2')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'screen';
  }

  toSafeIdent(str) {
    return String(str || 'varItem').replace(/[^a-zA-Z0-9_]/g, '_');
  }

  mapTsType(t) {
    if (t === 'number') return 'number';
    if (t === 'boolean') return 'boolean';
    if (t === 'list' || t === 'array') return 'unknown[]';
    if (t === 'object') return 'Record<string, unknown>';
    return 'string';
  }
}
