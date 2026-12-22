import { test } from "node:test";
import assert from "node:assert/strict";
import { Calendar, GREGORIAN, mergeCalendarium, parseCalendarYaml, writeCalendarText, type CalendarDef } from "../src/calendar.ts";
import { moonDay, nextFull, shiftForFull } from "../src/almanac/sky.ts";

// Avasar's shape: 653 days, two moons at 2:1, imported from Calendarium
const TEXT = `# The calendar of the world
name: Avasar
epoch-name: APC
first-year: 0
weekdays:
  - Taidar
  - Auridar # the bright one
months:
  - { name: Cirsyl, days: 41, note: "[[Cirsyl]]" }
  # the second month
  - { name: Sahr, days: 41 }
  - { name: Rest, length: 571, intercalary: false }
leap-days:
  - { name: Extra, month: 2, every: 7, why: drift }
eras:
  - { name: Before, to: -1, color: red }
  - { name: After, abbr: APC, from: 0 }
moons:
  - { name: Junon, cycle: 81.642, color: "#ffffff", nodes: 18.6 }
  - { name: Brudash, cycle: 40.821, eclipses: { nodes: 7.3 } }
day-hours: 24
seasons:
  - { name: Winter, from: Sahr }
imported-from: calendarium:ID_1
import-hash: old
`;
const read = (t: string) => { const r = parseCalendarYaml("avasar", t); assert.deepEqual(r.errors, []); return r.def!; };
const cal = (d: CalendarDef) => new Calendar(d);

test("saving an unchanged calendar changes nothing but the old `length` key", () => {
  assert.equal(writeCalendarText(TEXT, read(TEXT)), TEXT.replace("length: 571, intercalary: false", "intercalary: false, days: 571"));
});

