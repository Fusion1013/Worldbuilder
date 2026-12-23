/**
 * How words come down from one language to the next (LANGUAGES.md §10). A daughter that takes part has its
 * ancestor's words, put through its own dated sound changes; only what an author changes is in its file.
 * A word keeps its id all the way down, so the same id in two languages is the same old word.
 */
import type { Mutation } from "../mutations.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { applyRule, changeSounds, compileChanges, nearestSound, regroup, type ChangeRule, type CompiledChanges, type Seg } from "./change.ts";
import { grammarOf, languageDataMutations, languageFile, soundsOf, type SpellingSounds } from "./data.ts";
import { isVowel, plainLetters, segment, soundInfo } from "./ipa.ts";
import { languageIndex, linkedNote, parentsOf } from "./languages.ts";
import { fold, lexicon, ownWords, plainGloss, type Entry, type Etymon, type Sense, type Word } from "./lexicon.ts";
import { formBy, fuse } from "./grammar.ts";
import { mainSpelling, readSpelling, spell } from "./orthography.ts";
import { pronounce, stressed, syllabify, type Phonology } from "./phonology.ts";

/** What a language's file says of how its words changed. Each text is one line. */
export interface Evolution {
  /** Sound changes, `[0720] k > tʃ / _[i e]`. */
  changes: string[];
  /** How borrowed words are fitted in, before anything else happens to them. */
  loans?: string[];
  /** Words to keep an eye on: `stain > stan`. */
  tests?: string[];
}

// ---------------------------------------------------------------- the sounds of a word on its way

/** A word as sounds: a phrase has several pieces. `open`: an affix, so that side is no edge. */
export interface Form { pieces: Seg[][]; open: readonly [boolean, boolean]; capital: boolean;
  /** Its language has no sounds of its own, so these are letters; `text` is the word as written, while nothing has changed it. */
  letters?: boolean; text?: string }

const upper = (s: string) => /^\p{Lu}/u.test(s);
/** The sounds of a word as it is written, or as its `ipa` says. */
export function readWord(s: SpellingSounds, e: Pick<Entry, "form" | "ipa">): Form {
  const p = s.phonology?.inventory.length ? s.phonology : undefined, known = p?.inventory.map((x) => x.symbol) ?? [], form = e.form.replace(/^\*/, "").trim(), open = [/^-/.test(form), /-$/.test(form)] as const;
  const give = (word: string[], mark?: number): Seg[] => {
    const sy = mark === undefined && p ? stressed(p, syllabify(p, word)) : -1;
    let at = mark ?? -1, n = 0;
    if (sy >= 0) for (const [i, x] of syllabify(p!, word).entries()) { if (i === sy) { at = n + x.findIndex(isVowel); break; } n += x.length; }
    return word.map((x, i) => (i === at ? { s: x, stress: true } : { s: x }));
  };
  const heard = (text: string) => { const w = segment(text, known), cut = text.search(/ˈ/); if (cut < 0) return give(w); const from = segment(text.slice(0, cut), known).length, v = w.findIndex((x, i) => i >= from && isVowel(x)); return give(w, v); };
  const pieces = e.ipa ? e.ipa.replace(/^[/[]|[/\]]$/g, "").split(/\s+/).filter(Boolean).map(heard) : form.replace(/^-|-$/g, "").split(/\s+/).filter(Boolean).map((x) => { const r = p && readSpelling(p, mainSpelling(p, s.orthographies), x); return r ? give(r.word) : give(segment(x.toLowerCase(), known)); });
  return { pieces, open, capital: upper(form.replace(/^-/, "")), ...(!p && !e.ipa && { letters: true }), text: form };
}
/** Letters for sounds when a language has no spelling, nor sounds, of its own. */
const plainly = (symbol: string) => { const t = plainLetters(symbol), i = soundInfo(symbol); return i.long ? (i.vowel && [...t].length === 1 ? (t + "\u0301").normalize("NFC") : i.vowel ? t : t + t) : t; };
/** The word as this language writes it. */
export function writeForm(s: SpellingSounds, f: Form): string {
  const p = s.phonology?.inventory.length ? s.phonology : undefined, o = p && mainSpelling(p, s.orthographies);
  if (!p && f.text !== undefined) return f.text;
  const text = f.pieces.map((x) => (o ? spell(p!, o, x.map((y) => y.s)) : x.map((y) => (f.letters && /^[a-z]$/.test(y.s) ? y.s : plainly(y.s))).join(""))).join(" ");
  return (f.open[0] ? "-" : "") + (f.capital ? text.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase()) : text) + (f.open[1] ? "-" : "");
}
const bare = (s: string) => s.replace(/^\/|\/$/g, "");
export const sayForm = (s: SpellingSounds, f: Form): string => f.pieces.map((x) => (s.phonology?.inventory.length ? bare(pronounce(s.phonology, x.map((y) => y.s))) : x.map((y) => y.s).join(""))).join(" ");
const keyOf = (f: Form) => (f.letters ? "~" : "") + (f.open[0] ? "-" : "") + f.pieces.map((x) => x.map((y) => y.s + (y.stress ? "'" : "")).join(".")).join(" ") + (f.open[1] ? "-" : "");
const soundsIn = (f: Form) => f.pieces.flatMap((x) => x.map((y) => y.s));

// ---------------------------------------------------------------- a language and what comes before it

