/**
 * Population over time (POPULATION.md §6): a settlement's curve through its own dated values,
 * with growth that slows as people near what the land can feed (K), events from history notes
 * (plagues, sieges, sacks, harvests), migration and the urban graveyard, and the spans between
 * dated values fitted so the curve passes through every one of them exactly.
 */

import { resolveLocality } from "../locality.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { compileWhere, testWhere } from "../where.ts";
import { capacityOf, noteInputs, populationKind, resolveCoefficients, round, type Coefficients, type PopulationOverrides } from "./model.ts";
import { importSupply, tradeBlocks } from "./trade.ts";
import { FIT_BY, GROWTH_MODELS, parseYears, readTimed, type EventEffectDef, type FitBy, type GrowthModel, type GrowthSettings, type TimedEffect } from "./profile.ts";
import { unitsPerKm } from "./rings.ts";

// ---------- events ----------

interface Window { value: number; from: number; to: number }
export interface PopEvent {
  path: VaultPath;
  title: string;
  kind: string;
  /** World days. */
  from: number;
  to: number;
  /** How it reaches the settlement: "at Greyford", "4 km away", "affects: within [[Aldor]]". */
  via: string;
  instant: number;
  mortality?: Window;
  birth?: Window;
  yield?: Window;
  imports?: Window;
  /** Effects the note itself sets (pop-*), for the explanation. */
  own: string[];
  secret: boolean;
}

