import { test } from "node:test";
import assert from "node:assert/strict";
import { Calendar, mergeCalendarium, parseCalendarYaml, writeCalendarText } from "../src/calendar.ts";
import { planetDay, planetReturns, planetSpan, shiftForBrightest } from "../src/almanac/planets.ts";
import { monthPage } from "../src/almanac/month.ts";
import { compileWhen, nextWhen, whenChoices, whenHolds, whenSpans } from "../src/almanac/when.ts";
import { resolveLocality, typicalWeather } from "../src/locality.ts";
import { compileWhere, matchNote, rangeOf, testWhere, whereRegion } from "../src/where.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";
import { setProperty } from "../src/frontmatter.ts";
import { Vault } from "../src/vault.ts";

const CAL = `name: C
months:
  - { name: Ice, days: 50 }
  - { name: Sun, days: 50 }
seasons:
  - { name: Winter, from: Ice }
  - { name: Summer, from: Sun }
southern-seasons: opposite
planets:
  - { name: Gaia, returns: 240, shift: 100.5, note: "[[Secret star]]" } # the red one
  - { name: Yomi, returns: 91.3 }
`;
const area = (x0: number, y0: number, x1: number, y1: number) => JSON.stringify({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } });
const MOOR = `---
type: biome
shape: "[[moor.geojson]]"
biome: grassland
terrain: plains
magic: low
seasonal:
  winter: { terrain: ice, biome: tundra, env-snow: deep, magic: high }
seasonal@0011-01-01:
  winter: { terrain: marsh }
weather:
  winter: Snow most days, says [[Secret star|a hermit]]
  summer: Dry
---
`;
const world = async (over: Record<string, string> = {}, equator = "") => {
  const v = new Vault(new MemoryFileService({
    "_worldbuilder/config.yaml": `default-calendar: c\nspaces:\n  world:\n    bounds: [[0, 0], [100, 100]]\n${equator}`,
    "_worldbuilder/calendars/c.yaml": CAL,
    "_worldbuilder/environment.yaml": "attributes:\n  terrain: { type: enum, values: [ plains, ice, marsh ] }\n  biome: { type: enum, values: [ grassland, tundra ] }\n  snow: { type: enum, values: [ deep ] }\n  magic: { type: enum, values: [ low, high ], secret: true }\n",
    "_worldbuilder/types/biome.yaml": "name: Biome\nextends: zone\nfields:\n  biome: { type: enum, provides: true }\n  terrain: { type: enum, provides: true }\n  magic: { type: enum, provides: true }\n",
    "Moor.md": MOOR, "moor.geojson": area(10, 10, 50, 90),
    "Hare.md": '---\ntype: species\nfound-in: "terrain = ice"\n---\n', "Secret star.md": "---\nsecret: true\n---\n", ...over,
  }));
  await v.load();
  return v;
};
const day = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const at = (v: Vault, t: number | null, p: [number, number] = [20, 20]) => resolveLocality(v, "world", p, t);
const val = (v: Vault, a: string, t: number | null, p?: [number, number]) => at(v, t, p).attrs.get(a)?.value;
const when = (v: Vault, s: string) => { const q = compileWhen(s, v); return q.ok ? q : assert.fail(q.error); };

test("a planet is at its brightest and behind the sun once each time it returns", () => {
  const { def, errors } = parseCalendarYaml("c", CAL), cal = new Calendar(def!), gaia = def!.planets![0], yomi = def!.planets![1];
  assert.deepEqual(errors, []);
  assert.deepEqual(planetSpan(cal, gaia, "brightest", 95), { middle: 100, from: 90, to: 110 });
  assert.equal(planetSpan(cal, gaia, "hidden", 100).middle, 220);
  assert.equal(planetSpan(cal, gaia, "brightest", 89, -1).middle, -140);
  assert.deepEqual([89, 90, 110, 111, 220].map((d) => planetDay(cal, gaia, d).state), ["visible", "brightest", "brightest", "visible", "hidden"]);
  // quick planets still get a day each, and long searches agree with day by day
  const quick = { name: "Q", returns: 5 }, days = Array.from({ length: 50 }, (_, d) => planetDay(cal, quick, d).state);
  assert.equal(days.filter((s) => s === "brightest").length, 10);
  assert.equal(days.filter((s) => s === "hidden").length, 10);
  // moving it to a date
  const shift = shiftForBrightest(cal, yomi, 33);
  assert.equal(planetSpan(cal, { ...yomi, shift }, "brightest", 33).middle, 33);
  assert.equal(shiftForBrightest(cal, gaia, 100), 100.5);
});

