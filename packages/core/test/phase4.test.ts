import { test } from "node:test";
import assert from "node:assert/strict";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { compileQuery } from "../src/query.ts";
import {
  bbox, cellLabel, difference, distToLine, gridCell, inPoly, inShape, labelPoint, labelPointOf, lineLength, niceLength, parseShapeFile, polyArea, roughen,
  shapeArea, simplify, strokeArea, union, writeShapeFile, type MultiPoly, type Poly, type Pt, type Shape,
} from "../src/geometry.ts";
import { addItem, calibrate, calibrateDistance, eraseAt, hitItem, newArt, paintArea, parseArt, scatter, writeArt } from "../src/art.ts";

const sq = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

// ---------- geometry ----------

test("GeoJSON shapes: read polygons, holes and lines; write stable, diffable files", () => {
  const src = JSON.stringify({ type: "Feature", properties: { space: "world", note: "kept" }, geometry: { type: "Polygon", coordinates: [[...sq(0, 0, 100, 100), [0, 0]], [...sq(40, 40, 60, 60), [40, 40]]] } });
  const r = parseShapeFile(src);
  assert.ok(r.file, r.error);
  const s = r.file!.shape;
  assert.equal(s.kind, "area");
  assert.equal(r.file!.space, "world");
  assert.equal(s.kind === "area" && s.polys[0][0].length, 4, "rings come back open");
  assert.ok(inShape([10, 10], s));
  assert.ok(!inShape([50, 50], s), "inside the hole");
  assert.ok(!inShape([150, 50], s));
  assert.equal(shapeArea(s), 100 * 100 - 20 * 20);
  const text = writeShapeFile(r.file!);
  assert.match(text, /"properties": \{ "format": 1, "space": "world", "note": "kept" \}/);
  assert.match(text, /\n      \[\[0, 0\], \[100, 0\], \[100, 100\], \[0, 100\], \[0, 0\]\],\n/, "one ring per line, closed");
  assert.deepEqual(parseShapeFile(text).file!.shape, s, "round trip");
  assert.equal(writeShapeFile(parseShapeFile(text).file!), text, "writing is stable");
  // multi polygons and lines
  const multi = writeShapeFile({ shape: { kind: "area", polys: [[sq(0, 0, 1, 1)], [sq(5, 5, 6, 6)]] }, props: {} });
  assert.equal(JSON.parse(multi).geometry.type, "MultiPolygon");
  const line = parseShapeFile(JSON.stringify({ type: "LineString", coordinates: [[0, 0], [3, 4], [3, 10]] })).file!;
  assert.equal(line.shape.kind, "line");
  assert.equal(line.shape.kind === "line" && lineLength(line.shape.lines[0]), 11);
  assert.match(parseShapeFile("{").error!, /JSON/);
  assert.match(parseShapeFile('{"type":"Feature","geometry":{"type":"Point","coordinates":[1,2]}}').error!, /no polygons/);
});

test("label points: the early exit finds the same point as a full search, and shapes remember theirs", () => {
  // the search as it was, measuring every edge for every candidate
  const full = (poly: Poly): Pt => {
    const [x0, y0, x1, y1] = bbox({ kind: "area", polys: [poly] });
    const edge = (p: Pt) => Math.min(...poly.map((r) => distToLine(p, r, true)));
    let best: Pt = [(x0 + x1) / 2, (y0 + y1) / 2], bestD = inPoly(best, poly) ? edge(best) : -1;
    let step = Math.max(x1 - x0, y1 - y0) / 16, cx = best[0], cy = best[1], span = Math.max(x1 - x0, y1 - y0) / 2;
    for (let round = 0; round < 4 && step > 0; round++) {
      for (let x = cx - span; x <= cx + span; x += step) for (let y = cy - span; y <= cy + span; y += step) {
        if (!inPoly([x, y], poly)) continue;
        const d = edge([x, y]);
        if (d > bestD) { bestD = d; best = [x, y]; }
      }
      cx = best[0]; cy = best[1]; span = step * 2; step /= 4;
    }
    return bestD >= 0 ? best : poly[0][0];
  };
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 30; k++) {
    const n = 3 + Math.floor(rnd() * 40);
    const poly: Poly = [Array.from({ length: n }, (_, i): Pt => { const a = (i / n) * Math.PI * 2, r = 20 + rnd() * 80; return [Math.cos(a) * r, Math.sin(a) * r]; })];
    if (k % 3 === 0) poly.push(sq(-5, -5, 5, 5));
    const s: Shape = { kind: "area", polys: [poly] };
    const want = full(poly);
    assert.deepEqual(labelPoint(s), want);
    assert.deepEqual(labelPointOf(s), want);
    labelPointOf(s)![0] = 1e9;
    assert.deepEqual(labelPointOf(s), want, "a caller changing its copy leaves the remembered one alone");
  }
  // remembered per object: the same shape isn't searched again, a new one (an edited file) is
  let reads = 0;
  const watched = { kind: "area" as const, get polys() { reads++; return [[sq(0, 0, 10, 10)]]; } };
  assert.deepEqual(labelPointOf(watched), [5, 5]);
  const once = reads;
  assert.deepEqual(labelPointOf(watched), [5, 5]);
  assert.equal(reads, once);
  assert.deepEqual(labelPointOf({ kind: "area", polys: [[sq(10, 10, 20, 20)]] }), [15, 15]);
  assert.equal(labelPointOf({ kind: "area", polys: [] }), null);
});

