import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { NodeFileService } from "../src/node-file-service.ts";
import { cosmologyBoard, planeLinks, planeOf } from "../src/planes/planes.ts";
import { nextOpening } from "../src/planes/portals.ts";
import { bandsOf, boardData, boardSettings, DEFAULT_BOARD, layoutGraphOf, portalLine, type BoardData, type BoardSettings } from "../src/relations/board.ts";
import { bandPath, boardSvg } from "../src/relations/boardsvg.ts";
import { layoutRings, runLayout, scoreLayout, type LayoutGraph } from "../src/relations/layout.ts";
import { relationChoices } from "../src/relations/relate.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";

const CAL = "name: C\nmonths:\n  - { name: Ice, days: 40 }\n  - { name: Sun, days: 37 }\nmoons:\n  - { name: Junon, cycle: 20 }\n";
const plane = (props: string) => `---\ntype: plane\n${props}\n---\n`;
const FILES: Record<string, string> = {
  "_worldbuilder/config.yaml": 'default-calendar: c\nsecret-folders: [GM]\nspaces:\n  world: { units: km, plane: "[[Home]]" }\n  town: { units: m, parent: world }\n', "_worldbuilder/calendars/c.yaml": CAL,
  ...Object.fromEntries(["place", "portal", "plane", "character"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "_worldbuilder/types/metal.yaml": 'name: Metal\nfields:\n  plane: { type: links, target: [ plane ], relation: "found on" }\n',
  "Sky.md": "# Sky\n## Sun\n### Red (War)\n## Far\n```\n# Not one\n```\n### Blue\n",
  "Home.md": plane("kind: material"), "Shade.md": plane('kind: material\nechoes: "[[Home]]"'),
  "Alpha.md": plane('kind: inner\nbody: "[[Sky#Blue|Blue]]"'), "Beta.md": plane('kind: inner\nbody: "[[Sky#Red (War)]]"'), "Gamma.md": plane('kind: inner\nbody: "[[Sky#Sun]]"'),
  "Dream.md": plane('kind: transitive\nencompasses: ["[[Alpha]]", "[[Beta]]", "[[Gamma]]"]'), "Bubble.md": plane('kind: bubble\ninside: "[[Alpha]]"'), "Odd.md": plane("body: 4"),
  "Zinc.md": '---\ntype: metal\nplane: "[[Beta]]"\n---\n', "Argent.md": '---\ntype: metal\nplane: ["[[Beta|B]]", "[[Alpha]]"]\n---\n',
  "Gate.md": '---\ntype: portal\nspace: town\ncoords: [1, 1]\nleads-to: "[[Beta]]"\nopens: phase Junon = full\n---\n',
};
const load = async (more: Record<string, string> = {}) => { const v = new Vault(new MemoryFileService({ ...FILES, ...more })); await v.load(); return v; };
const day = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const RINGS: BoardSettings = { ...DEFAULT_BOARD, scope: "type = plane", isolated: true, placeholders: false, card: "card", layout: "rings", ringBy: "kind", ringOrder: ["material", "inner", "transitive"], ringSort: "body", ringBeside: ["inside", "plane"], cardFields: ["body", "<-metal.plane"] };
const node = (d: BoardData, title: string) => d.nodes.find((n) => n.title === title) ?? assert.fail(`no ${title}`);
const line = (d: BoardData) => d.edges.filter((e) => e.kind === "portals").map((e) => [e.from, e.to, e.label, e.state]);

test("settings are read, and a wrong card field is named", () => {
  const s = boardSettings({ layout: "rings", "ring-by": "kind", "ring-order": ["a", "b"], "ring-sort": "body", "ring-beside": "inside", "card-fields": ["body", "<-metal.plane"] });
  assert.deepEqual([s.layout, s.ringBy, s.ringOrder, s.ringSort, s.ringBeside, s.cardFields, s.errors], ["rings", "kind", ["a", "b"], "body", ["inside"], ["body", "<-metal.plane"], []]);
  assert.match(boardSettings({ "card-fields": ["<-metal"] }).errors[0], /<-material\.plane/);
  assert.equal(boardSettings({}).ringBy, "type");
});

test("rings by value, in the order of the headings", async () => {
  const v = await load(), d = boardData(v, RINGS, null);
  assert.deepEqual(d.rings!.map((r) => r.label), ["material", "inner", "transitive", "bubble", "no kind"], "values not listed go outside, then cards without one");
  const inner = ["Alpha", "Beta", "Gamma"].map((t) => node(d, t));
  assert.ok(inner.every((n) => n.ring === 1));
  assert.deepEqual([...inner].sort((a, b) => a.seq! - b.seq!).map((n) => n.title), ["Gamma", "Beta", "Alpha"]);
  assert.equal(node(d, "Odd").ring, 4);
  assert.equal(node(d, "Bubble").beside, "Alpha.md");
});

test("the layout: the middle in the middle, rings outwards, nothing on top of anything", async () => {
  const v = await load(), d = boardData(v, RINGS, null), g = layoutGraphOf(d), r = runLayout(g, { layout: "rings" });
  assert.equal(r.score.nodeOverlaps, 0);
  const far = (t: string) => { const p = r.positions[t + ".md"]; return Math.hypot(p.x / 1.3, p.y); };
  assert.equal(far("Home"), 0, "the best connected of its ring");
  for (const t of ["Alpha", "Beta", "Gamma"]) assert.ok(far(t) > far("Shade") && far(t) < far("Dream"));
  const a = r.positions["Alpha.md"], b = r.positions["Bubble.md"];
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 330, "beside its plane");
  assert.deepEqual(runLayout(g, { layout: "rings" }).positions, r.positions);
  const pinned = runLayout(g, { layout: "rings", pins: { "Beta.md": { x: 2000, y: 5 } } });
  assert.deepEqual(pinned.positions["Beta.md"], { x: 2000, y: 5 });
});

test("gods on the board sit beside their plane, not in a ring", async () => {
  const v = await load({ "God.md": '---\ntype: character\nplane: "[[Gamma]]"\n---\n' }), d = boardData(v, { ...RINGS, scope: "type = plane or type = character" }, null), r = runLayout(layoutGraphOf(d), { layout: "rings" });
  assert.equal(node(d, "God").beside, "Gamma.md");
  const g = r.positions["God.md"], c = r.positions["Gamma.md"];
  assert.ok(Math.hypot(g.x - c.x, g.y - c.y) < 330 && r.score.nodeOverlaps === 0);
});

test("odd graphs: big, one card, loops of `beside`", () => {
  const many = (n: number, ring: (i: number) => number): LayoutGraph => ({ nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, w: 120 + (i % 7) * 20, h: 40 + (i % 5) * 15, ring: ring(i), seq: i })), edges: Array.from({ length: n - 1 }, (_, i) => ({ id: `e${i}`, from: `n${i}`, to: `n${(i * 7) % n}` })) });
  for (const [n, f] of [[1, () => 0], [2, () => 3], [60, (i: number) => i % 4], [200, (i: number) => i % 2], [300, () => 0]] as [number, (i: number) => number][]) {
    const g = many(n, f), t0 = performance.now(), { positions } = layoutRings(g);
    assert.equal(Object.keys(positions).length, n);
    assert.ok(Object.values(positions).every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
    assert.equal(scoreLayout({ ...g, edges: [] }, positions).nodeOverlaps, 0, `${n} cards`);
    assert.ok(performance.now() - t0 < 5000);
  }
  assert.deepEqual(layoutRings({ nodes: [], edges: [] }).positions, {});
  const g = many(4, () => 1);
  g.nodes[0].beside = "n1"; g.nodes[1].beside = "n0"; g.nodes[2].beside = "n3"; g.nodes[3].beside = "gone";
  assert.equal(Object.keys(layoutRings(g).positions).length, 4);
});

