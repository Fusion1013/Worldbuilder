import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  boardCsv, boardData, boardMatrix, boardMermaid, boardSettings, boardSvg, boardTimeline, DEFAULT_BOARD, gedcomDate, gedcomOf, hullPath, kinship, layoutGraphOf, MemoryFileService,
  parseGedcom, parseSchema, planGedcom, playerVault, runLayout, STARTER_SCHEMAS, succession, titlesOf, valenceColor, Vault, type BoardSettings,
} from "../src/index.ts";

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
async function load(files: Record<string, string>): Promise<Vault> {
  const all: Record<string, string> = {};
  for (const [k, v] of Object.entries(STARTER_SCHEMAS)) all[`_worldbuilder/types/${k}.yaml`] = v;
  const v = new Vault(new MemoryFileService({ ...all, ...files }));
  await v.load();
  return v;
}
const note = (props: string, body = "") => `---\n${props.trim()}\n---\n${body}`;
const day = (v: Vault, s: string) => (v.calendars.parse(s) as { from: number }).from;
const board = (x: Partial<BoardSettings> = {}): BoardSettings => ({ ...DEFAULT_BOARD, ...x });
const said = (d: ReturnType<typeof boardData>) => d.edges.map((e) => `${d.nodes.find((n) => n.id === e.from)!.title} ${e.label} ${d.nodes.find((n) => n.id === e.to)!.title}`).sort();

/** Four generations: Old Tom and Ada; Bo, Cy and Di; Bo's Eve and Finn, Cy's Gus; Eve's Hal. */
const FAMILY: Record<string, string> = {
  "Houses/House Oak.md": note(`type: faction\nleader@0900: "[[Old Tom]]"\nleader@0950: "[[Bo]]"`),
  "Houses/House Elm.md": note(`type: faction\nleader: "[[Ivo Elm]]"\nenemies: ["[[House Fir]]"]\nliege: "[[The Realm]]"`),
  "Houses/House Fir.md": note(`type: faction`),
  "Houses/The Realm.md": note(`type: faction`),
  "P/Old Tom.md": note(`type: character\nsex: male\nfc-date: "0880"\nfc-end: "0950"\nspouse: "[[Ada]]"\nfaction: "[[House Oak]]"`),
  "P/Ada.md": note(`type: character\nsex: female\nfc-date: "0885"`),
  "P/Di.md": note(`type: character\nsex: female\nfc-date: "0905"\nparents: ["[[Old Tom]]", "[[Ada]]"]\nfaction: "[[House Oak]]"`),
  "P/Bo.md": note(`type: character\nsex: male\nfc-date: "0910"\nparents: ["[[Old Tom]]", "[[Ada]]"]\nfaction: "[[House Oak]]"`),
  "P/Cy.md": note(`type: character\nsex: male\nfc-date: "0915"\nparents: ["[[Old Tom]]", "[[Ada]]"]\nfaction: "[[House Oak]]"`),
  "P/Eve.md": note(`type: character\nsex: female\nfc-date: "0935"\nparents: ["[[Bo]]"]\nfaction: "[[House Oak]]"`),
  "P/Finn.md": note(`type: character\nsex: male\nfc-date: "0940"\nparents: ["[[Bo]]"]\nfaction: "[[House Oak]]"`),
  "P/Gus.md": note(`type: character\nsex: male\nfc-date: "0942"\nparents: ["[[Cy]]"]\nfaction: "[[House Oak]]"`),
  "P/Hal.md": note(`type: character\nfc-date: "0960"\nparents: ["[[Eve]]"]`),
  "P/Ivo Elm.md": note(`type: character\nsex: male\nfc-date: "0930"\nfaction: "[[House Elm]]"`),
  "P/Una Elm.md": note(`type: character\nsex: female\nfc-date: "0938"\nfaction: "[[House Oak]]"`),
  "R/Finn and Una.md": note(`type: union\npartners: ["[[Finn]]", "[[Una Elm]]"]\nfc-date: "0962"\nfc-end: "0975"`),
};

