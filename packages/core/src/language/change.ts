/**
 * Sound changes (LANGUAGES.md §10.2): rules as conlangers write them, `[0720] k > tʃ / _[i e]`, read
 * and applied to a word sound by sound. This file knows nothing of notes or languages.
 */
import { CONSONANTS, FEATURES, cleanIpa, isVowel, segment, soundInfo, VOWEL_CHART } from "./ipa.ts";
import { compileSounds, syllabify, type Phonology, type Test } from "./phonology.ts";

/** A sound in a word that is changing; `stress` on the vowel that has it. */
export interface Seg { s: string; stress?: boolean; /** A new part of the word begins here: an ending, or the stem after a prefix. */ cut?: boolean }

export interface ChangeSounds {
  /** Sounds of several letters that are one sound. */
  known: string[];
  classes: Map<string, Test>;
  /** The sounds of a class, in order, for `S > Z`. */
  lists: Map<string, string[]>;
  /** `+` is where two parts of a word meet, instead of "more than one". */
  joins?: boolean;
  /** For syllable edges. */
  syllables: Phonology;
}
const NO_SOUNDS: Phonology = { inventory: [], classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none" };
/** What rules between two languages can name: the sounds and classes of both, the later one's first. */
export function changeSounds(from: Phonology | undefined, to: Phonology | undefined): ChangeSounds {
  const known = [...new Set([...(to?.inventory ?? []), ...(from?.inventory ?? [])].map((x) => x.symbol))], classes = new Map<string, Test>([["C", (s) => !isVowel(s)], ["V", isVowel]]), lists = new Map<string, string[]>();
  for (const p of [from, to]) if (p) {
    for (const [k, t] of compileSounds(p).classes) classes.set(k, t);
    for (const [k, text] of Object.entries(p.classes)) if (!/[[\]A-Z+^]/.test(text)) lists.set(k, segment(text, known)); else lists.delete(k);
  }
  return { known, classes, lists, syllables: to ?? from ?? NO_SOUNDS };
}

// ---------------------------------------------------------------- patterns

type Mods = [on: boolean, name: string][];
type SegItem = { k: "seg"; test: (x: Seg) => boolean; symbol?: string; list?: string[]; name?: string; long?: boolean; mods?: Mods };
type Item = SegItem | { k: "edge" } | { k: "join" } | { k: "syl" } | { k: "rep"; items: Item[]; min: number; max: number } | { k: "alt"; alts: Item[][] };

const ALIAS: Record<string, string> = { stop: "plosive", voiced: "voice", rounded: "round", stressed: "stress", fric: "fricative", nas: "nasal", son: "sonorant", syll: "syllabic", cons: "consonant", lat: "lateral" };
class Bad extends Error {}
const bad = (m: string): never => { throw new Bad(m); };

function readMods(text: string): Mods {
  const out: Mods = [];
  for (const m of text.matchAll(/([+−-])\s*([^\s,+−-]*)/g)) {
    const n = ALIAS[m[2]] ?? m[2];
    if (n !== "stress" && !FEATURES.has(n)) bad(`"${m[2]}" isn't a feature; some are voice, stop, fricative, nasal, high, long, stress`);
    out.push([m[1] === "+", n]);
  }
  return out.length ? out : bad("a feature set needs + or -, like [+voice]");
}
const modTest = (mods: Mods) => (x: Seg) => mods.every(([on, n]) => (n === "stress" ? isVowel(x.s) && !!x.stress === on : soundInfo(x.s).features.has(n) === on));
const NOTHING = /^(0|∅)?$/;

function parse(text: string, cs: ChangeSounds): Item[] {
  const out: Item[] = [], src = cleanIpa(text);
  const inside = (i: number, open: string, close: string): number => { let d = 0; for (let j = i; j < src.length; j++) { if (src[j] === open) d++; if (src[j] === close && !--d) return j; } return bad(`a ${open} has no ${close}`); };
  const set = (body: string): Item => {
    const parts = body.split(/[\s,|]+/).filter(Boolean), each = parts.length > 1 ? parts.map((x) => (NOTHING.test(x) ? [] : parse(x, cs))) : parse(body, cs).map((x) => [x]);
    if (!each.length) bad("a set needs at least one sound");
    if (each.every((x) => !x.length || (x.length === 1 && x[0].k === "seg" && x[0].symbol !== undefined))) { const list = each.map((x) => (x[0] as SegItem | undefined)?.symbol ?? ""); return { k: "seg", list, test: (y) => list.includes(y.s) }; }
    if (each.every((x) => x.length === 1 && x[0].k === "seg")) return { k: "seg", test: (y) => each.some((x) => (x[0] as SegItem).test(y)) };
    return { k: "alt", alts: each };
  };
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    if (/[\s.]/.test(c)) { i++; continue; }
    if (c === "#") { out.push({ k: "edge" }); i++; continue; }
    if (c === "$") { out.push({ k: "syl" }); i++; continue; }
    if (c === "+" && cs.joins) { out.push({ k: "join" }); i++; continue; }
    if (c === "*" || c === "+") { const last = out.pop() ?? bad(`${c} says how often what is before it comes`); out.push({ k: "rep", items: last.k === "rep" ? last.items : [last], min: c === "*" ? 0 : 1, max: 20 }); i++; continue; }
    if (c === "(") { const end = inside(i, "(", ")"); out.push({ k: "rep", items: parse(src.slice(i + 1, end), cs), min: 0, max: 1 }); i = end + 1; continue; }
    if (c === "[" || c === "{") {
      const end = inside(i, c, c === "[" ? "]" : "}"), body = src.slice(i + 1, end).trim();
      i = end + 1;
      if (/^[+−-]/.test(body)) { const mods = readMods(body); out.push({ k: "seg", mods, test: modTest(mods) }); continue; }
      const it = set(body.replace(/^\^/, ""));
      if (body.startsWith("^")) { if (it.k !== "seg") return bad("[^…] holds single sounds"); out.push({ k: "seg", test: (x) => !it.test(x) }); } else out.push(it);
      continue;
    }
    if (/\p{Lu}/u.test(c)) {
      const t = cs.classes.get(c) ?? bad(`there is no class ${c}`), long = src[i + 1] === "ː";
      out.push({ k: "seg", name: c, list: long ? undefined : cs.lists.get(c), long, test: long ? (x) => t(x.s) && soundInfo(x.s).long : (x) => t(x.s) });
      i += long ? 2 : 1; continue;
    }
    if (/[\])}/_><!;|]/.test(c)) bad(`${c} isn't expected here`);
    let end = i + 1;
    while (end < src.length && !/[\s.#$*+()[\]{}/_><!;|\p{Lu}]/u.test(src[end])) end++;
    for (const symbol of segment(src.slice(i, end), cs.known)) out.push({ k: "seg", symbol, test: (x) => x.s === symbol });
    i = end;
  }
  return out;
}
const reversed = (items: Item[]): Item[] => [...items].reverse().map((x) => (x.k === "rep" ? { ...x, items: reversed(x.items) } : x.k === "alt" ? { ...x, alts: x.alts.map(reversed) } : x));

