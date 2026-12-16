/**
 * Inspector editors for Figma Draw-style features, registered through the
 * inspector's extension points (no changes to the core sections):
 *
 *   fills     Pattern (built-in tiles or another layer) and Noise
 *   strokes   Width profile (variable width), Brush (scatter / stretch), wiggle
 *   effects   Noise, Texture, Progressive blur
 *   text      Text on a path (a circle, or another layer's outline)
 *
 * The data model and drawing live in src/engine/draw_effects.js.
 */
import { h } from './dom.js';
import { row, labeledInput, propSelect, checkbox, hint, section, registerFillTypeEditor, registerStrokeExtra, registerEffectEditor, registerInspectorSection } from './inspector.js';
import { WIDTH_PROFILES, PATTERN_SHAPES } from '../../engine/draw_effects.js';

const num = (ctrl, v, d) => ctrl.evalExpr(v, d);
const pctIn = v => Math.round((Number(v) || 0) * 100);
const pctOut = (ctrl, v) => Math.max(0, Math.min(1, num(ctrl, v, 0) / 100));
const layerOptions = (ctrl, node, empty) => [{ value: '', label: empty }, ...(ctrl.pageLayers?.(node.id) || []).map(l => ({ value: l.id, label: `${l.name} (${l.type})` }))];

let registered = false;

