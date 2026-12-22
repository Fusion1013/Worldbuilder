// Prose to structure, phase P4: more rules, rules of a world's own, adding a field, and infoboxes (PROSE-TO-STRUCTURE.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptPlan, addFieldPlan, boxToProperty, infoboxDifferences, isSafe, leaveBoxMutations, MemoryFileService, parseProse, playerVault, PROSE_PATH, propertyToBox, rejectMutations, ruleMutations, RULES, rulesOf, suggestions, Vault,
  type Mutation, type Suggestion,
} from "../src/index.ts";

const T = (name: string) => `_worldbuilder/types/${name}.yaml`;
const TYPES = {
  [T("place")]: "name: Place\nfields:\n  region: { type: link, target: [ region ], relation: located in }\n",
  [T("region")]: "extends: place\nfields:\n  capital: { type: link, target: [ city ], relation: capital }\n",
  [T("city")]: "extends: place\nfields:\n  population: { type: number }\n  size: { type: enum, values: [ town, city ] }\n  ruler: { type: link, target: [ character ], relation: ruled by }\n  imports: { type: text }\n  motto: { type: text, secret: true }\n",
  [T("character")]: "name: Character   # people\nfields:\n  home: { type: link, target: [ place ], relation: lives in }   # where\n",
  [T("deity")]: "extends: character\nfields:\n  plane: { type: links, target: [ plane ], relation: attuned to }\n",
  [T("plane")]: "name: Plane\n", [T("language")]: "name: Language\nfields:\n  regions: { type: links, target: [ region ], relation: spoken in }\n",
  [T("culture")]: "name: Culture\nfields:\n  regions: { type: links, target: [ region ], relation: lives in }\n",
};
const note = (type: string, body = "", props = "") => `---\ntype: ${type}\n${props}---\n${body}\n`;
const WORLD = {
  ...TYPES, "Ann.md": note("character"), "Bert.md": note("character"), "Gull.md": note("city"), "Norland.md": note("region"), "Sudland.md": note("region"),
  "Dusk.md": note("plane"), "Dawn.md": note("plane"), "Olm.md": note("deity"), "Norric.md": note("language"), "Norrfolk.md": note("culture"),
};
async function load(files: Record<string, string>): Promise<Vault> { const v = new Vault(new MemoryFileService({ ...WORLD, ...files })); await v.load(); return v; }
async function apply(v: Vault, ms: Mutation[]) { assert.ok(ms.length); const r = await v.apply("test", ms); assert.ok(r.ok, r.ok ? "" : r.error); }
const say = (v: Vault, s: Suggestion) => `${v.get(s.note)!.title}.${s.field || "?" + s.fields[0]} ${v.get(s.value)!.title} ${s.when}`;
const reads = async (path: string, text: string, more: Record<string, string> = {}) => { const v = await load({ [path]: note(/type: (\S+)/.exec((WORLD as Record<string, string>)[path])![1], text), ...more }); return suggestions(v).map((s) => say(v, s)).sort(); };

test("capitals, from either side", async () => {
  assert.deepEqual(await reads("Gull.md", "Gull is the new capital of [[Norland]]."), ["Norland.capital Gull now"]);
  assert.deepEqual(await reads("Gull.md", "Capital of [[Norland]] and a port."), ["Norland.capital Gull now"]);
  assert.deepEqual(await reads("Norland.md", "Its capital is [[Gull]]."), ["Norland.capital Gull now"]);
  assert.deepEqual(await reads("Gull.md", "Gull is the former capital of [[Norland]]."), ["Norland.capital Gull past"]);
  for (const t of ["They live in the capital of [[Gull]].", "Gull is not the capital of [[Norland]].", "It lies near the capital of [[Norland]]."]) assert.deepEqual(await reads("Gull.md", t), [], t);
});

test("where places are, languages are spoken and cultures live", async () => {
  assert.deepEqual(await reads("Gull.md", "A small city located in the far north of [[Norland]]."), ["Gull.region Norland now"]);
  assert.deepEqual(await reads("Gull.md", "Gull lies in [[Norland]]."), ["Gull.region Norland now"]);
  assert.deepEqual(await reads("Gull.md", "Gull is a port city in [[Norland]]."), ["Gull.region Norland now"]);
  assert.deepEqual(await reads("Gull.md", "A town in [[Norland]]."), ["Gull.region Norland now"]);
  assert.deepEqual(await reads("Norric.md", "A language spoken mainly in [[Norland]] and [[Sudland]]."), ["Norric.regions Norland now", "Norric.regions Sudland now"]);
  assert.deepEqual(await reads("Norrfolk.md", "Norrfolk are native to [[Norland]]."), ["Norrfolk.regions Norland now"]);
  for (const t of ["Gull lies north of [[Norland]].", "The road located in [[Dusk]] ends here.", "[[Norland]] took a city in [[Sudland]]."]) assert.deepEqual(await reads("Gull.md", t), [], t);
});

