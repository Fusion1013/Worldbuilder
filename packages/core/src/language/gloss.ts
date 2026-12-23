/**
 * Sentences in a language, word by word (LANGUAGES.md §8.6): `gloss` blocks in notes, whose glosses come
 * from the lexicon and the tables of forms; texts; `wb-paradigm` blocks; and the grammar as a note to read.
 */
import { parseNote, setProperty } from "../frontmatter.ts";
import type { Mutation } from "../mutations.ts";
import { STARTER_SCHEMAS, TYPES_FOLDER } from "../schema.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { languageSounds } from "./data.ts";
import { entryAt, formAt, wordsStamp } from "./evolve.ts";
import { CATEGORIES, describeGrammar, paradigmGrid, paradigms, readGrammar, wordsOf, type FormCell, type Paradigm } from "./grammar.ts";
import { languageIndex, linkedNote } from "./languages.ts";
import { fold, lexicon, PARTS_OF_SPEECH, wordAt, type Word } from "./lexicon.ts";
import { spell, mainSpelling } from "./orthography.ts";
import { sampleWords } from "./generate.ts";
import { describeSounds } from "./phonology.ts";

// ---------------------------------------------------------------- finding a form

/** One way to read a written word: a word of the language, in one of its forms. */
export interface Analysis { word: Word; /** Its place in a table; none for the word as it is in the dictionary. */ cells: { table: string; cell: FormCell }[]; /** `PL`, `PST.3`: what all of those have in common. */ tags: string[]; /** The word isn't in use at that date. */ early?: boolean }
interface FormIndex { by: Map<string, Analysis[]>; longest: number }
const indexes = new WeakMap<object, Map<string, FormIndex>>();
const flat = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’ʼ]/g, "'").replace(/^\*/, "").replace(/-/g, "").replace(/\s+/g, " ").trim();

/** Every form of every word at a date. */
function formIndex(vault: Vault, lang: VaultPath, t: number | null): FormIndex {
  const stamp = wordsStamp(vault), all = indexes.get(stamp) ?? new Map<string, FormIndex>(), key = `${lang}|${t}`, had = all.get(key);
  indexes.set(stamp, all);
  if (had) return had;
  const by = new Map<string, Analysis[]>();
  let longest = 1;
  const put = (form: string, a: Analysis) => { const k = flat(form); if (!k) return; longest = Math.max(longest, k.split(" ").length); const l = by.get(k); if (l) l.push(a); else by.set(k, [a]); };
  for (const w of lexicon(vault, lang)) {
    const now = formAt(vault, lang, w.entry.id, t)?.form ?? w.entry.form, early = wordAt(vault, w.entry, t) !== "used" || undefined, base: Analysis = { word: w, cells: [], tags: [], ...(early && { early }) }, seen = new Map<string, Analysis["cells"]>();
    for (const f of new Set([now, ...(w.entry.variants ?? [])].map(flat))) put(f, base);
    for (const p of paradigms(vault, lang, w, t)) for (const cell of p.cells) if (cell.form && flat(cell.form) !== flat(now)) { const k = flat(cell.form), l = seen.get(k); if (l) l.push({ table: p.table.id, cell }); else seen.set(k, [{ table: p.table.id, cell }]); }
    for (const [k, cells] of seen) put(k, { word: w, cells, tags: cells[0].cell.values.map((v) => v.gloss).filter((g) => cells.every((c) => c.cell.values.some((v) => v.gloss === g))), ...(early && { early }) });
  }
  // the word itself before a form of another; words in use before those that aren't
  for (const l of by.values()) if (l.length > 1) l.sort((a, b) => Number(!!a.early) - Number(!!b.early) || Number(!!a.word.entry.secret) - Number(!!b.word.entry.secret) || a.cells.length - b.cells.length);
  const out = { by, longest };
  // dates come and go as the time cursor moves; keep the last few
  if (all.size > 12) all.delete(all.keys().next().value!);
  all.set(key, out);
  return out;
}
/** How a written word can be read, the likeliest first. */
export const analyse = (vault: Vault, lang: VaultPath, form: string, t: number | null = null): Analysis[] => formIndex(vault, lang, t).by.get(flat(form)) ?? [];

