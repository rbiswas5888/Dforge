/**
 * DesignForge AI - Design System Context, Component Placement & Conformance
 *
 * One place that knows about every design system in the application:
 *   - the project's own design system (tokens, styles, variables, components
 *     from the Design System registry, plus local components in the document)
 *
 * It is used for three model-independent guarantees, whichever AI provider
 * generated a design:
 *   1. buildDesignSystemContext + formatDesignSystemBrief — the same complete
 *      design-system brief is given to every provider.
 *   2. instantiateComponent — an `InsertComponent` operation places a real
 *      library / project component, built exactly like manual insertion.
 *   3. conformNodesToDesignSystem — at apply time, bound tokens are applied
 *      and stray colours / radii / spacing are snapped and bound to the
 *      project's tokens, even if a model ignored the brief.
 */

import { createNode, generateId } from '../engine/document.js';
/**
 * Bundled third-party component libraries. The React library catalogs (MUI,
 * Mantine, AG Grid, Grafana UI, RNEUI) were removed: the project's own design
 * system — tokens, variables, styles, components, slots and Code Connect
 * mappings — is the only source. Kept as an extension point so the selection,
 * brief and instantiate code paths stay unchanged.
 */
export const COMPONENT_LIBRARIES = Object.freeze([]);

const LIBRARY_BY_PACKAGE = new Map(COMPONENT_LIBRARIES.map(l => [l.package, l]));

// ---------------------------------------------------------------------------
// 0. Which design systems a project uses
// ---------------------------------------------------------------------------

/** Selectable systems: the project's own design system plus every library. */
export const PROJECT_SYSTEM_KEY = 'project';
export const SELECTABLE_DESIGN_SYSTEMS = Object.freeze([
  { key: PROJECT_SYSTEM_KEY, name: 'Project design system', platform: 'any', use: 'your tokens, styles and components' },
  ...COMPONENT_LIBRARIES.map(l => ({ key: l.key, name: l.name, platform: l.platform, use: l.use, package: l.package }))
]);
const LIBRARY_KEYS = COMPONENT_LIBRARIES.map(l => l.key);

/** Quick combinations offered next to the individual checkboxes. */
export const DESIGN_SYSTEM_PRESETS = Object.freeze([
  { id: 'project-only', label: 'Project system only', project: true, libraries: [] }
]);

/**
 * The combination of design systems this document uses (stored in the
 * document, so each project keeps its own). Defaults to every system.
 * @returns {{ project: boolean, libraries: string[] }}
 */
export function getDesignSystemSelection(doc) {
  const saved = doc?.designSystemSelection;
  if (!saved || typeof saved !== 'object') return { project: true, libraries: LIBRARY_KEYS.slice() };
  const libraries = Array.isArray(saved.libraries) ? LIBRARY_KEYS.filter(k => saved.libraries.includes(k)) : LIBRARY_KEYS.slice();
  const project = saved.project !== false;
  // Never leave a project with nothing selected.
  if (!project && !libraries.length) return { project: true, libraries: [] };
  return { project, libraries };
}

/**
 * Saves a combination. Unknown keys are dropped; at least one system must
 * stay selected. Returns the normalized selection.
 */
export function setDesignSystemSelection(doc, selection = {}) {
  if (!doc) throw new Error('No document to store the design-system selection in.');
  const libraries = LIBRARY_KEYS.filter(k => (selection.libraries || []).includes(k));
  const project = selection.project !== false;
  if (!project && !libraries.length) throw new Error('Select at least one design system.');
  doc.designSystemSelection = { project, libraries };
  return getDesignSystemSelection(doc);
}

/** Selection as a flat list of keys, e.g. ['project', 'mui', 'ag-grid']. */
export function selectionKeys(selection) {
  return [...(selection.project ? [PROJECT_SYSTEM_KEY] : []), ...selection.libraries];
}

/** Human summary, e.g. "Project design system + Material UI + AG Grid". */
export function describeDesignSystemSelection(selection) {
  const names = selectionKeys(selection).map(k => SELECTABLE_DESIGN_SYSTEMS.find(s => s.key === k)?.name || k);
  return names.length === SELECTABLE_DESIGN_SYSTEMS.length ? `All ${names.length} design systems` : names.join(' + ');
}

