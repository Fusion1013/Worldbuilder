/**
 * Tracing from pictures (MAP-EDITOR.md §8.5): the magic wand on reference images (and the map's
 * background image), and Fill from art. The image is never read as data: only the traced copy is.
 */
import { artAreaAt, clipToBounds, intersection, magicWand, paintFeature, type Box, type MultiPoly, type Pixels, type Pt } from "@worldbuilder/core";
import { activeNote, areaOf, maskArea, neighboursOf, writePaint } from "./layers.ts";
import type { ToolCtx, ToolImpl } from "./tool.ts";
import { addSketch, sketching } from "./sketches.ts";

const GOLD = "#ffd166";

/** An image placed on the map: an art image, or the map note's own background. */
export interface PlacedImage { id: string; name: string; url: string; bounds: Box; role: "reference" | "background" }

/** Images under the map, topmost first: art images (references included), then the map's own. */
export function imagesOf(c: ToolCtx): PlacedImage[] {
  const out: PlacedImage[] = [];
  for (const im of [...c.doc.images].reverse()) {
    if (im.hidden) continue;
    const a = c.vault.resolveAsset(im.src);
    const url = a ? c.vault.assetUrl(a) : undefined;
    if (url) out.push({ id: im.id, name: (a ?? im.src).split("/").pop()!, url, bounds: im.bounds, role: im.role });
  }
  const bg = c.info?.image, b = c.info?.bounds;
  if (bg && b) {
    const a = c.vault.resolveAsset(bg);
    const url = a ? c.vault.assetUrl(a) : undefined;
    if (url) out.push({ id: "map-image", name: (a ?? bg).split("/").pop()!, url, bounds: b, role: "background" });
  }
  return out;
}

const inBox = (p: Pt, b: Box) => p[0] >= Math.min(b[0][0], b[1][0]) && p[0] <= Math.max(b[0][0], b[1][0]) && p[1] >= Math.min(b[0][1], b[1][1]) && p[1] <= Math.max(b[0][1], b[1][1]);
export const imageAt = (c: ToolCtx, p: Pt) => imagesOf(c).find((im) => inBox(p, im.bounds)) ?? null;

// ---- pixels, loaded once per image
const pixels = new Map<string, Pixels | null>();
const loading = new Map<string, Promise<Pixels | null>>();
/** The image's pixels, or null if it can't be read (still loading: undefined). */
export function pixelsNow(url: string): Pixels | null | undefined { return pixels.has(url) ? pixels.get(url)! : undefined; }
export function loadPixels(url: string): Promise<Pixels | null> {
  if (pixels.has(url)) return Promise.resolve(pixels.get(url)!);
  if (!loading.has(url)) loading.set(url, new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const cv = document.createElement("canvas");
        cv.width = img.naturalWidth; cv.height = img.naturalHeight;
        const g = cv.getContext("2d", { willReadFrequently: true })!;
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, cv.width, cv.height);
        const px: Pixels = { width: d.width, height: d.height, data: d.data };
        pixels.set(url, px); resolve(px);
      } catch { pixels.set(url, null); resolve(null); }   // a picture the browser won't let us read
    };
    img.onerror = () => { pixels.set(url, null); resolve(null); };
    img.src = url;
  }));
  return loading.get(url)!;
}

export interface WandHover { at: Pt; px: { x: number; y: number }; image: string; polys: MultiPoly; edge: boolean; ms: number; error?: string }

/** What the wand would trace at a point (in space units, clipped to the image and the mask). */
export function traceAt(c: ToolCtx, at: Pt): WandHover | null {
  const im = imageAt(c, at);
  if (!im) return null;
  const px = pixelsNow(im.url);
  const base = { at, px: c.pxOf(at), image: im.name };
  if (px === undefined) { void loadPixels(im.url).then(() => c.refresh()); return { ...base, polys: [], edge: false, ms: 0, error: "loading the image…" }; }
  if (px === null) return { ...base, polys: [], edge: false, ms: 0, error: `${im.name} can't be read (the browser blocks reading its pixels)` };
  const o = c.session.wand;
  const r = magicWand(px, im.bounds, at, { tolerance: o.tolerance, contiguous: o.contiguous, intoLines: o.intoLines ? 1 : 0 });
  let polys = clipToBounds(r.polys, im.bounds);
  const mask = maskArea(c).area;
  if (mask) polys = intersection(polys, mask);
  return { ...base, polys, edge: r.edge, ms: r.ms };
}

let hoverTimer: ReturnType<typeof setTimeout> | null = null;

