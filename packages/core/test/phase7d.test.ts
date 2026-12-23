import { test } from "node:test";
import assert from "node:assert/strict";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { lineLength, shapeArea, writeShapeFile, type Pt } from "../src/geometry.ts";
import { STARTER_ENVIRONMENT } from "../src/environment.ts";
import { seeded } from "../src/language/generate.ts";
import { formatDays, hurriedLegs, suggestRoute, travelMode, tripAlong, tripText } from "../src/geography/travel.ts";
import { encounterIssues, encounterPool, encounterRows, logEncounter, rollDice, rollEncounter, tablesHere } from "../src/geography/encounters.ts";
import { cellAt, cellCenter, cellInfo, cellNote, cellOf, gridOf, hexKey, hexKeyCsv, hexKeyMarkdown } from "../src/geography/hex.ts";
import { describePlace, placeVars } from "../src/geography/describe.ts";
import { environmentChecks } from "../src/geography/checks.ts";
import { compileWhere, testWhere, whereRegion } from "../src/where.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";

const sq = (x0: number, y0: number, x1: number, y1: number) => writeShapeFile({ shape: { kind: "area", polys: [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]] }, space: "world", props: {} });
const line = (pts: Pt[]) => writeShapeFile({ shape: { kind: "line", lines: [pts] }, space: "world", props: {} });
const note = (props: Record<string, unknown>, body = "") => "---\n" + Object.entries(props).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n") + "\n---\n" + body;

// a mainland (0–400) with plains, hills in the middle with a road over them, a swamp in the south; an island with a jungle in the east
const FILES: Record<string, string> = {
  ...Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v])),
  "_worldbuilder/config.yaml": "default-space: world\nsecret-folders: [GM]\ndefault-calendar: plain\nspaces:\n  world: { units: km, surface: water, bounds: [[0, 0], [800, 400]], equator: 500, pole-distance: 1000 }\n",
  "_worldbuilder/calendars/plain.yaml": "name: Plain\nmonths:\n  - { name: One, days: 100 }\n  - { name: Two, days: 100 }\nseasons:\n  - { name: Summer, from: One }\n  - { name: Winter, from: Two }\n",
  "_worldbuilder/environment.yaml": STARTER_ENVIRONMENT,
  "Maps/World.md": note({ type: "map", "map-kind": "world", space: "world", bounds: [[0, 0], [800, 400]], grid: "hex-flat", "grid-size": 40 }),
  "Geo/land.geojson": sq(0, 0, 400, 400), "Geo/Mainland.md": note({ type: "landmass", shape: "[[land.geojson]]" }),
  "Geo/isle.geojson": sq(600, 100, 760, 300), "Geo/Isle.md": note({ type: "island", shape: "[[isle.geojson]]" }),
  "Geo/plain.geojson": sq(0, 0, 400, 400), "Geo/Plain.md": note({ type: "zone", shape: "[[plain.geojson]]", "env-terrain": "plains" }),
  "Geo/hills.geojson": sq(150, 0, 250, 300), "Geo/Hills.md": note({ type: "zone", shape: "[[hills.geojson]]", "env-terrain": "hills" }),
  "Geo/swamp.geojson": sq(150, 300, 250, 400), "Geo/Swamp.md": note({ type: "zone", shape: "[[swamp.geojson]]", "env-terrain": "swamp" }),
  "Geo/jungle.geojson": sq(600, 100, 760, 300), "Geo/Jungle.md": note({ type: "biome", shape: "[[jungle.geojson]]", biome: "tropical-jungle", climate: "tropical" }),
  "Geo/road.geojson": line([[20, 100], [200, 60], [380, 100]]), "Geo/Old Road.md": note({ type: "route", shape: "[[road.geojson]]" }),
  "Places/Ash.md": note({ type: "city", coords: [20, 100] }), "Places/Brook.md": note({ type: "city", coords: [380, 100] }),
  "Places/Cove.md": note({ type: "city", coords: [605, 200] }), "GM/Lair.md": note({ type: "landmark", coords: [690, 200] }),
  "Life/Wyrm.md": note({ type: "monster", "found-in": "[rare] coast and biome is jungle" }),
  "Life/Moth.md": note({ type: "animal", "found-in": "biome is jungle" }),
  "Life/Orchid.md": note({ type: "plant", "found-in": "biome is jungle" }),
  "GM/Ghost.md": note({ type: "monster", "found-in": "biome is jungle" }),
  "Enc/Jungle coast.md": note({ type: "encounter-table", applies: "biome is jungle", die: "d20" }, [
    "", "| Weight | Encounter | Where | When |", "|---|---|---|---|",
    "| 3 | 2d6 [[Moth]]s around a lantern | | night |", "| 2 | A heron | coast | day |", "| 2 | Smugglers | coast | night, summer |", "| 5 | Frozen pilgrims | | winter |", "| 1 | A lost child | not coast | |", ""].join("\n")),
  "Sessions/One.md": note({ type: "session" }, "# One\n\nThey landed.\n"),
};
async function load(extra: Record<string, string> = {}) { const v = new Vault(new MemoryFileService({ ...FILES, ...extra })); await v.load(); return v; }
const day = (v: Vault, d: string) => (v.calendars.parse(d) as { from: number }).from;

