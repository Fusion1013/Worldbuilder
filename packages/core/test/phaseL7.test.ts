// Phase L7 (LANGUAGES.md §19): the map as a linguistic atlas, place names in each language, speakers counted, languages that spread.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  atlasAreas, isoglosses, languageAnchor, languageArcs, languageBorders, languageHistory, languageProfile, languageSetup, lineLength, localName, MemoryFileService, placeLabel, placeNameIn, placeNameIssues, placeNames, playerFiles,
  sayHere, shapeArea, speakerCounts, speechCells, speechFills, STARTER_SCHEMAS, themeChoices, themeLabel, themeValues, Vault, writeJson, type Entry, type LanguageData, type MultiPoly, type Phonology,
} from "../src/index.ts";

const sounds = (inv: string): Phonology => ({ inventory: inv.split(" ").map((symbol) => ({ symbol })), classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none" });
const w = (id: string, form: string, gloss: string, more: Partial<Entry> = {}): Entry => ({ id, form, pos: "n", senses: [{ gloss }], ...more });
const lang = (name: string, props = "") => `---\ntype: language\n${props}lang-data: "[[${name}.lang.json]]"\n---\n`;
const data = (d: LanguageData) => writeJson({ format: 1, ...d }) + "\n";
const area = (x0: number, y0: number, x1: number, y1: number) => JSON.stringify({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } });
const P = sounds("p t k b d g m n f v s h r l w a e i o u ai");
/** West, Mid and East side by side; New and its dialect Hill in West and Mid, Far in East. Old was spoken in West until 700. */
const FILES: Record<string, string> = {
  "_worldbuilder/config.yaml": 'present: "1000"\nsecret-folders: [GM]\nspaces:\n  world: { units: km }\n',
  ...Object.fromEntries(["place", "region", "city", "map", "event", "spread", "language", "language-group", "script"].map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "World.md": "---\ntype: map\nspace: world\nbounds: [[0, 0], [300, 100]]\n---\n",
  "west.geojson": area(0, 0, 100, 100), "mid.geojson": area(100, 0, 200, 100), "east.geojson": area(200.2, 0, 300, 100),
  "West.md": '---\ntype: region\nshape: "[[west.geojson]]"\n---\n', "Mid.md": '---\ntype: region\nshape: "[[mid.geojson]]"\n---\n', "East.md": '---\ntype: region\nshape: "[[east.geojson]]"\npopulation: 9000\n---\n',
  "Old.md": lang("Old", 'fc-date: "0400"\nstatus@0400: living\nstatus@0700: dead\nspoken-in: "[80%] within [[West]]"\n'),
  "Old.lang.json": data({ phonology: P, lexicon: [w("1", "stain", "stone"), w("2", "furd", "ford"), w("3", "hlaib", "bread")] }),
  "New.md": lang("New", 'fc-date: "0700"\ndescends-from: "[[Old]]"\nspoken-in: "[80%] within [[West]]"\n'),
  "New.lang.json": data({ evolution: { changes: ["[0800] ai > a", "[0900] u > o / _r"] }, grammar: { typology: { order: "SVO" }, categories: ["case: nom, dat [until 0850], gen"] } }),
  "Hill.md": lang("Hill", 'fc-date: "0850"\ndialect-of: "[[New]]"\nspoken-in: "[80%] within [[Mid]]"\nunderstands: "[[New]] 90%"\n'),
  "Hill.lang.json": data({ evolution: { changes: ["[0880] a > e / _n"] } }),
  "Far.md": lang("Far", 'fc-date: "0300"\nspoken-in: "[60%] within [[East]]"\n'),
  "Far.lang.json": data({ phonology: sounds("p t k m n s r l a e i o"), grammar: { typology: { order: "SOV" } }, lexicon: [w("10", "pan", "bread"), w("11", "kolo", "stone"), w("12", "nav", "ship"), { id: "13", form: "", computed: true, pos: "n", senses: [{ gloss: "ford" }], attested: "0950", etymon: { kind: "loan", from: [{ id: "2", lang: "[[New]]" }] } } as Entry] }),
  "Port.md": '---\ntype: city\ncoords: [50, 50]\nfc-date: "0600"\npopulation: 1000\nname-lang: "[[Old]]"\nname-words: stain furd\nnames: ["[[Far]] Sanporo"]\n---\n',
  "Tor.md": '---\ntype: city\ncoords: [250, 50]\nregion: "[[East]]"\npopulation: 1000\nlanguages: ["[[Far]] 70%", "[[New]] 30%"]\nlanguages@0500: ["[[Far]] 100%"]\nlanguages@0900: ["[[Far]] 70%", "[[New]] 30%"]\n---\n',
};
const load = async (more: Record<string, string> = {}) => { const v = new Vault(new MemoryFileService({ ...FILES, ...more })); await v.load(); return v; };
const at = (v: Vault, y: string) => { const r = v.calendars.parse(y); if ("error" in r) throw Error(r.error); return r.from; };
const fills = (v: Vault, t: number) => speechFills(v, speechCells(v, "world", t), "dominant");
const size = (p: MultiPoly) => shapeArea({ kind: "area", polys: p });
const labels = (v: Vault, m: Map<string, { label: string }>) => Object.fromEntries([...m].map(([l, x]) => [v.get(l)!.title, x.label]));

test("a word on the map: its form at the date, one colour for one old word", async () => {
  const v = await load(), t = at(v, "1000"), bread = themeValues(v, { kind: "word", of: "stone" }, t);
  assert.deepEqual(labels(v, bread), { Old: "stain", New: "stan", Hill: "sten", Far: "kolo" });
  assert.equal(bread.get("New.md")!.root, bread.get("Hill.md")!.root);
  assert.notEqual(bread.get("New.md")!.root, bread.get("Far.md")!.root);
  assert.equal(labels(v, themeValues(v, { kind: "word", of: "stone" }, at(v, "0750"))).New, "stain", "before the change");
  assert.equal(themeValues(v, { kind: "word", of: "stone" }, at(v, "0750")).get("Far.md")!.color, bread.get("Far.md")!.color, "colours stay put");
  assert.equal(themeValues(v, { kind: "word", of: "stone" }, at(v, "0860")).get("New.md")!.color, bread.get("New.md")!.color, "a form keeps its shade, whatever is spoken beside it");
  const ford = themeValues(v, { kind: "word", of: "ford" }, t);
  assert.ok(ford.get("Far.md")!.borrowed && ford.get("Far.md")!.root === ford.get("New.md")!.root, "borrowed, so of the same old word");
  assert.deepEqual(atlasAreas(fills(v, t), bread).map((a) => [a.value!.label, a.langs.length, Math.round(size(a.polys) / 1000)]).sort(), [["kolo", 1, 10], ["stan", 1, 10], ["sten", 1, 10]]);
});

test("sounds, grammar, changes and who follows whom", async () => {
  const v = await load(), t = at(v, "1000"), change = { kind: "change", lang: "New.md", of: "[0800] ai > a" } as const;
  assert.deepEqual(labels(v, themeValues(v, { kind: "sound", of: "b" }, t)), { Old: "has /b/", New: "has /b/", Hill: "has /b/", Far: "no /b/" });
  assert.deepEqual(labels(v, themeValues(v, { kind: "grammar", of: "order" }, t)), { New: "SVO", Hill: "SVO", Far: "SOV" }, "nothing is known of Old");
  assert.match(labels(v, themeValues(v, { kind: "grammar", of: "+case" }, t)).New, /^2: /);
  assert.match(labels(v, themeValues(v, { kind: "grammar", of: "+case" }, at(v, "0800"))).New, /^3: /, "the dative was still there");
  assert.deepEqual(labels(v, themeValues(v, change, t)), { Old: "hasn't happened", New: "has happened", Hill: "has happened", Far: "hasn't happened" });
  assert.equal(labels(v, themeValues(v, change, at(v, "0750"))).New, "hasn't happened");
  const late = { ...change, of: "[0900] u > o / _r" };
  assert.deepEqual(["0850", "0950"].map((y) => labels(v, themeValues(v, late, at(v, y))).New), ["hasn't happened", "has happened"]);
  const f = themeValues(v, { kind: "follow", of: "New.md" }, t);
  assert.deepEqual([f.get("New.md")!.percent, f.get("Hill.md")!.percent, f.get("Far.md")!.percent! < 40], [100, 90, true]);
  assert.equal(themeLabel(v, change), "ai > a (New)");
  const c = themeChoices(v, t);
  assert.deepEqual([c.words, c.changes.length, c.grammar.map((g) => g.of)], [["bread", "ford", "stone"], 3, ["order", "+case"]]);
});

test("borders between languages, and where several things change at once", async () => {
  const v = await load(), t = at(v, "1000"), f = fills(v, t), long = (ls: [number, number][][]) => Math.round(ls.reduce((a, l) => a + lineLength(l), 0));
  assert.deepEqual(languageBorders(f).map((b) => [[b.a, b.b].sort().join(), long(b.lines)]).sort(), [["Far.md,Hill.md", 100], ["Hill.md,New.md", 100]], "a gap of 200 m is a border too");
  const themes = [{ kind: "word", of: "stone" }, { kind: "grammar", of: "order" }] as const, x = isoglosses(f, themes.map((y) => themeValues(v, y, t)));
  assert.deepEqual(Object.fromEntries(x.map((i) => [[i.a, i.b].sort().join(), i.themes])), { "Far.md,Hill.md": [0, 1], "Hill.md,New.md": [0] });
});

test("arcs from old to new, and from lender to borrower", async () => {
  const v = await load({ "Home.md": "---\ntype: place\ncoords: [10, 10]\n---\n" }), t = at(v, "1000"), said = (k: "family" | "borrowing", when = t) => languageArcs(v, "world", when, k).map((a) => [a.from, a.to, Math.round(a.a[0]), Math.round(a.b[0])]);
  assert.deepEqual(said("family"), [["New.md", "Hill.md", 50, 150]], "New began where Old was, so there is nothing to draw");
  assert.deepEqual(said("family", at(v, "0800")), [], "not yet");
  assert.deepEqual(languageArcs(v, "world", t, "borrowing").map((a) => [a.from, a.to, a.words]), [["New.md", "Far.md", 1]]);
  const h = await load({ "Home.md": "---\ntype: place\ncoords: [10, 10]\n---\n", "New.md": FILES["New.md"].replace("lang-data", 'homeland: "[[Home]]"\nlang-data') });
  assert.deepEqual(languageAnchor(h, "world", "New.md", t), [10, 10]);
});

test("a place name wears down as its words do", async () => {
  const v = await load(), port = v.get("Port.md")!, name = (y: string) => localName(v, port, at(v, y)).text;
  assert.deepEqual(["0650", "0750", "0850", "1000"].map(name), ["Stainfurd", "Stainfurd", "Stanfurd", "Port"], "the title once nothing changes any more");
  assert.deepEqual([placeNameIn(v, port, "Old.md", at(v, "1000")).text, placeNameIn(v, port, "Hill.md", at(v, "1000")).text], ["Stainfurd", "Stenford"]);
  assert.deepEqual(placeNameIn(v, port, "Far.md", at(v, "1000")), { text: "Sanporo", how: "given", lang: "Far.md" });
  const all = placeNames(v, port, at(v, "1000"));
  assert.deepEqual([all.past.map((x) => x.name), all.others.map((x) => x.name), all.meaning], [["Stainfurd", "Stanfurd", "Port"], ["Sanporo"], "stone + ford"]);
  assert.deepEqual(placeNameIssues(v, port), []);
});

test("labels in one language, fitted to its sounds only when asked", async () => {
  const v = await load({ "Bidburg.md": "---\ntype: city\ncoords: [60, 60]\n---\n" }), t = at(v, "1000"), n = v.get("Bidburg.md")!;
  assert.equal(placeLabel(v, n, t, { by: "Far.md" }), "Bidburg");
  assert.doesNotMatch(placeLabel(v, n, t, { by: "Far.md", fit: true }), /[bdg]/i, "Far has none of these");
  assert.equal(placeLabel(v, n, t, { by: "Hill.md", fit: true }), "Bidburg", "relatives say it as it is");
  assert.deepEqual([placeLabel(v, v.get("Port.md")!, t, { by: "Far.md" }), placeLabel(v, v.get("Port.md")!, at(v, "0650"), { by: "local" }), placeLabel(v, v.get("Port.md")!, t, { by: "title" }), placeLabel(v, n, t, { by: "Gone.md" })], ["Sanporo", "Stainfurd", "Port", "Bidburg"]);
});

test("hints for names that can't be right", async () => {
  const v = await load({ "A.md": '---\ntype: city\nname-words: stain\nnames: ["Bob", "[[Far]]", "[[Far]] Bodug"]\n---\n', "B.md": '---\ntype: city\nname-lang: "[[Old]]"\nname-words: stain zork\n---\n' });
  assert.deepEqual(placeNameIssues(v, v.get("A.md")!).map((x) => x.message.split(":")[0]), ["name-lang says which language these words are in", "Bob", "Far", "Bodug doesn't sound Far"]);
  assert.deepEqual(placeNameIssues(v, v.get("B.md")!).map((x) => x.message), ["Old has no word zork"]);
});

test("speakers are counted from populations", async () => {
  const v = await load(), c = speakerCounts(v, at(v, "1000")), n = (l: string) => { const x = c.by.get(l); return x && [Math.round(x.towns), Math.round(x.country)]; };
  assert.deepEqual(n("Far.md"), [700, 4800], "70% of Tor, and 60% of the 8,000 round it");
  assert.equal(n("New.md")![0], 1100, "80% of Port and 30% of Tor");
  assert.ok(n("New.md")![1] >= 0 && !c.by.has("Old.md"));
  const sum = [...c.by.values()].reduce((a, x) => a + x.towns + x.country, 0);
  assert.ok(Math.abs(sum + c.unknown - c.people) < 1e-6, "everyone is counted once");
  assert.equal(c.by.get("Far.md")!.places[0].note, "East.md");
});

test("one place over time, and how to say something there", async () => {
  const v = await load(), h = languageHistory(v, "world", [250, 50], "Tor.md"), year = (d: number) => v.calendars.format(d, "year");
  assert.deepEqual(h.map((e) => [year(e.from), e.native.map((x) => `${v.get(x.lang)!.title} ${Math.round(x.weight)}`).join()]), [[year(at(v, "0300")), "Far 60"], [year(at(v, "0500")), "Far 100"], [year(at(v, "0900")), "Far 70,New 30"]]);
  assert.equal(h.at(-1)!.to, at(v, "1000"));
  const p = languageProfile(v, v.locality("world", [250, 50], at(v, "1000")), "Tor.md");
  assert.deepEqual(sayHere(v, p, "bread", at(v, "1000")).map((x) => [v.get(x.lang)!.title, x.words.map((y) => y.form)]), [["Far", ["pan"]], ["New", ["hlab"]]]);
});

test("a language carried by a spread note", async () => {
  const box = (x: number): MultiPoly => [[[[200.2, 0], [x, 0], [x, 100], [200.2, 100]]]];
  const v = await load({ "Settling.md": '---\ntype: spread\nfc-date: "0800"\nfc-end: "0900"\nlanguage: "[[New]]"\nshare: 90%\nscenario: "[[settling.scenario.json]]"\n---\n',
    "settling.scenario.json": JSON.stringify({ format: "worldbuilder-scenario/1", space: "world", scale: "world", start: "0800-01-01", end: "0900-01-01", areas: [{ id: "a", keys: [{ t: "0800-01-01", polys: box(210) }, { t: "0900-01-01", polys: box(250) }] }] }) });
  const reach = (y: string) => Math.round(speechCells(v, "world", at(v, y)).filter((c) => c.langs[0].lang === "New.md").reduce((a, c) => a + size(c.polys), 0) / 100);
  assert.equal(reach("0790"), 100, "only West");
  assert.ok(reach("0850") > 118 && reach("0850") < 142, String(reach("0850")));
  assert.equal(reach("0950"), 150, "it stays where it got to");
  const p = languageProfile(v, v.locality("world", [240, 80], at(v, "0950")));
  assert.deepEqual([p.native[0].lang, p.native[0].source.kind], ["New.md", "spread"]);
  assert.notEqual(languageProfile(v, v.locality("world", [240, 80], at(v, "0810"))).native[0].lang, "New.md");
});

test("players don't get names in languages they don't know, and old worlds are offered the new fields", async () => {
  const v = await load({ "GM/Cant.md": "---\ntype: language\n---\n", "Q.md": '---\ntype: city\ncoords: [1, 1]\nnames: ["[[Far]] Secret", "[[Cant]] Kessin"]\n---\n' }), text = playerFiles(v, {}).files.get("Q.md") ?? "";
  assert.ok(text.includes("Secret") && !text.includes("Kessin"));
  assert.deepEqual(languageSetup(v), []);
  const old = await load({ "_worldbuilder/types/place.yaml": "name: Place\nfields:\n  languages: { type: links }\n", "_worldbuilder/types/spread.yaml": "name: Spread\nextends: event\n" }), ms = languageSetup(old);
  assert.ok(ms.length === 2 && ms.every((m) => m.kind === "setText") && JSON.stringify(ms).includes("name-lang") && JSON.stringify(ms).includes("share"));
});
