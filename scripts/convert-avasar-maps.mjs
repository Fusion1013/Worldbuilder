/**
 * Step 9 of the Avasar conversion (docs/AVASAR-CONVERSION.md): maps and places, a first pass.
 * Run through `node scripts/convert-avasar.mjs maps`. Dry run unless `apply`.
 *
 * World space `world` in km, laid out on TurochanSaxum.jpg (60 km hexes, 354 px across). The other
 * maps are fitted to it by shared features (see FIT below), so their placement is approximate and
 * meant to be refined in the app by calibrating each image. Places are read off the maps by eye
 * (±5 km on Turochan/Saxum and Ohkyr, more elsewhere) and can be dragged in the app.
 *
 * - Map notes in `Maps/`, one per map image, with `bounds` in world km (city maps in metres).
 * - City-map spaces (`havdal`, `kvistrfjord`, `stenholt`) in `_worldbuilder/config.yaml`.
 * - `coords` on the cities and towns whose names are on a map. Existing coords are never changed.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseNote, planInsert, applyEdit } from "../packages/core/src/frontmatter.ts";

/** Where the Turochan/Saxum map's top-left corner sits in the world (km). Everything else follows. */
const ORIGIN = [350, 550];
const KM_PER_HEX = 60, HEX_PX = 354;

/**
 * Each map: its image (full size), km per full-size pixel, and the world position of its top-left corner.
 * `shown` is the scale of the reduced copy the places were read from (full px = shown px × shown).
 */
const ts = { image: "TurochanSaxum.jpg", w: 6144, h: 4608, kmpx: KM_PER_HEX / HEX_PX, shown: 6144 / 1800 };
ts.tl = ORIGIN;
const tsAt = ([x, y]) => [ts.tl[0] + x * ts.shown * ts.kmpx, ts.tl[1] + y * ts.shown * ts.kmpx];

// Ohkyr v3 (1920 px shown at full size): its west edge abuts Turochan/Saxum's east edge, and the coast
// that leaves Saxum's map at 1040 km east, ~480 km south of its top enters Ohkyr's at 390 px down.
const ok = { image: "OhkyrDominionV3.png", w: 1920, h: 1080, kmpx: 0.42, shown: 1 };
ok.tl = [ts.tl[0] + ts.w * ts.kmpx, ts.tl[1] + 832 * ts.shown * ts.kmpx - 390 * ok.kmpx];
const okAt = ([x, y]) => [ok.tl[0] + x * ok.kmpx, ok.tl[1] + y * ok.kmpx];

// Separi: Akmé's south-west coast is Ohkyr's forested top-right corner. Ohkyr (1840, 390) = Separi shown (370, 1010).
const sp = { image: "SepariMap.jpg", w: 3072, h: 4096, kmpx: 0.30, shown: 3072 / 1200 };
{ const a = okAt([1840, 390]); sp.tl = [a[0] - 370 * sp.shown * sp.kmpx, a[1] - 1010 * sp.shown * sp.kmpx]; }
const spAt = ([x, y]) => [sp.tl[0] + x * sp.shown * sp.kmpx, sp.tl[1] + y * sp.shown * sp.kmpx];

// So'Dar: the island in its top-left corner is Virston's island off Turochan. East coast: Turochan shown (560, 1450) = So'Dar shown (110, 120).
const sd = { image: "SoDarEmpire.jpg", w: 1536, h: 2048, kmpx: 0.54, shown: 1536 / 1100 };
{ const a = tsAt([560, 1450]); sd.tl = [a[0] - 110 * sd.shown * sd.kmpx, a[1] - 120 * sd.shown * sd.kmpx]; }
const sdAt = ([x, y]) => [sd.tl[0] + x * sd.shown * sd.kmpx, sd.tl[1] + y * sd.shown * sd.kmpx];

// The Elisus/Separi overview, stretched so that Velus (the crater, full px 500, 650) and Drufali (1344, 717) land on the regional maps.
const ov = { image: "SepariElisus.jpg", w: 2048, h: 1536 };
{
  const v = tsAt([762, 840]), d = spAt([300, 1245]);
  const s = Math.hypot(d[0] - v[0], d[1] - v[1]) / Math.hypot(1344 - 500, 717 - 650);
  ov.kmpx = s; ov.tl = [v[0] - 500 * s, v[1] - 650 * s];
}

