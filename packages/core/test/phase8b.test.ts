import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { intersection, union, type MultiPoly, type Pt } from "../src/geometry.ts";
import { brushArea, eraseFeatures, lassoArea, multiArea, paintFeature, roundMulti, type PaintFeature } from "../src/edit/paint.ts";
import { fillFace } from "../src/edit/fill.ts";
import { SnapIndex } from "../src/edit/snap.ts";
import { cellRing, cellsAlong, continueLine, replaceSection, smoothLine } from "../src/edit/lines.ts";
import { parseSchema, SchemaSet, STARTER_SCHEMAS, writeSchemaText } from "../src/schema.ts";

const box = (x0: number, y0: number, x1: number, y1: number): MultiPoly => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// ---------- map.edit rules

test("map.edit: parsed, inherited and defaulted", () => {
  const set = new SchemaSet(Object.entries(STARTER_SCHEMAS).map(([t, y]) => parseSchema(t, y)));
  assert.deepEqual(set.editRule("region"), { layer: "political", exclusive: "siblings", clipTo: "parent", quick: ["ruler"] });
  assert.deepEqual(set.editRule("biome"), { layer: "environment", exclusive: true, clipTo: "land", quick: ["biome", "climate"] });
  // island extends landmass: same layer as water bodies, so land and water tile
  assert.equal(set.editRule("island").layer, "land and water");
  assert.equal(set.editRule("water-body").layer, "land and water");
  // no map.edit: an overlap layer named after the type
  assert.deepEqual(set.editRule("zone"), { layer: "zone", exclusive: false, clipTo: "none", quick: [] });
  assert.deepEqual(set.editRule("nope"), { layer: "nope", exclusive: false, clipTo: "none", quick: [] });
  const bad = parseSchema("x", "name: X\nmap:\n  edit: { exclusive: maybe, clip-to: sky }\n");
  assert.equal(bad.errors.length, 2);
});

