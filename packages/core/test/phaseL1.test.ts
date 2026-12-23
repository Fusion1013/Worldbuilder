import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { NodeFileService } from "../src/node-file-service.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { inShape, shapeArea, type MultiPoly, type Pt } from "../src/geometry.ts";
import { familyTree, languageIndex, languageSetup } from "../src/language/languages.ts";
import { languageProfile, parseSpeech, speechCells, speechFills, speechPoints, spokenArea } from "../src/language/speech.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { playerFiles, playerVault } from "../src/secrets.ts";
import { Vault } from "../src/vault.ts";

const SAMPLE = fileURLToPath(new URL("../../../examples/Erathis", import.meta.url));
const CONFIG = 'secret-folders: [GM]\nspeech-shares: { most: 80 }\nspaces:\n  world: { units: km }\n  town: { units: m, parent: world, anchor: "[[Port]]", extent: [[59, 49], [61, 51]], bounds: [[0, 0], [100, 100]] }\n';
const area = (x0: number, y0: number, x1: number, y1: number) => JSON.stringify({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } });
const map = (space: string, w: number, h: number) => `---\ntype: map\nspace: ${space}\nbounds: [[0, 0], [${w}, ${h}]]\n---\n`;
const region = (file: string, props = "") => `---\ntype: region\nshape: "[[${file}]]"\n${props}---\n`;
const lang = (props = "") => `---\ntype: language\n${props}---\n`;
/** West (0–50) and East (50–100), with a county inside West; a port in East. */
const FILES: Record<string, string> = {
  "_worldbuilder/config.yaml": CONFIG,
  ...Object.fromEntries(["place", "region", "city", "faction", "character", "map", "language", "language-group"].filter((t) => STARTER_SCHEMAS[t]).map((t) => [`_worldbuilder/types/${t}.yaml`, STARTER_SCHEMAS[t]])),
  "World.md": map("world", 100, 100), "Town.md": map("town", 100, 100),
  "west.geojson": area(0, 0, 50, 100), "east.geojson": area(50, 0, 100, 100), "county.geojson": area(10, 10, 30, 30),
  "West.md": region("west.geojson"), "East.md": region("east.geojson", 'ruler: "[[Crown]]"\n'), "Crown.md": "---\ntype: faction\n---\n",
  "Port.md": "---\ntype: city\ncoords: [60, 50]\n---\n",
  "Alp.md": lang('spoken-in: "[most] within [[West]]"\n'), "Bet.md": lang('spoken-in: ["[30%] within [[West]]", "[majority] within [[East]]"]\n'),
};
const load = async (more: Record<string, string> = {}) => { const v = new Vault(new MemoryFileService({ ...FILES, ...more })); await v.load(); return v; };
const day = (v: Vault, s: string) => { const r = v.calendars.parse(s); return "error" in r ? assert.fail(r.error) : r.from; };
const name = (v: Vault, p: string) => v.get(p)?.title ?? p;
const natives = (v: Vault, x: number, y: number, t: number | null = null, note?: string, space = "world") => languageProfile(v, v.locality(space, [x, y], t), note).native.map((s) => `${name(v, s.lang)} ${Math.round(s.weight)}`);
const role = (v: Vault, r: string, x: number, y: number, t: number | null = null, note?: string) => (languageProfile(v, v.locality("world", [x, y], t), note).roles.find((g) => g.role === r)?.spoken ?? []).map((s) => name(v, s.lang));
const size = (p: MultiPoly) => shapeArea({ kind: "area", polys: p });
const near = (a: number, b: number, share = 0.01) => assert.ok(Math.abs(a - b) <= Math.max(b * share, 1e-6), `${a} is not close to ${b}`);

test("shares and roles in words", async () => {
  const v = await load();
  assert.deepEqual(parseSpeech(v, "70% official native"), { share: 70, roles: ["official", "native"], unknown: [] });
  assert.deepEqual(parseSpeech(v, "minority trade"), { share: 15, roles: ["trade"], unknown: [] });
  assert.deepEqual(parseSpeech(v, "most"), { share: 80, roles: ["native"], unknown: [] }, "the world's own word");
  assert.deepEqual(parseSpeech(v, "mostly 140%").unknown, ["mostly", "140%"]);
});

test("a profile: shares, more than 100% scaled down, and the rest unknown", async () => {
  const v = await load();
  assert.deepEqual(natives(v, 40, 50), ["Alp 73", "Bet 27"], "80 and 30 of 110");
  assert.deepEqual(natives(v, 90, 50), ["Bet 60"]);
  assert.equal(languageProfile(v, v.locality("world", [90, 50], null)).other, 40);
  const plain = await load({ "Alp.md": lang('spoken-in: "within [[East]]"\n') });
  assert.deepEqual(natives(plain, 90, 50), ["Bet 60", "Alp 40"], "without a share: what is left");
});

