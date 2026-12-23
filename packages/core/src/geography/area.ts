/** What an area is made of (GEOGRAPHY.md §9.3): for a lasso on the map, and for notes with a border. */
import { inShape, labelPoint, shapeArea, strokeArea, type MultiPoly, type Pt } from "../geometry.ts";
import { resolveLocality, zoneIndex, type AttrValue, type LocalityOptions } from "../locality.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { abundanceRank, matchHere } from "../where.ts";
import type { Box } from "../world.ts";
import { gridFor, gridPoint } from "./thematic.ts";

export interface AttrShare { value: string; share: number }
export interface AreaStats {
  area: number;
  /** Length of landmass shoreline inside. */
  coast: number;
  land: number; water: number;
  /** Named values by the share of the area they cover, largest first; shares of several-valued attributes can add up to more than 1. */
  values: Map<string, AttrShare[]>;
  numbers: Map<string, { min: number; max: number; mean: number; share: number }>;
  /** The share of the area where nothing says, for each attribute with some value here. */
  unknown: Map<string, number>;
  /** Placed notes inside. */
  notes: VaultPath[];
  /** What is found here, and in how much of the area. */
  life: { note: VaultPath; share: number; abundance: string }[];
  /** How many points it was read off. */
  points: number;
  secret: Set<string>;
}

const boxOf = (polys: MultiPoly): Box | undefined => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p[0] ?? []) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return x1 > x0 && y1 > y0 ? [[x0, y0], [x1, y1]] : undefined;
};

export function areaStats(vault: Vault, space: string, t: Cursor, polys: MultiPoly, o: { points?: number; life?: boolean; opts?: LocalityOptions } = {}): AreaStats {
  const area = shapeArea({ kind: "area", polys }), out: AreaStats = { area, coast: 0, land: 0, water: 0, values: new Map(), numbers: new Map(), unknown: new Map(), notes: [], life: [], points: 0, secret: new Set() };
  const box = boxOf(polys);
  if (!box || !(area > 0)) return out;
  const within = (p: Pt) => inShape(p, { kind: "area", polys });
  const boxArea = (box[1][0] - box[0][0]) * (box[1][1] - box[0][1]), g = gridFor(box, Math.min(6000, ((o.points ?? 600) * boxArea) / area));
  let pts = Array.from({ length: g.w * g.h }, (_, i) => gridPoint(g, i)).filter(within);
  if (!pts.length) pts = [polys[0][0][0]];
  out.points = pts.length;
  const named = new Map<string, Map<string, number>>(), nums = new Map<string, number[]>(), life = new Map<VaultPath, { n: number; abundance: string }>();
  let land = 0, water = 0;
  for (const p of pts) {
    const l = resolveLocality(vault, space, p, t, 0, o.opts);
    if (l.surface?.value === "land") land++; else if (l.surface?.value === "water") water++;
    for (const [a, v] of l.attrs) {
      if (v.secret) out.secret.add(a);
      if (typeof v.value === "number") { if (!nums.has(a)) nums.set(a, []); nums.get(a)!.push(v.value); continue; }
      if (!named.has(a)) named.set(a, new Map());
      const m = named.get(a)!;
      for (const x of Array.isArray(v.value) ? v.value : [v.value]) m.set(x, (m.get(x) ?? 0) + 1);
      m.set("", (m.get("") ?? 0) + 1);   // how many points have any
    }
    if (o.life !== false) for (const m of matchHere(vault, l)) {
      const e = life.get(m.note);
      if (!e) life.set(m.note, { n: 1, abundance: m.abundance });
      else { e.n++; if (abundanceRank(vault, m.abundance) < abundanceRank(vault, e.abundance)) e.abundance = m.abundance; }
    }
  }
  const N = pts.length;
  out.land = land / N; out.water = water / N;
  for (const [a, m] of named) { out.unknown.set(a, 1 - m.get("")! / N); m.delete(""); out.values.set(a, [...m].map(([value, n]) => ({ value, share: n / N })).sort((x, y) => y.share - x.share || x.value.localeCompare(y.value))); }
  for (const [a, xs] of nums) { out.unknown.set(a, 1 - xs.length / N); out.numbers.set(a, { min: Math.min(...xs), max: Math.max(...xs), mean: xs.reduce((s, x) => s + x, 0) / xs.length, share: xs.length / N }); }
  out.life = [...life].map(([note, e]) => ({ note, share: e.n / N, abundance: e.abundance })).sort((a, b) => b.share - a.share || vault.get(a.note)!.title.localeCompare(vault.get(b.note)!.title));
  out.notes = vault.placedAt(space, t).filter(({ place }) => within([place.x, place.y])).map(({ n }) => n.path);
  // the shoreline in short steps, counting those inside
  const step = Math.max(box[1][0] - box[0][0], box[1][1] - box[0][1]) / 200;
  for (const poly of zoneIndex(vault, space, t).land ?? []) for (const ring of poly) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!d || Math.max(a[0], b[0]) < box[0][0] || Math.min(a[0], b[0]) > box[1][0] || Math.max(a[1], b[1]) < box[0][1] || Math.min(a[1], b[1]) > box[1][1]) continue;
    const n = Math.min(400, Math.ceil(d / step));
    for (let k = 0; k < n; k++) { const f = (k + 0.5) / n; if (within([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f])) out.coast += d / n; }
  }
  return out;
}

/** Totals of a number the notes inside have, such as population. */
export function totalOf(vault: Vault, notes: VaultPath[], key: string, t: Cursor): { sum: number; count: number } {
  let sum = 0, count = 0;
  for (const p of notes) { const n = vault.get(p), v = n && vault.time.valueAt(n, key, t); if (typeof v === "number") { sum += v; count++; } }
  return { sum, count };
}

/** How far around a note of this type to look (`around` in environment.yaml), going up through the types it extends. */
export function aroundRadius(vault: Vault, type: string): number {
  const a = vault.environment.around;
  if (a[type] !== undefined) return a[type];
  const up = Object.keys(a).filter((k) => vault.schemas.isA(type, k)).sort((x, y) => (vault.schemas.isA(x, y) ? -1 : 1))[0];
  return up !== undefined ? a[up] : a.default ?? 0;
}
export const circleArea = (at: Pt, r: number): MultiPoly => strokeArea([at], r, 48);

/** An attribute where a note is: at its place, or in the middle of its area. For table columns and `wb.here`. */
export function noteHere(vault: Vault, n: NoteRecord | undefined, attr: string, t: Cursor): AttrValue | undefined {
  if (!n || !vault.environment.attributes.has(attr) || vault.schemas.isA(n.type, "map")) return undefined;
  const p = vault.time.placeAt(n, t), s = p ? undefined : vault.shapeAt(n, t), at: Pt | null = p ? [p.x, p.y] : s ? labelPoint(s.shape) : null;
  return at ? resolveLocality(vault, p?.space ?? s?.space ?? vault.defaultSpace, at, t).attrs.get(attr) : undefined;
}
