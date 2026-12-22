// The world workbench, phase W3: coverage (WORKBENCH.md §5.4).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  columnType, coverage, coverageMutations, memberOf, MemoryFileService, newMember, parseWorkbench, placeMutations, placings, playerFiles, shortTitle, Vault, WORKBENCH_PATH, type Mutation,
} from "../src/index.ts";

async function load(files: Record<string, string>): Promise<Vault> {
  const v = new Vault(new MemoryFileService(files));
  await v.load();
  return v;
}
async function apply(v: Vault, ms: Mutation[]) { assert.ok(ms.length); const r = await v.apply("test", ms); assert.ok(r.ok, r.ok ? "" : r.error); }
const note = (type: string, props = "", body = "") => `---\ntype: ${type}\n${props}${props ? "\n" : ""}---\n${body}`;
const TYPES: Record<string, string> = Object.fromEntries(Object.entries({
  place: "name: Place\nfields:\n  region: { type: link, target: [ region ], temporal: step }\n  shape: { type: shape }",
  region: "extends: place", nation: "extends: region", city: "extends: place", town: "extends: city",
  character: "fields:\n  home: { type: link, target: [ place ] }\n  faction: { type: link, target: [ faction ] }\n  region: { type: link, target: [ region ] }",
  deity: "extends: character", faction: "fields:\n  seat: { type: link, target: [ place ] }",
  event: "fields:\n  at: { type: link, target: [ place ] }\n  region: { type: link, target: [ region ] }", session: "name: Session",
  language: "fields:\n  regions: { type: links, target: [ region ] }", lore: "name: Lore",
}).map(([k, y]) => [`_worldbuilder/types/${k}.yaml`, y + "\n"]));
const how = (v: Vault, p: string) => memberOf(v, v.get(p)!).map((m) => `${v.get(m.column)!.title} ${m.how}`);

test("properties: several steps, in the order of via, every nation in a list, and loops end", async () => {
  const v = await load({
    ...TYPES,
    "N/A.md": note("nation"), "N/B.md": note("nation"),
    "x/City.md": note("city", 'region: "[[A]]"'), "x/Guild.md": note("faction", 'seat: "[[City]]"'),
    "x/Far.md": note("character", 'faction: "[[Guild]]"'), "x/Two.md": note("character", 'faction: "[[Guild]]"\nhome: "[[B]]"'),
    "x/Tongue.md": note("language", 'regions: [ "[[A]]", "[[B]]", "[[Nowhere]]" ]'),
    "x/L1.md": note("faction", 'seat: "[[L2]]"'), "x/L2.md": note("city", 'region: "[[L1]]"'),
    "x/Lost.md": note("character", 'home: "[[L1]]"\nfaction: "[[Guild]]"'),
  });
  assert.deepEqual(how(v, "x/Far.md"), ["A property"]);
  assert.deepEqual(how(v, "x/Two.md"), ["B property"], "home is more telling than faction");
  assert.deepEqual(how(v, "x/Tongue.md"), ["A property", "B property"]);
  assert.deepEqual(how(v, "x/L1.md"), []);
  assert.deepEqual(how(v, "x/Lost.md"), ["A property"], "a property that leads nowhere is passed over");
  assert.deepEqual(how(v, "N/A.md"), ["A self"]);
});

test("properties are read at the present date", async () => {
  const files = { ...TYPES, "N/A.md": note("nation"), "N/B.md": note("nation"), "x/C.md": note("city", 'region@0900: "[[A]]"\nregion@1100: "[[B]]"') };
  assert.deepEqual(how(await load({ ...files, "_worldbuilder/config.yaml": "present: \"1000\"\n" }), "x/C.md"), ["A property"]);
  assert.deepEqual(how(await load(files), "x/C.md"), ["B property"], "no present: the last one");
});

test("borders come after properties and before folders; the smallest one counts", async () => {
  const box = (a: number, b: number) => JSON.stringify({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[a, a], [b, a], [b, b], [a, b], [a, a]]] } });
  const v = await load({
    ...TYPES, "Big/Big.md": note("nation", "shape: Shapes/big.geojson"), "Small/Small.md": note("nation", "shape: Shapes/small.geojson"), "Third/Third.md": note("nation"),
    "Shapes/big.geojson": box(0, 100), "Shapes/small.geojson": box(10, 20),
    "Third/In.md": note("city", "coords: [15, 15]"), "Third/Out.md": note("city", "coords: [500, 500]"), "Third/Said.md": note("city", 'coords: [15, 15]\nregion: "[[Big]]"'),
    "Big/Off.md": note("character", "coords: [500, 500]"),
  });
  assert.deepEqual(how(v, "Third/In.md"), ["Small border"]);
  assert.deepEqual(how(v, "Third/Said.md"), ["Big property"]);
  assert.deepEqual(how(v, "Third/Out.md"), ["Third folder"]);
  const p = placings(v, [v.get("Big/Off.md")!, v.get("Third/Out.md")!]);
  assert.deepEqual(p.set.map((x) => [x.note.title, x.outside]), [["Off", true], ["Out", false]]);
});

test("folders: the innermost with a nation; a shared one and the root say nothing", async () => {
  const v = await load({
    ...TYPES, "W/A/A.md": note("nation"), "W/A/Isle/B.md": note("nation"), "S/C.md": note("nation"), "S/D.md": note("nation"), "Root.md": note("nation"),
    "W/A/People/P.md": note("character"), "W/A/Isle/Deep/Q.md": note("character"), "S/People/R.md": note("character"), "W/AB/T.md": note("character"), "U.md": note("character"),
  });
  assert.deepEqual(["W/A/People/P.md", "W/A/Isle/Deep/Q.md", "S/People/R.md", "W/AB/T.md", "U.md"].map((p) => how(v, p)), [["A folder"], ["B folder"], [], [], []]);
});

