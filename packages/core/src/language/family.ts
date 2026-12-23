/**
 * How languages are related (LANGUAGES.md §11): the family tree along a time axis, groups, how alike two
 * languages are and how well their speakers follow each other, and what they borrowed from one another.
 */
import type { Mutation } from "../mutations.ts";
import { MemoryFileService } from "../memory-file-service.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import { WB_FOLDER } from "../world.ts";
import { Vault } from "../vault.ts";
import { soundDistance } from "./change.ts";
import { CONCEPT_LISTS, conceptWords } from "./concepts.ts";
import { grammarOf, languageDataMutations, languageFile, languageSounds, type LanguageData } from "./data.ts";
import { formAt, heldForm, storeWords, wordsStamp, type Form } from "./evolve.ts";
import { paradigms } from "./grammar.ts";
import { fieldsOf, lexicon, ownWords, plainGloss, refWord, wordAt, type Entry, type Word } from "./lexicon.ts";
import { familyTree, isLanguage, isLanguageGroup, languageIndex, linkedNote, parentsOf, spokenNatively, type LanguageInfo } from "./languages.ts";
import { SHARE_WORDS, splitEntry } from "./speech.ts";

/** How well its speakers follow another language: `[[Aldic]] 80%`. */
export const UNDERSTANDS = "understands";
export const BORROWS_FROM = "borrows-from";
export const SUBSTRATE = "substrate";
export const MIXED_FROM = "mixed-from";

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const isLang = (vault: Vault, p: VaultPath | undefined): p is VaultPath => !!p && !!vault.get(p) && isLanguage(vault, vault.get(p)!);
const linkedLanguages = (vault: Vault, n: NoteRecord, key: string, t: Cursor = null): VaultPath[] => [...new Set(asList(vault.time.valueAt(n, key, t)).map((x) => linkedNote(vault, x)).filter((p): p is VaultPath => p !== n.path && isLang(vault, p)))];

// ---------------------------------------------------------------- the tree

export interface TreeSpan { from: number; to: number; /** People grow up with it; else it is only read, sung or remembered. */ native: boolean }
export interface TreeRow {
  lang: LanguageInfo; depth: number;
  /** Where it begins and ends along the axis. */
  from: number; to: number;
  /** Its dates aren't in its note: they were put between those round it. */
  guessedStart: boolean; guessedEnd: boolean;
  /** Still in use at the end of the axis. */
  open: boolean;
  spans: TreeSpan[];
  dialect: boolean;
  /** What it grew out of, main one first. `at` is where the line leaves that language. */
  up: { lang: VaultPath; kind: "descends" | "dialect" | "mixed"; main: boolean }[];
}
export interface TreeBand { group: VaultPath; /** Rows from–to, all of one branch. */ first: number; last: number }
export interface LanguageChart {
  rows: TreeRow[]; from: number; to: number;
  /** Nothing is dated: the axis counts generations. */
  undated: boolean;
  bands: TreeBand[];
}

