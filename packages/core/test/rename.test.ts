import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { moveFolder, moveNote, moveNotes, movedPath, renamedPath } from "../src/rename.ts";
import { Vault, type VaultChange } from "../src/vault.ts";

const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const FILES: Record<string, string> = {
  "Places/Varn.md": "---\ntype: city\n---\n# Varn\n\nSee [[Varn#History]] and [[Aldor]].\n",
  "Places/Aldor.md": "---\ntype: region\ncapital: \"[[Varn]]\"   # the seat\ncapital@0900: '[[Varn|the port]]'\ntwins:\n  - \"[[Varn]]\"\n  - \"[[Mill]]\"\n---\n# Aldor\n[[varn]] | [[Places/Varn#Docks|docks]] | [[Varn\\|x]] | ![[Varn]] | [port](Places/Varn.md#Docks) | [[Varna]]\n%% [[Varn]] %%\n",
  "Places/Mill.md": "# Mill\n",
  "Other/Deep/Mill.md": "# Mill\n",
  "People/Isra.md": "Lives at [[Mill]].\n",
  "Crlf.md": "---\r\nat: \"[[Varn]]\"\r\n---\r\n[[Varn]]\r\n",
  "GM/Plot.md": "Secret.\n",
  "Boards/b.board.json": "{\n  \"pins\": {\n    \"Places/Varn.md\": [1, 2],\n    \"?Places/Varn.md#child 1\": [3, 4],\n    \"Old Places/Varn.md\": [5, 6]\n  }\n}\n",
  "History/w.scenario.json": "{\"note\":\"[[Varn]]\",\"at\":[[1,2],[3,4]]}",
  "_worldbuilder/config.yaml": "secret-folders: [GM]\nspaces:\n  world: {}\n  varn:\n    parent: world\n    anchor: '[[Varn]]' # here\n",
  "_worldbuilder/types/city.yaml": "name: city\ntemplate: \"Places/Varn.md\"\n",
};
async function open(files = FILES) {
  const fs = new MemoryFileService(files), vault = new Vault(fs);
  await vault.load(); vault.watch();
  const go = async (from: string, to: string) => {
    const r = moveNote(vault, from, to);
    if (typeof r === "string") throw new Error(r);
    const a = await vault.apply("move", r.mutations, { from, to });
    assert.ok(a.ok, a.ok ? "" : a.error);
    return r;
  };
  return { fs, vault, go };
}

test("a rename takes every link along, keeps the rest byte for byte, and undoes as one step", async () => {
  const { fs, vault, go } = await open();
  await go("Places/Varn.md", renamedPath("Places/Varn.md", "Isra's Port"));
  assert.equal(fs.files.has("Places/Varn.md"), false);
  assert.equal(fs.files.get("Places/Isra's Port.md"), "---\ntype: city\n---\n# Isra's Port\n\nSee [[Isra's Port#History]] and [[Aldor]].\n");
  const a = fs.files.get("Places/Aldor.md")!;
  assert.ok(a.includes("capital: \"[[Isra's Port]]\"   # the seat"));
  assert.ok(a.includes("[[Isra's Port]] | [[Places/Isra's Port#Docks|docks]] | [[Isra's Port\\|x]] | ![[Isra's Port]] | [port](Places/Isra's%20Port.md#Docks) | [[Varna]]\n%% [[Isra's Port]] %%"));
  const d = vault.get("Places/Aldor.md")!;
  assert.deepEqual(d.errors, []);
  assert.equal(d.data["capital@0900"], "[[Isra's Port|the port]]");
  assert.deepEqual(d.data.twins, ["[[Isra's Port]]", "[[Mill]]"]);
  assert.equal(fs.files.get("Crlf.md"), "---\r\nat: \"[[Isra's Port]]\"\r\n---\r\n[[Isra's Port]]\r\n");
  const b = JSON.parse(fs.files.get("Boards/b.board.json")!).pins;
  assert.deepEqual(Object.keys(b), ["Places/Isra's Port.md", "?Places/Isra's Port.md#child 1", "Old Places/Varn.md"]);
  assert.equal(fs.files.get("History/w.scenario.json"), "{\"note\":\"[[Isra's Port]]\",\"at\":[[1,2],[3,4]]}");
  assert.equal(vault.anchorNote("varn")?.path, "Places/Isra's Port.md");
  assert.ok(fs.files.get("_worldbuilder/types/city.yaml")!.includes("template: \"Places/Isra's Port.md\""));
  await tick();
  assert.ok((await vault.undo()).ok);
  assert.deepEqual(Object.fromEntries([...fs.files].sort()), Object.fromEntries(Object.entries(FILES).sort()));
  assert.ok((await vault.redo()).ok);
  assert.ok(vault.get("Places/Isra's Port.md"));
});

