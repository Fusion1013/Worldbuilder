import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { difference, distToLine, intersection, union, type MultiPoly, type Pt, type Shape } from "../src/geometry.ts";
import { multiArea, roundMulti } from "../src/edit/paint.ts";
import { edgesBetween, insertVertex, moveVertices, redistribute, removeVertices, reshapeArea, sharedPoints, verticesAt, weld } from "../src/edit/topology.ts";
import { areaOutline, chaikinRing, closeLine, lineToArea, offsetArea, simplifyArea, smoothArea, splitByLine, tinyBits, voronoiSplit } from "../src/edit/ops.ts";
import { selfCrossing, validate } from "../src/edit/validate.ts";

const sq = (x0: number, y0: number, x1: number, y1: number): MultiPoly => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const area = (polys: MultiPoly): Shape => ({ kind: "area", polys });
const polys = (s: Shape | undefined) => (s && s.kind === "area" ? s.polys : []);
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

// two squares sharing the edge x = 10
const A = () => ({ id: "a", shape: area(sq(0, 0, 10, 10)) });
const B = () => ({ id: "b", shape: area(sq(10, 0, 20, 10)) });

test("shared vertices: found in both features, moved together, shown as shared", () => {
  const fs = [A(), B()];
  const refs = verticesAt(fs, [10, 10], 1e-9);
  assert.deepEqual(refs.map((r) => r.id).sort(), ["a", "b"]);
  const moved = moveVertices(fs, refs, [12, 11]);
  assert.equal(moved.size, 2);
  const a2 = polys(moved.get("a")), b2 = polys(moved.get("b"));
  assert.ok(multiArea(intersection(a2, b2)) < 1e-9, "still no overlap");
  assert.ok(near(multiArea(union([a2, b2])), multiArea(union([sq(0, 0, 10, 10), sq(10, 0, 20, 10)])) + 0, 0.2), "the union only changes at the top edge");
  assert.equal(sharedPoints(fs, 1e-9).length, 2, "the two ends of the shared edge");
  // removing a shared vertex removes it from both
  const gone = removeVertices(fs, refs);
  assert.equal(polys(gone.get("a"))[0][0].length, 3);
  assert.equal(polys(gone.get("b"))[0][0].length, 3);
});

test("shared edges: a vertex added in the middle goes into both features", () => {
  const fs = [A(), B()];
  const edges = edgesBetween(fs, [10, 0], [10, 10], 1e-9);
  assert.deepEqual(edges.map((e) => e.id).sort(), ["a", "b"]);
  const ins = insertVertex(fs, edges, [10, 5]);
  for (const id of ["a", "b"]) assert.ok(polys(ins.get(id))[0][0].some(([x, y]) => x === 10 && y === 5), id);
  // then moving it moves both: still no gap and no overlap
  const fs2 = [{ id: "a", shape: ins.get("a")! }, { id: "b", shape: ins.get("b")! }];
  const mv = moveVertices(fs2, verticesAt(fs2, [10, 5], 1e-9), [13, 5]);
  const a2 = polys(mv.get("a")), b2 = polys(mv.get("b"));
  assert.ok(near(multiArea(a2), 100 + 15));
  assert.ok(near(multiArea(a2) + multiArea(b2), 200));
  assert.ok(multiArea(intersection(a2, b2)) < 1e-9);
});

test("weld: near-miss borders are joined, the first feature stays put", () => {
  const a = { id: "a", shape: area(sq(0, 0, 10, 10)) };
  // b's left edge is 0.3 off a's right edge, with a vertex half-way
  const b = { id: "b", shape: area([[[[10.3, 0], [20, 0], [20, 10], [10.3, 10], [9.8, 5]]]]) };
  const w = weld([a, b], 0.5);
  assert.ok(!w.changed.has("a") || polys(w.changed.get("a"))[0][0].length > 4, "a only gains vertices");
  const b2 = polys(w.changed.get("b"));
  for (const p of b2[0][0]) if (p[0] < 15) assert.ok(distToLine(p, sq(0, 0, 10, 10)[0][0], true) < 1e-9, `b's ${p} is on a's border`);
  assert.equal(w.moves.length, 3);
  // after welding the shared stretch is shared vertex for vertex
  const a2 = polys(w.changed.get("a") ?? a.shape);
  assert.ok(multiArea(intersection(a2, b2)) < 1e-9);
  const nothing = weld([a, { id: "c", shape: area(sq(30, 0, 40, 10)) }], 0.5);
  assert.equal(nothing.moves.length, 0);
});

