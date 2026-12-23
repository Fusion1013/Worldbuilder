/**
 * A language's sounds and how words are built from them (LANGUAGES.md §6): the inventory, sound
 * classes, syllable templates, what never occurs, stress, and what all that says in plain words.
 */
import { cleanIpa, FEATURES, inEnglish, isVowel, segment, sonority, soundInfo } from "./ipa.ts";

export interface Phoneme { symbol: string; /** How common it is, 1–10 (5 when not said). */ weight?: number; note?: string }
export interface SyllableTemplate { pattern: string; weight?: number }
export const STRESS_RULES = ["none", "first", "last", "penultimate", "weight"] as const;
export type StressRule = (typeof STRESS_RULES)[number];
export interface Phonology {
  inventory: Phoneme[];
  /** Name (one capital letter) -> "p t k" or "[+voice -sonorant]". C and V are there without saying. */
  classes: Record<string, string>;
  syllables: SyllableTemplate[];
  /** Syllables in a word -> how common. */
  words: Record<string, number>;
  /** What never occurs: `ŋ#` at an end, `#ŋ` at a start, `tl` anywhere. */
  never: string[];
  /** Consonant clusters allowed at the start and end of a syllable. Empty: whatever the templates give. */
  onsets: string[]; codas: string[];
  stress: StressRule;
}

export const DEFAULT_WEIGHT = 5;
export const weightOf = (p: { weight?: number }) => p.weight ?? DEFAULT_WEIGHT;

// ---------------------------------------------------------------- patterns (also used by spelling rules)

export type Test = (s: string) => boolean;
export interface PatternItem { /** The edge of the word: `#`. */ edge?: boolean; test: Test; /** The one sound it stands for. */ symbol?: string }
export interface Sounds { symbols: string[]; classes: Map<string, Test> }

function featureTest(text: string): Test | string {
  const want: [boolean, string][] = [];
  for (const m of text.matchAll(/([+−-])\s*([^\s+−-]*)/g)) {
    if (!FEATURES.has(m[2])) return `"${m[2]}" isn't a feature; some are voice, nasal, sibilant, high, long`;
    want.push([m[1] === "+", m[2]]);
  }
  return want.length ? (s) => { const f = soundInfo(s).features; return want.every(([on, n]) => f.has(n) === on); } : "a feature set needs + or -, like [+voice]";
}

/** What a class or `[…]` holds: features, or sounds and other classes. */
function setTest(text: string, s: Sounds): Test | string {
  const t = text.trim().replace(/^\[([^\]]*)\]$/, "$1").trim();
  if (!t) return "a set needs at least one sound";
  if (/^[+−-]/.test(t)) return featureTest(t);
  const not = t.startsWith("^"), items = parsePattern(not ? t.slice(1) : t, s);
  if (typeof items === "string") return items;
  if (items.some((i) => i.edge)) return "# can't be in a set";
  return (x) => items.some((i) => i.test(x)) !== not;
}

/** `V`, `ŋ#`, `[aou]`, `[+voice]C`: a run of sounds, classes and word edges. A text is what is wrong with it. */
export function parsePattern(text: string, s: Sounds): PatternItem[] | string {
  const out: PatternItem[] = [], src = cleanIpa(text);
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "#") { out.push({ edge: true, test: () => false }); i++; continue; }
    if (c === "[") {
      const end = src.indexOf("]", i);
      if (end < 0) return "a [ has no ]";
      const t = setTest(src.slice(i + 1, end), s);
      if (typeof t === "string") return t;
      out.push({ test: t }); i = end + 1; continue;
    }
    if (/[A-Z]/.test(c)) {
      const t = s.classes.get(c);
      if (!t) return `there is no class ${c}`;
      out.push({ test: t }); i++; continue;
    }
    if (/[\](){}/_>:]/.test(c)) return `${c} isn't expected here`;
    let end = i + 1;
    while (end < src.length && !/[\s#[\]A-Z(){}/_>]/.test(src[end])) end++;
    for (const x of segment(src.slice(i, end), s.symbols)) out.push({ test: (y) => y === x, symbol: x });
    i = end;
  }
  return out;
}

