// Phase L8, first part (LANGUAGES.md §13): words in notes, who understands whom, what players can read, drafts of phrases, numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alsoFollows, commonLanguages, compileQuery, englishNumber, follows, heardWords, inlineWord, knownLanguages, languageSetup, lensInfo, lexiconBlock, MemoryFileService, partyOf, playerFiles, readNumber, readNumberRules, respell, sayNumber,
  STARTER_SCHEMAS, translate, usesOf, Vault, wordCard, writeJson, type Entry, type Grammar, type LanguageData, type Phonology,
} from "../src/index.ts";

const sounds = (inv: string): Phonology => ({ inventory: inv.split(" ").map((symbol) => ({ symbol })), classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "first" });
const w = (id: string, form: string, gloss: string, pos = "n", more: Partial<Entry> = {}): Entry => ({ id, form, pos, senses: [{ gloss }], ...more });
const lang = (name: string, props = "") => `---\ntype: language\n${props}lang-data: "[[${name}.lang.json]]"\n---\n`;
const data = (d: LanguageData) => writeJson({ format: 1, ...d }) + "\n";
const P = sounds("p t k b d g m n f v s h r l w a e i o u ai");
const OLD: Grammar = {
  typology: { order: "SOV", adjectives: "after", owners: "before", adpositions: "after", pronouns: "dropped" },
  categories: ["case: nom, acc, gen, dat", "number: sg, pl", "tense: prs, pst", "person: 1, 2, 3"],
  tables: [
    { id: "n", pos: "n", axes: ["case", "number"], rules: ["nom sg: 0", "acc sg: -n", "gen sg: -s", "dat sg: -e", "pl: -as", "dat pl: -um"] },
    { id: "v", pos: "v", axes: ["tense", "person", "number"], rules: ["prs sg: -e", "prs 3 sg: -eth", "prs pl: -on", "pst: -de", "pst pl: -don"] },
  ],
};
const BASIC = "kun=king,sae=sea,stain=stone,furd=ford,hlaib=bread,brod=brother,hald=house,fir=fire,wat=water,sun=sun,mon=moon,tre=tree,dor=door,hand=hand,fot=foot,hed=head".split(",").map((x, i) => { const [f, g] = x.split("="); return w(`a${i}`, f, g); });
const FILES: Record<string, string> = {
  "_worldbuilder/config.yaml": 'present: "1000"\nsecret-folders: [GM]\nspaces:\n  world: { units: km }\n',
  ...Object.fromEntries(["place", "region", "city", "map", "event", "session", "text", "character", "faction", "language", "language-group", "script"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "World.md": "---\ntype: map\nspace: world\nbounds: [[0, 0], [300, 100]]\n---\n",
  "Old.md": lang("Old", 'fc-date: "0400"\nstatus@0400: living\nstatus@0700: dead\n'),
  "Old.lang.json": data({ phonology: P, grammar: OLD, lexicon: [...BASIC, w("v1", "sih", "to see", "v"), w("j1", "graut", "great", "adj"), w("p1", "ofer", "over", "prep"), w("c1", "and", "and", "conj"), w("r1", "ik", "I", "pron"), w("s1", "nar", "true name", "n", { secret: true }), w("s2", "vol", "gate word", "n", { secret: true, revealed: "[[Session 2]]" })] }),
  "New.md": lang("New", 'fc-date: "0700"\ndescends-from: "[[Old]]"\nunderstands: "[[Far]] 50%"\n'),
  "New.lang.json": data({ evolution: { changes: ["[0800] ai > a"] } }),
  "Far.md": lang("Far", 'fc-date: "0300"\n'),
  "Far.lang.json": data({ phonology: sounds("p t k m n s r l a e i o"), lexicon: [w("f1", "pan", "bread"), w("n1", "un", "one", "num"), w("n2", "du", "two", "num"), w("n3", "tri", "three", "num"), w("n10", "dek", "ten", "num"), w("n20", "vint", "twenty", "num"), w("n100", "sen", "hundred", "num")], numbers: ["13-19: {n-10}{10}", "x10: {x}{10}", "+ x10: {small} and {big}", "x100: {x} {100}"] }),
  "Cant.md": lang("Cant", "secret: true\n"), "Cant.lang.json": data({ phonology: P, lexicon: [w("k1", "zik", "knife")] }),
  "Port.md": '---\ntype: city\ncoords: [50, 50]\nlanguages: ["[[New]] 70%", "[[Far]] trade"]\n---\n',
  "Crew.md": '---\ntype: faction\nlanguages: ["[[Far]]"]\nofficial-language: "[[New]]"\n---\n',
  "Ann.md": '---\ntype: character\nfaction: "[[Crew]]"\nhome: "[[Port]]"\nlanguages: ["[[New]] native", "[[Cant]] secret"]\n---\n',
  "Bo.md": '---\ntype: character\nfaction: "[[Crew]]"\nlanguages: ["[[Far]] native", "[[New]] basic"]\nlanguages@0999: ["[[Far]] native", "[[New]] basic"]\nlanguages@1001: ["[[Far]] native", "[[New]] basic", "[[Old]] reading"]\n---\n',
  "Cid.md": '---\ntype: character\nhome: "[[Port]]"\n---\n',
  "Session 1.md": '---\ntype: session\nsession: 1\nfc-date: "1000-01-01"\nparty: "[[Crew]]"\n---\nThe guard shouts {Old|kun}. %% it means {Old|sae} %%\n> [!secret] later\n> {Old|furd}\n',
  "Session 2.md": '---\ntype: session\nsession: 2\nfc-date: "1001-02-01"\nparty: "[[Crew]]"\n---\n',
  "Oath.md": '---\ntype: text\nlang: "[[Old]]"\nfc-date: "0500"\n---\n```gloss\nKun stain siheth.\n"The king sees a stone."\n```\n',
  "Lore.md": '---\ntype: note\n---\nThey said {New|hlab} and {Far|pan} and {Old|hlaib} and {Old|nar} and {Old|vol} and {Cant|zik}, not {a|b}.\n\n| {Far\\|pan} | x |\n| --- | --- |\n| 1 | {Old|kun|my lord} |\n',
};
const load = async (more: Record<string, string> = {}) => { const v = new Vault(new MemoryFileService({ ...FILES, ...more })); await v.load(); return v; };
const at = (v: Vault, y: string) => { const r = v.calendars.parse(y); if ("error" in r) throw Error(r.error); return r.from; };
const find = (v: Vault, q: string, t: number | null = null) => { const c = compileQuery(q, v.queryContext(t)); if (!c.ok) throw Error(c.error); return [...v.notes.values()].filter(c.test).map((n) => n.title).sort(); };

test("a word in a note: what it means, in the form of the time, and nothing else in braces", async () => {
  const v = await load(), x = inlineWord(v, "Lore.md", "New", "hlab")!;
  assert.deepEqual([x.shown, x.meaning, x.unknown], ["hlab", "bread", false]);
  assert.equal(inlineWord(v, "Lore.md", "a", "b"), undefined);
  assert.equal(inlineWord(v, "Lore.md", "New", "hlab", { at: "0750" })!.shown, "hlaib", "typed as it is now, shown as it was");
  assert.equal(inlineWord(v, "Oath.md", "Old", "kunas")!.meaning, "king.PL", "a form is glossed");
  assert.equal(inlineWord(v, "Lore.md", "Old", "zzz")!.unknown, true);
  const card = wordCard(v, "Old.md", inlineWord(v, undefined, "Old", "hlaib")!.tokens[0], null)!;
  assert.deepEqual([card.form, card.pos, card.meaning, card.say], ["hlaib", "noun", "bread", "hleyeb"]);
  assert.deepEqual(usesOf(v, "Far.md", "f1").map((u) => u.note), ["Lore.md", "Lore.md"], "also in a table");
});
test("saying a word without knowing IPA", () => {
  assert.equal(respell("ˈhla.vord"), "HLAH-vord");
  assert.equal(respell("ˈθaː.ne ʃi"), "THAH-neh shee");
});

test("what people speak, and what they follow without having learned it", async () => {
  const v = await load(), t = at(v, "1000"), n = (p: string) => v.get(p)!;
  assert.deepEqual(knownLanguages(v, n("Bo.md"), t).map((k) => [k.lang, k.fluency]), [["Far.md", "native"], ["New.md", "basic"]]);
  assert.deepEqual(knownLanguages(v, n("Cid.md"), t), [{ lang: "New.md", fluency: "native", guessed: true }], "from where they live");
  assert.deepEqual(knownLanguages(v, n("Crew.md"), t).map((k) => k.lang), ["New.md", "Far.md"], "a group's own business first");
  assert.equal(follows(v, n("Ann.md"), "Far.md", t).percent, 50, "as the note of New says");
  assert.deepEqual(follows(v, n("Bo.md"), "New.md", t), { percent: 35, by: "New.md" }, "what is said counts, not what is like it");
  assert.ok(follows(v, n("Ann.md"), "Old.md", null).percent > 70, "Old is much like New");
  assert.ok(alsoFollows(v, n("Ann.md"), null).some((x) => x.lang === "Old.md" && x.follows.by === "New.md"));
  assert.equal(follows(v, n("Bo.md"), "Old.md", at(v, "1002")).percent, 0, "can read it, not hear it");
  assert.equal(follows(v, n("Bo.md"), "Old.md", at(v, "1002"), "reads").percent, 100);
  const common = commonLanguages(v, [n("Ann.md"), n("Bo.md")], t);
  assert.deepEqual([common[0].lang, common[0].least, common[1].lang, common[1].least], ["Far.md", 50, "New.md", 35]);
  assert.deepEqual(partyOf(v, lensInfo(v, {}).sessions).map((x) => x.title), ["Ann", "Bo"]);
});
test("words after a language that say nothing, and languages from another time, are said", async () => {
  const v = await load({ "Dan.md": '---\ntype: character\nfc-date: "0500"\nfc-end: "0560"\nlanguages: ["[[New]] superb", "[[Old]]"]\n---\n' });
  const h = v.hints(v.get("Dan.md")!).filter((x) => x.key === "languages").map((x) => x.message);
  assert.equal(h.length, 2); assert.match(h[0], /superb/); assert.match(h[1], /wasn't spoken yet/);
  assert.deepEqual(v.hints(v.get("Ann.md")!).filter((x) => x.key === "languages"), []);
});

test("languages in filters", async () => {
  const v = await load(), t = at(v, "1000");
  assert.deepEqual(find(v, "speaks [[Far]]", t), ["Bo", "Crew"]);
  assert.deepEqual(find(v, "type = character and understands [[Far]] >= 50", t), ["Ann", "Bo"]);
  assert.deepEqual(find(v, "type = character and understands [[Far]] > 0.5", t), ["Bo"]);
  assert.deepEqual(find(v, "spoken-here [[New]]", t), ["Port"]);
  assert.deepEqual(find(v, "language-share [[New]] > 50%", t), ["Port"]);
  assert.deepEqual(find(v, "language-share [[New]] > 80", t), []);
  assert.deepEqual(find(v, "descends-from [[Old]]"), ["New"]);
  assert.deepEqual(find(v, "speaks", t).includes("Bo"), false, "still a word to look for");
  const bad = compileQuery("speaks [[Port]]", v.queryContext(t));
  assert.ok(!bad.ok && /isn't a language/.test(bad.error));
});

const body = (v: Vault, note: string, session?: string) => playerFiles(v, session ? { session } : {}).files.get(note)!;
test("players see a text they can't read without its meaning, until it is translated or one of them learns it", async () => {
  const v = await load({ "New.md": lang("New", 'fc-date: "0700"\nunderstands: "[[Old]] 20%"\n'), "New.lang.json": data({ phonology: P, lexicon: [w("x", "ta", "yes")] }) });
  const one = body(v, "Oath.md", "Session 1.md");
  assert.ok(one.includes("Kun") && one.includes("| king |") && !one.includes("sees") && one.includes("none of you can read"), "only the word they have heard");
  assert.ok(body(v, "Oath.md", "Session 2.md").includes("The king sees a stone."), "Bo has learned to read it");
  const told = await load({ ...{ "New.lang.json": data({ phonology: P, lexicon: [w("x", "ta", "yes")] }) }, "Oath.md": FILES["Oath.md"].replace("---\n```", 'translated-in: "[[Session 1]]"\n---\n```') });
  const text = body(told, "Oath.md", "Session 1.md");
  assert.ok(text.includes("The king sees a stone.") && !text.includes("translated-in"));
  const silent = await load({ "Ann.md": "---\ntype: character\n---\n", "Bo.md": "---\ntype: character\n---\n" });
  assert.ok(body(silent, "Oath.md").includes("The king sees a stone."), "nobody says what they speak: as before");
});
test("players get inline words with the meanings they know, and never a secret one", async () => {
  const v = await load({ "New.lang.json": data({ phonology: P, lexicon: [w("x", "hlab", "bread")] }), "New.md": lang("New", 'fc-date: "0700"\n') });
  const one = body(v, "Lore.md", "Session 1.md");
  assert.match(one, /\{New\|hlab\|bread\} and \{Far\|pan\|bread\} and \{Old\|hlaib\} and … and … and …, not \{a\|b\}/);
  assert.match(one, /\{Far\\\|pan\\\|bread\}/, "still one cell of the table");
  assert.match(one, /\{Old\|kun\|my lord\}/, "heard in the session");
  assert.match(body(v, "Lore.md", "Session 2.md"), /\{Old\|vol\|gate word\}/, "learned in session 2");
  const p = playerFiles(v, {}).files.get("Ann.md")!;
  assert.ok(p.includes("[[New]]") && !p.includes("Cant"));
});
test("the words players have come across", async () => {
  const v = await load(), { sessions } = lensInfo(v, {}), heard = heardWords(v, sessions);
  assert.deepEqual([...heard], [["Old.md|s2", "Session 2.md"], ["Old.md|a0", "Session 1.md"]], "in that language, and not what the GM noted for themself");
  const b = lexiconBlock(v, undefined, "lang: Old\nonly: heard", { heard: () => heard });
  assert.ok(typeof b !== "string" && b.words.map((x) => x.entry.form).join() === "kun,vol");
  const seen = await load({ "Words.md": "---\ntype: note\n---\n```wb-lexicon\nlang: Old\nonly: heard\n```\n" });
  const text = body(seen, "Words.md", "Session 1.md");
  assert.ok(text.includes("kun") && !text.includes("vol") && !text.includes("sae"));
});

test("a phrase in the order and forms of the language", async () => {
  const v = await load(), tr = (s: string, o = {}) => translate(v, "Old.md", s, o);
  const a = tr("The king sees the great stones.");
  assert.equal(a.text, "Kun stainas graut siheth.", "verb last, the adjective after");
  assert.match(a.block, /great/); assert.match(a.block, /"The king sees the great stones."/);
  assert.equal(tr("The king saw the sea").text, "Kun saen sihde");
  assert.equal(tr("I see the king's house").text, "Kuns haldn sihe", "I is dropped, the owner first");
  assert.equal(tr("The kings see the bread over the stone").text, "Kunas staine ofer hlaibn sihon");
  const m = tr("The king sees the dragon");
  assert.deepEqual(m.missing.map((x) => [x.meaning, x.kind]), [["dragon", "noun"]]); assert.equal(m.text, "Kun [dragon] siheth");
  assert.equal(tr("The king sees Port").text, "Kun Port siheth", "a name stays");
  assert.deepEqual(tr("").pieces, []);
  assert.equal(tr("bread and water").text, "hlaib and wat");
});
test("a phrase by the choice of the author", async () => {
  const v = await load({ "Old.lang.json": data({ phonology: P, grammar: OLD, lexicon: [w("1", "kun", "king"), w("2", "rik", "king"), w("3", "sih", "to see", "v")] }) });
  const p = translate(v, "Old.md", "king");
  assert.equal(p.pieces[0].choices.length, 2);
  assert.equal(translate(v, "Old.md", "king", { choose: { 0: "2" } }).text, "rik");
});

test("counting", async () => {
  const v = await load(), say = (n: number) => sayNumber(v, "Far.md", n);
  assert.deepEqual([1, 10, 13, 20, 23, 30, 100, 203].map((n) => say(n).text), ["un", "dek", "tridek", "vint", "tri and vint", "tridek", "sen", "du sen tri"]);
  assert.equal(say(4).missing, "there is no word or line for 4"); assert.equal(say(24).missing, "there is no word for 4");
  assert.equal(sayNumber(v, "Far.md", 45, null, ["x20: {x} {20}", "4: kat", "5: kin", "+: {small} on {big}"]).text, "kin on du vint");
  assert.equal(translate(v, "Far.md", "thirteen").text, "tridek");
  assert.deepEqual([0, 21, 100, 1234].map(englishNumber), ["zero", "twenty-one", "one hundred", "one thousand two hundred and thirty-four"]);
  for (const n of [0, 7, 21, 100, 340, 1234, 20000]) assert.equal(readNumber(englishNumber(n)), n);
  assert.equal(readNumber("bread"), undefined);
  assert.deepEqual(readNumberRules(["x10: ten", "nonsense", "+: {big}", "20-13: a", "11: {n-10}"]).problems.map((p) => p.line), [0, 1, 2, 3, 4]);
  assert.match(sayNumber(v, "Far.md", 5, null, ["5: {5}"]).missing!, /no word/, "a line that leads to itself");
});
test("a world made before gets the new fields offered", async () => {
  const v = await load({ "_worldbuilder/types/character.yaml": "name: Character\nfields:\n  home: { type: link }\n" });
  assert.deepEqual(languageSetup(v).map((m) => "path" in m && m.path), ["_worldbuilder/types/character.yaml"]);
});
