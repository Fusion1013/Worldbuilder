/**
 * Shared borders (MAP-EDITOR.md §8.1). Topology is computed when editing, never stored: vertices of
 * different features that lie on the same spot (within a tolerance) are one shared vertex, and a
 * segment whose two ends are shared with the same neighbour, in order, is a shared edge. Moving a
 * shared vertex moves it in every feature; Weld joins near-miss borders; Reshape replaces a stretch
 * of border; `redistribute` passes what one feature gains or loses on to its neighbours, so a layer
 * keeps tiling after any edit of one feature.
 */
import { dist, difference, intersection, union, type Line, type MultiPoly, type Pt, type Ring, type Shape } from "../geometry.ts";
import { boxOf, boxesMeet, multiArea, type PaintFeature } from "./paint.ts";
import { closest } from "./snap.ts";

export interface TopoFeature { id: string; shape: Shape }
/** A vertex of a feature: `ring` counts the rings of all polygons in order (or the lines of a line shape). */
export interface VertexRef { id: string; ring: number; index: number }

/** Every ring or line of a shape, flattened in order, with whether it closes. */
export function shapeRings(s: Shape): { pts: Pt[]; closed: boolean }[] {
  return s.kind === "area" ? s.polys.flatMap((p) => p.map((r) => ({ pts: r, closed: true }))) : s.lines.map((l) => ({ pts: l, closed: false }));
}

/** A shape with one flattened ring replaced. */
export function withRing(s: Shape, ring: number, pts: Pt[]): Shape {
  let k = 0;
  if (s.kind === "area") return { kind: "area", polys: s.polys.map((p) => p.map((r) => (k++ === ring ? pts : r))) };
  return { kind: "line", lines: s.lines.map((l) => (k++ === ring ? pts : l)) };
}

const boxOfShape = (s: Shape): [number, number, number, number] => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of shapeRings(s)) for (const [x, y] of r.pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};
const grow = (b: [number, number, number, number], d: number): [number, number, number, number] => [b[0] - d, b[1] - d, b[2] + d, b[3] + d];

/** Every vertex within `tol` of a point, in every feature (the vertices that move together). */
export function verticesAt(features: TopoFeature[], at: Pt, tol: number): VertexRef[] {
  const out: VertexRef[] = [];
  const q: [number, number, number, number] = [at[0] - tol, at[1] - tol, at[0] + tol, at[1] + tol];
  for (const f of features) {
    if (!boxesMeet(boxOfShape(f.shape), q)) continue;
    shapeRings(f.shape).forEach((r, ri) => r.pts.forEach((p, i) => { if (dist(p, at) <= tol) out.push({ id: f.id, ring: ri, index: i }); }));
  }
  return out;
}

/** Move vertices to a point: the new shape of every feature that has one of them. */
export function moveVertices(features: TopoFeature[], refs: VertexRef[], to: Pt): Map<string, Shape> {
  const out = new Map<string, Shape>();
  for (const f of features) {
    const mine = refs.filter((r) => r.id === f.id);
    if (!mine.length) continue;
    let s = f.shape;
    for (const r of mine) s = withRing(s, r.ring, shapeRings(s)[r.ring].pts.map((p, i) => (i === r.index ? to : p)));
    out.set(f.id, s);
  }
  return out;
}

/** Remove vertices (a shared one goes from every feature). Rings that would be too small keep theirs. */
export function removeVertices(features: TopoFeature[], refs: VertexRef[]): Map<string, Shape> {
  const out = new Map<string, Shape>();
  for (const f of features) {
    const mine = refs.filter((r) => r.id === f.id);
    if (!mine.length) continue;
    let s = f.shape;
    const byRing = new Map<number, Set<number>>();
    for (const r of mine) (byRing.get(r.ring) ?? byRing.set(r.ring, new Set()).get(r.ring)!).add(r.index);
    for (const [ri, idx] of byRing) {
      const r = shapeRings(s)[ri];
      const kept = r.pts.filter((_, i) => !idx.has(i));
      if (kept.length >= (r.closed ? 3 : 2)) s = withRing(s, ri, kept);
    }
    out.set(f.id, s);
  }
  return out;
}

/**
 * The segments of other features that run between the same two points as `a`–`b` (a shared edge).
 * Inserting a vertex in the middle of a shared edge inserts it in all of them.
 */