// ---------------------------------------------------------------- a sentence

export interface GlossToken {
  /** The word as written, and what stands before and after it. */
  text: string; before: string; after: string;
  ways: Analysis[]; pick?: Analysis;
  gloss: string;
  /** `typed` and right, `made` here, no longer what the lexicon says, or a word that isn't there. */
  state: "typed" | "made" | "differs" | "unknown";
  /** What the lexicon would say, when that differs. */
  should?: string;
}
export interface GlossSentence { tokens: GlossToken[]; translation?: string }

const meaning = (g: string) => g.replace(/\([^)]*\)/g, " ").split(/[,;/]/)[0].trim().replace(/^(?:to|a|an|the) (?=\S)/i, "").replace(/[.!?]+$/, "").replace(/\s+/g, ".");
/** `lord-PL`: a hyphen where the text has one, else a dot. */
export function glossOf(vault: Vault, lang: VaultPath, a: Analysis, written: string, t: number | null): string {
  const senses = (t === null ? a.word.entry : entryAt(vault, lang, a.word, t)).senses, g = meaning(senses[0]?.gloss ?? "") || a.word.entry.form, tags = a.tags.join(".");
  return tags ? g + (/\p{L}-\p{L}/u.test(written) ? "-" : ".") + tags : g;
}
const tagsIn = (g: string) => new Set((g.match(/(?<![\p{Ll}\p{M}])(?:\d+|\p{Lu}[\p{Lu}\d]*)(?!\p{Ll})/gu) ?? []).flatMap((x) => x.match(/^\d+|[^\d].*$/g) ?? []));
/** Does a typed gloss still say what this reading does? */
function agrees(a: Analysis, typed: string): boolean {
  const tags = tagsIn(typed), lemma = fold(typed.split(/[-.=:~]/).filter((x) => x && ![...tagsIn(x)].join("").length).join(" ")), all = a.word.entry.senses.flatMap((s) => s.gloss.replace(/\([^)]*\)/g, " ").split(/[,;/]/)).map((x) => fold(x).replace(/^(?:to|a|an|the) (?=\S)/, "").replace(/[-.]/g, " ").trim());
  // a name, or a word with no meaning yet, is glossed as itself
  const named = [a.word.entry.form, a.word.entry.senses[0]?.gloss ?? ""].map(fold);
  if (lemma && !all.includes(lemma) && !named.includes(fold(typed).replace(/[.]/g, " "))) return false;
  if (!a.cells.length) return !tags.size || named.includes(fold(typed)) || !lemma;
  return [...tags].every((x) => a.cells.some((c) => c.cell.values.some((v) => v.gloss === x)));
}
const WORD = /[\p{L}\p{M}\p{N}'’ʼ*]+(?:-[\p{L}\p{M}\p{N}'’ʼ]+)*/gu;

/** Read a line of text word by word; `typed` are the glosses the author gave, one to a word. */
export function glossLine(vault: Vault, lang: VaultPath, text: string, typed: string | undefined, t: number | null = null): GlossToken[] {
  const found = [...text.matchAll(WORD)].map((m) => ({ text: m[0], at: m.index })), ix = formIndex(vault, lang, t), given = typed?.trim().split(/\s+/).filter(Boolean), out: GlossToken[] = [];
  // a phrase in the lexicon is one word, unless the glosses go word by word
  const byWord = given && given.length === found.length;
  for (let i = 0; i < found.length; ) {
    let n = 1;
    if (!byWord) for (let k = Math.min(ix.longest, found.length - i); k > 1; k--) if (found.slice(i + 1, i + k).every((x, j) => /^\s+$/.test(text.slice(found[i + j].at + found[i + j].text.length, x.at))) && ix.by.has(flat(found.slice(i, i + k).map((x) => x.text).join(" ")))) { n = k; break; }
    const last = found[i + n - 1], word = text.slice(found[i].at, last.at + last.text.length), next = found[i + n], ways = ix.by.get(flat(word)) ?? [], g = given?.[out.length];
    const tok: GlossToken = { text: word, before: i === 0 ? text.slice(0, found[0].at) : "", after: text.slice(last.at + last.text.length, next ? next.at : undefined).trimEnd(), ways, gloss: g ?? "", state: "typed" };
    if (g === undefined) { tok.pick = ways[0]; tok.state = ways.length ? "made" : "unknown"; tok.gloss = ways[0] ? glossOf(vault, lang, ways[0], word, t) : "?"; }
    else {
      tok.pick = ways.find((a) => agrees(a, g));
      if (!tok.pick) { tok.state = ways.length ? "differs" : "unknown"; if (ways.length) { tok.pick = ways[0]; tok.should = glossOf(vault, lang, ways[0], word, t); } }
    }
    out.push(tok);
    i += n;
  }
  return out;
}

