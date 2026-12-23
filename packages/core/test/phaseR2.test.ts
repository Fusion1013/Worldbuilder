import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isSidecarPath, Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { playerFiles } from "../src/secrets.ts";
import { boardData, boardFileFor, boardSettings, DEFAULT_BOARD, layoutGraphOf, parseBoardFile, writeBoardFile } from "../src/relations/board.ts";
import { layoutCircle, layoutLayered, layoutNetwork, removeOverlaps, runLayout, scoreLayout, segmentHitsBox, segmentsCross, type LayoutGraph } from "../src/relations/layout.ts";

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
const SCHEMAS = Object.fromEntries(["character", "faction", "relationship", "union", "alliance", "rivalry", "board"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]]));
const note = (data: Record<string, unknown>, body = "") => `---\n${Object.entries(data).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n${body}`;
const box = (id: string, w = 100, h = 40) => ({ id, w, h });

// ---------- settings and the sidecar ----------

test("board settings: defaults, lists and mistakes", () => {
  const s = boardSettings({ scope: "type = faction", kinds: ["ally", "rival"], "hide-kinds": "member, leads", layout: "spiral", card: "compact", labels: false, time: "1374" });
  assert.equal(s.scope, "type = faction");
  assert.deepEqual(s.kinds, ["ally", "rival"]);
  assert.deepEqual(s.hideKinds, ["member", "leads"]);
  assert.equal(s.layout, "auto");
  assert.equal(s.card, "compact");
  assert.equal(s.labels, false);
  assert.equal(s.time, "1374");
  assert.equal(s.placeholders, true);
  assert.deepEqual(s.errors, ['layout: "spiral" isn\'t one of auto, family, network, layered, circle, radial, rings']);
  assert.deepEqual({ ...boardSettings({}), errors: [] }, { ...DEFAULT_BOARD, time: undefined, bloodline: undefined });
});

test("board file: pins and viewport round-trip; bad pins are reported", () => {
  const text = writeBoardFile({ pins: { "B.md": { x: 10.04, y: -3 }, "A.md": { x: 1, y: 2 } }, viewport: { x: 5, y: 6, k: 1.23456 } });
  assert.match(text, /"version": 1/);
  assert.ok(text.indexOf("A.md") < text.indexOf("B.md"), "sorted, so diffs stay small");
  const back = parseBoardFile(text);
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.file.pins["B.md"], { x: 10, y: -3 });
  assert.equal(back.file.viewport!.k, 1.235);
  const bad = parseBoardFile('{"pins": {"X.md": [1], "Y.md": [1, 2]}}');
  assert.deepEqual(bad.errors, ["pin X.md should be [x, y]"]);
  assert.deepEqual(Object.keys(bad.file.pins), ["Y.md"]);
  assert.match(parseBoardFile("{").errors[0], /can't be read/);
  assert.ok(isSidecarPath("Boards/x.board.json"));
});

test("board file: found through board-file, kept by the vault as text", async () => {
  const v = await load({
    ...SCHEMAS,
    "B.md": note({ type: "board", "board-file": "[[b.board.json]]" }),
    "b.board.json": writeBoardFile({ pins: { "A.md": { x: 1, y: 2 } } }),
    "C.md": note({ type: "board", "board-file": "[[gone.board.json]]" }),
  });
  const f = boardFileFor(v, "B.md");
  assert.equal(f.path, "b.board.json");
  assert.deepEqual(f.file.pins["A.md"], { x: 1, y: 2 });
  assert.deepEqual(boardFileFor(v, "C.md").errors, ["board-file: no file [[gone.board.json]]"]);
  // edits to the sidecar are undoable text edits
  const r = await v.apply("pin", [{ kind: "setText", path: "b.board.json", text: writeBoardFile({ pins: {} }), baseText: v.fileText("b.board.json") }]);
  assert.equal(r.ok, true);
  assert.deepEqual(boardFileFor(v, "B.md").file.pins, {});
});

// ---------- what a board shows ----------

