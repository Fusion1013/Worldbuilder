import { test } from "node:test";
import assert from "node:assert/strict";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import {
  addUnit, autoArrows, compileScenario, copyPreviousPhase, followPath, holdUntil, makeClock, moveUnits, newScenario, parseScenario,
  phasesFromHeadings, retime, retreat, setAreaKey, setKey, sideTotals, stateAt, strengthSeries, timeLabel, trail, unitAt, writeScenario,
  type Compiled, type Scenario,
} from "../src/scenario.ts";

// a calendar where days are plain numbers: "1040-03-12" -> 1040*1000 + 3*31 + 12 (enough for scenario times)
const dayOf = (d: string) => { const m = /^(-?\d+)(?:-(\d+))?(?:-(\d+))?$/.exec(d); return m ? Number(m[1]) * 1000 + Number(m[2] ?? 1) * 31 + Number(m[3] ?? 1) : undefined; };

const GREYFORD = {
  format: "worldbuilder-scenario/1",
  note: "[[Battle of Greyford]]",
  space: "greyford-field",
  start: "1040-03-12T05:30",
  end: "1040-03-12T14:00",
  sides: { aldor: { faction: "[[Kingdom of Aldor]]", color: "#2e6fd1" }, belmark: { faction: "[[Belmark Compact]]", color: "#c0392b" } },
  phases: [
    { id: "p1", name: "Crossing at dawn", start: "05:30", end: "08:00", narrative: "[[Battle of Greyford#Crossing at dawn]]" },
    { id: "p2", name: "The flank charge", start: "08:00", end: "11:00" },
    { id: "p3", name: "Rout", start: "11:00", end: "14:00" },
  ],
  pois: [{ id: "ford", name: "Greyford", pos: [410, 520] }],
  units: [
    { id: "u1", name: "Varn Pikes", note: "[[Varn Pikes]]", side: "aldor", kind: "infantry", strength: 1200, track: [
      { t: "05:30", pos: [380, 640], facing: 0 },
      { t: "07:00", pos: [415, 500], facing: 10, path: [[400, 580], [410, 540]] },
      { t: "09:30", pos: [450, 430], facing: 20, strength: 1050, status: "engaged" },
      { t: "12:00", pos: [520, 330], strength: 980 },
    ] },
    { id: "u7", name: "Belmark Lancers", side: "belmark", kind: "cavalry", strength: 600, "secret-until": "08:10", track: [
      { t: "05:30", pos: [760, 180], status: "hidden" },
      { t: "08:10", pos: [700, 260], status: "charging" },
      { t: "09:00", pos: [480, 420], status: "engaged", strength: 410 },
      { t: "11:20", pos: [800, 120], status: "routed", strength: 190 },
    ] },
    { id: "bad", name: "Lost", side: "nobody", track: [] },
  ],
  areas: [{ id: "fog", kind: "weather", label: "River fog", keys: [{ t: "05:30", shape: "fog-dawn" }, { t: "08:00", shape: "fog-thin", opacity: 0.3 }, { t: "08:30", opacity: 0 }] }],
  annotations: [{ kind: "arrow", side: "belmark", from: "08:10", to: "09:00", path: [[700, 260], [600, 350], [480, 420]], label: "Flank charge" }],
  moments: [{ t: "10:45", text: "Lord Cerrin falls", note: "[[Lord Cerrin]]", pos: [470, 400] }],
  camera: [{ t: "05:30", center: [420, 560], zoom: 3 }, { t: "08:10", center: [600, 330], zoom: 2 }],
  shapes: {
    "fog-dawn": [[[300, 480], [520, 480], [520, 560], [300, 560]]],
    "fog-thin": [[[340, 500], [480, 500], [480, 540], [340, 540]]],
  },
};

function compiled(s: unknown = GREYFORD): Compiled {
  const p = parseScenario(JSON.stringify(s));
  assert.deepEqual(p.errors, []);
  const c = compileScenario(p.scenario!, dayOf);
  assert.ok(typeof c !== "string", String(c));
  return c as Compiled;
}
const near = (a: number[], b: number[], eps = 0.01) => assert.ok(Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps, `${a} ≈ ${b}`);

test("scenario files: the design's example reads, validates, and round-trips stably", () => {
  const p = parseScenario(JSON.stringify(GREYFORD));
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.warnings, ['Lost: no side "nobody"', "Lost has no keyframes"]);
  const text = writeScenario(p.scenario!);
  assert.equal(writeScenario(parseScenario(text).scenario!), text, "stable");
  assert.ok(text.split("\n").some((l) => l.trim().startsWith('{"t":"07:00"')), "one keyframe per line");
  assert.deepEqual(JSON.parse(text).units[0].track[1].path, [[400, 580], [410, 540]]);
  assert.match(parseScenario("{ nope").errors[0], /not valid JSON/);
  assert.deepEqual(parseScenario('{"format":"other"}').errors, ['format should be "worldbuilder-scenario/1"', "start is missing (a date like 1040-03-12T05:30)"]);
});

