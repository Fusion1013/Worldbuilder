/**
 * The population calculator's model (POPULATION.md §4), as pure functions:
 * resolve coefficients (each with its source) → demand → supply per hectare → land, with the
 * farmers who work it (a fixed point) → labor and urbanization check. Every result is an
 * explanation node with its formula and inputs, so the UI can show why any number is what it is.
 *
 * Units: food in kcal (converted to kg of grain for display), land in hectares, people as counts.
 */
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { Cursor } from "../time.ts";
import { resolveLocality } from "../locality.ts";
import { compileWhere, testWhere } from "../where.ts";
import { HINTERLAND_MODES, POPULATION_PATH, type HinterlandMode, type ModOp, type PopulationProfile, type YearLength } from "./profile.ts";

// ---------- coefficients ----------

export type SourceKind = "built-in" | "profile" | "tech" | "diet" | "crop" | "rotation" | "note" | "what-if" | "modifier";
export interface Source { kind: SourceKind; label: string; path?: VaultPath; key?: string; secret?: boolean }

export interface CoeffDef {
  key: string;
  label: string;
  unit?: string;
  group: "Diet" | "Crops" | "Farms" | "Land" | "Trade" | "Checks";
  /** Shown in the basic view. */
  basic?: boolean;
  share?: boolean;
  step?: number;
  help: string;
}

/** Every numeric coefficient, in display order. Notes can override any of them by key. */
export const COEFFS: CoeffDef[] = [
  { key: "kcal", label: "Food energy", unit: "kcal/day", group: "Diet", step: 50, help: "Average need per person per day, children included." },
  { key: "grain-share", label: "Grain share", share: true, group: "Diet", step: 0.05, help: "Share of calories from grain; the rest comes from pasture, gardens and the like." },
  { key: "milling", label: "Milling loss", share: true, group: "Diet", step: 0.01, help: "Share of grain lost to milling and brewing before it is eaten." },
  { key: "yield", label: "Yield multiplier", unit: "×", group: "Crops", basic: true, step: 0.1, help: "Multiplies every crop's gross harvest. Seed stays the same, so this matters more than it looks." },
  { key: "gross", label: "Gross harvest", unit: "kg/ha", group: "Crops", step: 10, help: "Grain harvested per hectare sown, before seed and losses. Overrides every crop's own figure." },
  { key: "seed", label: "Seed", unit: "kg/ha", group: "Crops", step: 5, help: "Grain kept back per hectare sown for next year's sowing. A fixed cost per hectare." },
  { key: "losses", label: "Losses", share: true, group: "Crops", step: 0.01, help: "Storage, pests, rot and spillage." },
  { key: "kcal-per-kg", label: "Energy per kg", unit: "kcal/kg", group: "Crops", step: 50, help: "Food energy of a kilogram of the grain." },
  { key: "cropped", label: "Sown share", share: true, group: "Crops", step: 0.05, help: "Share of arable land sown each year; the rest lies fallow. Set by the rotation." },
  { key: "harvests", label: "Harvests a year", group: "Crops", step: 1, help: "Crops a year on the sown land (2 or 3 for paddy rice in warm climates)." },
  { key: "farm-area", label: "Farm area", unit: "ha/family", group: "Farms", step: 0.5, help: "Arable land one farm family works. Ploughs, draft animals and labor-saving magic raise it." },
  { key: "family-size", label: "Family size", unit: "people", group: "Farms", step: 0.5, help: "People per household." },
  { key: "density", label: "Built-up density", unit: "people/ha", group: "Land", step: 10, help: "People per hectare of built-up area." },
  { key: "gardens", label: "Gardens", unit: "ha/town dweller", group: "Land", step: 0.005, help: "Gardens and orchards per town dweller." },
  { key: "pasture-ratio", label: "Pasture and meadow", unit: "× arable", group: "Land", step: 0.05, help: "Grazing and hay land per hectare of arable." },
  { key: "woodland", label: "Woodland", unit: "ha/person", group: "Land", step: 0.05, help: "Managed woodland for fuel and timber per person fed." },
  { key: "imports", label: "Grain imports", share: true, group: "Trade", step: 0.05, help: "Share of the town's grain brought in from elsewhere." },
  { key: "exports", label: "Grain exports", share: true, group: "Trade", step: 0.05, help: "Grain grown to sell, as a share of what the town eats: the land must grow it too." },
  { key: "storage", label: "Storage", unit: "months", group: "Trade", step: 1, help: "Months of grain kept against a bad year (food security)." },
  { key: "variance", label: "Harvest variance", share: true, group: "Crops", step: 0.05, help: "How much the harvest swings from year to year (coefficient of variation). Weather magic lowers it." },
  { key: "urban-min", label: "Plausible urban share, from", share: true, group: "Checks", step: 0.01, help: "Below this share of non-farmers, the panel gives a hint." },
  { key: "urban-max", label: "Plausible urban share, to", share: true, group: "Checks", step: 0.01, help: "Above this share of non-farmers, the panel gives a hint." },
  { key: "village-below", label: "Village below", unit: "people", group: "Checks", step: 100, help: "In auto mode, smaller settlements (and hamlets and villages) are counted as all farmers." },
];
export const COEFF_KEYS = new Set(COEFFS.map((c) => c.key));
/** Coefficients a crop gives; a note's value replaces every crop's. */
const CROP_KEYS = ["gross", "seed", "losses", "kcal-per-kg"] as const;
/** Choice keys: names looked up in the profile. */
export const CHOICE_KEYS = ["tech", "diet", "rotation", "crop", "crops", "hinterland"] as const;

