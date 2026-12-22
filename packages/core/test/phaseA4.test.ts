import { test } from "node:test";
import assert from "node:assert/strict";
import { Calendar, mergeCalendarium, parseCalendarYaml, writeCalendarText } from "../src/calendar.ts";
import { computedEclipses, eclipseLabel, eclipses, eclipsesOn, measuredRates, moonDays, placedSkyIssue, skyChoices, skyErrors, startFor } from "../src/almanac/sky.ts";
import { compileWhen, neverHolds, nextWhen, whenChoices, whenHolds, whenSpans, whenWithin } from "../src/almanac/when.ts";
import { monthPage, yearPage } from "../src/almanac/month.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { compileQuery } from "../src/query.ts";
import { playerFiles } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";

const AVASAR = `name: Avasar
epoch-name: APC
weekdays: [ Auridar, Saidar, Gadar, Avadar, Epidar, Yondar, Delidar ]
months:
${["Cirsyl", "Sahr", "Inora", "Scarnoc", "Orzen", "Verra", "Nerduva", "Sensari", "Zermid", "Loutrix", "Hurise", "Duvria", "Merthim", "Vedzer", "Aznoc", "Nocsyl"].map((m) => `  - { name: ${m}, days: ${m === "Zermid" ? 38 : 41} }`).join("\n")}
seasons:
  - { name: Winter, from: Nocsyl }
  - { name: Summer, from: Nerduva }
moons:
  - { name: Junon, cycle: 81.642, note: "[[Cosmology#Junon]]", eclipses: { solar: { partial: 0.4, total: 2 }, lunar: { partial: 1, total: 5 }, nodes: 18.6, start: 202.899, colour: red } }
  - { name: Brudash, cycle: 40.821, eclipses: { nodes: 7.3 } }
double-eclipses:
  - { name: Sovereign Eclipse, moons: [ Junon, Brudash ], every: 30 }
`;
const parse = (text: string) => { const r = parseCalendarYaml("c", text); assert.deepEqual(r.errors, []); return new Calendar(r.def!); };
const world = async (notes: Record<string, string> = {}, calendar = AVASAR) => {
  const v = new Vault(new MemoryFileService({ "_worldbuilder/config.yaml": "default-calendar: c\n", "_worldbuilder/calendars/c.yaml": calendar, "Cosmology.md": "# Cosmology\n## Junon\n", ...notes }));
  await v.load();
  return v;
};
const at = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const fc = (v: Vault, t: number) => v.calendars.fc(t);
const q = (v: Vault, src: string) => { const r = compileWhen(src, v); return r.ok ? r : assert.fail(`${src}: ${r.error}`); };
const bad = (v: Vault, src: string) => { const r = compileWhen(src, v); return r.ok ? assert.fail(`${src} should not compile`) : r.error; };
const next = (v: Vault, src: string, from: string, dir: 1 | -1 = 1) => { const r = nextWhen(q(v, src), at(v, from), dir); return r && (r.from === r.to ? fc(v, r.from) : `${fc(v, r.from)}..${fc(v, r.to)}`); };
const within = (got: number, want: number, by: number, what: string) => assert.ok(Math.abs(got / want - 1) <= by, `${what}: every ${got}, wanted ${want}`);

test("Avasar's eclipses come as often as its lore says, over 2,000 years", () => {
  const rates = measuredRates(parse(AVASAR), 2000), get = (k: string) => rates.find((r) => r.kind === k)!.every;
  for (const [k, want] of [["total-solar", 2], ["partial-solar", 0.4], ["total-lunar", 5], ["partial-lunar", 1], ["double", 30]] as const) within(get(k), want, 0.05, k);
});

test("rates hold for an Earth-like moon and for cycles that have nothing to do with each other", () => {
  const months = "months:\n" + Array.from({ length: 12 }, (_, i) => `  - { name: M${i}, days: ${i % 2 ? 30 : 31} }`).join("\n");
  const earth = parse(`name: E\n${months}\nmoons:\n  - { name: Moon, cycle: 29.530588, eclipses: { solar: { total: 1.5, partial: 0.7 }, lunar: { total: 1.4 } } }\n`);
  for (const r of measuredRates(earth, 10000)) within(r.every, r.kind === "partial-solar" ? 0.7 : r.kind === "total-solar" ? 1.5 : 1.4, 0.05, r.kind);
  const two = parse(`name: T\n${months}\nmoons:\n  - { name: A, cycle: 29.5, eclipses: { solar: { total: 2 } } }\n  - { name: B, cycle: 73, shift: 12, eclipses: { nodes: 9.1 } }\ndouble-eclipses:\n  - { name: Both, moons: [A, B], every: 300 }\n`);
  const both = measuredRates(two, 20000).find((r) => r.kind === "double")!.every;
  assert.ok(both > 150 && both < 600, `a rare double is only about right: ${both}`);
});

