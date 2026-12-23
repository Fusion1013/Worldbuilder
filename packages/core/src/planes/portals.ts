/**
 * Portals (PLANES.md §4.1, §4.2): notes with a place on a map, a `leads-to` link, and a rule for when
 * they are open. `opens` is always (the default), never, unpredictable, or a condition on the day
 * (almanac/when.ts). What it takes to pass, in `needs`, is text and is never checked.
 *
 * `opens` can be dated. As for every property the plain one is then the present value, and only the
 * dated ones say what held when. Before the first of them, and with no `opens` at all, it is open.
 */
import { compileWhen, nextWhen, neverHolds, whenHolds, whenSpans, type WhenQuery } from "../almanac/when.ts";
import type { Occurrence } from "../almanac/recur.ts";
import type { Predicate } from "../query.ts";
import { exitSpaces, planeOf } from "./planes.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, Place, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";

/**
 * `needs`: open to those who have what it takes. `sometimes`: no date is set, and it depends on one.
 * `unknown`: its condition can't be read. `gone`: it doesn't exist then.
 */
export type PortalState = "open" | "needs" | "unpredictable" | "closed" | "sometimes" | "unknown" | "gone";
export type PortalRule = { kind: "always" | "never" | "unpredictable" } | { kind: "when"; src: string; q: WhenQuery };
/** A stretch of a portal's life with one rule; world days, both included. */
export interface PortalSpell { from: number; to: number; rule: PortalRule }

export interface Portal {
  note: VaultPath;
  /** Where it stands; undefined: not placed. */
  near?: Place;
  /** Where it comes out: the one place it leads to, or its `exit` on the map of the one plane it leads to. */
  far?: Place & { note: VaultPath };
  /** The notes `leads-to` names, and the planes those are (or say they are on). */
  to: VaultPath[];
  planes: VaultPath[];
  oneWay: boolean;
  needs?: string;
  state: PortalState;
}

/** How a condition is read; when.ts passes its own, which knows what it has already come through. */
export type CompileOpens = (src: string) => WhenQuery;

export const isPortal = (vault: Vault, n: NoteRecord): boolean => n.type === "portal" || vault.schemas.isA(n.type, "portal");
export const isPlane = (vault: Vault, n: NoteRecord): boolean => n.type === "plane" || vault.schemas.isA(n.type, "plane");

