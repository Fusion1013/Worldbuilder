/** When things began and ended: joining, leaving and replacing, and founding, birth and death (PROSE-TO-STRUCTURE.md §2.3, §5.4). */
import type { DateValue } from "../time.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { Found, Marked } from "./dates.ts";
import { meant, partNote, type NameIndex, type Named, type Tokens } from "./names.ts";
import type { Sentence } from "./sentences.ts";
import { isDenied, isHedged } from "./when.ts";

/** Where a date comes from: an event's date, a sentence, another date and a stated length, a successor, or someone's death. */
export type How = "event" | "text" | "length" | "replaced" | "death";
export interface DateAt { date: DateValue; how: How }
export interface Length { years: number; exact: boolean; atLeast: boolean }

/** Someone joined, left or took over: one end of a membership. */
export interface Change { rule: "member" | "leads"; person: NoteRecord; of: NoteRecord; part?: string; begin?: DateAt; end?: DateAt; plain: boolean; hedged: boolean; cue: string }
/** When something began or ended. */
export interface DateFact { owner: NoteRecord; field: "fc-date" | "fc-end"; date: DateValue; about: boolean; hedged: boolean; plain: boolean; cue: string }

const BEGIN = "joins|joined|is appointed to|was appointed to|is elected to|was elected to|is admitted to|was admitted to|becomes a member of|became a member of";
const END = "leaves|left|is expelled from|was expelled from|is removed from|was removed from|is exiled from|was exiled from|retires from|retired from|resigns from|resigned from|steps down from|stepped down from";
const ROLE = "(?:the )?(?:new |next |first )?(?:leader|head|ruler|chief|king|queen|emperor|empress)";
const IN = "(?:in|on|around|about|circa|somewhere around|since)";
const JOIN = new RegExp(`\\b(?:(${BEGIN})|(${END})|((?:becomes|became|is crowned|was crowned|is named|was named) ${ROLE} of)) (?:the )?⟦(\\d+)⟧`, "giu");
const REPLACE = new RegExp(`^(?:The )?⟦(\\d+)⟧ (?:replaces|replaced|succeeds|succeeded|takes over from|took over from) (?:the )?⟦(\\d+)⟧ (on|in|at|as ${ROLE} of) (?:the )?⟦(\\d+)⟧`, "iu");
const THEN = new RegExp(`^[^.;⟦⟨]{0,40}?\\b${IN} ⟨(\\d+)⟩`, "iu");
const DIED = /\bafter (?:passing away|dying|(?:his|her|their) death)\b/i;

const STARTED = "founded|formed|established|built|created|constructed", ENDED = "disbanded|dissolved|destroyed|abolished|razed";
const WHO = "(?:(?:The )?⟦\\d+⟧|It|He|She|They|The (?:town|city|village|nation|kingdom|empire|country|dominion|organi[sz]ation|guild|house|order|company|sect|society|faction|council|academy|institute|school)|(?:The )?\\p{Lu}[\\p{L}'-]*(?: \\p{Lu}[\\p{L}'-]*){0,3})";
const PASSIVE = new RegExp(`^${WHO}(?:,[^,]{1,60},)?(?: itself)?(?: (?:is|are|was) (?:\\w+ )?an? [^.;,]{0,60}?(?: that| which)| that)? (?:was|were|is|are) (?:(?:[a-z]+ly|first|itself) )*(?:(${STARTED})|(${ENDED})|(born)|killed)\\b`, "u");
const DEATH = new RegExp(`^${WHO} (?:(?:[a-z]+ly) )?(died|dies|passed away|passes away)\\b`, "u");
const ACTIVE = /(?<!\b(?:was|were|is|are|be|been) (?:\w+ly )?)\b(founds|founded|forms|formed|establishes|established|builds|built|creates|created|founding of) (?:the )?⟦(\d+)⟧/giu;
const DATE = new RegExp(`^([^.;:]{0,90}?)\\b${IN} ⟨(\\d+)⟩`, "iu");
const ABOUT = /\b(?:around|about|circa)\b/i;

/** The date an event note gives its sentences: its description, and the text up to the second heading. */
export function eventDate(vault: Vault, n: NoteRecord, s: Sentence): DateValue | undefined {
  return vault.schemas.isA(n.type, "event") && (s.property || s.part <= 2) ? vault.time.noteTime(n).start : undefined;
}




