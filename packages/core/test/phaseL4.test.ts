// Phase L4 (LANGUAGES.md §19): how words change from one language to the next.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adoptable, applyRule, BUILTIN_PRESETS, changeSounds, compileChanges, descendantsOf, dropWord, entryAt, etymologyOf, etymologyText, evolutionReport, findWord, findWords, formAt, goneWords, inheritedWord, languageDataMutations, languageFile, languageSounds,
  lexicon, lexiconBlock, lexiconIssues, MemoryFileService, nearestSound, ownWords, playerFiles, previewChanges, ruleOrder, saidOf, segment, startEvolving, STARTER_SCHEMAS, storeWords, Vault, wordHistory, wordIn, wordNote, writeJson,
  type Entry, type Evolution, type LanguageData, type Mutation, type Phonology, type Seg,
} from "../src/index.ts";

const load = async (files: Record<string, string>) => { const v = new Vault(new MemoryFileService(files)); await v.load(); return v; };
const apply = async (v: Vault, ms: Mutation[] | string) => { assert.ok(typeof ms !== "string", String(ms)); const r = await v.apply("test", ms); assert.ok(r.ok, JSON.stringify(r)); };
const sounds = (inv: string, more: Partial<Phonology> = {}): Phonology => ({ inventory: inv.split(" ").map((symbol) => ({ symbol })), classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none", ...more });
const w = (id: string, form: string, gloss: string, more: Partial<Entry> = {}): Entry => ({ id, form, pos: "n", senses: [{ gloss }], ...more });
const note = (name: string, props = "", type = "language") => `---\ntype: ${type}\n${props}lang-data: "[[${name}.lang.json]]"\n---\n`;
const data = (d: LanguageData) => writeJson({ format: 1, ...d }) + "\n";
const TYPES = Object.fromEntries(["language", "session"].filter((t) => STARTER_SCHEMAS[t]).map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]]));
const at = (v: Vault, y: string) => { const r = v.calendars.parse(y); if ("error" in r) throw Error(r.error); return r.from; };

const P = sounds("p t k b d g m n f s h r l w j a e i o u aː eː ai tʃ θ ʃ", { classes: { S: "p t k", Z: "b d g" } });
/** One word through some rules. */
const go = (text: string, rules: string | string[], p: Phonology = P, open: [boolean, boolean] = [false, false]) => {
  const cs = changeSounds(p, p), c = compileChanges([rules].flat(), cs);
  assert.deepEqual(c.errors, [], JSON.stringify(rules));
  let word: Seg[] = segment(text, cs.known).map((s, i, all) => (s === "'" ? { s } : { s, ...(text.includes("ˈ") && i === segment(text.slice(0, text.indexOf("ˈ")), cs.known).length + all.slice(segment(text.slice(0, text.indexOf("ˈ")), cs.known).length).findIndex((x) => /[aeiou]/.test(x)) && { stress: true }) }));
  for (const r of c.rules) word = applyRule(r, word, cs, open);
  return word.map((x) => x.s).join("");
};

