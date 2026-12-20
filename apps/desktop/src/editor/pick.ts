import type L from "leaflet";
import type { NoteRecord, NoteShape, Pt } from "@worldbuilder/core";
import { pickScore } from "./geom.ts";
import type { ToolCtx } from "./tool.ts";

/** Can this feature be picked on the map now (shown, not locked, not filtered away)? */
export function pickable(c: ToolCtx, n: NoteRecord, s: NoteShape): boolean {
  if (c.layers.hidden.has(n.type) || c.locked.has(n.type)) return false;
  if (c.match && c.filterMode === "hide" && !c.match(n) && n.path !== c.selected) return false;
  // landmasses and seas are drawn only when selected (schema `map.area.hidden`)
  if (c.vault.schemas.resolve(n.type)?.area?.hidden && s.shape.kind === "area" && n.path !== c.selected) return false;
  return true;
}

/**
 * The feature under the pointer, in this order: the selected feature (so a drag inside it moves
 * it); a line within a few pixels; the smallest area that contains the point (a province before its
 * nation); an area whose outline is within a few pixels (a click just outside it).
 */
export function pickFeature(c: ToolCtx, pt: Pt, tolPx = 6): string | null {
  const sc = c.scale();
  let line: { path: string; d: number } | null = null, inside: { path: string; area: number } | null = null, edge: { path: string; d: number } | null = null;
  for (const { n, s } of c.vault.shapesIn(c.space, c.cursor)) {
    if (!pickable(c, n, s)) continue;
    const { d, area } = pickScore(s.shape, pt);
    const dp = d * sc;
    if (n.path === c.selected && dp <= tolPx) return n.path;
    if (s.shape.kind === "line") { if (dp <= tolPx && (!line || dp < line.d)) line = { path: n.path, d: dp }; }
    else if (d === 0) { if (!inside || area < inside.area) inside = { path: n.path, area }; }
    else if (dp <= tolPx && (!edge || dp < edge.d)) edge = { path: n.path, d: dp };
  }
  return line?.path ?? inside?.path ?? edge?.path ?? null;
}

/** A marker within a few pixels of the pointer (MapView handles clicks and drags on those). */
export function markerAt(c: ToolCtx, px: L.Point, tolPx = 9): { path: string; at: Pt } | null {
  let best: { path: string; at: Pt; d: number } | null = null;
  for (const { n, place } of c.vault.placedAt(c.space, c.cursor)) {
    if (c.layers.hidden.has(n.type)) continue;
    const d = c.pxOf([place.x, place.y]).distanceTo(px);
    if (d <= tolPx && (!best || d < best.d)) best = { path: n.path, at: [place.x, place.y], d };
  }
  return best ? { path: best.path, at: best.at } : null;
}

/** The shape a tool edits: the version in force at the edit date, if it is on this map. */
export function editableShape(c: ToolCtx, path: string): { s: NoteShape; n: NoteRecord } | null {
  const n = c.vault.get(path);
  const s = n ? c.vault.shapeAt(n, c.editCursor) : undefined;
  return n && s && s.space === c.space && !s.derived ? { n, s } : null;
}
