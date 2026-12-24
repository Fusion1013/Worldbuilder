/**
 * The time engine (design §9): dates on notes, dated property values (`key@date`), what exists at a
 * given world time, where things were, and which links held. Pure functions of the vault data.
 *
 * World time is a day number in the world's default calendar. A cursor of `null` means timeless:
 * everything exists and properties show their plain (present) value.
 */
import { Calendar, GREGORIAN, type CalendarDef, type ParsedDate, type Precision } from "./calendar.ts";
import { everOccurs, nextInPattern, parseRecurring, patternSpans, type Occurrence, type RecurPattern } from "./almanac/recur.ts";
import { neverHolds, nextWhen, whenHolds, whenSpans, type WhenQuery } from "./almanac/when.ts";
import type { LinkRef, NoteRecord, Place, VaultPath } from "./types.ts";

export type Cursor = number | null;

export interface DateValue {
  from: number;               // first world day covered
  to: number;                 // last world day covered
  precision: Precision;
  approximate: boolean;
  parsed: ParsedDate;
  calendar: Calendar;
  warnings: string[];
}

export interface DatedValue { day: number; key: string; value: unknown; precision: Precision }

export interface NoteTime {
  start?: DateValue;
  end?: DateValue;
  /** Existence span in world days; ±Infinity for open ends. */
  from: number;
  to: number;
  dated: boolean;
  /** Its date repeats (`*-06-21`): it has no single place in time, and `from`–`to` stay open. */
  recurring: boolean;
  pattern?: RecurPattern;
  /** Or it takes place whenever this condition holds (ALMANAC.md §4.5). */
  occurs?: string;
  /** With `occurs`: days from each start. */
  lasts?: number;
  /** A history note (type extends event, or a session): its span ends with its start date. */
  history: boolean;
  calendar: Calendar;
  errors: string[];
  warnings: string[];
  /** Dated values per base key, sorted by day. */
  changes: Map<string, DatedValue[]>;
}

// ---------- calendars ----------

export class CalendarSet {
  readonly list: Calendar[] = [];
  readonly default: Calendar;
  readonly errors: string[];

  constructor(defs: CalendarDef[] = [], defaultId?: string, errors: string[] = []) {
    this.errors = [...errors];
    const want = defaultId?.toLowerCase();
    const first = defs.find((d) => d.id.toLowerCase() === want || d.name.toLowerCase() === want) ?? defs[0];
    if (defaultId && defs.length && !defs.some((d) => d.id.toLowerCase() === want || d.name.toLowerCase() === want)) this.errors.push(`default-calendar "${defaultId}" isn't one of the calendars`);
    const make = (d: CalendarDef) => { try { return new Calendar(d); } catch (e) { this.errors.push(`${d.id}: ${(e as Error).message}`); return null; } };
    this.default = (first && make({ ...first, epochOffset: 0 })) || new Calendar(GREGORIAN);
    this.list.push(this.default);
    for (const d of defs) {
      if (d === first) continue;
      let offset = d.epochOffset ?? 0;
      if (d.aligns) {
        const probe = make({ ...d, epochOffset: 0 });
        const a = probe?.parse(d.aligns.date), b = this.default.parse(d.aligns.default);
        if (probe && a?.ok && "value" in a && b.ok && "value" in b) offset = this.default.span(b.value)[0] - probe.span(a.value)[0];
        else this.errors.push(`${d.id}: aligns needs two valid dates`);
      }
      const c = make({ ...d, epochOffset: offset });
      if (c) this.list.push(c);
    }
  }

  get(name?: string | null): Calendar | undefined {
    if (!name) return this.default;
    const n = name.trim().toLowerCase();
    return this.list.find((c) => c.id.toLowerCase() === n || c.name.toLowerCase() === n);
  }

  /** Parse a date in a calendar (default: the world's). */
  parse(value: unknown, cal: Calendar = this.default, approximate = false): DateValue | { error: string; recurring?: boolean } {
    const r = cal.parse(value);
    if (!r.ok) return { error: r.error };
    if ("recurring" in r) return { error: "a repeating date", recurring: true };
    try {
      const [from, to] = cal.span(r.value);
      return { from, to, precision: r.value.precision, approximate, parsed: r.value, calendar: cal, warnings: r.warnings };
    } catch (e) { return { error: (e as Error).message }; }
  }

