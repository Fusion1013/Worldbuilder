import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { parseSchema, STARTER_SCHEMAS, writeSchemaText } from "../src/schema.ts";
import { findKind, parseRelations, STARTER_RELATIONS } from "../src/relations/registry.ts";
import { playerVault } from "../src/secrets.ts";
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
const dayOf = (v: Vault, s: string) => (v.calendars.parse(s) as { from: number }).from;

const SCHEMAS = Object.fromEntries(["character", "faction", "relationship", "union", "alliance", "rivalry", "city", "place"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]]));
const note = (data: Record<string, unknown>, body = "") => `---\n${Object.entries(data).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n${body}`;

/** "Isra: child of Aldwin" lines for one node, sorted. */
function lines(g: RelationGraph, id: string): string[] {
  return g.of(id).map((r) => `${r.label}${r.backwards ? " (←)" : ""} ${r.other.title}${r.rel.secret ? " [secret]" : ""}`).sort();
}

// ---------- registry ----------

test("registry: built-in kinds, laid over key by key by relations.yaml", () => {
  const base = parseRelations(null);
  assert.deepEqual(base.errors, []);
  const parent = base.kinds.get("parent")!;
  assert.equal(parent.inverse, "child of");
  assert.equal(parent.layout, "descent");
  assert.equal(parent.lasting, true);
  assert.equal(base.kinds.get("spouse")!.symmetric, true);
  assert.equal(base.kinds.get("spouse")!.inverse, undefined);
  assert.equal(base.noteKinds.get("union"), "spouse");
  assert.ok(base.reasons.includes("ideals"));

  const r = parseRelations(`
kinds:
  ally: { valence: 3 }
  owes-debt-to: { label: "owes a debt to", inverse: "is owed by", category: economic, valence: -1 }
  parent: { inverse: "offspring of" }
categories:
  economic: { color: "#000" }
`);
  assert.deepEqual(r.errors, []);
  const ally = r.kinds.get("ally")!;
  assert.equal(ally.valence, 3);
  assert.equal(ally.label, "allied with", "keys not given keep the built-in value");
  assert.equal(ally.style.color, "#2a9d8f");
  assert.equal(r.kinds.get("owes-debt-to")!.inverse, "is owed by");
  assert.equal(r.kinds.get("parent")!.inverse, "offspring of");
  assert.equal(r.kinds.get("parent")!.layout, "descent");
  assert.equal(r.categories.get("economic")!.label, "Economic");
  assert.equal(r.categories.get("economic")!.color, "#000");
});

test("registry: mistakes are reported, never fatal", () => {
  const r = parseRelations(`
kinds:
  odd: { layout: spiral, category: nowhere, valence: 9 }
  broken: 4
note-kinds:
  pact: nothing
`);
  assert.equal(r.kinds.get("odd")!.layout, "none");
  assert.equal(r.kinds.get("odd")!.valence, 3, "clamped");
  assert.ok(r.errors.some((e) => /odd: unknown layout "spiral"/.test(e)));
  assert.ok(r.errors.some((e) => /odd: no category "nowhere"/.test(e)));
  assert.ok(r.errors.some((e) => /odd: valence/.test(e)));
  assert.ok(r.errors.some((e) => /broken should be a map/.test(e)));
  assert.ok(r.errors.some((e) => /note-kinds pact: no kind "nothing"/.test(e)));
  const bad = parseRelations("kinds: [");
  assert.ok(bad.errors[0].startsWith("relations.yaml can't be read"));
  assert.ok(bad.kinds.has("parent"), "the built-in kinds survive a broken file");
  // the starter text is what a world would write: it parses clean on its own
  assert.deepEqual(parseRelations(STARTER_RELATIONS).errors, []);
});

test("findKind: by id, union word or label", () => {
  const r = parseRelations(null);
  assert.equal(findKind(r, "Parent")?.id, "parent");
  assert.equal(findKind(r, "marriage")?.id, "spouse");
  assert.equal(findKind(r, "affair")?.id, "lover");
  assert.equal(findKind(r, "allied with")?.id, "ally");
  assert.equal(findKind(r, "child of")?.id, "parent");
  assert.equal(findKind(r, "friendship"), undefined);
});

