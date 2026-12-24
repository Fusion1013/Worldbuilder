import { useMemo } from "react";
import {
  addItem, calibrate, calibrateDistance, dist, eraseAt, fitImage, hitItem, inPoly, lineLength, paintArea, removeItem, replaceItem, roughen, scatter, simplify, strokeArea,
  STAMPS, TERRAINS, updateLayer, moveLayer, type ArtDoc, type ArtImage, type Pt, type RoadStyle, type Vault,
} from "@worldbuilder/core";
import type { View } from "../artdraw.ts";
import { fromLL } from "../mapcoords.ts";
import { promoteMutations, zoneFromArtMutations } from "../shapeedit.ts";
import type { ArtTool, ToolCtx, ToolImpl } from "./tool.ts";

export const ART_TOOLS: [ArtTool, string, string][] = [
  ["select", "↖", "Select, move and delete symbols, labels, rivers and roads; click inside an area to select it (and make a zone from it)"],
  ["land", "▲", "Paint land"], ["water", "≈", "Paint water (cuts land)"], ["terrain", "♣", "Paint terrain"],
  ["erase", "⌫", "Erase terrain, rivers, roads, symbols and labels"], ["river", "~", "Draw a river (drag)"], ["road", "═", "Draw a road (drag)"],
  ["stamp", "⛰", "Place a symbol (click), or scatter them (drag)"], ["label", "T", "Add a decorative label"], ["image", "🖼", "Place, move and calibrate images"],
];
/** What the tool rail calls them. */
export const ART_NAMES: Record<ArtTool, string> = { select: "Select", land: "Land", water: "Water", terrain: "Terrain", erase: "Erase", river: "River", road: "Road", stamp: "Symbol", label: "Label", image: "Image" };
const BRUSH_TOOLS = new Set<ArtTool>(["land", "water", "terrain", "erase", "river", "road", "stamp", "label"]);
export const AREA_BRUSHES = new Set<ArtTool>(["land", "water", "terrain", "erase"]);
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif)$/i;

const artOf = (c: ToolCtx): ArtTool | null => (c.tool.kind === "art" ? c.tool.tool : null);

function drawStrokePreview(c: ToolCtx) {
  const a = c.session.art, st = a.stroke;
  if (!st) return;
  const tl = st.tool;
  c.artPreview((g: CanvasRenderingContext2D, v: View) => {
    g.save();
    g.beginPath();
    st.pts.forEach((q, k) => (k ? g.lineTo((q[0] - v.ox) * v.scale, (q[1] - v.oy) * v.scale) : g.moveTo((q[0] - v.ox) * v.scale, (q[1] - v.oy) * v.scale)));
    g.lineCap = "round"; g.lineJoin = "round";
    if (AREA_BRUSHES.has(tl)) {
      g.lineWidth = a.brush;
      g.strokeStyle = tl === "land" ? "rgba(201,185,143,0.7)" : tl === "water" ? "rgba(36,72,107,0.7)" : tl === "erase" ? "rgba(229,72,77,0.35)" : "rgba(79,122,58,0.6)";
      if (st.pts.length === 1) g.lineTo((st.pts[0][0] - v.ox) * v.scale + 0.1, (st.pts[0][1] - v.oy) * v.scale);
    } else { g.lineWidth = tl === "river" ? a.riverPx : 2; g.strokeStyle = tl === "river" ? "#3b6e99" : tl === "stamp" ? "rgba(255,209,102,0.6)" : "#6b4f2a"; }
    g.stroke();
    g.restore();
  });
}

