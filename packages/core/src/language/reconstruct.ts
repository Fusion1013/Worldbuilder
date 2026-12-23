/**
 * Working out older words from the languages that came of them (LANGUAGES.md §10.7): words with one
 * meaning are laid beside each other sound by sound, what answers to what is counted, and an older sound
 * and the changes from it are suggested. A suggestion only: the changes are tried on the words, and
 * what they get wrong is said.
 */
import type { Mutation } from "../mutations.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { applyRule, changeSounds, compileChanges, soundDistance, type Seg } from "./change.ts";
import { languageDataMutations, languageSounds } from "./data.ts";
import { heldForm, writeForm } from "./evolve.ts";
import { meaningsIn, soundsAlike, wordsFor } from "./family.ts";
import { isVowel, segment, soundInfo } from "./ipa.ts";
import { languageIndex } from "./languages.ts";
import { ownWords, type Entry, type Word } from "./lexicon.ts";
import type { Phonology } from "./phonology.ts";

export interface CognateWord { word: Word; form: string; sounds: string[] }
export interface CognateSet { /** Its words' ids, so it is the same set when it is looked for again. */ key: string; meaning: string; words: Map<VaultPath, CognateWord>; /** 0–1: how alike they sound. */ alike: number; /** Known to be one word already. */ same: boolean }
/** From here on words are taken to be one word unless told otherwise. */
export const LIKELY = 0.45;

/** Languages that come straight from this one and have words. */
export const daughtersOf = (vault: Vault, lang: VaultPath): VaultPath[] => [...languageIndex(vault).byPath].filter(([, l]) => l.parent === lang).map(([p]) => p);
/** Words with the same meaning in two or more of these languages. Borrowed ones are left out. */
export function cognateSets(vault: Vault, langs: VaultPath[]): CognateSet[] {
  const all = new Map<string, Set<VaultPath>>(), out = new Map<string, CognateSet>();
  for (const l of langs) for (const m of meaningsIn(vault, l)) all.set(m, (all.get(m) ?? new Set()).add(l));
  for (const [meaning, where] of all) {
    if (where.size < 2) continue;
    const words = new Map<VaultPath, CognateWord>(), roots = new Set<string>();
    for (const l of langs) {
      const w = wordsFor(vault, l, meaning).find((x) => !x.borrowed);
      if (!w) continue;
      const f = heldForm(vault, l, w.word.entry.id, null)?.form, sounds = f ? f.pieces.flatMap((x) => x.map((y) => y.s)) : segment(w.word.entry.form.toLowerCase());
      if (sounds.length) { words.set(l, { word: w.word, form: w.form, sounds }); roots.add(w.root); }
    }
    if (words.size < 2) continue;
    const list = [...words.values()], pairs = list.flatMap((a, i) => list.slice(i + 1).map((b) => soundsAlike(a.sounds, b.sounds))), key = [...words].map(([l, w]) => `${l}:${w.word.entry.id}`).join("|");
    if (!out.has(key)) out.set(key, { key, meaning, words, alike: pairs.reduce((a, x) => a + x, 0) / pairs.length, same: roots.size === 1 });
  }
  return [...out.values()].sort((a, b) => Number(b.same) - Number(a.same) || b.alike - a.alike || a.meaning.localeCompare(b.meaning));
}

// ---------------------------------------------------------------- side by side

