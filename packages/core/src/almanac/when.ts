/**
 * Conditions on a day (ALMANAC.md §4.5), sharing the lexer and `and`/`or`/`not` of filters.
 *
 *   season in (autumn, winter)      month = Verra      day <= 8      weekday = Taidar
 *   phase Junon = full              eclipse            eclipse = total-lunar
 *   planet Gaia = brightest           (also hidden, and visible: not hidden)
 *   every 10 days                   every 10 days from 1378-01-01
 *   open [[Moon Gate]]                (a day this portal is open, PLANES.md §4.2)
 *   on [[Festival of Remembrance]]  within 3 days of (phase Junon = full)      (also after, before)
 *
 * The seasons are those north of the equator, and dates are in the world's default calendar.
 */
import type { Calendar } from "../calendar.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { closestWord as closest, lex, parseBoolean, QueryError, TokStream, type Tok } from "../query.ts";
import { planetDay, planetSpan, PLANET_STATES } from "./planets.ts";
import { seasonSpans } from "./seasons.ts";
import type { Occurrence } from "./recur.ts";
import { isPortal, openingAfter, portals, portalSpells } from "../planes/portals.ts";
import { eclipseNames, eclipsesOn, eclipseWord, eclipseWords, hasEclipses, moonDay, moonDays, nextEclipse, placedSkies, type Eclipse } from "./sky.ts";

type Dir = 1 | -1;
interface WhenNode {
  test(day: number): boolean;
  /**
   * The next day from `day` on (backwards with -1), up to `end`, on which it could hold; null: none.
   * It may stop too early, never too late. Without it, every day has to be tried.
   */
  jump?(day: number, dir: Dir, end: number): number | null;
}
export type WhenQuery = { ok: true; node: WhenNode; year: number; memo: { next?: { from: number; found: Occurrence | null }; never?: boolean } } | { ok: false; error: string; at: number };
type Compiled = Extract<WhenQuery, { ok: true }>;

/** Years a search looks ahead before giving up. */
export const SEARCH_YEARS = 5000;

const cache = new WeakMap<Vault, { version: number; map: Map<string, WhenQuery> }>();
/** Compile a condition (kept until the vault changes). `owner`: the note whose `occurs` it is, which it can't refer to. */
export function compileWhen(src: string, vault: Vault, owner?: VaultPath): WhenQuery {
  let c = cache.get(vault);
  if (!c || c.version !== vault.version) { c = { version: vault.version, map: new Map() }; cache.set(vault, c); }
  const key = `${owner ?? ""}\u0000${src}`;
  let q = c.map.get(key);
  if (!q) { q = compile(src, vault, owner ? [owner] : []); if (c.map.size > 500) c.map.clear(); c.map.set(key, q); }
  return q;
}

/** The date of a day, quick for days that follow each other. */
function dateReader(cal: Calendar) {
  let from = 0, to = -1, month = 0;
  return (t: number) => {
    if (t < from || t > to) { const d = cal.fromWorld(t); month = d.month; from = t - d.day + 1; to = from + cal.daysInMonth(month, d.year) - 1; }
    return { month, day: t - from + 1 };
  };
}
function seasonReader(cal: Calendar) {
  let spans: ReturnType<typeof seasonSpans> = [], lo = 0, hi = -1, i = 0;
  const reach = Math.ceil(cal.meanYear * 2);
  return (t: number) => {
    if (t < lo || t >= hi) { lo = t - reach; hi = t + reach; spans = seasonSpans(cal, lo, hi); i = 0; }
    if (t < (spans[i]?.from ?? Infinity) || t >= spans[i].to) i = spans.findIndex((s) => t >= s.from && t < s.to);
    return spans[i]?.season.name.toLowerCase();
  };
}

function compile(src: string, vault: Vault, seen: VaultPath[]): WhenQuery {
  try {
    const toks = lex(src);
    if (!toks.length) return { ok: false, error: "says nothing yet, like: phase = full", at: 0 };
    return { ok: true, node: build(new TokStream(toks, src), vault, seen), year: vault.calendars.default.meanYear, memo: {} };
  } catch (e) {
    if (!(e instanceof QueryError)) throw e;
    return { ok: false, error: e.message, at: e.at };
  }
}

const PHASES = ["new", "first quarter", "full", "last quarter", "waxing crescent", "waxing gibbous", "waning gibbous", "waning crescent"];
const quote = (s: string) => (/^[\p{L}][\p{L}\p{N}_-]*$/u.test(s) ? s : `"${s}"`);

