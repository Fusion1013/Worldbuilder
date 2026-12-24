import { NOTE_DRAG_TYPE } from "./dragtypes.ts";
import { useEffect, useRef } from "react";
import L from "leaflet";
import "./leafletPopout.ts";
import { journeyPath, planeOfSpace, routeProgress, type Cursor, type MapInfo, type NoteRecord, type Place, type Vault } from "@worldbuilder/core";
import { bleedZones, isPlane, isPortal, planeOf, portalAt, portalEndsOn, portals, portalState } from "@worldbuilder/core";
import { portalLeads, portalText } from "./planes/Portals.tsx";
import { roundCoord } from "./util.ts";
import { IconImages, typeStyle, type TypeStyle } from "./mapstyle.ts";
import { lingerOf, rendererOf, spanLabel } from "./timeui.ts";
import { fromLL, toLL, type MapHandle } from "./mapcoords.ts";
import { docOff, docOn } from "./workspace/windows.ts";

export interface MapTarget { space: string; info?: MapInfo }

export interface LayerState {
  hidden: Set<string>;               // types switched off
  opacity: Record<string, number>;   // per type, 0..1
  order: string[];                   // back to front; types not listed keep their natural order
  labels: boolean;
  /** Portals: leave out those that aren't open, and draw lines to the other end on the same map. */
  openOnly?: boolean;
  portalLinks?: boolean;
  /** Leave out the faint areas where another plane bleeds through. */
  noBleed?: boolean;
}

export interface LinkSettings {
  on: boolean;
  mode: "all" | "selected" | "neighborhood";
  hops: number;
  body: boolean;
  properties: boolean;
  embeds: boolean;
}

interface Props {
  vault: Vault;
  version: number;
  target: MapTarget;
  selected: string | null;
  /** Combined filter; null = everything. */
  match: ((n: NoteRecord) => boolean) | null;
  filterMode: "hide" | "dim";
  layers: LayerState;
  links: LinkSettings;
  focus: { path: string; nonce: number; /** Go here instead of where the note is: a portal's other end. */ at?: Place } | null;
  /** Time cursor (world day) or null for timeless. */
  cursor: Cursor;
  /** History window from the time bar (null: each type's linger). */
  windowDays: number | null;
  onSelect: (path: string) => void;
  /** Resolves false if the write failed; the marker then goes back where it was. `key` is coords or the dated coords in force. */
  onMove: (path: string, x: number, y: number, key: string) => Promise<boolean>;
  /** A right-click on the map itself: where, in the space and on the screen. */
  onCreateAt: (space: string, x: number, y: number, e: MouseEvent) => void;
  onDrill: (space: string) => void;
  /** A note dragged in from the explorer. */
  onPlace: (path: string, space: string, x: number, y: number) => void;
  /** The Leaflet map, for tools attached from outside (shapes, art, measuring); null when it goes. */
  onReady?: (h: MapHandle | null) => void;
  /** A tool has the mouse: right-click doesn't create notes. */
  toolActive?: boolean;
  /** Markers can be dragged to move their notes (edit mode). Otherwise a drag that starts on one pans the map. */
  canMove?: boolean;
  /** Markers neither drag nor open their note (the inspector handles clicks on them). */
  markersInert?: boolean;
  // ---- the Text view's minimap (TEXT-EDITOR.md §7)
  /** Places the note being written links to: a thin gold ring. The selected note also gets a gold ring. */
  mentions?: Set<string>;
  /** A place to pulse (the link under the cursor or the mouse). */
  pulse?: string | null;
  /** Only these places (and the selected one) get labels; null or absent: all. */
  labelsOnly?: Set<string> | null;
  /** What a place is called on the map, when that isn't its note's title. */
  labelOf?: (n: NoteRecord, t: Cursor) => string;
  /** A press on a marker goes here instead: markers don't drag, and the handler decides what a click or drag does. */
  onMarkerDown?: (path: string, e: MouseEvent) => void;
}

// Space coordinates: x right, y down (like images). Leaflet CRS.Simple: lng right, lat up.
const boxBounds = (b: [[number, number], [number, number]]) => L.latLngBounds(toLL(b[0][0], b[0][1]), toLL(b[1][0], b[1][1]));

export { NOTE_DRAG_TYPE };

/**
 * Leaflet's canvas renderer can run a queued redraw after its canvas was torn down (map removed or
 * remounted), which throws "reading 'clearRect'". Skip such redraws. Also draws icon markers.
 */
const SafeCanvas = L.Canvas.extend({
  _redraw(this: any) {
    if (!this._ctx) { this._redrawRequest = null; return; }
    this._wbAnim = false;
    (L.Canvas.prototype as any)._redraw.call(this);
    // markers fading in or out, or pulsing: keep drawing frames until they settle
    if (this._wbAnim && !this._wbFrame) this._wbFrame = requestAnimationFrame(() => { this._wbFrame = 0; if (this._ctx) { this._redrawBounds = null; this._redraw(); } });
  },
  _updateIconMarker(this: any, layer: any) {
    if (!this._drawing || layer._empty() || layer._zoomHidden()) return;
    const ctx: CanvasRenderingContext2D = this._ctx;
    const o = layer.options;
    const p = layer._point, r = Math.max(layer._radius, 1);
    ctx.save();
    let fade = 1;
    if (o.wbFadeIn || o.wbFadeOut) {
      const k = Math.min(1, (performance.now() - (o.wbFadeIn || o.wbFadeOut)) / 350);
      fade = o.wbFadeIn ? k : 1 - k;
      if (k < 1) this._wbAnim = true; else if (o.wbFadeIn) o.wbFadeIn = 0;
    }
    ctx.globalAlpha = (o.wbAlpha ?? 1) * fade;
    if (o.wbBeat) {   // the minimap's link pulse: a ring that keeps expanding while it's on
      const ph = (performance.now() % 1100) / 1100;
      ctx.beginPath(); ctx.arc(p.x, p.y, r + 4 + ph * 16, 0, Math.PI * 2);
      ctx.lineWidth = 3; ctx.strokeStyle = "#ffd166"; ctx.globalAlpha = (1 - ph) * fade; ctx.stroke();
      ctx.globalAlpha = (o.wbAlpha ?? 1) * fade;
      this._wbAnim = true;
    }
    if (o.wbCurrent || o.wbMention) {   // the minimap: the note being written, and the places it mentions
      ctx.beginPath(); ctx.arc(p.x, p.y, r + (o.wbCurrent ? 5 : 3.5), 0, Math.PI * 2);
      ctx.lineWidth = o.wbCurrent ? 3 : 1.75; ctx.strokeStyle = "#e0b25c"; ctx.stroke();
    }
    if (o.wbPulse > 0) {   // a history note the cursor just passed: an expanding ring
      const q = o.wbPulse as number;
      ctx.beginPath(); ctx.arc(p.x, p.y, r + 4 + (1 - q) * 18, 0, Math.PI * 2);
      ctx.lineWidth = 2.5; ctx.strokeStyle = o.fillColor; ctx.globalAlpha = ctx.globalAlpha * q; ctx.stroke();
      ctx.globalAlpha = (o.wbAlpha ?? 1) * fade;
    }
    if (o.wbRing) {   // anchors of child maps: an outer ring
      ctx.beginPath(); ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2);
      ctx.lineWidth = 2; ctx.strokeStyle = "#ffd166"; ctx.stroke();
    }
    if (o.wbPortal && !["closed", "unknown", "gone"].includes(o.wbPortal)) {   // open: a full ring; "open if": broken; not known when: dotted
      const pr = r + (o.wbRing ? 8 : 4.5);
      ctx.beginPath(); ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
      ctx.lineCap = o.wbPortal === "open" || o.wbPortal === "needs" ? "butt" : "round";
      ctx.setLineDash(o.wbPortal === "needs" ? [7, 4] : o.wbPortal === "open" ? [] : [0.5, 5]);
      ctx.lineWidth = 3; ctx.strokeStyle = "#d8b4fe"; ctx.stroke(); ctx.setLineDash([]); ctx.lineCap = "butt";
    }
    if (o.wbSecret) {   // GM-only: dashed outer ring
      ctx.beginPath(); ctx.arc(p.x, p.y, r + (o.wbRing ? 7 : 3.5) + (o.wbPortal ? 5 : 0), 0, Math.PI * 2);
      ctx.setLineDash([3, 3]); ctx.lineWidth = 1.5; ctx.strokeStyle = "#ff8fa3"; ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    const shut = o.wbPortal === "closed" || o.wbPortal === "unknown" || o.wbPortal === "gone";   // hollow
    ctx.fillStyle = shut ? "#1b1f24" : o.fillColor; ctx.fill();
    ctx.lineWidth = shut ? 2 : o.weight; ctx.strokeStyle = o.wbPortal === "unknown" ? "#ff9f43" : shut && o.color !== "#ffffff" ? o.fillColor : o.color; ctx.stroke();   // orange: something is wrong with it
    const img: HTMLImageElement | null = o.wbImage ? o.wbImage() : null;
    if (img && r >= 5) { const s = r * 1.35; ctx.drawImage(img, p.x - s / 2, p.y - s / 2, s, s); }
    ctx.restore();
  },
}) as unknown as new (o?: L.RendererOptions & { tolerance?: number }) => L.Canvas;

