/**
 * What places are called (LANGUAGES.md §12.6). A note's title is its name now, by the people there. It can
 * also say:
 *
 * - `names`: what others call it, `"[[Thessan]] Stanfra"`; a dialect uses its language's name.
 * - `name-lang` and `name-words`: the language and the words it was made from, so that its older forms can
 *   be worked out: named *Stainford* in Old Aldic, it wears down as the words do.
 */
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { soundsOf } from "./data.ts";
import { adaptName, lineBetween, nameThrough } from "./evolve.ts";
import { dialectOf } from "./family.ts";
import { fold, lexicon } from "./lexicon.ts";
import { isLanguage, languageIndex, linkedNote } from "./languages.ts";
import { mainSpelling, readSpelling } from "./orthography.ts";
import { wordIssues } from "./phonology.ts";
import { languageProfile, splitEntry } from "./speech.ts";

export const NAMES = "names", NAME_LANG = "name-lang", NAME_WORDS = "name-words", NAME_MEANING = "name-meaning";
const strings = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(String).filter((x) => x.trim());

export interface PlaceName { text: string; /** In its note; worn down from the words it was made from; its sounds fitted to another language; or the note's title. */ how: "given" | "grown" | "fitted" | "title"; lang?: VaultPath }

/** `stan ford`, `stan, ford` or a list. */
const wordsOf = (n: NoteRecord): string[] => strings(n.data[NAME_WORDS]).flatMap((x) => x.split(/[\s,+]+/)).filter(Boolean);
export const mayHaveNames = (n: NoteRecord) => Object.keys(n.data).some((k) => k === NAME_LANG || k.split("@")[0] === NAMES);

function given(vault: Vault, n: NoteRecord, lang: VaultPath, t: Cursor): string | undefined {
  const said = strings(vault.time.valueAt(n, NAMES, t)).flatMap((x) => { const e = splitEntry(x), l = e && linkedNote(vault, e.link); return l && e!.words ? [[l, e!.words] as const] : []; });
  for (let l: VaultPath | undefined = lang, seen = new Set<VaultPath>(); l && !seen.has(l); l = dialectOf(vault, l)) { seen.add(l); const x = said.find(([y]) => y === l); if (x) return x[1]; }
  return undefined;
}

/** The commonest language where a place is. */
export function localLanguage(vault: Vault, n: NoteRecord, t: Cursor): VaultPath | undefined {
  const at = vault.time.placeAt(n, t);
  return at ? languageProfile(vault, vault.locality(at.space, [at.x, at.y], t), n.path).native[0]?.lang : undefined;
}

/** The name as it came down from what the place was first called, in a language of that line. */
function grown(vault: Vault, n: NoteRecord, lang: VaultPath, t: Cursor): PlaceName | undefined {
  const from = linkedNote(vault, n.data[NAME_LANG]), words = wordsOf(n);
  if (!from || !words.length || !languageIndex(vault).byPath.has(from) || !lineBetween(vault, from, lang)) return undefined;
  const tm = vault.time.noteTime(n), born = tm.start ? tm.from : null, then = nameThrough(vault, from, words, born, lang, t);
  if (!then) return undefined;
  // the title is the name now, by the people there: it stands until a change makes a difference
  const now = vault.present(), here = localLanguage(vault, n, now), home = here && lineBetween(vault, from, here) ? here : from;
  return then.form === nameThrough(vault, from, words, born, home, now)?.form ? { text: n.title, how: "title", lang: then.lang } : { text: then.form, how: "grown", lang: then.lang };
}

/** What speakers of a language call a place at a date. `fit`: without a name of their own, its sounds are fitted to theirs. */
export function placeNameIn(vault: Vault, n: NoteRecord, lang: VaultPath, t: Cursor, fit = false): PlaceName {
  const own = given(vault, n, lang, t);
  if (own) return { text: own, how: "given", lang };
  const g = grown(vault, n, lang, t);
  if (g) return g;
  if (fit && !/^the /i.test(n.title)) {   // "The Old Tower" describes; it isn't a name to say
    const here = localLanguage(vault, n, t), text = here && here !== lang && !lineBetween(vault, lang, here) && !lineBetween(vault, here, lang) ? adaptName(vault, here, lang, n.title) : undefined;
    if (text && fold(text) !== fold(n.title)) return { text, how: "fitted", lang };
  }
  return { text: n.title, how: "title" };
}
/** What the people there called it at a date. */
export function localName(vault: Vault, n: NoteRecord, t: Cursor): PlaceName {
  if (!mayHaveNames(n)) return { text: n.title, how: "title" };
  const lang = localLanguage(vault, n, t);
  if (lang) return placeNameIn(vault, n, lang, t);
  const from = linkedNote(vault, n.data[NAME_LANG]);
  return (from && grown(vault, n, from, t)) || { text: n.title, how: "title" };
}

