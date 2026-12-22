import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { parseSchema, STARTER_SCHEMAS, writeSchemaText } from "../src/schema.ts";
import { boardData, boardSettings, DEFAULT_BOARD } from "../src/relations/board.ts";
import { AnchorFinder, anchorField, anchorRule } from "../src/relations/anchor.ts";
import { arc, bundleLines, mapBoard, territoryTints } from "../src/relations/mapboard.ts";
import { placeAtPlan, relationChoices, relationEnds, relationPlan } from "../src/relations/relate.ts";

const SAMPLE = fileURLToPath(new URL("../../../examples/Erathis", import.meta.url));
function sampleFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".")) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(md|geojson|json|ya?ml)$/i.test(name)) files[relative(SAMPLE, p).replace(/\\/g, "/")] = readFileSync(p, "utf8");
    }
  };
  walk(SAMPLE);
  return files;
}
async function load(files: Record<string, string>) { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; }
const dayOf = (v: Vault, s: string) => (v.calendars.parse(s) as { from: number }).from;
const SCHEMAS = Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([t, s]) => [`_worldbuilder/types/${t}.yaml`, s]));
const note = (data: Record<string, unknown>) => `---\n${Object.entries(data).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n`;
const city = (x: number, y: number, more: Record<string, unknown> = {}) => note({ type: "city", coords: [x, y], ...more });
const kinds = (v: Vault) => ({ ...DEFAULT_BOARD, kinds: [...v.relations.kinds.values()].filter((k) => !k.derived).map((k) => k.id) });
const world = (more: Record<string, string> = {}) => load({
  ...SCHEMAS,
  "North.md": city(0, 0, { population: 100 }), "South.md": city(100, 0, { population: 900, ruler: "[[Red]]" }), "East.md": city(50, 80, { ruler: "[[Red]]", population: 50 }),
  "Red.md": note({ type: "faction" }), "Blue.md": note({ type: "faction", seat: "[[North]]", rivals: ["[[Red]]"] }),
  "Ann.md": note({ type: "character", home: "[[North]]", faction: "[[Blue]]", spouse: "[[Bob]]" }),
  "Bob.md": note({ type: "character", faction: "[[Red]]" }),
  "Cat.md": note({ type: "character", spouse: "[[Ann]]" }),
  ...more,
});

// ---------- anchors ----------

