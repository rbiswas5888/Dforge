/**
 * Code Connect: links design components to the production code components
 * that implement them, so Inspect, code export and MCP agents emit the real
 * import and props instead of generic markup.
 *
 * Stored in the document: doc.codeConnect[componentId][framework] = mapping
 *
 *   mapping = {
 *     framework: 'react' | 'vue' | 'swiftui' | 'compose' | 'html',
 *     component: 'Button',                       // code symbol
 *     importPath: '@acme/ui',                     // or a repo path
 *     source: 'src/components/Button.tsx',        // file, for agents
 *     props: {
 *       variant: { kind: 'enum', from: 'Variant', map: { Primary: 'primary' } },
 *       size:    { kind: 'enum', from: 'Size' },
 *       disabled:{ kind: 'boolean', from: 'State', when: 'Disabled' },
 *       children:{ kind: 'text', from: 'Label' }   // a text layer's content
 *     },
 *     instructions: 'Prefer <Button asChild> inside links.'  // for agents
 *   }
 *
 * Variant values come from the main component's variant name
 * ("Variant=Primary, Size=Large"), text from named text layers, slots from
 * slot children. Pure module.
 */

export const CODE_CONNECT_FRAMEWORKS = Object.freeze(['react', 'vue', 'swiftui', 'compose', 'html']);

const ident = (s) => String(s || '').replace(/[^A-Za-z0-9_$]/g, '');

export function listCodeConnect(doc) {
  const out = [];
  for (const [componentId, byFw] of Object.entries(doc?.codeConnect || {})) {
    for (const [framework, m] of Object.entries(byFw || {})) out.push({ componentId, framework, ...m });
  }
  return out;
}

export function getCodeConnect(doc, componentId, framework = 'react') {
  return doc?.codeConnect?.[componentId]?.[framework] || null;
}

/** Adds or replaces a mapping; validates the shape. Returns the stored mapping. */
export function setCodeConnect(doc, componentId, mapping) {
  if (!doc) throw new Error('No document.');
  if (!componentId) throw new Error('A component id is required.');
  const framework = mapping?.framework || 'react';
  if (!CODE_CONNECT_FRAMEWORKS.includes(framework)) throw new Error(`Unsupported framework "${framework}".`);
  if (!mapping?.component || !/^[A-Za-z_$][\w$.]*$/.test(mapping.component)) throw new Error('component must be a code identifier, e.g. "Button".');
  const props = {};
  for (const [name, p] of Object.entries(mapping.props || {})) {
    if (!/^[A-Za-z_$][\w$-]*$/.test(name)) throw new Error(`Invalid prop name "${name}".`);
    const kind = p?.kind || 'string';
    if (!['enum', 'boolean', 'text', 'string', 'number', 'slot', 'instance'].includes(kind)) throw new Error(`Invalid prop kind "${kind}".`);
    props[name] = { ...p, kind };
  }
  doc.codeConnect ||= {};
  doc.codeConnect[componentId] ||= {};
  const stored = {
    framework,
    component: mapping.component,
    importPath: mapping.importPath || '',
    source: mapping.source || '',
    props,
    instructions: String(mapping.instructions || '').slice(0, 2000),
    updatedAt: new Date().toISOString()
  };
  doc.codeConnect[componentId][framework] = stored;
  return stored;
}

export function removeCodeConnect(doc, componentId, framework = null) {
  if (!doc?.codeConnect?.[componentId]) return false;
  if (framework) delete doc.codeConnect[componentId][framework];
  if (!framework || !Object.keys(doc.codeConnect[componentId]).length) delete doc.codeConnect[componentId];
  return true;
}

/** "Variant=Primary, Size=Large" → { Variant: 'Primary', Size: 'Large' } */
export function parseVariantName(name) {
  const out = {};
  for (const part of String(name || '').split(',')) {
    const [k, ...v] = part.split('=');
    if (v.length) out[k.trim()] = v.join('=').trim();
  }
  return out;
}

function findByName(page, rootId, name) {
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop();
    const n = page.nodes[id];
    if (!n) continue;
    if (id !== rootId && n.name === name) return n;
    stack.push(...(n.childIds || []));
  }
  return null;
}

/**
 * Prop values for an instance (or main) node.
 * @returns {Object} { propName: value }
 */
export function resolveInstanceProps(doc, page, node, mapping) {
  const main = node.mainNodeId ? findMain(doc, node.mainNodeId) : node;
  const variant = { ...parseVariantName(main?.variantName || main?.name), ...(node.componentProperties || {}) };
  const values = {};
  for (const [name, p] of Object.entries(mapping.props || {})) {
    const from = p.from || name;
    if (p.kind === 'enum') {
      const raw = variant[from];
      if (raw === undefined) continue;
      values[name] = p.map?.[raw] ?? String(raw).toLowerCase();
    } else if (p.kind === 'boolean') {
      const raw = variant[from];
      if (raw === undefined) continue;
      values[name] = p.when ? raw === p.when : /^(true|yes|on)$/i.test(raw);
    } else if (p.kind === 'text') {
      const t = findByName(page, node.id, from) || findFirstText(page, node.id);
      if (t?.text?.content != null) values[name] = t.text.content;
    } else if (p.kind === 'slot') {
      const slot = findByName(page, node.id, from);
      values[name] = { slot: true, count: slot?.childIds?.length || 0 };
    } else if (p.kind === 'number' && variant[from] !== undefined) {
      values[name] = Number(variant[from]);
    } else if (variant[from] !== undefined) {
      values[name] = String(variant[from]);
    }
  }
  return values;
}

