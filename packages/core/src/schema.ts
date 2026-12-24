/**
 * Type schemas: `_worldbuilder/types/<type>.yaml`. Optional and advisory: a note with an unknown
 * type, or with properties a schema doesn't list, keeps working and keeps all its data.
 */
import { parse as parseYaml, parseDocument, isMap, isScalar } from "yaml";
import type { NoteRecord } from "./types.ts";
import { WB_FOLDER } from "./world.ts";
import { writeExpectedFields } from "./workbench/expected.ts";

export const TYPES_FOLDER = `${WB_FOLDER}/types`;

export const FIELD_TYPES = ["text", "number", "bool", "date", "enum", "link", "links", "coords", "shape", "image", "where"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export interface FieldDef {
  name: string;
  type: FieldType;
  /** What the app calls it (`Founded` for `founded-by`...); without it, the name as words. */
  label?: string;
  /** What it is for, in a few words: shown when a field is added and in tooltips. */
  description?: string;
  values?: string[];          // enum
  target?: string[];          // link(s): allowed note types (and their subtypes)
  relation?: string;          // label for link lines and backlinks ("ruled by")
  /** The relation kind (RELATIONS.md §3.3) these links are: `parent`, `ally`... */
  kind?: string;
  /** The links point the other way: `parents` on a child is the `parent` kind from each parent to the child. */
  inverse?: boolean;
  /** This field is what people believe instead of that one (`claimed-parents` → `parents`), which is then GM-only (RELATIONS.md §10.2). */
  claims?: string;
  symmetric?: boolean;
  secret?: boolean;
  temporal?: "step" | "linear";
  /** Link line style on the map. */
  line?: { color?: string; dash?: boolean };
  /** The vocabulary attribute this field feeds, when its name differs (GEOGRAPHY.md §3.2). */
  attribute?: string;
  /** Points inside the note's shape have this attribute value. */
  provides?: boolean;
  /** Several values (a `where` field: a list of clauses). */
  multiple?: boolean;
  /** Enum values from the vocabulary: an attribute's taxonomy, `abundance`, or the calendar's `seasons`. */
  valuesFrom?: string;
}

export interface TypeSchema {
  type: string;               // file name without .yaml
  path?: string;
  name: string;
  extends?: string;
  icon?: string;
  color?: string;
  template?: string;
  fields: FieldDef[];
  marker: { icon?: string; size?: number | string; minZoom?: number; maxZoom?: number };
  label: { showAtZoom?: number };
  /** What fc-date and fc-end mean for this type ("Founded", "Destroyed"). */
  dates?: { start?: string; end?: string };
  /** How history notes of this type are drawn (design §9.5). */
  renderer?: Renderer;
  /** How long a history marker stays (fading) after it ends: "1y", "30d". */
  linger?: string;
  /** How the note's area shape is drawn: `map.area` (`hidden` areas show only when selected). */
  area?: { opacity?: number; hidden?: boolean };
  /** Which inspector section lists notes of this type that are found at a point, and how they're grouped. */
  locality?: { section?: string; groupBy?: string };
  /** How the map editor paints this type (`map.edit`, MAP-EDITOR.md §6.4). */
  edit?: EditSpec;
  /** Which calculators apply to notes of this type, and how (POPULATION.md §12.2): `calc.population.kind`. */
  calc?: Record<string, string>;
  /** Where notes with no place of their own go on a map: steps tried in order (RELATIONS.md §7.2). */
  anchor?: string[];
  /**
   * What a finished note of this type has (WORKBENCH.md §4.1). `fields`: properties, each with the others that
   * will do instead. `words`: how much prose at least (0: its length doesn't matter). `ask`: a question per property.
   */
  expected?: { fields?: string[][]; words?: number; ask?: Record<string, string> };
  errors: string[];
}

/**
 * `map.edit`: the feature layer a type paints into, and its rules.
 * `exclusive`: features in the layer don't overlap (`siblings`: only those with the same `part-of`).
 * `clipTo`: the default brush mask. `quick`: fields shown in the editor's selection card.
 */
export interface EditSpec { layer?: string; exclusive?: boolean | "siblings"; clipTo?: ClipTo; quick?: string[] }
export const CLIP_TO = ["none", "land", "water", "parent"] as const;
export type ClipTo = (typeof CLIP_TO)[number];

/** A type's editing rules with the defaults filled in: no `map.edit` is an overlap layer named after the type. */
export interface EditRule { layer: string; exclusive: boolean | "siblings"; clipTo: ClipTo; quick: string[] }

export const RENDERERS = ["pin", "band", "change", "path", "appear"] as const;
export type Renderer = (typeof RENDERERS)[number];

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strList = (v: unknown) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter((x) => typeof x === "string" || typeof x === "number").map(String);

export function parseSchema(type: string, text: string, path?: string): TypeSchema {
  const s: TypeSchema = { type, path, name: type, fields: [], marker: {}, label: {}, errors: [] };
  let raw: any;
  try { raw = parseYaml(text); } catch (e) { s.errors.push("can't be read: " + (e instanceof Error ? e.message : String(e))); return s; }
  if (!raw || typeof raw !== "object") return s;
  s.name = str(raw.name) ?? type;
  s.extends = str(raw.extends);
  s.icon = str(raw.icon);
  s.color = str(raw.color);
  s.template = str(raw.template)?.replace(/^\[\[|\]\]$/g, "");
  if (raw.fields && typeof raw.fields === "object") {
    for (const [name, f] of Object.entries<any>(raw.fields)) {
      const ft = typeof f === "string" ? f : f?.type;
      const type: FieldType = (FIELD_TYPES as readonly string[]).includes(ft) ? ft : "text";
      if (ft !== undefined && type !== ft) s.errors.push(`field ${name}: unknown type "${ft}"`);
      const d: FieldDef = { name, type };
      if (f && typeof f === "object") {
        if (f.values !== undefined) d.values = strList(f.values);
        if (f.target !== undefined) d.target = strList(f.target);
        d.label = str(f.label);
        d.description = str(f.description);
        d.relation = str(f.relation);
        d.kind = str(f.kind);
        if (f.inverse === true) d.inverse = true;
        d.claims = str(f.claims);
        if (f.symmetric === true) d.symmetric = true;
        if (f.secret === true) d.secret = true;
        if (f.temporal === "step" || f.temporal === "linear") d.temporal = f.temporal;
        if (f.line && typeof f.line === "object") d.line = { color: str(f.line.color), dash: f.line.dash === true };
        d.attribute = str(f.attribute);
        if (f.provides === true) d.provides = true;
        if (f.multiple === true) d.multiple = true;
        d.valuesFrom = str(f["values-from"]);
      }
      s.fields.push(d);
    }
  }
  const m = raw.map?.marker;
  if (m && typeof m === "object") {
    s.marker = { icon: str(m.icon), size: num(m.size) ?? str(m.size), minZoom: num(m["min-zoom"]), maxZoom: num(m["max-zoom"]) };
  }
  const l = raw.map?.label;
  if (l && typeof l === "object") s.label = { showAtZoom: num(l["show-at-zoom"]) };
  if (raw.dates && typeof raw.dates === "object") s.dates = { start: str(raw.dates.start), end: str(raw.dates.end) };
  const r = str(raw.map?.renderer);
  if (r) { if ((RENDERERS as readonly string[]).includes(r)) s.renderer = r as Renderer; else s.errors.push(`unknown renderer "${r}" (use ${RENDERERS.join(", ")})`); }
  const lg = raw.map?.linger;
  if (typeof lg === "string" || typeof lg === "number") s.linger = String(lg);
  const ar = raw.map?.area;
  if (ar && typeof ar === "object") s.area = { opacity: num(ar.opacity), hidden: ar.hidden === true ? true : ar.hidden === false ? false : undefined };
  const lc = raw.locality;
  if (lc && typeof lc === "object") s.locality = { section: str(lc.section), groupBy: str(lc["group-by"]) };
  if (raw.calc && typeof raw.calc === "object") {
    s.calc = {};
    for (const [name, c] of Object.entries<any>(raw.calc)) s.calc[name] = str(c?.kind) ?? str(c) ?? "settlement";
  }
  if (raw.anchor !== undefined) {
    const steps = strList(raw.anchor).map((x) => x.trim()).filter(Boolean);
    if (steps.length) s.anchor = steps; else s.errors.push("anchor should be a list of properties (coords, home, seat)");
  }
  const ex = raw.expected;
  if (ex && typeof ex === "object" && !Array.isArray(ex)) {
    if (ex.words !== undefined && !(typeof ex.words === "number" && ex.words >= 0)) s.errors.push("expected.words should be a number of words, or 0");
    else if (ex.words !== undefined) s.expected = { words: ex.words };
    if (ex.fields !== undefined && ex.fields !== null) {
      const fs = Array.isArray(ex.fields) ? ex.fields : [ex.fields];
      if (!fs.every((x: unknown) => typeof x === "string")) s.errors.push("expected.fields should be a list of properties, like [ ruler, capital ]");
      const seen = new Set<string>();
      s.expected = { ...s.expected, fields: strList(fs).map((x) => [...new Set(x.split("|").map((y) => y.trim()).filter(Boolean))]).filter((x) => x.length && !seen.has(x.join("|")) && seen.add(x.join("|"))) };
    }
    if (ex.ask && typeof ex.ask === "object" && !Array.isArray(ex.ask)) {
      s.expected = { ...s.expected, ask: Object.fromEntries(Object.entries(ex.ask).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1].trim())) };
    } else if (ex.ask !== undefined && ex.ask !== null) s.errors.push("expected.ask should have a question per property, like ruler: \"Who rules {title}?\"");
  } else if (ex !== undefined && ex !== null) s.errors.push("expected should have settings under it, like words: 50");
  const ed = raw.map?.edit;
  if (ed && typeof ed === "object") {
    const e: EditSpec = { layer: str(ed.layer) };
    if (ed.exclusive === true || ed.exclusive === false || ed.exclusive === "siblings") e.exclusive = ed.exclusive;
    else if (ed.exclusive !== undefined) s.errors.push(`map.edit.exclusive should be true, false or siblings`);
    const ct = str(ed["clip-to"]);
    if (ct) { if ((CLIP_TO as readonly string[]).includes(ct)) e.clipTo = ct as ClipTo; else s.errors.push(`map.edit.clip-to "${ct}" (use ${CLIP_TO.join(", ")})`); }
    if (ed.quick !== undefined) e.quick = strList(ed.quick);
    s.edit = e;
  }
  return s;
}

