/**
 * The hinterland on the map (POPULATION.md §5): circle rings, terrain-aware rings grown over usable
 * land in order of travel cost, the walking limits, neighbours whose hinterlands overlap, and
 * suggested satellite villages. Pure functions over the vault; the desktop draws the results.
 */
import { intersection, type MultiPoly, type Pt } from "../geometry.ts";
import { zoneIndex, zoneValues } from "../locality.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { LandEntry, MapSettings } from "./profile.ts";
import { populationFor, populationKind, RING_USES, USE_LABELS, type PopulationResult, type RingUse } from "./model.ts";

/** Space units in one kilometre. Unknown units are taken as km. */
export function unitsPerKm(units: string | undefined): number {
  switch ((units ?? "km").toLowerCase()) {
    case "m": return 1000;
    case "ft": return 3280.84;
    case "yd": return 1093.61;
    case "mi": return 0.621371;
    case "league": case "leagues": return 0.207123;
    default: return 1;
  }
}

// ---------- circles ----------

export interface CircleRing { use: RingUse; label: string; ha: number; outerKm: number; outer: number }

/** The model's rings with radii in space units. */
export function circleRings(r: PopulationResult, upk: number): CircleRing[] {
  return r.rings.map((ring) => ({ ...ring, outer: ring.outerKm * upk }));
}

/** A circle as a polygon, for drawing and clipping. */
export function circlePoly(c: Pt, radius: number, n = 72): MultiPoly {
  const ring: Pt[] = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; ring.push([c[0] + Math.cos(a) * radius, c[1] + Math.sin(a) * radius]); }
  return [[ring]];
}

// ---------- the cost grid ----------

/**
 * Every grid cell whose centre lies inside the polygons (even-odd over all rings, so holes stay out),
 * by scanlines: one pass over the edges per row instead of a point-in-polygon test per cell.
 */
export function rasterPolys(polys: MultiPoly, f: { x0: number; y0: number; cell: number; n: number }, write: (k: number) => void) {
  const { x0, y0, cell, n } = f;
  let ymin = Infinity, ymax = -Infinity;
  const edges: [number, number, number, number][] = [];
  for (const poly of polys) for (const ring of poly) {
    for (let a = 0; a < ring.length; a++) {
      const p = ring[a], q = ring[(a + 1) % ring.length];
      if (p[1] === q[1]) continue;
      edges.push([p[0], p[1], q[0], q[1]]);
      ymin = Math.min(ymin, p[1], q[1]); ymax = Math.max(ymax, p[1], q[1]);
    }
  }
  if (!edges.length) return;
  const j0 = Math.max(0, Math.floor((ymin - y0) / cell - 0.5)), j1 = Math.min(n - 1, Math.ceil((ymax - y0) / cell));
  const xs: number[] = [];
  for (let j = j0; j <= j1; j++) {
    const y = y0 + (j + 0.5) * cell;
    xs.length = 0;
    for (const [ax, ay, bx, by] of edges) if ((ay <= y) !== (by <= y)) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let e = 0; e + 1 < xs.length; e += 2) {
      const i0 = Math.max(0, Math.ceil((xs[e] - x0) / cell - 0.5)), i1 = Math.min(n - 1, Math.floor((xs[e + 1] - x0) / cell - 0.5));
      for (let i = i0; i <= i1; i++) write(j * n + i);
    }
  }
}

/** Shares of a cell each use can take, and the cost of crossing it; water cells can't be used or crossed. */
export interface CellLand { settle: number; arable: number; pasture: number; woodland: number; cost: number }
const USE_KEY: Record<RingUse, keyof CellLand> = { core: "settle", gardens: "settle", arable: "arable", pasture: "pasture", woodland: "woodland" };

/** The land entry for an environment value: the value itself, else its nearest ancestor in the taxonomy. */
function entryFor(vault: Vault, land: Map<string, LandEntry>, attr: string, value: string | undefined): LandEntry | undefined {
  const parents = vault.environment.attributes.get(attr)?.parents;
  for (let v = value, guard = 0; v !== undefined && guard < 20; v = parents?.get(v), guard++) {
    const e = land.get(v);
    if (e) return e;
  }
  return undefined;
}

export function cellLand(vault: Vault, s: MapSettings, terrain?: string, biome?: string): CellLand {
  const def = s.land.get("default") ?? {};
  const es = [entryFor(vault, s.land, "terrain", terrain), entryFor(vault, s.land, "biome", biome)].filter((e): e is LandEntry => !!e);
  const pick = (k: keyof LandEntry, fallback: number) => {
    const vals = es.map((e) => e[k]).filter((v): v is number => v !== undefined);
    if (!vals.length) return def[k] ?? fallback;
    return k === "cost" ? Math.max(...vals) : Math.min(...vals);
  };
  return { settle: pick("settle", 1), arable: pick("arable", 0.85), pasture: pick("pasture", 0.9), woodland: pick("woodland", 1), cost: Math.max(0.05, pick("cost", 1)) };
}

