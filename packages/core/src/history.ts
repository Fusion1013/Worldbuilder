/**
 * Editing the world's history (HISTORY-UX.md): moving dates by an amount while each keeps its
 * precision, a note with its parts, dates that hang on another note (`fc-anchor`), the present and
 * the bookmarks in config.yaml, eras, and the chronicle: everything dated, in order.
 */
import { isMap, isNode, isScalar, parseDocument } from "yaml";
import { CALENDARS_FOLDER, writeCalendarText, type CalendarDef, type EraDef, type Precision } from "./calendar.ts";
import type { CalendarSet, DateValue } from "./time.ts";
import type { Mutation } from "./mutations.ts";
import type { NoteRecord, VaultPath } from "./types.ts";
import type { Vault } from "./vault.ts";
import { CONFIG_PATH } from "./world.ts";

// ---------- moving a date ----------

export type OffsetUnit = "year" | "month" | "week" | "day";
export interface DateOffset { n: number; unit: OffsetUnit }

/** "-50 years", "+3 months", "2w", "10 days"; null when it isn't one. */
export function parseOffset(text: string): DateOffset | null {
  const m = /^\s*([+\-−–])?\s*(\d+)\s*(y|yr|yrs|years?|m|mo|months?|w|wk|weeks?|d|days?)\s*$/i.exec(text);
  if (!m) return null;
  const u = m[3][0].toLowerCase(), n = Number(m[2]) * (m[1] && m[1] !== "+" ? -1 : 1);
  return { n: n || 0, unit: u === "y" ? "year" : u === "m" ? "month" : u === "w" ? "week" : "day" };
}
/** "+3 months", "−1 year". */
export const offsetWords = (o: DateOffset): string => `${o.n < 0 ? "−" : "+"}${Math.abs(o.n).toLocaleString("en-US")} ${o.unit}${Math.abs(o.n) === 1 ? "" : "s"}`;

/** A number of days, as an amount in the units a date is written in: whole years for a year. */
export function offsetFor(d: DateValue, days: number): DateOffset {
  const cal = d.calendar;
  if (d.precision === "year") return { n: Math.round(days / cal.meanYear) || 0, unit: "year" };
  if (d.precision === "month") return { n: Math.round(days / (cal.meanYear / cal.regularMonths)) || 0, unit: "month" };
  return { n: Math.round(days) || 0, unit: "day" };
}

/** A date moved by an amount, written with the precision it had. */
export function moveDate(cals: CalendarSet, d: DateValue, o: DateOffset): string {
  const cal = d.calendar, days = o.unit === "week" ? o.n * 7 : o.n;
  if (d.precision === "year") {
    const years = o.unit === "year" ? o.n : o.unit === "month" ? Math.round(o.n / cal.regularMonths) : Math.round(days / cal.meanYear);
    return cal.format({ date: { year: d.parsed.date.year + years, month: 0, day: 1 }, precision: "year" });
  }
  if (o.unit === "year" || o.unit === "month") return cals.fc(cals.add(d.from, o.n, o.unit, cal), d.precision, cal);
  if (d.precision === "month") return cals.fc(cals.add(d.from, Math.round(days / (cal.meanYear / cal.regularMonths)), "month", cal), "month", cal);
  return cals.fc(d.from + days, "day", cal);
}

/** The property a note's start is in. */
export const startKeyOf = (n: NoteRecord): "fc-date" | "fc-start" => ("fc-date" in n.data || !("fc-start" in n.data) ? "fc-date" : "fc-start");

const linkIn = (v: unknown): string | undefined => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() : undefined);

/** Everything that is part of a note, and part of those, without going round in a circle. */
export function allPartsOf(vault: Vault, path: VaultPath): VaultPath[] {
  const seen = new Set([path]), out: VaultPath[] = [];
  for (const queue = [path]; queue.length;) for (const p of vault.partsOf(queue.shift()!)) if (!seen.has(p)) { seen.add(p); out.push(p); queue.push(p); }
  return out;
}
/** Its parts that are history with a date: what moves along with a war. */
export const datedParts = (vault: Vault, path: VaultPath): VaultPath[] => allPartsOf(vault, path).filter((p) => { const t = vault.time.noteTime(vault.get(p)!); return t.history && t.dated; });

