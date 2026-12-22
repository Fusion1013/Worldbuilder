import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Calendar, parseCalendarYaml, type CalendarDef } from "../src/calendar.ts";
import { almanacSpan, hasMonth, monthLayout, monthPage, nearestMonth, stepMonth, yearPage } from "../src/almanac/month.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { NodeFileService } from "../src/node-file-service.ts";
import { Vault } from "../src/vault.ts";

const make = (text: string) => { const r = parseCalendarYaml("c", text); assert.deepEqual(r.errors, []); return new Calendar(r.def as CalendarDef); };
const WEEK = `name: Week
weekdays: [A, B, C, D, E]
months:
  - { name: One, days: 12 }
  - { name: Fest, days: 3, every: 2, intercalary: true }
  - { name: Two, days: 9 }
  - { name: Three, days: 10 }
leap-days:
  - { name: Star, month: Two, every: 3, intercalary: true }
  - { name: Plus, month: Three, every: 4 }
`;

test("a month in its week: weekdays above the right days, days outside the week in rows of their own", () => {
  const c = make(WEEK);
  for (let y = -7; y < 30; y++) for (let m = 0; m < 4; m++) {
    if (!hasMonth(c, y, m)) continue;
    const l = monthLayout(c, y, m);
    assert.deepEqual(l.rows.flatMap((r) => r.cells).filter((d) => d !== null), Array.from({ length: c.daysInMonth(m, y) }, (_, i) => i + 1), "each day once, in order");
    for (const r of l.rows) r.cells.forEach((d, k) => {
      if (d === null) return;
      assert.equal(r.free, c.weekday(l.from + d - 1) === undefined);
      if (!r.free) assert.equal(c.def.weekdays![k], c.weekday(l.from + d - 1), `${y}-${m + 1}-${d}`);
    });
  }
  const fest = monthLayout(c, 2, 1);
  assert.equal(fest.weekdays, null);
  assert.deepEqual(fest.rows, [{ cells: [1, 2, 3, null, null], free: true }]);
  const two = monthLayout(c, 3, 2);
  assert.deepEqual(two.rows.at(-1), { cells: [10, null, null, null, null], free: true }, "the intercalary leap day");
});

test("a calendar without a week, and one with two weekdays of the same name", () => {
  const none = monthLayout(make("name: N\nmonths:\n  - { name: Bud, days: 45 }\n"), 3, 0);
  assert.equal(none.weekdays, null);
  assert.deepEqual(none.rows.map((r) => r.cells.filter((d) => d !== null).length), [7, 7, 7, 7, 7, 7, 3]);
  assert.ok(none.rows.every((r) => !r.free));
  const twice = make("name: T\nweekdays: [Rest, Work, Rest]\nmonths:\n  - { name: M, days: 7 }\n");
  assert.deepEqual(monthLayout(twice, 0, 0).rows.map((r) => r.cells), [[1, 2, 3], [4, 5, 6], [7, null, null]]);
});

test("paging steps over months a year doesn't have", () => {
  const c = make(WEEK);
  assert.deepEqual(stepMonth(c, 1, 0, 1), { year: 1, month: 2 });
  assert.deepEqual(stepMonth(c, 2, 0, 1), { year: 2, month: 1 });
  assert.deepEqual(stepMonth(c, 1, 0, -1), { year: 0, month: 3 });
  assert.equal(nearestMonth(c, 1, 1), 0);
  assert.equal(nearestMonth(c, 2, 1), 1);
});

const CAL = "name: Plain\nmonths:\n  - { name: Ice, days: 30 }\n  - { name: Bud, days: 30 }\n  - { name: Fog, days: 30 }\nmoons:\n  - { name: Luna, cycle: 30 }\nseasons:\n  - { name: Cold, from: Fog }\n  - { name: Warm, from: Bud 11 }\n";
const note = (type: string, props: string) => `---\ntype: ${type}\n${props}\n---\n`;
const world = async () => {
  const v = new Vault(new MemoryFileService({
    "_worldbuilder/config.yaml": "default-calendar: plain\n",
    "_worldbuilder/calendars/plain.yaml": CAL,
    "_worldbuilder/calendars/other.yaml": "name: Other\nmonths:\n  - { name: Long, days: 45 }\n  - { name: Short, days: 45 }\naligns: { date: \"0101-01-01\", default: \"0001-01-01\" }\n",
    "_worldbuilder/types/event.yaml": "name: Event\n",
    "_worldbuilder/types/session.yaml": "name: Session\n",
    "Fair.md": note("event", 'fc-date: "*-02-[3-5]"'),
    "Sowing.md": note("event", 'kind: planting\nfc-date: "*-02-04"'),
    "Siege.md": note("event", 'fc-date: "0005-01-29"\nfc-end: "0005-02-04"'),
    "War.md": note("event", 'fc-date: "0005-02-10"\nfc-end: "0006-02-10"'),
    "Meeting.md": note("session", 'fc-date: "0005-02-04"'),
    "Town.md": note("city", 'fc-date: "0005-02-20"'),
    "Trial.md": note("event", 'fc-date: "0005-02"'),
    "Plague.md": note("event", 'fc-date: "0004"\nfc-end: "0006"'),
    "Undated.md": note("event", "x: 1"),
  }));
  await v.load();
  return v;
};

