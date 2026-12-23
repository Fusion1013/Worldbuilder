// Phase L3 (LANGUAGES.md §19): a language's words.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blockTable, BUILTIN_PRESETS, CONCEPT_LISTS, conceptWords, descendantsOf, dictionaryMutations, dropWord, entryOf, etymologyOf, etymologyText, fieldCounts, findWords, fold, goneWords, guessColumns, guessFields,
  languageDataMutations, languageFile, languageSounds, lexicon, lexiconBlock, lexiconCsv, lexiconIssues, makeNames, MemoryFileService, newId, ownWords, parseEtymology, parseTable, parseWordLine, parseWordList, planImport,
  playerFiles, playerVault, putWords, readTable, saidOf, searchWords, soundKey, STARTER_SCHEMAS, suggestWords, Vault, wordAt, wordNoteMutations, wordNotes, wordNoteSync, writeJson,
  type Draft, type Entry, type LanguageData, type Mutation, type NameStyle, type Word,
} from "../src/index.ts";

const load = async (files: Record<string, string>) => { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; };
const apply = async (v: Vault, ms: Mutation[] | string) => { assert.ok(typeof ms !== "string", String(ms)); const r = await v.apply("test", ms); assert.ok(r.ok, JSON.stringify(r)); };
const preset = (id: string) => BUILTIN_PRESETS.find((p) => p.id === id)!.data;
const w = (id: string, form: string, gloss = "", more: Partial<Entry> = {}): Entry => ({ id, form, senses: gloss ? gloss.split("; ").map((g) => ({ gloss: g })) : [], ...more });
const lang = (props = "") => `---\ntype: language\n${props}---\n`;
const data = (d: LanguageData) => writeJson({ format: 1, ...d }) + "\n";
const TYPES = Object.fromEntries(["language", "session", "region"].filter((t) => STARTER_SCHEMAS[t]).map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]]));
const A = "L/Aldic.md", T = "L/Thessan.md", M = "L/Marcher.md", O = "L/Old Aldic.md";
const world = (more: Record<string, string> = {}) => load({
  ...TYPES,
  [O]: lang('lang-data: "[[Old Aldic.lang.json]]"\nfc-date: "0400"\nfc-end: "0700"\n'), "L/Old Aldic.lang.json": data({ lexicon: [w("O1", "hlaif", "bread", { pos: "n" })] }),
  [A]: lang('lang-data: "[[Aldic.lang.json]]"\ndescends-from: "[[Old Aldic]]"\n'),
  "L/Aldic.lang.json": data({ ...preset("clipped-northern"), lexicon: [
    w("A1", "hlaf", "bread, loaf; food", { pos: "n", etymon: { kind: "inherited", from: [{ id: "O1", lang: "[[Old Aldic]]", form: "hlaif" }] } }),
    w("A2", "stan", "stone", { pos: "n", senses: [{ gloss: "stone", fields: ["land"] }] }), w("A3", "ford", "river crossing", { pos: "n", senses: [{ gloss: "river crossing", fields: ["place names"] }] }),
    w("A4", "stanford", "town at a stone ford", { pos: "name", etymon: { kind: "compound", from: [{ id: "A2" }, { id: "A3" }] } }),
    w("A5", "gá", "to go", { pos: "v" }), w("A6", "vork", "the true name", { pos: "n", secret: true }), w("A7", "lafa", "sea biscuit", { pos: "n", attested: "0800", etymon: { kind: "loan", from: [{ id: "T1", lang: "[[Thessan]]" }] }, senses: [{ gloss: "sea biscuit", fields: ["food/bread"], register: "slang" }] }),
  ] }),
  [T]: lang('lang-data: "[[Thessan.lang.json]]"\n'), "L/Thessan.lang.json": data({ lexicon: [w("T1", "láfa", "sea", { pos: "n" })] }),
  [M]: lang('dialect-of: "[[Aldic]]"\nlang-data: "[[Marcher.lang.json]]"\n'), "L/Marcher.lang.json": data({ lexicon: [w("A2", "steen", "stone", { pos: "n" }), { id: "A5", form: "", senses: [], gone: true }, w("M1", "brok", "stream", { pos: "n" })] }),
  ...more,
});
const forms = (ws: Word[]) => ws.map((x) => x.entry.form);

