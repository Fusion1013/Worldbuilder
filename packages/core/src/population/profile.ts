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
/** `services` ops change service counts; their `coeff` is a service id or a category (§8.1, open question 7). */
export interface ModifierDef { id: string; label: string; ops: ModOp[]; services: ModOp[]; secret: boolean }

/** Who a service draws its customers from (§8.1). `region` waits for settlement systems (§9). */
export const SERVED = ["local", "catchment"] as const;
export type Served = (typeof SERVED)[number];
export const SERVICE_UNITS = ["businesses", "people", "households"] as const;
export type ServiceUnit = (typeof SERVICE_UNITS)[number];
/** One row of the service table: one per `sv` people, or (for people and households) one per `per`. */
export interface ServiceDef {
  id: string; label: string; category: string;
  /** People per one (sv for businesses, per for people and households). */
  per: number;
  unit: ServiceUnit;
  served: Served;
  /** None below this many served people. */
  min?: number;
  /** count = (served / per) ^ scale. */
  scale: number;
  /** A where-query against the settlement's locality. */
  requires?: string;
  /** Profile modifiers that always apply to this service. */
  modifiers: string[];
  /** How far people go for it, in km (default: services-range-km). */
  rangeKm?: number;
  /** Note type for Create notes. */
  type?: string;
}
export interface ServiceSettings { rangeKm: number; table: Map<string, ServiceDef> }

/** Population over time (POPULATION.md §6). */
export const GROWTH_MODELS = ["exponential", "logistic", "components"] as const;
export type GrowthModel = (typeof GROWTH_MODELS)[number];
export const FIT_BY = ["rate", "migration"] as const;
export type FitBy = (typeof FIT_BY)[number];
export interface GrowthSettings {
  model: GrowthModel;
  /** What the fit between dated values solves for. */
  fit: FitBy;
  /** Natural increase per year with room to grow (r), and the birth rate it splits into (components). */
  rate: number;
  birth: number;
  /** Cities above urbanAbove people lose this much natural increase a year (the urban graveyard). */
  urbanGraveyard: number;
  urbanAbove: number;
  /** K: the people the land within this many km can feed. */
  capacityKm: number;
  /** Years the curve runs past the last date. */
  horizonYears: number;
  /** Hints above this rate sustained for a century. */
  plausibleRate: number;
  /** Events this close to a settlement (km) affect it. */
  eventRadiusKm: number;
  /** Share of a food shortfall (beyond storage) that dies or leaves in a year. */
  famine: number;
}

/** Trade (POPULATION.md §4.4): import caps by access, carriage costs by mode, and how far grain goes. */
export const ACCESS = ["land", "road", "river", "coast", "port", "major-port"] as const;
export type Access = (typeof ACCESS)[number];
export interface TradeSettings {
  /** The most of its grain a settlement can import, by its best access. */
  caps: Record<Access, number>;
  /** Cost of carrying grain a km, by mode (sea 1). */
  costs: { sea: number; river: number; road: number; land: number };
  /** Grain goes no further than this cost (a road's 200 km at 20). */
  maxCost: number;
  /** A settlement this close to a route or river is on it. */
  snapKm: number;
  /** Settlements this close trade overland without a road. */
  overlandKm: number;
  /** Grain goes through portals, unless one says `trade: false`. Off: only through those that say `trade: true`. */
  portals: boolean;
  /** A portal carries grain to and from settlements this close to its ends: a day's haul. */
  portalKm: number;
}

/** A people with its own needs and growth (§10.1). */
export interface SpeciesDef {
  id: string; label: string;
  /** × food energy. */
  kcal: number;
  /** × natural increase. */
  growth: number;
  /** Life expectancy at birth, and age of adulthood (years). */
  life: number;
  maturity: number;
}