const MAPS = [
  { note: "Elisus and Separi", m: ov, kind: "world", text: "The overview of Elisus and Separi. It is older than the regional maps and drawn differently, so it is stretched to fit them (on Velus and Drufali). Coastlines will not line up exactly." },
  { note: "Turochan and Saxum", m: ts, kind: "region", text: "Turochan Kingdom and the Saxum Sovereignty. The hex grid sets the world's scale: one hex is 60 km across." },
  { note: "Ohkyr Dominion", m: ok, kind: "region", text: "The Ohkyr Dominion (version 3). Placed east of the Turochan and Saxum map, where Saxum's coast continues; about ±25% in scale." },
  { note: "Separi", m: sp, kind: "region", text: "Separi: the Akmé Hegemony, the Raazhan Dominion, the Osirion Emirate and Drufali. Placed on Akmé's south-west coast as the Ohkyr map shows it." },
  { note: "So'Dar Empire", m: sd, kind: "region", text: "The So'Dar Empire and Preᴙ. Placed on Virston's island, which shows in both maps; the least certain of the regional maps." },
];

const CITY_SPACES = [
  { id: "havdal", note: "Havdal - City map", image: "havdal.png", anchor: "Havdal, City of Pearls", size: [4314 * 0.54, 3888 * 0.54], text: "Havdal's city map, in metres (from its 0–500 m scale bar)." },
  { id: "kvistrfjord", note: "Kvistrfjord - Town map", image: "kvistrfjord.png", anchor: "Kvistrfjord", size: [4095 * 0.08, 4095 * 0.08], text: "Kvistrfjord's town map, in metres. The scale is a guess from house sizes." },
  { id: "stenholt", note: "Stenholt - Town map", image: "stenholt.png", anchor: "Stenholt, Town of Iron", size: [4095 * 0.08, 4095 * 0.08], text: "Stenholt's town map, in metres. The scale is a guess from house sizes." },
];