/** Values used when neither the profile nor the note says anything. */
const BUILTIN: Record<string, number> = {
  kcal: 2300, "grain-share": 0.8, milling: 0.15, yield: 1, gross: 650, seed: 160, losses: 0.1, "kcal-per-kg": 3300,
  cropped: 0.6667, harvests: 1, "farm-area": 6, "family-size": 5, density: 150, gardens: 0.02, "pasture-ratio": 0.5,
  woodland: 0.4, imports: 0, exports: 0, storage: 2, variance: 0.25, "urban-min": 0.05, "urban-max": 0.2, "village-below": 1000,
};

export interface ModStep { text: string; source: Source; before: number; after: number }
export interface Coefficient { key: string; value: number; base: number; source: Source; steps: ModStep[] }
export interface CropShare { id: string; label: string; share: number; gross: Coefficient; seed: Coefficient; losses: Coefficient; kcalPerKg: Coefficient }

export interface Coefficients {
  /** The calendar's year (the profile's `year`). */
  year: YearLength;
  values: Map<string, Coefficient>;
  tech?: { id: string; label: string; source: Source };
  diet?: { id: string; label: string; source: Source };
  rotation?: { id: string; label: string; source: Source };
  crops: CropShare[];
  cropsSource: Source;
  hinterland: { mode: HinterlandMode; source: Source };
  modifiers: { id: string; label: string; source: Source; secret: boolean }[];
  /** The settlement's `size`, when it has one (auto mode uses it). */
  size?: string;
  hints: string[];
}

/** What a caller can change without writing anything (the what-if controls). */
export interface PopulationOverrides {
  values?: Record<string, number>;
  tech?: string;
  diet?: string;
  rotation?: string;
  crops?: Record<string, number>;
  hinterland?: HinterlandMode;
  /** Extra modifiers by id, on top of the note's. */
  modifiers?: string[];
}

interface Candidate { rank: number; value: unknown; source: Source; lookup?: boolean }

const RANK = { builtin: 0, profile: 1, tech: 2, note: 3, whatIf: 4 } as const;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const toNum = (v: unknown): number | undefined => (isNum(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v.replace(/[_,\s]/g, ""))) ? Number(v.replace(/[_,\s]/g, "")) : undefined);
const nameOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().replace(/^\[\[|\]\]$/g, "") : undefined);

/** The inputs a note gives the calculator, read at time t. */
export interface NoteInputs {
  path?: VaultPath;
  population?: number;
  size?: string;
  values: Record<string, number>;
  choices: Partial<Record<(typeof CHOICE_KEYS)[number], unknown>>;
  modifiers: string[];
  /** Modifiers listed on the notes the note's `culture` links to (open question 7). */
  cultureModifiers?: { id: string; path: VaultPath; title: string }[];
  /** Modifier notes (`provides-modifier` with `affects`) whose query matches here, at t (§7.2). */
  areaModifiers?: { id: string; path: VaultPath; title: string; secret: boolean }[];
  /** The species mix, by share (§10.1). */
  species?: Record<string, number>;
  yieldMod?: number;
}

/** Notes that provide a modifier to every settlement their `affects` query matches, cached per vault version. */
const modNoteCache = new WeakMap<Vault, { version: number; list: NoteRecord[] }>();
export function modifierNotes(vault: Vault): NoteRecord[] {
  const c = modNoteCache.get(vault);
  if (c && c.version === vault.version) return c.list;
  const list = [...vault.notes.values()].filter((n) => n.data["provides-modifier"] !== undefined && typeof n.data.affects === "string");
  modNoteCache.set(vault, { version: vault.version, list });
  return list;
}

/** The modifier notes whose `affects` matches note n's place at t, while they last. */
export function areaModifiersAt(vault: Vault, n: NoteRecord, t: Cursor): NonNullable<NoteInputs["areaModifiers"]> {
  const out: NonNullable<NoteInputs["areaModifiers"]> = [];
  const mods = modifierNotes(vault);
  if (!mods.length || t === null) return out;
  const here = vault.time.placeAt(n, t);
  if (!here) return out;
  let loc: ReturnType<typeof resolveLocality> | undefined;
  for (const m of mods) {
    if (m.path === n.path) continue;
    const nt = vault.time.noteTime(m);
    if (nt.start && t < nt.start.from) continue;
    if (nt.end && t > nt.end.to) continue;
    const q = compileWhere(String(m.data.affects), vault);
    if (!q.ok) continue;
    loc ??= resolveLocality(vault, here.space, [here.x, here.y], t);
    if (!testWhere(q, loc)) continue;
    const pm = m.data["provides-modifier"];
    for (const id of (Array.isArray(pm) ? pm : [pm]).map(nameOf).filter((x): x is string => !!x)) out.push({ id, path: m.path, title: m.title, secret: vault.isSecret(m) });
  }
  return out;
}