/** How hard it is to see two sounds as one: 0 for the same, more than two gaps for a vowel and a consonant. */
const unlike = (a: string, b: string) => { const d = soundDistance(a, b); return d >= 20 ? 1.6 : Math.min(1, 0.15 + d / 9); };
const GAP = 0.65;
/** One place in a set of words: each language's sound there, "" where it has none. */
export type SoundColumn = Map<VaultPath, string>;
export function alignWords(words: Map<VaultPath, string[]>, often: (la: VaultPath, a: string, lb: VaultPath, b: string) => number = () => 1): SoundColumn[] {
  const order = [...words].sort((a, b) => b[1].length - a[1].length);
  let cols: SoundColumn[] = (order[0]?.[1] ?? []).map((s) => new Map([[order[0][0], s]])), done = order.slice(0, 1).map((x) => x[0]);
  for (const [lang, w] of order.slice(1)) {
    const n = cols.length, m = w.length, fit = (c: SoundColumn, s: string) => { const xs = [...c].filter((x) => x[1]); return xs.reduce((a, [l, x]) => a + unlike(x, s) * often(l, x, lang, s), 0) / Math.max(1, xs.length); };
    const cost = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i ? (j ? 0 : i * GAP) : j * GAP)));
    for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) cost[i][j] = Math.min(cost[i - 1][j - 1] + fit(cols[i - 1], w[j - 1]), cost[i - 1][j] + GAP, cost[i][j - 1] + GAP);
    const next: SoundColumn[] = [];
    for (let i = n, j = m; i || j; ) {
      if (i && j && Math.abs(cost[i][j] - cost[i - 1][j - 1] - fit(cols[i - 1], w[j - 1])) < 1e-9) next.unshift(new Map([...cols[--i], [lang, w[--j]]]));
      else if (i && Math.abs(cost[i][j] - cost[i - 1][j] - GAP) < 1e-9) next.unshift(new Map([...cols[--i], [lang, ""]]));
      else next.unshift(new Map([...done.map((l): [VaultPath, string] => [l, ""]), [lang, w[--j]]]));
    }
    cols = next; done = [...done, lang];
  }
  return cols;
}

/** Changes that languages often make, so the sound before them is likely the older one. */
function usual(a: string, b: string): number {
  const x = soundInfo(a), y = soundInfo(b), X = x.features, Y = y.features, place = x.base?.kind === "consonant" && y.base?.kind === "consonant" && (x.base.place === y.base.place || (X.has("labial") && Y.has("labial")) || (X.has("coronal") && Y.has("coronal")));
  if (x.vowel && y.vowel) return (x.glide && !y.glide ? 0.35 : 0) + (x.long && !y.long ? 0.15 : 0) + (Y.has("central") && !X.has("central") ? 0.15 : 0);
  if (x.vowel !== y.vowel) return 0;
  let n = 0;
  if (X.has("plosive") && Y.has("fricative") && place) n += 0.35;
  if (X.has("plosive") && Y.has("affricate")) n += 0.35;
  if (X.has("affricate") && Y.has("fricative")) n += 0.3;
  if (X.has("dorsal") && /postalveolar|palatal/.test((y.base as { place?: string } | undefined)?.place ?? "") && Y.has("obstruent")) n += 0.15;
  if (b === "h") n += 0.35;
  if (!X.has("voice") && Y.has("voice") && place) n += 0.1;
  if (X.has("aspirated") && !Y.has("aspirated")) n += 0.2;
  if (X.has("obstruent") && Y.has("sonorant")) n += 0.1;
  return Math.min(0.5, n);
}
/** How much it takes for an older sound to become this one; "" is no sound. */
const step = (from: string, to: string): number => (from === to ? 0 : !from ? 1.05 : !to ? 0.7 : 0.45 + unlike(from, to) * 0.6 - usual(from, to) + usual(to, from) * 0.6);
const oldest = (c: SoundColumn, clash: (sound: string) => number = () => 0): string => {
  const xs = [...c.values()], picks = [...new Set(xs)];
  return picks.map((p) => ({ p, n: xs.reduce((a, x) => a + step(p, x), 0) + clash(p) })).sort((a, b) => a.n - b.n || Number(!a.p) - Number(!b.p) || a.p.localeCompare(b.p))[0].p;
};

// ---------------------------------------------------------------- what follows from it