function build(ts: TokStream, vault: Vault, seen: VaultPath[]): WhenNode {
  const cal = vault.calendars.default, dateOf = dateReader(cal);
  const unknown = (what: string, v: string, names: string[], t: Tok | undefined): never => {
    const near = closest(v, names);
    return ts.fail(`no ${what} "${v}"${near ? `; did you mean ${quote(near)}?` : names.length <= 12 && names.length ? `; there are ${names.join(", ")}` : ""}`, t);
  };
  const isCompare = (t: Tok | undefined) => t?.k === "op" || ts.isWord(t, "in") || ts.isWord(t, "is");
  /** "= x", "!= x", "in (x, y)": the values, and whether they are the ones wanted. */
  const values = (what: string, example: string, order = false): { op: string; list: { v: string; t: Tok }[] } => {
    const k = ts.next(), op = k?.k === "op" ? k.v : ts.isWord(k, "is") ? "=" : ts.isWord(k, "in") ? "in" : "";
    if (!op || (!order && !["=", "!=", "in"].includes(op))) ts.fail(`${what} takes =, != or in, like ${example}`, k);
    const one = () => { const t = ts.next(); if (!t || (t.k !== "word" && t.k !== "str" && t.k !== "num" && t.k !== "link")) return ts.fail(`a value is missing, like ${example}`, t); return { v: String(t.v), t }; };
    if (op !== "in" || ts.peek()?.k !== "(") return { op, list: [one()] };
    ts.next();
    const list: { v: string; t: Tok }[] = [];
    while (ts.peek() && ts.peek()!.k !== ")") { list.push(one()); if (ts.peek()?.k === ",") ts.next(); }
    if (!ts.next()) ts.fail("a list is missing its closing )");
    if (!list.length) ts.fail(`a value is missing, like ${example}`);
    return { op, list };
  };

  const term = (): WhenNode => {
    const t = ts.next()!;
    if (t.k !== "word") return ts.fail(t.k === "link" ? `a note needs "on" before it, like on [[${t.v}]]` : "expected season, month, day, weekday, phase, eclipse, planet, every, open, on or within", t);
    const w = t.v.toLowerCase();
    if (w === "season") {
      const names = (cal.def.seasons ?? []).map((s) => s.name);
      if (!names.length) return ts.fail(`${cal.name} has no seasons yet; add them in Calendars`, t);
      const { op, list } = values("season", `season = ${quote(names[0].toLowerCase())}`);
      const want = new Set(list.map(({ v, t }) => (names.some((n) => n.toLowerCase() === v.toLowerCase()) ? v.toLowerCase() : unknown("season", v, names, t))));
      const read = seasonReader(cal);
      return { test: (d) => want.has(read(d) ?? "") === (op !== "!=") };
    }
    if (w === "month") {
      const ms = cal.def.months, names = ms.map((m) => m.name);
      const { op, list } = values("month", `month = ${quote(names[0])}`);
      const want = new Set(list.map(({ v, t }) => {
        const s = v.toLowerCase(), i = ms.findIndex((m, i) => (t.k === "num" ? i + 1 === t.v : m.name.toLowerCase() === s || m.short?.toLowerCase() === s));
        return i >= 0 ? i : unknown("month", v, names, t);
      }));
      return { test: (d) => want.has(dateOf(d).month) === (op !== "!=") };
    }
    if (w === "day") {
      const { op, list } = values("day", "day = 13", true);
      const ns = list.map(({ v, t }) => (t.k === "num" ? t.v : ts.fail(`"${v}" isn't a day of the month`, t))), n = ns[0];
      const ok: (x: number) => boolean = op === "<" ? (x) => x < n : op === "<=" ? (x) => x <= n : op === ">" ? (x) => x > n : op === ">=" ? (x) => x >= n : op === "!=" ? (x) => x !== n : (x) => ns.includes(x);
      return { test: (d) => ok(dateOf(d).day) };
    }
    if (w === "weekday") {
      const names = cal.def.weekdays ?? [];
      if (!names.length) return ts.fail(`${cal.name} has no weekdays`, t);
      const { op, list } = values("weekday", `weekday = ${quote(names[0])}`);
      const want = new Set(list.map(({ v, t }) => names.find((n) => n.toLowerCase() === v.toLowerCase()) ?? unknown("weekday", v, names, t)));
      return { test: (d) => want.has(cal.weekday(d) ?? "") === (op !== "!=") };
    }
    if (w === "phase") {
      const moons = (cal.def.moons ?? []).filter((m) => m.cycle > 0), names = moons.map((m) => m.name);
      if (!moons.length) return ts.fail(`${cal.name} has no moons`, t);
      const example = `phase ${quote(names[0])} = full`;
      let moon = moons[0];
      const at = ts.peek();
      if (at && !isCompare(at)) { ts.next(); const v = "v" in at ? String(at.v) : ""; moon = moons.find((m) => m.name.toLowerCase() === v.toLowerCase()) ?? unknown("moon", v, names, at); }
      else if (moons.length > 1) return ts.fail(`phase needs a moon here, like ${example}`, at);
      const { op, list } = values("phase", example);
      const want = new Set(list.map(({ v, t }) => { const s = v.toLowerCase().replace(/[-_\s]+/g, " ").replace(/ moon$/, ""); return PHASES.includes(s) ? s : unknown("phase", v, PHASES, t); }));
      const node: WhenNode = { test: (d) => want.has(moonDay(cal, moon, d).name) === (op !== "!=") };
      // new and full moons are found by division
      if (op !== "!=" && [...want].every((p) => p === "new" || p === "full")) {
        const ats = [...want].map((p) => (p === "full" ? 0.5 : 0) as 0 | 0.5), span = Math.ceil(moon.cycle) + 1;
        node.jump = (d, dir, end) => {
          const days = ats.flatMap((a) => (dir > 0 ? moonDays(cal, moon, a, d, d + span) : moonDays(cal, moon, a, d - span, d)));
          const r = dir > 0 ? Math.min(...days) : Math.max(...days);
          return Number.isFinite(r) && (end - r) * dir >= 0 ? r : null;
        };
      }
      return node;
    }
    if (w === "eclipse") {
      if (!hasEclipses(vault)) return ts.fail("this world has no eclipses yet; add them to a moon in Calendars, or give an event the property sky", t);
      let fits: (e: Eclipse) => boolean = () => true, not = false;
      if (isCompare(ts.peek())) {
        const names = eclipseNames(vault), { op, list } = values("eclipse", "eclipse = total-lunar");
        const want = list.map(({ v, t }) => { const s = eclipseWord(v); return names.includes(s) ? s : unknown("eclipse", v, names, t); });
        fits = (e) => { const ws = eclipseWords(vault, e); return want.some((x) => ws.includes(x)); };
        not = op === "!=";
      }
      const test = (d: number) => eclipsesOn(vault, d).some(fits);
      // "!=" is any day without one
      return not ? { test: (d) => !test(d) } : { test, jump: (d, dir, end) => nextEclipseDay(vault, d, dir, end, fits) };
    }
    if (w === "planet") {
      const planets = cal.def.planets ?? [], names = planets.map((p) => p.name);
      if (!planets.length) return ts.fail(`${cal.name} has no planets yet; add them in Calendars`, t);
      const example = `planet ${quote(names[0])} = brightest`;
      let planet = planets[0];
      const at = ts.peek();
      if (at && !isCompare(at)) { ts.next(); const v = "v" in at ? String(at.v) : ""; planet = planets.find((p) => p.name.toLowerCase() === v.toLowerCase()) ?? unknown("planet", v, names, at); }
      else if (planets.length > 1) return ts.fail(`planet needs a name here, like ${example}`, at);
      const { op, list } = values("planet", example);
      const want = new Set(list.map(({ v, t }) => PLANET_STATES.find((s) => s === v.toLowerCase()) ?? unknown("planet state", v, PLANET_STATES, t)));
      const node: WhenNode = { test: (d) => { const s = planetDay(cal, planet, d).state; return (want.has(s) || (want.has("visible") && s === "brightest")) === (op !== "!="); } };
      const spans = [...want].filter((s) => s !== "visible");
      if (op !== "!=" && spans.length === want.size) node.jump = (d, dir, end) => {
        const at = spans.map((s) => { const x = planetSpan(cal, planet, s, d, dir); return dir > 0 ? Math.max(d, x.from) : Math.min(d, x.to); });
        const r = dir > 0 ? Math.min(...at) : Math.max(...at);
        return (end - r) * dir >= 0 ? r : null;
      };
      return node;
    }
    if (w === "on") {
      const l = ts.next();
      if (l?.k !== "link" && l?.k !== "str") return ts.fail("on needs a note, like on [[Midsummer]]", l ?? t);
      const path = vault.resolve(l.v) ?? vault.resolveLoose(l.v), n = path ? vault.get(path) : undefined;
      if (!n) return ts.fail(`no note "${l.v}"`, l);
      if (seen.includes(n.path)) return ts.fail(`this leads back to ${n.title}`, l);
      const nt = vault.time.noteTime(n);
      if (nt.occurs !== undefined) { const q = compile(nt.occurs, vault, [...seen, n.path]); if (!q.ok) return ts.fail(`${n.title}: ${q.error}`, l); }
      if (nt.recurring) return { test: (d) => !!vault.time.occurring(n, d) };
      if (!nt.start) return ts.fail(`${n.title} has no date`, l);
      const from = nt.start.from, to = Math.max(from, nt.end?.to ?? nt.start.to);
      return { test: (d) => d >= from && d <= to, jump: (d, dir, end) => { const r = dir > 0 ? Math.max(d, from) : Math.min(d, to); return r >= from && r <= to && (end - r) * dir >= 0 ? r : null; } };
    }
    if (w === "open") {
      const l = ts.next();
      if (l?.k !== "link" && l?.k !== "str") return ts.fail("open needs a portal, like open [[Moon Gate]]", l ?? t);
      const path = vault.resolve(l.v) ?? vault.resolveLoose(l.v), n = path ? vault.get(path) : undefined;
      if (!n) return ts.fail(`no note "${l.v}"`, l);
      if (!isPortal(vault, n)) return ts.fail(`${n.title} isn't a portal`, l);
      if (seen.includes(n.path)) return ts.fail(`this leads back to ${n.title}`, l);
      const spells = portalSpells(vault, n, (src) => compile(src, vault, [...seen, n.path]));
      for (const s of spells) if (s.rule.kind === "when" && !s.rule.q.ok) return ts.fail(`${n.title}: ${s.rule.q.error}`, l);
      const test = (d: number) => spells.some((s) => d >= s.from && d <= s.to && (s.rule.kind === "always" || (s.rule.kind === "when" && s.rule.q.ok && s.rule.q.node.test(d))));
      return { test, jump: (d, dir, end) => {
        if (test(d)) return (end - d) * dir >= 0 ? d : null;
        const o = openingAfter(spells, d, dir), r = o && (dir > 0 ? o.from : Math.min(o.to, d));
        return r !== null && (end - r) * dir >= 0 ? r : null;
      } };
    }
    if (w === "every") {
      const n = ts.next();
      if (n?.k !== "num" || !Number.isInteger(n.v) || n.v < 1 || n.v > 100000) return ts.fail("every needs a number of days from 1 to 100000, like every 10 days", n ?? t);
      if (!ts.isWord(ts.peek(), "days") && !ts.isWord(ts.peek(), "day")) return ts.fail(`every ${n.v} needs "days"`);
      ts.next();
      let start = 0;   // without a date they count from the calendar's first day
      if (ts.isWord(ts.peek(), "from")) {
        ts.next();
        const at = ts.next(), example = `like every ${n.v} days from 1000-01-01`;
        if (at?.k !== "word" && at?.k !== "str" && at?.k !== "num") return ts.fail(`from needs a date, ${example}`, at);
        const date = vault.calendars.parse(String(at.v));
        if ("error" in date) return ts.fail(date.error, at);
        if (date.precision !== "day") return ts.fail(`from needs a date with a day, ${example}`, at);
        start = Math.floor(date.from);
      }
      const N = n.v, past = (d: number) => (((d - start) % N) + N) % N;   // days since the last one; also before the start
      return {
        test: (d) => past(d) === 0,
        jump: (d, dir, end) => { const p = past(d), r = dir > 0 ? d + ((N - p) % N) : d - p; return (end - r) * dir >= 0 ? r : null; },
      };
    }
    if (w === "within") {
      const n = ts.next();
      if (n?.k !== "num" || !Number.isInteger(n.v) || n.v < 1 || n.v > 1000) return ts.fail("within needs a number of days from 1 to 1000, like within 3 days of (…)", n ?? t);
      if (!ts.isWord(ts.peek(), "days") && !ts.isWord(ts.peek(), "day")) return ts.fail(`within ${n.v} needs "days"`);
      ts.next();
      const rel = ts.next(), r = rel?.k === "word" ? rel.v.toLowerCase() : "";
      if (r !== "of" && r !== "after" && r !== "before") return ts.fail(`within ${n.v} days needs of, after or before`, rel ?? t);
      const open = ts.peek(), text = ts.group(`within ${n.v} days ${r}`);
      if (!text.trim()) return ts.fail("a condition is missing here, like (phase = full)", open);
      let inner: WhenNode;
      try { inner = build(new TokStream(lex(text), text), vault, seen); }
      catch (e) { if (e instanceof QueryError) throw new QueryError(e.message, e.at + (open?.at ?? 0) + 1); throw e; }
      // a day counts when the condition holds between a and b days from it; "after" and "before" leave out the day itself
      const a = r === "before" ? 1 : -n.v, b = r === "after" ? -1 : n.v;
      return near(inner, a, b);
    }
    return unknown("condition", t.v, ["season", "month", "day", "weekday", "phase", "eclipse", "planet", "every", "open", "on", "within"], t);
  };

  return parseBoolean<WhenNode>(ts, term, {
    and: (xs) => {
      const js = xs.filter((x) => x.jump);
      return {
        test: (d) => xs.every((x) => x.test(d)),
        jump: js.length ? (d, dir, end) => { for (const x of js) { const r = x.jump!(d, dir, end); if (r === null) return null; d = r; } return d; } : undefined,
      };
    },
    or: (xs) => ({
      test: (d) => xs.some((x) => x.test(d)),
      jump: xs.every((x) => x.jump) ? (d, dir, end) => { const rs = xs.map((x) => x.jump!(d, dir, end)).filter((r) => r !== null); return rs.length ? (dir > 0 ? Math.min(...rs) : Math.max(...rs)) : null; } : undefined,
    }),
    not: (x) => ({ test: (d) => !x.test(d) }),
  });
}

