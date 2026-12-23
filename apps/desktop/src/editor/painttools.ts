/**
 * The paint tools (MAP-EDITOR.md §6): brush, eraser, lasso, fill and the line brush. They paint into
 * the active feature, follow the layer's rules (exclusive layers take from neighbours), stay inside
 * the mask, and write every changed feature as one undo step.
 */
import {
  brushArea, cellLabel, cellsAlong, continueLine, difference, gridCell, eraseFeatures, fillFace, inShape, intersection, lassoArea, paintFeature, replaceSection, roughen,
  shapeArea, simplify, smoothLine, union,
  type Line, type MultiPoly, type PaintResult, type Pt, type Shape,
} from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { pickable } from "./pick.ts";
import { activeIsLine, activeNote, areaOf, layerFeatures, maskArea, neighboursOf, ruleOf, shapesNow, snapPoint, snapText, writePaint } from "./layers.ts";
import { saveShape } from "./tools.ts";
import { fillFromArt, wandTool } from "./wand.ts";
import { addSketch, SKETCH_ACTIVE, sketching } from "./sketches.ts";
import type { ToolCtx, ToolImpl, ToolPointer } from "./tool.ts";

const GOLD = "#ffd166", TAKE = "#e5484d";
const DETAIL_PX = { coarse: 3, normal: 1.5, fine: 0.75 } as const;

/** The brush radius in space units. */
export const brushRadius = (c: ToolCtx) => c.session.paint.size / 2 / c.scale();
const gridOn = (c: ToolCtx) => !!c.info && c.info.grid !== "none" && !!c.info.gridSize;

/** The area a stroke covers, with the brush's shape, edge and detail. */
function strokeShape(c: ToolCtx, pts: Pt[], pressure: number[]): MultiPoly {
  const o = c.session.paint, sc = c.scale(), r = brushRadius(c);
  const simp = simplify(pts, DETAIL_PX[o.detail] / sc);
  let area: MultiPoly;
  if (o.shape === "cells" && gridOn(c)) area = cellsAlong(c.info!.grid as any, c.info!.gridSize!, simp, r).area;
  else {
    const radii = o.pressure && pressure.some((p) => p !== 0.5) ? simp.map((q) => r * Math.max(0.15, pressure[pts.indexOf(q)] ?? 0.5) * 2) : r;
    area = brushArea(simp, radii, o.shape === "square" ? "square" : "round");
  }
  if (o.edge === "rough" && o.shape !== "cells") area = roughen(area, r * 0.22, r * 0.35, 7);
  return area;
}

/** The active feature for an area tool, or a message why there is none. */
function activeArea(c: ToolCtx): string | null {
  if (sketching(c)) return SKETCH_ACTIVE;
  // nothing active yet: the selected feature, if it is an area
  if (!c.active && c.selected) {
    const sel = c.vault.get(c.selected);
    if (sel && c.vault.shapeAt(sel, c.editCursor)?.shape.kind !== "line" && !c.vault.schemas.isA(sel.type, "river") && !c.vault.schemas.isA(sel.type, "route")) c.setActive(sel.path);
  }
  if (!c.active) { c.status("Choose a feature to paint into: select one, or click ✎ next to it in the Features panel", "error"); return null; }
  if (activeIsLine(c)) { c.status(`${activeNote(c)?.title} is a line: use the line brush (N)`, "error"); return null; }
  if (c.locked.has(activeNote(c)?.type ?? "")) { c.status(`The ${activeNote(c)?.type} layer is locked`, "error"); return null; }
  return c.active;
}

function startStroke(e: ToolPointer, c: ToolCtx, subtract: boolean) {
  try { c.container.setPointerCapture(e.pointerId); } catch { /* a pointer the browser doesn't track */ }
  c.session.stroke = { pts: [e.pt], pressure: [pressureOf(e)], subtract, lastPx: e.px };
  c.session.preview = null;
}
const pressureOf = (e: ToolPointer) => (e.pointerType === "pen" ? e.pressure || 0.5 : 0.5);

/** Add the pointer to the stroke; true if it moved enough to count. */
function extendStroke(e: ToolPointer, c: ToolCtx): boolean {
  const st = c.session.stroke;
  if (!st || st.lastPx.distanceTo(e.px) < 2) return false;
  st.pts.push(e.pt); st.pressure.push(pressureOf(e)); st.lastPx = e.px;
  return true;
}