// ---------------------------------------------------------------------------
// 1. Collect
// ---------------------------------------------------------------------------

function tokenCategory(t) {
  const c = String(t.category || t.type || '').toLowerCase();
  const n = String(t.name || '').toLowerCase();
  if (c.includes('color') || c.includes('colour')) return 'color';
  if (c.includes('radius') || n.includes('radius')) return 'radius';
  if (c.includes('spac') || n.startsWith('space') || n.includes('spacing') || n.includes('gap')) return 'spacing';
  if (c.includes('font') || c.includes('typo') || n.includes('font')) return 'typography';
  if (c === 'dimension' || c === 'number') return n.includes('radius') ? 'radius' : 'spacing';
  return c || 'other';
}

function summarizeLibraryTokens(tokens, limit = 14) {
  const out = [];
  const walk = (value, path) => {
    if (out.length >= limit || value == null) return;
    if (Array.isArray(value)) return; // shade ramps are too verbose for a brief
    if (typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        if (/^(light|dark|contrastText|scale|elevation|shadows|breakpoints)$/.test(k)) continue;
        walk(v, path ? `${path}.${k}` : k);
      }
      return;
    }
    const isColor = typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value);
    const isFont = typeof value === 'string' && /font/i.test(path);
    const isSize = typeof value === 'number' && /radius|spacing|size/i.test(path);
    if (isColor || isFont || isSize || (typeof value === 'string' && /^--ag-/.test(path))) out.push(`${path}=${value}`);
  };
  walk(tokens, '');
  return out;
}

/**
 * Collects every design system available to the project.
 * @param {{ registry?: Object, doc?: Object }} sources
 */
