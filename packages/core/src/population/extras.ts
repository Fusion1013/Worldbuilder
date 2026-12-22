/**
 * The calculator's further aids (POPULATION.md §7.4, §10.2): food security, a sensitivity
 * (tornado) chart, the food flow (Sankey), a benchmark ladder and a population pyramid.
 */
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";
import { capacityOf, COEFFS, landNeeded, noteInputs, populationKind, resolveCoefficients, type Coefficients, type NoteInputs, type PopulationOverrides, type PopulationResult } from "./model.ts";
import type { PopulationProfile, SpeciesDef } from "./profile.ts";

// ---------- food security (§7.4) ----------

/** The standard normal cumulative distribution (Abramowitz and Stegun 26.2.17). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

export interface FoodSecurity {
  /** Chance in a year of a shortfall worse than 10 % and 30 %, after storage. */
  worse10: number;
  worse30: number;
  /** The harvest (× the usual) below which each happens. */
  at10: number;
  at30: number;
  /** Food in a usual year, as a share of the need. */
  margin: number;
  cv: number;
  storage: number;
  words: string;
}

/**
 * Food security for P people when the land feeds K0 of them and imports bring K − K0 more: the
 * harvest swings with a coefficient of variation cv; storage covers that many months of a shortfall, in a year of `months` months.
 */
export function foodSecurity(P: number, K: number, K0: number, cv: number, storage: number, months = 12): FoodSecurity {
  const buffer = Math.min(1, storage / months);
  const at = (x: number) => (K0 > 0 ? ((1 - x - buffer) * P - (K - K0)) / K0 : Infinity);
  const chance = (y: number) => (cv > 0 ? normalCdf((y - 1) / cv) : y > 1 ? 1 : 0);
  const at10 = at(0.1), at30 = at(0.3);
  const worse10 = Math.max(0, Math.min(1, chance(at10))), worse30 = Math.max(0, Math.min(1, chance(at30)));
  const margin = P > 0 ? K / P : Infinity;
  const yrs = (p: number) => (p <= 0.001 ? "almost never" : p >= 0.5 ? "most years" : `about one year in ${Math.max(2, Math.round(1 / p))}`);
  const words = `A shortfall worse than 10 % comes ${yrs(worse10)}; worse than 30 %, ${yrs(worse30)}.`;
  return { worse10, worse30, at10, at30, margin, cv, storage, words };
}

// ---------- sensitivity (§10.2) ----------

export interface TornadoBar { key: string; label: string; low: number; high: number; base: number; spread: number }

/**
 * Each coefficient varied by ±20 %: land needed for `population` (direction "land") or the people
 * `areaHa` can feed ("capacity"). Sorted by how much each moves the result.
 */
export function tornado(profile: PopulationProfile, inputs: NoteInputs | undefined, over: PopulationOverrides, direction: "land" | "capacity", value: number, by = 0.2): { base: number; bars: TornadoBar[] } {
  const out = (o: PopulationOverrides) => {
    const c = resolveCoefficients(profile, inputs, o);
    return direction === "land" ? landNeeded(c, value).total.value : capacityOf(c, value).population;
  };
  const base = out(over);
  const c0 = resolveCoefficients(profile, inputs, over);
  const skip = new Set(["urban-min", "urban-max", "village-below", "variance", "storage", "harvests"]);
  const bars: TornadoBar[] = [];
  const cropKeys: Record<string, number> = {};
  for (const cr of c0.crops) for (const [k, cv] of [["gross", cr.gross], ["seed", cr.seed], ["losses", cr.losses], ["kcal-per-kg", cr.kcalPerKg]] as const) cropKeys[k] = (cropKeys[k] ?? 0) + cv.value * cr.share;
  for (const def of COEFFS) {
    if (skip.has(def.key)) continue;
    const v = c0.values.get(def.key)?.value ?? cropKeys[def.key];
    if (v === undefined || v === 0) continue;
    const set = (x: number) => out({ ...over, values: { ...over.values, [def.key]: def.share ? Math.max(0, Math.min(1, x)) : x } });
    const lo = set(v * (1 - by)), hi = set(v * (1 + by));
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
    bars.push({ key: def.key, label: def.label, low: lo, high: hi, base, spread: Math.abs(hi - lo) });
  }
  bars.sort((a, b) => b.spread - a.spread);
  return { base, bars: bars.filter((b) => b.spread > base * 1e-4) };
}