/** A circle marker drawn with an icon, a secret ring and an anchor ring; hidden outside its zoom range. */
const IconMarker = (L.CircleMarker as any).extend({
  _updatePath(this: any) { this._renderer._updateIconMarker(this); },
  _zoomHidden(this: any) {
    const z = relZoom(this._map);
    const o = this.options;
    return z !== undefined && ((o.wbMinZoom !== undefined && z < o.wbMinZoom) || (o.wbMaxZoom !== undefined && z > o.wbMaxZoom));
  },
  _containsPoint(this: any, pt: L.Point) { return !this._zoomHidden() && (L.CircleMarker.prototype as any)._containsPoint.call(this, pt); },
}) as new (ll: L.LatLng, o: any) => L.CircleMarker;

/**
 * Zoom as type schemas count it: levels in from the map's starting view (0 = as opened, 1 = one
 * level closer), so `min-zoom` means the same on a world map in km and a floor plan in feet.
 */
function relZoom(map: L.Map | undefined): number | undefined {
  if (!map) return undefined;
  return map.getZoom() - ((map as any)._wbHome ?? 0);
}

/** A plain decorative grid for blank maps. */
const PlainGrid = L.GridLayer.extend({
  createTile(this: L.GridLayer) { const t = document.createElement("div"); t.className = "wb-grid-tile"; return t; },
});

/** Square or hex grid in space units (`grid-size`), drawn per tile. */
const SpaceGrid = L.GridLayer.extend({
  createTile(this: any, coords: L.Coords) {
    const ts = this.getTileSize() as L.Point;
    const c = document.createElement("canvas");
    c.width = ts.x; c.height = ts.y;
    const ctx = c.getContext("2d")!;
    const scale = 2 ** coords.z;                       // CRS.Simple: 1 unit = 1 px at zoom 0
    const x0 = (coords.x * ts.x) / scale, y0 = (coords.y * ts.y) / scale;
    const g = this.options.size as number;
    if (g * scale < 7) return c;                       // too dense to be useful
    ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.lineWidth = 1;
    const px = (x: number) => (x - x0) * scale, py = (y: number) => (y - y0) * scale;
    ctx.beginPath();
    if (this.options.kind === "square") {
      for (let x = Math.floor(x0 / g) * g; px(x) <= ts.x; x += g) { ctx.moveTo(Math.round(px(x)) + 0.5, 0); ctx.lineTo(Math.round(px(x)) + 0.5, ts.y); }
      for (let y = Math.floor(y0 / g) * g; py(y) <= ts.y; y += g) { ctx.moveTo(0, Math.round(py(y)) + 0.5); ctx.lineTo(ts.x, Math.round(py(y)) + 0.5); }
    } else {
      // g = distance between opposite flat sides
      const flat = this.options.kind === "hex-flat";
      const r = g / Math.sqrt(3);                      // centre-to-corner
      const colW = flat ? 1.5 * r : g, rowH = flat ? g : 1.5 * r;
      const x1 = x0 + ts.x / scale, y1 = y0 + ts.y / scale;
      for (let col = Math.floor(x0 / colW) - 1; col * colW <= x1 + colW; col++) {
        for (let row = Math.floor(y0 / rowH) - 1; row * rowH <= y1 + rowH; row++) {
          const odd = flat ? Math.abs(col) % 2 === 1 : Math.abs(row) % 2 === 1;
          const cx = flat ? col * colW : col * colW + (odd ? g / 2 : 0);
          const cy = flat ? row * rowH + (odd ? g / 2 : 0) : row * rowH;
          for (let k = 0; k <= 6; k++) {
            const a = (Math.PI / 3) * k + (flat ? 0 : Math.PI / 6);
            const X = px(cx + r * Math.cos(a)), Y = py(cy + r * Math.sin(a));
            if (k) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
          }
        }
      }
    }
    ctx.stroke();
    return c;
  },
});

interface LabelItem { ll: L.LatLng; text: string; priority: number; radius: number; minZoom?: number; selected: boolean; dim: boolean; hiddenAt?: (z: number) => boolean }

const FONT = "11.5px system-ui, 'Segoe UI', sans-serif";

/**
 * Names next to markers, drawn on one canvas with greedy collision avoidance: higher-priority
 * labels (selected, bigger markers) are placed first; a label that would overlap is tried on the
 * left, then dropped. Redrawn after each pan or zoom.
 */
