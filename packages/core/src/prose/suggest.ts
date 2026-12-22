/** Facts that sentences state and properties don't (PROSE-TO-STRUCTURE.md §4.1, §5). Computed, never stored. */
import { isMap, parseDocument } from "yaml";
import { splitLink } from "../links.ts";
import { linkTarget } from "../linking.ts";
import type { Mutation } from "../mutations.ts";
import { relationPlan } from "../relations/relate.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { fillKey, isFilled } from "../workbench/expected.ts";
import { inWorkbench, notNeededOf } from "../workbench/settings.ts";
import { linkCounts } from "../workbench/unfinished.ts";
import { changesIn, periodAfter, type Change, type DateAt, type DateFact, type Length } from "./changes.ts";
import { mark, overlap, yearOf } from "./dates.ts";
import { meant, nameIndex, partNote, sameNote, subjectsOf, tokensOf, type NameIndex } from "./names.ts";
import { cuePattern, fieldsFor, RULES, rulesOf, type Rule } from "./rules.ts";
import { sentencesOf, type Sentence } from "./sentences.ts";
import { editProse, sentenceHash, type Rejection } from "./settings.ts";
import { isAside, isDenied, isHedged, isPartial, whenOf, type When } from "./when.ts";

/** Why a suggestion needs a closer look. */
export type Notice =
  | "past"      // no longer true
  | "unknown"   // the text doesn't say whether it still is
  | "hedged"    // "it is thought"
  | "part"      // about a part of the note linked to
  | "plain"     // a name that isn't a link
  | "several"   // the text names more than the field can hold
  | "worked"    // a year that was worked out, not read
  | "dates"     // the text gives more than one year
  | "secret";   // read from GM-only text, and players would see it

export interface FactSource { note: VaultPath; property?: string; line?: number; text: string; plain: string; hash: string; cue: string; rule: string; secret: boolean }

export interface Suggestion {
  /** The same after a restart. */
  id: string;
  /** The note that would change. */
  note: VaultPath;
  /** The property to write; "" when the type has none for this. */
  field: string;
  /** Every property that could hold it, or the one to add when there is none. */
  fields: string[];
  value: VaultPath;
  /** The notes to add to a list in one go: who took part in an event. `value` is "" then. */
  values?: VaultPath[];
  /** The date to write, for fc-date and fc-end. `value` is "" then. */
  date?: DateAt;
  /** When it began and ended, as far as the text and the events say. */
  since?: DateAt;
  until?: DateAt;
  /** The heading linked to, when the text means a part of the value that has no note of its own. */
  part?: string;
  kind?: string;
  when: When;
  /** `undated`: the property says so already, without the years that are known now. */
  state: "new" | "adds" | "differs" | "undated" | "no-field";
  /** What the property says now, when that is something else. */
  current?: string;
  /** For `no-field`: the property to add, and the type to add it to. */
  add?: NewField;
  sources: FactSource[];
  notices: Notice[];
}

/** A property that a type doesn't have yet. */
export interface NewField { type: string; name: string; many: boolean; target: string[]; relation?: string; kind?: string; inverse?: boolean; /** Names and labels the fact is matched to. */ names: string[]; labels: string[] }

/** Two things in the world that can't both be right. Listed to look at; nothing is written. */
export interface Difference { id: string; note: VaultPath; message: string; source: FactSource; /** The note it disagrees with. */ other?: VaultPath }

/** Rules besides RULES, by the id they are switched off with. */
const EXTRA: Record<string, string> = { changes: "Joining and leaving", dates: "Founding, birth and death", participants: "Who took part in events" };
export const ruleName = (id: string): string => EXTRA[id] ?? RULES.find((r) => r.id === id)?.name ?? `“${id}”`;

interface Read { hits: Hit[]; dates: (DateFact & { s: Sentence })[]; people: { path: VaultPath; s: Sentence }[]; years: { s: Sentence; to: VaultPath; shown: string; date: DateAt["date"] }[] }
interface Hit { rule: string; src: string; begin?: DateAt; end?: DateAt; length?: Length; owner: VaultPath; value: VaultPath; when: When; hedged: boolean; plain: boolean; part?: string; s: Sentence; cue: string }

/** Notes whose sentences state dated things: read for their events, not as facts about now. */
const DATED = ["event", "session", "relationship"];

const cache = new WeakMap<NameIndex, { schemas: unknown; workbench: unknown; calendars: unknown; rules: unknown; hits: WeakMap<NoteRecord, Read> }>();

function hitsOf(vault: Vault, index: NameIndex, n: NoteRecord): Read {
  let c = cache.get(index);
  const rules = rulesOf(vault);
  if (!c || c.schemas !== vault.schemas || c.workbench !== vault.workbench || c.calendars !== vault.calendars || c.rules !== rules) cache.set(index, (c = { schemas: vault.schemas, workbench: vault.workbench, calendars: vault.calendars, rules, hits: new WeakMap() }));
  let h = c.hits.get(n);
  if (!h) c.hits.set(n, (h = readHits(vault, index, n)));
  return h;
}

