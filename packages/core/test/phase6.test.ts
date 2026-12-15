import { test } from "node:test";
import assert from "node:assert/strict";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { lensInfo, playerFiles, playerVault, Redactor, revealsIn } from "../src/secrets.ts";
import { parseArt } from "../src/art.ts";
import { parseScenario } from "../src/scenario.ts";

// Every secret in this world contains "XS" plus a number; nothing players get may contain one
// (unless the lens reveals it).
const WORLD: Record<string, string> = {
  "_worldbuilder/config.yaml": [
    "default-space: world",
    "present: \"1040-06-01\"",
    "secret-folders: [GM]",
    "secret-properties: [gm-notes]",
    "bookmarks:",
    "  XS1 the coup: \"1041\"",
    "filters:",
    "  XS2 plotters: \"linksTo [[The Hidden Hand]]\"",
    "spaces:",
    "  world: { units: km }",
    "  lair: { units: m, parent: world, anchor: \"[[The Hidden Hand]]\", extent: [[10, 10], [11, 11]] }",
    "",
  ].join("\n"),
  ...Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([k, v]) => [`_worldbuilder/types/${k}.yaml`, v])),
  "Sessions/Session 1.md": "---\ntype: session\nsession: 1\nfc-date: \"1040-03-01\"\nfc-end: \"1040-03-03\"\n---\n",
  "Sessions/Session 2.md": "---\ntype: session\nsession: 2\nfc-date: \"1040-03-10\"\nfc-end: \"1040-03-12\"\n---\nXS3 the party learns about the [[Queen's Twin]].\n",
  "GM/Plot.md": "---\ntype: lore\n---\nXS4 the GM's plan.\n",
  "People/The Hidden Hand.md": "---\ntype: character\nsecret: true\nspace: world\ncoords: [10, 10]\n---\nXS5 a spymaster.\n",
  "People/Queen's Twin.md": "---\ntype: character\nsecret: true\nrevealed-in: \"[[Session 2]]\"\n---\nThe twin, XS6 revealed in session 2.\n",
  "Places/Varn.md": [
    "---",
    "type: city",
    "space: world",
    "coords: [20, 20]",
    "population: 9000",
    "population@1045: 12000",
    "secret-agenda: XS7 bribes the guard",
    "gm-notes: XS8 a note",
    "ruler: \"[[The Hidden Hand]]\"",
    "allies: [\"[[The Hidden Hand]]\", \"[[Brannock]]\"]",
    "---",
    "# Varn",
    "",
    "Ruled from the shadows by [[The Hidden Hand|a quiet man]] and [[The Hidden Hand]]. See [[GM/Plot]] and [plot](GM/Plot.md).",
    "",
    "%% XS9 GM comment %%",
    "<!-- XS10 html comment -->",
    "",
    "> [!secret]",
    "> XS11 the cellar holds the crown.",
    "",
    "> [!secret] Revealed in [[Session 2]]",
    "> The bell tower is hollow (XS12).",
    "",
    "gm-notes:: XS13 inline",
    "![[GM/map-of-tunnels.png]]",
    "",
  ].join("\n"),
  "Places/Brannock.md": "---\ntype: city\nspace: world\ncoords: [30, 30]\n---\n",
  "History/Coup.md": "---\ntype: event\nfc-date: \"1041-01-01\"\n---\nXS14 the future coup.\n",
  "Maps/World.md": "---\ntype: map\nspace: world\nbounds: [[0, 0], [100, 100]]\nart: \"[[world.art.json]]\"\n---\n",
  "Maps/world.art.json": JSON.stringify({
    format: 1, space: "world",
    images: [{ id: "i1", src: "XS15-reference.png", role: "reference", bounds: [[0, 0], [10, 10]] }],
    layers: [
      { id: "land", name: "Land", kind: "land", visible: true, items: [] },
      { id: "gm", name: "XS16 GM layer", kind: "labels", gm: true, visible: true, items: [{ id: "l1", kind: "label", text: "XS17 secret label", pos: [5, 5] }] },
    ],
  }),
  "History/Skirmish.md": "---\ntype: battle\nfc-date: \"1040-03-11\"\nspace: world\ncoords: [20, 20]\nscenario: \"[[skirmish.scenario.json]]\"\n---\n",
  "History/skirmish.scenario.json": JSON.stringify({
    format: "worldbuilder-scenario/1", space: "world", start: "1040-03-11T06:00", end: "1040-03-11T10:00", sides: {},
    units: [
      { id: "a", name: "Guards", track: [{ t: "06:00", pos: [20, 20] }] },
      { id: "b", name: "XS18 assassins", secret: true, track: [{ t: "06:00", pos: [21, 21] }] },
      { id: "c", name: "Ambushers", "secret-until": "08:00", track: [{ t: "06:00", pos: [9, 9] }, { t: "09:00", pos: [20, 21] }] },
    ],
    moments: [{ id: "m1", t: "07:00", text: "XS19 the signal", secret: true }, { id: "m2", t: "07:30", text: "The bell", note: "[[The Hidden Hand]]" }],
  }),
};