test("card lines from the notes that link here", async () => {
  const d = boardData(await load(), RINGS, null);
  assert.deepEqual(node(d, "Beta").lines, [{ key: "body", text: "Sky" }, { key: "metal", text: "Argent, Zinc" }]);
  assert.deepEqual(node(d, "Gamma").lines, [{ key: "body", text: "Sky" }]);
});

test("a portal draws a line between its planes, as it is at the date", async () => {
  const v = await load(), gate = v.get("Gate.md")!;
  assert.equal(planeOf(v, gate, null), "Home.md", "from the space its town is in");
  assert.deepEqual(line(boardData(v, RINGS, null)), [["Beta.md", "Home.md", "portal", "sometimes"]]);
  const next = nextOpening(v, gate, day(v, "0010-01-01"))!;
  assert.equal(line(boardData(v, RINGS, next.from))[0][3], "open");
  assert.equal(line(boardData(v, RINGS, next.to + 1))[0][3], "closed");
  assert.notDeepEqual(portalLine("open"), portalLine("closed"));
});

test("several portals are one line, as open as the best; one way has a direction", async () => {
  const v = await load({ "Rift.md": '---\ntype: portal\nplane: "[[Beta]]"\nleads-to: "[[Home]]"\none-way: true\n---\n', "Way.md": '---\ntype: portal\nplane: "[[Home]]"\nleads-to: "[[Alpha]]"\none-way: true\nopens: never\n---\n', "Lost.md": '---\ntype: portal\nleads-to: "[[Alpha]]"\n---\n', "Self.md": '---\ntype: portal\nplane: "[[Alpha]]"\nleads-to: "[[Alpha]]"\n---\n' });
  const links = planeLinks(v, null).sort((x, y) => x.b.localeCompare(y.b));
  assert.deepEqual(links.map((l) => [l.a, l.b, l.state, l.oneWay, l.portals.length]), [["Home.md", "Alpha.md", "closed", true, 1], ["Beta.md", "Home.md", "open", false, 2]]);
  const e = boardData(v, RINGS, null).edges.filter((x) => x.kind === "portals");
  assert.ok(e.some((x) => x.label === "2 portals" && !x.directed) && e.some((x) => x.label === "portal to" && x.directed && x.from === "Home.md"));
});

