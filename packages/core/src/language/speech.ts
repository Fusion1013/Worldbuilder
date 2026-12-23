/**
 * Where languages are spoken (LANGUAGES.md §3.6), at one point (a language profile) and over a whole
 * map (speech cells). Both follow the same rules, so the map and the inspector agree:
 *
 * - A language's `spoken-in` clauses are where-queries with an optional share and role in front:
 *   `[majority native] within [[Aldor]]`, `[trade] within 15 of [[The Salt Road]]`. Its own area
 *   shape counts too, and `not-spoken-in` takes away. `official-in` makes it official in those places.
 * - A place's `languages` lists what is spoken there: `"[[Aldic]] 70% native"`, commonest first.
 * - The most specific place that says who speaks natively decides that alone. Queries fill in where
 *   no place does. For the other roles, the place's list and the queries add up.
 *
 * Each entry of `languages` is one text rather than three parallel lists: dated versions
 * (`languages@1036`) and entries players don't get can't then shift shares to the wrong language.
 */
import { difference, inShape, intersection, shapeArea, union, type MultiPoly, type Pt } from "../geometry.ts";
import { areaAt } from "../scenario.ts";
import type { Locality } from "../locality.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { compileWhere, splitClause, spaceArea, testWhere, whereKey, whereRegion, type WhereQuery } from "../where.ts";
import { isLanguage, languageIndex, linkedNote, spokenNatively } from "./languages.ts";

export const SPOKEN_IN = "spoken-in";
export const NOT_SPOKEN_IN = "not-spoken-in";
export const OFFICIAL_IN = "official-in";
/** On a place: the languages spoken there. */
export const LANGUAGES = "languages";

export const SPEECH_ROLES = ["native", "vernacular", "official", "trade", "liturgical", "literary", "secret"] as const;
export type SpeechRole = (typeof SPEECH_ROLES)[number];
/** Share words and what they stand for, in percent; `speech-shares` in config.yaml changes or adds some. */
export const SHARE_WORDS: Record<string, number> = { all: 100, dominant: 90, majority: 60, common: 35, minority: 15, rare: 3 };

/** The vernacular is what people grow up with: it shares the ground with native speech. */
export const roleGroup = (r: SpeechRole): SpeechRole => (r === "vernacular" ? "native" : r);

export interface SpeechWords { share?: number; roles: SpeechRole[]; unknown: string[] }
/** "70% native", "majority official", "trade": a share, and one or more roles (native when none is given). */
export function parseSpeech(vault: Vault, text: string): SpeechWords {
  const out: SpeechWords = { roles: [], unknown: [] }, words = { ...SHARE_WORDS, ...vault.config.speechShares };
  for (const w of text.toLowerCase().split(/[\s,]+/).filter(Boolean)) {
    const pct = /^(\d+(?:\.\d+)?)%?$/.exec(w);
    if (pct && Number(pct[1]) <= 100) out.share = Number(pct[1]);
    else if (Object.hasOwn(words, w)) out.share = words[w];
    else if ((SPEECH_ROLES as readonly string[]).includes(w)) { if (!out.roles.includes(w as SpeechRole)) out.roles.push(w as SpeechRole); }
    else out.unknown.push(w);
  }
  if (!out.roles.length) out.roles.push("native");
  return out;
}

/** Said with several uses, a share is the native speakers': in "30% native official", everyone deals with the official language. */
const shareOf = (w: SpeechWords, role: SpeechRole) => (roleGroup(role) !== "native" && w.roles.some((r) => roleGroup(r) === "native") ? undefined : w.share);

const ENTRY = /^\s*(\[\[[^\]]+\]\])\s*(.*)$/;
/** One entry of `languages`: its link, and the words after it. */
export const splitEntry = (v: unknown): { link: string; words: string } | undefined => { const m = typeof v === "string" ? ENTRY.exec(v) : null; return m ? { link: m[1], words: m[2].trim() } : undefined; };

