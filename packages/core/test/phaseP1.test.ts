// Prose to structure, phase P1: sentences, names, rules, rejections and accepting (PROSE-TO-STRUCTURE.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptPlan, isSafe, MemoryFileService, parseProse, playerFiles, playerVault, PROSE_PATH, rejectMutations, ruleMutations, secretPlan, sentencesOf, sentenceHash,
  splitSentences, suggestions, Vault, whenOf, type Mutation, type Suggestion,
} from "../src/index.ts";

const T = (name: string) => `_worldbuilder/types/${name}.yaml`;
const TYPES = {
  [T("place")]: "name: Place\nfields:\n  region: { type: link, target: [ region ], relation: located in }\n",
  [T("region")]: "extends: place\nfields:\n  ruler: { type: link, target: [ character, faction ], relation: ruled by }\n",
  [T("city")]: "extends: place\n",
  [T("event")]: "name: Event\n",
  [T("character")]: "name: Character\nfields:\n  faction: { type: link, target: [ faction ], relation: member of, kind: member }\n  home: { type: link, target: [ place ], relation: lives in }\n",
  [T("faction")]: "name: Faction\nfields:\n  leader: { type: link, target: [ character ], relation: led by, kind: leads, inverse: true }\n  region: { type: link, target: [ region ], relation: based in }\n  base_of_operations: { type: link, target: [ place ], relation: based in }\n",
};
const note = (type: string, body = "", props = "") => `---\ntype: ${type}\n${props}---\n${body}\n`;
const WORLD = {
  ...TYPES,
  "Ann Reed.md": note("character"), "Master Bo Finch.md": note("character"), "The Order.md": note("faction"), "Iron Guild.md": note("faction"),
  "Gull, City of Gold.md": note("city"), "Norland Overview.md": note("region"),
};
async function load(files: Record<string, string>): Promise<Vault> { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; }
async function apply(v: Vault, ms: Mutation[]) { assert.ok(ms.length); const r = await v.apply("test", ms); assert.ok(r.ok, r.ok ? "" : r.error); return r; }
const say = (v: Vault, s: Suggestion) => `${v.get(s.note)!.title}.${s.field || "?" + s.fields[0]} = ${v.get(s.value)!.title}`;
/** What a body in Ann's note (or another's) suggests: "Ann Reed.faction = The Order now". */
async function reads(body: string, path = "Ann Reed.md", more: Record<string, string> = {}): Promise<string[]> {
  const type = path in WORLD ? /type: (\S+)/.exec((WORLD as Record<string, string>)[path])![1] : "character";
  const v = await load({ ...WORLD, [path]: note(type, body), ...more });
  return suggestions(v).map((s) => `${say(v, s)} ${s.when}`);
}

test("sentences: links stay whole, abbreviations don't end one, and only prose is read", async () => {
  assert.deepEqual(splitSentences("He met [[Dr. No. Two]]. [[Gull]] fell! St. Ives stood. it went on.").map((s) => s.text), ["He met [[Dr. No. Two]].", "[[Gull]] fell!", "St. Ives stood. it went on."]);
  const body = [
    "# Head", "First one. Second one.", "", "| a | Table here. |", "```", "Code here.", "```", "%% Hidden here. %%Seen here.", "> [!infobox]", "> Box here.", "",
    "- [ ] An item", "> [!secret]", "> Whispered here.", "", "Born in ???.", "This long line is wrapped by hand, so it goes on for more than sixty", "characters below.",
  ].join("\r\n");
  const v = await load({ "A.md": `---\ntype: x\ndescription: "First **one**. Told here."\n---\n${body}` });
  const s = sentencesOf(v, v.get("A.md")!);
  assert.deepEqual(s.map((x) => [x.plain, x.line ?? x.property, x.secret]), [
    ["First one.", 2, false], ["Second one.", 2, false], ["Seen here.", 8, false], ["An item", 12, false], ["Whispered here.", 14, true],
    ["This long line is wrapped by hand, so it goes on for more than sixty characters below.", 17, false], ["Told here.", "description", false],
  ]);
});