test("the same eclipses, whatever span is asked for", async () => {
  const cal = parse(AVASAR), v = await world(), a = 700_000, b = 900_000;
  const whole = computedEclipses(cal, a, b), parts = [];
  for (let t = a; t <= b; t += 777) parts.push(...computedEclipses(cal, t, Math.min(b, t + 776)));
  assert.deepEqual(parts, whole);
  assert.deepEqual(eclipses(v, a, b), whole);
  for (const e of whole.slice(0, 20)) assert.ok(eclipsesOn(v, e.day + 0.5).some((x) => x.kind === e.kind));
  // each on the moon's own new or full day, also before year 1
  for (const e of [...whole, ...computedEclipses(cal, -100_000, 0)]) assert.ok(moonDays(cal, cal.def.moons!.find((m) => m.name === e.moons[0])!, e.kind.endsWith("lunar") ? 0.5 : 0, e.day, e.day).length, JSON.stringify(e));
});

test("start puts a total eclipse on the chosen day", async () => {
  const cal = parse(AVASAR.replace(", start: 202.899", "")), junon = cal.def.moons![0];
  const y = (n: number) => cal.toWorld({ year: n, month: 0, day: 1 });
  for (const what of ["lunar", "solar"] as const) for (const day of moonDays(cal, junon, what === "lunar" ? 0.5 : 0, y(1167), y(1168) - 1)) {
    const r = startFor(cal, junon, what, day);
    assert.ok("start" in r);
    const c = new Calendar({ ...cal.def, moons: [{ ...junon, eclipses: { ...junon.eclipses, start: r.start } }, cal.def.moons![1]] });
    assert.ok(computedEclipses(c, day, day).some((e) => e.kind === `total-${what}` || e.kind === "double"), `${what} ${day}`);
    assert.deepEqual(startFor(cal, junon, what, day + 5), { nearest: day });
  }
  const v = await world();
  assert.deepEqual(eclipsesOn(v, at(v, "1167-09-35")).map((e) => eclipseLabel(v, e)), ["Total lunar eclipse (Junon)"]);
  assert.equal(next(v, "eclipse = total-lunar", "1378-01-01"), "1378-04-24");
  assert.equal(next(v, "eclipse = total-solar", "1378-01-01"), "1379-11-26");
});

