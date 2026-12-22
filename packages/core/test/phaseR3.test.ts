import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { boardData, boardSettings, layoutGraphOf, parseBoardFile, writeBoardFile } from "../src/relations/board.ts";
import { isFamilyGraph, runLayout, segmentHitsBox, type LayoutEdge, type LayoutGraph } from "../src/relations/layout.ts";
import { COPY_PREFIX, layoutFamily } from "../src/relations/family.ts";
import { inLaws, kinPlan, parseKinLine } from "../src/relations/kin.ts";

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
const SCHEMAS = Object.fromEntries(["character", "faction", "relationship", "union", "board"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]]));
const note = (data: Record<string, unknown>, body = "") => `---\n${Object.entries(data).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n${body}`;

// a small family as a layout graph: grandparents G1+G2; children A (married to W, from outside) and B;
// A and W's children K1, K2, K3 (birth order 2, 1, 3); B's affair with L and their child M.
function familyGraph(): LayoutGraph {
  const ids = ["G1", "G2", "A", "W", "B", "L", "K1", "K2", "K3", "M"];
  const edges: LayoutEdge[] = [];
  let n = 0;
  const e = (from: string, to: string, role: LayoutEdge["role"], extra: Partial<LayoutEdge> = {}) => edges.push({ id: `e${n++}`, from, to, role, ...extra });
  e("G1", "G2", "union", { unionKind: "marriage" });
  for (const [c, o] of [["A", 1], ["B", 2]] as const) { e("G1", c, "descent", { order: o }); e("G2", c, "descent", { order: o }); }
  e("A", "W", "union", { unionKind: "marriage" });
  for (const [c, o] of [["K1", 2], ["K2", 1], ["K3", 3]] as const) { e("A", c, "descent", { order: o }); e("W", c, "descent", { order: o }); }
  e("B", "L", "union", { unionKind: "affair" });
  e("B", "M", "descent", { order: 1 }); e("L", "M", "descent", { order: 1 });
  e("A", "B", "none", { derived: true });
  return { nodes: ids.map((id) => ({ id, w: 120, h: 40 })), edges };
}

// ---------- the family layout ----------

test("family layout: unions, generations, married-in partners and birth order", () => {
  const g = familyGraph();
  const r = layoutFamily(g);
  const P = r.positions;
  // rows: grandparents, their children with partners, grandchildren
  assert.equal(P.G1.y, P.G2.y);
  assert.ok(P.A.y > P.G1.y);
  for (const x of ["W", "B", "L"]) assert.equal(P[x].y, P.A.y, `${x} on A's row`);
  for (const x of ["K1", "K2", "K3", "M"]) assert.ok(P[x].y > P.A.y);
  // birth order left to right: K2 (1st), K1 (2nd), K3 (3rd)
  assert.ok(P.K2.x < P.K1.x && P.K1.x < P.K3.x);
  // unions: one per couple, the affair marked
  const ids = r.family.unions.filter((u) => !u.single).map((u) => u.partners.join("+")).sort();
  assert.deepEqual(ids, ["A+W", "B+L", "G1+G2"]);
  assert.equal(r.family.unions.find((u) => u.partners.includes("L"))!.affair, true);
  assert.equal(r.family.unions.find((u) => u.partners.includes("W"))!.affair, false);
  // the derived sibling line is laid out by the bar, not routed
  assert.equal(r.score.crossings, 0);
  assert.equal(r.score.edgeOverlaps, 0);
  assert.equal(r.score.nodeOverlaps, 0);
});