// ---------- food flow (§10.2) ----------

export interface FlowNode { id: string; label: string; column: 0 | 1 | 2 }
export interface FlowLink { from: string; to: string; kg: number }

/** Where the grain comes from and goes, in kg a year: fields and imports, through the grain store, to who eats it. */
export function foodFlow(r: PopulationResult): { nodes: FlowNode[]; links: FlowLink[]; totalKg: number } {
  const c: Coefficients = r.coeffs;
  const v = (k: string) => c.values.get(k)!.value;
  const sownHa = (Number.isFinite(r.uses.arable.value) ? r.uses.arable.value : 0) * v("cropped") * v("harvests");
  let gross = 0, seed = 0, losses = 0;
  for (const cr of c.crops) {
    const g = cr.gross.value * v("yield");
    gross += cr.share * g * sownHa;
    seed += cr.share * Math.min(g, cr.seed.value) * sownHa;
    losses += cr.share * Math.max(0, g - cr.seed.value) * cr.losses.value * sownHa;
  }
  const perPerson = r.needKg.value;
  const P = r.population;
  const rural = r.mode === "with-farmers" && Number.isFinite(r.rural.value) ? r.rural.value : r.mode === "farming" ? P : 0;
  const townHere = r.mode === "farming" ? 0 : P;
  const imports = townHere * perPerson * v("imports");
  const exports = townHere * perPerson * v("exports");
  const net = Math.max(0, gross - seed - losses);
  const milling = (net + imports) * v("milling");
  const links: FlowLink[] = [
    { from: "fields", to: "seed", kg: seed },
    { from: "fields", to: "losses", kg: losses },
    { from: "fields", to: "grain", kg: net },
    { from: "imports", to: "grain", kg: imports },
    { from: "grain", to: "milling", kg: milling },
    { from: "grain", to: "town", kg: Math.max(0, townHere * perPerson * (1 - v("milling"))) },
    { from: "grain", to: "farmers", kg: Math.max(0, rural * perPerson * (1 - v("milling"))) },
    { from: "grain", to: "exports", kg: exports },
  ].filter((l) => l.kg > 0.5);
  const used = new Set(links.flatMap((l) => [l.from, l.to]));
  const nodes: FlowNode[] = ([
    { id: "fields", label: "Fields", column: 0 }, { id: "imports", label: "Imports", column: 0 },
    { id: "seed", label: "Seed for next year", column: 1 }, { id: "losses", label: "Storage losses", column: 1 }, { id: "grain", label: "Grain", column: 1 },
    { id: "milling", label: "Milling and brewing", column: 2 }, { id: "town", label: r.mode === "farming" ? "Town" : "Town dwellers", column: 2 },
    { id: "farmers", label: r.mode === "farming" ? "Everyone (farmers)" : "Farm families", column: 2 }, { id: "exports", label: "Exports", column: 2 },
  ] as FlowNode[]).filter((n) => used.has(n.id));
  return { nodes, links, totalKg: gross + imports };
}

// ---------- benchmark ladder (§10.2) ----------

export interface Benchmark { label: string; population: number; note?: string; path?: string; self?: boolean }