export function noteInputs(vault: Vault, n: NoteRecord, t: Cursor): NoteInputs {
  const at = (k: string) => vault.time.valueAt(n, k, t);
  const values: Record<string, number> = {};
  for (const c of COEFFS) { const v = toNum(at(c.key)); if (v !== undefined) values[c.key] = v; }
  const choices: NoteInputs["choices"] = {};
  for (const k of CHOICE_KEYS) { const v = at(k); if (v !== undefined && v !== null && v !== "") choices[k] = v; }
  const mods = at("modifiers");
  const modifiers = (Array.isArray(mods) ? mods : mods === undefined || mods === null ? [] : [mods]).map(nameOf).filter((x): x is string => !!x);
  const pop = toNum(at("population"));
  const list = (v: unknown) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(nameOf).filter((x): x is string => !!x);
  const cultureModifiers: NonNullable<NoteInputs["cultureModifiers"]> = [];
  for (const name of list(at("culture"))) {
    const cp = vault.resolveLoose(name);
    const cn = cp ? vault.get(cp) : undefined;
    if (!cn || cn.path === n.path) continue;
    for (const id of list(vault.time.valueAt(cn, "modifiers", t))) cultureModifiers.push({ id, path: cn.path, title: cn.title });
  }
  const sp = at("species");
  let species: Record<string, number> | undefined;
  if (sp && typeof sp === "object" && !Array.isArray(sp)) {
    species = {};
    for (const [k, v] of Object.entries(sp as Record<string, unknown>)) { const x = toNum(v); if (x !== undefined && x > 0) species[k] = x; }
  } else if (typeof sp === "string" && nameOf(sp)) species = { [nameOf(sp)!]: 1 };
  return { path: n.path, population: pop === undefined ? undefined : Math.round(pop), size: nameOf(at("size")), values, choices, modifiers, cultureModifiers, areaModifiers: areaModifiersAt(vault, n, t), species, yieldMod: toNum(at("yield-mod")) };
}

/**
 * Resolve every coefficient: built-in → profile defaults → tech tier → the note → what-if overrides,
 * with names (diet, crops, rotation) looked up at the level they were chosen, then modifiers.
 */
