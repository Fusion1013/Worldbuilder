import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { eclipseLabel, eclipsesOn, moonDay, planetsOn, planetWord, seasonAt, type Cursor, type Vault } from "@worldbuilder/core";
import { cursorLabel, PLAY_RATES, type StepUnit } from "./timeui.ts";
import { Popover } from "./FilterBar.tsx";
import { useWs } from "./workspace/store.ts";
import type { Clock, OwnDate } from "./workspace/time.ts";

/** Back, forward, play and the date: what the window's bar and a panel's own date share. */
function DateControls({ clock, cursor }: { clock: Clock; cursor: Cursor }) {
  const { time, vault, version } = useWs();
  const cals = vault.calendars;
  const { unit, playing } = time, on = playing === clock, unitName = unit === "event" ? "event" : unit === "decade" ? "10 years" : unit === "century" ? "100 years" : `one ${unit}`;
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    if (typed === null) return;
    const s = typed.trim();
    if (!s) { setTyped(null); setError(null); return; }
    const r = cals.parse(s);
    if ("error" in r) { setError(r.error); return; }
    time.go(clock, r.from);
    setTyped(null); setError(null);
  };
  const repeating = useMemo(() => [...vault.notes.values()].filter((n) => vault.time.noteTime(n).recurring), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  // what kind of day it is, on hover
  const title = () => {
    if (cursor === null) return "Timeless: everything is shown, properties at their present value";
    const moons = (cals.default.def.moons ?? []).filter((m) => m.cycle > 0).map((m) => `${m.name}: ${moonDay(cals.default, m, cursor).name}`);
    const planets = planetsOn(vault, cursor).filter((p) => p.state !== "visible").map((p) => `${p.planet.name}: ${planetWord(p.state)}`);
    const today = repeating.filter((n) => vault.time.occurring(n, cursor)).map((n) => n.title);
    return [cals.default.weekday(Math.floor(cursor)), seasonAt(cals.default, cursor)?.name, ...eclipsesOn(vault, cursor).map((e) => eclipseLabel(vault, e)), ...today.slice(0, 5), today.length > 5 && `${today.length - 5} more`,
      ...moons, ...planets, ...cals.list.filter((c) => c !== cals.default).map((c) => `${c.name}: ${cals.format(cursor, "day", c)}`)].filter(Boolean).join(" · ");
  };
  return (
    <>
      <button className="icon" title={unit === "event" ? "Back to the event before (,)" : `Back ${unitName} (,)`} aria-label="Step back" onClick={() => time.step(clock, -1)}>◀</button>
      {clock === "main" && <select value={unit} aria-label="Step size" title="How far a step goes" onChange={(e) => time.setUnit(e.target.value as StepUnit)}>
        <option value="day">day</option><option value="month">month</option>{!!cals.default.def.seasons?.length && <option value="season">season</option>}<option value="year">year</option>
        <option value="decade">10 years</option><option value="century">100 years</option><option value="event">next event</option>
      </select>}
      <button className="icon" title={unit === "event" ? "Forward to the next event (.)" : `Forward ${unitName} (.)`} aria-label="Step forward" onClick={() => time.step(clock, 1)}>▶</button>
      <button className={"icon" + (on ? " on" : "")} aria-label={on ? "Pause" : "Play"} title={(on ? "Pause" : "Play through history") + " (Space)"} data-testid={"time-play-" + clock} onClick={() => time.toggle(clock)}>{on ? "⏸" : "⏵"}</button>
      <input className={"time-date" + (error ? " bad" : "")} aria-label="Date" title={error ?? title()} data-testid={clock === "main" ? "time-date" : "time-date-" + clock}
        value={typed ?? cursorLabel(vault, cursor === null ? null : Math.floor(cursor))}
        onFocus={() => setTyped(cursor === null ? "" : cals.fc(Math.floor(cursor)))}
        onChange={(e) => { setTyped(e.target.value); setError(null); }}
        onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setTyped(null); setError(null); (e.target as HTMLInputElement).blur(); } }} />
      {error && <span className="query-error" role="alert">{error}</span>}
    </>
  );
}

/**
 * The window's time bar (UX review 2 §1.1): one row at the bottom, for every panel that follows the
 * window's date. The histogram is the scrubber; what's set once and left alone is under ⋯.
 */
