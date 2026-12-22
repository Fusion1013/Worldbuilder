import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { parsePopulationProfile } from "../src/population/profile.ts";
import { landNeeded, noteInputs, resolveCoefficients } from "../src/population/model.ts";
import { populationOn, simulate } from "../src/population/simulate.ts";
import { accessOf, tradeFor, tradeNetwork } from "../src/population/trade.ts";
import { regionReport } from "../src/population/region.ts";
import { benchmarkLadder, foodFlow, foodSecurity, pyramid, tornado } from "../src/population/extras.ts";

const SAMPLE = fileURLToPath(new URL("../../../examples/Erathis", import.meta.url));
function sampleFiles(): Record<string, string> {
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
  return files;
}
async function load(files: Record<string, string>) { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; }
const dayOf = (v: Vault, s: string) => (v.calendars.parse(s) as { from: number }).from;

const TYPES = {
  "_worldbuilder/types/town.yaml": "name: Town\nfields:\n  population: { type: number, temporal: linear }\ncalc:\n  population: { kind: settlement }\n",
  "_worldbuilder/types/event.yaml": "name: Event\n",
  "_worldbuilder/types/route.yaml": "name: Route\n",
  "_worldbuilder/types/region.yaml": "name: Region\ncalc:\n  population: { kind: region }\n",
};
const line = (pts: number[][]) => JSON.stringify({ type: "Feature", properties: { format: 1, space: "world" }, geometry: { type: "LineString", coordinates: pts } });
const town = (x: number, y: number, extra = "") => `---\ntype: town\nspace: world\ncoords: [${x}, ${y}]\n${extra}---\n`;

test("trade, species, regions and famine settings parse, with errors", () => {
  const p = parsePopulationProfile(null);
  assert.deepEqual(p.errors, []);
  assert.equal(p.trade.caps.road, 0.05);
  assert.equal(p.trade.costs.river, 5);
  assert.equal(p.species.get("elf")!.growth, 0.15);
  assert.equal(p.regions.marketSpacingKm, 30);
  assert.equal(p.growth.famine, 0.5);
  assert.deepEqual(p.events.get("blockade")!.imports, { value: 0, years: "duration" });
  assert.ok(p.modifiers.get("weather-magic")!.ops.some((o) => o.coeff === "variance" && o.op === "mul"));
  const bad = parsePopulationProfile("trade:\n  caps: { canal: 0.4, road: 2 }\n  costs: { air: 1 }\n  speed: 3\nspecies:\n  elf: { kcal: -1, wings: 2 }\nregions:\n  migration-rate: 4\n");
  for (const bit of ['"canal"', "road should be a share", '"air"', '"speed"', "kcal should be a number", '"wings"', "migration-rate should be a share"]) assert.ok(bad.errors.some((e) => e.includes(bit)), bit);
});

test("exports make the land grow more than the town eats", async () => {
  const v = await load({ ...TYPES, "T.md": town(0, 0, "population: 5000\n") });
  const c = resolveCoefficients(v.population, noteInputs(v, v.get("T.md")!, null));
  const c2 = resolveCoefficients(v.population, noteInputs(v, v.get("T.md")!, null), { values: { exports: 0.3 } });
  assert.ok(landNeeded(c2, 5000).uses.arable.value > landNeeded(c, 5000).uses.arable.value * 1.15);
});

/** A port, two towns up a road from it, and a far town no road reaches. */
async function tradeWorld(extra: Record<string, string> = {}) {
  return load({
    ...TYPES,
    "Port.md": town(0, 0, "population: 10000\ntags: [port]\n"),
    "Mid.md": town(60, 0, "population: 4000\nimports: 0.4\nimport-cap: 0.5\n"),
    "End.md": town(120, 0, "population: 3000\nimports: 0.3\nimport-cap: 0.5\n"),
    "Far.md": town(900, 0, "population: 3000\nimports: 0.2\n"),
    "Road.md": "---\ntype: route\nspace: world\nshape: \"[[road.geojson]]\"\n---\n",
    "road.geojson": line([[0, 0], [60, 0], [120, 0]]),
    ...extra,
  });
}

test("access sets the import cap: a port, a road, open land, and the note's own", async () => {
  const v = await tradeWorld();
  assert.equal(accessOf(v, v.get("Port.md")!, null).access, "port");
  assert.equal(accessOf(v, v.get("Mid.md")!, null).cap, 0.5);
  assert.equal(accessOf(v, v.get("Far.md")!, null).access, "land");
  const net = tradeNetwork(v, 0);
  assert.ok(net.hints.get("Far.md")!.some((h) => /at most 2 %/.test(h)), "a land town can't import 20 %");
});