/** Holds on a day when `x` holds from `a` to `b` days after it. Days already tried are remembered, so a walk tries each once. */
function near(x: WhenNode, a: number, b: number): WhenNode {
  let lo = 0, hi = -1, hits: number[] = [];
  return {
    test: (d) => {
      const from = d + a, to = d + b;
      if (hi < lo || from > hi + 1 || to < lo - 1 || hi - lo > 5000) { lo = from; hi = from - 1; hits = []; }
      while (hi < to) if (x.test(++hi)) hits.push(hi);
      while (lo > from) if (x.test(--lo)) hits.unshift(lo);
      return hits.some((h) => h >= from && h <= to);
    },
    jump: x.jump && ((d, dir, end) => {
      const h = dir > 0 ? x.jump!(d + a, 1, end + b) : x.jump!(d + b, -1, end + a);
      if (h === null) return null;
      const r = dir > 0 ? Math.max(d, h - b) : Math.min(d, h - a);
      return (end - r) * dir >= 0 ? r : null;
    }),
  };
}

function nextEclipseDay(vault: Vault, day: number, dir: Dir, end: number, fits: (e: Eclipse) => boolean): number | null {
  return nextEclipse(vault, day, dir, end, fits)?.day ?? null;
}

export const whenHolds = (q: Compiled, day: number) => q.node.test(Math.floor(day));

