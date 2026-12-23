/**
 * Geometry in space units: shapes from GeoJSON sidecar files, point-in-area tests, lengths and areas,
 * labels, brushes and boolean operations (for map art). x grows right, y grows down.
 */
import polygonClipping from "polygon-clipping";

export type Pt = [number, number];
export type Ring = Pt[];
/** A polygon: outer ring, then holes. */
export type Poly = Ring[];
export type MultiPoly = Poly[];
export type Line = Pt[];

export type Shape =
  | { kind: "area"; polys: MultiPoly }
  | { kind: "line"; lines: Line[] };

export interface ShapeFile {
  shape: Shape;
  /** `properties.space`: the space the coordinates are in. */
  space?: string;
  /** Other members of `properties`, kept when writing back. */
  props: Record<string, unknown>;
}

export const SHAPE_FORMAT = 1;

// ---------- GeoJSON ----------

const isPt = (p: unknown): p is Pt => Array.isArray(p) && p.length >= 2 && typeof p[0] === "number" && typeof p[1] === "number" && isFinite(p[0]) && isFinite(p[1]);
const ptList = (v: unknown): Pt[] | null => (Array.isArray(v) && v.every(isPt) ? v.map((p) => [p[0], p[1]] as Pt) : null);

function closeRing(r: Ring): Ring {
  if (r.length && (r[0][0] !== r.at(-1)![0] || r[0][1] !== r.at(-1)![1])) return [...r, [r[0][0], r[0][1]]];
  return r;
}
const openRing = (r: Ring): Ring => (r.length > 1 && r[0][0] === r.at(-1)![0] && r[0][1] === r.at(-1)![1] ? r.slice(0, -1) : r);

/** Read a GeoJSON Feature, FeatureCollection or bare geometry. Rings come back open (no repeated first point). */
export function parseShapeFile(text: string): { file?: ShapeFile; error?: string } {
  let raw: any;
  try { raw = JSON.parse(text); } catch (e) { return { error: "isn't valid JSON: " + (e as Error).message }; }
  const props: Record<string, unknown> = {};
  const geoms: any[] = [];
  const take = (f: any) => { if (f?.properties && typeof f.properties === "object") Object.assign(props, f.properties); if (f?.geometry) geoms.push(f.geometry); };
  if (raw?.type === "FeatureCollection" && Array.isArray(raw.features)) raw.features.forEach(take);
  else if (raw?.type === "Feature") take(raw);
  else if (raw?.type && raw.coordinates) geoms.push(raw);
  else return { error: "isn't a GeoJSON feature" };
  const polys: MultiPoly = [], lines: Line[] = [];
  const flat = (g: any) => {
    if (!g) return;
    if (g.type === "GeometryCollection") { (g.geometries ?? []).forEach(flat); return; }
    const c = g.coordinates;
    if (g.type === "Polygon") { const p = (Array.isArray(c) ? c : []).map(ptList).filter((r: Pt[] | null): r is Pt[] => !!r && r.length >= 3).map(openRing); if (p.length) polys.push(p); }
    else if (g.type === "MultiPolygon") for (const pc of Array.isArray(c) ? c : []) { const p = (Array.isArray(pc) ? pc : []).map(ptList).filter((r: Pt[] | null): r is Pt[] => !!r && r.length >= 3).map(openRing); if (p.length) polys.push(p); }
    else if (g.type === "LineString") { const l = ptList(c); if (l && l.length >= 2) lines.push(l); }
    else if (g.type === "MultiLineString") for (const lc of Array.isArray(c) ? c : []) { const l = ptList(lc); if (l && l.length >= 2) lines.push(l); }
  };
  geoms.forEach(flat);
  if (!polys.length && !lines.length) return { error: "has no polygons or lines" };
  const space = typeof props.space === "string" ? props.space : undefined;
  return { file: { shape: polys.length ? { kind: "area", polys } : { kind: "line", lines }, space, props } };
}