/** Notes and where their name is on a map (shown px). */
const PLACES = [
  ["Major Locations/Elisus/Turochan Kingdom/Cities/Velus.md", tsAt, [762, 840]],
  ["Major Locations/Elisus/Turochan Kingdom/Cities/Nyrif.md", tsAt, [1072, 731]],
  ["Major Locations/Elisus/Saxum Sovereignty/Cities/Gulstad, City of Gold.md", tsAt, [1490, 873]],
  ["Major Locations/Elisus/Saxum Sovereignty/Cities/Havdal, City of Pearls.md", tsAt, [1493, 775]],
  ["Major Locations/Elisus/Saxum Sovereignty/Cities/Fjellfot, City of Rock.md", tsAt, [1395, 812]],
  ["Major Locations/Elisus/Saxum Sovereignty/Cities/Odverg, City of Metal.md", tsAt, [1348, 951]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Velmira, City of Watchful Waters.md", okAt, [640, 690]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Seyvarin.md", okAt, [770, 650]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Halzarin.md", okAt, [1070, 675]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Chalayan, The city of a Thousand Rivers.md", okAt, [1255, 712]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Meztara.md", okAt, [1325, 775]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Deyruk.md", okAt, [1515, 912]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Kesiyra.md", okAt, [1170, 380]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Gelthurun, Eye of the North.md", okAt, [1295, 415]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Sarhuna.md", okAt, [242, 510]],
  ["Major Locations/Elisus/Ohkyr Dominion/Cities/Uskedram.md", okAt, [246, 636]],
  ["Major Locations/Elisus/Ohkyr Dominion/Towns/Halimeth.md", okAt, [1105, 137]],
  ["Major Locations/Elisus/So'Dar Empire/Cities/Dawnfrei.md", sdAt, [316, 212]],
  ["Major Locations/Elisus/Preᴙ/Cities/Wrᴎgord.md", sdAt, [690, 566]],
  ["Major Locations/Elisus/So'Dar Empire/Cities/Starfall's Crest.md", sdAt, [533, 768]],
  ["Major Locations/Elisus/So'Dar Empire/Cities/Kou'Thar.md", sdAt, [209, 1018]],
  ["Major Locations/Elisus/So'Dar Empire/Cities/Capital City of Iglice - old.md", sdAt, [533, 1078]],
  ["Major Locations/Elisus/So'Dar Empire/Cities/Forton.md", sdAt, [881, 1132]],
];

const r1 = (n) => Math.round(n * 10) / 10;
const bounds = (m) => [[r1(m.tl[0]), r1(m.tl[1])], [r1(m.tl[0] + m.w * m.kmpx), r1(m.tl[1] + m.h * m.kmpx)]];
const yamlPair = ([[a, b], [c, d]]) => `[[${a}, ${b}], [${c}, ${d}]]`;

export async function runMaps({ vault, apply, report }) {
  const writes = [], log = [], coords = new Map();

  // map notes
  for (const { note, m, kind, text } of MAPS) {
    const rel = `Maps/${note}.md`;
    if (existsSync(join(vault, rel))) { log.push(`${rel}: exists, left alone`); continue; }
    const b = bounds(m);
    writes.push({ rel, text: `---\ntype: map\nspace: world\nimage: "[[${m.image}]]"\nbounds: ${yamlPair(b)}\nmap-kind: ${kind}\n---\n# ${note}\n\n${text}\n` });
    log.push(`${rel}: new map, ${m.image} at ${yamlPair(b)} km (${r1(b[1][0] - b[0][0])} × ${r1(b[1][1] - b[0][1])} km)`);
  }
  for (const c of CITY_SPACES) {
    const rel = `Maps/${c.note}.md`;
    if (existsSync(join(vault, rel))) { log.push(`${rel}: exists, left alone`); continue; }
    const b = [[0, 0], [Math.round(c.size[0]), Math.round(c.size[1])]];
    writes.push({ rel, text: `---\ntype: map\nspace: ${c.id}\nimage: "[[${c.image}]]"\nbounds: ${yamlPair(b)}\nmap-kind: city\n---\n# ${c.note}\n\n${c.text} Anchored to [[${c.anchor}]].\n` });
    log.push(`${rel}: new map in space ${c.id}, ${b[1][0]} × ${b[1][1]} m`);
  }

  // coords
  for (const [rel, at, px] of PLACES) {
    const abs = join(vault, rel);
    if (!existsSync(abs)) { log.push(`${rel}: missing, skipped`); continue; }
    const text = readFileSync(abs, "utf8");
    const p = parseNote(text);
    const xy = at(px).map(r1);
    coords.set(rel, xy);
    if ("coords" in p.data) { log.push(`${rel}: has coords, left alone`); continue; }
    const after = "region" in p.data ? "region" : "type";
    writes.push({ rel, text: applyEdit(text, p, planInsert(p, "coords", xy, after)).text });
    log.push(`${rel}: coords [${xy.join(", ")}]`);
  }

  // config: city-map spaces under `spaces:`, anchored to their notes (Havdal's with its extent on the world)
  {
    const rel = "_worldbuilder/config.yaml";
    const text = readFileSync(join(vault, rel), "utf8");
    const nl = text.includes("\r\n") ? "\r\n" : "\n";
    const add = [];
    for (const c of CITY_SPACES) {
      if (new RegExp(`^  ${c.id}:`, "m").test(text)) continue;
      add.push(`  ${c.id}:`, "    units: m", "    parent: world", `    anchor: "[[${c.anchor}]]"`);
      const at = coords.get(PLACES.find(([r]) => r.endsWith(`/${c.anchor}.md`))?.[0]);
      if (at) {
        const hw = c.size[0] / 2000, hh = c.size[1] / 2000;
        add.push(`    # ${r1(c.size[0] / 1000)} km × ${r1(c.size[1] / 1000)} km around ${c.anchor.split(",")[0]} on the world map`,
          `    extent: [[${r1(at[0] - hw)}, ${r1(at[1] - hh)}], [${r1(at[0] + hw)}, ${r1(at[1] + hh)}]]`);
      }
      add.push(`    bounds: [[0, 0], [${Math.round(c.size[0])}, ${Math.round(c.size[1])}]]`);
    }
    if (add.length) {
      if (!/^spaces:\s*$/m.test(text)) throw new Error("config.yaml has no spaces: block");
      writes.push({ rel, text: text.replace(/\s*$/, "") + nl + add.join(nl) + nl });
      log.push(`${rel}: spaces ${CITY_SPACES.map((c) => c.id).join(", ")}`);
    }
  }

  if (apply) {
    for (const w of writes) { const abs = join(vault, w.rel); mkdirSync(join(abs, ".."), { recursive: true }); writeFileSync(abs, w.text); }
    console.log(`maps: wrote ${writes.length} files`);
    return 0;
  }
  const d = (a, b) => { const p = coords.get(PLACES.find(([r]) => r.includes(a))[0]), q = coords.get(PLACES.find(([r]) => r.includes(b))[0]); return Math.round(Math.hypot(p[0] - q[0], p[1] - q[1])); };
  const pairs = [["Gulstad", "Havdal"], ["Velus", "Gulstad"], ["Velus", "Nyrif"], ["Velmira", "Chalayan"], ["Chalayan", "Deyruk"], ["Gulstad", "Velmira"], ["Starfall", "Iglice"], ["Wrᴎgord", "Iglice"], ["Velus", "Dawnfrei"], ["Gulstad", "Wrᴎgord"]];
  const dist = pairs.map(([a, b]) => `- ${a} → ${b}: ${d(a, b)} km`);
  if (report) writeFileSync(report, ["# Avasar step 9 (maps and places) — dry run", "", `Overview scale: ${r1(ov.kmpx * 1000) / 1000} km per px.`, "", "## Distances that result", "", ...dist, "", "## Every change", "", ...log.map((l) => `- ${l}`), ""].join("\n"));
  console.log(`maps (dry run): ${writes.length} files; overview ${ov.kmpx.toFixed(3)} km/px`);
  for (const l of [...log, ...dist]) console.log("  " + l);
  return 0;
}