/** A word while a rule looks at it. `open`: an affix goes on there, so that side is no edge of a word. */
interface Look { w: Seg[]; open: readonly [boolean, boolean]; edges: () => Set<number> }
/** Match on from `pos`, towards the end (1) or the start (-1). */
function walk(items: Item[], i: number, pos: number, dir: 1 | -1, l: Look, done: (pos: number) => boolean): boolean {
  if (i === items.length) return done(pos);
  const it = items[i];
  switch (it.k) {
    case "edge": return (dir > 0 ? pos === l.w.length && !l.open[1] : pos === 0 && !l.open[0]) && walk(items, i + 1, pos, dir, l, done);
    case "join": return !!l.w[pos]?.cut && walk(items, i + 1, pos, dir, l, done);
    case "syl": return l.edges().has(pos) && walk(items, i + 1, pos, dir, l, done);
    case "seg": { const x = l.w[dir > 0 ? pos : pos - 1]; return !!x && it.test(x) && walk(items, i + 1, pos + dir, dir, l, done); }
    case "alt": return it.alts.some((a) => walk(a, 0, pos, dir, l, (p) => walk(items, i + 1, p, dir, l, done)));
    case "rep": {
      const more = (n: number, p: number): boolean => (n < it.max && walk(it.items, 0, p, dir, l, (q) => q !== p && more(n + 1, q))) || (n >= it.min && walk(items, i + 1, p, dir, l, done));
      return more(0, pos);
    }
  }
}

// ---------------------------------------------------------------- sounds that change by a feature

