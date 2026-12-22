/**
 * Calendars (design §9.2). A calendar maps dates to a day number; the world's **default** calendar's
 * day number is world time, and other calendars are aligned to it with an offset.
 *
 * The model follows Calendarium's (months with lengths, intercalary months, months that only occur
 * every N years, leap days with interval conditions, eras, moons), so its calendars import cleanly.
 * Ported from the Phase 0 spike, with weekdays now skipping intercalary days as Calendarium does.
 */
import { parse as parseYaml, parseDocument, isCollection, isMap, isSeq, type YAMLMap } from "yaml";
import { skyErrors } from "./almanac/sky.ts";
import { WB_FOLDER } from "./world.ts";

export const CALENDARS_FOLDER = `${WB_FOLDER}/calendars`;

export interface MonthDef {
  name: string;
  short?: string;
  length: number;
  /** Not part of the week cycle (festival days). */
  intercalary?: boolean;
  /** Only exists in years where (year - offset) % interval == 0. */
  interval?: number;
  offset?: number;
}

export interface LeapCondition { interval: number; exclusive?: boolean; ignore?: boolean }

export interface LeapDayDef {
  name: string;
  /** Index into months. The day is added at the end of that month. */
  month: number;
  conditions: LeapCondition[];
  offset?: number;
  intercalary?: boolean;
}

export interface EraDef { name: string; abbr?: string; fromYear: number; toYear?: number }
/** Average years between eclipses. `partial` counts those that are only partial. */
export interface EclipseRates { partial?: number; total?: number }
export interface EclipseDef {
  solar?: EclipseRates;
  lunar?: EclipseRates;
  /** Years for the pattern to go round. */
  nodes?: number;
  /** Days from day 0 to a moment when an eclipse is certain; set by "Make one happen on…". */
  start?: number;
}
export interface MoonDef { name: string; cycle: number; shift?: number; color?: string; /** A link to its note, or to a heading. */ note?: string; eclipses?: EclipseDef }
/** `returns`: days between two times it is at its brightest. `shift`: days from day 0 to the middle of one. */
export interface PlanetDef { name: string; returns: number; shift?: number; color?: string; /** A link to its note, or to a heading. */ note?: string }
/** A total solar eclipse of the first moon while the others are in front of the sun too. `every`: average years. */
export interface DoubleEclipseDef { name: string; moons: string[]; every: number }

/** A season starts on a day (default 1) of a month (an index into months) and lasts until the next one. */
export interface SeasonDef { name: string; month: number; day?: number; color?: string }

export interface CalendarDef {
  id: string;
  name: string;
  months: MonthDef[];
  leapDays?: LeapDayDef[];
  weekdays?: string[];
  /** Weekday index of day 0. */
  firstWeekday?: number;
  eras?: EraDef[];
  moons?: MoonDef[];
  doubleEclipses?: DoubleEclipseDef[];
  planets?: PlanetDef[];
  seasons?: SeasonDef[];
  /** South of the equator, the season half a year away. */
  southernSeasons?: "opposite";
  /** Written after years: "1040 AE". */
  epochName?: string;
  firstYear?: number;
  dayHours?: number;
  /** Day 0 of this calendar in world time (set from `aligns` or `epoch-offset`). */
  epochOffset?: number;
  /** "this date in this calendar is that date in the default calendar". */
  aligns?: { date: string; default: string };
  /** Where an imported calendar came from, and a hash of the source, to notice drift. */
  importedFrom?: string;
  importHash?: string;
}

export interface CalDate { year: number; month: number; day: number }   // month 0-based, day 1-based
export type Precision = "year" | "month" | "day";
export interface ParsedDate { date: CalDate; precision: Precision; order?: string }
export type ParseResult =
  | { ok: true; value: ParsedDate; warnings: string[] }
  | { ok: true; recurring: true; raw: unknown; warnings: string[] }
  | { ok: false; error: string };

const mod = (a: number, n: number) => ((a % n) + n) % n;
const fdiv = (a: number, n: number) => Math.floor(a / n);

/** Exactly Calendarium's testLeapDay() semantics. */
export function leapDayOccurs(ld: LeapDayDef, year: number): boolean {
  const off = ld.offset ?? 0;
  const conds = [...ld.conditions].filter((c) => !c.ignore).sort((a, b) => a.interval - b.interval);
  return conds.some(({ interval, exclusive }, i, arr) => {
    if (!interval) return false;
    if (exclusive && i === 0) return mod(year - off, interval) !== 0;
    if (exclusive) return false;
    const next = arr[i + 1];
    if (next && next.exclusive) return mod(year - off, interval) === 0 && mod(year - off, next.interval) !== 0;
    return mod(year - off, interval) === 0;
  });
}

