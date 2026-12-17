// Ideenraum – browser app. Talks to the server (see /server) through /api.
import { uid, sanitizeItem, remapItems, TYPES, FORMAT, LIMITS, IMAGE_RE, IMAGE_TYPES, NOTE_IMAGE_LINE, noteImageLine, imageIds } from './shared/model.js';
import { seedOf, shapePaths, linkPaths, outlinePath } from './sketch.js';

/* ================= basics ================= */
const $ = s => document.querySelector(s);
const stage = $('#stage'), world = $('#world'), itemsEl = $('#items'), labelsEl = $('#labels'),
      wireG = $('#wireG'), overlay = $('#overlay');
const BRANCH = ['#F2704D', '#F0A23B', '#3FAE6A', '#2BA5A5', '#3D7DE8', '#8A63D2', '#D95C9B', '#5F6B7A'];
const STICKY = ['#FFE27A', '#FFC38A', '#FFB3C7', '#B9EBA0', '#A9D4FF', '#D3C2FF', '#E3E6EA'];
const LS = 'ideenraum.v1.';
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const clone = o => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r1 = v => Math.round(v * 10) / 10;
const lsGet = k => { try { const v = localStorage.getItem(LS + k); return v == null ? null : JSON.parse(v); } catch (e) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(LS + k, JSON.stringify(v)); return true; } catch (e) { return false; } };
const lsDel = k => { try { localStorage.removeItem(LS + k); } catch (e) {} };

/* ================= state ================= */
const S = {
  boardId: null, items: {}, cam: { x: 0, y: 0, z: 1 },
  sel: new Set(), tool: 'select', editing: null, readOnly: false,
  stickyColor: STICKY[0], shapeKind: 'rect',
  mode: 'mindmap', // which tools the bar shows: 'mindmap' or 'draw' (Zeichen-Modus, since 1.6.0)
};

/* ---- Zeichen-Modus (since 1.6.0): hand-drawn shapes, arrows and texts, as in Excalidraw ---- */
const INK = ['#E03131', '#F08C00', '#2F9E44', '#1971C2', '#7048E8', '#C2255C'];
const INK_NAMES = ['Rot', 'Orange', 'Grün', 'Blau', 'Violett', 'Pink'];
const BG = ['#FFC9C9', '#FFD8A8', '#FFEC99', '#B2F2BB', '#A5D8FF', '#D0BFFF'];
const BG_NAMES = ['Rot', 'Orange', 'Gelb', 'Grün', 'Blau', 'Violett'];
// In the dark look the line colours are shown lighter, so they stand out from the background (stored stays the same)
const INK_DARK = { '#E03131': '#FF6B6B', '#F08C00': '#FFA94D', '#2F9E44': '#51CF66', '#1971C2': '#4DABF7', '#7048E8': '#9775FA', '#C2255C': '#F06595' };
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : darkMQ.matches; };
const inkOf = c => (c && isDark() && INK_DARK[c]) || c;
const DRAW_TOOLS = new Set(['rect', 'diamond', 'ellipse', 'arrow', 'line']);
const PEN_W = { 1: 2, 2: 3, 4: 6 }; // pen width for thin, medium, thick
// The style of the next drawing. Changing the style of a selected drawing changes it too, as in Excalidraw.
const DRAW_DEFAULT = { stroke: null, bg: null, fill: 'hatch', lw: 2, line: null, rough: 1, sharp: false, font: 'hand', size: 20, arrow: 'end' };
const DRAW_OK = {
  stroke: v => v === null || INK.includes(v), bg: v => v === null || BG.includes(v), fill: v => ['hatch', 'cross', 'solid'].includes(v),
  lw: v => [1, 2, 4].includes(v), line: v => v === null || v === 'dash' || v === 'dot', rough: v => [0, 1, 2].includes(v),
  sharp: v => typeof v === 'boolean', font: v => v === 'hand' || v === 'normal', size: v => [16, 20, 28, 36].includes(v), arrow: v => v === 'end' || v === 'both',
};
S.draw = Object.assign({}, DRAW_DEFAULT);
{ const v = lsGet('draw'); if (v && typeof v === 'object') for (const k in DRAW_OK) if (k in v && DRAW_OK[k](v[k])) S.draw[k] = v[k]; }
let boards = [];          // board metadata list
let base = {};            // id -> JSON string of last committed item state
const undoStack = [], redoStack = [];
let store = null;         // the Server adapter, set below

/* ================= history ================= */
function commit(opts = {}) {
  if (!S.boardId) return false;
  const patch = [];
  const ids = new Set([...Object.keys(base), ...Object.keys(S.items)]);
  for (const id of ids) {
    if (id.startsWith('__')) continue;
    const now = S.items[id] ? JSON.stringify(S.items[id]) : null;
    const was = base[id] ?? null;
    if (now !== was) {
      patch.push({ id, before: was, after: now });
      if (now === null) delete base[id]; else base[id] = now;
    }
  }
  if (!patch.length) return false;
  if (!opts.noHistory) {
    undoStack.push(patch);
    if (undoStack.length > 300) undoStack.shift();
    redoStack.length = 0;
  }
  if (S.readOnly) { updateUndo(); return true; }
  store.writeItems(S.boardId, patch.map(p => ({ id: p.id, data: p.after ? JSON.parse(p.after) : null })));
  updateUndo();
  return true;
}
function applyPatch(patch, useBefore) {
  for (const p of patch) {
    const v = useBefore ? p.before : p.after;
    if (v === null) delete S.items[p.id]; else S.items[p.id] = JSON.parse(v);
  }
}
function undo() {
  finishEdit(); leaveNotesField(); const p = undoStack.pop(); if (!p) return;
  applyPatch(p, true); redoStack.push(p); commit({ noHistory: true }); afterHistory(p);
}
function redo() {
  finishEdit(); leaveNotesField(); const p = redoStack.pop(); if (!p) return;
  applyPatch(p, false); undoStack.push(p); commit({ noHistory: true }); afterHistory(p);
}
function afterHistory(p) {
  const alive = p.map(x => x.id).filter(id => S.items[id]);
  const solid = alive.filter(id => S.items[id].type !== 'link');
  S.sel = new Set(solid.length ? solid : alive);
  pruneSel(); render(); updateUndo();
}
function resetHistory() { undoStack.length = 0; redoStack.length = 0; updateUndo(); }
function updateUndo() {
  $('#undoBtn').disabled = !undoStack.length || S.readOnly;
  $('#redoBtn').disabled = !redoStack.length || S.readOnly;
}
function pruneSel() { for (const id of [...S.sel]) if (!S.items[id]) S.sel.delete(id); }

/* ================= status & toast ================= */
let statusState = 'local';
function setStatus(state) {
  statusState = state;
  const el = $('#status'), t = $('#statusText');
  el.className = 'status ' + ({ saved: '', busy: 'busy', offline: 'err', readonly: 'local' }[state] || '');
  const map = {
    saved: ['Gespeichert', 'Alle Änderungen sind auf deinem Server gespeichert.'],
    busy: ['Speichert …', 'Änderungen werden gerade gespeichert.'],
    offline: ['Offline', 'Der Server ist gerade nicht erreichbar. Änderungen werden nachgeholt, sobald er wieder da ist. Lass diesen Tab bis dahin offen.'],
    readonly: ['Nur ansehen', 'Änderungen werden nicht gespeichert.'],
  }[state] || ['', ''];
  t.textContent = map[0]; el.title = map[1];
}
let toastTimer = 0;
function toast(msg, ms = 2600) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

/* ================= storage: own server ================= */
const clientId = uid();
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(method, url, body) {
  let r;
  const blob = body instanceof Blob; // pictures go up as they are
  try {
    r = await fetch(url, {
      method, credentials: 'same-origin',
      headers: blob ? { 'Content-Type': body.type } : body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: blob ? body : body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) { throw new HttpError(0, 'Server nicht erreichbar'); }
  if (r.status === 401) { location.href = '/login'; throw new HttpError(401, 'Bitte anmelden'); }
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new HttpError(r.status, (data && data.error) || `Fehler ${r.status}`);
  return data;
}
let uploads = 0;           // pictures on their way to the server
const Server = {
  q: new Map(),        // boardId -> Map(itemId -> item | null), waiting to be sent
  inflight: null,      // { boardId, ids } currently on the wire
  timer: 0, offline: false,
  listBoards() { return api('GET', '/api/boards'); },
  loadBoard(id) { return api('GET', '/api/boards/' + encodeURIComponent(id)); },
  createBoard(meta, items) { return api('POST', '/api/boards', { id: meta.id, name: meta.name, items }); },
  renameBoard(id, name) { return api('PATCH', '/api/boards/' + encodeURIComponent(id), { name }); },
  deleteBoard(id) { this.q.delete(id); return api('DELETE', '/api/boards/' + encodeURIComponent(id)); },
  writeItems(boardId, changes) {
    let m = this.q.get(boardId);
    if (!m) this.q.set(boardId, (m = new Map()));
    for (const ch of changes) m.set(ch.id, ch.data);
    this.schedule(150);
  },
  schedule(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), ms); this.status(); },
  async flush() {
    if (this.inflight) return;
    const next = [...this.q.entries()].find(([, m]) => m.size);
    if (!next) { this.status(); return; }
    const [boardId, m] = next;
    this.q.delete(boardId);
    const changes = [...m.entries()].map(([id, data]) => ({ id, data }));
    this.inflight = { boardId, ids: new Set(m.keys()) };
    this.status();
    try {
      await api('POST', `/api/boards/${encodeURIComponent(boardId)}/changes`, { client: clientId, changes });
      this.offline = false;
    } catch (e) {
      if (e.status === 0 || e.status >= 500 || e.status === 429) { // keep the changes and try again
        const cur = this.q.get(boardId) || new Map();
        for (const c of changes) if (!cur.has(c.id)) cur.set(c.id, c.data);
        this.q.set(boardId, cur);
        this.offline = true; this.inflight = null; this.schedule(4000);
        return;
      }
      if (e.status !== 404) toast('Eine Änderung wurde vom Server abgelehnt: ' + e.message, 5000);
    }
    this.inflight = null;
    if ([...this.q.values()].some(x => x.size)) this.flush(); else this.status();
  },
  isPending(boardId, id) {
    const m = this.q.get(boardId);
    return !!(m && m.has(id)) || !!(this.inflight && this.inflight.boardId === boardId && this.inflight.ids.has(id));
  },
  pending() { return !!this.inflight || [...this.q.values()].some(m => m.size) || uploads > 0; },
  status() { setStatus(this.offline ? 'offline' : this.pending() ? 'busy' : 'saved'); },
};
store = Server;

/* Live updates from other open devices (server-sent events). */
let events = null, eventsLost = false;
function connectEvents() {
  if (events) events.close();
  events = new EventSource('/api/events');
  events.addEventListener('open', () => {
    if (!eventsLost) return;
    eventsLost = false;
    if (Server.offline) { Server.offline = false; Server.schedule(0); }
    resync();
  });
  events.addEventListener('error', () => { eventsLost = true; });
  events.addEventListener('boards', e => { try { onBoards(JSON.parse(e.data)); } catch (err) { /* ignore */ } });
  events.addEventListener('changes', e => {
    let d; try { d = JSON.parse(e.data); } catch (err) { return; }
    if (d.client === clientId || d.board !== S.boardId) return;
    for (const c of d.changes) onRemote(c.data ? 'modified' : 'removed', c.id, c.data);
  });
}
async function resync() {
  try { onBoards(await Server.listBoards()); } catch (e) { return; }
  const id = S.boardId; if (!id) return;
  try {
    const b = await Server.loadBoard(id);
    if (S.boardId !== id) return;
    for (const k in b.items) onRemote('modified', k, b.items[k]);
    for (const k of Object.keys(base)) if (!(k in b.items)) onRemote('removed', k, null);
  } catch (e) { if (e.status === 404) closeBoard(); }
}

/* ================= model helpers ================= */
const I = id => S.items[id];
const isNode = n => n && n.type === 'node';
function maxZ() { let m = 0; for (const id in S.items) m = Math.max(m, S.items[id].z || 0); return m; }
function minZ() {
  let m = Infinity;
  for (const id in S.items) { const n = S.items[id]; if (n.type !== 'node' && (n.type !== 'link' || n.sketch) && !id.startsWith('__')) m = Math.min(m, n.z || 0); }
  return m === Infinity ? 0 : m;
}
function kidsOf(id) {
  const out = [];
  for (const k in S.items) { const n = S.items[k]; if (n.type === 'node' && n.parent === id) out.push(n); }
  return out.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}
function isRootNode(n) { return isNode(n) && (!n.parent || !isNode(S.items[n.parent])); }
function rootOf(n) {
  let c = n, guard = 0;
  while (c && c.parent && isNode(S.items[c.parent]) && guard++ < 500) c = S.items[c.parent];
  return c;
}
function subtreeIds(id) {
  const out = [id], seen = new Set([id]);
  for (let i = 0; i < out.length; i++) for (const k of kidsOf(out[i])) if (!seen.has(k.id)) { seen.add(k.id); out.push(k.id); }
  return out;
}
function isAncestor(a, b) { // is a an ancestor of b?
  let c = S.items[b], guard = 0;
  while (c && c.parent && guard++ < 500) { if (c.parent === a) return true; c = S.items[c.parent]; }
  return false;
}
function linksOf(ids) {
  const set = new Set(ids), out = [];
  for (const k in S.items) { const l = S.items[k]; if (l.type === 'link' && ((l.a && set.has(l.a.id)) || (l.b && set.has(l.b.id)))) out.push(l.id); }
  return out;
}
function newItem(type, props) {
  const o = Object.assign({ id: uid(), type, z: maxZ() + 1 }, props);
  S.items[o.id] = o; return o;
}
/** Drawn in the Zeichen-Modus: hand-drawn look and handwriting. */
const isSketch = n => !!(n && n.sketch && (n.type === 'shape' || n.type === 'link' || n.type === 'text'));
const isSketchLink = l => !!(l && l.type === 'link' && l.sketch && !l.branch);
/** Items the style panel works on: drawings, and pen strokes while the Zeichen-Modus is on. */
const styleable = n => isSketch(n) || (!!n && n.type === 'stroke' && S.mode === 'draw');
// While an item is being drawn it already knows its future id, so its wobble stays the same when it is done.
const seedFor = n => seedOf(n.seedId || n.id);
/** Fields of a new drawing, from the current style. kind: the tool (rect, diamond, ellipse, arrow, line). */
function drawProps(type, kind) {
  const d = S.draw, o = { sketch: true };
  if (type === 'shape') {
    o.text = '';
    if (d.stroke) o.stroke = d.stroke;
    if (d.bg) { o.color = d.bg; if (d.fill !== 'hatch') o.fill = d.fill; }
    if (d.lw !== 2) o.lw = d.lw;
    if (d.line) o.line = d.line;
    if (d.rough !== 1) o.rough = d.rough;
    if (d.sharp && kind === 'rect') o.sharp = true;
    if (d.font !== 'hand') o.font = d.font;
    if (d.size !== 20) o.size = d.size;
  } else if (type === 'link') {
    // style 'straight' only matters for older versions: they show the arrow as a plain straight link
    Object.assign(o, { label: '', style: 'straight', arrow: kind === 'line' ? 'none' : d.arrow });
    if (d.stroke) o.color = d.stroke;
    if (d.lw !== 2) o.lw = d.lw;
    if (d.line) o.line = d.line;
    if (d.rough !== 1) o.rough = d.rough;
  } else if (type === 'text') {
    o.size = d.size;
    if (d.stroke) o.color = d.stroke;
    if (d.font !== 'hand') o.font = d.font;
  }
  return o;
}
/** Is world point pt inside the outline (rect, ellipse or diamond) of box r, grown by pad? */
function insideShape(kind, r, pt, pad) {
  const hw = r.w / 2 + pad, hh = r.h / 2 + pad;
  if (hw <= 0 || hh <= 0) return false;
  const dx = Math.abs(pt.x - (r.x + r.w / 2)), dy = Math.abs(pt.y - (r.y + r.h / 2));
  if (kind === 'ellipse') return (dx / hw) ** 2 + (dy / hh) ** 2 <= 1;
  if (kind === 'diamond') return dx / hw + dy / hh <= 1;
  return dx <= hw && dy <= hh;
}
const outlineKind = n => (n && n.type === 'shape' ? n.shape || 'rect' : 'rect');
/**
 * The item an arrow end at world point pt sticks to, or null: the topmost one. Filled items catch it
 * from inside and a little around, hollow drawings only near their line, as in Excalidraw.
 */
function bindTarget(pt, exclude) {
  let best = null, bestZ = -Infinity;
  for (const id in S.items) {
    if (id.startsWith('__') || (exclude && exclude.has(id))) continue;
    const n = S.items[id], r = L[id];
    if (!r || n.type === 'link' || n.type === 'stroke' || (M[id] && M[id].hidden)) continue;
    const kind = outlineKind(n), tol = Math.max(10 / S.cam.z, Math.min(Math.min(r.w, r.h) * 0.25, 24));
    if (!insideShape(kind, r, pt, tol)) continue;
    if (n.type === 'shape' && n.sketch && !n.color && insideShape(kind, r, pt, -tol)) continue;
    const z = (n.type === 'node' ? 1e5 : 0) + (n.z || 0);
    if (z > bestZ) { bestZ = z; best = id; }
  }
  return best;
}
/** The topmost drawn shape whose outline contains pt (among ids, or among all items). */
function sketchShapeAt(pt, ids) {
  let best = null, bestZ = -Infinity;
  for (const id of ids || Object.keys(S.items)) {
    const n = S.items[id], r = L[id];
    if (!n || !r || n.type !== 'shape' || !n.sketch || id.startsWith('__') || !insideShape(outlineKind(n), r, pt, 4 / S.cam.z)) continue;
    if ((n.z || 0) > bestZ) { bestZ = n.z || 0; best = id; }
  }
  return best;
}

/* ---- Zusatz-Äste (since 1.4.0): a topic that also hangs under a second parent ---- */
// Stored as a link with branch: true from the second parent (a) to the topic (b). Place, folding and
// deleting follow the first parent; the Zusatz-Ast is only drawn, like a branch of the second parent.
function isExtra(l) {
  return !!(l && l.type === 'link' && l.branch && l.a && l.b && l.a.id && l.b.id && l.a.id !== l.b.id
    && isNode(S.items[l.a.id]) && isNode(S.items[l.b.id]));
}
/** The Zusatz-Äste that end at topic id. */
function extrasOf(id) {
  const out = [];
  for (const k in S.items) { const l = S.items[k]; if (!k.startsWith('__') && isExtra(l) && l.b.id === id) out.push(l); }
  return out;
}
const quoted = n => `„${shortText(n && n.text) || 'Thema'}“`;
/** Why topic cid cannot also hang under pid, or '' if it can. */
function extraProblem(cid, pid) {
  const c = S.items[cid], p = S.items[pid];
  if (!isNode(c) || !isNode(p) || cid === pid) return 'Wähle ein anderes Thema als zweites Oberthema.';
  if (isRootNode(c)) return 'Ein Hauptthema bekommt kein zweites Oberthema.';
  if (c.parent === pid) return `Hängt schon unter ${quoted(p)}.`;
  if (isAncestor(cid, pid)) return `${quoted(p)} liegt unter diesem Thema.`;
  if (extrasOf(cid).some(l => l.a.id === pid)) return `Hängt schon zusätzlich unter ${quoted(p)}.`;
  return '';
}

/* ================= mindmap tree pass ================= */
const M = {};   // id -> {depth, color, dir, hidden, root, kids:[...], dim}
function computeTree() {
  for (const k in M) delete M[k];
  const kidMap = {};
  for (const k in S.items) {
    const n = S.items[k]; if (n.type !== 'node') continue;
    if (n.parent && isNode(S.items[n.parent])) (kidMap[n.parent] || (kidMap[n.parent] = [])).push(n);
  }
  for (const k in kidMap) kidMap[k].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  const visit = (n, depth, color, dir, hidden, root, dim) => {
    if (M[n.id]) return; // cycle guard
    const kids = kidMap[n.id] || [];
    const d = !!(dim || n.dim); // greyed out, by itself or through a topic above it
    M[n.id] = { depth, color, dir, hidden, root, kids, dim: d };
    kids.forEach((c, i) => {
      const cdir = depth === 0 ? (c.side === 'l' ? -1 : 1) : dir;
      const ccol = c.color || (depth === 0 ? BRANCH[i % BRANCH.length] : color);
      visit(c, depth + 1, ccol, cdir, hidden || !!n.collapsed, root, d);
    });
  };
  for (const k in S.items) { const n = S.items[k]; if (isRootNode(n)) visit(n, 0, n.color || null, 1, false, n.id); }
  for (const k in S.items) { const n = S.items[k]; if (n.type === 'node' && !M[n.id]) visit(n, 0, n.color || null, 1, false, n.id); }
}

/* ================= layout ================= */
const SZ = {};  // measured node sizes
const L = {};   // id -> {x, y, w, h}
const HGAP = d => d === 0 ? 64 : 42;
const VGAP = d => d === 0 ? 22 : 12;
function layoutAll(drag) {
  for (const k in L) delete L[k];
  const sh = {};
  const size = id => SZ[id] || { w: 120, h: 36 };
  const visKids = id => { const n = S.items[id]; return n && n.collapsed ? [] : (M[id] ? M[id].kids : []); };
  const subH = id => {
    if (sh[id] != null) return sh[id];
    sh[id] = size(id).h; // guard
    const ks = visKids(id);
    let t = 0; ks.forEach((k, i) => { t += subH(k.id) + (i ? VGAP(M[id].depth) : 0); });
    return (sh[id] = Math.max(size(id).h, t));
  };
  const place = (pid, ks, dir) => {
    const p = L[pid], d = M[pid].depth;
    let total = 0; ks.forEach((k, i) => { total += subH(k.id) + (i ? VGAP(d) : 0); });
    let y = p.y + p.h / 2 - total / 2;
    for (const k of ks) {
      const s = size(k.id), h = subH(k.id);
      // dx/dy: the user's own shift from the automatic spot; children follow their parent
      const x = (dir > 0 ? p.x + p.w + HGAP(d) : p.x - HGAP(d) - s.w) + (k.dx || 0);
      L[k.id] = { x, y: y + h / 2 - s.h / 2 + (k.dy || 0), w: s.w, h: s.h };
      place(k.id, visKids(k.id), dir);
      y += h + VGAP(d);
    }
  };
  for (const k in S.items) {
    const n = S.items[k];
    if (n.type !== 'node' || !M[k] || M[k].depth !== 0) continue;
    const s = size(k);
    L[k] = { x: n.x, y: n.y, w: s.w, h: s.h };
    const ks = visKids(k);
    place(k, ks.filter(c => c.side !== 'l'), 1);
    place(k, ks.filter(c => c.side === 'l'), -1);
  }
  if (drag) for (const id of drag.ids) if (L[id]) { L[id].x += drag.dx; L[id].y += drag.dy; }
  for (const k in S.items) {
    const n = S.items[k];
    if (n.type === 'node' || n.type === 'link') continue;
    if (n.type === 'text') { const s = SZ[k] || { w: 60, h: 24 }; L[k] = { x: n.x, y: n.y, w: s.w, h: s.h }; }
    else L[k] = { x: n.x, y: n.y, w: n.w, h: n.h };
  }
}
function itemRect(id) { return L[id] || null; }
function selBounds(ids) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const id of ids) {
    let r = L[id];
    if (!r && S.items[id] && S.items[id].type === 'link') r = linkBox(S.items[id]);
    if (!r) continue;
    x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y); x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h);
  }
  return x1 === Infinity ? null : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}
function contentBounds() {
  const ids = Object.keys(S.items).filter(id => !(M[id] && M[id].hidden));
  return selBounds(ids);
}

/* ================= link geometry ================= */
function endPoint(e) {
  if (e && e.id) { const r = L[e.id]; if (!r || (M[e.id] && M[e.id].hidden)) return null; return { r, cx: r.x + r.w / 2, cy: r.y + r.h / 2 }; }
  if (e && typeof e.x === 'number') return { r: null, cx: e.x, cy: e.y };
  return null;
}
function anchor(ep, tx, ty) {
  if (!ep.r) return { x: ep.cx, y: ep.cy, nx: 0, ny: 0 };
  const r = ep.r, dx = tx - ep.cx, dy = ty - ep.cy, g = 5;
  if (Math.abs(dx) / (r.w / 2 + 1) > Math.abs(dy) / (r.h / 2 + 1)) {
    const s = dx >= 0 ? 1 : -1; return { x: ep.cx + s * (r.w / 2 + g), y: ep.cy, nx: s, ny: 0 };
  }
  const s = dy >= 0 ? 1 : -1; return { x: ep.cx, y: ep.cy + s * (r.h / 2 + g), nx: 0, ny: s };
}
/** Where the line from the centre of item id towards (tx, ty) leaves its outline, plus a small gap; null if (tx, ty) lies inside. */
function clipOut(id, cx, cy, tx, ty) {
  const r = L[id], dx = tx - cx, dy = ty - cy, d = Math.hypot(dx, dy);
  if (!r || d < 1e-6) return null;
  const hw = r.w / 2, hh = r.h / 2, kind = outlineKind(S.items[id]);
  const t = kind === 'ellipse' ? 1 / Math.hypot(dx / hw, dy / hh)
    : kind === 'diamond' ? 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh)
    : Math.min(Math.abs(dx) > 1e-9 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? hh / Math.abs(dy) : Infinity);
  if (!(t < 1)) return null;
  return { x: cx + dx * t + dx / d * 6, y: cy + dy * t + dy / d * 6 };
}
/**
 * A drawn arrow or line (since 1.6.0): straight from centre to centre of what it sticks to, ending at the
 * outlines. bend shifts the middle sideways, which makes a smooth curve.
 */