/** A schema with everything it inherits through `extends` folded in. */
export interface ResolvedSchema extends TypeSchema { chain: string[] }

export class SchemaSet {
  readonly byType = new Map<string, TypeSchema>();
  private cache = new Map<string, ResolvedSchema | null>();

  constructor(schemas: TypeSchema[] = []) { for (const s of schemas) this.byType.set(s.type, s); }

  has(type: string) { return this.byType.has(type); }
  types() { return [...this.byType.keys()].sort(); }

  /** Inherited fields first, own fields override by name; scalar settings from the nearest schema. */
  resolve(type: string): ResolvedSchema | null {
    if (this.cache.has(type)) return this.cache.get(type)!;
    const own = this.byType.get(type);
    if (!own) { this.cache.set(type, null); return null; }
    const chain: TypeSchema[] = [];
    const seen = new Set<string>();
    for (let s: TypeSchema | undefined = own; s && !seen.has(s.type); s = s.extends ? this.byType.get(s.extends) : undefined) { seen.add(s.type); chain.push(s); }
    const r: ResolvedSchema = { ...own, fields: [], marker: {}, label: {}, chain: chain.map((s) => s.type), errors: [...own.errors] };
    const fields = new Map<string, FieldDef>();
    for (const s of [...chain].reverse()) {
      for (const f of s.fields) fields.set(f.name, f);
      r.icon = s.icon ?? r.icon; r.color = s.color ?? r.color; r.template = s.template ?? r.template;
      r.marker = { ...r.marker, ...defined(s.marker) };
      r.label = { ...r.label, ...defined(s.label) };
      if (s.dates) r.dates = { ...r.dates, ...defined(s.dates) };
      r.renderer = s.renderer ?? r.renderer;
      r.anchor = s.anchor ?? r.anchor;
      if (s.expected) r.expected = { ...r.expected, ...defined(s.expected) };
      r.linger = s.linger ?? r.linger;
      if (s.area) r.area = { ...r.area, ...defined(s.area) };
      if (s.locality) r.locality = { ...r.locality, ...defined(s.locality) };
      if (s.edit) r.edit = { ...r.edit, ...defined(s.edit) };
      if (s.calc) r.calc = { ...r.calc, ...s.calc };
    }
    // own scalars win over inherited ones
    r.icon = own.icon ?? r.icon; r.color = own.color ?? r.color; r.template = own.template ?? r.template;
    r.fields = [...fields.values()];
    if (own.extends && !this.byType.has(own.extends)) r.errors.push(`extends "${own.extends}", which has no schema`);
    if (seen.has(own.type) && chain.length > 1 && chain.at(-1)!.extends === own.type) r.errors.push("extends itself (through a loop)");
    this.cache.set(type, r);
    return r;
  }

