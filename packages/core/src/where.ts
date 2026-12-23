/**
 * Where-queries and distributions (GEOGRAPHY.md §6–7).
 *
 *   island and biome is jungle and within [[Thessan Isles]]
 *   [rare] biome = mangrove and climate = tropical
 *   within 20 of [[Mount Ember]] and not coast        ruled-by [[Doge Merrow]]
 *
 * A where-query tests a *locality* instead of a note. It shares the filter language's lexer and
 * boolean layer (`and`, `or`, `not`, parentheses, juxtaposition); only the terms differ.
 *
 * Each compiled query can be used two ways:
 *   - **point test**: against a resolved locality (inspector, `here(…)` in filters);
 *   - **region**: the set of points where it holds, in one space at one time (range layers).
 *     Terms whose region follows exactly from the data (zones, landmasses, regions, buffers of
 *     shapes) are computed as polygons; the rest are sampled on a grid, but only inside the
 *     region the exact parts allow. The two agree up to the sampling step near borders.
 *
 * `latitude`, `abs(latitude)` and `coast-distance` compare with a number, and `cell in (0412, 0413)`
 * names cells of the map's grid. What a field or a rule gives can only be sampled.
 *
 * `season` and `month` ask about the time of year, not the place. With no date set they hold where
 * the whole query holds at *some* time of year: each time of year is tried on its own, so
 * `season = summer and season = winter` still holds nowhere.
 *
 * A **distribution** is a note's `found-in` (a query, or a list of them, each optionally
 * prefixed with an abundance like `[rare]`), minus its `not-found-in`, plus its own area shape,
 * and all of it only in its `seasons`, if it lists any.
 */
import { closestWord as closest, compileQuery, KEYWORDS, lex, parseBoolean, QueryError, TokStream, type Predicate, type Tok } from "./query.ts";
import { METRES, bufferLines, bufferShape, difference, inShape, intersection, shapeArea, strokeArea, union, type Line, type MultiPoly, type Pt, type Shape } from "./geometry.ts";
import { yearPointAt, yearPointId, yearPoints, type YearPoint } from "./almanac/seasons.ts";
import { compareValues, isAValue, knownValue, suggestValue } from "./environment.ts";
import { atTimeOfYear, ELEVATION, entryValues, resolveLocality, seasonalAttrs, shapeDist, zoneIndex, type Locality, type ZoneEntry } from "./locality.ts";
import type { Cursor } from "./time.ts";
import type { NoteRecord, VaultPath } from "./types.ts";
import type { Vault } from "./vault.ts";
import { planeOfSpace } from "./planes/planes.ts";
import { fieldEntries } from "./geography/fields.ts";
import { ruleAttrs, timedRuleAttrs } from "./geography/rules.ts";
import { cellAt, cellOf, gridOf, cellName } from "./geography/hex.ts";
import { cellRing } from "./edit/lines.ts";

// ---------- evaluation contexts ----------

/** One region computation: a space at a time, with a sampling grid and a memo of localities. */
export interface RegionCtx {
  vault: Vault;
  space: string;
  t: Cursor;
  /** The time of year being tried, when that isn't simply the one at `t`. */
  when?: YearPoint;
  /** The space's extent as a polygon (null: unknown, so nothing can be sampled). */
  universe: MultiPoly | null;
  /** Sampling grid step, in space units. */
  step: number;
  memo: Map<string, Locality>;
  /** Set when any part had to be sampled. */
  sampled: boolean;
}

type Answer = (w: YearPoint) => string;

interface WNode {
  test(l: Locality): boolean;
  /** The region where the node holds, inside `within` (null: the whole space) or a superset of that. */
  region(ec: RegionCtx, within: MultiPoly | null): MultiPoly;
  /** Can the region be computed without sampling here? */
  exact(ec: RegionCtx): boolean;
}

export type WhereQuery =
  | {
    ok: true; src: string; node: WNode; warnings: string[]; deps: VaultPath[]; attrs: string[];
    /** What its season and month terms answer at a time of year (it changes only when one of these does). */
    timed: Answer[];
    /** Notes whose range it uses. */
    ranges: VaultPath[];
    /** The warnings about seasons and months that the calendar doesn't have. */
    timeWarnings: string[];
    /** The place at a time of year, for a locality without a date. */
    at(l: Locality, when: YearPoint): Locality;
    /** The times of year to try when no date is set (empty: it doesn't depend on them). */
    inYear(t: Cursor): YearPoint[];
  }
  | { ok: false; src: string; error: string; at: number };

// ---------- geometry helpers ----------

const rect = (x0: number, y0: number, x1: number, y1: number): MultiPoly => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];

function polysBox(mp: MultiPoly): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of mp) for (const [x, y] of p[0] ?? []) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return x0 <= x1 && y0 <= y1 ? [x0, y0, x1, y1] : null;
}
const inMulti = (p: Pt, mp: MultiPoly) => inShape(p, { kind: "area", polys: mp });
const clip = (a: MultiPoly, within: MultiPoly | null) => (within ? intersection(a, within) : a);
const and2 = (a: MultiPoly | null, b: MultiPoly): MultiPoly => (a && a !== b ? intersection(a, b) : b);
const areaOf = (mp: MultiPoly) => shapeArea({ kind: "area", polys: mp });

const shapeBox = (s: Shape): [number, number, number, number] | null => polysBox(s.kind === "area" ? s.polys : [[s.lines.flat()]]);
const grow = (b: [number, number, number, number] | null, r: number): MultiPoly | null => (b ? rect(b[0] - r, b[1] - r, b[2] + r, b[3] + r) : null);

function universeOf(vault: Vault, space: string, t: Cursor): MultiPoly | null {
  const b = vault.spaceBounds(space);
  if (b) return rect(Math.min(b[0][0], b[1][0]), Math.min(b[0][1], b[1][1]), Math.max(b[0][0], b[1][0]), Math.max(b[0][1], b[1][1]));
  const zs = zoneIndex(vault, space, t).zones;
  if (!zs.length) return null;
  return rect(Math.min(...zs.map((z) => z.bbox[0])), Math.min(...zs.map((z) => z.bbox[1])), Math.max(...zs.map((z) => z.bbox[2])), Math.max(...zs.map((z) => z.bbox[3])));
}

export function regionCtx(vault: Vault, space: string, t: Cursor, step?: number, when?: YearPoint): RegionCtx {
  const universe = universeOf(vault, space, t);
  const b = universe ? polysBox(universe) : null;
  return { vault, space, t, when, universe, step: step ?? (b ? Math.max(b[2] - b[0], b[3] - b[1]) / 256 : 1), memo: memoFor(vault, space, t, when), sampled: false };
}

/** At most this many points per sampled part; the step grows to stay under it. */
const MAX_SAMPLES = 40000;

/** The points of `area` (or the whole space) where `test` holds, as merged grid cells clipped to `area`. */
function sample(ec: RegionCtx, area: MultiPoly | null, test: (l: Locality) => boolean): MultiPoly {
  const where = area ?? ec.universe;
  if (!where || !where.length) return [];
  const b = polysBox(where);
  if (!b) return [];
  ec.sampled = true;
  let step = ec.step;
  const cells = () => Math.ceil((b[2] - b[0]) / step) * Math.ceil((b[3] - b[1]) / step);
  while (cells() > MAX_SAMPLES) step *= 1.5;
  // align to a grid shared by every part of this computation, so localities are reused
  const ox = ec.universe ? polysBox(ec.universe)![0] : 0, oy = ec.universe ? polysBox(ec.universe)![1] : 0;
  const i0 = Math.floor((b[0] - ox) / step), i1 = Math.ceil((b[2] - ox) / step), k0 = Math.floor((b[1] - oy) / step), k1 = Math.ceil((b[3] - oy) / step);
  const rects: MultiPoly[] = [];
  for (let k = k0; k < k1; k++) {
    const y = oy + (k + 0.5) * step;
    let run = -1;
    for (let i = i0; i <= i1; i++) {
      let hit = false;
      if (i < i1) {
        const p: Pt = [ox + (i + 0.5) * step, y];
        if (inMulti(p, where)) {
          const key = `${p[0]},${p[1]}`;
          let l = ec.memo.get(key);
          if (!l) { l = resolveLocality(ec.vault, ec.space, p, ec.t, 0, { when: ec.when }); ec.memo.set(key, l); }
          hit = test(l);
        }
      }
      if (hit && run < 0) run = i;
      if (!hit && run >= 0) { rects.push(rect(ox + run * step, oy + k * step, ox + i * step, oy + (k + 1) * step)); run = -1; }
    }
  }
  if (!rects.length) return [];
  return intersection(union(rects), where);
}

