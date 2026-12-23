import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { shapeArea, writeShapeFile, type Pt } from "../src/geometry.ts";
import { parseEnvironment, STARTER_ENVIRONMENT } from "../src/environment.ts";
import { decodePng, NODATA } from "../src/geography/png.ts";
import { cellValue, emptyGrid, encodeValue, fieldIssues, fieldState, fieldWrite, newField, paintableCopy, paintField, parseFieldFile, sampleField, writeFieldFile } from "../src/geography/fields.ts";
import { compiledRules, ruleErrors } from "../src/geography/rules.ts";
import { contours, gridFor, gridPoint, LocalityGrid, niceSteps, taxonomyDepth, themeValue, valueAtLevel } from "../src/geography/thematic.ts";
import { areaStats, aroundRadius, circleArea } from "../src/geography/area.ts";
import { addRules, addValue, removeValue, renameAttribute, renameInWhere, renameValue, RULE_PRESETS, ruleCounts, setAttribute, setRule, valueUses } from "../src/geography/vocabulary.ts";
import { themeLegend, valueColors } from "../src/geography/palette.ts";
import { noteHere } from "../src/geography/area.ts";
import { environmentChecks } from "../src/geography/checks.ts";
import { runDataview } from "../src/dataview.ts";
import { compileWhere, rangeOf, whereRegion } from "../src/where.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";

/** A PNG of one grey channel, 8 or 16 bits, using every row filter. */
export function grayPng(w: number, h: number, at: (x: number, y: number) => number, bits: 8 | 16 = 16): Uint8Array {
  const B = bits / 8, stride = w * B, rows: Buffer[] = [], raw = Buffer.alloc(stride * h), max = 2 ** bits - 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = Math.round(at(x, y) * max); if (B === 2) raw.writeUInt16BE(v, y * stride + x * 2); else raw[y * stride + x] = v; }
  for (let y = 0; y < h; y++) {
    const f = y % 5, out = Buffer.alloc(stride + 1);
    out[0] = f;
    for (let i = 0; i < stride; i++) {
      const v = raw[y * stride + i], a = i >= B ? raw[y * stride + i - B] : 0, b = y ? raw[(y - 1) * stride + i] : 0, c = i >= B && y ? raw[(y - 1) * stride + i - B] : 0;
      const e = a + b - c, pa = Math.abs(e - a), pb = Math.abs(e - b), pc = Math.abs(e - c);
      out[i + 1] = v - [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
    }
    rows.push(out);
  }
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]); };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = bits;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]));
}

const sq = (x0: number, y0: number, x1: number, y1: number) => writeShapeFile({ shape: { kind: "area", polys: [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]] }, space: "world", props: {} });
const note = (props: Record<string, unknown>, body = "") => "---\n" + Object.entries(props).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n") + "\n---\n" + body;
const types = Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v]));
const CONFIG = "default-space: world\nsecret-folders: [GM]\nspaces:\n  world: { units: km, equator: 500, pole-distance: 1000, bounds: [[0, 0], [1000, 1000]], sea-level: 0 }\n";
const day = (v: Vault, d: string) => (v.calendars.parse(d) as { from: number }).from;

// elevation rises from -1000 at the left edge to 4000 at the right; rainfall falls from 3000 at the top to 0
async function world(extra: Record<string, string> = {}, rules = "") {
  const fs = new MemoryFileService({
    ...types, "_worldbuilder/config.yaml": CONFIG, "_worldbuilder/environment.yaml": STARTER_ENVIRONMENT + rules,
    "Geo/Elevation.md": note({ type: "field", field: "elevation", data: "[[elevation.png]]", range: [-1000, 4000] }),
    "Geo/Rain.md": note({ type: "field", field: "rainfall", data: "[[rain.png]]", range: [0, 3000] }),
    ...extra,
  });
  await fs.writeBinary("Geo/elevation.png", grayPng(100, 100, (x) => (x + 0.5) / 100));
  await fs.writeBinary("Geo/rain.png", grayPng(50, 50, (_x, y) => 1 - (y + 0.5) / 50));
  const v = new Vault(fs);
  await v.load();
  await v.fieldsReady();
  return { v, fs };
}
const RULES = `rules:
  - { name: tropics, when: "abs(latitude) < 30", set: { climate: tropical } }
  - { name: cold, when: "abs(latitude) >= 30", set: { climate: polar } }
  - name: whittaker
    when: land
    table: { x: rainfall, y: climate, breaks: [1000, 2000], cells: { tropical: [hot-desert, savanna, jungle], polar: [cold-desert, alpine, taiga] }, set: biome }
`;

