/**
 * Automatic layout for relation boards (RELATIONS.md §6). Pure functions, no DOM: they run in a web
 * worker in the app and directly in tests.
 *
 * - **network**: stress majorization from several seeds, then node swaps that remove crossings.
 * - **layered**: a Sugiyama layout (layers from hierarchy and descent kinds, barycenter ordering).
 * - **circle**: nodes on a circle, in the order with the fewest crossing chords.
 * - **rings**: cards in rings by a value, in a given order round each (PLANES.md §5.2).
 * - **auto**: tries the ones that fit and keeps the best score.
 * - **family**: generations, unions and genealogy lines ([family.ts](family.ts)).
 *
 * Every result is scored on the same measures (§6.2): node overlaps, edges running under cards,
 * edge crossings, and edge length spread.
 */

import { layoutFamily, type FamilyInfo } from "./family.ts";

export interface LayoutNode {
  id: string;
  w: number;
  h: number;
  /** A cluster it belongs to (a house): family layouts keep a group's families together. */
  group?: string;
  /** Its start (birth) day, for the family layout's time axis. */
  t?: number;
  /** Rings: which one it is in (0: the middle), its place round it, and the card it sits beside instead. */
  ring?: number;
  seq?: number;
  beside?: string;
}
export interface LayoutEdge {
  id: string;
  from: string;
  to: string;
  /** How the edge's kind shapes a layered layout. */
  role?: "descent" | "hierarchy" | "union" | "cluster" | "band" | "none";
  directed?: boolean;
  /** -3..3: allies pulled together, enemies pushed apart (network, with `valencePull`). */
  valence?: number;
  /** Birth order of a child (descent edges). */
  order?: number;
  /** marriage, betrothal or affair (union edges). */
  unionKind?: string;
  /** Derived from other relations (siblings): implied by the layout, not laid out. */
  derived?: boolean;
}
export interface LayoutGraph { nodes: LayoutNode[]; edges: LayoutEdge[] }

/** A point (x, y), as opposed to geometry.ts's [x, y] pairs. */
export type XY = { x: number; y: number };
/** Node centres. */
export type Positions = Record<string, XY>;

export const LAYOUTS = ["auto", "family", "network", "layered", "circle", "radial", "rings"] as const;
export type LayoutName = (typeof LAYOUTS)[number];

export interface LayoutOptions {
  layout: LayoutName;
  /** Fixed node centres (dragged by the user). */
  pins?: Positions;
  /** The last layout: start from it and change as little as possible. */
  previous?: Positions;
  seed?: number;
  /** Network: pull allies together and push enemies apart. */
  valencePull?: boolean;
  /** Space between cards. */
  gap?: number;
  /** Family: rows by generation, or by birth year. */
  axis?: "generations" | "time";
  /** Family, time axis: days in the calendar's year. */
  yearDays?: number;
  /** Family: linked copies of people drawn far from their own parents. */
  copies?: boolean;
  /** Radial: the note in the middle. Auto uses radial when there is one. */
  center?: string;
}

export interface LayoutScore {
  crossings: number;
  nodeOverlaps: number;
  edgeOverlaps: number;
  /** Coefficient of variation of edge lengths (0: all equal). */
  lengthSpread: number;
  total: number;
}

export interface LayoutResult {
  layout: Exclude<LayoutName, "auto">;
  positions: Positions;
  score: LayoutScore;
  ms: number;
  /** Edges drawn as polylines (the family layout's genealogy lines), by edge id. */
  routes?: Record<string, XY[]>;
  /** Family: unions, linked copies, the time axis. */
  family?: FamilyInfo;
  /** Rings: the size of each, around (0, 0). */
  rings?: { ring: number; rx: number; ry: number }[];
}

/** A family graph: mostly parents, children and partners. Auto lays it out as a family tree. */
export function isFamilyGraph(g: { edges: Pick<LayoutEdge, "role" | "derived">[] }): boolean {
  const es = g.edges.filter((e) => !e.derived);
  const descent = es.filter((e) => e.role === "descent").length;
  const union = es.filter((e) => e.role === "union").length;
  return descent > 0 && descent + union >= es.length * 0.35;
}

// ---------------------------------------------------------------- geometry and scoring

const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** Do segments ab and cd properly cross (not just touch at an end)? */
export function segmentsCross(a: XY, b: XY, c: XY, d: XY): boolean {
  const d1 = cross(c.x, c.y, d.x, d.y, a.x, a.y), d2 = cross(c.x, c.y, d.x, d.y, b.x, b.y);
  const d3 = cross(a.x, a.y, b.x, b.y, c.x, c.y), d4 = cross(a.x, a.y, b.x, b.y, d.x, d.y);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Does segment ab pass through the box centred on c (w×h)? */
export function segmentHitsBox(a: XY, b: XY, c: XY, w: number, h: number): boolean {
  const x0 = c.x - w / 2, x1 = c.x + w / 2, y0 = c.y - h / 2, y1 = c.y + h / 2;
  // Liang–Barsky clipping
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy], q = [a.x - x0, x1 - a.x, a.y - y0, y1 - a.y];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t1 - t0 > 1e-9;
}

