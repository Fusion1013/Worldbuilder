/** Which notes a sentence names, by link or by name, and whose fact it states (PROSE-TO-STRUCTURE.md §5.2). */
import { splitLink } from "../links.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { namesOf } from "../writing.ts";
import { inWorkbench, linkKey, shortTitle } from "../workbench/settings.ts";
import type { Sentence } from "./sentences.ts";

/** Types whose notes are called by name. "Plants" or "cold" in a sentence rarely means the note. */
const NAMED = ["character", "faction", "place", "event", "plane", "language", "culture", "item"];

export interface NameIndex {
  /** The notes that go by a name. Two notes may share one: a rule then takes neither, unless only one can be meant. */
  names: Map<string, VaultPath[]>;
  /** Names by their first word, longest first. */
  byWord: Map<string, string[]>;
  /** Changes when any name, path or type does. */
  key: string;
}

const last = new WeakMap<Vault, { version: number; settings: unknown; index: NameIndex }>();
const WORD = /[\p{L}\p{N}_]+/uy;

/** The names of every note that is called by name. The same object as long as nothing about them changed. */
export function nameIndex(vault: Vault): NameIndex {
  const had = last.get(vault);
  if (had && had.version === vault.version && had.settings === vault.prose) return had.index;
  const titles = vault.prose.titles;
  const names = new Map<string, VaultPath[]>();
  const parts: string[] = [];
  const add = (name: string, path: VaultPath) => {
    const s = name.trim();
    if (s.length < 4 || !/^\p{Lu}/u.test(s)) return;
    const at = names.get(s);
    if (!at) names.set(s, [path]); else if (!at.includes(path)) at.push(path);
  };
  for (const n of vault.notes.values()) {
    // links reach every note, so its type counts even if its name isn't looked for
    const known = inWorkbench(vault, n) && NAMED.some((t) => vault.schemas.isA(n.type, t));
    const all = known ? new Set([...namesOf(vault, n.path), shortTitle(vault, n.title), n.title.split(", ")[0]]) : new Set<string>();
    if (vault.schemas.isA(n.type, "character")) for (const x of [...all]) { const t = titles.find((t) => x.startsWith(t + " ")); if (t) all.add(x.slice(t.length + 1)); }
    for (const x of all) add(x, n.path);
    parts.push(n.path, n.type, ...all);
  }
  const key = parts.join("\n");
  if (had && had.index.key === key) { last.set(vault, { version: vault.version, settings: vault.prose, index: had.index }); return had.index; }
  const byWord = new Map<string, string[]>();
  for (const x of names.keys()) { WORD.lastIndex = 0; const w = WORD.exec(x)![0]; const l = byWord.get(w); if (l) l.push(x); else byWord.set(w, [x]); }
  for (const l of byWord.values()) l.sort((a, b) => b.length - a.length);
  const index = { names, byWord, key };
  last.set(vault, { version: vault.version, settings: vault.prose, index });
  return index;
}

/** One name in a sentence. */
export interface Named {
  /** The notes it may be: one for a link that leads somewhere, none for one that doesn't. */
  notes: VaultPath[];
  /** Plain text rather than a link. */
  plain: boolean;
  /** The heading a link goes to: a part of the note, not the whole. */
  part?: string;
  /** As written. */
  text: string;
}

