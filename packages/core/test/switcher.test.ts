// The quick switcher's order: how lately a note was opened and how linked it is, not how short its name is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { Vault } from "../src/vault.ts";
import { quickSwitch, startNotes, type SwitcherRank } from "../src/search.ts";
import { isTemplate } from "../src/workbench/settings.ts";
import { linkCounts } from "../src/workbench/unfinished.ts";

const open = async () => {
  const v = new Vault(new MemoryFileService({
    "Maps/Havdal - Map.md": "---\ntype: map\nspace: havdal\n---\n",
    "Places/Havdal, City of Pearls.md": "---\ntype: city\n---\n",
    "Places/Old Havdal.md": "---\ntype: city\n---\n",
    "People/Ana.md": "---\ntype: character\n---\nFrom [[Havdal, City of Pearls]].\n",
    "People/Bo.md": "---\ntype: character\n---\nFrom [[Havdal, City of Pearls]], knows [[Ana]].\n",
    "Templates/City.md": "---\ntype: city\n---\n",
  }));
  await v.load();
  return v;
};
const rankOf = (v: Vault, recent: string[] = []): SwitcherRank => ({ recent, links: linkCounts(v), low: (n) => v.schemas.isA(n.type, "map") || isTemplate(v, n) });
const names = (v: Vault, q: string, r?: SwitcherRank) => quickSwitch(v.notes.values(), q, 10, r).map((h) => h.note.title);

test("a map with a shorter name doesn't come before the place", async () => {
  const v = await open();
  assert.equal(names(v, "havdal")[0], "Havdal - Map", "by length alone");
  assert.deepEqual(names(v, "havdal", rankOf(v)), ["Havdal, City of Pearls", "Old Havdal", "Havdal - Map"]);
});

test("a note opened lately comes first among good matches, but the whole name still wins", async () => {
  const v = await open();
  assert.equal(names(v, "havdal", rankOf(v, ["Places/Old Havdal.md"]))[0], "Old Havdal");
  assert.equal(names(v, "havdal - map", rankOf(v, ["Places/Old Havdal.md"]))[0], "Havdal - Map");
});

test("a low rank is still a match", async () => {
  const v = await open();
  assert.deepEqual(names(v, "hdlmp", rankOf(v)), ["Havdal - Map"]);
});

test("nothing typed: lately opened, then the most linked, without maps and templates", async () => {
  const v = await open();
  const s = startNotes(v.notes.values(), rankOf(v, ["People/Bo.md", "Gone.md"]), 3);
  assert.deepEqual(s.recent.map((n) => n.title), ["Bo"]);
  assert.deepEqual(s.linked.map((n) => n.title), ["Havdal, City of Pearls", "Ana"]);
});