export interface UseFill { use: RingUse; label: string; needHa: number; takenHa: number; shortHa: number; reachKm: number }

export interface HinterlandGrid {
  /** Top-left corner of the grid and the cell size, in space units. */
  x0: number; y0: number; cell: number; nx: number; ny: number;
  /** Per cell: 0 for none, else 1 + the index in RING_USES of the use with the largest share. */
  use: Uint8Array;
  /** Per cell: the share of the cell taken by all uses together. */
  fill: Float32Array;
  water: Uint8Array;
  uses: UseFill[];
  /** Hectares the land couldn't supply within the grid. */
  shortHa: number;
  radiusKm: number;
  /** Share of land cells (within the circle hinterland) whose terrain or biome comes from a zone. */
  coverage: number;
  /** Cells taken, with their straight distance from the centre (space units), for village suggestions. */
  cells: { x: number; y: number; ha: number; use: RingUse }[];
  /** The settlement's own cell is water (at sea, or in a lake). */
  atSea: boolean;
  ms: number;
}

/** A binary heap of cell indexes keyed by distance. */
class Heap {
  private k: number[] = []; private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop(): [number, number] {
    const k = this.k, v = this.v; const top: [number, number] = [k[0], v[0]];
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0; const n = k.length;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

/**
 * Terrain-aware rings (§5.3): classify a grid around `origin`, find each cell's travel cost from the
 * settlement (Dijkstra, rivers and roads cheaper, water impassable), then let each use in ring order
 * take the usable share of the nearest cells until its area is met. Grows the grid up to twice if
 * the land runs out.
 */
export function terrainRings(vault: Vault, space: string, t: Cursor, origin: Pt, r: PopulationResult, s: MapSettings, opts: { maxCells?: number } = {}): HinterlandGrid {
  const t0 = performance.now();
  const upk = unitsPerKm(vault.spaceDef(space).units);
  const outerKm = r.feasible ? r.rings.at(-1)!.outerKm : 1;
  let radiusKm = Math.max(outerKm * 2, s.walkKm * 1.5, 1);
  let g = fillGrid(vault, space, t, origin, r, s, radiusKm, upk, opts.maxCells ?? 160);
  for (let tries = 0; tries < 2 && g.shortHa > 0.01 * Math.max(1, r.total.value); tries++) {
    radiusKm *= 2;
    g = fillGrid(vault, space, t, origin, r, s, radiusKm, upk, opts.maxCells ?? 160);
  }
  g.ms = performance.now() - t0;
  return g;
}

function fillGrid(vault: Vault, space: string, t: Cursor, origin: Pt, r: PopulationResult, s: MapSettings, radiusKm: number, upk: number, maxCells: number): HinterlandGrid {
  const R = radiusKm * upk;
  const n = Math.max(8, Math.min(maxCells, Math.ceil((2 * radiusKm) / 0.05)));
  const cell = (2 * R) / n;
  const x0 = origin[0] - R, y0 = origin[1] - R;
  const N = n * n;
  const cellHa = (cell / upk) ** 2 * 100;
  const idx = zoneIndex(vault, space, t);

  // surface, terrain and biome per cell: larger zones first, so smaller (more specific) ones overwrite
  const water = new Uint8Array(N);
  const surfaceKnown = new Uint8Array(N);
  const terrain: (string | undefined)[] = new Array(N);
  const biome: (string | undefined)[] = new Array(N);
  const defSurface = vault.spaceDef(space).surface;
  const frame = { x0, y0, cell, n };
  if (idx.land) {
    water.fill(1);
    rasterPolys(idx.land, frame, (k) => { water[k] = 0; });
  } else if (defSurface === "water") water.fill(1);
  const raster = (_bbox: [number, number, number, number], shape: { kind: "area"; polys: MultiPoly }, write: (k: number) => void) => rasterPolys(shape.polys, frame, write);
  const zones = idx.zones.filter((z) => z.shape.kind === "area").sort((a, b) => b.area - a.area);
  for (const z of zones) {
    const shape = z.shape as { kind: "area"; polys: MultiPoly };
    if (z.kind === "water" || z.kind === "landmass" || z.kind === "island") {
      const w = z.kind === "water" ? 1 : 0;
      raster(z.bbox, shape, (k) => { water[k] = w; surfaceKnown[k] = 1; });
    }
    const tv = z.provides.filter((p) => p.attr === "terrain").map((p) => zoneValues(vault, z.n, "terrain", p.key, t)[0]).find((v) => v !== undefined);
    const bv = z.provides.filter((p) => p.attr === "biome").map((p) => zoneValues(vault, z.n, "biome", p.key, t)[0]).find((v) => v !== undefined);
    if (tv === undefined && bv === undefined) continue;
    raster(z.bbox, shape, (k) => { if (tv !== undefined) terrain[k] = String(tv); if (bv !== undefined) biome[k] = String(bv); });
  }
  const defT = vault.environment.defaults.terrain, defB = vault.environment.defaults.biome;

  // usability and cost per cell (one lookup per distinct terrain and biome pair)
  const memo = new Map<string, CellLand>();
  const lands: CellLand[] = new Array(N);
  for (let k = 0; k < N; k++) {
    const tv = terrain[k] ?? (defT !== undefined ? String(defT) : undefined), bv = biome[k] ?? (defB !== undefined ? String(defB) : undefined);
    const key = `${tv}\u0000${bv}`;
    let l = memo.get(key);
    if (!l) { l = cellLand(vault, s, tv, bv); memo.set(key, l); }
    lands[k] = l;
  }
  // rivers and roads: corridors where travel is cheaper
  const factor = new Float32Array(N).fill(1);
  for (const line of idx.lines) {
    const set = line.kind === "river" ? s.rivers : s.roads;
    const w = Math.max(set.widthKm * upk / 2, cell * 0.75);
    const wc = Math.ceil(w / cell);
    for (const l of line.shape.kind === "line" ? line.shape.lines : []) {
      for (let a = 1; a < l.length; a++) {
        const [ax, ay] = l[a - 1], [bx, by] = l[a];
        const len = Math.hypot(bx - ax, by - ay), steps = Math.max(1, Math.ceil(len / (cell * 0.5)));
        for (let q = 0; q <= steps; q++) {
          const x = ax + ((bx - ax) * q) / steps, y = ay + ((by - ay) * q) / steps;
          const ci = Math.floor((x - x0) / cell), cj = Math.floor((y - y0) / cell);
          if (ci < -wc || cj < -wc || ci > n + wc || cj > n + wc) continue;
          for (let dj = -wc; dj <= wc; dj++) for (let di = -wc; di <= wc; di++) {
            const i = ci + di, j = cj + dj;
            if (i < 0 || j < 0 || i >= n || j >= n) continue;
            if (Math.hypot(x0 + (i + 0.5) * cell - x, y0 + (j + 0.5) * cell - y) > w) continue;
            const k = j * n + i;
            if (set.cost < factor[k]) factor[k] = set.cost;
          }
        }
      }
    }
  }

  // travel cost from the settlement
  const dist = new Float64Array(N).fill(Infinity);
  const oi = Math.min(n - 1, Math.max(0, Math.floor((origin[0] - x0) / cell))), oj = Math.min(n - 1, Math.max(0, Math.floor((origin[1] - y0) / cell)));
  const o = oj * n + oi;
  const costAt = (k: number) => lands[k].cost * factor[k];
  dist[o] = 0;
  const heap = new Heap();
  heap.push(0, o);
  const D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  const order: number[] = [];
  while (heap.size) {
    const [d, k] = heap.pop();
    if (d > dist[k]) continue;
    order.push(k);
    const i = k % n, j = (k / n) | 0;
    for (const [di, dj, len] of D) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= n || b >= n) continue;
      const q = b * n + a;
      if (water[q]) continue;
      const nd = d + len * cell * (costAt(k) + costAt(q)) / 2;
      if (nd < dist[q]) { dist[q] = nd; heap.push(nd, q); }
    }
  }