/** Settlement systems (§9). */
export interface RegionSettings {
  /** Market towns this far apart serve their land without gaps or overlaps (a day's round trip). */
  marketSpacingKm: number;
  /** A market town has at least this many people. */
  marketAbove: number;
  /** Share of a settlement a year that moves when another is much more attractive (gravity migration). */
  migrationRate: number;
  /** Rank-size: flagged when a settlement is this many times off the rule. */
  rankTolerance: number;
}
/** An effect amount and how long it lasts: years, or the event's own span. */
export interface TimedEffect { value: number; years: number | "duration" }
export interface EventEffectDef {
  /** Share killed or fled at once. */
  instant?: number;
  /** Extra deaths a year, as a share. */
  mortality?: TimedEffect;
  /** Extra births a year, as a share (a rebound). */
  birth?: TimedEffect;
  /** Harvest multiplier (moves K). */
  yield?: TimedEffect;
  /** Grain import share while it lasts (moves K). */
  imports?: TimedEffect;
  /** Words in a note's title that make it this kind ("Plague of Varn"). */
  words: string[];
}
export const EFFECT_KEYS = ["instant", "mortality", "birth", "yield", "imports"] as const;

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

/** How long a year is: it sets how much food a person needs in one, and how far a month of grain goes. */
export interface YearLength { days: number; months: number }
/** The year when there is no vault to ask. A vault passes its default calendar's. */
export const EARTH_YEAR: YearLength = { days: 365, months: 12 };