export function buildDesignSystemContext({ registry = null, doc = null, selection = getDesignSystemSelection(doc) } = {}) {
  const tokenById = new Map();
  const tokens = [];
  const pushToken = (t, value) => {
    if (!t?.id || tokenById.has(t.id)) return;
    const entry = { id: t.id, name: t.name || t.id, category: tokenCategory(t), value };
    tokenById.set(t.id, entry);
    tokens.push(entry);
  };

  const useProject = selection.project !== false;
  if (useProject && registry?.getAllTokens) {
    for (const t of registry.getAllTokens()) {
      if (t.deprecated) continue;
      let value = t.value;
      try { value = registry.getResolvedTokenValue ? registry.getResolvedTokenValue(t.id) ?? t.value : t.value; } catch { /* keep raw */ }
      pushToken(t, value);
    }
  }
  // Document tokens (legacy array form) — covers projects without a registry.
  for (const col of useProject && Array.isArray(doc?.tokens) ? doc.tokens : []) {
    for (const t of col.tokens || []) pushToken({ ...t, category: t.category || col.name }, t.value);
  }

  const styles = (useProject ? registry?.getAllStyles?.() || [] : []).map(s => ({
    id: s.id, name: s.name, category: s.category, properties: s.properties || {}
  }));
  const variables = (useProject ? registry?.getAllVariables?.() || [] : []).map(v => ({
    id: v.id, name: v.name, type: v.type, value: v.value
  }));

  // Project components (registry), skipping ones that merely mirror a library entry.
  const projectComponents = [];
  const usedPackages = new Map();
  for (const c of registry?.getAllComponents?.() || []) {
    const pkg = c.sourceMetadata?.package;
    if (pkg) usedPackages.set(pkg, (usedPackages.get(pkg) || 0) + 1);
    if (c.sourceMetadata?.origin === 'package-catalog' || !useProject) continue;
    projectComponents.push({ ref: `project/${c.id}`, id: c.id, name: c.name, category: c.category || 'General', description: c.description || '' });
  }
  const localComponents = (!useProject ? [] : Array.isArray(doc?.components) ? doc.components : Object.values(doc?.components || {}))
    .filter(c => c?.id)
    .map(c => ({ ref: `local/${c.id}`, id: c.id, name: c.name || c.id, category: 'Local component', description: c.description || '' }));

  // Libraries already used on the canvas count towards the preferred library too.
  for (const page of doc?.pages || []) {
    for (const n of Object.values(page.nodes || {})) {
      const lib = n?.metadata?.designSystem?.library;
      if (lib) {
        const pkg = COMPONENT_LIBRARIES.find(l => l.key === lib)?.package;
        if (pkg) usedPackages.set(pkg, (usedPackages.get(pkg) || 0) + 1);
      }
    }
  }
  const selectedLibs = COMPONENT_LIBRARIES.filter(lib => selection.libraries.includes(lib.key));
  const selectedKeys = new Set(selectedLibs.map(l => l.key));
  // The main web library: the most used of the selected general-purpose
  // libraries, else the first one selected, else none (no catalogs ship now).
  const primaryWebLibrary = [...usedPackages.entries()]
    .map(([pkg, count]) => ({ lib: LIBRARY_BY_PACKAGE.get(pkg), count }))
    .filter(e => e.lib && ['mui', 'mantine'].includes(e.lib.key) && selectedKeys.has(e.lib.key))
    .sort((a, b) => b.count - a.count)[0]?.lib.key
    || ['mui', 'mantine'].find(k => selectedKeys.has(k))
    || null;

  const libraries = selectedLibs.map(lib => ({
    key: lib.key,
    name: lib.name,
    package: lib.package,
    platform: lib.platform,
    use: lib.use,
    placeable: !!lib.factory,
    tokens: lib.tokens ? summarizeLibraryTokens(lib.tokens) : [],
    components: lib.catalog.map(c => ({
      ref: `${lib.key}/${c.id}`,
      id: c.id,
      name: c.name,
      category: c.category,
      description: c.description || '',
      defaultSize: c.defaultSize || null,
      props: (c.properties || []).slice(0, 4).map(p => (Array.isArray(p.options) && p.options.length
        ? `${p.name}=${p.options.slice(0, 5).join('|')}`
        : `${p.name}${p.defaultValue !== undefined && p.defaultValue !== '' ? `=${p.defaultValue}` : ''}`))
    }))
  }));

  const componentRefs = [
    ...projectComponents.map(c => c.ref),
    ...localComponents.map(c => c.ref),
    ...libraries.flatMap(l => l.components.map(c => c.ref))
  ];

  return {
    selection,
    projectSystemName: registry?.system?.name || 'Project design system',
    tokens,
    tokenById,
    styles,
    variables,
    projectComponents,
    localComponents,
    libraries,
    primaryWebLibrary,
    componentRefs
  };
}

// ---------------------------------------------------------------------------
// 2. Brief (prompt text shared by every provider)
// ---------------------------------------------------------------------------

/**
 * Formats the design-system brief given to every AI model.
 * @param {Object} ctx result of buildDesignSystemContext
 * @param {{ maxChars?: number }} options trimmed to fit small-context models
 */
