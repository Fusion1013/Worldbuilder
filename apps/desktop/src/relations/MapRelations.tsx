/**
 * Relations drawn on a map (RELATIONS.md §7): stacks at their anchors, one line per kind between
 * two places, territories tinted by how they stand to the selected note, the Unplaced tray, and
 * adding relations by dragging between places. Drawn over a MapView through its handle, so the Map
 * panel's Relations layer and a board's Map mode are the same thing.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  anchorWords, arc, mapBoard, placeAtPlan, relationChoices, relationEnds, relationPlan, STANCE, territoryTints,
  type BoardData, type BoardEdge, type MapBoard, type MapLink, type Mutation, type Stance, type Vault, type XY,
} from "@worldbuilder/core";
import { fromLL, toLL, type MapHandle } from "../mapcoords.ts";
import { roundCoord } from "../util.ts";
import { colorOf } from "../mapstyle.ts";
import { bundleAsync } from "./layoutClient.ts";

const TRAY_DRAG = "application/x-worldbuilder-unplaced";
/** Fewer lines than this are easier to follow as separate arcs. */
const BUNDLE_FROM = 12;
const HIT = 18;   // px: how close to a place a press or drop counts

interface Props {
  vault: Vault;
  version: number;
  handle: MapHandle | null;
  space: string;
  data: BoardData;
  selected: string | null;
  mode: "all" | "selected";
  tint: boolean;
  bundle: boolean;
  labels: boolean;
  onSelect: (path: string) => void;
  /** Without it (a player preview), nothing can be changed. */
  run?: (label: string, ms: Mutation[]) => Promise<boolean>;
  /** Put a marker for a note at a point. */
  onPlace?: (path: string, space: string, x: number, y: number) => void;
  /** The places that carry something, for the map's own markers. */
  onStacks?: (paths: string[]) => void;
  /** Another map tool owns the mouse. */
  toolActive?: boolean;
}

type Card = { stack: string } | { link: string } | null;

const signature = (b: MapBoard) => JSON.stringify([
  b.stacks.map((s) => [s.id, s.x, s.y, s.members.map((m) => m.id), s.inside.map((e) => e.id), s.offMap.length]),
  b.links.map((l) => [l.id, l.edges.map((e) => e.id), l.toA, l.toB, l.secret, l.fan]),
  b.unplaced.map((u) => [u.id, u.relations]), b.elsewhere.map((u) => u.id), b.placeholders,
]);