function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a; }
function lcm(a: number, b: number): number { return (a / gcd(a, b)) * b; }

export class Calendar {
  readonly def: CalendarDef;
  private period: number;
  private prefix: number[];        // days in years [0, i) of one period
  private interPrefix: number[];   // intercalary days in years [0, i)
  private periodDays: number;
  private periodInter: number;

  constructor(def: CalendarDef) {
    if (!def.months.length) throw new Error("a calendar needs at least one month");
    if (def.months.some((m) => !(m.length >= 0))) throw new Error("month lengths must be numbers");
    this.def = def;
    let p = 1;
    for (const m of def.months) if (m.interval && m.interval > 1) p = lcm(p, m.interval);
    for (const ld of def.leapDays ?? []) for (const c of ld.conditions) if (c.interval > 0 && !c.ignore) p = lcm(p, c.interval);
    if (p > 1_000_000) throw new Error(`the calendar repeats only every ${p} years; simplify its leap rules`);
    this.period = p;
    this.prefix = [0];
    this.interPrefix = [0];
    for (let y = 0; y < p; y++) {
      this.prefix.push(this.prefix[y] + this.daysInYear(y));
      this.interPrefix.push(this.interPrefix[y] + this.intercalaryDaysInYear(y));
    }
    this.periodDays = this.prefix[p];
    this.periodInter = this.interPrefix[p];
    if (this.periodDays <= 0) throw new Error("the calendar has no days");
  }

  get id() { return this.def.id; }
  get name() { return this.def.name; }

  monthExists(m: number, year: number): boolean {
    const md = this.def.months[m];
    if (!md) return false;
    if (!md.interval || md.interval <= 1) return true;
    return mod(year - (md.offset ?? 0), md.interval) === 0;
  }

  private leapDaysIn(m: number, year: number, intercalaryOnly = false): number {
    let n = 0;
    for (const ld of this.def.leapDays ?? []) if (ld.month === m && (!intercalaryOnly || ld.intercalary) && leapDayOccurs(ld, year)) n++;
    return n;
  }

  daysInMonth(m: number, year: number): number {
    if (!this.monthExists(m, year)) return 0;
    return this.def.months[m].length + this.leapDaysIn(m, year);
  }

  daysInYear(year: number): number {
    let n = 0;
    for (let m = 0; m < this.def.months.length; m++) n += this.daysInMonth(m, year);
    return n;
  }

  private intercalaryDaysInYear(year: number): number {
    let n = 0;
    for (let m = 0; m < this.def.months.length; m++) {
      if (!this.monthExists(m, year)) continue;
      n += this.def.months[m].intercalary ? this.daysInMonth(m, year) : this.leapDaysIn(m, year, true);
    }
    return n;
  }

  /** Average year length, for durations like "1y". */
  get meanYear(): number { return this.periodDays / this.period; }
  /** Months that occur every year and aren't intercalary. */
  get regularMonths(): number { return Math.max(1, this.def.months.filter((m) => !m.intercalary && !(m.interval && m.interval > 1)).length); }

  /** Days from the start of year 0 to the start of `year`. O(1). */
  daysBeforeYear(year: number): number {
    return fdiv(year, this.period) * this.periodDays + this.prefix[mod(year, this.period)];
  }

  toDay(d: CalDate): number {
    if (!this.monthExists(d.month, d.year)) throw new RangeError(`${this.def.months[d.month]?.name ?? "that month"} doesn't occur in year ${d.year}`);
    const dim = this.daysInMonth(d.month, d.year);
    if (d.day < 1 || d.day > dim) throw new RangeError(`day ${d.day} is out of range for ${this.def.months[d.month].name} ${d.year} (${dim} days)`);
    let n = this.daysBeforeYear(d.year);
    for (let m = 0; m < d.month; m++) n += this.daysInMonth(m, d.year);
    return n + d.day - 1;
  }