// ---------------------------------------------------------------- blocks

export interface GlossBlock { lang: VaultPath; t: number | null; sentences: GlossSentence[] }
/** What the fence line and the note say: `gloss lang=Aldic at=0700`, or `lang=[[Old Aldic]]`. */
const readInfo = (info: string): Record<string, string> => Object.fromEntries([...info.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|\[\[([^\]]*)\]\]|(\S+))/g)].map((m) => [m[1].toLowerCase(), (m[2] ?? m[3] ?? m[4]).trim()]));
const QUOTE = /^\s*["“”'‘](.*?)["”“'’]?\s*$/;
/** The language and date a block is in, or what is missing. */
function where(vault: Vault, note: VaultPath | undefined, said: Record<string, string>): { lang: VaultPath; t: number | null } | string {
  const n = note ? vault.get(note) : undefined, langs = languageIndex(vault).byPath, name = said.lang?.split("|")[0].trim(), lang = name ? linkedNote(vault, `[[${name}]]`) : n && langs.has(n.path) ? n.path : linkedNote(vault, n?.data.lang);
  if (!lang || !langs.has(lang)) return name ? `There is no language ${name}` : "Say which language: gloss lang=Aldic";
  if (said.at) { const d = vault.calendars.parse(said.at); return "error" in d ? `${said.at} isn't a date` : { lang, t: d.from }; }
  const time = n && n.type === "text" ? vault.time.noteTime(n) : undefined;
  return { lang, t: time?.dated && Number.isFinite(time.from) ? time.from : null };
}
/**
 * What a `gloss` block says: a line of text, a line of glosses if the author gave them, and a translation
 * in quotes; a blank line before the next sentence. A text says what is wrong.
 */
export function glossBlock(vault: Vault, note: VaultPath | undefined, info: string, code: string): GlossBlock | string {
  const said = readInfo(info), lines = code.split(/\r?\n/);
  while (lines.length && /^\s*(lang|at)\s*:\s*\S/i.test(lines[0])) { const m = /^\s*(\w+)\s*:\s*(.*?)\s*$/.exec(lines.shift()!)!; said[m[1].toLowerCase()] = m[2].replace(/^\[\[|\]\]$|^"|"$/g, ""); }
  const w = where(vault, note, said);
  if (typeof w === "string") return w;
  const groups = lines.join("\n").split(/\n\s*\n/).map((g) => g.split("\n").filter((l) => l.trim())).filter((g) => g.length);
  return { ...w, sentences: groups.map((g): GlossSentence => {
    const q = g.findIndex((l, i) => i > 0 && QUOTE.test(l)), body = q < 0 ? g : g.slice(0, q), translation = q < 0 ? undefined : g.slice(q).join(" ").replace(QUOTE, "$1").trim();
    // text and glosses in turn, for a sentence over several lines
    const tokens = body.length === 1 ? glossLine(vault, w.lang, body[0], undefined, w.t) : body.flatMap((l, i) => (i % 2 ? [] : glossLine(vault, w.lang, l, body[i + 1], w.t)));
    return { tokens, ...(translation && { translation }) };
  }) };
}
/** A sentence with its glosses under it, as the lines of a block. */
export function glossText(s: GlossSentence): string {
  const top = s.tokens.map((t) => t.before + t.text + t.after), low = s.tokens.map((t) => (t.gloss || "?").replace(/\s+/g, ".")), pad = (x: string, i: number) => x + " ".repeat(Math.max(0, Math.max([...top[i]].length, [...low[i]].length) - [...x].length));
  return [top.map(pad).join("  ").trimEnd(), low.map(pad).join("  ").trimEnd(), ...(s.translation ? [`"${s.translation}"`] : [])].join("\n");
}

const FENCE = /^([ \t]*)(`{3,}|~{3,})[ \t]*(gloss)(?![\w-])([^\n]*)\n([\s\S]*?)^[ \t]*\2[ \t]*\r?$/gm;
export interface TextUse { note: VaultPath; lang: VaultPath; t: number | null; sentence: GlossSentence }
/** The glossed sentences in a text of a note. */
export function textUses(vault: Vault, note: VaultPath, text: string): TextUse[] {
  if (!/^[ \t]*(?:`{3,}|~{3,})[ \t]*gloss/m.test(text)) return [];
  return [...text.matchAll(FENCE)].flatMap((m) => { const b = glossBlock(vault, note, m[4], m[5]); return typeof b === "string" ? [] : b.sentences.map((sentence) => ({ note, lang: b.lang, t: b.t, sentence })); });
}
const texts = new WeakMap<Vault, { version: number; uses: TextUse[] }>();
/** Every glossed sentence in the world. */
export function corpus(vault: Vault): TextUse[] {
  const had = texts.get(vault);
  if (had?.version === vault.version) return had.uses;
  const uses: TextUse[] = [];
  for (const n of vault.notes.values()) uses.push(...textUses(vault, n.path, n.text));
  texts.set(vault, { version: vault.version, uses });
  return uses;
}
/** Notes that are texts in this language. */
export const textsIn = (vault: Vault, lang: VaultPath): NoteRecord[] => [...vault.notes.values()].filter((n) => n.type === "text" && linkedNote(vault, n.data.lang) === lang);

