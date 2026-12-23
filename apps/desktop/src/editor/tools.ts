import { dist, edgesBetween, formatLength, inShape, insertVertex, labelPoint, lassoArea, lineLength, moveVertices, removeVertices, verticesAt, type Pt, type Shape, type TopoFeature, type VertexRef } from "@worldbuilder/core";
import { alsoText, layerMates, otherVersionEdits, shareTol, sharedFlags } from "./topo.ts";
import { writeShapes } from "./write.ts";
import { bboxOf, dedupe, hitVertex, moveVertex, ringsOf, rotate, roundShape, scale, translate, withoutVertex, withVertex } from "./geom.ts";
import { editableShape, markerAt, pickFeature } from "./pick.ts";
import { snapPoint, snapText } from "./layers.ts";
import type { SnapSource } from "./tool.ts";
import type { ToolCtx, ToolImpl, ToolPointer } from "./tool.ts";

const GOLD = "#ffd166", INK = "#1b1f24";

/** Save a feature's shape: the version in force at the edit date, or a new shape file. */
export async function saveShape(c: ToolCtx, path: string, shape: Shape, label: (title: string) => string): Promise<boolean> {
  const n = c.vault.get(path);
  if (!n) return false;
  return writeShapes(c, new Map([[path, shape]]), label(n.title));
}

/** A rounding step for coordinates written after a drag: well under a pixel at this zoom. */
const stepFor = (c: ToolCtx) => 10 ** Math.floor(Math.log10(0.25 / c.scale()));

// ---------------------------------------------------------------- numeric entry (MAP-EDITOR.md §8.9)

/**
 * Typing a number while the pen or measure is on sets the length of the next segment, in space
 * units: "120" then Enter adds a point 120 away from the last one, toward the pointer.
 */
