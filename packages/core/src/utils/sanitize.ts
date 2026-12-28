import type { Annotation, AnnotationAnchor, AnnotationComment, AnnotationType, Point, PointOutUser } from '../types';
import { MAX_ANCHOR_SEL, MAX_ANCHOR_TEXT } from './anchor';

// Everything arriving from the relay (or localStorage) is untrusted: anyone holding the
// public token can send arbitrary JSON. Coerce it to the expected shape before rendering.

const TYPES: readonly AnnotationType[] = ['pin', 'rect', 'arrow', 'pen', 'text'];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
export const MAX_NAME = 80;
export const MAX_TEXT = 4000;
const MAX_PAGE = 2048;
const MAX_POINTS = 5000;
const MAX_COMMENTS = 500;
const DEFAULT_COLOR = '#ff4d4f';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const optNum = (v: unknown): number | undefined => (v === undefined || v === null ? undefined : num(v));
const optStr = (v: unknown, max: number): string | undefined => (v === undefined || v === null ? undefined : str(v, max));

export function sanitizeId(v: unknown): string | null {
  return typeof v === 'string' && ID_RE.test(v) ? v : null;
}

export function sanitizeColor(v: unknown): string {
  return typeof v === 'string' && COLOR_RE.test(v) ? v : DEFAULT_COLOR;
}

export function sanitizeUser(v: unknown): PointOutUser {
  const u = isObj(v) ? v : {};
  return { name: str(u.name, MAX_NAME) || 'Guest', role: u.role === 'developer' ? 'developer' : 'client' };
}

function sanitizePoints(v: unknown): Point[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.slice(0, MAX_POINTS).filter(isObj).map((p) => ({ x: num(p.x), y: num(p.y) }));
}

function sanitizeComments(v: unknown): AnnotationComment[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v
    .slice(0, MAX_COMMENTS)
    .filter(isObj)
    .map((c) => ({ author: sanitizeUser(c.author), message: str(c.message, MAX_TEXT), createdAt: num(c.createdAt) }));
}

function sanitizeAnchor(v: unknown): AnnotationAnchor | undefined {
  // Only ever passed to querySelector (in a try) and compared as text; never inserted into HTML.
  if (!isObj(v) || typeof v.sel !== 'string' || !v.sel || v.sel.length > MAX_ANCHOR_SEL) return undefined;
  return {
    sel: v.sel,
    text: optStr(v.text, MAX_ANCHOR_TEXT),
    x: num(v.x),
    y: num(v.y),
    w: num(v.w),
    h: num(v.h),
    vw: num(v.vw),
    vh: num(v.vh),
  };
}

export function sanitizeAnnotation(v: unknown): Annotation | null {
  if (!isObj(v)) return null;
  const id = sanitizeId(v.id);
  const type = TYPES.find((t) => t === v.type);
  if (!id || !type) return null;
  return {
    id,
    type,
    page: str(v.page, MAX_PAGE),
    x: optNum(v.x),
    y: optNum(v.y),
    width: optNum(v.width),
    height: optNum(v.height),
    points: sanitizePoints(v.points),
    coordinateSpace: v.coordinateSpace === 'document' ? 'document' : undefined,
    anchor: sanitizeAnchor(v.anchor),
    color: sanitizeColor(v.color),
    message: optStr(v.message, MAX_TEXT),
    comments: sanitizeComments(v.comments),
    author: sanitizeUser(v.author),
    resolved: v.resolved === true,
    createdAt: num(v.createdAt),
  };
}

/** Keeps only the fields an update may change (also blocks `__proto__`-style keys before Object.assign). */
export function sanitizePatch(v: unknown): Partial<Annotation> {
  const out: Partial<Annotation> = {};
  if (!isObj(v)) return out;
  if (has(v, 'resolved')) out.resolved = v.resolved === true;
  if (has(v, 'message')) out.message = optStr(v.message, MAX_TEXT);
  if (has(v, 'comments')) out.comments = sanitizeComments(v.comments) ?? [];
  if (has(v, 'color')) out.color = sanitizeColor(v.color);
  for (const k of ['x', 'y', 'width', 'height'] as const) if (has(v, k)) out[k] = optNum(v[k]);
  if (has(v, 'points')) out.points = sanitizePoints(v.points);
  return out;
}
