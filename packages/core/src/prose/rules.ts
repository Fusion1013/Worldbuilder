/** What to look for in a sentence, as data, and which field it fills (PROSE-TO-STRUCTURE.md §5.3). */
import type { FieldDef } from "../schema.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";

export interface Rule {
  id: string;
  /** What it finds, in words: "memberships". */
  name: string;
  /** Types the subject may have, and types the name after the cue may have. */
  subject: string[];
  object: string[];
  cues: string[];
  /** The sentence has to start with one of these: "a dwarf from …" says where someone is from, "a letter from …" further on doesn't. "Ann is a dwarf from …" counts too. */
  opens?: string[];
  writes: {
    on: "subject" | "object";
    /** The usual names of the field, and what it's called when the type has none. */
    fields: string[];
    /** Its label in the type (`relation`), when it goes by another name. */
    labels: string[];
    /** Its relation kind, and whether the field points the other way. */
    kind?: string;
    inverse?: boolean;
    /** The property to add when the type has no such field. */
    add: string;
    /** That property holds several. */
    many?: boolean;
  };
  /** Words allowed between the cue and the name. */
  within?: number;
  /** It never stops being true, so "was" says nothing: where someone was born. */
  lasting?: boolean;
}

const groups = (words: string[], after: string[]) => words.flatMap((w) => after.map((a) => `${w} ${a}`));