test("imports are traced from the sea through the port, up the road; a blockade cuts them", async () => {
  const v = await tradeWorld();
  const net = tradeNetwork(v, 0);
  const end = net.flows.find((f) => f.to === "End.md")!;
  assert.ok(end.fromSea);
  assert.deepEqual(end.route, ["Port.md", "Mid.md", "End.md"]);
  assert.deepEqual(end.modes, ["road", "road"]);
  assert.equal(net.delivered.get("End.md"), 1);
  assert.equal(net.delivered.get("Far.md"), 0, "no port within reach");
  assert.deepEqual(tradeFor(v, v.get("Port.md")!, 0).dependents.map((d) => d.title), ["Mid", "End"]);
  // a blockade of the port, then a blockade of the town in the middle (End's grain can't pass it)
  const b = await tradeWorld({ "Blockade.md": "---\ntype: event\nat: \"[[Port]]\"\nfc-date: \"0500\"\nfc-end: \"0501\"\n---\n" });
  const during = tradeNetwork(b, dayOf(b, "0500-06"));
  assert.equal(during.delivered.get("Mid.md"), 0);
  assert.equal(during.delivered.get("End.md"), 0);
  assert.equal(tradeNetwork(b, dayOf(b, "0503")).delivered.get("End.md"), 1, "open again after");
  const m = await tradeWorld({ "Siege of Mid.md": "---\ntype: event\nat: \"[[Mid]]\"\nfc-date: \"0500\"\nfc-end: \"0501\"\n---\n" });
  const s = tradeNetwork(m, dayOf(m, "0500-06"));
  assert.equal(s.delivered.get("End.md"), 0, "nothing passes a besieged town");
  // an exporter nearer than the sea is used first
  const x = await tradeWorld({ "Farm.md": town(100, 0, "population: 2000\nexports: 1\n") });
  const xf = tradeNetwork(x, 0).flows.find((f) => f.to === "End.md")!;
  assert.equal(xf.from, "Farm.md");
  assert.equal(xf.fromSea, false);
});

test("hunger: when K falls below the people, granaries hold for their months and then people die or leave", async () => {
  const mk = (storage: number) => tradeWorld({
    "Mid.md": town(60, 0, `population@0400: 4000\npopulation: 4000\nimports: 0.5\nimport-cap: 0.6\ncapacity-km: 7\nstorage: ${storage}\n`),
    "Blockade.md": "---\ntype: event\nat: \"[[Port]]\"\nfc-date: \"0500\"\nfc-end: \"0501-06\"\n---\n",
  });
  const v = await mk(2), w = await mk(12);
  const s = simulate(v, v.get("Mid.md")!), s12 = simulate(w, w.get("Mid.md")!);
  const before = populationOn(s, dayOf(v, "0499"))!, after = populationOn(s, dayOf(v, "0501-06"))!;
  assert.ok(after < before * 0.85, `${before} → ${after}`);
  assert.ok(populationOn(s12, dayOf(w, "0501-06"))! > after * 1.05, "a year's grain in store softens it");
  assert.ok(s.hints.some((h) => /^Hunger from 500/.test(h) && h.includes("Blockade")), s.hints.join(" | "));
});

test("modifier notes reach every settlement their affects matches, while they last", async () => {
  const v = await load({
    ...TYPES,
    "Near.md": town(10, 0, "population: 2000\n"), "Away.md": town(300, 0, "population: 2000\n"),
    "Circle of Ash.md": "---\ntype: event\nspace: world\ncoords: [0, 0]\nprovides-modifier: druidic-blessing\naffects: \"within 30 of [[Circle of Ash]]\"\nfc-date: \"0600\"\nfc-end: \"0700\"\n---\n",
  });
  const y = (path: string, t: string) => resolveCoefficients(v.population, noteInputs(v, v.get(path)!, dayOf(v, t))).values.get("yield")!;
  assert.equal(y("Near.md", "0650").value, 1.5);
  assert.equal(y("Near.md", "0650").steps[0].source.path, "Circle of Ash.md");
  assert.equal(y("Away.md", "0650").value, 1);
  assert.equal(y("Near.md", "0750").value, 1, "after the circle's end");
});

test("species: appetite moves food energy, and slow-breeding elves fall behind as a share", async () => {
  const v = await load({ ...TYPES, "T.md": town(0, 0, "population@0500: 1000\npopulation@0700: 4000\nspecies: { human: 0.5, elf: 0.25, halfling: 0.25 }\n") });
  const c = resolveCoefficients(v.population, noteInputs(v, v.get("T.md")!, null));
  const kcal = c.values.get("kcal")!;
  assert.ok(Math.abs(kcal.value / kcal.base - (0.5 + 0.25 * 0.9 + 0.25 * 1.25)) < 1e-9);
  const s = simulate(v, v.get("T.md")!);
  assert.deepEqual(s.species.map((x) => x.id), ["human", "elf", "halfling"]);
  const mid = s.points[Math.floor(s.points.length / 3)];
  assert.ok(mid.bySpecies![1] / mid.P < 0.25, "elves are a smaller share later");
  for (const a of s.anchors) assert.ok(Math.abs(populationOn(s, a.day)! - a.population) < 1, a.date);
});

