/**
 * The kinship calculator (RELATIONS.md §10.5): what one person is to another, in words ("great-niece",
 * "second cousin once removed", "wife's uncle"), and the people the relation runs through. And
 * succession (§10.6): who held a title, and who is next under the title's rule.
 */
import type { Cursor } from "../time.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { Relation, RelationGraph } from "./graph.ts";
import { relationSpans, type HeldSpan } from "./spans.ts";

export interface Kinship {
  /** What b is to a: "great-niece". */
  words: string;
  /** "Elmira is Vanya's great-niece." */
  sentence: string;
  /** From a to b. */
  path: string[];
  how: "same" | "blood" | "marriage" | "other" | "none";
}

const ORDINALS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const TIMES = ["", "once", "twice"];
const ordinal = (n: number) => ORDINALS[n] ?? `${n}th`;
const own = (s: string) => (/s$/i.test(s) ? `${s}'` : `${s}'s`);
type Sex = "m" | "f" | undefined;

function sexOf(vault: Vault, id: string): Sex {
  const s = String(vault.get(id)?.data.sex ?? "").trim().toLowerCase();
  return /^(m|male|man|♂)$/.test(s) ? "m" : /^(f|female|woman|♀)$/.test(s) ? "f" : undefined;
}

/** b's word, `up` generations above a's side and `down` below the shared ancestor on b's. */
function bloodWord(up: number, down: number, sex: Sex, half: boolean): string {
  const by = (m: string, f: string, n: string) => (sex === "m" ? m : sex === "f" ? f : n);
  const great = (n: number) => "great-".repeat(Math.max(0, n));
  if (up === 0) return down === 1 ? by("son", "daughter", "child") : great(down - 2) + by("grandson", "granddaughter", "grandchild");
  if (down === 0) return up === 1 ? by("father", "mother", "parent") : great(up - 2) + by("grandfather", "grandmother", "grandparent");
  if (up === 1 && down === 1) return (half ? "half-" : "") + by("brother", "sister", "sibling");
  if (up === 1) return sex ? great(down - 2) + by("nephew", "niece", "") : `sibling's ${bloodWord(0, down - 1, sex, false)}`;
  if (down === 1) return sex ? great(up - 2) + by("uncle", "aunt", "") : `${bloodWord(up - 1, 0, undefined, false)}'s sibling`;
  const removed = Math.abs(up - down);
  return `${ordinal(Math.min(up, down) - 1)} cousin${removed ? ` ${TIMES[removed] ?? `${removed} times`} removed` : ""}`;
}

interface Blood { up: number; down: number; path: string[]; word: string }