  fromDay(day: number): CalDate {
    day = Math.floor(day);
    let year = Math.floor(day / this.meanYear);
    while (this.daysBeforeYear(year) > day) year--;
    while (this.daysBeforeYear(year + 1) <= day) year++;
    let rest = day - this.daysBeforeYear(year);
    for (let m = 0; m < this.def.months.length; m++) {
      const dim = this.daysInMonth(m, year);
      if (rest < dim) return { year, month: m, day: rest + 1 };
      rest -= dim;
    }
    throw new Error("unreachable");
  }

  /** World time from this calendar's day number, and back. */
  toWorld(d: CalDate): number { return this.toDay(d) + (this.def.epochOffset ?? 0); }
  fromWorld(t: number): CalDate { return this.fromDay(t - (this.def.epochOffset ?? 0)); }

  /** Days covered by a (possibly partial) date, in world time: [first, last]. */
  span(p: ParsedDate): [number, number] {
    const off = this.def.epochOffset ?? 0;
    const { year, month } = p.date;
    if (p.precision === "year") return [this.daysBeforeYear(year) + off, this.daysBeforeYear(year + 1) - 1 + off];
    if (p.precision === "month") {
      const first = this.toDay({ year, month, day: 1 });
      return [first + off, first + this.daysInMonth(month, year) - 1 + off];
    }
    const d = this.toDay(p.date) + off;
    return [d, d];
  }

  /** Week days before `day` (intercalary days don't advance the week, as in Calendarium). */
  private weekCount(day: number): number {
    const d = this.fromDay(day);
    let inter = fdiv(d.year, this.period) * this.periodInter + this.interPrefix[mod(d.year, this.period)];
    for (let m = 0; m < d.month; m++) {
      if (!this.monthExists(m, d.year)) continue;
      inter += this.def.months[m].intercalary ? this.daysInMonth(m, d.year) : this.leapDaysIn(m, d.year, true);
    }
    const md = this.def.months[d.month];
    if (md.intercalary) inter += d.day - 1;
    return day - inter;
  }

  /** Weekday name of a world day, or undefined on intercalary days and in calendars without weeks. */
  weekday(t: number): string | undefined {
    const wd = this.def.weekdays;
    if (!wd?.length) return undefined;
    const day = t - (this.def.epochOffset ?? 0);
    const d = this.fromDay(day);
    const md = this.def.months[d.month];
    if (md.intercalary) return undefined;
    const ldInter = (this.def.leapDays ?? []).filter((l) => l.month === d.month && l.intercalary && leapDayOccurs(l, d.year)).length;
    if (ldInter && d.day > md.length) return undefined;   // the intercalary leap day itself
    return wd[mod(this.weekCount(day) + (this.def.firstWeekday ?? 0), wd.length)];
  }

  era(year: number): EraDef | undefined {
    return (this.def.eras ?? []).find((e) => year >= e.fromYear && (e.toYear === undefined || year <= e.toYear));
  }

  /** Moon phases at a world day: 0 = new, 0.5 = full. */
  moonPhases(t: number): { name: string; phase: number; color?: string }[] {
    return (this.def.moons ?? []).filter((m) => m.cycle > 0).map((m) => ({ name: m.name, color: m.color, phase: mod(t - (this.def.epochOffset ?? 0) - (m.shift ?? 0), m.cycle) / m.cycle }));
  }

  // ---------- fc-date parsing, compatible with Calendarium ----------

  resolveMonth(seg: string): number | undefined {
    if (/^\d+$/.test(seg)) {
      const n = Number(seg);
      return n >= 1 && n <= this.def.months.length ? n - 1 : undefined;
    }
    const s = seg.toLowerCase();
    const idx = this.def.months.findIndex((m) => m.name.toLowerCase().startsWith(s) || m.short?.toLowerCase().startsWith(s));
    return idx >= 0 ? idx : undefined;
  }

