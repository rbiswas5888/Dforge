/**
 * Agents over MCP change the file that is open in the editor, live:
 * an MCP client (the official SDK, as Claude Code or Cursor would use)
 * connects to the running server, edits the open project, and the canvas
 * and layers panel update without a reload.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export default async function agents(ctx, test) {
  const { page: p, url } = ctx;
  const parse = r => JSON.parse(r.content[0].text);
  const client = new Client({ name: 'e2e-agent', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/api/mcp`)));
  const projectId = await p.evaluate(() => window.designForge.doc.id);

  // The editor gives the server its copy when it connects; wait for that.
  const metadata = async () => {
    for (let i = 0; i < 50; i++) {
      const r = await client.callTool({ name: 'get_document_metadata', arguments: { projectId } });
      if (!r.isError) return parse(r);
      await p.waitForTimeout(200);
    }
    throw new Error('the open project never reached the server');
  };

  await test('an agent over MCP adds a frame and it appears on the open canvas', async () => {
    const pageId = await p.evaluate(() => window.designForge.engine.getActivePage().id);
    // Like a real agent: if the open editor saved in between, re-read and try again.
    let r;
    for (let attempt = 0; attempt < 3; attempt++) {
      const meta = await metadata();
      r = parse(await client.callTool({ name: 'apply_design_patch', arguments: {
      projectId, baseVersion: meta.version, description: 'Agent card',
      operations: [
        { type: 'create_node', ref: '$card', nodeType: 'frame', pageId, name: 'Agent card', props: { transform: { x: 520, y: 420, width: 240, height: 140 }, style: { fills: [{ type: 'solid', color: '#7c3aed', opacity: 1 }] } } },
        { type: 'create_node', nodeType: 'text', parentId: '$card', name: 'Agent title', props: { transform: { x: 16, y: 16, width: 200, height: 24 }, text: { content: 'Made by an agent', fontSize: 16, color: '#ffffff' } } }
      ]
    } }));
      if (r.code !== 'STALE_VERSION') break;
    }
    if (r.status !== 'applied') return { ok: false, note: JSON.stringify(r).slice(0, 200) };
    await p.waitForFunction((id) => !!window.designForge.engine.getActivePage().nodes[id], r.created.$card, { timeout: 8000 });
    await p.waitForFunction(() => [...document.querySelectorAll('#layersTreeList *')].some(e => e.textContent.trim() === 'Agent card'), null, { timeout: 8000 });
    const pixel = await p.evaluate((id) => {
      const app = window.designForge;
      app.renderer.render();
      const node = app.engine.getActivePage().nodes[id];
      const s = app.renderer.canvasToScreen(node.transform.x + 120, node.transform.y + 110);
      const canvas = app.renderer.canvas;
      const rect = canvas.getBoundingClientRect();
      const dpr = canvas.width / rect.width;
      const d = canvas.getContext('2d').getImageData(Math.round((s.x - rect.left) * dpr), Math.round((s.y - rect.top) * dpr), 1, 1).data;
      return [d[0], d[1], d[2]];
    }, r.created.$card);
    const purple = pixel[0] > 100 && pixel[2] > 200 && pixel[1] < 90;
    return { ok: purple, note: `pixel ${pixel}` };
  });

  await test('the designer\'s undo keeps the agent\'s change; the agent can roll its own change back', async () => {
    const meta = await metadata();
    const pageId = await p.evaluate(() => window.designForge.engine.getActivePage().id);
    // The designer edits by hand, then the agent adds a layer.
    await p.evaluate(() => { const a = window.designForge; a.engine.updateNode('R', { name: 'Designer rect' }, 'Rename'); });
    await p.waitForTimeout(600); // the edit reaches the server
    const m2 = await metadata();
    const r = parse(await client.callTool({ name: 'create_node', arguments: { projectId, baseVersion: m2.version, nodeType: 'ellipse', pageId, name: 'Agent dot', props: { transform: { x: 700, y: 300, width: 40, height: 40 } } } }));
    if (r.status !== 'applied') return { ok: false, note: JSON.stringify(r).slice(0, 200) };
    const dotId = Object.values(r.created)[0] || r.affectedNodeIds[0];
    await p.waitForFunction((id) => !!window.designForge.engine.getActivePage().nodes[id], dotId, { timeout: 8000 });
    // Designer presses undo: their rename goes, the agent's dot stays.
    await p.evaluate(() => window.designForge.engine.undo());
    const afterUndo = await p.evaluate((id) => ({ name: window.designForge.engine.getNode('R').name, dot: !!window.designForge.engine.getNode(id) }), dotId);
    // The agent undoes its own change.
    const rb = parse(await client.callTool({ name: 'rollback_patch', arguments: { projectId, patchId: r.patchId } }));
    await p.waitForFunction((id) => !window.designForge.engine.getActivePage().nodes[id], dotId, { timeout: 8000 }).catch(() => {});
    const gone = await p.evaluate((id) => !window.designForge.engine.getNode(id), dotId);
    return { ok: meta.version > 0 && afterUndo.name === 'R' && afterUndo.dot && rb.status === 'rolled_back' && gone, note: JSON.stringify({ afterUndo, rb: rb.status || rb.code, gone }) };
  });

  await test('the designer reviews agent work in the Agents panel: keep, revert, reject with a reason, approve', async () => {
    let step = 'start';
    try { return await reviewFlow(s => { step = s; }); } catch (err) { return { ok: false, note: `${step}: ${err.message.split('\n')[0]}` }; }
  });

  async function reviewFlow(at) {
    const pageId = await p.evaluate(() => window.designForge.engine.getActivePage().id);
    const call = async (name, args) => parse(await client.callTool({ name, arguments: { projectId, ...args } }));
    const make = async (name, x) => {
      const m = await metadata();
      const r = await call('create_node', { baseVersion: m.version, nodeType: 'rectangle', pageId, name, props: { transform: { x, y: 520, width: 60, height: 40 } } });
      return { r, id: r.affectedNodeIds?.[0] };
    };
    const kept = await make('Keep me', 300);
    const reverted = await make('Revert me', 380);
    if (kept.r.review !== 'pending') return { ok: false, note: 'expected Assisted review: ' + JSON.stringify(kept.r).slice(0, 200) };
    const m = await metadata();
    const del1 = await call('delete_node', { baseVersion: m.version, nodeId: kept.id });
    const del2 = await call('delete_node', { baseVersion: m.version, nodeId: reverted.id, idempotencyKey: 'e2e-del-second' });
    if (del1.status !== 'proposed' || del2.status !== 'proposed') return { ok: false, note: 'deletes should wait: ' + JSON.stringify([del1.status, del2.status]) };
    await p.waitForFunction((id) => !!window.designForge.engine.getNode(id), reverted.id, { timeout: 8000 });

    at('open panel');
    await p.click('#btnAgentReview');
    await p.waitForSelector(`#agentReviewPanel [data-change="${kept.r.patchId}"]`, { timeout: 8000 });
    const badge = Number(await p.textContent('#agentReviewBadge'));
    // Outlines are drawn on the next animation frame after the canvas renders.
    await p.waitForSelector(`#agentHighlights .agent-highlight[data-node-id="${kept.id}"]`, { timeout: 3000 }).catch(() => {});
    const outlined = await p.locator(`#agentHighlights .agent-highlight[data-node-id="${kept.id}"]`).count();

    at('keep');
    // Keep one change, revert the other.
    await p.click(`#agentReviewPanel [data-change="${kept.r.patchId}"] [data-act="keep"]`);
    await p.waitForSelector(`#agentReviewPanel [data-change="${kept.r.patchId}"]`, { state: 'detached', timeout: 8000 });
    await p.click(`#agentReviewPanel [data-change="${reverted.r.patchId}"] [data-act="revert"]`);
    await p.waitForFunction((id) => !window.designForge.engine.getNode(id), reverted.id, { timeout: 8000 });

    at('reject');
    // The second delete no longer applies (its layer was reverted); reject it with a reason.
    // (Escape first: it once hid every later prompt dialog for good.) Escape
    // closes the panel, like any popover; open it again.
    await p.keyboard.press('Escape');
    await p.waitForSelector('#agentReviewPanel', { state: 'hidden', timeout: 3000 });
    await p.click('#btnAgentReview');
    await p.waitForSelector(`#agentReviewPanel [data-proposal="${del2.proposalId}"]`, { timeout: 8000 });
    await p.click(`#agentReviewPanel [data-proposal="${del2.proposalId}"] [data-act="reject"]`);
    await p.fill('#df-prompt-input', 'Keep the layout as is');
    await p.click('[data-testid="df-prompt-dialog"] button[type="submit"]');
    await p.waitForSelector(`#agentReviewPanel [data-proposal="${del2.proposalId}"]`, { state: 'detached', timeout: 8000 });
    at('approve');
    // Approve the first delete: the layer goes from the open canvas.
    await p.click(`#agentReviewPanel [data-proposal="${del1.proposalId}"] [data-act="approve"]`);
    await p.waitForFunction((id) => !window.designForge.engine.getNode(id), kept.id, { timeout: 8000 });

    const mine = (await call('get_proposals', {})).proposals;
    const rejected = mine.find(x => x.proposalId === del2.proposalId);
    const approved = mine.find(x => x.proposalId === del1.proposalId);

    at('suggest mode');
    // Suggest mode from the panel: the next agent change waits.
    await p.click('#agentReviewPanel [data-act="mode"][data-mode="suggest"]');
    await p.waitForSelector('#agentReviewPanel [data-mode="suggest"].active', { timeout: 8000 });
    const later = await make('Suggested', 460);
    await p.click('#agentReviewPanel [data-act="mode"][data-mode="assisted"]');
    await p.waitForSelector('#agentReviewPanel [data-mode="assisted"].active', { timeout: 8000 });
    await p.click('#btnAgentReview');

    const ok = badge >= 4 && outlined === 1 && rejected?.decision?.reason === 'Keep the layout as is' && approved?.status === 'approved' && later.r.status === 'proposed';
    return { ok, note: JSON.stringify({ badge, outlined, rejected: rejected?.decision, approved: approved?.status, later: later.r.status }) };
  }

  await test('the Agents panel says how to turn on remote connections when they are off', async () => {
    await p.click('#btnAgentReview');
    await p.waitForFunction(() => /Remote connections are off/.test(document.querySelector('#agentReviewPanel [data-part="connections"]')?.textContent || ''), null, { timeout: 8000 });
    const text = await p.textContent('#agentReviewPanel [data-part="connections"]');
    await p.click('#btnAgentReview');
    return { ok: /DF_REMOTE_MCP/.test(text), note: text.trim().slice(0, 120) };
  });

  await client.close();
}