export function kinship(vault: Vault, g: RelationGraph, a: string, b: string, at: Cursor = null): Kinship {
  const title = (id: string) => g.nodes.get(id)?.title ?? vault.get(id)?.title ?? id;
  const say = (words: string, path: string[], how: Kinship["how"]): Kinship => ({ words, path, how, sentence: `${title(b)} is ${own(title(a))} ${words}.` });
  if (a === b) return { words: "the same person", sentence: `That is ${title(a)}.`, path: [a], how: "same" };
  const began = (r: Relation) => at === null || r.since === undefined || r.since <= at;
  const role = (r: Relation) => g.kind(r.kind)?.layout;
  const parents = (id: string) => g.of(id).filter((v) => role(v.rel) === "descent" && !v.outgoing && began(v.rel));
  const climb = (id: string) => {
    const dist = new Map<string, { d: number; via: string | null; adopted: boolean }>([[id, { d: 0, via: null, adopted: false }]]);
    const q = [id];
    for (let h = 0; h < q.length; h++) for (const v of parents(q[h])) if (!dist.has(v.other.id)) {
      const x = dist.get(q[h])!;
      dist.set(v.other.id, { d: x.d + 1, via: q[h], adopted: x.adopted || v.rel.variant === "adoptive" || v.rel.variant === "foster" });
      q.push(v.other.id);
    }
    return dist;
  };
  const ups = new Map<string, ReturnType<typeof climb>>();
  const upOf = (id: string) => ups.get(id) ?? ups.set(id, climb(id)).get(id)!;
  const chain = (m: ReturnType<typeof climb>, id: string) => { const out: string[] = []; for (let x: string | null = id; x; x = m.get(x)!.via) out.push(x); return out; };   // from the ancestor down
  const blood = (x: string, y: string): Blood | undefined => {
    const ux = upOf(x), uy = upOf(y);
    let best: string | undefined, sum = Infinity;
    for (const [id, p] of ux) { const q = uy.get(id); if (q && p.d + q.d < sum) { sum = p.d + q.d; best = id; } }
    if (best === undefined) return undefined;
    const p = ux.get(best)!, q = uy.get(best)!;
    let half = false;
    if (p.d === 1 && q.d === 1) {
      const px = parents(x).map((v) => v.other.id), py = parents(y).map((v) => v.other.id);
      half = px.length > 1 && py.length > 1 && px.filter((z) => py.includes(z)).length === 1;
    }
    const word = (p.adopted || q.adopted ? "adoptive " : "") + bloodWord(p.d, q.d, sexOf(vault, y), half);
    return { up: p.d, down: q.d, word, path: [...chain(ux, best).reverse(), ...chain(uy, best).slice(1)] };
  };
  const unions = (id: string) => g.of(id).filter((v) => role(v.rel) === "union" && began(v.rel));
  const by = (id: string, m: string, f: string, n: string) => { const s = sexOf(vault, id); return s === "m" ? m : s === "f" ? f : n; };
  const partnerWord = (kind: string, id: string) => { const u = g.kind(kind)?.unionKind; return u === "marriage" ? by(id, "husband", "wife", "spouse") : u === "betrothal" ? "betrothed" : u === "affair" ? "lover" : "partner"; };

  const direct = unions(a).filter((v) => v.other.id === b).sort((x) => (g.kind(x.rel.kind)?.unionKind === "marriage" ? -1 : 1))[0];
  const kin = blood(a, b);
  if (kin) return say(kin.word + (direct ? `, and ${partnerWord(direct.rel.kind, b)}` : ""), kin.path, "blood");
  if (direct) return say(partnerWord(direct.rel.kind, b), [a, b], "marriage");

  // through one marriage: a partner's family, or a relative's partner
  const married = (id: string) => unions(id).filter((v) => g.kind(v.rel.kind)?.unionKind === "marriage").map((v) => v.other.id);
  let law: { words: string; path: string[]; far: number } | undefined;
  const offer = (words: string, path: string[], far: number) => { if (!law || far < law.far) law = { words, path, far }; };
  for (const p of married(a)) {
    const r = blood(p, b);
    if (!r) continue;
    const words = r.up === 0 && r.down === 1 ? by(b, "stepson", "stepdaughter", "stepchild")
      : (r.up === 1 && r.down <= 1) ? `${r.word.replace(/^half-/, "")}-in-law` : `${own(partnerWord("spouse", p))} ${r.word}`;
    offer(words, [a, ...r.path], r.up + r.down);
  }
  for (const q of married(b)) {
    const r = blood(a, q);
    if (!r) continue;
    const words = r.up === 1 && r.down === 0 ? by(b, "stepfather", "stepmother", "stepparent")
      : r.up === 0 && r.down === 1 ? by(b, "son-in-law", "daughter-in-law", "child-in-law")
      : r.up === 1 && r.down === 1 ? by(b, "brother-in-law", "sister-in-law", "sibling-in-law") : `${own(r.word)} ${partnerWord("spouse", b)}`;
    offer(words, [...r.path, b], r.up + r.down);
  }
  if (law) return say(law.words, law.path, "marriage");

  // any other chain of relations, the shortest
  const from = new Map<string, { id: string; label: string } | null>([[a, null]]);
  const q = [a];
  for (let h = 0; h < q.length && !from.has(b); h++) for (const v of g.of(q[h])) if (!from.has(v.other.id) && !g.kind(v.rel.kind)?.auto && began(v.rel)) { from.set(v.other.id, { id: q[h], label: v.label }); q.push(v.other.id); }
  if (!from.has(b)) return { words: "not related", sentence: `Nothing connects ${title(a)} and ${title(b)}.`, path: [], how: "none" };
  const path: string[] = [], steps: string[] = [];
  for (let x: string = b; ;) { path.unshift(x); const s = from.get(x); if (!s) break; steps.unshift(`${s.label} ${title(x)}`); x = s.id; }
  return { words: "connection", sentence: `${title(a)} is ${steps.join(", who is ")}.`.replace(/\bis (leads|holds|has|trades)\b/g, "$1"), path, how: "other" };
}

// ---------------------------------------------------------------- succession

export const SUCCESSION_RULES = ["male-preference", "absolute", "agnatic", "seniority", "elective"] as const;
export type SuccessionRule = (typeof SUCCESSION_RULES)[number];
export const RULE_WORDS: Record<SuccessionRule, string> = {
  "male-preference": "Sons first, then daughters", absolute: "Eldest child first", agnatic: "Sons only", seniority: "Eldest man of the oldest generation", elective: "Elected",
};
export const SUCCESSION_KEY = "succession";

export interface Holder extends HeldSpan { id: string; title: string }

export interface Succession {
  title: VaultPath;
  rule: SuccessionRule;
  /** The title's note says so itself. */
  stated: boolean;
  /** Everyone who ever held it, oldest first. */
  holders: Holder[];
  /** Who holds it at the date, or who held it last. */
  holder?: Holder;
  vacant: boolean;
  /** The living line, first the heir. */
  heirs: { id: string; title: string; words: string }[];
  /** How many more there are in line than `heirs` lists. */
  more: number;
}

/** The holder's end of a relation that gives a title: leading, holding, or ruling a place. */
function holderEnd(g: RelationGraph, r: Relation): "from" | "to" | undefined {
  const k = g.kind(r.kind);
  if (r.kind === "leads" || k?.badge === "crown") return "from";
  return k?.auto && r.kind === "ruler" ? "to" : undefined;
}

