/**
 * Localities (GEOGRAPHY.md §4): everything Worldbuilder knows about one point of a space at one time.
 *
 * Sources: zone notes (area shapes, or line shapes with a `buffer`, whose schema
 * fields `provide` an attribute, or with `env-*` keys), landmass, island and water-body notes,
 * regions, derived geometry (coast, river and road distance, latitude), the parent space at the
 * anchor (nested maps), and the vocabulary's defaults; fields (geography/fields.ts) and rules
 * (geography/rules.ts) as well. Map art is never read.
 *
 * Everything here is pure given the vault's state: the same code serves the inspector, the player
 * view and the tests. A player vault (secrets already removed) also drops secret attributes.
 */
import { seasonAt, yearPointAt, yearPointId, type YearPoint } from "./almanac/seasons.ts";
import type { SeasonDef } from "./calendar.ts";
import { distToLine, inShape, shapeArea, union, type MultiPoly, type Pt, type Shape } from "./geometry.ts";
import { splitNote } from "./frontmatter.ts";
import { closestWord } from "./query.ts";
import { ENV_PREFIX, knownValue, suggestValue, valueDepth, type AttributeDef } from "./environment.ts";
import type { NoteRecord, VaultPath } from "./types.ts";
import type { Cursor } from "./time.ts";
import type { Vault } from "./vault.ts";
import { echoAt } from "./planes/echo.ts";
import { bleedZones } from "./planes/bleed.ts";
import { fieldEntries, sampleField } from "./geography/fields.ts";
import { applyRules, timedRuleAttrs } from "./geography/rules.ts";

export type AttrSource =
  /** `season`: the zone says this only then (its `seasonal` block). */
  | { kind: "zone"; note: VaultPath; key: string; season?: string }
  | { kind: "field"; note: VaultPath }
  /** A rule of environment.yaml: its name and place in the list. */
  | { kind: "rule"; name: string; at: number }
  | { kind: "derived"; what: string }
  | { kind: "parent"; space: string; from: AttrSource }
  | { kind: "default" };

export interface AttrValue {
  value: string | number | string[];
  source: AttrSource;
  /** Candidates that lost (the "also says" line), most specific first. */
  others?: AttrValue[];
  /** GM-only: a secret attribute, or known only from a secret note. */
  secret?: boolean;
  /** A value the vocabulary doesn't list (kept and shown), with the nearest known one. */
  unknown?: { suggestion?: string };
}

export type ZoneKind = "landmass" | "island" | "water" | "region" | "zone";

export interface LocalityZone {
  note: VaultPath;
  kind: ZoneKind;
  /** Attributes this zone provides here. */
  provides: string[];
  area: number;
  secret: boolean;
}

export interface LocalityRegion { note: VaultPath; ruler?: VaultPath; rulerText?: string; secret: boolean; via?: string }

export interface Locality {
  space: string;
  at: Pt;
  time: Cursor;
  attrs: Map<string, AttrValue>;
  /** Every zone containing the point, smallest first. */
  zones: LocalityZone[];
  /** Containing regions, smallest first; from parent spaces last (with `via`). */
  regions: LocalityRegion[];
  surface?: { value: "land" | "water"; source: AttrSource };
  landmass?: { note: VaultPath; island: boolean; area: number; via?: string };
  water?: { note: VaultPath; kind?: string; via?: string };
  /** Distance to the nearest landmass shoreline: positive on land, negative at sea. */
  coastDistance?: number;
  /** Within the vocabulary's coast-width of a shoreline. */
  coast: boolean;
  river?: { note: VaultPath; distance: number };
  road?: { note: VaultPath; distance: number };
  latitude?: number;
  /** South of the equator (when the space, or the one it sits in, has one). */
  south?: boolean;
  /** The season here at `time` (none when timeless, or when the calendar has no seasons). */
  season?: SeasonDef;
  /** The time of year being tried, for season and month terms with no date set. */
  when?: YearPoint;
  /** The anchor's locality in the parent space, for a nested space. */
  parent?: Locality;
}

export interface ZoneEntry {
  n: NoteRecord;
  shape: Shape;
  bbox: [number, number, number, number];
  area: number;
  buffer: number;
  kind: ZoneKind;
  provides: { attr: string; key: string }[];
  /** What it provides when that isn't what the note's own keys say: the bleed of a portal. */
  values?: Record<string, (string | number)[]>;
  priority: number;
  secret: boolean;
}
export interface LineEntry { n: NoteRecord; shape: Shape; kind: "river" | "road" }
export interface ZoneIndex { zones: ZoneEntry[]; lines: LineEntry[]; land: MultiPoly | null }

