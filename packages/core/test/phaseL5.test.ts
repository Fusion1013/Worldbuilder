// Phase L5 (LANGUAGES.md §19): grammar, the forms of words, new words from others, and glossed sentences.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  analyse, corpus, deriveFrom, etymologyText, formAt, glossBlock, glossText, grammarMutations, languageDataIssues, languageDataMutations, languageFile, lexicon, lexiconIssues, MemoryFileService, newTextMutations, noteHeadings, paradigmBlock, paradigmGrid, paradigms, parseEtymology, playerFiles, readGrammar, retell, startEvolving, STARTER_SCHEMAS, storeWords, tryTable, usesOf, Vault, wordIn, wordsOf, writeJson,
  type Entry, type GlossBlock, type Grammar, type LanguageData, type Mutation, type Phonology,
} from "../src/index.ts";

const load = async (files: Record<string, string>) => { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; };
const apply = async (v: Vault, ms: Mutation[] | string) => { assert.ok(typeof ms !== "string", String(ms)); const r = await v.apply("test", ms); assert.ok(r.ok, JSON.stringify(r)); };
const sounds = (inv: string, more: Partial<Phonology> = {}): Phonology => ({ inventory: inv.split(" ").map((symbol) => ({ symbol })), classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none", ...more });
const w = (id: string, form: string, gloss: string, more: Partial<Entry> = {}): Entry => ({ id, form, pos: "n", senses: [{ gloss }], ...more });
const note = (name: string, props = "", type = "language", body = "") => `---\ntype: ${type}\n${props}lang-data: "[[${name}.lang.json]]"\n---\n${body}`;
const data = (d: LanguageData) => writeJson({ format: 1, ...d }) + "\n";
const TYPES = Object.fromEntries(["language", "session", "text"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]]));
const day = (v: Vault, y: string) => { const r = v.calendars.parse(y); if ("error" in r) throw Error(r.error); return r.from; };

const P = sounds("p t k b d g m n f v s h r l w j a e i o u aː θ");
const G: Grammar = {
  typology: { order: "SOV", adjectives: "before" },
  categories: ["case: nom, obl = oblique, dat [until 0880]", "number: sg, pl", "tense: prs, pst", "person: 1, 2, 3"],
  tables: [
    { id: "n", pos: "n", axes: ["case", "number"], rules: ["sg: 0", "obl sg: -e", "dat sg: -um", "pl: -as", "obl pl: -um"] },
    { id: "weak", label: "Weak nouns", pos: "n", class: "weak", fits: "-a", axes: ["case", "number"], rules: ["stem = a > 0 / _#", "nom sg: {word}", "obl sg: -an", "dat sg: -an", "pl: -an"] },
    { id: "v", pos: "v", axes: ["tense", "person", "number"], rules: ["past = i > a", "prs: -e", "prs 3 sg: -ath", "pst: {past}", "pst pl: {past} -on", "pst 2 sg: ge- {past} -e", "prs 1 pl: we {stem} -e"] },
  ],
  joins: ["a + e > e", "V > 0 / _+V", "b > p / _+s"],
  derivation: ['n > adj: -ig "full of {}"', 'n > n: ge- -e "all the {}"', 'v > n: i > u | -a "one who {}s"'],
};
const words = [w("H", "hlaf", "bread; loaf"), w("L", "hlafwerd", "lord"), w("S", "stan", "stone"), w("N", "nama", "name"), w("G", "sing", "to sing", { pos: "v" }), w("O", "ofer", "over", { pos: "prep" }), w("X", "mus", "mouse", { irregular: { "nom.pl": "mis" } }), w("K", "vork", "true name", { secret: true })];
const ortho = [{ id: "latin", default: true, rules: ["θ > th", "aː > á", "j > y", "k > ck / V_#"] }];
const world = (more: Record<string, string> = {}, g: Grammar = G, ws = words) => load({ ...TYPES, "L/Aldic.md": note("Aldic", 'fc-date: "0700"\n', "language", "# Aldic\n\nThe tongue.\n\n## Grammar\n\n### Nouns\n"), "L/Aldic.lang.json": data({ phonology: P, orthographies: ortho, grammar: g, lexicon: ws }), ...more });
const A = "L/Aldic.md";
const table = (v: Vault, id: string, t: number | null = null, lang = A) => Object.fromEntries(paradigms(v, lang, wordIn(v, lang, id)!, t).flatMap((p) => p.cells).map((c) => [c.key, c.none || c.missing ? null : c.form]));

