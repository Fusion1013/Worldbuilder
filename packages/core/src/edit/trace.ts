/**
 * Tracing from pictures (MAP-EDITOR.md §8.5): the magic wand on reference images, and Fill from art.
 * The wand selects the pixels of a colour region, traces its outline along pixel edges, simplifies
 * it, and maps it into space units through the image's calibrated bounds. It works on an
 * `ImageData`-like grid, so it runs anywhere (a worker, a test).
 */
import type { ArtDoc } from "../art.ts";
import { inPoly, intersection, ringArea, simplify, union, type MultiPoly, type Poly, type Pt, type Ring } from "../geometry.ts";
import type { Box } from "../world.ts";

/** RGBA pixels, row by row (an `ImageData`). */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

export interface WandOptions {
  /** How far a colour may be from the clicked one, 0–255 (the largest channel difference). */
  tolerance: number;
  /** Only the region connected to the click (4-connected), or every pixel of that colour. */
  contiguous: boolean;
  /**
   * Grow into dark border lines by up to this many pixels (default 1). The outline then runs along
   * the middle of a drawn border, where the border really is, rather than along its edge.
   */
  intoLines?: number;
}

/** Dark enough to be ink: a border line, an outline. */
const isInk = (d: Uint8ClampedArray | Uint8Array, i: number) => d[i * 4 + 3] >= 128 && Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) < 110;

/**
 * Grow a mask into ink pixels, one ring at a time. A line between two regions is shared out: each
 * side takes the ink pixels nearer to it, so neighbouring traces meet in the middle.
 */
export function growIntoLines(img: Pixels, mask: Uint8Array, steps: number): Uint8Array {
  const { width: w, height: h, data } = img;
  let cur = mask;
  for (let s = 0; s < steps; s++) {
    const next = cur.slice();
    for (let i = 0; i < w * h; i++) {
      if (cur[i] || !isInk(data, i)) continue;
      const x = i % w, y = (i - x) / w;
      if ((x > 0 && cur[i - 1]) || (x < w - 1 && cur[i + 1]) || (y > 0 && cur[i - w]) || (y < h - 1 && cur[i + w])) next[i] = 1;
    }
    cur = next;
  }
  return cur;
}

/** The pixels a wand click selects: 1 inside. Transparent pixels are never selected. */
export function wandMask(img: Pixels, x: number, y: number, o: WandOptions): Uint8Array {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return mask;
  const k0 = (y * w + x) * 4;
  const r0 = data[k0], g0 = data[k0 + 1], b0 = data[k0 + 2];
  if (data[k0 + 3] < 128) return mask;
  const tol = Math.max(0, o.tolerance);
  const like = (i: number) => {
    const k = i * 4;
    return data[k + 3] >= 128 && Math.abs(data[k] - r0) <= tol && Math.abs(data[k + 1] - g0) <= tol && Math.abs(data[k + 2] - b0) <= tol;
  };
  if (!o.contiguous) {
    for (let i = 0; i < w * h; i++) if (like(i)) mask[i] = 1;
    return mask;
  }
  // a scanline flood fill
  const stack: number[] = [y * w + x];
  const seen = new Uint8Array(w * h);
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i]) continue;
    const row = Math.floor(i / w);
    let a = i, b = i;
    while (a % w > 0 && !seen[a - 1] && like(a - 1)) a--;
    while (b % w < w - 1 && !seen[b + 1] && like(b + 1)) b++;
    if (!like(i)) { seen[i] = 1; continue; }
    for (let j = a; j <= b; j++) {
      seen[j] = 1; mask[j] = 1;
      if (row > 0 && !seen[j - w] && like(j - w)) stack.push(j - w);
      if (row < h - 1 && !seen[j + w] && like(j + w)) stack.push(j + w);
    }
  }
  return mask;
}

// directions: 0 east, 1 south, 2 west, 3 north (y grows down)
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];

/**
 * The outline of a mask along pixel edges, in pixel units: outer rings clockwise on screen, holes
 * the other way, as polygons. Diagonal neighbours are separate (4-connected, like the fill).
 */
