// Hand-drawn look for the Zeichen-Modus (since 1.6.0).
// Pure functions without access to the page: they return SVG path data. The app puts that data into the
// page, and the PNG export draws the very same data with Path2D. The algorithms follow rough.js by Preet
// Shihn (MIT licence), which Excalidraw uses as well: lines get small random bends and are drawn twice,
// fills are hatched by hand. The randomness is seeded per item, so an item looks the same on every device
// and after every reload.

const f = v => Math.round(v * 100) / 100;

/** A number from a text (FNV-1a), to seed the randomness of one item. */
export function seedOf(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) { // mulberry32: small, fast and good enough for wobbly lines
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// roughness: 0 clean, 1 sketchy, 2 very sketchy. preserve: corners stay where they are.
const opts = (seed, roughness, more) => Object.assign(
  { rnd: rng(seed), roughness, maxOff: 2, bowing: 1, preserve: roughness < 2, multi: true, fitting: 0.95, steps: 9 }, more);
const off = (min, max, o, gain = 1) => o.roughness * gain * (o.rnd() * (max - min) + min);
const offOpt = (x, o, gain = 1) => off(-x, x, o, gain);

/** Less wobble for small things, or they look scribbled (as in Excalidraw). */
function adjust(rough, w, h, linear) {
  const mx = Math.max(w, h), mn = Math.min(w, h);
  if ((mn >= 20 && mx >= 50) || (linear && mx >= 50)) return rough;
  return Math.min(rough / (mx < 10 ? 3 : 2), 2.5);
}

/* ---- primitives: they add path operations ['M' | 'L' | 'C', ...numbers] to ops ---- */
function line(ops, x1, y1, x2, y2, o, overlay) {
  const lenSq = (x1 - x2) ** 2 + (y1 - y2) ** 2, len = Math.sqrt(lenSq);
  const gain = len < 200 ? 1 : len > 500 ? 0.4 : -0.0016668 * len + 1.233334;
  let offset = o.maxOff;
  if (offset * offset * 100 > lenSq) offset = len / 10;
  const diverge = 0.2 + o.rnd() * 0.2;
  const mdx = offOpt(o.bowing * o.maxOff * (y2 - y1) / 200, o, gain);
  const mdy = offOpt(o.bowing * o.maxOff * (x1 - x2) / 200, o, gain);
  const r = () => offOpt(overlay ? offset / 2 : offset, o, gain), p = o.preserve;
  ops.push(['M', x1 + (p ? 0 : r()), y1 + (p ? 0 : r())]);
  ops.push(['C', mdx + x1 + (x2 - x1) * diverge + r(), mdy + y1 + (y2 - y1) * diverge + r(),
    mdx + x1 + 2 * (x2 - x1) * diverge + r(), mdy + y1 + 2 * (y2 - y1) * diverge + r(),
    x2 + (p ? 0 : r()), y2 + (p ? 0 : r())]);
}
function dline(ops, x1, y1, x2, y2, o) { // the typical double stroke
  line(ops, x1, y1, x2, y2, o, false);
  if (o.multi && o.roughness) line(ops, x1, y1, x2, y2, o, true);
}
/** A smooth curve through pts; the first and the last point only steer it. */
function curve(ops, pts, o) {
  const n = pts.length;
  if (n > 3) {
    ops.push(['M', pts[1][0], pts[1][1]]);
    for (let i = 1; i + 2 < n; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1], d = pts[i + 2];
      ops.push(['C', b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] + (b[0] - d[0]) / 6, c[1] + (b[1] - d[1]) / 6, c[0], c[1]]);
    }
  } else if (n === 3) ops.push(['M', pts[1][0], pts[1][1]], ['C', pts[1][0], pts[1][1], pts[2][0], pts[2][1], pts[2][0], pts[2][1]]);
  else if (n === 2) line(ops, pts[0][0], pts[0][1], pts[1][0], pts[1][1], o, true);
}
function curveOffset(ops, points, offset, o) {
  const j = p => [p[0] + offOpt(offset, o), p[1] + offOpt(offset, o)];
  const ps = [j(points[0]), j(points[0])];
  for (let i = 1; i < points.length; i++) { ps.push(j(points[i])); if (i === points.length - 1) ps.push(j(points[i])); }
  curve(ops, ps, o);
}
function bezier(ops, x0, y0, x1, y1, x2, y2, x, y, o) {
  const ros = [o.maxOff, o.maxOff + 0.3], p = o.preserve;
  for (let i = 0; i < (o.multi && o.roughness ? 2 : 1); i++) {
    if (i === 0) ops.push(['M', x0, y0]);
    else ops.push(['M', x0 + (p ? 0 : offOpt(ros[0], o)), y0 + (p ? 0 : offOpt(ros[0], o))]);
    const fx = p ? x : x + offOpt(ros[i], o), fy = p ? y : y + offOpt(ros[i], o);
    ops.push(['C', x1 + offOpt(ros[i], o), y1 + offOpt(ros[i], o), x2 + offOpt(ros[i], o), y2 + offOpt(ros[i], o), fx, fy]);
  }
}
function ellipsePts(inc, cx, cy, rx, ry, offset, overlap, o) {
  const core = [], all = [];
  if (!o.roughness) {
    inc /= 4;
    all.push([cx + rx * Math.cos(-inc), cy + ry * Math.sin(-inc)]);
    for (let a = 0; a <= Math.PI * 2; a += inc) { const p = [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; core.push(p); all.push(p); }
    all.push([cx + rx, cy], [cx + rx * Math.cos(inc), cy + ry * Math.sin(inc)]);
  } else {
    const rad = offOpt(0.5, o) - Math.PI / 2, j = () => offOpt(offset, o);
    all.push([j() + cx + 0.9 * rx * Math.cos(rad - inc), j() + cy + 0.9 * ry * Math.sin(rad - inc)]);
    for (let a = rad; a < Math.PI * 2 + rad - 0.01; a += inc) {
      const p = [j() + cx + rx * Math.cos(a), j() + cy + ry * Math.sin(a)]; core.push(p); all.push(p);
    }
    all.push([j() + cx + rx * Math.cos(rad + Math.PI * 2 + overlap * 0.5), j() + cy + ry * Math.sin(rad + Math.PI * 2 + overlap * 0.5)]);
    all.push([j() + cx + 0.98 * rx * Math.cos(rad + overlap), j() + cy + 0.98 * ry * Math.sin(rad + overlap)]);
    all.push([j() + cx + 0.9 * rx * Math.cos(rad + overlap * 0.5), j() + cy + 0.9 * ry * Math.sin(rad + overlap * 0.5)]);
  }
  return [all, core];
}
/** Draws an ellipse and returns points on it (for hatching). */
function ellipse(ops, cx, cy, w, h, o) {
  const psq = Math.sqrt(Math.PI * 2 * Math.sqrt(((w / 2) ** 2 + (h / 2) ** 2) / 2));
  const inc = Math.PI * 2 / Math.ceil(Math.max(o.steps, (o.steps / Math.sqrt(200)) * psq));
  let rx = Math.abs(w / 2), ry = Math.abs(h / 2);
  rx += offOpt(rx * (1 - o.fitting), o); ry += offOpt(ry * (1 - o.fitting), o);
  const [all, core] = ellipsePts(inc, cx, cy, rx, ry, 1, inc * off(0.1, off(0.4, 1, o), o), o);
  curve(ops, all, o);
  if (o.multi && o.roughness) curve(ops, ellipsePts(inc, cx, cy, rx, ry, 1.5, 0, o)[0], o);
  return core;
}
function polygon(ops, pts, o) {
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; dline(ops, a[0], a[1], b[0], b[1], o); }
}
function roundRect(ops, w, h, r, o) {
  const segs = [['L', r, 0, w - r, 0], ['Q', w - r, 0, w, 0, w, r], ['L', w, r, w, h - r], ['Q', w, h - r, w, h, w - r, h],
    ['L', w - r, h, r, h], ['Q', r, h, 0, h, 0, h - r], ['L', 0, h - r, 0, r], ['Q', 0, r, 0, 0, r, 0]];
  for (const s of segs) {
    if (s[0] === 'L') { dline(ops, s[1], s[2], s[3], s[4], o); continue; }
    const [, x0, y0, cx, cy, x, y] = s; // quadratic corner, drawn as the equal cubic curve
    bezier(ops, x0, y0, x0 + 2 / 3 * (cx - x0), y0 + 2 / 3 * (cy - y0), x + 2 / 3 * (cx - x), y + 2 / 3 * (cy - y), x, y, o);
  }
}
function roundRectPoly(w, h, r) {
  const pts = [];
  const arc = (cx, cy, a0) => { for (let i = 0; i <= 4; i++) { const a = a0 + Math.PI / 8 * i; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
  arc(w - r, r, -Math.PI / 2); arc(w - r, h - r, 0); arc(r, h - r, Math.PI / 2); arc(r, r, Math.PI);
  return pts;
}
/** Parallel lines across a polygon, like hatching with a pencil. angle in degrees. */
function hatch(poly, gap, angle, o) {
  const a = angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const pts = poly.map(([x, y]) => [x * c + y * s, -x * s + y * c]); // turned so that the lines run level
  let y0 = Infinity, y1 = -Infinity;
  for (const p of pts) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const out = [];
  for (let y = y0 + gap * (0.3 + 0.4 * o.rnd()); y < y1; y += gap) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      if ((p[1] <= y && q[1] > y) || (q[1] <= y && p[1] > y)) xs.push(p[0] + (y - p[1]) * (q[0] - p[0]) / (q[1] - p[1]));
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) out.push([[xs[k] * c - y * s, xs[k] * s + y * c], [xs[k + 1] * c - y * s, xs[k + 1] * s + y * c]]);
  }
  return out;
}
const merged = ops => ops.filter((p, i) => i === 0 || p[0] !== 'M'); // one closed outline, for filling
function path(ops) {
  let s = '';
  for (const p of ops) { s += p[0]; for (let i = 1; i < p.length; i++) s += (i > 1 ? ' ' : '') + f(p[i]); }
  return s;
}