  /** Parse an `fc-date` value as YAML hands it over: a string, a number, or {year, month, day}. */
  parse(value: unknown): ParseResult {
    const warnings: string[] = [];
    if (value === null || value === undefined || value === "") return { ok: false, error: "empty date" };
    if (typeof value === "number") {
      warnings.push(`Calendarium reads the bare number ${value} as a repeating event; write the year as a quoted string, "${pad4(value)}"`);
      if (!Number.isInteger(value)) return { ok: false, error: `not a year: ${value}` };
      return { ok: true, value: { date: { year: value, month: 0, day: 1 }, precision: "year" }, warnings };
    }
    if (value instanceof Date) {
      return this.fromSegments([String(value.getUTCFullYear()), String(value.getUTCMonth() + 1), String(value.getUTCDate())], undefined, warnings);
    }
    if (typeof value === "object") {
      const o = value as Record<string, unknown>;
      if ([o.year, o.month, o.day].some((x) => x === "*")) return { ok: true, recurring: true, raw: value, warnings };
      const segs = [o.year, o.month, o.day].map((x) => (x === undefined || x === null ? undefined : String(x)));
      return this.fromSegments(segs, typeof o.order === "string" ? o.order : undefined, warnings);
    }
    if (typeof value !== "string") return { ok: false, error: "unsupported date value" };
    const segs = value.trim().split(/(?!^)[-–—](?![^[]*])/);
    if (segs.some((s) => s === "*" || s.startsWith("["))) return { ok: true, recurring: true, raw: value, warnings };
    return this.fromSegments([segs[0], segs[1], segs[2]], segs[3], warnings);
  }

  private fromSegments(segs: (string | undefined)[], order: string | undefined, warnings: string[]): ParseResult {
    const [ys, ms, ds] = segs.map((s) => s?.trim());
    if (!ys || !/^-?\d+$/.test(ys)) return { ok: false, error: `"${ys ?? ""}" isn't a year` };
    const year = Number(ys);
    if (!ms) return { ok: true, value: { date: { year, month: 0, day: 1 }, precision: "year", order }, warnings };
    const month = this.resolveMonth(ms);
    if (month === undefined) return { ok: false, error: `no month "${ms}" in ${this.name}` };
    if (!this.monthExists(month, year)) return { ok: false, error: `${this.def.months[month].name} doesn't occur in year ${year}` };
    if (!ds) return { ok: true, value: { date: { year, month, day: 1 }, precision: "month", order }, warnings };
    if (!/^\d+$/.test(ds)) return { ok: false, error: `"${ds}" isn't a day` };
    const day = Number(ds);
    const dim = this.daysInMonth(month, year);
    if (day < 1 || day > dim) return { ok: false, error: `${this.def.months[month].name} ${year} has ${dim} days` };
    return { ok: true, value: { date: { year, month, day }, precision: "day", order }, warnings };
  }

  /** The string Worldbuilder writes: zero-padded, numeric month (Calendarium reads it). */
  format(p: ParsedDate): string {
    const y = pad4(p.date.year);
    if (p.precision === "year") return y;
    const m = String(p.date.month + 1).padStart(2, "0");
    if (p.precision === "month") return `${y}-${m}`;
    return `${y}-${m}-${String(p.date.day).padStart(2, "0")}`;
  }

  /** "12 Frostmere 1040 AE", "Frostmere 1040 AE", "1040 AE". */
  formatLong(d: CalDate, precision: Precision = "day"): string {
    const era = this.era(d.year);
    const suffix = era?.abbr ?? this.def.epochName;
    const y = `${d.year}${suffix ? " " + suffix : ""}`;
    if (precision === "year") return y;
    const mn = this.def.months[d.month]?.name ?? "?";
    if (precision === "month") return `${mn} ${y}`;
    return `${d.day} ${mn} ${y}`;
  }

  // ---------- Calendarium import ----------

  /** A calendar from Calendarium's settings (`data.json` → `calendars[]`). */
  static defFromCalendarium(c: any): CalendarDef {
    const st = c.static ?? {};
    const months: MonthDef[] = (st.months ?? []).map((m: any) => ({
      name: String(m.name ?? "Month"), short: m.short || undefined, length: Number(m.length) || 0,
      intercalary: m.type === "intercalary" || undefined,
      interval: m.interval && m.interval > 1 ? m.interval : undefined,
      offset: m.offset || undefined,
    }));
    const leapDays: LeapDayDef[] = (st.leapDays ?? []).map((l: any) => ({
      name: String(l.name ?? "Leap day"), month: Number(l.timespan) || 0, offset: l.offset || undefined, intercalary: !!l.intercalary || undefined,
      conditions: (l.interval ?? []).map((i: any) => ({ interval: Number(i.interval) || 0, exclusive: !!i.exclusive || undefined, ignore: !!i.ignore || undefined })),
    }));
    const eras: EraDef[] = (st.eras ?? []).filter((e: any) => !e.isStartingEra && e.date).map((e: any) => ({ name: String(e.name), fromYear: Number(e.date.year) }))
      .sort((a: EraDef, b: EraDef) => a.fromYear - b.fromYear);
    for (let i = 0; i < eras.length - 1; i++) eras[i].toYear = eras[i + 1].fromYear - 1;
    const starting = (st.eras ?? []).find((e: any) => e.isStartingEra);
    if (starting) eras.unshift({ name: String(starting.name), fromYear: -1e9, toYear: eras[0] ? eras[0].fromYear - 1 : undefined });
    const moons: MoonDef[] = (st.moons ?? []).map((m: any) => ({ name: String(m.name), cycle: Number(m.cycle) || 0, shift: Number(m.offset) || undefined, color: m.faceColor || undefined }));
    return {
      id: slug(String(c.name ?? c.id ?? "calendar")), name: String(c.name ?? "Calendar"),
      months, leapDays: leapDays.length ? leapDays : undefined,
      weekdays: (st.weekdays ?? []).map((w: any) => String(w.name)),
      firstWeekday: typeof st.firstWeekDay === "number" ? st.firstWeekDay : undefined,
      eras: eras.length ? eras : undefined, moons: moons.length ? moons : undefined,
      importedFrom: `calendarium:${c.id ?? c.name}`,
    };
  }
}

