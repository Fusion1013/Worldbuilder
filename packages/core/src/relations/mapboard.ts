/**
 * Relations on a map (RELATIONS.md §7): the same nodes and relations as a board, placed at their
 * anchors. Notes at one place form a stack; relations between two stacks become one link per kind;
 * relations inside a stack are counted on it; what has no place goes to the Unplaced tray.
 * Everything is in the map's space units, so it can be tested without a map.
 */
import type { VaultPath } from "../types.ts";
import type { Cursor } from "../time.ts";
import type { Vault } from "../vault.ts";
import { projector } from "../world.ts";
import type { Shape } from "../geometry.ts";
import { AnchorFinder, type MapAnchor } from "./anchor.ts";
import type { BoardData, BoardEdge } from "./board.ts";
import type { XY } from "./layout.ts";
import type { Perspective } from "./perspective.ts";

export interface MapStack {
  /** The note the stack stands at (a city, or the city a child map is anchored to). */
  id: VaultPath;
  title: string;
  x: number;
  y: number;
  members: { id: string; title: string; via: MapAnchor["via"] }[];
  /** Relations between members: a badge, not lines. */
  inside: BoardEdge[];
  /** Relations to notes that aren't on this map. */
  offMap: BoardEdge[];
}

/** One line: every relation of a kind between two stacks. */
export interface MapLink {
  id: string;
  /** Stack ids, a < b. */
  a: VaultPath;
  b: VaultPath;
  kind: string;
  label: string;
  color?: string;
  dash: boolean;
  /** Grows with the count. */
  width: number;
  edges: BoardEdge[];
  /** Which way directed relations go: arrowheads. */
  toA: boolean;
  toB: boolean;
  /** Every relation on it is GM-only. */
  secret: boolean;
  /** Its place among the links between the same two stacks: -1, 0, 1… */
  fan: number;
}

export interface MapBoard {
  stacks: MapStack[];
  links: MapLink[];
  /** On the board, with relations, but nowhere on any map. */
  unplaced: { id: VaultPath; title: string; type: string; relations: number }[];
  /** On a map, but not this one. */
  elsewhere: { id: VaultPath; title: string; space: string; relations: number }[];
  /** People written as plain text, with no note to place. */
  placeholders: number;
  /** Which stack a node is in. */
  stackOf: Map<string, VaultPath>;
}

export interface MapBoardOptions {
  /** Child maps drawn big enough to show their own places: stacks there split up. */
  split?: ReadonlySet<string>;
  /** Only relations of this note, or of anyone at this place. */
  focus?: string | null;
}

/** Where an anchor shows on `space`'s map: itself, or the note its child map is anchored to. */
export function anchorOn(vault: Vault, a: MapAnchor, space: string, at: Cursor, split?: ReadonlySet<string>): { id: VaultPath; x: number; y: number } | undefined {
  if (a.space === space) return { id: a.place, x: a.x, y: a.y };
  const chain = vault.spaceChain(a.space);
  const i = chain.indexOf(space);
  if (i < 0) return undefined;
  const below = chain.slice(i + 1);
  if (split?.has(below[0])) {
    let q: { x: number; y: number } | undefined = { x: a.x, y: a.y };
    for (const sp of [...below].reverse()) {
      const d = vault.spaceDef(sp), b = vault.spaceBounds(sp);
      if (!q || !d.extent || !b) { q = undefined; break; }
      const [x, y]: [number, number] = projector(b, d.extent).toParent(q.x, q.y);
      q = { x, y };
    }
    if (q) return { id: a.place, ...q };
  }
  const n = vault.anchorNote(below[0]);
  const p = n && vault.time.placeAt(n, at);
  return n && p && p.space === space ? { id: n.path, x: p.x, y: p.y } : undefined;
}