export function formatDesignSystemBrief(ctx, { maxChars = 14000 } = {}) {
  if (!ctx) return '';
  const build = (level) => {
    const lines = [];
    const sel = ctx.selection || { project: true, libraries: ctx.libraries.map(l => l.key) };
    lines.push('## DESIGN SYSTEMS — every screen you create MUST be built from these');
    lines.push(`Enabled for this project: ${describeDesignSystemSelection(sel)}. Use only these; do not use any other UI library.`);
    let section = 1;
    if (sel.project) {
      lines.push(`### ${section++}. Project design system "${ctx.projectSystemName}" (highest priority)`);
      if (ctx.tokens.length) {
        lines.push('Tokens — bind them with tokenBindings, e.g. [{"path": "style.fills.0.color", "tokenId": "<token id>"}, {"path": "text.color", "tokenId": "<token id>"}] (paths: style.fills.0.color, style.strokes.0.color, style.cornerRadius, text.color, layout.gap, layout.padding*):');
        for (const t of ctx.tokens) lines.push(`- ${t.id} | ${t.name} = ${t.value} [${t.category}]`);
      } else {
        lines.push('(no project tokens defined — use the chosen library\'s palette below)');
      }
      if (ctx.styles.length) {
        lines.push('Styles:');
        for (const s of ctx.styles.slice(0, level >= 2 ? 12 : 40)) {
          lines.push(`- ${s.name} [${s.category}] ${JSON.stringify(s.properties).slice(0, level >= 1 ? 80 : 160)}`);
        }
      }
      if (ctx.variables.length && level < 2) {
        lines.push('Variables: ' + ctx.variables.slice(0, 40).map(v => `${v.name}=${v.value}`).join(', '));
      }
      const own = [...ctx.projectComponents, ...ctx.localComponents];
      if (own.length) {
        lines.push('Project components (InsertComponent componentRef):');
        for (const c of own) lines.push(`- ${c.ref} | ${c.name} (${c.category})`);
      }
    }

    if (ctx.libraries.length) {
      lines.push(`### ${section++}. Component libraries (InsertComponent componentRef = "<library>/<component>")`);
    }
    for (const lib of ctx.libraries) {
      lines.push(`#### ${lib.name} — ${lib.package}, ${lib.platform}; use for ${lib.use}${lib.placeable ? '' : ' (placed as linked placeholders)'}`);
      if (lib.tokens.length && level < 3) lines.push(`Theme: ${lib.tokens.join(', ')}`);
      for (const c of lib.components) {
        const size = c.defaultSize ? ` ${c.defaultSize.width}x${c.defaultSize.height}` : '';
        if (level === 0) {
          lines.push(`- ${c.ref} | ${c.name} [${c.category}]${size}${c.props.length ? ` props: ${c.props.join('; ')}` : ''} — ${c.description}`);
        } else if (level === 1) {
          lines.push(`- ${c.ref} | ${c.name} [${c.category}]${size}${c.props.length ? ` props: ${c.props.join('; ')}` : ''}`);
        } else {
          lines.push(`- ${c.ref} | ${c.name}${size}`);
        }
      }
    }

    const has = (key) => ctx.libraries.some(l => l.key === key);
    const primary = ctx.libraries.find(l => l.key === ctx.primaryWebLibrary)?.name;
    const roles = [];
    if (primary) roles.push(`"${primary}" for web screens`);
    if (has('rneui')) roles.push('React Native Elements for native mobile screens');
    if (has('ag-grid')) roles.push('AG Grid for data tables and grids');
    if (has('grafana')) roles.push('Grafana UI for charts, metrics and monitoring panels');
    lines.push('### RULES');
    lines.push('1. Build every standard UI element — buttons, inputs, selects, checkboxes, switches, cards, app bars, navigation, tabs, tables, lists, alerts, dialogs, badges, avatars, charts, stats — with an InsertComponent operation from the systems above. Do NOT draw them from rectangles and text.');
    lines.push(sel.project
      ? `2. Project components win when one matches.${roles.length ? ` Otherwise use ${roles.join('; ')}.` : ' Otherwise build the element from layout frames bound to project tokens.'} Keep one main library per design for consistency.`
      : `2. ${roles.length ? `Use ${roles.join('; ')}.` : 'Use the enabled libraries.'} Keep one main library per design for consistency.`);
    lines.push('3. Use CreateNode only for layout structure (screen frames, sections, stacks) and free text. Give each such node an "id" so children can reference it as parentId.');
    lines.push(sel.project
      ? '4. Take every colour, corner radius, spacing and font from the project tokens and bind them with tokenBindings. Use a literal value only when no token fits.'
      : '4. Take colours, radii and spacing from the enabled libraries\' themes above.');
    lines.push('5. Wireframes: one root frame per screen at the device size (Desktop 1440x900, Tablet 834x1194, Mobile 393x852) with stack-vertical / stack-horizontal auto-layout inside.');
    return lines.join('\n');
  };

  for (let level = 0; level <= 3; level++) {
    const text = build(level);
    if (text.length <= maxChars || level === 3) return text.length <= maxChars ? text : text.slice(0, maxChars);
  }
  return '';
}

// ---------------------------------------------------------------------------
// 3. Component placement
// ---------------------------------------------------------------------------

/** True when `ref` names a component this project can place. */
export function isKnownComponentRef(ctx, ref) {
  return !!ref && !!ctx && ctx.componentRefs.includes(String(ref));
}

