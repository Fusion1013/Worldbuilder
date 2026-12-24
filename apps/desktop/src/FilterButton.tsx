// The filter, from any panel it affects (UX review 2 §1.5): one button in the panel's bar, and the
// filters that are on as chips that can be taken away. It's one filter for all of them.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type NoteRecord, type Vault } from "@worldbuilder/core";
import { EMPTY_FILTER, type FilterState } from "./FilterBar.tsx";
import { filterChips, isQuery, readFilter } from "./filter.ts";
import { colorOf } from "./mapstyle.ts";
import { useWs } from "./workspace/store.ts";

const count = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};
const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() : undefined);
/** How many chips fit in a panel's bar before the rest are only counted. */
const CHIPS = 3;

export function FilterButton() {
  const { filter, mapInfo, queryError, setFilter } = useWs();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const chips = filterChips(filter, mapInfo?.defaultFilter);
  const shown = chips.slice(0, CHIPS), more = chips.length - shown.length;
  return (
    <span className="filter-ctl" data-testid="filter">
      <button ref={button} className={"chip" + (chips.length ? " active" : "") + (queryError ? " bad" : "")} aria-expanded={open} data-testid="filter-button"
        title={queryError ?? "Filter the Map, Timeline, Table and Graph"} onClick={() => setOpen(!open)}>{queryError && "⚠ "}Filter{more > 0 && <span className="filter-more"> +{more}</span>}{chips.length > 0 && <span className="filter-n">: {chips.length}</span>} ▾</button>
      {shown.map((c) => (
        <span key={c.key} className="chip filter-chip" title={c.title}><span>{c.label}</span>
          <button className="icon" aria-label={`Remove the filter ${c.label}`} title="Remove this filter" onClick={() => setFilter({ ...filter, ...c.off })}>×</button></span>
      ))}
      {open && <FilterPanel anchor={button.current!} on={chips.length} onClose={() => setOpen(false)} />}
    </span>
  );
}