export function mapBoard(vault: Vault, d: BoardData, space: string, o: MapBoardOptions = {}): MapBoard {
  const finder = new AnchorFinder(vault, d.at);
  const stacks = new Map<VaultPath, MapStack>();
  const stackOf = new Map<string, VaultPath>();
  const degree = new Map<string, number>();
  for (const e of d.edges) for (const id of [e.from, e.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const out: MapBoard = { stacks: [], links: [], unplaced: [], elsewhere: [], placeholders: 0, stackOf };
  for (const n of d.nodes) {
    if (!n.path) { out.placeholders++; continue; }
    const relations = degree.get(n.id) ?? 0;
    const a = finder.of(n.path);
    if (!a) { out.unplaced.push({ id: n.path, title: n.title, type: n.type ?? "note", relations }); continue; }
    const at = anchorOn(vault, a, space, d.at, o.split);
    if (!at) { out.elsewhere.push({ id: n.path, title: n.title, space: a.space, relations }); continue; }
    let s = stacks.get(at.id);
    if (!s) { s = { id: at.id, title: vault.get(at.id)?.title ?? at.id, x: at.x, y: at.y, members: [], inside: [], offMap: [] }; stacks.set(at.id, s); }
    s.members.push({ id: n.id, title: n.title, via: a.via });
    stackOf.set(n.id, at.id);
  }
  const focus = o.focus;
  const wanted = (e: BoardEdge) => !focus || e.from === focus || e.to === focus || stackOf.get(e.from) === focus || stackOf.get(e.to) === focus;
  const links = new Map<string, MapLink>();
  for (const e of d.edges) {
    if (!wanted(e)) continue;
    const p = stackOf.get(e.from), q = stackOf.get(e.to);
    if (!p && !q) continue;
    if (!p || !q) { stacks.get((p ?? q)!)!.offMap.push(e); continue; }
    if (p === q) { stacks.get(p)!.inside.push(e); continue; }
    const [a, b] = p < q ? [p, q] : [q, p];
    const id = `${a}|${b}|${e.kind}`;
    let l = links.get(id);
    if (!l) { l = { id, a, b, kind: e.kind, label: e.label, color: e.color, dash: !!e.dash, width: e.width ?? 2, edges: [], toA: false, toB: false, secret: true, fan: 0 }; links.set(id, l); }
    l.edges.push(e);
    if (e.directed) { if (q === a) l.toA = true; else l.toB = true; }
    if (!e.secret) l.secret = false;
  }
  const pairs = new Map<string, MapLink[]>();
  for (const l of links.values()) {
    l.width = Math.min(9, l.width + 1.5 * Math.log2(l.edges.length));
    const k = `${l.a}|${l.b}`;
    (pairs.get(k) ?? pairs.set(k, []).get(k)!).push(l);
  }
  for (const list of pairs.values()) {
    list.sort((x, y) => x.kind.localeCompare(y.kind));
    list.forEach((l, i) => { l.fan = i - (list.length - 1) / 2; });
  }
  // with a focus, only the stacks that take part
  const used = new Set([...links.values()].flatMap((l) => [l.a, l.b]));
  out.stacks = [...stacks.values()].filter((s) => !focus || used.has(s.id) || s.inside.length || s.offMap.length)
    .map((s) => ({ ...s, members: s.members.sort((a, b) => a.title.localeCompare(b.title)) })).sort((a, b) => a.id.localeCompare(b.id));
  out.links = [...links.values()].sort((a, b) => a.id.localeCompare(b.id));
  const byCount = (a: { relations: number; title: string }, b: { relations: number; title: string }) => b.relations - a.relations || a.title.localeCompare(b.title);
  out.unplaced.sort(byCount);
  out.elsewhere.sort(byCount);
  return out;
}

// ---------------------------------------------------------------- lines

/** A curved line from a to b. `fan` spreads the links between the same two places apart. */
export function arc(a: XY, b: XY, fan = 0, steps = 24): XY[] {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  if (!len) return [a, b];
  const k = (0.14 + 0.13 * fan) * len;
  const cx = (a.x + b.x) / 2 + (dy / len) * k, cy = (a.y + b.y) / 2 - (dx / len) * k;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps, u = 1 - t;
    return { x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y };
  });
}

/**
 * Force-directed edge bundling (Holten and van Wijk 2009): lines that run the same way pull
 * together into a trunk; their ends stay put. Returns one polyline per line, or null for a line
 * with nothing to bundle with (draw its arc).
 */
