// Prose to structure, phase P2: dates, dated memberships from events, and differences (PROSE-TO-STRUCTURE.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptPlan, differences, isSafe, markDates, MemoryFileService, playerVault, rejectMutations, ruleMutations, settleMutations, setProperty, suggestions, Vault, type DateAt, type Found, type Mutation, type Suggestion } from "../src/index.ts";

const T = (name: string) => `_worldbuilder/types/${name}.yaml`;
const CAL = "name: Imperial\nepoch-name: AE\nmonths:\n  - { name: Deepwinter, days: 30 }\n  - { name: Frostmere, days: 30 }\neras:\n  - { name: First Empire, abbr: FE, to: 561 }\n  - { name: Kingdom, abbr: AE, from: 562 }\n";
const TYPES = {
  "_worldbuilder/config.yaml": "default-calendar: imperial\npresent: \"1378\"\n", "_worldbuilder/calendars/imperial.yaml": CAL,
  [T("place")]: "name: Place\nfields:\n  region: { type: link, target: [ region ] }\n", [T("region")]: "extends: place\n", [T("city")]: "extends: place\n",
  [T("event")]: "name: Event\nfields:\n  participants: { type: links, relation: involved }\n",
  [T("character")]: "name: Character\nfields:\n  faction: { type: link, target: [ faction ], relation: member of, kind: member }\n",
  [T("faction")]: "name: Faction\nfields:\n  leader: { type: link, target: [ character ], relation: led by, kind: leads, inverse: true }\n  leaders: { type: links, target: [ character ], relation: led by, kind: leads, inverse: true }\n",
};
const note = (type: string, body = "", props = "") => `---\ntype: ${type}\n${props}---\n${body}\n`;
const event = (year: string, body: string, props = "") => note("event", body, `fc-date: "${year}"\n${props}`);
const WORLD = { ...TYPES, "Ann.md": note("character"), "Bert.md": note("character"), "The Order.md": note("faction"), "Guild.md": note("faction"), "Gull.md": note("city") };
async function load(files: Record<string, string>): Promise<Vault> { const v = new Vault(new MemoryFileService({ ...WORLD, ...files })); await v.load(); return v; }
async function apply(v: Vault, ms: Mutation[]) { assert.ok(ms.length); const r = await v.apply("test", ms); assert.ok(r.ok, r.ok ? "" : r.error); }
const day = (v: Vault, y: string) => { const r = v.calendars.parse(y); assert.ok(!("error" in r)); return r.from; };
const y = (v: Vault, d?: DateAt) => (d ? `${v.calendars.format(d.date.from, d.date.precision)}` : "?");
/** "Ann.faction The Order 1230 AE–1275 AE", leaving out who took part in events. */
const say = (v: Vault, s: Suggestion) => `${v.get(s.note)!.title}.${s.field} ${s.date ? y(v, s.date) : v.get(s.value)!.title}${s.since || s.until ? ` ${y(v, s.since)}–${y(v, s.until)}` : ""}`;
const facts = (v: Vault) => suggestions(v).filter((s) => !s.values);
const reads = async (files: Record<string, string>) => { const v = await load(files); return facts(v).map((s) => say(v, s)).sort(); };
const plan = (v: Vault, s: Suggestion, edit = {}) => acceptPlan(v, [{ s, edit }]);

test("dates are found by the calendar's own names, and other numbers aren't years", async () => {
  const v = await load({});
  const read = (t: string) => { const d: Found[] = []; const text = markDates(v, t, d); return [text, ...d.map((x) => v.calendars.fc(x.date.from, x.date.precision))]; };
  assert.deepEqual(read("In 1254 AE and 253AE."), ["In ⟨0⟩ and ⟨1⟩.", "1254", "0253"]);
  assert.equal(read("In 1254 FE.").length, 1, "that era had ended");
  assert.deepEqual(read("In 253 FE."), ["In ⟨0⟩.", "0253"]);
  assert.deepEqual(read("On 12 Frostmere 1040 AE, or Deepwinter 1041 AE."), ["On ⟨0⟩, or ⟨1⟩.", "1040-02-12", "1041-01"]);
  assert.deepEqual(read("In the year 1185, and the year of 1186 AE."), ["In ⟨0⟩, and ⟨1⟩.", "1185", "1186"]);
  for (const t of ["12,500 AE", "He has 1254 coins.", "253 BPC", "1254 AEons", "in the year 1254 BC"]) assert.equal(read(t).length, 1, t);
});

