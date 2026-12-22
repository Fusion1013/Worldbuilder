import { test } from "node:test";
import assert from "node:assert/strict";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { inShape, shapeArea, writeShapeFile, type MultiPoly, type Pt } from "../src/geometry.ts";
import { compileQuery } from "../src/query.ts";
import { compileWhere, distributionOf, localityQueryParts, matchHere, matchNote, rangeOf, rangeRegions, splitClause, testWhere, whereRegion } from "../src/where.ts";
import { playerVault } from "../src/secrets.ts";

const sq = (x0: number, y0: number, x1: number, y1: number, space = "world") =>
  writeShapeFile({ shape: { kind: "area", polys: [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]] }, space, props: {} });
const line = (pts: Pt[], space = "world") => writeShapeFile({ shape: { kind: "line", lines: [pts] }, space, props: {} });
const note = (props: Record<string, unknown>, body = "") =>
  "---\n" + Object.entries(props).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n") + "\n---\n" + body;

// A mainland with a mangrove coast and a volcano, an island under a region with a jungle (burned in
// 1020) and a broadleaf grove inside it, a river, villages, and species with distributions.
// Secrets contain "XS" plus a number.
const WORLD: Record<string, string> = {
  "_worldbuilder/config.yaml": [
    "default-space: world",
    "present: \"1040-06-01\"",
    "secret-folders: [GM]",
    "spaces:",
    "  world: { units: km, surface: water, bounds: [[-100, -100], [1000, 600]] }",
    "",
  ].join("\n"),
  ...Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v])),
  "Places/mainland.geojson": sq(0, 0, 400, 400),
  "Places/Mainland.md": note({ type: "landmass", shape: "[[mainland.geojson]]" }),
  "Places/isle.geojson": sq(600, 0, 800, 200),
  "Places/Isle.md": note({ type: "island", shape: "[[isle.geojson]]" }),
  "Places/isles.geojson": sq(550, -50, 850, 250),
  "Places/Isles.md": note({ type: "region", shape: "[[isles.geojson]]", ruler: "[[Doge]]", "env-biome": "forest", "env-climate": "tropical" }),
  "Places/jungle.geojson": sq(620, 20, 780, 180),
  "Places/Jungle.md": note({ type: "biome", shape: "[[jungle.geojson]]", biome: "tropical-jungle", climate: "tropical", "fc-date": "0200", "fc-end": "1020-07" }),
  "Places/grove.geojson": sq(650, 50, 700, 100),
  "Places/Grove.md": note({ type: "biome", shape: "[[grove.geojson]]", biome: "broadleaf" }),
  "Places/mangroves.geojson": sq(350, 0, 400, 50),
  "Places/Mangroves.md": note({ type: "biome", shape: "[[mangroves.geojson]]", biome: "mangrove", climate: "tropical" }),
  "Places/aldor.geojson": sq(0, 0, 400, 400),
  "Places/Aldor.md": note({ type: "region", shape: "[[aldor.geojson]]", ruler: "[[Queen]]" }),
  "Places/river.geojson": line([[0, 300], [400, 300]]),
  "Places/River.md": note({ type: "river", shape: "[[river.geojson]]" }),
  "Places/Mount Ember.md": note({ type: "landmark", space: "world", coords: [100, 100] }),
  "Places/Emberhollow.md": note({ type: "village", space: "world", coords: [720, 150] }),
  "Places/Ostry.md": note({ type: "village", space: "world", coords: [200, 200] }),
  "Places/Thessa.md": note({ type: "city", space: "world", coords: [690, 60] }),
  "People/Doge.md": note({ type: "character" }),
  "People/Queen.md": note({ type: "character" }),
  "Life/Emberleaf.md": note({ type: "species", kind: "plant", "found-in": "island and biome is jungle and within [[Isles]]" }),
  "Life/Mangrove crab.md": note({ type: "species", kind: "animal", abundance: "common", "found-in": ["[rare] biome = mangrove and climate = tropical", "island and within 10 of coast"] }),
  "Life/Ash beetle.md": note({ type: "species", kind: "animal", "found-in": "within 50 of [[Mount Ember]]", "not-found-in": "within 20 of [[Mount Ember]]" }),
  "Life/Isle macaque.md": note({ type: "species", kind: "animal", "found-in": "range [[Emberleaf]]" }),
  "Life/Loop A.md": note({ type: "species", "found-in": "range [[Loop B]]" }),
  "Life/Loop B.md": note({ type: "species", "found-in": "range [[Loop A]]" }),
  "Life/Ferry moss.md": note({ type: "species", kind: "plant", "found-in@0001": "ruled-by [[Doge]] and land", "found-in@1030": "ruled-by [[Queen]] and land" }),
  "Life/Riverweed.md": note({ type: "species", kind: "plant", "found-in": "within 8 of river" }),
  "Life/Typo.md": note({ type: "species", "found-in": ["biome is jungel", "biomes is jungle"] }),
  "Life/Iron.md": note({ type: "resource", "found-in": "mainland and not coast" }),
  "GM/Ghost orchid.md": note({ type: "species", kind: "plant", "found-in": "island" }, "XS1 only the GM knows it grows here.\n"),
};