export interface SpeechSource { kind: "query" | "shape" | "official" | "place" | "spread"; note: VaultPath; key: string; /** The clause that holds. */ clause?: string }
export interface Spoken {
  lang: VaultPath;
  role: SpeechRole;
  /** Percent, as given; none when only the language is. */
  share?: number;
  /** Percent worked out for drawing and sorting: native ones add up to at most 100. */
  weight: number;
  source: SpeechSource;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter((x): x is string => typeof x === "string" && !!x.trim());
const byTitle = (vault: Vault) => (a: Spoken, b: Spoken) => b.weight - a.weight || vault.get(a.lang)!.title.localeCompare(vault.get(b.lang)!.title);

/** Is this a place that can say what is spoken there? People and factions have `languages` of their own, which aren't about an area. */
const saysWhere = (vault: Vault, n: NoteRecord) => !["language", "character", "faction"].some((t) => vault.schemas.isA(n.type, t));

/** Languages with native speakers only while they have some; the others while they exist. */
const holds = (vault: Vault, lang: NoteRecord, role: SpeechRole, t: Cursor) => (roleGroup(role) === "native" ? spokenNatively(vault, lang, t) : t === null || vault.time.exists(lang, t));

/** What a place's own `languages` say at t. */
export function placeLanguages(vault: Vault, n: NoteRecord, t: Cursor): Spoken[] {
  if (!saysWhere(vault, n)) return [];
  const out: Spoken[] = [];
  for (const raw of strings(vault.time.valueAt(n, LANGUAGES, t))) {
    const e = splitEntry(raw), lang = e && linkedNote(vault, e.link), ln = lang ? vault.get(lang) : undefined;
    if (!e || !lang || !ln || !isLanguage(vault, ln)) continue;
    const w = parseSpeech(vault, e.words);
    for (const role of w.roles) if (holds(vault, ln, role, t) && !out.some((x) => x.lang === lang && x.role === role)) out.push({ lang, role, share: shareOf(w, role), weight: 0, source: { kind: "place", note: n.path, key: LANGUAGES } });
  }
  return out;
}

interface Clause { lang: VaultPath; role: SpeechRole; share?: number; q?: WhereQuery; /** An area of its own, on one map. */ on?: { space: string; polys: MultiPoly }; source: SpeechSource }
interface Speech { clauses: Clause[]; exclude: WhereQuery[] }

interface Spreading { note: NoteRecord; lang: VaultPath }
/** Spread notes that carry a language (`language: "[[Aldic]]"`). */
function spreadsOf(vault: Vault): Spreading[] {
  const c = cacheOf(vault);
  return (c.spreads ??= [...vault.notes.values()].flatMap((note) => { const l = "language" in note.data && vault.schemas.isA(note.type, "spread") ? linkedNote(vault, note.data.language) : undefined; return l && isLanguage(vault, vault.get(l)!) ? [{ note, lang: l }] : []; }));
}
/** How far along a spread is: areas move in this many steps, so that playing it doesn't work out every frame. */
const SPREAD_STEPS = 60;
function spreadDay(vault: Vault, s: Spreading, t: Cursor): number | undefined {
  const c = vault.scenarioFor(s.note)?.compiled;
  if (t === null || !c) return undefined;
  const from = c.clock.world(0), to = c.clock.world(c.end);
  // it stays where it got to
  return t < from ? undefined : t >= to || to <= from ? to : from + (Math.floor(((t - from) / (to - from)) * SPREAD_STEPS) / SPREAD_STEPS) * (to - from);
}
/** The ground a spread note has carried its language to at t. */
function spreadClause(vault: Vault, s: Spreading, t: Cursor): Clause | undefined {
  const info = vault.scenarioFor(s.note), c = info?.compiled, at = spreadDay(vault, s, t);
  if (at === undefined || !c || !info.space) return undefined;
  const polys = c.areas.flatMap((a) => areaAt(a, c.clock.fromWorld(at))?.polys ?? []);
  return polys.length ? { lang: s.lang, role: "native", share: parseSpeech(vault, String(s.note.data.share ?? "")).share, on: { space: info.space, polys: c.areas.length > 1 ? union([polys]) : polys }, source: { kind: "spread", note: s.note.path, key: "scenario" } } : undefined;
}
const spreadKey = (vault: Vault, t: Cursor) => spreadsOf(vault).map((s) => spreadDay(vault, s, t) ?? "").join();

/** What a language's own note says about where it is spoken at t. */
function speechOf(vault: Vault, n: NoteRecord, t: Cursor): Speech {
  const out: Speech = { clauses: [], exclude: [] };
  for (const raw of strings(vault.time.valueAt(n, SPOKEN_IN, t))) {
    const { abundance, src } = splitClause(raw), w = parseSpeech(vault, abundance ?? ""), q = compileWhere(src, vault);
    for (const role of w.roles) if (q.ok && holds(vault, n, role, t)) out.clauses.push({ lang: n.path, role, share: shareOf(w, role), q, source: { kind: "query", note: n.path, key: SPOKEN_IN, clause: src } });
  }
  if (holds(vault, n, "official", t)) for (const raw of strings(vault.time.valueAt(n, OFFICIAL_IN, t))) {
    const p = linkedNote(vault, raw), pn = p ? vault.get(p) : undefined;
    if (!pn) continue;
    // a power's official language holds in everything it rules
    const src = `${["faction", "character"].some((x) => vault.schemas.isA(pn.type, x)) ? "ruled-by" : "within"} [[${p!.replace(/\.md$/i, "")}]]`, q = compileWhere(src, vault);
    if (q.ok) out.clauses.push({ lang: n.path, role: "official", q, source: { kind: "official", note: n.path, key: OFFICIAL_IN, clause: src } });
  }
  if (holds(vault, n, "native", t)) out.clauses.push({ lang: n.path, role: "native", source: { kind: "shape", note: n.path, key: "shape" } });   // counts only if it has an area
  if (holds(vault, n, "native", t)) for (const s of spreadsOf(vault)) if (s.lang === n.path) { const c = spreadClause(vault, s, t); if (c) out.clauses.push(c); }
  for (const src of strings(vault.time.valueAt(n, NOT_SPOKEN_IN, t))) { const q = compileWhere(src, vault); if (q.ok) out.exclude.push(q); }
  return out;
}

/**
 * Weights that add up to at most 100. Shares over 100 together are scaled down; those not given take
 * what is left, evenly, or (in a list that goes from common to rare) each twice the next.
 */
function weigh<T extends { share?: number }>(xs: T[], ranked: boolean): (T & { weight: number })[] {
  const given = xs.reduce((a, x) => a + (x.share ?? 0), 0), open = xs.filter((x) => x.share === undefined).length, k = given > 100 ? 100 / given : 1, left = Math.max(0, 100 - given);
  let i = 0;
  return xs.map((x) => ({ ...x, weight: x.share !== undefined ? x.share * k : ranked ? (left * 2 ** (open - 1 - i++)) / (2 ** open - 1) : left / open }));
}

/** Of several clauses for one language, the largest share counts. */
const larger = (a: number | undefined, b: number | undefined) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));
function best(xs: Spoken[]): Spoken[] {
  const out = new Map<string, Spoken>();
  for (const x of xs) { const k = x.lang, y = out.get(k); if (!y || (y.share !== x.share && larger(y.share, x.share) === x.share)) out.set(k, x); }
  return [...out.values()];
}

