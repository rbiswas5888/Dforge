/**
 * Specs: Markdown product and technical specifications that live on the canvas
 * beside the frames they describe, readable and writable by people and by MCP
 * agents (the `get_specs` / `write_spec` tools).
 *
 * A spec is a canvas layer of type 'spec':
 *   node.spec = { markdown, linkedIds: [frame ids], status: 'draft' | 'review' | 'approved', updatedAt, updatedBy }
 * Being a layer, it moves, undoes, syncs to collaborators and exports like any other.
 *
 * Markdown follows the block set of a spec editor: # / ## / ### headings, - or *
 * bullets, 1. numbered lists, [] / [x] to-dos, > quotes, ``` code blocks and ---.
 */
import { createNode } from './document.js';
import { computeWorldBounds } from './layout.js';

export const SPEC_STATUSES = Object.freeze(['draft', 'review', 'approved']);
export const SPEC_WIDTH = 360;
const GAP = 48;

/** Markdown → blocks. */
export function parseSpecMarkdown(markdown) {
  const blocks = [];
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  let code = null;
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (code) {
      if (/^```/.test(line.trim())) { blocks.push({ type: 'code', lang: code.lang, text: code.lines.join('\n') }); code = null; }
      else code.lines.push(raw);
      continue;
    }
    const fence = line.trim().match(/^```(\w*)/);
    if (fence) { code = { lang: fence[1] || '', lines: [] }; continue; }
    if (!line.trim()) continue;
    let m;
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) blocks.push({ type: `h${m[1].length}`, text: m[2].trim() });
    else if ((m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s*(.*)$/)) || (m = line.match(/^\s*\[( |x|X)?\]\s*(.*)$/))) blocks.push({ type: 'todo', checked: /x/i.test(m[1] || ''), text: m[2].trim() });
    else if ((m = line.match(/^\s*[-*]\s+(.*)$/))) blocks.push({ type: 'ul', text: m[1].trim() });
    else if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)$/))) blocks.push({ type: 'ol', n: Number(m[1]), text: m[2].trim() });
    else if ((m = line.match(/^>\s?(.*)$/))) blocks.push({ type: 'quote', text: m[1].trim() });
    else if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) blocks.push({ type: 'hr' });
    else {
      const prev = blocks[blocks.length - 1];
      if (prev?.type === 'p' && !prev.closed) prev.text += ` ${line.trim()}`;
      else blocks.push({ type: 'p', text: line.trim() });
    }
  }
  if (code) blocks.push({ type: 'code', lang: code.lang, text: code.lines.join('\n') });
  return blocks;
}