function sketchGeom(l) {
  const ea = endPoint(l.a), eb = endPoint(l.b);
  if (!ea || !eb) return null;
  const P = { x: ea.cx, y: ea.cy }, Q = { x: eb.cx, y: eb.cy };
  const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy) || 1, bend = l.bend || 0, n = { x: -dy / len, y: dx / len };
  const C = bend ? { x: (P.x + Q.x) / 2 + n.x * bend * 2, y: (P.y + Q.y) / 2 + n.y * bend * 2 } : null; // control point
  const A = (ea.r && clipOut(l.a.id, P.x, P.y, (C || Q).x, (C || Q).y)) || P;
  const B = (eb.r && clipOut(l.b.id, Q.x, Q.y, (C || P).x, (C || P).y)) || Q;
  if (!C) return { A, B, c1: A, c2: B, C, P, Q, n, mid: { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }, d: `M${r1(A.x)} ${r1(A.y)} L${r1(B.x)} ${r1(B.y)}` };
  const c1 = { x: A.x + (C.x - A.x) * 2 / 3, y: A.y + (C.y - A.y) * 2 / 3 }, c2 = { x: B.x + (C.x - B.x) * 2 / 3, y: B.y + (C.y - B.y) * 2 / 3 };
  return { A, B, c1, c2, C, P, Q, n, mid: { x: (A.x + 2 * C.x + B.x) / 4, y: (A.y + 2 * C.y + B.y) / 4 },
    d: `M${r1(A.x)} ${r1(A.y)} Q${r1(C.x)} ${r1(C.y)} ${r1(B.x)} ${r1(B.y)}` };
}
/** Hand-drawn paths of a drawn arrow or line for geometry g. */
function sketchLinkPaths(l, g) {
  const pts = [];
  if (g.C) for (let i = 0; i <= 10; i++) { const t = i / 10, u = 1 - t; pts.push([u * u * g.A.x + 2 * u * t * g.C.x + t * t * g.B.x, u * u * g.A.y + 2 * u * t * g.C.y + t * t * g.B.y]); }
  else pts.push([g.A.x, g.A.y], [g.B.x, g.B.y]);
  const ar = l.arrow || 'end', heads = [], from = e => (g.C ? [g.C.x, g.C.y] : [e.x, e.y]);
  if (ar !== 'none') heads.push([[g.B.x, g.B.y], from(g.A)]);
  if (ar === 'both') heads.push([[g.A.x, g.A.y], from(g.B)]);
  return linkPaths(pts, heads, { seed: seedFor(l), rough: l.rough ?? 1, lw: l.lw || 2, dashed: !!(l.line || l.dash) });
}
const lineStyle = n => n.line || (n.dash ? 'dash' : null);
/** Dashes of a drawn line, as in Excalidraw. */
const dashList = (line, lw) => (line === 'dash' ? [8, 8 + lw] : line === 'dot' ? [1.5, 6 + lw] : []);
function linkGeom(l) {
  if (l.sketch && !l.branch) return sketchGeom(l);
  const ea = endPoint(l.a), eb = endPoint(l.b);
  if (!ea || !eb) return null;
  const A = anchor(ea, eb.cx, eb.cy), B = anchor(eb, ea.cx, ea.cy);
  const dist = Math.hypot(B.x - A.x, B.y - A.y);
  let c1, c2;
  if (l.style === 'straight') { c1 = { x: A.x, y: A.y }; c2 = { x: B.x, y: B.y }; }
  else {
    const k = clamp(dist * 0.42, 24, 170);
    c1 = { x: A.x + A.nx * k, y: A.y + A.ny * k }; c2 = { x: B.x + B.nx * k, y: B.y + B.ny * k };
    if (!A.nx && !A.ny) c1 = { x: A.x + (c2.x - A.x) * 0.3, y: A.y + (c2.y - A.y) * 0.3 };
    if (!B.nx && !B.ny) c2 = { x: B.x + (c1.x - B.x) * 0.3, y: B.y + (c1.y - B.y) * 0.3 };
  }
  const mid = { x: .125 * A.x + .375 * c1.x + .375 * c2.x + .125 * B.x, y: .125 * A.y + .375 * c1.y + .375 * c2.y + .125 * B.y };
  return { A, B, c1, c2, mid, d: `M${r1(A.x)} ${r1(A.y)} C${r1(c1.x)} ${r1(c1.y)} ${r1(c2.x)} ${r1(c2.y)} ${r1(B.x)} ${r1(B.y)}` };
}
function arrowPath(tip, from, w) {
  let dx = tip.x - from.x, dy = tip.y - from.y; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
  const s = 7 + w * 1.6, bx = tip.x - dx * s, by = tip.y - dy * s, px = -dy * s * 0.55, py = dx * s * 0.55;
  return `M${r1(tip.x)} ${r1(tip.y)} L${r1(bx + px)} ${r1(by + py)} L${r1(bx - px)} ${r1(by - py)} Z`;
}
function linkBox(l) {
  if (isExtra(l)) { const x = extraWire(l); return x ? x.box : null; }
  const g = linkGeom(l); if (!g) return null;
  const xs = [g.A.x, g.B.x, g.mid.x], ys = [g.A.y, g.B.y, g.mid.y];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
function branchPath(pr, cr, dir) {
  const sx = dir > 0 ? pr.x + pr.w : pr.x, sy = pr.y + pr.h / 2;
  const ex = dir > 0 ? cr.x : cr.x + cr.w, ey = cr.y + cr.h / 2;
  const mx = (sx + ex) / 2;
  return `M${r1(sx)} ${r1(sy)} C${r1(mx)} ${r1(sy)} ${r1(mx)} ${r1(ey)} ${r1(ex)} ${r1(ey)}`;
}
/** A Zusatz-Ast: like a branch when the topic sits beside its second parent, from top or bottom when they are stacked. */
function extraPath(pr, cr) {
  let sx, sy, ex, ey, d;
  const right = cr.x >= pr.x + pr.w + 6, left = cr.x + cr.w <= pr.x - 6;
  if (right || left) {
    sx = right ? pr.x + pr.w : pr.x; sy = pr.y + pr.h / 2; ex = right ? cr.x : cr.x + cr.w; ey = cr.y + cr.h / 2;
    d = branchPath(pr, cr, right ? 1 : -1);
  } else {
    const down = cr.y + cr.h / 2 > pr.y + pr.h / 2;
    sx = pr.x + pr.w / 2; sy = down ? pr.y + pr.h : pr.y; ex = cr.x + cr.w / 2; ey = down ? cr.y : cr.y + cr.h;
    const my = (sy + ey) / 2;
    d = `M${r1(sx)} ${r1(sy)} C${r1(sx)} ${r1(my)} ${r1(ex)} ${r1(my)} ${r1(ex)} ${r1(ey)}`;
  }
  return { d, box: { x: Math.min(sx, ex), y: Math.min(sy, ey), w: Math.abs(ex - sx), h: Math.abs(ey - sy) } };
}
/** Path, colour and width of a Zusatz-Ast, or null while one of its ends is folded away. */
function extraWire(l) {
  const a = l.a.id, b = l.b.id, pr = L[a], cr = L[b], ma = M[a];
  if (!pr || !cr || !ma || ma.hidden || (M[b] && M[b].hidden) || S.items[a].collapsed) return null;
  return Object.assign(extraPath(pr, cr), { c: ma.color || null, w: ma.depth ? 2 : 3 });
}
function strokePath(pts) {
  if (pts.length < 4) return '';
  if (pts.length === 4) return `M${pts[0]} ${pts[1]} L${pts[2]} ${pts[3]}`;
  let d = `M${pts[0]} ${pts[1]}`;
  for (let i = 2; i < pts.length - 2; i += 2) {
    const mx = r1((pts[i] + pts[i + 2]) / 2), my = r1((pts[i + 1] + pts[i + 3]) / 2);
    d += ` Q${pts[i]} ${pts[i + 1]} ${mx} ${my}`;
  }
  const n = pts.length; return d + ` L${pts[n - 2]} ${pts[n - 1]}`;
}
/** SVG content of a drawn shape (since 1.6.0): filling, line, and an invisible outline for clicks. */
function sketchShapeSvg(n) {
  const kind = n.shape || 'rect', lw = n.lw || 2, fill = n.color ? n.fill || 'hatch' : '';
  const p = shapePaths(kind, n.w, n.h, { seed: seedFor(n), rough: n.rough ?? 1, lw, fill, sharp: !!n.sharp, dashed: !!n.line });
  let h = '';
  if (p.fill) h += `<path d="${p.fill}" fill="${n.color}"/>`;
  if (p.hatch) h += `<path d="${p.hatch}" fill="none" stroke="${n.color}" stroke-width="${Math.max(1, lw * 0.6)}" stroke-linecap="round"/>`;
  const da = dashList(n.line, lw).join(' ');
  h += `<path d="${p.outline}" fill="none" stroke="${inkOf(n.stroke) || 'var(--ink)'}" stroke-width="${n.line ? lw + 0.5 : lw}" stroke-linecap="round" stroke-linejoin="round"${da ? ` stroke-dasharray="${da}"` : ''}/>`;
  return h + `<path class="hit" d="${outlinePath(kind, n.w, n.h, n.sharp)}"/>`;
}
function shapeSvg(kind, w, h) {
  const st = 'fill="var(--c)" stroke="rgba(0,0,0,.18)" stroke-width="1.5"';
  if (kind === 'ellipse') return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(1, w / 2 - 1)}" ry="${Math.max(1, h / 2 - 1)}" ${st}/>`;
  if (kind === 'diamond') return `<polygon points="${w / 2},1 ${w - 1},${h / 2} ${w / 2},${h - 1} 1,${h / 2}" ${st}/>`;
  return `<rect x="1" y="1" width="${Math.max(1, w - 2)}" height="${Math.max(1, h - 2)}" rx="10" ${st}/>`;
}

/* ================= rendering ================= */
const els = {};
let rafId = 0, dragView = null, gesture = null, dropHint = null, marquee = null;
let picking = null;      // {id, target} while the second parent for topic id is chosen ("Zweites Oberthema")
let dimOff = false;      // the switch in the top bar: greyed-out topics are shown normally for now
let hoverBind = null;    // with the arrow or line tool: what an arrow starting here would stick to
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const w2s = (x, y) => ({ x: x * S.cam.z + S.cam.x, y: y * S.cam.z + S.cam.y });
const s2w = (x, y) => ({ x: (x - S.cam.x) / S.cam.z, y: (y - S.cam.y) / S.cam.z });
function render() { if (!rafId) rafId = requestAnimationFrame(draw); }
function draw() {
  rafId = 0;
  computeTree(); syncItems(); measure(); layoutAll(dragView); placeItems(); drawWires(); drawSketchLinks(); drawOverlay(); updateCtx(); syncNotes();
  updateDimBtn(); updateStylePanel();
}
// Drawn arrows and lines are items of their own (with a stacking order), other links are drawn in #wires.
function syncItems() {
  for (const id in els) {
    const n = S.items[id];
    if (!n || els[id]._type !== n.type || (n.type === 'link' && !isSketchLink(n))) { els[id].remove(); delete els[id]; }
  }
  for (const id in S.items) {
    const n = S.items[id]; if (n.type === 'link' && !isSketchLink(n)) continue;
    let el = els[id];
    if (!el) { el = createEl(n); els[id] = el; itemsEl.appendChild(el); }
    if (n.type !== 'link') updateEl(el, n);
  }
}
function createEl(n) {
  const el = document.createElement('div');
  el._type = n.type; el.dataset.id = n.id;
  if (n.type === 'link') { el.className = 'it lk'; el.innerHTML = '<svg aria-hidden="true"></svg>'; el._svg = el.firstChild; return el; }
  if (n.type === 'stroke') el.innerHTML = '<svg><path class="vis" fill="none" stroke-linecap="round" stroke-linejoin="round"></path><path class="hit" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
  else if (n.type === 'shape') el.innerHTML = '<svg aria-hidden="true"></svg><div class="tx"></div>';
  else if (n.type === 'image') {
    const img = document.createElement('img');
    img.alt = 'Bild'; img.draggable = false; img.decoding = 'async';
    img.onload = () => { delete el.dataset.state; };
    img.onerror = () => { if (img.getAttribute('src')) el.dataset.state = 'broken'; };
    el.appendChild(img); el._img = img;
  } else el.innerHTML = '<div class="tx"></div>';
  el._tx = el.querySelector('.tx');
  return el;
}
function updateEl(el, n) {
  const m = M[n.id], editing = S.editing === n.id;
  let cls = 'it ' + n.type;
  if (n.type === 'node') {
    const d = m ? m.depth : 0;
    cls += d === 0 ? ' root' : d === 1 ? ' l1' : ' l2';
    if (d === 0 && n.color) cls += ' custom';
    if (dragView && dragView.ids.includes(n.id)) cls += ' dragging';
    if (dropHint && dropHint.mode === 'child' && dropHint.target === n.id) cls += ' drop-child';
    if (hasNote(n)) cls += ' has-note';
    if (m && m.dim && !dimOff) cls += ' dim';
  }
  if (n.type === 'text' && !n.w) cls += ' auto';
  if (isSketch(n)) { // a drawing: handwriting unless "normal" was chosen
    cls += ' sk' + (n.font === 'normal' ? ' fn' : '');
    if (n.type === 'shape') cls += ' k-' + (n.shape || 'rect') + (n.color ? ' filled' + (n.fill === 'solid' ? ' solid' : '') : '');
  }
  if (n.type === 'image' && n.local) cls += ' uploading';
  if (editing) cls += ' editing';
  if (el.className !== cls) el.className = cls;
  const hidden = !!(m && m.hidden);
  if (el._hidden !== hidden) { el.style.display = hidden ? 'none' : ''; el._hidden = hidden; }
  const c = n.type === 'node' ? ((m && m.color) || '#8790A3') : (inkOf(n.color) || '');
  if (el._c !== c) { if (c) el.style.setProperty('--c', c); else el.style.removeProperty('--c'); el._c = c; }
  if (n.type === 'node') { // small badge on topics that have notes; a click on it opens them
    const has = hasNote(n);
    if (has && !el._nb) {
      const b = document.createElement('span');
      b.className = 'note-badge'; b.dataset.note = n.id; b.title = 'Notizen anzeigen'; b.innerHTML = NOTE_ICON;
      el.appendChild(b); el._nb = b;
    } else if (!has && el._nb) { el._nb.remove(); el._nb = null; }
    // since 1.5.0: a small Anki badge on topics marked "in Anki"
    if (n.anki && !el._ab) {
      const b = document.createElement('span');
      b.className = 'anki-badge'; b.title = 'In Anki';
      el.appendChild(b); el._ab = b;
    } else if (!n.anki && el._ab) { el._ab.remove(); el._ab = null; }
  }
  if (el._tx) {
    if (!editing && el._t !== (n.text || '')) { el._tx.textContent = n.text || ''; el._t = n.text || ''; el._fit = null; }
    const ph = n.type === 'node' ? (m && m.depth === 0 ? 'Hauptthema' : 'Thema') : n.type === 'text' ? 'Text' : '';
    if (el._tx.dataset.ph !== ph) el._tx.dataset.ph = ph;
  }
  if (n.type === 'sticky' || n.type === 'shape' || n.type === 'image') {
    if (el._w !== n.w || el._h !== n.h) { el.style.width = n.w + 'px'; el.style.height = n.h + 'px'; el._w = n.w; el._h = n.h; el._fit = null; }
  }
  if (n.type === 'image') {
    const src = n.local || (n.src ? imageUrl(n.src) : '');
    if (el._src !== src) {
      el._src = src;
      if (src) { el.dataset.state = 'loading'; el._img.src = src; if (el._img.complete && el._img.naturalWidth) delete el.dataset.state; }
      else { el._img.removeAttribute('src'); el.dataset.state = 'broken'; }
    }
  }
  if (n.type === 'shape') {
    const key = n.sketch ? [n.shape, n.w, n.h, n.color, n.stroke, n.fill, n.lw, n.line, n.rough, n.sharp, seedFor(n), isDark()].join('|') : (n.shape || 'rect') + n.w + 'x' + n.h;
    if (el._sk !== key) {
      const svg = el.firstChild; svg.setAttribute('viewBox', `0 0 ${n.w} ${n.h}`);
      svg.innerHTML = n.sketch ? sketchShapeSvg(n) : shapeSvg(n.shape || 'rect', n.w, n.h); el._sk = key;
    }
    if (n.sketch) { // its text takes the line colour (the dark one on a solid light filling), and has its own size
      const fs = (n.size || 20) + 'px', tc = n.stroke ? (n.color && n.fill === 'solid' ? n.stroke : inkOf(n.stroke)) : '';
      if (el.style.fontSize !== fs) el.style.fontSize = fs;
      if (el._tc !== tc) { el.style.color = tc; el._tc = tc; }
    }
  }
  if (n.type === 'text') {
    const fs = (n.size || 20) + 'px', w = n.w ? n.w + 'px' : '';
    if (el.style.fontSize !== fs) el.style.fontSize = fs;
    if (el.style.width !== w) el.style.width = w;
    const fw = n.sketch ? '400' : n.size >= 32 ? '700' : '500';
    if (el.style.fontWeight !== fw) el.style.fontWeight = fw;
  }
  if (n.type === 'stroke') {
    const key = n.pts.length + ':' + n.pts[0] + ':' + n.pts[n.pts.length - 1] + ':' + n.w + 'x' + n.h + (n.color || '') + n.width + isDark();
    if (el._sk !== key) {
      const svg = el.firstChild, pad = 10;
      svg.setAttribute('width', n.w + pad * 2); svg.setAttribute('height', n.h + pad * 2);
      svg.style.margin = `-${pad}px 0 0 -${pad}px`;
      svg.setAttribute('viewBox', `${-pad} ${-pad} ${n.w + pad * 2} ${n.h + pad * 2}`);
      const d = strokePath(n.pts);
      svg.children[0].setAttribute('d', d); svg.children[1].setAttribute('d', d);
      svg.children[0].setAttribute('stroke', inkOf(n.color) || 'var(--ink)');
      svg.children[0].setAttribute('stroke-width', n.width || 3);
      el._sk = key;
    }
  }
}
function fitSticky(el, n) {
  const key = (n.text || '') + '|' + n.w + 'x' + n.h;
  if (el._fit === key) return;
  el._fit = key;
  const tx = el._tx, aw = n.w - 28, ah = n.h - 28;
  let f = Math.min(28, Math.max(12, n.w / 7));
  tx.style.maxHeight = 'none'; tx.style.overflowWrap = 'normal'; el.style.fontSize = f + 'px';
  let guard = 0;
  while (f > 8 && guard++ < 30 && (tx.scrollHeight > ah + 1 || tx.scrollWidth > aw + 1)) { f *= 0.92; el.style.fontSize = r1(f) + 'px'; }
  tx.style.maxHeight = ''; tx.style.overflowWrap = '';
}
function measure() {
  for (const id in els) {
    const n = S.items[id], el = els[id];
    if (!n || el._hidden) continue;
    if (n.type === 'node' || n.type === 'text') SZ[id] = { w: el.offsetWidth, h: el.offsetHeight };
    else if (n.type === 'sticky' && S.editing !== id) fitSticky(el, n);
    else if (n.type === 'shape' && n.sketch && S.editing === id) growShape(el, n);
  }
}
/** While its text is typed, a drawn shape grows downwards when the text needs more room, as in Excalidraw. */
function growShape(el, n) {
  const room = n.shape === 'diamond' ? 0.5 : n.shape === 'ellipse' ? 0.72 : 1;
  const need = Math.ceil((el._tx.offsetHeight + 20) / room);
  if (need > n.h) { n.h = need; render(); }
}
function placeItems() {
  for (const id in els) {
    const r = L[id], el = els[id], n = S.items[id];
    if (!r || !n) continue;
    const t = `translate(${r1(r.x)}px,${r1(r.y)}px)`;
    if (el._tr !== t) { el.style.transform = t; el._tr = t; }
    const z = String(n.type === 'node' ? 100000 + (n.z || 0) : (n.z || 0));
    if (el._z !== z) { el.style.zIndex = z; el._z = z; }
  }
}
function drawWires() {
  let h = '', lab = '';
  for (const id in M) {
    const m = M[id], n = S.items[id];
    if (!n || m.depth === 0 || m.hidden) continue;
    const p = L[n.parent], c = L[id]; if (!p || !c) continue;
    const dragging = dragView && dragView.ids[0] === id && !(dropHint && dropHint.mode === 'offset');
    const dim = m.dim && !dimOff;
    h += `<path d="${branchPath(p, c, m.dir)}" stroke="${dim ? 'var(--link)' : m.color}" stroke-width="${m.depth === 1 ? 3 : 2}" fill="none" stroke-linecap="round"${dragging ? ' stroke-dasharray="4 6" opacity=".55"' : dim ? ' opacity=".5"' : ''}/>`;
  }
  for (const id in S.items) {
    const l = S.items[id]; if (l.type !== 'link' || isSketchLink(l)) continue;
    if (isExtra(l)) { // a Zusatz-Ast: looks like a branch of the second parent
      const x = extraWire(l); if (!x) continue;
      const pre = id === '__tmp';
      if (S.sel.has(id)) h += `<path d="${x.d}" stroke="var(--accent)" stroke-width="${x.w + 6}" opacity=".28" fill="none" stroke-linecap="round"/>`;
      const xdim = !pre && M[l.b.id] && M[l.b.id].dim && !dimOff;
      h += `<path d="${x.d}" stroke="${xdim ? 'var(--link)' : x.c || 'var(--link)'}" stroke-width="${x.w}" fill="none" stroke-linecap="round"${pre ? ' stroke-dasharray="4 6" opacity=".75"' : xdim ? ' opacity=".5"' : ''}/>`;
      if (!pre) h += `<path class="hit" data-id="${id}" d="${x.d}" stroke-width="16"/>`;
      continue;
    }
    const g = linkGeom(l); if (!g) continue;
    const col = l.color || 'var(--link)', w = l.width || 2;
    if (S.sel.has(id)) h += `<path d="${g.d}" stroke="var(--accent)" stroke-width="${w + 6}" opacity=".28" fill="none" stroke-linecap="round"/>`;
    h += `<path d="${g.d}" stroke="${col}" stroke-width="${w}" fill="none" stroke-linecap="round"${l.dash ? ' stroke-dasharray="7 6"' : ''}/>`;
    const ar = l.arrow || 'end';
    if (ar !== 'none') h += `<path d="${arrowPath(g.B, Math.hypot(g.c2.x - g.B.x, g.c2.y - g.B.y) > 2 ? g.c2 : g.A, w)}" fill="${col}"/>`;
    if (ar === 'both') h += `<path d="${arrowPath(g.A, Math.hypot(g.c1.x - g.A.x, g.c1.y - g.A.y) > 2 ? g.c1 : g.B, w)}" fill="${col}"/>`;
    h += `<path class="hit" data-id="${id}" d="${g.d}" stroke-width="16"/>`;
    if (l.label && !(S.editing === id)) lab += `<div class="lbl" data-id="${id}" style="left:${r1(g.mid.x)}px;top:${r1(g.mid.y)}px">${esc(l.label)}</div>`;
  }
  for (const id in M) {
    const m = M[id], n = S.items[id];
    if (!n || m.hidden || !m.kids.length || !L[id] || !n.collapsed) continue;
    const r = L[id];
    const right = m.depth === 0 ? m.kids.some(k => k.side !== 'l') : m.dir > 0;
    const x = right ? r.x + r.w + 4 : r.x - 22;
    const label = n.collapsed ? String(subtreeIds(id).length - 1) : '−';
    lab += `<div class="toggle" data-toggle="${id}" title="${n.collapsed ? 'Aufklappen' : 'Zuklappen'}" style="--c:${m.color || 'var(--link)'};left:${r1(x)}px;top:${r1(r.y + r.h / 2 - 9)}px${m.dim && !dimOff ? ';opacity:.5' : ''}">${label}</div>`;
  }
  wireG.innerHTML = h; labelsEl.innerHTML = lab;
}
/** Drawn arrows and lines: each is an item of its own, so it can lie above or below other drawings. */
function drawSketchLinks() {
  for (const id in els) {
    const el = els[id], l = S.items[id];
    if (!l || l.type !== 'link') continue;
    const g = linkGeom(l);
    if (el._hidden !== !g) { el.style.display = g ? '' : 'none'; el._hidden = !g; }
    if (!g) continue;
    const z = String(l.z || 0), sel = S.sel.has(id), lw = l.lw || 2, col = inkOf(l.color) || 'var(--ink)';
    if (el._z !== z) { el.style.zIndex = z; el._z = z; }
    const key = [g.d, l.arrow, col, lw, l.line, l.dash, l.rough, sel, seedFor(l)].join('|');
    if (el._gk !== key) {
      el._gk = key;
      const p = sketchLinkPaths(l, g), line = lineStyle(l), da = dashList(line, lw).join(' ');
      let h = sel ? `<path d="${g.d}" stroke="var(--accent)" stroke-width="${lw + 8}" opacity=".25" fill="none" stroke-linecap="round"/>` : '';
      h += `<path d="${p.body}" fill="none" stroke="${col}" stroke-width="${line ? lw + 0.5 : lw}" stroke-linecap="round" stroke-linejoin="round"${da ? ` stroke-dasharray="${da}"` : ''}/>`;
      if (p.heads) h += `<path d="${p.heads}" fill="none" stroke="${col}" stroke-width="${lw}" stroke-linecap="round" stroke-linejoin="round"/>`;
      if (!id.startsWith('__')) h += `<path class="hit" d="${g.d}"/>`;
      el._svg.innerHTML = h;
    }
    const text = l.label && S.editing !== id ? l.label : '';
    if (text && !el._lbl) { el._lbl = document.createElement('div'); el._lbl.className = 'lbl'; el.appendChild(el._lbl); }
    if (!text && el._lbl) { el._lbl.remove(); el._lbl = null; el._lc = null; }
    if (el._lbl) {
      if (el._lbl.textContent !== text) el._lbl.textContent = text;
      const css = `left:${r1(g.mid.x)}px;top:${r1(g.mid.y)}px;color:${col}`;
      if (el._lc !== css) { el._lbl.style.cssText = css; el._lc = css; }
    }
  }
}
const box = (x, y, w, h, cls, extra = '') => `<div class="ov ${cls}" style="left:${r1(x)}px;top:${r1(y)}px;width:${r1(w)}px;height:${r1(h)}px"${extra}></div>`;
const handle = (x, y, cls, data, title = '', inner = '') => `<div class="h ${cls}" data-h="${data}" style="left:${r1(x)}px;top:${r1(y)}px"${title ? ` title="${title}"` : ''}>${inner}</div>`;
const PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
function drawOverlay() {
  const z = S.cam.z; let h = '';
  for (const id of S.sel) {
    const n = S.items[id]; if (!n || n.type === 'link') continue;
    const r = L[id]; if (!r || (M[id] && M[id].hidden)) continue;
    const p = w2s(r.x, r.y);
    h += box(p.x - 3, p.y - 3, r.w * z + 6, r.h * z + 6, 'sel-box' + (S.sel.size > 1 ? ' soft' : ''));
  }
  const single = S.sel.size === 1 ? S.items[[...S.sel][0]] : null;
  const busy = gesture && gesture.kind !== 'none';
  if (single && !S.readOnly && !busy && S.editing !== single.id) {
    if (single.type === 'link') {
      const g = !isExtra(single) && linkGeom(single); // a Zusatz-Ast has no loose ends to drag
      if (g) { const a = w2s(g.A.x, g.A.y), b = w2s(g.B.x, g.B.y); h += handle(a.x, a.y, 'h-end', 'end-a', 'Endpunkt verschieben') + handle(b.x, b.y, 'h-end', 'end-b', 'Endpunkt verschieben'); }
      if (g && single.sketch) { const m = w2s(g.mid.x, g.mid.y); h += handle(m.x, m.y, 'h-mid', 'mid', 'Ziehen zum Biegen'); }
    } else if (L[single.id] && !(M[single.id] && M[single.id].hidden)) {
      const r = L[single.id], p = w2s(r.x, r.y), W = r.w * z, H = r.h * z, cx = p.x + W / 2, cy = p.y + H / 2;
      if (single.type === 'shape' && single.sketch) { // drawings: resize from every corner
        for (const [c, x, y] of [['nw', p.x - 3, p.y - 3], ['ne', p.x + W + 3, p.y - 3], ['sw', p.x - 3, p.y + H + 3], ['se', p.x + W + 3, p.y + H + 3]]) h += handle(x, y, 'h-resize h-' + c, 'rs-' + c, 'Größe ändern (⇧: Seitenverhältnis bleibt)');
      } else if (single.type === 'sticky' || single.type === 'shape' || single.type === 'text' || single.type === 'image') h += handle(p.x + W + 3, p.y + H + 3, 'h-resize', 'resize', 'Größe ändern');
      if (single.type === 'node') {
        const m = M[single.id], off = single.collapsed && m.kids.length ? 52 : 26;
        if (m.depth === 0 || m.dir > 0) h += handle(p.x + W + off, cy, 'h-plus', 'plus-r', 'Unterthema hinzufügen (Tab)', PLUS);
        if (m.depth === 0 || m.dir < 0) h += handle(p.x - off, cy, 'h-plus', 'plus-l', 'Unterthema hinzufügen', PLUS);
        if (m.depth === 0) h += handle(cx, p.y - 16, 'h-dot', 'dot', 'Ziehen für Verbindung') + handle(cx, p.y + H + 16, 'h-dot', 'dot', 'Ziehen für Verbindung');
      } else if (single.type !== 'stroke') {
        h += handle(cx, p.y - 16, 'h-dot', 'dot', 'Ziehen für Verbindung') + handle(cx, p.y + H + 16, 'h-dot', 'dot', 'Ziehen für Verbindung')
           + handle(p.x - 16, cy, 'h-dot', 'dot', 'Ziehen für Verbindung') + handle(p.x + W + 16, cy, 'h-dot', 'dot', 'Ziehen für Verbindung');
      }
    }
  }
  if (marquee) {
    const x = Math.min(marquee.x0, marquee.x1), y = Math.min(marquee.y0, marquee.y1);
    h += box(x, y, Math.abs(marquee.x1 - marquee.x0), Math.abs(marquee.y1 - marquee.y0), 'marquee');
  }
  if (dropHint && (dropHint.mode === 'before' || dropHint.mode === 'after') && L[dropHint.target]) {
    const r = L[dropHint.target], p = w2s(r.x, r.y);
    const y = dropHint.mode === 'before' ? p.y - VGAP(1) * z / 2 - 1.5 : p.y + r.h * z + VGAP(1) * z / 2 - 1.5;
    h += box(p.x, y, r.w * z, 3, 'drop-line');
  }
  if (gesture && gesture.kind === 'nodedrag' && gesture.moved && dropHint && gesture.lx != null) {
    const t = dropHint.target && S.items[dropHint.target], n = S.items[gesture.id];
    let msg = dropHint.mode === 'offset' ? 'Loslassen: hier platzieren · mit ⇧ als eigene Mindmap lösen'
      : dropHint.mode === 'free' ? 'Loslassen: als eigene Mindmap lösen'
      : dropHint.mode === 'child' ? `Wird Unterthema von „${((t && t.text) || 'Thema').slice(0, 28)}“` : 'Hier einsortieren';
    // onto its second parent: the two parents swap roles, so the topic stays under both
    const np = !t ? null : dropHint.mode === 'child' ? t.id : t.parent;
    if (np && n && np !== n.parent && isNode(S.items[n.parent]) && extrasOf(n.id).some(l => l.a.id === np)) msg += ` · bleibt auch unter ${quoted(S.items[n.parent])}`;
    h += `<div class="ov drag-hint" style="left:${r1(gesture.lx + 16)}px;top:${r1(gesture.ly + 20)}px">${esc(msg)}</div>`;
  }
  if (gesture && gesture.kind === 'extra' && gesture.moved) {
    const t = gesture.target && S.items[gesture.target], why = t ? extraProblem(gesture.id, t.id) : '';
    if (t && !why && L[t.id]) { const r = L[t.id], p = w2s(r.x, r.y); h += box(p.x - 4, p.y - 4, r.w * z + 8, r.h * z + 8, 'sel-box'); }
    const msg = !t ? 'Auf das zweite Oberthema ziehen' : why || `Zusätzlich unter ${quoted(t)}`;
    h += `<div class="ov drag-hint" style="left:${r1(gesture.lx + 16)}px;top:${r1(gesture.ly + 20)}px">${esc(msg)}</div>`;
  }
  if (picking && picking.target && !gesture && L[picking.target]) {
    const r = L[picking.target], p = w2s(r.x, r.y);
    h += box(p.x - 4, p.y - 4, r.w * z + 8, r.h * z + 8, 'sel-box');
  }
  // what an arrow end sticks to: while drawing or dragging it, and before with the arrow or line tool
  const bt = gesture ? (['link', 'drawlink', 'end'].includes(gesture.kind) ? gesture.target : null) : hoverBind;
  if (bt && L[bt] && S.items[bt]) {
    const r = L[bt], p = w2s(r.x, r.y);
    h += box(p.x - 4, p.y - 4, r.w * z + 8, r.h * z + 8, 'sel-box bind');
  }
  overlay.innerHTML = h;
  const hint = overlay.querySelector('.drag-hint'); // keep a long hint on the screen
  if (hint) { const over = hint.offsetLeft + hint.offsetWidth - (innerWidth - 8); if (over > 0) hint.style.left = Math.max(8, hint.offsetLeft - over) + 'px'; }
}
function applyCam() {
  const { x, y, z } = S.cam;
  world.style.transform = `translate(${x}px,${y}px) scale(${z})`;
  let g = 24 * z; while (g < 12) g *= 2; while (g > 96) g /= 2;
  stage.style.backgroundSize = `${g}px ${g}px`;
  stage.style.backgroundPosition = `${x}px ${y}px`;
  $('#zoomPct').textContent = Math.round(z * 100) + ' %';
  drawOverlay(); updateCtx(); saveCamSoon();
}
let camTimer = 0;
function saveCamSoon() { clearTimeout(camTimer); camTimer = setTimeout(() => { if (S.boardId) lsSet('cam.' + S.boardId, S.cam); }, 400); }

