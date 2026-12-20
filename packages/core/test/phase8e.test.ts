import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { playerFiles } from "../src/secrets.ts";
import { labelPoint, ringArea, shapeArea, writeShapeFile, type MultiPoly, type Pt, type Shape } from "../src/geometry.ts";
import { artAreaAt, magicWand, outlineDistance, traceMask, wandMask } from "../src/edit/trace.ts";
import { nextSketchId, nextSketchLabel, parseSketches, writeSketches, type SketchFile } from "../src/edit/sketch.ts";
import { affectsEnvironment, changedGround, envSnapshot, knockOn, shareText, watchedAttrs } from "../src/edit/knockon.ts";
import { blank, fill, stroke, toPx, type RGB } from "./raster.ts";

const SAMPLE = fileURLToPath(new URL("../../../examples/Erathis", import.meta.url));

/** The sample world's text files in memory, so a test can edit them. */
function sampleFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".")) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(md|geojson|json|ya?ml)$/i.test(name)) out[relative(SAMPLE, p).replace(/\\/g, "/")] = readFileSync(p, "utf8");
    }
  };
  walk(SAMPLE);
  return out;
}
let shared: Vault | null = null;
async function erathis(fresh = false) {
  if (shared && !fresh) return shared;
  const v = new Vault(new MemoryFileService(sampleFiles()));
  await v.load();
  if (!fresh) shared = v;
  return v;
}
const day = (v: Vault, d: string) => { const r = v.calendars.parse(d); assert.ok(!("error" in r), d); return (r as { from: number }).from; };
const area = (m: MultiPoly) => shapeArea({ kind: "area", polys: m });

test("traceMask: squares, holes, separate diagonal pixels, several parts", () => {
  // 0 = out, 1 = in
  const grid = (rows: string[]) => ({ w: rows[0].length, h: rows.length, m: Uint8Array.from(rows.join("").split("").map((c) => (c === "#" ? 1 : 0))) });
  const sq = grid(["....", ".##.", ".##.", "...."]);
  const a = traceMask(sq.m, sq.w, sq.h);
  assert.equal(a.length, 1);
  assert.deepEqual(a[0][0].length, 4);   // only the corners
  assert.equal(ringArea(a[0][0]), 4);    // clockwise on screen: positive
  const ring = grid(["#####", "#...#", "#.#.#", "#...#", "#####"]);
  const r = traceMask(ring.m, ring.w, ring.h);
  assert.equal(r.length, 2, "the frame, and the island inside its hole");
  const frame = r.find((p) => p.length === 2)!;
  assert.ok(frame, "the frame has a hole");
  assert.equal(area([frame]), 25 - 9);
  // diagonal neighbours stay apart (4-connected, like the fill)
  const diag = grid(["#.", ".#"]);
  assert.equal(traceMask(diag.m, diag.w, diag.h).length, 2);
  // an L, and its area
  const l = grid(["#..", "#..", "###"]);
  const lp = traceMask(l.m, l.w, l.h);
  assert.equal(lp.length, 1);
  assert.equal(area(lp), 5);
  assert.equal(lp[0][0].length, 6);
});

test("wandMask: tolerance, contiguous or every pixel of the colour, transparency", () => {
  const img = blank(6, 2, [255, 255, 255]);
  const set = (x: number, y: number, c: RGB, a = 255) => { const o = (y * 6 + x) * 4; img.data.set([...c, a], o); };
  set(0, 0, [200, 0, 0]); set(1, 0, [210, 5, 0]); set(4, 0, [200, 0, 0]); set(5, 1, [200, 0, 0], 0);
  const count = (m: Uint8Array) => m.reduce((s, x) => s + x, 0);
  assert.equal(count(wandMask(img, 0, 0, { tolerance: 0, contiguous: true })), 1);
  assert.equal(count(wandMask(img, 0, 0, { tolerance: 12, contiguous: true })), 2);
  assert.equal(count(wandMask(img, 0, 0, { tolerance: 12, contiguous: false })), 3, "the far pixel too; not the transparent one");
  assert.equal(count(wandMask(img, 5, 1, { tolerance: 255, contiguous: true })), 0, "a transparent pixel selects nothing");
});

