/**
 * Map art (§7.9): how a map looks, stored in a `*.art.json` sidecar owned by the map note.
 * Features (cities, borders) stay in notes; art is coastlines, terrain, rivers, roads, symbols,
 * decorative labels, and the background or reference images placed in the map's space.
 */
import { difference, dist, distToLine, inPoly, inShape, union, type Line, type MultiPoly, type Pt } from "./geometry.ts";

export const ART_FORMAT = 1;

import type { Box } from "./world.ts";

export interface ArtImage {
  id: string;
  /** Link or path to an image in the vault. */
  src: string;
  /** Corners in space units (top-left, bottom-right). */
  bounds: Box;
  opacity: number;
  /** background: always shown; reference: only while editing, never exported or shown to players. */
  role: "background" | "reference";
  hidden?: boolean;
}

export type ArtItem =
  | { kind: "area"; terrain?: string; polys: MultiPoly }
  | { kind: "river"; line: Line; width: [number, number] }
  | { kind: "road"; line: Line; style: RoadStyle }
  | { kind: "stamp"; at: Pt; symbol: string; size: number }
  | { kind: "label"; at: Pt; text: string; size: number; angle?: number; color?: string };

export type RoadStyle = "road" | "trail" | "sea-lane";
export type LayerKind = "land" | "terrain" | "rivers" | "roads" | "stamps" | "labels";

export interface ArtLayer {
  id: string;
  name: string;
  kind: LayerKind;
  visible: boolean;
  locked: boolean;
  /** GM-only: never shown to players or exported for them. */
  gm?: boolean;
  opacity: number;
  items: ArtItem[];
}

export interface ArtStyle {
  water: string;
  land: string;
  coast: string;
  /** Wave lines along coasts. */
  shoreline: boolean;
}

export interface ArtDoc {
  format: number;
  space?: string;
  style: ArtStyle;
  images: ArtImage[];
  layers: ArtLayer[];
}

export const TERRAINS = ["forest", "hills", "desert", "swamp", "tundra", "farmland"] as const;
export const STAMPS = ["mountain", "peak", "hill", "tree", "pine", "palm", "ruin", "tower", "village", "cave", "volcano"] as const;
export const DEFAULT_STYLE: ArtStyle = { water: "#24486b", land: "#c9b98f", coast: "#3d3526", shoreline: true };

const LAYER_DEFAULTS: [LayerKind, string][] = [["land", "Land"], ["terrain", "Terrain"], ["rivers", "Rivers"], ["roads", "Roads"], ["stamps", "Symbols"], ["labels", "Labels"]];

export function newArt(space?: string): ArtDoc {
  return { format: ART_FORMAT, space, style: { ...DEFAULT_STYLE }, images: [], layers: LAYER_DEFAULTS.map(([kind, name]) => ({ id: kind, name, kind, visible: true, locked: false, opacity: 1, items: [] })) };
}

// ---------- reading and writing ----------

const isPt = (p: unknown): p is Pt => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "number" && isFinite(x));
const pts = (v: unknown): Pt[] => (Array.isArray(v) ? v.filter(isPt).map((p) => [p[0], p[1]] as Pt) : []);
const polys = (v: unknown): MultiPoly => (Array.isArray(v) ? v.map((p) => (Array.isArray(p) ? p.map(pts).filter((r) => r.length >= 3) : [])).filter((p) => p.length) : []);
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const nr = (v: unknown, d: number) => (typeof v === "number" && isFinite(v) ? v : d);
const box = (v: unknown): Box | undefined => (Array.isArray(v) && v.length === 2 && isPt(v[0]) && isPt(v[1]) ? [[v[0][0], v[0][1]], [v[1][0], v[1][1]]] : undefined);

function readItem(o: any): ArtItem | null {
  if (!o || typeof o !== "object") return null;
  switch (o.kind) {
    case "area": { const p = polys(o.polys); return p.length ? { kind: "area", terrain: typeof o.terrain === "string" ? o.terrain : undefined, polys: p } : null; }
    case "river": { const l = pts(o.line); return l.length >= 2 ? { kind: "river", line: l, width: Array.isArray(o.width) && o.width.length === 2 ? [nr(o.width[0], 1), nr(o.width[1], 3)] : [1, 3] } : null; }
    case "road": { const l = pts(o.line); return l.length >= 2 ? { kind: "road", line: l, style: (["road", "trail", "sea-lane"].includes(o.style) ? o.style : "road") as RoadStyle } : null; }
    case "stamp": return isPt(o.at) ? { kind: "stamp", at: [o.at[0], o.at[1]], symbol: str(o.symbol, "mountain"), size: nr(o.size, 10) } : null;
    case "label": return isPt(o.at) && typeof o.text === "string" ? { kind: "label", at: [o.at[0], o.at[1]], text: o.text, size: nr(o.size, 14), angle: typeof o.angle === "number" ? o.angle : undefined, color: typeof o.color === "string" ? o.color : undefined } : null;
  }
  return null;
}