export interface Stage {
  lang: VaultPath;
  /** The language its words come from. */
  up?: VaultPath;
  /** A dialect goes on with its language; a daughter leaves it when it starts. */
  dialect: boolean;
  /** It has sound changes, or could have: its words are worked out. */
  evolves: boolean;
  start: number | null; end: number | null;
  own: Entry[]; evolution?: Evolution; sounds: SpellingSounds;
  changes: CompiledChanges; loans: CompiledChanges;
  /** The changes in the order they happened, with when each was done; null when that isn't known. */
  steps: { rule: ChangeRule; at: number | null; guessed: boolean }[];
  runs: Map<string, Trace>;
}
export interface Trace { steps: { step: number; form: Form }[]; last: Form }
/** How a word of a language came to be. */
type Origin = { kind: "typed" } | { kind: "inherited" } | { kind: "made"; first: Form; born: number | null };
interface List { words: Word[]; byId: Map<string, Word>; base: Map<string, Word>; origin: Map<string, Origin>; typed: Map<string, Form>; pending: Map<string, Entry>; lost: Entry[] }
interface State { deps: unknown[]; stages: Map<VaultPath, Stage>; lists: Map<VaultPath, List>; version: number }

const states = new WeakMap<Vault, State>(), forms = new WeakMap<Entry, Form>();
const day = (vault: Vault, v: string | undefined): number | undefined => { const r = v ? vault.calendars.parse(v) : undefined; return r && !("error" in r) ? r.from : undefined; };

/** When changes without a date happened: spread between those around them, in the order they are written. */
function dated(rules: ChangeRule[], start: number | null, end: number | null): Stage["steps"] {
  const out: Stage["steps"] = [];
  for (let i = 0; i < rules.length; ) {
    if (rules[i].at !== undefined) { out.push({ rule: rules[i], at: rules[i].at!, guessed: false }); i++; continue; }
    let j = i;
    while (j < rules.length && rules[j].at === undefined) j++;
    const before = rules.slice(0, i).reduce<number | null>((a, r) => (r.at !== undefined && (a === null || r.at > a) ? r.at : a), start), after = j < rules.length ? rules[j].at! : end, hi = before !== null && after !== null && after > before ? after : before;
    for (let k = i; k < j; k++) out.push({ rule: rules[k], at: before === null ? null : Math.floor(before + ((hi! - before) * (k - i + 1)) / (j - i + 1)), guessed: true });
    i = j;
  }
  return out.map((x, i) => ({ x, i })).sort((a, b) => (a.x.at ?? -Infinity) - (b.x.at ?? -Infinity) || a.i - b.i).map((y) => y.x);
}

function makeStage(vault: Vault, s: Omit<Stage, "changes" | "loans" | "steps" | "runs">, upSounds: Phonology | undefined): Stage {
  const cs = changeSounds(upSounds, s.sounds.phonology), read = (l: string[] | undefined) => compileChanges(l ?? [], cs, (t) => day(vault, t.replace(/^c\.?\s*/, ""))), changes = read(s.evolution?.changes);
  return { ...s, changes, loans: read(s.evolution?.loans), steps: dated(changes.rules, s.start, s.end), runs: new Map() };
}

/** Everything the words depend on; when none of it changed, neither did they. */
function state(vault: Vault): State {
  const had = states.get(vault);
  if (had?.version === vault.version) return had;
  const present = vault.present(), index = languageIndex(vault).byPath, deps: unknown[] = [present, vault.calendars], raw = new Map<VaultPath, Omit<Stage, "changes" | "loans" | "steps" | "runs">>();
  for (const [lang, { note }] of index) {
    const t = vault.time.noteTime(note), d = languageFile(vault, lang).data, up = parentsOf(vault, note)[0], dialect = "dialect-of" in note.data && !note.data["descends-from"], evolves = !!up && index.has(up) && !!d.evolution;
    raw.set(lang, { lang, up: up && index.has(up) && (dialect || evolves) ? up : undefined, dialect, evolves, start: t.start ? t.from : null, end: t.end ? t.to : null, own: ownWords(vault, lang), evolution: d.evolution, sounds: soundsOf(vault, lang) });
  }
  // a language without an end lasts until its first daughter begins, or until now
  for (const s of raw.values()) if (s.end === null) { const next = [...raw.values()].filter((x) => x.up === s.lang && !x.dialect && x.start !== null).map((x) => x.start!); s.end = next.length ? Math.min(...next) : present; }
  for (const s of raw.values()) deps.push(grammarOf(vault, s.lang).grammar, s.lang, s.up, s.dialect, s.evolves, s.start, s.end, s.own, s.evolution, s.sounds.phonology, s.sounds.orthographies);
  if (had && had.deps.length === deps.length && had.deps.every((x, i) => x === deps[i])) { had.version = vault.version; return had; }
  const stages = new Map<VaultPath, Stage>();
  for (const s of raw.values()) {
    const ups = s.up ? raw.get(s.up)!.sounds.phonology : undefined, old = had?.stages.get(s.lang), was = old?.up ? had!.stages.get(old.up)?.sounds.phonology : undefined;
    // the same rules between the same sounds: what they made of each word still holds
    const same = old && had!.deps[0] === present && had!.deps[1] === vault.calendars && old.evolution === s.evolution && old.start === s.start && old.end === s.end && old.sounds.phonology === s.sounds.phonology && was === ups;
    stages.set(s.lang, same ? { ...old, ...s } : makeStage(vault, s, ups));
  }
  const now: State = { deps, stages, lists: new Map(), version: vault.version };
  states.set(vault, now);
  return now;
}
export const stageOf = (vault: Vault, lang: VaultPath): Stage | undefined => state(vault).stages.get(lang);