const fmtPop = (x: number) => Math.round(x).toLocaleString("en-US");
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const toNum = (v: unknown) => (isNum(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
const nameOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().replace(/^\[\[|\]\]$/g, "").replace(/\|.*$/, "") : undefined);
const listOf = (v: unknown) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(nameOf).filter((x): x is string => !!x);

/** The event kind of a note: its pop-kind, else a word in its title, else its type (or an ancestor). */
export function eventKind(vault: Vault, n: NoteRecord): string | undefined {
  const own = nameOf(n.data["pop-kind"]);
  if (own) return own;
  const defs = vault.population.events;
  const words = new Set(n.title.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  for (const [kind, d] of defs) if (d.words.some((w) => words.has(w))) return kind;
  for (const kind of defs.keys()) if (vault.schemas.isA(n.type, kind)) return kind;
  return undefined;
}

/** The note's effects: its kind's defaults, with its own pop-* values on top. */
function effectsOf(vault: Vault, n: NoteRecord, kind: string | undefined, from: number, to: number, hasEnd: boolean): Omit<PopEvent, "path" | "title" | "kind" | "from" | "to" | "via" | "secret"> {
  const def: EventEffectDef = (kind ? vault.population.events.get(kind) : undefined) ?? { words: [] };
  const Y = vault.calendars.default.meanYear;
  const own: string[] = [];
  const timed = (k: "mortality" | "birth" | "yield" | "imports"): Window | undefined => {
    let t: TimedEffect | undefined = def[k];
    const ov = n.data[`pop-${k}`];
    if (ov !== undefined) { const r = readTimed(ov); if (r) { t = { value: r.value, years: Array.isArray(ov) ? r.years : t?.years ?? (hasEnd ? "duration" : 1) }; own.push(`pop-${k}`); } }
    const yrs = parseYears(n.data[`pop-${k}-years`]);
    if (t && yrs !== undefined) { t = { ...t, years: yrs }; own.push(`pop-${k}-years`); }
    if (!t) return undefined;
    // a rebound starts when the event ends; the rest run from its start, for its span when it has one
    if (k === "birth") return { value: t.value, from: to, to: to + (t.years === "duration" ? to - from : t.years * Y) };
    const len = t.years === "duration" || (hasEnd && n.data[`pop-${k}-years`] === undefined) ? Math.max(1, to - from) : t.years * Y;
    return { value: t.value, from, to: from + len };
  };
  let instant = def.instant ?? 0;
  const oi = toNum(n.data["pop-instant"]);
  if (oi !== undefined) { instant = Math.min(1, Math.max(0, oi)); own.push("pop-instant"); }
  return { instant, mortality: timed("mortality"), birth: timed("birth"), yield: timed("yield"), imports: timed("imports"), own };
}

/** History notes that affect a settlement between two days: by `at`, by being close, or by `affects`. */
export function eventsFor(vault: Vault, n: NoteRecord, from: number, to: number): PopEvent[] {
  const out: PopEvent[] = [];
  const radiusKm = vault.population.growth.eventRadiusKm;
  for (const e of vault.notes.values()) {
    if (e.path === n.path) continue;
    const nt = vault.time.noteTime(e);
    if (!nt.start) continue;
    const hasPop = Object.keys(e.data).some((k) => k.startsWith("pop-"));
    if (!nt.history && !hasPop) continue;
    const day = nt.start.from;
    if (day < from || day > to) continue;
    const kind = eventKind(vault, e);
    if (!kind && !hasPop) continue;
    let via: string | undefined;
    if (listOf(e.data.at).some((a) => vault.resolveLoose(a) === n.path)) via = `at ${n.title}`;
    const here = vault.time.placeAt(n, day);
    if (!via && typeof e.data.affects === "string" && here) {
      const q = compileWhere(e.data.affects, vault);
      if (q.ok && testWhere(q, resolveLocality(vault, here.space, [here.x, here.y], day))) via = `affects: ${e.data.affects}`;
    }
    if (!via && here) {
      const p = vault.time.placeAt(e, day);
      if (p && p.space === here.space) {
        const km = Math.hypot(p.x - here.x, p.y - here.y) / unitsPerKm(vault.spaceDef(here.space).units);
        if (km <= radiusKm) via = km < 0.5 ? `at ${n.title}` : `${round(km)} km away`;
      }
    }
    if (!via) continue;
    const end = nt.end ? nt.end.to : nt.start.to;
    out.push({ path: e.path, title: e.title, kind: kind ?? "event", from: day, to: end, via, ...effectsOf(vault, e, kind, day, end, !!nt.end), secret: vault.isSecret(e) });
  }
  return out.sort((a, b) => a.from - b.from);
}

// ---------- the simulation ----------

export interface Anchor { day: number; population: number; key: string; date: string }
export interface SimPoint {
  day: number;
  P: number;
  K: number;
  /** People a year over the step that ends here. */
  births: number;
  deaths: number;
  migration: number;
  /** People lost at once at this point (events). */
  loss: number;
  /** What the land alone feeds (K without imports), with this year's harvest. */
  K0?: number;
  /** Deaths a year from hunger (beyond storage), part of deaths. */
  famine?: number;
  /** People by species, in the order of Simulation.species. */
  bySpecies?: number[];
}
export interface BandPoint { day: number; p10: number; p50: number; p90: number }
export interface SimSpan {
  from: Anchor;
  to: Anchor;
  years: number;
  model: GrowthModel;
  /** What closed the span: the growth rate, migration, a linked cause, or nothing (one value). */
  fitted: FitBy | "cause";
  /** Natural increase with room to grow, per year. */
  rate: number;
  /** Net migration as a share a year. */
  migration: number;
  /** People a year, on average. */
  migrantsPerYear: number;
  /** The realised change a year. */
  change: number;
  cause?: { event: PopEvent; loss: number; people: number };
  /** Events in the span that could explain a fall. */
  candidates: PopEvent[];
  hints: string[];
}
export interface Simulation {
  path: VaultPath;
  model: GrowthModel;
  fit: FitBy;
  from: number;
  to: number;
  anchors: Anchor[];
  spans: SimSpan[];
  points: SimPoint[];
  events: PopEvent[];
  hints: string[];
  /** Days in a year (the default calendar's mean). */
  year: number;
  /** The species mix the curve splits into (one "everyone" entry without one). */
  species: { id: string; label: string; growth: number }[];
  /** Monte Carlo: the 10th, 50th and 90th percentile each year, when asked for. */
  band?: BandPoint[];
  /** Monte Carlo: years in a century with a shortfall worse than 10 % (on average over the runs). */
  famineYears?: number;
  runs?: number;
  ms: number;
}
export interface SimOptions {
  model?: GrowthModel; fit?: FitBy; horizonYears?: number; ignoreCauses?: boolean;
  /** What-ifs, as in the calculator (a weather-magic modifier, a different yield). */
  over?: PopulationOverrides;
  /** Monte Carlo runs with a harvest drawn each year (§7.4). */
  runs?: number;
  seed?: number;
}

interface Params {
  rate: number; mig: number; flat: number; model: GrowthModel; instants: Map<number, number>; collect?: SimPoint[];
  /** A town the dated values show is fed beyond K: K is at least this (cut as events cut K). */
  kFloor?: number;
  /** Monte Carlo: the harvest of year index i, as a multiple of the usual. */
  harvest?: (yi: number) => number;
}

/** A seeded uniform random number in [0, 1) from integers (FNV-1a over them, then a mix). */
function rand(...xs: number[]): number {
  let h = 2166136261;
  for (const x of xs) { h ^= x & 0xffff; h = Math.imul(h, 16777619); h ^= (x >>> 16) & 0xffff; h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
/** A standard normal draw (Box–Muller) from two seeded uniforms. */
const normal = (...xs: number[]) => Math.sqrt(-2 * Math.log(1 - rand(...xs, 1))) * Math.cos(2 * Math.PI * rand(...xs, 2));
const hashStr = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

/** The note's growth settings: the profile's, with the note's own keys and the options on top. */
function settingsFor(vault: Vault, n: NoteRecord, opts: SimOptions) {
  const g: GrowthSettings = vault.population.growth;
  const at = (k: string) => n.data[k];
  const m = nameOf(at("growth-model")), f = nameOf(at("growth-fit"));
  const model: GrowthModel = opts.model ?? ((GROWTH_MODELS as readonly string[]).includes(m ?? "") ? (m as GrowthModel) : g.model);
  const fit: FitBy = opts.fit ?? ((FIT_BY as readonly string[]).includes(f ?? "") ? (f as FitBy) : g.fit);
  const rate = toNum(at("growth-rate")) ?? g.rate;
  // migration: people a year (40), or a share ("+0.2%")
  let flat = 0, migShare = 0;
  const mv = at("migration");
  if (isNum(mv)) flat = mv;
  else if (typeof mv === "string") {
    const pm = /^\s*([+-]?\d+(?:\.\d+)?)\s*(%)?\s*(?:\/\s*(?:yr|year))?\s*$/i.exec(mv);
    if (pm) { if (pm[2]) migShare = Number(pm[1]) / 100; else flat = Number(pm[1]); }
  }
  return { g, model, fit, rate, flat, migShare };
}

export function simulate(vault: Vault, n: NoteRecord, opts: SimOptions = {}): Simulation {
  const t0 = performance.now();
  const cal = vault.calendars.default;
  const Y = cal.meanYear, months = vault.population.year.months;
  const { g, model, fit, rate: baseRate, flat, migShare } = settingsFor(vault, n, opts);
  const nt = vault.time.noteTime(n);
  const hints: string[] = [];

  // the user's values: dated population keys, else the plain value from the founding
  const anchors: Anchor[] = (nt.changes.get("population") ?? [])
    .map((d) => ({ day: d.day, population: toNum(d.value) ?? NaN, key: d.key, date: d.key.slice(d.key.indexOf("@") + 1) }))
    .filter((a) => Number.isFinite(a.population));
  if (!anchors.length) {
    const base = toNum(n.data.population);
    const day = vault.present() ?? vault.time.range(vault.notes.values())?.[1] ?? (Number.isFinite(nt.from) ? nt.from : undefined);
    if (base !== undefined && day !== undefined && day !== null) {
      anchors.push({ day, population: base, key: "population", date: vault.calendars.fc(day, "year") });
      hints.push(`No dated values: the curve runs on from today's ${fmtPop(base)}. Dated values (population@0900: …) draw its past.`);
    }
  }
  const range = vault.time.range(vault.notes.values());
  const from = anchors[0]?.day ?? 0;
  const lastDay = anchors.at(-1)?.day ?? 0;
  const to = Math.max(lastDay, range?.[1] ?? lastDay) + (opts.horizonYears ?? g.horizonYears) * Y;
  const events = anchors.length ? eventsFor(vault, n, from, to) : [];

  // the species mix: each people's own natural increase, sharing the land
  const inputs0 = noteInputs(vault, n, from);
  const mixRaw = Object.entries(noteInputs(vault, n, lastDay).species ?? inputs0.species ?? {});
  const mixTot = mixRaw.reduce((a, [, x]) => a + x, 0);
  const species = mixTot > 0
    ? mixRaw.map(([id, x]) => ({ id, label: vault.population.species.get(id)?.label ?? id, growth: vault.population.species.get(id)?.growth ?? 1, share: x / mixTot }))
    : [{ id: "everyone", label: "Everyone", growth: 1, share: 1 }];
  let shares = species.map((x) => x.share);

  // K: what the land within reach can feed, at each year, with event harvests, sieges and the
  // imports that actually arrive over the trade network; K0 is the land alone (no imports), and
  // nominal is K without any event or blockade (to scale a ceiling the dated values set)
  interface KInfo { K: number; K0: number; nominal: number; storage: number; cv: number }
  const kCache = new Map<string, KInfo>(), kYear = new Map<string, KInfo>();
  const areaAt = (day: number) => { const km = toNum(vault.time.valueAt(n, "capacity-km", day)); return Math.PI * (km !== undefined && km > 0 ? km : g.capacityKm) ** 2 * 100; };
  const importsAsked = new Map<number, number>();
  const kAt = (day: number): KInfo => {
    let ym = 1, imp: number | undefined;
    for (const e of events) {
      if (e.yield && day >= e.yield.from && day < e.yield.to) ym *= e.yield.value;
      if (e.imports && day >= e.imports.from && day < e.imports.to) imp = e.imports.value;
    }
    const yi = Math.floor((day - from) / Y);
    let asked = importsAsked.get(yi);
    if (asked === undefined) { asked = resolveCoefficients(vault.population, noteInputs(vault, n, from + yi * Y), opts.over).values.get("imports")!.value; importsAsked.set(yi, asked); }
    const sup = asked > 0 && imp === undefined ? round(importSupply(vault, n, day), 3) : 1;
    const fast = `${yi}|${ym}|${imp}|${sup}`;
    const hit = kYear.get(fast);
    if (hit !== undefined) return hit;
    const inputs = noteInputs(vault, n, from + yi * Y);
    const c: Coefficients = resolveCoefficients(vault.population, inputs, opts.over);
    const storage = c.values.get("storage")!.value, cv = c.values.get("variance")!.value;
    const capOwn = toNum(vault.time.valueAt(n, "capacity", from + yi * Y));
    let info: KInfo;
    if (capOwn !== undefined) info = { K: capOwn * ym, K0: capOwn * ym, nominal: capOwn, storage, cv };
    else {
      const key = `${areaAt(from + yi * Y)}|${JSON.stringify([inputs.values, inputs.choices, inputs.modifiers, inputs.areaModifiers?.map((m) => m.id), inputs.species, inputs.yieldMod, opts.over ?? null])}|${ym}|${imp}|${sup}`;
      let k = kCache.get(key);
      if (k === undefined) {
        const cap = (yieldM: number, imports: number) => {
          const values = new Map(c.values);
          if (yieldM !== 1) { const y = values.get("yield")!; values.set("yield", { ...y, value: y.value * yieldM }); }
          const v = values.get("imports")!; values.set("imports", { ...v, value: imports });
          return capacityOf({ ...c, values }, areaAt(from + yi * Y)).population;
        };
        const askedHere = c.values.get("imports")!.value;
        k = { K: cap(ym, imp ?? askedHere * sup), K0: cap(ym, 0), nominal: cap(1, askedHere), storage, cv };
        kCache.set(key, k);
      }
      info = k;
    }
    kYear.set(fast, info);
    return info;
  };

  /** Run from day a (P0) to day b; instant losses apply at the event days inside (a, b]. */
  let lastShares = shares;
  const run = (P0: number, a: number, b: number, p: Params, startShares = shares): number => {
    const cuts = new Set<number>([b]);
    for (const e of events) {
      if (e.from > a && e.from <= b) cuts.add(e.from);
      for (const w of [e.mortality, e.birth, e.yield, e.imports]) if (w) for (const d of [w.from, w.to]) if (d > a && d < b) cuts.add(d);
    }
    const S = species.length;
    let sub = startShares.map((x) => x * P0);
    // the granaries, in months of grain: they run down in a shortfall and fill again in good years
    let store = kAt(a).storage;
    let P = P0, d0 = a;
    for (const cut of [...cuts].sort((x, y) => x - y)) {
      const steps = Math.max(1, Math.ceil((cut - d0) / Y - 1e-9));
      const dt = (cut - d0) / steps, h = dt / Y;
      for (let s = 0; s < steps; s++) {
        const mid = d0 + (s + 0.5) * dt;
        const ki = kAt(mid);
        // a harvest drawn for the year (Monte Carlo): it moves the land's part of K, not the imports
        const yv = p.harvest ? p.harvest(Math.floor((mid - from) / Y)) : 1;
        const Kn = ki.K0 * yv + (ki.K - ki.K0);
        const K = Math.max(Kn, (p.kFloor ?? 0) * (Kn / Math.max(1, ki.nominal)));
        const base = p.model === "exponential" ? p.rate : p.rate * (1 - P / Math.max(1, K));
        // the urban graveyard: a city's deaths outrun its births, and the countryside makes up the difference
        const graveyard = P > g.urbanAbove ? g.urbanGraveyard : 0;
        let mort = 0, reb = 0;
        for (const e of events) {
          if (e.mortality && mid >= e.mortality.from && mid < e.mortality.to) mort += e.mortality.value;
          if (e.birth && mid >= e.birth.from && mid < e.birth.to) reb += e.birth.value;
        }
        // hunger: a shortfall the granaries can't cover kills or drives off part of it each year
        let short = P > 0 ? 1 - K / P : 0;
        if (short > 0) { const take = Math.min(store, short * months * h); store -= take; short = Math.max(0, short - take / (months * h)); }
        else store = Math.min(ki.storage, store - short * months * h);
        const hunger = g.famine * Math.max(0, short);
        let births = 0, deaths = 0, migration = 0;
        const next = sub.slice();
        for (let k = 0; k < S; k++) {
          const Pk = sub[k];
          const natural = base * species[k].growth + graveyard;
          const bk = (g.birth * species[k].growth + reb) * Pk;
          const dk = (g.birth * species[k].growth - natural + mort + hunger) * Pk;
          const mk = (p.mig + migShare - graveyard) * Pk + p.flat * (P > 0 ? Pk / P : shares[k]);
          births += bk; deaths += dk; migration += mk;
          const r = (bk - dk + mk) / Math.max(Pk, 1e-9);
          next[k] = Math.max(0, Pk > 0 ? Pk * Math.exp(r * h) : mk * h);
        }
        sub = next;
        P = sub.reduce((x, y) => x + y, 0);
        if (p.collect) p.collect.push({ day: d0 + (s + 1) * dt, P, K, K0: ki.K0 * yv, births, deaths, migration, loss: 0, famine: hunger * P || undefined, bySpecies: S > 1 ? sub.slice() : undefined });
      }
      d0 = cut;
      const share = p.instants.get(cut) ?? 0;
      if (share > 0) {
        const loss = P * share;
        sub = sub.map((x) => x * (1 - share));
        P -= loss;
        if (p.collect) {
          if (cut !== b) p.collect.push({ ...p.collect.at(-1)!, day: cut, P, loss, bySpecies: S > 1 ? sub.slice() : undefined });
          else { const last = p.collect.at(-1)!; last.P = P; last.loss = loss; if (S > 1) last.bySpecies = sub.slice(); }
        }
      }
    }
    lastShares = P > 0 ? sub.map((x) => x / P) : startShares;
    return P;
  };
  const baseInstants = () => { const m = new Map<number, number>(); for (const e of events) if (e.instant > 0) m.set(e.from, 1 - (1 - (m.get(e.from) ?? 0)) * (1 - e.instant)); return m; };

  /** Bisection on a parameter so the run ends on the target; the end grows with the parameter. */
  const solve = (f: (x: number) => number, target: number, lo: number, hi: number): number | null => {
    let flo = f(lo), fhi = f(hi);
    if ((flo - target) * (fhi - target) > 0) return null;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2, fm = f(mid);
      if ((fm - target) * (flo - target) <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  };

  const causes = new Map<number, string[]>();
  if (!opts.ignoreCauses) for (const d of nt.changes.get("population-cause") ?? []) causes.set(d.day, listOf(d.value));
  const points: SimPoint[] = anchors.length ? [{ day: from, P: anchors[0].population, K: kAt(from).K, births: 0, deaths: 0, migration: 0, loss: 0 }] : [];
  /** What each span ran with, for the Monte Carlo replays. */
  const plan: { A: number; P0: number; b: number; p: Params; shares: number[]; endP?: number }[] = [];
  const spans: SimSpan[] = [];
  const fmtD = (d: number) => vault.calendars.format(d, "year");
  const pct = (x: number) => `${round(x * 100, Math.abs(x) < 0.01 ? 2 : 1)} %/yr`;
  const fmtP = (x: number) => Math.round(x).toLocaleString("en-US");

  for (let i = 0; i + 1 < anchors.length; i++) {
    const A = anchors[i], B = anchors[i + 1];
    const years = (B.day - A.day) / Y;
    const inst = baseInstants();
    const span: SimSpan = { from: A, to: B, years, model, fitted: fit, rate: baseRate, migration: 0, migrantsPerYear: 0, change: (B.population / Math.max(1, A.population)) ** (1 / Math.max(years, 1e-6)) - 1, candidates: [], hints: [] };
    span.candidates = events.filter((e) => e.from > A.day && e.from <= B.day && (e.instant > 0 || e.mortality || e.yield)).sort((x, y) => Number(y.via.startsWith("at ")) - Number(x.via.startsWith("at ")) || y.instant - x.instant);
    let spanModel: GrowthModel = model;
    const kEnd = kAt(B.day - 1).K, kStart = kAt(A.day).K;
    if (model !== "exponential" && (B.population >= kEnd * 0.995 || A.population >= kStart)) {
      spanModel = "exponential";
      span.hints.push(`${fmtD(B.day)}: ${fmtP(B.population)} is at or above what the land within ${g.capacityKm} km can feed (about ${fmtP(Math.max(kStart, kEnd))}), so this span grows without the ceiling: it needs imports, better yields or more land.`);
    }
    span.model = spanModel;
    const spanStart = shares;
    let kFloor = spanModel === "exponential" ? Math.max(A.population, B.population) : undefined;
    // a linked cause: growth at its usual rate, and the event's loss solved to meet the next value
    const causeNames = causes.get(B.day);
    let done = false;
    if (causeNames?.length) {
      const paths = causeNames.map((c) => vault.resolveLoose(c)).filter((p): p is VaultPath => !!p);
      let ev = events.find((e) => paths.includes(e.path));
      if (!ev) {
        const cn = paths.map((p) => vault.get(p)).find((x) => x && vault.time.noteTime(x).start);
        if (cn) {
          const cnt = vault.time.noteTime(cn);
          ev = { path: cn.path, title: cn.title, kind: eventKind(vault, cn) ?? "event", from: cnt.start!.from, to: cnt.end?.to ?? cnt.start!.to, via: "linked as the cause", instant: 0, own: [], secret: vault.isSecret(cn) };
          events.push(ev);
          events.sort((a, b) => a.from - b.from);
        }
      }
      if (!ev) span.hints.push(`${B.key}: the cause "${causeNames.join(", ")}" isn't a dated note.`);
      else if (ev.from <= A.day || ev.from > B.day) span.hints.push(`${ev.title} (${fmtD(ev.from)}) is linked as the cause, but it isn't between ${A.date} and ${B.date}.`);
      else {
        const at = ev.from === B.day ? B.day : ev.from;
        const f = (L: number) => { const m = new Map(inst); m.set(at, L); return -run(A.population, A.day, B.day, { rate: baseRate, mig: 0, flat, model: spanModel, instants: m, kFloor }, spanStart); };
        const L = solve(f, -B.population, 0, 0.99);
        if (L === null) span.hints.push(`${ev.title} is linked as the cause, but even with no loss the curve ends ${run(A.population, A.day, B.day, { rate: baseRate, mig: 0, flat, model: spanModel, instants: new Map([...inst].filter(([d]) => d !== at)), kFloor }, spanStart) < B.population ? "below" : "above"} ${fmtP(B.population)}: the growth rate is fitted instead.`);
        else {
          inst.set(at, L);
          const before = run(A.population, A.day, at, { rate: baseRate, mig: 0, flat, model: spanModel, instants: new Map([...inst].filter(([d]) => d !== at)), kFloor }, spanStart);
          span.fitted = "cause"; span.rate = baseRate;
          span.cause = { event: ev, loss: L, people: before * L };
          span.hints.push(`${ev.title} (${fmtD(ev.from)}) took about ${fmtP(before * L)} people (${round(L * 100)} %), with growth at the usual ${pct(baseRate)} around it.`);
          done = true;
        }
      }
    }
    if (!done) {
      if (fit === "migration") {
        const f = (m: number) => run(A.population, A.day, B.day, { rate: baseRate, mig: m, flat, model: spanModel, instants: inst, kFloor }, spanStart);
        const m = solve(f, B.population, -0.9, 0.9);
        if (m !== null) { span.migration = m; span.rate = baseRate; span.fitted = "migration"; }
        else span.hints.push(`Migration alone can't join ${A.date} and ${B.date}; the growth rate is fitted instead.`);
      }
      if (span.fitted !== "migration") {
        const f = (r: number) => run(A.population, A.day, B.day, { rate: r, mig: 0, flat, model: spanModel, instants: inst, kFloor }, spanStart);
        let r = solve(f, B.population, -0.9, 0.9);
        if (r === null && spanModel !== "exponential") {
          spanModel = "exponential"; span.model = spanModel;
          kFloor = Math.max(A.population, B.population);
          r = solve((x) => run(A.population, A.day, B.day, { rate: x, mig: 0, flat, model: "exponential", instants: inst, kFloor }, spanStart), B.population, -0.9, 0.9);
        }
        span.fitted = "rate";
        span.rate = r ?? (B.population > A.population ? 0.9 : -0.9);
        if (r === null) span.hints.push(`No growth rate joins ${A.date} and ${B.date} with these events.`);
      }
    }
    // the curve for this span, and its numbers
    const collect: SimPoint[] = [];
    const params: Params = { rate: span.rate, mig: span.migration, flat, model: spanModel, instants: inst, kFloor };
    run(A.population, A.day, B.day, { ...params, collect }, spanStart);
    plan.push({ A: A.day, P0: A.population, b: B.day, p: params, shares: spanStart });
    shares = lastShares;
    if (collect.length) { const last = collect.at(-1)!; last.P = B.population; if (last.bySpecies) last.bySpecies = shares.map((x) => x * B.population); }
    points.push(...collect);
    const avgP = collect.length ? collect.reduce((a, p) => a + p.P, 0) / collect.length : A.population;
    span.migrantsPerYear = (span.migration + migShare) * avgP + flat;
    // hints
    const span_ = `${A.date} → ${B.date}`;
    if (span.fitted === "rate") {
      const word = span.rate > g.plausibleRate && years >= 100 ? `: high for a pre-industrial town over ${Math.round(years)} years` : span.rate > 0.03 ? ": very fast" : "";
      span.hints.unshift(`${span_}: ${pct(span.rate)} natural increase${word}.`);
      if (word) {
        const m = solve((x) => run(A.population, A.day, B.day, { rate: baseRate, mig: x, flat, model: spanModel, instants: inst, kFloor }, spanStart), B.population, -0.9, 0.9);
        if (m !== null) span.hints.push(`At the usual ${pct(baseRate)}, it needs about ${fmtP(m * avgP)} incomers a year, or richer harvests.`);
      }
    } else if (span.fitted === "migration") span.hints.unshift(`${span_}: about ${fmtP(span.migrantsPerYear)} ${span.migrantsPerYear >= 0 ? "incomers" : "leavers"} a year at ${pct(baseRate)} natural increase.`);
    if (B.population < A.population * 0.95 && span.fitted !== "cause") {
      const fall = `falls ${round((1 - B.population / A.population) * 100)} % by ${B.date}`;
      span.hints.push(span.candidates.length ? `It ${fall}: ${span.candidates.slice(0, 3).map((e) => `${e.title} (${fmtD(e.from)})`).join(", ")} may explain it.` : `It ${fall} with no event to explain it.`);
    }
    if (span.fitted === "rate" && span.rate > 0.03 && span.candidates.some((e) => e.instant > 0.05)) span.hints.push("The events' default losses are bigger than the dated values show; link the fall to one to set its size.");
    spans.push(span);
  }
  if (!anchors.length) hints.push("The note has no population to start from.");

  // after the last value: the usual rate, toward K
  if (anchors.length) {
    const A = anchors.at(-1)!;
    const collect: SimPoint[] = [];
    const kA = kAt(A.day).K;
    const over = A.population > kA;
    if (over) hints.push(`After ${A.date} the curve keeps ${fmtP(A.population)} as its ceiling: the dated values show the town fed beyond what its own land within ${g.capacityKm} km can grow (about ${fmtP(kA)}).`);
    const params: Params = { rate: baseRate, mig: 0, flat, model, instants: baseInstants(), kFloor: over ? A.population : undefined };
    run(A.population, A.day, to, { ...params, collect }, shares);
    plan.push({ A: A.day, P0: A.population, b: to, p: params, shares });
    points.push(...collect);
    const famine = collect.filter((p) => (p.famine ?? 0) > p.P * 0.01);
    if (famine.length) {
      const first = famine[0], worst = famine.reduce((a, p) => ((p.famine ?? 0) / p.P > (a.famine ?? 0) / a.P ? p : a));
      const block = tradeBlocks(vault).find((b) => first.day >= b.from - Y && first.day <= b.to + Y && b.node !== n.path);
      const cause = events.find((e) => e.imports && first.day >= e.imports.from - Y && first.day <= e.imports.to + Y) ?? events.find((e) => e.yield && first.day >= e.yield.from && first.day <= e.yield.to + Y);
      const why = cause ? cause.title : block ? `${block.title} cuts its imports` : "";
      hints.push(`Hunger from ${fmtD(first.day)}${why ? ` (${why})` : ""}: at worst ${fmtP(worst.famine ?? 0)} people a year die or leave, when the land and imports feed ${fmtP(worst.K)} of ${fmtP(worst.P)}.`);
    }
  }

  // Monte Carlo: replay every span with a harvest drawn each year; the band pinches at each dated value
  let band: BandPoint[] | undefined, famineYears: number | undefined;
  const runs = Math.max(0, Math.floor(opts.runs ?? 0));
  if (runs > 0 && plan.length) {
    const seed = (opts.seed ?? 1) >>> 0, id = hashStr(n.path);
    const grid: number[] = [];
    for (let d = from; d <= to; d += Y) grid.push(d);
    const samples = grid.map(() => [] as number[]);
    let bad = 0, years = 0;
    for (let r = 0; r < runs; r++) {
      const harvest = (yi: number) => { const cv = kAt(from + yi * Y).cv; return Math.max(0.05, 1 + cv * normal(seed, id, r, yi)); };
      for (const sp of plan) {
        const collect: SimPoint[] = [];
        run(sp.P0, sp.A, sp.b, { ...sp.p, harvest, collect }, sp.shares);
        let j = 0;
        grid.forEach((d, gi) => {
          if (d < sp.A || d > sp.b) return;
          while (j + 1 < collect.length && collect[j].day < d) j++;
          samples[gi].push(collect.length ? (d <= sp.A ? sp.P0 : collect[j].P) : sp.P0);
        });
        // a famine year: hunger beyond storage of more than a tenth of the need
        for (const p of collect) { if (p.loss) continue; years++; if ((p.famine ?? 0) > p.P * g.famine * 0.1) bad++; }
      }
    }
    const q = (xs: number[], f: number) => { const a = xs.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.max(0, Math.round(f * (a.length - 1))))]; };
    band = grid.map((d, gi) => ({ day: d, p10: q(samples[gi], 0.1), p50: q(samples[gi], 0.5), p90: q(samples[gi], 0.9) })).filter((b) => b.p10 !== undefined);
    famineYears = years ? (bad / years) * 100 : 0;
  }
  return { path: n.path, model, fit, from, to, anchors, spans, points, events, hints, year: Y, species: species.map(({ id, label, growth }) => ({ id, label, growth })), band, famineYears, runs: runs || undefined, ms: performance.now() - t0 };
}

/** P at a day, from the curve (straight between points). */
export function populationOn(sim: Simulation, day: number): number | undefined {
  const p = sim.points;
  if (!p.length || day < p[0].day || day > p.at(-1)!.day) return undefined;
  let lo = 0, hi = p.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p[m].day <= day) lo = m; else hi = m; }
  const a = p[lo], b = p[hi];
  // just after an instant loss, the later of two points on the same day wins
  if (b.day === a.day) return b.P;
  return a.P + ((b.P - a.P) * (day - a.day)) / (b.day - a.day || 1);
}

// ---------- applying ----------

export interface ApplyKey { key: string; day: number; value: number; existing?: unknown; skipped?: string }
export interface ApplyOptions { mode: "interval" | "tolerance"; years?: number; tolerance?: number; overwrite?: boolean; until?: number }

const roundPop = (x: number) => (x >= 10000 ? Math.round(x / 100) * 100 : x >= 1000 ? Math.round(x / 10) * 10 : Math.round(x));

/**
 * The dated values Apply would write (§6.6): at a fixed interval, or the fewest that keep the curve
 * within a tolerance of straight lines between them. The user's own values are kept unless
 * `overwrite` is set; each is listed with why it was skipped.
 */
export function applyPlan(vault: Vault, n: NoteRecord, sim: Simulation, o: ApplyOptions): ApplyKey[] {
  const cal = vault.calendars.default;
  if (!sim.points.length) return [];
  const until = Math.min(o.until ?? sim.to, sim.to);
  const yearStart = (d: number) => vault.calendars.floor(d, "year", cal);
  const days: number[] = [];
  if (o.mode === "interval") {
    const step = Math.max(1, Math.round(o.years ?? 25));
    let d = yearStart(sim.from);
    const y0 = cal.fromWorld(d).year;
    for (let k = 1; ; k++) {
      d = vault.calendars.add(yearStart(sim.from), k * step, "year", cal);
      if (d > until) break;
      if ((cal.fromWorld(d).year - y0) % step === 0) days.push(d);
    }
  } else {
    // keep the dated values, then add the worst point until every point is within tolerance
    const tol = o.tolerance ?? 0.05;
    // yearly samples (what a key can hold), plus the dated values themselves
    const pts: { day: number; P: number }[] = [];
    for (let d = yearStart(sim.from); d <= until; d = vault.calendars.add(d, 1, "year", cal)) { const P = populationOn(sim, d); if (P !== undefined) pts.push({ day: d, P }); }
    for (const a of sim.anchors) if (!pts.some((p) => p.day === a.day)) pts.push({ day: a.day, P: a.population });
    pts.sort((a, b) => a.day - b.day);
    const keep = new Set<number>([0, pts.length - 1]);
    for (const a of sim.anchors) { const i = pts.findIndex((p) => p.day === a.day); if (i >= 0) keep.add(i); }
    for (let guard = 0; guard < 200; guard++) {
      const ks = [...keep].sort((a, b) => a - b);
      let worst = -1, wd = tol;
      for (let s = 0; s + 1 < ks.length; s++) {
        const a = pts[ks[s]], b = pts[ks[s + 1]];
        for (let i = ks[s] + 1; i < ks[s + 1]; i++) {
          const lin = a.P + ((b.P - a.P) * (pts[i].day - a.day)) / (b.day - a.day || 1);
          const dev = Math.abs(pts[i].P - lin) / Math.max(1, pts[i].P);
          if (dev > wd) { wd = dev; worst = i; }
        }
      }
      if (worst < 0) break;
      keep.add(worst);
    }
    for (const i of keep) days.push(yearStart(pts[i].day));
  }
  const own = new Map((vault.time.noteTime(n).changes.get("population") ?? []).map((d) => [cal.fromWorld(d.day).year, d]));
  const seen = new Set<number>();
  const out: ApplyKey[] = [];
  for (const d of days.sort((a, b) => a - b)) {
    const yr = cal.fromWorld(d).year;
    if (seen.has(yr)) continue;
    seen.add(yr);
    const P = populationOn(sim, d);
    if (P === undefined) continue;
    const key = `population@${vault.calendars.fc(d, "year", cal)}`;
    const mine = own.get(yr);
    if (mine) {
      if (sim.anchors.some((a) => a.key === mine.key) && !o.overwrite) { out.push({ key: mine.key, day: d, value: roundPop(P), existing: mine.value, skipped: "your own value" }); continue; }
      out.push({ key: mine.key, day: d, value: roundPop(P), existing: mine.value, skipped: o.overwrite ? undefined : "your own value" });
      continue;
    }
    out.push({ key, day: d, value: roundPop(P) });
  }
  return out;
}

/** The settlements a simulation applies to: settlement notes with a population. */
export function simulatable(vault: Vault, n: NoteRecord): boolean {
  return populationKind(vault, n) === "settlement" && (vault.time.noteTime(n).changes.has("population") || toNum(n.data.population) !== undefined);
}

