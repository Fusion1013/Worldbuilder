#!/usr/bin/env node
/**
 * Writes a sample vault.
 *   node scripts/make-sample-vault.mjs                       -> examples/Erathis (hand-written world + generated map image)
 *   node scripts/make-sample-vault.mjs --stress 10000 DIR    -> DIR with 10,000 generated notes (for performance checks)
 * Add --force to replace a folder that already has files in it.
 * Deterministic: the same command always writes the same files.
 */
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { STARTER_SCHEMAS } from "../packages/core/src/schema.ts";
import { addItem, difference, newArt, paintArea, parseScenario, polyArea, simplify, STARTER_ENVIRONMENT, union, writeArt, writeScenario, writeShapeFile } from "../packages/core/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const force = process.argv.includes("--force");
const args = process.argv.slice(2).filter((a) => a !== "--force");

/** Start from an empty folder, but never wipe one with content unless asked (it may hold your own edits). */
function fresh(root) {
  if (existsSync(root) && readdirSync(root).length) {
    if (!force) { console.error(`${root} isn't empty. Re-run with --force to replace it.`); process.exit(1); }
    // empty it but keep the folder itself, so a running app's file watcher keeps working
    for (const e of readdirSync(root)) rmSync(join(root, e), { recursive: true, force: true });
  }
}

// ---------- terrain (value noise) ----------
const W = 4000, H = 3000;           // world size in km (the space's units)
const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) ^ 0x5bd1e995; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const smooth = (t) => t * t * (3 - 2 * t);
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = smooth(x - xi), yf = smooth(y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}
function height(x, y) {   // x, y in km
  let h = 0, amp = 1, f = 1 / 700;
  for (let o = 0; o < 6; o++) { h += amp * noise(x * f + o * 17.3, y * f - o * 9.1); amp *= 0.5; f *= 2; }
  h /= 1.97;
  // two landmasses: west continent and an eastern island chain
  const m1 = 1 - Math.hypot((x - 1500) / 1500, (y - 1500) / 1150);
  const m2 = 1 - Math.hypot((x - 3250) / 520, (y - 1300) / 900);
  let v = h * 0.85 + Math.max(m1, m2) * 0.5 - 0.2;
  // the Merrow Strait splits the eastern chain into two isles
  if (x > 2600) { const d = Math.abs(y - strait(x)); if (d < 26) v -= ((26 - d) / 26) * 0.55; }
  return v;
}
function strait(x) { return 1490 + 45 * Math.sin(x / 120); }
const SEA = 0.25;

