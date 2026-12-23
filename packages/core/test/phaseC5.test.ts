import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { spaceTransform } from "../src/edit/spacelink.ts";
import { resolveLocality } from "../src/locality.ts";
import { echoed, replacePlan } from "../src/planes/echo.ts";
import { echoChoices, planeMapPlan } from "../src/planes/planes.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";
import { rangeOf } from "../src/where.ts";

const CONFIG = 'secret-folders: [GM]\nspaces:\n  world: { units: km, plane: "[[Home]]", equator: 200, pole-distance: 400, surface: water }\n  shadow: { plane: "[[Shadow Plane]]", echo-of: world }\n';
const area = (x0: number, y0: number, x1: number, y1: number, space = "world") => JSON.stringify({ type: "Feature", properties: { space }, geometry: { type: "Polygon", coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } });
const line = (pts: number[][], space = "world") => JSON.stringify({ type: "Feature", properties: { space }, geometry: { type: "LineString", coordinates: pts } });
const FILES: Record<string, string> = {
  "_worldbuilder/config.yaml": CONFIG,
  "_worldbuilder/environment.yaml": "attributes:\n  biome: { type: enum, values: [forest, waste] }\n",
  ...Object.fromEntries(["place", "zone", "landmass", "island", "water-body", "river", "biome", "landmark", "region", "city", "portal", "plane", "map"].filter((t) => STARTER_SCHEMAS[t]).map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "Home.md": "---\ntype: plane\n---\n", "Shadow Plane.md": '---\ntype: plane\nechoes: "[[Home]]"\n---\n',
  "Maps/World.md": '---\ntype: map\nimage: "[[world.png]]"\nbounds: [[0, 0], [400, 300]]\nart: "[[world.art.json]]"\n---\n', "Maps/world.png": "x",
  "Maps/world.art.json": JSON.stringify({ version: 1, space: "world", style: {}, images: [], layers: [] }),
  "Maps/Shadow.md": "---\ntype: map\nspace: shadow\n---\n",
  "Land.md": '---\ntype: landmass\nshape: "[[land.geojson]]"\n---\n', "land.geojson": area(0, 0, 200, 200),
  "River.md": '---\ntype: river\nshape: "[[river.geojson]]"\n---\n', "river.geojson": line([[50, 0], [50, 200]]),
  "Wood.md": '---\ntype: biome\nbiome: forest\nshape: "[[wood.geojson]]"\n---\n', "wood.geojson": area(100, 100, 150, 150),
  "Realm.md": '---\ntype: region\nshape: "[[realm.geojson]]"\n---\n', "realm.geojson": area(0, 0, 100, 100),
  "Town.md": "---\ntype: city\ncoords: [60, 60]\n---\n", "Stone.md": "---\ntype: landmark\ncoords: [70, 70]\n---\n",
  "Eel.md": "---\ntype: animal\nfound-in: within 5 of river\n---\n", "Owl.md": "---\ntype: animal\nfound-in: biome is forest\n---\n", "Moss.md": '---\ntype: plant\nfound-in: within 5 of [[River]]\n---\n',
};
const load = async (more: Record<string, string> = {}) => { const v = new Vault(new MemoryFileService({ ...FILES, ...more })); await v.load(); return v; };
const names = (v: Vault, space = "shadow", t: number | null = null) => echoed(v, space, t).map((n) => n.title).sort();
const day = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const NO_RIVER = '---\ntype: river\nspace: shadow\nreplaces: "[[River]]"\n---\n';
const errors = (v: Vault) => [...v.config.errors, ...v.relationErrors()];

test("an echo with no notes shows the land and rivers, but no towns or borders", async () => {
  const v = await load();
  assert.deepEqual(errors(v), []);
  assert.deepEqual(names(v), ["Land", "River", "Stone", "Wood"]);
  assert.deepEqual(v.placedAt("shadow", null).map((x) => x.place), [{ space: "shadow", x: 70, y: 70, echo: "world" }]);
  assert.ok(v.shapesIn("world", null).every((x) => !x.s.echo));
  const l = resolveLocality(v, "shadow", [120, 120], null);
  assert.deepEqual([l.surface?.value, l.attrs.get("biome")?.value, l.river?.distance, l.latitude], ["land", "forest", 70, 18]);
  assert.equal(resolveLocality(v, "shadow", [300, 20], null).surface?.value, "water", "the parent's default surface");
  for (const p of ["Eel.md", "Owl.md", "Moss.md"]) assert.equal(rangeOf(v, p, "shadow", null).area, rangeOf(v, p, "world", null).area);
  assert.equal(v.spaceDef("shadow").units, "km");
  assert.deepEqual(v.spaceBounds("shadow"), [[0, 0], [400, 300]]);
  assert.deepEqual(spaceTransform(v, "shadow", "world"), { sx: 1, sy: 1, tx: 0, ty: 0 });
});

test("echo-keeps says what shows through, and portals never do", async () => {
  const v = await load({ "_worldbuilder/config.yaml": CONFIG.replace("echo-of: world", "echo-of: world, echo-keeps: [landmass, city, region, portal, nonsense]"), "Rift.md": "---\ntype: portal\ncoords: [5, 5]\n---\n" });
  assert.deepEqual(names(v), ["Land", "Realm", "Town"]);
  assert.equal(errors(v).length, 2);
});

test("moving a coast in the parent moves it in the echo", async () => {
  const v = await load(), before = v.shapeOn(v.get("Land.md")!, "shadow", null)!.shape;
  assert.equal(resolveLocality(v, "shadow", [250, 100], null).surface?.value, "water");
  await v.apply("move", [{ kind: "setText", path: "land.geojson", text: area(0, 0, 300, 200), baseText: v.fileText("land.geojson") }]);
  assert.notDeepEqual(v.shapeOn(v.get("Land.md")!, "shadow", null)!.shape, before);
  assert.equal(resolveLocality(v, "shadow", [250, 100], null).surface?.value, "land");
});

test("a removed river is gone from the echo, its locality and its ranges, and still there in the parent", async () => {
  const v = await load({ "No River.md": NO_RIVER });
  assert.deepEqual(names(v), ["Land", "Stone", "Wood"]);
  assert.equal(resolveLocality(v, "shadow", [60, 60], null).river, undefined);
  assert.equal(resolveLocality(v, "world", [60, 60], null).river?.distance, 10);
  for (const p of ["Eel.md", "Moss.md"]) { assert.equal(rangeOf(v, p, "shadow", null).area, 0); assert.ok(rangeOf(v, p, "world", null).area > 1000); }
  assert.deepEqual(v.hints(v.get("No River.md")!).filter((h) => h.key === "replaces"), []);
});

test("a changed forest stands in for the parent's, from the year it has", async () => {
  const v = await load({ "Dead Wood.md": '---\ntype: biome\nspace: shadow\nreplaces: "[[Wood]]"\nfc-date: "1200-01-01"\nbiome: waste\nshape: "[[dead.geojson]]"\n---\n', "dead.geojson": area(100, 100, 120, 120, "shadow") });
  const at = (s: string, space = "shadow") => resolveLocality(v, space, [110, 110], day(v, s)).attrs.get("biome")?.value;
  for (const order of [["1190-01-01", "1210-01-01"], ["1210-01-01", "1190-01-01"]]) for (const s of order) {
    const late = s.startsWith("121");
    assert.equal(at(s), late ? "waste" : "forest"); assert.equal(at(s, "world"), "forest");
    assert.equal(rangeOf(v, "Owl.md", "shadow", day(v, s)).area, late ? 0 : 2500);
  }
});

test("replaces can be dated", async () => {
  const v = await load({ "Dry.md": '---\ntype: river\nspace: shadow\nreplaces@1200-01-01: "[[River]]"\n---\n' });
  assert.equal(names(v, "shadow", day(v, "1100-01-01")).includes("River"), true);
  assert.equal(names(v, "shadow", day(v, "1300-01-01")).includes("River"), false);
});

test("chains, loops and echoes inside another map are errors, and show nothing", async () => {
  const spaces = '  a: { echo-of: shadow }\n  b: { echo-of: b }\n  c: { echo-of: world, parent: world }\n  d: { echo-of: nowhere }\n  e: { echo-of: f }\n  f: { echo-of: e }\n  g: { echo-of: world, units: m }\n';
  const v = await load({ "_worldbuilder/config.yaml": CONFIG + spaces }), e = errors(v);
  assert.equal(e.length, 7, e.join("\n"));
  for (const s of ["a", "b", "c", "d", "e", "f"]) assert.deepEqual(names(v, s), []);
  assert.equal(names(v, "g").length, 4);
});

test("hints for a replaces that does nothing", async () => {
  const v = await load({ "A.md": '---\ntype: river\nreplaces: "[[River]]"\n---\n', "B.md": '---\ntype: city\nspace: shadow\nreplaces: ["[[Town]]", "[[Nope]]"]\n---\n', "C.md": '---\ntype: person\nreplaces: "[[Old King]]"\n---\n' });
  assert.deepEqual(["A.md", "B.md", "C.md"].map((p) => v.hints(v.get(p)!).filter((h) => h.key === "replaces").length), [1, 2, 0]);
});

test("the map takes the parent's image and art, until it has its own", async () => {
  const v = await load(), [m] = v.maps("shadow");
  assert.deepEqual([m.image, m.bounds, m.echoOf], ["[[world.png]]", [[0, 0], [400, 300]], "Maps/World.md"]);
  assert.deepEqual([v.artFor("Maps/Shadow.md", null).path, v.artFor("Maps/Shadow.md", null).from], ["Maps/world.art.json", "Maps/World.md"]);
  const own = await load({ "Maps/Shadow.md": '---\ntype: map\nspace: shadow\nart: "[[own.art.json]]"\n---\n', "Maps/own.art.json": FILES["Maps/world.art.json"] });
  assert.equal(own.artFor("Maps/Shadow.md", null).from, undefined);
  assert.equal(own.maps("shadow")[0].echoOf, undefined);
});

test("Change it here and Take it away here make the replacing note", async () => {
  const v = await load({ "Wood.md": '---\ntype: biome\nbiome: forest\naliases: [Old Wood]\npart-of: "[[Realm]]"\nshape: "[[wood.geojson]]"\n---\n' });
  const c = replacePlan(v, v.get("Wood.md")!, "shadow", null, "change");
  assert.ok(!("error" in c)); if ("error" in c) return;
  assert.ok((await v.apply("x", c.ms)).ok);
  const n = v.get(c.path)!;
  assert.equal(c.path, "Wood (Shadow Plane).md");
  assert.deepEqual(n.data, { type: "biome", space: "shadow", replaces: "[[Wood]]", biome: "forest", shape: "[[wood-shadow-plane.geojson]]" });
  assert.equal(v.shapeAt(n, null)!.space, "shadow");
  assert.deepEqual(v.shapesIn("shadow", null).filter((x) => x.n.type === "biome").map((x) => x.n.title), ["Wood (Shadow Plane)"]);
  assert.ok("error" in replacePlan(v, v.get("Wood.md")!, "shadow", null, "remove"), "it no longer shows through");
  const r = replacePlan(v, v.get("Stone.md")!, "shadow", null, "remove");
  if ("error" in r) return assert.fail(r.error);
  await v.apply("y", r.ms);
  assert.deepEqual(v.placedAt("shadow", null), []);
  assert.ok("error" in replacePlan(v, v.get("Town.md")!, "shadow", null, "change"));
});

test("a map that echoes another, made from the plane's page", async () => {
  const v = await load({ "_worldbuilder/config.yaml": 'spaces:\n  world: { units: km, plane: "[[Home]]" }\n', "Maps/Shadow.md": "" });
  const n = v.get("Shadow Plane.md")!;
  assert.deepEqual(echoChoices(v, n), ["world"]);
  const p = planeMapPlan(v, n, { title: "Dark", width: 0, height: 0, units: "", echoOf: "world" });
  if ("error" in p) return assert.fail(p.error);
  await v.apply("x", p.ms);
  assert.equal(names(v, p.space).length, 4);
  assert.deepEqual(errors(v), []);
});

test("players: a secret change isn't told, and an echo of a secret map has no land", async () => {
  const v = await load({ "GM/No River.md": NO_RIVER, "GM/Vault.md": "---\ntype: landmark\nspace: shadow\ncoords: [9, 9]\n---\n", "Lair.md": '---\ntype: landmark\nsecret: true\ncoords: [8, 8]\n---\n', "Pub.md": '---\ntype: landmark\nspace: shadow\nreplaces: "[[Lair]]"\n---\n' });
  assert.deepEqual(names(v), ["Land", "Stone", "Wood"]);
  const { files, assets } = playerFiles(v, { hideFuture: false }) as any, p = await playerVault(v, { hideFuture: false }) as any;
  void assets;
  const pv: Vault = p.vault ?? p;
  assert.deepEqual(names(pv), ["Land", "River", "Stone", "Wood"]);
  assert.ok(![...files.values()].some((x: unknown) => typeof x === "string" && /Lair|No River/.test(x)));
  const w = await load({ "_worldbuilder/config.yaml": 'spaces:\n  world: { units: km }\n  deep: { plane: "[[Deep]]" }\n  shadow: { echo-of: deep }\n', "Deep.md": "---\ntype: plane\nsecret: true\n---\n", "Pit.md": "---\ntype: landmark\nspace: deep\ncoords: [1, 1]\nsecret: true\n---\n" });
  const text = (playerFiles(w, { hideFuture: false }) as any).files.get("_worldbuilder/config.yaml") as string;
  assert.ok(!/deep/i.test(text), text);
});

test("the locality, places and shapes of a world without echoes are untouched", async () => {
  const a = await load(), b = await load({ "_worldbuilder/config.yaml": CONFIG.replace(", echo-of: world", "") });
  assert.deepEqual(a.shapesIn("world", null).map((x) => [x.n.path, x.s]), b.shapesIn("world", null).map((x) => [x.n.path, x.s]));
  assert.deepEqual([b.shapesIn("shadow", null), b.placedAt("shadow", null)], [[], []]);
});