/** Closest valid refs to an unknown one, for helpful validation errors. */
export function suggestComponentRefs(ctx, ref, limit = 3) {
  const want = String(ref || '').toLowerCase().split('/').pop().replace(/[^a-z0-9]/g, '');
  if (!ctx || !want) return [];
  return ctx.componentRefs
    .filter(r => r.toLowerCase().split('/').pop().replace(/[^a-z0-9]/g, '').includes(want) ||
      want.includes(r.toLowerCase().split('/').pop().replace(/[^a-z0-9]/g, '')))
    .slice(0, limit);
}

function cloneSubtree(page, rootId, overrides = {}) {
  const idMap = new Map();
  const childNodes = [];
  const copy = (id, parentId) => {
    const src = page.nodes[id];
    if (!src) return null;
    const clone = JSON.parse(JSON.stringify(src));
    clone.id = generateId(src.type || 'node');
    clone.parentId = parentId;
    idMap.set(id, clone.id);
    const kids = Array.isArray(src.childIds) ? src.childIds : [];
    clone.childIds = [];
    if (parentId) childNodes.push(clone);
    for (const cid of kids) {
      const c = copy(cid, clone.id);
      if (c) clone.childIds.push(c.id);
    }
    return clone;
  };
  const rootNode = copy(rootId, null);
  if (rootNode) Object.assign(rootNode, overrides);
  return rootNode ? { rootNode, childNodes } : null;
}

function placeholderComponent(label, componentName, size) {
  const rootNode = createNode('frame', {
    name: label,
    transform: { x: 0, y: 0, width: size.width, height: size.height },
    style: { fills: [{ type: 'solid', color: '#1e293b', opacity: 1 }], cornerRadius: 8, strokes: [{ color: '#475569', width: 1 }] },
    layout: { mode: 'stack-horizontal', gap: 8, paddingTop: 8, paddingRight: 12, paddingBottom: 8, paddingLeft: 12, alignItems: 'center', justifyContent: 'center' }
  });
  const text = createNode('text', {
    name: 'Label',
    parentId: rootNode.id,
    transform: { x: 0, y: 0, width: Math.max(20, size.width - 24), height: 20 },
    text: { content: componentName, fontSize: 14, fontWeight: '500', color: '#f8fafc', textAlign: 'center' }
  });
  rootNode.childIds = [text.id];
  return { rootNode, childNodes: [text] };
}

function findNodeAnywhere(doc, predicate) {
  for (const page of doc?.pages || []) {
    for (const n of Object.values(page.nodes || {})) {
      if (n && predicate(n)) return { page, node: n };
    }
  }
  return null;
}

/** The text layer that carries a component's visible label: a title /
 *  label / heading layer if there is one, never an icon glyph. */
function pickLabelNode(nodes) {
  const texts = nodes.filter(n => n.type === 'text' && n.text);
  const words = texts.filter(n => String(n.text.content || '').trim().length > 1 && !/icon/i.test(n.name || ''));
  for (const pattern of [/title/i, /heading|header/i, /label/i, /placeholder/i]) {
    const hit = words.find(n => pattern.test(n.name || '') && !/^img|image/i.test(n.name || ''));
    if (hit) return hit;
  }
  return words[0] || texts[0] || null;
}

/**
 * Builds the canvas nodes for a component reference.
 * @returns {{ rootNode: Object, childNodes: Object[], library: string|null, componentName: string }}
 */
