import L from "leaflet";
import type { ArtDoc, ArtItem, Box, MultiPoly, Pt } from "@worldbuilder/core";
import { toLL } from "./mapcoords.ts";

/** Screen transform: space units -> canvas pixels. */
export interface View { ox: number; oy: number; scale: number }
const sx = (v: View, x: number) => (x - v.ox) * v.scale;
const sy = (v: View, y: number) => (y - v.oy) * v.scale;

// ---------- terrain patterns (generated once, screen-space) ----------

const patterns = new Map<string, HTMLCanvasElement>();
function patternTile(kind: string): HTMLCanvasElement {
  const hit = patterns.get(kind);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = c.height = 24;
  const g = c.getContext("2d")!;
  g.lineWidth = 1.2; g.lineCap = "round";
  const col: Record<string, [string, string]> = {
    forest: ["#4f7a3a", "#2f4f24"], hills: ["#b59d6b", "#7a6543"], desert: ["#e3cf93", "#b89d5a"],
    swamp: ["#7d8f5a", "#4c5b33"], tundra: ["#dfe6e8", "#9aa8ad"], farmland: ["#c8c27a", "#958e4c"],
  };
  const [fill, ink] = col[kind] ?? ["#999", "#555"];
  g.fillStyle = fill; g.fillRect(0, 0, 24, 24);
  g.strokeStyle = ink; g.fillStyle = ink;
  const tree = (x: number, y: number) => { g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x + 3.5, y + 2); g.lineTo(x - 3.5, y + 2); g.closePath(); g.fill(); g.fillRect(x - 0.6, y + 2, 1.2, 2); };
  switch (kind) {
    case "forest": tree(6, 7); tree(18, 9); tree(12, 19); break;
    case "hills": for (const [x, y] of [[6, 9], [17, 18]]) { g.beginPath(); g.arc(x, y + 3, 5, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); } break;
    case "desert": for (const [x, y] of [[4, 5], [14, 9], [8, 16], [19, 20], [21, 3]]) { g.beginPath(); g.arc(x, y, 0.9, 0, 7); g.fill(); } break;
    case "swamp": for (const [x, y] of [[3, 6], [12, 13], [5, 20], [15, 3]]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + 7, y); g.stroke(); g.beginPath(); g.moveTo(x + 3.5, y); g.lineTo(x + 3.5, y - 3); g.stroke(); } break;
    case "tundra": for (const [x, y] of [[6, 6], [18, 16]]) { g.beginPath(); g.moveTo(x - 2, y); g.lineTo(x + 2, y); g.moveTo(x, y - 2); g.lineTo(x, y + 2); g.stroke(); } break;
    case "farmland": for (let y = 3; y < 24; y += 6) { g.beginPath(); g.moveTo(0, y); g.lineTo(24, y); g.stroke(); } break;
  }
  patterns.set(kind, c);
  return c;
}

// ---------- stamps ----------