/** Is this word one that a rule leaves alone? */
const spared = (r: ChangeRule, e: Entry) => r.except.some((x) => { const m = /^(tag|pos|field):\s*(.+)$/.exec(x), v = fold(m ? m[2] : x).replace(/^\*/, ""); return m ? (m[1] === "tag" ? (e.tags ?? []).some((t) => fold(t) === v) : m[1] === "pos" ? e.pos === v : e.senses.some((s) => s.fields?.some((f) => fold(f) === v || fold(f).startsWith(v + "/")))) : fold(e.form).replace(/^\*/, "") === v || e.senses.some((s) => plainGloss(s.gloss).includes(v)); });

/** Put a word through a list of changes, remembering each that did something. */
function run(st: Pick<Stage, "steps" | "changes" | "runs">, f: Form, e: Entry, after: number | null = null): Trace {
  const skip = st.steps.flatMap((s, i) => ((after !== null && (s.at === null || s.at <= after)) || (s.rule.except.length && spared(s.rule, e)) ? [i] : [])), key = `${keyOf(f)}|${skip.join()}`, had = st.runs.get(key);
  if (had && !had.steps.length) return { steps: [], last: { ...had.last, capital: f.capital, text: f.text } };
  if (had) return had.last.capital === f.capital ? had : { steps: had.steps.map((s) => ({ ...s, form: { ...s.form, capital: f.capital } })), last: { ...had.last, capital: f.capital } };
  const cs = st.changes.sounds, out: Trace = { steps: [], last: { ...f, pieces: f.pieces.map((x) => regroup(x, cs.known)) } }, no = new Set(skip);
  st.steps.forEach(({ rule }, step) => {
    if (no.has(step)) return;
    const was = out.last.pieces, n = was.length, next = was.map((x, i) => applyRule(rule, x, cs, [i === 0 && f.open[0], i === n - 1 && f.open[1]]));
    if (next.every((x, i) => x === was[i])) return;
    out.last = { ...f, pieces: next, text: undefined };
    out.steps.push({ step, form: out.last });
  });
  st.runs.set(key, out);
  return out;
}
const upTo = (st: Stage, first: Form, tr: Trace, t: number | null): Form => { if (t === null) return tr.last; let f: Form = first; for (const s of tr.steps) { const at = st.steps[s.step].at; if (at === null || at <= t) f = s.form; else break; } return f; };

// ---------------------------------------------------------------- the words

const NO_DATES = (e: Entry): Entry => { const { attested: _a, obsolete: _o, notes: _n, variants: _v, ipa: _i, etymon: _e, class: c, ...rest } = e; return { ...rest, ...(c && { class: c }) }; };
/** The meanings a word has at a date; all of them without one. */
export function sensesAt(vault: Vault, ss: Sense[], t: number | null): Sense[] {
  if (t === null || !ss.some((s) => s.since || s.until)) return ss;
  const now = ss.filter((s) => { const a = day(vault, s.since), b = day(vault, s.until); return !(a !== undefined && t < a) && !(b !== undefined && t >= b); });
  return now.length ? now : ss;
}
const linkTo = (vault: Vault, lang: VaultPath) => `[[${vault.get(lang)?.title}]]`;