export function instantiateComponent(ref, placement = {}, { registry = null, doc = null } = {}) {
  const [scope, ...rest] = String(ref || '').split('/');
  const id = rest.join('/');
  const x = Math.round(placement.x ?? 0);
  const y = Math.round(placement.y ?? 0);
  const width = placement.width && placement.width > 0 ? Math.round(placement.width) : undefined;
  const height = placement.height && placement.height > 0 ? Math.round(placement.height) : undefined;
  let built = null;
  let library = null;
  let componentName = id;

  const lib = COMPONENT_LIBRARIES.find(l => l.key === scope);
  if (lib) {
    const def = lib.catalog.find(c => c.id === id);
    if (!def) throw new Error(`Unknown ${lib.name} component "${id}".`);
    componentName = def.name;
    library = lib.key;
    if (lib.factory) {
      built = lib.factory(id, { x, y, width, height });
    } else {
      built = placeholderComponent(`${lib.name} / ${def.name}`, def.name, { width: width || 160, height: height || 44 });
    }
    try { if (registry && lib.register) lib.register(registry, id); } catch { /* registry link is best-effort */ }
  } else if (scope === 'project') {
    const comp = registry?.getAllComponents?.().find(c => c.id === id);
    if (!comp) throw new Error(`Unknown project component "${id}".`);
    componentName = comp.name;
    const master = comp.rootNodeId ? findNodeAnywhere(doc, n => n.id === comp.rootNodeId) : null;
    if (master) {
      built = cloneSubtree(master.page, master.node.id, { type: master.node.type === 'component' ? 'instance' : master.node.type });
    } else {
      const catLib = LIBRARY_BY_PACKAGE.get(comp.sourceMetadata?.package);
      const catId = comp.sourceMetadata?.catalogId;
      if (catLib?.factory && catId) built = catLib.factory(catId, { x, y, width, height });
    }
    built = built || placeholderComponent(comp.name, comp.name, { width: width || 160, height: height || 44 });
    built.rootNode.componentId = comp.id;
  } else if (scope === 'local') {
    const list = Array.isArray(doc?.components) ? doc.components : Object.values(doc?.components || {});
    const comp = list.find(c => c.id === id);
    if (!comp) throw new Error(`Unknown local component "${id}".`);
    componentName = comp.name || id;
    const instance = findNodeAnywhere(doc, n => n.componentId === id);
    if (instance) {
      built = cloneSubtree(instance.page, instance.node.id, { type: 'instance' });
    } else if (comp.rootNode) {
      const rootNode = JSON.parse(JSON.stringify(comp.rootNode));
      rootNode.id = generateId('instance');
      rootNode.type = 'instance';
      rootNode.childIds = [];
      built = { rootNode, childNodes: [] };
    } else {
      built = placeholderComponent(componentName, componentName, { width: width || 160, height: height || 44 });
    }
    built.rootNode.componentId = id;
  } else {
    throw new Error(`Unknown component reference "${ref}".`);
  }

  const { rootNode, childNodes } = built;
  rootNode.parentId = null;
  rootNode.transform = { ...(rootNode.transform || {}), x, y };
  if (width) rootNode.transform.width = width;
  if (height) rootNode.transform.height = height;
  if (placement.name) rootNode.name = placement.name;
  if (placement.label) {
    const label = pickLabelNode([rootNode, ...childNodes]);
    if (label?.text) label.text.content = String(placement.label);
  }
  const stamp = { library, componentRef: ref, componentName };
  for (const n of [rootNode, ...childNodes]) {
    n.metadata = { ...(n.metadata || {}), designSystem: { ...stamp, isRoot: n === rootNode } };
  }
  return { rootNode, childNodes, library, componentName };
}

// ---------------------------------------------------------------------------
// 4. Conformance
// ---------------------------------------------------------------------------

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(hex || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
}

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    const nextIsIndex = /^\d+$/.test(keys[i + 1]);
    if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = nextIsIndex ? [] : {};
    cur = cur[k];
  }
  const last = keys[keys.length - 1];
  if (Array.isArray(cur) && /^\d+$/.test(last) && cur[last] == null) cur[last] = {};
  cur[last] = value;
}

function numeric(value) {
  const n = typeof value === 'number' ? value : parseFloat(String(value));
  return Number.isFinite(n) ? n : null;
}

/**
 * Applies the design system to freshly generated nodes, whatever model made
 * them: (a) writes the value of every bound token into the node, and (b)
 * snaps near-miss literal colours / radii / spacing to the closest project
 * token and binds it. Nodes that belong to a placed library component keep
 * that library's own styling.
 * @returns {{ boundFromModel: number, snapped: number, offSystem: string[] }}
 */