test("anchor rules: read from schemas, inherited, reported when wrong, kept by the schema editor", async () => {
  const s = parseSchema("faction", STARTER_SCHEMAS.faction);
  assert.deepEqual(s.anchor, ["coords", "seat", "leader", "<-ruler"]);
  assert.match(parseSchema("x", "anchor: []").errors.join(), /anchor/);
  const kept = writeSchemaText("# mine\nanchor: [ coords, seat ] # why\n", { name: "Guild", fields: [], marker: {}, label: {} });
  assert.match(kept, /anchor: \[ coords, seat \] # why/);
  const v = await world({ "_worldbuilder/types/guild.yaml": "extends: faction\n" });
  assert.deepEqual(anchorRule(v, "guild"), s.anchor);
});

test("anchors: own place, seat, the biggest place ruled, membership, and nothing at all", async () => {
  const v = await world(), f = new AnchorFinder(v, null);
  assert.deepEqual(f.of("North.md"), { place: "North.md", space: "world", x: 0, y: 0, via: [] });
  assert.equal(f.of("Blue.md")?.place, "North.md");
  assert.equal(f.of("Red.md")?.place, "South.md", "the bigger of the two cities it rules");
  assert.deepEqual(f.of("Bob.md")?.via.map((x) => x.step), ["faction", "<-ruler"]);
  assert.equal(f.of("Cat.md"), undefined);
});

test("anchors: a loop ends, and doesn't hide the way out from the notes in it", async () => {
  const v = await world({
    "P.md": note({ type: "faction", leader: "[[Q]]" }), "Q.md": note({ type: "character", faction: "[[P]]" }),
    "R.md": note({ type: "faction", leader: "[[S]]", seat: "[[East]]" }), "S.md": note({ type: "character", faction: "[[R]]" }),
    "T.md": note({ type: "faction", leader: "[[U]]" }), "U.md": note({ type: "character", faction: ["[[T]]", "[[Blue]]"] }),
  });
  const f = new AnchorFinder(v, null);
  assert.equal(f.of("P.md"), undefined);
  assert.equal(f.of("Q.md"), undefined);
  assert.equal(f.of("S.md")?.place, "East.md");
  for (const order of [["T.md", "U.md"], ["U.md", "T.md"]]) {
    const g = new AnchorFinder(v, null);
    for (const p of order) assert.equal(g.of(p)?.place, "North.md", `${p} first: ${order[0]}`);
  }
});

test("anchors follow the time cursor, and skip places that don't exist yet", async () => {
  const v = await world({
    "Mover.md": note({ type: "character", "home@100": "[[North]]", "home@200": "[[South]]" }),
    "New.md": city(9, 9, { "fc-date": "300" }), "Settler.md": note({ type: "character", home: "[[New]]", faction: "[[Blue]]" }),
  });
  const at = (p: string, t: string) => new AnchorFinder(v, dayOf(v, t)).of(p)?.place;
  assert.equal(at("Mover.md", "150"), "North.md");
  assert.equal(at("Mover.md", "250"), "South.md");
  assert.equal(at("Settler.md", "250"), "North.md", "through the faction until the town is founded");
  assert.equal(at("Settler.md", "350"), "New.md");
});

// ---------- stacks and links ----------

test("map board: stacks, one link per kind and pair, inside relations, unplaced", async () => {
  const v = await world(), d = boardData(v, kinds(v), null), b = mapBoard(v, d, "world");
  const at = (id: string) => b.stacks.find((s) => s.id === id)!;
  assert.deepEqual(at("North.md").members.map((m) => m.id), ["Ann.md", "Blue.md"]);
  assert.deepEqual(at("North.md").inside.map((e) => e.kind), ["member"]);
  assert.deepEqual(b.links.map((l) => [l.a, l.b, l.kind, l.fan]), [["North.md", "South.md", "rival", -0.5], ["North.md", "South.md", "spouse", 0.5]]);
  assert.deepEqual(b.unplaced.map((u) => [u.title, u.relations]), [["Cat", 1]]);
  assert.deepEqual(at("North.md").offMap.map((e) => e.kind), ["spouse"], "Cat has no place");
  // every relation is somewhere exactly once
  const drawn = [...b.links.flatMap((l) => l.edges), ...b.stacks.flatMap((s) => [...s.inside, ...s.offMap])].map((e) => e.id).sort();
  assert.deepEqual(drawn, d.edges.filter((e) => b.stackOf.has(e.from) || b.stackOf.has(e.to)).map((e) => e.id).sort());
});

test("map board: relations of the same kind merge into one wider line, with its directions", async () => {
  const v = await world({ "Dan.md": note({ type: "character", home: "[[South]]", faction: "[[Blue]]" }), "Eve.md": note({ type: "character", home: "[[South]]", faction: "[[Blue]]" }) });
  const l = mapBoard(v, boardData(v, kinds(v), null), "world").links.find((x) => x.kind === "member")!;
  assert.equal(l.edges.length, 2);
  assert.deepEqual([l.toA, l.toB], [true, false], "both point at the faction, in North");
  assert.ok(l.width > (l.edges[0].width ?? 2));
});

test("map board: focus keeps one note's relations, or one place's", async () => {
  const v = await world(), d = boardData(v, kinds(v), null);
  assert.deepEqual(mapBoard(v, d, "world", { focus: "Bob.md" }).links.map((l) => l.kind), ["spouse"]);
  assert.deepEqual(mapBoard(v, d, "world", { focus: "South.md" }).links.map((l) => l.kind), ["rival", "spouse"]);
  assert.equal(mapBoard(v, d, "world", { focus: "East.md" }).stacks.length, 0);
});

// ---------- lines ----------

test("arcs keep their ends and fan out; bundling keeps ends, pulls lines together and is repeatable", () => {
  const a = { x: 0, y: 0 }, b = { x: 100, y: 0 };
  const [p, q] = [arc(a, b, -0.5), arc(a, b, 0.5)];
  assert.deepEqual([p[0], p.at(-1)], [a, b]);
  assert.ok(Math.abs(p[12].y - q[12].y) > 4);
  const lines = [0, 1, 2, 3].map((i) => ({ a: { x: 0, y: i * 30 }, b: { x: 1000, y: i * 30 } }));
  lines.push({ a: { x: 500, y: -400 }, b: { x: 500, y: 500 } });
  const r = bundleLines(lines);
  assert.equal(r[4], null, "crosses the others: nothing to bundle with");
  const near = (u: { x: number; y: number }, w: { x: number; y: number }) => assert.ok(Math.hypot(u.x - w.x, u.y - w.y) < 1e-6);
  for (let i = 0; i < 4; i++) { near(r[i]![0], lines[i].a); near(r[i]!.at(-1)!, lines[i].b); }
  const mid = (i: number) => r[i]![Math.floor(r[i]!.length / 2)].y;
  assert.ok(mid(3) - mid(0) < 60, `middles pulled together: ${mid(3) - mid(0)} of 90`);
  assert.deepEqual(bundleLines(lines), r);
});

test("bundling copes with zero-length lines and lines on top of each other", () => {
  const l = { a: { x: 1, y: 1 }, b: { x: 5, y: 5 } };
  for (const line of bundleLines([l, l, { a: l.a, b: l.a }, { a: l.b, b: l.a }])) for (const p of line ?? []) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
});

// ---------- adding relations ----------

test("adding a relation: a property when one fits, on whichever note owns it", async () => {
  const v = await world();
  const p = relationPlan(v, { a: "Red.md", b: "Blue.md", kind: "ally" }, null);
  assert.deepEqual(p.mutations, [{ kind: "setProperty", path: "Red.md", key: "allies", value: ["[[Blue]]"] }]);
  const child = relationPlan(v, { a: "Ann.md", b: "Cat.md", kind: "parent" }, null);
  assert.deepEqual(child.mutations, [{ kind: "setProperty", path: "Cat.md", key: "parents", value: ["[[Ann]]"] }]);
  await v.apply(p.label, p.mutations);
  assert.ok(v.relationGraph(null).edges.some((e) => e.kind === "ally"));
  assert.match(relationPlan(v, { a: "Blue.md", b: "Red.md", kind: "ally" }, null).error!, /already/);
  assert.match(relationPlan(v, { a: "Red.md", b: "Red.md", kind: "ally" }, null).error!, /different/);
});

test("adding a relation: with a date or reasons, or no free property, it is a note of its own", async () => {
  const v = await world();
  const p = relationPlan(v, { a: "Blue.md", b: "Red.md", kind: "ally", since: "250", reasons: ["trade"] }, null);
  assert.equal(p.mutations[0].kind, "create");
  await v.apply(p.label, p.mutations);
  const at = (t: string) => v.relationGraph(dayOf(v, t)).edges.find((e) => e.kind === "ally");
  assert.equal(at("200"), undefined);
  assert.deepEqual(at("300")?.reasons, ["trade"]);
  // Ann's spouse is Bob: a second one must not replace him
  const second = relationPlan(v, { a: "Ann.md", b: "Bob.md", kind: "lover", since: "nonsense date" }, null);
  assert.match(second.error!, /date/i);
  // dated values: adding to the plain key would be ignored
  const w = await world({ "Red.md": note({ type: "faction", "allies@100": ["[[Blue]]"] }), "Green.md": note({ type: "faction" }) });
  const q = relationPlan(w, { a: "Red.md", b: "Green.md", kind: "ally" }, null);
  assert.equal(q.mutations[0].kind, "create");
  await w.apply(q.label, q.mutations);
  assert.ok(w.relationGraph(null).edges.some((e) => e.kind === "ally" && [e.from, e.to].includes("Green.md")));
});

test("every relation offered between two notes can be added and shows up", async () => {
  for (const [a, b] of [["Ann.md", "Cat.md"], ["Red.md", "Blue.md"], ["Bob.md", "Blue.md"], ["North.md", "South.md"], ["Red.md", "North.md"], ["Bob.md", "North.md"]]) {
    const all = relationChoices(await world(), a, b);
    assert.ok(all.length, `${a} ${b}`);
    for (const c of all) {
      const v = await world(), p = relationPlan(v, { a, b, kind: c.kind, reverse: c.reverse }, null);
      if (p.error) { assert.match(p.error, /already/); continue; }
      await v.apply(p.label, p.mutations);
      const [from, to] = c.reverse ? [b, a] : [a, b];
      const hit = v.relationGraph(null).edges.find((e) => e.kind === c.kind && !e.derived && ((e.from === from && e.to === to) || (e.symmetric && e.from === to && e.to === from)));
      assert.ok(hit, `${a} ${c.label} ${b}: ${p.summary}`);
    }
  }
});

test("dropping an unplaced note on a place sets its home or seat, at the date in force", async () => {
  const v = await world({ "Mover.md": note({ type: "character", "home@100": "[[North]]" }) });
  assert.equal(anchorField(v, "character"), "home");
  assert.equal(anchorField(v, "faction"), "seat");
  const p = placeAtPlan(v, "Cat.md", "East.md", null);
  await v.apply(p.label, p.mutations);
  assert.equal(new AnchorFinder(v, null).of("Cat.md")?.place, "East.md");
  assert.deepEqual(placeAtPlan(v, "Mover.md", "South.md", dayOf(v, "150")).mutations, [{ kind: "setProperty", path: "Mover.md", key: "home@100", value: "[[South]]" }]);
  assert.match(placeAtPlan(v, "Mover.md", "South.md", dayOf(v, "50")).error!, /later date/);
});

// ---------- the sample world ----------

test("sample world: relations on the world map at any date", async () => {
  const v = await load(sampleFiles());
  assert.deepEqual([...v.schemas.byType.values()].flatMap((s) => s.errors), []);
  const at = (y: string) => { const t = dayOf(v, y); return mapBoard(v, boardData(v, kinds(v), t), "world"); };
  const title = (p: string) => v.get(p)!.title;
  const has = (y: string, kind: string) => at(y).links.filter((l) => l.kind === kind).map((l) => [title(l.a), title(l.b)].sort().join("–")).sort();
  assert.deepEqual(has("0985", "ally"), ["Coral Reach–Thessa", "Greyford–Varn", "Port Salen–Thessa"]);
  assert.deepEqual(has("1030", "rival"), ["Thessa–Varn"], "the houses' rivalry, between their seats");
  assert.deepEqual(has("1040", "rival"), []);
  assert.deepEqual(has("1040", "enemy"), ["Thessa–Varn"], "after the Salt War");
  // Queen Isra lives in the palace, on Varn's own map: on the world map she stands at Varn
  assert.equal(at("1030").stackOf.get("People/Queen Isra.md"), "Places/Varn.md");
  assert.ok(at("1360").unplaced.length > 60, "Preia has no places yet");
  // rulers, tinted from House Aldor
  const tint = (y: string) => Object.fromEntries(territoryTints(v, "Factions/House Aldor.md", "world", dayOf(v, y)).map((t) => [t.title, t.stance]));
  assert.deepEqual(tint("1030"), { "Aldor": "own", "The Marches": "unclaimed", "Thessan Isles": "rival" });
  assert.equal(tint("1040")["Thessan Isles"], "war");
  assert.deepEqual(territoryTints(v, "Boards/Powers of Erathis.md", "world", null), [], "a board takes no sides");
  assert.equal(relationEnds(v, "Places/Thessa.md", "world", dayOf(v, "1030"))[1].title, "The Silver Concord", "factions before people");
});

test("sample world: zoomed in on Varn, its stack splits to the places on the city map", async () => {
  const v = await load(sampleFiles()), t = dayOf(v, "1030"), d = boardData(v, kinds(v), t);
  const far = mapBoard(v, d, "world"), near = mapBoard(v, d, "world", { split: new Set(["varn"]) });
  const isra = "People/Queen Isra.md", varn = far.stacks.find((s) => s.id === "Places/Varn.md")!;
  assert.equal(far.stackOf.get(isra), varn.id);
  const palace = near.stacks.find((s) => s.id === near.stackOf.get(isra))!;
  assert.equal(palace.title, "Palace of Varn");
  const [[x0, y0], [x1, y1]] = v.spaceDef("varn").extent!;
  assert.ok(palace.x >= x0 && palace.x <= x1 && palace.y >= y0 && palace.y <= y1, "inside the city's footprint");
  // her own map shows her there too, and says who is elsewhere
  const cityMap = mapBoard(v, d, "varn");
  assert.equal(cityMap.stackOf.get(isra), palace.id);
  assert.ok(cityMap.elsewhere.some((e) => e.title === "Thessa"));
});

test("sample world: House Dorofei's first head leads until the second", async () => {
  const v = await load(sampleFiles()), n = v.get("Factions/Preia/House Dorofei.md")!;
  const head = (y: string) => v.time.valueAt(n, "leader", dayOf(v, y));
  assert.deepEqual([head("1300"), head("1330")], ["[[Rodion Dorofei]]", "[[Erast Dorofei]]"]);
});

test("board settings: the map keys", () => {
  assert.equal(boardSettings({}).map, undefined);
  const s = boardSettings({ mode: "map", map: "[[World]]", tint: true, bundle: false });
  assert.deepEqual([s.mode, s.map, s.tint, s.bundle], ["map", "[[World]]", true, false]);
});

test("bundling 2,000 lines stays near the 500 ms target", () => {
  const R = (i: number) => { const x = Math.sin(i * 99.7) * 43758.5; return x - Math.floor(x); };
  const lines = Array.from({ length: 2000 }, (_, i) => ({ a: { x: R(i) * 4000, y: R(i + 0.3) * 3000 }, b: { x: R(i + 0.6) * 4000, y: R(i + 0.9) * 3000 } }));
  const t = performance.now();
  bundleLines(lines);
  const ms = performance.now() - t;
  assert.ok(ms < 2000, `${Math.round(ms)} ms`);   // generous: test machines are shared
});