/** Where a pattern that starts at `i` ends, or -1. */
export function matchAt(items: PatternItem[], word: string[], i: number): number {
  let at = i;
  for (const p of items) {
    if (p.edge) { if (at !== 0 && at !== word.length) return -1; continue; }
    if (at >= word.length || !p.test(word[at])) return -1;
    at++;
  }
  return at;
}

// ---------------------------------------------------------------- compiled

export interface TemplateItem { test: Test; pool: Phoneme[]; /** 0–1: how often it is there. */ chance: number; vowel: boolean }
export interface CompiledSounds extends Sounds {
  templates: { items: TemplateItem[]; weight: number; pattern: string }[];
  never: { items: PatternItem[]; text: string }[];
  onsets: Set<string> | null; codas: Set<string> | null;
  words: [n: number, weight: number][];
  issues: { where: "inventory" | "classes" | "syllables" | "never" | "clusters"; message: string; what?: string }[];
}

const compiled = new WeakMap<Phonology, CompiledSounds>();

/** The syllable a template describes: `(S)(R)V(N:30)`, where ( ) may be left out, 30% of the time kept. */
function parseTemplate(text: string, s: Sounds, inventory: Phoneme[]): TemplateItem[] | string {
  const src = cleanIpa(text).trim(), out: TemplateItem[] = [];
  if ((src.match(/\(/g)?.length ?? 0) !== (src.match(/\)/g)?.length ?? 0)) return "a bracket isn't closed";
  const known = s.symbols.filter((x) => x.length > 1).sort((a, b) => b.length - a.length);
  // sounds of several letters outside brackets are taken as one
  let rest = src;
  while (rest.trim()) {
    rest = rest.trimStart();
    const many = known.find((k) => rest.startsWith(k)), opt = many ? null : /^\(\s*([^():]+?)\s*(?::\s*(\d+)\s*%?)?\s*\)/.exec(rest);
    const one = many || opt ? null : /^(?:\[[^\]]*\]|\S)/u.exec(rest), piece = many ?? opt?.[1] ?? one![0];
    const items = parsePattern(piece, s);
    if (typeof items === "string") return items;
    if (items.some((i) => i.edge)) return "# has no place in a syllable";
    if (opt && items.length !== 1) return `(${opt[1]}) should hold one sound or class`;
    for (const { test } of items) {
      const pool = inventory.filter((p) => test(p.symbol) && weightOf(p) > 0);
      if (!pool.length) return `nothing in the inventory fits ${piece}`;
      out.push({ test, pool, chance: opt ? Math.min(100, Number(opt[2] ?? 50)) / 100 : 1, vowel: pool.every((p) => isVowel(p.symbol)) });
    }
    rest = rest.slice(many ? many.length : opt ? opt[0].length : one![0].length);
  }
  if (!out.length) return "it is empty";
  if (out.filter((i) => i.vowel && i.chance === 1).length !== 1) return "a syllable needs one vowel that is always there";
  return out;
}

