import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  addItem, calibrate, calibrateDistance, cellLabel, dist, eraseAt, fitImage, formatArea, formatLength, gridCell, hitItem, inPoly, labelPoint, lineLength,
  newArt, niceLength, paintArea, rangeOf, removeItem, replaceItem, roughen, scatter, shapeArea, simplify, strokeArea, STAMPS, TERRAINS, updateLayer, moveLayer,
  type ArtDoc, type ArtImage, type Cursor, type MapInfo, type Mutation, type NoteRecord, type Pt, type RoadStyle, type Shape, type Vault,
} from "@worldbuilder/core";
import { fromLL, toLL, type MapHandle } from "./mapcoords.ts";
import { ArtLayer, type View } from "./artdraw.ts";
import { typeStyle } from "./mapstyle.ts";
import type { LayerState } from "./MapView.tsx";
import { artMutations, promoteMutations, shapeMutations, zoneFromArtMutations } from "./shapeedit.ts";

export type ArtTool = "select" | "land" | "water" | "terrain" | "erase" | "river" | "road" | "stamp" | "label" | "image";
export type Tool =
  | { kind: "none" }
  | { kind: "measure" }
  | { kind: "inspect" }
  | { kind: "draw"; path: string; shape: "area" | "line" }
  | { kind: "edit-shape"; path: string }
  | { kind: "art"; tool: ArtTool };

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
  onSelect: (path: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  tool: Tool;
  setTool: (t: Tool) => void;
  onStatus: (text: string, kind?: "error") => void;
  onChecks: () => void;
  /** Draw art and shapes only: no tools (the battle view). */
  viewOnly?: boolean;
  /** Only the Inspect tool (previewing as players: nothing can be edited). */
  inspectOnly?: boolean;
  checks: number;
  /** The inspector's pin, drawn when it is on this space. */
  pin?: { space: string; at: Pt } | null;
  /** Inspect a point (the note, if a marker was clicked); null clears the pin. */
  onInspect?: (x: { at: Pt; note?: string } | null) => void;
  /** A note whose shape is outlined (the zone behind a locality value). */
  highlight?: string | null;
  /** Distribution notes whose ranges are drawn (GEOGRAPHY.md §9.1), with their colors. */
  ranges?: { path: string; color: string }[];
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif)$/i;
const TOOLS: [ArtTool, string, string][] = [
  ["select", "↖", "Select, move and delete symbols, labels, rivers and roads; click inside an area to select it (and make a zone from it)"],
  ["land", "▲", "Paint land"], ["water", "≈", "Paint water (cuts land)"], ["terrain", "♣", "Paint terrain"],
  ["erase", "⌫", "Erase terrain, rivers, roads, symbols and labels"], ["river", "~", "Draw a river (drag)"], ["road", "═", "Draw a road (drag)"],
  ["stamp", "⛰", "Place a symbol (click), or scatter them (drag)"], ["label", "T", "Add a decorative label"], ["image", "🖼", "Place, move and calibrate images"],
];
const BRUSH_TOOLS = new Set<ArtTool>(["land", "water", "terrain", "erase", "river", "road", "stamp", "label"]);

/**
 * Editing on the map: note shapes (draw, edit vertices), map art, images and calibration, measuring,
 * a scale bar and the pointer's coordinates. Attaches to the Leaflet map from outside MapView.
 */
