/**
 * Repeating dates (ALMANAC.md §4.3), in Calendarium's notation: `*` for "every", `[a-b]` for a range.
 *
 *   *-06-21        21 of the sixth month, every year        *-*-13           the 13th of every month
 *   *-06-[1-8]     eight days in a row: one occurrence       [1186-*]-02-01   every year from 1186
 *
 * `lasts: 5` (ours; Calendarium ignores it) makes each occurrence five days from its first day.
 * A day or month that a year doesn't have is skipped that year.
 */
import type { Calendar } from "../calendar.ts";

/** A part of the date: from–to, both included; null is open. */
export type Bounds = [number | null, number | null];
export interface RecurPattern {
  year: Bounds;
  /** 0-based, as in the calendar. */
  month: Bounds;
  /** Null: the whole month (the date has no day, or `*`). */
  day: Bounds | null;
  lasts?: number;
  warnings: string[];
}
/** One time it takes place: the first and the last world day, both included. */
export interface Occurrence { from: number; to: number }

const ANY: Bounds = [null, null];
const open = (b: Bounds) => b[0] === null && b[1] === null;
const within = (b: Bounds, v: number) => (b[0] === null || v >= b[0]) && (b[1] === null || v <= b[1]);

export function parseRecurring(raw: unknown, cal: Calendar, lasts?: unknown): RecurPattern | { error: string } {
  const warnings: string[] = [];
  let segs: (string | undefined)[];
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    segs = [o.year, o.month, o.day].map((x) => (x === undefined || x === null ? "*" : String(x)));   // Calendarium: a missing part repeats
  } else segs = String(raw).trim().split(/(?!^)[-–—](?![^[]*])/).map((s) => s.trim());

  const bounds = (seg: string | undefined, what: string, read: (s: string) => number | undefined): Bounds | { error: string } => {
    if (!seg || seg === "*") return ANY;
    const range = /^\[(.*)\]$/.exec(seg);
    const parts = range ? range[1].split("-").map((s) => s.trim()) : [seg];
    if (parts.length > 2 || parts.some((p) => !p)) return { error: what === "year" && /^\[\s*-|--/.test(seg) ? "a range of years can't have negative years" : `"${seg}" isn't a range, like [1-8]` };
    const vals: (number | null)[] = [];
    for (const p of parts) {
      if (p === "*") { vals.push(null); continue; }
      const v = read(p);
      if (v === undefined) return { error: what === "month" ? `no month "${p}" in ${cal.name}` : `"${p}" isn't a ${what}` };
      vals.push(v);
    }
    if (vals.length === 1) return [vals[0], vals[0]];
    const [a, b] = vals;
    if (a !== null && b !== null && a > b) { warnings.push(`the range ${seg} is backwards; it is read as [${parts[1]}-${parts[0]}], as Calendarium does`); return [b, a]; }
    if (what === "month" && parts.some((p) => p !== "*" && !/^\d+$/.test(p))) warnings.push(`Calendarium only reads numbers in a range of months`);
    if (what === "day" && (a === null) !== (b === null)) warnings.push(`Calendarium misreads an open range of days; write both ends`);
    return [a, b];
  };
  const whole = (s: string) => (/^-?\d+$/.test(s) ? Number(s) : undefined);
  const year = bounds(segs[0], "year", whole);
  if ("error" in year) return year;
  const month = bounds(segs[1], "month", (s) => cal.resolveMonth(s));
  if ("error" in month) return month;
  const day = bounds(segs[2], "day", (s) => { const n = whole(s); return n !== undefined && n >= 1 ? n : undefined; });
  if ("error" in day) return day;
  const p: RecurPattern = { year, month, day: open(day) ? null : day, warnings };
  if (lasts !== undefined && lasts !== null && lasts !== "") {
    const n = typeof lasts === "string" ? Number(lasts) : lasts;
    if (typeof n === "number" && Number.isInteger(n) && n >= 1) p.lasts = n;
    else warnings.push("lasts should be a whole number of days");
  }
  return p;
}