function png(w, h, rgb) {
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let v = 0xffffffff; for (const x of b) v = crcT[(v ^ x) & 255] ^ (v >>> 8); return (v ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

function mapImage(pw, ph) {
  const rgb = Buffer.alloc(pw * ph * 3);
  const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  for (let py = 0; py < ph; py++) for (let px = 0; px < pw; px++) {
    const x = (px + 0.5) * W / pw, y = (py + 0.5) * H / ph, h = height(x, y);
    let c;
    if (h < SEA - 0.08) c = [38, 62, 89];
    else if (h < SEA) c = lerp([38, 62, 89], [70, 110, 140], (h - SEA + 0.08) / 0.08);
    else if (h < SEA + 0.02) c = [214, 200, 160];
    else if (h < 0.45) c = lerp([128, 150, 92], [96, 124, 72], (h - SEA) / 0.2);
    else if (h < 0.62) c = lerp([96, 124, 72], [128, 112, 86], (h - 0.45) / 0.17);
    else c = lerp([128, 112, 86], [235, 235, 238], Math.min(1, (h - 0.62) / 0.14));
    // parchment grain
    const g = (hash(px, py) - 0.5) * 10;
    rgb.set(c.map((v) => Math.max(0, Math.min(255, v + g))), (py * pw + px) * 3);
  }
  return png(pw, ph, rgb);
}

/** Nearest land point to (x, y), searching outward in a spiral. */
function onLand(x, y) {
  if (height(x, y) > SEA + 0.03) return [x, y];
  for (let r = 10; r < 600; r += 10) for (let a = 0; a < 360; a += 15) {
    const px = x + r * Math.cos(a * Math.PI / 180), py = y + r * Math.sin(a * Math.PI / 180);
    if (height(px, py) > SEA + 0.03) return [Math.round(px * 10) / 10, Math.round(py * 10) / 10];
  }
  return [x, y];
}

// ---------- notes ----------
function fm(props) {
  const line = ([k, v]) => {
    if (Array.isArray(v)) return v.every((x) => typeof x === "number") ? `${k}: [${v.join(", ")}]` : `${k}:\n${v.map((x) => `  - ${q(x)}`).join("\n")}`;
    return `${k}: ${q(v)}`;
  };
  // links, text with : or #, and dates ("0562" would read as a number) are quoted, as Calendarium wants
  const q = (v) => typeof v === "string" && (/^[[{]/.test(v) || /[:#@]/.test(v) || /^[\d-]+$/.test(v)) ? JSON.stringify(v) : String(v);
  return `---\n${Object.entries(props).filter(([, v]) => v !== undefined).map(line).join("\n")}\n---\n`;
}

function write(root, path, text) {
  const p = join(root, path);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
}

function erathis(root) {
  fresh(root);
  const [vx, vy] = onLand(1180, 1420);   // Varn; the city map's footprint sits on it
  const r1 = (v) => Math.round(v * 10) / 10;
  write(root, "_worldbuilder/config.yaml", `# Worldbuilder settings for this vault
default-space: world
secret-folders: [GM]
# GM-only on every note, besides schema fields marked secret (like a city's secret-agenda)
secret-properties: [gm-notes]
# time: dates are in this calendar (_worldbuilder/calendars/imperial.yaml)
default-calendar: imperial
present: "1040-04-15"
# unit symbols in battle views: fantasy, nato or custom (images in assets/units/custom/)
unit-symbols: fantasy
bookmarks:
  The Founding: "0562-01-01"
  Isra's exile: "1009-02"
  Salt War begins: "1036-05"
filters:
  big cities: "type = city and population >= 10000"
  ports: "tag:port"
  royal: "linksTo [[Queen Isra]]"
spaces:
  world:
    units: km
    # the plane this world is on, and every map inside it
    plane: "[[The Waking World]]"
    # a rough latitude for the inspector: the equator runs south of the map
    equator: 3600
    pole-distance: 4000
  varn:
    units: m
    parent: world
    anchor: "[[Varn]]"
    # Varn City covers 1 km x 1 km around Varn on the world map
    extent: [[${r1(vx - 0.5)}, ${r1(vy - 0.5)}], [${r1(vx + 0.5)}, ${r1(vy + 0.5)}]]
    bounds: [[0, 0], [1000, 1000]]
  drowned-lantern:
    units: ft
    parent: varn
    anchor: "[[The Drowned Lantern]]"
  # another plane: a space of its own, inside nothing
  emberdeep:
    units: km
    plane: "[[The Emberdeep]]"
  # the same land as Erathis, and only what differs is written down (docs/PLANES.md, 4.5)
  pale-mirror:
    plane: "[[The Pale Mirror]]"
    echo-of: world
`);
  // type schemas: the starter pack plus the types this world uses
  for (const [t, y] of Object.entries(STARTER_SCHEMAS)) write(root, `_worldbuilder/types/${t}.yaml`, y);
  const extra = {
    capital: `name: Capital\nextends: city\nicon: crown\ncolor: "#d1495b"\n`,
    town: `name: Town\nextends: city\nicon: house\ncolor: "#e9c46a"\n`,
    village: `name: Village\nextends: city\nicon: house\ncolor: "#a3b18a"\n# zoom levels count from the map's starting view: village names appear one level in\nmap:\n  marker: { size: 6 }\n  label: { show-at-zoom: 1 }\n`,
    fortress: `name: Fortress\nextends: place\nicon: castle\ncolor: "#8d99ae"\nfields:\n  garrison: { type: number }\n`,
    ruin: `name: Ruin\nextends: landmark\nicon: ruin\ncolor: "#9c6644"\n`,
    tavern: `name: Tavern\nextends: place\nicon: mug\ncolor: "#c77d3a"\nfields:\n  owner: { type: link, target: [character], relation: "run by" }\n`,
    temple: `name: Temple\nextends: place\nicon: temple\ncolor: "#90a8c3"\n`,
    market: `name: Market\nextends: place\nicon: fish\ncolor: "#5e9c8c"\n`,
    gate: `name: Gate\nextends: place\nicon: gate\ncolor: "#8d99ae"\n`,
    room: `name: Room\nextends: place\nicon: dot\ncolor: "#bfa58a"\nmap:\n  marker: { size: 8 }\n`,
  };
  for (const [t, y] of Object.entries(extra)) write(root, `_worldbuilder/types/${t}.yaml`, y);
  mkdirSync(join(root, "Assets"), { recursive: true });
  writeFileSync(join(root, "Assets/erathis.png"), mapImage(2000, 1500));
  write(root, "Templates/City.md", "---\npopulation:\nregion:\nsize:\n---\n# {{title}}\n\n## History\n\n## Notable places\n");

  const box = (b) => `[[${b[0][0]}, ${b[0][1]}], [${b[1][0]}, ${b[1][1]}]]`;
  const mapNote = (props, body) => fm(props).replace(/"(\[\[\d[^"]*\]\])"/g, "$1") + body;
  write(root, "Maps/Erathis.md", mapNote({ type: "map", space: "world", image: "[[erathis.png]]", bounds: box([[0, 0], [4000, 3000]]), "map-kind": "world" },
    "# Erathis\n\nThe known world: the Aldor heartland in the west and the Thessan isles in the east. Distances in km.\n\nDouble-click [[Varn]] (it has a gold ring) to open the city map.\n"));
  write(root, "Maps/Erathis - Trade.md", mapNote({ type: "map", space: "world", image: "[[erathis.png]]", bounds: box([[0, 0], [4000, 3000]]), "map-kind": "world", "default-filter": "type = city or tag:port" },
    "# Erathis - Trade\n\nThe same world, showing only cities and ports. A second map of the space `world`: places are shared, the filter differs.\n"));
  write(root, "Maps/The Marches - Region map.md", mapNote({ type: "map", space: "world", image: "[[erathis.png]]", bounds: box([[0, 0], [4000, 3000]]), view: box([[350, 450], [1250, 1850]]), "map-kind": "region" },
    "# The Marches - Region map\n\nRegional map of [[The Marches]]: the world space, opened on the west.\n"));
  write(root, "Maps/Varn City.md", mapNote({ type: "map", space: "varn", "map-kind": "city", bounds: box([[0, 0], [1000, 1000]]), grid: "square", "grid-size": 50 },
    "# Varn City\n\nStreet map of [[Varn]] in metres, on a 50 m grid. No image yet.\n"));
  write(root, "Maps/The Drowned Lantern - Floor plan.md", mapNote({ type: "map", space: "drowned-lantern", "map-kind": "building", bounds: box([[0, 0], [60, 40]]), grid: "square", "grid-size": 5 },
    "# The Drowned Lantern - Floor plan\n\nGround floor of [[The Drowned Lantern]], 5 ft squares.\n"));

  writeCalendars(root);
  // when each place was founded (and lost), so the map changes over 500 years
  const founded = { Varn: "0562-01-01", Greyford: "0640", "Kestrel Hold": "0702", Duskmere: "0755", "Port Salen": "0681-03", Ostry: "0810", Brannock: "0860",
    "The Old Tower": "0548", Thessa: "0598", "Coral Reach": "0720", Saltcliff: "0901", "Mount Ember": undefined, "Smugglers' Cove": "1012" };
  const history = {
    Varn: { "population@0562": 800, "population@0700": 12000, "population@0900": 46000, "population@1030": 84000, "ruler@0562": "[[Aldric the Founder]]", "ruler@0601": "[[House Aldor]]", "ruler@0790": "[[King Odran]]", "ruler@1012-01-20": "[[Queen Isra]]" },
    Greyford: { "population@0640": 300, "population@0800": 6000, "population@1036": 24000, "population@1039": 17000 },
    "Port Salen": { "region@0681": "[[Aldor]]", "region@1039-08-20": "[[The Marches]]", "population@0681": 500, "population@0900": 9000, "population@1038-06": 26000, "population@1039-09": 18000, "ruler@0681": "[[House Aldor]]", "ruler@1039-08-20": "[[The Silver Concord]]" },
    Thessa: { "population@0598": 2000, "population@0850": 30000, "population@1030": 52000, "ruler@0598": "[[The Silver Concord]]", "ruler@1021": "[[Doge Merrow]]" },
    Duskmere: { "population@0755": 200, "population@0950": 2500, "population@1030": 4200 },
    "Kestrel Hold": { "garrison@0702": 120, "garrison@1036": 1600, "garrison@1039": 400 },
  };
  const places = [
    ["Varn", "capital", vx, vy, { region: "[[Aldor]]", population: 84000, ruler: "[[Queen Isra]]", size: "metropolis", tags: ["major", "port"], "secret-agenda": "The harbour watch is paid by the smugglers", "gm-notes": "The party owes the harbourmaster a favour" }, "Capital of [[Aldor]] and seat of [[Queen Isra]]. River trade comes down from [[Greyford]] and [[Kestrel Hold]]."],
    ["Greyford", "city", 1460, 1180, { region: "[[Aldor]]", population: 17000, size: "city", allies: ["[[Varn]]"] }, "Ford town on the Grey. Grain for [[Varn]]."],
    ["Kestrel Hold", "fortress", 1020, 900, { region: "[[Aldor]]", garrison: 400 }, "Mountain fortress guarding the northern pass toward [[Duskmere]]."],
    ["Duskmere", "town", 760, 700, { region: "[[The Marches]]", population: 4200 }, "Fen town. Smugglers trade with [[Port Salen]]."],
    ["Port Salen", "city", 640, 1560, { region: "[[The Marches]]", population: 18000, tags: ["port"] }, "Western harbour. Ships sail to [[Thessa]] and back."],
    ["Ostry", "village", 1320, 1700, { region: "[[Aldor]]" }, "Vineyards south of [[Varn]]."],
    ["Brannock", "town", 1700, 1600, { region: "[[Aldor]]", population: 6100 }, "Iron mines. Road east to [[Greyford]]."],
    ["The Old Tower", "ruin", 1880, 980, {}, "Ruined watchtower from the First Empire. Said to be connected to [[Kestrel Hold]] by tunnels."],
    ["Thessa", "capital", 3220, 1250, { region: "[[Thessan Isles]]", population: 52000, ruler: "[[Doge Merrow]]", allies: ["[[Coral Reach]]", "[[Port Salen]]"], tags: ["major", "port"] }, "Island republic. Rival of [[Varn]] at sea; trades with [[Port Salen]]."],
    ["Coral Reach", "town", 3400, 1700, { region: "[[Thessan Isles]]", population: 3000, tags: ["port"] }, "Pearl divers. Ferries to [[Thessa]]."],
    ["Saltcliff", "village", 3050, 860, { region: "[[Thessan Isles]]" }, "Lighthouse village north of [[Thessa]]."],
    ["Mount Ember", "landmark", 1250, 1100, {}, "Dormant volcano between [[Varn]] and [[Kestrel Hold]]."],
    ["Smugglers' Cove", "landmark", 700, 820, { secret: true, "revealed-in": "[[Session 3]]" }, "Hidden landing used by the [[Duskmere]] smugglers. The party found it in Session 3."],
    ["Aldor", "region", 1300, 1350, { ruler: "[[Queen Isra]]" }, "The heartland kingdom. Capital: [[Varn]]."],
    ["The Marches", "region", 720, 1150, {}, "Lawless western borderlands between [[Aldor]] and the sea."],
    ["Thessan Isles", "region", 3250, 1300, { ruler: "[[Doge Merrow]]" }, "Island chain ruled from [[Thessa]]."],
  ];
  for (const [name, type, x, y, extra2, body] of places) {
    const [lx, ly] = type === "region" || name === "Varn" ? [x, y] : onLand(x, y);
    const { tags, ...rest } = extra2;
    write(root, `Places/${name}.md`, fm({ type, space: "world", coords: [lx, ly], "fc-date": founded[name], ...rest, ...history[name], tags }) + `# ${name}\n\n${body}\n`);
  }
  const where = Object.fromEntries(places.map(([name, type, x, y]) => [name, type === "region" || name === "Varn" ? [x, y] : onLand(x, y)]));
  const historyCount = writeHistory(root, where);

  // inside Varn (space "varn", metres)
  const varnPlaces = [
    ["Palace of Varn", "landmark", 520, 300, {}, "Seat of [[Queen Isra]]."],
    ["The Drowned Lantern", "tavern", 260, 640, { owner: "[[Old Hesk]]" }, "Dockside tavern. The harbour master drinks here. Double-click it on the city map to open the floor plan."],
    ["Temple of the Tides", "temple", 700, 520, {}, "Largest temple in [[Varn]]."],
    ["Fishmarket", "market", 330, 760, {}, "Loud, early, smelly."],
    ["North Gate", "gate", 540, 60, {}, "Road to [[Kestrel Hold]]."],
  ];
  for (const [name, type, x, y, extra2, body] of varnPlaces)
    write(root, `Places/Varn/${name}.md`, fm({ type, space: "varn", coords: [x, y], ...extra2 }) + `# ${name}\n\n${body}\n`);

  // inside the Drowned Lantern (space "drowned-lantern", feet)
  const rooms = [
    ["Taproom", 20, 18, {}, "Long room with the bar along the north wall."],
    ["Kitchen", 48, 10, {}, "Hot and smoky."],
    ["Cellar Door", 52, 32, {}, "Trapdoor to the cellars."],
    ["Back Room", 8, 32, { secret: true }, "Where the smugglers meet [[Old Hesk]]. GM only."],
  ];
  for (const [name, x, y, extra2, body] of rooms)
    write(root, `Places/Varn/Drowned Lantern/${name}.md`, fm({ type: "room", space: "drowned-lantern", coords: [x, y], ...extra2 }) + `# ${name}\n\n${body}\n`);

  write(root, "People/Queen Isra.md", fm({ type: "character", "fc-date": "0985-02-11", aliases: ["The Tide Queen"], home: "[[Palace of Varn]]", faction: "[[House Aldor]]" }) +
    "# Queen Isra\n\nRuler of [[Aldor]] from [[Varn]]. Distrusts [[Doge Merrow]].\n\n> [!secret] GM only\n> She is secretly funding the smugglers of [[Duskmere]].\n\n> [!secret] Revealed in [[Session 5]]\n> She has a twin in [[Thessa]], raised by the Concord.\n\n%% Plan: the twin turns up at the treaty. %%\n");
  write(root, "People/Doge Merrow.md", fm({ type: "character", "fc-date": "0990", home: "[[Thessa]]", faction: "[[The Silver Concord]]" }) +
    "# Doge Merrow\n\nElected ruler of [[Thessa]].\n");
  write(root, "People/Old Hesk.md", fm({ type: "character", home: "[[The Drowned Lantern]]" }) + "# Old Hesk\n\nRuns [[The Drowned Lantern]]. Knows everyone on the docks.\n");
  write(root, "Factions/House Aldor.md", fm({ type: "faction", "fc-date": "0562-01-01", leader: "[[Queen Isra]]", enemies: ["[[The Silver Concord]]"] }) + "# House Aldor\n\nRoyal house of [[Aldor]]. Members: [[Queen Isra]].\n");
  write(root, "Factions/The Silver Concord.md", fm({ type: "faction", "fc-date": "0598", leader: "[[Doge Merrow]]" }) + "# The Silver Concord\n\nMerchant league of [[Thessa]] and [[Coral Reach]].\n");
  write(root, "GM/Smuggling Ring.md", fm({ type: "faction", leader: "[[Old Hesk]]" }) +
    "# Smuggling Ring\n\nEverything in the GM folder is GM-only (see `secret-folders` in the config). Runs goods from [[Smugglers' Cove]] through [[Duskmere]] to [[Port Salen]], funded by [[Queen Isra]].\n");
  write(root, "Welcome.md", "# Welcome to Erathis\n\nA small sample world for Worldbuilder. Open this folder in Obsidian too: both apps edit the same files.\n\n- Start at [[Varn]] or the [[Erathis]] map. Double-click Varn to drill into [[Varn City]], then the Drowned Lantern.\n- Places have `type`, `space` and `coords` properties. Types are described in `_worldbuilder/types/`.\n- Try the filter box: `population >= 10000`, `tag:port`, `region = [[Aldor]]`.\n- Press play on the time bar under the map: 500 years of Erathis go by. Open the Timeline view to see it all at once.\n\n## Recent history\n\n```dataview\nTABLE fc-date AS \"When\", at AS \"Where\"\nFROM \"History\"\nWHERE fc-date >= \"1036\"\nSORT fc-date ASC\n```\n");
  const geoCount = geography(root, where);
  const envCount = environment(root, where) + distributions(root, where);
  const battleCount = battles(root, where);
  return 5 + places.length + varnPlaces.length + rooms.length + 8 + historyCount + geoCount + envCount + battleCount;
}

// ---------- environment (Phase 7a): land, water, islands, biomes and geology as zone notes ----------

function environment(root, where) {
  let count = 0;
  const note = (path, props, body) => { write(root, path, fm(props) + body); count++; };
  const area = (name, polys) => { write(root, `Places/Environment/${name}.geojson`, shapeFile(polys)); return `[[${name}.geojson]]`; };
  write(root, "_worldbuilder/environment.yaml", STARTER_ENVIRONMENT.replace("\ncombine-default:", '  # what comes through near a portal: one value for each plane (docs/PLANES.md, 4.6)\n  planar-bleed: { type: enum, values: [waking-world, emberdeep, stillwater, pale-mirror, long-sleep], multi: true }\n  planar-strength: { type: number, range: [0, 10], combine: max }\n\ncombine-default:'));
  const C = 20, tol = 15, min = 4000;
  const north = (x, y) => x >= 2600 && isLand(x, y) && y < strait(x);
  const south = (x, y) => x >= 2600 && isLand(x, y) && y >= strait(x);
  const west = (x, y) => x < 2600 && isLand(x, y);
  const continent = areaOf(west, C, tol, min), thessa = areaOf(north, C, tol, min), merrow = areaOf(south, C, tol, min);
  // land and water: marked by notes, never read from the map art
  note("Places/Environment/The Western Continent.md", { type: "landmass", space: "world", shape: area("the-western-continent", continent) },
    "# The Western Continent\n\nThe mainland: [[Aldor]] and [[The Marches]].\n");
  note("Places/Environment/Isle of Thessa.md", { type: "island", space: "world", shape: area("isle-of-thessa", thessa), "part-of": "[[Thessan Isles]]" },
    "# Isle of Thessa\n\nThe northern isle, with [[Thessa]] and [[Saltcliff]].\n");
  note("Places/Environment/Isle of Merrow.md", { type: "island", space: "world", shape: area("isle-of-merrow", merrow), "part-of": "[[Thessan Isles]]" },
    "# Isle of Merrow\n\nThe southern isle across the Merrow Strait, with [[Coral Reach]]. Jungle covered it until [[The Ember Fires]].\n");
  const land = union([continent, thessa, merrow]);
  const box = (x0, x1) => [[[[x0, 0], [x1, 0], [x1, H], [x0, H]]]];
  const round = (mp) => mp.map((poly) => poly.map((r) => r.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])));
  note("Places/Environment/The Western Ocean.md", { type: "water-body", "water-kind": "sea", space: "world", shape: area("the-western-ocean", round(difference(box(0, 2300), land))) },
    "# The Western Ocean\n");
  note("Places/Environment/Sea of Thessa.md", { type: "water-body", "water-kind": "sea", space: "world", shape: area("sea-of-thessa", round(difference(box(2300, W), land))) },
    "# Sea of Thessa\n\nIncludes the Merrow Strait between the two isles.\n");
  // biomes: the jungle that burned, a forest copied from the atlas art, the fens
  note("Places/Environment/Emberwood.md", { type: "biome", space: "world", shape: area("emberwood", areaOf((x, y) => south(x, y) && height(x, y) > SEA + 0.03, C, tol, 3000, 2)),
    biome: "tropical-jungle", climate: "tropical", "fc-end": "1020-07" }, "# Emberwood\n\nDense jungle on the [[Isle of Merrow]], until [[The Ember Fires]] burned it in 1020.\n");
  const forestArt = (x, y) => { const h = height(x, y); return x < 2600 && h > SEA + 0.04 && h <= 0.42 && noise(x / 180 + 40, y / 180) > 0.56; };
  note("Places/Environment/The Greywood.md", { type: "biome", space: "world", shape: area("the-greywood", areaOf(forestArt, C, tol, 3000, 2)), biome: "broadleaf" },
    "# The Greywood\n\nThe broadleaf forests of the mainland. Its outline was copied once from the forest painted on the Atlas.\n");
  const [dx, dy] = where.Duskmere;
  note("Places/Environment/Duskmere Fens.md", { type: "biome", space: "world", shape: area("duskmere-fens", areaOf((x, y) => west(x, y) && Math.hypot(x - dx, y - dy) < 95, C, tol, 1000, 2)),
    biome: "fen", terrain: "marsh" }, "# Duskmere Fens\n\nReed beds and black water around [[Duskmere]].\n");
  note("Places/Environment/The Kestrel Heights.md", { type: "zone", space: "world", shape: area("the-kestrel-heights", areaOf((x, y) => west(x, y) && height(x, y) > 0.47, C, tol, 3000, 2)),
    "env-terrain": "hills" }, "# The Kestrel Heights\n\nThe hill country of the mainland. A plain zone: it provides `env-terrain` without a schema.\n");
  const [ex, ey] = where["Mount Ember"];
  note("Places/Environment/The Ember Caldera.md", { type: "geology", space: "world", shape: area("the-ember-caldera", areaOf((x, y) => Math.hypot(x - ex, y - ey) < 55, 10, 6, 500)),
    geology: "basalt", "env-terrain": "mountains", "env-magic": 6 }, "# The Ember Caldera\n\nBlack basalt around [[Mount Ember]]. Its `magic` is a secret attribute: the GM sees it, players never do.\n");
  // GM-only: a ley line under Merrow
  const [cx, cy] = where["Coral Reach"];
  // planes and portals (PLANES.md): one always open, one at the full moon and sealed during the war
  write(root, "Maps/The Emberdeep - Map.md", "---\ntype: map\nspace: emberdeep\nmap-kind: region\nbounds: [[0, 0], [600, 400]]\n---\n" +
    "# The Emberdeep - Map\n\nThe part of [[The Emberdeep]] anyone has walked. [[Caldera Rift]] comes out in the west.\n");
  note("Places/Cinderhold.md", { type: "town", space: "emberdeep", coords: [205, 170] },
    "# Cinderhold\n\nA camp of black glass in [[The Emberdeep]], two days from [[Caldera Rift]].\n");
  note("Cosmology/The Waking World.md", { type: "plane", kind: "material" },
    "# The Waking World\n\nThe plane [[Erathis]] is on. `config.yaml` says so, for the world's space and the maps inside it.\n");
  note("Cosmology/The Pale Mirror.md", { type: "plane", kind: "material", echoes: "[[The Waking World]]" },
    "# The Pale Mirror\n\nThe same land without its people. Nobody has found the way in.\n");
  write(root, "Maps/The Pale Mirror - Map.md", "---\ntype: map\nspace: pale-mirror\nmap-kind: region\n---\n" +
    "# The Pale Mirror - Map\n\nThe land of [[Erathis]], without its towns. [[The Grey]] doesn't run here, and [[The Still Tower]] stands where no one built it.\n");
  note("Places/The Grey (The Pale Mirror).md", { type: "river", space: "pale-mirror", replaces: "[[The Grey]]" },
    "# The Grey (The Pale Mirror)\n\n[[The Grey]] isn't here. Its bed is dry sand.\n");
  note("Places/The Still Tower.md", { type: "landmark", space: "pale-mirror", coords: [1400, 900] },
    "# The Still Tower\n\nA tower in [[The Pale Mirror]] with no door. Nothing stands there in the waking world.\n");
  note("Cosmology/The Stillwater.md", { type: "plane", kind: "inner", touches: ["[[The Emberdeep]]"] },
    "# The Stillwater\n\nA sea with no far shore. Where it meets [[The Emberdeep]] there is only steam.\n");
  note("Cosmology/The Long Sleep.md", { type: "plane", kind: "transitive", encompasses: ["[[The Emberdeep]]", "[[The Stillwater]]"] },
    "# The Long Sleep\n\nDreams pass through it on their way to the inner planes.\n");
  write(root, "Boards/Cosmology.md", fm({ type: "board", scope: "type = plane", isolated: true, placeholders: false, card: "card", layout: "rings",
    "ring-by": "kind", "ring-order": ["material", "inner", "transitive", "outer", "bubble", "minor"], "ring-beside": ["inside", "plane"] }) +
    "# Cosmology\n\nThe planes, and what joins them at the time cursor. The way to [[The Emberdeep]] is always open. The one to [[The Stillwater]] opens with the full moon, at [[The Moon Gate]].\n");
  note("Cosmology/The Emberdeep.md", { type: "plane", kind: "inner" },
    "# The Emberdeep\n\nA plane of slow fire under the world. Its portals are listed with whether they are open now.\n");
  note("Places/Caldera Rift.md", { type: "portal", kind: "rift", coords: [1262, 1088], region: "[[Aldor]]", "leads-to": ["[[The Emberdeep]]"], exit: [140, 210], "bleed-radius": 60, "bleed-strength": 6 },
    "# Caldera Rift\n\nA crack in the black basalt under [[Mount Ember]]. It has never closed. What lives in [[The Emberdeep]] lives round it too, such as the [[Cinderbell]].\n");
  const full = "phase Selune = full";
  note("Places/The Moon Gate.md", { type: "portal", kind: "gate", coords: [3080, 1180], region: "[[Thessan Isles]]", "leads-to": ["[[The Stillwater]]"],
    opens: full, "opens@0598-01-01": full, "opens@1036-05-01": "never", "opens@1039-08-20": full },
    "# The Moon Gate\n\nA ring of standing stones above [[Thessa]]. It opens when Selune is full. The Concord sealed it for the length of [[The Salt War]].\n");
  note("GM/The Ember Ley.md", { type: "zone", space: "world", shape: area("the-ember-ley", areaOf((x, y) => south(x, y) && Math.hypot(x - cx + 80, y - cy + 60) < 130, C, tol, 1000, 2)),
    "env-magic": 9 }, "# The Ember Ley\n\nGM only. The fires of 1020 were no accident: the ley under Merrow woke.\n");
  // the region's own climate and biome, for where no biome zone says otherwise
  const addProps = (path, props) => {
    const p = join(root, path);
    const text = readFileSync(p, "utf8");
    writeFileSync(p, text.replace(/\n---\n/, `\n${Object.entries(props).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n`));
  };
  addProps("Places/Thessan Isles.md", { "env-climate": "tropical", "env-biome": "forest" });
  note("History/The Ember Fires.md", { type: "event", space: "world", coords: [Math.round(cx - 80), Math.round(cy - 60)], "fc-date": "1020-07-12", "fc-end": "1020-08-30" },
    "# The Ember Fires\n\nSeven weeks of fire on the [[Isle of Merrow]]. [[Emberwood]] was gone by autumn.\n");
  return count;
}

// ---------- distributions (Phase 7b): where things are found, as where-queries ----------

function distributions(root, where) {
  let count = 0;
  const note = (path, props, body) => { write(root, path, fm(props) + body); count++; };
  // a village in the jungle (found by searching near Coral Reach for high ground on Merrow)
  const [cx, cy] = where["Coral Reach"];
  let vill = null;
  for (let r = 60; r < 400 && !vill; r += 10) for (let a = 0; a < 360 && !vill; a += 15) {
    const x = Math.round(cx + r * Math.cos((a * Math.PI) / 180)), y = Math.round(cy + r * Math.sin((a * Math.PI) / 180));
    if (x >= 2600 && isLand(x, y) && y >= strait(x) + 40 && height(x, y) > SEA + 0.08) vill = [x, y];
  }
  note("Places/Emberhollow.md", { type: "village", space: "world", coords: vill, region: "[[Thessan Isles]]", "fc-date": "0850" },
    "# Emberhollow\n\nA village of leaf-pickers in [[Emberwood]], on the [[Isle of Merrow]].\n");
  note("Life/Emberleaf.md", { type: "species", kind: "plant", "found-in": "island and biome is jungle and within [[Thessan Isles]]", abundance: "common" },
    "# Emberleaf\n\nA broad red leaf that smoulders when crushed. Picked in [[Emberwood]] for the lamps of [[Thessa]].\n\nIts `found-in` is a where-query: the inspector lists it wherever the query holds, and the range layer draws where that is.\n");
  note("Life/Cinderbell.md", { type: "species", kind: "plant", "found-in": "planar-bleed is emberdeep", abundance: "uncommon" },
    "# Cinderbell\n\nA black flower that is warm to the touch. It grows where [[The Emberdeep]] bleeds through, round [[Caldera Rift]].\n");
  note("Life/Isle macaque.md", { type: "species", kind: "animal", "found-in": ["range [[Emberleaf]]", "[uncommon] island and biome is forest"] },
    "# Isle macaque\n\nFollows the [[Emberleaf]] harvest; scarcer in the plain forest.\n");
  note("Life/Greywood deer.md", { type: "species", kind: "animal", "found-in": "mainland and biome is temperate-forest" },
    "# Greywood deer\n\nRed deer of [[The Greywood]].\n");
  note("Life/Fen lantern.md", { type: "species", kind: "monster", "found-in": "[uncommon] biome is wetland", abundance: "uncommon" },
    "# Fen lantern\n\nA drifting light over [[Duskmere Fens]]. Don't follow it.\n");
  note("Life/Reef wyrm.md", { type: "species", kind: "monster", "found-in": "[rare] sea and within 40 of coast and within 320 of [[Coral Reach]]" },
    "# Reef wyrm\n\nCoils in the shallows off the [[Isle of Merrow]], south of [[Coral Reach]]. Its range needs sampling: the coastline is too long to buffer exactly.\n");
  note("Life/Ash beetle.md", { type: "species", kind: "animal", "found-in": "within 90 of [[Mount Ember]]", "not-found-in": "geology = basalt" },
    "# Ash beetle\n\nLives in the ash soils around [[Mount Ember]], but not on the bare basalt of the caldera.\n");
  note("Life/Ember basalt.md", { type: "resource", "found-in": "geology = basalt" }, "# Ember basalt\n\nBuilding stone from [[The Ember Caldera]].\n");
  note("Life/Emberglass.md", { type: "resource", plane: "[[The Emberdeep]]", abundance: "rare" }, "# Emberglass\n\nBlack glass that never cools, cut at [[Cinderhold]]. Its page says which portals lead to where it is found.\n");
  note("Life/Ashfall.md", { type: "hazard", "found-in": "within 140 of [[Mount Ember]]", abundance: "rare" }, "# Ashfall\n\nWhen [[Mount Ember]] stirs, ash falls this far.\n");
  note("Life/Jungle fever.md", { type: "hazard", "found-in": "biome is jungle or biome is wetland", abundance: "uncommon" }, "# Jungle fever\n\nCaught in [[Emberwood]] and the fens.\n");
  note("GM/Ley moth.md", { type: "species", kind: "monster", "found-in": "magic > 7" },
    "# Ley moth\n\nGM only. Drawn to the woken ley under Merrow: its `found-in` uses the secret `magic` attribute.\n");
  return count;
}

// ---------- time ----------
function writeCalendars(root) {
  write(root, "_worldbuilder/calendars/imperial.yaml", `# The calendar of Aldor and most of Erathis. Edit it in Worldbuilder (Calendars) or by hand.
name: Imperial Reckoning
epoch-name: AE
weekdays: [ Moonday, Tideday, Grainday, Hearthday, Freeday, Starday, Sunday ]
months:
  - { name: Deepwinter, days: 30 }
  - { name: Thawmoon, days: 30 }
  - { name: Seedtide, days: 30 }
  - { name: Rainmoon, days: 30 }
  - { name: Greenrise, days: 30 }
  - { name: Highsun, days: 30 }
  - { name: Midsun Fest, days: 5, intercalary: true }
  - { name: Goldmoon, days: 30 }
  - { name: Harvest, days: 30 }
  - { name: Emberfall, days: 30 }
  - { name: Frostmere, days: 30 }
  - { name: Longnight, days: 30 }
leap-days:
  - { name: Starfall, month: Midsun Fest, every: 4, except-every: 100, intercalary: true }
eras:
  - { name: First Empire, abbr: FE, to: 561 }
  - { name: Kingdom of Aldor, abbr: AE, from: 562 }
moons:
  - { name: Selune, cycle: 29.5, color: "#d8dee9" }
  - { name: Ruin, cycle: 73, shift: 12, color: "#e5484d" }
`);
  write(root, "_worldbuilder/calendars/elven.yaml", `# The elves of the Thessan Isles count years from the first tree.
name: Elven Count
epoch-name: Leaf
months:
  - { name: Bud, days: 45 }
  - { name: Bloom, days: 45 }
  - { name: Leaf, days: 45 }
  - { name: Fruit, days: 45 }
  - { name: Fall, days: 45 }
  - { name: Bare, days: 45 }
  - { name: Frost, days: 45 }
  - { name: Root, days: 45 }
aligns: { date: "5000-01-01", default: "0562-01-01" }
`);
}

/** 500 years of history: rulers, events, a war with battles, a treaty, a journey and the sessions played so far. */
function writeHistory(root, where) {
  let count = 0;
  const note = (path, props, body) => { write(root, path, fm(props) + body); count++; };
  note("People/Aldric the Founder.md", { type: "character", "fc-date": "0531", "fc-end": "0601", faction: "[[House Aldor]]" }, "# Aldric the Founder\n\nFounded [[Varn]] in 562 AE and with it [[House Aldor]].\n");
  note("People/King Odran.md", { type: "character", "fc-date": "0762", "fc-end": "1011-12-02", faction: "[[House Aldor]]" }, "# King Odran\n\nIsra's grandfather. Ruled [[Aldor]] for two centuries, they say, though the chronicles disagree.\n");
  note("History/Reign of Odran.md", { type: "reign", ruler: "[[King Odran]]", "fc-date": "0790", "fc-end": "1011-12-02" }, "# Reign of Odran\n");
  note("History/Reign of Isra.md", { type: "reign", ruler: "[[Queen Isra]]", "fc-date": "1012-01-20" }, "# Reign of Isra\n\nStill going.\n");
  note("History/Founding of Varn.md", { type: "event", at: "[[Varn]]", "fc-date": "0562-01-01", participants: ["[[Aldric the Founder]]"] }, "# Founding of Varn\n");
  note("History/Eruption of Mount Ember.md", { type: "event", at: "[[Mount Ember]]", "fc-date": "0688-07-03" }, "# Eruption of Mount Ember\n\nAsh fell on [[Varn]] for a month.\n");
  note("History/Great Flood.md", { type: "event", at: "[[Varn]]", "fc-date": "0745-04", "fc-end": "0745-06" }, "# Great Flood\n");
  note("History/Fall of the Old Tower.md", { type: "event", at: "[[The Old Tower]]", "fc-date": "0802", "date-precision": "approximate" }, "# Fall of the Old Tower\n\nNobody wrote down the year.\n");
  // the Salt War, with its battles
  note("History/The Salt War.md", { type: "war", "fc-date": "1036-05", "fc-end": "1039-08-20", participants: ["[[House Aldor]]", "[[The Silver Concord]]"] }, "# The Salt War\n\n[[Aldor]] against [[The Silver Concord]] over the salt roads.\n");
  note("History/Battle of Kestrel Pass.md", { type: "battle", "part-of": "[[The Salt War]]", at: "[[Kestrel Hold]]", "fc-date": "1037-03-12", participants: ["[[Queen Isra]]", "[[House Aldor]]"], outcome: "Aldor holds the pass" }, "# Battle of Kestrel Pass\n");
  note("History/Siege of Port Salen.md", { type: "battle", "part-of": "[[The Salt War]]", at: "[[Port Salen]]", "fc-date": "1038-06-02", "fc-end": "1038-09-14", participants: ["[[Doge Merrow]]", "[[The Silver Concord]]"], outcome: "The Concord takes the harbour" }, "# Siege of Port Salen\n");
  note("History/Burning of Greyford.md", { type: "battle", "part-of": "[[The Salt War]]", at: "[[Greyford]]", "fc-date": "1038-11-20", participants: ["[[The Silver Concord]]"] }, "# Burning of Greyford\n");
  note("History/Treaty of Thessa.md", { type: "treaty", at: "[[Thessa]]", "fc-date": "1039-08-20", affects: ["[[Port Salen]]", "[[Greyford]]"], participants: ["[[Queen Isra]]", "[[Doge Merrow]]"] }, "# Treaty of Thessa\n\nEnds [[The Salt War]]. [[Port Salen]] passes to [[The Silver Concord]].\n");
  note("History/Isra's Exile.md", { type: "journey", travelers: ["[[Queen Isra]]"], "fc-date": "1009-02", "fc-end": "1011-11",
    stops: ["[[Varn]] @ 1009-02-10", "[[Kestrel Hold]]", "[[Duskmere]]", "[[Port Salen]] @ 1010-06", "[[Thessa]] @ 1011-03", "[[Varn]] @ 1011-11-20"] }, "# Isra's Exile\n\nBanished by her grandfather, the young Isra fled north and then by sea to [[Thessa]].\n");
  note("History/The Glass Road.md", { type: "journey", "fc-date": "1039-10-01", "fc-end": "1040-01-20",
    stops: ["[[Varn]] @ 1039-10-01", "[[Cinderhold]] @ 1039-11-10", "[[Varn]] @ 1040-01-20"] }, "# The Glass Road\n\nThe first cutters went from [[Varn]] to [[Cinderhold]] for [[Emberglass]], and came back. The route breaks at [[Caldera Rift]] and goes on, on the other map.\n");
  // a steady trickle of local history (seeded, so the vault is the same every time)
  const kinds = ["Fire", "Plague", "Trade fair", "Riot", "Great harvest", "Wedding", "Storm", "Market charter"];
  const places = ["Varn", "Greyford", "Port Salen", "Thessa", "Duskmere", "Brannock", "Coral Reach", "Kestrel Hold", "Ostry", "Saltcliff"];
  const foundedYear = { Varn: 562, Greyford: 640, "Port Salen": 681, Thessa: 598, Duskmere: 755, Brannock: 860, "Coral Reach": 720, "Kestrel Hold": 702, Ostry: 810, Saltcliff: 901 };
  const months = ["01", "02", "03", "04", "05", "06", "08", "09", "10", "11", "12"];   // 07 is Midsun Fest
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    const place = places[Math.floor(hash(i, 91) * places.length)];
    const y = foundedYear[place] + 5 + Math.floor(hash(i, 92) * (1035 - foundedYear[place]));
    const kind = kinds[Math.floor(hash(i, 93) * kinds.length)];
    const name = `${kind} of ${place} (${y})`;
    if (seen.has(name)) continue;
    seen.add(name);
    const date = `${String(y).padStart(4, "0")}-${months[Math.floor(hash(i, 94) * months.length)]}`;
    note(`History/Local/${name}.md`, { type: "event", at: `[[${place}]]`, "fc-date": date }, `# ${name}\n`);
  }
  // sessions played so far: the party is in the aftermath of the war
  const sessions = [
    ["1040-03-01", "1040-03-03", "2026-09-12", ["[[Varn]]"]],
    ["1040-03-04", "1040-03-09", "2026-09-26", ["[[Varn]]", "[[Greyford]]"]],
    ["1040-03-10", "1040-03-18", "2026-10-10", ["[[Greyford]]", "[[Brannock]]"]],
    ["1040-03-19", "1040-03-22", "2026-10-24", ["[[Brannock]]", "[[Kestrel Hold]]"]],
    ["1040-04-02", "1040-04-11", "2026-11-14", ["[[Kestrel Hold]]", "[[Duskmere]]"]],
  ];
  sessions.forEach(([from, to, played, visited], i) => note(`Sessions/Session ${i + 1}.md`,
    { type: "session", session: i + 1, "played-on": played, "fc-date": from, "fc-end": to, party: "[[The Lantern Company]]", places: visited },
    `# Session ${i + 1}\n\n- [x] Recap read\n- [ ] Follow up on [[Old Hesk]]\n`));
  note("Sessions/Session 0 - Flashback.md", { type: "session", session: 0, flashback: true, "played-on": "2026-09-05", "fc-date": "1011-11-20", places: ["[[Varn]]"] }, "# Session 0 - Flashback\n\nThe party as children, watching Isra come home.\n");
  write(root, "Templates/Session.md", "# {{title}}\n\nIn-world: {{world-date}}\n\n## Recap\n\n## What happened\n\n## Loose ends\n- [ ] \n");
  note("Factions/The Lantern Company.md", { type: "faction", "fc-date": "1040-03-01" }, "# The Lantern Company\n\nThe player characters.\n\n## Sessions\n\n```dataview\nTABLE fc-date AS \"In-world\", played-on AS \"Played\", places AS \"Visited\"\nFROM \"Sessions\"\nWHERE !flashback\nSORT session ASC\n```\n");
  return count;
}