test("a word is one line in the file, and what can't be read stays there", async () => {
  const v = await load({ ...TYPES, [A]: lang('lang-data: "[[Aldic.lang.json]]"\n'), "L/Aldic.lang.json": '{ "format": 1, "lexicon": [ { "id": "1", "form": "a", "mine": { "x": [1] }, "senses": ["one"] }, { "form": "no id" }, { "id": "1", "form": "again" } ], "later": 2 }' });
  assert.equal(languageFile(v, A).errors.length, 2);
  await apply(v, languageDataMutations(v, A, { lexicon: putWords(ownWords(v, A), [w("2", "b", "two")]) }));
  const text = v.fileText("L/Aldic.lang.json")!, raw = JSON.parse(text);
  assert.deepEqual(raw.lexicon.map((x: any) => x.form), ["a", "b", "no id", "again"]);
  assert.deepEqual([raw.lexicon[0].mine, raw.later], [{ x: [1] }, 2]);
  assert.equal(text.split("\n").filter((l) => /"form"/.test(l)).length, 4);
  assert.ok(text.split("\n").filter((l) => /"form"/.test(l)).every((l) => /^ {4}\{.*\},?$/.test(l)));
  assert.equal(languageFile(v, A).errors.length, 2, "read again, the same");
  const ids = new Set(Array.from({ length: 500 }, () => newId()));
  assert.ok(ids.size === 500 && [...ids].every((x) => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(x)));
});

test("a dialect has its parent's words, with its own changes", async () => {
  const v = await world(), m = lexicon(v, M);
  assert.deepEqual(forms(m).sort(), ["brok", "ford", "hlaf", "lafa", "stanford", "steen", "vork"]);
  assert.deepEqual(m.filter((x) => x.own).map((x) => [x.entry.form, !!x.changed]), [["steen", true], ["brok", false]]);
  assert.deepEqual(forms(goneWords(v, M)), ["gá"]);
  assert.deepEqual(forms(lexicon(v, A)).length, 7, "a daughter that isn't a dialect has only its own");
  await apply(v, languageDataMutations(v, M, { lexicon: dropWord(v, M, "A3") }));
  assert.ok(!forms(lexicon(v, M)).includes("ford") && forms(lexicon(v, A)).includes("ford"));
  await apply(v, languageDataMutations(v, M, { lexicon: dropWord(v, M, "M1") }));
  assert.deepEqual(ownWords(v, M).map((e) => [e.id, !!e.gone]), [["A2", false], ["A5", true], ["A3", true]]);
});

test("searching by word, by meaning, by ear and by condition", async () => {
  const v = await world(), all = lexicon(v, A), find = (q: string) => forms(searchWords(v, all, q));
  assert.deepEqual([find("bread")[0], find("stone").slice(0, 2), find("go")[0], find("GA")[0], find("crossing")], ["hlaf", ["stan", "stanford"], "gá", "gá", ["ford"]]);
  assert.deepEqual(find("pos = noun and field = food"), ["lafa"]);
  assert.deepEqual([find("from:Thessan"), find("from = [[Old Aldic]]"), find("pos:v"), find("has:secret"), find("register != slang and pos=n and sea"), find("field:food/bread biscuit")], [["lafa"], ["hlaf"], ["gá"], ["vork"], [], ["lafa"]]);
  assert.deepEqual([find("vorc"), soundKey("Phjordh"), fold("Þórðr Æsir")], [["vork"], "fiord", "thordr aesir"]);
  assert.deepEqual(find("nothing like it"), []);
  assert.deepEqual(findWords(v, "sea").map((x) => [x.lang, x.entry.form]), [[T, "láfa"], [A, "lafa"]]);
  assert.deepEqual(fieldCounts(all).map((f) => `${f.field} ${f.count}`), ["food 1", "food/bread 1", "land 1", "place names 1"]);
});

