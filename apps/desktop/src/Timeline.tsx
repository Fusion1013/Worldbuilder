import { useEffect, useMemo, useRef, useState } from "react";
import type { Cursor, DateValue, Mutation, NoteRecord, Precision, Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { cursorLabel, spanLabel, worldRange } from "./timeui.ts";
import { niceStep } from "./TimeBar.tsx";

export type GroupMode = "type" | "region" | "faction" | "part-of" | "characters" | "custom";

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
}

interface Item {
  n: NoteRecord;
  from: number; to: number;           // world days, may be infinite
  start?: DateValue; end?: DateValue;
  color: string;
  label: string;
  instant: boolean;
  ticks: { day: number; text: string }[];
  events?: { day: number; n: NoteRecord }[];   // lifelines: events the character took part in
  /** Visual position for explicitly grouped instant events; dates remain unchanged. */
  timelineX?: number;
}

const ROW = 24, HEAD = 22, AXIS = 30, BAND = 18;
const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() ?? v.trim() : undefined);
const firstLink = (v: unknown) => linkName(Array.isArray(v) ? v[0] : v);

/**
 * The timeline (design §9.8): lanes of dated notes grouped by type, region, faction, parent or a
 * property; eras and reigns as background bands; dated property changes as ticks; the "played
 * through" band from sessions; character lifelines. Drag a bar to move it, its ends to resize, or
 * an empty lane to create a note. The cursor is shared with maps in the same sync group.
 */
