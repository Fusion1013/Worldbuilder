/**
 * Multi-map mode in core (MAP-EDITOR.md §4): transforms between spaces, the two-point extent fit,
 * writing a space's extent into config.yaml, the mismatch report for two linked maps, and the area
 * that changed hands between two dates.
 */
import { parseDocument } from "yaml";
import { difference, intersection, type Line, type MultiPoly, type Pt } from "../geometry.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { Box } from "../world.ts";
import { boxOf, boxesMeet, multiArea } from "./paint.ts";

/** An axis-aligned map: x' = sx·x + tx, y' = sy·y + ty (spaces don't rotate, MAP-EDITOR.md D-E7). */
export interface Affine { sx: number; sy: number; tx: number; ty: number }

export const IDENTITY: Affine = { sx: 1, sy: 1, tx: 0, ty: 0 };
export const applyAffine = (a: Affine, p: Pt): Pt => [a.sx * p[0] + a.tx, a.sy * p[1] + a.ty];
export const invertAffine = (a: Affine): Affine => ({ sx: 1 / a.sx, sy: 1 / a.sy, tx: -a.tx / a.sx, ty: -a.ty / a.sy });
/** `b` after `a`. */
export const composeAffine = (a: Affine, b: Affine): Affine => ({ sx: b.sx * a.sx, sy: b.sy * a.sy, tx: b.sx * a.tx + b.tx, ty: b.sy * a.ty + b.ty });
/** How many units of the target one unit of the source is (the mean of the two axes). */
export const affineScale = (a: Affine) => Math.sqrt(Math.abs(a.sx * a.sy));
export const affinePolys = (a: Affine, m: MultiPoly): MultiPoly => m.map((p) => p.map((r) => r.map((q) => applyAffine(a, q))));
export const affineLines = (a: Affine, ls: Line[]): Line[] => ls.map((l) => l.map((q) => applyAffine(a, q)));

/** The map from a child space's bounds onto its extent in the parent. */
export function boundsToExtent(bounds: Box, extent: Box): Affine {
  const sx = (extent[1][0] - extent[0][0]) / (bounds[1][0] - bounds[0][0]);
  const sy = (extent[1][1] - extent[0][1]) / (bounds[1][1] - bounds[0][1]);
  return { sx, sy, tx: extent[0][0] - bounds[0][0] * sx, ty: extent[0][1] - bounds[0][1] * sy };
}

/** The space around one, or the one it echoes, which lies exactly under it. */
const around = (vault: Vault, space: string) => vault.spaceDef(space).parent ?? vault.spaceDef(space).echoOf;

/** A space's map onto its parent, when it has an extent and bounds. */
export function toParentAffine(vault: Vault, space: string): Affine | null {
  const d = vault.spaceDef(space), b = vault.spaceBounds(space);
  if (!d.parent && d.echoOf) return IDENTITY;
  return d.parent && d.extent && b ? boundsToExtent(b, d.extent) : null;
}

/**
 * The map from one space to another (MAP-EDITOR.md §4.3): through their common ancestor, chaining
 * each step's extent. Null for unrelated spaces, or when a step has no extent (only an anchor).
 */
export function spaceTransform(vault: Vault, from: string, to: string): Affine | null {
  if (from === to) return IDENTITY;
  const up = (s: string): { chain: string[]; ok: boolean } => {
    const chain = [s];
    for (let cur = s, guard = 0; guard < 20; guard++) {
      const p = around(vault, cur);
      if (!p) break;
      chain.push(p);
      cur = p;
    }
    return { chain, ok: true };
  };
  const a = up(from).chain, b = up(to).chain;
  const common = a.find((s) => b.includes(s));
  if (!common) return null;
  let t = IDENTITY;
  for (const s of a.slice(0, a.indexOf(common))) { const st = toParentAffine(vault, s); if (!st) return null; t = composeAffine(t, st); }
  let down = IDENTITY;
  for (const s of b.slice(0, b.indexOf(common))) { const st = toParentAffine(vault, s); if (!st) return null; down = composeAffine(down, st); }
  return composeAffine(t, invertAffine(down));
}

