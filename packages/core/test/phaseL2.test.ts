// Phase L2 (LANGUAGES.md §19): a language's sounds, spelling and names.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUILTIN_PRESETS, canMake, compileSounds, compileSpelling, CONSONANTS, DEFAULT_STYLES, describeSound, describeSounds, fitWeights, languageDataMutations, languageFile, languagePresets, languagesAt, languagesOf,
  languageSetup, languageSounds, mainSpelling, makeNames, makeWord, MemoryFileService, namesInUse, namingLanguages, nudge, parseLanguageData, playerVault, presetMutations, pronounce, readSpelling, sameSpelling,
  sampleWords, seeded, segment, soundInfo, spell, STARTER_SCHEMAS, stressed, styleFor, suggestRules, syllabify, takenNames, Vault, VOWEL_CHART, wordIssues, writeJson,
  type LanguageData, type Mutation, type NameStyle, type Orthography, type Phonology,
} from "../src/index.ts";

const phon = (inventory: string, syllables: string[], more: Partial<Phonology> = {}): Phonology => ({ inventory: inventory.split(" ").map((symbol) => ({ symbol })), classes: {}, syllables: syllables.map((pattern) => ({ pattern })), words: { 1: 1, 2: 2, 3: 1 }, never: [], onsets: [], codas: [], stress: "none", ...more });
const ortho = (...rules: string[]): Orthography => ({ id: "latin", rules });
const style = (o: Partial<NameStyle> = {}): NameStyle => ({ id: "place", label: "Places", kind: "place", starts: [], ends: [], examples: [], ...o });
const load = async (files: Record<string, string>) => { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; };
const apply = async (v: Vault, ms: Mutation[] | string) => { assert.ok(typeof ms !== "string", String(ms)); const r = await v.apply("test", ms); assert.ok(r.ok, JSON.stringify(r)); };
const issues = (p: Phonology) => compileSounds(p).issues.map((i) => i.message);
const preset = (id: string) => BUILTIN_PRESETS.find((p) => p.id === id)!.data;
const sidecar = (d: LanguageData) => writeJson({ format: 1, ...d }) + "\n";

test("splitting into sounds keeps marks, tie bars and the language's own long symbols together", () => {
  assert.deepEqual(segment("ˈhlaːf"), ["h", "l", "aː", "f"]);
  assert.deepEqual(segment("tʃa.kʰa t͡sã"), ["t", "ʃ", "a", "kʰ", "a", "t͡s", "ã"]);
  assert.deepEqual(segment("tʃaia", ["tʃ", "ai"]), ["tʃ", "ai", "a"]);
  assert.deepEqual(segment("ɡa:", ["g"]), ["g", "aː"], "lookalikes for g and ː");
  assert.deepEqual(segment("aː", ["a"]), ["aː"]);
});

test("sounds know their features, and read plainly", () => {
  assert.equal(new Set([...CONSONANTS, ...VOWEL_CHART].map((s) => s.symbol)).size, CONSONANTS.length + VOWEL_CHART.length, "no symbol twice");
  const f = (s: string) => soundInfo(s).features;
  assert.ok(f("z").has("voice") && f("z").has("sibilant") && !f("z").has("sonorant") && f("m").has("nasal") && f("m").has("labial"));
  assert.ok(f("iː").has("long") && f("iː").has("high") && f("ã").has("nasal") && f("ai").has("diphthong") && soundInfo("n̩").vowel);
  assert.equal(f("ç").has("palatal"), true, "a letter with its own cedilla");
  assert.equal(soundInfo("☃").base, undefined);
  assert.equal(describeSound("θ"), "like the th in thin");
  assert.match(describeSound("ɖ"), /voiced retroflex plosive/);
});

