/**
 * A first draft of a phrase in a language (LANGUAGES.md §13.3): words found by meaning, put in the order the
 * grammar gives and in the forms its tables have. It reads short plain English (someone does something to
 * something, somewhere), and says what it left out or couldn't find. The author goes on from there.
 */
import type { Cursor } from "../time.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { formAt } from "./evolve.ts";
import { wordsFor } from "./family.ts";
import { glossLine, glossOf, glossText, type GlossSentence, type GlossToken } from "./gloss.ts";
import { paradigms, readGrammar, type FormCell } from "./grammar.ts";
import { lexicon, type Word } from "./lexicon.ts";
import { englishNumber, readNumber, sayNumber } from "./numbers.ts";

type Kind = "noun" | "adj" | "verb" | "prep" | "pron" | "num" | "adv" | "conj" | "name";
export interface Piece {
  /** Where it stands in the English, to choose another word for it. */
  at: number;
  /** The English, and the meaning looked for. */
  en: string; meaning: string; kind: Kind;
  text: string; gloss: string;
  word?: Word; choices: Word[];
  state: "word" | "name" | "number" | "missing";
}
export interface Translation { pieces: Piece[]; text: string; /** The lines of a `gloss` block. */ block: string; /** What was left out or changed, in words. */ notes: string[]; missing: { at: number; meaning: string; kind: Kind }[] }

// ---------------------------------------------------------------- English

const ODD: Record<string, string> = Object.fromEntries("men man,women woman,children child,feet foot,teeth tooth,geese goose,mice mouse,oxen ox,wolves wolf,lives life,knives knife,leaves leaf,thieves thief,halves half,wives wife,loaves loaf,elves elf,dwarves dwarf,people people".split(",").map((x) => x.split(" ") as [string, string]));
const PAST: Record<string, string> = Object.fromEntries("was be,were be,went go,came come,saw see,knew know,ate eat,drank drink,gave give,took take,made make,said say,told tell,held hold,sang sing,swore swear,fought fight,slew slay,rode ride,ran run,stood stand,sat sit,slept sleep,spoke speak,wrote write,broke break,built build,burnt burn,bought buy,brought bring,caught catch,chose choose,drew draw,drove drive,fell fall,felt feel,found find,flew fly,forgot forget,grew grow,had have,heard hear,hid hide,kept keep,led lead,left leave,lost lose,met meet,paid pay,rose rise,sent send,shone shine,sought seek,sold sell,stole steal,struck strike,taught teach,thought think,threw throw,wore wear,won win,died die,lay lie,did do,bore bear,began begin,sank sink,swam swim,woke wake".split(",").map((x) => x.split(" ") as [string, string]));
const PRESENT: Record<string, string> = { is: "be", are: "be", am: "be", has: "have", does: "do", goes: "go", dies: "die", lies: "lie" };
interface Pron { en: string; person: string; number: "sg" | "pl"; owner?: boolean; object?: boolean }
const PRONOUNS: Record<string, Pron> = {
  i: { en: "i", person: "1", number: "sg" }, me: { en: "i", person: "1", number: "sg", object: true }, my: { en: "i", person: "1", number: "sg", owner: true }, we: { en: "we", person: "1", number: "pl" }, us: { en: "we", person: "1", number: "pl", object: true }, our: { en: "we", person: "1", number: "pl", owner: true },
  you: { en: "you", person: "2", number: "sg" }, thou: { en: "you", person: "2", number: "sg" }, your: { en: "you", person: "2", number: "sg", owner: true }, he: { en: "he", person: "3", number: "sg" }, him: { en: "he", person: "3", number: "sg", object: true }, his: { en: "he", person: "3", number: "sg", owner: true },
  she: { en: "she", person: "3", number: "sg" }, her: { en: "she", person: "3", number: "sg", object: true }, it: { en: "it", person: "3", number: "sg" }, its: { en: "it", person: "3", number: "sg", owner: true }, they: { en: "they", person: "3", number: "pl" }, them: { en: "they", person: "3", number: "pl", object: true }, their: { en: "they", person: "3", number: "pl", owner: true },
  who: { en: "who", person: "3", number: "sg" }, what: { en: "what", person: "3", number: "sg" },
};
/** Prepositions, and the cases that can stand for them. */
const PREPS: Record<string, string[]> = { of: ["gen"], to: ["all", "dat"], for: ["dat"], with: ["com", "ins"], by: ["ins", "loc"], in: ["loc", "ess"], on: ["loc"], at: ["loc"], from: ["abl"], into: ["all"], over: [], under: [], through: [], against: [], between: [], before: [], after: [], without: [], near: ["loc"], behind: [], around: [], across: [], above: [], below: [], beyond: [], until: [], upon: ["loc"], beside: [], towards: ["all"], among: [] };
const CONJ = new Set(["and", "or", "but"]);
const DET = new Set(["the", "a", "an"]);
const DO = new Set(["do", "does", "did"]);
/** Common words of a kind that can't be seen from where they stand. */
const ADVERBS = new Set("not never always now then here there again soon today still often forever together away".split(" "));
const ADJECTIVES = new Set("great small new old big little long short good bad evil red black white green grey blue golden high low deep dark bright cold warm hot holy young strong weak dead wise true false free full empty broad sweet bitter sharp heavy light rich poor sacred ancient eternal last first many few all every no other same".split(" "));

