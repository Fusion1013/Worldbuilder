import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { splitNote } from "../src/frontmatter.ts";
import { playerVault } from "../src/secrets.ts";
import {
  applyChanges, attachmentFolder, attachmentName, backlinkLines, linkMention, moveSection, proseMask, sectionAt, sectionsOf,
  stripForPlayers, taskLines, toggleTask, unlinkedMentions,
} from "../src/writing.ts";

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
async function small(files: Record<string, string>): Promise<Vault> {
  const v = new Vault(new MemoryFileService(files));
  await v.load();
  return v;
}

const DOC = "# Battle\n\nIntro.\n\n## Crossing\nFog.\n\n### Detail\nMore.\n\n## Flank\nCharge.\n\n## Rout\nThe end.";

test("sections run to the next heading of the same or a higher level", () => {
  const s = sectionsOf(DOC);
  assert.deepEqual(s.map((x) => [x.text, x.line, x.endLine]), [["Battle", 1, 15], ["Crossing", 5, 10], ["Detail", 8, 10], ["Flank", 11, 13], ["Rout", 14, 15]]);
  assert.equal(sectionAt(DOC, 9)?.text, "Detail");
  assert.equal(sectionAt(DOC, 12)?.text, "Flank");
});

test("moving a section takes its subsections, and keeps the Markdown tidy", () => {
  // Flank before Crossing
  const a = applyChanges(DOC, moveSection(DOC, 11, 5)!);
  assert.equal(a, "# Battle\n\nIntro.\n\n## Flank\nCharge.\n\n## Crossing\nFog.\n\n### Detail\nMore.\n\n## Rout\nThe end.");
  // Crossing (with Detail) to the end
  const b = applyChanges(DOC, moveSection(DOC, 5, null)!);
  assert.equal(b, "# Battle\n\nIntro.\n\n## Flank\nCharge.\n\n## Rout\nThe end.\n\n## Crossing\nFog.\n\n### Detail\nMore.\n");
  // the last section, which has no blank line after it, moved up
  const c = applyChanges(DOC, moveSection(DOC, 14, 11)!);
  assert.equal(c, "# Battle\n\nIntro.\n\n## Crossing\nFog.\n\n### Detail\nMore.\n\n## Rout\nThe end.\n\n## Flank\nCharge.\n\n");
  // into itself, or the last one to the end: nothing to do
  assert.equal(moveSection(DOC, 5, 9), null);
  assert.equal(moveSection(DOC, 14, null), null);
});

test("backlinks come with the lines that link", async () => {
  const v = await sample();
  const bl = backlinkLines(v, "People/Queen Isra.md");
  const exile = bl.find((x) => x.path === "History/Isra's Exile.md");
  assert.ok(exile, "Isra's Exile links Queen Isra");
  const varn = backlinkLines(v, "Places/Varn.md").find((x) => x.path === "People/Queen Isra.md")!;
  assert.deepEqual(varn.lines.map((l) => l.text), ["Ruler of [[Aldor]] from [[Varn]]. Distrusts [[Doge Merrow]]."]);
});

test("unlinked mentions skip links, code, comments, tags and partial words", async () => {
  const v = await small({
    "Thessa.md": "---\ntype: city\naliases: [The Pearl]\n---\n# Thessa\n",
    "A.md": "Sailed to Thessa, then [[Thessa]] again. `Thessa` %% Thessa %% #Thessa Thessaly thessa's",
    "B.md": "```\nThessa\n```\nSee the pearl of the south. The Pearl shines.\nhttp://x.org/Thessa",
    "Templates/City.md": "Thessa",
    "Fire of Thessa.md": "# Fire of Thessa\n\nIt burned.",
  });
  const ms = unlinkedMentions(v, "Thessa.md");
  assert.deepEqual(ms.map((m) => [m.path, m.matched]), [["A.md", "Thessa"], ["A.md", "thessa"], ["B.md", "the pearl"], ["B.md", "The Pearl"]]);
  assert.equal(ms[0].line, 1);
  // the fix: as written, or with the title as the target
  const a = splitNote(v.get("A.md")!.text).body;
  assert.equal(applyChanges(a, [linkMention(v, ms[0], "Thessa.md")]).slice(0, 28), "Sailed to [[Thessa]], then [");
  assert.equal(linkMention(v, ms[1], "Thessa.md").insert, "[[Thessa|thessa]]");
  assert.equal(linkMention(v, ms[3], "Thessa.md").insert, "[[Thessa|The Pearl]]");
  assert.equal(proseMask("a `b` [[c]] d").length, "a `b` [[c]] d".length);
});

