/**
 * Phase 0 spike: calendar engine.
 *
 * World time = absolute day number (day 0 = first day of year 0 of the calendar), plus optional minutes.
 * The calendar model follows Calendarium's (months with lengths, intercalary months, months that only
 * occur every N years, leap days with interval conditions, eras), so Calendarium calendars can be imported.
 */

export interface MonthDef {
  name: string;
  short?: string;
  length: number;
  intercalary?: boolean;     // Calendarium "intercalary" month: not part of the week cycle
  interval?: number;         // month only exists in years where (year - offset) % interval == 0
  offset?: number;
}

export interface LeapCondition { interval: number; exclusive?: boolean; ignore?: boolean }

export interface LeapDayDef {
  name: string;
  month: number;             // index into months (Calendarium: `timespan`)
  conditions: LeapCondition[];
  offset?: number;
  intercalary?: boolean;     // the added day doesn't advance the weekday
}

export interface EraDef { name: string; abbr?: string; fromYear: number; toYear?: number }

export interface CalendarDef {
  id: string;
  name: string;
  months: MonthDef[];
  leapDays?: LeapDayDef[];
  weekdays?: string[];
  eras?: EraDef[];
  epochOffset?: number;      // this calendar's day 0 expressed in the world's reference calendar (multi-calendar worlds)
}

