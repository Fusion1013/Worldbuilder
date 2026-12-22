/**
 * What the sky does to the world (ALMANAC.md §4.6): `_worldbuilder/sky.yaml`. Each influence has a
 * condition on the day (`when`), a filter for the notes it reaches (`on`) and its effect in words.
 * Players get only those marked `known: true` (see `redactSky` in secrets.ts).
 */
import { isMap, isSeq, parse as parseYaml, parseDocument, type YAMLMap } from "yaml";
import { compileQuery, type Predicate } from "../query.ts";
import type { Mutation } from "../mutations.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { WB_FOLDER } from "../world.ts";
import { compileWhen, whenHolds, type WhenQuery } from "./when.ts";

export const SKY_PATH = `${WB_FOLDER}/sky.yaml`;

export interface Influence {
  name: string;
  /** A condition on the day. */
  when: string;
  /** A filter for the notes it reaches; without one it is about the world at large. */
  on?: string;
  effect: string;
  /** For sorting only. */
  strength?: number;
  /** Players may see it. */
  known?: boolean;
  /** Its place in the file's list; undefined for a new one. */
  at?: number;
}
export interface SkySettings { influences: Influence[]; errors: string[] }

export function parseSky(text: string | null): SkySettings {
  const s: SkySettings = { influences: [], errors: [] };
  if (!text?.trim()) return s;
  let raw: any;
  try { raw = parseYaml(text); } catch (e) { s.errors.push("sky.yaml can't be read: " + (e instanceof Error ? e.message : String(e))); return s; }
  if (raw === null || raw === undefined) return s;
  const list = raw.influences;
  if (typeof raw !== "object" || Array.isArray(raw) || (list !== undefined && list !== null && !Array.isArray(list))) { s.errors.push("sky.yaml should have a list called influences"); return s; }
  (list ?? []).forEach((x: any, at: number) => {
    const name = x && typeof x === "object" && x.name !== undefined && x.name !== null ? String(x.name).trim() : "";
    const bad = (what: string) => s.errors.push(`sky.yaml: ${name || `influence ${at + 1}`} ${what}`);
    if (!x || typeof x !== "object" || Array.isArray(x) || !name) { bad("needs a name"); return; }
    if (typeof x.when !== "string" || !x.when.trim()) { bad("needs a condition in when, in quotes"); return; }
    if (x.on !== undefined && x.on !== null && typeof x.on !== "string") { bad("has an on that isn't a filter in quotes"); return; }
    if (x.strength !== undefined && x.strength !== null && typeof x.strength !== "number") bad("should have a number as its strength");
    if (x.known !== undefined && x.known !== null && typeof x.known !== "boolean") bad("should have true or false as known; players don't see it");
    s.influences.push({ name, when: x.when.trim(), ...(x.on?.trim() && { on: x.on.trim() }), effect: x.effect === undefined || x.effect === null ? "" : String(x.effect), ...(typeof x.strength === "number" && { strength: x.strength }), ...(x.known === true && { known: true }), at });
  });
  return s;
}

/** The filter of an influence at a day (null: no date), or an error. */
function compileOn(vault: Vault, on: string, day: number | null): Predicate | string {
  const ctx = vault.queryContext(day);
  // an influence can't depend on influences
  const q = compileQuery(on, { ...ctx, time: ctx.time && { ...ctx.time, influenced: () => "an influence can't use influenced" } });
  return q.ok ? q.test : q.error;
}

interface Compiled { def: Influence; when: WhenQuery; onError?: string }
interface Sky { version: number; list: Compiled[]; day: number | null; tests: Map<Compiled, Predicate | string> }
const skies = new WeakMap<Vault, Sky>();
function skyOf(vault: Vault): Sky {
  let s = skies.get(vault);
  if (!s || s.version !== vault.version) {
    const list = vault.sky.influences.map((def) => {
      const on = def.on ? compileOn(vault, def.on, null) : undefined;
      return { def, when: compileWhen(def.when, vault), onError: typeof on === "string" ? on : undefined };
    });
    // the strongest first, then as in the file
    list.sort((a, b) => (b.def.strength ?? 0) - (a.def.strength ?? 0) || (a.def.at ?? 0) - (b.def.at ?? 0));
    s = { version: vault.version, list, day: null, tests: new Map() };
    skies.set(vault, s);
  }
  return s;
}
/** The notes an influence reaches, tested at a day (their dated values can differ). */
function reaches(vault: Vault, s: Sky, c: Compiled, day: number | null, n: NoteRecord): boolean {
  if (!c.def.on || c.onError) return false;
  if (s.day !== day) { s.day = day; s.tests.clear(); }
  let t = s.tests.get(c);
  if (t === undefined) { t = compileOn(vault, c.def.on, day); s.tests.set(c, t); }
  return typeof t !== "string" && t(n);
}