export interface PopulationProfile {
  /** From the world's default calendar, not from population.yaml. */
  year: YearLength;
  map: MapSettings;
  diets: Map<string, DietDef>;
  crops: Map<string, CropDef>;
  rotations: Map<string, RotationDef>;
  techs: Map<string, PresetDef>;
  modifiers: Map<string, ModifierDef>;
  services: ServiceSettings;
  growth: GrowthSettings;
  trade: TradeSettings;
  species: Map<string, SpeciesDef>;
  regions: RegionSettings;
  /** Default effects per event kind (a type name, or a word in the title). */
  events: Map<string, EventEffectDef>;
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
  exports: 0                # share more than it eats that the land must grow, to sell
  variance: 0.25            # year-to-year swing of the harvest (coefficient of variation)
  storage: 2                # months of grain kept against a bad year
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
  # services: changes to service counts, by service or by category (a culture note can list these too)
  pious:              { label: Pious, services: { religion: ×1.5 } }
  high-magic:         { label: High magic, services: { magic: ×2 } }
  mage-ban:           { label: Magic banned, services: { magic: "=0" } }
  seafaring:          { label: Seafaring, services: { maritime: ×1.5 } }
  # variance and storage: steadier harvests and full granaries (food security, the Monte Carlo band)
  weather-magic:      { label: Weather magic, variance: ×0.4 }
  royal-granaries:    { label: Royal granaries, storage: +6 }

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

# Services (POPULATION.md §8): one business per sv people, or for people and households one per per.
# served: local (the settlement) or catchment (plus its farmers and the villages too small to have one,
# which come here instead, within range-km). min: none below this many served people.
# scale: count = (served / sv) ^ scale; above 1 for trades that cluster in cities, below 1 for basics.
# requires: a where-query (coast, river, magic >= 3). type: the note type Create notes suggests.
# Counts are rounded the same way every time for a settlement: the fraction is its chance of one more.
services-range-km: 30
services:
  shoemaker:      { sv: 150,  category: trade }
  tailor:         { sv: 250,  category: trade }
  carpenter:      { sv: 550,  category: trade }
  mason:          { sv: 500,  category: trade, min: 400 }
  weaver:         { sv: 600,  category: trade }
  potter:         { sv: 800,  category: trade, served: catchment }
  cooper:         { sv: 700,  category: trade }
  chandler:       { sv: 700,  category: trade }
  saddler:        { sv: 1000, category: trade, min: 500 }
  blacksmith:     { sv: 1500, category: trade, served: catchment, min: 300 }
  tanner:         { sv: 2000, category: trade, served: catchment, requires: "river or coast or lake" }
  ropemaker:      { sv: 1900, category: trade, min: 1000 }
  locksmith:      { sv: 1900, category: trade, min: 1500 }
  cutler:         { sv: 2300, category: trade, min: 1500 }
  jeweler:        { sv: 400,  category: trade, min: 2000, scale: 0.9 }
  baker:          { sv: 800,  category: food }
  butcher:        { sv: 1200, category: food }
  miller:         { sv: 1000, category: food, served: catchment }
  brewer:         { sv: 1400, category: food }
  fishmonger:     { sv: 1200, category: food, requires: "coast or river or lake" }
  spice-merchant: { sv: 1400, category: food, min: 3000, scale: 1.15 }
  tavern:         { sv: 400,  category: hospitality, type: tavern }
  inn:            { sv: 2000, category: hospitality, served: catchment, requires: "road or river or coast", type: tavern }
  bathhouse:      { sv: 1900, category: hospitality, min: 1500 }
  shrine:         { sv: 400,  category: religion, scale: 0.9, type: temple }
  temple:         { sv: 1500, category: religion, served: catchment, scale: 0.9, min: 800, type: temple }
  clergy:         { per: 40,  category: religion, unit: people }
  herbalist:      { sv: 1000, category: health }
  physician:      { sv: 1700, category: health, min: 1000 }
  healers-house:  { sv: 6000, category: health, min: 4000 }
  scribe:         { sv: 2000, category: learning, min: 1000 }
  bookseller:     { sv: 6300, category: learning, min: 5000, scale: 1.15 }
  school:         { sv: 3000, category: learning, min: 2000 }
  university:     { sv: 40000, category: learning, min: 25000, scale: 1.2 }
  market:         { sv: 5000, category: trade, served: catchment, min: 500, scale: 0.85, type: market }
  guard:          { per: 150, category: government, unit: people }
  noble-house:    { per: 200, category: government, unit: households }
  magistrate:     { sv: 5000, category: government, min: 2000 }
  shipwright:     { sv: 3000, category: maritime, requires: coast, min: 1000 }
  sailor:         { per: 40,  category: maritime, unit: people, requires: coast }
  fisher:         { per: 60,  category: maritime, unit: people, requires: "coast or lake" }
  hedge-wizard:   { sv: 1500, category: magic, served: catchment, requires: "magic >= 1" }
  magic-shop:     { sv: 2800, category: magic, requires: "magic >= 3" }
  alchemist:      { sv: 4000, category: magic, min: 2000 }
  enchanter:      { sv: 8000, category: magic, min: 5000, scale: 1.15, requires: "magic >= 3" }

# Population over time (POPULATION.md §6). model: exponential, logistic (growth slows as people near K,
# what the land within capacity-km can feed) or components (births and deaths shown apart). Between
# two dated values the curve is fitted by the growth rate, or by migration (fit: migration).
growth:
  model: logistic
  fit: rate
  rate: 0.005               # natural increase a year with room to grow
  birth: 0.04               # components: births a year; deaths make up the rest
  urban-graveyard: -0.005   # cities above urban-above lose this from natural increase, and draw migrants
  urban-above: 10000
  capacity-km: 25           # K: the people the land within this reach can feed
  horizon-years: 60         # the curve runs this far past the last date
  plausible-rate: 0.01      # hint when a rate above this lasts a century
  event-radius-km: 10       # events this close to a settlement affect it
  famine: 0.5               # share of a food shortfall (beyond storage) that dies or leaves a year

# What events do to a settlement, by kind: the note's pop-kind, a word in its title, or its type.
# instant: share lost at once. mortality and birth: extra a year, for [amount, how long]. yield and
# imports: moves what the land can feed while it lasts. "duration" is the event's own span.
# A note overrides any of them with pop-instant, pop-mortality (and pop-mortality-years), and so on.
event-effects:
  plague:  { instant: 0, mortality: [0.12, 2y], birth: [0.01, 10y], words: [plague, pox, pestilence] }
  famine:  { mortality: [0.05, 1y], yield: [0.5, 1y], words: [famine, hunger] }
  siege:   { instant: 0.05, yield: [0.3, 1y], imports: [0, duration], words: [siege] }
  sack:    { instant: 0.3, words: [sack, sacking, burning, razing] }
  battle:  { instant: 0.01, words: [battle] }
  war:     { yield: [0.85, duration], mortality: [0.005, duration], words: [war] }
  fire:    { instant: 0.01, words: [fire] }
  flood:   { instant: 0.01, yield: [0.7, 1y], words: [flood] }
  storm:   { yield: [0.9, 1y], words: [storm] }
  harvest: { yield: [1.15, 1y], words: [harvest] }
  blockade: { imports: [0, duration], words: [blockade, embargo] }

# Trade (POPULATION.md §4.4). caps: the most of its grain a settlement can bring in, by its best access
# (a port is a note tagged port or with port: true; major-port also has the tag major). costs: carrying
# grain a km, by sea, river, road and overland; grain goes no further than max-cost (200 km by road).
# A siege or blockade (imports: 0) closes a settlement to the trade that passes through it.
trade:
  caps: { land: 0.02, road: 0.05, river: 0.3, coast: 0.5, port: 0.6, major-port: 0.9 }
  costs: { sea: 1, river: 5, road: 20, land: 40 }
  max-cost: 4000
  snap-km: 5                # this close to a route or river is on it
  overland-km: 60           # settlements this close trade without a road
  portals: false            # true: grain goes through portals (one with trade: true or false decides for itself)
  portal-km: 30             # a settlement this close to a portal can use it

# Peoples (§10.1). A settlement's species: { human: 0.7, elf: 0.2 } mixes them. kcal and growth multiply
# food energy and natural increase; life is life expectancy at birth, maturity the age of adulthood.
species:
  human:    { kcal: 1,    growth: 1,    life: 35,  maturity: 16 }
  elf:      { kcal: 0.9,  growth: 0.15, life: 300, maturity: 100 }
  dwarf:    { kcal: 1.1,  growth: 0.5,  life: 120, maturity: 30 }
  halfling: { kcal: 1.25, growth: 1.2,  life: 50,  maturity: 20 }
  orc:      { kcal: 1.2,  growth: 1.6,  life: 28,  maturity: 12 }

# Settlement systems (§9): market towns a day's round trip apart, gravity migration, rank-size.
regions:
  market-spacing-km: 30
  market-above: 1000
  migration-rate: 0.01      # a year, toward a much more attractive settlement
  rank-tolerance: 2         # flag a settlement this many times off the rank-size rule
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

export function parsePopulationProfile(text: string | null | undefined, year: YearLength = EARTH_YEAR): PopulationProfile {
  const starter = text === null || text === undefined;
  const p: PopulationProfile = { year, map: defaultMap(), diets: new Map(), crops: new Map(), rotations: new Map(), techs: new Map(), modifiers: new Map(), services: { rangeKm: 30, table: new Map() }, growth: defaultGrowth(), trade: defaultTrade(), species: new Map(), regions: defaultRegions(), events: new Map(), defaults: {}, starter, errors: [] };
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
    const ops: ModOp[] = [], services: ModOp[] = [];
    for (const [k, v] of Object.entries<any>(d)) {
      if (k === "label" || k === "secret") continue;
      if (k === "services") {
        if (!v || typeof v !== "object" || Array.isArray(v)) { E.push(`modifiers.${id}: services should map services or categories to changes, like { religion: ×1.5 }`); continue; }
        for (const [sk, sv] of Object.entries<any>(v)) { const op = parseModOp(sk, sv); if (typeof op === "string") E.push(`modifiers.${id}.services: ${op}`); else services.push(op); }
        continue;
      }
      const op = parseModOp(k, v);
      if (typeof op === "string") E.push(`modifiers.${id}: ${op}`); else ops.push(op);
    }
    return { id, label: label(d.label, id), ops, services, secret: d.secret === true };
  });
  if (raw.map !== undefined) readMapSettings(raw.map, p.map, E);
  if (raw.growth !== undefined) readGrowth(raw.growth, p.growth, E);
  if (raw["event-effects"] !== undefined) p.events = readEvents(raw["event-effects"], E);
  if (raw.trade !== undefined) readTrade(raw.trade, p.trade, E);
  if (raw.regions !== undefined) readRegions(raw.regions, p.regions, E);
  p.species = readMap(raw.species, "species", E, (id, d) => {
    for (const k of Object.keys(d)) if (!["label", "kcal", "growth", "life", "maturity"].includes(k)) E.push(`species.${id}: "${k}" isn't one of label, kcal, growth, life, maturity`);
    return { id, label: label(d.label, id), kcal: posOf(d.kcal, "kcal", `species.${id}`, E) ?? 1, growth: posOf(d.growth, "growth", `species.${id}`, E) ?? 1, life: posOf(d.life, "life", `species.${id}`, E) ?? 35, maturity: posOf(d.maturity, "maturity", `species.${id}`, E) ?? 16 };
  });
  p.services.rangeKm = posOf(raw["services-range-km"], "services-range-km", "the profile", E) ?? p.services.rangeKm;
  p.services.table = readServices(raw.services, E);
  for (const sv of p.services.table.values()) for (const m of sv.modifiers) if (!p.modifiers.has(m)) E.push(`services.${sv.id} names modifier "${m}", which the profile doesn't define`);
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