/** The distinct node pairs the edges join (several relations between two nodes draw as one bundle). */
function pairs(g: LayoutGraph, ids: Set<string>): [string, string][] {
  const seen = new Set<string>(), out: [string, string][] = [];
  for (const e of g.edges) {
    if (e.from === e.to || !ids.has(e.from) || !ids.has(e.to)) continue;
    const k = e.from < e.to ? `${e.from}\n${e.to}` : `${e.to}\n${e.from}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push([e.from, e.to]);
  }
  return out;
}

export function scoreLayout(g: LayoutGraph, pos: Positions, routes?: Record<string, XY[]>): LayoutScore {
  if (routes) return scoreRouted(g, pos, routes);
  const ids = new Set(g.nodes.map((n) => n.id));
  const P = pairs(g, ids);
  let crossings = 0, nodeOverlaps = 0, edgeOverlaps = 0;
  for (let i = 0; i < P.length; i++) {
    const [a, b] = P[i];
    for (let j = i + 1; j < P.length; j++) {
      const [c, d] = P[j];
      if (a === c || a === d || b === c || b === d) continue;
      if (segmentsCross(pos[a], pos[b], pos[c], pos[d])) crossings++;
    }
  }
  const nodes = g.nodes;
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j], pa = pos[a.id], pb = pos[b.id];
    if (Math.abs(pa.x - pb.x) < (a.w + b.w) / 2 && Math.abs(pa.y - pb.y) < (a.h + b.h) / 2) nodeOverlaps++;
  }
  for (const [a, b] of P) {
    for (const n of nodes) {
      if (n.id === a || n.id === b) continue;
      if (segmentHitsBox(pos[a], pos[b], pos[n.id], n.w * 0.9, n.h * 0.9)) edgeOverlaps++;
    }
  }
  const lens = P.map(([a, b]) => Math.hypot(pos[a].x - pos[b].x, pos[a].y - pos[b].y));
  const mean = lens.reduce((s, x) => s + x, 0) / (lens.length || 1);
  const sd = Math.sqrt(lens.reduce((s, x) => s + (x - mean) ** 2, 0) / (lens.length || 1));
  const lengthSpread = mean ? sd / mean : 0;
  return { crossings, nodeOverlaps, edgeOverlaps, lengthSpread, total: crossings * 10 + edgeOverlaps * 8 + nodeOverlaps * 50 + lengthSpread * 2 };
}

/** The score when some edges are polylines: each distinct line once, segment by segment. */
function scoreRouted(g: LayoutGraph, pos: Positions, routes: Record<string, XY[]>): LayoutScore {
  const ids = new Set(g.nodes.map((n) => n.id));
  const paths: { segs: [XY, XY][]; ends: Set<string>; len: number }[] = [];
  const seen = new Set<string>();
  for (const e of g.edges) {
    if (e.derived || e.from === e.to || !ids.has(e.from) || !ids.has(e.to)) continue;
    const r = routes[e.id];
    const pts = r ?? [pos[e.from], pos[e.to]];
    const key = r ? JSON.stringify(r) : e.from < e.to ? `${e.from}\n${e.to}` : `${e.to}\n${e.from}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const segs: [XY, XY][] = [];
    let len = 0;
    for (let i = 0; i + 1 < pts.length; i++) { segs.push([pts[i], pts[i + 1]]); len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y); }
    paths.push({ segs, ends: new Set([e.from, e.to]), len });
  }
  let crossings = 0, nodeOverlaps = 0, edgeOverlaps = 0;
  for (let i = 0; i < paths.length; i++) for (let j = i + 1; j < paths.length; j++) {
    const a = paths[i], b = paths[j];
    if ([...a.ends].some((x) => b.ends.has(x))) continue;
    for (const [p, q] of a.segs) for (const [r, s] of b.segs) if (segmentsCross(p, q, r, s)) crossings++;
  }
  const nodes = g.nodes.filter((n) => pos[n.id]);
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j], pa = pos[a.id], pb = pos[b.id];
    if (Math.abs(pa.x - pb.x) < (a.w + b.w) / 2 && Math.abs(pa.y - pb.y) < (a.h + b.h) / 2) nodeOverlaps++;
  }
  for (const p of paths) for (const n of nodes) {
    if (p.ends.has(n.id)) continue;
    if (p.segs.some(([a, b]) => segmentHitsBox(a, b, pos[n.id], n.w * 0.9, n.h * 0.9))) edgeOverlaps++;
  }
  const lens = paths.map((p) => p.len);
  const mean = lens.reduce((s, x) => s + x, 0) / (lens.length || 1);
  const sd = Math.sqrt(lens.reduce((s, x) => s + (x - mean) ** 2, 0) / (lens.length || 1));
  const lengthSpread = mean ? sd / mean : 0;
  return { crossings, nodeOverlaps, edgeOverlaps, lengthSpread, total: crossings * 10 + edgeOverlaps * 8 + nodeOverlaps * 50 + lengthSpread * 2 };
}

// ---------------------------------------------------------------- helpers

/** A small seeded PRNG (mulberry32), so the same graph gives the same layout. */
function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const neighbours = (g: LayoutGraph) => {
  const m = new Map<string, Set<string>>(g.nodes.map((n) => [n.id, new Set()]));
  for (const e of g.edges) { if (e.from === e.to || !m.has(e.from) || !m.has(e.to)) continue; m.get(e.from)!.add(e.to); m.get(e.to)!.add(e.from); }
  return m;
};