test("a sentence keeps its hash when a name is linked or a comma moves, and not when its words change", () => {
  assert.equal(sentenceHash("Ann, of The Order."), sentenceHash("ann of the order"));
  assert.notEqual(sentenceHash("Ann of The Order."), sentenceHash("Ann left The Order."));
});

test("rules: each finds its fact, from either side, by link or by name", async () => {
  const cases: [string, string, string[]][] = [
    ["Ann Reed.md", "Member of [[The Order]].", ["Ann Reed.faction = The Order now"]],
    ["Ann Reed.md", "Ann is one of the younger members of the [[The Order|Order]].", ["Ann Reed.faction = The Order now"]],
    ["Ann Reed.md", "Leader of [[The Order]].", ["The Order.leader = Ann Reed now"]],
    ["Ann Reed.md", "She rules [[Norland Overview|Norland]].", ["Norland Overview.ruler = Ann Reed now"]],
    ["Ann Reed.md", "She lives in the old town of Gull.", ["Ann Reed.home = Gull, City of Gold now"]],
    ["The Order.md", "Currently led by Bo Finch, a mage.", ["The Order.leader = Master Bo Finch now"]],
    ["The Order.md", "The Order is based in Gull.", ["The Order.base_of_operations = Gull, City of Gold now"]],
    ["The Order.md", "It is a noble house from [[Norland Overview|Norland]].", ["The Order.region = Norland Overview now"]],
    ["Gull, City of Gold.md", "[[Ann Reed]] leads [[Iron Guild]].", ["Iron Guild.leader = Ann Reed now"]],
  ];
  for (const [path, body, want] of cases) assert.deepEqual(await reads(body, path), want, body);
});

test("where someone is from is never their home: without a field for it, the suggestion says so", async () => {
  assert.deepEqual(await reads("A dwarf from Gull, known for her craft."), ["Ann Reed.?origin = Gull, City of Gold now"]);
  assert.deepEqual(await reads("She was born in the town of Gull."), ["Ann Reed.?origin = Gull, City of Gold now"]);
  const v = await load({ ...WORLD, [T("character")]: TYPES[T("character")] + "  origin: { type: link, target: [ place ], relation: from }\n", "Ann Reed.md": note("character", "Ann was born in [[Gull, City of Gold|Gull]].") });
  const [s] = suggestions(v);
  assert.deepEqual([say(v, s), s.state, isSafe(s)], ["Ann Reed.origin = Gull, City of Gold", "new", true]);
});

test("nothing is suggested from denials, questions, plans, parts, other subjects or the wrong type", async () => {
  for (const [path, body] of [
    ["Ann Reed.md", "Ann never joined [[The Order]]."],
    ["Ann Reed.md", "Is Ann a member of [[The Order]]?"],
    ["Ann Reed.md", "Ann wants to be the leader of [[The Order]]."],
    ["Ann Reed.md", "Member of [[Gull, City of Gold]]."],
    ["Ann Reed.md", "Her brother is a member of [[The Order]]."],
    ["Ann Reed.md", "The river is long. A letter arrived, from a member of [[The Order]]."],
    ["Ann Reed.md", "Leader of the [[The Order#Third Company|Third Company]]."],
    ["Ann Reed.md", "She met [[Master Bo Finch]]. He is a member of [[The Order]]."],
    ["The Order.md", "A smaller branch operates out of Gull."],
    ["The Order.md", "They meet in the Hall, located in Gull."],
    ["Norland Overview.md", "The north belongs to [[Gull, City of Gold|Gull]]. It is ruled by [[Ann Reed]]."],
  ]) assert.deepEqual(await reads(body, path), [], body);
});

test("a name inside a longer one isn't that name", async () => {
  const guild = { "Guild.md": note("faction") };
  assert.deepEqual(await reads("She is a member of the Thieves Guild.", "Ann Reed.md", guild), []);
  assert.deepEqual(await reads("She lives in Gull Bay."), []);
  assert.deepEqual(await reads("She is a member of the Guild. Ann lives in Gull.", "Ann Reed.md", guild), ["Ann Reed.faction = Guild now", "Ann Reed.home = Gull, City of Gold now"]);
  assert.deepEqual(await reads("The Order is led by Master Bo Finch.", "The Order.md"), ["The Order.leader = Master Bo Finch now"]);
});