export function traceMask(mask: Uint8Array, w: number, h: number): MultiPoly {
  const W = w + 1;
  // out[v] has bit d set when a boundary edge leaves vertex v in direction d (inside on the right)
  const out = new Uint8Array(W * (h + 1));
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  let edges = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue;
    if (!inside(x, y - 1)) { out[y * W + x] |= 1; edges++; }              // top: east
    if (!inside(x + 1, y)) { out[y * W + x + 1] |= 2; edges++; }          // right: south
    if (!inside(x, y + 1)) { out[(y + 1) * W + x + 1] |= 4; edges++; }    // bottom: west
    if (!inside(x - 1, y)) { out[(y + 1) * W + x] |= 8; edges++; }        // left: north
  }
  const rings: Ring[] = [];
  for (let v0 = 0; v0 < out.length && edges > 0; v0++) {
    while (out[v0]) {
      let d = Math.log2(out[v0] & -out[v0]);
      const firstDir = d;
      let v = v0;
      const ring: Ring = [];
      let prev = -1;
      for (let guard = 0; guard < 4 * W * (h + 1); guard++) {
        out[v] &= ~(1 << d); edges--;
        if (d !== prev) ring.push([v % W, Math.floor(v / W)]);
        prev = d;
        v = v + DX[d] + DY[d] * W;
        // back at the start: the ring is closed (a saddle there starts another ring)
        if (v === v0) break;
        // at a saddle, turn right first: that keeps diagonal neighbours apart
        const next = [(d + 1) % 4, d, (d + 3) % 4].find((nd) => out[v] & (1 << nd));
        if (next === undefined) break;
        d = next;
      }
      // the start is a corner unless the ring ends going the way it began
      if (ring.length > 1 && prev === firstDir) ring.shift();
      if (ring.length >= 3) rings.push(ring);
    }
  }
  return assemble(rings);
}

/** Outer rings (positive area) with the holes inside them. */
function assemble(rings: Ring[]): MultiPoly {
  const outers = rings.filter((r) => ringArea(r) > 0).map((r) => ({ r, a: ringArea(r), holes: [] as Ring[] }));
  for (const hole of rings.filter((r) => ringArea(r) < 0)) {
    // a point just inside the hole's first edge (the hole's corner itself lies on its outer's grid)
    const p: Pt = [(hole[0][0] + hole[1][0]) / 2, (hole[0][1] + hole[1][1]) / 2];
    const host = outers.filter((o) => inPoly(p, [o.r])).sort((a, b) => a.a - b.a)[0];
    if (host) host.holes.push(hole);
  }
  return outers.map((o) => [o.r, ...o.holes]);
}

/** Pixel polygons into space units through the image's bounds (top-left, bottom-right corners). */
export function pixelsToSpace(polys: MultiPoly, bounds: Box, w: number, h: number): MultiPoly {
  const [[x0, y0], [x1, y1]] = bounds;
  const sx = (x1 - x0) / w, sy = (y1 - y0) / h;
  return polys.map((p) => p.map((r) => r.map(([x, y]) => [x0 + x * sx, y0 + y * sy] as Pt)));
}

/** A space point into pixel coordinates of an image placed at `bounds`. */
export function spaceToPixel(p: Pt, bounds: Box, w: number, h: number): Pt {
  const [[x0, y0], [x1, y1]] = bounds;
  return [((p[0] - x0) / (x1 - x0)) * w, ((p[1] - y0) / (y1 - y0)) * h];
}

/** Simplify every ring (Douglas-Peucker, in the polygon's units), dropping rings that collapse. */
export function simplifyPolys(polys: MultiPoly, tol: number): MultiPoly {
  const out: MultiPoly = [];
  for (const p of polys) {
    const rings = p.map((r) => closedSimplify(r, tol)).filter((r) => r.length >= 3);
    if (rings.length && Math.abs(ringArea(rings[0])) > 0) out.push(rings as Poly);
  }
  return out;
}
function closedSimplify(r: Ring, tol: number): Ring {
  if (r.length < 5) return r;
  // split at the point farthest from the first, so both halves keep their ends
  let far = 0, fd = -1;
  for (let i = 1; i < r.length; i++) { const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]); if (d > fd) { fd = d; far = i; } }
  const a = simplify(r.slice(0, far + 1), tol), b = simplify([...r.slice(far), r[0]], tol);
  return [...a, ...b.slice(1, -1)];
}

