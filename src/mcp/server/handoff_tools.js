/**
 * Design-to-code and code-to-design MCP tools, named like the Figma MCP server's
 * so agent prompts and skills carry over:
 *
 *   get_design_context   code (React + CSS, or HTML) for a frame or layer, with Code
 *                        Connect snippets in place of generated markup, the variables it
 *                        uses, its layout (grid / wrap / slots) and the Specs beside it
 *   get_variable_defs    the variables (tokens) a layer uses, resolved, or all of them;
 *                        also as W3C DTCG 2025.10 JSON
 *   html_to_design       HTML (+ CSS) from an agent or a page → editable auto-layout frames
 *   get_specs            the Markdown Specs in the file, or those beside a layer
 *   write_spec           create a Spec beside frames, or edit one: whole text, one
 *                        section, a to-do, or the status (other text is kept)
 *
 * Read tools need design.read; write tools need design.write and run as one undo step.
 */
import { TOOL_CATEGORIES, MCP_PERMISSIONS } from '../protocol/types.js';
import { LayoutTransformer } from '../../compiler/layout.js';
import { codeConnectSnippet } from '../../engine/design_system/code_connect.js';
import { listSlots } from '../../engine/components.js';
import { computeGridLayout, layoutContainerCss } from '../../engine/grid_layout.js';
import { htmlToDesign } from '../../engine/importer/html_to_design.js';
import { calculateNonOverlappingRootPosition } from '../../engine/layout.js';
import { createSpecNode, listSpecs, specsForNode, replaceSpecSection, setSpecTodo, specCardHeight, specTitle, SPEC_STATUSES } from '../../engine/specs.js';

const MAX_DEPTH = 12;
const MAX_LAYERS = 400;

// ---------------------------------------------------------------- tokens

/** Every token in the document by id and by name, with aliases resolved. */
export function tokenIndex(doc) {
  const byId = new Map();
  const add = t => { if (t?.id && !byId.has(t.id)) byId.set(t.id, t); };
  for (const t of Object.values(doc?.designSystem?.tokens || {})) add(t);
  for (const g of doc?.tokens || []) for (const t of g.tokens || []) add({ ...t, collection: g.name || g.collection });
  const byName = new Map([...byId.values()].map(t => [String(t.name).toLowerCase(), t]));
  const resolve = (t, seen = new Set()) => {
    if (!t) return null;
    const ref = t.refId && (byId.get(t.refId) || byName.get(String(t.refId).toLowerCase()));
    if (ref && !seen.has(ref.id)) { seen.add(t.id); return resolve(ref, seen); }
    return t.value;
  };
  return { byId, byName, resolve };
}

const cssVar = name => `--${String(name).trim().toLowerCase().replace(/[\s/.]+/g, '-').replace(/[^a-z0-9-]/g, '')}`;

/** Token ids a layer subtree uses (paint bindings and property bindings). */
export function usedTokenIds(page, rootId) {
  const ids = new Map(); // id → [paths]
  const note = (id, path) => { if (!id) return; if (!ids.has(id)) ids.set(id, []); ids.get(id).push(path); };
  const walk = (id, depth = 0) => {
    const n = page.nodes[id];
    if (!n || depth > MAX_DEPTH) return;
    (n.style?.fills || []).forEach((f, i) => note(f.tokenId, `${n.name} › fill ${i + 1}`));
    (n.style?.strokes || []).forEach((s, i) => note(s.tokenId, `${n.name} › stroke ${i + 1}`));
    (n.style?.shadows || []).forEach((s, i) => note(s.tokenId, `${n.name} › shadow ${i + 1}`));
    if (n.text?.tokenId) note(n.text.tokenId, `${n.name} › text colour`);
    for (const [path, tid] of Object.entries(n.tokenBindings || {})) note(tid, `${n.name} › ${path}`);
    for (const c of n.childIds || []) walk(c, depth + 1);
  };
  walk(rootId);
  return ids;
}