test("he and she: followed while they can only mean the note itself", async () => {
  const mine = ["Ann Reed.faction = The Order now"];
  assert.deepEqual(await reads("Ann is a priest. She was taught by [[Master Bo Finch]]. She is stern. She is a member of [[The Order]]."), mine);
  assert.deepEqual(await reads("As [[Master Bo Finch]] relaxed the law, Ann was allowed to work. She is the newest member of [[The Order]]."), mine);
  assert.deepEqual(await reads("When [[Master Bo Finch]] arrived, he was tired. He is a member of [[The Order]]."), []);
  assert.deepEqual(await reads("She was taught by [[Master Bo Finch]]. [[Master Bo Finch]] was old. She is a member of [[The Order]]."), []);
});

test("a name two notes share is taken only when one of them fits", async () => {
  const two = { "Bo Finch.md": note("character"), "Gull.md": note("faction") };
  assert.deepEqual(await reads("The Order is led by Bo Finch.", "The Order.md", two), []);
  assert.deepEqual(await reads("The Order is based in Gull.", "The Order.md", two), ["The Order.base_of_operations = Gull, City of Gold now"]);
});

test("now, past and unknown", async () => {
  const cases: [string, string][] = [
    ["Ann is a member of [[The Order]].", "now"], ["She has served on [[The Order]] for over 30 years.", "now"], ["The newest member of [[The Order]], Ann was appointed last year.", "now"],
    ["A former member of [[The Order]].", "past"], ["Served on [[The Order]] for 20 years before being expelled.", "past"], ["She was a member of [[The Order]] until the war.", "past"],
    ["She served on [[The Order]].", "unknown"], ["She joined [[The Order]] years ago.", "unknown"], ["An original member of [[The Order]].", "unknown"], ["She was a mage and a respected member of [[The Order]].", "unknown"],
  ];
  for (const [body, when] of cases) assert.deepEqual(await reads(body), [`Ann Reed.faction = The Order ${when}`], body);
  // what one sentence leaves open, another settles
  assert.deepEqual(await reads("An original member of [[The Order]].\n\nShe served on [[The Order]] before leaving in anger."), ["Ann Reed.faction = The Order past"]);
  assert.equal(whenOf("⟦0⟧ is led by ⟦1⟧", 7, "led by"), "now");
  // the dead hold nothing now
  const v = await load({ ...WORLD, "_worldbuilder/config.yaml": "present: 1300-01-01\n", "Ann Reed.md": note("character", "Member of [[The Order]].", "fc-end: \"1200\"\n") });
  assert.equal(suggestions(v)[0].when, "past");
});

test("one fact said four times is one suggestion; what a property holds isn't shown; doubts are named", async () => {
  const v = await load({
    ...WORLD, "Ann Reed.md": note("character", "Ann is the leader of [[The Order]].\n\nIt is thought that nobody knows."), "Master Bo Finch.md": note("character", "It is said nothing.", "faction: \"[[Iron Guild]]\"\n"),
    "The Order.md": note("faction", "The Order is led by Ann Reed.\n\n[[Master Bo Finch]] might be a member of [[The Order]]."), "Gull, City of Gold.md": note("city", "[[Master Bo Finch]] is a member of [[Iron Guild]]."),
  });
  const l = suggestions(v);
  assert.deepEqual(l.map((s) => [say(v, s), s.state, s.sources.length, s.notices]), [["The Order.leader = Ann Reed", "new", 2, []], ["Master Bo Finch.faction = The Order", "differs", 1, ["hedged"]]]);
  assert.equal(l[1].current, "Iron Guild");
  assert.deepEqual(l.map(isSafe), [true, false]);
  // a dated value counts too, and so does a relationship note
  const dated = await load({ ...WORLD, "Ann Reed.md": note("character", "Member of [[The Order]].", "faction@1200: \"[[The Order]]\"\n") });
  assert.deepEqual(suggestions(dated), []);
});

