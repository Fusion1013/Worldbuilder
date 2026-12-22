/**
 * Localities (GEOGRAPHY.md §4): everything Worldbuilder knows about one point of a space at one time.
 *
 * Sources, in this phase (7a): zone notes (area shapes, or line shapes with a `buffer`, whose schema
 * fields `provide` an attribute, or with `env-*` keys), landmass, island and water-body notes,
 * regions, derived geometry (coast, river and road distance, latitude), the parent space at the
 * anchor (nested maps), and the vocabulary's defaults. Map art is never read.
 *
 * Everything here is pure given the vault's state: the same code serves the inspector, the player
 * view and the tests. A player vault (secrets already removed) also drops secret attributes.
 */
import { seasonAt, type YearPoint } from "./almanac/seasons.ts";
import type { SeasonDef } from "./calendar.ts";
import { distToLine, inShape, shapeArea, union, type MultiPoly, type Pt, type Shape } from "./geometry.ts";
import { ENV_PREFIX, knownValue, suggestValue, valueDepth, type AttributeDef } from "./environment.ts";
import type { NoteRecord, VaultPath } from "./types.ts";
import type { Cursor } from "./time.ts";
import type { Vault } from "./vault.ts";

export type AttrSource =
  | { kind: "zone"; note: VaultPath; key: string }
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
  return out;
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
  const landParts: MultiPoly[] = [];
  for (const n of vault.notes.values()) {
    if (!hasShapeKey(n)) continue;
    if (t !== null && !vault.time.exists(n, t)) continue;
    const s = vault.shapeAt(n, t);
    if (!s || s.space !== space) continue;
    if (vault.schemas.isA(n.type, "river") || vault.schemas.isA(n.type, "route")) lines.push({ n, shape: s.shape, kind: vault.schemas.isA(n.type, "river") ? "river" : "road" });
    const kind = zoneKind(vault, n, t);
    const provides = providedKeys(vault, n);
    if (!kind && !provides.length) continue;
    const bufferV = vault.time.valueAt(n, "buffer", t);
    const buffer = typeof bufferV === "number" && bufferV > 0 ? bufferV : 0;
    if (s.shape.kind === "line" && !buffer) continue;   // a line only provides within its buffer
    const pr = vault.time.valueAt(n, "zone-priority", t);
    const area = s.shape.kind === "area" ? shapeArea(s.shape) : s.shape.lines.reduce((a, l) => a + l.reduce((d, q, i) => i ? d + Math.hypot(q[0] - l[i - 1][0], q[1] - l[i - 1][1]) : 0, 0), 0) * 2 * buffer;
    zones.push({ n, shape: s.shape, bbox: bboxOf(s.shape), area, buffer, kind: kind ?? "zone", provides, priority: typeof pr === "number" ? pr : 0, secret: vault.isSecret(n) });
    if ((kind === "landmass" || kind === "island") && s.shape.kind === "area") landParts.push(s.shape.polys);
  }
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

interface Candidate { value: string | number; z: ZoneEntry; key: string }

const linkTarget = (v: unknown) => (typeof v === "string" ? (/\[\[([^\]|#^]+)/.exec(v)?.[1] ?? v).trim() : undefined);

/** Everything known about point `p` of `space` at time `t`. */
export function resolveLocality(vault: Vault, space: string, p: Pt, t: Cursor, depth = 0): Locality {
  const voc = vault.environment;
  const idx = zoneIndex(vault, space, t);
  const inside = idx.zones.filter((z) => contains(z, p)).sort((a, b) => a.area - b.area || a.n.title.localeCompare(b.n.title));
  const loc: Locality = {
    space, at: p, time: t, attrs: new Map(), coast: false,
    zones: inside.map((z) => ({ note: z.n.path, kind: z.kind, provides: [], area: z.area, secret: z.secret })),
    regions: [],
  };

  // candidate values from every containing zone
  const cands = new Map<string, Candidate[]>();
  inside.forEach((z, i) => {
    for (const pr of z.provides) {
      const vals = zoneValues(vault, z.n, pr.attr, pr.key, t);
      if (!vals.length) continue;
      loc.zones[i].provides.push(pr.attr);
      if (!cands.has(pr.attr)) cands.set(pr.attr, []);
      for (const value of vals) cands.get(pr.attr)!.push({ value, z, key: pr.key });
    }
  });
  for (const [attr, list] of cands) {
    const def = voc.attributes.get(attr);
    const r = combine(vault, attr, def, list);
    if (r) loc.attrs.set(attr, r);
  }

  // land and water: the most specific landmass, island or water body decides
  const surf = inside.find((z) => z.kind === "landmass" || z.kind === "island" || z.kind === "water");
  if (surf) loc.surface = { value: surf.kind === "water" ? "water" : "land", source: { kind: "zone", note: surf.n.path, key: "type" } };
  else {
    const d = vault.spaceDef(space).surface;
    if (d) loc.surface = { value: d, source: { kind: "default" } };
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
      const par = resolveLocality(vault, parentSpace, pt, t, depth + 1);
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

  // world-wide defaults last
  if (depth === 0) for (const [attr, v] of Object.entries(voc.defaults)) if (!loc.attrs.has(attr)) loc.attrs.set(attr, { value: v, source: { kind: "default" } });

  // secrets: players never get a secret attribute; the GM sees it marked
  for (const [attr, v] of [...loc.attrs]) {
    const def = voc.attributes.get(attr);
    if (def?.secret) { if (vault.player) loc.attrs.delete(attr); else v.secret = true; continue; }
    if (sourceSecret(vault, v.source)) v.secret = true;
    if (v.others) v.others = v.others.filter((o) => !vault.player || !o.secret);
  }
  return loc;
}

/** The values a zone gives an attribute at t (numbers for number attributes), as the resolver reads them. */
export function zoneValues(vault: Vault, n: NoteRecord, attr: string, key: string, t: Cursor): (string | number)[] {
  const v = vault.time.valueAt(n, key, t);
  if (v === undefined || v === null || v === "") return [];
  const def = vault.environment.attributes.get(attr);
  return (Array.isArray(v) ? v : [v]).map((x) => (def?.type === "number" ? (typeof x === "number" ? x : Number(x)) : typeof x === "string" || typeof x === "number" ? String(x) : null))
    .filter((x): x is string | number => x !== null && !(typeof x === "number" && !Number.isFinite(x)));
}

function sourceSecret(vault: Vault, s: AttrSource): boolean {
  if (s.kind === "zone") { const n = vault.get(s.note); return !!n && vault.isSecret(n); }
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
    const v: AttrValue = { value: c.value, source: { kind: "zone", note: c.z.n.path, key: c.key } };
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

function nearestOnLine(p: Pt, l: Pt[]): Pt {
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
      const s = vault.shapeAt(r, t);
      if (!s || s.space !== space || s.shape.kind !== "area" || !inShape(p, s.shape)) continue;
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