  /** "12 Frostmere 1040 AE" (or coarser) for a world day. */
  format(t: number, precision: Precision = "day", cal: Calendar = this.default): string {
    if (!Number.isFinite(t)) return t < 0 ? "the beginning" : "the end";
    return cal.formatLong(cal.fromWorld(t), precision);
  }

  /** The fc-date string for a world day in a calendar, at a precision. */
  fc(t: number, precision: Precision = "day", cal: Calendar = this.default): string {
    return cal.format({ date: cal.fromWorld(t), precision });
  }

  /** Start of the year/month containing t, and the next one. */
  floor(t: number, unit: Precision, cal: Calendar = this.default): number {
    const d = cal.fromWorld(t);
    if (unit === "year") return cal.span({ date: d, precision: "year" })[0];
    if (unit === "month") return cal.span({ date: d, precision: "month" })[0];
    return Math.floor(t);
  }

  /** Move by n years, months or days, keeping the day of the month where possible. */
  add(t: number, n: number, unit: Precision, cal: Calendar = this.default): number {
    if (unit === "day") return t + n;
    const d = cal.fromWorld(t);
    if (unit === "year") {
      const y = d.year + n;
      let m = Math.min(d.month, cal.def.months.length - 1);
      while (m > 0 && !cal.monthExists(m, y)) m--;
      const day = Math.min(d.day, Math.max(1, cal.daysInMonth(m, y)));
      return cal.toWorld({ year: y, month: m, day });
    }
    // months: step over months that don't occur this year
    let { year, month } = d;
    const step = n < 0 ? -1 : 1;
    for (let k = 0; k < Math.abs(n); k++) {
      do {
        month += step;
        if (month >= cal.def.months.length) { month = 0; year++; }
        if (month < 0) { month = cal.def.months.length - 1; year--; }
      } while (!cal.monthExists(month, year));
    }
    return cal.toWorld({ year, month, day: Math.min(d.day, cal.daysInMonth(month, year)) });
  }

  /** "1y", "6m", "2w", "30d" in days (average lengths of the default calendar). */
  duration(s: unknown): number | undefined {
    if (typeof s === "number") return s;
    const m = typeof s === "string" ? /^\s*(\d+(?:\.\d+)?)\s*([ymwd])\s*$/i.exec(s) : null;
    if (!m) return undefined;
    const n = Number(m[1]), y = this.default.meanYear;
    return Math.round(n * ({ y, m: y / this.default.regularMonths, w: 7, d: 1 } as Record<string, number>)[m[2].toLowerCase()]);
  }
}

// ---------- the engine ----------

export interface TimeContext {
  calendars: CalendarSet;
  isA(type: string, base: string): boolean;
  temporal(type: string, key: string): "step" | "linear" | undefined;
  resolve(target: string): VaultPath | undefined;
  get(path: VaultPath): NoteRecord | undefined;
  defaultSpace: string;
  /** Compile a note's `occurs`. */
  when(n: NoteRecord, src: string): WhenQuery;
}