const WORDS = new Set(["always", "never", "unpredictable"]);
const linkName = (s: string) => /^\s*!?\[\[([^\]|#^]+)/.exec(s)?.[1].trim() ?? s.trim();
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);

function ruleOf(v: unknown, compile: CompileOpens): PortalRule {
  if (v === undefined || v === null || v === "") return { kind: "always" };
  if (typeof v !== "string") return { kind: "when", src: String(v), q: { ok: false, error: "should be always, never, unpredictable or a condition in quotes", at: 0 } };
  const w = v.trim().toLowerCase();
  if (!w) return { kind: "always" };
  return WORDS.has(w) ? { kind: w as "always" | "never" | "unpredictable" } : { kind: "when", src: v, q: compile(v) };
}

const spellCache = new WeakMap<Vault, { version: number; map: Map<VaultPath, PortalSpell[]> }>();
/** The portal's life as spells with one rule each, in order. */
export function portalSpells(vault: Vault, n: NoteRecord, compile?: CompileOpens): PortalSpell[] {
  let c = spellCache.get(vault);
  if (!c || c.version !== vault.version) { c = { version: vault.version, map: new Map() }; spellCache.set(vault, c); }
  const hit = compile ? undefined : c.map.get(n.path);
  if (hit) return hit;
  const read = compile ?? ((src: string) => compileWhen(src, vault, n.path));
  const nt = vault.time.noteTime(n), dated = nt.changes.get("opens") ?? [], out: PortalSpell[] = [];
  const starts = [{ day: -Infinity, value: dated.length ? undefined : n.data.opens }, ...dated];
  starts.forEach((s, i) => {
    const from = Math.max(nt.from, s.day), to = Math.min(nt.to, i + 1 < starts.length ? starts[i + 1].day - 1 : Infinity);
    if (from <= to) out.push({ from, to, rule: ruleOf(s.value, read) });
  });
  if (!compile) c.map.set(n.path, out);
  return out;
}

const spellAt = (spells: PortalSpell[], d: number) => spells.find((s) => d >= s.from && d <= s.to);
const isOpen = (spells: PortalSpell[], d: number) => {
  const r = spellAt(spells, d)?.rule;
  return !!r && (r.kind === "always" || (r.kind === "when" && r.q.ok && whenHolds(r.q, d)));
};

/** The last day of an opening that is going on at `d`; Infinity when it doesn't end. */
function lastDay(spells: PortalSpell[], d: number): number {
  for (let i = 0; i < 100; i++) {
    const s = spellAt(spells, d)!;
    let to = s.to;
    if (s.rule.kind === "when" && s.rule.q.ok) to = Math.min(to, whenSpans(s.rule.q, d, d)[0]?.to ?? d);
    if (!Number.isFinite(to) || !isOpen(spells, to + 1)) return to;
    d = to + 1;
  }
  return Infinity;
}

/** The next time it begins to be open after a day, or the last time it began before it. */
export function openingAfter(spells: PortalSpell[], day: number, dir: 1 | -1 = 1): Occurrence | null {
  const t = Math.floor(day), begins = (d: number) => isOpen(spells, d) && !isOpen(spells, d - 1);
  const found = (from: number): Occurrence => ({ from, to: lastDay(spells, from) });
  if (dir > 0) for (const s of spells) {
    if (s.to <= t) continue;
    if (s.from > t && begins(s.from)) return found(s.from);
    if (s.rule.kind !== "when" || !s.rule.q.ok) continue;
    const r = nextWhen(s.rule.q, Math.max(s.from, t));
    if (r && r.from <= s.to) return found(r.from);
  } else for (const s of [...spells].reverse()) {
    if (s.from >= t) continue;
    const r = s.rule.kind === "when" && s.rule.q.ok ? nextWhen(s.rule.q, Math.min(t, s.to + 1), -1) : null;
    if (r && r.from > s.from) return found(r.from);
    if (Number.isFinite(s.from) && begins(s.from)) return found(s.from);
  }
  return null;
}

export const nextOpening = (vault: Vault, n: NoteRecord, day: number, dir: 1 | -1 = 1): Occurrence | null => openingAfter(portalSpells(vault, n), day, dir);
/** The last day of the opening going on at `day`; undefined when it isn't open then. */
export function openUntil(vault: Vault, n: NoteRecord, day: number): number | undefined {
  const s = portalSpells(vault, n), d = Math.floor(day);
  return isOpen(s, d) ? lastDay(s, d) : undefined;
}

/**
 * When it is open within from–to: one entry for each run of days under one rule. `conditional`: a
 * condition opened it, so it is worth a mark in the almanac. A run may reach outside from–to.
 */
export function portalOpenings(vault: Vault, n: NoteRecord, from: number, to: number): (Occurrence & { conditional: boolean })[] {
  const out: (Occurrence & { conditional: boolean })[] = [];
  for (const s of portalSpells(vault, n)) {
    if (s.to < from || s.from > to) continue;
    if (s.rule.kind === "always") out.push({ from: s.from, to: s.to, conditional: false });
    else if (s.rule.kind === "when" && s.rule.q.ok)
      for (const r of whenSpans(s.rule.q, Math.max(from, s.from), Math.min(to, s.to))) out.push({ from: Math.max(r.from, s.from), to: Math.min(r.to, s.to), conditional: true });
  }
  return out;
}

const needsAt = (vault: Vault, n: NoteRecord, t: Cursor) => { const v = vault.time.valueAt(n, "needs", t); return v === undefined || v === null || v === "" || v === false ? undefined : asList(v).map(String).join(", "); };

export function portalState(vault: Vault, n: NoteRecord, t: Cursor): PortalState {
  const spells = portalSpells(vault, n), open = (): PortalState => (needsAt(vault, n, t) ? "needs" : "open");
  if (t === null) {   // the same all its life, or it depends on the date
    if (spells.some((s) => s.rule.kind === "when" && !s.rule.q.ok)) return "unknown";
    const kinds = new Set(spells.map((s) => s.rule.kind));
    if (kinds.size !== 1 || kinds.has("when")) return kinds.size ? "sometimes" : "gone";
    return kinds.has("always") ? open() : kinds.has("never") ? "closed" : "unpredictable";
  }
  const s = spellAt(spells, Math.floor(t));
  if (!s || !vault.time.exists(n, t)) return "gone";
  if (s.rule.kind === "unpredictable") return "unpredictable";
  if (s.rule.kind === "when" && !s.rule.q.ok) return "unknown";
  return isOpen(spells, Math.floor(t)) ? open() : "closed";
}

const pointOf = (v: unknown): [number, number] | undefined => (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? [v[0], v[1]] : undefined);

export function portalAt(vault: Vault, n: NoteRecord, t: Cursor): Portal {
  const notes = (v: unknown) => [...new Set(asList(v).flatMap((x) => { const p = typeof x === "string" ? vault.resolve(linkName(x)) : undefined; return p ? [p] : []; }))];
  const to = notes(vault.time.valueAt(n, "leads-to", t)), planes = new Set<VaultPath>();
  for (const p of to) {
    const x = vault.get(p)!;
    if (isPlane(vault, x)) planes.add(p);
    else {
      const own = notes(vault.time.valueAt(x, "plane", t)).filter((q) => isPlane(vault, vault.get(q)!)), on = own.length ? own : [planeOf(vault, x, t)];
      for (const q of on) if (q) planes.add(q);
    }
  }
  const end = to.length === 1 ? vault.get(to[0])! : undefined;
  let far = end && !isPlane(vault, end) ? vault.time.placeAt(end, t) : undefined;
  if (end && isPlane(vault, end)) {
    const exit = pointOf(vault.time.valueAt(n, "exit", t)), space = exit && exitSpaces(vault, end.path)[0];
    if (exit && space) far = { space, x: exit[0], y: exit[1] };
  }
  const needs = needsAt(vault, n, t);
  return {
    note: n.path, near: vault.time.placeAt(n, t), ...(far ? { far: { ...far, note: end!.path } } : {}), to, planes: [...planes],
    oneWay: vault.time.valueAt(n, "one-way", t) === true, ...(needs ? { needs } : {}), state: portalState(vault, n, t),
  };
}

const listCache = new WeakMap<Vault, { version: number; list: NoteRecord[] }>();
/** Every portal note. */
export function portals(vault: Vault): NoteRecord[] {
  let c = listCache.get(vault);
  if (!c || c.version !== vault.version) { c = { version: vault.version, list: [...vault.notes.values()].filter((n) => isPortal(vault, n)) }; listCache.set(vault, c); }
  return c.list;
}
/** The portals whose other end is on this map at `t`, unless it is just the place they lead to on the map they stand on. */
export function portalEndsOn(vault: Vault, space: string, t: Cursor): { n: NoteRecord; portal: Portal & { far: NonNullable<Portal["far"]> } }[] {
  const out: ReturnType<typeof portalEndsOn> = [];
  for (const n of portals(vault)) {
    if (n.data["map-hidden"] === true) continue;
    const portal = portalAt(vault, n, t), { far, near } = portal;
    if (!far || far.space !== space || portal.state === "gone" || (near?.space === space && !isPlane(vault, vault.get(far.note)!))) continue;
    out.push({ n, portal: { ...portal, far } });
  }
  return out;
}
/** The portals there at `t` that lead to a plane or a place on it, from anywhere else. */
export const portalsTo = (vault: Vault, plane: VaultPath, t: Cursor): { n: NoteRecord; portal: Portal }[] =>
  portals(vault).map((n) => ({ n, portal: portalAt(vault, n, t) })).filter((x) => x.portal.planes.includes(plane) && x.portal.state !== "gone" && planeOf(vault, x.n, t) !== plane).sort((a, b) => a.n.title.localeCompare(b.n.title));

/** `open` in filters: a portal that is open at the cursor, also to those who have what it needs. */
export const openPredicate = (vault: Vault, t: Cursor): Predicate => (n) => {
  if (!isPortal(vault, n)) return false;
  const s = portalState(vault, n, t);
  return s === "open" || s === "needs";
};

/** What is wrong with a portal's own properties, besides what its type checks. */
export function portalIssues(vault: Vault, n: NoteRecord): { key: string; message: string; never?: boolean }[] {
  if (!isPortal(vault, n)) return [];
  const out: { key: string; message: string; never?: boolean }[] = [];
  for (const [key, v] of Object.entries(n.data)) {
    if (key !== "opens" && !key.startsWith("opens@")) continue;
    const r = ruleOf(v, (src) => compileWhen(src, vault, n.path));
    if (r.kind !== "when") continue;
    if (!r.q.ok) out.push({ key, message: `${key}: ${r.q.error}` });
    else if (neverHolds(r.q)) out.push({ key, message: `${key}: this never happens, so it never opens`, never: true });
  }
  if (n.data.exit !== undefined && n.data.exit !== null) {
    const p = portalAt(vault, n, null), end = p.to.length === 1 ? vault.get(p.to[0])! : undefined, bad = (message: string) => out.push({ key: "exit", message: `exit: ${message}` });
    if (p.to.length > 1) bad("it leads to several places, so one exit can't be right for all");
    else if (end && !isPlane(vault, end)) bad(`not used, because it comes out at ${end.title}`);
    else if (end) {
      const on = exitSpaces(vault, end.path), box = on[0] ? vault.spaceBounds(on[0]) : undefined;
      if (!on.length) bad(`${end.title} has no map for it to be on`);
      else if (on.length > 1) bad(`${end.title} has several maps (${on.join(", ")}), and this is read on the first; lead to a place on the right one instead`);
      else if (p.far && box && (p.far.x < box[0][0] || p.far.x > box[1][0] || p.far.y < box[0][1] || p.far.y > box[1][1])) bad(`outside the map of ${end.title}`);
    }
  }
  const dated = vault.time.noteTime(n).changes.get("opens") ?? [], plain = n.data.opens;
  if (dated.length && plain !== undefined && plain !== null && !dated.some((d) => d.value === plain)) out.push({ key: "opens", message: "opens: with dated lines, the one without a date holds on no day; write it as opens@ and the date it began" });
  return out;
}
