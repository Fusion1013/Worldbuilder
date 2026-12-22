import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { parseModOp, parsePopulationProfile, STARTER_POPULATION } from "../src/population/profile.ts";
import { capacityOf, landNeeded, noteInputs, populationFor, populationKind, populationNotes, resolveCoefficients, type Explained } from "../src/population/model.ts";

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
async function small(files: Record<string, string>): Promise<Vault> {
  const v = new Vault(new MemoryFileService(files));
  await v.load();
  return v;
}

const starter = parsePopulationProfile(null);
const near = (a: number, b: number, tol = 0.01) => assert.ok(Math.abs(a - b) <= Math.abs(b) * tol, `${a} is not within ${tol * 100} % of ${b}`);

test("the starter profile reads cleanly and matches the file the sample world ships", () => {
  assert.deepEqual(starter.errors, []);
  assert.equal(starter.starter, true);
  assert.ok(starter.crops.has("wheat") && starter.techs.has("high-medieval") && starter.modifiers.has("druidic-blessing"));
  const shipped = readFileSync(join(SAMPLE, "_worldbuilder/calc/population.yaml"), "utf8");
  assert.equal(shipped, STARTER_POPULATION);
});

test("modifier changes parse in every written form", () => {
  assert.deepEqual(parseModOp("yield", "×1.5"), { coeff: "yield", op: "mul", value: 1.5, text: "×1.5" });
  assert.equal((parseModOp("yield", "x2") as any).op, "mul");
  assert.equal((parseModOp("losses", "-0.05") as any).value, -0.05);
  assert.equal((parseModOp("losses", "max 0.02") as any).op, "min");   // at most 0.02
  assert.equal((parseModOp("farm-area", "=8") as any).op, "set");
  assert.equal((parseModOp("farm-area", 8) as any).op, "add");   // YAML reads +8 as 8
  assert.equal(typeof parseModOp("yield", "lots"), "string");
});

test("profile errors are reported, not thrown", () => {
  const p = parsePopulationProfile("defaults:\n  diet: nope\n  farm-area: big\ncrops:\n  wheat: { losses: 2 }\nmodifiers:\n  odd: { yield: lots }\n");
  assert.ok(p.errors.some((e) => e.includes('"nope"')));
  assert.ok(p.errors.some((e) => e.includes("farm-area should be a number")));
  assert.ok(p.errors.some((e) => e.includes("losses should be a share")));
  assert.ok(p.errors.some((e) => e.includes("modifiers.odd")));
  assert.equal(parsePopulationProfile(": : :").errors.length, 1);
});

test("Appendix A: Greyford's 17,000 with the High medieval preset", () => {
  const c = resolveCoefficients(starter, undefined);
  const r = landNeeded(c, 17000);
  assert.equal(r.mode, "with-farmers");
  near(r.needKg.value, 240);
  near(r.netKgPerHa.value, 294);
  near(r.surplusKg!.value, 564, 0.02);
  near(r.rural.value, 36200, 0.01);
  near(r.uses.arable.value / 100, 434, 0.01);
  near(r.uses.pasture.value / 100, 217, 0.01);
  near(r.uses.woodland.value / 100, 213, 0.01);
  near(r.uses.core.value + r.uses.gardens.value, 450, 0.01);
  near(r.urbanShare!.value, 0.32, 0.02);
  near(r.rings.find((x) => x.use === "arable")!.outerKm, 11.8, 0.01);
  near(r.rings.at(-1)!.outerKm, 16.6, 0.01);
  assert.ok(r.hints.some((h) => h.includes("above the 20 %")));
  assert.ok(r.hints.some((h) => h.includes("villages of its own")));
});

test("Appendix A: a druidic blessing cuts the arable land by two thirds", () => {
  const c = resolveCoefficients(starter, undefined, { modifiers: ["druidic-blessing"] });
  const r = landNeeded(c, 17000);
  near(r.netKgPerHa.value, 489, 0.01);
  near(r.uses.arable.value / 100, 141, 0.01);
  near(r.rings.at(-1)!.outerKm, 10.3, 0.01);
  near(r.urbanShare!.value, 0.59, 0.02);
  const y = c.values.get("yield")!;
  assert.equal(y.value, 1.5);
  assert.equal(y.steps[0].source.label, "Druidic blessing");
});

