import { useEffect, useMemo, useRef, useState } from "react";
import { isLanguage, languageIndex, languageMarks, languageOrder, seasonSpans } from "@worldbuilder/core";
import type { Cursor, DateValue, LanguageMark, Mutation, NoteRecord, Precision, Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { cursorLabel, nextLabel, seasonColor, spanLabel, worldRange } from "./timeui.ts";
import { niceStep } from "./TimeBar.tsx";

export type GroupMode = "type" | "region" | "faction" | "part-of" | "characters" | "languages" | "custom";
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
  onSelect: (path: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  /** Drag on an empty lane: make a note of that type spanning these dates. */
  onCreate: (type: string, fcDate: string, fcEnd?: string) => void;
  onNewSession: () => void;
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

interface Lane { key: string; label: string; y: number; rows: Item[][]; items: Item[]; color: string; density: Density; count?: number }
/** The lane of repeating notes, one row each (ALMANAC.md §6.3). */
const RECURRING = "~recurring";
/** Occurrences are drawn when at most this many years are in view. */
const RECUR_YEARS = 8;

const ROW = 24, HEAD = 22, AXIS = 30, BAND = 18, TOP = 4, STRIP = 18;
/** Lanes with more items than this start compact. */
const COMPACT_OVER = 15;
const CHAR_W = 6.6;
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
export function Timeline({ vault, version, cursor, onCursor, match, selected, onSelect, run, onCreate, onNewSession, storeKey, focus, filterControl }: Props) {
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
    if (saved && Number.isFinite(saved.start) && saved.dpp > 0) { fitted.current = true; return saved; }
    return { start: range[0], dpp: (range[1] - range[0]) / 800 };
  });
  const [mode, setMode] = useState<GroupMode>(() => (localStorage.getItem("wb.timeline.group") as GroupMode) || "type");
  const [custom, setCustom] = useState(() => localStorage.getItem("wb.timeline.custom") || "");
  const [density, setDensity] = useState<Record<string, Density>>(() => readJSON<Record<string, Density>>(lanesKey) ?? {});
  const [showPlayed, setShowPlayed] = useState(true);
  const [drag, setDrag] = useState<null | { kind: "pan" | "move" | "start" | "end" | "create" | "cursor"; x0: number; x: number; y0: number; path?: string; group?: string; start0?: number }>(null);
  const dragging = useRef(false);
  dragging.current = drag !== null;
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => { localStorage.setItem("wb.timeline.group", mode); localStorage.setItem("wb.timeline.custom", custom); }, [mode, custom]);
  useEffect(() => { if (lanesKey) localStorage.setItem(lanesKey, JSON.stringify(density)); }, [density, lanesKey]);
  // remember the view: after a pause, and when the timeline closes (switching views)
  const latestView = useRef(view);
  latestView.current = view;
  useEffect(() => {
    if (!viewKey) return;
    const id = setTimeout(() => localStorage.setItem(viewKey, JSON.stringify(view)), 300);
    return () => clearTimeout(id);
  }, [view, viewKey]);
  useEffect(() => () => { if (viewKey) localStorage.setItem(viewKey, JSON.stringify(latestView.current)); }, [viewKey]);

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

  const reigns = useMemo(() => items.filter((it) => vault.schemas.isA(it.n.type, "reign") || vault.schemas.isA(it.n.type, "era")), [items, vault]);
  const played = useMemo(() => (showPlayed ? vault.time.playedThrough(vault.notes.values()) : []), [vault, version, showPlayed]);
  const laneId = (k: string) => `${mode}:${k}`;
  const densityOf = (k: string, count: number): Density => density[laneId(k)] ?? (count > COMPACT_OVER ? "compact" : "expanded");
  const setLane = (k: string, d: Density) => setDensity((m) => ({ ...m, [laneId(k)]: d }));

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
      const its = groups.get(k)!;
      const dens = mode === "languages" && !density[laneId(k)] ? "expanded" : densityOf(k, its.length);
      const label = mode === "type" ? vault.schemas.resolve(k)?.name ?? k : k;
      const color = mode === "type" ? colorOf(vault, k) : "#8b949e";
      if (dens === "collapsed") {
        for (const it of its) pos.set(it.n.path, { y, lane: k });
        lanes.push({ key: k, label, y, rows: [], items: its, color, density: dens });
        y += HEAD + STRIP + 6;
        continue;
      }
      const rows: { end: number; items: Item[]; groups: Map<string, number> }[] = [];
      for (const it of its) {
        const x0 = Number.isFinite(it.from) ? x(it.from) : -1e9;
        const groupValue = it.n.data["timeline-group"];
        const groupId = typeof groupValue === "string" && groupValue.trim() && vault.schemas.isA(it.n.type, "event") ? groupValue.trim() : undefined;
        let row = groupId ? rows.find((r) => r.groups.has(groupId)) : undefined;
        if (!row && mode !== "characters" && mode !== "languages") row = rows.find((r) => r.end < x0 - 4);
        if (!row) { row = { end: -Infinity, items: [], groups: new Map() }; rows.push(row); }
        // A shared timeline-group makes instant events read as a sequence on one row.
        // Keep their source dates intact; only their visual markers are laid out adjacently.
        const visualX = groupId ? Math.max(x0, row.groups.get(groupId) ?? x0) : x0;
        if (groupId && it.instant) it.timelineX = visualX; else delete it.timelineX;
        const markEnd = Math.max(Number.isFinite(it.to) ? x(it.to + 1) : 1e9, visualX + (it.instant ? 14 : 4));
        // expanded lanes keep room for every label; compact ones only for the marker
        const x1 = dens === "compact" ? markEnd + 4 : Math.max(markEnd, visualX + (it.instant ? 14 : 4) + it.label.length * CHAR_W + 10);
        row.items.push(it);
        if (groupId) row.groups.set(groupId, x1);
        row.end = Math.max(row.end, x1);
      }
      rows.forEach((r, ri) => {
        for (const it of r.items) pos.set(it.n.path, { y: y + HEAD + ri * ROW, lane: k });
        if (dens === "expanded") { for (const it of r.items) labelled.add(it); return; }
        // compact: a label is drawn when it ends before the next marker on its row
        const byX = [...r.items].sort((a, b) => startX(a) - startX(b));
        byX.forEach((it, i) => {
          const next = byX[i + 1];
          const end = labelX(it) + it.label.length * CHAR_W + 4;
          if (!next || end < startX(next) - 2) labelled.add(it);
        });
      });
      lanes.push({ key: k, label, y, rows: rows.map((r) => r.items), items: its, color, density: dens });
      y += HEAD + rows.length * ROW + 6;
    }
    return { lanes, height: y + 10, labelled, pos, recur };
  }, [items, recurring, reigns, mode, custom, view, width, vault, density]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** Where an item's marker starts, and where its label starts (sticky at the left edge for long bars). */
  function startX(it: Item) { return it.timelineX ?? (Number.isFinite(it.from) ? x(it.from) : -1e9); }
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
  useEffect(() => {
    if (cursor === null || dragging.current || width <= 0) return;
    setView((v) => {
      const span = width * v.dpp;
      if (cursor < v.start) return { ...v, start: cursor - span * 0.9 };
      if (cursor > v.start + span) return { ...v, start: cursor - span * 0.1 };
      return v;
    });
  }, [cursor, width]);

  /** Scroll a note into view; with `zoom`, also zoom out so all of its span fits. */
  const pendingScroll = useRef<string | null>(null);
  const reveal = (path: string, zoom: boolean) => {
    const it = items.find((i) => i.n.path === path) ?? reigns.find((i) => i.n.path === path);
    if (!it && width > 0 && recurring.some((n) => n.path === path)) {
      // a repeating note: go to its next time, close enough to see its days
      const next = nextLabel(vault, vault.get(path)!, cursor);
      if (next) setView((v) => {
        const dpp = zoom ? Math.min(v.dpp, (year * 2) / width) : v.dpp, span = width * dpp;
        return !zoom && next.day >= v.start && next.day <= v.start + span ? v : { dpp, start: next.day - span / 2 };
      });
      pendingScroll.current = path;
      setFlash(path);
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
    setFlash(path);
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
  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && Math.abs(e.deltaY) < Math.abs(e.deltaX)) { setView((v) => ({ ...v, start: v.start + e.deltaX * v.dpp })); return; }
    if (!e.ctrlKey && !e.altKey && e.shiftKey) { setView((v) => ({ ...v, start: v.start + e.deltaY * v.dpp })); return; }
    if (!e.ctrlKey && host.current && host.current.scrollHeight > host.current.clientHeight && !e.altKey && host.current.contains(e.target as Node)) return;   // let lanes scroll
    e.preventDefault();
    zoomAt(svgX(e), e.deltaY > 0 ? 1.25 : 0.8);
  };
  const zoomAt = (px: number, f: number) => setView((v) => {
    const dpp = Math.min(year * 20, Math.max(0.01, v.dpp * f));
    const t = v.start + px * v.dpp;
    return { start: t - px * dpp, dpp };
  });
  const fit = () => setView({ start: range[0], dpp: (range[1] - range[0]) / Math.max(100, width) });

  const shift = (d: DateValue, deltaDays: number): string => {
    const cal = d.calendar;
    if (d.precision === "year") {
      const years = Math.round(deltaDays / cal.meanYear);
      return cal.format({ date: { year: d.parsed.date.year + years, month: 0, day: 1 }, precision: "year" });
    }
    if (d.precision === "month") {
      const months = Math.round(deltaDays / (cal.meanYear / cal.regularMonths));
      return cals.fc(cals.add(d.from, months, "month", cal), "month", cal);
    }
    return cals.fc(d.from + Math.round(deltaDays), "day", cal);
  };
  const keyOfStart = (n: NoteRecord) => ("fc-date" in n.data || !("fc-start" in n.data) ? "fc-date" : "fc-start");

  const commit = async (d: NonNullable<typeof drag>) => {
    const dx = d.x - d.x0;
    const dt = dx * view.dpp;
    if (d.kind === "cursor") return;
    if (d.kind === "create") {
      const a = Math.min(tAt(d.x0), tAt(d.x)), b = Math.max(tAt(d.x0), tAt(d.x));
      if (Math.abs(dx) < 4 || !d.group || mode !== "type") return;
      const s = cals.fc(a, zoomPrecision), e = cals.fc(b, zoomPrecision);
      onCreate(d.group, s, e !== s ? e : undefined);
      return;
    }
    const n = d.path ? vault.get(d.path) : undefined;
    if (!n || Math.abs(dx) < 3) return;
    const t = vault.time.noteTime(n);
    const ms: Mutation[] = [];
    if (d.kind === "move") {
      if (t.start) ms.push({ kind: "setProperty", path: n.path, key: keyOfStart(n), value: shift(t.start, dt) });
      if (t.end) ms.push({ kind: "setProperty", path: n.path, key: "fc-end", value: shift(t.end, dt) });
    } else if (d.kind === "start") {
      const ref = t.start ?? undefined;
      const value = ref ? shift(ref, dt) : cals.fc(tAt(d.x), zoomPrecision, t.calendar);
      ms.push({ kind: "setProperty", path: n.path, key: keyOfStart(n), value });
    } else if (d.kind === "end") {
      const value = t.end ? shift(t.end, dt) : cals.fc(tAt(d.x), t.start?.precision ?? zoomPrecision, t.calendar);
      ms.push({ kind: "setProperty", path: n.path, key: "fc-end", value });
    }
    if (ms.length) await run(`${d.kind === "move" ? "Move" : "Resize"} ${n.title} on the timeline`, ms);
  };

  const down = (e: React.PointerEvent, kind: NonNullable<typeof drag>["kind"], extra: Partial<NonNullable<typeof drag>> = {}) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const px = svgX(e);
    setDrag({ kind, x0: px, x: px, y0: e.clientY, start0: view.start, ...extra });
    if (kind === "cursor") onCursor(tAt(px));
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const px = svgX(e);
    if (drag.kind === "pan") setView((v) => ({ ...v, start: drag.start0! - (px - drag.x0) * v.dpp }));
    if (drag.kind === "cursor") onCursor(tAt(px));
    setDrag({ ...drag, x: px });
  };
  const up = () => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if ((d.kind === "move" || d.kind === "start" || d.kind === "end") && Math.abs(d.x - d.x0) < 3 && d.path) select(d.path);
    void commit(d);
  };

  const dragDx = (it: Item, edge: "start" | "end") => {
    if (!drag || drag.path !== it.n.path) return 0;
    const dx = drag.x - drag.x0;
    if (drag.kind === "move") return dx;
    return drag.kind === edge ? dx : 0;
  };

  // ---- render helpers
  const bar = (it: Item, y: number) => {
    const sel = it.n.path === selected;
    const cls = "tl-item" + (sel ? " sel" : "") + (flash === it.n.path ? " flash" : "");
    // an open start is drawn from just off the left edge (huge coordinates don't render)
    const x0 = (it.timelineX === undefined && !Number.isFinite(it.from) ? -20 : startX(it)) + dragDx(it, "start");
    const x1 = (Number.isFinite(it.to) ? x(it.to + 1) : width + 20) + dragDx(it, "end");
    const h = ROW - 8, top = y + 4;
    const coarse = !!it.start && it.start.precision !== "day";
    const showLabel = layout.labelled.has(it);
    const editable = !!it.start || !!it.end;
    const when = (it.instant && coarse ? "sometime in " : "") + spanLabel(vault, it.n);
    const title = `${it.n.title} · ${when}${editable ? " · drag to move, drag an end to resize" : ""}`;
    if (it.instant && !it.events) {
      const cx = x0;
      // a date coarser than a day: the month or year it falls in, as a faint halo after the marker
      const halo = coarse ? { a: x(it.start!.from) + dragDx(it, "start"), b: x(it.start!.to + 1) + dragDx(it, "start") } : null;
      const right = Math.max(cx + h, halo?.b ?? cx, showLabel ? labelX(it) + it.label.length * CHAR_W : cx);
      if (right < 0 || cx - h > width) return null;
      return (
        <g key={it.n.path} className={cls} data-path={it.n.path} onPointerDown={(e) => down(e, "move", { path: it.n.path })}>
          <title>{title}</title>
          {halo && halo.b - halo.a > 2 && <>
            <rect x={halo.a} y={top + 2} width={halo.b - halo.a} height={h - 4} rx={2} fill={it.color} opacity={0.18} />
            <rect x={halo.a} y={top + h - 3} width={halo.b - halo.a} height={1.5} fill={it.color} opacity={0.6} />
          </>}
          <path d={`M${cx} ${top} l${h / 2} ${h / 2} l${-h / 2} ${h / 2} l${-h / 2} ${-h / 2} z`} fill={it.color} stroke={sel ? "#fff" : "#1b1f24"} strokeWidth={sel ? 2 : 1} />
          {showLabel && <text x={cx + h / 2 + 4} y={top + h / 2 + 4} className="tl-label">{it.label}</text>}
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
    const lx = Math.max(x0, 0) + 5;
    const label = !showLabel ? null : sticky
      ? <svg x={0} y={top} width={Math.max(0, x1 - 4)} height={h} overflow="hidden" pointerEvents="none"><text x={lx} y={h / 2 + 4} className="tl-label">{it.label}</text></svg>
      : <text x={lx} y={top + h / 2 + 4} className="tl-label" pointerEvents="none">{it.label}</text>;
    return (
      <g key={it.n.path} className={cls} data-path={it.n.path}>
        <title>{title}</title>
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
          onPointerDown={(e) => down(e, "move", { path: it.n.path })} />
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
        {childStrips(it, top + h - 4)}
        {label}
        {Number.isFinite(it.from) && it.start && <rect x={x0 - 3} y={top} width={6} height={h} className="tl-handle" onPointerDown={(e) => down(e, "start", { path: it.n.path })} />}
        {it.start && <rect x={x1 - 3} y={top} width={6} height={h} className="tl-handle" onPointerDown={(e) => down(e, "end", { path: it.n.path })} />}
      </g>
    );
  };
  const childrenOf = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of items) {
      const parent = vault.resolve(firstLink(it.n.data["part-of"]) ?? "");
      if (parent) { if (!m.has(parent)) m.set(parent, []); m.get(parent)!.push(it); }
    }
    return m;
  }, [items, vault]);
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

  const laneHead = (lane: Lane) => {
    const collapsed = lane.density === "collapsed";
    const count = lane.count ?? lane.items.length;
    return (
      <g className="tl-lane-head">
        <g className="tl-lane-toggle" role="button" aria-label={`${collapsed ? "Show" : "Collapse"} ${lane.label}`}
          onPointerDown={(e) => { e.stopPropagation(); setLane(lane.key, collapsed ? (count > COMPACT_OVER ? "compact" : "expanded") : "collapsed"); }}>
          <rect x={0} y={lane.y} width={Math.min(width, 40 + (lane.label.length + String(count).length + 1) * 7.2)} height={HEAD - 2} fill="transparent" />
          <text x={6} y={lane.y + 15} className="tl-chevron">{collapsed ? "▸" : "▾"}</text>
          <circle cx={22} cy={lane.y + 11} r={4} fill={lane.color} />
          <text x={31} y={lane.y + 15} className="tl-group">{lane.label} <tspan className="muted">{count}</tspan></text>
          <title>{collapsed ? "Show this lane" : "Collapse this lane"}</title>
        </g>
        {!collapsed && mode !== "characters" && mode !== "languages" && lane.key !== RECURRING && (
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

  const eras = cals.default.def.eras ?? [];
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
  const eraSpans = eras.map((er) => {
    const cal = cals.default;
    return { name: er.name, a: er.fromYear > -1e8 ? x(cal.daysBeforeYear(er.fromYear)) : -10, b: er.toYear !== undefined ? x(cal.daysBeforeYear(er.toYear + 1)) : width + 10 };
  }).filter((s) => s.b >= 0 && s.a <= width);
  const reignSpans = reigns.map((r) => ({ r, a: Number.isFinite(r.from) ? x(r.from) : -10, b: Number.isFinite(r.to) ? x(r.to + 1) : width + 10 })).filter((s) => s.b >= 0 && s.a <= width);
  /** A band label that stays at the left edge while its band is in view, and is cut at the band's end. */
  const bandLabel = (a: number, b: number, y: number, text: string, fill?: string) => (
    <svg x={Math.max(a, 0)} y={y - 12} width={Math.max(0, Math.min(b, width) - Math.max(a, 0) - 2)} height={16} overflow="hidden" pointerEvents="none">
      <text x={4} y={12} className="tl-era" fill={fill}>{text}</text>
    </svg>
  );

  return (
    <div className="timeline">
      <div className="tl-toolbar">
        <label>Lanes
          <select value={mode} aria-label="Group lanes by" onChange={(e) => setMode(e.target.value as GroupMode)}>
            <option value="type">Type</option><option value="region">Region</option><option value="faction">Faction</option>
            <option value="part-of">Part of</option><option value="characters">Character lifelines</option><option value="languages">Languages</option><option value="custom">Property…</option>
          </select>
        </label>
        {mode === "custom" && <input value={custom} placeholder="property" aria-label="Group by property" onChange={(e) => setCustom(e.target.value)} />}
        <button className="icon" title="Zoom in" aria-label="Zoom in" onClick={() => zoomAt(cursor !== null ? x(cursor) : width / 2, 0.5)}>+</button>
        <button className="icon" title="Zoom out" aria-label="Zoom out" onClick={() => zoomAt(cursor !== null ? x(cursor) : width / 2, 2)}>−</button>
        <button onClick={fit} title="Show all of history">Fit</button>
        <label className="toggle" title="Shade the in-world time the party has played through"><input type="checkbox" checked={showPlayed} onChange={(e) => setShowPlayed(e.target.checked)} /> Played through</label>
        <button onClick={onNewSession} title="Create the next session note">New session</button>
        {filterControl}
        <div className="spacer" />
        <span className="muted" data-testid="timeline-count">{items.length} dated notes{recurring.length ? ` · ${recurring.length} repeating` : ""} · {mode === "type" ? "drag on a lane to add" : "group by type to add by dragging"}</span>
      </div>
      <div className="tl-body" onWheel={onWheel}>
        {/* the axis, eras and reigns, and the cursor's date: pinned while the lanes scroll */}
        <svg width={width} height={AXIS + BAND} className="tl-svg tl-head" data-testid="timeline-axis"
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
          {eraSpans.map((s, k) => <g key={"eral" + k}>{bandLabel(s.a, s.b, AXIS + 13, s.name)}</g>)}
          {reignSpans.map(({ r, a, b }) => (
            <g key={r.n.path} className="tl-reign" onPointerDown={(e) => { e.stopPropagation(); select(r.n.path); }}>
              <rect x={a} y={AXIS} width={Math.max(2, b - a)} height={BAND} fill={r.color} opacity={r.n.path === selected ? 0.16 : 0.08} />
              <rect x={a} y={AXIS + BAND - 4} width={Math.max(2, b - a)} height={3} fill={r.color} />
              {bandLabel(a, b, AXIS + BAND - 6, r.n.title, r.color)}
              <title>{r.n.title} · {spanLabel(vault, r.n)}</title>
            </g>
          ))}
          <line x1={0} x2={width} y1={AXIS + BAND - 0.5} y2={AXIS + BAND - 0.5} stroke="var(--line)" />
          {cursor !== null && (
            <g className="tl-cursor" pointerEvents="none">
              <line x1={x(cursor)} x2={x(cursor)} y1={0} y2={AXIS + BAND} stroke="#ffd166" strokeWidth={1.5} />
              <rect x={x(cursor) - 4} y={AXIS - 10} width={8} height={10} fill="#ffd166" />
              <text x={x(cursor) + 6} y={AXIS - 2} className="tl-cursor-label">{cursorLabel(vault, Math.floor(cursor))}</text>
            </g>
          )}
          {drag && (drag.kind === "move" || drag.kind === "start" || drag.kind === "end") && Math.abs(drag.x - drag.x0) > 2 && (
            <text x={drag.x + 10} y={AXIS + 13} className="tl-drag-label">{(drag.x - drag.x0) * view.dpp > 0 ? "+" : "−"}{fmtDuration(Math.abs((drag.x - drag.x0) * view.dpp), year)}</text>
          )}
        </svg>
        <div className="tl-scroll" ref={host}>
          <svg width={width} height={lanesH} className="tl-svg" data-testid="timeline"
            onPointerDown={(e) => {
              const y = e.clientY - (e.currentTarget as SVGSVGElement).getBoundingClientRect().top;
              const g = layout.lanes.find((l) => l.density !== "collapsed" && y >= l.y + HEAD && y < l.y + HEAD + Math.max(1, l.rows.length + 1) * ROW);
              if (g && mode === "type" && e.altKey === false && e.shiftKey) down(e, "create", { group: g.key });
              else if (g && mode === "type" && y >= g.y + HEAD + g.rows.length * ROW) down(e, "create", { group: g.key });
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
              <g key={g.key}>
                {laneHead(g)}
                {g.density === "collapsed" ? strip(g) : g.rows.map((row, ri) => row.map((it) => bar(it, g.y + HEAD + ri * ROW)))}
                {mode === "type" && g.density !== "collapsed" && <rect x={0} y={g.y + HEAD + g.rows.length * ROW} width={width} height={ROW - 4} className="tl-add-lane"><title>Drag here to add a {g.label} with those dates</title></rect>}
              </g>
            ))}
            {createPreview && <rect x={createPreview.a} y={0} width={createPreview.b - createPreview.a} height={lanesH} fill="rgba(255,209,102,0.12)" stroke="#ffd166" strokeDasharray="4 3" pointerEvents="none" />}
            {cursor !== null && <line x1={x(cursor)} x2={x(cursor)} y1={0} y2={lanesH} stroke="#ffd166" strokeWidth={1.5} pointerEvents="none" />}
          </svg>
        </div>
      </div>
    </div>
  );
}

function fmtDuration(days: number, year: number): string {
  if (days >= year * 0.9) return `${Math.round(days / year)} yr`;
  if (days >= year / 13) return `${Math.round(days / (year / 12))} mo`;
  return `${Math.round(days)} d`;
}