// ---------- the zone index: per vault version, space and time ----------

const indexCache = new WeakMap<Vault, { version: number; byKey: Map<string, ZoneIndex> }>();

function bboxOf(s: Shape): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const pts = s.kind === "area" ? s.polys.flatMap((p) => p[0] ?? []) : s.lines.flat();
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

const hasShapeKey = (n: NoteRecord) => "shape" in n.data || Object.keys(n.data).some((k) => k.startsWith("shape@"));

/** What a note provides: schema fields marked `provides`, and `env-*` keys (dated versions folded in). */
export function providedKeys(vault: Vault, n: NoteRecord): { attr: string; key: string }[] {
  const out: { attr: string; key: string }[] = [];
  const seen = new Set<string>();
  for (const f of vault.schemas.resolve(n.type)?.fields ?? []) if (f.provides) { out.push({ attr: f.attribute ?? f.name, key: f.name }); seen.add(f.name); }
  for (const k of Object.keys(n.data)) {
    const base = k.includes("@") ? k.slice(0, k.indexOf("@")) : k;
    if (!base.startsWith(ENV_PREFIX) || base.length <= ENV_PREFIX.length || seen.has(base)) continue;
    seen.add(base);
    out.push({ attr: base.slice(ENV_PREFIX.length), key: base });
  }
  // what it only says in some seasons
  for (const b of seasonalBlocks(n)) for (const { values } of b.seasons) for (const k of Object.keys(values)) {
    if (!k.startsWith(ENV_PREFIX) || k.length <= ENV_PREFIX.length || seen.has(k)) continue;
    seen.add(k);
    out.push({ attr: k.slice(ENV_PREFIX.length), key: k });
  }
  return out;
}

// ---------- values by season (GEOGRAPHY.md §9.7) ----------

/** A zone's values by season: `seasonal: { winter: { terrain: ice } }`. They stand in for its plain ones. */
export const SEASONAL = "seasonal";
/** The usual weather: one text, or one for each season. */
export const WEATHER = "weather";

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isSaid = (v: unknown) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
const baseOf = (k: string) => (k.includes("@") ? k.slice(0, k.indexOf("@")) : k);

/** Every `seasonal` block of a note, also dated ones. Seasons whose value isn't a map are left out. */
export function seasonalBlocks(n: NoteRecord): { key: string; seasons: { season: string; values: Record<string, unknown> }[] }[] {
  return Object.entries(n.data).filter(([k, v]) => baseOf(k) === SEASONAL && isMap(v))
    .map(([key, v]) => ({ key, seasons: Object.entries(v as Record<string, unknown>).flatMap(([season, values]) => (isMap(values) ? [{ season, values }] : [])) }));
}

const bySeason = (v: unknown, season: string): unknown => (isMap(v) ? v[Object.keys(v).find((k) => k.trim().toLowerCase() === season.toLowerCase()) ?? ""] : undefined);

/** The one in force at t. Before the first dated one, the plain one holds. */
const inForce = (vault: Vault, n: NoteRecord, key: string, t: Cursor) => vault.time.valueAt(n, key, t) ?? n.data[key];

/** What the zone's block in force at t says of an attribute in this season. */
function seasonalValue(vault: Vault, n: NoteRecord, attr: string, key: string, t: Cursor, season: string | undefined): unknown {
  if (season === undefined) return undefined;
  const s = bySeason(inForce(vault, n, SEASONAL, t), season);
  if (!isMap(s)) return undefined;
  return isSaid(s[key]) ? s[key] : isSaid(s[attr]) ? s[attr] : undefined;
}

const seasonalCache = new WeakMap<Vault, { version: number; attrs: Set<string> }>();
/** The attributes that some zone or rule gives by season. */
export function seasonalAttrs(vault: Vault): Set<string> {
  const byRule = timedRuleAttrs(vault), byZone = zoneSeasonal(vault);
  return byRule.size ? new Set([...byZone, ...byRule]) : byZone;
}
function zoneSeasonal(vault: Vault): Set<string> {
  const c = seasonalCache.get(vault);
  if (c && c.version === vault.version) return c.attrs;
  const attrs = new Set<string>();
  for (const n of vault.notes.values()) {
    const blocks = seasonalBlocks(n);
    if (!blocks.length) continue;
    const provides = providedKeys(vault, n);
    for (const b of blocks) for (const { values } of b.seasons) for (const k of Object.keys(values)) for (const p of provides) if (p.key === k || p.attr === k) attrs.add(p.attr);
  }
  seasonalCache.set(vault, { version: vault.version, attrs });
  return attrs;
}

