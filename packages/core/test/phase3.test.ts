import { test } from "node:test";
import assert from "node:assert/strict";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { Calendar, GREGORIAN, leapDayOccurs, parseCalendarYaml, writeCalendarText, type CalendarDef } from "../src/calendar.ts";
import { CalendarSet, journeyStops, routeProgress, SpanIndex } from "../src/time.ts";
import { compileQuery } from "../src/query.ts";
import { runDataview, dataviewBlocks, display, canonicalKey } from "../src/dataview.ts";

const IMPERIAL = `# The empire's calendar
name: Imperial Reckoning
epoch-name: AE
weekdays: [Sol, Lun, Mar, Mer, Jov, Ven, Sat, Ard]
months:
  - { name: Frostmere, days: 30 }
  - { name: Thawing, days: 30 }
  - { name: Midsun Fest, days: 5, intercalary: true }
  - { name: Highsun, days: 31 }
  - { name: Embers, days: 29 }
  - { name: Darkmere, days: 30 }
leap-days:
  - { name: Ashday, month: Embers, every: 4, except-every: 100 }
eras:
  - { name: Age of Ash, abbr: AA, to: 311 }
  - { name: Age of Sails, abbr: AE, from: 312 }
moons:
  - { name: Selis, cycle: 29.5, shift: 3 }
`;

const ELVISH = `name: Elven Count
months:
  - { name: Leaf, days: 77 }
  - { name: Bough, days: 78 }
aligns: { date: "5000-01-01", default: "0312-01-01" }
`;

const CONFIG = `default-space: world
default-calendar: imperial
present: 1040-06-01
bookmarks:
  Start of the campaign: 1040-03-01
spaces:
  world: { units: km }
`;

