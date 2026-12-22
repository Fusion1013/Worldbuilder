import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { parseSchema, STARTER_SCHEMAS } from "../src/schema.ts";
import { playerFiles, playerVault, Redactor } from "../src/secrets.ts";
import { boardData, boardSettings, DEFAULT_BOARD, layoutGraphOf } from "../src/relations/board.ts";
import { believers, readPerspective } from "../src/relations/perspective.ts";
import { knownOf, knownPlan, revealedIn, whySecret, type KnownChange } from "../src/relations/known.ts";
import { relationPlan } from "../src/relations/relate.ts";
import { relationProblems } from "../src/relations/checks.ts";
import type { RelationGraph } from "../src/relations/graph.ts";

const SAMPLE = fileURLToPath(new URL("../../../examples/Erathis", import.meta.url));
function sampleFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".")) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(md|geojson|json|ya?ml)$/i.test(name)) files[relative(SAMPLE, p).replace(/\\/g, "/")] = readFileSync(p, "utf8");
    }
  };
  walk(SAMPLE);
  return files;
}
async function load(files: Record<string, string>) { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; }
const SCHEMAS = Object.fromEntries(Object.entries(STARTER_SCHEMAS).map(([t, s]) => [`_worldbuilder/types/${t}.yaml`, s]));
const note = (data: Record<string, unknown>, body = "") => `---\n${Object.entries(data).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n${body}`;
const person = (more: Record<string, unknown> = {}) => note({ type: "character", ...more });
/** "kind A > B" for every relation that isn't derived. */
const ties = (g: RelationGraph, list = g.edges) => list.filter((e) => !e.derived).map((e) => {
  const [a, b] = [g.nodes.get(e.from)!.title, g.nodes.get(e.to)!.title];
  return `${e.kind} ${e.symmetric ? [a, b].sort().join(" = ") : `${a} > ${b}`}`;
}).sort();

/** Violetta passes for a child of Mitya and his wife; her mother is Natali. Session 2 brings it out. */
const COURT: Record<string, string> = {
  ...SCHEMAS,
  "S1.md": note({ type: "session", session: 1 }), "S2.md": note({ type: "session", session: 2 }), "S3.md": note({ type: "session", session: 3 }),
  "Mitya.md": person({ sex: "male", spouse: ["[[Kseniya]]"], lovers: ["[[Natali]]"] }), "Kseniya.md": person({ sex: "female" }), "Natali.md": person({ sex: "female" }),
  "Violetta.md": person({ sex: "female", parents: ["[[Mitya]]", "[[Natali]]"], "claimed-parents": ["[[Mitya]]", "[[Kseniya]]"], "revealed-in": "[[S2]]" }),
  "Vanya.md": person({ parents: ["[[Mitya]]", "[[Kseniya]]"] }),
  "Dorofei.md": note({ type: "faction" }), "Vikentiv.md": note({ type: "faction" }), "Matfey.md": note({ type: "faction" }),
  "Pact.md": note({ type: "alliance", between: ["[[Dorofei]]", "[[Vikentiv]]"], perspective: "public", "revealed-in": "[[S2]]" }),
  "Grudge.md": note({ type: "rivalry", between: ["[[Dorofei]]", "[[Vikentiv]]"], perspective: ["truth", "[[Matfey]]"] }),
  "Slander.md": note({ type: "relationship", kind: "enemy", between: ["[[Dorofei]]", "[[Matfey]]"], perspective: "[[Matfey]]" }),
};

