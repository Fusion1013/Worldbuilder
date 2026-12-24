import { test } from "node:test";
import assert from "node:assert/strict";
import { Vault, MemoryFileService } from "@worldbuilder/core";
import { filterChips, isQuery, readFilter } from "../filter.ts";
import type { FilterState } from "../FilterBar.tsx";
import { findCommands, type Command } from "./findCommands.ts";

const NONE: FilterState = { types: [], tags: [], regions: [], text: "", advanced: "", mode: "hide", useMapDefault: true, hideSecret: false };

test("the filter's one box: words look in the text, the rest is a query", async () => {
  const vault = new Vault(new MemoryFileService({ "A.md": "---\ntype: city\n---\n" }));
  await vault.load();
  assert.deepEqual(readFilter(vault, " harbour "), { text: "harbour" });
  assert.deepEqual(readFilter(vault, "Salt-Coast"), { text: "Salt-Coast" });
  assert.deepEqual(readFilter(vault, "old river port"), { query: "old river port" });
  assert.deepEqual(readFilter(vault, "population >= 10000 and not secret"), { query: "population >= 10000 and not secret" });
  assert.deepEqual([isQuery("old river port"), isQuery("has ruler"), isQuery("port")], [false, true, false]);
  assert.deepEqual(readFilter(vault, "tag:port"), { query: "tag:port" });
  assert.ok("error" in readFilter(vault, "population >="));
  assert.deepEqual(readFilter(vault, ""), { text: "" });
});

test("each filter that is on is a chip, and taking it away leaves the others", () => {
  assert.deepEqual(filterChips(NONE), []);
  const f: FilterState = { ...NONE, types: ["city", "town", "village"], text: "salt", hideSecret: true };
  const chips = filterChips(f, "type = city");
  assert.deepEqual(chips.map((c) => c.label), ["3 types", "“salt”", "no GM-only", "this map's filter"]);
  assert.deepEqual(filterChips({ ...f, ...chips[1].off }, "type = city").map((c) => c.key), ["types", "secret", "map"]);
  assert.deepEqual(chips.reduce((x, c) => filterChips({ ...f, ...Object.assign({}, ...chips.map((y) => y.off)) }, "type = city"), chips), []);
});

test("commands are found by any of their words, those that start with them first", () => {
  const run = () => {};
  const list: Command[] = [
    { id: "a", group: "Map", label: "Links on the map", run }, { id: "b", group: "Panels", label: "Map", about: "Places", run },
    { id: "c", group: "Map", label: "Map panes: Grid", run }, { id: "d", group: "World", label: "Types…", run }, { id: "e", group: "Map", label: "Move the map", keys: "Space+drag" },
  ];
  assert.deepEqual(findCommands(list, "map").map((c) => c.id), ["b", "c", "a"]);
  assert.deepEqual(findCommands(list, "grid map").map((c) => c.id), ["c"]);
  assert.equal(findCommands(list, "").length, 4, "what only has keys can't be run");
});