/** Languages as bars along time, ancestors above what comes from them. Without `family`: every family. */
export function languageChart(vault: Vault, family?: VaultPath): LanguageChart {
  const { byPath, familyColors } = languageIndex(vault), fams = family ? [family] : [...familyColors.keys()], present = vault.present();
  const all = fams.flatMap((f) => familyTree(vault, f).map((x) => x.info)), here = new Set(all.map((l) => l.note.path));
  const ups = new Map<VaultPath, TreeRow["up"]>();
  for (const { note: n } of all) {
    const parents = parentsOf(vault, n).filter((p) => byPath.has(p)), kind = linkedLanguages(vault, n, "descends-from").length || vault.time.noteTime(n).changes.has("descends-from") ? "descends" as const : "dialect" as const;
    const mixed = linkedLanguages(vault, n, MIXED_FROM).filter((p) => !parents.includes(p));
    ups.set(n.path, [...parents.map((lang, i) => ({ lang, kind, main: i === 0 })), ...mixed.map((lang, i) => ({ lang, kind: "mixed" as const, main: !parents.length && i === 0 }))]);
  }
  // the one it is drawn under; a loop is cut where it closes
  const above = new Map<VaultPath, VaultPath>();
  for (const p of here) {
    const u = ups.get(p)!.find((x) => x.main && here.has(x.lang))?.lang;
    let q = u;
    while (q && q !== p) q = above.get(q);
    if (u && q !== p) above.set(p, u);
  }
  const under = new Map<VaultPath, VaultPath[]>();
  for (const [c, u] of above) { const l = under.get(u); if (l) l.push(c); else under.set(u, [c]); }

  const said = new Map<VaultPath, { from?: number; to?: number }>(), known: number[] = [];
  for (const { note: n } of all) {
    const x = vault.time.noteTime(n), d = { ...(x.start && Number.isFinite(x.from) && { from: x.from }), ...(x.end && Number.isFinite(x.to) && { to: x.to }) };
    said.set(n.path, d);
    known.push(...Object.values(d));
  }
  const undated = !known.length;
  const levels = (p: VaultPath): number => 1 + Math.max(0, ...(under.get(p) ?? []).map(levels)), roots = [...here].filter((p) => !above.has(p));
  const lo = undated ? 0 : Math.min(...known), hi = undated ? Math.max(1, ...roots.map(levels)) : Math.max(...known, present ?? -Infinity, lo + 1);
  /** The first date below it, and how many without one stand before that. */
  const next = (p: VaultPath): { at: number; n: number } => { const own = said.get(p)!.from; if (own !== undefined) return { at: own, n: 0 }; const l = (under.get(p) ?? []).map(next); return { at: Math.min(hi, ...l.map((x) => x.at)), n: 1 + Math.max(0, ...l.map((x) => x.n)) }; };
  const from = new Map<VaultPath, number>();
  const place = (p: VaultPath) => {
    const u = above.get(p), own = said.get(p)!.from, base = u ? from.get(u)! : lo;
    if (own !== undefined) from.set(p, own);
    else if (undated) from.set(p, u ? base + 1 : 0);
    else if (!u) from.set(p, lo);
    else { const x = next(p); from.set(p, base + Math.max(0, x.at - base) / (x.n + 1)); }
    // the latest first: then no line to a later one crosses an earlier bar
    under.get(p)?.forEach(place);
  };
  roots.forEach(place);

  const rows: TreeRow[] = [], byName = (a: VaultPath, b: VaultPath) => vault.get(a)!.title.localeCompare(vault.get(b)!.title);
  const add = (p: VaultPath, depth: number) => {
    const l = byPath.get(p)!, d = said.get(p)!, f = from.get(p)!, below = (under.get(p) ?? []).sort((a, b) => from.get(b)! - from.get(a)! || byName(a, b));
    const status = vault.time.noteTime(l.note).changes.get("status") ?? [], natively = (t: number) => { const s = vault.time.valueAt(l.note, "status", t); return !(typeof s === "string" && /^(dead|extinct|liturgical)$/i.test(s.trim())); };
    // gone, and nothing says when: taken to end as the first language grows out of it
    const gone = d.to === undefined && !status.length && !spokenNatively(vault, l.note, null), daughters = below.filter((c) => ups.get(c)!.some((x) => x.lang === p && x.kind === "descends")).map((c) => from.get(c)!);
    const to = Math.max(f, d.to ?? (gone && daughters.length ? Math.min(...daughters) : hi)), cuts = [...new Set([f, ...status.map((c) => c.day).filter((t) => t > f && t < to), to])].sort((a, b) => a - b), spans: TreeSpan[] = [];
    for (let i = 0; i + 1 < cuts.length; i++) { const native = undated || !status.length ? !gone || daughters.length > 0 : natively(cuts[i]), last = spans.at(-1); if (last && last.native === native) last.to = cuts[i + 1]; else spans.push({ from: cuts[i], to: cuts[i + 1], native }); }
    rows.push({ lang: l, depth, from: f, to, guessedStart: d.from === undefined, guessedEnd: d.to === undefined && gone, open: d.to === undefined && !(gone && daughters.length), spans, dialect: ups.get(p)!.some((x) => x.kind === "dialect"), up: ups.get(p)! });
    for (const c of below) add(c, depth + 1);
  };
  const famOf = (p: VaultPath) => fams.indexOf(byPath.get(p)!.family);
  for (const r of roots.sort((a, b) => famOf(a) - famOf(b) || (under.has(b) ? 1 : 0) - (under.has(a) ? 1 : 0) || byName(a, b))) add(r, 0);

  const row = new Map(rows.map((r, i) => [r.lang.note.path, i])), bands: TreeBand[] = [];
  for (const g of languageGroups(vault)) {
    if (g.kind !== "genetic" || !g.root || !row.has(g.root)) continue;
    const first = row.get(g.root)!, depth = rows[first].depth;
    let last = first;
    while (last + 1 < rows.length && rows[last + 1].depth > depth) last++;
    if (last > first) bands.push({ group: g.note.path, first, last });
  }
  return { rows, from: lo, to: hi, undated, bands: bands.sort((a, b) => a.first - b.first || b.last - a.last) };
}