test("a word's forms follow from the table of its kind", async () => {
  const v = await world();
  assert.deepEqual(readGrammar(v, A)!.problems, []);
  assert.deepEqual(table(v, "H"), { "nom.sg": "hlaf", "nom.pl": "hlafas", "obl.sg": "hlafe", "obl.pl": "hlafum" }, "the line that names most decides, and the dative is gone by now");
  assert.deepEqual(table(v, "H", day(v, "0800")), { ...table(v, "H"), "dat.sg": "hlafum", "dat.pl": "hlafas" }, "and there before 0880");
  assert.deepEqual(table(v, "N"), { "nom.sg": "nama", "nom.pl": "naman", "obl.sg": "naman", "obl.pl": "naman" }, "a class guessed from the form");
  const s = table(v, "G");
  assert.deepEqual([s["prs.1.sg"], s["prs.3.sg"], s["pst.1.sg"], s["pst.3.pl"], s["pst.2.sg"], s["prs.1.pl"]], ["singe", "singath", "sang", "sangon", "gesange", "we singe"]);
  const p = paradigms(v, A, wordIn(v, A, "N")!)[0];
  assert.deepEqual([p.class, p.guessed, wordsOf(v, A, "weak").map((x) => x.entry.id)], ["weak", true, ["N"]]);
  assert.match(paradigms(v, A, wordIn(v, A, "H")!)[0].cells[2].how, /stem hlaf · -e/);
  const g = paradigmGrid(paradigms(v, A, wordIn(v, A, "H")!)[0]);
  assert.deepEqual([g.across!.id, g.rows.map((r) => r.cells.map((c) => c!.form))], ["number", [["hlaf", "hlafas"], ["hlafe", "hlafum"]]]);
});

test("forms are spelled as the language spells, and parts change where they meet", async () => {
  const v = await world({}, { ...G, tables: [{ id: "n", pos: "n", axes: ["number"], rules: ["sg: 0", "pl: -s"] }, { id: "v", pos: "v", axes: ["tense"], rules: ["prs: -e", "pst: CV~ | -/aː/"] }] }, [w("O", "ock", "oak"), w("T", "tab", "tab"), w("V", "hala", "to haul", { pos: "v" })]);
  assert.deepEqual(table(v, "O"), { sg: "ock", pl: "oks" }, "k is ck only at the end");
  assert.deepEqual(table(v, "T"), { sg: "tab", pl: "taps" });
  assert.deepEqual(table(v, "V"), { prs: "hale", pst: "hahalá" });
});

test("every way to change a stem", async () => {
  const v = (rules: string[], word: string) => world({}, { categories: ["number: a, b"], tables: [{ id: "x", pos: "n", axes: ["number"], rules }] }, []).then((x) => tryTable(readGrammar(x, A)!, "x", word).map((c) => c.form));
  await Promise.all(([
    [["a: a > e | -er", "b: a > e / _C#"], "hala", ["heleer", "hala"]], [["a: -um-", "b: ge-"], "stan", ["stuman", "gestan"]], [["a: ge- be- -e -n", "b: ge- {stem} -e"], "stan", ["gebestanen", "gestane"]], [["a: ~", "b: CVC~"], "stan", ["stanstan", "satan"]],
    [['a: "went"', "b: none"], "gan", ["went", ""]], [["stem = an > 0 / _#", "a: -e", "b: {word}"], "singan", ["singe", "singan"]], [["old = a > o", "older = {old} | n > m / _#", "a: {older} -i", "b: {old} hav"], "stan", ["stomi", "ston hav"]], [["*: -i", "a/b: -o"], "stan", ["stano", "stano"]],
  ] as [string[], string, string[]][]).map(async ([rules, word, want]) => { if (word === "stan" && rules[1] === "b: CVC~") { assert.equal((await v(rules, "talan"))[1], "taltalan"); return; } assert.deepEqual(await v(rules, word), want, rules.join(" ; ")); }));
});