  /** true if `type` is `base` or extends it. */
  isA(type: string, base: string): boolean {
    if (type === base) return true;
    return this.resolve(type)?.chain.includes(base) ?? false;
  }

  field(type: string, key: string): FieldDef | undefined { return this.resolve(type)?.fields.find((f) => f.name === key); }

  /** The kind a calculator treats notes of this type as (`calc.<name>.kind`, inherited), or undefined. */
  calcOf(type: string, calc: string): string | undefined { return this.resolve(type)?.calc?.[calc]; }

  /** How the map editor paints notes of this type (inherited through `extends`). */
  editRule(type: string): EditRule {
    const e = this.resolve(type)?.edit;
    return { layer: e?.layer ?? type, exclusive: e?.exclusive ?? false, clipTo: e?.clipTo ?? "none", quick: e?.quick ?? [] };
  }
}

const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

export interface Hint { key: string; message: string }

const LINK = /^\s*!?\[\[[^\]]+\]\]\s*$/;
const linkName = (v: string) => /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() ?? v.trim();

/**
 * Advisory checks against the note's schema. Never blocks anything; shown next to the field.
 * `typeOf` resolves a link target to the type of the note it points to (undefined = no such note).
 */
export function validateNote(n: NoteRecord, schemas: SchemaSet, typeOf: (target: string) => string | undefined): Hint[] {
  const s = schemas.resolve(n.type);
  if (!s) return [];
  const hints: Hint[] = [];
  for (const f of s.fields) {
    if (!(f.name in n.data)) continue;
    const v = n.data[f.name];
    if (v === null || v === undefined || v === "") continue;
    const bad = (message: string) => hints.push({ key: f.name, message });
    const checkLink = (x: unknown) => {
      if (typeof x === "string") x = x.replace(/\]\]\s*@\s*\S.*$/, "]]");   // journey stops: "[[Varn]] @ 1040-03"
      if (typeof x === "string" && f.target?.includes("language")) x = x.replace(/\]\]\s*[^[\]]+$/, "]]");   // "[[Aldic]] 70% official": its share and role
      else if (x && typeof x === "object" && typeof (x as any).at === "string") x = (x as any).at;
      if (f.kind && typeof x === "string" && x.trim() && !LINK.test(x)) return;   // a relation with someone who has no note yet
      if (typeof x !== "string" || !LINK.test(x)) return bad(`${f.name} should be a link, like "[[Name]]"`);
      const t = typeOf(linkName(x));
      if (t === undefined) return bad(`no note called "${linkName(x)}" yet`);
      if (f.target?.length && !f.target.some((b) => schemas.isA(t, b))) bad(`${linkName(x)} is a ${t}; ${f.name} expects ${f.target.join(" or ")}`);
    };
    switch (f.type) {
      case "number": if (typeof v !== "number") bad(`${f.name} should be a number`); break;
      case "bool": if (typeof v !== "boolean") bad(`${f.name} should be true or false`); break;
      case "enum": if (f.values?.length && !(f.multiple && Array.isArray(v) ? v : [v]).every((x) => f.values!.includes(String(x)))) bad(`${f.name} should be one of: ${f.values.join(", ")}`); break;
      case "link": checkLink(v); break;
      case "links": (Array.isArray(v) ? v : [v]).forEach(checkLink); break;
      case "coords": if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number")) bad(`${f.name} should be two numbers, like [120, 340]`); break;
      case "date":
        if (typeof v === "number") bad(`write the year as text ("${String(v).padStart(4, "0")}"), or Calendarium reads it as a repeating date`);
        else if (typeof v !== "string") bad(`${f.name} should be a date, like 1040-06-01`);
        break;
      case "text": if (typeof v === "object") bad(`${f.name} should be text`); break;
      case "where": break;   // checked against the vocabulary by Vault.whereHints
    }
  }
  return hints;
}

