/**
 * The environment vocabulary (GEOGRAPHY.md §4.1): `_worldbuilder/environment.yaml` declares the
 * attributes a world uses (terrain, biome, climate…), their taxonomies, how overlapping zones
 * combine, and world-wide defaults. A world without the file gets the starter vocabulary in memory.
 *
 * Rules (§4.6) are read and kept, but not run yet: they come with fields in Phase 7c.
 */
import { parse as parseYaml } from "yaml";
import { WB_FOLDER } from "./world.ts";

export const ENVIRONMENT_PATH = `${WB_FOLDER}/environment.yaml`;

export type CombineRule = "most-specific" | "priority" | "all" | "max" | "min" | "mean" | "first-source";
export const COMBINE_RULES: readonly CombineRule[] = ["most-specific", "priority", "all", "max", "min", "mean", "first-source"];

export interface AttributeDef {
  name: string;
  type: "enum" | "number";
  /** Every value of an enum, each with its parent in the taxonomy (undefined at the top). */
  parents: Map<string, string | undefined>;
  /** Values in the order the file lists them (for pickers). */
  values: string[];
  /** Ordered enums can be compared (`climate >= temperate`). */
  order?: string[];
  /** A point can have several values (bedrock and deposits): every source's values are kept. */
  multi: boolean;
  /** GM-only everywhere: never in a player view or a player file. */
  secret: boolean;
  /** Nested spaces take the parent space's value at their anchor when they have none. */
  inherit: boolean;
  combine: CombineRule;
  unit?: string;
  range?: [number, number];
}

export interface Vocabulary {
  attributes: Map<string, AttributeDef>;
  combineDefault: CombineRule;
  /** "coast" means within this distance of a shoreline, in space units. */
  coastWidth: number;
  abundance: string[];
  /** World-wide fallbacks, lowest priority. */
  defaults: Record<string, string | number>;
  /** Rules as written (run from Phase 7c). */
  rules: unknown[];
  /** True when there was no environment.yaml and the starter vocabulary stands in. */
  starter: boolean;
  errors: string[];
}

export const STARTER_ENVIRONMENT = `# The environment vocabulary: the attributes zones provide and the inspector shows.
# Taxonomies are nested: every node is a valid value, and "biome is forest" matches jungle too.
attributes:
  terrain:
    type: enum
    values:
      flat: [plains, farmland, steppe]
      rough: [hills, badlands]
      mountains: [mountains, high-mountains]
      wet: [marsh, swamp, bog]
      ice: [glacier, tundra]
      sand: [desert, dunes]
  biome:
    type: enum
    values:
      forest:
        jungle: [tropical-jungle, cloud-forest]
        temperate-forest: [broadleaf, mixed]
        taiga: []
      grassland: [savanna, prairie, steppe-grass]
      desert-biome: [hot-desert, cold-desert]
      wetland: [mangrove, fen]
      alpine: []
      ocean: [reef, kelp-forest, deep-sea]
  climate:
    type: enum
    values: [tropical, arid, temperate, continental, polar, highland]
    order: [tropical, arid, temperate, continental, polar]
  geology:
    type: enum
    values:
      igneous: [basalt, granite, obsidian]
      sedimentary: [limestone, sandstone, chalk, shale]
      metamorphic: [marble, slate]
    multi: true
  elevation: { type: number, unit: m }
  rainfall: { type: number, unit: mm/yr }
  magic: { type: number, range: [0, 10], secret: true, combine: max }

combine-default: most-specific
coast-width: 5
abundance: [abundant, common, uncommon, rare, very-rare]
defaults:
  climate: temperate
`;

const asCombine = (v: unknown): CombineRule | undefined => (typeof v === "string" && (COMBINE_RULES as readonly string[]).includes(v) ? (v as CombineRule) : undefined);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Read a taxonomy (nested maps and lists of names) into value -> parent. */
function readTaxonomy(node: unknown, parent: string | undefined, out: Map<string, string | undefined>, order: string[], errors: string[], attr: string) {
  const add = (name: string) => {
    if (name === parent) return false;   // `mountains: [mountains, high-mountains]`: the group is also a value
    if (out.has(name)) { errors.push(`${attr}: "${name}" is listed twice`); return false; }
    out.set(name, parent); order.push(name); return true;
  };
  if (Array.isArray(node)) {
    for (const x of node) {
      if (typeof x === "string" || typeof x === "number") add(String(x));
      else if (x && typeof x === "object") readTaxonomy(x, parent, out, order, errors, attr);
    }
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (!add(k)) continue;
      if (v !== null && v !== undefined) readTaxonomy(v, k, out, order, errors, attr);
    }
  } else if (typeof node === "string") add(node);
}