test("a label on a field is a rule, for that type and those below it", async () => {
  assert.deepEqual(await reads("Olm.md", "One of the major gods, attuned to [[Dusk]] and [[Dawn]]."), ["Olm.plane Dawn now", "Olm.plane Dusk now"]);
  assert.deepEqual(await reads("Olm.md", "Olm is attuned to [[Dusk]] and [[Dawn]] is not."), ["Olm.plane Dusk now"]);
  assert.deepEqual(await reads("Ann.md", "Ann is attuned to [[Dusk]]."), []);
  const sworn = { [T("character")]: TYPES[T("character")] + "  patron: { type: link, target: [ deity ], relation: Sworn to }\n  at: { type: link, target: [ place ], relation: at }\n  friend: { type: links, relation: friends with }\n" };
  assert.deepEqual(await reads("Ann.md", "Ann is sworn to the old god [[Olm]], and stood at [[Gull]], friends with [[Bert]].", sworn), ["Ann.patron Olm now"]);
  // "it" can't be the region or the plane named before it, only another language; and the label itself can open a sentence
  const from = { [T("language")]: TYPES[T("language")] + "  ancestor: { type: link, target: [ language ], relation: evolved from }\n", "Old Norric.md": note("language") };
  assert.deepEqual(await reads("Norric.md", "The tongue of [[Dusk]]. It evolved from [[Old Norric]].", from), ["Norric.ancestor Old Norric now"]);
  assert.deepEqual(await reads("Norric.md", "An old tongue. Evolved from [[Old Norric]].", from), ["Norric.ancestor Old Norric now"]);
  assert.deepEqual(await reads("Norric.md", "People also speak [[Low Norric]]. It evolved from [[Old Norric]].", { ...from, "Low Norric.md": note("language") }), []);
  const v = await load(sworn);
  assert.deepEqual(rulesOf(v).slice(RULES.length).map((r) => r.id).sort(), ["attuned to", "sworn to"]);
  assert.equal(rulesOf(v), rulesOf(v));
});

test("a rule can be switched off, and one can be written in prose.yaml", async () => {
  const v = await load({ "Olm.md": note("deity", "Olm is attuned to [[Dusk]].") });
  await apply(v, ruleMutations(v, "attuned to", false));
  assert.deepEqual(suggestions(v), []);
  const own = (rule: string) => ({ [PROSE_PATH]: `rules:\n  - ${rule}\n` });
  assert.deepEqual(await reads("Ann.md", "Ann keeps a house near [[Gull]].", own("{ field: home, cues: [ keeps a house near, sleeps at ] }")), ["Ann.home Gull now"]);
  assert.deepEqual(await reads("Ann.md", "Ann holds the seat of [[Gull]].", own("{ id: seat, field: ruler, cues: holds the seat of, on: object }")), ["Gull.ruler Ann now"]);
  assert.match(parseProse("rules:\n  - { field: home }\n").errors[0], /each rule needs/);
  assert.deepEqual(await reads("Ann.md", "Ann is fond of [[Gull]].", own("{ field: nowhere, cues: fond of }")), [], "no type has the field");
  assert.deepEqual(await reads("Ann.md", "Ann is fond of [[Gull]].", own("{ field: haunt, cues: fond of, subject: character, object: city }")), ["Ann.?haunt Gull now"]);
  // rejecting something else in that file keeps them
  const w = await load({ ...own("{ field: home, cues: [ sleeps at ] }"), "Ann.md": note("character", "Ann sleeps at [[Gull]].") });
  await apply(w, rejectMutations(w, suggestions(w), true));
  assert.deepEqual([suggestions(w).length, w.prose.rules.length], [0, 1]);
});

