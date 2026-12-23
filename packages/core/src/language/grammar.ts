/**
 * Grammar (LANGUAGES.md §8): what a language's words can say by their form, the rules that make those
 * forms, and how new words are made from others. Each rule is a line of text, `acc pl: a > e | -um`.
 */
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { applyRule, changeSounds, compileChanges, split, type ChangeRule, type ChangeSounds, type Seg } from "./change.ts";
import { grammarOf, languageFile, soundsOf, type SpellingSounds } from "./data.ts";
import { heldForm, inheritedWord, passDown, readWord, sayForm, stageOf, writeForm, type Form } from "./evolve.ts";
import { isVowel, segment } from "./ipa.ts";
import { fold, lexicon, newId, partOfSpeech, plainGloss, type Entry, type Word } from "./lexicon.ts";
import { mainSpelling, readSpelling } from "./orthography.ts";

/** A table of forms for one kind of word. */
export interface InflectionTable {
  id: string; label?: string;
  /** The kind of word it is for, and which of them: words that say this class, or whose form `fits` (`-a, -e`). */
  pos: string; class?: string; fits?: string;
  /** The categories it goes by; the last one is across. */
  axes: string[];
  /** `acc pl: -um`, and stems other lines can start from: `past = i > a`. */
  rules: string[];
}
export interface Grammar {
  /** How its sentences go: `order: SVO`. */
  typology?: Record<string, string>;
  /** `case: nom, acc, obl = oblique, dat [until 0880]`. */
  categories?: string[];
  tables?: InflectionTable[];
  /** Sound changes where two parts of a word meet, `a + e > e`. */
  joins?: string[];
  /** `n > adj: -ig "full of {}"`. */
  derivation?: string[];
}

// ---------------------------------------------------------------- what there is to choose from

/** The categories people know, with the usual short forms for glosses. */
export const CATEGORIES: Record<string, { label: string; values: Record<string, string> }> = {
  case: { label: "Case", values: { nom: "nominative", acc: "accusative", gen: "genitive", dat: "dative", obl: "oblique", ins: "instrumental", loc: "locative", abl: "ablative", voc: "vocative", all: "allative", com: "comitative", erg: "ergative", abs: "absolutive", ess: "essive", prt: "partitive" } },
  number: { label: "Number", values: { sg: "singular", du: "dual", pl: "plural", coll: "collective" } },
  gender: { label: "Gender", values: { m: "masculine", f: "feminine", n: "neuter", c: "common", an: "animate", inan: "inanimate" } },
  person: { label: "Person", values: { 1: "first person", 2: "second person", 3: "third person" } },
  tense: { label: "Tense", values: { prs: "present", pst: "past", fut: "future", npst: "non-past", rem: "remote past" } },
  aspect: { label: "Aspect", values: { ipfv: "imperfective", pfv: "perfective", prog: "progressive", hab: "habitual", prf: "perfect" } },
  mood: { label: "Mood", values: { ind: "indicative", sbjv: "subjunctive", imp: "imperative", cond: "conditional", opt: "optative" } },
  voice: { label: "Voice", values: { act: "active", pass: "passive", mid: "middle" } },
  form: { label: "Form", values: { inf: "infinitive", ptcp: "participle", ger: "gerund", nmlz: "noun from a verb" } },
  definiteness: { label: "Definiteness", values: { def: "definite", indf: "indefinite" } },
  degree: { label: "Degree", values: { pos: "plain", cmpr: "comparative", sup: "superlative" } },
  polarity: { label: "Yes or no", values: { aff: "affirmative", neg: "negative" } },
  politeness: { label: "Politeness", values: { fam: "familiar", pol: "polite" } },
  evidentiality: { label: "How it is known", values: { vis: "seen", rep: "hearsay", infr: "inferred" } },
  possessor: { label: "Whose", values: { my: "my", your: "your", their: "their" } },
};
/** Settings that say how sentences go, each with what can be chosen. */
export const TYPOLOGY: Record<string, { label: string; options: Record<string, string> }> = {
  order: { label: "Order of a sentence", options: { SVO: "the king sees the sea", SOV: "the king the sea sees", VSO: "sees the king the sea", VOS: "sees the sea the king", OSV: "the sea the king sees", OVS: "the sea sees the king", free: "any order" } },
  adjectives: { label: "Adjectives", options: { before: "grey stone", after: "stone grey", either: "either" } },
  owners: { label: "Owners", options: { before: "the king's hall", after: "hall of the king", either: "either" } },
  adpositions: { label: "Words like in and over", options: { before: "over stone", after: "stone over", none: "none: endings do it" } },
  compounds: { label: "Put-together words", options: { last: "what it is comes last: stone-ford is a ford", first: "what it is comes first: ford-stone is a ford" } },
  articles: { label: "The and a", options: { none: "none", the: "only the", both: "both", ending: "an ending says it" } },
  building: { label: "How words are built", options: { isolating: "hardly any endings", agglutinative: "one ending for each thing", fusional: "one ending says several things", polysynthetic: "a word can be a sentence" } },
  alignment: { label: "Who does it", options: { accusative: "he sleeps, he sees him", ergative: "him sleeps, he sees him", split: "sometimes one, sometimes the other" } },
  pronouns: { label: "Leaving out I and you", options: { kept: "always said", dropped: "left out when it's clear" } },
  questions: { label: "Yes-no questions", options: { tone: "by tone of voice", word: "a question word", order: "another order" } },
};
/** The settings in words, for a summary. */
export const describeGrammar = (g: Grammar | undefined): string[] => Object.entries(g?.typology ?? {}).filter(([, v]) => v).map(([k, v]) => { const t = TYPOLOGY[k], o = t?.options[v]; return `${t?.label ?? k}: ${o ? (k === "order" ? `${v === "free" ? "" : `${v}, `}${o}` : o) : v}`; });