test("perspectives: the truth, the public, and one house's view", async () => {
  const v = await load(COURT);
  const kids = ["parent Kseniya > Vanya", "parent Mitya > Vanya"];
  const t = v.relationGraph(null);
  assert.deepEqual(t.issues, []);
  assert.deepEqual(ties(t), [...kids, "lover Mitya = Natali", "parent Mitya > Violetta", "parent Natali > Violetta", "rival Dorofei = Vikentiv", "spouse Kseniya = Mitya"].sort());
  assert.deepEqual(ties(t, t.claims), ["ally Dorofei = Vikentiv", "enemy Dorofei = Matfey", "parent Kseniya > Violetta"]);
  const pub = v.relationGraph(null, "public");
  assert.deepEqual(ties(pub), [...kids, "ally Dorofei = Vikentiv", "parent Kseniya > Violetta", "parent Mitya > Violetta", "spouse Kseniya = Mitya"].sort());
  assert.deepEqual(pub.claims, []);
  // Matfey knows of the grudge, so the pact isn't in its version; it believes its own slander
  assert.deepEqual(ties(v.relationGraph(null, "Matfey.md")).filter((x) => /Dorofei/.test(x)), ["enemy Dorofei = Matfey", "rival Dorofei = Vikentiv"]);
  // siblings follow each version: a half-sister in truth, a full one to the public
  const sib = (g: RelationGraph) => g.edges.find((e) => e.kind === "sibling")!;
  assert.deepEqual([sib(t).labelFrom, sib(pub).labelFrom], ["half-sibling of", "sibling of"]);
  assert.equal(sib(t).secret, false, "through Mitya, whom everyone knows");
  assert.deepEqual(t.edges.filter((e) => e.secret).map((e) => e.kind).sort(), ["lover", "parent", "rival"]);
  assert.deepEqual(believers(v), ["Matfey.md"]);
});

test("one house's view: its version of a father replaces the public one, and the mother stays", async () => {
  const v = await load({ ...SCHEMAS, "H.md": note({ type: "faction" }), "Ma.md": person({ sex: "female" }), "Pa.md": person({ sex: "male" }), "Rake.md": person({ sex: "male" }), "Kid.md": person({ parents: ["[[Ma]]", "[[Pa]]"] }),
    "Rumour.md": note({ type: "relationship", kind: "parent", from: "[[Rake]]", to: "[[Kid]]", perspective: ["[[H]]"] }) });
  assert.deepEqual(ties(v.relationGraph(null, "H.md")), ["parent Ma > Kid", "parent Rake > Kid"]);
  assert.deepEqual(ties(v.relationGraph(null)), ["parent Ma > Kid", "parent Pa > Kid"]);
});

test("a claim outranks what other notes let slip", async () => {
  const v = await load({ ...COURT, "Affair.md": note({ type: "union", partners: ["[[Mitya]]", "[[Natali]]"], children: ["[[Violetta]]", "[[Vanya]]"] }) });
  const g = v.relationGraph(null, "public");
  assert.ok(!ties(g).includes("parent Natali > Violetta"));
  assert.match(playerFiles(v, { session: "S1.md" }).files.get("Affair.md")!, /children: \["\[\[Vanya\]\]"\]/);
  assert.match(playerFiles(v, { session: "S2.md" }).files.get("Affair.md")!, /Violetta/);
  // a note only about her true mother doesn't reach players at all: its name says it
  const w = await load({ ...COURT, "Natali - Violetta.md": note({ type: "relationship", kind: "parent", from: "[[Natali]]", to: "[[Violetta]]" }) });
  assert.ok(!playerFiles(w, { session: "S1.md" }).files.has("Natali - Violetta.md"));
  assert.ok(playerFiles(w, { session: "S2.md" }).files.has("Natali - Violetta.md"));
});

test("perspective mistakes are reported, and count as secret", async () => {
  const v = await load({ ...SCHEMAS, "A.md": note({ type: "faction" }), "B.md": note({ type: "faction" }),
    "X.md": note({ type: "alliance", between: ["[[A]]", "[[B]]"], perspective: "pubic" }), "Y.md": note({ type: "rivalry", between: ["[[A]]", "[[B]]"], perspective: "public", secret: true }) });
  const g = v.relationGraph(null);
  assert.deepEqual(g.issues.map((i) => i.path).sort(), ["X.md", "Y.md"]);
  assert.deepEqual(ties(v.relationGraph(null, "public")), []);
  assert.deepEqual([...playerFiles(v, {}).files.keys()].filter((p) => p.endsWith(".md")).sort(), ["A.md", "B.md"]);
  assert.equal(readPerspective(v, "[[Nobody]]"), undefined);
});

// ---------- players ----------

