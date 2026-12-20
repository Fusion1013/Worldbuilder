/**
 * Structural tools (MAP-EDITOR.md §5.3, §5.4, §8.1, §8.3): Reshape (`R`), Knife (`K`), Subdivide,
 * and the operations with options and a preview (weld, merge, offset, smooth, simplify, roughen,
 * clip, convert) that the Selection card starts.
 */
import {
  areaOutline, chaikinLine, closeLine, formatArea, intersection, lineToArea, multiArea, offsetArea, redistribute, replaceSection, reshapeArea,
  roughen, simplify, simplifyArea, smoothArea, splitByLine, union, verticesAt, voronoiSplit, weld,
  type MultiPoly, type Mutation, type NoteRecord, type Pt, type Shape,
} from "@worldbuilder/core";
import { newFeatureMutations } from "../shapeedit.ts";
import { maskArea, neighboursOf, paintStep, parentOf, ruleOf, snapPoint, snapText, writeAreas, layerFeatures, areaOf } from "./layers.ts";
import { pickFeature, editableShape } from "./pick.ts";
import { snapDot } from "./tools.ts";
import { alsoText, layerMates, otherVersionEdits, shareTol, versionFiles } from "./topo.ts";
import { datedVersions, editDateKey, writeShapes } from "./write.ts";
import type { ShapeOp, SplitPart, ToolCtx, ToolImpl, ToolPointer } from "./tool.ts";

const GOLD = "#ffd166", RED = "#ff7b72", GREEN = "#3fb950";
export const PART_COLORS = ["#ffd166", "#58a6ff", "#3fb950", "#ff7b72", "#d2a8ff", "#f0883e", "#56d4dd", "#e3b341"];
const units = (c: ToolCtx) => c.vault.spaceDef(c.space).units ?? "";
const title = (c: ToolCtx, p: string) => c.vault.get(p)?.title ?? p;

// ---------------------------------------------------------------- freehand strokes (reshape, knife)

function strokeDown(e: ToolPointer, c: ToolCtx) {
  try { c.container.setPointerCapture(e.pointerId); } catch { /* untracked pointer */ }
  c.session.stroke = { pts: [snapPoint(c, e.pt, { ctrl: e.ctrl, extra: ["layer", "coast"] }).pt], pressure: [], subtract: false, lastPx: e.px };
  c.refresh();
}
function strokeMove(e: ToolPointer, c: ToolCtx) {
  const st = c.session.stroke;
  if (!st) { c.session.snapHit = null; snapPoint(c, e.pt, { ctrl: e.ctrl, extra: ["layer", "coast"] }); c.refresh(); return; }
  if (st.lastPx.distanceTo(e.px) < 2) return;
  st.pts.push(e.pt); st.lastPx = e.px;
  c.refresh();
}
function strokeEnd(e: ToolPointer, c: ToolCtx): Pt[] | null {
  const st = c.session.stroke;
  c.session.stroke = null;
  if (!st || st.pts.length < 2) { c.refresh(); return null; }
  const end = snapPoint(c, e.pt, { ctrl: e.ctrl, extra: ["layer", "coast"] }).pt;
  const pts = simplify([...st.pts, end], 1.5 / c.scale());
  c.session.snapHit = null;
  return pts.length >= 2 ? pts : null;
}
function strokeOverlay(c: ToolCtx, d: Parameters<NonNullable<ToolImpl["overlay"]>>[1], color: string) {
  const st = c.session.stroke;
  if (st) { d.line(st.pts, { color: "#111", weight: 5, opacity: 0.5 }); d.line(st.pts, { color, weight: 2.5, dashArray: "6 4" }); }
  snapDot(c, d);
}

/** The feature a reshape or knife works on: the active or selected one, else the one under the line. */
function targetOf(c: ToolCtx, line: Pt[]): string | null {
  for (const p of [c.active, c.selected]) if (p && editableShape(c, p)) return p;
  const mid = line[Math.floor(line.length / 2)];
  return pickFeature(c, mid) ?? pickFeature(c, line[0]);
}

