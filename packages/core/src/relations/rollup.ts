/**
 * Roll-up (RELATIONS.md §10.4): relations between people as relations between their houses, and
 * between houses as relations between their realms. "Erast Dorofei married to Lana Gerasim" becomes
 * "House Dorofei joined by marriage to House Gerasim". Which kinds roll up, and into what, is set
 * per kind (`roll-up` in relations.yaml). Nothing is written: a board shows it at another level.
 */
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { Relation, RelationGraph, RelationView } from "./graph.ts";

export const LEVELS = ["people", "houses", "realms"] as const;
export type Level = (typeof LEVELS)[number];

export interface RolledUp {
  edges: Relation[];
  /** The notes the board shows instead: the groups, and notes in no group that can't be in one. */
  scope: Set<VaultPath>;
  /** Rolled-up relation id → the relations it stands for. */
  parts: Map<string, Relation[]>;
  /** The note that stands for this one at the level, if any. */
  rep: (id: string) => string | undefined;
}

export function rollUp(vault: Vault, g: RelationGraph, level: Level, scope: ReadonlySet<VaultPath>, holds: (e: Relation) => boolean): RolledUp {
  const latest = (vs: RelationView[]) => (vs.length ? vs.reduce((a, b) => ((b.rel.since ?? -Infinity) > (a.rel.since ?? -Infinity) ? b : a)) : undefined);
  const upBy = (id: string, layout: string) => latest(g.of(id).filter((v) => v.outgoing && g.kind(v.rel.kind)?.layout === layout && !!v.other.path && holds(v.rel)));
  // a note whose type has a membership field, but no group, has no place among the groups
  const groupKinds = new Set([...vault.relations.kinds.values()].filter((k) => k.layout === "cluster").map((k) => k.id));
  const canJoin = (id: string) => { const n = vault.get(id); return !!n && !!vault.schemas.resolve(n.type)?.fields.some((f) => f.kind && groupKinds.has(f.kind) && !f.inverse); };
  const memo = new Map<string, { id?: string; secret: boolean }>();
  const climb = (id: string): { id?: string; secret: boolean } => {
    let r = memo.get(id);
    if (r) return r;
    const member = upBy(id, "cluster");
    let at = member?.other.id ?? (canJoin(id) || !g.nodes.get(id)?.path ? undefined : id);
    let secret = !!member?.rel.secret;
    if (level === "realms" && at) {
      const seen = new Set([id, at]);
      for (;;) {
        const next: RelationView | undefined = upBy(at, "cluster") ?? upBy(at, "hierarchy");
        if (!next || seen.has(next.other.id)) break;
        at = next.other.id; seen.add(at); secret ||= next.rel.secret;
      }
    }
    memo.set(id, r = { id: at, secret });
    return r;
  };
  // Partners often live in one house. Whoever married in counts for the house they came from: the one
  // that carries their family name ("Lana Gerasim": House Gerasim), else the one their parents are in.
  const last = (t: string | undefined) => t?.trim().split(/\s+/).at(-1)?.toLowerCase() ?? "";
  const named = new Map<string, string>();
  for (const e of g.edges) if (g.kind(e.kind)?.layout === "cluster" && g.nodes.get(e.to)?.path) named.set(last(g.nodes.get(e.to)!.title), e.to);
  const cameFrom = (id: string, now: string, own: string | undefined): { id?: string; secret: boolean } | undefined => {
    const house = named.get(last(g.nodes.get(id)?.title));
    if (house) return house === own ? undefined : level === "realms" ? climb(house) : { id: house, secret: false };
    const parents = g.of(id).filter((v) => g.kind(v.rel.kind)?.layout === "descent" && !v.outgoing).map((v) => climb(v.other.id));
    return parents.some((c) => c.id === now) ? undefined : parents.find((c) => c.id);
  };
  const out = new Map<string, Relation>(), parts = new Map<string, Relation[]>();
  const reps = new Set<VaultPath>();
  for (const p of scope) { const r = climb(p).id; if (r) reps.add(r); }
  for (const e of g.edges) {
    if (!holds(e)) continue;
    let a = climb(e.from), b = climb(e.to);
    if (a.id && a.id === b.id && g.kind(e.kind)?.layout === "union") {
      const from = cameFrom(e.from, a.id, upBy(e.from, "cluster")?.other.id), to = cameFrom(e.to, a.id, upBy(e.to, "cluster")?.other.id);
      if (!!from !== !!to) { if (from) a = from; else b = to!; }   // both from elsewhere: nothing to say about this house
    }
    if (!a.id || !b.id || a.id === b.id) continue;
    const kind = g.kind(e.kind);
    if (!kind || kind.layout === "cluster") continue;
    const direct = a.id === e.from && b.id === e.to;
    if (direct) {
      const prev = out.get(e.id);
      out.set(e.id, prev ? { ...e, secret: e.secret && prev.secret } : e);   // stated outright: that comes first
      continue;
    }
    // people the scope leaves out don't speak for their house
    if ([e.from, e.to].some((x) => !scope.has(x) && !reps.has(x))) continue;
    const as = kind.rollUp ? g.kind(kind.rollUp) : undefined;
    if (!as) continue;
    const [from, to] = as.symmetric && a.id > b.id ? [b.id, a.id] : [a.id, b.id];
    const id = `${as.id}|${from}|${to}`;
    const secret = e.secret || a.secret || b.secret;
    (parts.get(id) ?? parts.set(id, []).get(id)!).push(e);
    const prev = out.get(id);
    if (!prev) {
      out.set(id, {
        id, kind: as.id, from, to, symmetric: as.symmetric, category: as.category, labelFrom: as.label, labelTo: as.symmetric ? as.label : as.inverse ?? as.label, backwards: false,
        valence: e.kind === as.id ? e.valence : as.valence, reasons: [...e.reasons], secret, truth: e.truth, public: !secret, claim: false, beliefs: [...e.beliefs], derived: true,
        since: e.since, until: e.until, sources: [{ kind: "derived", rule: "roll-up", via: [e.id] }],
      });
      continue;
    }
    if (!prev.derived) { out.set(id, { ...prev, secret: prev.secret && secret }); continue; }
    prev.secret &&= secret; prev.public ||= !secret;
    prev.since = prev.since === undefined || e.since === undefined ? undefined : Math.min(prev.since, e.since);
    prev.until = prev.until === undefined || e.until === undefined ? undefined : Math.max(prev.until, e.until);
    for (const r of e.reasons) if (!prev.reasons.includes(r)) prev.reasons.push(r);
    for (const b2 of e.beliefs) if (!prev.beliefs.includes(b2)) prev.beliefs.push(b2);
    const s = prev.sources[0];
    if (s.kind === "derived") s.via.push(e.id);
  }
  return { edges: [...out.values()], scope: reps, parts, rep: (id) => climb(id).id };
}