export const RULES: Rule[] = [
  {
    id: "member", name: "Memberships", subject: ["character"], object: ["faction"],
    cues: ["member of", "members of", "member on", "served on", "served in", "served as a member on", "served as a member of", "serves on", "serves in", "served", "joined", "joins", "belongs to", "belonged to", "founder of", "founders of"],
    writes: { on: "subject", fields: ["faction", "factions"], labels: ["member of"], kind: "member", add: "faction" },
  },
  {
    id: "leads", name: "Leaders", subject: ["character"], object: ["faction", "place"],
    cues: ["leader of", "leaders of", "head of", "head of state for", "head of state of", "ruler of", "chief of", "leads", "rules", "rules over", "led", "ruled", "ruled over", "in charge of"],
    writes: { on: "object", fields: ["leader", "leaders", "ruler", "rulers"], labels: ["led by", "ruled by"], kind: "leads", inverse: true, add: "leader" },
  },
  {
    id: "led-by", name: "Leaders", subject: ["faction", "place"], object: ["character", "faction"],
    cues: ["led by", "headed by", "ruled by", "governed by", "run by"],
    writes: { on: "subject", fields: ["leader", "leaders", "ruler", "rulers"], labels: ["led by", "ruled by"], kind: "leads", inverse: true, add: "leader" },
  },
  {
    id: "based", name: "Bases", subject: ["faction"], object: ["place"],
    cues: ["based in", "based out of", "based at", "headquartered in", "headquarters in", "headquarters is in", "headquarters are in", "headquarters located in", "operates in", "operates from", "operates within", "operates out of", "operating in", "operating from", "operating primarily out of", "operating out of", "operates primarily in", "operates primarily out of", "is located in", "are located in", "is currently located in"],
    writes: { on: "subject", fields: ["base_of_operations", "base", "seat", "headquarters", "home", "region"], labels: ["based in", "seated at"], add: "base_of_operations" },
  },
  {
    id: "of-region", name: "Regions of factions", subject: ["faction"], object: ["region"],
    cues: groups(["house", "guild", "organization", "organisation", "group", "order", "sect", "company", "society"], ["from", "of", "in", "within"]),
    writes: { on: "subject", fields: ["region"], labels: ["located in", "based in"], add: "region" }, within: 2,
  },
  {
    id: "lives", name: "Homes", subject: ["character"], object: ["place"],
    cues: ["lives in", "lives on", "lives at", "lived in", "resides in", "resided in", "dwells in", "makes their home in", "makes his home in", "makes her home in"],
    writes: { on: "subject", fields: ["home", "residence"], labels: ["lives in"], add: "home" }, within: 5,
  },
  {
    id: "from", name: "Origins", subject: ["character"], object: ["place"], lasting: true, within: 5,
    cues: ["from", "hails from", "comes from", "came from", "originates from", "native of"], opens: ["a", "an", "he hails", "she hails", "they hail"],
    writes: { on: "subject", fields: ["origin", "homeland", "region"], labels: ["from"], add: "origin" },
  },
  {
    id: "born-in", name: "Birthplaces", subject: ["character"], object: ["place"], lasting: true, within: 6,
    cues: ["born in", "born on", "born at", "born near"],
    writes: { on: "subject", fields: ["birthplace", "birth-place", "born-in", "origin"], labels: ["born in"], add: "origin" },
  },
  {
    id: "child", name: "Children", subject: ["character"], object: ["character"], lasting: true,
    cues: ["son of", "sons of", "daughter of", "daughters of", "child of", "children of"],
    writes: { on: "subject", fields: ["parents", "parent"], labels: ["child of"], kind: "parent", inverse: true, add: "parents", many: true },
  },
  {
    id: "parent", name: "Parents", subject: ["character"], object: ["character"], lasting: true,
    cues: ["father of", "mother of", "parent of", "parents of"],
    writes: { on: "object", fields: ["parents", "parent"], labels: ["child of"], kind: "parent", inverse: true, add: "parents", many: true },
  },
  {
    id: "capital-of", name: "Capitals", subject: ["city"], object: ["region"], within: 2,
    cues: ["capital of", "capital city of", "capital and only city of"],
    writes: { on: "object", fields: ["capital"], labels: ["capital"], add: "capital" },
  },
  {
    id: "capital-is", name: "Capitals", subject: ["region"], object: ["city"], within: 2,
    cues: ["capital is", "capital city is", "capital and only city is"],
    writes: { on: "subject", fields: ["capital"], labels: ["capital"], add: "capital" },
  },
  {
    id: "located", name: "Where places are", subject: ["place"], object: ["region"], within: 5,
    cues: groups(["located", "situated", "lies"], ["in", "on", "within"]),
    writes: { on: "subject", fields: ["region"], labels: ["located in"], add: "region" },
  },
  {
    id: "place-in", name: "Where places are", subject: ["place"], object: ["region"], within: 5, opens: ["a", "an", "the"],
    cues: groups(["city", "town", "village", "settlement"], ["in", "within"]),
    writes: { on: "subject", fields: ["region"], labels: ["located in"], add: "region" },
  },
  {
    id: "spoken", name: "Where languages are spoken", subject: ["language"], object: ["region"], within: 4,
    cues: groups(["spoken", "spoken mainly", "spoken mostly", "spoken primarily", "spoken commonly"], ["in", "within", "across", "throughout", "by the inhabitants of", "by the people of"]),
    writes: { on: "subject", fields: ["regions", "region"], labels: ["spoken in"], add: "regions", many: true },
  },
  {
    id: "culture", name: "Where cultures live", subject: ["culture"], object: ["region"],
    cues: ["native to", "live in", "lives in", "living in", "inhabit", "inhabits"],
    writes: { on: "subject", fields: ["regions", "region"], labels: ["lives in"], add: "regions", many: true },
  },
];

/**
 * A rule written in prose.yaml: `{ field: patron, cues: [ sworn to ] }`. It's about every type that has the
 * field, unless `subject` or `object` says otherwise. `on: object` fills the field of the note named after the cue.
 */
export interface OwnRule { id: string; field: string; cues: string[]; subject: string[]; object: string[]; on: "subject" | "object" }

const known = new WeakMap<Vault, { schemas: unknown; own: string; rules: Rule[] }>();

/**
 * Every rule for this world: the ones above, the ones in prose.yaml, and one for each label a type gives a
 * link field (`patron: { type: link, target: [ deity ], relation: sworn to }` reads "sworn to X").
 * The same list as long as neither changes.
 */