const jump = (q: Compiled, d: number, dir: Dir, end: number) => (q.node.jump ? q.node.jump(d, dir, end) : (end - d) * dir >= 0 ? d : null);

/** The days in a row on which it holds, around a day on which it does. Two years at most each way. */
function runAround(q: Compiled, d: number): Occurrence {
  const cap = Math.ceil(q.year * 2);
  let from = d, to = d;
  while (d - from < cap && q.node.test(from - 1)) from--;
  while (to - d < cap && q.node.test(to + 1)) to++;
  return { from, to };
}

/** The times it holds that touch from–to: days in a row are one. With `lasts`, that many days from each first day. */
export function whenSpans(q: Compiled, from: number, to: number, lasts?: number): Occurrence[] {
  const out: Occurrence[] = [], a = Math.floor(from), b = Math.floor(to);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return out;
  for (let d: number | null = lasts ? a - lasts + 1 : a; d !== null && (d = jump(q, d, 1, b)) !== null;) {
    if (!q.node.test(d)) { d++; continue; }
    if (lasts) { if (!q.node.test(d - 1)) out.push({ from: d, to: d + lasts - 1 }); d++; }
    else { const r = runAround(q, d); out.push(r); d = r.to + 1; }
  }
  return out;
}

/** The next time it begins after a day (or the last time it began before it), within `years`. */
export function nextWhen(q: Compiled, day: number, dir: Dir = 1, years = SEARCH_YEARS): Occurrence | null {
  const t = Math.floor(day), end = t + dir * Math.ceil(years * q.year);
  const m = q.memo.next;
  if (dir > 0 && years === SEARCH_YEARS && m && t >= m.from && (!m.found || t < m.found.from)) return m.found;
  let found: Occurrence | null = null;
  for (let d: number | null = t + dir; d !== null && (d = jump(q, d, dir, end)) !== null; d += dir)
    if (q.node.test(d) && !q.node.test(d - 1)) { found = { from: d, to: runAround(q, d).to }; break; }
  if (dir > 0 && years === SEARCH_YEARS) q.memo.next = { from: t, found };
  return found;
}

