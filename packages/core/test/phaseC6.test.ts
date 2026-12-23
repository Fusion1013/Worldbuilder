import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { journeyPath } from "../src/planes/journeys.ts";
import { waysToGet } from "../src/planes/ways.ts";
import { tradeNetwork } from "../src/population/trade.ts";
import { STARTER_POPULATION } from "../src/population/profile.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { playerVault } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";

const journey = (stops: string[], more = "") => `---\ntype: journey\nfc-date: "0100-01-01"\nfc-end: "0100-03-01"\n${more}stops:\n${stops.map((s) => `  - "${s}"\n`).join("")}---\n`;
const rift = (more = "") => `---\ntype: portal\nat: "[[City]]"\nleads-to: "[[Deep]]"\nexit: [20, 10]\n${more}---\n`;
const FILES: Record<string, string> = {
  "_worldbuilder/config.yaml": 'spaces:\n  world: { units: km, plane: "[[Home]]" }\n  deep: { units: km, plane: "[[Deep]]" }\n',
  ...Object.fromEntries(["place", "city", "portal", "plane", "map", "event", "journey", "resource", "deity"].filter((t) => STARTER_SCHEMAS[t]).map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "Home.md": "---\ntype: plane\n---\n", "Deep.md": "---\ntype: plane\n---\n",
  "Maps/World.md": "---\ntype: map\nspace: world\nbounds: [[0, 0], [1000, 1000]]\n---\n", "Maps/Deep map.md": "---\ntype: map\nspace: deep\nbounds: [[0, 0], [100, 100]]\n---\n",
  "Start.md": "---\ntype: city\nspace: world\ncoords: [100, 200]\n---\n", "City.md": "---\ntype: city\nspace: world\ncoords: [100, 100]\n---\n",
  "Outpost.md": "---\ntype: city\nspace: deep\ncoords: [20, 60]\n---\n", "Rift.md": rift(),
  "Trip.md": journey(["[[Start]]", "[[Outpost]]", "[[Start]]"]), "Ore.md": '---\ntype: resource\nplane: "[[Deep]]"\n---\n',
};
const load = async (more: Record<string, string> = {}) => { const v = new Vault(new MemoryFileService({ ...FILES, ...more })); await v.load(); return v; };
const day = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const drawn = (v: Vault, p = "Trip.md") => journeyPath(v, v.get(p)!, null).pieces.map((x) => `${x.space}: ${x.pts.map((q) => `${q.x},${q.y}`).join(" ")}`);
const checks = (v: Vault) => v.historyChecks().filter((x) => x.note.path === "Trip.md").map((x) => x.text);

test("a journey there and back is cut at the portal", async () => {
  const v = await load(), j = journeyPath(v, v.get("Trip.md")!, null);
  assert.deepEqual(drawn(v), ["world: 100,200 100,100", "deep: 20,10 20,60 20,10", "world: 100,100 100,200"]);
  assert.deepEqual(j.crossings.map((c) => [c.portal, !!c.back, c.shut]), [["Rift.md", false, undefined], ["Rift.md", true, undefined]]);
  const [a, b] = [j.pieces[0].pts, j.pieces[1].pts];
  assert.equal(a[1].day, b[0].day);
  // 100 km to the portal, 50 beyond it
  assert.ok(Math.abs((a[1].day! - a[0].day!) / (b[1].day! - a[0].day!) - 2 / 3) < 1e-9);
  assert.deepEqual(checks(v), []);
});

test("without a portal it is only cut, and on one map it isn't", async () => {
  const v = await load({ "Rift.md": rift().replace("[[Deep]]", "[[Home]]") });
  assert.deepEqual(drawn(v), ["world: 100,200", "deep: 20,60", "world: 100,200"]);
  assert.deepEqual(checks(v), []);
  const w = await load({ "Trip.md": journey(["[[Start]]", "[[City]]", "[[Nowhere]]", "[[Start]]"]) });
  assert.deepEqual(drawn(w), ["world: 100,200 100,100 100,200"]);
});

test("one-way portals only go one way, and a stop at the portal chooses it", async () => {
  const v = await load({ "Rift.md": rift("one-way: true\n") });
  assert.deepEqual(journeyPath(v, v.get("Trip.md")!, null).crossings.map((c) => c.portal), ["Rift.md", undefined]);
  const far = { "Far gate.md": "---\ntype: portal\nspace: world\ncoords: [900, 900]\nleads-to: \"[[Deep]]\"\n---\n" };
  const near = await load(far);
  assert.equal(journeyPath(near, near.get("Trip.md")!, null).crossings[0].portal, "Rift.md", "the least walking");
  const named = await load({ ...far, "Trip.md": journey(["[[Start]]", "[[Far gate]]", "[[Outpost]]"]) });
  assert.equal(journeyPath(named, named.get("Trip.md")!, null).crossings[0].portal, "Far gate.md");
  assert.deepEqual(drawn(named), ["world: 100,200 900,900", "deep: 20,60"], "no exit is known");
});

test("a portal between two places on one map cuts the line too", async () => {
  const v = await load({ "Rift.md": rift().replace("[[Deep]]", "[[Start]]").replace("exit: [20, 10]\n", ""), "Trip.md": journey(["[[City]]", "[[Start]]"]) });
  assert.deepEqual(drawn(v), ["world: 100,100", "world: 100,200"]);
});

test("a stop that is a plane goes no further than the exit", async () => {
  const v = await load({ "Trip.md": journey(["[[Start]]", "[[Deep]]", "[[City]]"]) });
  assert.deepEqual(drawn(v), ["world: 100,200 100,100", "deep: 20,10 20,10", "world: 100,100"]);
});

test("Checks warns when the portal was closed all the way", async () => {
  const shut = await load({ "Rift.md": rift('opens: "never"\n') });
  assert.equal(checks(shut).length, 2);
  assert.match(checks(shut)[0], /^goes from Start to Outpost through Rift, which is closed from /);
  const early = await load({ "Rift.md": rift('fc-date: "0200-01-01"\n') });
  assert.match(checks(early)[0], /which isn't there/);
  assert.deepEqual(checks(await load({ "Rift.md": rift("opens: unpredictable\n") })), []);
  // it opens for some days on the way out: the travelers wait for it
  const v = await load({ "Rift.md": rift('opens@0001-01-01: never\nopens@0100-01-28: always\nopens@0100-01-30: never\n'), "Trip.md": journey(["[[Start]] @ 0100-01-01", "[[Outpost]] @ 0100-02-01"]) });
  assert.deepEqual(checks(v), []);
  const d = journeyPath(v, v.get("Trip.md")!, null).crossings[0].day!;
  assert.ok(d >= day(v, "0100-01-28") && d < day(v, "0100-01-30"), String(d));
});

test("how to get it names the plane, the portals, where they are and their state", async () => {
  const v = await load({ "Way out.md": '---\ntype: portal\nspace: deep\ncoords: [5, 5]\nleads-to: "[[Start]]"\nopens: never\n---\n', "Drain.md": '---\ntype: portal\nspace: deep\ncoords: [6, 6]\nleads-to: "[[Start]]"\none-way: true\n---\n', "Stone.md": '---\ntype: resource\nplane: "[[Home]]"\n---\n', "God.md": '---\ntype: deity\nplane: "[[Deep]]"\n---\n' });
  assert.deepEqual(waysToGet(v, v.get("Ore.md")!, null), [{ plane: "Deep.md", home: false, ways: [{ portal: "Rift.md", place: { how: "at", note: "City.md" }, state: "open" }, { portal: "Way out.md", place: { how: "to", note: "Start.md" }, state: "closed" }] }]);
  assert.deepEqual(waysToGet(v, v.get("Stone.md")!, null), [{ plane: "Home.md", home: true, ways: [] }]);
  assert.deepEqual(waysToGet(v, v.get("God.md")!, null), []);
});

test("players aren't told of a secret portal", async () => {
  const v = await load({ "Rift.md": rift("secret: true\n") }), p = await playerVault(v, { hideFuture: false });
  assert.deepEqual(waysToGet(p, p.get("Ore.md")!, null)[0].ways, []);
  assert.deepEqual(journeyPath(p, p.get("Trip.md")!, null).crossings.map((c) => c.portal), [undefined, undefined]);
});

// ---------- grain ----------
const pop = (portals: boolean, more = "") => STARTER_POPULATION.replace(/portals: false/, `portals: ${portals}`) + more;
const town = (space: string, at: string, more: string) => `---\ntype: city\nspace: ${space}\ncoords: ${at}\n${more}---\n`;
const GRAIN = {
  "City.md": town("world", "[100, 100]", "population: 20000\nexports: 0.5\n"), "Outpost.md": town("deep", "[20, 20]", "population: 1000\nimports: 0.5\nimport-cap: 0.9\n"),
  "Start.md": town("world", "[600, 600]", ""),
};
const fed = (v: Vault, s = "0100-06") => tradeNetwork(v, day(v, s)).delivered.get("Outpost.md");
const POP = "_worldbuilder/calc/population.yaml";

test("grain goes through portals only when the author says so", async () => {
  assert.equal(fed(await load({ ...GRAIN, [POP]: pop(false) })), 0);
  assert.equal(fed(await load({ ...GRAIN, [POP]: pop(true), "Rift.md": rift("trade: false\n") })), 0);
  assert.equal(fed(await load({ ...GRAIN, [POP]: pop(false), "Rift.md": rift("trade: true\n") })), 1);
  const v = await load({ ...GRAIN, [POP]: pop(true) }), net = tradeNetwork(v, day(v, "0100-06")), f = net.flows.find((x) => x.to === "Outpost.md")!;
  assert.deepEqual(v.population.errors, []);
  assert.deepEqual([f.from, f.modes, f.portals, net.edges.find((e) => e.mode === "portal")!.km], ["City.md", ["portal"], ["Rift.md"], 10]);
});

test("grain needs an open portal, the right way, within a day's haul", async () => {
  const on = { ...GRAIN, [POP]: pop(true) };
  const v = await load({ ...on, "Rift.md": rift("opens@0001-01-01: never\nopens@0104-01-01: always\nopens@0106-01-01: never\n") });
  assert.deepEqual(["0103-06", "0104-06", "0105-12", "0106-06"].map((s) => fed(v, s)), [0, 1, 1, 0], "by year, inside one decade");
  assert.equal(fed(await load({ ...on, "Rift.md": rift("one-way: true\n") })), 1);
  const back = '---\ntype: portal\nspace: deep\ncoords: [20, 10]\nleads-to: "[[City]]"\none-way: true\n---\n';
  assert.equal(fed(await load({ ...on, "Rift.md": back })), 0, "it only leads out");
  assert.equal(fed(await load({ ...on, "Rift.md": back.replace("one-way: true\n", "") })), 1);
  assert.equal(fed(await load({ ...on, "Outpost.md": GRAIN["Outpost.md"].replace("[20, 20]", "[20, 60]") })), 0, "50 km from the exit");
});