const pad4 = (y: number) => (y < 0 ? "-" + String(-y).padStart(4, "0") : String(y).padStart(4, "0"));

export const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "calendar";

/** A plain calendar used when a world has none: Gregorian months and leap rule, years as written. */
export const GREGORIAN: CalendarDef = {
  id: "gregorian", name: "Gregorian",
  months: [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31].map((length, i) => ({
    name: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][i], length,
  })),
  leapDays: [{ name: "Leap Day", month: 1, conditions: [{ interval: 4 }, { interval: 100, exclusive: true }, { interval: 400 }] }],
  weekdays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  firstWeekday: 5,   // 1 January of year 0 (proleptic) was a Saturday
};

// ---------- YAML ----------

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** A month by its number (from 1) or its name. */
function monthIndex(months: MonthDef[], v: unknown): number | undefined {
  if (typeof v === "number") return Number.isInteger(v) && v >= 1 && v <= months.length ? v - 1 : undefined;
  const s = str(v)?.toLowerCase();
  const i = months.findIndex((m) => m.name.toLowerCase() === s);
  return i >= 0 ? i : undefined;
}
/** Where a season starts: "Highsun", or "Seedtide 15". */
function seasonFrom(months: MonthDef[], v: unknown): { month: number; day?: number } | undefined {
  const whole = monthIndex(months, v);
  if (whole !== undefined) return { month: whole };
  const m = /^(.*\S)\s+(\d+)$/.exec(str(v) ?? "");
  const month = m ? monthIndex(months, m[1]) : undefined;
  return month === undefined || Number(m![2]) < 1 ? undefined : { month, day: Number(m![2]) > 1 ? Number(m![2]) : undefined };
}