export function parseArt(text: string): { doc?: ArtDoc; errors: string[] } {
  let raw: any;
  try { raw = JSON.parse(text); } catch (e) { return { errors: ["isn't valid JSON: " + (e as Error).message] }; }
  if (!raw || typeof raw !== "object") return { errors: ["is empty"] };
  const errors: string[] = [];
  if (typeof raw.format === "number" && raw.format > ART_FORMAT) errors.push(`was written by a newer Worldbuilder (format ${raw.format}); some parts may not show`);
  const doc = newArt(typeof raw.space === "string" ? raw.space : undefined);
  doc.format = ART_FORMAT;
  if (raw.style && typeof raw.style === "object") doc.style = { water: str(raw.style.water, DEFAULT_STYLE.water), land: str(raw.style.land, DEFAULT_STYLE.land), coast: str(raw.style.coast, DEFAULT_STYLE.coast), shoreline: raw.style.shoreline !== false };
  doc.images = (Array.isArray(raw.images) ? raw.images : []).map((im: any, k: number): ArtImage | null => {
    const b = box(im?.bounds);
    if (!b || typeof im.src !== "string") { errors.push(`image ${k + 1} needs src and bounds`); return null; }
    return { id: str(im.id, "img" + (k + 1)), src: im.src, bounds: b, opacity: Math.max(0, Math.min(1, nr(im.opacity, 1))), role: im.role === "reference" ? "reference" : "background", hidden: im.hidden === true || undefined };
  }).filter((x: ArtImage | null): x is ArtImage => !!x);
  if (Array.isArray(raw.layers)) {
    doc.layers = raw.layers.map((l: any, k: number): ArtLayer => ({
      id: str(l?.id, "layer" + (k + 1)), name: str(l?.name, "Layer " + (k + 1)),
      kind: (["land", "terrain", "rivers", "roads", "stamps", "labels"].includes(l?.kind) ? l.kind : "stamps") as LayerKind,
      visible: l?.visible !== false, locked: l?.locked === true, ...(l?.gm === true ? { gm: true } : {}), opacity: Math.max(0, Math.min(1, nr(l?.opacity, 1))),
      items: (Array.isArray(l?.items) ? l.items : []).map(readItem).filter((x: ArtItem | null): x is ArtItem => !!x),
    }));
  }
  return { doc, errors };
}

const R = (v: number) => (Number.isInteger(v) ? v : Math.round(v * 100) / 100);
const roundPts = (l: Pt[]) => l.map((p) => [R(p[0]), R(p[1])] as Pt);
const roundItem = (it: ArtItem): ArtItem => {
  switch (it.kind) {
    case "area": return { ...it, polys: it.polys.map((p) => p.map(roundPts)) };
    case "river": case "road": return { ...it, line: roundPts(it.line) };
    default: return { ...it, at: [R(it.at[0]), R(it.at[1])] };
  }
};

/** Pretty-printed with a stable key order: one image or item per line, so the file diffs well. */
export function writeArt(d: ArtDoc): string {
  const j = (v: unknown) => JSON.stringify(v);
  const lines: string[] = ["{", `  "format": ${ART_FORMAT},`];
  if (d.space) lines.push(`  "space": ${j(d.space)},`);
  lines.push(`  "style": ${j({ water: d.style.water, land: d.style.land, coast: d.style.coast, shoreline: d.style.shoreline })},`);
  lines.push(`  "images": [${d.images.length ? "\n" + d.images.map((im) => "    " + j({ id: im.id, src: im.src, role: im.role, opacity: R(im.opacity), bounds: im.bounds.map((p) => p.map(R)), ...(im.hidden ? { hidden: true } : {}) })).join(",\n") + "\n  " : ""}],`);
  lines.push(`  "layers": [`);
  d.layers.forEach((l, k) => {
    const head = j({ id: l.id, name: l.name, kind: l.kind, visible: l.visible, locked: l.locked, ...(l.gm ? { gm: true } : {}), opacity: R(l.opacity) }).slice(0, -1);
    const items = l.items.map((it) => "        " + j(roundItem(it))).join(",\n");
    lines.push(`    ${head}, "items": [${items ? "\n" + items + "\n      " : ""}]}${k < d.layers.length - 1 ? "," : ""}`);
  });
  lines.push("  ]", "}");
  return lines.join("\n") + "\n";
}

// ---------- editing (pure: each returns a new document) ----------

