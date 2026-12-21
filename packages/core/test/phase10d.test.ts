import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { resolveLocality } from "../src/locality.ts";
import { compileWhere, testWhere } from "../src/where.ts";
import { parsePopulationProfile } from "../src/population/profile.ts";
import { applyPlan, eventKind, eventsFor, populationOn, simulatable, simulate } from "../src/population/simulate.ts";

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

test("growth settings and event effects parse, with errors", () => {
  const p = parsePopulationProfile(null);
  assert.deepEqual(p.errors, []);
  assert.equal(p.growth.model, "logistic");
  assert.equal(p.growth.capacityKm, 25);
  assert.deepEqual(p.events.get("plague")!.mortality, { value: 0.12, years: 2 });
  assert.deepEqual(p.events.get("siege")!.imports, { value: 0, years: "duration" });
  const bad = parsePopulationProfile("growth:\n  model: cohort\n  rate: fast\n  colour: 1\nevent-effects:\n  quake: { instant: 2, mortality: soon, sparkle: 1 }\n");
  for (const bit of ["growth.model", "rate should be a number", '"colour"', "instant should be a share", "mortality should be [amount", '"sparkle"']) assert.ok(bad.errors.some((e) => e.includes(bit)), bit);
});

/** A small world: a town with dated values, a plague over its region, a sack at the town. */
async function world(extra: Record<string, string> = {}) {
  return load({
    "_worldbuilder/types/town.yaml": "name: Town\nfields:\n  population: { type: number, temporal: linear }\ncalc:\n  population: { kind: settlement }\n",
    "_worldbuilder/types/event.yaml": "name: Event\n",
    "_worldbuilder/types/plague.yaml": "name: Plague\nextends: event\n",
    "_worldbuilder/types/region.yaml": "name: Region\n",
    "Realm.md": "---\ntype: region\nspace: world\nshape: \"[[realm.geojson]]\"\n---\n",
    "realm.geojson": JSON.stringify({ type: "Feature", properties: { format: 1, space: "world" }, geometry: { type: "Polygon", coordinates: [[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]] } }),
    "Town.md": "---\ntype: town\nspace: world\ncoords: [50, 50]\nfc-date: \"0500\"\npopulation: 3000\npopulation@0500: 500\npopulation@0700: 3000\npopulation@0710: 2000\n---\n",
    "Far.md": "---\ntype: town\nspace: world\ncoords: [400, 400]\npopulation: 4000\n---\n",
    "Sack of Town.md": "---\ntype: event\nat: \"[[Town]]\"\nfc-date: \"0705-06\"\n---\n",
    "Pox.md": "---\ntype: plague\nfc-date: \"0750\"\nfc-end: \"0751-12\"\naffects: \"within [[Realm]]\"\npop-mortality: 0.2\n---\n",
    "Battle nearby.md": "---\ntype: event\nspace: world\ncoords: [53, 54]\nfc-date: \"0702\"\n---\n",
    "Battle far away.md": "---\ntype: event\nspace: world\ncoords: [90, 90]\nfc-date: \"0702\"\n---\n",
    "Harvest.md": "---\ntype: event\nat: \"[[Town]]\"\nfc-date: \"0720\"\npop-kind: harvest\n---\n",
    ...extra,
  });
}

test("event kinds come from pop-kind, then title words, then the type", async () => {
  const v = await world();
  assert.equal(eventKind(v, v.get("Sack of Town.md")!), "sack");
  assert.equal(eventKind(v, v.get("Pox.md")!), "plague");
  assert.equal(eventKind(v, v.get("Battle nearby.md")!), "battle");
  assert.equal(eventKind(v, v.get("Harvest.md")!), "harvest");
});

test("events reach a settlement by at, by distance or by affects, with their effects", async () => {
  const v = await world();
  const t = v.get("Town.md")!;
  const ev = eventsFor(v, t, -Infinity, Infinity);
  const by = (title: string) => ev.find((e) => e.title === title);
  assert.equal(by("Sack of Town")!.via, "at Town");
  assert.equal(by("Sack of Town")!.instant, 0.3);
  assert.match(by("Battle nearby")!.via, /km away/);
  assert.equal(by("Battle far away"), undefined, "56 km is beyond the 10 km radius");
  assert.equal(by("Pox")!.via, "affects: within [[Realm]]");
  // the note's own pop-mortality, for the note's own span
  const pox = by("Pox")!;
  assert.equal(pox.mortality!.value, 0.2);
  assert.equal(pox.mortality!.from, dayOf(v, "0750"));
  assert.ok(pox.mortality!.to > dayOf(v, "0751-11") && pox.mortality!.to <= dayOf(v, "0752"), "the plague's span");
  assert.ok(pox.birth!.from >= pox.mortality!.to - 1, "the rebound comes after");
  assert.equal(eventsFor(v, v.get("Far.md")!, -Infinity, Infinity).length, 0);
});