/** A leaf term: an exact region when the data allows, else sampled inside an optional bound. */
function leaf(test: (l: Locality) => boolean, exactFn?: (ec: RegionCtx) => MultiPoly | null, bound?: (ec: RegionCtx) => MultiPoly | null): WNode {
  // the exact region is asked for twice (can it be exact? then: what is it?): build it once per computation
  const memo = new WeakMap<RegionCtx, MultiPoly | null>();
  const exact = exactFn && ((ec: RegionCtx) => { if (!memo.has(ec)) memo.set(ec, exactFn(ec)); return memo.get(ec)!; });
  return {
    test,
    exact: (ec) => !!exact && exact(ec) !== null,
    region(ec, within) {
      const e = exact?.(ec);
      if (e) return e;
      const b = bound?.(ec);
      return sample(ec, b ? and2(within, b) : within, test);
    },
  };
}
const NONE: WNode = { test: () => false, exact: () => true, region: () => [] };
const ALL: WNode = { test: () => true, exact: (ec) => !!ec.universe, region: (ec, within) => within ?? ec.universe ?? [] };

// ---------- painter: the most specific zone decides ----------

interface Painted { z: ZoneEntry; match: boolean }

/**
 * The region where the most specific of `zones` (smallest first, as the resolver orders them)
 * says yes, with `base` deciding outside all of them. Null when the zones can't be drawn exactly.
 */
function paint(ec: RegionCtx, zones: Painted[], base: boolean): MultiPoly | null {
  if (zones.some((p) => p.z.buffer > 0 || p.z.shape.kind !== "area")) return null;
  if (base && !ec.universe) return null;
  let r: MultiPoly = base ? ec.universe! : [];
  for (let i = zones.length - 1; i >= 0; i--) {
    const { z, match } = zones[i];
    if (z.shape.kind !== "area") continue;
    r = match ? union([r, z.shape.polys]) : difference(r, z.shape.polys);
  }
  return r;
}
/** Rough superset for sampling: boxes of the zones that say yes (null: anywhere, when the base says yes). */
function paintBound(zones: Painted[], base: boolean): MultiPoly | null {
  if (base) return null;
  const parts = zones.filter((p) => p.match).map((p) => grow([p.z.bbox[0], p.z.bbox[1], p.z.bbox[2], p.z.bbox[3]], p.z.buffer)!);
  return parts.length ? union(parts) : [];
}
const bySpecific = (a: ZoneEntry, b: ZoneEntry) => a.area - b.area || b.priority - a.priority || a.n.title.localeCompare(b.n.title);
const nested = (ec: RegionCtx) => !!ec.vault.spaceDef(ec.space).parent;
/** Does something besides zones and the default have a say about this attribute here? Then it has to be sampled. */
const fed = (ec: RegionCtx, attr: string) => ruleAttrs(ec.vault).has(attr) || fieldEntries(ec.vault, ec.space, ec.t).some((f) => f.attr === attr);
/** Is it the height of the ground that tells land from water, where nothing drawn does? */
const byHeight = (ec: RegionCtx) => ec.vault.spaceDef(ec.space).seaLevel !== undefined && (fed(ec, ELEVATION) || zoneIndex(ec.vault, ec.space, ec.t).zones.some((z) => z.provides.some((p) => p.attr === ELEVATION)));

// ---------- units ----------

function toSpaceUnits(vault: Vault, space: string, d: { v: number; unit?: string }): number {
  if (!d.unit) return d.v;
  const su = vault.spaceDef(space).units?.toLowerCase();
  const a = METRES[d.unit.toLowerCase()], b = su ? METRES[su] : undefined;
  return a && b ? (d.v * a) / b : d.v;
}

// ---------- compiling ----------

const FLAGS = ["land", "water", "sea", "lake", "coast", "island", "mainland", "river", "road"];
const TIME_WORDS = new Set(["active", "between", "during", "before", "after", "recurring", "occurring", "influenced"]);

const compiledCache = new WeakMap<Vault, { version: number; map: Map<string, WhereQuery> }>();

/** Compile everything anew (the rules turned out to depend on the time of year). */
export const forgetWhere = (vault: Vault) => { compiledCache.delete(vault); };

/** Compile a where-query against the vault's vocabulary and notes (cached per vault version). */
export function compileWhere(src: string, vault: Vault): WhereQuery {
  let c = compiledCache.get(vault);
  if (!c || c.version !== vault.version) { c = { version: vault.version, map: new Map() }; compiledCache.set(vault, c); }
  let q = c.map.get(src);
  if (!q) { q = compileFresh(src, vault); if (c.map.size > 2000) c.map.clear(); c.map.set(src, q); }
  return q;
}