/** What is wrong with a note's `seasonal` and `weather`: seasons the calendar doesn't have, attributes the note doesn't give. */
export function seasonalIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  const out: { key: string; message: string }[] = [], cal = vault.calendars.default, names = (cal.def.seasons ?? []).map((s) => s.name);
  for (const [key, v] of Object.entries(n.data)) {
    const base = baseOf(key);
    if ((base !== SEASONAL && base !== WEATHER) || !isSaid(v)) continue;
    if (!isMap(v)) { if (base === SEASONAL) out.push({ key, message: `${base} needs values under each season, like winter: { terrain: ice }` }); continue; }
    if (!names.length) { out.push({ key, message: `${cal.name} has no seasons yet; add them in Calendars` }); continue; }
    for (const [season, values] of Object.entries(v)) {
      if (!names.some((s) => s.toLowerCase() === season.trim().toLowerCase())) { const near = closestWord(season, names); out.push({ key, message: `"${season}" isn't a season of ${cal.name}${near ? `; did you mean ${near}?` : ""}` }); }
      if (base !== SEASONAL || values === null) continue;
      if (!isMap(values)) { out.push({ key, message: `${season} needs values, like { terrain: ice }` }); continue; }
      const provides = providedKeys(vault, n);
      for (const k of Object.keys(values)) if (!provides.some((p) => p.key === k || p.attr === k)) out.push({ key, message: `${season}: a ${n.type || "note"} doesn't give ${k}${vault.environment.attributes.has(k) ? `; use ${ENV_PREFIX}${k}` : ""}` });
    }
  }
  return out;
}

/** The rows of a table about the weather in the note's text: under a heading that names it, or with it in the table's head. */
function weatherTable(text: string): { season: string; text: string }[] {
  const out: { season: string; text: string }[] = [], cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").replace(/\*\*|__/g, "").trim());
  const lines = splitNote(text).body.split(/\r?\n/);
  let under = false;
  for (let i = 0; i < lines.length; i++) {
    const h = /^#{1,6}\s+(.*)$/.exec(lines[i]);
    if (h) { under = /\bweather\b/i.test(h[1]); continue; }
    if (!lines[i].includes("|") || !/^\s*\|?[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] ?? "")) continue;
    const head = cells(lines[i]), use = under || head.some((c) => /\bweather\b/i.test(c));
    for (i += 2; i < lines.length && lines[i].includes("|"); i++) {
      const [season, ...rest] = cells(lines[i]);
      if (use) out.push({ season, text: rest.map((c, k) => (c && rest.length > 1 && head[k + 1] ? `${head[k + 1]}: ${c}` : c)).filter(Boolean).join(" · ") });
    }
    i--;
  }
  return out;
}

export interface Weather { text: string; note: VaultPath; season?: string; secret: boolean }
/** The usual weather here in the season: from the smallest zone that tells it, also on the map around this one. */
export function typicalWeather(vault: Vault, l: Locality): Weather | undefined {
  const season = l.season?.name;
  for (let cur: Locality | undefined = l; cur; cur = cur.parent) for (const z of cur.zones) {
    const n = vault.get(z.note);
    if (!n) continue;
    const v = inForce(vault, n, WEATHER, cur.time);
    if (typeof v === "string" && v.trim()) return { text: v.trim(), note: z.note, secret: z.secret };
    if (season === undefined) continue;
    const own = bySeason(v, season), text = isSaid(own) && typeof own !== "object" ? String(own) : isMap(v) ? undefined : weatherTable(n.text).find((r) => r.season.toLowerCase() === season.toLowerCase())?.text;
    if (text) return { text, note: z.note, season, secret: z.secret };
  }
  return undefined;
}

export function zoneKind(vault: Vault, n: NoteRecord, t: Cursor): ZoneKind | null {
  const s = vault.schemas;
  if (s.isA(n.type, "island") || (s.isA(n.type, "landmass") && vault.time.valueAt(n, "island", t) === true)) return "island";
  if (s.isA(n.type, "landmass")) return "landmass";
  if (s.isA(n.type, "water-body")) return "water";
  if (s.isA(n.type, "region")) return "region";
  return null;
}

