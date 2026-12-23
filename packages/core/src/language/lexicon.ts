/**
 * A language's words (LANGUAGES.md §9): entries in its `.lang.json`, one to a line, with their senses,
 * where they come from, and searching them both ways. A dialect has its parent's words until it says otherwise.
 */
import { setProperty } from "../frontmatter.ts";
import type { Mutation } from "../mutations.ts";
import { STARTER_SCHEMAS } from "../schema.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { TYPES_FOLDER } from "../schema.ts";
import { languageFile, languageSounds, type LanguageSounds } from "./data.ts";
import { evolvedWords, formDistance, inheritedWord, stageOf, wordIn, wordsStamp, workedOut } from "./evolve.ts";
import { affixesOf, wordGrammarIssues } from "./grammar.ts";
import { segment } from "./ipa.ts";
import { languageIndex, linkedNote, parentsOf } from "./languages.ts";
import { mainSpelling, readSpelling } from "./orthography.ts";
import { compileSounds, pronounce, wordIssues } from "./phonology.ts";

export interface Sense { gloss: string; definition?: string; /** What it is about: `sea`, or `food/bread`. */ fields?: string[]; register?: string; /** World dates between which it means this. */ since?: string; until?: string }
/** A word another comes from. The id finds it wherever it is; the names are for reading, and for words not in a lexicon. */
export interface WordRef { id?: string; lang?: string; form?: string }
export const ETYMON_KINDS = { inherited: "inherited from", loan: "borrowed from", calque: "translated from", compound: "put together from", derived: "formed from", coined: "made up", sound: "from its sound", unknown: "unknown", other: "" } as const;
export type EtymonKind = keyof typeof ETYMON_KINDS;
export interface Etymon { kind: EtymonKind; from?: WordRef[]; /** How it is formed from that word, as in the grammar: `a > e | -ig`. */ how?: string; /** Who made it up: a note, or a name. */ by?: string; text?: string }
export interface Entry {
  id: string;
  /** The word as it is written in the language's main spelling. */
  form: string;
  /** Other ways to write it. */
  variants?: string[];
  /** Its sounds, when the spelling doesn't say. */
  ipa?: string;
  pos?: string; class?: string;
  /** Forms that don't follow the rules, by their place in the table (`acc.pl`), and stems of its own (`past`). */
  irregular?: Record<string, string>;
  senses: Sense[];
  etymon?: Etymon;
  /** World dates between which it is used. */
  attested?: string; obsolete?: string;
  tags?: string[]; notes?: string;
  secret?: boolean;
  /** The session in which players learned it: `[[Session 3]]`. From then on a secret one is no secret. */
  revealed?: string;
  /** The word that comes from the language before with this id isn't used. */
  gone?: boolean;
  /** Only what is different from the word that comes from the language before; `without` names what it lacks. */
  over?: boolean; without?: string[];
  /** Its form is kept, whatever the sound changes give. */
  locked?: boolean;
  /** Its form isn't typed: it follows from the word it is borrowed from, or the words it is put together from. */
  computed?: boolean;
}

/** Parts of speech with their short form, and what people write for them. */
export const PARTS_OF_SPEECH: Record<string, { label: string; also: string[] }> = {
  n: { label: "noun", also: ["noun", "nouns", "subst"] }, v: { label: "verb", also: ["verb", "verbs", "vb", "vt", "vi"] },
  adj: { label: "adjective", also: ["adjective", "adjectives", "a"] }, adv: { label: "adverb", also: ["adverb", "adverbs"] },
  pron: { label: "pronoun", also: ["pronoun", "pronouns", "pro"] }, num: { label: "number", also: ["number", "numbers", "numeral", "numerals"] },
  prep: { label: "preposition", also: ["preposition", "prepositions", "postposition", "adposition"] }, conj: { label: "conjunction", also: ["conjunction", "conjunctions"] },
  det: { label: "determiner", also: ["determiner", "determiners", "article", "articles", "determinatives"] }, ptcl: { label: "particle", also: ["particle", "particles", "part"] },
  intj: { label: "interjection", also: ["interjection", "interjections", "excl"] }, aff: { label: "affix", also: ["affix", "affixes", "prefix", "prefixes", "suffix", "suffixes"] },
  name: { label: "name", also: ["names", "proper"] }, phr: { label: "phrase", also: ["phrase", "phrases", "idiom"] },
};
/** The short form for `noun`, `N.` or `n`; undefined when it is none of them. */
export function partOfSpeech(text: string): string | undefined {
  const t = text.trim().toLowerCase().replace(/\.$/, "");
  return t in PARTS_OF_SPEECH ? t : Object.keys(PARTS_OF_SPEECH).find((k) => PARTS_OF_SPEECH[k].also.includes(t));
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const strs = (v: unknown) => { const l = (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).flatMap((x) => str(x) ?? []); return l.length ? l : undefined; };
const forms = (v: unknown) => { const es = isObj(v) ? Object.entries(v).flatMap(([k, x]): [string, string][] => { const t = str(x); return t ? [[k, t.normalize("NFC")]] : []; }) : []; return es.length ? Object.fromEntries(es) : undefined; };
const drop = <T extends object>(o: T): T => { for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]; return o; };