/** Push overlapping cards apart; pinned ones don't move. */
export function removeOverlaps(g: LayoutGraph, pos: Positions, pins: Positions = {}, gap = 24, rounds = 80): void {
  const nodes = g.nodes;
  for (let r = 0; r < rounds; r++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j], pa = pos[a.id], pb = pos[b.id];
      const ox = (a.w + b.w) / 2 + gap - Math.abs(pa.x - pb.x), oy = (a.h + b.h) / 2 + gap - Math.abs(pa.y - pb.y);
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      const fa = pins[a.id] ? 0 : pins[b.id] ? 1 : 0.5, fb = pins[b.id] ? 0 : pins[a.id] ? 1 : 0.5;
      if (fa === 0 && fb === 0) continue;
      if (ox < oy) { const s = pa.x < pb.x || (pa.x === pb.x && a.id < b.id) ? -1 : 1; pa.x += s * ox * fa; pb.x -= s * ox * fb; }
      else { const s = pa.y < pb.y || (pa.y === pb.y && a.id < b.id) ? -1 : 1; pa.y += s * oy * fa; pb.y -= s * oy * fb; }
    }
    if (!moved) break;
  }
}

const clone = (p: Positions): Positions => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { x: v.x, y: v.y }]));

/** Centre the drawing on the origin (when nothing is pinned). */
function centre(pos: Positions, pins: Positions) {
  if (Object.keys(pins).length) return;
  const v = Object.values(pos);
  if (!v.length) return;
  const cx = v.reduce((s, p) => s + p.x, 0) / v.length, cy = v.reduce((s, p) => s + p.y, 0) / v.length;
  for (const p of v) { p.x -= cx; p.y -= cy; }
}

// ---------------------------------------------------------------- network: stress majorization

function idealLength(g: LayoutGraph, gap: number) {
  const s = g.nodes.reduce((m, n) => m + Math.hypot(n.w, n.h), 0) / (g.nodes.length || 1);
  return Math.max(80, s * 0.75 + gap * 2);
}

/** All-pairs graph distances (BFS), in edges; Infinity between components. */
function hops(g: LayoutGraph): number[][] {
  const idx = new Map(g.nodes.map((n, i) => [n.id, i]));
  const adj: number[][] = g.nodes.map(() => []);
  for (const e of g.edges) {
    const a = idx.get(e.from), b = idx.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    adj[a].push(b); adj[b].push(a);
  }
  return g.nodes.map((_, s) => {
    const d = new Array(g.nodes.length).fill(Infinity);
    d[s] = 0;
    const q = [s];
    for (let h = 0; h < q.length; h++) for (const v of adj[q[h]]) if (d[v] === Infinity) { d[v] = d[q[h]] + 1; q.push(v); }
    return d;
  });
}

function stress(g: LayoutGraph, init: Positions, pins: Positions, L: number, valencePull: boolean, iterations: number): Positions {
  const n = g.nodes.length;
  const ids = g.nodes.map((x) => x.id);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const H = hops(g);
  let maxH = 0;
  for (const row of H) for (const v of row) if (v !== Infinity && v > maxH) maxH = v;
  // other components: just outside this one (its nodes are within about maxH/2 of its middle)
  const D: number[][] = H.map((row) => row.map((v) => (v === Infinity ? (maxH * 0.6 + 1.5) * L : v * L)));
  if (valencePull) {
    for (const e of g.edges) {
      const a = idx.get(e.from), b = idx.get(e.to);
      if (a === undefined || b === undefined || a === b || !e.valence) continue;
      const f = e.valence > 0 ? 1 - 0.1 * e.valence : 1 + 0.2 * -e.valence;
      D[a][b] = D[b][a] = Math.min(D[a][b], L) * f;
    }
  }
  const W = D.map((row) => row.map((d) => (d > 0 ? 1 / (d * d) : 0)));
  const x = ids.map((id) => init[id].x), y = ids.map((id) => init[id].y);
  const fixed = ids.map((id) => !!pins[id]);
  for (let it = 0; it < iterations; it++) {
    let delta = 0;
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue;
      let sx = 0, sy = 0, sw = 0;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const dx = x[i] - x[j], dy = y[i] - y[j];
        const dist = Math.hypot(dx, dy) || 1e-3;
        const w = W[i][j];
        sx += w * (x[j] + (D[i][j] * dx) / dist);
        sy += w * (y[j] + (D[i][j] * dy) / dist);
        sw += w;
      }
      if (!sw) continue;
      const nx = sx / sw, ny = sy / sw;
      delta = Math.max(delta, Math.abs(nx - x[i]) + Math.abs(ny - y[i]));
      x[i] = nx; y[i] = ny;
    }
    if (delta < 0.05) break;
  }
  return Object.fromEntries(ids.map((id, i) => [id, { x: x[i], y: y[i] }]));
}

/** Try swapping two nodes' places while that removes crossings or edges under cards (small graphs). */
function swapImprove(g: LayoutGraph, pos: Positions, pins: Positions, budget: number) {
  const ids = g.nodes.map((n) => n.id).filter((id) => !pins[id]);
  let best = scoreLayout(g, pos).total;
  let tries = 0;
  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      if (++tries > budget) return;
      const a = pos[ids[i]], b = pos[ids[j]];
      [a.x, b.x] = [b.x, a.x]; [a.y, b.y] = [b.y, a.y];
      const s = scoreLayout(g, pos).total;
      if (s < best - 1e-6) { best = s; improved = true; }
      else { [a.x, b.x] = [b.x, a.x]; [a.y, b.y] = [b.y, a.y]; }
    }
    if (!improved) break;
  }
}

