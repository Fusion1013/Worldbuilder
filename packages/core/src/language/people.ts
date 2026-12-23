/**
 * Who speaks what (LANGUAGES.md §13.2): the languages of people and groups, how well each follows the
 * others, what they have in common, and what the party can read.
 */
import type { Cursor } from "../time.ts";
import type { QueryLanguages } from "../query.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { ENOUGH_MEANINGS, likeness, saidToFollow } from "./family.ts";
import { isLanguage, languageIndex, linkedNote, parentsOf } from "./languages.ts";
import { nativeNear, spokenBy } from "./naming.ts";
import { LANGUAGES, splitEntry } from "./speech.ts";

export const OFFICIAL_LANGUAGE = "official-language";
/** How well someone knows a language: how much they follow when it is spoken, and when it is written. */
export const FLUENCY = {
  native: { label: "native", hears: 100, reads: 100 },
  fluent: { label: "fluent", hears: 100, reads: 100 },
  conversational: { label: "conversational", hears: 75, reads: 60 },
  basic: { label: "basic", hears: 35, reads: 25 },
  spoken: { label: "spoken only", hears: 100, reads: 0 },
  reading: { label: "reading only", hears: 0, reads: 100 },
  none: { label: "not at all", hears: 0, reads: 0 },
} as const;
export type Fluency = keyof typeof FLUENCY;
/** From here on someone can talk with others, or read a text. */
export const GETS_BY = 45;
export const READS = 70;

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const isPerson = (vault: Vault, n: NoteRecord) => vault.schemas.isA(n.type, "character");
const isGroup = (vault: Vault, n: NoteRecord) => vault.schemas.isA(n.type, "faction");
/** Notes whose `languages` are those of people, not of a place. */
export const hasSpeakers = (vault: Vault, n: NoteRecord) => isPerson(vault, n) || isGroup(vault, n);

export interface KnownLanguage { lang: VaultPath; fluency: Fluency; /** Nothing says so; it is what people grow up with where they are from. */ guessed?: boolean; /** Players don't know that they do. */ secret?: boolean }
/** "fluent", "reading secret": one word for how well, and `secret`. Without one they are fluent. */
function readFluency(words: string): { fluency: Fluency; secret?: boolean; unknown: string[] } {
  const ws = words.toLowerCase().split(/[\s,]+/).filter(Boolean), said = ws.find((w) => Object.hasOwn(FLUENCY, w)) as Fluency | undefined;
  return { fluency: said ?? "fluent", ...(ws.includes("secret") && { secret: true }), unknown: ws.filter((w) => w !== "secret" && !Object.hasOwn(FLUENCY, w)) };
}
/** The languages someone knows at a date: their own list, or else a guess from where they are from. */
export function knownLanguages(vault: Vault, n: NoteRecord, t: Cursor = null, guess = true): KnownLanguage[] {
  const out: KnownLanguage[] = [];
  const add = (lang: VaultPath | undefined, k: Omit<KnownLanguage, "lang">) => { if (lang && isLanguage(vault, vault.get(lang)!) && !out.some((x) => x.lang === lang)) out.push({ lang, ...k }); };
  if (isGroup(vault, n)) for (const v of list(vault.time.valueAt(n, OFFICIAL_LANGUAGE, t))) add(linkedNote(vault, v), { fluency: "fluent" });
  for (const v of list(vault.time.valueAt(n, LANGUAGES, t))) { const e = splitEntry(v); if (e) { const { fluency, secret } = readFluency(e.words); add(linkedNote(vault, e.link), { fluency, ...(secret && { secret }) }); } }
  if (!out.length && guess && hasSpeakers(vault, n)) add(nativeNear(vault, n, t), { fluency: "native", guessed: true });
  return out;
}

/** How well speakers of one language follow another at a date, 0–100; undefined when nothing tells. */
export function followsFrom(vault: Vault, from: VaultPath, of: VaultPath, t: Cursor = null): number | undefined {
  if (from === of) return 100;
  const said = saidToFollow(vault, from, of, t);
  if (said !== undefined) return said;
  const l = likeness(vault, from, of, t);
  return l.shared >= ENOUGH_MEANINGS ? l.follow : undefined;
}
export interface Follows { /** 0–100. */ percent: number; /** The language it is by: that one, or one like it. */ by?: VaultPath; guessed?: boolean }
/** How much someone follows of a language, spoken or written: they know it, or one that is like it. */
export function follows(vault: Vault, n: NoteRecord, of: VaultPath, t: Cursor = null, how: "hears" | "reads" = "hears", known = knownLanguages(vault, n, t)): Follows {
  let best: Follows = { percent: 0 };
  // what is said of the language itself comes before what others suggest
  const own = known.find((k) => k.lang === of);
  if (own) return { percent: FLUENCY[own.fluency][how], by: of, ...(own.guessed && { guessed: true }) };
  for (const k of known) {
    const p = Math.round((FLUENCY[k.fluency][how] * (followsFrom(vault, k.lang, of, t) ?? 0)) / 100);
    if (p > best.percent) best = { percent: p, by: k.lang, ...(k.guessed && { guessed: true }) };
  }
  return best;
}
/** The languages someone follows without having learned them, the best first. */
export function alsoFollows(vault: Vault, n: NoteRecord, t: Cursor = null, least = 5): { lang: VaultPath; follows: Follows }[] {
  const known = knownLanguages(vault, n, t);
  if (!known.length) return [];
  return [...languageIndex(vault).byPath.values()].filter((l) => !known.some((k) => k.lang === l.note.path) && vault.time.exists(l.note, t)).map((l) => ({ lang: l.note.path, follows: follows(vault, n, l.note.path, t, "hears", known) })).filter((x) => x.follows.percent >= least).sort((a, b) => b.follows.percent - a.follows.percent);
}