test("schema fields: kind and inverse are read and written back", () => {
  const s = parseSchema("character", STARTER_SCHEMAS.character);
  const parents = s.fields.find((f) => f.name === "parents")!;
  assert.equal(parents.kind, "parent");
  assert.equal(parents.inverse, true);
  const text = writeSchemaText(STARTER_SCHEMAS.character, { name: s.name, fields: s.fields, marker: s.marker, label: s.label, dates: s.dates, icon: s.icon, color: s.color });
  const again = parseSchema("character", text).fields.find((f) => f.name === "parents")!;
  assert.equal(again.kind, "parent");
  assert.equal(again.inverse, true);
  // kind isn't written on fields that aren't links
  const t2 = writeSchemaText(null, { name: "X", fields: [{ name: "n", type: "number", kind: "parent" }], marker: {}, label: {} });
  assert.doesNotMatch(t2, /kind/);
});

// ---------- property relations ----------

test("property relations: inverse fields, labels from both ends, placeholders and missing notes", async () => {
  const v = await load({
    ...SCHEMAS,
    "Odran.md": note({ type: "character" }),
    "Aldwin.md": note({ type: "character", parents: ["[[Odran]]", "Queen Hedda"], faction: "[[Aldor]]" }),
    "Isra.md": note({ type: "character", parents: ["[[Aldwin]]", "[[Maren]]"], home: "[[Varn]]", portrait: "[[isra.png]]" }),
    "Ilsa.md": note({ type: "character", parents: ["Queen Hedda"] }),
    "Aldor.md": note({ type: "faction", leader: "[[Isra]]" }),
    "Varn.md": note({ type: "city", ruler: "[[Isra]]" }),
    "isra.png": "",
  });
  const g = v.relationGraph();
  assert.deepEqual(lines(g, "Isra.md"), [
    "child of Aldwin", "child of Maren", "leads Aldor", "lives in Varn", "ruled by (←) Varn",
  ]);
  assert.deepEqual(lines(g, "Aldwin.md"), ["child of Odran", "child of Queen Hedda", "member of Aldor", "parent of Isra"]);
  assert.deepEqual(lines(g, "Aldor.md"), ["has member Aldwin", "led by Isra"]);
  const parent = g.edges.find((e) => e.kind === "parent" && e.to === "Isra.md" && e.from === "Aldwin.md")!;
  assert.deepEqual(parent.sources, [{ kind: "property", path: "Isra.md", key: "parents" }]);
  // placeholders: plain text in a kind field; the same text on another note is another node
  const hedda = g.of("Aldwin.md").find((r) => r.other.title === "Queen Hedda")!.other;
  assert.equal(hedda.placeholder, true);
  assert.equal(hedda.owner, "Aldwin.md");
  assert.notEqual(g.of("Ilsa.md")[0].other.id, hedda.id);
  // a link to a note that isn't there yet
  const maren = g.of("Isra.md").find((r) => r.other.title === "Maren")!.other;
  assert.equal(maren.missing, true);
  // attachments are not relations
  assert.ok(!g.of("Isra.md").some((r) => r.other.title.includes("png")));
});

test("property relations: symmetric kinds written on both sides are one relation", async () => {
  const v = await load({
    ...SCHEMAS,
    "A.md": note({ type: "faction", allies: ["[[B]]"] }),
    "B.md": note({ type: "faction", allies: ["[[A]]"], rivals: ["[[C]]"] }),
    "C.md": note({ type: "faction" }),
  });
  const g = v.relationGraph();
  const allies = g.edges.filter((e) => e.kind === "ally");
  assert.equal(allies.length, 1);
  assert.equal(allies[0].sources.length, 2);
  assert.equal(allies[0].valence, 2);
  assert.deepEqual(lines(g, "C.md"), ["rival of B"]);
});

test("property relations: secret fields, secret notes and secret kinds", async () => {
  const v = await load({
    ...SCHEMAS,
    "_worldbuilder/relations.yaml": "kinds:\n  spouse: { secret: true }\n",
    "A.md": note({ type: "character", lovers: ["[[B]]"], spouse: ["[[C]]"] }),
    "B.md": note({ type: "character" }),
    "C.md": note({ type: "character" }),
    "D.md": note({ type: "character", secret: true, parents: ["[[B]]"] }),
    "E.md": note({ type: "character", parents: ["[[B]]"] }),
  });
  const g = v.relationGraph();
  assert.deepEqual(lines(g, "B.md"), ["lover of A [secret]", "parent of D [secret]", "parent of E"]);
  assert.deepEqual(lines(g, "C.md"), ["married to A [secret]"]);
  assert.ok(v.secretByKind("character", "spouse"));
  assert.ok(!v.secretByKind("character", "parents"));
  // the derived sibling depends on a secret relation, so it's secret too
  assert.deepEqual(lines(g, "E.md"), ["child of B", "sibling of D [secret]"]);
});