  // each use takes the usable share of the nearest cells, in ring order
  const free = new Float32Array(N).fill(1);
  const share = RING_USES.map(() => new Float32Array(N));
  const uses: UseFill[] = [];
  let shortHa = 0;
  for (let u = 0; u < RING_USES.length; u++) {
    const use = RING_USES[u];
    const need = r.feasible ? r.uses[use].value : 0;
    let taken = 0, reach = 0;
    const key = USE_KEY[use];
    for (const k of order) {
      if (taken >= need) break;
      if (k !== o && water[k]) continue;
      const can = Math.min(free[k], lands[k][key] ?? 0);
      if (can <= 0) continue;
      const take = Math.min(can, (need - taken) / cellHa);
      free[k] -= take;
      share[u][k] += take;
      taken += take * cellHa;
      const i = k % n, j = (k / n) | 0;
      reach = Math.max(reach, Math.hypot(x0 + (i + 0.5) * cell - origin[0], y0 + (j + 0.5) * cell - origin[1]) / upk);
    }
    const sh = Math.max(0, need - taken);
    shortHa += sh;
    uses.push({ use, label: USE_LABELS[use], needHa: need, takenHa: taken, shortHa: sh, reachKm: reach });
  }
  const use = new Uint8Array(N), fill = new Float32Array(N);
  const cells: HinterlandGrid["cells"] = [];
  for (let k = 0; k < N; k++) {
    let best = -1, bv = 0, tot = 0;
    for (let u = 0; u < RING_USES.length; u++) { const v = share[u][k]; tot += v; if (v > bv) { bv = v; best = u; } }
    if (best >= 0) {
      use[k] = best + 1; fill[k] = tot;
      cells.push({ x: x0 + ((k % n) + 0.5) * cell, y: y0 + (((k / n) | 0) + 0.5) * cell, ha: tot * cellHa, use: RING_USES[best] });
    }
  }
  // coverage: land cells within the circle hinterland whose terrain or biome a zone gives
  const circleR = (r.feasible ? r.rings.at(-1)!.outerKm : 1) * upk;
  let land = 0, described = 0;
  for (let k = 0; k < N; k++) {
    const i = k % n, j = (k / n) | 0;
    if (Math.hypot(x0 + (i + 0.5) * cell - origin[0], y0 + (j + 0.5) * cell - origin[1]) > circleR) continue;
    if (water[k]) { if (surfaceKnown[k] || idx.land) { land++; described++; } continue; }
    land++;
    if (terrain[k] !== undefined || biome[k] !== undefined) described++;
  }
  return { x0, y0, cell, nx: n, ny: n, use, fill, water, uses, shortHa, radiusKm, coverage: land ? described / land : 0, cells, atSea: water[o] === 1, ms: 0 };
}

