// Phase L8, second part (LANGUAGES.md §7.2, §10.7, §13.5, §13.6, §15): scripts, fonts, handouts, LIFT, older words, the timeline.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alignWords, cognateSets, flattenPath, fontKeys, handout, handoutScript, inventGlyphs, languageMarks, languageOrder, languageSetup, layoutScript, lettersMissing, lexicon, liftText, makeFont, MemoryFileService, newScriptMutations, oldWordMutations, outlines,
  parseGlyphs, picturePdf, planImport, playerFiles, readFont, readLift, readStroke, readSvg, reconstruct, scriptBlock, scriptFile, scriptMutations, STARTER_SCHEMAS, turning, Vault, writeIn, writeJson, writeStroke, writeWord,
  type Entry, type LanguageData, type Phonology, type Written,
} from "../src/index.ts";

const sounds = (inv: string): Phonology => ({ inventory: inv.split(" ").map((symbol) => ({ symbol })), classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none" });
const w = (id: string, form: string, gloss: string, more: Partial<Entry> = {}): Entry => ({ id, form, pos: "n", senses: [{ gloss }], ...more });
const data = (d: LanguageData) => writeJson({ format: 1, ...d }) + "\n";
const words = (p: string, text: string) => text.split(" ").map((x, i) => { const [form, gloss] = x.split("="); return w(`${p}${i}`, form, gloss); });
const letters = (list: string) => list.split(" ").map((x, i) => { const [name, writes] = x.split("="); return { name, writes: (writes ?? name).split(","), width: 500, strokes: [`100,800 ${100 + i * 10},100`] }; });
const FILES: Record<string, string> = {
  "_worldbuilder/config.yaml": 'present: "1000"\nspaces:\n  world: { units: km }\n',
  ...Object.fromEntries(["place", "map", "event", "session", "text", "character", "faction", "language", "language-group", "script"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "Old.md": '---\ntype: language\nfc-date: "0400"\nlang-data: "[[Old.lang.json]]"\nscripts: "[[Runes]]"\n---\n',
  "Old.lang.json": data({ phonology: sounds("p t k θ s h n m l r a e i o u"), orthographies: [{ id: "runic", script: "[[Runes]]", rules: ["θ > th", "k > c / _[e i]"] }, { id: "latin", default: true, rules: ["θ > th", "k > c"] }], lexicon: [w("o1", "thac", "roof"), w("o2", "ceth", "wood"), w("o3", "sor", "gate word", { secret: true })] }),
  "Runes.md": '---\ntype: script\nglyphs: "[[Runes.glyphs.json]]"\n---\n',
  "Runes.glyphs.json": writeJson({ format: 1, pen: 60, space: 300, keep: "me", glyphs: letters("a t th k c e s o r-end=r r").map((g) => (g.name === "r-end" ? { ...g, where: "end" } : g)) }),
  "Hidden.md": '---\ntype: script\nsecret: true\nglyphs: "[[Runes.glyphs.json]]"\n---\n',
  "West.md": '---\ntype: language\nfc-date: "0700"\ndescends-from: "[[Old]]"\nstatus@0700: living\nstatus@0900: dead\nlang-data: "[[West.lang.json]]"\n---\n',
  "West.lang.json": data({ evolution: { changes: ["[0800] θ > t", "s > h"] } }),
  "Proto.md": "---\ntype: language\nfc-date: \"0100\"\n---\n",
  "A.md": '---\ntype: language\ndescends-from: "[[Proto]]"\nlang-data: "[[A.lang.json]]"\n---\n', "B.md": '---\ntype: language\ndescends-from: "[[Proto]]"\nlang-data: "[[B.lang.json]]"\n---\n', "C.md": '---\ntype: language\ndescends-from: "[[Proto]]"\nlang-data: "[[C.lang.json]]"\n---\n',
  "A.lang.json": data({ phonology: sounds("p t k s m n l r a e i o u"), lexicon: words("a", "pata=foot tiku=ten kari=dog kelu=star miti=fish naka=neck pilu=hair sato=salt lupi=wolf kina=hand toki=roof mu=cow ripa=river") }),
  "B.lang.json": data({ phonology: sounds("f t k tʃ s m n l r a e i o u"), lexicon: words("b", "fata=foot tiku=ten kari=dog tʃelu=star miti=fish naka=neck filu=hair sato=salt lufi=wolf tʃina=hand totʃi=roof mu=cow rifa=river") }),
  "C.lang.json": data({ phonology: sounds("p t k s m n l r a e i o u"), lexicon: words("c", "pat=foot tik=ten kar=dog kel=star mit=fish nak=neck pil=hair sat=salt lup=wolf kin=hand tok=roof mu=cow rip=river") }),
  "Oath.md": '---\ntype: text\nlang: "[[Old]]"\nscript: "[[Runes]]"\nfc-date: "0500"\ntranslated-in: "[[Session 2]]"\n---\n# Oath\n```gloss\nThac sor ceth.\n"The roof is wood."\n```\n',
  "Sign.md": '---\ntype: note\n---\n```wb-script\nlang: Old\nscript: Runes\nsor ceth\n```\n\n```wb-script\nlang: Old\nscript: Hidden\nceth\n```\n',
  "Ann.md": '---\ntype: character\nlanguages: "[[West]] native"\n---\n', "Session 1.md": '---\ntype: session\nsession: 1\nparty: "[[Ann]]"\n---\nThey read {Old|ceth}.\n', "Session 2.md": '---\ntype: session\nsession: 2\nparty: "[[Ann]]"\n---\n',
};
const load = async (more: Record<string, string> = {}) => { const v = new Vault(new MemoryFileService({ ...FILES, ...more })); await v.load(); return v; };
const names = (x: Written) => x.words.map((y) => y.map((p) => p.glyph?.name ?? `?${p.text}`).join(" "));

test("a text in a script: the longest letter, its place in the word, and by its sounds", async () => {
  const v = await load(), set = scriptFile(v, "Runes.md").set;
  assert.deepEqual(writeWord(set, "THÁr").map((p) => p.glyph?.name), ["th", "a", "r-end"]);
  assert.deepEqual(writeWord(set, "ra!q").map((p) => p.glyph?.name ?? p.text), ["r", "a", "q"], "a sign that isn't there is left out, a letter is said");
  assert.deepEqual(names(writeIn(v, "Old.md", "Runes.md", "Thac, ceth")), ["th a k", "c e th"], "written k but for e and i, though spelled c");
  assert.deepEqual(lettersMissing(v, "Old.md", "Runes.md"), []);
  assert.deepEqual(names(writeIn(v, undefined, "Runes.md", "tax")), ["t a ?x"]);
  const b = scriptBlock(v, "Old.md", "ceth thac");
  assert.ok(typeof b !== "string" && b.script === "Runes.md" && b.written.words.length === 2);
  assert.match(scriptBlock(v, undefined, "script: Nope\na") as string, /no script Nope/);
});
test("the letters' file keeps what it doesn't know, and says what is wrong", async () => {
  const v = await load(), set = scriptFile(v, "Runes.md").set, ms = scriptMutations(v, "Runes.md", { pen: 80, glyphs: set.glyphs.slice(0, 2) });
  assert.ok(typeof ms !== "string"); assert.ok((await v.apply("x", ms)).ok);
  assert.deepEqual([scriptFile(v, "Runes.md").set.pen, scriptFile(v, "Runes.md").set.glyphs.length, JSON.parse(v.fileText("Runes.glyphs.json")!).keep], [80, 2, "me"]);
  assert.equal(parseGlyphs("{").raw, null);
  assert.equal(parseGlyphs('{"glyphs":[{"name":"a","strokes":["1,2 x"],"fill":"M0 0\\"><script>"}]}').errors.length, 2);
  for (const s of ["100,800 100,100", "~ 1,2 3,4 5,-6 z"]) assert.equal(writeStroke(readStroke(s)!), s);
  const n = newScriptMutations(v, "West.md", "West hand", { pen: 60, space: 300, glyphs: inventGlyphs(["a", "b"], "round", () => 0.4) });
  assert.ok((await v.apply("x", n.ms)).ok); assert.equal(scriptFile(v, n.path).set.glyphs.length, 2); assert.deepEqual(v.get("West.md")!.data.scripts, ["[[West hand]]"]);
  let k = 1; const rng = () => (k = (k * 16807) % 2147483647) / 2147483647;
  for (const style of ["angular", "round"] as const) { const g = inventGlyphs([..."abcdefghijklmnopqrstuvwxyz"], style, rng); assert.equal(new Set(g.map((x) => x.strokes!.map(writeStroke).join("|"))).size, 26); }
});
test("lines: across, back, there and back, and down", () => {
  const set = parseGlyphs(writeJson({ space: 500, glyphs: [...letters("a b"), { name: "dot", writes: ["'"], width: 100, over: true }] })).set, ws = ["ab", "a'"].map((x) => writeWord(set, x)), xs = (d: "ltr" | "rtl" | "ttb" | "boustrophedon", length?: number) => layoutScript(set, ws, { size: 100, direction: d, length });
  assert.deepEqual(xs("ltr").items.map((i) => i.x), [0, 50, 150, 170], "a mark sits on its letter");
  assert.deepEqual(xs("rtl").items.map((i) => i.x), [150, 100, 0, 20]);
  const b = xs("boustrophedon", 120); assert.deepEqual([b.lines, b.items[2].flip, b.items[2].x], [2, true, 50]);
  const d = xs("ttb", 200); assert.ok(d.items[0].x > d.items[2].x && d.items[1].y > d.items[0].y, "the first column is on the right");
});
test("drawings: SVG in, and outlines without overlaps", () => {
  assert.deepEqual(flattenPath("M0 0h10v10zm5 5 1 1").map((s) => [s.points.length, s.closed]), [[3, true], [2, false]]);
  assert.deepEqual(flattenPath("M0 0a5 5 0 0110 0").at(-1)!.points.at(-1), [10, 0], "arc flags written together");
  const box = { top: 100, bottom: 800, side: 50 }, s = readSvg('<svg viewBox="0 0 10 10"><g transform="translate(5 0) scale(2)"><path fill="none" stroke="#000" d="M0 0V10"/><rect width="4" height="10"/></g><defs><rect width="99" height="99"/></defs></svg>', box);
  assert.ok(typeof s !== "string"); assert.deepEqual(s.strokes[0].points, [[50, 100], [50, 800]]); assert.equal(s.fill, "M50 100L330 100L330 800L50 800Z");
  assert.match(readSvg("<svg><g></svg>", box) as string, /can't be read/);
  const cross = outlines([{ points: [[100, 450], [500, 450]] }, { points: [[300, 100], [300, 800]] }], undefined, 80); assert.equal(cross.length, 1);
  const ring = outlines([], "M0 0L100 0L100 100L0 100ZM20 20L20 80L80 80L80 20Z", 10); assert.equal(ring.length, 2); assert.ok(turning(ring[0]) * turning(ring[1]) < 0);
});
test("a font can be read back, letter by letter", async () => {
  const v = await load(), set = scriptFile(v, "Runes.md").set, file = makeFont(set, "Rúnes"), f = readFont(file);
  assert.ok(typeof f !== "string"); assert.equal(f.family, "Rnes");
  const a = f.letter("a")!, xs = flattenPath(a.fill).flatMap((s) => s.points);
  assert.equal(a.width, 500); assert.deepEqual([Math.min(...xs.map((p) => p[0])), Math.max(...xs.map((p) => p[1]))], [70, 830]);
  assert.ok(f.letter("A") && f.letter("\ue000")); assert.equal(f.letter("z"), undefined);
  const { joined } = fontKeys(set); assert.equal(joined.length, 0, "there is no h, so th can't be typed as two");
  let sum = 0; const d = new DataView(file.buffer); for (let i = 0; i < file.length; i += 4) sum = (sum + d.getUint32(i)) >>> 0; assert.equal(sum, 0xb1b0afba);
  assert.match(readFont(new Uint8Array(40)) as string, /TrueType/);
});
test("a handout in its script, on paper; and as a PDF", async () => {
  const v = await load(); assert.equal(handoutScript(v, "Oath.md"), "Runes.md");
  const h = handout(v, "Oath.md", { script: "Runes.md", title: true, translation: true }); assert.ok(typeof h !== "string");
  assert.match(h.svg, /The roof is wood/); assert.doesNotMatch(h.svg, /Thac/); assert.deepEqual([h.secrets, h.missing], [["sor"], []]);
  const l = handout(v, "Oath.md"); assert.ok(typeof l !== "string"); assert.match(l.svg, /Thac sor ceth\./);
  assert.match(new TextDecoder("latin1").decode(picturePdf(new Uint8Array([1, 2, 3]), { w: 10, h: 20 }, 100, 200)), /^%PDF-1\.4[\s\S]*%%EOF\n$/);
});
test("players get a text in its script until they can read it, and no letters of a script they don't know", async () => {
  const v = await load(), seen = (n: number) => playerFiles(v, { session: `Session ${n}.md` } as never).files, one = seen(1), oath = one.get("Oath.md")!;
  assert.match(oath, /letters: th a k \/ \?… \/ c e th/); assert.match(oath, /You know \*ceth\* "wood"/); assert.doesNotMatch(oath, /Thac|roof|sor/);
  assert.ok(one.has("Runes.glyphs.json")); assert.doesNotMatch(one.get("Sign.md")!, /sor|Hidden/); assert.match(one.get("Sign.md")!, /letters: \?… \/ c e th/);
  assert.match(seen(2).get("Oath.md")!, /```wb-script[\s\S]*The roof is wood/, "and beside the translation after that");
});
test("LIFT out and in again", async () => {
  const v = await load({ "Old.lang.json": data({ phonology: sounds("p t k a e i o u s n"), lexicon: [w("x1", "pan", "bread; <loaf> & crust", { variants: ["pahn"], ipa: "paːn", notes: "old", class: "strong", attested: "0420", tags: ["temple"], secret: true, senses: [{ gloss: "bread", definition: "What is baked", fields: ["food"], register: "formal" }, { gloss: "food & drink" }] }), w("x2", "kat", "cat", { etymon: { kind: "loan", from: [{ lang: "[[Proto]]", form: "katu" }] } }), w("x3", "sun", "river")] }) });
  const text = liftText(v, "Old.md", lexicon(v, "Old.md")), back = readLift(text); assert.ok(typeof back !== "string");
  assert.deepEqual(back.map((l) => l.problem), [undefined, undefined, undefined]);
  const plan = planImport(v, "Old.md", back.map((l) => l.draft!), () => "new"); assert.deepEqual([plan.add.length, plan.update.length, plan.same], [0, 0, 3], "nothing new, nothing changed");
  const flex = readLift('<?xml version="1.0"?><lift version="0.13"><entry id="a"><lexical-unit><form lang="qaa"><text>sola</text></form></lexical-unit><pronunciation><form lang="qaa-fonipa"><text>ˈsola</text></form></pronunciation><sense><grammatical-info value="Verb"/><gloss lang="fr"><text>partir</text></gloss><gloss lang="en"><text>go</text></gloss></sense></entry><entry id="b" dateDeleted="2020"/><entry id="c"/></lift>');
  assert.ok(typeof flex !== "string"); assert.deepEqual([flex[0].draft!.form, flex[0].draft!.ipa, flex[0].draft!.pos, flex[0].draft!.senses[0].gloss, flex[1].problem], ["sola", "ˈsola", "v", "go", "There is no word in the entry"]);
  assert.match(readLift("<lift><entry>") as string, /never closed/);
});
test("older words from their daughters: what answers to what, the changes, and the words they get right", async () => {
  const v = await load(), langs = ["A.md", "B.md", "C.md"], sets = cognateSets(v, langs), r = reconstruct(v, langs, sets);
  assert.equal(sets.length, 13);
  assert.deepEqual(alignWords(new Map([["a", ["p", "a", "t", "a"]], ["b", ["p", "a", "t"]]])).map((c) => [...c.values()].join("")), ["pp", "aa", "tt", "a"]);
  const old = Object.fromEntries(r.words.map((x) => [x.set.meaning, x.sounds.join("")]));
  assert.deepEqual([old.foot, old.star, old.hand, old.wolf], ["pata", "kelu", "kina", "lupi"]);
  assert.deepEqual(r.rules.get("A.md")!.lines, []); assert.deepEqual([...r.rules.get("B.md")!.lines].sort(), ["k > tʃ / _[e i]", "p > f"]);
  assert.deepEqual([...r.rules.values()].map((x) => [x.right, x.total]).slice(0, 2), [[13, 13], [13, 13]]);
  const p = r.correspondences.find((c) => c.key === "p f p")!; assert.equal(reconstruct(v, langs, sets, { [p.key]: "f" }).words.find((x) => x.set.meaning === "foot")!.sounds[0], "f", "one's own choice holds");
  let i = 0; const made = oldWordMutations(v, "Proto.md", r.words, () => `N${i++}`); assert.ok(typeof made !== "string"); assert.equal(made.added, 13);
  assert.ok((await v.apply("old", made.ms)).ok); assert.equal(lexicon(v, "Proto.md").length, 13);
  assert.equal(lexicon(v, "A.md").find((x) => x.entry.form === "pata")!.entry.etymon!.kind, "inherited"); assert.equal(typeof oldWordMutations(v, "Proto.md", r.words, () => "z"), "string", "not twice");
});
test("what happened to a language, for the timeline; and types that lack the field", async () => {
  const v = await load({ "_worldbuilder/types/script.yaml": "name: Script\nfields:\n  kind: { type: text }\n" });
  assert.deepEqual(languageMarks(v, "Old.md").map((m) => [m.kind, m.to]), [["split", "West.md"]]);
  assert.deepEqual(languageMarks(v, "West.md").map((m) => m.kind), ["change", "value"], "a change without a date has no mark, nor what it begins with");
  assert.ok(languageOrder(v).findIndex((x) => x.path === "West.md") > languageOrder(v).findIndex((x) => x.path === "Old.md"));
  assert.deepEqual(languageSetup(v).map((m) => ("path" in m ? m.path : "")), ["_worldbuilder/types/script.yaml"]);
});