function readHits(vault: Vault, index: NameIndex, n: NoteRecord): Read {
  const list = sentencesOf(vault, n).map((s) => ({ s, t: tokensOf(vault, index, s) }));
  const subjects = subjectsOf(vault, n, list, rulesOf(vault).slice(RULES.length).flatMap((r) => (r.writes.on === "subject" && r.subject.some((k) => k === "*" || vault.schemas.isA(n.type, k)) ? r.cues.map((c) => c.toLowerCase()) : [])));
  const out: Read = { hits: [], dates: [], people: [], years: [] };
  const event = vault.schemas.isA(n.type, "event"), war = ["war", "battle", "treaty"].some((t) => vault.schemas.isA(n.type, t));
  list.forEach(({ s, t }, i) => {
    const who = subjects[i], m = mark(vault, t);
    const { changes, dates } = changesIn(vault, index, n, s, t, m, who);
    for (const c of changes) out.hits.push(hitOf(c, s));
    for (const d of dates) out.dates.push({ ...d, s });
    for (const x of t.names) {
      if (x.plain || x.notes.length !== 1) continue;
      const to = vault.get(x.notes[0])!;
      if (event && !x.part && (vault.schemas.isA(to.type, "character") || vault.schemas.isA(to.type, "faction") || (war && vault.schemas.isA(to.type, "nation")))) out.people.push({ path: to.path, s });
      // "[[1370 APC - …|1270 APC]]"
      if (to.path !== n.path && vault.schemas.isA(to.type, "event")) { const y = mark(vault, { text: "⟦0⟧", names: [x] }).dates; if (y.length === 1) out.years.push({ s, to: to.path, shown: y[0].text, date: y[0].date }); }
    }
    // an event tells what changed, not what is so now
    if (!who || DATED.some((k) => vault.schemas.isA(n.type, k))) return;
    for (const r of rulesOf(vault)) {
      const subject = meant(vault, who, r.subject);
      if (!subject || (who.part && who.notes[0] !== n.path)) continue;
      if (r.opens && !r.opens.some((o) => [m.text, m.text.replace(IS, "")].some((x) => x.toLowerCase().startsWith(o + " ")))) continue;
      for (const x of m.text.matchAll(cuePattern(r))) {
        const at = x.index!, cue = x[1], name = t.names[+x[3]], before = m.text.slice(0, at);
        if (r.opens && /[,;:.]/.test(before)) continue;   // "A dwarf from X", not "A trader, with goods from X"
        if (isDenied(m.text, at) || isPartial(m.text, at) || isAside(m.text, at, cue)) continue;
        // another name of the subject's kind in between: it may be that one's fact
        const between = [...before.matchAll(/⟦(\d+)⟧/g)].map((y) => t.names[+y[1]]).some((y) => y.notes.some((p) => p !== subject.path && r.subject.some((k) => vault.get(p) && vault.schemas.isA(vault.get(p)!.type, k)) && !(r.subject.includes("place") && vault.schemas.isA(vault.get(p)!.type, "place") && vault.schemas.isA(subject.type, "faction"))));
        if (between) continue;
        const own = partNote(vault, index, name, r.object);
        const other = own ?? meant(vault, name, r.object);
        if (!other || other.path === subject.path) continue;
        const place = vault.schemas.isA(other.type, "place");
        // the head of a part isn't the head of the whole
        if (!own && name.part && r.id === "leads") continue;
        const [owner, value] = r.writes.on === "subject" ? [subject, other] : [other, subject];
        const when = r.lasting ? "now" : whenOf(m.text, at, cue);
        const period = r.id === "member" || r.id === "leads" ? periodAfter(m, at + x[0].length, cue) : {};
        if (when === "now") delete period.length;   // "has served for 30 years" counts back from an unknown day
        out.hits.push({ rule: r.id, src: r.id, owner: owner.path, value: value.path, when: period.end ? "past" : when, ...period, hedged: isHedged(m.text), plain: name.plain || who.plain, ...(!own && name.part && !place ? { part: name.part } : {}), s, cue });
        // "attuned to Tenebris and Luminaria", when the property holds several
        if (r.writes.on !== "subject" || when === "past" || fieldsFor(vault, r, subject, other)[0]?.type !== "links") continue;
        for (const y of (MORE.exec(m.text.slice(at + x[0].length))?.[0] ?? "").matchAll(/⟦(\d+)⟧/g)) {
          const also = t.names[+y[1]], too = also.part ? undefined : meant(vault, also, r.object);
          if (too && too.path !== subject.path) out.hits.push({ rule: r.id, src: r.id, owner: owner.path, value: too.path, when, hedged: isHedged(m.text), plain: also.plain || who.plain, s, cue });
        }
      }
    }
  });
  return out;
}

/** "Gull is a city in …" says the same as "A city in …". */
const IS = /^(?:(?:the )?⟦\d+⟧|it|he|she|they) (?:is|are|was|were) /i;

/** The rest of a list of names. A verb after it starts another statement. */
const MORE = /^(?:, (?:the )?⟦\d+⟧)*,? and (?:the )?⟦\d+⟧(?! (?:is|are|was|were|has|have|had)\b)/i;

const hitOf = (c: Change, s: Sentence): Hit => {
  const [owner, value] = c.rule === "member" ? [c.person, c.of] : [c.of, c.person];
  return { rule: c.rule, src: "changes", owner: owner.path, value: value.path, when: c.end ? "past" : "unknown", ...(c.begin ? { begin: c.begin } : {}), ...(c.end ? { end: c.end } : {}), hedged: c.hedged, plain: c.plain, ...(c.part ? { part: c.part } : {}), s, cue: c.cue };
};

const links = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).flatMap((x) => (typeof x === "string" ? [...x.matchAll(/\[\[([^\]\n]+)\]\]/g)].map((m) => splitLink(m[1]).target) : []));
const baseOf = (k: string) => k.split("@")[0];
const plainText = (v: unknown): string => (Array.isArray(v) ? v : [v]).map((x) => String(x ?? "").replace(/\[\[([^\]\n]+)\]\]/g, (_, i: string) => { const l = splitLink(i); return l.display ?? l.target.split("/").pop()!; })).join(", ");

