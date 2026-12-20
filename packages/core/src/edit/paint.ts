/**
 * Painting into feature layers (MAP-EDITOR.md §6). Pure functions on shapes: the editor collects the
 * features of a layer, the stroke and the mask, and writes what comes back.
 */
import { difference, dist, intersection, polyArea, union, type MultiPoly, type Poly, type Pt, type Line } from "../geometry.ts";

/** What a stroke does where it meets other features of an exclusive layer. */
export type PaintMode = "take" | "empty" | "overlap";
export const PAINT_MODES: { id: PaintMode; label: string; title: string }[] = [
  { id: "take", label: "Take from neighbours", title: "The stroke is added to the active feature and removed from every other feature in the layer" },
  { id: "empty", label: "Fill empty only", title: "Only area that no feature in the layer owns is added; borders stay as they are" },
  { id: "overlap", label: "Overlap", title: "Ignore the layer's rule for this stroke (Checks reports the overlap)" },
];

export interface PaintFeature { id: string; shape: MultiPoly }

export interface PaintInput {
  /** The feature painted into. */
  active: PaintFeature;
  /** The other features of its exclusive group (empty for an overlap layer). Locked ones are left out by the caller. */
  neighbours: PaintFeature[];
  /** The stroke's area, in space units. */
  stroke: MultiPoly;
  /** Painting only happens inside the mask (land, water, the parent region). */
  mask?: MultiPoly | null;
  mode: PaintMode;
  /** Subtract: the stroke is removed from the active feature only. */
  op: "add" | "subtract";
}

export interface PaintResult {
  /** The new shape of every feature that changed (an empty list: nothing of it is left). */
  changed: Map<string, MultiPoly>;
  /** Area added to (or removed from) the active feature. */
  area: number;
  /** Area taken from each neighbour. */
  taken: Map<string, number>;
}

export const multiArea = (m: MultiPoly) => m.reduce((s, p) => s + polyArea(p), 0);

type Box = [number, number, number, number];
export function boxOf(m: MultiPoly): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of m) for (const q of p[0]) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
  return [x0, y0, x1, y1];
}
export const boxesMeet = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
export const boxPoly = (b: Box, pad = 0): MultiPoly => [[[[b[0] - pad, b[1] - pad], [b[2] + pad, b[1] - pad], [b[2] + pad, b[3] + pad], [b[0] - pad, b[3] + pad]]]];

/** The parts of a multipolygon whose box meets `b` (cheap clipping before a boolean operation). */
const near = (m: MultiPoly, b: Box) => m.filter((p) => boxesMeet(boxOf([p]), b));

/**
 * Apply a stroke to a layer. In an exclusive layer, *take* removes the painted area from every
 * neighbour, so the layer keeps tiling: no overlap and no gap, since what one feature loses the other
 * gains from the same polygon.
 */
export function paintFeature(i: PaintInput): PaintResult {
  const changed = new Map<string, MultiPoly>(), taken = new Map<string, number>();
  let s = i.stroke;
  if (!s.length) return { changed, area: 0, taken };
  const sb = boxOf(s);
  if (i.mask) s = intersection(s, near(i.mask, sb));
  if (!s.length) return { changed, area: 0, taken };
  const before = multiArea(i.active.shape);
  if (i.op === "subtract") {
    const next = difference(i.active.shape, s);
    const area = before - multiArea(next);
    if (area > 0) changed.set(i.active.id, next);
    return { changed, area, taken };
  }
  const others = i.neighbours.filter((n) => n.id !== i.active.id && n.shape.length && boxesMeet(boxOf(n.shape), sb));
  if (i.mode === "empty" && others.length) s = difference(s, union(others.map((n) => near(n.shape, sb))));
  if (!s.length) return { changed, area: 0, taken };
  const next = union([i.active.shape, s]);
  const area = multiArea(next) - before;
  if (area > 0) changed.set(i.active.id, next);
  if (i.mode === "take") {
    for (const n of others) {
      const nb = multiArea(n.shape);
      const nn = difference(n.shape, s);
      const lost = nb - multiArea(nn);
      if (lost > 0) { changed.set(n.id, nn); taken.set(n.id, lost); }
    }
  }
  return { changed, area, taken };
}