export function resolveCoefficients(profile: PopulationProfile, note: NoteInputs | undefined, over: PopulationOverrides = {}): Coefficients {
  const hints: string[] = [];
  const profileSrc: Source = { kind: "profile", label: profile.starter ? "starter profile" : "population.yaml", path: profile.starter ? undefined : POPULATION_PATH };
  const noteSrc = (key: string): Source => ({ kind: "note", label: `the note's ${key}`, path: note?.path, key });
  const whatIf = (key: string): Source => ({ kind: "what-if", label: `what-if ${key} (not saved)`, key });
  const cands = new Map<string, Candidate[]>();
  const add = (key: string, c: Candidate) => { const l = cands.get(key) ?? []; l.push(c); cands.set(key, l); };

  for (const [k, v] of Object.entries(BUILTIN)) add(k, { rank: RANK.builtin, value: v, source: { kind: "built-in", label: "built-in default" } });
  for (const [k, v] of Object.entries(profile.defaults)) {
    if (k === "crop") add("crops", { rank: RANK.profile, value: { [String(v)]: 1 }, source: { ...profileSrc, key: k } });
    else add(k, { rank: RANK.profile, value: v, source: { ...profileSrc, key: k } });
  }
  // the tech tier: chosen anywhere, it applies at its own rank (above the profile, below the note)
  const pick = (key: string) => (cands.get(key) ?? []).slice().sort((a, b) => b.rank - a.rank)[0];
  if (note?.choices.tech !== undefined) add("tech", { rank: RANK.note, value: note.choices.tech, source: noteSrc("tech") });
  if (over.tech) add("tech", { rank: RANK.whatIf, value: over.tech, source: whatIf("tech") });
  const techC = pick("tech");
  let tech: Coefficients["tech"];
  if (techC) {
    const id = nameOf(techC.value)!;
    const def = profile.techs.get(id);
    if (!def) hints.push(`No tech tier "${id}" in the profile (${techC.source.label}).`);
    else {
      tech = { id, label: def.label, source: techC.source };
      for (const [k, v] of Object.entries(def.values)) add(k, { rank: RANK.tech, value: v, source: { kind: "tech", label: `tech: ${def.label}`, key: k } });
    }
  }
  if (note) {
    for (const [k, v] of Object.entries(note.values)) add(k, { rank: RANK.note, value: v, source: noteSrc(k) });
    for (const k of ["diet", "rotation", "hinterland"] as const) if (note.choices[k] !== undefined) add(k, { rank: RANK.note, value: note.choices[k], source: noteSrc(k) });
    if (note.choices.crops !== undefined) add("crops", { rank: RANK.note, value: note.choices.crops, source: noteSrc("crops") });
    else if (note.choices.crop !== undefined) add("crops", { rank: RANK.note, value: { [nameOf(note.choices.crop) ?? ""]: 1 }, source: noteSrc("crop") });
  }
  for (const [k, v] of Object.entries(over.values ?? {})) add(k, { rank: RANK.whatIf, value: v, source: whatIf(k) });
  if (over.diet) add("diet", { rank: RANK.whatIf, value: over.diet, source: whatIf("diet") });
  if (over.rotation) add("rotation", { rank: RANK.whatIf, value: over.rotation, source: whatIf("rotation") });
  if (over.crops) add("crops", { rank: RANK.whatIf, value: over.crops, source: whatIf("crops") });
  if (over.hinterland) add("hinterland", { rank: RANK.whatIf, value: over.hinterland, source: whatIf("hinterland") });

  // names looked up in the profile give values at the rank they were chosen at
  const dietC = pick("diet");
  let diet: Coefficients["diet"];
  if (dietC) {
    const id = nameOf(dietC.value)!;
    const d = profile.diets.get(id);
    if (!d) hints.push(`No diet "${id}" in the profile (${dietC.source.label}).`);
    else {
      diet = { id, label: d.label, source: dietC.source };
      const src: Source = { kind: "diet", label: `diet: ${d.label}`, key: "diet" };
      if (d.kcal !== undefined) add("kcal", { rank: dietC.rank, value: d.kcal, source: src, lookup: true });
      if (d.grainShare !== undefined) add("grain-share", { rank: dietC.rank, value: d.grainShare, source: src, lookup: true });
      if (d.milling !== undefined) add("milling", { rank: dietC.rank, value: d.milling, source: src, lookup: true });
    }
  }
  const rotC = pick("rotation");
  let rotation: Coefficients["rotation"];
  if (rotC) {
    const id = nameOf(rotC.value)!;
    const r = profile.rotations.get(id);
    if (!r) hints.push(`No rotation "${id}" in the profile (${rotC.source.label}).`);
    else {
      rotation = { id, label: r.label, source: rotC.source };
      const src: Source = { kind: "rotation", label: `rotation: ${r.label}` };
      if (r.cropped !== undefined) add("cropped", { rank: rotC.rank, value: r.cropped, source: src, lookup: true });
      add("harvests", { rank: rotC.rank, value: r.harvests ?? 1, source: src, lookup: true });
    }
  }
  const hC = pick("hinterland");
  let hMode: HinterlandMode = "auto";
  if (hC) {
    const m = nameOf(hC.value);
    if (m && (HINTERLAND_MODES as readonly string[]).includes(m)) hMode = m as HinterlandMode;
    else hints.push(`hinterland "${String(hC.value)}" isn't one of ${HINTERLAND_MODES.join(", ")} (${hC.source.label}).`);
  }

  /** Highest rank wins; at the same rank a value written out beats one looked up from a name. */
  const winner = (key: string): Candidate => (cands.get(key) ?? []).slice().sort((a, b) => b.rank - a.rank || Number(!!a.lookup) - Number(!!b.lookup))[0];
  const values = new Map<string, Coefficient>();
  for (const c of COEFFS) {
    if ((CROP_KEYS as readonly string[]).includes(c.key)) continue;
    const w = winner(c.key);
    const v = toNum(w?.value) ?? BUILTIN[c.key];
    values.set(c.key, { key: c.key, value: v, base: v, source: w?.source ?? { kind: "built-in", label: "built-in default" }, steps: [] });
  }

  // crops: a mix by share of the sown land; a note's gross/seed/losses replace every crop's
  const cropsC = pick("crops");
  const rawMix = cropsC && cropsC.value && typeof cropsC.value === "object" ? (cropsC.value as Record<string, unknown>) : { wheat: 1 };
  const mix = Object.entries(rawMix).map(([id, s]) => [id, toNum(s) ?? 0] as const).filter(([, s]) => s > 0);
  const total = mix.reduce((a, [, s]) => a + s, 0);
  if (mix.length && Math.abs(total - 1) > 0.001) hints.push(`Crop shares add up to ${round(total, 2)}, not 1; they are scaled to fit.`);
  const crops: CropShare[] = [];
  for (const [id, s] of mix) {
    const def = profile.crops.get(id);
    if (!def) { hints.push(`No crop "${id}" in the profile (${cropsC?.source.label ?? "default"}).`); continue; }
    const cropSrc: Source = { kind: "crop", label: `crop: ${def.label}` };
    const cropRank = cropsC?.rank ?? RANK.builtin;
    const one = (key: (typeof CROP_KEYS)[number], own: number | undefined): Coefficient => {
      const list = [...(cands.get(key) ?? [])];
      if (own !== undefined) list.push({ rank: cropRank, value: own, source: cropSrc, lookup: true });
      const w = list.sort((a, b) => b.rank - a.rank || Number(!!a.lookup) - Number(!!b.lookup))[0];
      const v = toNum(w?.value) ?? BUILTIN[key];
      return { key, value: v, base: v, source: w?.source ?? { kind: "built-in", label: "built-in default" }, steps: [] };
    };
    crops.push({ id, label: def.label, share: s / (total || 1), gross: one("gross", def.gross), seed: one("seed", def.seed), losses: one("losses", def.losses), kcalPerKg: one("kcal-per-kg", def.kcalPerKg) });
  }

  // modifiers: the note's list, its yield-mod, and what-if extras
  const mods: Coefficients["modifiers"] = [];
  const opsBy = new Map<string, { op: ModOp; source: Source }[]>();
  const useOps = (ops: ModOp[], source: Source) => { for (const op of ops) { const l = opsBy.get(op.coeff) ?? []; l.push({ op, source }); opsBy.set(op.coeff, l); } };
  const ids = [
    ...(note?.modifiers ?? []).map((id) => ({ id, from: noteSrc("modifiers") })),
    ...(note?.cultureModifiers ?? []).map((m) => ({ id: m.id, from: { kind: "note", label: `culture: ${m.title}`, path: m.path, key: "modifiers" } as Source })),
    ...(note?.areaModifiers ?? []).map((m) => ({ id: m.id, from: { kind: "note", label: `from ${m.title}`, path: m.path, key: "provides-modifier", secret: m.secret || undefined } as Source })),
    ...(over.modifiers ?? []).map((id) => ({ id, from: whatIf("modifiers") })),
  ];
  const seenIds = new Set<string>();
  for (const { id, from } of ids) {
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const def = profile.modifiers.get(id);
    if (!def) { hints.push(`No modifier "${id}" in the profile (${from.label}).`); continue; }
    const source: Source = { kind: "modifier", label: def.label, key: id, secret: def.secret || from.secret || undefined, path: from.path };
    mods.push({ id, label: def.label, source: from, secret: def.secret || !!from.secret });
    useOps(def.ops, source);
    for (const op of def.ops) if (!COEFF_KEYS.has(op.coeff)) hints.push(`Modifier ${def.label} changes "${op.coeff}", which isn't a coefficient.`);
  }
  // the species mix: food energy weighted by each people's appetite
  if (note?.species) {
    const entries = Object.entries(note.species);
    const tot = entries.reduce((a, [, x]) => a + x, 0);
    let k = 0;
    for (const [id, x] of entries) {
      const sd = profile.species.get(id);
      if (!sd) hints.push(`No species "${id}" in the profile (the note's species).`);
      k += (x / (tot || 1)) * (sd?.kcal ?? 1);
    }
    if (tot > 0 && Math.abs(k - 1) > 1e-9) useOps([{ coeff: "kcal", op: "mul", value: k, text: `×${round(k, 3)}` }], { kind: "note", label: "the species mix", path: note.path, key: "species" });
  }
  if (note?.yieldMod !== undefined) useOps([{ coeff: "yield", op: "mul", value: note.yieldMod, text: `×${note.yieldMod}` }], { kind: "note", label: "the note's yield-mod", path: note.path, key: "yield-mod" });
  const applyMods = (c: Coefficient) => {
    const ops = opsBy.get(c.key);
    if (!ops) return;
    const order = ["add", "mul", "max", "min", "set"] as const;
    for (const kind of order) for (const { op, source } of ops.filter((o) => o.op.op === kind)) {
      const before = c.value;
      const after = kind === "add" ? before + op.value : kind === "mul" ? before * op.value : kind === "max" ? Math.max(before, op.value) : kind === "min" ? Math.min(before, op.value) : op.value;
      c.value = after;
      c.steps.push({ text: op.text, source, before, after });
    }
  };
  for (const c of values.values()) applyMods(c);
  for (const cr of crops) for (const c of [cr.gross, cr.seed, cr.losses, cr.kcalPerKg]) applyMods(c);

  return {
    year: profile.year, values, tech, diet, rotation, crops, cropsSource: cropsC?.source ?? { kind: "built-in", label: "built-in default" },
    hinterland: { mode: hMode, source: hC?.source ?? { kind: "built-in", label: "built-in default" } },
    modifiers: mods, size: note?.size, hints,
  };
}