test("events: joining, leaving and replacing, with the event's date", async () => {
  assert.deepEqual(await reads({ "a.md": event("1230", '"[[Ann]] joins [[The Order]]"'), "b.md": event("1275", "[[Ann]] retires from [[The Order]] due to old age") }), ["Ann.faction The Order 1230 AE–1275 AE"]);
  assert.deepEqual(await reads({ "a.md": event("1230", "[[Ann]] replaces [[Bert]] on [[The Order]]") }), ["Ann.faction The Order 1230 AE–?", "Bert.faction The Order ?–1230 AE"]);
  // an earlier leaving is the end, not the day a successor was found
  assert.deepEqual(await reads({ "a.md": event("1200", "[[Bert]] joined [[The Order]]"), "b.md": event("1229", "[[Bert]] leaves [[The Order]]"), "c.md": event("1230", "[[Ann]] replaces [[Bert]] on [[The Order]]") }), ["Ann.faction The Order 1230 AE–?", "Bert.faction The Order 1200 AE–1229 AE"]);
  assert.deepEqual(await reads({ "a.md": event("1230", "[[Ann]] becomes the leader of [[The Order]].") }), ["The Order.leader Ann 1230 AE–?"]);
  assert.deepEqual(await reads({ "a.md": event("1230", "[[Ann]] leaves [[The Order]] after passing away") }), ["Ann.faction The Order ?–1230 AE", "Ann.fc-end 1230 AE"]);
  // a date in the sentence goes before the event's
  assert.deepEqual(await reads({ "a.md": event("1230", "[[Ann]] joined [[The Order]] in 1228 AE.") }), ["Ann.faction The Order 1228 AE–?"]);
  for (const t of ["[[Ann]] never joined [[The Order]].", "[[Ann]] leaves [[Gull]].", "[[Ann]] asks if [[Bert]] left [[The Order]].", "# A\n# B\n# C\n[[Ann]] left [[The Order]]."]) assert.deepEqual(await reads({ "a.md": event("1230", t) }), [], t);
  assert.deepEqual(await reads({ "a.md": note("event", "[[Ann]] joins [[The Order]]") }), [], "an event without a date says nothing about when");
});

test("years in the text, and lengths that fill in the other end", async () => {
  const ann = (t: string) => reads({ "Ann.md": note("character", t) });
  assert.deepEqual(await ann("She was a member of [[The Order]] for 20 years, joining in 1239 AE and leaving in 1259 AE."), ["Ann.faction The Order 1239 AE–1259 AE"]);
  assert.deepEqual(await ann("She joined [[The Order]] in [[a|1322 AE]]."), ["Ann.faction The Order 1322 AE–?"]);
  assert.deepEqual(await ann("Ann is a member of [[The Order]] since 1322 AE."), ["Ann.faction The Order 1322 AE–?"]);
  assert.deepEqual(await ann("She left [[The Order]] in 1217 AE after passing away."), ["Ann.faction The Order ?–1217 AE", "Ann.fc-end 1217 AE"]);
  const v = await load({ "Ann.md": note("character", "Served on [[The Order]] for 10 years before leaving."), "a.md": event("1300", "[[Ann]] joins [[The Order]]") });
  const [s] = facts(v);
  assert.deepEqual([say(v, s), s.until!.how, s.notices, isSafe(s)], ["Ann.faction The Order 1300 AE–1310 AE", "length", ["worked"], false]);
  assert.deepEqual(facts(await load({ "Ann.md": note("character", "She has served on [[The Order]] for 10 years.") }))[0].since, undefined, "counted back from an unknown day");
});

test("founding, birth and death", async () => {
  const order = (t: string) => reads({ "The Order.md": note("faction", t) }), gull = (t: string) => reads({ "Gull.md": note("city", t) });
  assert.deepEqual(await order("The Order was founded by [[Ann]] and [[Bert]] in 1332 AE."), ["The Order.fc-date 1332 AE"]);
  assert.deepEqual(await order("It is a noble house from [[Gull]] that was founded in 1332 AE."), ["The Order.fc-date 1332 AE"]);
  assert.deepEqual(await order("The guild was disbanded in 1340 AE."), ["The Order.fc-end 1340 AE"]);
  assert.deepEqual(await gull("After the war, Gull was founded in 1322 AE to mine silver."), ["Gull.fc-date 1322 AE"]);
  assert.deepEqual(await gull("The town itself was originally founded somewhere around 1170 AE."), ["Gull.fc-date 1170 AE"]);
  assert.deepEqual(await reads({ "Ann.md": note("character", "Ann was born on a small island in 1200 AE. She died in 1260 AE.") }), ["Ann.fc-date 1200 AE", "Ann.fc-end 1260 AE"]);
  assert.deepEqual(await reads({ "a.md": event("1254", "The [[The Order|Order]] are founded by [[Ann]]"), "b.md": event("1185", "[[Ann]] and [[Bert]] founds [[Gull]]") }), ["Gull.fc-date 1185 AE", "The Order.fc-date 1254 AE"]);
  // something else was built
  for (const t of ["A large wall was constructed in 1194 AE.", "Another wall was built in 1280 AE.", "The kingdom was founded in 1100 AE.", "Gull was never destroyed in 1100 AE.", "Gull was made the capital in 1169 AE."]) assert.deepEqual(await gull(t), [], t);
});