export interface SuggestOptions {
  /** Only facts about these notes. */
  scope?: (n: NoteRecord) => boolean;
  /** The ones turned down, instead of the open ones. */
  rejected?: boolean;
}

interface Group { id: string; hits: Hit[]; rule: Rule; fields: string[]; owner: NoteRecord; value: NoteRecord }
interface Found { list: (Suggestion & { said: boolean })[]; differences: (Difference & { said: boolean })[] }
const found = new WeakMap<Vault, { version: number; prose: unknown; found: Found }>();

export function suggestions(vault: Vault, opts: SuggestOptions = {}): Suggestion[] {
  return look(vault).list.filter((s) => s.said === !!opts.rejected && (!opts.scope || opts.scope(vault.get(s.note)!)));
}

/** Where the text, the events and the properties give different years. */
export function differences(vault: Vault, opts: SuggestOptions = {}): Difference[] {
  return look(vault).differences.filter((d) => d.said === !!opts.rejected && (!opts.scope || opts.scope(vault.get(d.note)!)));
}

function look(vault: Vault): Found {
  if (vault.player) return { list: [], differences: [] };
  const had = found.get(vault);
  if (had && had.version === vault.version && had.prose === vault.prose) return had.found;
  const f = find(vault);
  found.set(vault, { version: vault.version, prose: vault.prose, found: f });
  return f;
}