/** Built-in symbols, drawn at size `s` (pixels) centred on x, y. A world can override them with images. */
function drawStamp(g: CanvasRenderingContext2D, symbol: string, x: number, y: number, s: number, img?: CanvasImageSource | null) {
  if (img) { g.drawImage(img, x - s / 2, y - s / 2, s, s); return; }
  const h = s / 2;
  g.lineJoin = "round"; g.lineCap = "round";
  g.lineWidth = Math.max(0.8, s / 14);
  g.strokeStyle = "#3a2f22";
  switch (symbol) {
    case "mountain": case "peak": case "volcano": {
      g.beginPath(); g.moveTo(x - h, y + h * 0.6); g.lineTo(x - h * 0.1, y - h * 0.8); g.lineTo(x + h, y + h * 0.6); g.closePath();
      g.fillStyle = "#d9cdb0"; g.fill();
      // shaded side
      g.beginPath(); g.moveTo(x - h * 0.1, y - h * 0.8); g.lineTo(x + h, y + h * 0.6); g.lineTo(x + h * 0.15, y + h * 0.6); g.closePath();
      g.fillStyle = "#a8987a"; g.fill();
      g.beginPath(); g.moveTo(x - h, y + h * 0.6); g.lineTo(x - h * 0.1, y - h * 0.8); g.lineTo(x + h, y + h * 0.6); g.stroke();
      if (symbol === "peak") { g.beginPath(); g.moveTo(x - h * 0.35, y - h * 0.3); g.lineTo(x - h * 0.1, y - h * 0.8); g.lineTo(x + h * 0.2, y - h * 0.35); g.fillStyle = "#fff"; g.fill(); }
      if (symbol === "volcano") { g.fillStyle = "#c0392b"; g.beginPath(); g.arc(x - h * 0.1, y - h * 0.85, h * 0.18, 0, 7); g.fill(); }
      break;
    }
    case "hill": g.beginPath(); g.arc(x, y + h * 0.4, h * 0.8, Math.PI, 0); g.fillStyle = "#c2b085"; g.fill(); g.stroke(); break;
    case "tree": case "palm":
      g.fillStyle = "#4f7a3a"; g.beginPath(); g.arc(x, y - h * 0.2, h * 0.6, 0, 7); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(x, y + h * 0.4); g.lineTo(x, y + h * 0.9); g.stroke(); break;
    case "pine":
      g.fillStyle = "#2f5d3a"; g.beginPath(); g.moveTo(x, y - h); g.lineTo(x + h * 0.55, y + h * 0.5); g.lineTo(x - h * 0.55, y + h * 0.5); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(x, y + h * 0.5); g.lineTo(x, y + h * 0.9); g.stroke(); break;
    case "ruin":
      g.fillStyle = "#b8ab92";
      g.fillRect(x - h * 0.7, y - h * 0.1, h * 0.35, h * 0.8); g.strokeRect(x - h * 0.7, y - h * 0.1, h * 0.35, h * 0.8);
      g.fillRect(x + h * 0.2, y - h * 0.6, h * 0.35, h * 1.3); g.strokeRect(x + h * 0.2, y - h * 0.6, h * 0.35, h * 1.3);
      g.beginPath(); g.moveTo(x - h * 0.9, y + h * 0.7); g.lineTo(x + h * 0.9, y + h * 0.7); g.stroke(); break;
    case "tower":
      g.fillStyle = "#cfc3a8"; g.beginPath(); g.rect(x - h * 0.3, y - h * 0.6, h * 0.6, h * 1.4); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(x - h * 0.45, y - h * 0.6); g.lineTo(x, y - h); g.lineTo(x + h * 0.45, y - h * 0.6); g.closePath(); g.fillStyle = "#8b3a2f"; g.fill(); g.stroke(); break;
    case "village":
      for (const dx of [-0.45, 0.35]) { const cx = x + dx * h; g.fillStyle = "#d8c9a3"; g.fillRect(cx - h * 0.25, y - h * 0.1, h * 0.5, h * 0.5); g.strokeRect(cx - h * 0.25, y - h * 0.1, h * 0.5, h * 0.5); g.beginPath(); g.moveTo(cx - h * 0.32, y - h * 0.1); g.lineTo(cx, y - h * 0.45); g.lineTo(cx + h * 0.32, y - h * 0.1); g.closePath(); g.fillStyle = "#8b3a2f"; g.fill(); g.stroke(); }
      break;
    case "cave":
      g.fillStyle = "#a8987a"; g.beginPath(); g.arc(x, y + h * 0.5, h * 0.8, Math.PI, 0); g.fill(); g.stroke();
      g.fillStyle = "#2b241b"; g.beginPath(); g.arc(x, y + h * 0.5, h * 0.35, Math.PI, 0); g.fill(); break;
    default:
      g.fillStyle = "#3a2f22"; g.beginPath(); g.arc(x, y, h * 0.3, 0, 7); g.fill();
  }
}

// ---------- drawing ----------

function pathPolys(g: CanvasRenderingContext2D, v: View, polys: MultiPoly) {
  g.beginPath();
  for (const p of polys) for (const r of p) {
    r.forEach((q, k) => (k ? g.lineTo(sx(v, q[0]), sy(v, q[1])) : g.moveTo(sx(v, q[0]), sy(v, q[1]))));
    g.closePath();
  }
}

export interface DrawOpts {
  /** A whole layer being dragged: drawn moved by (dx, dy) until the move is saved. */
  shift?: { layerId: string; dx: number; dy: number } | null;
  /** The map's extent, filled with water when there is land. */
  extent?: Box;
  /** Show reference images (only while editing). */
  references: boolean;
  images: Map<string, HTMLImageElement>;
  stamps: (symbol: string) => CanvasImageSource | null;
  /** Item to highlight. */
  selected?: { layerId: string; index: number } | null;
  /** Image to outline (image tool). */
  imageSelected?: string | null;
}

