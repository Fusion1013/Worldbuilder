/**
 * The Almanac (ALMANAC.md §6.1): one month in the world's own week, the chosen day beside it, and the
 * year below. The chosen day is the time cursor, so the map follows; paging through months leaves it alone.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { eclipses, eclipseLabel, eclipsesOn, hasMonth, almanacSpan, monthPage, moonsOn, nearestMonth, planetsOn, planetWord, seasonAt, stepMonth, yearPage, type AlmanacEntry, type AlmanacKind, type Calendar, type Cursor, type MoonDay, type NoteRecord, type Eclipse, type Vault, type VagueEntry } from "@worldbuilder/core";
import { Popover } from "../FilterBar.tsx";
import { colorOf } from "../mapstyle.ts";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";
import { seasonColor } from "../timeui.ts";
import { DayInfluences } from "./Influences.tsx";
import { WhenSearch } from "./WhenSearch.tsx";
import { MenuList } from "../workspace/Menu.tsx";

type Layer = AlmanacKind | "moons" | "planets" | "eclipse" | "influence";
/** Kept with the layout. */
export interface AlmanacPrefs { hide?: Layer[]; calendar?: string }
const LAYERS: [Layer, string][] = [["moons", "Moons"], ["planets", "Planets"], ["eclipse", "Eclipses"], ["festival", "Festivals and other repeating dates"], ["farming", "Planting and harvest"], ["event", "Dated notes"], ["session", "Sessions"], ["portal", "Portals opening"], ["influence", "Influences"]];

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  onCursor: (t: Cursor) => void;
  match: ((n: NoteRecord) => boolean) | null;
  selected: string | null;
  onOpen: (path: string) => void;
  onNew: (r: NewNoteRequest) => void;
  prefs: AlmanacPrefs;
  onPrefs: (p: AlmanacPrefs) => void;
}

/** The moon as it looks: dark, half lit from one side, or full. */
export function MoonIcon({ on, color, size = 10 }: { on: MoonDay; color?: string; size?: number }) {
  const lit = (1 - Math.cos(on.phase * 2 * Math.PI)) / 2;
  const name = on.name, c = color ?? "#d8dee9", r = 5;
  const f = name === "new" ? 0 : name === "full" ? 1 : name.endsWith("quarter") ? 0.5 : lit;
  const waxing = name.startsWith("waxing") || name === "first quarter";
  // the lit half's edge, then the terminator: a half ellipse bulging either way
  const k = r * Math.abs(1 - 2 * f), side = waxing ? 1 : 0, bulge = f > 0.5 ? side : 1 - side;
  return (
    <svg className="al-moon" width={size} height={size} viewBox="-6 -6 12 12" aria-hidden>
      <circle r={r} fill={f === 1 ? c : "#0e1114"} stroke={c} strokeWidth={1.2} />
      {f > 0 && f < 1 && <path d={`M0 ${-r} A${r} ${r} 0 0 ${side} 0 ${r} A${k} ${r} 0 0 ${bulge} 0 ${-r}`} fill={c} />}
    </svg>
  );
}

/** The height of a bar with the gap under it. */
const BAR_H = 18, MAX_BARS = 3;
interface Bar { e: AlmanacEntry; at: number; to: number; lane: number; /** It goes on in the next row. */ more: boolean; /** It began before this row. */ on: boolean }
/** What lasts several days in one week, as bars over its days; what doesn't fit stays in the days. */
function barsOf(cells: (number | null)[], entries: (day: number) => AlmanacEntry[], first: number): { bars: Bar[]; lanes: number; drawn: Set<AlmanacEntry> } {
  const spans = new Map<AlmanacEntry, { at: number; to: number }>();
  cells.forEach((d, k) => { if (d !== null) for (const e of entries(d)) if (e.to > e.from) { const s = spans.get(e); if (s) s.to = k; else spans.set(e, { at: k, to: k }); } });
  const bars: Bar[] = [], ends: number[] = [], drawn = new Set<AlmanacEntry>();
  for (const [e, s] of [...spans].sort((a, b) => a[1].at - b[1].at || b[1].to - a[1].to)) {
    let lane = ends.findIndex((x) => x < s.at);
    if (lane < 0) { if (ends.length >= MAX_BARS) continue; lane = ends.length; }
    ends[lane] = s.to;
    drawn.add(e);
    bars.push({ e, ...s, lane, more: e.to > first + cells[s.to]! - 1, on: e.from < first + cells[s.at]! - 1 });
  }
  return { bars, lanes: ends.length, drawn };
}