/** Map art: land, water, terrain, rivers, roads, symbols, labels and images. Decoration, never data. */
export const artTool: ToolImpl = {
  down(e, c) {
    const t = artOf(c);
    if (!t) return false;
    const a = c.session.art, d = c.doc;
    if (t === "select") {
      const hit = hitItem(d, e.pt, 6 / c.scale(), true);
      a.selItem = hit; a.selPt = e.pt;
      c.refresh();
      if (!hit) return false;
      const it = d.layers.find((l) => l.id === hit.layerId)!.items[hit.index];
      if (it.kind === "stamp" || it.kind === "label") { c.container.setPointerCapture(e.pointerId); a.drag = { kind: "item", start: e.pt, orig: hit, moved: false }; }
      return true;
    }
    if (t === "image") {
      const sel = d.images.find((im) => im.id === a.selImage);
      const cal = a.calib;
      if (cal && sel) { calibPoint(c, e.pt); return true; }
      if (sel && c.pxOf([sel.bounds[1][0], sel.bounds[1][1]]).distanceTo(e.px) <= 9) {
        c.container.setPointerCapture(e.pointerId);
        a.drag = { kind: "image-scale", start: e.pt, orig: sel, moved: false };
        return true;
      }
      const under = [...d.images].reverse().find((im) => !im.hidden && e.pt[0] >= im.bounds[0][0] && e.pt[0] <= im.bounds[1][0] && e.pt[1] >= im.bounds[0][1] && e.pt[1] <= im.bounds[1][1]);
      a.selImage = under?.id ?? null;
      c.refresh();
      if (!under) return false;
      c.container.setPointerCapture(e.pointerId);
      a.drag = { kind: "image", start: e.pt, orig: under, moved: false };
      return true;
    }
    if (t === "label") { a.labelInput = { at: e.pt, x: e.px.x, y: e.px.y, text: "" }; c.refresh(); return true; }
    if (BRUSH_TOOLS.has(t)) {
      c.container.setPointerCapture(e.pointerId);
      a.stroke = { tool: t, pts: [e.pt], startPx: e.px };
      drawStrokePreview(c);
      return true;
    }
    return false;
  },
  move(e, c) {
    const a = c.session.art, dr = a.drag;
    if (dr) {
      dr.moved = true;
      const dx = e.pt[0] - dr.start[0], dy = e.pt[1] - dr.start[1];
      if (dr.kind === "item") {
        const h = dr.orig as { layerId: string; index: number };
        const it = c.doc.layers.find((l) => l.id === h.layerId)!.items[h.index];
        if (it.kind === "stamp" || it.kind === "label") {
          const moved = { ...it, at: [it.at[0] + dx, it.at[1] + dy] as Pt };
          c.artPreview((g, v) => { g.strokeStyle = "#ffd166"; g.setLineDash([3, 3]); g.strokeRect((moved.at[0] - v.ox) * v.scale - 8, (moved.at[1] - v.oy) * v.scale - 8, 16, 16); g.setLineDash([]); });
          dr.orig = { ...h, moved };
        }
      } else {
        const im = dr.orig as ArtImage & { next?: ArtImage["bounds"] };
        const b = im.bounds;
        let nb: ArtImage["bounds"];
        if (dr.kind === "image") nb = [[b[0][0] + dx, b[0][1] + dy], [b[1][0] + dx, b[1][1] + dy]];
        else {
          const k = Math.max(0.05, dist(b[0], e.pt) / dist(b[0], b[1]));
          nb = [b[0], [b[0][0] + (b[1][0] - b[0][0]) * k, b[0][1] + (b[1][1] - b[0][1]) * k]];
        }
        im.next = nb;
        c.artPreview((g, v) => {
          g.strokeStyle = "#ffd166"; g.lineWidth = 2; g.setLineDash([6, 4]);
          g.strokeRect((nb[0][0] - v.ox) * v.scale, (nb[0][1] - v.oy) * v.scale, (nb[1][0] - nb[0][0]) * v.scale, (nb[1][1] - nb[0][1]) * v.scale);
          g.setLineDash([]);
        });
      }
      return;
    }
    const st = a.stroke;
    if (st && c.pxOf(st.pts.at(-1)!).distanceTo(e.px) >= 2) { st.pts.push(e.pt); drawStrokePreview(c); }
  },
  async up(_e, c) {
    const a = c.session.art, d = c.doc;
    const dr = a.drag;
    a.drag = null;
    c.artPreview(null);
    if (dr) {
      if (!dr.moved) return;
      if (dr.kind === "item" && dr.orig.moved) { await c.saveArt(replaceItem(d, dr.orig.layerId, dr.orig.index, dr.orig.moved), "Move a symbol"); return; }
      if ((dr.kind === "image" || dr.kind === "image-scale") && dr.orig.next) {
        await c.saveArt({ ...d, images: d.images.map((im) => (im.id === dr.orig.id ? { ...im, bounds: dr.orig.next } : im)) }, dr.kind === "image" ? "Move image" : "Scale image");
      }
      return;
    }
    const st = a.stroke;
    a.stroke = null;
    if (!st) return;
    const sc = c.scale();
    const r = (a.brush / 2) / sc;
    const pts = simplify(st.pts, 1.5 / sc);
    const tapped = pts.length === 1 || lineLength(pts) * sc < 3;
    let next: ArtDoc | null = null, label = "";
    switch (st.tool) {
      case "land": case "water": case "terrain": {
        let area = strokeArea(pts, r);
        if (st.tool === "land" && a.rough > 0) area = roughen(area, r * 0.22 * a.rough, Math.max(r * 0.3, 2 / sc));
        next = st.tool === "terrain" ? paintArea(d, "terrain", area, "add", a.terrain) : paintArea(d, "land", area, st.tool === "land" ? "add" : "erase");
        label = st.tool === "land" ? "Paint land" : st.tool === "water" ? "Paint water" : `Paint ${a.terrain}`;
        break;
      }
      case "erase": {
        const area = strokeArea(pts, r);
        next = d;
        for (const l of d.layers) if (l.kind !== "land") next = eraseAt(next, area, pts, r, l.id);
        label = "Erase";
        break;
      }
      case "river": if (!tapped) { next = addItem(d, "rivers", { kind: "river", line: pts, width: [Math.max(0.3, 1 / sc), a.riverPx / sc] }); label = "Draw a river"; } break;
      case "road": if (!tapped) { next = addItem(d, "roads", { kind: "road", line: pts, style: a.roadStyle }); label = `Draw a ${a.roadStyle}`; } break;
      case "stamp": {
        const size = a.symbolPx / sc;
        const items = tapped ? [{ kind: "stamp" as const, at: pts[0], symbol: a.symbol, size }] : scatter(pts, size * 1.05, a.symbol, size);
        next = items.reduce((acc, it) => addItem(acc, "stamps", it), d);
        label = tapped ? `Place a ${a.symbol}` : `Scatter ${items.length} symbols`;
        break;
      }
    }
    if (next && next !== d) await c.saveArt(next, label);
  },
  key(e, c) {
    const a = c.session.art;
    if (e.key === "Escape") {
      if (a.calib) { a.calib = null; c.offerPoint?.(null); c.refresh(); return true; }
      if (a.selItem) { a.selItem = null; c.refresh(); return true; }
      return false;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && a.selItem) {
      e.preventDefault();
      const h = a.selItem;
      a.selItem = null;
      void c.saveArt(removeItem(c.doc, h.layerId, h.index), "Delete art");
      return true;
    }
    return false;
  },
  hint(c) {
    const cal = c.session.art.calib;
    if (cal) return cal.mode === "match"
      ? ["Click a point on the image", "…now click where it really is", "Click a second point on the image", "…and where it really is"][cal.pts.length]
      : cal.pts.length < 2 ? `Click ${cal.pts.length ? "the second" : "the first"} of two points on the image` : "Enter the distance between them";
    return "Art is decoration: the inspector never reads it · Hold Space and drag to pan · Ctrl+Alt+drag moves the whole layer under the pointer · Delete removes the selected item · Ctrl+Z undoes";
  },
};

