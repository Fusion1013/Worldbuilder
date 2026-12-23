// Phase L6 (LANGUAGES.md §19): families along time, groups, how alike languages are, and what they borrowed.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRelationGraph, chartTicks, detachDialect, dialectOf, followMutation, followWords, languageChart, languageContacts, languageDataMutations, languageFile, languageGroups, languageSounds, lexicon, likeness, likenessTable, meaningPairs, MemoryFileService, ownWords, paradigms, playerFiles, saidToFollow, soundsAlike, STARTER_SCHEMAS, Vault, writeJson,
  type Entry, type LanguageData, type Mutation, type Phonology,
} from "../src/index.ts";

const load = async (files: Record<string, string>) => { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; };
const apply = async (v: Vault, ms: Mutation[] | string) => { assert.ok(typeof ms !== "string", String(ms)); const r = await v.apply("test", ms); assert.ok(r.ok, JSON.stringify(r)); };
const sounds = (inv: string): Phonology => ({ inventory: inv.split(" ").map((symbol) => ({ symbol })), classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none" });
const w = (id: string, form: string, gloss: string, more: Partial<Entry> = {}): Entry => ({ id, form, pos: "n", senses: [{ gloss }], ...more });
const note = (name: string, props = "") => `---\ntype: language\n${props}lang-data: "[[${name}.lang.json]]"\n---\n`;
const bare = (props = "", type = "language") => `---\ntype: ${type}\n${props}---\n`;
const data = (d: LanguageData) => writeJson({ format: 1, ...d }) + "\n";
const TYPES = Object.fromEntries(["language", "language-group"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]]));
const CONFIG = { "_worldbuilder/config.yaml": 'present: "1000"\n' };
const at = (v: Vault, y: string) => { const r = v.calendars.parse(y); if ("error" in r) throw Error(r.error); return r.from; };
const P = sounds("p t k b d g m n f v s h r l w a e i o u aː ai");

const world = (more: Record<string, string> = {}) => load({
  ...TYPES, ...CONFIG,
  "L/Proto.md": note("Proto", 'fc-date: "0100"\nfc-end: "0400"\n'), "L/Proto.lang.json": data({ phonology: P, lexicon: [w("1", "stainaz", "stone"), w("2", "maru", "sea"), w("6", "mos", "bog", { class: "strong" }), w("3", "hus", "house"), w("4", "watur", "water")] }),
  "L/Old.md": note("Old", 'fc-date: "0400"\ndescends-from: "[[Proto]]"\nstatus@0400: living\nstatus@0700: liturgical\n'), "L/Old.lang.json": data({ evolution: { changes: ["[0500] a z > ∅ / _#"] } }),
  "L/New.md": note("New", 'fc-date: "0700"\ndescends-from: "[[Old]]"\nunderstands: ["[[Isle]] 30%"]\n'), "L/New.lang.json": data({ evolution: { changes: ["[0800] ai > aː", "[0900] u > o"] }, grammar: { categories: ["number: sg, pl"], tables: [{ id: "n", pos: "n", axes: ["number"], rules: ["sg: 0", "pl: -as"] }, { id: "s", pos: "n", class: "strong", axes: ["number"], rules: ["sg: 0", "pl: o > a | -as"] }] }, lexicon: [w("9", "bat", "boat", { attested: "0850", etymon: { kind: "loan", from: [{ id: "7", lang: "[[Isle]]" }] }, senses: [{ gloss: "boat", fields: ["sea"] }] })] }),
  "L/Hill.md": note("Hill", 'fc-date: "0800"\ndialect-of: "[[New]]"\n'), "L/Hill.lang.json": data({ evolution: { changes: ["[0850] w > v", "[0860] a > e / m_"] }, lexicon: [w("5", "kun", "hill"), { id: "3", form: "", senses: [], gone: true }] }),
  "L/Isle.md": note("Isle", 'fc-date: "0500"\ndescends-from: "[[Proto]]"\n'), "L/Isle.lang.json": data({ phonology: P, evolution: { changes: ["z > ∅ / _#"] }, lexicon: [w("7", "bata", "boat", { attested: "0600" })] }),
  "L/Cant.md": bare('fc-date: "0900"\nmixed-from: ["[[New]]", "[[Isle]]"]\nborrows-from: "[[Far]]"\n'),
  "L/Far.md": note("Far"), "L/Far.lang.json": data({ phonology: P, lexicon: [w("20", "gigi", "stone"), w("21", "stainaz", "sea")] }),
  "L/Family.md": bare('kind: genetic\nroot: "[[Proto]]"\n', "language-group"), "L/Branch.md": bare('kind: genetic\nroot: "[[Old]]"\n', "language-group"), "L/Coast.md": bare('kind: areal\nmembers: ["[[New]]", "[[Isle]]", "[[Cant]]"]\n', "language-group"),
  ...more,
});
const names = (v: Vault, ps: string[]) => ps.map((p) => v.get(p)!.title);