const SERVICE_KEYS = ["label", "sv", "per", "unit", "category", "served", "min", "scale", "requires", "modifiers", "range-km", "type"];

function readServices(raw: unknown, E: string[]): Map<string, ServiceDef> {
  const out = new Map<string, ServiceDef>();
  if (raw === undefined || raw === null) return out;
  if (typeof raw !== "object" || Array.isArray(raw)) { E.push("services should map service names to settings"); return out; }
  for (const [id, d] of Object.entries<any>(raw)) {
    const where = `services.${id}`;
    if (!d || typeof d !== "object" || Array.isArray(d)) { E.push(`${where} should be a map like { sv: 1500, category: trade }`); continue; }
    for (const k of Object.keys(d)) if (!SERVICE_KEYS.includes(k)) E.push(`${where}: "${k}" isn't one of ${SERVICE_KEYS.join(", ")}`);
    const unit: ServiceUnit = d.unit === undefined ? (d.per !== undefined && d.sv === undefined ? "people" : "businesses") : d.unit === "business" ? "businesses" : d.unit;
    if (!(SERVICE_UNITS as readonly string[]).includes(unit)) { E.push(`${where}: unit should be one of ${SERVICE_UNITS.join(", ")}`); continue; }
    const per = d.sv ?? d.per;
    if (!isNum(per) || per <= 0) { E.push(`${where}: needs sv (people per business) or per (people per one), a number above 0`); continue; }
    const served = d.served ?? "local";
    if (!(SERVED as readonly string[]).includes(served)) E.push(`${where}: served should be local or catchment${served === "region" ? " (region comes with settlement systems)" : ""}`);
    const scale = d.scale === undefined ? 1 : d.scale;
    if (!isNum(scale) || scale <= 0) E.push(`${where}: scale should be a number above 0`);
    const mods = d.modifiers === undefined ? [] : Array.isArray(d.modifiers) ? d.modifiers : [d.modifiers];
    out.set(id, {
      id, label: label(d.label, id), category: typeof d.category === "string" && d.category.trim() ? d.category.trim() : "other",
      per, unit, served: (SERVED as readonly string[]).includes(served) ? served : "local",
      min: posOf(d.min, "min", where, E), scale: isNum(scale) && scale > 0 ? scale : 1,
      requires: typeof d.requires === "string" && d.requires.trim() ? d.requires.trim() : undefined,
      modifiers: mods.filter((m: unknown): m is string => typeof m === "string"),
      rangeKm: posOf(d["range-km"], "range-km", where, E),
      type: typeof d.type === "string" && d.type.trim() ? d.type.trim() : undefined,
    });
  }
  return out;
}