/* ================= operations ================= */
function select(ids) { S.sel = new Set(ids); render(); }
function setTool(t) {
  if (S.readOnly && !['select', 'hand'].includes(t)) return;
  endPick(); S.tool = t; finishEdit();
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  stage.className = 'tool-' + t + (spaceDown ? ' panning' : '');
  closeFlyout();
  if (S.mode === 'mindmap' && (t === 'sticky' || t === 'shape')) openFlyout(t);
  if (hoverBind) { hoverBind = null; drawOverlay(); }
  updateStylePanel();
}
/** Switch the tool bar between the mindmap tools and the drawing tools (Zeichen-Modus, since 1.6.0). */
function setMode(m) {
  m = m === 'draw' ? 'draw' : 'mindmap';
  const changed = S.mode !== m;
  S.mode = m; $('#tools').dataset.mode = m;
  document.querySelectorAll('.mode').forEach(b => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  if (S.boardId) lsSet('mode.' + S.boardId, m);
  setTool('select');
  if (changed) render();
}
function addChild(pid, side) {
  const p = S.items[pid]; if (!isNode(p) || S.readOnly) return;
  if (p.collapsed) p.collapsed = false;
  const ks = kidsOf(pid);
  const o = { parent: pid, order: ks.length ? ks[ks.length - 1].order + 1 : 1, text: '' };
  if (isRootNode(p)) {
    const r = ks.filter(k => k.side !== 'l').length, l = ks.length - r;
    o.side = side || (r <= l ? 'r' : 'l');
    o.color = freeBranchColor(ks);
  }
  const n = newItem('node', o);
  S.sel = new Set([n.id]); startEdit(n.id, { isNew: true });
}
function freeBranchColor(sibs) {
  const used = new Set(sibs.map(s => s.color));
  return BRANCH.find(c => !used.has(c)) || BRANCH[sibs.length % BRANCH.length];
}
/** Hang topic n under pid: at the end, or at the given order. Side and colour follow the new place. */
function attach(n, pid, order, side) {
  const p = S.items[pid], ks = kidsOf(pid).filter(k => k.id !== n.id);
  n.parent = pid;
  n.order = order != null ? order : ks.length ? ks[ks.length - 1].order + 1 : 1;
  delete n.x; delete n.y; delete n.dx; delete n.dy;
  if (isRootNode(p)) {
    const r = ks.filter(k => k.side !== 'l').length;
    n.side = side || (r <= ks.length - r ? 'r' : 'l');
    if (!n.color) n.color = freeBranchColor(ks);
  } else { delete n.side; delete n.color; }
}
function addExtra(cid, pid) {
  const why = extraProblem(cid, pid);
  if (why) { toast(why); return false; }
  const p = S.items[pid];
  if (p.collapsed) delete p.collapsed; // or the new Zusatz-Ast would be folded away at once
  newItem('link', { a: { id: pid }, b: { id: cid }, arrow: 'none', label: '', branch: true });
  S.sel = new Set([cid]); commit(); render();
  return true;
}
/**
 * Keep the Zusatz-Äste sensible after topics moved. If topic n went from parent `from` to the second
 * parent of one of its Zusatz-Äste, the two swap roles, so n stays under both. Zusatz-Äste that now
 * double the first parent, run in a circle or end at a Hauptthema are removed.
 */
function tidyExtras(n, from) {
  const seen = new Set();
  for (const k of Object.keys(S.items)) {
    const l = S.items[k]; if (k.startsWith('__') || !isExtra(l)) continue;
    const c = S.items[l.b.id];
    if (n && c === n && l.a.id === c.parent && from && from !== c.parent && isNode(S.items[from])
        && !extrasOf(c.id).some(o => o.a.id === from)) l.a = { id: from };
    const key = l.a.id + '>' + c.id;
    if (isRootNode(c) || l.a.id === c.parent || isAncestor(c.id, l.a.id) || seen.has(key)) delete S.items[k];
    else seen.add(key);
  }
}
/** Make a Zusatz-Ast the first branch: the topic moves to that parent, its old parent gets the Zusatz-Ast. */
function swapExtra(l) {
  if (!isExtra(l)) return;
  const n = S.items[l.b.id], from = n.parent;
  attach(n, l.a.id);
  if (isNode(S.items[from])) l.a = { id: from }; else delete S.items[l.id];
  tidyExtras(null, null);
  S.sel = new Set([S.items[l.id] ? l.id : n.id]); commit(); render();
  requestAnimationFrame(() => ensureVisible(n.id, true));
}
function addSibling(id) {
  const n = S.items[id]; if (!isNode(n) || S.readOnly) return;
  if (isRootNode(n)) return addChild(id);
  const sibs = kidsOf(n.parent), i = sibs.findIndex(s => s.id === id), next = sibs[i + 1];
  const o = { parent: n.parent, order: next ? (n.order + next.order) / 2 : n.order + 1, text: '' };
  if (isRootNode(S.items[n.parent])) { o.side = n.side || 'r'; o.color = freeBranchColor(sibs); }
  const s = newItem('node', o);
  S.sel = new Set([s.id]); startEdit(s.id, { isNew: true });
}
function deleteIds(ids) {
  const chosen = new Set(ids);
  const collect = () => {
    const all = new Set();
    for (const id of chosen) { const n = S.items[id]; if (!n) continue; if (n.type === 'node') subtreeIds(id).forEach(x => all.add(x)); else all.add(id); }
    return all;
  };
  let all = collect();
  // A topic with a Zusatz-Ast does not go down with its first parent: it moves to its second parent,
  // together with its own subtopics. Topics that were chosen themselves are deleted as usual.
  const byTopic = {}, moved = [];
  for (const k in S.items) { const l = S.items[k]; if (!k.startsWith('__') && isExtra(l)) (byTopic[l.b.id] || (byTopic[l.b.id] = [])).push(l); }
  for (let guard = 0; guard < 500; guard++) {
    let hit = null;
    for (const id of all) {
      if (chosen.has(id) || !byTopic[id]) continue;
      hit = byTopic[id].find(l => S.items[l.id] === l && !all.has(l.a.id) && isNode(S.items[l.a.id]));
      if (hit) break;
    }
    if (!hit) break;
    const n = S.items[hit.b.id];
    delete S.items[hit.id]; attach(n, hit.a.id); moved.push(n);
    all = collect();
  }
  // A drawn arrow stays when what it sticks to is deleted: that end stays where it was, as in Excalidraw.
  // Only an arrow that loses both ends goes too.
  for (const lid of linksOf([...all])) {
    const l = S.items[lid];
    if (all.has(lid) || !isSketchLink(l)) { all.add(lid); continue; }
    const g = linkGeom(l), aGone = !!(l.a && l.a.id && all.has(l.a.id)), bGone = !!(l.b && l.b.id && all.has(l.b.id));
    if (!g || (aGone && bGone)) { all.add(lid); continue; }
    if (aGone) l.a = { x: r1(g.A.x), y: r1(g.A.y) };
    if (bGone) l.b = { x: r1(g.B.x), y: r1(g.B.y) };
  }
  for (const id of all) delete S.items[id];
  if (moved.length) {
    tidyExtras(null, null);
    toast(moved.length === 1 ? `${quoted(moved[0])} hängt jetzt unter ${quoted(S.items[moved[0].parent])}.`
      : `${moved.length} Themen hängen jetzt unter ihrem zweiten Oberthema.`, 4000);
  }
  return all;
}
function deleteSelection() {
  if (S.readOnly || !S.sel.size) return;
  const single = S.sel.size === 1 ? S.items[[...S.sel][0]] : null;
  const parent = single && isNode(single) && single.parent && S.items[single.parent] ? single.parent : null;
  deleteIds([...S.sel]);
  S.sel = new Set(parent ? [parent] : []);
  commit(); render();
}
function toggleCollapse(id) {
  const n = S.items[id]; if (!isNode(n) || S.readOnly) return;
  n.collapsed = !n.collapsed; if (!n.collapsed) delete n.collapsed;
  S.sel = new Set([id]); commit(); render();
}
function createAt(tool, pt) {
  let n;
  if (tool === 'node') n = newItem('node', { parent: null, x: r1(pt.x - 80), y: r1(pt.y - 26), text: '' });
  else if (tool === 'sticky') n = newItem('sticky', { x: r1(pt.x - 100), y: r1(pt.y - 100), w: 200, h: 200, color: S.stickyColor, text: '' });
  else if (tool === 'text') { // in the Zeichen-Modus in handwriting, with the current colour and size
    const st = S.mode === 'draw' ? drawProps('text') : { size: 20 };
    n = newItem('text', Object.assign({ x: r1(pt.x - 8), y: r1(pt.y - st.size * 0.8), text: '' }, st));
  }
  else if (tool === 'shape') n = newItem('shape', { shape: S.shapeKind, x: r1(pt.x - 80), y: r1(pt.y - 55), w: 160, h: 110, color: '#A9D4FF', text: '' });
  if (!n) return;
  setTool('select');
  S.sel = new Set([n.id]); startEdit(n.id, { isNew: true });
}
function navigate(id, key) {
  const m = M[id], n = S.items[id]; if (!m) return;
  let t = null;
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const d = key === 'ArrowRight' ? 1 : -1;
    if (m.depth === 0) { if (!n.collapsed) t = m.kids.find(k => (d > 0 ? k.side !== 'l' : k.side === 'l')); }
    else if (m.dir === d) { if (!n.collapsed && m.kids.length) t = m.kids[0]; }
    else t = S.items[n.parent];
  } else if (m.depth > 0) {
    const pm = M[n.parent]; if (!pm) return;
    const sibs = pm.depth === 0 ? pm.kids.filter(k => (k.side === 'l') === (n.side === 'l')) : pm.kids;
    const i = sibs.findIndex(s => s.id === id);
    t = sibs[i + (key === 'ArrowDown' ? 1 : -1)];
  }
  if (t) { S.sel = new Set([t.id]); render(); requestAnimationFrame(() => ensureVisible(t.id)); }
}
function ensureVisible(id, smooth) {
  const r = L[id]; if (!r) return;
  const a = viewArea(), p = w2s(r.x, r.y), W = r.w * S.cam.z, H = r.h * S.cam.z;
  const mx = clamp((a.x1 - a.x0 - W) / 2, 0, 80), my = clamp((a.y1 - a.y0 - H) / 2, 0, 80);
  let dx = 0, dy = 0;
  if (p.x < a.x0 + mx) dx = a.x0 + mx - p.x; else if (p.x + W > a.x1 - mx) dx = a.x1 - mx - p.x - W;
  if (p.y < a.y0 + my) dy = a.y0 + my - p.y; else if (p.y + H > a.y1 - my) dy = a.y1 - my - p.y - H;
  if (!dx && !dy) return;
  const to = { x: S.cam.x + dx, y: S.cam.y + dy, z: S.cam.z };
  if (smooth) animateCam(to); else { S.cam = to; applyCam(); }
}
/** The part of the screen that is not covered by the notes panel. */
function viewArea() {
  const a = { x0: 0, y0: 0, x1: innerWidth, y1: innerHeight }, r = notes.open && notes.rect;
  if (r) { if (r.top > innerHeight * 0.3) a.y1 = r.top; else a.x1 = r.left; } // bottom sheet on phones, side panel otherwise
  return a;
}
let camAnim = 0;
function animateCam(to, ms = 260) {
  cancelAnimationFrame(camAnim);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { S.cam = to; applyCam(); return; }
  const from = Object.assign({}, S.cam), t0 = performance.now();
  let last = from;
  const step = now => {
    // someone panned or zoomed in the meantime: stop here and leave the camera to them
    if (S.cam.x !== last.x || S.cam.y !== last.y || S.cam.z !== last.z) { camAnim = 0; return; }
    const k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
    last = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z: from.z + (to.z - from.z) * e };
    S.cam = Object.assign({}, last);
    applyCam();
    camAnim = k < 1 ? requestAnimationFrame(step) : 0;
  };
  camAnim = requestAnimationFrame(step);
}
function hasSelectedAncestor(n) {
  let c = n, guard = 0;
  while (c && c.parent && guard++ < 500) { if (S.sel.has(c.parent)) return true; c = S.items[c.parent]; }
  return false;
}
function setOffset(n, dx, dy) {
  n.dx = r1(dx); n.dy = r1(dy);
  if (!n.dx) delete n.dx;
  if (!n.dy) delete n.dy;
}
function nudge(dx, dy) {
  let moved = false;
  for (const id of S.sel) {
    const n = S.items[id]; if (!n) continue;
    if (n.type === 'node' && !isRootNode(n)) {
      if (!hasSelectedAncestor(n)) { setOffset(n, (n.dx || 0) + dx, (n.dy || 0) + dy); moved = true; }
      continue;
    }
    if (n.type === 'link') { for (const e of [n.a, n.b]) if (e && !e.id) { e.x += dx; e.y += dy; moved = true; } continue; }
    n.x = r1(n.x + dx); n.y = r1(n.y + dy); moved = true;
  }
  if (moved) { commit(); render(); }
}
function zoomAt(sx, sy, f) {
  const z1 = clamp(S.cam.z * f, 0.1, 4), w = s2w(sx, sy);
  S.cam.z = z1; S.cam.x = sx - w.x * z1; S.cam.y = sy - w.y * z1; applyCam();
}
const zoomBy = f => zoomAt(innerWidth / 2, innerHeight / 2, f);
function zoomTo(z) { zoomBy(z / S.cam.z); }
function fitAll() {
  computeTree(); layoutAll();
  const b = contentBounds(), a = viewArea(), cx = (a.x0 + a.x1) / 2, cy = (a.y0 + a.y1) / 2;
  if (!b) { S.cam = { x: cx, y: cy, z: 1 }; applyCam(); return; }
  const z = clamp(Math.min((a.x1 - a.x0 - 180) / b.w, (a.y1 - a.y0 - 180) / b.h), 0.1, 1.25);
  S.cam = { z, x: cx - (b.x + b.w / 2) * z, y: cy - (b.y + b.h / 2) * z };
  applyCam(); render();
}

/* ================= copy & paste ================= */
let clip = null, pasteN = 0;
function copyData() {
  if (!S.sel.size) return null;
  const set = new Set();
  for (const id of S.sel) { const n = S.items[id]; if (!n) continue; if (n.type === 'node') subtreeIds(id).forEach(x => set.add(x)); else set.add(id); }
  for (const k in S.items) { const l = S.items[k]; if (l.type === 'link' && l.a && l.b && (!l.a.id || set.has(l.a.id)) && (!l.b.id || set.has(l.b.id))) set.add(k); }
  const items = [];
  for (const id of set) {
    const n = clone(S.items[id]); if (!n || id.startsWith('__')) continue;
    if (n.type === 'link' && n.branch && !(n.a && n.b && set.has(n.a.id) && set.has(n.b.id))) continue; // a Zusatz-Ast only travels with both its topics
    if (n.type === 'node' && (!n.parent || !set.has(n.parent))) {
      const r = L[id]; if (r) { n.x = r1(r.x); n.y = r1(r.y); }
      if (!n.color && M[id] && M[id].color) n.color = M[id].color;
      n.parent = null; delete n.side; delete n.dx; delete n.dy;
    }
    if (n.type === 'link') { // an end at an item that stays behind becomes a loose end at the same spot
      const g = linkGeom(S.items[id]);
      for (const e of ['a', 'b']) {
        if (!n[e].id || set.has(n[e].id)) continue;
        const p = g && (e === 'a' ? g.A : g.B), r = L[n[e].id];
        n[e] = p ? { x: r1(p.x), y: r1(p.y) } : r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : { x: 0, y: 0 };
      }
    }
    items.push(n);
  }
  return { app: 'ideenraum', items };
}
function pasteData(d, at) {
  if (!d || !Array.isArray(d.items) || S.readOnly) return;
  const map = {}; let z = maxZ() + 1;
  for (const n of d.items) if (n && n.id) map[n.id] = uid();
  pasteN++;
  let off = { x: 24 * pasteN, y: 24 * pasteN };
  if (at) { const b = boundsOf(d.items); if (b) off = { x: at.x - b.cx, y: at.y - b.cy }; }
  const top = [];
  for (const src of d.items) {
    if (!src || !TYPES.includes(src.type) || !map[src.id]) continue;
    const n = clone(src); n.id = map[src.id]; n.z = z++;
    if (n.type === 'node') {
      n.parent = n.parent && map[n.parent] ? map[n.parent] : null;
      if (!n.parent) { n.x = r1((n.x || 0) + off.x); n.y = r1((n.y || 0) + off.y); top.push(n.id); }
    } else if (n.type === 'link') {
      for (const e of ['a', 'b']) {
        if (n[e] && n[e].id) n[e] = map[n[e].id] ? { id: map[n[e].id] } : null;
        else if (n[e]) n[e] = { x: n[e].x + off.x, y: n[e].y + off.y };
      }
      if (!n.a || !n.b) continue;
      top.push(n.id);
    } else { n.x = r1((n.x || 0) + off.x); n.y = r1((n.y || 0) + off.y); top.push(n.id); }
    S.items[n.id] = sanitize(n);
  }
  S.sel = new Set(top); commit(); render();
}
function boundsOf(items) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const n of items) {
    if (!n || n.type === 'link' || (n.type === 'node' && n.parent)) continue;
    x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x + (n.w || 160)); y2 = Math.max(y2, n.y + (n.h || 50));
  }
  return x1 === Infinity ? null : { cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
}
function pasteText(t) {
  if (S.readOnly) return;
  const lines = t.split(/\r?\n/).map(s => s.replace(/^\s*([-*•–]|\d+[.)])\s+/, '').trim()).filter(Boolean).slice(0, 200);
  if (!lines.length) return;
  const single = S.sel.size === 1 ? S.items[[...S.sel][0]] : null;
  if (single && isNode(single)) {
    let ks = kidsOf(single.id), order = ks.length ? ks[ks.length - 1].order : 0;
    const root = isRootNode(single), ids = [];
    for (const line of lines) {
      const o = { parent: single.id, order: ++order, text: line.slice(0, 2000) };
      if (root) { o.side = ks.filter(k => k.side !== 'l').length <= ks.filter(k => k.side === 'l').length ? 'r' : 'l'; o.color = freeBranchColor(ks); }
      const n = newItem('node', o); ks.push(n); ids.push(n.id);
    }
    single.collapsed && delete single.collapsed;
    S.sel = new Set(ids);
  } else {
    const c = s2w(innerWidth / 2, innerHeight / 2);
    const n = newItem('sticky', { x: r1(c.x - 100), y: r1(c.y - 100), w: 200, h: 200, color: S.stickyColor, text: lines.join('\n').slice(0, 2000) });
    S.sel = new Set([n.id]);
  }
  commit(); render();
}
const sanitize = sanitizeItem;