test("players get what people believe as plain fact, until it is revealed", async () => {
  const v = await load(COURT);
  const { files } = playerFiles(v, { session: "S1.md" });
  const all = [...files].filter(([p]) => p.endsWith(".md")).map(([p, t]) => p + "\n" + t).join("\n");
  assert.doesNotMatch(all, /claimed|perspective|Slander|Grudge|revealed-in|variant/);
  assert.match(files.get("Violetta.md")!, /\nparents:\s*\n\s+- "\[\[Mitya\]\]"\n\s+- "\[\[Kseniya\]\]"/);
  assert.doesNotMatch(files.get("Violetta.md")!, /Natali/);
  // the players' graph is the public one, and nothing in it is marked
  const p1 = await playerVault(v, { session: "S1.md" });
  assert.deepEqual(ties(p1.relationGraph(null)), ties(v.relationGraph(null, "public")));
  assert.deepEqual(p1.relationGraph(null).edges.filter((e) => e.secret || !e.truth || e.claim), []);
  assert.deepEqual(p1.relationGraph(null).claims, []);
  // after session 2 they know, and see the old story as one
  const p2 = await playerVault(v, { session: "S2.md" });
  assert.deepEqual(ties(p2.relationGraph(null)).filter((x) => /Violetta/.test(x)), ["parent Mitya > Violetta", "parent Natali > Violetta"]);
  assert.deepEqual(ties(p2.relationGraph(null), p2.relationGraph(null).claims), ["ally Dorofei = Vikentiv", "parent Kseniya > Violetta"]);
  assert.equal(p2.relationGraph(null).edges.filter((e) => e.secret).length, 0, "no GM badge on what they know");
});

test("claims with dates and inline fields: only the public version goes out", async () => {
  const v = await load({ ...SCHEMAS, "S1.md": note({ type: "session", session: 1, "fc-date": "1000" }), "A.md": person(), "B.md": person(), "C.md": person(),
    "Kid.md": note({ type: "character", "parents": ["[[A]]"], "claimed-parents@0900": ["[[B]]"], "claimed-parents@1100": ["[[C]]"] }, "parents:: [[A]]\nclaimed-parents:: [[B]]\nHello\n") });
  const kid = playerFiles(v, { session: "S1.md", hideFuture: true }).files.get("Kid.md")!;
  assert.match(kid, /parents@0900/);
  assert.doesNotMatch(kid, /claimed|\[\[A\]\]|\[\[C\]\]|parents@1100/);
  assert.match(kid, /Hello/);
});

test("a relationship note about a secret person stays with the GM until they are revealed", async () => {
  const v = await load({ ...SCHEMAS, "S1.md": note({ type: "session", session: 1 }), "S2.md": note({ type: "session", session: 2 }), "A.md": person(), "Spy.md": person({ secret: true, "revealed-in": "[[S2]]" }),
    "A - Spy Marriage.md": note({ type: "union", partners: ["[[A]]", "[[Spy]]"] }) });
  assert.equal(v.relationGraph(null).edges[0].secret, true);
  assert.ok(![...playerFiles(v, { session: "S1.md" }).files].some(([p, t]) => /Spy/.test(p + t)));
  assert.ok(playerFiles(v, { session: "S2.md" }).files.has("A - Spy Marriage.md"));
});

test("boards for players: no perspective, no pins or folds of hidden people, none drawn around one", async () => {
  const board = (scope: string, more = {}) => note({ type: "board", scope, perspective: "[[Matfey]]", claims: true, ...more });
  const v = await load({ ...COURT, "Spy.md": person({ secret: true }), "Old.md": person({ lovers: ["A masked man"], spouse: ["Her late husband"] }),
    "Court.md": board("type = character", { "board-file": "[[Court.board.json]]" }), "Kin.md": board("kin-of [[Spy]]"), "Blood.md": board("", { bloodline: "[[Spy]]" }),
    "Court.board.json": JSON.stringify({ version: 1, pins: { "Mitya.md": [1, 2], "Spy.md": [3, 4], "?Old.md#a masked man": [5, 6], "?Old.md#her late husband": [7, 8], "!gone": [9, 9] }, collapsed: ["Spy.md", "Mitya.md"] }) });
  const { files } = playerFiles(v, { session: "S1.md" });
  assert.ok(files.has("Court.md") && !files.has("Kin.md") && !files.has("Blood.md"));
  assert.doesNotMatch(files.get("Court.md")!, /perspective|claims|Matfey/);
  assert.deepEqual(JSON.parse(files.get("Court.board.json")!), { version: 1, pins: { "Mitya.md": [1, 2], "?Old.md#her late husband": [7, 8] }, collapsed: ["Mitya.md"] });
  assert.equal(new Redactor(v, {}).redactBoard("not json, Spy"), "{}\n");
});