test("the curve passes through every dated value, whatever the model and fit", async () => {
  await fc.assert(fc.asyncProperty(
    fc.array(fc.integer({ min: 50, max: 30000 }), { minLength: 2, maxLength: 4 }),
    fc.constantFrom("exponential", "logistic", "components"), fc.constantFrom("rate", "migration"),
    async (pops, model, fit) => {
      const keys = pops.map((p, i) => `population@${String(600 + i * 40).padStart(4, "0")}: ${p}`).join("\n");
      const v = await load({ "_worldbuilder/types/town.yaml": "name: Town\ncalc:\n  population: { kind: settlement }\n", "T.md": `---\ntype: town\nspace: world\ncoords: [0, 0]\n${keys}\n---\n` });
      const s = simulate(v, v.get("T.md")!, { model: model as never, fit: fit as never });
      return s.anchors.every((a) => Math.abs(populationOn(s, a.day)! - a.population) <= Math.max(1, a.population * 1e-6));
    }), { numRuns: 40 });
});

test("a fall: candidates without a link, the loss at the event with one", async () => {
  const v = await world();
  const s = simulate(v, v.get("Town.md")!);
  const fall = s.spans[1];
  assert.equal(fall.fitted, "rate");
  assert.deepEqual(fall.candidates.map((e) => e.title), ["Sack of Town", "Battle nearby"]);
  assert.ok(fall.hints.some((h) => /falls 33 % by 0710: Sack of Town/.test(h)), fall.hints.join(" | "));
  const v2 = await world({ "Town.md": "---\ntype: town\nspace: world\ncoords: [50, 50]\npopulation@0500: 500\npopulation@0700: 3000\npopulation@0710: 2000\npopulation-cause@0710: \"[[Sack of Town]]\"\n---\n" });
  const l = simulate(v2, v2.get("Town.md")!);
  const span = l.spans[1];
  assert.equal(span.fitted, "cause");
  assert.equal(span.cause!.event.title, "Sack of Town");
  assert.equal(span.rate, 0.005);
  const at = dayOf(v2, "0705-06");
  assert.ok(populationOn(l, at - 2)! > 2900 && populationOn(l, at + 2)! < 2100, "the drop is at the sack");
  assert.ok(Math.abs(populationOn(l, dayOf(v2, "0710"))! - 2000) < 1);
});

test("a plague dips the population and it recovers", async () => {
  const v = await world();
  const s = simulate(v, v.get("Town.md")!);
  const before = populationOn(s, dayOf(v, "0750"))!, trough = populationOn(s, dayOf(v, "0752"))!, later = populationOn(s, dayOf(v, "0790"))!;
  assert.ok(trough < before * 0.8, `${before} → ${trough}`);
  assert.ok(later > trough * 1.05, `recovers: ${trough} → ${later}`);
});

test("the urban graveyard: a city's deaths outrun its births, and migrants make up the difference", async () => {
  const v = await load({ "_worldbuilder/types/town.yaml": "name: Town\ncalc:\n  population: { kind: settlement }\n", "C.md": "---\ntype: town\nspace: world\ncoords: [0, 0]\npopulation@0600: 20000\npopulation@0650: 21000\n---\n" });
  const s = simulate(v, v.get("C.md")!, { model: "components" });
  const p = s.points[10];
  assert.ok(p.deaths > p.births * 0.9, "deaths nearly match or pass births");
  assert.ok(p.migration > 0, "the countryside sends people");
  const v2 = await load({ "_worldbuilder/types/town.yaml": "name: Town\ncalc:\n  population: { kind: settlement }\n", "C.md": "---\ntype: town\nspace: world\ncoords: [0, 0]\npopulation@0600: 2000\npopulation@0650: 2100\nmigration: 30\n---\n" });
  assert.ok(simulate(v2, v2.get("C.md")!).points.slice(1, 40).every((x) => Math.abs(x.migration - 30) < 1e-9), "a flat migration of 30 a year");
});

