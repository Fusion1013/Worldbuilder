// What the filter is, and the drop-down panel toolbars use. The filter's button and panel: FilterButton.tsx.
import { useEffect, useLayoutEffect, useRef, useState, createContext, useContext } from "react";
import { andQueries, queryValue } from "@worldbuilder/core";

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

/** A control's name in a bar: a picture of it, where the bar is too narrow for the words. `n`: a count, always shown. */
export const Ico = ({ i, l, n }: { i: string; l: string; n?: string }) => <><span className="ico" aria-hidden>{i}</span><span className="lbl">{l}</span>{n}</>;

/** Inside a panel, a Popover opens in place: a panel over a panel would hide what it is about. */
export const InlinePopovers = createContext(false);

/** A toolbar button with a drop-down panel. */
export function Popover({ label, active, children, title, wide, testid }: { label: React.ReactNode; active?: boolean; children: React.ReactNode; title?: string; wide?: boolean; testid?: string }) {
  const [open, setOpen] = useState(false);
  const inline = useContext(InlinePopovers);
  const ref = useOutsideClose(open && !inline, () => setOpen(false));
  // keep it on screen: a wrapped toolbar can put the button near either edge
  const pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el || inline) return;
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
  }, [open, inline]);
  if (inline) return (
    <>
      <button className={"icon inline-open" + (active ? " active" : "")} aria-expanded={open} title={title} aria-label={title} data-testid={testid} onClick={() => setOpen(!open)}>{label ? <>{label} </> : null}<span className="arrow">{open ? "▴" : "▾"}</span></button>
      {open && <div className="inline-options"><InlinePopovers.Provider value={false}>{children}</InlinePopovers.Provider></div>}
    </>
  );
  return (
    <div className="popover-host" ref={ref}>
      <button className={"chip" + (active ? " active" : "")} aria-expanded={open} title={title} data-testid={testid} onClick={() => setOpen(!open)}>{label}{label === "⋯" ? "" : " ▾"}</button>
      {open && <div ref={pop} className={"popover" + (wide ? " wide" : "")} role="dialog">{children}</div>}
    </div>
  );
}