/** Everything one sentence says about beginnings and ends. `who` is whose sentence it is. */
export function changesIn(vault: Vault, index: NameIndex, n: NoteRecord, s: Sentence, t: Tokens, m: Marked, who: Named | null): { changes: Change[]; dates: DateFact[] } {
  const changes: Change[] = [], dates: DateFact[] = [];
  const at = eventDate(vault, n, s), hedged = isHedged(m.text);
  const people = ["character"], groups = ["faction"], led = ["faction", "place"];
  const target = (x: Named, types: string[]): { of?: NoteRecord; part?: string } => {
    const own = partNote(vault, index, x, types);
    return own ? { of: own } : { of: meant(vault, x, types), ...(x.part ? { part: x.part } : {}) };
  };
  const when = (rest: string): DateAt | undefined => {
    const d = THEN.exec(rest);
    return d ? { date: m.dates[+d[1]].date, how: "text" } : at ? { date: at, how: "event" } : undefined;
  };

  const r = REPLACE.exec(m.text);
  if (r) {
    const a = t.names[+r[1]], b = t.names[+r[2]], x = t.names[+r[4]], lead = /^as/i.test(r[3]);
    const pa = meant(vault, a, people), pb = meant(vault, b, people), { of, part } = target(x, lead ? led : groups), d = when(m.text.slice(r[0].length));
    if (of && d && !(lead && part)) {
      const base = { rule: lead ? "leads" as const : "member" as const, of, ...(part ? { part } : {}), hedged, cue: r[0].match(/(?:replace|succeed|t(?:ake|ook))\S*(?: over from)?/i)![0] };
      if (pa) changes.push({ ...base, person: pa, begin: d, plain: a.plain || x.plain });
      // someone may have left before there was a successor, so this only says "by then"
      if (pb) changes.push({ ...base, person: pb, end: { ...d, how: "replaced" }, plain: b.plain || x.plain });
    }
  } else if (who && !who.part) {
    const person = meant(vault, who, people);
    if (person) for (const c of m.text.matchAll(JOIN)) {
      const before = m.text.slice(0, c.index!);
      if (isDenied(m.text, c.index!) || [...before.matchAll(/⟦(\d+)⟧/g)].some((x) => t.names[+x[1]].notes.some((p) => p !== person.path && people.some((k) => vault.schemas.isA(vault.get(p)?.type ?? "", k))))) continue;
      const x = t.names[+c[4]], lead = !!c[3], { of, part } = target(x, lead ? led : groups), rest = m.text.slice(c.index! + c[0].length), d = when(rest);
      if (!of || !d || (lead && part)) continue;
      changes.push({ rule: lead ? "leads" : "member", person, of, ...(part ? { part } : {}), ...(c[2] ? { end: d } : { begin: d }), plain: x.plain || who.plain, hedged, cue: c[1] ?? c[2] ?? c[3] });
      if (c[2] && DIED.test(rest)) dates.push({ owner: person, field: "fc-end", date: d.date, about: false, hedged, plain: who.plain, cue: DIED.exec(rest)![0] });
    }
  }

  const things = ["faction", "place"];
  const dated = (rest: string): { found?: DateValue; about: boolean } => {
    const d = DATE.exec(rest);
    return d ? { found: (m.dates[+d[2]] as Found).date, about: ABOUT.test(d[0].slice(d[1].length)) } : { found: at, about: false };
  };
  const lead = /^(?:As|When|While|After|Before|Since|Although|Though|During|Due to|Despite)\b[^,;:]*, /.exec(m.text)?.[0] ?? "", main = m.text.slice(lead.length);
  const p = PASSIVE.exec(main) ?? DEATH.exec(main);
  if (p && !isDenied(main, p[0].length)) {
    const dies = /(?:killed|died|dies|passed away|passes away)$/.test(p[0]), born = p[3] === "born";
    const generic = /^The ([a-z]+)/.exec(main)?.[1];
    // "The city was founded" in the city's own note
    const state = /^(?:nation|kingdom|empire|country|dominion)$/, home = /^(?:town|city|village)$/;
    const self = generic && things.some((k) => vault.schemas.isA(n.type, k)) && (state.test(generic) ? vault.schemas.isA(n.type, "region") : home.test(generic) ? vault.schemas.isA(n.type, "place") && !vault.schemas.isA(n.type, "region") : vault.schemas.isA(n.type, "faction"));
    const x: Named | null = generic ? (self ? { notes: [n.path], plain: false, text: n.title } : null) : who;
    const owner = x && !x.part ? meant(vault, x, born || dies ? people : things) : undefined, d = dated(main.slice(p[0].length));
    if (owner && d.found) dates.push({ owner, field: dies || p[2] ? "fc-end" : "fc-date", date: d.found, about: d.about, hedged, plain: x!.plain, cue: born ? "born" : p[0].split(" ").slice(/away$/.test(p[0]) ? -2 : -1).join(" ") });
  }
  for (const c of m.text.matchAll(ACTIVE)) {
    const x = t.names[+c[2]], owner = x.part ? undefined : meant(vault, x, things), d = dated(m.text.slice(c.index! + c[0].length));
    if (owner && d.found && !isDenied(m.text, c.index!)) dates.push({ owner, field: "fc-date", date: d.found, about: d.about, hedged, plain: x.plain, cue: c[1] });
  }
  return { changes, dates };
}

/** The dates that follow a membership: "for 20 years, joining in 1239 and leaving in 1259". */
export function periodAfter(m: Marked, from: number, cue: string): { begin?: DateAt; end?: DateAt; length?: Length } {
  const after = m.text.slice(from).split(/⟦|;/)[0];
  const get = (x: RegExpExecArray | null): DateAt | undefined => (x ? { date: m.dates[+x[1]].date, how: "text" } : undefined);
  const begin = (/^(?:joined|joins)$/i.test(cue) ? get(THEN.exec(after)) : undefined) ?? get(/\b(?:since|from|(?:joining|starting|beginning)(?: it)? in) ⟨(\d+)⟩/i.exec(after));
  const end = get(/\b(?:until|(?:leaving|resigning|retiring|ending|dying)(?: it)? in|from ⟨\d+⟩ to) ⟨(\d+)⟩/i.exec(after));
  const l = /^[^.,]{0,30}? for (?:(over|more than|at least|nearly|almost|about|around|some|roughly|approximately) )?(\d{1,3}) years\b/i.exec(after);
  return { ...(begin ? { begin } : {}), ...(end ? { end } : {}), ...(l ? { length: { years: +l[2], exact: !l[1], atLeast: /^(?:over|more than|at least)$/i.test(l[1] ?? "") } } : {}) };
}