// ---------- one point ----------

export interface LanguageProfile {
  /** Who grew up speaking what, commonest first. */
  native: Spoken[];
  /** Percent of people whose native language nothing says. */
  other: number;
  /** Everything else, by role. */
  roles: { role: SpeechRole; spoken: Spoken[] }[];
}

/** The regions a place says it is in, by its `region` links, nearest first. */
function regionsOf(vault: Vault, n: NoteRecord, t: Cursor): NoteRecord[] {
  const out: NoteRecord[] = [];
  for (let p = linkedNote(vault, vault.time.valueAt(n, "region", t)); p; ) {
    const r = vault.get(p)!;
    if (r === n || out.includes(r)) break;
    if (t === null || vault.time.exists(r, t)) out.push(r);
    p = linkedNote(vault, vault.time.valueAt(r, "region", t));
  }
  return out;
}

/**
 * What places say, most specific first: the note itself, areas round the point, then the regions it links
 * to (a nation needs no border for its towns to speak its languages), then what the map sits in.
 */
function placeLevels(vault: Vault, l: Pick<Locality, "space" | "at" | "time" | "parent">, note?: VaultPath): Spoken[][] {
  const out: Spoken[][] = [], n = note ? vault.get(note) : undefined;
  if (n) out.push(placeLanguages(vault, n, l.time));
  for (const a of placeAreas(vault, l.space, l.time)) if (a.n !== n && inShape(l.at, { kind: "area", polys: a.polys })) out.push(a.spoken);
  if (n && saysWhere(vault, n)) for (const r of regionsOf(vault, n, l.time)) out.push(placeLanguages(vault, r, l.time));
  if (l.parent) out.push(...placeLevels(vault, l.parent, vault.anchorNote(l.space)?.path));
  return out.filter((x) => x.length);
}

