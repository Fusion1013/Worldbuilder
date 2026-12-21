/**
 * The population calculator's world profile (POPULATION.md §12.1): `_worldbuilder/calc/population.yaml`
 * holds diets, crops, rotations, tech tiers, modifiers and world-wide defaults. A world without the
 * file gets the starter profile in memory, so the calculator works with no setup.
 */
import { parse as parseYaml } from "yaml";
import { WB_FOLDER } from "../world.ts";

export const POPULATION_PATH = `${WB_FOLDER}/calc/population.yaml`;

/** How the hinterland is counted (§4.5). `farming`: everyone farms (villages); `auto` picks by size. */
export const HINTERLAND_MODES = ["auto", "town", "with-farmers", "farming"] as const;
export type HinterlandMode = (typeof HINTERLAND_MODES)[number];

export interface DietDef { label: string; kcal?: number; grainShare?: number; milling?: number }
export interface CropDef { label: string; gross?: number; seed?: number; losses?: number; kcalPerKg?: number }
export interface RotationDef { label: string; cropped?: number; harvests?: number }
/** A tech tier or other preset: a partial set of coefficients. */
export interface PresetDef { label: string; values: Record<string, number | string | Record<string, number>> }

/** One change to one coefficient: base → additions → multipliers → caps → overrides (§7.3). */
export interface ModOp { coeff: string; op: "add" | "mul" | "max" | "min" | "set"; value: number; text: string }
export interface ModifierDef { id: string; label: string; ops: ModOp[]; secret: boolean }

/** How much of a kind of land each use can take (0–1), and how hard it is to cross (POPULATION.md §5.3). */
export interface LandEntry { settle?: number; arable?: number; pasture?: number; woodland?: number; cost?: number }
export const RING_MODES = ["auto", "circles", "terrain"] as const;
export type RingMode = (typeof RING_MODES)[number];

/** The hinterland on the map: ring mode, walking limits, village spacing, land usability and travel costs. */
export interface MapSettings {
  rings: RingMode;
  /** auto: terrain when at least this share of the circle hinterland has terrain or biome from zones. */
  coverage: number;
  walkKm: number;
  marketKm: number;
  spacingKm: number;
  rivers: { widthKm: number; cost: number };
  roads: { widthKm: number; cost: number };
  /** Keyed by environment value (terrain or biome); `default` for land no zone describes. */
  land: Map<string, LandEntry>;
}

export interface PopulationProfile {
  map: MapSettings;
  diets: Map<string, DietDef>;
  crops: Map<string, CropDef>;
  rotations: Map<string, RotationDef>;
  techs: Map<string, PresetDef>;
  modifiers: Map<string, ModifierDef>;
  /** World-wide defaults (lowest priority after the built-in values). */
  defaults: Record<string, number | string | Record<string, number>>;
  /** True when there was no population.yaml and the starter profile stands in. */
  starter: boolean;
  errors: string[];
}