function listOf(vault: Vault, lang: VaultPath): List {
  const st = state(vault), done = st.lists.get(lang);
  if (done) return done;
  const l: List = { words: [], byId: new Map(), base: new Map(), origin: new Map(), typed: new Map(), pending: new Map(), lost: [] };
  st.lists.set(lang, l);   // first, so that languages that come from each other don't go round for ever
  const s = st.stages.get(lang);
  if (!s) return l;
  if (s.up) {
    const up = listOf(vault, s.up), cut = s.dialect ? null : s.start;
    settle(vault, s.up, up);
    for (const w of up.byId.values()) {
      const id = w.entry.id;
      if (!s.evolves) { l.base.set(id, { ...w, own: false, changed: undefined, computed: undefined, base: undefined }); continue; }
      if (cut !== null) { const a = day(vault, w.entry.attested), b = day(vault, w.entry.obsolete); if ((a !== undefined && a > cut) || (b !== undefined && b <= cut)) continue; }
      l.origin.set(id, { kind: "inherited" });
      const f = formIn(vault, lang, id, null, w.entry);
      if (!f) continue;
      const { variants: _v, ipa: _i, ...kept } = w.entry, etymon: Etymon = { kind: "inherited", from: [{ id, lang: linkTo(vault, s.up), form: w.entry.form }] };
      const entry: Entry = { ...(s.dialect ? kept : { ...NO_DATES(w.entry), senses: sensesAt(vault, w.entry.senses, cut).map(({ since: _s, until: _u, ...x }) => x) }), form: writeForm(s.sounds, f), etymon };
      delete entry.locked; delete entry.computed;
      // odd forms come down as the word does
      if (entry.irregular) entry.irregular = Object.fromEntries(Object.entries(entry.irregular).map(([k, x]) => [k, /^(none|-|–)$/i.test(x) ? x : writeForm(s.sounds, run(s, enter(s, readWord(st.stages.get(s.up!)!.sounds, { form: x })), w.entry).last)]));
      forms.set(entry, f);
      l.base.set(id, { entry, lang, own: false, computed: true });
    }
  }
  for (const [id, w] of l.base) l.byId.set(id, w);
  for (const e of s.own) {
    const b = l.base.get(e.id);
    if (e.gone) { l.byId.delete(e.id); continue; }
    if (e.over) {
      if (!b) { if (e.form) { l.byId.set(e.id, { entry: e, lang, own: true }); l.origin.set(e.id, { kind: "typed" }); } else l.lost.push(e); continue; }
      const { over: _o, without, ...mine } = e, entry: Entry = { ...b.entry, ...mine, form: mine.form || b.entry.form, senses: mine.senses.length || without?.includes("senses") ? mine.senses : b.entry.senses };
      for (const k of without ?? []) if (k !== "id" && k !== "form" && k !== "senses") delete (entry as unknown as Record<string, unknown>)[k];
      if (!mine.form && !mine.ipa) { const f = forms.get(b.entry); if (f) forms.set(entry, f); } else l.origin.set(e.id, { kind: "typed" });
      l.byId.delete(e.id); l.byId.set(e.id, { entry, lang, own: true, changed: true, base: b.entry, ...(!mine.form && b.computed && { computed: true }) });
      continue;
    }
    if (e.computed) { l.pending.set(e.id, e); continue; }
    l.byId.delete(e.id);
    l.byId.set(e.id, { entry: e, lang, own: true, ...(b && { changed: true, base: b.entry }) });
    l.origin.set(e.id, { kind: "typed" });
  }
  settle(vault, lang, l);
  l.words = [...l.byId.values()];
  return l;
}
/** Work out the borrowed and put-together words that follow what they come from. */
function settle(vault: Vault, lang: VaultPath, l: List): void { for (const id of [...l.pending.keys()]) resolvePending(vault, lang, l, id); }
function resolvePending(vault: Vault, lang: VaultPath, l: List, id: string): void {
  const e = l.pending.get(id), st = state(vault), s = st.stages.get(lang)!;
  if (!e) return;
  l.pending.delete(id);
  const born = day(vault, e.attested) ?? null, parts: Form[] = [];
  for (const r of e.etymon?.from ?? []) {
    const from = r.lang ? linkedNote(vault, r.lang) : lang, f = r.id && from ? formAtDate(vault, from, r.id, born) : undefined;
    if (!f && !r.form) continue;
    const g = f ?? readWord(from ? soundsOf(vault, from) : s.sounds, { form: r.form! });
    parts.push(from !== lang ? adapt(s, g, e) : g);
  }
  if (!parts.length) { l.lost.push(e); return; }
  const by = e.etymon?.how && parts.length === 1 ? formBy(vault, lang, parts[0], e.etymon.how) : undefined;
  if (by) parts[0] = by;
  // parts run together; a phrase stays a phrase
  const pieces: Seg[][] = [];
  parts.forEach((f) => f.pieces.forEach((x, i) => { if (i === 0 && pieces.length) pieces[pieces.length - 1] = [...pieces[pieces.length - 1], ...(parts.length > 1 ? x.map((y, j): Seg => ({ s: y.s, ...(j === 0 && { cut: true }) })) : x)]; else pieces.push(x); }));
  const made = parts.length > 1 ? pieces.map((x) => fuse(vault, lang, x, e.etymon?.kind === "derived")) : pieces;
  const first: Form = { pieces: made, open: [parts[0].open[0], parts[parts.length - 1].open[1]], capital: e.pos === "name" || parts[0].capital, ...(parts.every((f) => f.letters) && { letters: true }), ...(parts.length === 1 && { text: parts[0].text }) };
  l.origin.set(id, { kind: "made", first, born });
  // a word without a date is taken as new: nothing has happened to it since
  const f = born === null ? first : run(s, first, e, born).last, entry: Entry = { ...e, form: writeForm(s.sounds, f) };
  forms.set(entry, f);
  l.byId.set(id, { entry, lang, own: true, computed: true });
}
/** Fit a foreign word in: by the language's rules for loans, then each sound it lacks becomes the nearest it has. */
function adapt(s: Stage, f: Form, e: Entry): Form {
  const rules = { steps: s.loans.rules.map((rule) => ({ rule, at: null, guessed: false })), changes: s.loans, runs: new Map<string, Trace>() }, g = run(rules, f, e).last, have = s.sounds.phonology?.inventory.map((x) => x.symbol) ?? [];
  if (!have.length) return g;
  const near = (x: Seg): Seg[] => {
    if (have.includes(x.s)) return [x];
    // a glide the language lacks, of two vowels it has
    const two = segment(x.s, []).length > 1 ? segment(x.s, []) : [];
    if (two.length && two.every((y) => have.includes(y))) return two.map((y, i) => (x.stress && i === 0 ? { s: y, stress: true } : { s: y }));
    return [{ ...x, s: nearestSound(x.s, have) ?? x.s }];
  };
  return { ...g, pieces: g.pieces.map((p) => p.flatMap(near)), text: undefined };
}

/** The sounds of a language's word at a date (its latest without one), once the language is there. */
function formIn(vault: Vault, lang: VaultPath, id: string, t: number | null, above?: Entry): Form | undefined {
  const st = state(vault), s = st.stages.get(lang), l = above ? st.lists.get(lang) : listOf(vault, lang);
  if (!s || !l) return undefined;
  if (l.pending.has(id)) resolvePending(vault, lang, l, id);
  const o = l.origin.get(id);
  if (o?.kind === "made") { const e = l.byId.get(id)!.entry; return o.born === null ? o.first : upTo(s, o.first, run(s, o.first, e, o.born), t); }
  if (o?.kind === "inherited") {
    const e = above ?? listOf(vault, s.up!).byId.get(id)?.entry, cut = s.dialect ? t : s.start === null ? null : t === null ? s.start : Math.min(t, s.start), from = e && formIn(vault, s.up!, id, cut), first = from && enter(s, from);
    return first && upTo(s, first, run(s, first, e), t);
  }
  if (!o && s.up && !s.evolves && !l.byId.get(id)?.own) return formIn(vault, s.up, id, t);
  const had = l.typed.get(id), w = l.byId.get(id);
  if (had || !w) return had;
  const f = readWord(s.sounds, w.entry);
  l.typed.set(id, f);
  return f;
}
/** An ancestor's word as a daughter begins with it: only letters so far, it is read the way the daughter reads. */
const enter = (s: Stage, f: Form): Form => (f.letters && f.text && s.sounds.phonology?.inventory.length ? readWord(s.sounds, { form: f.text }) : f);
/** Which language's word it is at a date: before a daughter begins, it is still its ancestor's. */
function heldBy(vault: Vault, lang: VaultPath, id: string, t: number | null): VaultPath {
  const s = stageOf(vault, lang);
  return s?.up && !s.dialect && s.start !== null && t !== null && t < s.start && listOf(vault, lang).base.has(id) ? heldBy(vault, s.up, id, t) : lang;
}
const formAtDate = (vault: Vault, lang: VaultPath, id: string, t: number | null) => formIn(vault, heldBy(vault, lang, id, t), id, t);