/* ================= pointer input ================= */
const pointers = new Map();
let spaceDown = false;
function capture(e) { try { stage.setPointerCapture(e.pointerId); } catch (err) {} }
function hitItem(sx, sy, exclude, filter) {
  for (const el of document.elementsFromPoint(sx, sy)) {
    if (!stage.contains(el)) { if (el.closest && el.closest('.panel')) return null; continue; }
    const h = el.closest('[data-id]'); if (!h) continue;
    const id = h.dataset.id;
    if (id.startsWith('__') || (exclude && exclude.has(id))) continue;
    const n = S.items[id]; if (!n || (filter && !filter(n))) continue;
    return id;
  }
  return null;
}
function captureOrig() {
  const o = {};
  for (const id of S.sel) {
    const n = S.items[id]; if (!n) continue;
    if (n.type === 'node' && !isRootNode(n)) {
      if (!hasSelectedAncestor(n)) o[id] = { off: true, dx: n.dx || 0, dy: n.dy || 0 };
      continue;
    }
    o[id] = n.type === 'link' ? { a: clone(n.a), b: clone(n.b) } : { x: n.x, y: n.y };
  }
  return o;
}
function applyMove(g, dx, dy) {
  for (const id in g.orig) {
    const n = S.items[id], o = g.orig[id]; if (!n) continue;
    if (n.type === 'link') { for (const e of ['a', 'b']) if (n[e] && !n[e].id) { n[e].x = r1(o[e].x + dx); n[e].y = r1(o[e].y + dy); } }
    else if (o.off) setOffset(n, o.dx + dx, o.dy + dy);
    else { n.x = r1(o.x + dx); n.y = r1(o.y + dy); }
  }
}
function startPan(e) {
  gesture = { kind: 'pan', sx: e.clientX, sy: e.clientY, cx: S.cam.x, cy: S.cam.y, pid: e.pointerId };
  stage.classList.add('panning', 'grabbing'); capture(e);
}
function startPinch() {
  const [a, b] = [...pointers.values()];
  if (gesture && gesture.moved && ['move', 'resize', 'resize4', 'bend'].includes(gesture.kind)) commit();
  delete S.items.__tmp; delete S.items.__pen; delete S.items.__draw;
  marquee = null; dragView = null; dropHint = null;
  gesture = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, cam0: Object.assign({}, S.cam) };
  render();
}
function updatePinch() {
  const [a, b] = [...pointers.values()]; if (!b) return;
  const g = gesture, d = Math.hypot(a.x - b.x, a.y - b.y), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const z = clamp(g.cam0.z * d / g.d0, 0.1, 4);
  const w = { x: (g.m0.x - g.cam0.x) / g.cam0.z, y: (g.m0.y - g.cam0.y) / g.cam0.z };
  S.cam = { z, x: m.x - w.x * z, y: m.y - w.y * z }; applyCam();
}
stage.addEventListener('contextmenu', e => e.preventDefault());
stage.addEventListener('pointerdown', e => {
  closeMenus();
  lastPointer = e.pointerType; cancelAnimationFrame(camAnim);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) { startPinch(); return; }
  if (pointers.size > 2) return;
  const lbl = document.getElementById('lblEdit');
  if (lbl) lbl._finish();
  if (S.editing) {
    const el = els[S.editing];
    if (el && el.contains(e.target)) return;
    finishEdit();
  }
  if (document.activeElement && document.activeElement !== stage && !document.activeElement.isContentEditable) stage.focus({ preventScroll: true });
  if (e.button === 1 || e.button === 2 || spaceDown || S.tool === 'hand') { e.preventDefault(); startPan(e); return; }
  if (e.button !== 0) return;
  const sx = e.clientX, sy = e.clientY, pt = s2w(sx, sy);
  const hEl = e.target.closest('[data-h]'), tog = e.target.closest('[data-toggle]'), itEl = e.target.closest('[data-id]');
  // A selected hollow drawing can be grabbed anywhere inside, not only at its line
  const itId = itEl ? itEl.dataset.id : !hEl && !tog && S.tool === 'select' && S.sel.size === 1 ? sketchShapeAt(pt, [...S.sel]) : null;
  if (picking) { // "Zweites Oberthema": the next topic tapped becomes the second parent
    const id = !hEl && !tog && itEl && itEl.dataset.id;
    if (id && isNode(S.items[id])) { e.preventDefault(); const c = picking.id; endPick(); addExtra(c, id); return; }
    if (e.pointerType !== 'touch' || hEl || tog || itEl) endPick(); // a finger on the free canvas may just move the view
  }
  if (tog) { e.preventDefault(); toggleCollapse(tog.dataset.toggle); return; }
  const nb = e.target.closest('[data-note]');
  if (nb && S.items[nb.dataset.note] && S.tool === 'select') {
    e.preventDefault();
    const id = nb.dataset.note;
    if (notes.open && notes.id === id) closeNotes(); else openNotes(id);
    return;
  }
  if (hEl) { e.preventDefault(); onHandleDown(hEl.dataset.h, e, pt); return; }
  if (e.pointerType === 'touch' && !itId && S.tool === 'select') { startPan(e); return; }
  if (!S.readOnly) {
    if (S.tool === 'pen') { startPen(e, pt); return; }
    if (S.tool === 'arrow' || S.tool === 'line') { e.preventDefault(); startDrawLink(e, pt); return; }
    if (DRAW_TOOLS.has(S.tool)) { e.preventDefault(); startDrawShape(e, pt); return; }
    if (S.tool === 'link') { const id = itEl && itEl.dataset.id; startLink(e, id && S.items[id] && S.items[id].type !== 'link' ? { id } : { x: r1(pt.x), y: r1(pt.y) }); return; }
    // the text tool on a drawing's text writes into it instead of starting a new text
    const hit = itId && S.items[itId];
    if (S.tool === 'text' && hit && (hit.type === 'text' || (hit.type === 'shape' && hit.sketch))) { e.preventDefault(); setTool('select'); startEdit(itId); return; }
    if (['node', 'sticky', 'text', 'shape'].includes(S.tool)) { e.preventDefault(); createAt(S.tool, pt); return; }
  }
  if (itId) {
    const id = itId, n = S.items[id]; if (!n) return;
    // Shift on a branch: a click adds it to the selection, a drag detaches it as its own mindmap
    if (e.shiftKey && !S.readOnly && n.type === 'node' && !isRootNode(n)) {
      gesture = { kind: 'nodedrag', id, sx, sy, start: pt, moved: false, pid: e.pointerId, toggleOnClick: true, shift: true };
      capture(e); return;
    }
    // ⌥ on a topic: drag it onto a second parent to hang it there as well (Zusatz-Ast)
    if (e.altKey && !S.readOnly && n.type === 'node' && !isRootNode(n)) {
      S.sel = new Set([id]);
      gesture = { kind: 'extra', id, sx, sy, lx: sx, ly: sy, target: null, moved: false, pid: e.pointerId };
      capture(e); render(); return;
    }
    if (e.shiftKey || e.metaKey || e.ctrlKey) { if (S.sel.has(id)) S.sel.delete(id); else S.sel.add(id); render(); return; }
    const wasSel = S.sel.has(id);
    if (!wasSel) S.sel = new Set([id]);
    if (!S.readOnly) {
      if (n.type === 'node' && !isRootNode(n) && S.sel.size === 1) gesture = { kind: 'nodedrag', id, sx, sy, start: pt, moved: false, pid: e.pointerId };
      else gesture = { kind: 'move', sx, sy, start: pt, moved: false, clickId: wasSel ? id : null, orig: captureOrig(), pid: e.pointerId };
      capture(e);
    }
    render(); return;
  }
  if (!e.shiftKey) S.sel.clear();
  gesture = { kind: 'marquee', base: new Set(S.sel), pid: e.pointerId };
  marquee = { x0: sx, y0: sy, x1: sx, y1: sy }; capture(e); render();
});
function onHandleDown(h, e, pt) {
  const id = [...S.sel][0], n = S.items[id]; if (!n || S.readOnly) return;
  if (h === 'resize') {
    const r = L[id];
    gesture = { kind: 'resize', id, start: pt, o: { w: n.w || r.w, h: n.h || r.h }, pid: e.pointerId, moved: false };
    capture(e); render();
  } else if (h.startsWith('rs-')) { // a corner of a drawing; the opposite corner stays put
    gesture = { kind: 'resize4', id, corner: h.slice(3), o: { x: n.x, y: n.y, w: n.w, h: n.h }, pid: e.pointerId, moved: false };
    capture(e); render();
  } else if (h === 'dot') { if (S.mode === 'draw' || isSketch(n)) startDrawLink(e, pt, id); else startLink(e, { id }); }
  else if (h === 'plus-r') addChild(id, 'r');
  else if (h === 'plus-l') addChild(id, 'l');
  else if (h === 'end-a' || h === 'end-b') { gesture = { kind: 'end', id, which: h.slice(-1), pid: e.pointerId }; capture(e); render(); }
  else if (h === 'mid') { gesture = { kind: 'bend', id, pid: e.pointerId, moved: false }; capture(e); render(); }
}
/** Rectangle, diamond or ellipse: drawn by dragging, a click places one of a default size. */
function startDrawShape(e, pt) {
  S.items.__draw = Object.assign({ id: '__draw', seedId: uid(), type: 'shape', shape: S.tool, x: r1(pt.x), y: r1(pt.y), w: 1, h: 1, z: maxZ() + 1 }, drawProps('shape', S.tool));
  gesture = { kind: 'drawshape', start: pt, sx: e.clientX, sy: e.clientY, moved: false, pid: e.pointerId };
  capture(e); render();
}
function sizeDrawnShape(g, pt, e) {
  const t = S.items.__draw; if (!t) return;
  let dx = pt.x - g.start.x, dy = pt.y - g.start.y, x0 = g.start.x, y0 = g.start.y;
  if (e.shiftKey) { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = (dx < 0 ? -1 : 1) * m; dy = (dy < 0 ? -1 : 1) * m; } // square, circle
  if (e.altKey) { x0 -= dx; y0 -= dy; dx *= 2; dy *= 2; } // from the middle
  t.x = r1(Math.min(x0, x0 + dx)); t.y = r1(Math.min(y0, y0 + dy));
  t.w = Math.max(4, r1(Math.abs(dx))); t.h = Math.max(4, r1(Math.abs(dy)));
}
/** Arrow or line: drawn by dragging. An end on a shape, text or topic sticks to it and moves along with it. */
function startDrawLink(e, pt, fromId) {
  if (S.readOnly) return;
  const fid = fromId || bindTarget(pt), a = fid ? { id: fid } : { x: r1(pt.x), y: r1(pt.y) };
  const tool = fromId ? (S.tool === 'line' ? 'line' : 'arrow') : S.tool; // from the dots around a selection: an arrow
  S.items.__tmp = Object.assign({ id: '__tmp', seedId: uid(), type: 'link', a, b: { x: pt.x, y: pt.y }, z: maxZ() + 1 }, drawProps('link', tool));
  gesture = { kind: 'drawlink', from: a, start: pt, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, target: null, pid: e.pointerId };
  capture(e); render();
}
function startLink(e, from) {
  if (S.readOnly) return;
  const pt = s2w(e.clientX, e.clientY);
  S.items.__tmp = { id: '__tmp', type: 'link', a: from, b: { x: pt.x, y: pt.y }, arrow: 'end', z: 0 };
  gesture = { kind: 'link', from, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, target: null, pid: e.pointerId };
  capture(e); render();
}
function startPen(e, pt) {
  const draw = S.mode === 'draw'; // in the Zeichen-Modus the pen follows the style panel
  S.items.__pen = { id: '__pen', type: 'stroke', x: pt.x, y: pt.y, w: 1, h: 1, pts: [0, 0, 0.1, 0], color: (draw ? S.draw.stroke : S.penColor) || null, width: draw ? PEN_W[S.draw.lw] : 3, z: maxZ() + 1 };
  gesture = { kind: 'pen', abs: [r1(pt.x), r1(pt.y)], pid: e.pointerId };
  capture(e); updatePen(gesture); render();
}
function updatePen(g) {
  const a = g.abs, t = S.items.__pen; if (!t) return;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < a.length; i += 2) { x1 = Math.min(x1, a[i]); x2 = Math.max(x2, a[i]); y1 = Math.min(y1, a[i + 1]); y2 = Math.max(y2, a[i + 1]); }
  t.x = x1; t.y = y1; t.w = Math.max(1, r1(x2 - x1)); t.h = Math.max(1, r1(y2 - y1));
  t.pts = a.length >= 4 ? a.map((v, i) => r1(v - (i % 2 ? y1 : x1))) : [0, 0, 0.1, 0];
}
window.addEventListener('pointermove', e => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const g = gesture;
  if (g && g.kind === 'pinch') { updatePinch(); return; }
  if (picking && !g && e.pointerType !== 'touch') { // show which topic a click would pick
    const t = hitItem(e.clientX, e.clientY, null, n => n.type === 'node');
    const ok = t && !extraProblem(picking.id, t) ? t : null;
    if (ok !== picking.target) { picking.target = ok; drawOverlay(); }
  }
  if (!g && (S.tool === 'arrow' || S.tool === 'line') && e.pointerType !== 'touch') {
    const t = stage.contains(e.target) ? bindTarget(s2w(e.clientX, e.clientY)) : null; // what an arrow starting here would stick to
    if (t !== hoverBind) { hoverBind = t; drawOverlay(); }
  }
  if (!g || g.pid !== e.pointerId) return;
  const sx = e.clientX, sy = e.clientY, pt = s2w(sx, sy);
  if (g.kind === 'pan') { S.cam.x = g.cx + (sx - g.sx); S.cam.y = g.cy + (sy - g.sy); applyCam(); }
  else if (g.kind === 'marquee') {
    marquee.x1 = sx; marquee.y1 = sy;
    const a = s2w(Math.min(marquee.x0, sx), Math.min(marquee.y0, sy)), b = s2w(Math.max(marquee.x0, sx), Math.max(marquee.y0, sy));
    const sel = new Set(g.base);
    for (const id in S.items) {
      if (id.startsWith('__') || (M[id] && M[id].hidden)) continue;
      const n = S.items[id];
      if (n.type === 'link') { const r = linkBox(n); if (r && r.x >= a.x && r.y >= a.y && r.x + r.w <= b.x && r.y + r.h <= b.y) sel.add(id); continue; }
      const r = L[id]; if (r && r.x >= a.x && r.x + r.w <= b.x && r.y >= a.y && r.y + r.h <= b.y) sel.add(id);
    }
    S.sel = sel; render();
  } else if (g.kind === 'move') {
    if (!g.moved && Math.hypot(sx - g.sx, sy - g.sy) < 3) return;
    g.moved = true; applyMove(g, pt.x - g.start.x, pt.y - g.start.y); render();
  } else if (g.kind === 'nodedrag') {
    if (!g.moved && Math.hypot(sx - g.sx, sy - g.sy) < 5) return;
    if (!g.moved) { g.moved = true; g.ids = subtreeIds(g.id); g.ex = new Set(g.ids); S.sel = new Set([g.id]); }
    dragView = { ids: g.ids, dx: pt.x - g.start.x, dy: pt.y - g.start.y };
    g.lx = sx; g.ly = sy; g.shift = e.shiftKey;
    dropHint = computeDrop(sx, sy, pt, g); render();
  } else if (g.kind === 'resize') {
    const n = S.items[g.id]; if (!n) return;
    const dx = pt.x - g.start.x, dy = pt.y - g.start.y; g.moved = true;
    if (n.type === 'sticky' || n.type === 'image') { // proportional
      let k = Math.max((g.o.w + dx) / g.o.w, (g.o.h + dy) / g.o.h);
      k = Math.max(k, (n.type === 'image' ? 24 : 80) / Math.min(g.o.w, g.o.h));
      n.w = r1(g.o.w * k); n.h = r1(g.o.h * k);
    }
    else if (n.type === 'shape') { n.w = r1(Math.max(40, g.o.w + dx)); n.h = r1(Math.max(30, e.shiftKey ? (g.o.w + dx) * g.o.h / g.o.w : g.o.h + dy)); }
    else if (n.type === 'text') n.w = r1(Math.max(40, g.o.w + dx));
    render();
  } else if (g.kind === 'resize4') {
    const n = S.items[g.id]; if (!n) return;
    const o = g.o, c = g.corner, fx = c.includes('w') ? o.x + o.w : o.x, fy = c.includes('n') ? o.y + o.h : o.y;
    let px = pt.x, py = pt.y;
    if (e.shiftKey) { // keep the proportions
      const k = Math.max(Math.abs(px - fx) / o.w, Math.abs(py - fy) / o.h);
      px = fx + (px < fx ? -1 : 1) * o.w * k; py = fy + (py < fy ? -1 : 1) * o.h * k;
    }
    n.x = r1(Math.min(fx, px)); n.y = r1(Math.min(fy, py)); n.w = Math.max(4, r1(Math.abs(px - fx))); n.h = Math.max(4, r1(Math.abs(py - fy)));
    g.moved = true; render();
  } else if (g.kind === 'bend') { // the middle of a drawn arrow follows the pointer sideways
    const l = S.items[g.id], geo = l && linkGeom(l); if (!geo) return;
    const b = (pt.x - (geo.P.x + geo.Q.x) / 2) * geo.n.x + (pt.y - (geo.P.y + geo.Q.y) / 2) * geo.n.y;
    if (Math.abs(b) < 6 / S.cam.z) delete l.bend; else l.bend = r1(b); // close to straight: straight
    g.moved = true; render();
  } else if (g.kind === 'drawshape') {
    if (!g.moved && Math.hypot(sx - g.sx, sy - g.sy) < 4) return;
    g.moved = true; sizeDrawnShape(g, pt, e); render();
  } else if (g.kind === 'drawlink') {
    const l = S.items.__tmp; if (!l) return;
    g.lx = sx; g.ly = sy;
    g.target = bindTarget(pt, g.from.id ? new Set([g.from.id]) : null);
    if (g.target) l.b = { id: g.target };
    else if (e.shiftKey) { // in steps of 15°
      const r = g.from.id && L[g.from.id], s = r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : g.from;
      const a = Math.round(Math.atan2(pt.y - s.y, pt.x - s.x) / (Math.PI / 12)) * (Math.PI / 12), d = Math.hypot(pt.x - s.x, pt.y - s.y);
      l.b = { x: s.x + Math.cos(a) * d, y: s.y + Math.sin(a) * d };
    } else l.b = { x: pt.x, y: pt.y };
    render();
  } else if (g.kind === 'extra') {
    if (!g.moved && Math.hypot(sx - g.sx, sy - g.sy) < 5) return;
    g.moved = true; g.lx = sx; g.ly = sy;
    g.target = hitItem(sx, sy, new Set([g.id]), n => n.type === 'node');
    const ok = g.target && !extraProblem(g.id, g.target);
    S.items.__tmp = { id: '__tmp', type: 'link', branch: true, a: ok ? { id: g.target } : { x: pt.x, y: pt.y }, b: { id: g.id }, arrow: 'none', dash: true, z: 0 };
    render();
  } else if (g.kind === 'link') {
    const ex = new Set(['__tmp']); if (g.from.id) ex.add(g.from.id);
    g.target = hitItem(sx, sy, ex, n => n.type !== 'link'); g.lx = sx; g.ly = sy;
    if (S.items.__tmp) S.items.__tmp.b = g.target ? { id: g.target } : { x: pt.x, y: pt.y };
    render();
  } else if (g.kind === 'end') {
    const l = S.items[g.id]; if (!l) return;
    const other = l[g.which === 'a' ? 'b' : 'a'], ex = new Set([g.id]); if (other && other.id) ex.add(other.id);
    g.target = l.sketch ? bindTarget(pt, ex) : hitItem(sx, sy, ex, n => n.type !== 'link');
    l[g.which] = g.target ? { id: g.target } : { x: r1(pt.x), y: r1(pt.y) }; render();
  } else if (g.kind === 'pen') {
    const a = g.abs, lx = a[a.length - 2], ly = a[a.length - 1];
    if (Math.hypot(pt.x - lx, pt.y - ly) < 2 / S.cam.z) return;
    a.push(r1(pt.x), r1(pt.y)); updatePen(g); render();
  }
});
function computeDrop(sx, sy, pt, g) {
  const id = hitItem(sx, sy, g.ex, n => n.type === 'node');
  if (!id || !L[id] || !M[id]) return { mode: g.shift ? 'free' : 'offset' };
  const r = L[id], m = M[id];
  if (m.depth === 0) return { mode: 'child', target: id, side: pt.x < r.x + r.w / 2 ? 'l' : 'r' };
  const rel = (pt.y - r.y) / r.h;
  if (rel < 0.3) return { mode: 'before', target: id };
  if (rel > 0.7) return { mode: 'after', target: id };
  return { mode: 'child', target: id };
}
function refreshDropHint() {
  if (!gesture || gesture.kind !== 'nodedrag' || !dropHint) return;
  if (dropHint.mode === 'offset' || dropHint.mode === 'free') { dropHint = { mode: gesture.shift ? 'free' : 'offset' }; render(); }
}
function applyDrop(g, shift) {
  const n = S.items[g.id], h = dropHint; if (!n || !h || h.mode === 'none') return;
  if (h.mode === 'offset' || h.mode === 'free') h.mode = shift ? 'free' : 'offset';
  const from = n.parent;
  if (h.mode === 'offset') {
    if (!dragView) return;
    setOffset(n, (n.dx || 0) + dragView.dx, (n.dy || 0) + dragView.dy);
  } else if (h.mode === 'free') {
    const r = L[g.id]; if (!r) return;
    if (!n.color && M[g.id] && M[g.id].color) n.color = M[g.id].color;
    n.parent = null; delete n.side; delete n.dx; delete n.dy; n.x = r1(r.x); n.y = r1(r.y);
  } else {
    const t = S.items[h.target]; if (!t || g.ex.has(t.id)) return;
    let parent = t.id, order = null;
    if (h.mode !== 'child') {
      parent = t.parent; const sibs = kidsOf(parent).filter(k => k.id !== n.id), i = sibs.findIndex(s => s.id === t.id);
      const nb = h.mode === 'before' ? sibs[i - 1] : sibs[i + 1];
      order = nb ? (t.order + nb.order) / 2 : t.order + (h.mode === 'before' ? -1 : 1);
    }
    attach(n, parent, order, h.mode === 'child' ? h.side : (t.side || 'r'));
  }
  if (h.mode !== 'offset') tidyExtras(n, from);
  S.sel = new Set([g.id]); commit();
}
function endGesture(e) {
  pointers.delete(e.pointerId);
  const g = gesture;
  if (g && g.kind === 'pinch') { if (pointers.size < 2) gesture = null; return; }
  if (!g || g.pid !== e.pointerId) return;
  gesture = null;
  const pt = s2w(e.clientX, e.clientY);
  if (g.kind === 'pan') stage.classList.remove('grabbing', ...(spaceDown || S.tool === 'hand' ? [] : ['panning']));
  else if (g.kind === 'marquee') marquee = null;
  else if (g.kind === 'move') { if (g.moved) commit(); else if (g.clickId && S.sel.size > 1) S.sel = new Set([g.clickId]); }
  else if (g.kind === 'nodedrag') {
    if (g.moved) applyDrop(g, e.shiftKey);
    else if (g.toggleOnClick) { if (S.sel.has(g.id)) S.sel.delete(g.id); else S.sel.add(g.id); }
    dragView = null; dropHint = null;
  }
  else if (g.kind === 'resize' || g.kind === 'resize4' || g.kind === 'bend') { if (g.moved) commit(); }
  else if (g.kind === 'end') commit();
  else if (g.kind === 'drawshape') {
    const t = S.items.__draw; delete S.items.__draw;
    if (t) {
      if (!g.moved || (t.w < 8 && t.h < 8)) { // a click: a shape of the usual size
        const w = t.shape === 'ellipse' ? 150 : 160, h = t.shape === 'diamond' ? 110 : 100;
        Object.assign(t, { x: r1(g.start.x - w / 2), y: r1(g.start.y - h / 2), w, h });
      }
      const n = Object.assign({}, t, { id: t.seedId, z: maxZ() + 1 }); delete n.seedId;
      S.items[n.id] = n; S.sel = new Set([n.id]); commit(); setTool('select');
    }
  } else if (g.kind === 'drawlink') {
    const l = S.items.__tmp; delete S.items.__tmp;
    const far = Math.hypot(g.lx - g.sx, g.ly - g.sy) > 8;
    if (l && (far || g.target) && !(g.from.id && g.target === g.from.id)) {
      if (!l.b.id) l.b = { x: r1(l.b.x), y: r1(l.b.y) };
      const n = Object.assign({}, l, { id: l.seedId, z: maxZ() + 1 }); delete n.seedId;
      S.items[n.id] = n; S.sel = new Set([n.id]); commit(); setTool('select');
    }
  }
  else if (g.kind === 'extra') { delete S.items.__tmp; if (g.moved && g.target) addExtra(g.id, g.target); }
  else if (g.kind === 'link') {
    delete S.items.__tmp;
    const far = Math.hypot(g.lx - g.sx, g.ly - g.sy) > 10;
    if ((g.target || far) && !(g.from.id && g.target === g.from.id)) {
      const l = newItem('link', { a: g.from, b: g.target ? { id: g.target } : { x: r1(pt.x), y: r1(pt.y) }, arrow: 'end', label: '' });
      S.sel = new Set([l.id]); commit();
      if (S.tool === 'link') setTool('select');
    }
  } else if (g.kind === 'pen') {
    const t = S.items.__pen; delete S.items.__pen;
    if (t) { newItem('stroke', { x: r1(t.x), y: r1(t.y), w: t.w, h: t.h, pts: t.pts, color: t.color || undefined, width: t.width }); commit(); }
  }
  render();
}
window.addEventListener('pointerup', endGesture);
window.addEventListener('pointercancel', endGesture);
stage.addEventListener('wheel', e => {
  e.preventDefault(); cancelAnimationFrame(camAnim);
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
  if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * k * 0.0105));
  else { S.cam.x -= e.deltaX * k; S.cam.y -= e.deltaY * k; applyCam(); }
}, { passive: false });
stage.addEventListener('dblclick', e => {
  // what is under the pointer: with pointer capture the event itself may be aimed at the stage
  const t = document.elementFromPoint(e.clientX, e.clientY) || e.target;
  if (!stage.contains(t) || t.closest('[data-h],[data-toggle],[data-note]')) return;
  const itEl = t.closest('[data-id]'), pt = s2w(e.clientX, e.clientY);
  const id = itEl ? itEl.dataset.id : sketchShapeAt(pt); // inside a hollow drawing counts as on it
  if (id) {
    const n = S.items[id];
    if (!n || S.editing === id) return;
    // a topic opens its notes (its text: F2, typing, or the title in the panel); other items edit their text
    if (n.type === 'node') openNotes(id, { focus: lastPointer !== 'touch' && !hasNote(n) });
    else if (n.type === 'image') openViewer(n.src);
    else if (!S.readOnly) startEdit(id, { selectAll: true });
    return;
  }
  // on the free canvas: a new mindmap, in the Zeichen-Modus a text, as in Excalidraw
  if (!S.readOnly && S.tool === 'select') createAt(S.mode === 'draw' ? 'text' : 'node', pt);
});

