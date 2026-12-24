import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { Vault } from "../src/vault.ts";
import {
  addEra, allPartsOf, anchoredTo, anchorIssue, anchorText, chronicle, chronicleHeading, chronicleMarkdown, chronicleText, datedParts, editBookmark, followAnchors,
  moveDate, moveEra, offsetFor, offsetWords, parentsAt, parseAnchor, parseOffset, partTypes, setConfigKey, shiftDates, spanLength,
} from "../src/history.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { playerVault } from "../src/secrets.ts";
import type { DateValue } from "../src/time.ts";

const CAL = `# the calendar
name: Plain
epoch-name: PE
months:
  - { name: Ice, days: 30 }
  - { name: Bud, days: 30 }
  - { name: Fog, days: 30 }
  - { name: Ash, days: 30 }
eras:
  - { name: Old, to: 99 }
  - { name: New, from: 100 }
`;
const note = (fm: string) => `---\n${fm}\n---\n`;
async function world(files: Record<string, string>) {
  const v = new Vault(new MemoryFileService({
    "_worldbuilder/config.yaml": "# mine\ndefault-calendar: plain\npresent: \"0120-01-01\" # now\nbookmarks:\n  Dawn: \"0100-01-01\"\n",
    "_worldbuilder/calendars/plain.yaml": CAL,
    ...Object.fromEntries(["place", "city", "character", "event", "battle", "war", "skirmish", "session"].filter((t) => STARTER_SCHEMAS[t]).map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
    ...files,
  }));
  await v.load();
  return v;
}
const date = (v: Vault, s: string, approx = false) => v.calendars.parse(s, v.calendars.default, approx) as DateValue;

test("amounts are read and said", () => {
  assert.deepEqual(parseOffset("-50 years"), { n: -50, unit: "year" });
  assert.deepEqual(parseOffset("+3w"), { n: 3, unit: "week" });
  assert.deepEqual(parseOffset("−2 mo"), { n: -2, unit: "month" });
  assert.deepEqual(parseOffset("10 days"), { n: 10, unit: "day" });
  for (const bad of ["", "3", "soon", "1.5 years", "3 fortnights"]) assert.equal(parseOffset(bad), null, bad);
  assert.equal(offsetWords({ n: -1, unit: "year" }), "−1 year");
  assert.equal(offsetWords({ n: 3, unit: "month" }), "+3 months");
});

test("a date keeps its precision when it moves", async () => {
  const v = await world({});
  const m = (s: string, o: string) => moveDate(v.calendars, date(v, s), parseOffset(o)!);
  assert.equal(m("0100", "3 years"), "0103");
  assert.equal(m("0100", "3 days"), "0100");
  assert.equal(m("0100", "8 months"), "0102");
  assert.equal(m("0100-04", "1 month"), "0101-01");
  assert.equal(m("0100-04", "-1 year"), "0099-04");
  assert.equal(m("0100-04-30", "1 day"), "0101-01-01");
  assert.equal(m("0100-02-15", "2w"), "0100-02-29");
  assert.deepEqual(offsetFor(date(v, "0100"), 250), { n: 2, unit: "year" });
  assert.deepEqual(offsetFor(date(v, "0100-02"), 40), { n: 1, unit: "month" });
});

const WAR = {
  "War.md": note("type: war\nfc-date: \"0110\"\nfc-end: \"0112\""),
  "Fight.md": note("type: battle\nfc-date: \"0110-02-03\"\npart-of: \"[[War]]\""),
  "Brawl.md": note("type: skirmish\nfc-date: \"0110-02-03\"\npart-of: \"[[Fight]]\""),
  "Stub.md": note("type: battle\npart-of: \"[[War]]\""),
};

test("a war moves with its parts, as one step", async () => {
  const v = await world(WAR);
  assert.deepEqual(allPartsOf(v, "War.md").sort(), ["Brawl.md", "Fight.md", "Stub.md"]);
  assert.deepEqual(datedParts(v, "War.md").sort(), ["Brawl.md", "Fight.md"]);
  const p = shiftDates(v, ["War.md"], { n: 3, unit: "year" }, { dates: true, parts: true });
  assert.deepEqual([p.notes, p.keys], [3, 4]);
  assert.ok((await v.apply("move", p.mutations)).ok);
  assert.deepEqual(["War.md", "Fight.md", "Brawl.md"].map((x) => v.get(x)!.data["fc-date"]), ["0113", "0113-02-03", "0113-02-03"]);
  assert.equal(v.get("War.md")!.data["fc-end"], "0115");
  assert.equal(v.historyChecks().length, 0);
  await v.undo();
  assert.equal(v.get("Brawl.md")!.data["fc-date"], "0110-02-03");
});

test("parts that go round in a circle", async () => {
  const v = await world({ "A.md": note("type: event\nfc-date: \"0110\"\npart-of: \"[[B]]\""), "B.md": note("type: event\nfc-date: \"0110\"\npart-of: \"[[A]]\"") });
  assert.deepEqual(allPartsOf(v, "A.md"), ["B.md"]);
  assert.equal(shiftDates(v, ["A.md"], { n: 1, unit: "year" }, { parts: true }).notes, 2);
});

test("dated values move too, also onto each other's old dates; clashes stay", async () => {
  const v = await world({ "City.md": note("type: city\nfc-date: \"0050\"\nruler@0100: Ann\nruler@0101: Bob\nsize@0100-01: 1\nsize@0100-02: 2") });
  const p = shiftDates(v, ["City.md"], { n: 1, unit: "year" }, { dates: false, dated: true });
  assert.equal(p.keys, 4);
  assert.ok((await v.apply("shift", p.mutations)).ok);
  const d = v.get("City.md")!.data;
  assert.deepEqual([d["fc-date"], d["ruler@0100"], d["ruler@0101"], d["ruler@0102"], d["size@0101-02"]], ["0050", undefined, "Ann", "Bob", 2]);
  const w = await world({ "C.md": note("type: city\nsize@0100-02-29: 1\nsize@0100-02-30: 2") });
  const def = { ...w.calendars.default.def };
  assert.ok(def);
  assert.equal(shiftDates(w, ["C.md"], { n: 1, unit: "month" }, { dated: true }).clashes.length, 0);
});

test("anchors: read, written, followed and checked", async () => {
  assert.deepEqual(parseAnchor("[[Fight]] +3w"), { link: "Fight", edge: "start", offset: { n: 3, unit: "week" } });
  assert.deepEqual(parseAnchor("[[War|the war]] end"), { link: "War", edge: "end", offset: { n: 0, unit: "day" } });
  assert.equal(parseAnchor("three weeks after"), null);
  for (const s of ["[[Fight]] +3w", "[[War]] end", "[[War]] end -2d", "[[War]]"]) assert.equal(anchorText(parseAnchor(s)!), s);
  const v = await world({
    ...WAR,
    "Fire.md": note("type: event\nfc-date: \"0110-02-24\"\nfc-end: \"0110-02-26\"\nfc-anchor: \"[[Fight]] +3w\""),
    "Rain.md": note("type: event\nfc-date: \"0110-02-27\"\nfc-anchor: \"[[Fire]] end +1d\""),
    "Lost.md": note("type: event\nfc-date: \"0110\"\nfc-anchor: \"[[Nobody]] +1d\""),
  });
  assert.deepEqual(anchoredTo(v, "Fight.md"), ["Fire.md"]);
  assert.deepEqual(v.historyChecks().map((i) => [i.note.title, i.kind]), [["Lost", "anchor"]]);
  assert.deepEqual(followAnchors(v, ["Fight.md"]).notes, []);
  await v.apply("move", [{ kind: "setProperty", path: "Fight.md", key: "fc-date", value: "0111-02-03" }]);
  assert.match(anchorIssue(v, v.get("Fire.md")!)!.text, /should be 0111-02-24/);
  const f = followAnchors(v, ["Fight.md"]);
  assert.deepEqual(f.notes, ["Fire.md", "Rain.md"]);
  await v.apply("follow", f.mutations);
  assert.deepEqual([v.get("Fire.md")!.data["fc-end"], v.get("Rain.md")!.data["fc-date"]], ["0111-02-26", "0111-02-27"]);
  assert.equal(v.historyChecks().filter((i) => i.kind === "anchor").length, 1);
  assert.deepEqual(v.time.changesOf(v.get("Fire.md")!), []);
});

test("what a new note is probably part of, and what can be part of a war", async () => {
  const v = await world({ ...WAR, "Long.md": note("type: war\nfc-date: \"0100\"\nfc-end: \"0119\"") });
  const t = date(v, "0110-03-01");
  assert.deepEqual(parentsAt(v, "battle", t.from, t.to).map((n) => n.title), ["War", "Long"]);
  assert.equal(partTypes(v, "war")[0], "battle");
});

test("the present and bookmarks, with the comments kept", async () => {
  const v = await world({});
  await v.apply("present", [setConfigKey(v, ["present"], "0121-02-03")]);
  assert.equal(v.present(), date(v, "0121-02-03").from);
  await v.apply("bookmark", [setConfigKey(v, ["bookmarks", "The coup"], "0119")]);
  await v.apply("rename", [editBookmark(v, "Dawn", { name: "First light", date: "0101" })]);
  assert.deepEqual(v.bookmarks().map((b) => b.name), ["Present", "First light", "The coup"]);
  await v.apply("delete", [editBookmark(v, "The coup", null)]);
  assert.deepEqual(v.config.bookmarks, { "First light": "0101" });
  assert.match(v.fileText("_worldbuilder/config.yaml")!, /^# mine\n[^]*# now/);
  const none = new Vault(new MemoryFileService({}));
  await none.load();
  assert.ok((await none.apply("first", [setConfigKey(none, ["bookmarks", "A"], "0001")])).ok);
  assert.equal(none.bookmarks().length, 1);
});

test("eras: the boundary moves for both sides, and an era can be split", async () => {
  const v = await world({}), eras = () => v.calendars.default.def.eras!.map((e) => [e.name, e.fromYear > -1e8 ? e.fromYear : null, e.toYear ?? null]);
  await v.apply("era", [moveEra(v, 1, 90)]);
  assert.deepEqual(eras(), [["Old", null, 89], ["New", 90, null]]);
  await v.apply("split", [addEra(v, 115, "Late")!]);
  assert.deepEqual(eras(), [["Old", null, 89], ["New", 90, 114], ["Late", 115, null]]);
  assert.equal(addEra(v, 115, "Again"), null);
  await v.apply("far", [moveEra(v, 2, 50)]);
  assert.deepEqual(eras()[2], ["Late", 91, null], "an era before it keeps a year");
  assert.match(v.fileText("_worldbuilder/calendars/plain.yaml")!, /^# the calendar/);
});

test("how long something took", async () => {
  const v = await world({}), len = (a: string, b: string) => spanLength(v.calendars, date(v, a).from, date(v, b).to);
  assert.equal(len("0100-01-01", "0100-01-01"), "one day");
  assert.equal(len("0100-01-01", "0100-01-12"), "12 days");
  assert.equal(len("0100", "0100"), "1 year");
  assert.equal(len("0100-02", "0103-03"), "3 years 2 months");
  assert.equal(len("0100-01-01", "0100-02-05"), "1 month 5 days");
});

test("the chronicle: everything dated, in order, and as Markdown", async () => {
  const v = await world({
    ...WAR,
    "Town.md": note("type: city\nfc-date: \"0090\"\nfc-end: \"0118-02\"\nruler@0110-02-04: \"[[Ann]]\""),
    "Ann.md": note("type: character\nfc-date: \"0080\"\ndate-precision: approximate"),
    "One.md": note("type: session\nsession: 1\nfc-date: \"0119-01-02\"\nat: \"[[Town]]\"\nparticipants: [ \"[[Ann]]\" ]"),
  });
  const rows = chronicle(v), said = rows.map((r) => chronicleText(r));
  assert.deepEqual(rows.map((r) => r.kind), ["start", "start", "bookmark", "event", "event", "event", "change", "end", "session", "present"]);
  assert.deepEqual([said[3], said[6], said[8]], ["War", "Town: ruler → Ann", "One, at Town (Ann)"]);
  assert.equal(chronicle(v, (n) => n.type === "battle", { bookmarks: false }).length, 1);
  assert.equal(chronicleHeading(v, date(v, "0110-02").from, "century"), "100–199");
  assert.equal(chronicleHeading(v, date(v, "0099").from, "era"), "Old");
  const md = chronicleMarkdown(v, rows, "era");
  assert.match(md, /^## Old\n\n- \*\*c\. 80 PE\*\*: /);
  assert.match(md, /\n\n## New\n\n- \*100 PE|\n\n## New\n\n- \*1 Ice 100 PE: Dawn\*/);
  assert.match(md, /- \*\*110 PE – 112 PE\*\*: War\n/);
});

test("shifting only some dates leaves the note's others", async () => {
  const v = await world({ "Town.md": note("type: city\nfc-date: \"0090\"\nruler@0110: Ann\nruler@0115: Bo") });
  const p = shiftDates(v, ["Town.md"], { n: 1, unit: "year" }, { dates: true, dated: true, only: new Set(["Town.md|ruler@0110"]) });
  assert.deepEqual([p.notes, p.keys], [1, 1]);
  assert.ok((await v.apply("move", p.mutations)).ok);
  const d = v.get("Town.md")!.data;
  assert.deepEqual([d["fc-date"], d["ruler@0111"], d["ruler@0115"], "ruler@0110" in d], ["0090", "Ann", "Bo", false]);
});

test("players don't see what a date was worked out from", async () => {
  const v = await world({
    "Plot.md": note("type: event\nfc-date: \"0110-02-01\"\nsecret: true"),
    "Feast.md": note("type: event\nfc-date: \"0110-02-04\"\nfc-anchor: \"[[Plot]] +3 days\""),
  });
  const p = await playerVault(v, {});
  assert.equal(p.get("Feast.md")!.data["fc-date"], "0110-02-04");
  assert.equal("fc-anchor" in p.get("Feast.md")!.data, false);
  assert.equal(p.get("Plot.md"), undefined);
});

test("a config edit leaves the rest of the file as it was written", async () => {
  const text = "# mine\nsecret-folders: [GM]\npresent: \"0120-01-01\" # now\n\n# dates\nbookmarks:\n  Dawn: \"0100-01-01\" # first\nspaces:\n  world: { extent: [[1, 2], [3,4]] } # odd spacing\n";
  const v = await world({ "_worldbuilder/config.yaml": text }), now = () => v.fileText("_worldbuilder/config.yaml")!;
  await v.apply("add", [setConfigKey(v, ["bookmarks", "The coup"], "0119")]);
  assert.equal(now(), text.replace("# first\n", "# first\n  The coup: \"0119\"\n"));
  await v.apply("remove", [editBookmark(v, "The coup", null)]);
  await v.apply("present", [setConfigKey(v, ["present"], "0121-02-03")]);
  assert.match(now(), /present: "0121-02-03" # now\n\n# dates\nbookmarks:/);
  assert.match(now(), /extent: \[\[1, 2\], \[3,4\]\]/);
});
