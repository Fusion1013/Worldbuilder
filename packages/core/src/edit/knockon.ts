/**
 * Live environment feedback (MAP-EDITOR.md §8.7): what an edit of zones changes elsewhere. Take a
 * snapshot before the edit and another after it; the difference is the toast ("Emberwood −320 km²:
 * Emberleaf range −12 %, 1 place moved from jungle to grassland").
 */
import { difference, inShape, union, type MultiPoly, type Pt } from "../geometry.ts";
import { providedKeys, resolveLocality, zoneKind } from "../locality.ts";
import type { Cursor } from "../time.ts";
import { PLANAR_BLEED, PLANAR_STRENGTH, bleedAt } from "../planes/bleed.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { distributionNotes, rangeOf } from "../where.ts";

export interface EnvSnapshot {
  /** Range area of each distribution in the space. */
  ranges: Map<VaultPath, number>;
  /** For places in the area of interest: the value of each watched attribute there. */
  places: Map<VaultPath, Map<string, string>>;
  /** Area of each edited feature. */
  areas: Map<VaultPath, number>;
}

/** Do edits of these notes change where things live? (They are zones, or provide attributes.) */
export function affectsEnvironment(vault: Vault, paths: Iterable<VaultPath>, t: Cursor): boolean {
  for (const p of paths) {
    const n = vault.get(p);
    if (n && (zoneKind(vault, n, t) || providedKeys(vault, n).length || bleedAt(vault, n, t))) return true;
  }
  return false;
}

/** The attributes edits of these notes can change at a point (biome, climate, surface...). */
export function watchedAttrs(vault: Vault, paths: Iterable<VaultPath>): string[] {
  const out = new Set<string>();
  for (const p of paths) { const n = vault.get(p); if (!n) continue; for (const k of providedKeys(vault, n)) out.add(k.attr); if (bleedAt(vault, n, null)) out.add(PLANAR_BLEED).add(PLANAR_STRENGTH); }
  return [...out];
}

const valueText = (v: unknown) => (Array.isArray(v) ? v.join(", ") : v === undefined || v === null ? "" : String(v));

/**
 * A snapshot of ranges and of places inside `area` (the ground the edit touches). `ranges` limits
 * which distributions are measured (default: all).
 */
export function envSnapshot(vault: Vault, space: string, t: Cursor, o: { area: MultiPoly; attrs: string[]; edited: VaultPath[]; ranges?: VaultPath[] }): EnvSnapshot {
  const ranges = new Map<VaultPath, number>();
  for (const n of distributionNotes(vault)) {
    if (o.ranges && !o.ranges.includes(n.path)) continue;
    try { ranges.set(n.path, rangeOf(vault, n.path, space, t).area); } catch { /* a query that can't run here */ }
  }
  const places = new Map<VaultPath, Map<string, string>>();
  if (o.area.length && o.attrs.length) {
    const shape = { kind: "area" as const, polys: o.area };
    for (const { n, place } of vault.placedAt(space, t)) {
      const p: Pt = [place.x, place.y];
      if (!inShape(p, shape)) continue;
      const l = resolveLocality(vault, space, p, t);
      const vals = new Map<string, string>();
      for (const a of o.attrs) vals.set(a, a === "surface" ? l.surface?.value ?? "" : valueText(l.attrs.get(a)?.value));
      places.set(n.path, vals);
    }
  }
  const areas = new Map<VaultPath, number>();
  for (const p of o.edited) {
    const n = vault.get(p);
    const s = n ? vault.shapeAt(n, t) : undefined;
    areas.set(p, s && s.shape.kind === "area" && s.space === space ? areaOfPolys(s.shape.polys) : 0);
  }
  return { ranges, places, areas };
}

export interface KnockOn {
  /** "Emberwood −320 km²" */
  features: { path: VaultPath; before: number; after: number }[];
  ranges: { path: VaultPath; before: number; after: number }[];
  /** Places where a watched attribute changed. */
  places: { path: VaultPath; attr: string; before: string; after: string }[];
}

/** What changed between two snapshots. Range changes under `minShare` of the range are left out. */
export function knockOn(before: EnvSnapshot, after: EnvSnapshot, minShare = 0.001): KnockOn {
  const features = [...before.areas].map(([path, b]) => ({ path, before: b, after: after.areas.get(path) ?? 0 })).filter((f) => Math.abs(f.after - f.before) > 1e-9);
  const ranges: KnockOn["ranges"] = [];
  for (const [path, b] of before.ranges) {
    const a = after.ranges.get(path);
    if (a === undefined) continue;
    if (Math.abs(a - b) > Math.max(b, a) * minShare && Math.abs(a - b) > 1e-9) ranges.push({ path, before: b, after: a });
  }
  ranges.sort((x, y) => Math.abs(y.after - y.before) / Math.max(y.before, 1e-9) - Math.abs(x.after - x.before) / Math.max(x.before, 1e-9));
  const places: KnockOn["places"] = [];
  for (const [path, vals] of before.places) {
    const nv = after.places.get(path);
    if (!nv) continue;
    for (const [attr, b] of vals) { const a = nv.get(attr) ?? ""; if (a !== b) places.push({ path, attr, before: b, after: a }); }
  }
  return { features, ranges, places };
}

/** The ground an edit touches: what each feature gains or loses. */
export function changedGround(pairs: { before: MultiPoly; after: MultiPoly }[]): MultiPoly {
  const parts: MultiPoly[] = [];
  for (const { before, after } of pairs) parts.push(difference(before, after), difference(after, before));
  return union(parts.filter((p) => p.length));
}

/** "+12 %", "−8 %", "new", "gone". */
export function shareText(before: number, after: number): string {
  if (before <= 0) return after > 0 ? "new" : "";
  if (after <= 0) return "gone";
  const pct = ((after - before) / before) * 100;
  const r = Math.abs(pct) < 1 ? Math.round(pct * 10) / 10 : Math.round(pct);
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${Math.abs(r)} %`;
}

function areaOfPolys(m: MultiPoly): number {
  let s = 0;
  for (const p of m) p.forEach((r, k) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; s += (k ? -1 : 1) * Math.abs(a / 2); });
  return s;
}