function find(vault: Vault): Found {
  const index = nameIndex(vault), rules = new Map(rulesOf(vault).map((r) => [r.id, r]));
  const off = new Set(vault.prose.off), present = vault.present();
  const groups = new Map<string, Group>(), dates = new Map<string, Read["dates"]>();
  const out: Found["list"] = [], differences: Found["differences"] = [];
  const show = (d: DateAt["date"]) => vault.calendars.format(d.from, d.precision);
  const source = (s: Sentence, cue: string, rule: string): FactSource => ({ note: s.note, property: s.property, line: s.line, text: s.text, plain: s.plain, hash: s.hash, cue, rule, secret: s.secret || vault.isSecret(vault.get(s.note)!) });
  const unique = (l: FactSource[]) => { const seen = new Set<string>(); return l.filter((s) => { const k = s.note + s.hash; if (seen.has(k)) return false; seen.add(k); return true; }); };
  const wasSaid = (note: VaultPath, fields: string[], value: (v: string) => boolean, hashes: string[]) => {
    const said = new Set(vault.prose.rejected.filter((r) => fields.includes(r.field) && value(r.value) && sameNote(vault, r.note, note)).flatMap((r) => r.said));
    return hashes.every((h) => said.has(h));
  };
  const differ = (src: FactSource, message: string, key: string, other?: VaultPath) => {
    const id = `${src.note}|year|${key}|${src.hash}`;
    if (!differences.some((d) => d.id === id)) differences.push({ id, note: src.note, message, source: src, ...(other && other !== src.note ? { other } : {}), said: wasSaid(src.note, ["year"], (v) => v === key, [src.hash]) });
  };
  const unwanted = (n: NoteRecord, fields: string[]) => { const skip = notNeededOf(n); return skip.has("all") || fields.some((f) => skip.has(f.toLowerCase())); };

  for (const n of vault.notes.values()) {
    if (!inWorkbench(vault, n) || vault.prose.leaveOut.some((t) => vault.schemas.isA(n.type, t))) continue;
    const read = hitsOf(vault, index, n);
    for (const h of read.hits) {
      if (off.has(h.src)) continue;
      const owner = vault.get(h.owner), value = vault.get(h.value);
      if (!owner || !value || !inWorkbench(vault, owner)) continue;
      const rule = rules.get(h.rule)!;
      const fields = fieldsFor(vault, rule, owner, value).map((f) => f.name);
      if (!fields.length) { if (!rule.writes.add) continue; fields.push(rule.writes.add); }
      const id = `${owner.path}|${[...fields].sort().join(",")}|${value.path}`;
      const g = groups.get(id);
      if (g) g.hits.push(h); else groups.set(id, { id, hits: [h], rule, fields, owner, value });
    }
    if (!off.has("dates")) {
      for (const x of read.dates) {
        const owner = vault.get(x.owner.path);   // read from another note, this one may have changed since
        if (!owner || !inWorkbench(vault, owner)) continue;
        const d = { ...x, owner }, k = `${owner.path}|${d.field}`, l = dates.get(k);
        if (l) l.push(d); else dates.set(k, [d]);
      }
      for (const y of read.years) {
        const e = vault.time.noteTime(vault.get(y.to)!);
        if (e.start && !overlap(y.date, { from: e.from, to: e.to })) differ(source(y.s, y.shown, "dates"), `The link says ${y.shown}, and the event is dated ${show(e.start)}.`, y.shown, y.to);
      }
      // an event's file is usually named after its year
      const t = vault.time.noteTime(n);
      if (t.history && t.start) {
        const name = n.path.split("/").pop()!.replace(/\.md$/, ""), y = mark(vault, { text: "⟦0⟧", names: [{ notes: [], plain: false, text: name }] }).dates;
        if (y.length === 1 && !overlap(y[0].date, { from: t.from, to: t.to })) differ({ note: n.path, property: "fc-date", text: name, plain: name, hash: sentenceHash(name), cue: y[0].text, rule: "dates", secret: vault.isSecret(n) }, `The file name says ${y[0].text}, and fc-date says ${show(t.start)}.`, y[0].text);
      }
    }
    const who = [...new Set(read.people.map((x) => x.path))];
    if (who.length && !off.has("participants") && vault.schemas.field(n.type, "participants")?.type === "links" && !unwanted(n, ["participants"])) {
      const has = links(n.data.participants), values = who.filter((p) => !has.some((t) => sameNote(vault, t, p)));
      const sources = unique(read.people.filter((x) => values.includes(x.path)).map((x) => source(x.s, "", "participants")));
      if (values.length) out.push({ id: `${n.path}|participants|*`, note: n.path, field: "participants", fields: ["participants"], value: "", values, when: "now", state: has.length ? "adds" : "new", ...(has.length ? { current: plainText(n.data.participants) } : {}), sources, notices: sources.every((s) => s.secret) && !vault.isSecret(n) ? ["secret"] : [], said: wasSaid(n.path, ["participants"], (v) => v === "*", sources.map((s) => s.hash)) });
    }
  }

  for (const g of groups.values()) {
    const { id, hits, rule, fields, owner, value } = g;
    const period = periodOf(vault, g, present, (src, message, key) => differ(src, message, key), source);
    const has = fields.some((f) => vault.schemas.field(owner.type, f));
    const keys = Object.keys(owner.data).filter((k) => fields.includes(baseOf(k)));
    const holds = keys.filter((k) => links(owner.data[k]).some((t) => sameNote(vault, t, value.path)));
    const heldPlain = holds.find((k) => !k.includes("@"));
    if (holds.length && !heldPlain) { checkHeld(vault, g, holds, period, differ, source, show); continue; }
    // a value without a year is only worth another look when the years are known now
    if (heldPlain && ((!period.since && !period.until) || keys.some((k) => k.includes("@")))) continue;
    if (unwanted(owner, fields) || (!heldPlain && rule.writes.kind && related(vault, owner.path, value.path, rule.writes.kind))) continue;

    const field = heldPlain ?? (has ? fillKey(vault, owner, fields) : "");
    const def = field ? vault.schemas.field(owner.type, field) : undefined;
    const filled = keys.filter((k) => isFilled(vault, owner.data[k]));
    const state: Suggestion["state"] = !field ? "no-field" : heldPlain ? "undated" : !filled.length ? "new" : def?.type === "links" ? "adds" : "differs";
    const sources = unique(hits.map((h) => source(h.s, h.cue, h.src)));
    const part = hits.every((h) => h.part) ? hits[0].part : undefined;
    const notices: Notice[] = [];
    if (sources.every((s) => s.secret) && !vault.isSecret(owner) && !(field && vault.isSecretProperty(owner, field))) notices.push("secret");
    if (period.when !== "now" && !(period.since && period.until)) notices.push(period.when);
    if (part) notices.push("part");
    if (hits.every((h) => h.hedged)) notices.push("hedged");
    if (hits.every((h) => h.plain)) notices.push("plain");
    if (period.worked) notices.push("worked");
    if (period.disagree) notices.push("dates");
    out.push({ id, note: owner.path, field, fields, value: value.path, ...(part ? { part } : {}), ...(rule.writes.kind ? { kind: rule.writes.kind } : {}), when: period.when, ...(period.since ? { since: period.since } : {}), ...(period.until ? { until: period.until } : {}), state, ...(field ? {} : { add: newField(vault, rule, owner) }), ...(filled.length ? { current: plainText(owner.data[filled[0]]) } : {}), sources, notices, said: wasSaid(owner.path, fields, (v) => sameNote(vault, v, value.path), hits.map((h) => h.s.hash)) });
  }

  for (const list of dates.values()) {
    const { owner, field } = list[0], t = vault.time.noteTime(owner), now = field === "fc-date" ? t.start : t.end;
    if (now) { for (const d of list) if (!overlap(d.date, now)) differ(source(d.s, d.cue, "dates"), `The text says ${show(d.date)}, and ${field} of ${owner.title} says ${show(now)}.`, show(d.date), owner.path); continue; }
    if (unwanted(owner, [field]) || isFilled(vault, owner.data[field])) continue;
    // the most exact of the dates that agree
    const best = [...list].sort((a, b) => +a.about - +b.about || (a.date.to - a.date.from) - (b.date.to - b.date.from))[0];
    const sources = unique(list.map((d) => source(d.s, d.cue, "dates")));
    const notices: Notice[] = [];
    if (sources.every((s) => s.secret) && !vault.isSecret(owner)) notices.push("secret");
    if (list.every((d) => d.hedged || d.about)) notices.push("hedged");
    if (list.every((d) => d.plain)) notices.push("plain");
    if (list.some((d) => !overlap(d.date, best.date))) notices.push("dates");
    out.push({ id: `${owner.path}|${field}`, note: owner.path, field, fields: [field], value: "", date: { date: best.date, how: "text" }, when: "now", state: "new", sources, notices, said: wasSaid(owner.path, [field], () => true, sources.map((s) => s.hash)) });
  }

  // two names for a field that holds one: the user picks
  const open = new Map<string, Suggestion[]>();
  for (const s of out) if (s.value && !s.said && s.field && s.state !== "undated" && s.when !== "past" && vault.schemas.field(vault.get(s.note)!.type, s.field)?.type === "link") { const k = `${s.note}|${s.field}`; open.set(k, [...(open.get(k) ?? []), s]); }
  for (const l of open.values()) if (l.length > 1) for (const s of l) s.notices.push("several");
  const count = linkCounts(vault);
  const rank = (s: Suggestion) => ["new", "adds", "undated", "differs", "no-field"].indexOf(s.state) * 10 + (s.notices.some((x) => x !== "plain") ? 2 : s.notices.length ? 1 : 0);
  out.sort((a, b) => rank(a) - rank(b) || count(b.note) - count(a.note) || a.id.localeCompare(b.id));
  differences.sort((a, b) => a.id.localeCompare(b.id));
  return { list: out, differences };
}