/** What an English word could be a form of, itself first. */
function bases(w: string): { base: string; plural?: boolean; past?: boolean }[] {
  if (PRESENT[w]) return [{ base: PRESENT[w] }];
  const out: { base: string; plural?: boolean; past?: boolean }[] = [{ base: w }];
  if (ODD[w]) out.push({ base: ODD[w], plural: true });
  if (PAST[w]) out.unshift({ base: PAST[w], past: true });
  if (/ies$/.test(w)) out.push({ base: w.replace(/ies$/, "y"), plural: true });
  if (/(s|x|z|ch|sh)es$/.test(w)) out.push({ base: w.slice(0, -2), plural: true });
  if (w.length > 3 && /[^su]s$/.test(w)) out.push({ base: w.slice(0, -1), plural: true });
  if (/ied$/.test(w)) out.push({ base: w.replace(/ied$/, "y"), past: true });
  if (/ed$/.test(w)) { out.push({ base: w.slice(0, -2), past: true }, { base: w.slice(0, -1), past: true }); if (/([^aeiou])\1ed$/.test(w)) out.push({ base: w.slice(0, -3), past: true }); }
  if (/ing$/.test(w) && w.length > 5) { out.push({ base: w.slice(0, -3) }, { base: w.slice(0, -3) + "e" }); if (/([^aeiou])\1ing$/.test(w)) out.push({ base: w.slice(0, -4) }); }
  return out;
}

const KINDS: Record<string, Kind> = { n: "noun", name: "name", v: "verb", adj: "adj", adv: "adv", prep: "prep", post: "prep", conj: "conj", pron: "pron", num: "num" };
interface Item { at: number; en: string; meaning: string; kind: Kind; words: Word[]; /** All of its kinds, for a word that can be two things. */ could: Set<Kind>; plural?: boolean; past?: boolean; future?: boolean; pron?: Pron; owns?: boolean; det?: string; number?: number; end?: string }

// ---------------------------------------------------------------- in the language

interface Group { det?: string; adjs: Item[]; num?: Item; owner?: Group; ownerPron?: Item; head?: Item; prep?: Item; also: { conj: Item; g: Group }[] }

