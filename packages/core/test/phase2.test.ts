import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { NodeFileService } from "../src/node-file-service.ts";
import { parseConfig, projector, playerSafe } from "../src/world.ts";
import { parseSchema, SchemaSet, STARTER_SCHEMAS, writeSchemaText } from "../src/schema.ts";
import { compileQuery, andQueries, queryValue } from "../src/query.ts";
import { fuzzyScore, quickSwitch, fullTextSearch } from "../src/search.ts";
import { parseNote } from "../src/frontmatter.ts";

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

const CONFIG = `# settings
default-space: world
secret-folders: [GM]
filters:
  big: "population >= 10000"
spaces:
  world: { units: km }
  varn:
    units: m
    parent: world
    anchor: "[[Varn]]"
    extent: [[1170, 1400], [1190, 1440]]
    bounds: [[0, 0], [1000, 2000]]
  lantern: { units: ft, parent: varn, anchor: "[[The Drowned Lantern]]" }
`;

function world(extra: Record<string, string> = {}) {
  return new MemoryFileService({
    "_worldbuilder/config.yaml": CONFIG,
    "_worldbuilder/types/place.yaml": STARTER_SCHEMAS.place,
    "_worldbuilder/types/region.yaml": STARTER_SCHEMAS.region,
    "_worldbuilder/types/city.yaml": STARTER_SCHEMAS.city,
    "_worldbuilder/types/capital.yaml": "name: Capital\nextends: city\nicon: crown\n",
    "_worldbuilder/types/character.yaml": STARTER_SCHEMAS.character,
    "_worldbuilder/assets/icons/castle.svg": "<svg/>",
    "Places/Varn.md": "---\ntype: capital\ncoords: [1180, 1420]\nregion: \"[[Aldor]]\"\npopulation: 84000\nruler: \"[[Queen Isra]]\"\ntags: [major, port/river]\n---\n# Varn\nThe harbor city. Trade with [[Greyford]].\n",
    "Places/Greyford.md": "---\ntype: city\ncoords: [900, 1300]\nregion: \"[[The Marches]]\"\npopulation: 3200\nsize: town\n---\nA ford.\n",
    "Places/Aldor.md": "---\ntype: region\ncoords: [1000, 1400]\n---\n",
    "Places/The Marches.md": "---\ntype: region\n---\n",
    "Places/Varn/The Drowned Lantern.md": "---\ntype: landmark\nspace: varn\ncoords: [500, 1000]\n---\nA tavern.\n",
    "Places/Varn/Fishmarket.md": "---\ntype: landmark\nspace: varn\ncoords: [100, 200]\nsecret: true\n---\n",
    "People/Queen Isra.md": "---\ntype: character\naliases: [The Tide Queen]\n---\nRules from [[Varn]].\n",
    "GM/Plot.md": "Twist: [[Queen Isra]] is a selkie.\n",
    "Maps/World.md": "---\ntype: map\nspace: world\nmap-kind: world\nimage: \"[[w.png]]\"\nbounds: [[0, 0], [4000, 3000]]\ndefault-filter: \"type in (city, region)\"\n---\n",
    "Maps/Marches.md": "---\ntype: map\nmap-kind: region\nview: [[800, 1200], [1300, 1500]]\n---\n",
    "Maps/Varn City.md": "---\ntype: map\nspace: varn\nmap-kind: city\ngrid: square\ngrid-size: 50\n---\n",
    "Assets/w.png": "PNG",
    ...extra,
  });
}

async function loaded(fs = world()) { const v = new Vault(fs); await v.load(); return { v, fs }; }

const ctxOf = (v: Vault) => v.queryContext();
const q = (v: Vault, src: string) => {
  const c = compileQuery(src, ctxOf(v));
  if (!c.ok) throw new Error(c.error);
  return [...v.notes.values()].filter(c.test).map((n) => n.title).sort();
};

test("config: spaces, anchors, filters, secret folders, loops cut", () => {
  const c = parseConfig(CONFIG);
  assert.equal(c.defaultSpace, "world");
  assert.equal(c.spaces.varn.anchor, "Varn");
  assert.deepEqual(c.spaces.varn.extent, [[1170, 1400], [1190, 1440]]);
  assert.equal(c.filters.big, "population >= 10000");
  assert.deepEqual(c.secretFolders, ["GM"]);
  const loop = parseConfig("spaces:\n  a: { parent: b }\n  b: { parent: a }\n");
  assert.ok(loop.errors.some((e) => /loop/.test(e)));
  assert.ok(!loop.spaces.a.parent || !loop.spaces.b.parent);
  assert.ok(parseConfig("spaces: [").errors.length === 1, "bad YAML is reported, not thrown");
});

