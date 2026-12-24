import { useEffect, useMemo, useRef, useState } from "react";
import { allPartsOf, canEditEras, editBookmark, eraLimits, moveDate, moveEra, offsetFor, offsetWords, partTypes, spanLength, renameEra, addEra, setConfigKey, startKeyOf, isLanguage, languageIndex, languageMarks, languageOrder, seasonSpans } from "@worldbuilder/core";
import type { Cursor, DateOffset, DateValue, HistoryIssue, LanguageMark, Mutation, NoteRecord, Precision, Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { cursorLabel, nextLabel, seasonColor, spanLabel, worldRange } from "./timeui.ts";
import { niceStep } from "./TimeBar.tsx";
import { HistoryCard } from "./history/HistoryCard.tsx";
import { SessionStrip } from "./history/SessionStrip.tsx";
import type { HistoryEdits, NewHistory } from "./history/edits.ts";
import { MenuList, SEP, type MenuItem } from "./workspace/Menu.tsx";
import { askText } from "./workspace/ask.tsx";
import { NOTE_DRAG_TYPE } from "./dragtypes.ts";

export type GroupMode = "type" | "region" | "faction" | "part-of" | "characters" | "languages" | "custom" | "sessions";
/** How a lane is laid out: every label (expanded), markers packed with labels where they fit (compact), or a density strip (collapsed). */
export type Density = "expanded" | "compact" | "collapsed";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  onCursor: (t: Cursor) => void;
  /** The shared filter; null = everything. */
  match: ((n: NoteRecord) => boolean) | null;
  selected: string | null;
  onSelect: (path: string | null) => void;
  /** Everything that changes the vault; without it (the players' window, previews) the timeline is only looked at. */
  edits?: HistoryEdits;
  onNewSession?: () => void;
  /** Contradictions by note, marked with ⚠. */
  issues?: Map<string, HistoryIssue[]>;
  /** The switch to the list of the same history, for the bar. */
  viewControl?: React.ReactNode;
  /** Where the view and lane layout are remembered (the vault root); none: not remembered. */
  storeKey?: string;
  /** The filter's button, for the panel's bar. */
  filterControl?: React.ReactNode;
  /** Bring a note into view and flash it ("Show on timeline"). */
  focus?: { path: string; nonce: number } | null;
}

interface Item {
  n: NoteRecord;
  from: number; to: number;           // world days, may be infinite
  start?: DateValue; end?: DateValue;
  color: string;
  label: string;
  instant: boolean;
  ticks: { day: number; text: string }[];
  /** A language: its sound changes, and the languages that begin from it. */
  marks?: LanguageMark[];
  events?: { day: number; n: NoteRecord }[];   // lifelines: events the character took part in
  /** Visual position for explicitly grouped instant events; dates remain unchanged. */
  timelineX?: number;
}

/** The rows of a note that is open, and of what is part of it: rows `from`–`to` of the lane. */
interface Nest { item: Item; from: number; to: number; depth: number }
interface Lane { key: string; label: string; y: number; rows: Item[][]; items: Item[]; color: string; density: Density; count?: number; nests?: Nest[]; /** Notes of this lane that are shown under their parent, elsewhere. */ away?: string }
type DragKind = "pan" | "move" | "start" | "end" | "create" | "cursor" | "select" | "era" | "mark";
interface Drag { kind: DragKind; x0: number; x: number; y0: number; y: number; path?: string; group?: string; /** The character whose row it is. */ row?: string; start0?: number; scroll0?: number; /** Alt: move it without its parts. */ alone?: boolean; /** Shift: add it to the selection. */ add?: boolean; index?: number; name?: string }
/** The lane of repeating notes, one row each (ALMANAC.md §6.3). */
const RECURRING = "~recurring";
/** Occurrences are drawn when at most this many years are in view. */
const RECUR_YEARS = 8;

const ROW = 24, HEAD = 22, AXIS = 30, BAND = 18, TOP = 4, STRIP = 18;
/** Room under a lane, to drag new history in. */
const ADD = 17;
/** Lanes with more items than this start compact. */
const COMPACT_OVER = 15;
const CHAR_W = 6.6;
const CHEVRON = 13;
const itemId = (path: string) => "tl-" + path.replace(/[^\w-]/g, "_");
const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() ?? v.trim() : undefined);
const firstLink = (v: unknown) => linkName(Array.isArray(v) ? v[0] : v);
const readJSON = <T,>(key: string | null): T | null => {
  if (!key) return null;
  try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : null; } catch { return null; }
};

/**
 * The timeline (design §9.8): lanes of dated notes grouped by type, region, faction, parent or a
 * property; eras and reigns as background bands; dated property changes as ticks; the "played
 * through" band from sessions; character lifelines. Drag a bar to move it, its ends to resize, or
 * an empty lane to create a note. The cursor is shared with maps in the same sync group.
 *
 * The axis and the era band stay pinned above the lanes; busy lanes pack into compact rows or
 * collapse to a density strip; the view is remembered per vault and follows the cursor.
 */