test("what a month shows: spans, first and last days, and nothing on a day a note doesn't state", async () => {
  const v = await world();
  const p = monthPage(v, 5, 1);
  const on = (d: number) => p.days[d - 1].entries.map((e) => `${e.n.title}/${e.kind}${e.end ? `/${e.end}` : ""}`);
  assert.deepEqual(on(1), ["Siege/event"]);
  assert.deepEqual(on(4), ["Siege/event", "Fair/festival", "Sowing/farming", "Meeting/session"]);
  assert.deepEqual(on(5), ["Fair/festival"]);
  assert.deepEqual(on(10), ["War/event/start"], "longer than a month: only its ends");
  assert.deepEqual(on(11), []);
  assert.deepEqual(on(20), ["Town/event/start"]);
  assert.deepEqual(on(21), []);
  assert.deepEqual(p.vague.map((e) => e.n.title), ["Trial"]);
  assert.deepEqual([p.days[9].season?.name, p.days[10].season?.name], ["Cold", "Warm"]);
  assert.deepEqual(p.days.filter((d) => d.moons.length).map((d) => [d.day, d.moons[0].on.name]), [[1, "new"], [8, "first quarter"], [16, "full"], [23, "last quarter"]]);
  assert.deepEqual(monthPage(v, 5, 1, { match: (n) => n.type === "session" }).days.flatMap((d) => d.entries.map((e) => e.n.title)), ["Meeting"]);
});

test("the year: every month end to end, seasons, and year-only notes apart", async () => {
  const v = await world();
  const y = yearPage(v, 5);
  assert.deepEqual(y.months.map((m) => m.name), ["Ice", "Bud", "Fog"]);
  assert.equal(y.months.reduce((s, m) => s + m.days, 0), y.to - y.from + 1);
  assert.deepEqual(y.vague.map((e) => e.n.title), ["Plague"]);
  assert.deepEqual(y.seasons.map((s) => s.season.name), ["Cold", "Warm", "Cold"]);
  assert.ok(!y.entries.some((e) => e.n.title === "Trial" || e.n.title === "Undated"));
  assert.deepEqual(yearPage(v, 7).vague, []);
});

test("the same day in another calendar has the same notes, seasons and moons", async () => {
  const v = await world();
  const o = v.calendars.get("Other")!, t = v.calendars.default.toWorld({ year: 5, month: 1, day: 4 }), d = o.fromWorld(t);
  const a = monthPage(v, 5, 1).days[3], b = monthPage(v, d.year, d.month, { cal: o }).days[d.day - 1];
  assert.equal(b.t, t);
  assert.deepEqual(b.entries, a.entries);
  assert.equal(b.season, a.season);
  assert.deepEqual(almanacSpan(v, t, t).entries, a.entries);
});

test("Erathis: Midsun Fest and the Elven Count draw", async () => {
  const v = new Vault(new NodeFileService(fileURLToPath(new URL("../../../examples/Erathis", import.meta.url)))); await v.load();
  const fest = monthPage(v, 1040, 6);
  assert.deepEqual(fest.layout.rows, [{ cells: [1, 2, 3, 4, 5, 6, null], free: true }]);
  assert.ok(fest.days[0].entries.some((e) => e.n.title === "Midsun Fair") && fest.days[5].entries.some((e) => e.n.title === "Starfall Vigil"));
  assert.equal(monthPage(v, 1041, 6).days.length, 5);
  const elf = v.calendars.get("Elven Count")!;
  const l = monthPage(v, 5445, 3, { cal: elf }).layout;
  assert.equal(l.days, 45);
  assert.equal(l.weekdays, null);
});