export function variableDefs(doc, page, rootId = null) {
  const idx = tokenIndex(doc);
  const pick = rootId ? usedTokenIds(page, rootId) : new Map([...idx.byId.keys()].map(id => [id, []]));
  const out = {};
  for (const [id, usedBy] of pick) {
    const t = idx.byId.get(id);
    if (!t) continue;
    out[t.name] = {
      value: idx.resolve(t), type: t.category || t.type || null, cssVariable: cssVar(t.name),
      ...(t.refId ? { aliasOf: (idx.byId.get(t.refId) || {}).name || t.refId } : {}),
      ...(t.valuesByMode ? { modes: t.valuesByMode } : {}),
      ...(t.description ? { description: t.description } : {}),
      ...(usedBy.length ? { usedBy: usedBy.slice(0, 20) } : {})
    };
  }
  return out;
}

/** Nested DTCG 2025.10 tree from a flat { name: def } map. */
export function toDtcg(defs) {
  const tree = { $schema: 'https://www.designtokens.org/schemas/2025.10/format.json' };
  for (const [name, def] of Object.entries(defs)) {
    const path = String(name).split(/\s*[/.]\s*/).map(p => p.trim().toLowerCase().replace(/\s+/g, '-')).filter(Boolean);
    let o = tree;
    for (const p of path.slice(0, -1)) o = o[p] = o[p] && typeof o[p] === 'object' && !('$value' in o[p]) ? o[p] : {};
    const type = { color: 'color', spacing: 'dimension', radius: 'dimension', typography: 'typography', shadow: 'shadow', opacity: 'number', motion: 'duration' }[def.type] || undefined;
    o[path[path.length - 1] || name] = { $value: def.aliasOf ? `{${String(def.aliasOf).toLowerCase().replace(/\s*[/]\s*/g, '.').replace(/\s+/g, '-')}}` : def.value, ...(type ? { $type: type } : {}), ...(def.description ? { $description: def.description } : {}) };
  }
  return tree;
}

// ---------------------------------------------------------------- code

const camel = k => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const jsString = v => JSON.stringify(String(v));
const componentName = name => (String(name || 'Frame').replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^[^A-Za-z]+/, '') || 'Frame').replace(/^./, c => c.toUpperCase());
const escHtml = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * Generates code for a layer subtree. Connected components (Code Connect) are emitted as
 * their production component; tokens become CSS variables; grid/wrap auto layout becomes
 * CSS Grid / flex-wrap. Returns { code, imports, connected: [...], skipped }.
 */