const pad = (n: number) => String(n).padStart(2, "0");

export function AlmanacView({ vault, version, cursor, onCursor, match, selected, onOpen, onNew, prefs, onPrefs }: Props) {
  const cals = vault.calendars, world = cals.default;
  const cal = cals.get(prefs.calendar) ?? world;
  const hidden = useMemo(() => new Set(prefs.hide ?? []), [prefs.hide]);
  const now = cursor === null ? null : Math.floor(cursor);

  // the month in view: the cursor's, until another is paged to
  const monthOf = (t: number, c: Calendar) => { const d = c.fromWorld(t); return { year: d.year, month: d.month }; };
  const [page, setPage] = useState(() => monthOf(now ?? vault.present() ?? world.toWorld({ year: world.def.firstYear ?? 1, month: nearestMonth(world, world.def.firstYear ?? 1, 0), day: 1 }), cal));
  const seen = useRef({ now, cal });
  if (seen.current.now !== now || seen.current.cal !== cal) {
    const was = seen.current;
    seen.current = { now, cal };
    // another calendar keeps the days in view: the cursor's, else the month that was open
    let t = now;
    if (was.cal !== cal) {
      const first = was.cal.toWorld({ year: page.year, month: nearestMonth(was.cal, page.year, page.month), day: 1 }), d = now === null ? null : was.cal.fromWorld(now);
      if (!d || d.year !== page.year || d.month !== page.month) t = first;
    }
    if (t !== null) { const p = monthOf(t, cal); if (p.year !== page.year || p.month !== page.month) setPage(p); }
  }
  const year = page.year, month = hasMonth(cal, page.year, page.month) ? page.month : nearestMonth(cal, page.year, page.month);
  const open = (y: number, m: number) => setPage({ year: y, month: nearestMonth(cal, y, m) });

  const show = useMemo(() => (n: AlmanacEntry) => !hidden.has(n.kind), [hidden]);
  const m = useMemo(() => monthPage(vault, year, month, { cal, match }), [vault, version, year, month, cal, match]);
  const y = useMemo(() => yearPage(vault, year, { cal, match }), [vault, version, year, cal, match]);
  const today = useMemo(() => (now === null ? null : almanacSpan(vault, now, now, match)), [vault, version, now, match]);
  // what comes next, for a year from the day shown: once each, sessions, festivals and eclipses among it
  const coming = useMemo(() => {
    const at = now ?? vault.present();
    if (at === null) return [];
    const to = at + Math.ceil(world.meanYear), seen = new Set<string>();
    const out: { t: number; e?: AlmanacEntry; sky?: Eclipse }[] = [];
    for (const e of almanacSpan(vault, at + 1, to, match).entries.sort((a, b) => a.from - b.from)) if (e.from > at && e.end !== "end" && !hidden.has(e.kind) && !seen.has(e.n.path)) { seen.add(e.n.path); out.push({ t: e.from, e }); }
    if (!hidden.has("eclipse")) for (const sky of eclipses(vault, at + 1, to).slice(0, 3)) out.push({ t: sky.day, sky });
    return out.sort((a, b) => a.t - b.t).slice(0, 8);
  }, [vault, version, now, match, hidden, world]);
  const inView = now !== null && now >= m.layout.from && now < m.layout.from + m.layout.days;
  const seasons = [...new Set(m.days.map((d) => d.season).filter((s) => !!s))];

  // ---- adding
  const add = (t: number, yearly: boolean) => {
    const d = cal.fromWorld(t), other = cal !== world ? { "fc-calendar": cal.name } : {};
    const label = cals.format(t, "day", cal);
    if (yearly) onNew({ type: vault.schemas.has("recurring-event") ? "recurring-event" : "event", folder: "History", props: { "fc-date": `*-${pad(d.month + 1)}-${pad(d.day)}`, ...other }, what: `every year on ${d.day} ${cal.def.months[d.month].name}` });
    else onNew({ type: "event", folder: "History", props: { "fc-date": cals.fc(t, "day", cal), ...other }, what: `on ${label}` });
  };
  /** An event that places an eclipse: lunar at a full moon, solar at a new one. */
  const addSky = (t: number) => {
    const all = moonsOn(vault, t), far = (p: number) => Math.min(Math.abs(p - 0.5), p, 1 - p), q = [...all].sort((a, b) => far(a.on.phase) - far(b.on.phase))[0];
    const sky = Math.abs(q.on.phase - 0.5) < 0.25 ? "total lunar" : "total solar";
    onNew({ type: "event", folder: "History", props: { "fc-date": cals.fc(t, "day", cal), ...(cal !== world ? { "fc-calendar": cal.name } : {}), sky, ...(all.length > 1 ? { "sky-moon": q.moon.name } : {}) }, what: `with a ${sky} eclipse on ${cals.format(t, "day", cal)}` });
  };
  const [searching, setSearching] = useState(false);
  const moonNote = (s: string | undefined) => (s ? vault.resolve(s.replace(/^\[\[|\]\]$/g, "").split(/[#|]/)[0].trim()) : undefined);
  const moonColor = (e: Eclipse) => world.def.moons?.find((x) => x.name === e.moons[0])?.color ?? "#d8dee9";
  const [menu, setMenu] = useState<{ x: number; y: number; t: number; doc: Document } | null>(null);

  // ---- moving by key: the focus follows the day, also into another month
  const grid = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  useEffect(() => { if (refocus.current) { refocus.current = false; grid.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus(); } });
  const onKey = (e: React.KeyboardEvent) => {
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -m.layout.columns, ArrowDown: m.layout.columns } as Record<string, number>)[e.key];
    if (!step || e.ctrlKey || e.altKey || e.metaKey) return;
    const at = Number((e.target as HTMLElement).dataset.day);
    if (!Number.isFinite(at)) return;
    e.preventDefault();
    refocus.current = true;
    onCursor(at + step);
  };

  const what = (e: AlmanacEntry | VagueEntry) => {
    const labels = vault.schemas.resolve(e.n.type)?.dates;
    const end = e.kind === "portal" ? (e.end === "end" ? "closes" : "opens") : e.end === "start" ? (labels?.start ?? "begins") : e.end === "end" ? (labels?.end ?? "ends") : "";
    const span = !e.end && e.to > e.from && !("precision" in e) ? `${cals.format(e.from, "day", cal)} – ${cals.format(e.to, "day", cal)}` : "";
    return [e.approximate && "about then", end.toLowerCase(), span].filter(Boolean).join(" · ");
  };
  const row = (e: AlmanacEntry | VagueEntry, i: number) => (
    <li key={e.n.path + i}>
      <button className={"linkish" + (selected === e.n.path ? " on" : "")} onClick={() => onOpen(e.n.path)}><span className="dot" style={{ background: colorOf(vault, e.n.type) }} />{e.n.title}</button>
      {what(e) && <span className="muted"> {what(e)}</span>}
    </li>
  );
  const focusDay = inView ? now : m.layout.from;
  const vagueMonth = m.vague.filter(show), vagueYear = y.vague.filter(show);
  const pct = (t: number) => `${((t - y.from) / (y.to + 1 - y.from)) * 100}%`;

  return (
    <div className="almanac" data-testid="almanac">
      <div className="al-head">
        <button className="icon" aria-label="Previous month" title="Previous month" onClick={() => setPage(stepMonth(cal, year, month, -1))}>‹</button>
        <select value={month} aria-label="Month" onChange={(e) => open(year, Number(e.target.value))}>
          {y.months.map((x) => <option key={x.month} value={x.month}>{x.name}</option>)}
        </select>
        <YearInput year={year} onYear={(v) => open(v, month)} />
        <button className="icon" aria-label="Next month" title="Next month" onClick={() => setPage(stepMonth(cal, year, month, 1))}>›</button>
        <span className="muted" title={cal.era(year)?.name}>{cal.era(year)?.abbr ?? cal.def.epochName}</span>
        {seasons.map((s) => <span key={s.name} className="al-season"><i style={{ background: seasonColor(world.def, s) }} />{s.name}</span>)}
        <div className="spacer" />
        {now !== null && !inView && <button onClick={() => setPage(monthOf(now, cal))} title="Back to the month of the time cursor">{cals.format(now, "day", cal)}</button>}
        {cals.list.length > 1 && (
          <select value={cal.id} aria-label="Calendar" onChange={(e) => onPrefs({ ...prefs, calendar: e.target.value === world.id ? undefined : e.target.value })}>
            {cals.list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <button aria-expanded={searching} className={searching ? "on" : ""} onClick={() => setSearching(!searching)}>When is the next…?</button>
        <Popover label="Show" active={hidden.size > 0} title="What the almanac shows">
          <div className="pick-list">
            {LAYERS.map(([k, label]) => (
              <label key={k} className="pick-row"><input type="checkbox" checked={!hidden.has(k)} onChange={(e) => onPrefs({ ...prefs, hide: e.target.checked ? [...hidden].filter((x) => x !== k) : [...hidden, k] })} />{label}</label>
            ))}
          </div>
        </Popover>
      </div>

      {searching && <WhenSearch vault={vault} version={version} now={now} onGo={onCursor} onSave={(occurs) => onNew({ type: vault.schemas.has("recurring-event") ? "recurring-event" : "event", folder: "History", props: { occurs }, what: `whenever ${occurs}` })} />}

      <div className="al-body">
        <div className="al-month">
          <div ref={grid} className="al-grid" role="group" aria-label={`${m.layout.name} ${year}`} style={{ gridTemplateColumns: `repeat(${m.layout.columns}, minmax(0, 1fr))` }} onKeyDown={onKey} data-testid="almanac-month">
            {m.layout.weekdays?.map((w, i) => <div key={"w" + i} className="al-weekday" title={w}>{w}</div>)}
            {m.layout.rows.flatMap((r, i) => { const line = i + (m.layout.weekdays ? 2 : 1), week = barsOf(r.cells, (d) => m.days[d - 1].entries.filter(show), m.layout.from); return [...r.cells.map((d, k) => {
              if (d === null) return null;
              const x = m.days[d - 1], on = x.t === now, list = x.entries.filter((e) => show(e) && !week.drawn.has(e)), all = x.entries.filter(show), moons = hidden.has("moons") ? [] : x.moons, dark = hidden.has("eclipse") ? [] : x.eclipses, planets = hidden.has("planets") ? [] : x.planets;
              const title = [cals.format(x.t, "day", cal), x.season?.name, ...moons.map((q) => `${q.moon.name}: ${q.on.name}`), ...dark.map((e) => eclipseLabel(vault, e)), ...planets.map((q) => `${q.planet.name}: ${planetWord(q.state)}`), ...all.map((e) => e.n.title)].filter(Boolean).join("\n");
              return (
                <button key={`${i}/${k}`} className={"al-day" + (on ? " on" : "") + (r.free ? " free" : "")} aria-pressed={on} aria-label={title.replace(/\n/g, ", ")} title={title} tabIndex={x.t === focusDay ? 0 : -1} data-day={x.t}
                  style={{ gridRow: line, gridColumn: k + 1, ...(x.season && { borderBottomColor: seasonColor(world.def, x.season) }) }}
                  onClick={() => onCursor(x.t)} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, t: x.t, doc: e.currentTarget.ownerDocument }); }}>
                  <span className="al-num">{d}<span className="al-moons">{moons.map((q) => <MoonIcon key={q.moon.name} on={q.on} color={q.moon.color} />)}</span></span>
                  {week.lanes > 0 && <span style={{ flex: "none", height: week.lanes * BAR_H - 2 }} />}
                  {dark.map((e, j) => <span key={"e" + j} className="al-chip al-eclipse" style={{ "--c": moonColor(e) } as React.CSSProperties}>{e.name}</span>)}
                  {planets.map((q) => <span key={"p" + q.planet.name} className="al-chip al-planet" style={{ "--c": q.planet.color ?? "#d8dee9" } as React.CSSProperties}>{q.planet.name} {q.state}</span>)}
                  {list.slice(0, 3).map((e, j) => <span key={j} className="al-chip" style={{ "--c": colorOf(vault, e.n.type) } as React.CSSProperties}>{e.n.title}</span>)}
                  {list.length > 3 && <span className="al-more">+{list.length - 3}</span>}
                </button>
              );
            }), ...week.bars.map((b) => (
              <button key={`${i}/${b.e.n.path}/${b.e.from}`} className={"al-bar" + (b.more ? " more" : "") + (b.on ? " on" : "")} style={{ gridRow: line, gridColumn: `${b.at + 1} / ${b.to + 2}`, marginTop: 20 + b.lane * BAR_H, "--c": colorOf(vault, b.e.n.type) } as React.CSSProperties}
                title={`${b.e.n.title}\n${cals.format(b.e.from, "day", cal)} – ${cals.format(b.e.to, "day", cal)}`} tabIndex={-1} onClick={() => onOpen(b.e.n.path)}>{b.e.n.title}</button>
            ))]; })}
          </div>
          {vagueMonth.length > 0 && <div className="al-vague" data-testid="almanac-vague-month"><h4>Some time in {m.layout.name}</h4><ul>{vagueMonth.map(row)}</ul></div>}
        </div>

        <div className="al-side" data-testid="almanac-day">
          {now === null || !today ? <div className="muted">No date is set. Click a day to go there; the map follows.</div> : (
            <>
              <h3>{cals.format(now, "day", cal)}</h3>
              <div className="muted">{[cal.weekday(now), seasonAt(world, now)?.name, ...cals.list.filter((c) => c !== cal).map((c) => cals.format(now, "day", c))].filter(Boolean).join(" · ")}</div>
              {!hidden.has("moons") && moonsOn(vault, now).length > 0 && <ul>{moonsOn(vault, now).map((q) => <li key={q.moon.name}><MoonIcon on={q.on} color={q.moon.color} size={13} /> {moonNote(q.moon.note) ? <button className="linkish" onClick={() => onOpen(moonNote(q.moon.note)!)}>{q.moon.name}</button> : q.moon.name} <span className="muted">{q.on.name}</span></li>)}</ul>}
              {!hidden.has("planets") && (world.def.planets?.length ?? 0) > 0 && <ul data-testid="almanac-planets">{planetsOn(vault, now).map((q) => <li key={q.planet.name}><span className="dot" style={{ background: q.planet.color ?? "#d8dee9" }} />{moonNote(q.planet.note) ? <button className="linkish" onClick={() => onOpen(moonNote(q.planet.note)!)}>{q.planet.name}</button> : q.planet.name} <span className="muted">{planetWord(q.state)}{q.span ? `, until ${cals.format(q.span.to, "day", cal)}` : ""}</span></li>)}</ul>}
              {!hidden.has("eclipse") && eclipsesOn(vault, now).length > 0 && <ul data-testid="almanac-eclipses">{eclipsesOn(vault, now).map((e, i) => <li key={i}><b>{eclipseLabel(vault, e)}</b>{e.note && <span className="muted"> set by <button className="linkish" onClick={() => onOpen(e.note!)}>{vault.get(e.note)?.title}</button></span>}</li>)}</ul>}
              {today.entries.some(show) ? <ul>{today.entries.filter(show).map(row)}</ul> : (hidden.has("eclipse") || !eclipsesOn(vault, now).length) && <div className="muted">Nothing on this day.</div>}
              {!hidden.has("influence") && <DayInfluences vault={vault} version={version} day={now} onOpen={onOpen} />}
              <div className="al-add">
                <button onClick={() => add(now, false)}>+ Event</button>
                <button onClick={() => add(now, true)}>+ Yearly event</button>
              </div>
            </>
          )}
          {coming.length > 0 && <div className="al-coming" data-testid="almanac-coming"><h4>Coming up</h4><ul>
            {coming.map((x, i) => (
              <li key={i}><button className="linkish al-when" title="Go to that day" onClick={() => onCursor(x.t)}>{cals.format(x.t, "day", cal)}</button>
                {x.e ? <button className="linkish" onClick={() => onOpen(x.e!.n.path)}><span className="dot" style={{ background: colorOf(vault, x.e.n.type) }} />{x.e.n.title}</button> : <span><span className="dot" style={{ background: moonColor(x.sky!) }} />{eclipseLabel(vault, x.sky!)}</span>}</li>
            ))}
          </ul></div>}
        </div>
      </div>

      <div className="al-year" data-testid="almanac-year">
        <div className="al-strip">
          {y.months.map((x) => (
            <button key={x.month} className={"al-strip-month" + (x.month === month ? " on" : "") + (x.intercalary ? " free" : "")} style={{ left: pct(x.from), width: `${(x.days / (y.to + 1 - y.from)) * 100}%` }} title={`${x.name}, ${x.days} day${x.days === 1 ? "" : "s"}`} aria-label={x.name} onClick={() => open(year, x.month)}>{x.name}</button>
          ))}
          {y.seasons.map((s) => <i key={s.from} className="al-strip-season" title={s.season.name} style={{ left: pct(s.from), width: `${((s.to - s.from) / (y.to + 1 - y.from)) * 100}%`, background: seasonColor(world.def, s.season) }} />)}
          {y.entries.filter(show).map((e, i) => <i key={i} className="al-strip-mark" style={{ left: pct(Math.max(y.from, e.from)), background: colorOf(vault, e.n.type) }} />)}
          {!hidden.has("eclipse") && y.eclipses.map((e, i) => <i key={"e" + i} className="al-strip-mark al-strip-eclipse" title={`${eclipseLabel(vault, e)}, ${cals.format(e.day, "day", cal)}`} style={{ left: pct(e.day), background: moonColor(e) }} />)}
          {now !== null && now >= y.from && now <= y.to && <i className="al-strip-now" style={{ left: pct(now) }} />}
        </div>
        {vagueYear.length > 0 && <div className="al-vague" data-testid="almanac-vague-year"><h4>Some time in {cal.formatLong({ year, month: 0, day: 1 }, "year")}</h4><ul>{vagueYear.map(row)}</ul></div>}
      </div>

      {menu && <MenuList label="Day" at={menu} doc={menu.doc} onClose={() => setMenu(null)} items={[
        { label: "New event here", testid: "almanac-new-event", onClick: () => add(menu.t, false) },
        { label: "New yearly event here", testid: "almanac-new-yearly", onClick: () => add(menu.t, true) },
        ...(moonsOn(vault, menu.t).length ? [{ label: "Place an eclipse here", testid: "almanac-new-eclipse", onClick: () => addSky(menu.t) }] : []),
      ]} />}
    </div>
  );
}

/** A year typed in takes effect on Enter or when leaving the field; the arrows step at once. */
function YearInput({ year, onYear }: { year: number; onYear: (y: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => { const n = Number(text); if (text !== null && text.trim() && Number.isInteger(n)) onYear(n); setText(null); };
  return <input className="al-yearno" inputMode="numeric" aria-label="Year" title="Up and down arrows step a year" value={text ?? year} onChange={(e) => setText(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setText(null); if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); setText(null); onYear(year + (e.key === "ArrowUp" ? 1 : -1)); } }} />;
}
