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
import { addItem, newArt, paintArea, polyArea, simplify, union, writeArt, writeShapeFile } from "../packages/core/src/index.ts";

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
  return h * 0.85 + Math.max(m1, m2) * 0.5 - 0.2;
}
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
  const q = (v) => typeof v === "string" && (/^\[\[/.test(v) || /[:#@]/.test(v) || /^[\d-]+$/.test(v)) ? JSON.stringify(v) : String(v);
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
# time: dates are in this calendar (_worldbuilder/calendars/imperial.yaml)
default-calendar: imperial
present: "1040-04-15"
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
    Duskmere: { "population@0755": 200, "population@0950": 2500 },
    "Kestrel Hold": { "garrison@0702": 120, "garrison@1036": 1600, "garrison@1039": 400 },
  };
  const places = [
    ["Varn", "capital", vx, vy, { region: "[[Aldor]]", population: 84000, ruler: "[[Queen Isra]]", size: "metropolis", tags: ["major", "port"] }, "Capital of [[Aldor]] and seat of [[Queen Isra]]. River trade comes down from [[Greyford]] and [[Kestrel Hold]]."],
    ["Greyford", "city", 1460, 1180, { region: "[[Aldor]]", population: 21000, size: "city", allies: ["[[Varn]]"] }, "Ford town on the Grey. Grain for [[Varn]]."],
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
    ["Smugglers' Cove", "landmark", 700, 820, { secret: true }, "Hidden landing used by the [[Duskmere]] smugglers. Players haven't found it yet."],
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
    "# Queen Isra\n\nRuler of [[Aldor]] from [[Varn]]. Distrusts [[Doge Merrow]].\n\n> [!secret] GM only\n> She is secretly funding the smugglers of [[Duskmere]].\n");
  write(root, "People/Doge Merrow.md", fm({ type: "character", "fc-date": "0990", home: "[[Thessa]]", faction: "[[The Silver Concord]]" }) +
    "# Doge Merrow\n\nElected ruler of [[Thessa]].\n");
  write(root, "People/Old Hesk.md", fm({ type: "character", home: "[[The Drowned Lantern]]" }) + "# Old Hesk\n\nRuns [[The Drowned Lantern]]. Knows everyone on the docks.\n");
  write(root, "Factions/House Aldor.md", fm({ type: "faction", "fc-date": "0562-01-01", leader: "[[Queen Isra]]", enemies: ["[[The Silver Concord]]"] }) + "# House Aldor\n\nRoyal house of [[Aldor]]. Members: [[Queen Isra]].\n");
  write(root, "Factions/The Silver Concord.md", fm({ type: "faction", "fc-date": "0598", leader: "[[Doge Merrow]]" }) + "# The Silver Concord\n\nMerchant league of [[Thessa]] and [[Coral Reach]].\n");
  write(root, "GM/Smuggling Ring.md", fm({ type: "faction", leader: "[[Old Hesk]]" }) +
    "# Smuggling Ring\n\nEverything in the GM folder is GM-only (see `secret-folders` in the config). Runs goods from [[Smugglers' Cove]] through [[Duskmere]] to [[Port Salen]], funded by [[Queen Isra]].\n");
  write(root, "Welcome.md", "# Welcome to Erathis\n\nA small sample world for Worldbuilder. Open this folder in Obsidian too: both apps edit the same files.\n\n- Start at [[Varn]] or the [[Erathis]] map. Double-click Varn to drill into [[Varn City]], then the Drowned Lantern.\n- Places have `type`, `space` and `coords` properties. Types are described in `_worldbuilder/types/`.\n- Try the filter box: `population >= 10000`, `tag:port`, `region = [[Aldor]]`.\n- Press play on the time bar under the map: 500 years of Erathis go by. Open the Timeline view to see it all at once.\n\n## Recent history\n\n```dataview\nTABLE fc-date AS \"When\", at AS \"Where\"\nFROM \"History\"\nWHERE fc-date >= \"1036\"\nSORT fc-date ASC\n```\n");
  const geoCount = geography(root, where);
  return 5 + places.length + varnPlaces.length + rooms.length + 8 + historyCount + geoCount;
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

if (args[0] === "--stress") {
  const n = Number(args[1] ?? 10000), out = resolve(args[2] ?? join(here, "..", ".out", "stress-vault"));
  console.log(`wrote ${stress(out, n)} notes to ${out}`);
} else {
  const out = resolve(args[0] ?? join(here, "..", "examples", "Erathis"));
  console.log(`wrote ${erathis(out)} notes to ${out}`);
}