/** Dates for the axis, at round years: about `count` of them. */
export function chartTicks(vault: Vault, from: number, to: number, count = 6): { at: number; label: string }[] {
  const cal = vault.calendars.default, a = cal.fromDay(Math.ceil(from)).year, b = cal.fromDay(Math.floor(to)).year, raw = Math.max(1, (b - a) / Math.max(1, count)), p = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, [1, 2, 5, 10].map((x) => x * p).find((x) => x >= raw)!), out: { at: number; label: string }[] = [];
  for (let y = Math.ceil(a / step) * step; y <= b; y += step) { const at = cal.toDay({ year: y, month: 0, day: 1 }); if (at >= from && at <= to) out.push({ at, label: vault.calendars.format(at, "year") }); }
  return out;
}

// ---------------------------------------------------------------- groups

export interface GroupInfo { note: NoteRecord; kind: string; root?: VaultPath; members: VaultPath[]; color?: string }
/** Every group with its languages: those it lists, those that name it, and for a branch all that comes from its root. */
export function languageGroups(vault: Vault, t: Cursor = null): GroupInfo[] {
  const { byPath } = languageIndex(vault), out: GroupInfo[] = [];
  for (const g of vault.notes.values()) {
    if (!isLanguageGroup(vault, g)) continue;
    const root = linkedLanguages(vault, g, "root", t)[0], kind = typeof g.data.kind === "string" && g.data.kind.trim() ? g.data.kind.trim().toLowerCase() : root ? "genetic" : "custom", m = new Set(linkedLanguages(vault, g, "members", t));
    for (const [p, l] of byPath) if (l.family === g.path || asList(vault.time.valueAt(l.note, "groups", t)).some((x) => linkedNote(vault, x) === g.path)) m.add(p);
    if (root) { m.add(root); for (let grew = true; grew; ) { grew = false; for (const [p, l] of byPath) if (!m.has(p) && l.parent && m.has(l.parent)) { m.add(p); grew = true; } } }
    out.push({ note: g, kind, root, members: [...m].sort((a, b) => vault.get(a)!.title.localeCompare(vault.get(b)!.title)), color: languageIndex(vault).familyColors.get(g.path) ?? (typeof g.data.color === "string" ? g.data.color : undefined) });
  }
  return out.sort((a, b) => a.note.title.localeCompare(b.note.title));
}

// ---------------------------------------------------------------- how alike