export function compileSounds(p: Phonology): CompiledSounds {
  const done = compiled.get(p);
  if (done) return done;
  const symbols = p.inventory.map((x) => x.symbol), classes = new Map<string, Test>([["C", (s) => !isVowel(s)], ["V", isVowel]]);
  const issues: CompiledSounds["issues"] = [], s: Sounds = { symbols, classes };
  const has = new Set(symbols), stray = (text: string) => segment(text.replace(/\[[^\]]*\]|[#^A-Z]/g, " "), symbols).filter((x) => !has.has(x));
  // classes can name each other in any order; one that is still unresolved at the end goes round in a loop or is wrong
  let left = Object.entries(p.classes), why = new Map<string, string>();
  for (let again = true; again && left.length; ) {
    again = false;
    for (const [name, text] of left) {
      if (!/^[A-Z]$/.test(name)) { why.set(name, "a class is named by one capital letter"); continue; }
      const own = new Map(classes);
      for (const [n] of left) own.delete(n);   // not the built-in C while C is being redefined
      const t = setTest(cleanIpa(text), { symbols, classes: own });
      if (typeof t === "string") { why.set(name, t); continue; }
      classes.set(name, t); left = left.filter(([n]) => n !== name); again = true;
    }
  }
  for (const [name] of left) issues.push({ where: "classes", what: name, message: `Class ${name}: ${why.get(name)}` });
  for (const [name, text] of Object.entries(p.classes)) { const x = stray(cleanIpa(text)); if (x.length) issues.push({ where: "classes", what: name, message: `Class ${name} has ${x.join(", ")}, which ${x.length > 1 ? "aren't" : "isn't"} in the inventory` }); }

  if (p.inventory.length && !symbols.some(isVowel)) issues.push({ where: "inventory", message: "There is no vowel" });
  for (const x of p.inventory) if (!soundInfo(x.symbol).base) issues.push({ where: "inventory", what: x.symbol, message: `${x.symbol} isn't in the charts, so classes by feature leave it out` });
  const templates: CompiledSounds["templates"] = [];
  for (const t of p.syllables) {
    const items = parseTemplate(t.pattern, s, p.inventory);
    if (typeof items === "string") issues.push({ where: "syllables", what: t.pattern, message: `${t.pattern}: ${items}` });
    else templates.push({ items, weight: weightOf(t), pattern: t.pattern });
  }
  if (templates.length) for (const x of p.inventory) if (weightOf(x) > 0 && !templates.some((t) => t.items.some((i) => i.chance > 0 && i.test(x.symbol)))) issues.push({ where: "inventory", what: x.symbol, message: `${x.symbol} is in no syllable, so no word gets it` });
  const never: CompiledSounds["never"] = [];
  for (const text of p.never) {
    const items = parsePattern(text.replace(/^\*/, ""), s);
    if (typeof items === "string") issues.push({ where: "never", what: text, message: `${text}: ${items}` });
    else if (items.some((i) => !i.edge)) never.push({ items, text });
  }
  const list = (xs: string[]) => {
    if (!xs.length) return null;
    for (const x of xs) { const no = stray(x); if (no.length) issues.push({ where: "clusters", what: x, message: `${x} has ${no.join(", ")}, not in the inventory` }); }
    return new Set(xs.map((x) => segment(x, symbols).join("\u0001")));
  };
  const words = Object.entries(p.words).map(([n, w]) => [Number(n), Number(w)] as [number, number]).filter(([n, w]) => Number.isInteger(n) && n > 0 && n < 13 && w > 0).sort((a, b) => a[0] - b[0]);
  const out: CompiledSounds = { ...s, templates, never, onsets: list(p.onsets), codas: list(p.codas), words: words.length ? words : [[1, 2], [2, 5], [3, 2]], issues };
  compiled.set(p, out);
  return out;
}

// ---------------------------------------------------------------- syllables, stress and what is allowed

/** Can these consonants begin (or end) a syllable? */
function clusterOk(c: CompiledSounds, cluster: string[], side: "onset" | "coda"): boolean {
  if (!cluster.length) return true;
  const list = side === "onset" ? c.onsets : c.codas;
  if (list && cluster.length > 1) return list.has(cluster.join("\u0001"));
  if (!c.templates.length) return cluster.every((x, i) => !i || (side === "onset" ? sonority(cluster[i - 1]) < sonority(x) : sonority(cluster[i - 1]) > sonority(x)));
  return c.templates.some(({ items }) => {
    const v = items.findIndex((i) => i.vowel && i.chance === 1), part = side === "onset" ? items.slice(0, v) : items.slice(v + 1);
    const fits = (i: number, j: number): boolean => (j === cluster.length ? part.slice(i).every((x) => x.chance < 1) : i < part.length && ((part[i].chance > 0 && part[i].test(cluster[j]) && fits(i + 1, j + 1)) || (part[i].chance < 1 && fits(i + 1, j))));
    return fits(0, 0);
  });
}

/** Split a word into syllables: as many consonants as may begin a syllable go with the vowel after them. */
export function syllabify(p: Phonology, word: string[]): string[][] {
  const c = compileSounds(p), nuclei = word.flatMap((s, i) => (isVowel(s) ? [i] : []));
  if (nuclei.length < 2) return word.length ? [word] : [];
  const cuts = [0];
  for (let k = 1; k < nuclei.length; k++) {
    let at = nuclei[k - 1] + 1;
    while (at < nuclei[k] && !clusterOk(c, word.slice(at, nuclei[k]), "onset")) at++;
    cuts.push(at);
  }
  return cuts.map((a, i) => word.slice(a, cuts[i + 1] ?? word.length));
}

/** Which syllable is stressed, or -1. `weight`: the last but one when it is long or closed, else the one before. */
export function stressed(p: Phonology, syllables: string[][]): number {
  const n = syllables.length;
  if (n < 2) return p.stress === "none" ? -1 : n - 1;
  switch (p.stress) {
    case "first": return 0;
    case "last": return n - 1;
    case "penultimate": return n - 2;
    case "weight": { const s = syllables[n - 2], v = s.find(isVowel); return !v || soundInfo(v).long || soundInfo(v).glide || !isVowel(s[s.length - 1]) ? n - 2 : Math.max(0, n - 3); }
    default: return -1;
  }
}

/** `/ˈkar.do/` */
export function pronounce(p: Phonology, word: string[]): string {
  const sy = syllabify(p, word), at = stressed(p, sy);
  return "/" + sy.map((s, i) => (i === at && sy.length > 1 ? "ˈ" : i ? "." : "") + s.join("")).join("") + "/";
}

/** What a word breaks: a sound the language lacks, something that never occurs, a cluster that isn't allowed. */
export function wordIssues(p: Phonology, word: string[]): string[] {
  const c = compileSounds(p), out: string[] = [];
  const no = [...new Set(word.filter((s) => !c.symbols.includes(s)))];
  if (no.length) out.push(`${no.join(", ")} ${no.length > 1 ? "aren't" : "isn't"} among its sounds`);
  for (const n of c.never) if (word.some((_, i) => matchAt(n.items, word, i) >= 0)) out.push(`it has ${n.text}`);
  for (const s of syllabify(p, word)) {
    const v = s.findIndex(isVowel), on = v < 0 ? s : s.slice(0, v), co = v < 0 ? [] : s.slice(s.findLastIndex(isVowel) + 1);
    if (!clusterOk(c, on, "onset")) out.push(`no syllable begins with ${on.join("")}`);
    if (!clusterOk(c, co, "coda")) out.push(`no syllable ends with ${co.join("")}`);
  }
  return [...new Set(out)];
}

// ---------------------------------------------------------------- nudges ("longer words", "more clusters")

export const NUDGES = {
  longer: "Longer words", shorter: "Shorter words", clusters: "More clusters", simpler: "Fewer clusters", closed: "More final consonants", open: "More open syllables",
} as const;
export type Nudge = keyof typeof NUDGES;

const reweigh = (xs: [string, number][]): Record<string, number> => { const top = Math.max(...xs.map((x) => x[1])); return Object.fromEntries(xs.map(([n, w]) => [n, Math.max(0, Math.round((w / top) * 100) / 10)] as const).filter(([, w]) => w > 0)); };

/** One step in a direction; null when there is nothing left to change that way. */
export function nudge(p: Phonology, by: Nudge): Phonology | null {
  const c = compileSounds(p);
  if (by === "longer" || by === "shorter") {
    const up = by === "longer", xs = [...c.words], [last, lw] = xs[xs.length - 1], [first, fw] = xs[0];
    if (up && last < 6) xs.push([last + 1, 0.4 * lw]);
    if (!up && first > 1) xs.unshift([first - 1, 0.4 * fw]);
    const words = reweigh(xs.map(([n, w]) => [String(n), w * (up ? 1.6 : 1 / 1.6) ** n] as [string, number]).filter(([, w], _, all) => w > 0.03 * Math.max(...all.map((x) => x[1]))));
    return JSON.stringify(words) === JSON.stringify(p.words) || xs.length === 1 ? null : { ...p, words };
  }
  // how often the parts of a syllable that may be left out are there
  const more = by === "clusters" || by === "closed", onset = by === "clusters" || by === "simpler";
  let changed = false;
  const syllables = p.syllables.map((t) => {
    const parts = [...t.pattern.matchAll(/\([^)]*\)|\[[^\]]*\]|\S/gu)].map((m) => m[0]), good = c.templates.find((x) => x.pattern === t.pattern);
    if (!good || parts.length !== good.items.length) return t;
    const v = good.items.findIndex((i) => i.vowel && i.chance === 1);
    const pattern = parts.map((x, i) => {
      const m = /^\(\s*([^:)]+?)\s*(?::\s*(\d+)\s*%?)?\s*\)$/.exec(x);
      if (!m || (onset ? !(v > 1 && i < v) && !(i > v + 1) : i <= v)) return x;
      const now = Number(m[2] ?? 50), next = more ? Math.min(95, Math.max(now + 5, Math.round(now * 1.5))) : Math.round(now / 1.5) < 5 ? 5 : Math.round(now / 1.5);
      if (more ? next <= now : next >= now) return x;
      changed = true;
      return `(${m[1]}:${next})`;
    }).join("");
    return { ...t, pattern };
  });
  return changed ? { ...p, syllables } : null;
}