// ---------------------------------------------------------------- asking

export const evolvedWords = (vault: Vault, lang: VaultPath): Word[] => listOf(vault, lang).words;
export const wordIn = (vault: Vault, lang: VaultPath, id: string): Word | undefined => listOf(vault, lang).byId.get(id);
/** The word as it would be if this language's file said nothing of it. */
export const inheritedWord = (vault: Vault, lang: VaultPath, id: string): Word | undefined => listOf(vault, lang).base.get(id);
/** Everything the words depend on, as one thing that is new when any of it is. */
export const wordsStamp = (vault: Vault): object => state(vault).lists;
/** The sounds of a word that was worked out, not read from its spelling. */
export const workedOut = (e: Entry): Form | undefined => forms.get(e);

export interface FormThen { lang: VaultPath; form: string; ipa: string }
/** How a word was written and said at a date, by the language that had it then. */
export function formAt(vault: Vault, lang: VaultPath, id: string, t: number | null): FormThen | undefined {
  const at = heldBy(vault, lang, id, t), f = formIn(vault, at, id, t), s = f && stageOf(vault, at)!.sounds;
  if (!f || !s) return undefined;
  const w = wordIn(vault, at, id), typed = listOf(vault, at).origin.get(id)?.kind === "typed" || (!w?.computed && w?.own);
  return { lang: at, form: typed && w ? w.entry.form : writeForm(s, f), ipa: sayForm(s, f) };
}
/** The sounds of a word at a date, and the language that has it then. */
export function heldForm(vault: Vault, lang: VaultPath, id: string, t: number | null): { lang: VaultPath; form: Form } | undefined { const at = heldBy(vault, lang, id, t), form = formIn(vault, at, id, t); return form && { lang: at, form }; }
/** A form of an ancestor's word, put through what happened to it since: the date this language takes it over, and what becomes of it. */
export function passDown(vault: Vault, lang: VaultPath, id: string, t: number | null, above: (t: number | null) => Form | undefined): Form | undefined {
  const s = stageOf(vault, lang), e = s?.up ? wordIn(vault, s.up, id)?.entry : undefined;
  if (!s?.evolves || !e) return undefined;
  const from = above(s.dialect ? t : s.start === null ? null : t === null ? s.start : Math.min(t, s.start)), first = from && enter(s, from);
  return first && upTo(s, first, run(s, first, e), t);
}
/** A word as it is at a date: its form then, and what it means then. */
export function entryAt(vault: Vault, lang: VaultPath, w: Word, t: number | null): Entry {
  if (t === null) return w.entry;
  const f = formAt(vault, lang, w.entry.id, t), senses = sensesAt(vault, w.entry.senses, t);
  if (!f || (f.form === w.entry.form && senses === w.entry.senses)) return w.entry;
  const e = { ...w.entry, form: f.form, senses }, sounds = w.computed || f.lang !== w.lang ? formIn(vault, f.lang, e.id, t) : undefined;
  if (sounds) forms.set(e, sounds);
  return e;
}

export interface HistoryStep { lang: VaultPath; at: number | null; guessed?: boolean; form: string; ipa: string; kind: "start" | "change" | "stage" | "typed"; /** The change, and the line it is on. */ rule?: string; line?: number }
/** A word from its oldest form to the latest, a step for each change that touched it. */
export function wordHistory(vault: Vault, lang: VaultPath, id: string, until: number | null = null): HistoryStep[] {
  const s = stageOf(vault, lang), l = listOf(vault, lang), w = l.byId.get(id) ?? l.base.get(id);
  if (!s || !w) return [];
  const show = (f: Form) => ({ form: writeForm(s.sounds, f), ipa: sayForm(s.sounds, f) }), out: HistoryStep[] = [], typed = l.origin.get(id)?.kind === "typed";
  const steps = (tr: Trace) => { for (const x of tr.steps) { const { rule, at, guessed } = s.steps[x.step]; if (until === null || at === null || at <= until) out.push({ lang, at, guessed, ...show(x.form), kind: "change", rule: rule.text, line: rule.line }); } };
  const o = l.origin.get(id);
  if (l.base.has(id) && s.up) {
    const cut = s.dialect || s.start === null ? until : until === null ? s.start : Math.min(until, s.start), upWord = wordIn(vault, s.up, id);
    out.push(...wordHistory(vault, s.up, id, cut));
    const from = formIn(vault, s.up, id, cut), first = from && enter(s, from);
    if (s.evolves && first && upWord) { const a = show(first); if (!s.dialect) out.push({ lang, at: s.start, ...a, kind: "stage" }); steps(run(s, first, upWord.entry)); }
  } else if (o?.kind === "made") { out.push({ lang, at: o.born, ...show(o.first), kind: "start" }); if (o.born !== null) steps(run(s, o.first, w.entry, o.born)); }
  else { const f = formIn(vault, lang, id, null); if (f) out.push({ lang, at: day(vault, w.entry.attested) ?? s.start, form: w.entry.form, ipa: sayForm(s.sounds, f), kind: "start" }); }
  if (typed && l.base.has(id) && w.own) { const f = formIn(vault, lang, id, null); if (f) out.push({ lang, at: null, form: w.entry.form, ipa: sayForm(s.sounds, f), kind: "typed" }); }
  return out;
}