test("unlinked mentions of Thessa in the sample world", async () => {
  const v = await sample();
  const ms = unlinkedMentions(v, "Places/Thessa.md");
  assert.ok(ms.length > 0);
  for (const m of ms) {
    const body = splitNote(v.get(m.path)!.text).body;
    assert.equal(body.slice(m.from, m.to).toLowerCase(), "thessa");
    assert.ok(!body.slice(Math.max(0, m.from - 2), m.from).endsWith("[["), "not inside a link");
  }
});

test("the player preview matches the player vault, note by note", async () => {
  const v = await sample();
  const sessions = v.time.sessions(v.notes.values());
  for (const lens of [{}, { session: sessions[0]?.path }, { session: sessions[2]?.path, hideFuture: true }]) {
    const pv = await playerVault(v, lens);
    for (const n of v.notes.values()) {
      const body = splitNote(n.text).body;
      const s = stripForPlayers(v, n.path, body, lens);
      const theirs = pv.get(n.path);
      if (!theirs) { assert.ok(s.hidden, `${n.path} is hidden from players (${JSON.stringify(lens)})`); continue; }
      assert.ok(!s.hidden, n.path);
      assert.equal(s.body, splitNote(theirs.text).body, `${n.path} under ${JSON.stringify(lens)}`);
    }
  }
});

test("Queen Isra's secrets under two lenses", async () => {
  const v = await sample();
  const isra = v.get("People/Queen Isra.md")!;
  const body = splitNote(isra.text).body;
  const sessions = v.time.sessions(v.notes.values()).map((n) => n.path);
  const s4 = sessions.find((p) => p.endsWith("Session 4.md"))!, s5 = sessions.find((p) => p.endsWith("Session 5.md"))!;
  const before = stripForPlayers(v, isra.path, body, { session: s4 });
  assert.ok(!before.body.includes("smugglers") && !before.body.includes("twin"));
  assert.equal(before.secrets, 2);
  assert.equal(before.comments, 1);
  const after = stripForPlayers(v, isra.path, body, { session: s5 });
  assert.ok(!after.body.includes("smugglers") && after.body.includes("twin"));
  assert.equal(after.secrets, 1);
  assert.ok(!after.body.includes("Plan:"));
});

test("tasks toggle in place, also in quotes, not in code", () => {
  const body = "- [ ] one\n  - [x] two\n```\n- [ ] code\n```\n> - [ ] quoted\n1. [ ] numbered\ntext";
  assert.deepEqual(taskLines(body), [1, 2, 6, 7]);
  assert.deepEqual(taskLines(body, 2, 6), [2, 6]);
  assert.equal(applyChanges(body, [toggleTask(body, 1)!]).split("\n")[0], "- [x] one");
  assert.equal(applyChanges(body, [toggleTask(body, 2)!]).split("\n")[1], "  - [ ] two");
  assert.equal(applyChanges(body, [toggleTask(body, 6)!]).split("\n")[5], "> - [x] quoted");
  assert.equal(toggleTask(body, 8), null);
});

test("pasted images get a folder and a free name", () => {
  assert.equal(attachmentFolder(undefined, "Places/Greyford.md"), "Attachments");
  assert.equal(attachmentFolder("/", "Places/Greyford.md"), "");
  assert.equal(attachmentFolder("./", "Places/Greyford.md"), "Places");
  assert.equal(attachmentFolder("./img", "Places/Greyford.md"), "Places/img");
  assert.equal(attachmentFolder("Assets/Images/", "Places/Greyford.md"), "Assets/Images");
  const taken = new Set(["Attachments/Greyford 1.png"]);
  assert.equal(attachmentName((p) => taken.has(p), "Attachments", "Greyford", "png"), "Attachments/Greyford 2.png");
  assert.equal(attachmentName(() => false, "", "What? #1", "jpg"), "What 1 1.jpg");
});