export interface Correspondence { /** Each language's sound, to know it by. */ key: string; by: SoundColumn; proto: string; /** Chosen by hand. */ chosen: boolean; count: number; examples: string[] }
export interface OldWord { set: CognateSet; columns: SoundColumn[]; sounds: string[] }
export interface DaughterRules { lines: string[]; right: number; total: number; wrong: { meaning: string; old: string; got: string; want: string }[] }
export interface Reconstruction { words: OldWord[]; correspondences: Correspondence[]; rules: Map<VaultPath, DaughterRules>; /** The older sounds, the most common first. */ sounds: string[] }

const keyOf = (langs: VaultPath[], c: SoundColumn) => langs.map((l) => (c.has(l) ? c.get(l) || "–" : "·")).join(" ");
interface Seen { before: string; after: string; to: string }
/** Where a sound became this and not something else: the simplest place that says so. */
function placeOf(those: Seen[], others: Seen[]): string | undefined {
  const near = (k: "before" | "after", at: (x: string) => string) => {
    const mine = new Set(those.map((x) => x[k])), list = [...mine].filter((x) => x !== "#").sort(), all = [...those, ...others].map((x) => x[k]).filter((x) => x !== "#"), front = (s: string) => soundInfo(s).features.has("front");
    const tests: [string, (s: string) => boolean][] = [];
    if (mine.size === 1 && mine.has("#")) tests.push(["#", (s) => s === "#"]);
    if (list.length === mine.size) {
      if (list.length === 1) tests.push([list[0], (s) => s === list[0]]);
      if (list.every(front)) { const f = [...new Set(all.filter(front))].sort(); tests.push([f.length > 1 ? `[${f.join(" ")}]` : f[0], front]); }
      tests.push(["V", (s) => s !== "#" && isVowel(s)], ["C", (s) => s !== "#" && !isVowel(s)]);
      if (list.length > 1 && list.length < 5) tests.push([`[${list.join(" ")}]`, (s) => mine.has(s)]);
    }
    return tests.map(([text, t]) => ({ text: at(text), ok: (x: Seen) => t(x[k]) }));
  }, after = near("after", (x) => `_${x}`), before = near("before", (x) => `${x}_`), both = before.flatMap((b) => after.map((a) => ({ text: `${b.text}${a.text.slice(1)}`, ok: (x: Seen) => b.ok(x) && a.ok(x) })));
  return [...after, ...before, ...both].find((e) => those.every(e.ok) && !others.some(e.ok))?.text;
}
/** Put changes in an order in which none undoes another: what makes a sound comes after what changes that sound. */
function ordered(rules: { from: string; to: string; env?: string }[]): string[] {
  const text = (r: (typeof rules)[number]) => `${r.from || "0"} > ${r.to || "0"}${r.env ? ` / ${r.env}` : ""}`, left = [...rules].sort((a, b) => Number(!a.env) - Number(!b.env)), out: string[] = [];
  while (left.length) {
    const i = left.findIndex((r) => !left.some((x) => x !== r && ((x.from === r.to && x.from !== "") || (x.from === r.from && !!x.env && !r.env))));
    if (i >= 0) { out.push(text(left.splice(i, 1)[0])); continue; }
    // they go round in a circle, so they happen at once
    out.push(left.splice(0).map(text).join("; "));
  }
  return out;
}