// ---------- boards ----------

test("boards: claims are dotted extras in the truth, and each perspective is its own chart", async () => {
  const v = await load({ ...COURT, "Spy.md": person({ secret: true, parents: ["[[Mitya]]"] }) });
  const at = (perspective?: string, more = {}) => boardData(v, { ...DEFAULT_BOARD, ...more, ...(perspective ? { perspective } : {}) }, null);
  const names = (list: { from: string; to: string; kind: string }[]) => list.map((e) => `${e.kind} ${[e.from, e.to].map((x) => x.replace(".md", "")).join(" ")}`).sort();
  const truth = at();
  assert.deepEqual(names(truth.ghosts), ["ally Dorofei Vikentiv", "enemy Dorofei Matfey", "parent Kseniya Violetta"]);
  assert.ok(!layoutGraphOf(truth).edges.some((e) => truth.ghosts.some((g) => g.id === e.id)), "not laid out");
  assert.deepEqual(at(undefined, { claims: false }).ghosts, []);
  assert.deepEqual(names(at(undefined, { hideKinds: ["ally", "enemy"] }).ghosts), ["parent Kseniya Violetta"]);
  const pub = at("public");
  assert.deepEqual(pub.ghosts, []);
  assert.ok(!pub.nodes.some((n) => n.id === "Spy.md" || n.id === "Natali.md"));
  assert.ok(truth.nodes.some((n) => n.id === "Spy.md"));
  assert.equal(at("[[Matfey]]").perspective, "Matfey.md");
  // a name that isn't there shows the public version, never more
  const bad = at("[[Nobody]]");
  assert.match(bad.perspectiveError!, /Nobody/);
  assert.equal(bad.perspective, "public");
  assert.ok(!bad.edges.some((e) => e.secret));
  // a scope that follows relations follows the board's version of them
  assert.ok(!at("public", { scope: "ancestor-of [[Violetta]] or descendant-of [[Natali]]" }).nodes.some((n) => n.id === "Natali.md"));
  assert.deepEqual([boardSettings({ perspective: "public", claims: false }).perspective, boardSettings({ claims: false }).claims], ["public", false]);
});

test("cards in another's version leave out secret properties and secret notes", async () => {
  const v = await load({ ...COURT, "_worldbuilder/config.yaml": "secret-properties: [ motive ]\n", "Dorofei.md": note({ type: "faction", motive: "gold", ideals: ["Order"] }) });
  const lines = (perspective: string) => boardData(v, { ...DEFAULT_BOARD, perspective, cardFields: ["motive", "ideals"], kinds: ["ally", "rival"], card: "card" }, null).nodes.find((n) => n.id === "Dorofei.md")!.lines.map((l) => l.key);
  assert.deepEqual(lines("truth"), ["motive", "ideals"]);
  assert.deepEqual(lines("public"), ["ideals"]);
});

// ---------- changing who knows ----------

const edge = (v: Vault, kind: string, a: string, b: string) => {
  const g = v.relationGraph(null);
  return [...g.edges, ...g.claims].find((e) => e.kind === kind && [e.from, e.to].sort().join() === [`${a}.md`, `${b}.md`].sort().join())!;
};
const change = async (v: Vault, e: ReturnType<typeof edge>, to: KnownChange) => {
  const p = knownPlan(v, e, to);
  assert.equal(p.error, undefined, p.summary);
  assert.ok((await v.apply(p.label, p.mutations)).ok);
  return p;
};

