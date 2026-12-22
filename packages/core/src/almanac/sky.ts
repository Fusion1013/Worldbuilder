/**
 * The sky on a day (ALMANAC.md §5): a pure function of the calendar's moons, and the eclipses that notes place.
 *
 * New, full and the quarters are moments, so each belongs to one day: the day the moment falls in.
 * The days between are crescent or gibbous.
 */
import type { Calendar, DoubleEclipseDef, MoonDef } from "../calendar.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";

const PHASES = ["new", "waxing crescent", "first quarter", "waxing gibbous", "full", "waning gibbous", "last quarter", "waning crescent"] as const;
export type PhaseName = (typeof PHASES)[number];

export interface MoonDay {
  /** At the start of the day: 0 = new, 0.5 = full. */
  phase: number;
  name: PhaseName;
  /** True on the one day of a new, full or quarter moon. */
  exact: boolean;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
/** World time of a new moon. */
const newMoon = (cal: Calendar, m: MoonDef) => (cal.def.epochOffset ?? 0) + (m.shift ?? 0);
/** Whole quarters are found by division; this much rounding error is let through. */
const EPS = 1e-9;

export function moonDay(cal: Calendar, moon: MoonDef, t: number): MoonDay {
  const day = Math.floor(t), at = (d: number) => ((d - newMoon(cal, moon)) / moon.cycle) * 4;
  const a = at(day), b = at(day + 1);
  const phase = mod(a / 4, 1);
  // quarters that fall inside the day; a very quick moon can have several: full and new come first
  const first = Math.ceil(a - EPS), inside: number[] = [];
  for (let q = first; q < b - EPS && inside.length < 4; q++) inside.push(mod(q, 4));
  const q = inside.find((x) => x === 2) ?? inside.find((x) => x === 0) ?? inside[0];
  if (q !== undefined) return { phase, name: PHASES[q * 2], exact: true };
  return { phase, name: PHASES[mod(Math.floor(a), 4) * 2 + 1], exact: false };
}

/** The first day from `t` on with a full moon. */
export function nextFull(cal: Calendar, moon: MoonDef, t: number): number {
  const day = Math.floor(t), base = newMoon(cal, moon);
  const k = Math.ceil((day - base) / moon.cycle - 0.5 - EPS);
  return Math.floor(base + (k + 0.5) * moon.cycle + EPS);
}

/** The `shift` that makes the moon full on this day, at midday. Unchanged if it is full then already. */
export function shiftForFull(cal: Calendar, moon: MoonDef, t: number): number | undefined {
  const day = Math.floor(t);
  if (nextFull(cal, moon, day) === day) return moon.shift;
  const s = mod(day + 0.5 - moon.cycle / 2 - (cal.def.epochOffset ?? 0), moon.cycle);
  return Math.round(s * 1000) / 1000 || undefined;
}

/** The days in [from, to] on which the moon is new (`at` 0) or full (`at` 0.5). */
export function moonDays(cal: Calendar, moon: MoonDef, at: 0 | 0.5, from: number, to: number): number[] {
  const out: number[] = [], base = newMoon(cal, moon);
  for (let k = Math.floor((from - base) / moon.cycle - at) - 1; ; k++) {
    const day = Math.floor(base + (k + at) * moon.cycle + EPS);
    if (day > to) return out;
    if (day >= from) out.push(day);
  }
}

// ---------- eclipses, from how often they should come (§2.2, §4.2) ----------
//
// A moon's path crosses the sun's at two points, the nodes, which drift slowly round the sky. An
// eclipse is a new or full moon close enough to one of them. Over a long time the distance to the
// nearest node is spread evenly over 0°–90°, so a wanted rate is a share of those 90°.

export type EclipseKind = "partial-solar" | "total-solar" | "partial-lunar" | "total-lunar" | "double" | "named";
export interface Eclipse {
  day: number;
  kind: EclipseKind;
  /** "Total lunar eclipse", or its own name. */
  name: string;
  /** The moons in it, the first one first. */
  moons: string[];
  /** The note that places it. */
  note?: string;
}

/** Years for the nodes to go round when a moon doesn't say: Earth's moon. */
export const DEFAULT_NODES = 18.6;
/** Two new moons this many days apart are together. */
const TOGETHER = 1;

interface MoonModel { moon: MoonDef; solar: { total: number; any: number }; lunar: { total: number; any: number } }
interface DoubleModel { def: DoubleEclipseDef; others: MoonDef[]; limit: number }
interface SkyModel { moons: MoonModel[]; doubles: DoubleModel[]; errors: string[] }

/** Days from one node to the other, as the sun meets them. */
const nodePeriod = (cal: Calendar, m: MoonDef) => { const n = m.eclipses?.nodes ?? DEFAULT_NODES; return (cal.meanYear * n) / (n + 1) / 2; };
/** Degrees between the sun and the nearest node, 0–90, at a moment in world time. */
function nodeAngle(cal: Calendar, m: MoonDef, t: number): number {
  const p = nodePeriod(cal, m), x = mod(t - (cal.def.epochOffset ?? 0) - (m.eclipses?.start ?? 0), p) / p;
  return Math.min(x, 1 - x) * 180;
}
const nearestNew = (cal: Calendar, m: MoonDef, t: number) => { const b = newMoon(cal, m); return b + Math.round((t - b) / m.cycle) * m.cycle; };

const models = new WeakMap<Calendar, SkyModel>();
function skyModel(cal: Calendar): SkyModel {
  const hit = models.get(cal);
  if (hit) return hit;
  const errors: string[] = [], moons: MoonModel[] = [], doubles: DoubleModel[] = [];
  for (const moon of cal.def.moons ?? []) {
    const e = moon.eclipses;
    if (!e || !(moon.cycle > 0)) continue;
    if (e.nodes !== undefined && !(e.nodes > 0)) errors.push(`${moon.name}: nodes should be a number of years above 0`);
    const limits = (what: "solar" | "lunar") => {
      const r = e[what], share = (every?: number) => (every && every > 0 ? moon.cycle / (every * cal.meanYear) : 0);
      const total = share(r?.total), any = total + share(r?.partial);
      if (any > 1 + EPS) errors.push(`${moon.name}: ${what} eclipses more often than it is ${what === "solar" ? "new" : "full"} (${Math.round((cal.meanYear / moon.cycle) * 10) / 10} times a year)`);
      return { total: total * 90, any: any * 90 };
    };
    moons.push({ moon, solar: limits("solar"), lunar: limits("lunar") });
  }
  for (const def of cal.def.doubleEclipses ?? []) {
    const found = def.moons.map((x) => cal.def.moons?.find((m) => m.name.toLowerCase() === x.toLowerCase()));
    const missing = def.moons.find((_, i) => !found[i]);
    if (missing !== undefined) { errors.push(`${def.name}: no moon "${missing}"`); continue; }
    const [first, ...others] = found as MoonDef[];
    if (!others.length || new Set(found).size < found.length) { errors.push(`${def.name} needs two different moons`); continue; }
    const every = first.eclipses?.solar?.total;
    if (!every || !(def.every > 0)) { errors.push(!every ? `${def.name}: ${first.name} needs a rate for total solar eclipses first` : `${def.name} needs "every", in years`); continue; }
    // how often the others are new too when the first one is
    const N = 4000, b = newMoon(cal, first);
    let together = 0;
    for (let k = 0; k < N; k++) { const t = b + k * first.cycle; if (others.every((m) => Math.abs(nearestNew(cal, m, t) - t) <= TOGETHER)) together++; }
    const share = together ? every / def.every / (together / N) : Infinity;
    if (share > 1 + EPS) errors.push(together ? `${def.name} can't come every ${def.every} years: at most every ${Math.ceil((every * N) / together)}` : `${def.name}: these moons are never new together`);
    if (together) doubles.push({ def, others, limit: Math.min(1, share) ** (1 / others.length) * 90 });
  }
  const m = { moons, doubles, errors };
  models.set(cal, m);
  return m;
}
/** Rates that can't be met, and double eclipses that don't fit their moons. */
export const skyErrors = (cal: Calendar): string[] => skyModel(cal).errors;

const NAMES: Record<string, string> = { "partial-solar": "Partial solar eclipse", "total-solar": "Total solar eclipse", "partial-lunar": "Partial lunar eclipse", "total-lunar": "Total lunar eclipse" };

/** The eclipses the rates give in [from, to], in order. */
export function computedEclipses(cal: Calendar, from: number, to: number): Eclipse[] {
  const { moons, doubles } = skyModel(cal), out: Eclipse[] = [];
  for (const { moon, solar, lunar } of moons) for (const [at, lim, what] of [[0, solar, "solar"], [0.5, lunar, "lunar"]] as const) {
    if (!lim.any) continue;
    const base = newMoon(cal, moon);
    for (let k = Math.floor((from - base) / moon.cycle - at) - 1; ; k++) {
      const t = base + (k + at) * moon.cycle, day = Math.floor(t + EPS);
      if (day > to) break;
      if (day < from) continue;
      const x = nodeAngle(cal, moon, t);
      if (x >= lim.any) continue;
      const total = x < lim.total;
      const two = total && what === "solar" ? doubles.find((d) => d.def.moons[0].toLowerCase() === moon.name.toLowerCase()
        && d.others.every((m) => { const n = nearestNew(cal, m, t); return Math.abs(n - t) <= TOGETHER && nodeAngle(cal, m, n) < d.limit; })) : undefined;
      if (two) out.push({ day, kind: "double", name: two.def.name, moons: [moon.name, ...two.others.map((m) => m.name)] });
      else { const kind = `${total ? "total" : "partial"}-${what}` as EclipseKind; out.push({ day, kind, name: NAMES[kind], moons: [moon.name] }); }
    }
  }
  // the second moon's own eclipse is part of the double one
  const both = out.filter((e) => e.kind === "double");
  const kept = both.length ? out.filter((e) => e.kind === "double" || !e.kind.endsWith("solar") || !both.some((d) => Math.abs(d.day - e.day) <= TOGETHER && d.moons.includes(e.moons[0]))) : out;
  return kept.sort((a, b) => a.day - b.day || a.moons[0].localeCompare(b.moons[0]));
}

export interface Rate { kind: EclipseKind; moon: string; name: string; /** Years between them; Infinity: none came. */ every: number }
/** What the settings really give, counted over a long time. */
export function measuredRates(cal: Calendar, years = 5000): Rate[] {
  const counts = new Map<string, Rate & { n: number }>();
  const add = (kind: EclipseKind, moon: string, name: string, n = 1) => { const k = `${kind}/${moon}/${kind === "double" ? name : ""}`; const c = counts.get(k); if (c) c.n += n; else counts.set(k, { kind, moon, name, every: 0, n }); };
  for (const { moon } of skyModel(cal).moons) for (const w of ["solar", "lunar"] as const) for (const s of ["partial", "total"] as const) if (moon.eclipses?.[w]?.[s]) add(`${s}-${w}`, moon.name, NAMES[`${s}-${w}`], 0);
  for (const d of skyModel(cal).doubles) add("double", d.def.moons[0], d.def.name, 0);
  const off = cal.def.epochOffset ?? 0;
  for (const e of computedEclipses(cal, off, off + years * cal.meanYear)) {
    add(e.kind, e.moons[0], e.name);
    if (e.kind === "double") add("total-solar", e.moons[0], NAMES["total-solar"]);   // it is one of those too
  }
  return [...counts.values()].map(({ n, ...r }) => ({ ...r, every: n ? years / n : Infinity }));
}

/** The `start` that gives the moon a total eclipse at its new or full moon on this day, or the nearest such day when it has none. */
export function startFor(cal: Calendar, moon: MoonDef, what: "solar" | "lunar", t: number): { start: number } | { nearest: number } {
  const at = what === "solar" ? 0 : 0.5, day = Math.floor(t), base = newMoon(cal, moon);
  const near = base + (Math.round((day + 0.5 - base) / moon.cycle - at) + at) * moon.cycle;
  if (Math.floor(near + EPS) !== day) return { nearest: Math.floor(near + EPS) };
  return { start: Math.round(mod(near - (cal.def.epochOffset ?? 0), nodePeriod(cal, moon)) * 1000) / 1000 };
}

// ---------- the world's sky: computed, with the eclipses notes place on top (§4.4) ----------

/** "Total Lunar eclipse" -> "total-lunar": how eclipses are named in conditions. */
export const eclipseWord = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, "-").replace(/^the-/, "").replace(/-eclipses?$/, "");

