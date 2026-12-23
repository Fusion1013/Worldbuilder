/**
 * Feature layers for the paint tools (MAP-EDITOR.md §6.2, §7): which features a stroke may change,
 * the masks, snap targets, and writing every changed feature as one undo step.
 */
import {
  affineLines, affinePolys, applyAffine, boxPoly, difference, formatArea, gridCell, roundMulti, SnapIndex, union,
  type EditRule, type MultiPoly, type NoteRecord, type Shape, type NoteShape, type PaintFeature, type PaintResult, type Pt, type SnapHit, type SnapTarget,
} from "@worldbuilder/core";
import { writeShapes, type WriteOpts } from "./write.ts";
import type { MaskKind, SnapSource, ToolCtx } from "./tool.ts";

export const ruleOf = (c: ToolCtx, type: string): EditRule => c.vault.schemas.editRule(type);
const linkTargets = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map((x) => String(x).replace(/^\s*\[\[([^\]|#]+).*$/, "$1").trim()).filter(Boolean);
const isLineType = (c: ToolCtx, type: string) => c.vault.schemas.isA(type, "river") || c.vault.schemas.isA(type, "route");

/** Shapes on this map at the edit date. */
export function shapesNow(c: ToolCtx): { n: NoteRecord; s: NoteShape }[] {
  return cached(c, "shapes", () => c.vault.shapesIn(c.space, c.editCursor));
}

/** The parent a region is part of (its first `part-of`), as a note path. */
export function parentOf(c: ToolCtx, n: NoteRecord): string | null {
  for (const t of linkTargets(n.data["part-of"])) { const p = c.vault.resolve(t); if (p && c.vault.get(p)) return p; }
  return null;
}

/** The active feature, if it can be painted (an area type, or a line type for the line brush). */
export function activeNote(c: ToolCtx): NoteRecord | null {
  return c.active ? c.vault.get(c.active) ?? null : null;
}
export const activeIsLine = (c: ToolCtx) => { const n = activeNote(c); return !!n && (isLineType(c, n.type) || c.vault.shapeAt(n, c.editCursor)?.shape.kind === "line"); };

/** The area of a feature at the edit date (empty if it has none yet). */
export function areaOf(c: ToolCtx, n: NoteRecord): MultiPoly {
  const s = c.vault.shapeAt(n, c.editCursor);
  return s && s.space === c.space && s.shape.kind === "area" ? s.shape.polys : [];
}

/**
 * The features a stroke into `n` takes from: the others of its exclusive group, unlocked. Empty for
 * an overlap layer. `siblings`: only features with the same `part-of` (top-level ones together).
 */
export function neighboursOf(c: ToolCtx, n: NoteRecord): PaintFeature[] {
  const rule = ruleOf(c, n.type);
  if (!rule.exclusive) return [];
  const parent = rule.exclusive === "siblings" ? parentOf(c, n) : null;
  const out: PaintFeature[] = [];
  for (const { n: m, s } of shapesNow(c)) {
    // a derived shape (shape: children) follows its parts: it is never taken from
    if (m.path === n.path || s.shape.kind !== "area" || c.locked.has(m.type) || s.derived || s.echo) continue;
    if (ruleOf(c, m.type).layer !== rule.layer) continue;
    if (rule.exclusive === "siblings" && parentOf(c, m) !== parent) continue;
    out.push({ id: m.path, shape: s.shape.polys });
  }
  return out;
}

/** The features of a layer (for fill: they bound the face even in an overlap layer). */
export function layerFeatures(c: ToolCtx, layer: string, skip?: string): PaintFeature[] {
  return shapesNow(c).filter(({ n, s }) => n.path !== skip && !s.echo && s.shape.kind === "area" && ruleOf(c, n.type).layer === layer).map(({ n, s }) => ({ id: n.path, shape: (s.shape as any).polys as MultiPoly }));
}

export const MASK_LABELS: Record<Exclude<MaskKind, "default">, string> = { none: "None", land: "Land only", water: "Water only", parent: "Inside parent region", selection: "Inside selection" };

/** The mask in use for the active feature: the session's choice, or the type's `clip-to`. */
export function maskKind(c: ToolCtx): Exclude<MaskKind, "default"> {
  const m = c.session.paint.mask;
  if (m !== "default") return m;
  const n = activeNote(c);
  return n ? ruleOf(c, n.type).clipTo : "none";
}

/** The mask's area (null: no mask). Land is the union of landmasses; water, of water bodies (or what isn't land). */
export function maskArea(c: ToolCtx): { area: MultiPoly | null; label: string; problem?: string } {
  const k = maskKind(c);
  const n = activeNote(c);
  if (k === "none") return { area: null, label: MASK_LABELS.none };
  if (k === "land" || k === "water") {
    const land = cached(c, "land", () => union(shapesNow(c).filter(({ n, s }) => s.shape.kind === "area" && c.vault.schemas.isA(n.type, "landmass")).map(({ s }) => (s.shape as any).polys)));
    if (k === "land") return land.length ? { area: land, label: MASK_LABELS.land } : { area: null, label: MASK_LABELS.land, problem: "no landmass or island on this map yet: painting isn't masked" };
    const water = cached(c, "water", () => {
      const w = union(shapesNow(c).filter(({ n, s }) => s.shape.kind === "area" && c.vault.schemas.isA(n.type, "water-body")).map(({ s }) => (s.shape as any).polys));
      if (w.length) return w;
      const b = c.info?.bounds ?? c.vault.spaceBounds(c.space);
      return b ? difference(boxPoly([b[0][0], b[0][1], b[1][0], b[1][1]]), land) : [];
    });
    return { area: water.length ? water : null, label: MASK_LABELS.water };
  }
  if (k === "parent") {
    const p = n ? parentOf(c, n) : null;
    if (n && !p) return { area: null, label: "Anywhere (no parent region)" };
    const pn = p ? c.vault.get(p) : undefined;
    const a = pn ? areaOf(c, pn) : [];
    return a.length ? { area: a, label: `Inside ${pn!.title}` } : { area: null, label: MASK_LABELS.parent, problem: n && !p ? undefined : `${pn?.title ?? "the parent"} has no shape here` };
  }
  const sel = c.selected && c.selected !== c.active ? c.vault.get(c.selected) : undefined;
  const a = sel ? areaOf(c, sel) : [];
  return a.length ? { area: a, label: `Inside ${sel!.title}` } : { area: null, label: MASK_LABELS.selection, problem: "select another feature to paint inside it" };
}

/** A rounding step for written coordinates: fine enough to keep existing points, the same for every feature. */
export const paintStep = (c: ToolCtx) => Math.min(1e-3, 10 ** Math.floor(Math.log10(0.25 / c.scale())));

/**
 * Write a paint result: the new shape of every feature that changed, at the edit date, as one undo
 * step named after the active feature and every neighbour it took from.
 */
export async function writePaint(c: ToolCtx, r: PaintResult, verb: string): Promise<boolean> {
  if (!r.changed.size) return false;
  const units = c.vault.spaceDef(c.space).units ?? "";
  const shapes = new Map<string, Shape>();
  const step = paintStep(c);
  for (const [path, polys] of r.changed) {
    const n = c.vault.get(path);
    if (!n) continue;
    const shape = roundMulti(polys, step);
    if (!shape.length) { c.status(`That would leave nothing of ${n.title}. Delete its shape from the note instead.`, "error"); return false; }
    shapes.set(path, { kind: "area", polys: shape });
  }
  const title = (p: string) => c.vault.get(p)?.title ?? p;
  const active = c.active ? title(c.active) : "";
  const takes = [...r.taken].filter(([p]) => p !== c.active).map(([p, a]) => `${formatArea(a, units)} from ${title(p)}`);
  const label = verb === "Erase"
    ? `Erase from ${[...r.changed.keys()].map(title).join(", ")}`
    : `${verb} ${active}${takes.length ? ` (takes ${takes.join(", ")})` : ""}`;
  return writeShapes(c, shapes, label);
}

/** Write changed areas (rounded to the paint grid), as one step through `writeShapes`. */
export async function writeAreas(c: ToolCtx, changed: Map<string, MultiPoly>, label: string, o?: WriteOpts): Promise<boolean> {
  const shapes = new Map<string, Shape>();
  for (const [path, polys] of changed) {
    const n = c.vault.get(path);
    if (!n) continue;
    const shape = roundMulti(polys, paintStep(c));
    if (!shape.length) { c.status(`That would leave nothing of ${n.title}. Delete its shape from the note instead.`, "error"); return false; }
    shapes.set(path, { kind: "area", polys: shape });
  }
  return shapes.size ? writeShapes(c, shapes, label, o) : false;
}

// ---------------------------------------------------------------- snapping

/** The snap source a feature belongs to, seen from the active feature. */
function sourceOf(c: ToolCtx, n: NoteRecord, layer: string | null): SnapSource {
  if (layer && ruleOf(c, n.type).layer === layer) return "layer";
  if (c.vault.schemas.isA(n.type, "landmass") || c.vault.schemas.isA(n.type, "water-body")) return "coast";
  if (isLineType(c, n.type)) return "lines";
  return "other";
}

export function snapIndex(c: ToolCtx, forPath?: string | null): SnapIndex {
  const a = forPath !== undefined ? (forPath ? c.vault.get(forPath) : undefined) : activeNote(c);
  const layer = a ? ruleOf(c, a.type).layer : null;
  return cached(c, `snap|${layer}`, () => {
    const ts: SnapTarget[] = [];
    for (const { n, s } of shapesNow(c)) {
      if (c.layers.hidden.has(n.type) && !c.vault.schemas.isA(n.type, "landmass") && !c.vault.schemas.isA(n.type, "water-body")) continue;
      ts.push({ id: n.path, label: n.title, source: sourceOf(c, n, layer), shape: s.shape });
    }
    for (const { n, place } of c.vault.placedAt(c.space, c.editCursor)) if (!c.layers.hidden.has(n.type)) ts.push({ id: n.path, label: n.title, source: "markers", point: [place.x, place.y] });
    return new SnapIndex(ts);
  });
}

/** Features and places of the other panes' spaces, projected into this space (cross-pane snapping). */
export function paneSnapIndex(c: ToolCtx): SnapIndex {
  const others = c.others ?? [];
  return cached(c, `panes|${others.map((o) => `${o.id}:${o.space}:${o.cursor}:${o.T.sx},${o.T.tx},${o.T.ty}`).join(";")}`, () => {
    const ts: SnapTarget[] = [];
    for (const o of others) {
      for (const { n, s } of c.vault.shapesIn(o.space, o.cursor)) {
        const shape: Shape = s.shape.kind === "area" ? { kind: "area", polys: affinePolys(o.T, s.shape.polys) } : { kind: "line", lines: affineLines(o.T, s.shape.lines) };
        ts.push({ id: `${o.id}|${n.path}`, label: `${n.title} (on ${o.title})`, source: "panes", shape });
      }
      for (const { n, place } of c.vault.placedAt(o.space, o.cursor)) ts.push({ id: `${o.id}|${n.path}`, label: `${n.title} (on ${o.title})`, source: "panes", point: applyAffine(o.T, [place.x, place.y]) });
    }
    return new SnapIndex(ts);
  });
}

/**
 * Snap a point: to the snap sources that are on (plus `extra`), within the tolerance in pixels.
 * Ctrl turns it off for the action. The hit is kept for the overlay and the hint.
 */
export function snapPoint(c: ToolCtx, pt: Pt, o: { ctrl?: boolean; skip?: string; extra?: SnapSource[]; layerOf?: string } = {}): { pt: Pt; hit: SnapHit | null } {
  const sn = c.session.snap;
  if (!sn.on || o.ctrl) { c.session.snapHit = null; return { pt, hit: null }; }
  const sources = new Set<string>([...sn.sources, ...(o.extra ?? [])]);
  const tol = sn.tolPx / c.scale();
  let hit = snapIndex(c, o.layerOf ?? o.skip).snap(pt, tol, { skip: o.skip ? (id) => id === o.skip : undefined, sources });
  if (sources.has("panes") && c.others?.length) {
    const h = paneSnapIndex(c).snap(pt, tol, { sources: new Set(["panes"]) });
    if (h && (!hit || h.d < hit.d)) hit = h;
  }
  if (!hit && sources.has("grid") && c.info && c.info.grid !== "none" && c.info.gridSize) {
    const g = gridCell(c.info.grid, c.info.gridSize, pt);
    const d = Math.hypot(g.center[0] - pt[0], g.center[1] - pt[1]);
    if (d <= tol) hit = { pt: g.center, kind: "point", id: "grid", label: "grid cell centre", source: "grid", d };
  }
  c.session.snapHit = hit;
  return { pt: hit ? hit.pt : pt, hit };
}

export const snapText = (h: SnapHit | null) => (h ? `snapped to: ${h.label}${h.kind === "edge" ? " (edge)" : h.kind === "vertex" ? " (point)" : ""}` : "");

// ---------------------------------------------------------------- caches (by vault version, space and edit date)

const caches = new WeakMap<object, Map<string, unknown>>();
function cached<T>(c: ToolCtx, name: string, make: () => T): T {
  let m = caches.get(c.vault);
  if (!m) { m = new Map(); caches.set(c.vault, m); }
  const key = `${c.version}|${c.space}|${c.editCursor}|${[...c.layers.hidden].join(",")}|${[...c.locked].join(",")}|${name}`;
  if (m.has(key)) return m.get(key) as T;
  if (m.size > 40) m.clear();
  const v = make();
  m.set(key, v);
  return v;
}