const defaultGrowth = (): GrowthSettings => ({
  model: "logistic", fit: "rate", rate: 0.005, birth: 0.04, urbanGraveyard: -0.005, urbanAbove: 10000,
  capacityKm: 25, horizonYears: 60, plausibleRate: 0.01, eventRadiusKm: 10, famine: 0.5,
});
const defaultTrade = (): TradeSettings => ({
  caps: { land: 0.02, road: 0.05, river: 0.3, coast: 0.5, port: 0.6, "major-port": 0.9 },
  costs: { sea: 1, river: 5, road: 20, land: 40 }, maxCost: 4000, snapKm: 5, overlandKm: 60, portals: false, portalKm: 30,
});
const defaultRegions = (): RegionSettings => ({ marketSpacingKm: 30, marketAbove: 1000, migrationRate: 0.01, rankTolerance: 2 });

function readTrade(raw: any, t: TradeSettings, E: string[]) {
  if (!raw || typeof raw !== "object") { E.push("trade should be a map of settings"); return; }
  if (raw.caps !== undefined) {
    if (!raw.caps || typeof raw.caps !== "object") E.push("trade.caps should map access to shares");
    else for (const [k, v] of Object.entries<any>(raw.caps)) {
      if (!(ACCESS as readonly string[]).includes(k)) { E.push(`trade.caps: "${k}" isn't one of ${ACCESS.join(", ")}`); continue; }
      const x = shareOf(v, k, "trade.caps", E); if (x !== undefined) t.caps[k as Access] = x;
    }
  }
  if (raw.costs !== undefined) {
    if (!raw.costs || typeof raw.costs !== "object") E.push("trade.costs should map sea, river, road and land to costs");
    else for (const [k, v] of Object.entries<any>(raw.costs)) {
      if (!["sea", "river", "road", "land"].includes(k)) { E.push(`trade.costs: "${k}" isn't one of sea, river, road, land`); continue; }
      const x = posOf(v, k, "trade.costs", E); if (x !== undefined) t.costs[k as "sea"] = x;
    }
  }
  t.maxCost = posOf(raw["max-cost"], "max-cost", "trade", E) ?? t.maxCost;
  t.snapKm = posOf(raw["snap-km"], "snap-km", "trade", E) ?? t.snapKm;
  t.overlandKm = posOf(raw["overland-km"], "overland-km", "trade", E) ?? t.overlandKm;
  if (raw.portals !== undefined) { if (typeof raw.portals === "boolean") t.portals = raw.portals; else E.push("trade.portals should be true or false"); }
  t.portalKm = posOf(raw["portal-km"], "portal-km", "trade", E) ?? t.portalKm;
  for (const k of Object.keys(raw)) if (!["caps", "costs", "max-cost", "snap-km", "overland-km", "portals", "portal-km"].includes(k)) E.push(`trade: "${k}" isn't a trade setting`);
}

