/**
 * The relation registry (RELATIONS.md §3.3): the kinds of relation a world knows (`parent`, `spouse`,
 * `ally`, `vassal`…) and their categories. Built-in kinds work with no setup; the world's
 * `_worldbuilder/relations.yaml` adds kinds or changes built-in ones key by key.
 */
import { parse as parseYaml } from "yaml";
import { WB_FOLDER } from "../world.ts";

export const RELATIONS_PATH = `${WB_FOLDER}/relations.yaml`;

/** How layouts treat a kind (RELATIONS.md §6): a generation step, a union node, a group, a hierarchy, a band round what it names. */
export const LAYOUT_ROLES = ["descent", "union", "cluster", "hierarchy", "band", "none"] as const;
export type LayoutRole = (typeof LAYOUT_ROLES)[number];

export interface RelationCategory { id: string; label: string; color?: string }

export interface EdgeStyle { color?: string; dash?: boolean; width?: number }

export interface RelationKind {
  id: string;
  /** Read from the first end: "parent of". */
  label: string;
  /** Read from the second end: "child of". None for symmetric kinds. */
  inverse?: string;
  symmetric: boolean;
  category: string;
  /** -3 (war) to 3 (sworn alliance). */
  valence?: number;
  layout: LayoutRole;
  style: EdgeStyle;
  /** A badge on the first end's card while the relation holds (`crown`). */
  badge?: string;
  /** For `union` kinds: the word a union note's `kind:` uses for it (marriage, affair). */
  unionKind?: string;
  /** Holds for good once both ends exist (a parent stays a parent after death). Otherwise it holds while both exist. */
  lasting: boolean;
  /** GM-only wherever it is written. */
  secret: boolean;
  /** Variants a relation of this kind can have (biological, adoptive…). */
  variants: string[];
  /** The kind it becomes between the houses of the people in it (its own id: the same kind). None: it stays between people. */
  rollUp?: string;
  /** Only computed, never written (siblings). */
  derived: boolean;
  /** Made up from a schema field with no `kind` (its key and `relation` label). */
  auto?: boolean;
}

export interface RelationRegistry {
  categories: Map<string, RelationCategory>;
  kinds: Map<string, RelationKind>;
  /** Suggestions for `reasons` on relationship notes. */
  reasons: string[];
  /** Relationship note type → the kind its notes are when they don't say (`union` → spouse). */
  noteKinds: Map<string, string>;
  /** Limits for the consistency checks (RELATIONS.md §10.8). */
  checks: RelationLimits;
  errors: string[];
}

/** Ages in years. A species (a character's `species`) can have its own. */
export interface AgeLimits { parentAge: [number, number]; motherAge: [number, number] }
export interface RelationLimits extends AgeLimits {
  /** Years after a father's death a child can still be born. */
  posthumous: number;
  species: Map<string, AgeLimits>;
  /** Whose house a child should have: checked, never written. */
  house: "none" | "father" | "mother";
}