const FAMILY = {
  ...SCHEMAS,
  "A.md": note({ type: "faction", tags: ["x"], allies: ["[[B]]"], rivals: ["[[Out]]"] }),
  "B.md": note({ type: "faction", tags: ["x"], ideals: ["Order", "[[Tradition]]"] }, "We distrust [[C]]."),
  "C.md": note({ type: "faction", tags: ["x"], "fc-date": "1000", "fc-end": "1010", allies: ["[[A]]"] }),
  "Lonely.md": note({ type: "faction", tags: ["x"] }, "Once allied with [[A]]."),
  "Out.md": note({ type: "faction" }),
  "P.md": note({ type: "character", tags: ["x"], parents: ["[[A]]", "Unnamed mother"] }),
  "Board.md": note({ type: "board", scope: "tag:x" }),
  "Rel.md": note({ type: "rivalry", between: ["[[B]]", "[[C]]"] }),
};

test("board data: scope, kinds, outside relations, placeholders and cards", async () => {
  const v = await load(FAMILY);
  const s = boardSettings(v.get("Board.md")!);
  const d = boardData(v, { ...s, cardFields: ["ideals"] }, null);
  assert.deepEqual(d.nodes.map((n) => n.title).sort(), ["A", "B", "C", "P", "Unnamed mother"]);
  assert.deepEqual(d.edges.map((e) => `${e.from}|${e.label}|${e.to}`).sort(), [
    "?P.md#unnamed mother|parent of|P.md", "A.md|allied with|B.md", "A.md|allied with|C.md", "A.md|parent of|P.md", "B.md|rival of|C.md",
  ]);
  const a = d.nodes.find((n) => n.id === "A.md")!;
  assert.equal(a.outside, 1, "the rivalry with Out, which isn't on the board");
  assert.deepEqual(d.nodes.find((n) => n.id === "B.md")!.lines, [{ key: "ideals", text: "Order, Tradition" }]);
  assert.equal(d.nodes.find((n) => n.title === "Unnamed mother")!.placeholder, true);
  assert.equal(d.kindCounts.get("ally"), 2);
  assert.ok(!d.nodes.some((n) => n.id === "Rel.md" || n.id === "Board.md"), "relationship notes and boards aren't nodes");
  // kinds and placeholders
  const only = boardData(v, { ...s, kinds: ["ally"], placeholders: false }, null);
  assert.deepEqual(only.nodes.map((n) => n.title), ["A", "B", "C"]);
  assert.equal(only.kindCounts.get("rival"), 1, "counts are before the kind filter");
  const hidden = boardData(v, { ...s, hideKinds: ["parent"] }, null);
  assert.ok(!hidden.edges.some((e) => e.kind === "parent"));
  // isolated notes, mentions
  assert.ok(!boardData(v, s, null).nodes.some((n) => n.title === "Lonely"), "a mention isn't a relation");
  assert.ok(boardData(v, { ...s, isolated: true }, null).nodes.some((n) => n.title === "Lonely"));
  const m = boardData(v, { ...s, mentions: true }, null);
  assert.ok(!m.edges.some((e) => e.mention && e.from === "B.md" && e.to === "C.md"), "B and C already have a relation: no extra mention line");
  assert.ok(m.edges.some((e) => e.mention && e.from === "Lonely.md" && e.to === "A.md"));
  assert.ok(!boardData(v, { ...s, mentions: true, hideKinds: ["mentions"] }, null).edges.some((e) => e.mention), "the kind filter hides mentions too");
  // a bad scope says why, and shows everything
  const bad = boardData(v, { ...s, scope: "type = (" }, null);
  assert.ok(bad.scopeError);
});

test("board data: at a date, frozen in time, and ghosts", async () => {
  const v = await load(FAMILY);
  const s = boardSettings(v.get("Board.md")!);
  const later = boardData(v, s, dayOf(v, "1020"));
  assert.ok(!later.nodes.some((n) => n.id === "C.md"), "C was dissolved in 1010");
  const ghosts = boardData(v, { ...s, ghosts: true }, dayOf(v, "1020"));
  const c = ghosts.nodes.find((n) => n.id === "C.md")!;
  assert.equal(c.absent, true);
  assert.ok(!ghosts.edges.some((e) => e.from === "C.md" || e.to === "C.md"), "a ghost has no relations at the date");
  const frozen = boardData(v, { ...s, time: "1005" }, dayOf(v, "1020"));
  assert.ok(frozen.nodes.some((n) => n.id === "C.md"), "the board's own date wins over the cursor");
  assert.equal(frozen.at, dayOf(v, "1005"));
});

