import { test } from "node:test";
import assert from "node:assert/strict";
import { compileWhen, neverHolds, nextWhen, whenChoices, whenHolds, whenSpans } from "../src/almanac/when.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { boardData, boardSettings } from "../src/relations/board.ts";
import { playerFiles } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";

const CAL = "name: C\nmonths:\n  - { name: Ice, days: 40 }\n  - { name: Sun, days: 37 }\nmoons:\n  - { name: Junon, cycle: 20 }\n";
const load = async (files: Record<string, string>) => {
  const v = new Vault(new MemoryFileService({ "_worldbuilder/config.yaml": "default-calendar: c\n", "_worldbuilder/calendars/c.yaml": CAL, ...files }));
  await v.load();
  return v;
};
const day = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const when = (v: Vault, src: string) => { const q = compileWhen(src, v); return q.ok ? q : assert.fail(`${src}: ${q.error}`); };
const wrong = (v: Vault, src: string) => { const q = compileWhen(src, v); return q.ok ? assert.fail(`${src} should be an error`) : q.error; };

// ---------- relation kinds ----------

const TYPES = {
  "_worldbuilder/types/plane.yaml": "name: Plane\nextends: entry\n",
  "_worldbuilder/types/deity.yaml": 'name: Deity\nextends: entry\nfields:\n  plane: { type: links, relation: "attuned to" }\n',
  "_worldbuilder/types/metal.yaml": 'name: Metal\nextends: entry\nfields:\n  plane: { type: link, relation: "found on" }\n',
  "_worldbuilder/types/beast.yaml": "name: Beast\nextends: entry\n",   // says nothing about `plane`
};
const permutations = <T>(xs: T[]): T[][] => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])));

test("what a type says about a link holds, whatever note is read first", async () => {
  const notes = ["deity", "metal", "beast"], seen = new Set<string>();
  for (const names of permutations(["A", "B", "C"])) for (const order of permutations(notes)) {
    const v = await load({ ...TYPES, "Z.md": "---\ntype: plane\n---\n", ...Object.fromEntries(order.map((t, i) => [`${names[i]}.md`, `---\ntype: ${t}\nplane: "[[Z]]"\n---\n`])) });
    const type = (id: string) => v.get(id)!.type;
    const g = v.relationGraph(null);
    assert.deepEqual(g.edges.map((e) => [type(e.from), e.category, e.labelFrom, e.labelTo]).sort(), [
      ["beast", "link", "plane", "plane"], ["deity", "other", "attuned to", "attuned to"], ["metal", "other", "found on", "found on"],
    ]);
    seen.add(JSON.stringify(g.kind("plane")));
    const b = boardData(v, boardSettings({ scope: "type != nothing" }), null);
    assert.deepEqual(b.edges.map((e) => type(e.from)).sort(), ["deity", "metal"], "the board draws the two that are defined");
  }
  assert.equal(seen.size, 1, "one kind for every order");
});

test("a pair linked both ways by a symmetric property: the defined side counts", async () => {
  const types = { "_worldbuilder/types/town.yaml": 'name: Town\nextends: entry\nfields:\n  twin: { type: link, relation: "twinned with", symmetric: true }\n', "_worldbuilder/types/camp.yaml": "name: Camp\nextends: entry\n" };
  for (const [a, b] of [["town", "camp"], ["camp", "town"]]) {
    const v = await load({ ...types, "A.md": `---\ntype: ${a}\ntwin: "[[B]]"\n---\n`, "B.md": `---\ntype: ${b}\ntwin: "[[A]]"\n---\n` });
    assert.deepEqual(v.relationGraph(null).edges.map((e) => [e.category, e.labelFrom, e.labelTo, e.sources.length]), [["other", "twinned with", "twinned with", 2]]);
  }
});

// ---------- every N days ----------

test("every N days: counted from a date, before it too, and the same both ways", async () => {
  const v = await load({});
  for (const N of [1, 3, 10, 1000]) for (const from of [undefined, "0002-01-07", '"0002-01-07"']) {
    const q = when(v, `every ${N} days${from ? ` from ${from}` : ""}`), start = from ? day(v, "0002-01-07") : 0;
    for (const d of [start, start + N, start - N, start - 7 * N]) assert.ok(whenHolds(q, d), `${N} from ${from}: ${d}`);
    if (N === 1) continue;
    assert.ok(!whenHolds(q, start + 1) && !whenHolds(q, start - 1));
    const a = start - 5 * N - 1, b = start + 5 * N + 1, ahead: number[] = [], back: number[] = [];
    for (let d = a; ;) { const r = nextWhen(q, d)!; if (r.from > b) break; assert.equal(r.to, r.from); ahead.push(d = r.from); }
    for (let d = b; ;) { const r = nextWhen(q, d, -1)!; if (r.from < a) break; back.push(d = r.from); }
    assert.equal(ahead.length, 11);
    assert.deepEqual(back.reverse(), ahead);
    assert.deepEqual(whenSpans(q, a, b).map((s) => s.from), ahead);
    assert.ok(!neverHolds(q));
  }
});

