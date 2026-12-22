import { test } from "node:test";
import assert from "node:assert/strict";
import { activeInfluences, influencedNotes, influenceErrors, influenceMutations, influencesOn, parseSky, SKY_PATH } from "../src/almanac/influences.ts";
import { moonDays } from "../src/almanac/sky.ts";
import { compileWhere } from "../src/where.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { compileQuery } from "../src/query.ts";
import { playerFiles } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";

const CAL = `name: C
months:
  - { name: Ice, days: 40 }
  - { name: Sun, days: 40 }
moons:
  - { name: Junon, cycle: 20 }
`;
const SKY = `# the author's own comment about [[Cult]]
influences:
  - name: Full Junon
    when: "phase Junon = full" # one day
    on: "type = plane and kind = inner"
    effect: Negative aspects come through
    strength: 2
    source: book two
  - name: Ice
    when: "month = Ice"
    on: "type = deity"
    effect: Quiet, says [[Cult|a rumour]]
    strength: 7
    known: true
  - { name: Everywhere, when: "day = 1", effect: Bells ring }
`;
const NOTES = {
  "Order.md": "---\ntype: plane\nkind: inner\n---\n", "Dreams.md": "---\ntype: plane\nkind: transitive\n---\n", "Veda.md": "---\ntype: deity\n---\n",
  "Turning.md": "---\ntype: plane\nkind: transitive\nkind@0002-01-01: inner\n---\n", "Cult.md": "---\ntype: event\nsecret: true\nfc-date: 0001-01-05\nsky: Dark Hour\n---\n",
};
const world = async (sky: string | null = SKY, notes: Record<string, string> = {}, config = "") => {
  const fs = new MemoryFileService({ "_worldbuilder/config.yaml": "default-calendar: c\n" + config, "_worldbuilder/calendars/c.yaml": CAL, "_worldbuilder/types/plane.yaml": "name: Plane\nextends: entry\nfields:\n  kind: { type: text, temporal: step }\n", "_worldbuilder/types/deity.yaml": "name: Deity\nextends: entry\n", ...(sky === null ? {} : { [SKY_PATH]: sky }), ...NOTES, ...notes });
  const v = new Vault(fs);
  await v.load();
  return v;
};
const day = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const full = (v: Vault, from: number) => moonDays(v.calendars.default, v.calendars.default.def.moons![0], 0.5, from, from + 20)[0];
const names = (v: Vault, src: string, t: number | null) => { const q = compileQuery(src, v.queryContext(t)); assert.ok(q.ok, q.ok ? "" : q.error); return [...v.notes.values()].filter((n) => q.test(n)).map((n) => n.title).sort(); };

test("the influences of a day, strongest first, and the notes they reach", async () => {
  const v = await world(), t = full(v, day(v, "0003-01-02")), quiet = day(v, "0003-02-02");
  assert.deepEqual(v.timeErrors(), []);
  assert.deepEqual(activeInfluences(v, t).map((i) => i.name), ["Ice", "Full Junon"]);
  assert.deepEqual(activeInfluences(v, t + 0.7).map((i) => i.name), ["Ice", "Full Junon"], "a fraction of a day");
  assert.deepEqual(activeInfluences(v, day(v, "0003-02-01")).map((i) => i.name), ["Everywhere"]);
  assert.deepEqual(names(v, "influenced", t), ["Order", "Turning", "Veda"]);
  assert.deepEqual(names(v, "influenced and type = plane", t), ["Order", "Turning"]);
  assert.deepEqual(names(v, "influenced", full(v, day(v, "0001-01-02"))), ["Order", "Veda"], "a dated value counts from its date");
  assert.deepEqual([names(v, "influenced", null), names(v, "influenced", quiet)], [[], []]);
  const on = influencesOn(v, v.get("Order.md")!, quiet);
  assert.deepEqual(on.map((x) => [x.influence.name, x.active]), [["Full Junon", false]]);
  assert.deepEqual(influencesOn(v, v.get("Dreams.md")!, t), []);
  assert.deepEqual(influencedNotes(v, v.sky.influences[0], t).map((n) => n.title), ["Order", "Turning"]);
  assert.deepEqual(influencedNotes(v, v.sky.influences[2], t), [], "without a filter it is about the world");
});