/** The sample world drawn as a colour-coded political map: one colour per region, borders in ink. */
function politicalMap(v: Vault, t: number, w: number, h: number) {
  const box: [Pt, Pt] = [[0, 0], [4000, 3000]];
  const px = toPx(box, w, h);
  const img = blank(w, h, [170, 205, 230]);
  const shapes = v.shapesIn("world", t);
  const palette: RGB[] = [[235, 150, 170], [140, 170, 230], [170, 210, 140], [230, 200, 120], [190, 150, 220], [150, 210, 210]];
  for (const { n, s } of shapes) if (v.schemas.isA(n.type, "landmass") && s.shape.kind === "area") fill(img, s.shape.polys, px, [225, 215, 190]);
  const regions = shapes.filter(({ n, s }) => v.schemas.isA(n.type, "region") && s.shape.kind === "area");
  regions.forEach(({ s }, k) => fill(img, (s.shape as { polys: MultiPoly }).polys, px, palette[k % palette.length]));
  regions.forEach(({ s }) => stroke(img, (s.shape as { polys: MultiPoly }).polys, px, [40, 40, 40]));
  return { img, box, regions };
}

test("magic wand: one click per region traces Aldor and The Marches to within 5 km", async () => {
  const v = await erathis();
  const t = v.present()!;
  const { img, box, regions } = politicalMap(v, t, 2000, 1500);   // 2 km a pixel
  for (const title of ["Aldor", "The Marches"]) {
    const { s } = regions.find((r) => r.n.title === title)!;
    const real = (s.shape as { polys: MultiPoly }).polys;
    const r = magicWand(img, box, labelPoint(s.shape)!, { tolerance: 24, contiguous: false });
    const d = outlineDistance(r.polys, real);
    assert.ok(d < 5, `${title}: ${d.toFixed(2)} km`);
    assert.ok(Math.abs(area(r.polys) - area(real)) / area(real) < 0.01, `${title}: area ${area(r.polys)} vs ${area(real)}`);
    assert.ok(r.polys.flat(2).length < 2000, "simplified");
  }
  // contiguous: Aldor's island is another click
  const aldor = regions.find((r) => r.n.title === "Aldor")!;
  const one = magicWand(img, box, labelPoint(aldor.s.shape)!, { tolerance: 24, contiguous: true });
  assert.equal(one.polys.length, 1);
  assert.equal((aldor.s.shape as { polys: MultiPoly }).polys.length, 2);
  // the sea is open to the edge of the picture
  assert.equal(magicWand(img, box, [5, 5], { tolerance: 8, contiguous: true }).edge, true);
});

test("Fill from art: the art area under a point", async () => {
  const v = await erathis();
  const art = v.artFor("Maps/Erathis - Atlas.md", null).doc!;
  const forest = art.layers.find((l) => l.kind === "terrain")!.items.find((i) => i.kind === "area" && i.terrain === "forest") as { polys: MultiPoly };
  const inside = labelPoint({ kind: "area", polys: [forest.polys[0]] })!;
  const hit = artAreaAt(art, inside)!;
  assert.equal(hit.terrain, "forest");
  assert.ok(Math.abs(area(hit.polys) - area([forest.polys[0]])) < 1e-6 * area([forest.polys[0]]) + 1e-6);
  // off the land: nothing
  assert.equal(artAreaAt(art, [-500, -500]), null);
});

test("sketches: the sidecar round trips, labels and ids", () => {
  const f: SketchFile = { space: "world", sketches: [
    { id: "s1", label: "A forest here", type: "biome", shape: { kind: "area", polys: [[[[0, 0], [10, 0], [10, 10], [0, 10]]]] } },
    { id: "s2", label: "Old road", shape: { kind: "line", lines: [[[0, 0], [5, 5], [9, 2]]] } },
  ] };
  const text = writeSketches(f);
  const back = parseSketches(text);
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.file, f);
  assert.equal(JSON.parse(text).type, "FeatureCollection");
  assert.equal(nextSketchId(back.file), "s3");
  assert.equal(nextSketchLabel(back.file), "Sketch 1");
  assert.deepEqual(parseSketches(writeSketches({ sketches: [] })).file.sketches, []);
  assert.equal(parseSketches("{").errors.length, 1);
});

const note = (fm: Record<string, unknown>, body = "") => `---\n${Object.entries(fm).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n${body}`;
const sq = (x0: number, y0: number, x1: number, y1: number) => writeShapeFile({ shape: { kind: "area", polys: [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]] }, props: {} });