const standIn = (all: Word[], w: Word) => { const g = meaning(w.entry.senses[0]?.gloss ?? "").toLowerCase(); return g ? all.find((x) => x.entry.pos === w.entry.pos && x.entry.senses.some((s) => meaning(s.gloss).toLowerCase() === g)) : undefined; };
const CASES = Object.keys(CATEGORIES.case.values);
/** The same place in another language's tables; a case it lost is its oblique, when it has one. */
function placeIn(ps: Paradigm[], a: Analysis): FormCell | undefined {
  const cells = ps.flatMap((p) => p.cells).filter((x) => x.form), at = (want: string[]) => cells.find((x) => x.values.length === want.length && x.values.every((v) => want.includes(v.id)));
  for (const { cell: c } of a.cells) { const x = at(c.values.map((v) => v.id)); if (x) return x; }
  for (const { cell: c } of a.cells) { const x = at(c.values.map((v) => (v.id !== "nom" && CASES.includes(v.id) ? "obl" : v.id))); if (x) return x; }
  return undefined;
}

/** A sentence as it would be in another language, or at another date, of the same line: each word in its form there. `other`: the word is lost, and another with its meaning stands in. Without a form nothing does. */
export function retell(vault: Vault, s: GlossSentence, to: VaultPath, t: number | null): { text: string; form?: string; other?: boolean }[] {
  const all = lexicon(vault, to).filter((w) => wordAt(vault, w.entry, t) === "used"), words = new Map(all.map((w) => [w.entry.id, w])), capital = (like: string, x: string) => (/^\p{Lu}/u.test(like) ? x.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase()) : x);
  return s.tokens.map((tok) => {
    const a = tok.pick, same = a && words.get(a.word.entry.id), w = same ?? (a && standIn(all, a.word)), whole = (f: string) => tok.before + capital(tok.text, f) + tok.after;
    if (!w) return { text: whole(tok.text) };
    let form = formAt(vault, to, w.entry.id, t)?.form;
    if (a!.cells.length) { const c = placeIn(paradigms(vault, to, w, t), a!); if (!c) return { text: whole(tok.text) }; form = c.form; }
    return form ? { text: whole(tok.text), form: whole(form), ...(!same && { other: true }) } : { text: whole(tok.text) };
  });
}

