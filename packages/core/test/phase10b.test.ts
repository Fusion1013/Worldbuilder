import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { inShape } from "../src/geometry.ts";
import { parsePopulationProfile, STARTER_POPULATION } from "../src/population/profile.ts";
import { landNeeded, populationFor, resolveCoefficients } from "../src/population/model.ts";
import {
  circleFarmCells, circleRings, contentions, densityByUse, lensArea, rasterPolys, ringModeFor, suggestVillages, terrainRings, unitsPerKm,
} from "../src/population/rings.ts";

const SAMPLE = fileURLToPath(new URL("../../../examples/Erathis", import.meta.url));
async function sample(): Promise<Vault> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".")) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(md|geojson|json|ya?ml)$/i.test(name)) files[relative(SAMPLE, p).replace(/\\/g, "/")] = readFileSync(p, "utf8");
    }
  };
  walk(SAMPLE);
  const v = new Vault(new MemoryFileService(files));
  await v.load();
  return v;
}
const poly = (pts: number[][]) => JSON.stringify({ type: "Feature", properties: { format: 1, space: "world" }, geometry: { type: "Polygon", coordinates: [[...pts, pts[0]]] } });
const line = (pts: number[][]) => JSON.stringify({ type: "Feature", properties: { format: 1, space: "world" }, geometry: { type: "LineString", coordinates: pts } });

/** A 200 × 200 km world: land west of x = 100, sea east of it; a river north–south at x = 40; mountains west of x = 15. */
async function coastWorld(extra: Record<string, string> = {}): Promise<Vault> {
  const v = new Vault(new MemoryFileService({
    "_worldbuilder/config.yaml": "spaces:\n  world:\n    units: km\n",
    "Land.md": "---\ntype: landmass\nshape: \"[[land.geojson]]\"\n---\n",
    "land.geojson": poly([[0, 0], [100, 0], [100, 200], [0, 200]]),
    "River.md": "---\ntype: river\nshape: \"[[river.geojson]]\"\n---\n",
    "river.geojson": line([[40, 0], [40, 200]]),
    "Peaks.md": "---\ntype: zone\nenv-terrain: mountains\nshape: \"[[peaks.geojson]]\"\n---\n",
    "peaks.geojson": poly([[0, 0], [15, 0], [15, 200], [0, 200]]),
    "Port.md": "---\ntype: city\nspace: world\ncoords: [97, 100]\npopulation: 20000\n---\n",
    "Inland.md": "---\ntype: city\nspace: world\ncoords: [40, 100]\npopulation: 20000\n---\n",
    ...extra,
  }));
  await v.load();
  return v;
}
const starter = parsePopulationProfile(null);

test("the map settings parse, with errors reported, and the sample world still ships the starter", () => {
  assert.deepEqual(starter.errors, []);
  const m = starter.map;
  assert.equal(m.rings, "auto");
  assert.equal(m.walkKm, 4.5);
  assert.equal(m.land.get("hills")!.arable, 0.6);
  assert.equal(m.land.get("default")!.cost, 1);
  const bad = parsePopulationProfile("map:\n  rings: hexes\n  walk-km: -1\n  land:\n    hills: { arable: 3, wings: 2 }\n");
  for (const bit of ["map.rings", "walk-km", "arable should be a share", '"wings"']) assert.ok(bad.errors.some((e) => e.includes(bit)), bit);
  assert.equal(readFileSync(join(SAMPLE, "_worldbuilder/calc/population.yaml"), "utf8"), STARTER_POPULATION);
});

test("units per km and the lens area of two circles", () => {
  assert.equal(unitsPerKm("km"), 1);
  assert.equal(unitsPerKm("m"), 1000);
  assert.ok(Math.abs(unitsPerKm("mi") - 0.621371) < 1e-6);
  assert.equal(lensArea(1, 1, 3), 0);
  assert.ok(Math.abs(lensArea(1, 2, 0.5) - Math.PI) < 1e-9);
  // two unit circles one apart: 2π/3 − √3/2
  assert.ok(Math.abs(lensArea(1, 1, 1) - (2 * Math.PI / 3 - Math.sqrt(3) / 2)) < 1e-9);
});

