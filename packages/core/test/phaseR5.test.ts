import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { compileQuery } from "../src/query.ts";
import { parseRelations } from "../src/relations/registry.ts";
import { relationProblems } from "../src/relations/checks.ts";
import { parseCanvas, parsePersonCard, planCanvas, type Canvas, type CanvasOptions } from "../src/relations/canvas.ts";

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
const SCHEMAS = Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([t, s]) => [`_worldbuilder/types/${t}.yaml`, s]));
const note = (data: Record<string, unknown>) => `---\n${Object.entries(data).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n`;
const person = (more: Record<string, unknown> = {}) => note({ type: "character", ...more });
const canvasOf = (name: string) => parseCanvas(readFileSync(join(SAMPLE, "WIP", `${name}.canvas`), "utf8")) as Canvas;

// ---------- canvas import ----------

test("person cards: names, sex, dates, crowns, and text that isn't one", () => {
  assert.deepEqual(parsePersonCard("👑Mitya Dorofei ♂️\n(1319-1355)"), { name: "Mitya Dorofei", sex: "male", born: "1319", died: "1355", crown: true });
  assert.deepEqual(parsePersonCard("Vilen Gerasim\n(1346-?)"), { name: "Vilen Gerasim", sex: undefined, born: "1346", died: undefined, crown: false });
  assert.deepEqual(parsePersonCard("Leonti Vikentiv ♂️\n(-)"), { name: "Leonti Vikentiv", sex: "male", born: undefined, died: undefined, crown: false });
  assert.equal(parsePersonCard("[[Anna Nelya]] (1364–?)")?.name, "Anna Nelya");
  for (const t of ["", "https://example.com/x", "# Heading", "Father killed all of the children and the wife to cover up the affair.", "a\nb\nc"]) assert.equal(parsePersonCard(t), undefined, t);
});