test("times: clock times, later days, full dates, rounds and turns", () => {
  const c = makeClock({ start: "1040-03-12T05:30" }, dayOf) as any;
  assert.equal(c.parse("05:30"), 0);
  assert.equal(c.parse("07:00"), 90);
  assert.equal(c.parse("D2 06:30"), 1440 + 60);
  assert.equal(c.parse("1040-03-13T05:30"), 1440);
  assert.equal(c.parse("25:00"), undefined);
  assert.equal(c.format(90), "07:00");
  assert.equal(c.format(1500), "D2 06:30");
  assert.equal(c.world(1440) - c.world(0), 1, "a day of scenario time is a world day");
  const sk = makeClock({ start: "1040-03-12T10:20", scale: "skirmish", "round-length": 6, initiative: ["a", "b", "c"] }, dayOf) as any;
  assert.equal(sk.parse("R1"), 0);
  assert.equal(sk.parse("R2"), 0.1, "a 6-second round is a tenth of a minute");
  assert.ok(Math.abs(sk.parse("R3:2") - (2 + 1 / 3) * 0.1) < 1e-9, "turn 2 of 3 in round 3");
  assert.equal(sk.format(sk.parse("R3:2")), "R3:2");
  assert.equal(timeLabel(sk, sk.parse("R3:2")), "Round 3, turn 2");
});

test("playback: interpolation along paths, facing, strength, status, holds, secrets", () => {
  const c = compiled();
  const T = (t: string) => c.clock.parse(t)!;
  assert.equal(c.end, T("14:00"));
  const pikes = c.units[0], lancers = c.units[1];
  // half way to 07:00 along the path [380,640] → [400,580] → [410,540] → [415,500]
  const half = unitAt(pikes, T("06:15"))!;
  const len = Math.hypot(20, 60) + Math.hypot(10, 40) + Math.hypot(5, 40);
  assert.ok(half.moving);
  assert.ok(Math.abs(Math.hypot(half.pos[0] - 380, half.pos[1] - 640) - Math.hypot(20, 60)) < len / 2, "follows the path, not a straight line");
  near(unitAt(pikes, T("07:00"))!.pos, [415, 500]);
  assert.equal(unitAt(pikes, T("06:15"))!.facing, 5, "facing turns smoothly");
  assert.equal(Math.round(unitAt(pikes, T("08:15"))!.strength!), 1125, "strength interpolates");
  assert.equal(unitAt(pikes, T("08:15"))!.status, "holding", "status changes at the keyframe");
  assert.equal(unitAt(pikes, T("09:30"))!.status, "engaged");
  near(unitAt(pikes, T("13:30"))!.pos, [520, 330]);   // after the last keyframe: holds
  assert.equal(unitAt(c.units[2], 0), null, "no keyframes: not on the field");
  // secrets: hidden until 08:10 for players, shown (marked) for the GM
  assert.equal(stateAt(c, T("07:00"), { player: true }).units.length, 1);
  assert.equal(stateAt(c, T("07:00")).units.find((u) => u.id === "u7")!.secretNow, true);
  assert.equal(stateAt(c, T("08:30"), { player: true }).units.length, 2, "the ambush appears when it happens");
  void lancers;
  // phases, moments, annotations, areas, camera
  assert.equal(stateAt(c, T("09:00")).phase!.name, "The flank charge");
  assert.equal(stateAt(c, T("14:00")).phase!.name, "Rout", "the last phase stays at the end");
  assert.deepEqual(stateAt(c, T("10:44")).moments, []);
  assert.equal(stateAt(c, T("10:50")).moments[0].m.text, "Lord Cerrin falls");
  assert.equal(stateAt(c, T("08:30")).annotations.length, 1);
  assert.equal(stateAt(c, T("09:30")).annotations.length, 0);
  const fog = stateAt(c, T("07:00")).areas[0];
  assert.ok(fog && fog.opacity > 0.3 && fog.opacity < 1, "fog thins");
  assert.equal(stateAt(c, T("08:40")).areas.length, 0, "and is gone");
  assert.deepEqual(stateAt(c, 0).camera, { center: [420, 560], zoom: 3 });
  assert.ok(stateAt(c, T("07:00")).camera!.zoom < 3);
  // pure: going back gives the same frame
  assert.deepEqual(stateAt(c, T("09:10")), stateAt(c, T("09:10")));
});