export function registerDrawEditors() {
  if (registered) return;
  registered = true;

  // ---------------------------------------------------------------- fills
  registerFillTypeEditor('pattern', ({ ctrl, node }, fill, index, edit) => {
    const p = { shape: 'dots', size: 12, spacing: 4, rotation: 0, scale: 1, ...(fill.pattern || {}) };
    const set = (patch, label) => edit(f => { f[index].pattern = { ...p, ...patch }; }, label);
    const n = index + 1;
    return h('div', { class: 'df-insp-sub', 'data-fill-editor': 'pattern' },
      row(
        propSelect({ className: 'fill-pattern-shape', label: `Fill ${n} pattern`, prefix: 'Tile', value: p.shape, options: PATTERN_SHAPES.map(v => ({ value: v, label: v === 'layer' ? 'Another layer' : v[0].toUpperCase() + v.slice(1) })), onChange: v => set({ shape: v }, 'Change Pattern') }),
        p.shape === 'layer'
          ? propSelect({ className: 'fill-pattern-source', label: `Fill ${n} pattern source layer`, value: p.sourceNodeId || '', options: layerOptions(ctrl, node, 'Choose layer…'), onChange: v => set({ sourceNodeId: v || null }, 'Change Pattern Source') })
          : labeledInput({ label: 'Size', ariaLabel: `Fill ${n} pattern size`, className: 'fill-pattern-size', value: p.size, onCommit: v => set({ size: Math.max(1, num(ctrl, v, 12)) }, 'Change Pattern Size') })),
      row(
        labeledInput({ label: 'Gap', ariaLabel: `Fill ${n} pattern spacing`, className: 'fill-pattern-spacing', value: p.spacing, onCommit: v => set({ spacing: Math.max(0, num(ctrl, v, 4)) }, 'Change Pattern Spacing') }),
        p.shape === 'layer'
          ? labeledInput({ label: 'Scale', ariaLabel: `Fill ${n} pattern scale (%)`, className: 'fill-pattern-scale', value: pctIn(p.scale), onCommit: v => set({ scale: Math.max(0.05, num(ctrl, v, 100) / 100) }, 'Change Pattern Scale') })
          : labeledInput({ label: '°', ariaLabel: `Fill ${n} pattern rotation`, className: 'fill-pattern-rotation', value: p.rotation, onCommit: v => set({ rotation: num(ctrl, v, 0) }, 'Rotate Pattern') })));
  });

  registerFillTypeEditor('noise', ({ ctrl }, fill, index, edit) => {
    const z = { kind: 'mono', size: 1, density: 0.5, opacity: 0.35, color2: '#ffffff', ...(fill.noise || {}) };
    const set = (patch, label) => edit(f => { f[index].noise = { ...z, color: f[index].color || z.color, ...patch }; }, label);
    const n = index + 1;
    return h('div', { class: 'df-insp-sub', 'data-fill-editor': 'noise' },
      row(
        propSelect({ className: 'fill-noise-kind', label: `Fill ${n} noise type`, prefix: 'Type', value: z.kind, options: [{ value: 'mono', label: 'Mono' }, { value: 'duo', label: 'Duo' }, { value: 'multi', label: 'Multicolour' }], onChange: v => set({ kind: v }, 'Change Noise Type') }),
        labeledInput({ label: 'Size', ariaLabel: `Fill ${n} noise grain size`, className: 'fill-noise-size', value: z.size, onCommit: v => set({ size: Math.max(1, Math.round(num(ctrl, v, 1))) }, 'Change Noise Size') })),
      row(
        labeledInput({ label: 'Density', ariaLabel: `Fill ${n} noise density (%)`, className: 'fill-noise-density', value: pctIn(z.density), onCommit: v => set({ density: pctOut(ctrl, v) }, 'Change Noise Density') }),
        z.kind === 'duo' ? labeledInput({ label: '2nd', ariaLabel: `Fill ${n} second noise colour`, className: 'fill-noise-color2', mono: true, value: z.color2, onCommit: v => set({ color2: ctrl.normalizeHex(v, z.color2) }, 'Change Noise Colour') }) : null));
  });

  // ---------------------------------------------------------------- strokes
  registerStrokeExtra('draw', ({ ctrl, node }, stroke, index, edit) => {
    const n = index + 1;
    const profile = typeof stroke.widthProfile === 'string' ? stroke.widthProfile : stroke.widthProfile ? 'custom' : '';
    const brush = stroke.brush || null;
    const setBrush = patch => edit(s => { s[index].brush = patch ? { ...(brush || {}), ...patch } : undefined; if (!patch) delete s[index].brush; }, 'Change Brush');
    return h('div', { class: 'df-insp-sub', 'data-stroke-extra': 'draw' },
      row(
        propSelect({ className: 'stroke-width-profile', label: `Stroke ${n} width profile`, prefix: 'Width', value: profile,
          options: [{ value: '', label: 'Uniform' }, ...Object.keys(WIDTH_PROFILES).filter(k => k !== 'uniform').map(k => ({ value: k, label: k.replace('-', ' ') })), ...(profile === 'custom' ? [{ value: 'custom', label: 'Custom' }] : [])],
          onChange: v => edit(s => { if (v) s[index].widthProfile = v; else delete s[index].widthProfile; }, 'Change Width Profile') }),
        propSelect({ className: 'stroke-brush-type', label: `Stroke ${n} brush`, prefix: 'Brush', value: brush?.type || '',
          options: [{ value: '', label: 'None' }, { value: 'stretch', label: 'Stretch' }, { value: 'scatter', label: 'Scatter' }],
          onChange: v => setBrush(v ? { type: v } : null) })),
      brush ? row(
        propSelect({ className: 'stroke-brush-source', label: `Stroke ${n} brush artwork`, value: brush.sourceNodeId || '', options: layerOptions(ctrl, node, brush.type === 'scatter' ? 'Dots' : 'Ink (built in)'), onChange: v => setBrush({ sourceNodeId: v || null }) }),
        labeledInput({ label: 'Size', ariaLabel: `Stroke ${n} brush size`, className: 'stroke-brush-size', value: brush.size ?? '', placeholder: 'auto', onCommit: v => setBrush({ size: String(v).trim() ? Math.max(1, num(ctrl, v, 8)) : null }) })) : null,
      brush?.type === 'scatter' ? row(
        labeledInput({ label: 'Gap', ariaLabel: `Stroke ${n} scatter spacing`, className: 'stroke-brush-spacing', value: brush.spacing ?? '', placeholder: 'auto', onCommit: v => setBrush({ spacing: String(v).trim() ? Math.max(1, num(ctrl, v, 16)) : null }) }),
        labeledInput({ label: 'Jitter', ariaLabel: `Stroke ${n} scatter rotation jitter (degrees)`, className: 'stroke-brush-jitter', value: brush.rotationJitter ?? 0, onCommit: v => setBrush({ rotationJitter: Math.max(0, num(ctrl, v, 0)) }) })) : null,
      !brush || brush.type !== 'scatter' ? row(
        labeledInput({ label: 'Wiggle', ariaLabel: `Stroke ${n} wiggle (%)`, className: 'stroke-wiggle', value: pctIn(stroke.wiggle), onCommit: v => edit(s => { s[index].wiggle = pctOut(ctrl, v); }, 'Change Stroke Wiggle') }),
        labeledInput({ label: 'Freq', ariaLabel: `Stroke ${n} wiggle frequency`, className: 'stroke-frequency', value: stroke.frequency ?? 3, onCommit: v => edit(s => { s[index].frequency = Math.max(1, num(ctrl, v, 3)); }, 'Change Stroke Frequency') })) : null,
      stroke.widthProfile || brush ? hint('Variable width and brushes draw centred on the path.') : null);
  });

  // ---------------------------------------------------------------- effects
  const grainEditor = kind => ({ ctrl }, effect, i, edit) => row(
    labeledInput({ label: 'Size', ariaLabel: `${kind} size`, className: `effect-${kind}-size`, value: effect.size ?? (kind === 'texture' ? 4 : 1), onCommit: v => edit(e => { e[i].size = Math.max(1, Math.round(num(ctrl, v, 1))); }, `Change ${kind} Size`) }),
    labeledInput({ label: 'Density', ariaLabel: `${kind} density (%)`, className: `effect-${kind}-density`, value: pctIn(effect.density ?? 0.5), onCommit: v => edit(e => { e[i].density = pctOut(ctrl, v); }, `Change ${kind} Density`) }),
    labeledInput({ label: 'Opacity', ariaLabel: `${kind} opacity (%)`, className: `effect-${kind}-opacity`, value: pctIn(effect.opacity ?? 0.35), onCommit: v => edit(e => { e[i].opacity = pctOut(ctrl, v); }, `Change ${kind} Opacity`) }));
  registerEffectEditor('noise', { label: 'Noise', create: () => ({ type: 'noise', kind: 'mono', size: 1, density: 0.5, opacity: 0.25, color: '#000000' }), render: grainEditor('noise') });
  registerEffectEditor('texture', {
    label: 'Texture',
    create: () => ({ type: 'texture', size: 4, density: 0.65, opacity: 0.25, radius: 1, clipToShape: true }),
    render: (ctx, effect, i, edit) => h('div', {}, grainEditor('texture')(ctx, effect, i, edit),
      checkbox('Clip to shape', { checked: effect.clipToShape !== false, onChange: v => edit(e => { e[i].clipToShape = v; }, 'Toggle Texture Clip') }))
  });
  registerEffectEditor('progressive-blur', {
    label: 'Progressive blur',
    create: () => ({ type: 'progressive-blur', mode: 'background', start: { x: 0.5, y: 0 }, end: { x: 0.5, y: 1 }, startRadius: 0, endRadius: 16 }),
    render: ({ ctrl }, effect, i, edit) => {
      const dir = `${Math.round((effect.start?.y ?? 0) * 100)}→${Math.round((effect.end?.y ?? 1) * 100)}`;
      const DIRS = { '0→100': 'Top to bottom', '100→0': 'Bottom to top', h: 'Left to right', hr: 'Right to left' };
      const horizontal = (effect.start?.y ?? 0) === (effect.end?.y ?? 1);
      const value = horizontal ? ((effect.start?.x ?? 0) < (effect.end?.x ?? 1) ? 'h' : 'hr') : dir;
      const setDir = v => edit(e => {
        const map = { '0→100': [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }], '100→0': [{ x: 0.5, y: 1 }, { x: 0.5, y: 0 }], h: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], hr: [{ x: 1, y: 0.5 }, { x: 0, y: 0.5 }] };
        [e[i].start, e[i].end] = map[v] || map['0→100'];
      }, 'Change Blur Direction');
      return h('div', {},
        row(
          propSelect({ className: 'effect-pblur-mode', label: 'Progressive blur applies to', value: effect.mode || 'layer', options: [{ value: 'background', label: 'Background' }, { value: 'layer', label: 'Layer' }], onChange: v => edit(e => { e[i].mode = v; }, 'Change Blur Mode') }),
          propSelect({ className: 'effect-pblur-direction', label: 'Progressive blur direction', value, options: Object.entries(DIRS).map(([k, label]) => ({ value: k, label })), onChange: setDir })),
        row(
          labeledInput({ label: 'From', ariaLabel: 'Progressive blur start radius', className: 'effect-pblur-start', value: effect.startRadius ?? 0, onCommit: v => edit(e => { e[i].startRadius = Math.max(0, num(ctrl, v, 0)); }, 'Change Blur Start') }),
          labeledInput({ label: 'To', ariaLabel: 'Progressive blur end radius', className: 'effect-pblur-end', value: effect.endRadius ?? 16, onCommit: v => edit(e => { e[i].endRadius = Math.max(0, num(ctrl, v, 16)); }, 'Change Blur End') })));
    }
  });

  // ---------------------------------------------------------------- text on a path
  registerInspectorSection('after-typography', 'text-on-path', ({ ctrl, node }) => {
    if (node?.type !== 'text') return null;
    const p = node.text?.path || null;
    const set = (patch, label) => ctrl.update({ text: { path: patch === null ? null : { ...(p || {}), ...patch } } }, label);
    const source = p ? (p.sourceNodeId || (p.shape === 'line' ? '@line' : '@circle')) : '';
    return section('Text on path', { label: 'Text on path', dataSection: 'text-on-path' },
      row(propSelect({ id: 'propTextPathSource', label: 'Text follows', prefix: 'Path', value: source,
        options: [{ value: '', label: 'None (normal text)' }, { value: '@circle', label: 'Circle (this box)' }, ...layerOptions(ctrl, node, '').slice(1).map(o => ({ ...o, label: `Layer: ${o.label}` }))],
        onChange: v => set(v === '' ? null : v.startsWith('@') ? { shape: v.slice(1), sourceNodeId: null } : { sourceNodeId: v, shape: null }, 'Set Text Path') })),
      p ? row(
        labeledInput({ label: 'Start', ariaLabel: 'Start offset along the path (%)', id: 'propTextPathOffset', value: pctIn(p.startOffset ?? 0), onCommit: v => set({ startOffset: pctOut(ctrl, v) }, 'Change Text Path Offset') }),
        labeledInput({ label: 'Shift', ariaLabel: 'Baseline shift from the path (px)', id: 'propTextPathShift', value: p.baselineShift ?? 0, onCommit: v => set({ baselineShift: num(ctrl, v, 0) }, 'Change Text Path Shift') })) : null,
      p ? row(
        propSelect({ id: 'propTextPathAlign', label: 'Alignment along the path', value: p.align || 'start', options: [{ value: 'start', label: 'Start' }, { value: 'center', label: 'Center' }, { value: 'end', label: 'End' }], onChange: v => set({ align: v }, 'Align Text on Path') }),
        propSelect({ id: 'propTextPathSide', label: 'Side of the path', value: p.side || 'above', options: [{ value: 'above', label: 'Outside / above' }, { value: 'below', label: 'Inside / below' }], onChange: v => set({ side: v }, 'Flip Text on Path') })) : null);
  });
}