test("Apply: keys at an interval or within a tolerance, never over the user's own values", async () => {
  const v = await world();
  const t = v.get("Town.md")!;
  const s = simulate(v, t);
  const every = applyPlan(v, t, s, { mode: "interval", years: 50 });
  assert.deepEqual(every.slice(0, 3).map((k) => k.key), ["population@0550", "population@0600", "population@0650"]);
  const own = every.find((k) => k.key === "population@0700");
  assert.equal(own?.skipped, "your own value");
  assert.equal(applyPlan(v, t, s, { mode: "interval", years: 50, overwrite: true }).find((k) => k.key === "population@0700")?.skipped, undefined);
  const tol = applyPlan(v, t, s, { mode: "tolerance", tolerance: 0.05 }).filter((k) => !k.skipped);
  assert.ok(tol.length > 2 && tol.length < 40, `${tol.length} keys`);
  // the kept keys, joined by straight lines, stay close to the curve
  const kept = [...s.anchors.map((a) => ({ day: a.day, value: a.population })), ...tol.map((k) => ({ day: k.day, value: k.value }))].sort((a, b) => a.day - b.day);
  // (a year's keys can't draw a cliff inside the year: skip the year around an instant loss)
  const cliffs = s.points.filter((x) => x.loss > 0).map((x) => x.day);
  for (const p of s.points.filter((x) => x.day > kept[0].day && x.day < kept.at(-1)!.day && !cliffs.some((c) => Math.abs(c - x.day) < s.year * 1.5))) {
    const i = kept.findIndex((k) => k.day >= p.day);
    const a = kept[i - 1], b = kept[i];
    if (!a || !b || b.day - a.day < 1) continue;
    const lin = a.value + ((b.value - a.value) * (p.day - a.day)) / (b.day - a.day);
    assert.ok(Math.abs(lin - p.P) / p.P < 0.12, `${Math.round(p.P)} vs ${Math.round(lin)}`);
  }
});

test("a 1,000-year run takes under 50 ms", async () => {
  const v = await load({ "_worldbuilder/types/town.yaml": "name: Town\ncalc:\n  population: { kind: settlement }\n", "T.md": "---\ntype: town\nspace: world\ncoords: [0, 0]\npopulation@0100: 200\npopulation@1100: 9000\n---\n" });
  simulate(v, v.get("T.md")!);
  const t0 = performance.now();
  const s = simulate(v, v.get("T.md")!);
  assert.ok(performance.now() - t0 < 50, `${performance.now() - t0} ms`);
  assert.ok(s.points.length > 1000);
});

test("the sample world: Greyford's four values, the fall and its battle, and the Grey Pox over Aldor", async () => {
  const files = sampleFiles();
  const v = await load(files);
  const g = v.get("Places/Greyford.md")!;
  const s = simulate(v, g);
  assert.deepEqual(s.anchors.map((a) => [a.date, a.population]), [["0640", 300], ["0800", 6000], ["1036", 24000], ["1039", 17000]]);
  for (const a of s.anchors) assert.ok(Math.abs(populationOn(s, a.day)! - a.population) < 1, a.date);
  const fall = s.spans[2];
  assert.equal(fall.candidates[0].title, "Burning of Greyford");
  assert.ok(fall.candidates.some((e) => e.title === "Battle of Greyford"));
  // linked: the fall happens at the burning
  files["Places/Greyford.md"] = files["Places/Greyford.md"].replace("population@1039: 17000", "population@1039: 17000\npopulation-cause@1039: \"[[Burning of Greyford]]\"");
  const v2 = await load(files);
  const l = simulate(v2, v2.get("Places/Greyford.md")!);
  assert.equal(l.spans[2].fitted, "cause");
  assert.ok(l.spans[2].cause!.loss > 0.25 && l.spans[2].cause!.loss < 0.33);
  const burn = dayOf(v2, "1038-11-20");
  assert.ok(populationOn(l, burn - 1)! > 23000 && populationOn(l, burn + 1)! < 17500);
  // the Grey Pox: a dip and a recovery in every Aldor settlement
  const aldor = compileWhere("within [[Aldor]]", v);
  assert.ok(aldor.ok);
  const start = dayOf(v, "1041-03"), end = dayOf(v, "1043");
  let checked = 0;
  for (const n of v.notes.values()) {
    if (!simulatable(v, n)) continue;
    const pl = v.time.placeAt(n, start);
    if (!pl || !testWhere(aldor, resolveLocality(v, pl.space, [pl.x, pl.y], start))) continue;
    const sim = simulate(v, n);
    const before = populationOn(sim, start - 1)!, trough = populationOn(sim, end)!, later = populationOn(sim, dayOf(v, "1080"))!;
    assert.ok(sim.events.some((e) => e.title === "The Grey Pox"), n.title);
    assert.ok(trough < before * 0.85, `${n.title}: ${before} → ${trough}`);
    assert.ok(later > trough * 1.03, `${n.title} recovers: ${trough} → ${later}`);
    checked++;
  }
  assert.ok(checked >= 4, `${checked} Aldor settlements`);
  // outside Aldor, no pox
  assert.ok(!simulate(v, v.get("Places/Thessa.md")!).events.some((e) => e.title === "The Grey Pox"));
});