// ---------- explanations ----------

export interface Explained {
  label: string;
  value: number;
  unit?: string;
  /** The formula in words and symbols, with the inputs' labels. */
  formula?: string;
  inputs?: Explained[];
  source?: Source;
  secret?: boolean;
}

/** A coefficient as an explanation leaf; its modifier steps become its inputs. */
export function coeffNode(c: Coefficient, label?: string): Explained {
  const def = COEFFS.find((d) => d.key === c.key);
  const node: Explained = { label: label ?? def?.label ?? c.key, value: c.value, unit: def?.share ? "share" : def?.unit, source: c.source };
  if (c.steps.length) {
    node.formula = [`${fmtNum(c.base)} (${c.source.label})`, ...c.steps.map((s) => `${s.text} (${s.source.label})`)].join(" → ");
    node.inputs = c.steps.map((s) => ({ label: s.source.label, value: s.after, unit: node.unit, formula: `${fmtNum(s.before)} ${s.text}`, source: s.source, secret: s.source.secret }));
    node.secret = c.steps.some((s) => s.source.secret);
  }
  return node;
}

const fmtNum = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString("en-US") : String(round(n, 3)));
export const round = (n: number, d = 0) => { const f = 10 ** d; return Math.round(n * f) / f; };

// ---------- the model ----------

