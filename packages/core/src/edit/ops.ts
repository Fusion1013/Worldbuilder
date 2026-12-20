/**
 * Structural operations (MAP-EDITOR.md §5.4): split along a knife line, Voronoi subdivision, offset,
 * smoothing, and converting between lines and areas. Merge, cut hole and clip are plain booleans
 * (`union`, `difference`, `intersection`) and need nothing more.
 */
import { dist, difference, intersection, simplify, union, type Line, type MultiPoly, type Poly, type Pt, type Ring } from "../geometry.ts";
import { boxOf, brushArea, multiArea } from "./paint.ts";

/** The connected parts of a multipolygon, largest first, each a multipolygon of one polygon. */
export const partsOf = (m: MultiPoly): MultiPoly[] => m.map((p) => [p] as MultiPoly).sort((a, b) => multiArea(b) - multiArea(a));

/**
 * Split an area along a line drawn across it (the knife). The line's ends are carried on straight
 * out of the shape's box, then closed round one side by a large circle; one side of the cut is the
 * shape inside that loop, the other the rest, so the parts tile the shape exactly. Returns the parts
 * (largest first), or null if the line doesn't cut it in two.
 */
export function splitByLine(all: MultiPoly, line: Line): MultiPoly[] | null {
  if (line.length < 2 || !all.length) return null;
  // a knife cuts only the parts its line crosses; the parts it misses stay with the largest piece
  const polys = all.filter((poly) => poly.some((ring) => lineCrossesRing(line, ring)));
  const missed = all.filter((poly) => !polys.includes(poly));
  if (!polys.length) return null;
  const [x0, y0, x1, y1] = boxOf(polys);
  const c: Pt = [(x0 + x1) / 2, (y0 + y1) / 2];
  const R = Math.max(x1 - x0, y1 - y0, 1e-9) * 2 + dist(c, line[0]) + dist(c, line.at(-1)!);
  const out = (a: Pt, b: Pt): Pt => { const d = dist(a, b) || 1; return [b[0] + ((b[0] - a[0]) / d) * R, b[1] + ((b[1] - a[1]) / d) * R]; };
  const s = out(line[1], line[0]), e = out(line.at(-2)!, line.at(-1)!);
  const radial = (p: Pt): Pt => { const d = dist(c, p) || 1; return [c[0] + ((p[0] - c[0]) / d) * R * 3, c[1] + ((p[1] - c[1]) / d) * R * 3]; };
  const ang = (p: Pt) => Math.atan2(p[1] - c[1], p[0] - c[0]);
  // round the far circle from the end back to the start, counter-clockwise
  let a0 = ang(e), a1 = ang(s);
  while (a1 <= a0) a1 += Math.PI * 2;
  const arcPts: Pt[] = [];
  const steps = Math.max(4, Math.ceil(((a1 - a0) / (Math.PI * 2)) * 48));
  for (let k = 1; k < steps; k++) { const t = a0 + ((a1 - a0) * k) / steps; arcPts.push([c[0] + Math.cos(t) * R * 3, c[1] + Math.sin(t) * R * 3]); }
  const loop: Ring = [s, ...line, e, radial(e), ...arcPts, radial(s)];
  const side: MultiPoly = union([[[loop]]]);
  const a = intersection(polys, side), b = difference(polys, side);
  if (!a.length || !b.length) return null;
  const parts = [...partsOf(a), ...partsOf(b)].sort((p, q) => multiArea(q) - multiArea(p));
  if (parts.length < 2) return null;
  if (missed.length) parts[0] = [...parts[0], ...missed];
  return parts;
}

function segmentsCross(p: Pt, q: Pt, r: Pt, s: Pt): boolean {
  const o = (a: Pt, b: Pt, c: Pt) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  return o(p, q, r) !== o(p, q, s) && o(r, s, p) !== o(r, s, q);
}

function lineCrossesRing(line: Line, ring: Ring): boolean {
  for (let i = 0; i + 1 < line.length; i++)
    for (let j = 0; j < ring.length; j++)
      if (segmentsCross(line[i], line[i + 1], ring[j], ring[(j + 1) % ring.length])) return true;
  return false;
}

/** A convex polygon clipped to the half-plane nearer `p` than `q` (Sutherland–Hodgman). */
function clipHalf(poly: Pt[], p: Pt, q: Pt): Pt[] {
  const m: Pt = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], n: Pt = [q[0] - p[0], q[1] - p[1]];
  const side = (x: Pt) => (x[0] - m[0]) * n[0] + (x[1] - m[1]) * n[1];   // < 0: p's side
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], sa = side(a), sb = side(b);
    if (sa <= 0) out.push(a);
    if ((sa < 0 && sb > 0) || (sa > 0 && sb < 0)) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