test("map.edit: written by the schema editor without disturbing the rest", () => {
  const prev = "# my region\nname: Region\nmap:\n  marker: { size: 9 }\n";
  const out = writeSchemaText(prev, { name: "Region", fields: [], marker: { size: 9 }, label: {}, edit: { layer: "political", exclusive: "siblings", clipTo: "land", quick: ["ruler"] } });
  assert.match(out, /# my region/);
  assert.match(out, /edit: \{ layer: political, exclusive: siblings, clip-to: land, quick: \[ ruler \] \}/);
  const back = parseSchema("region", out);
  assert.deepEqual(back.edit, { layer: "political", exclusive: "siblings", clipTo: "land", quick: ["ruler"] });
  // clearing it removes the section
  const cleared = writeSchemaText(out, { name: "Region", fields: [], marker: { size: 9 }, label: {}, edit: {} });
  assert.doesNotMatch(cleared, /edit/);
});

// ---------- painting

test("paint: take from neighbours moves the border, one polygon gained is the other's loss", () => {
  const a: PaintFeature = { id: "A", shape: box(0, 0, 50, 100) }, b: PaintFeature = { id: "B", shape: box(50, 0, 100, 100) };
  const r = paintFeature({ active: a, neighbours: [b], stroke: box(40, 20, 70, 40), mode: "take", op: "add" });
  assert.ok(near(r.area, 400, 1e-6));
  assert.ok(near(r.taken.get("B")!, 400, 1e-6));
  const A = r.changed.get("A")!, B = r.changed.get("B")!;
  assert.ok(near(multiArea(A) + multiArea(B), 10000, 1e-6));
  assert.ok(multiArea(intersection(A, B)) < 1e-6);
});

test("paint: fill empty only leaves neighbours alone; overlap ignores the rule; subtract", () => {
  const a: PaintFeature = { id: "A", shape: box(0, 0, 50, 50) }, b: PaintFeature = { id: "B", shape: box(50, 0, 100, 50) };
  const stroke = box(40, 40, 70, 70);   // 300 of it over B, 600 of it empty, 100 over A
  const e = paintFeature({ active: a, neighbours: [b], stroke, mode: "empty", op: "add" });
  assert.ok(near(e.area, 600, 1e-6));
  assert.equal(e.changed.has("B"), false);
  const o = paintFeature({ active: a, neighbours: [b], stroke, mode: "overlap", op: "add" });
  assert.ok(near(o.area, 800, 1e-6));
  assert.equal(o.changed.has("B"), false);
  const s = paintFeature({ active: a, neighbours: [b], stroke, mode: "take", op: "subtract" });
  assert.ok(near(s.area, 100, 1e-6));
  assert.ok(near(multiArea(s.changed.get("A")!), 2400, 1e-6));
});

test("paint: the mask limits the stroke (land only stops at the coast)", () => {
  const land = box(0, 0, 60, 100);
  const a: PaintFeature = { id: "A", shape: box(0, 0, 30, 100) };
  const r = paintFeature({ active: a, neighbours: [], stroke: box(20, 0, 90, 10), mask: land, mode: "take", op: "add" });
  assert.ok(near(r.area, 300, 1e-6));   // 30..60 × 0..10
  const out = paintFeature({ active: a, neighbours: [], stroke: box(70, 0, 90, 10), mask: land, mode: "take", op: "add" });
  assert.equal(out.changed.size, 0);
});

test("paint: eraser removes the stroke from every feature it touches", () => {
  const r = eraseFeatures([{ id: "A", shape: box(0, 0, 50, 50) }, { id: "B", shape: box(50, 0, 100, 50) }, { id: "C", shape: box(0, 80, 10, 90) }], box(40, 0, 60, 10));
  assert.deepEqual([...r.changed.keys()].sort(), ["A", "B"]);
  assert.ok(near(r.area, 200, 1e-6));
});

test("paint: brush areas, round and square, and pressure", () => {
  const round = brushArea([[0, 0], [100, 0]], 5);
  assert.ok(near(multiArea(round), 100 * 10 + Math.PI * 25, 5));
  const square = brushArea([[0, 0], [100, 0]], 5, "square");
  assert.ok(near(multiArea(square), 110 * 10, 1e-6));
  const taper = brushArea([[0, 0], [50, 0], [100, 0]], [1, 5, 10]);
  assert.ok(multiArea(taper) > multiArea(brushArea([[0, 0], [100, 0]], 1)));
  // a fast stroke with two points far apart still makes one connected area
  assert.equal(brushArea([[0, 0], [500, 0]], 3).length, 1);
  assert.ok(near(multiArea(lassoArea([[0, 0], [10, 0], [10, 10], [0, 10]])), 100, 1e-9));
});

test("paint (property): random strokes into a tiling keep no overlap and no gap", () => {
  // four tiles of a 100 × 100 square, at a precision of 0.001
  const tiles = (): PaintFeature[] => [
    { id: "a", shape: box(0, 0, 50, 50) }, { id: "b", shape: box(50, 0, 100, 50) },
    { id: "c", shape: box(0, 50, 50, 100) }, { id: "d", shape: box(50, 50, 100, 100) },
  ];
  const pt = fc.tuple(fc.double({ min: -10, max: 110, noNaN: true }), fc.double({ min: -10, max: 110, noNaN: true })).map(([x, y]) => [x, y] as Pt);
  fc.assert(fc.property(
    fc.array(fc.record({ who: fc.integer({ min: 0, max: 3 }), pts: fc.array(pt, { minLength: 1, maxLength: 5 }), r: fc.double({ min: 0.5, max: 20, noNaN: true }), sub: fc.boolean() }), { minLength: 1, maxLength: 3 }),
    (strokes) => {
      const fs = tiles();
      const world = box(0, 0, 100, 100);
      for (const st of strokes) {
        const active = fs[st.who];
        const res = paintFeature({ active, neighbours: fs, stroke: brushArea(st.pts, st.r), mask: world, mode: "take", op: "add" });
        for (const f of fs) { const n = res.changed.get(f.id); if (n) f.shape = roundMulti(n, 0.001); }
      }
      const total = fs.reduce((s, f) => s + multiArea(f.shape), 0);
      assert.ok(near(total, 10000, 0.05), `areas add up to ${total}`);
      assert.ok(near(multiArea(union(fs.map((f) => f.shape))), 10000, 0.05));
      for (let i = 0; i < fs.length; i++) for (let j = i + 1; j < fs.length; j++) {
        const o = multiArea(intersection(fs[i].shape, fs[j].shape));
        assert.ok(o < 0.05, `${fs[i].id} and ${fs[j].id} overlap by ${o}`);
      }
    },
  ), { numRuns: 60 });
});

test("roundMulti: rounds, drops repeated points and collapsed rings", () => {
  const r = roundMulti([[[[0.00049, 0], [10.0004, 0], [10, 10.0001], [10, 10.0002], [0, 10]], [[1, 1], [1.0001, 1], [1, 1.0001]]]], 0.001);
  assert.deepEqual(r, [[[[0, 0], [10, 0], [10, 10], [0, 10]]]]);
});

// ---------- fill

test("fill: one click fills an island to its coast; a neighbour's face; leaks; already inside", () => {
  const land = union([box(0, 0, 40, 40), box(60, 0, 100, 40), box(0, 60, 30, 100)]);   // three islands
  const active: PaintFeature = { id: "T", shape: [] };
  const west: PaintFeature = { id: "W", shape: box(0, 60, 30, 100) };
  const view: [number, number, number, number] = [-20, -20, 120, 120];
  const r = fillFace({ at: [80, 20], active, neighbours: [west], view, mask: land });
  assert.ok(near(multiArea(r.face), 1600, 1e-6));
  assert.equal(r.leaks, false);
  // a click on another feature's island gives its face (to take, with *take from neighbours*)
  const w = fillFace({ at: [10, 70], active, neighbours: [west], view, mask: land });
  assert.equal(w.from, "W");
  assert.ok(near(multiArea(w.face), 1200, 1e-6));
  // no mask: the empty space between features reaches the view's edge
  const open = fillFace({ at: [50, 50], active, neighbours: [west], view });
  assert.equal(open.leaks, true);
  assert.equal(fillFace({ at: [50, 50], active, neighbours: [], view, mask: land }).reason, "outside-mask");
  assert.equal(fillFace({ at: [80, 20], active: { id: "T", shape: box(60, 0, 100, 40) }, neighbours: [], view, mask: land }).reason, "inside-active");
  // a hole closed by neighbours is a closed face
  const ring = [{ id: "N", shape: [[[[0, 0], [30, 0], [30, 30], [0, 30]], [[10, 10], [20, 10], [20, 20], [10, 20]]]] as MultiPoly }];
  const hole = fillFace({ at: [15, 15], active, neighbours: ring, view });
  assert.ok(near(multiArea(hole.face), 100, 1e-6));
  assert.equal(hole.leaks, false);
});

// ---------- snapping

test("snap: vertices before edges, tolerance, skip and sources", () => {
  const ix = new SnapIndex([
    { id: "coast", label: "The Western Continent", source: "coast", shape: { kind: "area", polys: box(0, 0, 100, 100) } },
    { id: "town", label: "Varn", source: "markers", point: [200, 50] },
    { id: "river", label: "The Grey", source: "lines", shape: { kind: "line", lines: [[[150, 0], [150, 100]]] } },
  ]);
  const v = ix.snap([99, 98.5], 3)!;
  assert.equal(v.kind, "vertex");
  assert.deepEqual(v.pt, [100, 100]);
  const e = ix.snap([101, 50], 3)!;
  assert.equal(e.kind, "edge");
  assert.deepEqual(e.pt, [100, 50]);
  assert.equal(e.label, "The Western Continent");
  assert.equal(ix.snap([105, 50], 3), null);
  assert.equal(ix.snap([201, 50], 3)!.kind, "point");
  assert.equal(ix.snap([151, 100], 3)!.kind, "vertex");   // a line's last point
  assert.equal(ix.snap([101, 50], 3, { skip: (id) => id === "coast" }), null);
  assert.equal(ix.snap([201, 50], 3, { sources: new Set(["coast"]) }), null);
});

test("snap: an index of 300 zones with 2,000 points answers in well under 2 ms", () => {
  const targets = Array.from({ length: 300 }, (_, k) => {
    const cx = (k % 20) * 100, cy = Math.floor(k / 20) * 100;
    const ring = Array.from({ length: 2000 }, (_, i) => { const t = (i / 2000) * Math.PI * 2; return [cx + Math.cos(t) * 48, cy + Math.sin(t) * 48] as Pt; });
    return { id: `z${k}`, label: `Zone ${k}`, source: "layer", shape: { kind: "area" as const, polys: [[ring]] } };
  });
  const ix = new SnapIndex(targets);
  assert.equal(ix.size, 600000);
  const t0 = performance.now();
  let hits = 0;
  for (let i = 0; i < 1000; i++) if (ix.snap([(i * 37) % 2000, (i * 53) % 1500], 2)) hits++;
  const per = (performance.now() - t0) / 1000;
  assert.ok(hits > 0);
  assert.ok(per < 2, `${per.toFixed(3)} ms per query`);
});

// ---------- lines and cells

test("line brush: smoothing keeps the ends, continue, redraw a section", () => {
  const zig: Pt[] = [[0, 0], [1, 1], [2, -1], [3, 1], [4, 0]];
  const s = smoothLine(zig);
  assert.deepEqual(s[0], [0, 0]);
  assert.deepEqual(s.at(-1), [4, 0]);
  assert.ok(Math.abs(s[2][1]) < 1);
  const river: Pt[] = [[0, 0], [10, 0], [20, 0]];
  assert.deepEqual(continueLine(river, [[20.5, 0], [30, 5]], 1), [[0, 0], [10, 0], [20, 0], [30, 5]]);
  assert.deepEqual(continueLine(river, [[-0.5, 0], [-10, 5]], 1), [[-10, 5], [0, 0], [10, 0], [20, 0]]);
  assert.equal(continueLine(river, [[5, 5], [6, 6]], 1), null);
  const re = replaceSection(river, [[15, 0.2], [12, 5], [5, -0.3]], 1)!;
  assert.deepEqual(re, [[0, 0], [5, 0], [12, 5], [15, 0], [20, 0]]);
  assert.equal(replaceSection(river, [[15, 4], [5, 0]], 1), null);
});

test("cells: whole cells along a stroke, square and hex", () => {
  const sq = cellsAlong("square", 10, [[5, 5], [35, 5]], 1);
  assert.equal(sq.centers.length, 4);
  assert.ok(near(multiArea(sq.area), 400, 1e-6));
  const hex = cellsAlong("hex-flat", 10, [[0, 0]], 1);
  assert.equal(hex.centers.length, 1);
  // a hex of flat-to-flat size s has area (√3 / 2) s²
  assert.ok(near(multiArea([[cellRing("hex-flat", 10, [0, 0])]]), (Math.sqrt(3) / 2) * 100, 1e-3));
  const wide = cellsAlong("hex-pointy", 10, [[0, 0]], 12);
  assert.ok(wide.centers.length >= 7);
});