export const STARTER_POPULATION = `# The population calculator's profile (POPULATION.md). Every number here is a starting point:
# change it, and every settlement's figures follow. Notes can override any default by its name
# (crop: rye, farm-area: 8, yield-mod: 1.2), at any date (farm-area@1020: 10).

defaults:
  tech: high-medieval
  diet: northern-peasant
  crops: { wheat: 1 }
  rotation: three-field
  hinterland: auto          # auto, town, with-farmers or farming
  village-below: 1000       # auto: below this, or size hamlet/village, everyone farms
  family-size: 5            # people per household
  farm-area: 6              # ha of arable a farm family works
  density: 150              # people per ha of built-up area
  gardens: 0.02             # ha of gardens and orchards per town dweller
  pasture-ratio: 0.5        # pasture and meadow per ha of arable
  woodland: 0.4             # ha of managed woodland per person fed
  imports: 0                # share of the town's grain brought in from elsewhere
  urban-min: 0.05           # the plausible band for the share of people not farming
  urban-max: 0.2

diets:
  northern-peasant: { label: Northern peasant, kcal: 2300, grain-share: 0.8, milling: 0.15 }
  coastal:          { label: Coastal, kcal: 2300, grain-share: 0.6, milling: 0.15 }
  pastoral:         { label: Pastoral, kcal: 2400, grain-share: 0.45, milling: 0.15 }
  rice-farmer:      { label: Rice farmer, kcal: 2200, grain-share: 0.85, milling: 0.25 }
  noble:            { label: Noble table, kcal: 2800, grain-share: 0.55, milling: 0.1 }

# gross and seed in kg per ha cropped; losses as a share; kcal per kg of grain
crops:
  wheat:  { label: Wheat,  gross: 650,  seed: 160, losses: 0.1,  kcal-per-kg: 3300 }
  rye:    { label: Rye,    gross: 600,  seed: 150, losses: 0.1,  kcal-per-kg: 3200 }
  barley: { label: Barley, gross: 700,  seed: 180, losses: 0.1,  kcal-per-kg: 3300 }
  oats:   { label: Oats,   gross: 550,  seed: 170, losses: 0.12, kcal-per-kg: 3000 }
  rice:   { label: Rice (paddy), gross: 1500, seed: 60, losses: 0.12, kcal-per-kg: 3600 }
  maize:  { label: Maize,  gross: 1200, seed: 25,  losses: 0.12, kcal-per-kg: 3600 }
  potato: { label: Potato (grain equivalent), gross: 2500, seed: 400, losses: 0.15, kcal-per-kg: 3300 }

# cropped: the share of arable sown each year; harvests: crops a year on the sown land
rotations:
  two-field:   { label: Two-field (half fallow), cropped: 0.5 }
  three-field: { label: Three-field (a third fallow), cropped: 0.6667 }
  four-course: { label: Four-course (no fallow), cropped: 1 }
  paddy:       { label: Paddy, double-cropped, cropped: 1, harvests: 2 }
  slash-burn:  { label: Slash and burn, cropped: 0.15 }

# tech tiers set several coefficients at once; a note's own values still win
tech:
  bronze-age:    { label: Bronze Age,    rotation: two-field,   farm-area: 4, yield: 0.8,  losses: 0.15 }
  classical:     { label: Classical,     rotation: two-field,   farm-area: 5, yield: 0.95 }
  early-medieval: { label: Early medieval, rotation: two-field, farm-area: 5, yield: 0.85 }
  high-medieval: { label: High medieval, rotation: three-field, farm-area: 6, yield: 1 }
  renaissance:   { label: Renaissance,   rotation: three-field, farm-area: 8, yield: 1.3, losses: 0.08 }
  early-industrial: { label: Early industrial, rotation: four-course, farm-area: 12, yield: 2, losses: 0.06 }
  magitech:      { label: Magitech,      rotation: four-course, farm-area: 20, yield: 3, losses: 0.03 }

# modifiers change coefficients: ×1.5 multiplies, +0.1 adds, "=3" sets, "max 0.2" caps
modifiers:
  druidic-blessing:   { label: Druidic blessing, yield: ×1.5 }
  plant-growth-spell: { label: Plant growth spell, yield: ×2 }
  golem-ploughs:      { label: Golem ploughs, farm-area: ×3 }
  heavy-plough:       { label: Heavy plough, farm-area: ×1.4, yield: ×1.1 }
  preserving-wards:   { label: Preserving wards, losses: "max 0.02" }
  blight:             { label: Blight, yield: ×0.4 }
  cursed-soil:        { label: Cursed soil, yield: ×0.6, secret: true }

# The hinterland on the map (POPULATION.md §5). land: the share of each kind of land each use can take
# (settle: built-up and gardens), and cost: how hard it is to cross. Keys are terrain or biome values;
# a value's parents count too (high-mountains uses mountains). Where terrain and biome both say
# something, the stricter share and the higher cost win.
map:
  rings: auto               # auto, circles or terrain
  terrain-coverage: 0.8     # auto: terrain rings when this share of the land is described by zones
  walk-km: 4.5              # a farmer's walk out to the fields
  market-km: 12             # a half day's cart ride to market
  village-spacing-km: 8     # suggested satellite villages keep this far apart
  rivers: { width-km: 1, cost: 0.35 }
  roads:  { width-km: 0.5, cost: 0.5 }
  land:
    default:   { settle: 1, arable: 0.85, pasture: 0.9, woodland: 1, cost: 1 }
    farmland:  { arable: 1 }
    plains:    { arable: 0.9 }
    steppe:    { arable: 0.5, pasture: 1 }
    rough:     { arable: 0.5, pasture: 0.8, cost: 1.5 }
    hills:     { arable: 0.6, pasture: 0.9, cost: 1.4 }
    mountains: { settle: 0.2, arable: 0.05, pasture: 0.4, woodland: 0.5, cost: 3 }
    wet:       { settle: 0.2, arable: 0.1, pasture: 0.4, woodland: 0.3, cost: 2.5 }
    ice:       { settle: 0, arable: 0, pasture: 0.05, woodland: 0, cost: 4 }
    sand:      { settle: 0.3, arable: 0.05, pasture: 0.15, woodland: 0, cost: 2 }
    forest:    { arable: 0.3, pasture: 0.4, woodland: 1, cost: 1.5 }
    grassland: { arable: 0.8, pasture: 1 }
    wetland:   { settle: 0.2, arable: 0.1, pasture: 0.4, cost: 2.5 }
    alpine:    { settle: 0.2, arable: 0.02, pasture: 0.5, cost: 3 }
`;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const label = (v: unknown, id: string) => (typeof v === "string" && v.trim() ? v.trim() : id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()));