test("a date read from an event's note goes from the list once it is accepted, and from a trashed note", async () => {
  const v = await load({ "a.md": event("1230", "[[Ann]] leaves [[The Order]] after passing away"), "b.md": event("1185", "[[Bert]] founds [[Gull]]") });
  const dated = () => facts(v).filter((s) => s.date);
  assert.equal(dated().length, 2);
  await apply(v, plan(v, dated().find((s) => s.field === "fc-end")!).mutations);
  assert.deepEqual(dated().map((s) => say(v, s)), ["Gull.fc-date 1185 AE"]);
  await apply(v, [{ kind: "setProperty", path: "Gull.md", key: "fc-date", value: "1190" }]);
  assert.deepEqual([dated().length, differences(v).length], [0, 1]);
  await apply(v, [{ kind: "trash", path: "Gull.md" }]);
  assert.deepEqual([dated().length, differences(v).length], [0, 0]);
});

test("accepting writes both years beside each other, and boards see them at the right time", async () => {
  const files = { "Ann.md": note("character", "", "rank: x\n"), "a.md": event("1230", "[[Ann]] replaces [[Bert]] on [[The Order]]"), "b.md": event("1275", "[[Ann]] leaves [[The Order]]") };
  const v = await load(files), before = v.get("Ann.md")!.text, s = facts(v).find((x) => x.note === "Ann.md")!;
  assert.ok(isSafe(s));
  await apply(v, plan(v, s).mutations);
  assert.equal(v.get("Ann.md")!.text, '---\ntype: character\nrank: x\nfaction@1230: "[[The Order]]"\nfaction@1275:\n---\n\n');
  const at = (d: string) => v.relationGraph(day(v, d)).of("Ann.md").filter((r) => r.rel.kind === "member").length;
  assert.deepEqual(["1229", "1245", "1280"].map(at), [0, 1, 0]);
  assert.ok(!facts(v).some((x) => x.note === "Ann.md"));
  assert.deepEqual(differences(v), []);
  await v.undo();
  assert.equal(v.get("Ann.md")!.text, before);
});

test("changing sides: the next begins in the year the last ended, in one go and in any order", async () => {
  const v = await load({ "a.md": event("1200", "[[Ann]] joins [[The Order]]"), "b.md": event("1240", "[[Ann]] leaves [[The Order]]"), "c.md": event("1240", "[[Ann]] joins [[Guild]]") });
  const l = facts(v);
  await apply(v, acceptPlan(v, l.reverse().map((s) => ({ s }))).mutations);
  const d = v.get("Ann.md")!.data;
  assert.deepEqual([d["faction@1200"], d["faction@1240"]], ["[[The Order]]", "[[Guild]]"]);
  // a third in the middle doesn't fit
  const w = await load({ "Ann.md": note("character", "", 'faction@1200: "[[Guild]]"\nfaction@1300:\n'), "a.md": event("1230", "[[Ann]] joins [[The Order]]"), "b.md": event("1240", "[[Ann]] leaves [[The Order]]") });
  assert.match(plan(w, facts(w)[0]).error!, /has faction Guild at that time/);
});

test("a value without a year: it gets the known years, or says since when it held", async () => {
  const v = await load({ "Ann.md": note("character", "", 'faction: "[[The Order]]"\n'), "a.md": event("1230", "[[Ann]] joins [[The Order]]") });
  const [s] = facts(v);
  assert.deepEqual([s.state, isSafe(s)], ["undated", false]);
  await apply(v, plan(v, s).mutations);
  assert.equal(v.get("Ann.md")!.text, '---\ntype: character\nfaction@1230: "[[The Order]]"\n---\n\n');
  const w = await load({ "Ann.md": note("character", "", 'faction: "[[Guild]]"\n'), "a.md": event("1230", "[[Ann]] joins [[The Order]]") });
  const [t] = facts(w);
  assert.equal(t.state, "differs");
  assert.match(plan(w, t).error!, /Say since when/);
  await apply(w, plan(w, t, { oldSince: "1200" }).mutations);
  assert.deepEqual(Object.entries(w.get("Ann.md")!.data).slice(1), [["faction@1200", "[[Guild]]"], ["faction@1230", "[[The Order]]"]]);
});