const linkName = (s: string) => /^\s*!?\[\[([^\]|#^]+)/.exec(s)?.[1].trim() ?? s.trim();
const DATE_KEYS = ["fc-date", "fc-start", "fc-end", "fc-calendar", "fc-category", "fc-ignore", "fc-anchor", "date-precision"];

export class TimeEngine {
  readonly ctx: TimeContext;
  private cache = new WeakMap<NoteRecord, NoteTime>();

  constructor(ctx: TimeContext) { this.ctx = ctx; }

  get calendars() { return this.ctx.calendars; }

  /** Dates of a note (cached per record; records are replaced when the file changes). */
  noteTime(n: NoteRecord): NoteTime {
    let t = this.cache.get(n);
    if (t) return t;
    const cals = this.ctx.calendars;
    const d = n.data;
    const errors: string[] = [], warnings: string[] = [];
    let cal = cals.default;
    if (typeof d["fc-calendar"] === "string" && d["fc-calendar"].trim()) {
      const c = cals.get(d["fc-calendar"]);
      if (c) cal = c; else errors.push(`no calendar "${d["fc-calendar"]}"`);
    }
    const approx = d["date-precision"] === "approximate";
    const history = this.ctx.isA(n.type, "event") || this.ctx.isA(n.type, "session");
    let pattern: RecurPattern | undefined;
    const read = (key: string): DateValue | undefined => {
      if (!(key in d) || d[key] === null || d[key] === "") return undefined;
      const r = cals.parse(d[key], cal, approx);
      if ("error" in r) { 
        if (!r.recurring) errors.push(`${key}: ${r.error}`);
        else if (key === "fc-end") { if (!pattern) errors.push("fc-end can't repeat"); }
        else {
          const p = parseRecurring(d[key], cal, d.lasts);
          if ("error" in p) errors.push(`${key}: ${p.error}`);
          else { pattern = p; warnings.push(...p.warnings.map((w) => `${key}: ${w}`)); }
        }
        return undefined;
      }
      warnings.push(...r.warnings.map((w) => `${key}: ${w}`));
      return r;
    };
    const start = read("fc-date") ?? read("fc-start");
    let end = read("fc-end");
    if (pattern && d["fc-end"] !== undefined && d["fc-end"] !== null && d["fc-end"] !== "") {
      end = undefined;
      warnings.push("fc-end is ignored on a repeating date, also by Calendarium; use a range of days, or lasts");
    }
    let occurs: string | undefined, lasts: number | undefined;
    if (d.occurs !== undefined && d.occurs !== null && d.occurs !== "") {
      if (typeof d.occurs !== "string") errors.push("occurs should be a condition in quotes");
      else if (start || pattern) warnings.push("occurs is ignored, because the note has a date");
      else {
        occurs = d.occurs;
        const n = typeof d.lasts === "string" && d.lasts.trim() ? Number(d.lasts) : d.lasts;
        if (typeof n === "number" && Number.isInteger(n) && n >= 1) lasts = n;
        else if (n !== undefined && n !== null && n !== "") warnings.push("lasts should be a whole number of days");
      }
    }
    let from = -Infinity, to = Infinity;
    if (start) { from = start.from; to = history ? start.to : Infinity; }
    if (end) {
      to = end.to;
      if (start && end.to < start.from) { errors.push("fc-end is before fc-date"); to = start.to; }
    }
    // dated values: key@date
    const changes = new Map<string, DatedValue[]>();
    for (const [k, v] of Object.entries(d)) {
      const at = k.indexOf("@");
      if (at <= 0) continue;
      const base = k.slice(0, at);
      const r = cals.parse(k.slice(at + 1), cal);
      if ("error" in r) { errors.push(`${k}: ${r.recurring ? "a dated key can't repeat" : r.error}`); continue; }
      if (!changes.has(base)) changes.set(base, []);
      changes.get(base)!.push({ day: r.from, key: k, value: v, precision: r.precision });
    }
    for (const list of changes.values()) list.sort((a, b) => a.day - b.day);
    t = { start, end, from, to, dated: !!(start || end), recurring: !!pattern || occurs !== undefined, pattern, occurs, lasts, history, calendar: cal, errors, warnings, changes };
    this.cache.set(n, t);
    return t;
  }

  /** Is the note there at t (plus a linger after its end)? Timeless: always. */
  exists(n: NoteRecord, t: Cursor, linger = 0): boolean {
    if (t === null) return true;
    const s = this.noteTime(n);
    return t >= s.from && t <= s.to + linger;
  }

  /** The condition of a note that has one that can be read. */
  private whenOf(n: NoteRecord) {
    const s = this.noteTime(n), q = s.occurs !== undefined ? this.ctx.when(n, s.occurs) : undefined;
    return q?.ok ? q : undefined;
  }

  /** When a repeating note takes place within the world days from–to (both included); [] for other notes. */
  occurrences(n: NoteRecord, from: number, to: number): Occurrence[] {
    const s = this.noteTime(n);
    if (s.pattern) return patternSpans(s.calendar, s.pattern, from, to);
    const q = this.whenOf(n);
    return q ? whenSpans(q, from, to, s.lasts) : [];
  }
  /** The occurrence of a repeating note that is going on at t. */
  occurring(n: NoteRecord, t: Cursor): Occurrence | undefined { return t === null ? undefined : this.occurrences(n, t, t).pop(); }
  nextOccurrence(n: NoteRecord, t: number): Occurrence | undefined {
    const s = this.noteTime(n);
    if (s.pattern) return nextInPattern(s.calendar, s.pattern, t);
    const q = this.whenOf(n), r = q && nextWhen(q, t);
    return r ? (s.lasts ? { from: r.from, to: r.from + s.lasts - 1 } : r) : undefined;
  }
  private never = new WeakMap<NoteRecord, boolean>();
  /** A repeating date that no year has, or a condition that never holds. */
  neverOccurs(n: NoteRecord): boolean {
    const s = this.noteTime(n);
    if (!s.pattern) { const q = this.whenOf(n); return !!q && neverHolds(q); }
    let r = this.never.get(n);
    if (r === undefined) { r = !everOccurs(s.calendar, s.pattern); this.never.set(n, r); }
    return r;
  }

  /** Is it drawn on a map at t? As `exists`, but a repeating note only while it takes place (places stay). */
  onMap(n: NoteRecord, t: Cursor, linger = 0): boolean {
    if (t === null) return true;
    const s = this.noteTime(n);
    if (!s.recurring || this.ctx.isA(n.type, "place")) return this.exists(n, t, linger);
    const q = s.lasts ? undefined : this.whenOf(n);
    return q ? whenHolds(q, t) : !!this.occurring(n, t);
  }

  /** 1 inside the span; fading towards `minAlpha` during the linger after it; 0 outside. */
  alpha(n: NoteRecord, t: Cursor, linger = 0, minAlpha = 0.25): number {
    if (t === null) return 1;
    const s = this.noteTime(n);
    if (t < s.from) return 0;
    if (t <= s.to) return 1;
    if (!linger || t > s.to + linger) return 0;
    return 1 - (1 - minAlpha) * ((t - s.to) / linger);
  }

  /** Which key holds the value of `key` at t: "key", "key@date", or null (unknown at that time). */
  effectiveKey(n: NoteRecord, key: string, t: Cursor): string | null {
    const dated = this.noteTime(n).changes.get(key);
    if (t === null || !dated?.length) return key in n.data ? key : null;
    let best: DatedValue | undefined;
    for (const dv of dated) { if (dv.day <= t) best = dv; else break; }
    return best ? best.key : null;
  }

  /**
   * Value of `key` at t. The dated value with the latest date ≤ t; before all of them, undefined
   * (unknown); with no dated values, the plain value. `linear` fields interpolate numbers.
   */
  valueAt(n: NoteRecord, key: string, t: Cursor): unknown {
    const dated = this.noteTime(n).changes.get(key);
    if (t === null || !dated?.length) return n.data[key];
    let i = -1;
    for (let k = 0; k < dated.length; k++) { if (dated[k].day <= t) i = k; else break; }
    if (i < 0) return undefined;
    const cur = dated[i], next = dated[i + 1];
    if (next && typeof cur.value === "number" && typeof next.value === "number" && this.ctx.temporal(n.type, key) === "linear") {
      return cur.value + (next.value - cur.value) * ((t - cur.day) / (next.day - cur.day));
    }
    return cur.value;
  }

  /** Where a note is at t: its (dated) coords, else the place its `at` link points to. */
  placeAt(n: NoteRecord, t: Cursor, depth = 0): Place | undefined {
    const c = this.valueAt(n, "coords", t);
    if (Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === "number" && Number.isFinite(x))) {
      const sp = this.valueAt(n, "space", t);
      return { space: typeof sp === "string" && sp.trim() ? sp.trim() : this.ctx.defaultSpace, x: c[0] as number, y: c[1] as number };
    }
    if (depth > 4) return undefined;
    const at = this.valueAt(n, "at", t);
    if (typeof at === "string") {
      const p = this.ctx.resolve(linkName(at));
      const target = p && p !== n.path ? this.ctx.get(p) : undefined;
      if (target) return this.placeAt(target, t, depth + 1);
    }
    return undefined;
  }

  /** Links that hold at t: body links always; property links only from the value in force. */
  linksAt(n: NoteRecord, t: Cursor): LinkRef[] {
    if (!n.links.some((l) => l.source !== "body")) return n.links;
    const eff = new Map<string, string | null>();
    return n.links.filter((l) => {
      if (l.source === "body") return true;
      const key = l.source.slice(9);
      const base = key.includes("@") ? key.slice(0, key.indexOf("@")) : key;
      if (!eff.has(base)) eff.set(base, this.effectiveKey(n, base, t));
      return eff.get(base) === key;
    });
  }

  /** Dated property changes of a note (for timeline ticks): every `key@date`, except dates. */
  changesOf(n: NoteRecord): DatedValue[] {
    const out: DatedValue[] = [];
    for (const [k, list] of this.noteTime(n).changes) if (!DATE_KEYS.includes(k)) out.push(...list);
    return out.sort((a, b) => a.day - b.day);
  }

  /** Earliest and latest finite dates among these notes (spans and dated values). */
  range(notes: Iterable<NoteRecord>): [number, number] | null {
    let lo = Infinity, hi = -Infinity;
    for (const n of notes) {
      const s = this.noteTime(n);
      for (const x of [s.start?.from, s.start?.to, s.end?.from, s.end?.to]) if (x !== undefined) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      for (const list of s.changes.values()) for (const dv of list) { lo = Math.min(lo, dv.day); hi = Math.max(hi, dv.day); }
    }
    return lo <= hi ? [lo, hi] : null;
  }

  /** Every date where something starts, ends or changes (for "next event" stepping and density). */
  moments(notes: Iterable<NoteRecord>): number[] {
    const out: number[] = [];
    for (const n of notes) {
      const s = this.noteTime(n);
      if (s.start) out.push(s.start.from);
      if (s.end) out.push(s.end.from);
      for (const dv of this.changesOf(n)) out.push(dv.day);
    }
    return out.sort((a, b) => a - b);
  }

  // ---------- sessions (design §9.11) ----------

  /** Session notes in play order: by `session` number, then `played-on`, then in-world date. */
  sessions(notes: Iterable<NoteRecord>): NoteRecord[] {
    const num = (n: NoteRecord) => (typeof n.data.session === "number" ? n.data.session : Infinity);
    const played = (n: NoteRecord) => String(n.data["played-on"] ?? "");
    return [...notes].filter((n) => this.ctx.isA(n.type, "session"))
      .sort((a, b) => num(a) - num(b) || played(a).localeCompare(played(b)) || this.noteTime(a).from - this.noteTime(b).from);
  }

  /** In-world end of the latest session that isn't a flashback. */
  lastSession(notes: Iterable<NoteRecord>): { note: NoteRecord; day: number } | null {
    const list = this.sessions(notes).filter((n) => n.data.flashback !== true && this.noteTime(n).dated);
    const last = list.at(-1);
    if (!last) return null;
    const s = this.noteTime(last);
    return { note: last, day: Number.isFinite(s.to) ? s.to : s.from };
  }

  /** In-world time the party has played through: merged session spans. */
  playedThrough(notes: Iterable<NoteRecord>): [number, number][] {
    const spans = this.sessions(notes).map((n) => this.noteTime(n)).filter((s) => s.dated && Number.isFinite(s.from) && Number.isFinite(s.to)).map((s) => [s.from, s.to] as [number, number]).sort((a, b) => a[0] - b[0]);
    const out: [number, number][] = [];
    for (const s of spans) {
      const last = out.at(-1);
      if (last && s[0] <= last[1] + 1) last[1] = Math.max(last[1], s[1]); else out.push([...s]);
    }
    return out;
  }
}

// ---------- journeys (design §9.7: a simple journey is a `stops` list) ----------

export interface Stop { target: string; day?: number; label: string }

/**
 * `stops: ["[[Varn]]", "[[Greyford]] @ 1040-03-12", {at: "[[Thessa]]", date: "1040-04"}]`.
 * Stops without a date are spread evenly between their dated neighbours (or the journey's span).
 */
export function journeyStops(n: NoteRecord, engine: TimeEngine): { stops: Stop[]; errors: string[] } {
  const raw = n.data.stops;
  const errors: string[] = [];
  const nt = engine.noteTime(n);
  const out: Stop[] = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    let target: string | undefined, date: unknown;
    if (typeof s === "string") {
      const m = /^\s*(!?\[\[[^\]]+\]\]|[^@]+?)\s*(?:@\s*(.+))?$/.exec(s);
      if (m) { target = linkName(m[1]); date = m[2]?.trim(); }
    } else if (s && typeof s === "object") {
      const o = s as Record<string, unknown>;
      if (typeof o.at === "string") target = linkName(o.at);
      date = o.date;
    }
    if (!target) { errors.push("each stop needs a place link"); continue; }
    let day: number | undefined;
    if (date !== undefined && date !== null && date !== "") {
      const r = engine.calendars.parse(date, nt.calendar);
      if ("error" in r) errors.push(`stop ${target}: ${r.error}`); else day = r.from;
    }
    out.push({ target, day, label: target });
  }
  // fill in missing dates
  if (out.length) {
    if (out[0].day === undefined && Number.isFinite(nt.from)) out[0].day = nt.from;
    const lastEnd = Number.isFinite(nt.to) ? nt.to : undefined;
    if (out.length > 1 && out.at(-1)!.day === undefined && lastEnd !== undefined) out.at(-1)!.day = lastEnd;
    let i = 0;
    while (i < out.length) {
      if (out[i].day !== undefined) { i++; continue; }
      const prev = i - 1;
      let next = i;
      while (next < out.length && out[next].day === undefined) next++;
      if (prev >= 0 && next < out.length) {
        const a = out[prev].day!, b = out[next].day!;
        for (let k = i; k < next; k++) out[k].day = a + ((b - a) * (k - prev)) / (next - prev);
      }
      i = next;
    }
  }
  return { stops: out, errors };
}

