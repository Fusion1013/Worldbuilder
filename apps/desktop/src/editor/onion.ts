/**
 * The onion skin (MAP-EDITOR.md §8.2): ghosts of the previous and next shape version under the one
 * being edited, with the area it gains (green) and loses (red) compared to the previous one.
 */
import { difference, type MultiPoly, type Shape } from "@worldbuilder/core";
import { datedVersions } from "./write.ts";
import type { ToolCtx } from "./tool.ts";

const cache = new Map<string, { prev?: Shape; next?: Shape; gained: MultiPoly; lost: MultiPoly }>();

export function onionLayers(c: ToolCtx, path: string | null | undefined): { prev?: Shape; next?: Shape; gained: MultiPoly; lost: MultiPoly } | null {
  const n = path ? c.vault.get(path) : undefined;
  if (!n || c.editCursor === null) return null;
  const dated = datedVersions(c, n);
  const key = c.vault.shapeKeyAt(n, c.editCursor);
  const i = dated.findIndex((d) => d.key === key);
  if (i < 0 || dated.length < 2) return null;
  const ck = `${c.version}|${path}|${key}|${c.space}`;
  const hit = cache.get(ck);
  if (hit) return hit;
  const at = (k: number) => { const d = dated[k]; const s = d ? c.vault.shapeAt(n, d.day) : undefined; return s && s.space === c.space ? s.shape : undefined; };
  const cur = c.vault.shapeAt(n, c.editCursor)?.shape;
  const prev = i > 0 ? at(i - 1) : undefined, next = at(i + 1);
  const area = (s?: Shape): MultiPoly => (s && s.kind === "area" ? s.polys : []);
  const out = { prev, next, gained: prev ? difference(area(cur), area(prev)) : [], lost: prev ? difference(area(prev), area(cur)) : [] };
  if (cache.size > 40) cache.clear();
  cache.set(ck, out);
  return out;
}
