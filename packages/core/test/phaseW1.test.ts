// The world workbench, phase W1: wanted and unfinished notes (WORKBENCH.md §5.1, §5.2).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  expectedWords, expectedWordsMutations, folderFor, guessNote, ignoreLinkMutations, MemoryFileService, noteFacts, notNeededMutations, parseWorkbench,
  playerFiles, relinkPlan, STARTER_SCHEMAS, unfinishedNotes, Vault, wantedNotes, WORKBENCH_PATH, type Mutation,
} from "../src/index.ts";

async function load(files: Record<string, string>): Promise<Vault> {
  const types = Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v]));
  const v = new Vault(new MemoryFileService({ ...types, ...files }));
  await v.load();
  return v;
}
async function apply(v: Vault, ms: Mutation[]) { assert.ok(ms.length); const r = await v.apply("test", ms); assert.ok(r.ok, r.ok ? "" : r.error); }
const LONG = "word ".repeat(40);
const facts = async (body: string, settings = "") => {
  const v = await load({ "N.md": body, ...(settings ? { [WORKBENCH_PATH]: settings } : {}) });
  return noteFacts(v, v.get("N.md")!);
};

test("settings: defaults, a broken file, and wrong values", () => {
  const d = parseWorkbench(null);
  assert.deepEqual([d.exclude, d.markers.properties, d.nameSuffixes, d.errors], [[], ["todo", "draft"], ["Overview"], []]);
  const s = parseWorkbench("exclude: [ /Old/ ]\nmarkers: { text: [ XXX ] }\nignore-links: small city\n");
  assert.deepEqual([s.exclude, s.markers.text, s.markers.properties, s.ignoreLinks], [["Old"], ["XXX"], ["todo", "draft"], ["small city"]]);
  assert.equal(parseWorkbench("exclude: [ a").errors.length, 1);
  assert.equal(parseWorkbench("exclude: [ { a: 1 } ]\nmarkers: 3\n").errors.length, 2);
});

test("facts: only prose counts as words", async () => {
  assert.equal((await facts("---\ndescription: Two words\n---\n# A heading here\n\nThree more words.\n")).words, 5);
  assert.equal((await facts("> [!infobox]\n> # Name\n> Some infobox text\n\n> A quote counts\n")).words, 3);
  assert.equal((await facts("| a | b |\n|---|---|\n| c | d |\n\n```\ncode in here\n```\n%% a\ncomment %% one <!-- no --> two ![[Other note]]\n")).words, 2);
  assert.equal((await facts("```\nnever closed\n\nstill code")).words, 0);
  const lf = "# A\n\nText here\n\n## B\n\n- [ ] do it\n- [x] done\n";
  assert.deepEqual(await facts(lf.replace(/\n/g, "\r\n")), await facts(lf));
  assert.equal((await facts(lf)).openTasks, 1);
});

test("facts: placeholders and empty headings", async () => {
  assert.deepEqual((await facts("Age TBD. A TODOLIST is not one.\n\n| who | ? |\n\n![[Assets/placeholder.png\\|200]]\n")).placeholders.sort(), ["?", "TBD", "placeholder.png"]);
  assert.deepEqual((await facts("Is it so? Yes | no\n")).placeholders, []);
  assert.deepEqual((await facts("XXX and TBD\n", "markers: { text: [ XXX ] }\n")).placeholders, ["XXX"]);
  assert.deepEqual((await facts("# Top\n\n## Full\n\ntext\n\n## Empty\n\n## Placeholder\n\nTBD\n\n## Parent\n\n### Child\n\ntext\n")).emptyHeadings, ["Empty", "Placeholder"]);
});

test("unfinished: reasons, order, and what a type expects", async () => {
  const v = await load({
    "Stub.md": "---\ntype: city\n---\n# Stub\n",
    "Short.md": "---\ntype: city\n---\nThree short words, [[Stub]] and [[Todo]].\n",
    "Todo.md": `---\ntype: city\ntodo: [ Name the port ]\n---\n${LONG}[[Stub]]\n`,
    "Draft.md": `---\ntype: city\ndraft: true\n---\n${LONG}`,
    "Done.md": `---\ntype: city\ndraft: false\ntodo:\n---\n${LONG}`,
    "Plain.md": "x\n",
    "Map.md": "---\ntype: map\n---\n",
    "Templates/City.md": "---\ntype: city\n---\nTBD\n",
  });
  const list = unfinishedNotes(v);
  assert.deepEqual(list.map((u) => u.note.title), ["Stub", "Todo", "Short", "Draft"]);
  assert.deepEqual(list.map((u) => u.reasons.map((r) => r.text)), [["nothing written"], ["todo: Name the port"], [`${list[2].words} words`], ["draft"]]);
  assert.deepEqual(unfinishedNotes(v, { scope: (n) => n.title === "Draft" }).length, 1);
  assert.ok(unfinishedNotes(v, { unlinked: true }).some((u) => u.note.title === "Done" && u.reasons[0].key === "unlinked"));

  await apply(v, expectedWordsMutations(v, "city", 0));
  assert.equal(expectedWords(v, "city"), 0);
  assert.deepEqual(unfinishedNotes(v).map((u) => u.note.title), ["Todo", "Draft"]);
});