export function drawArt(g: CanvasRenderingContext2D, doc: ArtDoc, v: View, o: DrawOpts, imgUrl: (src: string) => string | undefined, layersOnly = false) {
  const hasLand = doc.layers.some((l) => l.kind === "land" && l.visible && l.items.length);
  if (hasLand && o.extent && !layersOnly) {
    g.fillStyle = doc.style.water;
    const [[x0, y0], [x1, y1]] = o.extent;
    g.fillRect(sx(v, x0), sy(v, y0), (x1 - x0) * v.scale, (y1 - y0) * v.scale);
  }
  if (!layersOnly) drawImages(g, doc, v, o, imgUrl, "background");
  for (const l of doc.layers) {
    if (!l.visible) continue;
    g.save();
    g.globalAlpha = l.opacity;
    // a layer being dragged is drawn shifted (moving the view the other way)
    const lv = o.shift?.layerId === l.id ? { ...v, ox: v.ox - o.shift.dx, oy: v.oy - o.shift.dy } : v;
    l.items.forEach((it, k) => drawItem(g, doc, l.kind, it, lv, o, o.selected?.layerId === l.id && o.selected.index === k));
    g.restore();
  }
  if (o.references && !layersOnly) drawImages(g, doc, v, o, imgUrl, "reference");
}

function drawImages(g: CanvasRenderingContext2D, doc: ArtDoc, v: View, o: DrawOpts, imgUrl: (src: string) => string | undefined, role: "background" | "reference") {
  for (const im of doc.images) {
    if (im.role !== role || im.hidden) continue;
    const url = imgUrl(im.src);
    const el = url ? o.images.get(url) : undefined;
    const [[x0, y0], [x1, y1]] = im.bounds;
    if (el?.complete && el.naturalWidth) {
      g.save(); g.globalAlpha = im.opacity;
      g.drawImage(el, sx(v, x0), sy(v, y0), (x1 - x0) * v.scale, (y1 - y0) * v.scale);
      g.restore();
    }
    if (o.imageSelected === im.id) {
      g.save(); g.strokeStyle = "#ffd166"; g.lineWidth = 1.5; g.setLineDash([6, 4]);
      g.strokeRect(sx(v, x0), sy(v, y0), (x1 - x0) * v.scale, (y1 - y0) * v.scale);
      g.setLineDash([]); g.fillStyle = "#ffd166";
      g.fillRect(sx(v, x1) - 5, sy(v, y1) - 5, 10, 10);   // scale handle
      g.restore();
    }
  }
}