async function load(files = WORLD) {
  const v = new Vault(new MemoryFileService(files));
  await v.load();
  return v;
}
const day = (v: Vault, d: string) => { const r = v.calendars.parse(d); assert.ok(!("error" in r), d); return (r as { from: number }).from; };
const area = (mp: MultiPoly) => shapeArea({ kind: "area", polys: mp });
const inside = (p: Pt, mp: MultiPoly) => inShape(p, { kind: "area", polys: mp });

test("where-queries: errors, warnings and the shared parser", async () => {
  const v = await load();
  const bad = (src: string, re: RegExp) => { const q = compileWhere(src, v); assert.ok(!q.ok, src); assert.match((q as { error: string }).error, re, src); };
  bad("biomes is jungle", /isn't an attribute.*did you mean biome/);
  bad("jungle", /did you mean biome is jungle/);
  bad('"harbor"', /no text search/);
  bad("[[Isles]]", /within \[\[…\]\]/);
  bad("active", /doesn't apply to a place/);
  bad("season in (summer)", /Gregorian has no seasons yet/);
  bad("climate > hot and (", /ends too early/);
  bad("biome > forest", /no order/);
  bad("within 20 of [[Nowhere]]", /no note "Nowhere"/);
  bad("within 20 [[Isles]]", /needs "of"/);
  bad("within 20parsecs of coast", /unknown unit/);
  const w = compileWhere("biome is jungel or climate = tropical", v);
  assert.ok(w.ok);
  assert.deepEqual(w.warnings, ['"jungel" isn\'t a known biome; did you mean jungle?']);
  for (const ok of ["island coast biome is jungle", "not (land or sea)", "climate >= temperate", "within 40km of [[Mount Ember]]", "within 30 of any (type = village)", "has biome", "geology in (basalt, granite)", "island-size < 50000", "space = world", "landmass = [[Mainland]]", "on [[River]]"]) {
    const q = compileWhere(ok, v);
    assert.ok(q.ok, `${ok}: ${!q.ok && q.error}`);
  }
  assert.deepEqual(splitClause("[rare] biome = mangrove"), { abundance: "rare", src: "biome = mangrove" });
  assert.deepEqual(splitClause("within [[Isles]]"), { src: "within [[Isles]]" });
  // the filter language still works the same after sharing its parser
  const f = compileQuery("type = village and (not secret)", v.queryContext());
  assert.ok(f.ok && f.test(v.get("Places/Ostry.md")!));
  const e = compileQuery("type = (", v.queryContext());
  assert.ok(!e.ok);
});

test("point tests follow the locality", async () => {
  const v = await load();
  const at1010 = day(v, "1010"), at1030 = day(v, "1030");
  const L = (p: Pt, t = at1010) => v.locality("world", p, t);
  const holds = (src: string, p: Pt, t = at1010) => { const q = compileWhere(src, v); assert.ok(q.ok, src); return testWhere(q, L(p, t)); };
  assert.ok(holds("island and biome is jungle and within [[Isles]]", [720, 150]));
  assert.ok(!holds("biome is jungle", [675, 75]), "the grove is broadleaf");
  assert.ok(holds("biome is forest", [675, 75]), "…which is a forest");
  assert.ok(!holds("biome is jungle", [720, 150], at1030), "the jungle burned in 1020");
  assert.ok(holds("water", [500, 500]) && !holds("land", [500, 500]) && !holds("sea", [500, 500]), "open water by the space's surface, but no sea zone");
  assert.ok(holds("mainland and not island", [200, 200]));
  assert.ok(holds("coast", [398, 200]) && !holds("coast", [200, 200]));
  assert.ok(holds("within 10 of coast", [390, 200]) && !holds("within 5 of coast", [390, 200]));
  assert.ok(holds("ruled-by [[Doge]]", [700, 100]) && !holds("ruled-by [[Queen]]", [700, 100]));
  assert.ok(holds("landmass = [[Mainland]]", [10, 10]));
  assert.ok(holds("within 50 of [[Mount Ember]]", [130, 100]) && !holds("within 20 of [[Mount Ember]]", [130, 100]));
  assert.ok(holds("within 30 of any (type = village)", [200, 220]));
  assert.ok(holds("within 8 of river", [200, 305]) && holds("river", [200, 304]));
  assert.ok(holds("climate = temperate", [200, 200]), "the default counts");
  assert.ok(holds("not biome = mangrove", [200, 200]), "!= and not hold where the attribute is unknown");
});

test("ranges: exact polygons where the data allows, agreeing with the point test", async () => {
  const v = await load();
  const t = day(v, "1010");
  const r = rangeOf(v, "Life/Emberleaf.md", "world", t);
  assert.equal(r.sampled, false, "jungle, island and region are all zones: no sampling");
  assert.equal(Math.round(r.area), 160 * 160 - 50 * 50, "the jungle minus the broadleaf grove");
  assert.deepEqual(r.levels.map((l) => l.abundance), ["common"]);
  assert.deepEqual(rangeRegions(v, r, "world", t).map((x) => [x.note, Math.round(x.share * 100)]), [["Places/Isles.md", 100]]);
  assert.equal(rangeOf(v, "Life/Emberleaf.md", "world", day(v, "1030")).area, 0, "gone with the jungle");
  // the same object from the cache for any date between the same changes
  assert.equal(rangeOf(v, "Life/Emberleaf.md", "world", day(v, "1011")), r);
  // range [[…]] reuses the other range; ruled-by and dated found-in
  assert.equal(Math.round(rangeOf(v, "Life/Isle macaque.md", "world", t).area), Math.round(r.area));
  assert.equal(Math.round(rangeOf(v, "Life/Ferry moss.md", "world", t).area), 200 * 200, "the Doge's isle");
  assert.equal(Math.round(rangeOf(v, "Life/Ferry moss.md", "world", day(v, "1031")).area), 400 * 400, "the Queen's mainland from 1030");
  // a cycle is empty and doesn't hang
  assert.equal(rangeOf(v, "Life/Loop A.md", "world", t).area, 0);
  assert.equal(matchNote(v, "Life/Loop A.md", v.locality("world", [700, 100], t)), undefined);
  // property check: for random points, the point test and the range agree (exact ranges, so everywhere)
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const src of ["island and biome is jungle and within [[Isles]]", "land and not biome is forest", "climate = tropical or landmass = [[Mainland]]", "sea", "ruled-by [[Queen]]"]) {
    const q = compileWhere(src, v);
    const reg = whereRegion(q, v, "world", t);
    assert.equal(reg.sampled, false, src);
    for (let i = 0; i < 300; i++) {
      const p: Pt = [-100 + rnd() * 1100, -100 + rnd() * 700];
      if ([0, 400, 600, 800, 620, 780, 650, 700, 350, -50, 250, 550, 850, 20, 180, 50, 100, 200].some((b) => Math.abs(p[0] - b) < 0.5 || Math.abs(p[1] - b) < 0.5)) continue;
      assert.equal(inside(p, reg.polys), testWhere(q, v.locality("world", p, t)), `${src} at ${p}`);
    }
  }
});

test("ranges: buffers, sampling, abundance levels and exclusions", async () => {
  const v = await load();
  const t = day(v, "1010");
  // within N of a point: a ring between 20 and 50 (not-found-in cuts the middle out)
  const beetle = rangeOf(v, "Life/Ash beetle.md", "world", t);
  assert.ok(Math.abs(beetle.area - Math.PI * (50 * 50 - 20 * 20)) / (Math.PI * (50 * 50 - 20 * 20)) < 0.05, `ring area ${beetle.area}`);
  assert.equal(beetle.sampled, false);
  // two clauses at two abundances: the coast of the isle (common) and the mangroves (rare)
  const crab = rangeOf(v, "Life/Mangrove crab.md", "world", t);
  assert.deepEqual(crab.levels.map((l) => l.abundance), ["common", "rare"]);
  assert.ok(Math.abs(area(crab.levels[1].polys) - 50 * 50) < 1, "the mangroves");
  const L = (p: Pt) => v.locality("world", p, t);
  assert.equal(matchNote(v, "Life/Mangrove crab.md", L([375, 25]))?.abundance, "rare");
  assert.equal(matchNote(v, "Life/Mangrove crab.md", L([605, 100]))?.abundance, "common");
  assert.equal(matchNote(v, "Life/Mangrove crab.md", L([700, 100])), undefined);
  // a query that can't be drawn exactly gets sampled inside the exact parts, and still mostly agrees
  const q = compileWhere("island and within 30 of coast and has climate", v);
  assert.ok(q.ok);
  const reg = whereRegion(q, v, "world", t, { step: 4 });
  let agree = 0, n = 0;
  for (let x = 590; x <= 810; x += 7) for (let y = -10; y <= 210; y += 7) { n++; if (inside([x, y], reg.polys) === testWhere(q, L([x, y]))) agree++; }
  assert.ok(agree / n > 0.95, `agreement ${agree}/${n}`);
  // found-in of a note that doesn't exist yet is empty; a distribution's own area counts
  const d = distributionOf(v, v.get("Life/Emberleaf.md")!, t)!;
  assert.equal(d.clauses.length, 1);
});

test("the inspector's Life list, here(…) and in-range in note filters", async () => {
  const v = await load();
  const t = day(v, "1010");
  const names = (p: Pt, at = t) => matchHere(v, v.locality("world", p, at)).map((m) => `${v.get(m.note)!.title}:${m.abundance}`);
  assert.deepEqual(names([720, 150]), ["Emberleaf:common", "Ferry moss:common", "Ghost orchid:common", "Isle macaque:common"]);
  assert.deepEqual(names([720, 150], day(v, "1030")), ["Ghost orchid:common"]);
  const m = matchHere(v, v.locality("world", [720, 150], t)).find((x) => x.note === "Life/Emberleaf.md")!;
  assert.equal(m.clause, "island and biome is jungle and within [[Isles]]");
  // filters
  const villages = (src: string, at = t) => { const q = compileQuery(src, v.queryContext(at)); assert.ok(q.ok, !q.ok ? q.error : ""); return [...v.notes.values()].filter((n) => q.ok && q.test(n)).map((n) => n.title).sort(); };
  assert.deepEqual(villages("type = village and here(biome is jungle)"), ["Emberhollow"]);
  assert.deepEqual(villages("type = village and here(biome is jungle)", day(v, "1030")), []);
  assert.deepEqual(villages("type = village and here(mainland)"), ["Ostry"]);
  assert.deepEqual(villages("type = village and in-range [[Emberleaf]]"), ["Emberhollow"]);
  assert.ok(villages("in-range [[Emberleaf]]").includes("Jungle"), "area notes are tested at their label point");
  assert.deepEqual(villages("type = city and in-range [[Emberleaf]]"), [], "Thessa sits in the grove");
  const bad = compileQuery("here(jungel)", v.queryContext(t));
  assert.ok(!bad.ok && /here\(…\)/.test(bad.error));
  const nr = compileQuery("in-range [[Ostry]]", v.queryContext(t));
  assert.ok(!nr.ok && /has no found-in/.test(nr.error));
  // Copy as query: a query built from a locality matches it
  const parts = localityQueryParts(v, v.locality("world", [720, 150], t));
  const src = parts.filter((p) => p.on).map((p) => p.text).join(" and ");
  assert.equal(src, "island and biome is jungle and within [[Isles]]");
  assert.ok(testWhere(compileWhere(src, v), v.locality("world", [720, 150], t)));
});

test("players: secret distributions and secret attributes leave no trace", async () => {
  const v = await load({ ...WORLD, "Life/Ley moth.md": note({ type: "species", "found-in": "magic > 3" }) , "Places/ley.geojson": sq(600, 0, 800, 200), "Places/Ley.md": note({ type: "zone", shape: "[[ley.geojson]]", "env-magic": 8 }) });
  const t = day(v, "1010");
  assert.ok(matchHere(v, v.locality("world", [720, 150], t)).some((m) => m.note === "Life/Ley moth.md"), "the GM sees it");
  const pv = await playerVault(v, {});
  const L = pv.locality("world", [720, 150], t);
  const found = matchHere(pv, L).map((m) => m.note);
  assert.ok(!found.includes("GM/Ghost orchid.md") && !found.includes("Life/Ley moth.md"), found.join());
  assert.equal(rangeOf(pv, "Life/Ley moth.md", "world", t).area, 0, "magic is a secret attribute");
  assert.ok(found.includes("Life/Emberleaf.md"));
  for (const m of matchHere(pv, L)) assert.ok(!/XS\d/.test(JSON.stringify(m)));
});

test("hints for found-in, and speed with 500 distributions", async () => {
  const v = await load();
  const typo = v.hints(v.get("Life/Typo.md")!).map((h) => h.message);
  assert.ok(typo.some((m) => /jungel.*did you mean jungle/.test(m)), typo.join(" | "));
  assert.ok(typo.some((m) => /biomes.*isn't an attribute/.test(m)), typo.join(" | "));
  const files: Record<string, string> = { ...WORLD };
  for (let i = 0; i < 500; i++) files[`Life/Gen ${i}.md`] = note({ type: "species", "found-in": [`biome is ${["forest", "jungle", "mangrove", "grassland"][i % 4]} and ${i % 3 ? "island" : "coast"}`, `[rare] within ${10 + (i % 40)} of [[Mount Ember]]`] });
  const big = await load(files);
  const t = day(big, "1010");
  matchHere(big, big.locality("world", [700, 150], t));   // compile once
  const t0 = performance.now();
  for (let i = 0; i < 10; i++) matchHere(big, big.locality("world", [600 + i * 10, 150], t));
  const ms = (performance.now() - t0) / 10;
  assert.ok(ms < 50, `click → Life list took ${ms.toFixed(1)} ms`);
  const r0 = performance.now();
  rangeOf(big, "Life/Gen 1.md", "world", t);
  assert.ok(performance.now() - r0 < 1000, "a range in under a second");
});