test("a trip through terrain, with what each part takes", async () => {
  const v = await load(), walk = travelMode(v, "walk")!;
  const t = tripAlong(v, "world", null, [[10, 200], [390, 200]], walk);
  assert.equal(Math.round(t.km), 380);
  // 280 km of plains and 100 km of hills at 1.5
  assert.ok(Math.abs(t.days - (280 / 30 + 150 / 30)) < 0.1, String(t.days));
  assert.deepEqual(t.legs.map((l) => l.what), ["plains", "hills"]);
  assert.equal(tripText(t), "14 days: 9.3 in plains, 5 in hills");
  const wet = tripAlong(v, "world", null, [[10, 350], [390, 350]], travelMode(v, "cart")!);
  assert.deepEqual(wet.blocked.map((b) => [b.what, Math.round(b.km)]), [["swamp", 100]]);
  assert.match(tripText(wet), /no way through 100 km of swamp/);
  assert.match(tripText(tripAlong(v, "world", null, [[300, 200], [500, 200]], walk)), /no way through 100 km of water/);
  const ship = tripAlong(v, "world", null, [[420, 200], [540, 200]], travelMode(v, "ship")!);
  assert.equal(tripText(ship), "1 day by water");
  assert.deepEqual([formatDays(0.01), formatDays(0.25), formatDays(1.1), formatDays(3.6), formatDays(31.4)], ["under an hour", "6 hours", "1 day", "3.5 days", "31 days"]);
});

test("done when: the quickest way over land takes the road; around what can't be crossed; none over the sea", async () => {
  const v = await load(), walk = travelMode(v, "walk")!, a: Pt = [20, 160], b: Pt = [380, 160];
  const r = suggestRoute(v, "world", null, a, b, walk);
  assert.ok("line" in r);
  const straight = tripAlong(v, "world", null, [a, b], walk);
  assert.ok(r.trip.days < straight.days && lineLength(r.line) > 360, `${r.trip.days} against ${straight.days}`);
  assert.ok(r.trip.legs.find((x) => x.what === "road")!.km > 200, "most of the hills by road");
  assert.deepEqual([r.line[0], r.line.at(-1)], [a, b]);
  const c = suggestRoute(v, "world", null, [100, 360], [300, 360], travelMode(v, "cart")!);
  assert.ok("line" in c && c.trip.blocked.length === 0, "around the swamp");
  assert.match((suggestRoute(v, "world", null, [20, 100], [650, 200], walk) as any).error, /no way there by walk over land/);
  const s = suggestRoute(v, "world", null, [396, 100], [605, 200], travelMode(v, "ship")!);
  assert.ok("line" in s, "from one harbour to another");
});