/** Pass an edit of one area on to its neighbours (exclusive layers): what it gains, and what it gives up. */
function withNeighbours(c: ToolCtx, n: NoteRecord, before: MultiPoly, after: MultiPoly): { changed: Map<string, MultiPoly>; text: string } {
  const nb = neighboursOf(c, n);
  if (!nb.length) return { changed: new Map([[n.path, after]]), text: "" };
  const r = redistribute(n.path, before, after, nb, Math.max(paintStep(c), shareTol(c)) * 4);
  const bits = [...[...r.taken].map(([p, a]) => `takes ${formatArea(a, units(c))} from ${title(c, p)}`), ...[...r.given].map(([p, a]) => `gives ${formatArea(a, units(c))} to ${title(c, p)}`)];
  return { changed: r.changed, text: bits.length ? ` (${bits.join(", ")})` : "" };
}

// ---------------------------------------------------------------- reshape

export const reshapeTool: ToolImpl = {
  down(e, c) { strokeDown(e, c); return true; },
  move: strokeMove,
  async up(e, c) {
    const line = strokeEnd(e, c);
    if (!line) return;
    const path = targetOf(c, line);
    const ed = path ? editableShape(c, path) : null;
    if (!path || !ed) { c.status("Select a feature (or make one active), then draw from its border out and back", "error"); c.refresh(); return; }
    const tol = 12 / c.scale();
    const n = ed.n, s = ed.s.shape;
    if (s.kind === "line") {
      const lines = s.lines.map((l) => replaceSection(l, line, tol));
      const k = lines.findIndex(Boolean);
      if (k < 0) { c.status(`Start and end the line on ${n.title}`, "error"); c.refresh(); return; }
      await writeShapes(c, new Map([[path, { kind: "line", lines: s.lines.map((l, i) => (i === k ? lines[k]! : l)) }]]), `Reshape ${n.title}`);
      return;
    }
    const r = reshapeArea(s.polys, line, tol);
    if (!r) { c.status(`Start and end the line on ${n.title}'s border (or draw across it)`, "error"); c.refresh(); return; }
    const res = withNeighbours(c, n, s.polys, r.polys);
    // the same reshape in other versions that have the stretch it replaces
    const st = shareTol(c);
    const ev = c.session.otherVersions
      ? otherVersionEdits(c, [path], (_p, v) => {
        if (v.kind !== "area") return null;
        const ring = v.polys.flat();
        if (!r.replaced.every((q) => verticesAt([{ id: "v", shape: v }], q, st).length) || !ring.length) return null;
        const rr = reshapeArea(v.polys, line, tol);
        return rr ? { kind: "area", polys: rr.polys } : null;
      })
      : { ms: [], files: [] };
    await writeAreas(c, res.changed, `Reshape ${n.title}${res.text}`, { extra: ev.ms, extraLabel: alsoText(ev.files) });
  },
  hint: (c) => `Draw from a border out and back to it: the stretch between is replaced${c.session.otherVersions ? " (in other versions too)" : ""} · a shared border changes in both features · Ctrl: no snapping${c.session.snapHit ? " · " + snapText(c.session.snapHit) : ""}`,
  overlay: (c, d) => strokeOverlay(c, d, GOLD),
};

// ---------------------------------------------------------------- knife (split)

