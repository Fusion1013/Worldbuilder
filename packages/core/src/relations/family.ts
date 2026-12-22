/**
 * The family layout (RELATIONS.md §6.3). Family trees are not trees: people have two parents, marry
 * across houses, remarry, and have children with several partners. So the layout works on **unions**:
 * each pair of partners (and each set of parents) is a small node between them, and children hang
 * from it.
 *
 * 1. Unions from union kinds (spouse, lover) and from each child's set of parents.
 * 2. Generations: children below their parents; people who married in sit on their partner's row,
 *    and ancestors without parents just above their eldest child. Or a **time axis**: the row is the
 *    birth year, so the time cursor is a line across the tree.
 * 3. Blocks: partners in a row, with their unions between them, move as one.
 * 4. Order: barycenter sweeps down and up; siblings in birth order; a house's families together.
 * 5. Coordinates: each row is placed by isotonic regression (pool adjacent violators), so blocks sit
 *    as close as possible to where they want to be (parents centred over children) without
 *    overlapping or changing order.
 * 6. Routes: the genealogy look. A line between partners through the union, a drop from the union
 *    to a bar, and drops to each child. Bars that would overlap get separate tracks.
 * 7. Linked copies: a married-in person whose own parents are far away gets a copy under them
 *    ("→ see …") instead of a line across the drawing, when that removes crossings.
 */
import { removeOverlaps, scoreLayout, type LayoutEdge, type LayoutGraph, type LayoutNode, type LayoutScore, type Positions, type XY } from "./layout.ts";

export interface FamilyUnion {
  id: string;
  partners: string[];
  children: string[];
  /** Every partner relation is an affair (drawn dashed). */
  affair: boolean;
  /** One known parent: no dot, children hang from the parent's card. */
  single: boolean;
  /** The partner relations this union draws. */
  edges: string[];
  x: number;
  y: number;
}
/** A linked copy of a person, under their own parents, when they are drawn by their partner. */
export interface FamilyCopy { id: string; of: string; x: number; y: number; w: number; h: number }
export interface FamilyInfo {
  unions: FamilyUnion[];
  copies: FamilyCopy[];
  /** Time axis: y = (day - t0) * pxPerDay. */
  time?: { t0: number; pxPerDay: number };
}
export interface FamilyOptions { pins?: Positions; gap?: number; axis?: "generations" | "time"; copies?: boolean; /** Days in the calendar's year, for guessing missing birth dates. */ yearDays?: number }
export interface FamilyResult { positions: Positions; routes: Record<string, XY[]>; family: FamilyInfo; score: LayoutScore }

const UW = 12;          // a union's width in its row
const PG = 12;          // space between a partner and the union

interface Kid { id: string; order: number; edges: string[] }
interface U { id: string; partners: string[]; kids: Kid[]; edges: string[]; affair: boolean; single: boolean }
interface Fam {
  node: Map<string, LayoutNode>;
  unions: Map<string, U>;
  parentUnion: Map<string, string>;
  unionsOf: Map<string, string[]>;
  people: string[];
  others: string[];
  edges: LayoutEdge[];
}

const isUnion = (id: string) => id.startsWith("u:");
export const COPY_PREFIX = "copy:";

// ---------------------------------------------------------------- the family graph

function build(g: LayoutGraph): Fam {
  const node = new Map(g.nodes.map((n) => [n.id, n]));
  const unions = new Map<string, U>();
  const get = (ps: string[]) => {
    const sorted = [...new Set(ps)].sort();
    const id = "u:" + sorted.join("|");
    let u = unions.get(id);
    if (!u) { u = { id, partners: sorted, kids: [], edges: [], affair: false, single: sorted.length === 1 }; unions.set(id, u); }
    return u;
  };
  const ok = (e: LayoutEdge) => !e.derived && e.from !== e.to && node.has(e.from) && node.has(e.to);
  const parents = new Map<string, LayoutEdge[]>();
  for (const e of g.edges) if (ok(e) && e.role === "descent") (parents.get(e.to) ?? parents.set(e.to, []).get(e.to)!).push(e);
  const parentUnion = new Map<string, string>();
  for (const [c, list] of [...parents].sort(([a], [b]) => a.localeCompare(b))) {
    const u = get(list.map((e) => e.from));
    u.kids.push({ id: c, order: Math.min(...list.map((e) => e.order ?? Infinity)), edges: list.map((e) => e.id) });
    parentUnion.set(c, u.id);
  }
  const kinds = new Map<string, string[]>();
  for (const e of g.edges) {
    if (!ok(e) || e.role !== "union") continue;
    const u = get([e.from, e.to]);
    u.edges.push(e.id);
    (kinds.get(u.id) ?? kinds.set(u.id, []).get(u.id)!).push(e.unionKind ?? "");
  }
  for (const [id, ks] of kinds) unions.get(id)!.affair = ks.every((k) => k === "affair");
  const unionsOf = new Map<string, string[]>();
  for (const u of unions.values()) {
    u.kids.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    if (u.single) continue;
    for (const p of u.partners) (unionsOf.get(p) ?? unionsOf.set(p, []).get(p)!).push(u.id);
  }
  for (const u of unions.values()) if (u.single) (unionsOf.get(u.partners[0]) ?? unionsOf.set(u.partners[0], []).get(u.partners[0])!).push(u.id);
  const inFamily = (id: string) => parentUnion.has(id) || unionsOf.has(id);
  const people = g.nodes.map((n) => n.id).filter(inFamily);
  const others = g.nodes.map((n) => n.id).filter((id) => !inFamily(id));
  return { node, unions, parentUnion, unionsOf, people, others, edges: g.edges };
}

