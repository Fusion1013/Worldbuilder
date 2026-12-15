import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { NodeFileService } from "../src/node-file-service.ts";
import { bodyLinks, LinkResolver } from "../src/links.ts";
import { newNoteText } from "../src/mutations.ts";

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

const VARN = `---
type: city
space: world
coords: [1203.5, 884.2] # world km
ruler: "[[Queen Isra]]"
---
# Varn

Port on the [[Grey Coast|coast]]. See ![[map.png]] and [[Aldor#History]].
\`[[not a link]]\`
%% [[hidden link]] %%
\`\`\`
[[in code]]
\`\`\`
#port
`;

function setup(extra: Record<string, string> = {}) {
  const fs = new MemoryFileService({
    "Places/Varn.md": VARN,
    "Places/Aldor.md": "---\ntype: region\n---\n# Aldor\nCapital: [[Varn]]\n",
    "People/Queen Isra.md": "---\ntype: character\ncoords: [1, 2]\nspace: varn\n---\nRules [[Varn]].\n",
    "Grey Coast.md": "No frontmatter. Bad coords below.\n",
    "Broken.md": "---\ntype: city\ncoords: [1, two]\n---\n",
    "Invalid.md": "---\ntype: \"unclosed\n---\nbody\n",
    ...extra,
  });
  const vault = new Vault(fs);
  return { fs, vault };
}

test("links: body links skip code, inline code and comments; aliases and headings are split off", () => {
  const links = bodyLinks(VARN.split("---\n").slice(2).join("---\n"));
  assert.deepEqual(links.map((l) => [l.target, l.display, l.heading, l.embed]), [
    ["Grey Coast", "coast", undefined, false], ["map.png", undefined, undefined, true], ["Aldor", undefined, "History", false],
  ]);
});

test("links: resolution by path or file name, shortest path wins", () => {
  const r = new LinkResolver(["A/Varn.md", "Varn.md", "B/C/Varn.md", "Places/Aldor.md"]);
  assert.equal(r.resolve("Varn"), "Varn.md");
  assert.equal(r.resolve("varn"), "Varn.md");
  assert.equal(r.resolve("B/C/Varn"), "B/C/Varn.md");
  assert.equal(r.resolve("C/Varn"), "B/C/Varn.md");
  assert.equal(r.resolve("Aldor"), "Places/Aldor.md");
  assert.equal(r.resolve("Nowhere"), undefined);
});

test("index: types, places, tags, backlinks, spaces, invalid notes", async () => {
  const { vault } = setup();
  await vault.load();
  const varn = vault.get("Places/Varn.md")!;
  assert.equal(varn.type, "city");
  assert.deepEqual(varn.place, { space: "world", x: 1203.5, y: 884.2 });
  assert.deepEqual(varn.tags, ["port"]);
  assert.deepEqual(vault.backlinks("Places/Varn.md").map((n) => n.path).sort(), ["People/Queen Isra.md", "Places/Aldor.md"]);
  assert.deepEqual(vault.backlinks("Grey Coast.md").map((n) => n.path), ["Places/Varn.md"]);
  assert.deepEqual(vault.spaces(), ["varn", "world"]);
  assert.equal(vault.get("Broken.md")!.placeError?.includes("two numbers"), true);
  assert.equal(vault.get("Invalid.md")!.errors.length > 0, true);
  assert.equal(vault.get("Grey Coast.md")!.type, "note");
});

test("moving a marker writes only the coords line, and our own write isn't reported as external", async () => {
  const { fs, vault } = setup();
  await vault.load();
  const events: string[] = [];
  vault.subscribe((c) => events.push(c.source));
  vault.watch();
  const r = await vault.apply("Move Varn", [{ kind: "setProperty", path: "Places/Varn.md", key: "coords", value: [1300, 900.5] }]);
  assert.ok(r.ok);
  await tick(20);
  assert.equal(fs.files.get("Places/Varn.md"), VARN.replace("[1203.5, 884.2]", "[1300, 900.5]"));
  assert.deepEqual(vault.get("Places/Varn.md")!.place, { space: "world", x: 1300, y: 900.5 });
  assert.deepEqual(events, ["local"]);                 // no "external" echo
});