function stress(root, n) {
  fresh(root);
  const types = ["city", "town", "village", "ruin", "landmark", "fortress", "character", "faction", "note"];
  for (let i = 0; i < n; i++) {
    const type = types[i % types.length];
    const placed = !["character", "faction", "note"].includes(type);
    const props = { type, ...(placed ? { space: "world", coords: [Math.round(hash(i, 1) * W * 10) / 10, Math.round(hash(i, 2) * H * 10) / 10] } : {}),
      population: type === "city" ? Math.round(hash(i, 3) * 50000) : undefined, tags: [`set-${i % 20}`] };
    const links = Array.from({ length: 3 }, (_, k) => `[[Note ${Math.floor(hash(i, 10 + k) * n)}]]`).join(", ");
    write(root, `Folder ${Math.floor(i / 500)}/Note ${i}.md`, fm(props) + `# Note ${i}\n\nGenerated note. Linked to ${links}.\n\n${"Lorem ipsum dolor sit amet. ".repeat(20)}\n`);
  }
  write(root, "Maps/World.md", fm({ type: "map", space: "world" }) + "# World\n");
  return n + 1;
}

// ---------- geography: region borders, a river, a road, and an atlas drawn with map art ----------

const isLand = (x, y) => height(x, y) > SEA;
/** The cells (size c) where pred holds, merged into polygons and simplified. */
/** Chaikin corner cutting on a closed ring: softens the cell steps. */
function chaikin(r, n) {
  for (let k = 0; k < n; k++) r = r.flatMap((p, i) => { const q = r[(i + 1) % r.length]; return [[p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25], [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]]; });
  return r;
}
function areaOf(pred, c, tol, minArea = 0, smooth = 0) {
  const rects = [];
  for (let y = 0; y < H; y += c) {
    let start = null;
    for (let x = 0; x <= W; x += c) {
      const on = x < W && pred(x + c / 2, y + c / 2);
      if (on && start === null) start = x;
      if (!on && start !== null) { rects.push([[[[start, y], [x, y], [x, y + c], [start, y + c]]]]); start = null; }
    }
  }
  const merged = union(rects);
  return merged
    .map((poly) => poly.map((r) => simplify(r, tol)).filter((r) => r.length >= 3).map((r) => (smooth ? simplify(chaikin(r, smooth), tol / 4) : r)))
    .filter((poly) => poly.length && polyArea(poly) >= minArea)
    .map((poly) => poly.map((r) => r.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])));
}
const shapeFile = (polys) => writeShapeFile({ shape: { kind: "area", polys }, space: "world", props: {} });