export function MapRelations(p: Props) {
  const { vault, handle, space, data } = p;
  const at = data.at;
  const map = handle?.map ?? null;

  // ---- zoom: arrows and gaps are sized on screen; child maps drawn big enough split their stack
  const [zoom, setZoom] = useState(0);
  useEffect(() => {
    if (!map) return;
    const f = () => setZoom(map.getZoom());
    f();
    map.on("zoomend", f);
    return () => { map.off("zoomend", f); };
  }, [map]);
  const splitKey = vault.childSpaces(space).filter((c) => c.extent && (c.extent[1][0] - c.extent[0][0]) * 2 ** zoom >= 240).map((c) => c.name).join("\n");
  const split = useMemo(() => new Set(splitKey ? splitKey.split("\n") : []), [splitKey]);

  // ---- what to draw; kept while nothing in it changes, so playback doesn't redraw every frame
  const last = useRef<{ sig: string; board: MapBoard } | null>(null);
  const nothing = p.mode === "selected" && !p.selected;
  const board = useMemo(() => {
    const b = mapBoard(vault, nothing ? { ...data, edges: [], nodes: [] } : data, space, { split, focus: p.mode === "selected" ? p.selected : null });
    const sig = signature(b);
    if (last.current?.sig === sig) return last.current.board;
    last.current = { sig, board: b };
    return b;
  }, [vault, p.version, data, space, split, p.mode, p.selected, nothing]);   // eslint-disable-line react-hooks/exhaustive-deps
  const { onStacks } = p;
  useEffect(() => { onStacks?.(board.stacks.map((s) => s.id)); }, [board, onStacks]);
  const stackAt = useMemo(() => new Map(board.stacks.map((s) => [s.id, s])), [board]);

  const bundling = p.bundle && board.links.length >= BUNDLE_FROM;
  const [bundled, setBundled] = useState<{ board: MapBoard; lines: (XY[] | null)[] } | null>(null);
  useEffect(() => {
    if (!bundling) { setBundled(null); return; }
    let live = true;
    void bundleAsync(board.links.map((l) => { const a = stackAt.get(l.a)!, b = stackAt.get(l.b)!; return { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } }; }))
      .then((lines) => { if (live) setBundled({ board, lines }); });
    return () => { live = false; };
  }, [board, bundling, stackAt]);

  const [card, setCard] = useState<Card>(null);
  const [tray, setTray] = useState(false);

  // ---- panes and groups, once per map
  const layer = useRef<{ lines: L.LayerGroup; tints: L.LayerGroup; svg: L.SVG; tintSvg: L.SVG } | null>(null);
  useEffect(() => {
    if (!map) return;
    const pane = (name: string, z: number) => { if (!map.getPane(name)) { const el = map.createPane(name); el.style.zIndex = String(z); el.style.pointerEvents = "none"; } return name; };
    // tints under the markers (400), lines over them but under the labels (450), badges over those
    const tintSvg = L.svg({ pane: pane("wbRelTint", 320), padding: 0.5 }), svg = L.svg({ pane: pane("wbRel", 420), padding: 0.5 });
    pane("wbRelBadge", 460);
    layer.current = { lines: L.layerGroup().addTo(map), tints: L.layerGroup().addTo(map), svg, tintSvg };
    return () => {
      const l = layer.current;
      layer.current = null;
      // the map itself may already be gone (its panel closed first)
      try { l?.lines.remove(); l?.tints.remove(); svg.remove(); tintSvg.remove(); } catch { /* gone with the map */ }
    };
  }, [map]);

  // ---- territories
  const tints = useMemo(() => (p.tint && p.selected && vault.get(p.selected) ? territoryTints(vault, p.selected, space, at, p.data.perspective) : []),
    [vault, p.version, p.tint, p.selected, space, at, p.data.perspective]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const l = layer.current;
    if (!l || !map) return;
    l.tints.clearLayers();
    for (const t of tints) {
      if (t.shape.kind !== "area") continue;
      const c = STANCE[t.stance].color;
      L.polygon(t.shape.polys.map((poly) => poly.map((r) => r.map((q) => toLL(q[0], q[1])))), {
        renderer: l.tintSvg, pane: "wbRelTint", color: c, weight: 1.5, opacity: 0.8, fillColor: c, fillOpacity: t.stance === "unclaimed" ? 0.12 : 0.34, interactive: false,
      }).addTo(l.tints);
    }
  }, [tints, map]);

  // ---- lines and badges
  const born = useRef(new Map<string, number>());
  const shown = useRef<{ map: L.Map; space: string; links: Map<string, { link: MapLink; pts: L.LatLng[] }>; at: number | null } | null>(null);
  const focusStack = p.selected ? board.stackOf.get(p.selected) ?? (stackAt.has(p.selected) ? p.selected : null) : null;
  const cardLink = card && "link" in card ? card.link : null;
  useEffect(() => {
    const l = layer.current;
    if (!l || !map) return;
    l.lines.clearLayers();
    const now = performance.now();
    const before = shown.current && shown.current.map === map && shown.current.space === space ? shown.current : null;
    const moved = !!before && before.at !== at;   // the date changed: relations that start or end pulse
    const drawn = new Map<string, { link: MapLink; pts: L.LatLng[] }>();
    const timers: number[] = [];
    const pulse = (line: L.Polyline, cls: string, since: number) => {
      const el = line.getElement() as SVGElement | undefined;
      if (el) { el.classList.add(cls); el.style.animationDelay = `${-(now - since)}ms`; }
    };
    const lines = bundled?.board === board ? bundled.lines : null;
    board.links.forEach((k, i) => {
      const a = stackAt.get(k.a)!, b = stackAt.get(k.b)!;
      const full = (lines?.[i] ?? arc(a, b, k.fan)).map((q) => toLL(q.x, q.y));
      const pts = trim(map, full, 11);
      if (pts.length < 2) return;   // the two places are on top of each other at this zoom
      drawn.set(k.id, { link: k, pts });
      const touches = !focusStack || k.a === focusStack || k.b === focusStack;
      const on = cardLink === k.id;
      const line = L.polyline(pts, {
        renderer: l.svg, pane: "wbRel", color: k.color ?? "#adb5bd", weight: k.width + (on ? 2 : 0), opacity: touches || on ? 0.95 : 0.3,
        dashArray: k.dash ? "7 6" : undefined, interactive: false, className: "rl-line",
      }).addTo(l.lines);
      if (moved && !before!.links.has(k.id)) born.current.set(k.id, now);
      const start = born.current.get(k.id);
      if (start !== undefined) { if (now - start < 1200) pulse(line, "rl-new", start); else born.current.delete(k.id); }
      if (k.toB) arrow(map, l, pts, k, touches);
      if (k.toA) arrow(map, l, [...pts].reverse(), k, touches);
      const hit = L.polyline(pts, { renderer: l.svg, pane: "wbRel", weight: 14, opacity: 0, className: "rl-hit", bubblingMouseEvents: false }).addTo(l.lines);
      hit.getElement()?.setAttribute("data-testid", "map-relation");
      hit.getElement()?.setAttribute("data-kind", k.kind);
      hit.bindTooltip(tooltip(k, a.title, b.title, data), { sticky: true, className: "wb-tip" });
      hit.on("click", () => setCard({ link: k.id }));
      if (p.labels && !lines && touches && board.links.length <= 40) {
        const mid = pts[Math.floor(pts.length / 2)], len = map.latLngToLayerPoint(pts[0]).distanceTo(map.latLngToLayerPoint(pts.at(-1)!));
        const text = (k.edges.length > 1 ? `${k.edges.length} × ` : "") + k.label;
        if (len > text.length * 6 + 24) L.marker(mid, { pane: "wbRel", interactive: false, keyboard: false, icon: L.divIcon({ className: "rl-label", html: `<span style="color:${esc(k.color ?? "#adb5bd")}">${esc(text)}</span>`, iconSize: [0, 0] }) }).addTo(l.lines);
      }
    });
    if (moved) for (const [id, old] of before!.links) {
      if (drawn.has(id)) continue;
      const line = L.polyline(old.pts, { renderer: l.svg, pane: "wbRel", color: old.link.color ?? "#adb5bd", weight: old.link.width, dashArray: old.link.dash ? "7 6" : undefined, interactive: false }).addTo(l.lines);
      pulse(line, "rl-gone", now);
      timers.push(window.setTimeout(() => line.remove(), 900));
    }
    shown.current = { map, space, links: drawn, at };
    for (const s of board.stacks) {
      const only = s.members.length === 1 && s.members[0].id === s.id;
      const sel = s.id === focusStack;
      L.circleMarker(toLL(s.x, s.y), { renderer: l.svg, pane: "wbRel", radius: 11, color: "#e0b25c", weight: sel ? 2.5 : 1.2, opacity: sel ? 1 : 0.6, fill: false, interactive: false }).addTo(l.lines);
      if (only && !s.inside.length && !s.offMap.length) continue;
      const parts = [
        !only ? `<b>${s.members.length}</b>` : "",
        s.inside.length ? `<i title="${s.inside.length} relation${s.inside.length > 1 ? "s" : ""} between them">⟲${s.inside.length}</i>` : "",
        s.offMap.length ? `<em title="${s.offMap.length} relation${s.offMap.length > 1 ? "s" : ""} to notes not on this map">+${s.offMap.length} off-map</em>` : "",
      ].filter(Boolean).join("");
      const m = L.marker(toLL(s.x, s.y), {
        pane: "wbRelBadge", keyboard: false, bubblingMouseEvents: false, title: `${s.title}: ${s.members.map((x) => x.title).join(", ")}`,
        icon: L.divIcon({ className: "rl-badge", html: parts, iconSize: undefined as unknown as L.PointExpression, iconAnchor: [-6, 26] }),
      }).addTo(l.lines);
      const el = m.getElement();
      if (el) { el.dataset.testid = "map-stack"; el.dataset.id = s.id; }
      m.on("click", () => setCard({ stack: s.id }));
    }
    return () => { for (const t of timers) clearTimeout(t); };
  }, [board, bundled, map, zoom, focusStack, cardLink, p.labels, stackAt]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- drawing a relation, and dropping from the tray
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<{ from: string; to: string } | null>(null);
  const [drop, setDrop] = useState<{ path: string; place: string | null; x: number; y: number } | null>(null);
  const editable = !!p.run && !p.toolActive;
  useEffect(() => { if (!editable) setDrawing(false); }, [editable]);
  const nearRef = useRef<(e: MouseEvent) => { path: string; ll: L.LatLng } | null>(() => null);
  nearRef.current = (e) => {
    if (!map) return null;
    const c = map.mouseEventToContainerPoint(e);
    let best: { path: string; ll: L.LatLng } | null = null, d = HIT;
    const spots = [...board.stacks.map((s) => ({ path: s.id, x: s.x, y: s.y })),
      ...vault.placedAt(space, at).filter(({ n }) => vault.schemas.isA(n.type, "place")).map(({ n, place }) => ({ path: n.path, x: place.x, y: place.y }))];
    for (const s of spots) {
      const ll = toLL(s.x, s.y), dist = map.latLngToContainerPoint(ll).distanceTo(c);
      if (dist < d) { d = dist; best = { path: s.path, ll }; }
    }
    return best;
  };
  useEffect(() => {
    if (!map || !handle || !drawing) return;
    const el = handle.container, doc = el.ownerDocument;
    el.classList.add("rl-drawing");
    let from: { path: string; ll: L.LatLng } | null = null, rubber: L.Polyline | null = null;
    const down = (e: MouseEvent) => {
      if (e.button !== 0 || (e.target as Element).closest?.(".leaflet-control")) return;
      from = nearRef.current(e);
      if (!from) return;   // empty map: pan as usual
      e.stopPropagation(); e.preventDefault();
      rubber = L.polyline([from.ll, from.ll], { renderer: layer.current?.svg, pane: "wbRel", color: "#e0b25c", weight: 2.5, dashArray: "4 5", interactive: false }).addTo(map);
    };
    const move = (e: MouseEvent) => { if (from && rubber) rubber.setLatLngs([from.ll, nearRef.current(e)?.ll ?? map.mouseEventToLatLng(e)]); };
    const up = (e: MouseEvent) => {
      if (!from) return;
      const to = nearRef.current(e), a = from.path;
      from = null; rubber?.remove(); rubber = null;
      // back on the same place: a relation between two notes there
      if (to) { setDraft({ from: a, to: to.path }); setDrawing(false); }
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawing(false); };
    el.addEventListener("mousedown", down, true);
    doc.addEventListener("mousemove", move);
    doc.addEventListener("mouseup", up);
    doc.addEventListener("keydown", key);
    return () => {
      el.classList.remove("rl-drawing");
      rubber?.remove();
      el.removeEventListener("mousedown", down, true);
      doc.removeEventListener("mousemove", move);
      doc.removeEventListener("mouseup", up);
      doc.removeEventListener("keydown", key);
    };
  }, [map, handle, drawing]);
  useEffect(() => {
    if (!map || !handle || !editable) return;
    const el = handle.container;
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes(TRAY_DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } };
    const dropped = (e: DragEvent) => {
      const path = e.dataTransfer?.getData(TRAY_DRAG);
      if (!path) return;
      e.preventDefault();
      const [x, y] = fromLL(map.mouseEventToLatLng(e));
      setDrop({ path, place: nearRef.current(e)?.path ?? null, x: roundCoord(x, map.getZoom()), y: roundCoord(y, map.getZoom()) });
    };
    el.addEventListener("dragover", over);
    el.addEventListener("drop", dropped);
    return () => { el.removeEventListener("dragover", over); el.removeEventListener("drop", dropped); };
  }, [map, handle, editable]);

  // ---- panels
  const title = (id: string) => data.nodes.find((n) => n.id === id)?.title ?? vault.get(id)?.title ?? id;
  const year = (t: number) => vault.calendars.format(t, "year");
  const row = (e: BoardEdge) => (
    <li key={e.id}>
      <NameButton id={e.from} title={title(e.from)} vault={vault} onSelect={p.onSelect} /> <span style={{ color: e.color }}>{e.label}</span> <NameButton id={e.to} title={title(e.to)} vault={vault} onSelect={p.onSelect} />
      {e.rel?.since !== undefined && <span className="muted"> from {year(e.rel.since)}{e.rel.until !== undefined ? ` to ${year(e.rel.until)}` : ""}</span>}
      {e.reasons.length > 0 && <span className="muted"> ({e.reasons.join(", ")})</span>}
      {e.secret && <span className="gm">GM</span>}
    </li>
  );
  const link = card && "link" in card ? board.links.find((k) => k.id === card.link) : undefined;
  const stack = card && "stack" in card ? stackAt.get(card.stack) : undefined;
  const stances = [...new Set(tints.map((t) => t.stance))].sort((a, b) => Object.keys(STANCE).indexOf(a) - Object.keys(STANCE).indexOf(b)) as Stance[];
  return (
    <div className="rl-ui" data-testid="map-relations" data-links={board.links.length} data-stacks={board.stacks.length} data-bundled={bundled ? "yes" : "no"}>
      <div className="rl-side">
      <div className="rl-bar">
        <span className="muted" data-testid="map-relations-stats">
          {nothing ? "Select a note to see its relations" : `${board.links.length} line${board.links.length === 1 ? "" : "s"} between ${board.stacks.length} place${board.stacks.length === 1 ? "" : "s"}`}
          {board.elsewhere.length ? ` · ${board.elsewhere.length} on other maps` : ""}
        </span>
        {editable && <button className={drawing ? "on" : ""} aria-pressed={drawing} onClick={() => { setDrawing(!drawing); setCard(null); }} data-testid="draw-relation"
          title="Drag from one place to another to add a relation between them, or between who lives or rules there. Esc stops.">{drawing ? "Drag between two places…" : "+ Relation"}</button>}
        {board.unplaced.length > 0 && <button className={tray ? "on" : ""} aria-pressed={tray} onClick={() => setTray(!tray)} data-testid="unplaced-toggle" title="Notes with relations that have no place on any map">Unplaced ({board.unplaced.length})</button>}
      </div>
      {stances.length > 0 && (
        <div className="rl-legend" data-testid="tint-legend">
          <b>{vault.get(p.selected!)?.title}</b>
          {stances.map((s) => <span key={s} title={tints.filter((t) => t.stance === s).map((t) => t.title + (t.why ? `: ${t.why}` : "")).join("\n")}><i style={{ background: STANCE[s].color }} />{STANCE[s].label}: {tints.filter((t) => t.stance === s).map((t) => t.title).join(", ")}</span>)}
        </div>
      )}
      {tray && board.unplaced.length > 0 && (
        <div className="rl-panel" data-testid="unplaced-tray">
          <PanelHead title="Unplaced" onClose={() => setTray(false)} />
          <div className="muted small">{editable ? "Drag one onto a place to say where it belongs, or onto the map to give it a marker." : "These have no place on any map."}</div>
          <ul className="rl-list">
            {board.unplaced.map((u) => (
              <li key={u.id} draggable={editable} onDragStart={(e) => { e.dataTransfer.setData(TRAY_DRAG, u.id); e.dataTransfer.effectAllowed = "move"; }} className={editable ? "rl-drag" : ""} data-testid="unplaced-note">
                <span className="dot" style={{ background: colorOf(vault, u.type) }} /> <NameButton id={u.id} title={u.title} vault={vault} onSelect={p.onSelect} /> <span className="muted">{u.relations}</span>
              </li>
            ))}
          </ul>
          {board.placeholders > 0 && <div className="muted small">Also {board.placeholders} without a note.</div>}
        </div>
      )}
      {!tray && link && (
        <div className="rl-panel" data-testid="relation-card">
          <PanelHead title={`${stackAt.get(link.a)!.title} ↔ ${stackAt.get(link.b)!.title}`} onClose={() => setCard(null)} />
          <ul className="rl-list">{link.edges.map(row)}</ul>
        </div>
      )}
      {!tray && stack && (
        <div className="rl-panel" data-testid="stack-card">
          <PanelHead title={stack.title} onClose={() => setCard(null)} />
          <ul className="rl-list">{stack.members.map((m) => <li key={m.id}><NameButton id={m.id} title={m.title} vault={vault} onSelect={p.onSelect} /> <span className="muted">{anchorWords(vault, m.via)}</span></li>)}</ul>
          {stack.inside.length > 0 && <><h4>Between them</h4><ul className="rl-list">{stack.inside.map(row)}</ul></>}
          {stack.offMap.length > 0 && <><h4>Not on this map</h4><ul className="rl-list">{stack.offMap.map(row)}</ul></>}
        </div>
      )}
      </div>
      {draft && p.run && <RelationDialog vault={vault} space={space} at={at} split={split} draft={draft} run={p.run} onClose={() => setDraft(null)} />}
      {drop && p.run && <DropDialog vault={vault} at={at} drop={drop} run={p.run} onMarker={p.onPlace && (() => p.onPlace!(drop.path, space, drop.x, drop.y))} onClose={() => setDrop(null)} />}
    </div>
  );
}

