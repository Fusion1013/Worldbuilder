import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { blockIdsOf, excerptOf, hasAnchor, headingsOf, linkCompletions, linkIssues, linkTarget, vaultTags, wikilinkSpans } from "../src/linking.ts";

const SAMPLE = fileURLToPath(new URL("../../../examples/Erathis", import.meta.url));
async function sample(): Promise<Vault> {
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
  const v = new Vault(new MemoryFileService(files));
  await v.load();
  return v;
}

test("headings and block ids skip code blocks", () => {
  const body = "# Title\n\n## Crossing at dawn ##\ntext ^dawn\n```\n## not a heading ^nope\n```\n### The flank charge";
  assert.deepEqual(headingsOf(body).map((h) => [h.level, h.text, h.line]), [[1, "Title", 1], [2, "Crossing at dawn", 3], [3, "The flank charge", 8]]);
  assert.deepEqual(blockIdsOf(body), [{ id: "dawn", line: 4 }]);
  assert.ok(hasAnchor(body, "crossing  at DAWN"));
  assert.ok(hasAnchor(body, "Title#The flank charge"));
  assert.ok(hasAnchor(body, "^dawn"));
  assert.ok(!hasAnchor(body, "not a heading"));
});

test("[[gre in House Aldor lists Greyford first among the Greyford notes", async () => {
  const v = await sample();
  const hits = linkCompletions(v, "gre", { from: "Factions/House Aldor.md" });
  const greyfords = hits.filter((h) => /greyford/i.test(h.note.title)).map((h) => h.note.title);
  assert.equal(greyfords[0], "Greyford");
  assert.ok(greyfords.includes("Battle of Greyford") && greyfords.includes("Greyford Field"));
  assert.equal(hits.find((h) => h.note.title === "Greyford")!.target, "Greyford");
  // the current note and templates aren't offered
  assert.ok(!linkCompletions(v, "house aldor", { from: "Factions/House Aldor.md" }).some((h) => h.note.path === "Factions/House Aldor.md"));
  assert.ok(!linkCompletions(v, "city").some((h) => h.note.path.startsWith("Templates/")));
});

test("completions rank linked and recent notes higher, and match aliases", async () => {
  const v = await sample();
  // with no query, the notes House Aldor links come first
  const top = linkCompletions(v, "", { from: "Factions/House Aldor.md" }).slice(0, 3).map((h) => h.note.title);
  assert.ok(top.includes("Queen Isra") || top.includes("Aldor"), top.join(", "));
  const recent = linkCompletions(v, "", { recent: ["Places/Thessa.md"] })[0];
  assert.equal(recent.note.title, "Thessa");
  const withAlias = [...v.notes.values()].find((n) => n.aliases.length);
  if (withAlias) {
    const hit = linkCompletions(v, withAlias.aliases[0]).find((h) => h.note.path === withAlias.path)!;
    assert.ok(hit && (hit.viaAlias || hit.matched === withAlias.title));
  }
});

test("link targets are the title, or as much path as two notes sharing a title need", async () => {
  const fs = new MemoryFileService({ "Places/Varn.md": "# Varn\n", "Maps/Varn.md": "# Varn map\n", "People/Isra.md": "" });
  const v = new Vault(fs);
  await v.load();
  assert.equal(linkTarget(v, "People/Isra.md"), "Isra");
  const a = linkTarget(v, "Places/Varn.md"), b = linkTarget(v, "Maps/Varn.md");
  assert.notEqual(a, b);
  assert.equal(v.resolve(a), "Places/Varn.md");
  assert.equal(v.resolve(b), "Maps/Varn.md");
});