/** Real settlements for scale (rough figures from the usual estimates). */
export const BENCHMARKS: Benchmark[] = [
  { label: "A manor village", population: 150 },
  { label: "A market town", population: 1500, note: "a typical English market town around 1300" },
  { label: "Medieval York", population: 10000, note: "around 1300" },
  { label: "Medieval London", population: 70000, note: "around 1300, before the Black Death" },
  { label: "Florence", population: 100000, note: "around 1300" },
  { label: "Paris", population: 200000, note: "around 1328, Europe's largest" },
  { label: "Constantinople", population: 400000, note: "under Justinian" },
  { label: "Rome under Augustus", population: 1000000, note: "fed with shipped grain" },
];

/** The ladder for a settlement: the benchmarks, the vault's largest settlements, and the settlement itself. */
export function benchmarkLadder(vault: Vault, n: NoteRecord | undefined, population: number, t: number | null): Benchmark[] {
  const own: Benchmark[] = [];
  for (const m of vault.notes.values()) {
    if (populationKind(vault, m) !== "settlement" || m.path === n?.path) continue;
    const p = noteInputs(vault, m, t).population;
    if (p && p > 0) own.push({ label: m.title, population: p, path: m.path });
  }
  own.sort((a, b) => b.population - a.population);
  const top = own.slice(0, 4);
  return [...BENCHMARKS, ...top, { label: n?.title ?? "This settlement", population, path: n?.path, self: true }].sort((a, b) => a.population - b.population);
}

// ---------- population pyramid (§10.1) ----------

export interface PyramidBin { from: number; to: number; share: number }
export interface Pyramid {
  species: string;
  label: string;
  /** Share of the people in each age band (both sexes; half are each). */
  bins: PyramidBin[];
  adults: number;
  /** Men of fighting age (maturity to 45 human years), as a share of everyone. */
  fighting: number;
  life: number;
}

/**
 * Human survival (Siler: infant, constant and old-age hazards), scaled so life expectancy at birth
 * is `life`; a longer-lived people ages more slowly (the same curve on a stretched age axis).
 */
function survival(life: number): (a: number) => number {
  const base = (a: number) => 0.35 / 1.4 * (1 - Math.exp(-1.4 * a)) + 0.008 * a + (0.0004 / 0.09) * (Math.exp(0.09 * a) - 1);
  const e0 = (k: number) => { let s = 0; for (let a = 0; a < 120; a += 0.5) s += Math.exp(-k * base(a + 0.25)) * 0.5; return s; };
  let lo = 0.05, hi = 20;
  const humanLife = Math.min(70, Math.max(18, life));
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (e0(m) > humanLife) lo = m; else hi = m; }
  const k = (lo + hi) / 2, stretch = life / humanLife;
  return (a: number) => Math.exp(-k * base(a / stretch));
}

/** The stable age structure of a people growing at `rate` a year: c(a) ∝ l(a)·e^(−r·a). */
export function pyramid(sp: SpeciesDef, rate: number, bands = 16): Pyramid {
  const l = survival(sp.life);
  const maxAge = Math.max(sp.life * 2.4, sp.maturity * 4);
  const w = maxAge / bands, step = w / 10;
  const bins: PyramidBin[] = [];
  let total = 0, adults = 0, fighting = 0;
  const stretch = sp.life / Math.min(70, Math.max(18, sp.life));
  const fightTo = Math.max(sp.maturity + 1, 45 * stretch);
  for (let b = 0; b < bands; b++) {
    let s = 0;
    for (let a = b * w + step / 2; a < (b + 1) * w; a += step) {
      const c = l(a) * Math.exp(-rate * a * (1 / stretch)) * step;
      s += c;
      if (a >= sp.maturity) adults += c;
      if (a >= sp.maturity && a < fightTo) fighting += c / 2;
    }
    bins.push({ from: b * w, to: (b + 1) * w, share: s });
    total += s;
  }
  for (const bin of bins) bin.share /= total || 1;
  return { species: sp.id, label: sp.label, bins, adults: adults / (total || 1), fighting: fighting / (total || 1), life: sp.life };
}

