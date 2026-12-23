import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { NodeFileService } from "../src/node-file-service.ts";
import { planeMapPlan, planeOf, planeOfSpace, planeSpaceErrors, planeSpaces, setSpacePlane, spaceGroups } from "../src/planes/planes.ts";
import { portalAt, portalEndsOn, portalIssues, portalsTo } from "../src/planes/portals.ts";
import { compileQuery } from "../src/query.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";
import { parseConfig } from "../src/world.ts";

const CONFIG = '# the world\nsecret-folders: [GM]\nspaces:\n  world: { units: km, plane: "[[Home]]" }\n  town: { units: m, parent: world }\n  deep:\n    units: mi   # odd\n    plane: "[[Deep]]"\n';
const map = (space: string) => `---\ntype: map\nspace: ${space}\nbounds: [[0, 0], [100, 50]]\n---\n`;
const FILES: Record<string, string> = {
  "_worldbuilder/config.yaml": CONFIG, ...Object.fromEntries(["place", "portal", "plane", "map"].filter((t) => STARTER_SCHEMAS[t]).map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "Home.md": "---\ntype: plane\nkind: material\n---\n", "Deep.md": "---\ntype: plane\nkind: inner\n---\n", "Far.md": "---\ntype: plane\nkind: inner\n---\n",
  "Maps/World.md": map("world"), "Maps/Deep map.md": map("deep"),
  "Camp.md": "---\ntype: place\nspace: deep\ncoords: [30, 20]\n---\n", "Shop.md": "---\ntype: place\nspace: town\ncoords: [3, 2]\n---\n",
  "Lost.md": '---\ntype: place\nplane: "[[Far]]"\n---\n', "Ore.md": '---\ntype: metal\nplane: "[[Deep]]"\n---\n',
  "Rift.md": '---\ntype: portal\ncoords: [10, 10]\nleads-to: "[[Deep]]"\nexit: [40, 25]\n---\n',
};
const load = async (more: Record<string, string> = {}) => { const v = new Vault(new MemoryFileService({ ...FILES, ...more })); await v.load(); return v; };
const portal = (props: string) => `---\ntype: portal\ncoords: [10, 10]\n${props}\n---\n`;

test("which plane a space and a place are on", async () => {
  const v = await load();
  assert.deepEqual(["world", "town", "deep", "nowhere"].map((s) => planeOfSpace(v, s)), ["Home.md", "Home.md", "Deep.md", undefined]);
  assert.deepEqual(["Camp.md", "Shop.md", "Lost.md", "Ore.md"].map((p) => planeOf(v, v.get(p)!, null)), ["Deep.md", "Home.md", "Far.md", undefined], "a metal's plane is where it is found, not where the note is");
  assert.deepEqual([planeSpaces(v, "Home.md"), planeSpaces(v, "Far.md")], [["world"], []]);
});

test("`on-plane` in filters", async () => {
  const v = await load(), found = (q: string) => { const c = compileQuery(q, v.queryContext(null)); assert.ok(c.ok, q); return [...v.notes.values()].filter(c.test).map((n) => n.title).sort(); };
  assert.deepEqual(found("on-plane = [[Deep]]"), ["Camp"]);
  assert.deepEqual(found("on-plane = [[Far]]"), ["Lost"]);
  assert.deepEqual(found("on-plane = Home"), ["Rift", "Shop"]);
  assert.deepEqual(found("has on-plane"), ["Camp", "Lost", "Rift", "Shop"]);
});

test("an exit is the far end; a place it leads to is one too, on the plane it stands on", async () => {
  const v = await load({ "Way.md": portal('leads-to: "[[Camp]]"'), "Blind.md": portal('leads-to: "[[Deep]]"'), "Bare.md": portal('leads-to: "[[Far]]"\nexit: [1, 1]') });
  const at = (p: string) => portalAt(v, v.get(p)!, null);
  assert.deepEqual(at("Rift.md").far, { space: "deep", x: 40, y: 25, note: "Deep.md" });
  assert.deepEqual(at("Way.md").far, { space: "deep", x: 30, y: 20, note: "Camp.md" });
  assert.deepEqual(at("Way.md").planes, ["Deep.md"]);
  assert.equal(at("Blind.md").far, undefined);
  assert.equal(at("Bare.md").far, undefined, "a plane without a map has nowhere to show it");
  assert.deepEqual(portalEndsOn(v, "deep", null).map((x) => x.n.title).sort(), ["Rift", "Way"]);
  assert.deepEqual(portalEndsOn(v, "world", null), []);
  assert.deepEqual(portalsTo(v, "Deep.md", null).map((x) => x.n.title), ["Blind", "Rift", "Way"]);
});

test("a portal within one plane isn't one that leads there, and its place needs no second marker", async () => {
  const v = await load({ "City.md": "---\ntype: place\ncoords: [5, 5]\n---\n", "Circle.md": portal('leads-to: "[[City]]"') });
  assert.deepEqual(portalAt(v, v.get("Circle.md")!, null).planes, ["Home.md"]);
  assert.deepEqual(portalsTo(v, "Home.md", null), []);
  assert.deepEqual(portalEndsOn(v, "world", null), []);
});

test("a dated exit moves with the cursor, and nothing comes out before the portal is there", async () => {
  const v = await load({ "Rift.md": portal('leads-to: "[[Deep]]"\nfc-date: "0100-01-01"\nexit: [2, 2]\nexit@0100-01-01: [1, 1]\nexit@0200-01-01: [2, 2]') });
  const at = (s: string) => { const r = v.calendars.parse(s); return portalEndsOn(v, "deep", "error" in r ? assert.fail(r.error) : r.from).map((x) => x.portal.far.x); };
  assert.deepEqual([at("0050-01-01"), at("0150-01-01"), at("0250-01-01")], [[], [1], [2]]);
});

test("what is wrong with an exit, a space's plane, or a space with both", async () => {
  const v = await load({ "A.md": portal('leads-to: ["[[Deep]]", "[[Far]]"]\nexit: [1, 1]'), "B.md": portal('leads-to: "[[Camp]]"\nexit: [1, 1]'), "C.md": portal('leads-to: "[[Far]]"\nexit: [1, 1]'), "D.md": portal('leads-to: "[[Deep]]"\nexit: [900, 1]'),
    "_worldbuilder/config.yaml": CONFIG + '  odd: { plane: "[[Camp]]" }\n  gone: { plane: "[[Nobody]]" }\n' });
  const says = (p: string) => portalIssues(v, v.get(p)!).map((x) => x.message).join("|");
  assert.match(says("A.md"), /several places/); assert.match(says("B.md"), /comes out at Camp/); assert.match(says("C.md"), /Far has no map/); assert.match(says("D.md"), /outside the map/);
  assert.equal(says("Rift.md"), "");
  assert.match(planeSpaceErrors(v).join("|"), /Camp isn't a plane.*Nobody/);
  const c = parseConfig('spaces:\n  a: { plane: "[[X]]" }\n  b: { parent: a, plane: "[[Y]]" }\n');
  assert.match(c.errors.join(), /"b".*outermost/); assert.equal(c.spaces.b.plane, undefined);
  const two = await load({ "_worldbuilder/config.yaml": CONFIG + '  deep2: { plane: "[[Deep]]" }\n', "Maps/Deep 2.md": map("deep2") });
  assert.match(portalIssues(two, two.get("Rift.md")!)[0].message, /several maps/);
});

test("map pickers group by plane once two have maps", async () => {
  const v = await load(), g = (x: Vault) => spaceGroups(x, x.spaces()).map((s) => s.label);
  assert.deepEqual(g(v), ["Home: town (m)", "Home: world (km)", "Deep: deep (mi)"]);
  const w = await load({ "Maps/Deep map.md": "" });
  assert.deepEqual(g(w), ["deep (mi)", "town (m)", "world (km)"]);
});

test("a map for a plane: the space, the note, and the rest of the file as it was", async () => {
  const v = await load(), far = v.get("Far.md")!, ok = planeMapPlan(v, far, { title: "Far - Map", width: 400, height: 300, units: "km" });
  assert.ok(!("error" in ok));
  await v.apply("map", ok.ms);
  assert.deepEqual([ok.space, planeSpaces(v, "Far.md"), v.maps("far").map((m) => [m.title, m.bounds])], ["far", ["far"], [["Far - Map", [[0, 0], [400, 300]]]]]);
  assert.match(v.fileText("_worldbuilder/config.yaml")!, /# the world[\s\S]*units: mi +# odd/);
  assert.deepEqual(planeSpaceErrors(v), []);
  const again = planeMapPlan(v, far, { title: "Far - Coast", width: 4, height: 3, units: "km" });
  assert.equal("error" in again ? "" : again.space, "far-2");
  for (const [o, m] of [[{ title: "Far - Map" }, /already/], [{ title: "a/b" }, /contain/], [{ width: 0 }, /size/], [{ width: NaN }, /size/], [{ units: " " }, /measured/], [{ title: "" }, /name/]] as const) {
    const r = planeMapPlan(v, far, { title: "New", width: 1, height: 1, units: "km", ...o });
    assert.match("error" in r ? r.error : "", m);
  }
  const s = await load({ "GM/Pit.md": "---\ntype: plane\n---\n" }), pit = planeMapPlan(s, s.get("GM/Pit.md")!, { title: "Pit map", width: 1, height: 1, units: "km" });
  assert.ok(!("error" in pit)); assert.match(JSON.stringify(pit.ms), /secret: true/);
});

test("a map that is there already can be put on a plane", async () => {
  const v = await load({ "Maps/Loose.md": map("loose") });
  await v.apply("plane", [setSpacePlane(v, "loose", v.get("Far.md")!)]);
  assert.equal(planeOfSpace(v, "loose"), "Far.md");
});

test("players: a hidden plane takes its space, what is inside it, and the exit along", async () => {
  const v = await load({ "GM/Kaos.md": "---\ntype: plane\n---\n", "GM/Kaos map.md": map("kaos"), "Hole.md": portal('leads-to: "[[Kaos]]"\nexit: [7.125, 7]'),
    "_worldbuilder/config.yaml": CONFIG + '  # Kaos is the villain\'s\n  kaos: { units: km, plane: "[[Kaos]]" }\n  kaos-keep: { parent: kaos }\n  market: { parent: kaos, units: m }\n  void: { plane: "[[Kaos]]" }\n',
    "Stall.md": "---\ntype: place\nspace: market\ncoords: [1, 1]\n---\n", "Buoy.md": "---\ntype: place\nspace: void\ncoords: [1, 1]\n---\n" });
  const files = playerFiles(v, { hideFuture: false }).files, all = [...files].map((x) => x.join("\n")).join("\n");
  assert.ok(!/kaos/i.test(all), "its name is nowhere"); assert.ok(!all.includes("7.125"));
  const p = await playerVault(v, { hideFuture: false });
  assert.deepEqual(Object.keys(p.config.spaces), ["world", "town", "deep", "market", "void"], "what players have places in stays, without the plane");
  assert.equal(planeOfSpace(p, "deep"), "Deep.md");
  assert.equal(portalEndsOn(p, "deep", null).length, 1);
});

test("Erathis: through the rift to the Emberdeep's map and back", async () => {
  const v = new Vault(new NodeFileService(fileURLToPath(new URL("../../../examples/Erathis", import.meta.url)))); await v.load();
  const rift = v.get("Places/Caldera Rift.md")!, p = portalAt(v, rift, v.present());
  assert.deepEqual(v.maps("emberdeep")[0].bounds, [[0, 0], [600, 400]]);
  assert.equal(p.near!.space, "world"); assert.equal(p.far!.space, "emberdeep");
  assert.deepEqual(portalEndsOn(v, "emberdeep", v.present()).map((x) => x.n.title), ["Caldera Rift"]);
  assert.equal(portalAt(v, v.get("Places/The Moon Gate.md")!, null).far, undefined, "The Stillwater has no map");
  assert.equal(planeOf(v, v.get("Places/Cinderhold.md")!, null), "Cosmology/The Emberdeep.md");
  assert.deepEqual([...planeSpaceErrors(v), ...v.config.errors, ...portalIssues(v, rift)], []);
});
