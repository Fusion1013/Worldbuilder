import { test } from "node:test";
import assert from "node:assert/strict";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { writeShapeFile, type Pt } from "../src/geometry.ts";
import { compareValues, isAValue, knownValue, parseEnvironment, STARTER_ENVIRONMENT, suggestValue, valuePath } from "../src/environment.ts";
import { historyHere, nearbyNotes, nearestPlace, ownershipAt } from "../src/locality.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";

const sq = (x0: number, y0: number, x1: number, y1: number, space = "world") =>
  writeShapeFile({ shape: { kind: "area", polys: [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]] }, space, props: {} });
const line = (pts: Pt[], space = "world") => writeShapeFile({ shape: { kind: "line", lines: [pts] }, space, props: {} });
const note = (props: Record<string, unknown>, body = "") =>
  "---\n" + Object.entries(props).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n") + "\n---\n" + body;

// A mainland with a lake, an island chain with a jungle (burned in 1020) and a grove inside it,
// a GM-only ley zone, two geology zones, a river, regions whose borders change in 1039, and a town
// map nested at Port. Secrets contain "XS" plus a number.
const WORLD: Record<string, string> = {
  "_worldbuilder/config.yaml": [
    "default-space: world",
    "present: \"1040-06-01\"",
    "secret-folders: [GM]",
    "spaces:",
    "  world: { units: km, surface: water, equator: 500, pole-distance: 1000 }",
    "  town: { units: m, parent: world, anchor: \"[[Port]]\", extent: [[200, 200], [201, 201]], bounds: [[0, 0], [1000, 1000]] }",
    "",
  ].join("\n"),
  ...Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v])),
  "Places/mainland.geojson": sq(0, 0, 400, 400),
  "Places/Mainland.md": note({ type: "landmass", shape: "[[mainland.geojson]]" }),
  "Places/isle.geojson": sq(600, 0, 800, 200),
  "Places/Isle.md": note({ type: "island", shape: "[[isle.geojson]]", "part-of": "[[Isles]]" }),
  "Places/isles.geojson": sq(550, -50, 850, 250),
  "Places/Isles.md": note({ type: "region", shape: "[[isles.geojson]]", ruler: "[[Doge]]", "env-biome": "forest", "env-climate": "tropical" }),
  "Places/jungle.geojson": sq(620, 20, 780, 180),
  "Places/Jungle.md": note({ type: "biome", shape: "[[jungle.geojson]]", biome: "tropical-jungle", climate: "tropical", "fc-date": "0200", "fc-end": "1020-07" }),
  "Places/grove.geojson": sq(650, 50, 700, 100),
  "Places/Grove.md": note({ type: "biome", shape: "[[grove.geojson]]", biome: "broadleaf" }),
  "Places/lake.geojson": sq(100, 100, 150, 150),
  "Places/Lake.md": note({ type: "water-body", "water-kind": "lake", shape: "[[lake.geojson]]" }),
  "Places/sea.geojson": sq(-1000, -1000, 2000, 2000),
  "Places/Sea.md": note({ type: "water-body", "water-kind": "sea", shape: "[[sea.geojson]]" }),
  "GM/ley.geojson": sq(600, 0, 800, 200),
  "GM/Ley.md": note({ type: "zone", shape: "[[ley.geojson]]", "env-magic": 8 }, "XS1 the ley line under the isle.\n"),
  "Places/caldera.geojson": sq(300, 300, 400, 400),
  "Places/Caldera.md": note({ type: "geology", shape: "[[caldera.geojson]]", geology: "basalt", "env-magic": 5 }),
  "Places/chalk.geojson": sq(280, 280, 420, 420),
  "Places/Chalk Downs.md": note({ type: "geology", shape: "[[chalk.geojson]]", geology: "limestone" }),
  "Places/fault.geojson": line([[0, 250], [400, 250]]),
  "Places/Fault.md": note({ type: "zone", shape: "[[fault.geojson]]", buffer: 5, "env-hazard": "quakes" }),
  "Places/river.geojson": line([[0, 50], [400, 50]]),
  "Places/River.md": note({ type: "river", shape: "[[river.geojson]]" }),
  "Places/aldor.0562.geojson": sq(0, 0, 400, 400),
  "Places/aldor.geojson": sq(0, 0, 400, 300),
  "Places/Aldor.md": note({ type: "region", "fc-date": "0562", shape: "[[aldor.geojson]]", "shape@0562": "[[aldor.0562.geojson]]", "shape@1039": "[[aldor.geojson]]", ruler: "[[Queen]]", "env-terrain": "farmland" }),
  "Places/marches.geojson": sq(0, 300, 400, 400),
  "Places/Marches.md": note({ type: "region", "fc-date": "1039", shape: "[[marches.geojson]]" }),
  "Places/Port.md": note({ type: "city", space: "world", coords: [200.5, 200.5] }),
  "Places/Thessa.md": note({ type: "city", space: "world", coords: [700, 150] }),
  "History/Landing.md": note({ type: "event", at: "[[Thessa]]", "fc-date": "1001-02-03" }),
  "Places/garden.geojson": sq(0, 0, 100, 100, "town"),
  "Places/Walled Garden.md": note({ type: "biome", space: "town", shape: "[[garden.geojson]]", biome: "broadleaf" }),
  "People/Doge.md": note({ type: "character" }),
  "People/Queen.md": note({ type: "character" }),
};