const LabelLayer = L.Layer.extend({
  initialize(this: any) { this._items = []; this._widths = new Map(); this._enabled = true; },
  onAdd(this: any, map: L.Map) {
    this._canvas = L.DomUtil.create("canvas", "wb-labels");
    map.getPane("wbLabels")!.appendChild(this._canvas);
    map.on("moveend zoomend resize viewreset", this._redraw, this);
    map.on("zoomstart", this._hide, this);
    this._redraw();
  },
  onRemove(this: any, map: L.Map) {
    map.off("moveend zoomend resize viewreset", this._redraw, this);
    map.off("zoomstart", this._hide, this);
    this._canvas.remove();
  },
  setItems(this: any, items: LabelItem[], enabled: boolean) { this._items = items; this._enabled = enabled; this._redraw(); },
  _hide(this: any) { if (this._canvas) this._canvas.style.visibility = "hidden"; },
  _redraw(this: any) {
    const map: L.Map = this._map;
    if (!map || !this._canvas) return;
    const size = map.getSize(), dpr = window.devicePixelRatio || 1;
    const c: HTMLCanvasElement = this._canvas;
    c.width = size.x * dpr; c.height = size.y * dpr;
    c.style.width = size.x + "px"; c.style.height = size.y + "px";
    c.style.visibility = "";   // inherit, not "visible": a hidden map tab must hide its labels too
    L.DomUtil.setPosition(c, map.containerPointToLayerPoint([0, 0]));
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    if (!this._enabled) return;
    ctx.font = FONT;
    ctx.textBaseline = "middle";
    const z = relZoom(map)!;
    const cell = 64, grid = new Map<number, number[][]>();
    const key = (cx: number, cy: number) => cx * 100003 + cy;
    const cellsOf = (r: number[], f: (k: number) => boolean | void) => {
      for (let cx = Math.floor(r[0] / cell); cx <= Math.floor(r[2] / cell); cx++)
        for (let cy = Math.floor(r[1] / cell); cy <= Math.floor(r[3] / cell); cy++) if (f(key(cx, cy))) return true;
      return false;
    };
    const hits = (r: number[]) => cellsOf(r, (k) => (grid.get(k) ?? []).some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]));
    const put = (r: number[]) => { cellsOf(r, (k) => { if (!grid.has(k)) grid.set(k, []); grid.get(k)!.push(r); }); };
    let drawn = 0;
    for (const it of this._items as LabelItem[]) {
      if (drawn > 900) break;
      if ((it.minZoom !== undefined && z < it.minZoom && !it.selected) || it.hiddenAt?.(z)) continue;
      const p = map.latLngToContainerPoint(it.ll);
      if (p.x < -100 || p.y < -20 || p.x > size.x + 100 || p.y > size.y + 20) continue;
      let w = this._widths.get(it.text);
      if (w === undefined) { w = ctx.measureText(it.text).width; this._widths.set(it.text, w); }
      const W = (w as number) + 10, H = 16;
      const right = [p.x + it.radius + 3, p.y - H / 2, p.x + it.radius + 3 + W, p.y + H / 2];
      const left = [p.x - it.radius - 3 - W, p.y - H / 2, p.x - it.radius - 3, p.y + H / 2];
      const r = !hits(right) ? right : !hits(left) ? left : it.selected ? right : null;
      if (!r) continue;
      put(r);
      drawn++;
      ctx.globalAlpha = it.dim ? 0.35 : 1;
      ctx.fillStyle = it.selected ? "#e0b25c" : "rgba(0,0,0,0.72)";
      ctx.beginPath();
      if ((ctx as any).roundRect) (ctx as any).roundRect(r[0], r[1], W, H, 4); else ctx.rect(r[0], r[1], W, H);
      ctx.fill();
      ctx.fillStyle = it.selected ? "#1b1f24" : "#f1f3f5";
      ctx.font = it.selected ? "600 " + FONT : FONT;
      ctx.fillText(it.text, r[0] + 5, p.y + 0.5);
    }
    this._drawn = drawn;
  },
}) as unknown as new () => L.Layer & { setItems(items: LabelItem[], enabled: boolean): void };

interface Edge { a: string; b: string; relation: string; color: string; dash: boolean; arrow: boolean; weight: number; line?: number; source: string }

type MapState = {
  map: L.Map; renderer: L.Canvas;
  markers: Map<string, L.CircleMarker>;
  bg: L.Layer | null; bgKey: string; grid: L.Layer | null; gridKey: string;
  links: L.LayerGroup; extents: L.LayerGroup; children: L.LayerGroup; childZoom: number;
  /** Journeys, the party's route, change highlights. */
  history: L.LayerGroup;
  /** Notes with their own coords (others are placed by `at` and can't be dragged). */
  draggable: Set<string>;
  labels: L.Layer & { setItems(items: LabelItem[], enabled: boolean): void };
  icons: IconImages;
  /** The other ends of portals: the map keeps one marker per note in `markers`. */
  ends: L.LayerGroup;
  /** The marker the mouse went down on, when only a click on it counts. */
  pressed: string | null;
  drag: { path: string; marker: L.CircleMarker; moved: boolean; from: L.LatLng; /** Which property moves: coords, unless it is a portal's other end. */ prop?: string } | null;
  mapKey: string | null; orderKey: string; assetsKey: string;
  /** Redraw the link overlay (arrowheads are sized in screen pixels, so after each zoom). */
  redrawLinks: () => void;
  /** Frame the current map (its view, else its bounds, else its places). */
  frame: () => void;
};

/**
 * The map's panel changed size. A map still as it was framed is framed again; one the user panned or
 * zoomed keeps its centre, zoomed so that what was in view still is. `_wbView` is the last view set here
 * or by framing: any other view means someone moved the map since.
 */
function keepView(map: L.Map, frame: () => void) {
  type View = { center: L.LatLng; zoom: number };
  const m = map as unknown as { _wbBlind?: boolean; _wbView?: View; _wbFrom?: View & { size: L.Point } | null };
  const old = map.getSize(), center = map.getCenter(), zoom = map.getZoom();
  map.invalidateSize({ animate: false, pan: false });
  const size = map.getSize();
  if (!size.x || !size.y) return;
  if (m._wbBlind) { frame(); return; }
  if (size.equals(old)) return;
  const v = m._wbView;
  const same = !!v && v.zoom === zoom && map.project(v.center, zoom).distanceTo(map.project(center, zoom)) < 1.5;
  if (same && !m._wbFrom) { frame(); return; }
  // measured from the size it had when last moved, so dragging a border back and forth ends where it began
  if (!same || !m._wbFrom) m._wbFrom = { center, zoom, size: old.x && old.y ? old : size };
  const from = m._wbFrom;
  map.setView(from.center, from.zoom + Math.log2(Math.min(size.x / from.size.x, size.y / from.size.y)), { animate: false });
  m._wbView = { center: map.getCenter(), zoom: map.getZoom() };
}