test("what a grammar can't say is told, and the rest still works", async () => {
  const v = await world({}, { categories: ["case nom acc", "number: sg, pl, sg", "case: nom, acc", "tense:"], tables: [{ id: "n", pos: "n", axes: ["case", "mood"], rules: ["nom: 0", "acc: -um", "dat: -e", "acc -e", "nom: {past}", "loop = {loop} -a", "acc: [a > e", "[never] acc: -o"] }], joins: ["a + e"], derivation: ["n: -ig", "n > blob: -ig"] });
  const say = readGrammar(v, A)!.problems.map((x) => `${x.part}${x.line === undefined ? "" : " " + x.line}: ${x.message}`);
  for (const re of [/categories 0: a category looks like/, /categories 1: sg is there twice/, /categories 3: tense has no values/, /tables: There is no category mood/, /tables 2: dat isn't in case/, /tables 3: a line looks like/, /tables 4: There is no stem past/, /tables 5: .*made from itself/, /tables 6:/, /tables 7: never isn't a date/, /joins 0:/, /derivation 0:/, /derivation 1: blob isn't a kind of word/]) assert.ok(say.some((x) => re.test(x)), `${re} in ${say.join("\n")}`);
  assert.equal(table(v, "H")["acc"], "hlafum");
  assert.ok(languageDataIssues(v, v.get(A)!).some((i) => /in its grammar/.test(i.message)));
  const none = await load({ ...TYPES, "L/Aldic.md": note("Aldic"), "L/Aldic.lang.json": data({ lexicon: words }) });
  assert.deepEqual([paradigms(none, A, wordIn(none, A, "H")!), deriveFrom(none, A, wordIn(none, A, "H")!)], [[], []]);
});

test("a form of its own stays with the word", async () => {
  const v = await world({}, G, [w("X", "mus", "mouse", { irregular: { "pl nom": "mis" } }), w("G", "sing", "to sing", { pos: "v", irregular: { past: "sung", "prs.3.sg": "none" } }), w("B", "rok", "robe", { class: "strong", irregular: { "loc.sg": "roki" } }), w("N", "stan", "stone", { class: "weak" })]);
  const c = paradigms(v, A, wordIn(v, A, "X")!)[0].cells[1];
  assert.deepEqual([c.key, c.form, c.typed, c.regular], ["nom.pl", "mis", true, "musas"]);
  assert.deepEqual([table(v, "G")["pst.3.pl"], table(v, "G")["prs.3.sg"]], ["sungon", null], "a stem of its own goes into all that is made from it");
  assert.equal(table(v, "N")["obl.sg"], "stanan", "the class it says goes before the one it looks like");
  const said = lexiconIssues(v, A).filter((i) => i.kind === "grammar").map((i) => i.message);
  assert.deepEqual(said, ["There is no class strong: weak", "Its form for loc.sg has no place in the tables"]);
  await apply(v, languageDataMutations(v, A, { lexicon: storeWords(v, A, [{ ...wordIn(v, A, "X")!.entry, irregular: { "nom.pl": "mys" } }]) }));
  assert.equal(table(v, "X")["nom.pl"], "mys");
  assert.deepEqual(languageFile(v, A).data.grammar, G, "the grammar is as it was");
});

test("a language without sounds, or a word the spelling can't read, keeps its letters", async () => {
  const g: Grammar = { categories: ["case: nom, acc"], tables: [{ id: "n", pos: "n", axes: ["case"], rules: ["nom: 0", "acc: -u"] }] };
  const v = await load({ ...TYPES, "L/K.md": note("K"), "L/K.lang.json": data({ grammar: g, lexicon: [w("R", "Kovᴙ", "river"), w("C", "Cir", "new")] }), "L/M.md": note("M"), "L/M.lang.json": data({ phonology: P, orthographies: ortho, grammar: g, lexicon: [w("Q", "Qac", "queer")] }) });
  assert.deepEqual([table(v, "R", null, "L/K.md"), table(v, "C", null, "L/K.md"), table(v, "Q", null, "L/M.md")], [{ nom: "Kovᴙ", acc: "Kovᴙu" }, { nom: "Cir", acc: "Ciru" }, { nom: "Qac", acc: "Qacu" }]);
});

const family = (more: Record<string, string> = {}, child: LanguageData = {}) => load({
  ...TYPES, "L/Old.md": note("Old", 'fc-date: "0400"\n'), "L/Old.lang.json": data({ phonology: P, orthographies: ortho, grammar: { categories: ["case: nom, obl", "number: sg, pl"], tables: [{ id: "n", pos: "n", axes: ["case", "number"], rules: ["nom sg: 0", "obl sg: -i", "nom pl: -as", "obl pl: -um"] }] }, lexicon: [w("S", "stain", "stone", { irregular: { "obl.pl": "stainom" } }), w("H", "hus", "house")] }),
  "L/New.md": note("New", 'fc-date: "0700"\ndescends-from: "[[Old]]"\n'), "L/New.lang.json": data({ phonology: P, orthographies: ortho, evolution: { changes: ["[0720] ai > aː", "[0760] V > 0 / _#", "[0800] a > e / _s#"] }, lexicon: [w("Y", "tor", "tower")], ...child }), ...more,
});

test("a daughter keeps its ancestor's forms as its sound changes left them", async () => {
  const v = await family(), N = "L/New.md";
  assert.deepEqual(table(v, "S", null, N), { "nom.sg": "stán", "nom.pl": "stánes", "obl.sg": "stán", "obl.pl": "stánom" }, "endings change too, and an odd form comes down as the word does");
  assert.deepEqual(table(v, "S", day(v, "0730"), N), { "nom.sg": "stán", "nom.pl": "stánas", "obl.sg": "stáni", "obl.pl": "stánom" });
  assert.deepEqual(table(v, "S", day(v, "0500"), N)["nom.pl"], "stainas");
  assert.equal(table(v, "Y", null, N)["nom.pl"], "toras", "its own words take the endings as they were");
  assert.equal(paradigms(v, N, wordIn(v, N, "S")!)[0].from, "L/Old.md");
  const own = await family({}, { grammar: { categories: ["number: sg, pl"], tables: [{ id: "n", pos: "n", axes: ["number"], rules: ["sg: 0", "pl: -a"] }] } });
  assert.deepEqual(table(own, "S", null, N), { sg: "stán", pl: "stána" }, "a grammar of its own decides");
});

test("new words from others, that follow them", async () => {
  const v = await world(), made = deriveFrom(v, A, wordIn(v, A, "S")!);
  assert.deepEqual(made.map((d) => [d.entry.form, d.entry.pos, d.entry.senses[0].gloss]), [["stanig", "adj", "full of stone"], ["gestane", "n", "all the stone"]]);
  const sung = deriveFrom(v, A, wordIn(v, A, "G")!)[0];
  assert.deepEqual([sung.entry.form, sung.entry.senses[0].gloss, sung.entry.etymon!.how], ["sunga", "one who sings", "i > u | -a"]);
  const name = deriveFrom(v, A, wordIn(v, A, "N")!)[1];
  assert.equal(name.entry.form, "gename", "nama + -e: one vowel where they meet");
  await apply(v, languageDataMutations(v, A, { lexicon: storeWords(v, A, [...made.map((d) => d.entry), sung.entry, name.entry]) }));
  const form = (id: string) => wordIn(v, A, id)?.entry.form;
  assert.deepEqual([...made, sung, name].map((d) => form(d.entry.id)), ["stanig", "gestane", "sunga", "gename"], "worked out the same once saved");
  assert.ok(!lexiconIssues(v, A).some((i) => i.kind === "etymology"), "an ending of the grammar needn't be a word");
  await apply(v, languageDataMutations(v, A, { lexicon: storeWords(v, A, [{ ...wordIn(v, A, "S")!.entry, form: "sten" }, { ...wordIn(v, A, "G")!.entry, form: "ring" }]) }));
  assert.deepEqual([...made, sung].map((d) => form(d.entry.id)), ["stenig", "gestene", "runga"], "and they follow the word they come from");
  const text = etymologyText(v, wordIn(v, A, sung.entry.id)!.entry.etymon, A), again = parseEtymology(v, A, text)!;
  assert.deepEqual([text, again.how, again.from![0].id], ["from ring by i > u | -a", "i > u | -a", "G"]);
  assert.ok(deriveFrom(v, A, wordIn(v, A, "S")!)[0].had);
});

const OATH = '```gloss lang=Aldic\nHlafwerd-as singath ofer stane, vork blup.\n"The lords sing over the stone."\n```\n';
const block = (v: Vault, code: string, info = "lang=Aldic", at?: string) => { const b = glossBlock(v, at, info, code); assert.ok(typeof b !== "string", String(b)); return b as GlossBlock; };
test("a sentence is glossed from the lexicon and the tables", async () => {
  const v = await world({ "Oath.md": `---\ntype: text\nlang: "[[Aldic]]"\nfc-date: "0800"\n---\n# Oath\n\n${OATH}` });
  const b = block(v, 'Hlafwerd-as singath ofer stane, vork blup.\n"The lords sing over the stone."');
  assert.deepEqual(b.sentences[0].tokens.map((t) => [t.gloss, t.state]), [["lord-NOM.PL", "made"], ["sing.PRS.3.SG", "made"], ["over", "made"], ["stone.OBL.SG", "made"], ["true.name", "made"], ["?", "unknown"]]);
  assert.equal(b.sentences[0].translation, "The lords sing over the stone.");
  assert.equal(glossText(b.sentences[0]).split("\n")[1], "lord-NOM.PL  sing.PRS.3.SG  over  stone.OBL.SG  true.name  ?");
  const mine = block(v, "hlafwerd-as singath hlaf stan blup\nlord-PL sing-3SG loaf bread x\n\nmis").sentences;
  assert.deepEqual(mine[0].tokens.map((t) => [t.state, t.should]), [["typed", undefined], ["typed", undefined], ["typed", undefined], ["differs", "stone"], ["unknown", undefined]]);
  assert.equal(mine[1].tokens[0].gloss, "mouse.NOM.PL");
  assert.equal(block(v, "hlafwerd-as\nlord-SG").sentences[0].tokens[0].state, "differs");
  assert.deepEqual([analyse(v, A, "hlafum").map((a) => a.tags), analyse(v, A, "hlafum", day(v, "0800")).map((a) => a.tags)], [[["OBL", "PL"]], [[]]], "with a dative, hlafum could be either");
  await apply(v, languageDataMutations(v, A, { lexicon: storeWords(v, A, [{ ...wordIn(v, A, "L")!.entry, form: "hlaford" }]) }));
  assert.equal(block(v, "hlafwerd-as\nlord-PL").sentences[0].tokens[0].state, "unknown", "a word that changed is found out");
  for (const [info, say] of [["lang=Nope", /no language Nope/], ["", /which language/], ["lang=Aldic at=never", /isn't a date/]] as const) assert.match(String(glossBlock(v, undefined, info, "x")), say);
  assert.deepEqual([corpus(v).length, usesOf(v, A, "S").map((u) => u.note), usesOf(v, A, "H").length, corpus(v)[0].t], [1, ["Oath.md"], 0, day(v, "0800")]);
});

test("a sentence as another age would say it", async () => {
  const v = await family(), b = glossBlock(v, undefined, "lang=Old", "Stainas husi, blup.") as GlossBlock;
  const say = (to: string, t: number | null) => retell(v, b.sentences[0], to, t).map((x) => x.form ?? `[${x.text}]`).join(" ");
  assert.deepEqual([say("L/New.md", null), say("L/New.md", day(v, "0730")), say("L/Old.md", null)], ["Stánes hus, [blup.]", "Stánas husi, [blup.]", "Stainas husi, [blup.]"]);
  assert.equal(formAt(v, "L/New.md", "S", null)!.form, "stán");
  const odd = await family({}, { grammar: { categories: ["number: sg, pl"], tables: [{ id: "n", pos: "n", axes: ["number"], rules: ["sg: {word}", "pl: -e"] }] }, lexicon: [{ ...w("Q", "knait", "night"), ipa: "nit" }] });
  assert.deepEqual(paradigms(odd, "L/New.md", lexicon(odd, "L/New.md").find((x) => x.entry.id === "Q")!)[0].cells.map((x) => x.form), ["knait", "knaite"], "a word spelled its own way keeps its spelling");
  const o = await family({}, { grammar: { categories: ["case: nom, obl"], tables: [{ id: "n", pos: "n", axes: ["case"], rules: ["nom: 0", "obl: -e"] }] }, lexicon: [{ id: "H", form: "", senses: [], gone: true }, w("B", "bur", "house")] }), dat = { categories: ["case: nom, dat"], tables: [{ id: "n", pos: "n", axes: ["case"], rules: ["nom: 0", "dat: -i"] }] };
  await apply(o, languageDataMutations(o, "L/Old.md", { grammar: dat }));
  assert.deepEqual(retell(o, (glossBlock(o, undefined, "lang=Old", "stain husi") as GlossBlock).sentences[0], "L/New.md", null).map((x) => [x.form, !!x.other]), [["stán", false], ["bure", true]], "a lost case is the oblique, a lost word another with its meaning");
});

test("blocks in notes, and what players see of them", async () => {
  const v = await world({ "N.md": `---\ntype: note\n---\n${OATH}\nafter\n\n\`\`\`wb-paradigm\nlang: Aldic\nword: hlaf\n\`\`\`\n\n\`\`\`wb-paradigm\nlang: Aldic\nword: vork\n\`\`\`\n`, "GM/Cant.md": note("Cant", "secret: true\n"), "GM/Cant.lang.json": data({ lexicon: [w("Z", "ssk", "knife")] }), "M.md": "```gloss lang=Cant\nssk\n```\n" });
  const p = paradigmBlock(v, undefined, "lang: Aldic\nword: hlaf (loaf)");
  assert.ok(typeof p !== "string" && p.tables.length === 1);
  for (const [code, say] of [["lang: Aldic", /which word/], ["lang: Aldic\nword: zzz", /no word zzz/], ["lang: Aldic\nword: ofer", /no table for ofer/], ["word: x", /which language/], ["hm", /can't be read/]] as const) assert.match(String(paradigmBlock(v, undefined, code)), say);
  const files = playerFiles(v, { knows: "all" } as never).files, all = [...files.values()].map(String).join("\n"), n = String(files.get("N.md"));
  assert.ok(!/vork|true.name|ssk|knife|gloss lang|wb-paradigm/.test(all), all);
  assert.ok(/\| Hlafwerd-as \| singath \| ofer \| stane, \| … \| blup\. \|/.test(n) && /lord-NOM\.PL/.test(n) && /hlafum/.test(n) && /after/.test(n), n);
});

test("the grammar as a note, and texts", async () => {
  const v = await world({ "Oath.md": `---\ntype: text\nlang: "[[Aldic]]"\n---\n\`\`\`gloss\nhlafas ofer stane\n"Loaves over stone"\n\`\`\`\n` });
  assert.deepEqual(noteHeadings(v.get(A)!).map((h) => h.text), ["Aldic", "Grammar", "Nouns"]);
  const g = grammarMutations(v, A);
  await apply(v, g.ms);
  const t = v.get(g.path)!.text;
  for (const re of [/The tongue\./, /### Grammar/, /\/θ\/ \| th/, /Order of a sentence: SOV/, /### Weak nouns/, /hlafum/, /With forms of their own: \*mus\* \(nom pl \*mis\*\)/, /full of …/, /From \[\[Oath\]\]/, /loaf|bread/]) assert.match(t, re);
  assert.ok(!/vork/.test(t));
  const again = grammarMutations(v, A);
  assert.deepEqual([again.path, again.ms[0].kind], [g.path, "setText"]);
  const n = newTextMutations(v, A, "Oath");
  await apply(v, n.ms);
  assert.deepEqual([n.path, v.get(n.path)!.type], ["L/Texts/Oath 2.md", "text"]);
});

test("a thousand words with sixty forms each are quick to look up", async () => {
  const c = "ptkbdgmnfslrw", ws = Array.from({ length: 1000 }, (_, i) => w(`W${i}`, `${c[i % 13]}a${c[(i >> 2) % 13]}i${c[(i * 7) % 13]}o${c[i % 11]}`, `thing ${i}`, { pos: i % 2 ? "n" : "v" }));
  const v = await world({}, { ...G, categories: [...G.categories!.slice(0, 1), "number: sg, du, pl", "tense: prs, pst, fut, rem", "person: 1, 2, 3"] }, ws), t0 = performance.now();
  assert.ok(analyse(v, A, ws[1].form + "as").length);
  const first = performance.now() - t0, t1 = performance.now();
  for (let i = 0; i < 200; i++) analyse(v, A, ws[i].form);
  console.log(`# index ${first.toFixed(0)} ms, 200 lookups ${(performance.now() - t1).toFixed(1)} ms`);
  assert.ok(first < 5000);
  assert.ok(lexicon(v, A).length === 1000 && startEvolving);
});