function compileFresh(src: string, vault: Vault): WhereQuery {
  const voc = vault.environment;
  const warnings: string[] = [], deps = new Set<VaultPath>(), attrs = new Set<string>();
  const timed: Answer[] = [], ranges = new Set<VaultPath>(), timeWarnings: string[] = [];
  let toks: Tok[];
  try { toks = lex(src); } catch (e) { return { ok: false, src, error: (e as Error).message, at: (e as QueryError).at ?? 0 }; }
  if (!toks.length) return { ok: false, src, error: "the query is empty", at: 0 };
  const ts = new TokStream(toks, src);
  const peek = () => ts.peek();
  const isWord = (t: Tok | undefined, w: string) => ts.isWord(t, w);
  const fail = (msg: string, t?: Tok): never => ts.fail(msg, t ?? peek());

  const note = (what: string): VaultPath => {
    const t = ts.next();
    if (t?.k !== "link" && t?.k !== "str") return fail(`${what} needs a note, like ${what} [[Name]]`, t);
    const v = String(t.v);
    const p = vault.resolveLoose(v);
    if (!p) return fail(`${what}: no note "${v}"`, t);
    deps.add(p);
    return p;
  };
  const distance = (what: string): { v: number; unit?: string } => {
    const t = ts.next();
    if (t?.k === "num") return { v: t.v };
    const m = t?.k === "word" ? /^(\d+(?:\.\d+)?)([a-z]+)$/i.exec(t.v) : null;
    if (m) {
      if (!METRES[m[2].toLowerCase()]) fail(`unknown unit "${m[2]}" (use m, km, mi, ft or leagues, or a plain number in the map's units)`, t);
      return { v: Number(m[1]), unit: m[2] };
    }
    return fail(`${what} needs a distance, like within 20 of …`, t);
  };
  const value = (): string | number => {
    const t = ts.next();
    if (t?.k === "num") return t.v;
    if (t?.k === "word" || t?.k === "str") return String(t.v);
    if (t?.k === "link") return fail("attributes take values, not notes; use within [[…]] for a place", t);
    return fail("a value is missing", t);
  };
  const list = (): (string | number)[] => {
    if (peek()?.k !== "(") return [value()];
    ts.next();
    const out: (string | number)[] = [];
    while (peek() && peek()!.k !== ")") { out.push(value()); if (peek()?.k === ",") ts.next(); }
    if (peek()?.k !== ")") fail("a list is missing its closing )");
    ts.next();
    return out;
  };

  // ----- attributes -----
  const attrNode = (attr: string, pred: (x: string | number) => boolean): WNode => {
    attrs.add(attr);
    const def = voc.attributes.get(attr);
    const bySeason = seasonalAttrs(vault).has(attr);
    if (bySeason) timed.push(timedRuleAttrs(vault).has(attr) ? yearPointId : (w) => `${w.north?.name}|${w.south?.name}`);
    /** The seasons a zone is in: two when the equator runs through it and they differ. */
    const seasonsOf = (ec: RegionCtx, z: ZoneEntry): (string | undefined)[] => {
      const w = !bySeason ? undefined : ec.when ?? (ec.t === null ? undefined : yearPointAt(vault.calendars.default, ec.t));
      const eq = vault.spaceDef(ec.space).equator, n = w?.north?.name, s = w?.south?.name;
      if (n === s || eq === undefined || z.bbox[3] + z.buffer <= eq) return [n];
      return z.bbox[1] - z.buffer > eq ? [s] : [n, s];
    };
    const valueHere = (l: Locality) => l.attrs.get(attr)?.value;
    const test = (l: Locality) => { const v = valueHere(l); return v === undefined ? false : Array.isArray(v) ? v.some(pred) : pred(v); };
    const painted = (ec: RegionCtx): { zones: Painted[]; base: boolean; ok: boolean } => {
      const zs = zoneIndex(ec.vault, ec.space, ec.t).zones;
      const zones: Painted[] = [];
      let ok = true;
      const multi = !!def?.multi || def?.combine === "all";
      const rule = def?.combine ?? voc.combineDefault;
      if (!multi && rule !== "most-specific" && rule !== "priority") ok = false;
      for (const z of zs) {
        const pr = z.provides.find((p) => p.attr === attr);
        if (!pr) continue;
        const sets = seasonsOf(ec, z).map((s) => entryValues(ec.vault, z, attr, pr.key, ec.t, s)), vals = [...new Set(sets.flat())];
        if (!vals.length) continue;
        if (sets.length > 1 && sets[0].join("\u0000") !== sets[1].join("\u0000")) ok = false;
        if (vals.length > 1 && !multi) ok = false;
        zones.push({ z, match: vals.some(pred) });
      }
      zones.sort(rule === "priority" ? (a, b) => b.z.priority - a.z.priority || bySpecific(a.z, b.z) : (a, b) => bySpecific(a.z, b.z));
      const dv = voc.defaults[attr];
      return { zones, base: dv !== undefined && pred(dv), ok };
    };
    if (def?.secret && vault.player) return NONE;
    return leaf(test,
      (ec) => {
        if (nested(ec) || fed(ec, attr)) return null;
        const p = painted(ec);
        if (!p.ok) return null;
        if (def?.multi || def?.combine === "all") {
          // every containing zone's values count: the union of the zones that say yes
          const yes = p.zones.filter((x) => x.match);
          if (yes.some((x) => x.z.buffer > 0 || x.z.shape.kind !== "area")) return null;
          const inside = union(yes.map((x) => (x.z.shape as { polys: MultiPoly }).polys));
          if (!p.base) return inside;
          if (!ec.universe || p.zones.some((x) => x.z.buffer > 0 || x.z.shape.kind !== "area")) return null;
          return union([inside, difference(ec.universe, union(p.zones.map((x) => (x.z.shape as { polys: MultiPoly }).polys)))]);
        }
        return paint(ec, p.zones, p.base);
      },
      (ec) => { if (nested(ec) || fed(ec, attr)) return null; const p = painted(ec); return paintBound(p.zones, p.base); });
  };

  const checkAttr = (w: string, t: Tok): string => {
    if (voc.attributes.has(w)) return w;
    const s = closest(w, [...voc.attributes.keys()]);
    return fail(`"${w}" isn't an attribute in environment.yaml${s ? `; did you mean ${s}?` : ""}`, t);
  };
  const checkValue = (attr: string, v: string | number) => {
    const def = voc.attributes.get(attr);
    if (!def) return;
    if (def.type === "number") { if (typeof v !== "number") warnings.push(`${attr} is a number, but "${v}" isn't`); return; }
    if (!knownValue(voc, attr, String(v))) { const s = suggestValue(voc, attr, String(v)); warnings.push(`"${v}" isn't a known ${attr}${s ? `; did you mean ${s}?` : ""}`); }
  };
  const eq = (x: string | number, v: string | number) => (typeof x === "number" || typeof v === "number" ? Number(x) === Number(v) : x.toLowerCase() === v.toLowerCase());

  // ----- surface, islands, water -----
  const surfaceZones = (ec: RegionCtx, kinds: string[]) => zoneIndex(ec.vault, ec.space, ec.t).zones.filter((z) => kinds.includes(z.kind)).sort(bySpecific);
  const landNode = (want: "land" | "water"): WNode => leaf(
    (l) => l.surface?.value === want,
    (ec) => {
      if (nested(ec) || byHeight(ec)) return null;
      const zs = surfaceZones(ec, ["landmass", "island", "water"]);
      return paint(ec, zs.map((z) => ({ z, match: (z.kind === "water" ? "water" : "land") === want })), ec.vault.spaceDef(ec.space).surface === want);
    });
  const islandNode = (pred: (z: ZoneEntry) => boolean, test: (l: Locality) => boolean): WNode => leaf(test,
    (ec) => nested(ec) ? null : paint(ec, surfaceZones(ec, ["landmass", "island"]).map((z) => ({ z, match: pred(z) })), false),
    (ec) => nested(ec) ? null : paintBound(surfaceZones(ec, ["landmass", "island"]).map((z) => ({ z, match: pred(z) })), false));
  const waterKind = (kind: string): WNode => {
    const kindOf = (ec: RegionCtx, z: ZoneEntry) => ec.vault.time.valueAt(z.n, "water-kind", ec.t);
    const k = leaf((l) => l.water?.kind === kind,
      (ec) => nested(ec) ? null : paint(ec, surfaceZones(ec, ["water"]).map((z) => ({ z, match: kindOf(ec, z) === kind })), false),
      (ec) => nested(ec) ? null : paintBound(surfaceZones(ec, ["water"]).map((z) => ({ z, match: kindOf(ec, z) === kind })), false));
    return andNode([landNode("water"), k]);
  };

  // ----- distances -----
  const landRings = (ec: RegionCtx): Line[] | null => { const land = zoneIndex(ec.vault, ec.space, ec.t).land; return land ? land.flatMap((p) => p.map((r) => [...r, r[0]])) : null; };
  const nearCoast = (d: (ec: RegionCtx) => number, test: (l: Locality) => boolean): WNode => leaf(test,
    (ec) => { if (nested(ec)) return null; const r = landRings(ec); return r ? bufferLines(r, d(ec)) : []; },
    (ec) => { const land = zoneIndex(ec.vault, ec.space, ec.t).land; return land ? grow(polysBox(land), d(ec)) : []; });
  const lineKind = (kind: "river" | "road") => (ec: RegionCtx) => zoneIndex(ec.vault, ec.space, ec.t).lines.filter((x) => x.kind === kind);
  const nearLines = (kind: "river" | "road", d: (ec: RegionCtx) => number, test: (l: Locality) => boolean): WNode => leaf(test,
    (ec) => { if (nested(ec)) return null; const ls = lineKind(kind)(ec); const parts = ls.map((x) => bufferShape(x.shape, d(ec))); return parts.some((p) => p === null) ? null : parts.length ? union(parts as MultiPoly[]) : []; },
    (ec) => { const ls = lineKind(kind)(ec); return ls.length ? union(ls.map((x) => grow(shapeBox(x.shape), d(ec))!)) : []; });
  /** The note's shape (or place) in this locality's space at its time; parents are tried for nested spaces. */
  const distTo = (l: Locality, path: VaultPath): number => {
    for (let cur: Locality | undefined = l; cur; cur = cur.parent) {
      const n = vault.get(path);
      if (!n) return Infinity;
      const s = vault.shapeOn(n, cur.space, cur.time);
      if (s) return shapeDist(cur.at, s.shape);
      const pl = vault.placeOn(n, cur.space, cur.time);
      if (pl) return Math.hypot(pl.x - cur.at[0], pl.y - cur.at[1]);
    }
    return Infinity;
  };
  const geomIn = (ec: RegionCtx, path: VaultPath): Shape | Pt | null => {
    const n = ec.vault.get(path);
    if (!n || (ec.t !== null && !ec.vault.time.exists(n, ec.t))) return null;
    const s = ec.vault.shapeOn(n, ec.space, ec.t);
    if (s) return s.shape;
    const pl = ec.vault.placeOn(n, ec.space, ec.t);
    return pl ? [pl.x, pl.y] : null;
  };
  const nearNote = (path: VaultPath, d: (ec: RegionCtx) => number, dl: (l: Locality) => number): WNode => leaf(
    (l) => distTo(l, path) <= dl(l),
    (ec) => {
      const g = geomIn(ec, path);
      if (!g) return nested(ec) ? null : [];
      return Array.isArray(g) && typeof g[0] === "number" ? strokeArea([g as Pt], d(ec)) : bufferShape(g as Shape, d(ec));
    },
    (ec) => { const g = geomIn(ec, path); if (!g) return null; return Array.isArray(g) && typeof g[0] === "number" ? grow([g[0] as number, g[1] as number, g[0] as number, g[1] as number], d(ec)) : grow(shapeBox(g as Shape), d(ec)); });

  // ----- time of year -----
  /** Holds everywhere or nowhere at a time of year; with opposite seasons, that can differ across the equator. */
  const yearNode = (pred: (w: YearPoint, south: boolean) => boolean): WNode => {
    const cal = vault.calendars.default;
    timed.push((w) => `${Number(pred(w, false))}${Number(pred(w, true))}`);
    const holds = (when: YearPoint | undefined, t: Cursor, south: boolean) => { const w = when ?? (t === null ? undefined : yearPointAt(cal, t)); return !!w && pred(w, south); };
    const test = (l: Locality) => holds(l.when, l.time, !!l.south);
    /** The answer for the whole space, or null when it differs inside it. */
    const whole = (ec: RegionCtx): boolean | null => {
      const n = holds(ec.when, ec.t, false);
      if (n === holds(ec.when, ec.t, true)) return n;
      for (let s: string | undefined = ec.space, i = 0; s && i < 20; s = vault.spaceDef(s).parent, i++) if (vault.spaceDef(s).equator !== undefined) return null;
      return n;
    };
    return {
      test,
      exact: (ec) => { const a = whole(ec); return a === false || (!!ec.universe && (a === true || vault.spaceDef(ec.space).equator !== undefined)); },
      region(ec, within) {
        const a = whole(ec);
        if (a !== null) return a ? within ?? ec.universe ?? [] : [];
        const eq = vault.spaceDef(ec.space).equator, b = ec.universe && polysBox(ec.universe);
        if (eq === undefined || !b) return sample(ec, within, test);
        const y0 = holds(ec.when, ec.t, true) ? Math.max(eq, b[1]) : b[1], y1 = holds(ec.when, ec.t, false) ? Math.min(eq, b[3]) : b[3];
        return y1 > y0 ? clip(rect(b[0], y0, b[2], y1), within) : [];
      },
    };
  };
  const yearTerm = (what: "season" | "month", t: Tok): WNode => {
    const cal = vault.calendars.default, months = cal.def.months, seasons = cal.def.seasons ?? [];
    const example = what === "season" ? `season = ${quoteValue(seasons[0]?.name ?? "winter")}` : `month = ${quoteValue(months[0].name)}`;
    if (what === "season" && !seasons.length) return fail(`${cal.name} has no seasons yet; add them in Calendars`, t);
    const k = ts.next();
    const op = k?.k === "op" ? k.v : k?.k === "word" ? k.v.toLowerCase() : "";
    if (!["=", "!=", "is", "in"].includes(op)) return fail(`${what} takes =, != or in, like ${example}`, k ?? t);
    const wanted = new Set<string | number>();
    for (const v of op === "in" ? list() : [value()]) {
      const s = String(v).toLowerCase();
      const m = months.findIndex((x, i) => (typeof v === "number" ? i + 1 === v : x.name.toLowerCase() === s || x.short?.toLowerCase() === s));
      if (what === "season" ? seasons.some((x) => x.name.toLowerCase() === s) : m >= 0) { wanted.add(what === "season" ? s : m); continue; }
      const near = closest(String(v), (what === "season" ? seasons : months).map((x) => x.name));
      timeWarnings.push(`"${v}" isn't a ${what} of ${cal.name}${near ? `; did you mean ${near}?` : ""}`);
    }
    return yearNode((w, south) => wanted.has(what === "month" ? w.month : (south ? w.south : w.north)?.name.toLowerCase() ?? "") === (op !== "!="));
  };

  // ----- latitude, distance to the coast -----
  const COMPARE: Record<string, (a: number, b: number) => boolean> = { "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b, "=": (a, b) => a === b, "!=": (a, b) => a !== b };
  const measureTerm = (what: string, abs: boolean, t: Tok): WNode => {
    const k = ts.next(), op = k?.k === "op" ? k.v : "";
    if (!COMPARE[op]) return fail(`${what} compares with a number, like ${abs ? `abs(${what})` : what} > 60`, k ?? t);
    const v = value();
    if (typeof v !== "number") return fail(`${what} compares with a number`, t);
    const holds = (x: number | undefined) => x !== undefined && COMPARE[op](abs ? Math.abs(x) : x, v);
    if (what === "coast-distance") return leaf((l) => holds(l.coastDistance));
    return leaf((l) => holds(l.latitude), (ec) => {
      const { equator: eq, poleDistance: pd } = vault.spaceDef(ec.space), b = ec.universe && polysBox(ec.universe);
      if (nested(ec) || !b || op === "=" || op === "!=") return null;
      if (eq === undefined || !pd) return [];
      // bands of the map between the parallels where the answer changes
      const y = (lat: number) => eq - (lat / 90) * pd, cuts = [b[1], ...[v, ...(abs ? [-v] : [])].map(y).filter((c) => c > b[1] && c < b[3]).sort((p, q) => p - q), b[3]];
      return union(cuts.slice(1).flatMap((y1, i) => (holds(Math.max(-90, Math.min(90, ((eq - (cuts[i] + y1) / 2) / pd) * 90))) ? [rect(b[0], cuts[i], b[2], y1)] : [])));
    });
  };

  // ----- terms -----
  const term = (): WNode => {
    const t = peek();
    if (!t) return fail("the query ends too early");
    if (t.k === "str") return fail("where-queries have no text search; test attributes and places instead", t);
    if (t.k === "link") return fail("a note on its own doesn't say where; use within [[…]] or on [[…]]", t);
    if (t.k === "num") return fail("a number on its own doesn't say where", t);
    if (t.k !== "word") return fail(`unexpected "${src.slice(t.at, t.at + 2)}"`, t);
    const w = t.v, lw = w.toLowerCase();
    ts.next();
    const nextIsCompare = () => peek()?.k === "op" || isWord(peek(), "is") || isWord(peek(), "in");
    if (KEYWORDS.has(lw)) return fail(`"${w}" needs something on both sides`, t);
    if (TIME_WORDS.has(lw) && !nextIsCompare()) return fail(`"${w}" doesn't apply to a place: where-queries are tested at the time cursor`, t);

    if (lw === "season" || lw === "month") return yearTerm(lw, t);
    if (lw === "abs" && peek()?.k === "(") {
      const inner = ts.group("abs").trim().toLowerCase();
      return inner === "latitude" || inner === "coast-distance" ? measureTerm(inner, true, t) : fail("abs(…) takes latitude or coast-distance", t);
    }
    if ((lw === "latitude" || lw === "coast-distance") && !voc.attributes.has(w)) return measureTerm(lw, false, t);
    if (lw === "cell" && nextIsCompare() && !voc.attributes.has("cell")) {
      const k = ts.next()!, op = String((k as { v: unknown }).v).toLowerCase();
      if (!["=", "!=", "in", "is"].includes(op)) return fail("cell takes = or in, like cell in (0412, 0413)", k);
      const names = new Set((op === "in" ? list() : [value()]).map(cellName));
      const n = leaf((l) => { const g = gridOf(vault, l.space); return !!g && names.has(cellAt(g, l.at).label); }, (ec) => {
        const g = gridOf(vault, ec.space);
        return g ? [...names].flatMap((x) => { const c = cellOf(g, x); return c ? [[cellRing(g.kind, g.size, c.center)]] : []; }) : [];
      });
      return op === "!=" ? notNode(n) : n;
    }
    if (lw === "has") {
      const k = ts.next();
      if (k?.k !== "word" && k?.k !== "str") return fail("has needs an attribute, like has rainfall", k);
      return attrNode(checkAttr(String(k.v), k), () => true);
    }
    if (lw === "within" && !nextIsCompare()) {
      if (peek()?.k === "link" || peek()?.k === "str") {
        const path = note("within");
        return leaf(
          (l) => {
            for (let cur: Locality | undefined = l; cur; cur = cur.parent) {
              const n = vault.get(path), s = n ? vault.shapeOn(n, cur.space, cur.time) : undefined;
              if (s) return s.shape.kind === "area" && inShape(cur.at, s.shape) && (cur.time === null || vault.time.exists(n!, cur.time));
            }
            return false;
          },
          (ec) => {
            const g = geomIn(ec, path);
            if (g && !Array.isArray(g)) return g.kind === "area" ? g.polys : [];
            return nested(ec) ? null : [];
          });
      }
      const d = distance("within");
      if (!isWord(peek(), "of")) return fail('within needs "of": within 20 of [[Place]]');
      ts.next();
      const dist = (ec: RegionCtx) => toSpaceUnits(vault, ec.space, d), distL = (l: Locality) => toSpaceUnits(vault, l.space, d);
      const tgt = peek();
      if (tgt?.k === "link" || tgt?.k === "str") { const path = note("within … of"); return nearNote(path, dist, distL); }
      if (isWord(tgt, "coast")) { ts.next(); return nearCoast(dist, (l) => l.coastDistance !== undefined && Math.abs(l.coastDistance) <= distL(l)); }
      if (isWord(tgt, "river") || isWord(tgt, "road")) {
        ts.next();
        const kind = (tgt as { v: string }).v.toLowerCase() as "river" | "road";
        return nearLines(kind, dist, (l) => !!l[kind] && l[kind]!.distance <= distL(l));
      }
      if (isWord(tgt, "water")) {
        ts.next();
        const zonesNear = leaf((l) => zoneIndex(vault, l.space, l.time).zones.some((z) => z.kind === "water" && shapeDist(l.at, z.shape) <= distL(l)),
          (ec) => { const zs = surfaceZones(ec, ["water"]); const parts = zs.map((z) => bufferShape(z.shape, dist(ec))); return parts.some((p) => p === null) ? null : parts.length ? union(parts as MultiPoly[]) : []; },
          (ec) => { const zs = surfaceZones(ec, ["water"]); return zs.length ? union(zs.map((z) => grow([z.bbox[0], z.bbox[1], z.bbox[2], z.bbox[3]], dist(ec))!)) : []; });
        return orNode([landNode("water"), zonesNear,
          nearCoast(dist, (l) => l.coastDistance !== undefined && Math.abs(l.coastDistance) <= distL(l)),
          nearLines("river", dist, (l) => !!l.river && l.river.distance <= distL(l))]);
      }
      if (isWord(tgt, "any")) {
        ts.next();
        const inner = ts.group("any");
        const check = compileQuery(inner, vault.queryContext(null));
        if (!check.ok) return fail(`any(…): ${check.error}`, tgt);
        if (/\b(occurring|influenced|open)\b(?!\s*(=|!=|<|>|in\b))/.test(inner)) return fail("any(…) can't ask what is occurring, influenced or open: ranges don't follow single days", tgt);
        if (/\b(here|in-range)\b/.test(inner)) timed.push(yearPointId);   // these can ask about the time of year too
        const matching = (space: string, at: Cursor): Pt[] => {
          const q = compileQuery(inner, vault.queryContext(at));
          if (!q.ok) return [];
          return vault.placedAt(space, at, undefined, { allYear: true }).filter(({ n }) => q.test(n)).map(({ place }) => [place.x, place.y] as Pt);
        };
        return leaf(
          (l) => matching(l.space, l.time).some((p) => Math.hypot(p[0] - l.at[0], p[1] - l.at[1]) <= distL(l)),
          (ec) => { const ps = matching(ec.space, ec.t); return ps.length ? union(ps.map((p) => strokeArea([p], dist(ec)))) : nested(ec) ? null : []; },
          (ec) => { const ps = matching(ec.space, ec.t); return ps.length ? union(ps.map((p) => grow([p[0], p[1], p[0], p[1]], dist(ec))!)) : null; });
      }
      return fail("within N of needs [[a note]], coast, river, road, water or any(…)", tgt);
    }
    if (lw === "on" && !nextIsCompare()) {
      const path = note("on");
      const width = (at: Cursor) => { const n = vault.get(path); const b = n ? vault.time.valueAt(n, "buffer", at) : undefined; return typeof b === "number" && b > 0 ? b : voc.coastWidth; };
      return nearNote(path, (ec) => width(ec.t), (l) => width(l.time));
    }
    if (lw === "range" && !nextIsCompare()) {
      const path = note("range");
      ranges.add(path);
      return {
        test: (l) => !!matchNote(vault, path, l),
        exact: () => true,
        region: (ec) => rangeOf(vault, path, ec.space, ec.t, { step: ec.step, when: ec.when }).polys,
      };
    }
    if (lw === "ruled-by" && !nextIsCompare()) {
      const path = note("ruled-by");
      const rulerOf = (z: ZoneEntry, at: Cursor) => { const v = vault.time.valueAt(z.n, "ruler", at); const m = typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1] ?? v : undefined; return m ? vault.resolveLoose(m.trim()) : undefined; };
      const ruled = (ec: RegionCtx) => surfaceZones(ec, ["region"]).filter((z) => rulerOf(z, ec.t)).map((z) => ({ z, match: rulerOf(z, ec.t) === path }));
      return leaf((l) => { const r = l.regions.find((x) => x.ruler); return r?.ruler === path; },
        (ec) => nested(ec) ? null : paint(ec, ruled(ec), false),
        (ec) => paintBound(ruled(ec), false));
    }
    if (lw === "landmass" && (peek()?.k === "op")) {
      const op = (ts.next() as { v: string }).v;
      if (op !== "=" && op !== "!=") return fail("landmass takes = or !=, like landmass = [[The Western Continent]]", t);
      const path = note("landmass =");
      const n = islandNode((z) => z.n.path === path, (l) => l.landmass?.note === path);
      return op === "=" ? n : notNode(n);
    }
    if (lw === "island-size" && peek()?.k === "op") {
      const op = (ts.next() as { v: string }).v;
      const v = value();
      if (typeof v !== "number") return fail("island-size compares with a number (in the map's square units)", t);
      const cmp = (a: number) => (op === "<" ? a < v : op === "<=" ? a <= v : op === ">" ? a > v : op === ">=" ? a >= v : op === "=" ? a === v : a !== v);
      return islandNode((z) => z.kind === "island" && cmp(z.area), (l) => !!l.landmass?.island && cmp(l.landmass.area));
    }
    if (lw === "space" && peek()?.k === "op") {
      const op = (ts.next() as { v: string }).v;
      const v = String(value());
      if (op !== "=" && op !== "!=") return fail("space takes = or !=", t);
      const yes = (space: string) => (space === v) === (op === "=");
      return { test: (l) => yes(l.space), exact: (ec) => !!ec.universe || !yes(ec.space), region: (ec, within) => (yes(ec.space) ? within ?? ec.universe ?? [] : []) };
    }
    if (lw === "everywhere" && !nextIsCompare()) {
      // the whole of the world the main map is in, with the maps inside it; other planes aren't part of it
      const home = planeOfSpace(vault, vault.defaultSpace), yes = (space: string) => { const p = planeOfSpace(vault, space); return !p || p === home; };
      return { test: (l) => yes(l.space), exact: (ec) => !!ec.universe || !yes(ec.space), region: (ec, within) => (yes(ec.space) ? within ?? ec.universe ?? [] : []) };
    }
    if (FLAGS.includes(lw) && !nextIsCompare()) {
      switch (lw) {
        case "land": return landNode("land");
        case "water": return landNode("water");
        case "sea": case "lake": return waterKind(lw);
        case "island": return islandNode((z) => z.kind === "island", (l) => !!l.landmass?.island);
        case "mainland": return andNode([landNode("land"), notNode(islandNode((z) => z.kind === "island", (l) => !!l.landmass?.island))]);
        case "coast": return nearCoast(() => voc.coastWidth, (l) => l.coast);
        case "river": case "road": {
          const kind = lw as "river" | "road";
          const width = () => voc.coastWidth;
          return nearLines(kind, width, (l) => !!l[kind] && l[kind]!.distance <= width());
        }
      }
    }
    // attribute comparisons
    if (nextIsCompare()) {
      const attr = checkAttr(w, t);
      const def = voc.attributes.get(attr)!;
      if (isWord(peek(), "is")) {
        ts.next();
        const v = value();
        checkValue(attr, v);
        return attrNode(attr, (x) => typeof x === "string" && typeof v === "string" ? isAValue(voc, attr, x, v) || x.toLowerCase() === v.toLowerCase() : eq(x, v));
      }
      if (isWord(peek(), "in")) {
        ts.next();
        const vs = list();
        vs.forEach((v) => checkValue(attr, v));
        return attrNode(attr, (x) => vs.some((v) => eq(x, v)));
      }
      const op = (ts.next() as { v: string }).v;
      const v = value();
      checkValue(attr, v);
      if (op === "=") return attrNode(attr, (x) => eq(x, v));
      if (op === "!=") return notNode(attrNode(attr, (x) => eq(x, v)));
      const holds = (c: number) => (op === "<" ? c < 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : c >= 0);
      if (def.type === "number") {
        if (typeof v !== "number") return fail(`${attr} is a number: compare it with one, like ${attr} ${op} 100`, t);
        return attrNode(attr, (x) => typeof x === "number" && holds(x - v));
      }
      if (!def.order) return fail(`${attr} has no order in environment.yaml, so ${op} can't compare it; use is or =`, t);
      return attrNode(attr, (x) => { const c = compareValues(voc, attr, String(x), String(v)); return c !== undefined && holds(c); });
    }
    if (voc.attributes.has(w)) return fail(`${w} needs a comparison, like ${w} is …, or has ${w}`, t);
    for (const [a, def] of voc.attributes) if (def.parents.has(w)) return fail(`"${w}" on its own isn't a term; did you mean ${a} is ${w}?`, t);
    const s = closest(w, [...FLAGS, "everywhere", "season", "month", "latitude", "coast-distance", "cell", ...voc.attributes.keys()]);
    return fail(`"${w}" isn't a where-query term${s ? `; did you mean ${s}?` : ""}`, t);
  };

  try {
    const node = parseBoolean<WNode>(ts, term, { and: andNode, or: orNode, not: notNode });
    const q = {
      ok: true as const, src, node, warnings: [...warnings, ...timeWarnings], deps: [...deps], attrs: [...attrs], timed, ranges: [...ranges], timeWarnings,
      at: (l: Locality, when: YearPoint) => atTimeOfYear(vault, l, when),
      inYear: (t: Cursor) => distinctTimes(vault, queryAnswers(vault, q, t, new Set())),
    };
    return q;
  } catch (e) {
    if (e instanceof QueryError) return { ok: false, src, error: e.message, at: e.at };
    throw e;
  }
}