export function MapView(p: Props) {
  const el = useRef<HTMLDivElement>(null);
  const st = useRef<MapState | null>(null);
  const props = useRef(p);
  props.current = p;

  // create the map once
  useEffect(() => {
    const map = L.map(el.current!, { crs: L.CRS.Simple, minZoom: -6, maxZoom: 9, zoomSnap: 0.25, zoomDelta: 0.5, attributionControl: false, zoomControl: true, doubleClickZoom: false });
    map.createPane("wbBg").style.zIndex = "150";
    map.createPane("wbGrid").style.zIndex = "250";
    const lp = map.createPane("wbLabels"); lp.style.zIndex = "450"; lp.style.pointerEvents = "none";
    const renderer = new SafeCanvas({ padding: 0.5, tolerance: 4 });
    const links = L.layerGroup().addTo(map);
    const history = L.layerGroup().addTo(map);
    const extents = L.layerGroup().addTo(map);
    const children = L.layerGroup();
    const labels = new LabelLayer();
    labels.addTo(map);
    let queued = false;
    const icons = new IconImages(() => {   // an icon finished loading: repaint the markers once
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; (renderer as any)._redraw(); });
    });
    const s: MapState = { map, renderer, markers: new Map(), bg: null, bgKey: "", grid: null, gridKey: "", links, extents, children, childZoom: Infinity, history, ends: L.layerGroup().addTo(map), draggable: new Set(), labels, icons, pressed: null, drag: null, mapKey: null, orderKey: "", assetsKey: "", redrawLinks: () => {}, frame: () => {} };
    st.current = s;
    map.setView([0, 0], 0);
    // ⌂ button: back to the map's starting view
    const Home = L.Control.extend({
      onAdd() {
        const b = L.DomUtil.create("a", "wb-home");
        b.href = "#"; b.title = "Fit the map"; b.setAttribute("role", "button"); b.setAttribute("aria-label", "Fit the map"); b.textContent = "⌂";
        L.DomEvent.on(b, "click", (e) => { L.DomEvent.stop(e); s.frame(); });
        L.DomEvent.disableClickPropagation(b);
        const wrap = L.DomUtil.create("div", "leaflet-bar");
        wrap.appendChild(b);
        return wrap;
      },
    });
    new Home({ position: "topleft" }).addTo(map);
    if (import.meta.env.DEV) (window as any).__wbMap = { map, toPoint: (x: number, y: number) => map.latLngToContainerPoint(toLL(x, y)), container: el.current, labels };

    // the click that ends a move would select whatever is under the drop
    let dropped = false;
    const press = () => { dropped = false; };
    const swallow = (e: MouseEvent) => { if (dropped) { dropped = false; e.stopImmediatePropagation(); e.preventDefault(); } };
    el.current!.addEventListener("mousedown", press, true);
    el.current!.addEventListener("click", swallow, true);
    const endDrag = () => {
      const d = s.drag;
      if (!d) return;
      s.drag = null;
      map.dragging.enable();
      el.current?.classList.remove("dragging");
      if (d.moved) {
        const [x, y] = fromLL(d.marker.getLatLng());
        const z = map.getZoom();
        const n = props.current.vault.get(d.path);
        const key = (n && props.current.vault.time.effectiveKey(n, d.prop ?? "coords", props.current.cursor)) ?? d.prop ?? "coords";
        dropped = true;
        props.current.onMove(d.path, roundCoord(x, z), roundCoord(y, z), key).then((ok) => { if (!ok) d.marker.setLatLng(d.from); });
      } else {
        props.current.onSelect(d.path);
      }
    };
    map.on("mousemove", (e: L.LeafletMouseEvent) => {
      const d = s.drag;
      if (!d) return;
      if (!d.moved && map.latLngToContainerPoint(d.from).distanceTo(e.containerPoint) < 3) return;
      d.moved = true;
      d.marker.setLatLng(e.latlng);
    });
    map.on("mouseup", endDrag);
    const docUp = () => endDrag();
    docOn("mouseup", docUp);
    map.on("contextmenu", (e: L.LeafletMouseEvent) => {
      if (props.current.toolActive) return;
      const [x, y] = fromLL(e.latlng);
      const z = map.getZoom();
      props.current.onCreateAt(props.current.target.space, roundCoord(x, z), roundCoord(y, z), e.originalEvent);
    });
    // child maps' contents show inside their footprint once it is big enough on screen
    map.on("zoomend", () => {
      s.redrawLinks();
      const show = map.getZoom() >= s.childZoom;
      if (show && !map.hasLayer(children)) children.addTo(map);
      if (!show && map.hasLayer(children)) children.remove();
    });
    // notes dragged in from the explorer
    const c = el.current!;
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes(NOTE_DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } };
    const drop = (e: DragEvent) => {
      const path = e.dataTransfer?.getData(NOTE_DRAG_TYPE);
      if (!path) return;
      e.preventDefault();
      const [x, y] = fromLL(map.mouseEventToLatLng(e as unknown as MouseEvent));
      const z = map.getZoom();
      props.current.onPlace(path, props.current.target.space, roundCoord(x, z), roundCoord(y, z));
    };
    c.addEventListener("dragover", over);
    c.addEventListener("drop", drop);
    // a frame later, in the container's own window: the map may have just moved into a pop-out
    let sizeFrame = 0;
    const ro = new ResizeObserver(() => {
      const w = c.ownerDocument.defaultView ?? window;
      w.cancelAnimationFrame(sizeFrame);
      sizeFrame = w.requestAnimationFrame(() => { 
        if (!c.isConnected) return;
        keepView(map, () => st.current?.frame?.());
      });
    });
    ro.observe(c);
    props.current.onReady?.({ map, renderer, container: c });
    return () => {
      props.current.onReady?.(null);
      ro.disconnect();
      (c.ownerDocument.defaultView ?? window).cancelAnimationFrame(sizeFrame);
      docOff("mouseup", docUp);
      c.removeEventListener("dragover", over);
      c.removeEventListener("drop", drop);
      // remove canvas paths before the renderer goes, or Leaflet redraws a canvas that no longer exists
      for (const m of s.markers.values()) m.remove();
      links.clearLayers(); extents.clearLayers(); children.clearLayers(); history.clearLayers();
      map.remove();
      st.current = null;
    };
  }, []);

  // everything drawn from the vault, kept in step with it
  useEffect(() => {
    const s = st.current;
    if (!s) return;
    const { vault, target, selected, match, filterMode, layers, links, cursor, windowDays } = p;
    const label = (n: NoteRecord) => p.labelOf?.(n, cursor) ?? n.title, named = (n: NoteRecord) => (label(n) === n.title ? n.title : `${label(n)} (${n.title})`);
    const time = vault.time;
    const space = target.space, info = target.info;
    const mapKey = (info?.path ?? "space:") + "|" + space;
    const mapChanged = s.mapKey !== mapKey;
    s.mapKey = mapKey;
    const assetsKey = JSON.stringify([...vault.assetMtime]);
    if (assetsKey !== s.assetsKey) { s.icons.update(vault); s.assetsKey = assetsKey; }

    // ---- background and grid
    let bgBounds: L.LatLngBounds | null = null, url: string | undefined, bgKey = "none";
    if (info?.image && info.bounds) {
      const img = vault.resolveAsset(info.image);
      if (img) { bgBounds = boxBounds(info.bounds); url = vault.assetUrl(img); bgKey = url + JSON.stringify(info.bounds); }
    }
    el.current?.classList.toggle("echo-map", !!info?.echoOf);   // another map's picture, tinted
    if (bgKey !== s.bgKey) {
      s.bg?.remove();
      s.bg = url && bgBounds ? L.imageOverlay(url, bgBounds, { className: "wb-bg", pane: "wbBg" }) : null;
      s.bg?.addTo(s.map);
      s.bgKey = bgKey;
    }
    const gridKind = info?.grid ?? "none";
    const gridKey = gridKind !== "none" && info?.gridSize ? gridKind + info.gridSize : !url ? "plain" : "";
    if (gridKey !== s.gridKey) {
      s.grid?.remove();
      // GridLayer defaults to minZoom 0; maps of large spaces sit at negative zooms
      const z = { minZoom: -20, maxZoom: 30 };
      s.grid = gridKey === "plain" ? new (PlainGrid as any)({ tileSize: 128, pane: "wbGrid", ...z })
        : gridKey ? new (SpaceGrid as any)({ tileSize: 256, pane: "wbGrid", kind: gridKind, size: info!.gridSize, ...z }) : null;
      s.grid?.addTo(s.map);
      s.gridKey = gridKey;
    }

    // ---- markers
    const styles = new Map<string, TypeStyle>();
    const styleOf = (t: string) => { let x = styles.get(t); if (!x) { x = typeStyle(vault, t); styles.set(t, x); } return x; };
    const lingerFn = (n: NoteRecord) => lingerOf(vault, n, windowDays);
    const placedNow = vault.placedAt(space, cursor, lingerFn);
    const pos = new Map<string, Place>(placedNow.map((x) => [x.n.path, x.place]));
    const sizeValue = (n: NoteRecord, by: string) => { const v = time.valueAt(n, by, cursor); return typeof v === "number" ? v : undefined; };
    const maxBy = new Map<string, number>();
    for (const { n } of placedNow) {
      const ts = styleOf(n.type);
      if (typeof ts.size === "object") { const v = sizeValue(n, ts.size.by); if (v !== undefined) maxBy.set(ts.size.by, Math.max(maxBy.get(ts.size.by) ?? 0, v)); }
    }
    const radius = (ts: TypeStyle, n: NoteRecord) => {
      if (typeof ts.size === "number") return ts.size;
      const v = sizeValue(n, ts.size.by), max = maxBy.get(ts.size.by) ?? 0;
      return v === undefined || v <= 0 || max <= 0 ? 6 : 5 + 9 * Math.sqrt(v / max);
    };
    const shown: { n: NoteRecord; place: Place; dim: boolean; r: number; st: TypeStyle; alpha: number; pulse: number }[] = [];
    for (const { n, place } of placedNow) {
      if (layers.hidden.has(n.type)) continue;
      if (rendererOf(vault, n.type) === "path") continue;   // drawn as routes below
      const ok = !match || match(n);
      if (!ok && filterMode === "hide" && n.path !== selected) continue;
      if (layers.openOnly && n.path !== selected && isPortal(vault, n) && !["open", "needs"].includes(portalState(vault, n, cursor))) continue;
      const ts = styleOf(n.type);
      const linger = lingerFn(n);
      let pulse = 0;
      if (cursor !== null && time.noteTime(n).history) {
        const age = cursor - time.noteTime(n).from, len = Math.max(1, Math.min(linger, vault.calendars.default.meanYear) * 0.35);
        if (age >= 0 && age <= len) pulse = 1 - age / len;
      }
      shown.push({ n, place, dim: !ok, r: radius(ts, n), st: ts, alpha: time.alpha(n, cursor, linger), pulse });
    }
    const keep = new Set<string>();
    const plainDots = shown.length > 3000;   // icons cost a drawImage each; plain dots above this
    s.draggable = new Set(shown.filter((x) => !x.place.echo && (x.n.place || Object.keys(x.n.data).some((k) => k.startsWith("coords@")))).map((x) => x.n.path));
    const timeDriven = !mapChanged && cursor !== null;
    for (const { n, place, dim, r, st: ts, alpha, pulse } of shown) {
      keep.add(n.path);
      const ll = toLL(place.x, place.y);
      const sel = n.path === selected;
      const anchors = !place.echo && vault.spacesAnchoredAt(n.path).length > 0;   // its map is the parent's
      const iconName = ts.icon;
      const portal = isPortal(vault, n);
      const opts = {
        radius: sel ? r + 3 : r, color: sel ? "#ffffff" : "#1b1f24", weight: sel ? 3 : 1.5, fillColor: ts.color, fillOpacity: 1,
        wbAlpha: (dim ? 0.28 : place.echo ? 0.6 : 1) * (layers.opacity[n.type] ?? 1) * alpha, wbPulse: pulse,
        wbRing: anchors, wbSecret: vault.isSecret(n), wbPortal: portal ? portalState(vault, n, cursor) : undefined,
        wbCurrent: sel && !!p.mentions, wbMention: !sel && !!p.mentions?.has(n.path), wbBeat: p.pulse === n.path,
        wbMinZoom: ts.minZoom, wbMaxZoom: ts.maxZoom,
        wbImage: plainDots && !sel ? null : () => s.icons.get(iconName),
      };
      let m = s.markers.get(n.path);
      if (!m) {
        m = new IconMarker(ll, { ...opts, renderer: s.renderer, bubblingMouseEvents: false, wbFadeIn: timeDriven ? performance.now() : 0 });
        const path = n.path, marker = m;
        m.on("mousedown", (e: L.LeafletMouseEvent) => {
          if (e.originalEvent.button !== 0) return;
          s.pressed = null;
          if (props.current.markersInert) return;   // the inspector has the mouse: no dragging or opening
          if (!props.current.onMarkerDown && !props.current.canMove) { s.pressed = path; return; }   // a click opens it, a drag pans
          L.DomEvent.stop(e);
          if (props.current.onMarkerDown) { props.current.onMarkerDown(path, e.originalEvent); return; }
          if (!s.draggable.has(path)) { props.current.onSelect(path); return; }   // placed by `at`: follows its place
          s.map.dragging.disable();
          el.current?.classList.add("dragging");
          s.drag = { path, marker, moved: false, from: marker.getLatLng() };
        });
        m.on("click", () => { if (s.pressed === path) { s.pressed = null; props.current.onSelect(path); } });   // not fired after a pan
        m.on("dblclick", (e: L.LeafletMouseEvent) => {
          L.DomEvent.stop(e);
          const child = m!.options && (m!.options as any).wbRing ? props.current.vault.spacesAnchoredAt(path)[0] : undefined;
          if (child) props.current.onDrill(child.name);
        });
        m.on("contextmenu", (e: L.LeafletMouseEvent) => { L.DomEvent.stop(e); props.current.onSelect(path); });
        m.addTo(s.map);
        s.markers.set(n.path, m);
      } else if (s.drag?.path !== n.path && !m.getLatLng().equals(ll, 1e-9)) {
        m.setLatLng(ll);
      }
      Object.assign(m.options, opts);
      m.setRadius(opts.radius);   // also requests the redraw
      const when = time.noteTime(n).dated ? ` · ${spanLabel(vault, n)}` : "";
      if (portal) {   // its state in words is looked up when the tooltip opens, not on every frame
        (m as any).wbTip = () => { const d = document.createElement("div"); d.textContent = `${n.title}${when} ${portalLeads(vault, n, cursor)} · ${portalText(vault, n, cursor)}`; return d; };
        const mk = m as any;
        if (typeof m.getTooltip()?.getContent() !== "function") { m.unbindTooltip(); m.bindTooltip(() => mk.wbTip(), { direction: "top", offset: [0, -8], className: "wb-tip" }); }
        else if (m.isTooltipOpen()) m.getTooltip()!.update();
        continue;
      }
      const tip = named(n) + when + (anchors ? " · double-click to open its map" : place.echo ? ` · shows through from ${vault.maps(place.echo)[0]?.title ?? place.echo}` : "");
      if (m.getTooltip()?.getContent() !== tip) { m.unbindTooltip(); m.bindTooltip(tip, { direction: "top", offset: [0, -8], className: "wb-tip" }); }
    }
    for (const [path, m] of s.markers) {
      if (keep.has(path)) continue;
      s.markers.delete(path);
      if (timeDriven && vault.get(path)) {   // gone because of the time cursor: fade out
        Object.assign(m.options, { wbFadeOut: performance.now(), wbFadeIn: 0, interactive: false });
        m.unbindTooltip();
        m.redraw();
        setTimeout(() => m.remove(), 380);
      } else m.remove();
    }
    // layer order: listed types back to front, selected on top
    const orderKey = layers.order.join(",") + "|" + s.markers.size;
    if (orderKey !== s.orderKey) {
      s.orderKey = orderKey;
      const rank = new Map(layers.order.map((t, i) => [t, i]));
      for (const x of shown.filter((x) => rank.has(x.n.type)).sort((a, b) => rank.get(a.n.type)! - rank.get(b.n.type)!)) s.markers.get(x.n.path)?.bringToFront();
    }
    if (selected) s.markers.get(selected)?.bringToFront();

    // ---- child maps: footprints, and their places projected in when zoomed in
    s.extents.clearLayers(); s.children.clearLayers();
    let childZoom = Infinity;
    for (const child of vault.childSpaces(space)) {
      if (!child.extent) continue;
      const title = vault.maps(child.name)[0]?.title ?? child.name;
      L.rectangle(boxBounds(child.extent), { renderer: s.renderer, color: "#ffd166", weight: 1.5, dashArray: "5 4", fill: true, fillOpacity: 0.04, interactive: true })
        .bindTooltip(`${title} · double-click to open`, { sticky: true, className: "wb-tip" })
        .on("dblclick", (e: L.LeafletMouseEvent) => { L.DomEvent.stop(e); props.current.onDrill(child.name); })
        .addTo(s.extents)
        .bringToBack();   // under the markers, so a small footprint doesn't swallow clicks on its anchor
      childZoom = Math.min(childZoom, Math.log2(240 / (child.extent[1][0] - child.extent[0][0])));   // footprint ~240 px wide
      const pr = vault.projectorFor(child.name);
      if (!pr) continue;
      for (const { n: cn, place: cp } of vault.placedAt(child.name, cursor, lingerFn)) {
        const ok = !match || match(cn);
        if (layers.hidden.has(cn.type) || (!ok && filterMode === "hide")) continue;
        const [x, y] = pr.toParent(cp.x, cp.y);
        const path = cn.path;
        new IconMarker(toLL(x, y), { renderer: s.renderer, radius: 4.5, color: "#1b1f24", weight: 1, fillColor: styleOf(cn.type).color, fillOpacity: 1, wbAlpha: ok ? 0.95 : 0.28, wbSecret: vault.isSecret(cn), bubblingMouseEvents: false })
          .bindTooltip(`${cn.title} (${title})`, { direction: "top", className: "wb-tip" })
          .on("click", () => props.current.onSelect(path))
          .addTo(s.children);
      }
    }
    s.childZoom = childZoom;
    const showChildren = s.map.getZoom() >= childZoom;
    if (showChildren && !s.map.hasLayer(s.children)) s.children.addTo(s.map);
    if (!showChildren && s.map.hasLayer(s.children)) s.children.remove();

    // ---- labels
    const only = p.labelsOnly;
    const items: LabelItem[] = shown.filter(({ n }) => !only || only.has(n.path) || n.path === selected).map(({ n, place, dim, r, st: ts, alpha }) => ({
      ll: toLL(place.x, place.y), text: label(n), radius: n.path === selected ? r + 3 : r, dim: dim || alpha < 0.9,
      priority: (n.path === selected ? 1e9 : 0) + (dim ? 0 : 1e6) + r * 1000 - n.title.length,
      minZoom: ts.labelZoom, selected: n.path === selected,
      hiddenAt: ts.minZoom !== undefined || ts.maxZoom !== undefined ? (z: number) => (ts.minZoom !== undefined && z < ts.minZoom) || (ts.maxZoom !== undefined && z > ts.maxZoom) : undefined,
    })).sort((a, b) => b.priority - a.priority);

    // ---- frame the map when switching to it (before labels, which depend on the view)
    s.frame = () => {
      const frameBox = info?.view ?? info?.bounds;
      const pts = [...vault.placed(space).map((n) => n.place!), ...portalEndsOn(vault, space, cursor).map((x) => x.portal.far)].map((q) => toLL(q.x, q.y));
      const frame = frameBox ? boxBounds(frameBox) : pts.length ? L.latLngBounds(pts).pad(0.2) : null;
      if (frame && frame.isValid()) s.map.fitBounds(frame, { animate: false, padding: [24, 24] });
      else s.map.setView([0, 0], 0, { animate: false });
      (s.map as any)._wbHome = s.map.getZoom();
      (s.map as any)._wbView = { center: s.map.getCenter(), zoom: s.map.getZoom() };
      (s.map as any)._wbFrom = null;
      const size = s.map.getSize();
      (s.map as any)._wbBlind = !size.x || !size.y;   // made in a background tab: framed again once it has a size
    };
    if (mapChanged) s.frame();
    // ---- the other ends of portals: where those that lead here come out
    s.ends.clearLayers();
    if (!layers.noBleed) for (const z of bleedZones(vault, space, cursor)) {
      const n = z.n, ok = !match || match(n), sel = n.path === selected, st = portalState(vault, n, cursor);
      if (z.shape.kind !== "area" || layers.hidden.has(n.type) || n.data["map-hidden"] === true || (!ok && filterMode === "hide" && !sel) || (layers.openOnly && !sel && st !== "open" && st !== "needs")) continue;
      const color = styleOf(n.type).color, k = (ok ? 1 : 0.4) * (layers.opacity[n.type] ?? 1);
      L.polygon(z.shape.polys.map((p) => p.map((r) => r.map((q) => toLL(q[0], q[1])))), { renderer: s.renderer, interactive: false, color, weight: sel ? 1.8 : 1, opacity: (sel ? 0.95 : 0.6) * k, dashArray: "2 5", fillColor: color, fillOpacity: (sel ? 0.24 : 0.15) * k }).addTo(s.ends).bringToBack();
    }
    for (const { n, portal } of portalEndsOn(vault, space, cursor)) {
      const ok = !match || match(n), sel = n.path === selected;
      if (layers.hidden.has(n.type) || (!ok && filterMode === "hide" && !sel)) continue;
      if (layers.openOnly && !sel && portal.state !== "open" && portal.state !== "needs") continue;
      const ts = styleOf(n.type), own = isPlane(vault, vault.get(portal.far.note)!), ll = toLL(portal.far.x, portal.far.y), r = radius(ts, n) + (sel ? 3 : 0), path = n.path;
      // on a place with a marker of its own, a ring behind that one
      const m = new IconMarker(ll, { renderer: s.renderer, bubblingMouseEvents: false, radius: own ? r : r + 6, color: sel ? "#ffffff" : "#1b1f24", weight: sel ? 3 : 1.5, fillColor: ts.color, fillOpacity: 1,
        wbAlpha: (ok ? 1 : 0.28) * (layers.opacity[n.type] ?? 1), wbSecret: vault.isSecret(n), wbPortal: portal.state, wbMinZoom: ts.minZoom, wbMaxZoom: ts.maxZoom, wbImage: () => (own ? s.icons.get(ts.icon) : null) });
      m.bindTooltip(() => {
        const d = document.createElement("div"), near = portal.near && planeOf(vault, n, cursor);
        d.textContent = `${n.title}, the other end${near ? ` · from ${vault.get(near)!.title}` : ""}${portal.oneWay ? " · one way, no return" : ""} · ${portalText(vault, n, cursor)}`;
        return d;
      }, { direction: "top", offset: [0, -8], className: "wb-tip" });
      m.on("mousedown", (e: L.LeafletMouseEvent) => {
        s.pressed = null;
        if (e.originalEvent.button !== 0 || props.current.markersInert) return;
        if (!props.current.onMarkerDown && !props.current.canMove) { s.pressed = path; return; }
        L.DomEvent.stop(e);
        if (props.current.onMarkerDown) { props.current.onMarkerDown(path, e.originalEvent); return; }
        if (!own) { props.current.onSelect(path); return; }
        s.map.dragging.disable();
        el.current?.classList.add("dragging");
        s.drag = { path, marker: m, moved: false, from: m.getLatLng(), prop: "exit" };
      });
      m.on("click", () => { if (s.pressed === path) { s.pressed = null; props.current.onSelect(path); } });
      m.on("contextmenu", (e: L.LeafletMouseEvent) => { L.DomEvent.stop(e); props.current.onSelect(path); });
      m.addTo(s.ends);
      if (own) items.push({ ll, text: label(n), radius: r, dim: !ok, priority: (sel ? 1e9 : 0) + r * 1000, minZoom: ts.labelZoom, selected: sel }); else m.bringToBack();
    }
    items.sort((a, b) => b.priority - a.priority);
    s.labels.setItems(items, layers.labels);

    // ---- history: journeys, the party's route, what a treaty changes
    drawHistory(s, vault, space, cursor, lingerFn, pos, { match, filterMode, hidden: layers.hidden, selected, styleOf, openOnly: layers.openOnly, portalLinks: layers.portalLinks }, (path) => props.current.onSelect(path));

    // ---- links
    const visible = new Map(shown.map((x) => [x.n.path, x.place]));
    s.redrawLinks = () => drawLinks(s, vault, visible, selected, links, cursor, (path) => props.current.onSelect(path));
    s.redrawLinks();
  }, [p.version, p.target, p.selected, p.match, p.filterMode, p.layers, p.links, p.vault, p.cursor, p.windowDays, p.mentions, p.pulse, p.labelsOnly, p.labelOf]);

  // pan to a note on request
  useEffect(() => {
    const s = st.current;
    const n = p.focus && p.vault.get(p.focus.path);
    if (!s || !n) return;
    const at = p.focus!.at ?? p.vault.time.placeAt(n, p.cursor);
    if (at) { if (at.space === p.target.space) s.map.panTo(toLL(at.x, at.y)); return; }
    // a feature drawn as a shape: show all of it, unless it is already in view
    const sh = p.vault.shapeAt(n, p.cursor);
    if (!sh || sh.space !== p.target.space) return;
    const pts = sh.shape.kind === "area" ? sh.shape.polys.flat(2) : sh.shape.lines.flat();
    if (!pts.length) return;
    const b = L.latLngBounds(pts.map((q) => toLL(q[0], q[1])));
    if (!s.map.getBounds().contains(b)) s.map.fitBounds(b, { padding: [40, 40], maxZoom: Math.max(s.map.getZoom(), 0) });
  }, [p.focus]);

  return <div ref={el} className="map" data-testid="map" />;
}

