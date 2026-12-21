import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { parsePopulationProfile, STARTER_POPULATION } from "../src/population/profile.ts";
import { countServices, editServiceTable, serviceChance, servicesFor, servicesMarkdown } from "../src/population/services.ts";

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
const starter = parsePopulationProfile(null);
const yes = () => true;
const count = (rows: ReturnType<typeof countServices>, id: string) => rows.find((r) => r.id === id)!;

test("the service table parses, with errors for bad rows", () => {
  assert.deepEqual(starter.errors, []);
  const t = starter.services.table;
  assert.ok(t.size >= 40);
  assert.deepEqual({ per: t.get("blacksmith")!.per, served: t.get("blacksmith")!.served, min: t.get("blacksmith")!.min }, { per: 1500, served: "catchment", min: 300 });
  assert.equal(t.get("guard")!.unit, "people");
  assert.equal(t.get("noble-house")!.unit, "households");
  assert.equal(t.get("magic-shop")!.requires, "magic >= 3");
  assert.equal(starter.modifiers.get("pious")!.services[0].coeff, "religion");
  const bad = parsePopulationProfile("services:\n  a: { category: trade }\n  b: { sv: 10, served: region }\n  c: { sv: 10, colour: red }\n  d: { sv: 10, modifiers: [nope] }\n");
  for (const bit of ["services.a: needs sv", "region comes with settlement systems", '"colour"', 'modifier "nope"']) assert.ok(bad.errors.some((e) => e.includes(bit)), bit);
});

test("counts: support values, thresholds, scaling and requires", () => {
  const rows = countServices({ profile: starter, seed: "X", population: 17000, rural: 0, requires: (q) => q !== "magic >= 3", modifiers: [] });
  assert.ok(Math.abs(count(rows, "shoemaker").expected - 17000 / 150) < 1e-9);
  assert.ok(Math.abs(count(rows, "jeweler").expected - (17000 / 400) ** 0.9) < 1e-9);
  assert.equal(count(rows, "university").status, "below-min");
  assert.equal(count(rows, "university").count, 0);
  assert.equal(count(rows, "magic-shop").status, "requires");
  assert.equal(count(rows, "magic-shop").count, 0);
  assert.match(count(rows, "magic-shop").why.formula!, /needs magic >= 3/);
  // catchment services count the farm families, local ones don't
  const withFarmers = countServices({ profile: starter, seed: "X", population: 17000, rural: 36000, requires: yes, modifiers: [] });
  assert.ok(Math.abs(count(withFarmers, "blacksmith").servedPop - 53000) < 1e-9);
  assert.equal(count(withFarmers, "shoemaker").servedPop, 17000);
});

test("rounding is stable per settlement, and the fraction is the chance of one more", () => {
  const a = countServices({ profile: starter, seed: "Places/Greyford.md", population: 17000, rural: 0, requires: yes, modifiers: [] });
  const b = countServices({ profile: starter, seed: "Places/Greyford.md", population: 17000, rural: 0, requires: yes, modifiers: [] });
  assert.deepEqual(a.map((r) => r.count), b.map((r) => r.count));
  for (const r of a) assert.ok(r.count === Math.floor(r.expected + 1e-9) || r.count === Math.floor(r.expected + 1e-9) + 1, r.id);
  fc.assert(fc.property(fc.string(), fc.string(), (s, id) => { const u = serviceChance(s, id); return u >= 0 && u < 1 && u === serviceChance(s, id); }));
  // across many villages, a 0.4 chance comes up about 40 % of the time
  let hits = 0;
  for (let i = 0; i < 2000; i++) hits += count(countServices({ profile: starter, seed: `v${i}`, population: 600, rural: 0, requires: yes, modifiers: [] }), "blacksmith").count;
  assert.ok(hits > 700 && hits < 900, `${hits} of 2000`);
  // more people never means fewer
  fc.assert(fc.property(fc.integer({ min: 0, max: 50000 }), fc.integer({ min: 0, max: 5000 }), (p, d) => {
    const lo = countServices({ profile: starter, seed: "s", population: p, rural: 0, requires: yes, modifiers: [] });
    const hi = countServices({ profile: starter, seed: "s", population: p + d, rural: 0, requires: yes, modifiers: [] });
    return lo.every((r, i) => hi[i].count >= r.count);
  }), { numRuns: 60 });
});

test("service modifiers change a service or a whole category, and can ban one", () => {
  const mods = (id: string) => [{ id, source: { kind: "note" as const, label: "the note's modifiers" } }];
  const base = countServices({ profile: starter, seed: "X", population: 10000, rural: 0, requires: yes, modifiers: [] });
  const pious = countServices({ profile: starter, seed: "X", population: 10000, rural: 0, requires: yes, modifiers: mods("pious") });
  for (const id of ["shrine", "temple", "clergy"]) assert.ok(Math.abs(count(pious, id).expected - count(base, id).expected * 1.5) < 1e-9, id);
  assert.equal(count(pious, "baker").expected, count(base, "baker").expected);
  const banned = countServices({ profile: starter, seed: "X", population: 10000, rural: 0, requires: yes, modifiers: mods("mage-ban") });
  assert.equal(count(banned, "alchemist").count, 0);
  assert.equal(count(banned, "alchemist").status, "banned");
  assert.ok(count(pious, "temple").why.inputs!.some((i) => i.label === "Pious"));
});