test("two leaders for a field that holds one: neither is safe, and events aren't read as facts about now", async () => {
  const v = await load({ ...WORLD, "Ann Reed.md": note("character", "Leader of [[The Order]]."), "Master Bo Finch.md": note("character", "Leader of [[The Order]]."), "1200 Joining.md": note("event", "[[Ann Reed]] joined [[Iron Guild]].") });
  assert.deepEqual(suggestions(v).map((s) => [say(v, s), s.notices]), [["The Order.leader = Ann Reed", ["several"]], ["The Order.leader = Master Bo Finch", ["several"]]]);
});

test("a part with a note of its own is that note; without one, it is asked about", async () => {
  const files = { ...WORLD, "Ann Reed.md": note("character", "Member of [[The Order#The Council|The Order Council]].") };
  const [s] = suggestions(await load(files));
  assert.deepEqual([s.part, s.notices, isSafe(s)], ["The Council", ["part"], false]);
  const v = await load({ ...files, "The Council.md": note("faction") });
  assert.deepEqual(suggestions(v).map((x) => [say(v, x), isSafe(x)]), [["Ann Reed.faction = The Council", true]]);
});

test("accepting several is one step, and undo gives back identical files", async () => {
  const files = { ...WORLD, "Ann Reed.md": note("character", "Member of [[The Order]].", "# mine\nrank: 'x'   # keep\n"), "The Order.md": note("faction", "Based in Gull. Led by Bo Finch.") };
  const v = await load(files), l = suggestions(v);
  assert.equal(l.length, 3);
  const p = acceptPlan(v, l.map((s) => ({ s })));
  assert.equal(p.error, undefined);
  assert.deepEqual(p.lines.map((x) => `${x.key}: ${x.after}`).sort(), ["base_of_operations: Gull, City of Gold", "faction: The Order", "leader: Master Bo Finch"]);
  await apply(v, p.mutations);
  assert.equal(v.get("Ann Reed.md")!.data.faction, "[[The Order]]");
  assert.deepEqual(suggestions(v), []);
  await v.undo();
  for (const k of ["Ann Reed.md", "The Order.md"] as const) assert.equal(v.get(k)!.text, files[k]);
  // what changed meanwhile isn't overwritten
  await apply(v, [{ kind: "setProperty", path: "Ann Reed.md", key: "faction", value: "[[Iron Guild]]" }]);
  assert.match(acceptPlan(v, l.map((s) => ({ s }))).error!, /already has faction: Iron Guild/);
});

test("the past needs both years, and shows at the right dates", async () => {
  const v = await load({ ...WORLD, "Ann Reed.md": note("character", "Served on [[The Order]] for 20 years before leaving.") });
  const [s] = suggestions(v), plan = (since?: string, until?: string) => acceptPlan(v, [{ s, edit: { since, until } }]);
  assert.match(plan().error!, /both years/);
  assert.match(plan("1239").error!, /both years/);
  assert.match(plan(undefined, "1259").error!, /When did it begin/);
  assert.match(plan("1259", "1239").error!, /ends before/);
  assert.ok(plan("soon", "1259").error);
  await apply(v, plan("1239", "1259").mutations);
  const day = (y: string) => { const r = v.calendars.parse(y); assert.ok(!("error" in r)); return r.from; };
  assert.deepEqual(["1200", "1245", "1260"].map((y) => v.relationGraph(day(y)).of("Ann Reed.md").length), [0, 1, 0]);
  assert.deepEqual(suggestions(v), []);
  // a year beside a plain value would hide it
  const w = await load({ ...WORLD, "Ann Reed.md": note("character", "Ann joined [[The Order]].", "faction: \"[[Iron Guild]]\"\n") });
  assert.match(acceptPlan(w, [{ s: suggestions(w)[0], edit: { since: "1239" } }]).error!, /no longer count/);
});

