/**
 * Snapping (MAP-EDITOR.md §7): a static R-tree over the vertices and segments of snap targets, and a
 * query that finds the nearest vertex, point or edge within a tolerance.
 */
import type { Pt, Shape } from "../geometry.ts";

export type SnapKind = "vertex" | "edge" | "point";

/** Something to snap to: a feature's shape, or a single point (a settlement). */
export interface SnapTarget {
  id: string;
  label: string;
  /** Which snap source it comes from ("layer", "coast", "lines", "markers", "grid"…), for the toggles. */
  source: string;
  shape?: Shape;
  point?: Pt;
}

export interface SnapHit {
  pt: Pt;
  kind: SnapKind;
  id: string;
  label: string;
  source: string;
  /** The distance from the query point, in space units. */
  d: number;
  /** For an edge hit: the segment's ends and which ring and index it starts at. */
  seg?: { a: Pt; b: Pt; ring: number; index: number };
}

interface Item { x0: number; y0: number; x1: number; y1: number; t: number; a: Pt; b?: Pt; ring: number; index: number }
interface Node { x0: number; y0: number; x1: number; y1: number; kids?: Node[]; items?: Item[] }

const NODE = 16;

/** Every ring or line of a shape, with whether it closes. */
function partsOf(s: Shape): { pts: Pt[]; closed: boolean }[] {
  if (s.kind === "line") return s.lines.map((pts) => ({ pts, closed: false }));
  return s.polys.flatMap((p) => p.map((pts) => ({ pts, closed: true })));
}

export class SnapIndex {
  readonly targets: SnapTarget[];
  readonly size: number;
  private root: Node | null;

  constructor(targets: SnapTarget[]) {
    this.targets = targets;
    const items: Item[] = [];
    targets.forEach((t, ti) => {
      if (t.point) items.push({ x0: t.point[0], y0: t.point[1], x1: t.point[0], y1: t.point[1], t: ti, a: t.point, ring: -1, index: -1 });
      if (!t.shape) return;
      partsOf(t.shape).forEach(({ pts, closed }, ring) => {
        const n = pts.length, segs = closed ? n : n - 1;
        for (let i = 0; i < segs; i++) {
          const a = pts[i], b = pts[(i + 1) % n];
          items.push({ x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]), t: ti, a, b, ring, index: i });
        }
        if (!closed && n === 1) items.push({ x0: pts[0][0], y0: pts[0][1], x1: pts[0][0], y1: pts[0][1], t: ti, a: pts[0], ring, index: 0 });
      });
    });
    this.size = items.length;
    this.root = items.length ? build(items) : null;
  }

  /**
   * The best snap within `tol` (space units) of `p`: a vertex or point first, then the nearest edge.
   * `skip` leaves targets out (the feature being drawn).
   */
  snap(p: Pt, tol: number, o: { skip?: (id: string) => boolean; sources?: Set<string>; kinds?: Set<SnapKind> } = {}): SnapHit | null {
    if (!this.root) return null;
    let vertex: SnapHit | null = null, edge: SnapHit | null = null;
    const ok = (it: Item) => {
      const t = this.targets[it.t];
      return !(o.skip?.(t.id)) && (!o.sources || o.sources.has(t.source));
    };
    const consider = (it: Item) => {
      if (!ok(it)) return;
      const t = this.targets[it.t];
      const allow = (k: SnapKind) => !o.kinds || o.kinds.has(k);
      // the segment's start vertex (every vertex starts a segment, or is a lone point)
      const dv = Math.hypot(p[0] - it.a[0], p[1] - it.a[1]);
      const vk: SnapKind = it.ring < 0 ? "point" : "vertex";
      if (dv <= tol && allow(vk) && (!vertex || dv < vertex.d)) vertex = { pt: it.a, kind: vk, id: t.id, label: t.label, source: t.source, d: dv };
      if (it.b) {
        // a line's last vertex starts no segment
        const db = Math.hypot(p[0] - it.b[0], p[1] - it.b[1]);
        if (db <= tol && allow("vertex") && (!vertex || db < vertex.d)) vertex = { pt: it.b, kind: "vertex", id: t.id, label: t.label, source: t.source, d: db };
        if (allow("edge")) {
          const q = closest(p, it.a, it.b), de = Math.hypot(p[0] - q[0], p[1] - q[1]);
          if (de <= tol && (!edge || de < edge.d)) edge = { pt: q, kind: "edge", id: t.id, label: t.label, source: t.source, d: de, seg: { a: it.a, b: it.b, ring: it.ring, index: it.index } };
        }
      }
    };
    const x0 = p[0] - tol, y0 = p[1] - tol, x1 = p[0] + tol, y1 = p[1] + tol;
    const stack: Node[] = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      if (n.x0 > x1 || n.x1 < x0 || n.y0 > y1 || n.y1 < y0) continue;
      if (n.items) { for (const it of n.items) if (!(it.x0 > x1 || it.x1 < x0 || it.y0 > y1 || it.y1 < y0)) consider(it); }
      else stack.push(...n.kids!);
    }
    return vertex ?? edge;
  }
}

/** The closest point to p on segment ab. */
export function closest(p: Pt, a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  if (!l2) return a;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return [a[0] + t * dx, a[1] + t * dy];
}

/** Sort-tile-recursive bulk loading. */
function build(items: Item[]): Node {
  let level: Node[] = pack(items.map((it) => it), (group) => ({ ...boxAll(group), items: group }));
  while (level.length > 1) level = pack(level, (group) => ({ ...boxAll(group), kids: group }));
  return level[0];
}

function pack<T extends { x0: number; y0: number; x1: number; y1: number }>(xs: T[], make: (g: T[]) => Node): Node[] {
  const cx = (b: T) => b.x0 + b.x1, cy = (b: T) => b.y0 + b.y1;
  const slices = Math.ceil(Math.sqrt(Math.ceil(xs.length / NODE)));
  const per = slices * NODE;
  const sorted = [...xs].sort((a, b) => cx(a) - cx(b));
  const out: Node[] = [];
  for (let i = 0; i < sorted.length; i += per) {
    const slice = sorted.slice(i, i + per).sort((a, b) => cy(a) - cy(b));
    for (let j = 0; j < slice.length; j += NODE) out.push(make(slice.slice(j, j + NODE)));
  }
  return out;
}

function boxAll(xs: { x0: number; y0: number; x1: number; y1: number }[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of xs) { if (b.x0 < x0) x0 = b.x0; if (b.y0 < y0) y0 = b.y0; if (b.x1 > x1) x1 = b.x1; if (b.y1 > y1) y1 = b.y1; }
  return { x0, y0, x1, y1 };
}