// ---------------------------------------------------------------- names

/** The stages from a language down to one that grew out of it; undefined when it didn't. */
export function lineBetween(vault: Vault, from: VaultPath, to: VaultPath): Stage[] | undefined {
  const st = state(vault).stages, out: Stage[] = [];
  for (let l: VaultPath | undefined = to; l; ) {
    const s = st.get(l);
    if (!s || out.includes(s)) return undefined;
    out.unshift(s);
    if (l === from) return out;
    l = s.up ?? parentsOf(vault, vault.get(l)!)[0];
  }
  return undefined;
}
/** A name put together from words of `from` on the day it was given, as it is in `to` at a date (or in what `to` was then). */
export function nameThrough(vault: Vault, from: VaultPath, words: string[], born: number | null, to: VaultPath, t: number | null): FormThen | undefined {
  const line = lineBetween(vault, from, to), here = listOf(vault, from), key = (x: string) => fold(x.replace(/^\*/, ""));
  if (!line) return undefined;
  const parts = words.map((x) => { const w = here.words.find((y) => key(y.entry.form) === key(x)); return (w && formAtDate(vault, from, w.entry.id, born)) ?? readWord(line[0].sounds, { form: x }); }), pieces = [parts.flatMap((f, i) => f.pieces.flat().map((y, j): Seg => ({ s: y.s, ...(y.stress && i === 0 && { stress: true }), ...(i > 0 && j === 0 && { cut: true }) })))];
  if (!pieces[0].length) return undefined;
  const e: Entry = { id: "", form: words.join(""), senses: [] };
  let f: Form = { pieces: parts.length > 1 ? pieces.map((x) => fuse(vault, from, x, false)) : pieces, open: [false, false], capital: true, ...(parts.every((x) => x.letters) && { letters: true }) }, held = line[0];
  for (let i = 0; i < line.length; i++) {
    const s = line[i], next = line[i + 1];
    if (i) { if (!s.dialect && s.start !== null && t !== null && t < s.start) break; f = enter(s, f); held = s; }
    const cut = next && !next.dialect && next.start !== null ? (t === null ? next.start : Math.min(t, next.start)) : t;
    f = upTo(s, f, run(s, f, e, born), cut);
  }
  return { lang: held.lang, form: writeForm(held.sounds, f), ipa: sayForm(held.sounds, f) };
}
/** A name of one language in another's mouth: each sound it lacks becomes the nearest it has. */
export function adaptName(vault: Vault, from: VaultPath, to: VaultPath, name: string): string | undefined {
  const a = stageOf(vault, from), b = stageOf(vault, to);
  if (!a || !b?.sounds.phonology?.inventory.length) return undefined;
  return name.split(" ").map((w) => { const f = readWord(a.sounds, { form: w }); return f.pieces.flat().length ? writeForm(b.sounds, adapt(b, f, { id: "", form: w, senses: [] })) : w; }).join(" ");
}

// ---------------------------------------------------------------- saving

const sameValue = (a: unknown, b: unknown): boolean => { const norm = (v: unknown): unknown => (Array.isArray(v) ? v.map(norm) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, norm(x)])) : v); return JSON.stringify(norm(a)) === JSON.stringify(norm(b)); };
/**
 * The file's list with these words put in. Of a word that comes from above only what is different is kept,
 * and nothing when nothing is; a word that follows its origin is kept without its form.
 */
export function storeWords(vault: Vault, lang: VaultPath, put: Entry[]): Entry[] {
  let own = ownWords(vault, lang);
  const set = (id: string, e: Entry | null) => { const i = own.findIndex((x) => x.id === id); own = e ? (i < 0 ? [...own, e] : own.map((x, k) => (k === i ? e : x))) : own.filter((x) => x.id !== id); };
  for (const e of put) {
    const b = inheritedWord(vault, lang, e.id)?.entry;
    if (b) {
      const out: Record<string, unknown> = { id: e.id, over: true }, without: string[] = [];
      for (const k of new Set([...Object.keys(b), ...Object.keys(e)]) as Set<keyof Entry>) {
        if (k === "id" || k === "over" || k === "computed" || k === "without" || k === "gone") continue;
        const v = e[k], had = b[k];
        // that it is inherited goes without saying, whichever language it names
        if (k === "form" ? !e.locked && v === had : sameValue(v, had) || (k === "etymon" && e.etymon?.kind === "inherited" && b.etymon?.kind === "inherited")) continue;
        if (v === undefined || (k === "senses" && !(v as Sense[]).length)) without.push(k); else out[k] = v;
      }
      if (without.length) out.without = without;
      set(e.id, Object.keys(out).length > 2 ? (out as unknown as Entry) : null);
    } else if (e.computed) {
      const now = wordIn(vault, lang, e.id), { computed: _c, ...rest } = e;
      // typing another form ends its following
      set(e.id, now?.computed && now.entry.form !== e.form ? rest : { ...rest, computed: true, form: "" });
    } else set(e.id, e);
  }
  return own;
}