test("a culture note's modifiers apply to the settlements that name it", async () => {
  const v = new Vault(new MemoryFileService({
    "Pious folk.md": "---\ntype: lore\nmodifiers: [pious]\n---\n",
    "Town.md": "---\ntype: town\npopulation: 6000\nculture: \"[[Pious folk]]\"\n---\n",
    "Other.md": "---\ntype: town\npopulation: 6000\n---\n",
  }));
  await v.load();
  const a = servicesFor(v, v.get("Town.md")!, null), b = servicesFor(v, v.get("Other.md")!, null);
  const clergy = (s: typeof a) => s.rows.find((r) => r.id === "clergy")!.expected;
  assert.ok(Math.abs(clergy(a) - clergy(b) * 1.5) < 1e-9);
  assert.ok(a.rows.find((r) => r.id === "clergy")!.why.inputs!.some((i) => i.source?.path === "Pious folk.md"));
  assert.ok(a.hints.some((h) => h.includes("no place")));
});

test("the sample world: Greyford's services, magic shops only with magic, and Millbrook's smith", async () => {
  const v = await sample();
  const t = v.present();
  const g = servicesFor(v, v.get("Places/Greyford.md")!, t);
  const again = servicesFor(v, v.get("Places/Greyford.md")!, t);
  assert.deepEqual(g.rows.map((r) => r.count), again.rows.map((r) => r.count));
  const v2 = await sample();
  assert.deepEqual(servicesFor(v2, v2.get("Places/Greyford.md")!, t).rows.map((r) => r.count), g.rows.map((r) => r.count), "same answer in a fresh load");
  assert.equal(g.population, 17000);
  assert.ok(g.rows.find((r) => r.id === "blacksmith")!.count >= 30);
  // the who-lives-here breakdown adds up
  assert.equal(g.who.reduce((a, w) => a + w.people, 0), 17000);
  // magic shops: only where magic >= 3 (Coral Reach lies in the Ember Ley)
  for (const n of [...v.notes.values()]) {
    const s = n.data.population !== undefined && v.time.placeAt(n, t) ? servicesFor(v, n, t) : null;
    const shop = s?.rows.find((r) => r.id === "magic-shop");
    if (!shop || shop.count === 0) continue;
    assert.equal(n.path, "Places/Coral Reach.md", `${n.path} has a magic shop`);
  }
  assert.ok(servicesFor(v, v.get("Places/Coral Reach.md")!, t).rows.find((r) => r.id === "magic-shop")!.count > 0);
  assert.equal(g.rows.find((r) => r.id === "magic-shop")!.status, "requires");
  // Millbrook has no smith, and goes to Greyford for one; Greyford counts its people
  const m = servicesFor(v, v.get("Places/Millbrook.md")!, t);
  const smith = m.rows.find((r) => r.id === "blacksmith")!;
  assert.equal(smith.count, 0);
  assert.equal(smith.servedFrom?.path, "Places/Greyford.md");
  assert.ok(smith.servedFrom!.km > 15 && smith.servedFrom!.km < 30);
  assert.ok(g.rows.find((r) => r.id === "blacksmith")!.visitors.some((x) => x.path === "Places/Millbrook.md"));
  assert.match(servicesMarkdown("Millbrook", m), /\| Blacksmith \| 0 \| from \[\[Greyford\]\] \|/);
  const t0 = performance.now();
  servicesFor(v, v.get("Places/Greyford.md")!, t, { modifiers: ["pious"] });
  assert.ok(performance.now() - t0 < 5, "a what-if under 5 ms");
});

test("the table editor keeps comments and order, renames and deletes", () => {
  const def = { ...starter.services.table.get("blacksmith")!, per: 1200 };
  const out = editServiceTable(null, [
    { id: "blacksmith", def },
    { id: "griffon-stable", def: { ...def, id: "griffon-stable", label: "Griffon stable", per: 9000, category: "travel", served: "local", min: undefined, requires: "mountains" } },
    { id: "tailor", def: null },
    { id: "cooper", def: { ...starter.services.table.get("cooper")!, id: "barrel-maker" }, rename: "barrel-maker" },
  ]);
  assert.ok(out.includes("# Services (POPULATION.md §8)"), "comments kept");
  const p = parsePopulationProfile(out);
  assert.deepEqual(p.errors, []);
  assert.equal(p.services.table.get("blacksmith")!.per, 1200);
  assert.equal(p.services.table.get("griffon-stable")!.requires, "mountains");
  assert.ok(!p.services.table.has("tailor"));
  const ids = [...p.services.table.keys()];
  assert.equal(ids.indexOf("barrel-maker"), [...starter.services.table.keys()].indexOf("cooper") - 1, "renamed in place");
  // only the edited lines change: every other line stays byte for byte, alignment included
  const before = STARTER_POPULATION.split("\n"), after = out.split("\n");
  const changed = after.filter((l) => !before.includes(l));
  assert.deepEqual(changed.map((l) => l.trim().split(":")[0]).sort(), ["barrel-maker", "blacksmith", "griffon-stable"]);
  assert.deepEqual(before.filter((l) => !after.includes(l)).map((l) => l.trim().split(":")[0]).sort(), ["blacksmith", "cooper", "tailor"]);
  assert.match(out, /^ {2}blacksmith: {5}\{ sv: 1200, category: trade, served: catchment, min: 300 \}$/m);
  assert.match(out, /^ {2}griffon-stable: \{ sv: 9000, category: travel, requires: mountains \}$/m);
  assert.equal(editServiceTable(STARTER_POPULATION, []), STARTER_POPULATION);
  // CRLF files keep their line ends
  assert.ok(!editServiceTable(STARTER_POPULATION.replace(/\n/g, "\r\n"), [{ id: "blacksmith", def }]).replace(/\r\n/g, "").includes("\n"));
  // a table in block style is rewritten through the YAML document instead
  const block = parsePopulationProfile(editServiceTable("services:\n  smith:\n    sv: 1000\n    category: trade\n", [{ id: "smith", def: { ...def, id: "smith", per: 900 } }]));
  assert.equal(block.services.table.get("smith")!.per, 900);
});
