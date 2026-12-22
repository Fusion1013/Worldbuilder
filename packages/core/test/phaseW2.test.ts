// The world workbench, phase W2: expected fields (WORKBENCH.md §4.1, §5.3).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  expectedFields, expectedFieldsMutations, expectedOf, expectedWordsMutations, fieldsByType, fieldUse, fillKey, MemoryFileService, notesMissing, notNeededMutations,
  parseSchema, playerFiles, STARTER_SCHEMAS, Vault, writeSchemaText, type Mutation,
} from "../src/index.ts";

async function load(files: Record<string, string>): Promise<Vault> {
  const v = new Vault(new MemoryFileService(files));
  await v.load();
  return v;
}
async function apply(v: Vault, ms: Mutation[]) { assert.ok(ms.length); const r = await v.apply("test", ms); assert.ok(r.ok, r.ok ? "" : r.error); }
const T = (name: string) => `_worldbuilder/types/${name}.yaml`;
const keys = (xs: { key: string }[]) => xs.map((x) => x.key);

test("parsing: a list, alternatives, one name, repeats, questions, and mistakes", () => {
  const p = (y: string) => parseSchema("x", y);
  assert.deepEqual(p("expected: { fields: [ ruler, leader | leaders, ruler ] }").expected, { fields: [["ruler"], ["leader", "leaders"]] });
  assert.deepEqual(p("expected:\n  fields: capital\n  words: 9\n  ask: { capital: \"Where?\", x: 3 }").expected, { fields: [["capital"]], words: 9, ask: { capital: "Where?" } });
  assert.deepEqual(p("expected: { fields: [] }").expected, { fields: [] });
  assert.equal(p("expected: { fields: [ { a: 1 } ], ask: no }").errors.length, 2);
  for (const [t, y] of Object.entries(STARTER_SCHEMAS)) {
    const s = parseSchema(t, y);
    assert.deepEqual(s.errors, [], t);
  }
});

test("inheritance: each setting from the nearest type that has it, and a list replaces its parent's", async () => {
  const v = await load({
    [T("person")]: "name: Person\nexpected: { fields: [ home ], words: 50, ask: { home: \"Where?\" } }\n",
    [T("god")]: "extends: person\nexpected: { fields: [ plane ] }\n",
    [T("saint")]: "extends: person\n",
    [T("beast")]: "extends: person\nexpected: { fields: [] }\n",
  });
  assert.deepEqual(["person", "god", "saint", "beast"].map((t) => keys(expectedFields(v, t))), [["home"], ["plane"], ["home"], []]);
  assert.deepEqual(v.schemas.resolve("god")!.expected, { fields: [["plane"]], words: 50, ask: { home: "Where?" } });
});

test("filled: any date and any alternative count; placeholders and empty values don't", async () => {
  const v = await load({
    [T("nation")]: "expected: { fields: [ ruler, leader | leaders, fc-date, image, languages, open ] }\n",
    "A.md": "---\ntype: nation\nruler: \"\"\nruler@1185: \"[[Ann]]\"\nleaders: [ \"[[Bo]]\" ]\nfc-date: \"1000\"\nimage: \"[[Assets/placeholder.png]]\"\nlanguages: [ \"\", TBD ]\nopen: false\n---\n",
    "B.md": "---\ntype: nation\nruler: \"?\"\nleader:\nlanguages: []\nnot-needed: [ Leaders, ruler ]\n---\n",
    "C.md": "---\ntype: nation\nnot-needed: all\n---\n",
  });
  const e = (p: string) => { const x = expectedOf(v, v.get(p)!); return [keys(x.filled), keys(x.missing), keys(x.notNeeded)]; };
  assert.deepEqual(e("A.md"), [["ruler", "leader | leaders", "fc-date", "open"], ["image", "languages"], []]);
  assert.deepEqual(e("B.md"), [[], ["fc-date", "image", "languages", "open"], ["ruler", "leader | leaders"]]);
  assert.equal(e("C.md")[2].length, 6);
});