/** The built-in kinds, as a world's relations.yaml would write them. */
export const STARTER_RELATIONS = `# Relation kinds (RELATIONS.md §3.3). Change a built-in kind key by key, or add your own.
categories:
  kinship: { label: Kinship, color: "#8d99ae" }
  romance: { label: Romance, color: "#e07a9b" }
  membership: { label: Membership, color: "#6c757d" }
  political: { label: Political, color: "#457b9d" }
  economic: { label: Economic, color: "#e9c46a" }
  military: { label: Military, color: "#e63946" }
  planar: { label: Planes, color: "#9d6fd1" }
  linguistic: { label: Languages, color: "#7fb069" }
  other: { label: Other, color: "#adb5bd" }

kinds:
  parent: { label: "parent of", inverse: "child of", category: kinship, layout: descent, lasting: true, variants: [ biological, adoptive, foster, claimed ] }
  sibling: { label: "sibling of", symmetric: true, category: kinship, lasting: true, derived: true }
  spouse: { label: "married to", symmetric: true, category: kinship, layout: union, union-kind: marriage, roll-up: tied }
  betrothed: { label: "betrothed to", symmetric: true, category: kinship, layout: union, union-kind: betrothal, roll-up: tied }
  lover: { label: "lover of", symmetric: true, category: romance, layout: union, union-kind: affair, style: { dash: true } }
  tied: { label: "joined by marriage to", symmetric: true, category: kinship, valence: 1, derived: true }
  member: { label: "member of", inverse: "has member", category: membership, layout: cluster }
  leads: { label: "leads", inverse: "led by", category: membership }
  holds: { label: "holds", inverse: "held by", category: political, badge: crown }
  ally: { label: "allied with", symmetric: true, category: political, valence: 2, roll-up: self, style: { color: "#2a9d8f" } }
  rival: { label: "rival of", symmetric: true, category: political, valence: -1, roll-up: self, style: { color: "#f4a261", dash: true } }
  enemy: { label: "at war with", symmetric: true, category: military, valence: -3, roll-up: self, style: { color: "#e63946", dash: true, width: 3 } }
  vassal: { label: "vassal of", inverse: "liege of", category: political, layout: hierarchy, roll-up: self }
  trade: { label: "trades with", symmetric: true, category: economic, valence: 1, roll-up: self }
  # between planes (PLANES.md §4.3)
  echoes: { label: "echoes", inverse: "echoed by", category: planar, style: { color: "#7f8ea3" } }
  encompasses: { label: "encompasses", inverse: "inside", category: planar, layout: band, style: { color: "#5fa8d3" } }
  inside: { label: "a pocket of", inverse: "has pocket", category: planar, style: { color: "#7f8ea3" } }
  touches: { label: "touches", symmetric: true, category: planar, style: { color: "#5fb3b3" } }
  attuned: { label: "attuned to", symmetric: true, category: planar, style: { color: "#d4a017" } }
  portals: { label: "portal", symmetric: true, category: planar, derived: true, style: { color: "#b07cf0", width: 2.2 } }
  # between languages (LANGUAGES.md §11): the ids are the properties on a language note
  descends-from: { label: "descends from", inverse: "ancestor of", category: linguistic, layout: hierarchy, lasting: true }
  dialect-of: { label: "dialect of", inverse: "has dialect", category: linguistic, layout: hierarchy, lasting: true }
  mixed-from: { label: "mixed from", inverse: "mixed into", category: linguistic, layout: hierarchy, lasting: true, style: { dash: true } }
  borrows-from: { label: "borrows from", inverse: "lends to", category: linguistic, lasting: true, style: { dash: true } }
  substrate: { label: "keeps traces of", inverse: "left traces in", category: linguistic, lasting: true, style: { dash: true } }
  understands: { label: "understands", inverse: "understood by", category: linguistic }
  related: { label: "related to", symmetric: true, category: other }

reasons: [ ideals, history, trade, religion, territory, blood, honor ]

# relationship note types, and the kind their notes are when they have no kind: property
note-kinds:
  relationship: related
  union: spouse
  alliance: ally
  rivalry: rival
  vassalage: vassal

# what the consistency checks allow, in years. species: { elf: { parent-age: [ 60, 700 ] } }
checks:
  parent-age: [ 12, 75 ]
  mother-age: [ 12, 55 ]
  posthumous-birth: 1
  house: none     # father or mother: report children whose house isn't that parent's
`;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strList = (v: unknown) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter((x) => typeof x === "string" || typeof x === "number").map((x) => String(x).trim()).filter(Boolean);