/** Where a word comes from in the end: down the line only, or through borrowing too. */
function rootsOf(vault: Vault, w: Word): { own: string; all: string[] } {
  let own = w, through = true;
  const all = new Set<string>(), seen = new Set<string>();
  const go = (x: Word) => {
    const k = `${x.lang}|${x.entry.id}`;
    if (seen.has(k)) return;
    seen.add(k);
    all.add(x.entry.id);
    const e = x.entry.etymon;
    if (e?.kind !== "inherited") through = false;
    if (through) { const up = e?.from?.length === 1 ? refWord(vault, e.from[0], x.lang) : undefined; if (up) own = up; else through = false; }
    if (e?.kind === "inherited" || e?.kind === "loan") for (const r of e.from ?? []) { const up = refWord(vault, r, x.lang); if (up) go(up); }
  };
  go(w);
  return { own: own.entry.id, all: [...all] };
}

export type WordKin = "same" | "loan" | "none";
export interface MeaningPair { meaning: string; a: Word; b: Word; formA: string; formB: string; /** From one older word; borrowed one from the other, or both from a third; or not related. */ kin: WordKin; /** 0–1: how alike they sound. */ alike: number }
export interface Likeness {
  a: VaultPath; b: VaultPath;
  /** Meanings both have a word for. */
  shared: number;
  /** Percent of those that go back to one word, and percent counting borrowed ones too. */
  cognate?: number; related?: number;
  /** How well their speakers follow each other by those words, 0–100. */
  follow?: number;
}
/** Fewer meanings than this say little. */
export const ENOUGH_MEANINGS = 15;
/** Which meanings to compare: a list's, or every one both have a word for. */
export type LikenessBy = "core" | "basic" | "all";

const dist = new Map<string, number>();
const apart = (a: string, b: string): number => { if (a === b) return 0; const k = a < b ? `${a} ${b}` : `${b} ${a}`; let d = dist.get(k); if (d === undefined) { if (dist.size > 20000) dist.clear(); dist.set(k, d = Math.min(1, 0.15 + soundDistance(a, b) / 8)); } return d; };
/** 1 for the same sounds, 0 for nothing in common; near sounds count as partly the same. */
export function soundsAlike(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const r = [i]; for (let j = 1; j <= b.length; j++) r.push(Math.min(r[j - 1] + 1, row[j] + 1, row[j - 1] + apart(a[i - 1], b[j - 1]))); row = r; }
  return Math.max(0, 1 - row[b.length] / Math.max(a.length, b.length));
}