test("a word a line, as people write them and as lists in notes have them", () => {
  const d = (l: string) => parseWordLine(l) as Draft, short = (l: string) => { const x = d(l); return [x.form, x.pos, x.senses.map((s) => s.gloss)]; };
  assert.deepEqual(short("hlaf n. bread; loaf"), ["hlaf", "n", ["bread", "loaf"]]);
  assert.deepEqual(short("hlaf n bread"), ["hlaf", "n", ["bread"]]);
  assert.deepEqual(short("- Nahr - Ocean"), ["Nahr", undefined, ["Ocean"]]);
  assert.deepEqual(short("- **Ian** - In reference to a large group of people."), ["Ian", undefined, ["In reference to a large group of people."]]);
  assert.deepEqual([short("gá (v): to go"), short("run = noun, a letter"), short('"of old" adv. long ago'), short("va a big one")], [["gá", "v", ["to go"]], ["run", undefined, ["noun, a letter"]], ["of old", "adv", ["long ago"]], ["va", undefined, ["a big one"]]]);
  assert.deepEqual(d("láfa /'la:fa/ n. sea [sea, water]; deep #dark_things < Proto-Erathic lapa @0710"), { form: "láfa", ipa: "ˈlaːfa", pos: "n", senses: [{ gloss: "sea", fields: ["sea", "water"] }, { gloss: "deep", fields: ["dark things"] }], etymology: "from Proto-Erathic lapa", attested: "0710" });
  assert.deepEqual([d("láfa n. sea @0710 < stan + ford").attested, d("láfa n. sea @0710 < stan + ford").etymology], ["0710", "stan + ford"]);
  assert.deepEqual([d("Grod, Gorod, Gord - City").form, d("Grod, Gorod, Gord - City").variants, d("-werd keeper").pos, d("hestr n. horse").senses[0].fields], ["Grod", ["Gorod", "Gord"], "aff", ["animals"]]);
  assert.equal(d("- **Dar** - Performing truth. Important concept for the people, the act of performing something in the true way").senses[0].definition, "Important concept for the people, the act of performing something in the true way");
  assert.equal(typeof parseWordLine("- "), "string");
  const list = parseWordList("# Words\nSome prose - with a dash.\n## Nouns\n- Les - Forest\n- Ty videl les? - \"Did you see it?\"\n- Chto? - \"What?\"\n- a point: that is far too long to be a word - see\n## Verbs\n- Kor - Fight\n## Units\n- Nik - Suffix for small unit\n- **Past** - \n| a | b |\n```\n- x - y\n```\n", true);
  assert.deepEqual(list.map((x) => [x.draft!.form, x.draft!.pos]), [["Les", "n"], ["Chto", "n"], ["Kor", "v"], ["Nik", undefined]]);
});

test("etymologies are read, written back, and followed both ways", async () => {
  const v = await world(), read = (t: string) => parseEtymology(v, A, t)!;
  for (const t of ["stan + ford", "loan Thessan láfa", "inherited Old Aldic hlaif", "calque Thessan láfa", "coined by [[Queen Isra]]", "coined", "sound", "unknown", "perhaps a joke", "from stan"]) assert.equal(etymologyText(v, read(t)), t);
  assert.deepEqual([read("from Old Aldic hlaif").kind, read("from Thessan lafa").kind, read("hlaf + -werd").kind, read("from Thessan zzz").from], ["inherited", "loan", "derived", [{ lang: "[[Thessan]]", form: "zzz" }]]);
  const tree = etymologyOf(v, lexicon(v, A).find((x) => x.entry.id === "A1")!);
  assert.deepEqual([tree.from[0].form, tree.from[0].lang], ["hlaif", O]);
  assert.deepEqual([descendantsOf(v, "O1").map((d) => d.word.entry.form), descendantsOf(v, "A2").map((d) => d.word.entry.form)], [["hlaf"], ["stanford"]]);
});

