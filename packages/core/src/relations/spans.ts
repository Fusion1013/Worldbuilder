/**
 * When a relation held (RELATIONS.md §8.3): every stretch of time, not just the one at the cursor.
 * Read from its sources: a relationship note's dates, or the dated values of a property, cut to the
 * lives of both ends.
 */
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { Relation } from "./graph.ts";
import type { BoardData, BoardEdge } from "./board.ts";
import type { RelationKind } from "./registry.ts";

/** From day to day; -Infinity or Infinity where nothing says. */
export interface HeldSpan { from: number; to: number }

const baseOf = (k: string) => (k.includes("@") ? k.slice(0, k.indexOf("@")) : k);

export function mergeSpans(list: HeldSpan[]): HeldSpan[] {
  const out: HeldSpan[] = [];
  for (const s of [...list].sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = out.at(-1);
    if (last && s.from <= last.to + 1) last.to = Math.max(last.to, s.to); else out.push({ ...s });
  }
  return out;
}

export function relationSpans(vault: Vault, r: Relation, kind: Pick<RelationKind, "lasting"> | undefined): HeldSpan[] {
  const time = vault.time, out: HeldSpan[] = [];
  const life = (id: string): HeldSpan => { const n = vault.get(id); if (!n) return { from: -Infinity, to: Infinity }; const t = time.noteTime(n); return { from: t.from, to: kind?.lasting ? Infinity : t.to }; };
  const a = life(r.from), b = life(r.to);
  const add = (from: number, to: number) => { const s = { from: Math.max(from, a.from, b.from), to: Math.min(to, a.to, b.to) }; if (s.from <= s.to) out.push(s); };
  for (const s of r.sources) {
    if (s.kind === "derived") continue;
    const n: NoteRecord | undefined = vault.get(s.path);
    if (!n) continue;
    const t = time.noteTime(n);
    if (s.kind === "note") { add(t.from, t.to); continue; }
    const dated = t.changes.get(baseOf(s.key)) ?? [];
    const i = dated.findIndex((d) => d.key === s.key);
    if (i >= 0) add(dated[i].day, dated[i + 1] ? dated[i + 1].day - 1 : Infinity);
    else if (!dated.length) add(-Infinity, Infinity);   // a plain value doesn't count once there are dated ones
  }
  return mergeSpans(out);
}

export interface TimelineBand extends HeldSpan { edge: BoardEdge }
export interface TimelineLane { id: string; a: string; b: string; title: string; /** Bands that overlap get rows of their own. */ rows: TimelineBand[][] }
export interface BoardTimeline { lanes: TimelineLane[]; from: number; to: number; hidden: number }

/**
 * One lane per pair of notes, with a band for every relation. `data` is the board without a date.
 * Descent is left out: a parent is a parent for good.
 */
export function boardTimeline(vault: Vault, data: BoardData, max = 200): BoardTimeline {
  const title = new Map(data.nodes.map((n) => [n.id, n.title]));
  const lanes = new Map<string, { a: string; b: string; bands: TimelineBand[] }>();
  for (const e of data.edges) {
    if (e.mention || e.role === "descent" || !e.rel || (e.derived && !e.parts)) continue;
    const kindOf = (r: Relation) => vault.relations.kinds.get(r.kind);
    const stated = e.rel.sources.some((s) => s.kind !== "derived") ? [e.rel] : [];
    const spans = mergeSpans([...stated, ...(e.parts ?? [])].flatMap((r) => relationSpans(vault, r, kindOf(r))));
    if (!spans.length) continue;
    const [a, b] = title.get(e.from)! <= title.get(e.to)! ? [e.from, e.to] : [e.to, e.from];
    const id = `${a}\n${b}`;
    const lane = lanes.get(id) ?? lanes.set(id, { a, b, bands: [] }).get(id)!;
    for (const s of spans) lane.bands.push({ ...s, edge: e });
  }
  let lo = Infinity, hi = -Infinity;
  const ends = (x: number) => { if (Number.isFinite(x)) { lo = Math.min(lo, x); hi = Math.max(hi, x); } };
  const list = [...lanes].map(([id, l]): TimelineLane & { first: number } => {
    const rows: TimelineBand[][] = [];
    for (const b of l.bands.sort((x, y) => x.from - y.from || x.edge.kind.localeCompare(y.edge.kind))) {
      ends(b.from); ends(b.to);
      const row = rows.find((r) => r.at(-1)!.to < b.from);
      if (row) row.push(b); else rows.push([b]);
    }
    const starts = l.bands.map((b) => b.from).filter(Number.isFinite);
    return { id, a: l.a, b: l.b, title: `${title.get(l.a)} – ${title.get(l.b)}`, rows, first: starts.length ? Math.min(...starts) : Infinity };
  });
  list.sort((x, y) => (x.first === y.first ? 0 : x.first - y.first) || x.title.localeCompare(y.title));
  const year = vault.calendars.default.meanYear;
  if (lo > hi) { const p = vault.present() ?? 0; lo = p - 10 * year; hi = p + 10 * year; }
  const pad = Math.max(year, (hi - lo) * 0.04);
  return { lanes: list.slice(0, max).map(({ first: _, ...l }) => l), from: lo - pad, to: hi + pad, hidden: Math.max(0, list.length - max) };
}