export function translate(vault: Vault, lang: VaultPath, phrase: string, o: { t?: Cursor; choose?: Record<number, string> } = {}): Translation {
  const t = o.t ?? null, notes: string[] = [], title = vault.get(lang)?.title ?? lang, ty = readGrammar(vault, lang)?.grammar.typology ?? {};
  const find = (meaning: string) => wordsFor(vault, lang, meaning, t).map((x) => x.word);
  const all = lexicon(vault, lang), affix = new Set(all.filter((w) => w.entry.pos === "aff").map((w) => w.entry.id));

  // the words of titles, to know a name at the start of a sentence
  let titles: Set<string> | undefined;
  const named = () => (titles ??= new Set([...vault.notes.values()].filter((n) => ["character", "place", "faction"].some((x) => vault.schemas.isA(n.type, x))).flatMap((n) => [n.title, ...n.aliases].join(" ").split(/[^\p{L}'-]+/u).filter((x) => /^\p{Lu}/u.test(x)).map((x) => x.toLowerCase()))));

  // ---- read the English
  const raw = [...phrase.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*['’]?|[.,;:!?]/gu)].map((m) => m[0].replace(/’/g, "'")), items: Item[] = [];
  const lower = raw.map((x) => x.toLowerCase());
  let future = false, pastDo = false, pendingDet: string | undefined;
  for (let i = 0; i < raw.length; ) {
    if (/^[.,;:!?]$/.test(raw[i])) { const last = items.at(-1); if (last) last.end = raw[i]; i++; continue; }
    const w = lower[i];
    if (DET.has(w)) { pendingDet = w === "the" ? "the" : "a"; i++; continue; }
    if ((w === "will" || w === "shall") && i > 0) { future = true; i++; continue; }
    if (DO.has(w) && items.length && lower[i + 1] === "not") { pastDo = w === "did"; i++; continue; }
    const put = (it: Omit<Item, "at" | "could"> & { could?: Set<Kind> }) => { items.push({ at: i, could: it.could ?? new Set([it.kind]), ...it, ...(pendingDet && { det: pendingDet }) }); pendingDet = undefined; };
    // the longest phrase the lexicon has a word for
    let n = 0, words: Word[] = [], hit: ReturnType<typeof bases>[number] | undefined, owns = false, meaning = w;
    if (!(PRONOUNS[w] && !/^(who|what)$/.test(w)) && !(w in PREPS && w === "of")) for (let k = Math.min(4, raw.length - i); k > 0 && !n; k--) {
      if (raw.slice(i, i + k).some((x) => /^[.,;:!?]$/.test(x))) continue;
      const part = lower.slice(i, i + k), end = part.at(-1)!, own = /'s?$/.test(end) && k === 1, clean = own ? end.replace(/'s?$/, "") + (end.endsWith("s'") ? "s" : "") : end;
      for (const b of [...bases(clean), ...(k > 1 ? bases(part[0]).map((x) => ({ ...x, base: [x.base, ...part.slice(1)].join(" "), whole: true })) : [])]) {
        const m = "whole" in b ? b.base : [...part.slice(0, -1), b.base].join(" "), found = find(m).filter((x) => !affix.has(x.entry.id));
        if (found.length) { n = k; words = found; hit = b; owns = own; meaning = m; break; }
      }
    }
    const pron = PRONOUNS[w], num = readNumber(w);
    if (pron && !n) { const found = find(pron.en); put({ en: raw[i], meaning: pron.en, kind: "pron", words: found, pron }); i++; continue; }
    if (num !== undefined && !words.some((x) => x.entry.pos === "num")) { put({ en: raw[i], meaning: englishNumber(num), kind: "num", words: [], number: num }); i++; continue; }
    if (n) {
      const could = new Set(words.map((x) => KINDS[x.entry.pos ?? ""] ?? "noun")), kind = w in PREPS && could.has("prep") ? "prep" : CONJ.has(w) ? "conj" : [...could][0];
      put({ en: raw.slice(i, i + n).join(" "), meaning, kind, words, could, ...(hit!.plural && { plural: true }), ...((hit!.past || pastDo) && could.has("verb") && { past: true }), ...(owns && { owns: true }), ...(pron && { pron }), ...(num !== undefined && { number: num }) });
      if (could.has("verb") && pastDo) pastDo = false;
      i += n;
      continue;
    }
    if (w in PREPS || CONJ.has(w)) { put({ en: raw[i], meaning: w, kind: w in PREPS ? "prep" : "conj", words: [] }); i++; continue; }
    if (ADVERBS.has(w) || ADJECTIVES.has(w)) { put({ en: raw[i], meaning: w, kind: ADVERBS.has(w) ? "adv" : "adj", words: [] }); i++; continue; }
    // a name keeps its form: a note's, or a capital in the middle of a sentence
    const bare = raw[i].replace(/'s?$/, ""), own = bare !== raw[i], many = [3, 2, 1].find((k) => vault.resolve(raw.slice(i, i + k).join(" ").replace(/'s?$/, "")) && /^\p{Lu}/u.test(raw[i]));
    if (many || (/^\p{Lu}/u.test(raw[i]) && ((i > 0 && !/[.!?]/.test(raw[i - 1])) || named().has(bare.toLowerCase())))) { const k = many ?? 1, s = raw.slice(i, i + k).join(" "); put({ en: s.replace(/'s?$/, ""), meaning: s.replace(/'s?$/, ""), kind: "name", words: [], ...((own || /'s?$/.test(s)) && { owns: true }) }); i += k; continue; }
    const b = bases(bare.toLowerCase()), best = PAST[w] || PRESENT[w] ? b[0] : b.find((x) => x.plural) ?? b.find((x) => x.past && x.base.length > 2) ?? b[0];
    put({ en: raw[i], meaning: best.base, kind: "noun", words: [], could: new Set<Kind>(["noun", "adj", "verb", "adv"]), ...(best.plural && { plural: true }), ...(best.past && { past: true }), ...(own && { owns: true }) });
    i++;
  }

  // ---- which of the things it could be each word is
  const opens = (it: Item | undefined) => !!it && (!!it.det || !!it.owns || it.kind === "pron" || it.kind === "num" || it.kind === "name" || it.kind === "adj" || it.could.has("noun"));
  let subject = false, verb = false;
  items.forEach((it, i) => {
    const next = it.end ? undefined : items[i + 1], fresh = i === 0 || !!items[i - 1].end;
    if (fresh && i > 0 && /[.!?;]/.test(items[i - 1].end!)) subject = verb = false;
    if (it.could.size > 1) {
      const plainVerb = it.could.has("verb") && !verb && !it.det && !it.owns && subject && items[i - 1].kind !== "prep" && items[i - 1].kind !== "adj" && !items[i - 1].pron?.owner && !items[i - 1].owns;
      it.kind = plainVerb && (it.past || !(next && !it.words.length && next.kind === "verb")) ? "verb"
        : it.could.has("adj") && next && !next.det && !next.owns && next.kind !== "prep" && next.kind !== "conj" && next.kind !== "verb" && (it.words.length > 0 || !!it.det || verb || items[i - 1]?.kind === "prep") && (next.could.has("noun") || next.kind === "adj") && !(next.could.has("verb") && !next.could.has("adj") && !next.words.some((x) => x.entry.pos === "n") && next.words.length) && !(it.could.has("noun") && !it.words.some((x) => x.entry.pos === "adj") && next.could.has("verb")) ? "adj"
          : it.could.has("noun") ? "noun" : it.could.has("verb") && !verb && !it.det ? "verb" : [...it.could][0];
    }
    if (it.kind === "verb") verb = true;
    else if (opens(it) && items[i - 1]?.kind !== "prep") subject = true;
    if (it.kind !== "noun" && it.kind !== "name") delete it.plural;
    if (it.kind === "conj" && verb && !it.end) { const rest = items.slice(i + 1), stop = rest.findIndex((x) => x.end), clause = stop < 0 ? rest : rest.slice(0, stop + 1); if (clause.length > 2 && clause.slice(1).some((x) => x.could.has("verb") && (x.words.length || x.past))) { items[i - 1].end ??= ""; subject = verb = false; } }
  });

  // ---- forms
  const choose = (it: Item): Word | undefined => { const pool = it.words, said = o.choose?.[it.at]; return pool.find((w) => w.entry.id === said) ?? pool.find((w) => (KINDS[w.entry.pos ?? ""] ?? "noun") === it.kind) ?? pool[0]; };
  const pieces: Piece[] = [];
  const capital = (s: string) => s.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase());
  /** The form of a word that fits what is asked for: for each axis the first of the wanted values it has. */
  const inForm = (w: Word, want: Record<string, string[]>): { form: string; cell?: FormCell } => {
    const plain = formAt(vault, lang, w.entry.id, t)?.form ?? w.entry.form;
    let best: { cell: FormCell; score: number } | undefined;
    for (const p of paradigms(vault, lang, w, t)) {
      const picks = p.axes.map((a) => { const asked = want[a.id] ?? DEFAULTS[a.id] ?? [], v = asked.map((x) => a.values.find((y) => y.id === x)).find(Boolean) ?? a.values[0]; return { v, met: !!want[a.id] && asked.includes(v?.id ?? "") }; });
      const cell = p.cells.find((c) => c.key === picks.map((x) => x.v?.id).join(".")), score = picks.filter((x) => x.met).length;
      if (cell?.form && (!best || score > best.score)) best = { cell, score };
    }
    return best ? { form: best.cell.form, cell: best.cell } : { form: plain };
  };
  const cases = (c: string): string[] => ({ subj: transitive && ty.alignment === "ergative" ? ["erg", "nom", "abs"] : ["nom", "abs"], obj: ty.alignment === "ergative" ? ["abs", "acc", "obl"] : ["acc", "obl", "abs"], gen: ["gen", "obl", "nom"] } as Record<string, string[]>)[c] ?? [c, "dat", "obl", "acc", "nom"];
  let transitive = false;
  const say = (it: Item, want: Record<string, string[]> = {}): Piece => {
    const base = { at: it.at, en: it.en, meaning: it.meaning, kind: it.kind, choices: it.words };
    if (it.kind === "name") return { ...base, text: it.en, gloss: it.en.replace(/\s+/g, "."), state: "name" };
    const w = choose(it);
    if (!w && it.number !== undefined) { const s = sayNumber(vault, lang, it.number, t); if (s.text) return { ...base, text: s.text, gloss: s.text.split(" ").length > 1 ? "" : String(it.number), state: "number" }; }
    if (!w) return { ...base, text: `[${it.meaning}]`, gloss: "?", state: "missing" };
    const { form, cell } = inForm(w, want), way = { word: w, cells: cell ? [{ table: "", cell }] : [], tags: cell && form !== (formAt(vault, lang, w.entry.id, t)?.form ?? w.entry.form) ? cell.values.map((v) => v.gloss) : [] };
    return { ...base, word: w, text: form, gloss: glossOf(vault, lang, way, form, t), state: "word" };
  };

  // ---- groups of words
  const groupsOf = (its: Item[]): Group[] => {
    const out: Group[] = [];
    let g: Group = { adjs: [], also: [] }, conj: Item | undefined;
    const has = (x: Group) => x.head || x.adjs.length || x.num || x.ownerPron || x.owner || x.prep;
    const done = () => { if (has(g)) { const into = out.at(-1); if (conj && into) into.also.push({ conj, g }); else out.push(g); } conj = undefined; g = { adjs: [], also: [] }; };
    let of = false;
    const close = () => { if (of && out.length && g.head) { const owner = g, into = out.at(-1)!, target = into.also.at(-1)?.g ?? into; if (!target.owner && target.head) { target.owner = owner; g = { adjs: [], also: [] }; of = false; return; } } of = false; done(); };
    for (const it of its) {
      if (it.kind === "prep") { if (g.head) close(); else if (has(g)) close(); if (it.meaning === "of" && out.at(-1)?.head) of = true; else g.prep = it; continue; }
      if (it.kind === "conj") { close(); conj = it; continue; }
      if (it.det && g.head) close();
      if (it.det) g.det = it.det;
      if (it.pron?.owner) { if (g.head) close(); g.ownerPron = it; continue; }
      if (it.owns) { if (g.head) close(); const owner: Group = { adjs: g.adjs, num: g.num, det: g.det, head: it, also: [], ...(g.ownerPron && { ownerPron: g.ownerPron }) }; g = { adjs: [], also: [], owner, ...(g.prep && { prep: g.prep }) }; continue; }
      if (it.kind === "adj") { if (g.head) close(); g.adjs.push(it); }
      else if (it.kind === "num") { if (g.head) close(); g.num = it; }
      else { if (g.head) { if (conj || of) close(); else done(); } g.head = it; }
    }
    close();
    return out;
  };
  const article = (g: Group): Piece[] => {
    if (!g.det || !g.head) return [];
    const wanted = ty.articles === "both" || (ty.articles === "the" && g.det === "the"), w = wanted ? find(g.det)[0] : undefined;
    return w ? [say({ at: -1, en: g.det, meaning: g.det, kind: "adj", words: [w], could: new Set() })] : [];
  };
  const place = (g: Group, role: string): Piece[] => {
    const plural = g.head?.plural || (g.num && (g.num.number ?? 2) !== 1) || g.head?.pron?.number === "pl", number = g.also.length ? [plural ? "pl" : "sg"] : [plural ? "pl" : "sg"], c = cases(role), gender = g.head && choose(g.head)?.entry.class?.toLowerCase().split(/[\s,]+/);
    const want = { case: c, number, ...(g.head?.pron && { person: [g.head.pron.person] }), ...(gender && { gender }), definiteness: [g.det === "the" ? "def" : "indf"] };
    const adjs = g.adjs.map((a) => say(a, { case: c, number, ...(gender && { gender }), definiteness: want.definiteness, degree: ["pos"] })), num = g.num ? [say(g.num, { case: c, ...(gender && { gender }) })] : [];
    const head = g.head ? [say(g.head, want)] : [], core = ty.adjectives === "after" ? [...num, ...head, ...adjs] : [...num, ...adjs, ...head];
    const owner = g.owner ? place(g.owner, "gen") : g.ownerPron ? [ownerWord(g.ownerPron)] : [];
    if (g.owner && !hasCase("gen", g.owner)) { const of = find("of")[0]; if (of) { const p = say({ at: -2, en: "of", meaning: "of", kind: "prep", words: [of], could: new Set() }); owner.splice(ty.adpositions === "after" ? owner.length : 0, 0, p); } }
    const before = ty.owners !== "after", own = before ? [...owner, ...core] : [...core, ...owner];
    const out = [...(g.owner && before ? [] : article(g)), ...own];
    for (const x of g.also) out.push(...withPrep({ ...x.g, prep: x.g.prep }, role, x.conj));
    return out;
  };
  const ownerWord = (it: Item): Piece => { const mine = find(it.en.toLowerCase()); return say({ ...it, words: mine.length ? mine : it.words }, { case: cases("gen"), number: [it.pron!.number], person: [it.pron!.person] }); };
  const hasCase = (c: string, g: Group) => { const w = g.head && choose(g.head); return !!w && paradigms(vault, lang, w, t).some((p) => p.axes.some((a) => a.id === "case" && a.values.some((v) => v.id === c))); };
  const withPrep = (g: Group, role: string, conj?: Item): Piece[] => {
    const first = conj ? [say(conj)] : [];
    if (!g.prep) return [...first, ...place(g, role)];
    const byCase = g.prep.words.length ? undefined : PREPS[g.prep.meaning]?.find((c) => hasCase(c, g)), p = byCase ? undefined : say(g.prep);
    if (byCase) notes.push(`"${g.prep.en}" is said by the form of the word after it`);
    const rest = place({ ...g, prep: undefined }, byCase ?? "prep");
    return [...first, ...(p ? (ty.adpositions === "after" ? [...rest, p] : [p, ...rest]) : rest)];
  };

  // ---- each part of the sentence in its place
  const clauses: { its: Item[]; end: string }[] = [];
  let cur: Item[] = [];
  for (const it of items) { cur.push(it); if (it.end !== undefined && (it.end !== "," || cur.some((x) => x.kind === "verb"))) { clauses.push({ its: cur, end: it.end }); cur = []; } }
  if (cur.length) clauses.push({ its: cur, end: "" });
  const sentence: { p: Piece; after: string }[] = [];
  for (const c of clauses) {
    const its = [...c.its], out: Piece[] = [];
    while (its[0]?.kind === "conj") out.push(say(its.shift()!));
    const v = its.findIndex((x) => x.kind === "verb"), adv = its.filter((x) => x.kind === "adv" || x.meaning === "not"), plain = (xs: Item[]) => xs.filter((x) => !adv.includes(x) && x.kind !== "verb");
    if (v < 0) for (const [i, g] of groupsOf(its.filter((x) => !adv.includes(x))).entries()) out.push(...withPrep(g, i ? "obj" : "subj")); 
    else {
      const left = groupsOf(plain(its.slice(0, v))), right = groupsOf(plain(its.slice(v + 1))), subj = left.filter((g) => !g.prep), obj = right.filter((g) => !g.prep), rest = [...left, ...right].filter((g) => g.prep), be = its[v].meaning === "be";
      transitive = obj.length > 0 && !be;
      const who = subj.at(-1), pron = who?.head?.pron, drop = ty.pronouns === "dropped" && subj.length === 1 && !!pron && !who!.also.length && !/^(who|what)$/.test(pron.en);
      if (drop) notes.push(`"${who!.head!.en}" is left out: the language drops it when it is clear`);
      const number = who && (who.also.length || who.head?.plural || pron?.number === "pl" || (who.num && who.num.number !== 1)) ? "pl" : "sg", command = !subj.length;
      const S = drop ? [] : subj.flatMap((g) => withPrep(g, "subj")), O = obj.flatMap((g) => withPrep(g, be ? "subj" : "obj")), X = rest.flatMap((g) => withPrep(g, "prep"));
      const tense = its[v].past ? ["pst", "rem"] : future ? ["fut", "npst", "prs"] : ["prs", "npst"], V: Piece[] = [];
      for (const x of its.filter((y) => y.kind === "verb")) {
        if (x.meaning === "be" && !x.words.length) { notes.push(`${title} has no word for "be", so it is left out`); continue; }
        V.push(say(x, { tense, person: [pron?.person ?? (command ? "2" : "3")], number: [number], mood: command ? ["imp", "ind"] : ["ind"], form: [] }));
      }
      const A = adv.map((x) => say(x)), order = (ty.order && ty.order !== "free" ? ty.order : "SVO").split(""), verbFirst = order.indexOf("V") < order.indexOf("O");
      for (const k of order) out.push(...(k === "S" ? S : k === "O" ? (verbFirst ? O : [...X, ...O]) : verbFirst ? [...A, ...V] : [...A, ...V]));
      if (verbFirst) out.push(...X);
      if (future && !paradigmHas(its[v], "fut")) notes.push(`${title} has no future form; the present stands for it`);
    }
    out.forEach((p, i) => sentence.push({ p, after: i === out.length - 1 ? c.end : "" }));
  }
  function paradigmHas(it: Item, value: string) { const w = choose(it); return !w || paradigms(vault, lang, w, t).some((p) => p.axes.some((a) => a.values.some((x) => x.id === value))); }

  if (phrase.trim() && !ty.order && sentence.length > 1) notes.push(`the grammar of ${title} doesn't say the order of a sentence, so it is as in English`);
  if (sentence.length && /^\p{Lu}/u.test(phrase.trim()) && sentence[0].p.state !== "missing") sentence[0].p = { ...sentence[0].p, text: capital(sentence[0].p.text) };
  for (const s of sentence) pieces.push(s.p);
  const text = sentence.map((s) => s.p.text + s.after).join(" ");
  const tokens = sentence.flatMap((s): GlossToken[] => { const own = s.p.gloss ? [{ text: s.p.text, before: "", after: "", ways: [], gloss: s.p.gloss, state: "typed" as const }] : glossLine(vault, lang, s.p.text, undefined, t); return own.map((x, i) => (i === own.length - 1 ? { ...x, after: s.after } : x)); });
  const g: GlossSentence = { tokens, ...(phrase.trim() && { translation: phrase.trim().replace(/"/g, "'") }) };
  return { pieces, text, block: tokens.length ? glossText(g) : "", notes: [...new Set(notes)], missing: pieces.filter((p) => p.state === "missing").map(({ at, meaning, kind }) => ({ at, meaning, kind })) };
}
/** Values taken when nothing asks for others. */
const DEFAULTS: Record<string, string[]> = { case: ["nom", "abs"], number: ["sg"], tense: ["prs", "npst"], aspect: ["ipfv", "pfv"], mood: ["ind"], voice: ["act"], degree: ["pos"], polarity: ["aff"], person: ["3"], politeness: ["fam"], form: ["inf"] };