export type Mode = "town" | "with-farmers" | "farming";
export const RING_USES = ["core", "gardens", "arable", "pasture", "woodland"] as const;
export type RingUse = (typeof RING_USES)[number];
export const USE_LABELS: Record<RingUse, string> = { core: "Built-up", gardens: "Gardens", arable: "Arable", pasture: "Pasture and meadow", woodland: "Woodland" };

export interface LandRing { use: RingUse; label: string; ha: number; outerKm: number }

export interface PopulationResult {
  coeffs: Coefficients;
  mode: Mode;
  modeWhy: string;
  population: number;
  /** False when the farms can't feed anyone but themselves (the fixed point has no answer). */
  feasible: boolean;
  needKcal: Explained;
  needKg: Explained;
  netKgPerHa: Explained;
  netKcalPerHa: Explained;
  surplusKg?: Explained;
  rural: Explained;
  totalFed: Explained;
  urbanShare?: Explained;
  uses: Record<RingUse, Explained>;
  fallow: Explained;
  total: Explained;
  rings: LandRing[];
  /** In farming mode: families the fields need against families the settlement has. */
  labor?: { needed: Explained; available: Explained };
  hints: string[];
}

const SMALL_SIZES = new Set(["hamlet", "village", "thorp"]);

export function chooseMode(c: Coefficients, population: number): { mode: Mode; why: string } {
  const m = c.hinterland.mode;
  if (m !== "auto") return { mode: m, why: `hinterland: ${m} (${c.hinterland.source.label})` };
  const below = c.values.get("village-below")!.value;
  if (c.size && SMALL_SIZES.has(c.size.toLowerCase())) return { mode: "farming", why: `auto: size is ${c.size}, so everyone farms` };
  if (population < below) return { mode: "farming", why: `auto: under ${fmtNum(below)} people, so everyone farms` };
  return { mode: "with-farmers", why: `auto: ${fmtNum(population)} people is a town; its farmers are counted too` };
}

/** Grain need per person per year, net yield per hectare of arable, in kcal. */
function supply(c: Coefficients) {
  const v = (k: string) => c.values.get(k)!;
  const kcal = v("kcal"), share = v("grain-share"), milling = v("milling"), yieldM = v("yield"), cropped = v("cropped"), harvests = v("harvests");
  const needKcal: Explained = {
    label: "Grain need per person", value: kcal.value * c.year.days * share.value, unit: "kcal/yr",
    formula: `food energy × ${round(c.year.days, 2)} days a year × grain share`, inputs: [coeffNode(kcal), coeffNode(share)],
  };
  let netKcal = 0, netKg = 0, kcalPerKg = 0;
  const cropNodes: Explained[] = [];
  for (const cr of c.crops) {
    const gross = cr.gross.value * yieldM.value;
    const kgSown = Math.max(0, gross - cr.seed.value) * (1 - cr.losses.value);
    const kgArable = kgSown * cropped.value * harvests.value;
    netKg += cr.share * kgArable;
    netKcal += cr.share * kgArable * cr.kcalPerKg.value * (1 - milling.value);
    kcalPerKg += cr.share * cr.kcalPerKg.value;
    cropNodes.push({
      label: `${cr.label}${c.crops.length > 1 ? ` (${round(cr.share * 100)} % of sown land)` : ""}`, value: kgArable, unit: "kg/ha",
      formula: "(gross × yield multiplier − seed) × (1 − losses) × sown share × harvests",
      inputs: [coeffNode(cr.gross, "Gross harvest"), coeffNode(yieldM), coeffNode(cr.seed, "Seed"), coeffNode(cr.losses, "Losses"), coeffNode(cropped), coeffNode(harvests)],
    });
  }
  const netKgPerHa: Explained = c.crops.length === 1 ? { ...cropNodes[0], label: "Net grain per ha of arable" }
    : { label: "Net grain per ha of arable", value: netKg, unit: "kg/ha", formula: "sum of each crop's net grain × its share", inputs: cropNodes };
  const netKcalPerHa: Explained = {
    label: "Food per ha of arable", value: netKcal, unit: "kcal/yr",
    formula: "net grain × energy per kg × (1 − milling loss)", inputs: [netKgPerHa, ...c.crops.map((cr) => coeffNode(cr.kcalPerKg, `Energy per kg (${cr.label})`)), coeffNode(milling)],
  };
  const needKg: Explained = {
    label: "Grain per person", value: kcalPerKg > 0 ? needKcal.value / (kcalPerKg * (1 - milling.value)) : 0, unit: "kg/yr",
    formula: "grain need ÷ (energy per kg × (1 − milling loss))", inputs: [needKcal, coeffNode(milling)],
  };
  return { needKcal, needKg, netKgPerHa, netKcalPerHa };
}

