// New types: asked for by name, never made by a slip of the keyboard (docs/UX-REVIEW-2.md §2.3).
import assert from "node:assert/strict";
import { test } from "node:test";
import { closestWord, folderFor, folderForNew, newTypeMutations, typeNameOf } from "../src/index.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { Vault } from "../src/vault.ts";

test("a mistyped type is close to the one that was meant", () => {
  const types = ["character", "city", "event", "place"];
  assert.equal(closestWord("charactr", types), "character");
  assert.equal(closestWord("Character", types), "character");
  assert.equal(closestWord("spaceship", types), undefined);
});

test("a type's name is what its file can be called", () => {
  assert.equal(typeNameOf(" Sea Monster "), "sea-monster");
  assert.equal(typeNameOf("a/b"), undefined);
  assert.equal(typeNameOf("  "), undefined);
});

test("a new note goes in the folder that holds its type, subfolders counted, unless a note is near", async () => {
  const c = "---\ntype: character\n---\n";
  const vault = new Vault(new MemoryFileService({ "People/A.md": c, "People/House/B.md": c, "People/House/C.md": c, "West/People/D.md": c, "Inn.md": "x", "Stray.md": c }));
  await vault.load();
  assert.equal(folderFor(vault, "character"), "People");
  assert.equal(folderFor(vault, "character", ["People/House/B.md"]), "People/House");
  assert.equal(folderFor(vault, "character", ["West/Town.md"]), "West/People");
  assert.equal(folderFor(vault, "dragon"), "");
});

test("a plain note goes beside the open one, never into a GM folder by itself", async () => {
  const vault = new Vault(new MemoryFileService({ "Env/A.md": "x", "Env/B.md": "x", "Places/Inn.md": "---\ntype: city\n---\n", "GM/Plot.md": "x", "_worldbuilder/config.yaml": "secret-folders: [GM]\n" }));
  await vault.load();
  assert.equal(folderForNew(vault, "note"), "");
  assert.equal(folderForNew(vault, "note", "Places/Inn.md"), "Places");
  assert.equal(folderForNew(vault, "note", "GM/Plot.md"), "");
  assert.equal(folderForNew(vault, "note", "GM/Plot.md", true), "GM");
  assert.equal(folderForNew(vault, "city", "Env/A.md"), "Places");
});

test("making a type writes its file once, and undo takes it away with the note", async () => {
  const vault = new Vault(new MemoryFileService({ "A.md": "---\ntype: city\n---\n" }));
  await vault.load();
  const ms = newTypeMutations(vault, "sea-monster");
  assert.equal(ms.length, 1);
  const r = await vault.apply("Create Kraken", [...ms, { kind: "create", path: "Kraken.md", text: "---\ntype: sea-monster\n---\n" }]);
  assert.ok(r.ok);
  assert.ok(vault.schemas.has("sea-monster"));
  assert.equal(vault.schemas.resolve("sea-monster")?.errors.length, 0);
  assert.deepEqual(newTypeMutations(vault, "sea-monster"), []);
  await vault.undo();
  assert.equal(vault.schemas.has("sea-monster"), false);
  assert.equal(vault.get("Kraken.md"), undefined);
});