export const knifeTool: ToolImpl = {
  down(e, c) { if (c.session.split) return false; strokeDown(e, c); return true; },
  move: strokeMove,
  async up(e, c) {
    const line = strokeEnd(e, c);
    if (!line) return;
    const path = targetOf(c, line);
    const ed = path ? editableShape(c, path) : null;
    if (!path || !ed || ed.s.shape.kind !== "area") { c.status("Draw the knife line across an area (select it first if others are in the way)", "error"); c.refresh(); return; }
    const parts = splitByLine(ed.s.shape.polys, line);
    if (!parts) { c.status(`The line doesn't cut ${ed.n.title} in two: draw it right across`, "error"); c.refresh(); return; }
    c.session.split = { path, parts: parts.map((polys, i): SplitPart => ({ polys, to: i === 0 ? "keep" : "new", name: `${ed.n.title} ${i + 1}`, target: "" })) };
    c.status(`${ed.n.title} splits into ${parts.length} parts: choose what each becomes in the options bar`);
    c.refresh();
  },
  key(e, c) {
    if (e.key === "Escape" && c.session.split) { c.session.split = null; c.refresh(); return true; }
    if (e.key === "Enter" && c.session.split) { void applySplit(c); return true; }
    return false;
  },
  hint: (c) => c.session.split ? "Choose what each part becomes, then Apply (Enter) · Esc cancels" : "Draw a line across a feature to split it",
  overlay(c, d) {
    const sp = c.session.split;
    if (sp) sp.parts.forEach((p, i) => {
      d.area(p.polys, { color: PART_COLORS[i % PART_COLORS.length], weight: 2.5, fillColor: PART_COLORS[i % PART_COLORS.length], fillOpacity: 0.3 });
      const [x0, y0, x1, y1] = boxOfMulti(p.polys);
      d.text([(x0 + x1) / 2, (y0 + y1) / 2], String(i + 1), "wb-area-label wb-part-label");
    });
    strokeOverlay(c, d, RED);
  },
};

function boxOfMulti(m: MultiPoly): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of m) for (const [x, y] of p[0]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}

/** A new feature note next to another: same type and folder, a sibling (same `part-of`) unless a parent is given. */
function childNote(c: ToolCtx, of: NoteRecord, name: string, polys: MultiPoly, parent?: NoteRecord): Mutation[] | string {
  const folder = of.path.includes("/") ? of.path.slice(0, of.path.lastIndexOf("/")) : "";
  const props: Record<string, unknown> = {};
  if (parent) props["part-of"] = `[[${parent.title}]]`;
  else if (of.data["part-of"] !== undefined) props["part-of"] = of.data["part-of"];
  // a split part is the same kind of land: it keeps the attributes the shape provides (biome, climate…)
  if (!parent) for (const f of c.vault.schemas.resolve(of.type)?.fields ?? [])
    if (f.provides && of.data[f.name] !== undefined && of.data[f.name] !== null && of.data[f.name] !== "") props[f.name] = of.data[f.name];
  // a feature with dated versions: the new one exists from the edit date
  const from = datedVersions(c, of).length && c.editCursor !== null ? editDateKey(c, of) : undefined;
  return newFeatureMutations(c.vault, { folder, name, type: of.type, space: c.space, shape: { kind: "area", polys }, props, from });
}

/** Write the split: kept parts stay, the others become new notes or join existing ones. One step. */
export async function applySplit(c: ToolCtx): Promise<boolean> {
  const sp = c.session.split;
  if (!sp) return false;
  const n = c.vault.get(sp.path);
  if (!n) return false;
  const keep = sp.parts.filter((p) => p.to === "keep");
  if (!keep.length) { c.status(`Keep at least one part in ${n.title}`, "error"); return false; }
  const changed = new Map<string, MultiPoly>([[n.path, union(keep.map((p) => p.polys))]]);
  const extra: Mutation[] = [];
  const made: string[] = [];
  for (const p of sp.parts) {
    if (p.to === "new") {
      const ms = childNote(c, n, p.name.trim(), p.polys);
      if (typeof ms === "string") { c.status(ms, "error"); return false; }
      extra.push(...ms); made.push(p.name.trim());
    } else if (p.to === "existing") {
      const t = c.vault.get(p.target);
      if (!t) { c.status("Choose the feature that gets the part", "error"); return false; }
      changed.set(t.path, union([changed.get(t.path) ?? areaOf(c, t), p.polys]));
    }
  }
  const label = `Split ${n.title}` + (made.length ? ` (new: ${made.join(", ")})` : "") + ([...changed.keys()].length > 1 ? ` (parts to ${[...changed.keys()].filter((k) => k !== n.path).map((k) => title(c, k)).join(", ")})` : "");
  const ok = await writeAreas(c, changed, label, { extra });
  if (ok) { c.session.split = null; c.refresh(); }
  return ok;
}

// ---------------------------------------------------------------- subdivide (Voronoi)