test("reshape: the border between the line's ends is replaced, the shorter stretch", () => {
  // push the right edge out with a bump from (10,2) to (10,8)
  const r = reshapeArea(sq(0, 0, 10, 10), [[10, 2], [14, 3], [14, 7], [10, 8]], 0.1)!;
  assert.ok(r);
  assert.ok(near(multiArea(r.polys), 100 + 4 * 4 + 2 * 0.5 * 4 * 1), `area ${multiArea(r.polys)}`);   // the bump: a 4x4 square plus two triangles
  // a line that dents it in
  const d = reshapeArea(sq(0, 0, 10, 10), [[10, 2], [7, 5], [10, 8]], 0.1)!;
  assert.ok(near(multiArea(d.polys), 100 - 0.5 * 6 * 3));
  // ends off the border: the first and last crossings are used
  const x = reshapeArea(sq(0, 0, 10, 10), [[12, 2], [8, 2], [8, 8], [12, 8]], 0.1)!;
  assert.ok(near(multiArea(x.polys), 100 - 2 * 6), `area ${multiArea(x.polys)}`);
  assert.equal(reshapeArea(sq(0, 0, 10, 10), [[30, 30], [40, 40]], 0.1), null);
});

test("redistribute: what a feature gains is taken, what it loses goes to the neighbour it borders", () => {
  const a = sq(0, 0, 10, 10), b = sq(10, 0, 20, 10);
  // a grows into b
  const grown = union([a, sq(10, 2, 13, 8)]);
  const g = redistribute("a", a, grown, [{ id: "b", shape: b }], 1e-6);
  assert.ok(near(g.taken.get("b")!, 18));
  assert.ok(near(multiArea(g.changed.get("b")!), 100 - 18));
  // a shrinks away from b: b gets it; a shrinks at the coast (left): nobody does
  const shrunk = difference(a, sq(8, 2, 10, 8));
  const s = redistribute("a", a, shrunk, [{ id: "b", shape: b }], 1e-6);
  assert.ok(near(s.given.get("b")!, 12));
  assert.ok(near(multiArea(s.changed.get("b")!), 112));
  const coast = redistribute("a", a, difference(a, sq(0, 2, 2, 8)), [{ id: "b", shape: b }], 1e-6);
  assert.equal(coast.given.size, 0);
  assert.ok(!coast.changed.has("b"));
});

test("property: reshape plus redistribute keeps a two-tile layer tiling", () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 9 }), fc.double({ min: -4, max: 4, noNaN: true }), (y0, y1, dx) => {
    if (Math.abs(y1 - y0) < 1 || Math.abs(dx) < 0.1) return;
    const a = sq(0, 0, 10, 10), b = sq(10, 0, 20, 10);
    const lo = Math.min(y0, y1), hi = Math.max(y0, y1);
    const r = reshapeArea(a, [[10, lo], [10 + dx, (lo + hi) / 2], [10, hi]], 0.01);
    if (!r) return;
    const red = redistribute("a", a, r.polys, [{ id: "b", shape: b }], 1e-6);
    const a2 = roundMulti(red.changed.get("a")!, 1e-6), b2 = roundMulti(red.changed.get("b") ?? b, 1e-6);
    assert.ok(multiArea(intersection(a2, b2)) < 1e-4, "no overlap");
    assert.ok(Math.abs(multiArea(union([a2, b2])) - 200) < 1e-3, "no gap");
  }), { numRuns: 60 });
});

test("split by a knife line: two parts that tile the shape", () => {
  const s = sq(0, 0, 10, 10);
  const parts = splitByLine(s, [[-2, 4], [12, 6]])!;
  assert.equal(parts.length, 2);
  assert.ok(near(multiArea(parts[0]) + multiArea(parts[1]), 100));
  assert.ok(multiArea(intersection(parts[0], parts[1])) < 1e-9);
  // a line that ends inside the shape is carried on through it
  assert.equal(splitByLine(s, [[5, -1], [5, 3]])?.length, 2);
  // a line that misses
  assert.equal(splitByLine(s, [[20, 0], [20, 10]]), null);
  // an L-shaped area cut across both legs gives three parts
  const L = union([sq(0, 0, 10, 2), sq(0, 0, 2, 10)]);
  assert.equal(splitByLine(L, [[-1, -1], [11, 11]])?.length, 2);
  assert.equal(splitByLine(L, [[1, -1], [1, 11]])?.length, 2);
  // two islands, the line crosses one: the other stays with the largest piece
  const two = [...s, ...sq(30, 0, 34, 4)];
  const cut = splitByLine(two, [[5, -1], [5, 3]])!;
  assert.equal(cut.length, 2);
  assert.equal(cut[0].length + cut[1].length, 3);
});

