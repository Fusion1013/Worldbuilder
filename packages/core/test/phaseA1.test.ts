import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Calendar, mergeCalendarium, parseCalendarYaml, writeCalendarText } from "../src/calendar.ts";
import { seasonAt, seasonSpans, seasonStart, yearPoints } from "../src/almanac/seasons.ts";
import { compileWhere, localityQueryParts, matchNote, rangeOf, testWhere, whereRegion } from "../src/where.ts";
import { compileQuery } from "../src/query.ts";
import { inShape, writeShapeFile, type MultiPoly, type Pt } from "../src/geometry.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { NodeFileService } from "../src/node-file-service.ts";
import { parseSchema, writeSchemaText, STARTER_SCHEMAS } from "../src/schema.ts";
import { Vault } from "../src/vault.ts";

const CAL = `# Four seasons of three months
name: Plain
months:
  - { name: Ice, days: 30 }
  - { name: Thaw, days: 30 }
  - { name: Bud, days: 30 }
  - { name: Sun, days: 30 }
  - { name: Fest, days: 5, every: 4, intercalary: true }
  - { name: Gold, days: 30 }
  - { name: Fog, days: 30 }
leap-days:
  - { name: Extra, month: Thaw, every: 2 }
seasons:
  - { name: Winter, from: Fog 16, color: "#a8c5da", mood: dark } # the long one
  - { name: Spring, from: Thaw 31 }
  - { name: Summer, from: Sun }
  - { name: Festival, from: 5 }
  - { name: Autumn, from: Gold }
`;
const make = (text = CAL) => { const r = parseCalendarYaml("plain", text); assert.deepEqual(r.errors, []); return new Calendar(r.def!); };
const on = (c: Calendar, y: number, m: string, d: number) => c.toWorld({ year: y, month: c.def.months.findIndex((x) => x.name === m), day: d });

test("seasons: over the new year, on leap days, in months that don't occur every year", () => {
  const c = make();
  const s = (y: number, m: string, d: number, south = false) => seasonAt(c, on(c, y, m, d), south)?.name;
  assert.equal(s(1, "Fog", 15), "Autumn");
  assert.equal(s(1, "Fog", 16), "Winter");
  assert.equal(s(2, "Ice", 1), "Winter");
  assert.equal(s(2, "Thaw", 30), "Winter");
  assert.equal(s(2, "Thaw", 31), "Spring");   // year 2 has the leap day
  assert.equal(s(3, "Bud", 1), "Spring");     // year 3 hasn't: the next day there is
  assert.equal(s(4, "Fest", 1), "Festival");
  assert.equal(s(4, "Gold", 1), "Autumn");
  assert.equal(s(3, "Gold", 1), "Autumn");    // no Fest in year 3
  assert.equal(seasonAt(c, on(c, 1, "Fog", 16) + 0.7)?.name, "Winter");
  assert.equal(s(1, "Ice", 1, true), "Winter", "without southern-seasons, the same everywhere");
  assert.equal(seasonAt(make(CAL.slice(0, CAL.indexOf("seasons:"))), 5), undefined);
  const one = make(CAL.slice(0, CAL.indexOf("seasons:")) + "seasons:\n  - { name: Rain, from: Bud }\n");
  assert.equal(seasonAt(one, 0)?.name, "Rain");
});

test("seasons south of the equator, spans and steps", () => {
  const c = make(CAL + "southern-seasons: opposite\n");
  assert.equal(seasonAt(c, on(c, 1, "Ice", 1))?.name, "Winter");
  assert.equal(seasonAt(c, on(c, 1, "Ice", 1), true)?.name, "Summer");
  const spans = seasonSpans(c, on(c, 3, "Ice", 1), on(c, 4, "Ice", 1));
  assert.deepEqual(spans.map((x) => x.season.name), ["Winter", "Spring", "Summer", "Autumn", "Winter"]);
  assert.equal(spans[0].from, on(c, 3, "Ice", 1));
  for (let i = 1; i < spans.length; i++) assert.equal(spans[i].from, spans[i - 1].to);
  // the spans and the single days agree over eight years
  for (const x of seasonSpans(c, 0, c.daysBeforeYear(8))) for (let d = x.from; d < x.to; d++) assert.equal(seasonAt(c, d)?.name, x.season.name, String(d));
  assert.equal(seasonStart(c, on(c, 3, "Bud", 9), 1), on(c, 3, "Sun", 1));
  assert.equal(seasonStart(c, on(c, 3, "Sun", 1), -1), on(c, 3, "Bud", 1));
  assert.equal(seasonStart(c, on(c, 3, "Fog", 20), 1), on(c, 4, "Thaw", 31));
  assert.ok(yearPoints(c).some((p) => p.north?.name === "Festival"), "a month that isn't in every year is a time of year too");
});