function andNode(xs: WNode[]): WNode {
  return {
    test: (l) => xs.every((x) => x.test(l)),
    exact: (ec) => xs.every((x) => x.exact(ec)),
    region(ec, within) {
      // exact parts first: they narrow where the sampled parts need to look
      const order = [...xs].sort((a, b) => Number(b.exact(ec)) - Number(a.exact(ec)));
      let acc: MultiPoly | null = within;
      for (const x of order) {
        const r = x.region(ec, acc);
        acc = and2(acc, r);
        if (!acc.length) return [];
      }
      return acc ?? ec.universe ?? [];
    },
  };
}
function orNode(xs: WNode[]): WNode {
  return {
    test: (l) => xs.some((x) => x.test(l)),
    exact: (ec) => xs.every((x) => x.exact(ec)),
    region: (ec, within) => union(xs.map((x) => x.region(ec, within))),
  };
}
function notNode(x: WNode): WNode {
  return {
    test: (l) => !x.test(l),
    exact: (ec) => !!ec.universe && x.exact(ec),
    region(ec, within) {
      const all = within ?? ec.universe;
      return all ? difference(all, x.region(ec, within)) : [];
    },
  };
}

/** Does the compiled query hold at this locality? */
export function testWhere(q: WhereQuery, l: Locality): boolean {
  if (!q.ok) return false;
  const times = l.time === null && !l.when ? q.inYear(null) : [];
  return times.length ? times.some((when) => q.node.test(q.at(l, when))) : q.node.test(l);
}