/** The languages at a locality. `note`: the marker there, whose own list comes first. */
export function languageProfile(vault: Vault, l: Locality, note?: VaultPath): LanguageProfile {
  const levels = placeLevels(vault, l, note), queries: Spoken[] = [];
  for (const { note: n } of languageIndex(vault).byPath.values()) {
    const s = speechOf(vault, n, l.time);
    if (!s.clauses.length || s.exclude.some((q) => testWhere(q, l))) continue;
    for (const c of s.clauses) if (c.on ? inOn(c.on, l) : c.q ? testWhere(c.q, l) : inOwnArea(vault, n, l)) queries.push({ lang: c.lang, role: c.role, share: c.share, weight: 0, source: c.source });
  }
  const inGroup = (xs: Spoken[], g: SpeechRole) => xs.filter((x) => roleGroup(x.role) === g);
  const of = (g: SpeechRole): Spoken[] => {
    const said = levels.map((x) => inGroup(x, g)).find((x) => x.length);
    if (g === "native" && said) return weigh(best(said), true);
    return weigh(best([...(said ?? []), ...inGroup(queries, g).filter((x) => !said?.some((y) => y.lang === x.lang))]), false);
  };
  const native = of("native").sort(byTitle(vault));
  return {
    native, other: native.length ? Math.max(0, Math.round((100 - native.reduce((a, x) => a + x.weight, 0)) * 10) / 10) : 0,
    roles: SPEECH_ROLES.filter((r) => roleGroup(r) === r && r !== "native").map((role) => ({ role, spoken: of(role).sort(byTitle(vault)) })).filter((x) => x.spoken.length),
  };
}

function inOn(on: { space: string; polys: MultiPoly }, l: Locality): boolean { for (let c: Locality | undefined = l; c; c = c.parent) if (c.space === on.space) return inShape(c.at, { kind: "area", polys: on.polys }); return false; }
function inOwnArea(vault: Vault, n: NoteRecord, l: Locality): boolean {
  for (let cur: Locality | undefined = l; cur; cur = cur.parent) { const s = vault.shapeOn(n, cur.space, cur.time); if (s) return inShape(cur.at, s.shape); }
  return false;
}

// ---------- the whole map ----------

const size = (p: MultiPoly) => shapeArea({ kind: "area", polys: p });
interface PlaceArea { n: NoteRecord; polys: MultiPoly; spoken: Spoken[] }

interface Cache { version: number; places: Map<string, PlaceArea[]>; cells: Map<string, SpeechCell[]>; points: Map<string, SpeechPoint[]>; spreads?: Spreading[] }
const caches = new WeakMap<Vault, Cache>();
function cacheOf(vault: Vault): Cache {
  let c = caches.get(vault);
  if (!c || c.version !== vault.version) caches.set(vault, c = { version: vault.version, places: new Map(), cells: new Map(), points: new Map() });
  return c;
}
const keep = <T>(m: Map<string, T>, k: string, make: () => T): T => { let v = m.get(k); if (v === undefined) { if (m.size > 200) m.clear(); m.set(k, v = make()); } return v; };
/** Nothing here changes between two dated changes. */
const span = (vault: Vault, space: string, t: Cursor) => `${space}\u0000${whereKey(vault, [], t)}`;
export const mayList = (n: NoteRecord) => LANGUAGES in n.data || Object.keys(n.data).some((k) => k.startsWith(LANGUAGES + "@"));

/** Places with an area on this map that say what is spoken there, smallest first. */
function placeAreas(vault: Vault, space: string, t: Cursor): PlaceArea[] {
  return keep(cacheOf(vault).places, span(vault, space, t), () => {
    const out: (PlaceArea & { area: number })[] = [];
    for (const n of vault.notes.values()) {
      if (!mayList(n) || (t !== null && !vault.time.exists(n, t))) continue;
      const spoken = placeLanguages(vault, n, t), s = spoken.length ? vault.shapeOn(n, space, t) : undefined;
      if (s?.shape.kind === "area") out.push({ n, polys: s.shape.polys, spoken, area: size(s.shape.polys) });
    }
    return out.sort((a, b) => a.area - b.area || a.n.title.localeCompare(b.n.title));
  });
}

