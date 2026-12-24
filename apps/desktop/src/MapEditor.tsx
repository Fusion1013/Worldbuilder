import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import L from "leaflet";
import {
  cellLabel, formatArea, formatLength, gridCell, labelPoint, labelPointOf, lineLength, newArt, niceLength, rangeOf, shapeArea,
  type ArtDoc, type Cursor, type MapInfo, type Mutation, type NoteRecord, type Pt, type Shape, type Vault,
} from "@worldbuilder/core";
import { fromLL, toLL, type MapHandle } from "./mapcoords.ts";
import { ArtLayer, type View } from "./artdraw.ts";
import { typeStyle } from "./mapstyle.ts";
import { useFastPlay } from "./timeui.ts";
import type { LayerState } from "./MapView.tsx";
import { artMutations } from "./shapeedit.ts";
import { bboxOf } from "./editor/geom.ts";
import { newSession, PAINT_TOOLS, type ArtTool, type Draw, type Inspected, type EditSession, type OtherPane, type PaintToolKind, type Tool, type ToolCtx, type ToolImpl, type ToolPointer } from "./editor/tool.ts";
import { paneBus, usePaneBus } from "./MapPanes.tsx";
import { fieldAttr } from "@worldbuilder/core";
import { FieldOptions } from "./editor/FieldOptions.tsx";
import { fieldBrushTool, paintedField } from "./editor/fieldtool.ts";
import { MeasureBar } from "./editor/MeasureBar.tsx";
import { measureText, syncEditShape, TOOL_IMPLS } from "./editor/tools.ts";
import { PAINT_IMPLS } from "./editor/painttools.ts";
import { PaintOptionsBar } from "./editor/PaintOptions.tsx";
import { STRUCT_IMPLS } from "./editor/structtools.ts";
import { NameDice } from "./language/NameDice.tsx";
import type { RenameFn } from "./NoteTitle.tsx";
import { duplicateFeature, placeTool, placeTypes, typeName } from "./editor/extras.ts";
import { bleedZones, layerAt, translateLayer } from "@worldbuilder/core";
import { EditNotices, ShapeOpOptions, SplitOptions, SubdivideOptions, TimeToggles } from "./editor/StructOptions.tsx";
import { onionLayers } from "./editor/onion.ts";
import { store } from "./workspace/prefs.ts";
import { AREA_BRUSHES, ART_NAMES, ART_TOOLS, ArtOptions, ArtPanel, artTool, LabelInput, stampImage } from "./editor/art.tsx";
import { winOff, winOn } from "./workspace/windows.ts";

export type { ArtTool, Tool };

interface Props {
  vault: Vault;
  version: number;
  handle: MapHandle | null;
  space: string;
  info?: MapInfo;
  cursor: Cursor;
  match: ((n: NoteRecord) => boolean) | null;
  filterMode: "hide" | "dim";
  layers: LayerState;
  selected: string | null;
  onSelect: (path: string | null) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  tool: Tool;
  setTool: (t: Tool) => void;
  onStatus: (text: string, kind?: "error") => void;
  onPlaceOnce?: (what: { path?: string; name?: string }, at: Pt) => void;
  /** Choose a note to put on the map: "+ Place". */
  onPlace?: () => void;
  onChecks: () => void;
  /** Draw art and shapes only: no tools (the battle view). */
  viewOnly?: boolean;
  /** Only the Inspect tool (previewing as players: nothing can be edited). */
  inspectOnly?: boolean;
  checks: number;
  /** Those of the whole world, said in the tooltip. */
  checksWorld?: number;
  /** The inspector's pin, drawn when it is on this space. */
  pin?: ({ space: string } & Inspected) | null;
  /** Inspect a point (the note, if a marker was clicked); null clears the pin. */
  onInspect?: (x: Inspected | null) => void;
  /** Show an attribute on the map, while its field is painted. */
  onShowField?: (attr: string) => void;
  /** A note whose shape is outlined (the zone behind a locality value). */
  highlight?: string | null;
  /** Distribution notes whose ranges are drawn (GEOGRAPHY.md §9.1), with their colors. */
  ranges?: { path: string; color: string }[];
  /** More buttons for the map tools bar, outside edit mode (the hinterland toggle). */
  extraTools?: React.ReactNode;
  // ---- edit mode (MAP-EDITOR.md §5)
  editMode?: boolean;
  onEditMode?: (on: boolean) => void;
  /** F2 on the selected note. */
  onRename?: RenameFn;
  /** The date edits apply to: the cursor, or a pinned date. */
  editCursor?: Cursor;
  editPinned?: boolean;
  onPinEdit?: (pin: boolean) => void;
  /** Feature layers (types) that can't be picked or edited. */
  locked?: Set<string>;
  /** A shape version shown as a ghost outline (hovering the version strip). */
  ghost?: { path: string; at: number } | null;
  /** The feature the paint tools paint into. */
  active?: string | null;
  onActive?: (path: string | null) => void;
  /** A place to show for a few seconds (a check's location), with the area concerned. */
  flash?: { space: string; at: Pt; area?: Pt[][][]; nonce: number } | null;
  // ---- multi-map mode (MAP-EDITOR.md §4)
  /** This pane's id (the main pane is "main"). */
  paneId?: string;
  /** Only the focused pane shows the tool rail and options bar and takes keys (default true). */
  focused?: boolean;
  /** False while another dock panel has the keyboard (DOCKING.md §5.5): no shortcuts, the rail stays. */
  keys?: boolean;
  /** A locked pane (a reference that tools ignore): map art can't be dragged in it either. */
  paneLocked?: boolean;
  /** Other linked panes in other spaces (cross-pane snapping). */
  others?: OtherPane[];
  /** The selected sketch (MAP-EDITOR.md §8.6), outlined. */
  sketch?: string | null;
}

const NO_LOCKS = new Set<string>();
const GOLD = "#ffd166";

/** Give the focused map a tool's key, as if it was pressed there (the command palette). */
const presses = new Set<(k: string) => boolean>();
export const pressMapKey = (k: string) => { for (const f of [...presses]) if (f(k.toLowerCase())) return; };

/** The tool rail, in groups; map art below them. */
export const RAIL: { tool: "select" | "edit-shape" | "draw" | "measure" | "inspect" | "knife" | "reshape" | "place" | "field-brush" | PaintToolKind; icon: string; key: string; name: string; group: string; title: string }[] = [
  { tool: "select", icon: "↖", key: "V", name: "Select", group: "Select", title: "Select: pick a feature, move, rotate or scale it" },
  { tool: "edit-shape", icon: "⬚", key: "A", name: "Points", group: "Select", title: "Direct select: drag the points of a feature" },
  { tool: "draw", icon: "✎", key: "P", name: "Pen", group: "Draw", title: "Pen: click the points of the selected feature's shape" },
  { tool: "line-brush", icon: "〰", key: "N", name: "Line", group: "Draw", title: "Line brush: draw a river or road freehand; its ends snap to coasts, rivers and places" },
  { tool: "place", icon: "📍", key: "T", name: "Markers", group: "Draw", title: "Place markers: click, click, click to make numbered notes of one type" },
  { tool: "brush", icon: "🖌", key: "B", name: "Brush", group: "Paint", title: "Brush: paint the active feature (Alt subtracts)" },
  { tool: "eraser", icon: "⌫", key: "X", name: "Erase", group: "Paint", title: "Eraser: remove area from every unlocked feature under the brush" },
  { tool: "fill", icon: "◩", key: "G", name: "Fill", group: "Paint", title: "Fill: add a closed area (bounded by borders, coasts or the mask) to the active feature" },
  { tool: "lasso", icon: "➰", key: "L", name: "Lasso", group: "Paint", title: "Lasso: drag around an area to add it to the active feature (Alt subtracts)" },
  { tool: "wand", icon: "🪄", key: "W", name: "Wand", group: "Paint", title: "Magic wand: click a colour region of a reference image to trace it into the active feature" },
  { tool: "field-brush", icon: "⛰", key: "H", name: "Heights", group: "Paint", title: "Field brush: paint heights, rainfall and other numbers" },
  { tool: "reshape", icon: "⟲", key: "R", name: "Reshape", group: "Cut", title: "Reshape: draw from a border out and back; the stretch between is replaced (shared borders change on both sides)" },
  { tool: "knife", icon: "✂", key: "K", name: "Knife", group: "Cut", title: "Knife: draw across a feature to split it into parts" },
  { tool: "measure", icon: "📏", key: "M", name: "Measure", group: "Measure", title: "Measure distances" },
  { tool: "inspect", icon: "🔍", key: "I", name: "Inspect", group: "Measure", title: "Inspect: what is at a point" },
];

