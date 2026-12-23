/**
 * Adding a relation between two notes (RELATIONS.md §9.1, §9.3): which kinds fit the two ends, and
 * where the relation is written. A plain relation goes in a property when a schema has a field for
 * its kind; one with a start date or reasons, or that no property can hold without changing what is
 * already there, becomes a relationship note. Nothing is written here: callers get mutations.
 */
import { isPlane } from "../planes/portals.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Mutation } from "../mutations.ts";
import { newNoteText } from "../mutations.ts";
import type { Vault } from "../vault.ts";
import type { FieldDef } from "../schema.ts";
import type { RelationKind } from "./registry.ts";
import type { Cursor } from "../time.ts";
import { anchorField, AnchorFinder } from "./anchor.ts";
import { anchorOn } from "./mapboard.ts";

export interface RelationChoice {
  kind: string;
  /** The first note is the relation's `to` end ("Aldwin is child of Odran", kind parent). */
  reverse: boolean;
  /** Read from the first note: "allied with", "vassal of", "liege of". */
  label: string;
  /** A schema has a property for it. */
  property: boolean;
}

interface Slot { note: NoteRecord; field: FieldDef; other: NoteRecord }

/** The property that can hold `from` —kind→ `to`: on either note, and either way round. */
function slotFor(vault: Vault, kind: RelationKind, from: NoteRecord, to: NoteRecord): Slot | undefined {
  const fits = (f: FieldDef, n: NoteRecord) => !f.target?.length || f.target.some((t) => vault.schemas.isA(n.type, t));
  const find = (note: NoteRecord, other: NoteRecord, inverse: boolean): Slot | undefined => {
    const field = vault.schemas.resolve(note.type)?.fields.find((f) => (f.type === "link" || f.type === "links") && f.kind === kind.id && !f.claims && (kind.symmetric || !!f.inverse === inverse) && fits(f, other));
    return field && { note, field, other };
  };
  return find(from, to, false) ?? find(to, from, true);
}

/** The kinds that make sense between two notes: those a property exists for first, then by category. */
export function relationChoices(vault: Vault, a: VaultPath, b: VaultPath): RelationChoice[] {
  const na = vault.get(a), nb = vault.get(b);
  if (!na || !nb || a === b) return [];
  const isPerson = (n: NoteRecord) => vault.schemas.isA(n.type, "character"), isFaction = (n: NoteRecord) => vault.schemas.isA(n.type, "faction");
  const isPlace = (n: NoteRecord) => vault.schemas.isA(n.type, "place");
  const out: RelationChoice[] = [];
  for (const k of vault.relations.kinds.values()) {
    if (k.derived || k.auto) continue;
    const ends = (from: NoteRecord, to: NoteRecord) => {
      if (k.layout === "descent" || k.layout === "union") return isPerson(from) && isPerson(to);
      if (k.id === "member") return isPerson(from) && isFaction(to);
      if (k.id === "leads") return isPerson(from) && !isPerson(to);
      if (k.id === "holds") return !isPlace(from) && !isPerson(to);
      if (k.layout === "hierarchy") return !isPerson(to);
      if (k.category === "planar") return isPlane(vault, from) || isPlane(vault, to);
      return true;
    };
    if (ends(na, nb)) out.push({ kind: k.id, reverse: false, label: k.label, property: !!slotFor(vault, k, na, nb) });
    if (!k.symmetric && ends(nb, na)) out.push({ kind: k.id, reverse: true, label: k.inverse ?? `← ${k.label}`, property: !!slotFor(vault, k, nb, na) });
  }
  return out.map((c, i) => ({ c, i })).sort((x, y) => Number(y.c.property) - Number(x.c.property) || x.i - y.i).map((x) => x.c);
}

export interface RelationPlan {
  mutations: Mutation[];
  /** What it will write, and where: shown before writing. */
  summary: string;
  label: string;
  error?: string;
}

export interface RelationDraft {
  a: VaultPath;
  b: VaultPath;
  kind: string;
  reverse?: boolean;
  /** A date as typed: the relation starts then, so it gets its own note. */
  since?: string;
  reasons?: string[];
  /** GM-only: always a note of its own. */
  secret?: boolean;
}

const linkOf = (vault: Vault, path: VaultPath) => {
  const t = vault.get(path)!.title;
  // a title two notes share needs the path
  return `[[${vault.resolve(t) === path ? t : path.replace(/\.md$/i, "")}]]`;
};
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function relationPlan(vault: Vault, d: RelationDraft, at: Cursor): RelationPlan {
  const fail = (error: string): RelationPlan => ({ mutations: [], summary: error, label: "", error });
  const na = vault.get(d.a), nb = vault.get(d.b);
  if (!na || !nb) return fail("No such note");
  if (d.a === d.b) return fail("Pick two different notes");
  const kind = vault.relations.kinds.get(d.kind);
  if (!kind || kind.derived) return fail(`No relation kind "${d.kind}"`);
  const [from, to] = d.reverse ? [nb, na] : [na, nb];
  const words = `${na.title} ${d.reverse ? kind.inverse ?? kind.label : kind.label} ${nb.title}`;
  const since = d.since?.trim();
  if (since) { const r = vault.calendars.parse(since); if ("error" in r) return fail(`Start date: ${r.error}`); }
  const has = vault.relationGraph(at).of(from.path).some((v) => v.other.path === to.path && v.rel.kind === kind.id && !v.rel.derived && (kind.symmetric || v.outgoing));
  if (has) return fail(`${words} already`);
  const label = `Add: ${words}`;
  const slot = slotFor(vault, kind, from, to);
  if (slot && !since && !d.reasons?.length && !d.secret) {
    const { note, field, other } = slot;
    const dated = Object.keys(note.data).some((k) => k.startsWith(field.name + "@"));
    const cur = asList(note.data[field.name]);
    // a plain value is ignored once there are dated ones, and a single link has room for one
    if (!dated && (field.type === "links" || !cur.length)) {
      const value = field.type === "links" ? [...cur, linkOf(vault, other.path)] : linkOf(vault, other.path);
      return { mutations: [{ kind: "setProperty", path: note.path, key: field.name, value }], label, summary: `${words}. Adds ${other.title} to ${field.name} in ${note.title}.` };
    }
  }
  // a note of its own
  const extra: Record<string, unknown> = {};
  if (d.reasons?.length) extra.reasons = d.reasons;
  if (since) extra["fc-date"] = since;
  if (d.secret) extra.secret = true;
  const made = noteFor(vault, kind, from, to, extra, `${na.title} - ${nb.title}`);
  return { mutations: [made.mutation], label, summary: `${words}${since ? `, from ${since}` : ""}. Creates the ${d.secret ? "secret " : ""}note ${made.path.replace(/\.md$/, "")}.` };
}