const CHART = [...CONSONANTS, ...VOWEL_CHART].map((x) => x.symbol);
/** How unlike two sounds are, by their features. A vowel and a consonant are far apart. */
export function soundDistance(a: string, b: string): number {
  if (a === b) return 0;
  const x = soundInfo(a), y = soundInfo(b);
  let n = x.vowel === y.vowel ? 0 : 20;
  for (const f of x.features) if (!y.features.has(f)) n++;
  for (const f of y.features) if (!x.features.has(f)) n++;
  return n || 0.5;
}
/** The sound of these that is most like it. */
export function nearestSound(symbol: string, among: string[]): string | undefined {
  let best: string | undefined, at = Infinity;
  for (const x of among) { const d = soundDistance(symbol, x); if (d < at) { at = d; best = x; } }
  return best;
}
/** The sound with these features changed: one the languages have when it is near enough, else one from the charts. */
function shift(symbol: string, mods: Mods, known: string[]): string {
  const vowel = isVowel(symbol), marks = [...symbol.normalize("NFD")].filter((c) => c === "ː" || c === "\u0303"), bare = symbol.normalize("NFD").replace(/[ː\u0303]/g, "").normalize("NFC");
  const by = mods.filter(([, n]) => n !== "stress" && !(n === "long" || (vowel && n === "nasal"))), has = (x: string) => by.every(([on, n]) => soundInfo(x).features.has(n) === on);
  let base = bare;
  if (by.length && !has(bare)) {
    const pick = (xs: string[]) => { let b: string | undefined, d = Infinity; for (const x of xs) if (isVowel(x) === vowel && has(x)) { const k = soundDistance(bare, x); if (k < d) { d = k; b = x; } } return { b, d }; };
    const own = pick(known.filter((x) => !x.includes("ː"))), any = pick(CHART);
    base = (own.b && own.d <= any.d + 3 ? own.b : any.b) ?? bare;
  }
  const want = (n: string, mark: string) => mods.find(([, x]) => x === n)?.[0] ?? marks.some((m) => m === mark);
  return (base + (vowel && want("nasal", "\u0303") ? "\u0303" : "") + (want("long", "ː") ? "ː" : "")).normalize("NFC");
}

// ---------------------------------------------------------------- rules

interface Part { target: SegItem[]; /** Between which of them two parts of the word meet. */ cuts: number[]; make: (got: Seg[]) => Seg[]; where: { before: Item[]; after: Item[] }[]; not: { before: Item[]; after: Item[] }[] }
export interface ChangeRule {
  /** The line it is on. */
  line: number; text: string;
  /** When it happened, as written: a date, or the end of a span. */
  from?: number; at?: number;
  parts: Part[];
  /** Words it leaves alone: by form, meaning, or `tag:x`, `pos:v`, `field:x`. */
  except: string[]; note?: string;
}
export interface CompiledChanges { rules: ChangeRule[]; errors: { line: number; message: string }[]; sounds: ChangeSounds }

const envOf = (text: string, cs: ChangeSounds) => { const s = text.split("_"); if (s.length !== 2) bad("what follows / needs one _ where the sound stands"); return { before: reversed(parse(s[0], cs)), after: parse(s[1], cs) }; };
/** Split where no bracket is open. */
export function split(text: string, at: RegExp): string[] {
  const out = [""];
  let d = 0;
  for (const c of text) { if (/[([{]/.test(c)) d++; if (/[)\]}]/.test(c)) d--; if (!d && at.test(c)) out.push(""); else out[out.length - 1] += c; }
  return out.map((x) => x.trim());
}

/** What the right side of a rule makes of the sounds the left side caught. */
function maker(target: SegItem[], out: Item[], cs: ChangeSounds): Part["make"] {
  const lists = target.flatMap((t, i) => (t.list ? [i] : []));
  let listed = 0;
  const seen = new Map<string, number>();
  const each = out.map((t, k): ((got: Seg[]) => Seg | null) => {
    if (t.k !== "seg") return bad("after > go sounds, not ( ), # or $");
    if (t.symbol !== undefined) return (got) => ({ s: t.symbol!, stress: target.length === out.length ? got[k]?.stress : undefined });
    if (t.mods) { const from = target.length === 1 ? 0 : k; if (from >= target.length) bad("[…] after > changes the sound in the same place before it"); return (got) => ({ s: shift(got[from].s, t.mods!, cs.known), stress: got[from].stress }); }
    if (t.name) {
      const same = target.flatMap((x, i) => (x.name === t.name ? [i] : [])), n = seen.get(t.name) ?? 0;
      seen.set(t.name, n + 1);
      if (same.length) { const i = same[Math.min(n, same.length - 1)]; return (got) => ({ s: t.long && !got[i].s.includes("ː") ? got[i].s + "ː" : got[i].s, stress: n < same.length ? got[i].stress : undefined }); }
    }
    if (!t.list) return bad(t.name ? `${t.name} after > needs a ${t.name} before it, or a list of sounds` : "after > goes a sound, or a list as long as the one before it");
    const i = lists[listed++];
    if (i === undefined) return bad("a list after > needs a list before it");
    const a = target[i].list!, b = t.list;
    if (a.length !== b.length) return bad(`${a.length} sounds can't become ${b.length}: the lists must be as long as each other`);
    return (got) => { const s = b[a.indexOf(got[i].s)]; return s ? { s, stress: got[i].stress } : null; };
  });
  return (got) => each.flatMap((f) => f(got) ?? []);
}