export function parseEnvironment(text: string | null | undefined): Vocabulary {
  const starter = text === null || text === undefined;
  const v: Vocabulary = { attributes: new Map(), combineDefault: "most-specific", coastWidth: 5, abundance: [], defaults: {}, rules: [], starter, errors: [] };
  let raw: any;
  try { raw = parseYaml(starter ? STARTER_ENVIRONMENT : text) ?? {}; } catch (e) { v.errors.push("environment.yaml can't be read: " + (e instanceof Error ? e.message : String(e))); return v; }
  if (typeof raw !== "object") return v;
  v.combineDefault = asCombine(raw["combine-default"]) ?? "most-specific";
  if (raw["combine-default"] !== undefined && !asCombine(raw["combine-default"])) v.errors.push(`combine-default: "${raw["combine-default"]}" isn't one of ${COMBINE_RULES.join(", ")}`);
  if (isNum(raw["coast-width"]) && raw["coast-width"] >= 0) v.coastWidth = raw["coast-width"];
  if (Array.isArray(raw.abundance)) v.abundance = raw.abundance.filter((x: unknown) => typeof x === "string");
  if (raw.defaults && typeof raw.defaults === "object") for (const [k, d] of Object.entries(raw.defaults)) if (typeof d === "string" || isNum(d)) v.defaults[k] = d;
  if (Array.isArray(raw.rules)) v.rules = raw.rules;
  const attrs = raw.attributes && typeof raw.attributes === "object" ? raw.attributes : {};
  for (const [name, d] of Object.entries<any>(attrs)) {
    const type = d?.type === "number" ? "number" : "enum";
    if (d?.type !== undefined && d.type !== "number" && d.type !== "enum") v.errors.push(`${name}: type should be enum or number`);
    const def: AttributeDef = {
      name, type, parents: new Map(), values: [], multi: d?.multi === true, secret: d?.secret === true,
      inherit: typeof d?.inherit === "boolean" ? d.inherit : type === "enum",
      combine: asCombine(d?.combine) ?? (d?.multi === true ? "all" : type === "number" ? "max" : v.combineDefault),
      unit: typeof d?.unit === "string" ? d.unit : undefined,
    };
    if (d?.combine !== undefined && !asCombine(d.combine)) v.errors.push(`${name}: combine "${d.combine}" isn't one of ${COMBINE_RULES.join(", ")}`);
    if (Array.isArray(d?.range) && d.range.length === 2 && d.range.every(isNum)) def.range = [d.range[0], d.range[1]];
    if (type === "enum" && d?.values !== undefined) readTaxonomy(d.values, undefined, def.parents, def.values, v.errors, name);
    if (Array.isArray(d?.order)) {
      def.order = d.order.map(String);
      for (const o of def.order!) if (!def.parents.has(o)) v.errors.push(`${name}: order lists "${o}", which isn't a value`);
    }
    v.attributes.set(name, def);
  }
  for (const k of Object.keys(v.defaults)) if (!v.attributes.has(k)) v.errors.push(`defaults: "${k}" isn't an attribute`);
  return v;
}

/** Is `value` the `ancestor`, or below it in the attribute's taxonomy? */
export function isAValue(voc: Vocabulary, attr: string, value: string, ancestor: string): boolean {
  if (value === ancestor) return true;
  const def = voc.attributes.get(attr);
  if (!def) return false;
  const seen = new Set<string>();
  for (let cur = def.parents.get(value); cur !== undefined && !seen.has(cur); cur = def.parents.get(cur)) {
    if (cur === ancestor) return true;
    seen.add(cur);
  }
  return false;
}

/** How deep a value sits in its taxonomy (0 at the top, -1 if unknown). More specific values are deeper. */
export function valueDepth(voc: Vocabulary, attr: string, value: string): number {
  const def = voc.attributes.get(attr);
  if (!def || !def.parents.has(value)) return -1;
  let d = 0;
  for (let cur = def.parents.get(value); cur !== undefined && d < 50; cur = def.parents.get(cur)) d++;
  return d;
}

/** Ordered-enum comparison: negative, zero or positive; undefined if the values can't be compared. */
export function compareValues(voc: Vocabulary, attr: string, a: string, b: string): number | undefined {
  const o = voc.attributes.get(attr)?.order;
  if (!o) return undefined;
  const i = o.indexOf(a), k = o.indexOf(b);
  return i < 0 || k < 0 ? undefined : i - k;
}

/** The chain from a value up to the top of its taxonomy: ["tropical-jungle", "jungle", "forest"]. */
export function valuePath(voc: Vocabulary, attr: string, value: string): string[] {
  const def = voc.attributes.get(attr);
  const out = [value];
  if (!def) return out;
  for (let cur = def.parents.get(value); cur !== undefined && out.length < 50; cur = def.parents.get(cur)) out.push(cur);
  return out;
}

/** Is this a value the vocabulary knows? Numbers and undeclared attributes always pass. */
export function knownValue(voc: Vocabulary, attr: string, value: unknown): boolean {
  const def = voc.attributes.get(attr);
  if (!def) return true;
  if (def.type === "number") return isNum(value);
  return typeof value === "string" && (def.parents.has(value) || def.parents.size === 0);
}

/** The closest known value, for "did you mean": edit distance of at most a third of the word. */
export function suggestValue(voc: Vocabulary, attr: string, value: string): string | undefined {
  const def = voc.attributes.get(attr);
  if (!def || def.type !== "enum") return undefined;
  let best: string | undefined, bd = Infinity;
  const v = value.toLowerCase();
  for (const c of def.parents.keys()) {
    const d = editDistance(v, c.toLowerCase());
    if (d < bd) { bd = d; best = c; }
  }
  return best !== undefined && bd <= Math.max(1, Math.floor(value.length / 3)) ? best : undefined;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let k = 1; k <= b.length; k++) {
      const tmp = row[k];
      row[k] = Math.min(row[k] + 1, row[k - 1] + 1, prev + (a[i - 1] === b[k - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

/** The key prefix for ad-hoc provided attributes (`env-geology: basalt`). */
export const ENV_PREFIX = "env-";