/** The influences of a world day, strongest first. */
export function activeInfluences(vault: Vault, day: number): Influence[] {
  const d = Math.floor(day);
  return skyOf(vault).list.filter((c) => c.when.ok && whenHolds(c.when, d)).map((c) => c.def);
}
/** The influences that reach a note, whatever the day; `active`: does it hold on `day`? */
export function influencesOn(vault: Vault, n: NoteRecord, day: number | null): { influence: Influence; when: WhenQuery; active: boolean }[] {
  const s = skyOf(vault), d = day === null ? null : Math.floor(day);
  return s.list.filter((c) => reaches(vault, s, c, d, n)).map((c) => ({ influence: c.def, when: c.when, active: d !== null && c.when.ok && whenHolds(c.when, d) }));
}
/** The notes an influence reaches on a day, by title. */
export function influencedNotes(vault: Vault, i: Influence, day: number | null): NoteRecord[] {
  const t = i.on ? compileOn(vault, i.on, day === null ? null : Math.floor(day)) : "";
  return typeof t === "string" ? [] : [...vault.notes.values()].filter(t).sort((a, b) => a.title.localeCompare(b.title));
}
/** `influenced` in filters: is the note under an influence on this day? */
export function influencedPredicate(vault: Vault, day: number | null): Predicate {
  if (day === null) return () => false;
  const s = skyOf(vault), d = Math.floor(day), active = s.list.filter((c) => c.when.ok && whenHolds(c.when, d));
  return (n) => active.some((c) => reaches(vault, s, c, d, n));
}

/** What is wrong with one influence's condition and filter. */
export function influenceErrors(vault: Vault, i: Influence): { when?: string; on?: string } {
  const w = compileWhen(i.when, vault), on = i.on?.trim() ? compileOn(vault, i.on, null) : undefined;
  return { ...(!w.ok && { when: w.error }), ...(typeof on === "string" && { on }) };
}
/** Everything wrong with sky.yaml, for the banner. */
export function skyFileErrors(vault: Vault): string[] {
  return [...vault.sky.errors, ...skyOf(vault).list.flatMap((c) => [...(!c.when.ok ? [`sky.yaml: ${c.def.name}: when: ${c.when.error}`] : []), ...(c.onError ? [`sky.yaml: ${c.def.name}: on: ${c.onError}`] : [])])];
}

/** Write the influences back; comments, other keys and untouched values stay. */
export function influenceMutations(vault: Vault, list: Influence[]): Mutation[] {
  const prev = vault.fileText(SKY_PATH), path: VaultPath = SKY_PATH;
  const doc = parseDocument(prev ?? "# What the sky does to the world. Players get only influences with known: true\n");
  if (doc.errors.length) return [];   // don't rewrite a file that can't be read
  if (!isMap(doc.contents)) { const c = doc.commentBefore; doc.contents = doc.createNode({}) as any; doc.commentBefore = c; }
  const old = doc.get("influences"), items = isSeq(old) ? [...old.items] : [];
  const next = list.map((i) => {
    const node = i.at !== undefined && isMap(items[i.at]) ? (items[i.at] as YAMLMap) : (doc.createNode({}) as YAMLMap);
    const want: Record<string, unknown> = { name: i.name.trim(), when: i.when.trim(), on: i.on?.trim() || undefined, effect: i.effect.trim() || undefined, strength: i.strength, known: i.known || undefined };
    for (const [k, v] of Object.entries(want)) {
      const o = node.get(k);
      if (v === undefined ? o === undefined || o === null || o === false : typeof o === "string" ? o.trim() === v : o === v) continue;
      if (v === undefined) node.delete(k); else node.set(k, v);
    }
    return node;
  });
  // entries the app couldn't read are kept: the author can still repair them
  const read = new Set(vault.sky.influences.map((i) => i.at));
  next.push(...(items.filter((_, k) => !read.has(k)) as YAMLMap[]));
  if (isSeq(old)) old.items = next; else { const s = doc.createNode([]) as any; s.items = next; doc.set("influences", s); }
  const text = doc.toString({ lineWidth: 0 });
  return text === prev ? [] : [{ kind: "setText", path, text, baseText: prev }];
}
