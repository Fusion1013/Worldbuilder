/**
 * The filter query language shared by the map, explorer and search (design §7.6).
 *
 *   type in (city, town) and population >= 10000
 *   tag:faction/red or ruler = [[Queen Isra]]
 *   region = [[Aldor]]          linksTo [[The Silver Concord]]
 *   not map-hidden and "harbor" part-of [[The Salt War]]   participant [[Queen Isra]]
 *   has population              secret          placed
 *
 *   active   between 0900 and 1040   during [[The Salt War]]   before 1040   after 1040-03
 *
 * Words next to each other are joined with `and`. A bare word matches a note whose property of
 * that name is set (`map-hidden`), or whose title, aliases, tags or text contain it.
 * With a time cursor, property comparisons use the value at the cursor (`ruler = [[Queen Isra]]`
 * matches Varn in 1040 but not in 1020), and `active` means "exists at the cursor". `recurring` is a
 * note whose date repeats, and `occurring` one that takes place at the cursor (never with no date set);
 * `on-plane = [[Name]]` is a note on a map of that plane, or a place that says it is there.
 * `influenced` is a note the sky does something to then (sky.yaml); `open` is a portal that is open then.
 * `dated(season = winter)` is a note whose own date fits (conditions: almanac/when.ts); a year alone never does.
 *
 *   ancestor-of [[Elmira]]   descendant-of [[Rodion]] and alive   kin-of [[Vanya]] depth 2
 *   related-to [[Aleks]] via parent, spouse depth 3   allied-with [[House Dorofei]]   path [[A]] to [[B]]
 *
 *   speaks [[Thessan]]   understands [[Marcher]] >= 50   spoken-here [[Aldic]]   language-share [[Aldic]] > 50
 *   descends-from [[Old Aldic]]   family = [[Erathic languages]]
 *
 * Relations are read at the time cursor, and any relation kind's words work with hyphens
 * (`married-to`, `vassal-of`).
 * `within [[Aldor]]` is geometric: inside Aldor's border (its shape at the cursor).
 */
import { splitLink } from "./links.ts";
import type { NoteRecord } from "./types.ts";

export interface QueryContext {
  /** Link target -> note path. */
  resolve(target: string): string | undefined;
  /** Type inheritance from schemas. */
  isA(type: string, base: string): boolean;
  isSecret(n: NoteRecord): boolean;
  /** Time: without it, time terms are errors and properties use their plain value. */
  time?: QueryTime;
  /** Geometry: without it, `within` is an error. */
  geo?: QueryGeo;
  /** The environment (GEOGRAPHY.md §6.3): without it, `here(…)` and `in-range` are errors. */
  env?: QueryEnv;
  /** Languages (LANGUAGES.md §13.7): without it, language terms are errors. */
  lang?: QueryLanguages;
  /** Relations (RELATIONS.md §10.5): without it, relation terms are errors. */
  rel?: QueryRelations;
}

/** Sets of note paths, read when the query is tested (never while it is compiled). */
export interface QueryRelations {
  /** The kind id a word names, or undefined. */
  kind(word: string): string | undefined;
  related(path: string, kinds: string[] | undefined, depth: number): Set<string>;
  ancestors(path: string, depth: number): Set<string>;
  descendants(path: string, depth: number): Set<string>;
  /** Relatives by blood, within `depth` steps. */
  kin(path: string, depth: number): Set<string>;
  /** The notes on the shortest chain between two notes, both included; empty when there is none. */
  path(a: string, b: string): Set<string>;
  /** `allied-with`, `vassal-of`: who stands in that relation to a note, or undefined when no kind says it so. */
  words(word: string): ((path: string) => Set<string>) | undefined;
}

/** Who and what speaks a language (a note path); read when the query is tested. */
export interface QueryLanguages {
  isLanguage(path: string): boolean;
  /** People and groups who know it well enough to talk. */
  speaks(n: NoteRecord, lang: string): boolean;
  /** How much of it someone follows, 0–100. */
  follows(n: NoteRecord, lang: string): number;
  /** The share of people who grow up with it at a place, 0–100; undefined where it isn't spoken. */
  share(n: NoteRecord, lang: string): number | undefined;
  /** Languages that come from it, at any distance. */
  descends(n: NoteRecord, lang: string): boolean;
  /** The family a language is in. */
  family(n: NoteRecord): string | undefined;
}