/** The filter's settings, over everything else: a low panel would cut them off. */
function FilterPanel({ anchor, on, onClose }: { anchor: HTMLElement; on: number; onClose: () => void }) {
  const { filter: f, mapInfo, placedHere: pool, queryError, setFilter, vault, version } = useWs();
  const doc = anchor.ownerDocument, win = doc.defaultView ?? window;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({ opacity: 0, left: 0, top: 0 });
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.getBoundingClientRect(), w = ref.current!.offsetWidth;
      const left = Math.max(6, Math.min(a.left, win.innerWidth - w - 6)), below = win.innerHeight - a.bottom - 10, above = a.top - 10;
      setPos(below >= 340 || below >= above ? { left, top: a.bottom + 4, maxHeight: below } : { left, bottom: win.innerHeight - a.top + 4, maxHeight: above });
    };
    place();
    win.addEventListener("resize", place);
    return () => win.removeEventListener("resize", place);
  }, [anchor, win, on]);
  useEffect(() => {
    const off = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !anchor.contains(t)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); anchor.focus(); } };
    win.addEventListener("mousedown", off);
    win.addEventListener("keydown", key, true);
    return () => { win.removeEventListener("mousedown", off); win.removeEventListener("keydown", key, true); };
  }, [anchor, win, onClose]);
  const set = (patch: Partial<FilterState>) => setFilter({ ...f, ...patch });

  const types = useMemo(() => count(pool.map((n: NoteRecord) => n.type)), [pool, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const tags = useMemo(() => count(pool.flatMap((n: NoteRecord) => n.tags)), [pool, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const regions = useMemo(() => count(pool.map((n: NoteRecord) => linkName(n.data.region)).filter((x): x is string => !!x)), [pool, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const now = f.advanced || f.text;
  const [typed, setTyped] = useState(now);
  const [error, setError] = useState<string | null>(null);
  const mine = useRef(now);
  useEffect(() => { if (now !== mine.current) { mine.current = now; setTyped(now); setError(null); } }, [now]);
  const type = (s: string) => {
    setTyped(s);
    const r = readFilter(vault, s);
    if ("error" in r) { setError(r.error); return; }
    setError(null);
    mine.current = "query" in r ? r.query : r.text;
    set("query" in r ? { advanced: r.query, text: "" } : { text: r.text, advanced: "" });
  };
  const presets = Object.entries(vault.config.filters);
  return createPortal(
    <div ref={ref} className="filter-panel" role="dialog" aria-label="Filter" data-testid="filter-panel" style={pos}>
      <div className="filter-top"><span className="muted">For the Map, Timeline, Table and Graph</span>
        <button disabled={!on} data-testid="filter-clear" onClick={() => { setTyped(""); setError(null); mine.current = ""; setFilter({ ...EMPTY_FILTER, mode: f.mode, useMapDefault: false }); }}>Clear all</button></div>
      <div className={"filter-query" + (error ? " bad" : "")}>
        <input type="search" autoFocus value={typed} placeholder="Words or a query" title="Like harbour, or population >= 10000 and not secret" aria-label="Filter by words or a query" data-testid="filter-query" onChange={(e) => type(e.target.value)} />
        {presets.length > 0 && <select value="" aria-label="Saved filters" onChange={(e) => { if (e.target.value) type(e.target.value); }}>
          <option value="">Saved…</option>
          {presets.map(([k, v]) => <option key={k} value={v}>{k}</option>)}
        </select>}
      </div>
      {(error || queryError) && <span className="query-error" role="alert">{error ? `${error}${now.trim() ? " (still using the one before)" : ""}` : queryError}</span>}
      {!error && typed.trim() && <span className="muted small">{isQuery(typed) ? "Read as a query" : "Notes with these words in them"}</span>}
      <Pick label="Type" options={types} value={f.types} onChange={(types) => set({ types })} render={(t) => <><span className="dot" style={{ background: colorOf(vault, t) }} />{t}</>} />
      <Pick label="Tag" options={tags} value={f.tags} onChange={(tags) => set({ tags })} render={(t) => "#" + t} />
      <Pick label="Region" options={regions} value={f.regions} onChange={(regions) => set({ regions })} />
      <TimePart vault={vault} f={f} set={set} />
      <label className="pick-row" title="Hide notes marked secret: true or in a secret folder"><input type="checkbox" checked={f.hideSecret} onChange={(e) => set({ hideSecret: e.target.checked })} /> Leave out GM-only notes</label>
      {mapInfo?.defaultFilter && <label className="pick-row" title={mapInfo.defaultFilter}><input type="checkbox" checked={f.useMapDefault} onChange={(e) => set({ useMapDefault: e.target.checked })} /> Use this map's own filter</label>}
      {on > 0 && <div className="filter-others">Others:
        <div className="seg small" role="group" aria-label="What the filter leaves out, on the map">
          <button className={f.mode === "hide" ? "on" : ""} aria-pressed={f.mode === "hide"} title="Leave them off the map" onClick={() => set({ mode: "hide" })}>hide</button>
          <button className={f.mode === "dim" ? "on" : ""} aria-pressed={f.mode === "dim"} title="Keep them on the map, faded" onClick={() => set({ mode: "dim" })}>dim</button>
        </div></div>}
    </div>,
    doc.body,
  );
}

function Pick({ label, options, value, onChange, render }: { label: string; options: [string, number][]; value: string[]; onChange: (v: string[]) => void; render?: (o: string) => React.ReactNode }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(value.length > 0);
  // one that is on but not on this map can still be taken off
  const all = [...value.filter((v) => !options.some(([o]) => o === v)).map((v): [string, number] => [v, 0]), ...options];
  const shown = all.filter(([o]) => o.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  const toggle = (o: string) => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o]);
  return (
    <div className="filter-part">
      <button className="linkish" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} {label}{value.length > 0 && <b> · {value.length === 1 ? value[0] : value.length}</b>}</button>
      {open && <>
        {all.length > 8 && <input type="search" placeholder={`Find a ${label.toLowerCase()}`} aria-label={`Find a ${label.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} />}
        <div className="pick-list">
          {shown.length === 0 && <div className="muted">None on this map</div>}
          {shown.map(([o, c]) => <label key={o} className="pick-row"><input type="checkbox" checked={value.includes(o)} onChange={() => toggle(o)} />{render ? render(o) : o}<span className="count">{c}</span></label>)}
        </div>
      </>}
    </div>
  );
}

function TimePart({ vault, f, set }: { vault: Vault; f: FilterState; set: (p: Partial<FilterState>) => void }) {
  const [from, setFrom] = useState(f.timeFrom ?? "");
  const [to, setTo] = useState(f.timeTo ?? "");
  const on = !!f.timeActive || !!f.timeFrom?.trim() || !!f.timeTo?.trim();
  const [open, setOpen] = useState(on);
  useEffect(() => { setFrom(f.timeFrom ?? ""); setTo(f.timeTo ?? ""); }, [f.timeFrom, f.timeTo]);
  const bad = (s: string) => { const r = s.trim() ? vault.calendars.parse(s.trim()) : null; return r && "error" in r ? r.error : null; };
  const fromErr = bad(from), toErr = bad(to);
  return (
    <div className="filter-part">
      <button className="linkish" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} Time{on && <b> · on</b>}</button>
      {open && <div className="time-filter">
        <label className="pick-row"><input type="checkbox" checked={!!f.timeActive} onChange={(e) => set({ timeActive: e.target.checked })} /> Only what is there at the current date</label>
        <div className="filter-span" title="Dated notes that these dates touch: any calendar date, like 1039 or 1040-03">
          <label>From <input value={from} placeholder="1039" aria-label="Time filter from" onChange={(e) => setFrom(e.target.value)} onBlur={() => !fromErr && set({ timeFrom: from })} onKeyDown={(e) => e.key === "Enter" && !fromErr && set({ timeFrom: from })} /></label>
          <label>to <input value={to} placeholder="1041" aria-label="Time filter to" onChange={(e) => setTo(e.target.value)} onBlur={() => !toErr && set({ timeTo: to })} onKeyDown={(e) => e.key === "Enter" && !toErr && set({ timeTo: to })} /></label>
        </div>
        {(fromErr || toErr) && <div className="hint">{fromErr ?? toErr}</div>}
      </div>}
    </div>
  );
}