test("expected.words is inherited from the nearest type that sets it, and other settings survive", async () => {
  const v = await load({
    "_worldbuilder/types/person.yaml": "# keep me\nname: Person\nexpected: { words: 80 }\n",
    "_worldbuilder/types/god.yaml": "name: God\nextends: person\n",
    "_worldbuilder/types/saint.yaml": "name: Saint\nextends: person\nexpected: { words: 5 }\n",
    "_worldbuilder/types/bad.yaml": "name: Bad\nexpected: { words: many }\n",
  });
  assert.deepEqual(["person", "god", "saint"].map((t) => expectedWords(v, t)), [80, 80, 5]);
  assert.equal(v.schemas.byType.get("bad")!.errors.length, 1);
  await apply(v, expectedWordsMutations(v, "person", 10));
  assert.match(v.fileText("_worldbuilder/types/person.yaml")!, /# keep me\nname: Person\nexpected: \{ words: 10 \}/);
});

test("not needed: kept in the note, by reason, and undone cleanly", async () => {
  const src = "---\ntype: city\ntodo: later\n---\nshort\n";
  const v = await load({ "A.md": src });
  await apply(v, notNeededMutations(v.get("A.md")!, ["words"], true));
  assert.deepEqual(v.get("A.md")!.data["not-needed"], ["words"]);
  assert.deepEqual(unfinishedNotes(v)[0].reasons.map((r) => r.key), ["todo"]);
  assert.deepEqual(unfinishedNotes(v, { notNeeded: true })[0].reasons.map((r) => r.key), ["words"]);
  assert.deepEqual(notNeededMutations(v.get("A.md")!, ["words"], true), []);
  await apply(v, notNeededMutations(v.get("A.md")!, ["words"], false));
  assert.equal(v.get("A.md")!.text, src);
  const all = await load({ "A.md": "---\ntype: city\nnot-needed: all\n---\n" });
  assert.deepEqual(unfinishedNotes(all), []);
});

test("wanted: grouped by name, ranked by notes, with every mention", async () => {
  const v = await load({
    "A.md": "---\ntype: city\nruler: \"[[Olav]]\"\n---\nFirst\n\n[[Taundor]] and [[Places/taundor|it]].\n",
    "B.md": "To [[Taundor]], in [[1121 APC]]. ![[missing.png]] [[TBD]]\n",
    "C.md": "| [[Old\\|x]] |\n",
    "Templates/T.md": "[[Nothing]]\n",
  });
  const w = wantedNotes(v);
  assert.deepEqual(w.map((x) => [x.name, x.notes, x.mentions.length, x.date]), [["Taundor", 2, 3, false], ["Olav", 1, 1, false], ["1121 APC", 1, 1, true], ["Old", 1, 1, false]]);
  assert.deepEqual(w[0].mentions.map((m) => [m.path, m.line]), [["A.md", 3], ["A.md", 3], ["B.md", 1]]);
  assert.equal(w[1].mentions[0].property, "ruler");
  assert.deepEqual(wantedNotes(v, { scope: (n) => n.path === "C.md" }).map((x) => x.name), ["Old"]);
});

test("wanted: ignoring a target keeps the settings file's comments, and can be taken back", async () => {
  const v = await load({ "A.md": "[[Small City]]\n", [WORKBENCH_PATH]: "# mine\nexclude: [ Old ]   # why\n" });
  await apply(v, ignoreLinkMutations(v, "Small City", true));
  assert.deepEqual(wantedNotes(v), []);
  assert.deepEqual(wantedNotes(v, { notNeeded: true }).map((w) => w.name), ["Small City"]);
  assert.match(v.fileText(WORKBENCH_PATH)!, /# mine\nexclude: \[ Old \] +# why/);
  await apply(v, ignoreLinkMutations(v, "small city", false));
  assert.equal(wantedNotes(v).length, 1);
  const fresh = await load({ "A.md": "[[X]]\n" });
  await apply(fresh, ignoreLinkMutations(fresh, "X", true));
  assert.deepEqual(fresh.workbench.ignoreLinks, ["X"]);
  const broken = await load({ "A.md": "[[X]]\n", [WORKBENCH_PATH]: "exclude: [ a" });
  assert.deepEqual(ignoreLinkMutations(broken, "X", true), []);
});

test("relinking: near matches, shown text kept, tables escaped, one undo gives the same bytes", async () => {
  const files = {
    "Raazhan Dominion Overview.md": "---\ntype: nation\n---\n",
    "A.md": "---\ntype: city\nregion: \"[[Raazhan Dominion]]\"\n---\r\nIn [[Raazhan Dominion]], [[Raazhan Dominion#Past|then]].\r\n\r\n| [[Raazhan Dominion]] | [[Raazhan Dominion\\|RD]] |\r\n",
  };
  const v = await load(files);
  const w = wantedNotes(v)[0];
  assert.equal(w.near, "Raazhan Dominion Overview.md");
  const plan = relinkPlan(v, w.key, w.near!);
  assert.equal(plan.lines.length, 3);
  await apply(v, plan.mutations);
  const t = v.get("A.md")!.text;
  assert.ok(t.includes("region: \"[[Raazhan Dominion Overview|Raazhan Dominion]]\""));
  assert.ok(t.includes("In [[Raazhan Dominion Overview|Raazhan Dominion]], [[Raazhan Dominion Overview#Past|then]].\r\n"));
  assert.ok(t.includes("| [[Raazhan Dominion Overview\\|Raazhan Dominion]] | [[Raazhan Dominion Overview\\|RD]] |\r\n"));
  assert.deepEqual(wantedNotes(v), []);
  await v.undo();
  assert.equal(v.get("A.md")!.text, files["A.md"]);
});

test("guessing: from properties, headings, dated names; the folder closest to the mentions", async () => {
  const v = await load({
    "East/People/Ann.md": "---\ntype: character\n---\n", "West/People/Bo.md": "---\ntype: character\n---\n", "West/People/Cy.md": "---\ntype: character\n---\n",
    "East/One.md": "---\ntype: city\nruler: \"[[Ann]]\"\n---\n", "East/Two.md": "---\ntype: city\nruler: \"[[Olav]]\"\n---\n## Cities\n\n- [[Nevaire]]\n\n[[1254APC - Founding]] [[Far/Off]]\n",
  });
  const g = (name: string) => guessNote(v, wantedNotes(v).find((w) => w.name === name)!);
  assert.deepEqual(g("Olav"), { type: "character", sure: true, folder: "East/People", props: {} });
  assert.deepEqual([g("Nevaire").type, g("Nevaire").sure], ["city", false]);
  assert.deepEqual([g("1254APC - Founding").type, g("1254APC - Founding").props], ["event", { "fc-date": "1254" }]);
  assert.equal(g("Off").folder, "Far");
  assert.equal(folderFor(v, "character"), "West/People");
});

test("secrets: a target only GM-only text mentions makes a GM-only note; players get no workbench data", async () => {
  const v = await load({
    "_worldbuilder/config.yaml": "secret-folders: [ GM ]\n",
    "GM/Plot.md": "---\ntype: faction\n---\n[[Hidden Hand]] and [[Known]]\n",
    "Open.md": "---\ntype: city\nnot-needed: [ ruler ]\n---\n[[Known]]\n\n> [!secret]\n> [[Buried]]\n",
    [WORKBENCH_PATH]: "ignore-links: [ Secret Heir ]\n",
  });
  const w = new Map(wantedNotes(v).map((x) => [x.name, x]));
  assert.deepEqual([...w].map(([k, x]) => [k, x.secretOnly]).sort(), [["Buried", true], ["Hidden Hand", true], ["Known", false]]);
  assert.deepEqual(guessNote(v, w.get("Hidden Hand")!).props, { secret: true });
  assert.notEqual(folderFor(v, "faction"), "GM");
  assert.equal(folderFor(v, "faction", [], true), "GM");
  const { files } = playerFiles(v, {});
  assert.ok(![...files.keys()].includes(WORKBENCH_PATH));
  for (const t of files.values()) assert.ok(typeof t !== "string" || !/not-needed|Secret Heir/.test(t));
});