const PanelHead = ({ title, onClose }: { title: string; onClose: () => void }) => (
  <div className="rl-head"><b>{title}</b><button className="icon" onClick={onClose} aria-label="Close">×</button></div>
);

function NameButton({ id, title, vault, onSelect }: { id: string; title: string; vault: Vault; onSelect: (p: string) => void }) {
  return vault.get(id) ? <button className="linkish" onClick={() => onSelect(id)}>{title}</button> : <i>{title}</i>;
}

/** Choose who the ends mean, the kind, and optionally when it began; says what it will write. */
function RelationDialog({ vault, space, at, split, draft, run, onClose }: { vault: Vault; space: string; at: number | null; split: ReadonlySet<string>; draft: { from: string; to: string }; run: NonNullable<Props["run"]>; onClose: () => void }) {
  const ends = useMemo(() => [relationEnds(vault, draft.from, space, at, split), relationEnds(vault, draft.to, space, at, split)], [vault, draft, space, at, split]);
  const [a, setA] = useState(ends[0][0]?.path ?? draft.from);
  const [b, setB] = useState((ends[1].find((e) => e.path !== a) ?? ends[1][0])?.path ?? draft.to);
  const choices = useMemo(() => relationChoices(vault, a, b), [vault, a, b]);
  const [pick, setPick] = useState("");
  const choice = choices.find((c) => `${c.kind}|${c.reverse}` === pick) ?? choices[0];
  const [since, setSince] = useState("");
  const [reasons, setReasons] = useState("");
  const [secret, setSecret] = useState(false);
  const plan = choice ? relationPlan(vault, { a, b, kind: choice.kind, reverse: choice.reverse, since, reasons: reasons.split(",").map((x) => x.trim()).filter(Boolean), secret }, at) : null;
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);
  const add = async () => { if (plan && !plan.error && await run(plan.label, plan.mutations)) onClose(); };
  const end = (list: typeof ends[0], v: string, set: (x: string) => void, label: string, ref?: React.Ref<HTMLSelectElement>) => (
    <select ref={ref} value={v} onChange={(e) => set(e.target.value)} aria-label={label}>{list.map((x) => <option key={x.path} value={x.path}>{x.title} ({x.why})</option>)}</select>
  );
  return (
    <form className="rl-dialog" role="dialog" aria-label="New relation" data-testid="relation-dialog" onSubmit={(e) => { e.preventDefault(); void add(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <PanelHead title="New relation" onClose={onClose} />
      {end(ends[0], a, setA, "From", first)}
      <select value={choice ? `${choice.kind}|${choice.reverse}` : ""} onChange={(e) => setPick(e.target.value)} aria-label="Relation">{choices.map((c) => <option key={c.kind + c.reverse} value={`${c.kind}|${c.reverse}`}>{c.label}</option>)}</select>
      {end(ends[1], b, setB, "To")}
      <label>Since <input value={since} onChange={(e) => setSince(e.target.value)} placeholder="always (or a date: 1036)" /></label>
      <label>Reasons <input value={reasons} onChange={(e) => setReasons(e.target.value)} placeholder={vault.relations.reasons.slice(0, 3).join(", ")} /></label>
      <label className="chk" title="Players don't get it, until you reveal it"><input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} data-testid="relation-secret" /> Secret (GM only)</label>
      <div className={plan?.error || !plan ? "bv-error" : "muted small"} data-testid="relation-summary">{plan ? plan.summary : "Pick two different notes."}</div>
      <div className="rl-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={!plan || !!plan.error} data-testid="relation-add">Add</button></div>
    </form>
  );
}

function DropDialog({ vault, at, drop, run, onMarker, onClose }: { vault: Vault; at: number | null; drop: { path: string; place: string | null }; run: NonNullable<Props["run"]>; onMarker?: () => void; onClose: () => void }) {
  const plan = drop.place ? placeAtPlan(vault, drop.path, drop.place, at) : null;
  return (
    <div className="rl-dialog" role="dialog" aria-label="Place a note" data-testid="drop-dialog" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <PanelHead title={vault.get(drop.path)?.title ?? drop.path} onClose={onClose} />
      {plan && <div className={plan.error ? "bv-error" : "muted small"}>{plan.summary}</div>}
      {!plan && <div className="muted small">No place here. Drop it on a place to set where it belongs, or give it its own marker at this point.</div>}
      <div className="rl-actions">
        <button onClick={onClose}>Cancel</button>
        {onMarker && <button onClick={() => { onMarker(); onClose(); }}>Marker here</button>}
        {plan && !plan.error && <button className="primary" autoFocus onClick={() => void run(plan.label, plan.mutations).then((ok) => ok && onClose())} data-testid="drop-place">{plan.label.replace(/ of .* to /, ": ")}</button>}
      </div>
    </div>
  );
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function tooltip(k: MapLink, a: string, b: string, data: BoardData): string {
  const name = (id: string) => data.nodes.find((n) => n.id === id)?.title ?? id;
  const lines = k.edges.slice(0, 6).map((e) => `${esc(name(e.from))} <b>${esc(e.label)}</b> ${esc(name(e.to))}`);
  if (k.edges.length > 6) lines.push(`and ${k.edges.length - 6} more`);
  return `${lines.join("<br>")}<br><span class="muted">${esc(a)} ↔ ${esc(b)}${k.secret ? " · GM only" : ""}</span>`;
}

/** Cut both ends of a line back from the markers they point at. */
function trim(map: L.Map, pts: L.LatLng[], px: number): L.LatLng[] {
  const cut = (list: L.LatLng[]) => {
    const o = map.latLngToLayerPoint(list[0]);
    let i = 1;
    while (i < list.length && map.latLngToLayerPoint(list[i]).distanceTo(o) < px) i++;
    if (i >= list.length) return [];
    // the point on this step where the line leaves the circle
    let lo = 0, hi = 1;
    const p = map.latLngToLayerPoint(list[i - 1]), q = map.latLngToLayerPoint(list[i]);
    for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2; if (L.point(p.x + (q.x - p.x) * m, p.y + (q.y - p.y) * m).distanceTo(o) < px) lo = m; else hi = m; }
    return [map.layerPointToLatLng(L.point(p.x + (q.x - p.x) * hi, p.y + (q.y - p.y) * hi)), ...list.slice(i)];
  };
  const a = cut(pts);
  return a.length < 2 ? [] : cut(a.reverse()).reverse();
}

/** An arrowhead at the end of a line. */
function arrow(map: L.Map, l: { lines: L.LayerGroup; svg: L.SVG }, pts: L.LatLng[], k: MapLink, bright: boolean) {
  const q = map.latLngToLayerPoint(pts.at(-1)!);
  let i = pts.length - 2;
  while (i > 0 && map.latLngToLayerPoint(pts[i]).distanceTo(q) < 8) i--;
  const p = map.latLngToLayerPoint(pts[i]);
  const ang = Math.atan2(q.y - p.y, q.x - p.x), size = 7 + k.width;
  const corner = (d: number) => map.layerPointToLatLng(L.point(q.x - size * Math.cos(ang + d), q.y - size * Math.sin(ang + d)));
  const c = k.color ?? "#adb5bd";
  L.polygon([pts.at(-1)!, corner(-0.45), corner(0.45)], { renderer: l.svg, pane: "wbRel", color: c, fillColor: c, fillOpacity: bright ? 1 : 0.3, opacity: bright ? 1 : 0.3, weight: 1, interactive: false }).addTo(l.lines);
}
