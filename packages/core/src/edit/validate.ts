/**
 * Live validation of map features (MAP-EDITOR.md §8.8). Pure geometry: the app says which features
 * share an exclusive group and which places are settlements or ports, and turns each issue's fix into
 * mutations.
 */
import { dist, difference, distToLine, inShape, intersection, union, type Line, type MultiPoly, type Pt, type Ring, type Shape } from "../geometry.ts";
import { boxOf, boxesMeet, boxPoly, brushArea, multiArea } from "./paint.ts";
import { closest } from "./snap.ts";
import { tinyBits } from "./ops.ts";

export interface CheckFeature {
  id: string;
  title: string;
  shape: Shape;
  /** Features with the same group never overlap (an exclusive layer, or one parent's children). */
  group?: string;
  /** Overlaps with these are intended (`disputed-with`). */
  disputed?: string[];
  /** A river or road (its ends should meet a coast or another line). */
  line?: boolean;
}
export interface CheckPlace { id: string; title: string; at: Pt; settlement: boolean; port: boolean }

export interface CheckInput {
  features: CheckFeature[];
  places?: CheckPlace[];
  /** The union of land (landmasses and islands), if the map has any. */
  land?: MultiPoly;
  /** What a map unit is called ("km"), said after distances and areas. */
  units?: string;
  /** The space's extent. */
  bounds?: [number, number, number, number];
  /** Only check these features (and pairs that involve them); all if not given. */
  only?: Set<string>;
  /** Which checks to run: pairs (overlaps, slivers), single features, places. All by default. */
  what?: { pairs?: boolean; singles?: boolean; places?: boolean };
  tol: {
    /** Gaps narrower than this between neighbours are slivers. */
    sliver: number;
    /** Parts and holes smaller than this are noise. */
    minArea: number;
    /** Points closer together than this are too dense. */
    dense: number;
    /** A line end this close to a coast or line (but not on it) should meet it. */
    gap: number;
  };
}

export type IssueKind = "overlap" | "sliver" | "self-intersection" | "tiny" | "dense" | "outside" | "line-end" | "in-water" | "port-inland";

export interface ShapeIssue {
  kind: IssueKind;
  /** The features (or places) involved, first the one the fix changes by default. */
  ids: string[];
  text: string;
  /** Where to flash on the map. */
  at: Pt;
  /** The area concerned (an overlap, a gap). */
  area?: MultiPoly;
  /** A repaired shape for `ids[0]` (self-intersection, tiny bits, dense, outside), or a line end's target. */
  fixed?: Shape;
  /** For a line end: which end and where it should go. */
  end?: { which: "start" | "end"; to: Pt; target: string };
}

const polysOf = (s: Shape): MultiPoly => (s.kind === "area" ? s.polys : []);
const centre = (m: MultiPoly): Pt => { const [x0, y0, x1, y1] = boxOf(m); return [(x0 + x1) / 2, (y0 + y1) / 2]; };
const fmt = (a: number) => (a >= 100 ? Math.round(a).toLocaleString("en-US") : a.toPrecision(2));

/** Does a ring cross itself? (segments that aren't neighbours and intersect) */
export function selfCrossing(r: Ring): Pt | null {
  const n = r.length;
  if (n < 4) return null;
  const segs = r.map((a, i) => { const b = r[(i + 1) % n]; return { i, a, b, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) }; }).sort((p, q) => p.x0 - q.x0);
  for (let s = 0; s < segs.length; s++) {
    const A = segs[s];
    for (let t = s + 1; t < segs.length && segs[t].x0 <= A.x1; t++) {
      const B = segs[t];
      if (B.y0 > A.y1 || B.y1 < A.y0) continue;
      const d = Math.abs(A.i - B.i);
      if (d === 1 || d === n - 1) continue;
      const x = properCross(A.a, A.b, B.a, B.b);
      if (x) return x;
    }
  }
  return null;
}
function properCross(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const o = (p: Pt, q: Pt, r: Pt) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    const t = d1 / (d1 - d2);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  return null;
}