// previews are recomputed at most every 50 ms while a stroke is drawn
let lastPreview = 0, previewTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePreview(c: ToolCtx, compute: () => void) {
  const now = performance.now();
  if (previewTimer) return;
  const wait = Math.max(0, 50 - (now - lastPreview));
  previewTimer = setTimeout(() => { previewTimer = null; lastPreview = performance.now(); if (c.session.stroke) { compute(); c.refresh(); } }, wait);
}

/** What a brush stroke into the active feature would do. */
function paintNow(c: ToolCtx, area: MultiPoly, subtract: boolean): PaintResult | null {
  const n = activeNote(c);
  if (!n) return null;
  const mask = maskArea(c);
  return paintFeature({ active: { id: n.path, shape: areaOf(c, n) }, neighbours: neighboursOf(c, n), stroke: area, mask: mask.area, mode: c.session.paint.mode, op: subtract ? "subtract" : "add" });
}

function previewOf(c: ToolCtx, area: MultiPoly, subtract: boolean): { add: MultiPoly; taken: MultiPoly[] } {
  const n = activeNote(c);
  if (!n) return { add: area, taken: [] };
  const mask = maskArea(c).area;
  let s = mask ? intersection(area, mask) : area;
  if (subtract) return { add: [], taken: [intersection(s, areaOf(c, n))] };
  const ns = neighboursOf(c, n);
  const mode = c.session.paint.mode;
  const taken = mode === "overlap" ? [] : ns.map((m) => intersection(m.shape, s)).filter((t) => t.length);
  if (mode === "empty" && taken.length) s = difference(s, union(taken));
  return { add: s, taken: mode === "take" ? taken : [] };
}

/** Brush keys: [ and ] change the size, Tab makes the next feature under the pointer active. */
function brushKeys(e: KeyboardEvent, c: ToolCtx): boolean {
  const o = c.session.paint;
  if (e.key === "[" || e.key === "]") { o.size = Math.max(4, Math.min(400, Math.round(o.size * (e.key === "]" ? 1.25 : 0.8)))); c.refresh(); return true; }
  if (e.key === "Tab") { e.preventDefault(); nextActive(c); return true; }
  if (e.key === "Escape" && c.session.stroke) { c.session.stroke = null; c.session.preview = null; c.refresh(); return true; }
  return false;
}

/** Tab: the next feature under the pointer (smallest first) becomes the active one. */
export function nextActive(c: ToolCtx) {
  const p = c.session.lastPt;
  if (!p) return;
  const under = shapesNow(c).filter(({ n, s }) => s.shape.kind === "area" && inShape(p, s.shape) && pickable(c, n, s))
    .sort((a, b) => shapeArea(a.s.shape) - shapeArea(b.s.shape)).map(({ n }) => n);
  if (!under.length) { c.status("No feature under the pointer"); return; }
  const k = under.findIndex((n) => n.path === c.active);
  const next = under[(k + 1) % under.length];
  c.setActive(next.path);
  c.status(`Active: ${next.title}${under.length > 1 ? ` (Tab again: ${under[(k + 2) % under.length].title})` : ""}`);
}

const drawPreview = (c: ToolCtx, d: Parameters<NonNullable<ToolImpl["overlay"]>>[1]) => {
  const pv = c.session.preview, n = activeNote(c);
  if (!pv) return;
  const color = n ? colorOf(c.vault, n.type) : GOLD;
  if (pv.add.length) d.area(pv.add, { color, weight: 1.5, fillColor: color, fillOpacity: 0.45 });
  for (const t of pv.taken) d.area(t, { color: TAKE, weight: 1.5, dashArray: "3 3", fillColor: TAKE, fillOpacity: 0.3 });
  if (pv.line) d.line(pv.line, { color: n ? colorOf(c.vault, n.type) : "#4ea8de", weight: 3, opacity: 0.9 });
};

/** The active feature's outline, so you can see what you paint into. */
const drawActive = (c: ToolCtx, d: Parameters<NonNullable<ToolImpl["overlay"]>>[1]) => {
  const n = activeNote(c);
  const s = n ? c.vault.shapeAt(n, c.editCursor) : undefined;
  if (!s || s.space !== c.space) return;
  if (s.shape.kind === "area") d.area(s.shape.polys, { color: GOLD, weight: 2, dashArray: "6 4", fill: false });
  else for (const l of s.shape.lines) d.line(l, { color: GOLD, weight: 5, opacity: 0.5 });
};

