/** What to work on next: gaps from the other lists, asked as questions (WORKBENCH.md §5.5). */
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { coverage } from "./coverage.ts";
import { expectedOf, type ExpectedField } from "./expected.ts";
import { inWorkbench, notNeededOf, shortTitle } from "./settings.ts";
import { linkCounts, unfinishedNotes } from "./unfinished.ts";
import { wantedNotes, type Wanted } from "./wanted.ts";

export type GapKind = "field" | "wanted" | "thin" | "coverage" | "history";
/** Something the world is missing. Its question is only worded once it's picked. */
export interface Gap {
  id: string;
  kind: GapKind;
  /** The note it's about; none for a note that doesn't exist yet. */
  about?: VaultPath;
  /** How many notes link to that note, or to the missing one. */
  links: number;
  field?: ExpectedField;
  wanted?: Wanted;
  words?: number;
  /** Coverage: the type its nation has no notes of. */
  type?: string;
  /** History: the years nothing is dated between. */
  years?: [number, number];
}

/** A note fewer than this many others link to can wait, however short it is. */
const THIN_LINKS = 2;

/** What `not-needed` calls an empty cell of the coverage grid: this nation is meant to have no such notes. */
export const cellKey = (type: string): string => `${type} notes`;
export const HISTORY_KEY = "history";
/** Is this nation meant to have no notes of this type? */
export function meantEmpty(n: NoteRecord, type: string): boolean {
  const s = notNeededOf(n);
  return s.has("all") || s.has(cellKey(type).toLowerCase());
}

/** Everything that could be asked. The scope applies to the notes asked about, and to those that mention a missing one. */
export function gaps(vault: Vault, scope?: (n: NoteRecord) => boolean): Gap[] {
  const out: Gap[] = [], count = linkCounts(vault), known = new Map<VaultPath, number>();
  const links = (p: VaultPath) => { let k = known.get(p); if (k === undefined) known.set(p, (k = count(p))); return k; };
  for (const n of vault.notes.values()) {
    if (!inWorkbench(vault, n) || (scope && !scope(n))) continue;
    for (const field of expectedOf(vault, n).missing) out.push({ id: `field:${n.path}:${field.key}`, kind: "field", about: n.path, links: links(n.path), field });
  }
  for (const w of wantedNotes(vault, { scope })) if (!w.date) out.push({ id: `wanted:${w.key}`, kind: "wanted", links: w.notes, wanted: w });
  for (const u of unfinishedNotes(vault, { scope })) {
    if (u.links >= THIN_LINKS && u.reasons.some((r) => r.key === "words")) out.push({ id: `thin:${u.note.path}`, kind: "thin", about: u.note.path, links: u.links, words: u.words });
  }
  const grid = coverage(vault);
  const asked = grid.columns.filter((c) => !scope || scope(c));
  for (const row of grid.rows) {
    // a kind of note no nation has isn't missing from one of them
    if (![...row.cells.keys()].some(Boolean)) continue;
    for (const c of asked) if (!row.cells.has(c.path) && !meantEmpty(c, row.key)) out.push({ id: `coverage:${c.path}:${row.key}`, kind: "coverage", about: c.path, links: links(c.path), type: row.key });
  }
  const least = vault.calendars.duration(vault.workbench.historyGap) ?? 0, cal = vault.calendars.default;
  if (least > 0) for (const c of asked) {
    const skip = notNeededOf(c);
    if (skip.has("all") || skip.has(HISTORY_KEY)) continue;
    // the longest time without anything dated, between two dated notes
    let until: number | undefined, best: [number, number] | undefined;
    for (const { note } of grid.history.flatMap((r) => r.cells.get(c.path)?.notes ?? [])) {
      const t = vault.time.noteTime(note), from = t.start!.from;
      if (until !== undefined && from - until >= least && (!best || from - until > best[1] - best[0])) best = [until, from];
      until = Math.max(until ?? -Infinity, t.start!.to, t.end?.to ?? -Infinity);
    }
    if (best) out.push({ id: `history:${c.path}`, kind: "history", about: c.path, links: links(c.path), years: [cal.fromWorld(best[0]).year, cal.fromWorld(best[1]).year] });
  }
  return out;
}

// ---------------------------------------------------------------- choosing

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822519); return (h ^ (h >>> 13)) >>> 0; };
/** How far the day can lift a gap: enough to pass one about a note with up to four times the links. */
const LUCK = 2;

/** At most this many of each five share a kind, or a note. */
const EACH = 2;
export const ASK = 5;

/**
 * The questions to show. Those already shown that are still open keep their place; the rest of `count`
 * is filled by links and the luck of the day, one of each kind first. The same day gives the same answer.
 */
