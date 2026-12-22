/** Dates as people write them, "12 Frostmere 1040 AE", found with the calendar's own names (PROSE-TO-STRUCTURE.md §5.4). */
import type { Calendar } from "../calendar.ts";
import type { DateValue } from "../time.ts";
import type { Vault } from "../vault.ts";
import type { Tokens } from "./names.ts";

export interface Found { date: DateValue; text: string }
/** A sentence with names as ⟦k⟧ and dates as ⟨i⟩. */
export interface Marked { text: string; dates: Found[] }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const patterns = new WeakMap<Calendar, RegExp>();

function pattern(cal: Calendar): RegExp {
  let re = patterns.get(cal);
  if (!re) {
    const alt = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x?.trim()))].sort((a, b) => b.length - a.length).map(esc).join("|") || "(?!)";
    const eras = alt([cal.def.epochName, ...(cal.def.eras ?? []).flatMap((e) => [e.abbr, e.name])]), months = alt(cal.def.months.map((m) => m.name));
    // a number is a year when an era follows it, or "the year" comes before it
    re = new RegExp(`(?<![\\p{L}\\p{N}]|\\d[.,]|[-–])(the year (?:of )?)?(?:(?:(\\d{1,2})(?:st|nd|rd|th)? (?:of )?)?(${months}),? )?(\\d{1,4})(?: ?(${eras})(?![\\p{L}\\p{N}])|(?![\\p{L}\\p{N}]| ?\\p{Lu}{2}))`, "gu");
    patterns.set(cal, re);
  }
  return re;
}

/** Replace each date in a text. Numbers that only might be years are left alone. */
export function markDates(vault: Vault, text: string, dates: Found[] = []): string {
  const cal = vault.calendars.default;
  return text.replace(pattern(cal), (m, the: string | undefined, day: string | undefined, month: string | undefined, year: string, era: string | undefined) => {
    if (!era && !the) return m;
    const e = era && era !== cal.def.epochName ? cal.def.eras?.find((x) => x.abbr === era || x.name === era) : undefined;
    if (e && (+year < e.fromYear || (e.toYear !== undefined && +year > e.toYear))) return m;
    const mi = month ? cal.def.months.findIndex((x) => x.name === month) + 1 : 0;
    const d = vault.calendars.parse([year.padStart(4, "0"), ...(mi ? [String(mi), ...(day ? [day] : [])] : [])].join("-"));
    return "error" in d ? m : `⟨${dates.push({ date: d, text: m.replace(/^the year (?:of )?/, "") }) - 1}⟩`;
  });
}

/** Names and dates marked. A link whose shown text has a date counts as that text: "[[1322 APC - …|1322 APC]]". */
export function mark(vault: Vault, t: Tokens): Marked {
  const dates: Found[] = [], era = vault.calendars.default.def.epochName;
  const text = t.text.replace(/⟦(\d+)⟧/g, (m, k: string) => {
    const x = t.names[+k];
    if (x.plain) return m;
    const shown = /^\d{3,4}$/.test(x.text) && era ? `${x.text} ${era}` : x.text, probe: Found[] = [];
    markDates(vault, shown, probe);
    return probe.length ? shown : m;
  });
  return { text: markDates(vault, text, dates), dates };
}

export const yearOf = (vault: Vault, day: number): number => { const c = vault.calendars.default; return c.fromWorld(day).year; };
export const overlap = (a: { from: number; to: number }, b: { from: number; to: number }): boolean => a.from <= b.to && b.from <= a.to;