/** How two spaces relate for linking panes. */
export type SpaceRelation = "same" | "transform" | "anchor" | "unrelated";
export function spaceRelation(vault: Vault, a: string, b: string): SpaceRelation {
  if (a === b) return "same";
  if (spaceTransform(vault, a, b)) return "transform";
  const pa = vault.spaceDef(a).parent, pb = vault.spaceDef(b).parent;
  if ((pa === b && vault.spaceDef(a).anchor) || (pb === a && vault.spaceDef(b).anchor)) return "anchor";
  return "unrelated";
}

/**
 * Fit a child space onto its parent from two matching point pairs (Set extent by two points, §4.5):
 * scale and shift per axis. When the two points line up on one axis, that axis takes the other's
 * scale (with the same sign as the space's current one, if any).
 */
export function fitTwoPoints(child: [Pt, Pt], parent: [Pt, Pt], current?: Affine | null): Affine | { error: string } {
  const dcx = child[1][0] - child[0][0], dcy = child[1][1] - child[0][1];
  const dpx = parent[1][0] - parent[0][0], dpy = parent[1][1] - parent[0][1];
  const dc = Math.hypot(dcx, dcy), dp = Math.hypot(dpx, dpy);
  if (dc < 1e-12 || dp < 1e-12) return { error: "The two points are the same: pick two points far apart" };
  const flat = (d: number, total: number) => Math.abs(d) < total * 0.05;
  let sx = flat(dcx, dc) || flat(dpx, dp) ? NaN : dpx / dcx;
  let sy = flat(dcy, dc) || flat(dpy, dp) ? NaN : dpy / dcy;
  if (Number.isNaN(sx) && Number.isNaN(sy)) sx = sy = dp / dc;
  else if (Number.isNaN(sx)) sx = Math.abs(sy) * Math.sign(current?.sx ?? 1);
  else if (Number.isNaN(sy)) sy = Math.abs(sx) * Math.sign(current?.sy ?? 1);
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx === 0 || sy === 0) return { error: "Those points don't give a usable scale" };
  // shift: the pairs' midpoints match
  const mc: Pt = [(child[0][0] + child[1][0]) / 2, (child[0][1] + child[1][1]) / 2], mp: Pt = [(parent[0][0] + parent[1][0]) / 2, (parent[0][1] + parent[1][1]) / 2];
  return { sx, sy, tx: mp[0] - sx * mc[0], ty: mp[1] - sy * mc[1] };
}

/** The extent a child's bounds cover in its parent under `a`, rounded to `digits` decimals. */
export function extentOf(a: Affine, bounds: Box, digits = 4): Box {
  const p = applyAffine(a, bounds[0]), q = applyAffine(a, bounds[1]);
  const r = (v: number) => Math.round(v * 10 ** digits) / 10 ** digits;
  return [[r(Math.min(p[0], q[0])), r(Math.min(p[1], q[1]))], [r(Math.max(p[0], q[0])), r(Math.max(p[1], q[1]))]];
}

/**
 * config.yaml with `spaces.<space>.extent` set (and `bounds`, when given and missing), keeping
 * comments and the order of everything else.
 */
export function writeSpaceExtent(configText: string | null, space: string, extent: Box, bounds?: Box): string {
  const doc = parseDocument(configText ?? "");
  const flow = (b: Box) => { const n = doc.createNode(b) as any; n.flow = true; for (const it of n.items) it.flow = true; return n; };
  if (!doc.hasIn(["spaces", space])) doc.setIn(["spaces", space], doc.createNode({}));
  doc.setIn(["spaces", space, "extent"], flow(extent));
  if (bounds && !doc.hasIn(["spaces", space, "bounds"])) doc.setIn(["spaces", space, "bounds"], flow(bounds));
  // `[[a, b], [c, d]]`, as the file is written by hand, and the rest of it unchanged
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

// ---------- the mismatch report (§4.5) ----------

export interface Mismatch {
  kind: "anchor-outside" | "line-edge";
  /** The note to change, and what it is checked against. */
  note: string;
  other?: string;
  text: string;
  /** Where it is in the child space and in the parent space. */
  child?: Pt;
  parent: Pt;
  /** How far apart, in parent units. */
  distance: number;
  /** A ready fix: move the note (a place) to `coords`, or the end of its line (`end`) to `to`, in `space`. */
  fix?: { space: string; coords?: Pt; end?: { which: "start" | "end"; line: number; to: Pt } };
}

const fmt = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toPrecision(2));

