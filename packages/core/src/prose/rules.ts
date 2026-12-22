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
  /** The sentence has to start with one of these: "a dwarf from …" says where someone is from, "a letter from …" further on doesn't. */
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
];

const re = new Map<string, RegExp>();
/** The cue, then a few words, then a name. The longest cue wins. */
export function cuePattern(r: Rule): RegExp {
  let x = re.get(r.id);
  if (!x) {
    const cues = [...r.cues].sort((a, b) => b.length - a.length).map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    re.set(r.id, (x = new RegExp(`(?<![\\p{L}\\p{N}_'-])(${cues.join("|")})((?: (?:one of )?(?!(?:and|or|but|by|with|against|after|before|from|who|which|that|when|not)\\b)[\\p{L}\\p{N}'-]+){0,${r.within ?? 3}}) ⟦(\\d+)⟧`, "giu")));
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
  const kind = w.kind ? all.filter((f) => f.kind === w.kind && !!f.inverse === !!w.inverse) : [];
  const named = w.fields.flatMap((x) => all.filter((f) => f.name === x && (!f.kind || !w.kind || f.kind === w.kind)));
  if (kind.length || named.length) return [...new Set([...kind, ...named])];
  return all.filter((f) => !!f.relation && w.labels.includes(f.relation.toLowerCase()));
}