test("lists keep the others at every date", async () => {
  const v = await load({ "The Order.md": note("faction", "", 'leaders@1200: ["[[Bert]]"]\nleaders@1250:\n'), "a.md": event("1230", "[[Ann]] becomes leader of [[The Order]]") });
  const p = plan(v, facts(v)[0], { until: "1260" });
  assert.equal(p.error, undefined);
  await apply(v, p.mutations);
  const d = v.get("The Order.md")!.data;
  assert.deepEqual([d["leaders@1200"], d["leaders@1230"], d["leaders@1250"], d["leaders@1260"]], [["[[Bert]]"], ["[[Bert]]", "[[Ann]]"], ["[[Ann]]"], null]);
});

test("who took part in an event is one suggestion, from links only", async () => {
  const v = await load({ "a.md": event("1230", "[[Ann]] meets Bert and [[The Order]] in [[Gull]]."), "b.md": event("1231", "[[Bert]] waits for [[Ann]].", 'participants: [ "[[Ann]]" ]\n') });
  const l = suggestions(v);
  assert.deepEqual(l.map((s) => [s.note, s.state, s.values]), [["a.md", "new", ["Ann.md", "The Order.md"]], ["b.md", "adds", ["Bert.md"]]]);
  await apply(v, acceptPlan(v, [{ s: l[0], edit: { values: ["Ann.md"] } }, { s: l[1] }]).mutations);
  assert.deepEqual([v.get("a.md")!.data.participants, v.get("b.md")!.data.participants], [["[[Ann]]"], ["[[Ann]]", "[[Bert]]"]]);
  // the rest is still open, until it is turned down
  await apply(v, rejectMutations(v, suggestions(v), true));
  assert.deepEqual(suggestions(v), []);
  await apply(v, ruleMutations(v, "participants", false));
  assert.deepEqual(suggestions(v, { rejected: true }), []);
});

test("differences: links, file names, properties, stated lengths and held years", async () => {
  const v = await load({
    "Ann.md": note("character", "In [[1370 AE - Fall|1270 AE]] she fell. She was a member of [[The Order]] for over 50 years.", 'faction@1200: "[[Guild]]"\n'),
    "1370 AE - Fall.md": event("1370", "It fell."), "1371 AE - Late.md": event("1372", "[[Ann]] joined [[Guild]] in 1210 AE."),
    "x.md": event("1230", "[[Ann]] joins [[The Order]]"), "z.md": event("1260", "[[Ann]] leaves [[The Order]]"),
    "Gull.md": note("city", "Gull was founded in 1181 AE.", "fc-date: \"1190\"\n"),
  });
  const l = differences(v);
  assert.deepEqual(l.map((d) => d.message).sort(), [
    "The file name says 1371 AE, and fc-date says 1372 AE.", "The link says 1270 AE, and the event is dated 1370 AE.",
    "The text says 1181 AE, and fc-date of Gull says 1190 AE.", "The text says more than 50 years, and the dates make it 30 (1230 AE to 1260 AE).".replace(/ AE/g, ""),
    "This gives 1210 AE, and Ann has faction@1200.",
  ]);
  assert.equal(l.find((d) => d.message.startsWith("The link"))!.other, "1370 AE - Fall.md");
  await apply(v, settleMutations(v, l[0], true));
  assert.equal(differences(v).length, l.length - 1);
  assert.equal(differences(v, { rejected: true }).length, 1);
  await apply(v, settleMutations(v, l[0], false));
  assert.equal(differences(v).length, l.length);
  assert.deepEqual(differences(await playerVault(v, {})), []);
});

test("two beginnings: the event counts, neither is ticked, and it is listed", async () => {
  const v = await load({ "Ann.md": note("character", "She joined [[The Order]] in 1240 AE."), "a.md": event("1230", "[[Ann]] joins [[The Order]]") });
  const [s] = facts(v);
  assert.deepEqual([say(v, s), s.notices], ["Ann.faction The Order 1230 AE–?", ["dates"]]);
  assert.equal(differences(v).length, 1);
});

test("a secret event is flagged, and a death can't come before the birth", async () => {
  const v = await load({ "a.md": event("1230", "[[Ann]] joins [[The Order]]", "secret: true\n"), "Bert.md": note("character", "He died in 1200 AE.", "fc-date: \"1210\"\n") });
  assert.deepEqual(facts(v).map((s) => [say(v, s), s.notices]), [["Bert.fc-end 1200 AE", []], ["Ann.faction The Order 1230 AE–?", ["secret"]]]);
  assert.match(plan(v, facts(v)[0]).error!, /end before it begins/);
});

test("a new dated value goes beside its siblings, by date", () => {
  const t = '---\nfaction@1200: "[[A]]"\nfaction@1300:\nrank: x\n---\n';
  assert.equal(setProperty(t, "faction@1250", "b"), '---\nfaction@1200: "[[A]]"\nfaction@1250: b\nfaction@1300:\nrank: x\n---\n');
});