interface Period { when: When; since?: DateAt; until?: DateAt; worked: boolean; disagree: boolean }

/** When a membership began and ended, from everything said about it. */
function periodOf(vault: Vault, { hits, rule, owner, value }: Group, present: number | null, differ: (s: FactSource, message: string, key: string) => void, source: (s: Sentence, cue: string, rule: string) => FactSource): Period {
  if (rule.lasting) return { when: "now", worked: false, disagree: false };
  const show = (d: DateAt["date"]) => vault.calendars.format(d.from, d.precision);
  const order = ["event", "text", "replaced"];
  const pick = (side: "begin" | "end") => hits.filter((h) => h[side]).sort((a, b) => order.indexOf(a[side]!.how) - order.indexOf(b[side]!.how) || a[side]!.date.from - b[side]!.date.from);
  const begins = pick("begin"), ends = pick("end");
  let since = begins[0]?.begin, until = ends[0]?.end, worked = false;
  // a successor only says that the place was free by then, so it doesn't contradict an earlier end
  const clash = (l: Hit[], side: "begin" | "end") => l.slice(1).filter((h) => h[side]!.how !== "replaced" && !overlap(h[side]!.date, l[0][side]!.date));
  const disagree = [...clash(begins, "begin"), ...clash(ends, "end")];
  for (const h of clash(begins, "begin")) differ(source(h.s, h.cue, h.src), `This gives ${show(h.begin!.date)} as the beginning, and ${show(since!.date)} is given elsewhere.`, show(h.begin!.date));
  for (const h of clash(ends, "end")) differ(source(h.s, h.cue, h.src), `This gives ${show(h.end!.date)} as the end, and ${show(until!.date)} is given elsewhere.`, show(h.end!.date));

  const over = present !== null ? [owner, value].map((n) => vault.time.noteTime(n)).filter((t) => t.to < present).sort((a, b) => a.to - b.to)[0] : undefined;
  let when: When = until || over || hits.some((h) => h.when === "past") ? "past" : hits.some((h) => h.when === "now") ? "now" : "unknown";
  const cal = vault.calendars.default, year = (d: DateAt) => yearOf(vault, d.date.from);
  const plus = (d: DateAt, n: number): DateAt | undefined => { const r = vault.calendars.parse(cal.format({ date: { year: year(d) + n, month: 0, day: 1 }, precision: "year" })); return "error" in r ? undefined : { date: r, how: "length" }; };
  const length = hits.find((h) => h.length?.exact)?.length ?? hits.find((h) => h.length)?.length;
  if (length?.exact) {
    if (since && (!until || until.how === "replaced")) {
      const e = plus(since, length.years);
      if (e && (present === null || e.date.from < present)) {
        if (!until) { until = e; worked = true; when = "past"; }
        else if (!overlap(e.date, until.date) && e.date.from < until.date.from) { until = e; worked = true; }
      }
    } else if (until && !since) { since = plus(until, -length.years); worked = !!since; }
  }
  if (!until && since && over?.end && when === "past" && over.end.from > since.date.from) { until = { date: over.end, how: "death" }; worked = true; }
  if (until?.how === "replaced" && !length?.exact) worked = true;
  if (since && !until && when === "unknown") when = "now";   // it began, and nothing says it ended

  // a stated length against the dates; without a beginning, against the first year it could have begun
  for (const h of hits) {
    if (!h.length || !until || until.how === "length") continue;
    const first = since && since.how !== "length" ? { y: year(since), known: true } : { y: Math.max(...[owner, value].map((n) => vault.time.noteTime(n).start).map((d) => (d ? yearOf(vault, d.from) : -Infinity))), known: false };
    if (!Number.isFinite(first.y)) continue;
    const n = year(until) - first.y, { years, exact, atLeast } = h.length;
    const wrong = !first.known || atLeast ? n < years : Math.abs(n - years) > (exact ? 1 : Math.max(2, years / 5));
    if (wrong) differ(source(h.s, h.cue, h.src), first.known ? `The text says ${atLeast ? "more than " : ""}${years} years, and the dates make it ${n} (${first.y} to ${year(until)}).` : `The text says ${atLeast ? "more than " : ""}${years} years, and it can't have been more than ${n} (${first.y} to ${year(until)}).`, `${years} years`);
  }
  return { when, ...(since ? { since } : {}), ...(until ? { until } : {}), worked, disagree: disagree.length > 0 };
}