test("modes: town only, with farmers, and everyone farming", () => {
  const c = resolveCoefficients(starter, undefined);
  const town = landNeeded(c, 17000, "town");
  near(town.uses.arable.value / 100, 139, 0.01);
  assert.ok(town.hints.some((h) => h.startsWith("Town-only")));
  const village = landNeeded(c, 400);
  assert.equal(village.mode, "farming");
  assert.ok(village.labor);
  near(village.uses.arable.value, 400 * 671600 / (490 * 0.9 * 0.6667 * 3300 * 0.85), 0.001);
  // size names a village even when the population is large
  const big = resolveCoefficients(starter, { values: {}, choices: {}, modifiers: [], size: "village" });
  assert.equal(landNeeded(big, 3000).mode, "farming");
});

test("farms that can't feed anyone but themselves are reported, not divided by", () => {
  const c = resolveCoefficients(starter, undefined, { values: { "farm-area": 2 } });
  const r = landNeeded(c, 5000);
  assert.equal(r.feasible, false);
  assert.ok(r.hints.some((h) => h.includes("can't feed anyone but themselves")));
  assert.ok(Number.isNaN(r.uses.arable.value));
  const none = resolveCoefficients(starter, undefined, { values: { yield: 0.1 } });
  assert.equal(landNeeded(none, 100).feasible, false);
});

test("coefficients resolve in order: built-in, profile, tech, note, what-if; names look up at their own level", () => {
  const p = parsePopulationProfile(STARTER_POPULATION.replace("farm-area: 6              #", "farm-area: 7              #"));
  // the tech tier (rank above the profile) still sets farm-area 6
  let c = resolveCoefficients(p, undefined);
  assert.equal(c.values.get("farm-area")!.value, 6);
  assert.equal(c.values.get("farm-area")!.source.kind, "tech");
  const note = { path: "Places/X.md", values: { "farm-area": 9, kcal: 2500 }, choices: { diet: "coastal", tech: "renaissance", crop: "rye" }, modifiers: [] };
  c = resolveCoefficients(p, note);
  assert.equal(c.values.get("farm-area")!.value, 9);
  assert.equal(c.values.get("farm-area")!.source.kind, "note");
  // the note's own kcal beats its diet's at the same level; the diet still gives the grain share
  assert.equal(c.values.get("kcal")!.value, 2500);
  assert.equal(c.values.get("grain-share")!.value, 0.6);
  assert.equal(c.tech!.id, "renaissance");
  assert.equal(c.values.get("yield")!.value, 1.3);
  assert.equal(c.crops[0].id, "rye");
  assert.equal(c.crops[0].gross.value, 600);
  c = resolveCoefficients(p, note, { values: { "farm-area": 11 }, crops: { wheat: 0.5, barley: 0.5 } });
  assert.equal(c.values.get("farm-area")!.source.kind, "what-if");
  assert.deepEqual(c.crops.map((x) => [x.id, x.share]), [["wheat", 0.5], ["barley", 0.5]]);
});

test("unknown names and odd shares become hints", () => {
  const c = resolveCoefficients(starter, { values: {}, choices: { diet: "elvish", crops: { wheat: 1, moonbean: 1 }, hinterland: "sideways" }, modifiers: ["glamour"] });
  for (const bit of ['diet "elvish"', 'crop "moonbean"', 'modifier "glamour"', "add up to 2", 'hinterland "sideways"']) assert.ok(c.hints.some((h) => h.includes(bit)), bit);
});

test("modifiers combine in order: add, multiply, caps, set", () => {
  const p = parsePopulationProfile(STARTER_POPULATION.replace("\n# The hinterland on the map", "  a: { yield: ×2 }\n  b: { yield: +0.5 }\n  c: { yield: max 2.5 }\n\n# The hinterland on the map"));
  const c = resolveCoefficients(p, { values: {}, choices: {}, modifiers: ["a", "b", "c"], yieldMod: 1.1 });
  const y = c.values.get("yield")!;
  // (1 + 0.5) × 2 × 1.1 = 3.3, capped at 2.5
  assert.equal(y.value, 2.5);
  assert.deepEqual(y.steps.map((s) => s.text), ["+0.5", "×2", "×1.1", "max 2.5"]);
  const secret = resolveCoefficients(starter, { values: {}, choices: {}, modifiers: ["cursed-soil"] });
  assert.equal(secret.values.get("yield")!.steps[0].source.secret, true);
});

test("land → population returns the population whose land is that area", () => {
  const c = resolveCoefficients(starter, undefined);
  const r = landNeeded(c, 17000);
  const back = capacityOf(c, r.total.value);
  near(back.population, 17000, 1e-9);
  // a small area gives a farming village
  const v = capacityOf(c, 100);
  assert.equal(v.result.mode, "farming");
  near(v.result.total.value, 100, 1e-9);
});