export interface ShiftOptions { /** Its start and end. */ dates?: boolean; /** Dated values, `ruler@1012`. */ dated?: boolean; /** What is part of it, too. */ parts?: boolean; /** Only these: a note's path, a bar and the key. */ only?: ReadonlySet<string> }
export interface ShiftPlan { mutations: Mutation[]; notes: number; keys: number; /** Dated values that would land on one another, and stay as they are. */ clashes: string[] }

/** Move the dates of notes by one amount, as one step. */
export function shiftDates(vault: Vault, paths: Iterable<VaultPath>, o: DateOffset, opts: ShiftOptions = { dates: true }): ShiftPlan {
  const all = new Set(paths), cals = vault.calendars, plan: ShiftPlan = { mutations: [], notes: 0, keys: 0, clashes: [] };
  if (opts.parts) for (const p of [...all]) for (const q of datedParts(vault, p)) all.add(q);
  for (const path of all) {
    const n = vault.get(path);
    if (!n || n.errors.length) continue;
    const t = vault.time.noteTime(n), before = plan.keys;
    const wanted = (key: string) => !opts.only || opts.only.has(`${path}|${key}`);
    const set = (key: string, d: DateValue) => {
      if (!wanted(key)) return;
      const value = moveDate(cals, d, o);
      if (value === moveDate(cals, d, { n: 0, unit: "day" })) return;
      plan.mutations.push({ kind: "setProperty", path, key, value });
      plan.keys++;
    };
    if (opts.dates !== false) { if (t.start) set(startKeyOf(n), t.start); if (t.end) set("fc-end", t.end); }
    if (opts.dated) for (const [base, list] of t.changes) {
      const moved = list.map((v) => {
        if (!wanted(v.key)) return { from: v.key, to: v.key, value: v.value };
        const d = cals.parse(v.key.slice(base.length + 1), t.calendar) as DateValue;
        return { from: v.key, to: `${base}@${moveDate(cals, d, o)}`, value: v.value };
      });
      if (new Set(moved.map((m) => m.to)).size < moved.length) { plan.clashes.push(`${base} of ${n.title}`); continue; }
      const changed = moved.filter((m) => m.from !== m.to);
      // all out before any goes in: one may land where another was
      for (const m of changed) plan.mutations.push({ kind: "deleteProperty", path, key: m.from });
      for (const m of changed) plan.mutations.push({ kind: "setProperty", path, key: m.to, value: m.value });
      plan.keys += changed.length;
    }
    if (plan.keys > before) plan.notes++;
  }
  return plan;
}

// ---------- dates that hang on another note ----------

export const ANCHOR = "fc-anchor";
export interface DateAnchor { /** The link's target, as written. */ link: string; edge: "start" | "end"; offset: DateOffset }