// ---------- layout ----------

test("geometry: crossing segments and edges under cards", () => {
  assert.equal(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }), true);
  assert.equal(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }), false, "touching at an end isn't a crossing");
  assert.equal(segmentHitsBox({ x: -50, y: 0 }, { x: 50, y: 0 }, { x: 0, y: 0 }, 10, 10), true);
  assert.equal(segmentHitsBox({ x: -50, y: 20 }, { x: 50, y: 20 }, { x: 0, y: 0 }, 10, 10), false);
});

/** A 3×3 grid: planar, so a good layout has no crossings. */
const GRID: LayoutGraph = (() => {
  const nodes = Array.from({ length: 9 }, (_, i) => box("n" + i));
  const edges = [];
  for (let i = 0; i < 9; i++) {
    if (i % 3 < 2) edges.push({ id: `h${i}`, from: "n" + i, to: "n" + (i + 1) });
    if (i < 6) edges.push({ id: `v${i}`, from: "n" + i, to: "n" + (i + 3) });
  }
  return { nodes, edges };
})();

test("network layout: no crossings or overlaps on a planar graph, the same every time, pins kept", () => {
  const p = layoutNetwork(GRID, { seed: 3 });
  const s = scoreLayout(GRID, p);
  assert.equal(s.crossings, 0);
  assert.equal(s.nodeOverlaps, 0);
  assert.equal(s.edgeOverlaps, 0);
  assert.deepEqual(layoutNetwork(GRID, { seed: 3 }), p, "deterministic");
  const pinned = layoutNetwork(GRID, { seed: 3, pins: { n4: { x: 500, y: 500 } } });
  assert.deepEqual(pinned.n4, { x: 500, y: 500 });
  // starting from the last layout, adding one node moves the others little
  const more: LayoutGraph = { nodes: [...GRID.nodes, box("n9")], edges: [...GRID.edges, { id: "x", from: "n8", to: "n9" }] };
  const next = layoutNetwork(more, { seed: 3, previous: p });
  const drift = GRID.nodes.reduce((m, n) => Math.max(m, Math.hypot(next[n.id].x - p[n.id].x, next[n.id].y - p[n.id].y)), 0);
  assert.ok(drift < 120, `the old nodes moved at most ${Math.round(drift)}`);
});

test("network layout: allies closer than enemies with valence pull", () => {
  const g: LayoutGraph = {
    nodes: ["a", "b", "c", "d"].map((x) => box(x)),
    edges: [{ id: "1", from: "a", to: "b", valence: 3 }, { id: "2", from: "c", to: "d", valence: -3 }, { id: "3", from: "b", to: "c" }],
  };
  const p = layoutNetwork(g, { valencePull: true });
  const d = (x: string, y: string) => Math.hypot(p[x].x - p[y].x, p[x].y - p[y].y);
  assert.ok(d("a", "b") < d("c", "d"), `${d("a", "b")} < ${d("c", "d")}`);
});

test("layered layout: parents above children, lieges above vassals, symmetric partners side by side", () => {
  const g: LayoutGraph = {
    nodes: ["mum", "dad", "kid", "liege", "vassal"].map((x) => box(x)),
    edges: [
      { id: "1", from: "mum", to: "kid", role: "descent", directed: true },
      { id: "2", from: "dad", to: "kid", role: "descent", directed: true },
      { id: "3", from: "mum", to: "dad", role: "union", directed: false },
      { id: "4", from: "vassal", to: "liege", role: "hierarchy", directed: true },
    ],
  };
  const p = layoutLayered(g);
  assert.ok(p.mum.y < p.kid.y && p.dad.y < p.kid.y);
  assert.equal(p.mum.y, p.dad.y);
  assert.ok(p.liege.y < p.vassal.y);
  assert.equal(scoreLayout(g, p).nodeOverlaps, 0);
  // a cycle doesn't hang it
  const loop: LayoutGraph = { nodes: ["a", "b", "c"].map((x) => box(x)), edges: [{ id: "1", from: "a", to: "b", role: "hierarchy" }, { id: "2", from: "b", to: "c", role: "hierarchy" }, { id: "3", from: "c", to: "a", role: "hierarchy" }] };
  assert.equal(Object.keys(layoutLayered(loop)).length, 3);
});