test("impossible settings are errors of the calendar, and none means none", async () => {
  const errs = (from: string, to: string) => parseCalendarYaml("c", AVASAR.replace(from, to)).errors.join("; ");
  assert.match(errs("partial: 0.4", "partial: 0.1"), /Junon: solar eclipses more often than it is new/);
  assert.match(errs("every: 30", "every: 1"), /can't come every 1 years/);
  assert.match(errs("[ Junon, Brudash ]", "[Junon, Bruda]"), /no moon "Bruda"/);
  assert.match(errs("[ Junon, Brudash ]", "[Brudash, Junon]"), /Brudash needs a rate/);
  const plain = parse("name: P\nmonths:\n  - { name: A, days: 30 }\nmoons:\n  - { name: M, cycle: 28 }\n");
  assert.deepEqual([computedEclipses(plain, 0, 1e5), measuredRates(plain), skyErrors(plain)], [[], [], []]);
});

test("a calendar's eclipse settings survive saving and Calendarium, with keys the app doesn't know", () => {
  const def = parse(AVASAR).def;
  assert.equal(writeCalendarText(AVASAR, def), AVASAR);
  const d = structuredClone(def);
  d.moons![0].eclipses!.lunar = { total: 7 };
  delete d.moons![0].eclipses!.start;
  d.doubleEclipses![0].every = 40;
  const out = writeCalendarText(AVASAR, d);
  assert.match(out, /lunar: \{ total: 7 \}, nodes: 18\.6, colour: red/);
  assert.deepEqual(parse(out).def, parse(writeCalendarText(null, d)).def);
  assert.deepEqual(parse(writeCalendarText(AVASAR, { ...def, doubleEclipses: [], moons: def.moons!.map((m) => ({ ...m, eclipses: undefined })) })).def.moons!.map((m) => m.eclipses), [undefined, undefined]);
  const merged = mergeCalendarium(def, { ...def, doubleEclipses: undefined, moons: [{ name: "Junon", cycle: 82 }] }, "h");
  assert.deepEqual([merged.moons![0].cycle, merged.moons![0].eclipses, merged.doubleEclipses], [82, def.moons![0].eclipses, def.doubleEclipses]);
});

test("a placed eclipse stands in for the computed one", async () => {
  const note = (more: string, type = "event") => `---\ntype: ${type}\n${more}\n---\n`;
  const v = await world({
    "Cataclysm.md": note("fc-date: 1167-09-35\nsky: Shattered Eclipse\nsky-moon: Junon"),
    "Off.md": note("fc-date: 1200-01-01\nsky: total lunar"),
    "Moonless.md": note("fc-date: 1200-01-01\nsky: total lunar\nsky-moon: Junn"),
    "Year.md": note("fc-date: 1167\nsky: lunar"),
    "Person.md": note("fc-date: 1167-01-01\nsky: total lunar", "character"),
    "Two.md": note("fc-date: 1300-05-05\nsky: Sovereign Eclipse"),
  });
  const day = at(v, "1167-09-35");
  assert.deepEqual(eclipses(v, day - 5, day + 5), [{ day, kind: "named", name: "Shattered Eclipse", moons: ["Junon"], note: "Cataclysm.md" }]);
  assert.deepEqual(eclipsesOn(v, at(v, "1300-05-05")).map((e) => [e.kind, e.moons.length]), [["double", 2]]);
  assert.equal(next(v, 'eclipse = "Shattered Eclipse"', "1378-01-01", -1), "1167-09-35");
  assert.equal(next(v, 'eclipse = "Shattered Eclipse"', "1378-01-01"), null);
  assert.ok(whenHolds(q(v, "eclipse = lunar"), day), "one at a full moon is a lunar one");
  const issue = (p: string) => placedSkyIssue(v, v.get(p)!);
  assert.equal(issue("Cataclysm.md"), undefined);
  assert.match(issue("Off.md")!, /without a full moon \(Junon\)/);
  assert.match(issue("Moonless.md")!, /no moon "Junn"/);
  assert.equal(issue("Person.md"), undefined);
  assert.deepEqual(v.historyChecks().filter((x) => x.kind === "sky").map((x) => x.note.path).sort(), ["Moonless.md", "Off.md", "Two.md"]);
  const picks = skyChoices(v, v.get("Year.md")!);
  assert.equal(picks.length, 8);
  assert.ok(picks.some((p) => p.day === day && p.what === "full"));
  assert.deepEqual(skyChoices(v, v.get("Cataclysm.md")!), []);
  assert.deepEqual(monthPage(v, 1167, 8).days[34].eclipses.map((e) => e.name), ["Shattered Eclipse"]);
  assert.ok(yearPage(v, 1167).vague.some((e) => e.n.title === "Year"));
});

test("conditions: every term, checked day by day against the calendar", async () => {
  const v = await world({ "Fest.md": "---\ntype: recurring-event\nfc-date: \"*-06-[1-8]\"\n---\n", "War.md": "---\ntype: event\nfc-date: 1378-02-10\nfc-end: 1378-02-20\n---\n" });
  const cal = v.calendars.default, d0 = at(v, "1378-01-01"), date = (t: number) => cal.fromWorld(t), full = (t: number) => moonDays(cal, cal.def.moons![0], 0.5, t, t).length > 0;
  const table: [string, (t: number) => boolean][] = [
    ["month = Verra", (t) => date(t).month === 5], ["month in (1, Verra)", (t) => [0, 5].includes(date(t).month)], ["month != Verra", (t) => date(t).month !== 5],
    ["day = 13", (t) => date(t).day === 13], ["day <= 8", (t) => date(t).day <= 8], ["day in (1, 2)", (t) => date(t).day <= 2],
    ["weekday = Gadar", (t) => cal.weekday(t) === "Gadar"],
    ["season = winter", (t) => [15, 0, 1, 2, 3, 4, 5].includes(date(t).month)],
    ["phase Junon = full", full], ["phase Junon in (full, new)", (t) => full(t) || moonDays(cal, cal.def.moons![0], 0, t, t).length > 0], ["not phase Junon = full", (t) => !full(t)],
    ["eclipse", (t) => eclipsesOn(v, t).length > 0], ["on [[Fest]]", (t) => date(t).month === 5 && date(t).day <= 8],
    ["on [[War]]", (t) => t >= d0 + 50 && t <= d0 + 60],
    ["within 3 days of (phase Junon = full)", (t) => [-3, -2, -1, 0, 1, 2, 3].some((k) => full(t + k))],
    ["within 2 days after (phase Junon = full)", (t) => full(t - 1) || full(t - 2)], ["within 2 days before (phase Junon = full)", (t) => full(t + 1) || full(t + 2)],
    ["month = Verra and (day = 1 or day = 3)", (t) => date(t).month === 5 && [1, 3].includes(date(t).day)],
  ];
  for (const [src, want] of table) {
    const c = q(v, src), days = Array.from({ length: 1400 }, (_, i) => d0 + i);
    assert.deepEqual(days.filter((t) => whenHolds(c, t)), days.filter(want), src);
    // the shortcuts of a search find the same days, both ways
    const spans = whenSpans(c, d0, d0 + 1399);
    assert.deepEqual(days.filter((t) => spans.some((s) => t >= s.from && t <= s.to)), days.filter(want), `spans: ${src}`);
    const begins = days.filter((t) => t > d0 && want(t) && !want(t - 1));
    if (begins.length) {
      assert.equal(nextWhen(c, d0)?.from, begins[0], `next: ${src}`);
      assert.equal(nextWhen(c, d0 + 1400, -1)?.from, begins.at(-1), `previous: ${src}`);
    }
  }
  assert.equal(next(v, "season = winter", "1378-08-01"), "1378-16-01..1379-06-41", "a season runs over the new year");
});

test("a condition that can't be read says what is wrong", async () => {
  const loop = (to: string) => `---\ntype: event\noccurs: "on [[${to}]]"\n---\n`;
  const v = await world({ "A.md": loop("B"), "B.md": loop("A"), "Self.md": loop("Self"), "Undated.md": "---\ntype: event\n---\n" });
  const table: [string, RegExp][] = [
    ["season = wintr", /no season "wintr"; did you mean Winter/], ["month = Vera", /did you mean Verra/], ["weekday = Gadr", /did you mean Gadar/], ["phase Juno = full", /no moon "Juno"; did you mean Junon/],
    ["phase = full", /needs a moon here, like phase Junon = full/], ["phase Junon = ful", /did you mean full/], ["eclipse = total-luna", /did you mean "?total-lunar/], ["seson = winter", /did you mean season/],
    ["month > 3", /takes =, != or in/], ["day = Verra", /isn't a day/], ["on [[Nobody]]", /no note "Nobody"/], ["on [[Undated]]", /has no date/], ["on [[A]]", /leads back to A/],
    ["within 3 days of (seson = x)", /did you mean season/], ["within 0 days of (eclipse)", /1 to 1000/], ["within 3 days of", /./], ["season = winter and", /./], ["", /nothing yet/], ["day in (1, 2", /closing \)/],
  ];
  for (const [src, re] of table) assert.match(bad(v, src), re, src);
  const at3 = compileWhen("within 3 days of (month = Vera)", v);
  assert.equal(!at3.ok && at3.at, "within 3 days of (month = ".length, "the place of an error inside brackets");
  assert.match(v.hints(v.get("Self.md")!).find((h) => h.key === "occurs")!.message, /leads back to Self/);
  assert.match(bad(await world({}, AVASAR.replace(/moons:[\s\S]*/, "")), "eclipse"), /no eclipses yet/);
});

test("occurs: a note that takes place whenever its condition holds", async () => {
  const v = await world({
    "Vigil.md": '---\ntype: recurring-event\noccurs: "season = winter and phase Junon = full"\nlasts: 3\n---\n',
    "Both.md": '---\ntype: recurring-event\nfc-date: "*-01-01"\noccurs: "eclipse"\n---\n',
    "Never.md": '---\ntype: recurring-event\noccurs: "day = 42"\n---\n',
    "Once.md": '---\ntype: event\nfc-date: 1378-02-10\n---\n', "Rare.md": '---\ntype: event\noccurs: "on [[Once]]"\n---\n',
  });
  const n = (p: string) => v.get(p)!, t = at(v, "1378-01-01"), y = v.calendars.default.meanYear;
  const vigils = v.time.occurrences(n("Vigil.md"), t, t + y);
  assert.ok(vigils.length >= 3 && vigils.every((o) => o.to - o.from === 2));
  assert.deepEqual(v.time.nextOccurrence(n("Vigil.md"), t), vigils.find((o) => o.from > t));
  assert.deepEqual([0, 2, 3].map((k) => v.time.onMap(n("Vigil.md"), vigils[1].from + k)), [true, true, false]);
  assert.ok(monthPage(v, 1378, v.calendars.default.fromWorld(vigils[1].from).month).days.some((d) => d.entries.some((e) => e.n.title === "Vigil")));
  assert.match(v.time.noteTime(n("Both.md")).warnings.join(), /occurs is ignored/);
  assert.equal(v.time.nextOccurrence(n("Both.md"), t)!.from, at(v, "1379-01-01"));
  assert.deepEqual(["Vigil.md", "Never.md", "Rare.md"].map((p) => v.time.neverOccurs(n(p))), [false, true, false]);
  assert.ok(v.historyChecks().some((x) => x.note.path === "Never.md" && /never holds/.test(x.text)));
});

test("dated(…) filters notes by their own date; a year alone can't tell", async () => {
  const ev = (d: string) => `---\ntype: event\nfc-date: ${d}\n---\n`;
  const v = await world({ "Day.md": ev("1200-02-03"), "Month.md": ev("1200-02"), "Year.md": ev("1200"), "Summer.md": ev("1200-08-01"), "None.md": "---\ntype: event\n---\n" });
  const names = (src: string) => { const r = compileQuery(src, v.queryContext()); assert.ok(r.ok, r.ok ? "" : r.error); return [...v.notes.values()].filter((n) => r.test(n)).map((n) => n.title).sort(); };
  assert.deepEqual(names("dated(season = winter)"), ["Day", "Month"]);
  assert.deepEqual(names("dated(month = Sahr and day <= 5)"), ["Day"]);
  assert.deepEqual(names("type = event and not dated(season = winter)"), ["None", "Summer", "Year"]);
  const r = compileQuery("dated(season = wintr)", v.queryContext());
  assert.ok(!r.ok && /did you mean Winter/.test(r.error));
});

test("the ready-made searches all work, and are quick", async () => {
  const v = await world({ "Fest.md": "---\ntype: recurring-event\nfc-date: \"*-06-[1-8]\"\n---\n", "Folk/Fest.md": "---\ntype: recurring-event\nfc-date: \"*-07-01\"\n---\n", "Dark.md": "---\ntype: event\nfc-date: 1167-09-35\nsky: Shattered Eclipse\n---\n" });
  const all = whenChoices(v), t = at(v, "1378-01-01");
  assert.ok(["Total lunar eclipse", "Sovereign Eclipse", "Shattered Eclipse", "Full Junon", "New Brudash", "Winter"].every((l) => all.some((c) => c.label === l)));
  for (const c of all) if (c.label !== "Shattered Eclipse") assert.ok(nextWhen(q(v, c.src), t), c.src);
  assert.notEqual(nextWhen(q(v, all.filter((c) => c.label === "Fest")[0].src), t)!.from, nextWhen(q(v, all.filter((c) => c.label === "Fest")[1].src), t)!.from);
  for (const c of whenWithin(v)) q(v, c.src);
  const fresh = await world(), t0 = performance.now();
  assert.ok(nextWhen(q(fresh, "eclipse = total-lunar and season = winter"), t));
  assert.ok(performance.now() - t0 < 100);
  assert.equal(neverHolds(q(fresh, "month = Verra and day = 42")), true);
});

test("players get no hidden note through a moon or a condition", async () => {
  const v = await world({
    "Cult.md": "---\ntype: recurring-event\nsecret: true\nfc-date: \"*-01-05\"\n---\n",
    "Cosmology.md": "---\nsecret: true\n---\n", "Known.md": "---\ntype: recurring-event\nfc-date: \"*-01-05\"\n---\n",
    "Fair.md": '---\ntype: recurring-event\noccurs: "within 2 days after (on [[Cult]])"\n---\n', "Open.md": '---\ntype: recurring-event\noccurs: "on [[Known]]"\n---\n',
  });
  const { files } = playerFiles(v, {});
  for (const [p, text] of files) assert.ok(!/Cult|Cosmology/.test(text), `${p} names a hidden note`);
  assert.ok(!files.get("Fair.md")!.includes("occurs"));
  assert.ok(files.get("Open.md")!.includes("on [[Known]]"));
  const cal = files.get("_worldbuilder/calendars/c.yaml")!;
  assert.deepEqual(parse(cal).def.moons![0].eclipses, v.calendars.default.def.moons![0].eclipses);
  const open = await world();
  assert.equal(playerFiles(open, {}).files.get("_worldbuilder/calendars/c.yaml"), AVASAR);
});
