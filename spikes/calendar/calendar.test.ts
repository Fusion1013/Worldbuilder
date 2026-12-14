import { test } from "node:test";
import assert from "node:assert/strict";
import { Calendar, leapDayOccurs, parseScenarioTime, type CalendarDef } from "./calendar.ts";
import { datedValues, valueAt, UNKNOWN, SpanIndex, type Span } from "./temporal.ts";

const GREGORIAN: CalendarDef = {
  id: "gregorian", name: "Gregorian",
  months: [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31].map((length, i) => ({
    name: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][i], length,
  })),
  // Calendarium's Gregorian preset: leap day in February every 4 years, except every 100, except every 400
  leapDays: [{ name: "Leap Day", month: 1, conditions: [{ interval: 400 }, { interval: 100, exclusive: true }, { interval: 4 }] }],
  weekdays: ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"],
};

/** A deliberately awkward fantasy calendar. */
const IMPERIAL: CalendarDef = {
  id: "imperial", name: "Imperial Reckoning",
  months: [
    { name: "Frostmere", length: 30 },
    { name: "Thawing", length: 30 },
    { name: "Midsun Fest", length: 5, intercalary: true },
    { name: "Highsun", length: 31 },
    { name: "Embers", length: 29 },
    { name: "Blood Moon", length: 3, intercalary: true, interval: 7, offset: 2 },   // only every 7th year
    { name: "Darkmere", length: 30 },
  ],
  leapDays: [{ name: "Ashday", month: 4, conditions: [{ interval: 3 }, { interval: 30, exclusive: true }], offset: 1 }],
  weekdays: ["Sol", "Lun", "Mar", "Mer", "Jov", "Ven", "Sat", "Ard"],
  eras: [{ name: "Age of Ash", abbr: "AA", fromYear: -10000, toYear: 311 }, { name: "After Exile", abbr: "AE", fromYear: 312 }],
};

const greg = new Calendar(GREGORIAN);
const imp = new Calendar(IMPERIAL);

test("Gregorian engine matches JavaScript's proleptic Gregorian calendar for 5,000 years", () => {
  const epoch = greg.toWorld({ year: 1970, month: 0, day: 1 });
  for (let y = -1000; y <= 4000; y += 1) {
    for (const [m, d] of [[0, 1], [1, 28], [2, 1], [11, 31]] as const) {
      const ms = Date.UTC(2000, m, d) + 0; void ms;
      const js = new Date(0); js.setUTCFullYear(y, m, d); js.setUTCHours(0, 0, 0, 0);
      assert.equal(greg.toWorld({ year: y, month: m, day: d }) - epoch, js.getTime() / 86400000, `${y}-${m + 1}-${d}`);
    }
    const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    assert.equal(greg.daysInMonth(1, y), isLeap ? 29 : 28, `Feb ${y}`);
  }
  // weekdays: 1 Jan 1970 was a Thursday
  assert.equal(greg.weekday(epoch), greg.weekday(epoch + 7));
});

test("leap rule semantics equal Calendarium's testLeapDay", () => {
  const ld = IMPERIAL.leapDays![0];
  for (let y = -100; y < 200; y++) {
    const expected = (((y - 1) % 3) + 3) % 3 === 0 && (((y - 1) % 30) + 30) % 30 !== 0;
    assert.equal(leapDayOccurs(ld, y), expected, `year ${y}`);
  }
});

test("every day round-trips (world day -> date -> world day) and days are contiguous, for both calendars", () => {
  for (const cal of [greg, imp]) {
    const from = cal.daysBeforeYear(-600), to = cal.daysBeforeYear(2600);
    let prev = cal.fromWorld(from - 1);
    for (let n = from; n < to; n++) {
      const d = cal.fromWorld(n);
      assert.equal(cal.toWorld(d), n);
      // contiguity: next day is either day+1 in the same month, or day 1 of a later month/year
      if (d.year === prev.year && d.month === prev.month) assert.equal(d.day, prev.day + 1);
      else assert.equal(d.day, 1);
      prev = d;
    }
  }
});

test("months that only exist in some years, and intercalary months", () => {
  assert.equal(imp.monthExists(5, 2), true);
  assert.equal(imp.monthExists(5, 3), false);
  assert.equal(imp.daysInYear(9), 30 + 30 + 5 + 31 + 29 + 3 + 30);           // Blood Moon year (9-2=7), no Ashday (9-1=8)
  assert.equal(imp.daysInYear(4), 30 + 30 + 5 + 31 + 29 + 1 + 30);           // Ashday (4-1=3), no Blood Moon
  assert.throws(() => imp.toWorld({ year: 3, month: 5, day: 1 }), RangeError);
});

test("fc-date parsing follows Calendarium's rules", () => {
  const ok = (v: unknown) => { const r = imp.parseFc(v); assert.ok(r.ok && "value" in r, JSON.stringify(r)); return (r as any).value; };
  assert.deepEqual(ok("1040-04-12").date, { year: 1040, month: 3, day: 12 });      // numeric month is 1-based
  assert.ok(!imp.parseFc("1040-03-12").ok, "month 3 is the 5-day Midsun Fest: intercalary months count in numbering, as in Calendarium");
  assert.deepEqual(ok("1040-Thaw-12").date, { year: 1040, month: 1, day: 12 });    // month name prefix
  assert.deepEqual(ok("1040-midsun-5").date, { year: 1040, month: 2, day: 5 });    // case-insensitive
  assert.deepEqual(ok("-55-01-01").date, { year: -55, month: 0, day: 1 });         // negative year
  assert.equal(ok("1040-04-12-b").order, "b");                                      // 4th segment = order
  assert.equal(ok("1040").precision, "year");
  assert.equal(ok("1040-02").precision, "month");
  assert.deepEqual(ok({ year: 1040, month: 4, day: 12 }).date, { year: 1040, month: 3, day: 12 }); // object form
  const num = imp.parseFc(1040);
  assert.ok(num.ok && num.warnings.length === 1, "bare numbers parse, with a warning");
  assert.ok("recurring" in (imp.parseFc("*-03-12") as any));
  assert.ok(!imp.parseFc("1040-13-01").ok);
  assert.ok(!imp.parseFc("1040-01-31").ok);
  assert.ok(!imp.parseFc("1041-Blood-01").ok, "Blood Moon doesn't occur in 1041");
});