/** Generations: children below parents, partners on one row, ancestors just above their eldest child. */
function generations(f: Fam): Map<string, number> {
  const gen = new Map(f.people.map((id) => [id, 0]));
  const set = (id: string, v: number) => { if (v > gen.get(id)!) { gen.set(id, v); return true; } return false; };
  const childrenOf = (p: string) => (f.unionsOf.get(p) ?? []).flatMap((u) => f.unions.get(u)!.kids.map((k) => k.id));
  for (let it = 0; it < f.people.length + 4; it++) {
    let changed = false;
    for (const u of f.unions.values()) {
      const m = Math.max(...u.partners.map((p) => gen.get(p)!));
      for (const k of u.kids) changed = set(k.id, m + 1) || changed;
      // partners share a row, even when one of them has to come down a generation
      if (u.partners.length > 1) for (const p of u.partners) changed = set(p, m) || changed;
    }
    for (const p of f.people) {
      if (f.parentUnion.has(p)) continue;
      const kids = childrenOf(p);
      if (kids.length) changed = set(p, Math.min(...kids.map((k) => gen.get(k)!)) - 1) || changed;
    }
    if (!changed) break;
  }
  return gen;
}

// ---------------------------------------------------------------- placing rows

interface Block { items: string[]; off: number[]; w: number; x: number; row: number }

/** Isotonic regression (pool adjacent violators): the closest non-decreasing sequence to the targets. */
function pav(targets: number[], weights: number[]): number[] {
  const st: { s: number; w: number; n: number }[] = [];
  for (let i = 0; i < targets.length; i++) {
    st.push({ s: targets[i] * weights[i], w: weights[i], n: 1 });
    while (st.length > 1 && st[st.length - 2].s / st[st.length - 2].w > st[st.length - 1].s / st[st.length - 1].w) {
      const b = st.pop()!, a = st.pop()!;
      st.push({ s: a.s + b.s, w: a.w + b.w, n: a.n + b.n });
    }
  }
  const out: number[] = [];
  for (const b of st) for (let k = 0; k < b.n; k++) out.push(b.s / b.w);
  return out;
}

interface Arranged {
  pos: Positions;
  unionX: Map<string, number>;
  rowOf: Map<string, number>;
  /** The channel each long drop takes through the rows it crosses: union|row → slot positions. */
  chains: Map<string, XY[]>;
  /** Just below a row's cards: where a long drop turns towards its channel. */
  jogY: (row: number) => number;
  time?: { t0: number; pxPerDay: number };
}

const DW = 6;   // a channel slot's width