async function load() {
  const v = new Vault(new MemoryFileService({ ...WORLD }));
  await v.load();
  return v;
}

const leaks = (files: Map<string, string>, allowed: string[] = []) => {
  const out: string[] = [];
  for (const [p, t] of files) for (const m of `${p}\n${t}`.matchAll(/XS\d+/g)) if (!allowed.includes(m[0])) out.push(`${p}: ${m[0]}`);
  return out;
};

test("player files: no secret reaches players", async () => {
  const v = await load();
  const { files, assets } = playerFiles(v, { session: "Sessions/Session 1.md" });
  // XS14 is a future event: not secret, only left out with hideFuture
  assert.deepEqual(leaks(files, ["XS14"]), []);
  assert.deepEqual(leaks(playerFiles(v, { session: "Sessions/Session 1.md", hideFuture: true }).files), []);
  assert.ok(!files.has("GM/Plot.md") && !files.has("People/The Hidden Hand.md") && !files.has("People/Queen's Twin.md"));
  assert.ok(!files.has("Sessions/Session 2.md"), "a later session");
  assert.ok(files.has("Places/Varn.md") && files.has("Maps/world.art.json") && files.has("History/skirmish.scenario.json"));
  const varn = files.get("Places/Varn.md")!;
  assert.match(varn, /a quiet man and someone\. See something and plot\./);
  assert.match(varn, /population: 9000/);
  assert.doesNotMatch(varn, /ruler:/);
  assert.match(varn, /allies:\s*\n?\s*- "\[\[Brannock\]\]"|allies: \["\[\[Brannock\]\]"\]/);
  assert.equal([...assets].some((a) => a.includes("XS")), false);
  // config: no bookmarks, filters or a space anchored at a hidden note
  const cfg = files.get("_worldbuilder/config.yaml")!;
  assert.doesNotMatch(cfg, /bookmarks|filters|lair|secret-folders/);
  // art: no reference image, no GM layer
  const art = parseArt(files.get("Maps/world.art.json")!).doc!;
  assert.equal(art.images.length, 0);
  assert.deepEqual(art.layers.map((l) => l.id), ["land"]);
  // scenario: the secret unit and moment are gone; the late unit has no keys before it shows
  const sc = parseScenario(files.get("History/skirmish.scenario.json")!).scenario!;
  assert.deepEqual(sc.units.map((u) => u.id), ["a", "c"]);
  assert.deepEqual(sc.units[1].track.map((k) => k.t), ["08:00", "09:00"]);
  assert.deepEqual(sc.moments.map((m) => m.id), ["m2"]);
  assert.equal(sc.moments[0].note, undefined);
});