const drawSnap = (c: ToolCtx, d: Parameters<NonNullable<ToolImpl["overlay"]>>[1]) => {
  const h = c.session.snapHit;
  if (h) d.dot(h.pt, { radius: 6, color: "#fff", weight: 2, fillColor: h.kind === "edge" ? "#3fb950" : "#58a6ff", fillOpacity: 1 });
};

/** Cell labels while the Cells brush is on (only when there are few enough on screen to read). */
function drawCells(c: ToolCtx, d: Parameters<NonNullable<ToolImpl["overlay"]>>[1]) {
  if (c.session.paint.shape !== "cells" || !gridOn(c)) return;
  const g = c.info!.gridSize!, [x0, y0, x1, y1] = c.viewBox();
  const n = ((x1 - x0) / g) * ((y1 - y0) / g);
  if (n > 500 || g * c.scale() < 28) return;
  const seen = new Set<string>();
  for (let x = x0; x <= x1 + g; x += g / 2) for (let y = y0; y <= y1 + g; y += g / 2) {
    const cell = (cellsAlong(c.info!.grid as any, g, [[x, y]], 0).centers)[0];
    const k = `${cell[0].toFixed(3)},${cell[1].toFixed(3)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    d.text(cell, cellName(c, cell), "wb-cell-label");
  }
}
const cellName = (c: ToolCtx, p: Pt) => cellLabel(gridCell(c.info!.grid as any, c.info!.gridSize!, p));

// ---------------------------------------------------------------- brush

export const brushTool: ToolImpl = {
  down(e, c) {
    if (!activeArea(c)) return true;
    startStroke(e, c, e.alt);
    c.session.preview = previewOf(c, strokeShape(c, [e.pt], [pressureOf(e)]), e.alt);
    c.refresh();
    return true;
  },
  move(e, c) {
    c.session.lastPt = e.pt;
    if (!extendStroke(e, c)) return;
    const st = c.session.stroke!;
    schedulePreview(c, () => { c.session.preview = previewOf(c, strokeShape(c, st.pts, st.pressure), st.subtract); });
  },
  async up(_e, c) {
    const st = c.session.stroke;
    c.session.stroke = null;
    if (!st) return;
    try {
      if (sketching(c)) { if (!st.subtract) await addSketch(c, { kind: "area", polys: strokeShape(c, st.pts, st.pressure) }); return; }
      const r = paintNow(c, strokeShape(c, st.pts, st.pressure), st.subtract);
      if (!r || !r.changed.size) { const m = maskArea(c); c.status(m.area ? `Nothing to paint here: the mask is ${m.label.toLowerCase()}` : "Nothing changed"); return; }
      await writePaint(c, r, st.subtract ? "Subtract from" : "Paint");
    } catch (err) { c.status(`Couldn't paint: ${err instanceof Error ? err.message : String(err)}`, "error"); }
    finally { c.session.preview = null; c.refresh(); }
  },
  key: brushKeys,
  hint: (c) => {
    const n = activeNote(c), m = maskArea(c);
    if (sketching(c)) return "Sketching: each stroke is a new sketch (no note yet) · assign it to a note later in the Features panel · [ ] size";
    if (!n) return "Select a feature, or click ✎ in the Features panel, to choose what to paint";
    const rule = ruleOf(c, n.type);
    return `Painting ${n.title}${rule.exclusive ? ` (${c.session.paint.mode === "take" ? "takes from neighbours" : c.session.paint.mode === "empty" ? "fills empty only" : "overlaps"})` : ""} · ${m.label}${m.problem ? ` (${m.problem})` : ""} · Alt subtracts · [ ] size · Tab: next feature under the pointer`;
  },
  overlay(c, d) { drawActive(c, d); drawPreview(c, d); drawCells(c, d); },
};

// ---------------------------------------------------------------- eraser

function erasable(c: ToolCtx) {
  return shapesNow(c).filter(({ n, s }) => !s.echo && s.shape.kind === "area" && pickable(c, n, s)).map(({ n, s }) => ({ id: n.path, shape: (s.shape as any).polys as MultiPoly }));
}

