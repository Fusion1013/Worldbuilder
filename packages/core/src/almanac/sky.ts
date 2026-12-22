/**
 * The sky on a day (ALMANAC.md §5): a pure function of the calendar's moons.
 *
 * New, full and the quarters are moments, so each belongs to one day: the day the moment falls in.
 * The days between are crescent or gibbous.
 */
import type { Calendar, MoonDef } from "../calendar.ts";

const PHASES = ["new", "waxing crescent", "first quarter", "waxing gibbous", "full", "waning gibbous", "last quarter", "waning crescent"] as const;
export type PhaseName = (typeof PHASES)[number];

export interface MoonDay {
  /** At the start of the day: 0 = new, 0.5 = full. */
  phase: number;
  name: PhaseName;
  /** True on the one day of a new, full or quarter moon. */
  exact: boolean;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
/** World time of a new moon. */
const newMoon = (cal: Calendar, m: MoonDef) => (cal.def.epochOffset ?? 0) + (m.shift ?? 0);
/** Whole quarters are found by division; this much rounding error is let through. */
const EPS = 1e-9;

export function moonDay(cal: Calendar, moon: MoonDef, t: number): MoonDay {
  const day = Math.floor(t), at = (d: number) => ((d - newMoon(cal, moon)) / moon.cycle) * 4;
  const a = at(day), b = at(day + 1);
  const phase = mod(a / 4, 1);
  // quarters that fall inside the day; a very quick moon can have several: full and new come first
  const first = Math.ceil(a - EPS), inside: number[] = [];
  for (let q = first; q < b - EPS && inside.length < 4; q++) inside.push(mod(q, 4));
  const q = inside.find((x) => x === 2) ?? inside.find((x) => x === 0) ?? inside[0];
  if (q !== undefined) return { phase, name: PHASES[q * 2], exact: true };
  return { phase, name: PHASES[mod(Math.floor(a), 4) * 2 + 1], exact: false };
}

/** The first day from `t` on with a full moon. */
export function nextFull(cal: Calendar, moon: MoonDef, t: number): number {
  const day = Math.floor(t), base = newMoon(cal, moon);
  const k = Math.ceil((day - base) / moon.cycle - 0.5 - EPS);
  return Math.floor(base + (k + 0.5) * moon.cycle + EPS);
}

/** The `shift` that makes the moon full on this day, at midday. Unchanged if it is full then already. */
export function shiftForFull(cal: Calendar, moon: MoonDef, t: number): number | undefined {
  const day = Math.floor(t);
  if (nextFull(cal, moon, day) === day) return moon.shift;
  const s = mod(day + 0.5 - moon.cycle / 2 - (cal.def.epochOffset ?? 0), moon.cycle);
  return Math.round(s * 1000) / 1000 || undefined;
}