/** The occurrences that begin in one year, in order. */
function inYear(cal: Calendar, p: RecurPattern, year: number): Occurrence[] {
  if (!within(p.year, year)) return [];
  const out: Occurrence[] = [];
  let start = cal.daysBeforeYear(year) + (cal.def.epochOffset ?? 0);
  for (let m = 0; m < cal.def.months.length; m++) {
    const len = cal.daysInMonth(m, year), first = start;
    start += len;
    if (!len || !within(p.month, m)) continue;
    const a = p.day?.[0] ?? 1, b = Math.min(p.day ? p.day[1] ?? len : len, len);
    if (a > b) continue;   // this year's month is too short
    const o = { from: first + a - 1, to: first + b - 1 };
    const last = out[out.length - 1];
    if (!p.day && last && last.to === o.from - 1) last.to = o.to; else out.push(o);   // whole months in a row are one
  }
  if (p.lasts) for (const o of out) o.to = o.from + p.lasts - 1;
  return out;
}

/** Every occurrence that touches the world days from–to (both included), whole, in order. */
export function patternSpans(cal: Calendar, p: RecurPattern, from: number, to: number): Occurrence[] {
  if (!(to >= from) || !Number.isFinite(from) || !Number.isFinite(to)) return [];
  const a = Math.floor(from), b = Math.floor(to);
  const y0 = Math.max(cal.fromWorld(a - (p.lasts ?? 0)).year, p.year[0] ?? -Infinity), y1 = Math.min(cal.fromWorld(b).year, p.year[1] ?? Infinity);
  const out: Occurrence[] = [];
  for (let y = y0; y <= y1; y++) for (const o of inYear(cal, p, y)) if (o.to >= a && o.from <= b) out.push(o);
  return out;
}

/** How many years to look for a date that isn't in every year. */
const REACH = 2000;
/** The first occurrence that begins after a world day; undefined when there is none. */
export function nextInPattern(cal: Calendar, p: RecurPattern, t: number): Occurrence | undefined {
  const day = Math.floor(t), y0 = Math.max(cal.fromWorld(day).year, p.year[0] ?? -Infinity);
  for (let y = y0; y <= Math.min(y0 + REACH, p.year[1] ?? Infinity); y++) { const o = inYear(cal, p, y).find((x) => x.from > day); if (o) return o; }
  return undefined;
}

/** Does any year have it? ("31 of a 30-day month" never does.) */
export function everOccurs(cal: Calendar, p: RecurPattern): boolean {
  const y0 = p.year[0] ?? (p.year[1] !== null ? p.year[1] - REACH : 0);
  for (let y = y0; y <= Math.min(y0 + REACH, p.year[1] ?? Infinity); y++) if (inYear(cal, p, y).length) return true;
  return false;
}

const range = (b: Bounds, name: (n: number) => string, lo: string, hi: string) => (b[0] === b[1] ? name(b[0]!) : `${b[0] === null ? lo : name(b[0])}–${b[1] === null ? hi : name(b[1])}`);

/** "Every year, 1–8 Verra", "Every month, day 13", "Every year from 1186, 1 Sahr, for 5 days". */
export function describeRecurring(cal: Calendar, p: RecurPattern): string {
  const [ya, yb] = p.year;
  const when = ya === null && yb === null ? "" : ya === yb ? ` in ${ya}` : ya === null ? ` until ${yb}` : yb === null ? ` from ${ya}` : ` ${ya}–${yb}`;
  const days = p.day && range(p.day, String, "1", "the end");
  const lasts = p.lasts ? `, for ${p.lasts} day${p.lasts === 1 ? "" : "s"}` : "";
  if (open(p.month)) return (p.day ? `Every month${when}, day${p.day[0] === p.day[1] ? "" : "s"} ${days}` : `Every day${when}`) + lasts;
  const last = cal.def.months.length - 1;
  const months = range(p.month, (m) => cal.def.months[m].name, cal.def.months[0].name, cal.def.months[last].name);
  const one = p.month[0] === p.month[1];
  return `${ya !== null && ya === yb ? `Only${when}` : `Every year${when}`}, ${!p.day ? `all of ${months}` : one ? `${days} ${months}` : `day${p.day[0] === p.day[1] ? "" : "s"} ${days} of ${months}`}${lasts}`;
}