function drawItem(g: CanvasRenderingContext2D, doc: ArtDoc, kind: string, it: ArtItem, v: View, o: DrawOpts, sel: boolean) {
  const px = (u: number, min = 0) => Math.max(min, u * v.scale);
  switch (it.kind) {
    case "area": {
      if (kind === "land") {
        // shoreline: soft rings in the water, then the land and a coast line
        if (doc.style.shoreline) {
          g.save();
          for (const [w, a] of [[14, 0.07], [8, 0.1], [3.5, 0.16]] as const) {
            pathPolys(g, v, it.polys); g.lineWidth = w; g.strokeStyle = `rgba(255,255,255,${a})`; g.stroke();
          }
          g.restore();
        }
        pathPolys(g, v, it.polys);
        g.fillStyle = doc.style.land; g.fill("evenodd");
        g.lineWidth = 1.3; g.strokeStyle = doc.style.coast; g.stroke();
      } else {
        pathPolys(g, v, it.polys);
        const pat = g.createPattern(patternTile(it.terrain ?? "forest"), "repeat");
        g.save(); g.globalAlpha *= 0.85; g.fillStyle = pat ?? "#6a8"; g.fill("evenodd"); g.restore();
      }
      break;
    }
    case "river": {
      const l = it.line, total = l.reduce((s, q, k) => s + (k ? Math.hypot(q[0] - l[k - 1][0], q[1] - l[k - 1][1]) : 0), 0) || 1;
      let run = 0;
      g.strokeStyle = sel ? "#ffd166" : "#3b6e99"; g.lineCap = "round";
      for (let k = 1; k < l.length; k++) {
        const d = Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1]);
        const f = (run + d / 2) / total;
        g.lineWidth = px(it.width[0] + (it.width[1] - it.width[0]) * f, 1);
        g.beginPath(); g.moveTo(sx(v, l[k - 1][0]), sy(v, l[k - 1][1])); g.lineTo(sx(v, l[k][0]), sy(v, l[k][1])); g.stroke();
        run += d;
      }
      break;
    }
    case "road": {
      g.beginPath();
      it.line.forEach((q, k) => (k ? g.lineTo(sx(v, q[0]), sy(v, q[1])) : g.moveTo(sx(v, q[0]), sy(v, q[1]))));
      g.lineCap = "round"; g.lineJoin = "round";
      if (it.style === "road") { g.setLineDash([]); g.lineWidth = 2.4; g.strokeStyle = sel ? "#ffd166" : "#6b4f2a"; }
      else if (it.style === "trail") { g.setLineDash([5, 4]); g.lineWidth = 1.6; g.strokeStyle = sel ? "#ffd166" : "#6b4f2a"; }
      else { g.setLineDash([8, 6]); g.lineWidth = 1.6; g.strokeStyle = sel ? "#ffd166" : "rgba(220,235,255,0.75)"; }
      g.stroke(); g.setLineDash([]);
      break;
    }
    case "stamp": {
      const s = px(it.size, 3);
      if (s < 2.5) break;
      drawStamp(g, it.symbol, sx(v, it.at[0]), sy(v, it.at[1]), s, o.stamps(it.symbol));
      if (sel) { g.strokeStyle = "#ffd166"; g.lineWidth = 1.5; g.strokeRect(sx(v, it.at[0]) - s / 2 - 2, sy(v, it.at[1]) - s / 2 - 2, s + 4, s + 4); }
      break;
    }
    case "label": {
      const size = px(it.size, 0);
      if (size < 6) break;
      g.save();
      g.translate(sx(v, it.at[0]), sy(v, it.at[1]));
      if (it.angle) g.rotate((it.angle * Math.PI) / 180);
      g.font = `italic ${size}px Georgia, 'Times New Roman', serif`;
      g.textAlign = "center"; g.textBaseline = "middle";
      (g as any).letterSpacing = `${Math.round(size * 0.15)}px`;
      g.lineWidth = Math.max(2, size / 5); g.strokeStyle = "rgba(255,255,255,0.55)"; g.strokeText(it.text, 0, 0);
      g.fillStyle = sel ? "#b8860b" : it.color ?? "#2c3e50"; g.fillText(it.text, 0, 0);
      g.restore();
      break;
    }
  }
}

// ---------- the Leaflet layer ----------

/**
 * Map art on its own canvas, under the grid and markers. When zoomed out, a raster of the whole
 * art is drawn instead of the vectors (made in the background after edits), so panning stays fast.
 */