const WORDS: Record<string, EclipseKind> = { "total-solar": "total-solar", "solar-total": "total-solar", solar: "total-solar", "partial-solar": "partial-solar", "solar-partial": "partial-solar", "total-lunar": "total-lunar", "lunar-total": "total-lunar", lunar: "total-lunar", "partial-lunar": "partial-lunar", "lunar-partial": "partial-lunar" };

export interface PlacedSky {
  n: NoteRecord;
  kind: EclipseKind;
  name: string;
  moons: MoonDef[];
  /** `sky-moon` names a moon the calendar doesn't have. */
  unknownMoon?: string;
  /** Its day, when the note's date states one. */
  day?: number;
}
/** What a note's `sky` says (undefined: it has none, or isn't an event). */
export function placedSky(vault: Vault, n: NoteRecord): PlacedSky | undefined {
  const s = n.data.sky;
  if (typeof s !== "string" || !s.trim() || !vault.schemas.isA(n.type, "event")) return undefined;
  const cal = vault.calendars.default, all = (cal.def.moons ?? []).filter((m) => m.cycle > 0), find = (x: string) => all.find((m) => m.name.toLowerCase() === x.toLowerCase());
  const word = eclipseWord(s), doubles = cal.def.doubleEclipses ?? [];
  const two = doubles.find((d) => eclipseWord(d.name) === word) ?? (word === "double" ? doubles[0] : undefined);
  const wanted = typeof n.data["sky-moon"] === "string" ? n.data["sky-moon"].replace(/^\[\[|\]\]$/g, "").split("|").pop()!.trim() : "";
  const main = (wanted ? find(wanted) : undefined) ?? (two ? find(two.moons[0]) : undefined) ?? all.find((m) => m.eclipses?.solar || m.eclipses?.lunar) ?? all[0];
  const t = vault.time.noteTime(n);
  return {
    n, kind: two || word === "double" ? "double" : WORDS[word] ?? "named", name: two?.name ?? (word === "double" ? "Double eclipse" : NAMES[WORDS[word]] ?? s.trim()),
    moons: two ? two.moons.map(find).filter((m) => !!m) : main ? [main] : [],
    unknownMoon: wanted && !find(wanted) ? wanted : undefined,
    day: t.start?.precision === "day" ? t.start.from : undefined,
  };
}