export function generateCode(doc, page, rootId, { framework = 'react', tokenVars = true } = {}) {
  const idx = tokenIndex(doc);
  const tokenMap = new Map([...idx.byId.values()].map(t => [t.id, cssVar(t.name)]));
  const lt = new LayoutTransformer({ target: 'react-css', tokenMap: tokenVars ? tokenMap : new Map() });
  const imports = new Set();
  const connected = [];
  let count = 0; let skipped = 0;
  const parentIsLayout = n => { const p = n.parentId ? page.nodes[n.parentId] : null; return Boolean(p?.layout?.mode && p.layout.mode !== 'none'); };

  const styleOf = (n, isRoot) => {
    const s = lt.transformNodeToStyles(n);
    // Absolute children of free-form frames keep their place; auto-layout children flow.
    if (!isRoot && !parentIsLayout(n) && n.transform) { s.position = 'absolute'; s.left = `${Math.round(n.transform.x)}px`; s.top = `${Math.round(n.transform.y)}px`; }
    if (!isRoot && !parentIsLayout(n) && n.childIds?.length) s.position = s.position || 'relative';
    if (n.childIds?.length && !parentIsLayout(n) && !(n.layout?.mode && n.layout.mode !== 'none')) s.position = isRoot ? 'relative' : s.position;
    if (n.opacity != null && n.opacity < 1) s.opacity = n.opacity;
    return s;
  };

  const walk = (id, depth, isRoot) => {
    const n = page.nodes[id];
    if (!n || n.visible === false || n.type === 'spec') return '';
    if (++count > MAX_LAYERS || depth > MAX_DEPTH) { skipped++; return ''; }
    const pad = '  '.repeat(depth + 2);
    const cc = !isRoot ? codeConnectSnippet(doc, page, n, framework === 'html' ? 'html' : 'react') : null;
    if (cc) {
      cc.imports.forEach(i => imports.add(i));
      connected.push({ nodeId: n.id, name: n.name, component: cc.component, source: cc.source || null });
      return `${pad}${cc.code}`;
    }
    const s = styleOf(n, isRoot);
    if (n.type === 'text') {
      const tag = (n.text?.fontSize || 16) >= 28 ? 'h1' : (n.text?.fontSize || 16) >= 20 ? 'h2' : 'p';
      const body = escHtml(n.text?.content || '').replace(/\n/g, framework === 'html' ? '<br>' : '<br />');
      s.margin = '0';
      return framework === 'html' ? `${pad}<${tag} style="${cssText(s)}">${body}</${tag}>` : `${pad}<${tag} style={${jsxStyle(s)}}>${body}</${tag}>`;
    }
    const img = (n.style?.fills || []).find(f => f.type === 'image' && f.url);
    if (img && !n.childIds?.length) {
      s['object-fit'] = img.scaleMode === 'fit' ? 'contain' : 'cover';
      delete s['background-color'];
      return framework === 'html' ? `${pad}<img src="${escHtml(img.url)}" alt="${escHtml(n.name)}" style="${cssText(s)}">` : `${pad}<img src=${jsString(img.url)} alt=${jsString(n.name)} style={${jsxStyle(s)}} />`;
    }
    if (n.vectorPaths?.length) {
      const vb = n.vectorViewBox || { x: 0, y: 0, width: n.transform.width, height: n.transform.height };
      const fill = n.style?.fills?.[0]?.color || 'currentColor';
      const paths = n.vectorPaths.map(p => `<path d="${escHtml(p.d)}" fill="${escHtml(fill)}"${framework === 'html' ? '>' : ' />'}${framework === 'html' ? '</path>' : ''}`).join('');
      return `${pad}<svg width="${Math.round(n.transform.width)}" height="${Math.round(n.transform.height)}" viewBox="${vb.x} ${vb.y} ${vb.width} ${vb.height}" aria-label=${framework === 'html' ? `"${escHtml(n.name)}"` : jsString(n.name)}>${paths}</svg>`;
    }
    const kids = (n.childIds || []).map(c => walk(c, depth + 1, false)).filter(Boolean);
    const tag = n.semanticRole === 'button' ? 'button' : n.link ? 'a' : 'div';
    const attrs = framework === 'html'
      ? ` style="${cssText(s)}"${n.link ? ` href="${escHtml(n.link)}"` : ''}`
      : ` style={${jsxStyle(s)}}${n.link ? ` href=${jsString(n.link)}` : ''}${isRoot ? '' : ` data-layer=${jsString(n.name)}`}`;
    return kids.length ? `${pad}<${tag}${attrs}>\n${kids.join('\n')}\n${pad}</${tag}>` : `${pad}<${tag}${attrs}${framework === 'html' ? `></${tag}>` : ' />'}`;
  };

  const root = page.nodes[rootId];
  const body = walk(rootId, 0, true);
  const usedVars = [...usedTokenIds(page, rootId).keys()].map(id => idx.byId.get(id)).filter(Boolean);
  const varsCss = usedVars.length ? `:root {\n${usedVars.map(t => `  ${cssVar(t.name)}: ${idx.resolve(t)};`).join('\n')}\n}` : '';
  let code;
  if (framework === 'html') {
    code = `${varsCss ? `<style>\n${varsCss}\n</style>\n` : ''}${body.replace(/^ {4}/gm, '')}`;
  } else {
    const name = componentName(root?.name);
    code = `${[...imports].join('\n')}${imports.size ? '\n\n' : ''}export function ${name}() {\n  return (\n${body}\n  );\n}\n`;
  }
  return { code, css: varsCss, imports: [...imports], connected, skipped };
}