async function load(files = WORLD) {
  const v = new Vault(new MemoryFileService(files));
  await v.load();
  return v;
}
const day = (v: Vault, d: string) => { const r = v.calendars.parse(d); assert.ok(!("error" in r), d); return (r as { from: number }).from; };

test("vocabulary: taxonomies, order, unknown values and suggestions", () => {
  const voc = parseEnvironment(STARTER_ENVIRONMENT);
  assert.deepEqual(voc.errors, []);
  assert.ok(isAValue(voc, "biome", "tropical-jungle", "forest"));
  assert.ok(isAValue(voc, "biome", "jungle", "jungle"));
  assert.ok(!isAValue(voc, "biome", "savanna", "forest"));
  assert.deepEqual(valuePath(voc, "biome", "cloud-forest"), ["cloud-forest", "jungle", "forest"]);
  assert.ok(compareValues(voc, "climate", "polar", "temperate")! > 0);
  assert.equal(compareValues(voc, "climate", "highland", "temperate"), undefined, "not in the order");
  assert.ok(knownValue(voc, "terrain", "bog"));
  assert.ok(!knownValue(voc, "terrain", "bogg"));
  assert.equal(suggestValue(voc, "terrain", "bogg"), "bog");
  assert.equal(suggestValue(voc, "terrain", "xylophone"), undefined);
  assert.equal(voc.attributes.get("geology")!.combine, "all", "multi attributes keep every value");
  assert.equal(voc.attributes.get("magic")!.secret, true);
  assert.equal(voc.attributes.get("elevation")!.inherit, false, "numbers don't inherit across scales");
  const bad = parseEnvironment("attributes:\n  biome:\n    values: [a, a]\n    combine: loudest\ndefaults:\n  nope: 1\n");
  assert.equal(bad.errors.length, 3, bad.errors.join("; "));
  assert.ok(parseEnvironment(null).starter, "no file: the starter vocabulary stands in");
});

test("zones: the smallest wins, losers are kept, sources are named, zones end on their date", async () => {
  const v = await load();
  const t = day(v, "1000");
  const l = v.locality("world", [700, 120], t);
  const biome = l.attrs.get("biome")!;
  assert.equal(biome.value, "tropical-jungle");
  assert.deepEqual(biome.source, { kind: "zone", note: "Places/Jungle.md", key: "biome" });
  assert.deepEqual(biome.others?.map((o) => o.value), ["forest"], "also: forest (Isles)");
  assert.equal(l.attrs.get("climate")!.value, "tropical");
  assert.equal(l.landmass?.note, "Places/Isle.md");
  assert.equal(l.landmass?.island, true);
  assert.equal(l.landmass?.area, 200 * 200);
  assert.equal(l.surface?.value, "land");
  assert.equal(l.regions[0].note, "Places/Isles.md");
  assert.equal(l.regions[0].ruler, "People/Doge.md");
  assert.equal(Math.round(l.coastDistance!), 80, "80 km to the isle's shore");
  assert.equal(l.coast, false);
  assert.ok(l.latitude! > 30 && l.latitude! < 40, "y 120 with the equator at 500");
  // the grove inside the jungle is more specific
  const g = v.locality("world", [675, 75], t);
  assert.equal(g.attrs.get("biome")!.value, "broadleaf");
  assert.deepEqual(g.attrs.get("biome")!.others?.map((o) => o.value), ["tropical-jungle", "forest"]);
  // after the Ember Fires the jungle is gone: the region's forest shows through
  const after = v.locality("world", [700, 120], day(v, "1030"));
  assert.equal(after.attrs.get("biome")!.value, "forest");
  assert.deepEqual(after.attrs.get("biome")!.source, { kind: "zone", note: "Places/Isles.md", key: "env-biome" });
  assert.ok(!after.zones.some((z) => z.note === "Places/Jungle.md"));
  // timeless: every zone counts
  assert.equal(v.locality("world", [700, 120], null).attrs.get("biome")!.value, "tropical-jungle");
});