test("projector maps a child space onto its extent and back", () => {
  const p = projector([[0, 0], [1000, 2000]], [[1170, 1400], [1190, 1440]]);
  assert.deepEqual(p.toParent(500, 1000), [1180, 1420]);
  assert.deepEqual(p.toChild(1180, 1420), [500, 1000]);
});

test("vault reads _worldbuilder: config, schemas, spaces, maps, assets", async () => {
  const { v } = await loaded();
  assert.equal(v.notes.size, 11, "settings files aren't notes");
  assert.equal(v.config.spaces.varn.units, "m");
  assert.deepEqual(v.spaceChain("lantern"), ["world", "varn", "lantern"]);
  assert.deepEqual(v.childSpaces("world").map((s) => s.name), ["varn"]);
  assert.equal(v.anchorNote("varn")?.title, "Varn");
  assert.deepEqual(v.spacesAnchoredAt("Places/Varn.md").map((s) => s.name), ["varn"]);
  assert.deepEqual(v.maps("world").map((m) => m.title), ["Marches", "World"]);
  assert.deepEqual(v.maps("world").find((m) => m.title === "Marches")!.view, [[800, 1200], [1300, 1500]]);
  assert.equal(v.maps("varn")[0].grid, "square");
  assert.equal(v.resolveAsset("_worldbuilder/assets/icons/castle.svg"), "_worldbuilder/assets/icons/castle.svg");
  assert.ok(v.spaces().includes("lantern"));
  const pr = v.projectorFor("varn")!;
  assert.deepEqual(pr.toParent(500, 1000), [1180, 1420]);
  assert.equal(v.projectorFor("lantern"), undefined, "no extent: drill-down only");
});

test("schemas: inheritance, isA, field lookup, validation hints", async () => {
  const { v } = await loaded();
  const cap = v.schemas.resolve("capital")!;
  assert.deepEqual(cap.chain, ["capital", "city", "place"]);
  assert.equal(cap.icon, "crown");
  assert.equal(cap.color, "#edae49", "colour inherited from city");
  assert.ok(cap.fields.some((f) => f.name === "region"), "field inherited from place");
  assert.ok(v.schemas.isA("capital", "place"));
  assert.ok(!v.schemas.isA("character", "place"));
  assert.equal(v.schemas.field("capital", "ruler")?.relation, "ruled by");
  assert.deepEqual(v.hints(v.get("Places/Varn.md")!), []);
  await v.apply("bad", [
    { kind: "setProperty", path: "Places/Greyford.md", key: "population", value: "lots" },
    { kind: "setProperty", path: "Places/Greyford.md", key: "size", value: "huge" },
    { kind: "setProperty", path: "Places/Greyford.md", key: "ruler", value: "[[Aldor]]" },
    { kind: "setProperty", path: "Places/Greyford.md", key: "allies", value: ["[[Nowhere]]"] },
  ]);
  const hints = v.hints(v.get("Places/Greyford.md")!).map((h) => h.key + ": " + h.message);
  assert.deepEqual(hints, [
    "population: population should be a number",
    "ruler: Aldor is a region; ruler expects character or faction",
    "allies: no note called \"Nowhere\" yet",
    "size: size should be one of: hamlet, village, town, city, metropolis",
  ]);
  assert.ok(parseSchema("x", "fields: {a: {type: weird}}").errors[0].includes("weird"));
});

test("schema edits through the vault are undoable and reload the schema set", async () => {
  const { v, fs } = await loaded();
  const path = "_worldbuilder/types/city.yaml";
  const before = v.fileText(path)!;
  const draft = { ...v.schemas.byType.get("city")!, color: "#123456" };
  draft.fields = draft.fields.filter((f) => f.name !== "secret-agenda");
  const text = writeSchemaText(before, draft);
  const r = await v.apply("Edit city schema", [{ kind: "setText", path, text, baseText: before }]);
  assert.ok(r.ok);
  assert.equal(v.schemas.resolve("capital")!.color, "#123456");
  assert.ok(!fs.files.get(path)!.includes("secret-agenda"));
  assert.ok(fs.files.get(path)!.includes("dates: { start: Founded, end: Destroyed }"), "keys the editor doesn't know survive");
  // only the changed line differs: untouched lines keep their exact formatting
  const added = fs.files.get(path)!.split("\n").filter((l) => !before.split("\n").includes(l));
  assert.deepEqual(added, ['color: "#123456"']);
  assert.deepEqual(before.split("\n").filter((l) => !fs.files.get(path)!.split("\n").includes(l)).sort(), ["  secret-agenda: { type: text, secret: true }", 'color: "#edae49"'].sort(), "only the edited lines changed");
  await v.undo();
  assert.equal(fs.files.get(path), before);
  assert.equal(v.schemas.resolve("capital")!.color, "#edae49");
  // stale base text is refused
  const r2 = await v.apply("x", [{ kind: "setText", path, text: "name: X\n", baseText: "something else" }]);
  assert.ok(!r2.ok);
});