test("scanline rasterising matches point-in-polygon, holes included", () => {
  const polys = [[[[1, 1], [9, 1], [9, 9], [1, 9]], [[3, 3], [7, 3], [7, 7], [3, 7]]] as [number, number][][]];
  const n = 20, f = { x0: 0, y0: 0, cell: 0.5, n };
  const got = new Set<number>();
  rasterPolys(polys, f, (k) => got.add(k));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const p: [number, number] = [(i + 0.5) * 0.5, (j + 0.5) * 0.5];
    assert.equal(got.has(j * n + i), inShape(p, { kind: "area", polys }), `cell ${i},${j}`);
  }
});

test("circle rings carry radii in space units", () => {
  const r = landNeeded(resolveCoefficients(starter, undefined), 17000);
  const km = circleRings(r, 1), m = circleRings(r, 1000);
  assert.equal(km.length, 5);
  assert.ok(Math.abs(m[4].outer - km[4].outer * 1000) < 1e-6);
});

test("terrain rings stop at the sea, while circles would cross it", async () => {
  const v = await coastWorld();
  const port = v.get("Port.md")!;
  const r = populationFor(v, port, null);
  const outer = r.rings.at(-1)!.outerKm;
  assert.ok(97 + outer > 100, "the circle reaches past the coast");
  const g = terrainRings(v, "world", null, [97, 100], r, starter.map);
  assert.equal(g.shortHa, 0);
  for (let k = 0; k < g.use.length; k++) if (g.use[k]) assert.equal(g.water[k], 0, "no land use in the sea");
  assert.ok(g.cells.every((c) => c.x <= 100 + g.cell), "nothing east of the coast");
  assert.equal(g.atSea, false);
  assert.equal(terrainRings(v, "world", null, [150, 100], r, starter.map).atSea, true);
  for (const u of g.uses) assert.ok(Math.abs(u.takenHa - u.needHa) < 1, `${u.use} is met`);
  assert.ok(g.ms < 150, `took ${g.ms} ms`);
  // only the sea is described here (no zone gives the plain a terrain), so auto stays with circles
  assert.ok(g.coverage > 0.2 && g.coverage < 0.8, `coverage ${g.coverage}`);
  assert.equal(ringModeFor(starter.map, g.coverage), "circles");
});

test("a river stretches the rings along it", async () => {
  const v = await coastWorld();
  const r = populationFor(v, v.get("Inland.md")!, null);
  const g = terrainRings(v, "world", null, [40, 100], r, starter.map);
  const farm = g.cells.filter((c) => c.use === "arable");
  const spanX = Math.max(...farm.map((c) => c.x)) - Math.min(...farm.map((c) => c.x));
  const spanY = Math.max(...farm.map((c) => c.y)) - Math.min(...farm.map((c) => c.y));
  assert.ok(spanY > spanX * 1.15, `along the river ${spanY.toFixed(1)} km, across ${spanX.toFixed(1)} km`);
});

test("land that can't be farmed is skipped, and running out of land is a shortfall", async () => {
  const v = await coastWorld({ "Huge.md": "---\ntype: city\nspace: world\ncoords: [20, 100]\npopulation: 3000000\n---\n" });
  const r = populationFor(v, v.get("Huge.md")!, null);
  const g = terrainRings(v, "world", null, [20, 100], r, starter.map);
  assert.ok(g.shortHa > 0, "three million people can't be fed on a 100 km strip");
  // mountains give 5 % arable: the peaks' cells are barely farmed
  const peaks = g.cells.filter((c) => c.x < 15 && c.use === "arable");
  const plain = g.cells.filter((c) => c.x > 20 && c.use === "arable");
  const avg = (cs: typeof g.cells) => cs.reduce((a, c) => a + c.ha, 0) / Math.max(1, cs.length);
  assert.ok(avg(peaks) < avg(plain), "peaks give less farmland per cell");
});