/** `wb-paradigm`: the forms of a word: `word: hlaf`, and `lang`, `at`. */
export interface ParadigmBlock { lang: VaultPath; word: Word; form: string; tables: Paradigm[] }
export function paradigmBlock(vault: Vault, note: VaultPath | undefined, code: string, o: { cutoff?: Cursor } = {}): ParadigmBlock | string {
  const said: Record<string, string> = {};
  for (const l of code.split(/\r?\n/)) { const m = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(l); if (m) said[m[1].toLowerCase()] = m[2].replace(/^"(.*)"$/, "$1").replace(/^\[\[|\]\]$/g, ""); else if (l.trim()) return `This line can't be read: ${l.trim()}`; }
  const w = where(vault, note, said);
  if (typeof w === "string") return w.replace("gloss lang=Aldic", "lang: Aldic");
  if (!said.word) return "Say which word: word: hlaf";
  const t = w.t ?? o.cutoff ?? null, m = /^(.*?)\s*(?:\(([^)]*)\))?$/.exec(said.word)!, like = lexicon(vault, w.lang).filter((x) => flat(x.entry.form) === flat(m[1])), word = (m[2] ? like.find((x) => x.entry.senses.some((s) => fold(s.gloss).includes(fold(m[2])))) : undefined) ?? like.find((x) => paradigms(vault, w.lang, x, t).length) ?? like[0];
  if (!word) return `${vault.get(w.lang)?.title} has no word ${m[1]}`;
  const tables = paradigms(vault, w.lang, word, t);
  return tables.length ? { lang: w.lang, word, form: formAt(vault, w.lang, word.entry.id, t)?.form ?? word.entry.form, tables } : `There is no table for ${m[1]} yet`;
}