test("writeSchemaText keeps comments and writes one line per field", () => {
  const prev = "# my city schema\nname: City\nfields:\n  population: { type: number } # people\n  old: { type: text }\n";
  const out = writeSchemaText(prev, { name: "Town", fields: [{ name: "population", type: "number" }, { name: "size", type: "enum", values: ["a", "b"] }], marker: { size: 8 }, label: {} });
  assert.match(out, /^# my city schema/);
  assert.match(out, /population: \{ type: number \} # people/);
  assert.match(out, /size: \{ type: enum, values: \[ a, b \] \}/);
  assert.ok(!out.includes("old:"));
  assert.match(out, /name: Town/);
  assert.match(out, /map:\n  marker:\n    size: 8/);
  const fresh = writeSchemaText(null, { name: "Ship", icon: "anchor", fields: [], marker: {}, label: {} });
  assert.equal(fresh, "name: Ship\nicon: anchor\n");
});

test("outside edits to config and schemas are picked up", async () => {
  const { v, fs } = await loaded();
  v.watch();
  let world = 0;
  v.subscribe((c) => { if (c.world) world++; });
  fs.externalWrite("_worldbuilder/config.yaml", CONFIG.replace("units: m", "units: ft"));
  fs.externalWrite("_worldbuilder/types/ship.yaml", "name: Ship\nicon: anchor\n");
  await tick(20);
  assert.equal(v.config.spaces.varn.units, "ft");
  assert.ok(v.schemas.has("ship"));
  assert.ok(world >= 1);
  fs.externalDelete("_worldbuilder/types/ship.yaml");
  await tick(20);
  assert.ok(!v.schemas.has("ship"));
  v.close();
});

test("query language", async () => {
  const { v } = await loaded();
  assert.deepEqual(q(v, "type in (city)"), ["Greyford", "Varn"], "subtypes count (capital extends city)");
  assert.deepEqual(q(v, "type = capital"), ["Varn"]);
  assert.deepEqual(q(v, "type in (city, region) and population >= 10000"), ["Varn"]);
  assert.deepEqual(q(v, "population < 10000"), ["Greyford"]);
  assert.deepEqual(q(v, "region = [[Aldor]]"), ["Varn"]);
  assert.deepEqual(q(v, "region = aldor"), ["Varn"], "bare names match links");
  assert.deepEqual(q(v, "ruler = [[The Tide Queen]]"), ["Varn"], "links compare by the note they resolve to (alias)");
  assert.deepEqual(q(v, "tag:port"), ["Varn"], "parent tag matches nested tags");
  assert.deepEqual(q(v, "#major"), ["Varn"]);
  assert.deepEqual(q(v, "linksTo [[Varn]]"), ["Queen Isra"]);
  assert.deepEqual(q(v, '"harbor"'), ["Varn"]);
  assert.deepEqual(q(v, "harbor city"), ["Varn"], "adjacent words are joined with and");
  assert.deepEqual(q(v, "secret"), ["Fishmarket", "Plot"], "secret flag and secret folders");
  assert.deepEqual(q(v, "placed and not type = place and not type = map"), ["Fishmarket", "The Drowned Lantern"], "landmark has no schema here, so it isn't a place");
  assert.deepEqual(q(v, "placed and space = varn"), ["Fishmarket", "The Drowned Lantern"]);
  assert.deepEqual(q(v, "(type = region or size = town) and not has coords"), ["The Marches"]);
  assert.deepEqual(q(v, "has population"), ["Greyford", "Varn"]);
  assert.deepEqual(q(v, "region != [[Aldor]] and type = city"), ["Greyford"]);
  assert.deepEqual(q(v, "tags in (major)"), ["Varn"]);
  assert.deepEqual(q(v, "type = city -- comment at the end"), ["Greyford", "Varn"]);
  const empty = compileQuery("   ", ctxOf(v));
  assert.ok(empty.ok && empty.empty);
  for (const [src, re] of [
    ["type in (city", /closing \)/], ["population >=", /missing/], ["a and", /and/], ["[[Varn", /\]\]/],
    ["within [[Nowhere]]", /no note/], ["between 1040", /"and"/], ["(a) )", /\) without/],
  ] as const) {
    const c = compileQuery(src, ctxOf(v));
    assert.ok(!c.ok, src);
    assert.match((c as any).error, re, src);
  }
  assert.equal(andQueries("a", "", "b or c"), "(a) and (b or c)");
  assert.equal(andQueries(" x "), "x");
  assert.equal(queryValue("[[Aldor|A]]"), "[[Aldor]]");
  assert.equal(queryValue("The Marches"), '"The Marches"');
  assert.equal(queryValue("city"), "city");
});