test("a canvas that can't be read says so", () => {
  assert.match((parseCanvas("{ nodes: ") as { error: string }).error, /can't be read/);
  assert.match((parseCanvas("[]") as { error: string }).error, /isn't a canvas/);
  assert.deepEqual(parseCanvas(""), { nodes: [], edges: [] });
  // a line to a card that is gone is dropped
  assert.equal((parseCanvas(JSON.stringify({ nodes: [{ id: "a", type: "text" }], edges: [{ id: "e", fromNode: "a", toNode: "gone" }] })) as Canvas).edges.length, 0);
});

const small = (): Canvas => {
  const card = (id: string, text: string, x: number, y: number, color?: string) => ({ id, type: "text", text, x, y, width: 240, height: 60, color });
  const dot = (id: string, x: number, y: number, color = "6") => ({ id, type: "text", text: "", x, y, width: 60, height: 60, color });
  let n = 0;
  const e = (fromNode: string, toNode: string, label?: string) => ({ id: `e${n++}`, fromNode, toNode, label });
  return {
    nodes: [
      { id: "g", type: "group", label: "House Ash - Family Tree", x: -50, y: -50, width: 2000, height: 1000 },
      card("a", "👑Abel Ash ♂ (1000-1050)", 0, 0), card("b", "Bea Oak ♀ (1005-?)", 300, 0), dot("u", 200, 100),
      card("c", "Cal Ash ♂ (1030-?)", 0, 200), card("d", "Dee Ash ♀ (1030-?)", 300, 200), card("x", "", 600, 200),
      dot("v", 400, 300, "2"), card("w", "", 600, 300), card("k", "Kit Ash", 400, 400),
      card("h", "House Oak\n\n**Ideals:**\n- Order\n- Trade\n\n**Notes:**\nOld money.", 3000, 0), card("h2", "House Elm", 3000, 500), card("z", "Loose words. Not linked!", 5000, 0),
    ],
    edges: [e("a", "u"), e("b", "u"), e("u", "d", "2"), e("u", "c", "1"), e("u", "x", "3"), e("d", "v"), e("w", "v"), e("v", "k", "1"), e("h", "h2", "Rivals - Trade, History")],
  };
};

test("import: people, unions, birth order, unnamed people, houses and factions", async () => {
  const v = await load({ ...SCHEMAS });
  const p = planCanvas(v, small(), "Small", { tag: "ash", board: "Ash" });
  assert.ok((await v.apply("Import", p.mutations)).ok);
  const d = (t: string) => v.get(v.resolve(t)!)!.data;
  assert.deepEqual([d("Abel Ash").sex, d("Abel Ash")["fc-date"], d("Abel Ash")["fc-end"], d("Abel Ash").faction], ["male", "1000", "1050", "[[House Ash]]"]);
  assert.equal(d("House Ash").leader, "[[Abel Ash]]", "the only crown leads the house");
  assert.deepEqual([d("Cal Ash")["birth-order"], d("Dee Ash")["birth-order"]], [1, 2], "born the same year: the canvas's order is kept");
  assert.deepEqual(d("House Oak").ideals, ["Order", "Trade"]);
  assert.match(v.get(v.resolve("House Oak")!)!.text, /Old money/);
  const g = v.relationGraph(null), line = (t: string) => g.of(v.resolve(t)!).map((r) => `${r.label} ${r.other.title}`).sort();
  assert.deepEqual(line("Dee Ash"), ["child of Abel Ash", "child of Bea Oak", "lover of Unnamed lover of Dee Ash", "member of House Ash", "parent of Kit Ash", "sibling of Cal Ash", "sibling of Child 3"]);
  assert.ok(line("House Oak").includes("rival of House Elm"));
  assert.deepEqual(g.edges.find((e) => e.kind === "rival")!.reasons, ["trade", "history"]);
  assert.equal(d("Ash").type, "board");
  assert.equal(d("Ash").time, "1050");
  assert.deepEqual(p.skipped.map((s) => s.text), ["Loose words. Not linked!"]);
  // one undo step takes all of it back
  await v.undo();
  assert.equal([...v.notes.keys()].length, 0);
});

test("import: choices override the guesses", async () => {
  const v = await load({ ...SCHEMAS });
  const plan = (o: CanvasOptions) => planCanvas(v, small(), "Small", o);
  assert.ok(!plan({ affair: "none" }).relations.some((r) => r.kind === "lover"));
  assert.ok(plan({ groups: { g: "event" } }).notes.some((n) => n.type === "event" && n.title === "House Ash - Family Tree"));
  assert.ok(!plan({ groups: { g: "skip" } }).notes.some((n) => n.title === "House Ash"));
  assert.ok(plan({ labels: { rivals: "ally" } }).relations.some((r) => r.kind === "ally"));
  const none = plan({ labels: { rivals: "" } });
  assert.ok(!none.relations.some((r) => r.kind === "rival") && none.skipped.some((s) => /rivals/.test(s.text)));
  assert.ok(plan({ cards: { z: "person" } }).notes.some((n) => n.title.startsWith("Loose words")));
  assert.ok(!plan({ cards: { h2: "skip" } }).notes.some((n) => n.title === "House Elm"));
  assert.ok(plan({ folder: "North/../x" }).notes.every((n) => !n.path.includes("../")));
});

test("import: existing notes only gain what they lack, and differences are reported", async () => {
  const v = await load({
    ...SCHEMAS,
    "People/Abel Ash.md": person({ "fc-date": "0999", sex: "male" }), "Cal Ash.md": person({ parents: ["[[Abel Ash]]"], aliases: ["Cal"] }),
    "Dee Ash.md": note({ type: "city" }),
  });
  const p = planCanvas(v, small(), "Small");
  const of = (path: string) => p.mutations.filter((m) => m.path === path).map((m) => (m as { key: string }).key);
  assert.deepEqual(of("People/Abel Ash.md").sort(), ["faction", "fc-end"], "the marriage has an unnamed child, so it is a union note");
  assert.ok(p.warnings.some((w) => /Abel Ash: the canvas says fc-date 1000, the note says 0999/.test(w)));
  assert.deepEqual((p.mutations.find((m) => m.path === "Cal Ash.md" && (m as { key: string }).key === "parents") as { value: unknown }).value, ["[[Abel Ash]]", "[[Bea Oak]]"]);
  assert.ok(p.notes.some((n) => n.title === "Dee Ash (character)" && n.creates), "a city with that name isn't the person");
  // a second import has nothing to add
  assert.ok((await v.apply("Import", p.mutations)).ok);
  assert.deepEqual(planCanvas(v, small(), "Small").mutations, []);
});

const TIES = ["parent", "spouse", "lover", "ally", "rival", "member"];
test("the Erathis canvases import into an empty world as the notes that were made by hand", async () => {
  const sample = await load(sampleFiles());
  const files = sampleFiles();
  const v = await load({ ...SCHEMAS, ...Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith("_worldbuilder/calendars/") || p === "_worldbuilder/config.yaml")) });
  for (const name of ["Preia Noble House Connections", "Preia Noble Houses"]) {
    const p = planCanvas(v, canvasOf(name), name, { folder: "Preia", tag: "preia" });
    assert.ok((await v.apply("Import", p.mutations)).ok);
    if (name === "Preia Noble Houses") {
      assert.deepEqual(p.counts, { people: 96, factions: 0, unions: 32, placeholders: 11, events: 3 });
      assert.ok(p.warnings.some((w) => /6 heads marked 👑/.test(w)), "succession dates aren't invented");
    }
  }
  const ties = (w: Vault) => {
    const g = w.relationGraph(null), title = (id: string) => g.nodes.get(id)!.title.replace("ᴙ", "r");
    const preia = (id: string) => { const n = w.get(id); return !n || n.tags.includes("preia"); };
    return g.edges.filter((e) => TIES.includes(e.kind) && preia(e.from) && preia(e.to)).map((e) => {
      const ends = [title(e.from), title(e.to)];
      if (e.symmetric) ends.sort();
      return `${e.kind} ${ends.join(" – ")} ${e.order ?? ""} ${e.reasons.join(",")}`;
    }).sort();
  };
  const mine = ties(v);
  assert.ok(mine.length > 280);
  assert.deepEqual(mine, ties(sample));
  // what the author marked as the truth behind the story is GM-only
  assert.match(v.get("History/Preia/The Tamerian Tragedy.md")!.text, /> \[!secret\] GM only\n> In reality/);
});