/**
 * Where two linked maps disagree: the child space's anchor note lies outside its extent, and lines
 * (rivers, roads) that leave the child map at a point where no line of the parent crosses the
 * extent's edge. `tol` is in parent units.
 */
export function mismatches(vault: Vault, parent: string, child: string, t: Cursor, tol: number): Mismatch[] {
  const out: Mismatch[] = [];
  const toP = spaceTransform(vault, child, parent);
  const def = vault.spaceDef(child), bounds = vault.spaceBounds(child);
  if (!toP || !bounds) return out;
  const ext = extentOf(toP, bounds, 9);
  const units = vault.spaceDef(parent).units ?? "";
  // the anchor note, when the child is directly inside the parent
  const a = vault.anchorNote(child);
  const pl = a ? vault.time.placeAt(a, t) : undefined;
  if (a && pl && pl.space === parent && def.parent === parent) {
    const p: Pt = [pl.x, pl.y];
    const dx = Math.max(ext[0][0] - p[0], 0, p[0] - ext[1][0]), dy = Math.max(ext[0][1] - p[1], 0, p[1] - ext[1][1]);
    const d = Math.hypot(dx, dy);
    if (d > tol) {
      const c: Pt = [(ext[0][0] + ext[1][0]) / 2, (ext[0][1] + ext[1][1]) / 2];
      out.push({ kind: "anchor-outside", note: a.path, text: `${a.title} is ${fmt(d)} ${units} outside the ${child} map's extent`, parent: p, distance: d, fix: { space: parent, coords: c } });
    }
  }
  // lines leaving the child map
  const edgeTol = Math.max(Math.abs(bounds[1][0] - bounds[0][0]), Math.abs(bounds[1][1] - bounds[0][1])) * 0.01;
  const onEdge = (q: Pt) => Math.min(Math.abs(q[0] - bounds[0][0]), Math.abs(q[0] - bounds[1][0]), Math.abs(q[1] - bounds[0][1]), Math.abs(q[1] - bounds[1][1])) <= edgeTol;
  const ring: Pt[] = [ext[0], [ext[1][0], ext[0][1]], ext[1], [ext[0][0], ext[1][1]]];
  const crossings: { note: NoteRecord; at: Pt }[] = [];
  const eb: [number, number, number, number] = [ext[0][0], ext[0][1], ext[1][0], ext[1][1]];
  for (const { n, s } of vault.shapesIn(parent, t)) {
    if (s.shape.kind !== "line") continue;
    for (const l of s.shape.lines) for (let i = 0; i + 1 < l.length; i++) {
      const lb: [number, number, number, number] = [Math.min(l[i][0], l[i + 1][0]), Math.min(l[i][1], l[i + 1][1]), Math.max(l[i][0], l[i + 1][0]), Math.max(l[i][1], l[i + 1][1])];
      if (!boxesMeet(lb, eb)) continue;
      for (let k = 0; k < 4; k++) { const x = segCross(l[i], l[i + 1], ring[k], ring[(k + 1) % 4]); if (x) crossings.push({ note: n, at: x }); }
    }
  }
  for (const { n, s } of vault.shapesIn(child, t)) {
    if (s.shape.kind !== "line") continue;
    s.shape.lines.forEach((l, li) => {
      for (const which of ["start", "end"] as const) {
        const q = which === "start" ? l[0] : l[l.length - 1];
        if (!q || !onEdge(q)) continue;
        const p = applyAffine(toP, q);
        let best: { note: NoteRecord; at: Pt; d: number } | null = null;
        for (const c of crossings) { const d = Math.hypot(c.at[0] - p[0], c.at[1] - p[1]); if (!best || d < best.d) best = { ...c, d }; }
        if (best && best.d <= tol) continue;
        const fix = best ? { space: child, end: { which, line: li, to: applyAffine(invertAffine(toP), best.at) } } : undefined;
        out.push({
          kind: "line-edge", note: n.path, other: best?.note.path, child: q, parent: p, distance: best?.d ?? Infinity, fix,
          text: best ? `${n.title} leaves the ${child} map ${fmt(best.d)} ${units} from where ${best.note.title} crosses its edge` : `${n.title} leaves the ${child} map where no line on the ${parent} map crosses its edge`,
        });
      }
    });
  }
  return out;
}

