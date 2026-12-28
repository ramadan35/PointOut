import type { Annotation, AnnotationAnchor, AnnotationType, Point } from '../types';

// Element anchoring: a note remembers the page element it was drawn on, so every viewer sees it on that
// element even when their window size reflows the page. The stored x/y/points stay as the fallback.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Geometry {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  points?: Point[];
}

export interface Placement {
  geom: Geometry;
  /** The anchor element exists but is not showing at this window size or scroll state. */
  hidden: boolean;
  /** The anchor sits inside a sticky/fixed element, so it moves while scrolling and must be re-placed. */
  live: boolean;
}

export const MAX_ANCHOR_SEL = 1024;
export const MAX_ANCHOR_TEXT = 120;

export const anchorText = (el: Element) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, MAX_ANCHOR_TEXT);

/** What the element shows, in document pixels: the extent of its text and children (a heading's words, not its
 * full-width block), so a box drawn around text matches it and follows its wrapping. Empty elements use their own box. */
function docBox(el: Element): Box {
  let r = el.getBoundingClientRect();
  if ((el.textContent || '').trim()) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const t = range.getBoundingClientRect();
    if (t.width > 0 && t.height > 0) r = t;
  }
  return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
}

function iou(a: Box, b: Box): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const i = Math.max(0, w) * Math.max(0, h);
  const u = a.width * a.height + b.width * b.height - i;
  return u > 0 ? i / u : 0;
}

function isStable(id: string): boolean {
  // Skip runtime-generated ids (React's useId gives ":r1:") and ids that are not unique on the page.
  return !!id && !id.includes(':') && document.querySelectorAll(`#${CSS.escape(id)}`).length === 1;
}

/** A structural selector: from the nearest stable id (or body) down via :nth-of-type. */
export function selectorFor(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    if (isStable(cur.id)) {
      parts.unshift(`#${CSS.escape(cur.id)}`);
      return parts.join('>');
    }
    const tag = cur.localName;
    let i = 1;
    for (let s = cur.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === tag) i++;
    parts.unshift(`${CSS.escape(tag)}:nth-of-type(${i})`);
    cur = cur.parentElement;
  }
  parts.unshift('body');
  return parts.join('>');
}

/** The probe point used to find the anchor element, and the box the anchor should fit best. */
/** The probe points used to find the anchor element, and the box the anchor should fit best. */
function target(type: AnnotationType, g: Geometry): { probes: Point[]; box: Box; point: boolean } | null {
  if (type === 'pin' || type === 'text') {
    if (g.x == null || g.y == null) return null;
    return { probes: [{ x: g.x, y: g.y }], box: { x: g.x, y: g.y, width: 0, height: 0 }, point: true };
  }
  if (type === 'arrow') {
    const head = g.points?.[1] ?? g.points?.[0];
    if (!head) return null;
    return { probes: [head], box: { x: head.x, y: head.y, width: 0, height: 0 }, point: true };
  }
  let box: Box;
  if (type === 'rect') {
    if (g.x == null || g.y == null) return null;
    box = { x: g.x, y: g.y, width: g.width ?? 0, height: g.height ?? 0 };
  } else {
    const pts = g.points ?? [];
    if (!pts.length) return null;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }
  // The centre can fall in a gap between elements, so probe a few more points inside the area.
  const probes = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([fx, fy]) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy }));
  return { probes, box, point: false };
}

/**
 * Finds the element under a new annotation (document coordinates, visible in the viewport right now).
 * Point marks take the innermost block element; areas and drawings take the ancestor that fits them best.
 */
export function createAnchor(type: AnnotationType, g: Geometry, ignore?: Element): AnnotationAnchor | undefined {
  const t = target(type, g);
  if (!t) return undefined;
  // Innermost first: the ancestors of the topmost page element under each probe point that is on screen.
  const chain: Element[] = [];
  for (const probe of t.probes) {
    const vx = probe.x - window.scrollX;
    const vy = probe.y - window.scrollY;
    if (vx < 0 || vy < 0 || vx >= window.innerWidth || vy >= window.innerHeight) continue;
    const top = document
      .elementsFromPoint(vx, vy)
      .find((el) => !(ignore && (el === ignore || ignore.contains(el))) && el !== document.body && el !== document.documentElement);
    for (let el: Element | null = top ?? null; el && el !== document.body; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && !chain.includes(el)) chain.push(el);
    }
  }
  if (!chain.length) return undefined;

  let pick = chain[0];
  if (t.point) {
    pick = chain.find((el) => !/^(inline|contents)$/.test(getComputedStyle(el).display)) ?? chain[0];
  } else {
    let best = -1;
    for (const el of chain) {
      const v = iou(t.box, docBox(el));
      if (v > best) {
        best = v;
        pick = el;
      }
    }
  }

  pick = flipCard(pick);
  const b = docBox(pick);
  return {
    sel: selectorFor(pick),
    text: anchorText(pick) || undefined,
    x: b.x,
    y: b.y,
    w: b.width,
    h: b.height,
    vw: window.innerWidth,
    vh: window.innerHeight,
  };
}

