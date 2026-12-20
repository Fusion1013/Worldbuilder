import L from "leaflet";
import { dist, distToLine, inShape, shapeArea, type Pt, type Shape } from "@worldbuilder/core";

/** Every editable ring or line of a shape, flattened, with a way back. */
export function ringsOf(s: Shape): { pts: Pt[]; closed: boolean }[] {
  return s.kind === "area" ? s.polys.flatMap((p) => p.map((r) => ({ pts: r, closed: true }))) : s.lines.map((l) => ({ pts: l, closed: false }));
}

export function bboxOf(s: Shape): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of ringsOf(s)) for (const [x, y] of r.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}

function mapRing(s: Shape, ring: number, f: (pts: Pt[]) => Pt[]): Shape {
  let k = 0;
  if (s.kind === "area") return { kind: "area", polys: s.polys.map((p) => p.map((r) => (k++ === ring ? f(r) : r))) };
  return { kind: "line", lines: s.lines.map((l) => (k++ === ring ? f(l) : l)) };
}
export const moveVertex = (s: Shape, ring: number, i: number, p: Pt) => mapRing(s, ring, (pts) => pts.map((q, k) => (k === i ? p : q)));
export const withVertex = (s: Shape, ring: number, i: number, p: Pt) => mapRing(s, ring, (pts) => [...pts.slice(0, i), p, ...pts.slice(i)]);
export function withoutVertex(s: Shape, ring: number, i: number): Shape | null {
  const r = ringsOf(s)[ring];
  if (!r || r.pts.length <= (r.closed ? 3 : 2)) return null;
  return mapRing(s, ring, (pts) => pts.filter((_, k) => k !== i));
}

/** The vertex or midpoint handle under the pointer (in screen pixels). */
export function hitVertex(s: Shape, px: L.Point, pxOf: (q: Pt) => L.Point): { kind: "vertex" | "mid"; ring: number; index: number } | null {
  let best: { kind: "vertex" | "mid"; ring: number; index: number; d: number } | null = null;
  ringsOf(s).forEach(({ pts, closed }, ri) => {
    pts.forEach((q, k) => {
      const d = pxOf(q).distanceTo(px);
      if (d <= 8 && (!best || d < best.d)) best = { kind: "vertex", ring: ri, index: k, d };
      const nx = pts[(k + 1) % pts.length];
      if (k < pts.length - 1 || closed) {
        const dm = pxOf([(q[0] + nx[0]) / 2, (q[1] + nx[1]) / 2]).distanceTo(px);
        if (dm <= 6 && (!best || dm < best.d - 1)) best = { kind: "mid", ring: ri, index: k, d: dm };
      }
    });
  });
  return best;
}

/** Drop points closer than `tol` to the previous one (double-clicks add two). */
export function dedupe(pts: Pt[], tol: number): Pt[] {
  const out: Pt[] = [];
  for (const q of pts) if (!out.length || dist(out.at(-1)!, q) > tol) out.push(q);
  return out;
}

/** Every point of a shape through `f` (moving, rotating, scaling a whole feature). */
export function mapPoints(s: Shape, f: (p: Pt) => Pt): Shape {
  return s.kind === "area"
    ? { kind: "area", polys: s.polys.map((p) => p.map((r) => r.map(f))) }
    : { kind: "line", lines: s.lines.map((l) => l.map(f)) };
}
export const translate = (s: Shape, dx: number, dy: number) => mapPoints(s, ([x, y]) => [x + dx, y + dy]);
export function rotate(s: Shape, c: Pt, angle: number): Shape {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return mapPoints(s, ([x, y]) => [c[0] + (x - c[0]) * cos - (y - c[1]) * sin, c[1] + (x - c[0]) * sin + (y - c[1]) * cos]);
}
export const scale = (s: Shape, c: Pt, k: number) => mapPoints(s, ([x, y]) => [c[0] + (x - c[0]) * k, c[1] + (y - c[1]) * k]);

/** Round coordinates to a step (keeps written files tidy after a transform). */
export function roundShape(s: Shape, step: number): Shape {
  if (!(step > 0)) return s;
  const r = (v: number) => Math.round(v / step) * step;
  const dp = Math.max(0, Math.ceil(-Math.log10(step)));
  const f = (v: number) => Number(r(v).toFixed(dp));
  return mapPoints(s, ([x, y]) => [f(x), f(y)]);
}

/**
 * How close a point is to a shape, for picking: 0 inside an area, else the distance to its
 * outline or line. Smaller areas win ties, so a province is picked before its nation.
 */
export function pickScore(s: Shape, p: Pt): { d: number; area: number } {
  if (s.kind === "area") {
    const area = shapeArea(s);
    if (inShape(p, s)) return { d: 0, area };
    let d = Infinity;
    for (const poly of s.polys) for (const r of poly) d = Math.min(d, distToLine(p, r, true));
    return { d, area };
  }
  let d = Infinity;
  for (const l of s.lines) d = Math.min(d, distToLine(p, l));
  return { d, area: 0 };
}