function readRegions(raw: any, r: RegionSettings, E: string[]) {
  if (!raw || typeof raw !== "object") { E.push("regions should be a map of settings"); return; }
  r.marketSpacingKm = posOf(raw["market-spacing-km"], "market-spacing-km", "regions", E) ?? r.marketSpacingKm;
  r.marketAbove = posOf(raw["market-above"], "market-above", "regions", E) ?? r.marketAbove;
  r.migrationRate = shareOf(raw["migration-rate"], "migration-rate", "regions", E) ?? r.migrationRate;
  r.rankTolerance = posOf(raw["rank-tolerance"], "rank-tolerance", "regions", E) ?? r.rankTolerance;
  for (const k of Object.keys(raw)) if (!["market-spacing-km", "market-above", "migration-rate", "rank-tolerance"].includes(k)) E.push(`regions: "${k}" isn't a regions setting`);
}

function readGrowth(raw: any, g: GrowthSettings, E: string[]) {
  if (!raw || typeof raw !== "object") { E.push("growth should be a map of settings"); return; }
  if (raw.model !== undefined) { if ((GROWTH_MODELS as readonly string[]).includes(raw.model)) g.model = raw.model; else E.push(`growth.model should be one of ${GROWTH_MODELS.join(", ")}`); }
  if (raw.fit !== undefined) { if ((FIT_BY as readonly string[]).includes(raw.fit)) g.fit = raw.fit; else E.push(`growth.fit should be rate or migration`); }
  const num = (k: string, min = -Infinity) => { const v = raw[k]; if (v === undefined) return undefined; if (!isNum(v) || v < min) { E.push(`growth: ${k} should be a number${min > -Infinity ? ` of ${min} or more` : ""}`); return undefined; } return v; };
  g.rate = num("rate") ?? g.rate;
  g.birth = num("birth", 0) ?? g.birth;
  g.urbanGraveyard = num("urban-graveyard") ?? g.urbanGraveyard;
  g.urbanAbove = num("urban-above", 0) ?? g.urbanAbove;
  g.capacityKm = num("capacity-km", 0) ?? g.capacityKm;
  g.horizonYears = num("horizon-years", 0) ?? g.horizonYears;
  g.plausibleRate = num("plausible-rate", 0) ?? g.plausibleRate;
  g.eventRadiusKm = num("event-radius-km", 0) ?? g.eventRadiusKm;
  g.famine = num("famine", 0) ?? g.famine;
  for (const k of Object.keys(raw)) if (!["model", "fit", "rate", "birth", "urban-graveyard", "urban-above", "capacity-km", "horizon-years", "plausible-rate", "event-radius-km", "famine"].includes(k)) E.push(`growth: "${k}" isn't a growth setting`);
}