test("circle layout: finds the order without crossings", () => {
  // a hexagon, given in a scrambled order
  const ring = ["a", "d", "b", "e", "c", "f"];
  const order = ["a", "b", "c", "d", "e", "f"];
  const g: LayoutGraph = { nodes: ring.map((x) => box(x)), edges: order.map((x, i) => ({ id: x, from: x, to: order[(i + 1) % 6] })) };
  assert.equal(scoreLayout(g, layoutCircle(g)).crossings, 0);
  // more than 8 nodes: swaps instead of every order
  const big = Array.from({ length: 10 }, (_, i) => String.fromCharCode(97 + ((i * 3) % 10)));
  const ordered = Array.from({ length: 10 }, (_, i) => String.fromCharCode(97 + i));
  const g2: LayoutGraph = { nodes: big.map((x) => box(x, 40, 20)), edges: ordered.map((x, i) => ({ id: x, from: x, to: ordered[(i + 1) % 10] })) };
  assert.equal(scoreLayout(g2, layoutCircle(g2)).crossings, 0);
});

test("auto layout: keeps the best score; overlaps are always removed", () => {
  const r = runLayout(GRID, { layout: "auto" });
  assert.equal(r.score.crossings, 0);
  assert.ok(["network", "circle"].includes(r.layout));
  const g: LayoutGraph = { nodes: [box("a"), box("b")], edges: [] };
  const pos = { a: { x: 0, y: 0 }, b: { x: 10, y: 5 } };
  removeOverlaps(g, pos, { a: { x: 0, y: 0 } });
  assert.deepEqual(pos.a, { x: 0, y: 0 }, "pinned");
  assert.equal(scoreLayout(g, pos).nodeOverlaps, 0);
  // pins of nodes no longer on the board are ignored
  assert.equal(Object.keys(runLayout(g, { layout: "network", pins: { gone: { x: 1, y: 1 } } }).positions).length, 2);
});

// ---------- the sample world ----------

test("sample world: the Preia noble houses board, rebuilt from the canvas, lays out with no crossings", async () => {
  const v = await load(sampleFiles());
  const s = boardSettings(v.get("Boards/Preia Noble Houses.md")!);
  assert.deepEqual(s.errors, []);
  const d = boardData(v, s, dayOf(v, "1040"));
  assert.deepEqual(d.nodes.map((n) => n.title), ["House Dorofei", "House Gerasim", "House Matfey", "House Oxana", "House Terenti", "House Vikentiv"]);
  assert.equal(d.edges.filter((e) => e.kind === "ally").length, 4);
  assert.equal(d.edges.filter((e) => e.kind === "rival").length, 6);
  const vd = d.edges.find((e) => e.kind === "rival" && [e.from, e.to].includes("Factions/Preia/House Vikentiv.md") && [e.from, e.to].includes("Factions/Preia/House Dorofei.md"))!;
  assert.deepEqual(vd.reasons, ["ideals", "history"]);
  assert.ok(d.nodes.find((n) => n.title === "House Dorofei")!.lines.some((l) => l.key === "power" && /Wrigord City Council/.test(l.text)));
  const r = runLayout(layoutGraphOf(d), { layout: "auto" });
  assert.equal(r.score.crossings, 0);
  assert.equal(r.score.nodeOverlaps, 0);
  assert.equal(r.score.edgeOverlaps, 0);
  assert.ok(r.ms < 500, `${Math.round(r.ms)} ms`);
});

test("player files: a board's pins of hidden notes are dropped", async () => {
  const v = await load({
    ...SCHEMAS,
    "_worldbuilder/config.yaml": "secret-folders: [GM]\n",
    "A.md": note({ type: "faction" }),
    "GM/Spy.md": note({ type: "character", parents: ["Nameless"] }),
    "B.md": note({ type: "board", "board-file": "[[b.board.json]]" }),
    "b.board.json": writeBoardFile({ pins: { "A.md": { x: 1, y: 1 }, "GM/Spy.md": { x: 2, y: 2 }, "?GM/Spy.md#nameless": { x: 3, y: 3 } } }),
  });
  const pf = playerFiles(v, {});
  const out = pf.files.get("b.board.json")!;
  assert.ok(out, "the board's sidecar goes to players");
  assert.deepEqual(Object.keys(JSON.parse(out).pins), ["A.md"]);
});
