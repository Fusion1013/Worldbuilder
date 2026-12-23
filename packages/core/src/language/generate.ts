/**
 * Words and names that sound like a language (LANGUAGES.md §9.4, §13.1): from its syllables, or
 * learnt from example names.
 */
import { isVowel } from "./ipa.ts";
import { mainSpelling, readSpelling, spell, type Orthography } from "./orthography.ts";
import { compileSounds, DEFAULT_WEIGHT, matchAt, pronounce, syllabify, weightOf, wordIssues, type Phonology } from "./phonology.ts";

export type Rng = () => number;
/** The same numbers for the same seed. */
export function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function pick<T>(rng: Rng, xs: T[], weight: (x: T) => number): T {
  let r = rng() * xs.reduce((a, x) => a + weight(x), 0);
  for (const x of xs) if ((r -= weight(x)) < 0) return x;
  return xs[xs.length - 1];
}

/** One word as sounds, or null when the rules leave no room for any. `syllables` fixes its length. */
export function makeWord(p: Phonology, rng: Rng, syllables?: number): string[] | null {
  const c = compileSounds(p);
  if (!c.templates.length) return null;
  for (let tries = 0; tries < 80; tries++) {
    const n = syllables ?? pick(rng, c.words, (w) => w[1])[0], word: string[] = [];
    for (let i = 0; i < n; i++) for (const it of pick(rng, c.templates, (t) => t.weight).items) if (it.chance >= 1 || rng() < it.chance) word.push(pick(rng, it.pool, weightOf).symbol);
    // the same sound twice running only where syllables meet reads as a slip
    if (word.some((s, i) => i > 0 && s === word[i - 1])) continue;
    if (c.never.some((x) => word.some((_, i) => matchAt(x.items, word, i) >= 0))) continue;
    if ((c.onsets || c.codas) && wordIssues(p, word).length) continue;
    return word;
  }
  return null;
}

/** Sample words, for describing a language's sound. */
export function sampleWords(p: Phonology, count = 400, seed = 7): string[][] {
  const rng = seeded(seed), out: string[][] = [];
  for (let i = 0; i < count; i++) { const w = makeWord(p, rng); if (!w) break; out.push(w); }
  return out;
}

// ---------------------------------------------------------------- names

export const NAME_KINDS = ["person", "place", "other"] as const;
export interface NameStyle {
  id: string; label: string;
  /** Which notes it names: people, places, or only when chosen. */
  kind?: (typeof NAME_KINDS)[number];
  /** How a name is put together: `{name}` is a new one, `{family}` one of another style. */
  pattern?: string;
  /** Word parts, each `ford` or `ford = river crossing`; `Porto`, with a capital, stays a word of its own, and what follows `ta'` gets one. */
  starts: string[]; ends: string[];
  /** How often a part is used, in percent (50 when not said). */
  parts?: number;
  /** Syllables: "2" or "1-3". Empty: as the language's words. */
  length?: string;
  /** Names to learn from, and whether to. */
  examples: string[];
  /** `words`: two words of the lexicon put together, stan + ford. */
  from?: "sounds" | "examples" | "words";
}

export const DEFAULT_STYLES: NameStyle[] = [
  { id: "person", label: "People", kind: "person", starts: [], ends: [], examples: [] },
  { id: "place", label: "Places", kind: "place", starts: [], ends: [], examples: [] },
];

const part = (text: string): { text: string; meaning?: string } => { const [t, ...m] = text.split("="); return { text: t.trim().replace(/^-|-$/g, ""), meaning: m.join("=").trim() || undefined }; };
export const lengthOf = (s: string | undefined): [number, number] | undefined => { const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(s ?? ""); return m && Number(m[1]) > 0 ? [Number(m[1]), Math.max(Number(m[1]), Number(m[2] ?? m[1]))] : undefined; };
const capital = (s: string) => s.replace(/\p{L}/u, (c) => c.toLocaleUpperCase());

export interface GenOptions {
  count: number; seed: number;
  length?: string; starts?: string; contains?: string; ends?: string;
  /** Names that exist already, in lower case: neither these nor ones a letter away. */
  taken?: Set<string>;
}
export interface MadeName { name: string; /** How it is said, when it comes from the sounds alone. */ ipa?: string; /** "ford: river crossing" */ meaning?: string }
/** What names are made from. */
export interface NameWord { form: string; gloss: string; /** Can stand last: ford, hill. */ last: boolean; /** Can stand first: old, stone. */ first: boolean }
export interface NameSource { phonology?: Phonology; orthographies: Orthography[]; names?: NameStyle[]; words?: NameWord[] }

/** Can this style make names: from the sounds, or from at least three examples? */
const compounds = (s: NameSource) => { const w = s.words ?? []; return w.filter((x) => x.first).length > 2 && w.some((x) => x.last); };
export const canMake = (s: NameSource, style: NameStyle) => (style.from === "words" ? compounds(s) : usesExamples(s, style) ? examplesOf(style).length >= 3 : !!s.phonology && compileSounds(s.phonology).templates.length > 0);
const usesExamples = (s: NameSource, style: NameStyle) => (style.from ?? (s.phonology?.inventory.length ? "sounds" : "examples")) === "examples";
const examplesOf = (style: NameStyle) => style.examples.map((x) => x.trim()).filter((x) => x.length > 1);
export const stylesOf = (s: NameSource) => (s.names?.length ? s.names : DEFAULT_STYLES);

