/** Travel through terrain (GEOGRAPHY.md §9.9): how long a path takes, through what, and the quickest way between two points. */
import { dist, lineLength, simplify, type Line, type Pt } from "../geometry.ts";
import type { TravelMode } from "../environment.ts";
import { nearestOnLine, resolveLocality, zoneIndex, type Locality } from "../locality.ts";
import { unitsPerKm } from "../population/rings.ts";
import { journeyPath } from "../planes/journeys.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";

export interface Leg { what: string; km: number; days: number }
export interface Trip {
  mode: string; km: number; days: number;
  /** By what it went over, longest first: "road", a terrain or biome, "water", or "open ground". */
  legs: Leg[];
  /** Stretches there is no way through (left out of the days): the reason and the length. */
  blocked: { what: string; km: number }[];
}

export const travelMode = (vault: Vault, name: string): TravelMode | undefined => vault.environment.travel.modes.find((m) => m.name === name);

/** What a point costs in this mode: how many times longer than open ground, or null for no way through. */
export function costHere(vault: Vault, l: Locality, mode: TravelMode, roadWidth: number): { what: string; cost: number | null } {
  const tr = vault.environment.travel;
  if (mode.on === "air") return { what: "the air", cost: 1 };
  const wet = l.surface?.value === "water";
  if (mode.on === "water") return wet || (l.river && l.river.distance <= roadWidth) ? { what: "water", cost: 1 } : { what: "land", cost: null };
  if (l.road && l.road.distance <= roadWidth) return { what: "road", cost: tr.road };
  if (wet) return { what: "water", cost: null };
  let best: { what: string; cost: number | null } | undefined, seen: string | undefined;
  for (const [attr, v] of l.attrs) {
    const def = vault.environment.attributes.get(attr);
    // a secret would show in the breakdown
    if (!def || def.type !== "enum" || v.secret) continue;
    for (const x of Array.isArray(v.value) ? v.value : [String(v.value)]) {
      if (attr === "terrain") seen ??= x;
      for (let c: string | undefined = x, i = 0; c !== undefined && i < 50; c = def.parents.get(c), i++) {
        const row = tr.costs.get(c), cost = row && (mode.name in row ? row[mode.name] : row["*"]);
        if (cost === undefined) continue;
        if (!best || cost === null || (best.cost !== null && cost > best.cost)) best = { what: x, cost };
        break;
      }
    }
  }
  return best ?? { what: seen ?? "open ground", cost: 1 };
}

const roadIn = (vault: Vault, space: string) => vault.environment.travel.roadWidth * unitsPerKm(vault.spaceDef(space).units);

