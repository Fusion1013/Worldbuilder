import { test } from "node:test";
import assert from "node:assert/strict";
import { arrangementKey, BUILTINS, sameArrangement, TOOL_PANELS, clampBox, popoutPanels, setWhileOpening, dockToBuiltin, kindOf, fromOldView, kindsIn, layoutFile, nameProblem, parseLayoutFile, sortedLayouts, validateDock, type NamedLayout } from "./layouts.ts";

const KNOWN = new Set(["explorer", "map", "timeline", "table", "graph", "calculators", "text", "inspector", "features", "locality", "outline", "battle"]);
const leaf = (id: string, views: string[], activeView = views[0], size = 100) => ({ type: "leaf", data: { id, views, activeView }, size });
const panel = (id: string, kind = id) => ({ id, contentComponent: kind, title: id });
const dock = (root: unknown, panels: string[]) => ({ grid: { root, width: 1000, height: 600, orientation: "HORIZONTAL" }, panels: Object.fromEntries(panels.map((p) => [p, panel(p)])) });

test("every built-in places each panel after its reference, once", () => {
  for (const b of BUILTINS) {
    const seen = new Set<string>();
    b.slots.forEach((s, i) => {
      assert.ok(KNOWN.has(s.kind), `${b.id}: ${s.kind} is a panel kind`);
      assert.ok(!seen.has(s.kind), `${b.id}: ${s.kind} once`);
      if (i === 0) assert.equal(s.ref, undefined, `${b.id}: the anchor has no ref`);
      else assert.ok(s.ref && seen.has(s.ref), `${b.id}: ${s.kind} refers to an earlier panel`);
      seen.add(s.kind);
    });
    for (const a of b.active) assert.ok(seen.has(a), `${b.id}: active ${a} is in the layout`);
    assert.ok(seen.has("explorer"), `${b.id} has the Explorer`);
  }
});

test("a panel keeps what it was opened with, unless it set its own state meanwhile", () => {
  const board = { board: "Boards/Cosmology.md" };
  assert.equal(setWhileOpening(board, {}), null, "dockview says {} for a panel nothing has updated yet");
  assert.equal(setWhileOpening(board, undefined), null);
  assert.equal(setWhileOpening(board, { ...board }), null);
  assert.equal(setWhileOpening(undefined, {}), null);
  assert.deepEqual(setWhileOpening({}, { local: { hops: 2 } }), { local: { hops: 2 } });
  assert.deepEqual(setWhileOpening(board, { ...board, local: {} }), { ...board, local: {} });
});

test("the old View switch maps to a built-in", () => {
  assert.equal(fromOldView("split").layout.id, "both");
  assert.equal(fromOldView("text").layout.id, "write");
  assert.deepEqual([fromOldView("table").layout.id, fromOldView("table").reveal], ["map", "table"]);
  assert.equal(fromOldView(undefined).layout.id, "map");
  assert.equal(fromOldView("nonsense").layout.id, "map");
});

test("a sound dock passes through", () => {
  const d = dock({ type: "branch", data: [leaf("g1", ["explorer"]), leaf("g2", ["map", "timeline"], "timeline")], size: 600 }, ["explorer", "map", "timeline"]);
  const r = validateDock(d, KNOWN);
  assert.deepEqual(r.dropped, []);
  assert.deepEqual(kindsIn(r.dock!).sort(), ["explorer", "map", "timeline"]);
  assert.equal((r.dock!.grid.root.data as any)[1].data.activeView, "timeline");
});

