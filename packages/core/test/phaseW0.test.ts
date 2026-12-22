// Links inside tables, where Obsidian needs the bar escaped: [[Note\|shown]] (WORKBENCH.md §3.1).
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  applyChanges, bodyLinks, compileQuery, linkIssues, linkMention, MemoryFileService, playerFiles, playerVault, splitLink, splitNote,
  STARTER_SCHEMAS, unlinkedMentions, Vault, wikilinkSpans,
} from "../src/index.ts";

async function load(files: Record<string, string>): Promise<Vault> {
  const types = Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v]));
  const v = new Vault(new MemoryFileService({ ...types, ...files }));
  await v.load();
  return v;
}

test("splitLink: target, heading and shown text, with the bar escaped or not", () => {
  const cases: [string, string, string | undefined, string | undefined][] = [
    ["Varn", "Varn", undefined, undefined],
    ["Varn|the city", "Varn", undefined, "the city"],
    ["Varn\\|the city", "Varn", undefined, "the city"],
    ["Places/Varn.md\\|Varn", "Places/Varn.md", undefined, "Varn"],
    ["Varn#History\\|its past", "Varn", "History", "its past"],
    ["Varn#^b1\\|a line", "Varn", "^b1", "a line"],
    ["#History\\|above", "", "History", "above"],
    ["map.png\\|300", "map.png", undefined, "300"],
  ];
  for (const [inner, target, heading, display] of cases) assert.deepEqual(splitLink(inner), { target, heading, display }, inner);
});

test("a table link reads the same as the plain one, in the index and in the Text view", () => {
  const name = fc.stringMatching(/^[A-Za-z][A-Za-z' ]{0,12}[A-Za-z]$/);
  fc.assert(fc.property(name, fc.option(name, { nil: undefined }), name, (target, heading, shown) => {
    const inner = target + (heading ? "#" + heading : "");
    const pick = (l: { target: string; heading?: string; display?: string }) => [l.target, l.heading, l.display];
    const plain = `[[${inner}|${shown}]]`, row = `| a | [[${inner}\\|${shown}]] |`;
    const want = [target, heading, shown];
    for (const body of [plain, row]) {
      assert.deepEqual(bodyLinks(body).map(pick), [want]);
      assert.deepEqual(wikilinkSpans(body).map(pick), [want]);
    }
  }));
});

test("table links count as backlinks, answer queries, and aren't reported missing", async () => {
  const v = await load({
    "Places/Varn.md": "---\ntype: city\n---\n",
    "Maps/varn.png": "x",
    "List.md": "| City | Map |\n| - | - |\n| [[Varn\\|the city]] | ![[varn.png\\|100]] |\n| [[Places/Varn.md\\|Varn]] | [[Nowhere\\|x]] |\n",
    "Aldor.md": "---\ntype: region\ncapital: '[[Varn\\|the city]]'\n---\n",
  });
  assert.deepEqual(v.backlinks("Places/Varn.md").map((n) => n.path).sort(), ["Aldor.md", "List.md"]);
  assert.deepEqual(linkIssues(v, "List.md", v.get("List.md")!.text).map((i) => [i.kind, i.target]), [["missing", "Nowhere"]]);
  const q = compileQuery("linksTo [[Varn]]", v.queryContext());
  assert.ok(q.ok && q.test(v.get("List.md")!));
  // callers that cut a link at its bar themselves
  assert.equal(v.resolve("Varn\\"), "Places/Varn.md");
  assert.equal(v.resolveAsset("[[varn.png\\|100]]"), "Maps/varn.png");
});

test("table links to GM-only notes don't reach players", async () => {
  const v = await load({
    "_worldbuilder/config.yaml": "secret-folders: [GM]\n",
    "GM/XS1 map.png": "x",
    "People/XS2 Hand.md": "---\ntype: character\nsecret: true\naliases: [XS3 Alias]\n---\n",
    "Places/Varn.md": [
      "---", "type: city", "ruler: '[[XS2 Hand\\|a quiet man]]'", "allies: ['[[XS2 Hand\\|him]]', '[[Brannock]]']", "motto: 'Fear [[XS2 Hand\\|him]] always'", "---",
      "| Who | Where |", "| - | - |",
      "| [[XS2 Hand\\|a quiet man]] | ![[XS1 map.png\\|300]] |",
      "| [[People/XS2 Hand.md\\|the ruler]] | [[XS2 Hand#Past\\|his past]] |",
      "| [[XS3 Alias\\|a friend]] | [[Brannock\\|the port]] |",
      "", "> [!infobox]", "> | Ruler | [[XS2 Hand\\|nobody]] |", "> | - | - |", "",
    ].join("\n"),
    "Places/Brannock.md": "---\ntype: city\n---\n",
    "Boards/Court.md": "---\ntype: board\ncenter: '[[XS2 Hand\\|him]]'\n---\n",
  });
  const { files, assets } = playerFiles(v, {});
  const all = [...files].map(([p, t]) => p + "\n" + t).join("\n") + [...assets].join("\n");
  assert.doesNotMatch(all, /XS\d/);
  const varn = files.get("Places/Varn.md")!;
  assert.match(varn, /\| a quiet man \| {2}\|/);
  assert.match(varn, /\| the ruler \| his past \|/);
  assert.match(varn, /motto: .*Fear him always/);
  assert.doesNotMatch(varn, /ruler:/);
  assert.ok(varn.includes("[[Brannock\\|the port]]"), "links players may follow stay as written");
  assert.ok(!files.has("Boards/Court.md"), "a board around someone players don't know");
  const p = await playerVault(v, {});
  assert.deepEqual(p.backlinks("Places/Brannock.md").map((n) => n.path), ["Places/Varn.md"]);
});

test("linking a mention in a table row escapes the bar", async () => {
  const v = await load({
    "Thessa.md": "---\ntype: city\naliases: [The Pearl]\n---\n",
    "A.md": "The Pearl shines.\n\n| City |\n| - |\n| The Pearl |\n\n> | The Pearl | x |\n",
  });
  const ms = unlinkedMentions(v, "Thessa.md");
  const body = splitNote(v.get("A.md")!.text).body;
  assert.equal(applyChanges(body, ms.map((m) => linkMention(v, m, "Thessa.md"))),
    "[[Thessa|The Pearl]] shines.\n\n| City |\n| - |\n| [[Thessa\\|The Pearl]] |\n\n> | [[Thessa\\|The Pearl]] | x |\n");
});