test("how often a planet returns follows from two distances", () => {
  assert.deepEqual([1.2, 7.69, 28.33].map((d) => Math.floor(planetReturns(653.2, 1.53, d)!)), [1485, 716, 661]);
  assert.equal(planetReturns(365.25, 1, 1), undefined);
  assert.ok(Math.abs(planetReturns(365.25, 1, 1.5237)! - 779.9) < 1);
});

test("planets in the calendar file: kept, edited in place, and wrong ones reported", () => {
  const { def } = parseCalendarYaml("c", CAL);
  assert.equal(writeCalendarText(CAL, def!), CAL);
  const out = writeCalendarText(CAL, { ...def!, planets: [{ ...def!.planets![0], shift: 7 }] });
  assert.match(out, /name: Gaia, returns: 240, shift: 7, note: .* # the red one/);
  assert.doesNotMatch(out, /Yomi/);
  assert.equal(mergeCalendarium(def!, { ...def!, planets: undefined }, "h").planets!.length, 2);
  assert.deepEqual(parseCalendarYaml("c", CAL.replace("returns: 91.3", "returns: 0")).errors, ["each planet needs a name and returns (days)"]);
});

test("conditions on planets", async () => {
  const v = await world(), q = when(v, "planet Gaia = brightest");
  assert.deepEqual(whenSpans(q, 0, 400), [{ from: 90, to: 110 }, { from: 330, to: 350 }]);
  assert.equal(nextWhen(q, 100)!.from, 330);
  assert.equal(nextWhen(q, 330, -1)!.from, 90);
  for (const src of ["planet Gaia = hidden", "planet Yomi in (brightest, hidden)", "planet Gaia = brightest and season = summer"]) {
    const w = when(v, src), slow = new Set<number>();
    for (let d = 0; d < 1500; d++) if (whenHolds(w, d)) slow.add(d);
    const fast = new Set(whenSpans(w, 0, 1499).flatMap((s) => Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i)).filter((d) => d >= 0 && d < 1500));
    assert.deepEqual(fast, slow, src);
  }
  assert.ok(whenHolds(when(v, "planet Gaia = visible"), 100));
  assert.ok(!whenHolds(when(v, "planet Gaia = visible"), 220));
  assert.ok(whenHolds(when(v, "planet Gaia != hidden"), 100));
  const err = (s: string) => { const r = compileWhen(s, v); return r.ok ? "" : r.error; };
  assert.match(err("planet Gaja = hidden"), /no planet "Gaja"; did you mean Gaia/);
  assert.match(err("planet = hidden"), /needs a name/);
  assert.match(err("planet Gaia = briggtest"), /did you mean brightest/);
  assert.deepEqual(whenChoices(v).filter((c) => c.group === "Planets").map((c) => c.src).slice(0, 2), ["planet Gaia = brightest", "planet Gaia = hidden"]);
  assert.deepEqual(monthPage(v, v.calendars.default.fromWorld(100).year, v.calendars.default.fromWorld(100).month).days.filter((d) => d.planets.some((p) => p.planet.name === "Gaia")).map((d) => d.t), [100]);
});

test("a zone's values follow the season, and dated blocks replace the pattern", async () => {
  const v = await world(), winter = day(v, "0003-01-10"), summer = day(v, "0003-02-10");
  assert.deepEqual([winter, summer, null].map((t) => val(v, "terrain", t)), ["ice", "plains", "plains"]);
  assert.equal(val(v, "snow", winter), "deep");
  assert.equal(val(v, "snow", summer), undefined);
  assert.deepEqual(at(v, winter).attrs.get("terrain")!.source, { kind: "zone", note: "Moor.md", key: "terrain", season: "Winter" });
  assert.equal(val(v, "terrain", day(v, "0012-01-10")), "marsh");
  assert.equal(val(v, "biome", day(v, "0012-01-10")), "grassland");
  assert.equal(resolveLocality(v, "world", [20, 20], winter, 0, { allYear: true }).attrs.get("terrain")!.value, "plains");
});