interface Said { w: Word; form: string; sounds: string[]; own: string; all: string[] }
type Meanings = Map<string, Said[]>;
const memo = new WeakMap<object, Map<string, Meanings>>();
function meaningsOf(vault: Vault, lang: VaultPath, t: Cursor, by: LikenessBy): Meanings {
  const stamp = wordsStamp(vault);
  let m = memo.get(stamp);
  if (!m) memo.set(stamp, (m = new Map()));
  const key = `${lang}|${t}|${by}`, had = m.get(key);
  if (had) return had;
  if (m.size > 400) m.clear();
  const out: Meanings = new Map(), words = lexicon(vault, lang).filter((w) => w.entry.pos !== "name" && w.entry.pos !== "aff" && wordAt(vault, w.entry, t) === "used"), done = new Map<Word, Said>();
  const say = (w: Word): Said => {
    let s = done.get(w);
    if (!s) { const f: Form | undefined = heldForm(vault, lang, w.entry.id, t)?.form; done.set(w, (s = { w, form: (t !== null && formAt(vault, lang, w.entry.id, t)?.form) || w.entry.form, sounds: f ? f.pieces.flatMap((x) => x.map((y) => y.s)) : [...w.entry.form.toLowerCase()], ...rootsOf(vault, w) })); }
    return s;
  };
  if (by === "all") for (const w of words) for (const s of w.entry.senses) for (const g of plainGloss(s.gloss)) { const l = out.get(g); if (!l) out.set(g, [say(w)]); else if (!l.some((x) => x.w === w)) l.push(say(w)); }
  if (by !== "all") for (const c of conceptWords(words, CONCEPT_LISTS.find((l) => l.id === by)!)) if (c.words.length) out.set(c.concept.gloss, c.words.map(say));
  m.set(key, out);
  return out;
}
export interface MeaningWord { word: Word; form: string; /** The oldest word it goes back to, through borrowing too. */ root: string; borrowed: boolean }
/** A language's words for a meaning at a date, those that mean it first of all before the others. */
export function wordsFor(vault: Vault, lang: VaultPath, meaning: string, t: Cursor = null): MeaningWord[] {
  const key = plainGloss(meaning)[0], first = (s: Said) => (plainGloss(s.w.entry.senses[0]?.gloss ?? "")[0] === key ? 0 : 1);
  return [...(meaningsOf(vault, lang, t, "all").get(key) ?? [])].sort((a, b) => first(a) - first(b)).map((s) => ({ word: s.w, form: s.form, root: s.all.at(-1)!, borrowed: s.all.at(-1) !== s.own }));
}
/** Every meaning a language has a word for at a date. */
export const meaningsIn = (vault: Vault, lang: VaultPath, t: Cursor = null): string[] => [...meaningsOf(vault, lang, t, "all").keys()];
const kinOf = (x: Said, y: Said): WordKin => (x.own === y.own ? "same" : x.all.some((r) => y.all.includes(r)) ? "loan" : "none");
/** The pair of words for a meaning that has most to do with each other. */
function bestPair(xs: Said[], ys: Said[]): { x: Said; y: Said; kin: WordKin; alike: number } {
  let best: { x: Said; y: Said; kin: WordKin; alike: number } | undefined;
  const rank = { same: 4, loan: 2, none: 0 };
  for (const x of xs) for (const y of ys) { const kin = kinOf(x, y), alike = soundsAlike(x.sounds, y.sounds); if (!best || rank[kin] + alike > rank[best.kin] + best.alike) best = { x, y, kin, alike }; }
  return best!;
}
/** The meanings two languages both have a word for, with the words. */
export function meaningPairs(vault: Vault, a: VaultPath, b: VaultPath, t: Cursor = null, by: LikenessBy = "all"): MeaningPair[] {
  const x = meaningsOf(vault, a, t, by), y = meaningsOf(vault, b, t, by), out: MeaningPair[] = [];
  for (const [meaning, xs] of x) { const ys = y.get(meaning); if (!ys) continue; const p = bestPair(xs, ys); out.push({ meaning, a: p.x.w, b: p.y.w, formA: p.x.form, formB: p.y.form, kin: p.kin, alike: p.alike }); }
  return out;
}
export function likeness(vault: Vault, a: VaultPath, b: VaultPath, t: Cursor = null, by: LikenessBy = "all"): Likeness {
  const ps = meaningPairs(vault, a, b, t, by), n = ps.length;
  if (!n) return { a, b, shared: 0 };
  const pct = (k: number) => Math.round((100 * k) / n), same = ps.filter((p) => p.kin === "same").length, loan = ps.filter((p) => p.kin === "loan").length;
  // a word is caught when it still sounds like one's own; when they are only half alike on the whole nothing is, at 95% all is
  const mean = ps.reduce((s, p) => s + (p.kin === "none" ? (p.alike > 0.75 ? p.alike : 0) : p.alike), 0) / n, x = grammarOf(vault, a).grammar?.typology, y = grammarOf(vault, b).grammar?.typology, both = x && y ? Object.keys(x).filter((k) => y[k]) : [];
  const odd = both.length ? both.filter((k) => x![k] !== y![k]).length / both.length : 0;
  return { a, b, shared: n, cognate: pct(same), related: pct(same + loan), follow: Math.round(100 * Math.max(0, Math.min(1, (mean - 0.5) / 0.45)) * (1 - 0.15 * odd)) };
}

