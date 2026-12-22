import { useEffect, useMemo, useRef, useState } from "react";
import { eclipseLabel, eclipsesOn, moonDay, planetsOn, planetWord, seasonAt, seasonStart, type Cursor, type Vault } from "@worldbuilder/core";
import { cursorLabel, PLAY_RATES, setFastPlay, worldRange, type StepUnit } from "./timeui.ts";
import { Popover } from "./FilterBar.tsx";

export type SyncGroup = "main" | "none";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  onChange: (t: Cursor) => void;
  sync: SyncGroup;
  onSync: (s: SyncGroup) => void;
  /** Days of history shown before the cursor (null: each type's own linger). */
  windowDays: number | null;
  onWindow: (d: number | null) => void;
  /** Label for what this bar drives ("map", "timeline"). */
  what: string;
}

/**
 * The time bar under a map (design §9.9): date in the world calendar, step and play controls,
 * Timeless, Present and bookmarks, the history window, sync group, and a mini-timeline showing how
 * busy each period is. Click or drag the mini-timeline to scrub.
 */
export function TimeBar({ vault, version, cursor, onChange, sync, onSync, windowDays, onWindow, what }: Props) {
  const cals = vault.calendars;
  const year = cals.default.meanYear;
  const range = useMemo(() => worldRange(vault), [vault, version]);
  const moments = useMemo(() => vault.time.moments(vault.notes.values()), [vault, version]);
  const bookmarks = useMemo(() => vault.bookmarks(), [vault, version]);
  const [unit, setUnit] = useState<StepUnit>("year");
  const [rate, setRate] = useState(3);
  const [playing, setPlaying] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [typedError, setTypedError] = useState<string | null>(null);
  const cur = useRef(cursor);
  cur.current = cursor;
  const change = useRef(onChange);
  change.current = onChange;

  // playback: advance by `rate` per second, stop at the end of the range
  useEffect(() => {
    if (!playing) return;
    let last = performance.now(), raf = 0;
    const perSec = PLAY_RATES[rate].days(year);
    const frame = (now: number) => {
      const dt = Math.min(1, (now - last) / 1000);   // slow or throttled frames keep the real speed; a long pause (hidden tab) doesn't jump ahead
      last = now;
      const t = (cur.current ?? range[0]) + perSec * dt;
      if (t >= range[1]) { change.current(range[1]); setPlaying(false); return; }
      cur.current = t;
      change.current(t);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, range, year]);

  useEffect(() => {
    if (!playing || PLAY_RATES[rate].days(year) < year) return;
    setFastPlay(true);
    return () => setFastPlay(false);
  }, [playing, rate, year]);

  const step = (dir: 1 | -1) => {
    const t = cursor ?? vault.present() ?? range[0];
    if (unit === "event") {
      const next = dir > 0 ? moments.find((m) => m > t + 0.5) : [...moments].reverse().find((m) => m < t - 0.5);
      if (next !== undefined) onChange(next);
      return;
    }
    if (unit === "season") {
      const next = seasonStart(cals.default, t, dir);
      if (next !== undefined) onChange(next);
      return;
    }
    const [n, u] = unit === "decade" ? [10, "year"] as const : unit === "century" ? [100, "year"] as const : [1, unit];
    onChange(cals.add(Math.floor(t), dir * n, u));
  };

  const commitTyped = () => {
    if (typed === null) return;
    const s = typed.trim();
    if (!s) { setTyped(null); setTypedError(null); return; }
    const r = cals.parse(s);
    if ("error" in r) { setTypedError(r.error); return; }
    onChange(r.from);
    setTyped(null); setTypedError(null);
  };

  const weekday = cursor !== null ? cals.default.weekday(Math.floor(cursor)) : undefined;
  const season = cursor !== null ? seasonAt(cals.default, cursor)?.name : undefined;
  const moons = cursor !== null ? (cals.default.def.moons ?? []).filter((m) => m.cycle > 0).map((m) => `${m.name}: ${moonDay(cals.default, m, cursor).name}`) : [];
  const planets = cursor !== null ? planetsOn(vault, cursor).filter((p) => p.state !== "visible").map((p) => `${p.planet.name}: ${planetWord(p.state)}`) : [];
  const repeating = useMemo(() => [...vault.notes.values()].filter((n) => vault.time.noteTime(n).recurring), [vault, version]);
  const today = cursor !== null ? repeating.filter((n) => vault.time.occurring(n, cursor)).map((n) => n.title) : [];
  const skyToday = cursor !== null ? eclipsesOn(vault, cursor).map((e) => eclipseLabel(vault, e)) : [];
  const title = cursor === null ? "Timeless: everything is shown, properties at their present value"
    : [weekday, season, ...skyToday, ...today.slice(0, 5), today.length > 5 && `${today.length - 5} more`, ...moons, ...planets, ...cals.list.filter((c) => c !== cals.default).map((c) => `${c.name}: ${cals.format(cursor, "day", c)}`)].filter(Boolean).join(" · ");
  const windows: [string, number | null][] = [["By type", null], ["1 month", Math.round(year / 12)], ["1 year", Math.round(year)], ["10 years", Math.round(year * 10)], ["100 years", Math.round(year * 100)], ["All history", Infinity]];

  return (
    <div className="time-bar" role="group" aria-label={`Time for the ${what}`}>
      <div className="time-controls">
        <button className="icon" title="Earliest date" aria-label="Go to the earliest date" onClick={() => onChange(range[0])}>⏮</button>
        <button className="icon" title={`Back one ${unit}`} aria-label="Step back" onClick={() => step(-1)}>◀</button>
        <select value={unit} aria-label="Step size" onChange={(e) => setUnit(e.target.value as StepUnit)}>
          <option value="day">day</option><option value="month">month</option>{!!cals.default.def.seasons?.length && <option value="season">season</option>}<option value="year">year</option>
          <option value="decade">10 years</option><option value="century">100 years</option><option value="event">next event</option>
        </select>
        <button className="icon" title={`Forward one ${unit}`} aria-label="Step forward" onClick={() => step(1)}>▶</button>
        <button className={"icon" + (playing ? " on" : "")} aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play through history"}
          onClick={() => { if (!playing && (cursor === null || cursor >= range[1] - 1)) onChange(range[0]); setPlaying(!playing); }}>{playing ? "⏸" : "⏵"}</button>
        <select value={rate} aria-label="Play speed" onChange={(e) => setRate(Number(e.target.value))}>
          {PLAY_RATES.map((r, i) => <option key={r.label} value={i}>{r.label}</option>)}
        </select>
        <input className={"time-date" + (typedError ? " bad" : "")} aria-label="Date" title={typedError ?? title} data-testid="time-date"
          value={typed ?? cursorLabel(vault, cursor === null ? null : Math.floor(cursor))}
          onFocus={() => setTyped(cursor === null ? "" : cals.fc(Math.floor(cursor)))}
          onChange={(e) => { setTyped(e.target.value); setTypedError(null); }}
          onBlur={commitTyped} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setTyped(null); setTypedError(null); (e.target as HTMLInputElement).blur(); } }} />
        <button className={"chip" + (cursor === null ? " active" : "")} aria-pressed={cursor === null} title="Show everything, whatever its dates"
          onClick={() => { setPlaying(false); onChange(cursor === null ? (vault.present() ?? range[0]) : null); }}>Timeless</button>
        {vault.present() !== null && <button onClick={() => { setPlaying(false); onChange(vault.present()); }} title={`The world's present: ${cursorLabel(vault, vault.present())}`}>Present</button>}
        {bookmarks.length > 0 && (
          <select value="" aria-label="Bookmarks" onChange={(e) => { if (e.target.value !== "") { setPlaying(false); onChange(Number(e.target.value)); } }}>
            <option value="">Bookmarks…</option>
            {bookmarks.map((b) => <option key={b.name} value={b.day}>{b.name} · {cursorLabel(vault, b.day)}</option>)}
          </select>
        )}
        <Popover label={windowDays === null ? "Window" : `Window: ${windows.find((w) => w[1] === windowDays)?.[0] ?? `${windowDays} d`}`} active={windowDays !== null}
          title="How long history stays on the map after it happened">
          <div className="pick-list">
            {windows.map(([label, d]) => (
              <label key={label} className="pick-row"><input type="radio" checked={windowDays === d} onChange={() => onWindow(d)} />{label}</label>
            ))}
          </div>
        </Popover>
        <label className="toggle" title="Bars in the same sync group share one time cursor">
          Sync
          <select value={sync} aria-label={`Sync group of the ${what}`} onChange={(e) => onSync(e.target.value as SyncGroup)}>
            <option value="main">Main</option><option value="none">None</option>
          </select>
        </label>
        {typedError && <span className="query-error" role="alert">{typedError}</span>}
      </div>
      <MiniTimeline vault={vault} version={version} range={range} moments={moments} cursor={cursor} bookmarks={bookmarks} onScrub={(t) => { setPlaying(false); onChange(t); }} />
    </div>
  );
}