/**
 * Subdivide an area by seed points (MAP-EDITOR.md §8.3): each seed gets the part of the area nearer
 * to it than to any other seed. The parts tile the area exactly: each takes its Voronoi cell minus
 * the parts before it, and the last takes what is left.
 */
export function voronoiSplit(polys: MultiPoly, seeds: Pt[]): MultiPoly[] {
  if (seeds.length < 2) return [polys];
  const [x0, y0, x1, y1] = boxOf(polys);
  const pad = Math.max(x1 - x0, y1 - y0);
  const box: Pt[] = [[x0 - pad, y0 - pad], [x1 + pad, y0 - pad], [x1 + pad, y1 + pad], [x0 - pad, y1 + pad]];
  const parts: MultiPoly[] = [];
  let rest = polys;
  seeds.forEach((s, i) => {
    if (i === seeds.length - 1) { parts.push(rest); return; }
    let cell = box;
    for (let k = 0; k < seeds.length; k++) if (k !== i) cell = clipHalf(cell, s, seeds[k]);
    const part = cell.length >= 3 ? intersection(rest, [[cell]]) : [];
    parts.push(part);
    if (part.length) rest = difference(rest, part);
  });
  return parts;
}

/** Grow (d > 0) or shrink (d < 0) an area by a distance: a band along its outline added or removed. */
export function offsetArea(polys: MultiPoly, d: number): MultiPoly {
  if (!d || !polys.length) return polys;
  const r = Math.abs(d);
  const bands = polys.flatMap((p) => p.map((ring) => brushArea([...ring, ring[0]], r)));
  const band = union(bands);
  return d > 0 ? union([polys, band]) : difference(polys, band);
}

/** Chaikin corner cutting on a closed ring: each pass replaces every corner by two points. */
export function chaikinRing(r: Ring, passes = 1): Ring {
  let cur = r;
  for (let k = 0; k < passes; k++) {
    const out: Ring = [];
    for (let i = 0; i < cur.length; i++) {
      const a = cur[i], b = cur[(i + 1) % cur.length];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    cur = out;
  }
  return cur;
}

/** Chaikin on an open line: the ends stay where they are. */
export function chaikinLine(l: Line, passes = 1): Line {
  let cur = l;
  for (let k = 0; k < passes && cur.length > 2; k++) {
    const out: Line = [cur[0]];
    for (let i = 0; i + 1 < cur.length; i++) {
      const a = cur[i], b = cur[i + 1];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    out.push(cur.at(-1)!);
    cur = out;
  }
  return cur;
}

/** Smooth an area: Chaikin passes, then simplify to `tol` so the point count doesn't explode. */
export function smoothArea(polys: MultiPoly, passes: number, tol: number): MultiPoly {
  const next: MultiPoly = polys.map((p) => p.map((r) => {
    const s = chaikinRing(r, passes);
    const closed = simplify([...s, s[0]], tol);
    return closed.slice(0, -1);
  }).filter((r) => r.length >= 3) as Poly).filter((p) => p.length);
  return union(next.map((p) => [p]));
}

/** Simplify every ring of an area (Douglas–Peucker), keeping rings that still enclose something. */
export function simplifyArea(polys: MultiPoly, tol: number): MultiPoly {
  const next: MultiPoly = polys.map((p) => p.map((r) => simplify([...r, r[0]], tol).slice(0, -1)).filter((r) => r.length >= 3) as Poly).filter((p) => p.length);
  return union(next.map((p) => [p]));
}

/** A line as an area: a band `width` wide along it ("River valley 2 km wide"). */
export const lineToArea = (lines: Line[], width: number): MultiPoly => union(lines.map((l) => brushArea(l, width / 2)));

/** A line closed into an area (its first and last points joined). */
export const closeLine = (l: Line): MultiPoly => (l.length >= 3 ? union([[[l]]]) : []);

/** An area's outline as lines (each ring, closed by repeating its first point). */
export const areaOutline = (polys: MultiPoly): Line[] => polys.flatMap((p) => p.map((r) => [...r, r[0]]));

/** Parts and holes smaller than `min` (brush noise), with an area that has them removed. */
export function tinyBits(polys: MultiPoly, min: number): { parts: number; holes: number; cleaned: MultiPoly } {
  let parts = 0, holes = 0;
  const cleaned: MultiPoly = [];
  for (const p of polys) {
    if (multiArea([[p[0]]]) < min) { parts++; continue; }
    const keep: Poly = [p[0]];
    for (const h of p.slice(1)) { if (multiArea([[h]]) < min) holes++; else keep.push(h); }
    cleaned.push(keep);
  }
  return { parts, holes, cleaned };
}