function numericKey(e: KeyboardEvent, c: ToolCtx, last: Pt | undefined, add: (p: Pt) => void): boolean {
  const s = c.session;
  if (!last || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (/^[0-9]$/.test(e.key) || (e.key === "." && !s.numeric.includes("."))) { s.numeric += e.key; c.refresh(); return true; }
  if (!s.numeric) return false;
  if (e.key === "Backspace") { e.preventDefault(); s.numeric = s.numeric.slice(0, -1); c.refresh(); return true; }
  if (e.key === "Escape") { s.numeric = ""; c.refresh(); return true; }
  if (e.key === "Enter") {
    e.preventDefault();
    const p = numericPoint(c, last);
    s.numeric = "";
    if (p) add(p); else c.status("Type a length greater than 0", "error");
    c.refresh();
    return true;
  }
  return false;
}
/** Where the typed length puts the next point: toward the pointer from the last point (east if the pointer is on it). */
export function numericPoint(c: ToolCtx, last: Pt): Pt | null {
  const len = Number(c.session.numeric);
  if (!(len > 0)) return null;
  const to = c.tool.kind === "measure" ? c.session.measure.hover : c.session.hover;
  let dx = to ? to[0] - last[0] : 1, dy = to ? to[1] - last[1] : 0;
  const d = Math.hypot(dx, dy);
  if (d < 1e-9) { dx = 1; dy = 0; } else { dx /= d; dy /= d; }
  return [last[0] + dx * len, last[1] + dy * len];
}
const numericText = (c: ToolCtx) => {
  const units = c.vault.spaceDef(c.space).units ?? "";
  return c.session.numeric ? `Next segment: ${c.session.numeric}${units ? " " + units : ""} toward the pointer (Enter adds it, Esc clears)` : "type a length for the next segment";
};
function numericDot(c: ToolCtx, last: Pt | undefined, d: { line: (p: Pt[], o: any) => void; dot: (q: Pt, o: any) => void }) {
  const p = last && c.session.numeric ? numericPoint(c, last) : null;
  if (!p || !last) return;
  d.line([last, p], { color: "#58a6ff", weight: 3, dashArray: "2 4" });
  d.dot(p, { radius: 5, color: "#fff", weight: 2, fillColor: "#58a6ff", fillOpacity: 1 });
}

// ---------------------------------------------------------------- measure

export const measureTool: ToolImpl = {
  down(e, c) {
    const m = c.session.measure;
    c.session.measure = m.done ? { pts: [e.pt], done: false, mode: m.mode } : { ...m, pts: [...m.pts, e.pt] };
    c.refresh();
    return true;
  },
  move(e, c) { const m = c.session.measure; if (!m.done) { m.hover = e.pt; c.refresh(); } },
  dbl(_e, c) { const m = c.session.measure; c.session.measure = { ...m, done: true, hover: undefined, pts: dedupe(m.pts, 3 / c.scale()) }; c.refresh(); return true; },
  key(e, c) {
    const m = c.session.measure;
    if (!m.done && numericKey(e, c, m.pts.at(-1), (p) => { c.session.measure = { ...m, pts: [...m.pts, p] }; })) return true;
    if (e.key === "Escape" && m.pts.length) { c.session.measure = { pts: [], done: false, mode: m.mode }; c.refresh(); return true; }
    if (e.key === "Enter") { c.session.measure = { ...m, done: true, hover: undefined }; c.refresh(); return true; }
    return false;
  },
  hint: (c) => `Click to measure · ${c.session.measure.pts.length && !c.session.measure.done ? numericText(c) + " · " : ""}double-click or Enter to finish · Esc clears · M to stop`,
  overlay(c, d) {
    const m = c.session.measure;
    if (!m.pts.length) return;
    const pts = m.done || !m.hover ? m.pts : [...m.pts, m.hover];
    // white on a dark halo: link lines are gold, so the ruler mustn't be
    d.line(pts, { color: "#111", weight: 5, opacity: 0.7 });
    d.line(pts, { color: "#fff", weight: 2.5, dashArray: "8 6" });
    for (const q of m.pts) d.dot(q, { radius: 4, color: "#fff", fillColor: "#111", fillOpacity: 1, weight: 2 });
    if (!m.done) numericDot(c, m.pts.at(-1), d);
  },
};

export function measureText(c: ToolCtx): string | null {
  const m = c.session.measure;
  if (c.tool.kind !== "measure" || !m.pts.length) return null;
  const units = c.vault.spaceDef(c.space).units ?? "";
  const pts = m.done || !m.hover ? m.pts : [...m.pts, m.hover];
  const last = pts.length > 1 ? dist(pts.at(-2)!, pts.at(-1)!) : 0;
  return `${formatLength(lineLength(pts), units)}${pts.length > 2 ? ` · last leg ${formatLength(last, units)}` : ""}`;
}

// ---------------------------------------------------------------- inspect

export const inspectTool: ToolImpl = {
  // a click inspects and a drag pans; with Shift a click compares and a drag goes round an area
  down(e, c) {
    c.session.inspectSkip = false;
    c.session.inspectDown = e.px;
    if (!e.shift) return false;
    try { c.container.setPointerCapture(e.pointerId); } catch { /* a pointer the browser doesn't track */ }
    c.session.stroke = { pts: [e.pt], pressure: [0.5], subtract: false, lastPx: e.px };
    return true;
  },
  move(e, c) {
    const st = c.session.stroke;
    if (!st || st.lastPx.distanceTo(e.px) < 3) return;
    st.pts.push(e.pt); st.lastPx = e.px;
    c.refresh();
  },
  up(e, c) {
    const st = c.session.stroke;
    if (!st) return;
    c.session.stroke = null; c.session.inspectDown = null; c.session.inspectSkip = true;
    const pin = c.pin && c.pin.space === c.space ? c.pin : null;
    if (st.pts.length > 3) { const area = lassoArea(st.pts); if (area.length) { const at = labelPoint({ kind: "area", polys: area }) ?? st.pts[0]; c.onInspect?.({ at, area }); } }
    else if (pin && !pin.area) c.onInspect?.({ at: pin.at, note: pin.note, compare: markerAt(c, e.px)?.at ?? e.pt });
    else c.onInspect?.({ at: e.pt });
    c.refresh();
  },
  overlay(c, d) { const st = c.session.stroke; if (st && st.pts.length > 1) { d.line(st.pts, { color: "#111", weight: 4, opacity: 0.6 }); d.line(st.pts, { color: "#ffd166", weight: 2, dashArray: "5 4" }); } },
  click(e, c) {
    if (c.session.inspectSkip) { c.session.inspectSkip = false; return true; }
    const d0 = c.session.inspectDown;
    c.session.inspectDown = null;
    if (d0 && d0.distanceTo(e.px) > 5) return true;   // that was a pan
    // a marker under the pointer: inspect its place, and say which note it is
    const m = markerAt(c, e.px);
    c.onInspect?.(m ? { at: m.at, note: m.path } : { at: e.pt });
    return true;
  },
  key(e, c) { if (e.key === "Escape" && c.pin) { c.onInspect?.(null); return true; } return false; },
  hint: () => "Click a point to see what is there · Shift+click compares a second one · Shift+drag goes round an area · drag to pan · Esc clears the pin · I to stop",
};

// ---------------------------------------------------------------- snapping (MAP-EDITOR.md §7)

/** The pen snaps to the snap sources; a line also to coasts, other lines and places. */
function penSnap(e: ToolPointer, c: ToolCtx): Pt {
  const t = c.tool;
  if (t.kind !== "draw") return e.pt;
  const extra: SnapSource[] = t.shape === "line" ? ["coast", "lines", "markers"] : [];
  return snapPoint(c, e.pt, { ctrl: e.ctrl, skip: t.path, extra }).pt;
}

export function snapDot(c: ToolCtx, d: { dot: (q: Pt, o: any) => void }) {
  const h = c.session.snapHit;
  if (h) d.dot(h.pt, { radius: 6, color: "#fff", weight: 2, fillColor: h.kind === "edge" ? "#3fb950" : "#58a6ff", fillOpacity: 1 });
}

// ---------------------------------------------------------------- pen (click points in order)

async function finishDraw(c: ToolCtx) {
  const t = c.tool;
  if (t.kind !== "draw") return;
  const pts = dedupe(c.session.draft, 3 / c.scale());
  const need = t.shape === "area" ? 3 : 2;
  if (pts.length < need) { c.status(`An ${t.shape} needs at least ${need} points`, "error"); return; }
  const shape: Shape = t.shape === "area" ? { kind: "area", polys: [[pts]] } : { kind: "line", lines: [pts] };
  c.session.draft = []; c.session.hover = null; c.refresh();
  if (await saveShape(c, t.path, shape, (x) => `Draw the ${t.shape} of ${x}`)) c.setTool({ kind: "edit-shape", path: t.path });
}

export const penTool: ToolImpl = {
  down(e, c) {
    const t = c.tool;
    if (t.kind !== "draw") return false;
    // clicking the first point again closes an area
    const d = c.session.draft;
    if (t.shape === "area" && d.length >= 3 && c.pxOf(d[0]).distanceTo(e.px) <= 7) { void finishDraw(c); return true; }
    c.session.draft = [...d, penSnap(e, c)];
    c.refresh();
    return true;
  },
  move(e, c) { c.session.hover = c.tool.kind === "draw" ? penSnap(e, c) : e.pt; c.refresh(); },
  dbl(_e, c) { void finishDraw(c); return true; },
  key(e, c) {
    if (c.tool.kind === "draw" && numericKey(e, c, c.session.draft.at(-1), (p) => { c.session.draft = [...c.session.draft, p]; })) return true;
    if (e.key === "Enter") { e.preventDefault(); void finishDraw(c); return true; }
    if (e.key === "Backspace") { e.preventDefault(); c.session.draft = c.session.draft.slice(0, -1); c.refresh(); return true; }
    if (e.key === "Escape" && c.session.draft.length) { c.session.draft = []; c.refresh(); return true; }
    return false;
  },
  hint: (c) => c.tool.kind === "draw" ? `Click to add points · ${c.session.draft.length ? numericText(c) + " · " : ""}click the first point, double-click or Enter to finish the ${c.tool.shape} · Backspace removes the last · Esc cancels · Ctrl: no snapping${c.session.snapHit ? " · " + snapText(c.session.snapHit) : ""}` : "",
  overlay(c, d) {
    const t = c.tool;
    const draft = c.session.draft;
    if (t.kind !== "draw" || !draft.length) return;
    const pts = c.session.hover ? [...draft, c.session.hover] : draft;
    if (t.shape === "area" && pts.length >= 3) d.area([[pts]], { color: GOLD, weight: 2, fillOpacity: 0.12 });
    else d.line(pts, { color: GOLD, weight: 2 });
    draft.forEach((q, k) => d.dot(q, { radius: k === 0 && t.shape === "area" && draft.length >= 3 ? 6 : 4, color: GOLD, fillColor: INK, fillOpacity: 1, weight: 2 }));
    snapDot(c, d);
    numericDot(c, draft.at(-1), d);
  },
};

// ---------------------------------------------------------------- direct select (points of one feature)

/** The working shape for direct select: the version at the edit date, unless a drag is under way. */
export function syncEditShape(c: ToolCtx) {
  const t = c.tool;
  const path = t.kind === "edit-shape" ? t.path : undefined;
  const e = path ? editableShape(c, path) : null;
  const key = e ? `${path}|${e.s.path}|${c.vault.fileText(e.s.path)?.length}` : "";
  if (c.session.vertexDrag) return;
  if (key !== c.session.editKey) { c.session.editKey = key; c.session.editShape = e?.s.shape ?? null; }
}

/** Direct select's "also in other versions" for a point edit: the same edit wherever the version has that point or edge. */
function pointEditsElsewhere(c: ToolCtx, paths: string[], from: Pt | null, edge: [Pt, Pt] | null, to: Pt | null) {
  if (!c.session.otherVersions) return { ms: [], files: [] as string[] };
  const tol = shareTol(c);
  return otherVersionEdits(c, paths, (_p, s) => {
    const f: TopoFeature[] = [{ id: "x", shape: s }];
    if (edge && to) {
      const es = edgesBetween(f, edge[0], edge[1], tol);
      return es.length ? insertVertex(f, es, to).get("x") ?? null : null;
    }
    if (!from) return null;
    const refs = verticesAt(f, from, tol);
    if (!refs.length) return null;
    return to ? moveVertices(f, refs, to).get("x") ?? null : removeVertices(f, refs).get("x") ?? null;
  });
}

const titles = (c: ToolCtx, paths: string[]) => { const t = paths.map((p) => c.vault.get(p)?.title ?? p); return t.length <= 2 ? t.join(" and ") : `${t.slice(0, -1).join(", ")} and ${t.at(-1)}`; };

export const directTool: ToolImpl = {
  down(e, c) {
    const t = c.tool;
    if (t.kind !== "edit-shape") return false;
    const s = c.session.editShape;
    const hit = s ? hitVertex(s, e.px, c.pxOf) : null;
    if (s && t.path && hit) {
      try { c.container.setPointerCapture(e.pointerId); } catch { /* untracked pointer */ }
      const ring = ringsOf(s)[hit.ring].pts;
      const mates = layerMates(c, t.path), tol = shareTol(c);
      if (e.alt && hit.kind === "vertex") {   // delete a point (and the same point of every neighbour)
        const next = withoutVertex(s, hit.ring, hit.index);
        if (!next) { c.status("That's the fewest points this shape can have", "error"); return true; }
        const from = ring[hit.index];
        const others = removeVertices(mates, verticesAt(mates, from, tol));
        const shapes = new Map<string, Shape>([[t.path, next], ...others]);
        const ev = pointEditsElsewhere(c, [...shapes.keys()], from, null, null);
        void writeShapes(c, shapes, `Delete a point of ${titles(c, [...shapes.keys()])}`, { extra: ev.ms, extraLabel: alsoText(ev.files) });
        return true;
      }
      let shape = s, index = hit.index;
      let shared: { refs: VertexRef[]; orig: Map<string, Shape> };
      let edge: [Pt, Pt] | null = null, from: Pt | null = null;
      if (hit.kind === "mid") {
        // a point added to a shared edge goes into the neighbour too
        const a = ring[hit.index], b = ring[(hit.index + 1) % ring.length];
        edge = [a, b];
        shape = withVertex(s, hit.ring, hit.index + 1, e.pt); index = hit.index + 1; c.session.editShape = shape;
        const es = edgesBetween(mates, a, b, tol);
        const ins = insertVertex(mates, es, e.pt);
        const feats = mates.map((m) => ({ id: m.id, shape: ins.get(m.id) ?? m.shape }));
        shared = { refs: verticesAt(feats.filter((f) => ins.has(f.id)), e.pt, 1e-12), orig: new Map(feats.filter((f) => ins.has(f.id)).map((f) => [f.id, f.shape])) };
      } else {
        from = ring[hit.index];
        const refs = verticesAt(mates, from, tol);
        shared = { refs, orig: new Map(mates.filter((m) => refs.some((r) => r.id === m.id)).map((m) => [m.id, m.shape])) };
      }
      c.session.shared = { ...shared, moved: new Map(shared.orig) };
      c.session.vertexDrag = { start: e.pt, orig: shape, ring: hit.ring, index, moved: hit.kind === "mid", from, edge };
      c.refresh();
      return true;
    }
    // not on a point: pick the feature under the pointer
    const path = pickFeature(c, e.pt);
    if (path && path !== t.path) {
      if (!editableShape(c, path)) { c.status(`${c.vault.get(path)?.title} has no shape at the edit date`, "error"); return true; }
      c.select(path);
      c.setTool({ kind: "edit-shape", path });
      return true;
    }
    return false;   // empty space: let the map pan
  },
  move(e, c) {
    const dr = c.session.vertexDrag;
    if (!dr) return;
    dr.moved = true;
    const t = c.tool;
    const to = snapPoint(c, e.pt, { ctrl: e.ctrl, skip: t.kind === "edit-shape" ? t.path : undefined }).pt;
    c.session.editShape = moveVertex(dr.orig, dr.ring, dr.index, to);
    const sh = c.session.shared;
    if (sh?.refs.length) sh.moved = moveVertices([...sh.orig].map(([id, shape]) => ({ id, shape })), sh.refs, to);
    c.refresh();
  },
  async up(_e, c) {
    const dr = c.session.vertexDrag;
    const sh = c.session.shared;
    c.session.vertexDrag = null;
    c.session.shared = null;
    c.session.snapHit = null;
    const t = c.tool;
    if (!dr || !dr.moved || t.kind !== "edit-shape" || !t.path || !c.session.editShape) { c.refresh(); return; }
    const to = ringsOf(c.session.editShape)[dr.ring].pts[dr.index];
    const shapes = new Map<string, Shape>([[t.path, c.session.editShape], ...(sh?.refs.length ? sh.moved : [])]);
    const ev = pointEditsElsewhere(c, [...shapes.keys()], dr.from ?? null, dr.edge ?? null, to);
    await writeShapes(c, shapes, `${dr.edge ? "Add" : "Move"} a point of ${titles(c, [...shapes.keys()])}`, { extra: ev.ms, extraLabel: alsoText(ev.files) });
  },
  click(e, c) {
    // a click inside the feature chooses that part (Delete removes it); a drag still pans
    const t = c.tool, s = c.session.editShape;
    if (t.kind === "edit-shape" && t.path && s?.kind === "area" && s.polys.length > 1) {
      const k = s.polys.findIndex((poly) => inShape(e.pt, { kind: "area", polys: [poly] }));
      c.session.part = k >= 0 ? k : null;
      c.refresh();
    }
    return true;
  },
  key(e, c) {
    const t = c.tool, s = c.session.editShape, k = c.session.part;
    if ((e.key === "Delete" || e.key === "Backspace") && t.kind === "edit-shape" && t.path && s?.kind === "area" && k !== null && s.polys.length > 1) {
      e.preventDefault();
      c.session.part = null;
      void writeShapes(c, new Map([[t.path, { kind: "area", polys: s.polys.filter((_, i) => i !== k) }]]), `Remove a part of ${c.vault.get(t.path)?.title}`);
      return true;
    }
    if (e.key === "Escape" && k !== null) { c.session.part = null; c.refresh(); return true; }
    return false;
  },
  hint: (c) => c.tool.kind === "edit-shape" && c.tool.path
    ? `Drag a point to move it (squares are shared with a neighbour and move in both) · drag a small dot to add one · Alt+click deletes a point · click a part, then Delete removes it · Ctrl: no snapping${c.session.snapHit ? " · " + snapText(c.session.snapHit) : ""}`
    : "Click a feature to edit its points",
  overlay(c, d) {
    const s = c.session.editShape;
    const t = c.tool;
    if (t.kind !== "edit-shape" || !s || !t.path) return;
    if (s.kind === "area") {
      d.area(s.polys, { color: GOLD, weight: 2, fillOpacity: 0.1 });
      const k = c.session.part;
      if (k !== null && s.polys[k]) d.area([s.polys[k]], { color: "#ff7b72", weight: 3, fillColor: "#ff7b72", fillOpacity: 0.25 });
    } else for (const l of s.lines) d.line(l, { color: GOLD, weight: 3 });
    // neighbours that move with the point
    for (const [, m] of c.session.shared?.moved ?? []) {
      if (m.kind === "area") d.area(m.polys, { color: GOLD, weight: 1.5, dashArray: "5 4", fillOpacity: 0.05 });
      else for (const l of m.lines) d.line(l, { color: GOLD, weight: 2, dashArray: "5 4" });
    }
    const flags = c.session.vertexDrag ? null : sharedFlags(c, t.path, s);
    const half = 5 / c.scale();
    ringsOf(s).forEach(({ pts, closed }, ri) => {
      pts.forEach((q, k) => {
        if (flags?.[ri]?.[k]) d.area([[[[q[0] - half, q[1] - half], [q[0] + half, q[1] - half], [q[0] + half, q[1] + half], [q[0] - half, q[1] + half]]]], { color: INK, weight: 1.5, fillColor: GOLD, fillOpacity: 1 });
        else d.dot(q, { radius: 5, color: INK, fillColor: GOLD, fillOpacity: 1, weight: 1.5 });
        const nx = pts[(k + 1) % pts.length];
        if (k < pts.length - 1 || closed) d.dot([(q[0] + nx[0]) / 2, (q[1] + nx[1]) / 2], { radius: 3, color: GOLD, fillColor: INK, fillOpacity: 0.8, weight: 1 });
      });
    });
    if (c.session.vertexDrag) snapDot(c, d);
  },
};

// ---------------------------------------------------------------- select (pick, move, rotate, scale)

/** The selected feature's box and handles, in space units. */
export function selectionHandles(c: ToolCtx, shape: Shape) {
  const [x0, y0, x1, y1] = bboxOf(shape);
  const center: Pt = [(x0 + x1) / 2, (y0 + y1) / 2];
  const corners: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  // the round handle sits above the box, or below it when the top is under the options bar
  const top = c.pxOf([center[0], y0]), bottom = c.pxOf([center[0], y1]);
  const rot = c.map.containerPointToLatLng((top.y - 24 > 90 ? [top.x, top.y - 24] : [bottom.x, bottom.y + 24]) as any);
  return { box: [x0, y0, x1, y1] as const, center, corners, rotate: [rot.lng, -rot.lat] as Pt };
}

const angleOf = (c: Pt, p: Pt) => Math.atan2(p[1] - c[1], p[0] - c[0]);

export const selectTool: ToolImpl = {
  down(e, c) {
    const sel = c.selected ? editableShape(c, c.selected) : null;
    // a handle of the selected feature
    if (sel) {
      const h = selectionHandles(c, sel.s.shape);
      const near = (q: Pt) => c.pxOf(q).distanceTo(e.px) <= 7;
      const kind = near(h.rotate) ? "rotate" : h.corners.some(near) ? "scale" : null;
      if (kind) {
        c.container.setPointerCapture(e.pointerId);
        c.session.xform = { path: sel.n.path, kind, start: e.pt, startPx: e.px, orig: sel.s.shape, center: h.center, preview: null, moved: false };
        return true;
      }
    }
    // markers keep their own click and drag (MapView)
    if (markerAt(c, e.px)) return false;
    const path = pickFeature(c, e.pt);
    if (!path) return false;   // empty space: pan (a click without a drag clears the selection)
    const ed = editableShape(c, path);
    if (path !== c.selected) c.select(path);
    if (!ed) { c.status(`${c.vault.get(path)?.title}: its shape at the edit date isn't on this map`, "error"); return true; }
    c.container.setPointerCapture(e.pointerId);
    c.session.xform = { path, kind: "move", start: e.pt, startPx: e.px, orig: ed.s.shape, center: e.pt, preview: null, moved: false };
    return true;
  },
  move(e, c) {
    const x = c.session.xform;
    if (!x) return;
    if (!x.moved && x.startPx.distanceTo(e.px) < 3) return;
    x.moved = true;
    if (x.kind === "move") x.preview = translate(x.orig, e.pt[0] - x.start[0], e.pt[1] - x.start[1]);
    else if (x.kind === "rotate") {
      let a = angleOf(x.center, e.pt) - angleOf(x.center, x.start);
      if (e.shift) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);   // 15° steps
      x.preview = rotate(x.orig, x.center, a);
    } else {
      const k = Math.max(0.02, dist(x.center, e.pt) / Math.max(1e-9, dist(x.center, x.start)));
      x.preview = scale(x.orig, x.center, k);
    }
    c.refresh();
  },
  async up(_e, c) {
    const x = c.session.xform;
    c.session.xform = null;
    if (!x) return;
    if (!x.moved || !x.preview) { c.refresh(); return; }
    const shape = roundShape(x.preview, stepFor(c));
    try { await saveShape(c, x.path, shape, (t) => `${x.kind === "move" ? "Move" : x.kind === "rotate" ? "Rotate" : "Scale"} ${t}`); }
    finally { c.refresh(); }   // a failed save mustn't leave the preview behind
  },
  dbl(e, c) {
    // double-click a feature: edit its points
    const path = pickFeature(c, e.pt);
    if (path && editableShape(c, path)) { c.select(path); c.setTool({ kind: "edit-shape", path }); return true; }
    return !!markerAt(c, e.px) ? false : true;
  },
  click(e, c) {
    if (markerAt(c, e.px)) return false;   // MapView selects the marker
    if (!pickFeature(c, e.pt) && !c.session.xform) c.select(null);
    return true;
  },
  key(e, c) {
    if (e.key === "Escape" && c.selected) { c.select(null); return true; }
    return false;
  },
  hint: (c) => c.selected
    ? "Drag to move · drag a corner to scale · drag the round handle to rotate (Shift: 15° steps) · double-click to edit points"
    : "Click a feature to select it · double-click to edit its points · drag places as usual",
  overlay(c, d) {
    const x = c.session.xform;
    const sel = c.selected ? editableShape(c, c.selected) : null;
    if (!sel) return;
    const shape = x?.preview ?? sel.s.shape;
    if (x?.preview) {
      if (shape.kind === "area") d.area(shape.polys, { color: GOLD, weight: 2, fillColor: GOLD, fillOpacity: 0.12 });
      else for (const l of shape.lines) d.line(l, { color: GOLD, weight: 3 });
    } else if (shape.kind === "area") d.area(shape.polys, { color: GOLD, weight: 2, fill: false });
    else for (const l of shape.lines) d.line(l, { color: GOLD, weight: 4, opacity: 0.8 });
    const h = selectionHandles(c, shape);
    const [x0, y0, x1, y1] = h.box;
    d.line([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], { color: GOLD, weight: 1, dashArray: "4 4", opacity: 0.8 });
    const mid: Pt = [h.center[0], h.rotate[1] < y0 ? y0 : y1];
    d.line([mid, h.rotate], { color: GOLD, weight: 1 });
    for (const q of h.corners) d.dot(q, { radius: 4, color: INK, fillColor: GOLD, fillOpacity: 1, weight: 1.5 });
    d.dot(h.rotate, { radius: 5, color: GOLD, fillColor: INK, fillOpacity: 1, weight: 2 });
  },
};

export const TOOL_IMPLS: Record<string, ToolImpl> = { measure: measureTool, inspect: inspectTool, draw: penTool, "edit-shape": directTool, select: selectTool };

export type { ToolPointer };
