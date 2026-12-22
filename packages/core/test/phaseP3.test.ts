// Prose to structure, phase P3: names to link, and found values for empty fields (PROSE-TO-STRUCTURE.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { foundFor, isPlainYes, leaveNameMutations, linkPlan, MemoryFileService, namesToLink, playerVault, splitNote, Vault, type Mutation, type NameToLink } from "../src/index.ts";

const T = (name: string) => `_worldbuilder/types/${name}.yaml`;
const TYPES = {
  [T("place")]: "name: Place\n", [T("city")]: "extends: place\n", [T("biome")]: "extends: place\n", [T("map")]: "name: Map\n",
  [T("character")]: "name: Character\nfields:\n  faction: { type: link, target: [ faction ], relation: member of, kind: member }\n",
  [T("faction")]: "name: Faction\n",
};
const note = (type: string, body = "", props = "") => `---\ntype: ${type}\n${props}---\n${body}\n`;
const WORLD = { ...TYPES, "Ann Reed.md": note("character"), "Iron Guild.md": note("faction"), "Gull, City of Gold.md": note("city"), "Mountain.md": note("biome"), "Lore.md": note("note") };
async function load(files: Record<string, string>): Promise<Vault> { const v = new Vault(new MemoryFileService({ ...WORLD, ...files })); await v.load(); return v; }
async function apply(v: Vault, ms: Mutation[]) { assert.ok(ms.length); const r = await v.apply("test", ms); assert.ok(r.ok, r.ok ? "" : r.error); }
const all = (v: Vault, l = namesToLink(v)) => linkPlan(v, l.map((x) => ({ x })));
const say = (x: NameToLink) => `${x.note} ${x.text} > ${x.targets.join(" or ")}`;

test("one row per pair, for names that aren't linked in the note yet", async () => {
  const v = await load({ "A.md": note("note", "Ann Reed came to Gull. Later Ann Reed left.\n\nThe Iron Guild, [[Iron Guild]]."), "Ann Reed.md": note("character", "Ann Reed is tall.") });
  const l = namesToLink(v);
  assert.deepEqual(l.map(say), ["A.md Ann Reed > Ann Reed.md", "A.md Gull > Gull, City of Gold.md"]);
  assert.deepEqual([l[0].count, l[0].line, l[1].count], [2, 1, 1]);
});

test("not from maps, code, links, comments, headings or longer names, and not for a word like Mountain", async () => {
  const v = await load({
    "M.md": note("map", "Gull is here."),
    "A.md": note("note", "# Gull\n`Gull` and %%Gull%% and [Gull](http://x.y).\n\nMountain - a hill.\n\nThe old Gull Bay and the Rusty Iron Guild.\n\n```\nGull\n```\nA gull flew."),
  });
  assert.deepEqual(namesToLink(v), []);
});

test("linking changes the name and nothing else, in the right place", async () => {
  const body = "`Gull` is code. In Gull Bay, or in Gull, she met\nAnn Reed, **Iron Guild** and more of them who went on for long.\n\nGull again.";
  const v = await load({ "A.md": `---\r\ntype: note\r\nodd:   'kept'  # so\r\n---\r\n${body.replace(/\n/g, "\r\n")}` });
  const before = v.get("A.md")!.text, p = all(v);
  assert.equal(p.error, undefined);
  assert.equal(p.mutations.length, 1);
  await apply(v, p.mutations);
  assert.equal(v.get("A.md")!.text, before.replace("or in Gull,", "or in [[Gull, City of Gold|Gull]],").replace("Ann Reed", "[[Ann Reed]]").replace("Iron Guild", "[[Iron Guild]]"));
  assert.deepEqual(namesToLink(v), []);
  await v.undo();
  assert.equal(v.get("A.md")!.text, before);
});

test("a name broken over two lines isn't offered, unless it is whole further on", async () => {
  const long = "This is a line that is long enough to be wrapped by hand, by Ann\nReed of the guild.";
  assert.deepEqual(namesToLink(await load({ "A.md": note("note", long) })), []);
  assert.deepEqual(namesToLink(await load({ "A.md": note("note", long + "\n\nThen Ann Reed left.") })).map((x) => x.line), [4]);
});