function readPart(text: string, cs: ChangeSounds, not: Part["not"]): Part[] {
  // k > tʃ / _i, or the older k/tʃ/_i
  const arrow = /^([\s\S]*?)\s*(?:->|=>|>|→)\s*([\s\S]*)$/.exec(text), bits = split(arrow ? arrow[2] : text, /\//);
  if (!arrow && bits.length < 2) bad("a change looks like k > tʃ / _[i e]");
  const [left, right, ...env] = arrow ? [arrow[1], ...bits] : bits;
  if (env.length > 1) bad("there is one / too many");
  const where = env[0] ? split(env[0], /,/).map((x) => envOf(x, cs)) : [];
  const ls = split(left, /,/), rs = split(right, /,/);
  if (ls.length !== rs.length && rs.length !== 1) bad(`${ls.length} sounds can't become ${rs.length}`);
  return ls.map((l, i) => {
    const r = rs.length === 1 ? rs[0] : rs[i], left = NOTHING.test(l) ? [] : parse(l, cs), target = left.filter((x) => x.k !== "join"), out = (NOTHING.test(r) ? [] : parse(r, cs)).filter((x) => x.k !== "join"), cuts: number[] = [];
    left.forEach((x, k) => { if (x.k === "join") cuts.push(k - cuts.length); });
    if (target.some((x) => x.k !== "seg")) bad("before > go sounds; ( ), # and $ belong after the /");
    if (!target.length && !out.length) bad("nothing becomes nothing");
    if (!target.length && !where.length) bad("say after / where the new sound goes, like / s_t");
    return { target: target as SegItem[], cuts, make: maker(target as SegItem[], out, cs), where, not };
  });
}

/** `0700`, or `0700–0750`, `0700..0750`, `0700 to 0750`. */
const SPAN = /\s*(?:–|—|\.\.|\s-\s|\sto\s)\s*/;
/** Read rules, a line each. A line that can't be read is said and left out. */
export function compileChanges(lines: string[], sounds: ChangeSounds, date: (text: string) => number | undefined = () => undefined): CompiledChanges {
  const rules: ChangeRule[] = [], errors: CompiledChanges["errors"] = [];
  lines.forEach((raw, line) => {
    let t = raw.trim(), note: string | undefined;
    if (!t || t.startsWith("//") || (t.startsWith("#") && !/>|→/.test(t))) return;
    try {
      const rule: ChangeRule = { line, text: t, parts: [], except: [] }, not: Part["not"] = [];
      const d = /^\[\s*((?:c\.?\s*|-)?\d[^\]]*)\]\s*/.exec(t);
      if (d) {
        const ends = d[1].trim().split(SPAN), ts = ends.map((x) => date(x.trim()) ?? bad(`${x.trim()} isn't a date`));
        if (ts.length > 2 || ts[ts.length - 1] < ts[0]) bad(`${d[1].trim()} isn't a span of time`);
        rule.from = ts[0]; rule.at = ts[ts.length - 1];
        t = t.slice(d[0].length);
      }
      t = t.replace(/^\s*\[\s*\]\s*/, "");
      // "a > e   # why": set apart from the rule, with words after it, a # begins a note too
      t = t.replace(/\s{2,}#\s+(?=[^\s_]*\p{L}{2})/u, " // ");
      // t//#_ is the older way to say that t goes
      const c = /^[^\s/>→]+\/\/[^\s/]*_[^\s/]*$/.test(t) ? -1 : t.indexOf("//");
      if (c >= 0) { const rest = t.slice(c + 2).trim(); t = t.slice(0, c).trim(); if (/^\S*_\S*$/.test(rest)) not.push(envOf(rest, sounds)); else note = rest; }
      const x = split(t, /!/);
      for (const e of split(x.slice(1).join(",").replace(/\bexcept:?/gi, ""), /,/)) if (e) { if (/^["“].*["”]$/.test(e)) rule.except.push(e.slice(1, -1).trim()); else if (e.includes("_")) not.push(envOf(e, sounds)); else rule.except.push(e); }
      for (const g of split(x[0], /;/)) if (g) rule.parts.push(...readPart(g, sounds, not));
      if (!rule.parts.length) bad("a change looks like k > tʃ / _[i e]");
      rules.push({ ...rule, ...(note && { note }) });
    } catch (e) { if (!(e instanceof Bad)) throw e; errors.push({ line, message: e.message }); }
  });
  return { rules, errors, sounds };
}

/** Put sounds together that are one sound in the languages: `t` + `ʃ` where they have `tʃ`. */
export function regroup(w: Seg[], known: string[]): Seg[] {
  const many = known.filter((k) => [...k].length > 1).sort((a, b) => b.length - a.length), out: Seg[] = [];
  if (!many.length || w.length < 2) return w;
  for (let i = 0; i < w.length; ) {
    let n = 1, s = w[i].s;
    for (const k of many) { let text = "", j = i; while (j < w.length && text.length < k.length && !(j > i && w[j].cut)) text += w[j++].s; if (text === k && j > i + 1) { n = j - i; s = k; break; } }
    out.push(n === 1 ? w[i] : { s, ...(w.slice(i, i + n).some((x) => x.stress) && { stress: true }), ...(w[i].cut && { cut: true }) });
    i += n;
  }
  return out;
}

/** What one rule makes of a word; the same word when it does nothing. Every place is judged by the word as it was before. */
export function applyRule(rule: ChangeRule, w: Seg[], cs: ChangeSounds, open: readonly [boolean, boolean] = [false, false]): Seg[] {
  let edges: Set<number> | undefined;
  const l: Look = { w, open, edges: () => { if (!edges) { edges = new Set([0]); let n = 0; for (const s of syllabify(cs.syllables, w.map((x) => x.s))) edges.add((n += s.length)); } return edges; } };
  const fits = (e: Part["where"][number], i: number, end: number) => walk(e.before, 0, i, -1, l, () => true) && walk(e.after, 0, end, 1, l, () => true);
  let out: Seg[] | null = null, lost = -1, cut = false;
  const keep = (to: number) => (out ??= w.slice(0, to));
  for (let i = 0; i <= w.length; ) {
    let took = 0;
    for (const p of rule.parts) {
      const n = p.target.length;
      if (!n ? took : i + n > w.length) continue;
      let ok = true;
      for (let k = 0; k < n && ok; k++) ok = p.target[k].test(w[i + k]);
      if (ok && p.cuts.length) ok = p.cuts.every((k) => !!w[i + k]?.cut);
      if (!ok || (p.where.length && !p.where.some((e) => fits(e, i, i + n))) || p.not.some((e) => fits(e, i, i + n))) continue;
      const got = w.slice(i, i + n), made = p.make(got);
      if (made.length === n && made.every((x, k) => x.s === got[k].s)) { if (n) break; continue; }
      keep(i);
      if (got.some((x) => x.stress) && !made.some((x) => x.stress && isVowel(x.s))) { const v = made.find((x) => isVowel(x.s)); if (v) v.stress = true; else lost = out!.length; }
      out!.push(...made.map((x, k): Seg => ({ s: x.s, ...(x.stress && isVowel(x.s) && { stress: true }), ...((made.length === n ? got[k].cut : k === 0 && got[0]?.cut) && { cut: true }) })));
      // a part that loses its first sound begins at the next
      if (n && !made.length && got.some((x) => x.cut)) cut = true;
      if (n) { took = n; break; }
    }
    if (took) { i += took; continue; }
    if (i < w.length) { (out as Seg[] | null)?.push(cut && !w[i].cut ? { ...w[i], cut: true } : w[i]); cut = false; }
    i++;
  }
  if (!out) return w;
  let res: Seg[] = out;
  // a stressed vowel that is lost leaves its stress to the nearest one
  if (lost >= 0 && !res.some((x) => x.stress)) { let best = -1; res.forEach((x, k) => { if (isVowel(x.s) && (best < 0 || Math.abs(k - lost) < Math.abs(best - lost))) best = k; }); if (best >= 0) res = res.map((x, k) => (k === best ? { ...x, stress: true } : x)); }
  return regroup(res, cs.known);
}