test("reading and writing seasons keeps what the file says", () => {
  const d = parseCalendarYaml("plain", CAL).def!;
  assert.equal(writeCalendarText(CAL, d), CAL);
  const next = writeCalendarText(CAL, { ...d, seasons: d.seasons!.map((s) => (s.name === "Winter" ? { ...s, day: undefined } : s)), southernSeasons: "opposite" });
  assert.match(next, /name: Winter, from: Fog, color: "#a8c5da", mood: dark \}\s+# the long one/);
  assert.match(next, /southern-seasons: opposite/);
  // a renamed month takes its season along
  const renamed = writeCalendarText(CAL, { ...d, months: d.months.map((m) => (m.name === "Sun" ? { ...m, name: "Highsun" } : m)) });
  assert.match(renamed, /name: Summer, from: Highsun/);
  assert.match(parseCalendarYaml("x", CAL.replace("from: Sun", "from: Snu")).errors[0], /season Summer: "Snu" isn't a month/);
  assert.match(parseCalendarYaml("x", CAL + "southern-seasons: same\n").errors[0], /opposite/);
  // a re-import that puts a month in front
  const m = mergeCalendarium(d, { id: "x", name: "Plain", months: [{ name: "New", length: 9 }, ...d.months] }, "h");
  assert.equal(m.months[m.seasons!.find((s) => s.name === "Summer")!.month].name, "Sun");
});

const sq = (x0: number, y0: number, x1: number, y1: number) => writeShapeFile({ shape: { kind: "area", polys: [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]] }, space: "world", props: {} });
const note = (props: Record<string, unknown>) => "---\n" + Object.entries(props).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n") + "\n---\n";
const world = (extra: Record<string, string> = {}, cal = CAL, space = "bounds: [[0, 0], [300, 200]]") => ({
  "_worldbuilder/config.yaml": `default-space: world\ndefault-calendar: plain\nspaces:\n  world: { units: km, ${space} }\n`,
  "_worldbuilder/calendars/plain.yaml": cal,
  ...Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v])),
  "north.geojson": sq(0, 0, 100, 100), "North.md": note({ type: "region", shape: "[[north.geojson]]" }),
  "south.geojson": sq(200, 0, 300, 100), "South.md": note({ type: "region", shape: "[[south.geojson]]" }),
  "Goose.md": note({ type: "species", "found-in": ["season = summer and within [[North]]", "[rare] season in (Winter, autumn) and within [[South]]"] }),
  "Fox.md": note({ type: "species", "found-in": "range [[Goose]] and not season = autumn" }),
  "Fern.md": note({ type: "species", "found-in": "within [[North]]", seasons: ["Spring", "Summer"] }),
  "Mole.md": note({ type: "species", "found-in": "within [[North]]", "not-found-in": "season = winter" }),
  ...extra,
});
const load = async (files = world()) => { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; };
const has = (mp: MultiPoly, p: Pt) => inShape(p, { kind: "area", polys: mp });
const N: Pt = [50, 50], S: Pt = [250, 50];

test("a migrating animal's range follows the season, and back", async () => {
  const v = await load();
  const c = v.calendars.default;
  const summer = on(c, 3, "Sun", 9), winter = on(c, 3, "Ice", 9), autumn = on(c, 3, "Gold", 9);
  const where = (n: string, t: number | null, opts = {}) => { const r = rangeOf(v, n, "world", t, opts); assert.deepEqual(r.errors, []); assert.equal(r.sampled, false); return `${has(r.polys, N) ? "N" : ""}${has(r.polys, S) ? "S" : ""}`; };
  for (const [n, t, want] of [["Goose.md", summer, "N"], ["Goose.md", winter, "S"], ["Goose.md", summer + 1, "N"], ["Goose.md", null, "NS"], ["Goose.md", autumn, "S"],
    ["Fox.md", summer, "N"], ["Fox.md", autumn, ""], ["Fox.md", winter, "S"], ["Fox.md", null, "NS"],
    ["Fern.md", summer, "N"], ["Fern.md", winter, ""], ["Fern.md", null, "N"], ["Mole.md", winter, ""], ["Mole.md", summer, "N"], ["Mole.md", null, "N"]] as const) {
    assert.equal(where(n, t), want, `${n} at ${t}`);
    // the point test says the same
    for (const [p, l] of [[N, "N"], [S, "S"]] as const) assert.equal(!!matchNote(v, n, v.locality("world", p, t)), want.includes(l), `${n} at ${t}, ${l}`);
  }
  assert.equal(where("Goose.md", winter, { yearRound: true }), "NS", "fast playback shows the whole year");
  assert.equal(rangeOf(v, "Goose.md", "world", summer), rangeOf(v, "Goose.md", "world", summer + 5), "worked out once per season");
  assert.equal(matchNote(v, "Goose.md", v.locality("world", S, null))?.abundance, "rare");
  assert.equal(v.locality("world", N, summer).season?.name, "Summer");
  assert.equal(v.locality("world", N, null).season, undefined);
  assert.ok(localityQueryParts(v, v.locality("world", N, summer)).some((p) => p.text === "season = Summer" && !p.on));
});