test("time: values in force, relations ending with a death, lasting kinds, and timeless", async () => {
  const v = await load({
    ...SCHEMAS,
    "Aldwin.md": note({ type: "character", "fc-date": "0950", "fc-end": "1008", "spouse@0980": "[[Maren]]" }),
    "Maren.md": note({ type: "character", "fc-date": "0960", "faction@0960": "[[Concord]]", "faction@0980": "[[Aldor]]" }),
    "Isra.md": note({ type: "character", "fc-date": "0985", parents: ["[[Aldwin]]", "[[Maren]]"] }),
    "Aldor.md": note({ type: "faction" }),
    "Concord.md": note({ type: "faction" }),
  });
  const at = (s: string) => v.relationGraph(dayOf(v, s));
  assert.deepEqual(lines(at("0970"), "Maren.md"), ["member of Concord"]);
  assert.deepEqual(lines(at("0990"), "Maren.md"), ["married to Aldwin", "member of Aldor", "parent of Isra"]);
  // Aldwin dies in 1008: the marriage ends with him, he stays Isra's parent
  assert.deepEqual(lines(at("1020"), "Isra.md"), ["child of Aldwin", "child of Maren"]);
  assert.deepEqual(lines(at("1020"), "Maren.md"), ["member of Aldor", "parent of Isra"]);
  // before Isra is born, no parent link yet
  assert.deepEqual(lines(at("0982"), "Aldwin.md"), ["married to Maren"]);
  // since: when the value in force began
  const mem = at("0990").edges.find((e) => e.kind === "member")!;
  assert.equal(mem.since, dayOf(v, "0980"));
  // timeless: every value it ever has
  assert.deepEqual(lines(v.relationGraph(null), "Maren.md"), ["married to Aldwin", "member of Aldor", "member of Concord", "parent of Isra"]);
});

// ---------- relationship notes ----------

test("relationship notes: unions with children, rivalries with reasons, spans and default kinds", async () => {
  const v = await load({
    ...SCHEMAS,
    "_worldbuilder/types/pact.yaml": "name: Pact\nextends: alliance\n",
    "A.md": note({ type: "character" }),
    "B.md": note({ type: "character" }),
    "K1.md": note({ type: "character", "fc-date": "0990" }),
    "K2.md": note({ type: "character", "fc-date": "0992", parents: ["[[A]]", "[[B]]"] }),
    "Wedding.md": note({ type: "union", kind: "marriage", partners: ["[[A]]", "[[B]]"], children: ["[[K1]]", "[[K2]]", "Stillborn son"], "fc-date": "0985", "fc-end": "1000" }, "# Wedding\n"),
    "Fling.md": note({ type: "union", kind: "affair", partners: ["[[A]]", "[[C]]"], "fc-date": "0995" }),
    "C.md": note({ type: "character" }),
    "X.md": note({ type: "faction" }), "Y.md": note({ type: "faction" }), "Z.md": note({ type: "faction" }),
    "Feud.md": note({ type: "rivalry", between: ["[[X]]", "[[Y]]"], reasons: ["ideals", "history"], valence: -2 }),
    "Pact.md": note({ type: "pact", between: ["[[X]]", "[[Y]]", "[[Z]]"] }),
    "Odd.md": note({ type: "relationship", kind: "friendship", between: ["[[A]]", "[[C]]"] }),
  });
  const g = v.relationGraph();
  assert.deepEqual(lines(g, "A.md"), ["lover of C", "married to B", "parent of K1", "parent of K2", "friendship C", "parent of Stillborn son"].sort());
  const k2 = g.edges.find((e) => e.kind === "parent" && e.from === "A.md" && e.to === "K2.md")!;
  assert.deepEqual(k2.sources.map((s) => s.kind).sort(), ["note", "property"], "the child's parents and the union's children merge");
  assert.deepEqual(g.edges.filter((e) => e.kind === "parent" && e.from === "A.md").sort((a, b) => a.order! - b.order!).map((e) => g.nodes.get(e.to)!.title), ["K1", "K2", "Stillborn son"]);
  const spouse = g.edges.find((e) => e.kind === "spouse")!;
  assert.equal(spouse.since, dayOf(v, "0985"));
  assert.deepEqual(spouse.sources, [{ kind: "note", path: "Wedding.md" }]);
  const feud = g.edges.find((e) => e.kind === "rival")!;
  assert.deepEqual(feud.reasons, ["ideals", "history"]);
  assert.equal(feud.valence, -2);
  assert.equal(g.edges.filter((e) => e.kind === "ally").length, 3, "three members: every pair");
  assert.deepEqual(g.issues, [{ path: "Odd.md", message: 'kind: no relation kind "friendship" (add it to relations.yaml)' }]);
  // the union ends in 1000
  assert.ok(!v.relationGraph(dayOf(v, "1001")).edges.some((e) => e.kind === "spouse"));
  assert.ok(v.relationGraph(dayOf(v, "0996")).edges.some((e) => e.kind === "spouse"));
});