test("Monte Carlo: a band around the curve, the same for the same seed, narrower with weather magic", async () => {
  const v = await load({ ...TYPES, "T.md": town(0, 0, "population@0500: 2000\npopulation@0520: 2600\ncapacity-km: 4\n") });
  const t = v.get("T.md")!;
  const a = simulate(v, t, { runs: 60 }), b = simulate(v, t, { runs: 60 });
  assert.deepEqual(a.band, b.band);
  const at = dayOf(v, "0560");
  const width = (s: typeof a) => { const p = s.band!.find((x) => x.day >= at)!; return p.p90 - p.p10; };
  const calm = simulate(v, t, { runs: 60, over: { modifiers: ["weather-magic"] } });
  assert.ok(width(a) > 0);
  assert.ok(width(calm) < width(a) * 0.7, `${width(calm)} vs ${width(a)}`);
  // the band pinches at a dated value
  const p = a.band!.find((x) => Math.abs(x.day - dayOf(v, "0520")) < a.year / 2)!;
  assert.ok(p.p90 - p.p10 < width(a));
});

test("region: settlements, capacity, rank-size, spacing and gravity migration", async () => {
  const v = await load({
    ...TYPES,
    "Realm.md": "---\ntype: region\nspace: world\nshape: \"[[realm.geojson]]\"\n---\n",
    "realm.geojson": JSON.stringify({ type: "Feature", properties: { format: 1, space: "world" }, geometry: { type: "Polygon", coordinates: [[[0, 0], [400, 0], [400, 400], [0, 400], [0, 0]]] } }),
    "Capital.md": town(100, 100, "population: 40000\n"),
    "Second.md": town(300, 100, "population: 3000\n"),
    "Third.md": town(110, 106, "population: 12000\n"),
    "Hamlet.md": town(300, 300, "population: 200\n"),
    "Outside.md": town(900, 900, "population: 5000\n"),
  });
  const r = regionReport(v, v.get("Realm.md")!, 0);
  assert.deepEqual(r.settlements.map((s) => s.title), ["Capital", "Third", "Second", "Hamlet"]);
  assert.equal(r.areaHa, 160000 * 100);
  assert.ok(r.capacity > 1e6);
  assert.equal(r.settlements[2].flag, "small", "Second at rank 3 should be about 13,000");
  assert.ok(r.primate);
  assert.ok(r.spacing.some((s) => s.kind === "overlap" && [s.a, s.b].sort().join() === "Capital.md,Third.md"));
  assert.ok(r.spacing.some((s) => s.kind === "gap"));
  // people move from the crowded capital toward where there is room
  assert.ok(r.migration.length > 0);
  for (const m of r.migration) assert.ok(r.settlements.find((s) => s.path === m.to)!.attract > r.settlements.find((s) => s.path === m.from)!.attract);
});

test("food security, tornado, food flow, pyramid and benchmarks", async () => {
  const f1 = foodSecurity(1000, 1100, 1100, 0.25, 2), f2 = foodSecurity(1000, 1100, 1100, 0.1, 2), f3 = foodSecurity(1000, 1100, 1100, 0.25, 8);
  assert.ok(f1.worse10 > f2.worse10 && f1.worse10 > f3.worse10 && f1.worse10 > f1.worse30);
  const v = await load({ ...TYPES, "T.md": town(0, 0, "population: 8000\nimports: 0.1\n") });
  const n = v.get("T.md")!;
  const inputs = noteInputs(v, n, null);
  const tor = tornado(v.population, inputs, {}, "land", 8000);
  assert.ok(tor.bars.length > 5);
  for (let i = 1; i < tor.bars.length; i++) assert.ok(tor.bars[i - 1].spread >= tor.bars[i].spread);
  assert.ok(tor.bars.find((b) => b.key === "yield")!.low > tor.bars.find((b) => b.key === "yield")!.high, "lower yields need more land");
  const flow = foodFlow(landNeeded(resolveCoefficients(v.population, inputs), 8000));
  const sum = (pred: (l: { from: string; to: string }) => boolean) => flow.links.filter(pred).reduce((a, l) => a + l.kg, 0);
  assert.ok(Math.abs(sum((l) => l.to === "grain") - sum((l) => l.from === "grain")) < 1, "the grain store balances");
  assert.ok(sum((l) => l.from === "imports") > 0);
  const human = pyramid(v.population.species.get("human")!, 0.005), elf = pyramid(v.population.species.get("elf")!, 0.0005);
  assert.ok(Math.abs(human.bins.reduce((a, b) => a + b.share, 0) - 1) < 1e-9);
  assert.ok(human.bins[0].share > human.bins.at(-1)!.share);
  assert.ok(elf.bins.at(-1)!.to > 600, "elves live long");
  assert.ok(human.fighting > 0.15 && human.fighting < 0.35, String(human.fighting));
  const ladder = benchmarkLadder(v, n, 8000, null);
  for (let i = 1; i < ladder.length; i++) assert.ok(ladder[i - 1].population <= ladder[i].population);
  assert.ok(ladder.some((b) => b.self && b.population === 8000));
});