test("who knows: a plain relation becomes a secret note, is revealed, and becomes known", async () => {
  const v = await load({ ...COURT });
  const e = edge(v, "spouse", "Mitya", "Kseniya");
  assert.deepEqual([knownOf(e), whySecret(v, e)], ["everyone", undefined]);
  const p = await change(v, e, { who: "gm" });
  assert.match(p.summary, /Takes Kseniya out of spouse in Mitya.*Creates the note Relations\//);
  let s = edge(v, "spouse", "Mitya", "Kseniya");
  assert.equal(knownOf(s), "gm");
  assert.match(whySecret(v, s)!, /the note .* is secret/);
  assert.ok(!("spouse" in v.get("Mitya.md")!.data));
  await change(v, s, { who: "gm", session: "S3.md" });
  s = edge(v, "spouse", "Mitya", "Kseniya");
  assert.equal(revealedIn(v, s), "S3.md");
  const known = async (session: string) => ties((await playerVault(v, { session })).relationGraph(null)).includes("spouse Kseniya = Mitya");
  assert.deepEqual([await known("S2.md"), await known("S3.md")], [false, true]);
  await change(v, s, { who: "everyone" });
  s = edge(v, "spouse", "Mitya", "Kseniya");
  assert.deepEqual([knownOf(s), revealedIn(v, s), await known("S1.md")], ["everyone", undefined, true]);
  await change(v, s, { who: "claimed" });
  assert.equal(knownOf(edge(v, "spouse", "Mitya", "Kseniya")), "claimed");
  for (let i = 0; i < 4; i++) await v.undo();
  assert.deepEqual(v.get("Mitya.md")!.data.spouse, ["[[Kseniya]]"]);
});

test("who knows: a secret property, a claim, beliefs, and what can't be changed", async () => {
  const v = await load({ ...COURT, "Spy.md": person({ secret: true, spouse: ["[[Vanya]]"] }), "Old.md": person({ "spouse@0900": ["[[Vanya]]"] }) });
  assert.match(whySecret(v, edge(v, "lover", "Mitya", "Natali"))!, /lovers is a secret property/);
  await change(v, edge(v, "lover", "Mitya", "Natali"), { who: "everyone" });
  assert.equal(knownOf(edge(v, "lover", "Mitya", "Natali")), "everyone");
  // a belief stays with those who hold it
  await change(v, edge(v, "rival", "Dorofei", "Vikentiv"), { who: "everyone" });
  assert.deepEqual(v.get("Grudge.md")!.data.perspective, ["truth", "public", "[[Matfey]]"]);
  await change(v, edge(v, "rival", "Dorofei", "Vikentiv"), { who: "gm" });
  assert.deepEqual([v.get("Grudge.md")!.data.perspective, v.get("Grudge.md")!.data.secret], [["truth", "[[Matfey]]"], undefined]);
  assert.equal(knownOf(edge(v, "enemy", "Dorofei", "Matfey")), "believed");
  // the true mother: hidden by the claim, revealed with the note
  const mother = edge(v, "parent", "Natali", "Violetta");
  assert.match(whySecret(v, mother)!, /claimed-parents/);
  assert.match(knownPlan(v, mother, { who: "everyone" }).error!, /claimed-parents/);
  assert.match((await change(v, mother, { who: "gm", session: "S3.md" })).summary, /every secret property of Violetta in S3/);
  assert.equal(v.get("Violetta.md")!.data["revealed-in"], "[[S3]]");
  for (const [e, why] of [[edge(v, "spouse", "Spy", "Vanya"), /secret note/], [v.relationGraph(null).edges.find((x) => x.derived)!, /derived/]] as const) assert.match(knownPlan(v, e, { who: "everyone" }).error!, why);
  assert.match(knownPlan(v, edge(v, "spouse", "Old", "Vanya"), { who: "gm" }).error!, /changes over time/);
});

test("adding a secret relation writes a secret note", async () => {
  const v = await load({ ...COURT });
  const p = relationPlan(v, { a: "Dorofei.md", b: "Matfey.md", kind: "ally", secret: true }, null);
  assert.match(p.summary, /secret note/);
  assert.ok((await v.apply(p.label, p.mutations)).ok);
  assert.equal(knownOf(edge(v, "ally", "Dorofei", "Matfey")), "gm");
  // an ordinary parent still goes in parents, not claimed-parents
  const q = relationPlan(v, { a: "Kseniya.md", b: "Natali.md", kind: "parent" }, null);
  assert.equal((q.mutations[0] as { key: string }).key, "parents");
});

// ---------- checks and schema ----------

test("checks: a public version next to an open truth is a leak, with a fix", async () => {
  const v = await load({ ...SCHEMAS, "A.md": note({ type: "faction", enemies: ["[[B]]"] }), "B.md": note({ type: "faction" }),
    "Pact.md": note({ type: "alliance", between: ["[[A]]", "[[B]]"], perspective: "public" }) });
  const [p, ...rest] = relationProblems(v);
  assert.equal(rest.length, 0);
  assert.equal(p.kind, "leak");
  assert.match(p.text, /people believe that A allied with B, but players also see the truth: A at war with B/);
  assert.ok((await v.apply("fix", p.fix!.mutations)).ok);
  assert.deepEqual(relationProblems(v), []);
  assert.deepEqual(ties((await playerVault(v, {})).relationGraph(null)), ["ally A = B"]);
  assert.deepEqual(relationProblems(await load({ ...COURT })), [], "a claimed-parents field hides the truth by itself");
  // the same thing both claimed and stated
  const w = await load({ ...SCHEMAS, "A.md": note({ type: "faction", allies: ["[[B]]"] }), "B.md": note({ type: "faction" }), "Pact.md": note({ type: "alliance", between: ["[[A]]", "[[B]]"], perspective: "public" }) });
  assert.match(relationProblems(w)[0].text, /another note says it is so/);
});

test("schema: claims is read", () => {
  const s = parseSchema("character", STARTER_SCHEMAS.character);
  assert.equal(s.fields.find((f) => f.name === "claimed-parents")!.claims, "parents");
  assert.deepEqual(s.errors, []);
});

// ---------- the sample ----------

test("sample world: the GM's court and the players' are different versions of the same chart", async () => {
  const v = await load(sampleFiles());
  assert.deepEqual(v.relationErrors(), []);
  assert.deepEqual(v.relationGraph(null).issues, []);
  const t = (v.calendars.parse("1036-08") as { from: number }).from;
  const later = (v.calendars.parse("1040-05") as { from: number }).from;
  const chart = (w: Vault, perspective?: string, day = t) => {
    const d = boardData(w, { ...boardSettings(w.get("Boards/Court of Aldor.md")!), ...(perspective ? { perspective } : {}) }, day);
    return { edges: d.edges.map((e) => e.id).sort(), ghosts: d.ghosts.length, nodes: d.nodes.map((n) => n.title), d };
  };
  const gm = chart(v), pub = chart(v, "public"), concord = chart(v, "[[The Silver Concord]]", later);
  const has = (x: typeof gm, kind: string, name: RegExp) => x.d.edges.some((e) => e.kind === kind && name.test(e.id));
  assert.ok(has(gm, "lover", /Cerrin/) && !has(gm, "rival", /Cerrin/) && gm.ghosts === 2);
  assert.ok(!has(pub, "lover", /Cerrin/) && has(pub, "rival", /Cerrin/) && !pub.nodes.includes("Sera of Thessa"));
  assert.ok(has(concord, "ally", /Lantern/) && !has(chart(v, "public", later), "ally", /Lantern/));
  // players before session 5 see exactly the public chart
  const p4 = chart(await playerVault(v, { session: "Sessions/Session 4.md" }));
  assert.deepEqual([p4.edges, p4.nodes, p4.ghosts], [pub.edges, pub.nodes, 0]);
  // and Sera, with the story about her, from session 5
  const p5 = chart(await playerVault(v, { session: "Sessions/Session 5.md" }));
  assert.ok(p5.nodes.includes("Sera of Thessa") && p5.d.ghosts.some((e) => /merchant/.test(e.id)));
});