export function edgesBetween(features: TopoFeature[], a: Pt, b: Pt, tol: number): { id: string; ring: number; index: number }[] {
  const out: { id: string; ring: number; index: number }[] = [];
  for (const f of features) {
    shapeRings(f.shape).forEach((r, ri) => {
      const n = r.pts.length;
      for (let i = 0; i < n; i++) {
        if (!r.closed && i === n - 1) break;
        const p = r.pts[i], q = r.pts[(i + 1) % n];
        if ((dist(p, a) <= tol && dist(q, b) <= tol) || (dist(p, b) <= tol && dist(q, a) <= tol)) out.push({ id: f.id, ring: ri, index: i });
      }
    });
  }
  return out;
}

/** Insert a point after vertex `index` of each listed edge. */
export function insertVertex(features: TopoFeature[], edges: { id: string; ring: number; index: number }[], p: Pt): Map<string, Shape> {
  const out = new Map<string, Shape>();
  for (const f of features) {
    // insert from the back, so earlier indices stay valid
    const mine = edges.filter((e) => e.id === f.id).sort((x, y) => y.ring - x.ring || y.index - x.index);
    if (!mine.length) continue;
    let s = f.shape;
    for (const e of mine) { const pts = shapeRings(s)[e.ring].pts; s = withRing(s, e.ring, [...pts.slice(0, e.index + 1), p, ...pts.slice(e.index + 1)]); }
    out.set(f.id, s);
  }
  return out;
}

/** Vertices that two or more features share (drawn as squares), as keys `x,y` of the rounded points. */
export function sharedPoints(features: TopoFeature[], tol: number): Pt[] {
  const cell = Math.max(tol, 1e-12);
  const seen = new Map<string, { ids: Set<string>; p: Pt }>();
  for (const f of features) for (const r of shapeRings(f.shape)) for (const p of r.pts) {
    const k = `${Math.round(p[0] / cell)},${Math.round(p[1] / cell)}`;
    const e = seen.get(k) ?? seen.set(k, { ids: new Set(), p }).get(k)!;
    e.ids.add(f.id);
  }
  return [...seen.values()].filter((e) => e.ids.size > 1).map((e) => e.p);
}

// ---------------------------------------------------------------- weld

export interface WeldMove { id: string; from: Pt; to: Pt }

/**
 * Join near-miss borders: every vertex within `tol` of another feature's border is moved onto it
 * (onto its vertex, if one is that close, else onto the nearest point of its edge, where a matching
 * vertex is inserted so the edge becomes shared). Features are taken in order and each snaps only to
 * the ones before it, so the first stays put and the result doesn't depend on chains of moves.
 */
export function weld(features: TopoFeature[], tol: number): { changed: Map<string, Shape>; moves: WeldMove[] } {
  const cur = features.map((f) => ({ id: f.id, shape: f.shape }));
  const moves: WeldMove[] = [];
  const changed = new Map<string, Shape>();
  for (let i = 1; i < cur.length; i++) {
    const f = cur[i];
    if (f.shape.kind !== "area") continue;
    const fb = grow(boxOfShape(f.shape), tol);
    const targets = cur.slice(0, i).filter((g) => g.shape.kind === "area" && boxesMeet(boxOfShape(g.shape), fb));
    if (!targets.length) continue;
    let moved = false;
    const rings = shapeRings(f.shape).map((r) => r.pts.map((p): Pt => {
      let best: { d: number; to: Pt; vertex: boolean; g?: number; ring?: number; index?: number } | null = null;
      targets.forEach((g, gi) => {
        shapeRings(g.shape).forEach((gr, gri) => {
          const n = gr.pts.length;
          for (let k = 0; k < n; k++) {
            const a = gr.pts[k], b = gr.pts[(k + 1) % n];
            const dv = dist(p, a);
            if (dv <= tol && (!best || !best.vertex || dv < best.d)) best = { d: dv, to: a, vertex: true };
            if (best?.vertex) continue;
            const q = closest(p, a, b), de = dist(p, q);
            if (de <= tol && (!best || de < best.d)) best = { d: de, to: q, vertex: false, g: gi, ring: gri, index: k };
          }
        });
      });
      const b = best as null | { d: number; to: Pt; vertex: boolean; g?: number; ring?: number; index?: number };
      if (!b || b.d === 0) return p;
      moved = true;
      moves.push({ id: f.id, from: p, to: b.to });
      if (!b.vertex) {
        // the target gets the same point, so the edge becomes shared
        const g = targets[b.g!];
        const pts = shapeRings(g.shape)[b.ring!].pts;
        const k = b.index!;
        g.shape = withRing(g.shape, b.ring!, [...pts.slice(0, k + 1), b.to, ...pts.slice(k + 1)]);
        changed.set(g.id, g.shape);
      }
      return b.to;
    }));
    if (moved) {
      let k = 0;
      f.shape = { kind: "area", polys: (f.shape as { polys: MultiPoly }).polys.map((poly) => poly.map(() => dedupeRing(rings[k++]))) };
      changed.set(f.id, f.shape);
    }
  }
  return { changed, moves };
}