test("the tree draws itself: ancestors above, bars from first to last spoken", async () => {
  const v = await world(), c = languageChart(v), r = new Map(c.rows.map((x) => [x.lang.note.title, x]));
  assert.deepEqual(c.rows.map((x) => `${"-".repeat(x.depth)}${x.lang.note.title}`), ["Proto", "-Isle", "-Old", "--New", "---Cant", "---Hill", "Far"], "the latest branch first, so that no line crosses a bar");
  assert.deepEqual([r.get("New")!.from, r.get("Proto")!.to, r.get("New")!.open, r.get("Proto")!.open], [at(v, "0700"), r.get("Proto")!.to, true, false]);
  assert.deepEqual(r.get("Old")!.spans.map((s) => [s.from, s.native]), [[at(v, "0400"), true], [at(v, "0700"), false]], "sung, no longer spoken");
  assert.deepEqual(r.get("Cant")!.up.map((u) => [v.get(u.lang)!.title, u.kind, u.main]), [["New", "mixed", true], ["Isle", "mixed", false]]);
  assert.ok(r.get("Hill")!.dialect && r.get("Far")!.guessedStart && !c.undated);
  // no line down to a daughter crosses a bar between them
  const row = new Map(c.rows.map((x, i) => [x.lang.note.path, i]));
  c.rows.forEach((x, i) => { const u = x.up.find((y) => y.main); if (u) for (const m of c.rows.slice(row.get(u.lang)! + 1, i)) assert.ok(m.from >= x.from, `${x.lang.note.title} crosses ${m.lang.note.title}`); });
  assert.deepEqual(c.bands.map((b) => [v.get(b.group)!.title, b.first, b.last]), [["Family", 0, 5], ["Branch", 2, 5]]);
  await apply(v, [{ kind: "create", path: "L/Late.md", text: bare('fc-date: "0950"\ndescends-from: "[[Isle]]"\n') }]);
  assert.deepEqual(languageChart(v, "L/Family.md").rows.map((x) => x.lang.note.title), ["Proto", "Isle", "Late", "Old", "New", "Cant", "Hill"], "a new language finds its place");
  assert.deepEqual(chartTicks(v, at(v, "0100"), at(v, "1000"), 5).map((x) => x.at), ["0200", "0400", "0600", "0800", "1000"].map((y) => at(v, y)));
});

test("languages without dates are put between those round them, or in generations", async () => {
  const v = await load({ ...TYPES, ...CONFIG, "A.md": bare('fc-date: "0100"\nstatus: dead\n'), "B.md": bare('descends-from: "[[A]]"\n'), "C.md": bare('descends-from: "[[B]]"\nfc-date: "0700"\n') }), c = languageChart(v), b = c.rows.find((r) => r.lang.note.title === "B")!;
  assert.ok(b.guessedStart && b.from > at(v, "0350") && b.from < at(v, "0450"));
  assert.deepEqual([c.rows[0].to, c.rows[0].guessedEnd], [b.from, true], "dead, and nothing says when: until what grew out of it");
  const u = await load({ ...TYPES, "A.md": bare(), "B.md": bare('descends-from: "[[A]]"\n'), "C.md": bare('descends-from: "[[B]]"\n'), "D.md": bare() }), d = languageChart(u);
  assert.ok(d.undated);
  assert.deepEqual(d.rows.map((r) => [r.lang.note.title, r.from, r.to]), [["A", 0, 3], ["B", 1, 3], ["C", 2, 3], ["D", 0, 3]]);
  const loop = await load({ ...TYPES, "A.md": bare('descends-from: "[[B]]"\n'), "B.md": bare('descends-from: "[[A]]"\n') });
  assert.equal(languageChart(loop).rows.length, 2, "a loop still shows both");
  assert.deepEqual(languageChart(await load({ ...TYPES })).rows, []);
});

test("groups: a branch is all that comes from its root, others what they list", async () => {
  const v = await world({ "L/Said.md": bare('groups: "[[Coast]]"\n') }), g = new Map(languageGroups(v).map((x) => [x.note.title, x]));
  assert.deepEqual(names(v, g.get("Branch")!.members), ["Hill", "New", "Old"]);
  assert.deepEqual(names(v, g.get("Coast")!.members), ["Cant", "Isle", "New", "Said"]);
  assert.deepEqual([g.get("Coast")!.kind, g.get("Family")!.members.length], ["areal", 6]);
});