function arrange(f: Fam, gen: Map<string, number>, o: FamilyOptions): Arranged {
  const gap = o.gap ?? 40;
  const bgap = Math.max(20, gap * 0.6);
  const pins = o.pins ?? {};
  const node = f.node;
  const depth = f.people.length ? Math.max(...f.people.map((p) => gen.get(p)!)) + 1 : 0;
  const isDummy = (id: string) => id.startsWith("d:");
  const width = (id: string) => (isUnion(id) ? UW : isDummy(id) ? DW : node.get(id)!.w);
  const urow = (uid: string) => Math.max(...f.unions.get(uid)!.partners.map((p) => gen.get(p)!));
  // partner links inside a row; unions whose partners are on different rows
  const links = new Map<string, { other: string; u: string }[]>();
  const crossRow: U[] = [];
  for (const u of f.unions.values()) {
    if (u.partners.length < 2) continue;
    let split = false;
    for (let i = 0; i + 1 < u.partners.length; i++) {
      const a = u.partners[i], b = u.partners[i + 1];
      if (gen.get(a) !== gen.get(b)) { split = true; continue; }
      (links.get(a) ?? links.set(a, []).get(a)!).push({ other: b, u: u.id });
      (links.get(b) ?? links.set(b, []).get(b)!).push({ other: a, u: u.id });
    }
    if (split) crossRow.push(u);
  }
  // blocks: a row's partner components, laid out as person, union, person, union, ...
  const rows: Block[][] = Array.from({ length: depth }, () => []);
  const seen = new Set<string>();
  const linearize = (comp: string[]): string[] => {
    if (comp.length === 1) return comp;
    const deg = (p: string) => new Set((links.get(p) ?? []).map((l) => l.other)).size;
    const used = new Set<string>(), placed = new Set<string>();
    const seq: string[] = [];
    const maxDeg = Math.max(...comp.map(deg));
    if (maxDeg <= 2) {
      let cur = comp.find((p) => deg(p) === 1) ?? comp[0];
      seq.push(cur); placed.add(cur);
      for (;;) {
        const nx = (links.get(cur) ?? []).find((l) => !placed.has(l.other));
        if (!nx) break;
        if (!used.has(nx.u)) { seq.push(nx.u); used.add(nx.u); }
        seq.push(nx.other); placed.add(nx.other); cur = nx.other;
      }
    } else {
      const c = comp.find((p) => deg(p) === maxDeg)!;
      const ls = [...new Map((links.get(c) ?? []).map((l) => [l.other, l])).values()];
      const left = ls.filter((_, i) => i % 2 === 1).reverse(), right = ls.filter((_, i) => i % 2 === 0);
      for (const l of left) { seq.push(l.other, l.u); placed.add(l.other); used.add(l.u); }
      seq.push(c); placed.add(c);
      for (const l of right) { seq.push(l.u, l.other); placed.add(l.other); used.add(l.u); }
    }
    for (const m of comp) {
      if (placed.has(m)) continue;
      const l = (links.get(m) ?? []).find((x) => placed.has(x.other) && !used.has(x.u));
      if (l) { seq.push(l.u); used.add(l.u); }
      seq.push(m); placed.add(m);
    }
    return seq;
  };
  for (const p of [...f.people].sort()) {
    if (seen.has(p)) continue;
    const comp: string[] = [];
    const q = [p]; seen.add(p);
    for (let h = 0; h < q.length; h++) { comp.push(q[h]); for (const l of links.get(q[h]) ?? []) if (!seen.has(l.other)) { seen.add(l.other); q.push(l.other); } }
    comp.sort();
    rows[gen.get(p)!].push({ items: linearize(comp), off: [], w: 0, x: 0, row: gen.get(p)! });
  }
  // channels: a drop from a union to children two or more rows down takes a slot in each row between
  const chainOf = new Map<string, string[]>();
  const prevOf = new Map<string, string>();
  const nextOf = new Map<string, { d?: string; u: string; R: number }>();
  const rowOf = new Map<string, number>();
  for (const [p, l] of gen) rowOf.set(p, l);
  for (const u of f.unions.values()) {
    const r0 = urow(u.id);
    const rowsBelow = [...new Set(u.kids.map((k) => gen.get(k.id)!))];
    for (const R of rowsBelow) {
      if (R <= r0 + 1) continue;
      const chain: string[] = [];
      for (let r = r0 + 1; r < R; r++) {
        const d = `d:${u.id}:${R}:${r}`;
        chain.push(d); rowOf.set(d, r);
        rows[r].push({ items: [d], off: [], w: 0, x: 0, row: r });
      }
      chain.forEach((d, i) => { prevOf.set(d, i ? chain[i - 1] : u.id); nextOf.set(d, i + 1 < chain.length ? { d: chain[i + 1], u: u.id, R } : { u: u.id, R }); });
      chainOf.set(`${u.id}|${R}`, chain);
    }
  }
  const blockOf = new Map<string, Block>();
  const index = () => { blockOf.clear(); for (const row of rows) for (const b of row) for (const it of b.items) blockOf.set(it, b); };
  index();
  // a union across rows (a data loop) sits next to its deeper partner
  for (const u of crossRow) {
    if (blockOf.has(u.id)) continue;
    const deep = [...u.partners].sort((a, b) => gen.get(b)! - gen.get(a)!)[0];
    const b = blockOf.get(deep)!;
    const i = b.items.indexOf(deep);
    b.items.splice(isUnion(b.items[i + 1] ?? "") ? i : i + 1, 0, u.id);
  }
  index();
  const measure = (b: Block) => {
    let x = 0;
    b.off = b.items.map((it, i) => {
      if (i > 0) x += isUnion(it) || isUnion(b.items[i - 1]) ? PG : bgap * 0.5;
      const c = x + width(it) / 2;
      x += width(it);
      return c;
    });
    b.w = x;
  };
  for (const row of rows) for (const b of row) measure(b);
  const offOf = (it: string) => { const b = blockOf.get(it)!; return b.off[b.items.indexOf(it)]; };
  const xOf = (it: string) => { const b = blockOf.get(it)!; return b.x + offOf(it); };
  const anyX = (it: string): number => {
    if (blockOf.has(it)) return xOf(it);
    const u = f.unions.get(it)!;
    return u.partners.reduce((s, p) => s + xOf(p), 0) / u.partners.length;
  };
  /** What a person hangs from: their parents' union, or the last slot of its channel. */
  const anchorOf = (p: string): string | undefined => {
    const u = f.parentUnion.get(p);
    if (!u) return undefined;
    const chain = chainOf.get(`${u}|${gen.get(p)}`);
    return chain ? chain[chain.length - 1] : u;
  };
  const kidMid = (uid: string, R: number) => {
    const xs = f.unions.get(uid)!.kids.filter((k) => gen.get(k.id) === R).map((k) => xOf(k.id));
    return xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : undefined;
  };
  /** Where a union's lines go down to: its children's middle on the next row, or its channels. */
  const below = (uid: string): number[] => {
    const out: number[] = [];
    for (const R of new Set(f.unions.get(uid)!.kids.map((k) => gen.get(k.id)!))) {
      const chain = chainOf.get(`${uid}|${R}`);
      const v = chain ? xOf(chain[0]) : kidMid(uid, R);
      if (v !== undefined) out.push(v);
    }
    return out;
  };
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const pack = (row: Block[]) => {
    let x = 0;
    for (const b of row) { b.x = x; x += b.w + bgap; }
    for (const b of row) b.x -= (x - bgap) / 2;
  };
  const groupKey = (b: Block) => { for (const it of b.items) { const g = node.get(it)?.group; if (g) return g; } return "\uffff"; };
  const kidOrder = (b: Block) => Math.min(...b.items.map((it) => { const u = f.parentUnion.get(it); return u ? f.unions.get(u)!.kids.find((k) => k.id === it)!.order : Infinity; }));
  type Want = { v: number; w: number } | undefined;
  /** Down: over the block's parents (and channels over where they come from). */
  const downWant = (b: Block): Want => {
    const vs: number[] = [];
    for (const it of b.items) {
      if (isDummy(it)) { vs.push(anyX(prevOf.get(it)!) - offOf(it)); continue; }
      const a = anchorOf(it);
      if (a) vs.push(anyX(a) - offOf(it));
    }
    return vs.length ? { v: mean(vs), w: vs.length } : undefined;
  };
  /** Up: over the block's children (and channels over where they lead). */
  const upWant = (b: Block): Want => {
    const vs: number[] = [];
    for (const it of b.items) {
      if (isDummy(it)) {
        const n = nextOf.get(it)!;
        const v = n.d ? xOf(n.d) : kidMid(n.u, n.R);
        if (v !== undefined) vs.push(v - offOf(it));
        continue;
      }
      if (isUnion(it)) { const bs = below(it); if (bs.length) vs.push(mean(bs) - offOf(it)); continue; }
      for (const uid of f.unionsOf.get(it) ?? []) {
        if (!f.unions.get(uid)!.single) continue;
        const bs = below(uid);
        if (bs.length) vs.push(mean(bs) - offOf(it));
      }
    }
    return vs.length ? { v: mean(vs), w: vs.length } : undefined;
  };
  const enforceBirth = (l: number) => {
    const row = rows[l];
    const groups = new Map<string, Block[]>();
    for (const b of row) for (const it of b.items) { const u = f.parentUnion.get(it); if (u) { const gs = groups.get(u) ?? groups.set(u, []).get(u)!; if (!gs.includes(b)) gs.push(b); } }
    const done = new Set<Block>();
    for (const [uid, bs] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
      const free = bs.filter((b) => !done.has(b));
      if (free.length < 2) { free.forEach((b) => done.add(b)); continue; }
      const order = (b: Block) => Math.min(...b.items.map((it) => f.unions.get(uid)!.kids.find((k) => k.id === it)?.order ?? Infinity));
      const slots = free.map((b) => row.indexOf(b)).sort((a, b) => a - b);
      const sorted = [...free].sort((a, b) => order(a) - order(b) || a.items[0].localeCompare(b.items[0]));
      slots.forEach((s, i) => { row[s] = sorted[i]; done.add(sorted[i]); });
    }
  };
  /** How far a block's people and unions are from where they hang and lead. */
  const spread = (b: Block) => {
    let s = 0;
    for (const it of b.items) {
      const a = isDummy(it) ? undefined : anchorOf(it);
      if (a) s += Math.abs(b.x + offOf(it) - anyX(a));
      if (isUnion(it)) { const bs = below(it); if (bs.length) s += Math.abs(b.x + offOf(it) - mean(bs)); }
    }
    return s;
  };
  const orient = (l: number) => {
    for (const b of rows[l]) {
      if (b.items.filter((it) => !isUnion(it)).length < 2) continue;
      const c0 = spread(b);
      b.items.reverse(); measure(b);
      if (spread(b) >= c0 - 1e-6) { b.items.reverse(); measure(b); }
    }
  };
  const sortRow = (l: number, want: (b: Block) => Want) => {
    const row = rows[l];
    const key = new Map(row.map((b) => [b, want(b)?.v ?? b.x]));
    const cx = (b: Block) => key.get(b)! + b.w / 2;
    row.sort((a, b) => cx(a) - cx(b) || groupKey(a).localeCompare(groupKey(b)) || kidOrder(a) - kidOrder(b) || a.x - b.x);
    if (l > 0) enforceBirth(l);
    pack(row);
    orient(l);
    pack(row);
  };
  const crossings = () => {
    let c = 0;
    for (let l = 0; l + 1 < depth; l++) {
      const es: { k: string; a: number; b: number }[] = [];
      for (const blk of rows[l + 1]) for (const it of blk.items) {
        const a = isDummy(it) ? prevOf.get(it) : anchorOf(it);
        if (!a) continue;
        if ((isUnion(a) ? urow(a) : rowOf.get(a)) !== l) continue;
        es.push({ k: a, a: anyX(a), b: xOf(it) });
      }
      for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) if (es[i].k !== es[j].k && (es[i].a - es[j].a) * (es[i].b - es[j].b) < 0) c++;
    }
    return c;
  };
  // initial order: houses together, then down sweeps
  if (depth) {
    rows[0].sort((a, b) => groupKey(a).localeCompare(groupKey(b)) || a.items[0].localeCompare(b.items[0]));
    for (const row of rows) pack(row);
    for (let l = 1; l < depth; l++) sortRow(l, downWant);
  }
  const snapshot = () => rows.map((row) => row.map((b) => ({ b, items: [...b.items] })));
  let best = snapshot(), bestC = crossings();
  for (let s = 0; s < 14 && bestC > 0; s++) {
    if (s % 2 === 0) for (let l = depth - 2; l >= 0; l--) sortRow(l, upWant);
    else for (let l = 1; l < depth; l++) sortRow(l, downWant);
    const c = crossings();
    if (c < bestC) { bestC = c; best = snapshot(); }
  }
  best.forEach((row, l) => { rows[l] = row.map(({ b, items }) => { b.items = items; measure(b); return b; }); pack(rows[l]); });
  index();
  // coordinates: each row as close as possible to where its blocks want to be, keeping order and gaps
  const pinWant = (b: Block) => { for (const it of b.items) if (pins[it]) return pins[it].x - offOf(it); return undefined; };
  const place = (l: number, want: (b: Block) => Want) => {
    const row = rows[l];
    if (!row.length) return;
    const c: number[] = [];
    let acc = 0;
    row.forEach((b, i) => { c.push(acc); acc += b.w + (i + 1 < row.length && (isDummy(b.items[0]) || isDummy(row[i + 1].items[0])) ? bgap / 3 : bgap); });
    const t: number[] = [], w: number[] = [];
    row.forEach((b, i) => {
      const p = pinWant(b);
      const d = p !== undefined ? { v: p, w: 1e4 } : want(b);
      // channels give way to cards
      const k = isDummy(b.items[0]) ? 0.3 : 1;
      t.push((d ? d.v : b.x) - c[i]); w.push(d ? d.w * k : 0.05);
    });
    const y = pav(t, w);
    row.forEach((b, i) => { b.x = y[i] + c[i]; });
  };
  const both = (b: Block): Want => {
    const a = downWant(b), u = upWant(b);
    if (a && u) return { v: (a.v * a.w + u.v * u.w) / (a.w + u.w), w: a.w + u.w };
    return a ?? u;
  };
  for (let it = 0; it < 14; it++) {
    for (let l = 1; l < depth; l++) place(l, downWant);
    for (let l = depth - 2; l >= 0; l--) place(l, upWant);
  }
  for (let l = 0; l < depth; l++) place(l, both);
  // rows
  const maxH = Math.max(40, ...f.people.map((p) => node.get(p)!.h));
  const rowH = maxH + Math.max(64, gap * 1.8);
  let yOf: (id: string) => number = (id) => (rowOf.get(id) ?? 0) * rowH;
  let time: Arranged["time"];
  if (o.axis === "time") {
    const year = o.yearDays ?? 365.2425;
    const est = new Map<string, number>();
    for (const p of f.people) { const t = node.get(p)!.t; if (t !== undefined && Number.isFinite(t)) est.set(p, t); }
    const gaps: number[] = [];
    for (const u of f.unions.values()) for (const k of u.kids) {
      const pt = u.partners.map((p) => est.get(p)).filter((x): x is number => x !== undefined);
      const kt = est.get(k.id);
      if (pt.length && kt !== undefined) gaps.push(kt - mean(pt));
    }
    gaps.sort((a, b) => a - b);
    const genGap = gaps.length && gaps[gaps.length >> 1] > year * 5 ? gaps[gaps.length >> 1] : 25 * year;
    for (let pass = 0; pass < 4; pass++) for (const p of f.people) {
      if (est.has(p)) continue;
      const u = f.parentUnion.get(p);
      const pt = u ? f.unions.get(u)!.partners.map((x) => est.get(x)).filter((x): x is number => x !== undefined) : [];
      if (pt.length) { est.set(p, Math.max(...pt) + genGap); continue; }
      const mates = (f.unionsOf.get(p) ?? []).flatMap((uid) => f.unions.get(uid)!.partners).filter((x) => x !== p).map((x) => est.get(x)).filter((x): x is number => x !== undefined);
      if (mates.length) { est.set(p, mates[0]); continue; }
      const kids = (f.unionsOf.get(p) ?? []).flatMap((uid) => f.unions.get(uid)!.kids.map((k) => est.get(k.id))).filter((x): x is number => x !== undefined);
      if (kids.length) est.set(p, Math.min(...kids) - genGap);
    }
    const known = [...est.values()];
    if (known.length) {
      const t0 = Math.min(...known);
      for (const p of f.people) if (!est.has(p)) est.set(p, t0 + (rowOf.get(p) ?? 0) * genGap);
      const px = rowH / genGap;
      time = { t0, pxPerDay: px };
      const rowMean = new Map<number, number[]>();
      for (const p of f.people) (rowMean.get(rowOf.get(p)!) ?? rowMean.set(rowOf.get(p)!, []).get(rowOf.get(p)!)!).push((est.get(p)! - t0) * px);
      yOf = (id) => (est.has(id) ? (est.get(id)! - t0) * px : mean(rowMean.get(rowOf.get(id) ?? 0) ?? [0]));
    }
  }
  const pos: Positions = {};
  for (const p of f.people) pos[p] = { x: xOf(p), y: yOf(p) };
  // everything that isn't family: a row of its own below
  if (f.others.length) {
    const bottom = f.people.length ? Math.max(...f.people.map((p) => pos[p].y + node.get(p)!.h / 2)) + rowH : 0;
    const total = f.others.reduce((s, id) => s + node.get(id)!.w + bgap, -bgap);
    let x = -total / 2;
    for (const id of f.others) { const w = node.get(id)!.w; pos[id] = { x: x + w / 2, y: bottom }; x += w + bgap; }
  }
  const unionX = new Map<string, number>();
  for (const u of f.unions.values()) if (!u.single && blockOf.has(u.id)) unionX.set(u.id, xOf(u.id));
  const chains = new Map<string, XY[]>();
  for (const [k, ds] of chainOf) chains.set(k, ds.map((d) => ({ x: xOf(d), y: yOf(d) })));
  const rowBottom = new Map<number, number>();
  for (const p of f.people) { const r = rowOf.get(p)!; rowBottom.set(r, Math.max(rowBottom.get(r) ?? -Infinity, pos[p].y + node.get(p)!.h / 2)); }
  const jogY = (r: number) => (rowBottom.get(r) ?? r * rowH + maxH / 2) + 10;
  return { pos, unionX, rowOf, chains, jogY, time };
}