function dedupeRing(r: Ring): Ring {
  const out: Ring = [];
  for (const p of r) { const l = out.at(-1); if (!l || l[0] !== p[0] || l[1] !== p[1]) out.push(p); }
  if (out.length > 1 && out[0][0] === out.at(-1)![0] && out[0][1] === out.at(-1)![1]) out.pop();
  return out;
}

// ---------------------------------------------------------------- reshape

/** Where a point lies along a closed ring: segment index, fraction, distance, the point on it. */
function onRing(r: Ring, p: Pt): { index: number; t: number; d: number; pt: Pt } {
  let best = { index: 0, t: 0, d: Infinity, pt: r[0] };
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const q = closest(p, a, b), d = dist(p, q);
    if (d < best.d) { const L = dist(a, b); best = { index: i, t: L ? dist(a, q) / L : 0, d, pt: q }; }
  }
  return best;
}

/** The ring's points walking forward from position `from` to position `to` (exclusive of both ends). */
function arc(r: Ring, from: { index: number; t: number }, to: { index: number; t: number }): Pt[] {
  const n = r.length, out: Pt[] = [];
  const pos = (x: { index: number; t: number }) => x.index + x.t;
  let i = (from.index + 1) % n;
  // walk at most once round the ring
  const sameSegBackwards = from.index === to.index && pos(to) < pos(from);
  if (from.index === to.index && !sameSegBackwards) return out;
  for (let k = 0; k <= n; k++) {
    out.push(r[i]);
    if (i === to.index) break;
    i = (i + 1) % n;
  }
  return out;
}
const pathLength = (pts: Pt[]) => { let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]); return s; };

/** Where a polyline crosses a ring: positions along the line (segment + fraction) and points. */
function crossings(line: Line, r: Ring): { li: number; lt: number; pt: Pt }[] {
  const out: { li: number; lt: number; pt: Pt }[] = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    for (let k = 0; k < r.length; k++) {
      const c = r[k], d = r[(k + 1) % r.length];
      const x = segX(a, b, c, d);
      if (x) out.push({ li: i, lt: x.t, pt: x.pt });
    }
  }
  return out.sort((x, y) => x.li + x.lt - (y.li + y.lt));
}
function segX(a: Pt, b: Pt, c: Pt, d: Pt): { t: number; pt: Pt } | null {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-18) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, pt: [a[0] + t * r[0], a[1] + t * r[1]] } : null;
}

/**
 * Reshape an area with a line that leaves its border and comes back to it (MAP-EDITOR.md §5.3, `R`):
 * the stretch of border between the two points is replaced by the line. The line's ends snap to the
 * border within `tol`; otherwise its first and last crossings of the border are used. Of the two
 * stretches between those points, the shorter one is replaced. Returns null if the line doesn't
 * start and end on the same ring.
 */