/** The years a property holds against the ones the text and the events give. */
function checkHeld(vault: Vault, g: Group, holds: string[], p: Period, differ: (s: FactSource, message: string, key: string, other?: VaultPath) => void, source: (s: Sentence, cue: string, rule: string) => FactSource, show: (d: DateAt["date"]) => string): void {
  const list = vault.time.noteTime(g.owner).changes.get(baseOf(holds[0])) ?? [];
  const i = list.findIndex((d) => holds.includes(d.key)), begun = list[i];
  if (!begun) return;
  const gone = list.slice(i + 1).find((d) => !holds.includes(d.key));
  const say = (side: "begin" | "end", d: DateAt | undefined, held: { day: number; key: string } | undefined) => {
    const h = d && g.hits.find((x) => x[side] === d);   // only years that were read, not worked out
    if (!d || !h || d.how === "replaced" || (held && held.day >= d.date.from && held.day <= d.date.to)) return;
    differ(source(h.s, h.cue, h.src), held ? `This gives ${show(d.date)}, and ${g.owner.title} has ${held.key}.` : `This gives ${show(d.date)} as the end, and ${baseOf(begun.key)} of ${g.owner.title} has no end.`, show(d.date), g.owner.path);
  };
  say("begin", p.since, begun);
  say("end", p.until, gone);
}

/** The property a fact needs, on the most general type the rule is about: `character` rather than `deity`. */
function newField(vault: Vault, r: Rule, owner: NoteRecord): NewField {
  const w = r.writes, about = w.on === "subject" ? r.subject : r.object, target = w.on === "subject" ? r.object : r.subject;
  const chain = vault.schemas.resolve(owner.type)?.chain ?? [owner.type];
  return { type: chain.find((t) => about.includes(t) && vault.schemas.byType.has(t)) ?? owner.type, name: w.add, names: w.fields, labels: w.labels, many: !!w.many, target: target.filter((t) => t !== "*"), ...(w.labels.length ? { relation: w.labels[0] } : {}), ...(w.kind ? { kind: w.kind, inverse: !!w.inverse } : {}) };
}

/** Add that property to its type's file. Comments and everything else in the file stay. */
export function addFieldPlan(vault: Vault, f: NewField): { mutations: Mutation[]; label: string; error?: string } {
  const fail = (error: string) => ({ mutations: [], label: "", error }), name = f.name.trim();
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) return fail("A property's name is one word, such as birthplace or born_in");
  if (vault.schemas.field(f.type, name)) return fail(`Notes of type ${f.type} already have a property called ${name}`);
  if (!f.kind && !f.names.includes(name) && !f.labels.includes(f.relation?.trim() ?? "")) return fail(`The fact wouldn't find this property. ${f.labels.length ? `Let it read as “${f.labels[0]}”, or call` : "Call"} it ${f.names.join(" or ")}`);
  const path = vault.schemas.byType.get(f.type)?.path, prev = path ? vault.fileText(path) : null;
  if (!path || prev === null) return fail(`The type ${f.type} has no file yet. Make it under World ▾ → Types.`);
  const doc = parseDocument(prev);
  if (doc.errors.length || !isMap(doc.contents)) return fail(`${path} can't be read`);
  if (!isMap(doc.getIn(["fields"]))) doc.setIn(["fields"], doc.createNode({}));
  doc.setIn(["fields", name], doc.createNode({ type: f.many ? "links" : "link", ...(f.target.length ? { target: f.target } : {}), ...(f.relation ? { relation: f.relation } : {}), ...(f.kind ? { kind: f.kind } : {}), ...(f.inverse ? { inverse: true } : {}) }, { flow: true }));
  return { mutations: [{ kind: "setText", path, text: doc.toString({ lineWidth: 0 }), baseText: prev }], label: `Add ${name} to the ${f.type} type` };
}

/** Is there a relation of this kind between them already, in a relationship note for instance? */
function related(vault: Vault, a: VaultPath, b: VaultPath, kind: string): boolean {
  return vault.relationGraph(null).of(a).some((v) => v.other.path === b && v.rel.kind === kind);
}

export const suggestionsFor = (vault: Vault, path: VaultPath): Suggestion[] => suggestions(vault, { scope: (n) => n.path === path });

/** Can it be accepted together with others, without being asked about? */
export const isSafe = (s: Suggestion): boolean => (s.state === "new" || s.state === "adds") && (s.when === "now" || (!!s.since && !!s.until)) && !s.notices.length;

/** Can it be accepted with one click, on its own? Otherwise it needs a year, a choice or a warning first. */
export const isPlainYes = (s: Suggestion): boolean => !!s.field && s.state !== "differs" && (s.when === "now" || (!!s.since && !!s.until)) && !s.notices.includes("part") && !s.notices.includes("secret");

/** What the text says about a field that is empty: any of `names` will do. The surest first. */
export const foundFor = (vault: Vault, path: VaultPath, names: string[]): Suggestion[] =>
  suggestionsFor(vault, path).filter((s) => s.state === "new" && names.includes(s.field)).sort((a, b) => +isPlainYes(b) - +isPlainYes(a));

export interface AcceptEdit {
  value?: VaultPath;
  /** Some of `values`. */
  values?: VaultPath[];
  /** Years as typed; "" for none. Left out: the ones that were found. */
  since?: string; until?: string;
  replace?: boolean;
  /** The year from which the value that is there now holds, when it has none. */
  oldSince?: string;
}
export interface AcceptPlan { mutations: Mutation[]; lines: { note: VaultPath; key: string; before: string; after: string; removed?: boolean }[]; label: string; error?: string }

/** A date as this note's own calendar writes it. */
export function dateText(vault: Vault, n: NoteRecord, d: DateAt["date"]): string {
  const cal = vault.time.noteTime(n).calendar;
  return vault.calendars.fc(d.from, cal === vault.calendars.default ? d.precision : "day", cal);
}