/** How long a path takes, sampled along its length. */
export function tripAlong(vault: Vault, space: string, t: Cursor, path: Line, mode: TravelMode, o: { samples?: number; memo?: Map<string, Locality> } = {}): Trip {
  const upk = unitsPerKm(vault.spaceDef(space).units), len = lineLength(path), road = roadIn(vault, space), step = Math.max(len / (o.samples ?? 500), 1e-9);
  const legs = new Map<string, Leg>(), blocked = new Map<string, number>();
  let days = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], d = dist(a, b), n = Math.max(1, Math.ceil(d / step));
    if (!d) continue;
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n, p: Pt = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], key = `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
      let l = o.memo?.get(key);
      if (!l) { l = resolveLocality(vault, space, p, t); o.memo?.set(key, l); }
      const { what, cost } = costHere(vault, l, mode, road), km = d / n / upk;
      if (cost === null) { blocked.set(what, (blocked.get(what) ?? 0) + km); continue; }
      const time = (km / mode.speed) * cost, e = legs.get(what);
      days += time;
      if (e) { e.km += km; e.days += time; } else legs.set(what, { what, km, days: time });
    }
  }
  return { mode: mode.name, km: len / upk, days, legs: [...legs.values()].sort((x, y) => y.days - x.days), blocked: [...blocked].map(([what, km]) => ({ what, km })).sort((x, y) => y.km - x.km) };
}

/** "4 days", "half a day", "3 hours". */
export function formatDays(d: number): string {
  if (d < 1 / 24) return "under an hour";
  if (d < 0.75) { const h = Math.max(1, Math.round(d * 24)); return `${h} hour${h === 1 ? "" : "s"}`; }
  const r = d < 10 ? Math.round(d * 2) / 2 : Math.round(d);
  return `${r.toLocaleString("en-US")} day${r === 1 ? "" : "s"}`;
}
const plain = (s: string) => s.replace(/-/g, " ");
/** "4 days: 1 on road, 2 in hills, 1 in swamp". */
export function tripText(t: Trip): string {
  const day = (d: number) => (t.days < 0.75 ? formatDays(d) : (Math.round(d * 10) / 10).toLocaleString("en-US"));
  const legs = t.legs.filter((l) => l.days >= t.days * 0.03).slice(0, 5).map((l) => `${day(l.days)} ${l.what === "road" ? "on road" : l.what === "water" ? "by water" : l.what === "the air" ? "in the air" : l.what === "open ground" ? "over open ground" : `in ${plain(l.what)}`}`);
  const shut = t.blocked.map((b) => `no way through ${Math.max(1, Math.round(b.km)).toLocaleString("en-US")} km of ${plain(b.what)}`).join(", ");
  if (!t.legs.length) return shut || formatDays(t.days);
  return `${formatDays(t.days)}${t.legs.length > 1 ? `: ${legs.join(", ")}` : ` ${legs[0].replace(/^[\d.,]+ (hours? |an hour )?/, "").replace(/^under an hour /, "")}`}${shut ? `; ${shut}` : ""}`;
}

/** The quickest path between two points in this mode (A* over a grid of the land between and around them), or why there is none. */
export function suggestRoute(vault: Vault, space: string, t: Cursor, from: Pt, to: Pt, mode: TravelMode, o: { cells?: number } = {}): { line: Line; trip: Trip } | { error: string } {
  const D = dist(from, to);
  if (!(D > 0)) return { error: "Pick two different points" };
  const bounds = vault.spaceBounds(space), pad = D * 0.6, road = roadIn(vault, space);
  const x0 = Math.max(Math.min(from[0], to[0]) - pad, bounds ? Math.min(bounds[0][0], from[0], to[0]) : -Infinity), x1 = Math.min(Math.max(from[0], to[0]) + pad, bounds ? Math.max(bounds[1][0], from[0], to[0]) : Infinity);
  const y0 = Math.max(Math.min(from[1], to[1]) - pad, bounds ? Math.min(bounds[0][1], from[1], to[1]) : -Infinity), y1 = Math.min(Math.max(from[1], to[1]) + pad, bounds ? Math.max(bounds[1][1], from[1], to[1]) : Infinity);
  const cell = Math.max(Math.sqrt(((x1 - x0) * (y1 - y0)) / (o.cells ?? 9000)), D / 400), w = Math.max(2, Math.ceil((x1 - x0) / cell)), h = Math.max(2, Math.ceil((y1 - y0) / cell));
  const at = (i: number): Pt => [x0 + ((i % w) + 0.5) * cell, y0 + (Math.floor(i / w) + 0.5) * cell];
  const index = (p: Pt) => Math.min(h - 1, Math.max(0, Math.floor((p[1] - y0) / cell))) * w + Math.min(w - 1, Math.max(0, Math.floor((p[0] - x0) / cell)));
  const cost = new Map<number, number | null>(), byRoad = new Set<number>(), start = index(from), goal = index(to);
  // a road is thinner than a cell: any cell it runs through counts as road
  const costOf = (i: number) => {
    let c = cost.get(i);
    if (c === undefined) { const h = costHere(vault, resolveLocality(vault, space, at(i), t), mode, Math.max(road, cell * 0.6)); c = h.cost; cost.set(i, c); if (h.what === "road") byRoad.add(i); }
    // the ends and the cells round them count as open: a harbour town stands on land, but ships start there
    return c ?? ([start, goal].some((e) => Math.abs((e % w) - (i % w)) <= 1 && Math.abs(Math.floor(e / w) - Math.floor(i / w)) <= 1) ? 1 : null);
  };
  const least = Math.min(1, vault.environment.travel.road, ...[...vault.environment.travel.costs.values()].flatMap((r) => Object.values(r)).filter((x): x is number => x !== null));
  const G = new Float64Array(w * h).fill(Infinity), came = new Int32Array(w * h).fill(-1), shut = new Uint8Array(w * h), end = at(goal);
  const heap: [number, number][] = [];
  const push = (f: number, i: number) => { heap.push([f, i]); for (let k = heap.length - 1; k > 0;) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; for (let k = 0; ;) { let m = k; for (const c of [2 * k + 1, 2 * k + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top[1]; };
  G[start] = 0; push(0, start);
  while (heap.length) {
    const i = pop();
    if (shut[i]) continue;
    shut[i] = 1;
    if (i === goal) break;
    const cx = i % w, cy = Math.floor(i / w), a = costOf(i)!;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx, y = cy + dy, j = y * w + x;
      if ((!dx && !dy) || x < 0 || y < 0 || x >= w || y >= h || shut[j]) continue;
      const b = costOf(j);
      if (b === null) continue;
      if (dx && dy && (costOf(cy * w + x) === null || costOf(y * w + cx) === null)) continue;   // not across the corner of what can't be crossed
      const g = G[i] + (Math.hypot(dx, dy) * cell * (a + b)) / 2;
      if (g < G[j]) { G[j] = g; came[j] = i; const p = at(j); push(g + dist(p, end) * least, j); }
    }
  }
  if (!Number.isFinite(G[goal])) return { error: `There is no way there by ${mode.name}${mode.on === "water" ? " over water" : mode.on === "land" ? " over land" : ""} on this part of the map` };
  // where it goes along a road, it goes on the road
  const roads = zoneIndex(vault, space, t).lines.filter((l) => l.kind === "road" && l.shape.kind === "line").flatMap((l) => (l.shape as { lines: Line[] }).lines);
  const onRoad = (p: Pt) => roads.map((l) => nearestOnLine(p, l)).reduce((a, b) => (dist(p, b) < dist(p, a) ? b : a));
  const line: Line = [];
  for (let i = goal; i >= 0; i = came[i]) line.unshift(byRoad.has(i) ? onRoad(at(i)) : at(i));
  line[0] = from; if (line.length > 1) line[line.length - 1] = to; else line.push(to);
  const short = simplify(line, byRoad.size ? Math.min(road || cell * 0.6, cell * 0.6) : cell * 0.6), trip = tripAlong(vault, space, t, short, mode);
  // straightening must not cut a corner through what the path went around
  const full = tripAlong(vault, space, t, line, mode), blockedKm = (x: Trip) => x.blocked.reduce((s, b) => s + b.km, 0);
  return blockedKm(trip) > blockedKm(full) + 1e-9 || trip.days > full.days * 1.05 ? { line, trip: full } : { line: short, trip };
}

/** The quickest a journey could be on each stretch, against the days its dates leave. `by` on the journey names its mode of travel. */
export function hurriedLegs(vault: Vault, n: NoteRecord): { from: string; to: string; days: number; needs: number; mode?: string }[] {
  if (!vault.schemas.isA(n.type, "journey")) return [];
  const nt = vault.time.noteTime(n), t = nt.dated && Number.isFinite(nt.from) ? nt.from : null, said = typeof n.data.by === "string" ? travelMode(vault, n.data.by.trim()) : undefined;
  // with no mode named, each stretch counts at the pace of whatever is quickest there
  const modes = said ? [said] : vault.environment.travel.modes.filter((m) => m.on !== "air"), fastest = Math.max(0, ...modes.map((m) => m.speed));
  if (!modes.length) return [];
  const out: { from: string; to: string; days: number; needs: number; mode?: string }[] = [], title = (p?: string) => (p ? vault.get(p)?.title ?? p : "");
  for (const piece of journeyPath(vault, n, t).pieces) for (let i = 1; i < piece.pts.length; i++) {
    const a = piece.pts[i - 1], b = piece.pts[i];
    if (a.day === undefined || b.day === undefined || !a.stop || !b.stop || b.day < a.day) continue;
    // dates name whole days: the first and the last both count
    const days = b.day - a.day + 1, km = Math.hypot(b.x - a.x, b.y - a.y) / unitsPerKm(vault.spaceDef(piece.space).units);
    if (km < 1) continue;
    // along a straight line, with ground there is no way through at the plain pace: a detour is longer still
    let needs = 0;
    for (let k = 0; k < 80; k++) {
      const f = (k + 0.5) / 80, l = resolveLocality(vault, piece.space, [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f], t);
      const paces = modes.flatMap((m) => { const c = costHere(vault, l, m, roadIn(vault, piece.space)).cost; return c === null ? [] : [c / m.speed]; });
      needs += (km / 80) * (paces.length ? Math.min(...paces) : 1 / fastest);
    }
    if (needs > days * 1.1) out.push({ from: title(a.stop), to: title(b.stop), days, needs, ...(said && { mode: said.name }) });
  }
  return out;
}