test("auto mode picks circles where zones don't describe the land", async () => {
  const v = new Vault(new MemoryFileService({ "Town.md": "---\ntype: city\nspace: world\ncoords: [0, 0]\npopulation: 8000\n---\n" }));
  await v.load();
  const r = populationFor(v, v.get("Town.md")!, null);
  const g = terrainRings(v, "world", null, [0, 0], r, starter.map);
  assert.equal(g.coverage, 0);
  assert.equal(ringModeFor(starter.map, g.coverage), "circles");
  assert.equal(ringModeFor({ ...starter.map, rings: "terrain" }, g.coverage), "terrain");
});

test("satellite villages sit beyond the walking limit, spaced apart, and share out the farmers", () => {
  const r = landNeeded(resolveCoefficients(starter, undefined), 17000);
  const cells = circleFarmCells(r, [0, 0], 1, 0.5);
  const plan = suggestVillages(cells, [0, 0], r.rural.value, { walk: 4.5, spacing: 8, existing: [{ note: "Old.md", at: [10, 0] }] });
  assert.ok(plan.villages.length >= 5);
  for (const a of plan.villages) {
    assert.ok(Math.hypot(a.x, a.y) > 4.5);
    assert.ok(Math.hypot(a.x - 10, a.y) >= 8 - 1e-9, "keeps away from the existing village");
    for (const b of plan.villages) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 8 - 1e-9);
  }
  const total = plan.villages.reduce((s, x) => s + x.population, 0) + plan.existing.reduce((s, x) => s + x.population, 0) + plan.nearTown.population;
  assert.ok(Math.abs(total - r.rural.value) < 10 * (plan.villages.length + 2), `${total} vs ${r.rural.value}`);
  assert.equal(plan.existing[0].note, "Old.md");
});

test("neighbours whose hinterlands overlap are listed with the overlap", async () => {
  const v = await coastWorld({ "Near.md": "---\ntype: town\nspace: world\ncoords: [52, 100]\npopulation: 6000\n---\n" });
  const r = populationFor(v, v.get("Inland.md")!, null);
  const c = contentions(v, "world", null, [40, 100], r, "Inland.md");
  assert.equal(c[0].note, "Near.md");
  assert.ok(c[0].overlapHa > 0 && c[0].polys.length > 0);
  assert.ok(!c.some((x) => x.note === "Inland.md"));
});

test("density by use: the town's core is dense, the farm rings thin", () => {
  const r = landNeeded(resolveCoefficients(starter, undefined), 17000);
  const d = densityByUse(r);
  assert.ok(Math.abs(d.core - 15000) < 1);   // 150 people per ha
  assert.ok(d.arable > 20 && d.arable < 100);
  assert.equal(d.woodland, 0);
});

test("the sample world: Greyford's terrain rings in under 150 ms, stretched along the Grey", async () => {
  const v = await sample();
  const t = v.present();
  const g0 = v.get("Places/Greyford.md")!;
  const r = populationFor(v, g0, t);
  terrainRings(v, "world", t, [1460, 1180], r, v.population.map);   // warm the zone index
  const g = terrainRings(v, "world", t, [1460, 1180], r, v.population.map);
  assert.ok(g.ms < 150, `took ${g.ms} ms`);
  assert.equal(g.shortHa, 0);
  assert.equal(ringModeFor(v.population.map, g.coverage), "terrain");
  const farm = g.cells.filter((c) => c.use === "arable");
  const spanX = Math.max(...farm.map((c) => c.x)) - Math.min(...farm.map((c) => c.x));
  const spanY = Math.max(...farm.map((c) => c.y)) - Math.min(...farm.map((c) => c.y));
  assert.ok(Math.max(spanX, spanY) > Math.min(spanX, spanY) * 1.3, `${spanX} × ${spanY}`);
});