test("what to look at in a lexicon", async () => {
  const v = await world(), own = ownWords(v, A);
  await apply(v, languageDataMutations(v, A, { lexicon: [...own.filter((e) => e.id !== "A3"), w("B1", "nix"), w("B2", "stán", "stone", { pos: "n" }), w("B3", "stan", "tooth", { pos: "n" }), w("B4", "xoqq", "odd", { pos: "n" }), w("B5", "tor", "gate", { attested: "0900", obsolete: "0800" }), w("B6", "ring", "ring", { etymon: { kind: "derived", from: [{ id: "B6" }] } }),
    w("B7", "ana", "sail", { attested: "0900", etymon: { kind: "loan", from: [{ id: "O1", lang: "[[Old Aldic]]" }] } })] }));
  const is = lexiconIssues(v, A), of = (id: string) => is.filter((i) => i.id === id).map((i) => i.kind);
  assert.ok(of("A4").includes("etymology") && of("B1").includes("sense") && of("B2").includes("gloss") && of("B3").includes("alike") && of("A2").includes("alike") && of("B4").includes("sounds"));
  assert.ok(of("B5").includes("dates") && of("B6").includes("etymology"));
  assert.match(is.find((i) => i.id === "B7" && i.kind === "dates")!.message, /borrowed after Old Aldic was spoken/);
  assert.deepEqual(of("A5"), []);
});

test("words live in time", async () => {
  const v = await world(), at = (y: string) => { const r = v.calendars.parse(y); return "error" in r ? null : r.from; };
  const e = w("X", "x", "y", { attested: "0710", obsolete: "0900" });
  assert.deepEqual([wordAt(v, e, null), wordAt(v, e, at("0700")), wordAt(v, e, at("0800")), wordAt(v, e, at("0950"))], ["used", "later", "used", "gone"]);
});

test("meanings without a word, and new words for them", async () => {
  const core = CONCEPT_LISTS[0].concepts.length, basic = CONCEPT_LISTS[1].concepts.length;
  assert.ok(core >= 95 && core <= 105 && basic >= 195 && basic <= 215, `${core} ${basic}`);
  for (const l of CONCEPT_LISTS) assert.equal(new Set(l.concepts.map((c) => c.gloss)).size, l.concepts.length, l.id);
  const v = await world(), s = languageSounds(v, A), all = lexicon(v, A), has = (g: string) => conceptWords(all, CONCEPT_LISTS[0]).find((c) => c.concept.gloss === g)!.words.map((x) => x.entry.form);
  assert.deepEqual([has("stone"), has("walk"), has("water")], [["stan"], ["gá"], []]);
  assert.deepEqual([guessFields("a harbour"), guessFields("nonsense")], [["place names"], []]);
  const taken = forms(all), got = suggestWords(s, { count: 60, seed: 4, taken });
  assert.equal(got.length, 60);
  assert.ok(new Set([...taken, ...got.map((g) => g.form)]).size === taken.length + 60);
  assert.ok(suggestWords(s, { pos: "pron", count: 6, seed: 1, taken }).every((g) => !g.ipa.includes(".")));
  assert.deepEqual(suggestWords(languageSounds(v, T), { count: 3, seed: 1, taken: [] }), []);
});

