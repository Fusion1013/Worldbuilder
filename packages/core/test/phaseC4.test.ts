import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { NodeFileService } from "../src/node-file-service.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { envSnapshot, affectsEnvironment, watchedAttrs } from "../src/edit/knockon.ts";
import { resolveLocality } from "../src/locality.ts";
import { bleedAt, bleedValue, bleedZones } from "../src/planes/bleed.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";
import { rangeOf } from "../src/where.ts";

const ENV = 'attributes:\n  planar-bleed:\n    type: enum\n    values: [home, tenebris, dark-beyond, shadow, feralia, kaos, odd]   # Kaos is the villain\'s\n    multi: true\n  planar-strength: { type: number, range: [0, 10], combine: max }\n';
const CONFIG = 'secret-folders: [GM]\nspaces:\n  world: { units: km, plane: "[[Home]]" }\n  under: { units: m, plane: "[[Tenebris]]" }\n';
const map = (space: string, w: number, h: number) => `---\ntype: map\nspace: ${space}\nbounds: [[0, 0], [${w}, ${h}]]\n---\n`;
const plane = (props = "") => `---\ntype: plane\n${props}---\n`;
const rift = (props = "", to = "[[Tenebris]]") => `---\ntype: portal\ncoords: [100, 100]\nleads-to: "${to}"\nbleed-radius: 5\n${props}---\n`;
const ZONE = "name: Bleed zone\nfields:\n  planar-bleed: { type: text, provides: true }\n  planar-strength: { type: number, provides: true }\n";
const FILES: Record<string, string> = {
  "_worldbuilder/config.yaml": CONFIG, "_worldbuilder/environment.yaml": ENV, "_worldbuilder/types/zone.yaml": ZONE,
  ...Object.fromEntries(["place", "portal", "plane", "map"].filter((t) => STARTER_SCHEMAS[t]).map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "Home.md": plane(), "Tenebris.md": plane(), "Feralia.md": plane(), "Shadow Plane.md": plane(), "The Dark Beyond.md": plane(),
  "Maps/World.md": map("world", 400, 300), "Maps/Under.md": map("under", 40000, 30000),
  "Rift.md": rift("bleed-strength: 9\n"), "Samsier.md": "---\ntype: bird\nfound-in: planar-bleed is tenebris\n---\n",
};
const load = async (more: Record<string, string> = {}) => { const v = new Vault(new MemoryFileService({ ...FILES, ...more })); await v.load(); return v; };
const day = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const at = (v: Vault, x: number, y: number, t: number | null = null, space = "world") => { const a = resolveLocality(v, space, [x, y], t).attrs; return [a.get("planar-bleed")?.value, a.get("planar-strength")?.value]; };
const area = (x0: number, y0: number, x1: number, y1: number) => JSON.stringify({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } });
const near = (a: number, b: number, share = 0.01) => assert.ok(Math.abs(a - b) <= b * share, `${a} is not within ${share * 100}% of ${b}`);

test("the value of a plane: as it says, its name, an alias, its first word, what it is the plane of", async () => {
  const v = await load({ "Odd One.md": plane("bleeds-as: feralia\n"), "Night, Plane of Rest.md": plane("aliases: [Kaos]\n"), "Nowhere.md": plane(), "Plane of Odd.md": plane() });
  assert.deepEqual(["Tenebris.md", "The Dark Beyond.md", "Shadow Plane.md", "Odd One.md", "Night, Plane of Rest.md", "Nowhere.md", "Plane of Odd.md"].map((p) => bleedValue(v, p)),
    ["tenebris", "dark-beyond", "shadow", "feralia", "kaos", undefined, "odd"]);
  const open = await load({ "_worldbuilder/environment.yaml": "attributes:\n  planar-bleed: { type: enum }\n" });
  assert.equal(bleedValue(open, "The Dark Beyond.md"), "the-dark-beyond", "without a list, the name itself");
});

test("a circle round the rift: its area, its edge, and the locality's source", async () => {
  const v = await load(), [z] = bleedZones(v, "world", null);
  near(z.area, Math.PI * 25);
  assert.deepEqual([at(v, 100, 100), at(v, 104.9, 100), at(v, 105.2, 100)], [[["tenebris"], 9], [["tenebris"], 9], [undefined, undefined]]);
  const l = resolveLocality(v, "world", [100, 100], null);
  assert.deepEqual(l.attrs.get("planar-strength")!.source, { kind: "zone", note: "Rift.md", key: "bleed-strength" });
  const r = rangeOf(v, "Samsier.md", "world", null);
  near(r.area, Math.PI * 25); assert.equal(r.sampled, false, "worked out exactly");
});