function geography(root, where) {
  const [psx, psy] = where["Port Salen"];
  const west = (x, y) => x < 2600 && isLand(x, y);
  const borderX = (y) => 900 + 60 * Math.sin(y / 260);
  const pocket = (x, y) => Math.hypot(x - psx, y - psy) < 170;   // the Port Salen enclave, Aldor's until 1039
  const C = 20, tol = 15, min = 4000;
  const files = {
    "aldor.0562": areaOf((x, y) => west(x, y) && (x >= borderX(y) || pocket(x, y)), C, tol, min),
    "aldor": areaOf((x, y) => west(x, y) && x >= borderX(y) && !pocket(x, y), C, tol, min),
    "the-marches.0562": areaOf((x, y) => west(x, y) && x < borderX(y) && !pocket(x, y), C, tol, min),
    "the-marches": areaOf((x, y) => west(x, y) && x < borderX(y), C, tol, min),
    "thessan-isles": areaOf((x, y) => x >= 2600 && isLand(x, y), C, tol, min),
  };
  for (const [name, polys] of Object.entries(files)) write(root, `Places/${name}.geojson`, shapeFile(polys));
  // the region notes get their borders: Aldor and the Marches change when the Treaty of Thessa cedes Port Salen
  const addProps = (path, props) => {
    const p = join(root, path);
    const text = readFileSync(p, "utf8");
    const lines = Object.entries(props).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n");
    writeFileSync(p, text.replace(/\n---\n/, `\n${lines}\n---\n`));
  };
  addProps("Places/Aldor.md", { shape: "[[aldor.geojson]]", "shape@0562": "[[aldor.0562.geojson]]", "shape@1039-08-20": "[[aldor.geojson]]" });
  addProps("Places/The Marches.md", { shape: "[[the-marches.geojson]]", "shape@0562": "[[the-marches.0562.geojson]]", "shape@1039-08-20": "[[the-marches.geojson]]" });
  addProps("Places/Thessan Isles.md", { shape: "[[thessan-isles.geojson]]" });

  // a river from the eastern hills past Greyford to the sea at Varn, and the salt road
  const [gx, gy] = where.Greyford, [vx, vy] = where.Varn, [bx, by] = where.Brannock;
  let sea = [vx, vy];
  for (let r = 5; r < 300 && isLand(...sea); r += 5) for (let a = 0; a < 360; a += 10) { const q = [vx + r * Math.cos(a * Math.PI / 180), vy + r * Math.sin(a * Math.PI / 180)]; if (!isLand(...q)) { sea = q; break; } }
  const wiggle = (pts, amp, seed) => pts.flatMap((p, k) => {
    if (k === 0) return [p];
    const q = pts[k - 1], out = [];
    for (let s = 1; s <= 4; s++) {
      const t = s / 4, nx = q[0] + (p[0] - q[0]) * t, ny = q[1] + (p[1] - q[1]) * t;
      const j = s === 4 ? 0 : (hash(k * 7 + s, seed) - 0.5) * amp;
      out.push([Math.round((nx - (p[1] - q[1]) / 100 * j) * 10) / 10, Math.round((ny + (p[0] - q[0]) / 100 * j) * 10) / 10]);
    }
    return out;
  });
  const grey = wiggle([[1640, 930], [gx, gy], [1330, 1330], [vx, vy], sea.map((v) => Math.round(v))], 18, 3);
  write(root, "Places/the-grey.geojson", writeShapeFile({ shape: { kind: "line", lines: [grey] }, space: "world", props: {} }));
  write(root, "Places/The Grey.md", fm({ type: "river", space: "world", shape: "[[the-grey.geojson]]", region: "[[Aldor]]" }) +
    "# The Grey\n\nRises in the hills east of [[Greyford]], fords there, and reaches the sea at [[Varn]]. Barges carry grain down it.\n");
  const salt = wiggle([[bx, by], [gx, gy], [vx, vy]], 10, 5);
  write(root, "Places/the-salt-road.geojson", writeShapeFile({ shape: { kind: "line", lines: [salt] }, space: "world", props: {} }));
  write(root, "Places/The Salt Road.md", fm({ type: "route", space: "world", shape: "[[the-salt-road.geojson]]", from: "[[Brannock]]", to: "[[Varn]]" }) +
    "# The Salt Road\n\nFrom the mines of [[Brannock]] by [[Greyford]] to [[Varn]]. Fought over in [[The Salt War]].\n");

  // the atlas: the same world drawn with map art instead of an image
  let art = newArt("world");
  art = paintArea(art, "land", areaOf(isLand, 16, 12, 600, 2), "add");
  const between = (lo, hi) => (x, y) => { const h = height(x, y); return h > lo && h <= hi; };
  art = paintArea(art, "terrain", areaOf((x, y) => between(SEA + 0.04, 0.42)(x, y) && noise(x / 180 + 40, y / 180) > 0.56, 20, 15, 3000, 2), "add", "forest");
  art = paintArea(art, "terrain", areaOf(between(0.47, 0.62), 20, 15, 3000, 2), "add", "hills");
  art = paintArea(art, "terrain", areaOf((x, y) => between(SEA + 0.02, 0.33)(x, y) && x > 2600 && noise(x / 150, y / 150 + 9) > 0.6, 20, 15, 2000, 2), "add", "swamp");
  for (let y = 30; y < H; y += 70) for (let x = 30; x < W; x += 70) {
    const jx = x + (hash(x, y) - 0.5) * 40, jy = y + (hash(y, x) - 0.5) * 40, h = height(jx, jy);
    if (h > 0.6) art = addItem(art, "stamps", { kind: "stamp", at: [Math.round(jx), Math.round(jy)], symbol: h > 0.7 ? "peak" : "mountain", size: 70 });
    else if (h > 0.53 && hash(x + 1, y) > 0.7) art = addItem(art, "stamps", { kind: "stamp", at: [Math.round(jx), Math.round(jy)], symbol: "hill", size: 50 });
  }
  art = addItem(art, "rivers", { kind: "river", line: wiggle([[930, 860], where.Duskmere, [610, 760]], 14, 9), width: [1, 6] });
  art = addItem(art, "roads", { kind: "road", line: wiggle([where.Duskmere, where["Port Salen"]], 12, 11), style: "trail" });
  art = addItem(art, "roads", { kind: "road", line: [where["Port Salen"], [1500, 1900], [2600, 1700], where.Thessa], style: "sea-lane" });
  for (const [text, at, size, angle] of [["The Western Ocean", [260, 1500], 70, -80], ["Sea of Thessa", [2500, 1450], 60, -70], ["The Narrows", [2700, 2400], 40, 0]])
    art = addItem(art, "labels", { kind: "label", at, text, size, angle, color: "#1d3557" });
  art = addItem(art, "stamps", { kind: "stamp", at: [Math.round(where.Duskmere[0] - 60), Math.round(where.Duskmere[1] + 50)], symbol: "ruin", size: 50 });
  art = { ...art, style: { ...art.style } };
  write(root, "Maps/erathis-atlas.art.json", writeArt(art));
  const mapNote = (props, body) => fm(props).replace(/"(\[\[\d[^"]*\]\])"/g, "$1") + body;
  const box = (b) => `[[${b[0][0]}, ${b[0][1]}], [${b[1][0]}, ${b[1][1]}]]`;
  write(root, "Maps/Erathis - Atlas.md", mapNote({ type: "map", space: "world", bounds: box([[0, 0], [4000, 3000]]), art: "[[erathis-atlas.art.json]]", "map-kind": "world" },
    "# Erathis - Atlas\n\nThe world drawn with map art (coast, terrain, mountains, labels) instead of an image. Open it, then Map art on the map to change it.\n"));
  return 4;
}