/* ================= text editing ================= */
let editOrig = '', editNew = false;
const readText = tx => tx.innerText.replace(/\r/g, '').replace(/\n$/, '').slice(0, 5000);
function startEdit(id, opts = {}) {
  const n = S.items[id];
  if (!n || S.readOnly || id.startsWith('__') || n.type === 'stroke' || n.type === 'image') return;
  if (n.type === 'link') { if (!isExtra(n)) editLabel(id); return; }
  if (S.editing && S.editing !== id) finishEdit();
  if (M[id] && M[id].hidden) return;
  S.editing = id; S.sel = new Set([id]); editOrig = n.text || ''; editNew = !!opts.isNew;
  draw();
  const el = els[id]; if (!el || !el._tx) { S.editing = null; return; }
  const tx = el._tx;
  try { tx.contentEditable = 'plaintext-only'; } catch (err) {}
  if (tx.contentEditable !== 'plaintext-only') tx.contentEditable = 'true';
  if (opts.replace != null) { tx.textContent = opts.replace; n.text = opts.replace; el._t = n.text; }
  tx.focus({ preventScroll: true });
  const range = document.createRange(); range.selectNodeContents(tx);
  if (!opts.selectAll) range.collapse(false);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
  tx.oninput = () => { const v = readText(tx); n.text = v; el._t = v; el._fit = null; render(); };
  tx.onblur = () => { if (S.editing === id) finishEdit(); };
  tx.onpaste = ev => {
    if (tx.contentEditable === 'plaintext-only') return;
    ev.preventDefault(); document.execCommand('insertText', false, ev.clipboardData.getData('text/plain'));
  };
  render();
}
function finishEdit(mode) {
  const id = S.editing; if (!id) return;
  const n = S.items[id];
  if (n && n.type === 'link') { const inp = document.getElementById('lblEdit'); if (inp) inp._finish(); else S.editing = null; return; }
  S.editing = null;
  const el = els[id];
  if (el && el._tx) {
    const tx = el._tx; tx.oninput = tx.onblur = tx.onpaste = null;
    tx.removeAttribute('contenteditable');
    if (document.activeElement === tx) stage.focus({ preventScroll: true });
    el._t = null; el._fit = null;
  }
  if (n) {
    n.text = (n.text || '').replace(/\s+$/, '');
    if (n.type === 'text' && !n.text.trim()) { deleteIds([id]); S.sel.delete(id); }
    else if (n.type === 'node' && editNew && mode === 'escape' && !n.text && !isRootNode(n)) {
      const p = n.parent; deleteIds([id]); S.sel = new Set(p && S.items[p] ? [p] : []);
    }
  }
  editNew = false;
  try { getSelection().removeAllRanges(); } catch (err) {}
  commit(); render();
}
function editLabel(id) {
  const l = S.items[id], g = l && linkGeom(l); if (!g) return;
  if (S.editing) finishEdit();
  S.editing = id; S.sel = new Set([id]); draw();
  const p = w2s(g.mid.x, g.mid.y), inp = document.createElement('input');
  inp.id = 'lblEdit'; inp.className = 'lbl-edit' + (l.sketch ? ' hand' : ''); inp.value = l.label || ''; inp.placeholder = 'Beschriftung'; inp.maxLength = 200;
  inp.style.left = p.x + 'px'; inp.style.top = p.y + 'px';
  $('#app').appendChild(inp); inp.focus(); inp.select();
  let done = false;
  inp._finish = () => {
    if (done) return; done = true;
    if (S.items[id]) S.items[id].label = inp.value.trim();
    inp.remove(); S.editing = null; commit(); render(); stage.focus({ preventScroll: true });
  };
  inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); inp._finish(); } });
  inp.addEventListener('blur', () => inp._finish());
}

/* ================= keyboard ================= */
const inField = t => t && t.closest && t.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]');
let pasteSeen = false;
window.addEventListener('keydown', e => {
  const mod = e.metaKey || e.ctrlKey, k = e.key;
  if (!viewer.hidden) { if (k === 'Escape') { e.preventDefault(); closeViewer(); } return; }
  if (k === 'Shift' && gesture && gesture.kind === 'nodedrag') { gesture.shift = true; refreshDropHint(); return; }
  if (S.editing) {
    const n = S.items[S.editing]; if (!n || n.type === 'link') return;
    if (k === 'Escape') { e.preventDefault(); finishEdit('escape'); return; }
    if (k === 'Enter' && mod && n.type === 'node') { e.preventDefault(); const id = n.id; finishEdit(); if (S.items[id]) openNotes(id, { focus: 'end' }); return; }
    if (k === 'Enter' && !e.shiftKey && !e.isComposing && (n.type === 'node' || mod)) { e.preventDefault(); finishEdit(); return; }
    if (k === 'Tab' && n.type === 'node') { e.preventDefault(); const id = n.id; finishEdit(); if (S.items[id]) addChild(id); return; }
    return;
  }
  if (inField(e.target)) return;
  if (e.target.closest && e.target.closest('#notes')) { // a button in the notes panel has the focus
    if (k === 'Escape') { closeNotes(); stage.focus({ preventScroll: true }); }
    return;
  }
  if (k === ' ') { e.preventDefault(); if (!spaceDown) { spaceDown = true; stage.classList.add('panning'); } return; }
  const lower = k.length === 1 ? k.toLowerCase() : k;
  if (mod) {
    if (lower === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (lower === 'y') { e.preventDefault(); redo(); }
    else if (lower === 'a') { e.preventDefault(); S.sel = new Set(Object.keys(S.items).filter(id => !id.startsWith('__') && !(M[id] && M[id].hidden))); render(); }
    else if (lower === 'd') { e.preventDefault(); const d = copyData(); if (d) { pasteN = 0; pasteData(d); } }
    else if (k === '=' || k === '+') { e.preventDefault(); zoomBy(1.25); }
    else if (k === '-') { e.preventDefault(); zoomBy(0.8); }
    else if (k === '0') { e.preventDefault(); zoomTo(1); }
    else if (lower === 'c' || lower === 'x') { clip = copyData(); pasteN = 0; if (lower === 'x' && clip) setTimeout(deleteSelection, 0); }
    else if (lower === 'v') { pasteSeen = false; setTimeout(() => { if (!pasteSeen && clip) pasteData(clip); }, 80); }
    else if (k === 'Enter') { // ⌘ Enter: write notes for the selected topic
      e.preventDefault();
      const one = S.sel.size === 1 ? S.items[[...S.sel][0]] : null;
      if (isNode(one)) openNotes(one.id, { focus: 'end' }); else if (notes.open) closeNotes();
    }
    return;
  }
  if (e.shiftKey && e.code === 'Digit1') { e.preventDefault(); fitAll(); return; }
  if (k === 'Escape') {
    if (!$('#help').hidden) { $('#help').hidden = true; return; }
    if (closeMenus()) return;
    if (picking) { endPick(); return; }
    if (gesture) { cancelGesture(); return; }
    if (S.tool !== 'select') { setTool('select'); return; }
    if (notes.open) { closeNotes(); return; }
    S.sel.clear(); render(); return;
  }
  if (k === '?') { e.preventDefault(); toggleHelp(); return; }
  if (S.readOnly) return;
  if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
  const single = S.sel.size === 1 ? S.items[[...S.sel][0]] : null;
  if (single && single.type === 'node') {
    if (k === 'Tab') { e.preventDefault(); addChild(single.id); return; }
    if (k === 'Enter') { e.preventDefault(); addSibling(single.id); return; }
    if (k === 'F2') { e.preventDefault(); startEdit(single.id); return; }
    if (k.startsWith('Arrow')) { e.preventDefault(); navigate(single.id, k); return; }
    if (k.length === 1 && k !== ' ' && !e.altKey) { e.preventDefault(); startEdit(single.id, { replace: k }); return; }
  }
  if (single && single.type === 'image' && k === 'Enter') { e.preventDefault(); openViewer(single.src); return; }
  if (single && (k === 'Enter' || k === 'F2')) { e.preventDefault(); startEdit(single.id); return; }
  if (k.startsWith('Arrow') && S.sel.size) {
    e.preventDefault(); const s = e.shiftKey ? 10 : 1;
    nudge(k === 'ArrowLeft' ? -s : k === 'ArrowRight' ? s : 0, k === 'ArrowUp' ? -s : k === 'ArrowDown' ? s : 0); return;
  }
  // the Zeichen-Modus uses the keys of Excalidraw, numbers included
  const tools = S.mode === 'draw'
    ? { v: 'select', h: 'hand', r: 'rect', d: 'diamond', o: 'ellipse', a: 'arrow', l: 'line', p: 'pen', t: 'text', 1: 'select', 2: 'rect', 3: 'diamond', 4: 'ellipse', 5: 'arrow', 6: 'line', 7: 'pen', 8: 'text' }
    : { v: 'select', h: 'hand', m: 'node', n: 'sticky', t: 'text', r: 'shape', l: 'link', p: 'pen' };
  if (!e.altKey && (lower === 'b' || (S.mode === 'draw' && k === '9'))) { e.preventDefault(); pickImages(); return; }
  if (!e.altKey && tools[lower]) { e.preventDefault(); setTool(tools[lower]); }
});
window.addEventListener('keyup', e => {
  if (e.key === 'Shift' && gesture && gesture.kind === 'nodedrag') { gesture.shift = false; refreshDropHint(); }
  if (e.key === ' ' && spaceDown) { spaceDown = false; if (!(gesture && gesture.kind === 'pan') && S.tool !== 'hand') stage.classList.remove('panning'); }
});
window.addEventListener('blur', () => { spaceDown = false; stage.classList.remove('panning', 'grabbing'); });
function cancelGesture() {
  const g = gesture; gesture = null;
  delete S.items.__tmp; delete S.items.__pen; delete S.items.__draw;
  if (g && ['move', 'resize', 'resize4', 'end', 'bend'].includes(g.kind)) {
    for (const id of Object.keys(S.items)) if (base[id] && JSON.stringify(S.items[id]) !== base[id]) S.items[id] = JSON.parse(base[id]);
  }
  marquee = null; dragView = null; dropHint = null; render();
}
document.addEventListener('copy', e => {
  if (S.editing || inField(e.target) || (getSelection() + '').length) return;
  const d = copyData(); if (!d) return;
  clip = d; pasteN = 0;
  e.clipboardData.setData('text/plain', 'IDEENRAUM:' + JSON.stringify(d)); e.preventDefault();
});
document.addEventListener('cut', e => {
  if (S.editing || inField(e.target) || S.readOnly) return;
  const d = copyData(); if (!d) return;
  clip = d; pasteN = 0;
  e.clipboardData.setData('text/plain', 'IDEENRAUM:' + JSON.stringify(d)); e.preventDefault();
});
document.addEventListener('paste', e => {
  pasteSeen = true;
  if (S.editing || inField(e.target) || S.readOnly) return;
  if (e.target.closest && e.target.closest('#notes, #viewer')) return; // the notes panel handles its own pasting
  const files = imageFilesFrom(e.clipboardData);
  if (files.length) { e.preventDefault(); addImages(files); return; }
  const t = (e.clipboardData && e.clipboardData.getData('text/plain')) || '';
  e.preventDefault();
  if (t.startsWith('IDEENRAUM:')) { try { pasteData(JSON.parse(t.slice(10))); } catch (err) {} }
  else if (t.trim()) pasteText(t);
  else if (clip) pasteData(clip);
});

/* ================= second parent by button ================= */
// "Zweites Oberthema" in the toolbar, then a tap on the topic: works without a keyboard (iPad, phone).
function startPick(id) {
  const n = S.items[id]; if (!isNode(n) || isRootNode(n) || S.readOnly) return;
  picking = { id, target: null };
  $('#pickText').textContent = `Tippe auf das zweite Oberthema für ${quoted(n)}.`;
  $('#pickbar').hidden = false; stage.classList.add('picking');
  render();
}
function endPick() {
  if (!picking) return;
  picking = null; $('#pickbar').hidden = true; stage.classList.remove('picking');
  render();
}
$('#pickCancel').addEventListener('click', () => { endPick(); stage.focus({ preventScroll: true }); });

/* ================= greyed-out topics ================= */
// Topics marked as less important (dim) are drawn grey, together with their subtopics. The switch in
// the top bar shows them normally for a while, e.g. for an export; the marks themselves stay.
function setDimOff(v) { dimOff = !!v; render(); }
function updateDimBtn() {
  const b = $('#dimBtn');
  let any = false;
  for (const k in S.items) { const n = S.items[k]; if (n.type === 'node' && n.dim) { any = true; break; } }
  if (b.hidden === any) b.hidden = !any;
  if (b.classList.contains('on') !== dimOff) {
    b.classList.toggle('on', dimOff);
    b.title = dimOff ? 'Unwichtige Themen wieder ausgrauen' : 'Ausgegraute Themen normal anzeigen (z. B. für den Export)';
  }
}
$('#dimBtn').addEventListener('click', () => {
  setDimOff(!dimOff);
  toast(dimOff ? 'Ausgegraute Themen werden jetzt normal angezeigt.' : 'Unwichtige Themen sind wieder ausgegraut.');
});

/* ================= context toolbar ================= */
const ctx = $('#ctx');
const IC = {
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  front: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" fill="currentColor" fill-opacity=".25"/><path d="M15 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h4"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M15 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h4V9Z" fill="currentColor" fill-opacity=".25"/><rect x="9" y="9" width="11" height="11" rx="2"/></svg>',
  view: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/></svg>',
  child: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="9" width="7" height="6" rx="1.5"/><path d="M10 12h4M18 9v6M15 12h6"/></svg>',
  fold: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 9 4-4 4 4M8 15l4 4 4-4"/></svg>',
  unfold: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 5 4 4 4-4M8 19l4-4 4 4"/></svg>',
  arrowEnd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M14 7l5 5-5 5"/></svg>',
  arrowBoth: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16M15 7l5 5-5 5M9 7l-5 5 5 5"/></svg>',
  arrowNone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 12h16"/></svg>',
  curve: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 18C10 18 14 6 20 6"/></svg>',
  straight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 18 20 6"/></svg>',
  dash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12h4M10 12h4M17 12h4"/></svg>',
  label: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6V4.5h14V6M12 4.5V19M9 19h6"/></svg>',
  rect: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="6" width="16" height="12" rx="2"/></svg>',
  ellipse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="8.5" ry="6.5"/></svg>',
  diamond: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3.5 20.5 12 12 20.5 3.5 12Z"/></svg>',
  relayout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/></svg>',
  notes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  extra: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="6" r="2"/><circle cx="5" cy="18" r="2"/><rect x="15" y="9" width="6" height="6" rx="1.5"/><path d="M7 6c4.5 0 3.5 6 8 6M7 18c4.5 0 3.5-6 8-6"/></svg>',
  swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/></svg>',
  anki: '<img class="anki-ico" src="anki.svg" alt="" draggable="false">',
  dim: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 0 0 17Z" fill="currentColor" stroke="none"/></svg>',
};
const hasOffsets = ids => ids.some(id => S.items[id] && S.items[id].type === 'node' && subtreeIds(id).some(x => S.items[x] && (S.items[x].dx || S.items[x].dy)));
const swatch = (c, on, act, title) => `<button class="sw${on ? ' on' : ''}" style="--c:${c}" data-act="${act}" title="${title || ''}" aria-label="${title || 'Farbe'}"></button>`;
const ibtn = (act, icon, title, on) => `<button class="btn${on ? ' on' : ''}" data-act="${act}" title="${title}" aria-label="${title}"${on ? ' style="background:var(--accent-soft);color:var(--accent)"' : ''}>${IC[icon]}</button>`;
let ctxKey = '';
function updateCtx() {
  const ids = [...S.sel].filter(id => S.items[id]);
  const show = ids.length && !S.editing && !(gesture && gesture.kind !== 'pinch') && !S.readOnly;
  if (!show) { if (!ctx.hidden) ctx.hidden = true; ctxKey = ''; return; }
  // a Zusatz-Ast gets its own buttons; drawings get theirs, their look is set in the style panel
  const kindOf = n => isExtra(n) ? 'extra' : styleable(n) ? 'draw' : n.type;
  const items = ids.map(id => S.items[id]), types = new Set(items.map(kindOf));
  const one = items.length === 1 ? items[0] : null, t = types.size === 1 ? kindOf(items[0]) : 'mixed';
  const moved = t === 'node' && hasOffsets(ids);
  const key = ids.join(',') + '|' + t + '|' + items.map(n => [n.color, n.shape, n.arrow, n.style, n.dash, n.size, n.collapsed, n.anki, n.dim, !!n.bend].join(':')).join(';') + (one && M[one.id] ? M[one.id].kids.length + ':' + M[one.id].depth : '') + (moved ? '|moved' : '') + (notes.open ? '|notes' : '') + (picking ? '|pick' : '');
  if (key !== ctxKey) {
    ctxKey = key; let h = '';
    if (t === 'node') {
      const cur = one ? one.color : null;
      h += swatch('var(--root-bg)', !cur, 'color:', one && M[one.id] && M[one.id].depth === 0 ? 'Standard' : 'Automatisch');
      for (const c of BRANCH) h += swatch(c, cur === c, 'color:' + c);
      if (one) {
        h += '<div class="sep"></div>' + ibtn('child', 'child', 'Unterthema hinzufügen (Tab)');
        if (!isRootNode(one)) h += ibtn('extra', 'extra', `Zweites Oberthema wählen (oder mit ${isMac ? '⌥' : 'Alt'} ziehen)`, !!picking);
        if (M[one.id] && M[one.id].kids.length) h += ibtn('fold', one.collapsed ? 'unfold' : 'fold', one.collapsed ? 'Aufklappen' : 'Zuklappen');
        h += ibtn('notes', 'notes', notes.open ? 'Notizen schließen' : 'Notizen (Doppelklick)', notes.open);
      } else h += '<div class="sep"></div>';
      const anki = items.every(n => n.anki);
      h += ibtn('anki', 'anki', anki ? 'Anki-Markierung entfernen' : 'In Anki markieren', anki);
      const dim = items.every(n => n.dim);
      h += ibtn('dim', 'dim', dim ? 'Nicht mehr ausgrauen' : 'Ausgrauen: unwichtig, samt Unterthemen', dim);
      if (moved) h += ibtn('relayout', 'relayout', 'Anordnung zurücksetzen');
    } else if (t === 'draw') {
      if (one && one.type === 'link') { h += ibtn('label', 'label', 'Beschriftung (Doppelklick)'); if (one.bend) h += ibtn('straight', 'straight', 'Gerade machen'); }
      else if (one && one.type === 'shape') h += ibtn('edit', 'label', 'Text hineinschreiben (Doppelklick)');
    } else if (t === 'extra') {
      if (one) h += ibtn('swap', 'swap', 'Zum Hauptast machen: Das Thema wandert hierher');
    } else if (t === 'image') {
      if (one && one.src) h += ibtn('view', 'view', 'Groß anzeigen (Doppelklick)');
    } else if (t === 'sticky' || t === 'shape') {
      for (const c of STICKY) h += swatch(c, items.every(n => n.color === c), 'color:' + c);
      if (t === 'shape') { h += '<div class="sep"></div>'; for (const s of ['rect', 'ellipse', 'diamond']) h += ibtn('shape:' + s, s, { rect: 'Rechteck', ellipse: 'Ellipse', diamond: 'Raute' }[s], items.every(n => (n.shape || 'rect') === s)); }
    } else if (t === 'text' || t === 'stroke' || t === 'link') {
      h += swatch(t === 'link' ? 'var(--link)' : 'var(--ink)', items.every(n => !n.color), 'color:', 'Standard');
      for (const c of BRANCH.slice(0, 7)) h += swatch(c, items.every(n => n.color === c), 'color:' + c);
      if (t === 'text') {
        h += '<div class="sep"></div>';
        for (const [s, lab] of [[16, 'S'], [24, 'M'], [36, 'L'], [56, 'XL']]) h += `<button class="btn" data-act="size:${s}" title="Schriftgröße ${lab}"${items.every(n => (n.size || 20) === s) ? ' style="background:var(--accent-soft);color:var(--accent)"' : ''}>${lab}</button>`;
      }
      if (t === 'link') {
        const ar = one ? (one.arrow || 'end') : null;
        h += '<div class="sep"></div>' + ibtn('arrow', ar === 'both' ? 'arrowBoth' : ar === 'none' ? 'arrowNone' : 'arrowEnd', 'Pfeilspitzen wechseln');
        h += ibtn('style', one && one.style === 'straight' ? 'straight' : 'curve', 'Gerade / geschwungen');
        h += ibtn('dash', 'dash', 'Gestrichelt', items.every(n => n.dash));
        if (one) h += ibtn('label', 'label', 'Beschriftung');
      }
    }
    if (t !== 'node' && t !== 'link' && t !== 'extra') h += (h ? '<div class="sep"></div>' : '') + ibtn('front', 'front', 'Nach vorne') + ibtn('back', 'back', 'Nach hinten');
    h += (h ? '<div class="sep"></div>' : '') + `<button class="btn danger" data-act="delete" title="Löschen (Entf)" aria-label="Löschen">${IC.trash}</button>`;
    ctx.innerHTML = h;
  }
  if (ctx.hidden) ctx.hidden = false;
  let b = selBounds(ids); if (!b) { ctx.hidden = true; return; }
  const p1 = w2s(b.x, b.y), p2 = w2s(b.x + b.w, b.y + b.h), a = viewArea();
  const cw = ctx.offsetWidth, ch = ctx.offsetHeight;
  let x = (p1.x + p2.x) / 2 - cw / 2, y = p1.y - ch - 46;
  if (y < 70) y = p2.y + 46;
  if (y + ch > a.y1 - 70) y = Math.max(70, p1.y - ch - 46);
  ctx.style.left = clamp(x, 12, a.x1 - cw - 12) + 'px'; ctx.style.top = clamp(y, 64, a.y1 - ch - 12) + 'px';
}
ctx.addEventListener('pointerdown', e => e.stopPropagation());
ctx.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b || S.readOnly) return;
  const act = b.dataset.act, ids = [...S.sel].filter(id => S.items[id]), items = ids.map(id => S.items[id]);
  if (act.startsWith('color:')) { const c = act.slice(6); for (const n of items) { if (c) n.color = c; else delete n.color; } if (items.length === 1 && items[0].type === 'sticky' && c) S.stickyColor = c; }
  else if (act.startsWith('shape:')) { for (const n of items) n.shape = act.slice(6); S.shapeKind = act.slice(6); }
  else if (act.startsWith('size:')) { for (const n of items) n.size = +act.slice(5); }
  else if (act === 'arrow') { for (const n of items) n.arrow = { end: 'both', both: 'none', none: 'end' }[n.arrow || 'end']; }
  else if (act === 'style') { for (const n of items) { if (n.style === 'straight') delete n.style; else n.style = 'straight'; } }
  else if (act === 'dash') { const on = !items.every(n => n.dash); for (const n of items) { if (on) n.dash = true; else delete n.dash; } }
  else if (act === 'label') { editLabel(ids[0]); return; }
  else if (act === 'straight') { for (const n of items) delete n.bend; }
  else if (act === 'edit') { startEdit(ids[0], { selectAll: true }); return; }
  else if (act === 'child') { addChild(ids[0]); return; }
  else if (act === 'extra') { if (picking) endPick(); else startPick(ids[0]); return; }
  else if (act === 'swap') { swapExtra(items[0]); return; }
  else if (act === 'fold') { toggleCollapse(ids[0]); return; }
  else if (act === 'anki') { const on = !items.every(n => n.anki); for (const n of items) { if (on) n.anki = true; else delete n.anki; } }
  else if (act === 'dim') {
    const on = !items.every(n => n.dim);
    for (const n of items) { if (on) n.dim = true; else delete n.dim; }
    if (on && dimOff) setDimOff(false); // show what just happened
  }
  else if (act === 'notes') { if (notes.open) closeNotes(); else openNotes(ids[0], { focus: lastPointer !== 'touch' }); return; }
  else if (act === 'relayout') { for (const id of ids) for (const x of subtreeIds(id)) { const n = S.items[x]; if (n) { delete n.dx; delete n.dy; } } }
  else if (act === 'front') { let z = maxZ(); for (const n of [...items].sort((a, b) => (a.z || 0) - (b.z || 0))) n.z = ++z; }
  else if (act === 'back') { let z = minZ(); for (const n of [...items].sort((a, b) => (b.z || 0) - (a.z || 0))) n.z = --z; }
  else if (act === 'view') { openViewer(items[0].src); return; }
  else if (act === 'delete') { deleteSelection(); return; }
  commit(); render();
});

/* ================= tool flyout ================= */
const flyout = $('#flyout');
function openFlyout(tool) {
  const btn = document.querySelector(`.tool[data-tool="${tool}"]`); if (!btn) return;
  let h = '';
  if (tool === 'sticky') for (const c of STICKY) h += swatch(c, S.stickyColor === c, 'sticky:' + c, 'Haftnotiz-Farbe');
  if (tool === 'shape') for (const s of ['rect', 'ellipse', 'diamond']) h += ibtn('shape:' + s, s, { rect: 'Rechteck', ellipse: 'Ellipse', diamond: 'Raute' }[s], S.shapeKind === s);
  if (tool === 'pen') { h += swatch('var(--ink)', !S.penColor, 'pen:', 'Standard'); for (const c of BRANCH.slice(0, 7)) h += swatch(c, S.penColor === c, 'pen:' + c, 'Stiftfarbe'); }
  if (!h) return;
  flyout.innerHTML = h; flyout.hidden = false;
  const r = btn.getBoundingClientRect(), fr = flyout.getBoundingClientRect();
  if (innerWidth <= 640) { flyout.style.left = r.right + 8 + 'px'; flyout.style.top = clamp(r.top, 8, innerHeight - fr.height - 8) + 'px'; }
  else { flyout.style.left = r.right + 10 + 'px'; flyout.style.top = r.top + r.height / 2 - fr.height / 2 + 'px'; }
}
function closeFlyout() { flyout.hidden = true; }
flyout.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const [kind, v] = b.dataset.act.split(':');
  if (kind === 'sticky') S.stickyColor = v;
  if (kind === 'shape') S.shapeKind = v;
  if (kind === 'pen') S.penColor = v || null;
  openFlyout(S.tool);
});