test("how alike: shared roots, borrowed words, and look-alikes that are neither", async () => {
  const v = await world(), kin = (a: string, b: string) => Object.fromEntries(meaningPairs(v, `L/${a}.md`, `L/${b}.md`).map((p) => [p.meaning, p.kin]));
  assert.deepEqual(kin("New", "Isle"), { stone: "same", sea: "same", house: "same", water: "same", bog: "same", boat: "loan" });
  assert.deepEqual(kin("New", "Far"), { stone: "none", sea: "none" });
  const l = likeness(v, "L/New.md", "L/Isle.md");
  assert.deepEqual([l.shared, l.cognate, l.related], [6, 83, 100]);
  assert.ok(likeness(v, "L/New.md", "L/Hill.md").follow! > l.follow!, "a dialect is easier to follow than a cousin");
  assert.equal(likeness(v, "L/New.md", "L/New.md").follow, 100);
  assert.equal(likeness(v, "L/New.md", "L/Far.md").follow, 0);
  assert.ok(likeness(v, "L/New.md", "L/Isle.md", at(v, "0750")).follow! > l.follow!, "they drift apart");
  assert.equal(likeness(v, "L/New.md", "L/Isle.md", at(v, "0750")).shared, 5, "the boat had no word yet");
  assert.deepEqual([likeness(v, "L/Cant.md", "L/New.md").shared, likeness(v, "L/Cant.md", "L/New.md").follow], [0, undefined]);
  assert.ok(soundsAlike(["b", "a", "t"], ["p", "a", "t"]) > soundsAlike(["b", "a", "t"], ["s", "a", "t"]));
  const t = likenessTable(v);
  assert.deepEqual([names(v, t.langs), names(v, t.without)], [["Proto", "Isle", "Old", "New", "Hill", "Far"], ["Cant"]]);
  assert.equal(t.cell("L/New.md", "L/Isle.md"), t.cell("L/Isle.md", "L/New.md"));
  assert.deepEqual(names(v, likenessTable(v, at(v, "0450")).langs), ["Proto", "Old", "Far"], "only languages there are then");
});

test("too much in common for strangers, too little for kin", async () => {
  const many = Array.from({ length: 20 }, (_, i) => w(`m${i}`, `ba${"ptkbdgmnfs"[i % 10]}${i > 9 ? "i" : "a"}`, `thing ${i}`));
  const v = await load({ ...TYPES, "A.md": note("A"), "A.lang.json": data({ phonology: P, lexicon: many }), "B.md": note("B"), "B.lang.json": data({ phonology: P, lexicon: many.map((e, i) => ({ ...e, id: `b${i}`, ...(i < 8 && { etymon: { kind: "loan" as const, from: [{ id: e.id, lang: "[[A]]" }] } }) })) }), "C.md": note("C", 'descends-from: "[[A]]"\n'), "C.lang.json": data({ phonology: P, lexicon: many.map((e, i) => ({ ...e, id: `c${i}` })) }) });
  assert.deepEqual(likenessTable(v).hints.map((h) => h.message).sort(), ["A and B aren't related, but have 40% of their words in common through borrowing", "A and C are related in the tree, but hardly any of their words are"]);
});

test("what a note says of understanding wins, one way at a time", async () => {
  const v = await world(), A = "L/New.md", I = "L/Isle.md";
  assert.deepEqual([saidToFollow(v, A, I), saidToFollow(v, I, A)], [30, undefined]);
  await apply(v, [followMutation(v, A, I, 45)]);
  await apply(v, [followMutation(v, I, A, 60)]);
  assert.deepEqual([v.get(A)!.data.understands, v.get(I)!.data.understands], [["[[Isle]] 45%"], ["[[New]] 60%"]]);
  await apply(v, [followMutation(v, I, A, undefined)]);
  assert.ok(!("understands" in v.get(I)!.data));
  assert.deepEqual(v.hints(v.get(A)!).filter((h) => h.key === "understands"), []);
  await apply(v, [{ kind: "setProperty", path: A, key: "understands", value: ["[[Isle]] very much", "[[Far]] minority"] }]);
  assert.equal(v.hints(v.get(A)!).filter((h) => h.key === "understands").length, 1);
  assert.equal(saidToFollow(v, A, "L/Far.md"), 15);
  assert.deepEqual([followWords(95), followWords(50), followWords(0)], ["nearly everything", "the gist", "nothing"]);
});