/**
 * Editing on the map: a tool dispatcher with feature tools (select, direct select, pen), measuring,
 * inspecting and map art; the edit-mode tool rail and options bar; a scale bar and the pointer's
 * coordinates. Attaches to the Leaflet map from outside MapView.
 */
export function MapEditor(p: Props) {
  const { vault, handle, space, info, cursor, tool } = p;
  const editCursor = p.editCursor === undefined ? cursor : p.editCursor;
  const units = vault.spaceDef(space).units ?? "";
  const props = useRef(p);
  props.current = p;
  const [tick, refresh] = useReducer((x: number) => x + 1, 0);
  const session = useRef<EditSession>(newSession()).current;
  const [readout, setReadout] = useState<string>("");
  const [scaleBar, setScaleBar] = useState<{ px: number; text: string } | null>(null);
  const [artOpen, setArtOpen] = useState(false);

  const mapPath = info?.path;
  const artInfo = useMemo(() => (mapPath ? vault.artFor(mapPath, cursor) : { errors: [] as string[] }), [vault, p.version, mapPath, cursor]);
  const doc: ArtDoc = useMemo(() => artInfo.doc ?? newArt(space), [artInfo, space]);
  const artOn = tool.kind === "art";
  const extent = info?.bounds ?? vault.spaceBounds(space);

  // ---- Leaflet layers owned by the editor
  const layersRef = useRef<{ art: any; features: L.LayerGroup; ranges: L.LayerGroup; temp: L.LayerGroup; labels: L.LayerGroup } | null>(null);
  useEffect(() => {
    if (!handle || !(handle.map as any)._mapPane) return;   // not a map being replaced
    const { map } = handle;
    const lp = map.getPane("wbAreaLabels") ?? map.createPane("wbAreaLabels");
    lp.style.zIndex = "440"; lp.style.pointerEvents = "none";
    const art = new (ArtLayer as any)();
    art.addTo(map);
    const features = L.layerGroup().addTo(map), ranges = L.layerGroup().addTo(map), temp = L.layerGroup().addTo(map), labels = L.layerGroup().addTo(map);
    layersRef.current = { art, features, ranges, temp, labels };
    return () => { features.clearLayers(); ranges.clearLayers(); temp.clearLayers(); labels.clearLayers(); art.remove(); layersRef.current = null; };
  }, [handle]);

  // ---- the context every tool gets (rebuilt each render; handlers read the latest)
  const ctx: ToolCtx | null = handle ? {
    vault, space, info, cursor, editCursor, map: handle.map, container: handle.container, tool, setTool: p.setTool, session, refresh,
    run: p.run, status: p.onStatus, placeOnce: p.onPlaceOnce, selected: p.selected, select: p.onSelect, layers: p.layers, locked: p.locked ?? NO_LOCKS, match: p.match, filterMode: p.filterMode,
    scale: () => 2 ** handle.map.getZoom(),
    pxOf: (q: Pt) => handle.map.latLngToContainerPoint(toLL(q[0], q[1])),
    doc,
    saveArt: async (next: ArtDoc, label: string) => {
      const q = props.current, path = q.info?.path;
      if (!path) { q.onStatus("Map art belongs to a map note; open a map first", "error"); return false; }
      return q.run(label, artMutations(q.vault, path, q.cursor, next));
    },
    artPreview: (fn) => layersRef.current?.art.setPreview(fn),
    onInspect: p.onInspect, pin: p.pin, showField: p.onShowField,
    version: p.version, active: p.active ?? null,
    setActive: (path) => { const c = ctxRef.current; if (c) c.active = path; props.current.onActive?.(path); },
    viewBox: () => { const b = handle.map.getBounds(); const a = fromLL(b.getNorthWest()), z = fromLL(b.getSouthEast()); return [Math.min(a[0], z[0]), Math.min(a[1], z[1]), Math.max(a[0], z[0]), Math.max(a[1], z[1])]; },
    others: p.others,
    offerPoint: (label, take) => {
      const id = props.current.paneId ?? "main";
      if (!label || !take) { if (paneBus.req?.except === id) paneBus.ask(null); return; }
      paneBus.ask({ except: id, space, label, take });
    },
  } : null;
  const bus = usePaneBus();
  const busHint = bus.req && handle && bus.wants(vault, p.paneId ?? "main", space) ? `Click to pick: ${bus.req.label}` : "";
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const implOf = (t: Tool): ToolImpl | null => (t.kind === "none" ? null : t.kind === "art" ? artTool : t.kind === "place" ? placeTool : t.kind === "field-brush" ? fieldBrushTool : TOOL_IMPLS[t.kind] ?? PAINT_IMPLS[t.kind] ?? STRUCT_IMPLS[t.kind] ?? null);
  const impl = implOf(tool);

  // direct select edits a working copy of the shape in force at the edit date
  if (ctx) syncEditShape(ctx);
  // a new tool starts clean
  const toolKey = tool.kind + ("path" in tool ? tool.path ?? "" : "") + (tool.kind === "art" ? tool.tool : "");
  const lastTool = useRef(toolKey);
  if (lastTool.current !== toolKey) {
    lastTool.current = toolKey;
    session.draft = []; session.hover = null; session.vertexDrag = null; session.xform = null; session.art.calib = null; session.art.stroke = null;
    session.stroke = null; session.preview = null; session.fillHover = null; session.snapHit = null;
    session.split = null; session.opPreview = null; session.shared = null; session.part = null; session.numeric = ""; session.wand.hover = null;
    if (tool.kind !== "subdivide") session.seeds = [];
    if (tool.kind !== "measure") session.measure = { pts: [], done: false, mode: session.measure.mode };
    else if (tool.from && tool.from.space === space && p.focused !== false) session.measure = { pts: [tool.from.pt], done: false, mode: session.measure.mode };
  }
  useEffect(() => { if (tool.kind === "art") setArtOpen(true); }, [tool.kind]);

  // ---- range layers: where each chosen distribution holds now, more abundant levels drawn stronger
  const yearRound = useFastPlay();
  const rangeKey = (p.ranges ?? []).map((r) => r.path + r.color).join("|");
  useEffect(() => {
    const ls = layersRef.current;
    if (!ls || !handle) return;
    ls.ranges.clearLayers();
    const R = handle.renderer;
    for (const { path, color } of p.ranges ?? []) {
      if (!vault.get(path)) continue;
      const r = rangeOf(vault, path, space, cursor, { yearRound });
      r.levels.forEach((lv, k) => {
        const fade = Math.max(0.35, 1 - k * 0.3);
        L.polygon(lv.polys.map((pp) => pp.map((ring) => ring.map((q) => toLL(q[0], q[1])))), {
          renderer: R, interactive: false, color, weight: 1.5, opacity: 0.9 * fade, dashArray: k ? "4 4" : undefined, fillColor: color, fillOpacity: 0.32 * fade,
        }).addTo(ls.ranges);
      });
    }
  }, [rangeKey, handle, space, cursor, yearRound, vault, p.version]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- art rendering
  const lastDoc = useRef<ArtDoc | null>(null);
  const a = session.art;
  useEffect(() => {
    const ls = layersRef.current;
    if (!ls) return;
    const hasArt = !!artInfo.doc || artOn || tool.kind === "wand";
    const changed = lastDoc.current !== doc;
    lastDoc.current = doc;
    ls.art.setArt(hasArt ? doc : null, {
      extent, references: artOn || tool.kind === "wand", images: new Map(), selected: artOn ? a.selItem : null, imageSelected: tool.kind === "art" && tool.tool === "image" ? a.selImage : null,
      stamps: (s: string) => stampImage(vault, s, () => ls.art._redraw()),
      imgUrl: (src: string) => { const x = vault.resolveAsset(src); return x ? vault.assetUrl(x) : undefined; },
    }, changed);
  }, [doc, artInfo, artOn, a.selItem, a.selImage, tool, extent, handle, vault, tick]);

  // ---- note shapes on the map
  const editing = tool.kind === "edit-shape" ? tool.path : tool.kind === "select" && session.xform?.preview ? session.xform.path : null;
  useEffect(() => {
    const ls = layersRef.current;
    if (!ls || !handle) return;
    ls.features.clearLayers(); ls.labels.clearLayers();
    const interactive = tool.kind === "none";
    const zoom = handle.map.getZoom(), sc = 2 ** zoom;
    for (const { n, s } of vault.shapesIn(space, cursor)) {
      if (p.layers.hidden.has(n.type) || n.path === editing) continue;
      const ok = !p.match || p.match(n);
      if (!ok && p.filterMode === "hide" && n.path !== p.selected) continue;
      const st = typeStyle(vault, n.type);
      const sel = n.path === p.selected;
      // landmasses and seas are data, not decoration: drawn only when selected (schema `map.area`)
      const areaOpt = vault.schemas.resolve(n.type)?.area;
      if (areaOpt?.hidden && !sel && s.shape.kind === "area") continue;
      const fill = areaOpt?.opacity ?? 0.1;
      const lockedDim = p.editMode && p.locked?.has(n.type) ? 0.5 : 1;
      const op = (ok ? 1 : 0.3) * (s.echo ? 0.6 : 1) * (p.layers.opacity[n.type] ?? 1) * lockedDim;
      let layer: L.Path;
      if (s.shape.kind === "area") {
        layer = L.polygon(s.shape.polys.map((poly) => poly.map((r) => r.map((q) => toLL(q[0], q[1])))), {
          renderer: handle.renderer, color: st.color, weight: sel ? 3 : 1.5, opacity: 0.9 * op, fillColor: st.color, fillOpacity: (sel ? Math.max(0.22, fill) : fill) * op,
          dashArray: vault.schemas.isA(n.type, "region") ? undefined : "6 4", interactive, bubblingMouseEvents: false,
        });
      } else {
        layer = L.polyline(s.shape.lines.map((l) => l.map((q) => toLL(q[0], q[1]))), {
          renderer: handle.renderer, color: vault.schemas.isA(n.type, "river") ? "#4ea8de" : st.color, weight: sel ? 5 : 3, opacity: 0.9 * op, interactive, bubblingMouseEvents: false, lineCap: "round",
        });
      }
      const mt = s.shape.kind === "area" ? formatArea(shapeArea(s.shape), units) : formatLength(lineLength(s.shape.lines[0]), units);
      layer.bindTooltip(`${n.title} · ${mt}${s.echo ? ` · shows through from ${vault.maps(s.echo)[0]?.title ?? s.echo}` : ""}`, { sticky: true, className: "wb-tip" });
      layer.on("click", () => props.current.onSelect(n.path));
      layer.addTo(ls.features);
      layer.bringToBack();
      // area labels, when the area is big enough on screen
      const lp = labelPointOf(s.shape);
      if (lp && s.shape.kind === "area") {
        const [x0, y0, x1, y1] = bboxOf(s.shape);
        if ((x1 - x0) * sc > n.title.length * 9 && (y1 - y0) * sc > 18) {
          L.marker(toLL(lp[0], lp[1]), { pane: "wbAreaLabels", interactive: false, icon: L.divIcon({ className: "wb-area-label" + (ok ? "" : " dim"), html: escapeHtml(n.title), iconSize: undefined as any }) }).addTo(ls.labels);
        }
      }
    }
    // sketches: GM-only shapes with no note yet, dashed grey (never in the player preview)
    if (mapPath && !p.viewOnly && !p.inspectOnly) {
      for (const sk of vault.sketchesFor(mapPath).file.sketches) {
        const sel = sk.id === p.sketch, color = sel ? GOLD : "#aab2bd";
        const o = { renderer: handle.renderer, color, weight: sel ? 3 : 2, opacity: 0.95, dashArray: "2 6", interactive: false, lineCap: "round" as const };
        if (sk.shape.kind === "area") L.polygon(sk.shape.polys.map((pp) => pp.map((r) => r.map((q) => toLL(q[0], q[1])))), { ...o, fillColor: color, fillOpacity: sel ? 0.18 : 0.08 }).addTo(ls.features);
        else L.polyline(sk.shape.lines.map((l) => l.map((q) => toLL(q[0], q[1]))), o).addTo(ls.features);
        const lp = labelPoint(sk.shape);
        if (lp) L.marker(toLL(lp[0], lp[1]), { pane: "wbAreaLabels", interactive: false, icon: L.divIcon({ className: "wb-area-label sketch-label", html: "✎ " + escapeHtml(sk.label), iconSize: undefined as any }) }).addTo(ls.labels);
      }
    }
  }, [vault, p.version, space, cursor, p.match, p.filterMode, p.layers, p.selected, handle, tool.kind, editing, zoomTick(handle), p.editMode, p.locked, mapPath, p.sketch]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- temporary drawings: the tool's overlay, the inspector's pin and highlight, a ghost version
  useEffect(() => {
    const ls = layersRef.current, c = ctxRef.current;
    if (!ls || !handle || !c) return;
    ls.temp.clearLayers();
    const R = handle.renderer;
    const ll = (pts: Pt[]) => pts.map((q) => toLL(q[0], q[1]));
    const d: Draw = {
      line: (pts, o) => { L.polyline(ll(pts), { renderer: R, interactive: false, ...o }).addTo(ls.temp); },
      area: (polys, o) => { L.polygon(polys.map((pp) => pp.map(ll)), { renderer: R, interactive: false, ...o }).addTo(ls.temp); },
      dot: (q, o) => { L.circleMarker(toLL(q[0], q[1]), { renderer: R, interactive: false, ...o }).addTo(ls.temp); },
      text: (q, text, className) => { L.marker(toLL(q[0], q[1]), { pane: "wbAreaLabels", interactive: false, icon: L.divIcon({ className: className ?? "wb-area-label", html: escapeHtml(text), iconSize: undefined as any }) }).addTo(ls.temp); },
    };
    const outline = (s: Shape, color: string, o: L.PolylineOptions = {}) => {
      if (s.kind === "area") d.area(s.polys, { color, weight: 2.5, fillColor: color, fillOpacity: 0.12, ...o });
      else for (const l of s.lines) d.line(l, { color, weight: 4, ...o });
    };
    const hl = p.highlight ? vault.get(p.highlight) : undefined;
    const hs = hl ? vault.shapeOn(hl, space, cursor) : undefined;
    if (hs) outline(hs.shape, GOLD);
    if (hl && !hs) for (const z of bleedZones(vault, space, cursor)) if (z.n === hl) outline(z.shape, GOLD);
    const gn = p.ghost ? vault.get(p.ghost.path) : undefined;
    const gs = gn ? vault.shapeAt(gn, p.ghost!.at) : undefined;
    if (gs && gs.space === space) outline(gs.shape, "#c9d1d9", { dashArray: "6 5", fillOpacity: 0.06, weight: 2 });
    if (p.pin && p.pin.space === space) {
      d.dot(p.pin.at, { radius: 9, color: "#111", weight: 4, opacity: 0.5, fill: false });
      d.dot(p.pin.at, { radius: 9, color: GOLD, weight: 2, fillColor: GOLD, fillOpacity: 0.25 });
      d.dot(p.pin.at, { radius: 2.5, color: GOLD, fillColor: "#111", fillOpacity: 1, weight: 1.5 });
      if (p.pin.area) d.area(p.pin.area, { color: GOLD, weight: 2, dashArray: "6 4", fillColor: GOLD, fillOpacity: 0.08 });
      if (p.pin.compare) { d.line([p.pin.at, p.pin.compare], { color: "#111", weight: 4, opacity: 0.5 }); d.line([p.pin.at, p.pin.compare], { color: "#8fd3ff", weight: 1.5, dashArray: "5 5" }); d.dot(p.pin.compare, { radius: 9, color: "#8fd3ff", weight: 2, fillColor: "#8fd3ff", fillOpacity: 0.25 }); d.text(p.pin.at, "A", "wb-cell-label"); d.text(p.pin.compare, "B", "wb-cell-label"); }
    }
    if (p.editMode && session.onion) {
      const o = onionLayers(c, (tool.kind === "edit-shape" && tool.path) || c.active || c.selected);
      if (o) {
        if (o.lost.length) d.area(o.lost, { color: "#ff7b72", weight: 0, fillColor: "#ff7b72", fillOpacity: 0.35 });
        if (o.gained.length) d.area(o.gained, { color: "#3fb950", weight: 0, fillColor: "#3fb950", fillOpacity: 0.35 });
        if (o.prev) outline(o.prev, "#c9d1d9", { dashArray: "6 5", fillOpacity: 0, weight: 2 });
        if (o.next) outline(o.next, "#58a6ff", { dashArray: "2 5", fillOpacity: 0, weight: 2 });
      }
    }
    const fl = p.flash && p.flash.space === space ? p.flash : null;
    if (fl && Date.now() - fl.nonce < 4000) {
      if (fl.area?.length) d.area(fl.area, { color: "#ff7b72", weight: 3, fillColor: "#ff7b72", fillOpacity: 0.4 });
      d.dot(fl.at, { radius: 14, color: "#ff7b72", weight: 3, fill: false });
    }
    impl?.overlay?.(c, d);
  }, [tool, tick, handle, p.pin, p.highlight, p.ghost, p.selected, p.active, p.flash, space, cursor, editCursor, vault, p.version, zoomTick(handle)]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- a check's location: pan there, and stop drawing it after a few seconds
  useEffect(() => {
    const fl = p.flash;
    if (!fl || fl.space !== space || !handle || !(handle.map as any)._mapPane) return;
    handle.map.panTo(toLL(fl.at[0], fl.at[1]));
    const id = setTimeout(refresh, 4100);
    return () => clearTimeout(id);
  }, [p.flash?.nonce]);   // eslint-disable-line react-hooks/exhaustive-deps   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- scale bar and pointer readout
  useEffect(() => {
    if (!handle || !(handle.map as any)._mapPane) return;   // not a map being replaced
    const { map } = handle;
    const upd = () => {
      const sc = 2 ** map.getZoom();
      const len = niceLength(110 / sc);
      setScaleBar(len > 0 ? { px: len * sc, text: formatLength(len, units) } : null);
    };
    upd();
    const move = (e: L.LeafletMouseEvent) => {
      const [x, y] = fromLL(e.latlng);
      const z = map.getZoom(), dp = z >= 3 ? 2 : z >= 0 ? 1 : 0;
      let t = `${x.toFixed(dp)}, ${y.toFixed(dp)}${units ? " " + units : ""}`;
      const g = props.current.info;
      if (g && g.grid !== "none" && g.gridSize) t += ` · ${g.grid === "square" ? "square" : "hex"} ${cellLabel(gridCell(g.grid, g.gridSize, [x, y]))}`;
      setReadout(t);
    };
    map.on("zoomend", upd);
    map.on("mousemove", move);
    return () => { map.off("zoomend", upd); map.off("mousemove", move); };
  }, [handle, units]);

  // ---- the dispatcher: pointer and key events go to the active tool (capture phase: Leaflet doesn't see what a tool takes)
  const spaceDown = useRef(false);
  const ring = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!handle || !(handle.map as any)._mapPane) return;   // not a map being replaced
    const { map, container } = handle;
    const ptr = (e: MouseEvent | PointerEvent): ToolPointer => {
      const r = container.getBoundingClientRect();
      const px = L.point(e.clientX - r.left, e.clientY - r.top);
      return { pt: fromLL(map.containerPointToLatLng(px)), px, alt: e.altKey, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, button: e.button, pointerId: (e as PointerEvent).pointerId ?? 0, target: e.target,
        pressure: (e as PointerEvent).pressure ?? 0.5, pointerType: (e as PointerEvent).pointerType ?? "mouse" };
    };
    const take = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
    const onUi = (e: Event) => !!(e.target as HTMLElement).closest?.(".map-editor-ui, .leaflet-control");
    const cur = () => { const c = ctxRef.current; const t = props.current.tool; return c && t.kind !== "none" ? { c, impl: implOf(t) } : null; };
    let pressTaken = false;
    let downAt: { x: number; y: number } | null = null;

    const myId = () => props.current.paneId ?? "main";
    // Ctrl+Alt+drag moves the whole map-art layer under the pointer, in any pane and any mode
    let layerDrag: { layerId: string; name: string; start: Pt; dx: number; dy: number; pointerId: number } | null = null;
    // Ctrl+Alt+Shift+drag (or Ctrl+Alt+drag where there is no art) moves the map's own background
    // image, its `bounds`; from a corner it scales the image about the opposite corner
    type Box2 = [[number, number], [number, number]];
    let bgDrag: { start: Pt; orig: Box2; next: Box2; corner: 0 | 1 | 2 | 3 | null; title: string; path: string } | null = null;
    const bgOverlay = (): L.ImageOverlay | null => {
      let found: L.ImageOverlay | null = null;
      map.eachLayer((l) => { if (l instanceof L.ImageOverlay && (l.options as { className?: string }).className === "wb-bg") found = l; });
      return found;
    };
    const cornersOf = (b: Box2): Pt[] => [[b[0][0], b[0][1]], [b[1][0], b[0][1]], [b[1][0], b[1][1]], [b[0][0], b[1][1]]];
    const bgDown = (e: PointerEvent, forced: boolean): boolean => {
      const q = props.current, c = ctxRef.current, b = q.info?.bounds as Box2 | undefined;
      if (!c || !q.info?.image || !b) { if (forced) q.onStatus("This map has no background image (image: and bounds: in its note)", "error"); return forced; }
      const at = ptr(e).pt, px = ptr(e).px;
      const corner = cornersOf(b).findIndex((k) => c.pxOf(k).distanceTo(px) <= 10);
      const inside = at[0] >= Math.min(b[0][0], b[1][0]) && at[0] <= Math.max(b[0][0], b[1][0]) && at[1] >= Math.min(b[0][1], b[1][1]) && at[1] <= Math.max(b[0][1], b[1][1]);
      if (corner < 0 && !inside) { if (forced) q.onStatus("Start the drag on the map's background image", "error"); return forced; }
      if (q.paneLocked) { q.onStatus("This pane is locked: unlock it (🔒 in its header) to move its map image", "error"); return true; }
      try { container.setPointerCapture(e.pointerId); } catch { /* not a tracked pointer */ }
      bgDrag = { start: at, orig: b, next: b, corner: corner < 0 ? null : (corner as 0 | 1 | 2 | 3), title: q.info.title, path: q.info.path };
      container.classList.add("wb-art-moving");
      return true;
    };
    const bgMove = (e: PointerEvent) => {
      const d = bgDrag!, c = ctxRef.current!;
      const at = ptr(e).pt, step = 10 ** Math.floor(Math.log10(0.25 / c.scale()));
      const rd = (x: number) => Math.round(x / step) * step;
      const [[x0, y0], [x1, y1]] = d.orig;
      let text: string;
      if (d.corner === null) {
        const dx = rd(at[0] - d.start[0]), dy = rd(at[1] - d.start[1]);
        d.next = [[x0 + dx, y0 + dy], [x1 + dx, y1 + dy]];
        const units = props.current.vault.spaceDef(props.current.space).units ?? "";
        text = `${d.title}: moved ${formatLength(Math.hypot(dx, dy), units)}`;
      } else {
        // scale about the opposite corner, keeping the picture's proportions
        const cs = cornersOf(d.orig), fixed = cs[(d.corner + 2) % 4], from = cs[d.corner];
        const k0 = Math.hypot(from[0] - fixed[0], from[1] - fixed[1]);
        const k = Math.max(0.02, Math.hypot(at[0] - fixed[0], at[1] - fixed[1]) / (k0 || 1));
        const sc = (q: Pt): Pt => [rd(fixed[0] + (q[0] - fixed[0]) * k), rd(fixed[1] + (q[1] - fixed[1]) * k)];
        d.next = [sc([x0, y0]), sc([x1, y1])];
        text = `${d.title}: ${k.toFixed(3)}×`;
      }
      bgOverlay()?.setBounds(L.latLngBounds(toLL(d.next[0][0], d.next[0][1]), toLL(d.next[1][0], d.next[1][1])));
      layersRef.current?.art.setPreview((g: CanvasRenderingContext2D, v: View) => {
        const [[a0, b0], [a1, b1]] = d.next;
        g.save();
        g.strokeStyle = "#ffd166"; g.lineWidth = 2; g.setLineDash([6, 4]);
        g.strokeRect((a0 - v.ox) * v.scale, (b0 - v.oy) * v.scale, (a1 - a0) * v.scale, (b1 - b0) * v.scale); g.setLineDash([]);
        const tx = (a0 - v.ox) * v.scale + 8, ty = (b0 - v.oy) * v.scale + 20;
        g.font = "600 12px system-ui, sans-serif"; g.lineWidth = 3; g.strokeStyle = "#1b1f24"; g.fillStyle = "#ffd166";
        g.strokeText(text, tx, ty); g.fillText(text, tx, ty);
        g.restore();
      });
    };
    const bgEnd = async (save: boolean) => {
      const d = bgDrag!;
      bgDrag = null;
      container.classList.remove("wb-art-moving");
      layersRef.current?.art.setPreview(null);
      const same = JSON.stringify(d.next) === JSON.stringify(d.orig);
      const r6 = (x: number) => +x.toFixed(6);
      const ok = save && !same && await props.current.run(d.corner === null ? `Move the image of ${d.title}` : `Scale the image of ${d.title}`,
        [{ kind: "setProperty", path: d.path, key: "bounds", value: d.next.map((q) => q.map(r6)) }]);
      if (!ok) { const o = d.orig; bgOverlay()?.setBounds(L.latLngBounds(toLL(o[0][0], o[0][1]), toLL(o[1][0], o[1][1]))); }
    };
    const artDown = (e: PointerEvent): boolean => {
      const q = props.current, c = ctxRef.current;
      if (!(e.button === 0 && (e.ctrlKey || e.metaKey) && e.altKey) || onUi(e) || !c || q.viewOnly) return false;
      if (e.shiftKey) return bgDown(e, true);
      const at = ptr(e).pt;
      const l = layerAt(c.doc, at, 6 / c.scale());
      if (!l) return bgDown(e, false);   // no art here: the map's image, if the press is on it
      if (!q.info?.path) { q.onStatus("Map art belongs to a map note", "error"); return true; }
      if (q.paneLocked) { q.onStatus("This pane is locked: unlock it (🔒 in its header) to move its art", "error"); return true; }
      if (l.locked) { q.onStatus(`The ${l.name} art layer is locked`, "error"); return true; }
      try { container.setPointerCapture(e.pointerId); } catch { /* not a tracked pointer */ }
      layerDrag = { layerId: l.id, name: l.name, start: at, dx: 0, dy: 0, pointerId: e.pointerId };
      container.classList.add("wb-art-moving");
      return true;
    };
    const artMove = (e: PointerEvent): boolean => {
      if (bgDrag) { bgMove(e); return true; }
      const d = layerDrag, c = ctxRef.current;
      if (!d || !c) return false;
      const at = ptr(e).pt, step = 10 ** Math.floor(Math.log10(0.25 / c.scale()));
      const rd = (x: number) => Math.round(x / step) * step;
      d.dx = rd(at[0] - d.start[0]); d.dy = rd(at[1] - d.start[1]);
      const art = layersRef.current?.art;
      if (!art) return true;
      art.setShift({ layerId: d.layerId, dx: d.dx, dy: d.dy });
      const units = props.current.vault.spaceDef(props.current.space).units ?? "";
      const text = `${d.name}: ${formatLength(Math.hypot(d.dx, d.dy), units)}`;
      art.setPreview((g: CanvasRenderingContext2D, v: View) => {
        const x0 = (d.start[0] - v.ox) * v.scale, y0 = (d.start[1] - v.oy) * v.scale, x1 = x0 + d.dx * v.scale, y1 = y0 + d.dy * v.scale;
        g.save();
        g.strokeStyle = "#ffd166"; g.lineWidth = 2; g.setLineDash([6, 4]);
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.setLineDash([]);
        g.fillStyle = "#ffd166"; g.beginPath(); g.arc(x1, y1, 4, 0, Math.PI * 2); g.fill();
        g.font = "600 12px system-ui, sans-serif"; g.lineWidth = 3; g.strokeStyle = "#1b1f24";
        g.strokeText(text, x1 + 8, y1 - 8); g.fillText(text, x1 + 8, y1 - 8);
        g.restore();
      });
      return true;
    };
    const artUp = async (): Promise<boolean> => {
      if (bgDrag) { await bgEnd(true); return true; }
      const d = layerDrag, c = ctxRef.current;
      if (!d) return false;
      layerDrag = null;
      container.classList.remove("wb-art-moving");
      if (c && (d.dx || d.dy)) {
        const units = props.current.vault.spaceDef(props.current.space).units ?? "";
        await c.saveArt(translateLayer(c.doc, d.layerId, d.dx, d.dy), `Move the ${d.name} art layer ${formatLength(Math.hypot(d.dx, d.dy), units)}`);
      }
      layersRef.current?.art.setShift(null);
      layersRef.current?.art.setPreview(null);
      return true;
    };
    const down = (e: PointerEvent) => {
      pressTaken = false;
      downAt = { x: e.clientX, y: e.clientY };
      if (artDown(e)) { pressTaken = true; take(e); return; }
      // another pane asked for a point (image calibration, Set extent): this click answers it
      if (e.button === 0 && !onUi(e) && paneBus.wants(props.current.vault, myId(), props.current.space)) { pressTaken = true; take(e); return; }
      const x = cur();
      if (!x || spaceDown.current || e.button !== 0 || onUi(e)) return;
      if (x.impl?.down?.(ptr(e), x.c)) { pressTaken = true; take(e); }
    };
    const md = (e: MouseEvent) => { if (pressTaken && e.button === 0) take(e); };
    const move = (e: PointerEvent) => {
      const el = ring.current;
      if (el) { const r = container.getBoundingClientRect(); el.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top}px)`; }
      if (artMove(e)) return;
      const x = cur();
      if (x) x.impl?.move?.(ptr(e), x.c);
    };
    const up = async (e: PointerEvent) => {
      if (container.hasPointerCapture?.(e.pointerId)) container.releasePointerCapture(e.pointerId);
      if (await artUp()) return;
      const x = cur();
      if (x) await x.impl?.up?.(ptr(e), x.c);
    };
    const dbl = (e: MouseEvent) => {
      const x = cur();
      if (!x || spaceDown.current) return;
      if (x.impl?.dbl ? x.impl.dbl(ptr(e), x.c) : true) take(e);
    };
    const click = (e: MouseEvent) => {
      if (pressTaken && (e.ctrlKey || e.metaKey) && e.altKey) { take(e); return; }   // the end of a Ctrl+Alt layer drag
      if (!onUi(e) && paneBus.wants(props.current.vault, myId(), props.current.space)) {
        const d0 = downAt;
        downAt = null;
        if (!d0 || Math.hypot(e.clientX - d0.x, e.clientY - d0.y) <= 5) paneBus.answer(props.current.vault, myId(), props.current.space, ptr(e).pt);
        take(e);
        return;
      }
      const x = cur();
      if (!x || spaceDown.current || onUi(e)) return;
      // the click that ends a drag (moving, rotating, panning) is not a click
      const d0 = downAt;
      downAt = null;
      if (d0 && Math.hypot(e.clientX - d0.x, e.clientY - d0.y) > 5) { take(e); if (props.current.tool.kind === "inspect") x.impl?.click?.(ptr(e), x.c); return; }
      if (x.impl?.click ? x.impl.click(ptr(e), x.c) : true) take(e);
    };
    const ctxMenu = (e: MouseEvent) => { if (props.current.tool.kind !== "none") e.preventDefault(); };
    const key = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement | null;
      if (tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.tagName === "SELECT" || tg.isContentEditable)) return;
      if (tg?.closest?.(".cm-editor")) return;
      if (props.current.keys === false && e.type === "keydown") return;
      if (e.type === "keydown" && e.key === "Escape" && (bgDrag || layerDrag)) {
        if (bgDrag) void bgEnd(false);
        else { layerDrag = null; container.classList.remove("wb-art-moving"); layersRef.current?.art.setShift(null); layersRef.current?.art.setPreview(null); }
        e.preventDefault(); e.stopPropagation(); return;
      }
      if (e.code === "Space" && props.current.focused === false) return;
      if (e.code === "Space") { spaceDown.current = e.type === "keydown"; container.classList.toggle("wb-pan", spaceDown.current); if (e.type === "keydown") e.preventDefault(); return; }
      if (e.type !== "keydown") return;
      if (props.current.focused === false) return;
      if (e.key === "Escape" && paneBus.req) { paneBus.ask(null); paneBus.mark([]); return; }
      const q = props.current, t = q.tool, c = ctxRef.current;
      if (!c || q.viewOnly && !q.inspectOnly) return;
      if (c && implOf(t)?.key?.(e, c)) return;
      // Ctrl+D duplicates the selected feature; F2 renames the selected note (§8.4)
      if (q.editMode && !q.inspectOnly && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "d") { e.preventDefault(); if (q.selected) void duplicateFeature(c, q.selected); else c.status("Select a feature to duplicate (Ctrl+D)", "error"); return; }
      if (q.editMode && !q.inspectOnly && q.onRename && e.key === "F2") { e.preventDefault(); const n = q.selected ? c.vault.get(q.selected) : undefined; if (n) { session.renaming = { path: n.path, name: n.title }; refresh(); } else c.status("Select a note to rename (F2)", "error"); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      letter(e.key.toLowerCase());
      if (e.key === "Escape" && !q.inspectOnly && t.kind !== "none" && !(q.editMode && t.kind === "select")) q.setTool(q.editMode ? { kind: "select" } : { kind: "none" });
      else if (e.key === "Escape" && q.inspectOnly && t.kind !== "none") q.setTool({ kind: "none" });
    };
    /** The tools' own letters. */
    const letter = (k: string) => {
      const q = props.current, t = q.tool, c = ctxRef.current;
      if (!c) return;
      const rest: Tool = q.editMode ? { kind: "select" } : { kind: "none" };
      if (k === "m" && !q.inspectOnly) { q.setTool(t.kind === "measure" ? rest : { kind: "measure" }); return; }
      if (k === "i" && q.onInspect) { q.setTool(t.kind === "inspect" ? rest : { kind: "inspect" }); return; }
      if (q.inspectOnly) return;
      if (k === "e" && q.onEditMode) { q.onEditMode(!q.editMode); return; }
      if (q.editMode) {
        if (k === "v") { q.setTool({ kind: "select" }); return; }
        if (k === "a") { q.setTool({ kind: "edit-shape", path: q.selected && c.vault.get(q.selected) ? q.selected : undefined }); return; }
        if (k === "p") { startPen(c); return; }
        if (k === "k") { q.setTool({ kind: "knife" }); return; }
        if (k === "r") { q.setTool({ kind: "reshape" }); return; }
        if (k === "t") { startPlace(c); return; }
        if (k === "h") { startField(c); return; }
        const paintKey: Record<string, PaintToolKind> = { b: "brush", g: "fill", l: "lasso", x: "eraser", n: "line-brush", w: "wand" };
        if (paintKey[k]) { startPaint(c, paintKey[k]); return; }
      }
    };
    const pressed = (k: string) => { if (props.current.focused === false || !ctxRef.current) return false; letter(k); return true; };
    presses.add(pressed);
    container.addEventListener("pointerdown", down, true);
    container.addEventListener("mousedown", md, true);
    container.addEventListener("pointermove", move);
    container.addEventListener("pointerup", up);
    container.addEventListener("dblclick", dbl, true);
    container.addEventListener("click", click, true);
    container.addEventListener("contextmenu", ctxMenu, true);
    winOn("keydown", key);
    winOn("keyup", key);
    return () => {
      presses.delete(pressed);
      container.removeEventListener("pointerdown", down, true);
      container.removeEventListener("mousedown", md, true);
      container.removeEventListener("pointermove", move);
      container.removeEventListener("pointerup", up);
      container.removeEventListener("dblclick", dbl, true);
      container.removeEventListener("click", click, true);
      container.removeEventListener("contextmenu", ctxMenu, true);
      winOff("keydown", key);
      winOff("keyup", key);
    };
  }, [handle]);   // eslint-disable-line react-hooks/exhaustive-deps

  // the battle view shows the map's art and shapes, without the tools
  if (p.viewOnly && !p.inspectOnly) return null;
  const hint = busHint || (ctx && impl ? impl.hint(ctx) : "");
  const mText = ctx ? measureText(ctx) : null;
  const readoutEl = (
    <div className="map-editor-ui map-readout">
      {scaleBar && <div className="scale-bar" title="Scale"><div style={{ width: scaleBar.px }} /><span>{scaleBar.text}</span></div>}
      {readout && <span className="coords" data-testid="map-coords">{readout}</span>}
    </div>
  );
  const inspectButton = p.onInspect && (
    <button className={tool.kind === "inspect" ? "on" : ""} title="Inspect: what is at a point (terrain, biome, who rules it, what happened there) (I)" aria-pressed={tool.kind === "inspect"}
      data-testid="tool-inspect" onClick={() => p.setTool(tool.kind === "inspect" ? { kind: p.editMode ? "select" : "none" } : { kind: "inspect" })}>🔍<span className="lbl"> Inspect</span></button>
  );
  if (p.focused === false) return (
    <>
      {hint && busHint && <div className="map-editor-ui tool-hint">{hint}</div>}
      {readoutEl}
    </>
  );
  if (p.inspectOnly) return (
    <>
      <div className="map-editor-ui map-tools" role="toolbar" aria-label="Map tools">{inspectButton}</div>
      {hint && <div className="map-editor-ui tool-hint">{hint}</div>}
      {readoutEl}
    </>
  );

  const brushTool = tool.kind === "art" && AREA_BRUSHES.has(tool.tool);
  const paintRing = tool.kind === "brush" || tool.kind === "eraser" || tool.kind === "field-brush" ? session.paint.size : 0;
  const [railNames, setRailNames] = useState(() => store.get("wb.railNames", true));
  const railOn = (t: (typeof RAIL)[number]["tool"]) => tool.kind === t;
  const pickRail = (t: (typeof RAIL)[number]["tool"]) => {
    if (!ctx) return;
    if (t === "draw") startPen(ctx);
    else if ((PAINT_TOOLS as string[]).includes(t)) startPaint(ctx, t as PaintToolKind);
    else if (t === "place") startPlace(ctx);
    else if (t === "field-brush") startField(ctx);
    else if (t === "edit-shape") p.setTool({ kind: "edit-shape", path: p.selected && vault.get(p.selected) ? p.selected : undefined });
    else if (t === "inspect" && !p.onInspect) return;
    else p.setTool(tool.kind === t && t !== "select" ? { kind: "select" } : { kind: t } as Tool);
  };
  const editDateText = editCursor === null ? "timeless" : vault.calendars.format(Math.floor(editCursor));
  const dateDiffers = p.editPinned && editCursor !== cursor;

  return (
    <>
      <div className="map-editor-ui map-tools" role="toolbar" aria-label="Map tools">
        {!p.editMode && inspectButton}
        {!p.editMode && p.onPlace && <button className={tool.kind === "place" ? "on" : ""} aria-pressed={tool.kind === "place"} data-testid="tool-place" title="Place: put a note on the map, one that isn't on it yet or a new one"
          onClick={() => (tool.kind === "place" ? p.setTool({ kind: "none" }) : p.onPlace!())}>📍<span className="lbl"> Place</span></button>}
        {!p.editMode && <button className={tool.kind === "measure" ? "on" : ""} title="Measure distances (M)" aria-pressed={tool.kind === "measure"}
          onClick={(e) => { e.currentTarget.blur(); p.setTool(tool.kind === "measure" ? { kind: "none" } : { kind: "measure" }); }}>📏<span className="lbl"> Measure</span></button>}
        {!p.editMode && p.extraTools}
        {p.onEditMode && <button className={p.editMode ? "on" : ""} aria-pressed={!!p.editMode} data-testid="edit-mode"
          title="Edit mode: select and reshape features, draw new ones, paint map art (E)" onClick={() => p.onEditMode!(!p.editMode)}>✎<span className="lbl"> {p.editMode ? "Editing" : "Edit"}</span></button>}
        <button onClick={p.onChecks} title={`Problems on this map: ${p.checks}. In the rest of the world: ${p.checksWorld ?? 0}`} className={p.checks ? "warn" : ""} data-testid="map-checks">✓<span className="lbl"> {p.checks ? `${p.checks} on this map` : "Checks"}</span></button>
      </div>

      {p.editMode && (
        <>
          <div className={"map-editor-ui tool-rail" + (railNames ? " named" : "")} role="toolbar" aria-label="Edit tools" aria-orientation="vertical">
            {[...new Set(RAIL.map((r) => r.group))].map((g) => (
              <div key={g} className="rail-group" role="group" aria-label={g}>
                {railNames && <div className="rail-head">{g}</div>}
                {RAIL.filter((r) => r.group === g && (r.tool !== "inspect" || p.onInspect)).map((r) => (
                  <button key={r.tool} className={railOn(r.tool) ? "on" : ""} aria-pressed={railOn(r.tool)} title={`${r.title} (${r.key})`} aria-label={r.title}
                    data-testid={`rail-${r.tool}`} onClick={() => pickRail(r.tool)}>{r.icon}{railNames && <><span className="rail-name">{r.name}</span><kbd>{r.key}</kbd></>}</button>
                ))}
              </div>
            ))}
            <div className="rail-sep" />
            <button className={"rail-art" + (artOpen || artOn ? " open" : "")} title={mapPath ? "Map art tools (decoration only)" : "Map art needs a map note"} disabled={!mapPath}
              aria-expanded={artOpen || artOn} onClick={() => { if (artOn) p.setTool({ kind: "select" }); setArtOpen(!(artOpen || artOn)); }}>{railNames ? "Map art" : "✎A"}</button>
            {(artOpen || artOn) && mapPath && ART_TOOLS.map(([t, icon, title]) => (
              <button key={t} className={"art" + (tool.kind === "art" && tool.tool === t ? " on" : "")} title={title} aria-label={title} aria-pressed={tool.kind === "art" && tool.tool === t}
                onClick={() => p.setTool({ kind: "art", tool: t })}>{icon}{railNames && <span className="rail-name">{ART_NAMES[t]}</span>}</button>
            ))}
            <button className="rail-names" aria-pressed={railNames} title={railNames ? "Only the icons" : "Show the tools' names"} data-testid="rail-names" onClick={() => { setRailNames(!railNames); store.set("wb.railNames", !railNames); }}>{railNames ? "Hide names" : "Aa"}</button>
          </div>
          <div className="map-editor-ui options-bar" data-testid="options-bar">
            {ctx && <ToolOptions c={ctx} />}
            <div className="spacer" />
            <span className={"edit-date" + (dateDiffers ? " differs" : "")} title={dateDiffers ? `Edits go to the shape versions in force on ${editDateText}, not the map's date` : "Edits change the shape versions in force on this date"}>
              Edit date: <b data-testid="edit-date">{editDateText}</b>
              {p.onPinEdit && <button className={"icon" + (p.editPinned ? " on" : "")} aria-pressed={!!p.editPinned} data-testid="pin-edit-date"
                title={p.editPinned ? "Unpin: follow the time cursor again" : "Pin: keep editing at this date while the time cursor moves"} onClick={() => p.onPinEdit!(!p.editPinned)}>📌</button>}
            </span>
            {ctx && <EditNotices c={ctx} onChecks={p.onChecks} />}
          </div>
        </>
      )}

      {artOn && ctx && <ArtPanel c={ctx} artPath={artInfo.path} errors={artInfo.errors} mapPath={mapPath} version={p.version} onClose={() => { setArtOpen(false); p.setTool({ kind: p.editMode ? "select" : "none" }); }} />}
      {brushTool && <div ref={ring} className="map-editor-ui brush-ring" style={{ width: a.brush, height: a.brush, marginLeft: -a.brush / 2, marginTop: -a.brush / 2 }} />}
      {!brushTool && paintRing > 0 && <div ref={ring} className={"map-editor-ui brush-ring" + (tool.kind === "eraser" ? " erase" : "") + (session.paint.shape === "square" && tool.kind !== "field-brush" ? " square" : "")}
        style={{ width: paintRing, height: paintRing, marginLeft: -paintRing / 2, marginTop: -paintRing / 2 }} />}
      {ctx && <LabelInput c={ctx} />}
      {ctx && session.renaming && p.onRename && <RenameInput c={ctx} onRename={p.onRename} />}
      {ctx && tool.kind === "measure" && <MeasureBar c={ctx} />}
      {(hint || mText) && <div className="map-editor-ui tool-hint">{mText && <b>{mText}</b>}{mText && hint ? " · " : ""}{hint}</div>}
      {readoutEl}
    </>
  );
}