test("canonical fc-date strings are zero-padded and round-trip", () => {
  const p = { date: { year: 312, month: 0, day: 1 }, precision: "day" as const };
  assert.equal(imp.formatFc(p), "0312-01-01");
  assert.equal(imp.formatFc({ ...p, precision: "year" }), "0312");
  assert.equal(imp.formatFc({ date: { year: -55, month: 3, day: 9 }, precision: "day" }), "-0055-04-09");
  for (const s of ["0312-01-01", "1040-07-30", "-0055-04-09", "0312", "1040-02"]) {
    const r = imp.parseFc(s) as any;
    assert.equal(imp.formatFc(r.value), s);
  }
});

test("partial dates are spans", () => {
  const r = imp.parseFc("1040") as any;
  const [a, b] = imp.span(r.value);
  assert.equal(b - a + 1, imp.daysInYear(1040));
  const m = imp.parseFc("1040-04") as any;
  const [c, d] = imp.span(m.value);
  assert.equal(d - c + 1, 31);
});

test("eras and long dates", () => {
  assert.equal(imp.formatLong({ year: 1040, month: 0, day: 12 }), "12 Frostmere 1040 AE");
  assert.equal(imp.era(300)?.abbr, "AA");
});

test("temporal properties: step, linear, unknown-before-first, plain fallback", () => {
  const data = {
    ruler: "[[Queen Isra]]", "ruler@1012": "[[King Aldric]]", "ruler@1038-04-02": "[[Queen Isra]]",
    population: 42000, "population@0900": 8000, "population@1040": 42000,
    motto: "Steel and Salt",
  };
  const at = (y: number, m = 0, d = 1) => imp.toWorld({ year: y, month: m, day: d });
  const ruler = datedValues(data, "ruler", imp);
  assert.equal(valueAt(ruler, at(1000)), UNKNOWN);
  assert.equal(valueAt(ruler, at(1020)), "[[King Aldric]]");
  assert.equal(valueAt(ruler, at(1038, 3, 1)), "[[King Aldric]]");
  assert.equal(valueAt(ruler, at(1038, 3, 2)), "[[Queen Isra]]");
  assert.equal(valueAt(ruler, "timeless"), "[[Queen Isra]]");
  const pop = datedValues(data, "population", imp);
  const mid = valueAt(pop, Math.round((at(900) + at(1040)) / 2), "linear") as number;
  assert.ok(Math.abs(mid - 25000) < 50, String(mid));
  assert.equal(valueAt(datedValues(data, "motto", imp), at(5)), "Steel and Salt");
});

test("scenario times: clock times and rounds", () => {
  assert.equal(parseScenarioTime("05:30"), 330);
  assert.equal(parseScenarioTime("D2 06:00"), 1440 + 360);
  assert.equal(parseScenarioTime("R1"), 0);
  assert.equal(parseScenarioTime("R3", { roundSeconds: 6 }), 0.2);
  assert.equal(parseScenarioTime("R3:2", { roundSeconds: 6, turnsPerRound: 4 }), 0.2 + 0.025);
});

test("performance: conversions and 'active at T' over 10,000 notes", () => {
  let t0 = performance.now();
  let acc = 0;
  for (let i = 0; i < 1_000_000; i++) acc += imp.fromWorld(i * 37 - 5_000_000).year;
  const convUs = ((performance.now() - t0) * 1000) / 1_000_000;

  // 10,000 notes with random spans over 3,000 years, 20% with no end
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const spans: Span[] = [];
  for (let i = 0; i < 10_000; i++) {
    const from = imp.daysBeforeYear(Math.floor(rnd() * 3000) - 500);
    spans.push({ id: i, from, to: rnd() < 0.2 ? Infinity : from + Math.floor(rnd() * 365 * 80) });
  }
  const idx = new SpanIndex(spans);
  t0 = performance.now();
  let hits = 0;
  const Q = 2000;
  for (let q = 0; q < Q; q++) hits += idx.activeAt(imp.daysBeforeYear(-500 + (q * 3000) / Q), 365).length;
  const queryMs = (performance.now() - t0) / Q;
  // brute-force check of one query
  const t = imp.daysBeforeYear(1040);
  const brute = spans.filter((s) => s.from <= t && s.to + 365 >= t).map((s) => s.id).sort();
  assert.deepEqual(idx.activeAt(t, 365).sort(), brute);
  console.log(`  date conversion: ${convUs.toFixed(3)} µs each; activeAt over 10k notes: ${queryMs.toFixed(3)} ms per query (avg ${Math.round(hits / Q)} hits)`);
  assert.ok(queryMs < 2, `activeAt too slow: ${queryMs} ms`);
  assert.ok(acc !== 0);
});