test("the family canvas has nothing to add to the sample world", async () => {
  const v = await load(sampleFiles());
  const p = planCanvas(v, canvasOf("Preia Noble Houses"), "x", { folder: "Preia", tag: "preia" });
  assert.deepEqual(p.mutations, []);
  assert.ok(p.relations.every((r) => r.exists));
});

// ---------- checks ----------

const problems = async (files: Record<string, string>) => relationProblems(await load({ ...SCHEMAS, ...files })).map((p) => `${p.kind}: ${p.note.title} ${p.text}`);

test("checks: birth before a parent, after a parent's death, ages", async () => {
  const kids = (date: string) => ({ "Kid.md": person({ parents: ["[[Pa]]", "[[Ma]]"], "fc-date": date }) });
  const base = { "Pa.md": person({ sex: "male", "fc-date": "1000", "fc-end": "1040" }), "Ma.md": person({ sex: "female", "fc-date": "1000", "fc-end": "1041" }) };
  assert.deepEqual(await problems({ ...base, ...kids("1030") }), []);
  assert.deepEqual(await problems({ ...base, ...kids("1041") }), [], "a father can die the year before");
  assert.equal((await problems({ ...base, ...kids("1042") })).filter((x) => x.startsWith("descent")).length, 2);
  assert.equal((await problems({ ...base, ...kids("0990") })).filter((x) => /before their parent/.test(x)).length, 2);
  assert.equal((await problems({ ...base, ...kids("1008") })).filter((x) => x.startsWith("age")).length, 2);
  assert.deepEqual(await problems({ ...base, ...kids("1012") }), [], "12 at most: could be 12");
  const elf = { "Pa.md": person({ "fc-date": "0500", species: "Elf" }), "Kid.md": person({ parents: ["[[Pa]]"], "fc-date": "1000" }) };
  assert.equal((await problems(elf)).length, 1);
  assert.deepEqual(await problems({ ...elf, "_worldbuilder/relations.yaml": "checks: { species: { elf: { parent-age: [ 60, 700 ] } } }\n" }), []);
});