/** Read `_worldbuilder/calendars/<id>.yaml`. */
export function parseCalendarYaml(id: string, text: string): { def?: CalendarDef; errors: string[] } {
  const errors: string[] = [];
  let raw: any;
  try { raw = parseYaml(text); } catch (e) { return { errors: ["can't be read: " + (e instanceof Error ? e.message : String(e))] }; }
  if (!raw || typeof raw !== "object") return { errors: ["is empty"] };
  const months: MonthDef[] = [];
  for (const m of Array.isArray(raw.months) ? raw.months : []) {
    if (!m || typeof m !== "object") { errors.push("each month needs a name and days"); continue; }
    const length = num(m.days ?? m.length);
    if (length === undefined || length < 0) { errors.push(`month ${m.name ?? months.length + 1} needs a number of days`); continue; }
    months.push({ name: str(m.name) ?? `Month ${months.length + 1}`, short: str(m.short), length, intercalary: m.intercalary === true || undefined, interval: num(m.every), offset: num(m.offset) });
  }
  if (!months.length) return { errors: [...errors, "needs a list of months"] };
  const leapDays: LeapDayDef[] = [];
  for (const l of Array.isArray(raw["leap-days"]) ? raw["leap-days"] : []) {
    const month = monthIndex(months, l?.month);
    if (month === undefined) { errors.push(`leap day: no month "${l?.month}"`); continue; }
    const conditions: LeapCondition[] = [];
    if (num(l.every)) conditions.push({ interval: l.every });
    if (num(l["except-every"])) conditions.push({ interval: l["except-every"], exclusive: true });
    if (num(l["but-every"])) conditions.push({ interval: l["but-every"] });
    if (!conditions.length) { errors.push(`leap day in ${months[month].name} needs "every"`); continue; }
    leapDays.push({ name: str(l.name) ?? "Leap day", month, conditions, offset: num(l.offset), intercalary: l.intercalary === true || undefined });
  }
  const eras: EraDef[] = [];
  for (const e of Array.isArray(raw.eras) ? raw.eras : []) {
    if (!e || typeof e !== "object" || !str(e.name)) continue;
    eras.push({ name: str(e.name)!, abbr: str(e.abbr), fromYear: num(e.from) ?? -1e9, toYear: num(e.to) });
  }
  const moons: MoonDef[] = [];
  for (const m of Array.isArray(raw.moons) ? raw.moons : []) {
    if (m && typeof m === "object" && str(m.name) && num(m.cycle)) {
      const note = str(m.note), eclipses = eclipsesOf(m.eclipses);
      moons.push({ name: str(m.name)!, cycle: m.cycle, shift: num(m.shift), color: str(m.color), ...(note && { note }), ...(eclipses && { eclipses }) });
    }
  }
  const doubles: DoubleEclipseDef[] = [];
  for (const d of Array.isArray(raw["double-eclipses"]) ? raw["double-eclipses"] : []) {
    if (!d || typeof d !== "object" || !str(d.name) || !Array.isArray(d.moons) || !num(d.every)) { errors.push("each double eclipse needs a name, moons and every (years)"); continue; }
    doubles.push({ name: str(d.name)!, moons: d.moons.map(String), every: d.every });
  }
  const planets: PlanetDef[] = [];
  for (const p of Array.isArray(raw.planets) ? raw.planets : []) {
    if (!p || typeof p !== "object" || !str(p.name) || !(num(p.returns)! > 0)) { errors.push("each planet needs a name and returns (days)"); continue; }
    const note = str(p.note);
    planets.push({ name: str(p.name)!, returns: p.returns, shift: num(p.shift), color: str(p.color), ...(note && { note }) });
  }
  const seasons: SeasonDef[] = [];
  for (const s of Array.isArray(raw.seasons) ? raw.seasons : []) {
    if (!s || typeof s !== "object" || !str(s.name)) { errors.push("each season needs a name and from"); continue; }
    const from = seasonFrom(months, s.from);
    if (!from) { errors.push(`season ${s.name}: "${s.from ?? ""}" isn't a month, or a month and day`); continue; }
    seasons.push({ name: str(s.name)!, ...from, color: str(s.color) });
  }
  const south = raw["southern-seasons"];
  if (south !== undefined && south !== null && south !== "opposite") errors.push('southern-seasons can only be "opposite"');
  const def: CalendarDef = {
    id, name: str(raw.name) ?? id, months,
    leapDays: leapDays.length ? leapDays : undefined,
    weekdays: Array.isArray(raw.weekdays) ? raw.weekdays.map(String) : undefined,
    firstWeekday: num(raw["first-weekday"]),
    eras: eras.length ? eras : undefined,
    moons: moons.length ? moons : undefined,
    doubleEclipses: doubles.length ? doubles : undefined,
    ...(planets.length && { planets }),
    seasons: seasons.length ? seasons : undefined,
    southernSeasons: south === "opposite" ? "opposite" : undefined,
    epochName: str(raw["epoch-name"]),
    firstYear: num(raw["first-year"]),
    dayHours: num(raw["day-hours"]),
    epochOffset: num(raw["epoch-offset"]),
    aligns: raw.aligns && typeof raw.aligns === "object" && str(raw.aligns.date) && str(raw.aligns.default) ? { date: str(raw.aligns.date)!, default: str(raw.aligns.default)! } : undefined,
    importedFrom: str(raw["imported-from"]),
    importHash: str(raw["import-hash"]),
  };
  try { errors.push(...skyErrors(new Calendar(def))); } catch (e) { return { errors: [...errors, (e as Error).message] }; }
  return { def, errors };
}

function eclipsesOf(v: any): EclipseDef | undefined {
  if (!v || typeof v !== "object") return undefined;
  const rates = (r: any): EclipseRates | undefined => { const o = { partial: num(r?.partial), total: num(r?.total) }; return o.partial || o.total ? o : undefined; };
  return { solar: rates(v.solar), lunar: rates(v.lunar), nodes: num(v.nodes), start: num(v.start) };
}
/** Without the parts that say nothing; undefined when none is left. */
function filled(v: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const out = Object.entries(v ?? {}).map(([k, x]) => [k, x && typeof x === "object" && !Array.isArray(x) ? filled(x as Record<string, unknown>) : x] as const).filter(([, x]) => x !== undefined);
  return out.length ? Object.fromEntries(out) : undefined;
}