export function pickGaps(all: Gap[], opts: { day: string; count?: number; shown?: string[]; skip?: ReadonlySet<string> }): Gap[] {
  const { day, count = ASK, shown = [], skip } = opts;
  const byId = new Map(all.map((g) => [g.id, g]));
  const slots: (Gap | undefined)[] = Array.from({ length: count }, (_, i) => (shown[i] && !skip?.has(shown[i]) ? byId.get(shown[i]) : undefined));
  if (!slots.includes(undefined)) return slots as Gap[];
  const used = new Set(slots.map((g) => g?.id));
  const rest = all.filter((g) => !used.has(g.id) && !skip?.has(g.id)).map((g) => ({ g, w: Math.log2(g.links + 1) + LUCK * hash(day + g.id) / 2 ** 32 })).sort((a, b) => b.w - a.w || (a.g.id < b.g.id ? -1 : 1));
  const taken = new Set<string>();
  const subject = (g: Gap) => g.about ?? g.id;
  for (let i = 0; i < count; i++) {
    if (slots[i]) continue;
    const five = slots.slice(i - (i % ASK), i - (i % ASK) + ASK).filter((g): g is Gap => !!g);
    const kinds = (g: Gap, most: number) => five.filter((x) => x.kind === g.kind).length < most, notes = (g: Gap) => five.filter((x) => subject(x) === subject(g)).length < EACH;
    const free = (ok: (g: Gap) => boolean) => rest.find((r) => !taken.has(r.g.id) && ok(r.g))?.g;
    // a world with only one kind of gap still gets its questions
    const g = free((x) => kinds(x, 1) && notes(x)) ?? free((x) => kinds(x, EACH) && notes(x)) ?? free(notes) ?? free(() => true);
    if (!g) break;
    taken.add(g.id);
    slots[i] = g;
  }
  return slots.filter((g): g is Gap => !!g);
}

// ---------------------------------------------------------------- wording

/** What to call a note in a sentence: its display name, else the longest alias its title starts with, else its title without "Overview". */
export function spokenName(vault: Vault, n: NoteRecord): string {
  const d = n.data["fc-display-name"];
  if (typeof d === "string" && d.trim()) return d.trim();
  const t = n.title.toLowerCase();
  const alias = n.aliases.filter((a) => a.trim() && a.length < n.title.length && t.startsWith(a.toLowerCase()) && !/[\p{L}\p{N}]/u.test(n.title[a.length])).sort((a, b) => b.length - a.length)[0];
  return shortTitle(vault, alias ?? n.title);
}

/** Names that take "the": "the Turochan Kingdom", "the Plane of Dreams". */
const THE = /(?:^|\s|-)(?:kingdom|empire|dominion|hegemony|emirate|sovereignty|republic|union|league|federation|confederacy|confederation|alliance|duchy|principality|caliphate|sultanate|khanate|city-state|isles|islands|mountains|sea|ocean|desert|forest|river|plane|realm|order|guild|council|company|brotherhood|sisterhood|academy)(?= of |$)/i;
/** The name as it goes in the middle of a sentence. An event's "1186 APC - " is left off. */
function inSentence(name: string): string {
  const s = name.replace(/^\d{1,5}\s*\p{Lu}{1,4}\s*[-–—]\s*(?=\S)/u, "");
  if (/^the\s/i.test(s)) return "the" + s.slice(3);
  return /\s/.test(s) && THE.test(s.split(/ of /i).length > 1 ? s.split(/ of /i)[0] : s) ? "the " + s : s;
}