/* ================= style panel (Zeichen-Modus, since 1.6.0) ================= */
// Like the panel in Excalidraw: shows the look of the selected drawings, or of the next one while a drawing
// tool is on. A change applies to the selection and becomes the style of the next drawing as well.
const stylePanel = $('#stylePanel');
let styleKey = '', styleCollapsed = lsGet('styleCollapsed');
if (typeof styleCollapsed !== 'boolean') styleCollapsed = innerWidth <= 640; // phones: folded until asked for
const STYLE_PROPS = ['stroke', 'bg', 'fill', 'lw', 'line', 'rough', 'sharp', 'arrow', 'font', 'size'];
const MIXED = '*';
const styleTargets = () => [...S.sel].map(id => S.items[id]).filter(n => n && !n.id.startsWith('__') && styleable(n));
/** What the active drawing tool would make, as a pretend item, so the panel can show its style. */
function toolItem(t) {
  if (t === 'rect' || t === 'diamond' || t === 'ellipse') return Object.assign({ type: 'shape', shape: t }, drawProps('shape', t));
  if (t === 'arrow' || t === 'line') return Object.assign({ type: 'link', noHeads: t === 'line' }, drawProps('link', t));
  if (t === 'text') return Object.assign({ type: 'text' }, drawProps('text'));
  if (t === 'pen') return { type: 'stroke', color: S.draw.stroke, width: PEN_W[S.draw.lw] };
  return null;
}
/** A style setting of an item, or undefined when the item has no such setting. */
function styleValue(n, prop) {
  const t = n.type, shape = t === 'shape', link = t === 'link', text = t === 'text';
  if (prop === 'stroke') return (shape ? n.stroke : n.color) || null;
  if (prop === 'bg') return shape ? n.color || null : undefined;
  if (prop === 'fill') return shape && n.color ? n.fill || 'hatch' : undefined;
  if (prop === 'lw') return shape || link ? n.lw || 2 : t === 'stroke' ? ((n.width || 3) <= 2 ? 1 : (n.width || 3) <= 4 ? 2 : 4) : undefined;
  if (prop === 'line') return shape || link ? lineStyle(n) : undefined;
  if (prop === 'rough') return shape || link ? n.rough ?? 1 : undefined;
  if (prop === 'sharp') return shape && (n.shape || 'rect') === 'rect' ? !!n.sharp : undefined;
  if (prop === 'arrow') return link && !n.noHeads ? n.arrow || 'end' : undefined;
  if (prop === 'font') return shape || text ? n.font || 'hand' : undefined;
  if (prop === 'size') return shape || text ? n.size || 20 : undefined;
  return undefined;
}
function setStyle(n, prop, v) {
  const t = n.type, shape = t === 'shape', link = t === 'link', text = t === 'text';
  const put = (k, val, plain) => { if (val === null || val === plain || val === false) delete n[k]; else n[k] = val; };
  if (prop === 'stroke') put(shape ? 'stroke' : 'color', v, null);
  else if (prop === 'bg') { if (shape) put('color', v, null); }
  else if (prop === 'fill') { if (shape) put('fill', v, 'hatch'); }
  else if (prop === 'lw') { if (shape || link) put('lw', v, 2); else if (t === 'stroke') n.width = PEN_W[v] || 3; }
  else if (prop === 'line') { if (shape || link) { put('line', v, null); delete n.dash; } }
  else if (prop === 'rough') { if (shape || link) put('rough', v, 1); }
  else if (prop === 'sharp') { if (shape && (n.shape || 'rect') === 'rect') put('sharp', v, false); }
  else if (prop === 'arrow') { if (link) n.arrow = v; }
  else if (prop === 'font') { if (shape || text) put('font', v, 'hand'); }
  else if (prop === 'size') { if (text) n.size = v; else if (shape) put('size', v, 20); }
}
function applyStyle(prop, v) {
  const noHeads = prop === 'arrow' && v === 'none'; // only for the selection: the arrow tool keeps making arrows
  if (!DRAW_OK[prop] || !(DRAW_OK[prop](v) || noHeads)) return;
  if (!noHeads) { S.draw[prop] = v; lsSet('draw', S.draw); }
  const targets = styleTargets();
  for (const n of targets) setStyle(n, prop, v);
  if (targets.length) commit();
  render();
}
const STYLE_IC = (() => {
  const s = (body, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const box = '<rect x="4" y="4" width="16" height="16" rx="3"/>', hatch = '<path d="M4.5 11.5l7-7M4.5 18.5l14-14M11.5 19.5l8-8" stroke-width="1.2"/>';
  return {
    hatch: s(box + hatch), cross: s(box + hatch + '<path d="M12.5 4.5l7 7M5.5 4.5l14 14M4.5 11.5l8 8" stroke-width="1.2"/>'),
    solid: s('<rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor"/>'),
    lw1: s('<path d="M5 12h14"/>', 1.2), lw2: s('<path d="M5 12h14"/>', 2.6), lw4: s('<path d="M5 12h14"/>', 4.8),
    solidLine: s('<path d="M4 12h16"/>', 2), dash: s('<path d="M4 12h16" stroke-dasharray="4.5 3.5"/>', 2), dot: s('<path d="M4.5 12h15" stroke-dasharray="0.01 4.4"/>', 2.8),
    rough0: s('<path d="M4 17C9 16 14 11 20 7"/>'), rough1: s('<path d="M4 17c3-.8 5-2.6 7.5-4.6S16.5 8.6 20 7.6M4.6 16c3.4-.4 5.4-3.2 8-4.8s4.6-3 7-3.6" stroke-width="1.3"/>'),
    rough2: s('<path d="M4 17.5c1.7-2.6 2.6.6 4.2-2.2s2.4.4 4-2.4 2.4.2 4-2.4 2.2 0 3.8-2.5"/>', 1.6),
    round: s('<path d="M6 19v-6.5A6.5 6.5 0 0 1 12.5 6H19"/>', 2), sharp: s('<path d="M6 19V6h13"/>', 2),
    chevron: s('<path d="m7 10 5 5 5-5"/>', 2),
  };
})();
function updateStylePanel() {
  const live = !!S.boardId && !S.readOnly;
  const targets = live ? styleTargets() : [];
  const tool = !targets.length && live && S.mode === 'draw' ? toolItem(S.tool) : null;
  const items = targets.length ? targets : tool ? [tool] : [];
  if (!items.length) { if (!stylePanel.hidden) stylePanel.hidden = true; styleKey = ''; return; }
  const vals = {};
  for (const p of STYLE_PROPS) {
    let v;
    for (const n of items) { const x = styleValue(n, p); if (x === undefined) continue; if (v === undefined) v = x; else if (v !== x) { v = MIXED; break; } }
    vals[p] = v;
  }
  if (stylePanel.hidden) stylePanel.hidden = false;
  const key = JSON.stringify([styleCollapsed, STYLE_PROPS.map(p => (vals[p] === undefined ? '-' : vals[p]))]);
  if (key === styleKey) return;
  styleKey = key;
  const on = (p, v) => vals[p] === v;
  const attrs = (p, v, title) => `data-st="${p}" data-v='${JSON.stringify(v)}' title="${title}" aria-label="${title}" aria-pressed="${on(p, v)}"`;
  const opt = (p, v, icon, title) => `<button class="btn st-o${on(p, v) ? ' on' : ''}" ${attrs(p, v, title)}>${icon}</button>`;
  const sw = (p, v, c, title, cls = '') => `<button class="sw${cls}${on(p, v) ? ' on' : ''}" style="--c:${c}" ${attrs(p, v, title)}></button>`;
  const sec = (p, title, body) => (vals[p] === undefined ? '' : `<div class="st-sec"><div class="st-h">${title}</div><div class="st-row">${body}</div></div>`);
  stylePanel.classList.toggle('collapsed', styleCollapsed);
  let h = `<button class="st-head" type="button" data-stt="1" aria-expanded="${!styleCollapsed}" title="${styleCollapsed ? 'Stil aufklappen' : 'Stil einklappen'}"><span>Stil</span>${STYLE_IC.chevron}</button>`;
  if (!styleCollapsed) {
    h += sec('stroke', 'Strich', sw('stroke', null, 'var(--ink)', 'Standard') + INK.map((c, i) => sw('stroke', c, inkOf(c), INK_NAMES[i])).join(''));
    h += sec('bg', 'Hintergrund', sw('bg', null, 'var(--surface)', 'Kein Hintergrund', ' none') + BG.map((c, i) => sw('bg', c, c, BG_NAMES[i])).join(''));
    h += sec('fill', 'Füllung', opt('fill', 'hatch', STYLE_IC.hatch, 'Schraffiert') + opt('fill', 'cross', STYLE_IC.cross, 'Kreuzschraffiert') + opt('fill', 'solid', STYLE_IC.solid, 'Voll'));
    h += sec('lw', 'Strichstärke', opt('lw', 1, STYLE_IC.lw1, 'Dünn') + opt('lw', 2, STYLE_IC.lw2, 'Mittel') + opt('lw', 4, STYLE_IC.lw4, 'Dick'));
    h += sec('line', 'Strichart', opt('line', null, STYLE_IC.solidLine, 'Durchgezogen') + opt('line', 'dash', STYLE_IC.dash, 'Gestrichelt') + opt('line', 'dot', STYLE_IC.dot, 'Gepunktet'));
    h += sec('rough', 'Linienführung', opt('rough', 0, STYLE_IC.rough0, 'Sauber') + opt('rough', 1, STYLE_IC.rough1, 'Skizzenhaft') + opt('rough', 2, STYLE_IC.rough2, 'Sehr skizzenhaft'));
    h += sec('sharp', 'Ecken', opt('sharp', false, STYLE_IC.round, 'Rund') + opt('sharp', true, STYLE_IC.sharp, 'Spitz'));
    h += sec('arrow', 'Pfeilspitzen', opt('arrow', 'none', IC.arrowNone, 'Keine') + opt('arrow', 'end', IC.arrowEnd, 'Am Ende') + opt('arrow', 'both', IC.arrowBoth, 'An beiden Enden'));
    h += sec('font', 'Schrift', opt('font', 'hand', '<span class="st-aa hand">Aa</span>', 'Handschrift') + opt('font', 'normal', '<span class="st-aa">Aa</span>', 'Normal'));
    h += sec('size', 'Schriftgröße', [[16, 'S', 'Klein'], [20, 'M', 'Mittel'], [28, 'L', 'Groß'], [36, 'XL', 'Sehr groß']].map(([v, l, t]) => opt('size', v, l, t)).join(''));
  }
  stylePanel.innerHTML = h;
}
stylePanel.addEventListener('pointerdown', e => e.stopPropagation());
stylePanel.addEventListener('click', e => {
  if (e.target.closest('[data-stt]')) { styleCollapsed = !styleCollapsed; lsSet('styleCollapsed', styleCollapsed); updateStylePanel(); return; }
  const b = e.target.closest('[data-st]'); if (!b || S.readOnly) return;
  let v; try { v = JSON.parse(b.dataset.v); } catch (err) { return; }
  applyStyle(b.dataset.st, v);
  stage.focus({ preventScroll: true });
});

/* ================= pictures ================= */
// Pictures are stored on the server, one file each (see /api/images). Big photos are made
// smaller in the browser first: the longest side becomes 2560 pixels at most.
const MB = 1024 * 1024;
const imageUrl = id => '/api/images/' + id;
class UserError extends Error {}
const isImageFile = f => !!f && (/^image\//.test(f.type || '') || (!f.type && /\.(png|jpe?g|gif|webp|heic|heif|avif|bmp)$/i.test(f.name || '')));
/** Picture files from a paste or a drop. Text copied from Word or Pages often brings a picture of itself: then the text wins. */
function imageFilesFrom(dt) {
  if (!dt) return [];
  let files = [...(dt.files || [])];
  if (!files.length && dt.items) for (const it of dt.items) if (it.kind === 'file') { const f = it.getAsFile(); if (f) files.push(f); }
  files = files.filter(isImageFile);
  if (!files.length) return [];
  const text = ((dt.getData && dt.getData('text/plain')) || '').trim();
  const nameLike = /^[^\s/\\]+\.(png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?)$/i.test(text) || files.some(f => f.name === text);
  if (text && !nameLike && !/^(https?|file):\/\/\S+$/i.test(text)) {
    const html = (dt.getData && dt.getData('text/html')) || '';
    if (!/^\s*(<meta[^>]*>\s*)?<img\b[^>]*>\s*$/i.test(html)) return [];
  }
  return files;
}
const canvasBlob = (cv, type, q) => new Promise(r => { try { cv.toBlob(r, type, q); } catch (e) { r(null); } });
function isOpaque(c, w, h) {
  try { const d = c.getImageData(0, 0, w, h).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return false; return true; }
  catch (e) { return false; }
}
/** Read a picture file, make it smaller if needed. Returns {blob, w, h}. */
async function prepareImage(file) {
  if (file.size > 80 * MB) throw new UserError('Das Bild ist zu groß (über 80 MB).');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch (e) {
      throw new UserError(/hei[cf]/i.test((file.type || '') + (file.name || ''))
        ? 'HEIC-Fotos kann dieser Browser nicht öffnen. Bitte als JPG speichern oder Safari nehmen.'
        : 'Dieses Bild kann der Browser nicht öffnen.');
    }
    const w = img.naturalWidth || 800, h = img.naturalHeight || 600;
    const keep = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)
      && file.size <= (file.type === 'image/gif' ? 10 * MB : 3 * MB) && Math.max(w, h) <= 4096;
    if (keep) return { blob: file, w, h };
    let k = Math.min(1, 2560 / Math.max(w, h));
    for (let attempt = 0; attempt < 5; attempt++, k *= 0.75) {
      const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
      const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
      const c = cv.getContext('2d');
      c.drawImage(img, 0, 0, cw, ch);
      const opaque = file.type === 'image/jpeg' || isOpaque(c, cw, ch);
      let blob = await canvasBlob(cv, opaque ? 'image/jpeg' : 'image/webp', 0.86);
      if (!blob || (!opaque && blob.type !== 'image/webp')) blob = await canvasBlob(cv, 'image/png');
      if (blob && blob.size <= LIMITS.imageBytes) return { blob, w: cw, h: ch };
    }
    throw new UserError('Das Bild ist zu groß.');
  } finally { URL.revokeObjectURL(url); }
}
async function uploadImage(blob) {
  const r = await api('POST', '/api/images', blob);
  if (!r || !IMAGE_RE.test(r.id)) throw new HttpError(500, 'Unerwartete Antwort vom Server');
  return r.id;
}
/** Load a picture into the browser cache, so swapping it in does not flicker. */
const preloadImage = url => new Promise(resolve => { const im = new Image(); im.onload = im.onerror = () => resolve(im); im.src = url; });
const imageError = e => e instanceof UserError ? e.message : 'Das Bild konnte nicht hochgeladen werden: ' + (e && e.message || 'unbekannter Fehler');
/** Size on the canvas: about half the screen, never larger than the picture itself. */
function imageSize(w, h) {
  const a = viewArea(), max = clamp(Math.min(a.x1 - a.x0, a.y1 - a.y0) * 0.55 / S.cam.z, 120, 800);
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(8, r1(w * k)), h: Math.max(8, r1(h * k)) };
}
/** Put pictures on the canvas, centred on `at` (world coordinates) or on the visible area. */
async function addImages(files, at) {
  if (S.readOnly || !S.boardId || !files.length) return;
  const board = S.boardId, ids = [], list = files.slice(0, 20);
  if (files.length > list.length) toast(`Es werden die ersten ${list.length} Bilder eingefügt.`);
  const a = viewArea(), c = at || s2w((a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2);
  let x0 = null, x = 0, y = 0, rowH = 0, col = 0;
  for (const f of list) {
    let p;
    try { p = await prepareImage(f); } catch (e) { toast(imageError(e), 5000); continue; }
    if (S.boardId !== board) return;
    const sz = imageSize(p.w, p.h);
    if (x0 === null) { x0 = x = r1(c.x - sz.w / 2); y = r1(c.y - sz.h / 2); }
    else if (col === 4) { col = 0; x = x0; y = r1(y + rowH + 24); rowH = 0; } // four in a row
    const tmp = { id: '__up' + uid(), type: 'image', x, y, w: sz.w, h: sz.h, src: '', local: URL.createObjectURL(p.blob), z: maxZ() + 1 };
    x = r1(x + sz.w + 24); rowH = Math.max(rowH, sz.h); col++;
    S.items[tmp.id] = tmp; render();
    uploads++; Server.status();
    let id = null;
    try { id = await uploadImage(p.blob); await preloadImage(imageUrl(id)); }
    catch (e) { toast(imageError(e), 5000); }
    finally { uploads--; Server.status(); }
    const t = S.items[tmp.id]; delete S.items[tmp.id];
    setTimeout(() => URL.revokeObjectURL(tmp.local), 1000);
    if (!id || !t || S.boardId !== board) { render(); continue; }
    const n = newItem('image', { x: t.x, y: t.y, w: t.w, h: t.h, src: id });
    ids.push(n.id); S.sel = new Set(ids); setTool('select'); commit(); render();
  }
}
const imageFile = $('#imageFile');
let pickFor = null;
/** Open the file chooser. `target` is a spot in the notes, otherwise the pictures go onto the canvas. */
function pickImages(target) {
  if (S.readOnly || !S.boardId) return;
  pickFor = target || null; imageFile.value = ''; imageFile.click();
}
imageFile.addEventListener('change', () => {
  const files = [...imageFile.files].filter(isImageFile), t = pickFor;
  imageFile.value = ''; pickFor = null;
  if (!files.length) return;
  if (t && t.notes) insertNoteImages(files, t); else addImages(files);
});
// drag pictures from Finder, Explorer or the photo library onto the canvas or into the notes
const dragHasFiles = e => !!(e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files'));
function markDrop(el) { el.classList.add('drop-on'); clearTimeout(el._dropT); el._dropT = setTimeout(() => el.classList.remove('drop-on'), 160); }
window.addEventListener('dragover', e => {
  if (!dragHasFiles(e)) return;
  e.preventDefault(); // never let the browser open the file instead
  const inNotes = e.target.closest && e.target.closest('#notes');
  const ok = !S.readOnly && !!S.boardId && (inNotes ? !!notes.id : stage.contains(e.target));
  e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
  if (ok) markDrop(inNotes ? notesEl : stage);
});
window.addEventListener('drop', e => {
  if (!dragHasFiles(e)) return;
  e.preventDefault();
  if (S.readOnly || !S.boardId) return;
  const inNotes = e.target.closest && e.target.closest('#notes');
  if (!inNotes && !stage.contains(e.target)) return;
  const files = imageFilesFrom(e.dataTransfer);
  if (!files.length) { toast('Hier lassen sich Bilder ablegen (PNG, JPG, GIF oder WebP).', 4000); return; }
  if (inNotes) { if (notes.id) insertNoteImages(files, dropSpot(e.target)); return; }
  addImages(files, s2w(e.clientX, e.clientY));
});
/* ---- full-size view ---- */
const viewer = $('#viewer'), viewerImg = $('#viewerImg');
let viewerBack = null;
function openViewer(id) {
  if (!IMAGE_RE.test(id || '')) return;
  viewerBack = document.activeElement;
  viewerImg.src = imageUrl(id); $('#viewerOpen').href = imageUrl(id);
  viewer.hidden = false; $('#viewerClose').focus({ preventScroll: true });
}
function closeViewer() {
  if (viewer.hidden) return false;
  viewer.hidden = true; viewerImg.removeAttribute('src');
  const b = viewerBack; viewerBack = null;
  if (b && b.isConnected && b !== document.body && b.focus) b.focus({ preventScroll: true }); else stage.focus({ preventScroll: true });
  return true;
}
viewer.addEventListener('click', e => { if (!e.target.closest('#viewerOpen')) closeViewer(); });
viewer.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeViewer(); } });
async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer()); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function base64ToBlob(b64, type) {
  const s = atob(b64), bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Blob([bytes], { type });
}

/* ================= notes panel ================= */
// Notes belong to mindmap topics (field `note`). The panel shows the notes of the
// selected topic and follows the selection while it is open, so a click on another
// topic shows that topic's notes. Changes are saved a moment after typing stops.
// A picture in a note is a line of its own (NOTE_IMAGE_LINE). The panel shows the note as
// blocks of text with the pictures in between; every text block is a textarea of its own.
const notesEl = $('#notes'), notesTitle = $('#notesTitle'), notesFlow = $('#notesFlow'), notesPath = $('#notesPath'),
      notesBody = $('#notesBody'), notesEmpty = $('#notesEmpty'), notesFoot = $('#notesFoot'), notesImage = $('#notesImage');
const NOTE_ICON = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3.5h6M3 6h6M3 8.5h3.5"/></svg>';
const X_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M7 7l10 10M17 7 7 17"/></svg>';
const notes = { open: false, id: null, dirty: false, touched: false, timer: 0, since: 0, rect: null, pathKey: '', color: '',
                placeholder: '', caret: null, picUndo: false, flowW: 0 };
let lastPointer = 'mouse';
notesTitle.maxLength = LIMITS.textLength;
function hasNote(n) { return !!(n && typeof n.note === 'string' && n.note.trim()); }
const shortText = s => { const t = String(s || '').split('\n')[0].trim(); return t.length > 40 ? t.slice(0, 38) + '…' : t; };
function notesTarget() {
  if (S.sel.size !== 1) return null;
  const id = [...S.sel][0], n = S.items[id];
  return isNode(n) && !(M[id] && M[id].hidden) ? id : null;
}
/** While someone types in the panel or a picture is on its way, changes from other devices must not overwrite the topic. */
function notesBusy(id) { return notes.open && notes.id === id && (notes.dirty || notesEl.contains(document.activeElement) || flowPending()); }
function measureNotes() {
  const el = notesEl;
  notes.rect = notes.open && !el.hidden ? { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight } : null;
  if (notes.rect && !notesBody.hidden) {
    fitNotesTitle();
    if (notesFlow.clientWidth !== notes.flowW) { notes.flowW = notesFlow.clientWidth; fitSegs(); } // new width, new line breaks
  }
}
function openNotes(id, opts = {}) {
  if (id && S.items[id]) S.sel = new Set([id]);
  notes.open = true; notesEl.hidden = false; measureNotes();
  draw(); // fill the panel now, so the topic can be moved out from under it
  const t = notesTarget();
  if (t) ensureVisible(t, true);
  if (opts.focus && t && !S.readOnly) {
    const list = segs();
    if (opts.focus === 'end') focusSeg(list[list.length - 1], 'end'); else focusSeg(list[0], 0);
  }
}
function closeNotes() {
  if (!notes.open) return;
  leaveNotesField(); flushNotes(true);
  notes.open = false; notes.id = null; notes.rect = null; notesEl.hidden = true;
  render();
}
function leaveNotesField() { if (notesEl.contains(document.activeElement)) stage.focus({ preventScroll: true }); }
function noteEdited() {
  notes.dirty = notes.touched = true;
  clearTimeout(notes.timer);
  const now = Date.now(); if (!notes.since) notes.since = now;
  // save 0.7 s after the last key, and at least every 4 s while typing
  notes.timer = setTimeout(() => flushNotes(false), Math.max(0, Math.min(700, notes.since + 4000 - now)));
}
function flushNotes(final) {
  clearTimeout(notes.timer); notes.timer = 0; notes.since = 0;
  const n = notes.id ? S.items[notes.id] : null;
  let changed = notes.dirty; notes.dirty = false;
  if (n && final && notes.touched) { // leaving the field: drop trailing blank lines
    notes.touched = false;
    if (typeof n.note === 'string') {
      const v = n.note.replace(/\s+$/, '');
      if (v !== n.note || !v) { changed = true; if (v) n.note = v; else delete n.note; }
    }
    const t = (n.text || '').replace(/\s+$/, '');
    if (t !== (n.text || '')) { n.text = t; changed = true; }
  }
  if (changed) commit();
}
function fitNotesTitle() { notesTitle.style.height = 'auto'; notesTitle.style.height = notesTitle.scrollHeight + 'px'; }
function updateNotesFoot() {
  const n = S.items[notes.id], len = n && typeof n.note === 'string' ? n.note.length : 0, max = LIMITS.noteLength;
  let msg = '';
  if (S.readOnly) msg = '';
  else if (len >= max) msg = `Die Notiz ist voll (${max.toLocaleString('de-DE')} Zeichen).`;
  else if (len > max * 0.9) msg = `Noch ${(max - len).toLocaleString('de-DE')} Zeichen frei.`;
  else if (!hasNote(n)) msg = 'Tipp: Mit „1.“ oder „-“ anfangen, Enter setzt die Liste fort. Bilder kannst du einfügen oder hineinziehen.';
  if (notesFoot.textContent !== msg) notesFoot.textContent = msg;
  notesFoot.hidden = !msg;
}
/** Bring the panel in line with the selection and the data (called on every redraw). */
function syncNotes() {
  if (!notes.open) return;
  const id = notesTarget();
  let fresh = false;
  if (id !== notes.id) { flushNotes(true); notes.id = id; notes.touched = false; notes.picUndo = false; notes.caret = null; fresh = true; }
  if (notesBody.hidden !== !id) notesBody.hidden = !id;
  if (notesEmpty.hidden !== !!id) notesEmpty.hidden = !!id;
  if (!id) return;
  const n = S.items[id], m = M[id], focus = document.activeElement;
  const c = (m && m.color) || 'var(--root-bg)';
  if (notes.color !== c) { notesEl.style.setProperty('--c', c); notes.color = c; }
  notesTitle.readOnly = S.readOnly;
  if (notesImage.hidden !== S.readOnly) notesImage.hidden = S.readOnly;
  if ((fresh || focus !== notesTitle) && notesTitle.value !== (n.text || '')) { notesTitle.value = n.text || ''; fitNotesTitle(); }
  else if (fresh) fitNotesTitle();
  if (fresh) {
    notesTitle.placeholder = m && m.depth === 0 ? 'Hauptthema' : 'Thema';
    notes.placeholder = S.readOnly ? 'Keine Notizen.' : `Notizen zu „${shortText(n.text) || 'diesem Thema'}“ …`;
  }
  // rebuild the blocks when the note changed elsewhere (undo, another device), not while someone works in them
  if (fresh || !notesFlow.firstElementChild
      || (!notesFlow.contains(focus) && !flowPending() && flowNote() !== joinNote(splitNote(n.note || '')))) {
    buildFlow(n.note || '', !fresh);
  }
  // the topics above this one and its second parents; a click on one jumps there
  const chain = [], seen = new Set([id]);
  for (let p = S.items[n.parent]; isNode(p) && !seen.has(p.id); p = S.items[p.parent]) { seen.add(p.id); chain.unshift(p); }
  const also = extrasOf(id).map(l => S.items[l.a.id]);
  const key = chain.map(a => a.id + ':' + (a.text || '')).join('|') + '+' + also.map(a => a.id + ':' + (a.text || '')).join('|');
  if (key !== notes.pathKey) {
    notes.pathKey = key;
    const go = a => `<button type="button" data-go="${a.id}" title="${esc(a.text || 'Thema')}">${esc(shortText(a.text) || (isRootNode(a) ? 'Hauptthema' : 'Thema'))}</button>`;
    notesPath.innerHTML = chain.map(go).join('<span class="gt" aria-hidden="true">›</span>')
      + (also.length ? `<span class="also">${chain.length ? '· ' : ''}auch unter</span>` + also.map(go).join('<span class="gt" aria-hidden="true">,</span>') : '');
  }
  updateNotesFoot();
}