/** Start the pen on the selected feature: a line for rivers and routes, else an area. */
function startPen(c: ToolCtx) {
  const n = c.selected ? c.vault.get(c.selected) : undefined;
  if (!n) { c.status("Select a feature to draw (or make one in the Features panel), then use the pen", "error"); return; }
  const line = ["river", "route"].some((t) => c.vault.schemas.isA(n.type, t));
  c.setTool({ kind: "draw", path: n.path, shape: line ? "line" : "area" });
  if (c.vault.shapeAt(n, c.editCursor)) c.status(`The pen redraws ${n.title}'s shape at the edit date (Ctrl+Z undoes it)`);
}

/** The field brush, showing on the map what it paints. */
function startField(c: ToolCtx) {
  c.setTool({ kind: "field-brush" });
  const n = paintedField(c), attr = n && fieldAttr(n);
  if (attr) c.showField?.(attr);
}

/** The Place tool, with the type of the selected marker (or the last type used, or village). */
function startPlace(c: ToolCtx) {
  const types = placeTypes(c.vault);
  if (!types.length) { c.status("No marker types (types that extend place) to place", "error"); return; }
  const sel = c.selected ? c.vault.get(c.selected) : undefined;
  const type = sel && types.includes(sel.type) ? sel.type : c.tool.kind === "place" ? c.tool.type : types.includes("village") ? "village" : types[0];
  c.setTool({ kind: "place", type });
}