test("the grid: subtypes count with their parent, unless they have a row or are left out; history by century", async () => {
  const v = await load({
    ...TYPES, "_worldbuilder/config.yaml": "templates-folder: Templates\n",
    "A/A.md": note("nation", 'fc-date: "0950"'), "A/C.md": note("city"), "A/T.md": note("town"), "A/G.md": note("deity"), "Templates/X.md": note("city"),
    "x/E1.md": note("event", 'fc-date: "1099-02-01"\nregion: "[[A]]"'), "x/E2.md": note("event", 'fc-date: "1100"'), "x/E3.md": note("event"), "x/S.md": note("session", 'fc-date: "1100"'),
  });
  const show = (g = coverage(v)) => g.rows.map((r) => [r.key, [...r.cells].map(([k, c]) => `${k}:${c.notes.length}/${c.byFolder}`).join(" ")]);
  assert.deepEqual(show(), [["city", "A/A.md:2/2"], ["character", ""], ["faction", ""], ["event", "A/A.md:1/0 :2/0"], ["language", ""], ["lore", ""]]);
  assert.deepEqual(coverage(v).history.map((r) => [r.key, [...r.cells].map(([k, c]) => k + ":" + c.notes.map((x) => x.note.title).join()).join(" ")]), [[900, "A/A.md:A"], [1000, "A/A.md:E1"], [1100, ":E2"]]);
  assert.deepEqual(show(coverage(v, (n) => n.type === "town"))[0], ["city", "A/A.md:1/1"]);
  await apply(v, coverageMutations(v, { columns: "nation", rows: ["town", "city", "deity"], leaveOut: [] }));
  assert.deepEqual(show(), [["town", "A/A.md:1/1"], ["city", "A/A.md:1/1"], ["deity", "A/A.md:1/1"]]);
});

test("settings: defaults, mistakes, comments kept, and players never get them", async () => {
  assert.deepEqual(parseWorkbench(null).coverage.leaveOut, ["deity"]);
  assert.equal(parseWorkbench("coverage: 3").errors.length, 1);
  assert.equal(parseWorkbench("coverage: { columns: [ a ], rows: { a: 1 } }").errors.length, 2);
  const v = await load({ ...TYPES, [WORKBENCH_PATH]: "# mine\ncoverage:\n  via: [ home ] # only this\n", "R.md": note("region") });
  assert.equal(columnType(v), "region");
  await apply(v, coverageMutations(v, { columns: "city", rows: ["character"], leaveOut: ["deity"] }));
  assert.equal(columnType(v), "city");
  assert.deepEqual(v.workbench.coverage.via, ["home"]);
  assert.match(v.fileText(WORKBENCH_PATH)!, /# mine[\s\S]*# only this/);
  assert.deepEqual(coverageMutations(v, { columns: "city", rows: ["character"], leaveOut: ["deity"] }), []);
  assert.ok(![...playerFiles(v, {}).files.keys()].includes(WORKBENCH_PATH));
});

test("writing folder guesses: one undo step, never over something the note says", async () => {
  const v = await load({
    ...TYPES, "A/A Overview.md": note("nation"),
    "A/P.md": note("character"), "A/Q.md": note("character", 'region: "[[Gone]]"'), "A/R.md": note("character", 'region@0900: "[[Gone]]"\nhome: "[[Gone]]"'), "A/L.md": note("language"), "A/Lore.md": note("lore"), "x/Z.md": note("character"),
  });
  const p = placings(v, [...v.notes.values()]);
  assert.deepEqual(p.set.map((x) => [x.note.title, x.key, x.value]), [["P", "region", "[[A Overview]]"], ["Q", "home", "[[A Overview]]"], ["L", "regions", ["[[A Overview]]"]]]);
  assert.deepEqual(p.cannot.map((n) => n.title), ["R", "Lore"]);
  await apply(v, placeMutations(p.set));
  assert.deepEqual(["A/P.md", "A/Q.md", "A/L.md"].map((x) => how(v, x)), [["A Overview property"], ["A Overview property"], ["A Overview property"]]);
  await v.undo();
  assert.deepEqual(how(v, "A/P.md"), ["A Overview folder"]);
  assert.equal(v.canUndo(), false);
  assert.equal(shortTitle(v, "A Overview"), "A");
});

test("a new note for an empty cell: named property, and the folder the nation or the others use", async () => {
  const v = await load({
    ...TYPES, "W/A/A.md": note("nation"), "W/B/B.md": note("nation"), "S/C.md": note("nation"), "S/D.md": note("nation"),
    "W/A/People/P.md": note("character"), "W/A/Lore/L.md": note("lore"),
  });
  assert.deepEqual(newMember(v, "character", "W/A/A.md"), { props: { region: "[[A]]" }, folder: "W/A/People" });
  assert.deepEqual(newMember(v, "character", "W/B/B.md"), { props: { region: "[[B]]" }, folder: "W/B/People" });
  assert.deepEqual(newMember(v, "language", "W/B/B.md"), { props: { regions: ["[[B]]"] }, folder: "W/B" });
  assert.deepEqual(newMember(v, "lore", "W/B/B.md"), { props: {}, folder: "W/B/Lore" });
  assert.equal(newMember(v, "character", "S/C.md").folder, "S", "not in the folder of another nation");
});
