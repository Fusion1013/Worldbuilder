/**
 * Counting in a language (LANGUAGES.md §13.8): the words come from the lexicon by their meaning ("one",
 * "twenty"), and a few lines say how the others are put together:
 *
 *   13-19: {n-10}tene          three-ten
 *   x10: {x}tig                three tens
 *   x100: {x} hund             three hundreds
 *   + x10: {small} and {big}   three and thirty
 *   +: {big} {small}           after anything else
 *   11: endleof                a word of its own, when the lexicon has none
 *
 * `x20` makes a language count by twenties. The steps can be any numbers.
 */
import type { Cursor } from "../time.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { languageSounds } from "./data.ts";
import { formAt, wordsStamp } from "./evolve.ts";
import { lexicon, plainGloss, wordAt } from "./lexicon.ts";

const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const POWERS: [number, string][] = [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"], [100, "hundred"]];
/** A number in English: 21 is "twenty-one". */
export function englishNumber(n: number): string {
  if (n < 20) return SMALL[n];
  if (n < 100) return TENS[Math.floor(n / 10) - 2] + (n % 10 ? `-${SMALL[n % 10]}` : "");
  const [p, name] = POWERS.find(([x]) => n >= x)!, rest = n % p;
  return `${englishNumber(Math.floor(n / p))} ${name}${rest ? (rest < 100 ? " and " : " ") + englishNumber(rest) : ""}`;
}
/** What a meaning counts, if it is a number: "three", "twenty-one", "hundred", "12". */
export function readNumber(text: string): number | undefined {
  const s = text.trim().toLowerCase();
  if (/^\d[\d,]*$/.test(s)) return Number(s.replace(/,/g, ""));
  let total = 0, part = 0, any = false;
  for (const w of s.replace(/-/g, " ").split(/\s+/)) {
    const a = SMALL.indexOf(w), b = TENS.indexOf(w), p = POWERS.find(([, name]) => name === w)?.[0];
    if (a >= 0) part += a; else if (b >= 0) part += 20 + b * 10; else if (p === 100) part = (part || 1) * 100; else if (p) { total += (part || 1) * p; part = 0; } else if (w === "and" && any) continue; else return undefined;
    any = true;
  }
  return any ? total + part : undefined;
}

type Rule = { line: number; pattern: string } & ({ k: "word"; n: number } | { k: "range"; from: number; to: number } | { k: "times"; step: number } | { k: "plus"; step?: number });
export interface NumberRules { rules: Rule[]; problems: { line: number; message: string }[] }
const compiled = new WeakMap<string[], NumberRules>();
export function readNumberRules(lines: string[]): NumberRules {
  const had = compiled.get(lines);
  if (had) return had;
  const out: NumberRules = { rules: [], problems: [] };
  lines.forEach((text, line) => {
    if (!text.trim() || text.trim().startsWith("//")) return;
    const m = /^\s*(?:(\d+)\s*[-–]\s*(\d+)|(\d+)|x\s*(\d+)|(\+)\s*(?:x\s*(\d+))?)\s*:\s*(.*?)\s*$/.exec(text), bad = (message: string) => { out.problems.push({ line, message }); };
    if (!m) return bad("a line starts with a number, a range such as 13-19, x10 for tens, or + for what comes after them, and then a colon");
    const pattern = m[7], slots = [...pattern.matchAll(/\{([^}]*)\}/g)].map((x) => x[1].replace(/\s/g, ""));
    if (!pattern) return bad("nothing after the colon");
    const allow = (ok: (s: string) => boolean, what: string) => { const no = slots.find((s) => !ok(s)); if (no === undefined) return true; bad(`{${no}} isn't known here; use ${what}`); return false; };
    const sum = (s: string) => /^(n-\d+|\d+-n|\d+)$/.test(s);
    if (m[1]) { const from = Number(m[1]), to = Number(m[2]); if (to < from) return bad(`${m[1]}-${m[2]} runs backwards`); if (allow(sum, "{n-10} for the word for ten less, {20-n}, or {10}")) out.rules.push({ k: "range", from, to, pattern, line }); }
    else if (m[3]) { if (allow((s) => /^\d+$/.test(s), "{10} for the word for ten")) out.rules.push({ k: "word", n: Number(m[3]), pattern, line }); }
    else if (m[4]) { const step = Number(m[4]); if (step < 2) return bad("a step is 2 or more"); if (!slots.includes("x")) return bad("say with {x} where how many there are goes"); if (allow((s) => s === "x" || /^\d+$/.test(s), "{x} for how many")) out.rules.push({ k: "times", step, pattern, line }); }
    else { if (!slots.includes("big") || !slots.includes("small")) return bad("use {big} and {small} for the two parts"); if (allow((s) => s === "big" || s === "small", "{big} and {small}")) out.rules.push({ k: "plus", ...(m[6] && { step: Number(m[6]) }), pattern, line }); }
  });
  compiled.set(lines, out);
  return out;
}