test("geometry helpers: labels inside, booleans, brushes, simplify, grids, scale bars", () => {
  // an L shape: its centroid is outside, the label point must be inside
  const L: MultiPoly = [[[[0, 0], [100, 0], [100, 20], [20, 20], [20, 100], [0, 100]]]];
  const lp = labelPoint({ kind: "area", polys: L })!;
  assert.ok(inShape(lp, { kind: "area", polys: L }), `label ${lp} inside`);
  const u = union([[[sq(0, 0, 10, 10)]], [[sq(5, 5, 15, 15)]]]);
  assert.equal(u.length, 1);
  assert.equal(polyArea(u[0]), 175);
  const d = difference(u, [[sq(0, 0, 15, 7)]]);
  assert.ok(d.reduce((a, p) => a + polyArea(p), 0) < 175);
  const stroke = strokeArea([[0, 0], [100, 0]], 10);
  assert.equal(stroke.length, 1);
  assert.ok(inShape([50, 5], { kind: "area", polys: stroke }) && !inShape([50, 15], { kind: "area", polys: stroke }));
  const [x0, , x1] = bbox({ kind: "area", polys: stroke });
  assert.ok(x0 <= -9 && x1 >= 109);
  const rough = roughen([[sq(0, 0, 100, 100)]], 3, 10);
  assert.ok(rough[0][0].length > 20, "edges get more points");
  assert.deepEqual(roughen([[sq(0, 0, 100, 100)]], 3, 10), rough, "deterministic");
  assert.deepEqual(simplify([[0, 0], [1, 0.01], [2, 0], [3, 5]], 0.1), [[0, 0], [2, 0], [3, 5]]);
  // grid cells line up with the drawn grid (MapView's SpaceGrid)
  const g = 10, r = g / Math.sqrt(3);
  assert.deepEqual(gridCell("square", 10, [25, 31]), { col: 2, row: 3, center: [25, 35] });
  const flat = gridCell("hex-flat", g, [1.5 * r * 3 + 0.5, g * 2 + g / 2]);   // column 3 is odd: shifted down half a cell
  assert.deepEqual([flat.col, flat.row], [3, 2]);
  const pointy = gridCell("hex-pointy", g, [g * 4 + g / 2, 1.5 * r * 1]);     // row 1 is odd: shifted right
  assert.deepEqual([pointy.col, pointy.row], [4, 1]);
  assert.equal(cellLabel({ col: 4, row: 12 }), "0412");
  assert.equal(niceLength(730), 500);
  assert.equal(niceLength(0.34), 0.2);
});

// ---------- vault: shapes over time, within, region checks ----------