test("unknown kinds are dropped, and groups left empty go", () => {
  const d = dock({ type: "branch", data: [leaf("g1", ["explorer"]), leaf("g2", ["chronicle"]), leaf("g3", ["map", "chronicle2"], "chronicle2")], size: 600 }, ["explorer", "map"]);
  d.panels.chronicle = panel("chronicle", "chronicle");
  d.panels.chronicle2 = panel("chronicle2", "fancy-new-panel");
  const r = validateDock(d, KNOWN);
  assert.deepEqual(r.dropped.sort(), ["chronicle", "fancy-new-panel"]);
  const kids = r.dock!.grid.root.data as any[];
  assert.equal(kids.length, 2);
  assert.deepEqual(kids[1].data.views, ["map"]);
  assert.equal(kids[1].data.activeView, "map", "the active tab falls back to a kept one");
});

test("nested branches that empty out are removed", () => {
  const d = dock({ type: "branch", size: 600, data: [leaf("g1", ["explorer"]), { type: "branch", size: 500, data: [leaf("g2", ["ghost"]), leaf("g3", ["ghost2"])] }] }, ["explorer"]);
  d.panels.ghost = panel("ghost", "x"); d.panels.ghost2 = panel("ghost2", "y");
  const r = validateDock(d, KNOWN);
  assert.equal((r.dock!.grid.root.data as any[]).length, 1);
});

test("panels in no group are dropped; a panel whose id doesn't match its key is dropped", () => {
  const d = dock({ type: "branch", data: [leaf("g1", ["explorer"])], size: 600 }, ["explorer", "map"]);
  d.panels.inspector = { id: "something-else", contentComponent: "inspector", title: "x" };
  const r = validateDock(d, KNOWN);
  assert.deepEqual(Object.keys(r.dock!.panels), ["explorer"]);
});

test("garbage gives null, so the caller falls back to Default", () => {
  for (const raw of [null, 3, "x", {}, { grid: {} }, { grid: { root: null }, panels: {} }, dock({ type: "branch", data: [leaf("g", ["nope"])], size: 1 }, [])]) {
    assert.equal(validateDock(raw, KNOWN).dock, null, JSON.stringify(raw));
  }
});

test("a root that is a single leaf is wrapped in a branch", () => {
  const r = validateDock(dock(leaf("g1", ["explorer"]), ["explorer"]), KNOWN);
  assert.equal(r.dock!.grid.root.type, "branch");
});

test("floating groups are dropped; pop-outs keep only panels placed nowhere else", () => {
  const d: any = dock({ type: "branch", data: [leaf("g1", ["explorer"])], size: 600 }, ["explorer", "map", "timeline", "text"]);
  d.floatingGroups = [{ data: leaf("f", ["text"]).data, position: {} }];
  d.popoutGroups = [
    { data: leaf("p", ["map", "loom"]).data, url: "https://elsewhere.example/x.html", position: { left: 10, top: 20, width: 800, height: 600 } },
    { data: leaf("q", ["explorer"]).data, position: null },
    { grid: { root: { type: "branch", data: [leaf("r", ["timeline"]), leaf("s", ["map"])], size: 1 }, width: 1, height: 1, orientation: "HORIZONTAL" }, position: "nonsense" },
  ];
  const r = validateDock(d, KNOWN);
  assert.equal((r.dock as any).floatingGroups, undefined);
  const pg = (r.dock as any).popoutGroups;
  assert.equal(pg.length, 1, "the Explorer is already in the grid, and the grid pop-out repeats the Map");
  assert.deepEqual(pg[0].data.views, ["map"]);
  assert.equal(pg[0].url, "/popout.html", "always our own page");
  assert.deepEqual(pg[0].position, { left: 10, top: 20, width: 800, height: 600 });
  assert.deepEqual(Object.keys(r.dock!.panels).sort(), ["explorer", "map"], "panels in no group are dropped");
  assert.deepEqual(popoutPanels(r.dock!), [{ views: ["map"], position: { left: 10, top: 20, width: 800, height: 600 } }]);
});