test("a save keeps unknown keys and comments inside lists", () => {
  const d = read(TEXT);
  const out = writeCalendarText(TEXT, { ...d, moons: d.moons!.map((m) => (m.name === "Junon" ? { ...m, cycle: 80 } : m)) });
  assert.match(out, /name: Junon, cycle: 80, color: "#ffffff", nodes: 18\.6/);
  assert.match(out, /name: Brudash, cycle: 40\.821, eclipses: \{ nodes: 7\.3 \}/);
  assert.match(out, /# the second month/);
  assert.match(out, /# the bright one/);
  assert.match(out, /month: 2, every: 7, why: drift/);
});

test("items follow their name when moved, and their place when renamed", () => {
  const d = read(TEXT);
  const moved = writeCalendarText(TEXT, { ...d, moons: [...d.moons!].reverse() });
  assert.match(moved, /Brudash.*eclipses[\s\S]*Junon.*nodes: 18\.6/);
  const renamed = writeCalendarText(TEXT, { ...d, moons: d.moons!.map((m) => (m.name === "Junon" ? { ...m, name: "Junia" } : m)) });
  assert.match(renamed, /name: Junia, cycle: 81\.642, color: "#ffffff", nodes: 18\.6/);
  const removed = writeCalendarText(TEXT, { ...d, moons: d.moons!.slice(1) });
  assert.ok(!removed.includes("Junon") && !removed.includes("18.6"));
  assert.match(removed, /Brudash.*eclipses/);
  const months = [d.months[1], d.months[0], d.months[2]];
  const swapped = writeCalendarText(TEXT, { ...d, months, leapDays: [{ ...d.leapDays![0], month: 0 }] });
  assert.match(swapped, /name: Extra, month: Sahr/);
  assert.deepEqual(read(swapped).months.map((m) => m.name), ["Sahr", "Cirsyl", "Rest"]);
});

test("values can be cleared, added and written to a new file", () => {
  const d = read(TEXT);
  const out = writeCalendarText(TEXT, { ...d, dayHours: undefined, eras: [{ name: "Before", fromYear: -1e9, toYear: -1 }, { name: "After", fromYear: -1e9 }], moons: [...d.moons!, { name: "Third", cycle: 9 }] });
  assert.ok(!out.includes("day-hours"));
  assert.match(out, /- \{ name: After \}/);
  assert.match(out, /- \{ name: Third, cycle: 9 \}/);
  assert.ok(!writeCalendarText(TEXT, { ...d, moons: undefined }).includes("moons"));
  assert.deepEqual(read(writeCalendarText(null, { ...GREGORIAN, id: "avasar" })), { ...read(writeCalendarText(null, GREGORIAN)) });
  assert.deepEqual(read(writeCalendarText(null, GREGORIAN)).months.map((m) => m.length), GREGORIAN.months.map((m) => m.length));
  const al = "name: E\nmonths:\n  - { name: Leaf, days: 77 }\naligns: { date: 5000, default: \"0312-01-01\" } # the first tree\n";
  assert.equal(writeCalendarText(al, read(al)), al);
});

test("re-import takes Calendarium's months and moons, and keeps what it doesn't have", () => {
  const cur = read(TEXT);
  const src: CalendarDef = { id: "avasar", name: "Avasar", months: [{ name: "Cirsyl", length: 42 }, { name: "Sahr", length: 41 }, { name: "Rest", length: 571 }], weekdays: ["Taidar", "Auridar"], moons: [{ name: "Junon", cycle: 82 }, { name: "Brudash", cycle: 41 }], importedFrom: "calendarium:ID_1" };
  const d = mergeCalendarium({ ...cur, moons: cur.moons!.map((m) => ({ ...m, shift: 5 })) }, src, "new");
  assert.equal(cal(d).formatLong({ year: 1378, month: 1, day: 13 }), "13 Sahr 1378 APC");
  assert.deepEqual([d.firstYear, d.dayHours, d.importHash, d.leapDays], [0, 24, "new", undefined]);
  assert.equal(d.months[0].length, 42);
  assert.deepEqual(d.moons![0], { name: "Junon", cycle: 82, shift: 5, color: "#ffffff" });
  assert.equal(mergeCalendarium(cur, { ...src, moons: [{ name: "Junon", cycle: 82, shift: 3 }] }, "new").moons![0].shift, 3);
  const out = writeCalendarText(TEXT, d);
  for (const s of ["epoch-name: APC", "first-year: 0", "day-hours: 24", "seasons:", "nodes: 18.6", "abbr: APC", "[[Cirsyl]]", "import-hash: new"]) assert.ok(out.includes(s), s);
});

test("a full moon is one day", () => {
  const months = ["Cirsyl", "Sahr", "Inora", "Scarnoc", "Orzen", "Verra", "Nerduva", "Sensari", "Zermid", "Loutrix", "Hurise", "Duvria", "Merthim", "Vedzer", "Aznoc", "Nocsyl"].map((name) => ({ name, length: name === "Zermid" ? 38 : 41 }));
  const c = cal({ id: "a", name: "A", months, moons: [{ name: "Junon", cycle: 81.642 }, { name: "Brudash", cycle: 40.821 }] });
  const [junon, brudash] = c.def.moons!;
  const t = c.toDay({ year: 1378, month: 1, day: 24 });
  assert.deepEqual([t - 1, t, t + 1].map((d) => moonDay(c, junon, d).name), ["waxing gibbous", "full", "waning gibbous"]);
  assert.equal(moonDay(c, brudash, t).name, "new");
  assert.equal(moonDay(c, junon, t + 0.9).name, "full");   // playback passes fractions
  assert.equal(nextFull(c, junon, t), t);
  assert.ok(nextFull(c, junon, t + 1) - t >= 81);
});

test("each cycle has one day of each kind, for whole, broken and shifted cycles, before year 0 too", () => {
  for (const cycle of [28, 29.530588, 81.642, 5.3]) for (const shift of [undefined, 0.25, 12]) for (const epochOffset of [undefined, -1234]) {
    const m = { name: "M", cycle, shift }, c = cal({ ...GREGORIAN, moons: [m], epochOffset });
    const n = Math.round(cycle * 100), counts: Record<string, number> = {};
    let last = "";
    for (let d = -n / 2; d < n / 2; d++) {
      const x = moonDay(c, m, Math.floor(d));
      if (x.exact) { counts[x.name] = (counts[x.name] ?? 0) + 1; assert.notEqual(x.name, last); last = x.name; }
      if (x.name === "full") assert.equal(nextFull(c, m, d), Math.floor(d));
    }
    for (const k of ["new", "first quarter", "full", "last quarter"]) assert.ok(Math.abs(counts[k] - 100) <= 1, `${cycle} ${shift} ${k}: ${counts[k]}`);
  }
  const quick = { name: "Q", cycle: 1.5 }, c = cal({ ...GREGORIAN, moons: [quick] });
  assert.equal(moonDay(c, quick, 0).name, "full");
});

test("Full on: the moon is full on the day asked for, also after a save", () => {
  const c = cal({ ...GREGORIAN, epochOffset: 77 }), m = { name: "M", cycle: 81.642 };
  for (let d = -50; d < 200; d += 7) {
    const text = writeCalendarText(null, { ...GREGORIAN, moons: [{ ...m, shift: shiftForFull(c, m, d) }] });
    const back = read(text).moons![0];
    assert.equal(moonDay(c, back, d).name, "full", String(d));
    assert.equal(shiftForFull(c, back, d), back.shift);
  }
});