test("derived: trails, auto arrows per phase, strength per side", () => {
  const c = compiled();
  const T = (t: string) => c.clock.parse(t)!;
  const tr = trail(c.units[0], T("07:00"), 90);
  near(tr[0], [380, 640]);
  near(tr[tr.length - 1], [415, 500]);
  const arrows = autoArrows(c, T("08:00"), T("11:00"));
  assert.deepEqual(arrows.map((a) => a.unit.u.name).sort(), ["Belmark Lancers", "Varn Pikes"]);
  const totals = sideTotals(c, T("12:00"));
  assert.deepEqual(totals.find((t) => t.side === "aldor"), { side: "aldor", now: 980, start: 1200 });
  const series = strengthSeries(c, 10);
  assert.equal(series.find((s) => s.side === "belmark")!.points[10][1], 190);
});

test("editing: record keyframes, retime, paths, groups, helpers, phases from headings", () => {
  let c = compiled();
  const T = (t: string) => c.clock.parse(t)!;
  const again = (s: Scenario) => { c = compileScenario(parseScenario(writeScenario(s)).scenario!, dayOf) as Compiled; return s; };
  // record: moving a unit at 10:00 creates a keyframe there; doing it again updates it
  let s = again(setKey(c.s, c.clock, "u1", T("10:00"), { pos: [470, 400] }));
  assert.deepEqual(s.units[0].track.map((k) => k.t), ["05:30", "07:00", "09:30", "10:00", "12:00"]);
  s = again(setKey(s, c.clock, "u1", T("10:00"), { facing: 45 }));
  assert.deepEqual(s.units[0].track[3], { t: "10:00", pos: [470, 400], facing: 45 });
  // retime two keyframes together
  s = again(retime(s, c.clock, [{ unit: "u1", index: 1 }, { unit: "u7", index: 1 }], 15));
  assert.equal(s.units[0].track[1].t, "07:15");
  assert.equal(s.units[1].track[1].t, "08:25");
  // a new unit and a path at its kind's speed (cavalry: 250 m/min)
  const added = addUnit(s, c.clock, T("06:00"), { name: "Reserve Horse", side: "aldor", kind: "cavalry" }, [100, 100]);
  s = again(added.s);
  assert.equal(added.id, "u2");
  assert.deepEqual(s.units.at(-1)!.formation, { width: 140, depth: 40, shape: "line" });
  s = again(followPath(s, c, "u2", [[100, 100], [100, 600], [600, 600]], T("06:00"), {}) as Scenario);
  const track = s.units.at(-1)!.track;
  assert.deepEqual(track.map((k) => k.t), ["06:00", "06:04"], "1000 m at 250 m/min: 4 minutes");
  assert.deepEqual(track[1].path, [[100, 600]]);
  assert.equal(track[1].facing, 90, "facing snaps to the direction of travel (east)");
  // a group moves together
  s = again(moveUnits(s, c, ["u1", "u2"], T("10:30"), 10, -10));
  near(unitAt(c.units.find((u) => u.u.id === "u2")!, T("10:30"))!.pos, [610, 590]);
  // helpers
  s = again(holdUntil(s, c, "u2", T("10:30"), T("11:30")));
  near(unitAt(c.units.find((u) => u.u.id === "u2")!, T("11:30"))!.pos, [610, 590]);
  const r = retreat(s, c, "u7", T("09:00"), T("10:00"));
  assert.ok(typeof r !== "string");
  s = again(r as Scenario);
  near(unitAt(c.units.find((u) => u.u.id === "u7")!, T("10:00"))!.pos, [760, 180], 1);
  assert.equal(unitAt(c.units.find((u) => u.u.id === "u7")!, T("10:00"))!.status, "routed");
  const cp = copyPreviousPhase(s, c, T("11:00"));
  assert.ok(typeof cp !== "string");
  // area keys and phases from headings
  s = again(setAreaKey(s, c.clock, "fog", T("09:00"), { opacity: 0.5 }));
  assert.equal(s.areas[0].keys.at(-1)!.t, "09:00");
  s = phasesFromHeadings(s, c.clock, "[[Battle of Greyford]]", ["Crossing at dawn", "The flank charge", "Rout"], c.end);
  assert.deepEqual(s.phases.map((p) => [p.start, p.end]), [["05:30", "08:20"], ["08:20", "11:10"], ["11:10", "14:00"]]);
  assert.equal(s.phases[2].narrative, "[[Battle of Greyford#Rout]]");
});