const num = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000));
const ptsText = (r: Pt[]) => "[" + r.map((p) => `[${num(p[0])}, ${num(p[1])}]`).join(", ") + "]";

/**
 * Write a shape as a GeoJSON Feature: stable key order, one ring or line per line, so it diffs well.
 * Rings are closed in the file, as GeoJSON wants.
 */
export function writeShapeFile(f: ShapeFile): string {
  const props: Record<string, unknown> = { ...f.props, format: SHAPE_FORMAT };
  if (f.space) props.space = f.space; else delete props.space;
  const keys = Object.keys(props).sort((a, b) => (a === "format" ? -1 : b === "format" ? 1 : a === "space" ? -1 : b === "space" ? 1 : a.localeCompare(b)));
  const propText = "{ " + keys.map((k) => `${JSON.stringify(k)}: ${JSON.stringify(props[k])}`).join(", ") + " }";
  let type: string, coords: string;
  const ind = "      ";
  if (f.shape.kind === "area") {
    const poly = (p: Poly, pad: string) => "[\n" + p.map((r) => pad + "  " + ptsText(closeRing(r))).join(",\n") + "\n" + pad + "]";
    if (f.shape.polys.length === 1) { type = "Polygon"; coords = poly(f.shape.polys[0], "    "); }
    else { type = "MultiPolygon"; coords = "[\n" + f.shape.polys.map((p) => ind + poly(p, ind).trimStart()).join(",\n") + "\n    ]"; }
  } else if (f.shape.lines.length === 1) { type = "LineString"; coords = ptsText(f.shape.lines[0]); }
  else { type = "MultiLineString"; coords = "[\n" + f.shape.lines.map((l) => ind + ptsText(l)).join(",\n") + "\n    ]"; }
  return `{\n  "type": "Feature",\n  "properties": ${propText},\n  "geometry": {\n    "type": "${type}",\n    "coordinates": ${coords}\n  }\n}\n`;
}

// ---------- measures ----------

export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lineLength = (l: Line) => { let s = 0; for (let i = 1; i < l.length; i++) s += dist(l[i - 1], l[i]); return s; };

/** Signed area of a ring (positive = clockwise on screen, since y points down). */
export function ringArea(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] * r[i][1] - r[i][0] * r[j][1]);
  return s / 2;
}
export const polyArea = (p: Poly) => Math.abs(ringArea(p[0])) - p.slice(1).reduce((s, h) => s + Math.abs(ringArea(h)), 0);
export const shapeArea = (s: Shape) => (s.kind === "area" ? s.polys.reduce((a, p) => a + polyArea(p), 0) : 0);
export const shapeLength = (s: Shape) => (s.kind === "line" ? s.lines.reduce((a, l) => a + lineLength(l), 0) : s.polys.reduce((a, p) => a + lineLength(closeRing(p[0])), 0));

export function bbox(s: Shape): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const pts = s.kind === "area" ? s.polys.flatMap((p) => p[0]) : s.lines.flat();
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

// ---------- containment ----------