/** Resolves the stored selector; if the element's text changed, looks for the same text elsewhere first. */
export function findAnchor(a: AnnotationAnchor): Element | null {
  let el: Element | null = null;
  try {
    el = document.querySelector(a.sel);
  } catch {
    el = null;
  }
  if (el && (!a.text || anchorText(el) === a.text)) return el;
  if (a.text) {
    const last = a.sel.split('>').pop() ?? '';
    const tag = /^[a-z][a-z0-9-]*/i.exec(last)?.[0] ?? '*';
    const matches = Array.from(document.body.querySelectorAll(tag)).filter((c) => anchorText(c) === a.text);
    if (matches.length === 1) return matches[0];
  }
  return el;
}

const boxOf = (el: Element) => el.getBoundingClientRect();
const sameBox = (a: DOMRect, b: DOMRect) =>
  Math.abs(a.left - b.left) < 2 && Math.abs(a.top - b.top) < 2 && Math.abs(a.width - b.width) < 2 && Math.abs(a.height - b.height) < 2;

/** A face of a flip card (a backface-hidden element with a sibling face on the same box) is replaced by the card,
 * so the note stays on the card whichever side is showing. */
function flipCard(el: Element): Element {
  let cur: Element | null = el;
  for (let i = 0; cur && cur !== document.body && i < 8; i++, cur = cur.parentElement) {
    if (getComputedStyle(cur).backfaceVisibility !== 'hidden') continue;
    const face = cur;
    const parent = face.parentElement;
    const twin = parent && Array.from(parent.children).some((c) => c !== face && getComputedStyle(c).backfaceVisibility === 'hidden' && sameBox(boxOf(c), boxOf(face)));
    return twin && parent ? parent : el;
  }
  return el;
}

/** True when the element sits on a backface-hidden surface that is currently turned away (a ring card at the back).
 * A surface's orientation is its transform combined with its ancestors' up to the root of its 3D rendering context. */
function facesAway(el: Element): boolean {
  for (let face: Element | null = el; face && face !== document.body; face = face.parentElement) {
    if (getComputedStyle(face).backfaceVisibility !== 'hidden') continue;
    let m = new DOMMatrix();
    for (let cur: Element | null = face; cur && cur !== document.body; cur = cur.parentElement) {
      const t = getComputedStyle(cur).transform;
      if (t && t !== 'none') m = new DOMMatrix(t).multiply(m);
      const parent: Element | null = cur.parentElement;
      if (!parent || getComputedStyle(parent).transformStyle !== 'preserve-3d') break;
    }
    if (m.m33 < 0) return true;
  }
  return false;
}

/** True when the element moves without the page scrolling: inside sticky/fixed content or an inner scroller (a carousel). */
export function isLive(el: Element): boolean {
  for (let cur: Element | null = el; cur && cur !== document.body; cur = cur.parentElement) {
    const cs = getComputedStyle(cur);
    if (cs.position === 'sticky' || cs.position === 'fixed') return true;
    if (cur !== el && /(auto|scroll)/.test(cs.overflowX + cs.overflowY)) return true;
  }
  return false;
}

/** True when an ancestor that clips its overflow (a carousel, a card) has the element's centre outside it. */
function clippedOut(el: Element): boolean {
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  for (let cur: Element | null = el.parentElement; cur && cur !== document.body; cur = cur.parentElement) {
    const cs = getComputedStyle(cur);
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const c = cur.getBoundingClientRect();
    if (cx < c.left || cx > c.right || cy < c.top || cy > c.bottom) return true;
  }
  return false;
}

function isShowing(el: Element, box: Box): boolean {
  if (box.width <= 0 || box.height <= 0) return false;
  if (getComputedStyle(el).visibility === 'hidden' || facesAway(el) || clippedOut(el)) return false;
  let opacity = 1;
  for (let cur: Element | null = el; cur && cur !== document.body; cur = cur.parentElement) {
    opacity *= Number(getComputedStyle(cur).opacity) || 0;
    if (opacity < 0.5) return false;
  }
  return true;
}

/** Maps the annotation from the anchor's box at creation onto the element's box now. */
export function placeAnnotation(a: Annotation, el: Element, live: boolean): Placement {
  const anchor = a.anchor!;
  const to = docBox(el);
  if (!isShowing(el, to)) return { geom: {}, hidden: true, live };
  // Tiny anchors (a thin rule, an icon) only move the note; anything larger also scales it.
  const sx = anchor.w >= 8 ? to.width / anchor.w : 1;
  const sy = anchor.h >= 8 ? to.height / anchor.h : 1;
  const map = (p: Point): Point => ({ x: to.x + (p.x - anchor.x) * sx, y: to.y + (p.y - anchor.y) * sy });
  let geom: Geometry;
  if (a.type === 'rect') {
    const p = map({ x: a.x ?? 0, y: a.y ?? 0 });
    geom = { x: p.x, y: p.y, width: (a.width ?? 0) * sx, height: (a.height ?? 0) * sy };
  } else if (a.type === 'pen') {
    geom = { points: (a.points ?? []).map(map) };
  } else if (a.type === 'arrow') {
    // The head follows the element; the arrow keeps its original length and direction.
    const pts = a.points ?? [];
    const head = pts[1] ?? pts[0];
    const h = map(head);
    geom = { points: pts.map((p) => ({ x: h.x + p.x - head.x, y: h.y + p.y - head.y })) };
  } else {
    geom = map({ x: a.x ?? 0, y: a.y ?? 0 });
  }
  return { geom, hidden: false, live };
}
