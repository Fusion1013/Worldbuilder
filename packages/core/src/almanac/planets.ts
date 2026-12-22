/**
 * Planets (ALMANAC.md §4.2, phase A6). A planet comes back to the same place beside the sun every
 * `returns` days. In the middle of that time it is hidden behind the sun; at the ends it is at its
 * brightest. Each of the two lasts a twelfth of the time, and never less than a day.
 */
import type { Calendar, PlanetDef } from "../calendar.ts";
import type { Vault } from "../vault.ts";

/** What a planet can be. `visible` in a condition is any day it isn't hidden. */
export type PlanetState = "brightest" | "hidden" | "visible";
export const PLANET_STATES: PlanetState[] = ["brightest", "hidden", "visible"];
/** In words: "Gaia is at its brightest". */
export const planetWord = (s: PlanetState) => (s === "brightest" ? "at its brightest" : s === "hidden" ? "hidden behind the sun" : "in the sky");

/** World days, both included, and the day in the middle. */
export interface PlanetSpan { from: number; to: number; middle: number }

const base = (cal: Calendar, p: PlanetDef) => (cal.def.epochOffset ?? 0) + (p.shift ?? 0);
const EPS = 1e-9;

/** The k-th time it is brightest or hidden, counted from day 0. */
function span(cal: Calendar, p: PlanetDef, what: "brightest" | "hidden", k: number): PlanetSpan {
  const c = base(cal, p) + (k + (what === "hidden" ? 0.5 : 0)) * p.returns, half = p.returns / 24;
  const middle = Math.floor(c + EPS);
  return { middle, from: Math.min(middle, Math.ceil(c - half - 0.5 - EPS)), to: Math.max(middle, Math.floor(c + half - 0.5 + EPS)) };
}

/** The time it is brightest or hidden that holds this day, else the next one (the last one with -1). */
export function planetSpan(cal: Calendar, p: PlanetDef, what: "brightest" | "hidden", t: number, dir: 1 | -1 = 1): PlanetSpan {
  const day = Math.floor(t);
  let k = Math.floor((day - base(cal, p)) / p.returns) - dir * 2;
  for (;; k += dir) { const s = span(cal, p, what, k); if (dir > 0 ? s.to >= day : s.from <= day) return s; }
}

export interface PlanetDay { state: PlanetState; /** The time it is in, when brightest or hidden. */ span?: PlanetSpan }
export function planetDay(cal: Calendar, p: PlanetDef, t: number): PlanetDay {
  const day = Math.floor(t);
  for (const state of ["brightest", "hidden"] as const) { const s = planetSpan(cal, p, state, day); if (s.from <= day) return { state, span: s }; }
  return { state: "visible" };
}

export interface PlanetOn extends PlanetDay { planet: PlanetDef }
/** Every planet on a world day. */
export const planetsOn = (vault: Vault, t: number): PlanetOn[] => (vault.calendars.default.def.planets ?? []).map((planet) => ({ planet, ...planetDay(vault.calendars.default, planet, t) }));

/** The `shift` that puts the middle of a brightest time on this day. Unchanged if it is there already. */
export function shiftForBrightest(cal: Calendar, p: PlanetDef, t: number): number | undefined {
  const day = Math.floor(t);
  if (planetSpan(cal, p, "brightest", day).middle === day) return p.shift;
  const s = day + 0.5 - (cal.def.epochOffset ?? 0);
  return Math.round((((s % p.returns) + p.returns) % p.returns) * 1000) / 1000 || undefined;
}

/**
 * Days for a planet to come back beside the sun, from how far it and this world are from the sun (in
 * the same unit) and the days in this world's year. Undefined when they are equally far: it never moves.
 */
export function planetReturns(year: number, home: number, planet: number): number | undefined {
  if (!(year > 0 && home > 0 && planet > 0)) return undefined;
  const r = year / Math.abs(1 - (home / planet) ** 1.5);
  return Number.isFinite(r) && r < 1e6 * year ? r : undefined;
}
