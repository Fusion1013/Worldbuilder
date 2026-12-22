/**
 * What the Almanac panel draws (ALMANAC.md §6.1): a month laid out in the calendar's own week, and
 * what happens on its days. Seasons and moons are the world's, so they come from the default
 * calendar whichever calendar the month is in.
 */
import type { Calendar, MoonDef, SeasonDef } from "../calendar.ts";
import type { NoteRecord } from "../types.ts";
import { isPortal, portalOpenings } from "../planes/portals.ts";
import type { Vault } from "../vault.ts";
import { planetsOn, type PlanetOn } from "./planets.ts";
import { seasonAt, seasonSpans } from "./seasons.ts";
import { eclipses, moonDay, type Eclipse, type MoonDay } from "./sky.ts";

/** Columns for days that have no weekday, in a calendar without a week. */
const NO_WEEK = 7;

export interface MonthRow {
  /** Days of the month (from 1), null where the row has no day. */
  cells: (number | null)[];
  /** Days outside the week: an intercalary month, or a leap day of its own. The columns mean nothing. */
  free: boolean;
}
export interface MonthLayout {
  year: number;
  /** 0-based, as in the calendar. */
  month: number;
  name: string;
  intercalary: boolean;
  days: number;
  /** World day of the 1st. */
  from: number;
  columns: number;
  /** Null in a calendar without a week, and in an intercalary month. */
  weekdays: string[] | null;
  rows: MonthRow[];
}

/** Does this year have the month, with at least one day? */
export const hasMonth = (cal: Calendar, year: number, month: number) => cal.monthExists(month, year) && cal.daysInMonth(month, year) > 0;

/** The month itself, or the nearest one before it (else after it) that the year has. */
export function nearestMonth(cal: Calendar, year: number, month: number): number {
  const n = cal.def.months.length;
  for (let m = Math.min(month, n - 1); m >= 0; m--) if (hasMonth(cal, year, m)) return m;
  for (let m = 0; m < n; m++) if (hasMonth(cal, year, m)) return m;
  return 0;
}

/** The next or previous month that exists. */
export function stepMonth(cal: Calendar, year: number, month: number, dir: 1 | -1): { year: number; month: number } {
  const n = cal.def.months.length;
  for (let k = 0; k < n * 1000; k++) {
    month += dir;
    if (month >= n) { month = 0; year++; }
    if (month < 0) { month = n - 1; year--; }
    if (hasMonth(cal, year, month)) break;
  }
  return { year, month };
}

export function monthLayout(cal: Calendar, year: number, month: number): MonthLayout {
  const md = cal.def.months[month], days = cal.daysInMonth(month, year);
  const from = cal.toWorld({ year, month, day: 1 });
  const week = cal.def.weekdays?.length ? cal.def.weekdays : null;
  const columns = week?.length ?? NO_WEEK;
  const rows: MonthRow[] = [];
  let row: MonthRow | undefined, last: number | undefined;   // the column of the last day in the week
  for (let day = 1; day <= days; day++) {
    const wd = week ? cal.weekday(from + day - 1) : undefined;
    const free = !!week && wd === undefined;
    // counted on from the first day: two weekdays may have the same name
    const col = wd !== undefined ? (last === undefined ? week!.indexOf(wd) : (last + 1) % columns) : !row || row.free !== free ? 0 : (row.cells.findLastIndex((c) => c !== null) + 1) % columns;
    if (!row || row.free !== free || col === 0) rows.push(row = { cells: Array<number | null>(columns).fill(null), free });
    row.cells[col] = day;
    if (wd !== undefined) last = col;
  }
  return { year, month, name: md.name, intercalary: !!md.intercalary, days, from, columns, weekdays: week && !md.intercalary ? week : null, rows };
}

/** What a mark stands for; each can be switched off in the panel. */
export type AlmanacKind = "festival" | "farming" | "session" | "event" | "portal";
export interface AlmanacEntry {
  n: NoteRecord;
  kind: AlmanacKind;
  /** World days, both included. */
  from: number;
  to: number;
  /** Which end of the note's dates this is, when it isn't the whole. */
  end?: "start" | "end";
  approximate: boolean;
}
/** A note whose date is only a month or a year: never put on a day it doesn't state. */
export interface VagueEntry extends AlmanacEntry { precision: "month" | "year" }