export function Timeline({ vault, version, cursor, onCursor, match, selected, onSelect, run, onCreate, onNewSession }: Props) {
  const cals = vault.calendars;
  const year = cals.default.meanYear;
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const range = useMemo(() => worldRange(vault), [vault, version]);
  const [view, setView] = useState<{ start: number; dpp: number }>(() => ({ start: range[0], dpp: (range[1] - range[0]) / 800 }));
  const fitted = useRef(false);
  const [mode, setMode] = useState<GroupMode>(() => (localStorage.getItem("wb.timeline.group") as GroupMode) || "type");
  const [custom, setCustom] = useState(() => localStorage.getItem("wb.timeline.custom") || "");
  const [showPlayed, setShowPlayed] = useState(true);
  const [drag, setDrag] = useState<null | { kind: "pan" | "move" | "start" | "end" | "create" | "cursor"; x0: number; x: number; y0: number; path?: string; group?: string; start0?: number }>(null);
  useEffect(() => { localStorage.setItem("wb.timeline.group", mode); localStorage.setItem("wb.timeline.custom", custom); }, [mode, custom]);

  useEffect(() => {
    const el = host.current!;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      setWidth(w);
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
      const ticks = vault.time.changesOf(n).map((c) => ({ day: c.day, text: `${c.key.split("@")[0]} → ${String(c.value).replace(/^\[\[|\]\]$/g, "")}, ${cals.format(c.day, c.precision, t.calendar)}` }));
      out.push({ n, from: t.from, to: t.to, start: t.start, end: t.end, color: colorOf(vault, n.type), label: (t.start?.approximate || t.end?.approximate ? "c. " : "") + n.title, instant: Number.isFinite(t.from) && t.from === t.to || (!!t.start && t.history && !t.end && t.start.precision === "day"), ticks });
    }
    return out.sort((a, b) => a.from - b.from || a.n.title.localeCompare(b.n.title));
  }, [vault, version, match, cals]);

  const reigns = useMemo(() => items.filter((it) => vault.schemas.isA(it.n.type, "reign") || vault.schemas.isA(it.n.type, "era")), [items, vault]);
  const played = useMemo(() => (showPlayed ? vault.time.playedThrough(vault.notes.values()) : []), [vault, version, showPlayed]);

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
    for (const it of list) { const k = keyOf(it); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(it); }
    const keys = [...groups.keys()].sort((a, b) => (a === "session" ? 1 : b === "session" ? -1 : a.localeCompare(b)));
    let y = AXIS + BAND;
    const out: { key: string; y: number; rows: Item[][]; color: string }[] = [];
    const charW = 6.6;
    for (const k of keys) {
      const rows: { end: number; items: Item[]; groups: Map<string, number> }[] = [];
      for (const it of groups.get(k)!) {
        const x0 = Number.isFinite(it.from) ? x(it.from) : -1e9;
        const groupValue = it.n.data["timeline-group"];
        const groupId = typeof groupValue === "string" && groupValue.trim() && vault.schemas.isA(it.n.type, "event") ? groupValue.trim() : undefined;
        let row = groupId ? rows.find((r) => r.groups.has(groupId)) : undefined;
        if (!row && mode !== "characters") row = rows.find((r) => r.end < x0 - 4);
        if (!row) { row = { end: -Infinity, items: [], groups: new Map() }; rows.push(row); }
        // A shared timeline-group makes instant events read as a sequence on one row.
        // Keep their source dates intact; only their visual markers are laid out adjacently.
        const visualX = groupId ? Math.max(x0, row.groups.get(groupId) ?? x0) : x0;
        if (groupId && it.instant) it.timelineX = visualX;
        const x1 = Math.max(Number.isFinite(it.to) ? x(it.to + 1) : 1e9, visualX + (it.instant ? 14 : 4) + it.label.length * charW + 10);
        row.items.push(it);
        if (groupId) row.groups.set(groupId, x1);
        row.end = Math.max(row.end, x1);
      }
      out.push({ key: k, y, rows: rows.map((r) => r.items), color: mode === "type" ? colorOf(vault, k) : "#8b949e" });
      y += HEAD + rows.length * ROW + 6;
    }
    return { groups: out, height: y + 10 };
  }, [items, reigns, mode, custom, view, vault]);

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

  // ---- interaction
  const svgX = (e: { clientX: number }) => e.clientX - host.current!.getBoundingClientRect().left;
  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && Math.abs(e.deltaY) < Math.abs(e.deltaX)) { setView((v) => ({ ...v, start: v.start + e.deltaX * v.dpp })); return; }
    if (!e.ctrlKey && !e.altKey && e.shiftKey) { setView((v) => ({ ...v, start: v.start + e.deltaY * v.dpp })); return; }
    if (!e.ctrlKey && host.current && host.current.scrollHeight > host.current.clientHeight && !e.altKey) return;   // let lanes scroll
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
    if ((d.kind === "move" || d.kind === "start" || d.kind === "end") && Math.abs(d.x - d.x0) < 3 && d.path) onSelect(d.path);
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
    const x0 = (it.timelineX ?? (Number.isFinite(it.from) ? x(it.from) : -20)) + dragDx(it, "start");
    const x1 = (Number.isFinite(it.to) ? x(it.to + 1) : width + 20) + dragDx(it, "end");
    const h = ROW - 8, top = y + 4;
    const fuzzyStart = it.start && it.start.precision !== "day" ? Math.max(0, x(it.start.to + 1) - x(it.start.from)) : 0;
    const fuzzyEnd = it.end && it.end.precision !== "day" ? Math.max(0, x(it.end.to + 1) - x(it.end.from)) : 0;
    const approx = it.start?.approximate || it.end?.approximate;
    const editable = !!it.start || !!it.end;
    const title = `${it.n.title} · ${spanLabel(vault, it.n)}${editable ? " · drag to move, drag an end to resize" : ""}`;
    if (it.instant && !it.events) {
      const cx = x0;
      return (
        <g key={it.n.path} className={"tl-item" + (sel ? " sel" : "")} data-path={it.n.path} onPointerDown={(e) => down(e, "move", { path: it.n.path })}>
          <title>{title}</title>
          <path d={`M${cx} ${top} l${h / 2} ${h / 2} l${-h / 2} ${h / 2} l${-h / 2} ${-h / 2} z`} fill={it.color} stroke={sel ? "#fff" : "#1b1f24"} strokeWidth={sel ? 2 : 1} />
          <text x={cx + h / 2 + 4} y={top + h / 2 + 4} className="tl-label">{it.label}</text>
        </g>
      );
    }
    const w = Math.max(3, x1 - x0);
    const gid = "g" + it.n.path.replace(/[^\w]/g, "_");
    const fill = fuzzyStart || fuzzyEnd ? `url(#${gid})` : it.color;
    const fs = Math.min(0.45, fuzzyStart / w), fe = Math.min(0.45, fuzzyEnd / w);
    return (
      <g key={it.n.path} className={"tl-item" + (sel ? " sel" : "")} data-path={it.n.path}>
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
        {it.events?.map((ev, k) => (
          <path key={k} d={`M${x(ev.day)} ${top + 1} l${(h - 2) / 2} ${(h - 2) / 2} l${-(h - 2) / 2} ${(h - 2) / 2} l${-(h - 2) / 2} ${-(h - 2) / 2} z`} fill={colorOf(vault, ev.n.type)} stroke="#1b1f24"
            onPointerDown={(e) => { e.stopPropagation(); onSelect(ev.n.path); }}><title>{ev.n.title} · {spanLabel(vault, ev.n)}</title></path>
        ))}
        {/* history notes that are part of this one, as a strip inside the bar */}
        {childStrips(it, top + h - 4)}
        <text x={Math.max(x0, 0) + 5} y={top + h / 2 + 4} className="tl-label" pointerEvents="none">{it.label}</text>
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

  const eras = cals.default.def.eras ?? [];
  const totalH = Math.max(layout.height, 120);
  const createPreview = drag?.kind === "create" ? { a: Math.min(drag.x0, drag.x), b: Math.max(drag.x0, drag.x) } : null;
  const undated = [...vault.notes.values()].filter((n) => !vault.time.noteTime(n).dated && vault.time.noteTime(n).recurring).length;

  return (
    <div className="timeline">
      <div className="tl-toolbar">
        <label>Lanes
          <select value={mode} aria-label="Group lanes by" onChange={(e) => setMode(e.target.value as GroupMode)}>
            <option value="type">Type</option><option value="region">Region</option><option value="faction">Faction</option>
            <option value="part-of">Part of</option><option value="characters">Character lifelines</option><option value="custom">Property…</option>
          </select>
        </label>
        {mode === "custom" && <input value={custom} placeholder="property" aria-label="Group by property" onChange={(e) => setCustom(e.target.value)} />}
        <button className="icon" title="Zoom in" aria-label="Zoom in" onClick={() => zoomAt(cursor !== null ? x(cursor) : width / 2, 0.5)}>+</button>
        <button className="icon" title="Zoom out" aria-label="Zoom out" onClick={() => zoomAt(cursor !== null ? x(cursor) : width / 2, 2)}>−</button>
        <button onClick={fit} title="Show all of history">Fit</button>
        <label className="toggle" title="Shade the in-world time the party has played through"><input type="checkbox" checked={showPlayed} onChange={(e) => setShowPlayed(e.target.checked)} /> Played through</label>
        <button onClick={onNewSession} title="Create the next session note">New session</button>
        <div className="spacer" />
        <span className="muted" data-testid="timeline-count">{items.length} dated notes{undated ? ` · ${undated} repeating not shown` : ""} · {mode === "type" ? "drag on a lane to add" : "group by type to add by dragging"}</span>
      </div>
      <div className="tl-scroll" ref={host} onWheel={onWheel}>
        <svg width={width} height={totalH} className="tl-svg" data-testid="timeline"
          onPointerDown={(e) => {
            const y = e.clientY - (e.currentTarget as SVGSVGElement).getBoundingClientRect().top;
            if (y < AXIS) { down(e, "cursor"); return; }
            const g = layout.groups.find((gr) => y >= gr.y + HEAD && y < gr.y + HEAD + Math.max(1, gr.rows.length + 1) * ROW);
            if (g && mode === "type" && e.altKey === false && e.shiftKey) down(e, "create", { group: g.key });
            else if (g && mode === "type" && y >= g.y + HEAD + g.rows.length * ROW) down(e, "create", { group: g.key });
            else down(e, "pan");
          }}
          onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
          <defs>
            <pattern id="tl-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="6" fill="rgba(0,0,0,0.35)" /></pattern>
          </defs>
          {/* eras */}
          {eras.map((er, k) => {
            const cal = cals.default;
            const a = er.fromYear > -1e8 ? x(cal.daysBeforeYear(er.fromYear)) : -10;
            const b = er.toYear !== undefined ? x(cal.daysBeforeYear(er.toYear + 1)) : width + 10;
            if (b < 0 || a > width) return null;
            return <g key={"era" + k}><rect x={a} y={AXIS} width={b - a} height={totalH} fill={k % 2 ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.05)"} />
              <text x={Math.max(a, 0) + 4} y={AXIS + 13} className="tl-era">{er.name}</text></g>;
          })}
          {/* reigns and eras as notes */}
          {reigns.map((r) => {
            const a = Number.isFinite(r.from) ? x(r.from) : -10, b = Number.isFinite(r.to) ? x(r.to + 1) : width + 10;
            return <g key={r.n.path} className="tl-reign" onPointerDown={(e) => { e.stopPropagation(); onSelect(r.n.path); }}>
              <rect x={a} y={AXIS} width={Math.max(2, b - a)} height={totalH} fill={r.color} opacity={r.n.path === selected ? 0.16 : 0.08} />
              <rect x={a} y={AXIS + BAND - 4} width={Math.max(2, b - a)} height={3} fill={r.color} />
              <text x={Math.max(a, 0) + 4} y={AXIS + BAND - 6} className="tl-era" fill={r.color}>{r.n.title}</text>
              <title>{r.n.title} · {spanLabel(vault, r.n)}</title></g>;
          })}
          {/* played through */}
          {played.map(([a, b], k) => (
            <rect key={"pl" + k} x={x(a)} y={AXIS} width={Math.max(2, x(b + 1) - x(a))} height={totalH} fill="rgba(102,161,130,0.14)" pointerEvents="none"><title>Played through</title></rect>
          ))}
          {/* axis */}
          <rect x={0} y={0} width={width} height={AXIS} fill="#161a1f" />
          {ticks.map((tk) => (
            <g key={tk.t}>
              <line x1={x(tk.t)} x2={x(tk.t)} y1={tk.major ? 12 : 18} y2={totalH} stroke={tk.major ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.05)"} />
              <text x={x(tk.t) + 3} y={12} className={"tl-tick" + (tk.major ? " major" : "")}>{tk.label}</text>
            </g>
          ))}
          {/* lanes */}
          {layout.groups.map((g) => (
            <g key={g.key}>
              <text x={6} y={g.y + 15} className="tl-group" fill={g.color}>{g.key} <tspan className="muted">{g.rows.flat().length}</tspan></text>
              <line x1={0} x2={width} y1={g.y + HEAD - 2} y2={g.y + HEAD - 2} stroke="rgba(255,255,255,0.06)" />
              {g.rows.map((row, ri) => row.map((it) => bar(it, g.y + HEAD + ri * ROW)))}
              {mode === "type" && <rect x={0} y={g.y + HEAD + g.rows.length * ROW} width={width} height={ROW - 4} className="tl-add-lane"><title>Drag here to add a {g.key} with those dates</title></rect>}
            </g>
          ))}
          {createPreview && <rect x={createPreview.a} y={AXIS} width={createPreview.b - createPreview.a} height={totalH} fill="rgba(255,209,102,0.12)" stroke="#ffd166" strokeDasharray="4 3" pointerEvents="none" />}
          {/* the cursor */}
          {cursor !== null && (
            <g className="tl-cursor" pointerEvents="none">
              <line x1={x(cursor)} x2={x(cursor)} y1={0} y2={totalH} stroke="#ffd166" strokeWidth={1.5} />
              <rect x={x(cursor) - 4} y={AXIS - 10} width={8} height={10} fill="#ffd166" />
              <text x={x(cursor) + 6} y={AXIS - 2} className="tl-cursor-label">{cursorLabel(vault, Math.floor(cursor))}</text>
            </g>
          )}
          {drag && (drag.kind === "move" || drag.kind === "start" || drag.kind === "end") && Math.abs(drag.x - drag.x0) > 2 && (
            <text x={drag.x + 10} y={AXIS + 30} className="tl-drag-label">{(drag.x - drag.x0) * view.dpp > 0 ? "+" : "−"}{fmtDuration(Math.abs((drag.x - drag.x0) * view.dpp), year)}</text>
          )}
        </svg>
      </div>
    </div>
  );
}

function fmtDuration(days: number, year: number): string {
  if (days >= year * 0.9) return `${Math.round(days / year)} yr`;
  if (days >= year / 13) return `${Math.round(days / (year / 12))} mo`;
  return `${Math.round(days)} d`;
}