const mapLayer = (d: ArtDoc, id: string, f: (l: ArtLayer) => ArtLayer): ArtDoc => ({ ...d, layers: d.layers.map((l) => (l.id === id ? f(l) : l)) });

/**
 * Paint or erase an area. Land: one merged area. Terrain: one area per terrain kind, and painting
 * one terrain removes the others underneath, so they never overlap.
 */
export function paintArea(d: ArtDoc, layerId: string, area: MultiPoly, mode: "add" | "erase", terrain?: string): ArtDoc {
  return mapLayer(d, layerId, (l) => {
    const areas = l.items.filter((i): i is Extract<ArtItem, { kind: "area" }> => i.kind === "area");
    const rest = l.items.filter((i) => i.kind !== "area");
    let next: Extract<ArtItem, { kind: "area" }>[];
    if (l.kind === "terrain" && mode === "add") {
      const kind = terrain ?? "forest";
      const mine = areas.find((a) => a.terrain === kind);
      next = areas.filter((a) => a !== mine).map((a) => ({ ...a, polys: difference(a.polys, area) }));
      next.push({ kind: "area", terrain: kind, polys: union([mine?.polys ?? [], area]) });
    } else if (mode === "add") {
      next = [{ kind: "area", polys: union([...areas.map((a) => a.polys), area]) }];
    } else {
      next = areas.map((a) => ({ ...a, polys: difference(a.polys, area) }));
    }
    return { ...l, items: [...next.filter((a) => a.polys.length), ...rest] };
  });
}

export function addItem(d: ArtDoc, layerId: string, item: ArtItem): ArtDoc {
  return mapLayer(d, layerId, (l) => ({ ...l, items: [...l.items, item] }));
}

export function removeItem(d: ArtDoc, layerId: string, index: number): ArtDoc {
  return mapLayer(d, layerId, (l) => ({ ...l, items: l.items.filter((_, k) => k !== index) }));
}

export function replaceItem(d: ArtDoc, layerId: string, index: number, item: ArtItem): ArtDoc {
  return mapLayer(d, layerId, (l) => ({ ...l, items: l.items.map((x, k) => (k === index ? item : x)) }));
}

export function updateLayer(d: ArtDoc, layerId: string, patch: Partial<Omit<ArtLayer, "id" | "items">>): ArtDoc {
  return mapLayer(d, layerId, (l) => ({ ...l, ...patch }));
}

export function moveLayer(d: ArtDoc, layerId: string, dir: -1 | 1): ArtDoc {
  const i = d.layers.findIndex((l) => l.id === layerId), j = i + dir;
  if (i < 0 || j < 0 || j >= d.layers.length) return d;
  const layers = [...d.layers];
  [layers[i], layers[j]] = [layers[j], layers[i]];
  return { ...d, layers };
}

/** Does a point item or line come within `r` of a point? */
export function itemNear(it: ArtItem, p: Pt, r: number): boolean {
  switch (it.kind) {
    case "area": return inShape(p, { kind: "area", polys: it.polys });
    case "river": case "road": return distToLine(p, it.line) <= r + (it.kind === "river" ? it.width[1] / 2 : 0);
    case "stamp": return dist(p, it.at) <= Math.max(r, it.size / 2);
    case "label": return Math.abs(p[0] - it.at[0]) <= (it.size * it.text.length) * 0.3 + r && Math.abs(p[1] - it.at[1]) <= it.size * 0.6 + r;
  }
}

/** The topmost unlocked, visible item under a point (not areas), for selection. */
export function hitItem(d: ArtDoc, p: Pt, r: number, areas = false): { layerId: string; index: number } | null {
  for (let li = d.layers.length - 1; li >= 0; li--) {
    const l = d.layers[li];
    if (!l.visible || l.locked) continue;
    for (let k = l.items.length - 1; k >= 0; k--) if (l.items[k].kind !== "area" && itemNear(l.items[k], p, r)) return { layerId: l.id, index: k };
  }
  if (!areas) return null;
  for (let li = d.layers.length - 1; li >= 0; li--) { // then the topmost area under the point
    const l = d.layers[li];
    if (!l.visible || l.locked) continue;
    for (let k = l.items.length - 1; k >= 0; k--) { const it = l.items[k]; if (it.kind === "area" && it.polys.some((poly) => inPoly(p, poly))) return { layerId: l.id, index: k }; }
  }
  return null;
}

/**
 * The art layer under a point, for moving a whole layer: the topmost visible layer with a symbol,
 * label, river or road near the point, else the topmost with an area containing it. Locked layers
 * are returned too, so the caller can say why it won't move.
 */