export interface CellLang { lang: VaultPath; share?: number; weight: number }
/** Part of the map where the same languages are spoken, in the same shares. */
export interface SpeechCell { polys: MultiPoly; langs: CellLang[] }

interface Patch { lang: VaultPath; share?: number; polys: MultiPoly }

const boxOf = (mp: MultiPoly) => { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of mp) for (const [x, y] of p[0] ?? []) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; return b; };
const apart = (a: MultiPoly, b: MultiPoly) => { const p = boxOf(a), q = boxOf(b); return p[0] >= q[2] || q[0] >= p[2] || p[1] >= q[3] || q[1] >= p[3]; };

/** Cut overlapping patches into cells that don't overlap. */
function overlay(patches: Patch[], least: number): { polys: MultiPoly; on: Patch[] }[] {
  let cells: { polys: MultiPoly; on: Patch[] }[] = [];
  const real = (p: MultiPoly) => p.filter((x) => size([x]) > least);
  for (const p of patches) {
    let rest = p.polys;
    const next: typeof cells = [];
    for (const c of cells) {
      if (apart(c.polys, p.polys)) { next.push(c); continue; }
      const both = real(intersection(c.polys, p.polys)), only = real(difference(c.polys, p.polys));
      if (both.length) next.push({ polys: both, on: [...c.on, p] });
      if (only.length) next.push({ polys: only, on: c.on });
      rest = difference(rest, c.polys);
    }
    rest = real(rest);
    if (rest.length) next.push({ polys: rest, on: [p] });
    cells = next;
  }
  return cells;
}

const joined = (parts: MultiPoly[]) => (parts.length === 1 ? parts[0] : union(parts));

/** The map divided by who speaks what in a role, at t. Cells don't overlap; where nothing is said there is none. */
export function speechCells(vault: Vault, space: string, t: Cursor, role: SpeechRole = "native"): SpeechCell[] {
  const speech = [...languageIndex(vault).byPath.values()].map((l) => ({ n: l.note, s: speechOf(vault, l.note, t) }));
  const queries = speech.flatMap(({ s }) => [...s.clauses.flatMap((c) => (c.q ? [c.q] : [])), ...s.exclude]);
  return keep(cacheOf(vault).cells, `${space}\u0000${role}\u0000${whereKey(vault, queries, t)}\u0000${spreadKey(vault, t)}`, () => {
    const mine = (xs: Spoken[]) => xs.filter((x) => roleGroup(x.role) === role), all = spaceArea(vault, space, t), least = (all.length ? size(all) : 1) * 1e-7;
    const region = (q: WhereQuery) => whereRegion(q, vault, space, t).polys;

    // places first: the smallest one that says anything decides
    const said: { polys: MultiPoly; spoken: Spoken[] }[] = [];
    let covered: MultiPoly = [];
    for (const a of placeAreas(vault, space, t)) {
      const spoken = mine(a.spoken);
      if (!spoken.length) continue;
      const polys = covered.length ? difference(a.polys, covered) : a.polys;
      if (polys.length) said.push({ polys, spoken });
      covered = joined([covered, a.polys].filter((x) => x.length));
    }
    // a town's own map: what the town says holds all over it
    if (vault.spaceDef(space).parent && all.length) {
      const b = boxOf(all), l = vault.locality(space, [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], t);
      const round = l.parent ? placeLevels(vault, l.parent, vault.anchorNote(space)?.path).map(mine).find((x) => x.length) : undefined;
      if (round) { const polys = covered.length ? difference(all, covered) : all; if (polys.length) said.push({ polys, spoken: round }); covered = all; }
    }

    // then what the languages say of themselves; native speech only where no place did
    const patches: Patch[] = [];
    for (const { n, s } of speech) {
      const cs = s.clauses.filter((c) => roleGroup(c.role) === role);
      if (!cs.length) continue;
      const own = (): MultiPoly => { const x = vault.shapeOn(n, space, t); return x?.shape.kind === "area" ? (all.length ? intersection(x.shape.polys, all) : x.shape.polys) : []; };
      const found = cs.map((c) => ({ share: c.share, polys: c.on ? (c.on.space !== space ? [] : all.length ? intersection(c.on.polys, all) : c.on.polys) : c.q ? region(c.q) : own() })).filter((x) => x.polys.length);
      if (!found.length) continue;
      const out = [...s.exclude.map(region), ...(role === "native" ? [covered] : [])].filter((x) => x.length);
      // one language's own clauses can overlap: the largest share is drawn
      let done: MultiPoly = out.length ? joined(out) : [];
      for (const f of found.sort((a, b) => (b.share ?? -1) - (a.share ?? -1))) {
        const polys = done.length ? difference(f.polys, done) : f.polys;
        if (polys.length) patches.push({ lang: n.path, share: f.share, polys });
        done = done.length ? union([done, f.polys]) : f.polys;
      }
    }
    const cells: SpeechCell[] = [];
    if (role === "native") {
      for (const x of said) cells.push({ polys: x.polys, langs: weigh(best(x.spoken), true) });
      for (const c of overlay(patches, least)) cells.push({ polys: c.polys, langs: weigh(c.on, false).map(({ lang, share, weight }) => ({ lang, share, weight })) });
    } else {
      // a place's word on a language beats that language's own
      const listed = said.flatMap((x) => best(x.spoken).map((s) => ({ lang: s.lang, share: s.share, polys: x.polys })));
      const rest = patches.flatMap((p) => { const over = listed.filter((x) => x.lang === p.lang), polys = over.length ? difference(p.polys, joined(over.map((x) => x.polys))) : p.polys; return polys.length ? [{ ...p, polys }] : []; });
      for (const c of overlay([...listed, ...rest], least)) cells.push({ polys: c.polys, langs: weigh(c.on, false).map(({ lang, share, weight }) => ({ lang, share, weight })) });
    }
    const title = (p: VaultPath) => vault.get(p)?.title ?? p;
    // the same mix in several places is one cell
    const same = new Map<string, SpeechCell[]>();
    for (const c of cells) {
      c.langs = c.langs.map(({ lang, share, weight }) => ({ lang, share, weight })).sort((a, b) => b.weight - a.weight || title(a.lang).localeCompare(title(b.lang)));
      const k = c.langs.map((l) => `${l.lang}:${l.weight.toFixed(2)}`).join("|");
      same.set(k, [...(same.get(k) ?? []), c]);
    }
    return [...same.values()].map((cs) => ({ langs: cs[0].langs, polys: joined(cs.map((c) => c.polys)) }));
  });
}