export function makeNames(s: NameSource, style: NameStyle, o: GenOptions): MadeName[] {
  const rng = seeded(o.seed), out: MadeName[] = [], used = new Set<string>(), fits = (x: string | undefined, f: (n: string, q: string) => boolean, n: string) => !x?.trim() || f(n, x.trim().toLowerCase());
  const taken = byLength(o.taken);
  for (let tries = 0; out.length < o.count && tries < 400 + o.count * 60; tries++) {
    const m = oneName(s, style, rng, o.length, 0);
    if (!m) { if (tries > 40 && !out.length) break; continue; }
    const low = m.name.toLowerCase();
    // one or two letters make a word but hardly a name, unless short ones are asked for
    if (low.length < 3 && !lengthOf(o.length) && !lengthOf(style.length) && tries < 200) continue;
    if (used.has(low) || !fits(o.starts, (n, q) => n.startsWith(q), low) || !fits(o.ends, (n, q) => n.endsWith(q), low) || !fits(o.contains, (n, q) => n.includes(q), low) || tooLike(low, taken)) continue;
    used.add(low);
    out.push(m);
  }
  return out;
}

function oneName(s: NameSource, style: NameStyle, rng: Rng, length: string | undefined, depth: number): MadeName | null {
  const pattern = style.pattern?.trim() || "{name}";
  let ok = true, only: MadeName | undefined;
  const meanings: string[] = [];
  const name = pattern.replace(/\{([^}]*)\}/g, (_, key: string) => {
    const k = key.trim().toLowerCase(), other = k === "name" || k === style.id.toLowerCase() ? undefined : stylesOf(s).find((x) => x.id.toLowerCase() === k || x.label.toLowerCase() === k);
    const m = k === "name" || k === style.id.toLowerCase() ? bare(s, style, rng, length) : other && depth < 3 ? oneName(s, other, rng, undefined, depth + 1) : null;
    if (!m) { ok = false; return ""; }
    if (m.meaning) meanings.push(m.meaning);
    only = m;
    return m.name;
  }).replace(/\s+/g, " ").trim();
  if (!ok || !name) return null;
  return { name, ...(pattern === "{name}" && only?.ipa && { ipa: only.ipa }), ...(meanings.length && { meaning: meanings.join(", ") }) };
}