export const eraserTool: ToolImpl = {
  down(e, c) { startStroke(e, c, true); c.refresh(); return true; },
  move(e, c) {
    c.session.lastPt = e.pt;
    if (!extendStroke(e, c)) return;
    const st = c.session.stroke!;
    schedulePreview(c, () => {
      const a = strokeShape(c, st.pts, st.pressure);
      c.session.preview = { add: [], taken: erasable(c).map((f) => intersection(f.shape, a)).filter((t) => t.length) };
    });
  },
  async up(_e, c) {
    const st = c.session.stroke;
    c.session.stroke = null;
    if (!st) return;
    try {
      const r = eraseFeatures(erasable(c), strokeShape(c, st.pts, st.pressure));
      if (r.changed.size) await writePaint(c, r, "Erase");
    } catch (err) { c.status(`Couldn't erase: ${err instanceof Error ? err.message : String(err)}`, "error"); }
    finally { c.session.preview = null; c.refresh(); }
  },
  key: brushKeys,
  hint: () => "Drag to erase from every unlocked feature under the brush · [ ] size · lock a layer in the Features panel to keep it",
  overlay(c, d) { drawPreview(c, d); },
};

// ---------------------------------------------------------------- lasso

export const lassoTool: ToolImpl = {
  down(e, c) {
    if (!activeArea(c)) return true;
    startStroke(e, c, e.alt);
    c.session.stroke!.pts[0] = snapPoint(c, e.pt, { ctrl: e.ctrl, skip: c.active ?? undefined }).pt;
    c.refresh();
    return true;
  },
  move(e, c) {
    c.session.lastPt = e.pt;
    if (!c.session.stroke) { snapPoint(c, e.pt, { ctrl: e.ctrl, skip: c.active ?? undefined }); c.refresh(); return; }
    if (!extendStroke(e, c)) return;
    c.session.preview = { add: [], taken: [], line: [...c.session.stroke.pts, c.session.stroke.pts[0]] };
    c.refresh();
  },
  async up(e, c) {
    const st = c.session.stroke;
    c.session.stroke = null;
    if (!st) return;
    try {
      // the loop's points snap (borders, coasts) unless Ctrl is held
      const loop = simplify(st.pts, DETAIL_PX[c.session.paint.detail] / c.scale()).map((q) => snapPoint(c, q, { ctrl: e.ctrl, skip: c.active ?? undefined }).pt);
      c.session.snapHit = null;
      const area = lassoArea(loop);
      if (!area.length) return;
      if (sketching(c)) { if (!st.subtract) await addSketch(c, { kind: "area", polys: area }); return; }
      const r = paintNow(c, area, st.subtract);
      if (r && r.changed.size) await writePaint(c, r, st.subtract ? "Subtract from" : "Lasso into");
      else c.status("Nothing changed");
    } catch (err) { c.status(`Couldn't apply the lasso: ${err instanceof Error ? err.message : String(err)}`, "error"); }
    finally { c.session.preview = null; c.refresh(); }
  },
  key: brushKeys,
  hint: (c) => `Drag around an area to add it to ${activeNote(c)?.title ?? "the active feature"} · Alt subtracts · points snap to borders and coasts (Ctrl: no snapping)${c.session.snapHit ? " · " + snapText(c.session.snapHit) : ""}`,
  overlay(c, d) { drawActive(c, d); drawPreview(c, d); drawSnap(c, d); },
};

// ---------------------------------------------------------------- fill

function fillAt(c: ToolCtx, at: Pt) {
  const n = activeNote(c);
  if (!n) return null;
  const rule = ruleOf(c, n.type);
  const bounds = rule.exclusive ? neighboursOf(c, n) : layerFeatures(c, rule.layer, n.path).filter((f) => !c.locked.has(c.vault.get(f.id)?.type ?? ""));
  const [x0, y0, x1, y1] = c.viewBox(), mx = (x1 - x0) * 0.1, my = (y1 - y0) * 0.1;
  return fillFace({ at, active: { id: n.path, shape: areaOf(c, n) }, neighbours: bounds, view: [x0 - mx, y0 - my, x1 + mx, y1 + my], mask: maskArea(c).area });
}

