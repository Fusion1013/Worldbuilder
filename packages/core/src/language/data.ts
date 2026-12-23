/**
 * A language's own file (LANGUAGES.md §3.2): `<note>.lang.json`, linked from its note as `lang-data`,
 * with its sounds, spellings and names. What this version doesn't know is kept as it is.
 */
import type { Mutation } from "../mutations.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import { WB_FOLDER } from "../world.ts";
import type { Vault } from "../vault.ts";
import { cleanIpa } from "./ipa.ts";
import { parentsOf } from "./languages.ts";
import type { NameStyle, NameWord } from "./generate.ts";
import type { Orthography } from "./orthography.ts";
import { compileSounds, STRESS_RULES, type Phonology, type Phoneme, type StressRule } from "./phonology.ts";
import { compileSpelling } from "./orthography.ts";
import { lexicon, parseLexicon, type Entry } from "./lexicon.ts";
import { nameWords } from "./concepts.ts";
import type { Evolution } from "./evolve.ts";
import { grammarIssues, parseGrammar, type Grammar } from "./grammar.ts";
import { readNumberRules } from "./numbers.ts";

export const LANG_DATA = "lang-data";
export const LANG_FORMAT = 1;
export const PRESETS_FOLDER = `${WB_FOLDER}/language-presets`;

export interface LanguageData { phonology?: Phonology; orthographies?: Orthography[]; names?: NameStyle[]; /** Its own words; `lexicon()` adds those of the language it is a dialect of. */ lexicon?: Entry[]; /** How its words came to differ from those of the language before it. */ evolution?: Evolution; /** The forms its words take, and how its sentences go. */ grammar?: Grammar; /** How its numbers are put together, one line each. */ numbers?: string[] }
/** The parts a language without its own takes whole from the one it comes from. */
export type LangSection = Exclude<keyof LanguageData, "lexicon" | "evolution">;
const SECTIONS: LangSection[] = ["phonology", "orthographies", "names", "grammar", "numbers"];

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

/** The parts this version reads. `raw` is null when the file can't be edited safely. */
export interface ParsedLanguage { data: LanguageData; raw: Raw | null; errors: string[] }

export function parseLanguageData(text: string | null): ParsedLanguage {
  if (!text?.trim()) return { data: {}, raw: {}, errors: [] };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return { data: {}, raw: null, errors: [`the file can't be read: ${e instanceof Error ? e.message : String(e)}`] }; }
  if (!isObj(raw)) return { data: {}, raw: null, errors: ["the file should hold one { … }"] };
  if (typeof raw.format === "number" && raw.format > LANG_FORMAT) return { data: {}, raw: null, errors: ["the file was made by a newer version of Worldbuilder"] };
  const errors: string[] = [], data: LanguageData = {};
  if (isObj(raw.phonology)) {
    const p = raw.phonology, seen = new Set<string>();
    const inventory = (Array.isArray(p.inventory) ? p.inventory : []).flatMap((x): Phoneme[] => {
      const o = typeof x === "string" ? { symbol: x } : isObj(x) ? x : {};
      if (typeof o.symbol !== "string" || !o.symbol.trim()) { errors.push("a sound without a symbol was left out"); return []; }
      const symbol = cleanIpa(o.symbol.trim());
      if (seen.has(symbol)) { errors.push(`${symbol} is in the inventory twice`); return []; }
      seen.add(symbol);
      return [{ ...o, symbol, ...("weight" in o && { weight: num((o as Raw).weight) }) } as Phoneme];
    });
    data.phonology = {
      inventory, classes: Object.fromEntries(Object.entries(isObj(p.classes) ? p.classes : {}).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : Array.isArray(v) ? [[k, texts(v).join(" ")]] : []))),
      syllables: (Array.isArray(p.syllables) ? p.syllables : []).flatMap((x) => (typeof x === "string" ? [{ pattern: x }] : isObj(x) && typeof x.pattern === "string" ? [{ ...x, pattern: x.pattern, ...("weight" in x && { weight: num(x.weight) }) }] : [])),
      words: Object.fromEntries(Object.entries(isObj(p.words) ? p.words : {}).flatMap(([k, v]) => (num(v) !== undefined ? [[k, num(v)!]] : []))),
      never: texts(p.never), onsets: texts(p.onsets), codas: texts(p.codas),
      stress: STRESS_RULES.includes(p.stress as StressRule) ? (p.stress as StressRule) : "none",
    };
    if (p.stress !== undefined && !STRESS_RULES.includes(p.stress as StressRule)) errors.push(`stress is one of ${STRESS_RULES.join(", ")}`);
  }
  if (Array.isArray(raw.orthographies)) data.orthographies = raw.orthographies.flatMap((x, i) => (isObj(x) ? [{ ...x, id: typeof x.id === "string" ? x.id : `spelling-${i + 1}`, rules: texts(x.rules) } as Orthography] : []));
  if (Array.isArray(raw.names)) data.names = raw.names.flatMap((x, i) => (isObj(x) ? [{ ...x, id: typeof x.id === "string" ? x.id : `names-${i + 1}`, label: typeof x.label === "string" ? x.label : typeof x.id === "string" ? x.id : "Names", starts: texts(x.starts), ends: texts(x.ends), examples: texts(x.examples) } as unknown as NameStyle] : []));
  if (isObj(raw.evolution)) { const e = raw.evolution; data.evolution = { ...e, changes: texts(e.changes), ...(e.loans !== undefined && { loans: texts(e.loans) }), ...(e.tests !== undefined && { tests: texts(e.tests) }) }; }
  if (isObj(raw.grammar)) data.grammar = parseGrammar(raw.grammar, errors);
  if (raw.numbers !== undefined) data.numbers = texts(raw.numbers);
  if (Array.isArray(raw.lexicon)) data.lexicon = parseLexicon(raw.lexicon, errors);
  return { data, raw, errors };
}

