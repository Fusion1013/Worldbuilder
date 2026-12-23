/**
 * Topology on the map (MAP-EDITOR.md §8.1, §8.2): the features that share points with the one being
 * edited, and the other shape versions of a feature that an edit can be applied to as well.
 */
import { verticesAt, type Mutation, type NoteRecord, type NoteShape, type Pt, type Shape, type TopoFeature } from "@worldbuilder/core";
import { rewrite } from "./checks.ts";
import { ruleOf, shapesNow } from "./layers.ts";
import type { ToolCtx } from "./tool.ts";

/** Points closer than this are one shared point: half a pixel at the deepest zoom. */
export const shareTol = (c: ToolCtx) => Math.max(1e-9, 0.5 / 2 ** (c.map.getMaxZoom?.() ?? 8));

/**
 * The other features whose points move with `path`'s: those of its edit layer on this map at the
 * edit date, not locked, of the same kind (areas with areas, lines with lines).
 */
export function layerMates(c: ToolCtx, path: string): TopoFeature[] {
  const n = c.vault.get(path);
  if (!n) return [];
  const layer = ruleOf(c, n.type).layer;
  const kind = c.vault.shapeAt(n, c.editCursor)?.shape.kind;
  return shapesNow(c)
    .filter(({ n: m, s }) => m.path !== path && !s.echo && !c.locked.has(m.type) && s.shape.kind === kind && ruleOf(c, m.type).layer === layer)
    .map(({ n: m, s }) => ({ id: m.path, shape: s.shape }));
}

/** Which of a feature's points are shared with a neighbour (drawn as squares). Cached per version. */
const sharedCache = new Map<string, boolean[][]>();
export function sharedFlags(c: ToolCtx, path: string, shape: Shape): boolean[][] {
  const key = `${c.version}|${c.space}|${c.editCursor}|${path}|${JSON.stringify(shape).length}`;
  let f = sharedCache.get(key);
  if (f) return f;
  const mates = layerMates(c, path), tol = shareTol(c);
  const rings = shape.kind === "area" ? shape.polys.flat() : shape.lines;
  f = rings.map((r) => r.map((q) => verticesAt(mates, q, tol).length > 0));
  if (sharedCache.size > 50) sharedCache.clear();
  sharedCache.set(key, f);
  return f;
}

/** Every shape file of a note (its undated `shape` and each `shape@date`), once each. */
export function versionFiles(c: ToolCtx, n: NoteRecord): NoteShape[] {
  const out: NoteShape[] = [];
  const seen = new Set<string>();
  for (const k of Object.keys(n.data)) {
    if (k !== "shape" && !k.startsWith("shape@")) continue;
    const v = n.data[k];
    if (typeof v !== "string" || !v.trim()) continue;
    const path = c.vault.resolveAsset(v);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const { file } = c.vault.shapeFile(path);
    if (file) out.push({ path, key: k, shape: file.shape, space: file.space ?? c.space, file });
  }
  return out;
}

/**
 * Apply an edit to the other versions of features (not the one in force at the edit date): `f`
 * returns the changed shape, or null where the version doesn't have what the edit changed.
 */
export function otherVersionEdits(c: ToolCtx, paths: Iterable<string>, f: (path: string, s: Shape) => Shape | null): { ms: Mutation[]; files: string[] } {
  const ms: Mutation[] = [], files: string[] = [];
  for (const path of paths) {
    const n = c.vault.get(path);
    if (!n) continue;
    const now = c.vault.shapeAt(n, c.editCursor)?.path;
    for (const v of versionFiles(c, n)) {
      if (v.path === now || v.space !== c.space) continue;
      const next = f(path, v.shape);
      if (!next || JSON.stringify(next) === JSON.stringify(v.shape)) continue;
      ms.push(rewrite(c.vault, v, next));
      files.push(v.path);
    }
  }
  return { ms, files };
}

/** "(also in aldor.0562.geojson)" */
export const alsoText = (files: string[]) => (files.length ? `(also in ${files.map((f) => f.split("/").pop()).join(", ")})` : "");

/** Move the point at `from` to `to` in a shape, if it has one there. */
export function movePointIn(s: Shape, from: Pt, to: Pt, tol: number): Shape | null {
  let hit = false;
  const mv = (r: Pt[]) => r.map((q) => (Math.abs(q[0] - from[0]) <= tol && Math.abs(q[1] - from[1]) <= tol ? ((hit = true), to) : q));
  const next: Shape = s.kind === "area" ? { kind: "area", polys: s.polys.map((p) => p.map(mv)) } : { kind: "line", lines: s.lines.map(mv) };
  return hit ? next : null;
}