test("by type: counts, emptiest field first, unset types last; and who is missing a field", async () => {
  const v = await load({
    "_worldbuilder/config.yaml": "templates-folder: Templates\n",
    [T("city")]: "expected: { fields: [ size, ruler ] }\n", [T("lore")]: "name: Lore\n",
    "A.md": "---\ntype: city\nsize: big\n---\n", "B.md": "---\ntype: city\nsize: big\n---\n[[C]]\n", "C.md": "---\ntype: city\nruler: x\n---\n",
    "D.md": "---\ntype: city\nsize: big\nnot-needed: [ ruler ]\n---\n[[B]]\n", "L.md": "---\ntype: lore\n---\n", "N.md": "text\n", "Templates/T.md": "---\ntype: city\n---\n",
  });
  const [city, lore, ...rest] = fieldsByType(v);
  assert.deepEqual([city.type, city.notes, city.filled, city.missing], ["city", 4, 4, 3]);
  assert.deepEqual(city.fields.map((f) => [f.key, f.filled, f.missing, f.notNeeded]), [["ruler", 1, 2, 1], ["size", 3, 1, 0]]);
  assert.deepEqual([lore.type, lore.fields, rest], ["lore", [], []]);
  assert.deepEqual(notesMissing(v, "city", "ruler").map((n) => n.title), ["B", "A"]);
  assert.deepEqual(notesMissing(v, "city", "ruler", { notNeeded: true }).map((n) => n.title), ["D"]);
  assert.deepEqual(notesMissing(v, "city", "ruler", { scope: (n) => n.title === "A" }).map((n) => n.title), ["A"]);
  assert.equal(fieldsByType(v, (n) => n.title === "A")[0].notes, 1);
  await apply(v, notNeededMutations(v.get("A.md")!, ["ruler"], true));
  assert.deepEqual(notesMissing(v, "city", "ruler").map((n) => n.title), ["B"]);
});

test("choosing fields: what could be expected, and writing it without losing comments", async () => {
  const src = "# mine\nname: Faction\nfields:\n  leader: { type: link } # one\n  leaders: { type: links }\n";
  const v = await load({
    [T("faction")]: src, [T("guild")]: "extends: faction\nexpected: { words: 5 }\n",
    "A.md": "---\ntype: faction\nleaders: [ x ]\nmotto@1000: y\ntags: [ z ]\ntodo: w\n---\n", "B.md": "---\ntype: faction\nleader:\n---\n", "C.md": "---\ntype: faction\n---\n",
  });
  assert.deepEqual(fieldUse(v, "faction").map((u) => [u.name, u.have, !!u.field]), [["leaders", 1, true], ["motto", 1, false], ["leader", 0, true]]);
  const either = ["leader", "leaders"];
  assert.deepEqual([fillKey(v, v.get("B.md")!, either), fillKey(v, v.get("C.md")!, either), fillKey(v, v.get("C.md")!, ["x"])], ["leader", "leaders", "x"]);

  await apply(v, expectedFieldsMutations(v, "faction", [either, ["fc-date"]]));
  assert.equal(v.fileText(T("faction")), src + "expected:\n  fields: [ leader | leaders, fc-date ]\n");
  assert.deepEqual(keys(expectedFields(v, "guild")), ["leader | leaders", "fc-date"]);
  await apply(v, expectedWordsMutations(v, "faction", 30));
  await apply(v, expectedFieldsMutations(v, "faction", null));
  assert.deepEqual(v.schemas.byType.get("faction")!.expected, { words: 30 });
  await apply(v, expectedFieldsMutations(v, "guild", []));
  assert.deepEqual(v.schemas.byType.get("guild")!.expected, { words: 5, fields: [] });
});

test("the type editor keeps expected as it is, changes it, or removes it", () => {
  const src = "name: X\nexpected:\n  fields: [ a, b ] # why\n  words: 3\n";
  const d = { name: "X", fields: [], marker: {}, label: {} };
  assert.equal(writeSchemaText(src, d), src);
  assert.deepEqual(parseSchema("x", writeSchemaText(src, { ...d, expectedFields: [["a"], ["c", "d"]] })).expected, { fields: [["a"], ["c", "d"]], words: 3 });
  assert.deepEqual(parseSchema("x", writeSchemaText(src, { ...d, expectedFields: null })).expected, { words: 3 });
  assert.ok(!/expected/.test(writeSchemaText("name: X\nexpected: { fields: [ a ] }\n", { ...d, expectedFields: null })));
});

test("players don't get what a type expects: its questions can give things away", async () => {
  const v = await load({
    [T("king")]: "# kings\nname: King\nfields:\n  ruler: { type: text }\nexpected:\n  fields: [ poisoner ]\n  ask: { poisoner: \"Who poisoned {title}?\" }\n",
    [T("plain")]: "name: Plain   # as it is\n", "A.md": "---\ntype: king\n---\n",
  });
  const { files } = playerFiles(v, {});
  assert.match(String(files.get(T("king"))), /name: King/);
  assert.equal(files.get(T("plain")), "name: Plain   # as it is\n");
  for (const t of files.values()) assert.ok(typeof t !== "string" || !/poison/.test(t));
});