test("sound changes as people write them", () => {
  const is: [string, string | string[], string][] = [
    ["kika", "k > tʃ / _[i e]", "tʃika"], ["kika", "k > tʃ / _{i,e}", "tʃika"], ["kika", "k -> tʃ / _i, _a", "tʃitʃa"], ["kika", "k/tʃ/_i", "tʃika"], ["tasa", "t//#_", "asa"], ["lape", "e > ∅ / VC_#", "lap"], ["lape", "e > 0 / _#", "lap"],
    ["apa", "p > f / V_V", "afa"], ["pap", "p > f / V_V", "pap"], ["apaka", "{p t k} > {b d g} / V_V", "abaga"], ["apaka", "S > Z / V_V", "abaga"], ["apaka", "[+stop -voice] > [+voice] / V_V", "abaga"], ["apa", "[+stop -voice] > [+fricative] / V_V", "afa"],
    ["staina", "ai > aː", "staːna"], ["asta", "∅ > e / s_t", "aseta"], ["sta", "∅ > e / #_s", "esta"], ["arta", "V[r l] > [r l]V", ""], ["arta", "VC > CV / _t", "rata"], ["hora", "[a e o] > [e i u]", "hure"], ["aei", "a > e; e > i; i > ai", "eiai"],
    ["lak", "k > h / _# ! #la_", "lak"], ["lak", "a > e / _k // l_", "lak"], ["lak", "a > e / _k // raising", "lek"], ["patta", "t > ∅ / _t", "pata"], ["patak", "a > ∅ / C_C(C)#", "patk"], ["astra", "a > o / _C+r", "ostra"], ["ala", "V > Vː / _$", "aːlaː"],
    ["pana", "V > [+nasal] / _n", "pãna"], ["kan", "V > Vː / _n", "kaːn"], ["kaːn", "Vː > e", "ken"], ["kasa", "[^s] > r / s_", "kasr"], ["mapa", "p, m > b, n", "naba"], ["tka", "[C] > ∅ / #_C", "ka"], ["atʃa", "tʃ > ʃ", "aʃa"], ["atsa", "ts > tʃ", "atʃa"],
  ];
  for (const [word, rule, want] of is) if (want) assert.equal(go(word, rule), want, `${word}: ${rule}`);
  assert.equal(go("paˈtaka", "V > ∅ / C_C ! [+stress]_"), "ptka", "every place is judged by the word as it was");
  assert.equal(go("paˈtaka", "[-stress +vowel] > ∅ / C_"), "ptak");
  assert.equal(go("paˈtaka", ["a > e", "[+stress] > o"]), "petoke", "stress stays where it was");
  assert.equal(go("paˈtaka", ["[+stress] > ∅ / _k", "[+stress] > i"]), "patki", "and goes to the nearest vowel when its own is lost");
  assert.deepEqual([go("hana", "a > ∅ / _#", P, [false, true]), go("hana", "h > ∅ / #_", P, [true, false])], ["hana", "hana"], "an affix has an open side");
});

test("the design's own example can be pasted in", () => {
  const cs = changeSounds(P, P), c = compileChanges(`# Aldic changes (from Middle Aldic)
[ 0700–0750 ] ai > aː                         # monophthongization
[ 0720 ]      k > tʃ / _[i e]                  # palatalization before front vowels
[ 0750–0800 ] [+stop -voice] > [+fricative] / V_V    # lenition between vowels
[ 0800 ]      e > ∅ / VC_#                     # final schwa loss
[ 0850 ]      {p t k} > {b d g} / V_V
[ 0900 ]      h > s / #_
              h > ∅ / _#        ! except: "hlaf", "hlafwerd"
[ ] a > e; e > i; i > ai`.split("\n"), cs, (t) => (/^\d+$/.test(t) ? Number(t) : undefined));
  assert.deepEqual([c.errors, c.rules.map((r) => r.at), c.rules[0].note, c.rules[3].note, c.rules[6].except], [[], [750, 720, 800, 800, 850, 900, undefined, undefined], "monophthongization", "final schwa loss", ["hlaf", "hlafwerd"]]);
});