export interface WandResult {
  /** In space units. */
  polys: MultiPoly;
  /** Pixels selected. */
  pixels: number;
  /** The selection touches the image's edge (the region may go on beyond the picture). */
  edge: boolean;
  ms: number;
}

/**
 * One wand click on an image placed at `bounds`: the traced area in space units. `detail` is the
 * simplification tolerance in pixels (1 keeps the staircase off, 0 keeps every pixel corner).
 */
export function magicWand(img: Pixels, bounds: Box, at: Pt, o: WandOptions & { detail?: number; minPixels?: number }): WandResult {
  const t0 = Date.now();
  const [px, py] = spaceToPixel(at, bounds, img.width, img.height);
  let mask = wandMask(img, px, py, o);
  if ((o.intoLines ?? 1) > 0) mask = growIntoLines(img, mask, o.intoLines ?? 1);
  let pixels = 0, edge = false;
  const { width: w, height: h } = img;
  for (let i = 0; i < mask.length; i++) if (mask[i]) {
    pixels++;
    const x = i % w, y = (i - x) / w;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
  }
  if (!pixels) return { polys: [], pixels, edge, ms: Date.now() - t0 };
  // specks smaller than minPixels (anti-aliasing, text) are dropped
  let polys = traceMask(mask, w, h);
  const min = o.minPixels ?? 4;
  polys = polys.filter((p) => Math.abs(ringArea(p[0])) >= min).map((p) => [p[0], ...p.slice(1).filter((r) => Math.abs(ringArea(r)) >= min)]);
  polys = simplifyPolys(polys, o.detail ?? 0.75);
  const space = union([pixelsToSpace(polys, bounds, w, h)]);
  return { polys: space, pixels, edge, ms: Date.now() - t0 };
}

/**
 * Fill from art (§8.5): the art area (land or terrain) under a point, as a copy of its outline: the
 * part that contains the point, with its holes. The topmost visible layer wins.
 */
export function artAreaAt(doc: ArtDoc, at: Pt): { polys: MultiPoly; layer: string; terrain?: string } | null {
  for (const layer of [...doc.layers].reverse()) {
    if (!layer.visible || (layer.kind !== "land" && layer.kind !== "terrain")) continue;
    for (const item of [...layer.items].reverse()) {
      if (item.kind !== "area") continue;
      const part = item.polys.find((p) => inPoly(at, p));
      if (part) return { polys: union([[part]]), layer: layer.name, terrain: item.terrain };
    }
  }
  return null;
}

/** The farthest distance from any vertex of `a` to the outline of `b`, and back (Hausdorff, on vertices). */
export function outlineDistance(a: MultiPoly, b: MultiPoly): number {
  const rings = (m: MultiPoly) => m.flatMap((p) => p);
  const toRings = (q: Pt, rs: Ring[]) => Math.min(...rs.map((r) => ringDist(q, r)));
  const ra = rings(a), rb = rings(b);
  let worst = 0;
  for (const r of ra) for (const q of r) worst = Math.max(worst, toRings(q, rb));
  for (const r of rb) for (const q of r) worst = Math.max(worst, toRings(q, ra));
  return worst;
}
function ringDist(p: Pt, r: Ring): number {
  let best = Infinity;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, ay] = r[j], [bx, by] = r[i];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy));
  }
  return best;
}

/** Keep only what lies inside the image (a traced region never goes past the picture). */
export const clipToBounds = (polys: MultiPoly, b: Box): MultiPoly =>
  intersection(polys, [[[b[0], [b[1][0], b[0][1]], b[1], [b[0][0], b[1][1]]]]]);