export function layerAt(d: ArtDoc, p: Pt, r: number): ArtLayer | null {
  for (let li = d.layers.length - 1; li >= 0; li--) {
    const l = d.layers[li];
    if (l.visible && l.items.some((it) => it.kind !== "area" && itemNear(it, p, r))) return l;
  }
  for (let li = d.layers.length - 1; li >= 0; li--) {
    const l = d.layers[li];
    if (l.visible && l.items.some((it) => it.kind === "area" && it.polys.some((poly) => inPoly(p, poly)))) return l;
  }
  return null;
}

/** Move everything in one layer by (dx, dy): areas, lines, symbols and labels. */
export function translateLayer(d: ArtDoc, layerId: string, dx: number, dy: number): ArtDoc {
  const mv = (q: Pt): Pt => [q[0] + dx, q[1] + dy];
  return mapLayer(d, layerId, (l) => ({
    ...l,
    items: l.items.map((it): ArtItem => {
      switch (it.kind) {
        case "area": return { ...it, polys: it.polys.map((poly) => poly.map((ring) => ring.map(mv))) };
        case "river": case "road": return { ...it, line: it.line.map(mv) };
        case "stamp": case "label": return { ...it, at: mv(it.at) };
      }
    }),
  }));
}

/** Eraser: cut areas and remove lines, symbols and labels touched by the brush. */
export function eraseAt(d: ArtDoc, area: MultiPoly, stroke: Line, radius: number, layerId?: string): ArtDoc {
  return {
    ...d,
    layers: d.layers.map((l) => {
      if ((layerId && l.id !== layerId) || l.locked || !l.visible) return l;
      const items: ArtItem[] = [];
      for (const it of l.items) {
        if (it.kind === "area") { const polys = difference(it.polys, area); if (polys.length) items.push({ ...it, polys }); continue; }
        if (stroke.some((p) => itemNear(it, p, radius))) continue;
        items.push(it);
      }
      return { ...l, items };
    }),
  };
}

/** Symbols scattered along a stroke, about `spacing` apart, with seeded jitter. */
export function scatter(stroke: Line, spacing: number, symbol: string, size: number, jitter = 0.35): ArtItem[] {
  const out: ArtItem[] = [];
  if (!stroke.length) return out;
  let carry = 0, k = 0;
  out.push({ kind: "stamp", at: stroke[0], symbol, size });
  for (let i = 1; i < stroke.length; i++) {
    const a = stroke[i - 1], b = stroke[i], d = dist(a, b);
    let t = spacing - carry;
    while (t <= d) {
      const f = t / d, h = Math.sin(++k * 12.9898) * 43758.5453, r1 = h - Math.floor(h), r2 = (h * 7.1) - Math.floor(h * 7.1);
      out.push({ kind: "stamp", at: [a[0] + (b[0] - a[0]) * f + (r1 - 0.5) * spacing * jitter * 2, a[1] + (b[1] - a[1]) * f + (r2 - 0.5) * spacing * jitter * 2], symbol, size: size * (0.85 + r1 * 0.3) });
      t += spacing;
    }
    carry = d - (t - spacing);
  }
  return out;
}

/** Image placed to fit a box, keeping its aspect ratio (w/h in pixels). */
export function fitImage(view: Box, w: number, h: number): Box {
  const [[x0, y0], [x1, y1]] = view;
  const vw = x1 - x0, vh = y1 - y0, s = Math.min(vw / w, vh / h) * 0.9;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return [[cx - (w * s) / 2, cy - (h * s) / 2], [cx + (w * s) / 2, cy + (h * s) / 2]];
}

/**
 * Calibration from two pairs: image points a, b (in current space coords) should be at A, B.
 * Returns new bounds (uniform scale and shift; no rotation).
 */
export function calibrate(bounds: Box, a: Pt, b: Pt, A: Pt, B: Pt): Box | null {
  const d = dist(a, b), D = dist(A, B);
  if (d <= 0 || D <= 0) return null;
  const s = D / d;
  // scale about a, then move a to A (using the midpoint makes two-point matches less lopsided)
  const ma: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], MA: Pt = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  const f = (p: [number, number]): [number, number] => [MA[0] + (p[0] - ma[0]) * s, MA[1] + (p[1] - ma[1]) * s];
  return [f(bounds[0]), f(bounds[1])];
}

/** Scale image bounds so that the distance between two of its points becomes `distance` units. */
export function calibrateDistance(bounds: Box, a: Pt, b: Pt, distance: number): Box | null {
  const d = dist(a, b);
  if (d <= 0 || !(distance > 0)) return null;
  const s = distance / d;
  const f = (p: [number, number]): [number, number] => [a[0] + (p[0] - a[0]) * s, a[1] + (p[1] - a[1]) * s];
  return [f(bounds[0]), f(bounds[1])];
}