test("checks: loops, marriages outside a life, wrong ends, houses", async () => {
  assert.deepEqual(await problems({ "A.md": person({ parents: ["[[C]]"] }), "B.md": person({ parents: ["[[A]]"] }), "C.md": person({ parents: ["[[B]]"] }), "D.md": person({ parents: ["[[A]]"] }) }), ["cycle: A is their own ancestor: A ← C ← B ← A"]);
  assert.match((await problems({ "A.md": person({ "fc-end": "0900" }), "B.md": person({ "fc-date": "0950", spouse: ["[[A]]"] }) })).join(), /union: B is married to A, who died in/);
  assert.match((await problems({ "A.md": person({ "fc-date": "0900" }), "B.md": person({ "fc-date": "0950" }), "U.md": note({ type: "union", partners: ["[[A]]", "[[B]]"], "fc-date": "0940" }) })).join(), /before B was born/);
  assert.match((await problems({ "Town.md": note({ type: "city" }), "B.md": person({ parents: ["[[Town]]"] }) })).join(), /ends: B Town parent of B, but Town is a city, not a character/);
  const house = { "H.md": note({ type: "faction" }), "I.md": note({ type: "faction" }), "Pa.md": person({ sex: "male", faction: "[[H]]" }), "Kid.md": person({ parents: ["[[Pa]]"], faction: "[[I]]" }) };
  assert.deepEqual(await problems(house), []);
  assert.match((await problems({ ...house, "_worldbuilder/relations.yaml": "checks: { house: father }\n" })).join(), /house: Kid belongs to I, but their father Pa to H/);
});

test("checks: two dates for one relation, once per pair", async () => {
  const both = (b: string) => ({ "A.md": person({ "spouse@0950": ["[[B]]"] }), "B.md": person({ [`spouse@${b}`]: ["[[A]]"] }) });
  assert.deepEqual(await problems(both("0950")), []);
  assert.equal((await problems(both("0955"))).filter((x) => x.startsWith("dates")).length, 1);
});

test("checks: missing notes and unnamed people who have a note, with fixes that work", async () => {
  const v = await load({ ...SCHEMAS, "People/A.md": person({ parents: ["[[Gone]]", "Old Nan"], spouse: ["Someone"] }), "People/Old Nan.md": person() });
  const list = relationProblems(v);
  assert.deepEqual(list.map((p) => [p.kind, p.fix?.label]), [["missing", "Create Gone"], ["placeholder", "Link to Old Nan"]]);
  for (const p of list) assert.ok((await v.apply("fix", p.fix!.mutations)).ok);
  assert.equal(v.get("People/Gone.md")!.type, "character");
  assert.deepEqual(v.get("People/A.md")!.data.parents, ["[[Gone]]", "[[Old Nan]]"]);
  assert.deepEqual(relationProblems(v), []);
});

test("check limits: read, and reported when wrong", () => {
  const r = parseRelations("checks: { parent-age: [ 16, 60 ], house: mother, posthumous-birth: 2 }\n");
  assert.deepEqual([r.checks.parentAge, r.checks.motherAge, r.checks.house, r.checks.posthumous, r.errors], [[16, 60], [12, 55], "mother", 2, []]);
  assert.equal(parseRelations("checks: { parent-age: 16, house: cat }\n").errors.length, 2);
});

test("sample world: the checks find real contradictions and no false alarms about death or loops", async () => {
  const list = relationProblems(await load(sampleFiles()));
  assert.ok(list.some((p) => p.note.title === "Elmira Dorofei" && /8 at most/.test(p.text)));
  assert.deepEqual([...new Set(list.map((p) => p.kind))], ["age"]);
});

// ---------- birth order with two unions ----------

test("birth order counts within a couple; children of different couples go by date", async () => {
  const v = await load({ ...SCHEMAS, "P.md": person(), "Q.md": person(), "R.md": person(),
    "A.md": person({ parents: ["[[P]]", "[[Q]]"], "fc-date": "0900" }), "B.md": person({ parents: ["[[P]]", "[[R]]"], "fc-date": "0910", "birth-order": 2 }), "C.md": person({ parents: ["[[P]]", "[[R]]"], "fc-date": "0910", "birth-order": 1 }) });
  assert.deepEqual(v.relationGraph(null).edges.filter((e) => e.kind === "parent" && e.from === "P.md").sort((a, b) => a.order! - b.order!).map((e) => e.to), ["A.md", "C.md", "B.md"]);
});