export function titleHolders(vault: Vault, titlePath: VaultPath, perspective?: string): Holder[] {
  const g = vault.relationGraph(null, perspective), out: Holder[] = [];
  for (const v of g.of(titlePath)) {
    const end = holderEnd(g, v.rel);
    if (!end || v.rel[end] === titlePath) continue;
    for (const s of relationSpans(vault, v.rel, g.kind(v.rel.kind))) out.push({ id: v.other.id, title: v.other.title, ...s });
  }
  return out.sort((a, b) => (a.from === b.from ? 0 : a.from - b.from) || a.title.localeCompare(b.title));
}

/** Titles a note has to do with: itself, those it holds or held, and those of its house. */
export function titlesOf(vault: Vault, id: string, perspective?: string): VaultPath[] {
  const g = vault.relationGraph(null, perspective), out = new Set<VaultPath>();
  const isTitle = (p: string) => { const n = vault.get(p); return !!n && !vault.schemas.isA(n.type, "event") && g.of(p).some((v) => { const e = holderEnd(g, v.rel); return !!e && v.rel[e] !== p; }); };
  if (isTitle(id)) out.add(id);
  for (const v of g.of(id)) { const e = holderEnd(g, v.rel); if (e && v.rel[e] === id && v.other.path && isTitle(v.other.path)) out.add(v.other.path); }
  for (const v of g.of(id)) if (v.outgoing && v.other.path && g.kind(v.rel.kind)?.layout === "cluster" && isTitle(v.other.path)) out.add(v.other.path);
  return [...out];
}

export function succession(vault: Vault, titlePath: VaultPath, at: Cursor, perspective?: string): Succession {
  const raw = String(vault.get(titlePath)?.data[SUCCESSION_KEY] ?? "").trim().toLowerCase();
  const stated = (SUCCESSION_RULES as readonly string[]).includes(raw);
  const rule = stated ? raw as SuccessionRule : "male-preference";
  const holders = titleHolders(vault, titlePath, perspective);
  const people = holders.filter((h) => { const n = vault.get(h.id); return !n || vault.schemas.isA(n.type, "character"); });
  const now = people.filter((h) => at === null || (h.from <= at && h.to >= at)).at(-1);
  const holder = now ?? people.filter((h) => at === null || h.from <= at).at(-1);
  const out: Succession = { title: titlePath, rule, stated, holders, holder, vacant: !now, heirs: [], more: 0 };
  if (!holder || rule === "elective") return out;

  const g = vault.relationGraph(at, perspective);
  const life = (id: string) => { const n = vault.get(id); return n ? vault.time.noteTime(n) : undefined; };
  // with no date, whoever has an end date is dead
  const alive = (id: string) => { const t = life(id); return !t || (at === null ? !t.end : t.from <= at && t.to >= at); };
  const descent = (r: Relation) => g.kind(r.kind)?.layout === "descent" && r.variant !== "adoptive" && r.variant !== "foster";
  const childrenOf = (id: string) => g.of(id).filter((v) => v.outgoing && descent(v.rel)).sort((a, b) => (a.rel.order ?? 0) - (b.rel.order ?? 0)).map((v) => v.other.id);
  const parentsOf = (id: string) => g.of(id).filter((v) => !v.outgoing && descent(v.rel)).map((v) => v.other.id);
  const male = (id: string) => sexOf(vault, id) === "m";
  const agnatic = rule === "agnatic" || rule === "seniority";
  const held = new Set(people.map((h) => h.id));
  const upward = (id: string) => { const ps = parentsOf(id).filter((p) => !agnatic || male(p)); return ps.find((p) => held.has(p)) ?? ps.find(male) ?? ps[0]; };
  const line: string[] = [], seen = new Set<string>([holder.id]);

  if (rule === "seniority") {
    let top = holder.id;
    for (let p = upward(top), guard = new Set([top]); p && !guard.has(p); p = upward(top)) { guard.add(p); top = p; }
    let row = [top];
    const met = new Set(row);
    while (row.length) {
      const born = (id: string) => life(id)?.from ?? Infinity;
      line.push(...row.filter((id) => id !== holder.id && alive(id)).sort((a, b) => (born(a) === born(b) ? 0 : born(a) - born(b))));
      row = row.flatMap(childrenOf).filter((id) => male(id) && !met.has(id) && !!met.add(id));
    }
  } else {
    const down = (id: string) => {
      let kids = childrenOf(id);
      if (agnatic) kids = kids.filter(male);
      else if (rule === "male-preference") kids = [...kids.filter(male), ...kids.filter((k) => !male(k))];
      for (const k of kids) { if (seen.has(k)) continue; seen.add(k); if (alive(k)) line.push(k); down(k); }
    };
    down(holder.id);
    for (let x: string | undefined = upward(holder.id); x && !seen.has(x); x = upward(x)) { seen.add(x); down(x); }
  }
  out.more = Math.max(0, line.length - 40);
  out.heirs = line.slice(0, 40).map((id) => ({ id, title: g.nodes.get(id)?.title ?? id, words: kinship(vault, g, holder.id, id, at).words }));
  return out;
}