export function conformNodesToDesignSystem(nodes, ctx, { colorTolerance = 28, sizeTolerance = 2 } = {}) {
  const report = { boundFromModel: 0, snapped: 0, offSystem: [] };
  if (!ctx || !Array.isArray(nodes)) return report;

  const colorTokens = ctx.tokens.filter(t => t.category === 'color' && hexToRgb(t.value))
    .map(t => ({ ...t, rgb: hexToRgb(t.value) }));
  const radiusTokens = ctx.tokens.filter(t => t.category === 'radius' && numeric(t.value) !== null);
  const spacingTokens = ctx.tokens.filter(t => t.category === 'spacing' && numeric(t.value) !== null);
  const fontToken = ctx.tokens.find(t => t.category === 'typography' && /family|font$/i.test(t.name) && typeof t.value === 'string');

  const nearestColor = (hex) => {
    const rgb = hexToRgb(hex);
    if (!rgb) return null;
    let best = null;
    for (const t of colorTokens) {
      const d = Math.hypot(rgb[0] - t.rgb[0], rgb[1] - t.rgb[1], rgb[2] - t.rgb[2]);
      if (!best || d < best.d) best = { t, d };
    }
    return best && best.d <= colorTolerance ? best.t : null;
  };
  const nearestSize = (list, value) => {
    const v = numeric(value);
    if (v === null) return null;
    let best = null;
    for (const t of list) {
      const d = Math.abs(numeric(t.value) - v);
      if (!best || d < best.d) best = { t, d };
    }
    return best && best.d <= sizeTolerance ? best.t : null;
  };

  for (const node of nodes) {
    if (!node || node.metadata?.designSystem?.componentRef) continue; // library/project component keeps its styling
    node.tokenBindings = node.tokenBindings && typeof node.tokenBindings === 'object' ? node.tokenBindings : {};

    // (a) bound tokens → actual values
    for (const [path, tokenId] of Object.entries(node.tokenBindings)) {
      const tok = ctx.tokenById.get(tokenId);
      if (!tok) continue;
      const value = tok.category === 'color' ? tok.value : (numeric(tok.value) ?? tok.value);
      setPath(node, path, value);
      report.boundFromModel++;
    }

    const bind = (path, tok, value) => {
      setPath(node, path, value);
      node.tokenBindings[path] = tok.id;
      report.snapped++;
    };

    // (b) snap unbound literals
    const fills = node.style?.fills;
    if (Array.isArray(fills)) {
      fills.forEach((f, i) => {
        const path = `style.fills.${i}.color`;
        if (!f || f.type && f.type !== 'solid' || !f.color || node.tokenBindings[path]) return;
        const tok = nearestColor(f.color);
        if (tok) bind(path, tok, tok.value);
        else if (colorTokens.length) report.offSystem.push(`${node.name || node.id}: fill ${f.color}`);
      });
    }
    const strokes = node.style?.strokes;
    if (Array.isArray(strokes)) {
      strokes.forEach((s, i) => {
        const path = `style.strokes.${i}.color`;
        if (!s?.color || node.tokenBindings[path]) return;
        const tok = nearestColor(s.color);
        if (tok) bind(path, tok, tok.value);
      });
    }
    if (node.text?.color && !node.tokenBindings['text.color']) {
      const tok = nearestColor(node.text.color);
      if (tok) bind('text.color', tok, tok.value);
      else if (colorTokens.length) report.offSystem.push(`${node.name || node.id}: text ${node.text.color}`);
    }
    if (fontToken && node.text && !node.tokenBindings['text.fontFamily']) {
      bind('text.fontFamily', fontToken, fontToken.value);
    }
    if (node.style?.cornerRadius && !node.tokenBindings['style.cornerRadius']) {
      const tok = nearestSize(radiusTokens, node.style.cornerRadius);
      if (tok) bind('style.cornerRadius', tok, numeric(tok.value));
    }
    if (node.layout && node.layout.mode && node.layout.mode !== 'none') {
      for (const key of ['gap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']) {
        const path = `layout.${key}`;
        const v = getPath(node, path);
        if (!v || node.tokenBindings[path]) continue;
        const tok = nearestSize(spacingTokens, v);
        if (tok) bind(path, tok, numeric(tok.value));
      }
    }
    if (Object.keys(node.tokenBindings).length === 0) delete node.tokenBindings;
  }
  return report;
}