/**
 * "×1.5", "x1.5", "*1.5", "+0.1", "-0.1", "=3", "max 0.2", "min 1". A bare number adds, because YAML
 * reads `+0.1` and `-0.1` as plain numbers; setting needs "=3".
 */
export function parseModOp(coeff: string, v: unknown): ModOp | string {
  if (isNum(v)) return { coeff, op: "add", value: v, text: v < 0 ? String(v) : `+${v}` };
  if (typeof v !== "string") return `${coeff}: expected a change like ×1.5, +0.1 or =3`;
  const s = v.trim();
  const m = /^(×|x|\*|\+|-|=|max\s+|min\s+)\s*(-?\d+(?:\.\d+)?)$/i.exec(s);
  if (!m) return `${coeff}: "${s}" isn't a change (use ×1.5, +0.1, =3, max 0.2)`;
  const sym = m[1].trim().toLowerCase(), n = Number(m[2]);
  const op = sym === "+" ? "add" : sym === "-" ? "add" : sym === "=" ? "set" : sym === "max" ? "min" : sym === "min" ? "max" : "mul";
  // "max 0.2" means "at most 0.2", a cap from above: min(value, 0.2)
  return { coeff, op, value: sym === "-" ? -n : n, text: s };
}

function readMap<T>(raw: unknown, what: string, errors: string[], read: (id: string, d: any) => T): Map<string, T> {
  const out = new Map<string, T>();
  if (raw === undefined || raw === null) return out;
  if (typeof raw !== "object" || Array.isArray(raw)) { errors.push(`${what} should be a map of names to settings`); return out; }
  for (const [id, d] of Object.entries<any>(raw)) out.set(id, read(id, d && typeof d === "object" ? d : {}));
  return out;
}

const shareOf = (v: unknown, key: string, where: string, errors: string[]) => {
  if (v === undefined) return undefined;
  if (!isNum(v) || v < 0 || v > 1) { errors.push(`${where}: ${key} should be a share from 0 to 1`); return undefined; }
  return v;
};
const posOf = (v: unknown, key: string, where: string, errors: string[]) => {
  if (v === undefined) return undefined;
  if (!isNum(v) || v < 0) { errors.push(`${where}: ${key} should be a number of 0 or more`); return undefined; }
  return v;
};

/** Keys a preset or the defaults block may set that aren't plain numbers. */
const TEXT_KEYS = new Set(["tech", "diet", "rotation", "crop", "hinterland"]);

function readValues(d: any, where: string, errors: string[]): Record<string, number | string | Record<string, number>> {
  const out: Record<string, number | string | Record<string, number>> = {};
  for (const [k, v] of Object.entries<any>(d)) {
    if (k === "label") continue;
    if (k === "crops") {
      if (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every(isNum)) out[k] = v as Record<string, number>;
      else errors.push(`${where}: crops should map crop names to shares, like { wheat: 0.7, rye: 0.3 }`);
    } else if (TEXT_KEYS.has(k)) {
      if (typeof v === "string" && v.trim()) out[k] = v.trim(); else errors.push(`${where}: ${k} should be a name`);
    } else if (isNum(v)) out[k] = v;
    else errors.push(`${where}: ${k} should be a number`);
  }
  return out;
}

