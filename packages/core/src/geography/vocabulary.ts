/**
 * Changing the environment vocabulary (GEOGRAPHY.md §4.1, §8.3): values and attributes can be renamed,
 * and every note, query and rule that uses them follows in the same step.
 */
import { Document, isMap, isScalar, isSeq, parseDocument, type YAMLMap } from "yaml";
import { ENV_PREFIX, ENVIRONMENT_PATH, parseEnvironment, STARTER_ENVIRONMENT } from "../environment.ts";
import { splitNote } from "../frontmatter.ts";
import { providedKeys, SEASONAL } from "../locality.ts";
import type { Mutation } from "../mutations.ts";
import { lex, type Tok } from "../query.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";
import { CONFIG_PATH } from "../world.ts";
import { fieldAttr, isField } from "./fields.ts";
import { compiledRules } from "./rules.ts";

const baseOf = (k: string) => (k.includes("@") ? k.slice(0, k.indexOf("@")) : k);
const quoted = (v: string) => (/^[\w\-/.]+$/.test(v) && !/^-?\d/.test(v) ? v : `"${v.replace(/"/g, "'")}"`);

/** A query with a value or an attribute under another name. `value` undefined: the attribute itself is renamed. */
export function renameInWhere(src: string, attr: string, to: string, value?: string): string {
  let toks: Tok[];
  try { toks = lex(src); } catch { return src; }
  const cuts: { from: number; to: number; text: string }[] = [];
  const word = (t: Tok | undefined, ...ws: string[]) => t?.k === "word" && ws.includes(t.v.toLowerCase());
  const swap = (t: Tok | undefined) => { if (value !== undefined && (t?.k === "word" || t?.k === "str") && t.v.toLowerCase() === value.toLowerCase()) cuts.push({ from: t.at, to: t.at + t.v.length + (t.k === "str" ? 2 : 0), text: quoted(to) }); };
  toks.forEach((t, i) => {
    if (t.k !== "word" || t.v !== attr) return;
    const next = toks[i + 1], compares = next?.k === "op" || word(next, "is", "in");
    if (value === undefined) { if (compares || word(toks[i - 1], "has")) cuts.push({ from: t.at, to: t.at + attr.length, text: to }); return; }
    if (!compares) return;
    if (toks[i + 2]?.k === "(") for (let k = i + 3; k < toks.length && toks[k].k !== ")"; k++) swap(toks[k]);
    else swap(toks[i + 2]);
  });
  return cuts.sort((a, b) => b.from - a.from).reduce((s, c) => s.slice(0, c.from) + c.text + s.slice(c.to), src);
}