test("the far side bleeds back, in the units of its own map, unless it is one way", async () => {
  const v = await load({ "Rift.md": rift("bleed-strength: 9\nexit: [20000, 10000]\n") });
  near(bleedZones(v, "under", null)[0].area, Math.PI * 5000 ** 2);
  assert.deepEqual(at(v, 24000, 10000, null, "under"), [["home"], 9]);
  const one = await load({ "Rift.md": rift("one-way: true\nexit: [20000, 10000]\n") });
  assert.equal(bleedZones(one, "under", null).length, 0);
  assert.deepEqual(at(one, 100, 100), [["tenebris"], undefined], "no strength given, none shown");
});

test("a range around a rift from the year it opened and none before, in either direction", async () => {
  const v = await load({ "Rift.md": rift('fc-date: "1300-01-01"\nfc-end: "1400-01-01"\nbleed-strength: 9\nbleed-radius@1350-01-01: 10\nbleed-strength@1380-01-01: 0\n') });
  const days = ["1299-06-01", "1300-06-01", "1360-06-01", "1385-06-01", "1410-06-01"].map((s) => day(v, s)), want = [0, 25, 100, 0, 0].map((x) => x * Math.PI);
  const read = (d: number) => rangeOf(v, "Samsier.md", "world", d).area;
  for (const order of [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0], [2, 0, 3, 1, 4, 1, 0]]) for (const i of order) if (want[i]) near(read(days[i]), want[i]); else assert.equal(read(days[i]), 0);
  assert.deepEqual(at(v, 100, 100, days[1]), [["tenebris"], 9], "the plain strength holds until the first dated one");
});

test("on every day around a change, a fresh vault agrees with the cached ranges", async () => {
  const text = rift('fc-date: "1300-01-05"\nopens: never\nleads-to@1300-01-09: "[[Feralia]]"\nleads-to@1300-01-02: "[[Tenebris]]"\ncoords@1300-01-07: [390, 100]\ncoords@1300-01-01: [100, 100]\nbleed-radius@1300-01-08: 8\n');
  const v = await load({ "Rift.md": text }), from = day(v, "1300-01-01");
  for (const i of [0, 9, 4, 5, 3, 6, 7, 8, 2, 1, 7, 4]) {
    const fresh = await load({ "Rift.md": text });
    assert.equal(rangeOf(v, "Samsier.md", "world", from + i).area, rangeOf(fresh, "Samsier.md", "world", from + i).area, `day ${i}`);
  }
  assert.ok(rangeOf(v, "Samsier.md", "world", from + 4).area > 0, "a closed portal bleeds too");
});

test("several planes, a place, a drawn zone on top, and a portal within one plane", async () => {
  const v = await load({ "Rift.md": rift("bleed-strength: 3\n").replace('"[[Tenebris]]"', '["[[Tenebris]]", "[[Feralia]]"]'), "Hall.md": "---\ntype: place\nspace: under\ncoords: [5000, 5000]\n---\n",
    "Way.md": rift("bleed-strength: 2\n", "[[Hall]]").replace("[100, 100]", "[200, 100]"), "Loop.md": rift("", "[[Shop]]").replace("[100, 100]", "[300, 100]"), "Shop.md": "---\ntype: place\ncoords: [310, 100]\n---\n",
    "Old zone.md": '---\ntype: zone\nplanar-bleed: shadow\nplanar-strength: 7\nshape: "[[old.geojson]]"\n---\n',
    "old.geojson": area(90, 90, 110, 110) });
  assert.deepEqual([(at(v, 100, 100)[0] as string[]).slice().sort(), at(v, 100, 100)[1]], [["feralia", "shadow", "tenebris"], 7], "planes add up, the higher strength counts");
  assert.deepEqual(at(v, 108, 108), [["shadow"], 7]);
  assert.deepEqual(at(v, 200, 100), [["tenebris"], 2]);
  assert.deepEqual(at(v, 5000, 5000, null, "under"), [["home"], 2]);
  assert.equal(bleedAt(v, v.get("Loop.md")!, null), undefined);
  assert.match(v.hints(v.get("Loop.md")!).map((h) => h.message).join(), /stays on one plane/);
});