/** Entries as they are in the file. What can't be read as a word is left out and said. */
export function parseLexicon(raw: unknown[], errors: string[]): Entry[] {
  const out: Entry[] = [], seen = new Set<string>();
  let bad = 0;
  for (const x of raw) {
    if (!isObj(x) || !str(x.id) || (!str(x.form) && x.gone !== true && x.over !== true && x.computed !== true)) { bad++; continue; }
    const id = str(x.id)!;
    if (seen.has(id)) { errors.push(`two words have the id ${id}; only the first is read`); continue; }
    seen.add(id);
    const e = isObj(x.etymon) ? x.etymon : undefined, kind = e && typeof e.kind === "string" && e.kind in ETYMON_KINDS ? (e.kind as EtymonKind) : "other";
    out.push(drop({
      ...x, id, form: (str(x.form) ?? "").normalize("NFC"), variants: strs(x.variants), ipa: str(x.ipa), pos: str(x.pos), class: str(x.class), irregular: forms(x.irregular),
      senses: (Array.isArray(x.senses) ? x.senses : []).flatMap((s): Sense[] => (typeof s === "string" ? [{ gloss: s }] : isObj(s) ? [drop({ ...s, gloss: str(s.gloss) ?? "", definition: str(s.definition), fields: strs(s.fields), register: str(s.register), since: s.since === undefined ? undefined : str(String(s.since)), until: s.until === undefined ? undefined : str(String(s.until)) } as Sense)] : [])),
      etymon: e && drop({ ...e, kind, from: Array.isArray(e.from) ? e.from.flatMap((r): WordRef[] => (isObj(r) ? [drop({ ...r, id: str(r.id), lang: str(r.lang), form: str(r.form) })] : typeof r === "string" ? [{ form: r }] : [])) : undefined, by: str(e.by), text: str(e.text), how: str(e.how) } as Etymon),
      attested: x.attested === undefined ? undefined : str(String(x.attested)), obsolete: x.obsolete === undefined ? undefined : str(String(x.obsolete)), tags: strs(x.tags), notes: str(x.notes), secret: x.secret === true || undefined, revealed: str(x.revealed), gone: x.gone === true || undefined, over: x.over === true || undefined, without: strs(x.without), locked: x.locked === true || undefined, computed: x.computed === true || undefined,
    } as Entry));
  }
  if (bad) errors.push(`${bad} word${bad > 1 ? "s" : ""} without an id or a form ${bad > 1 ? "were" : "was"} left out`);
  return out;
}

const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A new id (ULID): sorts by when it was made, and is unlike any other in the world. */
export function newId(now = Date.now(), random = Math.random): string {
  let t = "";
  for (let i = 0, n = now; i < 10; i++) { t = B32[n % 32] + t; n = Math.floor(n / 32); }
  for (let i = 0; i < 16; i++) t += B32[Math.floor(random() * 32)];
  return t;
}

// ---------------------------------------------------------------- the words of a language

export interface Word { entry: Entry; /** The language whose file it is in. */ lang: VaultPath; /** Its own, or its parent language's. */ own: boolean; /** Its own version of a word its parent has. */ changed?: boolean; /** Its form is worked out, not typed. */ computed?: boolean; /** What it would be without this language's changes. */ base?: Entry }

export const ownWords = (vault: Vault, lang: VaultPath): Entry[] => languageFile(vault, lang).data.lexicon ?? NONE;
const NONE: Entry[] = [];

/** Every word of a language: its own, those of the language it is a dialect of, and those that came down to it through its sound changes. */
export const lexicon = (vault: Vault, lang: VaultPath): Word[] => evolvedWords(vault, lang);
/** Words from the language before that this one doesn't use. */
export const goneWords = (vault: Vault, lang: VaultPath): Word[] => ownWords(vault, lang).flatMap((e) => (e.gone ? inheritedWord(vault, lang, e.id) ?? [] : []));

/** The file's list with these words put in: changed where they are, new ones at the end. */
export function putWords(own: Entry[], put: Entry[]): Entry[] {
  const by = new Map(put.map((e) => [e.id, e])), out = own.map((e) => { const n = by.get(e.id); by.delete(e.id); return n ?? e; });
  return [...out, ...by.values()];
}
/** The file's list without a word; a parent's word is marked as not used. */
export function dropWord(vault: Vault, lang: VaultPath, id: string): Entry[] {
  const theirs = !!inheritedWord(vault, lang, id), rest = ownWords(vault, lang).filter((e) => e.id !== id);
  return theirs ? [...rest, { id, form: "", senses: [], gone: true }] : rest;
}

// ---------------------------------------------------------------- how it is said

