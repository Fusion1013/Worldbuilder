import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTINS, fromOldView, kindsIn, validateDock } from "./layouts.ts";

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

test("floating and pop-out groups are not carried over", () => {
  const d: any = dock({ type: "branch", data: [leaf("g1", ["explorer"])], size: 600 }, ["explorer"]);
  d.floatingGroups = [{ data: leaf("f", ["map"]).data, position: {} }];
  d.popoutGroups = [{ data: leaf("p", ["map"]).data }];
  const r = validateDock(d, KNOWN);
  assert.equal((r.dock as any).floatingGroups, undefined);
  assert.equal((r.dock as any).popoutGroups, undefined);
});