/** One property of a note while accepting: its plain value, and its dated ones in order. */
interface Line { note: NoteRecord; field: string; plain: unknown; dated: { day: number; key: string; value: unknown }[] }
const listOf = (v: unknown): unknown[] => (v === null || v === undefined || v === "" ? [] : Array.isArray(v) ? v : [v]);

/** What accepting writes. Everything is read again here, so a suggestion that went stale fails instead of overwriting. */
export function acceptPlan(vault: Vault, items: { s: Suggestion; edit?: AcceptEdit }[]): AcceptPlan {
  const fail = (error: string): AcceptPlan => ({ mutations: [], lines: [], label: "", error });
  /** Values so far, so that two additions to one list both arrive. */
  const lines = new Map<string, Line>();
  const lineOf = (n: NoteRecord, field: string): Line => {
    const k = `${n.path}\n${field}`;
    let l = lines.get(k);
    if (!l) lines.set(k, (l = { note: n, field, plain: n.data[field], dated: (vault.time.noteTime(n).changes.get(field) ?? []).map((d) => ({ day: d.day, key: d.key, value: d.value })) }));
    return l;
  };
  // earlier spans first, so that the next one can begin in the year the last one ended
  const sorted = [...items].sort((a, b) => (a.s.since?.date.from ?? -Infinity) - (b.s.since?.date.from ?? -Infinity));
  for (const { s, edit = {} } of sorted) {
    const n = vault.get(s.note);
    if (!n) return fail("The note is gone. The list will catch up in a moment.");
    if (s.date) {
      if (isFilled(vault, n.data[s.field])) return fail(`${n.title} already has ${s.field}: ${plainText(n.data[s.field])}`);
      const typed = edit.since?.trim(), text = typed ? typed.replace(/^\d{1,3}$/, (y) => y.padStart(4, "0")) : dateText(vault, n, s.date.date), r = vault.calendars.parse(text, vault.time.noteTime(n).calendar);
      if ("error" in r) return fail(`${text}: ${r.error}`);
      const t = vault.time.noteTime(n);
      if (s.field === "fc-end" && t.start && r.to < t.start.from) return fail(`${n.title} would end before it begins`);
      if (s.field === "fc-date" && t.end && r.from > t.end.to) return fail(`${n.title} would begin after it ends`);
      lineOf(n, s.field).plain = text;
      continue;
    }
    if (!s.field) return fail(`${n.type} has no property for this. Add one called ${s.fields[0]} to the type first.`);
    const def = vault.schemas.field(n.type, s.field), many = def?.type === "links";
    if (def?.type !== "link" && !many) return fail(`${s.field} no longer takes links`);
    const l = lineOf(n, s.field);
    if (s.values) {
      const add = (edit.values ?? s.values).filter((p) => vault.get(p) && !links(l.plain).some((t) => sameNote(vault, t, p)));
      if (!add.length) return fail("Nobody is chosen");
      if (l.dated.length) return fail(`${s.field} of ${n.title} has dated values. Add these in the note panel.`);
      l.plain = [...listOf(l.plain), ...add.map((p) => `[[${linkTarget(vault, p)}]]`)];
      continue;
    }
    const v = vault.get(edit.value ?? s.value);
    if (!v) return fail("The note is gone. The list will catch up in a moment.");
    if (def.target?.length && !def.target.some((t) => vault.schemas.isA(v.type, t))) return fail(`${s.field} takes ${def.target.join(" or ")}, and ${v.title} is ${v.type}`);
    const link = `[[${linkTarget(vault, v.path)}]]`, isIt = (x: unknown) => links(x).some((t) => sameNote(vault, t, v.path));
    const cal = vault.time.noteTime(n).calendar;
    const read = (typed: string | undefined, known: DateAt | undefined): { key: string; day: number } | string | undefined => {
      const text = (typed ?? (known ? dateText(vault, n, known.date) : "")).trim().replace(/^\d{1,3}$/, (y) => y.padStart(4, "0"));
      if (!text) return undefined;
      const r = vault.calendars.parse(text, cal);
      return "error" in r ? `${typed?.trim() ?? text}: ${r.error}` : { key: `${s.field}@${text}`, day: r.from };
    };
    const since = read(edit.since, s.since), until = read(edit.until, s.until), old = read(edit.oldSince, undefined);
    for (const d of [since, until, old]) if (typeof d === "string") return fail(d);
    if (typeof since === "string" || typeof until === "string" || typeof old === "string") return fail("");
    if (until && !since) return fail("When did it begin? With only an end, the time before it would be unknown.");
    if (since && until && until.day <= since.day) return fail("It ends before it begins");
    if (s.when === "past" && !(since && until) && !(edit.until === "" && s.until && since)) return fail("This is no longer true, so it needs both years");
    if (!since) {
      if (l.dated.length) return fail(`${s.field} of ${n.title} has dated values, so this one needs a year too`);
      const now = isFilled(vault, l.plain) ? listOf(l.plain) : [];
      if (now.some(isIt)) return fail(`${n.title} already says so`);
      if (!many && now.length && !edit.replace) return fail(`${n.title} already has ${s.field}: ${plainText(l.plain)}`);
      l.plain = many ? [...(edit.replace ? [] : now), link] : link;
      continue;
    }
    // a plain value is ignored once there are dated ones: it gets a year too, or is what is being dated
    if (isFilled(vault, l.plain)) {
      const rest = listOf(l.plain).filter((x) => !isIt(x));
      if (rest.length && !l.dated.length) {
        if (!old) return fail(`${s.field} of ${n.title} is ${plainText(rest)}, with no year. Say since when, or it would no longer count.`);
        l.dated.push({ day: old.day, key: old.key, value: many ? rest : rest[0] });
      }
      l.plain = undefined;
    }
    l.dated.sort((a, b) => a.day - b.day);
    const end = until?.day ?? Infinity;
    const inForce = (day: number) => l.dated.filter((d) => d.day <= day).pop();
    const inside = l.dated.filter((d) => d.day > since.day && d.day < end), at = inForce(since.day), before = at && isFilled(vault, at.value) ? listOf(at.value) : [];
    const last = until ? inForce(until.day) : undefined, after = last && isFilled(vault, last.value) ? listOf(last.value).filter((x) => !isIt(x)) : [];
    if (before.some(isIt)) return fail(`${n.title} already says so`);
    if (!many) {
      // the one before may end by this one beginning, but not come back after it
      if (at && before.length && (at.day === since.day || until)) return fail(`${n.title} has ${s.field} ${plainText(before)} at that time`);
      if (inside.length) return fail(`${s.field} of ${n.title} changes in that time already. Add this one in the note panel.`);
    } else for (const d of inside) d.value = [...listOf(d.value), link];
    if (at?.day === since.day) at.value = many ? [...before, link] : link; else l.dated.push({ ...since, value: many ? [...before, link] : link });
    if (until && !l.dated.some((d) => d.day === until.day)) l.dated.push({ ...until, value: many && after.length ? after : null });
    l.dated.sort((a, b) => a.day - b.day);
  }
  const mutations: Mutation[] = [], shown: AcceptPlan["lines"] = [];
  const put = (note: NoteRecord, key: string, value: unknown) => {
    if (key in note.data && JSON.stringify(note.data[key]) === JSON.stringify(value)) return;
    mutations.push({ kind: "setProperty", path: note.path, key, value });
    shown.push({ note: note.path, key, before: plainText(note.data[key]), after: value === null ? "" : plainText(value) });
  };
  for (const l of lines.values()) {
    for (const d of l.dated) put(l.note, d.key, d.value);
    if (l.plain !== undefined) put(l.note, l.field, l.plain);
    else if (l.field in l.note.data) { mutations.push({ kind: "deleteProperty", path: l.note.path, key: l.field }); if (plainText(l.note.data[l.field])) shown.push({ note: l.note.path, key: l.field, before: plainText(l.note.data[l.field]), after: "", removed: true }); }
  }
  return { mutations, lines: shown, label: items.length === 1 ? `Set ${items[0].s.field} of ${vault.get(items[0].s.note)!.title} from the text` : `Accept ${items.length} facts from the text` };
}