test("player files: reveals by session, and hiding the future", async () => {
  const v = await load();
  const s2 = playerFiles(v, { session: "Sessions/Session 2.md" });
  // the twin and the session-2 callout are now known; the rest stays secret
  assert.deepEqual(leaks(s2.files, ["XS3", "XS6", "XS12", "XS14"]), []);
  assert.ok(s2.files.has("People/Queen's Twin.md"));
  assert.doesNotMatch(s2.files.get("People/Queen's Twin.md")!, /secret|revealed-in/);
  assert.match(s2.files.get("Places/Varn.md")!, /> \[!note\] Revealed\n> The bell tower is hollow \(XS12\)\./);
  assert.match(s2.files.get("Sessions/Session 2.md")!, /\[\[Queen's Twin\]\]/);
  // the future: kept by default, left out with hideFuture
  assert.ok(s2.files.has("History/Coup.md"));
  assert.match(s2.files.get("Places/Varn.md")!, /population@1045/);
  const past = playerFiles(v, { session: "Sessions/Session 2.md", hideFuture: true });
  assert.ok(!past.files.has("History/Coup.md"));
  assert.doesNotMatch(past.files.get("Places/Varn.md")!, /population@1045/);
  assert.match(past.files.get("_worldbuilder/config.yaml")!, /present: "1040-03-12"/);
  assert.equal(lensInfo(v, { session: "Sessions/Session 2.md", hideFuture: true }).cutoff, v.time.noteTime(v.get("Sessions/Session 2.md")!).to);
  // no session named: every reveal so far
  assert.ok(playerFiles(v, {}).files.has("People/Queen's Twin.md"));
  assert.deepEqual(revealsIn(v, v.get("Sessions/Session 2.md")!).map((n) => n.title), ["Queen's Twin"]);
});

test("player vault: loads the redacted files, read-only, and knows no secret", async () => {
  const v = await load();
  const p = await playerVault(v, { session: "Sessions/Session 1.md" });
  assert.equal(p.player, true);
  assert.equal(p.get("People/The Hidden Hand.md"), undefined);
  assert.equal([...p.notes.values()].filter((n) => p.isSecret(n)).length, 0);
  assert.deepEqual(p.config.bookmarks, {});
  assert.ok(!p.spaces().includes("lair"));
  assert.equal(p.time.valueAt(p.get("Places/Varn.md")!, "secret-agenda", null), undefined);
  const r = await p.apply("edit", [{ kind: "setProperty", path: "Places/Varn.md", key: "population", value: 1 } as any]);
  assert.equal(r.ok, false);
  // the scenario still compiles, and its late unit isn't on the field before 08:00
  const sc = p.scenarioFor(p.get("History/Skirmish.md")!)!;
  assert.deepEqual(sc.errors, []);
  // the GM vault is untouched
  assert.ok(v.get("People/The Hidden Hand.md"));
  assert.ok(new Redactor(v, {}).isHidden(v.get("GM/Plot.md")!));
});

test("obsidian types.json: adds missing keys only, keeps the user's choices", async () => {
  const { planObsidianTypes, syncObsidianTypes, OBSIDIAN_TYPES_PATH } = await import("../src/obsidian.ts");
  const fs = new MemoryFileService({
    ...WORLD,
    ".obsidian/types.json": JSON.stringify({ types: { population: "text", tags: "tags", mine: "checkbox" } }),
    "Places/Big.md": "---\ntype: city\npopulation: 5\npopulation@1030: 9\n---\n",
  });
  const v = new Vault(fs, {});
  await v.load();
  const plan = planObsidianTypes(v, (await fs.read(OBSIDIAN_TYPES_PATH))!.text);
  const add = Object.fromEntries(plan.add);
  assert.equal(add["fc-date"], "text", "calendar dates stay text");
  assert.equal(add["secret"], "checkbox");
  assert.equal(add["population@1030"], "number", "dated versions are typed like their field");
  assert.equal(add["allies"], "multitext");
  assert.equal(add["coords"], undefined, "coordinates are left to Obsidian");
  assert.equal(add["population"], undefined, "a key Obsidian already types is kept");
  assert.deepEqual(plan.differ.find((d) => d.key === "population"), { key: "population", obsidian: "text", schema: "number" });
  const r = await syncObsidianTypes(v);
  assert.ok(r.written);
  const after = JSON.parse((await fs.read(OBSIDIAN_TYPES_PATH))!.text);
  assert.equal(after.types.population, "text");
  assert.equal(after.types.mine, "checkbox");
  assert.equal(after.types["fc-end"], "text");
  // a second sync has nothing to add
  const again = await syncObsidianTypes(v);
  assert.equal(again.written, false);
  assert.equal(again.add.length, 0);
  // a broken file is never overwritten
  await fs.write(OBSIDIAN_TYPES_PATH, "{ not json");
  const broken = await syncObsidianTypes(v);
  assert.ok(broken.error && !broken.written);
  assert.equal((await fs.read(OBSIDIAN_TYPES_PATH))!.text, "{ not json");
  // turned off in the config
  const off = new MemoryFileService({ ...WORLD, "_worldbuilder/config.yaml": WORLD["_worldbuilder/config.yaml"] + "\nobsidian-types: false\n" });
  const vo = new Vault(off, {});
  await vo.load();
  assert.equal((await syncObsidianTypes(vo)).written, false);
  assert.equal(await off.read(OBSIDIAN_TYPES_PATH), null);
});

test("player files: secret callouts and inline secret fields are removed from CRLF notes too", async () => {
  const crlf = [
    "---", "type: city", "gm-notes: XC1 a note", "---", "# Port",
    "Visible text.", "> [!secret] GM only", "> XC2 the harbourmaster is a spy.", "# Next",
    "gm-notes:: XC3 inline", "More visible text.", "",
  ].join("\r\n");
  const v = new Vault(new MemoryFileService({ ...WORLD, "Places/Port.md": crlf }));
  await v.load();
  const port = playerFiles(v, {}).files.get("Places/Port.md")!;
  assert.deepEqual([...port.matchAll(/XC\d+/g)].map((m) => m[0]), []);
  assert.match(port, /Visible text\.\r\n# Next/);
  assert.match(port, /More visible text\./);
});