export function Timeline({ vault, version, cursor, onCursor, match, selected, onSelect, edits, onNewSession, storeKey, focus, filterControl, viewControl, issues }: Props) {
  const cals = vault.calendars;
  const year = cals.default.meanYear;
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [height, setHeight] = useState(400);
  const range = useMemo(() => worldRange(vault), [vault, version]);
  const viewKey = storeKey ? `wb.timeline.view:${storeKey}` : null;
  const lanesKey = storeKey ? `wb.timeline.lanes:${storeKey}` : null;
  const fitted = useRef(false);
  const [view, setView] = useState<{ start: number; dpp: number }>(() => {
    const saved = readJSON<{ start: number; dpp: number }>(viewKey);
    if (saved && Number.isFinite(saved.start) && saved.dpp > 0) { fitted.current = true; return { start: saved.start, dpp: saved.dpp }; }
    return { start: range[0], dpp: (range[1] - range[0]) / 800 };
  });
  const [mode, setMode] = useState<GroupMode>(() => (localStorage.getItem("wb.timeline.group") as GroupMode) || "type");
  const [custom, setCustom] = useState(() => localStorage.getItem("wb.timeline.custom") || "");
  const [density, setDensity] = useState<Record<string, Density>>(() => readJSON<Record<string, Density>>(lanesKey) ?? {});
  const [showPlayed, setShowPlayed] = useState(true);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** What is selected on the timeline: the note that is open, or several. */
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const chosen = picked, chosenNow = useRef(picked);
  chosenNow.current = picked;
  // a note opened elsewhere is the selected one here too
  useEffect(() => { if (!selected) setPicked(new Set()); else if (!chosenNow.current.has(selected)) setPicked(new Set([selected])); }, [selected]);
  /** The one of them the keyboard works on. */
  const lead = selected && chosen.has(selected) ? selected : chosen.values().next().value ?? null;
  /** Notes whose parts are shown under them. */
  const openKey = storeKey ? `wb.timeline.open:${storeKey}` : null;
  const [open, setOpen] = useState<Set<string>>(() => new Set(readJSON<string[]>(openKey) ?? []));
  useEffect(() => { if (openKey) localStorage.setItem(openKey, JSON.stringify([...open])); }, [open, openKey]);
  const toggleOpen = (path: string) => setOpen((s) => { const n = new Set(s); if (!n.delete(path)) n.add(path); return n; });
  const [hover, setHover] = useState<{ path: string; x: number; y: number; top: number } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; doc: Document; label: string; items: MenuItem[] } | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  dragging.current = drag !== null;
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => { localStorage.setItem("wb.timeline.group", mode); localStorage.setItem("wb.timeline.custom", custom); }, [mode, custom]);
  useEffect(() => { if (lanesKey) localStorage.setItem(lanesKey, JSON.stringify(density)); }, [density, lanesKey]);
  // remember the view: after a pause, and when the timeline closes (switching views)
  const latestView = useRef(view);
  latestView.current = view;
  const latestCursor = useRef(cursor);
  latestCursor.current = cursor;
  useEffect(() => {
    if (!viewKey) return;
    const id = setTimeout(() => localStorage.setItem(viewKey, JSON.stringify({ ...view, cursor })), 300);
    return () => clearTimeout(id);
  }, [view, viewKey, cursor]);
  useEffect(() => () => { if (viewKey) localStorage.setItem(viewKey, JSON.stringify({ ...latestView.current, cursor: latestCursor.current })); }, [viewKey]);

  useEffect(() => {
    const el = host.current!;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      setWidth(w);
      setHeight(el.clientHeight);
      if (!fitted.current && w > 0) { fitted.current = true; setView({ start: range[0], dpp: (range[1] - range[0]) / w }); }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [range]);

  const x = (t: number) => (t - view.start) / view.dpp;
  const tAt = (px: number) => view.start + px * view.dpp;
  const viewEnd = tAt(width);
  /** Snap precision for new dates at this zoom. */
  const zoomPrecision: Precision = view.dpp > year / 30 ? "year" : view.dpp > 1.5 ? "month" : "day";

  // ---- items
  const items = useMemo(() => {
    const out: Item[] = [];
    for (const n of vault.notes.values()) {
      const t = vault.time.noteTime(n);
      if (!t.dated || (match && !match(n))) continue;
      const lang = isLanguage(vault, n), marks = lang ? languageMarks(vault, n.path) : undefined;
      const ticks = marks ? marks.filter((m) => m.kind === "value").map((m) => ({ day: m.day, text: m.text })) : vault.time.changesOf(n).map((c) => ({ day: c.day, text: `${c.key.split("@")[0]} → ${String(c.value).replace(/^\[\[|\]\]$/g, "")}, ${cals.format(c.day, c.precision, t.calendar)}` }));
      // a history note with one date is an event, whatever its precision; the precision is drawn as a halo
      const instant = (!!t.start && t.history && !t.end) || (Number.isFinite(t.from) && t.from === t.to);
      out.push({ n, from: t.from, to: t.to, start: t.start, end: t.end, color: (lang && languageIndex(vault).byPath.get(n.path)?.color) || colorOf(vault, n.type), marks, label: (t.start?.approximate || t.end?.approximate ? "c. " : "") + n.title, instant, ticks });
    }
    return out.sort((a, b) => a.from - b.from || a.n.title.localeCompare(b.n.title));
  }, [vault, version, match, cals]);

  const recurring = useMemo(() => [...vault.notes.values()].filter((n) => vault.time.noteTime(n).recurring && (!match || match(n))).sort((a, b) => a.title.localeCompare(b.title)), [vault, version, match]);

  /** History without a date: nowhere on the timeline, so listed under it. */
  const undated = useMemo(() => [...vault.notes.values()].filter((n) => { const t = vault.time.noteTime(n); return t.history && !t.dated && !t.recurring && (!match || match(n)); }).sort((a, b) => a.title.localeCompare(b.title)), [vault, version, match]);

  const reigns = useMemo(() => items.filter((it) => vault.schemas.isA(it.n.type, "reign") || vault.schemas.isA(it.n.type, "era")), [items, vault]);
  const played = useMemo(() => (showPlayed ? vault.time.playedThrough(vault.notes.values()) : []), [vault, version, showPlayed]);
  const laneId = (k: string) => `${mode}:${k}`;
  const densityOf = (k: string, count: number): Density => density[laneId(k)] ?? (count > COMPACT_OVER ? "compact" : "expanded");
  const setLane = (k: string, d: Density) => setDensity((m) => ({ ...m, [laneId(k)]: d }));

  const childrenOf = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of items) {
      const parent = vault.resolve(firstLink(it.n.data["part-of"]) ?? "");
      if (parent) { if (!m.has(parent)) m.set(parent, []); m.get(parent)!.push(it); }
    }
    return m;
  }, [items, vault]);

  // ---- groups and rows
  const layout = useMemo(() => {
    const groups = new Map<string, Item[]>();
    const keyOf = (it: Item): string => {
      const d = it.n.data;
      switch (mode) {
        case "type": return it.n.type;
        case "region": return firstLink(d.region) ?? "No region";
        case "faction": return firstLink(d.faction) ?? firstLink((Array.isArray(d.participants) ? d.participants : []).find((p) => vault.typeOf(linkName(p) ?? "") === "faction")) ?? "No faction";
        case "part-of": return firstLink(d["part-of"]) ?? "Not part of anything";
        case "custom": { const v = d[custom.trim()]; return custom.trim() ? (firstLink(v) ?? (v === undefined || v === null ? `No ${custom}` : String(v))) : it.n.type; }
        default: return it.n.type;
      }
    };
    let list = items.filter((it) => !reigns.includes(it));
    if (mode === "characters") {
      // a lane per character: their life, and the events they took part in
      const chars = items.filter((it) => vault.schemas.isA(it.n.type, "character"));
      const byChar = new Map(chars.map((c) => [c.n.path, { ...c, events: [] as { day: number; n: NoteRecord }[] }]));
      for (const it of items) {
        for (const p of Array.isArray(it.n.data.participants) ? it.n.data.participants : []) {
          const path = vault.resolve(linkName(p) ?? "");
          const c = path ? byChar.get(path) : undefined;
          if (c && Number.isFinite(it.from)) c.events!.push({ day: it.from, n: it.n });
        }
      }
      groups.set("Characters", [...byChar.values()]);
      list = [];
    }
    /** Languages: a lane for each family, and in it a row for each language, under the one it comes from. */
    if (mode === "languages") {
      const byPath = new Map(items.map((it) => [it.n.path, it]));
      for (const { path, family } of languageOrder(vault)) { const it = byPath.get(path); if (!it) continue; const k = vault.get(family)?.title ?? family; if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(it); }
      list = [];
    }
    for (const it of list) { const k = keyOf(it); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(it); }
    const keys = [...groups.keys()].sort((a, b) => (a === "session" ? 1 : b === "session" ? -1 : a.localeCompare(b)));
    // what is part of an open note goes under it, out of its own lane
    const kids = new Map<string, Item[]>(), claimed = new Set<string>(), away = new Map<string, Map<string, number>>();
    if (mode !== "characters" && mode !== "languages") {
      const inLanes = new Map(list.map((it) => [it.n.path, it]));
      const shut = (it: Item) => { const k = keyOf(it); return densityOf(k, groups.get(k)!.length) === "collapsed"; };
      const claim = (it: Item, above: Set<string>, home: Item) => {
        const mine: Item[] = [];
        for (const c of childrenOf.get(it.n.path) ?? []) {
          const ci = inLanes.get(c.n.path);
          if (!ci || above.has(c.n.path) || claimed.has(c.n.path)) continue;
          claimed.add(c.n.path);
          mine.push(ci);
          if (keyOf(ci) !== keyOf(home)) { const m = away.get(keyOf(ci)) ?? new Map<string, number>(); m.set(home.n.title, (m.get(home.n.title) ?? 0) + 1); away.set(keyOf(ci), m); }
          if (open.has(c.n.path) && !kids.has(c.n.path)) claim(ci, new Set([...above, c.n.path]), home);
        }
        if (mine.length) kids.set(it.n.path, mine);
      };
      // the outermost first, so an open battle in an open war is found under the war
      const roots = list.filter((it) => open.has(it.n.path) && childrenOf.has(it.n.path) && !shut(it)).sort((a, b) => (b.to - b.from) - (a.to - a.from));
      for (const it of roots) if (!claimed.has(it.n.path) && !kids.has(it.n.path)) claim(it, new Set([it.n.path]), it);
    }
    let y = TOP;
    const lanes: Lane[] = [];
    /** Items whose label is drawn (compact lanes leave out labels that don't fit). */
    const labelled = new Set<Item>();
    /** Where each note is: its row's top, and its lane. */
    const pos = new Map<string, { y: number; lane: string }>();
    let recur: Lane | null = null;
    if (recurring.length) {
      const dens: Density = density[laneId(RECURRING)] ?? "collapsed";
      recur = { key: RECURRING, label: "Recurring", y, rows: [], items: [], color: "#e9c46a", density: dens, count: recurring.length };
      recurring.forEach((n, i) => pos.set(n.path, { y: dens === "collapsed" ? y : y + HEAD + i * ROW, lane: RECURRING }));
      y += HEAD + (dens === "collapsed" ? STRIP : recurring.length * ROW) + 6;
    }
    for (const k of keys) {
      const its = groups.get(k)!, sessions = mode === "type" && vault.schemas.isA(k, "session"), gone = away.get(k);
      const awayText = gone && [...gone].map(([t, n]) => `${n} shown under ${t}`).join(" · ");
      const dens = mode === "languages" && !density[laneId(k)] ? "expanded" : densityOf(k, its.length);
      const label = mode === "type" ? vault.schemas.resolve(k)?.name ?? k : k;
      const color = mode === "type" ? colorOf(vault, k) : "#8b949e";
      if (dens === "collapsed") {
        for (const it of its) pos.set(it.n.path, { y, lane: k });
        lanes.push({ key: k, label, y, rows: [], items: its, color, density: dens });
        y += HEAD + STRIP + 6;
        continue;
      }
      type Row = { end: number; items: Item[]; groups: Map<string, number>; full?: boolean };
      const pack = (list: Item[], dens: Density): Row[] => {
      const rows: Row[] = [];
      for (const it of list) {
        const x0 = Number.isFinite(it.from) ? x(it.from) : -1e9;
        const groupValue = it.n.data["timeline-group"];
        const groupId = typeof groupValue === "string" && groupValue.trim() && vault.schemas.isA(it.n.type, "event") ? groupValue.trim() : undefined;
        let row = groupId ? rows.find((r) => r.groups.has(groupId)) : undefined;
        // sessions follow one another: one row
        if (sessions && !row) row = rows[0];
        if (!row && mode !== "characters" && mode !== "languages") row = rows.find((r) => r.end < x0 - 4);
        if (!row) { row = { end: -Infinity, items: [], groups: new Map() }; rows.push(row); }
        // A shared timeline-group makes instant events read as a sequence on one row.
        // Keep their source dates intact; only their visual markers are laid out adjacently.
        const visualX = groupId ? Math.max(x0, row.groups.get(groupId) ?? x0) : x0;
        if (groupId && it.instant) it.timelineX = visualX; else delete it.timelineX;
        const markEnd = Math.max(Number.isFinite(it.to) ? x(it.to + 1) : 1e9, visualX + (it.instant ? 14 : 4));
        // expanded lanes keep room for every label; compact ones only for the marker
        const x1 = dens === "compact" ? markEnd + 4 : Math.max(markEnd, visualX + (it.instant ? 14 : 4) + labelW(it) + 10);
        row.items.push(it);
        if (groupId) row.groups.set(groupId, x1);
        row.end = Math.max(row.end, x1);
      }
      return rows;
      };
      // open notes first, each with its parts in rows of their own under it
      const rows: Row[] = [], nests: Nest[] = [];
      const nest = (it: Item, depth: number) => {
        const from = rows.length, mine = kids.get(it.n.path)!, inner = mine.filter((c) => kids.has(c.n.path));
        rows.push({ end: 0, items: [it], groups: new Map(), full: true });
        rows.push(...pack(mine.filter((c) => !kids.has(c.n.path)), "expanded").map((r) => ({ ...r, full: true })));
        for (const c of inner) nest(c, depth + 1);
        nests.push({ item: it, from, to: rows.length - 1, depth });
      };
      const here = its.filter((it) => !claimed.has(it.n.path));
      for (const it of here) if (kids.has(it.n.path)) nest(it, 0);
      rows.push(...pack(here.filter((it) => !kids.has(it.n.path)), sessions ? "compact" : dens));
      rows.forEach((r, ri) => {
        for (const it of r.items) pos.set(it.n.path, { y: y + HEAD + ri * ROW, lane: k });
        if (r.full || (dens === "expanded" && !sessions)) { for (const it of r.items) labelled.add(it); return; }
        // compact: a label is drawn when it ends before the next marker on its row
        const byX = [...r.items].sort((a, b) => startX(a) - startX(b));
        byX.forEach((it, i) => {
          const next = byX[i + 1];
          const end = labelX(it) + labelW(it) + 4;
          if (!next || end < startX(next) - 2) labelled.add(it);
        });
      });
      lanes.push({ key: k, label, y, rows: rows.map((r) => r.items), items: its, color, density: dens, nests, away: awayText });
      y += HEAD + rows.length * ROW + (edits && mode !== "languages" ? ADD : 6);
    }
    return { lanes, height: y + 10, labelled, pos, recur, nested: new Set(kids.keys()) };
  }, [items, recurring, reigns, mode, custom, view, width, vault, density, open, childrenOf, !!edits]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** Where an item's marker starts, and where its label starts (sticky at the left edge for long bars). */
  function startX(it: Item) { return it.timelineX ?? (Number.isFinite(it.from) ? x(it.from) : -1e9); }
  function labelW(it: Item) { return it.label.length * CHAR_W + (childrenOf.has(it.n.path) ? CHEVRON : 0); }
  function labelX(it: Item) { return it.instant && !it.events ? startX(it) + 12 : Math.max(startX(it), 0) + 5; }

  // ---- axis ticks
  const ticks = useMemo(() => {
    const cal = cals.default;
    const out: { t: number; label: string; major: boolean }[] = [];
    const yearsVisible = (viewEnd - view.start) / year;
    if (yearsVisible > 3) {
      const step = niceStep(yearsVisible / Math.max(2, width / 110));
      const y0 = cal.fromWorld(view.start).year, y1 = cal.fromWorld(viewEnd).year;
      for (let yy = Math.ceil(y0 / step) * step; yy <= y1; yy += step) out.push({ t: cal.daysBeforeYear(yy) + (cal.def.epochOffset ?? 0), label: cals.format(cal.daysBeforeYear(yy) + (cal.def.epochOffset ?? 0), "year"), major: yy % (step * 5) === 0 });
    } else if ((viewEnd - view.start) > 40) {
      let t = cals.floor(view.start, "month");
      const every = Math.max(1, Math.ceil(((viewEnd - view.start) / (year / cal.regularMonths)) / Math.max(2, width / 90)));
      for (let k = 0; t <= viewEnd && k < 400; k++) {
        const d = cal.fromWorld(t);
        if (k % every === 0) out.push({ t, label: d.month === 0 ? cals.format(t, "month") : cal.def.months[d.month].name, major: d.month === 0 });
        t = cals.add(t, 1, "month");
      }
    } else {
      const every = Math.max(1, Math.ceil((viewEnd - view.start) / Math.max(2, width / 60)));
      for (let t = Math.ceil(view.start); t <= viewEnd; t++) {
        const d = cal.fromWorld(t);
        if (d.day === 1 || (t - Math.ceil(view.start)) % every === 0) out.push({ t, label: d.day === 1 ? cals.format(t, "month") : String(d.day), major: d.day === 1 });
      }
    }
    return out;
  }, [view, width, cals, year, viewEnd]);

  // ---- keeping things in view
  // the cursor: when it leaves the view (stepping, playing, a typed date), page to it
  // back where it was left, unless the date changed meanwhile
  const paged = useRef<Cursor>(null), back = useRef(fitted.current && readJSON<{ cursor?: Cursor }>(viewKey)?.cursor === cursor);
  if (back.current) { back.current = false; paged.current = cursor; }
  useEffect(() => {
    if (cursor === null || dragging.current || width <= 0 || paged.current === cursor) return;   // not because the panel got another size
    paged.current = cursor;
    setView((v) => {
      const span = width * v.dpp;
      if (cursor < v.start) return { ...v, start: cursor - span * 0.9 };
      if (cursor > v.start + span) return { ...v, start: cursor - span * 0.1 };
      return v;
    });
  }, [cursor, width]);

  /** Scroll a note into view; with `zoom`, also zoom out so all of its span fits. */
  const pendingScroll = useRef<string | null>(null);
  const reveal = (path: string, zoom: boolean, quiet = false) => {
    const it = items.find((i) => i.n.path === path) ?? reigns.find((i) => i.n.path === path);
    if (!it && width > 0 && recurring.some((n) => n.path === path)) {
      // a repeating note: go to its next time, close enough to see its days
      const next = nextLabel(vault, vault.get(path)!, cursor);
      if (next) setView((v) => {
        const dpp = zoom ? Math.min(v.dpp, (year * 2) / width) : v.dpp, span = width * dpp;
        return !zoom && next.day >= v.start && next.day <= v.start + span ? v : { dpp, start: next.day - span / 2 };
      });
      pendingScroll.current = path;
      if (!quiet) setFlash(path);
      return;
    }
    if (!it || width <= 0) return;
    const a = Number.isFinite(it.from) ? it.from : it.to;
    if (!Number.isFinite(a)) return;
    const b = Number.isFinite(it.to) ? it.to + 1 : a + 1;
    setView((v) => {
      const span = width * v.dpp;
      if (zoom && b - a > span * 0.8) { const dpp = Math.min(year * 20, ((b - a) * 1.25) / width); return { start: (a + b) / 2 - (dpp * width) / 2, dpp }; }
      if (a >= v.start && a <= v.start + span) return v;   // its start is already in view
      return { ...v, start: b - a > span ? a - span * 0.1 : (a + b) / 2 - span / 2 };
    });
    pendingScroll.current = path;
    if (!quiet) setFlash(path);
  };
  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(id);
  }, [flash]);
  // "Show on timeline": only a fresh request (the timeline remounts when the view changes back)
  useEffect(() => { if (focus && Date.now() - focus.nonce < 3000) reveal(focus.path, true); }, [focus?.nonce]);   // eslint-disable-line react-hooks/exhaustive-deps
  // a note selected elsewhere (list, map, Go to…): bring it into view; not the timeline's own clicks
  const ownSelect = useRef<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current && selected && selected !== ownSelect.current) reveal(selected, false);
    mounted.current = true;
    ownSelect.current = null;
  }, [selected]);   // eslint-disable-line react-hooks/exhaustive-deps
  const select = (path: string) => { ownSelect.current = path; onSelect(path); };
  // after the layout has moved: scroll the lanes to the note's row, opening its lane if it's collapsed
  useEffect(() => {
    const path = pendingScroll.current;
    if (!path) return;
    const p = layout.pos.get(path);
    if (!p) { pendingScroll.current = null; return; }
    const lane = p.lane === RECURRING ? layout.recur : layout.lanes.find((l) => l.key === p.lane);
    if (lane?.density === "collapsed") { setLane(lane.key, lane.key === RECURRING ? "expanded" : "compact"); return; }
    pendingScroll.current = null;
    const el = host.current;
    if (el && (p.y < el.scrollTop || p.y + ROW > el.scrollTop + el.clientHeight)) el.scrollTo({ top: Math.max(0, p.y - el.clientHeight / 3), behavior: "smooth" });
  });

  // ---- interaction
  const svgX = (e: { clientX: number }) => e.clientX - host.current!.getBoundingClientRect().left;
  /** Down the lanes, wherever they are scrolled to. */
  const laneY = (e: { clientY: number }) => { const el = host.current!; return e.clientY - el.getBoundingClientRect().top + el.scrollTop; };
  const zoomAt = (px: number, f: number) => setView((v) => {
    const dpp = Math.min(year * 20, Math.max(0.01, v.dpp * f));
    const t = v.start + px * v.dpp;
    return { start: t - px * dpp, dpp };
  });
  const fit = () => setView({ start: range[0], dpp: (range[1] - range[0]) / Math.max(100, width) });
  // the wheel zooms, as on the map; with Shift, or sideways, it goes through time; over the lanes' names it scrolls
  const scrolled = useRef(0);
  const onWheel = useRef<(e: WheelEvent) => void>(() => {});
  onWheel.current = (e) => {
    const el = host.current;
    if (!el) return;
    if (!e.ctrlKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) { e.preventDefault(); const d = e.deltaX || e.deltaY; setView((v) => ({ ...v, start: v.start + d * v.dpp })); return; }
    const over = e.target as Element, now = performance.now();
    // once scrolling, the lanes that come under the pointer don't turn it into a zoom
    if (!e.ctrlKey && !e.altKey && el.contains(over) && el.scrollHeight > el.clientHeight && (over.closest(".tl-lane-head") || now - scrolled.current < 350)) { scrolled.current = now; return; }
    if (over.closest(".tl-card")) return;
    e.preventDefault();
    zoomAt(svgX(e), Math.exp(Math.max(-100, Math.min(100, e.deltaY)) * (e.ctrlKey && Math.abs(e.deltaY) < 50 ? 0.01 : 0.0022)));
  };
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    // not React's: it can't keep the browser from zooming the page
    const f = (e: WheelEvent) => onWheel.current(e);
    el.addEventListener("wheel", f, { passive: false });
    return () => el.removeEventListener("wheel", f);
  }, [mode === "sessions"]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** What a drag would write, for each note it moves: worked out while dragging, so what is seen is what is saved. */
  const planOf = (d: Drag): { path: string; start?: string; end?: string; offset?: DateOffset }[] => {
    const n = d.path ? vault.get(d.path) : undefined;
    if (!n || Math.abs(d.x - d.x0) < 3) return [];
    const t = vault.time.noteTime(n), days = (d.x - d.x0) * view.dpp, ref = t.start ?? t.end;
    const read = (s: string) => { const r = cals.parse(s, t.calendar); return "error" in r ? null : r; };
    if (d.kind === "move") {
      if (!ref) return [];
      const offset = offsetFor(ref, days);
      return (chosen.has(n.path) ? [...chosen] : [n.path]).flatMap((path) => {
        const m = vault.get(path), mt = m && vault.time.noteTime(m);
        return mt?.dated ? [{ path, start: mt.start && moveDate(cals, mt.start, offset), end: mt.end && moveDate(cals, mt.end, offset), offset }] : [];
      });
    }
    if (d.kind === "start") {
      let start = t.start ? moveDate(cals, t.start, offsetFor(t.start, days)) : cals.fc(tAt(d.x), zoomPrecision, t.calendar);
      if (t.end && (read(start)?.from ?? 0) > t.end.to) start = cals.fc(t.end.from, t.start?.precision ?? t.end.precision, t.calendar);
      return [{ path: n.path, start }];
    }
    if (d.kind === "end") {
      let end = t.end ? moveDate(cals, t.end, offsetFor(t.end, days)) : cals.fc(tAt(d.x), t.start?.precision ?? zoomPrecision, t.calendar);
      const same = t.start && moveDate(cals, t.start, { n: 0, unit: "day" });
      if (t.start && (read(end)?.to ?? 0) < t.start.from) end = t.end ? cals.fc(t.start.from, t.end.precision, t.calendar) : same!;
      return !t.end && end === same ? [] : [{ path: n.path, end }];
    }
    return [];
  };
  /** The notes being dragged, where they would land. */
  const landing = useMemo(() => {
    const out = new Map<string, Pick<Item, "from" | "to" | "start" | "end" | "instant"> & { words: string }>();
    if (!drag || !["move", "start", "end"].includes(drag.kind)) return out;
    for (const pl of planOf(drag)) {
      const n = vault.get(pl.path)!, t = vault.time.noteTime(n);
      const read = (s: string | undefined, was: DateValue | undefined) => { if (s === undefined) return was; const r = cals.parse(s, t.calendar, was?.approximate ?? t.start?.approximate); return "error" in r ? was : r; };
      const start = read(pl.start, t.start), end = read(pl.end, t.end);
      const far = (o: DateOffset) => (o.unit === "day" && Math.abs(o.n) > 45 ? (o.n < 0 ? "−" : "+") + spanLength(cals, 0, Math.abs(o.n) - 1) : offsetWords(o));
      const say = (d: DateValue) => (d.approximate ? "c. " : "") + d.calendar.formatLong(d.parsed.date, d.precision);
      const off = pl.offset ?? (drag.kind === "start" && t.start && start ? offsetFor(t.start, start.from - t.start.from) : t.end && end ? offsetFor(t.end, end.from - t.end.from) : undefined);
      out.set(pl.path, {
        start, end, from: start ? start.from : -Infinity, to: end ? end.to : t.history && start ? start.to : Infinity, instant: !!start && t.history && !end,
        words: [start && say(start), end && say(end)].filter(Boolean).join(" → ") + (off?.n ? ` (${far(off)})` : ""),
      });
    }
    return out;
  }, [drag, view, vault, version, chosen]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- making history: the lane says what it is about
  const link = (name: string) => `[[${name}]]`;
  const about = (lane: Lane, row?: string): Omit<NewHistory, "from"> => {
    const none = (word: string) => lane.key.startsWith(word), kind = { suggest: ["event", "battle", "war", "journey", "session"].filter((t) => vault.schemas.has(t)) };
    if (mode === "type") return { type: lane.key };
    if (mode === "region") return { ...kind, props: none("No region") ? {} : { region: link(lane.key) } };
    if (mode === "faction") return { ...kind, props: none("No faction") ? {} : { participants: [link(lane.key)] } };
    if (mode === "part-of") {
      if (none("Not part of")) return kind;
      const parts = partTypes(vault, vault.typeOf(lane.key) ?? "event");
      return { type: parts[0], suggest: parts, props: { "part-of": link(lane.key) } };
    }
    if (mode === "characters") { const who = row ?? (lane.items.some((it) => it.n.path === selected) ? selected : undefined); return { ...kind, props: who ? { participants: [link(vault.get(who)!.title)] } : {} }; }
    const key = custom.trim(), v = lane.items[0]?.n.data[key];
    if (!key) return { type: lane.key };
    return { ...kind, props: v === undefined || v === null ? {} : { [key]: Array.isArray(v) ? v.slice(0, 1) : v } };
  };
  const canCreate = !!edits && mode !== "languages";
  const middle = () => Math.floor(cursor !== null && cursor >= view.start && cursor <= viewEnd ? cursor : (view.start + viewEnd) / 2);

  const commit = async (d: Drag) => {
    if (!edits) return;
    const far = Math.abs(d.x - d.x0) >= 3, days = (d.x - d.x0) * view.dpp;
    if (d.kind === "create") {
      const lane = layout.lanes.find((l) => l.key === d.group);
      if (!far || !lane) return;
      const from = cals.fc(Math.min(tAt(d.x0), tAt(d.x)), zoomPrecision), to = cals.fc(Math.max(tAt(d.x0), tAt(d.x)), zoomPrecision);
      edits.create({ ...about(lane, d.row), from, ...(to !== from && { to }) });
    } else if (d.kind === "era" && far) {
      const e = eras[d.index!];
      await edits.run(`Begin ${e.name} in ${eraYear(d)}`, [moveEra(vault, d.index!, eraYear(d))]);
    } else if (d.kind === "mark" && far) {
      const was = cals.parse(d.name === undefined ? vault.config.present : vault.config.bookmarks[d.name]);
      if ("error" in was) return;
      const date = moveDate(cals, was, offsetFor(was, days));
      await edits.run(d.name === undefined ? `Set the present to ${date}` : `Move the bookmark ${d.name}`, [d.name === undefined ? setConfigKey(vault, ["present"], date) : editBookmark(vault, d.name, { name: d.name, date })]);
    } else if (d.kind === "move" || d.kind === "start" || d.kind === "end") {
      const plan = planOf(d), ms = plan.flatMap((pl): Mutation[] => {
        const n = vault.get(pl.path)!, t = vault.time.noteTime(n), still = (v: DateValue | undefined, s: string) => !!v && moveDate(cals, v, { n: 0, unit: "day" }) === s;
        return [
          ...(pl.start !== undefined && !still(t.start, pl.start) ? [{ kind: "setProperty" as const, path: n.path, key: startKeyOf(n), value: pl.start }] : []),
          ...(pl.end !== undefined && !still(t.end, pl.end) ? [{ kind: "setProperty" as const, path: n.path, key: "fc-end", value: pl.end }] : []),
        ];
      });
      if (!ms.length) return;
      const what = plan.length > 1 ? `${plan.length} notes` : vault.get(plan[0].path)!.title;
      await edits.move(`${d.kind === "move" ? "Move" : "Resize"} ${what} on the timeline`, ms, d.kind === "move" && plan.length === 1 && !d.alone && plan[0].offset ? { path: plan[0].path, offset: plan[0].offset } : undefined);
    }
  };
  /** The year a dragged era would begin in. */
  const eraYear = (d: Drag) => { const e = eras[d.index!], [lo, hi] = eraLimits(eras, d.index!), at = cals.default.daysBeforeYear(e.fromYear) + (d.x - d.x0) * view.dpp; return Math.max(lo, Math.min(hi, cals.default.fromWorld(at + year / 2).year)); };

  const down = (e: React.PointerEvent, kind: DragKind, extra: Partial<Drag> = {}) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    // the drawing keeps the pointer, not the mark: that one is drawn anew when it gets an end
    ((e.currentTarget as Element).closest("svg") ?? e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const px = svgX(e), y = laneY(e);
    setHover(null);
    setDrag({ kind, x0: px, x: px, y0: y, y, start0: view.start, scroll0: host.current?.scrollTop, ...extra });
    if (kind === "cursor") onCursor(tAt(px));
  };
  /** A press on a note: a click selects it, a drag moves it; Alt pulls an end out of an event with one date. */
  const downItem = (e: React.PointerEvent, it: Item) => down(e, edits ? (e.altKey && it.instant ? "end" : "move") : "pan", { path: it.n.path, alone: e.altKey, add: e.shiftKey });
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const px = svgX(e), y = laneY(e);
    if (drag.kind === "pan") {
      setView((v) => ({ ...v, start: drag.start0! - (px - drag.x0) * v.dpp }));
      const el = host.current!, r = el.getBoundingClientRect();
      el.scrollTop = drag.scroll0! - ((e.clientY - r.top + drag.scroll0!) - drag.y0);
    }
    if (drag.kind === "cursor") onCursor(tAt(px));
    setDrag({ ...drag, x: px, y });
  };
  const up = (e: React.PointerEvent) => {
    // where it was let go, which a fast drag has not drawn yet
    const d = drag && { ...drag, x: svgX(e), y: laneY(e) };
    setDrag(null);
    if (!d) return;
    const still = Math.abs(d.x - d.x0) < 3 && Math.abs(d.y - d.y0) < 3;
    if (still && d.path) {
      if (d.add) { const next = new Set(chosen); if (!next.delete(d.path)) next.add(d.path); setPicked(next); }
      else { setPicked(new Set([d.path])); select(d.path); }
      host.current?.focus({ preventScroll: true });
      return;
    }
    if (d.kind === "mark" && still) { const m = marks.find((x) => x.key === (d.name ?? "present")); if (m) onCursor(m.day); return; }
    if (d.kind === "select") {
      const [xa, xb] = [Math.min(d.x0, d.x), Math.max(d.x0, d.x)], [ya, yb] = [Math.min(d.y0, d.y), Math.max(d.y0, d.y)];
      const hit = layout.lanes.filter((l) => l.density !== "collapsed").flatMap((l) => l.rows.flat()).filter((it) => {
        const p = layout.pos.get(it.n.path)!, a = startX(it), b = Math.max(a + 10, Number.isFinite(it.to) ? x(it.to + 1) : width);
        return p.y + ROW > ya && p.y < yb && b >= xa && a <= xb;
      }).map((it) => it.n.path);
      if (!hit.length) return;
      setPicked(new Set(hit));
      host.current?.focus({ preventScroll: true });
      return;
    }
    void commit(d);
  };

  // ---- the menus of a right click
  const showMenu = (e: React.MouseEvent, label: string, items: MenuItem[]) => {
    e.preventDefault(); e.stopPropagation();
    setHover(null); setDrag(null);
    if (items.length) setMenu({ at: { x: e.clientX, y: e.clientY }, doc: (e.target as Element).ownerDocument, label, items });
  };
  const itemMenu = (path: string): MenuItem[] => {
    const n = vault.get(path)!, t = vault.time.noteTime(n), many = chosen.has(path) && chosen.size > 1 ? [...chosen].filter((p) => vault.get(p)) : null;
    if (!edits) return [];
    if (many) return [
      { label: `${many.length} notes`, heading: true },
      { label: "Shift dates…", testid: "tl-shift", onClick: () => edits.setShifting({ paths: many }) },
      { label: "Set a property…", onClick: () => edits.setProperty(many) }, SEP,
      { label: `Delete ${many.length} notes`, hint: "Delete", onClick: () => void edits.trash(many) },
    ];
    const set = (label: string, ms: Mutation[]) => void edits.move(label, ms);
    const at = cursor === null ? null : Math.floor(cursor), kids = childrenOf.has(path), approx = n.data["date-precision"] === "approximate", locked = n.errors.length > 0;
    return [
      { label: "Open", hint: "Enter", onClick: () => edits.open(path) },
      { label: "Open in Text view", onClick: () => edits.openText(path) },
      { label: "Show on map", disabled: !vault.time.placeAt(n, cursor) && !n.place, onClick: () => edits.showOnMap(path) },
      ...(kids ? [{ label: open.has(path) ? "Put its parts back in their lanes" : "Show its parts under it", testid: "tl-parts", onClick: () => toggleOpen(path) }] : []),
      SEP,
      { label: "Move cursor here", disabled: !Number.isFinite(t.from), onClick: () => onCursor(t.from) },
      { label: "Set date to cursor", testid: "tl-to-cursor", disabled: at === null || t.recurring || locked, title: "Its start goes to the cursor's date, and its end as far with it", onClick: () => {
        const start = t.start ? moveDate(cals, t.start, offsetFor(t.start, at! - t.start.from)) : cals.fc(at!, zoomPrecision, t.calendar), r = cals.parse(start, t.calendar);
        const by = t.start && !("error" in r) ? r.from - t.start.from : 0;
        set(`Set the date of ${n.title}`, [{ kind: "setProperty", path, key: startKeyOf(n), value: start }, ...(t.end && t.start ? [{ kind: "setProperty" as const, path, key: "fc-end", value: moveDate(cals, t.end, offsetFor(t.end, by)) }] : [])]);
      } },
      ...(t.end && t.start ? [{ label: t.history ? "Make it a single date" : "Take out its end", testid: "tl-single", disabled: locked, onClick: () => set(`Take out the end of ${n.title}`, [{ kind: "deleteProperty", path, key: "fc-end" }]) }]
        : t.start ? [{ label: "Add an end", testid: "tl-add-end", disabled: locked, title: "Drag it to where it belongs", onClick: () => set(`Add an end to ${n.title}`, [{ kind: "setProperty", path, key: "fc-end", value: moveDate(cals, t.start!, { n: 1, unit: t.start!.precision }) }]) }] : []),
      ...(t.dated ? [{ label: "Approximate (c.)", testid: "tl-approx", checked: approx, disabled: locked, onClick: () => set(approx ? `The date of ${n.title} is exact` : `The date of ${n.title} is approximate`, [approx ? { kind: "deleteProperty", path, key: "date-precision" } : { kind: "setProperty", path, key: "date-precision", value: "approximate" }]) }] : []),
      ...(t.start ? [{ label: "Date it relative to another note…", disabled: locked, onClick: () => edits.setAnchoring(path) }] : []),
      { label: "Shift dates…", testid: "tl-shift", disabled: locked, onClick: () => edits.setShifting({ paths: [path] }) },
      SEP,
      { label: "Duplicate…", testid: "tl-duplicate", title: "A new note like it, at the cursor's date", onClick: () => edits.duplicate(path, at) },
      { label: "Delete", hint: "Delete", testid: "tl-delete", onClick: () => void edits.trash(path) },
    ];
  };
  const axisMenu = (e: React.MouseEvent): MenuItem[] => {
    const day = Math.floor(tAt(svgX(e))), y = cals.default.fromWorld(day).year, at = cals.format(day, zoomPrecision);
    if (!edits) return [];
    return [
      { label: at, heading: true },
      { label: "Move cursor here", onClick: () => onCursor(day) },
      { label: "Set present to this date", testid: "axis-present", onClick: () => edits.setPresent(day) },
      { label: "Bookmark this date…", testid: "axis-bookmark", onClick: () => void edits.addBookmark(day) },
      { label: "Manage bookmarks…", onClick: () => edits.setBookmarksOpen(true) }, SEP,
      { label: `New era from ${cals.default.formatLong({ year: y, month: 0, day: 1 }, "year")}…`, testid: "axis-era", disabled: !canEditEras(vault), title: canEditEras(vault) ? "It lasts until the era that is there now would have ended" : "Make a calendar for this world first (World, Calendars)", onClick: () => void newEra(y) },
    ];
  };
  const newEra = async (y: number) => {
    const name = await askText({ title: `New era from ${y}`, placeholder: "The Long Peace", ok: "Create", check: () => (eras.some((x) => x.fromYear === y) ? "An era begins in this year already." : undefined) });
    const m = name && addEra(vault, y, name);
    if (m) await edits!.run(`New era ${name}`, [m]);
  };
  const eraMenu = (i: number): MenuItem[] => [
    { label: `${eras[i].name}: an era of ${cals.default.name}`, heading: true },
    ...(eras[i].fromYear > -1e8 ? [{ label: "Move cursor to its start", onClick: () => onCursor(cals.default.toWorld({ year: eras[i].fromYear, month: 0, day: 1 })) }] : []),
    ...(edits ? [
      { label: "Rename…", testid: "era-rename", disabled: !canEditEras(vault), onClick: () => void askText({ title: `Rename ${eras[i].name}`, value: eras[i].name, ok: "Rename" }).then((name) => { if (name && name !== eras[i].name) void edits.run(`Rename the era ${eras[i].name} to ${name}`, [renameEra(vault, i, name)]); }) },
      { label: "Edit in Calendars…", onClick: edits.calendars },
    ] : []),
  ];

  // ---- the keyboard: between notes, and moving the one that is selected
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const rows = [...(layout.recur && layout.recur.density !== "collapsed" ? recurring.map((n) => [n.path]) : []), ...layout.lanes.filter((l) => l.density !== "collapsed").flatMap((l) => l.rows.map((r) => r.map((it) => it.n.path)))];
    if (!rows.length) return;
    const ri = rows.findIndex((r) => lead && r.includes(lead)), it = items.find((i) => i.n.path === lead);
    const go = (path: string | undefined) => { if (!path) return false; e.preventDefault(); e.stopPropagation(); setPicked(new Set([path])); select(path); reveal(path, false, true); return true; };
    const mine = () => { e.preventDefault(); e.stopPropagation(); };
    if (ri < 0) { if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "ArrowRight" || e.key === "ArrowLeft") go(rows[0][0]); return; }
    const row = rows[ri], ci = row.indexOf(lead!);
    if (e.key === "Tab") { const flat = rows.flat(), i = flat.indexOf(lead!); go(flat[i + (e.shiftKey ? -1 : 1)]); return; }   // past the last one, Tab goes on out of the timeline
    if (e.key === "Escape") { mine(); setPicked(new Set()); onSelect(null); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const next = rows[ri + (e.key === "ArrowDown" ? 1 : -1)], from = it?.from ?? 0;
      mine();
      if (next) go([...next].sort((a, b) => Math.abs((items.find((i) => i.n.path === a)?.from ?? 0) - from) - Math.abs((items.find((i) => i.n.path === b)?.from ?? 0) - from))[0]);
      return;
    }
    if (e.key === "Enter") { mine(); if (edits) edits.open(lead!); return; }
    if (!edits) return;
    if (e.key === "Delete") { mine(); void edits.trash([...chosen]); return; }
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && it && ci >= 0) {
      mine();
      const n = e.key === "ArrowRight" ? 1 : -1, t = vault.time.noteTime(it.n), ref = e.shiftKey ? t.end ?? t.start : t.start ?? t.end;
      if (!ref || (e.shiftKey && !t.history && !t.end)) return;
      const offset: DateOffset = { n, unit: ref.precision };
      if (e.shiftKey) {
        const value = moveDate(cals, ref, offset), r = cals.parse(value, t.calendar);
        if ("error" in r || (t.start && r.to < t.start.from) || (!t.end && n < 0)) return;
        void edits.move(`Move the end of ${it.n.title}`, [{ kind: "setProperty", path: it.n.path, key: "fc-end", value }]);
        return;
      }
      const ms = [...chosen].flatMap((path): Mutation[] => {
        const m = vault.get(path), mt = m && vault.time.noteTime(m);
        return !mt ? [] : [...(mt.start ? [{ kind: "setProperty" as const, path, key: startKeyOf(m), value: moveDate(cals, mt.start, offset) }] : []), ...(mt.end ? [{ kind: "setProperty" as const, path, key: "fc-end", value: moveDate(cals, mt.end, offset) }] : [])];
      });
      void edits.move(`Move ${chosen.size > 1 ? `${chosen.size} notes` : it.n.title} ${offsetWords(offset)}`, ms, chosen.size === 1 ? { path: it.n.path, offset } : undefined);
    }
  };

  // ---- the card of a note under the pointer
  const hoverTimer = useRef(0);
  const enter = (e: React.PointerEvent, path: string) => {
    if (drag || menu) return;
    window.clearTimeout(hoverTimer.current);
    const r = e.currentTarget.getBoundingClientRect(), b = body.current!.getBoundingClientRect(), px = e.clientX - b.left;
    hoverTimer.current = window.setTimeout(() => setHover({ path, x: px, y: r.bottom - b.top, top: r.top - b.top }), 180);
  };
  const leave = () => { window.clearTimeout(hoverTimer.current); hoverTimer.current = window.setTimeout(() => setHover(null), 220); };
  const stay = () => window.clearTimeout(hoverTimer.current);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  useEffect(() => setHover(null), [view]);

  // ---- notes dropped on it: the undated ones from below, or any from the Explorer
  const dropDate = (px: number) => cals.fc(tAt(px), zoomPrecision);
  const onDrop = (e: React.DragEvent) => {
    const path = e.dataTransfer.getData(NOTE_DRAG_TYPE), n = vault.get(path);
    setDropAt(null);
    if (!n || !edits) return;
    e.preventDefault();
    const t = vault.time.noteTime(n);
    if (t.dated || t.recurring) { setPicked(new Set([path])); select(path); reveal(path, false); return; }   // it has a place already: show it
    const r = cals.parse(dropDate(svgX(e)));
    if ("error" in r) return;
    void edits.move(`Date ${n.title}`, [{ kind: "setProperty", path, key: startKeyOf(n), value: cals.fc(r.from, r.precision, t.calendar) }]);
    setPicked(new Set([path])); select(path);
  };
  const dragOver = (e: React.DragEvent) => { if (edits && e.dataTransfer.types.includes(NOTE_DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setDropAt(svgX(e)); } };

  /** The world's present, the last session and the bookmarks, as flags on the axis. */
  const marks = useMemo(() => vault.bookmarks().map((b) => ({ ...b, key: b.kind === "present" ? "present" : b.name })), [vault, version]);
  const eras = cals.default.def.eras ?? [];

  // ---- render helpers
  const flagged = (it: Item) => issues?.get(it.n.path);
  /** The ▸ that shows a note's parts under it, before its name. */
  const chevron = (it: Item, cx: number, cy: number) => childrenOf.has(it.n.path) && mode !== "characters" && mode !== "languages" && (
    <text x={cx} y={cy} className="tl-label tl-open" role="button" aria-label={`${open.has(it.n.path) ? "Put away" : "Show"} the parts of ${it.n.title}`} data-testid="tl-open"
      onPointerDown={(e) => { if (e.button === 0) { e.stopPropagation(); toggleOpen(it.n.path); } }}>{open.has(it.n.path) ? "▾" : "▸"}</text>
  );
  const bar = (was: Item, y: number) => {
    const land = landing.get(was.n.path), it: Item = land ? { ...was, ...land, timelineX: undefined } : was;
    const sel = chosen.has(it.n.path);
    const cls = "tl-item" + (sel ? " sel" : "") + (flash === it.n.path ? " flash" : "") + (edits ? "" : " still");
    // an open start is drawn from just off the left edge (huge coordinates don't render)
    const x0 = it.timelineX === undefined && !Number.isFinite(it.from) ? -20 : startX(it);
    const x1 = Number.isFinite(it.to) ? x(it.to + 1) : width + 20;
    const h = ROW - 8, top = y + 4;
    const coarse = !!it.start && it.start.precision !== "day";
    const showLabel = layout.labelled.has(was);
    const kids = childrenOf.has(it.n.path) && mode !== "characters" && mode !== "languages" ? CHEVRON : 0;
    const bad = flagged(it);
    const common = {
      className: cls, "data-path": it.n.path, id: itemId(it.n.path), role: "button", "aria-label": `${it.n.title}, ${(it.instant && coarse ? "sometime in " : "") + spanLabel(vault, it.n)}${bad ? `, ${bad.length} contradiction${bad.length === 1 ? "" : "s"}` : ""}`,
      onPointerEnter: (e: React.PointerEvent) => enter(e, it.n.path), onPointerLeave: leave,
      onContextMenu: (e: React.MouseEvent) => { if (!edits) return; if (!chosen.has(it.n.path)) setPicked(new Set([it.n.path])); showMenu(e, it.n.title, itemMenu(it.n.path)); },
      "data-hint": !edits ? "" : it.instant ? "Drag to move · Alt+drag to give it an end · right-click for more" : "Drag to move, its ends to resize · Shift+click to select more · right-click for more",
    };
    if (it.instant && !it.events) {
      const cx = x0;
      // a date coarser than a day: the month or year it falls in, as a faint halo after the marker
      const halo = coarse ? { a: x(it.start!.from), b: x(it.start!.to + 1) } : null;
      const right = Math.max(cx + h, halo?.b ?? cx, showLabel ? labelX(it) + labelW(it) : cx);
      if (right < 0 || cx - h > width) return null;
      return (
        <g key={it.n.path} {...common} onPointerDown={(e) => downItem(e, was)}>
          {halo && halo.b - halo.a > 2 && <>
            <rect x={halo.a} y={top + 2} width={halo.b - halo.a} height={h - 4} rx={2} fill={it.color} opacity={0.18} />
            <rect x={halo.a} y={top + h - 3} width={halo.b - halo.a} height={1.5} fill={it.color} opacity={0.6} />
          </>}
          <path d={`M${cx} ${top} l${h / 2} ${h / 2} l${-h / 2} ${h / 2} l${-h / 2} ${-h / 2} z`} fill={it.color} stroke={sel ? "#fff" : "#1b1f24"} strokeWidth={sel ? 2 : 1} />
          {bad && <text x={cx} y={top + h - 3} textAnchor="middle" className="tl-warn" data-testid="tl-warn">⚠</text>}
          {showLabel && kids > 0 && chevron(it, cx + h / 2 + 4, top + h / 2 + 4)}
          {showLabel && <text x={cx + h / 2 + 4 + kids} y={top + h / 2 + 4} className="tl-label hit">{it.label}</text>}
          {edits && sel && chosen.size === 1 && it.start && <rect x={cx + h / 2 - 1} y={top + 1} width={5} height={h - 2} rx={1.5} className="tl-grip" data-testid="tl-pull" data-hint="Drag to give it an end" onPointerDown={(e) => down(e, "end", { path: it.n.path })} />}
        </g>
      );
    }
    if (x1 < 0 || x0 > width) return null;   // entirely outside the view
    const w = Math.max(3, x1 - x0);
    const gid = "g" + it.n.path.replace(/[^\w]/g, "_");
    const fuzzyStart = it.start && it.start.precision !== "day" ? Math.max(0, x(it.start.to + 1) - x(it.start.from)) : 0;
    const fuzzyEnd = it.end && it.end.precision !== "day" ? Math.max(0, x(it.end.to + 1) - x(it.end.from)) : 0;
    const approx = it.start?.approximate || it.end?.approximate;
    const fill = fuzzyStart || fuzzyEnd ? `url(#${gid})` : it.color;
    const fs = Math.min(0.45, fuzzyStart / w), fe = Math.min(0.45, fuzzyEnd / w);
    // a bar that starts before the view keeps its label at the left edge, clipped to the bar
    const sticky = x0 < 0;
    // on a bar too short to hold its two grips they stand beside it, and its name moves it too
    const tight = w < 16;
    const cy = Math.max(x0, 0) + (tight && edits ? w + 9 : 5) + (bad ? CHEVRON : 0), lx = cy + kids;
    const label = !showLabel ? null : sticky
      ? <svg x={0} y={top} width={Math.max(0, x1 - 4)} height={h} overflow="hidden" pointerEvents="none"><text x={lx} y={h / 2 + 4} className="tl-label">{it.label}</text></svg>
      : <text x={lx} y={top + h / 2 + 4} className={"tl-label" + (tight ? " hit" : "")} pointerEvents={tight ? undefined : "none"} onPointerDown={tight ? (e) => downItem(e, was) : undefined}>{it.label}</text>;
    return (
      <g key={it.n.path} {...common}>
        {(fuzzyStart > 0 || fuzzyEnd > 0) && (
          <defs>
            <linearGradient id={gid} x1="0" x2="1">
              <stop offset="0" stopColor={it.color} stopOpacity={fuzzyStart ? 0.1 : 1} />
              <stop offset={fs} stopColor={it.color} stopOpacity={1} />
              <stop offset={1 - fe} stopColor={it.color} stopOpacity={1} />
              <stop offset="1" stopColor={it.color} stopOpacity={fuzzyEnd ? 0.1 : 1} />
            </linearGradient>
          </defs>
        )}
        <rect x={x0} y={top} width={w} height={h} rx={3} fill={fill} opacity={it.events ? 0.35 : 0.85} stroke={sel ? "#fff" : "none"} strokeWidth={2}
          onPointerDown={(e) => downItem(e, was)} />
        {approx && <rect x={x0} y={top} width={w} height={h} rx={3} fill="url(#tl-hatch)" pointerEvents="none" />}
        {!Number.isFinite(it.to) && <path d={`M${Math.min(width - 2, x1 - 14)} ${top + h / 2} l8 -5 v10 z`} fill="#fff" opacity={0.5} pointerEvents="none" />}
        {it.ticks.map((tk, k) => (
          <rect key={k} x={x(tk.day) - 1} y={top - 2} width={2.5} height={h + 4} fill="#fff" opacity={0.9}><title>{tk.text}</title></rect>
        ))}
        {it.marks?.map((m, k) => m.kind === "change"
          ? <circle key={"m" + k} cx={x(m.day)} cy={top + h - 4} r={2.6} fill="#fff" stroke="#1b1f24" strokeWidth={0.8} data-testid="tl-change"><title>{m.text}</title></circle>
          : m.kind === "split" ? <path key={"m" + k} d={`M${x(m.day)} ${top + h / 2 - 5} l5 5 l-5 5 l-5 -5 z`} fill={languageIndex(vault).byPath.get(m.to!)?.color ?? "#fff"} stroke="#fff" strokeWidth={1.2} onPointerDown={(e) => { e.stopPropagation(); select(m.to!); }} data-testid="tl-split"><title>{m.text}, {cals.format(m.day, "year")}</title></path> : null)}
        {it.events?.map((ev, k) => (
          <path key={k} d={`M${x(ev.day)} ${top + 1} l${(h - 2) / 2} ${(h - 2) / 2} l${-(h - 2) / 2} ${(h - 2) / 2} l${-(h - 2) / 2} ${-(h - 2) / 2} z`} fill={colorOf(vault, ev.n.type)} stroke="#1b1f24"
            onPointerDown={(e) => { e.stopPropagation(); select(ev.n.path); }}><title>{ev.n.title} · {spanLabel(vault, ev.n)}</title></path>
        ))}
        {/* history notes that are part of this one, as a strip inside the bar */}
        {!layout.nested.has(it.n.path) && childStrips(it, top + h - 4)}
        {label}
        {bad && <text x={Math.max(x0, 0) + 4} y={top + h / 2 + 4} className="tl-warn" data-testid="tl-warn">⚠</text>}
        {showLabel && kids > 0 && cy + 10 < x1 && chevron(it, cy, top + h / 2 + 4)}
        {edits && Number.isFinite(it.from) && it.start && <rect x={tight ? x0 - 6 : x0 - 3} y={top} width={tight ? 5 : 6} height={h} rx={2} className={"tl-handle" + (sel ? " on" : "")} data-hint="Drag to change when it begins" onPointerDown={(e) => down(e, "start", { path: it.n.path })} />}
        {edits && it.start && <rect x={tight ? x0 + w + 1 : x1 - 3} y={top} width={tight ? 5 : 6} height={h} rx={2} className={"tl-handle" + (sel ? " on" : "")} data-hint="Drag to change when it ends" onPointerDown={(e) => down(e, "end", { path: it.n.path })} />}
      </g>
    );
  };
  const childStrips = (it: Item, y: number) => (childrenOf.get(it.n.path) ?? []).map((c) => {
    const a = Number.isFinite(c.from) ? x(c.from) : 0, b = Number.isFinite(c.to) ? x(c.to + 1) : width;
    return <rect key={c.n.path} x={a} y={y} width={Math.max(3, b - a)} height={3} fill={c.color} pointerEvents="none"><title>{c.n.title}</title></rect>;
  });

  /** A collapsed lane: how many of its notes start in each few pixels. */
  const strip = (lane: Lane) => {
    const bin = 4, bins = Math.ceil(width / bin), counts = new Array(bins).fill(0);
    for (const it of lane.items) { const px = Number.isFinite(it.from) ? x(it.from) : 0; const k = Math.floor(px / bin); if (k >= 0 && k < bins) counts[k]++; }
    const max = Math.max(1, ...counts), top = lane.y + HEAD;
    return (
      <g className="tl-strip" onPointerDown={(e) => { e.stopPropagation(); setLane(lane.key, lane.items.length > COMPACT_OVER ? "compact" : "expanded"); }}>
        <rect x={0} y={top} width={width} height={STRIP} fill="rgba(255,255,255,0.03)"><title>{lane.label}: {lane.items.length} notes · click to show them</title></rect>
        {counts.map((n, k) => n > 0 && <rect key={k} x={k * bin} y={top + STRIP - 2 - (STRIP - 4) * Math.sqrt(n / max)} width={bin - 1} height={(STRIP - 4) * Math.sqrt(n / max)} fill={lane.color} opacity={0.7} pointerEvents="none" />)}
      </g>
    );
  };

  /** What adding in this lane makes, in words. */
  const adds = (lane: Lane): string => {
    const byType = mode === "type" || (mode === "custom" && !custom.trim());
    if (byType) { const t = lane.label.toLowerCase(); return `${/^[aeiou]/.test(t) ? "an" : "a"} ${t}`; }
    return lane.key.startsWith("No ") || mode === "characters" ? "history" : mode === "custom" ? `history with ${custom.trim()} ${lane.label}` : `history about ${lane.label}`;
  };
  const laneHead = (lane: Lane) => {
    const collapsed = lane.density === "collapsed";
    const count = lane.count ?? lane.items.length, headW = 40 + (lane.label.length + String(count).length + 1) * 7.2;
    return (
      <g className="tl-lane-head" data-hint={collapsed ? "Click to show this lane" : "Scroll here to go through the lanes"}>
        <rect x={0} y={lane.y} width={width} height={HEAD - 2} fill="transparent" />
        <g className="tl-lane-toggle" role="button" aria-label={`${collapsed ? "Show" : "Collapse"} ${lane.label}`}
          onPointerDown={(e) => { e.stopPropagation(); setLane(lane.key, collapsed ? (count > COMPACT_OVER ? "compact" : "expanded") : "collapsed"); }}>
          <rect x={0} y={lane.y} width={Math.min(width, headW)} height={HEAD - 2} fill="transparent" />
          <text x={6} y={lane.y + 15} className="tl-chevron">{collapsed ? "▸" : "▾"}</text>
          <circle cx={22} cy={lane.y + 11} r={4} fill={lane.color} />
          <text x={31} y={lane.y + 15} className="tl-group">{lane.label} <tspan className="muted">{count}</tspan></text>
          <title>{collapsed ? "Show this lane" : "Collapse this lane"}</title>
        </g>
        {canCreate && lane.key !== RECURRING && (
          <g className="tl-plus" role="button" aria-label={`Add to ${lane.label}`} data-testid="tl-plus" data-hint={`Click to add ${adds(lane)} at ${cals.format(middle(), zoomPrecision)}`}
            onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); edits!.create({ ...about(lane), from: cals.fc(middle(), zoomPrecision) }); }}>
            <rect x={headW + 2} y={lane.y + 2} width={17} height={17} rx={4} /><text x={headW + 10.5} y={lane.y + 15} textAnchor="middle">+</text>
          </g>
        )}
        {lane.away && <text x={headW + 28} y={lane.y + 15} className="tl-away" data-testid="tl-away">{lane.away}</text>}
        {!collapsed && mode !== "characters" && mode !== "languages" && lane.key !== RECURRING && !(mode === "type" && vault.schemas.isA(lane.key, "session")) && (
          <text x={width - 8} y={lane.y + 15} textAnchor="end" className="tl-density" role="button"
            onPointerDown={(e) => { e.stopPropagation(); setLane(lane.key, lane.density === "compact" ? "expanded" : "compact"); }}>
            {lane.density === "compact" ? "Compact ▾" : "Expanded ▾"}
            <title>{lane.density === "compact" ? "Compact: markers share rows, labels where they fit. Click for every label." : "Expanded: every label shown. Click to pack markers into fewer rows."}</title>
          </text>
        )}
        <line x1={0} x2={width} y1={lane.y + HEAD - 2} y2={lane.y + HEAD - 2} stroke="rgba(255,255,255,0.06)" />
      </g>
    );
  };

  const dateIssues = issues ? [...issues.values()].reduce((n, l) => n + l.length, 0) : 0;
  const lanesH = Math.max(layout.height, height);
  const createPreview = drag?.kind === "create" ? { a: Math.min(drag.x0, drag.x), b: Math.max(drag.x0, drag.x) } : null;
  /** Occurrences are drawn up close; further out they would run together, so each note says when it repeats. */
  const close = (viewEnd - view.start) / year <= RECUR_YEARS;
  const occurrenceMarks = (n: NoteRecord, top: number, h: number) => (close ? vault.time.occurrences(n, view.start, viewEnd) : []).map((o) => {
    const a = x(o.from), w = x(o.to + 1) - a, color = colorOf(vault, n.type);
    const title = <title>{n.title} · {cals.format(o.from)}{o.to > o.from ? ` – ${cals.format(o.to)}` : ""}</title>;
    return w > h
      ? <rect key={o.from} x={a} y={top} width={w} height={h} rx={3} fill={color} opacity={0.85}>{title}</rect>
      : <path key={o.from} d={`M${a + w / 2} ${top} l${h / 2} ${h / 2} l${-h / 2} ${h / 2} l${-h / 2} ${-h / 2} z`} fill={color} stroke="#1b1f24">{title}</path>;
  });
  const recurringLane = (lane: Lane) => {
    const top = lane.y + HEAD;
    if (lane.density === "collapsed") return (
      <g className="tl-strip" data-testid="recurring-strip" onPointerDown={(e) => { e.stopPropagation(); setLane(RECURRING, "expanded"); }}>
        <rect x={0} y={top} width={width} height={STRIP} fill="rgba(255,255,255,0.03)"><title>{recurring.length} repeating note{recurring.length === 1 ? "" : "s"} · click to show them</title></rect>
        {close ? recurring.map((n) => <g key={n.path}>{occurrenceMarks(n, top + 4, STRIP - 8)}</g>)
          : <text x={8} y={top + 13} className="tl-label">{recurring.slice(0, 3).map((n) => n.title).join(" · ")}{recurring.length > 3 ? ` · ${recurring.length - 3} more` : ""}</text>}
      </g>
    );
    return recurring.map((n, i) => {
      const y = top + i * ROW, sel = n.path === selected;
      const text = `${n.title} · ${spanLabel(vault, n)}`;
      return (
        <g key={n.path} className={"tl-item tl-recur" + (sel ? " sel" : "") + (flash === n.path ? " flash" : "")} data-path={n.path} onPointerDown={(e) => { if (e.button === 0) { e.stopPropagation(); select(n.path); } }}>
          <rect x={0} y={y + 2} width={width} height={ROW - 4} fill={sel ? "rgba(255,255,255,0.08)" : "transparent"}><title>{text}</title></rect>
          {occurrenceMarks(n, y + 4, ROW - 8)}
          <text x={8} y={y + ROW / 2 + 4} className="tl-label">{text}</text>
        </g>
      );
    });
  };
  const seasons = year / view.dpp > 200 ? seasonSpans(cals.default, view.start, viewEnd) : [];
  const eraSpans = eras.map((er, i) => {
    const cal = cals.default;
    return { i, fromYear: er.fromYear, name: er.name, a: er.fromYear > -1e8 ? x(cal.daysBeforeYear(er.fromYear)) : -10, b: er.toYear !== undefined ? x(cal.daysBeforeYear(er.toYear + 1)) : width + 10 };
  }).filter((s) => s.b >= 0 && s.a <= width);
  const reignSpans = reigns.map((r) => ({ ...r, ...landing.get(r.n.path) })).map((r) => ({ r, a: Number.isFinite(r.from) ? x(r.from) : -10, b: Number.isFinite(r.to) ? x(r.to + 1) : width + 10 })).filter((s) => s.b >= 0 && s.a <= width);
  /** A band label that stays at the left edge while its band is in view, and is cut at the band's end. */
  const bandLabel = (a: number, b: number, y: number, text: string, fill?: string) => (
    <svg x={Math.max(a, 0)} y={y - 12} width={Math.max(0, Math.min(b, width) - Math.max(a, 0) - 2)} height={16} overflow="hidden" pointerEvents="none">
      <text x={4} y={12} className="tl-era" fill={fill}>{text}</text>
    </svg>
  );

  /** Where a reign's name begins: past the name of an era that would lie under it. */
  const reignLabelAt = (a: number, name: string): number => {
    let at = Math.max(a, 0);
    for (const s of eraSpans) { const e0 = Math.max(s.a, 0), e1 = Math.min(e0 + s.name.length * CHAR_W + 10, s.b); if (at < e1 && at + name.length * CHAR_W > e0) at = e1; }
    return at;
  };

  return (
    <div className="timeline">
      <div className="tl-toolbar">
        {viewControl}
        <label>Lanes
          <select value={mode} aria-label="Group lanes by" onChange={(e) => setMode(e.target.value as GroupMode)}>
            <option value="type">Type</option><option value="region">Region</option><option value="faction">Faction</option>
            <option value="part-of">Part of</option><option value="characters">Character lifelines</option><option value="languages">Languages</option><option value="sessions">Sessions: played and in-world</option><option value="custom">Property…</option>
          </select>
        </label>
        {mode === "custom" && <input value={custom} placeholder="property" aria-label="Group by property" onChange={(e) => setCustom(e.target.value)} />}
        <button className="icon" title="Zoom in" aria-label="Zoom in" onClick={() => zoomAt(cursor !== null ? x(cursor) : width / 2, 0.5)}>+</button>
        <button className="icon" title="Zoom out" aria-label="Zoom out" onClick={() => zoomAt(cursor !== null ? x(cursor) : width / 2, 2)}>−</button>
        <button onClick={fit} title="Show all of history">Fit</button>
        <label className="toggle" title="Shade the in-world time the party has played through"><input type="checkbox" checked={showPlayed} onChange={(e) => setShowPlayed(e.target.checked)} /> Played through</label>
        {onNewSession && <button onClick={onNewSession} title="Create the next session note, and open it to write in">New session</button>}
        {filterControl}
        {edits && <button className={dateIssues ? "warn" : ""} onClick={edits.checks} title="Contradictions in the world's history" data-testid="tl-checks">Checks{dateIssues ? ` (${dateIssues})` : ""}</button>}
        <div className="spacer" />
        <span className="muted" data-testid="timeline-count">{items.length} dated notes{recurring.length ? ` · ${recurring.length} repeating` : ""} · {hint || (edits ? canCreate ? "+ or a drag under a lane adds history · the wheel zooms" : "The wheel zooms" : "The wheel zooms, a drag moves")}</span>
      </div>
      {mode === "sessions" ? <SessionStrip vault={vault} version={version} cursor={cursor} selected={selected} onSelect={select} onCursor={onCursor} onOpen={edits?.openText} onPreview={edits?.previewSession} match={match} /> : <div className="tl-body" ref={body}
        onPointerOver={(e) => setHint((e.target as Element).closest("[data-hint]")?.getAttribute("data-hint") ?? null)} onPointerLeave={() => setHint(null)}>
        {/* the axis, eras and reigns, and the cursor's date: pinned while the lanes scroll */}
        <svg width={width} height={AXIS + BAND} className="tl-svg tl-head" data-testid="timeline-axis" data-hint={edits ? "Drag to move the cursor · right-click to bookmark a date or begin an era" : "Drag to move the cursor"}
          onContextMenu={(e) => edits && showMenu(e, "Date", axisMenu(e))}
          onPointerDown={(e) => down(e, "cursor")} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
          <rect x={0} y={0} width={width} height={AXIS} fill="#161a1f" />
          {seasons.map((s) => (
            <g key={s.from} data-testid="tl-season"><title>{s.season.name}</title>
              <rect x={x(s.from)} y={0} width={x(s.to) - x(s.from)} height={AXIS} fill={seasonColor(cals.default.def, s.season)} opacity={0.12} />
              <rect x={x(s.from)} y={AXIS - 2} width={x(s.to) - x(s.from)} height={2} fill={seasonColor(cals.default.def, s.season)} opacity={0.8} />
            </g>
          ))}
          <rect x={0} y={AXIS} width={width} height={BAND} fill="var(--bg)" />
          {eraSpans.map((s, k) => <rect key={"era" + k} x={s.a} y={AXIS} width={s.b - s.a} height={BAND} fill={k % 2 ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.05)"} />)}
          {ticks.map((tk) => (
            <g key={tk.t}>
              <line x1={x(tk.t)} x2={x(tk.t)} y1={tk.major ? 12 : 18} y2={AXIS} stroke={tk.major ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.05)"} />
              <text x={x(tk.t) + 3} y={12} className={"tl-tick" + (tk.major ? " major" : "")}>{tk.label}</text>
            </g>
          ))}
          {eraSpans.map((s, k) => <g key={"eral" + k}>{bandLabel(s.a, s.b, AXIS + 13, s.name)}
            <rect x={Math.max(s.a, 0)} y={AXIS + 2} width={Math.max(0, Math.min(s.name.length * CHAR_W + 6, Math.min(s.b, width) - Math.max(s.a, 0)))} height={BAND - 6} fill="transparent" className="tl-era-hit" role="button" aria-label={`Era: ${s.name}`} data-testid="tl-era"
              data-hint="Click for this era" onPointerDown={(e) => { if (e.button === 0) e.stopPropagation(); }} onClick={(e) => showMenu(e, s.name, eraMenu(s.i))} onContextMenu={(e) => showMenu(e, s.name, eraMenu(s.i))} />
          </g>)}
          {drag?.kind === "era" && <line x1={x(cals.default.daysBeforeYear(eraYear(drag)))} x2={x(cals.default.daysBeforeYear(eraYear(drag)))} y1={0} y2={AXIS + BAND} stroke="#fff" strokeDasharray="3 2" pointerEvents="none" />}
          {edits && canEditEras(vault) && eraSpans.filter((s) => s.fromYear > -1e8).map((s) => <rect key={"erah" + s.i} x={s.a - 3} y={AXIS} width={6} height={BAND - 4} className="tl-handle" data-testid="tl-era-edge" data-hint={`Drag to change the year ${s.name} begins`} onPointerDown={(e) => down(e, "era", { index: s.i })} />)}
          {reignSpans.map(({ r, a, b }) => (
            <g key={r.n.path} className="tl-reign" onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); setPicked(new Set([r.n.path])); select(r.n.path); }} onContextMenu={(e) => { if (edits) { setPicked(new Set([r.n.path])); showMenu(e, r.n.title, itemMenu(r.n.path)); } }} onPointerEnter={(e) => enter(e, r.n.path)} onPointerLeave={leave}>
              <rect x={a} y={AXIS} width={Math.max(2, b - a)} height={BAND} fill={r.color} opacity={r.n.path === selected ? 0.16 : 0.08} />
              <rect x={a} y={AXIS + BAND - 4} width={Math.max(2, b - a)} height={3} fill={r.color} />
              {bandLabel(reignLabelAt(a, r.n.title), b, AXIS + BAND - 6, r.n.title, r.color)}
              {!edits && <title>{r.n.title} · {spanLabel(vault, r.n)}</title>}
            </g>
          ))}
          {edits && reignSpans.map(({ r, a, b }) => <g key={"rh" + r.n.path}>
            {r.start && <rect x={a - 3} y={AXIS} width={6} height={BAND} className={"tl-handle" + (chosen.has(r.n.path) ? " on" : "")} data-hint={`Drag to change when ${r.n.title} begins`} onPointerDown={(e) => down(e, "start", { path: r.n.path })} />}
            {r.end && <rect x={b - 3} y={AXIS} width={6} height={BAND} className={"tl-handle" + (chosen.has(r.n.path) ? " on" : "")} data-hint={`Drag to change when ${r.n.title} ends`} onPointerDown={(e) => down(e, "end", { path: r.n.path })} />}
          </g>)}
          {marks.map((m) => {
            const mine = drag?.kind === "mark" && (drag.name ?? "present") === m.key, mx = x(m.day) + (mine ? drag.x - drag.x0 : 0), can = !!edits && m.kind !== "session";
            return mx < -8 || mx > width + 8 ? null : (
              <g key={m.kind + m.name} className={"tl-mark " + m.kind} role="button" aria-label={`Go to ${m.name}`} data-testid="tl-mark" data-hint={`${m.name}, ${cals.format(m.day)}: click to go there${can ? ", drag to give it another date" : ""}`}
                onPointerDown={(e) => { if (e.button !== 0) return; if (can) down(e, "mark", { name: m.kind === "present" ? undefined : m.name }); else { e.stopPropagation(); onCursor(m.day); } }}>
                <title>{m.name} · {cals.format(m.day)}</title>
                <rect x={mx - 2} y={13} width={12} height={AXIS - 13} fill="transparent" />
                <path d={`M${mx} ${AXIS} V14 h9 l-3 3.5 l3 3.5 h-8`} />
              </g>
            );
          })}
          <line x1={0} x2={width} y1={AXIS + BAND - 0.5} y2={AXIS + BAND - 0.5} stroke="var(--line)" />
          {cursor !== null && (
            <g className="tl-cursor" pointerEvents="none">
              <line x1={x(cursor)} x2={x(cursor)} y1={0} y2={AXIS + BAND} stroke="#ffd166" strokeWidth={1.5} />
              <rect x={x(cursor) - 4} y={AXIS - 10} width={8} height={10} fill="#ffd166" />
              <text x={x(cursor) + 6} y={AXIS - 2} className="tl-cursor-label">{cursorLabel(vault, Math.floor(cursor))}</text>
            </g>
          )}
          {drag && (drag.kind === "move" || drag.kind === "start" || drag.kind === "end") && Math.abs(drag.x - drag.x0) > 2 && (
            <text x={drag.x + 10} y={AXIS + 13} className="tl-drag-label" data-testid="tl-drag-label" textAnchor={drag.x > width * 0.6 ? "end" : undefined} dx={drag.x > width * 0.6 ? -20 : 0}>{landing.get(drag.path!)?.words}</text>
          )}
        </svg>
        <div className={"tl-scroll" + (dropAt !== null ? " dropping" : "")} ref={host} tabIndex={0} role="application" aria-label="Timeline: arrows go between notes, or move the selected one in time; Escape lets go of it" aria-activedescendant={lead && layout.pos.has(lead) ? itemId(lead) : undefined}
          onKeyDown={onKey} onDragOver={dragOver} onDragLeave={() => setDropAt(null)} onDrop={onDrop}>
          <svg width={width} height={lanesH} className="tl-svg" data-testid="timeline"
            onPointerDown={(e) => {
              const y = e.clientY - (e.currentTarget as SVGSVGElement).getBoundingClientRect().top;
              const g = layout.lanes.find((l) => l.density !== "collapsed" && y >= l.y + HEAD && y < l.y + HEAD + Math.max(1, l.rows.length + 1) * ROW);
              const row = g && mode === "characters" ? g.rows[Math.floor((y - g.y - HEAD) / ROW)]?.[0]?.n.path : undefined;
              if (edits && (e.ctrlKey || e.metaKey)) down(e, "select");
              else if (g && canCreate && !e.altKey && (e.shiftKey || y >= g.y + HEAD + g.rows.length * ROW)) down(e, "create", { group: g.key, row });
              else down(e, "pan");
            }}
            onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
            <defs>
              <pattern id="tl-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="6" fill="rgba(0,0,0,0.35)" /></pattern>
            </defs>
            {/* eras, reigns and played-through time, down through the lanes */}
            {eraSpans.map((s, k) => <rect key={"era" + k} x={s.a} y={0} width={s.b - s.a} height={lanesH} fill={k % 2 ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.05)"} pointerEvents="none" />)}
            {reignSpans.map(({ r, a, b }) => <rect key={r.n.path} x={a} y={0} width={Math.max(2, b - a)} height={lanesH} fill={r.color} opacity={r.n.path === selected ? 0.16 : 0.08} pointerEvents="none" />)}
            {played.map(([a, b], k) => (
              <rect key={"pl" + k} x={x(a)} y={0} width={Math.max(2, x(b + 1) - x(a))} height={lanesH} fill="rgba(102,161,130,0.14)" pointerEvents="none"><title>Played through</title></rect>
            ))}
            {ticks.map((tk) => <line key={tk.t} x1={x(tk.t)} x2={x(tk.t)} y1={0} y2={lanesH} stroke={tk.major ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.05)"} pointerEvents="none" />)}
            {/* lanes */}
            {layout.recur && <g>{laneHead(layout.recur)}{recurringLane(layout.recur)}</g>}
            {layout.lanes.map((g) => (
              <g key={g.key} className="tl-lane">
                {canCreate && g.density !== "collapsed" && <g className="tl-add" data-hint="Drag to add history with those dates"><rect x={1} y={g.y + HEAD + g.rows.length * ROW + 1} width={Math.max(0, width - 2)} height={ADD - 4} rx={4} className="tl-add-lane" data-testid="tl-add-lane" />
                  <text x={width / 2} y={g.y + HEAD + g.rows.length * ROW + 11.5} textAnchor="middle" pointerEvents="none">Drag to add {adds(g)}</text></g>}
                {laneHead(g)}
                {g.density !== "collapsed" && g.nests?.map((nest) => {
                  const bx = Math.max(4, Math.min(width - 4, startX(nest.item) - 5)) , ya = g.y + HEAD + nest.from * ROW + ROW - 6, yb = g.y + HEAD + nest.to * ROW + ROW / 2;
                  return <path key={"nest" + nest.item.n.path} d={`M${bx + 4} ${ya} h-4 V${yb} h6`} fill="none" stroke={nest.item.color} strokeWidth={1.2} pointerEvents="none" data-testid="tl-nest" />;
                })}
                {g.density === "collapsed" ? strip(g) : g.rows.map((row, ri) => row.map((it) => bar(it, g.y + HEAD + ri * ROW)))}
              </g>
            ))}
            {createPreview && <rect x={createPreview.a} y={0} width={createPreview.b - createPreview.a} height={lanesH} fill="rgba(255,209,102,0.12)" stroke="#ffd166" strokeDasharray="4 3" pointerEvents="none" />}
            {createPreview && <text x={createPreview.a + 5} y={(host.current?.scrollTop ?? 0) + 14} className="tl-drag-label" pointerEvents="none">{cals.format(tAt(createPreview.a), zoomPrecision)} → {cals.format(tAt(createPreview.b), zoomPrecision)}</text>}
            {drag?.kind === "select" && <rect x={Math.min(drag.x0, drag.x)} y={Math.min(drag.y0, drag.y)} width={Math.abs(drag.x - drag.x0)} height={Math.abs(drag.y - drag.y0)} className="tl-pick" />}
            {dropAt !== null && <g pointerEvents="none"><line x1={dropAt} x2={dropAt} y1={0} y2={lanesH} stroke="#ffd166" strokeDasharray="4 3" /><text x={dropAt + 6} y={(host.current?.scrollTop ?? 0) + 14} className="tl-drag-label">{cals.format(tAt(dropAt), zoomPrecision)}</text></g>}
            {cursor !== null && <line x1={x(cursor)} x2={x(cursor)} y1={0} y2={lanesH} stroke="#ffd166" strokeWidth={1.5} pointerEvents="none" />}
          </svg>
        </div>
        {hover && !drag && !menu && vault.get(hover.path) && <HistoryCard vault={vault} note={vault.get(hover.path)!} issues={issues?.get(hover.path)} at={hover} box={body.current} onEnter={stay} onLeave={leave} onChecks={edits?.checks} parts={childrenOf.get(hover.path)?.length} />}
      </div>}
      {undated.length > 0 && edits && mode !== "sessions" && (
        <div className="tl-tray" data-testid="tl-undated">
          <button className="linkish" aria-expanded={trayOpen} onClick={() => setTrayOpen(!trayOpen)}>{trayOpen ? "▾" : "▸"} Undated history · {undated.length}</button>
          {trayOpen && <><span className="muted small">Drag one onto a date</span>
            <div className="tl-tray-list">{undated.map((n) => (
              <button key={n.path} className={"link" + (n.path === selected ? " on" : "")} draggable data-path={n.path} title={`${n.title} (${n.type}): drag it onto the timeline to date it`} onClick={() => select(n.path)}
                onDragStart={(e) => { e.dataTransfer.setData(NOTE_DRAG_TYPE, n.path); e.dataTransfer.effectAllowed = "move"; }} onContextMenu={(e) => showMenu(e, n.title, itemMenu(n.path))}><span className="dot" style={{ background: colorOf(vault, n.type) }} />{n.title}</button>
            ))}</div></>}
        </div>
      )}
      {menu && <MenuList label={menu.label} at={menu.at} doc={menu.doc} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}