test("a journey faster than the land allows", async () => {
  const j = (to: string, by?: string) => note({ type: "journey", "fc-date": "0100-01-01", "fc-end": to, stops: ["[[Ash]] @ 0100-01-01", `[[Brook]] @ ${to}`], ...(by && { by }) });
  const v = await load({ "H/Dash.md": j("0100-01-03"), "H/Stroll.md": j("0100-01-20"), "H/March.md": j("0100-01-08", "walk") });
  assert.equal(hurriedLegs(v, v.get("H/Dash.md")!).length, 1);
  assert.deepEqual(hurriedLegs(v, v.get("H/Stroll.md")!), []);
  assert.equal(hurriedLegs(v, v.get("H/March.md")!)[0].mode, "walk");
  const c = environmentChecks(v, "world", null).filter((i) => i.kind === "hurried");
  assert.deepEqual(c.map((i) => i.note.title).sort(), ["Dash", "March"]);
  assert.match(c[0].text, /goes from Ash to Brook in 3 days; it takes .* at best/);
});

test("done when: an encounter on a jungle coast on a summer night follows the where and when columns", async () => {
  const v = await load(), n = v.get("Enc/Jungle coast.md")!;
  assert.deepEqual(encounterIssues(v, n), []);
  assert.equal(encounterRows(n).length, 5);
  const l = v.locality("world", [603, 200], day(v, "0100-01-10"));
  assert.ok(l.coast && l.season?.name === "Summer");
  assert.deepEqual(tablesHere(v, l).map((x) => x.title), ["Jungle coast"]);
  const names = (o: Parameters<typeof encounterPool>[2], at = l) => encounterPool(v, at, o).options.map((x) => x.text);
  assert.deepEqual(names({ night: true }), ["2d6 [[Moth]]s around a lantern", "Smugglers"]);
  assert.deepEqual(names({ night: false }), ["A heron"]);
  assert.deepEqual(names({ night: true }, v.locality("world", [603, 200], day(v, "0100-02-10"))), ["2d6 [[Moth]]s around a lantern", "Frozen pilgrims"]);
  assert.deepEqual(names({ night: false }, v.locality("world", [680, 200], day(v, "0100-01-10"))), ["A lost child"]);
  assert.deepEqual(names({ night: true, wildlife: true }).slice(2).sort(), ["[[Ghost]]", "[[Wyrm]]"], "creatures, no plants, and no moth twice");
  assert.deepEqual(names({ night: true }, v.locality("world", [50, 200], null)), [], "nothing lives there");
  // rolls: by weight, on the table's die
  const pool = encounterPool(v, l, { night: true }), rng = seeded(7), got = new Map<string, number>();
  for (let i = 0; i < 2000; i++) { const r = rollEncounter(pool, rng)!; assert.ok(r.roll >= 1 && r.roll <= 20); got.set(r.option.text, (got.get(r.option.text) ?? 0) + 1); }
  assert.ok(Math.abs(got.get("Smugglers")! / 2000 - 0.4) < 0.04);
  assert.match(rollDice("2d6 [[Moth]]s, 1d4+2 days; [[d20 Inn]]", seeded(1)), /^2d6 \(\d+\) \[\[Moth\]\]s, 1d4\+2 \(\d+\) days; \[\[d20 Inn\]\]$/);
  assert.equal(rollEncounter({ options: [], tables: [], die: 6 }, rng), undefined);
});