test("classes, templates and what never occurs say what is wrong with them", () => {
  assert.deepEqual(issues(phon("p t a i", ["CV"])), []);
  assert.deepEqual(issues(phon("p t a", ["CX", "(CV", "C", "#V", "(C:30)V"])).map((x) => x.split(": ")[1]), ["there is no class X", "a bracket isn't closed", "a syllable needs one vowel that is always there", "# has no place in a syllable"]);
  assert.match(issues(phon("p t", ["CV"])).join("|"), /There is no vowel.*nothing in the inventory fits V/);
  assert.match(issues(phon("p t s a", ["TV"], { classes: { T: "p t" } })).join(), /s is in no syllable/);
  assert.match(issues(phon("p a", ["CV"], { classes: { T: "p k" } })).join(), /Class T has k, which isn't in the inventory/);
  assert.match(issues(phon("p a", ["CV"], { classes: { A: "B", B: "A" } })).join(), /Class A: there is no class B/);
  assert.match(issues(phon("p a", ["CV"], { classes: { A: "[+shiny]" } })).join(), /"shiny" isn't a feature/);
  assert.match(issues(phon("p a", ["CV"], { never: ["[p"] })).join(), /a \[ has no \]/);
  const c = compileSounds(phon("p b t d s z a", ["DV"], { classes: { D: "[+voice -sonorant]", Z: "D s", N: "[^p b]" } }));
  const of = (k: string) => c.symbols.filter(c.classes.get(k)!).join(" ");
  assert.deepEqual([of("D"), of("Z"), of("N"), of("C")], ["b d z", "b d s z", "t d s z a", "p b t d s z"]);
});

test("every made word keeps to the language's rules, for each preset", () => {
  for (const { id, data } of BUILTIN_PRESETS) {
    const p = data.phonology!, o = data.orthographies![0], words = sampleWords(p, 500, 11);
    assert.deepEqual(issues(p), [], id);
    assert.deepEqual(compileSpelling(p, o).errors, [], id);
    assert.equal(words.length, 500, id);
    for (const w of words) {
      assert.deepEqual(wordIssues(p, w), [], `${id}: ${w.join("")}`);
      assert.deepEqual(syllabify(p, w).flat(), w);
      const s = spell(p, o, w), r = readSpelling(p, o, s);
      assert.ok(r, `${id}: ${s} can be read`);
      assert.equal(spell(p, o, r.word), s);
      if (r.sure) assert.deepEqual(r.word, w, `${id}: ${s}`);
    }
    for (const st of data.names!) assert.equal(makeNames(data as never, st, { count: 20, seed: 5 }).length, 20, `${id} ${st.id}`);
  }
});

test("banned sequences and cluster lists hold; impossible rules give nothing", () => {
  const p = phon("p t l a", ["(C)(C)V(C)"], { never: ["tl", "p#", "#l"], onsets: ["pl"], codas: [] });
  const words = sampleWords(p, 300);
  assert.equal(words.length, 300);
  for (const w of words) { const s = w.join(""); assert.ok(!/tl|p$|^l/.test(s), s); assert.ok(syllabify(p, w).every((x) => /^(pl|.)?a/.test(x.join(""))), s); }
  assert.equal(makeWord(phon("p a", ["CV"], { never: ["pa"] }), seeded(1)), null);
  assert.deepEqual(makeNames({ phonology: phon("p a", ["CV"], { never: ["pa"] }), orthographies: [] }, style(), { count: 5, seed: 1 }), []);
  assert.match(wordIssues(p, ["t", "l", "a", "p"]).join("|"), /it has tl.*it has p#.*no syllable begins with tl/);
});

test("weights are followed", () => {
  const p = phon("p t a", ["CV"], { words: { 1: 1 } }); p.inventory[0].weight = 9; p.inventory[1].weight = 1;
  const n = sampleWords(p, 1000).filter((w) => w[0] === "p").length;
  assert.ok(n > 850 && n < 950, String(n));
});

test("syllables, stress and pronunciation", () => {
  const p = phon("k a r d o t aː", ["(C)(R)V(C)"], { classes: { R: "r" }, stress: "penultimate" });
  assert.deepEqual(syllabify(p, segment("kardotra")).map((x) => x.join("")), ["kar", "do", "tra"]);
  assert.equal(pronounce(p, segment("kardotra")), "/karˈdo.tra/");
  const at = (stress: Phonology["stress"], w: string) => { const q = { ...p, stress }; return stressed(q, syllabify(q, segment(w))); };
  assert.deepEqual([at("first", "kadota"), at("last", "kadota"), at("weight", "kadota"), at("weight", "kadarta"), at("weight", "kadoːta".replace("oː", "aː")), at("none", "kada")], [0, 2, 0, 1, 1, -1]);
});

test("spelling: the first rule that fits wins, with what stands around it; reading goes back", () => {
  const p = phon("k x s h θ ð aː a i ʃ kw", ["CV"]);
  const o = ortho("// c before back vowels", "kw > qu", "k > c / _[a aː]", "k > k", "x > h / #_", "x > ch", "aː > á", "θ → th", "ð > th", "ʃ > sh");
  const w = (t: string) => spell(p, o, segment(t, ["kw"]));
  assert.deepEqual([w("kaːki"), w("xaxa"), w("kwi"), w("θiʃi"), w("ðaːs")], ["cáki", "hacha", "qui", "thishi", "thás"]);
  assert.deepEqual(readSpelling(p, o, "Cáki"), { word: ["k", "aː", "k", "i"], sure: true });
  assert.equal(readSpelling(p, o, "thi")!.sure, false, "θ or ð");
  assert.equal(readSpelling(p, o, "zebra"), undefined);
  assert.equal(readSpelling(p, o, "ci"), undefined, "c isn't written before i");
  assert.deepEqual(sameSpelling(p, o).map((x) => [x.out, x.symbols.join(" ")]), [["h", "x h"], ["th", "θ ð"]]);
  assert.deepEqual(compileSpelling(p, ortho("k", "k > c / a", "q > q", "Z > z", "s > 0")).errors.map((e) => e.line), [0, 1, 2, 3]);
  assert.equal(spell(p, ortho("s > 0"), ["s", "a"]), "a", "0 writes nothing");
  assert.deepEqual(suggestRules(phon("a aː ʃ t", [])), ["aː > á", "ʃ > sh"]);
  assert.equal(mainSpelling(p, []).id, "plain");
  assert.equal(mainSpelling(p, [ortho("a > e"), { id: "b", default: true, rules: [] }]).id, "b");
});

test("names: parts with meanings, words of their own, patterns, filters, and the same seed twice", () => {
  const p = phon("k t r n a o", ["CV(n:30)"], { words: { 2: 1 } }), s = { phonology: p, orthographies: [], names: [
    style({ ends: ["ford = river crossing"], parts: 100 }), style({ id: "port", label: "Ports", starts: ["Porto = harbour"], parts: 100 }),
    style({ id: "given", label: "Given", kind: "person", length: "1" }), style({ id: "full", label: "Full", pattern: "{given} van {place}" }), style({ id: "loop", label: "Loop", pattern: "{loop2}" }), style({ id: "loop2", label: "Loop2", pattern: "{loop}" }), style({ id: "bad", label: "Bad", pattern: "{nobody}" }),
  ] };
  const make = (id: string, o = {}) => makeNames(s, s.names.find((x) => x.id === id)!, { count: 12, seed: 4, ...o });
  assert.ok(make("place").every((n) => /^[KTRN][aon]+ford$/.test(n.name) && n.meaning === "ford: river crossing" && !n.ipa));
  assert.ok(make("port").every((n) => /^Porto [KTRN]/.test(n.name)));
  assert.ok(make("full", { count: 5 }).every((n) => /^[KTRN][ao]n? van [KTRN][a-z]+ford$/.test(n.name)));
  assert.deepEqual([make("loop"), make("bad")], [[], []]);
  assert.deepEqual(make("place"), make("place"));
  assert.notDeepEqual(make("place"), make("place", { seed: 5 }));
  assert.ok(make("given", { length: "3", starts: "ka", ends: "o", contains: "t", count: 3 }).every((n) => /^ka.*t.*o$/i.test(n.name) && syllabify(p, segment(n.name.toLowerCase())).length === 3));
  assert.ok(make("given")[0].ipa?.startsWith("/"));
  assert.ok(makeNames(s, style({ starts: ["ta' = place where"], parts: 100 }), { count: 5, seed: 1 }).every((n) => /^Ta'[KTRN]/.test(n.name)));
  const one = make("place")[0].name.toLowerCase();
  assert.ok(!make("place", { taken: new Set([one]) }).some((n) => n.name.toLowerCase() === one));
  assert.ok(!make("place", { taken: new Set([one + "s"]) }).some((n) => n.name.toLowerCase() === one), "nor a letter away from one in use");
});

test("names learnt from examples need no sounds, and are new", () => {
  const ex = ["Havdal", "Gulstad", "Fjellfot", "Odverg", "Nordstad", "Havstad", "Fjelldal", "Gulverg"], st = style({ examples: ex }), s = { orthographies: [], names: [st] };
  assert.ok(canMake(s, st) && !canMake(s, style({ examples: ["Two", "Names"] })));
  const got = makeNames(s, st, { count: 15, seed: 2 }).map((n) => n.name);
  assert.equal(got.length, 15);
  const letters = new Set(ex.join("").toLowerCase());
  for (const n of got) assert.ok(!ex.includes(n) && [...n.toLowerCase()].every((c) => letters.has(c)), n);
});

test("weights fitted to words, and nudges", () => {
  const p = phon("p t k s a i u", ["CV"]), o = ortho();
  const f = fitWeights(p, o, ["kaka", "kasa", "kita", "Xyz"]);
  assert.deepEqual([f.read, f.unread], [3, ["Xyz"]]);
  const w = Object.fromEntries(f.phonology.inventory.map((x) => [x.symbol, x.weight ?? 5]));
  assert.ok(w.k === 10 && w.a === 10 && w.p === 0.5 && w.s < w.k);
  assert.deepEqual(f.phonology.words, { 2: 3 });
  assert.equal(fitWeights(p, o, ["xyz"]).phonology, p, "nothing read, nothing changed");
  const base = preset("clipped-northern").phonology!, mean = (q: Phonology) => { const ws = sampleWords(q, 800); return ws.reduce((a, x) => a + x.length, 0) / ws.length; };
  assert.ok(mean(nudge(base, "longer")!) > mean(base) && mean(nudge(base, "shorter")!) < mean(base));
  const open = (q: Phonology) => sampleWords(q, 800).filter((x) => soundInfo(x.at(-1)!).vowel).length;
  assert.ok(open(nudge(base, "open")!) > open(base) && open(nudge(base, "closed")!) < open(base));
  assert.equal(nudge(phon("p a", ["CV"]), "clusters"), null);
  for (const by of ["longer", "shorter", "clusters", "simpler", "closed", "open"] as const) { let q: Phonology | null = base, n = 0; while (q && n < 40) { assert.deepEqual(issues(q), [], by); q = nudge(q, by); n++; } assert.ok(n < 40, `${by} comes to an end`); }
  assert.match(describeSounds(base, sampleWords(base)).join(" "), /24 sounds: 17 consonants and 7 vowels.*first syllable is stressed/);
});

test("the file: only what changed changes, unknown parts stay, and one undo takes it back", async () => {
  const v = await load({ "Languages/Alp.md": "---\ntype: language\n---\n# Alp\n" });
  const p = phon("p a", ["CV"]);
  await apply(v, languageDataMutations(v, "Languages/Alp.md", { phonology: p }));
  assert.equal(v.get("Languages/Alp.md")!.data["lang-data"], "[[Alp.lang.json]]");
  const f = languageFile(v, "Languages/Alp.md");
  assert.equal(f.path, "Languages/Alp.lang.json");
  assert.deepEqual(f.data.phonology, p);
  assert.match(v.fileText(f.path!)!, /^ {6}\{ "symbol": "p" \},$/m, "a sound to a line");
  await v.undo();
  assert.deepEqual([v.fileText(f.path!), v.get("Languages/Alp.md")!.data["lang-data"]], [null, undefined]);

  const text = '{ "format": 1, "lexicon": [{ "id": "1", "form": "pa" }], "phonology": { "tones": ["˥"], "inventory": ["p", { "symbol": "a", "mine": 3 }], "syllables": ["CV"] }, "names": [{ "id": "x", "odd": true }] }';
  const w = await load({ "Alp.md": '---\ntype: language\nlang-data: "[[Alp.lang.json]]"\n---\n', "Alp.lang.json": text });
  const d = languageFile(w, "Alp.md").data;
  await apply(w, languageDataMutations(w, "Alp.md", { phonology: { ...d.phonology!, stress: "last" }, names: d.names }));
  const raw = JSON.parse(w.fileText("Alp.lang.json")!);
  assert.deepEqual([raw.lexicon, raw.phonology.tones, raw.phonology.inventory[1].mine, raw.phonology.stress, raw.names[0].odd], [[{ id: "1", form: "pa" }], ["˥"], 3, "last", true]);
  assert.deepEqual(Object.keys(raw).slice(0, 4), ["format", "language", "lexicon", "phonology"]);
});

test("a file that is broken, newer or missing is said so and never written over", async () => {
  const v = await load({ "A.md": '---\ntype: language\nlang-data: "[[A.lang.json]]"\n---\n', "A.lang.json": "{ oops", "B.md": '---\ntype: language\nlang-data: "[[B.lang.json]]"\n---\n', "B.lang.json": '{ "format": 9 }', "C.md": '---\ntype: language\nlang-data: "[[C.lang.json]]"\n---\n' });
  for (const n of ["A.md", "B.md", "C.md"]) {
    assert.equal(typeof languageDataMutations(v, n, { names: [] }), "string", n);
    assert.ok(v.hints(v.get(n)!).some((h) => h.key === "lang-data"), n);
  }
  assert.deepEqual(parseLanguageData('{ "phonology": { "inventory": ["p", "p", 4], "stress": "odd" } }').errors.length, 3);
});

const world = async (more: Record<string, string> = {}) => load({
  ...Object.fromEntries(["place", "city", "character", "map", "language"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "Languages/Alp.md": '---\ntype: language\nlang-data: "[[Alp.lang.json]]"\nspoken-in: "[70%] everywhere"\n---\n', "Languages/Alp.lang.json": sidecar(preset("clipped-northern")),
  "Languages/Bet.md": '---\ntype: language\ndialect-of: "[[Alp]]"\n---\n', "Languages/Mute.md": "---\ntype: language\n---\n",
  "Languages/Isle.md": '---\ntype: language\nlang-data: "[[Isle.lang.json]]"\n---\n', "Languages/Isle.lang.json": sidecar(preset("flowing-island")),
  "Haven.md": '---\ntype: city\ncoords: [50, 50]\nlanguages: ["[[Mute]] 50%", "[[Isle]] 30%", "[[Bet]] 10%", "[[Alp]] trade"]\n---\n', "Kell.md": '---\ntype: city\ncoords: [10, 10]\nlanguages: "[[Isle]]"\n---\n',
  "Map.md": '---\ntype: map\nspace: world\nbounds: [[0, 0], [100, 100]]\n---\n', "Lady Tuva.md": '---\ntype: character\nhome: "[[Kell]]"\n---\n', "Tam.md": "---\ntype: character\n---\n", ...more,
});
const names = (xs: { lang: string }[]) => xs.map((x) => x.lang.split("/").pop()!.replace(".md", ""));

test("a dialect sounds like its language until it has sounds of its own", async () => {
  const v = await world(), s = languageSounds(v, "Languages/Bet.md");
  assert.deepEqual(s.from, { phonology: "Languages/Alp.md", orthographies: "Languages/Alp.md", names: "Languages/Alp.md" });
  await apply(v, languageDataMutations(v, "Languages/Bet.md", { phonology: phon("p a", ["CV"]) }));
  assert.deepEqual(languageSounds(v, "Languages/Bet.md").from, { phonology: "Languages/Bet.md", orthographies: "Languages/Alp.md", names: "Languages/Alp.md" });
  assert.deepEqual(names(namingLanguages(v)), ["Alp", "Bet", "Isle"]);
  const loop = await load({ "A.md": '---\ntype: language\ndescends-from: "[[B]]"\n---\n', "B.md": '---\ntype: language\ndescends-from: "[[A]]"\n---\n' });
  assert.equal(languageSounds(loop, "A.md").phonology, undefined);
});

test("a new name is in the language of its place", async () => {
  const v = await world();
  assert.deepEqual(names(languagesAt(v, { space: "world", at: [80, 80], t: null })), ["Alp"], "open country");
  assert.deepEqual(names(languagesAt(v, { space: "world", at: [50, 50], t: null, note: "Haven.md" })), ["Isle", "Bet", "Alp"], "the commonest with sounds first, other uses last");
  assert.deepEqual([names(languagesOf(v, v.get("Lady Tuva.md")!, null)), names(languagesOf(v, v.get("Tam.md")!, null))], [["Isle"], []]);
  const s = languageSounds(v, "Languages/Isle.md");
  assert.deepEqual([styleFor(v, s, "character")!.id, styleFor(v, s, "city")!.id, styleFor(v, s, "event")!.id], ["person", "place", "person"]);
  assert.ok(takenNames(v).has("haven"));
  assert.deepEqual([namesInUse(v, "Languages/Isle.md", "person", null), namesInUse(v, "Languages/Isle.md", "place", null), namesInUse(v, "Languages/Mute.md", "place", null)], [["Tuva"], ["Kell"], ["Haven"]]);
});

test("a nation that isn't on a map still speaks for its towns and people", async () => {
  const v = await world({ "Realm.md": '---\ntype: place\nlanguages: ["[[Alp]]", "[[Isle]] 80%"]\n---\n', "Dorn.md": '---\ntype: city\nregion: "[[Realm]]"\n---\n', "Sir Ulf.md": '---\ntype: character\nhome: "[[Dorn]]"\n---\n', "Loop.md": '---\ntype: city\nregion: "[[Loop]]"\n---\n' });
  assert.deepEqual([names(languagesOf(v, v.get("Dorn.md")!, null)), names(languagesOf(v, v.get("Sir Ulf.md")!, null)), names(languagesOf(v, v.get("Loop.md")!, null))], [["Isle", "Alp"], ["Isle", "Alp"], []]);
  assert.deepEqual([namesInUse(v, "Languages/Isle.md", "person", null), namesInUse(v, "Languages/Isle.md", "place", null)], [["Tuva", "Ulf"], ["Dorn", "Kell"]]);
});

test("presets of the world's own come first; players get no language files", async () => {
  const v = await world({ "GM/Hush.md": '---\ntype: language\nsecret: true\nlang-data: "[[Hush.lang.json]]"\n---\n', "GM/Hush.lang.json": sidecar(preset("old-court")) });
  await apply(v, presetMutations(v, "My Sound!", preset("old-court"), "ours"));
  const [first] = languagePresets(v);
  assert.deepEqual([first.name, first.description, first.path, first.data.phonology!.inventory.length], ["My Sound!", "ours", "_worldbuilder/language-presets/my-sound.json", 22]);
  const p = await playerVault(v, { session: null } as never);
  assert.ok(p.get("Languages/Alp.md"));
  assert.ok(![...p.files.keys()].some((k) => /\.lang\.json$|language-presets/.test(k)), [...p.files.keys()].join());
  assert.equal(p.get("Languages/Alp.md")!.data["lang-data"], undefined);
  assert.deepEqual(p.hints(p.get("Languages/Alp.md")!), []);
});

test("worlds from L1 are offered the new field, and names come fast", async () => {
  const v = await load({ "_worldbuilder/types/language.yaml": "name: Language\nfields:\n  family: { type: text }\n" });
  const m = languageSetup(v).find((x) => "path" in x && x.path.endsWith("/language.yaml")) as { text: string };
  assert.match(m.text, /lang-data: \{ type: text \}/);
  assert.match(m.text, /family: \{ type: text \}/);
  const d = preset("deep-forest"), taken = new Set(Array.from({ length: 5000 }, (_, i) => `name${i}`)), t0 = performance.now();
  makeNames({ phonology: d.phonology, orthographies: d.orthographies! }, DEFAULT_STYLES[0], { count: 50, seed: 1, taken });
  assert.ok(performance.now() - t0 < 250);
});