function inRing(p: Pt, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export const inPoly = (p: Pt, poly: Poly) => inRing(p, poly[0]) && !poly.slice(1).some((h) => inRing(p, h));
export const inShape = (p: Pt, s: Shape) => s.kind === "area" && s.polys.some((poly) => inPoly(p, poly));

/** Distance from a point to a segment. */
export function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
export function distToLine(p: Pt, l: Line, closed = false): number {
  let d = Infinity;
  for (let i = 1; i < l.length; i++) d = Math.min(d, segDist(p, l[i - 1], l[i]));
  if (closed && l.length > 2) d = Math.min(d, segDist(p, l.at(-1)!, l[0]));
  return d;
}

/**
 * Where to put an area's label: the point inside the largest polygon farthest from its edges
 * (a coarse "pole of inaccessibility", good enough for labels).
 */
export function labelPoint(s: Shape): Pt | null {
  if (s.kind === "line") {
    const l = s.lines.reduce((a, b) => (lineLength(b) > lineLength(a) ? b : a));
    // halfway along the line
    let half = lineLength(l) / 2;
    for (let i = 1; i < l.length; i++) {
      const d = dist(l[i - 1], l[i]);
      if (half <= d) { const f = d ? half / d : 0; return [l[i - 1][0] + (l[i][0] - l[i - 1][0]) * f, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * f]; }
      half -= d;
    }
    return l[0];
  }
  if (!s.polys.length) return null;
  const poly = s.polys.reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a));
  const [x0, y0, x1, y1] = bbox({ kind: "area", polys: [poly] });
  // distance to the nearest edge; gives up (with some distance ≤ `floor`) once it can't beat `floor`
  const edge = (p: Pt, floor = -Infinity) => {
    let d = Infinity;
    for (const r of poly) {
      for (let i = 1; i < r.length; i++) { d = Math.min(d, segDist(p, r[i - 1], r[i])); if (d <= floor) return d; }
      if (r.length > 2) d = Math.min(d, segDist(p, r.at(-1)!, r[0]));
    }
    return d;
  };
  let best: Pt = [(x0 + x1) / 2, (y0 + y1) / 2], bestD = inPoly(best, poly) ? edge(best) : -1;
  let step = Math.max(x1 - x0, y1 - y0) / 16;
  let cx = best[0], cy = best[1], span = Math.max(x1 - x0, y1 - y0) / 2;
  for (let round = 0; round < 4 && step > 0; round++) {
    for (let x = cx - span; x <= cx + span; x += step) for (let y = cy - span; y <= cy + span; y += step) {
      const p: Pt = [x, y];
      if (!inPoly(p, poly)) continue;
      const d = edge(p, bestD);
      if (d > bestD) { bestD = d; best = p; }
    }
    cx = best[0]; cy = best[1]; span = step * 2; step /= 4;
  }
  return bestD >= 0 ? best : poly[0][0];
}

const labelPoints = new WeakMap<Shape, Pt | null>();
/**
 * `labelPoint`, remembered per shape object: for shapes that are never changed in place, such as those
 * from `vault.shapeAt` (an edited file gives a new object). The search is far too slow to repeat for
 * every shape on every frame while history plays.
 */
export function labelPointOf(s: Shape): Pt | null {
  let p = labelPoints.get(s);
  if (p === undefined) { p = labelPoint(s); labelPoints.set(s, p); }
  return p && [p[0], p[1]];
}

// ---------- editing helpers ----------