interface Sky { version: number; cal: Calendar; placed: PlacedSky[]; block: number; blocks: Map<number, Map<number, Eclipse[]>> }
const skies = new WeakMap<Vault, Sky>();
function skyOf(vault: Vault): Sky {
  let s = skies.get(vault);
  const cal = vault.calendars.default;
  if (!s || s.version !== vault.version || s.cal !== cal) {
    const placed = [...vault.notes.values()].map((n) => placedSky(vault, n)).filter((p) => !!p);
    s = { version: vault.version, cal, placed, block: Math.ceil(cal.meanYear * 100), blocks: new Map() };
    skies.set(vault, s);
  }
  return s;
}
/** Eclipses of about 100 years at a time, by day; kept until the vault changes. */
function blockAt(s: Sky, i: number): Map<number, Eclipse[]> {
  let b = s.blocks.get(i);
  if (b) return b;
  const from = i * s.block, to = from + s.block - 1;
  const placed = s.placed.filter((p) => p.day !== undefined);
  const list = computedEclipses(s.cal, from, to).filter((e) => !placed.some((p) => Math.abs(p.day! - e.day) <= 1 && p.moons.some((m) => e.moons.includes(m.name))));
  for (const p of placed) if (p.day! >= from && p.day! <= to) list.push({ day: p.day!, kind: p.kind, name: p.name, moons: p.moons.map((m) => m.name), note: p.n.path });
  b = new Map();
  for (const e of list.sort((x, y) => x.day - y.day)) { const l = b.get(e.day); if (l) l.push(e); else b.set(e.day, [e]); }
  if (s.blocks.size > 200) s.blocks.clear();
  s.blocks.set(i, b);
  return b;
}
const NONE: Eclipse[] = [];
/** The eclipses of one world day. */
export function eclipsesOn(vault: Vault, t: number): Eclipse[] { const s = skyOf(vault), d = Math.floor(t); return blockAt(s, Math.floor(d / s.block)).get(d) ?? NONE; }
/** The eclipses of the world days from–to (both included), in order. */
export function eclipses(vault: Vault, from: number, to: number): Eclipse[] {
  const s = skyOf(vault), a = Math.floor(from), b = Math.floor(to), out: Eclipse[] = [];
  for (let i = Math.floor(a / s.block); i <= Math.floor(b / s.block); i++) for (const [d, l] of blockAt(s, i)) if (d >= a && d <= b) out.push(...l);
  return out;
}
/** Every note that places an eclipse. */
export const placedSkies = (vault: Vault): PlacedSky[] => skyOf(vault).placed;
/** Can this world have eclipses at all? */
export const hasEclipses = (vault: Vault) => { const s = skyOf(vault), m = skyModel(s.cal); return m.moons.some((x) => x.solar.any || x.lunar.any) || s.placed.some((p) => p.day !== undefined); };

