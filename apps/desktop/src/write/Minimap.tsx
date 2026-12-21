/**
 * The minimap at the top of the Text view's sidebar (TEXT-EDITOR.md §7): the current map, view-only,
 * with the note being written ringed in gold, the places it mentions ringed thinly, and a pulse on
 * the place whose link is under the cursor or the mouse. Clicking a place opens it in the editor;
 * Alt+click, or dragging it into the source pane, writes a link to it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { mentionsOf, onMap, type Cursor, type MapInfo, type Mutation, type NoteRecord, type Vault } from "@worldbuilder/core";
import { MapView, type LayerState, type LinkSettings } from "../MapView.tsx";
import { MapEditor } from "../MapEditor.tsx";
import { toLL, type MapHandle } from "../mapcoords.ts";

interface Props {
  vault: Vault;
  version: number;
  space: string;
  info?: MapInfo;
  /** The maps, for the header's menu (the same list as the toolbar's). */
  maps: MapInfo[];
  spaces: string[];
  /** The toolbar's map menu value: a map's path, or "space:<name>". */
  onMap: (value: string) => void;
  onDrill: (space: string) => void;
  cursor: Cursor;
  onCursor: (c: Cursor) => void;
  windowDays: number | null;
  layers: LayerState;
  match: ((n: NoteRecord) => boolean) | null;
  filterMode: "hide" | "dim";
  /** The note being written, and its text as typed. */
  path: string | null;
  text: string | null;
  /** The place to pulse. */
  pulse: string | null;
  onOpen: (path: string) => void;
  /** Ctrl+click: open in a new tab. */
  onOpenTab?: (path: string) => void;
  /** Write a link to a note at the editor's cursor, or where the pointer is when dropped. */
  onInsertLink: (path: string, at?: { x: number; y: number }) => void;
  /** Show the Map view here. */
  onExpand: () => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onStatus: (text: string, kind?: "error") => void;
  follow: boolean;
  onFollow: (on: boolean) => void;
  height: number;
  onHeight: (h: number) => void;
  open: boolean;
  onToggle: (open: boolean) => void;
}

const NO_LINKS: LinkSettings = { on: false, mode: "selected", hops: 1, body: true, properties: false, embeds: false };
const NO_TOOL = { kind: "none" } as const;
/** Below this width only the current and mentioned places are labelled. */
const LABEL_WIDTH = 300;