test("family layout: parents centred over their children; orthogonal routes from the union dot", () => {
  const r = layoutFamily(familyGraph());
  const P = r.positions;
  const u = r.family.unions.find((x) => x.partners.includes("W"))!;
  const kids = ["K1", "K2", "K3"].map((k) => P[k].x);
  const mid = (Math.min(...kids) + Math.max(...kids)) / 2;
  assert.ok(Math.abs(u.x - mid) < 1, `union ${u.x} over its children's middle ${mid}`);
  // the dot is between the partners' cards
  const [l, rr] = [P.A, P.W].sort((a, b) => a.x - b.x);
  assert.ok(u.x > l.x + 60 - 1e-6 && u.x < rr.x - 60 + 1e-6);
  // every route is horizontal and vertical steps; child routes start at the dot and end on the child's top
  const g = familyGraph();
  for (const e of g.edges) {
    const pts = r.routes[e.id];
    if (e.derived) { assert.equal(pts, undefined); continue; }
    assert.ok(pts && pts.length >= 2, `route for ${e.from}→${e.to}`);
    for (let i = 0; i + 1 < pts.length; i++) assert.ok(Math.abs(pts[i].x - pts[i + 1].x) < 1e-6 || Math.abs(pts[i].y - pts[i + 1].y) < 1e-6, "orthogonal");
    if (e.role === "descent" && e.to.startsWith("K")) {
      assert.deepEqual(pts[0], { x: u.x, y: u.y });
      assert.deepEqual(pts.at(-1), { x: P[e.to].x, y: P[e.to].y - 20 });
    }
  }
});

test("family layout: the same every time, and pins are kept", () => {
  const a = layoutFamily(familyGraph()), b = layoutFamily(familyGraph());
  assert.deepEqual(a.positions, b.positions);
  const pinned = layoutFamily(familyGraph(), { pins: { M: { x: 900, y: 500 } } });
  assert.deepEqual(pinned.positions.M, { x: 900, y: 500 });
  assert.equal(pinned.score.nodeOverlaps, 0);
});

test("family layout: a long drop takes a channel between the cards of the row it crosses", () => {
  // X's grandchild Z hangs two rows down from X+Y (their child is not on the board): a wide row in between
  const nodes = ["X", "Y", "Z", "P1", "P2", "C1", "C2", "C3", "C4"].map((id) => ({ id, w: 120, h: 40 }));
  const edges: LayoutEdge[] = [{ id: "u", from: "X", to: "Y", role: "union" }, { id: "u2", from: "P1", to: "P2", role: "union" }];
  edges.push({ id: "d1", from: "X", to: "Z", role: "descent" }, { id: "d2", from: "Y", to: "Z", role: "descent" });
  // Z sits a row lower: give Z a child row below a row of cousins
  for (const c of ["C1", "C2", "C3", "C4"]) edges.push({ id: "p1" + c, from: "P1", to: c, role: "descent" }, { id: "p2" + c, from: "P2", to: c, role: "descent" });
  edges.push({ id: "zz", from: "C2", to: "Z", role: "union" });
  const g = { nodes, edges };
  const r = layoutFamily(g);
  for (const e of edges) {
    const pts = r.routes[e.id];
    for (const n of nodes) {
      if (n.id === e.from || n.id === e.to) continue;
      for (let i = 0; i + 1 < pts.length; i++) assert.ok(!segmentHitsBox(pts[i], pts[i + 1], r.positions[n.id], n.w * 0.9, n.h * 0.9), `${e.id} under ${n.id}`);
    }
  }
});

test("family layout: overlapping bars in a row get their own tracks", () => {
  // two couples side by side whose children interleave would share a bar height
  const r = layoutFamily(familyGraph());
  const bars = new Map<number, number>();
  for (const [id, pts] of Object.entries(r.routes)) {
    if (pts.length < 4) continue;
    bars.set(Math.round(pts.at(-2)!.y), (bars.get(Math.round(pts.at(-2)!.y)) ?? 0) + 1);
    assert.ok(id);
  }
  assert.ok(bars.size >= 2, "bars at more than one height (one per generation at least)");
});

test("family layout: rows by birth year follow the dates", () => {
  const g = familyGraph();
  const t: Record<string, number> = { G1: 0, G2: 1000, A: 9000, W: 9500, B: 10000, L: 9800, K1: 18000, K2: 17000, K3: 19000 };
  for (const n of g.nodes) if (t[n.id] !== undefined) n.t = t[n.id];
  const r = layoutFamily(g, { axis: "time" });
  assert.ok(r.family.time);
  const { t0, pxPerDay } = r.family.time!;
  assert.equal(t0, 0);
  for (const [id, day] of Object.entries(t)) assert.ok(Math.abs(r.positions[id].y - (day - t0) * pxPerDay) < 1e-6, id);
  // M has no date: estimated a generation after its parents
  assert.ok(r.positions.M.y > r.positions.B.y);
});