/** For a fact from GM-only text: a relationship note only the GM sees. */
export function secretPlan(vault: Vault, s: Suggestion): AcceptPlan {
  const n = vault.get(s.note), v = vault.get(s.value);
  // `member` runs from the person, whose note this is; `leads` from the leader, who is the value
  const [a, b] = s.kind === "leads" ? [s.value, s.note] : [s.note, s.value];
  if (!n || !v || !s.kind) return { mutations: [], lines: [], label: "", error: "There is no kind of relation for this" };
  const p = relationPlan(vault, { a, b, kind: s.kind, secret: true }, null);
  return { mutations: p.mutations, lines: [], label: p.label, ...(p.error ? { error: p.error } : {}) };
}

/** What prose.yaml calls the value of a suggestion. */
const valueOf = (vault: Vault, s: Suggestion): string => (s.values ? "*" : s.date ? dateText(vault, vault.get(s.note)!, s.date.date) : linkTarget(vault, s.value));

/** Turn suggestions down, or (`on` false) list them again. They come back by themselves when the text says it anew. */
export function rejectMutations(vault: Vault, list: Suggestion[], on: boolean): Mutation[] {
  return reject(vault, list.map((s) => ({
    note: s.note, field: s.field || s.fields[0], value: valueOf(vault, s), said: s.sources.map((x) => x.hash),
    same: (r) => s.fields.includes(r.field) && sameNote(vault, r.note, s.note) && (!!s.values || !!s.date || sameNote(vault, r.value, s.value)),
  })), on);
}

/** A difference that is meant to be there, or (`on` false) isn't after all. */
export function settleMutations(vault: Vault, d: Difference, on: boolean): Mutation[] {
  const value = d.id.split("|")[2];
  return reject(vault, [{ note: d.note, field: "year", value, said: [d.source.hash], same: (r) => r.field === "year" && r.value === value && sameNote(vault, r.note, d.note) }], on);
}

/** Add to what prose.yaml says was turned down, or take out of it. `same` finds the entries about the same thing. */
export function reject(vault: Vault, list: (Rejection & { same: (r: Rejection) => boolean })[], on: boolean): Mutation[] {
  const had = vault.prose.rejected;
  const rest = had.filter((r) => !list.some((x) => x.same(r)));
  const added = on ? list.map((x) => ({ note: linkTarget(vault, x.note), field: x.field, value: x.value, said: [...new Set([...had.filter(x.same).flatMap((r) => r.said), ...x.said])].sort() })) : [];
  const next = [...rest, ...added].sort((a, b) => a.note.localeCompare(b.note) || a.field.localeCompare(b.field) || a.value.localeCompare(b.value));
  return editProse(vault, (doc) => {
    if (!next.length) { doc.deleteIn(["rejected"]); return; }
    const seq = doc.createNode(next) as any;
    for (const item of seq.items) item.flow = true;   // one line each, so that two editors' lists merge
    doc.setIn(["rejected"], seq);
  });
}