/** Douglas-Peucker simplification (keeps the ends). */
export function simplify(l: Line, tol: number): Line {
  if (l.length < 3 || tol <= 0) return l;
  const keep = new Uint8Array(l.length); keep[0] = keep[l.length - 1] = 1;
  const stack: [number, number][] = [[0, l.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { const d = segDist(l[i], l[a], l[b]); if (d > md) { md = d; mi = i; } }
    if (md > tol && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return l.filter((_, i) => keep[i]);
}

/** A seeded random number in [0, 1) for x, y (deterministic roughness and scatter). */
export function hash2(x: number, y: number, seed = 0): number {
  let h = (Math.imul(Math.round(x * 97) | 0, 374761393) + Math.imul(Math.round(y * 89) | 0, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** A polygon around a stroke: circles of `radius` along it, merged. */
export function strokeArea(stroke: Line, radius: number, sides = 14): MultiPoly {
  if (!stroke.length || radius <= 0) return [];
  const pts: Pt[] = [stroke[0]];
  // resample so circles overlap well
  for (let i = 1; i < stroke.length; i++) {
    const a = stroke[i - 1], b = stroke[i], d = dist(a, b), n = Math.ceil(d / (radius * 0.5));
    for (let k = 1; k <= n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const circle = (c: Pt): Poly => [Array.from({ length: sides }, (_, k) => { const t = (k / sides) * Math.PI * 2; return [c[0] + Math.cos(t) * radius, c[1] + Math.sin(t) * radius] as Pt; })];
  return union(pts.map((p) => [circle(p)]));
}

/** Push edges out and in with seeded noise: a natural coastline from a smooth brush shape. */
export function roughen(polys: MultiPoly, amount: number, spacing: number, seed = 1): MultiPoly {
  if (amount <= 0 || spacing <= 0) return polys;
  const ring = (r: Ring): Ring => {
    const out: Ring = [];
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], d = dist(a, b), n = Math.max(1, Math.round(d / spacing));
      const nx = d ? -(b[1] - a[1]) / d : 0, ny = d ? (b[0] - a[0]) / d : 0;
      for (let k = 0; k < n; k++) {
        const f = k / n, x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f;
        const j = k === 0 ? 0 : (hash2(x / spacing, y / spacing, seed) - 0.5) * 2 * amount;
        out.push([x + nx * j, y + ny * j]);
      }
    }
    return out;
  };
  return union([polys.map((p) => p.map(ring))]);
}

// ---------- boolean operations (polygon-clipping, closed rings) ----------

type PCPoly = [number, number][][];
const toPC = (mp: MultiPoly): PCPoly[] => mp.map((p) => p.map((r) => closeRing(r).map((q) => [q[0], q[1]] as [number, number])));
const fromPC = (mp: PCPoly[]): MultiPoly => mp.map((p) => p.map((r) => openRing(r as Ring))).filter((p) => p.length && p[0].length >= 3);

/**
 * Run a boolean operation; polygon-clipping can fail on nearly coincident points (float noise where
 * two shapes share an edge), so on failure the inputs are snapped to a fine grid and it tries again.
 */
function robust(inputs: MultiPoly[], op: (xs: PCPoly[][]) => PCPoly[]): MultiPoly {
  try { return fromPC(op(inputs.map(toPC))); }
  catch (e) {
    let ext = 0;
    for (const m of inputs) for (const p of m) for (const q of p[0]) ext = Math.max(ext, Math.abs(q[0]), Math.abs(q[1]));
    for (const rel of [1e-9, 1e-7, 1e-5]) {
      const step = 10 ** Math.floor(Math.log10(Math.max(ext, 1) * rel));
      const snap = (v: number) => Math.round(v / step) * step;
      const xs = inputs.map((m) => m.map((p) => p.map((r) => dedupeRing(r.map((q) => [snap(q[0]), snap(q[1])] as Pt))).filter((r) => r.length >= 3)).filter((p) => p.length));
      try { return fromPC(op(xs.map(toPC))); } catch { /* coarser */ }
    }
    throw e;
  }
}
const dedupeRing = (r: Ring): Ring => r.filter((q, i) => { const l = r[(i + r.length - 1) % r.length]; return i === 0 ? !(q[0] === r.at(-1)![0] && q[1] === r.at(-1)![1]) || r.length === 1 : !(q[0] === l[0] && q[1] === l[1]); });

export function union(parts: MultiPoly[]): MultiPoly {
  const xs = parts.filter((p) => p.length);
  if (!xs.length) return [];
  return robust(xs, (pc) => (pc.length === 1 ? polygonClipping.union(pc[0] as any) : polygonClipping.union(pc[0] as any, ...(pc.slice(1) as any))) as any);
}
export function difference(a: MultiPoly, b: MultiPoly): MultiPoly {
  if (!a.length) return [];
  if (!b.length) return a;
  return robust([a, b], (pc) => polygonClipping.difference(pc[0] as any, pc[1] as any) as any);
}
export function intersection(a: MultiPoly, b: MultiPoly): MultiPoly {
  if (!a.length || !b.length) return [];
  return robust([a, b], (pc) => polygonClipping.intersection(pc[0] as any, pc[1] as any) as any);
}

/** Nice round length for a scale bar: 1, 2 or 5 times a power of ten, at most `max`. */
export function niceLength(max: number): number {
  if (!(max > 0)) return 0;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  for (const m of [5, 2, 1]) if (m * p <= max) return m * p;
  return p;
}

/** "12.5 km", "340 m"; `units` from the space. */
export function formatLength(v: number, units = ""): string {
  const r = v >= 100 ? Math.round(v) : v >= 10 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100;
  return `${r.toLocaleString("en-US")}${units ? " " + units : ""}`;
}
export function formatArea(v: number, units = ""): string {
  return `${formatLength(v)}${units ? " " + units + "²" : ""}`;
}

// ---------- grids ----------

export type CellGrid = "square" | "hex-flat" | "hex-pointy";

/** The grid cell containing a point, as column and row (hexes in "odd-q" / "odd-r" offset coordinates). */
export function gridCell(kind: CellGrid, size: number, p: Pt): { col: number; row: number; center: Pt } {
  if (kind === "square") {
    const col = Math.floor(p[0] / size), row = Math.floor(p[1] / size);
    return { col, row, center: [(col + 0.5) * size, (row + 0.5) * size] };
  }
  // axial rounding; `size` is the distance between opposite sides (flat-to-flat)
  const r = size / Math.sqrt(3);   // hex radius (center to corner)
  let q: number, rr: number;
  if (kind === "hex-flat") { q = ((2 / 3) * p[0]) / r; rr = ((-1 / 3) * p[0] + (Math.sqrt(3) / 3) * p[1]) / r; }
  else { q = ((Math.sqrt(3) / 3) * p[0] - (1 / 3) * p[1]) / r; rr = ((2 / 3) * p[1]) / r; }
  let x = q, z = rr, y = -x - z;
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz; else if (dy > dz) ry = -rx - rz; else rz = -rx - ry;
  if (kind === "hex-flat") {
    const col = rx, row = rz + (rx - (rx & 1)) / 2;
    return { col, row, center: [r * 1.5 * rx, r * Math.sqrt(3) * (rz + rx / 2)] };
  }
  const col = rx + (rz - (rz & 1)) / 2, row = rz;
  return { col, row, center: [r * Math.sqrt(3) * (rx + rz / 2), r * 1.5 * rz] };
}

/** "0412" style label for a cell, as hex crawls write them. */
export const cellLabel = (c: { col: number; row: number }) => `${String(c.col).padStart(2, "0")}${String(c.row).padStart(2, "0")}`;

/** Buffers built from circles get slow on long outlines; above this many circles, sample instead. */
const MAX_CIRCLES = 1500;
export function bufferLines(lines: Line[], r: number, sides?: number): MultiPoly | null {
  if (r <= 0) return [];
  let n = 0;
  for (const l of lines) { n += 1; for (let i = 1; i < l.length; i++) n += Math.ceil(Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]) / (r * 0.5)); }
  if (n > MAX_CIRCLES) return null;
  const parts = lines.map((l) => strokeArea(l, r, sides)).filter((p) => p.length);
  return parts.length ? union(parts) : [];
}
/** The shape grown by r: areas keep their inside; lines and points become corridors and circles. */
export function bufferShape(s: Shape, r: number, sides?: number): MultiPoly | null {
  if (s.kind === "line") return bufferLines(s.lines, r, sides);
  const rings = s.polys.flatMap((p) => p.map((ring) => [...ring, ring[0]]));
  const edge = bufferLines(rings, r, sides);
  return edge === null ? null : union([s.polys, edge]);
}

/** Metres in a unit of length. */
export const METRES: Record<string, number> = { m: 1, km: 1000, mi: 1609.344, miles: 1609.344, ft: 0.3048, league: 4828, leagues: 4828 };