test("encounter tables: what is wrong, the session note, and never for players", async () => {
  const v = await load({ "Enc/Bad.md": note({ type: "encounter-table", die: "coin", applies: "biome is jungel" }, "\n| Encounter | Weight | When | Where |\n|---|---|---|---|\n| Bats | many | dusk | terrain is hils |\n") });
  assert.equal(encounterIssues(v, v.get("Enc/Bad.md")!).length, 4);
  for (const text of ["Smugglers", "Moths"]) assert.ok((await v.apply("log", logEncounter(v, "Sessions/One.md", text))).ok);
  assert.match(v.get("Sessions/One.md")!.text, /They landed\.\n\n## Encounters\n\n- Smugglers\n- Moths\n$/);
  const f = playerFiles(v, {} as any).files;
  assert.ok(![...f.keys()].some((p) => p.startsWith("Enc/")));
});

test("hexes: names, what is in them, queries, a key, and a note", async () => {
  const v = await load(), g = gridOf(v, "world")!;
  for (const kind of ["square", "hex-flat", "hex-pointy"] as const) for (const [c, r] of [[0, 0], [3, 4], [7, 2]]) { const at = cellAt({ kind, size: 40 }, cellCenter({ kind, size: 40 }, c, r)); assert.deepEqual([at.col, at.row], [c, r], kind); }
  const c = cellAt(g, [200, 200]);
  assert.equal(cellOf(g, c.label)!.col, c.col);
  const i = cellInfo(v, "world", g, c, null);
  assert.equal(i.attrs.get("terrain")!.value, "hills");
  assert.equal(i.water, 0);
  const q = compileWhere(`cell in (${c.label}, 0000)`, v);
  assert.ok(q.ok, (q as any).error);
  assert.equal(testWhere(q, v.locality("world", [200, 200], null)), true);
  assert.equal(testWhere(q, v.locality("world", [300, 200], null)), false);
  assert.ok(Math.abs(shapeArea({ kind: "area", polys: whereRegion(compileWhere(`cell = ${c.label}`, v), v, "world", null).polys }) - (Math.sqrt(3) / 2) * 1600) < 2);
  const k = hexKey(v, "world", g, [[0, 0], [800, 400]], null, { life: true }), md = hexKeyMarkdown(k);
  assert.ok(k.rows.length > 90 && k.rows.length < 200, "most of the sea is left out");
  assert.ok(md.includes("Cove") && md.includes("Lair") && md.includes("Ghost"));
  assert.equal(hexKeyCsv(k).split("\n")[0], "Hex,Surface,Terrain,Biome,Climate,Elevation,Region,Here,Found here");
  const pv = await playerVault(v, {} as any), pk = hexKeyMarkdown(hexKey(pv, "world", gridOf(pv, "world")!, [[0, 0], [800, 400]], null, { life: true }));
  assert.ok(pk.includes("Cove") && !pk.includes("Lair") && !pk.includes("Ghost"));
  const made = cellNote(v, "world", i);
  assert.ok("ms" in made && (await v.apply("hex", made.ms)).ok);
  assert.equal(v.get(made.path)!.data.cell, c.label);
  assert.match(v.get(made.path)!.text, /The terrain is hills\./);
  assert.equal(cellInfo(v, "world", g, c, null).own, made.path);
});

test("describing a place: what is unknown is left out, and what is secret", async () => {
  const v = await load(), l = v.locality("world", [680, 200], day(v, "0100-01-10"));
  const s = describePlace(v, l);
  assert.match(s, /covered in tropical jungle/);
  assert.match(s, /on \[\[Isle\]\]/);
  assert.match(s, /75 km east of \[\[Cove\]\]/, "not the lair the players don't know, though it is nearer");
  assert.match(s, /Found here: \[\[Moth\]\] and \[\[Orchid\]\]\./);
  assert.ok(!/\{\{|Ghost|Lair|above the sea/.test(s), s);
  assert.ok(describePlace(v, l, { gm: true }).includes("[[Lair]]"));
  assert.equal(describePlace(v, l, { template: "{{biome}} in {{season}}. {{elevation}} up.\n\nBy {{nearest}}" }), "tropical jungle in Summer.\n\nBy [[Cove]]");
  assert.equal(placeVars(v, l).climate, "tropical");
});

test("checks: a town in the sea, a note against the map, ranges nowhere and everywhere", async () => {
  const v = await load({
    "Places/Wet.md": note({ type: "city", coords: [500, 200] }), "Geo/sea.geojson": sq(400, 0, 800, 400), "Geo/Sea.md": note({ type: "water-body", shape: "[[sea.geojson]]", "water-kind": "sea" }),
    "Places/Peak.md": note({ type: "landmark", coords: [50, 200], terrain: "high-mountains" }),
    "Life/None.md": note({ type: "animal", "found-in": "biome = reef" }), "Life/All.md": note({ type: "animal", "found-in": "land or water" }),
  });
  const by = (k: string) => environmentChecks(v, "world", null).filter((i) => i.kind === k).map((i) => i.note.title);
  assert.deepEqual([by("in-water"), by("differs"), by("nowhere"), by("everywhere")], [["Wet"], ["Peak"], ["None"], ["All"]]);
});