let fillTimer: ReturnType<typeof setTimeout> | null = null;
export const fillTool: ToolImpl = {
  down(_e, c) { if (sketching(c)) return false; if (!activeArea(c)) return true; return false; },   // a drag still pans
  move(e, c) {
    c.session.lastPt = e.pt;
    const h = c.session.fillHover;
    if (!c.active || (h && h.px.distanceTo(e.px) < 4)) return;
    if (fillTimer) clearTimeout(fillTimer);
    fillTimer = setTimeout(() => {
      fillTimer = null;
      try {
        const r = fillAt(c, e.pt);
        c.session.fillHover = r && r.face.length ? { at: e.pt, px: e.px, face: r.face, leaks: r.leaks, note: r.from } : { at: e.pt, px: e.px, face: [], leaks: false };
      } catch { c.session.fillHover = null; }
      c.refresh();
    }, 90);
  },
  click(e, c) {
    if (sketching(c)) { c.status("Fill adds to a feature: sketch with the brush, lasso or wand instead", "error"); return true; }
    const n = activeNote(c);
    if (!n || !activeArea(c)) return true;
    // Alt: a copy of the art area here (a painted forest) instead of the face between borders
    if (e.alt) { void fillFromArt(c, e.pt).catch((err) => c.status(`Couldn't fill from art: ${err instanceof Error ? err.message : String(err)}`, "error")).finally(() => { c.session.fillHover = null; c.refresh(); }); return true; }
    let r;
    try { r = fillAt(c, e.pt); } catch (err) { c.status(`Couldn't fill: ${err instanceof Error ? err.message : String(err)}`, "error"); return true; }
    if (!r) return true;
    const title = (p?: string) => (p ? c.vault.get(p)?.title ?? p : "");
    if (r.reason === "inside-active") { c.status(`That is already part of ${n.title}`); return true; }
    if (r.reason === "outside-mask") { c.status(`That is outside the mask (${maskArea(c).label.toLowerCase()})`, "error"); return true; }
    if (!r.face.length) { c.status("Nothing to fill there"); return true; }
    if (r.leaks) { c.status("This area isn't closed: it leaks to the edge of the view. Zoom out, or choose a mask such as Land only.", "error"); return true; }
    if (r.from && c.session.paint.mode === "empty") { c.status(`That is ${title(r.from)}'s; Fill empty only leaves it`, "error"); return true; }
    void (async () => {
      try {
        const res = paintFeature({ active: { id: n.path, shape: areaOf(c, n) }, neighbours: neighboursOf(c, n), stroke: r.face, mode: c.session.paint.mode === "overlap" ? "overlap" : "take", op: "add" });
        await writePaint(c, res, "Fill");
      } catch (err) { c.status(`Couldn't fill: ${err instanceof Error ? err.message : String(err)}`, "error"); }
      c.session.fillHover = null; c.refresh();
    })();
    return true;
  },
  key: brushKeys,
  hint: (c) => {
    const h = c.session.fillHover, n = activeNote(c);
    if (!n) return "Select a feature, or click ✎ in the Features panel, to choose what to fill";
    const what = h?.leaks ? "not closed: it leaks to the edge of the view" : h?.note ? `takes ${c.vault.get(h.note)?.title}'s area here` : h?.face.length ? "click to fill" : "";
    return `Fill ${n.title} · ${maskArea(c).label}${what ? " · " + what : ""} · Alt+click: copy the art area here (a painted forest) · drag to pan`;
  },
  overlay(c, d) {
    drawActive(c, d);
    const h = c.session.fillHover;
    if (h?.face.length) d.area(h.face, { color: h.leaks ? TAKE : GOLD, weight: 2, dashArray: h.leaks ? "4 4" : undefined, fillColor: h.leaks ? TAKE : GOLD, fillOpacity: 0.18 });
  },
};

// ---------------------------------------------------------------- line brush

/** The line brush snaps its ends to coasts, other lines and places as well as the snap toggles. */
const LINE_EXTRA = ["coast", "lines", "markers"] as const;