// ---------------------------------------------------------------- in plain words

const listed = (xs: string[]) => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);
const often = (x: number) => (x > 0.9 ? "almost always" : x > 0.65 ? "mostly" : x > 0.35 ? "about half the time" : x > 0.1 ? "sometimes" : "rarely");

/** What the settings mean, measured on sample words. */
export function describeSounds(p: Phonology, sample: string[][]): string[] {
  const v = p.inventory.filter((x) => isVowel(x.symbol)).length, n = p.inventory.length, out: string[] = [];
  if (!n) return ["No sounds yet."];
  out.push(`${n} sounds: ${n - v} consonant${n - v === 1 ? "" : "s"} and ${v} vowel${v === 1 ? "" : "s"}.`);
  const odd = p.inventory.map((x) => x.symbol).filter((s) => !inEnglish(s));
  if (odd.length) out.push(`Not in English: ${odd.slice(0, 10).join(", ")}${odd.length > 10 ? "…" : ""}.`);
  if (!sample.length) return out;
  const open = sample.filter((w) => isVowel(w[w.length - 1])).length / sample.length;
  out.push(`Words ${often(open)} end in a vowel.`);
  const count = (at: (w: string[]) => string[]) => { const m = new Map<string, number>(); for (const w of sample) { const c = at(w); if (c.length > 1) m.set(c.join(""), (m.get(c.join("")) ?? 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
  const line = (cs: [string, number][], where: string) => { const share = cs.reduce((a, c) => a + c[1], 0) / sample.length; out.push(share < 0.02 ? `Hardly any words ${where} with several consonants.` : `Words ${often(share)} ${where} with several consonants, such as ${listed(cs.slice(0, 3).map((c) => c[0]))}.`); };
  line(count((w) => w.slice(0, Math.max(0, w.findIndex(isVowel)))), "begin");
  line(count((w) => w.slice(w.findLastIndex(isVowel) + 1)), "end");
  const len = new Map<number, number>();
  for (const w of sample) { const k = w.filter(isVowel).length; len.set(k, (len.get(k) ?? 0) + 1); }
  const top = [...len].sort((a, b) => b[1] - a[1])[0][0], ks = [...len].filter(([, x]) => x > sample.length * 0.02).map(([k]) => k), lo = Math.min(...ks), hi = Math.max(...ks);
  out.push(lo === hi ? `Words have ${lo} syllable${lo === 1 ? "" : "s"}.` : `Words have ${lo} to ${hi} syllables, most often ${top}.`);
  const st: Record<StressRule, string> = { none: "", first: "The first syllable is stressed.", last: "The last syllable is stressed.", penultimate: "The last syllable but one is stressed.", weight: "Stress falls near the end, on a heavy syllable if it can." };
  if (st[p.stress]) out.push(st[p.stress]);
  return out;
}