function world(extra: Record<string, string> = {}) {
  return new MemoryFileService({
    "_worldbuilder/config.yaml": CONFIG,
    "_worldbuilder/calendars/imperial.yaml": IMPERIAL,
    "_worldbuilder/calendars/elvish.yaml": ELVISH,
    ...Object.fromEntries(["place", "city", "character", "event", "battle", "war", "journey", "reign", "treaty", "session", "faction"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
    "Places/Varn.md": `---
type: city
coords: [100, 200]
fc-date: "0540"
population@0900: 8000
population@1040: 42000
population: 42000
ruler@1012: "[[King Aldric]]"
ruler@1038-04-02: "[[Queen Isra]]"
ruler: "[[Queen Isra]]"
---
Capital. See [[Greyford]].
`,
    "Places/Greyford.md": "---\ntype: city\ncoords: [310, 260]\nfc-date: 0812-05\nfc-end: \"1041\"\ncoords@0812-05: [300, 250]\ncoords@1025: [310, 260]\n---\n",
    "Places/Old Hesk.md": "---\ntype: city\ncoords: [50, 50]\nfc-end: \"0700\"\ndate-precision: approximate\n---\n",
    "People/King Aldric.md": "---\ntype: character\nfc-date: \"0980\"\nfc-end: 1038-04-01\n---\n",
    "People/Queen Isra.md": "---\ntype: character\nfc-date: \"1001\"\n---\n",
    "History/Battle of Greyford.md": "---\ntype: battle\nfc-date: 1040-04-12\nat: \"[[Greyford]]\"\npart-of: \"[[The Salt War]]\"\nparticipants: [\"[[Queen Isra]]\"]\n---\n",
    "History/The Salt War.md": "---\ntype: war\nfc-date: 1039-05\nfc-end: 1041-02\n---\n",
    "History/Coronation.md": "---\ntype: event\nfc-date: 1038\nat: \"[[Varn]]\"\n---\n",
    "History/Isra's Exile.md": `---
type: journey
fc-date: 1030-01-01
fc-end: 1030-03-01
stops: ["[[Varn]]", "[[Greyford]] @ 1030-02-01", "[[Old Hesk]]"]
---
`,
    "History/Elven tale.md": "---\ntype: event\nfc-calendar: Elven Count\nfc-date: 5000-01-01\n---\n",
    "Sessions/Session 1.md": "---\ntype: session\nsession: 1\nplayed-on: 2026-11-01\nfc-date: 1040-04-01\nfc-end: 1040-04-04\nplaces: [\"[[Varn]]\"]\n---\n",
    "Sessions/Session 2.md": "---\ntype: session\nsession: 2\nplayed-on: 2026-11-08\nfc-date: 1040-04-05\nfc-end: 1040-04-09\nplaces: [\"[[Greyford]]\"]\n---\n",
    "Sessions/Session 3.md": "---\ntype: session\nsession: 3\nplayed-on: 2026-11-15\nfc-date: 1012-01-01\nfc-end: 1012-01-02\nflashback: true\n---\n",
    ...extra,
  });
}

async function load(extra: Record<string, string> = {}) {
  const fs = world(extra);
  const v = new Vault(fs);
  await v.load();
  return { fs, v };
}

// ---------- calendars ----------

test("calendar maths: Gregorian matches JavaScript dates; leap rules; partial spans", () => {
  const g = new Calendar(GREGORIAN);
  const epoch = Date.UTC(0, 0, 1) - 1900 * 0;   // JS: years 0-99 map to 1900s, so build dates with setUTCFullYear
  const js = (y: number, m: number, d: number) => { const x = new Date(0); x.setUTCFullYear(y, m, d); return Math.round((x.getTime() - jsDay0) / 86400000); };
  const jsDay0 = (() => { const x = new Date(0); x.setUTCFullYear(0, 0, 1); return x.getTime(); })();
  void epoch;
  for (const y of [-400, -1, 0, 1, 4, 100, 400, 1900, 2000, 2024, 2100, 3999]) {
    for (const [m, d] of [[0, 1], [1, 28], [2, 1], [11, 31]]) assert.equal(g.toDay({ year: y, month: m, day: d }), js(y, m, d), `${y}-${m + 1}-${d}`);
  }
  for (let t = -800000; t < 800000; t += 7919) assert.equal(g.toDay(g.fromDay(t)), t);
  assert.equal(g.daysInMonth(1, 2000), 29); assert.equal(g.daysInMonth(1, 1900), 28); assert.equal(g.daysInMonth(1, 2024), 29);
  // weekdays: 14 December 2026 is a Monday
  assert.equal(g.weekday(g.toDay({ year: 2026, month: 11, day: 14 })), "Monday");
  const ld = GREGORIAN.leapDays![0];
  assert.equal(leapDayOccurs(ld, 1600), true); assert.equal(leapDayOccurs(ld, 1700), false);
  const r = g.parse("1040-03");
  assert.ok(r.ok && "value" in r);
  assert.deepEqual(g.span((r as any).value), [g.toDay({ year: 1040, month: 2, day: 1 }), g.toDay({ year: 1040, month: 2, day: 31 })]);
});

test("calendar YAML: months, intercalary weekdays, eras, moons, writing back", () => {
  const { def, errors } = parseCalendarYaml("imperial", IMPERIAL);
  assert.deepEqual(errors, []);
  const c = new Calendar(def!);
  assert.equal(c.daysInYear(1040), 155 + 1);   // 1040 % 4 == 0: Ashday
  assert.equal(c.daysInYear(1100), 155);       // except every 100
  // Midsun Fest days have no weekday and don't advance the week
  const lastThawing = c.toDay({ year: 1040, month: 1, day: 30 });
  const firstHighsun = c.toDay({ year: 1040, month: 3, day: 1 });
  assert.equal(c.weekday(c.toDay({ year: 1040, month: 2, day: 3 })), undefined);
  const wd = def!.weekdays!;
  assert.equal(wd.indexOf(c.weekday(firstHighsun)!), (wd.indexOf(c.weekday(lastThawing)!) + 1) % wd.length);
  assert.equal(c.formatLong({ year: 1040, month: 0, day: 12 }), "12 Frostmere 1040 AE");
  assert.equal(c.formatLong({ year: 300, month: 0, day: 1 }, "year"), "300 AA");
  assert.equal(c.parse("1040-Thaw-12").ok, true);
  assert.equal(c.moonPhases(3)[0].phase, 0);
  // writing keeps the comment and round-trips
  const text = writeCalendarText(IMPERIAL, { ...def!, name: "Imperial Count" });
  assert.match(text, /^# The empire's calendar/);
  assert.match(text, /name: Imperial Count/);
  const again = parseCalendarYaml("imperial", text);
  assert.deepEqual(again.errors, []);
  assert.deepEqual(again.def!.months, def!.months);
  assert.deepEqual(again.def!.leapDays, def!.leapDays);
  assert.deepEqual(again.def!.eras!.map((e) => e.abbr), ["AA", "AE"]);
  // bad input
  assert.match(parseCalendarYaml("x", "name: X\n").errors.join(), /months/);
  assert.match(parseCalendarYaml("x", "months: [{ name: A, days: 10 }]\nleap-days: [{ month: B, every: 4 }]\n").errors.join(), /no month "B"/);
});

test("several calendars line up through aligns; durations and stepping", () => {
  const imp = parseCalendarYaml("imperial", IMPERIAL).def!;
  const elf = parseCalendarYaml("elvish", ELVISH).def!;
  const cs = new CalendarSet([elf, imp], "imperial");
  assert.equal(cs.default.id, "imperial");
  const a = cs.parse("0312-01-01"), b = cs.parse("5000-01-01", cs.get("Elven Count")!);
  assert.ok(!("error" in a) && !("error" in b));
  assert.equal((a as any).from, (b as any).from);
  assert.equal(cs.duration("1y"), Math.round(cs.default.meanYear));
  assert.equal(cs.duration("30d"), 30);
  const t = (cs.parse("1040-01-30") as any).from;
  assert.equal(cs.fc(cs.add(t, 1, "month"), "day"), "1040-02-30");
  assert.equal(cs.fc(cs.add(t, 2, "month"), "day"), "1040-03-05");   // Midsun Fest has 5 days
  assert.equal(cs.fc(cs.add(t, 1, "year"), "day"), "1041-01-30");
  assert.match(new CalendarSet([imp], "nope").errors.join(), /isn't one of the calendars/);
});

test("Calendarium import converts months, leap days, eras and moons", async () => {
  const data = {
    defaultCalendar: "id-1",
    calendars: [{
      id: "id-1", name: "Harptos",
      static: {
        firstWeekDay: 2,
        weekdays: [{ name: "One" }, { name: "Two" }, { name: "Three" }],
        months: [{ name: "Hammer", type: "month", length: 30 }, { name: "Midwinter", type: "intercalary", length: 1 }, { name: "Alturiak", type: "month", length: 30 }],
        leapDays: [{ name: "Shieldmeet", timespan: 1, interval: [{ interval: 4, exclusive: false }], offset: 0, intercalary: true }],
        eras: [{ name: "Before", isStartingEra: true }, { name: "Dale Reckoning", date: { year: 1, month: 0, day: 1 } }],
        moons: [{ name: "Selune", cycle: 30.4, offset: 2, faceColor: "#ffffff" }],
      },
    }],
  };
  const { v } = await load({ ".obsidian/plugins/calendarium/data.json": JSON.stringify(data) });
  const cals = v.calendariumCalendars();
  assert.equal(cals.length, 1);
  const def = cals[0].def;
  assert.equal(def.id, "harptos");
  assert.deepEqual(def.months.map((m) => [m.name, m.length, !!m.intercalary]), [["Hammer", 30, false], ["Midwinter", 1, true], ["Alturiak", 30, false]]);
  const c = new Calendar(def);
  assert.equal(c.daysInMonth(1, 1372), 2);   // Shieldmeet year
  assert.equal(c.daysInMonth(1, 1373), 1);
  assert.equal(c.era(5)!.name, "Dale Reckoning");
  assert.equal(c.era(-5)!.name, "Before");
  assert.equal(def.moons![0].shift, 2);
  // no drift until the source changes
  assert.deepEqual(v.calendarDrift(), []);
});

// ---------- notes in time ----------

test("note spans: founded-only places, instant events, partial and approximate dates, warnings", async () => {
  const { v } = await load({ "Places/Bad.md": "---\ntype: city\nfc-date: 1040\nfc-end: nonsense\n---\n" });
  const cs = v.calendars;
  const day = (s: string) => (cs.parse(s) as any).from as number;
  const varn = v.time.noteTime(v.get("Places/Varn.md")!);
  assert.equal(varn.from, day("0540")); assert.equal(varn.to, Infinity);
  const battle = v.time.noteTime(v.get("History/Battle of Greyford.md")!);
  assert.equal(battle.history, true);
  assert.equal(battle.from, battle.to);   // an instant: the day it happened
  const coron = v.time.noteTime(v.get("History/Coronation.md")!);
  assert.equal(coron.start!.precision, "year");
  assert.equal(coron.to - coron.from + 1, cs.default.daysInYear(1038));
  const hesk = v.time.noteTime(v.get("Places/Old Hesk.md")!);
  assert.equal(hesk.from, -Infinity); assert.equal(hesk.end!.approximate, true);
  const bad = v.time.noteTime(v.get("Places/Bad.md")!);
  assert.match(bad.warnings.join(), /repeating event/);
  assert.match(bad.errors.join(), /fc-end/);
  // a date in another calendar lands on the same world day
  const elf = v.time.noteTime(v.get("History/Elven tale.md")!);
  assert.equal(elf.from, day("0312-01-01"));
  // exists / alpha
  const g = v.get("Places/Greyford.md")!;
  assert.equal(v.time.exists(g, day("0800")), false);
  assert.equal(v.time.exists(g, day("1040")), true);
  assert.equal(v.time.exists(g, day("1042")), false);
  assert.equal(v.time.exists(g, null), true);
  assert.ok(v.time.alpha(g, day("1042") + 30, 100) < 1 && v.time.alpha(g, day("1042") + 30, 100) > 0);
});

test("dated values: step, linear, unknown before the first, timeless = present; places and links at a time", async () => {
  const { v } = await load();
  const day = (s: string) => (v.calendars.parse(s) as any).from as number;
  const varn = v.get("Places/Varn.md")!;
  assert.equal(v.time.valueAt(varn, "ruler", day("1020")), "[[King Aldric]]");
  assert.equal(v.time.valueAt(varn, "ruler", day("1038-04-02")), "[[Queen Isra]]");
  assert.equal(v.time.valueAt(varn, "ruler", day("1000")), undefined);
  assert.equal(v.time.valueAt(varn, "ruler", null), "[[Queen Isra]]");
  const mid = v.time.valueAt(varn, "population", day("0970")) as number;
  assert.ok(mid > 8000 && mid < 42000, String(mid));   // city's population is linear
  // links follow the ruler in force
  const rulers = (t: number | null) => v.time.linksAt(varn, t).filter((l) => l.source.startsWith("property:ruler")).map((l) => l.target);
  assert.deepEqual(rulers(day("1020")), ["King Aldric"]);
  assert.deepEqual(rulers(day("1039")), ["Queen Isra"]);
  assert.deepEqual(rulers(null), ["Queen Isra"]);
  assert.deepEqual(rulers(day("1000")), []);
  assert.ok(v.time.linksAt(varn, day("1000")).some((l) => l.target === "Greyford"), "body links always hold");
  // coords@ moves a place; `at` places an event at its place
  const g = v.get("Places/Greyford.md")!;
  assert.deepEqual(v.time.placeAt(g, day("1000")), { space: "world", x: 300, y: 250 });
  assert.deepEqual(v.time.placeAt(g, day("1030")), { space: "world", x: 310, y: 260 });
  assert.deepEqual(v.time.placeAt(v.get("History/Battle of Greyford.md")!, day("1040")), { space: "world", x: 310, y: 260 });
  const at1040 = v.placedAt("world", day("1040-04-12")).map((x) => x.n.title).sort();
  assert.deepEqual(at1040, ["Battle of Greyford", "Greyford", "Varn"]);
  const withLinger = v.placedAt("world", day("1040-06-01"), (n) => (v.time.noteTime(n).history ? 365 : 0)).map((x) => x.n.title).sort();
  assert.deepEqual(withLinger, ["Battle of Greyford", "Coronation", "Greyford", "Varn"]);
  assert.equal(v.placedAt("world", null).length, 5);
  // changes for timeline ticks
  assert.deepEqual(v.time.changesOf(varn).map((c) => c.key), ["population@0900", "ruler@1012", "ruler@1038-04-02", "population@1040"]);
});

test("time-aware queries: active, between, during, before/after, properties at the cursor", async () => {
  const { v } = await load();
  const day = (s: string) => (v.calendars.parse(s) as any).from as number;
  const run = (q: string, t: number | null) => {
    const c = compileQuery(q, v.queryContext(t));
    assert.ok(c.ok, (c as any).error);
    return [...v.notes.values()].filter((n) => (c as any).test(n)).map((n) => n.title).sort();
  };
  assert.deepEqual(run("type = city and active", day("0600")), ["Old Hesk", "Varn"]);
  assert.deepEqual(run("type = city and active", null), ["Greyford", "Old Hesk", "Varn"]);
  assert.deepEqual(run("ruler = [[King Aldric]]", day("1020")), ["Varn"]);
  assert.deepEqual(run("ruler = [[King Aldric]]", day("1040")), []);
  assert.deepEqual(run("population > 20000", day("1040")), ["Varn"]);
  assert.deepEqual(run("population > 20000", day("0905")), []);
  assert.deepEqual(run("type = event and between 1039 and 1040", null), ["Battle of Greyford", "The Salt War"]);
  assert.deepEqual(run("during [[The Salt War]] and not type = session and not type = war", null), ["Battle of Greyford", "Greyford", "Queen Isra", "Varn"]);
  assert.deepEqual(run("type = character and before 0990", null), ["King Aldric"]);
  assert.deepEqual(run("type = session and after 1040-04-04", null), ["Session 2"]);
  assert.deepEqual(run("ruler@1012 = [[King Aldric]]", day("0001")), ["Varn"]);   // raw dated key
  const bad = compileQuery("between 1040", v.queryContext(null));
  assert.equal(bad.ok, false);
  assert.match((bad as any).error, /and/);
  assert.match((compileQuery("before nonsense", v.queryContext(null)) as any).error, /isn't a year/);
  assert.match((compileQuery("during [[Nobody]]", v.queryContext(null)) as any).error, /no note/);
});

test("sessions, bookmarks, present; journeys from stops; span index", async () => {
  const { v } = await load();
  const day = (s: string) => (v.calendars.parse(s) as any).from as number;
  assert.equal(v.present(), day("1040-06-01"));
  const last = v.time.lastSession(v.notes.values());
  assert.equal(last!.note.title, "Session 2");   // the flashback doesn't move the party
  assert.equal(last!.day, day("1040-04-09"));
  assert.deepEqual(v.time.playedThrough(v.notes.values()), [[day("1012-01-01"), day("1012-01-02")], [day("1040-04-01"), day("1040-04-09")]]);
  assert.deepEqual(v.bookmarks().map((b) => b.name), ["Present", "Last session (Session 2)", "Start of the campaign"]);
  assert.deepEqual(v.timeErrors(), []);
  // journey: undated last stop takes the journey's end
  const j = journeyStops(v.get("History/Isra's Exile.md")!, v.time);
  assert.deepEqual(j.errors, []);
  assert.deepEqual(j.stops.map((s) => s.target), ["Varn", "Greyford", "Old Hesk"]);
  assert.deepEqual(j.stops.map((s) => s.day), [day("1030-01-01"), day("1030-02-01"), day("1030-03-01")]);
  const days = j.stops.map((s) => s.day);
  assert.equal(routeProgress(days, day("1029")), null);
  assert.deepEqual(routeProgress(days, day("1030-01-16")), { leg: 0, f: 0.5 });
  assert.deepEqual(routeProgress(days, day("1031")), { leg: 1, f: 1 });
  // the interval index
  const idx = new SpanIndex([{ id: 1, from: 0, to: 10 }, { id: 2, from: 5, to: 6 }, { id: 3, from: 20, to: Infinity }, { id: 4, from: -Infinity, to: 2 }]);
  assert.deepEqual(idx.activeAt(5).sort(), [1, 2]);
  assert.deepEqual(idx.activeAt(8, 3).sort(), [1, 2]);
  assert.deepEqual(idx.activeAt(100), [3]);
  assert.deepEqual(idx.activeAt(1).sort(), [1, 4]);
  assert.deepEqual(idx.overlapping(6, 25).sort(), [1, 2, 3]);
  // bad present
  const bad = await load({ "_worldbuilder/config.yaml": CONFIG.replace("1040-06-01", "1040-99-01") });
  assert.match(bad.v.timeErrors().join(), /present/);
});

test("Dataview: LIST, TABLE, TASK, FROM, WHERE, SORT, GROUP BY, LIMIT, inline fields, dated keys", async () => {
  const { v } = await load({
    "Notes/Todo.md": "---\ntype: note\n---\nAsk about [[Varn]].\nmood:: grim\n- [ ] Map the coast\n- [x] Name the queen\n",
  });
  const ctx = { notes: v.notes.values(), resolve: (t: string) => v.resolve(t), get: (p: string) => v.get(p), backlinks: (p: string) => v.backlinks(p) };
  const run = (q: string, self?: string) => runDataview(q, { ...ctx, notes: v.notes.values() }, self ? v.get(self) : undefined);
  const list = run('LIST FROM "Places" SORT file.name');
  assert.equal(list.kind, "list");
  assert.deepEqual((list as any).groups[0].items.map((i: any) => display(i.id)), ["Greyford", "Old Hesk", "Varn"]);
  const table = run('TABLE population, ruler AS "Ruler" FROM "Places" WHERE population > 1000 SORT population DESC');
  assert.equal(table.kind, "table");
  assert.deepEqual((table as any).headers, ["File", "population", "Ruler"]);
  assert.deepEqual((table as any).groups[0].rows.map((r: any) => r.cells.map(display)), [["42000", "Queen Isra"]]);
  const dated = run('TABLE WITHOUT ID file.name, row["ruler@1012"], ruler1012 FROM "Places" WHERE ruler1012');
  assert.deepEqual((dated as any).groups[0].rows.map((r: any) => r.cells.map(display)), [["Varn", "King Aldric", "King Aldric"]]);
  const linked = run("LIST FROM [[Varn]] AND -\"Sessions\"");
  assert.deepEqual((linked as any).groups[0].items.map((i: any) => display(i.id)).sort(), ["Coronation", "Isra's Exile", "Todo"]);
  const out = run("LIST FROM outgoing([[Varn]])");
  assert.deepEqual((out as any).groups[0].items.map((i: any) => display(i.id)).sort(), ["Greyford", "King Aldric", "Queen Isra"]);
  const grouped = run('LIST FROM "History" GROUP BY type SORT key');
  assert.deepEqual((grouped as any).groups.map((g: any) => g.key), ["battle", "event", "journey", "war"]);
  const tasks = run('TASK FROM "Notes" WHERE !completed');
  assert.equal(tasks.kind, "task");
  assert.deepEqual((tasks as any).groups[0].tasks.map((t: any) => t.text), ["Map the coast"]);
  const inline = run('LIST mood FROM "Notes" WHERE mood = "grim" LIMIT 1');
  assert.equal(display((inline as any).groups[0].items[0].value), "grim");
  const deref = run('LIST WITHOUT ID ruler.fc-date FROM "Places" WHERE ruler');
  assert.deepEqual((deref as any).groups[0].items.map((i: any) => display(i.value)), ["1001"]);
  const self = run("LIST FROM [[Varn]] WHERE file.name != this.file.name AND contains(file.outlinks, [[Varn]]) LIMIT 2", "Notes/Todo.md");
  assert.equal((self as any).groups[0].items.length, 2);
  assert.equal(run("LIST WHERE length(file.tags) > 0").kind, "list");
  assert.match((run("SHOW everything") as any).message, /starts with LIST/);
  assert.match((run("LIST WHERE nosuch(1)") as any).message, /unknown function/);
  assert.equal(canonicalKey("Ruler@1038"), "ruler1038");
  const blocks = dataviewBlocks("text\n```dataview\nLIST\n```\n\n```dataviewjs\ndv.list()\n```\n");
  assert.deepEqual(blocks.map((b) => [b.query, b.from, b.to, b.js]), [["LIST", 1, 3, false], ["dv.list()", 5, 7, true]]);
});

test("calendar edits go through the vault: undoable, and the engine follows", async () => {
  const { fs, v } = await load();
  const path = "_worldbuilder/calendars/imperial.yaml";
  const def: CalendarDef = { ...v.calendars.default.def, epochName: "IR" };
  const r = await v.apply("Edit calendar", [{ kind: "setText", path, text: writeCalendarText(v.fileText(path), def), baseText: v.fileText(path) }]);
  assert.ok(r.ok);
  assert.match(fs.files.get(path)!, /epoch-name: IR/);
  assert.equal(v.calendars.format(v.present()!, "year"), "1040 AE");   // the era's abbreviation still wins
  assert.equal(v.calendars.default.def.epochName, "IR");
  await v.undo();
  assert.equal(v.calendars.default.def.epochName, "AE");
});

test("dates are written quoted, so Obsidian keeps them as text", async () => {
  const { newNoteText } = await import("../src/mutations.ts");
  const { setProperty } = await import("../src/frontmatter.ts");
  const t = newNoteText({ type: "session", "fc-date": "1040-04-11", "fc-end": "1040", note: "12-step plan" }, "# S\n");
  assert.match(t, /^fc-date: "1040-04-11"$/m);
  assert.match(t, /^fc-end: "1040"$/m);
  assert.match(t, /^note: 12-step plan$/m);
  assert.match(setProperty(t, "fc-date", "0562-1-1"), /^fc-date: "0562-1-1"$/m);
});