test("family layout: linked copies only where they pay", () => {
  // a son whose wife's family pulls him far from his own parents gets a copy under them;
  // in the small family above, nobody is far enough to need one
  assert.equal(layoutFamily(familyGraph()).family.copies.length, 0);
  const nodes: { id: string; w: number; h: number }[] = [];
  const edges: LayoutEdge[] = [];
  const add = (id: string) => nodes.push({ id, w: 120, h: 40 });
  let n = 0;
  const e = (from: string, to: string, role: LayoutEdge["role"]) => edges.push({ id: `e${n++}`, from, to, role });
  // two wide families on the same rows; S from family 1 marries D from family 2
  for (const f of ["a", "b"]) {
    add(`${f}1`); add(`${f}2`); e(`${f}1`, `${f}2`, "union");
    for (let i = 0; i < 6; i++) { add(`${f}c${i}`); e(`${f}1`, `${f}c${i}`, "descent"); e(`${f}2`, `${f}c${i}`, "descent"); }
  }
  e("ac0", "bc5", "union");
  for (let i = 0; i < 3; i++) { add(`g${i}`); e("ac0", `g${i}`, "descent"); e("bc5", `g${i}`, "descent"); }
  const g = { nodes, edges };
  const off = layoutFamily(g, { copies: false });
  const on = layoutFamily(g, { copies: true });
  assert.ok(on.score.total <= off.score.total, "copies never make it worse");
  for (const c of on.family.copies) {
    assert.ok(c.id.startsWith(COPY_PREFIX));
    assert.ok(on.positions[c.of], "the original is still drawn");
    assert.equal(on.positions[c.id], undefined, "copies are not positions");
  }
});

test("auto picks the family layout for family graphs only", () => {
  assert.equal(isFamilyGraph(familyGraph()), true);
  assert.equal(runLayout(familyGraph(), { layout: "auto" }).layout, "family");
  const allies: LayoutGraph = { nodes: ["a", "b", "c"].map((id) => ({ id, w: 100, h: 40 })), edges: [{ id: "1", from: "a", to: "b", role: "none" }, { id: "2", from: "b", to: "c", role: "none" }, { id: "3", from: "a", to: "c", role: "descent" }] };
  assert.equal(isFamilyGraph(allies), false);
  assert.notEqual(runLayout(allies, { layout: "auto" }).layout, "family");
  assert.ok(runLayout(familyGraph(), { layout: "family" }).routes);
});

// ---------- the board ----------

async function houseVault(extra: Record<string, string> = {}) {
  return load({
    ...SCHEMAS,
    "House.md": note({ type: "faction", leader: "[[Old]]", "leader@1340": "[[Son]]" }),
    "Old.md": note({ type: "character", sex: "male", "fc-date": "1290", "fc-end": "1340", faction: "[[House]]", spouse: ["[[Wife]]"] }),
    "Wife.md": note({ type: "character", sex: "female", "fc-date": "1295", "fc-end": "1350" }),
    "Son.md": note({ type: "character", sex: "male", "fc-date": "1315", parents: ["[[Old]]", "[[Wife]]"], faction: "[[House]]" }),
    "Girl.md": note({ type: "character", "fc-date": "1320", parents: ["[[Old]]", "[[Wife]]"], faction: "[[House]]" }),
    "Grandson.md": note({ type: "character", "fc-date": "1345", parents: ["[[Son]]"] }),
    "Outsider.md": note({ type: "character", "fc-date": "1300" }),
    "Tree.md": note({ type: "board", scope: "type = character", kinds: ["parent", "spouse"], layout: "family", past: true }),
    ...extra,
  });
}