function segCross(p: Pt, q: Pt, r: Pt, s: Pt): Pt | null {
  const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
  if (Math.abs(d) < 1e-15) return null;
  const u = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d;
  const v = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [p[0] + u * (q[0] - p[0]), p[1] + u * (q[1] - p[1])] : null;
}


// ---------- Compare dates (§4.6) ----------

export interface ChangedHands { from: string; to: string; fromTitle: string; toTitle: string; polys: MultiPoly; area: number; layer: string }

/**
 * The area that changed hands between two dates in each exclusive layer: what belonged to A at
 * `t1` and to B at `t2`. Pieces under `minArea` are left out.
 */
export function changedHands(vault: Vault, space: string, t1: Cursor, t2: Cursor, minArea = 0): ChangedHands[] {
  const layerOf = (n: NoteRecord) => { const r = vault.schemas.editRule(n.type); return r.exclusive ? r.layer : null; };
  const at = (t: Cursor) => {
    const m = new Map<string, { n: NoteRecord; polys: MultiPoly; box: [number, number, number, number]; layer: string }>();
    for (const { n, s } of vault.shapesIn(space, t)) {
      const layer = layerOf(n);
      if (!layer || s.shape.kind !== "area" || !s.shape.polys.length) continue;
      m.set(n.path, { n, polys: s.shape.polys, box: boxOf(s.shape.polys), layer });
    }
    return m;
  };
  const a = at(t1), b = at(t2);
  const out: ChangedHands[] = [];
  for (const [pa, x] of a) for (const [pb, y] of b) {
    if (pa === pb || x.layer !== y.layer || !boxesMeet(x.box, y.box)) continue;
    // A's at t1 and B's at t2, and not just shared by both all along (an overlap, or noise at a common border)
    let polys = intersection(x.polys, y.polys);
    if (!polys.length) continue;
    const yBefore = a.get(pb), xAfter = b.get(pa);
    if (yBefore) polys = difference(polys, yBefore.polys);
    if (xAfter && polys.length) polys = difference(polys, xAfter.polys);
    const area = multiArea(polys);
    if (area > minArea) out.push({ from: pa, to: pb, fromTitle: x.n.title, toTitle: y.n.title, polys, area, layer: x.layer });
  }
  return out.sort((p, q) => q.area - p.area);
}

/** Diagonal hatching inside an area: thin strips `spacing` apart (for the difference overlay). */
export function hatch(polys: MultiPoly, spacing: number, width = spacing / 4): MultiPoly {
  if (!polys.length || !(spacing > 0)) return [];
  const [x0, y0, x1, y1] = boxOf(polys);
  const strips: MultiPoly = [];
  // lines x - y = c, for c across the box
  for (let c = Math.floor((x0 - y1) / spacing) * spacing; c <= x1 - y0; c += spacing) {
    const a: Pt = [y0 + c, y0], b: Pt = [y1 + c, y1];
    strips.push([[a, b, [b[0] + width, b[1]], [a[0] + width, a[1]]]]);
    if (strips.length > 4000) break;
  }
  return intersection(polys, strips);
}
