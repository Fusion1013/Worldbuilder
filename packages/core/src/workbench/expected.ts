/** Which properties a finished note of a type has, and which are filled in (WORKBENCH.md §4.1, §5.3). */
import { isMap, parseDocument, type Document } from "yaml";
import type { Mutation } from "../mutations.ts";
import type { FieldDef } from "../schema.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";
import { inWorkbench, NOT_NEEDED, notNeededOf } from "./settings.ts";
import { linkCounts } from "./unfinished.ts";

/** One thing a note should have: a property, or any one of several (`leader | leaders`). */
export interface ExpectedField { key: string; names: string[] }

const baseOf = (k: string) => (k.indexOf("@") > 0 ? k.slice(0, k.indexOf("@")) : k);
export const expectedKey = (names: string[]): string => names.join(" | ");

/** What notes of this type should have; empty when nobody has said. */
export function expectedFields(vault: Vault, type: string): ExpectedField[] {
  return (vault.schemas.resolve(type)?.expected?.fields ?? []).map((names) => ({ key: expectedKey(names), names }));
}

/** Is this a real value: not empty, `?`, `-`, a placeholder word or a placeholder picture? */
export function isFilled(vault: Vault, v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (Array.isArray(v)) return v.some((x) => isFilled(vault, x));
  if (typeof v !== "string") return true;
  const t = v.trim();
  if (!t || t === "?" || t === "-") return false;
  const { text, images } = vault.workbench.markers;
  if (text.includes(t)) return false;
  const file = t.replace(/^!?\[\[|\]\]$/g, "").split(/\\?\|/)[0].split("/").pop()!.trim().toLowerCase();
  return !images.some((x) => x.toLowerCase() === file);
}

/** Does the note have this, at any date (`ruler@1185` counts as `ruler`)? */
function has(vault: Vault, n: NoteRecord, names: string[]): boolean {
  return Object.keys(n.data).some((k) => names.includes(baseOf(k)) && isFilled(vault, n.data[k]));
}

export interface Expected { filled: ExpectedField[]; missing: ExpectedField[]; notNeeded: ExpectedField[] }

export function expectedOf(vault: Vault, n: NoteRecord): Expected {
  const out: Expected = { filled: [], missing: [], notNeeded: [] };
  const skip = notNeededOf(n);
  for (const f of expectedFields(vault, n.type)) {
    (has(vault, n, f.names) ? out.filled : skip.has("all") || f.names.some((x) => skip.has(x.toLowerCase())) ? out.notNeeded : out.missing).push(f);
  }
  return out;
}

export interface FieldCount extends ExpectedField { filled: number; missing: number; notNeeded: number }
export interface TypeFields {
  type: string;
  notes: number;
  /** Emptiest first. Empty when nothing is expected of this type yet. */
  fields: FieldCount[];
  filled: number;
  missing: number;
}

/** The share of a count that is filled, from 0 to 1. What isn't needed counts as neither. */
export const filledShare = (c: { filled: number; missing: number }): number => (c.filled + c.missing ? c.filled / (c.filled + c.missing) : 1);

/** Every type that has notes and a type file: those with most missing first, then those nothing is expected of. */
export function fieldsByType(vault: Vault, scope?: (n: NoteRecord) => boolean): TypeFields[] {
  const types = new Map<string, { t: TypeFields; counts: Map<string, FieldCount> }>();
  for (const n of vault.notes.values()) {
    if (!vault.schemas.byType.has(n.type) || !inWorkbench(vault, n) || (scope && !scope(n))) continue;
    let e = types.get(n.type);
    if (!e) {
      const fields = expectedFields(vault, n.type).map((f): FieldCount => ({ ...f, filled: 0, missing: 0, notNeeded: 0 }));
      types.set(n.type, (e = { t: { type: n.type, notes: 0, fields, filled: 0, missing: 0 }, counts: new Map(fields.map((f) => [f.key, f])) }));
    }
    e.t.notes++;
    if (!e.t.fields.length) continue;
    const x = expectedOf(vault, n);
    for (const how of ["filled", "missing", "notNeeded"] as const) for (const f of x[how]) e.counts.get(f.key)![how]++;
    e.t.filled += x.filled.length; e.t.missing += x.missing.length;
  }
  const out = [...types.values()].map((e) => e.t);
  for (const t of out) t.fields.sort((a, b) => filledShare(a) - filledShare(b) || b.missing - a.missing);
  return out.sort((a, b) => Number(!a.fields.length) - Number(!b.fields.length) || b.missing - a.missing || b.notes - a.notes || a.type.localeCompare(b.type));
}