export function TimeBar() {
  const { cursors, historyEdits, ownDate, previewing, setOwnDate, setTimeBar, setWindowDays, time, vault, version, windowDays } = useWs();
  const cursor = cursors.main, year = vault.calendars.default.meanYear, { range, present } = time;
  const bookmarks = useMemo(() => vault.bookmarks(), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const windows: [string, number | null][] = [["As each type says", null], ["1 month", Math.round(year / 12)], ["1 year", Math.round(year)], ["10 years", Math.round(year * 10)], ["100 years", Math.round(year * 100)], ["All history", Infinity]];
  if (windowDays !== null && !windows.some((w) => w[1] === windowDays)) windows.push([`${windowDays} days`, windowDays]);
  return (
    <div className="time-bar" role="group" aria-label="Time" data-testid="time-bar">
      <DateControls clock="main" cursor={cursor} />
      <button className={"chip" + (cursor === null ? " active" : "")} aria-pressed={cursor === null} title="Show everything, whatever its dates"
        onClick={() => time.go("main", cursor === null ? (present ?? range[0]) : null)}>Timeless</button>
      {present !== null && <button onClick={() => time.go("main", present)} title={`The world's present: ${cursorLabel(vault, present)} (Home)`}>Present</button>}
      <MiniTimeline vault={vault} version={version} range={range} moments={time.moments} cursor={cursor} bookmarks={bookmarks} onScrub={(t) => time.go("main", t)} />
      <Popover label="⋯" active={windowDays !== null || ownDate !== "none"} title="Bookmarks, play speed, how long history stays on the map, and panels with a date of their own" testid="time-more">
        <div className="time-more">
          {bookmarks.length > 0 && <label>Go to
            <select value="" aria-label="Bookmarks" onChange={(e) => { if (e.target.value !== "") time.go("main", Number(e.target.value)); }}>
              <option value="">a bookmark…</option>
              {bookmarks.map((b) => <option key={b.name} value={b.day}>{b.name} · {cursorLabel(vault, b.day)}</option>)}
            </select>
          </label>}
          {!previewing && <div className="row">
            <button disabled={cursor === null || Math.floor(cursor) === present} onClick={() => historyEdits.setPresent(cursor!)} title={cursor === null ? "Go to a date first" : `Make ${cursorLabel(vault, Math.floor(cursor))} the world's present`} data-testid="time-set-present">Set present to this date</button>
            <button disabled={cursor === null} onClick={() => void historyEdits.addBookmark(cursor!)} title={cursor === null ? "Go to a date first" : undefined} data-testid="time-bookmark">Bookmark this date…</button>
            <button onClick={() => historyEdits.setBookmarksOpen(true)} data-testid="time-bookmarks">Manage bookmarks…</button>
          </div>}
          <label>Play speed
            <select value={time.rate} aria-label="Play speed" onChange={(e) => time.setRate(Number(e.target.value))}>
              {PLAY_RATES.map((r, i) => <option key={r.label} value={i}>{r.label}</option>)}
            </select>
          </label>
          <label title="How long history stays on the map after it happened">Keep history on the map
            <select value={windows.findIndex((w) => w[1] === windowDays)} aria-label="Keep history on the map" data-testid="time-window" onChange={(e) => setWindowDays(windows[Number(e.target.value)][1])}>
              {windows.map(([label], i) => <option key={label} value={i}>{label}</option>)}
            </select>
          </label>
          <label title="A panel with its own date gets a small date control of its own">This date is for
            <select value={ownDate} aria-label="Which panels follow this date" data-testid="time-own" onChange={(e) => setOwnDate(e.target.value as OwnDate)}>
              <option value="none">every panel</option>
              <option value="timeline">all but the Timeline</option>
              <option value="map">the Timeline only</option>
            </select>
          </label>
          <div className="row">
            <button onClick={() => time.go("main", range[0])}>Earliest date</button>
            <button onClick={() => setTimeBar(false)} title="The date in the status bar opens it again" data-testid="time-hide">Hide this bar</button>
          </div>
        </div>
      </Popover>
    </div>
  );
}

/**
 * A panel's own small date control: when it doesn't follow the window's date, or is in a window of its
 * own, where the time bar isn't.
 */
export function PanelDate({ of }: { of: "map" | "timeline" }) {
  const { cursors, ownDate, setOwnDate } = useWs();
  const own = ownDate === of, ref = useRef<HTMLDivElement>(null);
  const [out, setOut] = useState(false);
  useLayoutEffect(() => setOut(ref.current!.ownerDocument !== document));
  return (
    <div ref={ref} className="panel-date" hidden={!own && !out} data-testid={"panel-date-" + of}>
      {(own || out) && <>
        <DateControls clock={own ? of : "main"} cursor={cursors[own ? of : "main"]} />
        {own && <><span className="muted">{of === "map" ? "Its own date (map, table, graph)" : "Its own date"}</span>
          <button onClick={() => setOwnDate("none")} title="Use the date in the time bar at the bottom of the window">Follow the window's date</button></>}
      </>}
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
