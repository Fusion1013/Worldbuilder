/**
 * Quick family entry (RELATIONS.md §9.1): add a child, spouse, lover, parent or sibling to a person
 * in one line, `+c Elmira ♀ 1375`, and in-laws derived from partners and parents.
 *
 * The line makes a new character note (or links an existing one of that name) and the relation
 * properties, as one undoable step. The relation fields are found by their kind in the person's
 * schema (`parents` is the field of kind `parent`, `spouse` of kind `spouse`, ...), so a world with
 * its own field names works the same.
 */
import type { Mutation } from "../mutations.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { RelationGraph, RelationNode } from "./graph.ts";

export const KIN_RELS = ["child", "spouse", "lover", "parent", "sibling"] as const;
export type KinRel = (typeof KIN_RELS)[number];

export interface KinEntry {
  rel: KinRel;
  name: string;
  sex?: "male" | "female";
  born?: string;
  died?: string;
}

const WORDS: Record<string, KinRel> = {
  c: "child", child: "child", son: "child", daughter: "child", kid: "child",
  s: "spouse", spouse: "spouse", w: "spouse", wife: "spouse", h: "spouse", husband: "spouse", m: "spouse", marry: "spouse",
  l: "lover", lover: "lover", affair: "lover",
  p: "parent", parent: "parent", father: "parent", mother: "parent", f: "parent",
  b: "sibling", sib: "sibling", sibling: "sibling", brother: "sibling", sister: "sibling",
};

/**
 * `+c Elmira ♀ 1375`, `+s Alina Jekaterina 1358-1390`, `+p Mitya Dorofei ♂ (1319-1355)`, `sister Tasha`.
 * The relation word first, then the name; a sex sign and dates anywhere after it.
 */
export function parseKinLine(line: string): KinEntry | { error: string } {
  let s = line.trim().replace(/\uFE0F/g, "");
  const m = /^\+?([a-z]+)\b\s*/i.exec(s);
  if (!m || !WORDS[m[1].toLowerCase()]) return { error: "Start with +c (child), +s (spouse), +l (lover), +p (parent) or +b (sibling)" };
  const rel = WORDS[m[1].toLowerCase()];
  s = s.slice(m[0].length);
  let sex: KinEntry["sex"];
  if (/♂/.test(s)) sex = "male";
  else if (/♀/.test(s)) sex = "female";
  s = s.replace(/[♂♀]/g, " ");
  const word = m[1].toLowerCase();
  if (!sex && ["son", "father", "husband", "brother"].includes(word)) sex = "male";
  if (!sex && ["daughter", "mother", "wife", "sister"].includes(word)) sex = "female";
  let born: string | undefined, died: string | undefined;
  const d = /\(?\s*(-?\d{1,5}(?:-\d{1,2}){0,2})?\s*(?:[–—]|\s-\s|-(?=[\d?]))\s*(\d{1,5}(?:-\d{1,2}){0,2}|\?)?\s*\)?\s*$/.exec(s);
  const single = /\(?\s*(\d{1,5})\s*\)?\s*$/.exec(s);
  if (d && (d[1] || d[2])) { born = d[1]; died = d[2] && d[2] !== "?" ? d[2] : undefined; s = s.slice(0, d.index); }
  else if (single) { born = single[1]; s = s.slice(0, single.index); }
  const name = s.replace(/\s+/g, " ").trim();
  if (!name) return { error: "Give a name" };
  return { rel, name, sex, born, died };
}