export interface Said { /** Between slashes, without them. */ ipa: string; word: string[]; /** False when the spelling could be read in another way. */ sure: boolean }
const bare = (s: string) => s.replace(/^\/|\/$/g, "");
const said = new WeakMap<Entry, { s: LanguageSounds; said: Said | undefined }>();
/** How a word is said: from its sounds when they are given, else read from its spelling. */
export function saidOf(s: LanguageSounds, e: Entry): Said | undefined {
  const c = said.get(e);
  if (c && c.s.phonology === s.phonology && c.s.orthographies === s.orthographies) return c.said;
  const p = s.phonology, r = ((): Said | undefined => {
    const f = workedOut(e);
    if (f) { const parts = f.pieces.map((x) => x.map((y) => y.s)); return { word: parts.flat(), sure: true, ipa: parts.map((x) => (p?.inventory.length ? bare(pronounce(p, x)) : x.join(""))).join(" ") }; }
    if (e.ipa) { const text = e.ipa.replace(/^[/[]|[/\]]$/g, ""); const word = segment(text, p?.inventory.map((x) => x.symbol)); return { word, sure: true, ipa: p && !/[ˈˌ]/.test(text) && !/\s/.test(text) ? bare(pronounce(p, word)) : text }; }
    if (!p?.inventory.length) return undefined;
    // an affix is written with a hyphen, a phrase with spaces: each part is read on its own
    const parts = e.form.replace(/^\*/, "").replace(/^-|-$/g, "").split(/\s+/).map((x) => readSpelling(p, mainSpelling(p, s.orthographies), x));
    if (!parts.length || parts.some((x) => !x)) return undefined;
    return { word: parts.flatMap((x) => x!.word), sure: parts.every((x) => x!.sure), ipa: parts.map((x) => bare(pronounce(p, x!.word))).join(" ") };
  })();
  said.set(e, { s, said: r });
  return r;
}

// ---------------------------------------------------------------- searching

const LETTERS: Record<string, string> = { æ: "ae", œ: "oe", ø: "o", ð: "d", þ: "th", ß: "ss", ł: "l", đ: "d", ı: "i", ŋ: "ng", θ: "th", ʃ: "sh", ʒ: "zh", "’": "'", ʼ: "'" };
/** Without case and accents, so that `lafa` finds *Láfa*. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[æœøðþßłđıŋθʃʒ’ʼ]/g, (c) => LETTERS[c]).trim();
/** Alike to the ear: `kael` and `cal`, `fjord` and `fiord`. */
export const soundKey = (s: string) => fold(s).replace(/[^\p{L}]/gu, "").replace(/ph/g, "f").replace(/ck|kh|[cq]/g, "k").replace(/th/g, "t").replace(/sh|zh|z/g, "s").replace(/w/g, "v").replace(/[yj]/g, "i").replace(/ae/g, "a").replace(/h/g, "").replace(/(.)\1+/gu, "$1");

export interface WordQuery { text: string; tests: { key: string; not: boolean; value: string }[]; error?: string }
export const QUERY_KEYS = ["pos", "field", "class", "register", "tag", "from", "form", "gloss", "no", "has"] as const;
/** `harbor`, `pos = v and field = sea`, `from:Thessan`, `no:gloss`: conditions, and the rest is searched for. */
export function parseWordQuery(q: string): WordQuery {
  const tests: WordQuery["tests"] = [];
  let error: string | undefined;
  const text = q.replace(/(?:^|(?<=\s))([a-z]+)\s*(!=|=|:)\s*(?:"([^"]*)"|\[\[([^\]]*)\]\]|(\S+))/gi, (_, k: string, op: string, a?: string, b?: string, c?: string) => {
    const key = k.toLowerCase(), value = fold(a ?? b ?? c ?? "");
    if (!(QUERY_KEYS as readonly string[]).includes(key)) error = `There is no "${k}" to ask for: use ${QUERY_KEYS.join(", ")}`;
    else tests.push({ key, not: op === "!=", value: key === "pos" ? partOfSpeech(value) ?? value : value });
    return " ";
  });
  return { text: (tests.length ? text.replace(/(^|\s)and(?=\s|$)/gi, " ") : text).replace(/\s+/g, " ").trim(), tests, ...(error && { error }) };
}
/** Is `field` this one or inside it: `food/bread` is in `food`. */
export const inField = (field: string, of: string) => { const f = fold(field), o = fold(of); return f === o || f.startsWith(o + "/"); };
/** What a word is about, over all its senses. */
export const fieldsOf = (e: Entry) => [...new Set(e.senses.flatMap((s) => s.fields ?? []))];