export function Minimap(p: Props) {
  const { vault } = p;
  const [handle, setHandle] = useState<MapHandle | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(400);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [p.open]);

  const note = p.path ? vault.get(p.path) : undefined;
  const mentionList = useMemo(() => (p.path && p.text !== null ? mentionsOf(vault, p.path, p.text) : []), [vault, p.path, p.text, p.version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const mentionKey = mentionList.join("\n");
  const mentions = useMemo(() => new Set(mentionList), [mentionKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  const labelsOnly = useMemo(() => (width < LABEL_WIDTH ? new Set([...mentions, ...(p.path ? [p.path] : [])]) : null), [width < LABEL_WIDTH, mentions, p.path]);   // eslint-disable-line react-hooks/exhaustive-deps
  const target = useMemo(() => ({ space: p.space, info: p.info }), [p.space, p.info]);
  const here = note ? onMap(vault, note, p.space, p.cursor) : false;

  // follow: keep the note in view, panning only when it's outside, so the map doesn't jump about
  useEffect(() => {
    const m = handle?.map;
    if (!m || !note || !p.follow || !here || !(m as any)._mapPane) return;
    const t = setTimeout(() => {
      const view = m.getBounds();
      if (note.place?.space === p.space) {
        const ll = toLL(note.place.x, note.place.y);
        if (!view.pad(-0.1).contains(ll)) m.panTo(ll);
        return;
      }
      const sh = vault.shapeAt(note, p.cursor);
      if (!sh || sh.space !== p.space) return;
      const pts = sh.shape.kind === "area" ? sh.shape.polys.flat(2) : sh.shape.lines.flat();
      if (!pts.length) return;
      const b = L.latLngBounds(pts.map((q) => toLL(q[0], q[1])));
      if (!view.intersects(b)) m.fitBounds(b, { padding: [16, 16], maxZoom: m.getZoom() });
    }, 60);
    return () => clearTimeout(t);
  }, [handle, p.path, p.space, p.follow, here]);   // eslint-disable-line react-hooks/exhaustive-deps

  // the map's container changes size with the panel: tell Leaflet
  useEffect(() => { handle?.map.invalidateSize(); }, [handle, p.height, width]);

  // a press on a marker: a click opens the note (Alt+click links it), a drag into the source links it
  const [ghost, setGhost] = useState<{ title: string; x: number; y: number } | null>(null);
  const onMarkerDown = (path: string, e: MouseEvent) => {
    const x0 = e.clientX, y0 = e.clientY, alt = e.altKey, ctrl = e.ctrlKey || e.metaKey;
    const title = vault.get(path)?.title ?? path;
    let dragging = false;
    handle?.map.dragging.disable();
    const move = (ev: MouseEvent) => {
      if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) > 5) dragging = true;
      if (dragging) setGhost({ title, x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: MouseEvent) => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      handle?.map.dragging.enable();
      setGhost(null);
      if (!dragging) { if (alt) p.onInsertLink(path); else if (ctrl && p.onOpenTab) p.onOpenTab(path); else p.onOpen(path); return; }
      const over = document.elementFromPoint(ev.clientX, ev.clientY);
      if (over?.closest(".tv-cm")) p.onInsertLink(path, { x: ev.clientX, y: ev.clientY });
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };

  // ---- the height: drag the bottom edge
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const y0 = e.clientY, h0 = p.height;
    const max = Math.max(160, (box.current?.closest(".write-sidebar")?.clientHeight ?? 600) * 0.6);
    let h = h0;
    const move = (ev: PointerEvent) => { h = Math.round(Math.max(120, Math.min(max, h0 + ev.clientY - y0))); if (box.current) box.current.style.height = h + "px"; };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); p.onHeight(h); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const date = p.cursor === null ? "No date" : vault.calendars.format(Math.floor(p.cursor));
  const step = (days: number) => p.onCursor((p.cursor === null ? 0 : Math.floor(p.cursor)) + days);
  const where = p.info ? p.info.path : "space:" + p.space;

  return (
    <section className={"minimap" + (p.open ? "" : " closed")} data-testid="minimap" data-pulse={p.pulse ?? ""} data-mentions={mentionList.length}>
      <header className="mm-head">
        <button className="icon mm-fold" onClick={() => p.onToggle(!p.open)} aria-expanded={p.open} title={p.open ? "Hide the minimap" : "Show the minimap"}>{p.open ? "▾" : "▸"}</button>
        <select className="mm-map" value={where} aria-label="Minimap map" onChange={(e) => p.onMap(e.target.value)} data-testid="mm-map">
          {p.spaces.map((s) => {
            const maps = p.maps.filter((m) => m.space === s);
            return (
              <optgroup key={s} label={s}>
                {maps.map((m) => <option key={m.path} value={m.path}>{m.title}</option>)}
                {!maps.length && <option value={"space:" + s}>{s} (no map note)</option>}
              </optgroup>
            );
          })}
        </select>
        {p.open && <>
          <span className="mm-date">
            <button className="icon" onClick={(e) => step(e.shiftKey ? -30 : -1)} title="A day earlier (Shift: 30 days)" disabled={p.cursor === null}>‹</button>
            <span title="The time cursor, shared with the Map view" data-testid="mm-date">{date}</span>
            <button className="icon" onClick={(e) => step(e.shiftKey ? 30 : 1)} title="A day later (Shift: 30 days)" disabled={p.cursor === null}>›</button>
          </span>
          <button className={"icon" + (p.follow ? " on" : "")} aria-pressed={p.follow} onClick={() => p.onFollow(!p.follow)}
            title="Follow: opening a note on another map switches to it, and the map keeps the note in view" data-testid="mm-follow">📌</button>
          <button className="icon" onClick={p.onExpand} title="Show this in the Map view" data-testid="mm-expand">⤢</button>
        </>}
      </header>
      {p.open && note && !here && <div className="mm-note muted" data-testid="mm-not-here">{note.title} isn't on this map.</div>}
      {p.open && (
        <div ref={box} className="mm-map-box" style={{ height: p.height }}>
          <MapView vault={vault} version={p.version} target={target} selected={p.path} match={p.match} filterMode={p.filterMode} layers={p.layers} links={NO_LINKS} focus={null}
            cursor={p.cursor} windowDays={p.windowDays} onSelect={p.onOpen} onMove={async () => false} onCreateAt={() => {}} onDrill={p.onDrill} onPlace={() => {}}
            onReady={setHandle} toolActive mentions={mentions} pulse={p.pulse} labelsOnly={labelsOnly} onMarkerDown={onMarkerDown} />
          <MapEditor vault={vault} version={p.version} handle={handle} space={p.space} info={p.info} cursor={p.cursor} match={p.match} filterMode={p.filterMode}
            layers={p.layers} selected={p.path} onSelect={(x) => x && p.onOpen(x)} run={p.run} tool={NO_TOOL} setTool={() => {}} viewOnly focused={false} highlight={p.pulse}
            onStatus={p.onStatus} onChecks={() => {}} checks={0} />
          <div className="mm-resize" onPointerDown={startResize} title="Drag to resize" />
        </div>
      )}
      {ghost && <div className="mm-ghost" style={{ left: ghost.x + 12, top: ghost.y + 8 }}>[[{ghost.title}]]</div>}
    </section>
  );
}