/** "3y", 3 or "duration". */
export function parseYears(v: unknown): number | "duration" | undefined {
  if (v === "duration") return "duration";
  if (isNum(v) && v >= 0) return v;
  const m = typeof v === "string" ? /^\s*(\d+(?:\.\d+)?)\s*(y|yr|yrs|years?)?\s*$/i.exec(v) : null;
  return m ? Number(m[1]) : undefined;
}

function readEvents(raw: unknown, E: string[]): Map<string, EventEffectDef> {
  const out = new Map<string, EventEffectDef>();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) { E.push("event-effects should map event kinds to effects"); return out; }
  for (const [kind, d] of Object.entries<any>(raw)) {
    const where = `event-effects.${kind}`;
    if (!d || typeof d !== "object" || Array.isArray(d)) { E.push(`${where} should be a map like { instant: 0.1 }`); continue; }
    const def: EventEffectDef = { words: [] };
    for (const [k, v] of Object.entries<any>(d)) {
      if (k === "words") { def.words = (Array.isArray(v) ? v : [v]).filter((w): w is string => typeof w === "string").map((w) => w.toLowerCase()); continue; }
      if (k === "instant") { const x = shareOf(v, k, where, E); if (x !== undefined) def.instant = x; continue; }
      if ((EFFECT_KEYS as readonly string[]).includes(k)) {
        const t = readTimed(v);
        if (t) def[k as "mortality"] = t; else E.push(`${where}: ${k} should be [amount, how long], like [0.15, 3y]`);
        continue;
      }
      E.push(`${where}: "${k}" isn't one of ${[...EFFECT_KEYS, "words"].join(", ")}`);
    }
    out.set(kind, def);
  }
  return out;
}

export function readTimed(v: unknown): TimedEffect | undefined {
  if (isNum(v)) return { value: v, years: 1 };
  if (!Array.isArray(v) || v.length < 1 || !isNum(v[0])) return undefined;
  const years = v.length > 1 ? parseYears(v[1]) : 1;
  return years === undefined ? undefined : { value: v[0], years };
}
