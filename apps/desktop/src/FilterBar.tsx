import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { andQueries, compileQuery, queryValue, type NoteRecord, type Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";

export interface FilterState {
  types: string[];
  tags: string[];
  regions: string[];        // link targets, e.g. "Aldor"
  text: string;
  advanced: string;
  mode: "hide" | "dim";
  useMapDefault: boolean;
  hideSecret: boolean;
  /** Time: only notes that exist at the cursor; or ones overlapping from..to. */
  timeActive?: boolean;
  timeFrom?: string;
  timeTo?: string;
}

export const EMPTY_FILTER: FilterState = { types: [], tags: [], regions: [], text: "", advanced: "", mode: "hide", useMapDefault: true, hideSecret: false };

/** The query the chips stand for, joined with the advanced text and the map's own default filter. */
export function buildQuery(f: FilterState, mapDefault?: string): string {
  return andQueries(
    f.types.length ? `type in (${f.types.map(queryValue).join(", ")})` : "",
    f.tags.length ? f.tags.map((t) => `tag:${t}`).join(" or ") : "",
    f.regions.length ? `region in (${f.regions.map((r) => `[[${r}]]`).join(", ")})` : "",
    f.text.trim() ? queryValue(f.text.trim()) : "",
    f.advanced,
    f.useMapDefault ? mapDefault : "",
    f.hideSecret ? "not secret" : "",
    f.timeActive ? "active" : "",
    f.timeFrom?.trim() && f.timeTo?.trim() ? `between ${queryValue(f.timeFrom.trim())} and ${queryValue(f.timeTo.trim())}`
      : f.timeFrom?.trim() ? `after ${queryValue(f.timeFrom.trim())}` : f.timeTo?.trim() ? `before ${queryValue(f.timeTo.trim())}` : "",
  );
}

export function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", f);
    document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", f); document.removeEventListener("keydown", k); };
  }, [open, close]);
  return ref;
}

/** A toolbar button with a drop-down panel. */
export function Popover({ label, active, children, title, wide }: { label: React.ReactNode; active?: boolean; children: React.ReactNode; title?: string; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  // keep it on screen: a wrapped toolbar can put the button near either edge
  const pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el) return;
    el.style.transform = "";
    const bar = el.closest(".map-bar"), win = el.ownerDocument.defaultView ?? window;
    if (bar) {   // the bar scrolls sideways, which cuts off what hangs out of it: open over it instead, inside its panel
      const h = el.parentElement!.getBoundingClientRect(), b = bar.getBoundingClientRect(), top = h.bottom + 4;
      Object.assign(el.style, { position: "fixed", top: "0px", left: "0px", right: "auto", maxHeight: `${Math.max(120, win.innerHeight - top - 8)}px`, overflowY: "auto" });
      const o = el.getBoundingClientRect();   // where 0,0 is: a panel can be what "fixed" is relative to
      el.style.top = `${top - o.top}px`;
      el.style.left = `${Math.max(b.left + 4, Math.min(h.left, b.right - o.width - 4)) - o.left}px`;
      return;
    }
    const r = el.getBoundingClientRect();
    const dx = r.left < 6 ? 6 - r.left : r.right > window.innerWidth - 6 ? window.innerWidth - 6 - r.right : 0;
    if (dx) el.style.transform = `translateX(${Math.round(dx)}px)`;
  }, [open]);
  return (
    <div className="popover-host" ref={ref}>
      <button className={"chip" + (active ? " active" : "")} aria-expanded={open} title={title} onClick={() => setOpen(!open)}>{label} ▾</button>
      {open && <div ref={pop} className={"popover" + (wide ? " wide" : "")} role="dialog">{children}</div>}
    </div>
  );
}