/** What the notes say of how well one language's speakers follow another. */
export function saidToFollow(vault: Vault, speakers: VaultPath, of: VaultPath, t: Cursor = null): number | undefined {
  const n = vault.get(speakers);
  if (!n) return undefined;
  for (const v of asList(vault.time.valueAt(n, UNDERSTANDS, t))) { const e = splitEntry(v); if (e && linkedNote(vault, e.link) === of) return readPercent(vault, e.words); }
  return undefined;
}
function readPercent(vault: Vault, words: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)\s*%?$/.exec(words.trim());
  return m ? (Number(m[1]) <= 100 ? Number(m[1]) : undefined) : { ...SHARE_WORDS, ...vault.config.speechShares }[words.trim().toLowerCase()];
}
/** What a language's `understands` says that can't be read. */
export function understandsIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  const out: { key: string; message: string }[] = [];
  for (const [key, v] of Object.entries(n.data)) if (key.split("@")[0] === UNDERSTANDS) for (const x of asList(v)) {
    const e = splitEntry(x), p = e && linkedNote(vault, e.link);
    if (e && isLang(vault, p) && readPercent(vault, e.words) === undefined) out.push({ key, message: `${vault.get(p)!.title}: after the link goes how much its speakers follow, such as 60%` });
  }
  return out;
}
/** Say how well one language's speakers follow another; undefined goes back to what the words suggest. */
export function followMutation(vault: Vault, speakers: VaultPath, of: VaultPath, percent: number | undefined, t: Cursor = null): Mutation {
  const n = vault.get(speakers)!, key = (t === null ? undefined : vault.time.effectiveKey(n, UNDERSTANDS, t)) ?? (UNDERSTANDS in n.data ? UNDERSTANDS : Object.keys(n.data).filter((k) => k.startsWith(`${UNDERSTANDS}@`)).sort().at(-1)) ?? UNDERSTANDS;
  const had = asList(n.data[key]), at = had.findIndex((x) => { const e = splitEntry(x); return !!e && linkedNote(vault, e.link) === of; }), entry = percent === undefined ? [] : [`${at >= 0 ? splitEntry(had[at])!.link : `[[${linkText(vault, of)}]]`} ${Math.round(percent)}%`];
  const next = at < 0 ? [...had, ...entry] : [...had.slice(0, at), ...entry, ...had.slice(at + 1)];
  return next.length ? { kind: "setProperty", path: speakers, key, value: next } : { kind: "deleteProperty", path: speakers, key };
}
const linkText = (vault: Vault, p: VaultPath) => { const n = vault.get(p)!; return vault.resolve(n.title) === p ? n.title : p.replace(/\.md$/i, ""); };

/** In words. */
export const followWords = (p: number): string => (p >= 90 ? "nearly everything" : p >= 70 ? "most of it" : p >= 45 ? "the gist" : p >= 20 ? "some of it" : p >= 5 ? "a word here and there" : "nothing");

export interface LikenessTable { langs: VaultPath[]; cell: (a: VaultPath, b: VaultPath) => Likeness | undefined; /** Languages with no words to compare. */ without: VaultPath[]; hints: { a: VaultPath; b: VaultPath; message: string }[] }
/** Every pair of languages that has words, in the order of the tree. */
export function likenessTable(vault: Vault, t: Cursor = null, by: LikenessBy = "all"): LikenessTable {
  const rows = languageChart(vault).rows, begun = rows.filter((r) => t === null || r.guessedStart || r.from <= t).map((r) => r.lang.note.path), langs = begun.filter((p) => meaningsOf(vault, p, t, by).size), cells = new Map<string, Likeness>(), hints: LikenessTable["hints"] = [], key = (a: VaultPath, b: VaultPath) => (a < b ? `${a}|${b}` : `${b}|${a}`), above = new Map(rows.map((r) => [r.lang.note.path, r.up.map((u) => u.lang)]));
  const line = (p: VaultPath, seen = new Set<VaultPath>()): Set<VaultPath> => { if (!seen.has(p)) { seen.add(p); for (const u of above.get(p) ?? []) line(u, seen); } return seen; }, lines = new Map(langs.map((p) => [p, line(p)])), title = (p: VaultPath) => vault.get(p)!.title;
  langs.forEach((a, i) => langs.slice(i + 1).forEach((b) => {
    const l = likeness(vault, a, b, t, by);
    cells.set(key(a, b), l);
    if (l.shared < ENOUGH_MEANINGS) return;
    const kin = [...lines.get(a)!].some((p) => lines.get(b)!.has(p));
    if (!kin && l.cognate! >= 20) hints.push({ a, b, message: `${title(a)} and ${title(b)} share ${l.cognate}% of their words, but the tree doesn't join them` });
    else if (!kin && l.related! >= 20) hints.push({ a, b, message: `${title(a)} and ${title(b)} aren't related, but have ${l.related}% of their words in common through borrowing` });
    else if (kin && l.cognate! < 10) hints.push({ a, b, message: `${title(a)} and ${title(b)} are related in the tree, but hardly any of their words are` });
  }));
  return { langs, without: begun.filter((p) => !langs.includes(p)), hints, cell: (a, b) => cells.get(key(a, b)) };
}