export function rulesOf(vault: Vault): Rule[] {
  const had = known.get(vault), own = JSON.stringify(vault.prose.rules);
  if (had && had.schemas === vault.schemas && had.own === own) return had.rules;
  const rules = [...RULES];
  for (const r of vault.prose.rules) {
    const said = r.on === "subject" ? r.subject : r.object, having = [...vault.schemas.byType].filter(([t, x]) => x.fields.some((f) => f.name === r.field) && (!said.length || said.some((o) => vault.schemas.isA(o, t) || vault.schemas.isA(t, o))));
    const owners = said.length ? said : having.map(([t]) => t), targets = [...new Set(having.flatMap(([, x]) => x.fields.find((f) => f.name === r.field)!.target ?? [ANY]))];
    const or = (own: string[], d: string[]) => (own.length ? own : d.length ? d : [ANY]);
    if (!owners.length) continue;   // no type has it
    const [subject, object] = r.on === "subject" ? [owners, or(r.object, targets)] : [or(r.subject, targets), owners];
    rules.push({ id: r.id, name: `“${r.cues[0]}”`, subject, object, cues: r.cues, writes: { on: r.on, fields: [r.field], labels: [], add: r.field } });
  }
  const labels = new Map<string, Rule>();
  for (const [type, schema] of vault.schemas.byType) for (const f of schema.fields) {
    const label = f.relation?.trim().toLowerCase().replace(/\s+/g, " ");
    // "at" or "from" alone is in half of all sentences, and a field that takes any note says nothing about what fits
    if (!label || !/\s/.test(label) || (f.type !== "link" && f.type !== "links") || !f.target?.length || f.claims) continue;
    if (RULES.some((r) => r.writes.labels.includes(label) && r.writes.on === "subject" && r.subject.some((t) => vault.schemas.isA(type, t)))) continue;
    const r = labels.get(label);
    if (r) { r.subject.push(type); r.object = [...new Set([...r.object, ...f.target])]; continue; }
    labels.set(label, { id: label, name: `“${label}”`, subject: [type], object: [...f.target], cues: label === "is a" ? ["is a", "is an"] : [label], writes: { on: "subject", fields: [], labels: [label], ...(f.kind ? { kind: f.kind, inverse: !!f.inverse } : {}), add: "" } });
  }
  for (const r of labels.values()) if (!rules.some((x) => x.id === r.id)) rules.push(r);
  known.set(vault, { schemas: vault.schemas, own, rules });
  return rules;
}
/** In a rule's `object`: any note at all. */
export const ANY = "*";

const re = new WeakMap<Rule, RegExp>();
/** The cue, then a few words, then a name. The longest cue wins. */
export function cuePattern(r: Rule): RegExp {
  let x = re.get(r);
  if (!x) {
    const cues = [...r.cues].sort((a, b) => b.length - a.length).map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    re.set(r, (x = new RegExp(`(?<![\\p{L}\\p{N}_'-])(${cues.join("|")})((?: (?:one of )?(?!(?:and|or|but|by|with|against|after|before|from|who|which|that|when|not)\\b)[\\p{L}\\p{N}'-]+){0,${r.within ?? 3}}) ⟦(\\d+)⟧`, "giu")));
  }
  return x;
}

/**
 * The fields of `owner` that hold this fact, best first: by relation kind, then by usual name, then by the
 * label the type gives it. Only fields that may link to `other`.
 */
export function fieldsFor(vault: Vault, r: Rule, owner: NoteRecord, other: NoteRecord): FieldDef[] {
  const all = (vault.schemas.resolve(owner.type)?.fields ?? []).filter((f) => (f.type === "link" || f.type === "links") && !f.claims && (!f.target?.length || f.target.some((t) => vault.schemas.isA(other.type, t))));
  const w = r.writes;
  const kind = w.kind && w.fields.length ? all.filter((f) => f.kind === w.kind && !!f.inverse === !!w.inverse) : [];
  const named = w.fields.flatMap((x) => all.filter((f) => f.name === x && (!f.kind || !w.kind || f.kind === w.kind)));
  if (kind.length || named.length) return [...new Set([...kind, ...named])];
  return all.filter((f) => !!f.relation && w.labels.includes(f.relation.toLowerCase()));
}