export interface SpeechPoint { note: VaultPath; at: Pt; langs: CellLang[] }
/** Places without an area here that say what is spoken in them, and towns whose region does. */
export function speechPoints(vault: Vault, space: string, t: Cursor, role: SpeechRole = "native"): SpeechPoint[] {
  return keep(cacheOf(vault).points, `${span(vault, space, t)}\u0000${role}`, () => {
    const areas = new Set(placeAreas(vault, space, t).map((a) => a.n));
    return vault.placedAt(space, t).flatMap(({ n, place }) => {
      const town = vault.schemas.isA(n.type, "city"), at: Pt = [place.x, place.y];
      if (areas.has(n) || (!town && !mayList(n))) return [];
      const levels = town ? placeLevels(vault, { space, at, time: t }, n.path) : [placeLanguages(vault, n, t)];
      const said = levels.map((x) => x.filter((y) => roleGroup(y.role) === role)).find((x) => x.length) ?? [];
      const langs = weigh(best(said), true).map(({ lang, share, weight }) => ({ lang, share, weight })).sort((a, b) => b.weight - a.weight);
      return langs.length ? [{ note: n.path, at, langs }] : [];
    });
  });
}

export type SpeechMode = "dominant" | "all" | "family";
/** One filled area of the Languages layer. */
export interface SpeechFill {
  key: string;
  /** The language or family it is named after. */
  note: VaultPath;
  color: string;
  polys: MultiPoly;
  /** Every language's band in it, in percent of the ground (`all`); what is missing stays bare. */
  bands: { note: VaultPath; color: string; weight: number }[];
}