test("a pop-out is clamped to the screens that are there", () => {
  const main = { left: 0, top: 0, width: 1920, height: 1040 }, right = { left: 1920, top: 0, width: 1280, height: 984 };
  const onRight = { left: 2000, top: 100, width: 900, height: 700 };
  assert.deepEqual(clampBox(onRight, [main, right]), onRight, "on a screen: unchanged");
  assert.deepEqual(clampBox(onRight, [main]), { left: 510, top: 170, width: 900, height: 700 }, "its screen is gone: centred on the first");
  assert.deepEqual(clampBox({ left: 1500, top: 900, width: 900, height: 700 }, [main, right]), { left: 1920, top: 284, width: 900, height: 700 }, "title bar on the right screen, hanging off it: pulled into that screen");
  assert.deepEqual(clampBox({ left: 100, top: 50, width: 3000, height: 2000 }, [main]), { left: 0, top: 0, width: 1920, height: 1040 }, "too big: shrunk to the screen");
  assert.deepEqual(clampBox(onRight, []), onRight, "no screens known: left alone");
});

const branch = (data: unknown[], size = 600) => ({ type: "branch", data, size });
// Explorer over Inspector | Map, Timeline (tabs) | Features
const nested = () => ({
  ...dock(branch([branch([leaf("1", ["explorer"], "explorer", 300), leaf("2", ["inspector"], "inspector", 300)], 200), leaf("3", ["map", "timeline"], "timeline", 500), leaf("4", ["features"], "features", 300)]),
    ["explorer", "inspector", "map", "timeline", "features"]),
  activeGroup: "3",
});

test("the arrangement key ignores sizes and the tab in front, not order or splits", () => {
  const a = nested() as any;
  assert.equal(arrangementKey(a), "(([explorer]/[inspector])|[map,timeline]|[features])");
  const b = nested() as any; b.grid.root.data[1].size = 123; b.grid.root.data[1].data.activeView = "map";
  assert.equal(arrangementKey(b), arrangementKey(a));
  const c = nested() as any; c.grid.root.data[1].data.views = ["timeline", "map"];
  assert.notEqual(arrangementKey(c), arrangementKey(a));
  // a branch with one child is the same as the child
  const d = dock(branch([branch([branch([leaf("1", ["explorer"]), leaf("2", ["map"])])])]), ["explorer", "map"]) as any;
  assert.equal(arrangementKey(d), "([explorer]|[map])");
});

test("a saved dock becomes placement steps, outer splits first", () => {
  const b = dockToBuiltin(nested() as any, "user:x", "x");
  assert.deepEqual(b.slots.map((s) => [s.kind, s.ref, s.dir]), [
    ["explorer", undefined, undefined],
    ["map", "explorer", "right"],
    ["features", "map", "right"],
    ["inspector", "explorer", "below"],
    ["timeline", "map", "within"],
  ]);
  const ex = b.slots[0], map = b.slots[1], insp = b.slots[3];
  assert.equal(Math.round(ex.width!(2000)), 400, "200 of 1000 px, scaled to the dock's width");
  assert.equal(Math.round(map.width!(1000)), 500);
  assert.equal(b.slots[2].width, undefined, "the last column takes what's left");
  assert.equal(ex.height, 0.5, "the Explorer's row is 300 of 600");
  assert.equal(insp.height, undefined);
  assert.deepEqual(b.active, ["timeline", "timeline"], "the multi-tab group's front tab, and the focused group's last");
  // every ref was placed before
  const seen = new Set<string>();
  for (const s of b.slots) { if (s.ref) assert.ok(seen.has(s.ref)); seen.add(s.kind); }
});

test("names: built-ins are refused, existing ones found whatever the case", () => {
  const lib = { Writing: {} as NamedLayout };
  assert.ok(nameProblem("  ", lib).error);
  assert.ok(nameProblem("map", lib).error);
  assert.ok(nameProblem("Map + Timeline", lib).error);
  assert.ok(nameProblem("default", lib).error);
  assert.deepEqual(nameProblem("writing", lib), { name: "Writing", exists: true });
  assert.deepEqual(nameProblem("  Table   night ", lib), { name: "Table night" });
  assert.deepEqual(sortedLayouts({ b: {} as NamedLayout, A: {} as NamedLayout, c: {} as NamedLayout }), ["A", "b", "c"]);
});

