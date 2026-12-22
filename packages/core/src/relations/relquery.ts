/**
 * Relation terms for the filter language (RELATIONS.md §10.5), at the time cursor:
 *   related-to [[X]] via parent, spouse depth 3     ancestor-of / descendant-of / kin-of [[X]] depth 2
 *   allied-with [[X]]   married-to [[X]]            any relation kind's words, with hyphens
 *   path [[X]] to [[Y]]                             the notes on the shortest chain of relations
 */
import type { VaultPath } from "../types.ts";
import type { Cursor } from "../time.ts";
import type { Vault } from "../vault.ts";
import type { QueryRelations } from "../query.ts";
import type { RelationGraph, RelationView } from "./graph.ts";
import { findKind } from "./registry.ts";
import type { Perspective } from "./perspective.ts";

const slug = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "-");

/** Everything reachable in `depth` steps, nearest first, with the step it was reached by. */
function reach(g: RelationGraph, start: string, depth: number, follow: (v: RelationView) => boolean): Map<string, string | null> {
  const seen = new Map<string, string | null>([[start, null]]);
  let edge = [start];
  for (let d = 0; d < depth && edge.length; d++) {
    const next: string[] = [];
    for (const id of edge) for (const v of g.of(id)) if (follow(v) && !seen.has(v.other.id)) { seen.set(v.other.id, id); next.push(v.other.id); }
    edge = next;
  }
  return seen;
}

export function queryRelations(vault: Vault, at: Cursor, perspective?: Perspective): QueryRelations {
  const graph = () => vault.relationGraph(at, perspective);
  const descent = (v: RelationView) => graph().kind(v.rel.kind)?.layout === "descent";
  const others = (path: VaultPath, seen: Map<string, unknown>) => { const s = new Set(seen.keys()); s.delete(path); return s; };
  return {
    kind: (word) => {
      const reg = vault.relations;
      // a hyphenated label works too: via allied-with
      return (findKind(reg, word) ?? findKind(reg, word.replace(/-/g, " ")))?.id;
    },
    related: (path, kinds, depth) => {
      const g = graph();
      return others(path, reach(g, path, depth, (v) => (kinds ? kinds.includes(v.rel.kind) : !g.kind(v.rel.kind)?.auto)));
    },
    ancestors: (path, depth) => others(path, reach(graph(), path, depth, (v) => descent(v) && !v.outgoing)),
    descendants: (path, depth) => others(path, reach(graph(), path, depth, (v) => descent(v) && v.outgoing)),
    // blood: up to a shared ancestor, then down. Never down and up again, which would lead to a partner's family
    kin: (path, depth) => {
      const g = graph(), out = new Set<string>();
      const best = new Map<string, number>([[path, 0]]);
      let up = [path];
      const down = (from: string, used: number) => { for (const id of reach(g, from, depth - used, (v) => descent(v) && v.outgoing).keys()) out.add(id); };
      down(path, 0);
      for (let d = 1; d <= depth && up.length; d++) {
        const next: string[] = [];
        for (const id of up) for (const v of g.of(id)) if (descent(v) && !v.outgoing && !best.has(v.other.id)) { best.set(v.other.id, d); next.push(v.other.id); down(v.other.id, d); }
        up = next;
      }
      out.delete(path);
      return out;
    },
    path: (a, b) => {
      const g = graph();
      const seen = reach(g, a, Infinity, (v) => !g.kind(v.rel.kind)?.auto);
      const out = new Set<string>();
      if (seen.has(b)) for (let x: string | null | undefined = b; x; x = seen.get(x)) out.add(x);
      return out;
    },
    words: (word) => {
      const w = slug(word);
      for (const k of vault.relations.kinds.values()) {
        const forward = slug(k.label) === w, back = !!k.inverse && slug(k.inverse) === w;
        if (!forward && !back) continue;
        // "n allied-with X": seen from X, n is at the other end
        return (path) => new Set(graph().of(path).filter((v) => v.rel.kind === k.id && (k.symmetric || v.outgoing === back)).map((v) => v.other.id));
      }
      return undefined;
    },
  };
}