export function bundleLines(lines: { a: XY; b: XY }[], o: { threshold?: number; maxPartners?: number } = {}): (XY[] | null)[] {
  const threshold = o.threshold ?? 0.6, cap = o.maxPartners ?? 24;
  const n = lines.length;
  if (n < 2) return lines.map(() => null);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of lines) for (const p of [l.a, l.b]) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const scale = 1000 / (Math.max(x1 - x0, y1 - y0) || 1);
  const L = lines.map((l) => {
    const ax = (l.a.x - x0) * scale, ay = (l.a.y - y0) * scale, bx = (l.b.x - x0) * scale, by = (l.b.y - y0) * scale;
    return { ax, ay, bx, by, dx: bx - ax, dy: by - ay, len: Math.hypot(bx - ax, by - ay), mx: (ax + bx) / 2, my: (ay + by) / 2 };
  });
  type Line = (typeof L)[number];
  const visibility = (p: Line, q: Line) => {
    const at = (x: number, y: number) => { const r = ((x - p.ax) * p.dx + (y - p.ay) * p.dy) / (p.len * p.len); return [p.ax + r * p.dx, p.ay + r * p.dy]; };
    const i0 = at(q.ax, q.ay), i1 = at(q.bx, q.by);
    const w = Math.hypot(i0[0] - i1[0], i0[1] - i1[1]);
    return w ? Math.max(0, 1 - (2 * Math.hypot(p.mx - (i0[0] + i1[0]) / 2, p.my - (i0[1] + i1[1]) / 2)) / w) : 0;
  };
  // who bundles with whom: alike in angle, length and position
  const partners: { j: number; c: number; flip: boolean }[][] = L.map(() => []);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const p = L[i], q = L[j];
    if (!p.len || !q.len) continue;
    const dot = (p.dx * q.dx + p.dy * q.dy) / (p.len * q.len);
    let c = Math.abs(dot);
    if (c < threshold) continue;
    const avg = (p.len + q.len) / 2;
    c *= 2 / (avg / Math.min(p.len, q.len) + Math.max(p.len, q.len) / avg);
    c *= avg / (avg + Math.hypot(p.mx - q.mx, p.my - q.my));
    if (c < threshold) continue;
    c *= Math.min(visibility(p, q), visibility(q, p));
    if (c < threshold) continue;
    partners[i].push({ j, c, flip: dot < 0 }); partners[j].push({ j: i, c, flip: dot < 0 });
  }
  for (const ps of partners) if (ps.length > cap) { ps.sort((a, b) => b.c - a.c || a.j - b.j); ps.length = cap; }
  let pts: Float64Array[] = L.map((l) => Float64Array.of(l.ax, l.ay, l.bx, l.by));
  let step = 8, iterations = 40;
  for (let cycle = 0, inner = 1; cycle < 5; cycle++, inner = inner * 2 + 1) {
    // one more point in every gap
    pts = pts.map((p) => {
      const q = new Float64Array((p.length - 1) * 2);
      const m = p.length / 2;
      for (let k = 0; k < m; k++) {
        q[4 * k] = p[2 * k]; q[4 * k + 1] = p[2 * k + 1];
        if (k + 1 < m) { q[4 * k + 2] = (p[2 * k] + p[2 * k + 2]) / 2; q[4 * k + 3] = (p[2 * k + 1] + p[2 * k + 3]) / 2; }
      }
      return q;
    });
    for (let it = 0; it < iterations; it++) {
      const next = pts.map((p) => p.slice());
      for (let i = 0; i < n; i++) {
        if (!partners[i].length) continue;
        const p = pts[i], stiff = 0.1 / (L[i].len * (inner + 1));
        for (let k = 1; k <= inner; k++) {
          const x = p[2 * k], y = p[2 * k + 1];
          let fx = stiff * (p[2 * k - 2] + p[2 * k + 2] - 2 * x) * (inner + 1), fy = stiff * (p[2 * k - 1] + p[2 * k + 3] - 2 * y) * (inner + 1);
          for (const { j, c, flip } of partners[i]) {
            const kk = flip ? inner + 1 - k : k;
            const dx = pts[j][2 * kk] - x, dy = pts[j][2 * kk + 1] - y, d = Math.hypot(dx, dy);
            if (d > 1) { fx += (c * dx) / (d * d); fy += (c * dy) / (d * d); }
          }
          const f = Math.hypot(fx, fy), move = Math.min(step * f, step);
          if (f > 1e-9) { next[i][2 * k] = x + (fx / f) * move; next[i][2 * k + 1] = y + (fy / f) * move; }
        }
      }
      pts = next;
    }
    step /= 2; iterations = Math.round(iterations * 0.66);
  }
  return pts.map((p, i) => {
    if (!partners[i].length) return null;
    const m = p.length / 2;
    const line = Array.from({ length: m }, (_, k) => ({ x: p[2 * k], y: p[2 * k + 1] }));
    // smooth once, ends fixed
    const soft = line.map((q, k) => (k === 0 || k === m - 1 ? q : { x: (line[k - 1].x + 2 * q.x + line[k + 1].x) / 4, y: (line[k - 1].y + 2 * q.y + line[k + 1].y) / 4 }));
    return soft.map((q) => ({ x: q.x / scale + x0, y: q.y / scale + y0 }));
  });
}