const props = { numRuns: 60 };
test("property: more yield never needs more land; more people never need less", () => {
  fc.assert(fc.property(fc.double({ min: 0.6, max: 4, noNaN: true }), fc.double({ min: 0.6, max: 4, noNaN: true }), fc.integer({ min: 1500, max: 200000 }), (a, b, pop) => {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const l1 = landNeeded(resolveCoefficients(starter, undefined, { values: { yield: lo } }), pop, "with-farmers");
    const l2 = landNeeded(resolveCoefficients(starter, undefined, { values: { yield: hi } }), pop, "with-farmers");
    if (!l1.feasible) return true;
    return l2.feasible && l2.total.value <= l1.total.value + 1e-6;
  }), props);
  fc.assert(fc.property(fc.integer({ min: 0, max: 500000 }), fc.integer({ min: 0, max: 500000 }), (a, b) => {
    const c = resolveCoefficients(starter, undefined);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    return landNeeded(c, lo, "with-farmers").total.value <= landNeeded(c, hi, "with-farmers").total.value + 1e-6;
  }), props);
});

test("property: land → population → land is the same area", () => {
  fc.assert(fc.property(fc.double({ min: 1, max: 1e6, noNaN: true }), fc.double({ min: 0.8, max: 3, noNaN: true }), (ha, y) => {
    const c = resolveCoefficients(starter, undefined, { values: { yield: y } });
    const { result } = capacityOf(c, ha);
    return Math.abs(result.total.value - ha) <= ha * 1e-9;
  }), props);
});

/** Every number shown has an explanation: a formula, or a source. */
function explained(e: Explained, seen = 0): number {
  assert.ok(e.formula || e.source || e.label === "Population", `${e.label} has neither a formula nor a source`);
  return (e.inputs ?? []).reduce((a, x) => a + explained(x, seen), 1);
}
test("every result node explains itself", () => {
  const r = landNeeded(resolveCoefficients(starter, undefined, { modifiers: ["druidic-blessing"] }), 17000);
  let nodes = 0;
  for (const e of [r.total, r.rural, r.urbanShare!, r.surplusKg!, r.fallow, r.needKg]) nodes += explained(e);
  assert.ok(nodes > 30);
});

test("the sample world: Greyford reads its inputs from its note at the time cursor", async () => {
  const v = await sample();
  assert.equal(v.population.starter, false);
  assert.deepEqual(v.population.errors, []);
  const g = v.get("Places/Greyford.md")!;
  assert.equal(populationKind(v, g), "settlement");
  assert.equal(populationKind(v, v.get("Places/Ostry.md")!), "settlement");   // a village, through extends
  assert.ok(populationNotes(v).some((n) => n.path === "Places/Greyford.md"));
  const r = populationFor(v, g, null);
  assert.equal(r.population, 17000);
  // Erathis has 11 months of 30 days and a 5-day festival: a 335-day year, so less grain than Appendix A's 365 days
  assert.deepEqual(v.population.year, { days: 335.24, months: 11 });
  near(r.needKg.value, 240 * 335.24 / 365);
  near(r.uses.arable.value / 100, 337.5, 0.01);
  const day1036 = v.calendars.parse("1036")!;
  const at1036 = populationFor(v, g, "error" in day1036 ? null : day1036.from);
  near(at1036.population, 24000, 0.001);
});

test("a note's modifiers and dated overrides change the figures", async () => {
  const v = await small({
    "Places/Hold.md": "---\ntype: town\npopulation: 5000\nmodifiers: [druidic-blessing]\nfarm-area: 8\nfarm-area@0900: 10\ncrop: rye\n---\n",
  });
  const n = v.get("Places/Hold.md")!;
  const inputs = noteInputs(v, n, null);
  assert.deepEqual(inputs.modifiers, ["druidic-blessing"]);
  const c = resolveCoefficients(v.population, inputs);
  assert.equal(c.values.get("yield")!.value, 1.5);
  assert.equal(c.crops[0].id, "rye");
  assert.equal(c.values.get("farm-area")!.source.key, "farm-area");
  const d = v.calendars.parse("0950")!;
  const later = resolveCoefficients(v.population, noteInputs(v, n, "error" in d ? null : d.from));
  assert.equal(later.values.get("farm-area")!.value, 10);
});