// ---------------------------------------------------------------- routes

/** Drop repeated points and the middle of straight runs. */
function tidy(pts: XY[]): XY[] {
  const out: XY[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.x - p.x) < 0.01 && Math.abs(q.y - p.y) < 0.01) continue;
    const r = out[out.length - 2];
    if (q && r && ((Math.abs(r.x - q.x) < 0.01 && Math.abs(q.x - p.x) < 0.01) || (Math.abs(r.y - q.y) < 0.01 && Math.abs(q.y - p.y) < 0.01))) out.pop();
    out.push(p);
  }
  return out;
}

function finalize(f: Fam, a: Arranged): { unions: FamilyUnion[]; routes: Record<string, XY[]> } {
  const pos = a.pos;
  const box = (id: string) => ({ ...pos[id], w: f.node.get(id)!.w, h: f.node.get(id)!.h });
  const routes: Record<string, XY[]> = {};
  const unions: FamilyUnion[] = [];
  const bars: { u: string; row: number; x0: number; x1: number; top: number; lead: XY[]; kids: Kid[]; track: number }[] = [];
  for (const u of f.unions.values()) {
    let dot: XY;
    if (u.single) {
      const p = box(u.partners[0]);
      dot = { x: p.x, y: p.y + p.h / 2 };
    } else {
      const ps = u.partners.map(box).sort((p, q) => p.x - q.x);
      const A = ps[0], B = ps[ps.length - 1];
      const sameRow = Math.abs(A.y - B.y) < 1 || a.rowOf.get(u.partners[0]) === a.rowOf.get(u.partners[u.partners.length - 1]);
      const between = sameRow && f.people.some((id) => !u.partners.includes(id) && a.rowOf.get(id) === a.rowOf.get(u.partners[0]) && pos[id].x > A.x && pos[id].x < B.x);
      if (sameRow && !between) {
        const l = A.x + A.w / 2, r = B.x - B.w / 2;
        const ux = a.unionX.get(u.id) ?? (l + r) / 2;
        dot = { x: r - l > 4 ? Math.min(Math.max(ux, l + 2), r - 2) : (l + r) / 2, y: (A.y + B.y) / 2 };
        for (const e of u.edges) routes[e] = tidy([{ x: l, y: A.y }, { x: dot.x, y: A.y }, { x: dot.x, y: B.y }, { x: r, y: B.y }]);
      } else if (between) {
        // a partner with cards between them (a third marriage): next to the near one, over the top to the far one
        const ux = a.unionX.get(u.id) ?? (A.x + B.x) / 2;
        const [near, far] = Math.abs(ux - A.x) < Math.abs(ux - B.x) ? [A, B] : [B, A];
        dot = { x: ux, y: near.y };
        const top = Math.min(...f.people.filter((id) => a.rowOf.get(id) === a.rowOf.get(u.partners[0])).map((id) => pos[id].y - f.node.get(id)!.h / 2)) - 14;
        const side = near.x + (ux > near.x ? near.w / 2 : -near.w / 2);
        for (const e of u.edges) routes[e] = tidy([{ x: side, y: near.y }, { x: ux, y: near.y }, { x: ux, y: top }, { x: far.x, y: top }, { x: far.x, y: far.y - far.h / 2 }]);
      } else {
        const [hi, lo] = A.y < B.y ? [A, B] : [B, A];
        const ux = a.unionX.get(u.id) ?? lo.x + (lo.x < hi.x ? lo.w : -lo.w) / 2;
        dot = { x: ux, y: lo.y };
        const sx = hi.x + (ux > hi.x ? hi.w / 2 : -hi.w / 2), ex = lo.x + (ux > lo.x ? lo.w / 2 : -lo.w / 2);
        for (const e of u.edges) routes[e] = tidy([{ x: sx, y: hi.y }, { x: ux, y: hi.y }, { x: ux, y: lo.y }, { x: ex, y: lo.y }]);
      }
    }
    unions.push({ id: u.id, partners: u.partners, children: u.kids.map((k) => k.id), affair: u.affair, single: u.single, edges: u.edges, x: dot.x, y: dot.y });
    const byRow = new Map<number, Kid[]>();
    for (const k of u.kids) { const r = a.rowOf.get(k.id) ?? 0; (byRow.get(r) ?? byRow.set(r, []).get(r)!).push(k); }
    const r0 = Math.max(...u.partners.map((p) => a.rowOf.get(p) ?? 0));
    for (const [row, kids] of byRow) {
      // a long drop: down to the gap under each row it crosses, across to its channel, on down
      const lead: XY[] = [dot];
      const chain = a.chains.get(`${u.id}|${row}`) ?? [];
      let x = dot.x;
      chain.forEach((d, i) => { const jy = a.jogY(r0 + i); lead.push({ x, y: jy }, { x: d.x, y: jy }); x = d.x; });
      const xs = kids.map((k) => pos[k.id].x);
      const top = Math.min(...kids.map((k) => pos[k.id].y - f.node.get(k.id)!.h / 2));
      bars.push({ u: u.id, row, x0: Math.min(x, ...xs), x1: Math.max(x, ...xs), top, lead, kids, track: 0 });
    }
  }
  // bars sharing a gap get their own tracks where they overlap. Of two overlapping bars, the one
  // whose drops would cut through the other's bar goes above it (higher track = higher up).
  const byRow = new Map<number, typeof bars>();
  for (const b of bars) (byRow.get(b.row) ?? byRow.set(b.row, []).get(b.row)!).push(b);
  const startX = (b: (typeof bars)[number]) => b.lead[b.lead.length - 1].x;
  const inside = (x: number, b: (typeof bars)[number]) => x > b.x0 + 0.5 && x < b.x1 - 0.5;
  for (const list of byRow.values()) {
    const above = new Map<(typeof bars)[number], Set<(typeof bars)[number]>>(list.map((b) => [b, new Set()]));
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const A = list[i], B = list[j];
      if (A.x1 + 8 < B.x0 || B.x1 + 8 < A.x0) continue;
      // crossings if B is above A: A's drop from its union passes B's bar, B's child drops pass A's bar
      const cost = (hi: typeof A, lo: typeof A) => (inside(startX(lo), hi) ? 1 : 0) + hi.kids.filter((k) => inside(pos[k.id].x, lo)).length;
      const bAbove = cost(B, A), aAbove = cost(A, B);
      if (bAbove < aAbove || (bAbove === aAbove && B.x1 - B.x0 > A.x1 - A.x0)) above.get(B)!.add(A); else above.get(A)!.add(B);
    }
    for (let it = 0; it < list.length + 1; it++) {
      let changed = false;
      for (const b of list) for (const lo of above.get(b)!) if (b.track <= lo.track) { b.track = lo.track + 1; changed = true; }
      if (!changed) break;
    }
  }
  for (const b of bars) {
    const last = b.lead[b.lead.length - 1];
    const barY = Math.max(last.y + 10, b.top - 16 - b.track * 7);
    for (const k of b.kids) {
      const c = box(k.id);
      for (const e of k.edges) routes[e] = tidy([...b.lead, { x: last.x, y: barY }, { x: c.x, y: barY }, { x: c.x, y: c.y - c.h / 2 }]);
    }
  }
  return { unions, routes };
}