export interface QueryEnv {
  /** `here(where-query)`: a predicate on notes, tested at each note's location, or an error. */
  here(whereSrc: string): Predicate | string;
  /** `in-range [[Y]]`: notes located inside Y's distribution, or an error. */
  inRange(target: string): Predicate | string;
}

export interface QueryGeo {
  /** Is the note inside the region's area (region = note path)? */
  within(n: NoteRecord, region: string): boolean;
  hasShape(region: string): boolean;
}

export interface QueryTime {
  /** World day, or null for timeless. */
  cursor: number | null;
  /** Does its date repeat, and does it take place at the cursor? */
  recurring(n: NoteRecord): boolean;
  occurring(n: NoteRecord): boolean;
  /** Is it a portal that is open at the cursor (planes/portals.ts)? */
  open(n: NoteRecord): boolean;
  /** A link to the plane it is on (planes/planes.ts). */
  plane(n: NoteRecord): string | undefined;
  /** Under an influence of the sky at the cursor (almanac/influences.ts), or an error. */
  influenced(): Predicate | string;
  /** `dated(season = winter)`: notes whose own date fits a condition, or an error. */
  dated(whenSrc: string): Predicate | string;
  /** Existence span of a note in world days (±Infinity for open ends). */
  span(n: NoteRecord): [number, number];
  /** Span of the note a link points to. */
  spanOf(target: string): [number, number] | undefined;
  /** Value of a property at the cursor. */
  valueAt(n: NoteRecord, key: string): unknown;
  /** Days a date covers, or an error. */
  parse(text: string): [number, number] | string;
}

export type Predicate = (n: NoteRecord) => boolean;
export type CompiledQuery = { ok: true; test: Predicate; empty: boolean } | { ok: false; error: string; at: number };

export type Tok =
  | { k: "("; at: number } | { k: ")"; at: number } | { k: ","; at: number }
  | { k: "op"; v: string; at: number }
  | { k: "link"; v: string; at: number }
  | { k: "str"; v: string; at: number }
  | { k: "num"; v: number; at: number }
  | { k: "word"; v: string; at: number };

export class QueryError extends Error {
  at: number;
  constructor(msg: string, at: number) { super(msg); this.at = at; }
}

export function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "-" && src[i + 1] === "-") { while (i < src.length && src[i] !== "\n") i++; continue; }   // comment
    if (c === "(" || c === ")" || c === ",") { out.push({ k: c, at: i } as Tok); i++; continue; }
    const op = /^(>=|<=|!=|=|<|>)/.exec(src.slice(i));
    if (op) { out.push({ k: "op", v: op[1], at: i }); i += op[1].length; continue; }
    if (src.startsWith("[[", i)) {
      const end = src.indexOf("]]", i);
      if (end < 0) throw new QueryError("a link is missing its closing ]]", i);
      out.push({ k: "link", v: splitLink(src.slice(i + 2, end)).target, at: i });
      i = end + 2; continue;
    }
    if (c === '"' || c === "'") {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new QueryError("a quote isn't closed", i);
      out.push({ k: "str", v: src.slice(i + 1, end), at: i });
      i = end + 1; continue;
    }
    const num = /^-?\d+(\.\d+)?(?![\w-])/.exec(src.slice(i));
    if (num) { out.push({ k: "num", v: Number(num[0]), at: i }); i += num[0].length; continue; }
    const w = /^[^\s()",=<>!']+/.exec(src.slice(i));
    if (w) { out.push({ k: "word", v: w[0], at: i }); i += w[0].length; continue; }
    throw new QueryError(`unexpected "${c}"`, i);
  }
  return out;
}

