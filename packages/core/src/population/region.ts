/**
 * Regions and settlement systems (POPULATION.md §9): what a region's land can feed, how its
 * settlements and their farmers add up against that, whether their sizes follow the rank-size rule,
 * whether market towns sit a day's round trip apart, and gravity migration between them.
 */
import { inShape, shapeArea, type Pt } from "../geometry.ts";
import { resolveLocality } from "../locality.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { capacityOf, haPerSquareUnit, landNeeded, noteInputs, populationKind, resolveCoefficients, round, type PopulationOverrides, type PopulationResult } from "./model.ts";
import { cellLand, unitsPerKm } from "./rings.ts";
import { servicesFor } from "./services.ts";
import { eventsFor } from "./simulate.ts";

export interface RegionSettlement {
  path: VaultPath;
  title: string;
  x: number;
  y: number;
  population: number;
  /** The farmers who feed it, outside its own count (0 for villages, which farm themselves). */
  rural: number;
  /** The settlement and its farmers. */
  fed: number;
  /** What its own land within capacity-km can feed. */
  K: number;
  market: boolean;
  rank: number;
  /** The rank-size rule's population for its rank (the largest ÷ rank). */
  expected: number;
  /** "big" or "small" against the rule, beyond the tolerance. */
  flag?: "big" | "small";
  /** Attractiveness for migration: room to grow, work, safety, the note's attract. */
  attract: number;
  attractWhy: string[];
  nearestMarketKm?: number;
  secret: boolean;
}
export interface MigrationFlow { from: VaultPath; to: VaultPath; people: number; why: string }
export interface SpacingIssue { kind: "gap" | "overlap"; a: VaultPath; b: VaultPath; km: number; mid: Pt }

export interface RegionReport {
  region: VaultPath;
  title: string;
  space?: string;
  t: number;
  areaHa: number;
  /** Share of the region that is land, and how usable that land is for fields (against open land). */
  landShare: number;
  usableShare: number;
  usableHa: number;
  /** What the usable land can feed (towns and farmers), and the explanation. */
  capacity: number;
  capacityResult?: PopulationResult;
  settlements: RegionSettlement[];
  towns: number;
  rural: number;
  fed: number;
  /** fed ÷ capacity. */
  use: number;
  primate: boolean;
  spacing: SpacingIssue[];
  migration: MigrationFlow[];
  hints: string[];
  ms: number;
}

const nameOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().replace(/^\[\[|\]\]$/g, "").replace(/\|.*$/, "") : undefined);

/** The settlements of a region at t: those whose region is it, or that lie inside its border. */
export function regionSettlements(vault: Vault, region: NoteRecord, t: Cursor): NoteRecord[] {
  const out: NoteRecord[] = [];
  for (const n of vault.notes.values()) {
    if (populationKind(vault, n) !== "settlement") continue;
    if (t !== null && !vault.time.exists(n, t)) continue;
    const named = nameOf(vault.time.valueAt(n, "region", t));
    const linked = named ? vault.resolveLoose(named) === region.path : false;
    if (linked || (!named && vault.within(n, region.path, t))) out.push(n);
  }
  return out;
}

const landCache = new WeakMap<Vault, { version: number; key: string; v: { land: number; usable: number } }[]>();

/** Sample the region's shape: the share that is land, and the fields' usability there (terrain and biome). */
function usableLand(vault: Vault, region: NoteRecord, space: string, shape: { kind: "area"; polys: Pt[][][] }, t: number): { land: number; usable: number } {
  const key = `${region.path}|${Math.floor(t / vault.calendars.default.meanYear / 10)}`;
  const hit = landCache.get(vault)?.find((c) => c.version === vault.version && c.key === key);
  if (hit) return hit.v;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of shape.polys) for (const ring of poly) for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const n = 36, open = cellLand(vault, vault.population.map).arable || 0.85;
  let inside = 0, land = 0, usable = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const p: Pt = [x0 + ((i + 0.5) / n) * (x1 - x0), y0 + ((j + 0.5) / n) * (y1 - y0)];
    if (!inShape(p, shape)) continue;
    inside++;
    const l = resolveLocality(vault, space, p, t, 0, { allYear: true });
    if (l.surface?.value === "water") continue;
    land++;
    const tv = l.attrs.get("terrain")?.value, bv = l.attrs.get("biome")?.value;
    usable += cellLand(vault, vault.population.map, tv === undefined ? undefined : String(tv), bv === undefined ? undefined : String(bv)).arable / open;
  }
  const v = { land: inside ? land / inside : 1, usable: land ? Math.min(1.2, usable / land) : 1 };
  const l = (landCache.get(vault) ?? []).filter((c) => c.version === vault.version).slice(-20);
  l.push({ version: vault.version, key, v });
  landCache.set(vault, l);
  return v;
}