test("`encompasses` is a band round what it names, not lines", async () => {
  const v = await load(), d = boardData(v, RINGS, null), [b, ...rest] = bandsOf(d);
  assert.deepEqual([b.title, b.members.sort(), rest.length], ["Dream", ["Alpha.md", "Beta.md", "Gamma.md"], 0]);
  assert.ok(!layoutGraphOf(d).edges.some((e) => e.from === "Dream.md"));
  const box = (x: number, y: number) => ({ x, y, w: 10, h: 10 }), ring = [box(-100, 0), box(100, 0), box(0, 100), box(0, -100)];
  assert.equal(bandPath(ring, [box(0, 0)]).match(/Z/g)!.length, 2, "a hole for the card in the middle");
  assert.equal(bandPath(ring, [box(300, 0)]).match(/Z/g)!.length, 1);
  const svg = boardSvg(v, d, runLayout(layoutGraphOf(d), { layout: "rings" }), { title: "C" });
  assert.match(svg, /Dream encompasses/); assert.match(svg, /<ellipse/); assert.ok(!/NaN|undefined/.test(svg));
});

test("relations between planes are offered only where there is a plane", async () => {
  const v = await load({ "Ann.md": "---\ntype: character\n---\n", "Bob.md": "---\ntype: character\n---\n" }), kinds = (a: string, b: string) => relationChoices(v, a, b).map((c) => c.kind);
  assert.ok(kinds("Home.md", "Alpha.md").includes("touches") && !kinds("Home.md", "Alpha.md").includes("portals"));
  assert.ok(!["echoes", "touches", "inside", "attuned", "encompasses"].some((k) => kinds("Ann.md", "Bob.md").includes(k)));
});