test("quick switcher and full-text search", async () => {
  const { v } = await loaded();
  assert.ok(fuzzyScore("vrn", "Varn") > 0);
  assert.equal(fuzzyScore("xyz", "Varn"), -1);
  assert.ok(fuzzyScore("varn", "Varn") > fuzzyScore("varn", "Varn City"));
  assert.ok(fuzzyScore("dl", "The Drowned Lantern") > fuzzyScore("dl", "Muddy Hollow"), "word starts score higher");
  const hits = quickSwitch(v.notes.values(), "tide");
  assert.equal(hits[0].note.title, "Queen Isra");
  assert.ok(hits[0].viaAlias);
  assert.equal(quickSwitch(v.notes.values(), "vc")[0].note.title, "Varn City");
  const t = fullTextSearch(v.notes.values(), "harbor trade");
  assert.equal(t.length, 1);
  assert.equal(t[0].note.title, "Varn");
  assert.equal(t[0].snippets[0].text, "The harbor city. Trade with [[Greyford]].");
  assert.deepEqual(t[0].snippets[0].ranges, [[4, 10], [17, 22]]);
  assert.equal(t[0].snippets[0].line, 9, "line numbers count from the top of the file");
  assert.equal(fullTextSearch(v.notes.values(), '"ford."')[0].note.title, "Greyford");
});

test("secrets are kept out of player-safe lists", async () => {
  const { v } = await loaded();
  const safe = playerSafe(v.notes.values(), v.config).map((n) => n.title);
  assert.ok(!safe.includes("Fishmarket") && !safe.includes("Plot"));
  assert.ok(safe.includes("Varn"));
});

test("binary assets: write, refresh, cache-busting URL, removal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-assets-"));
  try {
    const fs = new NodeFileService(dir);
    const v = new Vault(fs);
    await v.load();
    const err = await v.writeAsset("_worldbuilder/assets/icons/castle.svg", new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x2f, 0x3e]));
    assert.equal(err, null);
    assert.equal(readFileSync(join(dir, "_worldbuilder/assets/icons/castle.svg"), "utf8"), "<svg/>");
    assert.equal(v.resolveAsset("castle.svg"), "_worldbuilder/assets/icons/castle.svg");
    assert.match(v.assetUrl("_worldbuilder/assets/icons/castle.svg"), /&v=\d+$/);
    assert.equal(await v.removeAsset("_worldbuilder/assets/icons/castle.svg"), null);
    assert.equal(v.resolveAsset("castle.svg"), undefined);
    assert.ok(existsSync(join(dir, ".trash/castle.svg")));
    await v.writeAsset("_worldbuilder/assets/icons/castle.svg", new Uint8Array([1]));
    await v.removeAsset("_worldbuilder/assets/icons/castle.svg");
    assert.ok(existsSync(join(dir, ".trash/castle 1.svg")), "trash keeps the extension");
    v.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("starter schemas all parse cleanly", () => {
  const set = new SchemaSet(Object.entries(STARTER_SCHEMAS).map(([t, y]) => parseSchema(t, y)));
  for (const t of set.types()) {
    const r = set.resolve(t)!;
    assert.deepEqual(r.errors, [], t);
    assert.ok(r.icon && r.color, t + " has an icon and colour");
    assert.deepEqual(parseNote("---\n" + STARTER_SCHEMAS[t] + "---\n").errors, [], t + " is valid YAML");
  }
  assert.ok(set.isA("battle", "event"));
});