/** Does the file already say this? (`false` and nothing at all are the same, and so are 5000 and "5000".) */
function sameValue(old: unknown, v: unknown): boolean {
  if (v === undefined) return old === undefined || old === null || old === false;
  if (Array.isArray(v)) return Array.isArray(old) && old.length === v.length && v.every((x, i) => sameValue(old[i], x));
  return typeof v === "boolean" ? old === v : old !== null && typeof old !== "object" && String(old) === String(v);
}

/** Write a calendar back, editing the existing YAML so comments and unknown keys survive, also those inside a list's items. */
export function writeCalendarText(prev: string | null, d: CalendarDef): string {
  const doc = parseDocument(prev ?? "");
  if (!isMap(doc.contents)) doc.contents = doc.createNode({}) as any;
  const set = (path: string[], v: unknown) => {
    if (v === "" || (Array.isArray(v) && !v.length)) v = undefined;
    const old = doc.getIn(path);
    if (sameValue(isCollection(old) ? old.toJS(doc) : old, v)) return;
    if (v === undefined) doc.deleteIn(path); else doc.setIn(path, v);
  };
  set(["name"], d.name);
  set(["epoch-name"], d.epochName);
  set(["first-year"], d.firstYear);
  set(["weekdays"], d.weekdays);
  set(["first-weekday"], d.firstWeekday || undefined);
  /**
   * A list of named things. Each keeps the item it had, found by name; a renamed one is the item in
   * the same place whose name is gone. `same` says when a value that looks different isn't.
   */
  const list = (key: string, items: Record<string, unknown>[], same: (k: string, old: unknown, i: number) => boolean = () => false) => {
    if (!items.length) { set([key], undefined); return; }
    const cur = doc.get(key);
    const seq = isSeq(cur) ? cur : null;
    const old = (seq?.items ?? []).map((node) => (isMap(node) ? node : null));
    const nameOf = (m: YAMLMap | null | undefined) => (m ? String(m.get("name") ?? "") : undefined);
    const used = new Set<number>(), from: number[] = items.map(() => -1);
    const take = (i: number, k: number) => { from[i] = k; used.add(k); };
    items.forEach((it, i) => { if (nameOf(old[i]) === String(it.name)) take(i, i); });
    items.forEach((it, i) => { if (from[i] < 0) { const k = old.findIndex((m, k) => !!m && !used.has(k) && nameOf(m) === String(it.name)); if (k >= 0) take(i, k); } });
    items.forEach((_, i) => { if (from[i] < 0 && old[i] && !used.has(i)) take(i, i); });
    const flow = old.find((m) => m)?.flow ?? true;
    const nodes = items.map((it, i) => {
      const m = old[from[i]];
      if (!m) {
        const n = doc.createNode(Object.fromEntries(Object.entries(it).filter(([, v]) => v !== undefined && v !== false)));
        (n as YAMLMap).flow = flow;
        return n;
      }
      const edit = (m: YAMLMap, it: Record<string, unknown>, keys = Object.keys(it)) => {
        for (const k of keys) {
          const v = it[k], node = m.get(k), o = isSeq(node) ? node.toJS(doc) : node;
          if (sameValue(o, v) || same(k, o, i)) continue;
          if (v && typeof v === "object" && !Array.isArray(v) && isMap(node)) edit(node, v as Record<string, unknown>, k === "eclipses" ? ["solar", "lunar", "nodes", "start"] : ["partial", "total"]);
          else if (v === undefined) m.delete(k);
          else if (typeof v === "object") { const n = doc.createNode(v) as YAMLMap; n.flow = true; m.set(k, n); }
          else m.set(k, v);
        }
      };
      edit(m, it);
      return m;
    });
    if (seq) seq.items = nodes; else doc.set(key, doc.createNode(nodes));
  };
  // a month's days may be written as `length`
  const months = doc.get("months"), lengths = isSeq(months) && months.items.some((m) => isMap(m) && m.has("length"));
  if (lengths) for (const m of months.items) if (isMap(m) && m.has("length")) { if (!m.has("days")) m.set("days", m.get("length")); m.delete("length"); }
  list("months", d.months.map((m) => ({ name: m.name, short: m.short, days: m.length, intercalary: m.intercalary || undefined, every: m.interval, offset: m.offset })));
  list("leap-days", (d.leapDays ?? []).map((l) => {
    const inc = l.conditions.filter((c) => !c.exclusive).map((c) => c.interval).sort((a, b) => a - b);
    const exc = l.conditions.find((c) => c.exclusive)?.interval;
    return { name: l.name, month: d.months[l.month]?.name ?? l.month + 1, every: inc[0], "except-every": exc, "but-every": inc[1], offset: l.offset, intercalary: l.intercalary || undefined };
  }), (k, old, i) => k === "month" && (old === d.leapDays![i].month + 1 || (typeof old === "string" && old.trim().toLowerCase() === d.months[d.leapDays![i].month]?.name.toLowerCase())));
  list("eras", (d.eras ?? []).map((e) => ({ name: e.name, abbr: e.abbr, from: e.fromYear > -1e8 ? e.fromYear : undefined, to: e.toYear })));
  list("moons", (d.moons ?? []).map((m) => ({ name: m.name, cycle: m.cycle, shift: m.shift, color: m.color, note: m.note, eclipses: filled(m.eclipses as Record<string, unknown> | undefined) })));
  list("double-eclipses", (d.doubleEclipses ?? []).map((x) => ({ name: x.name, moons: x.moons, every: x.every })));
  list("planets", (d.planets ?? []).map((p) => ({ name: p.name, returns: p.returns, shift: p.shift, color: p.color, note: p.note })));
  list("seasons", (d.seasons ?? []).map((s) => ({ name: s.name, from: `${d.months[s.month]?.name ?? s.month + 1}${(s.day ?? 1) > 1 ? ` ${s.day}` : ""}`, color: s.color })),
    (k, old, i) => { const s = d.seasons![i], was = k === "from" ? seasonFrom(d.months, old) : undefined; return !!was && was.month === s.month && (was.day ?? 1) === (s.day ?? 1); });
  set(["southern-seasons"], d.southernSeasons);
  set(["day-hours"], d.dayHours);
  set(["epoch-offset"], d.aligns ? undefined : d.epochOffset || undefined);
  const al = doc.get("aligns", true);
  if (!d.aligns) set(["aligns"], undefined);
  else if (isMap(al)) { set(["aligns", "date"], d.aligns.date); set(["aligns", "default"], d.aligns.default); }
  else { const n = doc.createNode({ date: d.aligns.date, default: d.aligns.default }) as YAMLMap; n.flow = true; doc.set("aligns", n); }
  set(["imported-from"], d.importedFrom);
  set(["import-hash"], d.importHash);
  return doc.toString({ lineWidth: 0 });
}