/** `do`, `are` and `have` follow it when a name reads as a plural: "Humans", "Thessan Isles". */
function isPlural(vault: Vault, n: NoteRecord, name: string): boolean {
  return ["species", "culture", "place", "faction"].some((t) => vault.schemas.isA(n.type, t)) && /[^suia'’]s$/i.test(name);
}

const PARTICIPLE = /^(\S+(?:ed|en)|part|named|led|built) (by|in|to|for|of|on|from|at|with)$/;
const VERB = /^(\S+?)s (for|at|in|on|to|with)$/;

function askField(vault: Vault, n: NoteRecord, names: string[], x: string): string {
  const own = vault.schemas.resolve(n.type)?.expected?.ask;
  for (const k of names) if (own?.[k]) return own[k].replace(/\{(?:title|name)\}/g, () => x);
  const many = isPlural(vault, n, x), is = many ? "are" : "is", does = many ? "do" : "does";
  const type = (vault.schemas.resolve(n.type)?.name ?? n.type).toLowerCase();
  const k = names[0], f = vault.schemas.field(n.type, k), rel = f?.relation?.trim().toLowerCase();
  if (k === "fc-date" || k === "fc-start" || k === "founded") {
    const verb = k === "founded" ? "founded" : vault.schemas.resolve(n.type)?.dates?.start?.replace(/\s*\(.*\)$/, "").trim().toLowerCase();
    if (verb === "began") return `When did ${x} begin?`;
    if (verb === "ascended") return `When did ${x} ascend?`;
    return verb && /(?:ed|rn|lt)$/.test(verb) ? `When ${many ? "were" : "was"} ${x} ${verb}?` : `When ${does} ${x} date from?`;
  }
  switch (k) {
    case "ruler": return `Who rules ${x}?`;
    case "leader": case "leaders": return `Who leads ${x}?`;
    case "capital": return `What is the capital of ${x}?`;
    case "home": return `Where ${does} ${x} live?`;
    case "species": return `What species ${is} ${x}?`;
    case "description": return `How would you describe ${x} in a sentence?`;
    case "image": return `What ${does} ${x} look like?`;
    case "coords": case "shape": return `Where on the map ${is} ${x}?`;
    case "population": return `How many people live in ${x}?`;
    case "size": return `How big ${is} ${x}?`;
    case "government": return `How ${is} ${x} governed?`;
    case "languages": return `Which languages are spoken in ${x}?`;
    case "religions": return `Which religions are followed in ${x}?`;
    case "races": return `Who lives in ${x}?`;
    case "imports": case "exports": return `What ${does} ${x} ${k.slice(0, -1)}?`;
    case "participants": return `Who was involved in ${x}?`;
    case "properties": return `Which properties ${does} ${x} have?`;
    case "rarity": return `How rare ${is} ${x}?`;
    case "kind": return `What kind of ${type} ${is} ${x}?`;
    case "creature_type": return `What type of creature ${is} ${x}?`;
    case "dtitle": return `What title ${does} ${x} have?`;
    case "seat": return `Where ${is} ${x} seated?`;
  }
  if (rel) {
    const target = f!.target?.length === 1 ? (vault.schemas.resolve(f!.target[0])?.name ?? f!.target[0]).toLowerCase() : null;
    if (rel === "in" || rel === "at") return `Where did ${x} happen?`;
    if (rel === "from") return `Where ${is} ${x} from?`;
    if (rel === "located in") return `Which ${target ?? "region"} ${is} ${x} in?`;
    if (rel === "member of" || rel === "belongs to") return `Which ${target ?? "group"} ${does} ${x} belong to?`;
    if (/^(based|spoken|found|kept|made|buried) (in|on|at)$/.test(rel)) return `Where ${is} ${x} ${rel.split(" ")[0]}?`;
    if (/^(lives|grows|dwells|lies) (in|on)$/.test(rel)) return `Where ${does} ${x} ${rel === "lies in" || rel === "lies on" ? "lie" : rel.split(" ")[0].slice(0, -1)}?`;
    if (PARTICIPLE.test(rel)) return `${rel.endsWith(" by") ? "Who" : "What"} ${is} ${x} ${rel}?`;
    const v = VERB.exec(rel);
    if (v) return `What ${does} ${x} ${v[1]} ${v[2]}?`;
  }
  return `What ${/[^s]s$/.test(k) ? "are" : "is"} the ${k.replace(/[_-]+/g, " ")} of ${x}?`;
}

const plural = (s: string) => (/(?:s|x|ch|sh)$/.test(s) ? s + "es" : /[^aeiou]y$/.test(s) ? s.slice(0, -1) + "ies" : s + "s");

function askCell(vault: Vault, type: string, x: string): string {
  switch (type) {
    case "character": return `Who matters in ${x}?`;
    case "faction": return `Which factions matter in ${x}?`;
    case "city": return `Which cities are there in ${x}?`;
    case "event": return `What has happened in ${x}?`;
    case "language": return `Which languages are spoken in ${x}?`;
    case "lore": return `Which stories are told in ${x}?`;
  }
  return `Which ${plural((vault.schemas.resolve(type)?.name ?? type).toLowerCase())} are there in ${x}?`;
}

/** The question for a gap. `type` is what a missing note probably is, when that's known. */
export function askGap(vault: Vault, g: Gap, type?: string): string {
  const s = ask(vault, g, type);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function ask(vault: Vault, g: Gap, type?: string): string {
  const n = g.about ? vault.get(g.about) : undefined, x = inSentence(n ? spokenName(vault, n) : g.wanted?.name ?? "");
  const mention = (k: number) => (k === 1 ? "One note mentions" : `${k} notes mention`);
  switch (g.kind) {
    case "field": return askField(vault, n!, g.field!.names, x);
    case "wanted": {
      const w = g.wanted!, near = w.near ? vault.get(w.near) : undefined;
      if (near) {
        const other = inSentence(spokenName(vault, near));
        return other.toLowerCase() === x.toLowerCase() ? `${x} has a note under a longer name. Should the links lead there?` : `Is ${x} the same as ${other}? ${mention(w.notes)} it.`;
      }
      const person = !!type && vault.schemas.isA(type, "character"), event = !!type && vault.schemas.isA(type, "event");
      return `${person ? "Who" : "What"} ${event ? "was" : "is"} ${x}? ${mention(w.notes)} ${person ? "them" : "it"}.`;
    }
    case "thin": {
      const a = vault.schemas.isA(n!.type, "event") ? "What happened?" : vault.schemas.isA(n!.type, "character") ? "What are they like?" : isPlural(vault, n!, x) ? "What are they like?" : "What is it like?";
      return `${g.links} notes link to ${x}, ${vault.schemas.isA(n!.type, "character") ? "whose note" : "which"} has ${g.words === 0 ? "no text yet" : `${g.words} word${g.words === 1 ? "" : "s"}`}. ${a}`;
    }
    case "coverage": return askCell(vault, g.type!, x);
    case "history": return `What happened in ${x} between ${g.years![0]} and ${g.years![1]}?`;
  }
}