/** Everything a condition may call this eclipse. */
export function eclipseWords(vault: Vault, e: Eclipse): string[] {
  const own = eclipseWord(e.name);
  if (e.kind === "double") return [own, "double", "total-solar", "solar", "total"];
  if (e.kind !== "named") return [e.kind, ...e.kind.split("-")];
  const cal = vault.calendars.default, m = cal.def.moons?.find((x) => x.name === e.moons[0]);
  return [own, ...(m ? ([[0, "solar"], [0.5, "lunar"]] as const).filter(([at]) => moonDays(cal, m, at, e.day - 1, e.day + 1).length).map(([, w]) => w) : [])];
}
/** The names a condition can use in this world. */
export function eclipseNames(vault: Vault): string[] {
  const s = skyOf(vault);
  return [...new Set(["total-solar", "partial-solar", "total-lunar", "partial-lunar", "solar", "lunar", "total", "partial", "double", ...(s.cal.def.doubleEclipses ?? []).map((d) => eclipseWord(d.name)), ...s.placed.map((p) => (p.kind === "named" || p.kind === "double" ? eclipseWord(p.name) : p.kind))])];
}
/** "Total lunar eclipse (Junon)": with the moon, where there are several. */
export const eclipseLabel = (vault: Vault, e: Eclipse) => (e.kind !== "double" && e.kind !== "named" && (vault.calendars.default.def.moons?.length ?? 0) > 1 ? `${e.name} (${e.moons[0]})` : e.name);

