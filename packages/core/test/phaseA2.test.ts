import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Calendar, parseCalendarYaml } from "../src/calendar.ts";
import { describeRecurring, everOccurs, nextInPattern, parseRecurring, patternSpans, type RecurPattern } from "../src/almanac/recur.ts";
import { compileQuery } from "../src/query.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { NodeFileService } from "../src/node-file-service.ts";
import { Vault } from "../src/vault.ts";

const CAL = `name: Plain
months:
  - { name: Ice, days: 30 }
  - { name: Thaw, days: 28 }
  - { name: Bud, days: 31 }
  - { name: Fest, days: 5, every: 3, intercalary: true }
  - { name: Fog, days: 30 }
leap-days:
  - { name: Extra, month: Thaw, every: 4 }
`;
const cal = new Calendar(parseCalendarYaml("plain", CAL).def!);
const pat = (raw: unknown, lasts?: unknown, c = cal): RecurPattern => { const p = parseRecurring(raw, c, lasts); if ("error" in p) assert.fail(p.error); return p; };
const err = (raw: unknown) => { const p = parseRecurring(raw, cal); return "error" in p ? p.error : assert.fail(`${raw} should not parse`); };
const day = (y: number, m: number, d: number) => cal.toWorld({ year: y, month: m - 1, day: d });
const show = (t: number) => { const d = cal.fromWorld(t); return `${d.year}-${d.month + 1}-${d.day}`; };
const list = (p: RecurPattern, y0: number, y1: number) => patternSpans(cal, p, day(y0, 1, 1), day(y1 + 1, 1, 1) - 1).map((o) => (o.from === o.to ? show(o.from) : `${show(o.from)}..${show(o.to)}`));

test("the notation: which days each form gives", () => {
  const table: [unknown, unknown, number, number, string[]][] = [
    ["*-01-21", undefined, 1, 2, ["1-1-21", "2-1-21"]],
    ["*-01-[1-8]", undefined, 1, 2, ["1-1-1..1-1-8", "2-1-1..2-1-8"]],
    ["*-*-13", undefined, 1, 1, ["1-1-13", "1-2-13", "1-3-13", "1-5-13"]],           // Fest has 5 days, and not this year
    ["[2-*]-01-01", undefined, 1, 3, ["2-1-1", "3-1-1"]],
    ["[*-2]-01-01", undefined, 1, 4, ["1-1-1", "2-1-1"]],
    ["[2-3]-01-01", undefined, 1, 5, ["2-1-1", "3-1-1"]],
    ["*-02-29", undefined, 1, 8, ["4-2-29", "8-2-29"]],                              // the leap day
    ["*-04-02", undefined, 1, 6, ["3-4-2", "6-4-2"]],                                // a month of every third year
    ["*-02-[27-31]", undefined, 3, 4, ["3-2-27..3-2-28", "4-2-27..4-2-29"]],         // cut to the month
    ["*-Bud-01", undefined, 1, 1, ["1-3-1"]],
    ["*-03", undefined, 1, 1, ["1-3-1..1-3-31"]],
    ["*-[1-2]", undefined, 1, 1, ["1-1-1..1-2-28"]],                                 // months in a row are one
    ["*-[1-3]-10", undefined, 1, 1, ["1-1-10", "1-2-10", "1-3-10"]],
    ["*-01-28", 5, 1, 1, ["1-1-28..1-2-2"]],                                         // over the end of the month
    ["*-05-29", 4, 1, 1, ["0-5-29..1-1-2", "1-5-29..2-1-2"]],                                         // over the new year
    [{ year: "*", month: 1, day: 21 }, undefined, 1, 1, ["1-1-21"]],
    [{ month: 1, day: 21 }, undefined, 1, 1, ["1-1-21"]],
  ];
  for (const [raw, lasts, a, b, want] of table) assert.deepEqual(list(pat(raw, lasts), a, b), want, JSON.stringify(raw));
});