test("land, water, coast, rivers, multi-valued and line zones, defaults", async () => {
  const v = await load();
  const t = day(v, "1040");
  const sea = v.locality("world", [500, 100], t);
  assert.equal(sea.surface?.value, "water");
  assert.equal(sea.water?.kind, "sea");
  assert.equal(Math.round(sea.coastDistance!), -100, "negative offshore");
  const lake = v.locality("world", [125, 125], t);
  assert.equal(lake.surface?.value, "water", "the lake is smaller than the mainland");
  assert.equal(lake.water?.kind, "lake");
  assert.equal(lake.landmass?.note, "Places/Mainland.md");
  const shore = v.locality("world", [398, 200], t);
  assert.equal(shore.coast, true, "within coast-width of the shoreline");
  const beyond = v.locality("world", [3000, 3000], t);
  assert.deepEqual(beyond.surface, { value: "water", source: { kind: "default" } }, "the space's surface setting");
  const r = v.locality("world", [200, 60], t);
  assert.equal(r.river?.note, "Places/River.md");
  assert.equal(Math.round(r.river!.distance), 10);
  const geo = v.locality("world", [350, 350], t);
  assert.deepEqual(geo.attrs.get("geology")!.value, ["basalt", "limestone"]);
  assert.equal(geo.attrs.get("magic")!.value, 5);
  assert.equal(geo.attrs.get("magic")!.secret, true, "a secret attribute is marked for the GM");
  assert.deepEqual(geo.attrs.get("climate"), { value: "temperate", source: { kind: "default" } });
  assert.equal(v.locality("world", [200, 253], t).attrs.get("hazard")?.value, "quakes", "within the fault's buffer");
  assert.equal(v.locality("world", [200, 260], t).attrs.get("hazard"), undefined);
});

test("nested spaces inherit from the anchor; nearby notes, history and ownership", async () => {
  const v = await load();
  const t = day(v, "1040");
  const town = v.locality("town", [500, 500], t);
  const terrain = town.attrs.get("terrain")!;
  assert.equal(terrain.value, "farmland");
  assert.equal(terrain.source.kind, "parent");
  assert.equal(town.regions.find((x) => x.note === "Places/Aldor.md")?.via, "world");
  assert.equal(town.landmass?.note, "Places/Mainland.md");
  assert.equal(town.surface?.value, "land");
  const garden = v.locality("town", [50, 50], t);
  assert.equal(garden.attrs.get("biome")!.value, "broadleaf");
  assert.equal(garden.attrs.get("biome")!.source.kind, "zone");
  // around the point
  const near = nearbyNotes(v, "world", [700, 120], t, 60);
  assert.equal(near[0].note, "Places/Thessa.md");
  assert.equal(near[0].direction, "S");
  assert.equal(nearestPlace(v, "world", [700, 100], t)?.direction, "N", "the point is north of Thessa");
  const river = nearbyNotes(v, "world", [200, 60], t, 20).find((x) => x.line);
  assert.equal(river?.direction, "N");
  const h = historyHere(v, "world", [700, 150], 10);
  assert.deepEqual(h.events.map((e) => e.note), ["History/Landing.md"]);
  // Aldor until 1039, then the Marches
  const own = ownershipAt(v, "world", [50, 350]);
  assert.deepEqual(own.map((o) => o.region), ["Places/Aldor.md", "Places/Marches.md"]);
  assert.equal(own[0].to, day(v, "1039"));
});

