/**
 * Vector paths: parse SVG path data into absolute segments, draw them on a
 * canvas, measure them, and write them back out.
 *
 * Segments use absolute coordinates in the node's own path space, which maps
 * onto the node box through `node.vectorViewBox` ({ x, y, width, height }).
 *   { cmd: 'M', x, y }          move
 *   { cmd: 'L', x, y }          line
 *   { cmd: 'C', x1, y1, x2, y2, x, y }   cubic bezier
 *   { cmd: 'Z' }                close
 * Quadratics and arcs are converted to cubics, so drawing code only handles
 * four commands.
 */

const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

export function parsePath(d) {
  const out = [];
  if (typeof d !== 'string') return out;
  const tokens = d.match(/[a-df-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  let i = 0, cmd = '', x = 0, y = 0, startX = 0, startY = 0;
  let lastCtrl = null; // reflection point for S/T
  const num = () => Number(tokens[i++]);
  const hasNum = () => i < tokens.length && !/^[a-z]$/i.test(tokens[i]);

  while (i < tokens.length) {
    if (/^[a-z]$/i.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;

    if (C === 'Z') {
      out.push({ cmd: 'Z' });
      x = startX; y = startY; lastCtrl = null;
      continue;
    }
    if (!hasNum()) { i++; continue; }

    if (C === 'M') {
      x = ox + num(); y = oy + num();
      startX = x; startY = y;
      out.push({ cmd: 'M', x, y });
      cmd = rel ? 'l' : 'L'; // extra pairs are implicit lines
      lastCtrl = null;
    } else if (C === 'L') {
      x = ox + num(); y = oy + num();
      out.push({ cmd: 'L', x, y }); lastCtrl = null;
    } else if (C === 'H') {
      x = ox + num(); out.push({ cmd: 'L', x, y }); lastCtrl = null;
    } else if (C === 'V') {
      y = (rel ? y : 0) + num(); out.push({ cmd: 'L', x, y }); lastCtrl = null;
    } else if (C === 'C') {
      const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num();
      x = ox + num(); y = oy + num();
      out.push({ cmd: 'C', x1, y1, x2, y2, x, y }); lastCtrl = { x: x2, y: y2, kind: 'C' };
    } else if (C === 'S') {
      const x1 = lastCtrl?.kind === 'C' ? 2 * x - lastCtrl.x : x;
      const y1 = lastCtrl?.kind === 'C' ? 2 * y - lastCtrl.y : y;
      const x2 = ox + num(), y2 = oy + num();
      x = ox + num(); y = oy + num();
      out.push({ cmd: 'C', x1, y1, x2, y2, x, y }); lastCtrl = { x: x2, y: y2, kind: 'C' };
    } else if (C === 'Q' || C === 'T') {
      let qx, qy;
      if (C === 'Q') { qx = ox + num(); qy = oy + num(); }
      else { qx = lastCtrl?.kind === 'Q' ? 2 * x - lastCtrl.x : x; qy = lastCtrl?.kind === 'Q' ? 2 * y - lastCtrl.y : y; }
      const ex = ox + num(), ey = oy + num();
      out.push({ cmd: 'C', x1: x + (2 / 3) * (qx - x), y1: y + (2 / 3) * (qy - y), x2: ex + (2 / 3) * (qx - ex), y2: ey + (2 / 3) * (qy - ey), x: ex, y: ey });
      x = ex; y = ey; lastCtrl = { x: qx, y: qy, kind: 'Q' };
    } else if (C === 'A') {
      const rx = num(), ry = num(), rot = num(), large = num(), sweep = num();
      const ex = ox + num(), ey = oy + num();
      out.push(...arcToCubics(x, y, rx, ry, rot, large, sweep, ex, ey));
      x = ex; y = ey; lastCtrl = null;
    } else {
      i++;
    }
  }
  return out;
}

// SVG arc (endpoint form) to cubic beziers, per the SVG implementation notes.
function arcToCubics(x1, y1, rx, ry, angle, large, sweep, x2, y2) {
  if (!rx || !ry) return [{ cmd: 'L', x: x2, y: y2 }];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (angle * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const coef = sign * Math.sqrt(Math.max(0, num / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
  const cxp = (coef * rx * y1p) / ry, cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const parts = Math.ceil(Math.abs(delta) / (Math.PI / 2));
  const step = delta / parts, k = (4 / 3) * Math.tan(step / 4);
  const point = t => ({
    x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin,
    y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos
  });
  const deriv = t => ({
    x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin,
    y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos
  });
  const out = [];
  for (let p = 0; p < parts; p++) {
    const t1 = theta1 + p * step, t2 = t1 + step;
    const a = point(t1), b = point(t2), da = deriv(t1), db = deriv(t2);
    out.push({ cmd: 'C', x1: a.x + k * da.x, y1: a.y + k * da.y, x2: b.x - k * db.x, y2: b.y - k * db.y, x: b.x, y: b.y });
  }
  return out;
}

export function serializePath(segments) {
  const r = n => Math.round(n * 100) / 100;
  return segments.map(s => {
    if (s.cmd === 'Z') return 'Z';
    if (s.cmd === 'C') return `C${r(s.x1)} ${r(s.y1)} ${r(s.x2)} ${r(s.y2)} ${r(s.x)} ${r(s.y)}`;
    return `${s.cmd}${r(s.x)} ${r(s.y)}`;
  }).join(' ');
}

/** Bounding box of all anchor and control points. */
export function pathBounds(segments) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  for (const s of segments) {
    if (s.cmd === 'Z') continue;
    if (s.cmd === 'C') { add(s.x1, s.y1); add(s.x2, s.y2); }
    add(s.x, s.y);
  }
  if (minX === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function mapSegments(segments, fn) {
  return segments.map(s => {
    if (s.cmd === 'Z') return { cmd: 'Z' };
    const p = fn(s.x, s.y);
    if (s.cmd !== 'C') return { cmd: s.cmd, x: p.x, y: p.y };
    const a = fn(s.x1, s.y1), b = fn(s.x2, s.y2);
    return { cmd: 'C', x1: a.x, y1: a.y, x2: b.x, y2: b.y, x: p.x, y: p.y };
  });
}

/** The vector's segments in canvas coordinates for a given node box. */
export function nodePathSegments(node, box) {
  const segs = (node.vectorPaths || (node.vectorData ? [{ d: node.vectorData }] : []))
    .flatMap(p => parsePath(p.d));
  const vb = node.vectorViewBox || pathBounds(segs);
  const sx = vb.width ? box.width / vb.width : 1;
  const sy = vb.height ? box.height / vb.height : 1;
  return mapSegments(segs, (x, y) => ({ x: box.x + (x - vb.x) * sx, y: box.y + (y - vb.y) * sy }));
}

export function tracePath(ctx, segments) {
  for (const s of segments) {
    if (s.cmd === 'M') ctx.moveTo(s.x, s.y);
    else if (s.cmd === 'L') ctx.lineTo(s.x, s.y);
    else if (s.cmd === 'C') ctx.bezierCurveTo(s.x1, s.y1, s.x2, s.y2, s.x, s.y);
    else if (s.cmd === 'Z') ctx.closePath();
  }
}

export function isVectorNode(node) {
  return Boolean(node && (node.type === 'vector' || node.vectorPaths || node.vectorData));
}

/**
 * Builds a vector node's geometry from canvas-space segments: the box is the
 * path's bounds and the path is stored relative to it.
 */
export function vectorGeometry(segments) {
  const b = pathBounds(segments);
  const width = Math.max(1, b.width), height = Math.max(1, b.height);
  const local = mapSegments(segments, (x, y) => ({ x: x - b.x, y: y - b.y }));
  return {
    box: { x: b.x, y: b.y, width, height },
    vectorPaths: [{ d: serializePath(local) }],
    vectorViewBox: { x: 0, y: 0, width, height }
  };
}

/** Anchor points (with their segment index) for point editing. */
export function anchorPoints(segments) {
  return segments
    .map((s, index) => (s.cmd === 'Z' ? null : { index, x: s.x, y: s.y }))
    .filter(Boolean);
}

/** Removes points closer than `tolerance` (freehand pencil input). */
export function simplifyPoints(points, tolerance = 2) {
  if (points.length < 3) return points;
  const out = [points[0]];
  for (const p of points.slice(1)) {
    const last = out[out.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= tolerance) out.push(p);
  }
  if (out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1]);
  return out;
}

/** Smooth curve through points (Catmull-Rom converted to cubic beziers). */
export function smoothSegments(points) {
  if (points.length < 2) return [];
  const segs = [{ cmd: 'M', x: points[0].x, y: points[0].y }];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i], p1 = points[i], p2 = points[i + 1], p3 = points[i + 2] || p2;
    segs.push({
      cmd: 'C',
      x1: p1.x + (p2.x - p0.x) / 6, y1: p1.y + (p2.y - p0.y) / 6,
      x2: p2.x - (p3.x - p1.x) / 6, y2: p2.y - (p3.y - p1.y) / 6,
      x: p2.x, y: p2.y
    });
  }
  return segs;
}

export { NUMBER as PATH_NUMBER };