// ---------------------------------------------------------------- linked copies

function withCopies(f: Fam, cands: string[], gen: Map<string, number>): { f: Fam; gen: Map<string, number> } {
  const node = new Map(f.node);
  const unions = new Map([...f.unions].map(([id, u]) => [id, { ...u, kids: u.kids.map((k) => ({ ...k })) }]));
  const parentUnion = new Map(f.parentUnion);
  const g2 = new Map(gen);
  const people = [...f.people];
  for (const c of cands) {
    const uid = parentUnion.get(c)!;
    const copy = COPY_PREFIX + c;
    const src = node.get(c)!;
    node.set(copy, { ...src, id: copy, group: undefined });
    const k = unions.get(uid)!.kids.find((x) => x.id === c)!;
    k.id = copy;
    parentUnion.delete(c);
    parentUnion.set(copy, uid);
    g2.set(copy, gen.get(c)!);
    people.push(copy);
  }
  return { f: { ...f, node, unions, parentUnion, people }, gen: g2 };
}

// ---------------------------------------------------------------- entry point

export function layoutFamily(g: LayoutGraph, o: FamilyOptions = {}): FamilyResult {
  const pins = o.pins ?? {};
  const f = build(g);
  const gen = generations(f);
  const run = (fam: Fam, gens: Map<string, number>) => {
    const a = arrange(fam, gens, o);
    const nodes = [...fam.node.values()].filter((n) => a.pos[n.id]);
    for (const [id, p] of Object.entries(pins)) if (a.pos[id]) a.pos[id] = { x: p.x, y: p.y };
    removeOverlaps({ nodes, edges: [] }, a.pos, pins, 12);
    const { unions, routes } = finalize(fam, a);
    const copies: FamilyCopy[] = [];
    const positions: Positions = {};
    for (const [id, p] of Object.entries(a.pos)) {
      if (id.startsWith(COPY_PREFIX)) { const n = fam.node.get(id)!; copies.push({ id, of: id.slice(COPY_PREFIX.length), x: p.x, y: p.y, w: n.w, h: n.h }); }
      else positions[id] = p;
    }
    const score = scoreLayout({ nodes: [...g.nodes, ...copies.map((c) => ({ id: c.id, w: c.w, h: c.h }))], edges: g.edges }, { ...positions, ...Object.fromEntries(copies.map((c) => [c.id, { x: c.x, y: c.y }])) }, routes);
    return { positions, routes, family: { unions, copies, time: a.time }, score, a };
  };
  let best = run(f, gen);
  if (o.copies !== false) {
    // greedy: the farthest first; a copy stays only if it removes at least a crossing's worth of score
    const ws = g.nodes.map((n) => n.w).sort((x, y) => x - y);
    const far = 3.5 * (ws[ws.length >> 1] ?? 120);
    const span = (r: typeof best, c: string) => {
      const u = r.family.unions.find((x) => x.id === f.parentUnion.get(c));
      return u && r.positions[c] ? Math.abs(u.x - r.positions[c].x) : 0;
    };
    const cands = f.people
      .filter((c) => f.parentUnion.has(c) && !pins[c] && (f.unionsOf.get(c) ?? []).some((u) => !f.unions.get(u)!.single) && span(best, c) > far)
      .sort((x, y) => span(best, y) - span(best, x) || x.localeCompare(y));
    // all of them, if that helps; then drop each copy that isn't pulling its weight (fewest copies)
    if (cands.length) {
      let chosen = [...cands];
      const all = withCopies(f, chosen, gen);
      let cur = run(all.f, all.gen);
      if (cur.score.total <= best.score.total - 10) {
        for (const c of [...cands].reverse()) {
          const rest = chosen.filter((x) => x !== c);
          const w = withCopies(f, rest, gen);
          const next = rest.length ? run(w.f, w.gen) : run(f, gen);
          if (next.score.total <= cur.score.total + 1e-6) { chosen = rest; cur = next; }
        }
        if (cur.score.total < best.score.total) best = cur;
      }
    }
  }
  const { a: _a, ...out } = best;
  void _a;
  return out;
}