test("a spreadsheet goes out and comes back the same", async () => {
  const v = await world(), all = lexicon(v, A), csv = lexiconCsv(v, [...all, { entry: w("Z", "-werd", 'keeper, "guard"', { pos: "aff", notes: "=1+1" }), lang: A, own: true }]);
  assert.match(csv, /'-werd/); assert.match(csv, /'=1\+1/);
  const rows = parseTable(csv), { columns, head } = guessColumns(rows), back = readTable(rows, columns, head);
  assert.ok(head && back.every((r) => r.draft));
  assert.deepEqual(back.at(-1)!.draft, { form: "-werd", pos: "aff", senses: [{ gloss: 'keeper, "guard"' }], notes: "=1+1" });
  const plan = planImport(v, A, back.slice(0, -1).map((r) => r.draft!), () => newId());
  assert.deepEqual([plan.add.length, plan.update.length, plan.same], [0, 0, all.length], JSON.stringify(plan));
  // other people's: semicolons, a heading that names the language, a meaning more
  const o = parseTable("Aldic;English;Part of Speech\nstan;stone;Noun\nstan;gem;noun\nmol;mole;noun\n;nothing;\n"), g = guessColumns(o), r = readTable(o, g.columns, g.head);
  assert.deepEqual(g.columns, ["form", "gloss", "pos"]);
  assert.equal(r.at(-1)!.problem, "There is no word in the row");
  const p2 = planImport(v, A, r.flatMap((x) => x.draft ?? []), () => newId());
  assert.deepEqual([p2.add.map((e) => [e.form, e.senses[0].gloss]), p2.update.length], [[["stan", "gem"], ["mol", "mole"]], 0], "a word that means something else is another word");
  assert.deepEqual(guessColumns([["les", "forest"]]), { columns: ["form", "gloss"], head: false });
  const p3 = planImport(v, A, [{ form: "gá", senses: [{ gloss: "go" }, { gloss: "travel" }], attested: "0700" }], () => "N");
  assert.deepEqual(p3.update.map((e) => [e.id, e.attested, e.senses.map((s) => s.gloss)]), [["A5", "0700", ["to go", "travel"]]]);
});

test("word notes hold the word's id, and follow its meaning", async () => {
  const v = await world({ "stan.md": "taken" }), word = (id: string) => lexicon(v, A).find((x) => x.entry.id === id)!;
  const a = wordNoteMutations(v, word("A2")), b = wordNoteMutations(v, word("A6"));
  assert.equal(a.path, "L/Words/stan (Aldic).md");
  await apply(v, a.ms); await apply(v, wordNoteMutations(v, word("A6")).ms);
  assert.ok(v.schemas.has("word") && v.isSecret(v.get(b.path)!));
  assert.equal(wordNotes(v).get("A2")!.path, a.path);
  await apply(v, wordNoteSync(v, [{ ...word("A2").entry, senses: [{ gloss: "rock" }] }]));
  assert.equal(v.get(a.path)!.data.gloss, "rock");
  assert.deepEqual(v.hints(v.get(a.path)!), []);
});