function findFirstText(page, rootId) {
  const stack = [rootId];
  while (stack.length) {
    const n = page.nodes[stack.shift()];
    if (!n) continue;
    if (n.type === 'text') return n;
    stack.push(...(n.childIds || []));
  }
  return null;
}

function findMain(doc, mainNodeId) {
  for (const p of doc.pages || []) if (p.nodes?.[mainNodeId]) return p.nodes[mainNodeId];
  return null;
}

/** Component id for a node: its own (main) or its main's (instance). */
export function componentIdFor(doc, node) {
  if (!node) return null;
  if (node.componentId) return node.componentId;
  if (node.mainNodeId) return findMain(doc, node.mainNodeId)?.componentId || null;
  return null;
}

/**
 * The production snippet for a node, or null when it is not connected.
 * @returns {{ code: string, imports: string[], framework: string, component: string } | null}
 */
export function codeConnectSnippet(doc, page, node, framework = 'react') {
  const componentId = componentIdFor(doc, node);
  const mapping = getCodeConnect(doc, componentId, framework);
  if (!mapping) return null;
  const values = resolveInstanceProps(doc, page, node, mapping);
  const imports = mapping.importPath ? [`import { ${mapping.component.split('.')[0]} } from "${mapping.importPath}";`] : [];
  const { children, ...rest } = values;
  let code;
  if (framework === 'swiftui') {
    const args = Object.entries(rest).filter(([, v]) => typeof v !== 'object').map(([k, v]) => `${k}: ${typeof v === 'string' ? (mapping.props[k]?.kind === 'enum' ? `.${v}` : JSON.stringify(v)) : v}`);
    code = children != null ? `${mapping.component}(${[JSON.stringify(children), ...args].join(', ')})` : `${mapping.component}(${args.join(', ')})`;
  } else if (framework === 'compose') {
    const args = Object.entries(rest).filter(([, v]) => typeof v !== 'object').map(([k, v]) => `${k} = ${typeof v === 'string' ? JSON.stringify(v) : v}`);
    code = `${mapping.component}(${args.join(', ')})${children != null ? ` { Text(${JSON.stringify(children)}) }` : ''}`;
  } else {
    const attrs = Object.entries(rest).filter(([, v]) => typeof v !== 'object').map(([k, v]) => {
      if (v === true) return ` ${k}`;
      if (v === false) return '';
      if (typeof v === 'number') return ` ${k}={${v}}`;
      return ` ${k}="${String(v).replace(/"/g, '&quot;')}"`;
    }).join('');
    code = children != null && typeof children !== 'object'
      ? `<${mapping.component}${attrs}>${children}</${mapping.component}>`
      : `<${mapping.component}${attrs} />`;
  }
  return { code, imports, framework, component: mapping.component, source: mapping.source, instructions: mapping.instructions };
}

/**
 * Template files in the Code Connect CLI style (`figma.connect(...)`), one per
 * mapping, so the mappings can be versioned beside the components.
 */
export function exportCodeConnectTemplates(doc, { framework = 'react', fileUrlFor = null } = {}) {
  const files = [];
  for (const m of listCodeConnect(doc).filter(x => x.framework === framework)) {
    const comp = (doc.components || []).find(c => c.id === m.componentId);
    const url = fileUrlFor ? fileUrlFor(m.componentId) : `dforge://component/${m.componentId}`;
    const propLines = Object.entries(m.props).map(([name, p]) => {
      if (p.kind === 'enum') return `    ${name}: figma.enum(${JSON.stringify(p.from || name)}, ${JSON.stringify(p.map || {})}),`;
      if (p.kind === 'boolean') return `    ${name}: figma.boolean(${JSON.stringify(p.from || name)}),`;
      if (p.kind === 'text') return `    ${name}: figma.textContent(${JSON.stringify(p.from || name)}),`;
      if (p.kind === 'slot') return `    ${name}: figma.children(${JSON.stringify(p.from || name)}),`;
      return `    ${name}: figma.string(${JSON.stringify(p.from || name)}),`;
    });
    const sym = ident(m.component.split('.')[0]) || 'Component';
    const usage = Object.keys(m.props).filter(k => k !== 'children').map(k => ` ${k}={props.${k}}`).join('');
    const body = 'children' in m.props ? `<${m.component}${usage}>{props.children}</${m.component}>` : `<${m.component}${usage} />`;
    files.push({
      path: `${(m.source || `src/components/${sym}`).replace(/\.(t|j)sx?$/, '')}.figma.tsx`,
      componentName: comp?.name || m.component,
      content: `// url=${url}\nimport figma from "@figma/code-connect";\nimport { ${sym} } from "${m.importPath || `./${sym}`}";\n\nfigma.connect(${sym}, ${JSON.stringify(url)}, {\n  props: {\n${propLines.join('\n')}\n  },\n  example: (props) => ${body},\n});\n`
    });
  }
  return files;
}