function world(extra: Record<string, string> = {}) {
  const files: Record<string, string> = {
    "_worldbuilder/config.yaml": "default-space: world\npresent: \"1040\"\nspaces:\n  world: { units: km }\n  town: { units: m, parent: world, anchor: \"[[Ford]]\", extent: [[290, 90], [310, 110]], bounds: [[0, 0], [1000, 1000]] }\n",
    ...Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v])),
    "Places/Aldor.md": "---\ntype: region\nshape: \"[[aldor.1039.geojson]]\"\nshape@0800: \"[[aldor.geojson]]\"\nshape@1039: \"[[aldor.1039.geojson]]\"\n---\n",
    "Places/aldor.geojson": writeShapeFile({ shape: { kind: "area", polys: [[sq(0, 0, 400, 400)]] }, space: "world", props: {} }),
    "Places/aldor.1039.geojson": writeShapeFile({ shape: { kind: "area", polys: [[sq(0, 0, 200, 400)]] }, space: "world", props: {} }),
    "Places/Marches.md": "---\ntype: region\nshape: \"[[marches.geojson]]\"\n---\n",
    "Places/marches.geojson": writeShapeFile({ shape: { kind: "area", polys: [[sq(200, 0, 600, 400)]] }, space: "world", props: {} }),
    "Places/Ford.md": "---\ntype: city\nspace: world\ncoords: [300, 100]\nregion: \"[[Marches]]\"\nregion@0800: \"[[Aldor]]\"\nregion@1039: \"[[Marches]]\"\n---\n",
    "Places/Varn.md": "---\ntype: city\nspace: world\ncoords: [100, 100]\nregion: \"[[Aldor]]\"\n---\n",
    "Places/Lost.md": "---\ntype: city\nspace: world\ncoords: [500, 300]\n---\n",
    "Places/Wrong.md": "---\ntype: city\nspace: world\ncoords: [500, 100]\nregion: \"[[Aldor]]\"\n---\n",
    "Places/Mill.md": "---\ntype: landmark\nspace: town\ncoords: [500, 500]\n---\n",
    "Places/Broken.md": "---\ntype: region\nshape: \"[[nope.geojson]]\"\n---\n",
    ...extra,
  };
  return new MemoryFileService(files);
}
async function load(extra: Record<string, string> = {}) {
  const fs = world(extra);
  const v = new Vault(fs);
  await v.load();
  return { fs, v };
}
const day = (v: Vault, s: string) => (v.calendars.parse(s) as any).from as number;

test("shapes are sidecar files: loaded, switched by date, checked", async () => {
  const { v } = await load();
  const aldor = v.get("Places/Aldor.md")!;
  assert.equal(v.shapeAt(aldor, day(v, "1030"))!.path, "Places/aldor.geojson");
  assert.equal(v.shapeAt(aldor, day(v, "1040"))!.path, "Places/aldor.1039.geojson", "the border switches at its date");
  assert.equal(v.shapeAt(aldor, null)!.path, "Places/aldor.1039.geojson", "timeless: the plain shape (the present)");
  assert.equal(v.shapeAt(aldor, day(v, "0700")), undefined, "before the first dated border: unknown");
  assert.equal(v.shapesIn("world", day(v, "1040")).length, 2);
  assert.deepEqual(v.hints(v.get("Places/Broken.md")!).map((h) => h.message), ["shape: no file [[nope.geojson]]"]);
  // a point in a child space is carried up to its parent for geometric tests
  assert.deepEqual(v.pointIn("world", "town", [500, 500]), [300, 100]);
});

