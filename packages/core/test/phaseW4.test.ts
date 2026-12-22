// The world workbench, phase W4: questions (WORKBENCH.md §5.5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { askGap, cellKey, gaps, MemoryFileService, notNeededMutations, parseWorkbench, pickGaps, spokenName, Vault, type Gap, type Mutation } from "../src/index.ts";

async function load(files: Record<string, string>): Promise<Vault> {
  const v = new Vault(new MemoryFileService(files));
  await v.load();
  return v;
}
async function apply(v: Vault, ms: Mutation[]) { assert.ok(ms.length); const r = await v.apply("test", ms); assert.ok(r.ok, r.ok ? "" : r.error); }
const note = (type: string, props = "", body = "") => `---\ntype: ${type}\n${props}${props ? "\n" : ""}---\n${body}`;
const T = (name: string) => `_worldbuilder/types/${name}.yaml`;
const TYPES = {
  [T("place")]: "fields:\n  region: { type: link, target: [ region ], relation: located in }\n", [T("region")]: "extends: place\n",
  [T("nation")]: "extends: region\ndates: { start: Founded }\nexpected: { fields: [ ruler, fc-date ], words: 0 }\n",
  [T("city")]: "extends: place\n",
  [T("character")]: "fields:\n  region: { type: link, target: [ region ], relation: from }\n", [T("event")]: "dates: { start: Began }\nfields:\n  region: { type: link, target: [ region ], relation: in }\n",
};
const ids = (gs: Gap[]) => gs.map((g) => g.id);
const words = "word ".repeat(30);

test("every kind of gap, and what stops each from being asked", async () => {
  const v = await load({
    ...TYPES,
    "A/A.md": note("nation", "ruler: x"), "B/B.md": note("nation", 'fc-date: "0100"\nruler: y'),
    "A/C.md": note("city", "", words + "[[B]] [[Lost]] [[1121 APC]]"), "A/D.md": note("city", "", "short"), "A/P.md": note("character", "", words + "[[D]] [[Lost]]"), "A/Q.md": note("character", "", words + "[[D]]"),
    "x/E.md": note("event", 'fc-date: "0400"\nregion: "[[B]]"', words),
  });
  const all = gaps(v);
  assert.deepEqual(ids(all).sort(), ["coverage:A/A.md:event", "coverage:B/B.md:character", "coverage:B/B.md:city", "field:A/A.md:fc-date", "history:B/B.md", "thin:A/D.md", "wanted:lost"]);
  assert.deepEqual(all.find((g) => g.kind === "history")!.years, [100, 400]);
  assert.equal(all.find((g) => g.kind === "wanted")!.links, 2);
  assert.deepEqual(ids(gaps(v, (n) => n.path === "A/A.md")), ["field:A/A.md:fc-date", "coverage:A/A.md:event"], "the filter hides questions, and doesn't invent empty cells");
  await apply(v, notNeededMutations(v.get("B/B.md")!, [cellKey("city"), "history"], true));
  await apply(v, notNeededMutations(v.get("A/A.md")!, ["all"], true));
  await apply(v, notNeededMutations(v.get("A/D.md")!, ["words"], true));
  assert.deepEqual(ids(gaps(v)).sort(), ["coverage:B/B.md:character", "wanted:lost"]);
});

test("history: the longest gap, as long as history-gap says, and long events fill it", async () => {
  const files = { ...TYPES, "A/A.md": note("nation", 'fc-date: "0100"\nruler: x'), "A/E.md": note("event", 'fc-date: "0150"\nfc-end: "0290"', words), "A/F.md": note("event", 'fc-date: "0350"', words) };
  const years = async (gap?: string) => gaps(await load({ ...files, ...(gap ? { "_worldbuilder/workbench.yaml": `history-gap: ${gap}\n` } : {}) })).find((g) => g.kind === "history")?.years;
  assert.equal(await years(), undefined);
  assert.deepEqual(await years("50y"), [290, 350]);
  assert.equal(await years("0y"), undefined);
  assert.equal(parseWorkbench("history-gap: long").errors.length, 1);
});