/** Population → land (§4.5–4.7). */
export function landNeeded(c: Coefficients, population: number, forceMode?: Mode): PopulationResult {
  const hints = [...c.hints];
  const v = (k: string) => c.values.get(k)!;
  const { mode, why } = forceMode ? { mode: forceMode, why: `hinterland: ${forceMode}` } : chooseMode(c, population);
  const P = Math.max(0, population);
  const s = supply(c);
  const N = s.needKcal.value, Y = s.netKcalPerHa.value;
  const F = v("farm-area"), S = v("family-size"), imp = v("imports");
  const exp = v("exports");
  const townNeed = P * N * Math.max(0, 1 - imp.value + exp.value);
  let feasible = Y > 0;
  if (!feasible) hints.push("The fields give no food: seed and losses eat the whole harvest. Raise yields or lower seed.");
  let rural = 0, surplusKg: Explained | undefined, ruralNode: Explained;
  if (mode === "with-farmers") {
    const surplusKcal = F.value * Y - S.value * N;
    const kgPer = s.needKg.value / (N || 1);
    surplusKg = {
      label: "Surplus per farm family", value: surplusKcal * kgPer, unit: "kg/yr",
      formula: "farm area × net grain per ha − family size × grain per person",
      inputs: [coeffNode(F), s.netKgPerHa, coeffNode(S), s.needKg],
    };
    if (surplusKcal <= 0) {
      feasible = false;
      hints.push("These farms can't feed anyone but themselves. Raise yields, farm area or imports.");
    } else rural = (townNeed / surplusKcal) * S.value;
    ruralNode = {
      label: "Farming population", value: feasible ? rural : NaN, unit: "people",
      formula: "town's grain from the land ÷ surplus per family × family size",
      inputs: [{ label: "Town's grain from the land", value: townNeed * kgPer, unit: "kg/yr", formula: exp.value ? "population × grain per person × (1 − imports + exports)" : "population × grain per person × (1 − imports)", inputs: [{ label: "Population", value: P, unit: "people" }, s.needKg, coeffNode(imp), ...(exp.value ? [coeffNode(exp)] : [])] }, surplusKg, coeffNode(S)],
    };
  } else {
    ruralNode = { label: "Farming population", value: mode === "farming" ? P : 0, unit: "people", formula: mode === "farming" ? "everyone farms" : "not counted in town-only mode" };
  }
  const fedFromLand = mode === "with-farmers" ? townNeed + rural * N : townNeed;
  const fed = mode === "with-farmers" ? P + rural : P;
  const totalFed: Explained = { label: "People fed from the land", value: feasible ? fed : NaN, unit: "people", formula: mode === "with-farmers" ? "town + farming population" : "population", inputs: [{ label: "Population", value: P, unit: "people" }, ruralNode] };
  const arableHa = feasible ? fedFromLand / Y : NaN;
  const arable: Explained = {
    label: "Arable", value: arableHa, unit: "ha",
    formula: mode === "with-farmers" ? "(town's grain from the land + farming population × grain per person) ÷ net grain per ha" : "population × grain per person × (1 − imports) ÷ net grain per ha",
    inputs: [totalFed, s.needKcal, coeffNode(imp), s.netKcalPerHa],
  };
  const cropped = v("cropped");
  const fallow: Explained = { label: "of which fallow", value: arableHa * (1 - cropped.value), unit: "ha", formula: "arable × (1 − sown share)", inputs: [arable, coeffNode(cropped)] };
  const town = P;
  const core: Explained = { label: "Built-up", value: town / v("density").value, unit: "ha", formula: "population ÷ built-up density", inputs: [{ label: "Population", value: P, unit: "people" }, coeffNode(v("density"))] };
  const gardens: Explained = { label: "Gardens", value: town * v("gardens").value, unit: "ha", formula: "population × gardens per town dweller", inputs: [{ label: "Population", value: P, unit: "people" }, coeffNode(v("gardens"))] };
  const pasture: Explained = { label: "Pasture and meadow", value: arableHa * v("pasture-ratio").value, unit: "ha", formula: "arable × pasture ratio", inputs: [arable, coeffNode(v("pasture-ratio"))] };
  const woodland: Explained = { label: "Woodland", value: (feasible ? fed : NaN) * v("woodland").value, unit: "ha", formula: "people fed × woodland per person", inputs: [totalFed, coeffNode(v("woodland"))] };
  const uses: Record<RingUse, Explained> = { core, gardens, arable, pasture, woodland };
  const totalHa = RING_USES.reduce((a, u) => a + uses[u].value, 0);
  const total: Explained = { label: "Total hinterland", value: totalHa, unit: "ha", formula: "sum of every land use", inputs: RING_USES.map((u) => uses[u]) };
  let cum = 0;
  const rings: LandRing[] = RING_USES.map((u) => { cum += uses[u].value; return { use: u, label: USE_LABELS[u], ha: uses[u].value, outerKm: Math.sqrt(cum / 100 / Math.PI) }; });

  let urbanShare: Explained | undefined;
  if (mode === "with-farmers" && feasible && fed > 0) {
    urbanShare = { label: "Urban share", value: P / fed, unit: "share", formula: "town ÷ people fed", inputs: [{ label: "Population", value: P, unit: "people" }, totalFed] };
    const lo = v("urban-min").value, hi = v("urban-max").value;
    const pct = (x: number) => `${round(x * 100)} %`;
    if (urbanShare.value > hi) hints.push(`${pct(urbanShare.value)} of the people fed don't farm, above the ${pct(hi)} usual for this profile. Imports, bigger farms or better yields would explain it.`);
    else if (urbanShare.value < lo) hints.push(`Only ${pct(urbanShare.value)} of the people fed live in the town, below the ${pct(lo)} usual for this profile. The farms may be poorer than set, or the town bigger.`);
  }
  let labor: PopulationResult["labor"];
  const whole = (n: number) => Math.round(n).toLocaleString("en-US");
  if (mode === "farming" && feasible && P > 0) {
    const needed: Explained = { label: "Farm families the fields need", value: arableHa / F.value, unit: "families", formula: "arable ÷ farm area", inputs: [arable, coeffNode(F)] };
    const available: Explained = { label: "Families living here", value: P / S.value, unit: "families", formula: "population ÷ family size", inputs: [{ label: "Population", value: P, unit: "people" }, coeffNode(S)] };
    labor = { needed, available };
    if (needed.value > available.value * 1.05) hints.push(`The fields need ${whole(needed.value)} farm families but only ${whole(available.value)} live here. Larger farms, better yields or imports would close the gap.`);
    else if (needed.value < available.value * 0.7) {
      const spare = available.value - needed.value;
      hints.push(`Only ${whole(needed.value)} of ${whole(available.value)} families are needed in the fields; the other ${whole(spare)} could be craftspeople, or this could count as a town.`);
    }
  }
  const arableRing = rings.find((r) => r.use === "arable")!;
  if (feasible && mode !== "farming" && arableRing.outerKm > 5) hints.push(`The arable land reaches ${round(arableRing.outerKm, 1)} km out, beyond a farmer's 4–5 km walk to the fields: the hinterland needs villages of its own.`);
  if (mode === "town") hints.push("Town-only mode: the farmers who grow this food aren't counted, so their land isn't either.");

  return {
    coeffs: c, mode, modeWhy: why, population: P, feasible, needKcal: s.needKcal, needKg: s.needKg, netKgPerHa: s.netKgPerHa, netKcalPerHa: s.netKcalPerHa,
    surplusKg, rural: ruralNode, totalFed, urbanShare, uses, fallow, total, rings, labor, hints,
  };
}