/**
 * The link overlay: body links, property relations (styled from the schema) and embeds between
 * notes on this map. Links into child maps end at the child's anchor; links to notes on no visible
 * map are counted in an "+N off-map" badge next to the selected note.
 */
function drawLinks(s: MapState, vault: Vault, visibleAt: Map<string, Place>, selected: string | null, ls: LinkSettings, cursor: Cursor, open: (path: string) => void) {
  s.links.clearLayers();
  if (!ls.on) return;
  const visible = [...visibleAt.keys()].map((p) => vault.get(p)).filter((n): n is NoteRecord => !!n);
  const pos = new Map<string, L.LatLng>([...visibleAt].map(([p, pl]) => [p, toLL(pl.x, pl.y)]));
  const linksOf = (n: NoteRecord) => vault.time.linksAt(n, cursor);
  const via = (path: string): string | undefined => {
    if (pos.has(path)) return path;
    const n = vault.get(path);
    const pl = n ? vault.time.placeAt(n, cursor) : undefined;
    if (!pl || (cursor !== null && n && !vault.time.exists(n, cursor))) return undefined;
    for (const sp of vault.spaceChain(pl.space).reverse()) {
      const a = vault.anchorNote(sp);
      if (a && pos.has(a.path)) return a.path;
    }
    return undefined;
  };
  type Link = NoteRecord["links"][number];
  const wanted = (l: Link) => (l.embed ? ls.embeds : l.source === "body" ? ls.body : ls.properties);
  const edgeOf = (n: NoteRecord, l: Link, target: string): Edge => {
    if (l.source.startsWith("property:")) {
      const key = l.source.slice(9);
      const f = vault.schemas.field(n.type, key);
      return { a: n.path, b: target, relation: f?.relation ?? key, color: f?.line?.color ?? "#9ecbff", dash: f?.line?.dash ?? false, arrow: !f?.symmetric, weight: 1.8, source: l.source };
    }
    return { a: n.path, b: target, relation: l.embed ? "embeds" : "links to", color: "#ced4da", dash: false, arrow: false, weight: 1.1, line: l.line, source: l.source };
  };

  // which notes' links to draw
  let focus: Set<string> | null = null;
  if (ls.mode !== "all") {
    focus = new Set(selected ? [selected] : []);
    if (ls.mode === "neighborhood" && selected) {
      let frontier = [selected];
      for (let h = 0; h < ls.hops; h++) {
        const next: string[] = [];
        for (const p0 of frontier) {
          const n = vault.get(p0);
          const nbrs = [...(n ? linksOf(n).filter(wanted).map((l) => vault.resolve(l.target)) : []), ...vault.backlinks(p0).map((b) => b.path)];
          for (const q of nbrs) if (q && !focus.has(q)) { focus.add(q); next.push(q); }
        }
        frontier = next;
      }
    }
  }
  const edges: Edge[] = [];
  const seen = new Set<string>();
  const offMap = new Set<string>();
  const consider = (n: NoteRecord) => {
    for (const l of linksOf(n)) {
      if (!wanted(l) || edges.length > 5000) continue;
      const t = vault.resolve(l.target);
      if (!t || t === n.path) continue;
      const a = via(n.path), b = via(t);
      if (!a) continue;
      if (!b) { if (n.path === selected) offMap.add(vault.get(t)?.title ?? t); continue; }
      if (a === b) continue;
      const e = edgeOf(n, l, t);
      const k = [a, b].sort().join("|") + "|" + e.relation;
      if (seen.has(k)) continue;
      seen.add(k);
      edges.push({ ...e, a, b });
    }
  };
  const sources = focus ? [...focus].map((x) => vault.get(x)).filter((x): x is NoteRecord => !!x) : visible;
  for (const n of sources) consider(n);
  if (selected && focus) for (const b of vault.backlinks(selected)) if (!focus.has(b.path) && (cursor === null || vault.time.exists(b, cursor))) consider(b);   // links *to* it
  if (selected) for (const b of vault.backlinks(selected)) if (!via(b.path)) offMap.add(b.title);

  for (const e of edges) {
    const touches = e.a === selected || e.b === selected;
    const pts = curve(pos.get(e.a)!, pos.get(e.b)!);
    const color = touches && e.color === "#ced4da" ? "#ffd166" : e.color;
    const line = L.polyline(pts, {
      renderer: s.renderer, color, weight: touches ? e.weight + 1 : e.weight, opacity: touches || ls.mode !== "all" ? 0.95 : 0.55,
      dashArray: e.dash ? "6 5" : undefined, interactive: true, bubblingMouseEvents: false,
    });
    const ta = vault.get(e.a)?.title ?? e.a, tb = vault.get(e.b)?.title ?? e.b;
    const where = e.line !== undefined ? ` (line ${e.line + 1})` : e.source.startsWith("property:") ? ` (${e.source.slice(9)})` : "";
    line.bindTooltip(`${ta} — ${e.relation} → ${tb}${where}`, { sticky: true, className: "wb-tip" });
    line.on("click", () => open(e.a));
    line.addTo(s.links);
    if (e.arrow) arrowHead(s, pts, color, touches).addTo(s.links);
  }
  if (offMap.size && selected && pos.has(selected)) {
    const names = [...offMap];
    L.marker(pos.get(selected)!, {
      interactive: true, keyboard: false,
      icon: L.divIcon({ className: "wb-offmap", html: `+${names.length} off-map`, iconSize: undefined as any, iconAnchor: [-14, 28] }),
      title: "Linked notes not on this map: " + names.join(", "),
    }).addTo(s.links);
  }
}