// ---------------------------------------------------------------- specs

let specRegistered = false;

/** Inspector editor for a selected Spec: Markdown text, status and linked frames. */
export function registerSpecEditor() {
  if (specRegistered) return;
  specRegistered = true;
  registerInspectorSection('after-layout', 'spec-editor', ({ ctrl, node }) => {
    if (node?.type !== 'spec' || !node.spec) return null;
    const spec = node.spec;
    const area = h('textarea', {
      id: 'propSpecMarkdown', class: 'df-insp-textarea df-mono', rows: 14, spellcheck: 'true', 'aria-label': 'Spec Markdown',
      'data-ikey': 'propSpecMarkdown', 'data-original': spec.markdown,
      onChange: e => { if (e.target.value !== spec.markdown) ctrl.updateSpec({ markdown: e.target.value }); }
    });
    area.value = spec.markdown;
    const linked = new Set(spec.linkedIds || []);
    const frames = ctrl.specLinkCandidates?.(node.id) || [];
    return section('Spec', { label: 'Spec', dataSection: 'spec' },
      row(propSelect({ id: 'propSpecStatus', label: 'Spec status', prefix: 'Status', value: spec.status || 'draft', options: [{ value: 'draft', label: 'Draft' }, { value: 'review', label: 'In review' }, { value: 'approved', label: 'Approved' }], onChange: v => ctrl.updateSpec({ status: v }) })),
      area,
      hint('Markdown: # headings, - bullets, 1. lists, [] to-dos, > quotes, ``` code. Agents read this through MCP (get_specs, get_design_context).'),
      frames.length ? h('div', { class: 'df-insp-col', role: 'group', 'aria-label': 'Frames this spec describes' },
        h('small', { class: 'df-insp-hint' }, 'Describes'),
        ...frames.slice(0, 40).map(f => checkbox(f.name, { id: `propSpecLink-${f.id}`, checked: linked.has(f.id), onChange: v => { const next = new Set(linked); if (v) next.add(f.id); else next.delete(f.id); ctrl.linkSpecTo([...next]); } }))) : null);
  });
}
