import { dist, formatLength, lineLength, type Pt, type Shape } from "@worldbuilder/core";
import { shapeMutations } from "../shapeedit.ts";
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
  return c.run(label(n.title), shapeMutations(c.vault, n, c.editCursor, shape, c.space));
}

/** A rounding step for coordinates written after a drag: well under a pixel at this zoom. */
const stepFor = (c: ToolCtx) => 10 ** Math.floor(Math.log10(0.25 / c.scale()));

// ---------------------------------------------------------------- measure

export const measureTool: ToolImpl = {
  down(e, c) {
    const m = c.session.measure;
    c.session.measure = m.done ? { pts: [e.pt], done: false } : { ...m, pts: [...m.pts, e.pt] };
    c.refresh();
    return true;
  },
  move(e, c) { const m = c.session.measure; if (!m.done) { m.hover = e.pt; c.refresh(); } },
  dbl(_e, c) { const m = c.session.measure; c.session.measure = { ...m, done: true, hover: undefined, pts: dedupe(m.pts, 3 / c.scale()) }; c.refresh(); return true; },
  key(e, c) {
    const m = c.session.measure;
    if (e.key === "Escape" && m.pts.length) { c.session.measure = { pts: [], done: false }; c.refresh(); return true; }
    if (e.key === "Enter") { c.session.measure = { ...m, done: true, hover: undefined }; c.refresh(); return true; }
    return false;
  },
  hint: () => "Click to measure · double-click or Enter to finish · Esc clears · M to stop",
  overlay(c, d) {
    const m = c.session.measure;
    if (!m.pts.length) return;
    const pts = m.done || !m.hover ? m.pts : [...m.pts, m.hover];
    // white on a dark halo: link lines are gold, so the ruler mustn't be
    d.line(pts, { color: "#111", weight: 5, opacity: 0.7 });
    d.line(pts, { color: "#fff", weight: 2.5, dashArray: "8 6" });
    for (const q of m.pts) d.dot(q, { radius: 4, color: "#fff", fillColor: "#111", fillOpacity: 1, weight: 2 });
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
  down(e, c) { c.session.inspectDown = e.px; return false; },   // a click inspects; a drag still pans
  click(e, c) {
    const d0 = c.session.inspectDown;
    c.session.inspectDown = null;
    if (d0 && d0.distanceTo(e.px) > 5) return true;   // that was a pan
    // a marker under the pointer: inspect its place, and say which note it is
    const m = markerAt(c, e.px);
    c.onInspect?.(m ? { at: m.at, note: m.path } : { at: e.pt });
    return true;
  },
  key(e, c) { if (e.key === "Escape" && c.pin) { c.onInspect?.(null); return true; } return false; },
  hint: () => "Click a point to see what is there · drag to pan · Esc clears the pin · I to stop",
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
    if (e.key === "Enter") { e.preventDefault(); void finishDraw(c); return true; }
    if (e.key === "Backspace") { e.preventDefault(); c.session.draft = c.session.draft.slice(0, -1); c.refresh(); return true; }
    if (e.key === "Escape" && c.session.draft.length) { c.session.draft = []; c.refresh(); return true; }
    return false;
  },
  hint: (c) => c.tool.kind === "draw" ? `Click to add points · click the first point, double-click or Enter to finish the ${c.tool.shape} · Backspace removes the last · Esc cancels · Ctrl: no snapping${c.session.snapHit ? " · " + snapText(c.session.snapHit) : ""}` : "",
  overlay(c, d) {
    const t = c.tool;
    const draft = c.session.draft;
    if (t.kind !== "draw" || !draft.length) return;
    const pts = c.session.hover ? [...draft, c.session.hover] : draft;
    if (t.shape === "area" && pts.length >= 3) d.area([[pts]], { color: GOLD, weight: 2, fillOpacity: 0.12 });
    else d.line(pts, { color: GOLD, weight: 2 });
    draft.forEach((q, k) => d.dot(q, { radius: k === 0 && t.shape === "area" && draft.length >= 3 ? 6 : 4, color: GOLD, fillColor: INK, fillOpacity: 1, weight: 2 }));
    snapDot(c, d);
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

export const directTool: ToolImpl = {
  down(e, c) {
    const t = c.tool;
    if (t.kind !== "edit-shape") return false;
    const s = c.session.editShape;
    const hit = s ? hitVertex(s, e.px, c.pxOf) : null;
    if (s && t.path && hit) {
      c.container.setPointerCapture(e.pointerId);
      if (e.alt && hit.kind === "vertex") {   // delete a point
        const next = withoutVertex(s, hit.ring, hit.index);
        if (next) void saveShape(c, t.path, next, (x) => `Delete a point of ${x}`);
        else c.status("That's the fewest points this shape can have", "error");
        return true;
      }
      let shape = s, index = hit.index;
      if (hit.kind === "mid") { shape = withVertex(s, hit.ring, hit.index + 1, e.pt); index = hit.index + 1; c.session.editShape = shape; }
      c.session.vertexDrag = { start: e.pt, orig: shape, ring: hit.ring, index, moved: hit.kind === "mid" };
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
    c.refresh();
  },
  async up(_e, c) {
    const dr = c.session.vertexDrag;
    c.session.vertexDrag = null;
    c.session.snapHit = null;
    const t = c.tool;
    if (!dr || !dr.moved || t.kind !== "edit-shape" || !t.path || !c.session.editShape) return;
    await saveShape(c, t.path, c.session.editShape, (x) => `Move a point of ${x}`);
  },
  click: () => true,
  hint: (c) => c.tool.kind === "edit-shape" && c.tool.path
    ? `Drag a point to move it (it snaps; Ctrl: no snapping) · drag a small dot to add one · Alt+click deletes a point · click another feature to edit it · Esc when done${c.session.snapHit ? " · " + snapText(c.session.snapHit) : ""}`
    : "Click a feature to edit its points",
  overlay(c, d) {
    const s = c.session.editShape;
    if (c.tool.kind !== "edit-shape" || !s) return;
    if (s.kind === "area") d.area(s.polys, { color: GOLD, weight: 2, fillOpacity: 0.1 });
    else for (const l of s.lines) d.line(l, { color: GOLD, weight: 3 });
    for (const { pts, closed } of ringsOf(s)) {
      pts.forEach((q, k) => {
        d.dot(q, { radius: 5, color: INK, fillColor: GOLD, fillOpacity: 1, weight: 1.5 });
        const nx = pts[(k + 1) % pts.length];
        if (k < pts.length - 1 || closed) d.dot([(q[0] + nx[0]) / 2, (q[1] + nx[1]) / 2], { radius: 3, color: GOLD, fillColor: INK, fillOpacity: 0.8, weight: 1 });
      });
    }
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