test("a description is linked too, after the body", async () => {
  const v = await load({ "A.md": note("note", "", "description: Ann Reed's home, near Gull\n"), "B.md": note("note", "Here is Gull.", "description: Gull is far\n") });
  const l = namesToLink(v);
  assert.deepEqual(l.map((x) => [x.note, x.text, x.property ?? x.line]), [["A.md", "Ann Reed", "description"], ["A.md", "Gull", "description"], ["B.md", "Gull", 1]]);
  await apply(v, all(v).mutations);
  assert.equal(v.get("A.md")!.data.description, "[[Ann Reed]]'s home, near [[Gull, City of Gold|Gull]]");
  assert.equal(v.get("B.md")!.data.description, "Gull is far");
  assert.deepEqual(namesToLink(v), []);
});

test("a name two notes share is a choice, and gone once either is linked", async () => {
  const more = { "x/Bo Finch.md": note("character"), "y/Bo Finch.md": note("character") };
  const v = await load({ ...more, "A.md": note("note", "Bo Finch sang.") });
  const [x] = namesToLink(v);
  assert.deepEqual(x.targets, ["x/Bo Finch.md", "y/Bo Finch.md"]);
  assert.match(linkPlan(v, [{ x }]).error!, /Which Bo Finch/);
  await apply(v, linkPlan(v, [{ x, to: "y/Bo Finch.md" }]).mutations);
  assert.equal(splitNote(v.get("A.md")!.text).body.trim(), "[[y/Bo Finch|Bo Finch]] sang.");
  assert.deepEqual(namesToLink(v), []);
});

test("left as text: gone until a new sentence has the name, and restored", async () => {
  const v = await load({ "A.md": note("note", "Gull shone.") });
  const [x] = namesToLink(v);
  await apply(v, leaveNameMutations(v, x, true));
  assert.deepEqual([namesToLink(v).length, namesToLink(v, { rejected: true }).length], [0, 1]);
  await apply(v, leaveNameMutations(v, x, false));
  assert.equal(namesToLink(v).length, 1);
  await apply(v, leaveNameMutations(v, x, true));
  const b = splitNote(v.get("A.md")!.text).body;
  await apply(v, [{ kind: "setBody", path: "A.md", body: b + "\nThey sailed to Gull.\n", baseBody: b }]);
  assert.equal(namesToLink(v).length, 1);
});

test("a list that went stale links the right place or nothing", async () => {
  const v = await load({ "A.md": note("note", "Gull shone.") });
  const old = namesToLink(v), b = splitNote(v.get("A.md")!.text).body;
  await apply(v, [{ kind: "setBody", path: "A.md", body: "At night " + b, baseBody: b }]);
  await apply(v, all(v, old).mutations);
  assert.equal(splitNote(v.get("A.md")!.text).body.trim(), "At night [[Gull, City of Gold|Gull]] shone.");
  assert.match(all(v, old).error!, /no longer names Gull/);
});

test("a GM-only note named in public text is flagged, and players get no list", async () => {
  const v = await load({ "Ann Reed.md": note("character", "", "secret: true\n"), "A.md": note("note", "Ann Reed and Gull.") });
  assert.deepEqual(namesToLink(v).map((x) => [x.text, x.secret]), [["Ann Reed", true], ["Gull", false]]);
  assert.deepEqual(namesToLink(await playerVault(v, {})), []);
});

test("found values for an empty field, the plain yes first", async () => {
  const v = await load({ "Ann Reed.md": note("character", "Member of the [[Iron Guild]]."), "Bo Finch.md": note("character", "Former member of the [[Iron Guild]]."), "Cy Dell.md": note("character", "Member of the [[Iron Guild]].", 'faction: "[[Iron Guild]]"\n') });
  const f = (p: string) => foundFor(v, p, ["faction"]).map((s) => [s.value, isPlainYes(s)]);
  assert.deepEqual([f("Ann Reed.md"), f("Bo Finch.md"), f("Cy Dell.md"), foundFor(v, "Ann Reed.md", ["home"])], [[["Iron Guild.md", true]], [["Iron Guild.md", false]], [], []]);
});
