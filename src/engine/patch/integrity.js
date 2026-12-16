// @ts-check
/**
 * Structural checks for a document: layer tree, token references and
 * prototype links. The patch service compares the problems before and
 * after a patch and rejects the patch only for problems it introduced, so
 * an old broken link in a file never blocks an agent.
 */

/** Problems as stable strings ("kind|page|node|detail"), so before/after can be compared. */
export function documentProblems(doc) {
  const problems = new Set();
  const tokenIds = new Set((doc.tokens || []).flatMap(g => (g.tokens || []).map(t => t.id)));
  const allNodeIds = new Set((doc.pages || []).flatMap(p => Object.keys(p.nodes || {})));

  for (const page of doc.pages || []) {
    const nodes = page.nodes || {};
    const seen = new Map(); // child id -> how many lists hold it
    const hold = id => seen.set(id, (seen.get(id) || 0) + 1);

    for (const id of page.rootIds || []) {
      hold(id);
      if (!nodes[id]) problems.add(`missing-root|${page.id}|${id}`);
      else if (nodes[id].parentId && nodes[nodes[id].parentId]) problems.add(`root-has-parent|${page.id}|${id}`);
    }
    for (const [id, node] of Object.entries(nodes)) {
      if (node.id !== id) problems.add(`id-mismatch|${page.id}|${id}`);
      const t = node.transform;
      if (!t || ['x', 'y', 'width', 'height'].some(k => typeof t[k] !== 'number' || !Number.isFinite(t[k]))) problems.add(`bad-transform|${page.id}|${id}`);
      for (const childId of node.childIds || []) {
        hold(childId);
        if (!nodes[childId]) problems.add(`missing-child|${page.id}|${id}|${childId}`);
        else if (nodes[childId].parentId !== id) problems.add(`wrong-parent|${page.id}|${childId}`);
      }
      if (node.parentId && !nodes[node.parentId]) problems.add(`missing-parent|${page.id}|${id}`);
      // Cycles: walking up must reach the top.
      let cursor = node;
      for (let steps = 0; cursor?.parentId; steps++) {
        if (steps > 10_000 || cursor.parentId === id) { problems.add(`cycle|${page.id}|${id}`); break; }
        cursor = nodes[cursor.parentId];
      }
      for (const f of [...(node.style?.fills || []), ...(node.style?.strokes || [])]) {
        if (f?.tokenId && !tokenIds.has(f.tokenId)) problems.add(`missing-token|${page.id}|${id}|${f.tokenId}`);
      }
      if (node.text?.colorTokenId && !tokenIds.has(node.text.colorTokenId)) problems.add(`missing-token|${page.id}|${id}|${node.text.colorTokenId}`);
      for (const ia of node.interactions || []) {
        const target = ia.targetId || ia.destinationFrameId || ia.overlayFrameId;
        if (target && !allNodeIds.has(target)) problems.add(`missing-link-target|${page.id}|${id}|${target}`);
      }
    }
    for (const [id, count] of seen) if (count > 1) problems.add(`listed-twice|${page.id}|${id}`);
    for (const [id, node] of Object.entries(nodes)) {
      if (!seen.has(id)) problems.add(`orphan|${page.id}|${id}`);
      else if (!node.parentId && !(page.rootIds || []).includes(id)) problems.add(`orphan|${page.id}|${id}`);
    }
  }
  return problems;
}

const MESSAGES = {
  'missing-root': 'a top-level layer is missing',
  'bad-transform': 'a layer has a position or size that is not a number',
  'root-has-parent': 'a top-level layer also has a parent',
  'id-mismatch': 'a layer id does not match its key',
  'missing-child': 'a layer lists a child that does not exist',
  'wrong-parent': 'a child points at the wrong parent',
  'missing-parent': 'a layer points at a parent that does not exist',
  cycle: 'a layer is inside itself',
  'missing-token': 'a layer uses a design token that does not exist',
  'missing-link-target': 'a prototype link points at a layer that does not exist',
  'listed-twice': 'a layer is listed in two places',
  orphan: 'a layer is not attached to the page'
};

/** Problems in `after` that were not in `before`, as readable sentences. */
export function newProblems(before, after) {
  return [...after].filter(p => !before.has(p)).map(p => {
    const [kind, pageId, nodeId, detail] = p.split('|');
    return { kind, pageId, nodeId, detail, message: `${MESSAGES[kind] || kind} (${nodeId}${detail ? ` → ${detail}` : ''})` };
  });
}
