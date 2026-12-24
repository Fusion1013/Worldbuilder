// Sessions on two axes (DESIGN.md §9.11, HISTORY-UX.md §5.2): the days they were played on top, the
// days they tell of below, and a line from one to the other. A flashback's line goes back.
import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, GREGORIAN, spanLength, type Cursor, type NoteRecord, type Vault } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { spanLabel } from "../timeui.ts";
import { MenuList, type MenuItem } from "../workspace/Menu.tsx";

const REAL = new Calendar(GREGORIAN);
const realDay = (v: unknown): number | null => { const r = REAL.parse(v instanceof Date ? v.toISOString().slice(0, 10) : v); return r.ok && "value" in r ? REAL.span(r.value)[0] : null; };
interface Row { n: NoteRecord; real: number | null; from: number | null; to: number | null; flashback: boolean }

/** A few round dates across a span, in a calendar. */
function ticks(cal: Calendar, a: number, b: number, room: number): { t: number; label: string }[] {
  const days = b - a, out: { t: number; label: string }[] = [], y0 = cal.fromWorld(a).year, y1 = cal.fromWorld(b).year;
  if (days > cal.meanYear * 2) { const step = Math.max(1, Math.ceil((y1 - y0) / room)); for (let y = y0; y <= y1; y += step) out.push({ t: cal.toWorld({ year: y, month: 0, day: 1 }), label: cal.formatLong({ year: y, month: 0, day: 1 }, "year") }); }
  else if (days > 45) { const all: { t: number; label: string }[] = []; for (let y = y0; y <= y1; y++) cal.def.months.forEach((m, i) => { if (cal.monthExists(i, y) && !m.intercalary) all.push({ t: cal.toWorld({ year: y, month: i, day: 1 }), label: `${m.name} ${y}` }); }); const seen = all.filter((x) => x.t >= a && x.t <= b), step = Math.max(1, Math.ceil(seen.length / room)); out.push(...seen.filter((_, i) => i % step === 0)); }
  else { const step = Math.max(1, Math.ceil(days / room)); for (let t = Math.ceil(a); t <= b; t += step) out.push({ t, label: cal.formatLong(cal.fromWorld(t)) }); }
  return out.filter((x) => x.t >= a && x.t <= b);
}