test("the most specific place decides who speaks natively; other roles add up", async () => {
  const v = await load({
    "County.md": region("county.geojson", 'languages: ["[[Bet]]", "[[Alp]]"]\n'), "Port.md": '---\ntype: city\ncoords: [60, 50]\nlanguages: ["[[Alp]] 70% native official", "[[Cant]] trade"]\n---\n',
    "Cant.md": lang('spoken-in: "[trade] within 90 of [[Port]]"\n'), "Rite.md": lang('status: liturgical\nspoken-in: ["[liturgical] within 5 of [[Port]]", "[majority] within [[East]]"]\n'),
  });
  assert.deepEqual(natives(v, 20, 20), ["Bet 67", "Alp 33"], "commonest first");
  assert.deepEqual(natives(v, 40, 50), ["Alp 73", "Bet 27"], "outside the county");
  assert.deepEqual(natives(v, 60, 50, null, "Port.md"), ["Alp 70"]);
  assert.deepEqual(natives(v, 60, 50), ["Bet 60"], "round the port, not in it; a dead language has no natives");
  assert.deepEqual([role(v, "trade", 60, 50, null, "Port.md"), role(v, "official", 60, 50, null, "Port.md"), role(v, "liturgical", 60, 50, null, "Port.md")], [["Cant"], ["Alp"], ["Rite"]]);
  assert.deepEqual(languageProfile(v, v.locality("world", [60, 50], null), "Port.md").roles[0].spoken.map((s) => s.share), [undefined], "70% is how many grew up with it, not how official it is");
  assert.deepEqual(natives(v, 50, 50, null, undefined, "town"), ["Alp 70"], "the port's own map speaks as the port does");
  assert.deepEqual(speechCells(v, "town", null).map((c) => [Math.round(size(c.polys)), name(v, c.langs[0].lang)]), [[10000, "Alp"]]);
  assert.deepEqual(speechPoints(v, "world", null).map((p) => [p.note, p.langs.map((l) => Math.round(l.weight))]), [["Port.md", [70]]]);
});

test("everywhere: the main world and the maps inside it, but not another plane", async () => {
  const v = await load({
    "_worldbuilder/config.yaml": CONFIG.replace("world: { units: km }", 'world: { units: km, plane: "[[Here]]" }') + '  beyond: { units: km, plane: "[[Beyond]]" }\n',
    "_worldbuilder/types/plane.yaml": STARTER_SCHEMAS.plane, "Here.md": "---\ntype: plane\n---\n", "Beyond.md": "---\ntype: plane\n---\n", "Elsewhere.md": map("beyond", 100, 100),
    "Lingua.md": lang('spoken-in: "[trade] everywhere"\n'), "County.md": region("county.geojson", 'languages: ["[[Bet]] native trade"]\n'), "Isle.md": lang('spoken-in: "[trade] everywhere and not within [[West]]"\n'),
  });
  const spots = (space: string, l: string) => speechCells(v, space, null, "trade").filter((c) => c.langs.some((x) => name(v, x.lang) === l)).reduce((a, c) => a + size(c.polys), 0);
  near(spots("world", "Lingua"), 10000); near(spots("town", "Lingua"), 10000); near(spots("world", "Isle"), 5000);
  assert.equal(speechCells(v, "beyond", null, "trade").length, 0);
  assert.deepEqual([role(v, "trade", 80, 50), role(v, "trade", 20, 20)], [["Isle", "Lingua"], ["Bet", "Lingua"]], "added to what a place lists");
  assert.equal(languageProfile(v, v.locality("beyond", [50, 50], null)).roles.length, 0);
  assert.deepEqual(natives(v, 40, 50), ["Alp 73", "Bet 27"], "native speech stays as it was");
  assert.deepEqual(v.hints(v.get("Lingua.md")!), []);
  const plain = await load({ "Lingua.md": lang('spoken-in: "[trade] everywhere"\n') });
  assert.deepEqual(role(plain, "trade", 20, 20), ["Lingua"], "a world without planes");
});