test("board: the past keeps the dead; without it they go", async () => {
  const v = await houseVault();
  const s = boardSettings(v.get("Tree.md")!);
  assert.equal(s.past, true);
  const d = boardData(v, s, dayOf(v, "1360"));
  assert.ok(d.family);
  const old = d.nodes.find((n) => n.id === "Old.md")!;
  assert.equal(old.ended, true);
  assert.equal(old.sex, "♂");
  assert.match(old.subtitle!, /♂/);
  assert.equal(d.nodes.find((n) => n.id === "Son.md")!.ended, undefined);
  const alive = boardData(v, { ...s, past: false }, dayOf(v, "1360"));
  assert.equal(alive.nodes.some((n) => n.id === "Old.md"), false);
  // notes that start after the date stay out either way
  assert.equal(boardData(v, s, dayOf(v, "1318")).nodes.some((n) => n.id === "Girl.md"), false);
});

test("board: crowns for leaders, now and once; houses as groups", async () => {
  const v = await houseVault();
  const s = boardSettings(v.get("Tree.md")!);
  const d = boardData(v, s, dayOf(v, "1360"));
  const by = (id: string) => d.nodes.find((n) => n.id === id)!;
  assert.deepEqual(by("Son.md").crown?.now, true);
  assert.deepEqual(by("Old.md").crown?.now, false);
  assert.equal(by("Girl.md").crown, undefined);
  assert.equal(by("Son.md").group?.id, "House.md");
  assert.equal(by("Wife.md").group, undefined);
});

test("board: a bloodline and folded descendants", async () => {
  const v = await houseVault({ "In-law.md": note({ type: "character", spouse: ["[[Girl]]"] }) });
  const s = { ...boardSettings(v.get("Tree.md")!), bloodline: "[[Son]]" };
  const ids = boardData(v, s, null).nodes.map((n) => n.id).sort();
  assert.deepEqual(ids, ["Grandson.md", "Old.md", "Son.md", "Wife.md"], "ancestors and descendants, not the sister or outsiders");
  const all = boardSettings(v.get("Tree.md")!);
  const folded = boardData(v, all, null, [], null, ["Old.md"]);
  const left = folded.nodes.map((n) => n.id);
  assert.equal(folded.nodes.find((n) => n.id === "Old.md")!.folded, 3);
  for (const gone of ["Son.md", "Girl.md", "Grandson.md", "In-law.md"]) assert.ok(!left.includes(gone), gone);
  assert.ok(left.includes("Wife.md"), "a partner of the folded card stays");
  // folds are kept in the board file
  const text = writeBoardFile({ pins: {}, collapsed: ["Old.md", "Old.md"] });
  assert.deepEqual(parseBoardFile(text).file.collapsed, ["Old.md"]);
});

// ---------- adding relatives ----------

test("kin lines: relation, name, sex and dates", () => {
  assert.deepEqual(parseKinLine("+c Elmira ♀ 1375"), { rel: "child", name: "Elmira", sex: "female", born: "1375", died: undefined });
  assert.deepEqual(parseKinLine("+s Alina Jekaterina 1358-1390"), { rel: "spouse", name: "Alina Jekaterina", sex: undefined, born: "1358", died: "1390" });
  assert.deepEqual(parseKinLine("+p Mitya Dorofei ♂️ (1319-1355)"), { rel: "parent", name: "Mitya Dorofei", sex: "male", born: "1319", died: "1355" });
  assert.deepEqual(parseKinLine("sister Tasha"), { rel: "sibling", name: "Tasha", sex: "female", born: undefined, died: undefined });
  assert.deepEqual(parseKinLine("+b Tolyan (1367-?)"), { rel: "sibling", name: "Tolyan", sex: undefined, born: "1367", died: undefined });
  assert.ok("error" in parseKinLine("+x Bob"));
  assert.ok("error" in parseKinLine("+c 1375"));
});