function seedPositions(g: LayoutGraph, rand: () => number, L: number, pins: Positions, previous?: Positions): Positions {
  const out: Positions = {};
  const nb = neighbours(g);
  const r0 = L * Math.sqrt(g.nodes.length) * 0.6;
  for (const n of g.nodes) {
    const p = pins[n.id] ?? previous?.[n.id];
    if (p) out[n.id] = { x: p.x, y: p.y };
  }
  for (const n of g.nodes) {
    if (out[n.id]) continue;
    const near = [...(nb.get(n.id) ?? [])].map((m) => out[m]).filter(Boolean);
    if (near.length) {
      const cx = near.reduce((s, p) => s + p.x, 0) / near.length, cy = near.reduce((s, p) => s + p.y, 0) / near.length;
      const a = rand() * Math.PI * 2;
      out[n.id] = { x: cx + Math.cos(a) * L * 0.6, y: cy + Math.sin(a) * L * 0.6 };
    } else {
      const a = rand() * Math.PI * 2, r = r0 * Math.sqrt(rand());
      out[n.id] = { x: Math.cos(a) * r, y: Math.sin(a) * r };
    }
  }
  return out;
}

export function layoutNetwork(g: LayoutGraph, o: Omit<LayoutOptions, "layout"> = {}): Positions {
  const pins = o.pins ?? {};
  const gap = o.gap ?? 40;
  if (!g.nodes.length) return {};
  const L = idealLength(g, gap);
  const n = g.nodes.length;
  const iterations = n > 400 ? 40 : n > 150 ? 80 : 200;
  const stable = o.previous && g.nodes.filter((x) => o.previous![x.id]).length >= n / 2;
  const seeds = stable ? 1 : n <= 30 ? 16 : n <= 80 ? 6 : 1;
  let best: Positions | null = null, bestScore = Infinity;
  for (let s = 0; s < seeds; s++) {
    const rand = rng((o.seed ?? 1) * 7919 + s * 104729);
    const init = seedPositions(g, rand, L, pins, stable ? o.previous : undefined);
    const p = stress(g, init, pins, L, !!o.valencePull, stable ? Math.min(iterations, 60) : iterations);
    removeOverlaps(g, p, pins, gap / 2);
    const sc = n <= 200 ? scoreLayout(g, p).total : 0;
    if (sc < bestScore) { bestScore = sc; best = p; }
  }
  const out = best!;
  if (!stable && n <= 40) { swapImprove(g, out, pins, 2500); removeOverlaps(g, out, pins, gap / 2); }
  centre(out, pins);
  return out;
}

// ---------------------------------------------------------------- layered (Sugiyama)

/** Which end of an edge goes above in a layered layout, or undefined if it doesn't constrain layers. */
function upper(e: LayoutEdge): [string, string] | undefined {
  if (e.role === "descent") return [e.from, e.to];                  // parent above child
  if (e.role === "union" || e.directed === false) return undefined;
  if (e.role === "hierarchy" || e.role === "cluster" || e.directed) return [e.to, e.from];   // liege, the group, the target above
  return undefined;
}