test("the preset follows what the plane notes say", async () => {
  const v = await load({ "_worldbuilder/types/plane.yaml": STARTER_SCHEMAS.plane.replace("fields:\n", "fields:\n  body: { type: link }\n") }), c = cosmologyBoard(v)!;
  assert.deepEqual([c.cardFields, c.ringBy, c.ringBeside, c.layout], [["body", "<-metal.plane"], "kind", ["inside", "plane"], "rings"]);
  const more = Object.fromEntries(["Home", "Shade"].map((t) => [`${t}.md`, plane('kind: material\nbody: "[[Sky#Far]]"')]));
  const w = await load({ "_worldbuilder/types/plane.yaml": STARTER_SCHEMAS.plane.replace("fields:\n", "fields:\n  body: { type: link }\n"), ...more });
  assert.equal(cosmologyBoard(w)!.ringSort, "body", "most planes point to a heading");
  const none = new Vault(new MemoryFileService({ "A.md": "" })); await none.load();
  assert.equal(cosmologyBoard(none), null);
});

test("players: secret portals draw no line, and a secret plane leaves the settings", async () => {
  const more = { "GM/Pit.md": plane("kind: inner"), "GM/Rift.md": '---\ntype: portal\nplane: "[[Home]]"\nleads-to: "[[Alpha]]"\n---\n', "Hole.md": '---\ntype: portal\nplane: "[[Home]]"\nleads-to: "[[Pit]]"\n---\n', "GM/Voidium.md": '---\ntype: metal\nplane: "[[Beta]]"\n---\n',
    "_worldbuilder/config.yaml": FILES["_worldbuilder/config.yaml"] + '  deep: { units: km, plane: "[[Pit]]" }\n' };
  const v = await load(more), full = boardData(v, RINGS, null);
  assert.deepEqual(full.edges.filter((e) => e.kind === "portals").map((e) => [[e.from, e.to].sort().join(" "), e.secret]).sort(), [["Alpha.md Home.md", true], ["Beta.md Home.md", false], ["GM/Pit.md Home.md", true]]);
  const pub = boardData(v, { ...RINGS, perspective: "public" }, null);
  assert.deepEqual(line(pub), [["Beta.md", "Home.md", "portal", "sometimes"]]);
  assert.ok(!JSON.stringify(pub.nodes).includes("Voidium"));
  const files = [...playerFiles(v, { hideFuture: false }).files].map((x) => x.join("\n")).join("\n");
  for (const w of ["Pit", "Rift", "Voidium"]) assert.ok(!files.includes(w), `${w} leaks`);
  const p = await playerVault(v, { hideFuture: false });
  assert.deepEqual(line(boardData(p, RINGS, null)), [["Beta.md", "Home.md", "portal", "sometimes"]]);
});

test("Erathis: the board, and the Moon Gate's line at the full moon", async () => {
  const v = new Vault(new NodeFileService(fileURLToPath(new URL("../../../examples/Erathis", import.meta.url)))); await v.load();
  const s = boardSettings(v.get("Boards/Cosmology.md")!), at = (t: number | null) => boardData(v, s, t), way = (d: BoardData) => d.edges.find((e) => e.kind === "portals" && [e.from, e.to].includes("Cosmology/The Stillwater.md"))!.state;
  assert.deepEqual(s.errors, []);
  const next = nextOpening(v, v.get("Places/The Moon Gate.md")!, v.present()!)!;
  assert.deepEqual([way(at(next.from)), way(at(next.from - 1)), way(at(null)), way(at(day(v, "1037-01-01")))], ["open", "closed", "sometimes", "closed"]);
  const d = at(null), r = runLayout(layoutGraphOf(d), { layout: "rings" });
  assert.equal(d.nodes.length, 5); assert.equal(r.score.nodeOverlaps, 0);
  assert.deepEqual(r.positions["Cosmology/The Waking World.md"], { x: 0, y: 0 });
  for (const n of v.notes.values()) if (n.type === "plane") assert.deepEqual(v.hints(n), [], n.title);
});