/** A new relationship note for `from` —kind→ `to`, of the type its kind calls for. */
export function noteFor(vault: Vault, kind: RelationKind, from: NoteRecord, to: NoteRecord, extra: Record<string, unknown> = {}, pair = `${from.title} - ${to.title}`): { path: VaultPath; mutation: Mutation } {
  const type = [...vault.relations.noteKinds].find(([t, k]) => k === kind.id && vault.schemas.has(t))?.[0] ?? "relationship";
  const word = kind.unionKind ?? (type === "relationship" ? kind.id : type);
  const base = `${pair} ${title(word)}`.replace(/[\\/:*?"<>|#^[\]]/g, "");
  let path = `Relations/${base}.md`;
  for (let i = 2; vault.get(path); i++) path = `Relations/${base} ${i}.md`;
  const props: Record<string, unknown> = { type };
  if (vault.relations.noteKinds.get(type) !== kind.id) props.kind = kind.id;
  const ends = [linkOf(vault, from.path), linkOf(vault, to.path)];
  if (kind.symmetric) props[kind.layout === "union" ? "partners" : "between"] = ends;
  else { props.from = ends[0]; props.to = ends[1]; }
  const name = path.replace(/^.*\//, "").replace(/\.md$/, "");
  return { path, mutation: { kind: "create", path, text: newNoteText({ ...props, ...extra }, `# ${name}\n`) } };
}

/** Who a relation drawn to a place on the map can mean: the place, then the factions and people there. */
export function relationEnds(vault: Vault, place: VaultPath, space: string, at: Cursor, split?: ReadonlySet<string>): { path: VaultPath; title: string; why: string }[] {
  const finder = new AnchorFinder(vault, at);
  const out: { path: VaultPath; title: string; why: string; rank: number }[] = [];
  for (const n of vault.notes.values()) {
    const rank = vault.schemas.isA(n.type, "faction") ? 1 : vault.schemas.isA(n.type, "character") ? 2 : 0;
    if (!rank || n.path === place || !vault.time.exists(n, at)) continue;
    const a = finder.of(n.path);
    if (!a || anchorOn(vault, a, space, at, split)?.id !== place) continue;
    out.push({ path: n.path, title: n.title, why: anchorWords(vault, a.via), rank });
  }
  out.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title));
  const p = vault.get(place);
  return [...(p ? [{ path: place, title: p.title, why: p.type }] : []), ...out.map(({ path, title: t, why }) => ({ path, title: t, why }))];
}

/** "home", "leader Queen Isra, then home": why a note stands where it does. */
export function anchorWords(vault: Vault, via: { step: string; note: VaultPath }[]): string {
  if (!via.length) return "its own place";
  return via.map((v, i) => {
    const step = v.step.startsWith("<-") ? `${v.step.slice(2)} of it` : v.step;
    return i ? `then ${vault.get(v.note)?.title ?? v.note}'s ${step}` : step;
  }).join(", ");
}

/** A note dropped on a place: sets its anchor property (`home`, `seat`), at the date if it already changes over time. */
export function placeAtPlan(vault: Vault, path: VaultPath, place: VaultPath, at: Cursor): RelationPlan {
  const fail = (error: string): RelationPlan => ({ mutations: [], summary: error, label: "", error });
  const n = vault.get(path), p = vault.get(place);
  if (!n || !p) return fail("No such note");
  const key = anchorField(vault, n.type);
  if (!key) return fail(`${title(n.type)} notes have no property for a place: add one (home, seat) to the type and to its anchor rule`);
  const inForce = vault.time.effectiveKey(n, key, at);
  const dated = Object.keys(n.data).some((k) => k.startsWith(key + "@"));
  if (dated && !inForce) return fail(`${n.title}'s ${key} is only known from a later date: set it in the note`);
  const k = inForce ?? key;
  const old = typeof n.data[k] === "string" && n.data[k] ? ` (was ${String(n.data[k]).replace(/[[\]]/g, "")})` : "";
  return { mutations: [{ kind: "setProperty", path, key: k, value: linkOf(vault, place) }], label: `Set ${key} of ${n.title} to ${p.title}`, summary: `Sets ${k} of ${n.title} to ${p.title}${old}.` };
}
