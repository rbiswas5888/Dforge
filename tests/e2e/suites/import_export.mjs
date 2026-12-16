/** Importing SVG and Adobe XD files, exporting SVG and PDF. */
import { createStoredZip } from '../../../src/engine/exporters.js';
import { MOD } from './editing.mjs';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><g transform="translate(20,10)"><rect x="10" y="10" width="50" height="40" fill="#ff0000"/><circle cx="120" cy="50" r="30" fill="#00ff00"/></g><path d="M10 80 L60 95 L10 95 Z" fill="#0000ff"/><text x="80" y="20" fill="#000" font-size="16">Hi &amp; bye</text></svg>';

async function xdArchive() {
  const rgb = (r, g, b) => ({ mode: 'RGB', value: { r, g, b } });
  const zip = await createStoredZip({
    mimetype: 'application/vnd.adobe.sparkler.project+dcxucf',
    manifest: JSON.stringify({ name: 'XD sample', children: [{ name: 'artwork', children: [{ path: 'artboard-a1', name: 'Phone', 'uxdesign#bounds': { x: 0, y: 0, width: 375, height: 812 } }] }] }),
    'artwork/artboard-a1/graphics/graphicContent.agc': JSON.stringify({
      children: [{ type: 'artboard', artboard: { ref: 'artboard-a1', children: [
        { type: 'shape', name: 'Card', transform: { tx: 20, ty: 100 }, style: { fill: { type: 'solid', color: rgb(37, 99, 235) } }, shape: { type: 'rect', width: 335, height: 120 } },
        { type: 'text', name: 'Title', transform: { tx: 24, ty: 60 }, style: { font: { family: 'Inter', size: 24 } }, text: { rawText: 'From XD' } }
      ] } }]
    })
  });
  return Buffer.from(await zip.arrayBuffer());
}

export default async function importExport(ctx, test) {
  const { page: p, state } = ctx;

  const importFile = async (file) => {
    await p.evaluate(() => window.designForge.runMenuCommand('menuImportDesign'));
    await p.waitForTimeout(300);
    await p.setInputFiles('#externalDesignFileInput', file);
    await p.waitForSelector('#btnCommitImport', { timeout: 8000 });
    await p.click('#btnCommitImport');
    await p.waitForTimeout(800);
  };

  await test('SVG import adds to the current page and one undo removes it', async () => {
    const before = await state();
    await importFile({ name: 'shapes.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) });
    const after = await state();
    const added = Object.values(after.nodes).filter(n => !before.nodes[n.id]);
    const kept = Object.keys(before.nodes).every(id => after.nodes[id]);
    const text = added.find(n => n.type === 'text')?.text?.content;
    const vector = added.some(n => n.type === 'vector');
    await p.keyboard.press('Escape'); await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300);
    const undone = await state();
    const gone = added.every(n => !undone.nodes[n.id]);
    return { ok: kept && added.length >= 4 && text === 'Hi & bye' && vector && gone, note: `${added.length} layers, text "${text}"` };
  });

  await test('Adobe XD (.xd) import brings in artboards, shapes and text', async () => {
    const pagesBefore = await p.evaluate(() => window.designForge.doc.pages.length);
    await importFile({ name: 'sample.xd', mimeType: 'application/octet-stream', buffer: await xdArchive() });
    const r = await p.evaluate(() => {
      const nodes = window.designForge.doc.pages.flatMap(pg => Object.values(pg.nodes));
      return { phone: nodes.some(n => n.name === 'Phone' && n.transform.width === 375), card: nodes.find(n => n.name === 'Card')?.style.fills[0].color, title: nodes.some(n => n.name === 'Title' && n.text?.content === 'From XD') ? 'From XD' : 'missing', pages: window.designForge.doc.pages.length };
    });
    return { ok: r.phone && r.card === '#2563EB' && r.title === 'From XD', note: `${JSON.stringify(r)} (pages before ${pagesBefore})` };
  });

  await test('SVG export downloads the selection', async () => {
    await ctx.select('F');
    const [download] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.designForge.exportSelectedAsSvg())]);
    const text = (await streamToBuffer(await download.createReadStream())).toString();
    return { ok: text.startsWith('<svg') && text.includes('Hello') && text.includes('#2563eb'), note: `${text.length} bytes` };
  });

  await test('PDF export has selectable text over the picture', async () => {
    await ctx.select('F');
    const [download] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.designForge.exportSelectedAsRaster('pdf'))]);
    const pdf = (await streamToBuffer(await download.createReadStream())).toString('latin1');
    return { ok: pdf.startsWith('%PDF') && pdf.includes('/DCTDecode') && pdf.includes('BT 3 Tr') && pdf.includes('(Hello) Tj') && pdf.includes('/BaseFont /Helvetica'), note: `${pdf.length} bytes` };
  });
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}