test("mistakes in sky.yaml are reported, and the rest still works", async () => {
  assert.match(parseSky("influences: [").errors[0], /can't be read/);
  assert.match(parseSky("influences: 3").errors[0], /list called influences/);
  assert.deepEqual(parseSky("").influences, []);
  const v = await world(`influences:\n  - { when: "day = 1" }\n  - { name: No when }\n  - { name: Typo, when: "phase Junn = full" }\n  - { name: Loop, when: "day = 1", on: "influenced" }\n  - { name: Odd, when: "day = 1", known: "yes", strength: big }\n  - { name: Good, when: "day = 1", on: "type = deity" }\n`);
  const e = v.timeErrors().join("\n");
  for (const re of [/influence 1 needs a name/, /No when needs a condition/, /Typo: when: .*did you mean Junon/, /Loop: on: an influence can't use influenced/, /Odd should have true or false/, /Odd should have a number/]) assert.match(e, re);
  assert.deepEqual(names(v, "influenced", day(v, "0001-01-01")), ["Veda"]);
  assert.deepEqual(influenceErrors(v, { name: "x", when: "day = 1", on: "type =", effect: "" }).when, undefined);
  assert.ok(influenceErrors(v, { name: "x", when: "day = 1", on: "type =", effect: "" }).on);
  const w = compileWhere("any(influenced)", v);
  assert.equal(w.ok, false);
});

test("editing keeps comments, unknown keys and entries that can't be read", async () => {
  const v = await world(SKY + "  - { name: Broken }\n"), [a, b, c] = v.sky.influences;
  assert.deepEqual(influenceMutations(v, v.sky.influences), []);
  const ms = influenceMutations(v, [{ ...b, name: "Deep ice", known: undefined }, { ...a, strength: 9 }, { name: "New", when: "day = 2", effect: "x: y" }]);
  const text = (ms[0] as { text: string }).text, back = parseSky(text);
  for (const s of ["the author's own comment", "# one day", "source: book two", "name: Broken"]) assert.ok(text.includes(s), s);
  assert.deepEqual(back.influences.map((i) => [i.name, i.strength, i.known]), [["Deep ice", 7, undefined], ["Full Junon", 9, undefined], ["New", undefined, undefined]]);
  assert.ok(!text.includes(c.name));
  const r = await v.apply("Edit influences", ms);
  assert.ok(r.ok);
  assert.equal(v.sky.influences[0].name, "Deep ice");
  await v.undo();
  assert.equal(v.fileText(SKY_PATH), SKY + "  - { name: Broken }\n");
  const none = await world(null), made = influenceMutations(none, [{ name: "First", when: "day = 1", effect: "" }]);
  assert.ok((await none.apply("x", made)).ok);
  assert.deepEqual(none.sky.influences.map((i) => i.name), ["First"]);
  assert.deepEqual(influenceMutations(await world("influences: ["), []), [], "a file that can't be read is left alone");
});

test("players get only known influences, and nothing hidden through them", async () => {
  const known = (name: string, when: string, on?: string, effect = "fine") => `  - { name: ${name}, when: '${when}', ${on ? `on: '${on}', ` : ""}effect: "${effect}", known: true }\n`;
  const sky = SKY
    + known("ByLink", "on [[Cult]]") + known("ByName", 'on "Cult"') + known("ByEclipse", 'eclipse = "Dark Hour"') + known("ByEclipse2", "within 2 days of (eclipse = dark-hour)")
    + known("ByFilter", "day = 1", "linksTo [[Cult]]") + known("ByProperty", "day = 1", "curse = red") + known("Unreadable", "day = 1", '"open')
    + known("Loose", "day = 1", "type = plane", "see [[Cult]] and [[Order]]") + "  - { name: Almost, when: 'day = 1', effect: hush, known: 'true' }\n";
  const v = await world(sky, { "Rite.md": '---\ntype: recurring-event\noccurs: \'eclipse = "Dark Hour"\'\n---\n', "Fine.md": '---\ntype: recurring-event\noccurs: "phase Junon = full"\n---\n' }, "secret-properties: [curse]\n");
  const { files } = playerFiles(v, {}), out = files.get(SKY_PATH)!;
  assert.deepEqual(parseSky(out).influences.map((i) => i.name), ["Ice", "Loose"]);
  assert.match(out, /Quiet, says a rumour/);
  assert.match(out, /see something and \[\[Order\]\]/);
  for (const [p, t] of files) assert.ok(!/Cult|Dark Hour|dark-hour|curse = |book two|comment|Negative aspects|hush/.test(t.replace("secret-properties: [curse]", "")), `${p} gives something away`);
  assert.ok(!files.get("Rite.md")!.includes("occurs"));
  assert.ok(files.get("Fine.md")!.includes("occurs"));
  // what everybody knows about the same eclipse may be said
  const open = await world(sky, { "Hour.md": "---\ntype: event\nfc-date: 0001-02-05\nsky: Dark Hour\n---\n" });
  assert.ok(parseSky(playerFiles(open, {}).files.get(SKY_PATH)!).influences.some((i) => i.name === "ByEclipse"));
  // and an unreadable file gives nothing
  assert.equal(parseSky(playerFiles(await world("influences: [ {name: x"), {}).files.get(SKY_PATH)!).influences.length, 0);
});