const BLOCK = "```wb-lexicon\nlang: Aldic\ncolumns: [form, pos, gloss, etymology]\n```\n";
test("blocks and dictionaries show the words; players never get the secret ones or the file", async () => {
  const v = await world({ "Book.md": `# Book\n\n${BLOCK}\nafter\n`, "Cant.md": "```wb-lexicon\nlang: Hush\n```\n", "GM/Hush.md": lang('secret: true\nlang-data: "[[Hush.lang.json]]"\n'), "GM/Hush.lang.json": data({ lexicon: [w("H1", "ssk", "knife")] }) });
  const b = lexiconBlock(v, undefined, "lang: Aldic\nfilter: field = food");
  assert.ok(typeof b !== "string" && forms(b.words).join() === "lafa" && b.columns.length === 4);
  for (const [code, say] of [["lang: Nope", /no language Nope/], ["", /which language/], ["lang: Aldic\ncolumns: [x]", /no column x/], ["lang: Aldic\nhm", /can't be read/], ["lang: Aldic\nat: never", /isn't a date/]] as const) assert.match(String(lexiconBlock(v, undefined, code)), say);
  assert.ok(typeof lexiconBlock(v, A, "") !== "string", "in the language's own note it needs no name");
  const files = playerFiles(v, { knows: "all" } as never).files, book = files.get("Book.md")!, all = [...files.values()].join("\n");
  assert.match(book, /\| hlaf \| n\. \| bread, loaf; food \| inherited Old Aldic hlaif \|/);
  assert.match(book, /after/);
  assert.ok(!/wb-lexicon|vork|true name|ssk|Hush/.test(all) && ![...files.keys()].some((f) => f.endsWith(".lang.json")));
  assert.equal(findWords(await playerVault(v, { knows: "all" } as never), "bread").length, 0);
  assert.equal(blockTable(v, { ...(b as Exclude<typeof b, string>), columns: ["form", "etymology"] }, () => true).split("\n")[2], "| lafa |  |", "an origin in an unknown language isn't told");
  const plain = dictionaryMutations(v, A, { secrets: false, hidden: () => false }), gm = dictionaryMutations(v, A, { secrets: true, hidden: () => false });
  await apply(v, plain.ms); await apply(v, gm.ms);
  assert.ok(!v.get(plain.path)!.text.includes("vork") && v.get(gm.path)!.text.includes("vork") && v.isSecret(v.get(gm.path)!));
  assert.match(v.get(plain.path)!.text, /## S\n\n\*\*stan\*\* \/stan\/ \*n\.\* stone/);
  assert.match(v.get(plain.path)!.text, /- to go: \*\*gá\*\*/);
  assert.equal(dictionaryMutations(v, A, { secrets: false, hidden: () => false }).path, plain.path, "written anew over its own");
  await apply(v, languageDataMutations(v, A, { lexicon: dropWord(v, A, "A2") }));
  await apply(v, dictionaryMutations(v, A, { secrets: false, hidden: () => false }).ms);
  assert.ok(!v.get(plain.path)!.text.includes("**stan**"));
});

test("place names put together from the language's words", async () => {
  const v = await world(), s = languageSounds(v, A), st: NameStyle = { id: "place", label: "Places", kind: "place", from: "words", starts: [], ends: [], examples: [] };
  assert.deepEqual(makeNames(s, st, { count: 3, seed: 1 }), [], "too few words");
  await apply(v, languageDataMutations(v, A, { lexicon: putWords(ownWords(v, A), ["ald n. old", "rud adj. red", "varg n. wolf", "mere n. lake"].map((l, i) => entryOf(v, A, parseWordLine(l) as Draft, `W${i}`))) }));
  const made = makeNames(languageSounds(v, A), st, { count: 8, seed: 1 });
  assert.equal(made.length, 8);
  assert.ok(made.every((m) => /^\p{Lu}/u.test(m.name) && /: .*, .*: (stone|river crossing|lake)$/.test(m.meaning!)), JSON.stringify(made));
  assert.ok(!JSON.stringify(languageSounds(v, A).words).includes("vork"));
});

test("a big lexicon stays quick", async () => {
  const s = { ...preset("flowing-island"), orthographies: preset("flowing-island").orthographies! }, made = suggestWords({ ...s, from: {} } as never, { count: 5000, seed: 1, taken: [] });
  assert.ok(made.length > 4900, String(made.length));
  const glosses = CONCEPT_LISTS.flatMap((l) => l.concepts.map((c) => c.gloss)), v = await world({ "L/Thessan.lang.json": data({ ...preset("flowing-island"), lexicon: made.map((m, i) => w(`T${i}`, m.form, `${glosses[i % glosses.length]} ${i}`, { pos: "n" })) }) });
  const time = (f: () => unknown) => { const t = performance.now(); f(); return performance.now() - t; };
  const read = time(() => lexicon(v, T)), all = lexicon(v, T);
  searchWords(v, all, "warm up");
  const find = Math.min(...["stone 2", "sera", "harb"].map((q) => time(() => searchWords(v, all, q)))), look = time(() => lexiconIssues(v, T));
  assert.ok(read < 400 && find < 60 && look < 4000, `read ${read | 0}, search ${find | 0}, checks ${look | 0} ms`);
  console.log(`5,000 words: read ${read | 0}, search ${find.toFixed(1)}, checks ${look | 0} ms`);
  assert.ok(saidOf(languageSounds(v, T), all[0].entry));
});