// ---------- the time of year ----------

/** Everything a query asks about the time of year, also through the ranges it uses. */
function queryAnswers(vault: Vault, q: WhereQuery, t: Cursor, seen: Set<VaultPath>): Answer[] {
  return q.ok ? [...q.timed, ...q.ranges.flatMap((p) => rangeAnswers(vault, p, t, seen))] : [];
}
/** The same for a note's whole distribution in force at t. */
function rangeAnswers(vault: Vault, path: VaultPath, t: Cursor, seen = new Set<VaultPath>()): Answer[] {
  if (seen.has(path)) return [];
  const c = cacheFor(vault), top = !seen.size, key = `${path}\u0000${bucket(vault, t)}`;
  const hit = c.answers.get(key);
  if (hit) return hit;
  seen.add(path);
  const n = vault.get(path), d = n && distributionOf(vault, n, t);
  const out = d ? [...d.clauses.map((x) => x.q), ...d.exclude.map((x) => x.q), ...(d.seasons ? [d.seasons] : [])].flatMap((q) => queryAnswers(vault, q, t, seen)) : [];
  if (top) { if (c.answers.size > 2000) c.answers.clear(); c.answers.set(key, out); }   // deeper ones may have stopped at a cycle
  return out;
}
/** One time of year for each different set of answers. */
function distinctTimes(vault: Vault, answers: Answer[]): YearPoint[] {
  if (!answers.length) return [];
  const out = new Map<string, YearPoint>();
  for (const w of yearPoints(vault.calendars.default)) { const k = answers.map((a) => a(w)).join(" "); if (!out.has(k)) out.set(k, w); }
  return [...out.values()];
}