export function subdivideParts(c: ToolCtx): MultiPoly[] {
  const t = c.tool;
  if (t.kind !== "subdivide") return [];
  const n = c.vault.get(t.path);
  const polys = n ? areaOf(c, n) : [];
  return polys.length && c.session.seeds.length >= 2 ? voronoiSplit(polys, c.session.seeds) : [];
}

export async function applySubdivide(c: ToolCtx): Promise<boolean> {
  const t = c.tool;
  if (t.kind !== "subdivide") return false;
  const n = c.vault.get(t.path);
  const parts = subdivideParts(c).filter((p) => p.length);
  if (!n || parts.length < 2) { c.status("Drop at least two seed points inside it", "error"); return false; }
  const extra: Mutation[] = [];
  const step = paintStep(c);
  for (let i = 0; i < parts.length; i++) {
    const ms = childNote(c, n, `${n.title} ${i + 1}`, roundTo(parts[i], step), n);
    if (typeof ms === "string") { c.status(ms, "error"); return false; }
    extra.push(...ms);
  }
  const ok = await writeShapes(c, new Map(), `Subdivide ${n.title} into ${parts.length} parts`, { extra });
  if (ok) { c.session.seeds = []; c.setTool({ kind: "select" }); }
  return ok;
}
const roundTo = (m: MultiPoly, step: number) => m.map((p) => p.map((r) => r.map(([x, y]) => [Math.round(x / step) * step, Math.round(y / step) * step] as Pt)));

export const subdivideTool: ToolImpl = {
  down(e, c) {
    const t = c.tool;
    if (t.kind !== "subdivide") return false;
    const n = c.vault.get(t.path);
    if (!n || !areaOf(c, n).length) return false;
    c.session.seeds = [...c.session.seeds, e.pt];
    c.refresh();
    return true;
  },
  key(e, c) {
    if (e.key === "Enter") { e.preventDefault(); void applySubdivide(c); return true; }
    if (e.key === "Backspace") { e.preventDefault(); c.session.seeds = c.session.seeds.slice(0, -1); c.refresh(); return true; }
    if (e.key === "Escape") { c.session.seeds = []; c.setTool({ kind: "select" }); return true; }
    return false;
  },
  hint: (c) => `Click to drop a seed for each part (${c.session.seeds.length} so far) · Enter creates the parts as new notes · Backspace removes the last · Esc cancels`,
  overlay(c, d) {
    subdivideParts(c).forEach((p, i) => d.area(p, { color: PART_COLORS[i % PART_COLORS.length], weight: 2, fillColor: PART_COLORS[i % PART_COLORS.length], fillOpacity: 0.25 }));
    c.session.seeds.forEach((q, i) => { d.dot(q, { radius: 5, color: "#111", fillColor: PART_COLORS[i % PART_COLORS.length], fillOpacity: 1, weight: 2 }); d.text(q, String(i + 1), "wb-area-label wb-part-label"); });
  },
};

// ---------------------------------------------------------------- operations with a preview

export const OP_LABELS: Record<ShapeOp, string> = {
  weld: "Weld borders", merge: "Merge", offset: "Grow or shrink", smooth: "Smooth", simplify: "Simplify", roughen: "Roughen",
  "clip-land": "Clip to land", "clip-parent": "Clip to parent", convert: "Convert",
};