// ---------------------------------------------------------------- borrowing

export interface Contact {
  /** Took the words, and gave them. */
  to: VaultPath; from: VaultPath;
  words: Word[];
  /** What they are about, commonest first. */
  fields: { field: string; count: number }[];
  /** The note says so, whether or not there are words. */
  said?: "borrows" | "substrate";
}
/** Who borrowed from whom by a date: from the words, and from what the notes say. Most words first. */
export function languageContacts(vault: Vault, t: Cursor = null): Contact[] {
  const by = new Map<string, Contact>(), at = (to: VaultPath, from: VaultPath) => { const k = `${to}|${from}`; let c = by.get(k); if (!c) by.set(k, (c = { to, from, words: [], fields: [] })); return c; };
  for (const [lang, { note }] of languageIndex(vault).byPath) {
    if (t !== null && vault.time.noteTime(note).start && vault.time.noteTime(note).from > t) continue;
    for (const [key, said] of [[SUBSTRATE, "substrate"], [BORROWS_FROM, "borrows"]] as const) for (const from of linkedLanguages(vault, note, key, t)) at(lang, from).said = said;
    for (const w of lexicon(vault, lang)) {
      const e = w.entry.etymon;
      // counted where it came in, not again in what grew out of that language
      if (w.lang !== lang || !w.own || e?.kind !== "loan" || (w.changed && w.base?.etymon?.kind === "loan") || (t !== null && wordAt(vault, w.entry, t) === "later")) continue;
      for (const from of new Set((e.from ?? []).map((r) => linkedNote(vault, r.lang) ?? refWord(vault, r, lang)?.lang))) if (from !== lang && isLang(vault, from)) at(lang, from).words.push(w);
    }
  }
  for (const c of by.values()) { const n = new Map<string, number>(); for (const w of c.words) for (const f of fieldsOf(w.entry)) n.set(f, (n.get(f) ?? 0) + 1); c.fields = [...n].map(([field, count]) => ({ field, count })).sort((a, b) => b.count - a.count || a.field.localeCompare(b.field)); }
  return [...by.values()].sort((a, b) => b.words.length - a.words.length || vault.get(a.to)!.title.localeCompare(vault.get(b.to)!.title) || vault.get(a.from)!.title.localeCompare(vault.get(b.from)!.title));
}

// ---------------------------------------------------------------- a dialect that becomes a language

/** Is it a dialect, and of what? */
export const dialectOf = (vault: Vault, lang: VaultPath): VaultPath | undefined => { const n = vault.get(lang); return n && !linkedLanguages(vault, n, "descends-from").length ? linkedLanguages(vault, n, "dialect-of")[0] : undefined; };
/**
 * Make a dialect a language of its own: it then descends from the language it was a dialect of, with its own
 * copy of the sounds, spelling, names and grammar it had, and no word of it changes.
 */