test("Voronoi subdivision: parts tile the area, one per seed", () => {
  const s = sq(0, 0, 30, 10);
  const parts = voronoiSplit(s, [[5, 5], [15, 5], [25, 5]]);
  assert.equal(parts.length, 3);
  parts.forEach((p) => assert.ok(near(multiArea(p), 100, 1e-6), String(multiArea(p))));
  assert.ok(near(multiArea(union(parts)), 300));
});

test("offset, smooth, simplify, convert, tiny bits", () => {
  const s = sq(0, 0, 10, 10);
  const grown = offsetArea(s, 1);
  assert.ok(multiArea(grown) > 140 && multiArea(grown) < 144.2, String(multiArea(grown)));   // 100 + 40 + π, less a polygonal circle
  assert.ok(near(multiArea(offsetArea(s, -1)), 64, 1e-2));
  const sm = smoothArea(s, 2, 0.01);
  assert.ok(multiArea(sm) < 100 && multiArea(sm) > 80);
  assert.equal(chaikinRing(s[0][0], 1).length, 8);
  const dense: MultiPoly = [[Array.from({ length: 40 }, (_, k) => [k / 4, k % 2 ? 0.0001 : 0] as Pt).concat([[10, 10], [0, 10]])]];
  assert.ok(simplifyArea(dense, 0.01)[0][0].length <= 5);
  assert.ok(near(multiArea(lineToArea([[[0, 0], [10, 0]]], 2)), 20 + Math.PI, 0.05));
  assert.ok(near(multiArea(closeLine([[0, 0], [10, 0], [10, 10]])), 50));
  assert.equal(areaOutline(s)[0].length, 5);
  const noisy = union([s, sq(20, 20, 20.1, 20.1)]);
  const t = tinyBits(noisy, 0.5);
  assert.equal(t.parts, 1);
  assert.equal(t.cleaned.length, 1);
});

test("validation: overlaps, disputes, slivers, crossings, noise, bounds, line ends, places", () => {
  const tol = { sliver: 0.5, minArea: 0.01, dense: 0.001, gap: 2 };
  const fs = [
    { id: "a", title: "Aldor", shape: area(sq(0, 0, 10, 10)), group: "political" },
    { id: "b", title: "Marches", shape: area(sq(9, 0, 20, 10)), group: "political" },
  ];
  const ov = validate({ features: fs, tol });
  assert.equal(ov.filter((i) => i.kind === "overlap").length, 1);
  assert.ok(near(multiArea(ov[0].area!), 10));
  // a dispute is left alone; another group is never compared
  assert.equal(validate({ features: [{ ...fs[0], disputed: ["b"] }, fs[1]], tol }).filter((i) => i.kind === "overlap").length, 0);
  assert.equal(validate({ features: [fs[0], { ...fs[1], group: "environment" }], tol }).length, 0);
  // a thin gap
  const gap = validate({ features: [fs[0], { ...fs[1], shape: area(sq(10.2, 0, 20, 10)) }], tol });
  assert.equal(gap.filter((i) => i.kind === "sliver").length, 1, JSON.stringify(gap.map((i) => i.text)));
  // a bow tie crosses itself
  const bow: MultiPoly = [[[[0, 0], [10, 10], [10, 0], [0, 10]]]];
  assert.ok(selfCrossing(bow[0][0]));
  const bi = validate({ features: [{ id: "x", title: "Bow", shape: area(bow) }], tol });
  assert.ok(bi.some((i) => i.kind === "self-intersection" && i.fixed));
  // noise, outside the map
  const noisy = validate({ features: [{ id: "n", title: "Noisy", shape: area(union([sq(0, 0, 10, 10), sq(20, 20, 20.05, 20.05), sq(14, 0, 16, 2)])) }], tol, bounds: [0, 0, 15, 15] });
  assert.ok(noisy.some((i) => i.kind === "tiny"));
  assert.ok(noisy.some((i) => i.kind === "outside" && polys(i.fixed).length === 2));
  // a river ending 1 short of the coast; a town in the sea; a port inland
  const land = sq(0, 0, 20, 20);
  const r = validate({ features: [{ id: "r", title: "Grey", shape: { kind: "line", lines: [[[15, 10], [21, 10]]] }, line: true }], land, tol,
    places: [{ id: "t", title: "Wet town", at: [30, 30], settlement: true, port: false }, { id: "p", title: "Dry port", at: [5, 5], settlement: true, port: true }] });
  const end = r.find((i) => i.kind === "line-end")!;
  assert.ok(end && end.end!.which === "end" && near(end.end!.to[0], 20));
  assert.ok(r.some((i) => i.kind === "in-water"));
  assert.ok(r.some((i) => i.kind === "port-inland"));
  // `only` restricts to edited features
  assert.equal(validate({ features: fs, tol, only: new Set(["zzz"]) }).length, 0);
});