test("derived siblings: full and half, and birth order", async () => {
  const v = await load({
    ...SCHEMAS,
    "P.md": note({ type: "character" }), "Q.md": note({ type: "character" }), "R.md": note({ type: "character" }),
    "Eldest.md": note({ type: "character", "fc-date": "0990", parents: ["[[P]]", "[[Q]]"] }),
    "Younger.md": note({ type: "character", "fc-date": "0995", parents: ["[[P]]", "[[Q]]"] }),
    "Half.md": note({ type: "character", "fc-date": "0993", parents: ["[[P]]", "[[R]]"] }),
    "Twin.md": note({ type: "character", "fc-date": "0995", parents: ["[[P]]", "[[Q]]"], "birth-order": 1 }),
  });
  const g = v.relationGraph();
  assert.deepEqual(lines(g, "Eldest.md"), ["child of P", "child of Q", "half-sibling of Half", "sibling of Twin", "sibling of Younger"]);
  const order = g.edges.filter((e) => e.kind === "parent" && e.from === "P.md").sort((a, b) => a.order! - b.order!).map((e) => g.nodes.get(e.to)!.title);
  assert.deepEqual(order, ["Twin", "Eldest", "Half", "Younger"], "birth-order first, then birth date");
  const sib = g.edges.find((e) => e.kind === "sibling")!;
  assert.equal(sib.derived, true);
  assert.equal(sib.sources[0].kind, "derived");
});

// ---------- vault ----------

test("vault: relation errors, a cache per version and time", async () => {
  const v = await load({
    ...SCHEMAS,
    "_worldbuilder/types/guild.yaml": "name: Guild\nfields:\n  patron: { type: link, kind: patronage }\n",
    "A.md": note({ type: "character" }),
  });
  assert.deepEqual(v.relationErrors(), ['types/guild.yaml: field patron: no relation kind "patronage"']);
  const g1 = v.relationGraph(null);
  assert.equal(v.relationGraph(null), g1);
  await v.apply("add", [{ kind: "setProperty", path: "A.md", key: "parents", value: ["[[B]]"] }]);
  assert.notEqual(v.relationGraph(null), g1);
  assert.deepEqual(lines(v.relationGraph(null), "A.md"), ["child of B"]);
});

test("sample world: Isra's family, her secret twin and lover, and the Aldor–Concord feud turning to war", async () => {
  const v = await load(sampleFiles());
  assert.deepEqual(v.relationErrors(), []);
  const g = v.relationGraph(dayOf(v, "1031"));
  assert.deepEqual(g.issues, []);
  const isra = lines(g, "People/Queen Isra.md");
  for (const l of ["child of Prince Aldwin", "child of Lady Maren", "sibling of Sera of Thessa [secret]", "lover of Lord Cerrin [secret]", "member of House Aldor", "leads House Aldor"]) assert.ok(isra.includes(l), l);
  assert.ok(lines(g, "People/Prince Aldwin.md").includes("child of Queen Hedda"), "a placeholder grandmother");
  assert.ok(lines(g, "Factions/House Aldor.md").includes("rival of The Silver Concord"));
  const later = v.relationGraph(dayOf(v, "1040"));
  assert.ok(lines(later, "Factions/House Aldor.md").includes("at war with The Silver Concord"));
  assert.ok(!lines(later, "Factions/House Aldor.md").includes("rival of The Silver Concord"));

  // players before session 5: no twin, no lover; the family is still there
  const p = await playerVault(v, { session: "Sessions/Session 4.md" });
  const pg = p.relationGraph(dayOf(v, "1031"));
  const pi = lines(pg, "People/Queen Isra.md");
  assert.ok(pi.includes("child of Prince Aldwin"));
  assert.ok(!pi.some((l) => /Sera|Cerrin/.test(l)), pi.join(", "));
  assert.equal(pg.edges.filter((e) => e.secret).length, 0);
});
