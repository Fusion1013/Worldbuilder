/**
 * The line brush (MAP-EDITOR.md §6.5) and grid cells (§6.6): smoothing freehand lines, continuing a
 * line from an end, redrawing a section of it, and the cells a brush touches.
 */
import { dist, gridCell, union, type CellGrid, type Line, type MultiPoly, type Pt, type Ring } from "../geometry.ts";
import { closest } from "./snap.ts";

/** A moving average over `window` points either side (the ends stay where they are). */
export function smoothLine(l: Line, window = 2): Line {
  if (l.length < 3 || window < 1) return l;
  return l.map((q, i) => {
    if (i === 0 || i === l.length - 1) return q;
    const w = Math.min(window, i, l.length - 1 - i);
    let x = 0, y = 0;
    for (let k = i - w; k <= i + w; k++) { x += l[k][0]; y += l[k][1]; }
    return [x / (2 * w + 1), y / (2 * w + 1)] as Pt;
  });
}

/** Where a point lies along a line: the segment index, the fraction along it, and the distance. */
export function locate(l: Line, p: Pt): { index: number; t: number; d: number; pt: Pt } {
  let best = { index: 0, t: 0, d: Infinity, pt: l[0] };
  for (let i = 0; i + 1 < l.length; i++) {
    const q = closest(p, l[i], l[i + 1]), d = dist(p, q);
    if (d < best.d) {
      const L = dist(l[i], l[i + 1]);
      best = { index: i, t: L ? dist(l[i], q) / L : 0, d, pt: q };
    }
  }
  if (l.length === 1) best = { index: 0, t: 0, d: dist(p, l[0]), pt: l[0] };
  return best;
}

/**
 * Continue a line with a stroke that starts near one of its ends: the stroke is joined on there.
 * Returns null if the stroke starts near neither end.
 */
export function continueLine(l: Line, stroke: Line, tol: number): Line | null {
  if (!l.length || stroke.length < 2) return null;
  const s = stroke[0];
  if (dist(s, l.at(-1)!) <= tol) return [...l, ...stroke.slice(1)];
  if (dist(s, l[0]) <= tol) return [...[...stroke].reverse().slice(0, -1), ...l];
  return null;
}

/**
 * Redraw a section: a stroke that starts and ends on the line replaces the part between the two
 * points. Returns null unless both ends are within `tol` of the line.
 */
export function replaceSection(l: Line, stroke: Line, tol: number): Line | null {
  if (l.length < 2 || stroke.length < 2) return null;
  const a = locate(l, stroke[0]), b = locate(l, stroke.at(-1)!);
  if (a.d > tol || b.d > tol) return null;
  const pos = (x: { index: number; t: number }) => x.index + x.t;
  let s = stroke, from = a, to = b;
  if (pos(a) > pos(b)) { s = [...stroke].reverse(); from = b; to = a; }
  const head = l.slice(0, from.index + 1), tail = l.slice(to.index + 1);
  return dedupeLine([...head, from.pt, ...s.slice(1, -1), to.pt, ...tail]);
}

const dedupeLine = (l: Line) => l.filter((q, i) => i === 0 || dist(q, l[i - 1]) > 1e-9);

/** The corners of a grid cell around its centre. `size` is the cell size as the map's `grid-size`. */
export function cellRing(kind: CellGrid, size: number, c: Pt): Ring {
  // corners on a fine grid, so neighbouring cells share them exactly
  const step = 10 ** (Math.floor(Math.log10(size)) - 6), g = (v: number) => Math.round(v / step) * step;
  return rawCell(kind, size, c).map((q) => [g(q[0]), g(q[1])] as Pt);
}
function rawCell(kind: CellGrid, size: number, c: Pt): Ring {
  if (kind === "square") { const h = size / 2; return [[c[0] - h, c[1] - h], [c[0] + h, c[1] - h], [c[0] + h, c[1] + h], [c[0] - h, c[1] + h]]; }
  const r = size / Math.sqrt(3), off = kind === "hex-flat" ? 0 : Math.PI / 6;
  return Array.from({ length: 6 }, (_, k) => { const t = off + (k * Math.PI) / 3; return [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)] as Pt; });
}

/** Every cell a round brush of `radius` touches along a stroke (by its centre), as whole cells. */
export function cellsAlong(kind: CellGrid, size: number, stroke: Line, radius: number): { centers: Pt[]; area: MultiPoly } {
  const seen = new Map<string, Pt>();
  const add = (p: Pt) => { const g = gridCell(kind, size, p); const k = `${g.col},${g.row}`; if (!seen.has(k)) seen.set(k, g.center); };
  const step = Math.max(size / 4, 1e-9);
  const samples: Pt[] = [];
  for (let i = 0; i < stroke.length; i++) {
    const a = stroke[i], b = stroke[i + 1];
    samples.push(a);
    if (b) { const n = Math.floor(dist(a, b) / step); for (let k = 1; k < n; k++) samples.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]); }
  }
  for (const s of samples) {
    add(s);
    if (radius <= size / 2) continue;
    // cells whose centre the brush covers
    for (let dx = -radius; dx <= radius; dx += step) for (let dy = -radius; dy <= radius; dy += step) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const g = gridCell(kind, size, [s[0] + dx, s[1] + dy]);
      if (dist(g.center, s) <= radius) add([s[0] + dx, s[1] + dy]);
    }
  }
  const centers = [...seen.values()];
  return { centers, area: union(centers.map((c) => [[cellRing(kind, size, c)]])) };
}