const words = new WeakMap<object, Map<string, Map<number, string>>>();
/** The numbers a language has words for in its lexicon. */
export function numberWords(vault: Vault, lang: VaultPath, t: Cursor = null): Map<number, string> {
  const stamp = wordsStamp(vault), all = words.get(stamp) ?? new Map<string, Map<number, string>>(), key = `${lang}|${t}`, had = all.get(key);
  words.set(stamp, all);
  if (had) return had;
  if (all.size > 60) all.clear();
  const out = new Map<number, string>();
  for (const w of lexicon(vault, lang)) {
    // "one" can also be a pronoun, and "second" a time
    if (w.entry.pos !== undefined && w.entry.pos !== "num" && w.entry.pos !== "n") continue;
    const n = plainGloss(w.entry.senses[0]?.gloss ?? "").map(readNumber).find((x) => x !== undefined);
    if (n !== undefined && wordAt(vault, w.entry, t) === "used" && (!out.has(n) || w.entry.pos === "num")) out.set(n, formAt(vault, lang, w.entry.id, t)?.form ?? w.entry.form);
  }
  all.set(key, out);
  return out;
}
export interface Counted { text?: string; /** What is missing, in words. */ missing?: string }
/** A number in words. */
export function sayNumber(vault: Vault, lang: VaultPath, n: number, t: Cursor = null, lines = languageSounds(vault, lang).numbers ?? NONE): Counted {
  if (!Number.isInteger(n) || n < 0 || n > 1e12) return { missing: "only whole numbers from 0" };
  const own = numberWords(vault, lang, t), { rules } = readNumberRules(lines), going = new Set<number>();
  const fill = (p: string, f: (slot: string) => string) => p.replace(/\{([^}]*)\}/g, (_, s: string) => f(s.replace(/\s/g, ""))).replace(/\s+/g, " ").trim();
  const say = (x: number): string => {
    const had = own.get(x);
    if (had !== undefined) return had;
    // {n-10} of 5 is nothing, and a line can lead back to itself
    if (x < 0 || going.has(x) || going.size > 60) throw new Missing(x);
    going.add(x);
    try {
      const word = rules.find((r) => r.k === "word" && r.n === x), range = word ?? rules.find((r) => r.k === "range" && x >= r.from && x <= r.to);
      if (range) return fill(range.pattern, (s) => { const m = /^(?:n-(\d+)|(\d+)-n|(\d+))$/.exec(s)!; return say(m[1] ? x - Number(m[1]) : m[2] ? Number(m[2]) - x : Number(m[3])); });
      const times = rules.filter((r) => r.k === "times" && r.step <= x).sort((a, b) => (b as { step: number }).step - (a as { step: number }).step)[0] as Extract<Rule, { k: "times" }> | undefined;
      if (!times) throw new Missing(x);
      const rest = x % times.step, big = x - rest;
      if (!rest) return fill(times.pattern, (s) => say(s === "x" ? x / times.step : Number(s)));
      const plus = rules.find((r) => r.k === "plus" && r.step === times.step) ?? rules.find((r) => r.k === "plus" && r.step === undefined);
      return fill(plus?.pattern ?? "{big} {small}", (s) => say(s === "big" ? big : rest));
    } finally { going.delete(x); }
  };
  try { return { text: say(n) }; } catch (e) { if (!(e instanceof Missing)) throw e; return { missing: e.n < 0 || e.n === n ? `there is no word or line for ${n}` : `there is no word for ${e.n}` }; }
}
class Missing extends Error { n: number; constructor(n: number) { super(); this.n = n; } }
const NONE: string[] = [];
/** Lines to start from, by what the language counts in. */
export const NUMBER_STARTS: { label: string; lines: string[] }[] = [
  { label: "By tens", lines: ["11-19: {10} {n-10}", "x10: {x} {10}", "x100: {x} {100}", "x1000: {x} {1000}", "+: {big} {small}"] },
  { label: "By tens, ones first", lines: ["11-19: {n-10}{10}", "x10: {x}{10}", "+ x10: {small} and {big}", "x100: {x} {100}", "x1000: {x} {1000}", "+: {big} {small}"] },
  { label: "By twenties", lines: ["11-19: {n-10} on {10}", "x20: {x} {20}", "x400: {x} {400}", "+: {small} on {big}"] },
  { label: "By twelves", lines: ["x12: {x} {12}", "x144: {x} {144}", "+: {big} {small}"] },
];