export function parsePopulationProfile(text: string | null | undefined): PopulationProfile {
  const starter = text === null || text === undefined;
  const p: PopulationProfile = { map: defaultMap(), diets: new Map(), crops: new Map(), rotations: new Map(), techs: new Map(), modifiers: new Map(), defaults: {}, starter, errors: [] };
  let raw: any;
  try { raw = parseYaml(starter ? STARTER_POPULATION : text) ?? {}; } catch (e) { p.errors.push("population.yaml can't be read: " + (e instanceof Error ? e.message : String(e))); return p; }
  if (!raw || typeof raw !== "object") return p;
  const E = p.errors;
  if (raw.defaults !== undefined) {
    if (raw.defaults && typeof raw.defaults === "object") p.defaults = readValues(raw.defaults, "defaults", E);
    else E.push("defaults should be a map");
  }
  p.diets = readMap(raw.diets, "diets", E, (id, d) => ({
    label: label(d.label, id), kcal: posOf(d.kcal, "kcal", `diets.${id}`, E),
    grainShare: shareOf(d["grain-share"], "grain-share", `diets.${id}`, E), milling: shareOf(d.milling, "milling", `diets.${id}`, E),
  }));
  p.crops = readMap(raw.crops, "crops", E, (id, d) => ({
    label: label(d.label, id), gross: posOf(d.gross, "gross", `crops.${id}`, E), seed: posOf(d.seed, "seed", `crops.${id}`, E),
    losses: shareOf(d.losses, "losses", `crops.${id}`, E), kcalPerKg: posOf(d["kcal-per-kg"], "kcal-per-kg", `crops.${id}`, E),
  }));
  p.rotations = readMap(raw.rotations, "rotations", E, (id, d) => ({
    label: label(d.label, id), cropped: shareOf(d.cropped, "cropped", `rotations.${id}`, E), harvests: posOf(d.harvests, "harvests", `rotations.${id}`, E),
  }));
  p.techs = readMap(raw.tech, "tech", E, (id, d) => ({ label: label(d.label, id), values: readValues(d, `tech.${id}`, E) }));
  p.modifiers = readMap(raw.modifiers, "modifiers", E, (id, d) => {
    const ops: ModOp[] = [];
    for (const [k, v] of Object.entries<any>(d)) {
      if (k === "label" || k === "secret") continue;
      const op = parseModOp(k, v);
      if (typeof op === "string") E.push(`modifiers.${id}: ${op}`); else ops.push(op);
    }
    return { id, label: label(d.label, id), ops, secret: d.secret === true };
  });
  if (raw.map !== undefined) readMapSettings(raw.map, p.map, E);
  for (const [where, ref, map] of [["defaults", p.defaults.diet, p.diets], ["defaults", p.defaults.rotation, p.rotations], ["defaults", p.defaults.tech, p.techs]] as const) {
    if (typeof ref === "string" && !map.has(ref)) E.push(`${where} names "${ref}", which the profile doesn't define`);
  }
  return p;
}

const defaultMap = (): MapSettings => ({
  rings: "auto", coverage: 0.8, walkKm: 4.5, marketKm: 12, spacingKm: 8,
  rivers: { widthKm: 1, cost: 0.35 }, roads: { widthKm: 0.5, cost: 0.5 },
  land: new Map([["default", { settle: 1, arable: 0.85, pasture: 0.9, woodland: 1, cost: 1 }]]),
});

function readMapSettings(raw: any, m: MapSettings, E: string[]) {
  if (!raw || typeof raw !== "object") { E.push("map should be a map of settings"); return; }
  if (raw.rings !== undefined) {
    if ((RING_MODES as readonly string[]).includes(raw.rings)) m.rings = raw.rings; else E.push(`map.rings should be one of ${RING_MODES.join(", ")}`);
  }
  m.coverage = shareOf(raw["terrain-coverage"], "terrain-coverage", "map", E) ?? m.coverage;
  m.walkKm = posOf(raw["walk-km"], "walk-km", "map", E) ?? m.walkKm;
  m.marketKm = posOf(raw["market-km"], "market-km", "map", E) ?? m.marketKm;
  m.spacingKm = posOf(raw["village-spacing-km"], "village-spacing-km", "map", E) ?? m.spacingKm;
  for (const k of ["rivers", "roads"] as const) {
    const d = raw[k];
    if (d === undefined) continue;
    if (!d || typeof d !== "object") { E.push(`map.${k} should be { width-km, cost }`); continue; }
    m[k] = { widthKm: posOf(d["width-km"], "width-km", `map.${k}`, E) ?? m[k].widthKm, cost: posOf(d.cost, "cost", `map.${k}`, E) ?? m[k].cost };
  }
  if (raw.land !== undefined) {
    if (!raw.land || typeof raw.land !== "object" || Array.isArray(raw.land)) { E.push("map.land should map terrain or biome values to shares"); return; }
    for (const [id, d] of Object.entries<any>(raw.land)) {
      const where = `map.land.${id}`;
      if (!d || typeof d !== "object") { E.push(`${where} should be a map like { arable: 0.5, cost: 2 }`); continue; }
      const e: LandEntry = {};
      for (const k of ["settle", "arable", "pasture", "woodland"] as const) { const v = shareOf(d[k], k, where, E); if (v !== undefined) e[k] = v; }
      const c = posOf(d.cost, "cost", where, E);
      if (c !== undefined) e.cost = c;
      for (const k of Object.keys(d)) if (!["settle", "arable", "pasture", "woodland", "cost"].includes(k)) E.push(`${where}: "${k}" isn't one of settle, arable, pasture, woodland, cost`);
      m.land.set(id, id === "default" ? { ...m.land.get("default"), ...e } : e);
    }
  }
}