// ---------- writing schemas (schema editor) ----------

export interface SchemaDraft {
  name: string;
  extends?: string;
  icon?: string;
  color?: string;
  template?: string;
  fields: FieldDef[];
  marker: TypeSchema["marker"];
  label: TypeSchema["label"];
  dates?: TypeSchema["dates"];
  renderer?: Renderer;
  linger?: string;
  /** `map.edit`; undefined leaves the file's section as it is. */
  edit?: EditSpec;
  /** `expected.fields`; undefined leaves the file's list as it is, null removes it. */
  expectedFields?: string[][] | null;
}

/**
 * Write a schema back to YAML, editing the existing document in place so comments and
 * keys the editor doesn't know about survive.
 */
export function writeSchemaText(prev: string | null, d: SchemaDraft): string {
  const doc = parseDocument(prev ?? "");
  if (!isMap(doc.contents)) doc.contents = doc.createNode({}) as any;
  const set = (path: (string | number)[], v: unknown) => {
    if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) { if (doc.hasIn(path)) doc.deleteIn(path); }
    else doc.setIn(path, v);
  };
  set(["name"], d.name);
  set(["extends"], d.extends);
  set(["icon"], d.icon);
  set(["color"], d.color);
  set(["template"], d.template);
  // fields: keep existing nodes (and their comments) for fields that stay
  const keep = new Set(d.fields.map((f) => f.name));
  const fieldsNode = doc.getIn(["fields"]);
  if (isMap(fieldsNode)) {
    for (const it of [...fieldsNode.items]) {
      const k = isScalar(it.key) ? String(it.key.value) : String(it.key);
      if (!keep.has(k)) fieldsNode.delete(it.key as any);
    }
  }
  for (const f of d.fields) {
    const base = ["fields", f.name];
    if (!isMap(doc.getIn(base))) doc.setIn(base, doc.createNode({}));
    set([...base, "type"], f.type);
    set([...base, "label"], f.label);
    set([...base, "description"], f.description);
    set([...base, "values"], f.type === "enum" ? f.values : undefined);
    set([...base, "target"], f.type === "link" || f.type === "links" ? f.target : undefined);
    set([...base, "relation"], f.type === "link" || f.type === "links" ? f.relation : undefined);
    set([...base, "kind"], f.type === "link" || f.type === "links" ? f.kind : undefined);
    set([...base, "inverse"], (f.type === "link" || f.type === "links") && f.inverse ? true : undefined);
    set([...base, "claims"], f.type === "link" || f.type === "links" ? f.claims : undefined);
    set([...base, "symmetric"], f.symmetric || undefined);
    set([...base, "secret"], f.secret || undefined);
    set([...base, "temporal"], f.temporal);
    set([...base, "attribute"], f.attribute);
    set([...base, "provides"], f.provides || undefined);
    set([...base, "multiple"], (f.type === "where" || f.type === "enum") && f.multiple ? true : undefined);
    set([...base, "values-from"], f.type === "enum" ? f.valuesFrom : undefined);
    const fn = doc.getIn(base);
    if (isMap(fn)) fn.flow = true;   // one line per field reads best
  }
  if (d.expectedFields !== undefined) writeExpectedFields(doc, d.expectedFields);
  if (!d.fields.length && doc.hasIn(["fields"])) doc.deleteIn(["fields"]);
  set(["map", "marker", "icon"], d.marker.icon);
  set(["map", "marker", "size"], d.marker.size);
  set(["map", "marker", "min-zoom"], d.marker.minZoom);
  set(["map", "marker", "max-zoom"], d.marker.maxZoom);
  set(["map", "label", "show-at-zoom"], d.label.showAtZoom);
  set(["map", "renderer"], d.renderer);
  set(["map", "linger"], d.linger);
  if (d.edit !== undefined) {
    set(["map", "edit", "layer"], d.edit.layer);
    set(["map", "edit", "exclusive"], d.edit.exclusive);
    set(["map", "edit", "clip-to"], d.edit.clipTo === "none" ? undefined : d.edit.clipTo);
    set(["map", "edit", "quick"], d.edit.quick);
    const en = doc.getIn(["map", "edit"]);
    if (isMap(en)) { if (!en.items.length) doc.deleteIn(["map", "edit"]); else en.flow = true; }
  }
  if (d.dates !== undefined) {
    set(["dates", "start"], d.dates?.start);
    set(["dates", "end"], d.dates?.end);
    const dn = doc.getIn(["dates"]);
    if (isMap(dn)) { if (!dn.items.length) doc.deleteIn(["dates"]); else dn.flow = true; }
  }
  for (const p of [["map", "marker"], ["map", "label"], ["map", "edit"], ["map"]]) {
    const n = doc.getIn(p);
    if (isMap(n) && !n.items.length) doc.deleteIn(p);
  }
  return doc.toString({ lineWidth: 0 });
}