/** Labels for a map: titles, what the people there say (`local`), or one language's names. */
export type LabelNames = { by: "title" } | { by: "local" } | { by: VaultPath; fit?: boolean };
const memo = new WeakMap<Vault, { version: number; names: Map<string, string> }>();
export function placeLabel(vault: Vault, n: NoteRecord, t: Cursor, o: LabelNames): string {
  if (o.by === "title" || isLanguage(vault, n)) return n.title;
  const fit = "fit" in o && !!o.fit;
  if (!mayHaveNames(n) && (!fit || !vault.schemas.isA(n.type, "place"))) return n.title;
  if (o.by !== "local" && !languageIndex(vault).byPath.has(o.by)) return n.title;
  let m = memo.get(vault);
  if (m?.version !== vault.version) memo.set(vault, (m = { version: vault.version, names: new Map() }));
  if (m.names.size > 20000) m.names.clear();
  const k = `${n.path}|${o.by}|${fit}|${t === null ? "" : Math.floor(t)}`;
  let text = m.names.get(k);
  if (text === undefined) m.names.set(k, (text = (o.by === "local" ? localName(vault, n, t) : placeNameIn(vault, n, o.by, t, fit)).text));
  return text;
}

export interface NameLine { lang?: VaultPath; name: string; how: PlaceName["how"]; from?: number }
/** Every name a place has: its forms down the years, then what others call it now. */
export function placeNames(vault: Vault, n: NoteRecord, t: Cursor): { past: NameLine[]; others: NameLine[]; meaning?: string } {
  const past: NameLine[] = [], from = linkedNote(vault, n.data[NAME_LANG]), words = wordsOf(n), tm = vault.time.noteTime(n), end = t ?? vault.present(), index = languageIndex(vault).byPath;
  if (from && index.has(from) && words.length && end !== null) {
    const days = [...new Set([tm.start ? tm.from : null, ...lineSteps(vault, from, localLanguage(vault, n, end))].filter((d): d is number => d !== null && (!tm.start || d >= tm.from) && d <= end))].sort((a, b) => a - b);
    for (const d of days) { const x = localName(vault, n, d); if (past.at(-1)?.name !== x.text) past.push({ name: x.text, how: x.how, from: d, ...(x.lang && { lang: x.lang }) }); }
  }
  const others = strings(vault.time.valueAt(n, NAMES, t)).flatMap((x): NameLine[] => { const e = splitEntry(x), l = e && linkedNote(vault, e.link); return l && e!.words ? [{ lang: l, name: e!.words, how: "given" }] : []; });
  const said = n.data[NAME_MEANING], sense = from && index.has(from) ? words.map((w) => lexicon(vault, from).find((x) => same(x.entry.form, w))?.entry.senses[0]?.gloss) : [];
  return { past, others, ...(typeof said === "string" && said.trim() ? { meaning: said.trim() } : sense.length && sense.every(Boolean) ? { meaning: sense.join(" + ") } : {}) };
}
const same = (a: string, b: string) => fold(a.replace(/^\*/, "")) === fold(b.replace(/^\*/, ""));
/** When something changed on the way from one language to another. */
function lineSteps(vault: Vault, from: VaultPath, to: VaultPath | undefined): number[] {
  return ((to && lineBetween(vault, from, to)) || lineBetween(vault, from, from) || []).flatMap((s) => [...(s.start !== null ? [s.start] : []), ...s.steps.flatMap((x) => (x.at !== null ? [x.at] : []))]);
}

/** What is wrong with a place's names. */
export function placeNameIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  const out: { key: string; message: string }[] = [], title = (p: VaultPath) => vault.get(p)!.title, index = languageIndex(vault).byPath;
  if (!vault.schemas.isA(n.type, "place")) return out;
  const from = linkedNote(vault, n.data[NAME_LANG]), words = wordsOf(n);
  if (words.length && !from) out.push({ key: NAME_WORDS, message: `${NAME_LANG} says which language these words are in` });
  if (from && index.has(from) && lexicon(vault, from).length) for (const w of words) if (!lexicon(vault, from).some((x) => same(x.entry.form, w))) out.push({ key: NAME_WORDS, message: `${title(from)} has no word ${w}` });
  for (const [key, v] of Object.entries(n.data)) if (key.split("@")[0] === NAMES) for (const x of strings(v)) {
    const e = splitEntry(x), l = e && linkedNote(vault, e.link);
    if (!e || !l || !index.has(l)) { if (!e) out.push({ key, message: `${x}: start with the language, as in "[[Language]] Name"` }); continue; }
    if (!e.words) { out.push({ key, message: `${title(l)}: after the link goes the name` }); continue; }
    const s = soundsOf(vault, l), p = s.phonology;
    if (!p?.inventory.length) continue;
    const bad = e.words.split(/[\s'’-]+/).filter(Boolean).flatMap((w) => { const r = readSpelling(p, mainSpelling(p, s.orthographies), w.toLowerCase()); return r ? wordIssues(p, r.word) : [`it can't be read as ${title(l)} is written`]; });
    if (bad.length) out.push({ key, message: `${e.words} doesn't sound ${title(l)}: ${bad[0]}` });
  }
  return out;
}