/** It never holds. Without eclipses or dated notes in it, 1,000 years are enough to tell. */
export function neverHolds(q: Compiled): boolean {
  const years = q.node.jump ? SEARCH_YEARS : 1000;
  return (q.memo.never ??= !q.node.test(0) && !nextWhen(q, 0, 1, years) && !(q.node.jump && nextWhen(q, 0, -1, years)));
}

export interface WhenChoice { group: "Eclipses" | "Moons" | "Planets" | "Seasons" | "Days" | "Portals" | "Repeating events"; label: string; src: string }
/** Ready-made searches from the world's own data. */
export function whenChoices(vault: Vault): WhenChoice[] {
  const d = vault.calendars.default.def, out: WhenChoice[] = [], moons = (d.moons ?? []).filter((m) => m.cycle > 0);
  if (hasEclipses(vault)) {
    const rates = moons.map((m) => m.eclipses), any = (w: "solar" | "lunar", s: "total" | "partial") => rates.some((e) => e?.[w]?.[s]);
    for (const [w, s] of [["lunar", "total"], ["solar", "total"], ["lunar", "partial"], ["solar", "partial"]] as const) if (any(w, s)) out.push({ group: "Eclipses", label: `${s[0].toUpperCase()}${s.slice(1)} ${w} eclipse`, src: `eclipse = ${s}-${w}` });
    const own = new Map((d.doubleEclipses ?? []).map((x) => [eclipseWord(x.name), x.name]));
    for (const p of placedSkies(vault)) if ((p.kind === "named" || p.kind === "double") && p.day !== undefined && !own.has(eclipseWord(p.name))) own.set(eclipseWord(p.name), p.name);
    for (const name of own.values()) out.push({ group: "Eclipses", label: name, src: `eclipse = "${name}"` });
    out.push({ group: "Eclipses", label: "Any eclipse", src: "eclipse" });
  }
  for (const m of moons) for (const p of ["full", "new"]) out.push({ group: "Moons", label: moons.length > 1 ? `${p === "full" ? "Full" : "New"} ${m.name}` : `${p === "full" ? "Full" : "New"} moon`, src: `phase ${quote(m.name)} = ${p}` });
  for (const p of d.planets ?? []) out.push({ group: "Planets", label: `${p.name} at its brightest`, src: `planet ${quote(p.name)} = brightest` }, { group: "Planets", label: `${p.name} hidden behind the sun`, src: `planet ${quote(p.name)} = hidden` });
  for (const s of d.seasons ?? []) out.push({ group: "Seasons", label: s.name, src: `season = ${quote(s.name)}` });
  out.push({ group: "Days", label: "Every 10 days", src: "every 10 days" });
  const link = (n: { title: string; path: VaultPath }) => `[[${vault.resolve(n.title) === n.path ? n.title : n.path.replace(/\.md$/, "")}]]`;
  for (const n of [...portals(vault)].sort((a, b) => a.title.localeCompare(b.title)))
    if (portalSpells(vault, n).some((s) => s.rule.kind === "when" && s.rule.q.ok)) out.push({ group: "Portals", label: `${n.title} opens`, src: `open ${link(n)}` });
  const again = [...vault.notes.values()].filter((n) => vault.time.noteTime(n).recurring).sort((a, b) => a.title.localeCompare(b.title));
  for (const n of again) out.push({ group: "Repeating events", label: n.title, src: `on ${link(n)}` });
  return out;
}
/** What narrows a search: a season or a month. */
export const whenWithin = (vault: Vault): { label: string; src: string }[] => {
  const d = vault.calendars.default.def;
  return [...(d.seasons ?? []).map((s) => ({ label: s.name, src: `season = ${quote(s.name)}` })), ...d.months.map((m) => ({ label: m.name, src: `month = ${quote(m.name)}` }))];
};