/** The words typed here that say they are inherited, and the word above each of them is. */
export function adoptable(vault: Vault, lang: VaultPath): { entry: Entry; from: Word }[] {
  const n = vault.get(lang), up = n && parentsOf(vault, n)[0];
  if (!up || !languageIndex(vault).byPath.has(up)) return [];
  const above = new Map(lexicon(vault, up).map((w) => [w.entry.id, w])), taken = new Set(ownWords(vault, lang).map((e) => e.id));
  return ownWords(vault, lang).flatMap((entry) => { const r = entry.etymon?.kind === "inherited" && entry.etymon.from?.length === 1 ? entry.etymon.from[0].id : undefined, from = r && !taken.has(r) ? above.get(r) : undefined; if (!from) return []; taken.add(r!); return [{ entry, from }]; });
}
/**
 * Let a language take its words from the one before it. Words typed here that were already said to be
 * inherited become that word, with the form they have; everything that points to them follows.
 */
export function startEvolving(vault: Vault, lang: VaultPath): Mutation[] | string {
  const n = vault.get(lang), up = n && parentsOf(vault, n)[0];
  if (!up || !languageIndex(vault).byPath.has(up)) return "Say in its note which language it descends from first";
  const pairs = adoptable(vault, lang), to = new Map(pairs.map((p) => [p.entry.id, p.from.entry.id])), out: Mutation[] = [];
  const follow = (e: Entry): Entry => (e.etymon?.from?.some((r) => r.id && to.has(r.id)) ? { ...e, etymon: { ...e.etymon, from: e.etymon.from.map((r) => (r.id && to.has(r.id) ? { ...r, id: to.get(r.id)! } : r)) } } : e);
  for (const l of languageIndex(vault).byPath.keys()) {
    const own = ownWords(vault, l), next = own.map((e): Entry => {
      const id = to.get(e.id);
      if (!id) return follow(e);
      if (l !== lang) return { ...follow(e), id };
      const { etymon: _e, ...rest } = e;
      return { ...rest, id, over: true };
    });
    const change = { ...(next.some((e, i) => e !== own[i]) && { lexicon: next }), ...(l === lang && { evolution: languageFile(vault, l).data.evolution ?? { changes: [] } }) };
    if (!Object.keys(change).length) continue;
    const ms = languageDataMutations(vault, l, change);
    if (typeof ms === "string") return `${vault.get(l)!.title}: ${ms}`;
    out.push(...ms);
  }
  for (const w of vault.notes.values()) if (w.type === "word" && typeof w.data.entry === "string" && to.has(w.data.entry.trim())) out.push({ kind: "setProperty", path: w.path, key: "entry", value: to.get(w.data.entry.trim())! });
  return out;
}

// ---------------------------------------------------------------- looking into the rules

export interface RuleReport { rule: ChangeRule; step: number; at: number | null; guessed: boolean; words: { id: string; before: string; after: string; gloss: string }[]; late?: boolean }
export interface EvolutionReport {
  rules: RuleReport[];
  /** Words whose form is typed here, against what the rules give. */
  typed: { word: Word; rules: string; same: boolean; far: number; locked: boolean }[];
  /** Words that have come to sound the same though they didn't. */
  merged: { ipa: string; words: Word[] }[];
  /** Sounds its words have that aren't among its sounds. */
  strange: { symbol: string; count: number }[];
  tests: { line: number; word: string; want: string; got: string; ok: boolean; problem?: string }[];
  /** Entries for words that are gone above, or that nothing can be made of. */
  lost: Entry[];
}
const glossOf = (e: Entry) => e.senses.map((s) => s.gloss).filter(Boolean).join("; ");
const inheritedForms = (vault: Vault, s: Stage): { id: string; first: Form; above: Entry }[] => [...listOf(vault, s.lang).base].flatMap(([id]) => { const above = wordIn(vault, s.up!, id)?.entry, first = above && formIn(vault, s.up!, id, s.dialect ? null : s.start); return first ? [{ id, first: enter(s, first), above }] : []; });

/** How many sounds must change to turn one form into the other. */
export function formDistance(a: Form, b: Form): number {
  const x = soundsIn(a), y = soundsIn(b);
  let row = y.map((_, j) => j + 1);
  row.unshift(0);
  for (let i = 1; i <= x.length; i++) { const next = [i]; for (let j = 1; j <= y.length; j++) next.push(Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1))); row = next; }
  return row[y.length];
}