/** auto: terrain rings when enough of the land is described (open question 1 in POPULATION.md). */
export function ringModeFor(s: MapSettings, coverage: number): "circles" | "terrain" {
  if (s.rings !== "auto") return s.rings;
  return coverage >= s.coverage ? "terrain" : "circles";
}

// ---------- density ----------

/** People living per km² on each use's land (the density view, §5.1). */
export function densityByUse(r: PopulationResult): Record<RingUse, number> {
  const km2 = (u: RingUse) => r.uses[u].value / 100;
  const rural = r.mode === "with-farmers" && r.feasible ? r.rural.value : 0;
  const farm = km2("arable") + km2("pasture");
  return {
    core: km2("core") > 0 ? r.population / km2("core") : 0,
    gardens: 0,
    arable: farm > 0 ? rural / farm : 0,
    pasture: farm > 0 ? rural / farm : 0,
    woodland: 0,
  };
}

// ---------- satellite villages (§5.5) ----------

export interface VillageSuggestion { x: number; y: number; population: number; farmHa: number }
export interface VillagePlan {
  villages: VillageSuggestion[];
  /** Existing settlements inside the farm rings, and the farmland nearest each. */
  existing: { note: VaultPath; farmHa: number; population: number }[];
  /** Farmers living within walking distance of the settlement itself. */
  nearTown: { population: number; farmHa: number };
}

/**
 * Where satellite villages could go: on farmland beyond the walking limit, spread out by
 * farthest-point picking at the given spacing, with existing settlements counted as already there.
 * The rural population is shared out by the farmland nearest each place.
 */