/** What is odd about a placed eclipse: an unknown moon, or a moon that isn't new or full. */
export function placedSkyIssue(vault: Vault, n: NoteRecord): string | undefined {
  const p = placedSky(vault, n);
  if (!p) return undefined;
  if (p.unknownMoon) return `sky-moon: ${vault.calendars.default.name} has no moon "${p.unknownMoon}"`;
  if (!p.moons.length) return `sky: ${vault.calendars.default.name} has no moons`;
  if (p.day === undefined) return undefined;
  const cal = vault.calendars.default, near = (at: 0 | 0.5) => p.moons.every((m) => moonDays(cal, m, at, p.day! - 1, p.day! + 1).length > 0);
  const who = p.moons.map((m) => m.name).join(" and ");
  if (p.kind === "named") return near(0) || near(0.5) ? undefined : `${p.name} is on a day when ${who} is neither new nor full`;
  const lunar = p.kind.endsWith("lunar");
  return near(lunar ? 0.5 : 0) ? undefined : `${p.name} is on a day without a ${lunar ? "full" : "new"} moon (${who})`;
}
/** The days a placed eclipse could be on, for a note that states only a year or a month. */
export function skyChoices(vault: Vault, n: NoteRecord): { day: number; moon: string; what: "new" | "full" }[] {
  const p = placedSky(vault, n), s = vault.time.noteTime(n).start;
  if (!p || !p.moons.length || !s || s.precision === "day") return [];
  const at = p.kind === "named" ? ([0, 0.5] as const) : p.kind.endsWith("lunar") ? ([0.5] as const) : ([0] as const);
  return at.flatMap((a) => moonDays(vault.calendars.default, p.moons[0], a, s.from, s.to).map((day) => ({ day, moon: p.moons[0].name, what: a ? ("full" as const) : ("new" as const) }))).sort((x, y) => x.day - y.day);
}

/** The first eclipse that fits, from a day on (or back) and up to `end`. */
export function nextEclipse(vault: Vault, day: number, dir: 1 | -1, end: number, fits: (e: Eclipse) => boolean = () => true): Eclipse | undefined {
  const s = skyOf(vault);
  for (let i = Math.floor(day / s.block); (Math.floor(end / s.block) - i) * dir >= 0; i += dir) {
    const days = [...blockAt(s, i).entries()];
    for (const [d, l] of dir > 0 ? days : days.reverse()) {
      if ((d - day) * dir < 0) continue;
      if ((end - d) * dir < 0) return undefined;
      const e = l.find(fits);
      if (e) return e;
    }
  }
  return undefined;
}