test("a fact with no property for it: add the field, then accept", async () => {
  const v = await load({ "Olm.md": note("deity", "Olm is the only son of [[Ann]]."), "Bert.md": note("character", "Bert was born in [[Gull]]."), "Ann.md": note("character", "Ann is the mother of [[Bert]].") });
  const l = suggestions(v);
  assert.deepEqual(l.map((s) => say(v, s)).sort(), ["Bert.?origin Gull now", "Bert.?parents Ann now", "Olm.?parents Ann now"]);
  const born = l.find((s) => s.fields[0] === "origin")!, child = l.find((s) => s.note === "Olm.md")!;
  assert.deepEqual([child.add!.type, child.add!.many, child.add!.kind], ["character", true, "parent"], "on character, not on deity");
  assert.match(addFieldPlan(v, { ...born.add!, name: "born in" }).error!, /one word/);
  assert.match(addFieldPlan(v, { ...born.add!, name: "home" }).error!, /already have/);
  assert.match(addFieldPlan(v, { ...born.add!, name: "cradle", relation: "first seen in" }).error!, /wouldn't find/);
  assert.equal(addFieldPlan(v, { ...born.add!, name: "cradle" }).error, undefined);
  await apply(v, addFieldPlan(v, { ...born.add!, name: "birthplace" }).mutations);
  await apply(v, addFieldPlan(v, child.add!).mutations);
  assert.equal(v.fileText(T("character")), TYPES[T("character")] .replace("lives in }   # where", "lives in } # where").replace("Character   #", "Character # ").replace("#  people", "# people")
    + "  birthplace: { type: link, target: [ place ], relation: born in }\n  parents: { type: links, target: [ character ], relation: child of, kind: parent, inverse: true }\n");
  const now = suggestions(v);
  assert.deepEqual(now.map((s) => say(v, s)).sort(), ["Bert.birthplace Gull now", "Bert.parents Ann now", "Olm.parents Ann now"]);
  assert.ok(now.every(isSafe));
  await apply(v, acceptPlan(v, now.map((s) => ({ s }))).mutations);
  assert.deepEqual([v.get("Bert.md")!.data.birthplace, v.get("Olm.md")!.data.parents], ["[[Gull]]", ["[[Ann]]"]]);
  assert.deepEqual(suggestions(v), []);
});

const BOX = (rows: string[]) => ["> [!infobox|right]", "> # Gull", ...rows.map((r) => `> | ${r} |`), "", "Text."].join("\n");
const box = (rows: string[], props: string, more = {}) => load({ "Gull.md": note("city", BOX(rows), props), ...more });

test("infobox rows that say the same, or nothing, aren't listed", async () => {
  const v = await box([
    "**Population** | 23.100", "**Size** | Town", "**Region** | [[Norland\\|The North]]", "**Ruler** | Ann", "**Imports** | Iron,<br>*Wood*", "**Type** | Oligarchy", "**Motto** | ?",
  ], 'population: 23100\nsize: town\nregion: "[[Norland]]"\nruler: "[[Ann|Lady Ann]]"\nimports: iron, wood\n');
  assert.deepEqual(infoboxDifferences(v), []);
  for (const x of ["?", "-", "N/A", "00", "", "? in ? AE", "town/city"]) assert.deepEqual(infoboxDifferences(await box([`**Size** | ${x}`], "size: town\n")), [], x);
  assert.deepEqual(infoboxDifferences(await box(["**Population** | 10"], "population@1200: 5\n")), [], "dated values say more than one row");
  assert.deepEqual(infoboxDifferences(await load({ "Gull.md": note("city", "> [!note]\n> | **Population** | 10 |", "population: 5\n") })), []);
});

test("a real difference: use either side, or leave both", async () => {
  const props = 'population: 48100\nregion: "[[Norland|N]]"\nruler: "[[Ann]]"\n';
  const v = await box(["**Population** | 23.100", "**Region** | [[Sudland]]", "**Ruler** | Zed", "**Size** | City"], props);
  const l = infoboxDifferences(v), by = (k: string) => infoboxDifferences(v).find((d) => d.key === k)!;
  assert.deepEqual(l.map((d) => [d.key, d.box, d.property, d.value]), [["population", "23.100", "48100", 23100], ["region", "Sudland", "N", "[[Sudland]]"], ["ruler", "Zed", "Ann", undefined], ["size", "City", "", "city"]]);
  assert.deepEqual([boxToProperty(v, by("ruler")), propertyToBox(v, by("size"))], [[], []]);
  const before = v.get("Gull.md")!.text;
  await apply(v, propertyToBox(v, by("population")));
  await apply(v, propertyToBox(v, by("region")));
  assert.equal(v.get("Gull.md")!.text, before.replace("23.100", "48.100").replace("[[Sudland]] |", "[[Norland\\|N]] |"));
  await apply(v, boxToProperty(v, by("size")));
  assert.equal(v.get("Gull.md")!.data.size, "city");
  await apply(v, leaveBoxMutations(v, by("ruler"), true));
  assert.deepEqual([infoboxDifferences(v).length, infoboxDifferences(v, { rejected: true }).length], [0, 1]);
  // it is listed again when one of them changes
  await apply(v, [{ kind: "setProperty", path: "Gull.md", key: "ruler", value: "[[Bert]]" }]);
  assert.equal(infoboxDifferences(v).length, 1);
  assert.deepEqual(boxToProperty(v, l[0]), [], "a list that went stale writes nothing");
});

test("a GM-only property isn't copied into the text, and players get no list", async () => {
  const v = await box(["**Motto** | Onward"], "motto: Betray them\n");
  const [d] = infoboxDifferences(v);
  assert.deepEqual([d.secret, propertyToBox(v, d)], [true, []]);
  assert.deepEqual(infoboxDifferences(await playerVault(v, {})), []);
});