/** A band of `w` either side of an area's outline. */
const band = (m: MultiPoly, w: number) => union(m.flatMap((p) => p.map((r) => brushArea([...r, r[0]], w, "round"))));

/** How much of a gap's outline runs along either feature (a sliver is enclosed by the two). */
function enclosedShare(gap: MultiPoly, a: MultiPoly, b: MultiPoly, tol: number): number {
  const rings = [...a, ...b].flatMap((p) => p);
  let on = 0, all = 0;
  for (const p of gap) for (const r of p) for (let i = 0; i < r.length; i++) {
    const s = r[i], e = r[(i + 1) % r.length], L = dist(s, e);
    const m: Pt = [(s[0] + e[0]) / 2, (s[1] + e[1]) / 2];
    all += L;
    if (rings.some((fr) => distToLine(m, fr, true) <= tol)) on += L;
  }
  return all ? on / all : 0;
}

/** Run the checks. Overlap and sliver checks look at pairs in the same group. */
export function validate(i: CheckInput): ShapeIssue[] {
  const far = (d: number) => `${fmt(d)} ${i.units || "map units"}`, area = (a: number) => (i.units ? `${fmt(a)} ${i.units}²` : `${fmt(a)} square map units`);
  const out: ShapeIssue[] = [];
  const want = (id: string) => !i.only || i.only.has(id);
  const fs = i.features;
  const boxes = new Map(fs.map((f) => [f.id, f.shape.kind === "area" ? boxOf(f.shape.polys) : lineBox(f.shape.lines)]));

  const what = { pairs: true, singles: true, places: true, ...i.what };
  // pairs in an exclusive group
  for (let a = 0; what.pairs && a < fs.length; a++) for (let b = a + 1; b < fs.length; b++) {
    const A = fs[a], B = fs[b];
    if (!A.group || A.group !== B.group || A.shape.kind !== "area" || B.shape.kind !== "area") continue;
    if (!want(A.id) && !want(B.id)) continue;
    const ba = boxes.get(A.id)!, bb = boxes.get(B.id)!;
    const pad = i.tol.sliver;
    if (!boxesMeet([ba[0] - pad, ba[1] - pad, ba[2] + pad, ba[3] + pad], bb)) continue;
    const disputed = A.disputed?.includes(B.id) || B.disputed?.includes(A.id);
    const o = intersection(A.shape.polys, B.shape.polys);
    const oa = multiArea(o);
    if (oa > i.tol.minArea && !disputed) {
      out.push({ kind: "overlap", ids: [A.id, B.id], text: `${A.title} and ${B.title} overlap by ${area(oa)}`, at: centre(o), area: o });
    }
    // slivers: thin gaps enclosed by the two
    if (pad > 0) {
      const near = intersection(band(A.shape.polys, pad), band(B.shape.polys, pad));
      if (!near.length) continue;
      const gaps = difference(near, union([A.shape.polys, B.shape.polys]));
      for (const g of gaps) {
        const gm: MultiPoly = [g];
        const ga = multiArea(gm);
        if (ga <= i.tol.minArea) continue;
        if (i.land && multiArea(intersection(gm, i.land)) < ga * 0.5) continue;   // sea between two coasts
        if (enclosedShare(gm, A.shape.polys, B.shape.polys, pad * 0.05) < 0.8) continue;
        out.push({ kind: "sliver", ids: [A.id, B.id], text: `A thin gap of ${area(ga)} between ${A.title} and ${B.title}`, at: centre(gm), area: gm });
      }
    }
  }

  for (const f of fs) {
    if (!what.singles || !want(f.id)) continue;
    if (f.shape.kind === "area") {
      const polys = f.shape.polys;
      // self-intersection
      let x: Pt | null = null;
      for (const p of polys) { for (const r of p) { x = selfCrossing(r); if (x) break; } if (x) break; }
      if (x) out.push({ kind: "self-intersection", ids: [f.id], text: `${f.title}'s outline crosses itself`, at: x, fixed: { kind: "area", polys: union(polys.map((p) => [p])) } });
      // brush noise
      const t = tinyBits(polys, i.tol.minArea);
      if (t.parts || t.holes) {
        const bits = [t.parts ? `${t.parts} tiny part${t.parts === 1 ? "" : "s"}` : "", t.holes ? `${t.holes} tiny hole${t.holes === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
        const at = polys.find((p) => multiArea([[p[0]]]) < i.tol.minArea)?.[0][0] ?? polys.flatMap((p) => p.slice(1)).find((h) => multiArea([[h]]) < i.tol.minArea)?.[0] ?? centre(polys);
        if (t.cleaned.length) out.push({ kind: "tiny", ids: [f.id], text: `${f.title} has ${bits}`, at, fixed: { kind: "area", polys: t.cleaned } });
      }
      // dense outlines
      let close = 0, all = 0;
      for (const p of polys) for (const r of p) for (let k = 0; k < r.length; k++) { all++; if (dist(r[k], r[(k + 1) % r.length]) < i.tol.dense) close++; }
      if (all > 50 && close / all > 0.3) out.push({ kind: "dense", ids: [f.id], text: `${f.title} has ${all.toLocaleString("en-US")} points, many closer than ${far(i.tol.dense)}`, at: centre(polys) });
      // outside the space
      if (i.bounds) {
        const b = boxes.get(f.id)!, s = i.bounds;
        if (b[0] < s[0] || b[1] < s[1] || b[2] > s[2] || b[3] > s[3]) {
          const inside = intersection(polys, boxPoly(s));
          const outA = multiArea(polys) - multiArea(inside);
          if (outA > i.tol.minArea) out.push({ kind: "outside", ids: [f.id], text: `${area(outA)} of ${f.title} is outside the map`, at: centre(difference(polys, boxPoly(s))), fixed: inside.length ? { kind: "area", polys: inside } : undefined });
        }
      }
    } else if (f.line) {
      // a line that ends just short of a coast or another line
      const targets: { id: string; title: string; rings: Line[] }[] = [];
      if (i.land) targets.push({ id: "", title: "the coast", rings: i.land.flatMap((p) => p.map((r) => [...r, r[0]])) });
      for (const g of fs) if (g.id !== f.id && g.line && g.shape.kind === "line") targets.push({ id: g.id, title: g.title, rings: g.shape.lines });
      for (const l of f.shape.lines) {
        for (const which of ["start", "end"] as const) {
          const p = which === "start" ? l[0] : l.at(-1)!;
          let best: { d: number; to: Pt; t: (typeof targets)[number] } | null = null;
          for (const t of targets) for (const r of t.rings) for (let k = 0; k + 1 < r.length; k++) {
            const q = closest(p, r[k], r[k + 1]), d = dist(p, q);
            if (!best || d < best.d) best = { d, to: q, t };
          }
          if (best && best.d > i.tol.gap * 1e-3 && best.d <= i.tol.gap) {
            out.push({ kind: "line-end", ids: [f.id], text: `${f.title} ${which === "start" ? "starts" : "ends"} ${far(best.d)} short of ${best.t.title}`, at: p, end: { which, to: best.to, target: best.t.id } });
          }
        }
      }
    }
  }

  // places in the sea, ports away from it
  if (what.places && i.land?.length) {
    const landShape: Shape = { kind: "area", polys: i.land };
    // a port may sit on a coast or on a river (a river port)
    const coast: Line[] = [...i.land.flatMap((p) => p.map((r) => [...r, r[0]])), ...fs.filter((f) => f.line && f.shape.kind === "line").flatMap((f) => (f.shape as { lines: Line[] }).lines)];
    for (const p of i.places ?? []) {
      if (!want(p.id)) continue;
      const onLand = inShape(p.at, landShape);
      if (p.settlement && !onLand && !p.port) out.push({ kind: "in-water", ids: [p.id], text: `${p.title} is in the water`, at: p.at });
      if (p.port) {
        const d = Math.min(...coast.map((r) => distToLine(p.at, r)));
        if (d > i.tol.gap * 2) out.push({ kind: "port-inland", ids: [p.id], text: `${p.title} is a port ${far(d)} from the coast or a river`, at: p.at });
      }
    }
  }
  return out;
}

function lineBox(ls: Line[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of ls) for (const [x, y] of l) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