// ---------------------------------------------------------------- territories tinted by relation

export type Stance = "own" | "ally" | "friendly" | "neutral" | "rival" | "war" | "unclaimed";
export const STANCE: Record<Stance, { label: string; color: string }> = {
  own: { label: "Its own", color: "#e0b25c" },
  ally: { label: "Allied", color: "#2a9d8f" },
  friendly: { label: "Friendly", color: "#8ab17d" },
  neutral: { label: "No relation", color: "#868e96" },
  rival: { label: "Rival", color: "#f4a261" },
  war: { label: "At war", color: "#e63946" },
  unclaimed: { label: "No ruler", color: "#495057" },
};

export interface Tint { path: VaultPath; title: string; shape: Shape; stance: Stance; holders: string[]; why?: string }

/** The people and factions that speak for a note: a realm's rulers, a person's faction, a faction's leader. */
function bloc(vault: Vault, path: VaultPath, at: Cursor, perspective?: Perspective): Set<VaultPath> {
  const g = vault.relationGraph(at, perspective);
  const out = new Set<VaultPath>();
  const links = (p: VaultPath, key: string) => {
    const n = vault.get(p);
    const v = n ? vault.time.valueAt(n, key, at) : undefined;
    return (Array.isArray(v) ? v : [v]).flatMap((x) => { const m = typeof x === "string" ? /\[\[([^\]|#]+)/.exec(x) : null; const r = m ? vault.resolve(m[1].trim()) : undefined; return r ? [r] : []; });
  };
  const n = vault.get(path);
  const seeds = n && vault.schemas.isA(n.type, "place") ? links(path, "ruler") : [path];
  for (const s of seeds) {
    out.add(s);
    // one step only: a member's faction, or a faction's leader. Not every member's every tie.
    for (const v of g.of(s)) {
      if (!v.other.path) continue;
      if ((v.rel.kind === "member" || v.rel.kind === "leads") && v.rel.from === s) out.add(v.other.path);
      if (v.rel.kind === "leads" && v.rel.to === s) out.add(v.other.path);
    }
  }
  return out;
}

/** Every region with a shape on this map, by how its rulers stand to `subject`. War outweighs an alliance. */
export function territoryTints(vault: Vault, subject: VaultPath, space: string, at: Cursor, perspective?: Perspective): Tint[] {
  // a board or a story takes no sides
  const who = vault.get(subject);
  if (!who || !["character", "faction", "place"].some((t) => vault.schemas.isA(who.type, t))) return [];
  const g = vault.relationGraph(at, perspective);
  const mine = bloc(vault, subject, at, perspective);
  mine.add(subject);
  const out: Tint[] = [];
  for (const { n, s } of vault.shapesIn(space, at)) {
    if (!vault.schemas.isA(n.type, "region") || s.shape.kind !== "area") continue;
    const theirs = bloc(vault, n.path, at, perspective);
    let stance: Stance = theirs.size ? "neutral" : "unclaimed", why: string | undefined;
    if (n.path === subject || [...theirs].some((x) => mine.has(x))) stance = "own";
    else {
      let best = 0;
      for (const m of [...mine].sort()) for (const v of g.of(m)) {
        const val = v.rel.valence ?? g.kind(v.rel.kind)?.valence ?? (v.rel.kind === "vassal" ? 2 : undefined);
        if (!val || !v.other.path || !(theirs.has(v.other.path) || v.other.path === n.path)) continue;
        if (Math.abs(val) < Math.abs(best) || (Math.abs(val) === Math.abs(best) && val >= best)) continue;
        best = val;
        why = `${vault.get(m)!.title} ${v.label} ${v.other.title}`;
      }
      if (best) stance = best >= 2 ? "ally" : best > 0 ? "friendly" : best <= -3 ? "war" : "rival";
    }
    out.push({ path: n.path, title: n.title, shape: s.shape, stance, holders: [...theirs].map((x) => vault.get(x)?.title ?? x), why });
  }
  return out;
}