test("a town with no list of its own speaks as its region does, border or not", async () => {
  const town = (region: string, more = "") => `---\ntype: city\ncoords: [60, 50]\nregion: "[[${region}]]"\n${more}---\n`;
  const nation = (list: string, more = "") => `---\ntype: region\nlanguages: ${list}\n${more}---\n`;
  const files = { "Realm.md": nation('["[[Alp]] native official"]', 'fc-date: "0500"\n'), "Shire.md": '---\ntype: region\nregion: "[[Realm]]"\n---\n' };
  const rings = (v: Vault, t: number | null = null) => speechPoints(v, "world", t).map((p) => p.langs.map((l) => name(v, l.lang)));
  const v = await load({ ...files, "Port.md": town("Shire") });
  assert.deepEqual([natives(v, 60, 50, null, "Port.md"), role(v, "official", 60, 50, null, "Port.md"), rings(v)], [["Alp 100"], ["Alp"], [["Alp"]]]);
  assert.equal(languageProfile(v, v.locality("world", [60, 50], null), "Port.md").native[0].source.note, "Realm.md");
  assert.deepEqual([rings(v, day(v, "0400")), rings(v, day(v, "0600"))], [[], [["Alp"]]], "not before the realm exists");
  assert.deepEqual(natives(v, 50, 50, null, undefined, "town"), ["Alp 100"], "on the town's own map too");
  const own = await load({ ...files, "Port.md": town("Shire", 'languages: ["[[Bet]]"]\n') });
  assert.deepEqual([rings(own), role(own, "official", 60, 50, null, "Port.md")], [[["Bet"]], ["Alp"]], "its own list first; the realm still says what is official");
  const nearer = await load({ ...files, "Port.md": town("Realm"), "East.md": region("east.geojson", 'languages: ["[[Bet]]"]\n') });
  assert.deepEqual([rings(nearer), natives(nearer, 60, 50, null, "Port.md")], [[["Bet"]], ["Bet 100"]], "an area it lies in is more specific");
  const loop = await load({ "Port.md": town("A"), "A.md": '---\ntype: region\nregion: "[[B]]"\n---\n', "B.md": '---\ntype: region\nregion: "[[A]]"\n---\n' });
  assert.deepEqual(rings(loop), []);
});

test("not-spoken-in, a drawn area, and official-in for a place or a power", async () => {
  const v = await load({
    "Alp.md": lang('spoken-in: "[most] within [[West]]"\nnot-spoken-in: "within 10 of [[Port]]"\nshape: "[[drawn.geojson]]"\nofficial-in: ["[[West]]", "[[Crown]]"]\n'), "drawn.geojson": area(55, 45, 90, 55),
  });
  assert.deepEqual(natives(v, 80, 50), ["Bet 60", "Alp 40"]);
  assert.deepEqual(natives(v, 62, 50), ["Bet 60"]);
  assert.deepEqual([role(v, "official", 20, 50), role(v, "official", 80, 80)], [["Alp"], ["Alp"]]);
});

test("languages and lists change with the date", async () => {
  const v = await load({
    "Alp.md": lang('fc-date: "0500"\nfc-end: "0900"\nspoken-in@0500: "[most] within [[West]]"\nspoken-in@0700: "[most] within [[East]]"\n'),
    "Port.md": '---\ntype: city\ncoords: [60, 50]\nlanguages@0300: ["[[Bet]] 50%"]\nlanguages@0600: ["[[Alp]] 90%"]\n---\n',
  });
  const at = (y: string, x: number, note?: string) => natives(v, x, 50, day(v, y), note);
  assert.deepEqual([at("0400", 40), at("0600", 40), at("0800", 40), at("0950", 40)], [["Bet 30"], ["Alp 73", "Bet 27"], ["Bet 30"], ["Bet 30"]]);
  assert.deepEqual([at("0400", 60, "Port.md"), at("0650", 60, "Port.md")], [["Bet 50"], ["Alp 90"]]);
  assert.deepEqual(at("0950", 60, "Port.md"), ["Bet 60"], "a list of dead languages says nothing; the region's queries do");
});

test("cells don't overlap, and agree with the profile everywhere", async () => {
  const v = await load({ "County.md": region("county.geojson", 'languages: ["[[Bet]] 55%", "[[Gim]]"]\n'), "Gim.md": lang('spoken-in: ["[common] within 25 of [[Port]]", "[rare] within 60 of [[Port]]"]\nnot-spoken-in: "within 5 of [[Port]]"\n') });
  const cells = speechCells(v, "world", null);
  near(cells.reduce((a, c) => a + size(c.polys), 0), 10000);
  let checked = 0;
  for (let x = 1.3; x < 100; x += 4.1) for (let y = 1.7; y < 100; y += 4.3) {
    const on = cells.filter((c) => inShape([x, y] as Pt, { kind: "area", polys: c.polys }));
    assert.equal(on.length, 1, `${x}, ${y}`);
    // circles are many-sided on the map: skip points right on their edge
    const d = Math.hypot(x - 60, y - 50);
    if ([5, 25, 60].some((r) => Math.abs(d - r) < 1)) continue;
    assert.deepEqual(on[0].langs.map((l) => `${name(v, l.lang)} ${Math.round(l.weight)}`), natives(v, x, y), `${x}, ${y}`);
    checked++;
  }
  assert.ok(checked > 400);
});