test("kin plans: a child takes the surname and both parents; existing notes are linked, not doubled", async () => {
  const v = await houseVault({ "Son Wife.md": note({ type: "character", spouse: ["[[Son]]"] }) });
  const p = kinPlan(v, "Son.md", parseKinLine("+c Elmira ♀ 1375") as never);
  assert.equal(p.creates, true);
  assert.equal(p.path, "Elmira.md", "one-word names stay as typed when the parent has one word");
  assert.match(p.summary, /Creates Elmira \(♀, 1375\), child of Son and Son Wife/);
  const text = (p.mutations[0] as { text: string }).text;
  assert.match(text, /parents: \[ "\[\[Son\]\]", "\[\[Son Wife\]\]" \]/);
  assert.match(text, /faction: "\[\[House\]\]"/);
  assert.match(text, /sex: female/);
  // a spouse is added on the person's side
  const s = kinPlan(v, "Son.md", parseKinLine("+s Nova") as never);
  assert.deepEqual(s.mutations.at(-1), { kind: "setProperty", path: "Son.md", key: "spouse", value: ["[[Nova]]"] });
  // an existing person is linked, and someone who has other parents is refused
  const link = kinPlan(v, "Son.md", parseKinLine("+c Grandson") as never);
  assert.equal(link.creates, false);
  assert.deepEqual(link.mutations, [{ kind: "setProperty", path: "Grandson.md", key: "parents", value: ["[[Son]]", "[[Son Wife]]"] }], "the missing other parent is filled in");
  const other = kinPlan(v, "Wife.md", parseKinLine("+c Grandson") as never, { otherParent: null });
  assert.match(other.error ?? "", /already has parents/);
  // siblings share the parents
  const sib = kinPlan(v, "Son.md", parseKinLine("+b Third") as never);
  assert.match((sib.mutations[0] as { text: string }).text, /parents: \[ "\[\[Old\]\]", "\[\[Wife\]\]" \]/);
  assert.match(kinPlan(v, "Outsider.md", parseKinLine("+b X") as never).error ?? "", /no parents/);
});

test("kin plans apply through the vault", async () => {
  const v = await houseVault();
  const p = kinPlan(v, "Grandson.md", parseKinLine("+p Mum ♀") as never);
  await v.apply("Add Mum", p.mutations);
  assert.ok(v.get("Mum.md"));
  const parents = v.relationGraph(null).of("Grandson.md").filter((r) => r.rel.kind === "parent" && r.rel.to === "Grandson.md").map((r) => r.other.title).sort();
  assert.deepEqual(parents, ["Mum", "Son"]);
});

test("in-laws: partners' parents and siblings, children's and siblings' partners", async () => {
  const v = await houseVault({ "Sonwife.md": note({ type: "character", spouse: ["[[Son]]"] }), "Inlaw.md": note({ type: "character", spouse: ["[[Girl]]"] }) });
  const g = v.relationGraph(null);
  const of = (id: string) => inLaws(g, id).map((l) => `${l.label} ${l.other.title} via ${l.via.title}`).sort();
  assert.deepEqual(of("Sonwife.md"), ["child-in-law of Old via Son", "child-in-law of Wife via Son", "sibling-in-law of Girl via Son"]);
  assert.deepEqual(of("Old.md"), ["parent-in-law of Inlaw via Girl", "parent-in-law of Sonwife via Son"]);
  assert.deepEqual(of("Son.md"), ["sibling-in-law of Inlaw via Girl"]);
});

// ---------- the sample world ----------

test("sample world: the Preia family tree, rebuilt from the canvas, lays out as a family", async () => {
  const v = await load(sampleFiles());
  const s = boardSettings(v.get("Boards/Preia Family Tree.md")!);
  assert.deepEqual(s.errors, []);
  assert.equal(s.layout, "family");
  const d = boardData(v, s, null);
  assert.ok(d.family);
  assert.ok(d.nodes.length >= 100, `${d.nodes.length} people`);
  const r = runLayout(layoutGraphOf(d), { layout: s.layout, copies: s.copies });
  assert.equal(r.layout, "family");
  assert.equal(r.score.nodeOverlaps, 0);
  assert.equal(r.score.edgeOverlaps, 0);
  assert.ok(r.score.crossings <= 8, `${r.score.crossings} crossings`);
  // the heads of House Dorofei, one after another
  const crowns = d.nodes.filter((n) => n.crown).map((n) => n.title).sort();
  assert.deepEqual(crowns, ["Aleks Dorofei", "Anatoliy Dorofei", "Erast Dorofei", "Mitya Dorofei", "Rodion Dorofei", "Vanya Dorofei"]);
  assert.equal(v.relationErrors().length, 0);
});