/** What to draw: the commonest language, every language, or the commonest family. With `only`, one language alone. */
export function speechFills(vault: Vault, cells: SpeechCell[], mode: SpeechMode, only?: VaultPath): SpeechFill[] {
  const { byPath, familyColors } = languageIndex(vault), out = new Map<string, SpeechFill & { parts: MultiPoly[] }>();
  for (const c of cells) {
    let bands = c.langs.filter((l) => byPath.has(l.lang)).map((l) => ({ note: l.lang, color: byPath.get(l.lang)!.color, weight: l.weight }));
    if (only) bands = bands.filter((b) => b.note === only);
    else if (mode === "family") {
      const sum = new Map<VaultPath, number>();
      for (const b of bands) { const f = byPath.get(b.note)!.family; sum.set(f, (sum.get(f) ?? 0) + b.weight); }
      bands = [...sum].map(([note, weight]) => ({ note, color: familyColors.get(note)!, weight })).sort((a, b) => b.weight - a.weight);
    }
    if (!bands.length) continue;
    const key = only || mode === "all" ? bands.map((b) => `${b.note}:${b.weight.toFixed(2)}`).join("|") : bands[0].note;
    const f = out.get(key);
    if (f) f.parts.push(c.polys);
    else out.set(key, { key, note: bands[0].note, color: bands[0].color, polys: [], bands: only || mode === "all" ? bands : [{ ...bands[0], weight: 100 }], parts: [c.polys] });
  }
  return [...out.values()].map(({ parts, ...f }) => ({ ...f, polys: joined(parts) }));
}

/** Everywhere one language is spoken on a map, in any role: for its own note and the Languages list. */
export function spokenArea(vault: Vault, lang: VaultPath, space: string, t: Cursor): { polys: MultiPoly; area: number; places: number } {
  const parts: MultiPoly[] = [], places = new Set<VaultPath>();
  for (const role of SPEECH_ROLES) {
    if (roleGroup(role) !== role) continue;
    for (const c of speechCells(vault, space, t, role)) if (c.langs.some((l) => l.lang === lang)) parts.push(c.polys);
    for (const p of speechPoints(vault, space, t, role)) if (p.langs.some((l) => l.lang === lang)) places.add(p.note);
  }
  const polys = parts.length ? joined(parts) : [];
  return { polys, area: size(polys), places: places.size };
}

// ---------- what is wrong with it ----------

const wordsHelp = (vault: Vault) => `a share (70% or ${Object.keys({ ...SHARE_WORDS, ...vault.config.speechShares }).join(", ")}) and roles (${SPEECH_ROLES.join(", ")})`;

/** Hints for a note's language properties, for the properties form and Checks. */
export function languageIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  const out: { key: string; message: string }[] = [], title = (p: VaultPath) => vault.get(p)?.title ?? p;
  if (isLanguage(vault, n)) {
    for (const [key, v] of Object.entries(n.data)) if (key.split("@")[0] === SPOKEN_IN) for (const raw of strings(v)) {
      const { unknown } = parseSpeech(vault, splitClause(raw).abundance ?? "");
      if (unknown.length) out.push({ key, message: `[${unknown.join(" ")}] isn't known; before the query goes ${wordsHelp(vault)}` });
    }
    const seen = new Set<VaultPath>([n.path]);
    for (let p = languageIndex(vault).byPath.get(n.path)?.parent; p; p = languageIndex(vault).byPath.get(p)?.parent) {
      if (p === n.path) { out.push({ key: "descends-from" in n.data ? "descends-from" : "dialect-of", message: `${n.title} comes from itself, through ${[...seen].slice(1).map(title).join(", ")}` }); break; }
      if (seen.has(p)) break;
      seen.add(p);
    }
    return out;
  }
  if (!saysWhere(vault, n) || !mayList(n)) return out;
  for (const [key, v] of Object.entries(n.data)) {
    if (key.split("@")[0] !== LANGUAGES) continue;
    // a dated list is checked at its date, the plain one now
    const at = key.includes("@") ? vault.time.noteTime(n).changes.get(LANGUAGES)?.find((c) => c.key === key)?.day ?? null : vault.present();
    let sum = 0;
    for (const raw of strings(v)) {
      const e = splitEntry(raw), p = e && linkedNote(vault, e.link), ln = p ? vault.get(p) : undefined;
      if (!e || !ln || !isLanguage(vault, ln)) continue;   // the schema's own check says so
      const w = parseSpeech(vault, e.words);
      if (w.unknown.length) out.push({ key, message: `${ln.title}: "${w.unknown.join(" ")}" isn't known; after the link goes ${wordsHelp(vault)}` });
      const native = w.roles.some((r) => roleGroup(r) === "native");
      if (native) sum += w.share ?? 0;
      if (native && !spokenNatively(vault, ln, at)) out.push({ key, message: `${ln.title} has no native speakers then, so it isn't shown` });
    }
    if (sum > 100) out.push({ key, message: `native shares add up to ${sum}%; they are scaled down to 100%` });
  }
  return out;
}