/**
 * Land → population (§4.1): the largest population that `areaHa` hectares of usable land can feed.
 * Every land use is linear in the population, so this divides the area by the land one person needs.
 */
export function capacityOf(c: Coefficients, areaHa: number): { population: number; result: PopulationResult } {
  const probe = (m?: Mode) => landNeeded(c, 1000, m);
  let mode: Mode | undefined = c.hinterland.mode === "auto" ? "with-farmers" : undefined;
  let r = probe(mode);
  let pop = r.feasible && r.total.value > 0 ? (areaHa * 1000) / r.total.value : 0;
  if (c.hinterland.mode === "auto") {
    const m = chooseMode(c, pop).mode;
    if (m !== "with-farmers") { r = probe(m); pop = r.feasible && r.total.value > 0 ? (areaHa * 1000) / r.total.value : 0; mode = m; }
  }
  const result = landNeeded(c, pop, mode);
  return { population: pop, result };
}

/** Area units of a space to hectares (km² = 100 ha). Unknown units: treated as km. */
export function haPerSquareUnit(units: string | undefined): number {
  switch ((units ?? "km").toLowerCase()) {
    case "m": return 1e-4;
    case "ft": return 9.290304e-6;
    case "mi": return 258.998811;
    case "yd": return 8.3612736e-5;
    case "league": case "leagues": return 2330.99;
    default: return 100;
  }
}

// ---------- the vault ----------

/** Which calculator kind a note is for, from its type schema's `calc` block, else from having a population. */
export function populationKind(vault: Vault, n: NoteRecord): "settlement" | "region" | null {
  const k = vault.schemas.calcOf(n.type, "population");
  if (k) return k === "region" ? "region" : "settlement";
  return toNum(n.data.population) !== undefined ? "settlement" : null;
}

/** Everything the calculator needs for one note at time t. */
export function populationFor(vault: Vault, n: NoteRecord, t: Cursor, over: PopulationOverrides = {}, population?: number): PopulationResult {
  const inputs = noteInputs(vault, n, t);
  const c = resolveCoefficients(vault.population, inputs, over);
  return landNeeded(c, population ?? inputs.population ?? 0);
}

/** Notes the population calculator can open, by title. */
export function populationNotes(vault: Vault): NoteRecord[] {
  return [...vault.notes.values()].filter((n) => populationKind(vault, n) !== null).sort((a, b) => a.title.localeCompare(b.title));
}

/** Format hectares as km² (or ha below 1 km²). */
export function formatHa(ha: number): string {
  if (!Number.isFinite(ha)) return "—";
  if (ha < 100) return `${round(ha, ha < 10 ? 1 : 0)} ha`;
  const km2 = ha / 100;
  return `${km2 >= 100 ? Math.round(km2).toLocaleString("en-US") : round(km2, 1)} km²`;
}