test("a layout file round-trips, and unknown panels are left out", () => {
  const l: NamedLayout = { version: 1, name: "Writing", dock: nested() as any, closed: { locality: { tabWith: "inspector" } } };
  const back = parseLayoutFile(layoutFile(l), KNOWN);
  assert.equal(back.error, undefined);
  assert.equal(back.layout!.name, "Writing");
  assert.equal(arrangementKey(back.layout!.dock), arrangementKey(l.dock));
  assert.deepEqual(back.layout!.closed, l.closed);
  const future = JSON.parse(layoutFile(l));
  future.dock.panels.loom = { id: "loom", contentComponent: "loom", title: "Loom" };
  future.dock.grid.root.data[1].data.views.push("loom");
  future.closed.loom = { tabWith: "map" };
  const f = parseLayoutFile(JSON.stringify(future), KNOWN);
  assert.deepEqual(f.dropped, ["loom"]);
  assert.ok(!kindsIn(f.layout!.dock).includes("loom"));
  assert.equal(f.layout!.closed.loom, undefined);
  assert.ok(parseLayoutFile("{nope", KNOWN).error);
  assert.ok(parseLayoutFile(JSON.stringify({ format: "other" }), KNOWN).error);
  assert.ok(parseLayoutFile(JSON.stringify({ ...future, version: 2 }), KNOWN).error);
});

test("second panels of a kind: their id names the kind, and their own state goes with a layout", () => {
  assert.equal(kindOf("inspector"), "inspector");
  assert.equal(kindOf("inspector:2"), "inspector");
  assert.equal(kindOf("map:p1x"), "map");
  const d = dock({ type: "branch", data: [leaf("g1", ["explorer"]), leaf("g2", ["map", "map:p1"]), leaf("g3", ["inspector", "inspector:2"])], size: 600 }, ["explorer", "map", "map:p1", "inspector"]);
  (d.panels as Record<string, unknown>)["map:p1"] = panel("map:p1", "map");
  (d.panels as Record<string, unknown>)["inspector:2"] = { ...panel("inspector:2", "inspector"), params: { note: "Places/Aldor.md" } };
  // an id that claims another kind's prefix is not trusted
  (d.panels as Record<string, unknown>)["map:bad"] = panel("map:bad", "inspector");
  (d.grid.root as { data: { data: { views: string[] } }[] }).data[2].data.views.push("map:bad");
  const r = validateDock(d, KNOWN);
  assert.ok(r.dock);
  assert.deepEqual(Object.keys(r.dock!.panels).sort(), ["explorer", "inspector", "inspector:2", "map", "map:p1"]);
  assert.deepEqual(r.dropped, ["inspector"]);
  const b = dockToBuiltin(r.dock!, "x", "X");
  assert.deepEqual(b.slots.find((s) => s.kind === "inspector:2")?.params, { note: "Places/Aldor.md" });
  assert.equal(b.slots.find((s) => s.kind === "map:p1")?.ref, "map");
  assert.equal(b.slots.find((s) => s.kind === "map")?.params, undefined);
});

test("a tool's panel opened as a tab isn't a change to the layout; one moved out is", () => {
  const was = "([explorer]|[map]|[inspector])";
  assert.ok(sameArrangement("([explorer]|[map]|[inspector,features,locality])", was));
  assert.ok(!sameArrangement("([explorer]|[map]|[inspector]|[features])", was));
  assert.ok(!sameArrangement("([explorer]|[map,table]|[inspector])", was));
  for (const b of BUILTINS) assert.ok(!b.slots.some((s) => TOOL_PANELS.includes(s.kind)), b.id);
});