/** Start a paint tool; the selected feature becomes the active one if nothing is active yet. */
function startPaint(c: ToolCtx, kind: PaintToolKind) {
  if (!c.active && c.selected && c.vault.get(c.selected)) c.setActive(c.selected);
  c.setTool({ kind });
}

/** The options bar's tool part. */
function ToolOptions({ c }: { c: ToolCtx }) {
  const t = c.tool;
  const n = (path?: string | null) => (path ? c.vault.get(path) : undefined);
  if (t.kind === "art") return <ArtOptions c={c} />;
  if (t.kind === "field-brush") return <FieldOptions c={c} />;
  if ((PAINT_TOOLS as string[]).includes(t.kind)) return <PaintOptionsBar c={c} />;
  if (t.kind === "draw") {
    const f = n(t.path);
    return (
      <>
        <span>Pen: <b>{f?.title ?? t.path}</b></span>
        <div className="seg" role="group" aria-label="Shape kind">
          <button className={t.shape === "area" ? "on" : ""} onClick={() => c.setTool({ ...t, shape: "area" })}>Area</button>
          <button className={t.shape === "line" ? "on" : ""} onClick={() => c.setTool({ ...t, shape: "line" })}>Line</button>
        </div>
        <span className="muted">{c.session.draft.length} point{c.session.draft.length === 1 ? "" : "s"}</span>
        <button onClick={() => c.setTool({ kind: "select" })}>Cancel</button>
      </>
    );
  }
  if (t.kind === "edit-shape") {
    const f = n(t.path);
    return f ? <><span>Points of <b>{f.title}</b></span><TimeToggles c={c} path={t.path} /><button className="primary" onClick={() => c.setTool({ kind: "select" })}>Done</button></> : <span className="muted">Click a feature to edit its points</span>;
  }
  if (t.kind === "knife") return <SplitOptions c={c} />;
  if (t.kind === "subdivide") return <SubdivideOptions c={c} />;
  if (t.kind === "shape-op") return <ShapeOpOptions c={c} />;
  if (t.kind === "reshape") {
    const f = n(c.active) ?? n(c.selected);
    return <><span>Reshape {f ? <b>{f.title}</b> : <span className="muted">the feature under the line (select one to choose)</span>}</span><TimeToggles c={c} path={f?.path} /></>;
  }
  if (t.kind === "select") {
    const f = n(c.selected);
    return f ? <><span>Selected: <b>{f.title}</b> <span className="muted">{f.type}</span></span><TimeToggles c={c} path={f.path} />
      {c.vault.shapeOn(f, c.space, c.editCursor)?.echo ? <span className="muted">Shows through from another map: change it here from its page</span> : c.vault.shapeAt(f, c.editCursor) ? <button onClick={() => c.setTool({ kind: "edit-shape", path: f.path })} title="Drag its points (A)">Edit points</button> : <button onClick={() => startPen(c)} title="Draw its shape (P)">Draw shape</button>}</>
      : <span className="muted">Select a feature on the map or in the Features panel</span>;
  }
  if (t.kind === "place") {
    const types = placeTypes(c.vault);
    return (
      <>
        <label className="opt">Place
          <select value={t.type} data-testid="place-type" onChange={(e) => { c.session.placeBase = ""; c.setTool({ kind: "place", type: e.target.value }); }}>
            {types.map((x) => <option key={x} value={x}>{typeName(c.vault, x)}</option>)}
          </select>
        </label>
        <label className="opt" title="Names are this and a number: Village 1, Village 2…">Named
          <input value={c.session.placeBase} placeholder={typeName(c.vault, t.type)} aria-label="Base name" data-testid="place-base" onChange={(e) => { c.session.placeBase = e.target.value; c.refresh(); }} /> 1, 2, 3…
        </label>
      </>
    );
  }
  if (t.kind === "measure") return <span className="muted">Measure</span>;
  if (t.kind === "inspect") return <span className="muted">Inspect</span>;
  return null;
}

/** F2: rename the selected note inline. */
function RenameInput({ c, onRename }: { c: ToolCtx; onRename: RenameFn }) {
  const r = c.session.renaming!;
  const n = c.vault.get(r.path);
  if (!n) return null;
  const close = () => { c.session.renaming = null; c.refresh(); };
  const save = async () => {
    if (await onRename(n.path, r.name)) close();
  };
  return (
    <div className="map-editor-ui rename-box" data-testid="rename">
      <span>Rename</span>
      <input autoFocus value={r.name} aria-label="New name" data-testid="rename-input" onChange={(e) => { r.name = e.target.value; c.refresh(); }}
        onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") close(); e.stopPropagation(); }} />
      <NameDice compact vault={c.vault} version={c.vault.version} cursor={c.cursor} type={n.type} note={n.path} onName={(x) => { r.name = x; c.refresh(); }} />
      <button className="primary" onClick={() => void save()}>Rename</button>
      <button onClick={close}>Cancel</button>
    </div>
  );
}

// ---------- helpers ----------

function zoomTick(h: MapHandle | null): number {
  // area labels and handles depend on the zoom; a state hook would be cleaner, but the map's zoom is cheap to read
  return h ? Math.round(h.map.getZoom() * 4) : 0;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export type { View };