// ---------- battles (Phase 5) ----------

const scenario = (o) => {
  const r = parseScenario(JSON.stringify({ format: "worldbuilder-scenario/1", ...o }));
  if (r.errors.length) throw new Error(r.errors.join("; "));
  return writeScenario(r.scenario);
};

/**
 * The Battle of Greyford on its own battlefield map, the fight at the mill inside it as a skirmish,
 * and the Salt War as a campaign scenario on the world map.
 */
function battles(root, where) {
  let count = 0;
  const note = (path, props, body) => { write(root, path, fm(props).replace(/"(\[\[\d[^"]*\]\])"/g, "$1") + body); count++; };
  const [gx, gy] = where.Greyford;
  const B = [Math.round((gx + 4) * 10) / 10, Math.round((gy - 3) * 10) / 10];   // the battlefield, just upstream of the town
  const r3 = (v) => Math.round(v * 1000) / 1000;
  // the battlefield (metres) inside the world map, and the mill (feet) inside the battlefield
  const mill = [2310, 1040];
  const cfg = join(root, "_worldbuilder/config.yaml");
  writeFileSync(cfg, readFileSync(cfg, "utf8") + `  greyford-field:
    units: m
    parent: world
    anchor: "[[Battle of Greyford]]"
    # 3 km x 2 km around the battle site on the world map
    extent: [[${r3(B[0] - 1.5)}, ${r3(B[1] - 1)}], [${r3(B[0] + 1.5)}, ${r3(B[1] + 1)}]]
    bounds: [[0, 0], [3000, 2000]]
  mill-map:
    units: ft
    parent: greyford-field
    anchor: "[[Fight at the Mill]]"
    # 120 ft x 80 ft around the mill on the battlefield (metres)
    extent: [[${r3(mill[0] - 18.288)}, ${r3(mill[1] - 12.192)}], [${r3(mill[0] + 18.288)}, ${r3(mill[1] + 12.192)}]]
    bounds: [[0, 0], [120, 80]]
`);

  // people, units and armies
  note("People/Lord Cerrin.md", { type: "character", "fc-date": "0998", "fc-end": "1037-09-14", faction: "[[The Silver Concord]]" }, "# Lord Cerrin\n\nCommander of the Concord at [[Battle of Greyford]], where he fell.\n");
  note("People/Marshal Vey.md", { type: "character", "fc-date": "1001", faction: "[[House Aldor]]" }, "# Marshal Vey\n\nTamsin Vey, [[Queen Isra]]'s marshal. Held the ford at [[Battle of Greyford]].\n");
  note("People/Sergeant Brask.md", { type: "character", "fc-date": "1010", faction: "[[House Aldor]]" }, "# Sergeant Brask\n\nHeld the mill at Greyford with a dozen men. See [[Fight at the Mill]].\n");
  note("Units/Army of Aldor.md", { type: "army", faction: "[[House Aldor]]", strength: 9000 }, "# Army of Aldor\n\nThe royal army in [[The Salt War]], under [[Marshal Vey]].\n");
  note("Units/Concord Host.md", { type: "army", faction: "[[The Silver Concord]]", strength: 11000 }, "# Concord Host\n\nThe Concord's field army in [[The Salt War]].\n");
  note("Units/Varn Pikes.md", { type: "unit", faction: "[[House Aldor]]", army: "[[Army of Aldor]]", commander: "[[Marshal Vey]]", kind: "infantry", strength: 1200 }, "# Varn Pikes\n\nThe pike regiment of [[Varn]]. Held the ford at [[Battle of Greyford]].\n");

  // the battle note: its headings are the narrative the phases follow
  note("History/Battle of Greyford.md", {
    type: "battle", "fc-date": "1037-09-14", "part-of": "[[The Salt War]]", space: "world", coords: B, "battle-map": "[[Greyford Field]]",
    scenario: "[[battle-of-greyford.scenario.json]]", participants: ["[[House Aldor]]", "[[The Silver Concord]]", "[[Lord Cerrin]]", "[[Marshal Vey]]", "[[Army of Aldor]]"],
    sides: ["[[House Aldor]]", "[[The Silver Concord]]"], victor: "[[House Aldor]]", casualties: 2350, outcome: "Aldor holds the ford",
  }, `# Battle of Greyford

The decisive battle of [[The Salt War]]'s second year, fought at the ford of [[The Grey]] above [[Greyford]]. Open the battle view to play it.

## Crossing at dawn
Under cover of river fog, the Concord's marines tried to force the ford. [[Marshal Vey]] had marched the [[Varn Pikes]] up in the night; they met the marines in the shallows and held.

## The flank charge
At ten past eight the Coral Reach Lancers, hidden all morning behind the Hollow Ridge, crossed at the mill weir and fell on Aldor's left. The mill garrison bought time (see [[Fight at the Mill]]) while the archers wheeled to face them.

## Rout
The Royal Horse came up from the reserve and broke the lancers. When [[Lord Cerrin]] fell at the ford, the Concord's centre gave way, and by noon they were streaming north.
`);
  note("History/Fight at the Mill.md", {
    type: "skirmish", "fc-date": "1037-09-14", "part-of": "[[Battle of Greyford]]", space: "greyford-field", coords: mill.map((v) => v + 0),
    scenario: "[[fight-at-the-mill.scenario.json]]", "battle-map": "[[Fight at the Mill - Map]]", participants: ["[[Sergeant Brask]]"],
  }, `# Fight at the Mill

While the lancers crossed the weir, [[Sergeant Brask]] and a handful of the mill guard held the mill door. Played turn by turn in the battle view.

## Lancers at the door
The lancer captain dismounted his men and went for the door.

## The sluice
Wenna the miller opened the sluice and the millrace flooded the yard.
`);
  // landmarks on the battlefield
  note("Places/Greyford Field/Greyford Mill.md", { type: "landmark", space: "greyford-field", coords: [2292, 1012] }, "# Greyford Mill\n\nWater mill at the weir above [[Greyford]]. See [[Fight at the Mill]].\n");
  note("Places/Greyford Field/Hollow Ridge.md", { type: "landmark", space: "greyford-field", coords: [2350, 470] }, "# Hollow Ridge\n\nLow wooded ridge north of the river. The Concord lancers hid behind it.\n");

  // the battlefield map, drawn with map art
  let art = newArt("greyford-field");
  art = { ...art, style: { ...art.style, land: "#b9b48a", water: "#4f7ea8" } };
  art = paintArea(art, "land", [[[[0, 0], [3000, 0], [3000, 2000], [0, 2000]]]], "add");
  art = paintArea(art, "terrain", [[[[2050, 300], [2450, 260], [2700, 420], [2600, 640], [2200, 640], [2020, 480]]]], "add", "hills");
  art = paintArea(art, "terrain", [[[[2500, 120], [2950, 80], [2980, 520], [2700, 560]]]], "add", "forest");
  art = paintArea(art, "terrain", [[[[200, 1300], [1100, 1250], [1150, 1900], [250, 1950]]], [[[1600, 1350], [2600, 1300], [2700, 1900], [1650, 1950]]]], "add", "farmland");
  const river = [[0, 1080], [500, 1040], [900, 1015], [1400, 1000], [1900, 1012], [2300, 1000], [2700, 960], [3000, 940]];
  art = addItem(art, "rivers", { kind: "river", line: river, width: [26, 40] });
  art = addItem(art, "roads", { kind: "road", line: [[1150, 2000], [1300, 1500], [1400, 1000], [1450, 600], [1550, 0]], style: "road" });
  art = addItem(art, "roads", { kind: "road", line: [[1300, 1500], [2000, 1200], [2292, 1040]], style: "trail" });
  art = addItem(art, "stamps", { kind: "stamp", at: [2292, 1040], symbol: "tower", size: 60 });
  for (const [x, y] of [[2600, 200], [2750, 300], [2850, 180], [2700, 450]]) art = addItem(art, "stamps", { kind: "stamp", at: [x, y], symbol: "tree", size: 50 });
  for (const [text, at, size, angle] of [["The Grey", [700, 1000], 44, -4], ["Hollow Ridge", [2330, 420], 40, 0], ["to Greyford", [1180, 1940], 30, 0]])
    art = addItem(art, "labels", { kind: "label", at, text, size, angle, color: "#2b2418" });
  write(root, "Maps/greyford-field.art.json", writeArt(art));
  note("Maps/Greyford Field.md", { type: "map", space: "greyford-field", "map-kind": "battle", bounds: "[[0, 0], [3000, 2000]]", art: "[[greyford-field.art.json]]", date: "1037-09-14" },
    "# Greyford Field\n\nThe battlefield of [[Battle of Greyford]]: 3 km of the Grey above [[Greyford]].\n");
  let mart = newArt("mill-map");
  mart = { ...mart, style: { ...mart.style, land: "#a99f78", water: "#4f7ea8" } };
  mart = paintArea(mart, "land", [[[[0, 14], [120, 14], [120, 80], [0, 80]]]], "add");
  mart = paintArea(mart, "terrain", [[[[0, 60], [40, 60], [40, 80], [0, 80]]]], "add", "farmland");
  mart = addItem(mart, "stamps", { kind: "stamp", at: [30, 30], symbol: "village", size: 26 });
  mart = addItem(mart, "labels", { kind: "label", at: [30, 46], text: "Mill house", size: 4, color: "#2b2418" });
  mart = addItem(mart, "labels", { kind: "label", at: [80, 7], text: "The millrace", size: 4, color: "#e9ecef" });
  write(root, "Maps/mill-map.art.json", writeArt(mart));
  note("Maps/Fight at the Mill - Map.md", { type: "map", space: "mill-map", "map-kind": "battle", bounds: "[[0, 0], [120, 80]]", grid: "square", "grid-size": 5, art: "[[mill-map.art.json]]", date: "1037-09-14" },
    "# Fight at the Mill - Map\n\nThe mill yard at Greyford, in 5 ft squares.\n");

  // the battle's choreography
  write(root, "History/battle-of-greyford.scenario.json", scenario({
    note: "[[Battle of Greyford]]", space: "greyford-field", scale: "field", start: "1037-09-14T05:30", end: "1037-09-14T14:00",
    sides: { aldor: { faction: "[[House Aldor]]", color: "#2e6fd1" }, concord: { faction: "[[The Silver Concord]]", color: "#c0392b" } },
    phases: [
      { id: "p1", name: "Crossing at dawn", start: "05:30", end: "08:10", narrative: "[[Battle of Greyford#Crossing at dawn]]" },
      { id: "p2", name: "The flank charge", start: "08:10", end: "10:45", narrative: "[[Battle of Greyford#The flank charge]]" },
      { id: "p3", name: "Rout", start: "10:45", end: "14:00", narrative: "[[Battle of Greyford#Rout]]" },
    ],
    pois: [{ id: "ford", name: "The ford", pos: [1400, 1000] }, { id: "weir", name: "Mill weir", pos: [2335, 995] }],
    units: [
      { id: "u1", name: "Varn Pikes", note: "[[Varn Pikes]]", side: "aldor", kind: "infantry", strength: 1200, formation: { width: 200, depth: 30, shape: "line" }, track: [
        { t: "05:30", pos: [1300, 1500], facing: 0, status: "marching" }, { t: "06:30", pos: [1400, 1080], facing: 0, path: [[1360, 1260]], status: "holding" },
        { t: "07:00", pos: [1400, 1060], status: "engaged" }, { t: "09:30", pos: [1400, 1060], strength: 1050 }, { t: "11:00", pos: [1410, 1010], strength: 1000 },
        { t: "12:00", pos: [1420, 900], strength: 980, status: "charging" }, { t: "13:00", pos: [1440, 760], status: "holding" }] },
      { id: "u2", name: "Greyford Militia", side: "aldor", kind: "infantry", strength: 800, formation: { width: 180, depth: 25, shape: "line" }, track: [
        { t: "05:30", pos: [1000, 1300], facing: 20, status: "marching" }, { t: "07:00", pos: [1150, 1090], status: "holding" }, { t: "10:00", pos: [1150, 1090], strength: 700 }] },
      { id: "u3", name: "Aldor Archers", side: "aldor", kind: "archers", strength: 600, track: [
        { t: "05:30", pos: [1450, 1420], facing: 350, status: "marching" }, { t: "06:40", pos: [1560, 1180], status: "holding" },
        { t: "08:30", pos: [1560, 1180], facing: 350 }, { t: "09:00", pos: [1700, 1250], facing: 70, status: "engaged" }, { t: "11:30", pos: [1700, 1250], strength: 540, status: "holding" }] },
      { id: "u4", name: "Royal Horse", side: "aldor", kind: "cavalry", group: "Reserve", strength: 400, track: [
        { t: "05:30", pos: [900, 1750], facing: 30, status: "holding" }, { t: "09:30", pos: [1450, 1620], status: "marching" },
        { t: "10:20", pos: [2000, 1200], facing: 60, status: "charging", path: [[1800, 1480]] }, { t: "10:50", pos: [2100, 1120], strength: 340, status: "engaged" },
        { t: "12:30", pos: [1900, 640], facing: 340, strength: 330, status: "charging" }, { t: "13:30", pos: [1850, 520], status: "holding" }] },
      { id: "u5", name: "Mill Guard", side: "aldor", kind: "infantry", group: "Reserve", strength: 40, formation: { width: 30, depth: 15, shape: "square" }, track: [
        { t: "05:30", pos: [2285, 1060], facing: 20, status: "holding" }, { t: "09:40", status: "engaged" }, { t: "10:00", strength: 28, status: "holding" }] },
      { id: "c1", name: "Thessan Marines", side: "concord", kind: "infantry", strength: 1400, formation: { width: 220, depth: 30, shape: "line" }, track: [
        { t: "05:30", pos: [1350, 450], facing: 180, status: "marching" }, { t: "06:30", pos: [1390, 900], status: "marching" },
        { t: "07:00", pos: [1400, 970], status: "engaged" }, { t: "09:30", pos: [1400, 965], strength: 1150 },
        { t: "11:00", pos: [1400, 930], strength: 900, status: "routed" }, { t: "12:30", pos: [1300, 300], facing: 0, strength: 800 }] },
      { id: "c2", name: "Concord Crossbows", side: "concord", kind: "archers", strength: 700, track: [
        { t: "05:30", pos: [1100, 560], facing: 170, status: "marching" }, { t: "06:45", pos: [1200, 880], status: "holding" },
        { t: "07:00", pos: [1200, 880], status: "engaged" }, { t: "11:10", pos: [1200, 880], strength: 620, status: "routed" }, { t: "12:40", pos: [1000, 280], facing: 0, strength: 600 }] },
      { id: "c3", name: "Coral Reach Lancers", side: "concord", kind: "cavalry", strength: 600, "secret-until": "08:10", track: [
        { t: "05:30", pos: [2000, 350], facing: 90, status: "hidden" }, { t: "07:30", pos: [2520, 720], status: "hidden", path: [[2300, 420], [2560, 540]] },
        { t: "08:10", pos: [2340, 990], facing: 225, status: "charging" }, { t: "09:00", pos: [1780, 1180], facing: 260, strength: 410, status: "engaged", path: [[2150, 1140]] },
        { t: "10:50", pos: [1880, 1170], strength: 260 }, { t: "11:20", pos: [2600, 320], facing: 30, strength: 190, status: "routed", path: [[2150, 900], [2380, 600]] }] },
      { id: "c4", name: "Cerrin's Guard", note: "[[Lord Cerrin]]", side: "concord", kind: "cavalry", strength: 150, formation: { width: 60, depth: 20, shape: "line" }, track: [
        { t: "05:30", pos: [1500, 420], facing: 180, status: "holding" }, { t: "09:30", pos: [1460, 860], status: "holding" },
        { t: "10:30", pos: [1430, 950], status: "engaged" }, { t: "10:45", strength: 60 }, { t: "10:50", status: "destroyed", strength: 20 }] },
    ],
    areas: [{ id: "fog", kind: "weather", label: "River fog", keys: [{ t: "05:30", shape: "fog-dawn" }, { t: "07:30", shape: "fog-thin", opacity: 0.5 }, { t: "08:30", opacity: 0 }] }],
    annotations: [
      { kind: "arrow", side: "concord", from: "08:10", to: "09:10", path: [[2340, 990], [2150, 1140], [1780, 1180]], label: "Flank charge" },
      { kind: "arrow", side: "aldor", from: "10:15", to: "11:00", path: [[1800, 1480], [2000, 1200], [2100, 1120]], label: "Counter-charge" },
    ],
    moments: [
      { t: "06:30", text: "The pikes reach the ford", pos: [1400, 1060] },
      { t: "08:10", text: "Lancers cross at the mill weir", pos: [2340, 990] },
      { t: "09:40", text: "Fight at the Mill", note: "[[Fight at the Mill]]", pos: [2292, 1040], icon: "⚔" },
      { t: "10:45", text: "Lord Cerrin falls", note: "[[Lord Cerrin]]", pos: [1430, 950], icon: "✝" },
      { t: "11:00", text: "The Concord centre breaks", pos: [1400, 900] },
    ],
    camera: [{ t: "05:30", center: [1450, 1000], zoom: -1 }, { t: "08:00", center: [1900, 950], zoom: -1 }, { t: "10:45", center: [1500, 1000], zoom: 0 }, { t: "12:30", center: [1500, 700], zoom: -1 }],
    shapes: {
      "fog-dawn": [[[300, 900], [900, 880], [1500, 890], [2100, 900], [2500, 860], [2500, 1130], [1900, 1140], [1300, 1130], [700, 1150], [300, 1170]]],
      "fog-thin": [[[700, 950], [1500, 940], [2000, 950], [2000, 1060], [1400, 1070], [700, 1090]]],
    },
  }));

  // the fight at the mill: turn by turn on a 5 ft grid
  write(root, "History/fight-at-the-mill.scenario.json", scenario({
    note: "[[Fight at the Mill]]", space: "mill-map", scale: "skirmish", start: "1037-09-14T09:40", end: "R5", "round-length": 6,
    initiative: ["e1", "t1", "e2", "t3", "e3", "t2"],
    sides: { aldor: { name: "Mill guard", color: "#2e6fd1" }, concord: { name: "Coral Reach Lancers", color: "#c0392b" } },
    phases: [
      { id: "p1", name: "Lancers at the door", start: "R1", end: "R3", narrative: "[[Fight at the Mill#Lancers at the door]]" },
      { id: "p2", name: "The sluice", start: "R3", end: "R5", narrative: "[[Fight at the Mill#The sluice]]" },
    ],
    pois: [{ id: "wheel", name: "Waterwheel", pos: [12.5, 17] }, { id: "sluice", name: "Sluice gate", pos: [22.5, 12] }, { id: "store", name: "Grain store", pos: [65, 70] }],
    units: [
      { id: "t1", name: "Sergeant Brask", note: "[[Sergeant Brask]]", side: "aldor", kind: "hero", token: true, hp: 22, "max-hp": 22, track: [
        { t: "R1", pos: [32.5, 42.5], facing: 90 }, { t: "R1:2", pos: [42.5, 42.5] }, { t: "R2:1", hp: 14 }, { t: "R3:1", hp: 6 }, { t: "R4:2", pos: [47.5, 42.5] }] },
      { id: "t2", name: "Wenna the Miller", side: "aldor", kind: "hero", token: true, hp: 9, "max-hp": 9, track: [
        { t: "R1", pos: [22.5, 32.5] }, { t: "R1:6", pos: [17.5, 22.5], conditions: ["hidden"] }, { t: "R2:6", pos: [22.5, 17.5], conditions: [] }] },
      { id: "t3", name: "Mill Guard Archer", side: "aldor", kind: "archers", token: true, hp: 11, "max-hp": 11, track: [
        { t: "R1", pos: [47.5, 27.5], facing: 120 }, { t: "R2:3", hp: 4 }, { t: "R3:5", hp: 0, conditions: ["unconscious"] }] },
      { id: "e1", name: "Captain Orrin", side: "concord", kind: "hero", token: true, hp: 30, "max-hp": 30, track: [
        { t: "R1", pos: [92.5, 47.5], facing: 270 }, { t: "R1:1", pos: [72.5, 47.5] }, { t: "R2:1", pos: [47.5, 47.5] }, { t: "R2:2", hp: 21 },
        { t: "R3:2", hp: 10, conditions: ["prone"] }, { t: "R4:1", pos: [87.5, 47.5], conditions: [], status: "routed" }] },
      { id: "e2", name: "Lancer Hobb", side: "concord", kind: "monster", token: true, hp: 15, "max-hp": 15, track: [
        { t: "R1", pos: [102.5, 37.5] }, { t: "R1:3", pos: [77.5, 37.5] }, { t: "R1:4", hp: 9 }, { t: "R2:3", pos: [52.5, 32.5] }, { t: "R2:4", hp: 2 },
        { t: "R3:3", pos: [107.5, 22.5], status: "routed" }] },
      { id: "e3", name: "Lancer Dace", side: "concord", kind: "monster", token: true, hp: 15, "max-hp": 15, track: [
        { t: "R1", pos: [102.5, 57.5] }, { t: "R1:5", pos: [82.5, 57.5] }, { t: "R2:5", pos: [62.5, 62.5] }, { t: "R3:4", hp: 8 }, { t: "R3:5", pos: [52.5, 32.5] },
        { t: "R4:5", pos: [112.5, 62.5], status: "routed" }] },
    ],
    areas: [{ id: "fire", kind: "fire", label: "Burning grain store", keys: [{ t: "R2:5", polys: [[[[57, 62], [75, 62], [75, 78], [57, 78]]]] }, { t: "R4", opacity: 0.6 }] },
      { id: "flood", kind: "water", label: "Flooded yard", keys: [{ t: "R2:6", polys: [[[[5, 14], [30, 14], [32, 24], [8, 26]]]], opacity: 0.2 }, { t: "R3:6", polys: [[[[0, 14], [60, 14], [62, 40], [0, 44]]]], opacity: 0.9 }] }],
    moments: [
      { t: "R2:5", text: "The grain store is set alight", pos: [66, 70] },
      { t: "R2:6", text: "Wenna opens the sluice", pos: [22.5, 12] },
      { t: "R4:1", text: "Captain Orrin yields the yard", pos: [87.5, 47.5] },
    ],
  }));

  // the Salt War as a campaign on the world map: the armies, the land the Concord holds, the battles
  const P = (name, dx = 0, dy = 0) => [Math.round((where[name][0] + dx) * 10) / 10, Math.round((where[name][1] + dy) * 10) / 10];
  const marches0 = JSON.parse(readFileSync(join(root, "Places/the-marches.0562.geojson"), "utf8"));
  const marches1 = JSON.parse(readFileSync(join(root, "Places/the-marches.geojson"), "utf8"));
  const polysOf = (gj) => { const g = gj.geometry ?? gj.features?.[0]?.geometry; const cs = g.type === "Polygon" ? [g.coordinates] : g.coordinates; return cs.map((poly) => poly.map((ring) => ring.slice(0, -1))); };
  write(root, "History/salt-war.scenario.json", scenario({
    note: "[[The Salt War]]", space: "world", scale: "world", start: "1036-05-01", end: "1039-08-20",
    sides: { aldor: { faction: "[[House Aldor]]", color: "#2e6fd1" }, concord: { faction: "[[The Silver Concord]]", color: "#c0392b" } },
    phases: [
      { id: "p1", name: "Opening moves", start: "1036-05-01", end: "1037-03-01", narrative: "[[The Salt War#Opening moves]]" },
      { id: "p2", name: "Kestrel Pass and Greyford", start: "1037-03-01", end: "1037-10-01", narrative: "[[The Salt War#Kestrel Pass and Greyford]]" },
      { id: "p3", name: "The siege of Port Salen", start: "1037-10-01", end: "1038-09-14", narrative: "[[The Salt War#The siege of Port Salen]]" },
      { id: "p4", name: "Fire and treaty", start: "1038-09-14", end: "1039-08-20", narrative: "[[The Salt War#Fire and treaty]]" },
    ],
    units: [
      { id: "aldor", name: "Army of Aldor", note: "[[Army of Aldor]]", side: "aldor", kind: "army", strength: 9000, track: [
        { t: "1036-05-01", pos: P("Varn"), status: "holding" }, { t: "1037-02-20", pos: P("Varn"), status: "marching" }, { t: "1037-03-10", pos: P("Kestrel Hold"), status: "holding" },
        { t: "1037-03-12", status: "engaged" }, { t: "1037-03-14", strength: 8400, status: "holding" }, { t: "1037-08-25", pos: P("Kestrel Hold"), status: "marching" },
        { t: "1037-09-13", pos: B, status: "holding" }, { t: "1037-09-14", status: "engaged" }, { t: "1037-09-15", strength: 7300, status: "holding" },
        { t: "1038-06-10", pos: B, status: "marching" }, { t: "1038-08-01", pos: P("Port Salen", 40, 10), strength: 7000, status: "engaged" },
        { t: "1038-09-20", pos: P("Port Salen", 40, 10), strength: 6200, status: "routed" }, { t: "1038-11-25", pos: P("Greyford", -15, 10), strength: 6000, status: "holding" },
        { t: "1039-08-20", pos: P("Varn"), status: "marching" }] },
      { id: "concord", name: "Concord Host", note: "[[Concord Host]]", side: "concord", kind: "army", strength: 11000, track: [
        { t: "1036-05-01", pos: P("Duskmere"), status: "holding" }, { t: "1037-07-01", pos: P("Duskmere"), status: "marching" },
        { t: "1037-09-13", pos: [B[0], B[1] - 1.2], status: "holding" }, { t: "1037-09-14", status: "engaged" }, { t: "1037-09-15", strength: 8700, status: "routed" },
        { t: "1037-10-30", pos: P("Duskmere"), status: "holding" }, { t: "1038-05-01", pos: P("Duskmere"), status: "marching" },
        { t: "1038-06-02", pos: P("Port Salen", -15, -10), status: "engaged" }, { t: "1038-09-14", strength: 9500, status: "holding" },
        { t: "1038-11-01", pos: P("Port Salen", -15, -10), status: "marching" }, { t: "1038-11-20", pos: P("Greyford", 10, -10), status: "engaged" },
        { t: "1038-12-10", pos: P("Greyford", 10, -10), status: "marching" }, { t: "1039-08-20", pos: P("Port Salen"), status: "holding" }] },
    ],
    areas: [{ id: "held", kind: "control", side: "concord", label: "Concord-held Marches", region: "[[The Marches]]", keys: [
      { t: "1036-05-01", polys: polysOf(marches0), opacity: 0.6 }, { t: "1038-06-02", polys: polysOf(marches0), opacity: 1 }, { t: "1038-09-14", polys: polysOf(marches1), opacity: 1 }] }],
    moments: [
      { t: "1037-03-12", text: "Battle of Kestrel Pass", note: "[[Battle of Kestrel Pass]]", pos: P("Kestrel Hold"), icon: "⚔" },
      { t: "1037-09-14", text: "Battle of Greyford", note: "[[Battle of Greyford]]", pos: B, icon: "⚔" },
      { t: "1038-06-02", text: "The siege of Port Salen begins", note: "[[Siege of Port Salen]]", pos: P("Port Salen") },
      { t: "1038-09-14", text: "Port Salen falls", pos: P("Port Salen") },
      { t: "1038-11-20", text: "Greyford burns", note: "[[Burning of Greyford]]", pos: P("Greyford"), icon: "🔥" },
      { t: "1039-08-20", text: "Treaty of Thessa", note: "[[Treaty of Thessa]]", pos: P("Thessa") },
    ],
  }));
  write(root, "History/The Salt War.md", fm({ type: "war", "fc-date": "1036-05", "fc-end": "1039-08-20", participants: ["[[House Aldor]]", "[[The Silver Concord]]"], scenario: "[[salt-war.scenario.json]]" }) +
    `# The Salt War

[[Aldor]] against [[The Silver Concord]] over the salt roads. Open the war view to watch the armies march; on the world map, the time bar plays it.

## Opening moves
The Concord gathered its host at [[Duskmere]] while [[Queen Isra]] held the royal army at [[Varn]].

## Kestrel Pass and Greyford
Aldor held the northern pass at [[Battle of Kestrel Pass]], then met the Concord's host at the ford above [[Greyford]] ([[Battle of Greyford]]).

## The siege of Port Salen
The Concord turned west and besieged [[Port Salen]]. The relief failed, and the harbour fell in Harvest 1038.

## Fire and treaty
The Concord burned [[Greyford]] in revenge for the ford, and the [[Treaty of Thessa]] ended the war with Port Salen in Concord hands.
`);
  return count;
}

if (args[0] === "--stress") {
  const n = Number(args[1] ?? 10000), out = resolve(args[2] ?? join(here, "..", ".out", "stress-vault"));
  console.log(`wrote ${stress(out, n)} notes to ${out}`);
} else {
  const out = resolve(args[0] ?? join(here, "..", "examples", "Erathis"));
  console.log(`wrote ${erathis(out)} notes to ${out}`);
}