/** Notes of a type without this field, the most linked first. With `notNeeded`, those that go without it on purpose. */
export function notesMissing(vault: Vault, type: string, key: string, opts: { scope?: (n: NoteRecord) => boolean; notNeeded?: boolean } = {}): NoteRecord[] {
  const links = linkCounts(vault);
  return [...vault.notes.values()]
    .filter((n) => n.type === type && inWorkbench(vault, n) && (!opts.scope || opts.scope(n)) && expectedOf(vault, n)[opts.notNeeded ? "notNeeded" : "missing"].some((f) => f.key === key))
    .map((n) => ({ n, k: links(n.path) })).sort((a, b) => b.k - a.k || a.n.title.localeCompare(b.n.title)).map((x) => x.n);
}

/** Properties that say something about the note, not about what it describes. */
const HOUSEKEEPING = new Set(["type", "title", "tags", "aliases", "cssclasses", "secret", "revealed-in", "space", "sketches", NOT_NEEDED, "banner", "banner_y", "editors"]);

export interface FieldUse { name: string; field?: FieldDef; have: number }

/** Properties that could be expected of a type: its fields and what its notes have, the most used first. */
export function fieldUse(vault: Vault, type: string): FieldUse[] {
  const skip = new Set([...HOUSEKEEPING, ...vault.workbench.markers.properties]);
  const out = new Map<string, FieldUse>();
  for (const f of vault.schemas.resolve(type)?.fields ?? []) if (!skip.has(f.name)) out.set(f.name, { name: f.name, field: f, have: 0 });
  for (const n of vault.notes.values()) {
    if (n.type !== type || !inWorkbench(vault, n)) continue;
    for (const k of new Set(Object.keys(n.data).filter((k) => isFilled(vault, n.data[k])).map(baseOf))) {
      if (skip.has(k)) continue;
      const u = out.get(k);
      if (u) u.have++; else out.set(k, { name: k, have: 1 });
    }
  }
  return [...out.values()].sort((a, b) => b.have - a.have || a.name.localeCompare(b.name));
}

/** Which property to write when any of several will do: one the note has empty, else the one its type uses most. */
export function fillKey(vault: Vault, n: NoteRecord, names: string[]): string {
  if (names.length === 1) return names[0];
  const there = names.find((x) => x in n.data);
  if (there) return there;
  const use = fieldUse(vault, n.type);
  return [...names].sort((a, b) => (use.find((u) => u.name === b)?.have ?? 0) - (use.find((u) => u.name === a)?.have ?? 0))[0];
}

/** Change a type file's `expected`; comments and everything else stay. Nothing for a type without a file. */
export function editExpected(vault: Vault, type: string, change: (doc: Document) => void): Mutation[] {
  const path = vault.schemas.byType.get(type)?.path;
  const prev = path ? vault.fileText(path) : null;
  if (!path || prev === null) return [];
  const doc = parseDocument(prev);
  if (doc.errors.length || !isMap(doc.contents)) return [];
  if (doc.hasIn(["expected"]) && !isMap(doc.getIn(["expected"]))) doc.deleteIn(["expected"]);
  change(doc);
  const text = doc.toString({ lineWidth: 0 });
  return text === prev ? [] : [{ kind: "setText", path, text, baseText: prev }];
}

/** Say what notes of a type should have. `null` goes back to what the type it extends says; an empty list expects nothing. */
export function expectedFieldsMutations(vault: Vault, type: string, fields: string[][] | null): Mutation[] {
  return editExpected(vault, type, (doc) => writeExpectedFields(doc, fields));
}

export function writeExpectedFields(doc: Document, fields: string[][] | null): void {
  if (fields) { doc.setIn(["expected", "fields"], doc.createNode(fields.map(expectedKey), { flow: true })); return; }
  if (doc.hasIn(["expected", "fields"])) doc.deleteIn(["expected", "fields"]);
  const ex = doc.getIn(["expected"]);
  if (isMap(ex) && !ex.items.length) doc.deleteIn(["expected"]);
}

/** Set how many words a type's notes should have (`expected.words`). */
export function expectedWordsMutations(vault: Vault, type: string, words: number): Mutation[] {
  return editExpected(vault, type, (doc) => doc.setIn(["expected", "words"], words));
}
