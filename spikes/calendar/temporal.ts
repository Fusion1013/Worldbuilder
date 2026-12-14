/**
 * Phase 0 spike: temporal properties (`key@date`) and "what exists at time T".
 */
import type { Calendar } from "./calendar.ts";

export const UNKNOWN = Symbol("unknown");

export interface DatedValue { day: number; value: unknown }

/** Collect `key` and `key@date` entries from parsed frontmatter, converted to world days and sorted. */
export function datedValues(data: Record<string, unknown>, key: string, cal: Calendar): { plain: unknown; hasPlain: boolean; dated: DatedValue[]; errors: string[] } {
  const dated: DatedValue[] = [];
  const errors: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (!k.startsWith(key + "@")) continue;
    const r = cal.parseFc(k.slice(key.length + 1));
    if (!r.ok) { errors.push(`${k}: ${r.error}`); continue; }
    if ("recurring" in r) { errors.push(`${k}: recurring dates not allowed in keys`); continue; }
    dated.push({ day: cal.span(r.value)[0], value: v });
  }
  dated.sort((a, b) => a.day - b.day);
  return { plain: data[key], hasPlain: key in data, dated, errors };
}

/**
 * Value at world day `t`:
 * - the dated value with the latest date <= t;
 * - before the first dated value: UNKNOWN (if any dated values exist);
 * - with no dated values: the plain value.
 * `linear` interpolates numbers between neighbouring dated values.
 */
export function valueAt(dv: ReturnType<typeof datedValues>, t: number | "timeless", mode: "step" | "linear" = "step"): unknown {
  if (t === "timeless" || dv.dated.length === 0) return dv.hasPlain ? dv.plain : UNKNOWN;
  // binary search: last index with day <= t
  let lo = 0, hi = dv.dated.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (dv.dated[mid].day <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  if (idx < 0) return UNKNOWN;
  const cur = dv.dated[idx];
  const next = dv.dated[idx + 1];
  if (mode === "linear" && next && typeof cur.value === "number" && typeof next.value === "number") {
    const f = (t - cur.day) / (next.day - cur.day);
    return cur.value + (next.value - cur.value) * f;
  }
  return cur.value;
}

// ---------- existence spans and an index for "active at T" ----------

export interface Span { id: number; from: number; to: number }   // inclusive world days; ±Infinity for open ends

/**
 * Static interval index: spans sorted by start, with a running maximum of end so a query can
 * stop early. Good enough for 10k notes; a proper interval tree can replace it if needed.
 */
export class SpanIndex {
  private byStart: Span[];
  private maxEnd: Float64Array;
  constructor(spans: Span[]) {
    this.byStart = [...spans].sort((a, b) => a.from - b.from);
    this.maxEnd = new Float64Array(this.byStart.length);
    let m = -Infinity;
    // suffix maxima are not useful here; we keep prefix order and scan back from the insertion point
    this.byStart.forEach((s, i) => { m = Math.max(m, s.to); this.maxEnd[i] = m; });
  }
  /** Ids of spans with from <= t <= to + linger. */
  activeAt(t: number, linger = 0): number[] {
    const out: number[] = [];
    // upper bound: last span with from <= t
    let lo = 0, hi = this.byStart.length - 1, last = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (this.byStart[mid].from <= t) { last = mid; lo = mid + 1; } else hi = mid - 1; }
    for (let i = last; i >= 0; i--) {
      if (this.maxEnd[i] + linger < t) break; // nothing at or before i can still be active
      const s = this.byStart[i];
      if (s.to + linger >= t) out.push(s.id);
    }
    return out;
  }
}
