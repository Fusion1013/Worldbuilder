/**
 * Spelling (LANGUAGES.md §7.1): ordered rules that write sounds as letters, `k > c / _[aou]`, and
 * reading a spelling back into sounds.
 */
import { plainLetters, segment, soundInfo } from "./ipa.ts";
import { compileSounds, matchAt, parsePattern, type CompiledSounds, type PatternItem, type Phonology } from "./phonology.ts";

export interface Orthography { id: string; label?: string; /** The one forms are shown in. */ default?: boolean; /** A script note: `[[Aldic runes]]`. */ script?: string; rules: string[] }

interface Rule { target: PatternItem[]; out: string; before: PatternItem[]; after: PatternItem[]; line: number }
export interface CompiledSpelling { rules: Rule[]; errors: { line: number; message: string }[]; sounds: CompiledSounds }

const cache = new WeakMap<Phonology, WeakMap<Orthography, CompiledSpelling>>();

export function compileSpelling(p: Phonology, o: Orthography): CompiledSpelling {
  let m = cache.get(p);
  if (!m) cache.set(p, (m = new WeakMap()));
  const done = m.get(o);
  if (done) return done;
  const sounds = compileSounds(p), rules: Rule[] = [], errors: CompiledSpelling["errors"] = [];
  o.rules.forEach((raw, line) => {
    const text = raw.replace(/\/\/.*$/, "").trim();
    if (!text) return;
    const fail = (message: string) => { errors.push({ line, message }); };
    const cut = /^(.*?)\s*(?:>|→)\s*([^/]*?)\s*(?:\/\s*(.*))?$/.exec(text);
    if (!cut || !cut[1]) return fail("a rule looks like θ > th, or k > c / _[aou]");
    const env = cut[3]?.split("_");
    if (env && env.length !== 2) return fail("what follows / needs one _ where the sound stands");
    const [target, before, after] = [cut[1], env?.[0] ?? "", env?.[1] ?? ""].map((x) => parsePattern(x, sounds));
    for (const x of [target, before, after]) if (typeof x === "string") return fail(x);
    const t = target as PatternItem[];
    if (!t.length || t.some((i) => i.edge)) return fail("before > goes a sound");
    const strange = t.map((i) => i.symbol).filter((s): s is string => !!s && !sounds.symbols.includes(s));
    if (strange.length) fail(`${strange.join(", ")} isn't among the sounds, so this rule does nothing`);
    rules.push({ target: t, out: /^(0|∅)$/.test(cut[2]) ? "" : cut[2].normalize("NFC"), before: before as PatternItem[], after: after as PatternItem[], line });
  });
  const c = { rules, errors, sounds };
  m.set(o, c);
  return c;
}

const width = (xs: PatternItem[]) => xs.filter((x) => !x.edge).length;
const holds = (r: Rule, word: string[], i: number): number => {
  const end = matchAt(r.target, word, i);
  if (end < 0) return -1;
  const from = i - width(r.before);
  return from >= 0 && matchAt(r.before, word, from) === i && matchAt(r.after, word, end) >= 0 ? end : -1;
};

/** Spell a word: at each sound the first rule that fits writes it; a sound with no rule gets plain letters. */
export function spell(p: Phonology, o: Orthography, word: string[]): string {
  const { rules } = compileSpelling(p, o);
  let out = "";
  for (let i = 0; i < word.length; ) {
    let end = -1;
    for (const r of rules) if ((end = holds(r, word, i)) >= 0) { out += r.out; break; }
    if (end < 0) { out += plainLetters(word[i]); end = i + 1; }
    i = end;
  }
  return out.normalize("NFC");
}

/** The sounds a spelling stands for. `sure` is false when it could be read in more than one way; undefined when it can't be read. */
export function readSpelling(p: Phonology, o: Orthography, text: string): { word: string[]; sure: boolean } | undefined {
  const { rules, sounds } = compileSpelling(p, o), src = text.normalize("NFC").toLowerCase().replace(/[\s-]+/g, "");
  if (!src) return undefined;
  // what each spelling can stand for, longest first so that sh is tried before s
  const ways: { out: string; sounds: string[] }[] = [];
  for (const r of rules) {
    if (!r.out) continue;
    let seqs: string[][] = [[]];
    for (const it of r.target) seqs = seqs.flatMap((q) => sounds.symbols.filter((s) => it.test(s)).map((s) => [...q, s])).slice(0, 400);
    for (const s of seqs) ways.push({ out: r.out.toLowerCase(), sounds: s });
  }
  for (const s of sounds.symbols) { const out = plainLetters(s); if (out) ways.push({ out, sounds: [s] }); }
  ways.sort((a, b) => b.out.length - a.out.length);
  const found: string[][] = [];
  let steps = 0;
  const go = (i: number, word: string[]) => {
    if (found.length > 1 || ++steps > 20000) return;
    if (i === src.length) { if (spell(p, o, word).toLowerCase() === src && !found.some((f) => f.join(" ") === word.join(" "))) found.push(word); return; }
    for (const w of ways) if (src.startsWith(w.out, i)) go(i + w.out.length, [...word, ...w.sounds]);
  };
  go(0, []);
  return found.length ? { word: found[0], sure: found.length === 1 && steps <= 20000 } : undefined;
}

/** Sounds that are written alike, so a spelling doesn't say which is meant. */
export function sameSpelling(p: Phonology, o: Orthography): { out: string; symbols: string[] }[] {
  const { rules, sounds } = compileSpelling(p, o), by = new Map<string, Set<string>>();
  for (const s of sounds.symbols) {
    const own = rules.filter((r) => r.target.length === 1 && r.target[0].test(s)), outs = own.map((r) => r.out);
    if (!own.some((r) => !r.before.length && !r.after.length)) outs.push(plainLetters(s));
    for (const o of outs) by.set(o, (by.get(o) ?? new Set()).add(s));
  }
  return [...by].filter(([, s]) => s.size > 1).map(([out, s]) => ({ out, symbols: [...s] }));
}

/** Rules to start from: plain letters, with an accent on long vowels. */
export function suggestRules(p: Phonology): string[] {
  return p.inventory.flatMap(({ symbol }) => {
    const i = soundInfo(symbol), plain = plainLetters(symbol), out = i.vowel && i.long && [...plain].length === 1 ? (plain + "\u0301").normalize("NFC") : plain;
    return out === symbol ? [] : [`${symbol} > ${out}`];
  });
}

/** The spelling a language's words are shown in; plain letters when it has none. */
export function mainSpelling(p: Phonology, all: Orthography[]): Orthography {
  // how a script is written with is no spelling to show words in
  const own = all.filter((x) => !x.script), o = own.find((x) => x.default) ?? own[0];
  if (o) return o;
  let made = plain.get(p);
  if (!made) plain.set(p, (made = { id: "plain", label: "Plain letters", rules: suggestRules(p) }));
  return made;
}
const plain = new WeakMap<Phonology, Orthography>();

/** Sounds typed by hand (IPA), or a spelling when it can be read. */
export const readForm = (p: Phonology, text: string): string[] => segment(text, p.inventory.map((x) => x.symbol));
