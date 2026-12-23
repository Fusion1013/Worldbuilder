/**
 * Words of a language in the middle of a text (LANGUAGES.md §13.4): \`{Aldic|hlafwerd}\`, a date with
 * \`{Aldic@0700|hlafwerd}\`, and a meaning of one's own with \`{Aldic|hlafwerd|the king's man}\`. Also the words
 * players have come across, and what they get to see of texts and words (§13.5).
 */
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { formAt } from "./evolve.ts";
import { corpus, glossLine, retell, textUses, type GlossToken, type TextUse } from "./gloss.ts";
import { languageSounds } from "./data.ts";
import { languageIndex, linkedNote } from "./languages.ts";
import { etymologyText, ownWords, PARTS_OF_SPEECH, saidOf, wordAt, type Entry } from "./lexicon.ts";
import { respell } from "./respell.ts";

/** `{Language@date|words|meaning}`; a \`|\` in a table is written \`\\|\`. */
export const INLINE_WORD = String.raw`\{(?<wLang>[^{}|\\\n@]+)(?:@(?<wAt>[^{}|\\\n]+))?\\?\|(?<wText>[^{}|\\\n]+)(?:\\?\|(?<wSay>[^{}\n]*))?\}`;
const FIND = new RegExp(INLINE_WORD, "gu");

export interface InlineWord {
  lang: VaultPath;
  t: number | null;
  /** As typed, and as it is shown: its form at the date. */
  text: string; shown: string;
  /** What it means: given, or from the lexicon word by word. */
  meaning?: string;
  tokens: GlossToken[];
  /** Some of it isn't in the lexicon. */
  unknown: boolean;
}
/** The date words in a note are of: that of a text, an event or a session. A person's or a town's own dates say nothing about how it is written now. */
function noteDay(vault: Vault, n: NoteRecord | undefined): number | null {
  if (!n || !["text", "event", "session"].some((x) => vault.schemas.isA(n.type, x))) return null;
  const s = vault.time.noteTime(n);
  return s.dated && Number.isFinite(s.from) ? s.from : null;
}
/** Read one; undefined when what is before the bar isn't a language, so other text in braces stays as it is. */
export function inlineWord(vault: Vault, note: VaultPath | undefined, langName: string, text: string, o: { at?: string; meaning?: string } = {}): InlineWord | undefined {
  const lang = linkedNote(vault, `[[${langName.trim()}]]`);
  if (!lang || !languageIndex(vault).byPath.has(lang)) return undefined;
  const said = text.trim(), d = o.at ? vault.calendars.parse(o.at.trim()) : undefined, own = note ? vault.get(note) : undefined;
  let t = d ? ("error" in d ? null : d.from) : noteDay(vault, own);
  // a language that wasn't there yet, or no longer: the word is given as it is written
  if (t !== null && !d && !vault.time.exists(vault.get(lang)!, t)) t = null;
  let tokens = glossLine(vault, lang, said, undefined, t), shown = said;
  // typed as it is now, in a text from then
  if (t !== null && tokens.some((x) => x.state === "unknown")) {
    const now = glossLine(vault, lang, said, undefined, null);
    if (!now.some((x) => x.state === "unknown")) { const then = retell(vault, { tokens: now }, lang, t); if (then.every((x) => x.form && !x.other)) { shown = then.map((x) => x.form).join(" "); tokens = glossLine(vault, lang, shown, undefined, t); } else tokens = now; }
  }
  const unknown = tokens.some((x) => x.state === "unknown"), one = tokens.length === 1 ? tokens[0] : undefined;
  const meaning = o.meaning?.trim() || (one?.pick && !one.pick.cells.length ? one.pick.word.entry.senses.map((s) => s.gloss).filter(Boolean).join("; ") : tokens.some((x) => x.state !== "unknown") ? tokens.map((x) => x.gloss).join(" ") : "") || undefined;
  return { lang, t, text: said, shown, tokens, unknown, ...(meaning && { meaning }) };
}
/** Every one in a text. */
export function inlineWordsIn(vault: Vault, note: VaultPath, body: string): InlineWord[] {
  return body.includes("|") && body.includes("{") ? [...body.matchAll(FIND)].flatMap((m) => inlineWord(vault, note, m.groups!.wLang, m.groups!.wText, { at: m.groups!.wAt, meaning: m.groups!.wSay }) ?? []) : [];
}

export interface WordCard { form: string; ipa?: string; /** For readers who don't know IPA: "HLAHF". */ say?: string; pos?: string; meaning: string; /** Which form of the word it is: `lord.PL`. */ gloss?: string; origin?: string; secret?: boolean; id: string }
/** What there is to say of a word where it stands. */
export function wordCard(vault: Vault, lang: VaultPath, tok: GlossToken, t: Cursor): WordCard | undefined {
  const w = tok.pick?.word;
  if (!w) return undefined;
  const e = w.entry, then = t === null ? undefined : formAt(vault, lang, e.id, t), now = then ? undefined : saidOf(languageSounds(vault, lang), e), ipa = then?.ipa || now?.ipa, origin = etymologyText(vault, e.etymon, w.lang);
  return { id: e.id, form: then?.form ?? e.form, ...(ipa && { ipa, say: respell(ipa) }), ...(e.pos && { pos: PARTS_OF_SPEECH[e.pos]?.label ?? e.pos }), meaning: e.senses.map((s) => s.gloss).filter(Boolean).join("; "), ...(tok.pick!.cells.length && { gloss: tok.gloss }), ...(origin && { origin }), ...(e.secret && { secret: true }) };
}