function buildIndex(vault: Vault, space: string, t: Cursor): ZoneIndex {
  const zones: ZoneEntry[] = [], lines: LineEntry[] = [];
  const landParts: MultiPoly[] = [], echo = echoAt(vault, space, t);
  for (const n of vault.notes.values()) {
    if (!hasShapeKey(n)) continue;
    if (t !== null && !vault.time.exists(n, t)) continue;
    const s = vault.shapeOn(n, space, t, echo);
    if (!s) continue;
    if (vault.schemas.isA(n.type, "river") || vault.schemas.isA(n.type, "route")) lines.push({ n, shape: s.shape, kind: vault.schemas.isA(n.type, "river") ? "river" : "road" });
    const kind = zoneKind(vault, n, t);
    const provides = providedKeys(vault, n);
    if (!kind && !provides.length && !Object.keys(n.data).some((k) => baseOf(k) === WEATHER)) continue;
    const bufferV = vault.time.valueAt(n, "buffer", t);
    const buffer = typeof bufferV === "number" && bufferV > 0 ? bufferV : 0;
    if (s.shape.kind === "line" && !buffer) continue;   // a line only provides within its buffer
    const pr = vault.time.valueAt(n, "zone-priority", t);
    const area = s.shape.kind === "area" ? shapeArea(s.shape) : s.shape.lines.reduce((a, l) => a + l.reduce((d, q, i) => i ? d + Math.hypot(q[0] - l[i - 1][0], q[1] - l[i - 1][1]) : 0, 0), 0) * 2 * buffer;
    zones.push({ n, shape: s.shape, bbox: bboxOf(s.shape), area, buffer, kind: kind ?? "zone", provides, priority: typeof pr === "number" ? pr : 0, secret: vault.isSecret(n) });
    if ((kind === "landmass" || kind === "island") && s.shape.kind === "area") landParts.push(s.shape.polys);
  }
  zones.push(...bleedZones(vault, space, t));
  let land: MultiPoly | null = null;
  if (landParts.length === 1) land = landParts[0];
  else if (landParts.length > 1) { try { land = union(landParts); } catch { land = landParts.flat(); } }
  return { zones, lines, land };
}

export function zoneIndex(vault: Vault, space: string, t: Cursor): ZoneIndex {
  let c = indexCache.get(vault);
  if (!c || c.version !== vault.version) { c = { version: vault.version, byKey: new Map() }; indexCache.set(vault, c); }
  const key = `${space}\u0000${t}`;
  let idx = c.byKey.get(key);
  if (!idx) {
    idx = buildIndex(vault, space, t);
    if (c.byKey.size > 32) c.byKey.delete(c.byKey.keys().next().value!);
    c.byKey.set(key, idx);
  }
  return idx;
}

function contains(z: ZoneEntry, p: Pt): boolean {
  const [x0, y0, x1, y1] = z.bbox, b = z.buffer;
  if (p[0] < x0 - b || p[0] > x1 + b || p[1] < y0 - b || p[1] > y1 + b) return false;
  if (z.shape.kind === "area") return inShape(p, z.shape) || (b > 0 && minRingDist(p, z.shape.polys) <= b);
  return z.shape.lines.some((l) => distToLine(p, l) <= b);
}

export const minRingDist = (p: Pt, polys: MultiPoly) => { let d = Infinity; for (const poly of polys) for (const r of poly) d = Math.min(d, distToLine(p, r, true)); return d; };
export const shapeDist = (p: Pt, s: Shape) => (s.kind === "area" ? (inShape(p, s) ? 0 : minRingDist(p, s.polys)) : Math.min(...s.lines.map((l) => distToLine(p, l))));

// ---------- resolving ----------

interface Candidate { value: string | number; z: ZoneEntry; key: string; season?: string }