/** The whole of a space, as far as its extent is known. */
export const spaceArea = (vault: Vault, space: string, t: Cursor): MultiPoly => universeOf(vault, space, t) ?? [];

/** Two dates with the same key give these queries the same answers: nothing dated changes between them, nor what they ask about the time of year. */
export function whereKey(vault: Vault, queries: WhereQuery[], t: Cursor): string {
  const now = t === null ? undefined : yearPointAt(vault.calendars.default, t), answers = now ? queries.flatMap((q) => queryAnswers(vault, q, t, new Set())) : [];
  return `${bucket(vault, t)}\u0000${answers.map((a) => a(now!)).join(" ")}`;
}

/** Where the query holds in `space` at `t`, clipped to the space's extent. */
export function whereRegion(q: WhereQuery, vault: Vault, space: string, t: Cursor, opts: { step?: number } = {}): { polys: MultiPoly; sampled: boolean } {
  if (!q.ok) return { polys: [], sampled: false };
  const times: (YearPoint | undefined)[] = t === null ? q.inYear(t) : [];
  const parts = (times.length ? times : [undefined]).map((when) => {
    const ec = regionCtx(vault, space, t, opts.step, when);
    const r = q.node.region(ec, null);
    return { polys: ec.universe ? intersection(r, ec.universe) : r, sampled: ec.sampled };
  });
  return parts.length === 1 ? parts[0] : { polys: union(parts.map((p) => p.polys)), sampled: parts.some((p) => p.sampled) };
}

