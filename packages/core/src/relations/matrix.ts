/** Matrix mode (RELATIONS.md §8.2): every pair of notes on a board, friends next to each other. */
import type { BoardData, BoardEdge, BoardNode } from "./board.ts";

export interface BoardMatrix {
  order: BoardNode[];
  /** The relations of a pair, whichever comes first. */
  cell: (a: string, b: string) => BoardEdge[];
  /** Pairs of these notes with no relation on the board. */
  empty: number;
  hidden: number;
}

/** How two notes stand to each other: a number, or undefined when nothing says. */
export function pairValence(edges: readonly BoardEdge[]): number | undefined {
  const vs = edges.map((e) => e.valence).filter((v): v is number => v !== undefined);
  return vs.length ? vs.reduce((s, v) => s + v, 0) / vs.length : undefined;
}

export function boardMatrix(data: BoardData, max = 80): BoardMatrix {
  const cells = new Map<string, BoardEdge[]>();
  const degree = new Map<string, number>();
  for (const e of [...data.edges, ...data.ghosts]) {
    for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
      const k = `${a}\n${b}`;
      (cells.get(k) ?? cells.set(k, []).get(k)!).push(e);
      degree.set(a, (degree.get(a) ?? 0) + 1);
    }
  }
  const cell = (a: string, b: string) => cells.get(`${a}\n${b}`) ?? [];
  const nodes = [...data.nodes].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.title.localeCompare(b.title)).slice(0, max);
  // closeness: valence where there is one; a relation without one still draws two notes together a little
  const ids = new Set(data.ghosts.map((e) => e.id));
  const near = (a: string, b: string) => { const es = cell(a, b).filter((e) => !ids.has(e.id)); return es.length ? pairValence(es) ?? 0.5 : 0; };
  // each next note is the one that stands best with those just placed
  const order: BoardNode[] = [], left = [...nodes];
  while (left.length) {
    let best = 0, bestScore = -Infinity;
    if (order.length) left.forEach((n, i) => {
      let s = 0, w = 1;
      for (let k = order.length - 1; k >= 0 && w > 0.05; k--, w *= 0.6) s += w * near(n.id, order[k].id);
      if (s > bestScore + 1e-9) { bestScore = s; best = i; }
    });
    order.push(...left.splice(best, 1));
  }
  let empty = 0;
  for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) if (!cell(order[i].id, order[j].id).length) empty++;
  return { order, cell, empty, hidden: data.nodes.length - nodes.length };
}

/** Red, grey, green for -3 to 3; undefined: grey. */
export function valenceColor(v: number | undefined): string {
  const x = Math.max(-1, Math.min(1, (v ?? 0) / 3));
  const grey = [139, 148, 158], end = x < 0 ? [230, 57, 70] : [46, 170, 110];
  const f = Math.abs(x) ** 0.7;
  return "#" + grey.map((c, i) => Math.round(c + (end[i] - c) * f).toString(16).padStart(2, "0")).join("");
}
