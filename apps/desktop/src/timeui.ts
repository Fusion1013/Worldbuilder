/**
 * Time helpers shared by the time bar, the map and the timeline.
 */
import { useSyncExternalStore } from "react";
import type { Cursor, NoteRecord, Precision, Renderer, Vault } from "@worldbuilder/core";

/** How a note is drawn over time: schema renderer, else by what its type extends. */
export function rendererOf(vault: Vault, type: string): Renderer {
  const r = vault.schemas.resolve(type)?.renderer;
  if (r) return r;
  if (vault.schemas.isA(type, "journey")) return "path";
  if (vault.schemas.isA(type, "event")) return "pin";
  return "appear";
}

/**
 * Days a note stays on the map (fading) after it ends. History notes linger (schema `linger`,
 * else a year) so a battle doesn't flash by; the time bar's window overrides it. Others vanish.
 */
export function lingerOf(vault: Vault, n: NoteRecord, windowDays: number | null): number {
  if (!vault.time.noteTime(n).history) return 0;
  if (windowDays !== null) return windowDays;
  return vault.calendars.duration(vault.schemas.resolve(n.type)?.linger) ?? Math.round(vault.calendars.default.meanYear);
}

/** The world's span for time bars: everything dated, plus present and bookmarks, padded a little. */
export function worldRange(vault: Vault): [number, number] {
  const r = vault.time.range(vault.notes.values());
  const extra = [vault.present(), ...vault.bookmarks().map((b) => b.day)].filter((x): x is number => x !== null);
  let lo = Math.min(r?.[0] ?? Infinity, ...extra), hi = Math.max(r?.[1] ?? -Infinity, ...extra);
  const year = vault.calendars.default.meanYear;
  if (!Number.isFinite(lo)) { lo = 0; hi = year * 100; }
  if (hi - lo < year) { lo -= year / 2; hi += year / 2; }
  const pad = (hi - lo) * 0.04;
  return [lo - pad, hi + pad];
}

/** Text for a cursor: "12 Frostmere 1040 AE", or "Timeless". */
export function cursorLabel(vault: Vault, t: Cursor, precision: Precision = "day"): string {
  return t === null ? "Timeless" : vault.calendars.format(t, precision);
}

/** A map note's `date`: "timeless", "present" or a date. */
export function mapStartCursor(vault: Vault, date: string | undefined): Cursor | undefined {
  if (!date) return undefined;
  const d = date.trim().toLowerCase();
  if (d === "timeless") return null;
  if (d === "present") return vault.present() ?? null;
  const r = vault.calendars.parse(date);
  return "error" in r ? undefined : r.from;
}

/** A readable span: "1039–1041", "c. 1040", "12 Frostmere 1040". */
export function spanLabel(vault: Vault, n: NoteRecord): string {
  const t = vault.time.noteTime(n);
  if (!t.dated) return t.recurring ? "repeats" : "";
  const fmt = (d: NonNullable<typeof t.start>) => (d.approximate ? "c. " : "") + d.calendar.formatLong(d.parsed.date, d.precision);
  const labels = vault.schemas.resolve(n.type)?.dates;
  if (t.start && t.end) return `${fmt(t.start)} – ${fmt(t.end)}`;
  if (t.start) return t.history ? fmt(t.start) : `${labels?.start ?? "from"} ${fmt(t.start)}`;
  return `${labels?.end ?? "until"} ${fmt(t.end!)}`;
}

// Playing at a year a second or faster: seasons would only flicker, so ranges show the whole year's.
let fastPlay = false;
const fastListeners = new Set<() => void>();
export function setFastPlay(on: boolean) { if (on !== fastPlay) { fastPlay = on; for (const f of fastListeners) f(); } }
export const useFastPlay = () => useSyncExternalStore((f) => { fastListeners.add(f); return () => { fastListeners.delete(f); }; }, () => fastPlay);

export const PLAY_RATES: { label: string; days: (year: number) => number }[] = [
  { label: "1 day/s", days: () => 1 },
  { label: "1 week/s", days: () => 7 },
  { label: "1 month/s", days: (y) => y / 12 },
  { label: "1 yr/s", days: (y) => y },
  { label: "10 yr/s", days: (y) => y * 10 },
  { label: "50 yr/s", days: (y) => y * 50 },
];

export type StepUnit = "day" | "month" | "season" | "year" | "decade" | "century" | "event";