export function evolutionReport(vault: Vault, lang: VaultPath): EvolutionReport {
  const s = stageOf(vault, lang), out: EvolutionReport = { rules: [], typed: [], merged: [], strange: [], tests: [], lost: [] };
  if (!s?.evolves) return out;
  const l = listOf(vault, lang), hits: RuleReport["words"][] = s.steps.map(() => []), sounds = new Map<string, number>(), have = new Set(s.sounds.phonology?.inventory.map((x) => x.symbol)), show = (f: Form) => writeForm(s.sounds, f);
  const note = (id: string, first: Form, tr: Trace, e: Entry) => { let was = first; for (const x of tr.steps) { hits[x.step].push({ id, before: show(was), after: show(x.form), gloss: glossOf(e) }); was = x.form; } };
  for (const { id, first, above } of inheritedForms(vault, s)) {
    const tr = run(s, first, above), w = l.byId.get(id);
    note(id, first, tr, above);
    if (w?.own && l.origin.get(id)?.kind === "typed") { const mine = formIn(vault, lang, id, null)!; out.typed.push({ word: w, rules: show(tr.last), same: w.entry.form === show(tr.last), far: formDistance(mine, tr.last), locked: !!w.entry.locked }); }
  }
  for (const [id, o] of l.origin) if (o.kind === "made" && o.born !== null) note(id, o.first, run(s, o.first, l.byId.get(id)!.entry, o.born), l.byId.get(id)!.entry);
  let latest = -Infinity;
  const late = new Set<ChangeRule>();
  for (const r of s.changes.rules) if (r.at !== undefined) { if (r.at < latest) late.add(r); latest = Math.max(latest, r.at); }
  out.rules = s.steps.map((x, step) => ({ rule: x.rule, step, at: x.at, guessed: x.guessed, words: hits[step], ...(late.has(x.rule) && { late: true }) }));
  const same = new Map<string, Word[]>();
  for (const w of l.words) if (l.base.has(w.entry.id)) { const f = formIn(vault, lang, w.entry.id, null)!, k = sayForm(s.sounds, f); same.set(k, [...(same.get(k) ?? []), w]); for (const x of new Set(soundsIn(f))) if (have.size && !have.has(x)) sounds.set(x, (sounds.get(x) ?? 0) + 1); }
  for (const [ipa, words] of same) if (words.length > 1 && new Set(words.map((w) => { const f = formIn(vault, s.up!, w.entry.id, s.dialect ? null : s.start); return f ? keyOf(f) : w.entry.id; })).size > 1) out.merged.push({ ipa, words });
  out.strange = [...sounds].map(([symbol, count]) => ({ symbol, count })).sort((a, b) => b.count - a.count);
  out.lost = l.lost;
  const upSounds = s.up ? soundsOf(vault, s.up) : s.sounds;
  (s.evolution?.tests ?? []).forEach((t, line) => {
    if (!t.trim() || t.trim().startsWith("//")) return;
    const m = /^(.+?)\s*(?:->|=>|>|→)\s*(.+)$/.exec(t.replace(/\/\/.*$/, "").trim());
    if (!m) { out.tests.push({ line, word: t.trim(), want: "", got: "", ok: false, problem: "write the old word, >, and what it should become" }); return; }
    const ipa = /^\/(.+)\/$/.exec(m[1]), known = listOf(vault, s.up!).words.find((w) => w.entry.form.replace(/^\*/, "") === m[1].replace(/^\*/, "")), first = known ? formIn(vault, s.up!, known.entry.id, s.dialect ? null : s.start)! : readWord(upSounds, { form: ipa ? "" : m[1], ...(ipa && { ipa: ipa[1] }) });
    const last = run(s, first, known?.entry ?? { id: "", form: m[1], senses: [] }).last, want = m[2].trim(), said = /^\/(.+)\/$/.exec(want), got = said ? `/${soundsIn(last).join("")}/` : show(last);
    out.tests.push({ line, word: m[1], want, got, ok: said ? segment(said[1]).join("") === soundsIn(last).join("") : got === want });
  });
  return out;
}

export interface ChangePreview { errors: CompiledChanges["errors"]; changed: { id: string; before: string; after: string; gloss: string; typed: boolean }[]; total: number }
/** What other rules would make of the words, before they are saved. */
export function previewChanges(vault: Vault, lang: VaultPath, changes: string[]): ChangePreview {
  const s = stageOf(vault, lang);
  if (!s?.evolves) return { errors: [], changed: [], total: 0 };
  const next = makeStage(vault, { ...s, evolution: { ...s.evolution, changes } }, s.up ? soundsOf(vault, s.up).phonology : undefined), l = listOf(vault, lang), changed: ChangePreview["changed"] = [];
  let total = 0;
  const look = (id: string, first: Form, e: Entry, born: number | null) => { total++; const a = writeForm(s.sounds, run(s, first, e, born).last), b = writeForm(s.sounds, run(next, first, e, born).last); if (a !== b) changed.push({ id, before: a, after: b, gloss: glossOf(e), typed: l.origin.get(id)?.kind === "typed" }); };
  for (const { id, first, above } of inheritedForms(vault, s)) look(id, first, above, null);
  for (const [id, o] of l.origin) if (o.kind === "made" && o.born !== null) look(id, o.first, l.byId.get(id)!.entry, o.born);
  return { errors: next.changes.errors, changed, total };
}

/** Earlier changes that make way for this one, and those that take words from it. */
export function ruleOrder(vault: Vault, lang: VaultPath, step: number): { feeds: { rule: ChangeRule; words: number }[]; bleeds: { rule: ChangeRule; words: number }[] } {
  const s = stageOf(vault, lang), out = { feeds: [] as { rule: ChangeRule; words: number }[], bleeds: [] as { rule: ChangeRule; words: number }[] };
  if (!s?.evolves || !s.steps[step]) return out;
  const words = inheritedForms(vault, s).slice(0, 600), me = s.steps[step].rule, hit = (steps: Stage["steps"]) => { const st = { steps, changes: s.changes, runs: new Map<string, Trace>() }, at = steps.findIndex((x) => x.rule === me); return new Set(words.filter((w) => run(st, w.first, w.above).steps.some((x) => x.step === at)).map((w) => w.id)); };
  const upToMe = s.steps.slice(0, step + 1), now = hit(upToMe);
  for (let i = 0; i < step; i++) {
    const without = hit(upToMe.filter((_, k) => k !== i)), lose = [...now].filter((x) => !without.has(x)).length, gain = [...without].filter((x) => !now.has(x)).length;
    if (lose) out.feeds.push({ rule: s.steps[i].rule, words: lose });
    if (gain) out.bleeds.push({ rule: s.steps[i].rule, words: gain });
  }
  return out;
}