const cssText = s => Object.entries(s).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}: ${v}`).join('; ');
const jsxStyle = s => `{ ${Object.entries(s).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k.startsWith('--') ? JSON.stringify(k) : camel(k)}: ${typeof v === 'number' ? v : JSON.stringify(v)}`).join(', ')} }`;

/** A compact outline of a subtree: what an agent needs to reason about structure. */
export function layerOutline(doc, page, rootId, depthLimit = 6) {
  let count = 0;
  const walk = (id, depth) => {
    const n = page.nodes[id];
    if (!n || ++count > MAX_LAYERS) return null;
    const item = { id: n.id, name: n.name, type: n.type, width: Math.round(n.transform?.width || 0), height: Math.round(n.transform?.height || 0) };
    if (n.visible === false) item.hidden = true;
    if (n.layout?.mode && n.layout.mode !== 'none') {
      item.layout = { mode: n.layout.mode, ...layoutContainerCss(n.layout) };
      if (n.layout.mode === 'grid') {
        const g = computeGridLayout(n, page);
        item.layout.columns = g.columns.sizes.map(v => Math.round(v));
        item.layout.rows = g.rows.sizes.map(v => Math.round(v));
      }
    }
    if (n.layout?.gridColumnSpan > 1 || n.layout?.gridRowSpan > 1) item.span = { columns: n.layout.gridColumnSpan || 1, rows: n.layout.gridRowSpan || 1 };
    if (n.text?.content) item.text = String(n.text.content).slice(0, 200);
    if (n.text?.textWrap && n.text.textWrap !== 'wrap') item.textWrap = n.text.textWrap;
    if (n.isMainComponent) item.component = 'main';
    if (n.mainNodeId) item.instanceOf = page.nodes[n.mainNodeId]?.name || n.mainNodeId;
    if (n.slot) item.slot = { name: n.slot.name, min: n.slot.minItems, max: n.slot.maxItems, preferred: n.slot.preferred, strict: n.slot.strictPreferred };
    const cc = codeConnectSnippet(doc, page, n);
    if (cc) item.codeConnect = { component: cc.component, import: cc.imports[0] || null, snippet: cc.code };
    if (n.type === 'spec') item.spec = specTitle(n.spec?.markdown);
    if (n.childIds?.length && depth < depthLimit) item.children = n.childIds.map(c => walk(c, depth + 1)).filter(Boolean);
    else if (n.childIds?.length) item.childCount = n.childIds.length;
    return item;
  };
  return walk(rootId, 0);
}

// ---------------------------------------------------------------- registration

export function registerHandoffTools(server) {
  const target = (args = {}) => {
    const page = server.getActivePage();
    const id = args.nodeId || server.engine.getSelection?.()[0] || page.rootIds.find(r => page.nodes[r]?.type === 'frame') || page.rootIds[0];
    const node = id && page.nodes[id];
    if (!node) throw new Error(args.nodeId ? `Layer ${args.nodeId} not found on the active page.` : 'Select a frame or pass nodeId.');
    return { page, node };
  };

  server.registerTool({
    name: 'get_design_context',
    category: TOOL_CATEGORIES.INSPECTION,
    description: 'Design context for a frame or layer (default: the selection): generated code (React + CSS, or HTML) that uses Code Connect components where mapped, the variables it uses as CSS variables, a layer outline with auto layout / grid / slot details, and the Markdown Specs beside it. Use this before implementing a design.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', description: 'Layer id; defaults to the selection, then the first frame' },
        framework: { type: 'string', enum: ['react', 'html'], default: 'react' },
        includeCode: { type: 'boolean', default: true },
        depth: { type: 'number', default: 6, description: 'Outline depth' }
      }
    },
    requiredScope: MCP_PERMISSIONS.DESIGN_READ
  }, async (args = {}) => {
    const { page, node } = target(args);
    const doc = server.doc;
    const framework = args.framework === 'html' ? 'html' : 'react';
    const code = args.includeCode === false ? null : generateCode(doc, page, node.id, { framework });
    const specs = specsForNode(page, node.id).map(s => ({ id: s.id, title: specTitle(s.spec.markdown), status: s.spec.status, markdown: s.spec.markdown }));
    const slots = (node.isMainComponent || node.mainNodeId) ? listSlots(doc, page, node.id).map(s => ({ id: s.id, name: s.name, minItems: s.minItems, maxItems: s.maxItems, preferred: s.preferred, strict: s.strictPreferred, count: s.count })) : [];
    return {
      node: { id: node.id, name: node.name, type: node.type, width: Math.round(node.transform?.width || 0), height: Math.round(node.transform?.height || 0) },
      framework,
      ...(code ? { code: code.code, css: code.css, imports: code.imports, codeConnect: code.connected, truncatedLayers: code.skipped } : {}),
      variables: variableDefs(doc, page, node.id),
      outline: layerOutline(doc, page, node.id, Math.max(1, Math.min(MAX_DEPTH, Number(args.depth) || 6))),
      specs,
      slots,
      guidance: [
        code?.connected?.length ? 'Use the imported production components shown in code (Code Connect); do not re-create them.' : null,
        'Use the CSS variables listed in variables instead of raw values.',
        specs.length ? 'Follow the requirements and acceptance criteria in specs.' : null
      ].filter(Boolean)
    };
  });

  server.registerTool({
    name: 'get_variable_defs',
    category: TOOL_CATEGORIES.DESIGN_SYSTEMS,
    description: 'Variables (design tokens) used by a layer and its children, resolved through aliases, with CSS variable names and where each is used. Without nodeId: every variable in the file. format "dtcg" returns W3C DTCG 2025.10 JSON.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        all: { type: 'boolean', default: false, description: 'Every variable, ignoring the selection' },
        format: { type: 'string', enum: ['map', 'dtcg'], default: 'map' }
      }
    },
    requiredScope: MCP_PERMISSIONS.DESIGN_READ
  }, async (args = {}) => {
    const page = server.getActivePage();
    const rootId = args.all ? null : (args.nodeId || server.engine.getSelection?.()[0] || null);
    if (rootId && !page.nodes[rootId]) throw new Error(`Layer ${rootId} not found on the active page.`);
    const defs = variableDefs(server.doc, page, rootId);
    return args.format === 'dtcg' ? { scope: rootId || 'file', dtcg: toDtcg(defs) } : { scope: rootId || 'file', count: Object.keys(defs).length, variables: defs };
  });

  server.registerTool({
    name: 'html_to_design',
    category: TOOL_CATEGORIES.FRAMES_LAYOUT,
    description: 'Code to Canvas: turns HTML (with <style> or inline CSS) into editable layers — flexbox becomes auto layout, CSS grid becomes grid auto layout, text stays editable, images become image fills. One undo step. Use it to bring a page or a component an agent generated into the design file.',
    inputSchema: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'HTML markup (a full page or a fragment)' },
        css: { type: 'string', description: 'Extra CSS to apply' },
        name: { type: 'string', description: 'Name for the new frame' },
        width: { type: 'number', default: 1280, description: 'Viewport width in px' },
        parentId: { type: 'string', description: 'Put the result inside this frame' },
        x: { type: 'number' }, y: { type: 'number' }
      },
      required: ['html']
    },
    requiredScope: MCP_PERMISSIONS.DESIGN_WRITE
  }, async (args) => {
    const html = String(args.html || '');
    if (html.length > 2_000_000) throw new Error('HTML is larger than 2 MB.');
    const width = Math.max(120, Math.min(4000, Number(args.width) || 1280));
    const page = server.getActivePage();
    const parent = args.parentId ? page.nodes[args.parentId] : null;
    if (args.parentId && !parent) throw new Error(`Parent ${args.parentId} not found.`);
    const at = parent ? { x: 0, y: 0 } : (Number.isFinite(args.x) && Number.isFinite(args.y) ? { x: args.x, y: args.y } : calculateNonOverlappingRootPosition(page, width));
    const out = htmlToDesign(args.css ? `<style>${args.css}</style>${html}` : html, { width: parent ? Math.min(width, parent.transform.width) : width, name: args.name, at });
    const rootId = out.rootIds[0];
    server.engine.transact(`Code to Canvas: ${args.name || 'HTML'}`, () => {
      const pg = server.getActivePage();
      for (const n of out.nodes) pg.nodes[n.id] = n;
      const root = pg.nodes[rootId];
      root.parentId = parent ? parent.id : null;
      (parent ? pg.nodes[parent.id].childIds : pg.rootIds).push(rootId);
    });
    server.engine.setSelection?.([rootId]);
    const counts = out.nodes.reduce((acc, n) => { acc[n.type] = (acc[n.type] || 0) + 1; return acc; }, {});
    const autoLayout = out.nodes.filter(n => n.layout?.mode && n.layout.mode !== 'none').length;
    return { success: true, rootId, layers: out.nodes.length, byType: counts, autoLayoutFrames: autoLayout, warnings: out.warnings };
  });

  server.registerTool({
    name: 'get_specs',
    category: TOOL_CATEGORIES.DOCUMENTATION,
    description: 'Markdown Specs (PRDs, tech specs, acceptance criteria) stored beside frames. With nodeId: the specs linked to that layer or its parents. Read these for product context before building.',
    inputSchema: { type: 'object', properties: { nodeId: { type: 'string' }, includeMarkdown: { type: 'boolean', default: true } } },
    requiredScope: MCP_PERMISSIONS.DESIGN_READ
  }, async (args = {}) => {
    const all = listSpecs(server.doc, { includeMarkdown: args.includeMarkdown !== false });
    if (!args.nodeId) return { count: all.length, specs: all };
    const page = server.getActivePage();
    if (!page.nodes[args.nodeId]) throw new Error(`Layer ${args.nodeId} not found on the active page.`);
    const ids = new Set(specsForNode(page, args.nodeId).map(s => s.id));
    const specs = all.filter(s => ids.has(s.id));
    return { count: specs.length, specs };
  });

  server.registerTool({
    name: 'write_spec',
    category: TOOL_CATEGORIES.DOCUMENTATION,
    description: 'Creates a Markdown Spec beside frames (frameIds + markdown), or edits one (specId): replace the whole markdown, replace one section by heading (section + body; the rest is kept), tick a to-do (todo + checked), or set status (draft | review | approved). One undo step; people see the change on the canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        specId: { type: 'string' },
        frameIds: { type: 'array', items: { type: 'string' } },
        markdown: { type: 'string' },
        section: { type: 'string', description: 'Heading text of the section to replace or append' },
        body: { type: 'string' },
        todo: { type: 'string', description: 'Start of a to-do item text' },
        checked: { type: 'boolean' },
        status: { type: 'string', enum: [...SPEC_STATUSES] },
        author: { type: 'string' }
      }
    },
    requiredScope: MCP_PERMISSIONS.DESIGN_WRITE
  }, async (args = {}) => {
    const page = server.getActivePage();
    const author = args.author || 'MCP agent';
    if (!args.specId) {
      const frameIds = (args.frameIds || []).filter(id => page.nodes[id]);
      if (!frameIds.length && !args.markdown) throw new Error('Pass frameIds (and markdown) to create a spec, or specId to edit one.');
      const node = createSpecNode(page, { markdown: args.markdown || '', frameIds, author, status: args.status });
      server.engine.transact('Add Spec', () => { const pg = server.getActivePage(); node.parentId = null; pg.nodes[node.id] = node; pg.rootIds.push(node.id); });
      return { success: true, created: true, specId: node.id, title: specTitle(node.spec.markdown), linkedIds: node.spec.linkedIds };
    }
    const node = page.nodes[args.specId];
    if (node?.type !== 'spec') throw new Error(`Spec ${args.specId} not found on the active page.`);
    let markdown = node.spec.markdown;
    let found = true;
    if (typeof args.markdown === 'string') markdown = args.markdown;
    if (args.section) markdown = replaceSpecSection(markdown, args.section, args.body ?? '');
    if (args.todo) ({ markdown, found } = setSpecTodo(markdown, args.todo, args.checked !== false));
    if (!found) throw new Error(`No to-do starting with "${args.todo}".`);
    if (args.status && !SPEC_STATUSES.includes(args.status)) throw new Error(`Status must be one of ${SPEC_STATUSES.join(', ')}.`);
    server.engine.transact('Edit Spec', () => {
      const n = server.getActivePage().nodes[args.specId];
      n.spec = { ...n.spec, markdown, status: args.status || n.spec.status, updatedAt: new Date().toISOString(), updatedBy: author };
      n.name = `Spec · ${specTitle(markdown)}`;
      n.transform.height = specCardHeight(markdown, n.transform.width);
      if (Array.isArray(args.frameIds)) n.spec.linkedIds = args.frameIds.filter(id => server.getActivePage().nodes[id]);
    });
    return { success: true, specId: args.specId, title: specTitle(markdown), status: page.nodes[args.specId].spec.status };
  });
}