/** Erase an area from every feature given (the eraser: any unlocked feature under the brush). */
export function eraseFeatures(features: PaintFeature[], area: MultiPoly): PaintResult {
  const changed = new Map<string, MultiPoly>(), taken = new Map<string, number>();
  if (!area.length) return { changed, area: 0, taken };
  const b = boxOf(area);
  for (const f of features) {
    if (!f.shape.length || !boxesMeet(boxOf(f.shape), b)) continue;
    const next = difference(f.shape, area);
    const lost = multiArea(f.shape) - multiArea(next);
    if (lost > 0) { changed.set(f.id, next); taken.set(f.id, lost); }
  }
  return { changed, area: [...taken.values()].reduce((s, x) => s + x, 0), taken };
}

/** A brush shape for a stroke: round (circles) or square, and a varying radius (pen pressure). */
export function brushArea(stroke: Line, radius: number | number[], shape: "round" | "square" = "round"): MultiPoly {
  if (!stroke.length) return [];
  const rad = (k: number) => Math.max(1e-9, Array.isArray(radius) ? radius[Math.min(k, radius.length - 1)] : radius);
  const sides = shape === "square" ? 4 : 16, rot = shape === "square" ? Math.PI / 4 : 0;
  const stamp = (c: Pt, r: number): Poly => {
    const rr = shape === "square" ? r * Math.SQRT2 : r;
    return [Array.from({ length: sides }, (_, k) => { const t = rot + (k / sides) * Math.PI * 2; return [c[0] + Math.cos(t) * rr, c[1] + Math.sin(t) * rr] as Pt; })];
  };
  // one stamp per point, plus the hull between neighbouring stamps (so fast strokes leave no beads)
  const parts: MultiPoly[] = [[stamp(stroke[0], rad(0))]];
  for (let k = 1; k < stroke.length; k++) {
    const a = stroke[k - 1], b = stroke[k], ra = rad(k - 1), rb = rad(k);
    parts.push([stamp(b, rb)]);
    if (dist(a, b) > 1e-9) parts.push([segmentHull(a, b, ra, rb, shape)]);
  }
  return union(parts);
}

/** The quadrilateral joining two stamps along a segment. */
function segmentHull(a: Pt, b: Pt, ra: number, rb: number, shape: "round" | "square"): Poly {
  if (shape === "square") {
    // the union of the two squares' corners: an axis-aligned sweep
    const pts: Pt[] = [];
    for (const [c, r] of [[a, ra], [b, rb]] as [Pt, number][]) for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pts.push([c[0] + dx * r, c[1] + dy * r]);
    return [convexHull(pts)];
  }
  const d = dist(a, b), nx = -(b[1] - a[1]) / d, ny = (b[0] - a[0]) / d;
  return [[[a[0] + nx * ra, a[1] + ny * ra], [b[0] + nx * rb, b[1] + ny * rb], [b[0] - nx * rb, b[1] - ny * rb], [a[0] - nx * ra, a[1] - ny * ra]]];
}

/** Monotone chain convex hull (counter-clockwise). */
export function convexHull(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: Pt[] = [], hi: Pt[] = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo.at(-2)!, lo.at(-1)!, q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (hi.length >= 2 && cross(hi.at(-2)!, hi.at(-1)!, q) <= 0) hi.pop(); hi.push(q); }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)];
}

/** A closed freehand loop as an area (the lasso). Self-crossing loops are cleaned up by the union. */
export function lassoArea(loop: Line): MultiPoly {
  if (loop.length < 3) return [];
  return union([[[loop]]]);
}

/** Round every coordinate to a step (the same grid for every feature, so shared points stay shared). */
export function roundMulti(m: MultiPoly, step: number): MultiPoly {
  if (!(step > 0)) return m;
  const r = (v: number) => Math.round(v / step) * step;
  const dp = Math.max(0, -Math.floor(Math.log10(step)));
  const fix = (v: number) => Number(r(v).toFixed(dp));
  const out: MultiPoly = [];
  for (const p of m) {
    const np: Poly = [];
    for (const ring of p) {
      const nr: Pt[] = [];
      for (const q of ring) { const x: Pt = [fix(q[0]), fix(q[1])]; const l = nr.at(-1); if (!l || l[0] !== x[0] || l[1] !== x[1]) nr.push(x); }
      if (nr.length > 1 && nr[0][0] === nr.at(-1)![0] && nr[0][1] === nr.at(-1)![1]) nr.pop();
      if (nr.length >= 3) np.push(nr);
      else if (!np.length) break;   // the outer ring vanished: drop the polygon
    }
    if (np.length) out.push(np);
  }
  return out;
}