test("what can't be read, and what gets a warning", () => {
  assert.match(err("*-Nowhere-01"), /no month "Nowhere"/);
  assert.match(err("*-13-01"), /no month "13"/);
  assert.match(err("*-01-x"), /isn't a day/);
  assert.match(err("*-01-0"), /isn't a day/);
  assert.match(err("*-01-[1-2-3]"), /isn't a range/);
  const back = pat("*-01-[8-1]");
  assert.deepEqual(back.day, [1, 8]);
  assert.match(back.warnings[0], /backwards/);
  assert.match(pat("*-01-[5-*]").warnings[0], /open range of days/);
  assert.match(pat("*-01-01", "a week").warnings[0], /whole number/);
  assert.equal(pat("*-01-01", "3").lasts, 3);
  assert.deepEqual(pat("[1186-*]-02-01").warnings, []);
  assert.equal(everOccurs(cal, pat("*-01-31")), false);
  assert.equal(everOccurs(cal, pat("*-02-29")), true);
  assert.equal(everOccurs(cal, pat("[1-3]-02-29")), false);
});

test("in words, and the next time", () => {
  assert.equal(describeRecurring(cal, pat("*-01-[1-8]")), "Every year, 1–8 Ice");
  assert.equal(describeRecurring(cal, pat("*-*-13")), "Every month, day 13");
  assert.equal(describeRecurring(cal, pat("[1186-*]-02-01", 5)), "Every year from 1186, 1 Thaw, for 5 days");
  assert.equal(describeRecurring(cal, pat("*-03")), "Every year, all of Bud");
  assert.equal(show(nextInPattern(cal, pat("*-01-21"), day(5, 1, 21))!.from), "6-1-21");
  assert.equal(show(nextInPattern(cal, pat("*-02-29"), day(5, 1, 1))!.from), "8-2-29");
  assert.equal(nextInPattern(cal, pat("[*-4]-01-01"), day(5, 1, 1)), undefined);
  assert.equal(show(nextInPattern(cal, pat("[900-*]-01-01"), day(5, 1, 1))!.from), "900-1-1");
});

test("properties: every occurrence fits its pattern, and a split span gives the same list", () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const seg = (max: number) => { const k = rnd(4); if (k === 0) return "*"; const a = 1 + rnd(max), b = 1 + rnd(max); return k === 1 ? `[${Math.min(a, b)}-${Math.max(a, b)}]` : String(a); };
  for (let i = 0; i < 400; i++) {
    const raw = `${rnd(3) ? "*" : `[${rnd(20)}-${20 + rnd(20)}]`}-${seg(5)}-${seg(31)}`, lasts = rnd(3) ? undefined : 1 + rnd(400);
    const p = pat(raw, lasts), a = day(rnd(30), 1, 1) + rnd(100), b = a + rnd(3000), mid = a + rnd(b - a + 1);
    const all = patternSpans(cal, p, a, b);
    for (const o of all) {
      const d = cal.fromWorld(o.from);
      assert.ok(o.to >= a && o.from <= b, raw);
      for (const [r, v] of [[p.year, d.year], [p.month, d.month], [p.day ?? [null, null], d.day]] as const) assert.ok((r[0] === null || v >= r[0]) && (r[1] === null || v <= r[1]), `${raw} gave ${show(o.from)}`);
    }
    const key = (o: { from: number; to: number }) => `${o.from}:${o.to}`;
    const split = new Set([...patternSpans(cal, p, a, mid), ...patternSpans(cal, p, mid + 1, b)].map(key));
    assert.deepEqual([...split].sort(), [...new Set(all.map(key))].sort(), `${raw} lasts ${lasts}`);
  }
});

/** The Festival of Remembrance (ALMANAC.md §8, A2), in a small world with a leap day. */
const world = async (extra: Record<string, string> = {}) => {
  const files = new MemoryFileService({
    "_worldbuilder/config.yaml": "default-calendar: plain\n",
    "_worldbuilder/calendars/plain.yaml": CAL,
    "Velmira.md": "---\ntype: city\nspace: world\ncoords: [10, 10]\n---\n",
    "Remembrance.md": "---\ntype: recurring-event\nkind: festival\nfc-date: \"*-03-[1-8]\"\nspace: world\ncoords: [10, 11]\n---\n",
    "Leapfeast.md": "---\ntype: recurring-event\nfc-date: \"*-02-29\"\nspace: world\ncoords: [12, 10]\n---\n",
    "War.md": "---\ntype: war\nfc-date: \"0002-01-01\"\nfc-end: \"0003-01-01\"\n---\n",
    ...extra,
  });
  const v = new Vault(files); await v.load(); return v;
};

test("a festival is on the map only while it takes place; a leap-day one only in leap years", async () => {
  const v = await world();
  const at = (t: number | null) => v.placedAt("world", t).map((x) => x.n.title).sort();
  assert.deepEqual(at(null), ["Leapfeast", "Remembrance", "Velmira"]);
  for (const y of [1, 2, 3, 4, 5]) {
    assert.deepEqual(at(day(y, 3, 1)), ["Remembrance", "Velmira"]);
    assert.deepEqual(at(day(y, 3, 8) + 0.9), ["Remembrance", "Velmira"], "playback passes parts of a day");
    assert.deepEqual(at(day(y, 3, 9)), ["Velmira"]);
    assert.deepEqual(at(day(y, 3, 1) - 1), y === 4 ? ["Leapfeast", "Velmira"] : ["Velmira"]);
  }
  const n = v.get("Remembrance.md")!;
  assert.equal(v.time.exists(n, day(1, 1, 1)), true, "it exists all year (D-A10)");
  const w = await world({ "_worldbuilder/types/place.yaml": "name: Place\n", "_worldbuilder/types/city.yaml": "name: City\nextends: place\n", "Velmira.md": "---\ntype: city\nfc-date: \"*-01-01\"\nspace: world\ncoords: [10, 10]\n---\n" });
  assert.deepEqual(w.placedAt("world", day(1, 1, 2)).map((x) => x.n.title), ["Velmira"], "a place with a repeating date doesn't vanish");
  assert.deepEqual(v.time.occurrences(v.get("War.md")!, 0, 9999), []);
});

test("recurring and occurring in filters", async () => {
  const v = await world();
  const q = (text: string, t: number | null) => {
    const r = compileQuery(text, v.queryContext(t));
    assert.ok(r.ok, text);
    return [...v.notes.values()].filter((n) => r.test(n)).map((n) => n.title).sort();
  };
  assert.deepEqual(q("recurring", null), ["Leapfeast", "Remembrance"]);
  assert.deepEqual(q("occurring", null), []);
  assert.deepEqual(q("occurring", day(1, 3, 4)), ["Remembrance"]);
  assert.deepEqual(q("occurring", day(1, 3, 20)), []);
  assert.deepEqual(q("recurring and not occurring", day(4, 2, 29)), ["Remembrance"]);
});

test("fc-end on a repeating date is ignored with a warning; a date no year has is a check", async () => {
  const v = await world({
    "Ended.md": "---\ntype: event\nfc-date: \"*-01-01\"\nfc-end: \"0004-01-01\"\n---\n",
    "Never.md": "---\ntype: event\nfc-date: \"*-01-31\"\n---\n",
    "Bad.md": "---\ntype: event\nfc-date: \"*-Nowhere-01\"\n---\n",
  });
  const t = v.time.noteTime(v.get("Ended.md")!);
  assert.equal(t.recurring, true);
  assert.equal(t.to, Infinity);
  assert.match(t.warnings.join(), /fc-end is ignored/);
  assert.match(v.time.noteTime(v.get("Bad.md")!).errors.join(), /no month "Nowhere"/);
  assert.equal(v.time.noteTime(v.get("Bad.md")!).recurring, false);
  assert.deepEqual(v.historyChecks().filter((i) => i.kind === "recurring").map((i) => i.note.title), ["Never"]);
});

test("months in object dates are numbered from 1, as Calendarium reads them", () => {
  const r = cal.parse({ year: 5, month: 3, day: 12 });
  assert.ok(r.ok && "value" in r);
  assert.deepEqual((r as { value: { date: unknown } }).value.date, { year: 5, month: 2, day: 12 });
});

test("Erathis: Midsun Fair every year, Starfall Vigil in leap years", async () => {
  const v = new Vault(new NodeFileService(fileURLToPath(new URL("../../../examples/Erathis", import.meta.url)))); await v.load();
  const c = v.calendars.default, note = (t: string) => [...v.notes.values()].find((n) => n.title === t)!;
  const years = (t: string) => v.time.occurrences(note(t), c.toWorld({ year: 1036, month: 0, day: 1 }), c.toWorld({ year: 1044, month: 11, day: 30 })).map((o) => c.fromWorld(o.from).year);
  assert.equal(years("Midsun Fair").length, 9);
  assert.deepEqual(years("Starfall Vigil"), [1036, 1040, 1044]);
});