test("wikilink spans have offsets and skip code and comments", () => {
  const body = "See [[A]] and `[[B]]` %% [[C]]\nstill %% [[D|shown]]\n```\n[[E]]\n```\n> [!secret]\n> [[F#Head]]\nafter ![[G.png]]";
  const spans = wikilinkSpans(body);
  assert.deepEqual(spans.map((s) => [s.target, s.display ?? null, s.heading ?? null, s.embed, s.secret]),
    [["A", null, null, false, false], ["D", "shown", null, false, false], ["F", null, "Head", false, true], ["G.png", null, null, true, false]]);
  assert.equal(body.slice(spans[0].from, spans[0].to), "[[A]]");
});

test("link health: missing notes and headings, shared titles, and leaks to GM notes", async () => {
  const v = await sample();
  const body = [
    "[[Greyford]] and [[Kestrel Watch]].",
    "[[Battle of Greyford#Crossing at dawn]] but [[Battle of Greyford#Nowhere]].",
    "[[#Local]] [[#Missing here]]",
    "## Local",
    "The ring is [[Smuggling Ring]].",
    "> [!secret]",
    "> GMs know [[Smuggling Ring]].",
    "![[Greyford]]",
  ].join("\n");
  const issues = linkIssues(v, "Factions/House Aldor.md", body).map((i) => [i.kind, i.target, i.heading ?? null]);
  assert.deepEqual(issues, [
    ["missing", "Kestrel Watch", null],
    ["anchor", "Battle of Greyford", "Nowhere"],
    ["anchor", "", "Missing here"],
    ["leak", "Smuggling Ring", null],
  ]);
  // a GM-only note may link GM-only notes freely
  assert.deepEqual(linkIssues(v, "GM/The Ember Ley.md", "[[Smuggling Ring]]"), []);

  const fs = new MemoryFileService({ "Places/Varn.md": "", "Maps/Varn.md": "", "Notes.md": "" });
  const w = new Vault(fs);
  await w.load();
  const amb = linkIssues(w, "Notes.md", "[[Varn]] [[Maps/Varn]]");
  assert.equal(amb.length, 1);
  assert.equal(amb[0].kind, "ambiguous");
  assert.deepEqual([...amb[0].candidates!].sort(), ["Maps/Varn.md", "Places/Varn.md"]);
});

test("tags are counted across the vault", async () => {
  const v = await sample();
  const tags = vaultTags(v);
  assert.ok(tags.length > 0);
  for (let i = 1; i < tags.length; i++) assert.ok(tags[i - 1].count >= tags[i].count);
});

test("excerpts skip the title heading, or start at a section", () => {
  const body = "# Battle\n\nIntro line.\n\n## Crossing at dawn\nFog.\n\n## Rout\nNorth.";
  assert.ok(excerptOf(body).startsWith("Intro line."));
  assert.ok(excerptOf(body, "Rout").startsWith("## Rout\nNorth."));
  assert.equal(excerptOf("```\ncode", undefined, 5), "```\ncode\n```");
});

test("minimap: mentions, the link at the cursor, and whether a note is on a map", async () => {
  const { mentionsOf, linkAt, onMap } = await import("../src/linking.ts");
  const v = await sample();
  const body = "Fought at [[Greyford]] on [[The Grey]], see [[Greyford]] and ![[erathis.png]] and [[Battle of Greyford]] and [[Nowhere]].";
  assert.deepEqual(mentionsOf(v, "History/Battle of Greyford.md", body), ["Places/Greyford.md", "Places/The Grey.md"]);
  const at = body.indexOf("The Grey") + 3;
  assert.equal(linkAt(body, at)?.target, "The Grey");
  assert.equal(linkAt(body, 2), undefined);
  // the cursor just after ]] still counts as on the link
  assert.equal(linkAt(body, body.indexOf("]]") + 2)?.target, "Greyford");
  const gate = v.get("Places/Varn/North Gate.md")!;
  assert.ok(onMap(v, gate, "varn", null));
  assert.ok(!onMap(v, gate, "world", null));
  // The Grey is drawn as a shape (a river) on the world map
  assert.ok(onMap(v, v.get("Places/The Grey.md")!, "world", null));
});