test("external edits (Obsidian) update the index; unchanged touches are ignored", async () => {
  const { fs, vault } = setup();
  await vault.load();
  vault.watch();
  const events: string[][] = [];
  vault.subscribe((c) => events.push([c.source, ...c.changed, ...c.removed]));
  fs.externalWrite("Places/Varn.md", VARN.replace("[1203.5, 884.2]", "[5, 6]"));
  await tick(20);
  assert.deepEqual(vault.get("Places/Varn.md")!.place, { space: "world", x: 5, y: 6 });
  fs.externalWrite("Places/Varn.md", fs.files.get("Places/Varn.md")!);   // same content
  await tick(20);
  fs.externalWrite("New.md", "---\ntype: town\ncoords: [7, 8]\n---\n");
  fs.externalDelete("Places/Aldor.md");
  fs.externalRename("Grey Coast.md", "Coast/Grey Coast.md");
  await tick(20);
  assert.ok(vault.get("New.md"));
  assert.equal(vault.get("Places/Aldor.md"), undefined);
  assert.ok(vault.get("Coast/Grey Coast.md") && !vault.get("Grey Coast.md"));
  assert.deepEqual(vault.backlinks("Coast/Grey Coast.md").map((n) => n.path), ["Places/Varn.md"]);   // links follow by name
  assert.deepEqual(events[0], ["external", "Places/Varn.md"]);
  assert.equal(events.length, 4);
});

test("a write that races an external edit is replayed on the new content, not lost", async () => {
  const { fs, vault } = setup();
  await vault.load();
  // Obsidian changes the ruler; our index hasn't seen it yet (no watch running)
  fs.externalWrite("Places/Varn.md", VARN.replace("Queen Isra", "King Aldric"));
  const r = await vault.apply("Move Varn", [{ kind: "setProperty", path: "Places/Varn.md", key: "coords", value: [1, 1] }]);
  assert.ok(r.ok);
  const text = fs.files.get("Places/Varn.md")!;
  assert.match(text, /ruler: "\[\[King Aldric\]\]"/);   // their change kept
  assert.match(text, /coords: \[1, 1\]/);                // ours applied
});

test("body edits are refused if the body changed elsewhere meanwhile", async () => {
  const { fs, vault } = setup();
  await vault.load();
  const before = vault.get("Places/Aldor.md")!;
  const baseBody = "# Aldor\nCapital: [[Varn]]\n";
  fs.externalWrite("Places/Aldor.md", before.text.replace("Capital", "Seat"));
  const r = await vault.apply("Edit", [{ kind: "setBody", path: "Places/Aldor.md", body: "# Aldor\nNew text\n", baseBody }]);
  assert.equal(r.ok, false);
  assert.match(fs.files.get("Places/Aldor.md")!, /Seat/);
});

test("undo and redo restore exact bytes; undo is refused if the file changed elsewhere", async () => {
  const { fs, vault } = setup();
  await vault.load();
  await vault.apply("Move Varn", [{ kind: "setProperty", path: "Places/Varn.md", key: "coords", value: [9, 9] }]);
  await vault.apply("Create Thessa", [{ kind: "create", path: "Places/Thessa.md", text: newNoteText({ type: "city", space: "world", coords: [10, 20] }, "# Thessa\n") }]);
  assert.equal(fs.files.get("Places/Thessa.md"), "---\ntype: city\nspace: world\ncoords: [10, 20]\n---\n# Thessa\n");
  assert.equal(vault.undoLabel(), "Create Thessa");
  assert.ok((await vault.undo()).ok);
  assert.equal(fs.files.has("Places/Thessa.md"), false);
  assert.equal(fs.trashed.at(-1)?.path, "Places/Thessa.md");
  assert.ok((await vault.undo()).ok);
  assert.equal(fs.files.get("Places/Varn.md"), VARN);
  assert.ok((await vault.redo()).ok);
  assert.match(fs.files.get("Places/Varn.md")!, /coords: \[9, 9\]/);
  // someone edits Varn in Obsidian: undoing the move must not clobber their edit
  fs.externalWrite("Places/Varn.md", fs.files.get("Places/Varn.md")! + "\nAdded in Obsidian.\n");
  const r = await vault.undo();
  assert.equal(r.ok, false);
  assert.match(fs.files.get("Places/Varn.md")!, /Added in Obsidian/);
  // the stale step is dropped, so it doesn't block older ones
  assert.equal(vault.canUndo(), false);
});

test("a stale undo step doesn't block the steps behind it", async () => {
  const { fs, vault } = setup();
  await vault.load();
  await vault.apply("Set ruler", [{ kind: "setProperty", path: "Places/Aldor.md", key: "ruler", value: "[[Queen Isra]]" }]);
  await vault.apply("Move Varn", [{ kind: "setProperty", path: "Places/Varn.md", key: "coords", value: [9, 9] }]);
  fs.externalWrite("Places/Varn.md", "changed in Obsidian\n");
  assert.equal((await vault.undo()).ok, false);      // Move Varn: refused and dropped
  assert.equal(vault.undoLabel(), "Set ruler");
  assert.ok((await vault.undo()).ok);
  assert.equal(fs.files.get("Places/Aldor.md"), "---\ntype: region\n---\n# Aldor\nCapital: [[Varn]]\n");
});