test("choosing: the same all day, other days differ, at most two of a kind or note, shown ones stay", () => {
  const all: Gap[] = [];
  for (let i = 0; i < 60; i++) all.push({ id: `field:N${i % 12}:${i}`, kind: "field", about: `N${i % 12}`, links: i % 12 }, { id: `thin:M${i}`, kind: "thin", about: `M${i}`, links: i % 9 }, { id: `wanted:${i}`, kind: "wanted", links: i % 5 });
  const day = (d: string, o = {}) => ids(pickGaps(all, { day: d, ...o }));
  assert.deepEqual(day("2026-12-22"), day("2026-12-22"));
  assert.deepEqual(ids(pickGaps([...all].reverse(), { day: "2026-12-22" })), day("2026-12-22"), "whatever order they come in");
  assert.ok(new Set(Array.from({ length: 10 }, (_, i) => day(`2026-12-${10 + i}`).join())).size > 5);
  for (let i = 10; i < 30; i++) {
    const ten = pickGaps(all, { day: `d${i}`, count: 10 });
    assert.deepEqual(ids(ten).slice(0, 5), day(`d${i}`), "More adds, and moves nothing");
    for (const five of [ten.slice(0, 5), ten.slice(5)]) for (const key of [(g: Gap) => g.kind, (g: Gap) => g.about ?? g.id]) {
      const m = new Map<string, number>();
      for (const g of five) m.set(key(g), (m.get(key(g)) ?? 0) + 1);
      assert.ok(Math.max(...m.values()) <= 2);
    }
    assert.equal(new Set(ids(ten)).size, 10);
  }
  const shown = day("2026-12-22");
  const after = ids(pickGaps(all.filter((g) => g.id !== shown[1]), { day: "2026-12-22", shown }));
  assert.deepEqual(after.filter((x) => shown.includes(x)), shown.filter((_, i) => i !== 1));
  assert.ok(after[1] && after[1] !== shown[1], "the answered one's place is taken by another");
  assert.ok(!day("2026-12-22", { shown, skip: new Set([shown[0]]) }).includes(shown[0]));
  assert.equal(pickGaps(all.filter((g) => g.kind === "thin"), { day: "x" }).length, 5, "one kind is better than none");
  assert.deepEqual(pickGaps([], { day: "x" }), []);
});

test("names and wording", async () => {
  const v = await load({
    ...TYPES,
    [T("species")]: "expected: { fields: [ image, creature_type, home_world ] }\n",
    [T("faction")]: 'fields:\n  owner: { type: link, target: [ character ], relation: owned by }\n  region: { type: link, target: [ region ], relation: based in }\n  ally: { type: link, target: [ faction ], relation: fights for }\nexpected: { fields: [ leader | leaders, owner, region, ally, motto ], ask: { motto: "{title} says what?" } }\n',
    "Ohkyr Dominion Overview.md": note("nation", "aliases: [ Ohkyr, Ohkyr Dominion, Something ]"), "Gulstad, City of Gold.md": note("city", "aliases: [ Gulstad, Gul ]"),
    "Shown.md": note("city", "fc-display-name: The Other Name"), "Humans.md": note("species"), "The Rooks.md": note("faction"), "1186 APC - Havdal Founding.md": note("event"),
  });
  assert.deepEqual(["Ohkyr Dominion Overview.md", "Gulstad, City of Gold.md", "Shown.md"].map((p) => spokenName(v, v.get(p)!)), ["Ohkyr Dominion", "Gulstad", "The Other Name"]);
  const say = (about: string, ...names: string[]) => askGap(v, { id: "", kind: "field", about, links: 0, field: { key: "", names } });
  assert.equal(say("Ohkyr Dominion Overview.md", "ruler"), "Who rules the Ohkyr Dominion?");
  assert.equal(say("Ohkyr Dominion Overview.md", "fc-date"), "When was the Ohkyr Dominion founded?");
  assert.equal(say("1186 APC - Havdal Founding.md", "fc-date"), "When did Havdal Founding begin?");
  assert.equal(say("1186 APC - Havdal Founding.md", "region"), "Where did Havdal Founding happen?");
  assert.equal(say("Humans.md", "image"), "What do Humans look like?");
  assert.equal(say("Humans.md", "home_world"), "What is the home world of Humans?");
  assert.deepEqual(["leaders", "owner", "region", "ally", "motto"].map((k) => say("The Rooks.md", k)), ["Who leads the Rooks?", "Who are the Rooks owned by?", "Where are the Rooks based?", "What do the Rooks fight for?", "The Rooks says what?"]);
  const g = (x: Partial<Gap>) => askGap(v, { id: "", kind: "coverage", links: 7, ...x } as Gap);
  assert.equal(g({ about: "Ohkyr Dominion Overview.md", type: "city" }), "Which cities are there in the Ohkyr Dominion?");
  assert.equal(g({ kind: "history", about: "Ohkyr Dominion Overview.md", years: [308, 1167] }), "What happened in the Ohkyr Dominion between 308 and 1167?");
  assert.equal(g({ kind: "thin", about: "Gulstad, City of Gold.md", words: 1 }), "7 notes link to Gulstad, which has 1 word. What is it like?");
});

test("a missing note: who or what, and one that is probably another", async () => {
  const v = await load({ ...TYPES, "Akme Overview.md": note("city", "", words), "x.md": "[[Akme]] [[Ann]]", "y.md": "[[Ann]]", "Old Tom.md": note("character", "aliases: [ Tommy ]", words), "z.md": "[[Tommy]]" });
  const by = new Map(gaps(v).filter((g) => g.kind === "wanted").map((g) => [g.wanted!.name, g]));
  assert.equal(askGap(v, by.get("Akme")!), "Akme has a note under a longer name. Should the links lead there?");
  assert.equal(askGap(v, by.get("Tommy")!), "Is Tommy the same as Old Tom? One note mentions it.");
  assert.equal(askGap(v, by.get("Ann")!, "character"), "Who is Ann? 2 notes mention them.");
  assert.equal(askGap(v, by.get("Ann")!), "What is Ann? 2 notes mention it.");
});