test("what a rule can't say is told, and the others still work", () => {
  const cs = changeSounds(P, P), c = compileChanges(["# Old Aldic", "", "// a remark", "p > f", "k tʃ", "X > a", "{p t} > b, d, g", "{p t k} > {b d}", "a > (b)", "(a) > b", "p > f / V V", "[+loud] > a", "[a > b", "∅ > e", "[0720] p > [b d]"], cs, (t) => (/^\d+$/.test(t) ? Number(t) : undefined));
  assert.deepEqual(c.rules.map((r) => r.text), ["p > f"]);
  assert.equal(c.errors.length, 11);
  assert.ok(c.errors.every((e) => e.message.length > 10 && !/undefined/.test(e.message)), JSON.stringify(c.errors));
  assert.match(c.errors.find((e) => e.line === 7)!.message, /3 sounds can't become 2/);
  const d = compileChanges(["[0700–0750] p > f ! except: \"hlaf\", tag:formal // why not", "[c. 0720] a > e", "[0750 - 0700] a > e", "[0700 to 0710] a > e"], cs, (t) => (/\d/.test(t) ? Number(t.replace(/\D/g, "")) : undefined));
  assert.deepEqual([d.rules[0].from, d.rules[0].at, d.rules[0].except, d.rules[0].note, d.rules[1].at, d.rules.length, d.errors.length], [700, 750, ["hlaf", "tag:formal"], "why not", 720, 3, 1]);
  assert.deepEqual([nearestSound("ʎ", ["l", "k", "a"]), nearestSound("eː", ["a", "e", "s"]), nearestSound("v", ["f", "m", "o"])], ["l", "e", "f"]);
});

// ---------------------------------------------------------------- a family

const PE = "L/Proto.md", OA = "L/Old.md", AL = "L/Aldic.md", MA = "L/Marcher.md", TH = "L/Thessan.md", IS = "L/Isle.md";
const OLD = sounds("p t k b d g m n f s h r l w j a e i o u ai aː θ"), NEW = sounds("p t k b d g m n f v s h r l w j a e i o u aː tʃ θ"), THE = sounds("p t k m n f v s r l a e i o u aː");
const family = (more: Record<string, string> = {}, ev: Partial<Record<string, Evolution>> = {}) => load({
  ...TYPES, "_worldbuilder/config.yaml": 'present: "1040"\n',
  [PE]: note("Proto", 'fc-date: "0100"\nfc-end: "0400"\n'), "L/Proto.lang.json": data({ phonology: OLD, lexicon: [w("1", "*hlaibaz", "bread"), w("2", "*stainaz", "stone", { senses: [{ gloss: "stone", fields: ["land"] }] }), w("3", "*maru", "sea"), w("4", "*furduz", "ford"), w("5", "*kirika", "circle", { secret: true })] }),
  [OA]: note("Old", 'fc-date: "0400"\ndescends-from: "[[Proto]]"\n'), "L/Old.lang.json": data({ phonology: OLD, evolution: { changes: ["[0450] z > ∅ / _#", "[0500] a > ∅ / _#", "[0600] b > f / V_#", "[0650] u > ∅ / _#"] } }),
  [AL]: note("Aldic", 'fc-date: "0700"\ndescends-from: "[[Old]]"\n'), "L/Aldic.lang.json": data({ phonology: NEW, evolution: ev.aldic ?? { changes: ["[0750] ai > a", "[0800] k > tʃ / _i", "[0900] u > o", "[0950] nf > mf"], tests: ["stain > stan", "/hlaif/ > /hlaf/", "furd > furd", "nonsense"] }, lexicon: [
    w("10", "", "town at a stone ford", { pos: "name", computed: true, attested: "0720", etymon: { kind: "compound", from: [{ id: "2" }, { id: "4" }] } }), w("11", "gar", "spear", { attested: "0850" }),
    w("12", "", "bay", { computed: true, attested: "0880", etymon: { kind: "loan", from: [{ id: "3", lang: "[[Thessan]]" }] } })] }),
  [MA]: note("Marcher", 'fc-date: "0850"\ndialect-of: "[[Aldic]]"\n'), "L/Marcher.lang.json": data({ evolution: { changes: ["[0870] a > o / _n"] }, lexicon: [{ id: "1", over: true, form: "lof", senses: [] }] }),
  [TH]: note("Thessan", 'fc-date: "0550"\ndescends-from: "[[Proto]]"\n'), "L/Thessan.lang.json": data({ phonology: THE, evolution: { changes: ["z > ∅ / _#", "a > aː / _r"] } }),
  [IS]: note("Isle", 'fc-date: "0880"\ndescends-from: "[[Aldic]]"\n'), "L/Isle.lang.json": data({ evolution: { changes: [] } }),
  ...more,
});
const forms = (v: Vault, l: string) => Object.fromEntries(lexicon(v, l).map((x) => [x.entry.id, x.entry.form]));

test("roots flow into every daughter, and a root put right is right everywhere", async () => {
  const v = await family();
  assert.deepEqual(forms(v, OA), { 1: "hlaif", 2: "stain", 3: "mar", 4: "furd", 5: "kirik" });
  assert.deepEqual(forms(v, AL), { 1: "hlaf", 2: "stan", 3: "mar", 4: "ford", 5: "chirik", 10: "Stamford", 11: "gar", 12: "máro" });
  assert.deepEqual([forms(v, MA)[1], forms(v, MA)[2], forms(v, MA)[11]], ["lof", "ston", "gar"], "a dialect: its own change, on top of its language's");
  assert.deepEqual(forms(v, TH), { 1: "hlaiba", 2: "staina", 3: "máru", 4: "furdu", 5: "kirika" });
  assert.deepEqual([forms(v, IS)[2], forms(v, IS)[4]], ["stan", "furd"], "it left in 880, before u became o");
  const before = v.fileText("L/Aldic.lang.json");
  await apply(v, languageDataMutations(v, PE, { lexicon: ownWords(v, PE).map((e) => (e.id === "2" ? { ...e, form: "*steinaz" } : e)) }));
  assert.deepEqual([OA, AL, MA, IS].map((l) => forms(v, l)[2]), ["stein", "stein", "stein", "stein"]);
  assert.equal(forms(v, AL)[10], "Steimford");
  assert.equal(v.fileText("L/Aldic.lang.json"), before, "nothing worked out is written down");
});

test("a word at any date", async () => {
  const v = await family(), f = (id: string, y: string, l = AL) => { const x = formAt(v, l, id, at(v, y))!; return `${v.get(x.lang)!.title} ${x.form}`; };
  assert.deepEqual(["0200", "0420", "0460", "0550", "0610", "0720", "0760", "1000"].map((y) => f("1", y)), ["Proto *hlaibaz", "Old hlaibaz", "Old hlaiba", "Old hlaib", "Old hlaif", "Aldic hlaif", "Aldic hlaf", "Aldic hlaf"]);
  assert.deepEqual([f("10", "0730"), f("10", "0800"), f("10", "0920"), f("10", "1000")], ["Aldic Stainfurd", "Aldic Stanfurd", "Aldic Stanford", "Aldic Stamford"]);
  assert.deepEqual([f("1", "0860", MA), formAt(v, AL, "4", null)!.form], ["Marcher lof", "ford"]);
  const h = wordHistory(v, AL, "1");
  assert.deepEqual(h.map((x) => `${v.get(x.lang)!.title}:${x.kind}:${x.form}`), ["Proto:start:*hlaibaz", "Old:stage:hlaibaz", "Old:change:hlaiba", "Old:change:hlaib", "Old:change:hlaif", "Aldic:stage:hlaif", "Aldic:change:hlaf"]);
  assert.equal(h.at(-1)!.rule, "[0750] ai > a");
  assert.deepEqual(wordHistory(v, AL, "10").map((x) => x.form), ["Stainfurd", "Stanfurd", "Stanford", "Stamford"]);
  assert.equal(wordHistory(v, MA, "1").at(-1)!.kind, "typed");
  // no dates: spread over the time the language lasted
  const t = evolutionReport(v, TH).rules;
  assert.ok(t.every((r) => r.guessed && r.at! > at(v, "0550") && r.at! < at(v, "1040")) && t[0].at! < t[1].at!);
});

test("a borrowed word is fitted in, and changes from then on", async () => {
  const v = await family(), x = wordIn(v, AL, "12")!;
  assert.deepEqual([forms(v, TH)[3], x.entry.form, x.computed, formAt(v, AL, "12", at(v, "0890"))!.form], ["máru", "máro", true, "máru"]);
  await apply(v, languageDataMutations(v, AL, { evolution: { ...languageFile(v, AL).data.evolution!, loans: ["aː > e", "u > ∅ / _#"] } }));
  assert.equal(forms(v, AL)[12], "mer");
  // a sound the language lacks becomes the nearest
  await apply(v, languageDataMutations(v, TH, { lexicon: storeWords(v, TH, [w("30", "", "fish", { computed: true, attested: "0900", etymon: { kind: "loan", from: [{ id: "5", lang: "[[Aldic]]" }] } })]) }));
  assert.match(forms(v, TH)[30], /^[stk]irik$/);
  // two that borrow from each other don't go round for ever
  await apply(v, languageDataMutations(v, AL, { lexicon: storeWords(v, AL, [w("31", "", "x", { computed: true, etymon: { kind: "loan", from: [{ id: "32", lang: "[[Thessan]]" }] } })]) }));
  await apply(v, languageDataMutations(v, TH, { lexicon: storeWords(v, TH, [w("32", "", "x", { computed: true, etymon: { kind: "loan", from: [{ id: "31", lang: "[[Aldic]]" }] } })]) }));
  assert.ok(lexicon(v, AL).length >= 8 && !wordIn(v, AL, "31"));
  assert.deepEqual(evolutionReport(v, AL).lost.map((e) => e.id), ["31"]);
});

test("only what is different is kept, and a kept form stands whatever the rules do", async () => {
  const v = await family(), save = async (l: string, ...e: Entry[]) => apply(v, languageDataMutations(v, l, { lexicon: storeWords(v, l, e) })), mine = (l: string, id: string) => ownWords(v, l).find((e) => e.id === id), get = (id: string) => wordIn(v, AL, id)!;
  await save(AL, { ...get("2").entry, senses: [{ gloss: "stone" }, { gloss: "gem" }] });
  assert.deepEqual(mine(AL, "2"), { id: "2", over: true, form: "", senses: [{ gloss: "stone" }, { gloss: "gem" }] });
  assert.deepEqual([get("2").entry.form, get("2").own, get("2").computed, get("2").entry.senses.length], ["stan", true, true, 2]);
  await save(AL, { ...get("2").entry, senses: inheritedWord(v, AL, "2")!.entry.senses });
  assert.equal(mine(AL, "2"), undefined, "back to what it was: nothing to keep");
  await save(AL, { ...get("2").entry, pos: undefined });
  assert.deepEqual([get("2").entry.pos, mine(AL, "2")!.without], [undefined, ["pos"]]);
  await save(AL, { ...get("4").entry, locked: true });
  assert.deepEqual([mine(AL, "4")!.form, get("4").entry.locked], ["ford", true]);
  await apply(v, languageDataMutations(v, AL, { evolution: { changes: ["ai > e", "u > i"] } }));
  assert.deepEqual([forms(v, AL)[4], forms(v, AL)[1], inheritedWord(v, AL, "4")!.entry.form], ["ford", "hlef", "fird"]);
  assert.equal(forms(v, IS)[4], "ford", "and its daughters go on from there");
  // typing another form for a word that follows its origin ends that
  await save(AL, { ...get("10").entry, form: "Stamford" });
  assert.deepEqual([mine(AL, "10")!.form, mine(AL, "10")!.computed, get("10").computed], ["Stamford", undefined, undefined]);
  await save(AL, { ...get("10").entry, computed: true });
  assert.ok(get("10").computed);
  await apply(v, languageDataMutations(v, AL, { lexicon: dropWord(v, AL, "3") }));
  assert.ok(!forms(v, AL)[3] && forms(v, OA)[3] && goneWords(v, AL)[0].entry.form === "mar" && !forms(v, IS)[3]);
  const text = v.fileText("L/Aldic.lang.json")!;
  assert.ok(/\{ "id": "3", "form": "", .*"gone": true \}|"gone": true/.test(text));
});

test("origins, descendants and searching go through the languages", async () => {
  const v = await family(), a = wordIn(v, AL, "1")!, chain = (n: ReturnType<typeof etymologyOf>): string[] => [`${v.get(n.lang!)!.title} ${n.form}`, ...n.from.flatMap(chain)];
  assert.deepEqual(chain(etymologyOf(v, a)), ["Aldic hlaf", "Old hlaif", "Proto *hlaibaz"]);
  assert.deepEqual(chain(etymologyOf(v, wordIn(v, AL, "10")!)).slice(0, 3), ["Aldic Stamford", "Aldic stan", "Old stain"]);
  assert.equal(etymologyText(v, a.entry.etymon, AL), "inherited Old hlaif");
  assert.equal(etymologyText(v, wordIn(v, AL, "10")!.entry.etymon, AL), "stan + ford");
  assert.equal(findWord(v, "1")!.lang, PE);
  const down = (l: string, id: string) => descendantsOf(v, wordIn(v, l, id)!).map((d) => `${v.get(d.word.lang)!.title} ${d.word.entry.form}`);
  assert.deepEqual([down(PE, "1"), down(OA, "1"), down(AL, "1"), down(TH, "3")], [["Old hlaif", "Thessan hlaiba"], ["Aldic hlaf"], ["Isle hlaf", "Marcher lof"], ["Aldic máro"]]);
  assert.deepEqual(findWords(v, "stone").map((x) => v.get(x.lang)!.title).sort(), ["Aldic", "Aldic", "Isle", "Isle", "Marcher", "Marcher", "Old", "Proto", "Thessan"].sort());
  assert.deepEqual(lexiconIssues(v, AL).filter((i) => i.kind === "etymology"), []);
  assert.equal(saidOf(languageSounds(v, AL), wordIn(v, AL, "5")!.entry)!.word[0], "tʃ");
});

test("looking into the rules: what each does, what would change, and what makes way for what", async () => {
  const v = await family(), r = evolutionReport(v, AL);
  assert.deepEqual(r.rules.map((x) => x.words.length), [3, 1, 3, 1]);
  assert.deepEqual(r.rules[0].words.find((x) => x.id === "1"), { id: "1", before: "hlaif", after: "hlaf", gloss: "bread" });
  assert.deepEqual(r.tests.map((t) => [t.ok, t.got]), [[true, "stan"], [true, "/hlaf/"], [false, "ford"], [false, ""]]);
  assert.deepEqual(evolutionReport(v, MA).typed.map((t) => [t.word.entry.form, t.rules, t.same]), [["lof", "hlaf", false]]);
  const p = previewChanges(v, AL, ["[0750] ai > e", "[0800] k > tʃ / _i", "[0900] u > o", "oops"]);
  assert.deepEqual([p.errors.length, p.changed.map((c) => `${c.before} > ${c.after}`)], [1, ["hlaf > hlef", "stan > sten", "Stamford > Stenford"]]);
  assert.equal(forms(v, AL)[1], "hlaf", "looking changes nothing");
  await apply(v, languageDataMutations(v, AL, { evolution: { changes: ["[0700] f > ∅ / _#", "[0800] ai > a", "[0900] ai > e / _#", "[0850] a > o / _#"] } }));
  const q = evolutionReport(v, AL), o = ruleOrder(v, AL, q.rules.findIndex((x) => x.rule.text.startsWith("[0850]")));
  assert.deepEqual(o.feeds.map((x) => x.rule.text), ["[0700] f > ∅ / _#", "[0800] ai > a"]);
  assert.deepEqual(ruleOrder(v, AL, 3).bleeds.map((x) => x.rule.text), ["[0800] ai > a"]);
  assert.ok(q.rules.find((x) => x.rule.text.startsWith("[0850]"))!.late, "written after a later one");
  await apply(v, languageDataMutations(v, AL, { evolution: { changes: ["C > p", "V > a", "a > ∅ / a_", "p > ∅ / p_"] } }));
  assert.ok(evolutionReport(v, AL).merged.length > 0);
});

test("meanings that differ only in brackets aren't the same", async () => {
  const v = await family(), pre = (id: string, form: string, gloss: string) => w(id, form, gloss, { pos: "aff" });
  await apply(v, languageDataMutations(v, TH, { lexicon: [pre("a", "da-", "Object/Entity that does (verb)"), pre("b", "pa-", "Object/Entity (verb) is done to"), pre("c", "ta-", "one"), pre("d", "ka-", "one")] }));
  assert.deepEqual(lexiconIssues(v, TH).filter((i) => i.kind === "gloss" && /Means the same/.test(i.message)).map((i) => i.id).filter((x) => "abcd".includes(x)).sort(), ["c", "d"]);
});

test("languages without sounds of their own: a word nothing touches stays as it is written", async () => {
  const v = await load({ ...TYPES, [OA]: note("Old"), "L/Old.lang.json": data({ lexicon: [w("1", "Cir", "new"), w("2", "Ozᴙ'ro kaş", "lake"), w("3", "cir", "ring"), w("4", "Litha", "stone")] }),
    [AL]: note("Aldic", 'descends-from: "[[Old]]"\n'), "L/Aldic.lang.json": data({ evolution: { changes: [] } }), [TH]: note("Thessan", 'descends-from: "[[Old]]"\n'), "L/Thessan.lang.json": data({ phonology: sounds("l i a θ k r s"), orthographies: [{ id: "x", label: "x", default: true, rules: ["θ > th"] }], evolution: { changes: [] } }) });
  assert.deepEqual(forms(v, AL), { 1: "Cir", 2: "Ozᴙ'ro kaş", 3: "cir", 4: "Litha" });
  assert.deepEqual([formAt(v, AL, "1", null)!.form, evolutionReport(v, AL).strange], ["Cir", []]);
  assert.deepEqual([forms(v, TH)[4], saidOf(languageSounds(v, TH), wordIn(v, TH, "4")!.entry)!.word], ["Litha", ["l", "i", "θ", "a"]], "read as the daughter reads");
  await apply(v, languageDataMutations(v, AL, { evolution: { changes: ["i > e"] }, lexicon: storeWords(v, AL, [w("9", "", "ring of stone", { computed: true, etymon: { kind: "compound", from: [{ id: "3" }, { id: "4" }] } })]) }));
  assert.deepEqual([forms(v, AL)[1], forms(v, AL)[2], forms(v, AL)[9]], ["Cer", "Ozᴙ'ro kaş", "cerletha"]);
});

test("exceptions leave a word alone", async () => {
  const v = await family({}, { aldic: { changes: ['ai > a ! "stone"', "f > ∅ / _# ! hlaif", "[0900] u > o ! pos:n"] } });
  assert.deepEqual([forms(v, AL)[2], forms(v, AL)[1], forms(v, AL)[4]], ["stain", "hlaf", "furd"]);
});

test("meanings shift, and words are read as of a date", async () => {
  const v = await family(), fe = { ...wordIn(v, AL, "11")!.entry, id: "20", form: "feoh", senses: [{ gloss: "cattle", until: "0900" }, { gloss: "wealth", since: "0880" }], attested: "0700" };
  await apply(v, languageDataMutations(v, AL, { lexicon: storeWords(v, AL, [fe]) }));
  const at2 = (y: string) => entryAt(v, AL, wordIn(v, AL, "20")!, at(v, y)).senses.map((s) => s.gloss);
  assert.deepEqual([at2("0800"), at2("0890"), at2("0950")], [["cattle"], ["cattle", "wealth"], ["wealth"]]);
  const b = lexiconBlock(v, AL, "at: 0760\ncolumns: [form, gloss]"), ws = typeof b === "string" ? [] : b.words.map((x) => x.entry.form);
  assert.deepEqual(ws, ["feoh", "furd", "hlaf", "kirik", "mar", "stan", "Stanfurd"]);
  assert.equal(forms(v, IS)[20], "feoh");
  assert.deepEqual(wordIn(v, IS, "20")!.entry.senses.map((s) => s.gloss), ["cattle", "wealth"], "both were in use when it left");
});

test("words already typed become the words they come from", async () => {
  const v = await load({
    ...TYPES, [OA]: note("Old"), "L/Old.lang.json": data({ lexicon: [w("O1", "hlaif", "bread"), w("O2", "stain", "stone")] }),
    [AL]: note("Aldic", 'descends-from: "[[Old]]"\n'), "L/Aldic.lang.json": data({ lexicon: [w("A1", "hlaf", "bread, loaf", { etymon: { kind: "inherited", from: [{ id: "O1", lang: "[[Old]]", form: "hlaif" }] } }), w("A2", "werd", "keeper"), w("A3", "hlafwerd", "lord", { etymon: { kind: "compound", from: [{ id: "A1" }, { id: "A2" }] } })] }),
    [MA]: note("Marcher", 'dialect-of: "[[Aldic]]"\n'), "L/Marcher.lang.json": data({ lexicon: [w("A1", "lof", "bread"), w("M1", "lofa", "bun", { etymon: { kind: "loan", from: [{ id: "A1", lang: "[[Aldic]]" }] } })] }),
    "L/Words/hlaf.md": '---\ntype: word\nlang: "[[Aldic]]"\nentry: A1\n---\n',
  });
  assert.deepEqual(Object.keys(forms(v, AL)), ["A1", "A2", "A3"], "nothing comes down by itself");
  assert.deepEqual(adoptable(v, AL).map((x) => [x.entry.form, x.from.entry.form]), [["hlaf", "hlaif"]]);
  await apply(v, startEvolving(v, AL));
  assert.deepEqual(forms(v, AL), { O2: "stain", O1: "hlaf", A2: "werd", A3: "hlafwerd" });
  assert.deepEqual([wordIn(v, AL, "O1")!.changed, wordIn(v, AL, "O1")!.entry.etymon!.kind, forms(v, MA)["O1"], v.get("L/Words/hlaf.md")!.data.entry, wordNote(v, wordIn(v, AL, "O1")!)?.path, wordNote(v, wordIn(v, OA, "O1")!)], [true, "inherited", "lof", "O1", "L/Words/hlaf.md", undefined]);
  assert.deepEqual(etymologyOf(v, wordIn(v, AL, "A3")!).from.map((x) => x.form), ["hlaf", "werd"]);
  assert.deepEqual(etymologyOf(v, wordIn(v, MA, "M1")!).from.map((x) => x.form), ["hlaf"]);
  await apply(v, languageDataMutations(v, AL, { evolution: { changes: ["ai > a"] } }));
  assert.deepEqual([evolutionReport(v, AL).typed.map((t) => t.same), lexiconIssues(v, AL).some((i) => i.id === "O1" && i.kind === "rules")], [[true], true]);
  assert.equal(typeof startEvolving(v, OA), "string", "a language with nothing before it");
});

test("players don't get the rules, nor the words they don't know", async () => {
  const v = await family({ "N.md": "---\ntype: note\n---\n```wb-lexicon\nlang: Aldic\ncolumns: [form, etymology]\n```\n" }), files = playerFiles(v, { knows: "all" } as never).files;
  const text = [...files.values()].join("\n");
  assert.ok(![...files.keys()].some((k) => /lang\.json$/.test(k)) && !text.includes("chirik") && !text.includes(" > ") && text.includes("| hlaf | inherited Old hlaif |"), files.get("N.md"));
});

test("three thousand words through sixty changes, quickly", async () => {
  const cons = "ptkbdgmnfsrl", vow = "aeiou", lex: Entry[] = Array.from({ length: 3000 }, (_, i) => w(`W${i}`, [0, 1, 2].map((k) => cons[(i * 7 + k * 5 + Math.floor(i / 12)) % 12] + vow[(i + k * 2 + Math.floor(i / 60)) % 5]).join("") + cons[i % 12], `meaning ${i}`));
  const rules = Array.from({ length: 60 }, (_, i) => [`${cons[i % 12]} > ${cons[(i + 3) % 12]} / ${vow[i % 5]}_${vow[(i + 1) % 5]}`, `${vow[i % 5]} > ${vow[(i + 2) % 5]} / _${cons[i % 12]}#`, "{p t k} > {b d g} / V_V", "[+stop +voice] > [+fricative] / V_#"][i % 4]);
  const v = await family({ "L/Proto.lang.json": data({ phonology: OLD, lexicon: lex }), "L/Old.lang.json": data({ evolution: { changes: rules } }) });
  const t0 = performance.now(), n = lexicon(v, OA).length, t1 = performance.now();
  previewChanges(v, OA, rules.slice(1));
  const t2 = performance.now();
  for (let i = 0; i < 1000; i++) formAt(v, OA, `W${i}`, at(v, "0500"));
  const t3 = performance.now();
  console.log(`derive ${Math.round(t1 - t0)} ms, preview ${Math.round(t2 - t1)} ms, form at a date ${((t3 - t2) / 1000).toFixed(3)} ms`);
  assert.ok(n === 3000 && t1 - t0 < 3000 && t2 - t1 < 3000);
});