test("within [[Region]] follows borders and the time cursor; region checks", async () => {
  const { v } = await load();
  const names = (cursor: number | null, q: string) => {
    const c = compileQuery(q, v.queryContext(cursor));
    assert.ok(c.ok, !c.ok ? c.error : "");
    return [...v.notes.values()].filter((n) => c.ok && c.test(n)).map((n) => n.title).sort();
  };
  assert.deepEqual(names(day(v, "1030"), "within [[Aldor]]"), ["Ford", "Mill", "Varn"], "the mill in the child map sits at Ford");
  assert.deepEqual(names(day(v, "1040"), "within [[Aldor]]"), ["Varn"], "after 1039 the border moved west");
  assert.deepEqual(names(day(v, "1040"), "within [[Marches]] and type = city"), ["Ford", "Lost", "Wrong"]);
  assert.deepEqual(names(day(v, "1040"), "within [[Aldor]] or within [[Marches]]").length, 5);
  const bad = compileQuery("within [[Nowhere]]", v.queryContext(null));
  assert.ok(!bad.ok && /no note/.test(bad.error));

  const issues = (t: number | null) => v.regionChecks(t).map((i) => `${i.note.title}:${i.kind}:${i.named ?? ""}:${i.inside ?? ""}:${i.key}`);
  assert.deepEqual(issues(day(v, "1030")), [
    "Lost:missing::Places/Marches.md:region",
    "Wrong:outside:Places/Aldor.md:Places/Marches.md:region",
  ]);
  // in 1040 Ford's dated region (Marches) matches the new border; Wrong is still outside Aldor
  assert.deepEqual(issues(day(v, "1040")), [
    "Lost:missing::Places/Marches.md:region",
    "Wrong:outside:Places/Aldor.md:Places/Marches.md:region",
  ]);
  // at 1030 Ford is named Aldor and inside it: fine. Move Ford's 1039 value back to Aldor: now it's outside
  await v.apply("x", [{ kind: "setProperty", path: "Places/Ford.md", key: "region@1039", value: "[[Aldor]]" }]);
  assert.ok(issues(day(v, "1040")).includes("Ford:outside:Places/Aldor.md:Places/Marches.md:region@1039"));
});

test("shape edits are undoable writes of sidecar files; new files resolve at once", async () => {
  const { v, fs } = await load();
  const path = "Places/aldor.geojson";
  const before = v.fileText(path)!;
  const moved = writeShapeFile({ shape: { kind: "area", polys: [[sq(0, 0, 550, 400)]] }, space: "world", props: {} });
  const r = await v.apply("Edit Aldor's border", [{ kind: "setText", path, text: moved, baseText: before }]);
  assert.ok(r.ok);
  const aldor = v.get("Places/Aldor.md")!;
  assert.ok(v.within(v.get("Places/Wrong.md")!, aldor.path, day(v, "1030")), "the new border takes Wrong in");
  await v.undo();
  assert.equal((await fs.read(path))!.text, before);
  assert.ok(!v.within(v.get("Places/Wrong.md")!, aldor.path, day(v, "1030")));
  // a brand-new shape and its link in one step
  const r2 = await v.apply("Draw a shape for Lost", [
    { kind: "create", path: "Places/lost.geojson", text: writeShapeFile({ shape: { kind: "area", polys: [[sq(480, 280, 520, 320)]] }, space: "world", props: {} }) },
    { kind: "setProperty", path: "Places/Lost.md", key: "shape", value: "[[lost.geojson]]" },
  ]);
  assert.ok(r2.ok);
  assert.equal(v.shapeAt(v.get("Places/Lost.md")!, null)?.path, "Places/lost.geojson");
  await v.undo();
  assert.equal(v.resolveAsset("[[lost.geojson]]"), undefined, "undoing the create forgets the file");
});

// ---------- map art ----------