test("skirmish: tokens, rounds, initiative, record a turn", () => {
  const s0 = newScenario({ note: "[[Fight at the Mill]]", space: "mill", scale: "skirmish", start: "1040-03-12T10:20" });
  let s: Scenario = s0;
  const clock = () => (compileScenario(s, dayOf) as Compiled).clock;
  for (const [name, pos] of [["Isra", [10, 10]], ["Ogre", [40, 10]], ["Hesk", [15, 20]]] as const)
    s = addUnit(s, clock(), 0, { name, token: true, hp: 30, "max-hp": 30, side: name === "Ogre" ? "foe" : "party" }, [pos[0], pos[1]]).s;
  assert.deepEqual(s.initiative, ["u1", "u2", "u3"]);
  let c = compileScenario(s, dayOf) as Compiled;
  assert.equal(c.clock.turns, 3);
  const t = (r: string) => c.clock.parse(r)!;
  s = setKey(s, c.clock, "u2", t("R1:2"), { pos: [20, 10] });
  s = setKey(s, c.clock, "u1", t("R2:1"), { hp: 18, conditions: ["prone"] });
  c = compileScenario(parseScenario(writeScenario(s)).scenario!, dayOf) as Compiled;
  assert.deepEqual(c.s.units[1].track.map((k) => k.t), ["R1", "R1:2"]);
  assert.deepEqual(unitAt(c.units[0], t("R2:1"))!.conditions, ["prone"]);
  assert.equal(unitAt(c.units[0], t("R2:1"))!.hp, 18);
  assert.equal(unitAt(c.units[0], t("R1:3"))!.hp! > 18, true, "hp interpolates between turns");
});

// ---------- vault: scenarios on notes and history checks ----------

test("vault: scenarios load, compile in the world's calendar, and history checks find problems", async () => {
  const sc = { ...GREYFORD, note: "[[Battle of Greyford]]", start: "1040-03-12T05:30" };
  const fs = new MemoryFileService({
    "_worldbuilder/config.yaml": "default-space: world\npresent: \"1041\"\nspaces:\n  world: { units: km }\n  greyford-field: { units: m, parent: world, anchor: \"[[Battle of Greyford]]\", extent: [[1300, 900], [1306, 904]], bounds: [[0, 0], [6000, 4000]] }\n",
    ...Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v])),
    "History/Battle of Greyford.md": "---\ntype: battle\nfc-date: \"1040-03-12\"\nspace: world\ncoords: [1303, 902]\npart-of: \"[[The Salt War]]\"\nscenario: \"[[greyford.scenario.json]]\"\nparticipants: [\"[[Lord Cerrin]]\", \"[[Varn Pikes]]\"]\n---\n# Battle of Greyford\n## Crossing at dawn\n",
    "History/greyford.scenario.json": JSON.stringify(sc),
    "History/The Salt War.md": "---\ntype: war\nfc-date: \"1036\"\nfc-end: \"1039-08-20\"\nscenario: \"[[salt-war.scenario.json]]\"\n---\n",
    "History/salt-war.scenario.json": JSON.stringify({ format: "worldbuilder-scenario/1", scale: "world", space: "world", start: "1036-05-01", sides: {}, units: [
      { id: "a", name: "Aldor host", note: "[[Varn Pikes]]", kind: "army", track: [{ t: "1036-05-01", pos: [1180, 1420] }, { t: "1040-04-01", pos: [1303, 902] }] },
    ] }),
    "People/Lord Cerrin.md": "---\ntype: character\nfc-date: \"1000\"\nfc-end: \"1040-03-01\"\n---\n",
    "Units/Varn Pikes.md": "---\ntype: unit\n---\n",
    "Places/Varn.md": "---\ntype: city\nspace: world\ncoords: [1180, 1420]\npopulation: 5\npopulation@1040: 9\n---\n",
  });
  const v = new Vault(fs);
  await v.load();
  const r = v.scenarioFor(v.get("History/Battle of Greyford.md")!)!;
  assert.deepEqual(r.errors, []);
  assert.equal(r.space, "greyford-field");
  const day = (v.calendars.parse("1040-03-12") as any).from as number;
  assert.equal(Math.floor(r.compiled!.clock.origin), day, "T = 0 is on the battle's day");
  assert.ok(Math.abs(r.compiled!.clock.world(0) - (day + 330 / 1440)) < 1e-9, "at 05:30");
  assert.equal(v.scenarios("greyford-field").length, 1);
  assert.equal(v.scenarios("world").length, 1);
  const issues = v.historyChecks().map((i) => `${i.note.title}: ${i.kind}`).sort();
  assert.deepEqual(issues, [
    "Battle of Greyford: link",          // [[Kingdom of Aldor]] and [[Belmark Compact]] don't exist here
    "Battle of Greyford: link",
    "Battle of Greyford: part-of",       // after the war ended
    "Battle of Greyford: participant",   // Lord Cerrin died on the 1st
    "Battle of Greyford: scenario",      // the scenario's own warnings
    "Battle of Greyford: scenario",
    "The Salt War: army",                // the Aldor host only reaches Greyford in April
    "Varn: present",                     // population 5, but 9 since 1040
  ]);
  assert.deepEqual(v.historyChecks().find((i) => i.kind === "present")!.fix, { key: "population", value: 9 });
});