/** Inline markdown to plain text (for canvas drawing and summaries). */
export const plainInline = text => String(text ?? '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/(^|\s)_(.+?)_(?=\s|$)/g, '$1$2');

/** First heading (or first line) as the spec's title. */
export function specTitle(markdown) {
  const blocks = parseSpecMarkdown(markdown);
  const h = blocks.find(b => /^h[1-3]$/.test(b.type)) || blocks[0];
  return h ? plainInline(h.text).slice(0, 80) : 'Untitled spec';
}

/** To-do progress: { done, total }. */
export function specProgress(markdown) {
  const todos = parseSpecMarkdown(markdown).filter(b => b.type === 'todo');
  return { done: todos.filter(t => t.checked).length, total: todos.length };
}

const isSpec = n => n?.type === 'spec' && n.spec;

/** Estimated card height for a spec (canvas drawing uses the same metrics). */
export function specCardHeight(markdown, width = SPEC_WIDTH) {
  const charsPerLine = Math.max(10, Math.floor((width - 32) / 6.6));
  let h = 56; // header
  for (const b of parseSpecMarkdown(markdown)) {
    const size = { h1: 20, h2: 17, h3: 15 }[b.type] || 13;
    const lines = b.type === 'hr' ? 0 : b.type === 'code' ? b.text.split('\n').length : Math.max(1, Math.ceil(plainInline(b.text).length / (charsPerLine * 13 / size)));
    h += b.type === 'hr' ? 14 : lines * size * 1.45 + (b.type.startsWith('h') ? 8 : 4) + (b.type === 'code' ? 12 : 0);
  }
  return Math.min(2400, Math.max(120, Math.round(h + 16)));
}

/**
 * A new spec layer placed beside `frameId` (to its right, top-aligned), linked to it.
 * Returns the node (not yet added to the page).
 */
export function createSpecNode(page, { markdown = '', frameIds = [], at = null, author = null, status = 'draft' } = {}) {
  const linked = frameIds.filter(id => page?.nodes[id]);
  let x = at?.x ?? 0; let y = at?.y ?? 0;
  if (!at && linked.length) {
    const boxes = linked.map(id => computeWorldBounds(page, id));
    x = Math.max(...boxes.map(b => b.x + b.width)) + GAP;
    y = Math.min(...boxes.map(b => b.y));
    // Step past other specs already beside the same frames.
    for (const other of Object.values(page.nodes).filter(isSpec)) {
      const ob = other.transform;
      if (ob.x < x + SPEC_WIDTH && ob.x + ob.width > x && ob.y < y + 200 && ob.y + ob.height > y) x = ob.x + ob.width + 24;
    }
  }
  const md = markdown || `# ${linked.length ? page.nodes[linked[0]].name : 'New'} spec\n\n## Goal\n\n## Requirements\n- \n\n## Acceptance\n[] `;
  const node = createNode('spec', {
    name: `Spec · ${specTitle(md)}`,
    transform: { x: Math.round(x), y: Math.round(y), width: SPEC_WIDTH, height: specCardHeight(md) },
    style: { fills: [{ type: 'solid', color: '#fffbea' }], strokes: [{ color: '#e5d38a', width: 1 }], cornerRadius: 10 }
  });
  node.spec = { markdown: md, linkedIds: linked, status: SPEC_STATUSES.includes(status) ? status : 'draft', updatedAt: new Date().toISOString(), updatedBy: author };
  return node;
}

/** Specs that describe a layer: linked to it or to one of its ancestors. */
export function specsForNode(page, nodeId) {
  const chain = new Set();
  for (let cur = page.nodes[nodeId]; cur; cur = cur.parentId ? page.nodes[cur.parentId] : null) chain.add(cur.id);
  return Object.values(page.nodes).filter(n => isSpec(n) && (n.spec.linkedIds || []).some(id => chain.has(id)));
}

/** Every spec in the document: { id, pageId, title, status, linkedIds, markdown, progress }. */
export function listSpecs(doc, { includeMarkdown = true } = {}) {
  const out = [];
  for (const page of doc?.pages || []) {
    for (const n of Object.values(page.nodes || {})) {
      if (!isSpec(n)) continue;
      out.push({
        id: n.id, pageId: page.id, title: specTitle(n.spec.markdown), status: n.spec.status || 'draft',
        linkedIds: [...(n.spec.linkedIds || [])], linkedNames: (n.spec.linkedIds || []).map(id => page.nodes[id]?.name).filter(Boolean),
        progress: specProgress(n.spec.markdown), updatedAt: n.spec.updatedAt || null, updatedBy: n.spec.updatedBy || null,
        ...(includeMarkdown ? { markdown: n.spec.markdown } : {})
      });
    }
  }
  return out;
}

/**
 * Edits one section of a spec, keeping everything else (an agent can update
 * "## Acceptance" without rewriting the rest). `heading` matches a heading's text
 * (case-insensitive); when absent the section is appended. Returns the new markdown.
 */
export function replaceSpecSection(markdown, heading, body) {
  const lines = String(markdown ?? '').split('\n');
  const want = String(heading).replace(/^#+\s*/, '').trim().toLowerCase();
  const start = lines.findIndex(l => /^#{1,3}\s+/.test(l) && l.replace(/^#{1,3}\s+/, '').trim().toLowerCase() === want);
  const content = String(body ?? '').replace(/\s+$/, '');
  if (start === -1) {
    const level = /^#{1,3}\s/.test(heading) ? heading.match(/^#+/)[0] : '##';
    return `${String(markdown ?? '').replace(/\s+$/, '')}\n\n${level} ${String(heading).replace(/^#+\s*/, '')}\n${content}\n`;
  }
  const level = lines[start].match(/^#+/)[0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,3})\s+/);
    if (m && m[1].length <= level) { end = i; break; }
  }
  return [...lines.slice(0, start + 1), content, ...(end < lines.length ? [''] : []), ...lines.slice(end)].join('\n');
}

/** Ticks or unticks a to-do by its text (exact or prefix match). */
export function setSpecTodo(markdown, text, checked) {
  const want = String(text).trim().toLowerCase();
  let hit = false;
  const next = String(markdown ?? '').split('\n').map(line => {
    if (hit) return line;
    const m = line.match(/^(\s*(?:[-*]\s+)?)\[( |x|X)?\](\s*)(.*)$/);
    if (!m || !m[4].trim().toLowerCase().startsWith(want)) return line;
    hit = true;
    return `${m[1]}[${checked ? 'x' : ' '}]${m[3] || ' '}${m[4]}`;
  }).join('\n');
  return { markdown: next, found: hit };
}