test("map art: paint and erase land, terrains don't overlap, items, stable files", () => {
  let d = newArt("world");
  assert.deepEqual(d.layers.map((l) => l.kind), ["land", "terrain", "rivers", "roads", "stamps", "labels"]);
  d = paintArea(d, "land", [[sq(0, 0, 100, 100)]], "add");
  d = paintArea(d, "land", [[sq(50, 0, 150, 100)]], "add");
  const land = d.layers[0].items;
  assert.equal(land.length, 1);
  assert.equal(land[0].kind === "area" && polyArea(land[0].polys[0]), 150 * 100);
  d = paintArea(d, "land", [[sq(60, 40, 80, 60)]], "erase");   // a lake
  assert.equal(d.layers[0].items[0].kind === "area" && d.layers[0].items[0].polys[0].length, 2, "a hole");
  d = paintArea(d, "terrain", [[sq(0, 0, 50, 50)]], "add", "forest");
  d = paintArea(d, "terrain", [[sq(25, 0, 75, 50)]], "add", "hills");
  const ter = d.layers[1].items.filter((i) => i.kind === "area");
  const forest = ter.find((i) => i.kind === "area" && i.terrain === "forest")!, hills = ter.find((i) => i.kind === "area" && i.terrain === "hills")!;
  assert.equal(forest.kind === "area" && polyArea(forest.polys[0]), 25 * 50, "hills painted over part of the forest");
  assert.equal(hills.kind === "area" && polyArea(hills.polys[0]), 50 * 50);
  d = addItem(d, "rivers", { kind: "river", line: [[0, 90], [100, 95]], width: [1, 4] });
  d = addItem(d, "stamps", { kind: "stamp", at: [20, 20], symbol: "mountain", size: 8 });
  d = addItem(d, "labels", { kind: "label", at: [70, 70], text: "Grey Sea", size: 14 });
  assert.deepEqual(hitItem(d, [20.5, 20], 2), { layerId: "stamps", index: 0 });
  assert.deepEqual(hitItem(d, [50, 92.5], 1), { layerId: "rivers", index: 0 });
  assert.equal(hitItem(d, [140, 10], 1), null, "land areas aren't picked");
  assert.ok(hitItem(d, [140, 10], 1, true), "...unless areas are asked for (the Select tool's fallback)");
  assert.deepEqual(hitItem(d, [20.5, 20], 2, true), { layerId: "stamps", index: 0 }, "symbols still win over areas");
  // write, read back, write again: identical
  const text = writeArt(d);
  const back = parseArt(text);
  assert.deepEqual(back.errors, []);
  assert.equal(writeArt(back.doc!), text);
  assert.match(text, /\n        \{"kind":"stamp","at":\[20,20\],"symbol":"mountain","size":8\}/, "one item per line");
  // erase removes the river where the brush touches and cuts land
  const erased = eraseAt(d, strokeArea([[50, 92]], 5), [[50, 92]], 5);
  assert.equal(erased.layers[2].items.length, 0);
  assert.equal(erased.layers[3].items.length, 0);
  assert.match(parseArt("{").errors[0], /JSON/);
  assert.match(parseArt('{"format": 9}').errors[0], /newer/);
  const sc = scatter([[0, 0], [100, 0]], 10, "tree", 6);
  assert.ok(sc.length >= 10 && sc.length <= 12);
  assert.deepEqual(scatter([[0, 0], [100, 0]], 10, "tree", 6), sc, "seeded");
});

test("reference images: calibrate by a known distance or by two matching points", () => {
  const b: [[number, number], [number, number]] = [[0, 0], [100, 50]];
  assert.deepEqual(calibrateDistance(b, [10, 10], [20, 10], 300), [[-290, -290], [2710, 1210]]);
  // image points (0,0)->(100,0) should sit at world (1000,500)->(1200,500): scale 2, moved
  const c = calibrate(b, [0, 0], [100, 0], [1000, 500], [1200, 500])!;
  assert.deepEqual(c, [[1000, 500], [1200, 600]]);
  assert.equal(calibrateDistance(b, [1, 1], [1, 1], 5), null);
});

test("art: the layer under a point, and moving a whole layer", async () => {
  const { layerAt, translateLayer } = await import("../src/art.ts");
  let d = newArt();
  d = paintArea(d, "land", [[[[0, 0], [100, 0], [100, 100], [0, 100]]]], "add");
  d = addItem(d, "stamps", { kind: "stamp", at: [20, 20], symbol: "mountain", size: 4 });
  d = addItem(d, "rivers", { kind: "river", line: [[10, 90], [90, 95]], width: [1, 3] });
  assert.equal(layerAt(d, [20.5, 20], 1)?.id, "stamps", "a symbol before the land under it");
  assert.equal(layerAt(d, [60, 40], 1)?.id, "land");
  assert.equal(layerAt(d, [300, 300], 1), null);
  const m = translateLayer(d, "stamps", 5, -3);
  assert.deepEqual((m.layers.find((l) => l.id === "stamps")!.items[0] as { at: number[] }).at, [25, 17]);
  assert.deepEqual(m.layers.find((l) => l.id === "land"), d.layers.find((l) => l.id === "land"), "other layers are untouched");
  const r = translateLayer(d, "rivers", 1, 1).layers.find((l) => l.id === "rivers")!.items[0] as { line: number[][] };
  assert.deepEqual(r.line, [[11, 91], [91, 96]]);
  const land = translateLayer(d, "land", 10, 0).layers.find((l) => l.id === "land")!.items[0] as { polys: number[][][][] };
  assert.deepEqual(land.polys[0][0][0], [10, 0]);
});