test("where-queries and ranges follow the seasonal values", async () => {
  const v = await world(), winter = day(v, "0003-01-10"), summer = day(v, "0003-02-10"), q = compileWhere("terrain = ice", v);
  assert.ok(q.ok && testWhere(q, at(v, winter)) && !testWhere(q, at(v, summer)));
  assert.deepEqual([winter, summer].map((t) => rangeOf(v, "Hare.md", "world", t).area), [3200, 0]);
  assert.equal(rangeOf(v, "Hare.md", "world", winter).sampled, false);
  // with no date: where it is found at some time of year
  assert.equal(rangeOf(v, "Hare.md", "world", null).area, 3200);
  assert.ok(matchNote(v, "Hare.md", at(v, null)));
  assert.equal(rangeOf(v, "Hare.md", "world", summer, { yearRound: true }).area, 3200);
});

test("south of the equator the zone has the other season", async () => {
  const v = await world({}, "    equator: 50\n    pole-distance: 50\n"), winter = day(v, "0003-01-10"), summer = day(v, "0003-02-10");
  assert.deepEqual([val(v, "terrain", winter, [20, 20]), val(v, "terrain", winter, [20, 80])], ["ice", "plains"]);
  assert.deepEqual([val(v, "terrain", summer, [20, 20]), val(v, "terrain", summer, [20, 80])], ["plains", "ice"]);
  const area = (t: number) => { const r = whereRegion(compileWhere("terrain = ice", v), v, "world", t); return r.polys.flat().length ? r : assert.fail("empty"); };
  const ys = (t: number) => area(t).polys.flat(2).map((p) => p[1]);
  assert.ok(Math.max(...ys(winter)) <= 51 && Math.min(...ys(summer)) >= 49);
});

test("mistakes in the block are named", async () => {
  const bad = MOOR.replace("  winter: { terrain: ice,", "  wintr: { terrain: ise, rain: 3,");
  const v = await world({ "Moor.md": bad }), msgs = v.hints(v.get("Moor.md")!).map((h) => h.message).join("\n");
  assert.match(msgs, /"wintr" isn't a season of C; did you mean Winter\?/);
  assert.match(msgs, /ise isn't a known terrain; did you mean ice\?/);
  assert.match(msgs, /doesn't give rain/);
  assert.deepEqual((await world()).hints((await world()).get("Moor.md")!), []);
  assert.ok(v.historyChecks().some((c) => c.kind === "season" && /wintr/.test(c.text)));
});

test("the usual weather comes from the smallest zone that tells it", async () => {
  const table = "---\ntype: climate-zone\nshape: \"[[wide.geojson]]\"\n---\n## Weather\n\n| Season | Sky | Wind |\n|---|---|---|\n| **Winter** | grey | north |\n| Summer | blue | |\n";
  const v = await world({ "Cold belt.md": table, "_worldbuilder/types/climate-zone.yaml": "name: Climate zone\nextends: zone\nfields:\n  climate: { type: enum, provides: true }\n", "wide.geojson": area(0, 0, 100, 100) }), winter = day(v, "0003-01-10"), summer = day(v, "0003-02-10");
  assert.equal(typicalWeather(v, at(v, summer))!.text, "Dry");
  assert.deepEqual(typicalWeather(v, at(v, winter, [80, 20])), { text: "Sky: grey · Wind: north", note: "Cold belt.md", season: "Winter", secret: false });
  assert.equal(typicalWeather(v, at(v, summer, [80, 20]))!.text, "Sky: blue");
  assert.equal(typicalWeather(v, at(v, null)), undefined);
});

test("players get neither the secret values by season nor links to hidden notes", async () => {
  const v = await world(), files = playerFiles(v, "players" as never).files, moor = files.get("Moor.md")!;
  assert.doesNotMatch(moor, /magic|Secret star/);
  assert.match(moor, /a hermit/);
  assert.match(moor, /terrain: ice/);
  assert.doesNotMatch(files.get("_worldbuilder/calendars/c.yaml")!, /Secret star/);
  const p = await playerVault(v, "players" as never);
  assert.equal(val(p, "terrain", day(v, "0003-01-10")), "ice");
  assert.equal(val(p, "magic", day(v, "0003-01-10")), undefined);
});

test("the block is written readably and leaves the rest of the note alone", () => {
  const out = setProperty("---\ntype: biome\n# mine\nbiome: x\n---\nBody\n", "seasonal", { Winter: { terrain: "ice" } });
  assert.equal(out, "---\ntype: biome\n# mine\nbiome: x\nseasonal:\n  Winter:\n    terrain: ice\n---\nBody\n");
});