test("kinship: words by blood and by marriage, with the people in between", async () => {
  const v = await load(FAMILY);
  const g = v.relationGraph(null);
  const k = (a: string, b: string) => kinship(v, g, `P/${a}.md`, `P/${b}.md`);
  const words: [string, string, string][] = [
    ["Bo", "Old Tom", "father"], ["Old Tom", "Bo", "son"], ["Bo", "Di", "sister"], ["Eve", "Di", "aunt"], ["Di", "Eve", "niece"], ["Eve", "Gus", "first cousin"],
    ["Hal", "Gus", "first cousin once removed"], ["Hal", "Ada", "great-grandmother"], ["Ada", "Hal", "great-grandchild"], ["Di", "Hal", "sibling's grandchild"], ["Hal", "Cy", "great-uncle"],
    ["Finn", "Una Elm", "wife"], ["Eve", "Una Elm", "sister-in-law"], ["Una Elm", "Bo", "father-in-law"], ["Bo", "Una Elm", "daughter-in-law"], ["Una Elm", "Gus", "husband's first cousin"], ["Gus", "Una Elm", "first cousin's wife"],
  ];
  for (const [a, b, w] of words) assert.equal(k(a, b).words, w, `${b} to ${a}`);
  const between = k("Hal", "Gus").path.map((p) => v.get(p)!.title);
  assert.equal(between.length, 6);
  assert.deepEqual([between[0], between[1], between[2], between[4], between[5]], ["Hal", "Eve", "Bo", "Cy", "Gus"]);   // [3] is either grandparent
  assert.equal(k("Hal", "Gus").sentence, "Gus is Hal's first cousin once removed.");
  assert.equal(k("Bo", "Bo").how, "same");
  assert.equal(kinship(v, g, "P/Hal.md", "Houses/House Oak.md").how, "other");
  // before the wedding they aren't in-laws yet
  assert.notEqual(kinship(v, g, "P/Eve.md", "P/Una Elm.md", day(v, "0950")).how, "marriage");
});

test("succession: every rule, at any date, and a rule that names nobody", async () => {
  const line = async (rule: string, at: string) => {
    const v = await load({ ...FAMILY, "Houses/House Oak.md": FAMILY["Houses/House Oak.md"].replace("type: faction", `type: faction\n${rule ? `succession: ${rule}` : ""}`) });
    const s = succession(v, "Houses/House Oak.md", day(v, at));
    return { who: s.holder?.title, line: s.heirs.map((h) => h.title), s };
  };
  const sons = await line("", "0965");
  assert.deepEqual([sons.who, sons.line, sons.s.stated], ["Bo", ["Finn", "Eve", "Hal", "Cy", "Gus", "Di"], false]);
  assert.deepEqual((await line("absolute", "0965")).line, ["Eve", "Hal", "Finn", "Di", "Cy", "Gus"]);
  assert.deepEqual((await line("agnatic", "0965")).line, ["Finn", "Cy", "Gus"]);
  assert.deepEqual((await line("seniority", "0965")).line, ["Cy", "Finn", "Gus"]);
  assert.deepEqual((await line("elective", "0965")).line, []);
  // it follows the date: in 945 Old Tom still holds it, and his eldest son is next
  const early = await line("male-preference", "0945");
  assert.deepEqual([early.who, early.line[0], early.s.vacant], ["Old Tom", "Bo", false]);
  const v = await load(FAMILY);
  assert.equal(succession(v, "Houses/House Oak.md", day(v, "0890")).holder, undefined);
  assert.deepEqual(titlesOf(v, "P/Finn.md"), ["Houses/House Oak.md"]);
  assert.deepEqual(succession(v, "Houses/House Oak.md", null).holders.map((h) => h.title), ["Old Tom", "Bo"]);
});