const HAS: Record<string, (e: Entry) => boolean> = {
  gloss: (e) => e.senses.some((s) => s.gloss), field: (e) => fieldsOf(e).length > 0, pos: (e) => !!e.pos, etymology: (e) => !!e.etymon, ipa: (e) => !!e.ipa, date: (e) => !!e.attested, definition: (e) => e.senses.some((s) => s.definition), notes: (e) => !!e.notes, secret: (e) => !!e.secret, tag: (e) => !!e.tags?.length,
};
function holds(vault: Vault | null, e: Entry, t: WordQuery["tests"][number]): boolean {
  const any = (xs: (string | undefined)[], f = (x: string) => fold(x) === t.value) => xs.some((x) => x !== undefined && f(x));
  const r = t.key === "pos" ? (e.pos ?? "") === t.value || any([e.pos]) : t.key === "field" ? any(fieldsOf(e), (x) => inField(x, t.value)) : t.key === "class" ? any([e.class]) : t.key === "register" ? any(e.senses.map((s) => s.register)) : t.key === "tag" ? any(e.tags ?? [])
    : t.key === "from" ? (e.etymon?.from ?? []).some((x) => any([x.lang && x.lang.replace(/^\[\[|(\|.*)?\]\]$/g, ""), x.form]) || (!!vault && !!x.id && !x.lang && fold(vault.get(findWord(vault, x.id)?.lang ?? "")?.title ?? "") === t.value)) || (e.etymon ? fold(e.etymon.kind) === t.value : false)
    : t.key === "form" ? any([e.form, ...(e.variants ?? [])], (x) => fold(x).includes(t.value)) : t.key === "gloss" ? any(e.senses.map((s) => s.gloss), (x) => fold(x).includes(t.value)) : (HAS[t.value]?.(e) ?? false) === (t.key === "has");
  return r !== t.not;
}

interface Keys { forms: string[]; sounds: string[]; glosses: string[]; rest: string }
const keys = new WeakMap<Entry, Keys>();
const keysOf = (e: Entry): Keys => {
  let k = keys.get(e);
  if (!k) { const all = [e.form, ...(e.variants ?? [])]; keys.set(e, (k = { forms: all.map(fold), sounds: all.map(soundKey), glosses: e.senses.map((s) => fold(s.gloss)), rest: fold([...e.senses.map((s) => s.definition ?? ""), e.notes ?? "", ...(e.tags ?? []), ...fieldsOf(e)].join(" ")) })); }
  return k;
};
const wordStart = (text: string, q: string) => { for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(text[i - 1])) return true; return false; };
/** How well a word fits what is looked for; 0 when it doesn't. */
function scoreWord(e: Entry, q: string, sound: string): number {
  const k = keysOf(e);
  let s = 0;
  for (const f of k.forms) s = Math.max(s, f === q ? 100 : f.startsWith(q) ? 80 - Math.min(20, f.length - q.length) : f.includes(q) ? 45 : 0);
  for (const g of k.glosses) { if (!g.includes(q)) continue; const bare = plainGloss(g); s = Math.max(s, bare.includes(q) && bare.length === 1 ? 98 : bare.includes(q) ? 90 : wordStart(g, q) ? 70 - Math.min(20, (g.length - q.length) / 4) : 35); }
  if (s) return s;
  if (k.rest.includes(q)) return wordStart(k.rest, q) ? 25 : 15;
  return sound.length > 2 && k.sounds.some((x) => x === sound) ? 12 : 0;
}

/** Words that fit a search, the best first; without words to look for, those that meet its conditions, in their own order. */
export function searchWords(vault: Vault | null, words: Word[], query: string | WordQuery): Word[] {
  const q = typeof query === "string" ? parseWordQuery(query) : query;
  const pool = q.tests.length ? words.filter((w) => q.tests.every((t) => holds(vault, w.entry, t))) : words;
  const text = fold(q.text);
  if (!text) return pool;
  const sound = soundKey(q.text), hits: { w: Word; s: number }[] = [];
  for (const w of pool) { const s = scoreWord(w.entry, text, sound); if (s) hits.push({ w, s }); }
  return hits.sort((a, b) => b.s - a.s || a.w.entry.form.length - b.w.entry.form.length || byForm.compare(a.w.entry.form, b.w.entry.form)).map((h) => h.w);
}
export const byForm = new Intl.Collator(undefined, { sensitivity: "accent", ignorePunctuation: true });