/** Pretty JSON where short values stay on one line, so one changed sound is one changed line. */
export function writeJson(v: unknown, indent = ""): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  const flat = Array.isArray(v) ? `[${v.map((x) => writeFlat(x)).join(", ")}]` : writeFlat(v);
  const deep = Object.values(v).some((x) => x && typeof x === "object");
  if (indent && !deep && flat.length + indent.length <= 140) return flat;
  const inner = indent + "  ";
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => inner + writeJson(x, inner)).join(",\n")}\n${indent}]` : "[]";
  const es = Object.entries(v).filter(([, x]) => x !== undefined);
  // a word is one line, however much it says
  const value = (k: string, x: unknown) => (k === "lexicon" && !indent && Array.isArray(x) && x.length ? `[\n${x.map((e) => `${inner}  ${writeFlat(e)}`).join(",\n")}\n${inner}]` : writeJson(x, inner));
  return es.length ? `{\n${es.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${value(k, x)}`).join(",\n")}\n${indent}}` : "{}";
}
const writeFlat = (v: unknown): string => (v === null || typeof v !== "object" ? JSON.stringify(v) ?? "null" : Array.isArray(v) ? `[${v.map(writeFlat).join(", ")}]` : `{ ${Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${JSON.stringify(k)}: ${writeFlat(x)}`).join(", ")} }`);

const cache = new WeakMap<Vault, Map<VaultPath, { text: string; parsed: ParsedLanguage }>>();
function parsedFile(vault: Vault, path: VaultPath): ParsedLanguage {
  const text = vault.fileText(path) ?? "";
  let m = cache.get(vault);
  if (!m) cache.set(vault, (m = new Map()));
  const c = m.get(path);
  if (c && c.text === text) return c.parsed;
  const parsed = parseLanguageData(text);
  m.set(path, { text, parsed });
  return parsed;
}

const isLangFile = (p: VaultPath) => /\.lang\.json$/i.test(p);
/** A language's own file, if it has one, and what is in it. */
export function languageFile(vault: Vault, note: VaultPath): { path?: VaultPath } & ParsedLanguage {
  const v = vault.get(note)?.data[LANG_DATA], said = typeof v === "string" && v.trim() ? v : undefined, path = said ? vault.resolveAsset(said) : undefined;
  if (path && isLangFile(path)) return { path, ...parsedFile(vault, path) };
  return { data: {}, raw: said ? null : {}, errors: said ? [path ? `${said} isn't a .lang.json file` : `there is no file ${said}`] : [] };
}

export interface LanguageSounds { phonology?: Phonology; orthographies: Orthography[]; names?: NameStyle[]; grammar?: Grammar; numbers?: string[]; /** Words names can be put together from. */ words?: NameWord[]; /** Which language each part is from: itself, or one it is a dialect of or descends from. */ from: Partial<Record<LangSection, VaultPath>> }

export type SpellingSounds = Pick<LanguageSounds, "phonology" | "orthographies">;
const NO_SPELLING: Orthography[] = [];
/** Only its sounds and spellings, for working out words. */
export function soundsOf(vault: Vault, note: VaultPath): SpellingSounds { const { phonology, orthographies } = sections(vault, note); return { phonology, orthographies }; }

const has: Record<LangSection, (d: LanguageData) => boolean> = { phonology: (d) => !!d.phonology?.inventory.length, orthographies: (d) => !!d.orthographies?.length, names: (d) => !!d.names?.length, numbers: (d) => !!d.numbers?.length, grammar: (d) => !!d.grammar && Object.values(d.grammar).some((x) => (Array.isArray(x) ? x.length : isObj(x) ? Object.keys(x).length : x)) };