/* ---- text blocks and pictures ---- */
/** "text\n![Bild](bild:…)\ntext" -> [{t:'text', v}, {t:'img', id}, {t:'text', v}]: always text first and last. */
function splitNote(s) {
  const out = []; let buf = [];
  for (const line of String(s || '').split('\n')) {
    const m = NOTE_IMAGE_LINE.exec(line);
    if (m) { out.push({ t: 'text', v: buf.join('\n') }, { t: 'img', id: m[1] }); buf = []; }
    else buf.push(line);
  }
  out.push({ t: 'text', v: buf.join('\n') });
  return out;
}
function joinNote(blocks) {
  const parts = [];
  for (const b of blocks) { if (b.t === 'img') parts.push(noteImageLine(b.id)); else if (b.v !== '') parts.push(b.v); }
  return parts.join('\n');
}
const segs = () => [...notesFlow.querySelectorAll('textarea.seg')];
const flowPending = () => !!notesFlow.querySelector('.nimg.up');
/** The note as the panel shows it right now (pictures still uploading are left out). */
function flowNote() {
  const blocks = [];
  for (const el of notesFlow.children) {
    if (el.tagName === 'TEXTAREA') blocks.push({ t: 'text', v: el.value });
    else if (el.dataset.img) blocks.push({ t: 'img', id: el.dataset.img });
  }
  return joinNote(blocks);
}
function makeSeg(v) {
  const t = document.createElement('textarea');
  t.className = 'seg'; t.rows = 1; t.value = v; t.readOnly = S.readOnly;
  t.setAttribute('aria-label', 'Notizen zum Thema');
  return t;
}
function makeFigure(id) {
  const f = document.createElement('figure'); f.className = 'nimg'; f.tabIndex = 0;
  const box = document.createElement('span'); box.className = 'nimg-box';
  const img = document.createElement('img'); img.alt = 'Bild in der Notiz'; img.draggable = false; img.decoding = 'async';
  img.onload = () => f.classList.remove('broken');
  img.onerror = () => { if (img.getAttribute('src')) f.classList.add('broken'); };
  box.appendChild(img);
  if (!S.readOnly) {
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'nimg-x'; x.tabIndex = -1; x.title = 'Bild entfernen'; x.setAttribute('aria-label', 'Bild entfernen'); x.innerHTML = X_ICON;
    box.appendChild(x);
  }
  f.appendChild(box);
  if (id) { f.dataset.img = id; f.title = 'Groß anzeigen'; img.src = imageUrl(id); }
  return f;
}
function buildFlow(note, keepScroll) {
  const top = notesFlow.scrollTop;
  notesFlow.textContent = '';
  for (const b of splitNote(note)) notesFlow.appendChild(b.t === 'img' ? makeFigure(b.id) : makeSeg(b.v));
  updateSegHints(); fitSegs();
  notesFlow.scrollTop = keepScroll ? top : 0;
}
/** Text blocks grow with their text; the panel scrolls as a whole. */
function fitSeg(t) {
  const top = notesFlow.scrollTop;
  t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px';
  notesFlow.scrollTop = top;
}
function fitSegs() {
  const list = segs(), top = notesFlow.scrollTop;
  for (const t of list) t.style.height = 'auto';
  const hs = list.map(t => t.scrollHeight);
  list.forEach((t, i) => { t.style.height = hs[i] + 'px'; });
  notesFlow.scrollTop = top;
}
function updateSegHints() { // the placeholder shows only while the note is a single empty block
  const list = segs(), one = list.length === 1;
  list.forEach((t, i) => { const ph = one && i === 0 ? notes.placeholder : ''; if (t.placeholder !== ph) t.placeholder = ph; t.readOnly = S.readOnly; });
}
/** Every block may only take what is left of the note's limit. */
function segRoom(t) { t.maxLength = Math.max(t.value.length, LIMITS.noteLength - (flowNote().length - t.value.length)); }
function focusSeg(t, where) {
  if (!t || t.tagName !== 'TEXTAREA') return;
  t.focus({ preventScroll: true });
  const p = where === 'end' ? t.value.length : clamp(Number(where) || 0, 0, t.value.length);
  t.setSelectionRange(p, p);
  revealSeg(t, where === 'end' ? 'end' : 'start');
}
function revealSeg(t, edge) { // scroll the panel so the start (or the end) of a block is in view
  const f = notesFlow, top = t.offsetTop, bottom = top + t.offsetHeight, view = f.clientHeight;
  if (edge === 'end') { if (bottom > f.scrollTop + view || bottom < f.scrollTop + 40) f.scrollTop = Math.max(0, bottom - view + 16); }
  else if (top < f.scrollTop || top + 40 > f.scrollTop + view) f.scrollTop = Math.max(0, top - 16);
}
/** Something in the panel changed (typing, a picture added or removed): write it to the topic. */
function onFlowChanged() {
  const n = S.items[notes.id]; if (!n || S.readOnly) return;
  const had = hasNote(n), v = flowNote();
  if (v) n.note = v; else delete n.note;
  noteEdited(); updateNotesFoot(); updateSegHints();
  if (had !== hasNote(n)) render(); // the badge on the topic appears or goes away
}
/** Adding or removing a picture is a step of its own, so ⌘Z takes back exactly that. */
function pictureStep() { onFlowChanged(); flushNotes(false); notes.picUndo = true; }
function removeNoteFigure(fig, focus, failed) {
  const a = fig.previousElementSibling, b = fig.nextElementSibling;
  if (!a || !b || a.tagName !== 'TEXTAREA' || b.tagName !== 'TEXTAREA') return;
  if (!failed) flushNotes(false); // text typed before is a step of its own
  const pos = a.value.length;
  a.value = a.value + (a.value && b.value ? '\n' : '') + b.value;
  b.remove(); fig.remove(); fitSeg(a);
  if (focus) focusSeg(a, pos);
  if (failed) onFlowChanged(); else pictureStep();
}
/** Where a drop on the notes panel puts the pictures; null means at the end. */
function dropSpot(target) {
  const fig = target && target.closest && target.closest('figure.nimg');
  if (fig && fig.nextElementSibling) return { seg: fig.nextElementSibling, start: 0, end: 0 };
  const seg = target && target.closest && target.closest('textarea.seg');
  if (!seg) return null;
  return seg === document.activeElement ? { seg, start: seg.selectionStart, end: seg.selectionEnd } : { seg, start: seg.value.length, end: seg.value.length };
}
/** Put pictures into the open notes at a spot ({seg, start, end}), each on a line of its own. */
async function insertNoteImages(files, where) {
  const nodeId = notes.id;
  if (!nodeId || !S.items[nodeId] || S.readOnly || !files.length) return;
  const list = files.slice(0, 10);
  if (files.length > list.length) toast(`Es werden die ersten ${list.length} Bilder eingefügt.`);
  if (flowNote().length + list.length * 60 > LIMITS.noteLength) { toast('Die Notiz ist voll, für Bilder ist kein Platz mehr.', 4000); return; }
  let seg = where && where.seg && where.seg.tagName === 'TEXTAREA' && notesFlow.contains(where.seg) ? where.seg : null, start, end;
  if (seg) { start = clamp(where.start ?? seg.value.length, 0, seg.value.length); end = clamp(where.end ?? start, start, seg.value.length); }
  else { const all = segs(); seg = all[all.length - 1]; if (!seg) return; start = end = seg.value.length; }
  flushNotes(false);
  // split the text at the caret; a line break right there is taken by the picture itself
  let before = seg.value.slice(0, start), after = seg.value.slice(end), caret = 0;
  const marker = before.slice(before.lastIndexOf('\n') + 1);
  if (/^\s*(?:\d{1,3}[.)]|[-–•*])\s+$/.test(marker) && /^(\n|$)/.test(after)) {
    // on a fresh list item ("3. "): the picture belongs to the item above, the list goes on below it
    before = before.slice(0, before.length - marker.length); after = marker + after; caret = marker.length;
  }
  if (before.endsWith('\n')) before = before.slice(0, -1);
  if (!caret && after.startsWith('\n')) after = after.slice(1);
  seg.value = before; fitSeg(seg);
  let last = seg; const figs = [];
  for (let i = 0; i < list.length; i++) {
    const fig = makeFigure(null), next = makeSeg('');
    fig.classList.add('up'); last.after(fig, next);
    figs.push(fig); last = next;
  }
  last.value = after; fitSeg(last); updateSegHints();
  focusSeg(last, caret); // carry on writing below the pictures
  for (let i = 0; i < list.length; i++) {
    const fig = figs[i], img = fig.querySelector('img');
    let id = null, local = null;
    uploads++; Server.status();
    try {
      const p = await prepareImage(list[i]);
      local = URL.createObjectURL(p.blob); img.src = local;
      await img.decode().catch(() => {});
      if (document.activeElement === last) revealSeg(last, 'start');
      id = await uploadImage(p.blob);
      await preloadImage(imageUrl(id));
    } catch (e) { toast(imageError(e), 5000); }
    finally { uploads--; Server.status(); }
    if (local) setTimeout(() => URL.revokeObjectURL(local), 1000);
    if (fig.isConnected && notes.id === nodeId) {
      if (!id) { removeNoteFigure(fig, false, true); continue; }
      flushNotes(false); // text typed in the meantime is a step of its own
      fig.classList.remove('up'); fig.dataset.img = id; fig.title = 'Groß anzeigen'; img.src = imageUrl(id);
      pictureStep();
    } else if (id) { // the panel shows another topic by now: the picture goes to the end of its own topic
      const n = S.items[nodeId];
      if (n) {
        const v = (n.note || '').replace(/\s+$/, '');
        n.note = (v ? v + '\n' : '') + noteImageLine(id); commit(); render();
        toast('Das Bild steht am Ende der Notiz.');
      }
    }
  }
}
/** Enter in a list line ("1. …", "- …") starts the next item; on an empty item it ends the list. */
function continueList(e, t) {
  const pos = t.selectionStart;
  if (pos !== t.selectionEnd || S.readOnly) return;
  const start = t.value.lastIndexOf('\n', pos - 1) + 1, line = t.value.slice(start, pos);
  const m = line.match(/^(\s*)(?:(\d{1,3})([.)])|([-–•*]))\s+/);
  if (!m) return;
  e.preventDefault();
  if (!line.slice(m[0].length).trim()) { t.setSelectionRange(start, pos); insertNoteText(t, ''); return; }
  insertNoteText(t, '\n' + m[1] + (m[2] ? (Number(m[2]) + 1) + m[3] : m[4]) + ' ');
}
function insertNoteText(t, s) {
  // execCommand keeps the browser's own undo (⌘Z) working inside the field
  if (!document.execCommand(s ? 'insertText' : 'delete', false, s)) {
    t.setRangeText(s, t.selectionStart, t.selectionEnd, 'end');
    t.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
notesTitle.addEventListener('input', () => {
  const n = S.items[notes.id]; if (!n || S.readOnly) return;
  n.text = notesTitle.value.replace(/\r/g, '').slice(0, LIMITS.textLength);
  fitNotesTitle(); noteEdited(); render();
});
notesTitle.addEventListener('blur', () => flushNotes(true));
notesTitle.addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); leaveNotesField(); }
  else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (e.metaKey || e.ctrlKey) leaveNotesField(); else focusSeg(segs()[0], 0); }
});
notesFlow.addEventListener('input', e => {
  const t = e.target; if (t.tagName !== 'TEXTAREA' || !S.items[notes.id] || S.readOnly) return;
  notes.picUndo = false; fitSeg(t); onFlowChanged(); segRoom(t);
});
notesFlow.addEventListener('focusin', e => { if (e.target.tagName === 'TEXTAREA') segRoom(e.target); });
notesFlow.addEventListener('focusout', e => {
  const t = e.target;
  if (t.tagName === 'TEXTAREA') notes.caret = { seg: t, start: t.selectionStart, end: t.selectionEnd };
  if (!notesFlow.contains(e.relatedTarget)) flushNotes(true);
});
notesFlow.addEventListener('keydown', e => {
  const t = e.target, k = e.key, mod = e.metaKey || e.ctrlKey;
  if (mod && !e.shiftKey && !e.altKey && k.toLowerCase() === 'z' && notes.picUndo) { // the last step was a picture: take it back
    e.preventDefault(); e.stopPropagation(); notes.picUndo = false; notes.touched = false; undo(); return;
  }
  if (t.tagName === 'TEXTAREA') {
    if (k === 'Escape' || (k === 'Enter' && mod)) { e.preventDefault(); leaveNotesField(); return; }
    if (k === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing) { continueList(e, t); return; }
    if (e.isComposing || e.shiftKey || e.altKey || mod || t.selectionStart !== t.selectionEnd) return;
    const prev = t.previousElementSibling, next = t.nextElementSibling, pos = t.selectionStart;
    // a picture counts like one character: the caret steps onto it, Backspace or Delete there removes it
    if (prev && pos === 0 && (k === 'Backspace' || k === 'ArrowUp' || k === 'ArrowLeft')) { e.preventDefault(); prev.focus({ preventScroll: true }); prev.scrollIntoView({ block: 'nearest' }); }
    else if (next && pos === t.value.length && (k === 'Delete' || k === 'ArrowDown' || k === 'ArrowRight')) { e.preventDefault(); next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); }
    return;
  }
  const fig = t.closest && t.closest('figure.nimg'); if (!fig) return;
  e.stopPropagation();
  if (k === 'Escape' || (k === 'Enter' && mod)) { e.preventDefault(); leaveNotesField(); }
  else if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); if (!S.readOnly && fig.dataset.img) removeNoteFigure(fig, true); }
  else if (k === 'ArrowUp' || k === 'ArrowLeft') { e.preventDefault(); focusSeg(fig.previousElementSibling, 'end'); }
  else if (k === 'ArrowDown' || k === 'ArrowRight') { e.preventDefault(); focusSeg(fig.nextElementSibling, 0); }
  else if (k === 'Enter' || k === ' ') { e.preventDefault(); openViewer(fig.dataset.img); }
});
notesFlow.addEventListener('paste', e => {
  if (S.readOnly) return;
  const files = imageFilesFrom(e.clipboardData); if (!files.length) return;
  const t = e.target;
  e.preventDefault();
  insertNoteImages(files, t.tagName === 'TEXTAREA' ? { seg: t, start: t.selectionStart, end: t.selectionEnd } : dropSpot(t));
});
notesFlow.addEventListener('pointerdown', e => { if (e.target === notesFlow && e.pointerType === 'mouse') e.preventDefault(); }); // keep the caret
notesFlow.addEventListener('click', e => {
  const x = e.target.closest('.nimg-x'), fig = e.target.closest('figure.nimg');
  if (x && fig) { e.preventDefault(); if (fig.dataset.img && !S.readOnly) removeNoteFigure(fig, true); return; }
  if (fig) { if (fig.dataset.img && e.target.tagName === 'IMG') openViewer(fig.dataset.img); return; }
  if (e.target !== notesFlow) return;
  const list = segs(); if (!list.length) return; // a click on the free space continues the text
  const first = list[0], above = e.clientY < first.getBoundingClientRect().top;
  focusSeg(above ? first : list[list.length - 1], above ? 0 : 'end');
});
notesImage.addEventListener('pointerdown', e => e.preventDefault()); // the caret stays where the picture goes
notesImage.addEventListener('click', () => {
  const a = document.activeElement;
  let where = null;
  if (a && a.tagName === 'TEXTAREA' && notesFlow.contains(a)) where = { seg: a, start: a.selectionStart, end: a.selectionEnd };
  else if (a && a.matches && a.matches('figure.nimg')) where = dropSpot(a);
  else if (notes.caret && notes.caret.seg.isConnected) where = notes.caret;
  pickImages(Object.assign({ notes: true }, where));
});
notesPath.addEventListener('click', e => {
  const b = e.target.closest('[data-go]'), id = b && b.dataset.go; if (!id || !S.items[id]) return;
  S.sel = new Set([id]); stage.focus({ preventScroll: true }); draw(); ensureVisible(id, true);
});
$('#notesClose').addEventListener('click', () => { closeNotes(); stage.focus({ preventScroll: true }); });
if (window.visualViewport) { // phones: keep the bottom sheet above the on-screen keyboard
  const vv = window.visualViewport, root = document.documentElement;
  const onViewport = () => {
    root.style.setProperty('--vvh', Math.round(vv.height) + 'px');
    root.style.setProperty('--kb', Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) + 'px');
    if (notes.open) measureNotes();
  };
  vv.addEventListener('resize', onViewport); vv.addEventListener('scroll', onViewport); onViewport();
}

/* ================= boards ================= */
let loadSeq = 0, foreign = {};
const recentlyCreated = new Map();
const sortBoards = () => boards.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
function onBoards(list) {
  boards = (Array.isArray(list) ? list : []).filter(b => b && b.id && typeof b.name === 'string'); sortBoards();
  $('#loading').hidden = true;
  const fresh = recentlyCreated.get(S.boardId);
  if (S.boardId && !boards.find(b => b.id === S.boardId) && !(fresh && Date.now() - fresh < 10000)) closeBoard();
  if (!S.boardId && boards.length) {
    const last = lsGet('last');
    openBoard(boards.find(b => b.id === last) ? last : boards[0].id);
  }
  $('#empty').hidden = !!(S.boardId || boards.length);
  updateBoardName();
  if (!$('#boardsMenu').hidden) buildBoardsMenu();
}
function clearCanvas() {
  endPick();
  for (const id in els) { els[id].remove(); delete els[id]; }
  for (const k in SZ) delete SZ[k];
  S.items = {}; base = {}; foreign = {}; S.sel = new Set(); S.editing = null; gesture = null; dragView = null; dropHint = null; marquee = null;
  notes.id = null; notes.dirty = false;
  resetHistory();
}
function closeBoard() {
  flushNotes(true);
  S.boardId = null; loadSeq++; clearCanvas(); render(); updateBoardName();
  if (boards.length) openBoard(boards[0].id); else $('#empty').hidden = false;
}
async function openBoard(id, opts = {}) {
  if (S.editing) finishEdit();
  leaveNotesField(); flushNotes(true);
  const seq = ++loadSeq;
  clearCanvas();
  S.boardId = id; lsSet('last', id);
  setMode(lsGet('mode.' + id)); // each board remembers whether it was last used for mindmaps or for drawing
  $('#empty').hidden = true; updateBoardName(); render();
  const cam = lsGet('cam.' + id);
  let b;
  try { b = await Server.loadBoard(id); }
  catch (e) {
    if (seq !== loadSeq) return;
    if (e.status === 404) { boards = boards.filter(x => x.id !== id); closeBoard(); return; }
    toast('Das Board konnte nicht geladen werden: ' + e.message, 5000);
    return;
  }
  if (seq !== loadSeq || S.boardId !== id) return;
  for (const k in b.items) {
    const n = sanitize(Object.assign({}, b.items[k], { id: k }));
    if (TYPES.includes(n.type)) { S.items[k] = n; base[k] = JSON.stringify(n); }
    else foreign[k] = b.items[k]; // from a newer version: kept on the server, not shown
  }
  const fresh = opts.fresh && S.items[opts.fresh] ? opts.fresh : null;
  if (cam && typeof cam.z === 'number' && !fresh) { S.cam = cam; applyCam(); draw(); }
  else { draw(); fitAll(); }
  if (fresh) { S.cam = { x: innerWidth / 2 - 80, y: innerHeight / 2 - 26, z: 1 }; applyCam(); startEdit(fresh, { isNew: true }); }
}
function onRemote(type, id, data) {
  if (!S.boardId || id.startsWith('__')) return;
  if (Server.isPending(S.boardId, id)) return;
  if (S.editing === id || (gesture && S.sel.has(id)) || notesBusy(id)) return;
  const v = data ? sanitize(Object.assign({}, data, { id })) : null;
  if (v && !TYPES.includes(v.type)) { foreign[id] = data; return; }
  const js = v ? JSON.stringify(v) : null;
  if (js === (base[id] ?? null)) return;
  if (v) { S.items[id] = v; base[id] = js; } else { delete S.items[id]; delete base[id]; S.sel.delete(id); }
  render();
}
async function createBoard(name, items, fresh) {
  if (S.readOnly) return;
  closeMenus();
  const now = Date.now(), meta = { id: uid(), name, createdAt: now, updatedAt: now, rev: 0 };
  try { await Server.createBoard(meta, items || []); }
  catch (e) { toast('Das Board konnte nicht angelegt werden: ' + e.message, 5000); return; }
  recentlyCreated.set(meta.id, Date.now());
  if (!boards.find(b => b.id === meta.id)) boards.unshift(meta);
  lsDel('cam.' + meta.id);
  await openBoard(meta.id, { fresh });
}
function newBlankBoard() {
  const root = { id: uid(), type: 'node', parent: null, order: 1, x: 0, y: 0, text: '', z: 1 };
  createBoard(nextName('Unbenanntes Board'), [root], root.id);
}
function nextName(baseName) {
  const names = new Set(boards.map(b => b.name)); if (!names.has(baseName)) return baseName;
  for (let i = 2; i < 999; i++) if (!names.has(`${baseName} ${i}`)) return `${baseName} ${i}`;
  return baseName;
}
async function itemsOfBoard(id) {
  if (id === S.boardId) return [...Object.values(S.items).filter(n => !n.id.startsWith('__')), ...Object.values(foreign)].map(clone);
  const b = await Server.loadBoard(id);
  return Object.values(b.items).map(clone);
}
async function duplicateBoard(id) {
  const m = boards.find(b => b.id === id); if (!m) return;
  try { const items = remapItems(await itemsOfBoard(id)), name = nextName(m.name + ' (Kopie)'); await createBoard(name, items); toast(`Kopie angelegt und geöffnet: „${name}“`, 4000); }
  catch (e) { toast('Das Board konnte nicht dupliziert werden.'); }
}
async function deleteBoard(id) {
  try { await Server.deleteBoard(id); }
  catch (e) { if (e.status !== 404) { toast('Löschen hat nicht geklappt: ' + e.message, 5000); return; } }
  boards = boards.filter(b => b.id !== id); lsDel('cam.' + id);
  if (S.boardId === id) closeBoard();
  $('#empty').hidden = !!(S.boardId || boards.length);
  buildBoardsMenu(); updateBoardName(); toast('Board liegt jetzt im Papierkorb des Servers');
}
async function renameBoard(name) {
  const m = boards.find(b => b.id === S.boardId); if (!m || S.readOnly) return;
  name = name.trim().slice(0, 120); if (!name || name === m.name) return;
  const old = m.name; m.name = name; updateBoardName();
  try { await Server.renameBoard(m.id, name); }
  catch (e) { m.name = old; updateBoardName(); toast('Umbenennen hat nicht geklappt: ' + e.message, 5000); }
}
function updateBoardName() {
  const m = boards.find(b => b.id === S.boardId);
  $('#boardName').textContent = m ? m.name : (boards.length ? 'Board wählen' : 'Keine Boards');
  document.title = m ? m.name + ' · Ideenraum' : 'Ideenraum';
}
function startRename() {
  if (S.readOnly || !S.boardId) return;
  closeMenus();
  const btn = $('#boardBtn'), m = boards.find(b => b.id === S.boardId); if (!m) return;
  const inp = document.createElement('input'); inp.className = 'name-input'; inp.id = 'boardNameInput'; inp.value = m.name; inp.maxLength = 120; inp.setAttribute('aria-label', 'Board-Name');
  btn.hidden = true; btn.after(inp); inp.focus(); inp.select();
  let done = false;
  const fin = save => { if (done) return; done = true; if (save) renameBoard(inp.value); inp.remove(); btn.hidden = false; stage.focus({ preventScroll: true }); };
  inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') fin(true); if (e.key === 'Escape') fin(false); });
  inp.addEventListener('blur', () => fin(true));
}
const fmtDate = t => {
  if (!t) return '';
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: d.getFullYear() === now.getFullYear() ? undefined : '2-digit' });
};
let confirmDel = null;
function buildBoardsMenu() {
  const m = $('#boardsMenu'); sortBoards();
  let h = '<h3>Boards</h3><div class="boards-list">';
  for (const b of boards) {
    if (confirmDel === b.id) {
      h += `<div class="confirm"><span>„${esc(b.name)}“ löschen? Es bleibt 30 Tage im Papierkorb des Servers.</span><button class="btn danger" data-bact="del-yes" data-bid="${b.id}">Löschen</button><button class="btn" data-bact="del-no">Abbrechen</button></div>`;
      continue;
    }
    h += `<div class="brow${b.id === S.boardId ? ' cur' : ''}"><button class="btn open" data-bact="open" data-bid="${b.id}" title="${esc(b.name)}"><span class="nm">${esc(b.name)}</span><span class="dt">${fmtDate(b.updatedAt)}</span></button>`;
    if (!S.readOnly) h += `<button class="btn mini" data-bact="dup" data-bid="${b.id}" title="Duplizieren" aria-label="Duplizieren"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg></button><button class="btn mini danger" data-bact="del" data-bid="${b.id}" title="Löschen" aria-label="Löschen">${IC.trash}</button>`;
    h += '</div>';
  }
  if (!boards.length) h += '<div class="confirm" style="color:var(--muted)">Noch keine Boards.</div>';
  h += '</div>';
  if (!S.readOnly) {
    h += '<div class="sep" style="height:1px;width:auto;margin:6px 4px"></div>';
    h += `<button class="btn" data-bact="new"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>Neues Board</button>`;
    h += `<button class="btn" data-bact="sample"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="9.5" width="7" height="5" rx="1.8"/><path d="M10 12c3 0 2-6 5-6h5M10 12c3 0 2 6 5 6h5"/></svg>Beispiel-Board anlegen</button>`;
    if (S.boardId) h += `<button class="btn" data-bact="rename"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16Z"/></svg>Board umbenennen</button>`;
  }
  m.innerHTML = h;
}
$('#boardsMenu').addEventListener('click', e => {
  const b = e.target.closest('[data-bact]'); if (!b) return;
  const a = b.dataset.bact, id = b.dataset.bid;
  if (a === 'open') { closeMenus(); if (id !== S.boardId) openBoard(id); }
  else if (a === 'dup') { closeMenus(); duplicateBoard(id); }
  else if (a === 'del') { confirmDel = id; buildBoardsMenu(); }
  else if (a === 'del-no') { confirmDel = null; buildBoardsMenu(); }
  else if (a === 'del-yes') { confirmDel = null; deleteBoard(id); }
  else if (a === 'new') { closeMenus(); newBlankBoard(); }
  else if (a === 'sample') { closeMenus(); createBoard(nextName('Beispiel: Sommerfest'), sampleItems()); }
  else if (a === 'rename') startRename();
});
function openMenu(id, anchor, alignRight) {
  const m = $(id), open = !m.hidden; closeMenus(); if (open) return;
  if (id === '#boardsMenu') buildBoardsMenu(); else buildExportMenu();
  m.hidden = false;
  const r = anchor.getBoundingClientRect();
  m.style.top = r.bottom + 8 + 'px';
  if (alignRight) { m.style.right = innerWidth - r.right + 'px'; m.style.left = 'auto'; }
  else { // measured at the left edge first, then moved so long board names keep the menu on screen
    m.style.right = 'auto'; m.style.left = '12px';
    m.style.left = Math.max(12, Math.min(r.left - 6, innerWidth - m.offsetWidth - 12)) + 'px';
  }
}
function closeMenus() {
  let was = false;
  for (const id of ['#boardsMenu', '#exportMenu']) { const m = $(id); if (!m.hidden) { m.hidden = true; was = true; } }
  confirmDel = null;
  return was;
}
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#boardsMenu, #exportMenu, #boardBtn, #exportBtn')) closeMenus();
  if (!e.target.closest('#flyout, .tools')) { if (!flyout.hidden && !['sticky', 'shape', 'pen'].includes(S.tool)) closeFlyout(); }
}, true);