export function reconstruct(vault: Vault, langs: VaultPath[], sets: CognateSet[], chosen: Record<string, string> = {}): Reconstruction {
  const sounded = sets.map((set) => new Map([...set.words].map(([l, w]) => [l, w.sounds]))), met = new Map<string, number>(), pair = (la: string, a: string, lb: string, b: string) => (la < lb ? `${la}|${a}|${lb}|${b}` : `${lb}|${b}|${la}|${a}`);
  // laid side by side twice: what answers to what in other words helps to place it the second time
  for (const w of sounded) for (const c of alignWords(w)) { const xs = [...c].filter((x) => x[1]); xs.forEach(([la, a], i) => xs.slice(i + 1).forEach(([lb, b]) => { const k = pair(la, a, lb, b); met.set(k, (met.get(k) ?? 0) + 1); })); }
  const laid = sounded.map((w) => alignWords(w, (la, a, lb, b) => { const n = met.get(pair(la, a, lb, b)) ?? 0; return n > 2 ? 0.4 : n > 1 ? 0.7 : 1; })), found = new Map<string, Correspondence>();
  laid.forEach((columns, i) => { for (const c of columns) {
    const key = keyOf(langs, c), pick = Object.hasOwn(chosen, key), f = found.get(key) ?? { key, by: c, proto: pick ? chosen[key] : oldest(c), chosen: pick, count: 0, examples: [] };
    f.count++;
    if (!f.examples.includes(sets[i].meaning) && f.examples.length < 6) f.examples.push(sets[i].meaning);
    found.set(key, f);
  } });
  // what stands beside a sound is the older sound there
  const beside = (sounds: string[], i: number, d: 1 | -1): string => { for (let k = i + d; k >= 0 && k < sounds.length; k += d) if (sounds[k]) return sounds[k]; return "#"; };
  const places = new Map<string, Seen[]>();
  for (const columns of laid) { const sounds = columns.map((c) => found.get(keyOf(langs, c))!.proto); columns.forEach((c, i) => { const k = keyOf(langs, c), s = { before: beside(sounds, i, -1), after: beside(sounds, i, 1), to: "" }; places.set(k, [...(places.get(k) ?? []), s]); }); }
  // one older sound can't have gone two ways in the same place: the daughters then keep two sounds apart
  const settled: Correspondence[] = [...found.values()].filter((f) => f.chosen), even = (f: Correspondence) => Number(new Set(f.by.values()).size === 1);
  for (const f of [...found.values()].filter((f) => !f.chosen).sort((a, b) => even(b) - even(a) || b.count - a.count || a.key.localeCompare(b.key))) {
    const mine = places.get(f.key)!, apart = (g: Correspondence) => { const theirs = places.get(g.key)!; return !!(placeOf(mine, theirs) ?? placeOf(theirs, mine)); };
    f.proto = oldest(f.by, (sound) => (sound && settled.some((g) => g.proto === sound && langs.some((l) => f.by.has(l) && g.by.has(l) && f.by.get(l) !== g.by.get(l)) && !apart(g)) ? 0.8 : 0));
    settled.push(f);
  }
  const words = sets.map((set, i): OldWord => ({ set, columns: laid[i], sounds: laid[i].map((c) => found.get(keyOf(langs, c))!.proto) }));
  const rules = new Map<VaultPath, DaughterRules>(), count = new Map<string, number>();
  for (const w of words) for (const s of w.sounds) if (s) count.set(s, (count.get(s) ?? 0) + 1);
  const inventory = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s), phon: Phonology = { inventory: inventory.map((symbol) => ({ symbol })), classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none" };
  for (const l of langs) {
    const seen = new Map<string, Seen[]>(), mine = words.filter((w) => w.set.words.has(l));
    for (const w of mine) {
      w.columns.forEach((c, i) => { const s: Seen = { before: beside(w.sounds, i, -1), after: beside(w.sounds, i, 1), to: c.get(l) ?? "" }, from = w.sounds[i]; if (from || s.to) { const x = seen.get(from); if (x) x.push(s); else seen.set(from, [s]); } });
    }
    const made: { from: string; to: string; env?: string }[] = [];
    for (const [from, xs] of seen) {
      const to = new Map<string, Seen[]>();
      for (const x of xs) { const t = to.get(x.to); if (t) t.push(x); else to.set(x.to, [x]); }
      const ways = [...to].sort((a, b) => b[1].length - a[1].length || Number(b[0] === from) - Number(a[0] === from));
      // a sound that comes from nothing needs a place to come up
      if (!from) { for (const [t, those] of ways) { const same = new Set(those.map((x) => `${x.before}_${x.after}`)); if (those.length > 1 && same.size === 1) made.push({ from, to: t, env: [...same][0] }); } continue; }
      // it stayed as it was unless there is a place where it didn't, or it mostly changed
      const kept = ways.find((x) => x[0] === from), main = kept && ways.every((x) => x === kept || x[1].length <= kept[1].length || placeOf(x[1], xs.filter((y) => y.to !== x[0]))) ? kept : ways[0];
      for (const w of ways.filter((x) => x !== main)) { const env = placeOf(w[1], xs.filter((x) => x.to !== w[0])); if (env) made.push({ from, to: w[0], env }); }
      if (main[0] !== from) made.push({ from, to: main[0] });
    }
    const lines = ordered(made), cs = changeSounds(phon, languageSounds(vault, l).phonology), compiled = compileChanges(lines, cs), r: DaughterRules = { lines, right: 0, total: mine.length, wrong: [] };
    for (const w of mine) {
      const old = w.sounds.filter(Boolean), got = compiled.rules.reduce((x, rule) => applyRule(rule, x, cs), old.map((s): Seg => ({ s }))).map((x) => x.s).join(""), want = w.set.words.get(l)!.sounds.join("");
      if (got === want) r.right++; else r.wrong.push({ meaning: w.set.meaning, old: old.join(""), got, want });
    }
    rules.set(l, r);
  }
  return { words, correspondences: [...found.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)), rules, sounds: inventory };
}