export const wandTool: ToolImpl = {
  down() { return false; },   // a drag pans
  move(e, c) {
    c.session.lastPt = e.pt;
    const h = c.session.wand.hover;
    if (h && Math.hypot(h.px.x - e.px.x, h.px.y - e.px.y) < 3) return;
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => { hoverTimer = null; try { c.session.wand.hover = traceAt(c, e.pt); } catch { c.session.wand.hover = null; } c.refresh(); }, 120);
  },
  click(e, c) {
    if (sketching(c)) {
      void (async () => {
        const im = imageAt(c, e.pt);
        if (!im) { c.status("There is no image here to trace", "error"); return; }
        await loadPixels(im.url);
        const h = traceAt(c, e.pt);
        if (!h || h.error || !h.polys.length) { c.status(h?.error ?? "Nothing to trace there", "error"); return; }
        await addSketch(c, { kind: "area", polys: h.polys });
        c.session.wand.hover = null; c.refresh();
      })();
      return true;
    }
    const n = activeNote(c);
    if (!n) { c.status("Choose the feature to trace into: select one, or click ✎ in the Features panel", "error"); return true; }
    if (c.locked.has(n.type)) { c.status(`The ${n.type} layer is locked`, "error"); return true; }
    const im = imageAt(c, e.pt);
    if (!im) { c.status("There is no image here to trace: add a reference image in Map art (✎A → 🖼)", "error"); return true; }
    void (async () => {
      await loadPixels(im.url);
      const h = traceAt(c, e.pt);
      if (!h || h.error) { c.status(h?.error ?? "Couldn't trace here", "error"); return; }
      if (!h.polys.length) { c.status("Nothing to trace there"); return; }
      try {
        const res = paintFeature({ active: { id: n.path, shape: areaOf(c, n) }, neighbours: neighboursOf(c, n), stroke: h.polys, mode: c.session.paint.mode, op: e.alt ? "subtract" : "add" });
        if (!res.changed.size) { c.status("Nothing changed"); return; }
        await writePaint(c, res, e.alt ? "Trace out of" : "Trace");
        if (h.edge) c.status(`Traced from ${im.name}. The colour runs to the edge of the picture: the region may go on beyond it.`);
      } catch (err) { c.status(`Couldn't trace: ${err instanceof Error ? err.message : String(err)}`, "error"); }
      c.session.wand.hover = null; c.refresh();
    })();
    return true;
  },
  key(e, c) {
    const o = c.session.wand;
    if (e.key === "[" || e.key === "]") { o.tolerance = Math.max(0, Math.min(255, o.tolerance + (e.key === "]" ? 4 : -4))); o.hover = null; c.refresh(); return true; }
    return false;
  },
  hint: (c) => {
    const n = activeNote(c), h = c.session.wand.hover;
    if (sketching(c)) return `Sketching: click a colour region to trace it as a new sketch${h?.error ? " · " + h.error : ""} · [ ] tolerance (${c.session.wand.tolerance})`;
    if (!n) return "Select a feature, or click ✎ in the Features panel, to choose what to trace into";
    const what = h?.error ? h.error : h?.polys.length ? `click to add this ${h.image} region to ${n.title}${h.edge ? " (it runs to the picture's edge)" : ""}` : h ? "" : "hover over a colour region of an image";
    return `Trace into ${n.title} · ${what} · Alt subtracts · [ ] tolerance (${c.session.wand.tolerance}) · drag to pan`;
  },
  overlay(c, d) {
    const n = activeNote(c);
    const s = n ? c.vault.shapeAt(n, c.editCursor) : undefined;
    if (s && s.space === c.space && s.shape.kind === "area") d.area(s.shape.polys, { color: GOLD, weight: 2, dashArray: "6 4", fill: false });
    const h = c.session.wand.hover;
    if (h?.polys.length) d.area(h.polys, { color: GOLD, weight: 2, fillColor: GOLD, fillOpacity: 0.22 });
  },
};

/**
 * Fill from art (Alt+click with Fill): a copy of the art area under the point is added to the
 * active feature. The art is unchanged.
 */
export async function fillFromArt(c: ToolCtx, at: Pt): Promise<boolean> {
  const n = activeNote(c);
  if (!n) return false;
  const hit = artAreaAt(c.doc, at);
  if (!hit) { c.status("There is no art area (land or terrain) here to copy", "error"); return true; }
  const mask = maskArea(c).area;
  const area = mask ? intersection(hit.polys, mask) : hit.polys;
  const res = paintFeature({ active: { id: n.path, shape: areaOf(c, n) }, neighbours: neighboursOf(c, n), stroke: area, mode: c.session.paint.mode === "overlap" ? "overlap" : c.session.paint.mode, op: "add" });
  if (!res.changed.size) { c.status("Nothing changed"); return true; }
  await writePaint(c, res, `Fill from art (${hit.terrain ?? hit.layer.toLowerCase()})`);
  return true;
}