export async function detachDialect(vault: Vault, lang: VaultPath): Promise<Mutation[] | string> {
  const of = dialectOf(vault, lang), n = vault.get(lang);
  if (!n || !of) return `${n?.title ?? "It"} isn't a dialect`;
  const f = languageFile(vault, lang), had = lexicon(vault, lang), s = languageSounds(vault, lang), words = had.length > 0;
  if (!f.raw) return f.errors[0] ?? "its file can't be read";
  const turn: Mutation[] = [{ kind: "setProperty", path: lang, key: "descends-from", value: n.data["dialect-of"] }, { kind: "deleteProperty", path: lang, key: "dialect-of" }];
  const copy: LanguageData = { ...(s.phonology && { phonology: s.phonology }), ...(s.orthographies.length && { orthographies: s.orthographies }), ...(s.names?.length && { names: s.names }), ...(s.grammar && { grammar: s.grammar }), ...(s.numbers?.length && { numbers: s.numbers }), ...(words && { evolution: f.data.evolution ?? { changes: [] } }) };
  if (!Object.keys(copy).length) return turn;
  const without = (ms: Mutation[] | string): Mutation[] => { if (typeof ms === "string") throw Error(ms); return ms; };
  try {
    // tried on a copy first: words that would come out otherwise are then written down as they were
    const files: Record<string, string> = {}, keep = (p: VaultPath) => { const t = vault.get(p)?.text ?? vault.fileText(p); if (t !== null) files[p] = t; };
    for (const p of vault.files.keys()) if (p.startsWith(`${WB_FOLDER}/`)) keep(p);
    for (const p of languageIndex(vault).byPath.keys()) { keep(p); const d = languageFile(vault, p).path; if (d) keep(d); }
    const v = new Vault(new MemoryFileService(files));
    await v.load();
    const tried = await v.apply("Detach", [...without(languageDataMutations(v, lang, copy)), ...turn]);
    if (!tried.ok) return tried.error ?? "it can't be changed";
    const now = new Map(lexicon(v, lang).map((w) => [w.entry.id, w.entry])), put: Entry[] = [], was = new Set(had.map((w) => w.entry.id));
    for (const { entry: e } of had) {
      const x = now.get(e.id), same = x && x.form === e.form && JSON.stringify(x.senses) === JSON.stringify(e.senses) && ["pos", "class", "attested", "obsolete", "notes", "ipa", "irregular", "variants", "tags", "secret", "revealed"].every((k) => JSON.stringify(x[k as keyof Entry]) === JSON.stringify(e[k as keyof Entry]));
      if (same) continue;
      const { computed, ...plain } = e;
      put.push(x && x.form === e.form ? e : e.etymon?.kind !== "inherited" && computed ? e : plain);
    }
    let own = put.length ? storeWords(v, lang, put) : ownWords(v, lang);
    // and words the dialect didn't use stay unused
    for (const id of now.keys()) if (!was.has(id)) own = [...own.filter((e) => e.id !== id), { id, form: "", senses: [], gone: true }];
    // its own tables now start from its own words: forms that used to come down with the change are kept as they were
    if (s.grammar?.tables?.length) {
      const set = await v.apply("Detach", without(languageDataMutations(v, lang, { lexicon: own }))), odd: Entry[] = [];
      if (!set.ok) return set.error ?? "it can't be changed";
      const formsOf = (x: Vault, w: Word) => new Map(paradigms(x, lang, w).flatMap((p) => p.cells.map((c) => [`${p.table.id}|${c.key}`, c] as const)));
      for (const w of had) {
        const x = lexicon(v, lang).find((y) => y.entry.id === w.entry.id), after = x && formsOf(v, x), other: Record<string, string> = {};
        if (x) for (const [k, c] of formsOf(vault, w)) if (c.form && after!.get(k)?.form !== c.form) other[c.key] = c.form;
        if (x && Object.keys(other).length) odd.push({ ...x.entry, irregular: { ...x.entry.irregular, ...other } });
      }
      if (odd.length) own = storeWords(v, lang, odd);
    }
    return [...without(languageDataMutations(vault, lang, { ...copy, ...(own.length && { lexicon: own }) })), ...turn];
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}