const linkTarget = (v: unknown) => (typeof v === "string" ? (/\[\[([^\]|#^]+)/.exec(v)?.[1] ?? v).trim() : undefined);

/** Is the point south of the equator, of its own space or of the one around it? */
function southOf(vault: Vault, space: string, p: Pt, t: Cursor, depth = 0): boolean | undefined {
  const { equator, parent } = vault.spaceDef(space);
  if (equator !== undefined) return p[1] > equator;
  const pt = parent && depth < 12 ? anchorPoint(vault, space, p, t) : undefined;
  return pt && southOf(vault, parent!, pt, t, depth + 1);
}

export interface LocalityOptions {
  /** The time of year, when it isn't simply the one at t. */
  when?: YearPoint;
  /** Leave out what zones say by season: for things that take a whole year, such as how many people the land feeds. */
  allYear?: boolean;
}

/** Everything known about point `p` of `space` at time `t`. */
export function resolveLocality(vault: Vault, space: string, p: Pt, t: Cursor, depth = 0, opts: LocalityOptions = {}): Locality {
  const voc = vault.environment;
  const idx = zoneIndex(vault, space, t);
  const inside = idx.zones.filter((z) => contains(z, p)).sort((a, b) => a.area - b.area || a.n.title.localeCompare(b.n.title));
  const loc: Locality = {
    space, at: p, time: t, attrs: new Map(), coast: false,
    zones: inside.map((z) => ({ note: z.n.path, kind: z.kind, provides: [], area: z.area, secret: z.secret })),
    regions: [],
  };

  if (opts.when) loc.when = opts.when;

  // the season decides what a zone with a `seasonal` block says
  const year = opts.allYear || !seasonalAttrs(vault).size ? undefined : opts.when ?? (t === null ? undefined : yearPointAt(vault.calendars.default, t));
  const season = year && (southOf(vault, space, p, t) ? year.south : year.north)?.name;

  // candidate values from every containing zone
  const cands = new Map<string, Candidate[]>();
  inside.forEach((z, i) => {
    for (const pr of z.provides) {
      const vals = entryValues(vault, z, pr.attr, pr.key, t, season);
      if (!vals.length) continue;
      loc.zones[i].provides.push(pr.attr);
      if (!cands.has(pr.attr)) cands.set(pr.attr, []);
      const only = !z.values && seasonalValue(vault, z.n, pr.attr, pr.key, t, season) !== undefined ? season : undefined;
      for (const value of vals) cands.get(pr.attr)!.push({ value, z, key: pr.key, season: only });
    }
  });
  for (const [attr, list] of cands) {
    const def = voc.attributes.get(attr);
    const r = combine(vault, attr, def, list);
    if (r) loc.attrs.set(attr, r);
  }

  // fields: a number for every point
  for (const f of fieldEntries(vault, space, t)) {
    const def = voc.attributes.get(f.attr)!, value = def.sources.includes("fields") ? sampleField(f.grid, p) : undefined;
    if (value === undefined) continue;
    const v: AttrValue = { value, source: { kind: "field", note: f.n.path }, ...(f.secret && { secret: true }) }, cur = loc.attrs.get(f.attr);
    // zones come first unless the attribute says otherwise; of two fields, the smaller one
    if (cur && !(cur.source.kind !== "field" && def.sources.indexOf("fields") < def.sources.indexOf("zones"))) cur.others = [...(cur.others ?? []), v];
    else loc.attrs.set(f.attr, cur ? { ...v, others: [{ ...cur, others: undefined }, ...(cur.others ?? [])] } : v);
  }

  // land and water: the most specific landmass, island or water body decides
  const surf = inside.find((z) => z.kind === "landmass" || z.kind === "island" || z.kind === "water");
  if (surf) loc.surface = { value: surf.kind === "water" ? "water" : "land", source: { kind: "zone", note: surf.n.path, key: "type" } };
  else {
    const { surface: d, seaLevel } = vault.spaceDef(space), high = seaLevel === undefined ? undefined : loc.attrs.get(ELEVATION);
    if (typeof high?.value === "number") loc.surface = { value: high.value < seaLevel! ? "water" : "land", source: high.source };
    else if (d) loc.surface = { value: d, source: { kind: "default" } };
  }
  const lm = inside.find((z) => z.kind === "landmass" || z.kind === "island");
  if (lm) loc.landmass = { note: lm.n.path, island: lm.kind === "island", area: lm.area };
  const wb = inside.find((z) => z.kind === "water");
  if (wb) { const k = vault.time.valueAt(wb.n, "water-kind", t); loc.water = { note: wb.n.path, kind: typeof k === "string" ? k : undefined }; }
  if (idx.land) {
    const d = minRingDist(p, idx.land);
    const onLand = idx.land.some((poly) => inShape(p, { kind: "area", polys: [poly] }));
    loc.coastDistance = onLand ? d : -d;
    loc.coast = d <= voc.coastWidth;
  }
  for (const l of idx.lines) {
    const d = shapeDist(p, l.shape);
    const cur = loc[l.kind];
    if (!cur || d < cur.distance) loc[l.kind] = { note: l.n.path, distance: d };
  }
  const sd = vault.spaceDef(space);
  if (sd.equator !== undefined && sd.poleDistance) loc.latitude = Math.max(-90, Math.min(90, ((sd.equator - p[1]) / sd.poleDistance) * 90));

  if (sd.equator !== undefined) loc.south = p[1] > sd.equator;

  // regions, smallest first, with their ruler then
  for (const z of inside) {
    if (z.kind !== "region") continue;
    const rv = vault.time.valueAt(z.n, "ruler", t);
    const rt = linkTarget(rv);
    loc.regions.push({ note: z.n.path, ruler: rt ? vault.resolve(rt) : undefined, rulerText: rt, secret: z.secret });
  }

  // a nested space takes what it lacks from its parent, at the anchor
  const parentSpace = sd.parent;
  if (parentSpace && depth < 12) {
    const pt = anchorPoint(vault, space, p, t);
    if (pt) {
      const par = resolveLocality(vault, parentSpace, pt, t, depth + 1, opts);
      loc.parent = par;
      for (const [attr, v] of par.attrs) {
        if (loc.attrs.has(attr)) continue;
        const def = voc.attributes.get(attr);
        const inherit = def ? def.inherit : typeof v.value === "string" || Array.isArray(v.value);
        if (!inherit) continue;
        // defaults stay defaults; anything else came from the parent space
        loc.attrs.set(attr, v.source.kind === "default" ? v : { ...v, source: { kind: "parent", space: parentSpace, from: v.source }, others: undefined });
      }
      if (!loc.surface && par.surface) loc.surface = { value: par.surface.value, source: { kind: "parent", space: parentSpace, from: par.surface.source } };
      if (!loc.landmass && par.landmass) loc.landmass = { ...par.landmass, via: par.landmass.via ?? parentSpace };
      if (!loc.water && par.water && loc.surface?.value === "water") loc.water = { ...par.water, via: par.water.via ?? parentSpace };
      if (loc.latitude === undefined && par.latitude !== undefined) loc.latitude = par.latitude;
      if (loc.south === undefined && par.south !== undefined) loc.south = par.south;
      for (const r of par.regions) loc.regions.push({ ...r, via: r.via ?? parentSpace });
    }
  }

  if (depth === 0 && t !== null) loc.season = seasonAt(vault.calendars.default, t, loc.south);

  // world-wide defaults last; a rule can go by one, and stands before it
  for (const [attr, v] of Object.entries(voc.defaults)) if (!loc.attrs.has(attr)) loc.attrs.set(attr, { value: v, source: { kind: "default" } });

  applyRules(vault, loc, opts.allYear);

  // secrets: players never get a secret attribute; the GM sees it marked
  for (const [attr, v] of [...loc.attrs]) {
    const def = voc.attributes.get(attr);
    if (def?.secret) { if (vault.player) loc.attrs.delete(attr); else v.secret = true; continue; }
    if (sourceSecret(vault, v.source)) v.secret = true;
    if (v.others) v.others = v.others.filter((o) => !vault.player || !o.secret);
  }
  return loc;
}

/** Compared with a space's `sea-level`. */
export const ELEVATION = "elevation";

const inSeason = new WeakMap<Locality, Map<string, Locality>>();
/** A locality with no date, at one time of year. */
export function atTimeOfYear(vault: Vault, l: Locality, when: YearPoint): Locality {
  if (!seasonalAttrs(vault).size) return { ...l, when };
  let m = inSeason.get(l);
  if (!m) inSeason.set(l, m = new Map());
  const id = yearPointId(when);
  let r = m.get(id);
  if (!r) m.set(id, r = resolveLocality(vault, l.space, l.at, l.time, 0, { when }));
  return r;
}

/** The values of a zone in the index: worked out with it, or read from its note. */
export const entryValues = (vault: Vault, z: ZoneEntry, attr: string, key: string, t: Cursor, season?: string): (string | number)[] => z.values?.[attr] ?? (z.values ? [] : zoneValues(vault, z.n, attr, key, t, season));

/** The values a zone gives an attribute at t (numbers for number attributes), as the resolver reads them. Without a season, those of the whole year. */
export function zoneValues(vault: Vault, n: NoteRecord, attr: string, key: string, t: Cursor, season?: string): (string | number)[] {
  const v = seasonalValue(vault, n, attr, key, t, season) ?? vault.time.valueAt(n, key, t);
  if (v === undefined || v === null || v === "") return [];
  const def = vault.environment.attributes.get(attr);
  return (Array.isArray(v) ? v : [v]).map((x) => (def?.type === "number" ? (typeof x === "number" ? x : Number(x)) : typeof x === "string" || typeof x === "number" ? String(x) : null))
    .filter((x): x is string | number => x !== null && !(typeof x === "number" && !Number.isFinite(x)));
}

function sourceSecret(vault: Vault, s: AttrSource): boolean {
  if (s.kind === "zone" || s.kind === "field") { const n = vault.get(s.note); return !!n && vault.isSecret(n); }
  if (s.kind === "parent") return sourceSecret(vault, s.from);
  return false;
}

/** Where a nested space sits in its parent: projected through its extent, else its anchor note's place. */
export function anchorPoint(vault: Vault, space: string, p: Pt, t: Cursor): Pt | undefined {
  const parent = vault.spaceDef(space).parent;
  if (!parent) return undefined;
  const pr = vault.projectorFor(space);
  if (pr) return pr.toParent(p[0], p[1]);
  const a = vault.anchorNote(space);
  const pl = a ? vault.time.placeAt(a, t) : undefined;
  if (!pl) return undefined;
  return pl.space === parent ? [pl.x, pl.y] : vault.pointIn(parent, pl.space, [pl.x, pl.y]);
}

function combine(vault: Vault, attr: string, def: AttributeDef | undefined, list: Candidate[]): AttrValue | undefined {
  if (!list.length) return undefined;
  const voc = vault.environment;
  const mk = (c: Candidate): AttrValue => {
    const v: AttrValue = { value: c.value, source: { kind: "zone", note: c.z.n.path, key: c.key, ...(c.season !== undefined && { season: c.season }) } };
    if (c.z.secret) v.secret = true;
    if (def && typeof c.value === "string" && !knownValue(voc, attr, c.value)) v.unknown = { suggestion: suggestValue(voc, attr, c.value) };
    return v;
  };
  const depth = (c: Candidate) => (typeof c.value === "string" ? valueDepth(voc, attr, c.value) : 0);
  const specific = (a: Candidate, b: Candidate) => a.z.area - b.z.area || b.z.priority - a.z.priority || depth(b) - depth(a) || a.z.n.title.localeCompare(b.z.n.title);
  const rule = def?.combine ?? (list.length > 1 && list.every((c) => c.z === list[0].z) ? "all" : voc.combineDefault);
  const sorted = [...list].sort(rule === "priority" ? (a, b) => b.z.priority - a.z.priority || specific(a, b) : specific);
  const distinct = (xs: Candidate[]) => xs.filter((c, i) => xs.findIndex((d) => d.value === c.value) === i);
  if (rule === "all" || def?.multi) {
    const ds = distinct(sorted);
    const win = mk(ds[0]);
    win.value = ds.map((c) => String(c.value));
    if (ds.some((c) => c.z.secret)) win.secret = true;
    return win;
  }
  if ((rule === "max" || rule === "min" || rule === "mean") && sorted.every((c) => typeof c.value === "number")) {
    const nums = sorted.map((c) => c.value as number);
    if (rule === "mean") {
      const win = mk(sorted[0]);
      win.value = nums.reduce((a, b) => a + b, 0) / nums.length;
      win.source = sorted.length > 1 ? { kind: "derived", what: `mean of ${sorted.length} zones` } : win.source;
      win.others = sorted.length > 1 ? sorted.map(mk) : undefined;
      return win;
    }
    const best = sorted.reduce((a, b) => ((rule === "max" ? (b.value as number) > (a.value as number) : (b.value as number) < (a.value as number)) ? b : a));
    const win = mk(best);
    const rest = distinct(sorted.filter((c) => c !== best));
    if (rest.length) win.others = rest.map(mk);
    return win;
  }
  const win = mk(sorted[0]);
  const rest = distinct(sorted.slice(1)).filter((c) => c.value !== sorted[0].value);
  if (rest.length) win.others = rest.map(mk);
  return win;
}

// ---------- around the point: nearest place, nearby notes, history ----------

const DIRS = ["E", "NE", "N", "NW", "W", "SW", "S", "SE"];
/** Compass direction from `from` to `to` (y grows down, north is up). */
export function compass(from: Pt, to: Pt): string {
  const a = Math.atan2(-(to[1] - from[1]), to[0] - from[0]);
  return DIRS[(Math.round(a / (Math.PI / 4)) + 8) % 8];
}

export function nearestOnLine(p: Pt, l: Pt[]): Pt {
  let best: Pt = l[0], bd = Infinity;
  for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i], dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
    const k = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
    const q: Pt = [a[0] + k * dx, a[1] + k * dy], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

export interface NearbyItem { note: VaultPath; distance: number; direction: string; line?: boolean }

/** Placed notes near the point (and routes and rivers passing nearby), nearest first. */
export function nearbyNotes(vault: Vault, space: string, p: Pt, t: Cursor, radius: number): NearbyItem[] {
  const out: NearbyItem[] = [];
  for (const { n, place } of vault.placedAt(space, t)) {
    if (vault.schemas.isA(n.type, "region")) continue;
    const d = Math.hypot(place.x - p[0], place.y - p[1]);
    if (d <= radius) out.push({ note: n.path, distance: d, direction: d < 1e-9 ? "" : compass(p, [place.x, place.y]) });
  }
  for (const l of zoneIndex(vault, space, t).lines) {
    if (l.shape.kind !== "line") continue;
    let best: Pt | null = null, bd = Infinity;
    for (const line of l.shape.lines) { const q = nearestOnLine(p, line), d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = q; } }
    if (best && bd <= radius) out.push({ note: l.n.path, distance: bd, direction: bd < 1e-9 ? "" : compass(p, best), line: true });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

/** The nearest placed place (not a region), for "18 km SE of Thessa". */
export function nearestPlace(vault: Vault, space: string, p: Pt, t: Cursor): { note: VaultPath; distance: number; direction: string } | undefined {
  let best: { note: VaultPath; distance: number; direction: string } | undefined;
  for (const { n, place } of vault.placedAt(space, t)) {
    if (vault.schemas.isA(n.type, "region") || !vault.schemas.isA(n.type, "place")) continue;
    const d = Math.hypot(place.x - p[0], place.y - p[1]);
    if (!best || d < best.distance) best = { note: n.path, distance: d, direction: d < 1e-9 ? "" : compass([place.x, place.y], p) };
  }
  return best;
}

export interface HistoryHere {
  /** History notes placed at or near the point, by date. */
  events: { note: VaultPath; distance: number; from: number }[];
  /** Battles and other notes whose own map (a nested space) covers the point. */
  battlefields: { note: VaultPath; space: string }[];
  /** Who held the point over time, from the regions' dated borders. */
  ownership: { region: VaultPath; from: number; to: number }[];
}

export function historyHere(vault: Vault, space: string, p: Pt, radius: number): HistoryHere {
  const events: HistoryHere["events"] = [];
  for (const n of vault.notes.values()) {
    const nt = vault.time.noteTime(n);
    if (!nt.history || !nt.dated) continue;
    const pl = vault.time.placeAt(n, null);
    if (!pl || pl.space !== space) continue;
    const d = Math.hypot(pl.x - p[0], pl.y - p[1]);
    if (d <= radius) events.push({ note: n.path, distance: d, from: nt.from });
  }
  events.sort((a, b) => a.from - b.from);
  const battlefields: HistoryHere["battlefields"] = [];
  for (const def of vault.childSpaces(space)) {
    const e = def.extent, a = vault.anchorNote(def.name);
    if (!e || !a || !vault.time.noteTime(a).history) continue;
    if (p[0] >= e[0][0] && p[0] <= e[1][0] && p[1] >= e[0][1] && p[1] <= e[1][1]) battlefields.push({ note: a.path, space: def.name });
  }
  return { events, battlefields, ownership: ownershipAt(vault, space, p) };
}

/** The smallest region containing the point, through every change of region borders and lifespans. */
export function ownershipAt(vault: Vault, space: string, p: Pt): { region: VaultPath; from: number; to: number }[] {
  const regions = [...vault.notes.values()].filter((n) => vault.schemas.isA(n.type, "region") && hasShapeKey(n));
  const days = new Set<number>();
  for (const r of regions) {
    const nt = vault.time.noteTime(r);
    if (Number.isFinite(nt.from)) days.add(nt.from);
    if (Number.isFinite(nt.to)) days.add(nt.to);
    for (const c of nt.changes.get("shape") ?? []) days.add(c.day);
  }
  const at = (t: Cursor): VaultPath | undefined => {
    let best: { path: VaultPath; a: number } | undefined;
    for (const r of regions) {
      if (t !== null && !vault.time.exists(r, t)) continue;
      const s = vault.shapeOn(r, space, t);
      if (!s || s.shape.kind !== "area" || !inShape(p, s.shape)) continue;
      const a = shapeArea(s.shape);
      if (!best || a < best.a) best = { path: r.path, a };
    }
    return best?.path;
  };
  const sorted = [...days].sort((a, b) => a - b);
  if (!sorted.length) { const r = at(null); return r ? [{ region: r, from: -Infinity, to: Infinity }] : []; }
  const out: { region: VaultPath; from: number; to: number }[] = [];
  // before the first change, whatever holds then has always held
  let cur: VaultPath | undefined = at(sorted[0] - 1), start = -Infinity;
  sorted.forEach((d) => {
    const r = at(d);
    if (r === cur) return;
    if (cur) out.push({ region: cur, from: start, to: d });
    cur = r; start = d;
  });
  if (cur) out.push({ region: cur, from: start, to: Infinity });
  return out;
}