const asUses = (vault: Vault, note: VaultPath, text: string) => inlineWordsIn(vault, note, text).map((w): TextUse => ({ note, lang: w.lang, t: w.t, sentence: { tokens: w.tokens, ...(w.meaning && { translation: w.meaning }) } }));
const found = new WeakMap<Vault, { version: number; uses: TextUse[] }>();
/** Every inline word in the world, as if each were a short sentence. */
export function inlineUses(vault: Vault): TextUse[] {
  const had = found.get(vault);
  if (had?.version === vault.version) return had.uses;
  const uses = [...vault.notes.values()].flatMap((n) => asUses(vault, n.path, n.text));
  found.set(vault, { version: vault.version, uses });
  return uses;
}
/** Where a word is used, in any of its forms: in texts, and in the middle of others. */
export const usesOf = (vault: Vault, lang: VaultPath, id: string): TextUse[] => [...corpus(vault), ...inlineUses(vault)].filter((u) => u.lang === lang && u.sentence.tokens.some((x) => x.pick?.word.entry.id === id));

// ---------------------------------------------------------------- what players know

/** A note without its comments and secret callouts. */
const forPlayers = (text: string) => text.replace(/%%[\s\S]*?%%/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/^[ \t]*>[ \t]*\[!secret\].*(?:\r?\n[ \t]*>.*)*/gim, "");
const noteUses = (vault: Vault, note: VaultPath, text: string): TextUse[] => [...textUses(vault, note, text), ...asUses(vault, note, text)];

/** One word in one language: a word goes by the same id in the languages that inherit it, but knowing it in one isn't knowing it in the others. */
export const heardKey = (lang: VaultPath, id: string) => `${lang}|${id}`;
/** Words players have come across by the last of these sessions (by `heardKey`), each with the session it was first in: those said to be learned in one, and those in its notes. */
export function heardWords(vault: Vault, sessions: NoteRecord[]): Map<string, VaultPath> {
  const out = new Map<string, VaultPath>(), order = new Map(sessions.map((s, i) => [s.path, i]));
  const put = (id: string, s: VaultPath) => { const had = out.get(id); if (had === undefined || order.get(s)! < order.get(had)!) out.set(id, s); };
  for (const lang of languageIndex(vault).byPath.keys()) for (const e of ownWords(vault, lang)) if (e.revealed) { const s = linkedNote(vault, e.revealed); if (s && order.has(s)) put(heardKey(lang, e.id), s); }
  // a word that is still secret isn't given away by the GM's own notes of the session
  for (const s of sessions) for (const u of noteUses(vault, s.path, forPlayers(s.text))) for (const x of u.sentence.tokens) if (x.pick && !x.pick.word.entry.secret) put(heardKey(u.lang, x.pick.word.entry.id), u.note);
  return out;
}

export interface PlayerWords {
  hidden: (lang: VaultPath) => boolean;
  /** The latest day players know of. */
  cutoff: number | null;
  /** Learned in a session they have reached. */
  heard: Map<string, VaultPath>;
  /** Can someone in the party read it? Undefined: nobody says what they speak. */
  reads: (lang: VaultPath) => boolean | undefined;
}
/** Must players not even see this word? */
export const keptBack = (vault: Vault, p: PlayerWords, lang: VaultPath, w: { entry: Entry; lang: VaultPath }): boolean => (!!w.entry.secret && !p.heard.has(heardKey(lang, w.entry.id))) || p.hidden(w.lang) || (p.cutoff !== null && wordAt(vault, w.entry, p.cutoff) === "later");

/** The inline words of a text as players get them: plain, in the form of the time, with the meaning only when they know it. They have no lexicon to look it up in. */
export function redactInline(vault: Vault, note: VaultPath | undefined, body: string, p: PlayerWords, translated: boolean): string {
  if (!body.includes("{")) return body;
  return body.replace(FIND, (all, ...rest) => {
    const g = rest.at(-1) as Record<string, string | undefined>, w = inlineWord(vault, note, g.wLang!, g.wText!, { at: g.wAt, meaning: g.wSay });
    if (!w) return all;
    // a secret word stands as "…" even when it could be read as another
    if (p.hidden(w.lang) || w.tokens.some((x) => x.ways.some((a) => keptBack(vault, p, w.lang, a.word)) && !(x.pick && p.heard.has(heardKey(w.lang, x.pick.word.entry.id))))) return "…";
    const known = translated || p.reads(w.lang) !== false || (w.tokens.length > 0 && w.tokens.every((x) => x.pick && p.heard.has(heardKey(w.lang, x.pick.word.entry.id)))), bar = /\\\|/.test(all) ? "\\|" : "|";
    return `{${g.wLang!.trim()}${bar}${w.shown}${known && w.meaning ? bar + w.meaning.replace(/[{}|\n]/g, " ") : ""}}`;
  });
}