/** Notes that touch the world days from–to (both included): on their days, and those without a day. */
export function almanacSpan(vault: Vault, from: number, to: number, match?: ((n: NoteRecord) => boolean) | null): { entries: AlmanacEntry[]; vague: VagueEntry[] } {
  const entries: AlmanacEntry[] = [], vague: VagueEntry[] = [], time = vault.time;
  // longer than this, and only the first and the last day are marked
  const long = Math.max(1, ...vault.calendars.default.def.months.map((m) => m.length));
  for (const n of vault.notes.values()) {
    const t = time.noteTime(n);
    const portal = isPortal(vault, n);
    if (!t.recurring && !t.dated && !portal) continue;
    if (match && !match(n)) continue;
    if (portal) for (const o of portalOpenings(vault, n, from, to)) {
      if (!o.conditional) continue;
      const ends = o.to - o.from < long ? [undefined] : (["start", "end"] as const);
      for (const end of ends) { const a = end === "end" ? o.to : o.from, b = end === "start" ? o.from : o.to; if (b >= from && a <= to) entries.push({ n, kind: "portal", from: a, to: b, approximate: false, ...(end && { end }) }); }
    }
    if (t.recurring) {
      const kind = n.data.kind === "planting" || n.data.kind === "harvest" ? "farming" : "festival";
      for (const o of time.occurrences(n, from, to)) entries.push({ n, kind, ...o, approximate: false });
      continue;
    }
    const kind = vault.schemas.isA(n.type, "session") ? "session" : "event";
    const add = (e: { from: number; to: number; approximate: boolean; end?: "start" | "end" }, precision: "day" | "month" | "year") => {
      if (e.to < from || e.from > to) return;
      if (precision === "day") entries.push({ n, kind, ...e }); else vague.push({ n, kind, ...e, precision });
    };
    const s = t.start, e = t.end;
    const exact = s?.precision === "day" && e?.precision === "day";
    if (t.history && s && e && e.to >= s.from && (exact ? e.to - s.from < long : s.precision !== "day" && e.precision !== "day"))
      add({ from: s.from, to: e.to, approximate: s.approximate || e.approximate }, exact ? "day" : s.precision === "year" || e.precision === "year" ? "year" : "month");
    else {
      if (s) add({ from: s.from, to: s.to, approximate: s.approximate, end: t.history && !e ? undefined : "start" }, s.precision);
      if (e) add({ from: e.from, to: e.to, approximate: e.approximate, end: "end" }, e.precision);
    }
  }
  const order = (a: AlmanacEntry, b: AlmanacEntry) => a.from - b.from || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.n.title.localeCompare(b.n.title);
  return { entries: entries.sort(order), vague: vague.sort(order) };
}
const KINDS: AlmanacKind[] = ["festival", "farming", "session", "event", "portal"];

export interface MoonOn { moon: MoonDef; on: MoonDay }
/** Every moon on a world day. */
export const moonsOn = (vault: Vault, t: number): MoonOn[] =>
  (vault.calendars.default.def.moons ?? []).filter((m) => m.cycle > 0).map((moon) => ({ moon, on: moonDay(vault.calendars.default, moon, t) }));

export interface MonthDay {
  day: number;
  /** World day. */
  t: number;
  season?: SeasonDef;
  /** Only the moons that are new, full or at a quarter. */
  moons: MoonOn[];
  /** Only the planets in the middle of being brightest or hidden. */
  planets: PlanetOn[];
  eclipses: Eclipse[];
  entries: AlmanacEntry[];
}
export interface MonthPage {
  layout: MonthLayout;
  days: MonthDay[];
  /** Notes dated to this month, without a day. */
  vague: VagueEntry[];
}

interface PageOptions { cal?: Calendar; match?: ((n: NoteRecord) => boolean) | null }

/** Everything a month view draws. */
export function monthPage(vault: Vault, year: number, month: number, { cal = vault.calendars.default, match }: PageOptions = {}): MonthPage {
  const layout = monthLayout(cal, year, month), { from } = layout, to = from + layout.days - 1;
  const { entries, vague } = almanacSpan(vault, from, to, match);
  const days: MonthDay[] = Array.from({ length: layout.days }, (_, i) => ({
    day: i + 1, t: from + i, season: seasonAt(vault.calendars.default, from + i), moons: moonsOn(vault, from + i).filter((m) => m.on.exact), planets: planetsOn(vault, from + i).filter((p) => p.span?.middle === from + i), eclipses: [], entries: [],
  }));
  for (const e of eclipses(vault, from, to)) days[e.day - from].eclipses.push(e);
  for (const e of entries) for (let t = Math.max(from, e.from); t <= Math.min(to, e.to); t++) days[t - from].entries.push(e);
  return { layout, days, vague: vague.filter((v) => v.precision === "month") };
}

export interface YearPage {
  year: number;
  /** World days, both included. */
  from: number;
  to: number;
  months: { month: number; name: string; intercalary: boolean; from: number; days: number }[];
  seasons: { season: SeasonDef; from: number; to: number }[];
  eclipses: Eclipse[];
  entries: AlmanacEntry[];
  /** Notes dated to this year, without a month. */
  vague: VagueEntry[];
}

/** The year strip under the month. */
export function yearPage(vault: Vault, year: number, { cal = vault.calendars.default, match }: PageOptions = {}): YearPage {
  const months: YearPage["months"] = [];
  for (let m = 0; m < cal.def.months.length; m++) if (hasMonth(cal, year, m))
    months.push({ month: m, name: cal.def.months[m].name, intercalary: !!cal.def.months[m].intercalary, from: cal.toWorld({ year, month: m, day: 1 }), days: cal.daysInMonth(m, year) });
  const from = cal.daysBeforeYear(year) + (cal.def.epochOffset ?? 0), to = from + cal.daysInYear(year) - 1;
  const { entries, vague } = almanacSpan(vault, from, to, match);
  return { year, from, to, months, seasons: seasonSpans(vault.calendars.default, from, to + 1), eclipses: eclipses(vault, from, to), entries, vague: vague.filter((v) => v.precision === "year") };
}