/* ================= export / import ================= */
function buildExportMenu() {
  let h = '<h3>Dieses Board</h3>';
  h += `<button class="btn" data-xact="png"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m4 17 5-5 4 4 3-3 4 4"/><circle cx="15.5" cy="8.5" r="1.5"/></svg>Als Bild (PNG)</button>`;
  h += `<button class="btn" data-xact="json"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4H6a2 2 0 0 0-2 2v4l-1.5 2L4 14v4a2 2 0 0 0 2 2h2M16 4h2a2 2 0 0 1 2 2v4l1.5 2-1.5 2v4a2 2 0 0 1-2 2h-2"/></svg>Als Datei (JSON)</button>`;
  h += '<h3>Alle Boards</h3>';
  h += `<button class="btn" data-xact="backup"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></svg>Komplette Sicherung herunterladen</button>`;
  if (!S.readOnly) h += `<button class="btn" data-xact="import"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7 8l5-5 5 5M5 21h14"/></svg>Sicherung oder Board importieren</button>`;
  $('#exportMenu').innerHTML = h;
}
$('#exportMenu').addEventListener('click', e => {
  const b = e.target.closest('[data-xact]'); if (!b) return;
  closeMenus();
  const act = b.dataset.xact;
  if (act === 'png') exportPNG();
  if (act === 'json') exportJSON();
  if (act === 'backup') { const a = document.createElement('a'); a.href = '/api/export'; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); }
  if (act === 'import') $('#importFile').click();
});
const fileBase = () => { const m = boards.find(b => b.id === S.boardId); return (m ? m.name : 'Ideenraum').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'Ideenraum'; };
function saveFile(filename, data) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
async function exportJSON() {
  if (!S.boardId) return;
  const m = boards.find(b => b.id === S.boardId), name = fileBase();
  const items = [...Object.values(S.items).filter(n => !n.id.startsWith('__')), ...Object.values(foreign)].map(clone);
  const data = { app: 'ideenraum', kind: 'board', format: FORMAT, name: m ? m.name : 'Board', exportedAt: new Date().toISOString(), items };
  const ids = [...imageIds(items)];
  if (ids.length) { // the pictures go into the file, so it works on any other Ideenraum too
    toast(`Export wird vorbereitet (${ids.length} ${ids.length === 1 ? 'Bild' : 'Bilder'}) …`, 60000);
    data.images = {};
    let missing = 0;
    for (const id of ids) {
      try { const r = await fetch(imageUrl(id), { credentials: 'same-origin' }); if (!r.ok) throw new Error(); data.images[id] = await blobToBase64(await r.blob()); }
      catch (e) { missing++; }
    }
    toast(missing ? `Fertig. ${missing} Bild(er) fehlten auf dem Server.` : 'Fertig.', missing ? 5000 : 1500);
  }
  saveFile(name + '.json', JSON.stringify(data, null, 1));
}
$('#importFile').addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0]; e.target.value = '';
  if (!f) return;
  let d;
  try { d = JSON.parse(await f.text()); } catch (err) { toast('Diese Datei ist kein Ideenraum-Export (JSON).', 4000); return; }
  if (Array.isArray(d)) d = { items: d };
  if (d && Array.isArray(d.items) && !(typeof d.name === 'string' && d.name.trim())) d.name = f.name.replace(/\.json$/i, '');
  if (d && d.images && typeof d.images === 'object' && !Array.isArray(d.images)) {
    // pictures one by one first: keeps each request small, however many photos the backup holds
    const list = Object.entries(d.images).filter(([id, b64]) => IMAGE_RE.test(id) && typeof b64 === 'string');
    delete d.images;
    let failed = 0;
    for (let i = 0; i < list.length; i++) {
      toast(`Bilder werden übertragen: ${i + 1} von ${list.length} …`, 60000);
      const [id, b64] = list[i];
      try { if (await uploadImage(base64ToBlob(b64, IMAGE_TYPES[id.split('.').pop()])) !== id) failed++; }
      catch (err) { failed++; if (err.status === 401) return; }
    }
    if (failed) toast(`${failed} Bild(er) aus der Datei ließen sich nicht übertragen.`, 5000);
  }
  try {
    const r = await api('POST', '/api/import', d);
    const created = r.created || [];
    toast(created.length === 1 ? `Importiert: „${created[0].name}“` : `Importiert: ${created.length} Boards`);
    onBoards(await Server.listBoards());
    if (created[0]) openBoard(created[0].id);
  } catch (err) { toast('Import hat nicht geklappt: ' + err.message, 5000); }
});

/* ================= PNG export ================= */
const hexRgb = h => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); const n = parseInt(h.slice(0, 6), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const mix = (a, b, t) => { const A = hexRgb(a), B = hexRgb(b); return `rgb(${A.map((v, i) => Math.round(v * t + B[i] * (1 - t))).join(',')})`; };
function wrapLines(c, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    if (!isFinite(maxW)) { out.push(para); continue; }
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const test = line + word;
      if (c.measureText(test).width <= maxW || !line.trim()) {
        if (c.measureText(test).width > maxW && !line.trim()) { // very long single word: break by characters
          let part = '';
          for (const ch of test) { if (c.measureText(part + ch).width > maxW && part) { out.push(part); part = ch; } else part += ch; }
          line = part;
        } else line = test;
      } else { out.push(line.trimEnd()); line = word.trimStart(); }
    }
    out.push(line.trimEnd());
  }
  return out;
}
function drawText(c, text, box, font, color, lh, align, halo) {
  c.font = font; c.fillStyle = color; c.textBaseline = 'middle'; c.textAlign = align === 'left' ? 'left' : 'center';
  const lines = wrapLines(c, text, box.w * 1.04 + 4), fs = parseFloat(font.match(/(\d+(\.\d+)?)px/)[1]), lineH = fs * lh;
  let y = box.y + box.h / 2 - (lines.length * lineH) / 2 + lineH / 2;
  const x = align === 'left' ? box.x : box.x + box.w / 2;
  if (halo) { c.strokeStyle = halo; c.lineWidth = 5; c.lineJoin = 'round'; } // a rim in the background colour, e.g. over hatching
  for (const ln of lines) { if (halo) c.strokeText(ln, x, y); c.fillText(ln, x, y); y += lineH; }
}
/** Width for the text inside a drawn shape: the middle of a diamond or an ellipse has less room. Same as in the CSS. */
const sketchTextWidth = (kind, w) => (w - 24) * (kind === 'diamond' ? 0.6 : kind === 'ellipse' ? 0.8 : 1);
function pngSketchShape(c, n, r, T, font) {
  const kind = n.shape || 'rect', lw = n.lw || 2, fill = n.color ? n.fill || 'hatch' : '';
  const p = shapePaths(kind, r.w, r.h, { seed: seedFor(n), rough: n.rough ?? 1, lw, fill, sharp: !!n.sharp, dashed: !!n.line });
  c.save(); c.translate(r.x, r.y);
  if (p.fill) { c.fillStyle = n.color; c.fill(new Path2D(p.fill)); }
  if (p.hatch) { c.strokeStyle = n.color; c.lineWidth = Math.max(1, lw * 0.6); c.stroke(new Path2D(p.hatch)); }
  c.strokeStyle = inkOf(n.stroke) || T.ink; c.lineWidth = n.line ? lw + 0.5 : lw; c.setLineDash(dashList(n.line, lw));
  c.stroke(new Path2D(p.outline)); c.setLineDash([]); c.restore();
  if (!n.text) return;
  const tw = sketchTextWidth(kind, r.w);
  drawText(c, n.text, { x: r.x + (r.w - tw) / 2, y: r.y + 10, w: tw, h: r.h - 20 }, `400 ${n.size || 20}px ${font}`,
    n.stroke ? (fill === 'solid' ? n.stroke : inkOf(n.stroke)) : fill === 'solid' ? T.sticky : T.ink, 1.25, 'center', fill === 'hatch' || fill === 'cross' ? T.canvas : null);
}
function pngSketchLink(c, l, T, hand) {
  const g = linkGeom(l); if (!g) return;
  const p = sketchLinkPaths(l, g), lw = l.lw || 2, col = inkOf(l.color) || T.ink, line = lineStyle(l);
  c.strokeStyle = col; c.lineWidth = line ? lw + 0.5 : lw; c.setLineDash(dashList(line, lw));
  c.stroke(new Path2D(p.body)); c.setLineDash([]);
  if (p.heads) { c.lineWidth = lw; c.stroke(new Path2D(p.heads)); }
  if (!l.label) return;
  c.font = `400 18px ${hand}`; const tw = c.measureText(l.label).width;
  c.fillStyle = T.canvas; c.beginPath(); c.roundRect(g.mid.x - tw / 2 - 6, g.mid.y - 13, tw + 12, 26, 5); c.fill();
  c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(l.label, g.mid.x, g.mid.y);
}
async function exportPNG() {
  if (!S.boardId) return;
  finishEdit(); computeTree(); measure(); layoutAll();
  const b = contentBounds(); if (!b) { toast('Das Board ist noch leer.'); return; }
  const cs = getComputedStyle(document.documentElement), tok = n => cs.getPropertyValue(n).trim();
  const T = { canvas: tok('--canvas'), surface: tok('--surface'), ink: tok('--ink'), link: tok('--link'), rootBg: tok('--root-bg'), rootFg: tok('--root-fg'), sticky: tok('--sticky-ink') };
  const ui = tok('--font-ui'), disp = tok('--font-display'), hand = tok('--font-hand');
  // the handwriting is only loaded once something uses it: make sure it is there before drawing
  if (Object.values(S.items).some(isSketch)) { try { await document.fonts.load(`400 20px ${hand}`); } catch (e) {} }
  try { await document.fonts.ready; } catch (e) {}
  const pad = 56, W = Math.ceil(b.w + pad * 2), H = Math.ceil(b.h + pad * 2);
  const scale = Math.min(2, 12000 / Math.max(W, H), Math.sqrt(1.4e8 / (W * H)));
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(W * scale)); cv.height = Math.max(1, Math.round(H * scale));
  const c = cv.getContext('2d'); c.scale(scale, scale); c.translate(pad - b.x, pad - b.y);
  c.fillStyle = T.canvas; c.fillRect(b.x - pad, b.y - pad, W, H);
  c.lineCap = 'round'; c.lineJoin = 'round';
  const greyed = id => !dimOff && !!(M[id] && M[id].dim); // faint and grey, as on the screen
  for (const id in M) {
    const m = M[id], n = S.items[id]; if (!n || !m.depth || m.hidden || !L[n.parent] || !L[id]) continue;
    c.globalAlpha = greyed(id) ? 0.5 : 1;
    c.strokeStyle = greyed(id) ? T.link : m.color; c.lineWidth = m.depth === 1 ? 3 : 2; c.stroke(new Path2D(branchPath(L[n.parent], L[id], m.dir)));
  }
  for (const id in S.items) { // Zusatz-Äste
    const l = S.items[id]; if (id.startsWith('__') || !isExtra(l)) continue;
    const x = extraWire(l); if (!x) continue;
    c.globalAlpha = greyed(l.b.id) ? 0.5 : 1;
    c.strokeStyle = greyed(l.b.id) ? T.link : x.c || T.link; c.lineWidth = x.w; c.stroke(new Path2D(x.d));
  }
  c.globalAlpha = 1;
  const lab = [];
  for (const id in S.items) {
    const l = S.items[id]; if (l.type !== 'link' || id.startsWith('__') || isExtra(l) || isSketchLink(l)) continue;
    const g = linkGeom(l); if (!g) continue;
    const col = l.color || T.link, w = l.width || 2;
    c.strokeStyle = col; c.fillStyle = col; c.lineWidth = w; c.setLineDash(l.dash ? [7, 6] : []);
    c.stroke(new Path2D(g.d)); c.setLineDash([]);
    const ar = l.arrow || 'end';
    if (ar !== 'none') c.fill(new Path2D(arrowPath(g.B, Math.hypot(g.c2.x - g.B.x, g.c2.y - g.B.y) > 2 ? g.c2 : g.A, w)));
    if (ar === 'both') c.fill(new Path2D(arrowPath(g.A, Math.hypot(g.c1.x - g.A.x, g.c1.y - g.A.y) > 2 ? g.c1 : g.B, w)));
    if (l.label) lab.push([l.label, g.mid]);
  }
  for (const [text, p] of lab) {
    c.font = `500 13px ${ui}`; const tw = c.measureText(text).width;
    c.fillStyle = T.canvas; c.beginPath(); c.roundRect(p.x - tw / 2 - 6, p.y - 11, tw + 12, 22, 5); c.fill();
    c.fillStyle = T.ink; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, p.x, p.y);
  }
  // drawn arrows take their place in the stacking order, like on the screen
  const order = Object.values(S.items).filter(n => !n.id.startsWith('__') && (n.type === 'link' ? isSketchLink(n) : L[n.id] && !(M[n.id] && M[n.id].hidden)))
    .sort((a, b2) => (a.type === 'node' ? 1e5 : 0) + (a.z || 0) - ((b2.type === 'node' ? 1e5 : 0) + (b2.z || 0)));
  const pics = {};
  await Promise.all(order.filter(n => n.type === 'image' && n.src).map(async n => {
    const el = els[n.id] && els[n.id]._img;
    const im = el && el.complete && el.naturalWidth ? el : await preloadImage(imageUrl(n.src));
    if (im.naturalWidth) pics[n.src] = im;
  }));
  const ankiImg = order.some(n => n.type === 'node' && n.anki) ? await preloadImage('anki.svg') : null;
  for (const n of order) {
    const r = L[n.id];
    if (n.type === 'link') pngSketchLink(c, n, T, hand);
    else if (n.type === 'shape' && n.sketch) pngSketchShape(c, n, r, T, n.font === 'normal' ? ui : hand);
    else if (n.type === 'image') {
      if (pics[n.src]) c.drawImage(pics[n.src], r.x, r.y, r.w, r.h);
      else { c.fillStyle = T.surface; c.fillRect(r.x, r.y, r.w, r.h); c.strokeStyle = T.link; c.lineWidth = 1.5; c.setLineDash([6, 5]); c.strokeRect(r.x, r.y, r.w, r.h); c.setLineDash([]); }
    } else if (n.type === 'sticky') {
      c.save(); c.shadowColor = 'rgba(0,0,0,.22)'; c.shadowBlur = 14; c.shadowOffsetY = 6;
      c.fillStyle = n.color || STICKY[0]; c.beginPath(); c.roundRect(r.x, r.y, r.w, r.h, 3); c.fill(); c.restore();
      const fs = parseFloat((els[n.id] && els[n.id].style.fontSize) || '20');
      drawText(c, n.text || '', { x: r.x + 14, y: r.y + 14, w: r.w - 28, h: r.h - 28 }, `500 ${fs}px ${ui}`, T.sticky, 1.25);
    } else if (n.type === 'shape') {
      c.fillStyle = n.color || '#A9D4FF'; c.strokeStyle = 'rgba(0,0,0,.18)'; c.lineWidth = 1.5; c.beginPath();
      if (n.shape === 'ellipse') c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2 - 1, r.h / 2 - 1, 0, 0, Math.PI * 2);
      else if (n.shape === 'diamond') { c.moveTo(r.x + r.w / 2, r.y + 1); c.lineTo(r.x + r.w - 1, r.y + r.h / 2); c.lineTo(r.x + r.w / 2, r.y + r.h - 1); c.lineTo(r.x + 1, r.y + r.h / 2); c.closePath(); }
      else c.roundRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2, 10);
      c.fill(); c.stroke();
      const inset = n.shape === 'diamond' ? r.w * 0.2 : n.shape === 'ellipse' ? r.w * 0.12 : 16;
      drawText(c, n.text || '', { x: r.x + inset, y: r.y + 12, w: r.w - inset * 2, h: r.h - 24 }, `500 15px ${ui}`, T.sticky, 1.3);
    } else if (n.type === 'text') {
      const fs = n.size || 20, wt = n.sketch ? 400 : fs >= 32 ? 700 : 500, fam = n.sketch && n.font !== 'normal' ? hand : ui;
      drawText(c, n.text || '', { x: r.x + 4, y: r.y + 2, w: n.w ? r.w - 8 : Infinity, h: r.h - 4 }, `${wt} ${fs}px ${fam}`, inkOf(n.color) || T.ink, 1.3, 'left');
    } else if (n.type === 'stroke') {
      c.save(); c.translate(n.x, n.y); c.strokeStyle = inkOf(n.color) || T.ink; c.lineWidth = n.width || 3; c.stroke(new Path2D(strokePath(n.pts))); c.restore();
    } else if (n.type === 'node') {
      const dim = greyed(n.id), m = M[n.id] || { depth: 0 }, col = dim ? '#8790A3' : m.color || '#8790A3';
      c.save(); if (dim) c.globalAlpha = 0.42;
      c.beginPath();
      if (m.depth === 0) {
        const own = n.color ? (dim ? '#8790A3' : n.color) : null;
        c.save(); c.shadowColor = 'rgba(0,0,0,.16)'; c.shadowBlur = 16; c.shadowOffsetY = 6;
        c.fillStyle = own || T.rootBg; c.roundRect(r.x, r.y, r.w, r.h, 14); c.fill(); c.restore();
        drawText(c, n.text || 'Hauptthema', { x: r.x + 22, y: r.y + 14, w: r.w - 44, h: r.h - 28 }, `700 21px ${disp}`, own ? '#fff' : T.rootFg, 1.35);
      } else {
        const l1 = m.depth === 1, bw = l1 ? 2 : 1.5;
        c.fillStyle = mix(col, T.surface, l1 ? 0.15 : 0.10); c.roundRect(r.x + bw / 2, r.y + bw / 2, r.w - bw, r.h - bw, l1 ? 11 : 9); c.fill();
        c.strokeStyle = l1 ? col : mix(col, T.surface, 0.38); c.lineWidth = bw; c.stroke();
        const px = l1 ? 15 : 13, py = l1 ? 9 : 7;
        drawText(c, n.text || 'Thema', { x: r.x + px, y: r.y + py, w: r.w - px * 2 + 1, h: r.h - py * 2 }, `${l1 ? 600 : 400} ${l1 ? 16 : 15}px ${ui}`, T.ink, 1.35);
      }
      if (n.anki && ankiImg && ankiImg.naturalWidth) { // the Anki symbol at the top right corner, as on the screen
        const x = r.x + r.w - 11, y = r.y - 9;
        c.beginPath(); c.roundRect(x - 1.5, y - 1.5, 23, 23, 6); c.fillStyle = T.surface; c.fill();
        c.drawImage(ankiImg, x, y, 20, 20);
      }
      c.restore();
    }
  }
  cv.toBlob(blob => { if (blob) saveFile(fileBase() + '.png', blob); else toast('Das Bild ist zu groß für den Export.'); }, 'image/png');
}

/* ================= sample board ================= */
function sampleItems() {
  const out = [], add = o => { o.id = uid(); o.z = out.length + 1; out.push(o); return o; };
  const root = add({ type: 'node', parent: null, order: 1, x: 0, y: 0, text: 'Sommerfest planen' });
  const br = (text, side, color, order, kids) => {
    const n = add({ type: 'node', parent: root.id, side, color, order, text });
    kids.forEach((t, i) => add({ type: 'node', parent: n.id, order: i + 1, text: t }));
    return n;
  };
  br('Ort', 'r', BRANCH[0], 1, ['Garten hinter dem Haus', 'Plan B: Gemeindesaal']);
  const food = br('Essen & Getränke', 'r', BRANCH[1], 2, ['Grillen', 'Salate bringen die Gäste mit', 'Getränkeliste bis Freitag']);
  br('Gäste', 'l', BRANCH[2], 3, ['Einladungen bis 1. Juni', 'Nachbarn fragen']);
  br('Programm', 'l', BRANCH[4], 4, ['Musik-Playlist', 'Spiele für Kinder']);
  add({ type: 'text', x: -330, y: -250, text: 'Beispiel-Board: zum Ausprobieren, Ändern und Löschen', size: 24 });
  const s1 = add({ type: 'sticky', x: 620, y: -300, w: 190, h: 190, color: STICKY[0], text: 'Budget: ca. 300 €' });
  add({ type: 'sticky', x: 620, y: 150, w: 190, h: 190, color: STICKY[2], text: 'Wer kümmert sich um die Musikanlage?' });
  add({ type: 'link', a: { id: s1.id }, b: { id: food.id }, arrow: 'end', label: 'gilt für', z: 0 });
  return out.map(sanitize);
}

/* ================= UI wiring & boot ================= */
function toggleHelp() { const h = $('#help'); h.hidden = !h.hidden; closeMenus(); }
const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; $('#app').appendChild(tip);
document.querySelectorAll('.tool, .mode').forEach(b => {
  b.addEventListener('click', () => {
    if (b.dataset.act === 'image') { pickImages(); return; }
    if (b.dataset.mode) {
      setMode(b.dataset.mode);
      if (S.mode === 'draw' && !lsGet('drawHint')) { // once: how it works
        lsSet('drawHint', true);
        toast('Zeichen-Modus: Formen und Pfeile aufziehen. Pfeile haften an Formen und Themen. Doppelklick auf die Fläche schreibt Text.', 7000);
      }
    } else setTool(b.dataset.tool);
    stage.focus({ preventScroll: true });
  });
  b.addEventListener('pointerenter', () => {
    tip.innerHTML = esc(b.dataset.tip) + (b.dataset.key ? `<kbd>${b.dataset.key}</kbd>` : ''); tip.hidden = false;
    const r = b.getBoundingClientRect(); tip.style.left = r.right + 10 + 'px'; tip.style.top = r.top + r.height / 2 - tip.offsetHeight / 2 + 'px';
  });
  b.addEventListener('pointerleave', () => { tip.hidden = true; });
});
$('#undoBtn').addEventListener('click', () => { undo(); stage.focus({ preventScroll: true }); });
$('#redoBtn').addEventListener('click', () => { redo(); stage.focus({ preventScroll: true }); });
$('#zoomIn').addEventListener('click', () => zoomBy(1.25));
$('#zoomOut').addEventListener('click', () => zoomBy(0.8));
$('#zoomPct').addEventListener('click', () => zoomTo(1));
$('#zoomFit').addEventListener('click', fitAll);
$('#helpBtn').addEventListener('click', toggleHelp);
$('#helpClose').addEventListener('click', () => { $('#help').hidden = true; });
$('#logoutBtn').addEventListener('click', async () => { try { await api('POST', '/api/logout', {}); } catch (e) { /* ignore */ } location.href = '/login'; });
$('#boardBtn').addEventListener('click', e => openMenu('#boardsMenu', e.currentTarget, false));
$('#boardBtn').addEventListener('dblclick', startRename);
$('#exportBtn').addEventListener('click', e => openMenu('#exportMenu', e.currentTarget, true));
$('#emptyNew').addEventListener('click', newBlankBoard);
$('#emptySample').addEventListener('click', () => createBoard(nextName('Beispiel: Sommerfest'), sampleItems()));
addEventListener('resize', () => { measureNotes(); applyCam(); render(); });
darkMQ.addEventListener('change', () => { styleKey = ''; render(); }); // drawings show their colours for the new look
addEventListener('beforeunload', e => {
  if (Server.pending()) { Server.flush(); e.preventDefault(); e.returnValue = ''; }
});

async function boot() {
  applyCam();
  setStatus('busy');
  try {
    const h = await api('GET', '/api/health');
    $('#appVersion').textContent = `Ideenraum ${h.version} · Datenformat ${h.format}`;
    $('#logoutBtn').hidden = !h.login;
  } catch (e) { /* shown below */ }
  connectEvents();
  for (let attempt = 0; ; attempt++) {
    try { onBoards(await Server.listBoards()); Server.status(); return; }
    catch (e) {
      $('#loadingText').textContent = 'Der Server ist gerade nicht erreichbar. Neuer Versuch in ein paar Sekunden …';
      setStatus('offline');
      await new Promise(r => setTimeout(r, Math.min(10000, 2000 + attempt * 1000)));
    }
  }
}
boot();
