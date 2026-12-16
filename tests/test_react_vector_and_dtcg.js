/**
 * React → vector import (static renderToStaticMarkup equivalent), SVG → JSX
 * export, and W3C DTCG 2025.10 token interchange.
 */
import assert from 'node:assert/strict';
import { serializeReactSvg, reactSvgToCir, isReactSvgComponent, svgToJsx, svgToReactComponent, jsxAttrToSvg, svgAttrToJsx } from '../src/engine/importer/react_svg.js';
import { ImportManager } from '../src/engine/importer/import_manager.js';
import { flattenDtcg, resolveDtcg, validateDtcg, evaluateMath, importDtcgTree, exportRegistryToDtcg, parseDimension } from '../src/engine/design_system/dtcg.js';
import { DesignSystemRegistry } from '../src/engine/design_system/registry.js';
import { createDesignFileDocument } from '../src/engine/document.js';

const BADGE = `
import type { SVGProps } from "react";

interface BadgeIconProps extends SVGProps<SVGSVGElement> {
  size?: number;
  primaryColor?: string;
}

export function BadgeIcon({
  size = 24,
  primaryColor = "#3B82F6",
  ...props
}: BadgeIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      {...props}
    >
      <circle cx="12" cy="12" r="10" fill={primaryColor} />
      <path
        d="M8.5 12.5L11 15L16 9.5"
        stroke="#FFFFFF"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}`;

console.log('1. React SVG component serializes statically (no code executed)...');
{
  assert.ok(isReactSvgComponent(BADGE));
  const { svg, name, warnings } = serializeReactSvg(BADGE);
  assert.equal(name, 'BadgeIcon');
  assert.match(svg, /^<svg [^>]*viewBox="0 0 24 24"/);
  assert.match(svg, /width="24"/);
  assert.match(svg, /fill="#3B82F6"/, 'prop default resolved');
  assert.match(svg, /stroke-width="2"/, 'camelCase → kebab-case');
  assert.match(svg, /stroke-linecap="round"/);
  assert.doesNotMatch(svg, /strokeWidth|\{|props/);
  assert.equal(warnings.length, 0, warnings.join('; '));
  const big = serializeReactSvg(BADGE, { props: { size: 48, primaryColor: '#EF4444' } });
  assert.match(big.svg, /width="48"/);
  assert.match(big.svg, /fill="#EF4444"/);
}

console.log('2. currentColor is resolved to an explicit colour; missing viewBox is added...');
{
  const src = `export const Dot = ({ size = 16 }) => (<svg width={size} height={size} fill="currentColor"><rect x="0" y="0" width="16" height="16" rx={4} /></svg>);`;
  const { svg, warnings } = serializeReactSvg(src, { currentColor: '#10B981' });
  assert.match(svg, /fill="#10B981"/);
  assert.match(svg, /viewBox="0 0 16 16"/);
  assert.ok(warnings.some(w => /viewBox/.test(w)));
}

console.log('3. React SVG → CIR yields editable vector layers...');
{
  const { cir } = reactSvgToCir(BADGE);
  const page = cir.pages[0];
  const nodes = Object.values(page.nodes);
  assert.ok(nodes.length >= 2, 'circle + path imported');
  assert.ok(nodes.some(n => n.vectorData || n.type === 'vector' || n.type === 'ellipse'), 'has vector geometry');
}

console.log('4. Import pipeline turns a .tsx icon into vectors, not a React UI mock...');
{
  const result = await new ImportManager().processImport(BADGE, { fileName: 'BadgeIcon.tsx' });
  assert.ok(result.success);
  const all = result.document.pages.flatMap(p => Object.values(p.nodes));
  assert.ok(all.some(n => n.vectorData || n.type === 'ellipse' || n.type === 'vector'));
}

console.log('5. SVG → JSX follows the attribute conversion table...');
{
  assert.equal(jsxAttrToSvg('strokeWidth'), 'stroke-width');
  assert.equal(jsxAttrToSvg('className'), 'class');
  assert.equal(jsxAttrToSvg('viewBox'), 'viewBox');
  assert.equal(jsxAttrToSvg('onClick'), null);
  assert.equal(svgAttrToJsx('fill-rule'), 'fillRule');
  assert.equal(svgAttrToJsx('clip-path'), 'clipPath');
  assert.equal(svgAttrToJsx('stop-color'), 'stopColor');
  assert.equal(svgAttrToJsx('class'), 'className');
  const jsx = svgToJsx('<svg viewBox="0 0 24 24" class="i"><path fill-rule="evenodd" stroke-linecap="round" style="opacity: 0.5; stroke-width: 2px" fill="#111827" d="M0 0"/></svg>', { currentColorFor: ['#111827'] });
  assert.match(jsx, /className="i"/);
  assert.match(jsx, /fillRule="evenodd"/);
  assert.match(jsx, /strokeLinecap="round"/);
  assert.match(jsx, /style=\{\{ opacity: 0\.5, strokeWidth: "2px" \}\}/);
  assert.match(jsx, /fill="currentColor"/);
  const comp = svgToReactComponent('<svg width="24" height="24" viewBox="0 0 24 24"><path d="M0 0"/></svg>', { name: 'check icon' });
  assert.match(comp, /export function CheckIcon\(\{ size = 24, \.\.\.props \}: CheckIconProps\)/);
  assert.match(comp, /SVGProps<SVGSVGElement>/);
  assert.match(comp, /viewBox="0 0 24 24"/);
  assert.match(comp, /width=\{size\}/);
}

console.log('6. DTCG 2025.10: aliases, math, percentages, AUTO, composites all resolve...');
{
  // The 11-token fixture that only passes 6/11 as Figma Variables.
  const tree = {
    color: { $type: 'color', brand: { $value: '#2563EB' }, action: { $value: '{color.brand}' } },
    spacing: { $type: 'dimension', base: { $value: { value: 8, unit: 'px' } }, lg: { $value: '{spacing.base} * 2' }, xl: { $value: '({spacing.base} + 8px) * 2' } },
    opacity: { muted: { $type: 'number', $value: 0.6 } },
    type: {
      tracking: { $type: 'dimension', $value: '-2%' },
      heading: { $type: 'typography', $value: { fontFamily: 'Inter', fontSize: { value: 32, unit: 'px' }, fontWeight: 700, letterSpacing: '-2%', lineHeight: 'AUTO' } }
    },
    gradient: { hero: { $type: 'gradient', $value: [{ color: '#2563EB', position: 0 }, { color: '#9333EA', position: 1 }] } },
    shadow: { card: { $type: 'shadow', $value: [{ color: '#0000001A', offsetX: '0px', offsetY: '4px', blur: '12px', spread: '0px' }, { color: '#0000000D', offsetX: '0px', offsetY: '1px', blur: '2px', spread: '0px' }] } },
    motion: { fast: { $type: 'duration', $value: { value: 150, unit: 'ms' } } }
  };
  const flat = flattenDtcg(tree);
  assert.equal(flat.size, 11);
  assert.equal(flat.get('color.action').type, 'color', 'group $type inherited');
  const resolved = resolveDtcg(flat);
  assert.equal(resolved.get('color.action').resolved, '#2563EB');
  assert.equal(resolved.get('color.action').aliasOf, 'color.brand');
  assert.equal(resolved.get('spacing.lg').resolved, '16px');
  assert.equal(resolved.get('spacing.xl').resolved, '32px');
  const check = validateDtcg(tree);
  assert.ok(check.valid, check.errors.join('; '));
  assert.equal(check.tokens.filter(t => !t.error).length, 11, 'all 11 pass (vs 6/11 in Figma Variables)');
  const imported = importDtcgTree(tree);
  assert.equal(imported.tokens.length + imported.styles.length, 11);
  assert.equal(imported.styles.length, 3, 'typography, gradient, shadow become styles');
  assert.equal(imported.tokens.find(t => t.path === 'type.tracking').value, '-2%');
}

console.log('7. Math is parsed, not eval()ed; cycles are reported...');
{
  assert.deepEqual(evaluateMath('(16px + 4px) / 2'), { value: 10, unit: 'px' });
  assert.throws(() => evaluateMath('2 * process.exit()'));
  assert.throws(() => evaluateMath('4px + 2rem'), /Cannot combine/);
  const bad = validateDtcg({ a: { $type: 'color', $value: '{b}' }, b: { $type: 'color', $value: '{a}' } });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some(e => /Circular/.test(e)));
  assert.deepEqual(parseDimension('1.5rem'), { value: 1.5, unit: 'rem' });
}