test("fills: the commonest language, the commonest family, all, and one alone", async () => {
  const v = await load({
    "Alp.md": lang('spoken-in: "[40%] within [[West]]"\n'), "Bet.md": lang('spoken-in: "[35%] within [[West]]"\ndescends-from: "[[Root]]"\n'), "Gim.md": lang('spoken-in: "[25%] within [[West]]"\ndescends-from: "[[Root]]"\n'), "Root.md": lang("status: extinct\n"),
  });
  const cells = speechCells(v, "world", null), fill = (m: "dominant" | "family" | "all", only?: string) => speechFills(v, cells, m, only).map((f) => [name(v, f.note), f.bands.map((b) => Math.round(b.weight))]);
  assert.deepEqual(fill("dominant"), [["Alp", [100]]]);
  assert.deepEqual(fill("family"), [["Root", [100]]], "60% speak something that came from Root");
  assert.deepEqual(fill("all"), [["Alp", [40, 35, 25]]]);
  assert.deepEqual(fill("all", "Gim.md"), [["Gim", [25]]]);
  near(spokenArea(v, "Gim.md", "world", null).area, 5000);
});

test("families: ancestors, dialects, groups, mixed languages and loops", async () => {
  const v = await load({
    "Root.md": lang(), "Bet.md": lang('descends-from: "[[Root]]"\n'), "Dia.md": lang('dialect-of: "[[Bet]]"\n'), "Fam.md": '---\ntype: language-group\nkind: genetic\nroot: "[[Root]]"\ncolor: "#aa3355"\n---\n',
    "In.md": lang('mixed-from: ["[[Bet]]", "[[Dia]]"]\n'), "Out.md": lang('mixed-from: ["[[Bet]]", "[[Alp]]"]\n'), "X.md": lang('descends-from: "[[Y]]"\n'), "Y.md": lang('descends-from: "[[X]]"\n'), "Own.md": lang('color: "#abc"\n'),
  });
  const { byPath, familyColors } = languageIndex(v), f = (p: string) => byPath.get(p)!.family;
  assert.deepEqual(["Root.md", "Bet.md", "Dia.md", "In.md", "Out.md", "Alp.md"].map(f), ["Fam.md", "Fam.md", "Fam.md", "Fam.md", "Out.md", "Alp.md"]);
  assert.equal(f("X.md"), f("Y.md"));
  assert.deepEqual(v.hints(v.get("X.md")!).filter((h) => h.key === "descends-from").map((h) => h.message), ["X comes from itself, through Y"]);
  assert.equal(familyColors.get("Fam.md"), "#aa3355");
  assert.equal(byPath.get("Own.md")!.color, "#aabbcc");
  assert.equal(new Set(["Root.md", "Bet.md", "Dia.md", "In.md"].map((p) => byPath.get(p)!.color)).size, 4, "each its own shade");
  assert.deepEqual(familyTree(v, "Fam.md").map((x) => `${x.depth} ${x.info.note.title}`), ["0 Root", "1 Bet", "2 Dia", "0 In"]);
  assert.equal(familyTree(v, f("X.md")).length, 2, "a loop lists both once");
});