function arrowHead(s: MapState, pts: L.LatLng[], color: string, big: boolean): L.Polygon {
  const i = Math.round(pts.length * 0.6);
  const pa = s.map.latLngToLayerPoint(pts[i - 1]), pb = s.map.latLngToLayerPoint(pts[i]);
  const ang = Math.atan2(pb.y - pa.y, pb.x - pa.x), size = big ? 10 : 8;
  const corner = (d: number) => s.map.layerPointToLatLng(L.point(pb.x - size * Math.cos(ang + d), pb.y - size * Math.sin(ang + d)));
  return L.polygon([pts[i], corner(-0.45), corner(0.45)], { renderer: s.renderer, color, fillColor: color, fillOpacity: 1, weight: 1, interactive: false });
}

/** A gently curved line, so links between the same notes in both directions (or parallel ones) stay apart. */
function curve(a: L.LatLng, b: L.LatLng): L.LatLng[] {
  const A = { x: a.lng, y: -a.lat }, B = { x: b.lng, y: -b.lat };
  const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy);
  if (!len) return [a, b];
  const k = 0.12 * len;
  const cx = (A.x + B.x) / 2 - (dy / len) * k, cy = (A.y + B.y) / 2 + (dx / len) * k;
  const out: L.LatLng[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, u = 1 - t;
    out.push(toLL(u * u * A.x + 2 * u * t * cx + t * t * B.x, u * u * A.y + 2 * u * t * cy + t * t * B.y));
  }
  return out;
}