/** A token cursor shared by the filter language and where-queries (GEOGRAPHY.md §6.2). */
export class TokStream {
  i = 0;
  readonly toks: Tok[];
  readonly src: string;
  constructor(toks: Tok[], src: string) { this.toks = toks; this.src = src; }
  peek(): Tok | undefined { return this.toks[this.i]; }
  next(): Tok | undefined { return this.toks[this.i++]; }
  isWord(t: Tok | undefined, w: string): boolean { return t?.k === "word" && t.v.toLowerCase() === w; }
  fail(msg: string, t: Tok | undefined = this.peek()): never { throw new QueryError(msg, t?.at ?? this.src.length); }
  /** Consume "( … )" and return the source text inside it (for a nested language). */
  group(what: string): string {
    const open = this.peek();
    if (open?.k !== "(") this.fail(`${what} needs parentheses, like ${what}(…)`, open);
    let depth = 0;
    for (let j = this.i; j < this.toks.length; j++) {
      const t = this.toks[j];
      if (t.k === "(") depth++;
      else if (t.k === ")" && --depth === 0) { this.i = j + 1; return this.src.slice(open!.at + 1, t.at); }
    }
    return this.fail(`${what}( isn't closed`, open);
  }
}

export interface BoolOps<T> { and(xs: T[]): T; or(xs: T[]): T; not(x: T): T }

/**
 * The boolean layer of both languages: `or`, `and` (or plain juxtaposition), `not` and
 * parentheses around terms that `term` parses. Throws QueryError.
 */
export function parseBoolean<T>(s: TokStream, term: () => T, ops: BoolOps<T>): T {
  const primary = (): T => {
    const t = s.peek();
    if (!t) s.fail("the query ends too early");
    if (t!.k === "(") {
      s.next();
      const e = or();
      if (s.peek()?.k !== ")") s.fail("a ( isn't closed");
      s.next();
      return e;
    }
    return term();
  };
  const unary = (): T => {
    if (s.isWord(s.peek(), "not")) { s.next(); return ops.not(unary()); }
    return primary();
  };
  const and = (): T => {
    const parts = [unary()];
    for (;;) {
      const t = s.peek();
      if (!t || t.k === ")" || s.isWord(t, "or")) break;
      if (s.isWord(t, "and")) { s.next(); if (!s.peek()) s.fail('"and" needs something after it'); }
      parts.push(unary());
    }
    return parts.length === 1 ? parts[0] : ops.and(parts);
  };
  const or = (): T => {
    const parts = [and()];
    while (s.isWord(s.peek(), "or")) { s.next(); if (!s.peek()) s.fail('"or" needs something after it'); parts.push(and()); }
    return parts.length === 1 ? parts[0] : ops.or(parts);
  };
  const e = or();
  if (s.i < s.toks.length) s.fail(s.toks[s.i].k === ")" ? "there's a ) without a (" : "unexpected text", s.toks[s.i]);
  return e;
}

export const KEYWORDS = new Set(["and", "or", "not"]);
const LATER: Record<string, string> = {};
const RELATION_WORDS = new Set(["related-to", "ancestor-of", "descendant-of", "kin-of", "path"]);
const LANGUAGE_WORDS = new Set(["speaks", "understands", "spoken-here", "language-share", "descends-from"]);
const TIME_WORDS = new Set(["active", "alive", "between", "during", "before", "after", "recurring", "occurring", "influenced", "open"]);

type Val = { k: "link" | "str" | "num" | "word"; v: string | number };