/** `[[Battle of Greyford]] +3w`, `[[The Salt War]] end`, `[[X]] start -2d`. */
export function parseAnchor(raw: unknown): DateAnchor | null {
  const m = typeof raw === "string" ? /^\s*\[\[([^\]|#^]+)[^\]]*\]\]\s*(start|end)?\s*(.*)$/i.exec(raw) : null;
  if (!m) return null;
  const offset = m[3].trim() ? parseOffset(m[3]) : { n: 0, unit: "day" as const };
  return offset && { link: m[1].trim(), edge: m[2]?.toLowerCase() === "end" ? "end" : "start", offset };
}
export const anchorText = (a: DateAnchor): string => `[[${a.link}]]${a.edge === "end" ? " end" : ""}${a.offset.n ? ` ${a.offset.n < 0 ? "-" : "+"}${Math.abs(a.offset.n)}${a.offset.unit[0]}` : ""}`;

type Edges = { start?: number; end?: number };
const edgesOf = (vault: Vault, n: NoteRecord): Edges => {
  const t = vault.time.noteTime(n);
  return { start: t.start?.from, end: t.end ? t.end.to : t.history ? t.start?.to : undefined };
};
/** The date an anchor gives, in the calendar and with the precision of the note it dates. */
function dateFrom(vault: Vault, n: NoteRecord, a: DateAnchor, at: Edges): string | undefined {
  const day = at[a.edge], t = vault.time.noteTime(n), o = a.offset;
  if (day === undefined) return undefined;
  const to = o.unit === "year" || o.unit === "month" ? vault.calendars.add(day, o.n, o.unit, t.calendar) : day + o.n * (o.unit === "week" ? 7 : 1);
  return vault.calendars.fc(to, t.start?.precision ?? "day", t.calendar);
}
export function anchorDate(vault: Vault, n: NoteRecord, a: DateAnchor): string | undefined {
  const p = vault.resolve(a.link), target = p && p !== n.path ? vault.get(p) : undefined;
  return target && dateFrom(vault, n, a, edgesOf(vault, target));
}

const anchorIndex = new WeakMap<Vault, { version: number; map: Map<VaultPath, VaultPath[]> }>();
/** Notes dated relative to this one. */
export function anchoredTo(vault: Vault, path: VaultPath): VaultPath[] {
  let ix = anchorIndex.get(vault);
  if (!ix || ix.version !== vault.version) {
    ix = { version: vault.version, map: new Map() };
    for (const n of vault.notes.values()) {
      const a = parseAnchor(n.data[ANCHOR]), p = a && vault.resolve(a.link);
      if (p && p !== n.path) ix.map.set(p, [...(ix.map.get(p) ?? []), n.path]);
    }
    anchorIndex.set(vault, ix);
  }
  return ix.map.get(path) ?? [];
}

/** What it takes for the notes dated relative to these (and to those) to be where their anchors say. */
export function followAnchors(vault: Vault, paths: Iterable<VaultPath>): { mutations: Mutation[]; notes: VaultPath[] } {
  const cals = vault.calendars, mutations: Mutation[] = [], notes: VaultPath[] = [], at = new Map<VaultPath, Edges>(), queue = [...paths], seen = new Set(queue);
  while (queue.length) {
    const from = queue.shift()!, target = vault.get(from);
    if (!target) continue;
    for (const p of anchoredTo(vault, from)) {
      if (seen.has(p)) continue;
      seen.add(p);
      const n = vault.get(p)!, t = vault.time.noteTime(n), value = dateFrom(vault, n, parseAnchor(n.data[ANCHOR])!, at.get(from) ?? edgesOf(vault, target));
      if (value === undefined || !t.start) continue;
      const to = cals.parse(value, t.calendar);
      if ("error" in to || to.from === t.start.from) continue;
      mutations.push({ kind: "setProperty", path: p, key: startKeyOf(n), value });
      let end: DateValue | undefined;
      if (t.end) {
        const moved = moveDate(cals, t.end, { n: to.from - t.start.from, unit: "day" }), r = cals.parse(moved, t.calendar);
        mutations.push({ kind: "setProperty", path: p, key: "fc-end", value: moved });
        if (!("error" in r)) end = r;
      }
      at.set(p, { start: to.from, end: end ? end.to : t.history ? to.to : undefined });
      notes.push(p);
      queue.push(p);
    }
  }
  return { mutations, notes };
}

/** What is wrong with a note's anchor, and the date that would put it right. */
export function anchorIssue(vault: Vault, n: NoteRecord): { text: string; related?: VaultPath; fix?: { key: string; value: unknown } } | null {
  const raw = n.data[ANCHOR];
  if (raw === undefined || raw === null || raw === "") return null;
  const a = parseAnchor(raw);
  if (!a) return { text: `${ANCHOR} can't be read; write it like [[Battle of Greyford]] +3w` };
  const p = vault.resolve(a.link), t = vault.time.noteTime(n);
  if (!p) return { text: `is dated relative to [[${a.link}]], which doesn't exist` };
  if (p === n.path) return { text: "is dated relative to itself" };
  const value = anchorDate(vault, n, a), title = vault.get(p)!.title;
  if (value === undefined) return { text: `is dated relative to the ${a.edge} of ${title}, which has no such date`, related: p };
  if (!t.start) return t.recurring ? null : { text: `has no date; relative to ${title} it is ${value}`, related: p, fix: { key: startKeyOf(n), value } };
  const want = vault.calendars.parse(value, t.calendar);
  if ("error" in want || want.from === t.start.from) return null;
  return { text: `should be ${value}, ${a.offset.n ? `${offsetWords(a.offset).slice(1)} ${a.offset.n < 0 ? "before" : "after"}` : "at"} the ${a.edge} of ${title}`, related: p, ...(!t.end && { fix: { key: startKeyOf(n), value } }) };
}

// ---------- the parent a new note probably belongs to ----------

/** History going on at a date that a note of this type can be part of; the shortest first. */
export function parentsAt(vault: Vault, type: string, from: number, to = from): NoteRecord[] {
  const target = vault.schemas.field(type, "part-of")?.target ?? ["event"];
  const span = (n: NoteRecord) => { const t = vault.time.noteTime(n); return t.to - t.from; };
  return [...vault.notes.values()].filter((n) => {
    if (!target.some((t) => vault.schemas.isA(n.type, t)) || vault.schemas.isA(n.type, "session")) return false;
    const t = vault.time.noteTime(n);
    return t.history && t.dated && t.from <= from && t.to >= to && t.to > t.from;
  }).sort((a, b) => span(a) - span(b) || a.title.localeCompare(b.title));
}
/** The types that can be part of a note of this type, those meant for it first: battle for a war. */
export function partTypes(vault: Vault, parent: string): string[] {
  const rank = (t: string) => { const list = vault.schemas.field(t, "part-of")?.target ?? []; const i = list.findIndex((x) => vault.schemas.isA(parent, x)); return i < 0 ? 99 : (list[i] === parent ? 0 : 10) + i; };
  return vault.schemas.types().filter((t) => vault.schemas.isA(t, "event") && rank(t) < 99).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// ---------- the present and bookmarks ----------

/** One setting in config.yaml, keeping its comments; undefined takes it out. */
export function setConfigKey(vault: Vault, path: string[], value: unknown): Mutation {
  return editConfig(vault, path[0], (doc) => { if (value === undefined) doc.deleteIn(path); else doc.setIn(path, value); });
}
/** Change what is under one top-level key; the rest of the file stays as it was written, spacing and all. */
function editConfig(vault: Vault, top: string, change: (doc: ReturnType<typeof parseDocument>) => void): Mutation {
  const prev = vault.fileText(CONFIG_PATH), doc = parseDocument(prev ?? "");
  change(doc);
  const full = doc.toString({ lineWidth: 0 });
  return { kind: "setText", path: CONFIG_PATH, text: (prev && keepRest(prev, full, top)) || full, baseText: prev };
}
/** `prev` with the entry of one key as it is in `next`, or null when that wouldn't say the same as `next`. */
function keepRest(prev: string, next: string, top: string): string | null {
  const span = (text: string): [number, number] | null => {
    const c = parseDocument(text).contents;
    if (!isMap(c)) return null;
    const p = c.items.find((x) => isScalar(x.key) && String(x.key.value) === top);
    const a = isScalar(p?.key) ? p.key.range?.[0] : undefined, b = isNode(p?.value) ? p.value.range?.[2] : undefined;
    return a === undefined || b === undefined ? null : [a, b];
  };
  const was = span(prev), now = span(next);
  if (!now) return null;
  const eol = prev.includes("\r\n") ? "\r\n" : "\n", entry = next.slice(...now).replace(/\r?\n/g, eol);
  const out = was ? prev.slice(0, was[0]) + entry + prev.slice(was[1]) : prev.replace(/(?<!\n)$/, eol) + entry;
  const same = parseDocument(out);
  return !same.errors.length && JSON.stringify(same.toJS()) === JSON.stringify(parseDocument(next).toJS()) ? out : null;
}
/** Give a bookmark another name and date, or (with null) take it out. */
export function editBookmark(vault: Vault, name: string, to: { name: string; date: string } | null): Mutation {
  return editConfig(vault, "bookmarks", (doc) => { if (!to || to.name !== name) doc.deleteIn(["bookmarks", name]); if (to) doc.setIn(["bookmarks", to.name], to.date); });
}

// ---------- eras ----------

const eraFile = (def: CalendarDef) => `${CALENDARS_FOLDER}/${def.id}.yaml`;
/** Can the world's calendar be changed? The built-in one has no file. */
export const canEditEras = (vault: Vault): boolean => vault.fileText(eraFile(vault.calendars.default.def)) !== null;
const writeEras = (vault: Vault, eras: EraDef[]): Mutation => {
  const def = vault.calendars.default.def, path = eraFile(def), prev = vault.fileText(path);
  return { kind: "setText", path, text: writeCalendarText(prev, { ...def, eras }), baseText: prev };
};
/** The era that runs up to where this one begins. */
const eraBefore = (eras: EraDef[], i: number) => eras.findIndex((e, k) => k !== i && e.toYear !== undefined && e.toYear === eras[i].fromYear - 1);
/** The first years this era can begin in without swallowing a neighbour: [lowest, highest]. */
export function eraLimits(eras: EraDef[], i: number): [number, number] {
  const b = eraBefore(eras, i);
  return [b >= 0 ? eras[b].fromYear + 1 : -Infinity, eras[i].toYear ?? Infinity];
}
/** Begin an era in another year; the one before it ends there. */
export function moveEra(vault: Vault, i: number, year: number): Mutation {
  const eras = (vault.calendars.default.def.eras ?? []).map((e) => ({ ...e })), b = eraBefore(eras, i), [lo, hi] = eraLimits(eras, i), y = Math.max(lo, Math.min(hi, Math.round(year)));
  if (b >= 0) eras[b].toYear = y - 1;
  eras[i].fromYear = y;
  return writeEras(vault, eras);
}
export function renameEra(vault: Vault, i: number, name: string): Mutation {
  return writeEras(vault, (vault.calendars.default.def.eras ?? []).map((e, k) => (k === i ? { ...e, name } : e)));
}
/** A new era from a year on: until the end of the era it is in, which now ends before it. */
export function addEra(vault: Vault, year: number, name: string): Mutation | null {
  const eras = (vault.calendars.default.def.eras ?? []).map((e) => ({ ...e }));
  if (eras.some((e) => e.fromYear === year)) return null;
  const i = eras.findIndex((e) => year > e.fromYear && (e.toYear === undefined || year <= e.toYear));
  const next = eras.filter((e) => e.fromYear > year).sort((a, b) => a.fromYear - b.fromYear)[0];
  const era: EraDef = { name, fromYear: year, ...(i >= 0 ? eras[i].toYear !== undefined && { toYear: eras[i].toYear } : next && { toYear: next.fromYear - 1 }) };
  if (i >= 0) { eras[i].toYear = year - 1; eras.splice(i + 1, 0, era); } else eras.push(era);
  return writeEras(vault, eras.sort((a, b) => a.fromYear - b.fromYear));
}

// ---------- lengths in words ----------

/** "one day", "3 years 4 months", "12 days": from the first day to the last, both included. */
export function spanLength(cals: CalendarSet, from: number, to: number, cal = cals.default): string {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return "";
  const days = to - from + 1, a = cal.fromWorld(from), b = cal.fromWorld(to + 1), some = (n: number, w: string) => (n ? `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}` : "");
  if (days === 1) return "one day";
  let years = b.year - a.year;
  while (years > 0 && cals.add(from, years, "year", cal) > to + 1) years--;
  let months = 0;
  for (let t = cals.add(from, years, "year", cal); months < 40;) { t = cals.add(t, 1, "month", cal); if (t > to + 1) break; months++; }
  if (!years && !months) return some(days, "day");
  const rest = to + 1 - cals.add(cals.add(from, years, "year", cal), months, "month", cal);
  return [some(years, "year"), some(months, "month"), !years && rest > 0 ? some(rest, "day") : ""].filter(Boolean).join(" ");
}

// ---------- the chronicle ----------

export interface ChronicleRow {
  id: string;
  day: number;
  precision: Precision;
  approximate: boolean;
  /** `start` and `end`: something that lasts begins or ends; `event`: history; `change`: a dated value. */
  kind: "start" | "end" | "event" | "session" | "change" | "bookmark" | "present";
  path?: VaultPath;
  /** The property its date is in: `fc-date`, or for a change the whole `ruler@1012`. */
  key?: string;
  title: string;
  /** `start`, `end`: what the type calls it (Founded). */
  verb?: string;
  /** `change`: the property and its new value. */
  prop?: string;
  value?: unknown;
  /** History: how it ends, where, who, and what it is part of. */
  end?: DateValue;
  place?: string;
  who?: string[];
  partOf?: string;
}

/** Everything with a date, in order. */
export function chronicle(vault: Vault, match?: ((n: NoteRecord) => boolean) | null, opts: { bookmarks?: boolean } = {}): ChronicleRow[] {
  const out: ChronicleRow[] = [];
  for (const n of vault.notes.values()) {
    if (match && !match(n)) continue;
    const t = vault.time.noteTime(n), base = { path: n.path, title: n.title }, dates = vault.schemas.resolve(n.type)?.dates;
    if (t.history && t.start) {
      const who = (Array.isArray(n.data.participants) ? n.data.participants : [n.data.participants]).map(linkIn).filter((x): x is string => !!x);
      out.push({ ...base, id: n.path, day: t.start.from, precision: t.start.precision, approximate: t.start.approximate, kind: vault.schemas.isA(n.type, "session") ? "session" : "event", key: startKeyOf(n), end: t.end, place: linkIn(n.data.at), who, partOf: linkIn(n.data["part-of"]) });
    } else {
      if (t.start) out.push({ ...base, id: n.path, day: t.start.from, precision: t.start.precision, approximate: t.start.approximate, kind: "start", key: startKeyOf(n), verb: dates?.start ?? "Began" });
      if (t.end) out.push({ ...base, id: n.path + "|end", day: t.end.from, precision: t.end.precision, approximate: t.end.approximate, kind: "end", key: "fc-end", verb: dates?.end ?? "Ended" });
    }
    for (const c of vault.time.changesOf(n)) out.push({ ...base, id: `${n.path}|${c.key}`, day: c.day, precision: c.precision, approximate: false, kind: "change", key: c.key, prop: c.key.slice(0, c.key.indexOf("@")), value: c.value });
  }
  if (opts.bookmarks !== false) for (const b of vault.bookmarks()) if (b.kind !== "session") out.push({ id: "bookmark|" + b.name, day: b.day, precision: "day", approximate: false, kind: b.kind === "present" ? "present" : "bookmark", title: b.name });
  // of two on one day, the one known less exactly comes first: a year before what happened in it
  const rank = { year: 0, month: 1, day: 2 };
  return out.sort((a, b) => a.day - b.day || rank[a.precision] - rank[b.precision] || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

export type ChronicleGroup = "era" | "century" | "year";
/** The heading a day goes under. */
export function chronicleHeading(vault: Vault, day: number, by: ChronicleGroup): string {
  const cal = vault.calendars.default, y = cal.fromWorld(day).year;
  if (by === "year") return cal.formatLong({ year: y, month: 0, day: 1 }, "year");
  if (by === "era") return cal.era(y)?.name ?? "Outside any era";
  const from = Math.floor(y / 100) * 100;
  return `${from}–${from + 99}`;
}

/** What a row says, without its date. `name`: how a property is called on screen. */
export function chronicleText(r: ChronicleRow, name: (r: ChronicleRow) => string = (x) => x.prop ?? ""): string {
  const plain = (v: unknown): string => (Array.isArray(v) ? v.map(plain).join(", ") : v === null || v === undefined || v === "" ? "nothing" : typeof v === "object" ? JSON.stringify(v) : String(v).replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2"));
  if (r.kind === "change") return /^(shape|art|path|coords|space)$/.test(r.prop!) ? `${r.title}: ${r.prop === "shape" ? "new border" : r.prop === "coords" || r.prop === "space" ? "moved" : "changed " + name(r).toLowerCase()}` : `${r.title}: ${name(r)} → ${plain(r.value)}`;
  if (r.kind === "start" || r.kind === "end") return `${r.verb} ${r.title}`;
  return `${r.title}${r.place ? `, at ${r.place}` : ""}${r.who?.length ? ` (${r.who.join(", ")})` : ""}`;
}

/** The rows as a dated outline in Markdown. */
export function chronicleMarkdown(vault: Vault, rows: ChronicleRow[], by: ChronicleGroup, name?: (r: ChronicleRow) => string): string {
  const out: string[] = [];
  let head = "";
  const date = (d: number, p: Precision, approx: boolean) => (approx ? "c. " : "") + vault.calendars.format(d, p);
  for (const r of rows) {
    const h = chronicleHeading(vault, r.day, by);
    if (h !== head) { out.push(...(out.length ? [""] : []), `## ${h}`, ""); head = h; }
    const when = date(r.day, r.precision, r.approximate) + (r.end ? ` – ${date(r.end.from, r.end.precision, r.end.approximate)}` : "");
    out.push(r.kind === "bookmark" || r.kind === "present" ? `- *${when}: ${r.title}*` : `- **${when}**: ${chronicleText(r, name)}`);
  }
  return out.join("\n") + (out.length ? "\n" : "");
}