const own = (p: { text: string } | undefined) => !!p && /^\p{Lu}/u.test(p.text);
function bare(s: NameSource, style: NameStyle, rng: Rng, length: string | undefined): MadeName | null {
  const starts = style.starts.map(part).filter((x) => x.text), ends = style.ends.map(part).filter((x) => x.text), chance = (style.parts ?? 50) / 100;
  const start = starts.length && rng() < chance ? pick(rng, starts, () => 1) : undefined, end = ends.length && (!start || !(rng() < 0.6)) && (start ? true : rng() < chance) ? pick(rng, ends, () => 1) : undefined;
  const [lo, hi] = lengthOf(length) ?? lengthOf(style.length) ?? [0, 0], n = lo ? lo + Math.floor(rng() * (hi - lo + 1)) : undefined, parts = Number(!!start) + Number(!!end);
  let core: string | null = null, ipa: string | undefined;
  if (style.from === "words") {
    if (!compounds(s)) return null;
    const tail = pick(rng, s.words!.filter((x) => x.last), () => 1), firsts = s.words!.filter((x) => x.first && x.form !== tail.form);
    if (!firsts.length) return null;
    const head = pick(rng, firsts, () => 1);
    return { name: capital(join(head.form, tail.form.toLowerCase(), false)), meaning: `${head.form}: ${head.gloss}, ${tail.form}: ${tail.gloss}` };
  }
  if (usesExamples(s, style)) core = fromExamples(examplesOf(style), rng, n);
  else if (s.phonology) {
    // a name with a part in it is as long as one without
    const p = s.phonology, usual = parts && !n ? pick(rng, compileSounds(p).words, (w) => w[1])[0] : n;
    const w = makeWord(p, rng, usual === undefined ? undefined : Math.max(1, usual - parts));
    if (w) { core = spell(p, mainSpelling(p, s.orthographies), w); if (!parts) ipa = pronounce(p, w); }
  }
  if (!core) return null;
  const name = capital(join(join(start?.text ?? "", own(start) || /['’]$/.test(start?.text ?? "") ? capital(core) : core, own(start)), end?.text ?? "", own(end)));
  const meaning = [start, end].flatMap((x) => (x?.meaning ? [`${x.text}: ${x.meaning}`] : [])).join(", ");
  return { name, ...(ipa && { ipa }), ...(meaning && { meaning }) };
}
/** Put two parts together without doubling the letter where they meet. A part with a capital is a word of its own. */
const join = (a: string, b: string, word: boolean) => (a && b && word ? `${a} ${b}` : a && b && a[a.length - 1].toLowerCase() === b[0].toLowerCase() ? a + b.slice(1) : a + b);

// ---------- learnt from examples: which letter follows which two ----------

interface Letters { after: Map<string, Map<string, number>>; own: Set<string>; lengths: number[]; }
const learnt = new WeakMap<string[], Letters>(), lastLearnt = new Map<string, Letters>();
function learn(examples: string[]): Letters {
  const done = learnt.get(examples), key = examples.join("\n"), same = done ?? lastLearnt.get(key);
  if (same) return same;
  const after = new Map<string, Map<string, number>>(), note = (k: string, c: string) => { const m = after.get(k) ?? new Map<string, number>(); m.set(c, (m.get(c) ?? 0) + 1); after.set(k, m); };
  const own = new Set<string>(), lengths: number[] = [];
  for (const x of examples) for (const w of x.toLowerCase().normalize("NFC").split(/\s+/)) {
    if (w.length < 2) continue;
    own.add(w); lengths.push(w.length);
    const s = "^^" + w + "$";
    for (let i = 2; i < s.length; i++) { note(s.slice(i - 2, i), s[i]); note(s[i - 1], s[i]); }
  }
  const l = { after, own, lengths };
  learnt.set(examples, l); lastLearnt.clear(); lastLearnt.set(key, l);
  return l;
}
function fromExamples(examples: string[], rng: Rng, syllables?: number): string | null {
  const l = learn(examples);
  if (!l.lengths.length) return null;
  const min = Math.max(2, Math.min(...l.lengths) - 1), max = Math.max(...l.lengths) + 2, beats = (w: string) => w.match(/[aeiouyàáâäãåæèéêëìíîïòóôöõøùúûüýœ]+/g)?.length ?? 1;
  for (let tries = 0; tries < 120; tries++) {
    let s = "^^";
    while (s.length < max + 3) {
      // now and then only the last letter counts, so that few examples still give new names
      const two = l.after.get(s.slice(-2)), one = l.after.get(s.slice(-1)), from = two && (two.size > 1 || !one || rng() < 0.7) ? two : one ?? two;
      if (!from) break;
      // by the last letter alone, a letter could be doubled over and over
      const next = [...from].filter(([c]) => from === two || c !== s[s.length - 1]);
      if (!next.length) break;
      const c = pick(rng, next, (x) => x[1])[0];
      if (c === "$") break;
      s += c;
    }
    const w = s.slice(2);
    if (w.length < min || w.length > max || l.own.has(w) || /(.)\1\1/u.test(w) || (syllables && beats(w) !== syllables)) continue;
    return w;
  }
  return null;
}

/** Make a language's sounds as common as they are in these words. Words that can't be read are left out. */
export function fitWeights(p: Phonology, o: Orthography, words: string[]): { phonology: Phonology; read: number; unread: string[] } {
  const count = new Map<string, number>(), sizes = new Map<number, number>(), unread: string[] = [];
  for (const x of words) {
    const r = readSpelling(p, o, x);
    if (!r) { unread.push(x); continue; }
    for (const s of r.word) count.set(s, (count.get(s) ?? 0) + 1);
    const n = syllabify(p, r.word).length;
    sizes.set(n, (sizes.get(n) ?? 0) + 1);
  }
  const read = words.length - unread.length;
  if (!read) return { phonology: p, read, unread };
  const topOf = (v: boolean) => Math.max(1, ...p.inventory.filter((x) => isVowel(x.symbol) === v).map((x) => count.get(x.symbol) ?? 0));
  const tops = [topOf(false), topOf(true)];
  // unheard sounds become rare, not gone
  const inventory = p.inventory.map((x) => { const w = Math.max(0.5, Math.round(((count.get(x.symbol) ?? 0) / tops[Number(isVowel(x.symbol))]) * 20) / 2); return { ...x, weight: w === DEFAULT_WEIGHT ? undefined : w }; });
  return { phonology: { ...p, inventory, words: Object.fromEntries([...sizes].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v])) }, read, unread };
}

// ---------- names that exist already ----------

export const byLength = (taken?: Set<string>) => { const m = new Map<number, string[]>(); for (const t of taken ?? []) m.set(t.length, [...(m.get(t.length) ?? []), t]); return m; };
/** The same as a name in use, or one letter from it. */
export function tooLike(name: string, taken: Map<number, string[]>): boolean {
  for (const d of [-1, 0, 1]) for (const t of taken.get(name.length + d) ?? []) {
    if (t === name) return true;
    if (name.length < 4) continue;
    let i = 0, j = 0;
    while (i < name.length && i < t.length && name[i] === t[i]) i++;
    while (j < name.length - i && j < t.length - i && name[name.length - 1 - j] === t[t.length - 1 - j]) j++;
    if (Math.max(name.length, t.length) - i - j <= 1) return true;
  }
  return false;
}