export function layoutLayered(g: LayoutGraph, o: Omit<LayoutOptions, "layout"> = {}): Positions {
  const pins = o.pins ?? {};
  const gap = o.gap ?? 40;
  const ids = g.nodes.map((n) => n.id);
  if (!ids.length) return {};
  const node = new Map(g.nodes.map((n) => [n.id, n]));
  // directed constraints, cycles broken by DFS
  const down = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  for (const e of g.edges) { const u = upper(e); if (u && u[0] !== u[1] && node.has(u[0]) && node.has(u[1])) down.get(u[0])!.add(u[1]); }
  const state = new Map<string, number>();
  const visit = (v: string) => {
    state.set(v, 1);
    for (const w of [...down.get(v)!]) {
      if (state.get(w) === 1) down.get(v)!.delete(w);   // back edge: drop it
      else if (!state.get(w)) visit(w);
    }
    state.set(v, 2);
  };
  for (const id of ids) if (!state.get(id)) visit(id);
  // layers: longest path from the top
  const indeg = new Map(ids.map((id) => [id, 0]));
  for (const s of down.values()) for (const w of s) indeg.set(w, indeg.get(w)! + 1);
  const layer = new Map<string, number>();
  const queue = ids.filter((id) => indeg.get(id) === 0);
  for (const id of queue) layer.set(id, 0);
  for (let h = 0; h < queue.length; h++) {
    const v = queue[h];
    for (const w of down.get(v)!) {
      layer.set(w, Math.max(layer.get(w) ?? 0, layer.get(v)! + 1));
      indeg.set(w, indeg.get(w)! - 1);
      if (indeg.get(w) === 0) queue.push(w);
    }
  }
  // unconstrained nodes joined to others by symmetric edges sit on their partner's layer
  const nb = neighbours(g);
  const constrained = new Set<string>();
  for (const [v, s] of down) if (s.size) { constrained.add(v); for (const w of s) constrained.add(w); }
  for (let pass = 0; pass < 2; pass++) for (const id of ids) {
    if (constrained.has(id)) continue;
    const ls = [...nb.get(id)!].filter((m) => constrained.has(m)).map((m) => layer.get(m)!);
    if (ls.length) { layer.set(id, Math.round(ls.reduce((s, x) => s + x, 0) / ls.length)); constrained.add(id); }
  }
  // ordering inside layers: barycenter sweeps over adjacent-layer neighbours (with dummies for long edges)
  const depth = Math.max(...ids.map((id) => layer.get(id) ?? 0)) + 1;
  const layers: string[][] = Array.from({ length: depth }, () => []);
  for (const id of ids) layers[layer.get(id) ?? 0].push(id);
  const up = new Map<string, string[]>(), dn = new Map<string, string[]>();
  const link = (a: string, b: string) => { (dn.get(a) ?? dn.set(a, []).get(a)!).push(b); (up.get(b) ?? up.set(b, []).get(b)!).push(a); };
  let dummy = 0;
  for (const e of g.edges) {
    let a = e.from, b = e.to;
    if (!node.has(a) || !node.has(b) || a === b) continue;
    let la = layer.get(a)!, lb = layer.get(b)!;
    if (la === lb) continue;
    if (la > lb) { [a, b] = [b, a]; [la, lb] = [lb, la]; }
    let prev = a;
    for (let l = la + 1; l < lb; l++) { const d = `\u0000d${dummy++}`; layers[l].push(d); link(prev, d); prev = d; }
    link(prev, b);
  }
  const order = (l: number) => new Map(layers[l].map((id, i) => [id, i]));
  const layerCross = (l: number) => {
    if (l + 1 >= depth) return 0;
    const pa = order(l), pb = order(l + 1);
    const es: [number, number][] = [];
    for (const id of layers[l]) for (const w of dn.get(id) ?? []) if (pb.has(w)) es.push([pa.get(id)!, pb.get(w)!]);
    let c = 0;
    for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) if ((es[i][0] - es[j][0]) * (es[i][1] - es[j][1]) < 0) c++;
    return c;
  };
  const total = () => { let c = 0; for (let l = 0; l < depth - 1; l++) c += layerCross(l); return c; };
  let best = layers.map((l) => [...l]), bestC = total();
  for (let sweep = 0; sweep < 12; sweep++) {
    const downward = sweep % 2 === 0;
    for (let k = 1; k < depth; k++) {
      const l = downward ? k : depth - 1 - k;
      const ref = order(downward ? l - 1 : l + 1);
      const bary = new Map(layers[l].map((id, i) => {
        const ns = (downward ? up.get(id) : dn.get(id))?.map((m) => ref.get(m)).filter((x): x is number => x !== undefined) ?? [];
        return [id, ns.length ? ns.reduce((s, x) => s + x, 0) / ns.length : i];
      }));
      layers[l].sort((a, b) => bary.get(a)! - bary.get(b)!);
    }
    const c = total();
    if (c < bestC) { bestC = c; best = layers.map((l) => [...l]); }
  }
  // coordinates: rows of cards, then nudged toward their neighbours' mean without reordering
  const rowH = Math.max(...g.nodes.map((n) => n.h)) + gap * 2;
  const xs = new Map<string, number>();
  const width = (id: string) => node.get(id)?.w ?? 0;
  for (const row of best) {
    let x = 0;
    for (const id of row) { const w = width(id); xs.set(id, x + w / 2); x += w + (w ? gap : gap / 2); }
    const mid = x / 2;
    for (const id of row) xs.set(id, xs.get(id)! - mid);
  }
  for (let it = 0; it < 8; it++) {
    for (const row of best) {
      const want = row.map((id) => {
        const ns = [...(up.get(id) ?? []), ...(dn.get(id) ?? [])].map((m) => xs.get(m)!).filter((v) => v !== undefined);
        return ns.length ? ns.reduce((s, v) => s + v, 0) / ns.length : xs.get(id)!;
      });
      row.forEach((id, i) => xs.set(id, (xs.get(id)! + want[i]) / 2));
      // keep order and spacing
      for (let i = 1; i < row.length; i++) {
        const minX = xs.get(row[i - 1])! + (width(row[i - 1]) + width(row[i])) / 2 + (width(row[i]) && width(row[i - 1]) ? gap : gap / 2);
        if (xs.get(row[i])! < minX) xs.set(row[i], minX);
      }
    }
  }
  const out: Positions = {};
  for (let l = 0; l < depth; l++) for (const id of best[l]) if (node.has(id)) out[id] = { x: xs.get(id)!, y: l * rowH };
  for (const [id, p] of Object.entries(pins)) if (out[id]) out[id] = { x: p.x, y: p.y };
  removeOverlaps(g, out, pins, gap / 2);
  centre(out, pins);
  return out;
}

// ---------------------------------------------------------------- circle

/** Crossing chords for nodes in this circular order. */
function chordCrossings(order: string[], P: [string, string][]): number {
  const at = new Map(order.map((id, i) => [id, i]));
  const ch = P.map(([a, b]) => { const i = at.get(a)!, j = at.get(b)!; return i < j ? [i, j] : [j, i]; });
  let c = 0;
  for (let x = 0; x < ch.length; x++) for (let y = x + 1; y < ch.length; y++) {
    const [a, b] = ch[x], [p, q] = ch[y];
    if (a === p || a === q || b === p || b === q) continue;
    if ((a < p && p < b) !== (a < q && q < b)) c++;
  }
  return c;
}