test("roll-up: a marriage joins two houses, feuds stay, and realms take in their vassals", async () => {
  const v = await load(FAMILY), at = day(v, "0965");
  const h = boardData(v, board({ level: "houses" }), at);
  // Una lives in House Oak: her name says she came from House Elm
  assert.deepEqual(said(h), ["House Elm at war with House Fir", "House Elm joined by marriage to House Oak", "House Elm vassal of The Realm"]);
  const tie = h.edges.find((e) => e.parts)!;
  assert.deepEqual(tie.parts!.map((r) => r.kind), ["spouse"]);
  assert.ok(!h.nodes.some((n) => n.type === "character"));
  assert.ok(!boardData(v, board({ level: "houses" }), day(v, "0980")).edges.some((e) => e.parts), "over when the marriage is");
  const r = boardData(v, board({ level: "realms" }), at);
  assert.ok(said(r).some((x) => /House Oak/.test(x) && /The Realm/.test(x) && /joined/.test(x)), said(r).join());
  // turning the marriage kind off turns the tie off
  assert.ok(!boardData(v, board({ level: "houses", hideKinds: ["tied"] }), at).edges.some((e) => e.parts));
  assert.deepEqual(boardData(v, board(), at).edges.filter((e) => e.parts), []);
});

test("around one note: steps, the middle, and a house on the way doesn't bring everyone in", async () => {
  const v = await load(FAMILY), at = day(v, "0965");
  const one = boardData(v, board({ center: "[[Hal]]", hops: 1 }), at);
  assert.deepEqual(one.nodes.map((n) => n.title).sort(), ["Eve", "Hal"]);
  assert.equal(one.center, "P/Hal.md");
  const una = boardData(v, board({ center: "Una Elm", hops: 2 }), at).nodes.map((n) => n.title);
  assert.ok(una.includes("House Oak") && !una.includes("Cy"), una.join());
  assert.match(boardData(v, board({ center: "[[Nobody]]" }), at).scopeError ?? "", /no note "Nobody"/);
  const d = boardData(v, board({ center: "[[Eve]]", hops: 3 }), at);
  const r = runLayout(layoutGraphOf(d), { layout: "auto", center: d.center });
  assert.equal(r.layout, "radial");
  assert.deepEqual([r.positions["P/Eve.md"].x, r.positions["P/Eve.md"].y, r.score.nodeOverlaps], [0, 0, 0]);
  assert.ok(Object.values(r.positions).every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  assert.deepEqual(runLayout(layoutGraphOf(d), { layout: "radial", center: d.center }).positions, r.positions, "the same every time");
  const far = (n: string) => Math.hypot(r.positions[n].x, r.positions[n].y);
  assert.ok(far("P/Hal.md") < far("P/Una Elm.md"));
  assert.deepEqual(runLayout({ nodes: [], edges: [] }, { layout: "radial" }).positions, {});
});

const FEUD: Record<string, string> = {
  "F/A.md": note(`type: faction\nallies: ["[[B]]"]`), "F/B.md": note(`type: faction\nenemies@0900: ["[[C]]"]\nenemies@0910: []\nenemies@0920: ["[[C]]"]`), "F/C.md": note(`type: faction`), "F/D.md": note("type: faction"),
  "R/A and C.md": note(`type: relationship\nkind: rival\nfrom: "[[C]]"\nto: "[[A]]"\nvalence-a: -3\nvalence-b: 1\nfc-date: "0905"\nfc-end: "0930"`),
  "E/War.md": note(`type: event\nfc-date: "0900"\nparticipants: ["[[B]]", "[[C]]"]`), "E/Later.md": note(`type: event\nfc-date: "0999"\nparticipants: ["[[A]]", "[[C]]"]`), "E/Lone.md": note(`type: event\nfc-date: "0900"\nparticipants: ["[[A]]"]`),
};

test("feelings: each end its own, the average between, and colours", async () => {
  const v = await load(FEUD);
  const e = boardData(v, board(), day(v, "0906")).edges.find((x) => x.kind === "rival")!;
  assert.equal(e.valence, -1);
  const f = e.rel!.feelings!;
  assert.deepEqual(e.from === "F/C.md" ? [f.from, f.to] : [f.to, f.from], [-3, 1]);
  assert.equal(valenceColor(undefined), valenceColor(0));
  assert.deepEqual([valenceColor(3), valenceColor(-3), valenceColor(9)], ["#2eaa6e", "#e63946", "#2eaa6e"]);
  const bad = await load({ ...FEUD, "R/A and C.md": note(`type: relationship\nkind: rival\nbetween: ["[[A]]", "[[B]]", "[[C]]"]\nvalence-a: 2`) });
  assert.ok(bad.relationGraph(null).issues.some((i) => /exactly two/.test(i.message)));
});

test("matrix: every pair once, friends side by side", async () => {
  const v = await load(FEUD);
  const m = boardMatrix(boardData(v, board({ isolated: true, scope: "type = faction" }), day(v, "0906")));
  assert.equal(m.order.length, 4);
  const at = (t: string) => m.order.findIndex((n) => n.title === t);
  assert.equal(Math.abs(at("A") - at("B")), 1);
  assert.deepEqual(m.cell("F/A.md", "F/B.md"), m.cell("F/B.md", "F/A.md"));
  assert.equal(m.empty, 3);
  assert.equal(boardMatrix(boardData(v, board({ isolated: true, scope: "type = faction" }), null), 2).hidden, 2);
});

test("timeline: a war that stopped and started again is two bands; dates cut to the lives of both", async () => {
  const v = await load(FEUD), y = (s: string) => day(v, s);
  const t = boardTimeline(v, boardData(v, board(), null));
  const bands = (title: string) => t.lanes.find((l) => l.title === title)!.rows.flat().map((b) => [b.edge.kind, b.from, b.to]);
  assert.deepEqual(bands("B – C"), [["enemy", y("0900"), y("0910") - 1], ["enemy", y("0920"), Infinity]]);
  assert.deepEqual(bands("A – B"), [["ally", -Infinity, Infinity]]);
  assert.equal(bands("A – C")[0][1], y("0905"));
  assert.ok(Number.isFinite(t.from) && Number.isFinite(t.to) && t.from < y("0900") && t.to > y("0930"));
  const fam = await load(FAMILY);
  const lanes = boardTimeline(fam, boardData(fam, board({ past: true }), null)).lanes;
  assert.ok(!lanes.some((l) => l.rows.flat().some((b) => b.edge.kind === "parent" || b.edge.kind === "sibling")));
  assert.equal(lanes.find((l) => l.title === "Ada – Old Tom")!.rows[0][0].to, fam.time.noteTime(fam.get("P/Old Tom.md")!).to);
});

test("stories: events with two or more of the notes in them, once they have begun", async () => {
  const v = await load(FEUD);
  const d = boardData(v, board({ stories: true, scope: "type = faction" }), day(v, "0906"));
  assert.deepEqual(d.stories.map((s) => [s.title, s.members.length, s.hidden]), [["War", 2, false]]);
  assert.equal(boardData(v, board({ stories: true, scope: "type = faction", hideStories: ["[[War]]"] }), day(v, "0906")).stories[0].hidden, true);
  assert.deepEqual(boardData(v, board({ scope: "type = faction" }), null).stories, []);
  assert.match(hullPath([{ x: 0, y: 0, w: 100, h: 40 }, { x: 300, y: 80, w: 100, h: 40 }]), /^M[^N]+Z$/);
  assert.equal(hullPath([]), "");
});

test("board settings: the new ones, and their mistakes", () => {
  const s = boardSettings({ level: "houses", center: "[[Eve]]", hops: 3, colors: "feeling", stories: true, "hide-stories": ["[[War]]"] });
  assert.deepEqual([s.level, s.center, s.hops, s.colors, s.stories, s.hideStories, s.errors], ["houses", "[[Eve]]", 3, "feeling", true, ["[[War]]"], []]);
  assert.equal(boardSettings({ level: "towns", hops: 0 }).errors.length, 2);
  assert.ok(!parseSchema("board", STARTER_SCHEMAS.board).errors?.length);
});

test("players: exports, stories, boards around a secret and succession give nothing away", async () => {
  const v = await load({
    ...FEUD,
    "F/Hidden Hand.md": note(`type: faction\nsecret: true\nallies: ["[[A]]"]`),
    "E/Secret Pact.md": note(`type: event\nsecret: true\nfc-date: "0901"\nparticipants: ["[[A]]", "[[B]]"]`),
    "R/Secret Love.md": note(`type: relationship\nkind: trade\nsecret: true\nfrom: "[[B]]"\nto: "[[D]]"\nreasons: [smuggling]`),
    "Boards/Open.md": note(`type: board\nstories: true\nhide-stories: ["[[Secret Pact]]"]`),
    "Boards/About.md": note(`type: board\ncenter: "[[Hidden Hand]]"`),
  });
  const pv = await playerVault(v, {});
  assert.equal(pv.get("Boards/About.md"), undefined);
  const out = (w: Vault) => {
    const d = boardData(w, boardSettings(w.get("Boards/Open.md")!), day(v, "0906"));
    return [boardSvg(w, d, runLayout(layoutGraphOf(d), { layout: "auto" }), { title: "Open" }), boardCsv(w, d), boardMermaid(d), gedcomOf(w, w.notes.keys()), d.stories.map((s) => s.title).join(), pv.get("Boards/Open.md")!.text].join("\n");
  };
  assert.match(out(v).split("type: board")[0], /Hidden Hand[\s\S]*smuggling[\s\S]*Secret Pact/);
  assert.doesNotMatch(out(pv), /Hidden|smuggling|Secret|secret/);
  assert.match(out(pv), /War/);
});

test("export: valid pictures and tables whatever the names hold", async () => {
  const v = await load({ "F/A.md": note(`type: faction\nallies: ["[[B & Sons]]"]`), "F/B & Sons.md": note("type: faction"), "F/C.md": note(`type: faction\nrivals: ["=SUM(1), \\"x\\" <b>"]`) });
  const d = boardData(v, board(), null);
  const svg = boardSvg(v, d, runLayout(layoutGraphOf(d), { layout: "auto" }), { title: "T <1> & \"2\"" });
  assert.ok(svg.includes("B &amp; Sons") && svg.includes("&lt;b&gt;") && !svg.includes("<b>") && !/NaN|undefined|Infinity/.test(svg));
  const csv = boardCsv(v, d);
  assert.ok(csv.includes(`"'=SUM(1), ""x"" <b>"`), csv);
  assert.ok(boardMermaid(d).includes('#quot;x#quot;'));
  const none = boardData(v, board({ scope: "type = event" }), null);
  assert.match(boardSvg(v, none, runLayout(layoutGraphOf(none), { layout: "auto" }), { title: "Empty" }), /^<svg[\s\S]*<\/svg>$/);
});

test("GEDCOM: out and in again gives the same family, and a second import changes nothing", async () => {
  const v = await load(FAMILY);
  const ged = gedcomOf(v, [...v.notes.keys()]);
  assert.match(ged, /^0 HEAD\r\n/);
  assert.ok(ged.includes("1 NAME Una /Elm/") && ged.includes("2 DATE 962") && !ged.includes("House"));
  const parsed = parseGedcom(ged);
  assert.ok("records" in parsed);
  assert.deepEqual(planGedcom(v, parsed.records).mutations, []);
  const w = await load({});
  const plan = planGedcom(w, parsed.records, { folder: "Oaks", tag: "oak" });
  assert.equal(plan.people.length, 11);
  await w.apply("import", plan.mutations);
  const g = w.relationGraph(null), id = (n: string) => `People/Oaks/${n}.md`;
  for (const [a, b, words] of [["Hal", "Gus", "first cousin once removed"], ["Eve", "Una Elm", "sister-in-law"], ["Bo", "Ada", "mother"]]) assert.equal(kinship(w, g, id(a), id(b)).words, words);
  assert.equal(w.get(id("Bo"))!.data["fc-date"], "0910");
  assert.deepEqual(planGedcom(w, parsed.records, { folder: "Oaks", tag: "oak" }).mutations, []);
});

test("GEDCOM from elsewhere: dates, two people of one name, notes, and what is left out", async () => {
  const v = await load({ "People/Ann Lee.md": note(`type: character\nfc-date: "1700"`) });
  const file = ["0 HEAD", "1 CHAR UTF-8", "0 @1@ INDI", "1 NAME Ann /Lee/", "1 SEX F", "1 BIRT", "2 DATE ABT 1850", "1 OCCU Baker", "1 NOTE Kept bees", "2 CONT and a goat", "0 @2@ INDI", "1 NAME Ann /Lee/", "1 BIRT", "2 DATE 12 MAR 1875", "1 DEAT Y",
    "0 @3@ INDI", "1 NAME ../../Evil: \"X\"/", "0 @F@ FAM", "1 WIFE @1@", "1 CHIL @2@", "1 CHIL @9@", "0 TRLR"].join("\n");
  const r = parseGedcom("\uFEFF" + file);
  assert.ok("records" in r);
  const p = planGedcom(v, r.records);
  assert.deepEqual(p.people.map((x) => [x.title, x.creates]), [["Ann Lee (1850)", true], ["Ann Lee (1875)", true], [".. .. Evil X", true]]);
  assert.ok(p.people.every((x) => /^People\/[^/]+\.md$/.test(x.path)));
  await v.apply("import", p.mutations);
  assert.equal(v.get("People/Ann Lee.md")!.data["fc-date"], "1700", "the other Ann is left alone");
  const ann = v.get("People/Ann Lee (1850).md")!;
  assert.equal(ann.data["date-precision"], "approximate");
  assert.match(ann.text, /Kept bees\nand a goat/);
  assert.equal(kinship(v, v.relationGraph(null), "People/Ann Lee (1875).md", "People/Ann Lee (1850).md").words, "mother");
  for (const w of [/OCCU/, /dead/, /@9@/]) assert.ok(p.warnings.some((x) => w.test(x)), String(w));
  assert.deepEqual(gedcomDate(v, "BET 1800 AND 1810"), { date: "1800", about: true });
  assert.equal(gedcomDate(v, "(unknown)"), undefined);
  assert.ok("error" in parseGedcom("hello"));
  assert.ok("error" in parseGedcom(""));
});

test("sample world: the houses of Preia, their marriages, and who is next", async () => {
  const v = await load(sampleFiles());
  assert.deepEqual(v.relationErrors(), []);
  assert.deepEqual(v.relationGraph(null).issues, []);
  const at = day(v, "1380");
  const d = boardData(v, board({ scope: "tag:preia", level: "houses", past: true }), at);
  const tie = d.edges.find((e) => e.kind === "tied" && /Dorofei/.test(e.id) && /Gerasim/.test(e.id))!;
  assert.deepEqual(tie.parts!.map((r) => [r.from, r.to].map((x) => v.get(x)!.title)), [["Erast Dorofei", "Lana Gerasim"]]);
  const s = succession(v, v.resolve("House Dorofei")!, at);
  assert.deepEqual([s.holder!.title, s.heirs[0].title, s.heirs[0].words], ["Aleks Dorofei", "Dunya Dorofei", "daughter"]);
});