test("a rejection stays until the words change, and keeps the file's comments", async () => {
  const v = await load({ ...WORLD, "Ann Reed.md": note("character", "Member of The Order."), [PROSE_PATH]: "# mine\ntitles: [ Master ] # why\n" });
  await apply(v, rejectMutations(v, suggestions(v), true));
  assert.deepEqual(suggestions(v), []);
  assert.equal(suggestions(v, { rejected: true }).length, 1);
  assert.match(v.fileText(PROSE_PATH)!, /# mine\ntitles: \[ Master \] # why\nrejected:\n {2}- \{ note: Ann Reed, field: faction, value: The Order, said: \[ s[0-9a-f]{8} \] \}/);
  const again = await load({ ...WORLD, "Ann Reed.md": note("character", "Member of [[The Order]]!"), [PROSE_PATH]: v.fileText(PROSE_PATH)! });
  assert.deepEqual(suggestions(again), [], "linking the name isn't a new sentence");
  const rewritten = await load({ ...WORLD, "Ann Reed.md": note("character", "A proud member of [[The Order]]."), [PROSE_PATH]: v.fileText(PROSE_PATH)! });
  assert.equal(suggestions(rewritten).length, 1);
  await apply(v, rejectMutations(v, suggestions(v, { rejected: true }), false));
  assert.equal(suggestions(v).length, 1);
  await apply(v, ruleMutations(v, "member", false));
  assert.deepEqual([suggestions(v).length, v.prose.off], [0, ["member"]]);
  await apply(v, ruleMutations(v, "member", true));
  assert.equal(suggestions(v).length, 1);
  assert.equal(parseProse("rejected: [ 3 ]").errors.length, 1);
  const broken = await load({ ...WORLD, "Ann Reed.md": note("character", "Member of The Order."), [PROSE_PATH]: "off: [ a" });
  assert.deepEqual(rejectMutations(broken, suggestions(broken), true), []);
});

test("secrets: GM-only text is flagged, prose.yaml never reaches players, and a player vault suggests nothing", async () => {
  const v = await load({
    ...WORLD, "Ann Reed.md": note("character", "> [!secret]\n> Ann is a member of [[Hidden Cult]]."), "Hidden Cult.md": note("faction", "Led by Bo Finch.", "secret: true\n"),
    "Plot.md": note("lore", "[[Master Bo Finch]] is a member of [[The Order]].", "secret: true\n"),
    [PROSE_PATH]: "rejected: [ { note: Hidden Cult, field: leader, value: Ann Reed, said: [ s1 ] } ]\n",
  });
  const l = suggestions(v), by = (x: string) => l.find((s) => say(v, s) === x)!;
  assert.deepEqual(by("Ann Reed.faction = Hidden Cult").notices, ["secret"]);
  assert.deepEqual(by("Master Bo Finch.faction = The Order").notices, ["secret"]);
  assert.ok(!by("Hidden Cult.leader = Master Bo Finch").notices.includes("secret"), "a GM-only note may say it");
  const { files } = playerFiles(v, {});
  assert.ok(!files.has(PROSE_PATH));
  assert.ok(![...files.values()].some((t) => t.includes("Hidden Cult")));
  assert.deepEqual(suggestions(await playerVault(v, {})), []);
  // kept secret: a relationship note only the GM has, after which it isn't suggested again
  const p = secretPlan(v, by("Ann Reed.faction = Hidden Cult"));
  assert.equal(p.error, undefined);
  await apply(v, p.mutations);
  assert.ok(!suggestions(v).some((s) => say(v, s) === "Ann Reed.faction = Hidden Cult"));
  assert.ok(![...playerFiles(v, {}).files.values()].some((t) => t.includes("Hidden Cult")));
});

test("lists: two additions both arrive", async () => {
  const v = await load({ ...WORLD, [T("faction")]: "name: Faction\nfields:\n  leaders: { type: links, target: [ character ], relation: led by }\n", "Ann Reed.md": note("character", "Leader of [[The Order]]."), "Master Bo Finch.md": note("character", "Leader of [[The Order]].") });
  const l = suggestions(v);
  assert.ok(l.every(isSafe));
  await apply(v, acceptPlan(v, l.map((s) => ({ s }))).mutations);
  assert.deepEqual(v.get("The Order.md")!.data.leaders, ["[[Ann Reed]]", "[[Master Bo Finch]]"]);
});