export function regionReport(vault: Vault, region: NoteRecord, t: number, over: PopulationOverrides = {}): RegionReport {
  const t0 = performance.now();
  const hints: string[] = [];
  const rs = vault.population.regions;
  const sh = vault.shapeAt(region, t);
  let areaHa = 0, landShare = 1, usableShare = 1;
  if (sh && sh.shape.kind === "area") {
    areaHa = shapeArea(sh.shape) * haPerSquareUnit(vault.spaceDef(sh.space).units);
    const u = usableLand(vault, region, sh.space, sh.shape, t);
    landShare = u.land; usableShare = u.usable;
  } else hints.push(`${region.title} has no border at this date, so its land can't be measured.`);
  const usableHa = areaHa * landShare * usableShare;
  const coeffs = resolveCoefficients(vault.population, noteInputs(vault, region, t), over);
  const cap = usableHa > 0 ? capacityOf(coeffs, usableHa) : undefined;
  const capacity = cap?.population ?? 0;

  const upk = unitsPerKm(sh ? vault.spaceDef(sh.space).units : undefined);
  const ha = (n: NoteRecord) => { const km = vault.time.valueAt(n, "capacity-km", t); return Math.PI * (typeof km === "number" && km > 0 ? km : vault.population.growth.capacityKm) ** 2 * 100; };
  const list: RegionSettlement[] = [];
  for (const n of regionSettlements(vault, region, t)) {
    const pl = vault.time.placeAt(n, t);
    const inputs = noteInputs(vault, n, t);
    const P = inputs.population ?? 0;
    if (!pl || !(P > 0)) continue;
    const c = resolveCoefficients(vault.population, inputs, over);
    const r = landNeeded(c, P);
    const rural = r.mode === "with-farmers" && Number.isFinite(r.rural.value) ? r.rural.value : 0;
    list.push({
      path: n.path, title: n.title, x: pl.x, y: pl.y, population: P, rural, fed: P + rural, K: capacityOf(c, ha(n)).population,
      market: P >= rs.marketAbove && r.mode !== "farming", rank: 0, expected: 0, attract: 0, attractWhy: [], secret: vault.isSecret(n),
    });
  }
  list.sort((a, b) => b.population - a.population);
  const top = list[0]?.population ?? 0;
  list.forEach((s, i) => {
    s.rank = i + 1;
    s.expected = top / s.rank;
    const ratio = s.population / s.expected;
    if (i > 0 && ratio > rs.rankTolerance) s.flag = "big";
    else if (i > 0 && ratio < 1 / rs.rankTolerance) s.flag = "small";
  });
  const primate = list.length >= 2 && list[0].population > 2 * list[1].population;
  if (primate) hints.push(`${list[0].title} is a primate city: more than twice the size of ${list[1].title}, the next largest. Common for a capital, but it needs the whole region's surplus.`);
  const towns = list.reduce((a, s) => a + s.population, 0), rural = list.reduce((a, s) => a + s.rural, 0), fed = towns + rural;
  const use = capacity > 0 ? fed / capacity : 0;
  const fmt = (x: number) => Math.round(x).toLocaleString("en-US");
  if (capacity > 0) {
    if (use > 1) hints.push(`Its settlements and their farmers come to ${fmt(fed)}, ${round(use * 100)} % of the ${fmt(capacity)} its land can feed: the rest must be imported, or yields are higher than the profile says.`);
    else if (use < 0.25) hints.push(`Its settlements and their farmers come to only ${round(use * 100)} % of what its land can feed: there is room for ${fmt(capacity - fed)} more people, or many villages the vault doesn't have yet.`);
  }

  // spacing: market towns a day's round trip apart
  const markets = list.filter((s) => s.market);
  const spacing: SpacingIssue[] = [];
  const km = (a: RegionSettlement, b: RegionSettlement) => Math.hypot(a.x - b.x, a.y - b.y) / upk;
  const seen = new Set<string>();
  for (const a of markets) {
    let best: RegionSettlement | undefined, bd = Infinity;
    for (const b of markets) if (b !== a && km(a, b) < bd) { bd = km(a, b); best = b; }
    if (!best) continue;
    a.nearestMarketKm = bd;
    const k = [a.path, best.path].sort().join("|");
    if (seen.has(k)) continue;
    seen.add(k);
    const pair = { a: a.path, b: best.path, km: bd, mid: [(a.x + best.x) / 2, (a.y + best.y) / 2] as Pt };
    if (bd > rs.marketSpacingKm * 2) spacing.push({ kind: "gap", ...pair });
    else if (bd < rs.marketSpacingKm / 2) spacing.push({ kind: "overlap", ...pair });
  }
  const gaps = spacing.filter((s) => s.kind === "gap");
  if (gaps.length) hints.push(`${gaps.length} gap${gaps.length > 1 ? "s" : ""} between market towns wider than two days' round trip (${rs.marketSpacingKm * 2} km): about ${fmt(gaps.reduce((a, g) => a + Math.max(0, Math.round(g.km / rs.marketSpacingKm) - 1), 0))} market towns could sit between them.`);

  // attractiveness and gravity migration
  const Y = vault.calendars.default.meanYear;
  for (const s of list) {
    const n = vault.get(s.path)!;
    const room = s.K > 0 ? Math.max(-1, Math.min(1, 1 - s.population / s.K)) : 0;
    s.attract += room; s.attractWhy.push(`room to grow ${round(room, 2)}`);
    const sv = servicesFor(vault, n, t);
    const work = Math.min(1, (sv.rows.reduce((a, r) => a + (r.unit === "businesses" ? r.count : 0), 0) / Math.max(1, s.population)) * 20);
    s.attract += 0.5 * work; s.attractWhy.push(`work ${round(0.5 * work, 2)}`);
    const recent = eventsFor(vault, n, t - 5 * Y, t).filter((e) => e.instant >= 0.05 || e.mortality || e.imports);
    if (recent.length) { s.attract -= 0.5; s.attractWhy.push(`unsafe: ${recent.map((e) => e.title).join(", ")} −0.5`); }
    const own = vault.time.valueAt(n, "attract", t);
    if (typeof own === "number") { s.attract += own; s.attractWhy.push(`the note's attract ${own >= 0 ? "+" : ""}${own}`); }
  }
  const migration: MigrationFlow[] = [];
  for (const a of list) {
    const pulls = list.filter((b) => b !== a && b.attract > a.attract).map((b) => ({ b, w: (b.population * (b.attract - a.attract)) / Math.max(1, km(a, b)) ** 2 }));
    const total = pulls.reduce((x, p) => x + p.w, 0);
    if (!(total > 0)) continue;
    const push = Math.min(1, Math.max(...pulls.map((p) => p.b.attract - a.attract)));
    const out = rs.migrationRate * a.population * push;
    for (const p of pulls) {
      const people = (out * p.w) / total;
      if (people >= 1) migration.push({ from: a.path, to: p.b.path, people, why: `${p.b.title} is more attractive (${round(p.b.attract, 2)} against ${round(a.attract, 2)}), ${round(km(a, p.b))} km away` });
    }
  }
  migration.sort((a, b) => b.people - a.people);
  return {
    region: region.path, title: region.title, space: sh?.space, t, areaHa, landShare, usableShare, usableHa, capacity, capacityResult: cap?.result,
    settlements: list, towns, rural, fed, use, primate, spacing, migration, hints, ms: performance.now() - t0,
  };
}