/** The person's field of a relation kind (`parents` for parent, `spouse`, `lovers`), if its schema has one. */
export function kinField(vault: Vault, type: string, kind: string): string | undefined {
  return vault.schemas.resolve(type)?.fields.find((f) => (f.type === "link" || f.type === "links") && f.kind === kind && !f.claims)?.name;
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const link = (title: string) => `[[${title}]]`;
const lastWord = (s: string) => s.trim().split(/\s+/).at(-1) ?? "";

export interface KinPlan {
  mutations: Mutation[];
  /** The relative's note (new or existing). */
  path: VaultPath;
  title: string;
  /** Whether a new note is made. */
  creates: boolean;
  /** "Creates Elmira Dorofei (♀, 1375), child of Aleks Dorofei and Anna Nelya." */
  summary: string;
  error?: string;
}

/**
 * The mutations for an entry. A one-word child or sibling takes the person's last name. A child's
 * other parent is `otherParent`, or the person's only partner when they have exactly one. New notes
 * go next to the person, with their tags (so they stay in the same boards) and, for children and
 * siblings, their house.
 */
export function kinPlan(vault: Vault, personPath: VaultPath, e: KinEntry, o: { otherParent?: string | null; cursor?: Cursor } = {}): KinPlan {
  const person = vault.get(personPath);
  const fail = (error: string): KinPlan => ({ mutations: [], path: "", title: "", creates: false, summary: error, error });
  if (!person) return fail("No such note");
  const sameHouse = e.rel === "child" || e.rel === "sibling";
  const title = sameHouse && !e.name.includes(" ") && person.title.includes(" ") ? `${e.name} ${lastWord(person.title)}` : e.name;
  const existingPath = vault.resolve(title);
  const existing = existingPath ? vault.get(existingPath) : undefined;
  const folder = personPath.includes("/") ? personPath.slice(0, personPath.lastIndexOf("/")) : "";
  const path = existing?.path ?? `${folder ? folder + "/" : ""}${title.replace(/[\\/:*?"<>|#^[\]]/g, "")}.md`;
  const ms: Mutation[] = [];
  const parentsKey = kinField(vault, person.type, "parent") ?? "parents";
  const spouseKey = kinField(vault, person.type, "spouse") ?? "spouse";
  const loverKey = kinField(vault, person.type, "lover") ?? "lovers";
  const memberKey = kinField(vault, person.type, "member");
  const append = (n: NoteRecord, key: string, value: string) => {
    const cur = asList(n.data[key]);
    if (cur.some((x) => typeof x === "string" && x.replace(/\s/g, "").toLowerCase() === value.replace(/\s/g, "").toLowerCase())) return;
    ms.push({ kind: "setProperty", path: n.path, key, value: [...cur, value] });
  };
  // the other parent of a child: the one asked for, or the only partner
  let other: string | undefined;
  if (e.rel === "child") {
    if (o.otherParent !== undefined) other = o.otherParent ?? undefined;
    else {
      const partners = vault.relationGraph(null).of(personPath).filter((r) => vault.relationGraph(null).kind(r.rel.kind)?.layout === "union" && r.other.path);
      const ids = [...new Set(partners.map((r) => r.other.path!))];
      if (ids.length === 1) other = ids[0];
    }
  }
  const otherTitle = other ? vault.get(other)?.title ?? other : undefined;
  // the relative's own properties
  const props: Record<string, unknown> = {};
  if (e.rel === "child") props[parentsKey] = [link(person.title), ...(otherTitle ? [link(otherTitle)] : [])];
  if (e.rel === "sibling") {
    const ps = asList(person.data[parentsKey]);
    if (!ps.length) return fail(`${person.title} has no ${parentsKey} to share: add a parent first`);
    props[parentsKey] = ps;
  }
  if (existing) {
    if (existing.path === personPath) return fail(`That is ${person.title}`);
    if (e.rel === "child" || e.rel === "sibling") {
      // someone who already has parents isn't given more: that's a different person with the same name
      const has = asList(existing.data[parentsKey]).filter((x): x is string => typeof x === "string");
      const want = asList(props[parentsKey]).filter((x): x is string => typeof x === "string");
      const norm = (x: string) => x.replace(/\s/g, "").toLowerCase();
      if (has.length && !want.every((w) => has.some((h) => norm(h) === norm(w))) && has.some((h) => !want.some((w) => norm(h) === norm(w))))
        return fail(`${existing.title} already has parents (${has.map((x) => x.replace(/^\[\[|\]\]$/g, "")).join(", ")}): give the new one another name`);
      for (const p of want) append(existing, parentsKey, p);
    }
  } else {
    const fm: Record<string, unknown> = { type: person.type };
    if (e.sex) fm.sex = e.sex;
    if (e.born) fm["fc-date"] = e.born;
    if (e.died) fm["fc-end"] = e.died;
    Object.assign(fm, props);
    if (Array.isArray(person.data.tags) && person.data.tags.length) fm.tags = person.data.tags;
    if (sameHouse && memberKey) {
      const house = vault.time.valueAt(person, memberKey, o.cursor ?? null);
      if (typeof house === "string" && house) fm[memberKey] = house;
    }
    const yaml = Object.entries(fm).map(([k, v]) => `${k}: ${yamlValue(v)}`).join("\n");
    ms.push({ kind: "create", path, text: `---\n${yaml}\n---\n` });
  }
  // the person's side
  if (e.rel === "spouse") append(person, spouseKey, link(title));
  if (e.rel === "lover") append(person, loverKey, link(title));
  if (e.rel === "parent") append(person, parentsKey, link(title));
  const facts = [e.sex === "male" ? "♂" : e.sex === "female" ? "♀" : "", [e.born, e.died].filter(Boolean).join("–")].filter(Boolean).join(", ");
  const what = e.rel === "child" ? `child of ${person.title}${otherTitle ? ` and ${otherTitle}` : ""}`
    : e.rel === "sibling" ? `sibling of ${person.title}`
    : e.rel === "spouse" ? `married to ${person.title}`
    : e.rel === "lover" ? `lover of ${person.title}`
    : `parent of ${person.title}`;
  const summary = `${existing ? "Links" : "Creates"} ${title}${facts && !existing ? ` (${facts})` : ""}, ${what}.`;
  return { mutations: ms, path, title, creates: !existing, summary };
}

const yamlValue = (v: unknown): string => {
  if (Array.isArray(v)) return `[ ${v.map(yamlValue).join(", ")} ]`;
  if (typeof v === "string") return /^[\w][\w .'-]*$/.test(v) && !/^(true|false|null|yes|no)$/i.test(v) && !/^\d/.test(v) ? v : JSON.stringify(v);
  return String(v);
};

// ---------------------------------------------------------------- in-laws

export interface InLaw { other: RelationNode; label: string; via: RelationNode }

/**
 * In-laws (derived, for the note panel): the parents and siblings of a person's partners, the
 * partners of their children and of their siblings. Read from the person's side.
 */
export function inLaws(g: RelationGraph, id: string): InLaw[] {
  const role = (kind: string) => g.kind(kind)?.layout;
  const partners = (x: string) => g.of(x).filter((r) => role(r.rel.kind) === "union").map((r) => r.other);
  const parents = (x: string) => g.of(x).filter((r) => role(r.rel.kind) === "descent" && r.rel.to === x).map((r) => r.other);
  const children = (x: string) => g.of(x).filter((r) => role(r.rel.kind) === "descent" && r.rel.from === x).map((r) => r.other);
  const siblings = (x: string) => {
    const out = new Map<string, RelationNode>();
    for (const p of parents(x)) for (const c of children(p.id)) if (c.id !== x) out.set(c.id, c);
    return [...out.values()];
  };
  const out = new Map<string, InLaw>();
  const add = (other: RelationNode, label: string, via: RelationNode) => {
    if (other.id === id || out.has(other.id)) return;
    out.set(other.id, { other, label, via });
  };
  const close = new Set([id, ...partners(id).map((n) => n.id), ...parents(id).map((n) => n.id), ...children(id).map((n) => n.id), ...siblings(id).map((n) => n.id)]);
  for (const p of partners(id)) {
    for (const pp of parents(p.id)) if (!close.has(pp.id)) add(pp, "child-in-law of", p);
    for (const s of siblings(p.id)) if (!close.has(s.id)) add(s, "sibling-in-law of", p);
  }
  for (const c of children(id)) for (const cp of partners(c.id)) if (!close.has(cp.id)) add(cp, "parent-in-law of", c);
  for (const s of siblings(id)) for (const sp of partners(s.id)) if (!close.has(sp.id)) add(sp, "sibling-in-law of", s);
  return [...out.values()];
}