export function suggestVillages(farm: { x: number; y: number; ha: number }[], origin: Pt, rural: number, opts: { walk: number; spacing: number; existing?: { note: VaultPath; at: Pt }[] }): VillagePlan {
  const seeds: { at: Pt; kind: "town" | "existing" | "new"; note?: VaultPath }[] = [{ at: origin, kind: "town" }];
  for (const e of opts.existing ?? []) seeds.push({ at: e.at, kind: "existing", note: e.note });
  const far = farm.filter((c) => Math.hypot(c.x - origin[0], c.y - origin[1]) > opts.walk);
  const minD = far.map((c) => Math.min(...seeds.map((s) => Math.hypot(c.x - s.at[0], c.y - s.at[1]))));
  for (let guard = 0; guard < 200 && far.length; guard++) {
    let bi = -1, bd = 0;
    for (let i = 0; i < far.length; i++) if (minD[i] > bd) { bd = minD[i]; bi = i; }
    if (bi < 0 || bd < opts.spacing) break;
    const at: Pt = [far[bi].x, far[bi].y];
    seeds.push({ at, kind: "new" });
    for (let i = 0; i < far.length; i++) minD[i] = Math.min(minD[i], Math.hypot(far[i].x - at[0], far[i].y - at[1]));
  }
  const ha = seeds.map(() => 0);
  for (const c of farm) {
    let bi = 0, bd = Infinity;
    seeds.forEach((s, i) => { const d = Math.hypot(c.x - s.at[0], c.y - s.at[1]); if (d < bd) { bd = d; bi = i; } });
    ha[bi] += c.ha;
  }
  const total = ha.reduce((a, b) => a + b, 0) || 1;
  const people = (h: number) => Math.round((rural * h) / total / 10) * 10;
  const plan: VillagePlan = { villages: [], existing: [], nearTown: { population: people(ha[0]), farmHa: ha[0] } };
  seeds.forEach((s, i) => {
    if (s.kind === "new") plan.villages.push({ x: s.at[0], y: s.at[1], population: people(ha[i]), farmHa: ha[i] });
    else if (s.kind === "existing") plan.existing.push({ note: s.note!, farmHa: ha[i], population: people(ha[i]) });
  });
  plan.villages = plan.villages.filter((v) => v.population > 0);
  plan.existing = plan.existing.filter((e) => e.farmHa > 0);
  return plan;
}

/** Farmland cells for circle mode: a lattice over the arable and pasture rings. */
export function circleFarmCells(r: PopulationResult, origin: Pt, upk: number, step: number): { x: number; y: number; ha: number }[] {
  if (!r.feasible) return [];
  const rings = circleRings(r, upk);
  const inner = rings.find((x) => x.use === "gardens")!.outer, outer = rings.find((x) => x.use === "pasture")!.outer;
  const out: { x: number; y: number; ha: number }[] = [];
  const ha = (step / upk) ** 2 * 100;
  for (let y = -outer; y <= outer; y += step) for (let x = -outer; x <= outer; x += step) {
    const d = Math.hypot(x, y);
    if (d > inner && d <= outer) out.push({ x: origin[0] + x, y: origin[1] + y, ha });
  }
  return out;
}

// ---------- neighbours (§5.4) ----------

export interface Contention { note: VaultPath; title: string; distanceKm: number; radiusKm: number; overlapHa: number; polys: MultiPoly }

/** The area of two overlapping circles' lens. */
export function lensArea(r1: number, r2: number, d: number): number {
  if (d >= r1 + r2) return 0;
  if (d <= Math.abs(r1 - r2)) return Math.PI * Math.min(r1, r2) ** 2;
  const a = r1 * r1 * Math.acos((d * d + r1 * r1 - r2 * r2) / (2 * d * r1));
  const b = r2 * r2 * Math.acos((d * d + r2 * r2 - r1 * r1) / (2 * d * r2));
  const c = 0.5 * Math.sqrt((-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
  return a + b - c;
}

/** Settlements placed in the space whose circle hinterlands overlap this one's. */
export function contentions(vault: Vault, space: string, t: Cursor, origin: Pt, r: PopulationResult, self?: VaultPath): Contention[] {
  if (!r.feasible) return [];
  const upk = unitsPerKm(vault.spaceDef(space).units);
  const R = r.rings.at(-1)!.outerKm;
  const out: Contention[] = [];
  for (const { n, place } of vault.placedAt(space, t)) {
    if (n.path === self || populationKind(vault, n) !== "settlement") continue;
    const d = Math.hypot(place.x - origin[0], place.y - origin[1]) / upk;
    if (d > R + 200) continue;
    const other = populationFor(vault, n, t);
    if (!other.feasible || !(other.population > 0)) continue;
    const R2 = other.rings.at(-1)!.outerKm;
    const lens = lensArea(R, R2, d);
    if (lens <= 0) continue;
    const polys = intersection(circlePoly(origin, R * upk), circlePoly([place.x, place.y], R2 * upk));
    out.push({ note: n.path, title: n.title, distanceKm: d, radiusKm: R2, overlapHa: lens * 100, polys });
  }
  return out.sort((a, b) => b.overlapHa - a.overlapHa);
}

/** Existing settlements within a radius (space units) of a point, for village suggestions. */
export function settlementsNear(vault: Vault, space: string, t: Cursor, origin: Pt, radius: number, self?: VaultPath): { note: VaultPath; at: Pt; n: NoteRecord }[] {
  return vault.placedAt(space, t)
    .filter(({ n, place }) => n.path !== self && populationKind(vault, n) === "settlement" && Math.hypot(place.x - origin[0], place.y - origin[1]) <= radius)
    .map(({ n, place }) => ({ note: n.path, at: [place.x, place.y] as Pt, n }));
}