test("several mutations in one step are all-or-nothing", async () => {
  const { fs, vault } = setup();
  await vault.load();
  const r = await vault.apply("Two things", [
    { kind: "setProperty", path: "Places/Varn.md", key: "coords", value: [2, 2] },
    { kind: "setProperty", path: "Invalid.md", key: "type", value: "town" },   // refused: invalid YAML
  ]);
  assert.equal(r.ok, false);
  assert.equal(fs.files.get("Places/Varn.md"), VARN);    // first change rolled back
  assert.equal(vault.canUndo(), false);
});

test("no-op edits never write", async () => {
  const { fs, vault } = setup();
  await vault.load();
  const w = fs.writes;
  await vault.apply("Same", [{ kind: "setProperty", path: "Places/Varn.md", key: "coords", value: [1203.5, 884.2] }]);
  assert.equal(fs.writes, w);
  assert.equal(vault.canUndo(), false);
});

test("NodeFileService: CAS, atomic write, trash, path safety, dot-folders skipped, watching", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-vault-"));
  try {
    mkdirSync(join(root, "Places")); mkdirSync(join(root, ".obsidian")); mkdirSync(join(root, "_worldbuilder"));
    writeFileSync(join(root, "Places", "Varn.md"), VARN);
    writeFileSync(join(root, ".obsidian", "x.md"), "ignored");
    writeFileSync(join(root, "_worldbuilder", "config.yaml"), "default-space: world\n");
    const fs = new NodeFileService(root);
    assert.deepEqual((await fs.list()).map((e) => e.path).sort(), ["Places/Varn.md", "_worldbuilder/config.yaml"], "dot-folders skipped, settings folder listed");
    const c = (await fs.read("Places/Varn.md"))!;
    assert.equal((await fs.write("Places/Varn.md", "x", "wrong")).ok, false);
    assert.equal((await fs.write("Places/New.md", "x", "something")).ok, false);
    const w = await fs.write("Places/Varn.md", "changed", c.hash);
    assert.ok(w.ok);
    assert.equal(readFileSync(join(root, "Places", "Varn.md"), "utf8"), "changed");
    assert.equal(existsSync(join(root, "Places", "Varn.md.wbtmp")), false);
    assert.throws(() => fs.abs("../outside.md"));
    const seen: string[] = [];
    const stop = fs.watch((p) => seen.push(...p));
    await tick(50);
    writeFileSync(join(root, "Places", "Other.md"), "hello");
    await tick(400);
    stop();
    assert.ok(seen.includes("Places/Other.md"), JSON.stringify(seen));
    const t = await fs.trash("Places/Other.md");
    assert.ok(t.ok);
    assert.ok(existsSync(join(root, ".trash", "Other.md")));
    // a full Vault on disk
    const vault = new Vault(fs);
    await vault.load();
    assert.equal(vault.notes.size, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a tags string with commas or spaces is several tags, as in Obsidian", async () => {
  const { parseNoteRecord } = await import("../src/note.ts");
  const r = parseNoteRecord("a.md", "---\ntags: person, alive, saxum_council\n---\n", "h", { defaultSpace: "world" });
  assert.deepEqual(r.tags, ["person", "alive", "saxum_council"]);
  const s = parseNoteRecord("b.md", "---\ntags: \"#city/major dwarf\"\n---\n", "h", { defaultSpace: "world" });
  assert.deepEqual(s.tags, ["city/major", "dwarf"]);
  const l = parseNoteRecord("c.md", "---\ntags:\n  - one\n  - two\n---\n", "h", { defaultSpace: "world" });
  assert.deepEqual(l.tags, ["one", "two"]);
});

test("notes in Obsidian's templates folder are templates: plain notes even with type and coords", async () => {
  const files = {
    ".obsidian/templates.json": JSON.stringify({ folder: "Templates/Notes/" }),
    "Templates/Notes/City.md": "---\ntype: city\ncoords: [1, 2]\n---\n# <% tp.file.title %>\n",
    "Templates/Other.md": "---\ntype: city\n---\n",
    "Places/Varn.md": "---\ntype: city\ncoords: [3, 4]\n---\n",
  };
  const v = new Vault(new MemoryFileService({ ...files }));
  await v.load();
  assert.equal(v.templatesFolder, "Templates/Notes");
  assert.equal(v.get("Templates/Notes/City.md")!.type, "note");
  assert.equal(v.get("Templates/Notes/City.md")!.place, undefined);
  assert.equal(v.get("Templates/Other.md")!.type, "city", "outside the configured folder");
  assert.equal(v.get("Places/Varn.md")!.type, "city");
  const d = new Vault(new MemoryFileService({ "Templates/City.md": "---\ntype: city\n---\n" }));
  await d.load();
  assert.equal(d.get("Templates/City.md")!.type, "note", "Templates is the default folder");
});