export function layoutCircle(g: LayoutGraph, o: Omit<LayoutOptions, "layout"> = {}): Positions {
  const pins = o.pins ?? {};
  const gap = o.gap ?? 40;
  const ids = g.nodes.map((n) => n.id);
  if (!ids.length) return {};
  const P = pairs(g, new Set(ids));
  let order = [...ids];
  if (ids.length <= 8) {
    // every order (the first node fixed: rotations are the same circle)
    let best = order, bestC = chordCrossings(order, P);
    const rest = ids.slice(1);
    const permute = (k: number) => {
      if (k === rest.length) { const o2 = [ids[0], ...rest]; const c = chordCrossings(o2, P); if (c < bestC) { bestC = c; best = o2; } return; }
      for (let i = k; i < rest.length; i++) { [rest[k], rest[i]] = [rest[i], rest[k]]; permute(k + 1); [rest[k], rest[i]] = [rest[i], rest[k]]; }
    };
    permute(0);
    order = best;
  } else {
    // a BFS order, then swaps that remove crossings
    const nb = neighbours(g);
    const seen = new Set<string>(), bfs: string[] = [];
    for (const s of [...ids].sort((a, b) => nb.get(b)!.size - nb.get(a)!.size)) {
      if (seen.has(s)) continue;
      const q = [s]; seen.add(s);
      for (let h = 0; h < q.length; h++) { bfs.push(q[h]); for (const m of nb.get(q[h])!) if (!seen.has(m)) { seen.add(m); q.push(m); } }
    }
    order = bfs;
    let c = chordCrossings(order, P);
    for (let pass = 0; pass < 4 && c > 0; pass++) {
      let improved = false;
      for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
        [order[i], order[j]] = [order[j], order[i]];
        const c2 = chordCrossings(order, P);
        if (c2 < c) { c = c2; improved = true; } else [order[i], order[j]] = [order[j], order[i]];
      }
      if (!improved) break;
    }
  }
  const node = new Map(g.nodes.map((n) => [n.id, n]));
  const perim = order.reduce((s, id) => s + Math.max(node.get(id)!.w, node.get(id)!.h) + gap, 0);
  const R = Math.max(120, perim / (2 * Math.PI));
  const out: Positions = {};
  order.forEach((id, i) => { const a = -Math.PI / 2 + (i / order.length) * Math.PI * 2; out[id] = { x: Math.cos(a) * R, y: Math.sin(a) * R }; });
  for (const [id, p] of Object.entries(pins)) if (out[id]) out[id] = { x: p.x, y: p.y };
  removeOverlaps(g, out, pins, gap / 2);
  return out;
}

// ---------------------------------------------------------------- radial

/** One note in the middle and the others in rings by how many steps away they are (RELATIONS.md §8.4). */
export function layoutRadial(g: LayoutGraph, o: Omit<LayoutOptions, "layout"> = {}): Positions {
  const pins = o.pins ?? {}, gap = o.gap ?? 40;
  const node = new Map(g.nodes.map((n) => [n.id, n]));
  if (!node.size) return {};
  const nb = neighbours(g);
  const byDegree = [...node.keys()].sort((a, b) => nb.get(b)!.size - nb.get(a)!.size || a.localeCompare(b));
  const root = o.center && node.has(o.center) ? o.center : byDegree[0];
  const group = (id: string) => node.get(id)?.group ?? "";
  const kids = new Map<string, string[]>(), hop = new Map([[root, 0]]), rows: string[][] = [[root]];
  for (let d = 0; rows[d]?.length; d++) {
    const next: string[] = [];
    for (const id of rows[d]) for (const m of [...nb.get(id)!].sort((a, b) => group(a).localeCompare(group(b)) || a.localeCompare(b))) if (!hop.has(m)) {
      hop.set(m, d + 1); next.push(m);
      (kids.get(id) ?? kids.set(id, []).get(id)!).push(m);
    }
    if (next.length) rows.push(next); else break;
  }
  // notes nothing leads to go outside, as if one step further than the rest
  const lost = byDegree.filter((id) => !hop.has(id));
  if (lost.length) { kids.set(root, [...(kids.get(root) ?? []), ...lost]); for (const id of lost) hop.set(id, rows.length); rows.push(lost); }
  const size = (id: string) => node.get(id)!.w + gap;
  // each branch gets a slice as wide as it needs
  const need = new Map<string, number>();
  for (const row of [...rows].reverse()) for (const id of row) need.set(id, Math.max(size(id), (kids.get(id) ?? []).reduce((s, k) => s + need.get(k)! * 0.7, 0)));
  const place = (): Positions => {
    const angle = new Map<string, number>(), slice = new Map<string, number>([[root, Math.PI * 2]]);
    const walk = (id: string, from: number, width: number) => {
      const list = kids.get(id) ?? [], total = list.reduce((s, k) => s + need.get(k)!, 0);
      let a = from;
      for (const k of list) { const w = (width * need.get(k)!) / total; angle.set(k, a + w / 2); slice.set(k, w); walk(k, a, w); a += w; }
    };
    walk(root, -Math.PI / 2, Math.PI * 2);
    const out: Positions = { [root]: { x: 0, y: 0 } };
    let r = 0;
    for (let d = 1; d < rows.length; d++) {
      const angles = rows[d].map((id) => ({ id, a: angle.get(id)! })).sort((x, y) => x.a - y.a);
      let want = r + (d === 1 ? 170 : 150);
      // cards side by side need the room at the top and bottom, where they are widest: a chord as long as a card
      angles.forEach((x, i) => {
        const y = angles[(i + 1) % angles.length];
        if (angles.length > 1) { const da = Math.min(Math.PI, Math.abs(i + 1 === angles.length ? y.a + Math.PI * 2 - x.a : y.a - x.a)); want = Math.max(want, Math.min(r + 700, ((size(x.id) + size(y.id)) / 2) * 0.75 / (2 * Math.sin(Math.max(0.01, da / 2))))); }
      });
      r = want;
      for (const { id, a } of angles) out[id] = { x: Math.cos(a) * r * 1.15, y: Math.sin(a) * r };
    }
    return out;
  };
  // turn branches towards the notes they are also tied to, and keep the best order seen
  let best = place(), bestC = scoreLayout(g, best).crossings;
  for (let pass = 0; pass < 6 && bestC > 0 && node.size <= 300; pass++) {
    const at = place();
    for (const [id, list] of kids) {
      const base = Math.atan2(at[id].y, at[id].x);
      const turn = (k: string) => {
        const ns = [...nb.get(k)!].filter((m) => m !== root && m !== id);
        const home = Math.atan2(at[k].y, at[k].x);
        if (!ns.length) return home;
        let x = Math.cos(home), y = Math.sin(home);
        for (const m of ns) { const l = Math.hypot(at[m].x, at[m].y) || 1; x += at[m].x / l; y += at[m].y / l; }
        return Math.atan2(y, x);
      };
      const rel = (a: number) => (id === root ? (a + Math.PI * 2.5) % (Math.PI * 2) : Math.atan2(Math.sin(a - base), Math.cos(a - base)));
      const key = new Map(list.map((k) => [k, rel(turn(k))]));
      list.sort((a, b) => key.get(a)! - key.get(b)!);
    }
    const next = place(), c = scoreLayout(g, next).crossings;
    if (c < bestC) { best = next; bestC = c; }
  }
  for (const [id, p] of Object.entries(pins)) if (best[id]) best[id] = { x: p.x, y: p.y };
  removeOverlaps(g, best, { ...(node.has(root) ? { [root]: best[root] } : {}), ...pins }, gap / 2);
  return best;
}