test("season and month terms", async () => {
  const v = await load();
  const c = v.calendars.default;
  const holds = (src: string, t: number | null) => {
    const q = compileWhere(src, v);
    assert.ok(q.ok, `${src}: ${!q.ok && q.error}`);
    const point = testWhere(q, v.locality("world", N, t));
    assert.equal(has(whereRegion(q, v, "world", t).polys, N), point, src);
    return point;
  };
  const sun = on(c, 3, "Sun", 9);
  assert.ok(holds("month = Sun", sun) && holds("month = 4", sun) && holds("month in (Sun, Gold)", sun) && holds("season is summer", sun));
  assert.ok(!holds("month != Sun", sun) && !holds("not season = summer", sun) && holds("season != winter", sun));
  // Timeless: at some time of year
  assert.ok(holds("season = summer", null) && holds("not season = summer", null) && holds("month = Fest", null) && holds("season = winter and month = Ice", null));
  assert.ok(!holds("season = summer and season = winter", null) && !holds("season = winter and month = Sun", null));
  const bad = (src: string, re: RegExp) => { const q = compileWhere(src, v); assert.ok(!q.ok); assert.match(q.error, re); };
  bad("season", /season takes =, != or in, like season = Winter/);
  bad("month > 3", /month takes/);
  const w = compileWhere("season = sumer", v);
  assert.ok(w.ok); assert.deepEqual(w.warnings, ["\"sumer\" isn't a season of Plain; did you mean Summer?"]);
  const f = compileQuery("here(season = winter)", v.queryContext(sun));
  assert.ok(f.ok && !f.test(v.get("North.md")!));
});

test("south of the equator the seasons are opposite", async () => {
  const v = await load(world({ "Heron.md": note({ type: "species", "found-in": "season = summer" }) }, CAL + "southern-seasons: opposite\n", "bounds: [[0, 0], [300, 200]], equator: 120"));
  const c = v.calendars.default;
  const winter = on(c, 1, "Ice", 1), summer = on(c, 1, "Sun", 20), far: Pt = [50, 180];
  assert.equal(v.locality("world", far, winter).season?.name, "Summer");
  assert.equal(v.locality("world", N, winter).season?.name, "Winter");
  for (const t of [winter, summer, null]) {
    const r = rangeOf(v, "Heron.md", "world", t);
    assert.equal(r.sampled, false);
    for (const p of [N, far]) assert.equal(has(r.polys, p), !!matchNote(v, "Heron.md", v.locality("world", p, t)), `${t} ${p}`);
  }
  assert.ok(has(rangeOf(v, "Heron.md", "world", winter).polys, far) && !has(rangeOf(v, "Heron.md", "world", winter).polys, N));
});

test("unknown season names are pointed out, and a list of seasons is a field", async () => {
  const v = await load(world({ "Odd.md": note({ type: "species", "found-in": "season = monsoon and within [[North]]", seasons: ["Wintre"] }) }));
  const hints = v.hints(v.get("Odd.md")!).map((h) => `${h.key}: ${h.message}`);
  assert.equal(hints.filter((h) => /monsoon/.test(h)).length, 1);
  assert.ok(hints.some((h) => /^seasons: .*"Wintre" isn't a season of Plain; did you mean Winter\?/.test(h)));
  assert.equal(v.historyChecks().filter((i) => i.kind === "season").length, 2);
  assert.deepEqual(v.hints(v.get("Fern.md")!), []);
  const s = parseSchema("species", STARTER_SCHEMAS.species);
  assert.match(writeSchemaText(null, { ...s, marker: {}, label: {} } as never), /seasons: \{ type: enum, multiple: true, values-from: seasons \}/);
});

test("the goose of Erathis moves between the fens and the isles", async () => {
  const v = new Vault(new NodeFileService(fileURLToPath(new URL("../../../examples/Erathis", import.meta.url))));
  await v.load();
  assert.deepEqual(v.timeErrors(), []);
  const day = (s: string) => { const r = v.calendars.parse(s); assert.ok(!("error" in r)); return (r as { from: number }).from; };
  const area = (s: string | null) => { const r = rangeOf(v, "Life/Duskmere goose.md", "world", s === null ? null : day(s)); assert.deepEqual(r.errors, []); return Math.round(r.area); };
  const summer = area("1040-06-10"), winter = area("1040-12-10"), all = area(null);
  assert.ok(summer > 0 && winter > 0 && summer !== winter);
  assert.equal(area("1041-06-10"), summer);
  assert.ok(Math.abs(all - summer - winter) <= 1);
});