export const lineBrushTool: ToolImpl = {
  down(e, c) {
    if (sketching(c)) { startStroke(e, c, false); c.refresh(); return true; }
    if (!c.active && c.selected) c.setActive(c.selected);
    const n = c.active ? c.vault.get(c.active) : undefined;
    if (!n) { c.status("Choose a river or route to draw: select one, or click ✎ in the Features panel", "error"); return true; }
    const cur = c.vault.shapeAt(n, c.editCursor);
    if (cur?.shape.kind === "area") { c.status(`${n.title} is an area: use the brush (B)`, "error"); return true; }
    startStroke(e, c, false);
    c.session.stroke!.pts[0] = snapPoint(c, e.pt, { ctrl: e.ctrl, skip: n.path, extra: [...LINE_EXTRA] }).pt;
    c.refresh();
    return true;
  },
  move(e, c) {
    c.session.lastPt = e.pt;
    const st = c.session.stroke;
    if (!st) { snapPoint(c, e.pt, { ctrl: e.ctrl, skip: c.active ?? undefined, extra: [...LINE_EXTRA] }); c.refresh(); return; }
    if (!extendStroke(e, c)) return;
    // the end snaps while you draw, so you can see where it will meet
    const end = snapPoint(c, e.pt, { ctrl: e.ctrl, skip: c.active ?? undefined, extra: [...LINE_EXTRA] });
    c.session.preview = { add: [], taken: [], line: [...smoothLine(st.pts.slice(0, -1)), end.pt] };
    c.refresh();
  },
  async up(e, c) {
    const st = c.session.stroke;
    c.session.stroke = null;
    if (st && sketching(c)) {
      try { if (st.pts.length >= 2) await addSketch(c, { kind: "line", lines: [simplify(smoothLine(st.pts, 2), DETAIL_PX[c.session.paint.detail] / c.scale())] }); }
      finally { c.session.preview = null; c.refresh(); }
      return;
    }
    const n = activeNote(c);
    if (!st || !n) return;
    try {
      if (st.pts.length < 2) return;
      const sc = c.scale(), tol = c.session.snap.tolPx / sc;
      let pts: Line = simplify(smoothLine(st.pts, 2), DETAIL_PX[c.session.paint.detail] / sc);
      const first = st.pts[0];   // already snapped on the press
      const last = snapPoint(c, st.pts.at(-1)!, { ctrl: e.ctrl, skip: n.path, extra: [...LINE_EXTRA] });
      pts = [first, ...pts.slice(1, -1), last.pt];
      c.session.snapHit = null;
      const cur = c.vault.shapeAt(n, c.editCursor);
      const lines = cur && cur.space === c.space && cur.shape.kind === "line" ? cur.shape.lines : [];
      let next: Shape | null = null, verb = `Draw the course of ${n.title}`;
      for (let i = 0; i < lines.length && !next; i++) {
        const cont = continueLine(lines[i], pts, tol);
        if (cont) { next = { kind: "line", lines: lines.map((l, k) => (k === i ? cont : l)) }; verb = `Continue ${n.title}`; break; }
        const sec = replaceSection(lines[i], pts, tol);
        if (sec) { next = { kind: "line", lines: lines.map((l, k) => (k === i ? sec : l)) }; verb = `Redraw a section of ${n.title}`; }
      }
      if (!next) { next = { kind: "line", lines: [...lines, pts] }; if (lines.length) verb = `Add a branch to ${n.title}`; }
      const where = last.hit ? ` (ends on ${last.hit.label})` : "";
      await saveShape(c, n.path, next, () => verb + where);
    } catch (err) { c.status(`Couldn't draw: ${err instanceof Error ? err.message : String(err)}`, "error"); }
    finally { c.session.preview = null; c.refresh(); }
  },
  key(e, c) { if (e.key === "Escape" && c.session.stroke) { c.session.stroke = null; c.session.preview = null; c.refresh(); return true; } if (e.key === "Tab") { e.preventDefault(); nextActive(c); return true; } return false; },
  hint: (c) => {
    const n = activeNote(c);
    const s = c.session.snapHit ? " · " + snapText(c.session.snapHit) : "";
    return `${n ? `Draw ${n.title}` : "Choose a river or route"} · start near an end to continue it · start and end on it to redraw a section · ends snap to coasts, rivers and places (Ctrl: no snapping)${s}`;
  },
  overlay(c, d) { drawActive(c, d); drawPreview(c, d); drawSnap(c, d); },
};

export const PAINT_IMPLS: Record<string, ToolImpl> = { brush: brushTool, eraser: eraserTool, lasso: lassoTool, fill: fillTool, "line-brush": lineBrushTool, wand: wandTool };
export { drawSnap };