export interface CalDate { year: number; month: number; day: number }   // month 0-based (as Calendarium), day 1-based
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
  const conds = [...ld.conditions].sort((a, b) => a.interval - b.interval);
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
  private period: number;                  // years after which the calendar's pattern repeats
  private prefix: number[];                // prefix[i] = days in years [0, i) within one period
  private periodDays: number;

  constructor(def: CalendarDef) {
    if (!def.months.length) throw new Error("calendar needs at least one month");
    this.def = def;
    let p = 1;
    for (const m of def.months) if (m.interval && m.interval > 1) p = lcm(p, m.interval);
    for (const ld of def.leapDays ?? []) for (const c of ld.conditions) if (c.interval > 0) p = lcm(p, c.interval);
    if (p > 1_000_000) throw new Error(`calendar period too long (${p} years)`);
    this.period = p;
    this.prefix = [0];
    for (let y = 0; y < p; y++) this.prefix.push(this.prefix[y] + this.daysInYear(y));
    this.periodDays = this.prefix[p];
  }

  monthExists(m: number, year: number): boolean {
    const md = this.def.months[m];
    if (!md.interval || md.interval <= 1) return true;
    return mod(year - (md.offset ?? 0), md.interval) === 0;
  }

  daysInMonth(m: number, year: number): number {
    if (!this.monthExists(m, year)) return 0;
    let n = this.def.months[m].length;
    for (const ld of this.def.leapDays ?? []) if (ld.month === m && leapDayOccurs(ld, year)) n++;
    return n;
  }

  daysInYear(year: number): number {
    let n = 0;
    for (let m = 0; m < this.def.months.length; m++) n += this.daysInMonth(m, year);
    return n;
  }

  /** Days from the start of year 0 to the start of `year` (negative for years before 0). O(1). */
  daysBeforeYear(year: number): number {
    const cycles = fdiv(year, this.period);
    return cycles * this.periodDays + this.prefix[mod(year, this.period)];
  }

  toWorld(d: CalDate): number {
    if (!this.monthExists(d.month, d.year)) throw new RangeError(`month ${this.def.months[d.month]?.name} doesn't occur in year ${d.year}`);
    const dim = this.daysInMonth(d.month, d.year);
    if (d.day < 1 || d.day > dim) throw new RangeError(`day ${d.day} out of range for ${this.def.months[d.month].name} ${d.year} (${dim} days)`);
    let n = this.daysBeforeYear(d.year);
    for (let m = 0; m < d.month; m++) n += this.daysInMonth(m, d.year);
    return n + d.day - 1;
  }

  fromWorld(day: number): CalDate {
    // estimate year, then correct
    const avg = this.periodDays / this.period;
    let year = Math.floor(day / avg);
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

  /** Span covered by a (possibly partial) date: [first day, last day]. */
  span(p: ParsedDate): [number, number] {
    const { year, month } = p.date;
    if (p.precision === "year") return [this.daysBeforeYear(year), this.daysBeforeYear(year + 1) - 1];
    if (p.precision === "month") {
      const first = this.toWorld({ year, month, day: 1 });
      return [first, first + this.daysInMonth(month, year) - 1];
    }
    const d = this.toWorld(p.date);
    return [d, d];
  }

  weekday(day: number): string | undefined {
    const wd = this.def.weekdays;
    if (!wd?.length) return undefined;
    // Simplification for the spike: intercalary months/days are counted in the week cycle.
    // Calendarium skips them; Phase 1 must match that exactly.
    return wd[mod(day, wd.length)];
  }

  era(year: number): EraDef | undefined {
    return (this.def.eras ?? []).find((e) => year >= e.fromYear && (e.toYear === undefined || year <= e.toYear));
  }

  // ---------- fc-date parsing, compatible with Calendarium ----------

  private resolveMonth(seg: string): number | undefined {
    if (/^\d+$/.test(seg)) {
      const n = Number(seg);
      return n >= 1 && n <= this.def.months.length ? n - 1 : undefined;
    }
    const s = seg.toLowerCase();
    const idx = this.def.months.findIndex((m) => m.name.toLowerCase().startsWith(s) || m.short?.toLowerCase().startsWith(s));
    return idx >= 0 ? idx : undefined;
  }

  /**
   * Parse an `fc-date` / `fc-end` value as Obsidian hands it over (the YAML is already parsed, so the
   * value can be a string, a number or an object {year, month, day}).
   */
  parseFc(value: unknown): ParseResult {
    const warnings: string[] = [];
    if (value === null || value === undefined || value === "") return { ok: false, error: "empty date" };
    if (typeof value === "number") {
      warnings.push("Calendarium reads an unquoted number as a repeating event; write the year as a quoted string");
      if (!Number.isInteger(value)) return { ok: false, error: `not a year: ${value}` };
      return { ok: true, value: { date: { year: value, month: 0, day: 1 }, precision: "year" }, warnings };
    }
    if (typeof value === "object") {
      const o = value as Record<string, unknown>;
      if ([o.year, o.month, o.day].some((x) => x === "*")) return { ok: true, recurring: true, raw: value, warnings };
      const segs = [o.year, o.month, o.day].map((x) => (x === undefined || x === null ? undefined : String(x)));
      return this.fromSegments(segs, typeof o.order === "string" ? o.order : undefined, warnings);
    }
    if (typeof value !== "string") return { ok: false, error: "unsupported date value" };
    // Calendarium: split on - – — but not a leading minus (negative years), and not inside [ ]
    const segs = value.trim().split(/(?!^)[-–—](?![^[]*])/);
    if (segs.some((s) => s === "*")) return { ok: true, recurring: true, raw: value, warnings };
    if (segs.some((s) => s.startsWith("["))) return { ok: true, recurring: true, raw: value, warnings }; // ranges = repeating in Calendarium
    return this.fromSegments([segs[0], segs[1], segs[2]], segs[3], warnings);
  }

  private fromSegments(segs: (string | undefined)[], order: string | undefined, warnings: string[]): ParseResult {
    const [ys, ms, ds] = segs;
    if (!ys || !/^-?\d+$/.test(ys)) return { ok: false, error: `invalid year "${ys}"` };
    const year = Number(ys);
    if (ms === undefined) return { ok: true, value: { date: { year, month: 0, day: 1 }, precision: "year", order }, warnings };
    const month = this.resolveMonth(ms);
    if (month === undefined) return { ok: false, error: `unknown month "${ms}"` };
    if (!this.monthExists(month, year)) return { ok: false, error: `${this.def.months[month].name} doesn't occur in year ${year}` };
    if (ds === undefined) return { ok: true, value: { date: { year, month, day: 1 }, precision: "month", order }, warnings };
    if (!/^\d+$/.test(ds)) return { ok: false, error: `invalid day "${ds}"` };
    const day = Number(ds);
    const dim = this.daysInMonth(month, year);
    if (day < 1 || day > dim) return { ok: false, error: `day ${day} is out of range for ${this.def.months[month].name} (${dim} days)` };
    return { ok: true, value: { date: { year, month, day }, precision: "day", order }, warnings };
  }

  /** Canonical string Worldbuilder writes: zero-padded, numeric month (Calendarium-readable). */
  formatFc(p: ParsedDate): string {
    const y = p.date.year < 0 ? "-" + String(-p.date.year).padStart(4, "0") : String(p.date.year).padStart(4, "0");
    if (p.precision === "year") return y;
    const m = String(p.date.month + 1).padStart(2, "0");
    if (p.precision === "month") return `${y}-${m}`;
    return `${y}-${m}-${String(p.date.day).padStart(2, "0")}`;
  }

  /** Human-readable form, e.g. "12 Frostmere 1040 AE". */
  formatLong(d: CalDate): string {
    const era = this.era(d.year);
    return `${d.day} ${this.def.months[d.month].name} ${d.year}${era?.abbr ? " " + era.abbr : ""}`;
  }

  // ---------- Calendarium import ----------

  /** Convert a calendar object from Calendarium's settings (data.json `calendars[]`). */
  static fromCalendarium(c: any): Calendar {
    const st = c.static;
    const months: MonthDef[] = st.months.map((m: any) => ({
      name: m.name, short: m.short, length: m.length,
      intercalary: m.type === "intercalary",
      interval: m.interval && m.interval > 1 ? m.interval : undefined,
      offset: m.offset || undefined,
    }));
    const leapDays: LeapDayDef[] = (st.leapDays ?? []).map((l: any) => ({
      name: l.name, month: l.timespan, offset: l.offset ?? 0, intercalary: !!l.intercalary,
      conditions: (l.interval ?? []).map((i: any) => ({ interval: i.interval, exclusive: !!i.exclusive, ignore: !!i.ignore })),
    }));
    const eras: EraDef[] = (st.eras ?? []).map((e: any) => ({ name: e.name, fromYear: e.isStartingEra ? -Infinity : e.date?.year }));
    return new Calendar({
      id: c.id, name: c.name, months, leapDays,
      weekdays: (st.weekdays ?? []).map((w: any) => w.name), eras,
    });
  }
}

// ---------- scenario times (battles): clock times or rounds, relative to the scenario start ----------

/** "05:30" (start day), "D2 06:00" (day 2), "R3" / "R3:2" (round 3, turn 2) → minutes from the start of day 1. */
export function parseScenarioTime(t: string, opts: { roundSeconds?: number; turnsPerRound?: number; startMinute?: number } = {}): number {
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(?:D(\d+)\s+)?(\d{1,2}):(\d{2})$/))) {
    const day = m[1] ? Number(m[1]) - 1 : 0;
    return day * 1440 + Number(m[2]) * 60 + Number(m[3]);
  }
  if ((m = t.match(/^R(\d+)(?::(\d+))?$/))) {
    const roundMin = (opts.roundSeconds ?? 6) / 60;
    const turns = opts.turnsPerRound ?? 1;
    const round = Number(m[1]) - 1;
    const turn = m[2] ? Number(m[2]) - 1 : 0;
    return (opts.startMinute ?? 0) + round * roundMin + (turn / turns) * roundMin;
  }
  throw new Error(`invalid scenario time "${t}"`);
}