test("borrowing is counted where it happened, by date", async () => {
  const v = await world(), say = (t: number | null) => languageContacts(v, t).map((c) => `${v.get(c.to)!.title}<${v.get(c.from)!.title} ${c.words.length}${c.said ? ` ${c.said}` : ""}`);
  assert.deepEqual(say(null), ["New<Isle 1", "Cant<Far 0 borrows"], "Hill has the word from New, and didn't borrow it");
  assert.deepEqual(languageContacts(v)[0].fields, [{ field: "sea", count: 1 }]);
  assert.deepEqual(say(at(v, "0800")), []);
  assert.deepEqual(say(at(v, "0860")), ["New<Isle 1"]);
});

test("relations between languages have their own kinds", async () => {
  const v = await world(), g = buildRelationGraph(v, null), kinds = new Set(g.edges.map((r) => r.kind));
  assert.ok(kinds.has("descends-from") && kinds.has("mixed-from"));
  assert.equal(g.kind("descends-from")!.category, "linguistic");
  assert.equal(g.kind("descends-from")!.auto, undefined);
});

test("a dialect becomes a language and no word of it changes", async () => {
  const v = await world(), H = "L/Hill.md", forms = () => Object.fromEntries(lexicon(v, H).map((x) => [x.entry.id, x.entry.form])), before = forms(), plural = () => Object.fromEntries(lexicon(v, H).map((x) => [x.entry.id, paradigms(v, H, x).flatMap((y) => y.cells.map((c) => c.form)).join()])), was = plural();
  assert.deepEqual(before, { 1: "stán", 2: "mero", 4: "vator", 5: "kun", 6: "mos", 9: "bat" });
  assert.equal(was[6], "mos,mesas", "its plural came down with the change: masas > mesas");
  assert.equal(dialectOf(v, H), "L/New.md");
  const own = ownWords(v, "L/New.md");
  await apply(v, await detachDialect(v, H));
  assert.deepEqual(forms(), before, "also those its language changed or took in after it began");
  assert.deepEqual(plural(), was);
  assert.deepEqual([v.get(H)!.data["descends-from"], v.get(H)!.data["dialect-of"], languageSounds(v, H).from.phonology, dialectOf(v, H)], ["[[New]]", undefined, H, undefined]);
  assert.equal(ownWords(v, "L/New.md"), own, "its language is left alone");
  await apply(v, languageDataMutations(v, "L/New.md", { evolution: { changes: [...languageFile(v, "L/New.md").data.evolution!.changes, "[0950] s > h"] } }));
  assert.deepEqual(forms(), before, "and what happens to that language no longer reaches it");
  assert.match(String(await detachDialect(v, H)), /isn't a dialect/);
  const plain = await load({ ...TYPES, "A.md": bare(), "B.md": bare('dialect-of: "[[A]]"\n') });
  await apply(plain, await detachDialect(plain, "B.md"));
  assert.equal(plain.get("B.md")!.data["descends-from"], "[[A]]");
});

test("players don't hear of languages they don't know", async () => {
  const v = await world({ "L/Hush.md": bare("secret: true\n"), "L/Gate.md": bare('understands: ["[[Hush]] 50%", "[[New]] 20%"]\nborrows-from: "[[Hush]]"\n') }), out = playerFiles(v, { t: null } as never) as unknown as { files?: Map<string, string> } & Map<string, string>;
  const all = JSON.stringify([...(out.files ?? out).entries?.() ?? Object.entries(out)]);
  assert.ok(!all.includes("Hush"), "its name is nowhere");
  assert.ok(all.includes("[[New]] 20%"));
});

test("a world of languages is compared fast enough to scrub", async () => {
  const files: Record<string, string> = { ...TYPES, ...CONFIG, "R.md": note("R", 'fc-date: "0100"\n'), "R.lang.json": data({ phonology: P, lexicon: Array.from({ length: 300 }, (_, i) => w(`r${i}`, "ptkbdgmnfs"[i % 10] + "aeiou"[i % 5] + "ptkbdgmnfs"[Math.floor(i / 10) % 10] + "aeiou"[Math.floor(i / 50) % 5], `idea ${i}`)) }) };
  for (let i = 0; i < 24; i++) { files[`D${i}.md`] = note(`D${i}`, `fc-date: "0${200 + i * 20}"\ndescends-from: "[[${i < 4 ? "R" : `D${i % 4}`}]]"\n`); files[`D${i}.lang.json`] = data({ evolution: { changes: [`${"ptkb"[i % 4]} > ${"fvsh"[i % 4]} / _V`] } }); }
  const v = await load(files), t0 = performance.now(), t = likenessTable(v), ms = performance.now() - t0, t1 = performance.now();
  likenessTable(v);
  console.log(`    25 languages × 300 words: ${ms.toFixed(0)} ms, again ${(performance.now() - t1).toFixed(0)} ms`);
  assert.equal(t.langs.length, 25);
  assert.ok(ms < 4000);
});