// ---------------------------------------------------------------- as Markdown

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s*\r?\n\s*/g, " ") || " ";
const table = (rows: string[][]) => [`| ${rows[0].map(cell).join(" | ")} |`, `|${rows[0].map(() => " --- |").join("")}`, ...rows.slice(1).map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");
/** A table of forms in Markdown. */
export function paradigmTable(p: Pick<Paradigm, "axes" | "cells">): string {
  const g = paradigmGrid(p);
  return table([[...(g.across ? p.axes.slice(0, -1) : p.axes).map((a) => a.label), ...(g.across ? g.across.values.map((v) => v.label) : [""])], ...g.rows.map((r) => [...r.values.map((v) => v.label), ...r.cells.map((c) => c?.form || "–")])]);
}
/** A sentence as a table: the words, and what each means. `hide` are words that mustn't be told. */
export function glossTable(b: GlossBlock, hide: (a: Analysis) => boolean = () => false): string {
  const secret = (t: GlossToken) => !!t.pick && hide(t.pick);
  return b.sentences.map((s) => [table([s.tokens.map((t) => (secret(t) ? "…" : t.before + t.text + t.after)), s.tokens.map((t) => (secret(t) ? "…" : t.state === "unknown" && t.gloss === "?" ? " " : t.gloss))]), ...(s.translation ? [`*"${s.translation}"*`] : [])].join("\n\n")).join("\n\n");
}
/** A sentence for players who can't read its language: the words alone, with what each means only under those they have learned. */
function unread(vault: Vault, b: GlossBlock, no: (a: Analysis) => boolean, learned: (w: Word) => boolean, letters?: GlossSight["letters"]): string {
  const secret = (t: GlossToken) => !!t.pick && no(t.pick), knows = (t: GlossToken) => !!t.pick && !secret(t) && learned(t.pick.word);
  const inScript = letters && ((s: GlossSentence) => { const l = letters(b, s, secret, false), told = [...new Set(s.tokens.filter(knows).map((t) => `*${t.text}* "${t.gloss}"`))]; return l && [l, ...(told.length ? [`You know ${told.join(", ")}.`] : [])].join("\n\n"); });
  return b.sentences.map((s) => inScript?.(s) ?? (s.tokens.some(knows)
    ? table([s.tokens.map((t) => (secret(t) ? "…" : t.before + t.text + t.after)), s.tokens.map((t) => (knows(t) ? t.gloss : " "))])
    : `> ${s.tokens.map((t) => (secret(t) ? "…" : t.before + t.text + t.after)).join(" ")}`)).join("\n\n") + `\n\n*In ${vault.get(b.lang)?.title}, which none of you can read.*`;
}
export interface GlossSight { hidden: (lang: VaultPath) => boolean; cutoff: number | null; /** Words they have learned. */ learned?: (lang: VaultPath, w: Word) => boolean; /** Can they read it? Not when it is false. */ reads?: (lang: VaultPath) => boolean | undefined; /** A sentence in the script it is written in, as a block, when there is one. */ letters?: (b: GlossBlock, s: GlossSentence, hide: (t: GlossToken) => boolean, read: boolean) => string | undefined }
/** The blocks of a note as players see them: tables, without words they don't know; nothing of a language they don't know, and no translation of one they can't read. */
export function redactGloss(vault: Vault, note: VaultPath, body: string, { hidden, cutoff, learned = () => false, reads = () => undefined, letters }: GlossSight): string {
  const no = (lang: VaultPath) => (a: { word: Word }) => (!!a.word.entry.secret && !learned(lang, a.word)) || hidden(a.word.lang) || (cutoff !== null && wordAt(vault, a.word.entry, cutoff) === "later");
  // a secret word stands as "…" even when it could be read as another
  return body.replace(FENCE, (_all, _in: string, _f: string, _g: string, info: string, code: string) => { const b = glossBlock(vault, note, info, code); if (typeof b === "string" || hidden(b.lang)) return ""; const not = no(b.lang), safe = { ...b, sentences: b.sentences.map((s) => ({ ...s, tokens: s.tokens.map((t) => (t.pick && !not(t.pick) ? t : { ...t, pick: t.ways.find(not) ?? t.pick })) })) }; return (reads(b.lang) === false ? unread(vault, safe, not, (w) => learned(b.lang, w), letters) : safe.sentences.map((s) => [letters?.(safe, s, (t) => !!t.pick && not(t.pick), true), glossTable({ ...safe, sentences: [s] }, not)].filter(Boolean).join("\n\n")).join("\n\n")) + "\n"; })
    .replace(/^([ \t]*)```wb-paradigm[^\n]*\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gm, (_all, _in: string, code: string) => { const b = paradigmBlock(vault, note, code, { cutoff }); return typeof b === "string" || hidden(b.lang) || no(b.lang)(b) ? "" : b.tables.map(paradigmTable).join("\n\n") + "\n"; });
}

/** A new text in this language, beside its note, making the type when the world has none. */
export function newTextMutations(vault: Vault, lang: VaultPath, title: string): { path: VaultPath; ms: Mutation[] } {
  const n = vault.get(lang)!, dir = (n.folder ? n.folder + "/" : "") + "Texts/", base = title.replace(/[\\/:*?"<>|#^[\]]/g, "").trim() || "Text";
  let name = base;
  for (let i = 2; vault.get(`${dir}${name}.md`) || vault.resolve(name); i++) name = `${base} ${i}`;
  let text = "---\ntype: text\n---\n";
  text = setProperty(text, "lang", `[[${n.title}]]`);
  if (vault.isSecret(n)) text = setProperty(text, "secret", true);
  const path = `${dir}${name}.md`;
  return { path, ms: [...(vault.schemas.has("text") ? [] : [{ kind: "create" as const, path: `${TYPES_FOLDER}/text.yaml`, text: STARTER_SCHEMAS.text }]), { kind: "create", path, text: `${text}# ${name}\n\n` }] };
}

// ---------------------------------------------------------------- the grammar as a note

export const GRAMMAR_OF = "grammar-of";
/** The headings of a language's note, to see beside its tables. */
export const noteHeadings = (n: NoteRecord): { level: number; text: string }[] => { let code = false; return parseNote(n.text).split.body.split(/\r?\n/).flatMap((l) => { if (/^\s*(```|~~~)/.test(l)) code = !code; const m = code ? null : /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l); return m ? [{ level: m[1].length, text: m[2] }] : []; }); };
/** All there is to say of the grammar, with what the note says, as one Markdown note. One made before is written anew. */
export function grammarMutations(vault: Vault, lang: VaultPath): { path: VaultPath; ms: Mutation[] } {
  const n = vault.get(lang)!, dir = n.folder ? n.folder + "/" : "", base = `${n.title} grammar`, g = readGrammar(vault, lang), s = languageSounds(vault, lang), out: string[] = [];
  let path = `${dir}${base}.md`;
  for (let i = 2; vault.get(path) && linkedNote(vault, vault.get(path)!.data[GRAMMAR_OF]) !== lang; i++) path = `${dir}${base} ${i}.md`;
  const ph = s.phonology, o = ph && mainSpelling(ph, s.orthographies);
  // what the note says, one level down; its blocks work here when they name the language
  const body = parseNote(n.text).split.body.replace(/\r\n/g, "\n").replace(/^(\s*)# .*\n/, "$1").replace(/^(#{1,5}) /gm, "#$1 ").replace(/^```(wb-lexicon|wb-paradigm)\n(?![\s\S]*?^lang:[\s\S]*?^```)/gm, `\`\`\`$1\nlang: ${n.title}\n`).replace(/^```gloss[ \t]*$/gm, `\`\`\`gloss lang="${n.title}"`).trim();
  if (body) out.push(body, "");
  if (ph?.inventory.length && o) out.push("## Sounds and letters", "", table([["Sound", "Written"], ...ph.inventory.map((x) => [`/${x.symbol}/`, spell(ph, o, [x.symbol])])]), "", ...describeSounds(ph, sampleWords(ph)).map((x) => `- ${x}`), "");
  const how = describeGrammar(g?.grammar);
  if (how.length) out.push("## Sentences", "", ...how.map((x) => `- ${x}`), "");
  if (g?.tables.length) {
    out.push("## Forms", "");
    for (const t of g.grammar.tables ?? []) {
      const words = wordsOf(vault, lang, t.id).filter((w) => !w.entry.secret), w = words.find((x) => !x.entry.irregular) ?? words[0], p = w && paradigms(vault, lang, w).find((x) => x.table.id === t.id);
      out.push(`### ${t.label ?? [(PARTS_OF_SPEECH[t.pos]?.label ?? t.pos).replace(/^./, (c) => c.toUpperCase()), t.class].filter(Boolean).join(": ")}`, "");
      if (p) { const odd = words.filter((x) => x.entry.irregular); out.push(`*${w.entry.form}*, "${w.entry.senses[0]?.gloss ?? ""}"`, "", paradigmTable(p), "", ...(odd.length ? [`With forms of their own: ${odd.map((x) => `*${x.entry.form}* (${Object.entries(x.entry.irregular!).map(([k, v]) => `${k.replace(/\./g, " ")} *${v}*`).join(", ")})`).join("; ")}.`, ""] : [])); } else out.push("No word goes by it yet.", "");
    }
    if (g.grammar.joins?.length) out.push("### Where parts meet", "", ...g.grammar.joins.map((x) => `- \`${x}\``), "");
  }
  if (g?.derivation.length) out.push("## Making words", "", table([["Rule", "From", "To", "Meaning"], ...g.derivation.map((d) => [`\`${d.how.replace(/\|/g, "then")}\``, PARTS_OF_SPEECH[d.from]?.label ?? d.from, PARTS_OF_SPEECH[d.to]?.label ?? d.to, d.meaning?.replace(/\{[^}]*\}/g, "…") ?? ""])]), "");
  const uses = corpus(vault).filter((u) => u.lang === lang && u.note !== lang && u.note !== path && !vault.isSecret(vault.get(u.note)!)).filter((u) => !u.sentence.tokens.some((t) => t.ways.some((w) => w.word.entry.secret))).slice(0, 12);
  if (uses.length) out.push("## Examples", "", ...uses.flatMap((u) => [`From [[${vault.get(u.note)!.title}]]:`, "", glossTable({ lang, t: u.t, sentences: [u.sentence] }), ""]));
  let text = "---\n---\n";
  for (const [k, v] of Object.entries({ [GRAMMAR_OF]: `[[${n.title}]]`, secret: vault.isSecret(n) || undefined })) if (v !== undefined) text = setProperty(text, k, v);
  text += `# ${base}\n\n*Made from [[${n.title}]] and its tables. It is written anew each time, so change things there.*\n\n${out.join("\n").replace(/\n{3,}/g, "\n\n")}`;
  const had = vault.get(path)?.text ?? null;
  return { path, ms: [had === null ? { kind: "create", path, text } : { kind: "setText", path, text, baseText: had }] };
}