export const ArtLayer = L.Layer.extend({
  initialize(this: any) {
    this._doc = null; this._opts = null; this._raster = null; this._rasterTimer = 0; this._imgs = new Map<string, HTMLImageElement>();
    this._preview = null; this._shift = null;
  },
  onAdd(this: any, map: L.Map) {
    this._map = map;
    const pane = map.getPane("wbArt") ?? map.createPane("wbArt");
    pane.style.zIndex = "200"; pane.style.pointerEvents = "none";
    this._canvas = L.DomUtil.create("canvas", "wb-art leaflet-zoom-animated", pane);
    map.on("moveend zoomend resize viewreset", this._redraw, this);
    map.on("zoomanim", this._animZoom, this);
    map.on("zoom", this._onZoom, this);
    this._redraw();
    return this;
  },
  onRemove(this: any, map: L.Map) {
    map.off("moveend zoomend resize viewreset", this._redraw, this);
    map.off("zoomanim", this._animZoom, this);
    map.off("zoom", this._onZoom, this);
    L.DomUtil.remove(this._canvas);
    clearTimeout(this._rasterTimer);
    return this;
  },
  // while zooming, scale the last frame with CSS (as Leaflet's own canvas layers do), then redraw at zoomend
  _onZoom(this: any) { const m = this._map as L.Map; this._animZoom({ center: m.getCenter(), zoom: m.getZoom() }); },
  _animZoom(this: any, e: { center: L.LatLng; zoom: number }) {
    const map = this._map as any;
    if (!this._center || !this._canvas) return;
    const scale = map.getZoomScale(e.zoom, this._zoom);
    const viewHalf = map.getSize().multiplyBy(1);   // half a screen of padding each side: 0.5 + 0.5
    const centerPoint = map.project(this._center, e.zoom);
    const offset = viewHalf.multiplyBy(-scale).add(centerPoint).subtract(map._getNewPixelOrigin(e.center, e.zoom));
    L.DomUtil.setTransform(this._canvas, offset, scale);
  },
  /** New art or options. `changed`: the art itself changed (the raster is rebuilt). */
  setArt(this: any, doc: ArtDoc | null, opts: DrawOpts & { imgUrl: (src: string) => string | undefined; extent?: Box }, changed: boolean) {
    this._doc = doc; this._opts = opts;
    // load images the art uses
    for (const im of doc?.images ?? []) {
      const url = opts.imgUrl(im.src);
      if (url && !this._imgs.has(url)) {
        const el = new Image();
        el.onload = () => { this._raster = null; this._redraw(); this._scheduleRaster(); };
        el.src = url;
        this._imgs.set(url, el);
      }
    }
    opts.images = this._imgs;
    if (changed) { this._raster = null; this._scheduleRaster(); }
    this._redraw();
  },
  /** A stroke being drawn, shown on top until it is committed. */
  setPreview(this: any, f: ((g: CanvasRenderingContext2D, v: View) => void) | null) { this._preview = f; this._redraw(); },
  /** A whole layer being dragged (Ctrl+Alt+drag), or null when it is done. */
  setShift(this: any, s: { layerId: string; dx: number; dy: number } | null) { this._shift = s; this._redraw(); },
  images(this: any): Map<string, HTMLImageElement> { return this._imgs; },
  _view(this: any): { v: View; w: number; h: number; tl: L.Point } {
    const map = this._map as L.Map;
    // half a screen of padding on each side, so panning doesn't reveal blank edges before moveend
    const size = map.getSize(), px = Math.round(size.x / 2), py = Math.round(size.y / 2);
    const tl = map.containerPointToLayerPoint([-px, -py]);
    const nw = map.containerPointToLatLng([-px, -py]);
    const scale = 2 ** map.getZoom();
    return { v: { ox: nw.lng, oy: -nw.lat, scale }, w: size.x + 2 * px, h: size.y + 2 * py, tl };
  },
  _scheduleRaster(this: any) {
    clearTimeout(this._rasterTimer);
    this._rasterTimer = setTimeout(() => this._makeRaster(), 400);
  },
  /** One bitmap of the whole art, at most 4096 px on its long side. */
  _makeRaster(this: any) {
    const doc = this._doc as ArtDoc | null, o = this._opts;
    const ext = o?.extent as Box | undefined;
    if (!doc || !ext) return;
    const w = ext[1][0] - ext[0][0], h = ext[1][1] - ext[0][1];
    if (!(w > 0 && h > 0)) return;
    const scale = Math.min(4096 / w, 4096 / h);
    const c = document.createElement("canvas");
    c.width = Math.ceil(w * scale); c.height = Math.ceil(h * scale);
    const g = c.getContext("2d")!;
    drawArt(g, doc, { ox: ext[0][0], oy: ext[0][1], scale }, { ...o, references: false, selected: null, imageSelected: null }, o.imgUrl);
    this._raster = { canvas: c, scale, ext };
    this._redraw();
  },
  _redraw(this: any) {
    const map = this._map as L.Map | undefined;
    if (!map || !this._canvas || !(map as any)._mapPane) return;   // the map was removed
    const { v, w, h, tl } = this._view();
    const c = this._canvas as HTMLCanvasElement;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr; c.height = h * dpr; c.style.width = w + "px"; c.style.height = h + "px";
    L.DomUtil.setPosition(c, tl);
    this._center = map.getCenter(); this._zoom = map.getZoom();
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const doc = this._doc as ArtDoc | null, o = this._opts;
    if (doc && o) {
      const r = this._raster;
      const editing = o.references || o.selected || o.imageSelected || this._shift;
      if (r && v.scale <= r.scale && !editing) {
        // zoomed out: the cached raster
        g.imageSmoothingQuality = "high";
        g.drawImage(r.canvas, sx(v, r.ext[0][0]), sy(v, r.ext[0][1]), (r.ext[1][0] - r.ext[0][0]) * v.scale, (r.ext[1][1] - r.ext[0][1]) * v.scale);
      } else {
        drawArt(g, doc, v, this._shift ? { ...o, shift: this._shift } : o, o.imgUrl);
      }
    }
    this._preview?.(g, v);
  },
});

/** Leaflet bounds of a box in space units. */
export const boxLL = (b: Box) => L.latLngBounds(toLL(b[0][0], b[0][1]), toLL(b[1][0], b[1][1]));
export type { Pt };