// ---------- distributions ----------

export const FOUND_IN = "found-in";
export const NOT_FOUND_IN = "not-found-in";
/** With `found-in`: only in these seasons. */
export const SEASONS = "seasons";

export interface DistClause { src: string; abundance: string; q: WhereQuery }
export interface Distribution {
  note: NoteRecord;
  /** The clauses in force at t ([] when the note doesn't exist then, or found-in is empty). */
  clauses: DistClause[];
  exclude: { src: string; q: WhereQuery }[];
  /** The note's own area, unioned with the clauses' range (at the default abundance). */
  explicit?: { space: string; polys: MultiPoly };
  /** Its `seasons`, as a query: nothing is found outside them. */
  seasons?: WhereQuery;
  abundance: string;
}

const hasKey = (n: NoteRecord, key: string) => key in n.data || Object.keys(n.data).some((k) => k.startsWith(key + "@"));

/** Notes that say where they're found (cached per vault version). */
export function distributionNotes(vault: Vault): NoteRecord[] {
  const c = distCache.get(vault);
  if (c && c.version === vault.version && c.notes) return c.notes;
  const notes = [...vault.notes.values()].filter((n) => hasKey(n, FOUND_IN)).sort((a, b) => a.title.localeCompare(b.title));
  cacheFor(vault).notes = notes;
  return notes;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter((x): x is string => typeof x === "string" && !!x.trim());

/** Split "[rare] biome = mangrove" into its abundance and query. */
export function splitClause(s: string): { abundance?: string; src: string } {
  const m = /^\s*\[(?!\[)([^\]]+)\]\s*([\s\S]*)$/.exec(s);
  return m ? { abundance: m[1].trim(), src: m[2] } : { src: s };
}

/** `seasons: [spring, summer]` as a where-query. */
export const seasonsQuery = (names: string[]) => `season in (${names.map((s) => `"${s.trim().replace(/"/g, "'")}"`).join(", ")})`;

export function distributionOf(vault: Vault, n: NoteRecord, t: Cursor): Distribution | undefined {
  if (!hasKey(n, FOUND_IN)) return undefined;
  const ab = vault.time.valueAt(n, "abundance", t);
  const abundance = typeof ab === "string" && ab ? ab : "common";
  const d: Distribution = { note: n, clauses: [], exclude: [], abundance };
  if (t !== null && !vault.time.exists(n, t)) return d;
  for (const raw of strings(vault.time.valueAt(n, FOUND_IN, t))) {
    const { abundance: a, src } = splitClause(raw);
    d.clauses.push({ src, abundance: a ?? abundance, q: compileWhere(src, vault) });
  }
  for (const src of strings(vault.time.valueAt(n, NOT_FOUND_IN, t))) d.exclude.push({ src, q: compileWhere(src, vault) });
  const only = strings(vault.time.valueAt(n, SEASONS, t));
  if (only.length) d.seasons = compileWhere(seasonsQuery(only), vault);
  const s = vault.shapeAt(n, t);
  if (s && s.shape.kind === "area") d.explicit = { space: s.space, polys: s.shape.polys };
  return d;
}

/** Lower is more abundant; unknown words sort after the vocabulary's list. */
export function abundanceRank(vault: Vault, a: string): number {
  const i = vault.environment.abundance.indexOf(a);
  return i < 0 ? vault.environment.abundance.length : i;
}

export interface DistMatch { note: VaultPath; abundance: string; clause: string }

const active = new Set<VaultPath>();

/** Is the note's subject found at this locality? The best (most abundant) matching clause. */
export function matchNote(vault: Vault, path: VaultPath, l: Locality): DistMatch | undefined {
  const n = vault.get(path);
  if (!n || active.has(path)) return undefined;   // a cycle of range [[…]] terms matches nothing
  if (l.time === null && !l.when) {
    // no date: found here at some time of year, at its most abundant
    const times = distinctTimes(vault, rangeAnswers(vault, path, null));
    if (times.length) return times.map((when) => matchNote(vault, path, atTimeOfYear(vault, l, when))).filter((m) => !!m).sort((a, b) => abundanceRank(vault, a.abundance) - abundanceRank(vault, b.abundance))[0];
  }
  const d = distributionOf(vault, n, l.time);
  if (!d) return undefined;
  active.add(path);
  try {
    if (d.seasons?.ok && !testWhere(d.seasons, l)) return undefined;
    if (d.exclude.some((x) => testWhere(x.q, l))) return undefined;
    let best: DistMatch | undefined;
    for (const c of d.clauses) {
      if (!testWhere(c.q, l)) continue;
      if (!best || abundanceRank(vault, c.abundance) < abundanceRank(vault, best.abundance)) best = { note: path, abundance: c.abundance, clause: c.src };
    }
    if (!best && d.explicit && d.explicit.space === l.space && inShape(l.at, { kind: "area", polys: d.explicit.polys })) best = { note: path, abundance: d.abundance, clause: "its own area" };
    return best;
  } finally { active.delete(path); }
}

/** Everything found at this locality, most abundant first, then by title. */
export function matchHere(vault: Vault, l: Locality): DistMatch[] {
  const out: DistMatch[] = [];
  for (const n of distributionNotes(vault)) { const m = matchNote(vault, n.path, l); if (m) out.push(m); }
  return out.sort((a, b) => abundanceRank(vault, a.abundance) - abundanceRank(vault, b.abundance) || vault.get(a.note)!.title.localeCompare(vault.get(b.note)!.title));
}

export interface Range {
  /** By abundance, most abundant first; each level excludes the ones above it. */
  levels: { abundance: string; polys: MultiPoly }[];
  polys: MultiPoly;
  area: number;
  /** Part of it was sampled on a grid (its edges follow the grid there). */
  sampled: boolean;
  /** Clauses that don't compile. */
  errors: string[];
  ms: number;
}

interface DistCache { /** The points sampled so far, for the few times asked about last: every range of a space uses the same grid. */ points: Map<string, RegionCtx["memo"]>; version: number; notes?: NoteRecord[]; ranges: Map<string, Range>; answers: Map<string, Answer[]>; moments?: number[] }
const distCache = new WeakMap<Vault, DistCache>();
function cacheFor(vault: Vault): DistCache {
  let c = distCache.get(vault);
  if (!c || c.version !== vault.version) { c = { version: vault.version, points: new Map(), ranges: new Map(), answers: new Map() }; distCache.set(vault, c); }
  return c;
}

function memoFor(vault: Vault, space: string, t: Cursor, when?: YearPoint): RegionCtx["memo"] {
  const c = cacheFor(vault), key = `${space}\u0000${t}\u0000${JSON.stringify(when ?? null)}`;
  let m = c.points.get(key);
  if (!m) { if (c.points.size >= 4) c.points.delete(c.points.keys().next().value!); m = new Map(); c.points.set(key, m); }
  return m;
}

/** Ranges only change where some input changes: the interval of t between those dates is the cache key. */
function bucket(vault: Vault, t: Cursor): string {
  if (t === null) return "timeless";
  const c = cacheFor(vault);
  if (!c.moments) c.moments = [...new Set(vault.time.moments(vault.notes.values()).concat([...vault.notes.values()].flatMap((n) => { const s = vault.time.noteTime(n); return [s.from, s.to].filter(Number.isFinite); })))].sort((a, b) => a - b);
  const m = c.moments;
  let lo = 0, hi = m.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (m[mid] <= t) lo = mid + 1; else hi = mid; }
  // a value starting exactly at a moment belongs to the interval after it
  return String(lo);
}

/**
 * The range of a note's distribution in one space at one time (cached until the vault changes).
 * Timeless, or with `yearRound`, it is everywhere the note is found at some time of year.
 */