test("a move leaves links that still work, and keeps links to a note of the same name apart", async () => {
  const { fs, go } = await open();
  await go("Places/Varn.md", movedPath("Places/Varn.md", "Cities/North"));
  assert.ok(fs.files.get("Places/Aldor.md")!.includes("[[varn]] | [[North/Varn#Docks|docks]]"));
  // [[Mill]] is Places/Mill (the shorter path) until it is the deeper one
  await go("Places/Mill.md", movedPath("Places/Mill.md", "Z/Y/X"));
  assert.equal(fs.files.get("People/Isra.md"), "Lives at [[X/Mill]].\n");
  await go("Z/Y/X/Mill.md", "Mill.md");
  assert.equal(fs.files.get("People/Isra.md"), "Lives at [[Mill]].\n");
});

test("changing only the letter case works, and leaves one note", async () => {
  const { vault, go } = await open();
  const seen: VaultChange[] = [];
  vault.subscribe((c) => seen.push(c));
  await go("Places/Varn.md", "Places/VARN.md");
  await tick();
  assert.equal([...vault.notes.keys()].filter((p) => p.toLowerCase() === "places/varn.md").join(), "Places/VARN.md");
  assert.deepEqual(seen.filter((c) => c.moved).map((c) => c.moved), [{ from: "Places/Varn.md", to: "Places/VARN.md" }]);
});

test("a move is reported once, both ways", async () => {
  const { vault, go } = await open();
  const seen: unknown[] = []; let all = 0;
  vault.subscribe((c) => { all++; if (c.moved) { assert.ok(vault.get(c.moved.to)); assert.equal(vault.get(c.moved.from), undefined); seen.push(c.moved.to); } });
  await go("Places/Varn.md", "Varn.md");
  assert.equal(all, 1, "one change, however many files");
  await vault.undo();
  assert.deepEqual(seen, ["Varn.md", "Places/Varn.md"]);
});

test("names and folders that can't be used are refused, and secrecy changes are told", async () => {
  const { vault } = await open();
  const to = (p: string) => moveNote(vault, "Places/Varn.md", p);
  assert.match(to("Places/aldor.md") as string, /already a note Places\/Aldor/);
  assert.match(to("Places/a:b.md") as string, /can't contain/);
  assert.match(to("Places/.md") as string, /Give it a name/);
  assert.match(to("Places/end..md") as string, /dot/);
  assert.match(to("_worldbuilder/Varn.md") as string, /can't be kept/);
  assert.equal((to("GM/Varn.md") as { secrecy?: string }).secrecy, "hidden");
  assert.equal((moveNote(vault, "GM/Plot.md", "Plot.md") as { secrecy?: string }).secrecy, "shown");
});

test("several notes move in one step, links between them too, and undo together", async () => {
  const { fs, vault } = await open();
  const before = new Map(fs.files), moves = ["Places/Varn.md", "Places/Aldor.md"].map((from) => ({ from, to: movedPath(from, "Lands") }));
  const r = moveNotes(vault, moves);
  assert.ok(typeof r !== "string");
  const seen: VaultChange[] = [];
  vault.subscribe((c) => { if (c.moved) seen.push(c); });
  assert.ok((await vault.apply("move", r.mutations, { ...moves[0], also: moves.slice(1) })).ok);
  assert.ok(fs.files.get("Lands/Aldor.md")!.includes("[[Lands/Varn#Docks|docks]]"));
  assert.ok(fs.files.get("Boards/b.board.json")!.includes('"Lands/Varn.md": [1, 2]'));
  assert.equal(fs.files.has("Places/Varn.md"), false);
  assert.ok((await vault.undo()).ok);
  assert.deepEqual([...fs.files].map(([p, f]) => [p, f]).sort(), [...before].sort());
  assert.deepEqual(seen.map((c) => c.moved!.also), [moves.slice(1), [{ from: "Lands/Aldor.md", to: "Places/Aldor.md" }]]);
  assert.match(moveNotes(vault, [{ from: "Places/Mill.md", to: "X/Mill.md" }, { from: "Other/Deep/Mill.md", to: "X/Mill.md" }]) as string, /Two of these notes are called Mill/);
});

test("a renamed GM-only folder stays GM-only", async () => {
  const { fs, vault } = await open();
  const r = moveFolder(vault, "GM", "Secrets");
  assert.ok(typeof r !== "string");
  assert.equal(r.secrecy, undefined);
  assert.ok((await vault.apply("move", r.mutations, r.moves[0])).ok);
  assert.ok(vault.isSecret(vault.get("Secrets/Plot.md")!));
  assert.match(fs.files.get("_worldbuilder/config.yaml")!, /secret-folders: \[ ?Secrets ?\]/);
  assert.ok(fs.files.get("_worldbuilder/config.yaml")!.includes("# here"));
  assert.equal(moveFolder(vault, "Places", "Places/Inner"), "A folder can't go inside itself.");
  assert.match(moveFolder(vault, "Places", "a:b") as string, /can't contain/);
});