export function SessionStrip({ vault, version, cursor, selected, match, onSelect, onCursor, onOpen, onPreview }: {
  vault: Vault; version: number; cursor: Cursor; selected: string | null; match: ((n: NoteRecord) => boolean) | null;
  onSelect: (path: string) => void; onCursor: (t: Cursor) => void; onOpen?: (path: string) => void; onPreview?: (path: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 800, h: 300 });
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; doc: Document; n: NoteRecord } | null>(null);
  useEffect(() => { const el = box.current!, ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); return () => ro.disconnect(); }, []);
  const rows = useMemo(() => vault.time.sessions(vault.notes.values()).filter((n) => !match || match(n)).map((n): Row => {
    const t = vault.time.noteTime(n);
    return { n, real: realDay(n.data["played-on"]), from: t.start ? t.from : null, to: t.start && Number.isFinite(t.to) ? t.to : t.start ? t.start.to : null, flashback: n.data.flashback === true };
  }), [vault, version, match]);
  const both = rows.filter((r) => r.real !== null && r.from !== null), real = rows.flatMap((r) => r.real ?? []), now = both.filter((r) => !r.flashback), world = (now.length ? now : both).flatMap((r) => [r.from!, r.to!]);
  const missing = rows.filter((r) => r.real === null || r.from === null);
  const pad = (a: number, b: number): [number, number] => { const p = Math.max(1, (b - a) * 0.05); return [a - p, b + p]; };
  const { w } = size, h = Math.max(170, Math.min(size.h - 60, 420)), L = 14, top = 44, low = h - 40;
  if (!both.length) return <div className="session-strip" ref={box} data-testid="session-strip"><div className="empty">{rows.length ? "No session has both a day it was played (played-on) and an in-world date yet." : "No sessions yet. New session makes the first one."}</div></div>;
  const [ra, rb] = pad(Math.min(...real), Math.max(...real)), [wa, wb] = pad(Math.min(...world), Math.max(...world));
  const rx = (t: number) => L + ((t - ra) / (rb - ra)) * (w - 2 * L), wx = (t: number) => L + ((t - wa) / (wb - wa)) * (w - 2 * L), room = Math.max(2, Math.floor(w / 130));
  const span = (r: Row[]) => { const now = r.filter((x) => !x.flashback); return now.length ? spanLength(vault.calendars, Math.min(...now.map((x) => x.from!)), Math.max(...now.map((x) => x.to!))) : ""; };
  // the days below are scaled by the sessions that aren't flashbacks: one 30 years back would squash
  // the rest onto one spot. A flashback outside them stands at the edge, with its date.
  const far = (r: Row): "" | "before" | "after" => r.to! < wa ? "before" : r.from! > wb ? "after" : "";
  const items = (n: NoteRecord): MenuItem[] => [
    ...(onOpen ? [{ label: "Open in Text view", onClick: () => onOpen(n.path) }] : []),
    { label: "Move cursor here", onClick: () => onCursor(vault.time.noteTime(n).from) },
    ...(onPreview ? [{ label: "Preview as players saw it then", testid: "session-preview", onClick: () => onPreview(n.path) }] : []),
  ];
  return (
    <div className="session-strip" ref={box} data-testid="session-strip">
      <div className="muted session-sum" data-testid="session-sum">{both.length} session{both.length === 1 ? "" : "s"} over {spanLength(vault.calendars, Math.min(...real), Math.max(...real), REAL)}; the party lived {span(both) || "no dated time"}</div>
      <svg width={w} height={h} className="tl-svg">
        <text x={L} y={12} className="tl-tick major">Played</text><text x={L} y={h - 4} className="tl-tick major">In the world</text>
        {ticks(REAL, ra, rb, room).map((t) => <g key={"r" + t.t}><line x1={rx(t.t)} x2={rx(t.t)} y1={top - 14} y2={top} stroke="var(--line)" /><text x={rx(t.t) + 3} y={top - 8} className="tl-tick">{t.label}</text></g>)}
        {ticks(vault.calendars.default, wa, wb, room).map((t) => <g key={"w" + t.t}><line x1={wx(t.t)} x2={wx(t.t)} y1={low} y2={low + 14} stroke="var(--line)" /><text x={wx(t.t) + 3} y={low + 15} className="tl-tick">{t.label}</text></g>)}
        <line x1={0} x2={w} y1={top} y2={top} stroke="var(--line)" /><line x1={0} x2={w} y1={low} y2={low} stroke="var(--line)" />
        {cursor !== null && cursor >= wa && cursor <= wb && <line x1={wx(cursor)} x2={wx(cursor)} y1={low - 10} y2={low + 16} stroke="#ffd166" strokeWidth={1.5} />}
        {both.map((r) => {
          const a = rx(r.real!), out = far(r), b0 = out === "before" ? 4 : out ? w - 10 : wx(r.from!), b1 = out ? b0 + 6 : Math.max(b0 + 4, wx(r.to! + 1)), c = colorOf(vault, r.n.type), on = r.n.path === selected;
          return (
            <g key={r.n.path} className={"ss-item" + (on ? " on" : "")} role="button" tabIndex={0} aria-label={`${r.n.title}, ${spanLabel(vault, r.n)}`} data-testid="ss-item" data-path={r.n.path}
              onClick={() => onSelect(r.n.path)} onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); onSelect(r.n.path); } }}
              onContextMenu={(e) => { e.preventDefault(); onSelect(r.n.path); setMenu({ at: { x: e.clientX, y: e.clientY }, doc: e.currentTarget.ownerDocument, n: r.n }); }}>
              <title>{r.n.title} · played {String(r.n.data["played-on"])} · {spanLabel(vault, r.n)}{r.flashback ? " · flashback" : ""}</title>
              <path d={`M${a} ${top} L${b0} ${low} H${b1} Z`} fill={c} opacity={on ? 0.45 : 0.22} />
              <line x1={a} y1={top} x2={(b0 + b1) / 2} y2={low} stroke={on ? "#fff" : c} strokeWidth={on ? 2 : 1.5} strokeDasharray={r.flashback ? "5 4" : undefined} />
              <circle cx={a} cy={top} r={6} fill={c} stroke={on ? "#fff" : "#1b1f24"} />
              <rect x={b0} y={low - 4} width={b1 - b0} height={8} rx={2} fill={c} stroke={on ? "#fff" : "none"} />
              {out && <text x={out === "before" ? 4 : w - 4} y={low - 10} textAnchor={out === "before" ? "start" : "end"} className="tl-label" data-testid="ss-far">{out === "before" ? "← " : ""}{spanLabel(vault, r.n)}{out === "after" ? " →" : ""}</text>}
              <text x={a} y={top + 20} textAnchor={a > w - 80 ? "end" : a < 60 ? "start" : "middle"} className="tl-label">{typeof r.n.data.session === "number" ? r.n.data.session : r.n.title}</text>
            </g>
          );
        })}
      </svg>
      {missing.length > 0 && <div className="muted small">Not drawn, for want of a date: {missing.map((r, i) => <span key={r.n.path}>{i > 0 && ", "}<button className="linkish" onClick={() => onSelect(r.n.path)}>{r.n.title}</button> ({r.real === null ? "played-on" : "in-world"})</span>)}</div>}
      {menu && <MenuList label={menu.n.title} at={menu.at} doc={menu.doc} items={items(menu.n)} onClose={() => setMenu(null)} />}
    </div>
  );
}