test("PNG: 16 and 8 bits, every filter; what is wrong is said", async () => {
  const a = await decodePng(grayPng(37, 23, (x, y) => (x + y) / 58));
  assert.equal(a.bits, 16);
  for (const [x, y] of [[0, 0], [36, 22], [5, 11], [20, 9]]) assert.ok(Math.abs(a.data[y * 37 + x] / 65534 - (x + y) / 58) < 1e-4, `${x},${y}`);
  assert.equal((await decodePng(grayPng(4, 4, () => 1, 8))).data[3], 65534);
  await assert.rejects(decodePng(new Uint8Array(50)), /isn't a PNG/);
  await assert.rejects(decodePng(grayPng(40, 40, (x) => x / 40).slice(0, 80)), /cut off/);
});

test("field files: written row by row, read back, sampled between cells", () => {
  const g = emptyGrid([[0, 0], [100, 50]], -100, 900, 10);
  assert.deepEqual([g.w, g.h, g.cell], [10, 5, [10, 10]]);
  g.data[0] = encodeValue(g, 0); g.data[1] = encodeValue(g, 100);
  const back = parseFieldFile(writeFieldFile(g, "world", "elevation"));
  assert.deepEqual(back.grid, g);
  assert.ok(writeFieldFile(g, "world", "elevation").split("\n").filter((l) => l.trim() === '"",' || l.trim() === '""').length === 4, "empty rows stay short");
  assert.ok(Math.abs(sampleField(g, [5, 5])! - 0) < 0.1);
  assert.ok(Math.abs(sampleField(g, [10, 5])! - 50) < 0.1, "halfway between two centres");
  assert.equal(sampleField(g, [55, 45]), undefined, "an empty cell says nothing");
  assert.equal(sampleField(g, [-1, 5]), undefined);
  assert.match(parseFieldFile("{}").error!, /format/);
  assert.match(parseFieldFile(writeFieldFile(g, "w", "e").replace(/"[A-Za-z0-9+/]{20,}=*"/, '"zz"')).error!, /row 1/);
});

test("painting: raise, set, smooth, erase, a mask, and a range that grows", () => {
  const g = emptyGrid([[0, 0], [100, 100]], 0, 1000, 50);
  const up = paintField(g, [[50, 50]], { op: "raise", radius: 20, amount: 400 })!;
  assert.ok(sampleField(up, [50, 50])! > 380 && sampleField(up, [50, 64])! < 120, "it fades to its edge");
  assert.equal(sampleField(up, [80, 50]), undefined);
  assert.equal(g.data.every((v) => v === NODATA), true, "the old grid is left alone");
  const high = paintField(up, [[50, 50]], { op: "raise", radius: 20, amount: 900 })!;
  assert.ok(high.hi > 1000 && Math.abs(sampleField(high, [50, 50])! - (sampleField(up, [50, 50])! + 900)) < 25, "past the top, the range widens and nothing else moves");
  assert.ok(Math.abs(sampleField(high, [50, 68])! - sampleField(up, [50, 68])!) < 40);
  const flat = paintField(up, [[20, 50], [80, 50]], { op: "set", radius: 10, amount: 250 })!;
  assert.ok(Math.abs(sampleField(flat, [21, 50])! - 250) < 1);
  const masked = paintField(g, [[50, 50]], { op: "set", radius: 30, amount: 5, mask: [[[[0, 0], [50, 0], [50, 100], [0, 100]]]] })!;
  assert.ok(sampleField(masked, [45, 50]) !== undefined && sampleField(masked, [60, 50]) === undefined);
  const gone = paintField(up, [[50, 50]], { op: "erase", radius: 40, amount: 0 })!;
  assert.ok(gone.data.every((v) => v === NODATA));
  assert.ok(sampleField(paintField(up, [[50, 50]], { op: "smooth", radius: 10, amount: 0 })!, [50, 50])! < sampleField(up, [50, 50])!);
  assert.equal(paintField(g, [[50, 50]], { op: "smooth", radius: 10, amount: 0 }), undefined, "nothing there to smooth");
});

test("done when: a height map and rainfall give biomes through the table, and each value names its rule", async () => {
  const { v } = await world({}, RULES);
  assert.deepEqual([...v.environment.errors, ...ruleErrors(v)], []);
  const l = v.locality("world", [700, 300], null);   // 18° N, about 2,500 m, 2,100 mm
  assert.ok(Math.abs((l.attrs.get("elevation")!.value as number) - 2500) < 30);
  assert.deepEqual(l.attrs.get("elevation")!.source, { kind: "field", note: "Geo/Elevation.md" });
  assert.equal(l.surface?.value, "land", "above sea-level");
  assert.deepEqual([l.attrs.get("climate")!.value, l.attrs.get("climate")!.source], ["tropical", { kind: "rule", name: "tropics", at: 0 }], "a rule stands before the world's default");
  assert.deepEqual([l.attrs.get("biome")!.value, l.attrs.get("biome")!.source], ["jungle", { kind: "rule", name: "whittaker", at: 2 }]);
  const sea = v.locality("world", [100, 300], null);
  assert.equal(sea.surface?.value, "water");
  assert.equal(sea.attrs.has("biome"), false, "the table is for land");
  assert.equal(v.locality("world", [700, 900], null).attrs.get("biome")!.value, "cold-desert");
  // the map of it
  const g = new LocalityGrid(v, "world", null, gridFor([[0, 0], [1000, 1000]], 900));
  assert.equal(g.run(), true);
  const seen = new Set(g.cells.map((c) => themeValue(v, { kind: "attr", attr: "biome" }, c!)));
  assert.deepEqual([...seen].filter((x) => x !== undefined).sort(), ["cold-desert", "hot-desert", "jungle", "savanna", "taiga"]);
  assert.ok(ruleCounts(v, g.cells).every((n) => n > 0));
  // ranges follow the rules, though nothing is drawn
  const r = whereRegion(compileWhere("biome is forest", v), v, "world", null);
  assert.ok(r.sampled);
  const all = g.cells.filter((c) => ["jungle", "taiga"].includes(String(c!.attrs.get("biome")?.value))).length / g.cells.length;
  assert.ok(Math.abs(shapeArea({ kind: "area", polys: r.polys }) / 1e6 - all) < 0.02);
  const land = whereRegion(compileWhere("land", v), v, "world", null);
  assert.ok(Math.abs(shapeArea({ kind: "area", polys: land.polys }) / 1e6 - 0.8) < 0.01, "land from sea-level");
});

test("zones, fields and rules: which comes first, and override", async () => {
  const zone = { "Geo/peak.geojson": sq(600, 200, 800, 400), "Geo/Peak.md": note({ type: "zone", shape: "[[peak.geojson]]", "env-elevation": 3900, "env-biome": "alpine" }) };
  let { v } = await world(zone, RULES);
  let l = v.locality("world", [700, 300], null);
  assert.equal(l.attrs.get("elevation")!.value, 3900);
  assert.equal(l.attrs.get("elevation")!.others![0].source.kind, "field");
  assert.equal(l.attrs.get("biome")!.value, "alpine", "a rule fills in, it doesn't replace");
  ({ v } = await world(zone, RULES.replace("    when: land\n", "    when: land\n    override: true\n")));
  l = v.locality("world", [700, 300], null);
  assert.equal(l.attrs.get("biome")!.value, "jungle");
  assert.equal(l.attrs.get("biome")!.others![0].value, "alpine");
  ({ v } = await world({ ...zone, "_worldbuilder/environment.yaml": (STARTER_ENVIRONMENT + RULES).replace("elevation: { type: number, unit: m }", "elevation: { type: number, unit: m, sources: [fields, zones] }") }));
  assert.equal(v.locality("world", [700, 300], null).attrs.get("elevation")!.source.kind, "field");
});

test("rules: errors, warnings, seasons, and latitude terms", async () => {
  const { v } = await world({ "Life/Moth.md": note({ type: "animal", "found-in": "terrain is ice" }) }, `rules:
  - { name: early, when: "climate = polar", set: { terrain: tundra } }
  - { name: bands, when: "latitude > 30 or latitude < -30", set: { climate: polar } }
  - { name: typo, when: "latitude > 0", set: { biome: jungel } }
  - { name: ranges, when: "range [[Moth]]", set: { biome: fen } }
  - { name: broken, set: { biome: fen } }
`);
  const rs = compiledRules(v);
  assert.match(rs[0].warnings.join(), /a later rule works out/);
  assert.match(rs[2].warnings.join(), /did you mean jungle/);
  assert.match(rs[3].error!, /can't go by ranges/);
  assert.ok(v.environment.errors.some((e) => /broken: needs when/.test(e)));
  assert.equal(v.locality("world", [700, 100], null).attrs.has("terrain"), false, "polar only by the second rule");
  // abs(latitude) as an exact band
  const q = whereRegion(compileWhere("abs(latitude) < 45", v), v, "world", null);
  assert.equal(q.sampled, false);
  assert.equal(Math.round(shapeArea({ kind: "area", polys: q.polys })), 1000 * 1000, "45° is 500 km");
  assert.equal(Math.round(shapeArea({ kind: "area", polys: whereRegion(compileWhere("latitude >= 18", v), v, "world", null).polys })), 300 * 1000);
  assert.match((compileWhere("abs(biome) > 1", v) as any).error, /latitude/);
});

test("rules by season: with a date, and in ranges without one", async () => {
  const cal = "name: Plain\nmonths:\n  - { name: One, days: 100 }\n  - { name: Two, days: 100 }\nseasons:\n  - { name: warm, from: One }\n  - { name: frost, from: Two }\n";
  const { v } = await world({ "_worldbuilder/calendars/plain.yaml": cal, "_worldbuilder/config.yaml": CONFIG + "default-calendar: plain\n", "Life/Fox.md": note({ type: "animal", "found-in": "terrain is ice" }) },
    'rules:\n  - { name: snow, when: "season = frost and latitude > 20", set: { terrain: tundra } }\n');
  assert.deepEqual([...v.timeErrors(), ...ruleErrors(v)], []);
  const at = (d: string | null) => v.locality("world", [700, 100], d === null ? null : day(v, d)).attrs.get("terrain")?.value;
  assert.deepEqual([at("0100-01-10"), at("0100-02-10")], [undefined, "tundra"]);
  assert.ok(rangeOf(v, "Life/Fox.md", "world", null).area > 1000, "found somewhere at some time of year");
  assert.equal(rangeOf(v, "Life/Fox.md", "world", day(v, "0100-01-10")).area, 0);
  assert.ok(rangeOf(v, "Life/Fox.md", "world", day(v, "0100-02-10")).area > 1000);
});

test("field notes: dates, problems, and painting through the vault with one undo", async () => {
  const { v } = await world({ "Geo/Odd.md": note({ type: "field", field: "biome", data: "[[nowhere.png]]" }) });
  assert.match(fieldIssues(v, v.get("Geo/Odd.md")!).map((i) => i.message).join(), /named values.*there is no file nowhere\.png/);
  assert.deepEqual(fieldIssues(v, v.get("Geo/Elevation.md")!), []);
  const copy = paintableCopy(v, v.get("Geo/Elevation.md")!, 80);
  assert.ok(Array.isArray(copy));
  const before = v.locality("world", [700, 300], null).attrs.get("elevation")!.value as number;
  assert.ok((await v.apply("copy", copy)).ok);
  const s = fieldState(v, v.get("Geo/Elevation.md")!, null);
  assert.ok(s.painted && s.grid!.w === 80);
  assert.ok(Math.abs((v.locality("world", [700, 300], null).attrs.get("elevation")!.value as number) - before) < 20);
  const g = paintField(s.grid!, [[700, 300]], { op: "raise", radius: 60, amount: 500 })!;
  assert.ok((await v.apply("raise", fieldWrite(v, v.get("Geo/Elevation.md")!, null, g))).ok);
  assert.ok((v.locality("world", [700, 300], null).attrs.get("elevation")!.value as number) > before + 400);
  await v.undo();
  assert.ok(Math.abs((v.locality("world", [700, 300], null).attrs.get("elevation")!.value as number) - before) < 20);
  // a field from nothing
  const made = newField(v, "world", "magic");
  assert.ok("ms" in made);
  assert.ok((await v.apply("new", made.ms)).ok);
  assert.equal(v.get(made.path)!.data.secret, true, "magic is secret, and so is its field");
  assert.match((newField(v, "world", "biome") as any).error, /isn't a number/);
});

test("an 8-bit picture works with a warning; dated data", async () => {
  const { v, fs } = await world({ "Geo/Elevation.md": note({ type: "field", field: "elevation", data: "[[old.png]]", "data@0500": "[[elevation.png]]", range: [0, 100] }) });
  await fs.writeBinary("Geo/old.png", grayPng(10, 10, () => 0.5, 8));
  await v.refreshAssets(); await v.fieldsReady();
  assert.match(fieldState(v, v.get("Geo/Elevation.md")!, null).warning!, /256 steps/);
  assert.ok(Math.abs((v.locality("world", [900, 300], day(v, "0400")).attrs.get("elevation")!.value as number) - 50) < 1);
  assert.ok(Math.abs((v.locality("world", [900, 300], day(v, "0600")).attrs.get("elevation")!.value as number) - 90) < 1);
});

test("layers: taxonomy levels, coverage, richness, contours", async () => {
  const { v } = await world({ "Life/Fern.md": note({ type: "plant", "found-in": "biome is jungle" }) }, RULES);
  assert.equal(taxonomyDepth(v, "biome"), 3);
  assert.deepEqual([0, 1, 2, undefined].map((k) => valueAtLevel(v, "biome", "tropical-jungle", k)), ["forest", "jungle", "tropical-jungle", "tropical-jungle"]);
  const l = v.locality("world", [700, 300], null);
  assert.equal(themeValue(v, { kind: "richness" }, l), 1);
  assert.equal(themeValue(v, { kind: "coverage" }, l), 4 / 6, "elevation, rainfall, climate and biome of six");
  const g = new LocalityGrid(v, "world", null, gridFor([[0, 0], [1000, 1000]], 2500));
  g.run();
  const at = (i: number) => g.cells[i]!.attrs.get("elevation")!.value as number, lines = contours(g.grid, at, 1500);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].every(([x]: Pt) => Math.abs(x - 500) < 3), "1,500 m runs down the middle");
  assert.deepEqual(niceSteps(-1000, 4000, 5), [-1000, 0, 1000, 2000, 3000, 4000]);
  assert.equal(gridPoint(g.grid, 0)[0], 10);
});

test("an area: what it is made of, its coast, its notes", async () => {
  const { v } = await world({
    "_worldbuilder/environment.yaml": STARTER_ENVIRONMENT + RULES + "around: { city: 20, default: 5 }\n",
    "Geo/isle.geojson": sq(400, 400, 600, 600), "Geo/Isle.md": note({ type: "island", shape: "[[isle.geojson]]" }),
    "Places/Town.md": note({ type: "city", coords: [500, 500], population: 900 }), "Places/Far.md": note({ type: "city", coords: [900, 900], population: 5 }),
    "Life/Fern.md": note({ type: "plant", "found-in": "biome is savanna" }),
  });
  const s = areaStats(v, "world", null, [[[[390, 300], [610, 300], [610, 700], [390, 700]]]]);
  assert.equal(s.area, 88000);
  assert.ok(Math.abs(s.coast - 800) < 12, String(s.coast));
  const e = s.numbers.get("elevation")!;
  assert.ok(Math.abs(e.mean - 1500) < 20 && Math.abs(e.min - 950) < 60 && Math.abs(e.max - 2050) < 60);
  assert.deepEqual(s.notes, ["Places/Town.md"]);
  assert.equal(s.values.get("biome")![0].value, "savanna");
  assert.ok(s.life[0].share > 0.5);
  assert.equal(aroundRadius(v, "city"), 20);
  assert.equal(aroundRadius(v, "landmark"), 5);
  assert.ok(Math.abs(shapeArea({ kind: "area", polys: circleArea([0, 0], 10) }) - Math.PI * 100) < 5);
});

test("renaming a value takes notes, queries, rules and filters along", async () => {
  const files = {
    "_worldbuilder/config.yaml": CONFIG + 'filters:\n  wild: "here(biome is jungle) and type = animal"\n',
    "Geo/z.geojson": sq(0, 0, 10, 10), "Geo/Wood.md": note({ type: "biome", shape: "[[z.geojson]]", biome: "jungle", "biome@0900": "savanna", seasonal: { winter: { biome: "jungle" } } }),
    "Life/Fern.md": note({ type: "plant", "found-in": ["[rare] biome in (jungle, savanna) and not terrain is hills", "biome = \"jungle\""] }),
    "Life/Jungle.md": note({ type: "note", title: "jungle" }, "The jungle.\n"),
    "Enc/T.md": note({ type: "encounter-table", applies: "biome is jungle" }, "\n| Encounter | Where |\n|---|---|\n| Snake in the jungle | biome = jungle |\n"),
  };
  const { v } = await world(files, RULES + "  - { name: wet, when: \"biome = jungle\", set: { terrain: swamp } }\n");
  assert.equal(renameInWhere("biome is jungle and terrain = jungle", "biome", "rain-forest", "jungle"), "biome is rain-forest and terrain = jungle");
  const uses = valueUses(v, "biome", "jungle");
  assert.deepEqual([uses.notes.map((n) => n.title), uses.rules], [["Fern", "T", "Wood"], ["whittaker", "wet"]]);
  const r = renameValue(v, "biome", "jungle", "rain-forest");
  assert.ok("ms" in r && r.notes === 3);
  assert.ok((await v.apply("rename", r.ms)).ok);
  assert.deepEqual([...v.environment.errors, ...ruleErrors(v)], []);
  assert.equal(v.environment.attributes.get("biome")!.parents.get("tropical-jungle"), "rain-forest");
  assert.deepEqual(v.get("Geo/Wood.md")!.data.seasonal, { winter: { biome: "rain-forest" } });
  assert.deepEqual(v.get("Life/Fern.md")!.data["found-in"], ["[rare] biome in (rain-forest, savanna) and not terrain is hills", "biome = rain-forest"]);
  assert.match(v.get("Enc/T.md")!.text, /Snake in the jungle \| biome = rain-forest/);
  assert.match(v.config.filters.wild, /biome is rain-forest/);
  assert.equal(v.locality("world", [700, 300], null).attrs.get("biome")!.value, "rain-forest");
  assert.ok(v.fileText("_worldbuilder/environment.yaml")!.includes("# The environment vocabulary"), "comments stay");
  await v.undo();
  assert.equal(v.get("Geo/Wood.md")!.data.biome, "jungle", "one step back");
  assert.match((renameValue(v, "biome", "jungle", "savanna") as any).error, /already has/);
  // an attribute
  const a = renameAttribute(v, "biome", "habitat");
  assert.ok("ms" in a && (await v.apply("rename", a.ms)).ok);
  assert.deepEqual([...v.environment.errors, ...ruleErrors(v)], []);
  assert.equal(v.locality("world", [5, 5], null).attrs.get("habitat")!.value, "jungle", "the zone's schema follows");
  assert.equal(compileWhere(String(v.get("Life/Fern.md")!.data["found-in"] instanceof Array && (v.get("Life/Fern.md")!.data["found-in"] as string[])[1]), v).ok, true);
});

test("adding and removing values and attributes; ready-made rules", async () => {
  const { v } = await world();
  const run = async (r: any) => { assert.ok("ms" in r, r.error); const x = await v.apply("x", r.ms); assert.ok(x.ok, (x as any).error); assert.deepEqual(v.environment.errors, []); };
  await run(addValue(v, "biome", "bamboo", "jungle"));
  await run(addValue(v, "terrain", "scree", "hills"));
  await run(addValue(v, "climate", "monsoon"));
  const p = () => v.environment.attributes;
  assert.deepEqual([p().get("biome")!.parents.get("bamboo"), p().get("terrain")!.parents.get("scree"), p().get("terrain")!.parents.get("hills")], ["jungle", "hills", "rough"]);
  await run(removeValue(v, "biome", "jungle"));
  assert.equal(p().get("biome")!.parents.get("bamboo"), "forest", "what was under it moves up");
  await run(removeValue(v, "climate", "highland"));
  await run(setAttribute(v, "salinity", { type: "number", unit: "g/l" }));
  await run(setAttribute(v, "salinity", { unit: undefined, secret: true }));
  assert.ok(p().get("salinity")!.secret && p().get("salinity")!.unit === undefined);
  assert.match((addValue(v, "biome", "two words") as any).error, /one word/);
  const w = (await world()).v;
  for (const x of RULE_PRESETS) { const r = addRules(w, x); assert.ok("ms" in r); assert.ok((await w.apply("x", r.ms)).ok); }
  assert.deepEqual([...w.environment.errors, ...ruleErrors(w), ...compiledRules(w).flatMap((r) => r.warnings)], []);
  assert.equal(w.locality("world", [450, 450], null).attrs.get("climate")!.value, "tropical");
  assert.equal(w.locality("world", [900, 450], null).attrs.get("climate")!.value, "highland");
  assert.equal(w.locality("world", [450, 450], null).attrs.get("biome")!.value, "jungle");
  assert.match((addRules(w, RULE_PRESETS[0]) as any).error, /already/);
  const drop = setRule(w, 0, null);
  assert.ok("ms" in drop && (await w.apply("x", drop.ms)).ok);
  assert.equal(compiledRules(w).length, RULE_PRESETS[0].rules.length + RULE_PRESETS[1].rules.length - 1);
  assert.deepEqual(parseEnvironment(null).travel.modes.map((m) => m.name), ["walk", "horse", "cart", "ship"]);
});

test("players: secret fields and rules about secrets stay with the GM", async () => {
  const { v } = await world({
    "Geo/Ley.md": note({ type: "field", field: "magic", data: "[[ley.field.json]]" }), "Geo/ley.field.json": writeFieldFile({ ...emptyGrid([[0, 0], [1000, 1000]], 0, 10, 10), data: new Uint16Array(100).fill(60000) }, "world", "magic"),
    "GM/Deep.md": note({ type: "zone", shape: "[[deep.geojson]]" }), "GM/deep.geojson": sq(0, 0, 50, 50),
  }, RULES + '  - { name: glow, when: "magic > 5", set: { terrain: swamp } }\n  - { name: deep, when: "within [[Deep]]", set: { terrain: bog } }\ntravel:\n  costs:\n    hills: 2 # XS7 not for players\n');
  const l = v.locality("world", [700, 300], null);
  assert.equal(l.attrs.get("terrain")!.value, "swamp");
  assert.equal(l.attrs.get("terrain")!.secret, true, "worked out from something secret");
  const f = playerFiles(v, {} as any).files, all = [...f].map(([p, t]) => p + t).join("\n");
  assert.ok(!/Ley|ley\.field|glow|magic|Deep|deep(?!-sea)|XS7/.test(all), all.match(/.{20}(Ley|ley\.field|glow|magic|Deep|deep(?!-sea)|XS7).{20}/)?.[0]);
  const pv = await playerVault(v, {} as any), pl = pv.locality("world", [700, 300], null);
  assert.equal(pl.attrs.get("biome")!.value, "jungle", "the public rules run for players too");
  assert.equal(pl.attrs.has("terrain"), false);
});

test("an edit of the vocabulary changes only the lines it has to", async () => {
  const { v } = await world({ "A.md": note({ type: "biome", biome: "tropical-jungle" }) }, "\n# my own rules\n" + RULES);
  const before = v.fileText("_worldbuilder/environment.yaml")!.split("\n"), r = renameValue(v, "biome", "tropical-jungle", "rainforest");
  assert.ok("ms" in r);
  const m = r.ms.find((x) => x.kind === "setText" && x.path.endsWith("environment.yaml")) as { text: string }, after = m.text.split("\n");
  assert.equal(after.length, before.length);
  assert.deepEqual(after.filter((l, i) => l !== before[i]).map((l) => l.trim()), ["jungle: [rainforest, cloud-forest]"]);
});

test("legends: shares of named values, steps of numbers, blue below zero and red above", async () => {
  const { v } = await world({}, RULES), colors = valueColors(v, "biome");
  assert.equal(colors.size, v.environment.attributes.get("biome")!.parents.size);
  assert.notEqual(colors.get("jungle"), colors.get("savanna"));
  const g = new LocalityGrid(v, "world", null, gridFor(v.spaceBounds("world")!, 400)); g.run();
  const key = (attr: string) => { const t = { kind: "attr" as const, attr }; return themeLegend(v, t, g.cells.map((l) => themeValue(v, t, l!))); };
  const biome = key("biome"), height = key("elevation");
  assert.ok(Math.abs(biome.rows!.reduce((a, r) => a + r.share, 0) - 1) < 1e-9);
  assert.ok(biome.rows![0].share >= biome.rows!.at(-1)!.share);
  assert.equal(height.unit, "m");
  assert.ok(height.classes!.some((c) => c.from === 0 || c.to === 0), "a step ends at sea level");
  const at = (n: number) => parseInt(height.color(n).slice(1, 3), 16) - parseInt(height.color(n).slice(5, 7), 16);
  assert.ok(at(-900) < 0 && at(3900) > 0);
});

test("an attribute where a note is: in dataview and in tables, for a place and for an area", async () => {
  const { v } = await world({ "Port.md": note({ type: "city", coords: [900, 100] }), "Land.md": note({ type: "region", shape: "[[land.geojson]]" }), "land.geojson": sq(600, 700, 800, 900), "Loose.md": note({ type: "city" }) }, RULES);
  assert.equal(noteHere(v, v.get("Port.md"), "biome", null)?.value, "taiga");
  assert.equal(noteHere(v, v.get("Land.md"), "climate", null)?.value, "tropical");
  assert.equal(noteHere(v, v.get("Loose.md"), "biome", null), undefined);
  assert.equal(noteHere(v, v.get("Port.md"), "nothing", null), undefined);
  const r = runDataview(`TABLE wb.here(row, "biome") AS Biome WHERE type = "city" AND wb.here(row, "biome") = "taiga"`, {
    notes: v.notes.values(), resolve: (t) => v.resolve(t), get: (p) => v.get(p), backlinks: () => [], here: (p, a) => noteHere(v, v.get(p), a, null)?.value,
  });
  assert.match(JSON.stringify(r), /taiga/);
  assert.doesNotMatch(JSON.stringify(r), /Loose/);
});

test("ranges of one map share their points, and the checks find what is nowhere or everywhere", async () => {
  const { v } = await world({
    "Moss.md": note({ type: "species", "found-in": "biome is reef" }), "Fern.md": note({ type: "species", "found-in": "elevation >= -1000" }), "Deer.md": note({ type: "species", "found-in": "biome is savanna" }),
    // smaller than the rough grid can see
    "Nook.md": note({ type: "species", "found-in": "elevation >= 3000 and rainfall >= 2960" }),
  }, RULES);
  const c = environmentChecks(v, "world", null);
  assert.deepEqual(c.filter((i) => i.kind === "nowhere").map((i) => i.note.title), ["Moss"]);
  assert.deepEqual(c.filter((i) => i.kind === "everywhere").map((i) => i.note.title), ["Fern"]);
  assert.equal(environmentChecks(v, "world", null), c, "kept until the vault changes");
});