/**
 * History renderers that aren't plain markers: journeys drawn along their stops with the travelers
 * moving, the party's route across sessions, and the places a treaty changes flashing at its date.
 */
function drawHistory(s: MapState, vault: Vault, space: string, cursor: Cursor, lingerFn: (n: NoteRecord) => number, pos: Map<string, Place>,
  f: { match: ((n: NoteRecord) => boolean) | null; filterMode: "hide" | "dim"; hidden: Set<string>; selected: string | null; styleOf: (t: string) => TypeStyle; openOnly?: boolean; portalLinks?: boolean },
  open: (path: string) => void) {
  s.history.clearLayers();
  const time = vault.time;
  const where = (target: string): Place | undefined => {
    const p = vault.resolve(target);
    const n = p ? vault.get(p) : undefined;
    const pl = n ? pos.get(n.path) ?? time.placeAt(n, cursor) : undefined;
    return pl && pl.space === space ? pl : undefined;
  };
  const token = (ll: L.LatLng, color: string, tip: string, path: string, big = false) =>
    new IconMarker(ll, { renderer: s.renderer, radius: big ? 7 : 6, color: "#ffffff", weight: 2, fillColor: color, fillOpacity: 1, bubblingMouseEvents: false })
      .bindTooltip(tip, { direction: "top", offset: [0, -8], className: "wb-tip" })
      .on("click", (e: L.LeafletMouseEvent) => {
        // a place under the travelers wins; once it is open, the next click reaches the journey
        const under = [...s.markers].find(([, m]) => s.map.latLngToContainerPoint(m.getLatLng()).distanceTo(e.containerPoint) <= m.getRadius() + 2)?.[0];
        open(under && under !== f.selected ? under : path);
      }).addTo(s.history);

  // portals with both ends on this map: a line between them
  for (const n of portals(vault)) {
    if (!(f.portalLinks || n.path === f.selected) || f.hidden.has(n.type) || !pos.has(n.path)) continue;
    if (f.match && !f.match(n) && f.filterMode === "hide" && n.path !== f.selected) continue;
    const p = portalAt(vault, n, cursor);
    if (f.openOnly && n.path !== f.selected && p.state !== "open" && p.state !== "needs") continue;
    if (!p.near || !p.far || p.far.space !== space || p.near.space !== space) continue;
    const shut = p.state !== "open" && p.state !== "needs";
    const tip = document.createElement("span");
    tip.textContent = `${n.title} ${portalLeads(vault, n, cursor)}`;
    L.polyline([toLL(p.near.x, p.near.y), toLL(p.far.x, p.far.y)], { renderer: s.renderer, color: "#d8b4fe", weight: 2, opacity: shut ? 0.35 : 0.9, dashArray: "8 6", interactive: true, bubblingMouseEvents: false })
      .bindTooltip(tip, { sticky: true, className: "wb-tip" }).on("click", () => open(n.path)).addTo(s.history).bringToBack();
  }

  for (const n of vault.notes.values()) {
    const kind = rendererOf(vault, n.type);
    if (kind === "path" && vault.schemas.isA(n.type, "journey")) {
      if (f.hidden.has(n.type)) continue;
      const ok = !f.match || f.match(n);
      if (!ok && f.filterMode === "hide" && n.path !== f.selected) continue;
      const linger = lingerFn(n);
      if (cursor !== null && !time.exists(n, cursor, linger)) continue;
      const color = f.styleOf(n.type).color, sel = n.path === f.selected;
      const alpha = time.alpha(n, cursor, linger) * (ok ? 1 : 0.3);
      // each stretch on this map by itself: between them it is on another map
      const { pieces } = journeyPath(vault, n, cursor, (x) => { const p = pos.get(x.path); return p && !p.echo ? p : time.placeAt(x, cursor); });
      pieces.forEach((piece, i) => {
        if (piece.space !== space || pieces.length === 1 && piece.pts.length < 2) return;
        const lls = piece.pts.map((p) => toLL(p.x, p.y)), days = piece.pts.map((p) => p.day);
        const line = (at: L.LatLng[], o: L.PolylineOptions) => L.polyline(at, { renderer: s.renderer, color, interactive: true, bubblingMouseEvents: false, ...o })
          .bindTooltip(`${n.title} · ${spanLabel(vault, n)}`, { sticky: true, className: "wb-tip" }).on("click", () => open(n.path)).addTo(s.history).bringToBack();   // under the markers: a route mustn't swallow clicks on the places it passes
        if (lls.length > 1) line(lls, { weight: sel ? 3 : 2, opacity: 0.35 * alpha, dashArray: "4 6" });
        const prog = routeProgress(days, cursor);
        if (!prog) return;
        const a = lls[prog.leg], b = lls[Math.min(prog.leg + 1, lls.length - 1)];
        const here = L.latLng(a.lat + (b.lat - a.lat) * prog.f, a.lng + (b.lng - a.lng) * prog.f);
        if (lls.length > 1) line([...lls.slice(0, prog.leg + 1), here], { weight: sel ? 4 : 3, opacity: 0.95 * alpha });
        const next = pieces[i + 1]?.pts.find((p) => p.day !== undefined)?.day;
        const left = i < pieces.length - 1 && (cursor === null || next === undefined || cursor >= next);   // the travelers have gone on to another map
        // after the journey only its fading line stays: the travelers are where their own notes say
        const ended = cursor !== null && !time.exists(n, cursor) && !days.some((d) => d !== undefined && d >= cursor);
        if (alpha > 0.5 && !left && !ended) {
          const travelers = (Array.isArray(n.data.travelers) ? n.data.travelers : []).map((x) => String(x).replace(/^\[\[|\]\]$/g, "").split("|")[0]);
          token(here, color, `${travelers.length ? travelers.join(", ") : n.title}${cursor !== null ? " · " + vault.calendars.format(cursor) : ""}`, n.path);
        }
      });
    }
    if (kind === "change" && cursor !== null) {
      const nt = time.noteTime(n);
      const len = Math.max(1, lingerFn(n) * 0.35), age = cursor - nt.from;
      if (age < 0 || age > len) continue;
      const q = 1 - age / len;
      const affects = Array.isArray(n.data.affects) ? n.data.affects : n.data.affects ? [n.data.affects] : [];
      for (const a of affects) {
        const pl = typeof a === "string" ? where(a.replace(/^\[\[|\]\]$/g, "").split("|")[0]) : undefined;
        if (!pl) continue;
        L.circleMarker(toLL(pl.x, pl.y), { renderer: s.renderer, radius: 16 + (1 - q) * 14, color: f.styleOf(n.type).color, weight: 2.5, opacity: q, fill: false, dashArray: "5 4", interactive: false }).addTo(s.history);
      }
    }
  }

  // the party's route: places of the sessions played so far, in order
  const sessions = time.sessions(vault.notes.values()).filter((n) => n.data.flashback !== true && (cursor === null || time.noteTime(n).from <= cursor));
  const route: { ll: L.LatLng; session: NoteRecord }[][] = [[]];   // in stretches: cut where they go to another map
  let away = false;
  for (const ses of sessions) {
    for (const pl of Array.isArray(ses.data.places) ? ses.data.places : []) {
      const path = typeof pl === "string" ? vault.resolve(pl.replace(/^\[\[|\]\]$/g, "").split("|")[0]) : undefined, n = path ? vault.get(path) : undefined;
      const w = n && where(n.path);
      if (!w) {
        const at = n && time.placeAt(n, cursor);
        if (at && at.space !== space) { if (route.at(-1)!.length) route.push([]); away = planeOf(vault, n, cursor) !== planeOfSpace(vault, space); }
        continue;
      }
      away = false;
      const ll = toLL(w.x, w.y);
      if (!route.at(-1)!.at(-1)?.ll.equals(ll)) route.at(-1)!.push({ ll, session: ses });
    }
  }
  const stretches = route.filter((x) => x.length);
  if (stretches.length && !f.hidden.has("session")) {
    for (const x of stretches) if (x.length > 1) L.polyline(x.map((r) => r.ll), { renderer: s.renderer, color: "#ffd166", weight: 2.5, opacity: 0.85, dashArray: "1 6", lineCap: "round", interactive: false }).addTo(s.history);
    const last = stretches.at(-1)!.at(-1)!;
    if (!away) token(last.ll, "#ffd166", `The party · after ${last.session.title}`, last.session.path, true);
  }
}