/** Words in every language that fit, for the search over the whole world. */
export function findWords(vault: Vault, query: string, limit = 40): Word[] {
  const q = query.trim();
  if (q.length < 2) return [];
  const all: Word[] = [];
  for (const p of languageIndex(vault).byPath.keys()) for (const w of lexicon(vault, p)) if (w.lang === p) all.push(w);
  return searchWords(vault, all, { text: q.replace(/"/g, ""), tests: [] }).slice(0, limit);
}

/** The bare meanings in a gloss: "to see, look at (something)" is `see` and `look at`. */
/** Meanings to compare for being the same: what is in brackets or after a slash can be the whole difference. */
const wholeGloss = (g: string): string[] => fold(g).split(/[,;]/).map((x) => x.trim().replace(/^(?:to|a|an|the) (?=\S)/, "").replace(/\s+/g, " ")).filter(Boolean);
export const plainGloss = (g: string): string[] => fold(g).replace(/\([^)]*\)/g, " ").split(/[,;/]/).map((x) => x.trim().replace(/^(?:to|a|an|the) (?=\S)/, "").replace(/\s+/g, " ").replace(/[.!?]$/, "")).filter(Boolean);

// ---------------------------------------------------------------- when it is used

const day = (vault: Vault, v: string | undefined, end: boolean): number | undefined => { const r = v ? vault.calendars.parse(v) : undefined; return r && !("error" in r) ? (end ? r.to : r.from) : undefined; };
export type WordTime = "used" | "later" | "gone";
/** Is it in use at this date: not yet known, or already forgotten? */
export function wordAt(vault: Vault, e: Entry, t: Cursor): WordTime {
  if (t === null) return "used";
  const a = day(vault, e.attested, false), b = day(vault, e.obsolete, false);
  return a !== undefined && t < a ? "later" : b !== undefined && t >= b ? "gone" : "used";
}

// ---------------------------------------------------------------- where it comes from

const everyWord = new WeakMap<object, Map<string, Word>>();
/** Every word in the world by id. One that goes through several languages is found in the oldest. */
function wordIndex(vault: Vault): Map<string, Word> {
  const stamp = wordsStamp(vault), had = everyWord.get(stamp);
  if (had) return had;
  const byId = new Map<string, Word>();
  for (const lang of languageIndex(vault).byPath.keys()) for (const w of lexicon(vault, lang)) if (w.lang === lang && (!byId.has(w.entry.id) || !inheritedWord(vault, lang, w.entry.id))) byId.set(w.entry.id, w);
  everyWord.set(stamp, byId);
  return byId;
}
export const findWord = (vault: Vault, id: string): Word | undefined => wordIndex(vault).get(id);

/** The word a reference means: in the language it names, or in this one. */
export function refWord(vault: Vault, r: WordRef, here: VaultPath): Word | undefined {
  if (!r.id) return undefined;
  const l = r.lang ? linkedNote(vault, r.lang) : here;
  return (l && wordIn(vault, l, r.id)) || findWord(vault, r.id);
}

export interface EtymologyNode { word?: Word; lang?: VaultPath; form: string; gloss?: string; attested?: string; kind?: EtymonKind; by?: string; text?: string; from: EtymologyNode[]; /** It comes from itself. */ loop?: boolean }
/** Where a word comes from, back to its roots. */
export function etymologyOf(vault: Vault, w: Word, seen: string[] = []): EtymologyNode {
  const e = w.entry, at: EtymologyNode = { word: w, lang: w.lang, form: e.form, gloss: e.senses[0]?.gloss, attested: e.attested, kind: e.etymon?.kind, by: e.etymon?.by, text: e.etymon?.text, from: [] };
  const key = `${w.lang}|${e.id}`;
  if (seen.includes(key)) return { ...at, loop: true };
  at.from = (e.etymon?.from ?? []).map((r) => {
    const x = refWord(vault, r, w.lang);
    return x ? etymologyOf(vault, x, [...seen, key]) : { lang: linkedNote(vault, r.lang), form: r.form ?? "?", from: [], ...(r.lang && !linkedNote(vault, r.lang) && { text: r.lang }) };
  });
  return at;
}

export interface DescendantNode { word: Word; kind: EtymonKind; into: DescendantNode[] }
/** The words that come from this one, in any language. */
export function descendantsOf(vault: Vault, of: Word | string, seen: string[] = []): DescendantNode[] {
  const w = typeof of === "string" ? findWord(vault, of) : of, out: DescendantNode[] = [];
  if (!w) return out;
  const key = `${w.lang}|${w.entry.id}`, been = [...seen, key];
  for (const x of childrenOf(vault).get(key) ?? []) if (!been.includes(`${x.lang}|${x.entry.id}`)) out.push({ word: x, kind: x.entry.etymon!.kind, into: descendantsOf(vault, x, been) });
  return out.sort((a, b) => (vault.get(a.word.lang)?.title ?? "").localeCompare(vault.get(b.word.lang)?.title ?? "") || byForm.compare(a.word.entry.form, b.word.entry.form));
}
const children = new WeakMap<object, Map<string, Word[]>>();
function childrenOf(vault: Vault): Map<string, Word[]> {
  const stamp = wordsStamp(vault), had = children.get(stamp);
  if (had) return had;
  const m = new Map<string, Word[]>();
  children.set(stamp, m);
  for (const lang of languageIndex(vault).byPath.keys()) for (const w of lexicon(vault, lang)) if (w.lang === lang && w.entry.etymon?.from) {
    // a dialect's version of a word that says no more of its origin than the word it is a version of
    if (w.base && !w.computed && w.entry.etymon.kind !== "inherited") continue;
    for (const k of new Set(w.entry.etymon.from.flatMap((r) => { const x = refWord(vault, r, lang); return x ? [`${x.lang}|${x.entry.id}`] : []; }))) { const l = m.get(k); if (l) l.push(w); else m.set(k, [w]); }
  }
  return m;
}

const langNamed = (vault: Vault, text: string): { lang: VaultPath; rest: string } | undefined => {
  const link = /^\[\[([^\]]+)\]\]\s*(.*)$/.exec(text);
  if (link) { const p = linkedNote(vault, `[[${link[1]}]]`); return p && languageIndex(vault).byPath.has(p) ? { lang: p, rest: link[2] } : undefined; }
  let best: { lang: VaultPath; rest: string; n: number } | undefined;
  for (const { note } of languageIndex(vault).byPath.values()) for (const name of [note.title, ...note.aliases]) if (fold(text).startsWith(fold(name)) && /^(\s|$)/.test(text.slice(name.length)) && name.length > (best?.n ?? 0)) best = { lang: note.path, rest: text.slice(name.length).trim(), n: name.length };
  return best;
};
/** A reference to a word by how it is written, `lafa` or `lafa (sea)` when several are. */
function refTo(vault: Vault, lang: VaultPath, text: string, here: VaultPath): WordRef {
  const m = /^(.*?)\s*(?:[("“]([^)"”]*)[)"”])?$/.exec(text.trim())!, form = m[1].trim(), like = lexicon(vault, lang).filter((w) => [w.entry.form, ...(w.entry.variants ?? [])].some((f) => f === form || fold(f).replace(/^-|-$/g, "") === fold(form).replace(/^-|-$/g, "")));
  const w = (m[2] && like.find((x) => x.entry.senses.some((s) => fold(s.gloss).includes(fold(m[2]))))) || like.find((x) => x.entry.form === form) || like[0];
  return drop({ id: w?.entry.id, lang: lang === here ? undefined : `[[${vault.get(lang)?.title}]]`, form: w?.entry.form ?? form });
}
/**
 * Where a word comes from, as people write it: `stan + ford`, `loan Thessan láfa`, `from Old Aldic hlaif`,
 * `calque Thessan …`, `coined by [[Queen Isra]]`, `sound`, `unknown`. Anything else is kept as a remark.
 */
export function parseEtymology(vault: Vault, lang: VaultPath, text: string): Etymon | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (/^(unknown|\?)$/i.test(t)) return { kind: "unknown" };
  if (/^(sound|onomatop\w*)$/i.test(t)) return { kind: "sound" };
  const coined = /^(?:coined|made up)(?:\s+by\s+(.+))?$/i.exec(t);
  if (coined) return drop({ kind: "coined", by: coined[1]?.trim() } as Etymon);
  const other = /^(from|inherited from|inherited|loan from|loan|borrowed from|calque of|calque|translated from|<|←)\s*(.+)$/i.exec(t), src = other && langNamed(vault, other[2]);
  if (other && src && src.rest) {
    const w = other[1].toLowerCase(), above = ancestors(vault, lang).includes(src.lang);
    return { kind: /calque|transl/.test(w) ? "calque" : /loan|borrow/.test(w) ? "loan" : /inherit/.test(w) || above ? "inherited" : "loan", from: [refTo(vault, src.lang, src.rest, lang)] };
  }
  if (/\S\s*\+\s*\S/.test(t)) {
    const from = t.split(/\s*\+\s*/).filter(Boolean).map((x) => { const l = langNamed(vault, x); return l?.rest ? refTo(vault, l.lang, l.rest, lang) : refTo(vault, lang, x, lang); });
    return { kind: from.some((r) => /^-|-$|['’]$/.test(r.form ?? "")) ? "derived" : "compound", from };
  }
  // `from stan by a > e | -ig`: formed as the grammar says
  const by = /^(?:from|<|←)\s*(\S+)\s+by\s+(.+)$/i.exec(t);
  if (by) { const r = refTo(vault, lang, by[1], lang); if (r.id) return { kind: "derived", from: [r], how: by[2].trim() }; }
  // `from stan`: a word of the language itself
  if (other && /^(from|<|←)$/i.test(other[1]) && !/\s/.test(other[2].trim())) { const r = refTo(vault, lang, other[2], lang); if (r.id) return { kind: "derived", from: [r] }; }
  return { kind: "other", text: t };
}
/** An etymology as text that reads back the same. */
export function etymologyText(vault: Vault, e: Etymon | undefined, here?: VaultPath): string {
  if (!e) return "";
  const word = (r: WordRef) => { const w = here ? refWord(vault, r, here) : r.id ? (r.lang ? refWord(vault, r, "") : findWord(vault, r.id)) : undefined, name = w && r.lang ? vault.get(w.lang)?.title : r.lang?.replace(/^\[\[|(\|.*)?\]\]$/g, ""); return [name, w?.entry.form ?? r.form ?? "?"].filter(Boolean).join(" "); };
  const from = (e.from ?? []).map(word);
  switch (e.kind) {
    case "inherited": return `inherited ${from.join(" + ")}`;
    case "loan": return `loan ${from.join(" + ")}`;
    case "calque": return `calque ${from.join(" + ")}`;
    case "compound": case "derived": return from.length === 1 ? `from ${from[0]}${e.how ? ` by ${e.how}` : ""}` : from.join(" + ");
    case "coined": return e.by ? `coined by ${e.by}` : "coined";
    case "sound": return "sound"; case "unknown": return "unknown";
    default: return e.text ?? "";
  }
}
function ancestors(vault: Vault, lang: VaultPath): VaultPath[] {
  const out: VaultPath[] = [];
  for (let level = [lang]; level.length; ) { level = level.flatMap((p) => { const n = vault.get(p); return n ? parentsOf(vault, n) : []; }).filter((p) => !out.includes(p) && p !== lang); out.push(...level); }
  return out;
}

// ---------------------------------------------------------------- what to look at

export const WORD_ISSUES = { sense: "No meaning yet", alike: "Sounds the same as another", gloss: "Same meaning as another", sounds: "Doesn't fit the language's sounds", etymology: "Where it comes from", rules: "Against its sound changes", grammar: "Its forms", dates: "Dates" } as const;
export type WordIssueKind = keyof typeof WORD_ISSUES;
export interface WordIssue { id: string; kind: WordIssueKind; message: string }

/** Things worth a look, none of which stops anything. */
export function lexiconIssues(vault: Vault, lang: VaultPath): WordIssue[] {
  const words = lexicon(vault, lang), s = languageSounds(vault, lang), out: WordIssue[] = [], p = s.phonology, able = !!p?.inventory.length, symbols = new Set(p?.inventory.map((x) => x.symbol)), rules = able && compileSounds(p!).templates.length > 0;
  const say = (w: Word, kind: WordIssueKind, message: string) => { if (w.own) out.push({ id: w.entry.id, kind, message }); };
  const known = affixesOf(vault, lang);
  const heard = new Map<string, Word[]>(), meant = new Map<string, Word[]>(), add = (m: Map<string, Word[]>, k: string, w: Word) => { const l = m.get(k); if (l) { if (!l.includes(w)) l.push(w); } else m.set(k, [w]); };
  const span = (path: VaultPath) => { const n = vault.get(path); return n ? vault.time.noteTime(n) : undefined; };
  for (const w of words) {
    const e = w.entry, said = saidOf(s, e), pos = e.pos ?? "";
    if (!e.senses.some((x) => x.gloss)) say(w, "sense", "It has no meaning yet");
    add(heard, `${pos}|${said?.sure ? said.word.join(" ") : fold(e.form)}`, w);
    for (const x of e.senses) for (const g of wholeGloss(x.gloss)) add(meant, `${pos}|${g}`, w);
    if (able && w.own && e.pos !== "aff" && e.pos !== "phr" && !/[\s-]/.test(e.form)) {
      if (!said) say(w, "sounds", `The spelling rules can't read "${e.form}": give its sounds, or change the rules`);
      else {
        const strange = [...new Set(said.word.filter((x) => !symbols.has(x)))];
        if (strange.length) say(w, "sounds", `${strange.join(", ")} ${strange.length > 1 ? "aren't" : "isn't"} among its sounds`);
        else if (rules) for (const m of wordIssues(p!, said.word).slice(0, 1)) say(w, "sounds", m);
      }
    }
    for (const r of e.etymon?.from ?? []) {
      const from = refWord(vault, r, w.lang);
      if (r.id && !from) say(w, "etymology", `The word it comes from, ${r.form ?? r.id}, is gone`);
      else if (!r.id && r.lang && !linkedNote(vault, r.lang)) say(w, "etymology", `There is no language ${r.lang}`);
      else if (!r.id && (r.lang || e.etymon!.kind !== "other") && !known.has(fold(r.form ?? ""))) say(w, "etymology", `${r.form ?? "What it comes from"} isn't in ${r.lang ? r.lang.replace(/^\[\[|(\|.*)?\]\]$/g, "") : "the lexicon"} yet`);
      const a = day(vault, e.attested, true), src = linkedNote(vault, r.lang), t = src && span(src);
      if (a !== undefined && t && e.etymon!.kind === "loan" && ((t.dated && Number.isFinite(t.from) && a < t.from) || a > t.to + 1)) say(w, "dates", `It is borrowed ${a < t.from ? "before" : "after"} ${vault.get(src)!.title} was spoken`);
      const f = from && day(vault, from.entry.attested, false);
      if (a !== undefined && f !== undefined && a < f) say(w, "dates", `It is older than ${from!.entry.form}, which it comes from`);
    }
    if (w.own && w.base && !w.computed && !e.locked && stageOf(vault, lang)?.evolves) {
      if (e.form === w.base.form) say(w, "rules", "The sound changes give this form by now: it needn't be typed");
      else { const a = segment(e.form.toLowerCase()), b = segment(w.base.form.toLowerCase()), far = formDistance({ pieces: [a.map((x) => ({ s: x }))], open: [false, false], capital: false }, { pieces: [b.map((x) => ({ s: x }))], open: [false, false], capital: false }); if (far > 2 && far * 2 > b.length) say(w, "rules", `Far from ${w.base.form}, which the sound changes give`); }
    }
    for (const x of e.senses) for (const k of ["since", "until"] as const) if (x[k] && day(vault, x[k], false) === undefined) say(w, "dates", `${x[k]} isn't a date`);
    if (w.own) for (const m of wordGrammarIssues(vault, lang, e)) say(w, "grammar", m);
    if (e.etymon?.from?.length && loops(etymologyOf(vault, { ...w, entry: e }))) say(w, "etymology", "It comes from itself");
    for (const k of ["attested", "obsolete"] as const) if (e[k] && day(vault, e[k], false) === undefined) say(w, "dates", `${e[k]} isn't a date`);
    const a = day(vault, e.attested, false), b = day(vault, e.obsolete, false);
    if (a !== undefined && b !== undefined && b < a) say(w, "dates", "It is forgotten before it is first used");
  }
  const others = (l: Word[], w: Word) => l.filter((x) => x !== w).slice(0, 3).map((x) => `${x.entry.form}${x.entry.senses[0]?.gloss ? ` "${x.entry.senses[0].gloss}"` : ""}`).join(", ");
  for (const l of heard.values()) if (l.length > 1) for (const w of l) say(w, "alike", `Sounds the same as ${others(l, w)}`);
  for (const l of meant.values()) if (l.length > 1) for (const w of l) if (!heard.get(`${w.entry.pos ?? ""}|${fold(w.entry.form)}`)?.some((x) => x !== w && l.includes(x))) say(w, "gloss", `Means the same as ${others(l, w)}: a synonym, or twice the same?`);
  return out;
}
const loops = (n: EtymologyNode): boolean => !!n.loop || n.from.some(loops);

// ---------------------------------------------------------------- word notes

/** Notes about a word: `type: word`, with the word's id as `entry`. */
export function wordNotes(vault: Vault): Map<string, NoteRecord> {
  const c = noted.get(vault);
  if (c?.version === vault.version) return c.byId;
  const byId = new Map<string, NoteRecord>();
  for (const n of vault.notes.values()) if (n.type === "word" && typeof n.data.entry === "string" && !byId.has(n.data.entry.trim())) byId.set(n.data.entry.trim(), n);
  noted.set(vault, { version: vault.version, byId });
  return byId;
}
/** The note about this language's word; a word that came down has one in each language that wrote one. */
export function wordNote(vault: Vault, w: Word): NoteRecord | undefined {
  const n = wordNotes(vault).get(w.entry.id);
  if (!n) return undefined;
  const all = [...vault.notes.values()].filter((x) => x.type === "word" && typeof x.data.entry === "string" && x.data.entry.trim() === w.entry.id), of = (x: NoteRecord) => linkedNote(vault, x.data.lang), s = stageOf(vault, w.lang);
  return all.find((x) => of(x) === w.lang) ?? all.find((x) => !of(x)) ?? (s?.dialect && !s.evolves ? all.find((x) => of(x) === s.up) : undefined);
}
const noted = new WeakMap<Vault, { version: number; byId: Map<string, NoteRecord> }>();

const fileName = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, "").replace(/^[.\s-]+|[.\s-]+$/g, "") || "word";
/** Give a word a note of its own, beside its language, making the `word` type when the world has none. */
export function wordNoteMutations(vault: Vault, w: Word): { path: VaultPath; ms: Mutation[] } {
  const lang = vault.get(w.lang)!, e = w.entry, dir = (lang.folder ? lang.folder + "/" : "") + "Words/";
  let name = fileName(e.form), i = 1;
  const base = name, used = (x: string) => !!vault.resolve(x) || vault.get(`${dir}${x}.md`) !== undefined;
  while (used(name)) name = i++ === 1 ? `${base} (${fileName(lang.title)})` : `${base} (${fileName(lang.title)} ${i})`;
  let text = "---\ntype: word\n---\n";
  for (const [k, v] of Object.entries({ lang: `[[${lang.title}]]`, entry: e.id, gloss: e.senses[0]?.gloss, secret: e.secret || vault.isSecret(lang) || undefined })) if (v !== undefined && v !== "") text = setProperty(text, k, v);
  const path = `${dir}${name}.md`;
  return { path, ms: [...(vault.schemas.has("word") ? [] : [{ kind: "create" as const, path: `${TYPES_FOLDER}/word.yaml`, text: STARTER_SCHEMAS.word }]), { kind: "create", path, text: `${text}# ${e.form}\n\n` }] };
}
/** Keep the gloss on a word's note as it is in the lexicon; a word that becomes secret takes its note along. */
export function wordNoteSync(vault: Vault, put: Entry[], lang?: VaultPath): Mutation[] {
  const notes = wordNotes(vault);
  return put.flatMap((e): Mutation[] => {
    const w = lang ? wordIn(vault, lang, e.id) : undefined, n = w ? wordNote(vault, w) : notes.get(e.id), g = e.senses[0]?.gloss;
    return n ? [...(g && n.data.gloss !== g ? [{ kind: "setProperty" as const, path: n.path, key: "gloss", value: g }] : []), ...(e.secret && n.data.secret !== true ? [{ kind: "setProperty" as const, path: n.path, key: "secret", value: true }] : [])] : [];
  });
}
