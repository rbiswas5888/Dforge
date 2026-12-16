/**
 * SVG → JSX export: one typed React component per selected layer (or per
 * top-level layer of the page), built from the vector SVG exporter. This is
 * the "SVG icon components" export target and the reverse of the React vector
 * import in src/engine/importer/react_svg.js.
 */
import { buildSvgExport } from './exporters.js';
import { svgToReactComponent } from './importer/react_svg.js';

const componentName = (name, used) => {
  let base = String(name || 'Icon').replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^[^A-Za-z]+/, '');
  base = base ? base[0].toUpperCase() + base.slice(1) : 'Icon';
  let out = base; let n = 2;
  while (used.has(out)) out = `${base}${n++}`;
  used.add(out);
  return out;
};

/**
 * @returns {{ files: Record<string,string>, components: {name, nodeId, file}[], previewHtml: string, diagnostics: {skipped: {nodeId, name, reason}[]} }}
 */
export function buildSvgComponentFiles(doc, page, nodeIds, { typescript = true, currentColorFor = [] } = {}) {
  const ids = (nodeIds && nodeIds.length ? nodeIds : page.rootIds) || [];
  const used = new Set();
  const files = {};
  const components = [];
  const skipped = [];
  const previews = [];
  const ext = typescript ? 'tsx' : 'jsx';
  for (const id of ids) {
    const node = page.nodes?.[id];
    if (!node) continue;
    let svg;
    try { svg = buildSvgExport(doc, page, [id]); } catch (error) { skipped.push({ nodeId: id, name: node.name, reason: error.message }); continue; }
    const name = componentName(node.name, used);
    const file = `src/icons/${name}.${ext}`;
    files[file] = svgToReactComponent(svg, { name, typescript, currentColorFor });
    components.push({ name, nodeId: id, file });
    previews.push(`<figure><div class="art">${svg.replace(/<\?xml[^>]*>/, '')}</div><figcaption>&lt;${name} /&gt;</figcaption></figure>`);
  }
  if (components.length) {
    files[`src/icons/index.${typescript ? 'ts' : 'js'}`] = components.map(c => `export { ${c.name} } from "./${c.name}";`).join('\n') + '\n';
  }
  const previewHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;padding:24px;font:13px system-ui;background:#0b0f19;color:#cbd5e1;display:flex;flex-wrap:wrap;gap:16px}figure{margin:0;padding:12px;border:1px solid #ffffff22;border-radius:8px;background:#111827;text-align:center}.art svg{max-width:160px;max-height:160px;height:auto}figcaption{margin-top:8px;font-family:monospace}</style></head><body>${previews.join('') || '<p>Select layers with visible geometry to export them as components.</p>'}</body></html>`;
  return { files, components, previewHtml, diagnostics: { skipped } };
}