// ---------------------------------------------------------------- rings

/**
 * Cards in rings by `ring`, spread evenly in the order of `seq`. The best connected in the middle ring is
 * the middle, with the others of that ring in a row beside it. Each ring is as small as its cards allow,
 * and turned so that lines to the rings inside it are short. A card with `beside` sits next to that one.
 */
export function layoutRings(g: LayoutGraph, o: Omit<LayoutOptions, "layout"> = {}): { positions: Positions; rings: NonNullable<LayoutResult["rings"]> } {
  const pins = o.pins ?? {}, gap = (o.gap ?? 40) * 0.7, WIDE = 1.3;
  const node = new Map(g.nodes.map((n) => [n.id, n])), nb = neighbours(g), out: Positions = {}, placed: string[] = [];
  // beside another card, unless that leads back to itself
  const host = (id: string): string | undefined => {
    const h = node.get(id)!.beside;
    if (!h || !node.has(h)) return undefined;
    for (let x: string | undefined = h, i = 0; x !== undefined && i <= node.size; i++, x = node.get(x)?.beside) if (x === id) return undefined;
    return h;
  };
  const guests = new Map<string, string[]>(), rows = new Map<number, string[]>();
  const sorted = [...g.nodes].sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || a.id.localeCompare(b.id));
  for (const n of sorted) {
    const h = host(n.id);
    if (h) (guests.get(h) ?? guests.set(h, []).get(h)!).push(n.id);
    else { const r = n.ring ?? Infinity; (rows.get(r) ?? rows.set(r, []).get(r)!).push(n.id); }
  }
  const hits = (a: string, p: XY, b: string, q: XY) => Math.abs(p.x - q.x) < (node.get(a)!.w + node.get(b)!.w) / 2 + gap && Math.abs(p.y - q.y) < (node.get(a)!.h + node.get(b)!.h) / 2 + gap;
  const free = (id: string, p: XY) => !placed.some((x) => hits(id, p, x, out[x]));
  const put = (id: string, p: XY) => { out[id] = p; placed.push(id); };
  const seat = (id: string) => {   // the cards beside this one, outwards from the middle
    for (const x of guests.get(id) ?? []) {
      const c = out[id], away = Math.hypot(c.x, c.y) > 1 ? Math.atan2(c.y, c.x) : Math.PI / 2;
      let done = false;
      for (let r = 60; !done; r += 15) for (let k = 0; k < 16 && !done; k++) {
        const a = away + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8), p = { x: c.x + Math.cos(a) * r * WIDE, y: c.y + Math.sin(a) * r };
        if (free(x, p)) { put(x, p); done = true; }
      }
      seat(x);
    }
  };
  const rings: NonNullable<LayoutResult["rings"]> = [];
  let r = 0;
  [...rows].sort(([a], [b]) => (a === b ? 0 : a - b)).forEach(([ring, ids], i) => {
    if (i === 0 && ids.length <= 5) {   // the middle: one card, or a short row with the best connected between the others
      const hub = ids.reduce((a, b) => (nb.get(b)!.size > nb.get(a)!.size ? b : a));
      ids = [hub, ...ids.filter((id) => id !== hub)];
      const row: string[] = [];
      ids.forEach((id, k) => (k % 2 ? row.unshift(id) : row.push(id)));
      let x = 0;
      const at = new Map<string, number>();
      for (const id of row) { const w = node.get(id)!.w; at.set(id, x + w / 2); x += w + gap * 2; }
      const mid = at.get(ids[0])!;
      for (const id of ids) put(id, { x: at.get(id)! - mid, y: 0 });
    } else {
      const spot = (k: number, turn: number, radius: number): XY => { const a = turn + (k / ids.length) * Math.PI * 2; return { x: Math.cos(a) * radius * WIDE, y: Math.sin(a) * radius }; };
      const turns = ids.length > 80 ? 1 : 24, step = (Math.PI * 2) / ids.length / turns;
      let best: { turn: number; len: number } | null = null;
      // evenly spread, so only the next card or two can touch; big rings start near the size they need
      r = Math.max(r + 60, ids.reduce((s, id) => s + node.get(id)!.h + gap, 0) / (2 * Math.PI) / WIDE);
      for (; !best; r += 15) for (let k = 0; k < turns; k++) {
        const turn = -Math.PI / 2 + k * step, ps = ids.map((_, j) => spot(j, turn, r));
        if (ids.length > 1 && ids.some((id, j) => [1, 2].some((d) => { const m = (j + d) % ids.length; return m !== j && hits(id, ps[j], ids[m], ps[m]); }))) continue;
        if (!ids.every((id, j) => free(id, ps[j]))) continue;
        // a whole step of the ring gives another start: try each for the shortest lines
        for (let j0 = 0; j0 < (ids.length > 80 ? 1 : ids.length); j0++) {
          const full = turn + (j0 / ids.length) * Math.PI * 2;
          if (j0 && !ids.every((id, j) => free(id, spot(j, full, r)))) continue;
          if (j0 && ids.some((id, j) => [1, 2].some((d) => { const m = (j + d) % ids.length; return m !== j && hits(id, spot(j, full, r), ids[m], spot(m, full, r)); }))) continue;
          let len = 0;
          ids.forEach((id, j) => { const p = spot(j, full, r); for (const m of nb.get(id)!) if (out[m]) len += Math.hypot(p.x - out[m].x, p.y - out[m].y); });
          if (!best || len < best.len - 1e-6) best = { turn: full, len };
        }
      }
      r -= 15;
      ids.forEach((id, j) => put(id, spot(j, best!.turn, r)));
      rings.push({ ring, rx: r * WIDE, ry: r });
    }
    const own = placed.length;
    for (const id of ids) seat(id);
    if (i === 0 || placed.length > own) r = Math.max(r, ...placed.map((id) => Math.hypot(out[id].x / WIDE, out[id].y)));
  });
  for (const [id, p] of Object.entries(pins)) if (out[id]) out[id] = { x: p.x, y: p.y };
  removeOverlaps(g, out, pins, gap / 2);
  return { positions: out, rings };
}