test("Derive from children: shape: children is the union of the parts at each date", async () => {
  const v = new Vault(new MemoryFileService({
    "_worldbuilder/config.yaml": "default-space: world\npresent: \"1040\"\nsecret-folders: [GM]\nspaces:\n  world:\n    units: km\n",
    "Places/Realm.md": note({ type: "region", shape: "children" }),
    "Places/north.geojson": sq(0, 0, 10, 10),
    "Places/North.md": note({ type: "region", "part-of": "[[Realm]]", shape: "[[north.geojson]]" }),
    "Places/south.geojson": sq(0, 10, 10, 20),
    "Places/South.md": note({ type: "region", "part-of@0001": "[[Realm]]", "part-of@1030": "[[Other]]", shape: "[[south.geojson]]" }),
    "Places/Other.md": note({ type: "region" }),
    "Maps/World.md": note({ type: "map", space: "world", bounds: [[0, 0], [100, 100]], sketches: "[[world.sketch.geojson]]" }),
    "Maps/world.sketch.geojson": writeSketches({ sketches: [{ id: "s1", label: "Forest?", shape: { kind: "area", polys: [[[[1, 1], [2, 1], [2, 2]]]] } }] }),
  }));
  await v.load();
  const realm = v.get("Places/Realm.md")!;
  const at = (d: string) => v.shapeAt(realm, day(v, d));
  assert.equal(shapeArea(at("1020")!.shape), 200, "North and South");
  assert.deepEqual(at("1020")!.derived!.from.sort(), ["Places/North.md", "Places/South.md"]);
  assert.equal(shapeArea(at("1035")!.shape), 100, "South left in 1030");
  assert.equal(v.shapeProblems(realm).length, 0);
  // within the derived shape
  assert.ok(v.shapesIn("world", day(v, "1020")).some(({ n }) => n.path === realm.path));
  // moving a part's border moves the parent's
  assert.ok((await v.apply("Grow North", [{ kind: "setText", path: "Places/north.geojson", text: sq(0, 0, 15, 10), baseText: v.fileText("Places/north.geojson") }])).ok);
  assert.equal(shapeArea(v.shapeAt(realm, day(v, "1035"))!.shape), 150);
  // sketches: GM-only, never in the player files
  assert.equal(v.sketchesFor("Maps/World.md").file.sketches[0].label, "Forest?");
  const pf = playerFiles(v, { kind: "all" } as any);
  assert.ok(!pf.files.has("Maps/world.sketch.geojson"));
  assert.ok(!/sketches/.test(pf.files.get("Maps/World.md") ?? ""));
  // the edit history: oldest first, with redo steps after an undo
  assert.ok((await v.apply("Grow North more", [{ kind: "setText", path: "Places/north.geojson", text: sq(0, 0, 20, 10), baseText: v.fileText("Places/north.geojson") }])).ok);
  await v.undo();
  assert.deepEqual(v.history(), { undo: [{ label: "Grow North", files: 1 }], redo: [{ label: "Grow North more", files: 1 }] });
});

test("knock-on effects: shrinking Emberwood shrinks the Emberleaf range", async () => {
  const v = await erathis(true);
  const t = day(v, "1010");
  const ember = v.get("Places/Environment/Emberwood.md")!;
  const s = v.shapeAt(ember, t)!;
  assert.ok(affectsEnvironment(v, [ember.path], t));
  assert.ok(watchedAttrs(v, [ember.path]).includes("biome"));
  const before = (s.shape as { polys: MultiPoly }).polys;
  // keep the western half
  const [x0, y0, x1, y1] = before.flat(2).reduce(([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity]);
  const half: MultiPoly = [[[[x0 - 1, y0 - 1], [(x0 + x1) / 2, y0 - 1], [(x0 + x1) / 2, y1 + 1], [x0 - 1, y1 + 1]]]];
  const { intersection } = await import("../src/geometry.ts");
  const after = intersection(before, half);
  const ground = changedGround([{ before, after }]);
  const o = { area: ground, attrs: watchedAttrs(v, [ember.path]), edited: [ember.path] };
  const snap0 = envSnapshot(v, "world", t, o);
  const shape: Shape = { kind: "area", polys: after };
  assert.ok((await v.apply("Shrink Emberwood", [{ kind: "setText", path: s.path, text: writeShapeFile({ ...s.file, shape }), baseText: v.fileText(s.path) }])).ok);
  const snap1 = envSnapshot(v, "world", t, o);
  const k = knockOn(snap0, snap1);
  assert.equal(k.features[0].path, ember.path);
  assert.ok(k.features[0].after < k.features[0].before);
  const leaf = k.ranges.find((r) => r.path === "Life/Emberleaf.md");
  assert.ok(leaf, JSON.stringify(k.ranges));
  assert.ok(leaf!.after < leaf!.before);
  assert.match(shareText(leaf!.before, leaf!.after), /^−\d+ %$/);
  // the Isle macaque lives in the leaf's range or the island's forest: the ground the jungle lost
  // is forest now, so its range doesn't change
  assert.ok(!k.ranges.some((r) => r.path === "Life/Isle macaque.md"));
  assert.equal(shareText(100, 112), "+12 %");
  assert.equal(shareText(0, 5), "new");
});