test("what is wrong with bleed", async () => {
  const v = await load({ "Nowhere.md": plane("bleeds-as: feralla\n"), "Blank.md": plane(), "A.md": rift("bleed-strength: 12\n", "[[Blank]]"), "B.md": rift("").replace("bleed-radius: 5", "bleed-radius: -5"), "C.md": rift("bleed-strength: 3\n").replace("bleed-radius: 5\n", "") });
  const says = (p: string) => v.hints(v.get(p)!).map((h) => h.message).join("|");
  assert.match(says("Nowhere.md"), /did you mean feralia/); assert.match(says("A.md"), /0 to 10.*Blank has no planar-bleed value/); assert.match(says("B.md"), /below 0/); assert.match(says("C.md"), /not used without/);
  assert.equal(says("Rift.md"), "");
  const none = await load({ "_worldbuilder/environment.yaml": "attributes: {}\n" });
  assert.deepEqual(bleedZones(none, "world", null), []);
  assert.match(none.hints(none.get("Rift.md")!).map((h) => h.message).join(), /no planar-bleed attribute yet/);
});

test("moving or changing the portal is an edit of the environment", async () => {
  const v = await load();
  assert.ok(affectsEnvironment(v, ["Rift.md"], null)); assert.ok(!affectsEnvironment(v, ["Home.md"], null));
  assert.deepEqual(watchedAttrs(v, ["Rift.md"]), ["planar-bleed", "planar-strength"]);
  near(envSnapshot(v, "world", null, { area: [], attrs: [], edited: ["Rift.md"] }).ranges.get("Samsier.md")!, Math.PI * 25);
});

test("players: a secret portal, a known portal to a hidden plane, and the names in the vocabulary", async () => {
  const more = { "GM/Kaos.md": plane(), "Hole.md": rift("bleed-strength: 4\n", "[[Kaos]]").replace("[100, 100]", "[200, 200]"), "GM/Crack.md": rift("bleed-strength: 4\n").replace("[100, 100]", "[300, 200]") };
  const v = await load(more), p = await playerVault(v, { hideFuture: false });
  assert.deepEqual(at(v, 200, 200), [["kaos"], 4]);
  assert.equal(resolveLocality(v, "world", [200, 200], null).attrs.get("planar-bleed")!.secret, true, "marked for the GM");
  assert.deepEqual(at(p, 100, 100), [["tenebris"], 9]);
  assert.deepEqual([at(p, 200, 200), at(p, 300, 200)], [[undefined, undefined], [undefined, undefined]]);
  const text = [...playerFiles(v, { hideFuture: false }).files].map((x) => x.join("\n")).join("\n");
  assert.ok(!/kaos/i.test(text), "its name is nowhere, not in a comment either");
  assert.deepEqual(p.environment.attributes.get("planar-bleed")!.values, ["home", "tenebris", "dark-beyond", "shadow", "feralia", "odd"], "a value without a plane tells nothing");
  const used = await playerVault(await load({ ...more, "Bat.md": "---\ntype: bird\nfound-in: planar-bleed is kaos\n---\n" }), { hideFuture: false });
  assert.ok(used.environment.attributes.get("planar-bleed")!.values.includes("kaos"), "something they know uses it");
  const nested = await playerVault(await load({ ...more, "_worldbuilder/environment.yaml": "attributes:\n  planar-bleed:\n    type: enum\n    values: { kaos: [tenebris, feralia], home: [] }\n    multi: true\n" }), { hideFuture: false });
  assert.deepEqual(nested.environment.attributes.get("planar-bleed")!.values, ["tenebris", "feralia", "home"]);
});

test("players: secret attributes take the portal's own numbers with them", async () => {
  const v = await load({ "_worldbuilder/environment.yaml": ENV.replace("multi: true", "multi: true\n    secret: true").replace("combine: max", "combine: max, secret: true") });
  const p = await playerVault(v, { hideFuture: false });
  assert.deepEqual(Object.keys(p.get("Rift.md")!.data).filter((k) => k.startsWith("bleed")), []);
});

test("Erathis: the Emberdeep bleeds round the Caldera Rift, and something grows there", async () => {
  const v = new Vault(new NodeFileService(fileURLToPath(new URL("../../../examples/Erathis", import.meta.url)))); await v.load();
  const rift = v.get("Places/Caldera Rift.md")!, b = bleedAt(v, rift, v.present())!;
  assert.deepEqual([b.near!.values, b.far!.values], [["emberdeep"], ["waking-world"]]);
  near(rangeOf(v, "Life/Cinderbell.md", "world", v.present()).area, Math.PI * b.near!.radius ** 2);
  assert.deepEqual(v.hints(rift), []);
});