/** Position along a route at t: index of the leg and the fraction along it (null: not started yet). */
export function routeProgress(days: (number | undefined)[], t: Cursor): { leg: number; f: number } | null {
  const done = { leg: Math.max(0, days.length - 2), f: 1 };
  if (t === null || !days.length) return done;
  const first = days.find((d) => d !== undefined);
  if (first === undefined) return done;
  if (t < first) return null;
  for (let i = 0; i < days.length - 1; i++) {
    const a = days[i], b = days[i + 1];
    if (a === undefined || b === undefined) continue;
    if (t <= b) return { leg: i, f: b > a ? Math.max(0, Math.min(1, (t - a) / (b - a))) : 1 };
  }
  return done;
}

// ---------- interval index ----------

export interface Span { id: number; from: number; to: number }

/**
 * Spans sorted by start, with a running maximum of ends so "what is active at t" can stop early.
 * Built once per vault version; fast enough for tens of thousands of notes.
 */
export class SpanIndex {
  private byStart: Span[];
  private maxEnd: Float64Array;
  constructor(spans: Span[]) {
    this.byStart = [...spans].sort((a, b) => a.from - b.from);
    this.maxEnd = new Float64Array(this.byStart.length);
    let m = -Infinity;
    this.byStart.forEach((s, i) => { m = Math.max(m, s.to); this.maxEnd[i] = m; });
  }
  /** Ids of spans with from ≤ t ≤ to + linger. */
  activeAt(t: number, linger = 0): number[] {
    const out: number[] = [];
    let lo = 0, hi = this.byStart.length - 1, last = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (this.byStart[mid].from <= t) { last = mid; lo = mid + 1; } else hi = mid - 1; }
    for (let i = last; i >= 0; i--) {
      if (this.maxEnd[i] + linger < t) break;
      const s = this.byStart[i];
      if (s.to + linger >= t) out.push(s.id);
    }
    return out;
  }
  /** Ids of spans overlapping [a, b]. */
  overlapping(a: number, b: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.byStart.length && this.byStart[i].from <= b; i++) if (this.byStart[i].to >= a) out.push(this.byStart[i].id);
    return out;
  }
}