/* ---- what the app uses ---- */
/** Corner radius of a rounded rectangle. */
export const cornerRadius = (w, h) => Math.min(Math.min(w, h) * 0.25, 16);

/** The exact outline of a shape, without wobble: for clicking and for highlights. */
export function outlinePath(kind, w, h, sharp) {
  if (kind === 'ellipse') return `M0 ${f(h / 2)}A${f(w / 2)} ${f(h / 2)} 0 1 0 ${f(w)} ${f(h / 2)}A${f(w / 2)} ${f(h / 2)} 0 1 0 0 ${f(h / 2)}Z`;
  if (kind === 'diamond') return `M${f(w / 2)} 0L${f(w)} ${f(h / 2)}L${f(w / 2)} ${f(h)}L0 ${f(h / 2)}Z`;
  if (sharp) return `M0 0H${f(w)}V${f(h)}H0Z`;
  const r = f(cornerRadius(w, h));
  return `M${r} 0H${f(w - r)}A${r} ${r} 0 0 1 ${f(w)} ${r}V${f(h - r)}A${r} ${r} 0 0 1 ${f(w - r)} ${f(h)}H${r}A${r} ${r} 0 0 1 0 ${f(h - r)}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;
}

/**
 * A hand-drawn shape in its own box (0, 0, w, h). kind: rect, ellipse or diamond.
 * s: {seed, rough (0–2), lw (line width), fill ('' hollow, 'hatch', 'cross', 'solid'), sharp, dashed}
 * Returns SVG path data: fill is filled with the fill colour, hatch is stroked with it, outline is the line.
 */
export function shapePaths(kind, w, h, s) {
  const rough = adjust(s.rough, w, h), fit = kind === 'ellipse' ? 1 : 0.95;
  const o = opts(s.seed, rough, { multi: !s.dashed, fitting: fit });
  const fo = opts((s.seed ^ 0x9E3779B9) >>> 0, rough, { fitting: fit }); // the filling has its own randomness
  const ops = [], res = { fill: '', hatch: '', outline: '' };
  let poly;
  if (kind === 'ellipse') {
    poly = ellipse(ops, w / 2, h / 2, w, h, o);
    if (s.fill === 'solid') { const fops = []; ellipse(fops, w / 2, h / 2, w, h, Object.assign(fo, { multi: false })); res.fill = path(merged(fops)) + 'Z'; }
  } else if (kind === 'diamond' || s.sharp) {
    poly = kind === 'diamond' ? [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]] : [[0, 0], [w, 0], [w, h], [0, h]];
    polygon(ops, poly, o);
    if (s.fill === 'solid') res.fill = path(poly.map((p, i) => [i ? 'L' : 'M', p[0] + offOpt(fo.maxOff, fo), p[1] + offOpt(fo.maxOff, fo)])) + 'Z';
  } else {
    const r = cornerRadius(w, h);
    roundRect(ops, w, h, r, Object.assign({}, o, { preserve: true }));
    poly = roundRectPoly(w, h, r);
    if (s.fill === 'solid') {
      const fops = [];
      roundRect(fops, w, h, r, Object.assign(fo, { multi: false, preserve: true, roughness: rough ? rough + 0.8 : 0 }));
      res.fill = path(merged(fops)) + 'Z';
    }
  }
  res.outline = path(ops);
  if (s.fill === 'hatch' || s.fill === 'cross') {
    const gap = Math.max(4, s.lw * 4), hops = [];
    for (const [p, q] of hatch(poly, gap, -41, fo)) dline(hops, p[0], p[1], q[0], q[1], fo);
    if (s.fill === 'cross') for (const [p, q] of hatch(poly, gap, 49, fo)) dline(hops, p[0], p[1], q[0], q[1], fo);
    res.hatch = path(hops);
  }
  return res;
}

/**
 * A hand-drawn arrow or line. pts: [x, y] points along it, two for a straight line.
 * heads: [tip, from] pairs, one per arrowhead; from sets the direction it points to.
 * s: {seed, rough (0–2), lw, dashed}. Returns SVG path data for the line (body) and the arrowheads (heads).
 */
export function linkPaths(pts, heads, s) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const rough = adjust(s.rough, len, len, true);
  const o = opts(s.seed, rough, { multi: !s.dashed }), ops = [];
  if (pts.length === 2) dline(ops, pts[0][0], pts[0][1], pts[1][0], pts[1][1], o);
  else {
    curveOffset(ops, pts, 1 * (1 + o.roughness * 0.2), o);
    if (o.multi && o.roughness) curveOffset(ops, pts, 1.5 * (1 + o.roughness * 0.22), o);
  }
  const ho = opts((s.seed + 0x51ED27) >>> 0, rough), hops = [];
  const size = Math.min(16 + s.lw * 3, len * 0.4);
  for (const [tip, from] of heads) {
    let dx = tip[0] - from[0], dy = tip[1] - from[1];
    const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
    for (const a of [0.4, -0.4]) { // the two wings, about 23° to each side
      const wx = tip[0] - size * (dx * Math.cos(a) - dy * Math.sin(a)), wy = tip[1] - size * (dx * Math.sin(a) + dy * Math.cos(a));
      dline(hops, wx, wy, tip[0], tip[1], ho);
    }
  }
  return { body: path(ops), heads: path(hops) };
}