const textOf = (vault: Vault) => vault.fileText(ENVIRONMENT_PATH);
const docOf = (vault: Vault): Document => parseDocument(textOf(vault) ?? STARTER_ENVIRONMENT);
const write = (vault: Vault, doc: Document): Mutation[] => {
  // written anew, every list gets the same spacing: keep the lines that say the same as before, and unspaced lists in the ones that don't
  const prev = textOf(vault), was = prev ?? "", bare = (l: string) => l.replace(/(["']).*?\1|\s*([[\]{},])\s*/g, (m, _q, b) => b ?? m), old = new Map(was.split("\n").map((l) => [bare(l), l])), tight = /: \[[^\s\]]/.test(was);
  const text = doc.toString({ lineWidth: 0 }).split("\n").map((l) => old.get(bare(l)) ?? (tight && !/["'#]/.test(l) ? l.replace(/\[ /g, "[").replace(/ \]/g, "]") : l)).join("\n");
  return text === prev ? [] : [{ kind: "setText", path: ENVIRONMENT_PATH, text, baseText: prev }];
};
/** Replace the file's text as a whole. */
export const environmentText = (vault: Vault, text: string): Mutation[] => (text === textOf(vault) ? [] : [{ kind: "setText", path: ENVIRONMENT_PATH, text, baseText: textOf(vault) }]);

/** Rename a value wherever it stands in a taxonomy: as a group's key, or in a list. */
function renameNode(node: unknown, from: string, to: string): void {
  if (isScalar(node)) { if (String(node.value) === from) node.value = to; return; }
  if (isSeq(node)) { for (const x of node.items) renameNode(x, from, to); return; }
  if (isMap(node)) for (const p of node.items) { renameNode(p.key, from, to); renameNode(p.value, from, to); }
}

type Edit = { attr: string; to: string; value?: string };

/** The queries and the values in a note, changed. */
function noteEdits(vault: Vault, n: NoteRecord, e: Edit): Mutation[] {
  const out: Mutation[] = [], q = (s: string) => renameInWhere(s, e.attr, e.to, e.value), same = (x: unknown) => typeof x === "string" && x === e.value;
  const wheres = new Set(["found-in", "not-found-in", "applies", ...(vault.schemas.resolve(n.type)?.fields ?? []).filter((f) => f.type === "where").map((f) => f.name)]);
  const provides = providedKeys(vault, n).filter((p) => p.attr === e.attr).map((p) => p.key);
  const each = (v: unknown, f: (s: string) => string): unknown => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? f(x) : x)) : typeof v === "string" ? f(v) : v);
  for (const [key, v] of Object.entries(n.data)) {
    const base = baseOf(key);
    let next = v, k = key;
    if (wheres.has(base)) next = each(v, q);
    else if (e.value !== undefined && provides.includes(base)) next = each(v, (s) => (s === e.value ? e.to : s));
    else if (e.value === undefined && base === ENV_PREFIX + e.attr) k = ENV_PREFIX + e.to + key.slice(base.length);
    else if (e.value === undefined && base === "field" && isField(vault, n) && fieldAttr(n) === e.attr) next = e.to;
    else if (base === SEASONAL && v && typeof v === "object" && !Array.isArray(v)) {
      next = Object.fromEntries(Object.entries(v).map(([s, xs]) => [s, !xs || typeof xs !== "object" || Array.isArray(xs) ? xs : Object.fromEntries(Object.entries(xs).map(([a, x]) => {
        if (e.value !== undefined) return [a, (a === e.attr || provides.includes(a)) ? (Array.isArray(x) ? x.map((y) => (same(y) ? e.to : y)) : same(x) ? e.to : x) : x];
        return [a === e.attr && provides.includes(a) === false ? e.to : a === ENV_PREFIX + e.attr ? ENV_PREFIX + e.to : a, x];
      }))]));
    }
    if (k !== key) { out.push({ kind: "setProperty", path: n.path, key: k, value: v }, { kind: "deleteProperty", path: n.path, key }); continue; }
    if (JSON.stringify(next) !== JSON.stringify(v)) out.push({ kind: "setProperty", path: n.path, key, value: next });
  }
  // the Where column of an encounter table
  if (n.type === "encounter-table" || vault.schemas.isA(n.type, "encounter-table")) {
    const body = splitNote(n.text).body, next = body.split("\n").map((l) => (/^\s*\|/.test(l) ? l.split(/(?<!\\)\|/).map(q).join("|") : l)).join("\n");
    if (next !== body) out.push({ kind: "setBody", path: n.path, body: next, baseBody: body });
  }
  return out;
}

function everywhere(vault: Vault, e: Edit, doc: Document): { ms: Mutation[]; notes: number } {
  const rules = doc.get("rules");
  if (isSeq(rules)) for (const r of rules.items) if (isMap(r)) { const w = r.get("when"); if (typeof w === "string") { const next = renameInWhere(w, e.attr, e.to, e.value); if (next !== w) r.set("when", next); } }
  const ms = write(vault, doc);
  const cfg = vault.fileText(CONFIG_PATH);
  if (cfg) {
    const c = parseDocument(cfg), filters = c.get("filters");
    let changed = false;
    if (!c.errors.length && isMap(filters)) for (const p of filters.items) if (isScalar(p.value) && typeof p.value.value === "string") { const next = renameInWhere(p.value.value, e.attr, e.to, e.value); if (next !== p.value.value) { p.value.value = next; changed = true; } }
    if (changed) ms.push({ kind: "setText", path: CONFIG_PATH, text: c.toString({ lineWidth: 0 }), baseText: cfg });
  }
  let notes = 0;
  for (const n of vault.notes.values()) { const x = noteEdits(vault, n, e); if (x.length) { notes++; ms.push(...x); } }
  return { ms, notes };
}

export type VocabularyEdit = { ms: Mutation[]; /** How many notes change along. */ notes: number } | { error: string };
const NAME = /^[\p{L}\d][\p{L}\d-]*$/u;
const nameError = (s: string) => (!NAME.test(s) ? "Names are one word: letters, digits and hyphens" : /^\d+$/.test(s) ? "A name can't be only digits" : undefined);

/** Give a value another name, here and in every note, query, rule and travel cost that uses it. */
export function renameValue(vault: Vault, attr: string, from: string, to: string): VocabularyEdit {
  const def = vault.environment.attributes.get(attr), bad = nameError(to);
  if (!def?.parents.has(from)) return { error: `${from} isn't a value of ${attr}` };
  if (bad) return { error: bad };
  if (from === to) return { ms: [], notes: 0 };
  if (def.parents.has(to)) return { error: `${attr} already has a value ${to}` };
  const doc = docOf(vault);
  if (doc.errors.length) return { error: "environment.yaml can't be read; repair it first" };
  renameNode(doc.getIn(["attributes", attr, "values"], true), from, to);
  renameNode(doc.getIn(["attributes", attr, "order"], true), from, to);
  if (doc.getIn(["defaults", attr]) === from) doc.setIn(["defaults", attr], to);
  const rules = doc.get("rules");
  if (isSeq(rules)) for (const r of rules.items) {
    if (!isMap(r)) continue;
    if (r.getIn(["set", attr]) === from) r.setIn(["set", attr], to);
    const t = r.get("table"), cells = isMap(t) ? t.get("cells", true) : undefined;
    if (!isMap(t)) continue;
    if (t.get("set") === attr) for (const row of isMap(cells) ? cells.items.map((p) => p.value) : isSeq(cells) ? cells.items : []) renameNode(row, from, to);
    if (t.get("y") === attr && isMap(cells)) for (const p of cells.items) renameNode(p.key, from, to);
  }
  // a cost can be for a value of any attribute: it only moves when no other one has this value
  if (![...vault.environment.attributes.values()].some((a) => a.name !== attr && a.parents.has(from))) { const costs = doc.getIn(["travel", "costs"]); if (isMap(costs)) for (const p of costs.items) renameNode(p.key, from, to); }
  return everywhere(vault, { attr, value: from, to }, doc);
}

/** Give an attribute another name. A schema field that provides it has to say which one it means, so those files change too. */
export function renameAttribute(vault: Vault, from: string, to: string): VocabularyEdit {
  const voc = vault.environment, bad = nameError(to);
  if (!voc.attributes.has(from)) return { error: `${from} isn't an attribute` };
  if (bad) return { error: bad };
  if (from === to) return { ms: [], notes: 0 };
  if (voc.attributes.has(to)) return { error: `There is already an attribute ${to}` };
  const doc = docOf(vault);
  if (doc.errors.length) return { error: "environment.yaml can't be read; repair it first" };
  const key = (path: string[]) => { const m = doc.getIn(path); if (isMap(m)) for (const p of m.items) if (isScalar(p.key) && p.key.value === from) p.key.value = to; };
  key(["attributes"]); key(["defaults"]);
  const rules = doc.get("rules");
  if (isSeq(rules)) for (const r of rules.items) {
    if (!isMap(r)) continue;
    const set = r.get("set"), t = r.get("table");
    if (isMap(set)) for (const p of set.items) if (isScalar(p.key) && p.key.value === from) p.key.value = to;
    if (isMap(t)) for (const k of ["x", "y", "set"]) if (t.get(k) === from) t.set(k, to);
  }
  const d = doc.get("describe");
  if (typeof d === "string") doc.set("describe", d.replace(new RegExp(`\\{\\{\\s*${from}\\s*\\}\\}`, "g"), `{{${to}}}`));
  const out = everywhere(vault, { attr: from, to }, doc);
  for (const [path, f] of vault.files) {
    if (!/^_worldbuilder\/types\/.+\.ya?ml$/i.test(path)) continue;
    const s = parseDocument(f.text), fields = s.get("fields");
    let changed = false;
    if (!s.errors.length && isMap(fields)) for (const p of fields.items) if (isMap(p.value) && p.value.get("provides") === true && (p.value.get("attribute") ?? (isScalar(p.key) ? p.key.value : "")) === from) { p.value.set("attribute", to); changed = true; }
    if (changed) out.ms.push({ kind: "setText", path, text: s.toString({ lineWidth: 0 }), baseText: f.text });
  }
  return out;
}

/** Where a value is used: notes, and rules, defaults and costs of the vocabulary. */
export function valueUses(vault: Vault, attr: string, value: string): { notes: NoteRecord[]; rules: string[] } {
  const e = { attr, value, to: "\u0001" };
  const notes = [...vault.notes.values()].filter((n) => noteEdits(vault, n, e).length > 0).sort((a, b) => a.title.localeCompare(b.title));
  const rules = vault.environment.rules.filter((r) => r.set?.[attr] === value || (r.when && renameInWhere(r.when, attr, "x", value) !== r.when) || (r.table && ((r.table.set === attr && [...r.table.rows.values()].flat().includes(value)) || (r.table.y === attr && r.table.rows.has(value))))).map((r) => r.name);
  return { notes, rules };
}

/** Find a value in a taxonomy: the collection it is in, and its place there. */
function findValue(node: unknown, name: string): { parent: any; index: number } | undefined {
  const items = isSeq(node) || isMap(node) ? (node.items as any[]) : [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i], key = isMap(node) ? it.key : it;
    if (isScalar(key) && String(key.value) === name && !(isSeq(node) && isMap(it))) return { parent: node, index: i };
    const deeper = findValue(isMap(node) ? it.value : it, name);
    if (deeper) return deeper;
  }
  return undefined;
}

/** Add a value, under another one or at the top. */
export function addValue(vault: Vault, attr: string, name: string, under?: string): VocabularyEdit {
  const def = vault.environment.attributes.get(attr), bad = nameError(name);
  if (!def || def.type !== "enum") return { error: `${attr} has no list of values` };
  if (bad) return { error: bad };
  if (def.parents.has(name)) return { error: `${attr} already has a value ${name}` };
  const doc = docOf(vault);
  if (doc.errors.length) return { error: "environment.yaml can't be read; repair it first" };
  const path = ["attributes", attr, "values"], root = doc.getIn(path, true);
  const add = (c: unknown): boolean => { if (isSeq(c)) { c.add(doc.createNode(name)); return true; } if (isMap(c)) { c.add(doc.createPair(name, [])); return true; } return false; };
  if (under === undefined) { if (!add(root)) doc.setIn(path, doc.createNode([name])); }
  else {
    const at = findValue(root, under);
    if (!at) return { error: `${attr} has no value ${under}` };
    if (isMap(at.parent)) { const p = at.parent.items[at.index] as any; if (!add(p.value)) p.value = doc.createNode([name]); }
    else at.parent.items[at.index] = doc.createNode({ [under]: [name] });
  }
  return { ms: write(vault, doc), notes: 0 };
}

/** Take a value out. What is listed under it moves up in its place; notes that use it keep it, as an unknown value. */
export function removeValue(vault: Vault, attr: string, name: string): VocabularyEdit {
  const doc = docOf(vault), at = findValue(doc.getIn(["attributes", attr, "values"], true), name);
  if (doc.errors.length || !at) return { error: `${attr} has no value ${name}` };
  const it = at.parent.items[at.index] as any, under = isMap(at.parent) ? it.value : undefined, kids: unknown[] = isSeq(under) || isMap(under) ? under.items : [];
  if (isMap(at.parent)) at.parent.items.splice(at.index, 1, ...((isMap(under) ? kids : kids.map((k) => (isMap(k) ? (k.items as any[])[0] : doc.createPair(isScalar(k) ? k.value : k, [])))) as any[]));
  else at.parent.items.splice(at.index, 1);
  const order = doc.getIn(["attributes", attr, "order"]);
  if (isSeq(order)) order.items = order.items.filter((x) => !(isScalar(x) && String(x.value) === name));
  return { ms: write(vault, doc), notes: 0 };
}

/** Change what an attribute is, or add one. Undefined takes a setting away. */
export function setAttribute(vault: Vault, name: string, set: Partial<Record<"type" | "unit" | "secret" | "multi" | "range" | "sources" | "inherit", unknown>>): VocabularyEdit {
  const isNew = !vault.environment.attributes.has(name), bad = isNew ? nameError(name) : undefined, doc = docOf(vault);
  if (bad) return { error: bad };
  if (doc.errors.length) return { error: "environment.yaml can't be read; repair it first" };
  if (!isMap(doc.getIn(["attributes", name]))) { const was = doc.getIn(["attributes", name]); doc.setIn(["attributes", name], doc.createNode({ type: "enum", ...(was && typeof was === "object" ? was : {}), ...(isNew && (set.type ?? "enum") === "enum" ? { values: [] } : {}) })); }
  for (const [k, v] of Object.entries(set)) if (v === undefined || v === false) doc.deleteIn(["attributes", name, k]); else doc.setIn(["attributes", name, k], doc.createNode(v));
  return { ms: write(vault, doc), notes: 0 };
}

/** Change one rule's setting, or drop the rule. */
export function setRule(vault: Vault, at: number, set: { when?: string; name?: string; override?: boolean } | null): VocabularyEdit {
  const doc = docOf(vault), rules = doc.get("rules");
  if (doc.errors.length || !isSeq(rules) || !rules.items[at]) return { error: "The rules changed meanwhile" };
  if (set === null) { rules.items.splice(at, 1); if (!rules.items.length) doc.delete("rules"); }
  else { const r = rules.items[at] as YAMLMap; for (const [k, v] of Object.entries(set)) if (v === undefined || v === false) r.delete(k); else r.set(k, v); }
  return { ms: write(vault, doc), notes: 0 };
}

export interface RulePreset { id: "climate" | "biome"; title: string; about: string; rules: Record<string, unknown>[] }
/** Rules to start from. Their values are those of the starting vocabulary; a world without one of them doesn't get that preset. */
export const RULE_PRESETS: readonly RulePreset[] = [
  { id: "climate", title: "Climate from latitude", about: "Bands from the equator to the poles, and highland above 2,500 m where the elevation is known. Needs the space's equator and pole-distance.", rules: [
    { name: "high mountains", when: "elevation >= 2500", set: { climate: "highland" } },
    { name: "polar", when: "abs(latitude) >= 65", set: { climate: "polar" } },
    { name: "subpolar", when: "abs(latitude) >= 50", set: { climate: "continental" } },
    { name: "middle latitudes", when: "abs(latitude) >= 32", set: { climate: "temperate" } },
    { name: "desert belt", when: "abs(latitude) >= 20", set: { climate: "arid" } },
    { name: "tropics", when: "abs(latitude) < 20", set: { climate: "tropical" } },
  ] },
  { id: "biome", title: "Biome from rainfall and climate", about: "A lookup table after Whittaker, on land. Needs a rainfall field or zones that give rainfall.", rules: [
    { name: "biome by rain and climate", when: "land", table: { x: "rainfall", y: "climate", breaks: [250, 750, 1500, 2500], cells: {
      tropical: ["hot-desert", "savanna", "savanna", "jungle", "tropical-jungle"], arid: ["hot-desert", "steppe-grass", "savanna", "forest", "jungle"],
      temperate: ["cold-desert", "prairie", "broadleaf", "mixed", "temperate-forest"], continental: ["cold-desert", "steppe-grass", "taiga", "taiga", "mixed"],
      polar: ["cold-desert", "alpine", "taiga", "taiga", "taiga"], highland: ["alpine", "alpine", "taiga", "cloud-forest", "cloud-forest"],
    }, set: "biome" } },
  ] },
];

/** Add a preset's rules after the ones there are. Attributes and values it needs have to be in the vocabulary. */
export function addRules(vault: Vault, p: RulePreset): VocabularyEdit {
  const doc = docOf(vault);
  if (doc.errors.length) return { error: "environment.yaml can't be read; repair it first" };
  const have = new Set(vault.environment.rules.map((r) => r.name)), fresh = p.rules.filter((r) => !have.has(String(r.name)));
  if (!fresh.length) return { error: "These rules are there already" };
  if (!isSeq(doc.get("rules"))) doc.set("rules", doc.createNode([]));
  const seq = doc.get("rules") as any;
  for (const r of fresh) {
    const node = doc.createNode(r) as YAMLMap;
    for (const q of [["table", "breaks"], ["set"]]) { const x = node.getIn(q, true); if (isMap(x) || isSeq(x)) (x as any).flow = true; }
    const cells = node.getIn(["table", "cells"], true);
    if (isMap(cells)) for (const c of cells.items) if (isSeq(c.value)) (c.value as any).flow = true;
    seq.add(node);
  }
  seq.flow = false;
  // a rule for an attribute this world doesn't have would only be an error in its file
  const next = parseEnvironment(doc.toString({ lineWidth: 0 })), names = new Set(fresh.map((r) => r.name));
  const missing = new Set<string>();
  for (const r of next.rules) if (names.has(r.name)) for (const a of [...Object.keys(r.set ?? {}), ...(r.table ? [r.table.x, r.table.y, r.table.set] : [])]) if (a && !next.attributes.has(a)) missing.add(a);
  if (p.id === "climate" && !next.attributes.has("elevation")) seq.items = seq.items.filter((r: YAMLMap) => r.get("name") !== "high mountains");
  if (missing.size) return { error: `The vocabulary has no ${[...missing].join(" or ")}` };
  return { ms: write(vault, doc), notes: 0 };
}

/** How many of the grid's points each rule gives a value to, or would. */
export function ruleCounts(vault: Vault, cells: Iterable<{ attrs: ReadonlyMap<string, { source: { kind: string; at?: number } }> } | undefined>): number[] {
  const out = compiledRules(vault).map(() => 0), index = new Map(compiledRules(vault).map((r, i) => [r.def.at, i]));
  for (const l of cells) if (l) { const hit = new Set<number>(); for (const v of l.attrs.values()) if (v.source.kind === "rule") hit.add(index.get(v.source.at!)!); for (const i of hit) out[i]++; }
  return out;
}