export function MapEditor(p: Props) {
  const { vault, handle, space, info, cursor, tool } = p;
  const units = vault.spaceDef(space).units ?? "";
  const props = useRef(p);
  props.current = p;

  // ---- art options
  const [brush, setBrush] = useState(24);         // px on screen
  const [rough, setRough] = useState(0.5);
  const [terrain, setTerrain] = useState<string>("forest");
  const [symbol, setSymbol] = useState<string>("mountain");
  const [symbolPx, setSymbolPx] = useState(22);
  const [roadStyle, setRoadStyle] = useState<RoadStyle>("road");
  const [riverPx, setRiverPx] = useState(4);
  const [labelPx, setLabelPx] = useState(18);
  const [selItem, setSelItem] = useState<{ layerId: string; index: number } | null>(null);
  const [selImage, setSelImage] = useState<string | null>(null);
  const [calib, setCalib] = useState<null | { mode: "distance" | "match"; pts: Pt[] }>(null);
  const [calibDist, setCalibDist] = useState("");
  const [promoteName, setPromoteName] = useState("");
  const [selPt, setSelPt] = useState<Pt | null>(null);
  const [zoneType, setZoneType] = useState("island");
  const [labelInput, setLabelInput] = useState<null | { at: Pt; x: number; y: number; text: string }>(null);
  const [readout, setReadout] = useState<string>("");
  const [scaleBar, setScaleBar] = useState<{ px: number; text: string } | null>(null);
  const [measure, setMeasure] = useState<{ pts: Pt[]; hover?: Pt; done: boolean }>({ pts: [], done: false });
  const [draft, setDraft] = useState<Pt[]>([]);     // new shape being drawn
  const [hover, setHover] = useState<Pt | null>(null);

  const mapPath = info?.path;
  const artInfo = useMemo(() => (mapPath ? vault.artFor(mapPath, cursor) : { errors: [] as string[] }), [vault, p.version, mapPath, cursor]);
  const doc: ArtDoc = useMemo(() => artInfo.doc ?? newArt(space), [artInfo, space]);
  const docRef = useRef(doc); docRef.current = doc;
  const artOn = tool.kind === "art";
  const extent = info?.bounds ?? vault.spaceBounds(space);

  // the pointer handlers are attached once: always read the current props (the vault object can be replaced)
  const saveArt = async (next: ArtDoc, label: string) => {
    const q = props.current, path = q.info?.path;
    if (!path) { q.onStatus("Map art belongs to a map note; open a map first", "error"); return false; }
    return q.run(label, artMutations(q.vault, path, q.cursor, next));
  };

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

  // ---- range layers: where each chosen distribution holds now, more abundant levels drawn stronger
  const rangeKey = (p.ranges ?? []).map((r) => r.path + r.color).join("|");
  useEffect(() => {
    const ls = layersRef.current;
    if (!ls || !handle) return;
    ls.ranges.clearLayers();
    const R = handle.renderer;
    for (const { path, color } of p.ranges ?? []) {
      if (!vault.get(path)) continue;
      const r = rangeOf(vault, path, space, cursor);
      r.levels.forEach((lv, k) => {
        const fade = Math.max(0.35, 1 - k * 0.3);
        L.polygon(lv.polys.map((pp) => pp.map((ring) => ring.map((q) => toLL(q[0], q[1])))), {
          renderer: R, interactive: false, color, weight: 1.5, opacity: 0.9 * fade, dashArray: k ? "4 4" : undefined, fillColor: color, fillOpacity: 0.32 * fade,
        }).addTo(ls.ranges);
      });
    }
  }, [rangeKey, handle, space, cursor, vault, p.version]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- art rendering
  const lastDoc = useRef<ArtDoc | null>(null);
  useEffect(() => {
    const ls = layersRef.current;
    if (!ls) return;
    const hasArt = !!artInfo.doc || artOn;
    const changed = lastDoc.current !== doc;
    lastDoc.current = doc;
    ls.art.setArt(hasArt ? doc : null, {
      extent, references: artOn, images: new Map(), selected: artOn ? selItem : null, imageSelected: artOn && tool.kind === "art" && tool.tool === "image" ? selImage : null,
      stamps: (s: string) => stampImage(vault, s, () => ls.art._redraw()),
      imgUrl: (src: string) => { const a = vault.resolveAsset(src); return a ? vault.assetUrl(a) : undefined; },
    }, changed);
  }, [doc, artInfo, artOn, selItem, selImage, tool, extent, handle, vault]);

  // ---- note shapes on the map
  const editing = tool.kind === "edit-shape" ? tool.path : null;
  const [editShape, setEditShape] = useState<Shape | null>(null);
  useEffect(() => {
    if (tool.kind !== "edit-shape") { setEditShape(null); return; }
    const n = vault.get(tool.path);
    const s = n ? vault.shapeAt(n, cursor) : undefined;
    setEditShape(s && s.space === space ? s.shape : null);
  }, [tool, vault, p.version, cursor, space]);
  useEffect(() => {
    const ls = layersRef.current;
    if (!ls || !handle) return;
    ls.features.clearLayers(); ls.labels.clearLayers();
    const interactive = tool.kind === "none";
    const zoom = handle.map.getZoom(), scale = 2 ** zoom;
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
      const op = (ok ? 1 : 0.3) * (p.layers.opacity[n.type] ?? 1);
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
      const measureText = s.shape.kind === "area" ? formatArea(shapeArea(s.shape), units) : formatLength(lineLength(s.shape.lines[0]), units);
      layer.bindTooltip(`${n.title} · ${measureText}`, { sticky: true, className: "wb-tip" });
      layer.on("click", () => props.current.onSelect(n.path));
      layer.addTo(ls.features);
      layer.bringToBack();
      // area labels, when the area is big enough on screen
      const lp = labelPoint(s.shape);
      if (lp && s.shape.kind === "area") {
        const [x0, y0, x1, y1] = bboxOf(s.shape);
        const w = (x1 - x0) * scale;
        if (w > n.title.length * 9 && (y1 - y0) * scale > 18) {
          L.marker(toLL(lp[0], lp[1]), { pane: "wbAreaLabels", interactive: false, icon: L.divIcon({ className: "wb-area-label" + (ok ? "" : " dim"), html: escapeHtml(n.title), iconSize: undefined as any }) }).addTo(ls.labels);
        }
      }
    }
  }, [vault, p.version, space, cursor, p.match, p.filterMode, p.layers, p.selected, handle, tool.kind, editing, zoomTick(handle)]);

  // ---- temporary drawings: measuring, a shape being drawn, vertex handles
  useEffect(() => {
    const ls = layersRef.current;
    if (!ls || !handle) return;
    ls.temp.clearLayers();
    const R = handle.renderer;
    const poly = (pts: Pt[], o: L.PolylineOptions) => L.polyline(pts.map((q) => toLL(q[0], q[1])), { renderer: R, interactive: false, ...o }).addTo(ls.temp);
    if (tool.kind === "measure" && measure.pts.length) {
      const pts = measure.done || !measure.hover ? measure.pts : [...measure.pts, measure.hover];
      // white on a dark halo: link lines are gold, so the ruler mustn't be
      poly(pts, { color: "#111", weight: 5, opacity: 0.7 });
      poly(pts, { color: "#fff", weight: 2.5, dashArray: "8 6" });
      for (const q of measure.pts) L.circleMarker(toLL(q[0], q[1]), { renderer: R, radius: 4, color: "#fff", fillColor: "#111", fillOpacity: 1, weight: 2, interactive: false }).addTo(ls.temp);
    }
    const hl = p.highlight ? vault.get(p.highlight) : undefined;
    const hs = hl ? vault.shapeAt(hl, cursor) : undefined;
    if (hs && hs.space === space) {
      if (hs.shape.kind === "area") L.polygon(hs.shape.polys.map((pp) => pp.map((r) => r.map((q) => toLL(q[0], q[1])))), { renderer: R, interactive: false, color: "#ffd166", weight: 2.5, fillColor: "#ffd166", fillOpacity: 0.12 }).addTo(ls.temp);
      else for (const l of hs.shape.lines) poly(l, { color: "#ffd166", weight: 4 });
    }
    if (p.pin && p.pin.space === space) {
      const ll = toLL(p.pin.at[0], p.pin.at[1]);
      L.circleMarker(ll, { renderer: R, radius: 9, color: "#111", weight: 4, opacity: 0.5, fill: false, interactive: false }).addTo(ls.temp);
      L.circleMarker(ll, { renderer: R, radius: 9, color: "#ffd166", weight: 2, fillColor: "#ffd166", fillOpacity: 0.25, interactive: false }).addTo(ls.temp);
      L.circleMarker(ll, { renderer: R, radius: 2.5, color: "#ffd166", fillColor: "#111", fillOpacity: 1, weight: 1.5, interactive: false }).addTo(ls.temp);
    }
    if (tool.kind === "draw" && draft.length) {
      const pts = hover ? [...draft, hover] : draft;
      if (tool.shape === "area" && pts.length >= 3) L.polygon(pts.map((q) => toLL(q[0], q[1])), { renderer: R, interactive: false, color: "#ffd166", weight: 2, fillOpacity: 0.12 }).addTo(ls.temp);
      else poly(pts, { color: "#ffd166", weight: 2 });
      for (const q of draft) L.circleMarker(toLL(q[0], q[1]), { renderer: R, radius: 4, color: "#ffd166", fillColor: "#1b1f24", fillOpacity: 1, weight: 2, interactive: false }).addTo(ls.temp);
    }
    if (tool.kind === "edit-shape" && editShape) {
      const rings = ringsOf(editShape);
      if (editShape.kind === "area") L.polygon(editShape.polys.map((pp) => pp.map((r) => r.map((q) => toLL(q[0], q[1])))), { renderer: R, interactive: false, color: "#ffd166", weight: 2, fillOpacity: 0.1 }).addTo(ls.temp);
      else for (const l of editShape.lines) poly(l, { color: "#ffd166", weight: 3 });
      for (const { pts, closed } of rings) {
        pts.forEach((q, k) => {
          L.circleMarker(toLL(q[0], q[1]), { renderer: R, radius: 5, color: "#1b1f24", fillColor: "#ffd166", fillOpacity: 1, weight: 1.5, interactive: false }).addTo(ls.temp);
          const nx = pts[(k + 1) % pts.length];
          if (k < pts.length - 1 || closed) L.circleMarker(toLL((q[0] + nx[0]) / 2, (q[1] + nx[1]) / 2), { renderer: R, radius: 3, color: "#ffd166", fillColor: "#1b1f24", fillOpacity: 0.8, weight: 1, interactive: false }).addTo(ls.temp);
        });
      }
    }
  }, [tool, measure, draft, hover, editShape, handle, p.pin, p.highlight, space, cursor, vault, p.version]);

  // ---- scale bar and pointer readout
  useEffect(() => {
    if (!handle || !(handle.map as any)._mapPane) return;   // not a map being replaced
    const { map } = handle;
    const upd = () => {
      const scale = 2 ** map.getZoom();
      const len = niceLength(110 / scale);
      setScaleBar(len > 0 ? { px: len * scale, text: formatLength(len, units) } : null);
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

  // ---- pointer handling for tools (capture phase: Leaflet doesn't see what a tool takes)
  const stroke = useRef<null | { tool: ArtTool; pts: Pt[]; startPx: L.Point }>(null);
  const drag = useRef<null | { kind: "item" | "image" | "image-scale" | "vertex"; start: Pt; orig: any; ring?: number; index?: number; moved: boolean }>(null);
  const spaceDown = useRef(false);
  useEffect(() => {
    if (!handle || !(handle.map as any)._mapPane) return;   // not a map being replaced
    const { map, container } = handle;
    const at = (e: MouseEvent): { pt: Pt; px: L.Point } => {
      const r = container.getBoundingClientRect();
      const px = L.point(e.clientX - r.left, e.clientY - r.top);
      return { pt: fromLL(map.containerPointToLatLng(px)), px };
    };
    const scale = () => 2 ** map.getZoom();
    const pxOf = (q: Pt) => map.latLngToContainerPoint(toLL(q[0], q[1]));
    const take = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
    const active = () => props.current.tool.kind !== "none" && !spaceDown.current;

    const down = (e: PointerEvent) => {
      const t = props.current.tool;
      if (!active() || e.button !== 0 || (e.target as HTMLElement).closest(".map-editor-ui, .leaflet-control")) return;
      const { pt, px } = at(e);
      if (t.kind === "inspect") { inspectDown.current = px; return; }   // a click inspects; a drag still pans
      if (t.kind === "measure") {
        take(e);
        setMeasure((m) => (m.done ? { pts: [pt], done: false } : { ...m, pts: [...m.pts, pt] }));
        return;
      }
      if (t.kind === "draw") { take(e); setDraft((d) => [...d, pt]); return; }
      if (t.kind === "edit-shape") {
        const s = editShapeRef.current;
        if (!s) return;
        const hit = hitVertex(s, px, pxOf);
        if (!hit) return;   // empty space: let the map pan
        take(e);
        container.setPointerCapture(e.pointerId);
        if (e.altKey && hit.kind === "vertex") { // delete a vertex
          const next = withoutVertex(s, hit.ring, hit.index);
          if (next) void saveShape(next, "Delete a point");
          return;
        }
        let shape = s;
        let index = hit.index;
        if (hit.kind === "mid") { shape = withVertex(s, hit.ring, hit.index + 1, pt); index = hit.index + 1; setEditShape(shape); }
        drag.current = { kind: "vertex", start: pt, orig: shape, ring: hit.ring, index, moved: hit.kind === "mid" };
        return;
      }
      if (t.kind !== "art") return;
      const d = docRef.current;
      if (t.tool === "select") {
        const hit = hitItem(d, pt, 6 / scale(), true);
        setSelItem(hit);
        setSelPt(pt);
        if (!hit) return;
        take(e);
        const it = d.layers.find((l) => l.id === hit.layerId)!.items[hit.index];
        if (it.kind === "stamp" || it.kind === "label") { container.setPointerCapture(e.pointerId); drag.current = { kind: "item", start: pt, orig: hit, moved: false }; }
        return;
      }
      if (t.tool === "image") {
        const sel = d.images.find((im) => im.id === selImageRef.current);
        const c = calibRef.current;
        if (c && sel) {
          take(e);
          const pts = [...c.pts, pt];
          if (c.mode === "match" && pts.length === 4) {
            const b = calibrate(sel.bounds, pts[0], pts[2], pts[1], pts[3]);
            setCalib(null);
            if (b) void saveArt({ ...d, images: d.images.map((im) => (im.id === sel.id ? { ...im, bounds: b } : im)) }, "Calibrate image");
          } else setCalib({ ...c, pts });
          return;
        }
        if (sel) {
          const corner = pxOf([sel.bounds[1][0], sel.bounds[1][1]]);
          if (corner.distanceTo(px) <= 9) { take(e); container.setPointerCapture(e.pointerId); drag.current = { kind: "image-scale", start: pt, orig: sel, moved: false }; return; }
        }
        const under = [...d.images].reverse().find((im) => !im.hidden && pt[0] >= im.bounds[0][0] && pt[0] <= im.bounds[1][0] && pt[1] >= im.bounds[0][1] && pt[1] <= im.bounds[1][1]);
        setSelImage(under?.id ?? null);
        if (!under) return;
        take(e);
        container.setPointerCapture(e.pointerId);
        drag.current = { kind: "image", start: pt, orig: under, moved: false };
        return;
      }
      if (t.tool === "label") {
        take(e);
        setLabelInput({ at: pt, x: px.x, y: px.y, text: "" });
        return;
      }
      if (BRUSH_TOOLS.has(t.tool)) {
        take(e);
        container.setPointerCapture(e.pointerId);
        stroke.current = { tool: t.tool, pts: [pt], startPx: px };
        drawStrokePreview();
      }
    };
    const move = (e: PointerEvent) => {
      const t = props.current.tool;
      if (t.kind === "none") return;
      const { pt, px } = at(e);
      moveRing(px);
      if (t.kind === "measure") { setMeasure((m) => (m.done ? m : { ...m, hover: pt })); return; }
      if (t.kind === "draw") { setHover(pt); return; }
      const dr = drag.current;
      if (dr) {
        dr.moved = true;
        const dx = pt[0] - dr.start[0], dy = pt[1] - dr.start[1];
        if (dr.kind === "vertex") {
          const s = moveVertex(dr.orig, dr.ring!, dr.index!, pt);
          setEditShape(s);
        } else if (dr.kind === "item") {
          const d = docRef.current, h = dr.orig as { layerId: string; index: number };
          const it = d.layers.find((l) => l.id === h.layerId)!.items[h.index];
          if (it.kind === "stamp" || it.kind === "label") {
            const moved = { ...it, at: [it.at[0] + dx, it.at[1] + dy] as Pt };
            layersRef.current?.art.setPreview((g: CanvasRenderingContext2D, v: View) => { g.strokeStyle = "#ffd166"; g.setLineDash([3, 3]); g.strokeRect((moved.at[0] - v.ox) * v.scale - 8, (moved.at[1] - v.oy) * v.scale - 8, 16, 16); g.setLineDash([]); });
            dr.orig = { ...h, moved };
          }
        } else if (dr.kind === "image" || dr.kind === "image-scale") {
          const im = dr.orig as ArtImage & { next?: ArtImage["bounds"] };
          const b = im.bounds;
          let nb: ArtImage["bounds"];
          if (dr.kind === "image") nb = [[b[0][0] + dx, b[0][1] + dy], [b[1][0] + dx, b[1][1] + dy]];
          else {
            const k = Math.max(0.05, dist(b[0], pt) / dist(b[0], b[1]));
            nb = [b[0], [b[0][0] + (b[1][0] - b[0][0]) * k, b[0][1] + (b[1][1] - b[0][1]) * k]];
          }
          im.next = nb;
          layersRef.current?.art.setPreview((g: CanvasRenderingContext2D, v: View) => {
            g.strokeStyle = "#ffd166"; g.lineWidth = 2; g.setLineDash([6, 4]);
            g.strokeRect((nb[0][0] - v.ox) * v.scale, (nb[0][1] - v.oy) * v.scale, (nb[1][0] - nb[0][0]) * v.scale, (nb[1][1] - nb[0][1]) * v.scale);
            g.setLineDash([]);
          });
        }
        return;
      }
      const st = stroke.current;
      if (st) {
        const last = pxOf(st.pts.at(-1)!);
        if (last.distanceTo(px) >= 2) { st.pts.push(pt); drawStrokePreview(); }
      }
    };
    const up = async (e: PointerEvent) => {
      const t = props.current.tool;
      if (container.hasPointerCapture?.(e.pointerId)) container.releasePointerCapture(e.pointerId);
      const dr = drag.current;
      drag.current = null;
      layersRef.current?.art.setPreview(null);
      if (dr) {
        if (!dr.moved) return;
        if (dr.kind === "vertex") { const s = editShapeRef.current; if (s) await saveShape(s, "Move a point"); return; }
        const d = docRef.current;
        if (dr.kind === "item" && dr.orig.moved) { await saveArt(replaceItem(d, dr.orig.layerId, dr.orig.index, dr.orig.moved), "Move a symbol"); return; }
        if ((dr.kind === "image" || dr.kind === "image-scale") && dr.orig.next) {
          await saveArt({ ...d, images: d.images.map((im) => (im.id === dr.orig.id ? { ...im, bounds: dr.orig.next } : im)) }, dr.kind === "image" ? "Move image" : "Scale image");
        }
        return;
      }
      const st = stroke.current;
      stroke.current = null;
      if (!st || t.kind !== "art") return;
      const sc = scale(), d = docRef.current;
      const r = (o.current.brush / 2) / sc;
      const pts = simplify(st.pts, 1.5 / sc);
      const tapped = pts.length === 1 || lineLength(pts) * sc < 3;
      let next: ArtDoc | null = null, label = "";
      switch (st.tool) {
        case "land": case "water": case "terrain": {
          let area = strokeArea(pts, r);
          if (st.tool === "land" && o.current.rough > 0) area = roughen(area, r * 0.22 * o.current.rough, Math.max(r * 0.3, 2 / sc));
          next = st.tool === "terrain" ? paintArea(d, "terrain", area, "add", o.current.terrain) : paintArea(d, "land", area, st.tool === "land" ? "add" : "erase");
          label = st.tool === "land" ? "Paint land" : st.tool === "water" ? "Paint water" : `Paint ${o.current.terrain}`;
          break;
        }
        case "erase": {
          const area = strokeArea(pts, r);
          next = d;
          for (const l of d.layers) if (l.kind !== "land") next = eraseAt(next, area, pts, r, l.id);
          label = "Erase";
          break;
        }
        case "river": if (!tapped) { next = addItem(d, "rivers", { kind: "river", line: pts, width: [Math.max(0.3, 1 / sc), o.current.riverPx / sc] }); label = "Draw a river"; } break;
        case "road": if (!tapped) { next = addItem(d, "roads", { kind: "road", line: pts, style: o.current.roadStyle }); label = `Draw a ${o.current.roadStyle}`; } break;
        case "stamp": {
          const size = o.current.symbolPx / sc;
          const items = tapped ? [{ kind: "stamp" as const, at: pts[0], symbol: o.current.symbol, size }] : scatter(pts, size * 1.05, o.current.symbol, size);
          next = items.reduce((acc, it) => addItem(acc, "stamps", it), d);
          label = tapped ? `Place a ${o.current.symbol}` : `Scatter ${items.length} symbols`;
          break;
        }
      }
      layersRef.current?.art.setPreview(null);
      if (next && next !== d) await saveArt(next, label);
    };
    const dbl = (e: MouseEvent) => {
      const t = props.current.tool;
      if (!active()) return;
      if (t.kind === "measure") { take(e); setMeasure((m) => ({ ...m, done: true, hover: undefined, pts: dedupe(m.pts, 3 / scale()) })); }
      else if (t.kind === "draw") { take(e); void finishDraw(); }
      else if (t.kind !== "none") take(e);
    };
    const click = (e: MouseEvent) => {
      if (!active() || props.current.tool.kind === "edit-shape" || (e.target as HTMLElement).closest(".map-editor-ui, .leaflet-control")) return;
      take(e);
      if (props.current.tool.kind !== "inspect") return;
      const { pt, px } = at(e);
      const d0 = inspectDown.current;
      inspectDown.current = null;
      if (d0 && d0.distanceTo(px) > 5) return;   // that was a pan
      // a marker under the pointer: inspect its place, and say which note it is
      const q = props.current;
      let best: { path: string; at: Pt; d: number } | null = null;
      for (const { n, place } of q.vault.placedAt(q.space, q.cursor)) {
        if (q.layers.hidden.has(n.type)) continue;
        const d = pxOf([place.x, place.y]).distanceTo(px);
        if (d <= 9 && (!best || d < best.d)) best = { path: n.path, at: [place.x, place.y], d };
      }
      q.onInspect?.(best ? { at: best.at, note: best.path } : { at: pt });
    };
    const md = (e: MouseEvent) => { if (active() && e.button === 0 && (stroke.current || drag.current || ["measure", "draw"].includes(props.current.tool.kind) || (props.current.tool.kind === "art" && BRUSH_TOOLS.has((props.current.tool as any).tool)))) take(e); };
    const ctx = (e: MouseEvent) => { if (props.current.tool.kind !== "none") e.preventDefault(); };
    const key = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement | null;
      if (tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.tagName === "SELECT" || tg.isContentEditable)) return;
      if (e.code === "Space") { spaceDown.current = e.type === "keydown"; container.classList.toggle("wb-pan", spaceDown.current); if (e.type === "keydown") e.preventDefault(); return; }
      if (e.type !== "keydown") return;
      const t = props.current.tool;
      if ((e.key === "m" || e.key === "M") && !props.current.inspectOnly) { if (!e.ctrlKey && !e.metaKey) { props.current.setTool(t.kind === "measure" ? { kind: "none" } : { kind: "measure" }); setMeasure({ pts: [], done: false }); } return; }
      if ((e.key === "i" || e.key === "I") && !e.ctrlKey && !e.metaKey && !e.altKey && props.current.onInspect) { props.current.setTool(t.kind === "inspect" ? { kind: "none" } : { kind: "inspect" }); return; }
      if (e.key === "Escape") {
        if (t.kind === "inspect" && props.current.pin) { props.current.onInspect?.(null); return; }
        if (t.kind === "measure" && measureRef.current.pts.length) { setMeasure({ pts: [], done: false }); return; }
        if (t.kind === "draw" && draftRef.current.length) { setDraft([]); return; }
        if (calibRef.current) { setCalib(null); return; }
        if (t.kind !== "none" && t.kind !== "art") { props.current.setTool({ kind: "none" }); return; }
        if (t.kind === "art") setSelItem(null);
        return;
      }
      if (e.key === "Enter" && t.kind === "draw") { e.preventDefault(); void finishDraw(); return; }
      if (e.key === "Enter" && t.kind === "measure") { setMeasure((m) => ({ ...m, done: true, hover: undefined })); return; }
      if (e.key === "Backspace" && t.kind === "draw") { e.preventDefault(); setDraft((d) => d.slice(0, -1)); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && t.kind === "art" && selItemRef.current) {
        e.preventDefault();
        const h = selItemRef.current;
        setSelItem(null);
        void saveArt(removeItem(docRef.current, h.layerId, h.index), "Delete art");
      }
    };
    container.addEventListener("pointerdown", down, true);
    container.addEventListener("mousedown", md, true);
    container.addEventListener("pointermove", move);
    container.addEventListener("pointerup", up);
    container.addEventListener("dblclick", dbl, true);
    container.addEventListener("click", click, true);
    container.addEventListener("contextmenu", ctx, true);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      container.removeEventListener("pointerdown", down, true);
      container.removeEventListener("mousedown", md, true);
      container.removeEventListener("pointermove", move);
      container.removeEventListener("pointerup", up);
      container.removeEventListener("dblclick", dbl, true);
      container.removeEventListener("click", click, true);
      container.removeEventListener("contextmenu", ctx, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
    };
  }, [handle]);

  // refs the pointer handlers read (they're attached once)
  const o = useRef({ brush, rough, terrain, symbol, symbolPx, roadStyle, riverPx });
  o.current = { brush, rough, terrain, symbol, symbolPx, roadStyle, riverPx };
  const editShapeRef = useRef(editShape); editShapeRef.current = editShape;
  const selImageRef = useRef(selImage); selImageRef.current = selImage;
  const selItemRef = useRef(selItem); selItemRef.current = selItem;
  const calibRef = useRef(calib); calibRef.current = calib;
  const measureRef = useRef(measure); measureRef.current = measure;
  const draftRef = useRef(draft); draftRef.current = draft;
  const inspectDown = useRef<L.Point | null>(null);

  // brush ring that follows the pointer
  const ring = useRef<HTMLDivElement>(null);
  const moveRing = (px: L.Point) => {
    const el = ring.current;
    if (!el) return;
    el.style.transform = `translate(${px.x}px, ${px.y}px)`;
  };
  const brushTool = tool.kind === "art" && ["land", "water", "terrain", "erase"].includes(tool.tool);

  const drawStrokePreview = () => {
    const st = stroke.current, ls = layersRef.current;
    if (!st || !ls) return;
    const tl = st.tool;
    ls.art.setPreview((g: CanvasRenderingContext2D, v: View) => {
      g.save();
      g.beginPath();
      st.pts.forEach((q, k) => (k ? g.lineTo((q[0] - v.ox) * v.scale, (q[1] - v.oy) * v.scale) : g.moveTo((q[0] - v.ox) * v.scale, (q[1] - v.oy) * v.scale)));
      g.lineCap = "round"; g.lineJoin = "round";
      if (["land", "water", "terrain", "erase"].includes(tl)) {
        g.lineWidth = o.current.brush;
        g.strokeStyle = tl === "land" ? "rgba(201,185,143,0.7)" : tl === "water" ? "rgba(36,72,107,0.7)" : tl === "erase" ? "rgba(229,72,77,0.35)" : "rgba(79,122,58,0.6)";
        if (st.pts.length === 1) { g.lineTo((st.pts[0][0] - v.ox) * v.scale + 0.1, (st.pts[0][1] - v.oy) * v.scale); }
      } else { g.lineWidth = tl === "river" ? o.current.riverPx : 2; g.strokeStyle = tl === "river" ? "#3b6e99" : tl === "stamp" ? "rgba(255,209,102,0.6)" : "#6b4f2a"; }
      g.stroke();
      g.restore();
    });
  };

  // ---- shape saving
  const saveShape = async (shape: Shape, label: string) => {
    const q = props.current, t = q.tool;
    const path = t.kind === "edit-shape" || t.kind === "draw" ? t.path : null;
    const n = path ? q.vault.get(path) : undefined;
    if (!n) return false;
    return q.run(`${label} of ${n.title}`, shapeMutations(q.vault, n, q.cursor, shape, q.space));
  };
  const finishDraw = async () => {
    const t = props.current.tool;
    if (t.kind !== "draw") return;
    const pts = dedupe(draftRef.current, 3 / 2 ** (handle?.map.getZoom() ?? 0));
    const need = t.shape === "area" ? 3 : 2;
    if (pts.length < need) { props.current.onStatus(`An ${t.shape} needs at least ${need} points`, "error"); return; }
    const shape: Shape = t.shape === "area" ? { kind: "area", polys: [[pts]] } : { kind: "line", lines: [pts] };
    setDraft([]); setHover(null);
    if (await saveShape(shape, t.shape === "area" ? "Draw the area" : "Draw the line")) props.current.setTool({ kind: "edit-shape", path: t.path });
  };

  // ---- label input
  const commitLabel = async () => {
    const li = labelInput;
    setLabelInput(null);
    if (!li || !li.text.trim() || !handle) return;
    const sc = 2 ** handle.map.getZoom();
    await saveArt(addItem(doc, "labels", { kind: "label", at: li.at, text: li.text.trim(), size: labelPx / sc }), "Add a label");
  };

  // ---- images
  const imageAssets = useMemo(() => [...new Set(vault.assets.values())].filter((a) => IMAGE_EXT.test(a) && !a.startsWith("_worldbuilder/assets/icons/")).sort(), [vault, p.version]);
  const addImage = (path: string) => {
    if (!handle || !(handle.map as any)._mapPane) return;   // not a map being replaced
    const url = vault.assetUrl(path);
    const img = new Image();
    img.onload = () => {
      const bnd = handle.map.getBounds();
      const [x0, y1] = fromLL(bnd.getSouthWest()), [x1, y0] = fromLL(bnd.getNorthEast());
      const id = "img" + (Math.max(0, ...doc.images.map((i) => Number(i.id.replace(/\D/g, "")) || 0)) + 1);
      const name = path.split("/").pop()!;
      const next: ArtDoc = { ...doc, images: [...doc.images, { id, src: `[[${name}]]`, bounds: fitImage([[x0, y0], [x1, y1]], img.naturalWidth, img.naturalHeight), opacity: 0.6, role: "reference" }] };
      setSelImage(id);
      void saveArt(next, `Add image ${name}`);
    };
    img.onerror = () => p.onStatus(`Couldn't load ${path}`, "error");
    img.src = url;
  };
  const setImage = (id: string, patch: Partial<ArtImage>, label: string) => void saveArt({ ...doc, images: doc.images.map((im) => (im.id === id ? { ...im, ...patch } : im)) }, label);
  const selImg = doc.images.find((i) => i.id === selImage);
  const applyCalibDistance = () => {
    const c = calib, im = selImg;
    const dval = Number(calibDist);
    if (!c || !im || c.pts.length < 2 || !(dval > 0)) return;
    const b = calibrateDistance(im.bounds, c.pts[0], c.pts[1], dval);
    setCalib(null); setCalibDist("");
    if (b) setImage(im.id, { bounds: b }, "Calibrate image");
  };

  // ---- selected art item
  const selected = selItem ? doc.layers.find((l) => l.id === selItem.layerId)?.items[selItem.index] : undefined;
  const promote = async () => {
    if (!selected || (selected.kind !== "river" && selected.kind !== "road") || !mapPath || !selItem) return;
    const next = removeItem(doc, selItem.layerId, selItem.index);
    const ms = promoteMutations(vault, mapPath, cursor, next, promoteName, selected.kind === "river" ? "river" : "route", selected.line, space);
    if (typeof ms === "string") { p.onStatus(ms, "error"); return; }
    if (await p.run(`Make ${promoteName.trim()} a note`, ms)) { setSelItem(null); setPromoteName(""); p.onStatus(`Created Places/${promoteName.trim()}.md`); }
  };

  const setArtTool = (t: ArtTool) => { setCalib(null); props.current.setTool({ kind: "art", tool: t }); };
  const toolHint =
    tool.kind === "measure" ? "Click to measure · double-click or Enter to finish · Esc clears · M to stop"
    : tool.kind === "inspect" ? "Click a point to see what is there · drag to pan · Esc clears the pin · I to stop"
    : tool.kind === "draw" ? `Click to add points · double-click or Enter to finish the ${tool.shape} · Backspace removes the last · Esc cancels`
    : tool.kind === "edit-shape" ? "Drag a point to move it · drag a small dot to add one · Alt+click deletes a point · Esc when done"
    : tool.kind === "art" ? (calib ? (calib.mode === "match" ? ["Click a point on the image", "…now click where it really is", "Click a second point on the image", "…and where it really is"][calib.pts.length] : calib.pts.length < 2 ? `Click ${calib.pts.length ? "the second" : "the first"} of two points on the image` : "Enter the distance between them")
      : "Hold Space and drag to pan · Delete removes the selected item · Ctrl+Z undoes")
    : "";

  const measureText = (() => {
    if (tool.kind !== "measure" || !measure.pts.length) return null;
    const pts = measure.done || !measure.hover ? measure.pts : [...measure.pts, measure.hover];
    const total = lineLength(pts);
    const last = pts.length > 1 ? dist(pts.at(-2)!, pts.at(-1)!) : 0;
    return `${formatLength(total, units)}${pts.length > 2 ? ` · last leg ${formatLength(last, units)}` : ""}`;
  })();

  const inspectButton = p.onInspect && (
    <button className={tool.kind === "inspect" ? "on" : ""} title="Inspect: what is at a point (terrain, biome, who rules it, what happened there) (I)" aria-pressed={tool.kind === "inspect"}
      data-testid="tool-inspect" onClick={() => p.setTool(tool.kind === "inspect" ? { kind: "none" } : { kind: "inspect" })}>🔍 Inspect</button>
  );
  // the battle view shows the map's art and shapes, without the tools
  if (p.viewOnly && !p.inspectOnly) return null;
  if (p.inspectOnly) return (
    <>
      <div className="map-editor-ui map-tools" role="toolbar" aria-label="Map tools">{inspectButton}</div>
      {toolHint && <div className="map-editor-ui tool-hint">{toolHint}</div>}
      <div className="map-editor-ui map-readout">
        {scaleBar && <div className="scale-bar" title="Scale"><div style={{ width: scaleBar.px }} /><span>{scaleBar.text}</span></div>}
        {readout && <span className="coords" data-testid="map-coords">{readout}</span>}
      </div>
    </>
  );
  const selPoly = selected?.kind === "area" ? (selPt ? selected.polys.filter((pp) => inPoly(selPt, pp)) : []) : [];
  const makeZone = async () => {
    if (!selPoly.length || !promoteName.trim()) return;
    const ms = zoneFromArtMutations(vault, promoteName, zoneType, selPoly, space);
    if (typeof ms === "string") { p.onStatus(ms, "error"); return; }
    if (await p.run(`Make ${promoteName.trim()} ${/^[aeiou]/i.test(zoneType) ? "an" : "a"} ${zoneType} from the art`, ms)) { p.onStatus(`Created Places/${promoteName.trim()}.md with a copy of the outline. The art is unchanged.`); setPromoteName(""); }
  };
  return (
    <>
      <div className="map-editor-ui map-tools" role="toolbar" aria-label="Map tools">
        {inspectButton}
        <button className={tool.kind === "measure" ? "on" : ""} title="Measure distances (M)" aria-pressed={tool.kind === "measure"}
          onClick={() => { setMeasure({ pts: [], done: false }); p.setTool(tool.kind === "measure" ? { kind: "none" } : { kind: "measure" }); }}>📏 Measure</button>
        <button className={artOn ? "on" : ""} aria-pressed={artOn} title={mapPath ? "Draw coastlines, terrain, rivers, roads, symbols and labels; place and calibrate images" : "Map art needs a map note"}
          disabled={!mapPath} onClick={() => p.setTool(artOn ? { kind: "none" } : { kind: "art", tool: "land" })}>✎ Map art</button>
        <button onClick={p.onChecks} title="Region borders and history contradictions" className={p.checks ? "warn" : ""}>Checks{p.checks ? ` (${p.checks})` : ""}</button>
      </div>

      {artOn && tool.kind === "art" && (
        <div className="map-editor-ui art-panel" aria-label="Map art">
          <div className="art-head"><b>Map art</b>{artInfo.path ? <span className="muted">{artInfo.path}</span> : <span className="muted">new: saved with the first stroke</span>}
            <button className="icon" title="Close" onClick={() => p.setTool({ kind: "none" })}>×</button></div>
          {artInfo.errors.map((e) => <div key={e} className="hint">{e}</div>)}
          <div className="art-tools">
            {TOOLS.map(([t, icon, title]) => (
              <button key={t} className={tool.tool === t ? "on" : ""} title={title} aria-label={title} aria-pressed={tool.tool === t} onClick={() => setArtTool(t)}>{icon}</button>
            ))}
          </div>
          <div className="art-opts">
            {["land", "water", "terrain", "erase"].includes(tool.tool) && <label>Brush <input type="range" min={4} max={160} value={brush} onChange={(e) => setBrush(Number(e.target.value))} /> <span className="muted">{brush}px</span></label>}
            {tool.tool === "land" && <label title="How ragged new coastlines are">Rough <input type="range" min={0} max={1} step={0.05} value={rough} onChange={(e) => setRough(Number(e.target.value))} /></label>}
            {tool.tool === "terrain" && <label>Terrain <select value={terrain} onChange={(e) => setTerrain(e.target.value)}>{TERRAINS.map((t) => <option key={t}>{t}</option>)}</select></label>}
            {tool.tool === "stamp" && <>
              <label>Symbol <select value={symbol} onChange={(e) => setSymbol(e.target.value)}>{STAMPS.map((t) => <option key={t}>{t}</option>)}</select></label>
              <label>Size <input type="range" min={8} max={80} value={symbolPx} onChange={(e) => setSymbolPx(Number(e.target.value))} /></label>
              <div className="muted">Click to place one; drag to scatter.</div>
            </>}
            {tool.tool === "river" && <label title="Width at the mouth (it starts thin)">Width <input type="range" min={1} max={20} value={riverPx} onChange={(e) => setRiverPx(Number(e.target.value))} /></label>}
            {tool.tool === "road" && <label>Style <select value={roadStyle} onChange={(e) => setRoadStyle(e.target.value as RoadStyle)}><option value="road">Road</option><option value="trail">Trail</option><option value="sea-lane">Sea lane</option></select></label>}
            {tool.tool === "label" && <label>Size <input type="range" min={10} max={60} value={labelPx} onChange={(e) => setLabelPx(Number(e.target.value))} /></label>}
            {["river", "road", "stamp", "label", "land", "water", "terrain"].includes(tool.tool) && <div className="muted">Sizes are as they look now; they scale with the map.</div>}
          </div>
          {tool.tool === "select" && selected && (
            <div className="art-sel">
              <div><b>{selected.kind === "stamp" ? `Symbol: ${selected.symbol}` : selected.kind === "label" ? `Label: ${selected.text}` : selected.kind === "river" ? "River" : selected.kind === "road" ? `Road (${selected.style})` : "Area"}</b></div>
              <button className="danger" onClick={() => { const h = selItem!; setSelItem(null); void saveArt(removeItem(doc, h.layerId, h.index), "Delete art"); }}>Delete</button>
              {selected.kind === "area" && selPoly.length > 0 && (
                <div className="art-zone" data-testid="zone-from-art">
                  <div className="muted">Make a zone note with a copy of this outline (the inspector never reads art):</div>
                  <div className="art-row">
                    <select value={zoneType} aria-label="Zone type" onChange={(e) => setZoneType(e.target.value)}>
                      {["island", "landmass", "biome", "water-body", "geology", "climate-zone", "zone"].filter((t) => vault.schemas.has(t) || t === "zone").map((t) => <option key={t} value={t}>{vault.schemas.resolve(t)?.name ?? t}</option>)}
                    </select>
                    <input value={promoteName} placeholder="Name" aria-label="Name for the new zone" onChange={(e) => setPromoteName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void makeZone()} />
                    <button onClick={() => void makeZone()} disabled={!promoteName.trim()}>Make zone</button>
                  </div>
                </div>
              )}
              {(selected.kind === "river" || selected.kind === "road") && (
                <div className="art-row"><input value={promoteName} placeholder={selected.kind === "river" ? "River name" : "Route name"} aria-label="Name for the new note" onChange={(e) => setPromoteName(e.target.value)} />
                  <button onClick={() => void promote()} disabled={!promoteName.trim()} title="Make it a note with its own shape, so it can have lore and links">Make note</button></div>
              )}
            </div>
          )}
          {tool.tool === "image" && (
            <div className="art-images">
              <select value="" aria-label="Add an image" onChange={(e) => e.target.value && addImage(e.target.value)}>
                <option value="">Add an image from the vault…</option>
                {imageAssets.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              {doc.images.map((im) => (
                <div key={im.id} className={"art-image" + (im.id === selImage ? " on" : "")} onClick={() => setSelImage(im.id)}>
                  <span title={im.src}>{im.src.replace(/^\[\[|\]\]$/g, "")}</span>
                  <select value={im.role} onChange={(e) => setImage(im.id, { role: e.target.value as ArtImage["role"] }, "Change image role")} title="Background: always shown. Reference: only while editing, never exported or shown to players.">
                    <option value="reference">Reference</option><option value="background">Background</option>
                  </select>
                  <input type="range" min={0.05} max={1} step={0.05} value={im.opacity} aria-label="Opacity" onChange={(e) => setImage(im.id, { opacity: Number(e.target.value) }, "Image opacity")} />
                  <button className="icon" title={im.hidden ? "Show" : "Hide"} onClick={() => setImage(im.id, { hidden: !im.hidden || undefined }, im.hidden ? "Show image" : "Hide image")}>{im.hidden ? "◌" : "●"}</button>
                  <button className="icon" title="Remove" onClick={() => void saveArt({ ...doc, images: doc.images.filter((x) => x.id !== im.id) }, "Remove image")}>×</button>
                </div>
              ))}
              {selImg && (
                <div className="art-row">
                  <span className="muted">Calibrate:</span>
                  <button className={calib?.mode === "distance" ? "on" : ""} onClick={() => setCalib({ mode: "distance", pts: [] })} title="Click two points on the image and enter the distance between them">By distance</button>
                  <button className={calib?.mode === "match" ? "on" : ""} onClick={() => setCalib({ mode: "match", pts: [] })} title="Click two points on the image, each followed by where it really is (a place on the map)">Match points</button>
                </div>
              )}
              {calib?.mode === "distance" && calib.pts.length >= 2 && (
                <div className="art-row"><input className="num" autoFocus value={calibDist} placeholder="300" aria-label="Distance between the points" onChange={(e) => setCalibDist(e.target.value)} onKeyDown={(e) => e.key === "Enter" && applyCalibDistance()} /> {units}
                  <button className="primary" onClick={applyCalibDistance} disabled={!(Number(calibDist) > 0)}>Apply</button></div>
              )}
              {selImg && !calib && <div className="muted">Drag the image to move it; drag its corner to scale.</div>}
            </div>
          )}
          <details className="art-layers">
            <summary>Layers and style</summary>
            {doc.layers.map((l, k) => (
              <div key={l.id} className="art-layer">
                <input type="checkbox" checked={l.visible} title="Visible" onChange={(e) => void saveArt(updateLayer(doc, l.id, { visible: e.target.checked }), `${e.target.checked ? "Show" : "Hide"} ${l.name}`)} />
                <span>{l.name} <span className="muted">{l.items.length}</span></span>
                <button className="icon" title={l.locked ? "Unlock" : "Lock"} onClick={() => void saveArt(updateLayer(doc, l.id, { locked: !l.locked }), `${l.locked ? "Unlock" : "Lock"} ${l.name}`)}>{l.locked ? "🔒" : "🔓"}</button>
                <button className={"icon gm-toggle" + (l.gm ? " on" : "")} title={l.gm ? "GM-only: players never see this layer. Click to show it to players" : "Shown to players. Click to make it GM-only"}
                  aria-pressed={!!l.gm} onClick={() => void saveArt(updateLayer(doc, l.id, { gm: !l.gm }), `${l.gm ? "Show" : "Hide"} ${l.name} ${l.gm ? "to" : "from"} players`)}>GM</button>
                <input type="range" min={0.1} max={1} step={0.05} value={l.opacity} title="Opacity" onChange={(e) => void saveArt(updateLayer(doc, l.id, { opacity: Number(e.target.value) }), `${l.name} opacity`)} />
                <button className="icon" disabled={k === 0} title="Lower" onClick={() => void saveArt(moveLayer(doc, l.id, -1), `Move ${l.name} down`)}>↓</button>
                <button className="icon" disabled={k === doc.layers.length - 1} title="Raise" onClick={() => void saveArt(moveLayer(doc, l.id, 1), `Move ${l.name} up`)}>↑</button>
              </div>
            ))}
            <div className="art-row">
              <label title="Land">Land <input type="color" value={doc.style.land} onChange={(e) => void saveArt({ ...doc, style: { ...doc.style, land: e.target.value } }, "Land colour")} /></label>
              <label title="Water">Water <input type="color" value={doc.style.water} onChange={(e) => void saveArt({ ...doc, style: { ...doc.style, water: e.target.value } }, "Water colour")} /></label>
              <label title="Coast line">Coast <input type="color" value={doc.style.coast} onChange={(e) => void saveArt({ ...doc, style: { ...doc.style, coast: e.target.value } }, "Coast colour")} /></label>
              <label><input type="checkbox" checked={doc.style.shoreline} onChange={(e) => void saveArt({ ...doc, style: { ...doc.style, shoreline: e.target.checked } }, "Shoreline")} /> Waves</label>
            </div>
          </details>
        </div>
      )}

      {brushTool && <div ref={ring} className="map-editor-ui brush-ring" style={{ width: brush, height: brush, marginLeft: -brush / 2, marginTop: -brush / 2 }} />}
      {labelInput && (
        <input className="map-editor-ui label-input" autoFocus value={labelInput.text} placeholder="Label text, Enter" style={{ left: labelInput.x, top: labelInput.y }}
          onChange={(e) => setLabelInput({ ...labelInput, text: e.target.value })} onBlur={() => void commitLabel()}
          onKeyDown={(e) => { if (e.key === "Enter") void commitLabel(); if (e.key === "Escape") setLabelInput(null); }} />
      )}
      {(toolHint || measureText) && <div className="map-editor-ui tool-hint">{measureText && <b>{measureText}</b>}{measureText && toolHint ? " · " : ""}{toolHint}</div>}
      <div className="map-editor-ui map-readout">
        {scaleBar && <div className="scale-bar" title="Scale"><div style={{ width: scaleBar.px }} /><span>{scaleBar.text}</span></div>}
        {readout && <span className="coords" data-testid="map-coords">{readout}</span>}
      </div>
    </>
  );
}

// ---------- helpers ----------

function zoomTick(h: MapHandle | null): number {
  // area labels depend on the zoom; a state hook would be cleaner, but the map's zoom is cheap to read
  return h ? Math.round(h.map.getZoom() * 4) : 0;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function bboxOf(s: Shape): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of ringsOf(s)) for (const [x, y] of r.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}

/** Every editable ring or line of a shape, flattened, with a way back. */
function ringsOf(s: Shape): { pts: Pt[]; closed: boolean }[] {
  return s.kind === "area" ? s.polys.flatMap((p) => p.map((r) => ({ pts: r, closed: true }))) : s.lines.map((l) => ({ pts: l, closed: false }));
}
function mapRing(s: Shape, ring: number, f: (pts: Pt[]) => Pt[]): Shape {
  let k = 0;
  if (s.kind === "area") return { kind: "area", polys: s.polys.map((p) => p.map((r) => (k++ === ring ? f(r) : r))) };
  return { kind: "line", lines: s.lines.map((l) => (k++ === ring ? f(l) : l)) };
}
const moveVertex = (s: Shape, ring: number, i: number, p: Pt) => mapRing(s, ring, (pts) => pts.map((q, k) => (k === i ? p : q)));
const withVertex = (s: Shape, ring: number, i: number, p: Pt) => mapRing(s, ring, (pts) => [...pts.slice(0, i), p, ...pts.slice(i)]);
function withoutVertex(s: Shape, ring: number, i: number): Shape | null {
  const r = ringsOf(s)[ring];
  if (!r || r.pts.length <= (r.closed ? 3 : 2)) return null;
  return mapRing(s, ring, (pts) => pts.filter((_, k) => k !== i));
}
function hitVertex(s: Shape, px: L.Point, pxOf: (q: Pt) => L.Point): { kind: "vertex" | "mid"; ring: number; index: number } | null {
  let best: { kind: "vertex" | "mid"; ring: number; index: number; d: number } | null = null;
  ringsOf(s).forEach(({ pts, closed }, ri) => {
    pts.forEach((q, k) => {
      const d = pxOf(q).distanceTo(px);
      if (d <= 8 && (!best || d < best.d)) best = { kind: "vertex", ring: ri, index: k, d };
      const nx = pts[(k + 1) % pts.length];
      if (k < pts.length - 1 || closed) {
        const dm = pxOf([(q[0] + nx[0]) / 2, (q[1] + nx[1]) / 2]).distanceTo(px);
        if (dm <= 6 && (!best || dm < best.d - 1)) best = { kind: "mid", ring: ri, index: k, d: dm };
      }
    });
  });
  return best;
}
/** Drop points closer than `tol` to the previous one (double-clicks add two). */
function dedupe(pts: Pt[], tol: number): Pt[] {
  const out: Pt[] = [];
  for (const q of pts) if (!out.length || dist(out.at(-1)!, q) > tol) out.push(q);
  return out;
}

// stamp images a world can provide: _worldbuilder/assets/stamps/<name>.svg or .png
const stampCache = new Map<string, HTMLImageElement | null>();
function stampImage(vault: Vault, symbol: string, onLoad: () => void): CanvasImageSource | null {
  const path = ["svg", "png", "webp"].map((x) => `_worldbuilder/assets/stamps/${symbol}.${x}`).find((p) => vault.assets.has(p.toLowerCase()));
  if (!path) return null;
  const url = vault.assetUrl(path);
  if (!stampCache.has(url)) {
    const img = new Image();
    img.onload = onLoad;
    img.src = url;
    stampCache.set(url, img);
  }
  const img = stampCache.get(url)!;
  return img && img.complete && img.naturalWidth ? img : null;
}