/** Every name written in a text, and where. The text should hold no links. */
export function findNames(vault: Vault, index: NameIndex, t: string): { at: number; name: string }[] {
  const out: { at: number; name: string }[] = [];
  // "Thieves Guild" and "Gull Bay" are other names than Guild and Gull; "King Odran" is Odran
  const longer = (i: number, hit: string) => {
    const w = /(\p{Lu}[\p{L}'’-]*) $/u.exec(t.slice(Math.max(0, i - 80), i));
    return /^ \p{Lu}/u.test(t.slice(i + hit.length, i + hit.length + 3)) || (!!w && !!t.slice(0, i - w[0].length).trim() && !vault.prose.titles.includes(w[1]) && !/^(?:The|A|An)$/.test(w[1]));
  };
  for (let i = 0; i < t.length; ) {
    WORD.lastIndex = i;
    const w = WORD.exec(t)?.[0];
    if (!w) { i++; continue; }
    const hit = index.byWord.get(w)?.find((x) => t.startsWith(x, i) && !/^[\p{L}\p{N}_]/u.test(t.slice(i + x.length, i + x.length + 2)));
    if (hit && !longer(i, hit)) out.push({ at: i, name: hit });
    i += (hit ?? w).length;
  }
  return out;
}

/** A sentence with each name replaced by ⟦k⟧, so that rules see words and names apart. */
export interface Tokens { text: string; names: Named[] }

export function tokensOf(vault: Vault, index: NameIndex, s: Sentence): Tokens {
  const names: Named[] = [];
  const put = (x: Named) => `⟦${names.push(x) - 1}⟧`;
  const plain = (t: string) => {
    let out = "", at = 0;
    for (const x of findNames(vault, index, t)) { out += t.slice(at, x.at) + put({ notes: index.names.get(x.name)!, plain: true, text: x.name }); at = x.at + x.name.length; }
    return out + t.slice(at);
  };
  let text = "", at = 0;
  for (const m of s.text.matchAll(/!?\[\[([^\]\n]+)\]\]/g)) {
    text += plain(s.text.slice(at, m.index!));
    const l = splitLink(m[1]), shown = l.display ?? l.target.split("/").pop()!;
    const path = l.target ? vault.resolve(l.target) : s.note;
    text += put({ notes: path ? [path] : [], plain: false, ...(l.heading ? { part: l.heading.split("#").pop()!.trim() } : {}), text: shown });
    at = m.index! + m[0].length;
  }
  text += plain(s.text.slice(at));
  return { text: text.replace(/[*_"“”]/g, "").replace(/’/g, "'").replace(/\s+/g, " ").trim(), names };
}

/** The one note a name means among those that fit; undefined when none or several do. */
export function meant(vault: Vault, x: Named | undefined, types: string[]): NoteRecord | undefined {
  const fit = (x?.notes ?? []).map((p) => vault.get(p)).filter((n): n is NoteRecord => !!n && types.some((t) => t === "*" || vault.schemas.isA(n.type, t)));
  return fit.length === 1 ? fit[0] : undefined;
}

/**
 * The note for a part of another: a link to `[[The Triumvirate#The Council]]` means the note The Council,
 * if there is one of a fitting type.
 */
export function partNote(vault: Vault, index: NameIndex, x: Named, types: string[]): NoteRecord | undefined {
  if (!x.part) return undefined;
  for (const name of [x.part, x.text]) {
    const n = meant(vault, { notes: index.names.get(name) ?? [], plain: true, text: name }, types);
    if (n && !x.notes.includes(n.path)) return n;
  }
  return undefined;
}

const KINDS = ["character", "faction", "place"];
const kindOf = (vault: Vault, n: NoteRecord) => KINDS.find((k) => vault.schemas.isA(n.type, k));

/** Openings that leave the note itself out: "Served on the …", "A dwarf from …", "The previous ruler of …". */
const NO_SUBJECT = /^(?:(?:the )?(?:(?:current|previous|former|original|newest|oldest|youngest|first|last|only) )*(?:leader|head|member|ruler|founder|chief|captain|son|daughter|child|capital)s?\b|(?:served|serves|led|leads|founded|ruled|rules|based|located|headquartered|currently|formerly|previously|originally|born|lives|spoken|situated|attuned|joined|one of|an?)\b)/i;

/**
 * Whose fact each sentence states: the note named first, or the note itself when the sentence starts with
 * its name, a pronoun, one of `cues` or nobody. A pronoun counts only while it can't mean another note of the same kind.
 */
export function subjectsOf(vault: Vault, n: NoteRecord, list: { s: Sentence; t: Tokens }[], cues: string[] = []): (Named | null)[] {
  const self: Named = { notes: [n.path], plain: false, text: n.title };
  const kind = kindOf(vault, n);
  const own = new Set(namesOf(vault, n.path).flatMap((x) => x.split(/[^\p{L}']+/u)).filter((w) => w.length > 2 && /^\p{Lu}/u.test(w) && w !== "The" && !vault.prose.titles.includes(w)));
  let part = -1, seen = false, before: { mine: boolean; other: boolean; as: string } | null = null;
  return list.map(({ s, t }) => {
    if (s.part !== part) { part = s.part; seen = false; before = null; }
    // "As the king relaxed the law, Livian was allowed …": the main clause says who it's about
    const lead = /^(?:As|When|While|After|Before|Since|Although|Though|Because|During|In|At|Due to|Despite|Eventually|However|Later|Here|There)\b[^,;:]*, /.exec(t.text);
    const text = lead ? t.text.slice(lead[0].length) : t.text;
    const first = /^(?:The )?⟦(\d+)⟧(?!'s\b|')/i.exec(text);
    const pronoun = /^(?:he|she|they|it)\b/i.exec(text)?.[0].toLowerCase() ?? (/^its (?:\w+ )?capital\b/i.test(text) ? "it" : "");
    let subject: Named | null = null;
    if (first) subject = t.names[+first[1]].notes.includes(n.path) ? self : t.names[+first[1]];
    else if (/^(?:he|she|they|it|his|her|their|its)\b/i.test(text)) {
      // someone else was named since the heading: "He" is still the note itself if the sentence before was about it
      // and named nobody else, or began with the same "He"
      const mine = !(lead && other(t, lead[0])) && (!seen || (!!before?.mine && (!before.other || before.as === pronoun)));
      if (pronoun && mine && (!/^(?:he|she)$/.test(pronoun) || kind === "character") && (pronoun !== "it" || kind !== "character")) subject = self;
    } else if (/^(?:The )?[^\s⟦]+(?: [^\s⟦]+)?/.exec(text)?.[0].replace(/^The /, "").split(/[\s,]+/).some((w) => own.has(w.replace(/'s$/, "")))) subject = /^(?:The )?\S+'s\b/.test(text) ? null : self;
    else if (!lead && (NO_SUBJECT.test(text) || cues.some((c) => text.toLowerCase().startsWith(c + " ")) || (kind === "faction" && /^The (?:organi[sz]ation|guild|house|group|order|company|sect|society|faction|council)\b/i.test(text)))) subject = self;
    seen ||= other(t, t.text);
    before = { mine: subject === self, other: other(t, text), as: pronoun };
    return subject;
  });

  /** Does this text name another note of the same kind? */
  function other(t: Tokens, text: string): boolean { return [...text.matchAll(/⟦(\d+)⟧/g)].flatMap((m) => t.names[+m[1]].notes).some((p) => p !== n.path && !!vault.get(p) && alike(vault.get(p)!)); }
  /** Characters, factions and places each count as one kind; of anything else, only notes of the same type do. */
  function alike(o: NoteRecord): boolean { return kind ? kindOf(vault, o) === kind : vault.schemas.isA(o.type, n.type) || vault.schemas.isA(n.type, o.type); }
}

/** Do these two link targets name the same note? */
export const sameNote = (vault: Vault, target: string, path: VaultPath): boolean => (vault.resolve(target) ?? "") === path || (!vault.resolve(target) && linkKey(target) === linkKey(path));