/** A type file without its `expected` section, for players. One that can't be read is left empty: it does nothing anyway. */
export function withoutExpected(text: string): string {
  if (!/expected/.test(text)) return text;
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) return "";
  if (!doc.hasIn(["expected"])) return text;
  doc.deleteIn(["expected"]);
  return doc.toString({ lineWidth: 0 });
}

// ---------- starter pack ----------

/** Schemas a new world starts with (design §4.6). Written only where no schema exists yet. */
export const STARTER_SCHEMAS: Record<string, string> = {
  place: `name: Place
icon: pin
color: "#8d99ae"
fields:
  region: { type: link, target: [ region ], relation: "located in", temporal: step }
  shape: { type: shape, temporal: step }
  languages: { type: links, target: [ language ], relation: "speaks", temporal: step }
  # what others call it: "[[Thessan]] Stanfra"
  names: { type: links, target: [ language ], relation: "named in", temporal: step }
  # the language its name was made in, the words it was made from, and what they mean
  name-lang: { type: link, target: [ language ], relation: "named in" }
  name-words: { type: text }
  name-meaning: { type: text }
`,
  zone: `name: Zone
extends: place
icon: tree
color: "#7a9e7e"
fields:
  zone-priority: { type: number }
  buffer: { type: number }
map:
  area: { opacity: 0.12 }
`,
  biome: `name: Biome
extends: zone
icon: tree
color: "#4c9a5d"
dates: { start: Began, end: Ended }
fields:
  biome: { type: enum, attribute: biome, provides: true }
  terrain: { type: enum, attribute: terrain, provides: true }
  climate: { type: enum, attribute: climate, provides: true }
map:
  area: { opacity: 0.2 }
  edit: { layer: environment, exclusive: true, clip-to: land, quick: [ biome, climate ] }
`,
  geology: `name: Geology
extends: zone
icon: mountain
color: "#8a7f72"
fields:
  geology: { type: enum, attribute: geology, provides: true }
map:
  edit: { layer: geology, exclusive: true, clip-to: land, quick: [ geology ] }
`,
  "climate-zone": `name: Climate zone
extends: zone
icon: star
color: "#5fa8d3"
fields:
  climate: { type: enum, attribute: climate, provides: true }
map:
  area: { hidden: true }
  edit: { layer: climate, exclusive: true, quick: [ climate ] }
`,
  field: `name: Field
icon: mountain
color: "#7d8597"
fields:
  # the attribute it gives everywhere on the map: elevation, rainfall…
  field: { type: text }
  # a grayscale picture (range says what black and white stand for), or a field painted in the app
  data: { type: text, temporal: step }
`,
  "encounter-table": `name: Encounter table
icon: skull
color: "#8b3a3a"
fields:
  applies: { type: where }
  die: { type: text }
  wildlife: { type: bool }
`,
  landmass: `name: Landmass
extends: zone
icon: mountain
color: "#b08d57"
fields:
  island: { type: bool }
map:
  area: { hidden: true }
  edit: { layer: land and water, exclusive: true }
`,
  island: `name: Island
extends: landmass
icon: anchor
color: "#c9a66b"
fields:
  part-of: { type: link, target: [ region ], relation: "part of" }
`,
  "water-body": `name: Water body
extends: zone
icon: wave
color: "#3f88c5"
fields:
  water-kind: { type: enum, values: [ sea, lake, river, marsh ] }
map:
  area: { hidden: true }
  edit: { layer: land and water, exclusive: true, quick: [ water-kind ] }
`,
  river: `name: River
extends: place
icon: wave
color: "#4ea8de"
`,
  route: `name: Route
extends: place
icon: boot
color: "#c9a227"
fields:
  from: { type: link, target: [ place ], relation: "starts at" }
  to: { type: link, target: [ place ], relation: "ends at" }
`,
  region: `name: Region
extends: place
icon: flag
color: "#66a182"
fields:
  ruler: { type: link, target: [ character, faction ], relation: "ruled by" }
expected: { fields: [ ruler ] }
map:
  marker: { size: 9 }
  edit: { layer: political, exclusive: siblings, clip-to: parent, quick: [ ruler ] }
`,
  city: `name: City
extends: place
icon: city
color: "#edae49"
template: "Templates/City.md"
dates: { start: Founded, end: Destroyed }
fields:
  population: { type: number, temporal: linear }
  ruler: { type: link, target: [ character, faction ], relation: "ruled by", temporal: step }
  allies: { type: links, target: [ city, faction ], relation: "allied with", kind: ally, symmetric: true }
  size: { type: enum, values: [ hamlet, village, town, city, metropolis ] }
  secret-agenda: { type: text, secret: true }
expected: { fields: [ region, ruler, population ] }
map:
  marker: { size: "by population" }
`,
  landmark: `name: Landmark
extends: place
icon: tower
color: "#00798c"
`,
  portal: `name: Portal
extends: place
icon: gate
color: "#7b2cbf"
dates: { start: Opened, end: Closed }
fields:
  kind: { type: enum, values: [ rift, gate, circle, crossing, flux ] }
  leads-to: { type: links, target: [ plane, place ], relation: "leads to", temporal: step }
  exit: { type: coords, temporal: step }
  one-way: { type: bool }
  opens: { type: text, temporal: step }
  needs: { type: text, temporal: step }
  bleed-radius: { type: number, temporal: step }
  bleed-strength: { type: number, temporal: step }
  trade: { type: bool }
expected: { fields: [ leads-to ] }
`,
  plane: `name: Plane
icon: gate
color: "#7b2cbf"
fields:
  kind: { type: enum, values: [ material, inner, transitive, outer, bubble, minor ] }
  attuned_god: { type: link, target: [ character ], kind: attuned }
  echoes: { type: link, target: [ plane ], kind: echoes }
  encompasses: { type: links, target: [ plane ], kind: encompasses }
  inside: { type: link, target: [ plane ], kind: inside }
  touches: { type: links, target: [ plane ], kind: touches }
  bleeds-as: { type: text }
expected: { fields: [ kind ] }
`,
  character: `name: Character
icon: person
color: "#3d8bd9"
dates: { start: Born, end: Died }
fields:
  faction: { type: link, target: [ faction ], relation: "member of", kind: member, temporal: step }
  home: { type: link, target: [ place ], relation: "lives in" }
  parents: { type: links, target: [ character ], relation: "child of", kind: parent, inverse: true }
  claimed-parents: { type: links, target: [ character ], kind: parent, inverse: true, claims: parents }
  spouse: { type: links, target: [ character ], relation: "married to", kind: spouse, temporal: step }
  lovers: { type: links, target: [ character ], relation: "lover of", kind: lover, secret: true, temporal: step }
  sex: { type: enum, values: [ male, female ] }
  birth-order: { type: number }
  # what they speak, each with how well after it: "[[Aldic]] native", "[[Old Aldic]] reading"
  languages: { type: links, target: [ language ], relation: "speaks", temporal: step }
expected: { fields: [ home, faction ] }
anchor: [ coords, at, home, <-ruler, faction ]
`,
  faction: `name: Faction
icon: banner
color: "#b56576"
dates: { start: Founded, end: Dissolved }
fields:
  leader: { type: link, target: [ character ], relation: "led by", kind: leads, inverse: true, temporal: step }
  enemies: { type: links, target: [ faction ], relation: "at war with", kind: enemy, symmetric: true, line: { color: "#e63946", dash: true }, temporal: step }
  allies: { type: links, target: [ faction ], relation: "allied with", kind: ally, temporal: step }
  rivals: { type: links, target: [ faction ], relation: "rival of", kind: rival, temporal: step }
  liege: { type: link, target: [ faction ], relation: "vassal of", kind: vassal, temporal: step }
  seat: { type: link, target: [ place ], relation: "seated at", temporal: step }
  succession: { type: enum, values: [ male-preference, absolute, agnatic, seniority, elective ] }
  languages: { type: links, target: [ language ], relation: "speaks", temporal: step }
  official-language: { type: link, target: [ language ], relation: "does its business in", temporal: step }
expected: { fields: [ leader, seat ] }
anchor: [ coords, seat, leader, <-ruler ]
`,
  language: `name: Language
icon: scroll
color: "#3d6fb6"
dates: { start: First spoken, end: Last spoken }
fields:
  native-name: { type: text }
  descends-from: { type: links, target: [ language ], relation: "descends from", temporal: step }
  dialect-of: { type: link, target: [ language ], relation: "dialect of" }
  mixed-from: { type: links, target: [ language ], relation: "mixed from" }
  borrows-from: { type: links, target: [ language ], relation: "borrows from", temporal: step }
  substrate: { type: links, target: [ language ], relation: "keeps traces of" }
  # how well its speakers follow another language: "[[Aldic]] 80%"
  understands: { type: links, target: [ language ], relation: "understands", temporal: step }
  family: { type: link, target: [ language, language-group ], relation: "in the family" }
  groups: { type: links, target: [ language-group ], relation: "in the group" }
  status: { type: enum, values: [ living, endangered, dead, extinct, revived, liturgical, constructed ], temporal: step }
  speakers: { type: number, temporal: linear }
  # where-queries, each with a share and a role in front: [majority native], [70%], [trade]
  spoken-in: { type: where, multiple: true, temporal: step }
  not-spoken-in: { type: where, multiple: true, temporal: step }
  official-in: { type: links, target: [ place, faction ], relation: "official in", temporal: step }
  scripts: { type: links, target: [ script ], relation: "written in", temporal: step }
  # its sounds, spelling and names: made by the language editor
  lang-data: { type: text }
  shape: { type: shape, temporal: step }
  # where its line starts on the map, when that isn't the middle of where it is spoken
  homeland: { type: link, target: [ place ], relation: "began in" }
  color: { type: text }
map:
  area: { hidden: true }
`,
  "language-group": `name: Language group
icon: scroll
color: "#6a4c93"
fields:
  kind: { type: enum, values: [ genetic, areal, political, custom ] }
  root: { type: link, target: [ language ], relation: "starts from" }
  members: { type: links, target: [ language ], relation: "has member" }
  color: { type: text }
`,
  word: `name: Word
icon: scroll
color: "#7a8b5a"
fields:
  lang: { type: link, target: [ language ], relation: "a word of" }
  # the word in the language's lexicon: made by the language editor
  entry: { type: text }
  gloss: { type: text }
`,
  text: `name: Text
icon: scroll
color: "#9a7b4f"
dates: { start: Written }
fields:
  # its sentences are in gloss blocks
  lang: { type: link, target: [ language ], relation: "written in" }
  author: { type: link, target: [ character ], relation: "written by" }
  script: { type: link, target: [ script ], relation: "in the script" }
  # the session in which players got it translated; until then they see only what they can read
  translated-in: { type: link, target: [ session ] }
`,
  script: `name: Script
icon: scroll
color: "#8a6d3b"
fields:
  kind: { type: enum, values: [ alphabet, abjad, abugida, syllabary, logography, mixed ] }
  direction: { type: enum, values: [ ltr, rtl, ttb, boustrophedon ] }
  # its letters: drawn in the language editor, under Writing
  glyphs: { type: text }
`,
  relationship: `name: Relationship
icon: link
color: "#6d597a"
dates: { start: Began, end: Ended }
fields:
  kind: { type: text }
  between: { type: links, relation: "between" }
  valence: { type: number }
  valence-a: { type: number }
  valence-b: { type: number }
  perspective: { type: links, relation: "held by" }
`,
  union: `name: Union
extends: relationship
icon: rings
color: "#e07a9b"
dates: { start: Married, end: Ended }
fields:
  kind: { type: enum, values: [ marriage, betrothal, affair ] }
  partners: { type: links, target: [ character ], relation: "partner" }
  children: { type: links, target: [ character ], relation: "child" }
`,
  board: `name: Board
icon: link
color: "#5c677d"
fields:
  scope: { type: text }
  layout: { type: enum, values: [ auto, family, network, layered, circle, radial ] }
  map: { type: link, target: [ map ], relation: "drawn on" }
  tint: { type: bool }
  bundle: { type: bool }
  mode: { type: enum, values: [ auto, map, matrix, timeline, free ] }
  card: { type: enum, values: [ auto, card, compact ] }
  time: { type: date }
  labels: { type: bool }
  mentions: { type: bool }
  ghosts: { type: bool }
  placeholders: { type: bool }
  isolated: { type: bool }
  valence-pull: { type: bool }
  past: { type: bool }
  axis: { type: enum, values: [ generations, time ] }
  copies: { type: bool }
  bloodline: { type: link, target: [ character ] }
  perspective: { type: text }
  claims: { type: bool }
  level: { type: enum, values: [ people, houses, realms ] }
  center: { type: link }
  hops: { type: number }
  colors: { type: enum, values: [ kind, feeling ] }
  stories: { type: bool }
`,
  alliance: `name: Alliance
extends: relationship
icon: link
color: "#2a9d8f"
`,
  rivalry: `name: Rivalry
extends: relationship
icon: swords
color: "#f4a261"
`,
  army: `name: Army
icon: shield
color: "#9d0208"
fields:
  faction: { type: link, target: [ faction ], relation: "fights for" }
  strength: { type: number }
`,
  unit: `name: Unit
icon: shield
color: "#6c757d"
fields:
  faction: { type: link, target: [ faction ], relation: "fights for" }
  army: { type: link, target: [ army ], relation: "part of" }
  commander: { type: link, target: [ character ], relation: "led by" }
  kind: { type: enum, values: [ infantry, cavalry, archers, artillery, siege, ships, hero, monster, supply ] }
  strength: { type: number }
`,
  item: `name: Item
icon: gem
color: "#c77dff"
fields:
  owner: { type: link, target: [ character, faction ], relation: "owned by" }
`,
  species: `name: Species
icon: paw
color: "#90be6d"
fields:
  kind: { type: enum, values: [ plant, animal, monster, fungus, people ] }
  found-in: { type: where, multiple: true }
  not-found-in: { type: where, multiple: true }
  abundance: { type: enum, values-from: abundance }
  seasons: { type: enum, values-from: seasons, multiple: true }
locality: { section: life, group-by: kind }
`,
  resource: `name: Resource
icon: gem
color: "#e9c46a"
fields:
  plane: { type: links, target: [ plane ], relation: "found on" }
  found-in: { type: where, multiple: true }
  not-found-in: { type: where, multiple: true }
  abundance: { type: enum, values-from: abundance }
  seasons: { type: enum, values-from: seasons, multiple: true }
locality: { section: resources }
`,
  hazard: `name: Hazard
icon: skull
color: "#e76f51"
fields:
  found-in: { type: where, multiple: true }
  not-found-in: { type: where, multiple: true }
  abundance: { type: enum, values-from: abundance }
  seasons: { type: enum, values-from: seasons, multiple: true }
locality: { section: hazards }
`,
  lore: `name: Lore
icon: scroll
color: "#bc8a5f"
`,
  map: `name: Map
icon: map
color: "#adb5bd"
fields:
  map-kind: { type: enum, values: [ world, region, city, building, battle, other ] }
  image: { type: image }
  grid: { type: enum, values: [ none, square, hex-flat, hex-pointy ] }
  grid-size: { type: number }
`,
  session: `name: Session
icon: dice
color: "#4d908e"
dates: { start: Began (in-world), end: Ended (in-world) }
template: "Templates/Session.md"
fields:
  session: { type: number }
  played-on: { type: text }
  party: { type: link, relation: "played by" }
  places: { type: links, target: [ place ], relation: "visited" }
  flashback: { type: bool }
map:
  renderer: path
`,
  event: `name: Event
icon: star
color: "#f4a261"
dates: { start: Began, end: Ended }
fields:
  at: { type: link, target: [ place ], relation: "at" }
  participants: { type: links, relation: "involved" }
  part-of: { type: link, target: [ event ], relation: "part of" }
  scenario: { type: text }
map:
  renderer: pin
  linger: 1y
`,
  "recurring-event": `name: Recurring event
extends: event
icon: star
color: "#e9c46a"
fields:
  kind: { type: enum, values: [ festival, holy day, market, planting, harvest, custom ] }
  occurs: { type: text }
  lasts: { type: number }
`,
  battle: `name: Battle
extends: event
icon: swords
color: "#e63946"
fields:
  part-of: { type: link, target: [ war ], relation: "part of" }
  outcome: { type: text }
  battle-map: { type: link, target: [ map ], relation: "battlefield" }
  sides: { type: links, target: [ faction, army ], relation: "fought" }
  victor: { type: link, target: [ faction, army ], relation: "won" }
  casualties: { type: number }
`,
  skirmish: `name: Skirmish
extends: battle
icon: swords
color: "#ef476f"
fields:
  part-of: { type: link, target: [ battle, war ], relation: "part of" }
`,
  war: `name: War
extends: event
icon: swords
color: "#9d0208"
map:
  renderer: band
`,
  journey: `name: Journey
extends: event
icon: boot
color: "#2a9d8f"
fields:
  travelers: { type: links, relation: "traveled" }
  stops: { type: links, target: [ place ], relation: "stops at" }
map:
  renderer: path
`,
  spread: `name: Spread
extends: event
icon: wave
color: "#6a4c93"
fields:
  # a language that spreads with it, and how many there speak it (60%)
  language: { type: link, target: [ language ], relation: "spreads" }
  share: { type: text }
`,
  reign: `name: Reign
extends: event
icon: crown
color: "#e9c46a"
fields:
  ruler: { type: link, target: [ character ], relation: "reign of" }
map:
  renderer: band
`,
  treaty: `name: Treaty
extends: event
icon: scroll
color: "#457b9d"
fields:
  affects: { type: links, target: [ place ], relation: "changes" }
map:
  renderer: change
`,
};

/** A type's name as its file is called: "Sea Monster" is `sea-monster`. Undefined when it can't be one. */
export function typeNameOf(text: string): string | undefined {
  const t = text.trim().toLowerCase().replace(/\s+/g, "-");
  return t && !/[\\/:*?"<>|]/.test(t) ? t : undefined;
}
