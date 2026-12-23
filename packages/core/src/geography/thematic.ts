/**
 * Thematic layers (GEOGRAPHY.md §9.2): one attribute over a whole map, how much is known where,
 * and how many kinds of things are found where. All of it is read off a grid of points.
 */
import type { MultiPoly, Pt } from "../geometry.ts";
import { inShape } from "../geometry.ts";
import { resolveLocality, type Locality } from "../locality.ts";
import type { Cursor } from "../time.ts";
import type { Vault } from "../vault.ts";
import { matchHere } from "../where.ts";
import type { Box } from "../world.ts";

export interface PointGrid { origin: Pt; cell: Pt; w: number; h: number }

/** A grid over the box with about `count` points, as square as the box allows. */
export function gridFor(box: Box, count = 12000): PointGrid {
  const [[x0, y0], [x1, y1]] = box, W = x1 - x0, H = y1 - y0, step = Math.sqrt((W * H) / count);
  const w = Math.max(1, Math.round(W / step)), h = Math.max(1, Math.round(H / step));
  return { origin: [x0, y0], cell: [W / w, H / h], w, h };
}
export const gridPoint = (g: PointGrid, i: number): Pt => [g.origin[0] + ((i % g.w) + 0.5) * g.cell[0], g.origin[1] + (Math.floor(i / g.w) + 0.5) * g.cell[1]];
export const pointIndex = (g: PointGrid, p: Pt): number => {
  const x = Math.floor((p[0] - g.origin[0]) / g.cell[0]), y = Math.floor((p[1] - g.origin[1]) / g.cell[1]);
  return x < 0 || y < 0 || x >= g.w || y >= g.h ? -1 : y * g.w + x;
};

/** Localities on a grid, worked out as far as asked, so the app stays usable meanwhile. */
export class LocalityGrid {
  readonly grid: PointGrid;
  readonly cells: (Locality | undefined)[];
  done = 0;
  private vault: Vault; private space: string; private t: Cursor;
  constructor(vault: Vault, space: string, t: Cursor, grid: PointGrid) { this.vault = vault; this.space = space; this.t = t; this.grid = grid; this.cells = new Array(grid.w * grid.h); }
  get complete() { return this.done >= this.cells.length; }
  /** Go on for this many milliseconds. True once everything is in. */
  run(ms = Infinity): boolean {
    const until = performance.now() + ms;
    while (this.done < this.cells.length) {
      this.cells[this.done] = resolveLocality(this.vault, this.space, gridPoint(this.grid, this.done), this.t);
      if ((++this.done & 15) === 0 && performance.now() > until) break;
    }
    return this.complete;
  }
}

/** `level`: how many steps down the taxonomy values are told apart (0: only the top ones). */
export type Theme = { kind: "attr"; attr: string; level?: number } | { kind: "coverage" } | { kind: "richness" };

/** A value at the level asked for: tropical-jungle is jungle at level 1 and forest at level 0. */
export function valueAtLevel(vault: Vault, attr: string, value: string, level: number | undefined): string {
  if (level === undefined) return value;
  const parents = vault.environment.attributes.get(attr)?.parents, path = [value];
  for (let p = parents?.get(value); p !== undefined && path.length < 50; p = parents!.get(p)) path.unshift(p);
  return path[Math.min(level, path.length - 1)];
}
/** How deep the taxonomy goes: 1 for a flat list. */
export function taxonomyDepth(vault: Vault, attr: string): number {
  const p = vault.environment.attributes.get(attr)?.parents;
  let deep = 1;
  for (const v of p?.keys() ?? []) { let d = 1; for (let c = p!.get(v); c !== undefined && d < 50; c = p!.get(c)) d++; deep = Math.max(deep, d); }
  return deep;
}

/** The attributes the coverage layer counts: all that players could know of. */
const counted = (vault: Vault) => [...vault.environment.attributes.values()].filter((a) => !a.secret && !a.name.startsWith("planar-"));

/** What a layer shows at a place. Coverage: the share of attributes that are known, not only by default. */
export function themeValue(vault: Vault, theme: Theme, l: Locality): string | number | undefined {
  if (theme.kind === "richness") return matchHere(vault, l).length;
  if (theme.kind === "coverage") { const as = counted(vault); return as.length ? as.filter((a) => { const v = l.attrs.get(a.name); return v && v.source.kind !== "default"; }).length / as.length : 0; }
  const v = l.attrs.get(theme.attr)?.value;
  return v === undefined ? undefined : typeof v === "number" ? v : valueAtLevel(vault, theme.attr, Array.isArray(v) ? v[0] : v, theme.level);
}

/** Cells of one value as rectangles, joined along rows. */
export function cellRuns<T>(g: PointGrid, at: (i: number) => T | undefined, each: (x: number, y: number, w: number, h: number, v: T) => void): void {
  for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w;) {
    const v = at(j * g.w + i), from = i;
    while (++i < g.w && at(j * g.w + i) === v);
    if (v !== undefined) each(g.origin[0] + from * g.cell[0], g.origin[1] + j * g.cell[1], (i - from) * g.cell[0], g.cell[1], v);
  }
}

/** Lines of equal value between the grid's points (marching squares), as separate short segments joined end to end. */
export function contours(g: PointGrid, at: (i: number) => number | undefined, level: number): Pt[][] {
  const segs: [Pt, Pt][] = [];
  for (let j = 0; j + 1 < g.h; j++) for (let i = 0; i + 1 < g.w; i++) {
    const k = j * g.w + i, ids = [k, k + 1, k + g.w + 1, k + g.w], v = ids.map(at);
    if (v.some((x) => x === undefined)) continue;
    const c = v as number[], cut: Pt[] = [];
    for (let e = 0; e < 4; e++) {
      const a = c[e], b = c[(e + 1) % 4];
      if (a >= level === b >= level) continue;
      const p = gridPoint(g, ids[e]), q = gridPoint(g, ids[(e + 1) % 4]), f = (level - a) / (b - a);
      cut.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]);
    }
    if (cut.length === 2) segs.push([cut[0], cut[1]]);
    else if (cut.length === 4) segs.push(...((c[0] + c[1] + c[2] + c[3]) / 4 >= level === c[0] >= level ? [[cut[0], cut[1]], [cut[2], cut[3]]] : [[cut[3], cut[0]], [cut[1], cut[2]]]) as [Pt, Pt][]);
  }
  const key = (p: Pt) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`, ends = new Map<string, number[]>(), used = new Uint8Array(segs.length);
  segs.forEach((s, i) => { for (const p of s) { const k = key(p); if (!ends.has(k)) ends.set(k, []); ends.get(k)!.push(i); } });
  const out: Pt[][] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const line = [...segs[i]];
    for (const back of [false, true]) for (;;) {
      const end = back ? line[0] : line[line.length - 1], next = ends.get(key(end))!.find((s) => !used[s]);
      if (next === undefined) break;
      used[next] = 1;
      const p = key(segs[next][0]) === key(end) ? segs[next][1] : segs[next][0];
      if (back) line.unshift(p); else line.push(p);
    }
    out.push(line);
  }
  return out;
}

/** Round steps for a scale between two values: about `n` of them. */
export function niceSteps(lo: number, hi: number, n = 6): number[] {
  if (!(hi > lo)) return [];
  const raw = (hi - lo) / n, e = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((m) => m * e).find((s) => s >= raw * 0.999)!;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return out;
}

/** The grid points inside an area. */
export const pointsIn = (g: PointGrid, polys: MultiPoly): number[] => Array.from({ length: g.w * g.h }, (_, i) => i).filter((i) => inShape(gridPoint(g, i), { kind: "area", polys }));