/** What an operation would do, for the preview and for Apply. */
export function opResult(c: ToolCtx): NonNullable<ToolCtx["session"]["opPreview"]> | null {
  const t = c.tool;
  if (t.kind !== "shape-op") return null;
  const o = c.session.op;
  const key = `${c.version}|${c.editCursor}|${t.path}|${t.op}|${JSON.stringify(o)}|${Math.round(c.scale() * 1000)}`;
  if (c.session.opPreview?.key === key) return c.session.opPreview;
  const fail = (error: string) => (c.session.opPreview = { key, shapes: new Map(), text: "", error });
  const ed = editableShape(c, t.path);
  if (!ed) return fail("It has no shape at the edit date");
  const n = ed.n, s = ed.s.shape;
  const px = 1 / c.scale();
  const done = (shapes: Map<string, Shape>, text: string, moves?: { from: Pt; to: Pt }[]) => (c.session.opPreview = { key, shapes, text, moves });
  const areas = (m: Map<string, MultiPoly>) => new Map([...m].map(([k, v]) => [k, { kind: "area", polys: v } as Shape]));
  if (t.op === "weld") {
    if (s.kind !== "area") return fail("Weld joins area borders");
    const w = weld([{ id: n.path, shape: s }, ...layerMates(c, n.path)], 4 * px);
    if (!w.moves.length) return fail(`No border of the layer is within 4 px of ${n.title}'s but off it`);
    return done(w.changed, `Moves ${w.moves.length} point${w.moves.length === 1 ? "" : "s"} of ${[...w.changed.keys()].map((p) => title(c, p)).join(", ")} onto ${n.title}'s border`, w.moves);
  }
  if (t.op === "convert") {
    if (s.kind === "area") return done(new Map([[n.path, { kind: "line", lines: areaOutline(s.polys) }]]), `${n.title} becomes its outline (a line)`);
    const w = Number(o.width);
    if (o.convertTo === "area" && !(w > 0)) {
      const closed = union(s.lines.map(closeLine));
      return closed.length ? done(new Map([[n.path, { kind: "area", polys: closed }]]), `${n.title}'s line is closed into an area`) : fail("The line is too short to close");
    }
    return w > 0 ? done(new Map([[n.path, { kind: "area", polys: lineToArea(s.lines, w) }]]), `${n.title} becomes an area ${o.width} ${units(c)} wide`) : fail("Give a width");
  }
  if (s.kind === "line") {
    if (t.op === "smooth") return done(new Map([[n.path, { kind: "line", lines: s.lines.map((l) => chaikinLine(l, o.strength)) }]]), `Smooths ${n.title}`);
    if (t.op === "simplify") return done(new Map([[n.path, { kind: "line", lines: s.lines.map((l) => simplify(l, o.strength * px)) }]]), `Simplifies ${n.title}`);
    return fail("That works on areas");
  }
  const polys = s.polys;
  let after: MultiPoly;
  if (t.op === "merge") {
    const other = c.vault.get(o.mergeWith);
    const op = other ? areaOf(c, other) : [];
    if (!other || !op.length) return fail("Choose the feature to merge into it");
    return done(new Map([[n.path, { kind: "area", polys: union([polys, op]) }]]), `${other.title} is merged into ${n.title} (${formatArea(multiArea(op), units(c))}); ${other.title} ${o.mergeKeep === "drop" ? "keeps its note but loses its shape" : `becomes part of ${n.title}`}`);
  }
  if (t.op === "clip-land" || t.op === "clip-parent") {
    const m = t.op === "clip-land" ? maskFor(c, "land") : parentArea(c, n);
    if (!m) return fail(t.op === "clip-land" ? "There's no land (landmass or island) on this map" : `${n.title} has no parent region with a shape here`);
    after = intersection(polys, m);
    const cut = multiArea(polys) - multiArea(after);
    if (!after.length) return fail(`Nothing of ${n.title} is inside it`);
    return cut > 0 ? done(new Map([[n.path, { kind: "area", polys: after }]]), `Removes ${formatArea(cut, units(c))} of ${n.title}`) : fail(`${n.title} is already inside`);
  }
  if (t.op === "offset") {
    const d = Number(o.distance);
    if (!d) return fail(`Give a distance in ${units(c) || "map units"} (negative shrinks)`);
    after = offsetArea(polys, d);
  } else if (t.op === "smooth") after = smoothArea(polys, o.strength, 0.5 * px);
  else if (t.op === "simplify") after = simplifyArea(polys, o.strength * px);
  else after = roughen(polys, o.strength * 2 * px, 6 * px, 7);
  if (!after.length) return fail(`That leaves nothing of ${n.title}`);
  const r = withNeighbours(c, n, polys, after);
  return done(areas(r.changed), `${OP_LABELS[t.op]} ${n.title}: ${formatArea(multiArea(after) - multiArea(polys), units(c))}${r.text}`);
}