export interface CommonRow { lang: VaultPath; /** How much each of them follows, in the order given. */ each: Follows[]; /** What the one who follows least does. */ least: number }
/** The languages these people have between them, the one that serves them all best first. */
export function commonLanguages(vault: Vault, people: NoteRecord[], t: Cursor = null): CommonRow[] {
  const known = people.map((n) => knownLanguages(vault, n, t)), langs = new Set(known.flat().filter((k) => k.fluency !== "none").map((k) => k.lang));
  const sum = (r: CommonRow) => r.each.reduce((a, f) => a + f.percent, 0);
  return [...langs].map((lang) => { const each = people.map((n, i) => follows(vault, n, lang, t, "hears", known[i])); return { lang, each, least: Math.min(...each.map((f) => f.percent)) }; }).sort((a, b) => b.least - a.least || sum(b) - sum(a) || vault.get(a.lang)!.title.localeCompare(vault.get(b.lang)!.title));
}

/** Everyone in a group at a date. */
export const membersOf = (vault: Vault, group: VaultPath, t: Cursor = null): NoteRecord[] => [...vault.notes.values()].filter((n) => isPerson(vault, n) && list(vault.time.valueAt(n, "faction", t)).some((v) => linkedNote(vault, v) === group)).sort((a, b) => a.title.localeCompare(b.title));
/** The players' characters: those a session's `party` names, or the members of the group it names; the last session that says so counts. */
export function partyOf(vault: Vault, sessions: NoteRecord[]): NoteRecord[] {
  for (const s of [...sessions].reverse()) {
    const st = vault.time.noteTime(s), t = st.dated && Number.isFinite(st.from) ? st.from : null;
    const all = list(s.data.party).flatMap((v) => { const p = linkedNote(vault, v), n = p ? vault.get(p) : undefined; return !n ? [] : isPerson(vault, n) ? [n] : membersOf(vault, n.path, t); });
    if (all.length) return [...new Set(all)];
  }
  return [];
}
/**
 * Can the party read a language? Undefined when no one says what they speak: a world without that shows
 * players everything, as before.
 */
export function partyReads(vault: Vault, party: NoteRecord[], lang: VaultPath, t: Cursor = null): boolean | undefined {
  const known = party.map((n) => ({ n, k: knownLanguages(vault, n, t, false) })).filter((x) => x.k.length);
  return known.length ? known.some(({ n, k }) => follows(vault, n, lang, t, "reads", k).percent >= READS) : undefined;
}

/** Words after a language in a person's list that say nothing, and languages from another time. */
export function speakerIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  const out: { key: string; message: string }[] = [];
  if (!hasSpeakers(vault, n)) return out;
  const life = vault.time.noteTime(n);
  for (const [key, v] of Object.entries(n.data)) if (key.split("@")[0] === LANGUAGES) for (const raw of list(v)) {
    const e = splitEntry(raw), p = e && linkedNote(vault, e.link), ln = p ? vault.get(p) : undefined;
    if (!e || !ln || !isLanguage(vault, ln)) continue;
    const { unknown, fluency } = readFluency(e.words);
    if (unknown.length) out.push({ key, message: `${ln.title}: "${unknown.join(" ")}" isn't known; after the link goes ${Object.keys(FLUENCY).join(", ")}` });
    const lt = vault.time.noteTime(ln);
    if (isPerson(vault, n) && life.start && lt.start && Number.isFinite(life.to) && lt.from > life.to) out.push({ key, message: `${ln.title} wasn't spoken yet in ${n.title}'s life` });
    else if (isPerson(vault, n) && fluency === "native" && life.start && lt.end && lt.end.to < life.start.from) out.push({ key, message: `${ln.title} had no speakers left when ${n.title} was born` });
  }
  return out;
}

/** What the filter language asks about languages (`speaks [[Aldic]]`). */
export function queryLanguages(vault: Vault, t: Cursor): QueryLanguages {
  // asked for the same notes again and again while a filter is on
  const spoken = new Map<VaultPath, Map<VaultPath, number>>(), known = new Map<VaultPath, KnownLanguage[]>();
  const knows = (n: NoteRecord) => { let k = known.get(n.path); if (!k) known.set(n.path, (k = hasSpeakers(vault, n) ? knownLanguages(vault, n, t, false) : [])); return k; };
  const at = (n: NoteRecord) => {
    let m = spoken.get(n.path);
    if (!m) {
      spoken.set(n.path, (m = new Map()));
      if (vault.schemas.isA(n.type, "place")) { const s = spokenBy(vault, n, t); for (const x of s.other) m.set(x.lang, 0); for (const x of s.native) m.set(x.lang, x.share ?? 0); }
    }
    return m;
  };
  return {
    isLanguage: (p) => { const n = vault.get(p); return !!n && isLanguage(vault, n); },
    speaks: (n, lang) => knows(n).some((k) => k.lang === lang && FLUENCY[k.fluency].hears >= GETS_BY),
    follows: (n, lang) => (knows(n).length ? follows(vault, n, lang, t, "hears", knows(n)).percent : 0),
    share: (n, lang) => at(n).get(lang),
    descends: (n, lang) => {
      const seen = new Set<VaultPath>(), up = (x: NoteRecord): boolean => parentsOf(vault, x).some((p) => { if (p === lang) return true; const y = vault.get(p); if (!y || seen.has(p)) return false; seen.add(p); return up(y); });
      return isLanguage(vault, n) && n.path !== lang && up(n);
    },
    family: (n) => languageIndex(vault).byPath.get(n.path)?.family,
  };
}
