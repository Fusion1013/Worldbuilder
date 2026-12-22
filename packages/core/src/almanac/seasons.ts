/**
 * Seasons (ALMANAC.md §4.1): named stretches of the calendar year. A season starts on a month, or a
 * month and day, and lasts until the next one starts; the last one runs over the new year.
 */
import type { Calendar, SeasonDef } from "../calendar.ts";

/** What a time of year answers: the month (0-based) and the season north and south of the equator. */
export interface YearPoint { month: number; north?: SeasonDef; south?: SeasonDef }

const sorted = new WeakMap<Calendar, SeasonDef[]>();
/** The calendar's seasons in the order they start in a year. */
export function seasonsInOrder(cal: Calendar): SeasonDef[] {
  let s = sorted.get(cal);
  if (!s) { s = [...(cal.def.seasons ?? [])].sort((a, b) => a.month - b.month || (a.day ?? 1) - (b.day ?? 1)); sorted.set(cal, s); }
  return s;
}

/** Days from the start of `year` to a season's start. A day that year doesn't have becomes the next one it does. */
function startOffset(cal: Calendar, s: SeasonDef, year: number): number {
  let n = 0;
  for (let m = 0; m < s.month; m++) n += cal.daysInMonth(m, year);
  return n + Math.min((s.day ?? 1) - 1, cal.daysInMonth(s.month, year));
}

function at(cal: Calendar, year: number, dayOfYear: number): SeasonDef | undefined {
  const list = seasonsInOrder(cal);
  let cur = list[list.length - 1];   // before the first start: last year's last season
  for (const s of list) if (startOffset(cal, s, year) <= dayOfYear) cur = s; else break;
  return cur;
}

const lastPoint = new WeakMap<Calendar, { day: number; point: YearPoint }>();
/** The month and seasons on a world day. */
export function yearPointAt(cal: Calendar, t: number): YearPoint {
  const day = Math.floor(t);
  const hit = lastPoint.get(cal);
  if (hit && hit.day === day) return hit.point;
  const d = cal.fromWorld(day);
  const point: YearPoint = { month: d.month };
  if (cal.def.seasons?.length) {
    const doy = day - (cal.def.epochOffset ?? 0) - cal.daysBeforeYear(d.year);
    point.north = at(cal, d.year, doy);
    const len = cal.daysInYear(d.year);
    point.south = cal.def.southernSeasons === "opposite" ? at(cal, d.year, (doy + Math.floor(len / 2)) % len) : point.north;
  }
  lastPoint.set(cal, { day, point });
  return point;
}

/** The season on a world day (undefined in calendars without seasons). `south`: south of the equator. */
export function seasonAt(cal: Calendar, t: number, south = false): SeasonDef | undefined {
  const p = yearPointAt(cal, t);
  return south ? p.south : p.north;
}

/** The seasons (north of the equator) that touch the world days [from, to), in order, clipped to them. */
export function seasonSpans(cal: Calendar, from: number, to: number): { season: SeasonDef; from: number; to: number }[] {
  const list = seasonsInOrder(cal);
  if (!list.length || !(to > from)) return [];
  const off = cal.def.epochOffset ?? 0;
  const starts: { season: SeasonDef; from: number }[] = [];
  for (let y = cal.fromWorld(from).year - 1; y <= cal.fromWorld(to).year; y++) for (const season of list) {
    const day = cal.daysBeforeYear(y) + startOffset(cal, season, y) + off;
    if (starts.length && starts[starts.length - 1].from === day) starts.pop();   // both start on one day: the later one counts
    if (day < to) starts.push({ season, from: day });
  }
  return starts.map((s, i) => ({ season: s.season, from: Math.max(from, s.from), to: Math.min(to, starts[i + 1]?.from ?? to) })).filter((s) => s.to > s.from);
}

/** The first day of the next season after a world day, or of the latest one that began before it. */
export function seasonStart(cal: Calendar, t: number, dir: 1 | -1): number | undefined {
  const day = Math.floor(t), reach = Math.ceil(cal.meanYear * 2) + 1;
  const starts = seasonSpans(cal, day - reach, day + reach).slice(1).map((s) => s.from);
  return dir > 0 ? starts.find((s) => s > day) : starts.reverse().find((s) => s < day);
}

const points = new WeakMap<Calendar, YearPoint[]>();
/** Every different time of year: each pair of month and season that some year has. */
export function yearPoints(cal: Calendar): YearPoint[] {
  const hit = points.get(cal);
  if (hit) return hit;
  // an ordinary year, and one for each month and leap day that isn't in every year
  const years = new Set([1]);
  const first = (ok: (y: number) => boolean) => { for (let y = 0; y < 2000; y++) if (ok(y)) { years.add(y); return; } };
  cal.def.months.forEach((_, m) => { if (!cal.daysInMonth(m, 1)) first((y) => cal.daysInMonth(m, y) > 0); });
  for (const l of cal.def.leapDays ?? []) first((y) => cal.daysInMonth(l.month, y) > cal.def.months[l.month].length);
  const out = new Map<string, YearPoint>();
  for (const y of years) {
    const from = cal.daysBeforeYear(y) + (cal.def.epochOffset ?? 0);
    for (let k = 0; k < cal.daysInYear(y); k++) { const p = yearPointAt(cal, from + k); const id = yearPointId(p); if (!out.has(id)) out.set(id, p); }
  }
  const list = [...out.values()];
  points.set(cal, list);
  return list;
}
export const yearPointId = (p: YearPoint) => `${p.month}/${p.north?.name ?? ""}/${p.south?.name ?? ""}`;