/** What a language sounds like: its own file, and what that leaves out from the nearest language it comes from. */
export function languageSounds(vault: Vault, note: VaultPath): LanguageSounds {
  const out = sections(vault, note), words = nameWords(lexicon(vault, note));
  if (words.length) out.words = words;
  return out;
}
/** How its words change, and whose grammar that is. */
export function grammarOf(vault: Vault, note: VaultPath): { grammar?: Grammar; from?: VaultPath } { const { grammar, from } = sections(vault, note); return { grammar, from: from.grammar }; }
function sections(vault: Vault, note: VaultPath): LanguageSounds {
  const out: LanguageSounds = { orthographies: NO_SPELLING, from: {} }, seen = new Set<VaultPath>();
  for (let level = [note]; level.length; level = level.flatMap((p) => { const n = vault.get(p); return n ? parentsOf(vault, n) : []; }).filter((p) => !seen.has(p))) {
    for (const p of level) {
      if (seen.has(p)) continue;
      seen.add(p);
      const { data } = languageFile(vault, p);
      for (const s of SECTIONS) if (!out.from[s] && has[s](data)) { out.from[s] = p; (out as unknown as Raw)[s] = data[s]; }
    }
  }
  return out;
}

/** Change parts of a language's file, making the file (and its link) when there is none. `undefined` takes a part out. A text is why it can't. */
export function languageDataMutations(vault: Vault, note: VaultPath, change: LanguageData): Mutation[] | string {
  const n = vault.get(note);
  if (!n) return "the note is gone";
  const f = languageFile(vault, note);
  if (!f.raw) return f.errors[0] ?? "the file can't be read";
  const next: Raw = { format: LANG_FORMAT, language: n.title, ...f.raw };
  for (const s of [...SECTIONS, "evolution", "lexicon"] as (keyof LanguageData)[]) {
    if (!(s in change)) continue;
    const v = change[s];
    if (v === undefined) delete next[s];
    else if (s === "lexicon") next[s] = [...(v as Entry[]), ...unread(f.raw[s])];
    else next[s] = s === "phonology" && isObj(f.raw[s]) ? { ...f.raw[s], ...tidy(v as Phonology) } : s === "phonology" ? tidy(v as Phonology) : v;
  }
  const text = writeJson(next) + "\n";
  if (f.path) return [{ kind: "setText", path: f.path, text, baseText: vault.fileText(f.path) }];
  const base = note.replace(/\.md$/i, ""), free = (i: number): VaultPath => { const p = `${base}${i ? `-${i + 1}` : ""}.lang.json`; return vault.fileText(p) === null ? p : free(i + 1); };
  const path = free(0), name = path.split("/").pop()!;
  return [{ kind: "setText", path, text, baseText: null }, { kind: "setProperty", path: note, key: LANG_DATA, value: `[[${vault.resolveAsset(name) ? path : name}]]` }];
}
/** Words that couldn't be read stay in the file as they are, to be put right by hand. */
const unread = (raw: unknown): unknown[] => { const seen = new Set<string>(); return (Array.isArray(raw) ? raw : []).filter((x) => { const e = parseLexicon([x], [])[0]; if (!e || seen.has(e.id)) return true; seen.add(e.id); return false; }); };
const tidy = (p: Phonology): Raw => ({ ...p, inventory: p.inventory.map((x) => (x.weight === undefined && !x.note && Object.keys(x).every((k) => ["symbol", "weight", "note"].includes(k)) ? { symbol: x.symbol } : x)) });

/** What is wrong with a language's file, for its note's hints. */
export function languageDataIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  if (!(LANG_DATA in n.data)) return [];
  const f = languageFile(vault, n.path), out = f.errors.map((message) => ({ key: LANG_DATA, message }));
  const p = f.data.phonology;
  if (p) {
    const bad = compileSounds(p).issues.length, wrong = (f.data.orthographies ?? []).reduce((a, o) => a + compileSpelling(p, o).errors.length, 0);
    if (bad) out.push({ key: LANG_DATA, message: `${bad} thing${bad > 1 ? "s" : ""} to look at in its sounds (language editor, Sounds)` });
    if (wrong) out.push({ key: LANG_DATA, message: `${wrong} spelling rule${wrong > 1 ? "s" : ""} to look at (language editor, Writing)` });
  }
  const wrong = readNumberRules(f.data.numbers ?? []).problems.length;
  if (wrong) out.push({ key: LANG_DATA, message: `${wrong} line${wrong > 1 ? "s" : ""} about numbers to look at (language editor, Grammar)` });
  const odd = grammarIssues(vault, n.path).length;
  if (odd) out.push({ key: LANG_DATA, message: `${odd} thing${odd > 1 ? "s" : ""} to look at in its grammar (language editor, Grammar)` });
  return out;
}