/** Put worked-out words in the older language, and say in the newer ones that theirs come from them. A meaning it has a word for already is left alone. */
export function oldWordMutations(vault: Vault, lang: VaultPath, words: OldWord[], id: () => string): { ms: Mutation[]; added: number } | string {
  const n = vault.get(lang);
  if (!n) return "the note is gone";
  const s = languageSounds(vault, lang), have = new Set(meaningsIn(vault, lang)), add: Entry[] = [], links = new Map<VaultPath, Map<string, Entry["etymon"]>>(), used = new Set<string>();
  const known = new Set(s.phonology?.inventory.map((x) => x.symbol)), sounds: string[] = [];
  for (const w of words) {
    const old = w.sounds.filter(Boolean);
    if (!old.length || have.has(w.set.meaning)) continue;
    const first = [...w.set.words.values()][0].word.entry, ipa = old.join(""), form = writeForm(s, { pieces: [old.map((x) => ({ s: x }))], open: [false, false], capital: false }), e: Entry = { id: id(), form, ipa, ...(first.pos && { pos: first.pos }), senses: first.senses.map(({ gloss, fields }) => ({ gloss, ...(fields && { fields }) })), tags: ["reconstructed"] };
    add.push(e);
    for (const x of old) if (!known.has(x)) { known.add(x); sounds.push(x); }
    for (const [l, c] of w.set.words) if (c.word.own && !c.word.changed && !c.word.entry.etymon && !used.has(`${l}|${c.word.entry.id}`)) { used.add(`${l}|${c.word.entry.id}`); const m = links.get(l) ?? new Map(); m.set(c.word.entry.id, { kind: "inherited", from: [{ id: e.id, lang: `[[${n.title}]]`, form }] }); links.set(l, m); }
  }
  if (!add.length) return `${n.title} already has a word for each of these`;
  const ph = s.phonology, own = !s.from.phonology || s.from.phonology === lang;
  const first = languageDataMutations(vault, lang, { lexicon: [...ownWords(vault, lang), ...add], ...(sounds.length && own && { phonology: { ...(ph ?? { inventory: [], classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none" as const }), inventory: [...(ph?.inventory ?? []), ...sounds.map((symbol) => ({ symbol }))] } }) });
  if (typeof first === "string") return first;
  const ms = [...first];
  for (const [l, m] of links) { const next = languageDataMutations(vault, l, { lexicon: ownWords(vault, l).map((e) => (m.has(e.id) ? { ...e, etymon: m.get(e.id) } : e)) }); if (typeof next === "string") return `${vault.get(l)!.title}: ${next}`; ms.push(...next); }
  return { ms, added: add.length };
}