test("every N days works with and, or, not and within", async () => {
  const v = await load({}), brute = (f: (d: number) => boolean) => Array.from({ length: 401 }, (_, i) => i - 200).filter(f), mod = (d: number, n: number) => ((d % n) + n) % n;
  const got = (src: string) => { const q = when(v, src); return brute((d) => whenHolds(q, d)); };
  const spans = (src: string) => whenSpans(when(v, src), -200, 200).flatMap((s) => Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i)).filter((d) => d >= -200 && d <= 200);
  for (const [src, f] of [
    ["every 6 days and every 10 days", (d) => mod(d, 30) === 0],
    ["every 6 days or every 10 days", (d) => mod(d, 6) === 0 || mod(d, 10) === 0],
    ["not every 2 days", (d) => mod(d, 2) !== 0],
    ["within 2 days after (every 10 days)", (d) => mod(d, 10) === 1 || mod(d, 10) === 2],
  ] as [string, (d: number) => boolean][]) { assert.deepEqual(got(src), brute(f), src); assert.deepEqual(spans(src), brute(f), src); }
});

test("every N days: mistakes say what is missing", async () => {
  const v = await load({});
  for (const src of ["every", "every 0 days", "every 2.5 days", "every days", "every -3 days"]) assert.match(wrong(v, src), /every needs a number of days/, src);
  assert.match(wrong(v, "every 10"), /every 10 needs "days"/);
  assert.match(wrong(v, "every 10 weeks"), /every 10 needs "days"/);
  assert.match(wrong(v, "every 10 days from"), /from needs a date/);
  for (const src of ["every 10 days from 0002", "every 10 days from 0002-01"]) assert.match(wrong(v, src), /a date with a day/, src);
  wrong(v, "every 10 days from 0002-09-01");
  wrong(v, "every 10 days from *-01-01");
  assert.match(wrong(v, "evry 10 days"), /did you mean every/);
  assert.ok(whenChoices(v).some((c) => c.src === "every 10 days"));
  for (const c of whenChoices(v)) when(v, c.src);
});

// ---------- conditions players may not read ----------

test("players: a condition that names a hidden note goes, in every dated version", async () => {
  const v = await load({
    "_worldbuilder/types/portal.yaml": "name: Portal\nextends: entry\n", "_worldbuilder/types/rift.yaml": "name: Rift\nextends: portal\n",
    "Cult.md": "---\ntype: event\nsecret: true\nfc-date: 0001-01-05\n---\n", "Fair.md": "---\ntype: event\nfc-date: 0001-01-06\n---\n",
    "Gate.md": '---\ntype: portal\nopens: "on [[Cult]]"\nopens@0002-01-01: "within 2 days of (on Cult)"\nopens@0003-01-01: "on [[Fair]]"\nopens@0004-01-01: never\nopens@0005-01-01: every 10 days from 0001-01-01\n---\n',
    "Rift.md": '---\ntype: rift\nopens: "on [[Cult]]"\n---\n',
    "Rite.md": '---\ntype: event\noccurs: "on [[Cult]]"\noccurs@0002-01-01: "on [[Cult]]"\noccurs@0003-01-01: "on [[Fair]]"\n---\n',
    "Inn.md": '---\ntype: entry\nopens: "at dusk, ask for [[Fair]]"\n---\n',
  });
  const { files } = playerFiles(v, { hideFuture: false });
  for (const [path, text] of files) assert.ok(!/cult/i.test(text), `${path} names the cult`);
  const p = new Vault(new MemoryFileService(Object.fromEntries(files)));
  await p.load();
  const gate = p.get("Gate.md")!.data;
  assert.equal(gate.opens, "unpredictable");   // not left out, which would mean always open
  assert.equal(gate["opens@0002-01-01"], "unpredictable");
  assert.equal(gate["opens@0003-01-01"], "on [[Fair]]");
  assert.equal(gate["opens@0004-01-01"], "never");
  assert.equal(gate["opens@0005-01-01"], "every 10 days from 0001-01-01");
  assert.equal(p.get("Rift.md")!.data.opens, "unpredictable", "a type that extends portal");
  const rite = p.get("Rite.md")!.data;
  assert.deepEqual(["occurs" in rite, "occurs@0002-01-01" in rite, "occurs@0003-01-01" in rite], [false, false, true]);
  assert.equal(p.get("Inn.md")!.data.opens, "at dusk, ask for [[Fair]]", "text on another type isn't a condition");
});

test("a type that defines a link without words doesn't borrow another type's", async () => {
  const v = await load({ ...TYPES, "_worldbuilder/types/spirit.yaml": "name: Spirit\nextends: entry\nfields:\n  plane: { type: link }\n", "Z.md": "---\ntype: plane\n---\n", "A.md": '---\ntype: spirit\nplane: "[[Z]]"\n---\n' });
  assert.deepEqual(v.relationGraph(null).edges.map((e) => [e.category, e.labelFrom, e.labelTo]), [["other", "plane", "plane"]]);
});