console.log('8. Registry round-trips DTCG: aliases stay linked, composites become styles...');
{
  const doc = createDesignFileDocument('DTCG');
  const reg = new DesignSystemRegistry(doc, null, null);
  reg.importFromDTCG({
    color: { $type: 'color', brand: { $value: '#2563EB' }, action: { $value: '{color.brand}', $extensions: { 'com.designforge': { modes: { light: '#2563EB', dark: '#60A5FA' } } } } },
    type: { body: { $type: 'typography', $value: { fontFamily: 'Inter', fontSize: '16px', fontWeight: 400, letterSpacing: '0px', lineHeight: 1.5 } } }
  });
  const action = reg.findTokenByName('color.action');
  const brand = reg.findTokenByName('color.brand');
  assert.ok(action && brand);
  assert.equal(action.refId, brand.id, 'alias kept as a live reference');
  assert.deepEqual(action.valuesByMode, { light: '#2563EB', dark: '#60A5FA' });
  assert.ok(reg.getAllStyles().some(s => s.name === 'type.body' && s.properties.fontSize === 16));
  assert.equal(reg.lastDtcgImport.failed, 0);
  const out = exportRegistryToDtcg(reg);
  assert.match(out.$schema, /2025\.10/);
  assert.equal(out.color.action.$value, '{color.brand}');
  assert.equal(out.color.brand.$type, 'color');
  assert.equal(out.styles.type.body.$type, 'typography');
}

console.log('All React-vector and DTCG tests passed.');