export function reshapeArea(polys: MultiPoly, line: Line, tol: number): { polys: MultiPoly; ring: number; replaced: Pt[] } | null {
  if (line.length < 2) return null;
  const rings = polys.flatMap((p) => p);
  let best: { ri: number; a: ReturnType<typeof onRing>; b: ReturnType<typeof onRing>; l: Line } | null = null;
  rings.forEach((r, ri) => {
    let a = onRing(r, line[0]), b = onRing(r, line.at(-1)!), l = line;
    if (a.d > tol || b.d > tol) {
      const xs = crossings(line, r);
      if (xs.length < 2) return;
      const f = xs[0], z = xs.at(-1)!;
      l = [f.pt, ...line.slice(f.li + 1, z.li + 1), z.pt];
      a = onRing(r, f.pt); b = onRing(r, z.pt);
      a.d = 0; b.d = 0;
    }
    if (!best || a.d + b.d < best.a.d + best.b.d) best = { ri, a, b, l };
  });
  const bb = best as null | { ri: number; a: ReturnType<typeof onRing>; b: ReturnType<typeof onRing>; l: Line };
  if (!bb) return null;
  const r = rings[bb.ri];
  const inner = bb.l.slice(1, -1);
  // replace the stretch a → b (forward), or b → a: whichever is shorter
  const fwd = arc(r, bb.a, bb.b), back = arc(r, bb.b, bb.a);
  const fwdLen = pathLength([bb.a.pt, ...fwd, bb.b.pt]), backLen = pathLength([bb.b.pt, ...back, bb.a.pt]);
  const ring = fwdLen <= backLen
    ? [bb.a.pt, ...inner, bb.b.pt, ...back]
    : [bb.b.pt, ...[...inner].reverse(), bb.a.pt, ...fwd];
  const replaced = fwdLen <= backLen ? fwd : back;
  // put the ring back, then let the union clean up any crossing the line made
  let k = 0;
  const next = polys.map((p) => p.map((rr) => (k++ === bb.ri ? dedupeRing(ring) : rr)));
  const cleaned = union(next.map((p) => [p]));
  return { polys: cleaned, ring: bb.ri, replaced };
}

// ---------------------------------------------------------------- passing changes on to neighbours

export interface Redistribution {
  /** The new shape of every feature that changed (the active one included). */
  changed: Map<string, MultiPoly>;
  /** Area each neighbour lost to the active feature. */
  taken: Map<string, number>;
  /** Area each neighbour gained from it. */
  given: Map<string, number>;
}

/** How much of a component's outline runs along a feature's outline (within `tol`). */
function sharedLength(c: MultiPoly, f: MultiPoly, tol: number): number {
  const rings = f.flatMap((p) => p);
  let s = 0;
  for (const p of c) for (const r of p) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (rings.some((fr) => { for (let k = 0; k < fr.length; k++) if (dist(m, closest(m, fr[k], fr[(k + 1) % fr.length])) <= tol) return true; return false; })) s += dist(a, b);
  }
  return s;
}

/**
 * An edit of one feature in an exclusive layer (a reshape, a smoothing, an offset, a vertex move):
 * what it gains is taken from its neighbours, and each piece it loses goes to the neighbour it shares
 * the longest border with (or to nobody, at a coast). The layer keeps tiling.
 */
export function redistribute(activeId: string, before: MultiPoly, after: MultiPoly, neighbours: PaintFeature[], tol: number): Redistribution {
  const changed = new Map<string, MultiPoly>([[activeId, after]]), taken = new Map<string, number>(), given = new Map<string, number>();
  const gained = difference(after, before), lost = difference(before, after);
  const cur = new Map(neighbours.map((n) => [n.id, n.shape]));
  if (gained.length) {
    const gb = boxOf(gained);
    for (const n of neighbours) {
      if (!boxesMeet(boxOf(n.shape), gb)) continue;
      const o = intersection(n.shape, gained);
      if (!o.length) continue;
      const a = multiArea(o);
      if (a <= 0) continue;
      cur.set(n.id, difference(n.shape, gained));
      changed.set(n.id, cur.get(n.id)!);
      taken.set(n.id, a);
    }
  }
  for (const piece of lost) {
    const c: MultiPoly = [piece];
    const cb = grow(boxOf(c), tol);
    let best: { id: string; len: number } | null = null;
    for (const n of neighbours) {
      const s = cur.get(n.id)!;
      if (!s.length || !boxesMeet(boxOf(s), cb)) continue;
      const len = sharedLength(c, s, tol);
      if (len > 0 && (!best || len > best.len)) best = { id: n.id, len };
    }
    if (!best) continue;
    const next = union([cur.get(best.id)!, c]);
    cur.set(best.id, next);
    changed.set(best.id, next);
    given.set(best.id, (given.get(best.id) ?? 0) + multiArea(c));
  }
  return { changed, taken, given };
}
