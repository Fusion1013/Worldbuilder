import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { almanacSpan } from "../src/almanac/month.ts";
import { compileWhen, nextWhen, whenChoices, whenHolds } from "../src/almanac/when.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { NodeFileService } from "../src/node-file-service.ts";
import { nextOpening, openUntil, portalAt, portalIssues, portalOpenings, portals, portalState, portalsTo } from "../src/planes/portals.ts";
import { compileQuery } from "../src/query.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";
import { compileWhere } from "../src/where.ts";

const CAL = "name: C\nmonths:\n  - { name: Ice, days: 40 }\n  - { name: Sun, days: 37 }\nmoons:\n  - { name: Junon, cycle: 20 }\n";
const FULL = "phase Junon = full";
const load = async (files: Record<string, string>) => {
  const v = new Vault(new MemoryFileService({
    "_worldbuilder/config.yaml": "default-calendar: c\nsecret-folders: [GM]\n", "_worldbuilder/calendars/c.yaml": CAL,
    ...Object.fromEntries(["place", "portal", "plane"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
    "Deep.md": "---\ntype: plane\nkind: inner\n---\n", ...files,
  }));
  await v.load();
  return v;
};
const day = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const portal = (props: string) => `---\ntype: portal\ncoords: [10, 10]\nleads-to: "[[Deep]]"\n${props}---\n`;
const one = async (props: string, more: Record<string, string> = {}) => { const v = await load({ "P.md": portal(props), ...more }); return { v, n: v.get("P.md")! }; };

test("the states: always, never, unpredictable, needs and a broken condition", async () => {
  const at = async (props: string, t: string | null) => { const { v, n } = await one(props); return portalState(v, n, t === null ? null : day(v, t)); };
  for (const t of [null, "0010-01-05"]) {
    assert.equal(await at("", t), "open");
    assert.equal(await at("opens: always\n", t), "open");
    assert.equal(await at("opens: Never\n", t), "closed");
    assert.equal(await at("opens: unpredictable\n", t), "unpredictable");
    assert.equal(await at("needs: a silver key\n", t), "needs");
    assert.equal(await at("opens: never\nneeds: a silver key\n", t), "closed");
    assert.equal(await at("opens: phase Nomoon = full\n", t), "unknown", "never shown as open");
  }
  assert.equal(await at(`opens: ${FULL}\n`, null), "sometimes");
});

test("a condition opens and closes it, day by day", async () => {
  const { v, n } = await one(`opens: ${FULL}\n`), q = compileWhen(FULL, v);
  assert.ok(q.ok);
  const from = day(v, "0010-01-01");
  let open = 0;
  for (let d = from; d < from + 100; d++) { const s = portalState(v, n, d); assert.equal(s === "open", whenHolds(q, d), String(d)); if (s === "open") open++; }
  assert.ok(open >= 5 && open < 60);
  const next = nextOpening(v, n, from)!;
  assert.equal(portalState(v, n, next.from), "open");
  assert.equal(portalState(v, n, next.from - 1), "closed");
  assert.equal(openUntil(v, n, next.from), next.to);
  assert.equal(portalState(v, n, next.to + 1), "closed");
  assert.ok(nextOpening(v, n, next.from, -1)!.from < next.from);
});

test("a dated seal holds through full moons, and the next opening crosses it", async () => {
  const { v, n } = await one(`opens: ${FULL}\nopens@0010-01-01: ${FULL}\nopens@0011-01-01: never\nopens@0013-01-01: ${FULL}\n`);
  const a = day(v, "0011-01-01"), b = day(v, "0013-01-01"), q = compileWhen(FULL, v);
  assert.ok(q.ok);
  let full = 0;
  for (let d = a; d < b; d++) { if (whenHolds(q, d)) full++; assert.equal(portalState(v, n, d), "closed"); }
  assert.ok(full > 5);
  assert.deepEqual(portalOpenings(v, n, a, b - 1), []);
  const next = nextOpening(v, n, a)!, before = nextOpening(v, n, b, -1)!;
  assert.ok(next.from >= b && portalState(v, n, next.from) === "open");
  assert.ok(before.from < a && portalState(v, n, before.from) === "open");
  assert.equal(portalState(v, n, null), "sometimes");
});

test("an opening is cut to the portal's life", async () => {
  const { v, n } = await one('fc-date: "0010-01-01"\nfc-end: "0010-02-01"\n');
  const a = day(v, "0010-01-01"), z = day(v, "0010-02-01");
  assert.equal(portalState(v, n, a - 1), "gone");
  assert.equal(portalState(v, n, a), "open");
  assert.equal(portalState(v, n, z + 1), "gone");
  assert.equal(nextOpening(v, n, a - 50)!.from, a);
  assert.equal(nextOpening(v, n, z + 1), null);
  assert.ok(Number.isFinite(openUntil(v, n, a)!));
});

test("both ends, and the portals that lead to a plane", async () => {
  const v = await load({
    "A.md": portal("one-way: true\n"), "Room.md": '---\ntype: place\ncoords: [50, 60]\nplane: "[[Deep]]"\n---\n',
    "B.md": '---\ntype: portal\ncoords: [1, 1]\nleads-to: ["[[Room]]"]\n---\n', "C.md": '---\ntype: portal\ncoords: [1, 1]\nleads-to: ["[[A]]", "[[Room]]"]\n---\n', "D.md": "---\ntype: portal\n---\n",
  });
  const a = portalAt(v, v.get("A.md")!, null), b = portalAt(v, v.get("B.md")!, null), c = portalAt(v, v.get("C.md")!, null), d = portalAt(v, v.get("D.md")!, null);
  assert.equal(a.oneWay, true); assert.equal(a.far, undefined);
  assert.deepEqual([b.far!.x, b.far!.y, b.far!.note], [50, 60, "Room.md"]);
  assert.equal(c.far, undefined, "several destinations: no one far end");
  assert.deepEqual([d.to, d.near], [[], undefined]);
  assert.deepEqual(portalsTo(v, "Deep.md", null).map((x) => x.n.title), ["A", "B", "C"]);
  assert.equal(portals(v).length, 4);
});

test("filters: open, and not in any(…)", async () => {
  const { v } = await one(`opens: ${FULL}\n`, { "Q.md": portal("opens: never\n"), "R.md": portal("needs: a key\n"), "S.md": "---\ntype: place\nopen: true\n---\n" });
  const next = nextOpening(v, v.get("P.md")!, day(v, "0010-01-01"))!;
  const hits = (src: string, t: number | null) => { const q = compileQuery(src, v.queryContext(t)); return q.ok ? [...v.notes.values()].filter((n) => q.test(n)).map((n) => n.title).sort() : assert.fail(q.error); };
  assert.deepEqual(hits("open", next.from), ["P", "R"]);
  assert.deepEqual(hits("open", next.to + 1), ["R"]);
  assert.deepEqual(hits("open", null), ["R"]);
  assert.deepEqual(hits("open = true", null), ["S"], "a property called open still works");
  assert.deepEqual(hits("leads-to = [[Deep]] and open", null), ["R"]);
  const w = compileWhere("within 5 of any(open)", v);
  assert.ok(!w.ok && /influenced or open/.test(w.error), w.ok ? "" : w.error);
});

test("`open [[Portal]]` in conditions, and no loops", async () => {
  const { v, n } = await one(`opens: ${FULL}\n`, { "Q.md": portal("opens: open [[P]]\n"), "L.md": portal("opens: open [[M]]\n"), "M.md": portal("opens: open [[L]]\n") });
  const t = day(v, "0010-01-01"), next = nextOpening(v, n, t)!;
  assert.deepEqual(nextOpening(v, v.get("Q.md")!, t), next);
  const q = compileWhen("open [[P]]", v);
  assert.ok(q.ok);
  assert.equal(nextWhen(q, t)!.from, next.from);
  assert.ok(whenChoices(v).some((c) => c.group === "Portals" && c.src === "open [[P]]"));
  assert.equal(portalState(v, v.get("L.md")!, t), "unknown");
  assert.ok(!compileWhen("open [[Deep]]", v).ok);
});

test("hints and Checks", async () => {
  const { v, n } = await one("opens: phase Nomoon = full\n", { "Q.md": portal(`opens: ${FULL} and phase Junon = new\n`), "R.md": portal(`opens: ${FULL}\nopens@0010-01-01: never\n`), "S.md": portal(`opens: ${FULL}\n`) });
  assert.ok(v.hints(n).some((h) => h.key === "opens"));
  assert.ok(portalIssues(v, v.get("Q.md")!).some((x) => x.never), "never holds");
  assert.equal(portalIssues(v, v.get("R.md")!).length, 1, "the plain line holds on no day");
  assert.deepEqual(portalIssues(v, v.get("S.md")!), []);
  assert.deepEqual(v.historyChecks().filter((x) => x.kind === "portal").map((x) => x.note.title).sort(), ["P", "Q", "R"]);
});

test("the almanac marks openings by condition only", async () => {
  const { v, n } = await one(`opens: ${FULL}\n`, { "Always.md": portal("") });
  const t = day(v, "0010-01-01"), { entries } = almanacSpan(v, t, t + 60);
  assert.ok(entries.length >= 2 && entries.every((e) => e.kind === "portal" && e.n === n));
  assert.deepEqual(entries.map((e) => [e.from, e.to]), portalOpenings(v, n, t, t + 60).map((o) => [o.from, o.to]));
});

test("players: secret portals, destinations and conditions don't leak", async () => {
  const v = await load({
    "GM/Pit.md": "---\ntype: plane\n---\n", "GM/Rift.md": '---\ntype: portal\ncoords: [3, 3]\nleads-to: "[[Deep]]"\n---\n', "GM/Rite.md": "---\ntype: event\noccurs: every 10 days\n---\n",
    "A.md": '---\ntype: portal\ncoords: [1, 1]\nleads-to: "[[Pit]]"\nexit: [77, 88]\nexit@0010: [79, 89]\n---\n',
    "B.md": portal('opens: on [[Rite]]\nopens@0010-01-01: open [[Rift]]\nneeds: "a word from [[Rite]]"\n'),
    "C.md": portal("exit: [5, 6]\n"),
  });
  const files = playerFiles(v, { hideFuture: false }), text = [...(files instanceof Map ? files.entries() : Object.entries((files as any).files ?? files))].map((x) => JSON.stringify(x)).join("\n");
  for (const w of ["Pit", "Rift", "Rite", "77", "88", "79", "89"]) assert.ok(!text.includes(w), `${w} leaks`);
  const p = await playerVault(v, { hideFuture: false });
  assert.deepEqual(portalAt(p, p.get("A.md")!, null).to, []);
  assert.equal(portalState(p, p.get("B.md")!, day(v, "0011-01-01")), "unpredictable");
  assert.deepEqual(p.get("C.md")!.data.exit, [5, 6]);
});

test("Erathis: the Moon Gate follows the full moon, and stays shut through the war", async () => {
  const v = new Vault(new NodeFileService(fileURLToPath(new URL("../../../examples/Erathis", import.meta.url)))); await v.load();
  const gate = v.get("Places/The Moon Gate.md")!, rift = v.get("Places/Caldera Rift.md")!, q = compileWhen("phase Selune = full", v);
  assert.ok(q.ok);
  const now = v.present()!;
  for (let d = now; d < now + 90; d++) assert.equal(portalState(v, gate, d) === "open", whenHolds(q, d));
  for (let d = day(v, "1036-05-01"); d < day(v, "1039-08-20"); d++) assert.equal(portalState(v, gate, d), "closed");
  assert.equal(portalState(v, gate, null), "sometimes");
  assert.equal(portalState(v, rift, now), "open");
  assert.deepEqual(portalsTo(v, "Cosmology/The Emberdeep.md", now).map((x) => x.n.title), ["Caldera Rift"]);
  assert.deepEqual(portalsTo(v, "Cosmology/The Stillwater.md", now).map((x) => x.n.title), ["The Moon Gate"]);
  assert.deepEqual([...v.hints(gate), ...v.hints(rift), ...v.hints(v.get("Cosmology/The Emberdeep.md")!)], []);
});