function maskFor(c: ToolCtx, k: "land"): MultiPoly | null {
  const saved = c.session.paint.mask;
  c.session.paint.mask = k;
  try { return maskArea(c).area; } finally { c.session.paint.mask = saved; }
}
function parentArea(c: ToolCtx, n: NoteRecord): MultiPoly | null {
  const p = parentOf(c, n);
  const pn = p ? c.vault.get(p) : undefined;
  const a = pn ? areaOf(c, pn) : [];
  return a.length ? a : null;
}

/** Apply the previewed operation (one undo step). */
export async function applyOp(c: ToolCtx): Promise<boolean> {
  const t = c.tool;
  const r = opResult(c);
  if (t.kind !== "shape-op" || !r || r.error) { if (r?.error) c.status(r.error, "error"); return false; }
  const n = c.vault.get(t.path)!;
  const extra: Mutation[] = [];
  if (t.op === "merge") {
    const other = c.vault.get(c.session.op.mergeWith)!;
    if (c.session.op.mergeKeep === "part-of") extra.push({ kind: "setProperty", path: other.path, key: "part-of", value: `[[${n.title}]]` });
    else extra.push(...dropShape(c, other));
  }
  const label = t.op === "merge" ? `Merge ${c.vault.get(c.session.op.mergeWith)?.title} into ${n.title}` : t.op === "weld" ? `Weld borders to ${n.title}` : `${OP_LABELS[t.op]} ${n.title}`;
  const areaOnly = [...r.shapes].every(([, s]) => s.kind === "area");
  const ok = areaOnly
    ? await writeAreas(c, new Map([...r.shapes].map(([k, s]) => [k, (s as { polys: MultiPoly }).polys])), label, { extra })
    : await writeShapes(c, r.shapes, label, { extra });
  if (ok) { c.session.opPreview = null; c.setTool({ kind: "select" }); }
  return ok;
}

/** A merged feature keeps its note but loses its shape at the edit date. */
function dropShape(c: ToolCtx, n: NoteRecord): Mutation[] {
  const key = c.vault.shapeKeyAt(n, c.editCursor);
  if (!key) return [];
  if (datedVersions(c, n).length && c.editCursor !== null) {
    const k = `shape@${editDateKey(c, n)}`;
    // from the edit date on there is no shape (an empty dated value)
    return [{ kind: "setProperty", path: n.path, key: k, value: "" }];
  }
  const s = c.vault.shapeAt(n, c.editCursor);
  return [{ kind: "deleteProperty", path: n.path, key }, ...(s && versionFiles(c, n).length === 1 ? [{ kind: "trash", path: s.path } as Mutation] : [])];
}

export const shapeOpTool: ToolImpl = {
  key(e, c) {
    if (e.key === "Enter") { e.preventDefault(); void applyOp(c); return true; }
    if (e.key === "Escape") { c.session.opPreview = null; c.setTool({ kind: "select" }); return true; }
    return false;
  },
  down: () => false,
  hint: (c) => { const r = opResult(c); return r?.error ? r.error : `${r?.text ?? ""} · Enter applies · Esc cancels`; },
  overlay(c, d) {
    const r = opResult(c);
    if (!r || r.error) return;
    for (const [, s] of r.shapes) {
      if (s.kind === "area") d.area(s.polys, { color: GOLD, weight: 2, dashArray: "6 4", fillColor: GOLD, fillOpacity: 0.12 });
      else for (const l of s.lines) d.line(l, { color: GOLD, weight: 3, dashArray: "6 4" });
    }
    for (const m of r.moves ?? []) { d.line([m.from, m.to], { color: RED, weight: 2 }); d.dot(m.to, { radius: 3, color: GREEN, fillColor: GREEN, fillOpacity: 1, weight: 1 }); }
  },
};

/** Layer features a part can go to (a split) or that can be merged in. */
export const layerOthers = (c: ToolCtx, path: string) => {
  const n = c.vault.get(path);
  return n ? layerFeatures(c, ruleOf(c, n.type).layer, path).map((f) => c.vault.get(f.id)!).filter(Boolean) : [];
};

export const STRUCT_IMPLS: Record<string, ToolImpl> = { reshape: reshapeTool, knife: knifeTool, subdivide: subdivideTool, "shape-op": shapeOpTool };