const linkName = (s: string) => /^\s*!?\[\[([^\]|#^]+)/.exec(s)?.[1].trim() ?? s.trim();
const isLinkText = (s: string) => /^\s*!?\[\[[^\]]+\]\]\s*$/.test(s);

/** Lower-cased searchable text per note record (records are replaced on change, so a WeakMap is safe). */
const haystacks = new WeakMap<NoteRecord, string>();
function haystack(n: NoteRecord): string {
  let h = haystacks.get(n);
  if (h === undefined) { h = [n.title, ...n.aliases, ...n.tags.map((t) => "#" + t), n.text].join("\n").toLowerCase(); haystacks.set(n, h); }
  return h;
}

function special(n: NoteRecord, key: string, time?: QueryTime): unknown {
  switch (key) {
    case "type": return n.type;
    case "title": case "name": return n.title;
    case "path": return n.path;
    case "folder": return n.folder;
    case "space": return n.place?.space ?? n.data.space;
    case "x": return n.place?.x;
    case "y": return n.place?.y;
    case "tags": case "tag": return n.tags;
    case "aliases": return n.aliases;
    case "on-plane": return time?.plane(n);
  }
  return time && time.cursor !== null && !key.includes("@") ? time.valueAt(n, key) : n.data[key];
}

export function compileQuery(src: string, ctx: QueryContext): CompiledQuery {
  let toks: Tok[];
  try { toks = lex(src); } catch (e) { return { ok: false, error: (e as Error).message, at: (e as QueryError).at ?? 0 }; }
  if (!toks.length) return { ok: true, test: () => true, empty: true };
  const ts = new TokStream(toks, src);
  const peek = () => ts.peek();
  const isWord = (t: Tok | undefined, w: string) => ts.isWord(t, w);
  const fail = (msg: string, t?: Tok): never => ts.fail(msg, t ?? peek());

  const value = (): Val => {
    const t = ts.next();
    if (!t) return fail("a value is missing at the end");
    if (t.k === "link" || t.k === "str" || t.k === "num" || t.k === "word") return { k: t.k, v: t.v };
    return fail("expected a value", t);
  };

  const sameTarget = (a: string, b: string) => {
    if (a.toLowerCase() === b.toLowerCase()) return true;
    const pa = ctx.resolve(a), pb = ctx.resolve(b);
    return !!pa && pa === pb;
  };

  /** Does one stored value equal the query value? Links compare by the note they resolve to. */
  const equals = (stored: unknown, q: Val): boolean => {
    if (stored === null || stored === undefined) return false;
    if (q.k === "num") return typeof stored === "number" ? stored === q.v : String(stored) === String(q.v);
    const qs = String(q.v);
    if (typeof stored === "string" && isLinkText(stored)) return sameTarget(linkName(stored), qs);
    if (q.k === "link") return typeof stored === "string" && sameTarget(stored, qs);
    if (typeof stored === "boolean") return String(stored) === qs.toLowerCase();
    return String(stored).toLowerCase() === qs.toLowerCase();
  };

  const compare = (stored: unknown, op: string, q: Val): boolean => {
    if (stored === null || stored === undefined) return false;
    let a: number | string, b: number | string;
    if (typeof stored === "number" && q.k === "num") { a = stored; b = q.v as number; }
    else { a = String(stored).toLowerCase(); b = String(q.v).toLowerCase(); }
    return op === "<" ? a < b : op === "<=" ? a <= b : op === ">" ? a > b : a >= b;
  };

  const anyOf = (v: unknown, f: (x: unknown) => boolean) => Array.isArray(v) ? v.some(f) : f(v);

  const linksTo = (n: NoteRecord, target: string) => {
    const p = ctx.resolve(target);
    return n.links.some((l) => (p ? ctx.resolve(l.target) === p : l.target.toLowerCase() === target.toLowerCase()));
  };

  const linkArg = (what: string): string => {
    const t = ts.next();
    if (t?.k === "link" || t?.k === "str" || t?.k === "word") return String(t.v);
    return fail(`${what} needs a note, like ${what} [[Name]]`, t);
  };

  const list = (): Val[] => {
    if (peek()?.k !== "(") return [value()];
    ts.next();
    const out: Val[] = [];
    while (peek() && peek()!.k !== ")") {
      out.push(value());
      if (peek()?.k === ",") ts.next();
    }
    if (peek()?.k !== ")") fail("a list is missing its closing )");
    ts.next();
    return out;
  };

  const term = (): Predicate => {
    const t = peek();
    if (!t) return fail("the query ends too early");
    if (t.k === "str" || t.k === "num") {
      ts.next();
      const s = String(t.v).toLowerCase();
      return (n) => haystack(n).includes(s);
    }
    if (t.k === "link") { ts.next(); const v = t.v; return (n) => linksTo(n, v) || n.title.toLowerCase() === v.toLowerCase(); }
    if (t.k !== "word") return fail(`unexpected "${src.slice(t.at, t.at + 2)}"`, t);
    const w = t.v, lw = w.toLowerCase();
    ts.next();
    if (LATER[lw] && !(peek()?.k === "op")) return fail(LATER[lw], t);
    if (TIME_WORDS.has(lw) && peek()?.k !== "op" && !isWord(peek(), "in")) {
      const tm = ctx.time;
      if (!tm) return fail(`"${w}" needs the time engine, which isn't available here`, t);
      const dateArg = (what: string): [number, number] => {
        const d = ts.next();
        if (!d || (d.k !== "num" && d.k !== "word" && d.k !== "str")) return fail(`${what} needs a date, like 1040 or 1040-03-12`, d);
        const r = tm.parse(d.k === "num" ? String(d.v).padStart(4, "0") : String(d.v));
        if (typeof r === "string") return fail(`${what}: ${r}`, d);
        return r;
      };
      const overlaps = (n: NoteRecord, a: number, b: number) => { const [f, e] = tm.span(n); return f <= b && e >= a; };
      if (lw === "active" || lw === "alive") return (n) => { const c = tm.cursor; if (c === null) return true; const [f, e] = tm.span(n); return c >= f && c <= e; };
      if (lw === "recurring") return (n) => tm.recurring(n);
      if (lw === "occurring") return (n) => tm.occurring(n);
      if (lw === "open") return (n) => tm.open(n);
      if (lw === "influenced") { const r = tm.influenced(); return typeof r === "string" ? fail(r, t) : r; }
      if (lw === "between") {
        const a = dateArg("between");
        if (!isWord(peek(), "and")) fail('between needs "and": between 0900 and 1040');
        ts.next();
        const b = dateArg("between … and");
        const lo = Math.min(a[0], b[0]), hi = Math.max(a[1], b[1]);
        return (n) => overlaps(n, lo, hi);
      }
      if (lw === "during") {
        const v = linkArg("during");
        const sp = tm.spanOf(v);
        if (!sp) return fail(`no note called "${v}"`, t);
        return (n) => overlaps(n, sp[0], sp[1]);
      }
      if (lw === "before") { const d = dateArg("before"); return (n) => tm.span(n)[0] < d[0]; }
      if (lw === "after") { const d = dateArg("after"); return (n) => tm.span(n)[1] > d[1]; }
    }
    if (lw.startsWith("tag:") || w.startsWith("#")) {
      const tag = (lw.startsWith("tag:") ? w.slice(4) : w.slice(1)).replace(/^#/, "").toLowerCase();
      if (!tag) fail("tag: needs a tag name", t);
      return (n) => n.tags.some((x) => { const y = x.toLowerCase(); return y === tag || y.startsWith(tag + "/"); });
    }
    if (lw === "within" && peek()?.k !== "op") {
      const v = linkArg("within");
      if (!ctx.geo) return fail(`"within" needs shapes, which aren't available here`, t);
      const path = ctx.resolve(v);
      if (!path) return fail(`within: no note "${v}"`, t);
      const geo = ctx.geo;
      return (n) => geo.within(n, path);
    }
    if (lw === "dated" && peek()?.k === "(") {
      const inner = ts.group("dated");
      const r = ctx.time ? ctx.time.dated(inner) : "needs the time engine, which isn't available here";
      return typeof r === "string" ? fail(`dated(…): ${r}`, t) : r;
    }
    if (lw === "here" && peek()?.k === "(") {
      const inner = ts.group("here");
      if (!ctx.env) return fail(`"here(…)" needs the environment, which isn't available here`, t);
      const r = ctx.env.here(inner);
      return typeof r === "string" ? fail(`here(…): ${r}`, t) : r;
    }
    if (lw === "in-range" && peek()?.k !== "op") {
      const v = linkArg("in-range");
      if (!ctx.env) return fail(`"in-range" needs the environment, which isn't available here`, t);
      const r = ctx.env.inRange(v);
      return typeof r === "string" ? fail(r, t) : r;
    }
    // languages: only with a note after them, so the words still work as text
    if (peek()?.k === "link" && LANGUAGE_WORDS.has(lw)) {
      const at = peek(), v = linkArg(w), lang = ctx.resolve(v) ?? fail(`${w}: no note "${v}"`, at), q = ctx.lang;
      if (!q) return fail(`"${w}" needs languages, which aren't available here`, t);
      if (!q.isLanguage(lang)) return fail(`${w}: "${v}" isn't a language`, at);
      if (lw === "speaks") return (n) => q.speaks(n, lang);
      if (lw === "spoken-here") return (n) => q.share(n, lang) !== undefined;
      if (lw === "descends-from") return (n) => q.descends(n, lang);
      const get = lw === "understands" ? q.follows : (n: NoteRecord, l: string) => q.share(n, l) ?? 0;
      let op = ">=", min = lw === "understands" ? 45 : 1;
      if (peek()?.k === "op") {
        op = (ts.next() as { v: string }).v;
        const x = value();
        // 0.5, 50 and 50% are the same
        const num = typeof x.v === "number" ? x.v : Number(String(x.v).replace(/%$/, ""));
        if (!Number.isFinite(num)) return fail(`${w} compares with a share, like ${w} [[${v}]] >= 50`, at);
        min = lw === "understands" && num > 0 && num <= 1 && !String(x.v).endsWith("%") ? num * 100 : num;
      }
      return (n) => { const p = get(n, lang); return op === "=" ? Math.round(p) === min : op === "!=" ? Math.round(p) !== min : compare(p, op, { k: "num", v: min }); };
    }
    // relations: only with a note after them, so the words still work as text
    const words = peek()?.k === "link" ? ctx.rel?.words(lw) : undefined;
    if (peek()?.k === "link" && (RELATION_WORDS.has(lw) || words)) {
      const rel = ctx.rel;
      if (!rel) return fail(`"${w}" needs relations, which aren't available here`, t);
      const note = (): string => { const at = peek(), v = linkArg(w); return ctx.resolve(v) ?? fail(`${w}: no note "${v}"`, at); };
      const target = note();
      const member = (get: () => Set<string>): Predicate => { let s: Set<string> | undefined; return (n) => (s ??= get()).has(n.path); };
      if (lw === "path") {
        if (!isWord(peek(), "to")) fail('path needs "to": path [[A]] to [[B]]');
        ts.next();
        const end = note();
        return member(() => rel.path(target, end));
      }
      if (words && !RELATION_WORDS.has(lw)) return member(() => words(target));
      let kinds: string[] | undefined;
      if (isWord(peek(), "via")) {
        if (lw !== "related-to") fail(`"via" only works with related-to`);
        ts.next();
        kinds = [];
        do {
          if (peek()?.k === ",") ts.next();
          const k = ts.next();
          if (k?.k !== "word" && k?.k !== "str") return fail("via needs relation kinds, like via parent, spouse", k);
          kinds.push(rel.kind(k.v) ?? fail(`via: no relation kind "${k.v}"`, k));
        } while (peek()?.k === ",");
      }
      let depth = lw === "related-to" ? 1 : lw === "kin-of" ? 4 : Infinity;
      if (isWord(peek(), "depth")) {
        ts.next();
        const d = ts.next();
        if (d?.k !== "num" || !Number.isInteger(d.v) || d.v < 1) return fail("depth needs a whole number from 1", d);
        depth = d.v;
      }
      if (lw === "ancestor-of") return member(() => rel.ancestors(target, depth));
      if (lw === "descendant-of") return member(() => rel.descendants(target, depth));
      if (lw === "kin-of") return member(() => rel.kin(target, depth));
      return member(() => rel.related(target, kinds, depth));
    }
    if (RELATION_WORDS.has(lw) && lw !== "path" && peek()?.k !== "op") return fail(`${w} needs a note, like ${w} [[Name]]`, t);
    if (lw === "linksto") { const v = linkArg("linksTo"); return (n) => linksTo(n, v); }
    if (lw === "part-of" && peek()?.k !== "op") { const v = linkArg("part-of"); return (n) => anyOf(n.data["part-of"], (x) => typeof x === "string" && sameTarget(linkName(x), v)); }
    if (lw === "participant") { const v = linkArg("participant"); return (n) => anyOf(n.data.participants, (x) => typeof x === "string" && sameTarget(linkName(x), v)); }
    if (lw === "has") {
      const k = ts.next();
      if (k?.k !== "word" && k?.k !== "str") fail("has needs a property name, like has population", k);
      const key = String((k as { v: string }).v);
      return (n) => { const v = special(n, key, ctx.time); return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length); };
    }
    if (lw === "secret" && peek()?.k !== "op") return (n) => ctx.isSecret(n);
    if (lw === "placed" && peek()?.k !== "op") return (n) => !!n.place;
    // key in (a, b)
    if (isWord(peek(), "in")) {
      ts.next();
      const vals = list();
      if (lw === "type") return (n) => vals.some((v) => ctx.isA(n.type, String(v.v)));
      return (n) => anyOf(special(n, w, ctx.time), (x) => vals.some((v) => equals(x, v)));
    }
    // key op value
    if (peek()?.k === "op") {
      const op = (ts.next() as { v: string }).v;
      const v = value();
      if (lw === "type" && (op === "=" || op === "!=")) { const base = String(v.v); return op === "=" ? (n) => ctx.isA(n.type, base) : (n) => !ctx.isA(n.type, base); }
      if (lw === "family" && op === "=" && ctx.lang && v.k === "link") { const q = ctx.lang, fam = ctx.resolve(String(v.v)); if (fam) return (n) => q.family(n) === fam || anyOf(n.data.family, (x) => equals(x, v)); }
      if (op === "=") return (n) => anyOf(special(n, w, ctx.time), (x) => equals(x, v));
      if (op === "!=") return (n) => !anyOf(special(n, w, ctx.time), (x) => equals(x, v));
      return (n) => anyOf(special(n, w, ctx.time), (x) => compare(x, op, v));
    }
    if (KEYWORDS.has(lw)) return fail(`"${w}" needs something on both sides`, t);
    // bare word: a set property of that name, or free text
    return (n) => { const v = n.data[w]; return (v !== undefined && v !== null && v !== false && v !== "") || haystack(n).includes(lw); };
  };

  try {
    const test = parseBoolean<Predicate>(ts, term, {
      and: (ps) => (n) => ps.every((p) => p(n)),
      or: (ps) => (n) => ps.some((p) => p(n)),
      not: (p) => (n) => !p(n),
    });
    return { ok: true, test, empty: false };
  } catch (e) {
    if (e instanceof QueryError) return { ok: false, error: e.message, at: e.at };
    throw e;
  }
}

/** Join query parts with `and`, wrapping each in parentheses. Empty parts are skipped. */
export function andQueries(...parts: (string | undefined | null)[]): string {
  const p = parts.map((x) => x?.trim()).filter((x): x is string => !!x);
  return p.length <= 1 ? (p[0] ?? "") : p.map((x) => `(${x})`).join(" and ");
}

/** Quote a value for use in a query: links stay links, plain words stay bare, the rest is quoted. */
export function queryValue(v: string): string {
  if (isLinkText(v)) return `[[${linkName(v)}]]`;
  if (/^[\w\-/.]+$/.test(v) && !KEYWORDS.has(v.toLowerCase())) return v;
  return `"${v.replace(/"/g, "'")}"`;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let k = 1; k <= b.length; k++) { const tmp = row[k]; row[k] = Math.min(row[k] + 1, row[k - 1] + 1, prev + (a[i - 1] === b[k - 1] ? 0 : 1)); prev = tmp; }
  }
  return row[b.length];
}
/** The word that was probably meant. */
export const closestWord = (w: string, words: string[]) => {
  let best: string | undefined, bd = Infinity;
  for (const c of words) { const d = editDistance(w.toLowerCase(), c.toLowerCase()); if (d < bd) { bd = d; best = c; } }
  return best !== undefined && bd <= Math.max(1, Math.floor(w.length / 3)) ? best : undefined;
};