// ---------------------------------------------------------------- reading the file

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export function parseGrammar(raw: Raw, errors: string[]): Grammar {
  const out: Grammar & Raw = { ...raw } as Grammar & Raw, seen = new Set<string>();
  if (raw.typology !== undefined) out.typology = Object.fromEntries(Object.entries(isObj(raw.typology) ? raw.typology : {}).flatMap(([k, v]) => (text(v) ? [[k, text(v)!]] : [])));
  for (const k of ["categories", "joins", "derivation"] as const) if (raw[k] !== undefined) out[k] = texts(raw[k]);
  if (raw.tables !== undefined) out.tables = (Array.isArray(raw.tables) ? raw.tables : []).flatMap((x, i): InflectionTable[] => {
    if (!isObj(x) || !text(x.pos)) { errors.push("a table of forms that doesn't say what kind of word it is for was left out"); return []; }
    let id = text(x.id) ?? `table-${i + 1}`;
    while (seen.has(id)) id += "+";
    seen.add(id);
    const t: InflectionTable & Raw = { ...x, id, pos: text(x.pos)!, axes: texts(x.axes), rules: texts(x.rules) };
    for (const k of ["label", "class", "fits"] as const) { const v = text(x[k]); if (v) t[k] = v; else delete t[k]; }
    return [t];
  });
  return out;
}

// ---------------------------------------------------------------- categories

type Span = { since?: number; until?: number };
const inSpan = (s: Span, t: number) => (s.since === undefined || t >= s.since) && (s.until === undefined || t < s.until);
export interface GrammarValue extends Span { id: string; label: string; /** As it stands in a gloss: `NOM`. */ gloss: string }
export interface Category { id: string; label: string; values: GrammarValue[] }
class Bad extends Error {}
const bad = (m: string): never => { throw new Bad(m); };

/** `[0880]` from then on, `[until 0880]` or `[..0880]` until then, `[0700–0880]` between. */
function readSpan(inner: string, day: (t: string) => number | undefined): Span {
  const t = inner.trim(), at = (x: string) => day(x.trim()) ?? bad(`${x.trim()} isn't a date`);
  const until = /^(?:until|to|–|—|\.\.)\s*(.+)$/i.exec(t);
  if (until) return { until: at(until[1]) };
  const ends = t.replace(/^(?:since|from)\s+/i, "").replace(/\s*(?:–|—|\.\.)\s*$/, "").split(/\s*(?:–|—|\.\.|\s-\s|\sto\s|\suntil\s)\s*/);
  if (ends.length > 2) bad(`${t} isn't a span of time`);
  return { since: at(ends[0]), ...(ends[1] && { until: at(ends[1]) }) };
}
const known = (id: string): { category: string; label: string } | undefined => { for (const [category, c] of Object.entries(CATEGORIES)) if (c.values[id]) return { category, label: c.values[id] }; return undefined; };
function readCategory(line: string, day: (t: string) => number | undefined): Category {
  const m = /^\s*([^:=,]+?)\s*:\s*(.*)$/.exec(line) ?? bad("a category looks like case: nom, acc, gen"), name = m[1], id = name.toLowerCase().replace(/\s+/g, "-"), std = CATEGORIES[id], values: GrammarValue[] = [];
  for (const x of split(m[2], /,/)) if (x) {
    const v = /^([^\s=[\]:.|+]+)\s*(?:=\s*([^[]+?))?\s*(?:\[([^\]]*)\])?$/.exec(x) ?? bad(`"${x}" can't be read: write a short name, like nom or nom = nominative`), key = v[1].toLowerCase();
    if (values.some((y) => y.id === key)) bad(`${key} is there twice`);
    values.push({ id: key, label: v[2]?.trim() ?? std?.values[key] ?? known(key)?.label ?? v[1], gloss: key.toUpperCase(), ...(v[3] && readSpan(v[3], day)) });
  }
  if (!values.length) bad(`${name} has no values yet: ${name}: ${Object.keys(std?.values ?? { one: 1, two: 1 }).slice(0, 3).join(", ")}`);
  return { id, label: std?.label ?? name, values };
}

// ---------------------------------------------------------------- how a form is made