function readInto(reg: RelationRegistry, raw: any, file: string) {
  if (!raw || typeof raw !== "object") return;
  if (raw.categories && typeof raw.categories === "object") {
    for (const [id, c] of Object.entries<any>(raw.categories)) {
      const prev = reg.categories.get(id);
      reg.categories.set(id, { id, label: str(c?.label) ?? prev?.label ?? id, color: str(c?.color) ?? prev?.color });
    }
  }
  if (raw.kinds && typeof raw.kinds === "object") {
    for (const [id, k] of Object.entries<any>(raw.kinds)) {
      if (!k || typeof k !== "object") { reg.errors.push(`${file}: kind ${id} should be a map of settings`); continue; }
      const prev = reg.kinds.get(id);
      const has = (key: string) => key in k;
      const layout = str(k.layout);
      if (layout && !(LAYOUT_ROLES as readonly string[]).includes(layout)) reg.errors.push(`${file}: kind ${id}: unknown layout "${layout}" (use ${LAYOUT_ROLES.join(", ")})`);
      const valence = num(k.valence);
      if (has("valence") && (valence === undefined || valence < -3 || valence > 3)) reg.errors.push(`${file}: kind ${id}: valence should be a number from -3 to 3`);
      const symmetric = has("symmetric") ? k.symmetric === true : prev?.symmetric ?? false;
      const style = k.style && typeof k.style === "object" ? { color: str(k.style.color), dash: k.style.dash === true ? true : undefined, width: num(k.style.width) } : undefined;
      const kind: RelationKind = {
        id,
        label: str(k.label) ?? prev?.label ?? id,
        inverse: symmetric ? undefined : has("inverse") ? str(k.inverse) : prev?.inverse,
        symmetric,
        category: str(k.category) ?? prev?.category ?? "other",
        valence: has("valence") ? (valence !== undefined ? Math.max(-3, Math.min(3, valence)) : undefined) : prev?.valence,
        layout: layout && (LAYOUT_ROLES as readonly string[]).includes(layout) ? layout as LayoutRole : prev?.layout ?? "none",
        style: style ? { ...prev?.style, ...Object.fromEntries(Object.entries(style).filter(([, v]) => v !== undefined)) } : prev?.style ?? {},
        badge: has("badge") ? str(k.badge) : prev?.badge,
        unionKind: has("union-kind") ? str(k["union-kind"]) : prev?.unionKind,
        lasting: has("lasting") ? k.lasting === true : prev?.lasting ?? false,
        secret: has("secret") ? k.secret === true : prev?.secret ?? false,
        variants: has("variants") ? strList(k.variants) : prev?.variants ?? [],
        rollUp: has("roll-up") ? ((w) => (w === "self" ? id : w === "none" ? undefined : w))(str(k["roll-up"])) : prev?.rollUp,
        derived: has("derived") ? k.derived === true : prev?.derived ?? false,
      };
      if (!reg.categories.has(kind.category)) reg.errors.push(`${file}: kind ${id}: no category "${kind.category}"`);
      reg.kinds.set(id, kind);
    }
  }
  if (raw.reasons !== undefined) reg.reasons = strList(raw.reasons);
  if (raw.checks && typeof raw.checks === "object") {
    const c = raw.checks, bad = (what: string) => { reg.errors.push(`${file}: checks: ${what}`); };
    const range = (v: unknown, prev: [number, number], what: string): [number, number] => {
      if (v === undefined) return prev;
      if (Array.isArray(v) && v.length === 2 && v.every((x) => num(x) !== undefined) && v[0] <= v[1]) return [v[0], v[1]];
      bad(`${what} should be two ages, like [ 12, 75 ]`);
      return prev;
    };
    reg.checks.parentAge = range(c["parent-age"], reg.checks.parentAge, "parent-age");
    reg.checks.motherAge = range(c["mother-age"], reg.checks.motherAge, "mother-age");
    if (c["posthumous-birth"] !== undefined) { const n = num(c["posthumous-birth"]); if (n === undefined || n < 0) bad("posthumous-birth should be a number of years"); else reg.checks.posthumous = n; }
    if (c.house !== undefined) { if (c.house === "none" || c.house === "father" || c.house === "mother") reg.checks.house = c.house; else bad("house should be none, father or mother"); }
    if (c.species && typeof c.species === "object") for (const [id, s] of Object.entries<any>(c.species)) {
      const parentAge = range(s?.["parent-age"], reg.checks.parentAge, `${id} parent-age`);
      reg.checks.species.set(id.toLowerCase(), { parentAge, motherAge: range(s?.["mother-age"], s?.["parent-age"] ? parentAge : reg.checks.motherAge, `${id} mother-age`) });
    }
  }
  if (raw["note-kinds"] && typeof raw["note-kinds"] === "object") {
    for (const [type, k] of Object.entries<any>(raw["note-kinds"])) { const s = str(k); if (s) reg.noteKinds.set(type, s); else reg.noteKinds.delete(type); }
  }
}

/** The registry: the built-in kinds, with the world's relations.yaml (if any) laid over them. */
export function parseRelations(text: string | null): RelationRegistry {
  const reg: RelationRegistry = { categories: new Map(), kinds: new Map(), reasons: [], noteKinds: new Map(), checks: { parentAge: [12, 75], motherAge: [12, 55], posthumous: 1, species: new Map(), house: "none" }, errors: [] };
  readInto(reg, parseYaml(STARTER_RELATIONS), "built-in relations");
  if (text !== null && text.trim()) {
    let raw: unknown;
    try { raw = parseYaml(text); } catch (e) { reg.errors.push("relations.yaml can't be read: " + (e instanceof Error ? e.message : String(e))); return reg; }
    readInto(reg, raw, "relations.yaml");
  }
  for (const k of reg.kinds.values()) if (k.rollUp && !reg.kinds.has(k.rollUp)) { reg.errors.push(`relations.yaml: kind ${k.id}: roll-up: no kind "${k.rollUp}"`); k.rollUp = undefined; }
  for (const [type, k] of reg.noteKinds) if (!reg.kinds.has(k)) reg.errors.push(`relations.yaml: note-kinds ${type}: no kind "${k}"`);
  return reg;
}

/**
 * The kind a word names: a kind id, a union word (`marriage` → spouse), or a label ("allied with").
 * Case is ignored.
 */
export function findKind(reg: RelationRegistry, word: string): RelationKind | undefined {
  const w = word.trim().toLowerCase();
  if (!w) return undefined;
  const direct = reg.kinds.get(w) ?? [...reg.kinds.values()].find((k) => k.id.toLowerCase() === w);
  if (direct) return direct;
  return [...reg.kinds.values()].find((k) => k.unionKind?.toLowerCase() === w)
    ?? [...reg.kinds.values()].find((k) => k.label.toLowerCase() === w || k.inverse?.toLowerCase() === w);
}

/** A kind made up for a link field without `kind`: its key, and its `relation` label on both ends. */
export function autoKind(key: string, label: string | undefined, symmetric: boolean, line?: { color?: string; dash?: boolean }, category = "other"): RelationKind {
  return {
    id: key, label: label ?? key, symmetric, category, layout: "none",
    style: { color: line?.color, dash: line?.dash || undefined }, lasting: false, secret: false, variants: [], derived: false, auto: true,
  };
}