// ---------------------------------------------------------------- entry point

/** Lay out a graph. `auto` tries the layouts that suit it and keeps the one with the best score. */
export function runLayout(g: LayoutGraph, o: LayoutOptions): LayoutResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const pins = o.pins ?? {};
  // pins for nodes that aren't on the board any more don't count
  const ids = new Set(g.nodes.map((n) => n.id));
  const livePins = Object.fromEntries(Object.entries(pins).filter(([id]) => ids.has(id)));
  const opts = { ...o, pins: livePins };
  const run = (name: Exclude<LayoutName, "auto">): Omit<LayoutResult, "ms"> => {
    if (name === "family") { const r = layoutFamily(g, opts); return { layout: name, positions: r.positions, score: r.score, routes: r.routes, family: r.family }; }
    if (name === "rings") { const r = layoutRings(g, opts); return { layout: name, positions: r.positions, score: scoreLayout(g, r.positions), rings: r.rings }; }
    const p = name === "network" ? layoutNetwork(g, opts) : name === "layered" ? layoutLayered(g, opts) : name === "radial" ? layoutRadial(g, opts) : layoutCircle(g, opts);
    return { layout: name, positions: p, score: scoreLayout(g, p) };
  };
  let res: Omit<LayoutResult, "ms">;
  if (o.layout !== "auto") res = run(o.layout);
  else if (o.center && ids.has(o.center)) res = run("radial");
  else if (isFamilyGraph(g)) res = run("family");
  else {
    const plain = { ...g, edges: g.edges.filter((e) => !e.derived) };
    const hier = plain.edges.filter((e) => e.role === "descent" || e.role === "hierarchy").length;
    const tries: Exclude<LayoutName, "auto">[] = ["network"];
    if (hier >= Math.max(1, plain.edges.length * 0.3)) tries.push("layered");
    if (g.nodes.length <= 12 && g.edges.length) tries.push("circle");
    // stable re-layout: keep the layout the previous run chose rather than jumping between kinds
    const results = tries.map(run);
    res = results.reduce((a, b) => (b.score.total < a.score.total - 0.5 ? b : a));
  }
  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  return { ...res, positions: clone(res.positions), ms: t1 - t0 };
}