test("players: secret attributes and GM-only zones are absent, not hidden", async () => {
  const v = await load();
  const t = day(v, "1000");
  const gm = v.locality("world", [700, 120], t);
  assert.equal(gm.attrs.get("magic")!.value, 8);
  assert.ok(gm.zones.some((z) => z.note === "GM/Ley.md" && z.secret));
  const pv = await playerVault(v, {});
  const pl = pv.locality("world", [700, 120], t);
  assert.equal(pl.attrs.get("magic"), undefined);
  assert.ok(!pl.zones.some((z) => z.note === "GM/Ley.md"));
  assert.equal(pl.attrs.get("biome")!.value, "tropical-jungle", "everything else is still there");
  assert.equal(pv.locality("world", [350, 350], t).attrs.get("magic"), undefined, "a visible zone's secret value is gone too");
  // leak scan over every file players get
  const { files } = playerFiles(v, {});
  for (const [path, text] of files) {
    assert.ok(!/XS\d/.test(text), `${path} leaks a secret`);
    assert.ok(!/env-magic/.test(text), `${path} keeps a secret attribute`);
  }
  assert.ok(!files.has("GM/Ley.md"));
  assert.match(files.get("Places/Caldera.md")!, /geology: "basalt"/);
});

test("the environment file: players get it without secret attributes; hints for unknown values", async () => {
  const v = await load({
    ...WORLD,
    "_worldbuilder/environment.yaml": STARTER_ENVIRONMENT,
    "Places/Bog.md": note({ type: "biome", shape: "[[grove.geojson]]", biome: "jungel", terrain: "bogg", "env-mood": "gloomy" }),
  });
  assert.equal(v.environment.starter, false);
  const { files } = playerFiles(v, {});
  const env = files.get("_worldbuilder/environment.yaml")!;
  assert.ok(env.includes("biome:"));
  assert.ok(!/magic/.test(env), "the secret attribute's definition is left out");
  const hints = v.hints(v.get("Places/Bog.md")!).map((h) => h.message);
  assert.ok(hints.includes("jungel isn't a known biome; did you mean jungle?"), hints.join("; "));
  assert.ok(hints.includes("bogg isn't a known terrain; did you mean bog?"));
  assert.ok(hints.includes("mood isn't an attribute in environment.yaml yet"));
  // unknown values are kept and shown, marked
  const l = v.locality("world", [675, 75], null);
  assert.ok(l.attrs.get("terrain")?.unknown, "bogg is kept, marked unknown");
  assert.equal(l.attrs.get("terrain")?.unknown?.suggestion, "bog");
});

test("performance: a locality among 300 zones and 5,000 notes", async () => {
  const files: Record<string, string> = { ...WORLD };
  for (let i = 0; i < 300; i++) {
    const x = (i % 20) * 50, y = Math.floor(i / 20) * 50;
    files[`Zones/z${i}.geojson`] = sq(x, y, x + 80, y + 80);
    files[`Zones/Z${i}.md`] = note({ type: "biome", shape: `[[z${i}.geojson]]`, biome: i % 2 ? "savanna" : "broadleaf", "fc-date": "0500" });
  }
  for (let i = 0; i < 5000; i++) files[`Notes/N${i}.md`] = note({ type: "city", coords: [i % 1000, Math.floor(i / 5)] });
  const v = await load(files);
  const t = day(v, "1040");
  let t0 = performance.now();
  v.locality("world", [510, 320], t);
  const first = performance.now() - t0;
  t0 = performance.now();
  for (let k = 0; k < 20; k++) v.locality("world", [510 + k, 320], t);
  const each = (performance.now() - t0) / 20;
  assert.ok(first < 500, `first ${first.toFixed(1)} ms`);
  assert.ok(each < 25, `each ${each.toFixed(2)} ms`);
  console.log(`locality: first ${first.toFixed(1)} ms (builds the zone index), then ${each.toFixed(2)} ms`);
});