function Pick({ label, options, value, onChange, render }: {
  label: string; options: [string, number][]; value: string[]; onChange: (v: string[]) => void; render?: (o: string) => React.ReactNode;
}) {
  const [q, setQ] = useState("");
  const shown = options.filter(([o]) => o.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  const toggle = (o: string) => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o]);
  return (
    <Popover label={value.length ? `${label}: ${value.length === 1 ? value[0] : value.length}` : label} active={value.length > 0}>
      {options.length > 8 && <input type="search" placeholder={`Find ${label.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />}
      <div className="pick-list">
        {shown.length === 0 && <div className="muted pad">None on this map</div>}
        {shown.map(([o, c]) => (
          <label key={o} className="pick-row">
            <input type="checkbox" checked={value.includes(o)} onChange={() => toggle(o)} />
            {render ? render(o) : o}<span className="count">{c}</span>
          </label>
        ))}
      </div>
      {value.length > 0 && <button onClick={() => onChange([])}>Clear</button>}
    </Popover>
  );
}

interface Props {
  vault: Vault;
  version: number;
  /** Notes the chips offer values from (those placed on the current map). */
  pool: NoteRecord[];
  filter: FilterState;
  onChange: (f: FilterState) => void;
  mapDefault?: string;
  /** Error from compiling the combined query, if any. */
  error: string | null;
}

const count = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};
const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() : undefined);

export function FilterBar({ vault, version, pool, filter: f, onChange, mapDefault, error }: Props) {
  const types = useMemo(() => count(pool.map((n) => n.type)), [pool, version]);
  const tags = useMemo(() => count(pool.flatMap((n) => n.tags)), [pool, version]);
  const regions = useMemo(() => count(pool.map((n) => linkName(n.data.region)).filter((x): x is string => !!x)), [pool, version]);
  const [adv, setAdv] = useState(f.advanced);
  useEffect(() => setAdv(f.advanced), [f.advanced]);
  const advError = useMemo(() => { const c = compileQuery(adv, vault.queryContext()); return c.ok ? null : c.error; }, [adv, vault, version]);
  const presets = Object.entries(vault.config.filters);
  const set = (patch: Partial<FilterState>) => onChange({ ...f, ...patch });

  return (
    <div className="filter-bar" aria-label="Filters">
      <Pick label="Type" options={types} value={f.types} onChange={(types) => set({ types })}
        render={(t) => <><span className="dot" style={{ background: colorOf(vault, t) }} />{t}</>} />
      <Pick label="Tag" options={tags} value={f.tags} onChange={(tags) => set({ tags })} render={(t) => "#" + t} />
      <Pick label="Region" options={regions} value={f.regions} onChange={(regions) => set({ regions })} />
      <TimeChip vault={vault} f={f} set={set} />
      <input type="search" className="filter-text" placeholder="Text" value={f.text} aria-label="Filter by text" onChange={(e) => set({ text: e.target.value })} />
      <div className={"query-box" + (advError ? " bad" : "")}>
        <input type="search" placeholder="Query, e.g. population >= 10000 and not secret" value={adv} aria-label="Filter query"
          onChange={(e) => { setAdv(e.target.value); const c = compileQuery(e.target.value, vault.queryContext()); if (c.ok) set({ advanced: e.target.value }); }}
          onKeyDown={(e) => { if (e.key === "Escape") { setAdv(""); set({ advanced: "" }); } }} />
        {presets.length > 0 && (
          <select value="" aria-label="Saved filters" onChange={(e) => { if (e.target.value) set({ advanced: e.target.value }); }}>
            <option value="">Saved…</option>
            {presets.map(([k, v]) => <option key={k} value={v}>{k}</option>)}
          </select>
        )}
      </div>
      {(advError || error) && <span className="query-error" role="alert">{advError ? `${advError}${f.advanced.trim() ? " (still using the last valid query)" : ""}` : error}</span>}
      {mapDefault && (
        <label className="toggle" title={`This map's default filter: ${mapDefault}`}>
          <input type="checkbox" checked={f.useMapDefault} onChange={(e) => set({ useMapDefault: e.target.checked })} /> Map filter
        </label>
      )}
      <label className="toggle" title="Hide notes marked secret: true or in a secret folder">
        <input type="checkbox" checked={f.hideSecret} onChange={(e) => set({ hideSecret: e.target.checked })} /> Hide GM-only
      </label>
      <div className="seg" role="group" aria-label="Filtered-out places">
        <button className={f.mode === "hide" ? "on" : ""} onClick={() => set({ mode: "hide" })}>Hide</button>
        <button className={f.mode === "dim" ? "on" : ""} onClick={() => set({ mode: "dim" })}>Dim</button>
      </div>
    </div>
  );
}

function TimeChip({ vault, f, set }: { vault: Vault; f: FilterState; set: (p: Partial<FilterState>) => void }) {
  const [from, setFrom] = useState(f.timeFrom ?? "");
  const [to, setTo] = useState(f.timeTo ?? "");
  useEffect(() => { setFrom(f.timeFrom ?? ""); setTo(f.timeTo ?? ""); }, [f.timeFrom, f.timeTo]);
  const bad = (s: string) => (s.trim() && "error" in vault.calendars.parse(s.trim()) ? (vault.calendars.parse(s.trim()) as { error: string }).error : null);
  const fromErr = bad(from), toErr = bad(to);
  const on = !!f.timeActive || !!f.timeFrom?.trim() || !!f.timeTo?.trim();
  const label = f.timeActive ? "Time: now" : f.timeFrom || f.timeTo ? `Time: ${f.timeFrom || "…"}–${f.timeTo || "…"}` : "Time";
  return (
    <Popover label={label} active={on} title="Show only what exists at the time cursor, or in a span of dates">
      <div className="time-filter">
        <label className="pick-row"><input type="checkbox" checked={!!f.timeActive} onChange={(e) => set({ timeActive: e.target.checked })} /> Only what exists at the time cursor</label>
        <div className="muted">Dated notes the span overlaps (any calendar date, e.g. 1039 or 1040-03):</div>
        <label>From <input value={from} placeholder="1039" aria-label="Time filter from" onChange={(e) => setFrom(e.target.value)}
          onBlur={() => !fromErr && set({ timeFrom: from })} onKeyDown={(e) => e.key === "Enter" && !fromErr && set({ timeFrom: from })} /></label>
        <label>To <input value={to} placeholder="1041" aria-label="Time filter to" onChange={(e) => setTo(e.target.value)}
          onBlur={() => !toErr && set({ timeTo: to })} onKeyDown={(e) => e.key === "Enter" && !toErr && set({ timeTo: to })} /></label>
        {(fromErr || toErr) && <div className="hint">{fromErr ?? toErr}</div>}
        {on && <button onClick={() => set({ timeActive: false, timeFrom: "", timeTo: "" })}>Clear</button>}
      </div>
    </Popover>
  );
}