/**
 * One point of a calibration. With *Match points*, "where it really is" can also be clicked in another
 * pane (MAP-EDITOR.md §4.5): a regional scan calibrated against places on the world map.
 */
function calibPoint(c: ToolCtx, pt: Pt) {
  const a = c.session.art, d = c.doc, cal = a.calib;
  const sel = d.images.find((im) => im.id === a.selImage);
  if (!cal || !sel) return;
  const pts = [...cal.pts, pt];
  if (cal.mode === "match" && pts.length === 4) {
    const b = calibrate(sel.bounds, pts[0], pts[2], pts[1], pts[3]);
    a.calib = null;
    c.offerPoint?.(null);
    if (b) void c.saveArt({ ...d, images: d.images.map((im) => (im.id === sel.id ? { ...im, bounds: b } : im)) }, "Calibrate image");
  } else {
    a.calib = { ...cal, pts };
    if (cal.mode === "match" && pts.length % 2 === 1) c.offerPoint?.(`where it really is (for ${sel.src.split("/").pop()?.replace(/\]\]$/, "") ?? "the image"})`, (q) => calibPoint(c, q));
    else c.offerPoint?.(null);
  }
  c.refresh();
}

/** The options bar for an art tool. */
export function ArtOptions({ c }: { c: ToolCtx }) {
  const t = artOf(c);
  const a = c.session.art;
  if (!t) return null;
  const set = (patch: Partial<typeof a>) => { Object.assign(a, patch); c.refresh(); };
  return (
    <>
      <span className="opt-tag" title="Map art is how the map looks. Notes with shapes are the facts the inspector, filters and checks read. Sizes are as they look now; they scale with the map.">Art: decoration only</span>
      {AREA_BRUSHES.has(t) && <label>Brush <input type="range" min={4} max={160} value={a.brush} onChange={(e) => set({ brush: Number(e.target.value) })} /> <span className="muted">{a.brush}px</span></label>}
      {t === "land" && <label title="How ragged new coastlines are">Rough <input type="range" min={0} max={1} step={0.05} value={a.rough} onChange={(e) => set({ rough: Number(e.target.value) })} /></label>}
      {t === "terrain" && <label>Terrain <select value={a.terrain} onChange={(e) => set({ terrain: e.target.value })}>{TERRAINS.map((x) => <option key={x}>{x}</option>)}</select></label>}
      {t === "stamp" && <>
        <label>Symbol <select value={a.symbol} onChange={(e) => set({ symbol: e.target.value })}>{STAMPS.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Size <input type="range" min={8} max={80} value={a.symbolPx} onChange={(e) => set({ symbolPx: Number(e.target.value) })} /></label>
        <span className="muted">Click to place one; drag to scatter.</span>
      </>}
      {t === "river" && <label title="Width at the mouth (it starts thin)">Width <input type="range" min={1} max={20} value={a.riverPx} onChange={(e) => set({ riverPx: Number(e.target.value) })} /></label>}
      {t === "road" && <label>Style <select value={a.roadStyle} onChange={(e) => set({ roadStyle: e.target.value as RoadStyle })}><option value="road">Road</option><option value="trail">Trail</option><option value="sea-lane">Sea lane</option></select></label>}
      {t === "label" && <label>Size <input type="range" min={10} max={60} value={a.labelPx} onChange={(e) => set({ labelPx: Number(e.target.value) })} /></label>}
    </>
  );
}

/** The art panel: the selected item, images and calibration, layers and colours. */
export function ArtPanel({ c, artPath, errors, mapPath, version, onClose }: { c: ToolCtx; artPath?: string; errors: string[]; mapPath?: string; version: number; onClose: () => void }) {
  const { vault, doc, space } = c;
  const t = artOf(c);
  const a = c.session.art;
  const units = vault.spaceDef(space).units ?? "";
  const set = (patch: Partial<typeof a>) => { Object.assign(a, patch); c.refresh(); };
  const imageAssets = useMemo(() => [...new Set(vault.assets.values())].filter((x) => IMAGE_EXT.test(x) && !x.startsWith("_worldbuilder/assets/icons/")).sort(), [vault, version]);
  if (!t) return null;
  const selected = a.selItem ? doc.layers.find((l) => l.id === a.selItem!.layerId)?.items[a.selItem.index] : undefined;
  const selPoly = selected?.kind === "area" ? (a.selPt ? selected.polys.filter((pp) => inPoly(a.selPt!, pp)) : []) : [];
  const selImg = doc.images.find((i) => i.id === a.selImage);
  const setImage = (id: string, patch: Partial<ArtImage>, label: string) => void c.saveArt({ ...doc, images: doc.images.map((im) => (im.id === id ? { ...im, ...patch } : im)) }, label);

  const addImage = (path: string) => {
    const url = vault.assetUrl(path);
    const img = new Image();
    img.onload = () => {
      const bnd = c.map.getBounds();
      const [x0, y1] = fromLL(bnd.getSouthWest()), [x1, y0] = fromLL(bnd.getNorthEast());
      const id = "img" + (Math.max(0, ...doc.images.map((i) => Number(i.id.replace(/\D/g, "")) || 0)) + 1);
      const name = path.split("/").pop()!;
      const next: ArtDoc = { ...doc, images: [...doc.images, { id, src: `[[${name}]]`, bounds: fitImage([[x0, y0], [x1, y1]], img.naturalWidth, img.naturalHeight), opacity: 0.6, role: "reference" }] };
      set({ selImage: id });
      void c.saveArt(next, `Add image ${name}`);
    };
    img.onerror = () => c.status(`Couldn't load ${path}`, "error");
    img.src = url;
  };
  const applyCalibDistance = () => {
    const cal = a.calib, dval = Number(a.calibDist);
    if (!cal || !selImg || cal.pts.length < 2 || !(dval > 0)) return;
    const b = calibrateDistance(selImg.bounds, cal.pts[0], cal.pts[1], dval);
    set({ calib: null, calibDist: "" });
    if (b) setImage(selImg.id, { bounds: b }, "Calibrate image");
  };
  const promote = async () => {
    if (!selected || (selected.kind !== "river" && selected.kind !== "road") || !mapPath || !a.selItem) return;
    const next = removeItem(doc, a.selItem.layerId, a.selItem.index);
    const ms = promoteMutations(vault, mapPath, c.cursor, next, a.promoteName, selected.kind === "river" ? "river" : "route", selected.line, space);
    if (typeof ms === "string") { c.status(ms, "error"); return; }
    const name = a.promoteName.trim();
    if (await c.run(`Make ${name} a note`, ms)) { set({ selItem: null, promoteName: "" }); c.status(`Created Places/${name}.md`); }
  };
  const makeZone = async () => {
    const name = a.promoteName.trim();
    if (!selPoly.length || !name) return;
    const ms = zoneFromArtMutations(vault, a.promoteName, a.zoneType, selPoly, space);
    if (typeof ms === "string") { c.status(ms, "error"); return; }
    if (await c.run(`Make ${name} ${/^[aeiou]/i.test(a.zoneType) ? "an" : "a"} ${a.zoneType} from the art`, ms)) { c.status(`Created Places/${name}.md with a copy of the outline. The art is unchanged.`); set({ promoteName: "" }); }
  };
  const showPanel = t === "select" || t === "image";
  return (
    <div className="map-editor-ui art-panel" aria-label="Map art">
      <div className="art-head"><b>Map art</b>{artPath ? <span className="muted">{artPath}</span> : <span className="muted">new: saved with the first stroke</span>}
        <button className="icon" title="Close the art tools" onClick={onClose}>×</button></div>
      {errors.map((e) => <div key={e} className="hint">{e}</div>)}
      {showPanel && t === "select" && !selected && <div className="muted">Click a symbol, label, river, road or painted area.</div>}
      {t === "select" && selected && (
        <div className="art-sel">
          <div><b>{selected.kind === "stamp" ? `Symbol: ${selected.symbol}` : selected.kind === "label" ? `Label: ${selected.text}` : selected.kind === "river" ? "River" : selected.kind === "road" ? `Road (${selected.style})` : "Area"}</b></div>
          <button className="danger" onClick={() => { const h = a.selItem!; set({ selItem: null }); void c.saveArt(removeItem(doc, h.layerId, h.index), "Delete art"); }}>Delete</button>
          {selected.kind === "area" && selPoly.length > 0 && (
            <div className="art-zone" data-testid="zone-from-art">
              <div className="muted">Make a zone note with a copy of this outline (the inspector never reads art):</div>
              <div className="art-row">
                <select value={a.zoneType} aria-label="Zone type" onChange={(e) => set({ zoneType: e.target.value })}>
                  {["island", "landmass", "biome", "water-body", "geology", "climate-zone", "zone"].filter((x) => vault.schemas.has(x) || x === "zone").map((x) => <option key={x} value={x}>{vault.schemas.resolve(x)?.name ?? x}</option>)}
                </select>
                <input value={a.promoteName} placeholder="Name" aria-label="Name for the new zone" onChange={(e) => set({ promoteName: e.target.value })} onKeyDown={(e) => e.key === "Enter" && void makeZone()} />
                <button onClick={() => void makeZone()} disabled={!a.promoteName.trim()}>Make zone</button>
              </div>
            </div>
          )}
          {(selected.kind === "river" || selected.kind === "road") && (
            <div className="art-row"><input value={a.promoteName} placeholder={selected.kind === "river" ? "River name" : "Route name"} aria-label="Name for the new note" onChange={(e) => set({ promoteName: e.target.value })} />
              <button onClick={() => void promote()} disabled={!a.promoteName.trim()} title="Make it a note with its own shape, so it can have lore and links">Make note</button></div>
          )}
        </div>
      )}
      {t === "image" && (
        <div className="art-images">
          <select value="" aria-label="Add an image" onChange={(e) => e.target.value && addImage(e.target.value)}>
            <option value="">Add an image from the vault…</option>
            {imageAssets.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          {doc.images.map((im) => (
            <div key={im.id} className={"art-image" + (im.id === a.selImage ? " on" : "")} onClick={() => set({ selImage: im.id })}>
              <span title={im.src}>{im.src.replace(/^\[\[|\]\]$/g, "")}</span>
              <select value={im.role} onChange={(e) => setImage(im.id, { role: e.target.value as ArtImage["role"] }, "Change image role")} title="Background: always shown. Reference: only while editing, never exported or shown to players.">
                <option value="reference">Reference</option><option value="background">Background</option>
              </select>
              <input type="range" min={0.05} max={1} step={0.05} value={im.opacity} aria-label="Opacity" onChange={(e) => setImage(im.id, { opacity: Number(e.target.value) }, "Image opacity")} />
              <button className="icon" title={im.hidden ? "Show" : "Hide"} onClick={() => setImage(im.id, { hidden: !im.hidden || undefined }, im.hidden ? "Show image" : "Hide image")}>{im.hidden ? "◌" : "●"}</button>
              <button className="icon" title="Remove" onClick={() => void c.saveArt({ ...doc, images: doc.images.filter((x) => x.id !== im.id) }, "Remove image")}>×</button>
            </div>
          ))}
          {selImg && (
            <div className="art-row">
              <span className="muted">Calibrate:</span>
              <button className={a.calib?.mode === "distance" ? "on" : ""} onClick={() => set({ calib: { mode: "distance", pts: [] } })} title="Click two points on the image and enter the distance between them">By distance</button>
              <button className={a.calib?.mode === "match" ? "on" : ""} onClick={() => set({ calib: { mode: "match", pts: [] } })} title="Click two points on the image, each followed by where it really is (a place on the map)">Match points</button>
            </div>
          )}
          {a.calib?.mode === "distance" && a.calib.pts.length >= 2 && (
            <div className="art-row"><input className="num" autoFocus value={a.calibDist} placeholder="300" aria-label="Distance between the points" onChange={(e) => set({ calibDist: e.target.value })} onKeyDown={(e) => e.key === "Enter" && applyCalibDistance()} /> {units}
              <button className="primary" onClick={applyCalibDistance} disabled={!(Number(a.calibDist) > 0)}>Apply</button></div>
          )}
          {selImg && !a.calib && <div className="muted">Drag the image to move it; drag its corner to scale.</div>}
        </div>
      )}
      <details className="art-layers">
        <summary>Layers and style</summary>
        {doc.layers.map((l, k) => (
          <div key={l.id} className="art-layer">
            <input type="checkbox" checked={l.visible} title="Visible" onChange={(e) => void c.saveArt(updateLayer(doc, l.id, { visible: e.target.checked }), `${e.target.checked ? "Show" : "Hide"} ${l.name}`)} />
            <span>{l.name} <span className="muted">{l.items.length}</span></span>
            <button className="icon" title={l.locked ? "Unlock" : "Lock"} onClick={() => void c.saveArt(updateLayer(doc, l.id, { locked: !l.locked }), `${l.locked ? "Unlock" : "Lock"} ${l.name}`)}>{l.locked ? "🔒" : "🔓"}</button>
            <button className={"icon gm-toggle" + (l.gm ? " on" : "")} title={l.gm ? "GM-only: players never see this layer. Click to show it to players" : "Shown to players. Click to make it GM-only"}
              aria-pressed={!!l.gm} onClick={() => void c.saveArt(updateLayer(doc, l.id, { gm: !l.gm }), `${l.gm ? "Show" : "Hide"} ${l.name} ${l.gm ? "to" : "from"} players`)}>GM</button>
            <input type="range" min={0.1} max={1} step={0.05} value={l.opacity} title="Opacity" onChange={(e) => void c.saveArt(updateLayer(doc, l.id, { opacity: Number(e.target.value) }), `${l.name} opacity`)} />
            <button className="icon" disabled={k === 0} title="Lower" onClick={() => void c.saveArt(moveLayer(doc, l.id, -1), `Move ${l.name} down`)}>↓</button>
            <button className="icon" disabled={k === doc.layers.length - 1} title="Raise" onClick={() => void c.saveArt(moveLayer(doc, l.id, 1), `Move ${l.name} up`)}>↑</button>
          </div>
        ))}
        <div className="art-row">
          <label title="Land">Land <input type="color" value={doc.style.land} onChange={(e) => void c.saveArt({ ...doc, style: { ...doc.style, land: e.target.value } }, "Land colour")} /></label>
          <label title="Water">Water <input type="color" value={doc.style.water} onChange={(e) => void c.saveArt({ ...doc, style: { ...doc.style, water: e.target.value } }, "Water colour")} /></label>
          <label title="Coast line">Coast <input type="color" value={doc.style.coast} onChange={(e) => void c.saveArt({ ...doc, style: { ...doc.style, coast: e.target.value } }, "Coast colour")} /></label>
          <label><input type="checkbox" checked={doc.style.shoreline} onChange={(e) => void c.saveArt({ ...doc, style: { ...doc.style, shoreline: e.target.checked } }, "Shoreline")} /> Waves</label>
        </div>
      </details>
    </div>
  );
}

/** The label being typed, where it was clicked. */
export function LabelInput({ c }: { c: ToolCtx }) {
  const a = c.session.art;
  const li = a.labelInput;
  if (!li) return null;
  const commit = async () => {
    if (a.labelInput !== li) return;   // already committed (Enter, then blur)
    a.labelInput = null;
    c.refresh();
    if (!li.text.trim()) return;
    await c.saveArt(addItem(c.doc, "labels", { kind: "label", at: li.at, text: li.text.trim(), size: a.labelPx / c.scale() }), "Add a label");
  };
  return (
    <input className="map-editor-ui label-input" autoFocus value={li.text} placeholder="Label text, Enter" style={{ left: li.x, top: li.y }}
      onChange={(e) => { li.text = e.target.value; c.refresh(); }} onBlur={() => void commit()}
      onKeyDown={(e) => { if (e.key === "Enter") void commit(); if (e.key === "Escape") { a.labelInput = null; c.refresh(); } }} />
  );
}

// stamp images a world can provide: _worldbuilder/assets/stamps/<name>.svg or .png
const stampCache = new Map<string, HTMLImageElement | null>();
export function stampImage(vault: Vault, symbol: string, onLoad: () => void): CanvasImageSource | null {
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