type Bit = { k: "end" | "front" | "in"; segs: Seg[]; text: string } | { k: "again"; what: string } | { k: "word"; segs: Seg[] } | { k: "stem"; name: string };
type Step = { k: "change"; rule: ChangeRule; text: string } | { k: "bits"; bits: Bit[]; text: string } | { k: "whole"; form: Form; text: string };
/** What happens to a stem, one step after the other. `null`: there is no such form. */
type Recipe = Step[] | null;

interface Kit { sounds: SpellingSounds; changes: ChangeSounds; joins: ChangeRule[]; joinErrors: { line: number; message: string }[] }
const LETTERS_ONLY: SpellingSounds = { orthographies: [] };
/** The sounds of a piece of a word as it is written, or between slashes as it is said. */
function readPiece(kit: Kit, t: string): Seg[] {
  const said = /^\/(.+)\/$/.exec(t), p = kit.sounds.phonology?.inventory.length ? kit.sounds.phonology : undefined;
  if (said) return segment(said[1], p?.inventory.map((x) => x.symbol)).map((s) => ({ s }));
  const r = p && readSpelling(p, mainSpelling(p, kit.sounds.orthographies), t);
  return (r ? r.word : segment(t.toLowerCase(), p?.inventory.map((x) => x.symbol))).map((s) => ({ s }));
}
function readRecipe(line: string, kit: Kit): Recipe {
  const src = line.trim();
  if (/^none$/i.test(src)) return null;
  const quoted = /^["“](.+)["”]$/.exec(src);
  if (quoted) return [{ k: "whole", form: readWord(kit.sounds, { form: quoted[1].trim() }), text: src }];
  const out: Step[] = [];
  for (const part of split(src, /\|/)) {
    if (!part) continue;
    if (/>|→/.test(part)) {
      const c = compileChanges([part], kit.changes);
      if (c.errors.length || !c.rules.length) bad(c.errors[0]?.message ?? "a change looks like a > e / _C");
      out.push({ k: "change", rule: c.rules[0], text: part });
      continue;
    }
    const bits: Bit[] = [];
    for (const t of part.split(/\s+/)) {
      if (/^(0|∅|-|=)$/.test(t)) continue;
      const stem = /^\{([^{}]*)\}$/.exec(t), again = /^(~|[CV]+~)$/.exec(t);
      if (stem) bits.push({ k: "stem", name: stem[1].trim().toLowerCase() });
      else if (again) bits.push({ k: "again", what: again[1].slice(0, -1) });
      else {
        const b = t.replace(/^-|-$/g, ""), k = /^-.+-$/.test(t) ? "in" as const : t.startsWith("-") ? "end" as const : t.endsWith("-") ? "front" as const : "word" as const;
        if (/[{}~"“”[\]()]/.test(b) || !b) bad(`"${t}" can't be read: an ending is -um, a beginning ge-, and {past} a stem`);
        const segs = readPiece(kit, b);
        if (!segs.length) bad(`"${t}" has no sounds in it`);
        bits.push(k === "word" ? { k, segs } : { k, segs, text: t });
      }
    }
    out.push({ k: "bits", bits, text: part });
  }
  return out;
}
const marked = (segs: Seg[]): Seg[] => segs.map((x, i) => (i ? x : { ...x, cut: true }));
const plain = (segs: Seg[]): Seg[] => (segs.some((x) => x.cut) ? segs.map(({ cut: _c, ...x }) => x) : segs);

/** The start of a word that is said twice: `CV` its first consonant and vowel. */
function start(w: Seg[], what: string): Seg[] {
  if (!what) return w;
  let i = 0;
  for (const c of what) if (i < w.length && isVowel(w[i].s) === (c === "V")) i++;
  return w.slice(0, i);
}
/** Put a stem through its steps. `stem` finds another stem by name. */
function make(steps: Step[], from: Form, kit: Kit, stem: (name: string) => Form | undefined): Form {
  let before: Seg[][] = [], main = from.pieces.at(-1) ?? [], lead = from.pieces.slice(0, -1), after: Seg[][] = [], capital = from.capital, letters = from.letters, touched = false;
  for (const s of steps) {
    if (s.k === "whole") return s.form;
    if (s.k === "change") { const next = applyRule(s.rule, main, kit.changes, from.open); if (next !== main) { main = next; touched = true; } continue; }
    const at = s.bits.findIndex((b) => b.k === "stem");
    // the stem it starts from first, then what goes in front, the nearest first, then what comes after
    const order = s.bits.map((b, i) => ({ b, i })), rank = (b: Bit) => (b.k === "stem" ? 0 : b.k === "front" ? 1 : 2);
    order.sort((x, y) => rank(x.b) - rank(y.b) || (x.b.k === "front" ? y.i - x.i : x.i - y.i));
    order.forEach(({ b, i }) => {
      if (b.k === "stem") { const f = b.name === "" ? from : stem(b.name); if (!f) return; main = f.pieces.at(-1) ?? []; lead = f.pieces.slice(0, -1); capital = f.capital; letters = f.letters; if (f !== from) touched = true; return; }
      touched = true;
      if (b.k === "word") { if (at >= 0 && i > at) after = [...after, b.segs]; else before = [...before, b.segs]; }
      else if (b.k === "end") main = [...main, ...marked(b.segs)];
      else if (b.k === "front") main = [...b.segs, ...marked(main)];
      else if (b.k === "again") main = [...start(main, b.what).map((x) => ({ s: x.s })), ...marked(main)];
      else if (b.k === "in") { const v = main.findIndex((x) => isVowel(x.s)), k = v < 0 ? main.length : v; main = [...main.slice(0, k), ...marked(b.segs), ...marked(main.slice(k))]; }
    });
  }
  if (!touched) return from;
  for (const r of kit.joins) main = applyRule(r, main, kit.changes, from.open);
  return { pieces: [...before, ...lead, plain(main), ...after].filter((x) => x.length), open: from.open, capital, ...(letters && { letters: true }) };
}

// ---------------------------------------------------------------- a grammar, read

interface Rule extends Span { line: number; text: string; values: string[][]; recipe: Recipe }
interface Table { table: InflectionTable; axes: Category[]; rules: Rule[]; stems: Map<string, { line: number; text: string; recipe: Recipe }>; fits?: (form: string) => boolean; key: string }
export interface GrammarProblem { /** Which part, and of which table. */ part: "categories" | "tables" | "joins" | "derivation"; table?: string; line?: number; message: string }
export interface Derivation { line: number; text: string; from: string; to: string; how: string; /** Its meaning, with {} for that of the word it is made from. */ meaning?: string; recipe: Recipe }
export interface ReadGrammar { grammar: Grammar; from: VaultPath; categories: Category[]; tables: Table[]; derivation: Derivation[]; problems: GrammarProblem[]; kit: Kit }

const read = new WeakMap<Grammar, { deps: unknown[]; r: ReadGrammar }>();
/** A language's grammar with its lines read; its own, or that of the language it comes from. */
export function readGrammar(vault: Vault, lang: VaultPath): ReadGrammar | undefined {
  const { grammar, from } = grammarOf(vault, lang);
  if (!grammar || !from) return undefined;
  const sounds = soundsOf(vault, from), deps = [from, sounds.phonology, sounds.orthographies, vault.calendars], had = read.get(grammar);
  if (had && had.deps.every((x, i) => x === deps[i])) return had.r;
  const r = compileGrammar(grammar, from, sounds, (t) => { const d = vault.calendars.parse(t); return "error" in d ? undefined : d.from; });
  read.set(grammar, { deps, r });
  return r;
}
/** Read a grammar that isn't saved yet, to show what is wrong with it. */
export function compileGrammar(grammar: Grammar, from: VaultPath, sounds: SpellingSounds, day: (t: string) => number | undefined): ReadGrammar {
  const cs = changeSounds(sounds.phonology, sounds.phonology), j = compileChanges(grammar.joins ?? [], { ...cs, joins: true });
  const kit: Kit = { sounds, changes: cs, joins: j.rules, joinErrors: j.errors }, problems: GrammarProblem[] = j.errors.map((e) => ({ part: "joins", ...e }));
  const attempt = <T>(where: Omit<GrammarProblem, "message">, f: () => T): T | undefined => { try { return f(); } catch (e) { if (!(e instanceof Bad)) throw e; problems.push({ ...where, message: e.message }); return undefined; } };
  const lines = (l: string[] | undefined) => (l ?? []).map((x, line) => ({ line, text: x.replace(/(^|\s)\/\/.*$/, "").trim() })).filter((x) => x.text);
  const categories: Category[] = [];
  for (const l of lines(grammar.categories)) { const c = attempt({ part: "categories", line: l.line }, () => { const x = readCategory(l.text, day); if (categories.some((y) => y.id === x.id)) bad(`${x.label} is there twice`); return x; }); if (c) categories.push(c); }
  const tables = (grammar.tables ?? []).map((table): Table => {
    const at = { part: "tables" as const, table: table.id }, axes = table.axes.flatMap((a) => { const c = categories.find((x) => x.id === a.toLowerCase()); if (!c) problems.push({ ...at, message: `There is no category ${a}` }); return c ?? []; });
    if (!axes.length && !table.axes.length) problems.push({ ...at, message: "It says nothing to go by yet: pick a category, like number" });
    const twice = axes.flatMap((a) => a.values.map((v) => v.id)).find((v, i, all) => all.indexOf(v) !== i);
    if (twice) problems.push({ ...at, message: `${twice} is in two of its categories; give one another short name` });
    const rules: Rule[] = [], stems: Table["stems"] = new Map();
    for (const l of lines(table.rules)) attempt({ ...at, line: l.line }, () => {
      let t = l.text, span: Span = {};
      const d = /^\[([^\]]*)\]\s*/.exec(t);
      if (d) { span = readSpan(d[1], day); t = t.slice(d[0].length); }
      const st = /^([\p{L}\d_-]+)\s*=\s*(.*)$/u.exec(t);
      if (st) { const name = st[1].toLowerCase(); if (name === "word") bad("word is the word itself; give the stem another name"); if (d) bad("a stem has no date of its own; give the lines that use it one"); stems.set(name, { line: l.line, text: st[2], recipe: readRecipe(st[2], kit) }); return; }
      const m = /^([^:|>]*?)\s*:\s*(.*)$/.exec(t) ?? bad("a line looks like acc pl: -um, or past = i > a");
      const values = m[1].split(/[\s,.]+/).filter((x) => x && x !== "*").map((x) => x.toLowerCase().split("/"));
      for (const v of values.flat()) if (!axes.some((a) => a.values.some((y) => y.id === v))) bad(`${v} isn't in ${axes.map((a) => a.label.toLowerCase()).join(" or ") || "a category of this table"}`);
      rules.push({ line: l.line, text: t, values, recipe: readRecipe(m[2], kit), ...span });
    });
    const uses = (r: Recipe) => (r ?? []).flatMap((s) => (s.k === "bits" ? s.bits.flatMap((b) => (b.k === "stem" ? [b.name] : [])) : []));
    for (const x of [...rules, ...stems.values()]) for (const n of uses(x.recipe)) if (n && n !== "word" && n !== "stem" && !stems.has(n)) problems.push({ ...at, line: x.line, message: `There is no stem ${n}: add a line ${n} = …` });
    const round = (n: string, seen: string[]): boolean => seen.includes(n) || uses(stems.get(n)?.recipe ?? null).some((x) => round(x, [...seen, n]));
    for (const [n, x] of stems) if (round(n, [])) { problems.push({ ...at, line: x.line, message: `The stem ${n} is made from itself` }); stems.delete(n); }
    return { table, axes, rules, stems, key: `${table.pos}|${axes.map((a) => a.id).join()}`, ...(table.fits && { fits: fitter(table.fits) }) };
  });
  const derivation: Derivation[] = [];
  for (const l of lines(grammar.derivation)) attempt({ part: "derivation", line: l.line }, () => {
    const m = /^([\p{L}]+)\s*(?:>|→)\s*([\p{L}]+)\s*:\s*(.*?)\s*(?:["“]([^"”]*)["”])?$/u.exec(l.text) ?? bad(`a line looks like n > adj: -ig "full of {}"`), pos = (x: string) => partOfSpeech(x) ?? (/^any$/i.test(x) ? "any" : bad(`${x} isn't a kind of word: use n, v, adj…`));
    const recipe = readRecipe(m[3], kit);
    if (!recipe) return;
    derivation.push({ line: l.line, text: l.text, from: pos(m[1]), to: pos(m[2]), how: m[3].trim(), ...(m[4] && { meaning: m[4] }), recipe });
  });
  return { grammar, from, categories, tables, derivation, problems, kit };
}
/** `-a, -e`, `ge-`, or a whole word: does a word look like that? */
function fitter(t: string): (form: string) => boolean {
  const ways = t.split(/[,\s]+/).filter(Boolean).map((x) => ({ x: x.replace(/^-|-$/g, "").normalize("NFC").toLowerCase(), end: x.startsWith("-"), front: x.endsWith("-") })).filter((w) => w.x);
  return (form) => { const f = form.replace(/^\*/, "").normalize("NFC").toLowerCase(); return ways.some((w) => (w.end && w.front ? f.includes(w.x) : w.end ? f.endsWith(w.x) : w.front ? f.startsWith(w.x) : f === w.x)); };
}

// ---------------------------------------------------------------- the forms of a word

export interface FormCell { /** Its values joined by dots, in the order of the table's axes: `acc.pl`. */ key: string; values: GrammarValue[]; form: string; ipa: string; /** How it came to be, in words. */ how: string; /** The line of the table that made it. */ line?: number; /** Typed for this word; `regular` is what the rules give. */ typed?: boolean; regular?: string; /** There is no such form, or no rule for it yet. */ none?: boolean; missing?: boolean }
export interface Paradigm { table: InflectionTable; axes: Category[]; cells: FormCell[]; /** The class, and whether the word says so or its form does. */ class?: string; guessed?: boolean; /** The language whose rules these are. */ from: VaultPath }

/** The tables a word goes by: those of its class, and those for every word of its kind. */
function tablesFor(g: ReadGrammar, e: Pick<Entry, "form" | "pos" | "class">): { t: Table; guessed: boolean }[] {
  const pool = g.tables.filter((t) => t.table.pos === e.pos && t.axes.length);
  if (!pool.length || e.pos === undefined) return [];
  const said = e.class ? fold(e.class) : undefined, named = said !== undefined && pool.some((t) => t.table.class && fold(t.table.class) === said);
  const cls = named ? said : pool.find((t) => t.table.class && t.fits?.(e.form)) ?.table.class, by = new Map<string, Table>();
  for (const t of pool) {
    const mine = t.table.class ? cls !== undefined && fold(t.table.class) === fold(cls) : t.fits ? t.fits(e.form) : true;
    const had = by.get(t.key), rank = (x: Table) => (x.table.class ? 2 : x.fits ? 1 : 0);
    if (mine && (!had || rank(t) > rank(had))) by.set(t.key, t);
  }
  return [...by.values()].map((t) => ({ t, guessed: !named && !!t.table.class }));
}
/** The classes a kind of word can be in. */
export const classesOf = (vault: Vault, lang: VaultPath, pos: string | undefined): string[] => [...new Set((readGrammar(vault, lang)?.tables ?? []).filter((t) => t.table.pos === pos && t.table.class).map((t) => t.table.class!))];

const keyOf = (t: Table, k: string): string | undefined => { const ids = k.toLowerCase().split(/[\s.,]+/).filter(Boolean), out = t.axes.map((a) => a.values.find((v) => ids.includes(v.id))?.id); return ids.length === t.axes.length && out.every(Boolean) ? out.join(".") : undefined; };
function combos(axes: Category[], t: number): GrammarValue[][] { return axes.reduce<GrammarValue[][]>((all, a) => all.flatMap((x) => a.values.filter((v) => inSpan(v, t)).map((v) => [...x, v])), [[]]); }

/** The time a language's forms are of when none is asked for: its last. */
const latest = (vault: Vault, lang: VaultPath) => { const s = stageOf(vault, lang); return s?.end !== null && s?.end !== undefined ? s.end - 1 : Infinity; };

/** All the forms of a word, by the rules of its language at a date; its latest without one. */
export function paradigms(vault: Vault, lang: VaultPath, w: Word, t: number | null = null): Paradigm[] {
  const held = heldForm(vault, lang, w.entry.id, t), at = held?.lang ?? lang, g = readGrammar(vault, at);
  if (!g || !held) return [];
  const sounds = soundsOf(vault, at), when = t ?? latest(vault, at), e = w.entry, base = readable(sounds, w, held.form);
  // a daughter without a grammar of its own keeps the forms its ancestor had, as its sound changes left them
  const s = stageOf(vault, at), up = g.from !== at && s?.evolves && s.up && inheritedWord(vault, at, e.id) && !typedHere(vault, at, e.id) ? s.up : undefined;
  const above = new Map<number | null, Map<string, Form>>();
  const fromAbove = (key: string) => up && passDown(vault, at, e.id, t, (cut) => { let m = above.get(cut); if (!m) { m = formsBy(vault, up, e.id, cut); above.set(cut, m); } return m.get(key); });
  return tablesFor(g, { ...e, form: e.form }).map(({ t: tb, guessed }) => {
    const { cells, odd } = cellsOf(g, tb, e, base, when), out: FormCell[] = [];
    for (const c of cells) {
      const down = up && c.form && fromAbove(`${tb.table.id}|${c.key}`), f = down || c.form, form = f ? writeForm(base.sounds, f) : "";
      const made: FormCell = { key: c.key, values: c.values, form, ipa: f ? sayForm(base.sounds, f) : "", how: down ? `from ${vault.get(up!)?.title}, through the sound changes` : c.how, ...(c.line !== undefined && { line: c.line }), ...(c.none && { none: true }), ...(c.missing && { missing: true }) };
      const typed = odd.get(c.key);
      if (typed === undefined) out.push(made);
      else if (/^(none|-|–)$/i.test(typed)) out.push({ ...made, form: "", ipa: "", how: "this word has no such form", none: true, typed: true, regular: form });
      else out.push({ key: c.key, values: c.values, form: typed, ipa: sayForm(sounds, readWord(sounds, { form: typed })), how: "typed for this word", typed: true, regular: form });
    }
    return { table: tb.table, axes: tb.axes.map((a) => ({ ...a, values: a.values.filter((v) => inSpan(v, when)) })), cells: out, ...(tb.table.class && { class: tb.table.class }), ...(guessed && { guessed }), from: g.from };
  });
}
const typedHere = (vault: Vault, lang: VaultPath, id: string) => !!languageFile(vault, lang).data.lexicon?.some((e) => e.id === id && !!e.form);
/** A word whose spelling isn't the one the rules give its sounds is worked with as letters, so its own spelling stays. */
function readable(sounds: SpellingSounds, w: Word, f: Form): { form: Form; sounds: SpellingSounds } {
  const own = w.entry.form.replace(/^\*/, "").trim();
  if (!sounds.phonology?.inventory.length || writeForm(sounds, f).toLowerCase() === own.toLowerCase() || (!w.entry.ipa && f.text !== own)) return { form: f, sounds };
  return { form: readWord(LETTERS_ONLY, { form: w.entry.form }), sounds: LETTERS_ONLY };
}
function formsBy(vault: Vault, lang: VaultPath, id: string, t: number | null): Map<string, Form> {
  const w = lexicon(vault, lang).find((x) => x.entry.id === id), out = new Map<string, Form>(), s = soundsOf(vault, lang);
  if (w) for (const p of paradigms(vault, lang, w, t)) for (const c of p.cells) if (c.form) out.set(`${p.table.id}|${c.key}`, readWord(s, { form: c.form }));
  return out;
}

interface Made { key: string; values: GrammarValue[]; form?: Form; how: string; line?: number; none?: boolean; missing?: boolean }
function cellsOf(g: ReadGrammar, tb: Table, e: Entry, base: { form: Form; sounds: SpellingSounds }, when: number): { cells: Made[]; odd: Map<string, string> } {
  const kit = base.sounds === LETTERS_ONLY ? lettersKit(g) : g.kit, odd = new Map<string, string>(), own = new Map<string, string>(), stems = new Map<string, Form | undefined>();
  const recipe = (r: Recipe, line: string) => (kit === g.kit || r === null ? r : readAgain(line, kit) ?? r);
  for (const [k, v] of Object.entries(e.irregular ?? {})) { const key = keyOf(tb, k); if (key) odd.set(key, v); else own.set(k.toLowerCase(), v); }
  const stem = (n: string): Form | undefined => {
    if (n === "word") return base.form;
    if (stems.has(n)) return stems.get(n);
    stems.set(n, undefined);
    const typed = own.get(n), st = tb.stems.get(n), r = st && recipe(st.recipe, st.text), f = typed ? readWord(base.sounds, { form: typed }) : r ? make(r, n === "stem" ? base.form : stem("stem") ?? base.form, kit, stem) : base.form;
    stems.set(n, f);
    return f;
  };
  const first = stem("stem") ?? base.form;
  const cells = combos(tb.axes, when).map((values): Made => {
    const ids = values.map((v) => v.id), key = ids.join(".");
    let best: Rule | undefined;
    for (const r of tb.rules) if (inSpan(r, when) && r.values.every((v) => v.some((x) => ids.includes(x))) && (!best || r.values.length >= best.values.length)) best = r;
    if (!best) return { key, values, how: "no line of the table says", missing: true };
    const r = recipe(best.recipe, best.text.slice(best.text.indexOf(":") + 1));
    if (r === null) return { key, values, how: "there is no such form", line: best.line, none: true };
    const f = make(r, first, kit, stem), named = r.flatMap((s) => (s.k === "bits" ? s.bits.flatMap((b) => (b.k === "stem" ? [b.name] : [])) : []))[0], from = named && named !== "word" ? stem(named) : named === "word" ? base.form : first, steps = r.map((s) => s.text.replace(/\{[^}]*\}/g, "").trim()).filter(Boolean);
    return { key, values, form: f, line: best.line, how: [`${named && named !== "word" && named !== "stem" ? named : "stem"} ${from ? writeForm(base.sounds, from) : ""}`, ...steps].join(" · ") };
  });
  return { cells, odd };
}
const letterKits = new WeakMap<ReadGrammar, Kit>();
const lettersKit = (g: ReadGrammar): Kit => { let k = letterKits.get(g); if (!k) { const cs = changeSounds(undefined, undefined), j = compileChanges(g.grammar.joins ?? [], { ...cs, joins: true }); letterKits.set(g, (k = { sounds: LETTERS_ONLY, changes: cs, joins: j.rules, joinErrors: j.errors })); } return k; };
const again = new WeakMap<Kit, Map<string, Recipe>>();
/** The same line, read as letters. */
function readAgain(line: string, kit: Kit): Recipe | undefined {
  let m = again.get(kit);
  if (!m) again.set(kit, (m = new Map()));
  if (!m.has(line)) try { m.set(line, readRecipe(line, kit)); } catch (e) { if (!(e instanceof Bad)) throw e; return undefined; }
  return m.get(line);
}

/** What a table makes of a word that isn't in the lexicon, to try it on. */
export function tryTable(g: ReadGrammar, id: string, form: string, when = Infinity): FormCell[] {
  const tb = g.tables.find((t) => t.table.id === id);
  if (!tb || !form.trim()) return [];
  const f = readWord(g.kit.sounds, { form });
  return cellsOf(g, tb, { id: "", form, senses: [] }, { form: f, sounds: g.kit.sounds }, when).cells.map((c) => ({ key: c.key, values: c.values, form: c.form ? writeForm(g.kit.sounds, c.form) : "", ipa: c.form ? sayForm(g.kit.sounds, c.form) : "", how: c.how, ...(c.line !== undefined && { line: c.line }), ...(c.none && { none: true }), ...(c.missing && { missing: true }) }));
}
/** The words that go by a table. */
export const wordsOf = (vault: Vault, lang: VaultPath, id: string): Word[] => { const g = readGrammar(vault, lang); return g ? lexicon(vault, lang).filter((w) => tablesFor(g, w.entry).some((x) => x.t.table.id === id)) : []; };

/** A paradigm as rows and columns: the last category across, the others down. */
export function paradigmGrid(p: Pick<Paradigm, "axes" | "cells">): { across: Category | undefined; rows: { values: GrammarValue[]; cells: (FormCell | undefined)[] }[] } {
  const across = p.axes.length > 1 ? p.axes[p.axes.length - 1] : undefined, down = across ? p.axes.slice(0, -1) : p.axes, by = new Map(p.cells.map((c) => [c.key, c]));
  const rows = down.reduce<GrammarValue[][]>((all, a) => all.flatMap((x) => a.values.map((v) => [...x, v])), [[]]);
  return { across, rows: rows.map((values) => { const k = values.map((v) => v.id).join("."); return { values, cells: across ? across.values.map((v) => by.get(`${k}.${v.id}`)) : [by.get(k)] }; }) };
}

// ---------------------------------------------------------------- where parts meet, and new words

/** Make a form as a rule for new words says. Used where a word follows the one it is formed from. */
export function formBy(vault: Vault, lang: VaultPath, f: Form, how: string): Form | undefined {
  const g = readGrammar(vault, lang), kit = g?.kit ?? { sounds: soundsOf(vault, lang), changes: changeSounds(soundsOf(vault, lang).phonology, soundsOf(vault, lang).phonology), joins: [], joinErrors: [] };
  const r = readAgain(how, kit);
  return r ? make(r, f, kit, () => f) : undefined;
}
/** Parts of a word run together: what happens where an ending meets its stem. */
export function fuse(vault: Vault, lang: VaultPath, segs: Seg[], joins: boolean): Seg[] {
  if (!segs.some((x) => x.cut)) return segs;
  const g = joins ? readGrammar(vault, lang) : undefined;
  return plain((g?.kit.joins ?? []).reduce((w, r) => applyRule(r, w, g!.kit.changes), segs));
}

const affixes = new WeakMap<ReadGrammar, Set<string>>();
/** The endings and beginnings its rules for new words use; they needn't be in the lexicon. */
export function affixesOf(vault: Vault, lang: VaultPath): Set<string> {
  const g = readGrammar(vault, lang);
  if (!g) return new Set();
  let s = affixes.get(g);
  if (!s) affixes.set(g, (s = new Set(g.derivation.flatMap((d) => (d.recipe ?? []).flatMap((x) => (x.k === "bits" ? x.bits.flatMap((b) => ("text" in b ? [fold(b.text)] : [])) : []))))));
  return s;
}
export interface Derived { rule: Derivation; entry: Entry; ipa: string; /** A word that is there already with this form. */ had?: Word }
/** The new words the language's rules can make from this one. */
export function deriveFrom(vault: Vault, lang: VaultPath, w: Word): Derived[] {
  const g = readGrammar(vault, lang), held = heldForm(vault, lang, w.entry.id, null), words = lexicon(vault, lang), s = soundsOf(vault, lang);
  if (!g || !held) return [];
  const base = readable(s, w, held.form), kit = base.sounds === LETTERS_ONLY ? lettersKit(g) : g.kit, bare = plainGloss(w.entry.senses[0]?.gloss ?? "")[0] ?? "…";
  return g.derivation.filter((d) => d.from === "any" || d.from === (w.entry.pos ?? "")).map((d) => {
    const f = make(kit === g.kit ? d.recipe! : readAgain(d.how, kit) ?? d.recipe!, base.form, kit, () => base.form), form = writeForm(base.sounds, f), bits = d.recipe!.flatMap((x) => (x.k === "bits" ? x.bits : [])), simple = d.recipe!.every((x) => x.k === "bits") && bits.every((b) => b.k === "end" || b.k === "front");
    const affix = (t: string) => { const x = words.find((y) => y.entry.pos === "aff" && fold(y.entry.form) === fold(t)); return { ...(x && { id: x.entry.id }), form: t }; }, me = { id: w.entry.id, form: w.entry.form };
    const texts = (k: "front" | "end") => bits.flatMap((b) => (b.k === k ? [affix(b.text)] : []));
    const entry: Entry = { id: newId(), form, pos: d.to === "any" ? w.entry.pos : d.to, senses: [{ gloss: (d.meaning ?? "{}").replace(/\{[^}]*\}/g, bare) }], etymon: { kind: "derived", from: simple ? [...texts("front"), me, ...texts("end")] : [me], ...(!simple && { how: d.how }) }, computed: true };
    if (entry.pos === undefined) delete entry.pos;
    return { rule: d, entry, ipa: sayForm(base.sounds, f), had: words.find((x) => fold(x.entry.form) === fold(form)) };
  });
}

// ---------------------------------------------------------------- what to look at

/** Lines of its grammar that can't be used. */
export const grammarIssues = (vault: Vault, lang: VaultPath): GrammarProblem[] => { const g = readGrammar(vault, lang); return g && g.from === lang ? g.problems : []; };
/** What is odd about the forms of one word. */
export function wordGrammarIssues(vault: Vault, lang: VaultPath, e: Entry): string[] {
  if (!e.class && !e.irregular) return [];
  const g = readGrammar(vault, lang);
  if (!g?.tables.length) return [];
  const out: string[] = [], classes = classesOf(vault, lang, e.pos), ts = tablesFor(g, e);
  if (e.class && classes.length && !classes.some((c) => fold(c) === fold(e.class!))) out.push(`There is no class ${e.class}: ${classes.join(", ")}`);
  const mine = languageFile(vault, lang).data.lexicon?.find((x) => x.id === e.id)?.irregular;
  for (const k of Object.keys(mine ?? {})) if (ts.length && !ts.some(({ t }) => keyOf(t, k) || t.stems.has(k.toLowerCase()) || k === "stem")) out.push(`Its form for ${k} has no place in the tables`);
  return out;
}
