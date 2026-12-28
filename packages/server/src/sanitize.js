// Defense in depth: coerce untrusted annotation data before it is stored or broadcast.
// Valid data from the PointOut SDK passes through unchanged.

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TYPES = new Set(['pin', 'rect', 'arrow', 'pen', 'text']);
const MAX_NAME = 80;
const MAX_TEXT = 4000;
const MAX_PAGE = 2048;
const MAX_POINTS = 5000;
const MAX_COMMENTS = 500;
const MAX_ANCHOR_SEL = 1024;
const MAX_ANCHOR_TEXT = 120;

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const optNum = (v) => (v === undefined || v === null ? undefined : num(v));
const optStr = (v, max) => (v === undefined || v === null ? undefined : str(v, max));

function user(v) {
  const u = isObj(v) ? v : {};
  return { name: str(u.name, MAX_NAME) || 'Guest', role: u.role === 'developer' ? 'developer' : 'client' };
}
function points(v) {
  return Array.isArray(v) ? v.slice(0, MAX_POINTS).filter(isObj).map((p) => ({ x: num(p.x), y: num(p.y) })) : undefined;
}
function comments(v) {
  return Array.isArray(v)
    ? v.slice(0, MAX_COMMENTS).filter(isObj).map((c) => ({ author: user(c.author), message: str(c.message, MAX_TEXT), createdAt: num(c.createdAt) }))
    : undefined;
}

// The element a mark was drawn on (see the SDK's utils/anchor.ts). Only used as a selector and text by the SDK.
function anchor(v) {
  if (!isObj(v) || typeof v.sel !== 'string' || !v.sel || v.sel.length > MAX_ANCHOR_SEL) return undefined;
  return { sel: v.sel, text: optStr(v.text, MAX_ANCHOR_TEXT), x: num(v.x), y: num(v.y), w: num(v.w), h: num(v.h), vw: num(v.vw), vh: num(v.vh) };
}

export function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

/** Returns a clean annotation, or null if it cannot be one (bad id/type). */
export function sanitizeAnnotation(a) {
  if (!isObj(a) || !isValidId(a.id) || !TYPES.has(a.type)) return null;
  // Rebuilt from known fields only; anything else the sender added is dropped.
  return {
    id: a.id,
    type: a.type,
    page: str(a.page, MAX_PAGE),
    x: optNum(a.x),
    y: optNum(a.y),
    width: optNum(a.width),
    height: optNum(a.height),
    points: points(a.points),
    coordinateSpace: a.coordinateSpace === 'document' ? 'document' : undefined,
    anchor: anchor(a.anchor),
    color: typeof a.color === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(a.color) ? a.color : '#ff4d4f',
    message: optStr(a.message, MAX_TEXT),
    comments: comments(a.comments),
    author: user(a.author),
    resolved: a.resolved === true,
    createdAt: num(a.createdAt) || Date.now(),
  };
}

/** Keeps only the fields an update may change. */
export function sanitizePatch(p) {
  const out = {};
  if (!isObj(p)) return out;
  if (has(p, 'resolved')) out.resolved = p.resolved === true;
  if (has(p, 'message')) out.message = optStr(p.message, MAX_TEXT);
  if (has(p, 'comments')) out.comments = comments(p.comments) ?? [];
  if (has(p, 'color') && typeof p.color === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(p.color)) out.color = p.color;
  for (const k of ['x', 'y', 'width', 'height']) if (has(p, k)) out[k] = optNum(p[k]);
  if (has(p, 'points')) out.points = points(p.points);
  return out;
}