test("hints: words, links that aren't languages, shares over 100, natives of a dead language", async () => {
  const v = await load({
    "Alp.md": lang('spoken-in: ["[mostly] within [[West]]", "[70% native] within [[West]]", "[trade] within [[Nowhere]]"]\n'), "Rite.md": lang("status: liturgical\n"),
    "Port.md": '---\ntype: city\ncoords: [60, 50]\nlanguages: ["[[Alp]] 70% native", "[[Bet]] 60%", "[[West]]", "[[Rite]] 5%", "[[Bet]] loud trade"]\n---\n',
  });
  const h = (p: string) => v.hints(v.get(p)!).map((x) => x.message).join("\n");
  assert.match(h("Alp.md"), /\[mostly\] isn't known/);
  assert.match(h("Alp.md"), /Nowhere/);
  assert.doesNotMatch(h("Alp.md"), /abundance|70%.*isn't known/);
  assert.match(h("Port.md"), /add up to 135%/);
  assert.match(h("Port.md"), /West is a region; languages expects language/);
  assert.match(h("Port.md"), /Rite has no native speakers/);
  assert.match(h("Port.md"), /"loud" isn't known/);
  assert.doesNotMatch(h("Port.md"), /should be a link/);
});

test("players: no hidden languages, no secret role, and what is left keeps its own share", async () => {
  const v = await load({
    "GM/Hush.md": lang('dialect-of: "[[Alp]]"\nspoken-in: "[majority] within [[East]]"\n'), "GM/Lair.md": region("county.geojson"),
    "Alp.md": lang('spoken-in: ["[most] within [[West]]", "[secret] within [[East]]", "[trade] within [[Lair]]"]\nspoken-in@0900: "[trade] within [[Lair]]"\n'),
    "Port.md": '---\ntype: city\ncoords: [60, 50]\nlanguages: ["[[Hush]] 40%", "[[Alp]] 35%", "[[Bet]] secret"]\nlanguages@0500: ["[[Alp]] 35%"]\nlanguages@0900: "[[Hush]] 40%"\n---\n',
  });
  const text = [...playerFiles(v, {}).files].filter(([p]) => p.endsWith(".md")).map(([p, t]) => p + t).join("\n");
  assert.doesNotMatch(text, /Hush|Lair|secret|unknown place|something/);
  const p = await playerVault(v, {});
  assert.deepEqual(p.get("Port.md")!.data.languages, ["[[Alp]] 35%"]);
  assert.deepEqual(natives(p, 60, 50, day(p, "0600"), "Port.md"), ["Alp 35"]);
  assert.deepEqual(natives(p, 60, 50, day(p, "0950"), "Port.md"), ["Bet 60"], "emptied from 900, not still what it was in 500");
  assert.deepEqual(natives(p, 80, 50), ["Bet 60"]);
  assert.deepEqual(natives(v, 80, 50), ["Bet 50", "Hush 50"]);
});

test("set-up adds what is missing to a world's own types, and changes nothing else", async () => {
  const own = "name: Tongue\nfields:\n  regions: { type: links }   # ours\n  status: { type: text }\n";
  const v = await load({ "_worldbuilder/types/language.yaml": own, "_worldbuilder/types/place.yaml": "name: Place\nfields:\n  region: { type: link }\n" });
  const ms = languageSetup(v);
  assert.deepEqual(ms.map((m) => [m.kind, "path" in m && m.path.split("/").pop()]), [["setText", "language.yaml"], ["create", "script.yaml"], ["setText", "place.yaml"]]);
  assert.ok((await v.apply("Set up", ms)).ok);
  assert.ok(v.fileText("_worldbuilder/types/language.yaml")!.startsWith(own.trimEnd().replace("   #", " #")));
  assert.deepEqual([v.schemas.field("language", "status")!.type, v.schemas.field("language", "spoken-in")!.type, v.schemas.field("city", "languages")!.type], ["text", "where", "links"]);
  assert.deepEqual(languageSetup(v), []);
});

test("sample world: Thessans driven out of Port Salen in the war, and back with the treaty", async () => {
  const v = new Vault(new NodeFileService(SAMPLE)); await v.load();
  const salen = (y: string) => natives(v, 640, 1560, day(v, y), "Places/Port Salen.md").map((x) => x.split(" ")[0]);
  assert.deepEqual([salen("1030"), salen("1037"), salen("1040")], [["Aldic", "Thessan", "Salen"], ["Aldic", "Salen"], ["Aldic", "Thessan", "Salen"]]);
  const top = (x: number, y: number, t: string) => natives(v, x, y, day(v, t))[0]?.split(" ").slice(0, -1).join(" ");
  assert.deepEqual([top(1300, 1350, "0650"), top(1300, 1350, "1040"), top(3220, 1250, "1040")], ["Old Aldic", "Aldic", "Thessan"]);
  assert.ok(speechCells(v, "world", day(v, "1040"), "trade").length > 0);
  for (const n of v.notes.values()) if (n.path.startsWith("Languages/") || n.path.endsWith("Port Salen.md") || n.path.endsWith("Lampblack.md")) assert.deepEqual(v.hints(n).map((h) => `${n.path}: ${h.message}`), []);
  const { byPath } = languageIndex(v);
  assert.equal(byPath.get("Languages/Salen Cant.md")!.family, "Languages/Erathic languages.md");
  const files = playerFiles(v, {}).files;
  assert.ok(![...files.values()].some((t) => t.includes("Lampblack")));
});