// ---------- queries ----------

const family = () => load({
  ...SCHEMAS,
  "Gran.md": person({ "fc-date": "0900", "fc-end": "0960" }), "Ma.md": person({ parents: ["[[Gran]]"], "fc-date": "0920", spouse: ["[[Pa]]"], faction: "[[Red]]" }), "Pa.md": person({ "fc-date": "0920" }), "Aunt.md": person({ parents: ["[[Gran]]"], "fc-date": "0925" }),
  "Kid.md": person({ parents: ["[[Ma]]", "[[Pa]]"], "fc-date": "0945" }), "Cousin.md": person({ parents: ["[[Aunt]]"], "fc-date": "0950" }), "Stranger.md": person(),
  "Red.md": note({ type: "faction", "allies@0950": ["[[Blue]]"], liege: "[[Green]]" }), "Blue.md": note({ type: "faction" }), "Green.md": note({ type: "faction" }),
});
const ask = (v: Vault, q: string, t: string | null = null) => {
  const c = compileQuery(q, v.queryContext(t === null ? null : dayOf(v, t)));
  return c.ok ? [...v.notes.values()].filter(c.test).map((n) => n.title).sort().join(" ") : `error: ${c.error}`;
};

test("queries: ancestors, descendants, kin, related, paths, and any kind's words", async () => {
  const v = await family();
  assert.equal(ask(v, "ancestor-of [[Kid]]"), "Gran Ma Pa");
  assert.equal(ask(v, "ancestor-of [[Kid]] depth 1"), "Ma Pa");
  assert.equal(ask(v, "descendant-of [[Gran]]"), "Aunt Cousin Kid Ma");
  assert.equal(ask(v, "kin-of [[Kid]]"), "Aunt Cousin Gran Ma Pa");
  assert.equal(ask(v, "kin-of [[Pa]]"), "Kid", "a wife's family isn't blood");
  assert.equal(ask(v, "related-to [[Kid]] via parent, spouse depth 2"), "Gran Ma Pa");
  assert.equal(ask(v, "path [[Cousin]] to [[Pa]]"), "Aunt Cousin Gran Ma Pa".replace("Gran ", ""), "sisters are one step apart");
  assert.equal(ask(v, "path [[Kid]] to [[Stranger]]"), "");
  assert.equal(ask(v, "married-to [[Pa]]"), "Ma");
  assert.equal(ask(v, "parent-of [[Kid]]"), "Ma Pa");
  assert.equal(ask(v, "child-of [[Ma]]"), "Kid");
  assert.equal(ask(v, "vassal-of [[Green]]"), "Red");
  assert.equal(ask(v, "liege-of [[Red]]"), "Green");
  assert.equal(ask(v, "descendant-of [[Gran]] and not child-of [[Gran]]"), "Cousin Kid");
});

test("queries: at the time cursor, with alive", async () => {
  const v = await family();
  assert.equal(ask(v, "allied-with [[Red]]", "0940"), "");
  assert.equal(ask(v, "allied-with [[Red]]", "0955"), "Blue");
  assert.equal(ask(v, "ancestor-of [[Kid]] and alive", "0970"), "Ma Pa");
});

test("queries: errors say what's wrong, and the words still work as text", async () => {
  const v = await family();
  assert.match(ask(v, "ancestor-of"), /needs a note/);
  assert.match(ask(v, "ancestor-of [[Nobody]]"), /no note "Nobody"/);
  assert.match(ask(v, "related-to [[Kid]] via cheese"), /no relation kind "cheese"/);
  assert.match(ask(v, "ancestor-of [[Kid]] depth 0"), /whole number/);
  assert.match(ask(v, "path [[Kid]]"), /needs "to"/);
  assert.equal(ask(v, "path"), "");
});