export function rangeOf(vault: Vault, path: VaultPath, space: string, t: Cursor, opts: { step?: number; when?: YearPoint; yearRound?: boolean } = {}): Range {
  const c = cacheFor(vault);
  // dates split the cache by what the season and month terms answer then
  const answers = rangeAnswers(vault, path, t), allYear = !opts.when && (t === null || !!opts.yearRound);
  const now = opts.when ?? (t === null ? undefined : yearPointAt(vault.calendars.default, t));
  const season = !answers.length ? "" : allYear ? "year" : answers.map((a) => a(now!)).join(" ");
  const key = `${path}\u0000${space}\u0000${bucket(vault, t)}\u0000${opts.step ?? ""}\u0000${season}`;
  const hit = c.ranges.get(key);
  if (hit) return hit;
  const empty: Range = { levels: [], polys: [], area: 0, sampled: false, errors: [], ms: 0 };
  const n = vault.get(path);
  if (!n || active.has(path)) return empty;
  const t0 = Date.now();
  const d = distributionOf(vault, n, t);
  if (!d) return empty;
  active.add(path);
  try {
    const errors: string[] = [];
    const byLevel = new Map<string, MultiPoly[]>();
    const add = (a: string, p: MultiPoly) => { if (!p.length) return; if (!byLevel.has(a)) byLevel.set(a, []); byLevel.get(a)!.push(p); };
    for (const cl of d.clauses) if (!cl.q.ok) errors.push(`${cl.src}: ${cl.q.error}`);
    for (const x of d.exclude) if (!x.q.ok) errors.push(`not-found-in ${x.src}: ${x.q.error}`);
    if (d.seasons && !d.seasons.ok) errors.push(`seasons: ${d.seasons.error}`);
    const only = d.seasons?.ok ? d.seasons.node : null;
    const times: (YearPoint | undefined)[] = allYear ? distinctTimes(vault, answers) : [];
    let universe: MultiPoly | null = null, sampled = false;
    for (const when of times.length ? times : [opts.when]) {
      const ec = regionCtx(vault, space, t, opts.step, when);
      const region = (node: WNode) => (only ? andNode([node, only]) : node).region(ec, null);
      const found = d.clauses.flatMap((cl) => (cl.q.ok ? [{ a: cl.abundance, p: region(cl.q.node) }] : []));
      const own = d.explicit;
      if (own && own.space === space) found.push({ a: d.abundance, p: region({ test: () => true, exact: () => true, region: () => own.polys }) });
      let excl: MultiPoly = [];
      for (const x of d.exclude) if (x.q.ok) excl = union([excl, x.q.node.region(ec, null)]);
      for (const { a, p } of found) add(a, excl.length && p.length ? difference(p, excl) : p);
      universe = ec.universe;
      sampled ||= ec.sampled;
    }
    const levels: Range["levels"] = [];
    let covered: MultiPoly = [];
    for (const a of [...byLevel.keys()].sort((x, y) => abundanceRank(vault, x) - abundanceRank(vault, y))) {
      let p = union(byLevel.get(a)!);
      if (universe) p = intersection(p, universe);
      p = difference(p, covered);
      if (!p.length) continue;
      levels.push({ abundance: a, polys: p });
      covered = union([covered, p]);
    }
    const polys = levels.length === 1 ? levels[0].polys : union(levels.map((l) => l.polys));
    const r: Range = { levels, polys, area: areaOf(polys), sampled, errors, ms: Date.now() - t0 };
    if (c.ranges.size > 400) c.ranges.clear();
    c.ranges.set(key, r);
    return r;
  } finally { active.delete(path); }
}

/** Which regions a range touches, with the share of the range inside each ("Thessan Isles 92%"). */
export function rangeRegions(vault: Vault, range: Range, space: string, t: Cursor): { note: VaultPath; share: number }[] {
  if (!range.area) return [];
  const out: { note: VaultPath; share: number }[] = [];
  for (const z of zoneIndex(vault, space, t).zones) {
    if (z.kind !== "region" || z.shape.kind !== "area") continue;
    const a = areaOf(intersection(range.polys, z.shape.polys));
    if (a > range.area * 0.005) out.push({ note: z.n.path, share: a / range.area });
  }
  return out.sort((a, b) => b.share - a.share);
}

// ---------- the bridges into note filters (GEOGRAPHY.md §6.3) ----------

/** Where a note is: its place, or the label point of its area, at t. */
function locationOf(vault: Vault, n: NoteRecord, t: Cursor): { space: string; p: Pt } | undefined {
  return vault.locationOf(n, t);
}

/** `here(…)` for the filter language: the where-query tested at each note's location. */
export function herePredicate(vault: Vault, src: string, t: Cursor): Predicate | string {
  const q = compileWhere(src, vault);
  if (!q.ok) return q.error;
  return (n) => { const at = locationOf(vault, n, t); return !!at && testWhere(q, vault.locality(at.space, at.p, t)); };
}

/** `in-range [[Y]]` for the filter language. */
export function inRangePredicate(vault: Vault, target: string, t: Cursor): Predicate | string {
  const path = vault.resolveLoose(target);
  if (!path) return `in-range: no note "${target}"`;
  const n = vault.get(path)!;
  if (!hasKey(n, FOUND_IN)) return `in-range: ${n.title} has no ${FOUND_IN}`;
  return (x) => { const at = locationOf(vault, x, t); return !!at && !!matchNote(vault, path, vault.locality(at.space, at.p, t)); };
}

// ---------- building a query from a locality (Copy as query) ----------

export interface QueryPart { id: string; text: string; on: boolean }

/** Terms describing a locality, most useful first; the caller chooses which to keep. */
export function localityQueryParts(vault: Vault, l: Locality): QueryPart[] {
  const voc = vault.environment;
  const parts: QueryPart[] = [];
  const name = (p: VaultPath) => vault.get(p)?.title ?? p;
  if (l.landmass?.island) parts.push({ id: "island", text: "island", on: true });
  else if (l.surface?.value === "land" && l.landmass) parts.push({ id: "mainland", text: "mainland", on: false });
  if (l.surface?.value === "water") parts.push({ id: "water", text: l.water?.kind === "sea" || l.water?.kind === "lake" ? l.water.kind : "water", on: true });
  if (l.coast) parts.push({ id: "coast", text: "coast", on: false });
  for (const [attr, v] of l.attrs) {
    if (v.source.kind === "default") continue;
    const def = voc.attributes.get(attr);
    if (Array.isArray(v.value)) { for (const x of v.value) parts.push({ id: `${attr}=${x}`, text: `${attr} is ${quoteValue(x)}`, on: false }); continue; }
    if (typeof v.value === "number") { parts.push({ id: attr, text: `${attr} >= ${v.value}`, on: false }); continue; }
    // the broader taxonomy level reads better as a range ("biome is jungle", not tropical-jungle)
    const path = def ? [v.value, ...(def.parents.get(v.value) ? [def.parents.get(v.value)!] : [])] : [v.value];
    const pick = path.length > 1 && valueDepthOf(vault, attr, v.value) >= 2 ? path[1] : path[0];
    parts.push({ id: attr, text: `${attr} is ${quoteValue(pick)}`, on: attr === "biome" || attr === "terrain" });
  }
  const top = l.regions.filter((r) => !r.via);
  if (top.length) parts.push({ id: "within", text: `within [[${name(top[top.length - 1].note)}]]`, on: true });
  if (top.length > 1) parts.push({ id: "within-small", text: `within [[${name(top[0].note)}]]`, on: false });
  if (l.season) parts.push({ id: "season", text: `season = ${quoteValue(l.season.name)}`, on: false });
  if (l.landmass && !l.landmass.via) parts.push({ id: "landmass", text: `landmass = [[${name(l.landmass.note)}]]`, on: false });
  return parts;
}
const valueDepthOf = (vault: Vault, attr: string, v: string) => { const def = vault.environment.attributes.get(attr); let d = 0; for (let c = def?.parents.get(v); c !== undefined && d < 50; c = def!.parents.get(c)) d++; return d; };
const quoteValue = (v: string) => (/^[\w\-/.]+$/.test(v) && !KEYWORDS.has(v.toLowerCase()) ? v : `"${v.replace(/"/g, "'")}"`);