/** Event density over the world's span, bookmarks, and the cursor. Drag to scrub. */
function MiniTimeline({ vault, version, range, moments, cursor, bookmarks, onScrub }: {
  vault: Vault; version: number; range: [number, number]; moments: number[]; cursor: Cursor;
  bookmarks: { name: string; day: number }[]; onScrub: (t: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const c = ref.current!;
    const ro = new ResizeObserver(() => setW(c.clientWidth));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1, H = 26;
    c.width = w * dpr; c.height = H * dpr;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, H);
    const [a, b] = range;
    const x = (t: number) => ((t - a) / (b - a)) * w;
    // density
    const bins = Math.max(10, Math.floor(w / 3));
    const counts = new Array(bins).fill(0);
    for (const m of moments) { const k = Math.floor(((m - a) / (b - a)) * bins); if (k >= 0 && k < bins) counts[k]++; }
    const max = Math.max(1, ...counts);
    ctx.fillStyle = "rgba(224,178,92,0.55)";
    counts.forEach((n, k) => { if (!n) return; const h = 2 + (14 * Math.sqrt(n / max)); ctx.fillRect((k * w) / bins, H - 4 - h, Math.max(1, w / bins - 1), h); });
    // axis: a few year labels
    ctx.fillStyle = "#8b949e"; ctx.font = "10px system-ui, sans-serif"; ctx.textBaseline = "top";
    const cal = vault.calendars.default;
    const years = (b - a) / cal.meanYear;
    const stepY = niceStep(years / Math.max(2, Math.floor(w / 90)));
    const y0 = cal.fromWorld(a).year, y1 = cal.fromWorld(b).year;
    for (let y = Math.ceil(y0 / stepY) * stepY; y <= y1; y += stepY) {
      const px = x(cal.daysBeforeYear(y) + (cal.def.epochOffset ?? 0));
      ctx.fillRect(px, 0, 1, 4);
      ctx.fillText(vault.calendars.format(cal.daysBeforeYear(y) + (cal.def.epochOffset ?? 0), "year"), px + 2, 0);
    }
    // bookmarks
    for (const bm of bookmarks) { ctx.fillStyle = "#66a182"; ctx.fillRect(x(bm.day) - 1, 10, 2, H - 10); }
    // cursor
    if (cursor !== null) { ctx.fillStyle = "#ffd166"; ctx.fillRect(x(cursor) - 1, 0, 2.5, H); }
  }, [w, range, moments, cursor, bookmarks, vault, version]);

  const scrub = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    onScrub(range[0] + f * (range[1] - range[0]));
  };
  return (
    <canvas ref={ref} className="mini-timeline" aria-label="Scrub through time" data-testid="mini-timeline"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); scrub(e); }}
      onPointerMove={(e) => { if (e.buttons & 1) scrub(e); }} />
  );
}

/** 1, 2, 5, 10, 20, 50… */
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return Math.max(1, (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p);
}