test("the sample world: Aldor's capacity, the blockade of Port Salen starves Hollin and Tarrow, and the band narrows", async () => {
  const v = await load(sampleFiles());
  const t = v.present()!;
  const aldor = regionReport(v, v.get("Places/Aldor.md")!, t);
  assert.ok(aldor.capacity > aldor.fed, "Aldor's land feeds more than its settlements and their farmers");
  assert.deepEqual(aldor.settlements.map((s) => s.title).slice(0, 3), ["Varn", "Greyford", "Brannock"]);
  assert.ok(aldor.capacityResult);
  // the blockade: Port Salen's dependents
  const before = dayOf(v, "1037-04"), during = dayOf(v, "1038-05");
  assert.deepEqual(tradeFor(v, v.get("Places/Port Salen.md")!, dayOf(v, "1036")).dependents.map((d) => d.title).sort(), ["Hollin", "Tarrow"]);
  assert.equal(tradeNetwork(v, during).delivered.get("Places/Hollin.md"), 0);
  for (const name of ["Hollin", "Tarrow"]) {
    const s = simulate(v, v.get(`Places/${name}.md`)!);
    const p0 = populationOn(s, before)!, p1 = populationOn(s, dayOf(v, "1038-10"))!;
    // Greyford, below, stays within 3 %. (In a 365-day year these two would lose over 12 %; Erathis has 335 days.)
    assert.ok(p1 < p0 * 0.95, `${name}: ${p0} → ${p1}`);
    assert.ok(s.points.some((p) => p.day > before && p.day < during && p.K < p.P), `${name}: K falls below the people`);
  }
  const g = simulate(v, v.get("Places/Greyford.md")!);
  assert.ok(Math.abs(populationOn(g, dayOf(v, "1038-05"))! - populationOn(g, before)!) < populationOn(g, before)! * 0.03, "Greyford doesn't depend on Port Salen");
  // the Monte Carlo band narrows with weather magic
  const h = v.get("Places/Hollin.md")!;
  const w = (s: ReturnType<typeof simulate>) => { const p = s.band!.find((x) => x.day >= dayOf(v, "1060"))!; return p.p90 - p.p10; };
  assert.ok(w(simulate(v, h, { runs: 80, over: { modifiers: ["weather-magic"] } })) < w(simulate(v, h, { runs: 80 })) * 0.7);
});

test("the year comes from the calendar: a longer year needs more food and land, and stretches the granaries less", async () => {
  const months = (n: number, days: number) => Array.from({ length: n }, (_, i) => `  - { name: M${i + 1}, days: ${days} }`).join("\n");
  const world = (n: number, days: number) => load({
    ...TYPES,
    "_worldbuilder/config.yaml": "default-calendar: own\n",
    "_worldbuilder/calendars/own.yaml": `name: Own\nmonths:\n${months(n, days)}\n`,
    "T.md": town(0, 0, "population: 5000\n"),
  });
  const short = await world(12, 30), long = await world(16, 45);   // 360 and 720 days
  assert.deepEqual([short.population.year, long.population.year], [{ days: 360, months: 12 }, { days: 720, months: 16 }]);
  const coeffs = (v: Vault) => resolveCoefficients(v.population, noteInputs(v, v.get("T.md")!, null));
  const land = (v: Vault) => landNeeded(coeffs(v), 5000, "farming").uses.arable.value;
  assert.ok(Math.abs(land(long) / land(short) - 2) < 1e-9, "twice the days, twice the land");
  const need = JSON.stringify(landNeeded(coeffs(long), 5000));
  assert.ok(need.includes("720 days a year"), "the explanation says which year it used");
  // two months of grain are a smaller part of a 16-month year
  assert.ok(foodSecurity(1000, 1000, 1000, 0.25, 2, 16).worse10 > foodSecurity(1000, 1000, 1000, 0.25, 2, 12).worse10);

  // changing the calendar changes the figures without touching population.yaml
  const path = "_worldbuilder/calendars/own.yaml";
  await long.apply("Shorter year", [{ kind: "setText", path, text: short.fileText(path)!, baseText: long.fileText(path) }]);
  assert.deepEqual(long.population.year, { days: 360, months: 12 });
  assert.ok(Math.abs(land(long) - land(short)) < 1e-9);
});