/**
 * A calendar brought up to date from Calendarium: its months, week, leap days, eras and moons come
 * from there, and what Calendarium doesn't have (seasons, planets, the epoch, hours, eras' abbreviations, alignment) stays.
 */
export function mergeCalendarium(cur: CalendarDef, src: CalendarDef, hash: string): CalendarDef {
  const was = <T extends { name: string }>(xs: T[] | undefined, name: string) => xs?.find((x) => x.name === name);
  // seasons stay on their month: the one with its name, else (renamed) the one in its place
  const monthNow = (m: number) => { const k = src.months.findIndex((x) => x.name === cur.months[m]?.name); return k >= 0 ? k : Math.min(m, src.months.length - 1); };
  return {
    ...cur,
    seasons: cur.seasons?.map((s) => ({ ...s, month: monthNow(s.month) })),
    name: src.name,
    months: src.months.map((m) => ({ ...m, short: m.short ?? was(cur.months, m.name)?.short })),
    leapDays: src.leapDays,
    weekdays: src.weekdays,
    firstWeekday: src.firstWeekday ?? cur.firstWeekday,
    eras: src.eras?.map((e) => ({ ...e, abbr: e.abbr ?? was(cur.eras, e.name)?.abbr })) ?? cur.eras,
    // no offset in Calendarium: one set here ("Full on") stays
    moons: src.moons?.map((m) => { const o = was(cur.moons, m.name); return { ...o, ...m, shift: m.shift ?? o?.shift, color: m.color ?? o?.color }; }) ?? cur.moons,
    importedFrom: src.importedFrom,
    importHash: hash,
  };
}
